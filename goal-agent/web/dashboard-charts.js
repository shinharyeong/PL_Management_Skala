import { exactWon } from './monthly-pnl.js';
import { formatCompactNumber } from './display-numbers.js';
import { escapeHtml as esc } from './presentation.js';

/**
 * 차트용 금액을 읽기 쉬운 단위로 표시하고 작은 음수의 부호를 보존한다.
 * Args: value(원 단위 십진 문자열), signed(양수 부호 표시 여부).
 * Returns: 억 원 요약 또는 작은 금액의 정확한 원 표시. 결측은 —.
 * Raises: 없음. Side Effects: 없음. 반올림된 값은 약을 표시한다.
 */
function chartAmount(value, signed = false) {
  const exact = exactWon(value, signed);
  if (exact === '—') return exact;
  if (Math.abs(Number(value)) < 100000000) return `${exact}원`;
  const negative = value.startsWith('-');
  const compact = formatCompactNumber(negative ? value.slice(1) : value, { unit: '억', scale: 8 });
  const sign = negative ? '−' : signed ? '+' : '';
  return compact.startsWith('약 ') ? `약 ${sign}${compact.slice(2)}` : `${sign}${compact}`;
}

/**
 * 금액 배열의 공통 영점과 막대 배치 범위를 구한다.
 * Args: values(원 단위 문자열 배열), symmetric(양·음수 범위를 대칭으로 설정할지).
 * Returns: 최소 좌표·범위·영점·실제 끝값 눈금. 모두 0이면 중앙 영점만 표시한다.
 * Raises: 없음. Side Effects: 없음. 숫자 변환은 차트 배치에만 쓰며 금액·차이·순위를 계산하지 않는다.
 */
function chartScale(values, symmetric = false) {
  let minimum = 0, maximum = 0, minimumRaw = '0', maximumRaw = '0';
  for (const value of values) {
    if (exactWon(value) === '—') continue;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) continue;
    if (numeric < minimum) { minimum = numeric; minimumRaw = value; }
    if (numeric > maximum) { maximum = numeric; maximumRaw = value; }
  }
  if (minimum === maximum) return { minimum: -1, range: 2, zero: 50, ticks: [{ position: 50, value: '0' }] };
  if (symmetric) {
    const limit = Math.max(-minimum, maximum);
    const raw = -minimum > maximum ? minimumRaw.slice(1) : maximumRaw;
    minimum = -limit; maximum = limit; minimumRaw = `-${raw}`; maximumRaw = raw;
  }
  const range = maximum - minimum, zero = -minimum / range * 100;
  const ticks = [{ position: 0, value: minimumRaw }, { position: 100, value: maximumRaw }];
  if (minimum < 0 && maximum > 0) ticks.splice(1, 0, { position: zero, value: '0' });
  return { minimum, range, zero, ticks };
}

/**
 * 공통 척도의 숫자 눈금과 영점 위치를 표시한다.
 * Args: scale(검증된 배치 범위).
 * Returns: 행의 막대 영역과 정렬된 눈금 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function chartAxis(scale) {
  return `<div class="erp-viz-axis" aria-hidden="true"><div>${scale.ticks.map(tick =>
    `<span data-edge="${tick.position === 0 ? 'start' : tick.position === 100 ? 'end' : 'middle'}" style="left:${tick.position}%">${esc(chartAmount(tick.value))}</span>`
  ).join('')}</div></div>`;
}

/**
 * 숫자 라벨과 동일 척도의 막대를 같은 행에 구성한다.
 * Args: value(원 단위 금액), scale(공통 척도), signed(차액 부호 표시 여부).
 * Returns: 원 단위 상세를 포함한 막대와 숫자 HTML. 결측은 빈 막대와 미제공 문구.
 * Raises: 없음. Side Effects: 없음. 막대 위치만 근사 좌표를 사용한다.
 */
