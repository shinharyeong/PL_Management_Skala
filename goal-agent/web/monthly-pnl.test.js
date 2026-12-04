import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyPnlReport, monthlyPnlMarkup, monthlyPnlAnswer, exactWon } from './monthly-pnl.js';
import { validateAnalysis } from './presentation.js';

/**
 * 같은 비교에 연결된 두 조직의 메모리 검증 자료를 만든다.
 * Args: 없음. Returns: 현재 실행의 월간 관찰을 가진 조회 분석.
 * Raises: 없음. Side Effects: 없음. 실제 자료나 파일을 생성하지 않는다.
 */
function analysisFixture() {
  const basis = { id: '7', year: 2026, month: 10, label: '선택 확정본' };
  const row = { organization: { id: '2', name: '합성 조직 B' }, rank: 1, planWon: '1000000000.000002', actualWon: '1.000001', gapWon: '-999999999.000001', comparisonKey: '7:2:2026-10:ACTUAL_VS_PLAN', explanationStatus: 'AVAILABLE', acceptedCount: 1, reviewingCount: 0, reviewing: [], explanations: [] };
  row.explanations = [{ explanationId: '88', organization: row.organization, item: '매출', gapAmount: '-990000000', answer: '<script>납품 시점 변경</script>', comparisonKey: row.comparisonKey, comparison: 'ACTUAL_VS_PLAN', year: 2026, month: 10 }];
  const data = { basis, period: 'MONTH', unit: 'KRW', comparison: 'ACTUAL_VS_PLAN', rankingStatus: 'COMPLETE', planSource: { label: '확정 승인 계획', system: '경영팀을 부탁해', year: 2026, fromMonth: 10, toMonth: 10, path: '/api/v1/home/divisions', amountDerivation: 'ACTUAL_MINUS_BACKEND_DIFFERENCE' },
    organizations: [row, { ...row, organization: { id: '1', name: '합성 조직 A' }, rank: 2, planWon: '0', actualWon: '9007199254740993.000001', gapWon: '9007199254740993.000001', comparisonKey: '7:1:2026-10:ACTUAL_VS_PLAN', explanationStatus: 'NONE_IN_THRESHOLD_SCOPE', acceptedCount: 0, explanations: [] }],
    worstUnderperformance: { organizationId: '2', gapWon: row.gapWon, rank: 1 }, explanationScope: { status: 'AVAILABLE', scope: 'THRESHOLD_EXCEEDED_ACCEPTED' } };
  return { id: 'analysis-a', revision: 1, mode: 'PNL_QUERY', goal: null, metrics: null, basis, scenarios: [], candidates: [], warnings: [], monthlyPnlEvidenceId: 'month-1', evidence: [{ id: 'month-1', tool: 'monthly_pnl', data }] };
}

/**
 * 서버의 부호·소수·순위와 최다 미달 선정이 HTML에 그대로 표시되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용.
 */
test('monthly report keeps backend order and exact signed amounts without sorting or goal invention', function serverOrder() {
  const analysis = analysisFixture(), before = JSON.stringify(analysis);
  assert.equal(validateAnalysis(analysis), analysis);
  const report = monthlyPnlReport(analysis), html = monthlyPnlMarkup(report, '2');
  assert.deepEqual(report.organizations.map(row => row.organization.id), ['2', '1']);
  assert.equal(report.worstRow.organization.id, '2');
  assert.ok(html.indexOf('data-monthly-org="2"') < html.indexOf('data-monthly-org="1"'));
  assert.match(html, /-999,999,999\.000001원/);
  assert.match(html, /9,007,199,254,740,993\.000001/);
  assert.match(html, /2026년 10월/);
  assert.match(html, /계획액은 기존 API의 실적액과 계획 대비 차액으로 서버에서 복원/);
  assert.match(html, /&lt;script&gt;납품 시점 변경&lt;\/script&gt;/);
  assert.ok(!html.includes('<script>납품'));
  assert.equal(JSON.stringify(analysis), before);
});

/**
 * 기준·실행이 다른 관찰이나 잘못 연결된 최다 미달 항목은 표시하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용.
 */
test('monthly report rejects stale master, stale run and mismatched worst-row identity', function staleBasis() {
  const analysis = analysisFixture();
  assert.equal(monthlyPnlReport({ ...analysis, monthlyPnlEvidenceId: null }), null);
  assert.equal(monthlyPnlReport({ ...analysis, basis: { ...analysis.basis, id: '8' } }), null);
  analysis.evidence[0].data.worstUnderperformance.gapWon = '-1';
  assert.equal(monthlyPnlReport(analysis), null);
});

/**
 * 임계값 범위 소명 부재·조회 실패·계획 누락을 정상 영 값으로 대신하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용.
 */
test('missing accepted explanations and unavailable comparisons remain explicit', function missingData() {
  const analysis = analysisFixture();
  assert.match(monthlyPnlMarkup(monthlyPnlReport(analysis), '1'), /전체 소명의 부재를 뜻하지 않습니다/);
  const data = analysis.evidence[0].data;
  data.rankingStatus = 'PARTIAL'; data.worstUnderperformance = null;
  data.organizations = data.organizations.map(row => ({ ...row, rank: null, planWon: null, gapWon: null, explanationStatus: 'UNAVAILABLE', explanations: [], acceptedCount: null }));
  data.explanationScope = { status: 'UNAVAILABLE', message: '선택 확정본의 수락 소명 조회 불가' };
  const html = monthlyPnlMarkup(monthlyPnlReport(analysis), '2');
  assert.match(html, /최다 미달 조직을 확정할 수 없습니다/);
  assert.match(html, /선택 확정본의 수락 소명 조회 불가/);
  assert.ok(!html.includes('미달한 조직이 없습니다'));
  assert.equal(exactWon(null), '—'); assert.equal(exactWon('0', true), '0');
  assert.equal(exactWon('0.0001', true), '+0.0001'); assert.equal(exactWon(1200), '—');
});

/**
 * 다른 조직·기간·비교에 속한 소명을 선택 조직의 상세에 섞지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용.
 */
test('organization detail only shows matching accepted comparison evidence', function comparisonIdentity() {
  const analysis = analysisFixture();
  analysis.evidence[0].data.organizations[0].explanations[0].comparison = 'ESTIMATE_VS_PLAN';
  const html = monthlyPnlMarkup(monthlyPnlReport(analysis), '2');
  assert.ok(!html.includes('납품 시점 변경'));
  assert.match(html, /기준 연결을 확인하지 못했습니다/);
  assert.throws(() => validateAnalysis({ ...analysis, metrics: {} }), /손익 조회와 목표 계산/);
});

/**
 * 대화의 첫 답변이 실제 차액의 자릿수를 유지하고 계획 누락을 분명히 표시하는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용.
 */
test('chat answer states the verified difference or the missing plan without rounding', function exactChatAnswer() {
  const analysis = analysisFixture();
  const data = analysis.evidence[0].data;
  assert.match(monthlyPnlAnswer(monthlyPnlReport(analysis)), /가장 크게 미달한 조직은 합성 조직 B.*999,999,999\.000001원.*수락 소명이 1건/);
  data.rankingStatus = 'PARTIAL'; data.worstUnderperformance = null; data.planSource.status = 'UNAVAILABLE';
  data.organizations = data.organizations.map(row => ({ ...row, rank: null, planWon: null, gapWon: null }));
  data.total = { op: '1234500000' };
  assert.match(monthlyPnlAnswer(monthlyPnlReport(analysis)), /1,234,500,000원입니다.*승인 계획 비교값이 없어 차액과 미달 순위를 확인할 수 없습니다/);
});
