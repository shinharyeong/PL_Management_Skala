import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyReportMarkup } from './monthly-report-view.js';

/**
 * 같은 확정본의 손익·조직·수락 원문을 가진 보고 응답을 만든다.
 * Args: 없음. Returns: 메모리 합성 응답. Raises: 없음. Side Effects: 없음.
 */
function fixture() {
  const basis = { id: '35', year: 2026, month: 10, label: '검증 확정본' };
  const organization = { id: '3', name: '검증 조직 A' };
  const comparisonKey = '35:2026:10:3:ACTUAL_VS_PLAN';
  const item = { explanationId: '701', organization, comparisonKey, year: 2026, month: 10,
    comparison: 'ACTUAL_VS_PLAN', item: '자문비', gapAmount: '1300000000', answer: '검증용 일회성 계약 비용입니다.' };
  const monthly = { basis: { ...basis }, period: 'MONTH', unit: 'KRW', comparison: 'ACTUAL_VS_PLAN',
    planSource: { status: 'AVAILABLE', year: 2026, fromMonth: 10, toMonth: 10, label: '승인 계획',
      path: '/api/v1/home/divisions', submissionId: null }, rankingStatus: 'COMPLETE',
    company: { kpis: [{ key: 'REVENUE', actual: '9007199254740993.000001' }, { key: 'COST', actual: '0' }, { key: 'OP', actual: '-1300000000' }] },
    total: { op: '-1300000000' }, explanationScope: { status: 'AVAILABLE' },
    organizations: [
      { organization, comparisonKey, actualWon: '-1000000000', planWon: '300000000', gapWon: '-1300000000', rank: 1,
        explanations: [item], reviewing: [], acceptedCount: 1, explanationStatus: 'AVAILABLE' },
      { organization: { id: '2', name: '검증 조직 B' }, comparisonKey: '35:2026:10:2:ACTUAL_VS_PLAN', actualWon: '0', planWon: '0', gapWon: '0', rank: 2,
        explanations: [], reviewing: [], acceptedCount: 0, explanationStatus: 'NONE_IN_THRESHOLD_SCOPE' }
    ], worstUnderperformance: { organizationId: '3', gapWon: '-1300000000', rank: 1 }
  };
  const evidence = { id: 'ev-monthly', tool: 'monthly_pnl', capturedAt: '2026-12-03T00:00:00Z', data: monthly,
    source: { path: '/api/v1/home/divisions', params: { masterId: '35', year: 2026, month: 10, period: 'MONTH' } } };
  return { kind: 'MONTHLY_REPORT', basis: { ...basis }, monthly, evidenceId: evidence.id,
    generatedAt: '2026-12-03T00:01:00Z', flashText: '[검토용 메일 초안] 확인된 수치를 보고합니다. 발송 전입니다.',
    interpretation: '수락 소명의 발생 기간과 현재 전망 반영 여부를 확인합니다.', limitations: ['계획 제출본 ID 미제공'],
    analysis: { basis: { ...basis }, evidence: [evidence], monthlyPnlEvidenceId: evidence.id } };
}

/**
 * 세 장 구성과 원 단위 정밀도·음수·실제 0 및 서버 순서를 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패. Side Effects: 메모리 렌더링.
 */
test('세 장 보고는 정확한 금액과 서버 순서·부호를 보존한다', function exactReport() {
  const html = monthlyReportMarkup(fixture());
  assert.equal((html.match(/data-report-page="[123]"/g) || []).length, 3);
  assert.match(html, /title="9,007,199,254,740,993\.000001원"/);
  assert.match(html, /data-sign="negative"/);
  assert.match(html, /data-zero="true"/);
  assert.match(html, /title="0원"/);
  assert.ok(html.indexOf('data-report-org="3"') < html.indexOf('data-report-org="2"'));
  assert.match(html, /가장 크게 미달한 조직은 검증 조직 A/);
  assert.match(html, /계획 제출본.*ID 미제공/s);
  assert.match(html, /id="monthlyFlashText" readonly/);
});

