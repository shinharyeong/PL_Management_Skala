import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { formatCompactNumber } from './display-numbers.js';

const PLOT = Object.freeze({ left: 94, top: 32, width: 1080, height: 190 });
const SERIES = Object.freeze([
  { key: 'planWon', label: '계획', style: 'plan' },
  { key: 'actualWon', label: '실적', style: 'actual' },
  { key: 'adjustedOperatingProfitWon', label: '가정 적용', style: 'adjusted' }
]);
const STATUS = Object.freeze({ AFTER_BASIS: '기준월 이후', NO_CONFIRMED_MASTER: '확정본 없음', UNAVAILABLE: '실적 미확인', ORGANIZATION_UNAVAILABLE: '조직 실적 없음' });

/**
 * 서버 원 금액을 반올림 여부가 드러나는 짧은 차트 값으로 표시한다.
 * Args: value(원 단위 문자열), signed(양수 부호 표시).
 * Returns: 금액 표시 또는 미확인 대시. Raises: 없음. Side Effects: 없음. 금액을 계산하지 않는다.
 */
function amountLabel(value, signed = false) {
  if (exactWon(value) === '—') return '—';
  return Math.abs(Number(value)) < 100000000 ? `${exactWon(value, signed)}원`
    : formatCompactNumber(value, { unit: '억', scale: 8, signed });
}

/**
 * 정확한 원값을 title에 보존해 표 안에 표시한다.
 * Args: value(서버 원값), signed(증감 부호 표시), partial(일부 계획 비교 여부).
 * Returns: HTML. Raises: 없음. Side Effects: 없음.
 */
function amountMarkup(value, signed = false, partial = false) {
  const exact = exactWon(value, signed);
  return exact === '—' ? '<span class="workforce-profit-missing">—</span>'
    : `<span title="${esc(exact)}원${partial ? ' · 일부 계획 기준' : ''}">${esc(amountLabel(value, signed))}</span>${partial ? '<small class="workforce-profit-partial">일부 계획</small>' : ''}`;
}

/**
 * 월별 맨먼스 증감의 0과 음수를 그대로 표시한다.
 * Args: value(서버 정수), signed(양수 부호 표시).
 * Returns: 단위가 있는 문자열 또는 대시. Raises: 없음. Side Effects: 없음.
 */
export function manMonthLabel(value, signed = false) {
  if (!Number.isSafeInteger(value)) return '—';
  return `${signed && value > 0 ? '+' : ''}${value.toLocaleString('ko-KR')} M/M`;
}

/**
 * 특정 월의 한 건만 선택하고 누락·중복 월은 사용하지 않는다.
 * Args: rows(월별 결과 배열), month(월).
 * Returns: 해당 월의 객체 또는 null. Raises: 없음. Side Effects: 없음.
 */
function oneMonth(rows, month) {
  const matches = Array.isArray(rows) ? rows.filter(row => row?.month === month) : [];
  return matches.length === 1 ? matches[0] : null;
}

/**
 * 같은 연도·대상의 손익 비교 결과만 표시할 수 있는지 확인한다.
 * Args: result(서버 시뮬레이션 결과).
 * Returns: 확인한 비교 또는 null. Raises: 없음. Side Effects: 없음.
 */
function checkedComparison(result) {
  const comparison = result?.profitComparison, basis = comparison?.basis, scope = comparison?.scope;
  if (result?.kind !== 'WORKFORCE_SIMULATION' || !basis || !/^[1-9]\d*$/.test(String(basis.id))
    || !Number.isInteger(basis.year) || !Number.isInteger(basis.month) || basis.month < 1 || basis.month > 12
    || result.inputs?.year !== basis.year || !scope || typeof scope.name !== 'string' || !scope.name.trim()
    || !['COMPANY', 'ORGANIZATION'].includes(scope.type)
    || scope.type === 'COMPANY' && scope.organizationId != null
    || scope.type === 'ORGANIZATION' && !/^[1-9]\d*$/.test(String(scope.organizationId))
    || !Array.isArray(comparison.months) || !Array.isArray(comparison.scenarios) || !Array.isArray(result.scenarios)) return null;
  return comparison;
}

