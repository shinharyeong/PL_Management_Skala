import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRequestDraft, requestPreviewPayload, requestCenterMarkup } from './request-center-view.js';

/**
 * 서로 다른 요청 기간과 세 조직의 최신 조회를 합성한다.
 * Args: 없음. Returns: 독립적인 목록·선택 상세 객체.
 * Raises: 없음. Side Effects: 없음. API·실제 발송·파일을 사용하지 않는다.
 */
function overviewFixture() {
  const organizations = [
    { id: '1', name: '경영지원', managers: [{ name: '김담당' }] },
    { id: '2', name: '네트워크', managers: [{ name: '이담당' }, { name: '박담당' }] },
    { id: '3', name: '신사업', managers: [] },
  ];
  const monthly = { id: '11', type: 'MONTHLY_ACTUAL', year: 2026, month: 10, title: '10월 실적 제출', status: 'OPEN', submittedCount: 1, targetCount: 2, dueAt: '2026-11-20T23:59:59+09:00' };
  return { status: 'READY', role: 'PLANNER', basis: { id: '35', year: 2026, month: 10 }, organizations,
    requests: [monthly, { id: '12', type: 'ANNUAL_PLAN', year: 2026, month: null, status: 'CLOSED', title: '2026년 연간 계획', submittedCount: 3, targetCount: 3, dueAt: '2026-01-20T14:59:59Z' }],
    selected: { request: { ...monthly }, targets: organizations.map((organization, index) => ({ organization, selected: index === 0,
      displayStatus: index === 0 ? 'SUBMITTED' : 'NOT_REQUESTED', dueAt: index === 0 ? monthly.dueAt : null,
      latestSubmission: index === 0 ? { id: '91', status: 'PENDING', submittedAt: '2026-11-18T03:01:00Z' } : null })) } };
}

/**
 * 사용자 입력이 완성된 신규 월간 요청 초안을 만든다.
 * Args: 없음. Returns: 아직 없는 11월·조직 2의 입력 객체.
 * Raises: 없음. Side Effects: 없음.
 */
function draftFixture() { return { type: 'MONTHLY_ACTUAL', month: '11', organizationIds: ['2'], dueDate: '2026-12-20', message: '실적과 증감 사유를 제출해 주세요.' }; }

/**
 * 현재 관제 기준에 귀속된 발송 전 서버 미리보기를 만든다.
 * Args: 없음. Returns: PREPARED 미리보기 객체.
 * Raises: 없음. Side Effects: 없음.
 */
function previewFixture() {
  return { previewId: 'preview-uuid', status: 'PREPARED', operation: 'CREATE_REQUEST', basis: { id: '35', year: 2026, month: 10 },
    type: 'MONTHLY_ACTUAL', year: 2026, month: 11, period: '2026년 11월', organizations: [{ id: '2', name: '네트워크', managers: [{ name: '이담당' }] }],
    dueAt: '2026-12-20T23:59:59+09:00', message: '제출 원문\n두 번째 줄', gapCriteriaSource: '발송 시 플랫폼의 현재 Gap 기준 적용' };
}

test('초기 요청은 기준월만 제안하고 조직·기한·메시지는 선택하지 않는다', () => {
  const basis = overviewFixture().basis, before = structuredClone(basis);
  assert.deepEqual(initialRequestDraft(basis), { type: 'MONTHLY_ACTUAL', month: 10, organizationIds: [], dueDate: '', message: '' });
  assert.equal(initialRequestDraft(null).month, '');
  assert.deepEqual(basis, before);
});

test('신규 월간 요청은 관제와 다른 요청월·원천 조직·한국시간 기한을 명시해 미리보기 입력으로 만든다', () => {
  const overview = overviewFixture(), draft = draftFixture(), before = structuredClone({ overview, draft });
  assert.deepEqual(requestPreviewPayload(overview, draft), { payload: { year: 2026, masterId: '35', type: 'MONTHLY_ACTUAL', month: 11,
    organizationIds: ['2'], dueAt: '2026-12-20T23:59:59+09:00', message: draft.message }, error: '' });
  assert.deepEqual({ overview, draft }, before);
  assert.doesNotMatch(JSON.stringify(requestPreviewPayload(overview, draft).payload), /requestId|operation|gapCriteria/);
});

