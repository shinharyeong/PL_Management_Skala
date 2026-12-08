import { escapeHtml as esc } from './presentation.js';

const TYPES = Object.freeze({ MONTHLY_ACTUAL: '월간 실적', ANNUAL_PLAN: '연간 계획' });
const STATUSES = Object.freeze({ OPEN: '진행 중', CLOSED: '종료', DRAFT: '작성 중', PENDING: '검토 대기', APPROVED: '승인', REJECTED: '재제출 요청', EXCLUDED: '제외', NOT_REQUESTED: '미요청', NOT_SUBMITTED: '미제출', WAITING: '제출 대기', OVERDUE: '기한 초과', SUBMITTED: '제출됨', IN_PROGRESS: '진행 중', COMPLETED: '완료', SUCCEEDED: '완료', FAILED: '실패', UNKNOWN: '결과 확인 필요', EXECUTING: '처리 중', PREPARED: '발송 전', INVALIDATED: '재확인 필요' });

/**
 * 양의 정수 식별자를 문자열 상태에서 확인한다.
 * Args: value(서버 또는 선택 식별자). Returns: 유효 여부.
 * Raises: 없음. Side Effects: 없음. 숫자 변환으로 큰 ID를 반올림하지 않는다.
 */
function validId(value) { return typeof value === 'string' && /^[1-9]\d*$/.test(value); }

/**
 * 요청 발송에 필요한 확정 기준의 최소 범위를 확인한다.
 * Args: basis(확정본). Returns: ID·연도·월 계약 충족 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function validBasis(basis) {
  return validId(basis?.id) && Number.isInteger(basis.year) && basis.year >= 1900 && basis.year <= 9999
    && Number.isInteger(basis.month) && basis.month >= 1 && basis.month <= 12;
}

/**
 * 실제 달력에 존재하는 입력 날짜를 검증한다.
 * Args: value(YYYY-MM-DD). Returns: 날짜 유효 여부.
 * Raises: 없음. Side Effects: 없음. 미래 기한·권한은 서버가 다시 검증한다.
 */
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 서버 시각을 한국 시간으로 표시하고 결측을 임의 기한으로 채우지 않는다.
 * Args: value(시간대가 포함된 ISO 문자열). Returns: 한국 날짜·시각 또는 미확인.
 * Raises: 없음. Side Effects: 없음.
 */
function requestTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return '미확인';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date) : '미확인';
}

/**
 * 월간·연간 요청 기간을 관제 기준과 독립적으로 표시한다.
 * Args: value(type·year·month를 가진 요청). Returns: 요청 기간 또는 기간 미확인.
 * Raises: 없음. Side Effects: 없음.
 */
function requestPeriod(value) {
  if (!Number.isInteger(value?.year) || value.year < 1900 || value.year > 9999) return '기간 미확인';
  if (value.type === 'ANNUAL_PLAN') return `${value.year}년 연간`;
  return value.type === 'MONTHLY_ACTUAL' && Number.isInteger(value.month) && value.month >= 1 && value.month <= 12 ? `${value.year}년 ${value.month}월` : '기간 미확인';
}

/**
 * 원천 상태를 알려진 업무 명칭으로 표시한다.
 * Args: status(서버 상태 문자열). Returns: 안전한 표시 전 문자열.
 * Raises: 없음. Side Effects: 없음. 알 수 없는 상태를 완료로 추정하지 않는다.
 */
function statusText(status) { return typeof status === 'string' && Object.hasOwn(STATUSES, status) ? STATUSES[status] : '미확인'; }

/**
 * 원천 제출·대상 개수를 합계나 달성률 계산 없이 표시한다.
 * Args: value(원천 정수). Returns: 숫자 문자열 또는 —.
 * Raises: 없음. Side Effects: 없음.
 */
function countText(value) { return Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('ko-KR') : '—'; }

/**
 * 조직 담당자 이름을 원천 순서로 표시한다.
 * Args: managers(이름 문자열 또는 name 필드의 목록). Returns: 담당자 문자열 또는 담당자 미확인.
 * Raises: 없음. Side Effects: 없음. 담당자를 임의 배정하지 않는다.
 */
function managerText(managers) {
  const names = Array.isArray(managers) ? managers.map(item => typeof item === 'string' ? item : item?.name).filter(name => typeof name === 'string' && name.trim()) : [];
  return names.length ? names.join(', ') : '담당자 미확인';
}

