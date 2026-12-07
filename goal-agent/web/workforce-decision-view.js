import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { formatCompactNumber } from './display-numbers.js';
import { manMonthLabel } from './workforce-profit-view.js';
import { workforceComparisonMarkup } from './workforce-comparison-view.js';

const STATUS = Object.freeze({ NOT_SET: ['조건 미설정', 'neutral'], PARTIAL: ['조건 일부 설정', 'partial'], FEASIBLE: ['조건 충족', 'good'], INFEASIBLE: ['조건 미충족', 'bad'] });
const DRIVERS = Object.freeze([
  { key: 'baselineCostWon', label: '기준 인건비', type: 'total' },
  { key: 'hireCostWon', label: '채용', type: 'change' },
  { key: 'exitCostWon', label: '퇴직', type: 'change' },
  { key: 'payAdjustmentCostWon', label: '인건비 조정', type: 'change' },
  { key: 'oneTimeCostWon', label: '일회성 비용', type: 'change' },
  { key: 'totalCostWon', label: '가정 적용', type: 'total' }
]);

/**
 * 금액 크기에 맞는 억·만·원 단위 라벨을 선택한다.
 * Args: value(서버 원 문자열), signed(증감 부호 여부), compact(차트용 짧은 단위 여부).
 * Returns: 표시용 금액 문자열. 결측은 —이며 작은 비영 금액을 0으로 바꾸지 않는다.
 * Raises: 없음. Side Effects: 없음. 금액을 계산하지 않고 서버 원값의 표시 단위만 고른다.
 */
function moneyLabel(value, signed = false, compact = false) {
  if (exactWon(value) === '—') return '—';
  const digits = String(value).replace(/^-/, '').split('.')[0].replace(/^0+/, '').length;
  const options = digits >= 9 ? { unit: compact ? '억' : '억 원', scale: 8, signed } : digits >= 5 ? { unit: compact ? '만' : '만 원', scale: 4, signed } : { unit: '원', signed };
  return formatCompactNumber(value, options);
}

/**
 * 원 금액을 표시용 단위로 축약하고 정확한 원문을 보존한다.
 * Args: value(서버 원 문자열), signed(증감 부호 여부).
 * Returns: 정확한 title을 가진 금액 HTML 또는 결측 표시.
 * Raises: 없음. Side Effects: 없음. 비용·판정 값을 계산하지 않는다.
 */
function money(value, signed = false) {
  if (exactWon(value) === '—') return '<span class="wf-missing">—</span>';
  return `<span title="${esc(exactWon(value, signed))}원">${esc(moneyLabel(value, signed))}</span>`;
}

/**
 * 백엔드가 제공한 조건 판정 상태를 라벨과 색상으로 표시한다.
 * Args: status(허용된 서버 상태).
 * Returns: 판정 배지 HTML. 알 수 없는 상태는 확인 필요로 표시한다.
 * Raises: 없음. Side Effects: 없음. 충족 여부를 추정하거나 계산하지 않는다.
 */
function decisionBadge(status) {
  const [label, tone] = Object.hasOwn(STATUS, status) ? STATUS[status] : ['판정 확인 필요', 'neutral'];
  return `<span class="wf-decision-badge is-${tone}">${label}</span>`;
}

/**
 * 표시할 월 한 건을 중복·누락 없이 선택한다.
 * Args: scenario(시나리오 결과), month(선택 월).
 * Returns: 유일한 월 결과 또는 null.
 * Raises: 없음. Side Effects: 없음. 없는 월을 보충하지 않는다.
 */
function selectedMonthResult(scenario, month) {
  const items = Array.isArray(scenario?.months) ? scenario.months.filter(item => item?.month === month) : [];
  return items.length === 1 ? items[0] : null;
}

