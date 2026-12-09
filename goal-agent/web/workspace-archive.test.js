import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceRecord, readWorkspaceRecords, saveWorkspaceRecord, annotateWorkspaceRecord, removeWorkspaceRecord } from './workspace-archive.js';
import { workspaceArchiveList, workspaceArchiveDetail } from './workspace-archive-view.js';

/**
 * 파일을 만들지 않는 localStorage 대역을 만든다.
 * Args: 없음. Returns: 메모리 저장소와 원문 맵. Raises: 없음. Side Effects: 없음.
 */
function memoryStorage() {
  const values = new Map();
  return { values,
    /** 목적: 보관 원문 조회. Args: key. Returns: 문자열/null. Raises: 없음. Side Effects: 없음. */
    getItem(key) { return values.get(key) || null; },
    /** 목적: 보관 원문 저장. Args: key/value. Returns: 없음. Raises: 없음. Side Effects: 메모리만 변경. */
    setItem(key, value) { values.set(key, value); } };
}

/** 목적: 소명 전용 답변도 보관 후 조직별 전체 원문 카드로 복원한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 저장소만 사용. */
test('explanation-only archived answers retain accepted originals and their source context', () => {
  const storage = memoryStorage(), basis = { id: '35', year: 2026, month: 10, label: '합성 확정본' };
  const answer = '확인한 수락 소명입니다.';
  const analysis = { mode: 'PNL_QUERY', id: 'a', revision: 1, basis, answer, answerEvidenceIds: ['e1'], evidence: [{
    id: 'e1', tool: 'explanations', data: { masterId: '35', year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN', items: [{
      explanationId: '91', organization: { id: '7', name: '검증 조직' }, item: '용역비', answer: '첫 원문\n\n마지막 원문', gapAmount: '-123456789.123456'
    }] }, source: { path: '/api/v1/report/explanations', params: { year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN' } }
  }] };
  saveWorkspaceRecord('b|1', { type: 'ANALYSIS', id: 'answer-only', basis, createdAt: '2026-12-04T03:00:00Z', analysis }, storage);
  const record = readWorkspaceRecords('b|1', storage)[0], html = workspaceArchiveDetail(record);
  assert.match(html, /검증 조직/); assert.match(html, /첫 원문/); assert.match(html, /마지막 원문/);
  assert.match(html, /-123,456,789\.123456원/); assert.match(html, /수락 소명/);
  assert.deepEqual(record.analysis.evidence[0].data, analysis.evidence[0].data);
});

/**
 * 검증용 인력 계산 결과와 입력을 메모리에 준비한다.
 * Args: id(기록 ID). Returns: 보관 계약 입력. Raises: 없음. Side Effects: 없음.
 */
function workforceRecord(id = 'scenario-1') {
  const scenarios = [{ id: 'a', name: '경력 채용', events: [{ type: 'HIRE', count: 2, month: 7, hireType: 'EXPERIENCED', annualCostPerPersonWon: '120000000', oneTimeCostPerPersonWon: '3000000' }] }];
  return { id, type: 'WORKFORCE', basis: { id: '35', year: 2026, month: 10, label: '합성 확정본' }, createdAt: '2026-12-04T00:00:00.000Z', title: '채용 비교',
    draft: { year: '2026', baselineMode: 'manual', baselineHeadcount: '100', annualCostPerPersonWon: '9000', moneyUnit: 'manwon', scenarios },
    result: { kind: 'WORKFORCE_SIMULATION', source: 'USER_INPUT', inputs: { year: 2026, scenarios }, scenarios: [{ id: 'a', name: '경력 채용', annualManMonths: 1212, annualCostWon: '9126000000', deltaCostWon: '126000000' }],
      profitComparison: { basis: { id: '35', year: 2026, month: 10 }, scope: { type: 'COMPANY' } } } };
}