/**
 * 관제 기준의 연도·월을 사용하되 발송 대상·기한은 비워 둔다.
 * Args: basis(현재 확정 기준). Returns: 편집 가능한 월간 실적 요청 초안.
 * Raises: 없음. Side Effects: 없음. 오늘 날짜나 전체 조직을 자동 선택하지 않는다.
 */
export function initialRequestDraft(basis) {
  return { type: 'MONTHLY_ACTUAL', month: validBasis(basis) ? basis.month : '', organizationIds: [], dueDate: '', message: '' };
}

/**
 * 같은 기간의 기존 요청과 현재 상세를 대조해 추가 가능한 조직을 구한다.
 * Args: overview(최신 요청·조직 목록), draft(종류·월 초안).
 * Returns: {error, organizations, existing}이며 확인 불가 범위는 비워 반환한다.
 * Raises: 없음. Side Effects: 없음. operation·requestId는 서버가 최종 결정한다.
 */
function requestScope(overview, draft) {
  const fail = error => ({ error, organizations: [], existing: null });
  if (overview?.status !== 'READY' || !validBasis(overview.basis) || !Array.isArray(overview.requests) || !Array.isArray(overview.organizations)) return fail('요청 목록을 다시 조회해 주세요.');
  if (!Object.hasOwn(TYPES, draft?.type)) return fail('요청 종류를 선택해 주세요.');
  const month = draft.type === 'ANNUAL_PLAN' ? null : /^(?:[1-9]|1[0-2])$/.test(String(draft.month ?? '')) ? Number(draft.month) : null;
  if (draft.type === 'MONTHLY_ACTUAL' && month === null) return fail('요청할 월을 선택해 주세요.');
  if (overview.organizations.some(item => !validId(item?.id) || typeof item.name !== 'string') || new Set(overview.organizations.map(item => item.id)).size !== overview.organizations.length) return fail('요청 대상 조직을 확인하지 못했습니다. 다시 조회해 주세요.');
  const existing = overview.requests.filter(item => item?.type === draft.type && item.year === overview.basis.year && (draft.type === 'ANNUAL_PLAN' || item.month === month));
  if (existing.length > 1) return fail('같은 기간의 요청이 여러 건입니다. 요청 목록을 확인해 주세요.');
  if (!existing.length) return { error: '', organizations: overview.organizations, existing: null };
  if (draft.type === 'ANNUAL_PLAN') return fail('같은 연도의 연간 계획 요청이 이미 있습니다. 기존 요청을 확인해 주세요.');
  if (existing[0].status !== 'OPEN') return fail('같은 월의 요청이 종료되어 대상을 추가할 수 없습니다.');
  const selected = overview.selected;
  if (!validId(existing[0].id) || selected?.request?.id !== existing[0].id || selected.request.type !== draft.type || selected.request.year !== overview.basis.year || selected.request.month !== month || !Array.isArray(selected.targets)) return fail('같은 월의 기존 요청 상세를 먼저 조회해 주세요.');
  if (selected.targets.some(item => !validId(item?.organization?.id) || typeof item.selected !== 'boolean') || new Set(selected.targets.map(item => item.organization.id)).size !== selected.targets.length) return fail('기존 요청의 대상 연결을 확인하지 못했습니다. 다시 조회해 주세요.');
  const targets = new Map(selected.targets.map(item => [item.organization.id, item]));
  return { error: '', organizations: overview.organizations.filter(item => targets.get(item.id)?.selected === false
    && !['EXCLUDED', 'REJECTED'].includes(targets.get(item.id).displayStatus)), existing: existing[0] };
}

/**
 * 편집 초안을 발송 전 미리보기 API의 명시적 입력으로 검증한다.
 * Args: overview(현재 기준의 최신 조회), draft(사용자가 입력한 조건).
 * Returns: {payload,error}; 실패하면 payload는 null이며 원본 초안을 수정하지 않는다.
 * Raises: 없음. Side Effects: 없음. 요청 생성·대상 추가·권한·Gap 기준은 서버가 재검증한다.
 */
