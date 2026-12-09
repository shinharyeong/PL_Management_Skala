import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { exactEok } from './pnl-answer-view.js';

const DECISIONS = Object.freeze({ FEASIBLE: ['연간 조건 충족', 'good'], INFEASIBLE: ['연간 조건 미충족', 'bad'], PARTIAL: ['연간 조건 일부 설정', 'neutral'], NOT_SET: ['연간 조건 미설정', 'neutral'] });

/**
 * 서버의 원 단위 금액을 정확한 억원으로 표시한다.
 * Args: value(원 문자열), signed(양수 부호 표시).
 * Returns: 원값 설명을 보존한 금액 HTML 또는 미확인 표시.
 * Raises: 없음. Side Effects: 없음. 금액·차액을 계산하거나 반올림하지 않는다.
 */
function amount(value, signed = false) {
  return exactWon(value) === '—' ? '<span class="wc-missing">미확인</span>'
    : `<span class="wc-number" title="${esc(exactWon(value, signed))}원">${esc(exactEok(value, signed))}<small>억원</small></span>`;
}

/**
 * 서버가 제공한 정수 인원·투입량에 표시 단위와 부호만 붙인다.
 * Args: value(정수), unit(명·M/M), signed(양수 부호 표시).
 * Returns: 이스케이프한 값 또는 미확인 문구.
 * Raises: 없음. Side Effects: 없음. 결측을 영으로 대체하지 않는다.
 */
function quantity(value, unit = 'M/M', signed = false) {
  if (!Number.isSafeInteger(value)) return '<span class="wc-missing">미확인</span>';
  return `${signed && value > 0 ? '+' : ''}${esc(value.toLocaleString('ko-KR'))}<small>${unit}</small>`;
}

/**
 * 알려진 서버 판정만 짧은 상태 배지로 표시한다.
 * Args: value(서버 판정 코드).
 * Returns: 라벨과 의미를 함께 제공하는 배지 HTML.
 * Raises: 없음. Side Effects: 없음. 추천·승인 여부를 추론하지 않는다.
 */
function badge(value) {
  const [label, tone] = Object.hasOwn(DECISIONS, value) ? DECISIONS[value] : ['판정 미확인', 'neutral'];
  return `<span class="wc-status is-${tone}">${label}</span>`;
}

/**
 * 판정에 사용한 연간 조건이 모두 명시됐는지 확인한다.
 * Args: result(서버 결과).
 * Returns: 두 조건이 유효한 경우 true. Raises: 없음. Side Effects: 없음.
 */
function hasDecisionConditions(result) {
  const constraints = result.constraints;
  return constraints?.period === 'YEAR' && constraints.year === result.inputs?.year
    && Number.isSafeInteger(constraints.requiredAnnualManMonths) && constraints.requiredAnnualManMonths >= 0
    && exactWon(constraints.maxAdditionalCostWon) !== '—' && !constraints.maxAdditionalCostWon.startsWith('-');
}

/**
 * 서버 비교의 버전·기간·단위·판정 기준을 확인한다.
 * Args: result(계산 결과).
 * Returns: 현재 보고서 계약과 일치하면 true. Raises: 없음. Side Effects: 없음.
 */
function hasComparisonContract(result) {
  const comparison = result.scenarioComparison;
  return comparison?.version === 1 && comparison.period === 'YEAR' && comparison.unit === 'KRW'
    && comparison.decisionSupport?.criterion === 'LOWEST_ADDITIONAL_COST_AMONG_FEASIBLE';
}

/**
 * 서버의 우선 검토안 식별자가 실제 조건 충족 결과에 연결되는지 확인한다.
 * Args: result(비교와 운영 조건을 포함한 결과), scenarios(검증한 시나리오 목록).
 * Returns: 검증된 우선 검토안 배열 또는 빈 배열.
 * Raises: 없음. Side Effects: 없음. 비용 정렬·최소값·순위를 클라이언트에서 만들지 않는다.
 */
