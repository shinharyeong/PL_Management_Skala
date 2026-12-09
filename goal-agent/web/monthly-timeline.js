import { exactWon } from './monthly-pnl.js';
import { formatCompactNumber } from './display-numbers.js';
import { escapeHtml as esc } from './presentation.js';
import { exactEok } from './pnl-answer-view.js';

const PLOT = Object.freeze({ left: 78, top: 28, width: 1104, height: 176 });
const MONTH_STATUS = Object.freeze({ NO_CONFIRMED_MASTER: '확정본 없음', AFTER_BASIS: '기준월 이후', UNAVAILABLE: '조회 미확인' });

/**
 * 정밀 원 금액을 차트와 표에서 읽을 수 있는 요약으로 표시한다.
 * Args: value(원 단위 문자열), signed(양수 부호 표시 여부).
 * Returns: 억 원 요약 또는 1억 미만의 정확한 원 금액. 결측은 —.
 * Raises: 없음. Side Effects: 없음. 반올림 여부는 기존 표시 함수의 약 표기를 유지한다.
 */
function compactAmount(value, signed = false) {
  const exact = exactWon(value, signed);
  if (exact === '—') return exact;
  return Math.abs(Number(value)) < 100000000 ? `${exact}원` : formatCompactNumber(value, { unit: '억', scale: 8, signed });
}

/**
 * 결측을 실제 0과 구분하고 정확한 금액을 title에 보존한다.
 * Args: value(원 단위 문자열), signed(차액 부호 표시 여부), partial(전사 계획이 일부 조직 범위인지), exactInEok(반올림 없는 억원 표시).
 * Returns: 안전한 금액 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function amountMarkup(value, signed = false, partial = false, exactInEok = false) {
  const exact = exactWon(value, signed);
  if (exact === '—') return '<span class="timeline-missing">미제공</span>';
  const sign = /^-/.test(value) && /[1-9]/.test(value) ? 'negative' : /[1-9]/.test(value) ? 'positive' : 'zero';
  const display = exactInEok ? `${esc(exactEok(value, signed))}<small class="timeline-summary-unit">억원</small>` : esc(compactAmount(value, signed));
  return `<span class="timeline-amount" data-sign="${sign}" title="${esc(exact)}원${partial ? ' · 일부 조직 계획 기준' : ''}">${display}</span>${partial ? '<small class="timeline-partial">일부 조직 계획 기준</small>' : ''}`;
}

/**
 * 월 누락과 기준월 이후를 구분하며 1월부터 12월까지 배치한다.
 * Args: timeline(서버 월별 응답), basis(조회 범위의 기준 확정본), activeMasterId(현재 상세를 보는 확정본 ID).
 * Returns: 원본을 변경하지 않는 12개 월 객체. 중복·확정본·계획 기간 불일치는 해당 월만 UNAVAILABLE.
 * Raises: 없음. Side Effects: 없음. 존재하지 않는 금액이나 확정본은 만들지 않는다.
 */
function monthEntries(timeline, basis, activeMasterId) {
  const byMonth = new Map();
  const duplicates = new Set();
  for (const entry of timeline.months || []) {
    if (!Number.isInteger(entry?.month) || entry.month < 1 || entry.month > 12) continue;
    if (byMonth.has(entry.month)) duplicates.add(entry.month);
    else byMonth.set(entry.month, entry);
  }
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    if (duplicates.has(month)) return { month, status: 'UNAVAILABLE', message: '같은 월의 조회 결과가 중복되어 자료를 표시하지 않습니다.' };
    if (month > basis.month) return { month, status: 'AFTER_BASIS' };
    const entry = byMonth.get(month) || { month, status: 'UNAVAILABLE', message: '월별 응답을 확인할 수 없습니다.' };
    if (entry.status === 'AVAILABLE') {
      const source = entry.monthly?.planSource;
      if (entry.basis?.id == null || entry.basis.year !== basis.year || entry.basis.month !== month
        || month === basis.month && String(entry.basis.id) !== String(basis.id)
        || !source || source.year !== basis.year || source.fromMonth !== month || source.toMonth !== month) {
        return { month, status: 'UNAVAILABLE', message: '해당 월의 확정본 또는 계획 비교 기간이 일치하지 않습니다.' };
      }
    }
    return { ...entry, active: entry.basis?.id != null && String(entry.basis.id) === String(activeMasterId) };
  });
}

