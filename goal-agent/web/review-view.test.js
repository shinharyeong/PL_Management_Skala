import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewListMarkup, reviewDetailMarkup, reviewEmptyMarkup, reviewSummaryMarkup } from './review-view.js';

/**
 * 같은 사건의 실제 API 표시 계약에 맞춘 검토 자료를 준비한다.
 * Args: 없음. Returns: 합성 사건 DTO. Raises: 없음. Side Effects: 없음.
 */
function fixture() {
  return { key: 'signal-1', signalId: '1', title: 'OTT 정산', orgName: '미디어사업부', item: '제휴상품',
    period: { from: '2026-09', to: '2026-10' }, basis: { label: 'master_ver10.01' },
    status: { code: 'PARTIAL', label: '일부 반영', tone: 'warning', group: 'ATTENTION' }, hasDetail: true,
    evidenceIds: ['ev-list', 'ev-detail'], detailEvidenceId: 'ev-detail', claims: [{ text: '정산이 다음 달로 이연됐습니다.', month: '2026-09', orgName: '미디어사업부', explanationId: 'exp-9', evidenceId: 'ev-detail' }],
    planningNotes: [], reviewNoteState: 'NOT_PROVIDED', assessment: { text: '정산 근거를 추가 확인해야 합니다.', source: '저장된 AI 해석' },
    balance: { scope: 'ITEM_PLAN_VARIANCE_REFERENCE', originDifferenceWon: '-1800000000', cumulativeDifferenceWon: '-1200000000', remainingGapWon: '1200000000', transactionRecognizedWon: null },
    months: [{ month: '2026-09', state: 'CONFIRMED', planWon: '10000000000', actualWon: '8200000000', differenceWon: '-1800000000', cumulativeWon: '-1800000000' },
      { month: '2026-10', state: 'UNCONFIRMED', planWon: '10000000000', estimateWon: '10600000000', differenceWon: null, cumulativeWon: null },
      { month: '2026-11', state: 'MISSING', planWon: null, actualWon: null, differenceWon: null, cumulativeWon: null }],
    approvals: { explanation: 'ACCEPTED', execution: 'UNAVAILABLE', effect: 'UNAVAILABLE' },
    nextQuestion: '잔여분의 반영 시점과 증빙을 확인해 주세요.', warnings: ['계획 차이는 거래 잔액이 아닙니다.'] };
}

/**
 * 계획 차이와 거래 반영액·확정 실적과 추정값을 분리하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 단위·상태 오인. Side Effects: 없음.
 */
function quantitativeMeaningPreserved() {
  const html = reviewDetailMarkup(fixture());
  assert.ok(html.includes('최초 계획 차이'));
  assert.ok(html.includes('누적 계획 차이'));
  assert.ok(!html.includes('해당 건의 확인 반영액'));
  assert.ok(!html.includes('review-number-grid'));
  assert.ok(html.includes('자료 연결은 원인이나 거래 반영의 증명을 뜻하지 않습니다.'));
  assert.ok(html.includes('<details class="review-month-details">'));
  assert.ok(html.includes('<details class="review-approval-details">'));
  assert.ok(!html.includes('review-month-details" open'));
  assert.ok(html.includes('확정 실적'));
  assert.ok(html.includes('미확정 추정'));
  assert.ok(html.includes('자료 없음'));
  assert.ok(html.includes('106'));
  assert.ok(html.includes('미확인'));
  assert.ok(!html.includes('억 원억 원'));
  assert.ok(!html.includes('18억 중 6억'));
  assert.ok(!html.includes('확인 반영액</span><strong><span class="num">0'));
  const unscoped = fixture(); unscoped.balance.scope = 'UNKNOWN';
  assert.ok(reviewDetailMarkup(unscoped).includes('최초 계획 차이</dt><dd><span class="review-unknown">미확인'));
}
test('계획 차이·거래 효과와 월 실적·추정·결측을 각각 구분한다', quantitativeMeaningPreserved);

/**
 * 소명 차액이 있어도 비교 기준을 계획으로 단정하지 않고 원천 금액만 표시한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 비교 기준 오인·실제 0 누락. Side Effects: 없음.
 */