/**
 * 워터폴의 서버 금액 합계와 부호를 정확한 정수 계수로 검증한다.
 * Args: breakdown(기준·채용·퇴직·조정·일회성·총액·증감 원 문자열).
 * Returns: 합계와 차이가 일치하는 객체 또는 null. 일회성 비용 미지원 이전 결과는 해당 항목을 0으로 표시한다.
 * Raises: 없음. Side Effects: 없음. 합산값을 업무 결과로 출력하거나 원값을 고치지 않는다.
 */
function checkedBreakdown(breakdown) {
  if (breakdown && !Object.hasOwn(breakdown, 'oneTimeCostWon')) breakdown = { ...breakdown, oneTimeCostWon: '0' };
  const keys = [...DRIVERS.map(item => item.key), 'deltaCostWon'];
  if (!breakdown || !keys.every(key => typeof breakdown[key] === 'string' && breakdown[key].length <= 100 && /^-?\d+(?:\.\d{1,12})?$/.test(breakdown[key]))) return null;
  const places = Math.max(...keys.map(key => (breakdown[key].split('.')[1] || '').length));
  const amounts = keys.map(key => {
    const raw = breakdown[key], [whole, fraction = ''] = raw.replace(/^-/, '').split('.');
    return BigInt(whole + fraction.padEnd(places, '0')) * (raw.startsWith('-') ? -1n : 1n);
  });
  const [base, hire, exit, pay, oneTime, total, delta] = amounts;
  if (base < 0n || hire < 0n || exit > 0n || oneTime < 0n || total < 0n || base + hire + exit + pay + oneTime !== total || total - base !== delta) return null;
  return breakdown;
}

/**
 * 검증된 비용 분해를 기준→채용→퇴직→조정→일회성→가정 적용 워터폴로 표시한다.
 * Args: breakdown(서버 원 금액), period(연간 또는 선택 월 라벨).
 * Returns: SVG 차트 또는 합계 확인 필요 상태 HTML.
 * Raises: 없음. Side Effects: 없음. Number와 누적 위치는 좌표에만 사용하며 금액 라벨은 원본을 표시한다.
 */
export function workforceWaterfallMarkup({ breakdown, period = '연간' } = {}) {
  const verified = checkedBreakdown(breakdown);
  if (!verified) return '<div class="wf-chart-empty" role="status"><strong>증감 원인을 확인할 수 없습니다.</strong><span>같은 조건으로 다시 계산해 주세요.</span></div>';
  const values = DRIVERS.map(driver => Number(verified[driver.key]));
  let cursor = 0;
  const bars = DRIVERS.map((driver, index) => {
    const start = driver.type === 'total' ? 0 : cursor;
    const end = driver.type === 'total' ? values[index] : cursor + values[index];
    cursor = end;
    return { ...driver, value: verified[driver.key], start, end };
  });
  const minimum = Math.min(0, ...bars.flatMap(bar => [bar.start, bar.end])), maximum = Math.max(0, ...bars.flatMap(bar => [bar.start, bar.end]));
  const plotMaximum = maximum === minimum ? maximum + 1 : maximum;
  const spread = plotMaximum - minimum, top = 68, height = 216, left = 45, step = 170, width = 100;
  const y = value => top + (plotMaximum - value) / spread * height;
  const grid = [0, 1, 2, 3].map(index => `<line class="wf-waterfall-grid" x1="30" x2="1030" y1="${top + height * index / 3}" y2="${top + height * index / 3}"/>`).join('');
  const markup = bars.map((bar, index) => {
    const x = left + index * step, first = y(bar.start), last = y(bar.end), zero = bar.value.replace(/[-.0]/g, '') === '';
    const tone = bar.type === 'total' ? index ? 'final' : 'baseline' : zero ? 'zero' : bar.value.startsWith('-') ? 'saving' : 'increase';
    const label = moneyLabel(bar.value, bar.type !== 'total', true);
    const coordinateHeight = Math.abs(first - last);
    return `<g data-cost-driver="${bar.key}" data-value="${esc(bar.value)}" class="wf-waterfall-bar is-${tone}"><title>${esc(period)} ${bar.label} ${esc(exactWon(bar.value, bar.type !== 'total'))}원</title>${zero ? `<line class="wf-waterfall-zero" x1="${x}" x2="${x + width}" y1="${last}" y2="${last}"/>` : `<rect x="${x}" y="${Math.min(first, last)}" width="${width}" height="${Math.max(2, coordinateHeight)}" rx="4"/>`}<text class="wf-waterfall-value" x="${x + width / 2}" y="${Math.min(first, last) - 15}" text-anchor="middle">${esc(label)}</text><text class="wf-waterfall-label" x="${x + width / 2}" y="326" text-anchor="middle">${bar.label}</text>${index < bars.length - 1 ? `<line class="wf-waterfall-connector" x1="${x + width + 3}" x2="${x + step - 3}" y1="${last}" y2="${last}"/>` : ''}</g>`;
  }).join('');
  return `<svg data-workforce-waterfall viewBox="0 0 1050 352" role="img" aria-label="${esc(period)} 인건비 증감 원인 워터폴">${grid}<line class="wf-waterfall-axis" x1="30" x2="1030" y1="${y(0)}" y2="${y(0)}"/>${markup}</svg><details class="wf-exact-values"><summary>원 단위 금액</summary><div><table><caption>${esc(period)} 인건비 증감 원인, 단위 원</caption><thead><tr><th scope="col">구분</th><th scope="col">금액</th></tr></thead><tbody>${DRIVERS.map(driver => `<tr><th scope="row">${driver.label}</th><td>${esc(exactWon(verified[driver.key], driver.type !== 'total'))}</td></tr>`).join('')}<tr><th scope="row">순증 인건비</th><td>${esc(exactWon(verified.deltaCostWon, true))}</td></tr></tbody></table></div></details>`;
}

