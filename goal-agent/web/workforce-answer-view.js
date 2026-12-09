import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { exactEok } from './pnl-answer-view.js';
import { formatWorkforceMoney } from './workforce-money.js';

const STATES = Object.freeze({ pending: '계산 중', ready: '계산 완료', 'needs-input': '입력 필요', error: '계산 확인 필요', applied: '조건 반영' });
const DECISIONS = Object.freeze({ FEASIBLE: '조건 충족', INFEASIBLE: '조건 미충족', PARTIAL: '조건 일부 설정', NOT_SET: '조건 미설정' });

/**
 * 서버 금액을 반올림 없이 억원으로 표시하고 정확한 원값을 함께 보존한다.
 * Args: value(원 단위 문자열 또는 결측), signed(양수 부호 여부).
 * Returns: 금액 HTML 또는 미확인 표시. Raises: 없음.
 * Side Effects: 없음. 비용·차액·이익 효과를 계산하지 않는다.
 */
function receiptMoney(value, signed = false) {
  return exactWon(value) === '—' ? '<span class="wfa-missing">미확인</span>'
    : `<span class="wfa-number" title="${esc(exactWon(value, signed))}원" data-workforce-answer-amount="${esc(value)}">${esc(exactEok(value, signed))}<small>억원</small></span>`;
}

/**
 * 단가·일회성 비용을 기존 정밀 단위 변환기로 원·만원·억원에 맞춰 읽는다.
 * Args: value(서버 원 단위 문자열).
 * Returns: 반올림 없는 금액과 단위 또는 미확인. Raises: 없음. 범위 밖 값은 정확한 원 표기로 보존한다.
 * Side Effects: 없음. 단위 표시만 바꾸며 비용을 곱하거나 합산하지 않는다.
 */
function receiptInputMoney(value) {
  if (exactWon(value) === '—') return '미확인';
  const digits = value.replace(/^-/, '').split('.')[0].replace(/^0+/, '').length;
  const unit = digits >= 9 ? 'eok' : digits >= 5 ? 'manwon' : 'won';
  try { return `${exactWon(formatWorkforceMoney(value, unit))}${{ won: '원', manwon: '만원', eok: '억원' }[unit]}`; }
  catch { return `${exactWon(value)}원`; }
}

/**
 * 서버의 인원·투입량 정수에 단위를 붙인다.
 * Args: value(정수), unit(표시 단위).
 * Returns: 정확한 정수와 단위 또는 미확인 HTML. Raises: 없음. Side Effects: 없음.
 */
function receiptQuantity(value, unit) {
  return Number.isSafeInteger(value) && value >= 0 ? `${esc(value.toLocaleString('ko-KR'))}<small>${unit}</small>` : '<span class="wfa-missing">미확인</span>';
}

/**
 * 완료 상태에서만 현재 선택안과 정규화 입력에 연결된 서버 결과를 확인한다.
 * Args: result(계산 응답), selectedScenarioId(표시할 선택안), draft(그때의 초안).
 * Returns: 선택 결과와 계산 입력 또는 null. Raises: 없음.
 * Side Effects: 없음. 없는 선택을 다른 안으로 바꾸거나 초안으로 금액을 계산하지 않는다.
 */
function checkedReceiptResult(result, selectedScenarioId, draft) {
  if (result?.kind !== 'WORKFORCE_SIMULATION' || result.unit !== 'KRW' || result.effectType !== 'COST_ONLY_ASSUMPTION'
    || !Number.isInteger(result.inputs?.year) || !Array.isArray(result.scenarios) || !result.scenarios.length || result.scenarios.length > 4
    || !Array.isArray(result.inputs.scenarios) || result.scenarios.some(item => typeof item?.id !== 'string' || !item.id || typeof item.name !== 'string')
    || new Set(result.scenarios.map(item => item.id)).size !== result.scenarios.length
    || draft?.year != null && String(draft.year) !== String(result.inputs.year)) return null;
  const id = selectedScenarioId || result.scenarios[0].id;
  const selected = result.scenarios.find(item => item.id === id), inputs = result.inputs.scenarios.filter(item => item?.id === id);
  return selected && inputs.length === 1 ? { selected, input: inputs[0] } : null;
}

/**
 * 현재 단계의 인력 기준 출처를 목업·직접 입력·미확인으로 구분한다.
 * Args: draft(입력 초안), result(완료일 때만 제공하는 결과), baselineContext(기준 조회 상태).
 * Returns: 짧은 출처 라벨. Raises: 없음. Side Effects: 없음. 목업을 ERP 실제 인력으로 표현하지 않는다.
 */