function observedGapUsesItsOwnLabel() {
  const item = fixture();
  item.balance = { scope: 'UNKNOWN', originDifferenceWon: '-900000000', transactionRecognizedWon: null };
  item.observedGapWon = '-600000000';
  let html = reviewDetailMarkup(item);
  assert.ok(html.includes('소명 대상 차액</dt><dd><span class="num">−6억 원</span>'));
  assert.ok(html.includes('선택한 비교 기준에서 확인한 차이'));
  assert.ok(!html.includes('최초 계획 차이'));
  item.observedGapWon = '0';
  assert.ok(reviewDetailMarkup(item).includes('소명 대상 차액</dt><dd><span class="num">0억 원</span>'));
  item.balance.scope = 'ITEM_PLAN_VARIANCE_REFERENCE';
  html = reviewDetailMarkup(item);
  assert.ok(html.includes('최초 계획 차이</dt><dd><span class="num">−9억 원</span>'));
  assert.ok(!html.includes('소명 대상 차액'));
  item.balance.originDifferenceWon = null;
  assert.ok(reviewDetailMarkup(item).includes('소명 대상 차액'));
  item.observedGapWon = null;
  assert.ok(reviewDetailMarkup(item).includes('최초 계획 차이</dt><dd><span class="review-unknown">미확인'));
}
test('소명 차액의 비교 기준을 보존하고 유효한 계획 차이를 우선 표시한다', observedGapUsesItsOwnLabel);

/**
 * 기획 의견이 없는 상태를 AI 해석이나 승인으로 채우지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 역할·승인 오인. Side Effects: 없음.
 */
function rolesAndApprovalRemainSeparate() {
  const item = fixture();
  let html = reviewDetailMarkup(item, { note: '담당자 확인 필요' });
  assert.ok(html.includes('검토 의견 미확인'));
  assert.ok(html.includes('Agent 해석 · 담당자 확인 전'));
  assert.ok(html.includes('수락 이력 확인'));
  assert.ok(html.includes('추진 승인</span><strong>이력 미연결'));
  assert.ok(html.includes('실현 효과 확인</span><strong>거래 근거 미연결'));
  assert.ok(html.includes('이 메모는 현재 탭의 초안'));
  item.planningNotes = [{ text: '계약 증빙 확인 후 잔여 금액을 검토합니다.', explanationId: 'exp-9', evidenceId: 'ev-detail' }]; item.reviewNoteState = 'PRESENT';
  html = reviewDetailMarkup(item);
  assert.ok(html.includes('기획팀 검토 원문'));
  assert.ok(html.includes('계약 증빙 확인 후'));
  assert.ok(!html.includes('검토 의견 미확인'));
  item.planningNotes = []; item.reviewNoteState = 'EMPTY';
  assert.ok(reviewDetailMarkup(item).includes('검토 의견 미기재'));
  item.approvalContext = { month: '2026-10', orgName: '<미디어사업부>' };
  assert.ok(reviewDetailMarkup(item).includes('소명 판정 대상: 2026-10 &lt;미디어사업부&gt; 회신'));
}
test('실제 기획 의견·AI 해석·탭 초안·업무 승인 단계를 분리한다', rolesAndApprovalRemainSeparate);

/**
 * 원문·식별자·메모의 외부 문자열이 실행 가능한 HTML이 되지 않도록 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: HTML 삽입. Side Effects: 없음.
 */
function externalTextEscaped() {
  const item = fixture();
  item.key = 'x" onmouseover="bad()'; item.title = '<script>bad()</script>';
  item.claims[0].text = '<img src=x onerror="bad()">';
  item.planningNotes = [{ text: '<svg onload="bad()">', explanationId: 'exp-9', evidenceId: 'ev-detail' }];
  const html = reviewDetailMarkup(item, { note: '</textarea><script>bad()</script>', locked: true });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<svg'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;/textarea&gt;'));
  assert.ok(html.includes('data-review-ask="x&quot; onmouseover=&quot;bad()" disabled'));
  assert.ok(!reviewListMarkup([item], item.key).includes('<script>'));
}
test('사건 목록·상세·사용자 메모의 원문을 안전하게 표시한다', externalTextEscaped);

