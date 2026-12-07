import test from 'node:test';
import assert from 'node:assert/strict';
import { initialWorkflowDraft, workflowMarkup, workflowPreviewPayload, workflowTrackingMarkup } from './workflow-view.js';

/**
 * 요청 가능 여부·기간·권한을 독립적으로 변경할 수 있는 합성 맥락을 만든다.
 * Args: 없음. Returns: 확정 손익 기준과 별도의 검토 대기 제출본.
 * Raises: 없음. Side Effects: 메모리에만 객체를 만들며 실제 업무를 조회·변경하지 않는다.
 */
function contextFixture() {
  return {
    basis: { id: '33', year: 2026, month: 3, label: '3월 확정본' },
    organization: { id: '9007199254740993123', name: '서비스 사업부' },
    role: 'PLANNER', status: 'READY', message: '',
    submissions: [
      { id: '9007199254740993124', label: '3월 실적 · 2차 제출', status: 'PENDING', requestId: '11', requestTitle: '3월 실적 수합', period: '2026-03', canRequestExplanation: true, canRequestResubmission: true, reviewItems: [
        { id: '9007199254740993125', label: '용역비', month: 3, scenario: 'ACTUAL', tab: 'NEEDS_REVIEW', planWon: '9007199254740993123.12', actualWon: '9007199254740993124.12', gapWon: '1', canRequestExplanation: true },
        { id: '92', label: '매출', month: 3, scenario: 'ACTUAL', tab: 'SELECTED', planWon: '100000000', actualWon: '80000000', gapWon: '-20000000', canRequestExplanation: true },
        { id: '93', label: '광고비', month: 3, scenario: 'ACTUAL', tab: 'IN_PROGRESS', planWon: null, actualWon: null, gapWon: null, canRequestExplanation: false }
      ] },
      { id: '60', label: '3월 실적 · 1차 제출', status: 'APPROVED', period: '2026-03', canRequestExplanation: false, canRequestResubmission: false, reviewItems: [{ id: '61', label: '수락 항목', month: 3, scenario: 'ACTUAL', tab: 'APPROVED', gapWon: '0', canRequestExplanation: false }] }
    ]
  };
}

/**
 * 현재 합성 맥락에서 유효한 소명 요청 입력을 만든다.
 * Args: context(합성 응답). Returns: 항목·메시지·기한을 채운 새 입력 상태.
 * Raises: 없음. Side Effects: 없음. 원본 응답을 변경하지 않는다.
 */
function draftFixture(context = contextFixture()) {
  return { ...initialWorkflowDraft(context), reviewItemIds: ['9007199254740993125', '92'], message: '용역비와 매출의 차이 사유를 확인해 주세요.', dueDate: '2026-12-18' };
}

/**
 * 서버에서 준비한 미리보기의 합성 응답을 만든다.
 * Args: context(합성 응답). Returns: 현재 기준·조직·제출본에 귀속된 미리보기.
 * Raises: 없음. Side Effects: 메모리에만 객체를 만든다.
 */
function previewFixture(context = contextFixture()) {
  return { previewId: 'prepared-123', status: 'PREPARED', action: 'REQUEST_EXPLANATION', basis: { ...context.basis }, organization: { ...context.organization }, submission: { id: context.submissions[0].id, label: context.submissions[0].label, period: '2026-03' }, items: [{ id: '92', label: '매출' }], message: '매출 차이의 근거를 확인해 주세요.', dueAt: '2026-12-18T23:59:59+09:00', expiresAt: '2026-12-04T10:30:00Z' };
}

/**
 * 같은 기준의 응답과 입력을 렌더러 인자로 묶는다.
 * Args: overrides(교체할 렌더러 인자). Returns: 렌더러 입력 객체.
 * Raises: 없음. Side Effects: 없음.
 */
function viewFixture(overrides = {}) {
  const context = contextFixture();
  return { basis: context.basis, context, status: 'ready', organizationId: context.organization.id, organizations: [context.organization], draft: draftFixture(context), ...overrides };
}

test('초기 입력은 최신 요청 가능 제출본만 고르고 항목·기한·내용을 임의로 채우지 않는다', () => {
  const context = contextFixture(), original = JSON.stringify(context);
  assert.deepEqual(initialWorkflowDraft(context), { action: 'REQUEST_EXPLANATION', submissionId: '9007199254740993124', reviewItemIds: [], message: '', dueDate: '', comment: '' });
  assert.equal(initialWorkflowDraft(context, 'REQUEST_RESUBMISSION').action, 'REQUEST_RESUBMISSION');
  assert.equal(initialWorkflowDraft(context, 'APPROVE').action, 'REQUEST_EXPLANATION');
  assert.equal(initialWorkflowDraft(null).submissionId, '');
  assert.equal(JSON.stringify(context), original);
});

