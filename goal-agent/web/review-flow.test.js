import test from 'node:test';
import assert from 'node:assert/strict';
import { sameRevision, templateSelectionUpdate, startReview } from './review-flow.js';

/**
 * 서버 계산 계약을 갖춘 검토 스냅샷을 만든다.
 * Args: revision(검토 버전). Returns: 독립된 검증용 분석 객체.
 * Raises: 없음. Side Effects: 없음.
 */
function analysis(revision) {
  return { id: 'analysis-a', revision, basis: { id: '29' }, goal: {}, metrics: { currentEok: '1116', gapEok: '384', projectedEok: '1116', residualEok: '384', gainEok: '0', salesEok: '0', salesGainEok: '0', costEok: '0' }, candidates: [], scenarios: [], evidence: [], warnings: [] };
}

/**
 * 화면에서 선택한 사건이 자연어와 별개로 서버 실행 범위에 전달되는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 메모리 API 대역만 사용한다.
 */
async function focusedCaseRemainsExplicit() {
  const bodies = [];
  /**
   * 검토 실행 요청의 범위 필드를 기록한다.
   * Args: path(경로), options(요청). Returns: 대기 중 실행.
   * Raises: 없음. Side Effects: 메모리 요청 목록만 갱신한다.
   */
  async function send(path, options) { bodies.push(options.body); return { id: 'run-focus', status: 'QUEUED' }; }
  await startReview(analysis(4), '이 소명을 확인해줘', send, { focusSignalId: '303' });
  await startReview(analysis(4), '전사 전체를 정리해줘', send);
  assert.equal(bodies[0].focusSignalId, '303');
  assert.equal(bodies[0].expectedRevision, 4);
  assert.ok(!Object.hasOwn(bodies[1], 'focusSignalId'));
  await assert.rejects(startReview(analysis(4), '잘못된 선택', send, { focusSignalId: '../304' }));
  assert.equal(bodies.length, 2);
}
test('선택한 소명을 서버의 명시적 실행 범위로 전달한다', focusedCaseRemainsExplicit);

/**
 * 관제의 조직·소명 ID가 질문 원문과 별개인 고정 필드로 전달되는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 대상·버전·요청 필드 불일치.
 * Side Effects: 메모리 API 대역만 사용한다.
 */
async function dashboardSelectionStaysTyped() {
  const requests = [];
  /**
   * 실행 요청을 기록하고 저장하지 않는 대기 상태를 돌려준다.
   * Args: path(API 경로), options(요청). Returns: 실행 대역.
   * Raises: 없음. Side Effects: 메모리 요청 목록만 갱신한다.
   */
  async function send(path, options) { requests.push({ path, body: options.body }); return { id: 'run-selected', status: 'QUEUED' }; }
  const selected = { organizationId: '12', explanationId: '700' };
  await startReview(analysis(4), '이 소명의 추가 확인 요청과 조치를 정리해줘.', send, { selectedExplanation: selected });
  assert.deepEqual(requests[0], { path: '/api/analyses/analysis-a/chat', body: {
    message: '이 소명의 추가 확인 요청과 조치를 정리해줘.', expectedRevision: 4,
    selectedExplanation: { organizationId: '12', explanationId: '700' }
  } });
  assert.notStrictEqual(requests[0].body.selectedExplanation, selected);
  selected.explanationId = '701';
  assert.equal(requests[0].body.selectedExplanation.explanationId, '700');
  await startReview(analysis(4), '전체 손익을 보여줘.', send, { selectedExplanation: null });
  await startReview(analysis(5), '새 소명의 조치를 정리해줘.', send, { selectedExplanation: selected });
  assert.ok(!Object.hasOwn(requests[1].body, 'selectedExplanation'));
  assert.deepEqual(requests[2].body.selectedExplanation, { organizationId: '12', explanationId: '701' });
  assert.equal(requests[2].body.expectedRevision, 5);
}
test('관제 선택 ID를 복사한 구조화 필드로 전달하고 다음 질문에 남기지 않는다', dashboardSelectionStaysTyped);

/**
 * 임의 필드·잘못된 ID·서로 다른 두 종류의 선택을 네트워크 요청 전에 차단한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 잘못된 선택이 실행됨.
 * Side Effects: 메모리 API 대역의 호출 수만 확인한다.
 */
async function invalidDashboardSelectionCannotStartRun() {
  let calls = 0;
  /**
   * 요청이 실행됐는지만 기록한다.
   * Args: 없음. Returns: 실행 대역. Raises: 없음. Side Effects: 호출 수 증가.
   */
  async function send() { calls++; return { id: 'unexpected-run', status: 'QUEUED' }; }
  const invalid = [
    { organizationId: '12', explanationId: '700', masterId: '999' },
    { organizationId: '12', explanationId: '700', comparison: 'ESTIMATE_VS_PLAN' },
    { organizationId: '12' }, { explanationId: '700' },
    { organizationId: 12, explanationId: '700' }, { organizationId: '12', explanationId: 700 },
    { organizationId: '0', explanationId: '700' }, { organizationId: '12', explanationId: '0700' },
    { organizationId: '12', explanationId: '../700' }, { organizationId: '12', explanationId: '700 ' },
    { organizationId: '12', explanationId: '1'.repeat(20) }, [], '700'
  ];
  for (const selectedExplanation of invalid) {
    await assert.rejects(startReview(analysis(4), '조치 초안 작성', send, { selectedExplanation }), /식별자/);
  }
  await assert.rejects(startReview(analysis(4), '서로 다른 선택', send, {
    focusSignalId: '303', selectedExplanation: { organizationId: '12', explanationId: '700' }
  }), /식별자/);
  assert.equal(calls, 0);
}
test('알 수 없는 선택 필드와 인사이트·관제 복합 선택은 실행하지 않는다', invalidDashboardSelectionCannotStartRun);

/**
 * 보고서가 화면보다 이전 또는 다른 분석인 경우 사용하지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function staleReportIsRejected() {
  const current = analysis(4);
  assert.equal(sameRevision(current, current), current);
  /**
   * 오래된 문서를 대조한다.
   * Args: 없음. Returns: 없음. Raises: 버전 불일치. Side Effects: 없음.
   */
  function stale() { sameRevision(current, analysis(3)); }
  assert.throws(stale, /변경/);
}
test('보고서와 화면의 분석 revision 불일치를 거부한다', staleReportIsRejected);

/**
 * 수동 틀 변경 후 새 Agent의 명시적 재선택만 다시 적용되는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function explicitTemplateReselection() {
  const current = analysis(4);
  current.reportTemplateSelection = { id: 'A', version: 1, selectedRunId: 'run-first' };
  const first = templateSelectionUpdate(current, '');
  assert.equal(first.selection.id, 'A');
  current.revision = 5;
  assert.equal(templateSelectionUpdate(current, first.key), null);
  current.reportTemplateSelection.selectedRunId = 'run-second';
  const second = templateSelectionUpdate(current, first.key);
  assert.equal(second.selection.id, 'A'); assert.notEqual(second.key, first.key);
}
test('동일 실행 재렌더링은 수동 틀 선택을 유지하고 새 실행의 재선택은 반영한다', explicitTemplateReselection);