function receiptSource(draft, result, baselineContext) {
  if (result?.baselineSource?.source === 'MOCK' || result?.source === 'MOCK_BASELINE') return '목업 인력 기준';
  if (result?.source === 'USER_INPUT') return '직접 입력 기준';
  if (!result && draft?.baselineMode === 'mock') return baselineContext?.status === 'loading' ? '목업 기준 조회 중' : '목업 인력 기준';
  return !result && draft?.baselineMode === 'manual' ? '직접 입력 기준' : '인력 기준 미확인';
}

/**
 * 입퇴사·인건비 조정 조건을 계산 없이 읽기 쉬운 문장으로 표시한다.
 * Args: scenario(정규화 입력 또는 초안), complete(계산 완료 여부).
 * Returns: 원값을 보존한 조건 목록 HTML. Raises: 없음. Side Effects: 없음. 결측 인원·월을 채우지 않는다.
 */
function receiptConditions(scenario, complete) {
  const events = Array.isArray(scenario?.events) ? scenario.events.filter(event => !Array.isArray(scenario.allocations)
    || ['month', 'count', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].some(key => String(event?.[key] ?? '').trim())) : [];
  const conditions = events.map(event => {
    const month = String(event?.month ?? '').trim(), count = String(event?.count ?? '').trim();
    const hire = { NEW_GRAD: '신입 채용', EXPERIENCED: '경력 채용', CONTRACT: '계약 채용' }[event?.hireType] || '채용';
    const kind = event?.type === 'HIRE' ? hire : event?.type === 'EXIT' ? '퇴직' : '입퇴사';
    const costs = complete ? [exactWon(event?.annualCostPerPersonWon) !== '—' ? `1인 연간 ${receiptInputMoney(event.annualCostPerPersonWon)}` : '',
      exactWon(event?.oneTimeCostPerPersonWon) !== '—' ? `1인 일회성 ${receiptInputMoney(event.oneTimeCostPerPersonWon)}` : ''].filter(Boolean) : [];
    return `${month ? `${month}월부터` : '적용월 미입력'} · ${kind} ${count ? `${count}명` : '인원 미입력'}${costs.length ? ` · ${costs.join(' · ')}` : ''}`;
  });
  if (scenario?.payAdjustment) {
    const adjustment = scenario.payAdjustment, month = String(adjustment.month ?? '').trim(), rate = String(adjustment.ratePercent ?? '').trim();
    conditions.push(`${month ? `${month}월부터` : '적용월 미입력'} · 인건비 ${rate ? `${rate}% 조정` : '조정률 미입력'}`);
  }
  if (!conditions.length) conditions.push(scenario && Array.isArray(scenario.events) ? '현재 인원 유지' : '변경할 운영안과 조건을 선택해 주세요.');
  const list = conditions.map(value => `<li>${esc(value)}</li>`);
  return `<section class="wfa-conditions"><h4>${complete ? '반영한 조건' : '입력한 조건'}</h4><ul>${list.slice(0, 3).join('')}</ul>${list.length > 3 ? `<details><summary>나머지 조건 ${list.length - 3}개</summary><ul>${list.slice(3).join('')}</ul></details>` : ''}</section>`;
}

/**
 * 실제 계산 결과의 선택 월 배치와 전체 인건비를 짧게 표시한다.
 * Args: scenario(선택 계산안), selectedMonth(대화에서 선택한 월).
 * Returns: 가용·배치·미배치·부족과 월 전체 인건비 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 급여나 운영안을 다시 계산하지 않는다.
 */
function receiptAllocation(scenario, selectedMonth) {
  const rows = scenario?.allocation?.months;
  if (!Array.isArray(rows)) return '';
  const month = rows.find(row => row.month === selectedMonth) || rows.find(row => row.assignments?.length);
  if (!month) return '';
  const cost = scenario.months?.find(row => row.month === month.month);
  return `<section class="wfa-allocation" aria-label="업무 배치 요약"><strong>${month.month}월 업무 배치</strong>
    <p>가용 ${receiptQuantity(month.headcount, '명')} · 배치 ${receiptQuantity(month.assignedManMonths, '명')} · 미배치 ${receiptQuantity(month.unassignedManMonths, '명')}${month.overallocatedManMonths ? ` · 부족 ${receiptQuantity(month.overallocatedManMonths, '명')}` : ''}</p>
    <p>${month.month}월 전체 인건비 ${receiptMoney(cost?.costWon)}</p></section>`;
}