test('소명 미리보기 payload는 큰 ID·기준월 맥락과 한국 시간 기한을 보존한다', () => {
  const context = contextFixture(), draft = draftFixture(context), original = JSON.stringify({ context, draft });
  const result = workflowPreviewPayload(context, draft);
  assert.deepEqual(result, { payload: { year: 2026, masterId: '33', organizationId: '9007199254740993123', action: 'REQUEST_EXPLANATION', submissionId: '9007199254740993124', reviewItemIds: ['9007199254740993125', '92'], message: draft.message, dueAt: '2026-12-18T23:59:59+09:00' }, error: '' });
  assert.equal(JSON.stringify({ context, draft }), original);
  assert.notEqual(result.payload.reviewItemIds, draft.reviewItemIds);
  assert.equal(Object.hasOwn(result.payload, 'stateToken'), false);
});

test('소명 요청은 선택 항목·공백이 아닌 메시지·실제 달력 기한을 모두 요구한다', () => {
  const context = contextFixture(), draft = draftFixture(context);
  for (const change of [{ reviewItemIds: [] }, { message: '' }, { message: '  \n ' }, { message: '가'.repeat(5001) }, { dueDate: '' }, { dueDate: '2026-02-29' }, { dueDate: '2026-13-01' }, { dueDate: '2026-12-18T23:59:59Z' }]) {
    const result = workflowPreviewPayload(context, { ...draft, ...change });
    assert.equal(result.payload, null); assert.ok(result.error);
  }
  assert.ok(workflowPreviewPayload(context, { ...draft, dueDate: '2028-02-29' }).payload);
});

test('다른 제출본·진행 중 항목·중복·숫자 ID·허용 개수 초과를 요청하지 않는다', () => {
  const context = contextFixture(), draft = draftFixture(context);
  for (const reviewItemIds of [['61'], ['93'], ['92', '92'], [92], ['0'], Array.from({ length: 501 }, (_, index) => String(index + 1))]) {
    assert.equal(workflowPreviewPayload(context, { ...draft, reviewItemIds }).payload, null);
  }
  context.submissions[0].reviewItems[2].canRequestExplanation = true;
  assert.equal(workflowPreviewPayload(context, { ...draft, reviewItemIds: ['93'] }).payload, null);
});

test('재제출은 사유 필수·항목 선택 사항이며 현재 제출본 항목만 포함한다', () => {
  const context = contextFixture();
  const draft = { ...initialWorkflowDraft(context, 'REQUEST_RESUBMISSION'), comment: '  매출 근거를 보완하여 재제출해 주세요.  ' };
  const result = workflowPreviewPayload(context, draft);
  assert.deepEqual(result.payload.reviewItemIds, []);
  assert.equal(result.payload.comment, '매출 근거를 보완하여 재제출해 주세요.');
  assert.equal(Object.hasOwn(result.payload, 'message'), false);
  assert.equal(Object.hasOwn(result.payload, 'dueAt'), false);
  assert.ok(workflowPreviewPayload(context, { ...draft, reviewItemIds: ['93'] }).payload);
  for (const comment of ['', '  ', '가'.repeat(4001)]) assert.equal(workflowPreviewPayload(context, { ...draft, comment }).payload, null);
  assert.equal(workflowPreviewPayload(context, { ...draft, reviewItemIds: ['61'] }).payload, null);
});

test('EXECUTIVE·미지원·조회 전·수락된 제출본·서버 권한 없음은 요청 준비를 막는다', () => {
  for (const modify of [
    context => { context.role = 'EXECUTIVE'; },
    context => { context.role = 'ORGANIZATION'; },
    context => { context.status = 'READ_ONLY'; },
    context => { context.status = 'UNAVAILABLE'; },
    context => { context.status = 'NO_PENDING'; },
    context => { context.status = 'UNKNOWN'; },
    context => { context.submissions[0].status = 'APPROVED'; },
    context => { context.submissions[0].canRequestExplanation = false; },
    context => { context.basis.month = 13; },
    context => { context.organization.id = 7; }
  ]) {
    const context = contextFixture(), draft = draftFixture(context); modify(context);
    assert.equal(workflowPreviewPayload(context, draft).payload, null);
  }
});

test('중복 제출본·중복 검토 항목 응답을 유효한 선택으로 취급하지 않는다', () => {
  const context = contextFixture(), draft = draftFixture(context);
  context.submissions.push({ ...context.submissions[0] });
  assert.equal(workflowPreviewPayload(context, draft).payload, null);
  const other = contextFixture(); other.submissions[0].reviewItems.push({ ...other.submissions[0].reviewItems[0] });
  assert.equal(workflowPreviewPayload(other, draft).payload, null);
});

test('기본 패널은 조직 선택만 보여 주고 요청 폼을 먼저 열지 않는다', () => {
  const html = workflowMarkup({ basis: contextFixture().basis, organizations: [contextFixture().organization] });
  assert.match(html, /어느 조직에 요청할까요/);
  assert.match(html, /data-workflow-organization/);
  assert.match(html, /2026년 3월/);
  assert.doesNotMatch(html, /id="workflowForm"|data-workflow-execute|처리 완료/);
});

test('입력 패널은 같은 제출본·항목·정확한 차이와 전송 전 확인만 보여 준다', () => {
  const html = workflowMarkup(viewFixture());
  assert.match(html, /id="workflowForm"/);
  assert.match(html, /data-workflow-submission/);
  assert.match(html, /name="reviewItemIds" data-workflow-item="9007199254740993125"/);
  assert.match(html, /data-workflow-item="93"[^>]*disabled/);
  assert.match(html, /\+1원/);
  assert.match(html, /-20,000,000원/);
  assert.match(html, /차이 미확인/);
  assert.match(html, /확정 손익과 별도로 제출본을 검토합니다/);
  assert.match(html, /data-workflow-preview/);
  assert.doesNotMatch(html, /data-workflow-execute|처리 완료|NaN|Infinity/);
});

