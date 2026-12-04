import test from 'node:test';
import assert from 'node:assert/strict';
import { followupMarkup, followupPlanText, updateFollowupAction } from './followup-view.js';

/**
 * 서버 검증을 마친 후속조치의 합성 표시 자료를 구성한다.
 * Args: 없음. Returns: 변경 가능한 합성 초안. Raises: 없음. Side Effects: 없음.
 */
function fixture() {
  return { basis: { id: '35', year: 2026, month: 10, label: 'master_ver10.01' }, sourceEvidenceId: 'ev-case',
    organization: { id: '12', name: '경영지원부문' }, explanationId: '700', item: '기타외주용역비',
    gapWon: '1300000000', reason: '결산 전환 비용이며 다음 달 추가 자문비는 없습니다.',
    subject: '추가 확인 요청', questions: ['기준 전망 반영 여부를 확인해 주세요.'],
    actions: [{ id: 'action-1', title: '계약 종료와 추가 비용 발생 여부 확인', owner: null, dueDate: null, status: 'DRAFT' },
      { id: 'action-2', title: '기준 전망 반영 여부 검토', owner: null, dueDate: null, status: 'DRAFT' }],
    status: 'DRAFT', sent: false };
}

/**
 * 원문과 금액의 범위를 보존하고 미지정 상태를 초안으로 표시하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 표시 계약 불일치. Side Effects: 없음.
 */
function preservesMeaning() {
  const data = fixture(), html = followupMarkup(data), text = followupPlanText(data);
  assert.ok(html.includes('보고 항목 차이 +1,300,000,000원'));
  assert.ok(html.includes('조직 전체 영업이익 차이와 별도'));
  assert.ok(html.includes('data-followup-action="action-1" data-followup-field="title"'));
  assert.ok(html.includes('placeholder="미지정"'));
  assert.ok(html.includes('type="date"'));
  assert.ok(html.includes('근거가 된 수락 소명 원문'));
  assert.ok(html.includes(data.reason));
  assert.ok(text.includes('담당자 제안: 미지정 / 완료 예정일 제안: 미지정'));
  assert.ok(text.includes('요청 발송과 담당자 배정은 실행되지 않았습니다.'));
  assert.equal(followupMarkup(null), '');
  assert.equal(followupMarkup({ ...data, sent: true }), '');
  assert.equal(followupMarkup({ ...data, status: 'ASSIGNED' }), '');
  assert.throws(() => followupPlanText({ ...data, sent: true }));
}
test('소명 범위·미지정 담당기한·검토 초안 상태를 보존한다', preservesMeaning);

/**
 * 소명·조치·담당자 문자열이 HTML 속성이나 태그가 되지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 이스케이프 실패. Side Effects: 없음.
 */
function escapesAllFields() {
  const data = fixture();
  data.organization.name = '<img src=x onerror=alert(1)>';
  data.reason = '</blockquote><script>alert(1)</script>';
  data.actions[0].title = '</textarea><script>alert(2)</script>';
  data.actions[0].owner = '" autofocus onfocus="alert(3)';
  data.actions[0].id = '" onclick="alert(4)';
  const html = followupMarkup(data);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('value="" autofocus'));
  assert.ok(!html.includes('data-followup-action="" onclick'));
  assert.ok(html.includes('&lt;/textarea&gt;'));
  assert.ok(html.includes('&quot; autofocus'));
  data.gapWon = '123456789012345678901';
  assert.ok(followupMarkup(data).includes('+123,456,789,012,345,678,901원'));
}
test('원문·편집 필드·ID를 이스케이프하고 큰 금액을 보존한다', escapesAllFields);

/**
 * 편집이 지정된 조치에만 적용되며 근거와 다른 조치가 보존되는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 원본 변경·잘못된 조치 수정. Side Effects: 없음.
 */
function editsStayScoped() {
  const data = fixture();
  let next = updateFollowupAction(data, 'action-1', 'owner', '  확인 담당자  ');
  next = updateFollowupAction(next, 'action-1', 'dueDate', '2026-12-09');
  next = updateFollowupAction(next, 'action-2', 'title', '전망 반영 금액과 근거 확인');
  assert.equal(data.actions[0].owner, null);
  assert.equal(data.actions[0].dueDate, null);
  assert.equal(next.actions[0].owner, '확인 담당자');
  assert.equal(next.actions[0].dueDate, '2026-12-09');
  assert.equal(next.actions[1].owner, null);
  assert.equal(next.actions[1].title, '전망 반영 금액과 근거 확인');
  assert.equal(next.sourceEvidenceId, data.sourceEvidenceId);
  assert.equal(next.reason, data.reason);
  assert.strictEqual(next.basis, data.basis);
  assert.ok(followupPlanText(next).includes('담당자 제안: 확인 담당자 / 완료 예정일 제안: 2026-12-09'));
  assert.equal(updateFollowupAction(next, 'action-1', 'owner', ' ').actions[0].owner, null);
  assert.equal(updateFollowupAction(next, 'action-1', 'dueDate', '').actions[0].dueDate, null);
  assert.throws(() => updateFollowupAction(data, 'action-9', 'owner', '잘못된 대상'));
  assert.throws(() => updateFollowupAction(data, 'action-1', 'status', 'SENT'));
  assert.throws(() => updateFollowupAction(data, 'action-1', 'title', ' '));
  assert.throws(() => updateFollowupAction(data, 'action-1', 'title', 'a'.repeat(301)));
  assert.throws(() => updateFollowupAction(data, 'action-1', 'owner', 'a'.repeat(101)));
}
test('명시한 조치의 편집 필드만 원본 변경 없이 갱신한다', editsStayScoped);

/**
 * 날짜 자동 보정이나 잘못된 날짜가 초안에 들어가지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 잘못된 날짜 허용. Side Effects: 없음.
 */
function checksCalendarDates() {
  const data = fixture();
  for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-12-00', '2026-1-2', '내일']) {
    assert.throws(() => updateFollowupAction(data, 'action-1', 'dueDate', value));
  }
  assert.equal(updateFollowupAction(data, 'action-1', 'dueDate', '2028-02-29').actions[0].dueDate, '2028-02-29');
  data.actions[0].dueDate = '2026-02-29';
  assert.equal(followupMarkup(data), '');
  const duplicate = fixture();
  duplicate.actions[1].id = duplicate.actions[0].id;
  assert.equal(followupMarkup(duplicate), '');
}
test('실제 달력 날짜와 중복되지 않는 조치 ID만 허용한다', checksCalendarDates);
