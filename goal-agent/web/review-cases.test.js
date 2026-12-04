import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCases, formatWonEok, filterReviewCases, reviewCaseCounts } from './review-cases.js';

/**
 * 실제 추적 DTO와 같은 계획 차이·원문·미확정 월을 메모리에 구성한다.
 * Args: 없음.
 * Returns: 동일 기준의 목록·상세·수락 소명 분석 객체.
 * Raises: 없음. Side Effects: 합성 메모리만 생성한다.
 */
function fixture() {
  const basis = { id: '31', year: 2026, month: 12 };
  const card = { id: 101, status: 'PARTIAL', title: 'OTT 정산', orgSummary: '미디어사업부 · 제휴상품', tags: ['이연 효과'] };
  const detail = { id: 'ev-detail', tool: 'insight_signal', data: { basis, run: { id: '67', masterId: '31' }, runId: 67, card,
    itemPath: '매출 > 제휴상품', periodFrom: '2026-09', periodTo: '2026-12', aiExplanation: 'AI가 작성한 저장 분석입니다.', explanationSource: 'ai',
    evidences: [{ organizationId: 20, explanationId: 91, reviewItemId: 900, orgName: '미디어사업부', month: '2026-09', quote: 'OTT 결합 정산이 다음 달로 넘어갑니다.', role: 'ORIGIN' }],
    track: { trackKey: 'claim:91', originExplanationId: 91, orgId: 20, orgName: '미디어사업부', item: '제휴상품', status: 'PARTIAL',
      statusReason: '후속 회신과 계획 차이 감소가 확인됐습니다.', questionDraft: '예정 월 반영 상황을 알려 주세요.',
      claim: { baseMonth: '2026-09', targetMonth: '2026-12', amountText: '18억 원', quote: 'OTT 결합 정산이 다음 달로 넘어갑니다.' },
      balance: { scope: 'ITEM_PLAN_VARIANCE_REFERENCE', scopeNote: '항목 전체 계획 차이 참고값', originDifferenceWon: '-1800000000',
        cumulativeDifferenceWon: '-1200000000', offsetGapWon: '600000000', remainingGapWon: '1200000000', transactionAmountVerified: false },
      months: [{ month: '2026-09', state: 'CONFIRMED', plan: '10000000000', actual: '8200000000', diff: '-1800000000', cumulative: '-1800000000', masterId: 21, masterSeq: 1 },
        { month: '2026-10', state: 'CONFIRMED', plan: '10000000000', actual: '10600000000', diff: '600000000', cumulative: '-1200000000', masterId: 22, masterSeq: 2 },
        { month: '2026-12', state: 'UNCONFIRMED', plan: '10000000000', actual: null, estimate: '11200000000', diff: '1200000000', cumulative: '0' }] } } };
  const list = { id: 'ev-list', tool: 'insight_signals', data: { basis, run: { id: '67', masterId: '31' }, items: [card,
    { id: 102, status: 'WAITING', title: '추가 원문 미조회', orgSummary: 'AI사업부', tags: [] }] } };
  const accepted = { id: 'ev-explanations', tool: 'explanations', source: { params: { year: 2026, month: 12, comparison: 'ACTUAL_VS_PLAN' } },
    data: { items: [{ explanationId: '92', organization: { id: '25', name: 'AI사업부' }, item: '구독 매출', gapAmount: '-500000000', answer: '기존 고객 전환율 부진이 이어지고 있습니다.' }] } };
  return { basis, evidence: [list, detail, accepted] };
}

/**
 * 조회 목록만 있는 건과 실제 상세를 구분하고 AI 해석을 기획 의견으로 승격하지 않는다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 상세·판단 출처 오인. Side Effects: 없음.
 */