/**
 * 목록 상세 미조회와 빈 화면이 실제 조회 동작을 안내하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 미조회 결과 합성. Side Effects: 없음.
 */
function loadingAndEmptyStates() {
  const item = fixture(); item.hasDetail = false;
  assert.ok(reviewListMarkup([item], item.key).includes('aria-pressed="true"'));
  assert.ok(reviewListMarkup([item], item.key).includes('상세 확인 전'));
  assert.ok(reviewDetailMarkup(item).includes('data-review-detail="signal-1"'));
  assert.ok(reviewEmptyMarkup(false, false).includes('업무 계정 연결'));
  assert.ok(reviewEmptyMarkup(false, true).includes('검토 기준과 목표 설정'));
  assert.ok(reviewEmptyMarkup(true, true).includes('소명 검토 불러오기'));
  assert.ok(!reviewEmptyMarkup(true, true).includes('18억'));
  const summary = reviewSummaryMarkup({ total: 10, attention: 3, waiting: 2, details: 1 });
  assert.ok(summary.includes('조회한 소명'));
  assert.ok(summary.includes('설명·숫자 연결'));
  assert.ok(summary.includes('추가 연결 필요'));
  assert.ok(!summary.includes('신뢰도'));
  assert.ok(!summary.includes('억'));
}
test('조회 전 상태와 목록 범위를 명확히 안내하고 상태 건수만 요약한다', loadingAndEmptyStates);

/**
 * 선택 근거에 연결된 최신 답변을 주 판단으로 표시하되 이전 판정과 분리한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 최신 판단 미표시·출처 혼동. Side Effects: 없음.
 */
function latestAnswerIsProminent() {
  const item = fixture();
  const html = reviewDetailMarkup(item, { answer: '이번 요청에서 확인한 내용입니다. <script>bad()</script>' });
  assert.ok(html.includes('이번 Agent 검토 · 담당자 확인 전'));
  assert.ok(html.includes('이번 요청에서 확인한 내용입니다. &lt;script&gt;'));
  assert.ok(html.includes('기존 추적 판정'));
  assert.ok(html.includes(item.assessment.text));
  assert.ok(!html.includes('<script>'));
  item.balance.scopeNote = '<검증 기준을 확인하세요>';
  assert.ok(reviewDetailMarkup(item).includes('&lt;검증 기준을 확인하세요&gt;'));
  const original = reviewDetailMarkup(item);
  assert.ok(!original.includes('이번 Agent 검토'));
}
test('현재 사건을 인용한 최신 Agent 답변과 기존 추적 판정을 구분한다', latestAnswerIsProminent);

/**
 * 같은 원문·대상 월·검토 의견의 연결을 제시하되 자료 연결만으로 인과를 단정하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 근거 연결·역할 오인. Side Effects: 없음.
 */