function preferredScenarios(result, scenarios) {
  const support = result.scenarioComparison?.decisionSupport;
  if (!hasComparisonContract(result)
    || !hasDecisionConditions(result) || support?.status !== 'AVAILABLE'
    || !Array.isArray(support.feasibleScenarioIds) || !Array.isArray(support.lowestAdditionalCostScenarioIds)
    || !support.lowestAdditionalCostScenarioIds.length) return [];
  const feasible = support.feasibleScenarioIds, preferred = support.lowestAdditionalCostScenarioIds;
  if (new Set(feasible).size !== feasible.length || new Set(preferred).size !== preferred.length
    || !feasible.every(id => scenarios.some(item => item.id === id && item.decision?.status === 'FEASIBLE'))
    || !preferred.every(id => feasible.includes(id))) return [];
  if (!preferred.every(id => scenarios.some(item => item.id === id && Number.isSafeInteger(item.annualManMonths)
    && item.annualManMonths >= 0 && exactWon(item.deltaCostWon) !== '—'))) return [];
  return preferred.map(id => scenarios.find(item => item.id === id));
}

/**
 * 입력된 업무 배치 범위와 서버가 확인한 월별 인원 부족을 표시한다.
 * Args: scenario(시나리오 결과).
 * Returns: 월별 부족, 부족 없음, 미설정 또는 미확인 HTML.
 * Raises: 없음. Side Effects: 없음. 인원 차이를 재계산하지 않는다.
 */
function monthlyAllocationStatus(scenario) {
  if (!scenario.allocation) return '<span class="wc-missing">배치 미설정</span>';
  const months = scenario.allocation.months;
  if (!Array.isArray(months) || months.length !== 12 || new Set(months.map(item => item?.month)).size !== 12
    || !months.every(item => Number.isInteger(item?.month) && item.month >= 1 && item.month <= 12
      && Array.isArray(item.assignments) && Number.isSafeInteger(item.overallocatedManMonths) && item.overallocatedManMonths >= 0)) {
    return '<span class="wc-missing">월별 배치 미확인</span>';
  }
  const entered = months.filter(item => item.assignments.length > 0);
  if (!entered.length) return '<span class="wc-missing">배치 미설정</span>';
  const shortages = entered.filter(item => item.overallocatedManMonths > 0).sort((left, right) => left.month - right.month);
  if (!shortages.length) return `<span class="wc-allocation-clear">${entered.length === 12 ? '12개월 부족 없음' : `입력한 ${entered.length}개월에서 부족 없음`}</span>`;
  return `<span class="wc-allocation-shortage">${shortages.slice(0, 2).map(item => `<span>${item.month}월 ${item.overallocatedManMonths.toLocaleString('ko-KR')}명 부족</span>`).join('')}${shortages.length > 2 ? `<small>외 ${shortages.length - 2}개월</small>` : ''}</span>`;
}

/**
 * 실제 운영 조건과 서버의 비용 비교를 근거로 경영진 검토 요약을 구성한다.
 * Args: result(서버 결과), scenarios(검증한 목록), busy(편집 잠금).
 * Returns: 연간 우선 검토안과 근거, 조건 및 보고서 동작 HTML.
 * Raises: 없음. Side Effects: 없음. 필요한 조건이 없으면 저비용 안을 추천하지 않는다.
 */