test('동일 월 OPEN 요청은 같은 상세의 미선택 조직만 추가 대상으로 허용한다', () => {
  const overview = overviewFixture(), draft = { ...draftFixture(), month: 10 };
  assert.equal(requestPreviewPayload(overview, draft).error, '');
  draft.organizationIds = ['1'];
  assert.match(requestPreviewPayload(overview, draft).error, /이미 요청/);
  draft.organizationIds = ['3'];
  overview.selected.targets[2].displayStatus = 'EXCLUDED';
  assert.equal(requestPreviewPayload(overview, draft).payload, null);
  overview.selected.targets[2].displayStatus = 'REJECTED';
  assert.equal(requestPreviewPayload(overview, draft).payload, null);
});

test('기존 요청의 상세·조직 상태가 누락·충돌·중복이면 대상을 추정하지 않는다', () => {
  for (const mutate of [
    value => { value.selected = null; },
    value => { value.selected.request.id = '99'; },
    value => { value.selected.request.month = 9; },
    value => { value.selected.targets[1].selected = null; },
    value => { value.selected.targets.push(structuredClone(value.selected.targets[1])); },
    value => { value.requests.push(structuredClone(value.requests[0])); },
    value => { value.requests[0].status = 'CLOSED'; },
  ]) {
    const overview = overviewFixture(); mutate(overview);
    assert.equal(requestPreviewPayload(overview, { ...draftFixture(), month: 10 }).payload, null);
  }
});

test('기존 상세에 없는 활성 조직은 제외하고 확인된 미선택 조직은 계속 추가할 수 있다', () => {
  const overview = overviewFixture(); overview.selected.targets.pop();
  const draft = { ...draftFixture(), month: 10 };
  assert.equal(requestPreviewPayload(overview, draft).error, '');
  assert.equal(requestPreviewPayload(overview, { ...draft, organizationIds: ['3'] }).payload, null);
  const html = requestCenterMarkup({ overview, draft });
  assert.match(html, /data-request-organization="2" checked>/);
  assert.match(html, /data-request-organization="3" disabled/);
  assert.match(html, /요청 대상 제외/);
});

test('연간 계획은 기존 요청이 없을 때만 허용하고 월을 null로 보낸다', () => {
  const overview = overviewFixture(), draft = { ...draftFixture(), type: 'ANNUAL_PLAN', month: '11' };
  assert.match(requestPreviewPayload(overview, draft).error, /이미 있습니다/);
  overview.requests = [overview.requests[0]];
  assert.equal(requestPreviewPayload(overview, draft).payload.month, null);
  assert.equal(requestPreviewPayload(overview, draft).payload.year, 2026);
});

test('기획자 권한·목록 계약·기간·조직 중복·날짜·메시지를 미리보기 전에 검증한다', () => {
  const scenarios = [
    props => { props.overview.role = 'EXECUTIVE'; },
    props => { props.overview.status = 'PARTIAL'; },
    props => { props.overview.basis.id = '0'; },
    props => { props.draft.type = 'UNKNOWN'; },
    props => { props.draft.month = '1.5'; },
    props => { props.draft.month = 13; },
    props => { props.draft.organizationIds = []; },
    props => { props.draft.organizationIds = ['2', '2']; },
    props => { props.draft.organizationIds = ['2', '99']; },
    props => { props.overview.organizations.push(structuredClone(props.overview.organizations[0])); },
    props => { props.draft.dueDate = '2026-02-29'; },
    props => { props.draft.dueDate = '2026-12-20T00:00:00Z'; },
    props => { props.draft.message = '가'.repeat(5001); },
  ];
  for (const mutate of scenarios) {
    const props = { overview: overviewFixture(), draft: draftFixture() }; mutate(props);
    const result = requestPreviewPayload(props.overview, props.draft);
    assert.equal(result.payload, null); assert.ok(result.error);
  }
  assert.equal(requestPreviewPayload(overviewFixture(), { ...draftFixture(), dueDate: '2028-02-29', message: '' }).error, '');
});