function linkedEvidenceIsTraceable() {
  const item = fixture();
  item.planningNotes = [{ text: '9월 회신의 정산 일정을 다시 확인합니다.', explanationId: 'exp-9', evidenceId: 'ev-detail', month: '2026-09', orgName: '미디어사업부' }];
  item.months[0].masterId = 'month-master-9'; item.months[0].masterSeq = 2;
  const html = reviewDetailMarkup(item);
  assert.ok(html.includes('조직 설명 · 월별 숫자 · 기획 의견이 같은 소명으로 이어져 있어요.'));
  assert.ok(html.indexOf('<h3>조직의 설명</h3>') < html.indexOf('<h3>연결한 숫자</h3>'));
  assert.ok(html.indexOf('<h3>연결한 숫자</h3>') < html.indexOf('<h3>기획팀 확인</h3>'));
  assert.ok(html.includes('같은 소명에 달린 검토 의견'));
  assert.ok(html.includes('소명 식별자가 같고'));
  assert.ok(html.includes('원문과 월별 자료'));
  assert.ok(html.includes('각 월의 확정본 또는 추정 자료'));
  assert.ok(html.includes('1개 월에 원천 기준본 정보'));
  assert.ok(!html.includes('exp-9'));
  assert.ok(!html.includes('month-master-9'));
  assert.ok(!html.includes('신뢰도'));
  const unlinked = fixture(); unlinked.planningNotes = [{ text: '다른 건 검토입니다.', explanationId: 'exp-other', evidenceId: 'ev-detail' }];
  const partialHtml = reviewDetailMarkup(unlinked);
  assert.ok(!partialHtml.includes('세 자료 연결'));
  assert.ok(!partialHtml.includes('다른 건 검토입니다.'));
  assert.ok(partialHtml.includes('같은 소명의 검토 의견 미연결'));
  const summary = reviewSummaryMarkup({ total: 2 }, [item, unlinked]);
  assert.ok(summary.includes('data-kind="numbers"><span>설명·숫자 연결</span><strong class="num">2'));
  assert.ok(summary.includes('data-kind="planning"><span>기획 검토까지 연결</span><strong class="num">1'));
  assert.ok(summary.includes('data-kind="pending"><span>추가 연결 필요</span><strong class="num">1'));
}
test('소명 원문·대상 월·실제 기획 의견의 연결을 근거별로 제시한다', linkedEvidenceIsTraceable);

/**
 * 월·조직·실제 출처가 다르면 같은 자료가 연결된 것처럼 표시하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 미연결 자료의 연결 완료 표시. Side Effects: 없음.
 */
function mismatchedEvidenceStaysUnlinked() {
  const wrongMonth = fixture(); wrongMonth.claims[0].month = '2026-08';
  const wrongOrg = fixture(); wrongOrg.claims[0].orgName = '다른사업부';
  const noDetailSource = fixture(); noDetailSource.detailEvidenceId = 'not-observed';
  const noClaimSource = fixture(); noClaimSource.claims[0].evidenceId = 'not-observed';
  const noClaimId = fixture(); delete noClaimId.claims[0].explanationId;
  for (const item of [wrongMonth, wrongOrg, noDetailSource, noClaimSource, noClaimId]) {
    const html = reviewDetailMarkup(item);
    assert.ok(!html.includes('소명 대상 월과 일치'));
    assert.ok(!html.includes('세 자료 연결'));
    assert.ok(html.includes('대상 월 자료 미연결'));
  }
  const noNoteSource = fixture(); noNoteSource.planningNotes = [{ text: '근거가 없는 검토', explanationId: 'exp-9', evidenceId: 'not-observed' }];
  assert.ok(!reviewDetailMarkup(noNoteSource).includes('근거가 없는 검토'));
  const wrongNoteMonth = fixture(); wrongNoteMonth.planningNotes = [{ text: '월이 다른 검토', explanationId: 'exp-9', evidenceId: 'ev-detail', month: '2026-08' }];
  assert.ok(!reviewDetailMarkup(wrongNoteMonth).includes('월이 다른 검토'));
}
test('실제 조회 출처·대상 월·조직·소명 식별자의 대응을 확인한다', mismatchedEvidenceStaysUnlinked);

/**
 * 화면 금액의 반올림과 조직·검토 원문의 보존이 서로 영향을 주지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError: 원문 변조 또는 소수점 금액 노출. Side Effects: 없음.
 */
function roundedAmountsPreserveQuotes() {
  const item = fixture();
  item.claims[0].text = '정산 예정액은 2.5억 원입니다.';
  item.planningNotes = [{ text: '2.5억 원의 산출 근거를 확인합니다.', explanationId: 'exp-9', evidenceId: 'ev-detail' }];
  item.months[0].actualWon = '8250000000';
  const html = reviewDetailMarkup(item);
  assert.ok(html.includes('정산 예정액은 2.5억 원입니다.'));
  assert.ok(html.includes('2.5억 원의 산출 근거를 확인합니다.'));
  assert.ok(html.includes('약 83억 원'));
  assert.ok(!html.includes('82.5억 원'));
  assert.ok(!html.includes('억 원억 원'));
}
test('표시 금액은 정수로 읽고 인용한 조직·기획 원문은 보존한다', roundedAmountsPreserveQuotes);