export function requestPreviewPayload(overview, draft) {
  const fail = error => ({ payload: null, error });
  if (overview?.role !== 'PLANNER') return fail('제출 요청은 경영기획 담당자가 작성할 수 있습니다.');
  const scope = requestScope(overview, draft);
  if (scope.error) return fail(scope.error);
  const ids = draft.organizationIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500) return fail('요청할 조직을 1개 이상 500개 이하로 선택해 주세요.');
  if (ids.some(id => !validId(id)) || new Set(ids).size !== ids.length) return fail('선택한 조직을 다시 확인해 주세요.');
  if (ids.some(id => !scope.organizations.some(item => item.id === id))) return fail('이미 요청되었거나 현재 선택할 수 없는 조직이 포함되어 있습니다.');
  if (!validDate(draft.dueDate)) return fail('유효한 제출 기한을 입력해 주세요.');
  if (typeof draft.message !== 'string' || draft.message.length > 5000) return fail('요청 내용은 5,000자 이내로 입력해 주세요.');
  return { payload: { year: overview.basis.year, masterId: overview.basis.id, type: draft.type,
    month: draft.type === 'ANNUAL_PLAN' ? null : Number(draft.month), organizationIds: [...ids], dueAt: `${draft.dueDate}T23:59:59+09:00`, message: draft.message.trim() }, error: '' };
}

/**
 * 월간·연간 요청 목록을 원천 순서와 개수로 표시한다.
 * Args: overview(요청 목록), selectedId(선택 요청 ID), locked(조회 중 또는 비활성).
 * Returns: 요청 목록 HTML. Raises: 없음. Side Effects: 없음.
 */