function separateSourceFromJudgment() {
  const cases = reviewCases(fixture());
  assert.equal(cases.length, 3);
  const detailed = cases.find(entry => entry.signalId === '101');
  assert.equal(detailed.hasDetail, true);
  assert.equal(detailed.claims[0].explanationId, '91');
  assert.equal(detailed.assessment.source, 'ai');
  assert.deepEqual(detailed.planningNotes, []);
  assert.equal(detailed.reviewNoteState, 'NOT_PROVIDED');
  assert.equal(detailed.approvals.explanation, 'UNAVAILABLE');
  assert.equal(detailed.approvals.execution, 'UNAVAILABLE');
  assert.equal(detailed.approvals.effect, 'UNAVAILABLE');
  const summary = cases.find(entry => entry.signalId === '102');
  assert.equal(summary.hasDetail, false);
  assert.deepEqual(summary.claims, []);
  assert.equal(summary.balance.remainingGapWon, null);
  const accepted = cases.find(entry => entry.key === 'explanation:92');
  assert.equal(accepted.approvals.explanation, 'ACCEPTED');
  assert.equal(accepted.approvals.effect, 'UNAVAILABLE');
}
test('소명·AI 해석·기획 의견·승인 단계를 서로 구분한다', separateSourceFromJudgment);

/**
 * 항목 계획 차이와 추정값이 거래 실현액 또는 확정 실적으로 바뀌지 않는다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 재무 의미 오인. Side Effects: 합성 데이터 변경만.
 */
function preserveFinancialMeaning() {
  const analysis = fixture();
  let entry = reviewCases(analysis)[0];
  assert.equal(entry.balance.remainingGapWon, '1200000000');
  assert.equal(entry.balance.transactionRecognizedWon, null);
  assert.equal(entry.months[1].differenceWon, '600000000');
  assert.equal(entry.months[2].actualWon, null);
  assert.equal(entry.months[2].differenceWon, null);
  assert.equal(entry.months[2].cumulativeWon, null);
  assert.equal(entry.months[2].estimateWon, '11200000000');
  analysis.evidence[1].data.track.balance.scope = 'UNKNOWN_SCOPE';
  analysis.evidence[1].data.track.balance.transactionAmountVerified = true;
  entry = reviewCases(analysis)[0];
  assert.equal(entry.balance.remainingGapWon, null);
  assert.equal(entry.balance.transactionRecognizedWon, null);
  assert.equal(entry.balance.originDifferenceWon, null);
}
test('계획 차이·미확정 추정·거래 실현액의 경계를 보존한다', preserveFinancialMeaning);

/**
 * 새 실행 목록을 읽으면 이전 실행의 상세나 다른 기준의 소명을 섞지 않는다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 기준·실행 혼합. Side Effects: 합성 배열 변경만.
 */
function pinLatestRunAndBasis() {
  const analysis = fixture();
  const list = structuredClone(analysis.evidence[0]);
  list.id = 'ev-new-list'; list.data.run.id = '68';
  list.data.items = [{ ...list.data.items[0], id: 201 }];
  analysis.evidence.push(list);
  const other = structuredClone(analysis.evidence[2]);
  other.data.items[0].explanationId = '93'; other.source.params.month = 11;
  analysis.evidence.push(other);
  const cases = reviewCases(analysis);
  assert.equal(cases.length, 2);
  assert.equal(cases[0].signalId, '201');
  assert.equal(cases[0].hasDetail, false);
  assert.equal(cases.some(entry => entry.signalId === '101'), false);
  assert.equal(cases.some(entry => entry.key === 'explanation:93'), false);
}
test('최신 실행과 현재 기준의 자료만 같은 검토 화면에 연결한다', pinLatestRunAndBasis);

/**
 * 같은 제목·조직만으로 다른 소명 사건을 합치지 않고 실제 ID를 사용한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 문장·이름 기반 잘못된 병합. Side Effects: 합성 메모리 변경만.
 */
function mergeOnlyExactExplanation() {
  const analysis = fixture();
  const row = analysis.evidence[2].data.items[0];
  row.organization = { id: '20', name: '미디어사업부' }; row.item = '제휴상품';
  row.answer = 'OTT 결합 정산이 다음 달로 넘어갑니다.';
  assert.equal(reviewCases(analysis).length, 3);
  row.explanationId = '91';
  const cases = reviewCases(analysis);
  assert.equal(cases.length, 2);
  assert.equal(cases[0].claims[0].evidenceId, 'ev-explanations');
  assert.equal(cases[0].approvals.explanation, 'ACCEPTED');
}
test('동일 문장·항목이 아닌 실제 소명 식별자로만 사건을 연결한다', mergeOnlyExactExplanation);