test('재제출 입력은 사유를 받으며 소명 기한을 재사용하지 않는다', () => {
  const state = viewFixture(); state.draft = { ...initialWorkflowDraft(state.context, 'REQUEST_RESUBMISSION'), comment: '근거 보완' };
  const html = workflowMarkup(state);
  assert.match(html, /data-workflow-field="comment"[^>]*required/);
  assert.match(html, /0개 선택 · 선택 사항/);
  assert.doesNotMatch(html, /data-workflow-field="dueDate"|data-workflow-field="message"/);
  assert.match(html, /data-workflow-item="93"[^>]*>/);
  assert.doesNotMatch(html, /data-workflow-item="93"[^>]*disabled/);
});

test('기준 마스터·연도·월·조직이 바뀌면 이전 요청 내용과 전송 버튼을 숨긴다', () => {
  for (const override of [{ basis: { id: '34', year: 2026, month: 3 } }, { basis: { id: '33', year: 2027, month: 3 } }, { basis: { id: '33', year: 2026, month: 4 } }, { organizationId: '8' }]) {
    const html = workflowMarkup(viewFixture({ ...override, preview: previewFixture() }));
    assert.doesNotMatch(html, /id="workflowForm"|data-workflow-execute|매출 차이의 근거/);
    assert.match(html, /업무 상태를 확인해 주세요/);
  }
});

test('읽기 전용 계정은 상태만 표시하며 요청 입력·미리보기·전송을 제공하지 않는다', () => {
  const state = viewFixture(); state.context.role = 'EXECUTIVE'; state.preview = previewFixture(state.context);
  const html = workflowMarkup(state);
  assert.match(html, /요청 전송은 경영기획 담당자에게 허용됩니다/);
  assert.match(html, /3월 실적 · 2차 제출/);
  assert.doesNotMatch(html, /id="workflowForm"|data-workflow-action|data-workflow-preview|data-workflow-execute/);
});

test('대기 제출본 없음·오류·로딩을 성공이나 가짜 빈 금액으로 표시하지 않는다', () => {
  const state = viewFixture(); state.context.status = 'NO_PENDING'; state.context.message = '선택한 조직의 3월 제출본이 없습니다.';
  state.context.submissions = [];
  const empty = workflowMarkup(state);
  assert.match(empty, /검토 대기 제출본이 없습니다/); assert.match(empty, /3월 제출본이 없습니다/);
  assert.doesNotMatch(empty, /id="workflowForm"|data-workflow-execute|처리 완료/);
  const error = workflowMarkup(viewFixture({ context: null, status: 'error', error: '연결을 확인해 주세요.' }));
  assert.match(error, /role="alert"/); assert.match(error, /연결을 확인해 주세요/);
  const loading = workflowMarkup(viewFixture({ status: 'loading', busy: true }));
  assert.match(loading, /aria-busy="true"/); assert.match(loading, /제출본과 검토 항목을 확인하고 있습니다/);
  assert.doesNotMatch(loading, /id="workflowForm"|data-workflow-execute/);
});

test('NO_PENDING은 수락된 제출본의 이름·기간·상태를 표시하며 요청 컨트롤을 만들지 않는다', () => {
  const state = viewFixture(); state.context.status = 'NO_PENDING';
  state.context.submissions = [state.context.submissions[1]];
  const html = workflowMarkup(state);
  assert.match(html, /검토 대기 제출본이 없습니다/);
  assert.match(html, /요청은 검토 대기 제출본에서 가능합니다/);
  assert.match(html, /제출본 현황/);
  assert.match(html, /data-workflow-submission-record="60"/);
  assert.match(html, /3월 실적 · 1차 제출/);
  assert.match(html, /2026-03/);
  assert.match(html, /class="workflow-status is-accepted">수락 완료/);
  assert.doesNotMatch(html, /id="workflowForm"|data-workflow-execute|data-workflow-preview|처리 완료/);
});

test('제출본 현황은 미확인 기간·반려 상태·출처 문자열을 보존하고 다른 기준에는 노출하지 않는다', () => {
  const state = viewFixture(); state.context.status = 'NO_PENDING';
  state.context.submissions = [{ id: '70', label: '<script>제출본</script>', status: 'REJECTED', period: '', requestTitle: '<b>재제출 수합</b>' }];
  const html = workflowMarkup(state);
  assert.match(html, /기간 미확인/); assert.match(html, /재제출 요청됨/);
  assert.match(html, /&lt;script&gt;제출본/); assert.match(html, /&lt;b&gt;재제출 수합/);
  assert.doesNotMatch(html, /<script>|<b>재제출/);
  state.basis = { ...state.basis, id: '99' };
  assert.doesNotMatch(workflowMarkup(state), /data-workflow-submission-record|재제출 수합/);
});