function chartBar(value, scale, signed = false) {
  const exact = exactWon(value, signed);
  if (exact === '—') return '<span class="erp-viz-plot erp-viz-plot--missing" aria-hidden="true"></span><strong class="erp-viz-amount erp-viz-muted">미제공</strong>';
  const numeric = Number(value);
  const left = (Math.min(numeric, 0) - scale.minimum) / scale.range * 100;
  const width = Math.abs(numeric) / scale.range * 100;
  return `<span class="erp-viz-plot" aria-hidden="true"><span class="erp-viz-zero" style="left:${scale.zero}%"></span>
    <span class="erp-viz-bar" data-sign="${numeric < 0 ? 'negative' : 'positive'}" data-zero="${numeric === 0}" style="left:${left}%;width:${width}%"></span></span>
    <strong class="erp-viz-amount" data-sign="${numeric < 0 ? 'negative' : 'positive'}" title="${esc(exact)}원">${esc(chartAmount(value, signed))}</strong>`;
}

/**
 * 조직 영업이익 또는 서버의 계획 차액을 가로 막대로 표시한다.
 * Args: monthly(현재 월간 요약), basis(확정 기준), busy(동작 잠금), metric(actual 또는 gap).
 * Returns: 실제 조직 순서를 유지한 막대 차트·지표 선택·집중 보기 버튼.
 * Raises: 없음. Side Effects: 없음. 계획·실적 차액을 새로 계산하지 않는다.
 */
function organizationChart(monthly, basis, busy, metric) {
  const gap = metric === 'gap', key = gap ? 'gapWon' : 'actualWon';
  const rows = Array.isArray(monthly.organizations) ? monthly.organizations : [];
  const available = rows.some(row => exactWon(row[key]) !== '—');
  const scale = chartScale(rows.map(row => row[key]), gap);
  const bars = rows.map(row => {
    const organization = row.organization;
    const exact = exactWon(row[key], gap);
    const title = `${organization.name} · ${gap ? '계획 대비 차이' : '영업이익 실적'} ${exact === '—' ? '미제공' : `${exact}원`}`;
    return `<button type="button" class="erp-viz-row" data-dashboard-topic="organization" data-dashboard-organization="${esc(organization.id)}"
      aria-label="${esc(title)}에 대해 Agent에 질문" title="${esc(title)}"${busy ? ' disabled' : ''}>
      <span class="erp-viz-label">${esc(organization.name)}</span>${chartBar(row[key], scale, gap)}</button>`;
  }).join('');
  const source = gap ? monthly.planSource?.label || '승인 계획 비교값 미제공' : '확정 마스터의 월간 실적';
  return `<section class="erp-viz-card erp-viz-organizations" data-focus-panel="organization-chart" data-focus-title="조직별 영업이익" aria-labelledby="erp-viz-org-title">
    <div class="erp-viz-heading"><div><h3 id="erp-viz-org-title">조직별 영업이익</h3><p>${basis.year}년 ${basis.month}월 · 억 원 요약, 1억 미만은 원</p></div>
      <button type="button" class="text-btn focus-panel-open" data-focus-open="organization-chart" aria-label="조직별 영업이익 차트 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button><div class="erp-viz-switch" aria-label="영업이익 차트 지표">
        <button type="button" data-dashboard-metric="actual" aria-pressed="${!gap}"${busy ? ' disabled' : ''}>실적</button>
        <button type="button" data-dashboard-metric="gap" aria-pressed="${gap}"${busy ? ' disabled' : ''}>계획 대비 차이</button>
      </div></div>
    <p class="erp-viz-source">${esc(source)}</p>
    ${available ? `${chartAxis(scale)}<div class="erp-viz-bars">${bars}</div>` : `<div class="erp-viz-empty"><strong>${gap ? '승인 계획 비교값 미제공' : '확정 실적 미제공'}</strong><p>${gap ? '현재 기준본에서 조직별 영업이익의 계획 차이를 확인할 수 없습니다.' : '현재 기준본에서 조직별 영업이익을 확인할 수 없습니다.'}</p></div>`}
    <p class="erp-viz-note">조직을 선택해 관련 소명을 질문할 수 있습니다. 원 단위 금액은 막대에 마우스를 올리거나 수치 상세에서 확인합니다.</p>
  </section>`;
}