test('목록은 월간·연간 요청과 원천 제출 개수, 한국시간 기한을 표시한다', () => {
  const overview = overviewFixture(), before = structuredClone(overview), html = requestCenterMarkup({ overview, status: 'ready', selectedRequestId: '11' });
  assert.match(html, /관제 기준 2026년 10월/);
  assert.match(html, /<h3>월간 실적<\/h3>/); assert.match(html, /<h3>연간 계획<\/h3>/);
  assert.match(html, /data-request-open="11" aria-pressed="true"/);
  assert.match(html, /data-request-open="12" aria-pressed="false"/);
  assert.match(html, /1 \/ 2/); assert.match(html, /2026\. 01\. 20\. 23:59/);
  assert.match(html, /김담당/); assert.match(html, /이담당, 박담당/); assert.match(html, /담당자 미확인/);
  assert.match(html, /data-request-review="1">검토 열기/);
  assert.match(html, /data-request-review="2" disabled/);
  assert.deepEqual(overview, before);
});

test('다른 요청 기간을 관제월과 구분하고 잘못된 선택 상세를 대신 보여 주지 않는다', () => {
  const overview = overviewFixture();
  overview.selected.request.month = 9;
  const html = requestCenterMarkup({ overview, selectedRequestId: '11' });
  assert.match(html, /관제 기준 2026년 10월과 요청 기간 2026년 9월은 별도입니다/);
  const wrong = requestCenterMarkup({ overview, selectedRequestId: '12' });
  assert.match(wrong, /선택한 요청의 상세를 확인하지 못했습니다/);
  assert.doesNotMatch(wrong, /data-request-review/);
});

test('제출 대기·기한 초과는 업무 언어로 표시하고 알 수 없는 상태 코드는 노출하지 않는다', () => {
  const overview = overviewFixture();
  overview.selected.targets[0].displayStatus = 'WAITING';
  overview.selected.targets[1].displayStatus = 'OVERDUE';
  overview.selected.targets[2].displayStatus = 'PRIVATE_NEW_STATUS';
  const html = requestCenterMarkup({ overview, selectedRequestId: '11' });
  assert.match(html, /제출 대기/); assert.match(html, /기한 초과/); assert.match(html, /미확인/);
  assert.doesNotMatch(html, /PRIVATE_NEW_STATUS|>WAITING<|>OVERDUE</);
});

test('작성 화면은 기간·대상·기한 입력을 제공하고 오류가 나도 초안과 목록을 유지한다', () => {
  const draft = draftFixture(), html = requestCenterMarkup({ overview: overviewFixture(), draft, error: '기한을 다시 확인해 주세요.' });
  for (const field of ['type', 'month', 'dueDate', 'message']) assert.match(html, new RegExp(`data-request-field="${field}"`));
  assert.match(html, /data-request-organization="2" checked/);
  assert.match(html, /data-request-cancel/); assert.match(html, /data-request-preview/);
  assert.match(html, /value="2026-12-20"/); assert.match(html, /실적과 증감 사유를 제출해 주세요/);
  assert.match(html, /기한을 다시 확인/); assert.match(html, /10월 실적 제출/);
  assert.match(html, /Gap 기준: 발송 시 플랫폼의 현재 Gap 기준 적용/);
  const annualOverview = overviewFixture(); annualOverview.requests.pop();
  const annual = requestCenterMarkup({ overview: annualOverview, draft: { ...draft, type: 'ANNUAL_PLAN' } });
  assert.doesNotMatch(annual, /data-request-field="month"|Gap 기준:/);
  assert.match(annual, /2026년 연간/);
});

test('기존 월간 요청의 추가 화면에서 이미 요청·제외된 조직은 선택할 수 없다', () => {
  const overview = overviewFixture(); overview.selected.targets[2].displayStatus = 'EXCLUDED';
  const html = requestCenterMarkup({ overview, draft: { ...draftFixture(), month: 10 } });
  assert.match(html, /기존 요청에 대상 추가/); assert.match(html, /Gap 기준: 기존 요청 기준/);
  assert.match(html, /data-request-organization="1" disabled/);
  assert.match(html, /data-request-organization="2" checked>/);
  assert.match(html, /data-request-organization="3" disabled/);
});

test('기획자만 준비된 서버 미리보기의 발송 버튼을 사용할 수 있다', () => {
  const overview = overviewFixture(), preview = previewFixture();
  const html = requestCenterMarkup({ overview, preview });
  assert.match(html, /data-request-execute="preview-uuid">요청 발송/);
  assert.match(html, /2026년 11월/); assert.match(html, /제출 원문\n두 번째 줄/);
  assert.match(html, /발송 시 플랫폼의 현재 Gap 기준 적용/);
  assert.doesNotMatch(html, /data-request-field/);
  overview.role = 'EXECUTIVE';
  const readOnly = requestCenterMarkup({ overview, preview });
  assert.doesNotMatch(readOnly, /data-request-new/);
  assert.match(readOnly, /data-request-execute="preview-uuid" disabled/);
});