/**
 * 계산 기준 연도·인원·연간 단가를 서버 입력 원값에서 표시한다.
 * Args: result(완료된 서버 응답).
 * Returns: 기준 연도·인원·단가 HTML. Raises: 없음. Side Effects: 없음. 총액을 인원으로 나누지 않는다.
 */
function receiptBaseline(result) {
  const inputs = result.inputs;
  return `<div class="wfa-baseline"><span>${inputs.year}년 · 연간</span><span>기준 인원 <strong>${receiptQuantity(inputs.baselineHeadcount, '명')}</strong></span><span>1인당 연간 인건비 <strong${exactWon(inputs.annualCostPerPersonWon) !== '—' ? ` title="${esc(exactWon(inputs.annualCostPerPersonWon))}원"` : ''}>${esc(receiptInputMoney(inputs.annualCostPerPersonWon))}</strong></span></div>`;
}

/**
 * 선택안의 연간 비용·투입량·비용에 따른 이익 효과를 서버값으로 요약한다.
 * Args: selected(서버 선택안).
 * Returns: 세 가지 효과와 연말 인원 HTML. Raises: 없음. Side Effects: 없음. 실제 매출·영업이익 실적을 추정하지 않는다.
 */
function receiptMetrics(selected) {
  return `<section class="wfa-metrics" aria-label="서버 계산 결과"><div><span>연간 추가 인건비</span><strong>${receiptMoney(selected.deltaCostWon, true)}</strong></div><div><span>연간 투입량</span><strong>${receiptQuantity(selected.annualManMonths, 'M/M')}</strong><small>연말 인원 ${receiptQuantity(selected.endingHeadcount, '명')}</small></div><div><span>영업이익 영향</span><strong>${receiptMoney(selected.operatingProfitImpactWon, true)}</strong></div></section><p class="wfa-scope">인건비 변화만 반영한 연간 가정입니다. 매출·생산성 효과는 포함하지 않습니다.</p>`;
}

/**
 * 서버가 반환한 열두 달의 인원·M/M·추가 비용을 그대로 표시한다.
 * Args: selected(서버 선택안).
 * Returns: 접힌 월별 표 또는 월별 결과 미확인 안내. Raises: 없음.
 * Side Effects: 없음. 누락 월을 채우거나 월·연간 합계를 만들지 않는다.
 */
function receiptMonths(selected) {
  const rows = selected.months;
  if (!Array.isArray(rows) || rows.length !== 12 || new Set(rows.map(row => row?.month)).size !== 12
    || rows.some(row => !Number.isInteger(row?.month) || row.month < 1 || row.month > 12)) return '<p class="wfa-scope">월별 세부 결과를 확인하지 못했습니다.</p>';
  return `<details class="wfa-months"><summary>월별 인원·투입량·인건비</summary><div class="wfa-table-scroll" role="region" tabindex="0" aria-label="월별 인력 계산 결과"><table><thead><tr><th scope="col">월</th><th scope="col">인원</th><th scope="col">투입량</th><th scope="col">추가 인건비</th></tr></thead><tbody>${rows.map(row => `<tr><th scope="row">${row.month}월</th><td>${receiptQuantity(row.headcount, '명')}</td><td>${receiptQuantity(row.manMonths, 'M/M')}</td><td>${receiptMoney(row.deltaCostWon, true)}</td></tr>`).join('')}</tbody></table></div></details>`;
}

/**
 * 계산 완료된 운영안을 비용·투입량으로 비교하고 기존 선택 동작에 연결한다.
 * Args: result(서버 결과), selectedId(선택안), disabled(이전 답변 등 동작 잠금).
 * Returns: 서버 순서를 유지한 비교 버튼 목록. Raises: 없음. Side Effects: 없음. 비용 순위·추천안을 만들지 않는다.
 */
function receiptComparison(result, selectedId, disabled) {
  if (result.scenarios.length < 2) return '';
  return `<section class="wfa-comparison"><h4>운영안 비교</h4><div role="group" aria-label="비교할 운영안">${result.scenarios.map(item => `<button type="button" data-workforce-select-scenario="${esc(item.id)}" aria-pressed="${item.id === selectedId}"${disabled ? ' disabled' : ''}><span><strong>${esc(item.name)}</strong><small>${esc(DECISIONS[item.decision?.status] || '판정 미확인')}</small></span><span>${receiptMoney(item.deltaCostWon, true)}<small>${receiptQuantity(item.annualManMonths, 'M/M')}</small></span></button>`).join('')}</div></section>`;
}