/**
 * 조회 가능한 월의 조직을 서버 등장 순서대로 모은다.
 * Args: months(12개월 응답).
 * Returns: 중복 ID를 제거한 조직 배열.
 * Raises: 없음. Side Effects: 없음. 금액이나 이름으로 정렬하지 않는다.
 */
function organizationUnion(months) {
  const organizations = new Map();
  for (const entry of months) {
    if (entry.status !== 'AVAILABLE') continue;
    for (const row of entry.monthly?.organizations || []) {
      const organization = row.organization;
      if (organization?.id != null && !organizations.has(String(organization.id))) organizations.set(String(organization.id), organization);
    }
  }
  return [...organizations.values()];
}

/**
 * 한 월에서 전사 또는 선택 조직의 서버 금액을 읽는다.
 * Args: entry(월별 응답), organizationId(선택 조직 ID 또는 빈 문자열).
 * Returns: 원래 지표 객체 또는 null.
 * Raises: 없음. Side Effects: 없음. 계획·차액·순위를 재계산하지 않는다.
 */
function metricsFor(entry, organizationId) {
  if (entry.status !== 'AVAILABLE') return null;
  if (!organizationId) return entry.company || null;
  return (entry.monthly?.organizations || []).find(row => String(row.organization?.id) === String(organizationId)) || null;
}

/**
 * 월과 조직에 해당하는 수락 소명 건수를 표시한다.
 * Args: entry(월별 응답), organizationId(선택 조직 ID 또는 빈 문자열).
 * Returns: 확인된 건수 또는 미확인 상태 문구.
 * Raises: 없음. Side Effects: 없음. 누락·조회 불가를 0건으로 바꾸지 않는다.
 */
function acceptedLabel(entry, organizationId) {
  if (entry.status !== 'AVAILABLE') return MONTH_STATUS[entry.status] || '조회 미확인';
  const scope = entry.monthly?.explanationScope;
  const row = metricsFor(entry, organizationId);
  const count = organizationId ? row?.acceptedCount : scope?.acceptedCount;
  const available = scope?.status === 'AVAILABLE' && (!organizationId || row && !['UNAVAILABLE', 'NOT_AVAILABLE', 'NOT_LATEST_MASTER'].includes(row.explanationStatus));
  return available && Number.isSafeInteger(count) && count >= 0 ? `${count.toLocaleString('ko-KR')}건` : '미확인';
}

/**
 * 같은 월의 확정본과 선택 조직으로 이동하는 버튼을 구성한다.
 * Args: entry(월별 응답), content(안전하게 구성한 버튼 내용), busy(동작 잠금), organizationId(선택 조직 ID).
 * Returns: 이동 가능한 버튼 또는 이동 불가능한 상태 표시.
 * Raises: 없음. Side Effects: 없음. 이벤트나 API 호출은 상위 화면이 담당한다.
 */
function monthButton(entry, content, busy, organizationId = '') {
  if (entry.status !== 'AVAILABLE' || entry.basis?.id == null) return `<span class="timeline-unavailable" title="${esc(entry.message || MONTH_STATUS[entry.status] || '조회 미확인')}">${content}</span>`;
  if (organizationId && !metricsFor(entry, organizationId)) return `<span class="timeline-unavailable" title="이 월에는 선택 조직의 자료가 없습니다.">${content}</span>`;
  return `<button type="button" class="timeline-month-button" data-timeline-master="${esc(entry.basis.id)}" data-timeline-month="${entry.month}"${organizationId ? ` data-timeline-organization="${esc(organizationId)}"` : ''}${entry.active ? ' aria-current="date"' : ''}${busy ? ' disabled' : ''}>${content}</button>`;
}