/**
 * 조회 범위 전체 소명 건수를 상태별 도넛으로 표시한다.
 * Args: scope(전체 수락·수락 전 집계), busy(질문 잠금).
 * Returns: 숫자 범례와 집중 보기 진입이 있는 도넛. 0건·조회 불가는 중립 원과 상태를 표시한다.
 * Raises: 없음. Side Effects: 없음. 비율은 시각화에만 사용하고 수락을 업무 완료로 해석하지 않는다.
 */
function explanationStatus(scope, busy) {
  const available = scope?.status === 'AVAILABLE' && Number.isSafeInteger(scope.acceptedCount) && scope.acceptedCount >= 0
    && Number.isSafeInteger(scope.reviewingCount) && scope.reviewingCount >= 0;
  const accepted = available ? scope.acceptedCount : 0, reviewing = available ? scope.reviewingCount : 0;
  const total = accepted + reviewing;
  const angle = total ? accepted / total * 360 : 0;
  const middle = available ? total.toLocaleString('ko-KR') : '—';
  return `<section class="erp-viz-card erp-viz-status" data-focus-panel="explanation-status" data-focus-title="소명 수락 현황" aria-labelledby="erp-viz-status-title">
    <div class="erp-viz-heading"><div><h3 id="erp-viz-status-title">소명 수락 현황</h3><p>계획 차이 임계값을 넘은 보고 항목</p></div><button type="button" class="text-btn focus-panel-open" data-focus-open="explanation-status" aria-label="소명 수락 현황 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div>
    <div class="erp-viz-donut" data-empty="${!total || !available}" style="--accepted-angle:${angle}deg" role="img"
      aria-label="${available ? `수락 ${accepted}건, 수락 전 ${reviewing}건` : '소명 수락 현황 미확인'}">
      <div><strong>${middle}</strong><span>${available ? '조회 범위' : '조회 미확인'}</span>${available ? '<small>건</small>' : ''}</div></div>
    <div class="erp-viz-status-legend">
      <button type="button" data-dashboard-topic="explanations"${busy || !available ? ' disabled' : ''}><span><i data-state="accepted"></i>수락</span><strong>${available ? accepted.toLocaleString('ko-KR') : '—'}<small>건</small></strong></button>
      <button type="button" data-dashboard-topic="reviewing"${busy || !available ? ' disabled' : ''}><span><i data-state="reviewing"></i>수락 전</span><strong>${available ? reviewing.toLocaleString('ko-KR') : '—'}<small>건</small></strong></button>
    </div>
    <p class="erp-viz-note">${available ? total ? '수락 상태별 숫자를 선택해 해당 소명을 질문할 수 있습니다.' : '현재 조회 범위에 소명 항목이 없습니다.' : '이 기준본의 소명 수락 현황을 확인할 수 없습니다.'}</p>
  </section>`;
}

/**
 * 같은 조직·기준월·비교의 수락 소명 미리보기를 선택한다.
 * Args: monthly(월간 요약), basis(현재 확정 기준).
 * Returns: 서버 순서의 소명 항목과 조직. 조회 범위가 다르거나 차액이 없으면 제외한다.
 * Raises: 없음. Side Effects: 없음. 항목 차액을 합산하거나 순위를 부여하지 않는다.
 */
function acceptedCases(monthly, basis) {
  const cases = [];
  if (monthly.explanationScope?.status !== 'AVAILABLE') return cases;
  for (const row of monthly.organizations || []) {
    for (const item of row.explanationCases || []) {
      if (item.status !== 'ACCEPTED' || item.year !== basis.year || item.month !== basis.month || item.comparison !== 'ACTUAL_VS_PLAN'
        || typeof item.explanationId !== 'string' || !/^\d+$/.test(item.explanationId) || exactWon(item.gapWon) === '—'
        || typeof item.reason !== 'string' || !item.reason.trim()) continue;
      cases.push({ ...item, organization: row.organization });
    }
  }
  return cases;
}

/**
 * 수락 소명의 보고 항목 차액과 실제 사유를 발산 막대로 연결한다.
 * Args: monthly(월간 요약), basis(현재 확정 기준), busy(소명 선택 잠금).
 * Returns: 일부 수락 항목의 차액 차트·나머지 미리보기 펼치기·집중 보기 진입.
 * Raises: 없음. Side Effects: 없음. 모든 미리보기는 같은 척도를 사용한다.
 */