/** 목적: 저장·재접속·계정 분리를 검증. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리만 사용. */
test('archive survives new reads, isolates account and server, preserves exact scenario assumptions', () => {
  const storage = memoryStorage(), input = workforceRecord(), original = JSON.stringify(input);
  saveWorkspaceRecord('business|1', input, storage);
  const restored = readWorkspaceRecords('business|1', storage);
  assert.equal(restored[0].draft.scenarios[0].events[0].oneTimeCostPerPersonWon, '3000000');
  assert.equal(restored[0].result.scenarios[0].deltaCostWon, '126000000');
  assert.equal(JSON.stringify(input), original);
  assert.deepEqual(readWorkspaceRecords('business|2', storage), []);
  assert.deepEqual(readWorkspaceRecords('different-business|1', storage), []);
  assert.equal(workspaceArchiveDetail(restored[0]).includes('+1.26'), true);
  assert.match(workspaceArchiveDetail(restored[0]), /이 조건으로 다시 계산/);
  assert.doesNotMatch(workspaceArchiveDetail(restored[0]), /월별 업무 배치와 전체 인건비/);
});

/**
 * 보관 뒤 같은 운영안의 여러 월 배치와 당시 전체 인건비가 함께 표시되는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 표시 결과 불일치.
 * Side Effects: 메모리 보관만 사용한다.
 */
test('업무 배치 기록은 여러 월의 업무와 같은 운영안의 저장 당시 인건비를 읽기 전용으로 표시한다', () => {
  const storage = memoryStorage(), input = workforceRecord(), [scenario] = input.result.inputs.scenarios;
  scenario.allocations = [
    { month: 1, name: '결산 지원', count: 4 },
    { month: 3, name: '<전환 검증>', count: 6 },
  ];
  input.result.scenarios[0].months = [{ month: 1, costWon: '150000000' }, { month: 3, costWon: '165000000' }];
  input.result.scenarios.unshift({ id: 'b', name: '다른 운영안', annualCostWon: '2400000000',
    months: [{ month: 1, costWon: '200000000' }] });
  saveWorkspaceRecord('business|1', input, storage);
  const html = workspaceArchiveDetail(readWorkspaceRecords('business|1', storage)[0]);
  assert.match(html, /월별 업무 배치와 전체 인건비/);
  assert.ok(html.includes('<th scope="row">1월</th><td><div>결산 지원 · 4명</div></td><td><span title="150,000,000원">1.5</span>'));
  assert.ok(html.includes('<th scope="row">3월</th><td><div>&lt;전환 검증&gt; · 6명</div></td><td><span title="165,000,000원">1.65</span>'));
  assert.doesNotMatch(html, /<전환 검증>|title="200,000,000원"|data-workforce-allocation-edit|data-workforce-month/);
});

/** 목적: 메모·단일 삭제 범위 검증. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리만 사용. */
test('notes survive replacement and deleting a record preserves other accounts and records', () => {
  const storage = memoryStorage();
  saveWorkspaceRecord('b|1', workforceRecord(), storage); saveWorkspaceRecord('b|1', workforceRecord('second'), storage);
  saveWorkspaceRecord('b|2', workforceRecord(), storage);
  annotateWorkspaceRecord('b|1', 'scenario-1', '채용 시점을 검토함', storage);
  saveWorkspaceRecord('b|1', workforceRecord(), storage);
  assert.equal(readWorkspaceRecords('b|1', storage).find(item => item.id === 'scenario-1').note, '채용 시점을 검토함');
  removeWorkspaceRecord('b|1', 'second', storage);
  assert.equal(readWorkspaceRecords('b|1', storage).length, 1); assert.equal(readWorkspaceRecords('b|2', storage).length, 1);
});

/** 목적: 실패한 저장의 원문 보존 검증. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리만 사용. */
test('quota, malformed storage and oversized notes preserve previous stored data', () => {
  const storage = memoryStorage(); saveWorkspaceRecord('b|1', workforceRecord(), storage);
  const before = [...storage.values.entries()];
  assert.throws(() => annotateWorkspaceRecord('b|1', 'scenario-1', 'x'.repeat(1001), storage), /1,000자/);
  storage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => saveWorkspaceRecord('b|1', workforceRecord('second'), storage), /현재 결과는 화면에 유지/);
  assert.deepEqual([...storage.values.entries()], before);
  storage.values.set(before[0][0], '{malformed');
  assert.throws(() => readWorkspaceRecords('b|1', storage), /기존 기록은 유지/);
  assert.equal(storage.values.get(before[0][0]), '{malformed');
});