/**
 * 같은 서버 입력에서 해당 기간에 적용되는 입퇴사·조정 조건과 편집 동작을 표시한다.
 * Args: result(서버 입력 포함 결과), scenario(선택 결과), month(0은 연간), busy(편집 잠금).
 * Returns: 조건 목록 HTML. 월간 조건은 서버 activeEvents/activePayAdjustment만 사용한다.
 * Raises: 없음. Side Effects: 없음. 적용월 판정·인원·비용을 재계산하지 않는다.
 */
function activeConditions(result, scenario, month, busy) {
  const source = month ? selectedMonthResult(scenario, month) : result.inputs?.scenarios?.find(item => item.id === scenario.id);
  const events = month ? source?.activeEvents : Array.isArray(source?.events) ? source.events.map((event, eventIndex) => ({ ...event, eventIndex })) : null;
  const adjustment = month ? source?.activePayAdjustment : source?.payAdjustment;
  const locked = busy ? ' disabled' : '';
  const validEvents = Array.isArray(events) ? events.filter(event => event && ['HIRE', 'EXIT'].includes(event.type) && Number.isInteger(event.eventIndex) && event.eventIndex >= 0 && Number.isInteger(event.count) && event.count > 0 && Number.isInteger(event.month) && event.month >= 1 && event.month <= 12) : [];
  return `<section class="wf-active-conditions"><header><h4>${month ? `${month}월 적용 조건` : '연간 적용 조건'}</h4><span>원인을 선택해 수정</span></header><div class="wf-condition-list">${validEvents.map(event => `<button type="button" class="wf-condition is-${event.type === 'HIRE' ? 'hire' : 'exit'}" data-workforce-edit-setting="events" data-workforce-edit-scenario="${esc(scenario.id)}" data-workforce-edit-event-index="${event.eventIndex}"${locked}><span class="wf-condition-sign" aria-hidden="true">${event.type === 'HIRE' ? '+' : '−'}</span><span><strong>${event.count.toLocaleString('ko-KR')}명 ${event.type === 'HIRE' ? '채용' : '퇴직'}</strong><small>${event.month}월부터${event.hireType ? ` · ${{ GENERAL: '일반', NEW_GRAD: '신입', EXPERIENCED: '경력', CONTRACT: '계약' }[event.hireType] || '채용 유형 미확인'}` : ''}${event.oneTimeCostPerPersonWon != null ? ` · ${event.month}월 1인당 일회성 ${esc(exactWon(event.oneTimeCostPerPersonWon))}원` : ''}</small></span><span class="wf-condition-arrow" aria-hidden="true">수정</span></button>`).join('')}${adjustment && Number.isInteger(adjustment.month) && typeof adjustment.ratePercent === 'string' ? `<button type="button" class="wf-condition is-pay" data-workforce-edit-setting="pay-rate" data-workforce-edit-scenario="${esc(scenario.id)}"${locked}><span class="wf-condition-sign" aria-hidden="true">%</span><span><strong>인건비 ${esc(adjustment.ratePercent)}% 조정</strong><small>${adjustment.month}월부터 · 전체 인원</small></span><span class="wf-condition-arrow" aria-hidden="true">수정</span></button>` : ''}${!validEvents.length && !adjustment ? `<p class="wf-condition-empty">${Array.isArray(events) ? '적용 중인 입퇴사·인건비 조정이 없습니다.' : '적용 조건을 확인할 수 없습니다.'}</p>` : ''}</div></section>`;
}

