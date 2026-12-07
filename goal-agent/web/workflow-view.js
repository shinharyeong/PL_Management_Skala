import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';

/** @typedef {{action: string, submissionId: string, reviewItemIds: string[], message: string, dueDate: string, comment: string}} WorkflowDraft */
/** @typedef {{payload: object|null, error: string}} WorkflowValidation */

const ACTIONS = Object.freeze({ SELECT_REVIEW_ITEMS: '검토 대상 선정', APPROVE_REVIEW_ITEMS: '소명 없이 승인', EXCLUDE_REVIEW_ITEMS: '소명 없이 승인', REQUEST_EXPLANATION: '소명 요청', ACCEPT_EXPLANATION: '소명 수락', REQUEST_EXPLANATION_AGAIN: '소명 보완 요청', APPROVE_SUBMISSION: '제출본 승인', REQUEST_RESUBMISSION: '재제출 요청', REJECT_SUBMISSION: '재제출 요청' });
const ITEM_ACTIONS = new Set(['SELECT_REVIEW_ITEMS', 'APPROVE_REVIEW_ITEMS', 'EXCLUDE_REVIEW_ITEMS', 'REQUEST_EXPLANATION', 'ACCEPT_EXPLANATION', 'REQUEST_EXPLANATION_AGAIN']);
const SINGLE_ITEM_ACTIONS = new Set(['ACCEPT_EXPLANATION', 'REQUEST_EXPLANATION_AGAIN']);
const ITEM_STATUS = Object.freeze({ NEEDS_REVIEW: '검토 대기', SELECTED: '소명 대상', IN_PROGRESS: '회신 대기', RE_REVIEW: '회신 도착', ACCEPTED: '검토 수락', APPROVED: '승인됨', EXCLUDED: '제외됨' });
const SUBMISSION_STATUS = Object.freeze({ PENDING: '검토 대기', APPROVED: '수락 완료', REJECTED: '재제출 요청됨', DRAFT: '작성 중' });
const TRACKING_STATUS = Object.freeze({ WAITING_REPLY: '회신 대기', REPLY_RECEIVED: '회신 도착', ACCEPTED: '소명 수락', RE_REQUESTED: '소명 재요청', NOT_REQUESTED: '미요청', NO_EXPLANATION: '연결 소명 없음', UNAVAILABLE: '상세 조회 미확인', NOT_LOADED: '상세 미조회' });

/**
 * 숫자로 변환하지 않고 서버의 양의 정수 식별자를 검사한다.
 * Args: value(식별자). Returns: 문자열 양의 정수 여부.
 * Raises: 없음. Side Effects: 없음. 큰 식별자의 정밀도를 유지한다.
 */
function validId(value) { return typeof value === 'string' && /^[1-9]\d*$/.test(value); }

/**
 * 확정본과 기준월의 최소 계약을 확인한다.
 * Args: basis(서버 기준 객체). Returns: 식별자·연도·월 유효 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function validBasis(basis) {
  return validId(basis?.id) && Number.isSafeInteger(basis.year) && basis.year >= 1900 && basis.year <= 9999
    && Number.isInteger(basis.month) && basis.month >= 1 && basis.month <= 12;
}

/**
 * 서로 다른 확정본·월의 요청 자료가 화면에 섞이지 않게 확인한다.
 * Args: left(화면 기준), right(응답 기준). Returns: 동일 확정본·연도·월 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function sameBasis(left, right) {
  return validBasis(left) && validBasis(right) && left.id === right.id && left.year === right.year && left.month === right.month;
}

/**
 * 날짜가 실제 달력에 존재하는 YYYY-MM-DD 형식인지 확인한다.
 * Args: value(입력 날짜). Returns: 유효한 날짜 여부.
 * Raises: 없음. Side Effects: 없음. 미래 기한 여부는 서버가 최종 검증한다.
 */
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 서버의 시각을 한국 시간의 간결한 날짜·시각으로 표시한다.
 * Args: value(시간대가 포함된 ISO 시각). Returns: 한국 시간 표시 또는 미확인 문구.
 * Raises: 없음. Side Effects: 없음. 브라우저의 현지 시간대에 의존하지 않는다.
 */
function displayTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return '미확인';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '미확인';
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

/**
 * 소명 요청을 허용하는 검토 단계와 서버 권한을 함께 확인한다.
 * Args: item(제출본 검토 항목). Returns: 검토 대기 또는 선정 항목인지 여부.
 * Raises: 없음. Side Effects: 없음. 진행 중·승인된 항목은 소명 요청 대상으로 바꾸지 않는다.
 */
function canRequestItem(item) {
  return item?.canRequestExplanation === true && ['NEEDS_REVIEW', 'SELECTED'].includes(item.tab);
}

/**
 * 현재 요청 맥락의 중복 없는 제출본 목록을 읽는다.
 * Args: context(업무 API 응답). Returns: 검증된 제출본 목록 또는 빈 배열.
 * Raises: 없음. Side Effects: 없음. 서버 순서를 유지한다.
 */
function submissions(context) {
  const rows = context?.submissions;
  if (!Array.isArray(rows)) return [];
  const ids = new Set();
  return rows.every(row => {
    if (!validId(row?.id) || ids.has(row.id)) return false;
    ids.add(row.id); return true;
  }) ? rows : [];
}

/**
 * 제출본에 귀속된 검토 항목의 식별자 중복을 확인한다.
 * Args: submission(선택 제출본). Returns: 검증된 검토 항목 목록 또는 빈 배열.
 * Raises: 없음. Side Effects: 없음. 항목 상태·금액을 변경하지 않는다.
 */
function reviewItems(submission) {
  if (!Array.isArray(submission?.reviewItems)) return [];
  const ids = new Set();
  return submission.reviewItems.every(item => {
    if (!validId(item?.id) || ids.has(item.id)) return false;
    ids.add(item.id); return true;
  }) ? submission.reviewItems : [];
}

/**
 * 권한과 제출본 상태가 요청 준비를 허용하는지 확인한다.
 * Args: context(업무 맥락), submission(제출본), action(요청 종류).
 * Returns: 서버가 허용한 최신 검토 대기 제출본인지 여부.
 * Raises: 없음. Side Effects: 없음. 최종 권한·동시 변경 검증은 서버에서 다시 수행한다.
 */