test('최종 미리보기는 서버의 수신 조직·제출본·항목·내용·한국 시간과 명시적 전송을 보여 준다', () => {
  const html = workflowMarkup(viewFixture({ preview: previewFixture() }));
  for (const text of ['수신 조직', '서비스 사업부', '대상 제출본', '3월 실적 · 2차 제출', '대상 항목', '<li>매출</li>', '매출 차이의 근거를 확인해 주세요.', '2026년 12월 18일', '23:59', '전송 전 확인', '소명 요청 보내기']) assert.ok(html.includes(text), text);
  assert.match(html, /data-workflow-execute="prepared-123"/);
  assert.match(html, /data-workflow-edit/);
  assert.doesNotMatch(html, /id="workflowForm"|처리 완료/);
});

test('다른 기준·조직·제출본·항목 또는 불완전한 미리보기는 전송을 허용하지 않는다', () => {
  for (const mutate of [
    preview => { preview.basis.id = '34'; }, preview => { preview.organization.id = '8'; },
    preview => { preview.submission.id = '70'; }, preview => { preview.items = [{ id: '61', label: '수락 항목' }]; },
    preview => { preview.items.push({ ...preview.items[0] }); }, preview => { preview.items = []; },
    preview => { preview.message = ''; }, preview => { preview.dueAt = ''; }
  ]) {
    const preview = previewFixture(); mutate(preview);
    const html = workflowMarkup(viewFixture({ preview }));
    assert.match(html, /요청 대상이 현재 기준과 일치하지 않습니다/);
    assert.doesNotMatch(html, /data-workflow-execute/);
  }
});

test('결과 미확인·처리 중은 재전송 대신 같은 preview 처리 상태 확인을 제공한다', () => {
  for (const status of ['UNKNOWN', 'EXECUTING']) {
    const html = workflowMarkup(viewFixture({ preview: previewFixture(), result: { previewId: 'prepared-123', status } }));
    assert.match(html, /data-workflow-check="prepared-123"/);
    assert.doesNotMatch(html, /data-workflow-execute|data-workflow-edit|처리 완료/);
    assert.match(html, /결과 확인/);
  }
});

test('일치하는 실제 COMPLETED 응답만 성공 표시하고 전송 버튼을 제거한다', () => {
  const result = { previewId: 'prepared-123', status: 'COMPLETED', action: 'REQUEST_EXPLANATION', message: '소명 요청이 처리되었습니다.' };
  const html = workflowMarkup(viewFixture({ preview: previewFixture(), result }));
  assert.match(html, /소명 요청이 처리되었습니다/); assert.match(html, /처리 완료/);
  assert.match(html, /최신 상태 보기/); assert.doesNotMatch(html, /data-workflow-execute|data-workflow-edit/);
  const mismatch = workflowMarkup(viewFixture({ preview: previewFixture(), result: { ...result, previewId: 'other-preview' } }));
  assert.doesNotMatch(mismatch, /처리 완료|data-workflow-execute/);
  assert.match(mismatch, /다시 확인 필요/);
});

test('상태 조회로 받은 COMPLETED 미리보기도 서버의 완료 메시지를 보존한다', () => {
  const preview = previewFixture(); preview.status = 'COMPLETED'; preview.result = { status: 'COMPLETED', previewId: preview.previewId, message: '서버 처리 완료 확인' };
  const html = workflowMarkup(viewFixture({ preview }));
  assert.match(html, /서버 처리 완료 확인/); assert.doesNotMatch(html, /data-workflow-execute/);
});

test('만료된 미리보기는 새로 조회하도록 안내하며 확정 손익 변경을 주장하지 않는다', () => {
  const preview = previewFixture(); preview.status = 'INVALIDATED';
  const html = workflowMarkup(viewFixture({ preview }));
  assert.match(html, /요청 검토가 만료되었거나 대상 상태가 변경되었습니다/);
  assert.doesNotMatch(html, /data-workflow-execute|처리 완료/);
});

test('업무 처리 중에는 모든 편집과 최종 실행을 잠근다', () => {
  const html = workflowMarkup(viewFixture({ busy: true }));
  for (const tag of html.match(/<(?:button|input|select|textarea)\b[^>]*>/g)) assert.ok(tag.includes('disabled'), tag);
  const preview = workflowMarkup(viewFixture({ preview: previewFixture(), busy: true }));
  assert.match(preview, /data-workflow-execute="prepared-123" disabled/);
  assert.match(preview, /aria-busy="true"/);
});