/**
 * 각 월의 데이터 상태와 지표를 숫자 표에 배치한다.
 * Args: entry(월별 응답), key(금액 필드), organizationId(선택 조직 ID).
 * Returns: 서버 금액 또는 월·조직 누락 상태 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function metricCell(entry, key, organizationId) {
  if (entry.status !== 'AVAILABLE') return `<span class="timeline-missing">${esc(MONTH_STATUS[entry.status] || '조회 미확인')}</span>`;
  const metrics = metricsFor(entry, organizationId);
  if (!metrics && organizationId) return '<span class="timeline-missing">조직 자료 없음</span>';
  const partial = !organizationId && key !== 'actualWon' && entry.monthly?.planSource?.status === 'PARTIAL';
  return amountMarkup(metrics?.[key], key === 'gapWon', partial);
}

/**
 * 12개월 계획·실적·차이·소명과 월별 원천을 한 표로 만든다.
 * Args: months(12개월 응답), organizationId(선택 조직 ID), busy(동작 잠금), companyOnly(전사 표에서 소명을 빼고 출처를 접을지).
 * Returns: 가로 스크롤을 지원하는 월별 표 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function monthlyTable(months, organizationId, busy, companyOnly = false) {
  const rows = [['planWon', '승인 계획'], ['actualWon', '영업이익 실적'], ['gapWon', '실적 − 계획']].map(([key, label]) =>
    `<tr class="timeline-metric-row" data-metric="${key}"><th scope="row">${label}</th>${months.map(entry => `<td${entry.active ? ' class="timeline-active-cell"' : ''}>${metricCell(entry, key, organizationId)}</td>`).join('')}</tr>`).join('');
  const columns = `<tr><th scope="col">영업이익</th>${months.map(entry => `<th scope="col">${monthButton(entry, `${entry.month}월`, busy, organizationId)}</th>`).join('')}</tr>`;
  const sources = `<tr class="timeline-source-row"><th scope="row">월별 확정본</th>${months.map(entry => `<td>${entry.status === 'AVAILABLE' && entry.basis ? `<span title="${esc(`${entry.basis.year}년 ${entry.month}월 · 마스터 ${entry.basis.id}`)}">${esc(entry.basis.name || entry.basis.version || entry.basis.label || `확정본 ${entry.basis.id}`)}</span>` : esc(MONTH_STATUS[entry.status] || '조회 미확인')}</td>`).join('')}</tr>
    <tr class="timeline-source-row"><th scope="row">계획 출처·기간</th>${months.map(entry => `<td>${entry.status === 'AVAILABLE' ? `<span title="${esc(entry.monthly?.planSource?.label || '계획 출처 미제공')}">${entry.monthly?.planSource?.status === 'PARTIAL' ? '일부 조직 계획' : exactWon(metricsFor(entry, organizationId)?.planWon) === '—' ? '계획 미제공' : '승인 계획'}</span><small>${esc(entry.basis?.year || '')}년 ${entry.month}월</small>` : '—'}</td>`).join('')}</tr>`;
  return `<div class="timeline-table-scroll" tabindex="0" role="region" aria-label="12개월 영업이익 수치 표, 가로 스크롤"><table class="timeline-table"><caption class="timeline-sr-only">월별 영업이익 계획과 실적, 서버 차액${companyOnly ? '' : '과 수락 소명 건수'}</caption><thead>${columns}</thead><tbody>${rows}
    ${companyOnly ? '' : `<tr><th scope="row">수락 소명</th>${months.map(entry => `<td>${esc(acceptedLabel(entry, organizationId))}</td>`).join('')}</tr>${sources}`}
    </tbody></table></div>${companyOnly ? `<details class="timeline-basis"><summary>조회 기준·출처</summary><p>이전 월은 월별 최신 확정본, 기준월은 선택 확정본입니다. 계획과 실적은 같은 월을 비교합니다.</p><div class="timeline-table-scroll" tabindex="0" role="region" aria-label="월별 확정본과 계획 출처"><table class="timeline-table timeline-sources"><thead>${columns}</thead><tbody>${sources}</tbody></table></div></details>` : ''}`;
}

/**
 * 월별 차트에서 선택한 확정본의 전사 영업이익 비교값을 요약한다.
 * Args: entry(기간과 확정본을 검증한 월별 행).
 * Returns: 선택월 실적·계획·차액 또는 확인할 행이 없을 때 빈 문자열. Raises: 없음.
 * Side Effects: 없음. 연간 범위를 월간으로 합산하거나 차이를 계산하지 않는다.
 */