test('READ_ONLY는 경영기획 전용 안내만 표시하고 빈 목록·실패·이전 초안·발송 동작을 노출하지 않는다', () => {
  const overview = { basis: overviewFixture().basis, role: 'EXECUTIVE', status: 'READ_ONLY',
    message: '제출 요청은 경영기획팀 전용입니다. 경영진은 확정 손익과 수락 소명을 조회할 수 있습니다.', requests: [], organizations: [], selected: null };
  const html = requestCenterMarkup({ overview, status: 'error', error: '이전 조회 오류', draft: draftFixture(), preview: previewFixture(),
    result: { status: 'COMPLETED', requestId: '77', message: '이전 처리 결과' } });
  assert.match(html, /role="status">제출 요청은 경영기획팀 전용입니다/);
  assert.match(html, /경영진은 확정 손익과 수락 소명을 조회할 수 있습니다/);
  assert.doesNotMatch(html, /등록된 요청이 없습니다|조회된 요청이 없습니다|이전 조회 오류|이전 처리 결과|class="rc-error"|data-request-|<button|<table|<textarea/);
  assert.match(requestCenterMarkup({ overview: { ...overview, message: '<권한 안내>' } }), /&lt;권한 안내&gt;/);
  assert.match(requestCenterMarkup({ overview: { ...overview, message: '' } }), /제출 요청은 경영기획팀 전용입니다/);
});

test('미리보기 기준·기간·작업·조직·기한이 잘못되면 실행을 허용하지 않는다', () => {
  for (const mutate of [
    value => { value.basis.id = '36'; }, value => { value.year = 2025; }, value => { value.month = 13; },
    value => { value.operation = 'DELETE_REQUEST'; }, value => { value.organizations = []; },
    value => { value.organizations.push(structuredClone(value.organizations[0])); }, value => { value.dueAt = 'tomorrow'; },
    value => { value.status = 'UNKNOWN'; },
  ]) {
    const preview = previewFixture(); mutate(preview);
    const html = requestCenterMarkup({ overview: overviewFixture(), preview });
    assert.doesNotMatch(html, /data-request-execute="preview-uuid">/);
  }
});

test('UNKNOWN·EXECUTING은 재발송 없이 실행 ID로 확인하고 완료 결과는 요청 ID로 연다', () => {
  for (const status of ['UNKNOWN', 'EXECUTING']) {
    const html = requestCenterMarkup({ overview: overviewFixture(), preview: previewFixture(), result: { status, previewId: 'preview-uuid' } });
    assert.match(html, /data-request-check="preview-uuid"/);
    assert.match(html, /재발송하지 않고 처리 상태/);
    assert.doesNotMatch(html, /data-request-execute/);
  }
  const complete = requestCenterMarkup({ overview: overviewFixture(), preview: previewFixture(), result: { status: 'COMPLETED', requestId: '77', previewId: 'preview-uuid' } });
  assert.match(complete, /data-request-open="77">요청 현황 확인/);
  assert.doesNotMatch(complete, /data-request-execute|data-request-check="77"/);
  const retry = requestCenterMarkup({ overview: overviewFixture(), preview: previewFixture(), error: '서버 확인 필요' });
  assert.match(retry, /data-request-edit>수정/);
  assert.match(retry, /data-request-execute="preview-uuid" disabled/);
});

test('진행 중에는 컨트롤을 잠그고 텍스트·속성·원문은 HTML로 실행하지 않는다', () => {
  const overview = overviewFixture(), draft = draftFixture();
  overview.organizations[1].name = '<img src=x>';
  overview.requests[0].title = '<script>제목</script>';
  draft.message = '</textarea><img src=x>';
  const html = requestCenterMarkup({ overview, draft, busy: true, error: '<오류>' });
  assert.match(html, /&lt;img src=x&gt;/); assert.match(html, /&lt;script&gt;제목&lt;\/script&gt;/);
  assert.match(html, /&lt;\/textarea&gt;&lt;img src=x&gt;/); assert.match(html, /&lt;오류&gt;/);
  assert.doesNotMatch(html, /<script|<img/);
  assert.ok([...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
});