function executiveBrief(result, scenarios, busy) {
  const preferred = preferredScenarios(result, scenarios), support = result.scenarioComparison?.decisionSupport;
  const complete = hasDecisionConditions(result), locked = busy ? ' disabled' : '';
  const year = result.inputs?.year;
  const scope = result.profitComparison?.scope?.name || result.baselineSource?.organizationName;
  const source = result.source === 'MOCK_BASELINE' || result.baselineSource?.source === 'MOCK' ? '목업 인력 기준'
    : result.source === 'USER_INPUT' ? '직접 입력 기준' : '';
  const context = [Number.isInteger(year) ? `${year}년` : '', scope, source].filter(Boolean).join(' · ');
  let title = '인건비 계산 완료 · 우선안 미선정', explanation = '필요 투입량과 추가 인건비 한도를 설정해 연간 우선안을 비교할 수 있습니다.';
  if (preferred.length) {
    title = preferred.map(item => item.name).join(' · ');
    explanation = preferred.length > 1 ? '연간 운영 조건을 충족하며 추가 인건비가 같은 안입니다.'
      : '연간 운영 조건을 충족하는 안 중 추가 인건비가 가장 낮습니다.';
  } else if (complete && hasComparisonContract(result) && support?.status === 'NONE_FEASIBLE'
    && Array.isArray(support.feasibleScenarioIds) && !support.feasibleScenarioIds.length
    && Array.isArray(support.lowestAdditionalCostScenarioIds) && !support.lowestAdditionalCostScenarioIds.length
    && scenarios.every(item => item.decision?.status === 'INFEASIBLE')) {
    title = '조건을 모두 충족하는 안이 없습니다';
    explanation = '연간 투입량과 추가 인건비 한도를 확인해 주세요.';
  } else if (complete) {
    title = '검토 우선안 확인 필요'; explanation = '같은 조건의 비교 결과를 다시 계산해 주세요. 현재 수치만으로 우선안을 지정하지 않습니다.';
  }
  return `<header class="wc-executive-brief"><div class="wc-brief-title"><span class="wc-brief-label">연간 조건 기준 우선안</span><h4>${esc(title)}</h4><p>${esc(explanation)}</p>${context ? `<p class="wc-brief-context">${esc(context)}</p>` : ''}</div><div class="wc-brief-actions"><button type="button" data-workforce-compose-open="true"${locked}>시나리오 변경</button><button type="button" data-workforce-open-report${locked}>보고서 미리보기 <span aria-hidden="true">↗</span></button></div></header>`;
}

/**
 * 연간 판정·비용과 월별 부족을 운영안별 한 행에 나란히 표시한다.
 * Args: scenarios(서버 결과 목록), selectedId(현재 보고서 선택), busy(잠금).
 * Returns: 운영안 선택·복제와 연간 및 월별 상태를 담은 비교표 HTML.
 * Raises: 없음. Side Effects: 없음. 클릭은 상위 앱이 처리하며 결과를 수정하지 않는다.
 */