function companyMonthSummary(entry) {
  if (entry?.status !== 'AVAILABLE' || !entry.company) return '';
  const partial = entry.monthly?.planSource?.status === 'PARTIAL';
  return `<dl class="timeline-month-summary" aria-label="${entry.month}월 전사 영업이익 비교"><div><dt>${entry.month}월 실적</dt><dd>${amountMarkup(entry.company.actualWon, false, false, true)}</dd></div><div><dt>${entry.month}월 계획</dt><dd>${amountMarkup(entry.company.planWon, false, partial, true)}</dd></div><div><dt>계획 대비 차이</dt><dd>${amountMarkup(entry.company.gapWon, true, partial, true)}</dd></div></dl>`;
}

/**
 * 금액의 공통 영점과 세로 차트 범위를 구한다.
 * Args: values(원 단위 문자열 배열), symmetric(양·음 대칭 여부).
 * Returns: 숫자 배치용 최소·최대·범위와 원문 끝값.
 * Raises: 없음. Side Effects: 없음. 근사 Number는 좌표에만 쓰며 표시·집계는 원 문자열을 유지한다.
 */
function plotScale(values, symmetric = false) {
  let minimum = 0, maximum = 0, minimumRaw = '0', maximumRaw = '0';
  for (const value of values) {
    if (exactWon(value) === '—' || !Number.isFinite(Number(value))) continue;
    const number = Number(value);
    if (number < minimum) { minimum = number; minimumRaw = value; }
    if (number > maximum) { maximum = number; maximumRaw = value; }
  }
  if (minimum === maximum) return { minimum: -1, maximum: 1, range: 2, ticks: ['0'] };
  if (symmetric) {
    const limit = Math.max(-minimum, maximum);
    const raw = -minimum > maximum ? minimumRaw.slice(1) : maximumRaw;
    minimum = -limit; maximum = limit; minimumRaw = `-${raw}`; maximumRaw = raw;
  }
  return { minimum, maximum, range: maximum - minimum, ticks: minimum < 0 && maximum > 0 ? [maximumRaw, '0', minimumRaw] : [maximumRaw, minimumRaw] };
}

/**
 * 원 금액을 공통 차트의 y 좌표로 바꾼다.
 * Args: value(유효한 원 금액), scale(공통 척도).
 * Returns: SVG y 좌표.
 * Raises: 없음. Side Effects: 없음. 시각 배치에만 사용한다.
 */
function plotY(value, scale) {
  return PLOT.top + (scale.maximum - Number(value)) / scale.range * PLOT.height;
}

/**
 * 월의 중앙 x 좌표를 구한다.
 * Args: index(0부터 시작하는 월 위치).
 * Returns: SVG x 좌표.
 * Raises: 없음. Side Effects: 없음.
 */
function plotX(index) {
  return PLOT.left + (index + 0.5) * PLOT.width / 12;
}

/**
 * 공통 척도의 숫자 눈금과 영점을 표시한다.
 * Args: scale(공통 척도).
 * Returns: SVG 눈금과 선.
 * Raises: 없음. Side Effects: 없음.
 */
function plotAxes(scale) {
  return scale.ticks.map(value => `<g class="timeline-gridline${Number(value) === 0 ? ' is-zero' : ''}"><line x1="${PLOT.left}" x2="${PLOT.left + PLOT.width}" y1="${plotY(value, scale)}" y2="${plotY(value, scale)}"/><text x="${PLOT.left - 10}" y="${plotY(value, scale) + 4}" text-anchor="end">${esc(compactAmount(value))}</text></g>`).join('');
}