/** 목적: 기준 불일치·손상된 결과 거부. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
test('archive rejects mismatched master year and malformed scenario or workflow payloads', () => {
  const input = workforceRecord(); input.result.profitComparison.basis.id = '34';
  assert.throws(() => workspaceRecord(input), /손익 기준이 다릅니다/);
  input.result.profitComparison.basis.id = '35'; input.result.inputs.year = 2025;
  assert.throws(() => workspaceRecord(input), /기준 연도/);
  input.result.inputs.year = 2026; input.result.scenarios = null;
  assert.throws(() => workspaceRecord(input), /운영안/);
  assert.throws(() => workspaceRecord({ ...input, type: 'WORKFLOW', context: { basis: input.basis, organization: { id: '1' } } }), /업무 상태/);
});

/** 목적: 인증·실행 토큰을 제외한 읽기 전용 업무 기록 검증. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
test('workflow archives cannot retain authentication or replay commands', () => {
  const input = workforceRecord();
  const record = workspaceRecord({ ...input, type: 'WORKFLOW', context: { basis: input.basis, organization: { id: '1', name: '합성 조직' }, status: 'NO_PENDING', submissions: [],
    token: 'do-not-store', _tokens: { '10': 'secret' }, nested: { stateToken: 'state', password: 'pass' } },
    result: { status: 'COMPLETED', commandJson: 'command', idempotencyKey: 'key', previewId: 'reference-only' } });
  const serialized = JSON.stringify(record);
  assert.doesNotMatch(serialized, /do-not-store|secret|stateToken|password|commandJson|idempotencyKey/);
  const html = workspaceArchiveDetail(record);
  assert.doesNotMatch(html, /data-workflow-execute|data-workflow-preview/);
});

/** 목적: 저장 원문·메모의 HTML 실행 방지. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리만 사용. */
test('archive views escape titles and notes without changing the saved facts', () => {
  const storage = memoryStorage(), input = workforceRecord(); input.title = '<img src=x onerror=alert(1)>';
  saveWorkspaceRecord('b|1', input, storage);
  annotateWorkspaceRecord('b|1', input.id, '</textarea><script>bad()</script>', storage);
  const records = readWorkspaceRecords('b|1', storage);
  const html = workspaceArchiveList(records) + workspaceArchiveDetail(records[0]);
  assert.doesNotMatch(html, /<script>|<img/); assert.match(html, /&lt;script&gt;/);
  assert.match(html, /서버 재시작 후에도 유지/);
});

/** 목적: 보관 원문의 비표준 숫자도 HTML 실행 방지. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
test('malformed archived numeric leaves remain text and malformed event arrays are rejected', () => {
  const input = workforceRecord();
  input.result.inputs.scenarios[0].events[0].month = '<img src=x>';
  input.result.inputs.scenarios[0].events[0].count = '<svg onload=bad()>';
  const html = workspaceArchiveDetail(workspaceRecord(input));
  assert.doesNotMatch(html, /<img|<svg/); assert.match(html, /&lt;img/);
  input.result.inputs.scenarios[0].events = null;
  assert.throws(() => workspaceRecord(input), /인력 조건/);
});

/** 목적: 동일 상태 재조회는 중복 기록 없이 최신 확인 시각만 보관. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리만 사용. */
test('unchanged workflow refresh preserves one record and note while actual state changes create history', () => {
  const storage = memoryStorage(), base = workforceRecord();
  const context = { basis: { ...base.basis, capturedAt: base.createdAt }, organization: { id: '1', name: '합성 조직' },
    checkedAt: base.createdAt, submissions: [{ id: '22', status: 'PENDING' }] };
  const first = saveWorkspaceRecord('b|1', { ...base, type: 'WORKFLOW', context, result: null }, storage);
  annotateWorkspaceRecord('b|1', first.id, '회신 대기', storage);
  context.checkedAt = '2026-12-04T01:00:00.000Z'; context.basis.capturedAt = context.checkedAt;
  saveWorkspaceRecord('b|1', { ...base, id: 'second', type: 'WORKFLOW', context, result: null }, storage);
  assert.equal(readWorkspaceRecords('b|1', storage).length, 1);
  assert.equal(readWorkspaceRecords('b|1', storage)[0].note, '회신 대기');
  context.submissions[0].status = 'APPROVED';
  saveWorkspaceRecord('b|1', { ...base, id: 'third', type: 'WORKFLOW', context, result: null }, storage);
  assert.equal(readWorkspaceRecords('b|1', storage).length, 2);
});