/**
 * 기획 검토는 실제 동일 행·동일 실행의 조회만 연결하고 미기록을 구분한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 기획 의견·승인 오연결. Side Effects: 합성 관찰 변경만.
 */
function linkPlanningReviewByVerifiedRow() {
  const analysis = fixture();
  const review = { id: 'ev-review', tool: 'review_explanation', data: { basis: analysis.basis, sourceEvidenceId: 'ev-detail', sourceRunId: '67', signalId: '101',
    organization: { id: '20', name: '미디어사업부' }, month: '2026-09', explanationId: '91', reviewItemId: '900',
    answer: 'OTT 결합 정산이 다음 달로 넘어갑니다. 계약 일정 근거를 첨부했습니다.', reviewNote: '정산 일정은 확인했으며 반영 내역을 재확인해야 합니다.',
    reviewNoteState: 'PRESENT', verdict: 'REJECTED', approvedLabel: '김기획' } };
  analysis.evidence.push(review);
  let entry = reviewCases(analysis)[0];
  assert.equal(entry.planningNotes[0].text, review.data.reviewNote);
  assert.equal(entry.approvals.explanation, 'REJECTED');
  assert.equal(entry.approvalContext.explanationId, '91');
  assert.equal(entry.approvals.effect, 'UNAVAILABLE');
  assert.equal(entry.claims[0].evidenceId, 'ev-review');
  for (const field of ['sourceEvidenceId', 'sourceRunId', 'signalId', 'explanationId', 'reviewItemId', 'month']) {
    const original = review.data[field]; review.data[field] = '9999';
    entry = reviewCases(analysis)[0];
    assert.equal(entry.planningNotes.length, 0, field);
    review.data[field] = original;
  }
  review.data.reviewNote = null; review.data.reviewNoteState = 'EMPTY'; review.data.verdict = 'PENDING';
  entry = reviewCases(analysis)[0];
  assert.equal(entry.reviewNoteState, 'EMPTY');
  assert.equal(entry.approvals.explanation, 'PENDING');
  assert.equal(entry.planningNotes.length, 0);
}
test('기획 검토는 같은 사건·실행·소명 행을 확인한 경우에만 연결한다', linkPlanningReviewByVerifiedRow);

/**
 * 정확한 원 단위로 정수 표시를 만들고 null·영·작은 금액·큰 금액을 구분한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 정밀도 손실. Side Effects: 없음.
 */
function exactMoneyAndUnknown() {
  assert.equal(formatWonEok(null), '—');
  assert.equal(formatWonEok('0', true), '0억 원');
  assert.equal(formatWonEok('-1800000000'), '−18억 원');
  assert.equal(formatWonEok('600000000', true), '+6억 원');
  assert.equal(formatWonEok('123456789.123'), '약 1억 원');
  assert.equal(formatWonEok('40000000'), '1억 원 미만');
  assert.equal(formatWonEok('-40000000'), '1억 원 미만 감소');
  assert.equal(formatWonEok('40000000', true), '1억 원 미만 증가');
  assert.equal(formatWonEok('100000000000000000000'), '1,000,000,000,000억 원');
  assert.equal(formatWonEok('NaN'), '—');
  assert.equal(formatWonEok(Number.MAX_SAFE_INTEGER + 1), '—');
}
test('금액은 원값 정밀도를 보존해 정수로 표시하고 결측·0·1억 미만을 구분한다', exactMoneyAndUnknown);

/**
 * 검색·개수는 확보한 사건 범위에만 적용하고 원천 상태와 그룹을 모두 지원한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 검색 범위·상태 집계 오류. Side Effects: 없음.
 */
function caseSearchAndCounts() {
  const cases = reviewCases(fixture());
  assert.deepEqual(reviewCaseCounts(cases), { total: 3, details: 2, attention: 1, waiting: 1, aligned: 0, unreviewed: 1 });
  assert.equal(filterReviewCases(cases, 'OTT', 'ATTENTION').length, 1);
  assert.equal(filterReviewCases(cases, '', 'PARTIAL').length, 1);
  assert.equal(filterReviewCases(cases, '전환율')[0].key, 'explanation:92');
  assert.deepEqual(reviewCases(null), []);
}
test('검색·상태 집계는 확보한 사건 범위 안에서 수행한다', caseSearchAndCounts);