/**
 * 월별 원천과 동일 시나리오의 서버 값을 합계·차감 없이 연결한다.
 * Args: comparison(확인한 손익 비교), scenario(선택한 손익 시나리오), workforce(동일 인력 시나리오).
 * Returns: 12개월의 표·차트 표시 자료. Raises: 없음. Side Effects: 없음. 결측 손익을 비용 영향으로 대체하지 않는다.
 */
function joinedMonths(comparison, scenario, workforce) {
  return Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const source = oneMonth(comparison.months, month), projected = oneMonth(scenario.months, month), labor = oneMonth(workforce.months, month);
    const sameBasis = source?.basis?.year === comparison.basis.year && source.basis.month === month
      && source.basis.id != null && (month !== comparison.basis.month || String(source.basis.id) === String(comparison.basis.id));
    const available = month <= comparison.basis.month && source?.status === 'AVAILABLE' && sameBasis;
    const aligned = available && exactWon(source.actualWon) !== '—' && projected?.baselineOperatingProfitWon === source.actualWon;
    const planPeriod = available && source.planSource?.year === comparison.basis.year
      && source.planSource.fromMonth === month && source.planSource.toMonth === month;
    return { month, status: month > comparison.basis.month ? 'AFTER_BASIS' : available ? 'AVAILABLE' : source?.status === 'AVAILABLE' ? 'UNAVAILABLE' : source?.status || 'UNAVAILABLE',
      basis: available ? source.basis : null, planSource: available ? source.planSource : null,
      actualWon: available ? source.actualWon : null, planWon: planPeriod ? source.planWon : null,
      adjustedOperatingProfitWon: aligned ? projected.adjustedOperatingProfitWon : null,
      adjustedGapWon: aligned && planPeriod && exactWon(source.gapWon) !== '—' && projected.baselineGapWon === source.gapWon ? projected.adjustedGapWon : null,
      deltaManMonths: labor?.deltaManMonths, deltaCostWon: labor?.deltaCostWon };
  });
}

/**
 * 같은 원 단위 값으로 세 계열의 공통 차트 척도를 만든다.
 * Args: months(표시할 12개월).
 * Returns: 숫자 좌표용 범위와 정확한 끝값 문자열. Raises: 없음. Side Effects: 없음.
 */
function chartScale(months) {
  let minimum = 0, maximum = 0, minimumRaw = '0', maximumRaw = '0';
  for (const row of months) for (const series of SERIES) {
    const value = row[series.key];
    if (exactWon(value) === '—' || !Number.isFinite(Number(value))) continue;
    const number = Number(value);
    if (number < minimum) { minimum = number; minimumRaw = value; }
    if (number > maximum) { maximum = number; maximumRaw = value; }
  }
  return { minimum, maximum: maximum === minimum ? minimum + 1 : maximum,
    ticks: [...new Set([maximumRaw, '0', minimumRaw])] };
}

/**
 * 월별 점을 공통 좌표로 옮긴다.
 * Args: month(월), value(서버 원값), scale(차트 척도).
 * Returns: x/y 좌표. Raises: 없음. Side Effects: 없음. Number는 그림 배치에만 사용한다.
 */
function chartPoint(month, value, scale) {
  return { x: PLOT.left + (month - 0.5) * PLOT.width / 12,
    y: PLOT.top + (scale.maximum - Number(value)) / (scale.maximum - scale.minimum) * PLOT.height };
}

/**
 * 계획·실적·가정 적용 영업이익을 누락 구간을 끊은 선으로 표시한다.
 * Args: months(연결한 월별 값).
 * Returns: SVG 차트. Raises: 없음. Side Effects: 없음. 가정 결과나 원 실적을 계산·수정하지 않는다.
 */