/**
 * 연간 조건의 설정값과 선택안의 판정·투입량·순증 비용을 요약한다.
 * Args: result(연간 조건 포함 결과), scenario(선택 시나리오), busy(설정 잠금).
 * Returns: 연간 기준을 명시한 KPI와 조건 설정 HTML.
 * Raises: 없음. Side Effects: 없음. 충족 여부·차액을 새로 산출하지 않는다.
 */
function decisionSummary(result, scenario, busy) {
  const constraints = result.constraints || {}, decision = scenario.decision || {}, capacity = decision.capacity || {}, budget = decision.budget || {};
  return `<section class="wf-decision-summary"><div class="wf-criteria-line"><span>연간 운영 조건</span><span>필요 투입량 <strong>${esc(manMonthLabel(constraints.requiredAnnualManMonths))}</strong></span><span>추가 인건비 한도 <strong>${money(constraints.maxAdditionalCostWon)}</strong></span><button type="button" data-workforce-chat="criteria"${busy ? ' disabled' : ''}>조건 설정</button></div><div class="wf-decision-kpis"><article><span>연간 투입량</span><strong>${esc(manMonthLabel(scenario.annualManMonths))}</strong><small class="${capacity.status === 'SHORTFALL' ? 'is-bad' : capacity.status === 'MET' ? 'is-good' : ''}">${capacity.status === 'SHORTFALL' ? `필요량 대비 ${esc(manMonthLabel(capacity.shortfallManMonths))} 부족` : capacity.status === 'MET' ? `필요량 충족 · ${esc(manMonthLabel(capacity.surplusManMonths))} 여유` : '필요 투입량 미설정'}</small></article><article><span>연간 추가 인건비</span><strong>${money(scenario.deltaCostWon, true)}</strong><small class="${budget.status === 'EXCEEDED' ? 'is-bad' : budget.status === 'WITHIN' ? 'is-good' : ''}">${budget.status === 'EXCEEDED' ? `한도보다 ${money(budget.excessWon)} 초과` : budget.status === 'WITHIN' ? `한도 내 ${money(budget.headroomWon)} 여유` : '추가 인건비 한도 미설정'}</small></article><article class="wf-kpi-judgment"><span>연간 조건 판정</span>${decisionBadge(decision.status)}<small>총 투입량 · 순증 인건비 기준</small></article></div></section>`;
}

/**
 * 각 운영안의 연간 필요 투입량과 순증 인건비 한도 판단을 비교한다.
 * Args: result(서버 시나리오 배열), selectedId(선택 시나리오), busy(선택 잠금).
 * Returns: 같은 연간 조건의 비교 표 HTML. 판정과 차액은 서버값만 사용한다.
 * Raises: 없음. Side Effects: 없음. 운영안을 실행하거나 추천 순위를 계산하지 않는다.
 */
