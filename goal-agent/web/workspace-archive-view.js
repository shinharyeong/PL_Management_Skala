import { escapeHtml as esc } from './presentation.js';
import { exactEok, pnlResponseMarkup } from './pnl-answer-view.js';
import { pnlAnswerReport } from './pnl-answer-data.js';
import { explanationAnswerReport } from './explanation-answer-data.js';
import { agentAnswerMarkup } from './workforce-chat-view.js';
import { workflowTrackingMarkup } from './workflow-view.js';
import { exactWon } from './monthly-pnl.js';

const LABELS = { ANALYSIS: '손익 판단', WORKFORCE: '인력 가정', WORKFLOW: '조치 상태' };

/**
 * 보관 기준과 시간을 사용자가 읽을 짧은 문구로 표시한다.
 * Args: record(검증된 보관 기록).
 * Returns: 기준 연월·확정본·한국 시간 문자열. Raises: 없음. Side Effects: 없음.
 */
function recordPeriod(record) {
  const basis = record.basis;
  return `${basis.year}년${basis.month ? ` ${basis.month}월` : ''} · ${basis.label || '인력 가정'} · ${new Date(record.createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false })}`;
}

/**
 * 서버 세션과 브라우저 보관 결과를 서로 다른 목록으로 보여 준다.
 * Args: records(계정별 보관 기록), sessions(현재 서버 세션), error(보관 오류).
 * Returns: 읽기·재계산으로 이어지는 목록 HTML. Raises: 없음. Side Effects: 없음.
 */
export function workspaceArchiveList(records, sessions = [], error = '') {
  return `<section class="workspace-archive"><header class="archive-intro"><div><span>이 브라우저에 보관</span><h3>판단과 가정의 기록</h3></div><span>${records.length}건</span></header><p class="archive-note">계정별 보관 · 서버 재시작 후에도 유지 · 다른 기기와 동기화되지 않음</p>${error ? `<p class="archive-error" role="alert">${esc(error)}</p>` : ''}<div class="archive-records">${records.map(record => `<button type="button" class="archive-record" data-archive-id="${esc(record.id)}"><span class="archive-kind">${LABELS[record.type]}</span><strong>${esc(record.title || LABELS[record.type])}</strong><small>${esc(recordPeriod(record))}</small>${record.note ? `<p>${esc(record.note)}</p>` : ''}<span class="archive-open">기록 보기 ↗</span></button>`).join('') || '<p class="archive-empty">완료된 손익 조회·인력 계산·조치 상태가 여기에 보관됩니다.</p>'}</div>${sessions.length ? `<details class="archive-sessions"><summary>현재 세션의 대화 ${sessions.length}건</summary>${sessions.map(item => `<button type="button" class="history-item" data-history-id="${esc(item.id)}"><b>${esc(item.title || `${item.basis?.year}년 ${item.basis?.month}월 손익 조회`)}</b><span>대화 이어가기</span></button>`).join('')}</details>` : ''}</section>`;
}

/**
 * 저장한 월별 업무와 계산 당시 전체 인건비를 표시한다.
 * Args: scenario(저장한 입력 운영안), result(동일 ID의 저장 계산 결과).
 * Returns: 배치 입력·월별 전체 인건비 표 또는 기존 기록의 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 가용 인원과 금액을 재계산하지 않는다.
 */