/**
 * 그때의 모델 설명 전체를 한 번만 접어 보존한다.
 * Args: interpretation(동일 실행의 원문 문자열).
 * Returns: 해석 details HTML 또는 빈 문자열. Raises: 없음. Side Effects: 없음. 본문에서 수치를 추출하지 않는다.
 */
function receiptInterpretation(interpretation) {
  return typeof interpretation === 'string' && interpretation.trim()
    ? `<details class="wfa-interpretation"><summary>설명 보기</summary><div>${interpretation.split(/\n\s*\n/).map(value => `<p>${esc(value).replaceAll('\n', '<br>')}</p>`).join('')}</div></details>` : '';
}

/**
 * 대화로 적용한 입력과 계산 결과를 같은 답변 안에서 단계별로 표시한다.
 * Args: draft/result/baselineContext(그때의 스냅샷), selectedScenarioId(선택안), selectedMonth(선택 월), status(대화 결과 상태), error/notice(상태 설명), interpretation(원문), actionsDisabled(과거 답변 동작 잠금), detailOpen(상세 펼침 유지 여부).
 * Returns: 결과 열기와 접힌 계산 상세 또는 현재 입력 안내 HTML. ready에서만 수치를 표시한다.
 * Raises: 없음. Side Effects: 없음. 이전 result가 있어도 대기·입력 필요·실패를 완료로 바꾸지 않으며 초안과 결과 일치는 호출자가 보장한다.
 */
export function workforceAnswerMarkup({ draft, result, baselineContext = {}, selectedScenarioId = '', selectedMonth = 0, status = 'needs-input', error = '', notice = '', interpretation = '', actionsDisabled = false, detailOpen = false } = {}) {
  let state = Object.hasOwn(STATES, status) ? status : 'needs-input';
  const ready = state === 'ready' ? checkedReceiptResult(result, selectedScenarioId, draft) : null;
  if (state === 'ready' && !ready) state = 'error';
  const selectedDraft = Array.isArray(draft?.scenarios) ? draft.scenarios.find(item => item?.id === selectedScenarioId) : null;
  const selected = ready?.selected, scenario = ready?.input || selectedDraft;
  const disabled = actionsDisabled || state === 'pending', locked = disabled ? ' disabled' : '';
  const message = state === 'error' ? error || '현재 조건의 계산 결과를 확인하지 못했습니다. 조건을 확인해 다시 계산해 주세요.'
    : state === 'needs-input' && error ? error : notice || (state === 'pending' ? '입력한 조건으로 인건비와 투입량을 계산하고 있습니다.'
      : state === 'needs-input' ? '필요한 값을 입력하면 결과를 계산합니다.' : state === 'applied' ? '입력 조건을 반영했습니다. 계산을 완료하면 결과가 표시됩니다.' : '');
  const conditions = receiptConditions(scenario, Boolean(ready));
  const actions = `<div class="wfa-next"><button type="button" data-workforce-chat="events"${locked}>조건 변경</button><button type="button" data-workforce-chat="allocation"${locked}>업무 배치</button>${ready ? `<button type="button" data-workforce-chat="profit"${locked}>손익 연결</button><button type="button" data-workforce-chat="decision"${locked}>조건 판단</button><button type="button" data-workforce-open-report${locked}>보고서</button>` : `<button type="button" data-workforce-chat="baseline"${locked}>인력 기준 확인</button>`}</div>`;
  const explanation = receiptInterpretation(interpretation);
  const body = ready
    ? `<button class="wfa-brief-link" type="button" data-workforce-chat="overview"${locked}>비교 결과 보기 <span aria-hidden="true">↗</span></button>
      <details class="wfa-calculation-details"${detailOpen ? ' open' : ''}><summary>입력 조건과 계산 상세</summary>
      <h3>${esc(selected.name)}</h3>${conditions}${receiptAllocation(selected, selectedMonth)}${receiptBaseline(result)}
      ${receiptMetrics(selected)}${receiptComparison(result, selected.id, disabled)}${receiptMonths(selected)}${actions}${explanation}</details>`
    : conditions + actions + explanation;
  return `<article class="workforce-answer" data-workforce-answer-state="${state}" aria-label="인력 시뮬레이션 결과"><header><div><span class="wfa-status"${state === 'error' ? ' role="alert"' : ' role="status"'}>${STATES[state]}</span><h3>${ready ? '인력비 비교' : esc(selectedDraft?.name || '인력 시뮬레이션')}</h3></div><span class="wfa-source">${esc(receiptSource(draft, ready ? result : null, baselineContext))}</span></header>${message ? `<p class="wfa-message">${esc(message)}</p>` : ''}${body}</article>`;
}