function decisionTable(result, selectedId, busy) {
  return `<section id="workforceDecision" class="wf-decision-table-section" tabindex="-1"><header><div><span class="wf-eyebrow">연간 비교</span><h3>운영안별 조건 비교</h3></div><span class="wf-period-badge">${esc(result.constraints?.year ?? result.inputs?.year ?? '연도 미확인')} · 연간 기준</span></header><div class="wf-decision-table-scroll" role="region" tabindex="0" aria-label="운영안별 필요 투입량과 인건비 한도 비교"><table class="wf-decision-table"><thead><tr><th scope="col">운영안</th><th scope="col">조건 판정</th><th scope="col">연간 투입량</th><th scope="col">부족 투입량</th><th scope="col">추가 인건비</th><th scope="col">한도 여유 · 초과</th></tr></thead><tbody>${result.scenarios.map(scenario => {
    const decision = scenario.decision || {}, capacity = decision.capacity || {}, budget = decision.budget || {};
    return `<tr data-workforce-decision-scenario="${esc(scenario.id)}"${scenario.id === selectedId ? ' class="is-selected"' : ''}><th scope="row"><button type="button" data-workforce-select-scenario="${esc(scenario.id)}" aria-pressed="${scenario.id === selectedId}"${busy ? ' disabled' : ''}>${esc(scenario.name)}</button></th><td>${decisionBadge(decision.status)}</td><td>${esc(manMonthLabel(capacity.availableManMonths))}</td><td class="${capacity.status === 'SHORTFALL' ? 'is-bad' : ''}">${capacity.status === 'NOT_SET' ? '<span class="wf-missing">조건 미설정</span>' : esc(manMonthLabel(capacity.shortfallManMonths))}</td><td>${money(budget.additionalCostWon, true)}</td><td class="${budget.status === 'EXCEEDED' ? 'is-bad' : budget.status === 'WITHIN' ? 'is-good' : ''}">${budget.status === 'EXCEEDED' ? `${money(budget.excessWon)} 초과` : budget.status === 'WITHIN' ? `${money(budget.headroomWon)} 여유` : '<span class="wf-missing">한도 미설정</span>'}</td></tr>`;
  }).join('')}</tbody></table></div><p class="wf-decision-footnote">조건은 선택 범위의 연간 총 M/M와 기준 대비 연간 순증 인건비에 적용됩니다.</p></section>`;
}

/**
 * 보고서 제목과 계산에 사용한 연도·범위·인력 및 손익 출처를 구성한다.
 * Args: result(계산 결과 또는 null), reportContext(결과 전 확인한 year·scopeName·baselineLabel), busy(편집 잠금).
 * Returns: 출처가 구분된 보고서 머리말 HTML. 결과가 있으면 결과의 기준을 우선한다.
 * Raises: 없음. Side Effects: 없음. 누락된 기준월·조직·자료 출처를 만들지 않는다.
 */