test('조직명·항목명·입력·오류·서버 요청 내용의 HTML을 이스케이프한다', () => {
  const state = viewFixture(), attack = '</textarea><img src=x onerror="alert(1)">';
  state.context.organization.name = attack; state.context.submissions[0].reviewItems[0].label = attack;
  state.draft.message = attack; state.error = attack;
  const html = workflowMarkup(state);
  assert.doesNotMatch(html, /<img|onerror="alert/); assert.match(html, /&lt;img/);
  state.preview = previewFixture(state.context); state.preview.message = attack; state.preview.items[0].label = attack;
  assert.doesNotMatch(workflowMarkup(state), /<img|onerror="alert/);
});

test('조직 목록은 중복을 제거하며 큰 문자열 ID를 선택 값에 그대로 유지한다', () => {
  const state = viewFixture(); state.organizations = [{ organization: state.context.organization }, { ...state.context.organization }, { id: '9', name: '다른 조직' }];
  const html = workflowMarkup(state);
  assert.equal((html.match(/<option value="9007199254740993123"/g) || []).length, 1);
  assert.match(html, /<option value="9007199254740993123" selected>/);
  assert.match(html, /<option value="9">다른 조직/);
});

/**
 * 실제 서버 DTO 모양의 요청·회신·검토 이력을 합성 맥락에 연결한다.
 * Args: 없음. Returns: 원 서버 상태와 확정본 연결 미확인을 분리한 추적 맥락.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function trackingFixture() {
  const context = contextFixture(), submission = context.submissions[0];
  context.checkedAt = '2026-12-04T01:00:00Z';
  submission.tracking = {
    scope: { masterId: context.basis.id, year: 2026, month: 3, organizationId: context.organization.id, submissionId: submission.id, requestId: submission.requestId },
    stages: [{ key: 'REQUEST', status: 'DONE', at: '2026-03-02T01:00:00Z' }, { key: 'REPLY', status: 'DONE', at: '2026-03-04T01:00:00Z' }, { key: 'REVIEW', status: 'WAITING', at: null }, { key: 'REFLECTION', status: 'UNVERIFIED', at: null }],
    events: [{ event: 'REQUESTED', at: '2026-03-02T01:00:00Z', label: '3월 실적 요청' }, { event: 'SUBMITTED', at: '2026-03-04T01:00:00Z', label: submission.label }],
    items: [{ reviewItemId: '93', label: '광고비', tab: 'RE_REVIEW', status: 'REPLY_RECEIVED', rounds: [{ id: '99', round: 2, verdict: 'PENDING', requestedAt: '2026-03-05T01:00:00Z', dueAt: '2026-03-08T01:00:00Z', answeredAt: '2026-03-06T01:00:00Z', requestNote: '변동 사유 확인', answer: '캠페인 집행', reviewNote: null }] }],
    detailStatus: 'AVAILABLE', reflection: { status: 'UNVERIFIED' }, approvedItemCount: 0, replyMessage: '실적을 제출합니다.'
  };
  return context;
}

/**
 * 진행 단계와 실소명 회차를 읽기 전용으로 보여 주는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 누락·발송 버튼. Side Effects: 메모리 렌더만.
 */
test('처리 이력은 요청·회신·검토·반영 범위와 실제 소명 회신을 분리한다', function actualTracking() {
  const context = trackingFixture(), html = workflowTrackingMarkup(context);
  assert.match(html, /후속 조치 흐름/);
  assert.match(html, /data-stage="REPLY" data-state="DONE"/);
  assert.match(html, /data-stage="REVIEW" data-state="WAITING"/);
  assert.match(html, /data-stage="REFLECTION" data-state="UNVERIFIED"/);
  assert.match(html, /data-item-status="REPLY_RECEIVED"/);
  assert.match(html, /캠페인 집행|실적을 제출합니다/);
  assert.doesNotMatch(html, /data-workflow-execute|data-workflow-preview|workflowForm/);
  assert.match(workflowMarkup(viewFixture({ context })), /후속 조치 흐름/);
});

/**
 * 수락되거나 잘못된 완료 표기가 있어도 연결 증거 없는 손익 반영을 완료로 표현하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 거짓 반영. Side Effects: 메모리만 변경.
 */
test('수락 완료와 손익 반영 확인은 별도 상태이며 다른 범위 이력을 숨긴다', function reflectionBoundary() {
  const context = trackingFixture(), row = context.submissions[0];
  row.status = 'APPROVED'; row.tracking.stages[2].status = 'DONE'; row.tracking.stages[3].status = 'DONE';
  assert.match(workflowTrackingMarkup(context), /손익 반영 미확인/);
  assert.match(workflowTrackingMarkup(context), /data-stage="REFLECTION" data-state="UNVERIFIED"/);
  row.tracking.scope.masterId = '34';
  assert.equal(workflowTrackingMarkup(context), '');
});

/**
 * 같은 확정본·조직의 이전 관찰에 대해서만 변화를 알리는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 다른 기준 연결. Side Effects: 메모리만.
 */
test('동일 기준의 이전 확인에서 회신 도착과 수락으로 바뀐 상태만 비교한다', function trackingDelta() {
  const before = trackingFixture(), after = structuredClone(before);
  before.submissions[0].tracking.items[0].status = 'WAITING_REPLY';
  const html = workflowTrackingMarkup(after, before);
  assert.match(html, /이전 확인 이후/);
  assert.match(html, /회신 대기 → 회신 도착/);
  before.basis.id = '32';
  assert.doesNotMatch(workflowTrackingMarkup(after, before), /이전 확인 이후/);
});

/**
 * 제출본 미도착과 악성 원문을 안전한 미완료 이력으로 표시한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError HTML 실행·가짜 회신. Side Effects: 없음.
 */
test('미제출 요청을 확인 상태로 보존하고 이력 원문의 HTML은 실행하지 않는다', function pendingAndEscaped() {
  const context = trackingFixture();
  context.submissions[0].tracking.items[0].rounds[0].answer = '<script>bad()</script>';
  assert.match(workflowTrackingMarkup(context), /&lt;script&gt;/);
  assert.doesNotMatch(workflowTrackingMarkup(context), /<script>/);
  context.submissions = []; context.requests = [{ id: '11', title: '실적 요청', dueAt: '2026-03-08T00:00:00Z' }];
  const html = workflowTrackingMarkup(context);
  assert.match(html, /제출본 미도착/);
  assert.doesNotMatch(html, /data-stage="REPLY" data-state="DONE"/);
});

/**
 * 실제 확장 DTO의 허용 업무·담당자·기간·판단 가능한 최신 소명을 구성한다.
 * Args: 없음. Returns: 각 항목의 허용 업무가 다른 합성 맥락.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 실제 업무를 조회하지 않는다.
 */
function reviewWorkflowContext() {
  const context = trackingFixture(), submission = context.submissions[0];
  context.requestId = '11'; context.requestType = 'MONTHLY_ACTUAL'; context.period = '2026.03';
  context.organization.managers = [{ name: '다른 요청 담당자', email: 'other@example.test' }];
  submission.period = '2026.03'; submission.submittedAt = '2026-03-04T01:00:00Z'; submission.dueAt = '2026-03-05T14:59:59Z';
  submission.managers = [{ id: '51', name: '실제 담당자', email: 'owner@example.test' }];
  submission.allowedActions = ['SELECT_REVIEW_ITEMS', 'APPROVE_REVIEW_ITEMS', 'EXCLUDE_REVIEW_ITEMS', 'REQUEST_EXPLANATION', 'ACCEPT_EXPLANATION', 'REQUEST_EXPLANATION_AGAIN', 'APPROVE_SUBMISSION', 'REQUEST_RESUBMISSION', 'REJECT_SUBMISSION'];
  submission.actionUnavailableReasons = {};
  for (const item of submission.reviewItems.slice(0, 2)) item.allowedActions = ['SELECT_REVIEW_ITEMS', 'APPROVE_REVIEW_ITEMS', 'EXCLUDE_REVIEW_ITEMS', 'REQUEST_EXPLANATION'];
  const reply = submission.reviewItems[2];
  reply.tab = 'RE_REVIEW'; reply.allowedActions = ['ACCEPT_EXPLANATION', 'REQUEST_EXPLANATION_AGAIN'];
  reply.actionUnavailableReasons = { REQUEST_EXPLANATION: '회신이 도착했습니다. 수락 또는 보완 요청을 선택해 주세요.' };
  reply.latestExplanationId = '99'; reply.latestExplanationRound = 2;
  reply.latestExplanation = { id: '99', round: 2, verdict: 'PENDING', answer: '캠페인 집행 근거입니다.\n다음 달 정산 예정입니다.', requestNote: '집행 내역 확인', answeredAt: '2026-03-06T01:00:00Z' };
  return context;
}

/**
 * 확장 업무의 미리보기를 원문·효과와 동일 요청에 귀속시킨다.
 * Args: context(합성 맥락), action(업무 종류). Returns: 명시적 실행 전 서버 응답 모양의 객체.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function reviewPreviewFixture(context, action) {
  const preview = previewFixture(context);
  preview.action = action; preview.requestId = context.requestId; preview.requestType = context.requestType;
  preview.submission.period = context.submissions[0].period; delete preview.message; delete preview.dueAt;
  preview.effect = '현재 회차의 소명을 수락합니다. 제출본 승인은 별도입니다.';
  preview.items = [{ id: '93', label: '광고비' }]; preview.comment = '';
  preview.explanation = structuredClone(context.submissions[0].reviewItems[2].latestExplanation);
  return preview;
}

/**
 * 제출본 선택·담당·기한과 원 금액 표가 작성과 이력보다 먼저 표시되는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 누락·금액 변경·표시 순서 불일치.
 * Side Effects: 합성 객체와 메모리 HTML만 사용한다.
 */
test('제출본 목록에서 담당·기한을 읽고 정확한 계획·실적·차이 표로 검토한다', function workflowReviewTable() {
  const context = reviewWorkflowContext(), original = JSON.stringify(context);
  const html = workflowMarkup(viewFixture({ context, draft: draftFixture(context) }));
  assert.match(html, /<table class="workflow-table workflow-review-table">/);
  for (const label of ['계획액', '실적액', '차이', '실제 담당자', 'owner@example.test', '제출 기한', '수신일']) assert.ok(html.includes(label), label);
  assert.match(html, /9,007,199,254,740,993,123\.12원/); assert.match(html, /9,007,199,254,740,993,124\.12원/);
  assert.match(html, /\+1원/); assert.match(html, /차이 미확인/);
  assert.match(html, /data-workflow-select-submission="9007199254740993124" aria-pressed="true"/);
  assert.ok(html.indexOf('제출본 현황') < html.indexOf('id="workflowForm"'));
  assert.ok(html.indexOf('id="workflowForm"') < html.indexOf('후속 조치 흐름'));
  assert.doesNotMatch(html, /다른 요청 담당자/);
  assert.equal(JSON.stringify(context), original);
});

/**
 * 새 업무는 행·제출본 권한이 함께 필요하며 권한 결측을 허용으로 바꾸지 않는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 권한 확대·사유 누락.
 * Side Effects: 메모리 합성 응답만 변경한다.
 */
test('새 업무는 서버 허용 목록을 따르며 불가 사유와 동일 효과 별칭을 구분한다', function workflowAllowedActions() {
  const context = reviewWorkflowContext(), draft = { ...draftFixture(context), action: 'APPROVE_REVIEW_ITEMS', reviewItemIds: ['92'] };
  assert.ok(workflowPreviewPayload(context, draft).payload);
  const html = workflowMarkup(viewFixture({ context, draft }));
  assert.match(html, /data-workflow-action="APPROVE_REVIEW_ITEMS"/);
  assert.doesNotMatch(html, /data-workflow-action="EXCLUDE_REVIEW_ITEMS"|data-workflow-action="REJECT_SUBMISSION"/);
  assert.match(html, /소명 없이 승인/);
  assert.equal(workflowPreviewPayload(context, { ...draft, reviewItemIds: ['93'] }).payload, null);
  context.submissions[0].allowedActions = [];
  context.submissions[0].actionUnavailableReasons.APPROVE_REVIEW_ITEMS = '조회 실패 <확인 필요>';
  assert.equal(workflowPreviewPayload(context, draft).error, '조회 실패 <확인 필요>');
  assert.match(workflowMarkup(viewFixture({ context, draft })), /조회 실패 &lt;확인 필요&gt;/);
  assert.equal(workflowPreviewPayload(contextFixture(), draft).payload, null);
});

/**
 * 항목 선정·직접 승인과 제출본 승인의 입력 범위·선택 제한을 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 다른 업무 입력 전송·선택 범위 오류.
 * Side Effects: 메모리 객체만 사용하며 실행 API를 호출하지 않는다.
 */
test('항목 업무는 선택 행만 전달하고 제출본 승인은 항목 없이 메모만 전달한다', function workflowReviewPayloads() {
  const context = reviewWorkflowContext();
  for (const action of ['SELECT_REVIEW_ITEMS', 'APPROVE_REVIEW_ITEMS', 'EXCLUDE_REVIEW_ITEMS']) {
    const result = workflowPreviewPayload(context, { ...draftFixture(context), action, reviewItemIds: ['92'] });
    assert.deepEqual(result.payload.reviewItemIds, ['92']); assert.equal(result.payload.requestId, '11');
    assert.equal(result.payload.action, action); assert.equal(Object.hasOwn(result.payload, 'message'), false); assert.equal(Object.hasOwn(result.payload, 'dueAt'), false);
    assert.equal(workflowPreviewPayload(context, { ...draftFixture(context), action, reviewItemIds: [] }).payload, null);
  }
  const approved = { ...initialWorkflowDraft(context, 'APPROVE_SUBMISSION'), comment: '검토 완료' };
  assert.equal(workflowPreviewPayload(context, approved).payload.comment, '검토 완료');
  assert.equal(workflowPreviewPayload(context, { ...approved, reviewItemIds: ['92'] }).payload, null);
  assert.equal(workflowPreviewPayload(context, { ...approved, comment: '가'.repeat(4001) }).payload, null);
  assert.equal(workflowPreviewPayload(context, { ...draftFixture(context), action: 'REQUEST_RESUBMISSION', comment: '재제출', reviewItemIds: Array.from({ length: 501 }, (_, index) => String(index + 1)) }).error, '선택 항목을 다시 확인해 주세요.');
});

/**
 * 회신 판단은 한 항목에만 적용하고 보완 요청 사유·선택 기한을 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 복수 판단·필수 사유·날짜 오류 허용.
 * Side Effects: 메모리 검증만 수행한다.
 */
test('소명 수락·보완 요청은 최신 회신 한 건과 해당 입력만 사용한다', function workflowExplanationDecisions() {
  const context = reviewWorkflowContext(), accepted = { ...initialWorkflowDraft(context, 'ACCEPT_EXPLANATION'), reviewItemIds: ['93'] };
  const result = workflowPreviewPayload(context, accepted);
  assert.ok(result.payload); assert.equal(Object.hasOwn(result.payload, 'comment'), false); assert.equal(Object.hasOwn(result.payload, 'explanationId'), false);
  assert.equal(workflowPreviewPayload(context, { ...accepted, reviewItemIds: ['92', '93'] }).payload, null);
  const again = { ...accepted, action: 'REQUEST_EXPLANATION_AGAIN', comment: '근거 보완 요청' };
  assert.ok(workflowPreviewPayload(context, again).payload); assert.equal(Object.hasOwn(workflowPreviewPayload(context, again).payload, 'dueAt'), false);
  assert.equal(workflowPreviewPayload(context, { ...again, dueDate: '2027-01-03' }).payload.dueAt, '2027-01-03T23:59:59+09:00');
  for (const change of [{ comment: '' }, { dueDate: '2027-02-29' }]) assert.equal(workflowPreviewPayload(context, { ...again, ...change }).payload, null);
  const html = workflowMarkup(viewFixture({ context, draft: accepted }));
  assert.match(html, /검토할 소명 원문/); assert.match(html, /캠페인 집행 근거입니다\.\n다음 달 정산 예정입니다/);
  assert.match(html, /검토 메모 \(선택\)/); assert.doesNotMatch(html, /data-workflow-field="dueDate"/);
});

/**
 * 최종 판단 화면의 원문·회차·요청 기간과 효과가 같은 근거에 속하는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 다른 원문·기간 실행 허용.
 * Side Effects: 메모리 렌더링만 수행한다.
 */
test('소명 판단 미리보기는 원문과 실행 효과를 표시하고 충돌하면 실행을 막는다', function workflowDecisionPreview() {
  const context = reviewWorkflowContext(), preview = reviewPreviewFixture(context, 'ACCEPT_EXPLANATION');
  const html = workflowMarkup(viewFixture({ context, preview }));
  assert.match(html, /현재 회차의 소명을 수락합니다/); assert.match(html, /캠페인 집행 근거입니다/);
  assert.match(html, /소명 수락 실행/); assert.match(html, /data-workflow-execute=/);
  for (const change of [{ requestId: '12' }, { requestType: 'ANNUAL_PLAN' }, { effect: '' }, { explanation: { ...preview.explanation, id: '100' } }, { explanation: { ...preview.explanation, answer: '다른 원문' } }, { explanation: { ...preview.explanation, round: 3 } }, { submission: { ...preview.submission, period: '2026.04' } }]) {
    const invalid = workflowMarkup(viewFixture({ context, preview: { ...preview, ...change } }));
    assert.doesNotMatch(invalid, /data-workflow-execute=/); assert.match(invalid, /현재 기준과 일치하지 않습니다/);
  }
  context.submissions[0].allowedActions = [];
  assert.match(workflowMarkup(viewFixture({ context, preview })), /data-workflow-execute="prepared-123" disabled/);
});

/**
 * 제출본 승인의 실제 반영 범위와 미검토 상태를 최종 확인에서 숨기지 않는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 효과·범위 누락 또는 소명 승인과 혼동.
 * Side Effects: 메모리 렌더링만 수행한다.
 */
test('제출본 승인 전 서버의 반영 범위와 승인 항목·부분 조회 상태를 보여 준다', function workflowSubmissionApprovalPreview() {
  const context = reviewWorkflowContext(), preview = reviewPreviewFixture(context, 'APPROVE_SUBMISSION');
  preview.items = []; delete preview.explanation;
  preview.effect = '미검토 항목이 남아 있어도 제출본은 승인되며, 새 확정본이 생성될 수 있습니다.';
  preview.approvedItemCount = 2; preview.reviewCoverage = 'PARTIAL';
  const html = workflowMarkup(viewFixture({ context, preview }));
  assert.match(html, /미검토 항목이 남아 있어도/); assert.match(html, /새 확정본이 생성될 수 있습니다/);
  assert.match(html, /승인 항목 기록 2건 · 항목 조회 범위 일부 조회/); assert.match(html, /제출본 승인 실행/);
  assert.doesNotMatch(html, /확정 손익은 그대로 유지됩니다|검토할 소명 원문/);
});

/**
 * 확정 손익 기준과 별도로 선택한 이전월·연간 제출 요청의 이력 범위를 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 다른 요청 이력 연결·연간 미지원 누락.
 * Side Effects: 메모리 응답만 변경한다.
 */
test('이전월·연간 요청의 이력은 요청 기간에 연결하고 손익 확정월과 구분한다', function workflowRequestPeriodTracking() {
  const context = reviewWorkflowContext(), row = context.submissions[0];
  context.requests = [{ id: '11', title: '3월 실적 요청' }];
  context.basis.month = 10;
  assert.match(workflowTrackingMarkup(context), /data-workflow-tracking=/);
  context.period = '2026.04'; assert.doesNotMatch(workflowTrackingMarkup(context), /data-workflow-tracking=|제출본 미도착/);
  context.requestType = 'ANNUAL_PLAN'; context.period = '2026'; row.period = '2026'; row.reviewItems = [];
  row.tracking.scope.month = null; row.tracking.detailStatus = 'NOT_SUPPORTED'; row.tracking.detailMessage = '연간 계획의 항목별 검토는 기존 플랫폼에서 확인해 주세요. 제출본 승인·재제출 요청을 지원합니다.';
  row.allowedActions = ['APPROVE_SUBMISSION', 'REQUEST_RESUBMISSION'];
  const html = workflowMarkup(viewFixture({ basis: context.basis, context, draft: initialWorkflowDraft(context, 'APPROVE_SUBMISSION') }));
  assert.match(html, /data-workflow-tracking=/); assert.match(html, /연간 계획의 항목별 검토는 기존 플랫폼에서/);
  assert.match(html, /<td>항목별 조회 미지원<\/td>/);
  assert.match(html, /2026년 10월/); assert.match(html, /<td>2026<\/td>/);
  assert.match(html, /data-workflow-action="APPROVE_SUBMISSION"[^>]*>/);
  assert.equal(workflowPreviewPayload(context, initialWorkflowDraft(context, 'APPROVE_SUBMISSION')).payload.requestId, '11');
});