/**
 * 차트 아래에 동일 월·조직으로 이동할 월 버튼을 배치한다.
 * Args: months(12개월 응답), busy(동작 잠금), organizationId(선택 조직 ID).
 * Returns: 차트와 열이 맞는 월 버튼 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function chartMonths(months, busy, organizationId = '') {
  return `<div class="timeline-chart-months">${months.map(entry => monthButton(entry, `${entry.month}월`, busy, organizationId)).join('')}</div>`;
}

/**
 * 월별 영업이익의 계획·실적 또는 서버 차액을 공통 척도로 그린다.
 * Args: months(12개월 응답), organizationId(선택 조직), busy(동작 잠금), gap(차액 차트 여부).
 * Returns: 정확한 금액 title과 숫자 라벨을 가진 SVG 막대 차트 HTML.
 * Raises: 없음. Side Effects: 없음. 누락 값에는 막대를 만들지 않는다.
 */
function barChart(months, organizationId, busy, gap = false) {
  const keys = gap ? ['gapWon'] : ['planWon', 'actualWon'];
  const scale = plotScale(months.flatMap(entry => keys.map(key => metricsFor(entry, organizationId)?.[key])), gap);
  const available = months.some(entry => keys.some(key => exactWon(metricsFor(entry, organizationId)?.[key]) !== '—'));
  const hasPartial = !organizationId && months.some(entry => entry.status === 'AVAILABLE' && entry.monthly?.planSource?.status === 'PARTIAL');
  if (!available) return `<div class="timeline-empty">${gap ? '계획 차액이 제공되지 않아 차이 차트를 표시할 수 없습니다.' : '계획·실적 금액이 제공되지 않아 막대 차트를 표시할 수 없습니다.'}</div>`;
  const activeIndex = months.findIndex(entry => entry.active);
  const activeBand = activeIndex < 0 ? '' : `<rect class="timeline-active-band" x="${plotX(activeIndex) - 42}" y="2" width="84" height="236" rx="5"/>`;
  const bars = months.map((entry, index) => keys.map((key, keyIndex) => {
    const value = metricsFor(entry, organizationId)?.[key];
    if (exactWon(value) === '—') return '';
    const x = plotX(index) + (gap ? 0 : keyIndex === 0 ? -17 : 17), y = plotY(value, scale), zero = plotY('0', scale);
    const label = key === 'planWon' ? '계획' : key === 'actualWon' ? '실적' : '차이';
    const partial = !organizationId && key !== 'actualWon' && entry.monthly?.planSource?.status === 'PARTIAL';
    const offset = Number(value) < 0 ? (gap || key === 'actualWon' ? 16 : 31) : key === 'planWon' ? -20 : -7;
    return `<g class="timeline-bar ${gap ? Number(value) < 0 ? 'is-negative' : 'is-positive' : key === 'planWon' ? 'is-plan' : 'is-actual'}" data-month="${entry.month}" data-value="${esc(value)}"${partial ? ' data-plan-partial="true"' : ''}><title>${entry.month}월 ${label} ${esc(exactWon(value, gap))}원${partial ? ' · 일부 조직 계획 기준' : ''}</title><rect x="${x - (gap ? 17 : 12)}" y="${Math.min(y, zero)}" width="${gap ? 34 : 24}" height="${Math.max(1, Math.abs(y - zero))}"/><text x="${x}" y="${y + offset}" text-anchor="middle">${esc(compactAmount(value, gap))}${partial ? '*' : ''}</text></g>`;
  }).join('')).join('');
  return `<div class="timeline-chart-scroll" tabindex="0" role="region" aria-label="${gap ? '월별 계획 차이' : '월별 영업이익 계획 실적'} 차트, 가로 스크롤"><div class="timeline-chart"><svg viewBox="0 0 1200 240" role="img" aria-label="${gap ? '영점을 기준으로 표시한 월별 계획 대비 차이. 음수는 미달, 양수는 초과' : '같은 금액 척도로 비교한 월별 영업이익 계획과 실적'}">${activeBand}${plotAxes(scale)}${bars}</svg>${chartMonths(months, busy, organizationId)}</div></div>${hasPartial ? '<p class="timeline-footnote">* 일부 조직 계획 기준: 계획·차액은 조회된 조직 범위의 값이며 전사 전체 계획으로 해석하지 않습니다.</p>' : ''}`;
}

