import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, formatEok, validateAnalysis, evidenceCards, evidenceFacts, evidenceQuotes, constraintLabels, filterEvidence } from './presentation.js';

/**
 * 화면에서만 소수를 숨기면서 큰 금액의 정수부를 정확히 유지하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function exactDecimalDisplay() {
  assert.equal(formatEok('9007199254740993.1250'), '약 9,007,199,254,740,993');
  assert.equal(formatEok('30.5000', true), '약 +31');
  assert.equal(formatEok('-0.0000', true), '0');
  assert.equal(formatEok(null), '—');
  assert.equal(formatEok('not-a-number'), '—');
  assert.equal(formatEok('Infinity'), '—');
}
test('미확인 금액을 0으로 바꾸지 않고 큰 십진수 금액을 정수 표시한다', exactDecimalDisplay);

/**
 * 근거 API 값이 HTML 실행 지점으로 들어가지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function evidenceInjectionIsEscaped() {
  const malicious = '<img src=x onerror="alert(1)">';
  const html = evidenceCards([{ id: 'e1', label: malicious, tool: 'tool', data: { note: '</pre><script>alert(1)</script>' }, source: { path: malicious, params: { x: '" onmouseover="x' } }, capturedAt: '<svg/onload=x>' }]);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<svg/onload'));
  assert.ok(html.includes('&lt;img'));
  assert.equal(escapeHtml('"\'&<>'), '&quot;&#39;&amp;&lt;&gt;');
}
test('조직 근거·출처·JSON 원문을 HTML로 실행하지 않는다', evidenceInjectionIsEscaped);

/**
 * 누락된 분석 숫자가 가상 값으로 대체되지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function incompleteAnalysisIsRejected() {
  const analysis = { id: 'a1', revision: 1, basis: {}, goal: {}, metrics: { currentEok: '920', gapEok: '150', projectedEok: '920', residualEok: '150', gainEok: '0', salesEok: '0', salesGainEok: '0', costEok: '0' }, candidates: [], scenarios: [], evidence: [], warnings: [] };
  assert.equal(validateAnalysis(analysis), analysis);
  const invalid = structuredClone(analysis); invalid.metrics.currentEok = null;
  assert.throws(assertInvalid);
  /**
   * 금액이 빠진 분석을 검증기에 전달한다.
   * Args: 없음. Returns: 없음. Raises: 계약 오류. Side Effects: 없음.
   */
  function assertInvalid() { validateAnalysis(invalid); }
  assert.deepEqual(constraintLabels({ protectPeople: true, protectRD: false }), ['인력 감축 제외']);
}
test('서버 계산 금액 누락을 오류로 처리하고 보호 조건을 정확히 표시한다', incompleteAnalysisIsRejected);

/**
 * 수치 단위를 재계산하지 않고 조직·소명·출처를 함께 읽을 수 있는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function structuredEvidenceRemainsExact() {
  const evidence = { id: 'e1', label: '조직 소명', facts: [{ subject: '미디어사업부', label: '소명 대상 차액', value: '-1800000000', display: '-18억 원' }], quotes: [{ organizationName: '미디어사업부', text: '정산이 다음 달로 이연되었습니다. <script>evil()</script>' }], data: { raw: 123456 }, source: { path: '/report/explanations' } };
  const html = evidenceCards([evidence]);
  assert.ok(html.includes('소명 대상 차액')); assert.ok(html.includes('-18억 원'));
  assert.ok(html.includes('실제 소명 원문')); assert.ok(html.includes('&lt;script&gt;evil()'));
  assert.ok(!html.includes('<script>')); assert.ok(html.indexOf('-18억 원') < html.indexOf('원본 데이터'));
  assert.deepEqual(filterEvidence([evidence], '미디어'), [evidence]);
  assert.deepEqual(filterEvidence([evidence], '이연'), [evidence]);
  assert.deepEqual(filterEvidence([evidence], '없는 조직'), []);
  const mixed = structuredClone(evidence);
  mixed.facts.unshift({ subject: '다른 조직', label: '영업이익', display: '5억 원' });
  mixed.quotes.unshift({ organizationName: '다른 조직', text: '별도의 소명 원문' });
  const narrowed = evidenceCards([mixed], '미디어');
  assert.ok(narrowed.includes('-18억 원')); assert.ok(narrowed.includes('정산이 다음 달'));
  assert.ok(!narrowed.includes('다른 조직'));
}
test('서버 수치와 조직별 소명을 원문 JSON보다 먼저 표시하고 확보한 근거에서 검색한다', structuredEvidenceRemainsExact);

/**
 * 구조화 수치의 표시만 바꾸고 소명·원본 데이터의 정확한 문자열을 보존한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 표시 정수화 또는 원문 보존 실패. Side Effects: 없음.
 */