function canPrepare(context, submission, action) {
  if (context?.status !== 'READY' || context.role !== 'PLANNER' || submission?.status !== 'PENDING') return false;
  if (Array.isArray(submission.allowedActions)) return submission.allowedActions.includes(action)
    || action === 'REQUEST_RESUBMISSION' && submission.allowedActions.includes('REJECT_SUBMISSION');
  return action === 'REQUEST_EXPLANATION' ? submission.canRequestExplanation === true
    : ['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(action) && submission.canRequestResubmission === true;
}

/**
 * 각 행에 대해 서버가 허용한 업무만 선택 가능하게 한다.
 * Args: item(검토 항목), action(업무 종류). Returns: 현재 업무의 선택 대상 여부.
 * Raises: 없음. Side Effects: 없음. 새 액션은 명시 권한이 없으면 허용하지 않는다.
 */
function canSelectItem(item, action) {
  if (['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(action)) return true;
  if (Array.isArray(item?.allowedActions)) return item.allowedActions.includes(action);
  return action === 'REQUEST_EXPLANATION' && canRequestItem(item);
}

/**
 * 사용할 수 없는 업무의 서버 사유와 제출본 상태를 설명한다.
 * Args: context(업무 맥락), submission(제출본), action(업무 종류). Returns: 허용 시 빈 문자열 또는 제한 사유.
 * Raises: 없음. Side Effects: 없음. 서버 권한을 화면 추측으로 확대하지 않는다.
 */
function unavailableReason(context, submission, action) {
  if (canPrepare(context, submission, action)) return '';
  const reason = submission?.actionUnavailableReasons?.[action];
  if (typeof reason === 'string' && reason.trim()) return reason;
  if (context?.role !== 'PLANNER') return '경영기획 담당자만 처리할 수 있습니다.';
  if (submission?.status === 'APPROVED') return '수락 완료된 제출본은 검토가 종료되었습니다.';
  if (submission?.status === 'REJECTED') return '재제출을 요청한 상태입니다. 새 제출본이 도착하면 검토할 수 있습니다.';
  return context?.message || '현재 제출본에서 이 업무를 처리할 수 없습니다. 항목 상태를 확인해 주세요.';
}

/**
 * 선택 가능한 최신 제출본을 사용해 발송 전의 빈 입력 상태를 만든다.
 * Args: context(업무 맥락), action(소명 또는 재제출 요청).
 * Returns: 항목을 자동 선택하지 않은 새 입력 객체.
 * Raises: 없음. Side Effects: 없음. 입력 객체나 업무 상태를 변경하지 않는다.
 * @param {object|null} context
 * @param {string} [action]
 * @returns {WorkflowDraft}
 */
export function initialWorkflowDraft(context, action = 'REQUEST_EXPLANATION') {
  const selectedAction = Object.hasOwn(ACTIONS, action) ? action : 'REQUEST_EXPLANATION';
  const rows = submissions(context);
  const selected = rows.find(row => canPrepare(context, row, selectedAction)) || rows.find(row => row.status === 'PENDING') || rows[0];
  return { action: selectedAction, submissionId: selected?.id || '', reviewItemIds: [], message: '', dueDate: '', comment: '' };
}

/**
 * 입력 내용을 현재 조직·제출본의 요청 미리보기 본문으로 검증한다.
 * Args: context(현재 업무 API 맥락), draft(화면 입력).
 * Returns: 유효한 요청 payload와 빈 error 또는 null payload와 사용자 오류 문구.
 * Raises: 없음. Side Effects: 없음. 전송·선정·반려·소명 상태 변경을 수행하지 않는다.
 * @param {object|null} context
 * @param {WorkflowDraft|null} draft
 * @returns {WorkflowValidation}
 */
export function workflowPreviewPayload(context, draft) {
  if (!validBasis(context?.basis) || !validId(context?.organization?.id)) return { payload: null, error: '기준월과 대상 조직을 다시 확인해 주세요.' };
  if (context.status !== 'READY' || context.role !== 'PLANNER') return { payload: null, error: '현재 계정 또는 업무 상태에서는 요청할 수 없습니다.' };
  if (!draft || !Object.hasOwn(ACTIONS, draft.action)) return { payload: null, error: '요청 종류를 선택해 주세요.' };
  const submission = submissions(context).find(row => row.id === draft.submissionId);
  if (!canPrepare(context, submission, draft.action)) return { payload: null, error: unavailableReason(context, submission, draft.action) };
  const ids = draft.reviewItemIds;
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every(validId) || new Set(ids).size !== ids.length) return { payload: null, error: '선택 항목을 다시 확인해 주세요.' };
  const items = reviewItems(submission);
  if (!ids.every(id => items.some(item => item.id === id && canSelectItem(item, draft.action)))) return { payload: null, error: '선택 항목의 상태가 변경되었습니다. 새로고침해 주세요.' };
  if (ITEM_ACTIONS.has(draft.action) && !ids.length) return { payload: null, error: '처리할 검토 항목을 선택해 주세요.' };
  if (SINGLE_ITEM_ACTIONS.has(draft.action) && ids.length !== 1) return { payload: null, error: '회신을 검토할 항목을 한 개 선택해 주세요.' };
  if (draft.action === 'APPROVE_SUBMISSION' && ids.length) return { payload: null, error: '제출본 승인은 개별 항목 선택 없이 진행합니다.' };
  const payload = { year: context.basis.year, masterId: context.basis.id, organizationId: context.organization.id, ...(validId(context.requestId) ? { requestId: context.requestId } : {}), action: draft.action, submissionId: submission.id, reviewItemIds: [...ids] };
  if (draft.action === 'REQUEST_EXPLANATION') {
    if (!ids.length) return { payload: null, error: '소명을 요청할 항목을 선택해 주세요.' };
    if (typeof draft.message !== 'string' || !draft.message.trim() || draft.message.length > 5000) return { payload: null, error: '요청 내용을 1~5,000자로 입력해 주세요.' };
    if (!validDate(draft.dueDate)) return { payload: null, error: '올바른 소명 기한을 선택해 주세요.' };
    return { payload: { ...payload, message: draft.message.trim(), dueAt: `${draft.dueDate}T23:59:59+09:00` }, error: '' };
  }
  if (['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION', 'REQUEST_EXPLANATION_AGAIN'].includes(draft.action)) {
    if (typeof draft.comment !== 'string' || !draft.comment.trim() || draft.comment.length > 4000) return { payload: null, error: `${draft.action === 'REQUEST_EXPLANATION_AGAIN' ? '보완 요청 내용' : '재제출 사유'}를 1~4,000자로 입력해 주세요.` };
    if (draft.action === 'REQUEST_EXPLANATION_AGAIN' && draft.dueDate && !validDate(draft.dueDate)) return { payload: null, error: '올바른 보완 회신 기한을 선택해 주세요.' };
    return { payload: { ...payload, comment: draft.comment.trim(), ...(draft.action === 'REQUEST_EXPLANATION_AGAIN' && draft.dueDate ? { dueAt: `${draft.dueDate}T23:59:59+09:00` } : {}) }, error: '' };
  }
  if (['ACCEPT_EXPLANATION', 'APPROVE_SUBMISSION'].includes(draft.action)) {
    if (typeof draft.comment !== 'string' || draft.comment.length > 4000) return { payload: null, error: '검토 메모는 4,000자 이내로 입력해 주세요.' };
    return { payload: { ...payload, ...(draft.comment.trim() ? { comment: draft.comment.trim() } : {}) }, error: '' };
  }
  return { payload, error: '' };
}

/**
 * 조직 선택과 현재 확정 손익 기준을 표시한다.
 * Args: basis(화면 기준), context(업무 응답), organizations(손익 조직 목록), organizationId(선택 ID), busy(잠금).
 * Returns: 요청 패널의 제목과 조직 선택 HTML.
 * Raises: 없음. Side Effects: 없음. 조직 이름을 자동 추정하지 않는다.
 */
function panelHeading(basis, context, organizations, organizationId, busy) {
  const known = new Map();
  for (const candidate of Array.isArray(organizations) ? organizations : []) {
    const org = candidate?.organization || candidate;
    if (validId(org?.id) && typeof org.name === 'string' && org.name.trim() && !known.has(org.id)) known.set(org.id, org);
  }
  if (validId(context?.organization?.id) && typeof context.organization.name === 'string') known.set(context.organization.id, context.organization);
  const selected = organizationId || context?.organization?.id || '';
  return `<header class="workflow-heading"><div><h3>제출본 검토</h3><p>대상 항목과 회신을 확인하고 필요한 업무를 처리합니다.</p></div><p class="workflow-basis">${validBasis(basis) ? `<strong>${basis.year}년 ${basis.month}월</strong>${esc(basis.label || '확정 손익')}` : '기준월 미선택'}</p></header>
    <div class="workflow-scope"><label for="workflowOrganization">대상 조직<select id="workflowOrganization" name="organizationId" data-workflow-organization${busy ? ' disabled' : ''}><option value="">조직 선택</option>${[...known.values()].map(org => `<option value="${esc(org.id)}"${org.id === selected ? ' selected' : ''}>${esc(org.name)}</option>`).join('')}</select></label><button type="button" class="workflow-refresh" data-workflow-refresh${busy || !selected ? ' disabled' : ''}>새로고침</button></div>`;
}

/**
 * 선택 제출본의 실제 검토 항목과 서버가 제공한 차이 금액을 표시한다.
 * Args: submission(대상 제출본), draft(입력), locked(요청 불가 또는 처리 중), readOnly(선택 없는 상세 보기).
 * Returns: 제출본 범위 안에서만 선택 가능한 체크박스 묶음.
 * Raises: 없음. Side Effects: 없음. 금액·순위·선택을 계산하거나 바꾸지 않는다.
 */
function itemChoices(submission, draft, locked, readOnly = false) {
  const items = reviewItems(submission), ids = Array.isArray(draft.reviewItemIds) ? draft.reviewItemIds : [];
  const selectedCount = items.filter(item => ids.includes(item.id)).length;
  if (!items.length) return '<p class="workflow-note">이 제출본에 조회된 검토 항목이 없습니다.</p>';
  return `<fieldset class="workflow-itemset"><legend>${readOnly ? '검토 항목' : draft.action === 'REQUEST_EXPLANATION' ? '소명 요청 항목' : ['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(draft.action) ? '재제출 항목' : '검토 항목 선택'}<span>${readOnly ? `${items.length}개 항목 · 읽기 전용` : `${selectedCount}개 선택${['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(draft.action) ? ' · 선택 사항' : SINGLE_ITEM_ACTIONS.has(draft.action) ? ' · 한 개 선택' : ''}`}</span></legend><div class="workflow-table-scroll" role="region" aria-label="제출본 검토 항목" tabindex="0"><table class="workflow-table workflow-review-table"><thead><tr><th scope="col">선택</th><th scope="col">검토 항목</th><th scope="col">기간·구분</th><th scope="col" class="is-numeric">계획액</th><th scope="col" class="is-numeric">실적액</th><th scope="col" class="is-numeric">차이</th><th scope="col">상태</th></tr></thead><tbody>${items.map(item => {
    const permitted = !readOnly && canSelectItem(item, draft.action);
    const gap = exactWon(item.gapWon, true);
    const month = Number.isInteger(item.month) && item.month >= 1 && item.month <= 12 ? `${item.month}월` : '월 미확인';
    const scenario = { ACTUAL: '실적', PLAN: '계획', FORECAST: '전망', ESTIMATE: '전망' }[item.scenario] || '구분 미확인';
    const reason = item.actionUnavailableReasons?.[draft.action];
    return `<tr class="workflow-item${ids.includes(item.id) ? ' is-selected' : ''}"><td><input type="checkbox" name="reviewItemIds" data-workflow-item="${esc(item.id)}" value="${esc(item.id)}" aria-label="${esc(item.label || '검토 항목')} 선택"${ids.includes(item.id) ? ' checked' : ''}${locked || !permitted ? ' disabled' : ''}></td><th scope="row">${esc(item.label || '항목명 미확인')}${!readOnly && !permitted && typeof reason === 'string' && reason ? `<small>${esc(reason)}</small>` : ''}</th><td>${month} · ${scenario}</td><td class="is-numeric">${moneyCell(item.planWon)}</td><td class="is-numeric">${moneyCell(item.actualWon)}</td><td class="is-numeric" title="항목 차이">${gap === '—' ? '차이 미확인' : `${esc(gap)}원`}</td><td><span class="workflow-status${['NEEDS_REVIEW', 'SELECTED'].includes(item.tab) ? ' is-pending' : ''}">${esc(ITEM_STATUS[item.tab] || '상태 확인 필요')}</span></td></tr>`;
  }).join('')}</tbody></table></div></fieldset>`;
}

/**
 * 서버의 원 단위 값을 정밀도를 유지한 표 셀 내용으로 표시한다.
 * Args: value(원 단위 문자열 또는 결측). Returns: 이스케이프한 원 금액 또는 미확인.
 * Raises: 없음. Side Effects: 없음. 차이·합계·순위를 계산하거나 결측을 영으로 채우지 않는다.
 */
function moneyCell(value) {
  const amount = exactWon(value);
  return amount === '—' ? '<span class="workflow-missing">미확인</span>' : `${esc(amount)}원`;
}

/**
 * 업무 실행이 바꾸는 범위를 짧은 문장으로 표시한다.
 * Args: action(허용된 업무 종류). Returns: 실제 상태 변경 범위 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 항목 승인과 제출본 승인·확정 손익 반영을 구분한다.
 */
function actionImpact(action) {
  return { SELECT_REVIEW_ITEMS: '선택한 항목을 검토 대상으로 선정합니다. 소명 요청은 별도로 보냅니다.', APPROVE_REVIEW_ITEMS: '선택한 항목을 소명 없이 승인합니다. 제출본 승인은 별도입니다.', EXCLUDE_REVIEW_ITEMS: '선택한 항목을 소명 없이 승인합니다. 항목을 삭제하지 않습니다.', REQUEST_EXPLANATION: '선택한 항목의 소명을 조직 담당자에게 요청합니다.', ACCEPT_EXPLANATION: '선택한 항목의 최신 소명을 수락합니다. 제출본 승인은 별도입니다.', REQUEST_EXPLANATION_AGAIN: '선택한 항목의 최신 소명에 보완을 요청합니다.', APPROVE_SUBMISSION: '제출본을 승인하면 이 제출본의 소명 작성과 검토가 종료됩니다. 반영 범위는 다음 확인 화면에서 확인합니다.', REQUEST_RESUBMISSION: '사유를 전달하고 수정한 파일의 재제출을 요청합니다.', REJECT_SUBMISSION: '사유를 전달하고 수정한 파일의 재제출을 요청합니다.' }[action] || '';
}

/**
 * 요청 원천에서 확인된 담당자·기한·수신일만 표시한다.
 * Args: context(업무 응답), submission(선택 제출본). Returns: 메타데이터 정의 목록.
 * Raises: 없음. Side Effects: 없음. 담당자·시각이 없으면 추정하지 않고 미확인으로 표시한다.
 */
function submissionMetadata(context, submission) {
  const managers = (Array.isArray(submission?.managers) ? submission.managers : Array.isArray(context?.organization?.managers) ? context.organization.managers : []).filter(manager => typeof manager?.name === 'string' && manager.name.trim());
  const request = (Array.isArray(context.requests) ? context.requests : []).find(row => row.id === submission?.requestId);
  return `<dl class="workflow-metadata"><div><dt>담당자</dt><dd>${managers.length ? managers.map(manager => `${esc(manager.name)}${manager.email ? `<small>${esc(manager.email)}</small>` : ''}`).join('<br>') : '미확인'}</dd></div><div><dt>제출 기한</dt><dd>${esc(displayTime(submission?.dueAt || request?.dueAt))}</dd></div><div><dt>수신일</dt><dd>${esc(displayTime(submission?.submittedAt))}</dd></div></dl>`;
}

/**
 * 검토 대상의 실제 소명 원문과 회차를 읽기 쉽게 표시한다.
 * Args: explanation(서버가 검증한 최신 소명). Returns: 전체 원문 카드 또는 미확인 안내.
 * Raises: 없음. Side Effects: 없음. 원문을 요약하거나 수락 상태로 바꾸지 않는다.
 */
function decisionExplanation(explanation) {
  if (!validId(explanation?.id) || typeof explanation.answer !== 'string' || !explanation.answer.trim()) return '<p class="workflow-notice">검토할 소명 원문을 확인하지 못했습니다. 항목 상태를 새로 조회해 주세요.</p>';
  return `<section class="workflow-decision-explanation" aria-label="검토할 소명 원문"><header><strong>조직 회신</strong><span>${Number.isInteger(explanation.round) && explanation.round > 0 ? `${explanation.round}차 소명` : '회차 미확인'} · ${esc(displayTime(explanation.answeredAt))}</span></header>${explanation.requestNote ? `<div><span>요청 내용</span><p>${esc(explanation.requestNote)}</p></div>` : ''}<div><span>회신 내용</span><p>${esc(explanation.answer)}</p></div></section>`;
}

/**
 * 업무 종류에 필요한 필드만 표시하고 다른 업무의 입력을 전송하지 않게 구분한다.
 * Args: draft(현재 초안), locked(편집 잠금). Returns: 내용·메모·기한 입력 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 날짜의 최종 미래 검증은 서버가 수행한다.
 */
function actionFields(draft, locked) {
  if (draft.action === 'REQUEST_EXPLANATION') return `<div class="workflow-fields"><label for="workflowMessage">요청 내용<textarea id="workflowMessage" name="message" data-workflow-field="message" maxlength="5000" rows="4" required placeholder="확인이 필요한 차이와 요청 내용을 입력하세요."${locked ? ' disabled' : ''}>${esc(draft.message)}</textarea></label><label for="workflowDueDate">소명 기한<input id="workflowDueDate" name="dueDate" data-workflow-field="dueDate" type="date" required value="${esc(draft.dueDate)}"${locked ? ' disabled' : ''}><span class="workflow-field-hint">선택일 23:59 · 한국 시간</span></label></div>`;
  if (!['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION', 'ACCEPT_EXPLANATION', 'REQUEST_EXPLANATION_AGAIN', 'APPROVE_SUBMISSION'].includes(draft.action)) return '';
  const again = draft.action === 'REQUEST_EXPLANATION_AGAIN', required = again || ['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(draft.action);
  const label = again ? '보완 요청 내용' : required ? '재제출 사유' : '검토 메모';
  return `<div class="workflow-fields${again ? '' : ' is-resubmission'}"><label for="workflowComment">${label}${required ? '' : ' (선택)'}<textarea id="workflowComment" name="comment" data-workflow-field="comment" maxlength="4000" rows="4"${required ? ' required' : ''}${locked ? ' disabled' : ''}>${esc(draft.comment)}</textarea></label>${again ? `<label for="workflowDueDate">보완 회신 기한 (선택)<input id="workflowDueDate" name="dueDate" data-workflow-field="dueDate" type="date" value="${esc(draft.dueDate)}"${locked ? ' disabled' : ''}><span class="workflow-field-hint">선택일 23:59 · 한국 시간</span></label>` : ''}</div>`;
}

/**
 * 요청 종류·제출본·항목·내용을 편집하는 발송 전 입력 화면을 만든다.
 * Args: context(현재 업무 응답), draft(입력 상태), busy(처리 잠금).
 * Returns: API를 호출하지 않는 요청 미리보기 form.
 * Raises: 없음. Side Effects: 없음.
 */
function requestForm(context, draft, busy) {
  const rows = submissions(context), submission = rows.find(row => row.id === draft.submissionId);
  const allowed = canPrepare(context, submission, draft.action), locked = busy || !allowed;
  const actions = Object.entries(ACTIONS).filter(([action]) => action !== 'REJECT_SUBMISSION'
    && !(action === 'EXCLUDE_REVIEW_ITEMS' && canPrepare(context, submission, 'APPROVE_REVIEW_ITEMS'))
    && (Array.isArray(submission?.allowedActions) || ['REQUEST_EXPLANATION', 'REQUEST_RESUBMISSION'].includes(action)));
  return `<div class="workflow-tabs" role="group" aria-label="업무 종류">${actions.map(([action, label]) => `<button type="button" data-workflow-action="${action}" aria-pressed="${draft.action === action}" title="${esc(unavailableReason(context, submission, action) || actionImpact(action))}"${busy || !canPrepare(context, submission, action) ? ' disabled' : ''}>${label}</button>`).join('')}</div>
    <form id="workflowForm" class="workflow-form"><div class="workflow-target"><label for="workflowSubmission">요청 대상 제출본<select id="workflowSubmission" name="submissionId" data-workflow-submission${busy ? ' disabled' : ''}>${rows.map(row => `<option value="${esc(row.id)}"${row.id === draft.submissionId ? ' selected' : ''}>${esc(row.label || `제출본 ${row.id}`)} · ${esc(SUBMISSION_STATUS[row.status] || '상태 미확인')}</option>`).join('')}</select></label><p class="workflow-target-note"><span class="workflow-status${submission?.status === 'PENDING' ? ' is-pending' : ''}">${esc(SUBMISSION_STATUS[submission?.status] || '상태 미확인')}</span>${esc(submission?.requestTitle || '')}${submission?.period ? ` · ${esc(submission.period)}` : ''}</p><p class="workflow-note">확정 손익과 별도로 제출본을 검토합니다.</p></div>
    ${submissionMetadata(context, submission)}
    ${!allowed ? `<p class="workflow-notice">${esc(unavailableReason(context, submission, draft.action))}</p>` : `<p class="workflow-note">${esc(actionImpact(draft.action))}</p>`}
    ${itemChoices(submission, draft, locked, draft.action === 'APPROVE_SUBMISSION')}
    ${SINGLE_ITEM_ACTIONS.has(draft.action) ? Array.isArray(draft.reviewItemIds) && draft.reviewItemIds.length === 1 ? decisionExplanation(reviewItems(submission).find(item => item.id === draft.reviewItemIds[0])?.latestExplanation) : '<p class="workflow-note">회신을 검토할 항목을 한 개 선택해 주세요.</p>' : ''}
    ${actionFields(draft, locked)}
    <footer class="workflow-footer"><p class="workflow-note">전송 전에 대상과 내용을 확인합니다.</p><button type="submit" class="workflow-primary" data-workflow-preview${locked ? ' disabled' : ''}>${busy ? '확인 중…' : '요청 내용 확인'}</button></footer></form>`;
}

/**
 * 서버가 준비한 요청이 현재 기준·조직·제출본에 귀속되는지 확인한다.
 * Args: context(현재 업무 맥락), preview(서버 미리보기).
 * Returns: 알려진 요청 상태 및 대상 일치 여부.
 * Raises: 없음. Side Effects: 없음. ID만으로 다른 제출본의 항목을 연결하지 않는다.
 */
function matchingPreview(context, preview) {
  if (!preview || typeof preview.previewId !== 'string' || !preview.previewId || !Object.hasOwn(ACTIONS, preview.action)
    || !['PREPARED', 'EXECUTING', 'COMPLETED', 'UNKNOWN', 'INVALIDATED'].includes(preview.status)
    || !sameBasis(context.basis, preview.basis) || preview.organization?.id !== context.organization?.id
    || typeof preview.organization?.name !== 'string' || !preview.organization.name.trim()
    || !Array.isArray(preview.items)) return false;
  if (preview.action === 'REQUEST_EXPLANATION' && (!preview.items.length || typeof preview.message !== 'string' || !preview.message.trim() || displayTime(preview.dueAt) === '미확인')) return false;
  if (['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION', 'REQUEST_EXPLANATION_AGAIN'].includes(preview.action) && (typeof preview.comment !== 'string' || !preview.comment.trim())) return false;
  if (ITEM_ACTIONS.has(preview.action) && !preview.items.length || SINGLE_ITEM_ACTIONS.has(preview.action) && preview.items.length !== 1) return false;
  if (preview.action === 'REQUEST_EXPLANATION_AGAIN' && preview.dueAt && displayTime(preview.dueAt) === '미확인') return false;
  if (preview.action === 'APPROVE_SUBMISSION' && preview.items.length) return false;
  if (validId(context.requestId) && preview.requestId !== context.requestId) return false;
  if (context.requestType && preview.requestType !== context.requestType) return false;
  if (!['REQUEST_EXPLANATION', 'REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(preview.action) && (typeof preview.effect !== 'string' || !preview.effect.trim())) return false;
  const submission = submissions(context).find(row => row.id === preview.submission?.id);
  if (!submission || submission.period !== preview.submission.period) return false;
  const items = reviewItems(submission);
  if (SINGLE_ITEM_ACTIONS.has(preview.action)) {
    const item = items.find(row => row.id === preview.items[0]?.id);
    if (!validId(preview.explanation?.id) || preview.explanation.id !== item?.latestExplanationId
      || typeof preview.explanation.answer !== 'string' || !preview.explanation.answer.trim()
      || preview.explanation.answer !== item?.latestExplanation?.answer || preview.explanation.round !== item?.latestExplanation?.round) return false;
  }
  return new Set(preview.items.map(item => item?.id)).size === preview.items.length
    && preview.items.every(item => validId(item?.id) && items.some(row => row.id === item.id));
}

/**
 * 서버가 확정한 요청 대상과 내용을 최종 전송 직전에 표시한다.
 * Args: context(현재 업무 맥락), preview(서버 미리보기), result(실행 응답), busy(처리 잠금).
 * Returns: 명시적 최종 전송 또는 결과 상태 확인 화면.
 * Raises: 없음. Side Effects: 없음. COMPLETED 외의 상태를 성공으로 표시하지 않는다.
 */
function requestPreview(context, preview, result, busy) {
  if (!matchingPreview(context, preview)) return '<p class="workflow-notice is-error" role="alert">요청 대상이 현재 기준과 일치하지 않습니다. 새로고침해 주세요.</p>';
  const resultMatches = !result || result.previewId === preview.previewId;
  const state = resultMatches ? result?.status || preview.status : 'INVALIDATED';
  const completed = state === 'COMPLETED', uncertain = ['UNKNOWN', 'EXECUTING'].includes(state), invalid = state === 'INVALIDATED';
  const authorized = canPrepare(context, submissions(context).find(row => row.id === preview.submission.id), preview.action);
  const label = ACTIONS[preview.action];
  const note = preview.action === 'REQUEST_EXPLANATION' ? preview.message : preview.comment;
  const noteLabel = preview.action === 'REQUEST_EXPLANATION' ? '요청 내용' : preview.action === 'REQUEST_EXPLANATION_AGAIN' ? '보완 요청 내용' : ['REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'].includes(preview.action) ? '재제출 사유' : '검토 메모';
  const verb = ['REQUEST_EXPLANATION', 'REQUEST_RESUBMISSION', 'REJECT_SUBMISSION', 'REQUEST_EXPLANATION_AGAIN'].includes(preview.action) ? '보내기' : '실행';
  const notice = completed ? `<p class="workflow-notice is-complete" role="status">${esc(result?.message || preview.result?.message || `${label}이 처리되었습니다.`)}</p>`
    : uncertain ? `<p class="workflow-notice is-pending" role="status">${state === 'EXECUTING' ? '요청을 처리하고 있습니다. 처리 상태를 확인해 주세요.' : '전송 결과가 확인되지 않았습니다. 처리 상태와 최신 제출본을 확인해 주세요.'}</p>`
      : invalid ? '<p class="workflow-notice is-error" role="alert">요청 검토가 만료되었거나 대상 상태가 변경되었습니다. 새로고침해 주세요.</p>' : '';
  return `${notice}<section class="workflow-preview" aria-label="최종 요청 내용"><header class="workflow-preview-heading"><h4>${label}</h4><span>${completed ? '처리 완료' : uncertain ? '결과 확인' : invalid ? '다시 확인 필요' : '전송 전 확인'}</span></header><div class="workflow-preview-body"><dl><div><dt>수신 조직</dt><dd>${esc(preview.organization.name)}<small>손익 조회 기준 ${preview.basis.year}년 ${preview.basis.month}월</small></dd></div><div><dt>대상 제출본</dt><dd>${esc(preview.submission.label || `제출본 ${preview.submission.id}`)}<small>요청 대상 기간 ${esc(preview.submission.period || '미확인')}</small></dd></div><div><dt>대상 항목</dt><dd>${preview.items.length ? `<ul>${preview.items.map(item => `<li>${esc(item.label || '항목명 미확인')}</li>`).join('')}</ul>` : '별도 항목 지정 없음'}</dd></div>${preview.dueAt ? `<div><dt>${preview.action === 'REQUEST_EXPLANATION_AGAIN' ? '보완 회신 기한' : '소명 기한'}</dt><dd>${esc(displayTime(preview.dueAt))} · 한국 시간</dd></div>` : ''}</dl>${SINGLE_ITEM_ACTIONS.has(preview.action) ? decisionExplanation(preview.explanation) : ''}${typeof note === 'string' && note.trim() ? `<div class="workflow-preview-message"><strong>${noteLabel}</strong><p>${esc(note)}</p></div>` : ''}<p class="workflow-action-impact">${esc(preview.effect || actionImpact(preview.action))}</p>${preview.action === 'APPROVE_SUBMISSION' ? `<p class="workflow-note">승인 항목 기록 ${Number.isSafeInteger(preview.approvedItemCount) && preview.approvedItemCount >= 0 ? `${preview.approvedItemCount}건` : '미확인'} · 항목 조회 범위 ${{ AVAILABLE: '조회 완료', PARTIAL: '일부 조회', NOT_SUPPORTED: '항목별 조회 미지원', UNAVAILABLE: '조회 미확인' }[preview.reviewCoverage] || '미확인'}</p>` : ''}<footer class="workflow-footer"><p class="workflow-note">${completed ? '최신 상태를 다시 조회해 처리 결과를 확인할 수 있습니다.' : preview.expiresAt ? `검토 유효 기한 ${esc(displayTime(preview.expiresAt))}` : '표시된 대상으로 업무를 처리합니다.'}</p><div class="workflow-preview-controls">${completed || invalid ? `<button type="button" class="workflow-secondary" data-workflow-refresh${busy ? ' disabled' : ''}>최신 상태 보기</button>`
      : uncertain ? `<button type="button" class="workflow-secondary" data-workflow-check="${esc(preview.previewId)}"${busy ? ' disabled' : ''}>처리 상태 확인</button>`
        : `<button type="button" class="workflow-secondary" data-workflow-edit${busy ? ' disabled' : ''}>수정</button><button type="button" class="workflow-primary" data-workflow-execute="${esc(preview.previewId)}"${busy || !authorized || state !== 'PREPARED' ? ' disabled' : ''}>${busy ? '처리 중…' : `${label} ${verb}`}</button>`}</div></footer></div></section>`;
}

/**
 * 요청할 수 없는 경우에도 조회된 제출본의 기간과 처리 상태를 표시한다.
 * Args: context(현재 기준·조직의 업무 응답), selectedId(선택 제출본), busy(선택 잠금). Returns: 제출본 현황 표 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 서버의 제출본명·기간·상태를 그대로 사용한다.
 */
function submissionList(context, selectedId = '', busy = false) {
  const rows = submissions(context);
  if (!rows.length) return '';
  return `<section class="workflow-submission-summary" aria-label="조회된 제출본 현황"><header class="workflow-section-heading"><h4>제출본 현황</h4><span>${rows.length}건</span></header><div class="workflow-table-scroll" role="region" aria-label="제출본 목록" tabindex="0"><table class="workflow-table"><thead><tr><th scope="col">제출본</th><th scope="col">대상 기간</th><th scope="col">담당자</th><th scope="col">제출 기한</th><th scope="col">처리 상태</th><th scope="col">검토 항목</th></tr></thead><tbody>${rows.map(row => {
    const managers = Array.isArray(row.managers) ? row.managers.filter(manager => typeof manager?.name === 'string' && manager.name.trim()) : [];
    return `<tr data-workflow-submission-record="${esc(row.id)}"${row.id === selectedId ? ' class="is-selected"' : ''}><th scope="row"><button type="button" class="workflow-row-button" data-workflow-select-submission="${esc(row.id)}" aria-pressed="${row.id === selectedId}"${busy ? ' disabled' : ''}>${esc(row.label || `제출본 ${row.id}`)}</button>${row.requestTitle ? `<small>${esc(row.requestTitle)}</small>` : ''}</th><td>${esc(row.period || '기간 미확인')}</td><td>${managers.length ? managers.map(manager => esc(manager.name)).join(', ') : '미확인'}</td><td>${esc(displayTime(row.dueAt))}</td><td><span class="workflow-status${row.status === 'APPROVED' ? ' is-accepted' : row.status === 'PENDING' ? ' is-pending' : ''}">${esc(SUBMISSION_STATUS[row.status] || '상태 미확인')}</span></td><td>${row.tracking?.detailStatus === 'NOT_SUPPORTED' ? '항목별 조회 미지원' : row.tracking?.detailStatus === 'UNAVAILABLE' ? '조회 미확인' : Array.isArray(row.reviewItems) && reviewItems(row).length === row.reviewItems.length ? `${row.reviewItems.length}개` : '조회 미확인'}</td></tr>`;
  }).join('')}</tbody></table></div></section>`;
}

/**
 * 처리 이력이 같은 조직·선택 요청 기간·제출본에 속하는지 확인한다.
 * Args: context(현재 공개 맥락), submission(조회된 제출본).
 * Returns: 추적 범위가 모두 같은 경우 true.
 * Raises: 없음. Side Effects: 없음. 요청 미지정은 확정월, 명시 요청은 검증된 이전월·연간 기간을 사용한다.
 */
function matchingTracking(context, submission) {
  const scope = submission?.tracking?.scope;
  let month = context?.basis?.month;
  if (context?.requestId != null) {
    if (!validId(context.requestId) || context.requestId !== submission?.requestId) return false;
    if (context.requestType === 'ANNUAL_PLAN' && context.period === String(context.basis?.year)) month = null;
    else {
      const period = typeof context.period === 'string' ? /^(\d{4})\.(0[1-9]|1[0-2])$/.exec(context.period) : null;
      if (context.requestType !== 'MONTHLY_ACTUAL' || !period || Number(period[1]) !== context.basis?.year) return false;
      month = Number(period[2]);
    }
  }
  return validBasis(context?.basis) && scope?.masterId === context.basis.id
    && scope.year === context.basis.year && scope.month === month
    && scope.organizationId === context.organization?.id && scope.submissionId === submission.id
    && scope.requestId === submission.requestId;
}

/**
 * 서버가 제공한 단계만 요청·회신·검토·손익 반영의 한 줄 진행 상태로 구성한다.
 * Args: tracking(검증된 범위의 추적 객체).
 * Returns: 단계 목록 HTML. 승인된 제출본도 별도 연결 증거 없이 손익 반영 완료로 표시하지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function trackingStages(tracking) {
  const labels = { REQUEST: '요청', REPLY: '회신', REVIEW: '검토', REFLECTION: '손익 반영' };
  const states = { DONE: '확인', WAITING: '대기', RETURNED: '재제출 요청', UNVERIFIED: '미확인' };
  return `<ol class="workflow-track-stages">${Object.entries(labels).map(([key, label]) => {
    const found = Array.isArray(tracking.stages) ? tracking.stages.find(stage => stage?.key === key) : null;
    const status = key === 'REFLECTION' || !Object.hasOwn(states, found?.status) ? 'UNVERIFIED' : found.status;
    return `<li data-stage="${key}" data-state="${status}"><span class="workflow-stage-dot" aria-hidden="true"></span><strong>${label}</strong><span>${states[status]}</span>${found?.at && displayTime(found.at) !== '미확인' ? `<small>${esc(displayTime(found.at))}</small>` : ''}</li>`;
  }).join('')}</ol>`;
}

/**
 * 같은 기준·조직의 이전 조회와 현재 상태를 비교하되 실제 시각은 합성하지 않는다.
 * Args: context(현재 공개 맥락), previousContext(이전 공개 맥락 또는 null), submission(현재 제출본).
 * Returns: 확인된 상태 변경 문구 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 변경을 업무 실행 성공으로 해석하지 않는다.
 */
function trackingChanges(context, previousContext, submission) {
  if (!previousContext || !sameBasis(context.basis, previousContext.basis)
    || context.organization?.id !== previousContext.organization?.id) return '';
  const previous = submissions(previousContext).find(row => row.id === submission.id && row.requestId === submission.requestId);
  if (!previous) return '<p class="workflow-tracking-change">이전 확인 이후 새 제출본이 조회되었습니다.</p>';
  const changes = [];
  if (previous.status !== submission.status && Object.hasOwn(SUBMISSION_STATUS, submission.status)) changes.push(`제출본: ${SUBMISSION_STATUS[previous.status] || '미확인'} → ${SUBMISSION_STATUS[submission.status]}`);
  if (matchingTracking(previousContext, previous)) {
    const before = new Map((previous.tracking.items || []).map(item => [item.reviewItemId, item]));
    for (const item of submission.tracking.items || []) {
      const old = before.get(item.reviewItemId);
      if (old && old.status !== item.status && Object.hasOwn(TRACKING_STATUS, item.status)) changes.push(`${item.label || '검토 항목'}: ${TRACKING_STATUS[old.status] || '미확인'} → ${TRACKING_STATUS[item.status]}`);
    }
  }
  return changes.length ? `<div class="workflow-tracking-change"><strong>이전 확인 이후</strong><ul>${changes.map(change => `<li>${esc(change)}</li>`).join('')}</ul></div>` : '';
}

/**
 * 같은 제출본 항목의 실제 소명 회차·회신·검토 내용을 펼쳐 볼 수 있게 구성한다.
 * Args: items(서버가 조회한 현재 기준월 항목 추적 목록).
 * Returns: 안전한 읽기 전용 소명 이력 HTML.
 * Raises: 없음. Side Effects: 없음. 수락 처리 시각·원인을 추정하지 않는다.
 */
function explanationTracking(items) {
  const rows = Array.isArray(items) ? items.filter(item => validId(item?.reviewItemId) && Object.hasOwn(TRACKING_STATUS, item.status)) : [];
  if (!rows.length) return '';
  return `<div class="workflow-tracked-items">${rows.map(item => `<details class="workflow-tracked-item"><summary><strong>${esc(item.label || '검토 항목')}</strong><span data-item-status="${item.status}">${TRACKING_STATUS[item.status]}</span></summary><div>${Array.isArray(item.rounds) && item.rounds.length ? item.rounds.map(round => `<article><header><strong>${esc(round.round)}차 소명</strong><span>${esc({ ACCEPTED: '수락', REJECTED: '재요청', PENDING: '검토 전' }[round.verdict] || '판단 미확인')}</span></header><dl><div><dt>요청</dt><dd>${esc(displayTime(round.requestedAt))}${round.dueAt ? ` · 기한 ${esc(displayTime(round.dueAt))}` : ''}</dd></div><div><dt>회신</dt><dd>${esc(displayTime(round.answeredAt))}</dd></div></dl>${round.requestNote ? `<p><b>요청 내용</b>${esc(round.requestNote)}</p>` : ''}${round.answer ? `<p><b>회신 내용</b>${esc(round.answer)}</p>` : ''}${round.reviewNote ? `<p><b>검토 의견</b>${esc(round.reviewNote)}</p>` : ''}</article>`).join('') : '<p class="workflow-note">이 항목의 소명 회차 원문은 확인되지 않았습니다.</p>'}</div></details>`).join('')}</div>`;
}

/**
 * 현재 또는 저장된 업무 조회를 발송 버튼 없는 진행·이력 보기로 렌더한다.
 * Args: context(공개 업무 조회), previousContext(선택적인 이전 동일 범위 조회).
 * Returns: 읽기 전용 업무 추적 HTML. 조회가 없거나 범위가 틀린 기록은 표시하지 않는다.
 * Raises: 없음. Side Effects: 없음. 저장된 요청을 재전송하거나 완료 상태를 생성하지 않는다.
 */
export function workflowTrackingMarkup(context, previousContext = null) {
  if (!validBasis(context?.basis) || !validId(context.organization?.id)) return '';
  const rows = submissions(context).filter(row => matchingTracking(context, row));
  const labels = { REQUESTED: '제출 요청', SUBMITTED: '실적 제출', RESUBMITTED: '재제출', RESUBMIT_REQUESTED: '재제출 요청', APPROVED: '제출본 수락' };
  const pending = (Array.isArray(context.requests) ? context.requests : []).filter(request => validId(request?.id) && !submissions(context).some(row => row.requestId === request.id));
  if (!rows.length && !pending.length) return '';
  return `<section class="workflow-tracking" aria-label="후속 조치 진행 및 이력"><header><h4>후속 조치 흐름</h4>${displayTime(context.checkedAt) !== '미확인' ? `<small>확인 ${esc(displayTime(context.checkedAt))}</small>` : ''}</header>${pending.map(request => `<article class="workflow-tracking-card"><strong>${esc(request.title || '월간 제출 요청')}</strong><p>요청 확인 · 제출본 미도착</p>${request.dueAt ? `<small>기한 ${esc(displayTime(request.dueAt))}</small>` : ''}</article>`).join('')}${rows.map(row => {
    const tracking = row.tracking;
    return `<article class="workflow-tracking-card" data-workflow-tracking="${esc(row.id)}"><header><strong>${esc(row.label || '제출본')}</strong><span>${esc(SUBMISSION_STATUS[row.status] || '상태 미확인')}</span></header>${trackingStages(tracking)}${trackingChanges(context, previousContext, row)}<p class="workflow-reflection-note">손익 반영 미확인 · 선택 확정본과 제출본의 연결 근거가 필요합니다.</p><details class="workflow-tracking-detail"><summary>처리 이력·회신 보기</summary><ol class="workflow-event-list">${(Array.isArray(tracking.events) ? tracking.events : []).filter(event => Object.hasOwn(labels, event?.event)).map(event => `<li><strong>${labels[event.event]}</strong><span>${esc(event.label || '')}</span><time>${esc(displayTime(event.at))}</time></li>`).join('') || '<li>조회된 처리 이력이 없습니다.</li>'}</ol>${tracking.replyMessage ? `<p class="workflow-tracking-text"><b>제출 회신</b>${esc(tracking.replyMessage)}</p>` : ''}${tracking.reviewComment ? `<p class="workflow-tracking-text"><b>검토 의견</b>${esc(tracking.reviewComment)}</p>` : ''}${Number.isInteger(tracking.approvedItemCount) ? `<p class="workflow-note">제출본의 승인 항목 기록 ${tracking.approvedItemCount}건 · 선택 확정본 반영 건수와 구분</p>` : ''}${writtenTracking(tracking.writtenExplanations)}${explanationTracking(tracking.items)}${tracking.detailStatus === 'PARTIAL' ? '<p class="workflow-note">일부 상세는 조회되지 않았습니다. 조회 상태를 다시 확인해 주세요.</p>' : ''}</details></article>`;
  }).join('')}</section>`;
}

/**
 * 현재 제출본에 직접 작성된 기준월 소명을 추가 요청 회차와 구분해 표시한다.
 * Args: items(서버가 같은 월 실적으로 제한한 작성 소명).
 * Returns: 회신 원문 카드 또는 빈 문자열. 수락 여부는 추정하지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function writtenTracking(items) {
  const rows = Array.isArray(items) ? items.filter(item => validId(item?.reviewItemId) && typeof item.answer === 'string' && item.answer.trim()) : [];
  return rows.length ? `<details class="workflow-tracking-detail"><summary>제출 시 작성 소명 · ${rows.length}건</summary>${rows.map(item => `<article class="workflow-tracked-item"><p><b>${esc(item.item || '소명 항목')}</b>${esc(item.answer)}</p></article>`).join('')}<p class="workflow-note">제출 원문이며 개별 소명의 수락 여부와 구분합니다.</p></details>` : '';
}

/**
 * 전사 손익과 연결된 조직별 업무 요청 인스펙터를 표시한다.
 * Args: options(기준·조회 상태·업무 맥락·입력·미리보기·실행 결과).
 * Returns: 같은 기준의 입력과 처리 결과를 구분한 안전한 HTML.
 * Raises: 없음. Side Effects: 없음. 네트워크·DOM·업무 상태 변경이 없는 순수 렌더러다.
 * @param {{basis?: object, context?: object|null, status?: string, draft?: WorkflowDraft|null, preview?: object|null, result?: object|null, error?: string, busy?: boolean, organizations?: object[], organizationId?: string}} [options]
 * @returns {string}
 */
export function workflowMarkup({ basis, context = null, status = 'idle', draft = null, preview = null, result = null, error = '', busy = false, organizations = [], organizationId = '', previousContext = null } = {}) {
  const selection = organizationId || context?.organization?.id || '';
  const matching = context && sameBasis(basis, context.basis) && context.organization?.id === selection;
  const heading = panelHeading(basis, matching ? context : null, organizations, selection, busy);
  let content = '';
  if (status === 'loading') content = '<p class="workflow-notice" role="status">제출본과 검토 항목을 확인하고 있습니다.</p>';
  else if (!selection) content = '<div class="workflow-empty"><strong>어느 조직에 요청할까요?</strong><p>조직을 선택하면 제출본과 검토 항목이 나타납니다.</p></div>';
  else if (!matching) content = `<p class="workflow-notice${error || status === 'error' ? ' is-error' : ''}" role="${error || status === 'error' ? 'alert' : 'status'}">${esc(error || (status === 'error' ? '업무 상태를 조회하지 못했습니다. 다시 확인해 주세요.' : '선택한 조직의 업무 상태를 확인해 주세요.'))}</p>`;
  else {
    const selectedDraft = draft && Object.hasOwn(ACTIONS, draft.action) ? draft : initialWorkflowDraft(context);
    const selectedSubmission = submissions(context).find(row => row.id === selectedDraft.submissionId);
    if (error) content += `<p class="workflow-notice is-error" role="alert">${esc(error)}</p>`;
    content += submissionList(context, selectedDraft.submissionId, busy);
    if (context.role !== 'PLANNER' || context.status === 'READ_ONLY') {
      content += `<p class="workflow-notice">요청 내역을 조회할 수 있습니다. 요청 전송은 경영기획 담당자에게 허용됩니다.</p>${selectedSubmission ? submissionMetadata(context, selectedSubmission) + itemChoices(selectedSubmission, selectedDraft, true, true) : ''}`;
    } else if (context.status !== 'READY' || !submissions(context).length) {
      content += `<div class="workflow-empty"><strong>${context.status === 'NO_PENDING' ? '검토 대기 제출본이 없습니다' : '요청 가능한 업무를 확인하지 못했습니다'}</strong><p>${esc(context.message || (context.status === 'NO_PENDING' ? '요청은 검토 대기 제출본에서 가능합니다.' : '조직과 기준월을 확인한 뒤 새로고침해 주세요.'))}</p></div>${selectedSubmission ? submissionMetadata(context, selectedSubmission) + itemChoices(selectedSubmission, selectedDraft, true, true) : ''}`;
    } else if (preview) content += requestPreview(context, preview, result, busy);
    else content += requestForm(context, selectedDraft, busy);
    if (selectedSubmission?.tracking?.detailMessage) content += `<p class="workflow-notice">${esc(selectedSubmission.tracking.detailMessage)}</p>`;
    content += workflowTrackingMarkup(selectedSubmission ? { ...context, submissions: [selectedSubmission], requests: (Array.isArray(context.requests) ? context.requests : []).filter(row => row.id === selectedSubmission.requestId) } : context, previousContext);
  }
  return `<section class="workflow-panel" data-workflow-state="${esc(status)}" aria-label="소명 및 재제출 업무 요청" aria-busy="${Boolean(busy || status === 'loading')}">${heading}<div class="workflow-content">${content}</div></section>`;
}