/**
 * 전사 매출·비용·영업이익의 결측 구간을 끊어 선으로 표시한다.
 * Args: months(12개월 응답), busy(월 선택 잠금).
 * Returns: 전사 자료가 있을 때의 추이 차트·범례·집중 보기 진입. 자료가 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 연간 전망을 월 실적에 합치거나 결측 사이를 연결하지 않는다.
 */
function companyTrend(months, busy) {
  const series = [['revenueWon', '매출', 'revenue'], ['costWon', '비용', 'cost'], ['actualWon', '영업이익', 'op']];
  const values = months.flatMap(entry => series.map(([key]) => metricsFor(entry, '')?.[key]));
  if (!values.some(value => exactWon(value) !== '—')) return '';
  const scale = plotScale(values);
  const lines = series.map(([key, label, className], seriesIndex) => {
    let path = '', connected = false, points = '';
    for (const [index, entry] of months.entries()) {
      const value = metricsFor(entry, '')?.[key];
      if (exactWon(value) === '—') { connected = false; continue; }
      const x = plotX(index), y = plotY(value, scale);
      path += `${connected ? ' L' : ' M'}${x},${y}`;
      connected = true;
      points += `<g data-month="${entry.month}" data-value="${esc(value)}"><title>${entry.month}월 ${label} ${esc(exactWon(value))}원</title><circle cx="${x}" cy="${y}" r="3.5"/><text x="${x}" y="${y + (seriesIndex === 1 ? 16 : -9)}" text-anchor="middle">${esc(compactAmount(value))}</text></g>`;
    }
    return `<g class="timeline-line is-${className}" data-series="${key}"><path d="${path.trim()}"/>${points}</g>`;
  }).join('');
  return `<section class="timeline-section" data-focus-panel="timeline-trend" data-focus-title="전사 손익 추이"><div class="timeline-section-heading"><div><span class="timeline-section-number">03</span><h3>전사 손익 추이</h3><p>매출·비용·영업이익의 월간 실적 · 결측 구간은 연결하지 않습니다.</p></div>${legend([['매출', 'revenue'], ['비용', 'cost'], ['영업이익', 'op']])}<button type="button" class="text-btn focus-panel-open" data-focus-open="timeline-trend" aria-label="전사 손익 추이 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div><div class="timeline-chart-scroll" tabindex="0" role="region" aria-label="전사 매출 비용 영업이익 추이, 가로 스크롤"><div class="timeline-chart"><svg viewBox="0 0 1200 240" role="img" aria-label="전사 월간 매출 비용 영업이익 추이">${plotAxes(scale)}${lines}</svg>${chartMonths(months, busy)}</div></div></section>`;
}

/**
 * 차트의 실제 지표 이름과 색상 범례를 구성한다.
 * Args: items(이름·색상 식별자 배열).
 * Returns: 범례 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function legend(items) {
  return `<div class="timeline-legend">${items.map(([label, className]) => `<span><i class="is-${esc(className)}"></i>${esc(label)}</span>`).join('')}</div>`;
}

/**
 * 조직과 12개월의 교차 표에서 실적·차액·소명 상태를 연결한다.
 * Args: months(12개월 응답), organizations(서버 순서 조직), busy(선택 잠금), selectedId(선택 조직).
 * Returns: 같은 월·조직 선택 버튼을 포함한 가로 스크롤 표.
 * Raises: 없음. Side Effects: 없음. 조직 순위와 월간 금액을 재산정하지 않는다.
 */