/**
 * 계획값과 실적의 결측이 0 또는 미달 없음으로 바뀌지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패. Side Effects: 합성 응답 편집.
 */
test('계획 결측과 실적 0을 구분하고 미달 순위를 확정하지 않는다', function missingPlan() {
  const report = fixture();
  report.monthly.planSource.status = 'UNAVAILABLE'; report.monthly.rankingStatus = 'PARTIAL';
  report.monthly.worstUnderperformance = null;
  for (const row of report.monthly.organizations) { row.planWon = null; row.gapWon = null; row.rank = null; }
  report.monthly.company.kpis[0].actual = null;
  const html = monthlyReportMarkup(report);
  assert.match(html, /승인 계획 비교값이 없어/);
  assert.match(html, /최대 미달 조직을 확정할 수 없습니다/);
  assert.match(html, /data-kpi="REVENUE"[^]*?미제공/);
  assert.doesNotMatch(html, /미달한 조직은 없습니다/);
  assert.match(html, /title="0원"/);
});

/**
 * 보고 본문·선택 기준·출처가 다른 경우 표시를 중단한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패. Side Effects: 메모리 객체만 변경.
 */
test('기준·기간·출처·본문이 다른 보고서는 표시하지 않는다', function rejectMixedBasis() {
  const cases = [
    report => { report.basis.id = '34'; },
    report => { report.monthly.basis.month = 9; },
    report => { report.monthly.period = 'YEAR'; },
    report => { report.analysis.monthlyPnlEvidenceId = 'ev-other'; },
    report => { report.analysis.evidence[0].source.params.masterId = '34'; },
    report => { report.monthly = structuredClone(report.monthly); report.monthly.organizations[0].actualWon = '999'; }
  ];
  for (const mutate of cases) {
    const report = fixture(); mutate(report); assert.equal(monthlyReportMarkup(report), '');
  }
});

/**
 * 원문·해석·메일·조직명을 실행 가능한 태그나 속성으로 만들지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패. Side Effects: 메모리 렌더링.
 */
test('소명과 보고 문구를 HTML로 실행하지 않는다', function escaping() {
  const report = fixture();
  report.monthly.organizations[0].organization.name = '<img src=x onerror=alert(1)>';
  report.monthly.organizations[0].explanations[0].answer = '</blockquote><script>bad()</script>';
  report.flashText = '</textarea><script>bad()</script>';
  report.interpretation = '<svg onload=bad()>해석</svg>';
  const html = monthlyReportMarkup(report);
  assert.doesNotMatch(html, /<script>|<img src=|<svg onload=/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;\/textarea&gt;/);
});

/**
 * 후속조치 버튼이 같은 기준의 실제 소명과 조직 ID를 보존하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패. Side Effects: 메모리 렌더링.
 */
test('같은 비교의 원문만 후속조치로 연결한다', function exactCaseLinks() {
  const report = fixture();
  let html = monthlyReportMarkup(report);
  assert.match(html, /data-report-followup="701" data-report-organization="3"/);
  assert.match(html, /항목 차액과 조직 전체 영업이익 차이는 별도/);
  report.monthly.organizations[0].explanations[0].year = 2025;
  html = monthlyReportMarkup(report);
  assert.doesNotMatch(html, /data-report-followup=/);
  assert.doesNotMatch(html, /검증용 일회성 계약 비용입니다/);
});

/**
 * 소명 조회 실패를 조회 성공 후 0건으로 표현하지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패. Side Effects: 합성 응답 편집.
 */
test('소명 조회 불가와 범위 내 빈 결과를 구분한다', function unavailableExplanations() {
  const report = fixture();
  report.monthly.explanationScope = { status: 'UNAVAILABLE', message: '선택 확정본의 소명을 조회하지 못했습니다.' };
  const html = monthlyReportMarkup(report);
  assert.match(html, /수락 소명 조회 결과는 미확인/);
  assert.doesNotMatch(html, /수락 소명 0건/);
  assert.doesNotMatch(html, /data-report-followup=/);
});