function profitChart(months) {
  const scale = chartScale(months);
  const axes = scale.ticks.map(value => {
    const point = chartPoint(1, value, scale);
    return `<g class="workforce-profit-grid"><line x1="${PLOT.left}" x2="${PLOT.left + PLOT.width}" y1="${point.y}" y2="${point.y}"/><text x="${PLOT.left - 10}" y="${point.y + 4}" text-anchor="end">${esc(amountLabel(value))}</text></g>`;
  }).join('');
  const lines = SERIES.map(series => {
    let connected = false, path = '', points = '';
    for (const row of months) {
      const value = row[series.key];
      if (exactWon(value) === '—') { connected = false; continue; }
      const { x, y } = chartPoint(row.month, value, scale);
      path += `${connected ? ' L' : ' M'}${x},${y}`; connected = true;
      points += `<g data-profit-month="${row.month}" data-value="${esc(value)}"><title>${row.month}월 ${series.label} ${esc(exactWon(value))}원${series.style === 'plan' && row.planSource?.status === 'PARTIAL' ? ' · 일부 계획 기준' : ''}</title><circle cx="${x}" cy="${y}" r="${series.style === 'adjusted' ? '4' : '3'}"/>${series.style === 'adjusted' ? `<text x="${x}" y="${y - 12}" text-anchor="middle">${esc(amountLabel(value))}</text>` : ''}</g>`;
    }
    return `<g class="workforce-profit-line is-${series.style}" data-profit-series="${series.key}"><path d="${path.trim()}"/>${points}</g>`;
  }).join('');
  const labels = months.map(row => `<text class="workforce-profit-month" x="${chartPoint(row.month, '0', scale).x}" y="252" text-anchor="middle">${row.month}월</text>`).join('');
  return `<svg viewBox="0 0 1200 274" role="img" aria-label="월별 계획·실적·인력 가정 적용 영업이익">${axes}${lines}${labels}</svg>`;
}

/**
 * 인력 투입량에서 비용·영업이익까지 같은 월의 서버 값을 표로 보여준다.
 * Args: months(연결한 월별 결과).
 * Returns: 12개월 표 HTML. Raises: 없음. Side Effects: 없음.
 */