function savedWorkforceAllocations(scenario, result) {
  if (!Array.isArray(scenario.allocations)) return '';
  const assignments = scenario.allocations.filter(item => Number.isInteger(item?.month) && item.month >= 1 && item.month <= 12
    && typeof item.name === 'string' && item.name.trim() && Number.isSafeInteger(item.count) && item.count > 0);
  const payroll = new Map(Array.isArray(result?.months) ? result.months.filter(row => Number.isInteger(row?.month))
    .map(row => [row.month, row.costWon]) : []);
  const rows = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const items = assignments.filter(item => item.month === month);
    const people = items.map(item => `<div>${esc(item.name)} · ${item.count.toLocaleString('ko-KR')}명</div>`).join('') || '배치 없음';
    const value = payroll.get(month), won = exactWon(value);
    const cost = won === '—' ? won : `<span title="${esc(won)}원">${esc(exactEok(value))}</span>`;
    return `<tr><th scope="row">${month}월</th><td>${people}</td><td>${cost}</td></tr>`;
  }).join('');
  return `<div class="archive-table-scroll" role="region" tabindex="0" aria-label="저장 당시 월별 업무 배치와 인건비">
    <table class="archive-table archive-allocation-table"><caption>월별 업무 배치와 전체 인건비</caption>
      <thead><tr><th scope="col">월</th><th scope="col">업무별 배치</th><th scope="col">전체 인건비 (억원)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

/**
 * 운영안에 저장된 입퇴사·인건비·업무 배치를 함께 복원한다.
 * Args: scenario(저장한 입력 운영안), result(동일 ID의 저장 계산 결과).
 * Returns: 기록 상세 HTML. Raises: 없음. Side Effects: 없음.
 */
function savedScenarioConditions(scenario, result) {
  const events = scenario.events.map(event => `<p>${esc(event.month)}월 ${event.type === 'HIRE' ? '채용' : '퇴직'} ${esc(event.count)}명${event.hireType ? ` · ${esc({ NEW_GRAD: '신입', EXPERIENCED: '경력' }[event.hireType] || event.hireType)}` : ''}${event.annualCostPerPersonWon ? ` · 인당 연 ${esc(exactEok(event.annualCostPerPersonWon))}억원` : ''}${event.oneTimeCostPerPersonWon ? ` · 인당 일회성 ${esc(exactEok(event.oneTimeCostPerPersonWon))}억원` : ''}</p>`).join('');
  const payAdjustment = scenario.payAdjustment
    ? `<p>${esc(scenario.payAdjustment.month)}월부터 인건비 ${esc(scenario.payAdjustment.ratePercent)}%</p>` : '';
  return `<article><h4>${esc(scenario.name)}</h4>${events || '<p>입퇴사 조건 없음</p>'}${payAdjustment}${savedWorkforceAllocations(scenario, result)}</article>`;
}

/**
 * 보관된 계산 결과의 시나리오별 원값과 당시 조건을 비교한다.
 * Args: record(인력 기록).
 * Returns: 연간 비교표와 펼칠 수 있는 조건 HTML. Raises: 없음. Side Effects: 없음. 금액을 재계산하지 않는다.
 */
function savedWorkforce(record) {
  const result = record.result;
  const conditions = result.inputs.scenarios.map(scenario =>
    savedScenarioConditions(scenario, result.scenarios.find(item => item.id === scenario.id))).join('');
  return `<div class="archive-table-scroll"><table class="archive-table"><caption>연간 인력 비교 · 억원</caption><thead><tr><th>운영안</th><th>총 M/M</th><th>인건비</th><th>기준 대비</th></tr></thead><tbody>${result.scenarios.map(item => `<tr><th scope="row">${esc(item.name)}</th><td>${esc(item.annualManMonths ?? '—')}</td><td>${esc(exactEok(item.annualCostWon))}</td><td>${esc(exactEok(item.deltaCostWon, true))}</td></tr>`).join('')}</tbody></table></div><p class="archive-note">${result.source === 'MOCK_BASELINE' ? '목업 인력 기준' : '직접 입력 기준'} · 매출·기타 비용 고정 · 저장 당시 계산 · 재계산 시 기준 인원·단가를 다시 조회합니다.</p><details class="archive-conditions"><summary>당시 인력 조건</summary>${conditions}</details>`;
}

/**
 * 당시 요청 대상 제출본과 확인된 상태만 읽기 전용으로 표시한다.
 * Args: record(업무 상태 기록).
 * Returns: 제출본 상태 목록. Raises: 없음. Side Effects: 없음. 실행 버튼·서버 명령을 복구하지 않는다.
 */
function savedWorkflow(record) {
  const labels = { PENDING: '검토 대기', APPROVED: '수락 완료', REJECTED: '재제출 요청', SUBMITTED: '제출', RESUBMITTED: '재제출', COMPLETED: '처리 완료', UNKNOWN: '처리 확인 중' };
  return `<section class="archive-workflow"><h3>${esc(record.context.organization.name || '선택 조직')}</h3>${record.result ? `<p>전송 결과 · ${esc(labels[record.result.status] || record.result.status || '미확인')}</p>` : ''}${workflowTrackingMarkup(record.context) || record.context.submissions.map(item => `<article><strong>${esc(item.label || item.requestTitle || '제출본')}</strong><span>${esc(labels[item.status] || item.status)}</span><p>${esc(item.period || '')}</p></article>`).join('') || '<p>조회 범위에 제출본 없음</p>'}<p class="archive-note">조회 당시 상태입니다. 손익 반영 여부는 별도 확인이 필요합니다.</p></section>`;
}

/**
 * 보관 결과와 판단 메모를 보여 주되 현재 업무 실행과 구분한다.
 * Args: record(선택 기록).
 * Returns: 읽기 전용 결과·메모 편집·현재 기준 재조회 버튼 HTML.
 * Raises: 없음. Side Effects: 없음. 계산·요청을 자동 실행하지 않는다.
 */
export function workspaceArchiveDetail(record) {
  const content = record.type === 'ANALYSIS' ? pnlResponseMarkup(pnlAnswerReport(record.analysis), explanationAnswerReport(record.analysis), record.analysis.answer)
    || agentAnswerMarkup(record.analysis.answer) : record.type === 'WORKFORCE' ? savedWorkforce(record) : savedWorkflow(record);
  return `<section class="workspace-archive archive-detail"><button type="button" class="text-btn" data-archive-back>← 보관함</button><header class="archive-intro"><div><span>${LABELS[record.type]} · 보관 결과</span><h3>${esc(record.title || LABELS[record.type])}</h3><p>${esc(recordPeriod(record))}</p></div></header>${record.question ? `<blockquote class="archive-question">${esc(record.question)}</blockquote>` : ''}<div class="archive-snapshot">${content}</div><label class="archive-memo"><span>판단 메모</span><textarea id="archiveNote" maxlength="1000" rows="3" placeholder="선택한 이유와 다음에 확인할 내용을 남겨 주세요.">${esc(record.note)}</textarea></label><div class="archive-actions"><button type="button" class="btn outline small" data-archive-note="${esc(record.id)}">메모 저장</button><button type="button" class="btn dark small" data-archive-reuse="${esc(record.id)}">${record.type === 'WORKFORCE' ? '이 조건으로 다시 계산' : '같은 기준 다시 확인'}</button><button type="button" class="text-btn" data-archive-delete="${esc(record.id)}">이 기록 삭제</button></div><p id="archiveStatus" class="archive-note" role="status"></p></section>`;
}