function organizationTable(months, organizations, busy, selectedId) {
  if (!organizations.length) return '<div class="timeline-empty">조회 가능한 조직별 월간 자료가 없습니다.</div>';
  const rows = organizations.map(organization => `<tr${String(organization.id) === String(selectedId) ? ' class="is-selected"' : ''}><th scope="row">${esc(organization.name || organization.id)}</th>${months.map(entry => {
    const row = metricsFor(entry, String(organization.id));
    if (entry.status !== 'AVAILABLE' || !row) return `<td class="timeline-muted">${esc(entry.status === 'AVAILABLE' ? '조직 자료 없음' : MONTH_STATUS[entry.status] || '조회 미확인')}</td>`;
    return `<td>${monthButton(entry, `<strong>${amountMarkup(row.actualWon)}</strong><small>차이 ${amountMarkup(row.gapWon, true)}</small><small class="timeline-cell-count">수락 소명 ${esc(acceptedLabel(entry, String(organization.id)))}</small>`, busy, String(organization.id))}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="timeline-table-scroll" tabindex="0" role="region" aria-label="조직별 12개월 영업이익, 가로 스크롤"><table class="timeline-table timeline-org-table"><caption class="timeline-sr-only">조직별 월간 영업이익 실적, 서버 계획 차액과 수락 소명 건수</caption><thead><tr><th scope="col">조직</th>${months.map(entry => `<th scope="col">${monthButton(entry, `${entry.month}월`, busy)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/**
 * 월별 관제의 인증·로딩·오류 상태를 별도로 표시한다.
 * Args: status(상태 식별자), message(표시 메시지).
 * Returns: 상태에 맞는 제목과 메시지 HTML.
 * Raises: 없음. Side Effects: 없음. 오류 시 이전 월별 자료를 표시하지 않는다.
 */
function stateMarkup(status, message) {
  const labels = { 'signed-out': ['계정 연결 후 월별 손익을 확인하세요.', '확정 마스터의 월별 계획·실적과 소명을 함께 조회합니다.'], 'no-basis': ['확정 기준본을 선택하세요.', '조회할 연도와 확정 기준본을 선택하면 월별 손익을 확인할 수 있습니다.'], loading: ['월별 손익을 불러오고 있습니다.', '기준월까지 각 월의 확정본을 확인하고 있습니다.'], error: ['월별 손익을 불러오지 못했습니다.', '조회 기준과 연결 상태를 확인해 주세요.'] };
  const [title, fallback] = labels[status] || labels.error;
  return `<section class="monthly-timeline timeline-state" data-timeline-status="${esc(status)}" role="${status === 'error' ? 'alert' : 'status'}"${status === 'loading' ? ' aria-busy="true"' : ''}><span class="timeline-eyebrow">월별 손익 관제</span><h2>${title}</h2><p>${esc(message || fallback)}</p>${status === 'error' ? '<button type="button" class="timeline-retry" data-timeline-retry>다시 불러오기</button>' : ''}</section>`;
}

/**
 * 확정 마스터의 월별 손익을 표·차트·조직 비교가 이어지는 보고형 화면으로 만든다.
 * Args: basis(조회 범위의 기준 확정본), timeline(월별 서버 응답), status(signed-out/no-basis/loading/error/ready), message(상태 설명), busy(동작 잠금), selectedOrganizationId(선택 조직), activeMasterId(현재 상세를 보는 확정본 ID), mode(all/control/company/organizations).
 * Returns: 현재 기준에 일치하는 월별 관제와 개별 표·차트 집중 보기 진입 HTML 또는 분리된 상태 화면.
 * Raises: 없음. Side Effects: 없음. 조회·이벤트·초점 이동·금액 집계는 수행하지 않는다.
 */
export function monthlyTimelineMarkup({ basis, timeline, status, message, busy = false, selectedOrganizationId = '', activeMasterId = '', mode = 'all' } = {}) {
  if (status !== 'ready') return stateMarkup(status || 'loading', message);
  if (!basis || !timeline?.basis || String(basis.id) !== String(timeline.basis.id) || basis.year !== timeline.basis.year || basis.month !== timeline.basis.month || timeline.period !== 'MONTHLY_SERIES' || timeline.unit !== 'KRW' || timeline.policy !== 'LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS' || !Array.isArray(timeline.months)) return stateMarkup('error', '선택한 기준과 월별 조회 결과가 일치하지 않습니다.');
  const months = monthEntries(timeline, basis, activeMasterId || basis.id), organizations = organizationUnion(months);
  const companyOnly = mode === 'company', organizationsOnly = mode === 'organizations';
  const selectedId = companyOnly ? '' : String(selectedOrganizationId || '');
  const selectedName = selectedId ? organizations.find(organization => String(organization.id) === selectedId)?.name || '선택 조직' : '전사';
  const organizationSection = `<section class="timeline-section" data-focus-panel="timeline-organizations" data-focus-title="조직별 월간 실적과 소명"><div class="timeline-section-heading"><div>${organizationsOnly ? '' : '<span class="timeline-section-number">04</span>'}<h3>조직별 월간 실적과 소명</h3><p>월·조직을 선택해 질문합니다.</p></div><button type="button" class="text-btn focus-panel-open" data-focus-open="timeline-organizations" aria-label="조직별 월간 실적과 소명 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div>${organizationTable(months, organizations, busy, selectedId)}<p class="timeline-footnote">소명 건수는 계획 차이 임계값을 넘은 보고 항목 기준입니다.</p></section>`;
  return `<div class="monthly-timeline" data-timeline-status="ready" data-timeline-mode="${companyOnly ? 'company' : organizationsOnly ? 'organizations' : 'all'}"><header class="timeline-header"><div><span class="timeline-eyebrow">${companyOnly ? '전사 월간 손익' : '월별 손익 관제'}</span><h2>${esc(basis.year)}년 영업이익</h2><p>1월부터 ${esc(basis.month)}월까지 · 월별 확정본 기준</p></div>${companyOnly ? '' : `<label class="timeline-filter">조회 조직<select id="timelineOrganization"${busy ? ' disabled' : ''}><option value=""${!selectedId ? ' selected' : ''}>${organizationsOnly ? '전체 조직' : '전사'}</option>${organizations.map(organization => `<option value="${esc(organization.id)}"${String(organization.id) === selectedId ? ' selected' : ''}>${esc(organization.name || organization.id)}</option>`).join('')}</select></label>`}</header>
    ${companyOnly ? companyMonthSummary(months.find(entry => entry.active)) : ''}
    ${companyOnly ? '' : `<details class="timeline-basis"><summary>조회 기준</summary><p>이전 월 최신 확정본 · 기준월 선택 확정본</p><p class="timeline-policy">각 월의 확정 실적과 해당 월 승인 계획을 비교합니다. 기준월 이후·확정본 없음·조회 미확인은 구분하며, 연간 전망을 월간 실적에 합치지 않습니다.<br>월을 선택하면 아래 조직·소명과 오른쪽 대화가 해당 확정본으로 전환됩니다.</p>${timeline.message ? `<p class="timeline-notice">${esc(timeline.message)}</p>` : ''}</details>`}
    ${organizationsOnly ? organizationSection : ''}
    ${!organizationsOnly || selectedId ? `<section class="timeline-section" data-focus-panel="timeline-profit" data-focus-title="${esc(selectedName)} 월별 영업이익"><div class="timeline-section-heading"><div>${companyOnly || organizationsOnly ? '' : '<span class="timeline-section-number">01</span>'}<h3>${esc(selectedName)} 월별 영업이익</h3><p>억 원 요약 · 정확한 금액은 숫자에 마우스를 올려 확인</p></div>${legend([['계획', 'plan'], ['실적', 'actual']])}<button type="button" class="text-btn focus-panel-open" data-focus-open="timeline-profit" aria-label="${esc(selectedName)} 월별 영업이익 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div>${barChart(months, selectedId, busy)}${monthlyTable(months, selectedId, busy, companyOnly)}</section>` : ''}
    ${!companyOnly && !organizationsOnly ? `<section class="timeline-section" data-focus-panel="timeline-gap" data-focus-title="${esc(selectedName)} 계획 대비 차이"><div class="timeline-section-heading"><div><span class="timeline-section-number">02</span><h3>${esc(selectedName)} 계획 대비 차이</h3><p>실적 − 계획 · 음수는 미달, 양수는 초과</p></div>${legend([['계획 미달', 'negative'], ['계획 초과', 'positive']])}<button type="button" class="text-btn focus-panel-open" data-focus-open="timeline-gap" aria-label="${esc(selectedName)} 계획 대비 차이 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div>${barChart(months, selectedId, busy, true)}</section>${companyTrend(months, busy)}${organizationSection}` : ''}
    </div>`;
}