function profitTable(months) {
  const rows = [
    { key: 'planWon', label: '영업이익 계획' }, { key: 'actualWon', label: '영업이익 실적' },
    { key: 'deltaManMonths', label: '인력 투입 증감', mm: true }, { key: 'deltaCostWon', label: '인건비 증감', signed: true },
    { key: 'adjustedOperatingProfitWon', label: '가정 적용 영업이익', emphasis: true },
    { key: 'adjustedGapWon', label: '가정 적용 계획 차이', signed: true }
  ];
  return `<table class="workforce-profit-table"><thead><tr><th scope="col">구분</th>${months.map(row => `<th scope="col">${row.month}월${row.status === 'AVAILABLE' ? '' : `<small>${esc(STATUS[row.status] || '실적 미확인')}</small>`}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr${row.emphasis ? ' class="is-emphasis"' : ''}><th scope="row">${row.label}</th>${months.map(month => `<td data-profit-cell="${row.key}:${month.month}">${row.mm ? esc(manMonthLabel(month[row.key], true)) : amountMarkup(month[row.key], row.signed, ['planWon', 'adjustedGapWon'].includes(row.key) && month.planSource?.status === 'PARTIAL')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

/**
 * 실제로 연결한 월별 확정본과 승인 계획 출처만 접어서 표시한다.
 * Args: months(확인한 월별 자료), note(서버의 비교 가정).
 * Returns: 출처 details HTML. Raises: 없음. Side Effects: 없음.
 */
function sourceDetails(months, note) {
  const available = months.filter(row => row.basis);
  return `<details class="workforce-profit-sources"><summary>조회 기준·계산 가정</summary><p>${esc(note || '기존 실적에 인력 비용 증감만 반영한 가정입니다. 확정 실적과 매출·기타 비용은 변경하지 않습니다.')}</p><ul>${available.map(row => `<li>${row.month}월 · ${esc(row.basis.label || row.basis.id)} · ${esc(row.planSource?.label || '승인 계획 출처 미확인')}${row.planSource?.status === 'PARTIAL' ? ' · 일부 조직 계획 기준' : ''}</li>`).join('')}</ul></details>`;
}

/**
 * 같은 인력 시나리오의 맨먼스·비용 변화를 월별 영업이익과 연결해 표시한다.
 * Args: result(서버 결과), selectedScenarioId(선택 시나리오), embedded(손익 화면 내 표시), busy(동작 잠금).
 * Returns: 표·차트·출처와 화면 연결 버튼 HTML. 연결 결과가 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 비용·손익 계산이나 API 호출을 하지 않는다.
 */
export function workforceProfitMarkup({ result, selectedScenarioId = '', embedded = false, busy = false } = {}) {
  if (!result?.profitComparison) return '';
  const comparison = checkedComparison(result);
  if (!comparison) return '<p class="workforce-profit-state" role="status">손익 연결 기준을 확인하지 못했습니다. 다시 계산해 주세요.</p>';
  const candidates = comparison.scenarios.filter(item => typeof item?.id === 'string'
    && comparison.scenarios.filter(other => other?.id === item.id).length === 1
    && result.scenarios.filter(other => other?.id === item.id).length === 1);
  const selected = candidates.find(item => item.id === selectedScenarioId) || candidates[0];
  if (!selected) return '<p class="workforce-profit-state" role="status">같은 시나리오의 손익 결과를 확인하지 못했습니다.</p>';
  const labor = result.scenarios.find(item => item.id === selected.id);
  const months = joinedMonths(comparison, selected, labor), lock = busy ? ' disabled' : '';
  const available = months.filter(row => exactWon(row.actualWon) !== '—').length;
  return `<section id="workforceProfit" tabindex="-1" class="workforce-profit${embedded ? ' is-embedded' : ''}" aria-label="인력 가정과 월별 영업이익"><header class="workforce-profit-heading"><div><span class="workforce-profit-kicker">${esc(comparison.scope.name)} · ${comparison.basis.year}년</span><h3>월별 영업이익 연결</h3><p>실적 기준 가정 · ${comparison.basis.month}월 확정본${result.baselineSource?.source === 'MOCK' ? ' · <span class="workforce-mock-badge">목업 인력 기준</span>' : ''}</p></div><label><span>비교 시나리오</span><select data-workforce-profit-scenario aria-label="영업이익에 적용할 시나리오"${lock}>${candidates.map(item => `<option value="${esc(item.id)}"${item.id === selected.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label></header>
    <div class="workforce-profit-legend">${SERIES.map(series => `<span><i class="is-${series.style}"></i>${series.label}</span>`).join('')}${months.some(month => month.planSource?.status === 'PARTIAL') ? '<span class="workforce-profit-partial">일부 계획 포함</span>' : ''}</div>
    ${available ? '' : '<p class="workforce-profit-state">연결할 월별 실적이 없습니다. 인력 투입량과 비용 변화만 확인할 수 있습니다.</p>'}
    <div class="workforce-profit-scroll" role="region" tabindex="0" aria-label="월별 영업이익 그래프, 가로 스크롤">${profitChart(months)}</div>
    <div class="workforce-profit-scroll" role="region" tabindex="0" aria-label="맨먼스와 영업이익 연결 표, 가로 스크롤">${profitTable(months)}</div>
    <p class="workforce-profit-note">1명 × 1개월 = 1 M/M · 인건비 증감만 반영 · 실적 없는 월은 손익 가정 미산출</p>
    ${sourceDetails(months, comparison.note)}<footer class="workforce-profit-actions">${embedded ? `<button type="button" class="text-btn" data-workspace-view="workforce"${lock}>인력 가정 수정</button><button type="button" class="text-btn" data-workforce-clear-profit${lock}>가정 비교 닫기</button>` : `<button type="button" class="text-btn" data-workforce-show-profit="true"${lock}>영업이익에서 보기</button>`}</footer></section>`;
}
