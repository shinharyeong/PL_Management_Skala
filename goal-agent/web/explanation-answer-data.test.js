import test from 'node:test';
import assert from 'node:assert/strict';
import { explanationAnswerReport } from './explanation-answer-data.js';

/**
 * 일반 explanations 조회의 실제 source.params 계약을 메모리에 만든다.
 * Args: 없음. Returns: 기준과 수락/검토 중 목록을 가진 합성 분석.
 * Raises: 없음. Side Effects: 실제 자료·파일·API 없이 메모리 객체만 생성한다.
 */
function fixture() {
  return { basis: { id: '35', year: 2026, month: 10, label: '10월 확정본' }, answerEvidenceIds: ['ev-cases'], evidence: [
    { id: 'ev-cases', tool: 'explanations', source: { path: '/api/v1/report/explanations', params: { year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN' } },
      data: { items: [{ explanationId: '91', item: '용역비', answer: '  추가 투입 비용\n정산 시점 확인 필요  ', gapAmount: '-9007199254740993123.00100',
        organization: { id: '12', name: '지원부문', code: 'SUPPORT' } }], reviewing: [{ explanationId: '92', item: '검토 중 항목', answer: '수락 전 비공개 원문' }] } }
  ] };
}

/**
 * 메타가 적은 일반 조회에서 원천 params와 분석 귀속을 사용해 원문을 보존하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('일반 소명 관찰은 source.params 기준으로 전체 원문과 정밀 차액을 보존한다', function genericObservation() {
  const analysis = fixture(), before = JSON.stringify(analysis);
  const report = explanationAnswerReport(analysis, { observationIds: ['ev-cases'] });
  assert.equal(report.kind, 'EXPLANATION_ANSWER');
  assert.equal(report.status, 'AVAILABLE');
  assert.deepEqual(report.basis, analysis.basis);
  assert.equal(report.planSubmissionVerified, false);
  assert.deepEqual(report.evidenceIds, ['ev-cases']);
  assert.deepEqual(report.cards, [{ explanationId: '91', item: '용역비', answer: '  추가 투입 비용\n정산 시점 확인 필요  ',
    gapAmount: '-9007199254740993123.00100', organization: { id: '12', name: '지원부문' }, year: 2026, month: 10,
    comparison: 'ACTUAL_VS_PLAN', evidenceId: 'ev-cases' }]);
  assert.equal(report.message, undefined);
  assert.doesNotMatch(JSON.stringify(report), /수락 전|검토 중 항목|SUPPORT|gapTotal|categoryTotals/);
  assert.equal(JSON.stringify(analysis), before);
});

/**
 * 실제 답변 인용과 현재 성공 관찰의 교집합만 표시되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 분석만 수정한다.
 */
test('인용 없는 근거나 이전 실행 원문은 선택하지 않고 복원에서만 trace 범위를 생략한다', function citationBoundary() {
  const analysis = fixture();
  analysis.monthlyPnlEvidenceId = 'ev-cases';
  assert.equal(explanationAnswerReport(analysis, { evidenceIds: [] }), null);
  assert.equal(explanationAnswerReport(analysis, { evidenceIds: ['unknown'] }), null);
  assert.equal(explanationAnswerReport(analysis, { evidenceIds: ['ev-cases', 3] }), null);
  assert.equal(explanationAnswerReport(analysis, { evidenceIds: 'ev-cases' }), null);
  assert.equal(explanationAnswerReport(analysis, { observationIds: ['ev-cases', null] }), null);
  const blocked = explanationAnswerReport(analysis, { observationIds: [] });
  assert.equal(blocked.status, 'UNAVAILABLE');
  assert.deepEqual(blocked.cards, []);
  assert.deepEqual(blocked.evidenceIds, []);
  assert.equal(explanationAnswerReport(analysis, { observationIds: null }).cards.length, 1);
  analysis.evidence.push({ id: 'ev-other', tool: 'monthly_pnl', data: {} });
  assert.equal(explanationAnswerReport(analysis, { evidenceIds: ['ev-other'] }), null);
  const mixed = explanationAnswerReport(analysis, { evidenceIds: ['ev-other', 'ev-cases'], observationIds: ['ev-cases'] });
  assert.equal(mixed.cards.length, 1);
  assert.equal(mixed.message, undefined);
  assert.deepEqual(mixed.evidenceIds, ['ev-cases']);
});

/**
 * 서로 어긋난 연월·비교·마스터·원천 경로를 대체하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메타만 수정한다.
 */
test('원천과 data 어느 쪽에든 현재 기준과 다른 값이 있으면 소명 원문을 제외한다', function sourceBasisMismatch() {
  for (const key of ['params', 'data', 'evidence']) {
    for (const mismatch of [{ year: 2025 }, { month: 9 }, { comparison: 'ESTIMATE_VS_PLAN' }, { masterId: '34' }, { year: null }, { basis: { id: '34', year: 2026, month: 10 } }]) {
      const analysis = fixture(), evidence = analysis.evidence[0];
      Object.assign(key === 'params' ? evidence.source.params : key === 'data' ? evidence.data : evidence, mismatch);
      const report = explanationAnswerReport(analysis);
      assert.equal(report.status, 'UNAVAILABLE', JSON.stringify([key, mismatch]));
      assert.deepEqual(report.cards, []);
      assert.deepEqual(report.evidenceIds, []);
    }
  }
  for (const path of ['/api/v1/report/other', '/api/v1/home/pnl', null]) {
    const analysis = fixture(); analysis.evidence[0].source.path = path;
    assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
  }
  const missing = fixture(); delete missing.evidence[0].source.params.comparison;
  assert.equal(explanationAnswerReport(missing).status, 'UNAVAILABLE');
  const historical = fixture(); historical.evidence[0].tool = 'historical_explanations';
  assert.equal(explanationAnswerReport(historical), null);
  for (const basis of [null, { id: '0', year: 2026, month: 10 }, { id: '35', year: 2026, month: 13 }]) {
    assert.equal(explanationAnswerReport({ ...fixture(), basis }), null);
  }
});

/**
 * 단건 조회와 data 메타 조회가 선택 조직·확정본 검증을 통과해야 표시되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('단건은 master와 조직을 검증하고 data의 명시 기간도 원천과 함께 대조한다', function selectedObservation() {
  const analysis = fixture(), evidence = analysis.evidence[0];
  evidence.data = { ...evidence.data, masterId: '35', year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN',
    scope: 'ACCEPTED_EXPLANATION_CASE', organizationId: '12' };
  delete evidence.data.reviewing;
  assert.equal(explanationAnswerReport(analysis).cards.length, 1);
  evidence.source.params = {};
  assert.equal(explanationAnswerReport(analysis).cards.length, 1);
  evidence.data.organizationId = '13';
  assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
  evidence.data.organizationId = '12'; delete evidence.data.masterId;
  assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
  evidence.data.masterId = '35'; evidence.data.items = [];
  assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
});

/**
 * 명시적으로 빈 수락 목록만 없음으로 판정하고 잘못된 원문과 구별하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 자료만 수정한다.
 */
test('빈 items만 수락 없음이며 누락·손상·수락 전 항목은 조회 불가다', function explicitEmptyOnly() {
  const analysis = fixture(); analysis.evidence[0].data.items = [];
  const empty = explanationAnswerReport(analysis);
  assert.equal(empty.status, 'NONE_IN_THRESHOLD_SCOPE');
  assert.deepEqual(empty.cards, []);
  assert.deepEqual(empty.evidenceIds, ['ev-cases']);
  assert.equal(empty.message, undefined);
  for (const items of [undefined, null, {}, [null], [{ status: 'REVIEWING', answer: '수락 전 원문' }]]) {
    const invalid = fixture(); invalid.evidence[0].data.items = items;
    const report = explanationAnswerReport(invalid);
    assert.equal(report.status, 'UNAVAILABLE');
    assert.deepEqual(report.cards, []);
    assert.ok(report.message);
  }
  analysis.evidence.push({ ...structuredClone(analysis.evidence[0]), id: 'ev-wrong', source: { path: 'other' } });
  analysis.answerEvidenceIds.push('ev-wrong');
  assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
});

/**
 * 카드 일부가 잘못돼도 검증한 다른 원문과 누락 안내를 보존하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('잘못된 카드·다른 월·다른 비교는 제외하고 정상 원문만 부분 안내와 표시한다', function partialAcceptedCards() {
  const mutations = [{ answer: '' }, { answer: null }, { gapAmount: undefined }, { gapAmount: 0 }, { gapAmount: '1e3' },
    { status: 'REVIEWING' }, { verdict: 'PENDING' }, { verdict: 'REJECTED' }, { month: 9 }, { masterId: '34' }, { comparison: 'FORECAST_VS_PLAN' },
    { organization: { id: '12', name: '' } }, { explanationId: '0' }];
  for (const mutation of mutations) {
    const analysis = fixture(), evidence = analysis.evidence[0];
    evidence.data.items.push({ ...structuredClone(evidence.data.items[0]), explanationId: '93', ...mutation });
    const report = explanationAnswerReport(analysis);
    assert.equal(report.status, 'AVAILABLE');
    assert.deepEqual(report.cards.map(card => card.explanationId), ['91']);
    assert.ok(report.message);
  }
  const analysis = fixture();
  analysis.evidence[0].data.items[0].answer = `${'긴 원문 '.repeat(1000)}\n마지막 문장`;
  assert.equal(explanationAnswerReport(analysis).cards[0].answer, analysis.evidence[0].data.items[0].answer);
});

/**
 * 금액 결측과 수락 사유 결측을 구별하고 명시된 수락 판정만 허용하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('원문의 항목 차액이 null이어도 사유는 보존하고 0으로 채우지 않는다', function missingGapWithReason() {
  const analysis = fixture(), item = analysis.evidence[0].data.items[0];
  item.gapAmount = null; item.verdict = 'ACCEPTED'; item.status = 'ACCEPTED';
  const report = explanationAnswerReport(analysis);
  assert.equal(report.status, 'AVAILABLE');
  assert.equal(report.cards[0].gapAmount, null);
  assert.equal(report.cards[0].answer, item.answer);
  assert.equal(report.message, undefined);
  item.verdict = 'REJECTED';
  assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
  item.verdict = 'ACCEPTED'; item.answer = null;
  assert.equal(explanationAnswerReport(analysis).status, 'UNAVAILABLE');
});

/**
 * 중복 근거·중복 소명의 모호함을 숨기지 않고 다른 조직의 같은 항목을 유지하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 객체만 사용한다.
 */
test('중복 ID 충돌은 제외하고 다른 조직의 같은 항목명은 별도 카드다', function identityBoundaries() {
  const analysis = fixture(), evidence = analysis.evidence[0], original = evidence.data.items[0];
  evidence.data.items.push({ ...structuredClone(original), explanationId: '93', organization: { id: '13', name: '다른 조직' } });
  assert.deepEqual(explanationAnswerReport(analysis).cards.map(card => card.organization.id), ['12', '13']);
  evidence.data.items.push(structuredClone(original));
  const duplicate = explanationAnswerReport(analysis);
  assert.deepEqual(duplicate.cards.map(card => card.explanationId), ['93']);
  assert.ok(duplicate.message);
  const repeatedEvidence = fixture(); repeatedEvidence.evidence.push(structuredClone(repeatedEvidence.evidence[0]));
  assert.equal(explanationAnswerReport(repeatedEvidence).status, 'UNAVAILABLE');
  assert.deepEqual(explanationAnswerReport(repeatedEvidence).cards, []);
  const cross = fixture(), second = structuredClone(cross.evidence[0]);
  second.id = 'ev-second'; cross.evidence.push(second); cross.answerEvidenceIds.push(second.id);
  const identical = explanationAnswerReport(cross);
  assert.equal(identical.cards.length, 1);
  assert.ok(identical.message);
  assert.deepEqual(identical.evidenceIds, ['ev-cases', 'ev-second']);
  second.data.items[0].organization = { id: '13', name: '다른 조직' };
  assert.equal(explanationAnswerReport(cross).status, 'UNAVAILABLE');
  assert.deepEqual(explanationAnswerReport(cross).cards, []);
});

/**
 * 현재 실행에서 빠진 근거와 읽을 수 없는 카드가 빈 결과를 뜻하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('현재 실행 밖 소명과 알 수 없는 인용은 일부 근거 안내를 남긴다', function partialTraceScope() {
  const analysis = fixture(), second = structuredClone(analysis.evidence[0]);
  second.id = 'ev-older'; second.data.items[0].explanationId = '93'; second.data.items[0].answer = '지난 실행 원문';
  analysis.evidence.push(second); analysis.answerEvidenceIds.push('ev-older');
  const report = explanationAnswerReport(analysis, { observationIds: ['ev-cases'] });
  assert.deepEqual(report.cards.map(card => card.explanationId), ['91']);
  assert.deepEqual(report.evidenceIds, ['ev-cases']);
  assert.ok(report.message);
  assert.doesNotMatch(JSON.stringify(report), /지난 실행 원문/);
  analysis.answerEvidenceIds = ['ev-cases', 'missing'];
  assert.ok(explanationAnswerReport(analysis).message);
  assert.doesNotThrow(() => explanationAnswerReport());
});