function compactEvidenceKeepsSources() {
  const fact = { subject: '미디어사업부', label: '계획 차이', value: '-1850000000', unit: 'WON', display: '-18.5억 원' };
  const quote = { organizationName: '미디어사업부', text: '18.5억 원의 정산이 10월로 이연되었습니다.' };
  const evidence = { id: 'e1', label: '조직 소명', facts: [fact], quotes: [quote], data: { difference: '-1850000000', explanation: quote.text } };
  const before = structuredClone(evidence);
  const facts = evidenceFacts(evidence.facts);
  assert.ok(facts.includes('약 −19억 원'));
  assert.ok(!facts.includes('18.5'));
  assert.ok(evidenceQuotes(evidence.quotes).includes('18.5억 원'));
  const html = evidenceCards([evidence]);
  assert.ok(html.includes('약 −19억 원'));
  assert.ok(html.includes('-1850000000'));
  assert.deepEqual(evidence, before);
}
test('화면 수치는 정수로 보여주고 소명 원문·서버 원값은 그대로 남긴다', compactEvidenceKeepsSources);

/**
 * 선택 기준의 정확한 월별 금액과 버전 및 소명 조회 상태를 확인한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError 월·버전·금액·소명 상태가 근거와 다르거나 잘못된 범위가 표시될 때.
 * Side Effects: 메모리 마크업만 검증한다.
 */
function timelineEvidenceKeepsBasisAndUnavailableReason() {
  const basis = { id: '1', year: 2026, month: 11, label: '11월 이전 확정본' };
  const evidence = { tool: 'monthly_timeline', label: '월별 손익',
    source: { path: '/api/dashboard/timeline', params: { masterId: '1', year: 2026 } },
    data: { basis, period: 'MONTHLY_SERIES', unit: 'KRW', explanationScope: { status: 'UNAVAILABLE', acceptedCount: null }, months: [
      { month: 11, status: 'AVAILABLE', basis, planSource: { year: 2026, fromMonth: 11, toMonth: 11, label: '승인 계획' },
        company: { planWon: '2030000000', actualWon: '1610000000.25', gapWon: '-419999999.75' } },
      { month: 12, status: 'AFTER_BASIS' },
    ] } };
  const visible = evidenceCards([evidence]).split('<details class="evidence-source">')[0];
  assert.match(visible, /11월 이전 확정본<br>승인 계획/);
  assert.match(visible, /2030000000.*1610000000\.25.*-419999999\.75/);
  assert.match(visible, /12월.*기준월 이후/);
  assert.match(visible, /기준월 수락 소명 조회 미확인/);
  assert.doesNotMatch(visible, /수락 소명 0건/);
  evidence.data.months[0].basis = { ...basis, id: '2', label: '다른 확정본' };
  assert.doesNotMatch(evidenceCards([evidence]).split('<details class="evidence-source">')[0], /다른 확정본|1610000000/);
}
test('월별 채팅 근거에 선택 확정본과 원 단위 금액을 표시하고 다른 버전은 가린다', timelineEvidenceKeepsBasisAndUnavailableReason);