function reportHeader(result, reportContext, busy) {
  const year = result ? result.inputs?.year ?? result.constraints?.year : reportContext.year;
  const scope = result ? result.profitComparison?.scope?.name || result.baselineSource?.organizationName : reportContext.scopeName;
  const baseline = result ? result.baselineSource?.source === 'MOCK' ? '목업 인력 기준' : result.source === 'USER_INPUT' || Number.isInteger(result.inputs?.baselineHeadcount) ? '직접 입력 기준' : '인력 기준 확인 필요' : reportContext.baselineLabel;
  const basis = result?.profitComparison?.basis;
  const validMonth = Number.isInteger(basis?.year) && Number.isInteger(basis?.month) && basis.month >= 1 && basis.month <= 12;
  return `<header class="wf-report-header"><div class="wf-report-topline"><span class="wf-eyebrow">인력 운영 보고서</span><span class="wf-report-state">${result ? '가정 비교' : '계산 전'}</span></div><div class="wf-report-title"><div><h3>인력 운영 시뮬레이션</h3><p>${Number.isInteger(Number(year)) && Number(year) >= 2000 && Number(year) <= 2100 ? `${esc(year)}년` : '연도 미확인'}<span aria-hidden="true"> / </span>${esc(scope || '범위 미확인')}</p></div>${result ? `<button type="button" class="wf-report-edit" data-workforce-compose-open="true"${busy ? ' disabled' : ''}>시나리오 변경</button>` : ''}</div><dl class="wf-report-sources"><div><dt>인력 기준</dt><dd>${esc(baseline || '기준 확인 전')}${result?.baselineSource?.asOf ? `<small>${esc(result.baselineSource.asOf)} 기준</small>` : ''}</dd></div><div><dt>손익 연결</dt><dd>${validMonth ? `${basis.year}년 ${basis.month}월 확정 실적${typeof basis.label === 'string' && basis.label ? `<small>${esc(basis.label)}</small>` : ''}` : result?.profitComparison ? '연결 기준 확인 필요' : result ? '인건비만 비교' : '계산 후 표시'}</dd></div></dl></header>`;
}

/**
 * 선택한 운영안의 입력 조건을 짧은 보고서 요약으로 보여 준다.
 * Args: result(계산에 사용한 입력 포함 결과), scenario(선택 결과).
 * Returns: 선택안 제목과 월·인원·인상률 조건 목록 HTML.
 * Raises: 없음. Side Effects: 없음. 효과·최적안·조건의 적용 기간을 추정하지 않는다.
 */
function reportScenarioSummary(result, scenario) {
  const source = result.inputs?.scenarios?.find(item => item.id === scenario.id);
  const events = Array.isArray(source?.events) ? source.events : null;
  const conditions = events ? events.map(event => Number.isInteger(event?.count) && event.count > 0 && Number.isInteger(event?.month) && event.month >= 1 && event.month <= 12 && ['HIRE', 'EXIT'].includes(event.type)
    ? `${event.month}월부터 ${event.count.toLocaleString('ko-KR')}명 ${event.type === 'HIRE' ? `${{ GENERAL: '일반 ', NEW_GRAD: '신입 ', EXPERIENCED: '경력 ', CONTRACT: '계약 ' }[event.hireType] || ''}채용` : '퇴직'}${event.oneTimeCostPerPersonWon != null ? ` · ${event.month}월 1인당 일회성 비용 ${exactWon(event.oneTimeCostPerPersonWon)}원` : ''}` : '입퇴사 조건 확인 필요') : ['입력 조건 확인 필요'];
  const adjustment = source?.payAdjustment;
  if (adjustment) conditions.push(Number.isInteger(adjustment.month) && adjustment.month >= 1 && adjustment.month <= 12 && typeof adjustment.ratePercent === 'string'
    ? `${adjustment.month}월부터 인건비 ${adjustment.ratePercent}% 조정` : '인건비 조정 조건 확인 필요');
  if (events?.length === 0 && !adjustment) conditions.push('입퇴사·인건비 조정 없음');
  return `<section class="wf-report-brief" aria-label="선택한 운영안 요약"><div><span class="wf-eyebrow">검토 중인 운영안</span><h4>${esc(scenario.name)}</h4></div><ul>${conditions.map(item => `<li>${esc(item)}</li>`).join('')}</ul></section>`;
}

/**
 * 인력 비용의 증감 원인과 운영 조건 판단을 보고서형 작업 화면에 구성한다.
 * Args: result(서버 결과), selectedScenarioId(선택안), referenceScenarioId(차이 비교 기준안), selectedMonth(0 연간·1~12월), focus(overview·drivers·decision), busy(잠금), reportContext(계산 전 확인한 출처).
 * Returns: 출처·선택안 요약·연간 판정·기간별 워터폴·적용 조건·운영안 비교 HTML. 결과 전에는 수치 없는 준비 프레임을 반환한다.
 * Raises: 없음. Side Effects: 없음. 금액·판정·순위·적용월을 재산정하지 않는다.
 */