function requestList(overview, selectedId, locked) {
  return Object.entries(TYPES).map(([type, label]) => {
    const rows = overview.requests.filter(item => item?.type === type);
    return `<section class="rc-list-section"><h3>${label}</h3>${rows.length ? `<div class="rc-table-scroll" role="region" tabindex="0" aria-label="${label} 요청 목록"><table class="rc-table"><thead><tr><th scope="col">요청</th><th scope="col">상태</th><th scope="col">제출 / 대상</th><th scope="col">제출 기한</th></tr></thead><tbody>${rows.map(row => `<tr${row.id === selectedId ? ' class="is-selected"' : ''}><th scope="row"><button type="button" data-request-open="${esc(row.id)}" aria-pressed="${row.id === selectedId}"${locked || !validId(row.id) ? ' disabled' : ''}><strong>${esc(row.title || `${requestPeriod(row)} ${label}`)}</strong><span>${esc(requestPeriod(row))}</span></button></th><td>${esc(statusText(row.status))}</td><td class="rc-number">${countText(row.submittedCount)} / ${countText(row.targetCount)}</td><td>${esc(requestTime(row.dueAt))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="rc-empty">등록된 요청이 없습니다.</p>'}</section>`;
  }).join('');
}

/**
 * 선택 요청의 조직별 제출 상태와 검토 진입을 표시한다.
 * Args: overview(선택 상세 포함), selectedId(현재 선택 ID), locked(잠금).
 * Returns: 상세 HTML 또는 선택 안내. Raises: 없음. Side Effects: 없음. 다른 기간의 상세를 대체하지 않는다.
 */
function requestDetail(overview, selectedId, locked) {
  if (!selectedId) return '<p class="rc-selection-note">요청을 선택하면 조직별 제출 현황을 확인할 수 있습니다.</p>';
  const selected = overview.selected;
  if (selected?.request?.id !== selectedId || !Array.isArray(selected.targets)) return '<p class="rc-selection-note" role="status">선택한 요청의 상세를 확인하지 못했습니다.</p>';
  const request = selected.request, period = requestPeriod(request), basis = overview.basis;
  return `<section class="rc-detail" aria-label="선택 요청 조직 현황"><header><div><span>조직별 제출 현황</span><h3>${esc(request.title || `${period} ${TYPES[request.type] || '제출 요청'}`)}</h3><p>요청 기간 ${esc(period)} · ${esc(statusText(request.status))} · 기한 ${esc(requestTime(request.dueAt))}</p></div><button type="button" data-request-open="${esc(selectedId)}"${locked ? ' disabled' : ''}>다시 확인</button></header>${request.year !== basis.year || request.type !== 'MONTHLY_ACTUAL' || request.month !== basis.month ? `<p class="rc-period-note">관제 기준 ${basis.year}년 ${basis.month}월과 요청 기간 ${esc(period)}은 별도입니다.</p>` : ''}<div class="rc-table-scroll" role="region" tabindex="0" aria-label="요청 조직 제출 상태"><table class="rc-table"><thead><tr><th scope="col">조직</th><th scope="col">담당자</th><th scope="col">요청 상태</th><th scope="col">최근 제출</th><th scope="col">기한</th><th scope="col">검토</th></tr></thead><tbody>${selected.targets.map(target => `<tr><th scope="row">${esc(target.organization?.name || '조직 미확인')}</th><td>${esc(managerText(target.organization?.managers))}</td><td>${esc(target.displayStatus ? statusText(target.displayStatus) : target.workflowStatus ? statusText(target.workflowStatus) : target.selected ? '요청됨' : '미요청')}</td><td>${target.latestSubmission ? `<span>${esc(statusText(target.latestSubmission.displayStatus || target.latestSubmission.status))}</span><small>${esc(requestTime(target.latestSubmission.submittedAt))}</small>` : '제출 없음'}</td><td>${target.selected ? esc(requestTime(target.dueAt || request.dueAt)) : '—'}</td><td><button type="button" data-request-review="${esc(target.organization?.id)}"${locked || !target.selected || !validId(target.organization?.id) || !target.latestSubmission ? ' disabled' : ''}>검토 열기</button></td></tr>`).join('') || '<tr><td colspan="6">조회된 조직이 없습니다.</td></tr>'}</tbody></table></div></section>`;
}

/**
 * 기존 요청에서 선택할 수 없는 조직의 이유를 실제 대상 상태로 표시한다.
 * Args: overview(현재 상세), scope(검증된 기간 범위), organizationId(조직 ID).
 * Returns: 대상 제외·이미 요청 문구 또는 빈 문자열. Raises: 없음.
 * Side Effects: 없음. 상세에 없는 활성 조직을 새 요청 대상으로 추정하지 않는다.
 */
function organizationSelectionNote(overview, scope, organizationId) {
  if (scope.error || !scope.existing) return '';
  const target = overview.selected.targets.find(item => item.organization.id === organizationId);
  return !target || ['EXCLUDED', 'REJECTED'].includes(target.displayStatus) ? ' · 요청 대상 제외' : target.selected ? ' · 이미 요청됨' : '';
}

/**
 * 발송 전 필요한 종류·월·조직·기한을 한 편집 영역으로 구성한다.
 * Args: overview(현재 목록), draft(입력 원값), locked(잠금).
 * Returns: 초안 HTML. Raises: 없음. Side Effects: 없음. 기존 대상은 선택할 수 없게 표시한다.
 */
function requestComposer(overview, draft, locked) {
  const scope = requestScope(overview, draft), allowed = new Set(scope.organizations.map(item => item.id));
  const ids = Array.isArray(draft.organizationIds) ? draft.organizationIds : [], lock = locked ? ' disabled' : '';
  return `<section class="rc-composer" aria-label="제출 요청 작성"><header><div><span>${scope.existing ? '기존 요청에 대상 추가' : '새 요청'}</span><h3>제출 요청 작성</h3></div><button type="button" data-request-cancel${lock}>작성 취소</button></header><div class="rc-fields"><label><span>요청 종류</span><select data-request-field="type"${lock}>${Object.entries(TYPES).map(([type, label]) => `<option value="${type}"${draft.type === type ? ' selected' : ''}>${label}</option>`).join('')}</select></label>${draft.type === 'MONTHLY_ACTUAL' ? `<label><span>요청 월 · ${overview.basis.year}년</span><select data-request-field="month"${lock}><option value=""${!draft.month ? ' selected' : ''}>월 선택</option>${Array.from({ length: 12 }, (_, index) => `<option value="${index + 1}"${String(draft.month) === String(index + 1) ? ' selected' : ''}>${index + 1}월</option>`).join('')}</select></label>` : `<div class="rc-fixed-field"><span>요청 기간</span><strong>${overview.basis.year}년 연간</strong></div>`}<label><span>제출 기한</span><input type="date" data-request-field="dueDate" value="${esc(draft.dueDate)}"${lock}><small>한국 시간 23:59까지</small></label></div>${scope.error ? `<p class="rc-notice" role="status">${esc(scope.error)}</p>` : scope.existing ? '<p class="rc-notice">기존 월간 요청에 아직 요청하지 않은 조직만 추가합니다.</p>' : ''}<fieldset class="rc-organizations"><legend>요청 대상</legend>${overview.organizations.map(org => `<label><input type="checkbox" data-request-organization="${esc(org.id)}"${ids.includes(org.id) ? ' checked' : ''}${locked || !allowed.has(org.id) ? ' disabled' : ''}><span><strong>${esc(org.name)}</strong><small>${esc(managerText(org.managers))}${organizationSelectionNote(overview, scope, org.id)}</small></span></label>`).join('') || '<p class="rc-empty">요청 가능한 조직이 없습니다.</p>'}</fieldset><label class="rc-message"><span>요청 내용 <small>선택</small></span><textarea data-request-field="message" maxlength="5000" rows="4"${lock}>${esc(draft.message)}</textarea></label>${draft.type === 'MONTHLY_ACTUAL' ? `<p class="rc-footnote">Gap 기준: ${scope.existing ? '기존 요청 기준' : '발송 시 플랫폼의 현재 Gap 기준 적용'}</p>` : ''}<footer><span>발송 전 대상·기간·기한을 다시 확인합니다.</span><button type="button" class="rc-primary" data-request-preview${locked || Boolean(scope.error) ? ' disabled' : ''}>요청 미리보기</button></footer></section>`;
}

/**
 * 서버가 확인한 발송 계획만 표시하고 명시 실행 버튼을 제공한다.
 * Args: preview(서버 미리보기), overview(현재 조회), locked(잠금), phase(실행 상태), blocked(오류 후 재확인 필요).
 * Returns: 발송 확인 HTML. Raises: 없음. Side Effects: 없음. 조회나 렌더 과정에서 실행하지 않는다.
 */
function requestPreview(preview, overview, locked, phase, blocked) {
  const valid = typeof preview.previewId === 'string' && preview.previewId.length > 0 && ['CREATE_REQUEST', 'ADD_TARGETS'].includes(preview.operation)
    && Object.hasOwn(TYPES, preview.type) && preview.year === overview.basis.year && requestPeriod(preview) !== '기간 미확인'
    && validBasis(preview.basis) && preview.basis.id === overview.basis.id && preview.basis.year === overview.basis.year && preview.basis.month === overview.basis.month
    && Array.isArray(preview.organizations) && preview.organizations.length > 0 && preview.organizations.every(item => validId(item?.id) && typeof item.name === 'string')
    && new Set(preview.organizations.map(item => item.id)).size === preview.organizations.length && requestTime(preview.dueAt) !== '미확인';
  const waiting = ['UNKNOWN', 'EXECUTING'].includes(phase), finished = phase === 'COMPLETED';
  const action = waiting ? `<button type="button" data-request-check="${esc(preview.previewId)}"${locked ? ' disabled' : ''}>처리 상태 확인</button>`
    : finished ? '' : `<button type="button" class="rc-primary" data-request-execute="${esc(preview.previewId)}"${locked || !valid || blocked || phase !== 'PREPARED' ? ' disabled' : ''}>${preview.operation === 'ADD_TARGETS' ? '대상 추가 요청 발송' : '요청 발송'}</button>`;
  return `<section class="rc-preview" aria-label="제출 요청 발송 확인"><header><div><span>${waiting || finished ? esc(statusText(phase)) : '발송 전 확인'}</span><h3>${preview.operation === 'ADD_TARGETS' ? '요청 대상 추가' : '제출 요청'}</h3></div><button type="button" data-request-edit${locked || waiting || finished ? ' disabled' : ''}>수정</button></header>${!valid ? '<p class="rc-error" role="alert">미리보기 범위를 확인하지 못했습니다. 다시 조회해 주세요.</p>' : ''}<dl><div><dt>요청 종류</dt><dd>${esc(TYPES[preview.type] || '미확인')}</dd></div><div><dt>요청 기간</dt><dd>${esc(requestPeriod(preview))}</dd></div><div><dt>제출 기한</dt><dd>${esc(requestTime(preview.dueAt))}</dd></div></dl><h4>발송 대상</h4><ul>${(Array.isArray(preview.organizations) ? preview.organizations : []).map(org => `<li><strong>${esc(org.name)}</strong><span>${esc(managerText(org.managers))}</span></li>`).join('')}</ul><h4>요청 내용</h4><p class="rc-preview-message">${esc(preview.message || '별도 요청 내용 없음')}</p>${preview.type === 'MONTHLY_ACTUAL' ? `<p class="rc-footnote">Gap 기준: ${esc(preview.gapCriteriaSource || '미확인')}</p>` : ''}<footer><span>${waiting ? '재발송하지 않고 처리 상태를 먼저 확인합니다.' : finished ? '발송한 요청의 조직별 제출 현황을 확인하세요.' : '확인한 조직에 제출 요청을 발송합니다.'}</span>${action}</footer></section>`;
}

/**
 * 확인된 결과의 요청 ID와 미리보기 실행 ID를 구분해 읽기 경로를 제공한다.
 * Args: result(서버 처리 상태), preview(기존 미리보기), busy(진행 중 여부).
 * Returns: 처리 결과 HTML 또는 빈 문자열. Raises: 없음.
 * Side Effects: 없음. 불확실 상태에 재발송 동작을 붙이지 않는다.
 */
function requestResult(result, preview, busy) {
  if (!result) return '';
  const id = result.requestId, previewId = result.previewId || preview?.previewId;
  const action = result.status === 'COMPLETED' && validId(id) ? `<button type="button" data-request-open="${esc(id)}"${busy ? ' disabled' : ''}>요청 현황 확인</button>`
    : !preview && ['UNKNOWN', 'EXECUTING'].includes(result.status) && typeof previewId === 'string' && previewId ? `<button type="button" data-request-check="${esc(previewId)}"${busy ? ' disabled' : ''}>처리 상태 확인</button>` : '';
  return `<section class="rc-result" role="status"><strong>처리 결과 · ${esc(statusText(result.status))}</strong>${result.message ? `<p>${esc(result.message)}</p>` : ''}${action}</section>`;
}

/**
 * 요청 목록→조직 상태→작성·미리보기를 같은 업무 화면에 표시한다.
 * Args: state(overview·status·error·busy·selectedRequestId·draft·preview·result).
 * Returns: 제출 요청 업무 화면 HTML. Raises: 없음.
 * Side Effects: 없음. 오류 시 입력 원값을 보존한다. READ_ONLY는 권한 안내만 표시하며 이전 초안·결과·업무 동작을 노출하지 않는다.
 */
export function requestCenterMarkup({ overview = null, status = 'idle', error = '', busy = false, selectedRequestId = '', draft = null, preview = null, result = null } = {}) {
  if (overview?.status === 'READ_ONLY') {
    const message = typeof overview.message === 'string' && overview.message.trim() ? overview.message : '제출 요청은 경영기획팀 전용입니다. 경영진은 확정 손익과 수락 소명을 조회할 수 있습니다.';
    return `<section class="request-center" aria-label="제출 요청 관리"><header class="rc-toolbar"><div><h2>제출 요청</h2></div></header><p class="rc-notice" role="status">${esc(message)}</p></section>`;
  }
  const ready = overview?.status === 'READY' && validBasis(overview.basis) && Array.isArray(overview.requests) && Array.isArray(overview.organizations);
  const loading = status === 'loading' || status === 'LOADING', locked = busy || loading || !ready || Boolean(error);
  const planner = overview?.role === 'PLANNER', selectedId = selectedRequestId || overview?.selected?.request?.id || '';
  const phase = result?.status || preview?.status;
  return `<section class="request-center" aria-label="제출 요청 관리"><header class="rc-toolbar"><div><h2>제출 요청</h2><p>${ready ? `관제 기준 ${overview.basis.year}년 ${overview.basis.month}월 · ${planner ? '경영기획' : '조회'}` : '요청 목록과 조직별 제출 상태'}</p></div><div><button type="button" data-request-refresh${busy || loading ? ' disabled' : ''}>새로고침</button>${planner ? `<button type="button" class="rc-primary" data-request-new${locked || draft || preview ? ' disabled' : ''}>요청 작성</button>` : ''}</div></header>${loading ? '<p class="rc-notice" role="status">요청 현황을 조회하고 있습니다.</p>' : ''}${error ? `<p class="rc-error" role="alert">${esc(error)}</p>` : ''}${requestResult(result, preview, busy || loading)}${ready ? `${preview ? requestPreview(preview, overview, busy || loading || !planner, phase, Boolean(error)) : draft ? requestComposer(overview, draft, busy || loading || !planner) : ''}<div class="rc-request-lists">${requestList(overview, selectedId, locked || Boolean(draft || preview))}</div>${requestDetail(overview, selectedId, locked || Boolean(draft || preview))}` : !loading ? '<p class="rc-empty">조회된 요청이 없습니다. 새로고침해 주세요.</p>' : ''}</section>`;
}