function explanationChart(monthly, basis, busy) {
  const cases = acceptedCases(monthly, basis), scope = monthly.explanationScope;
  const available = scope?.status === 'AVAILABLE';
  const scale = chartScale(cases.map(item => item.gapWon), true);
  let visible = '', remaining = '';
  for (const [index, item] of cases.entries()) {
    const label = `${item.organization.name} · ${item.item}`;
    const row = `<button type="button" class="erp-viz-row erp-viz-case-row" data-dashboard-topic="explanation-case"
      data-dashboard-organization="${esc(item.organization.id)}" data-dashboard-case="${esc(item.explanationId)}"
      title="${esc(label)} · 항목 차액 ${esc(exactWon(item.gapWon, true))}원" aria-label="${esc(label)}의 수락 소명 원문 확인"${busy ? ' disabled' : ''}>
      <span class="erp-viz-label"><strong>${esc(item.item)}</strong><small>${esc(item.organization.name)}</small></span>
      ${chartBar(item.gapWon, scale, true)}
      <span class="erp-viz-reason">${esc(item.reason)}${item.reasonTruncated ? '…' : ''}</span></button>`;
    if (index < 6) visible += row;
    else remaining += row;
  }
  const count = available && Number.isSafeInteger(scope.acceptedCount) ? `수락 ${scope.acceptedCount}건 · 미리보기 ${cases.length}건` : '미리보기 미확인';
  return `<section class="erp-viz-card erp-viz-explanations" data-focus-panel="explanation-chart" data-focus-title="수락 소명 항목의 계획 차이" aria-labelledby="erp-viz-cases-title">
    <div class="erp-viz-heading"><div><h3 id="erp-viz-cases-title">수락 소명 항목의 계획 차이</h3><p>보고 항목별 차액과 사유 · 억 원 요약, 1억 미만은 원</p></div><span class="erp-viz-preview-count">${count}</span><button type="button" class="text-btn focus-panel-open" data-focus-open="explanation-chart" aria-label="수락 소명 항목의 계획 차이 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div>
    ${cases.length ? `${chartAxis(scale)}<div class="erp-viz-bars">${visible}</div>${remaining ? `<details class="erp-viz-more"><summary>미리보기 ${cases.length - 6}건 더 보기</summary><div class="erp-viz-bars">${remaining}</div></details>` : ''}`
      : `<div class="erp-viz-empty"><strong>${available ? '표시할 수락 소명 항목이 없습니다.' : '이 기준본의 수락 소명을 확인할 수 없습니다.'}</strong></div>`}
    <p class="erp-viz-note">항목을 선택하면 같은 소명의 원문을 엽니다. 각 막대는 보고 항목의 차액이며 조직 전체 영업이익 차이와 별도로 확인합니다.</p>
  </section>`;
}

/**
 * 확정 월간 자료의 성격에 맞는 손익·상태·소명 차트를 구성한다.
 * Args: monthly(검증된 월간 요약), basis(확정 기준), busy(동작 잠금), organizationMetric(actual 또는 gap), mode(all/organizations/explanations/company).
 * Returns: 요청한 영역의 차트 HTML. 전사 모드 또는 월간 자료가 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 기존 조회값과 소명 선택 식별자를 그대로 사용한다.
 */
export function dashboardCharts({ monthly, basis, busy = false, organizationMetric = 'actual', mode = 'all' } = {}) {
  if (monthly?.status !== 'AVAILABLE' || !basis || !['all', 'control', 'organizations', 'explanations'].includes(mode)) return '';
  const organizations = mode !== 'explanations' ? organizationChart(monthly, basis, busy, organizationMetric === 'gap' ? 'gap' : 'actual') : '';
  const explanations = mode !== 'organizations' ? `${explanationStatus(monthly.explanationScope, busy)}${explanationChart(monthly, basis, busy)}` : '';
  return `<div class="erp-viz-grid" data-chart-mode="${mode}">${organizations}${explanations}</div>`;
}