export function workforceDecisionMarkup({ result, selectedScenarioId = '', referenceScenarioId = '', selectedMonth = 0, focus = 'overview', busy = false, reportContext = {} } = {}) {
  if (result?.kind !== 'WORKFORCE_SIMULATION' || !Array.isArray(result.scenarios) || !result.scenarios.length) return `<article class="workforce-decision-board wf-report is-empty" aria-label="인력 운영 시뮬레이션 보고서">${reportHeader(null, reportContext || {}, busy)}<section class="wf-report-ready" aria-label="보고서 준비"><p>운영안을 적용하면 비교 결과가 표시됩니다.</p><div><span>연간 투입량<strong>—</strong></span><span>추가 인건비<strong>—</strong></span><span>운영 조건 판정<strong>계산 전</strong></span></div></section></article>`;
  const candidates = result.scenarios.filter(scenario => typeof scenario?.id === 'string' && scenario.id);
  const selected = candidates.find(scenario => scenario.id === selectedScenarioId) || candidates[0];
  if (!selected) return '<p class="wf-chart-empty" role="status">비교할 운영안을 확인할 수 없습니다.</p>';
  const month = Number.isInteger(Number(selectedMonth)) && Number(selectedMonth) >= 0 && Number(selectedMonth) <= 12 ? Number(selectedMonth) : 0;
  const period = month ? `${month}월` : '연간', breakdown = checkedBreakdown(month ? selectedMonthResult(selected, month)?.costBreakdown : selected.costBreakdown);
  const view = ['overview', 'drivers', 'decision'].includes(focus) ? focus : 'overview', locked = busy ? ' disabled' : '';
  return `<article class="workforce-decision-board wf-report" data-workforce-result-view="${view}" aria-label="인력 운영 시뮬레이션 보고서">${reportHeader(result, reportContext || {}, busy)}${workforceComparisonMarkup({ result, selectedScenarioId: selected.id, referenceScenarioId, selectedMonth: month, busy })}${reportScenarioSummary(result, selected)}${decisionSummary(result, selected, busy)}
    ${view !== 'decision' ? `<section id="workforceDrivers" class="wf-drivers" tabindex="-1"><header><div><span class="wf-eyebrow">비용 변화 분석</span><h3>${period} 인건비 증감 원인</h3></div><div class="wf-driver-delta"><span>${period} 순증 인건비</span><strong>${money(breakdown?.deltaCostWon, true)}</strong></div></header><div class="wf-month-strip" role="group" aria-label="증감 원인 기간">${Array.from({ length: 13 }, (_, index) => `<button type="button" data-workforce-month="${index}" aria-pressed="${month === index}"${locked}>${index ? `${index}월` : '연간'}</button>`).join('')}</div><div class="wf-report-analysis"><div class="wf-report-chart"><div class="wf-waterfall-scroll" role="region" tabindex="0" aria-label="인건비 증감 원인 차트">${workforceWaterfallMarkup({ breakdown, period })}</div><div class="wf-waterfall-legend"><span><i class="is-increase"></i>비용 증가</span><span><i class="is-saving"></i>비용 절감</span><span>금액은 원·만·억 단위로 표시</span></div></div>${activeConditions(result, selected, month, busy)}</div><details class="wf-breakdown-assumptions"><summary>분해 기준</summary><p>기준 → 채용 → 퇴직 → 인건비 조정 → 일회성 비용 순서입니다. 인건비 조정은 반복 인건비에만 적용하며 일회성 비용은 입퇴사 월에 한 번 반영합니다. 채용 유형으로 단가·매출·생산성을 추정하지 않습니다.</p></details></section>` : ''}
    ${view !== 'drivers' ? decisionTable(result, selected.id, busy) : ''}<footer class="wf-report-footer"><span>인력 가정에 따른 비교</span><span>${result.profitComparison ? '실적·승인 계획 원값 유지' : '매출·기타 비용 고정'}</span></footer></article>`;
}
