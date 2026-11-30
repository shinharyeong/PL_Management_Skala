import test from 'node:test'
import assert from 'node:assert/strict'
import { financialReport } from './decision-finance-report.js'

/** 실제 자료를 사용하지 않는 고정 보고서 기준을 만든다.
 * Args: 없음. Returns: 합성 기준. Raises: 없음. Side Effects: 없음.
 */
function context() { return { masterId: '7', year: 2026, baseMonth: 10, analysisId: null, revision: null } }

/** 읽기 도구의 합성 원장을 만든다.
 * Args: tool 도구명, data 반환값, id 관찰 ID. Returns: 성공 관찰. Raises: 없음. Side Effects: 없음.
 */
function observation(tool, data, id = tool) { return { id, tool, status: 'SUCCESS', basis: context(), data } }

/** 합성 관찰만으로 표시 모델을 호출한다.
 * Args: observations 합성 원장. Returns: 표시 모델. Raises: 없음. Side Effects: 없음.
 */
function report(observations) { return financialReport({ context: context(), observations }) }

/** 전사 손익 계약의 합성 값을 만든다.
 * Args: 없음. Returns: 정밀 원 금액과 비교값. Raises: 없음. Side Effects: 없음.
 */
function company() { return { dataStatus: 'CONFIRMED', kpis: [{ key: 'REVENUE', actual: '200000000000', vsPlanAmount: '0' }, { key: 'COST', actual: '90000000000', vsPlanAmount: '2000000000' }, { key: 'OP', actual: '110000000000.000001', vsPlanAmount: '-2000000000' }], rows: [], summary: { metrics: [{ key: 'COST', favorability: 'UNFAVORABLE' }, { key: 'OP', favorability: 'UNFAVORABLE' }] } } }

/** 조직·항목 연간 비교의 합성 행을 만든다.
 * Args: id 항목, impact 이익 영향. Returns: 원문 근거. Raises: 없음. Side Effects: 없음.
 */
function item(id, impact) { return { refId: `pnl-1-${id}`, kind: 'PNL', organizationId: '1', label: `합성 조직 · 항목 ${id}`, facts: { reportItemId: id, kind: 'COST', forecastWon: '1000000000', planWon: '900000000', varianceWon: '100000000', profitImpactWon: impact, sourceSubmissionIds: ['90'], comparison: 'SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK' } } }

/** 상세 도구의 합성 범위와 페이지를 만든다.
 * Args: rows 항목. Returns: 상세 계약. Raises: 없음. Side Effects: 없음.
 */
function items(rows) { return { period: 'YEAR', year: 2026, baseMonth: 10, unit: 'KRW', comparison: 'SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK', availableCount: 8, items: rows, hasMore: true } }

