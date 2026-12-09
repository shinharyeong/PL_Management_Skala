import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { exactEok } from './pnl-answer-view.js';

/**
 * 서버의 정수 인원·투입량을 읽기 좋은 자릿수로 표시한다.
 * Args: value(서버 정수). Returns: 구분 기호가 있는 값 또는 미확인.
 * Raises: 없음. Side Effects: 없음.
 */
function quantity(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('ko-KR') : '—';
}

/**
 * 총인건비를 정확한 원값과 억원 표기로 제공한다.
 * Args: value(원 문자열). Returns: 금액 HTML 또는 미확인.
 * Raises: 없음. Side Effects: 없음. 업무 단가를 만들거나 재배부하지 않는다.
 */
function payroll(value) {
  const won = exactWon(value);
  return won === '—' ? '—' : `<span title="${esc(won)}원">${esc(exactEok(value))}<small>억원</small></span>`;
}

/**
 * 한 달·한 업무의 배치를 직접 설정할 수 있는 양식을 표시한다.
 * Args: scenario(현재 초안), selectedMonth(보고 있는 월), busy(편집 잠금), scenarios(선택 가능한 운영안), edit(아직 적용하지 않은 입력).
 * Returns: 업무명·월·인원 양식과 입력 예시 HTML. Raises: 없음.
 * Side Effects: 없음. 입력을 채우거나 계산하지 않는다.
 */