function scenarioTable(scenarios, selectedId, busy) {
  return `<div id="workforceDecision" class="wc-scenario-table-region" role="region" aria-label="운영안별 조건 비교" tabindex="0"><table class="wc-scenario-table"><thead><tr><th scope="col">운영안</th><th scope="col">연간 추가 인건비</th><th scope="col">연간 판정</th><th scope="col">월별 배치</th></tr></thead><tbody>${scenarios.map(item => {
    const capacity = item.decision?.capacity, budget = item.decision?.budget;
    const capacityNote = capacity?.status === 'SHORTFALL' ? `투입량 ${quantity(capacity.shortfallManMonths)} 부족` : '';
    const budgetNote = budget?.status === 'EXCEEDED' ? `한도 ${amount(budget.excessWon)} 초과`
      : budget?.status === 'WITHIN' ? `한도 내 ${amount(budget.headroomWon)} 여유` : '';
    return `<tr data-workforce-decision-scenario="${esc(item.id)}"${item.id === selectedId ? ' class="is-selected"' : ''}><th scope="row"><button type="button" class="wc-scenario-pick" data-workforce-select-scenario="${esc(item.id)}" aria-pressed="${item.id === selectedId}"${busy ? ' disabled' : ''}>${esc(item.name)}</button><button type="button" class="wc-duplicate" data-workforce-duplicate-scenario="${esc(item.id)}"${busy || scenarios.length >= 4 ? ' disabled' : ''}>복제해 비교</button></th><td><strong class="wc-table-value">${amount(item.deltaCostWon, true)}</strong><span class="wc-table-note">총 인건비 ${amount(item.annualCostWon)}</span>${budgetNote ? `<span class="wc-table-note">${budgetNote}</span>` : ''}</td><td>${badge(item.decision?.status)}<span class="wc-table-note">투입 가능 ${quantity(item.annualManMonths)}${capacityNote ? ` · ${capacityNote}` : ''}</span></td><td>${monthlyAllocationStatus(item)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

/**
 * 판정에 적용된 연간 목표와 비용 한도를 표시한다.
 * Args: result(서버 결과), busy(편집 잠금).
 * Returns: 명시된 조건, 결측 표시 및 설정 동작 HTML.
 * Raises: 없음. Side Effects: 없음. 목표와 한도를 채우거나 변경하지 않는다.
 */
function selectionBasis(result, busy) {
  const constraints = result.constraints;
  const hasCapacity = Number.isSafeInteger(constraints?.requiredAnnualManMonths) && constraints.requiredAnnualManMonths >= 0;
  const hasBudget = exactWon(constraints?.maxAdditionalCostWon) !== '—' && !constraints.maxAdditionalCostWon.startsWith('-');
  return `<div class="wc-selection-basis"><strong>선정 근거</strong><span>${hasCapacity ? `연간 필요 투입량 ${quantity(constraints.requiredAnnualManMonths)}` : '필요 투입량 미설정'}</span><span>${hasBudget ? `추가 인건비 한도 ${amount(constraints.maxAdditionalCostWon)}` : '추가 인건비 한도 미설정'}</span><button type="button" data-workforce-chat="criteria"${busy ? ' disabled' : ''}>조건 ${hasDecisionConditions(result) ? '변경' : '설정'}</button><small>1 M/M = 1명이 한 달 일할 수 있는 양</small></div>`;
}

/**
 * 선택·참조 운영안과 기간이 정확히 일치하는 서버 비교 한 건을 읽는다.
 * Args: result(서버 결과), selectedId(선택안), referenceId(비교 기준안), month(0 연간·1~12월).
 * Returns: 금액·투입량·인원 차이를 가진 객체 또는 null.
 * Raises: 없음. Side Effects: 없음. 클라이언트 차액 계산·기준 자동 변경을 하지 않는다.
 */
function comparisonValues(result, selectedId, referenceId, month) {
  const comparison = result.scenarioComparison;
  if (comparison?.version !== 1 || comparison.period !== 'YEAR' || comparison.unit !== 'KRW' || !Array.isArray(comparison.pairs)) return null;
  const pairs = comparison.pairs.filter(item => item?.scenarioId === selectedId && item.referenceScenarioId === referenceId);
  if (pairs.length !== 1) return null;
  const values = month ? Array.isArray(pairs[0].months) ? pairs[0].months.filter(item => item?.month === month) : [] : [pairs[0].annual];
  if (!Array.isArray(values) || values.length !== 1 || !values[0]) return null;
  const value = values[0], headcountKey = month ? 'headcountDifference' : 'endingHeadcountDifference';
  return ['costDifferenceWon', 'operatingProfitImpactDifferenceWon'].every(key => exactWon(value[key]) !== '—')
    && Number.isSafeInteger(value.manMonthDifference) && Number.isSafeInteger(value[headcountKey]) ? value : null;
}

/**
 * 선택안과 명시한 비교 기준안의 서버 차액을 기간별로 표시한다.
 * Args: result(비교 결과), scenarios(목록), selected(선택안), referenceScenarioId(기준 ID), month(기간), busy(잠금).
 * Returns: 기준 선택과 정확한 차액 HTML. 기준 ID가 틀리면 임의 안으로 대신하지 않는다.
 * Raises: 없음. Side Effects: 없음. 연간 비용 효과와 확정 월 손익을 혼합하지 않는다.
 */
function relativeComparison(result, scenarios, selected, referenceScenarioId, month, busy) {
  const options = scenarios.filter(item => item.id !== selected.id);
  const reference = referenceScenarioId ? options.find(item => item.id === referenceScenarioId) : options[0];
  const values = reference ? comparisonValues(result, selected.id, reference.id, month) : null;
  const period = month ? `${month}월` : '연간';
  const metrics = values ? `<dl class="wc-difference-values"><div><dt>인건비 차이</dt><dd>${amount(values.costDifferenceWon, true)}</dd></div><div><dt>투입량 차이</dt><dd>${quantity(values.manMonthDifference, 'M/M', true)}</dd></div><div><dt>비용에 따른 이익 영향 차이</dt><dd>${amount(values.operatingProfitImpactDifferenceWon, true)}</dd></div><div><dt>${month ? `${month}월` : '연말'} 인원 차이</dt><dd>${quantity(values[month ? 'headcountDifference' : 'endingHeadcountDifference'], '명', true)}</dd></div></dl>`
    : `<p class="wc-comparison-empty" role="status">${!options.length ? '운영안을 복제하면 같은 조건에서 차이를 비교할 수 있습니다.' : !reference ? '비교 기준 운영안을 선택해 주세요.' : '같은 조건의 운영안 차이를 확인하려면 다시 계산해 주세요.'}</p>`;
  return `<section class="wc-relative-comparison" aria-label="선택 운영안과 기준안의 차이"><header><div><span>${period} 차이</span><h4>${esc(selected.name)} <small>− 비교 기준안</small></h4></div><label><span>비교 기준</span><select data-workforce-reference-scenario aria-label="비교 기준 운영안"${busy || !options.length ? ' disabled' : ''}>${reference ? '' : '<option value="" selected>기준안 선택</option>'}${options.map(item => `<option value="${esc(item.id)}"${item.id === reference?.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label></header>${metrics}<p class="wc-comparison-note">선택안 − 비교 기준안 · 비용 가정의 차이이며 확정 영업이익이 아닙니다.</p></section>`;
}

/**
 * 경영진 판단 근거와 운영안 간 비교를 하나의 읽기 흐름으로 구성한다.
 * Args: result(서버 계산), selectedScenarioId(선택안), referenceScenarioId(비교 기준안), selectedMonth(기간), busy(잠금).
 * Returns: 연간 우선안, 단일 운영안 비교표, 선택안의 기간 비교 HTML. 결과가 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 순위·추천·금액은 서버가 반환한 값만 사용한다.
 */
export function workforceComparisonMarkup({ result, selectedScenarioId = '', referenceScenarioId = '', selectedMonth = 0, busy = false } = {}) {
  if (result?.kind !== 'WORKFORCE_SIMULATION' || !Array.isArray(result.scenarios) || !result.scenarios.length) return '';
  const scenarios = result.scenarios.filter(item => typeof item?.id === 'string' && item.id && typeof item.name === 'string');
  if (!scenarios.length || scenarios.length !== result.scenarios.length || scenarios.length > 4 || new Set(scenarios.map(item => item.id)).size !== scenarios.length) return '';
  const selected = selectedScenarioId ? scenarios.find(item => item.id === selectedScenarioId) : scenarios[0];
  if (!selected) return '<p class="wc-comparison-empty" role="status">보고서에서 확인할 운영안을 다시 선택해 주세요.</p>';
  const month = Number.isInteger(selectedMonth) && selectedMonth >= 0 && selectedMonth <= 12 ? selectedMonth : 0;
  return `<section id="workforceDecisionSummary" class="workforce-comparison-workbench" aria-label="운영안 의사결정 비교" tabindex="-1">${executiveBrief(result, scenarios, busy)}${scenarioTable(scenarios, selected.id, busy)}${selectionBasis(result, busy)}<details class="wc-secondary-detail" data-workforce-report-detail="difference"><summary>두 운영안의 차이</summary>${relativeComparison(result, scenarios, selected, referenceScenarioId, month, busy)}</details><details class="wc-review-boundaries" data-workforce-report-detail="boundaries"><summary>검토 시 확인할 사항</summary><ul><li>${result.source === 'MOCK_BASELINE' || result.baselineSource?.source === 'MOCK' ? '목업 인원·단가 기준입니다. 실제 인력 자료로 재확인이 필요합니다.' : result.source === 'USER_INPUT' ? '사용자가 입력한 인원·단가 가정입니다.' : '인원·단가의 출처를 확인해야 합니다.'}</li><li>영업이익 영향은 비용 변화만 반영합니다. 매출·생산성·업무 품질 효과는 검증되지 않았습니다.</li><li>연간 판정은 인사·예산 승인과 별개입니다. 월별 배치 부족도 함께 확인하세요.</li></ul></details></section>`;
}