/** 목표 비교 없이 전사 손익 조회의 세 지표가 정밀 원값으로 연결되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('company figures are available without goal and do not invent a plan total', function companyWithoutGoal() {
  const input = company(), before = JSON.stringify(input), result = report([observation('company_pnl', input)])
  assert.equal(result.company.status, 'READY')
  assert.deepEqual(result.company.metrics.map(value => value.key), ['OP', 'REVENUE', 'COST'])
  assert.equal(result.company.metrics[0].actualWon, '110000000000.000001')
  assert.equal(result.company.metrics[0].planDifferenceWon, '-2000000000')
  assert.equal(result.company.metrics[0].planWon, undefined)
  assert.equal(result.company.metrics[2].favorability, 'UNFAVORABLE')
  assert.equal(result.company.sourceObservationId, 'company_pnl')
  assert.equal(JSON.stringify(input), before)
})

/** 미조회·실패·빈 결과·형식 오류를 영 금액으로 바꾸지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('company state distinguishes absent failed empty and malformed results', function companyStates() {
  assert.equal(report([]).company.status, 'UNQUERIED')
  assert.equal(report([{ ...observation('company_pnl', {}), status: 'ERROR' }]).company.status, 'FAILED')
  assert.equal(report([observation('company_pnl', { kpis: [] })]).company.status, 'EMPTY')
  assert.equal(report([observation('company_pnl', {})]).company.status, 'INVALID')
  const input = company(); input.kpis[2].actual = 110000000000; input.kpis[2].vsPlanAmount = '1e8'
  const result = report([observation('company_pnl', input)])
  assert.equal(result.company.status, 'PARTIAL')
  assert.equal(result.company.metrics[0].actualWon, null)
  assert.equal(result.company.metrics[0].planDifferenceWon, null)
})

/** 월간·다른 기준·실패 금액이 연간 전망으로 섞이지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('monthly and stale observations cannot become annual financial metrics', function basisIsolation() {
  const stale = observation('company_pnl', company()); stale.basis.masterId = '8'
  assert.equal(report([stale, observation('monthly_pnl', { company: company() })]).company.status, 'UNQUERIED')
  assert.equal(report([observation('company_pnl', { ...company(), period: 'MONTH' })]).company.status, 'INVALID')
  const wrongYear = observation('company_pnl', company()); wrongYear.basis.year = 2025
  assert.equal(report([wrongYear]).company.metrics.length, 0)
})

/** 월간 실적의 전사 합계와 선택 조직을 구분하고 연간 지표로 승격하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('monthly pnl has a separate report section with whole-company and selected-organization scopes', function monthlyScope() {
  const monthly = { period: 'MONTH', unit: 'KRW', year: 2026, month: 10, companyScope: 'ALL_MASTER_ORGANIZATIONS', selectedOrganizationId: '1', company: company(), organizations: { summary: { scopeOrganizationCount: 1, rankedByOpPlanDifference: [{ organization: { id: '1', name: '선택 조직' }, actualWon: '100000000', planDifferenceWon: '-10000000' }] } } }
  const result = report([observation('monthly_pnl', monthly)])
  assert.equal(result.company.status, 'UNQUERIED')
  assert.equal(result.months[0].metrics[0].actualWon, '110000000000.000001')
  assert.equal(result.months[0].organizations[0].actualWon, '100000000')
  assert.equal(result.months[0].selectedOrganizationId, '1')
  assert.equal(result.months[0].organizationCount, 1)
  assert.equal(report([observation('monthly_pnl', { ...monthly, month: 9 })]).months.length, 0)
})

/** 항목 원값·원천·페이지 범위를 보존하며 이익 영향 절댓값을 정밀 비교한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('item comparison preserves its own plan basis and ranks precise impacts without summing', function itemBasis() {
  const input = items([item('1', '9007199254740993.000001'), item('2', '-9007199254740993.000002'), item('3', null)])
  const before = JSON.stringify(input), section = report([observation('report_item_breakdown', input)]).items[0]
  assert.deepEqual(section.rows.map(value => value.reportItemId), ['2', '1', '3'])
  assert.equal(section.rows[0].profitImpactWon, '-9007199254740993.000002')
  assert.deepEqual(section.rows[0].sourceSubmissionIds, ['90'])
  assert.equal(section.total, 8); assert.equal(section.hasMore, true)
  assert.equal(section.comparison, 'SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK')
  assert.equal(JSON.stringify(input), before)
  for (const change of [{ period: 'MONTH' }, { unit: 'MILLION' }, { year: 2025 }, { comparison: 'ACTUAL_VS_PLAN' }]) {
    assert.equal(report([observation('report_item_breakdown', { ...input, ...change })]).items.length, 0)
  }
})

/** 워터폴은 비용 구성 원금액을 유지하며 계획 차이나 잔액을 발명하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('waterfall is a composition with unmodified costs and source links', function waterfall() {
  const steps = [{ key: 'REVENUE', name: '매출', kind: 'TOTAL', amount: '1000000000' }, { key: 'COST', name: '영업비용', kind: 'DEDUCTION', amount: '1100000000' }, { key: 'OP', name: '영업이익', kind: 'TOTAL', amount: '-100000000' }]
  const section = report([observation('pnl_waterfall', { steps })]).waterfalls[0]
  assert.deepEqual(section.steps.map(value => value.amountWon), steps.map(value => value.amount))
  assert.equal(section.sourceObservationId, 'pnl_waterfall')
  assert.equal(section.steps[0].planDifferenceWon, undefined)
  assert.equal(report([observation('pnl_waterfall', { steps: [{ ...steps[0], amount: 1 }] })]).waterfalls.length, 0)
})

/** 소명의 실제 대상 월·비교 범위를 유지하고 이름만으로 연간 항목에 연결하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('monthly explanation remains related evidence rather than an annual variance cause', function explanationScope() {
  const data = { period: 'MONTH', unit: 'KRW', year: 2026, month: 10, itemYear: 2026, itemMonth: 11, hasApplicablePeriod: true, comparison: 'ESTIMATE_VS_PLAN', items: [{ explanationId: '88', organization: { id: '1', name: '합성 조직' }, item: '일반광고비', gapAmount: '200000000', answer: '캠페인 시점 조정' }] }
  const section = report([observation('explanation_overview', data)]).explanations[0]
  assert.equal(section.month, 11)
  assert.equal(section.comparisonLabel, '추정 · 계획 대비')
  assert.equal(section.reportItemId, null)
  assert.equal(section.profitImpactWon, undefined)
  assert.equal(section.sourceObservationId, 'explanation_overview')
  assert.equal(report([observation('explanation_overview', { ...data, hasApplicablePeriod: false })]).explanations.length, 0)
})

/** 별도 소명 현황으로 같은 회신을 읽어도 실제 원천 식별자와 과거 검토 여부를 잃지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('overview enriches an approved explanation without erasing source identity or inactive status', function explanationIdentity() {
  const approved = observation('approved_explanations', { items: [{ refId: 'explanation-88', kind: 'APPROVED_EXPLANATION', organizationId: '1', label: '합성 조직 · 광고', text: '집행 시점 조정', facts: { explanationId: '88', reportItemId: '8', submissionId: '53', year: 2026, month: 10, scenario: 'ACTUAL', active: false } }] })
  const overview = observation('explanation_overview', { period: 'MONTH', unit: 'KRW', year: 2026, month: 10, itemYear: 2026, itemMonth: 10, hasApplicablePeriod: true, comparison: 'ACTUAL_VS_PLAN', items: [{ explanationId: '88', organization: { id: '1', name: '합성 조직' }, item: '광고', answer: '집행 시점 조정' }] })
  for (const observations of [[approved, overview], [overview, approved]]) {
    const rows = report(observations).explanations
    assert.equal(rows.length, 1)
    assert.equal(rows[0].reportItemId, '8'); assert.equal(rows[0].submissionId, '53')
    assert.equal(rows[0].active, false)
    assert.equal(rows[0].identitySourceObservationId, 'approved_explanations')
    assert.equal(rows[0].sourceObservationId, 'explanation_overview')
  }
})