export function workforceAllocationFormMarkup(scenario, selectedMonth, busy = false, scenarios = [], edit = null) {
  if (!scenario) return '';
  const month = Number(edit?.month) || selectedMonth || scenario.allocations?.[0]?.month || 1;
  const locked = busy ? ' disabled' : '';
  return `<form id="workforceAllocationForm" class="wf-allocation-form" data-scenario-id="${esc(scenario.id)}">
    <div class="wf-allocation-form-heading">${scenarios.length > 1
      ? `<label>운영안<select data-workforce-preview-scenario data-workforce-allocation-control${locked}>${scenarios.map(item => `<option value="${esc(item.id)}"${item.id === scenario.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>`
      : `<strong>${esc(scenario.name)}</strong>`}<span>같은 월·업무를 입력하면 배치 인원이 바뀝니다.</span></div>
    <div class="wf-allocation-fields">
      <label>배치 월<select id="workforceAllocationMonth" data-workforce-allocation-field="month" data-workforce-allocation-control${locked}>${Array.from({ length: 12 }, (_, index) => `<option value="${index + 1}"${month === index + 1 ? ' selected' : ''}>${index + 1}월</option>`).join('')}</select></label>
      <label>업무명<input id="workforceAllocationName" data-workforce-allocation-field="name" data-workforce-allocation-control value="${esc(edit?.name ?? '')}" maxlength="60" placeholder="예: 결산 지원" required${locked}></label>
      <label>배치 인원 <span>(명)</span><input id="workforceAllocationCount" data-workforce-allocation-field="count" data-workforce-allocation-control value="${esc(edit?.count ?? '')}" type="number" inputmode="numeric" min="0" max="1000000" step="1" placeholder="4" required${locked}></label>
      <button type="submit" data-workforce-allocation-control${locked}>배치 적용</button>
    </div>
    <div id="workforceAllocationPending" class="wf-allocation-pending"${edit ? '' : ' hidden'}><small>작성 중인 배치 · 적용하면 계산에 반영됩니다.</small><button type="button" id="workforceAllocationCancel" data-workforce-allocation-control${locked}>입력 취소</button></div>
    <small>0명을 입력하면 해당 배치를 지웁니다. 채팅에서도 “1월 결산 지원에 4명, 시스템 전환에 5명 배치해줘”라고 입력할 수 있습니다.</small>
  </form>`;
}

/**
 * 선택 월의 가용 인원과 업무별 배치를 식·막대·업무 목록으로 보여 준다.
 * Args: row(서버 월 배치 결과), cost(월별 급여 결과), editable(업무 수정 가능 여부), busy(잠금).
 * Returns: 선택 월 상세 HTML. Raises: 없음.
 * Side Effects: 없음. 차트 배치 비율 외에는 수치를 계산하지 않는다.
 */
function monthDetail(row, cost, editable, busy) {
  const entries = row.assignments;
  const scale = Math.max(row.headcount, row.assignedManMonths, 1);
  const assignedWidth = Math.min(row.assignedManMonths, row.headcount) / scale * 100;
  const freeWidth = row.unassignedManMonths / scale * 100;
  const overloadWidth = row.overallocatedManMonths / scale * 100;
  const shortage = row.overallocatedManMonths > 0;
  const breakdown = cost?.costBreakdown;
  const changes = breakdown ? [['채용', 'hireCostWon'], ['퇴직', 'exitCostWon'],
    ['급여 조정', 'payAdjustmentCostWon'], ['일회성 비용', 'oneTimeCostWon']].filter(([, key]) => /[1-9]/.test(breakdown[key] || '')) : [];
  return `<section class="wf-allocation-month" aria-label="${row.month}월 업무 배치 상세">
    <header><div><h4>${row.month}월 업무 배치</h4><p>가용 인원 ${quantity(row.headcount)}명 · 1명이 한 달 맡으면 1 M/M</p></div>
      <div class="wf-allocation-payroll"><span>${row.month}월 전체 인건비</span><strong>${payroll(cost?.costWon)}</strong></div></header>
    <div class="wf-allocation-track" aria-hidden="true"><i class="is-assigned" style="width:${assignedWidth}%"></i><i class="is-free" style="width:${freeWidth}%"></i><i class="is-over" style="width:${overloadWidth}%"></i></div>
    <div class="wf-allocation-totals"><span>배치 <strong>${quantity(row.assignedManMonths)}명</strong></span><span>미배치 <strong>${quantity(row.unassignedManMonths)}명</strong></span>${row.overallocatedManMonths ? `<span class="is-over">인원 부족 <strong>${quantity(row.overallocatedManMonths)}명</strong></span>` : ''}</div>
    ${entries.length ? `<ul class="wf-allocation-assignments">${entries.map(item => `<li><span>${esc(item.name)}</span><strong>${quantity(item.count)}명 × 1개월 = ${quantity(item.count)} M/M</strong>${editable ? `<button type="button" data-workforce-allocation-control data-workforce-allocation-edit="${esc(item.name)}" data-month="${row.month}" data-count="${item.count}"${busy ? ' disabled' : ''}>수정</button>` : ''}</li>`).join('')}</ul>` : '<p class="wf-allocation-empty">이 달에 등록한 업무 배치가 없습니다.</p>'}
    <p class="wf-allocation-equation">${shortage
      ? `배치 계획 ${quantity(row.assignedManMonths)}명 − 가용 ${quantity(row.headcount)}명 = <strong>${quantity(row.overallocatedManMonths)}명 부족</strong>`
      : `가용 ${quantity(row.headcount)}명 − 배치 ${quantity(row.assignedManMonths)}명 = <strong>${quantity(row.unassignedManMonths)}명 미배치</strong>`}</p>
    ${breakdown ? `<details class="wf-allocation-cost-detail"><summary>이달 전체 인건비 계산</summary><p>기준 월 인건비 ${payroll(breakdown.baselineCostWon)}${changes.map(([label, key]) => ` · ${label} ${payroll(breakdown[key])}`).join('')} → <strong>${payroll(cost.costWon)}</strong></p></details>` : ''}
  </section>`;
}

/**
 * 운영안의 서버 월별 배치와 독립 총인건비를 보고서 또는 작업 화면으로 표시한다.
 * Args: scenario(서버 운영안), selectedMonth(0은 우선 배치월), editable(월 선택 및 업무 수정 가능 여부), busy(잠금).
 * Returns: 월별 상세·연간 합계·12개월 표 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 배치 부족을 추가 고용이나 비용으로 산정하지 않는다.
 */
export function workforceAllocationMarkup(scenario, { selectedMonth = 0, editable = false, busy = false } = {}) {
  const allocation = scenario?.allocation, rows = allocation?.months;
  if (!Array.isArray(rows) || rows.length !== 12 || rows.some(row => !Array.isArray(row.assignments))) return '';
  const month = rows.find(row => row.month === selectedMonth) || rows.find(row => row.assignments.length) || rows[0];
  const costs = new Map((scenario.months || []).map(row => [row.month, row]));
  const disabled = busy ? ' disabled' : '';
  return `<section class="wf-allocation" aria-label="업무별 인력 배치와 전체 인건비">
    <header class="wf-allocation-heading"><div><h3>월별 업무 배치</h3><p>${esc(scenario.name)} · 배치는 해당 월에만 적용됩니다.</p></div>
      <div class="wf-allocation-payroll"><span>연간 전체 인건비</span><strong>${payroll(scenario.annualCostWon)}</strong></div></header>
    ${monthDetail(month, costs.get(month.month), editable, busy)}
    <div class="wf-allocation-year"><span>연간 가용 <strong>${quantity(allocation.annualAvailableManMonths)} M/M</strong></span>
      <span>업무 배치 <strong>${quantity(allocation.annualAssignedManMonths)} M/M</strong></span>
      <span>미배치 <strong>${quantity(allocation.annualUnassignedManMonths)} M/M</strong></span>
      ${allocation.annualOverallocatedManMonths ? `<span class="is-over">월별 인원 부족 합 <strong>${quantity(allocation.annualOverallocatedManMonths)} M/M</strong></span>` : ''}</div>
    <div class="wf-allocation-scroll" role="region" tabindex="0" aria-label="12개월 배치와 인건비"><table>
      <thead><tr><th scope="col">월</th><th scope="col">가용 인원</th><th scope="col">업무 배치</th><th scope="col">미배치</th><th scope="col">인원 부족</th><th scope="col">전체 인건비</th></tr></thead>
      <tbody>${rows.map(row => `<tr${row.month === month.month ? ' class="is-selected"' : ''}><th scope="row">${editable ? `<button type="button" data-workforce-month="${row.month}" aria-pressed="${row.month === month.month}"${disabled}>${row.month}월</button>` : `${row.month}월`}</th>
        <td>${quantity(row.headcount)}명</td><td>${quantity(row.assignedManMonths)}명</td><td>${quantity(row.unassignedManMonths)}명</td>
        <td${row.overallocatedManMonths ? ' class="is-over"' : ''}>${quantity(row.overallocatedManMonths)}명</td><td>${payroll(costs.get(row.month)?.costWon)}</td></tr>`).join('')}</tbody>
      </table></div>
    <p class="wf-allocation-note">전체 인건비에는 미배치 인원도 포함됩니다. 업무 배치만 바꾸면 전체 인건비와 영업이익 가정은 그대로입니다.</p>
  </section>`;
}
