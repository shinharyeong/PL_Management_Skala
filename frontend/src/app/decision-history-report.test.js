import test from 'node:test'
import assert from 'node:assert/strict'
import { historicalExplanationRows, historicalFinancialSection } from './decision-history-report.js'
import { financialReport } from './decision-finance-report.js'
import { reportIssues } from './decision-report-issues.js'

const context = { masterId: '31', year: 2026, baseMonth: 12, analysisId: null, revision: null }

/** 원문 수정본과 기획 검토 메모를 포함한 합성 역사 조회를 만든다.
 * Args: 없음. Returns: 실제 도구 계약을 따르는 관찰. Raises: 없음. Side Effects: 메모리만 사용.
 */
function history() {
  return { id: 'history', tool: 'historical_explanations', status: 'SUCCESS', basis: { ...context }, data: {
    scope: 'FIXED_MASTER_ORGANIZATIONS_HISTORY', scopeKey: 'history:31:2024-2025', basisMasterId: '31', unit: 'KRW',
    knowledgeAsOf: '2026-11-30T00:00:00Z', fromMonth: '2024-01', toMonth: '2025-12', periods: [], complete: true,
    total: 3, returned: 1, offset: 0, limit: 1, hasMore: true, nextOffset: 1, items: [{
      explanationId: '501', organizationId: '2', organizationName: '미디어사업부', reportItemId: '8', itemName: '제휴상품',
      sourceSubmissionId: '123', itemYear: 2024, itemMonth: 12, scenario: 'ACTUAL', verdict: 'ACCEPTED', active: false,
      isLatestSubmission: false, submissionSeq: 1, answer: '정산 9억이 다음 해로 이연됐습니다.', reviewNote: '다음 해 1월 정산표와 대조 필요',
      reviewerName: '검토 담당', reviewerRole: 'PLANNER',
    }] } }
}

/** 월별 마스터와 별도 관리되는 연간계획 원천·이전 확정 버전의 대역을 만든다.
 * Args: 없음. Returns: 연간계획 소명 관찰. Raises: 없음. Side Effects: 메모리만 사용.
 */
function annualHistory() {
  const source = history()
  source.data.sourceType = 'ANNUAL_PLAN'; source.data.scopeKey += ':ANNUAL_PLAN'
  source.data.annualPeriods = [2024, 2025].map(year => ({ year, masterId: String(year - 2012), seq: 3,
    organizationCount: 10, expectedOrganizationCount: 10, complete: true, status: 'AVAILABLE' }))
  Object.assign(source.data.items[0], { scenario: 'PLAN', sourceMasterType: 'ANNUAL_PLAN', sourceYear: 2024,
    sourceMasterIds: ['11', '12'], sourceMasterSeqs: [2, 3], answer: '제휴상품의 연간 계획을 계약 예정 물량으로 산정했습니다.' })
  return source
}

/** 연간 계획 소명은 실제 인용을 통해 연결하되 월별 최신·수정본 라벨을 붙이지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('annual plan evidence keeps its own year and confirmed master revisions without monthly actual labels', function annualPlanSources() {
  const source = annualHistory(), before = JSON.stringify(source)
  const row = historicalExplanationRows(source, context)[0]
  assert.equal(row.sourceMasterType, 'ANNUAL_PLAN'); assert.equal(row.sourceYear, 2024)
  assert.deepEqual(row.sourceMasterIds, ['11', '12']); assert.deepEqual(row.sourceMasterSeqs, [2, 3])
  assert.equal(row.provenanceLabel, '2024년 연간계획 확정본 · 확정 2·3차 · 원천 ID 11, 12')
  assert.equal(row.comparisonLabel, '연간 계획에 대한 회신 · 실적 소명과 구분')
  assert.equal(row.isLatestSubmission, undefined)
  const findings = [{ id: 'fact', kind: 'FACT', citations: [{ observationId: source.id, path: '/data/items/0/answer' }] }]
  const definitions = [{ id: 'issue', title: '계획 가정 확인', factFindingIds: ['fact'], opinionFindingId: null, explanationIds: ['501'] }]
  assert.equal(reportIssues(definitions, findings, [source], context)[0].explanations[0].sourceYear, 2024)
  findings[0].citations[0].path = '/data/items/0/sourceMasterIds/0'
  assert.equal(reportIssues(definitions, findings, [source], context), null)
  assert.equal(JSON.stringify(source), before)

  source.data.sourceType = 'ALL_CONFIRMED'
  source.data.items.push({ ...history().data.items[0], explanationId: '502', sourceMasterType: 'MONTHLY' })
  source.data.returned = 2; source.data.limit = 2; source.data.nextOffset = 2
  const mixed = historicalExplanationRows(source, context)
  assert.equal(mixed.length, 2)
  assert.equal(mixed[1].isLatestSubmission, false)
  assert.equal(mixed[1].comparisonLabel, '실적에 대한 회신 · 비교 기준은 원문 확인')
})

/** 연간계획 출처·연도·버전·범위가 맞지 않는 소명을 정상 계획 근거로 연결하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 사본만 사용.
 */
test('annual evidence rejects incompatible source types, coverage, scenarios and provenance', function annualPlanIsolation() {
  const changes = [
    source => { source.data.sourceType = 'UNKNOWN' }, source => { source.data.sourceType = 'MONTHLY' },
    source => { source.data.periods = [{ year: 2024, month: 1 }] }, source => { source.data.annualPeriods = [] },
    source => { source.data.annualPeriods[1].year = 2024 }, source => { source.data.annualPeriods[0].complete = false },
    source => { source.data.items[0].scenario = 'ACTUAL' }, source => { source.data.items[0].sourceYear = 2025 },
    source => { source.data.items[0].sourceMasterIds = [] }, source => { source.data.items[0].sourceMasterSeqs = [2] },
    source => { source.data.items[0].sourceMasterSeqs = [2, 0] }, source => { source.data.items[0].sourceMasterType = 'MONTHLY' },
  ]
  for (const change of changes) {
    const source = annualHistory(); change(source)
    assert.deepEqual(historicalExplanationRows(source, context), [])
  }
  const monthly = history(); monthly.data.items[0].scenario = 'PLAN'
  assert.deepEqual(historicalExplanationRows(monthly, context), [])
})

/** 과거 손익 서버 집계와 원문 페이지의 범위 차이를 가진 관찰을 만든다.
 * Args: 없음. Returns: 합성 손익 관찰. Raises: 없음. Side Effects: 메모리만 사용.
 */
function financial() {
  const source = history()
  source.tool = 'financial_trends'; source.id = 'financial'; source.data.scopeKey = 'financial:31:2024-2025'
  source.data.total = 240; source.data.selectedOrganizationId = null
  source.data.items = [{ rowId: '2024-01:2', actualProfitWon: '1' }]
  source.data.summary = { annualTotals: [{ year: 2024, monthCount: 12, organizationCount: 10, rowCount: 120, missingAmountCount: 0,
    fullPeriodCoverage: true, actualRevenueWon: '9007199254740993.000001', actualCostWon: '9007152350740993.000001',
    actualProfitWon: '46904000000', planRevenueWon: '100000000000', planCostWon: '50896000000', planProfitWon: '49104000000', profitDifferenceWon: '-2200000000' }], monthlyTotals: [] }
  return source
}

/** 역사 원문 인용이 실제 논점으로 연결되며 조직 주장과 기획 의견을 구분한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('historical and trend explanations preserve cited bodies, periods and revision provenance in issues', function historyIssues() {
  const source = history(), before = JSON.stringify(source)
  const findings = [{ id: 'fact', kind: 'FACT', citations: [{ observationId: source.id, path: '/data/items/0/answer' }] },
    { id: 'review', kind: 'INTERPRETATION', citations: [{ observationId: source.id, path: '/data/items/0/reviewNote' }] }]
  const definitions = [{ id: 'issue', title: '이연 정산 추적', factFindingIds: ['fact'], opinionFindingId: 'review', explanationIds: ['501'] }]
  const result = reportIssues(definitions, findings, [source], context)
  assert.equal(result.length, 1)
  assert.equal(result[0].explanations[0].reviewerRole, 'PLANNER')
  assert.equal(result[0].explanations[0].year, 2024)
  assert.equal(result[0].explanations[0].active, false)
  assert.equal(result[0].explanations[0].isLatestSubmission, false)
  assert.equal(result[0].explanations[0].submissionId, '123')
  assert.equal(JSON.stringify(source), before)
  findings[0].citations[0].path = '/data/items/0/explanationId'
  definitions[0].opinionFindingId = null
  assert.equal(reportIssues(definitions, findings, [source], context), null)

  source.tool = 'explanation_trends'; source.data.scope = 'FIXED_MASTER_ORGANIZATIONS'; source.data.comparison = 'ACTUAL_VS_PLAN'
  Object.assign(source.data.items[0], { itemScenario: 'ACTUAL', masterId: '9', year: 2024, month: 12 })
  source.data.periods = [{ masterId: '9', year: 2024, month: 12 }]
  findings[0].citations[0].path = '/data/items/0/answer'
  assert.equal(reportIssues(definitions, findings, [source], context)[0].explanations[0].comparisonLabel, '실적 · 계획 대비')
  source.data.items[0].masterId = 'outside'
  assert.equal(reportIssues(definitions, findings, [source], context), null)
})

/** 다른 기준·미수락·미래·잘못된 페이지를 원문 근거로 연결하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 사본만 사용.
 */
test('history display rejects stale scope, unaccepted rows, out-of-range periods and inconsistent pagination', function historyIsolation() {
  const changes = [
    source => { source.basis.masterId = '30' }, source => { source.data.basisMasterId = '30' },
    source => { source.data.items[0].verdict = 'PENDING' }, source => { source.data.items[0].itemYear = 2026 },
    source => { source.data.toMonth = '2027-01' }, source => { source.data.returned = 3 },
    source => { source.data.nextOffset = null }, source => { source.data.hasMore = false },
  ]
  for (const change of changes) {
    const source = history(); change(source)
    assert.deepEqual(historicalExplanationRows(source, context), [])
  }
})

/** 상속된 검토 의견의 출처를 현재 회신의 새 검토 기록으로 합치지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('inherited review is separately cited without replacing a missing current review note', function inheritedNotes() {
  const source = history(), item = source.data.items[0]
  item.reviewNote = null
  item.inheritedReview = { sourceExplanationId: '400', reviewNote: '이전 소명 계약 확인 기록', reviewedAt: '2024-12-20T00:00:00Z', reviewerName: '기획 담당' }
  const rows = historicalExplanationRows(source, context)
  assert.equal(rows[0].reviewNote, null)
  assert.equal(rows[0].inheritedReview.sourceExplanationId, '400')
  assert.ok(rows[0].bodyPaths.includes('/data/items/0/inheritedReview/reviewNote'))
  const findings = [{ id: 'fact', kind: 'FACT', citations: [{ observationId: source.id, path: '/data/items/0/inheritedReview/reviewNote' }] }]
  const definitions = [{ id: 'issue', title: '이전 검토 확인', factFindingIds: ['fact'], opinionFindingId: null, explanationIds: ['501'] }]
  assert.equal(reportIssues(definitions, findings, [source], context)[0].explanations[0].inheritedReview.reviewNote, '이전 소명 계약 확인 기록')
  findings[0].citations[0].path = '/data/items/0/inheritedReview/sourceExplanationId'
  assert.equal(reportIssues(definitions, findings, [source], context), null)
})

/** 전체 서버 합계를 페이지 행 합계·현재 전망으로 대체하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('financial history preserves full-scope server totals independently of paged rows and current forecast', function fullScopeTotals() {
  const source = financial(), before = JSON.stringify(source)
  const section = historicalFinancialSection(source, context)
  assert.equal(section.annual[0].actualRevenueWon, '9007199254740993.000001')
  assert.equal(section.annual[0].actualProfitWon, '46904000000')
  assert.equal(section.returned, 1); assert.equal(section.total, 240); assert.equal(section.hasMore, true)
  const next = structuredClone(source); next.id = 'financial-next'; next.data.offset = 1; next.data.nextOffset = 2
  const result = financialReport({ context, observations: [source, next, history()] })
  assert.equal(result.history.length, 1)
  assert.equal(result.history[0].sourceObservationId, 'financial-next')
  assert.deepEqual(result.history[0].sourceObservationIds, ['financial', 'financial-next'])
  assert.equal(result.company.status, 'UNQUERIED')
  assert.equal(result.explanations[0].reviewNote, '다음 해 1월 정산표와 대조 필요')
  assert.equal(JSON.stringify(source), before)
})

/** 불완전 집계와 잘못된 숫자를 완전한 연간 실적으로 승격하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 사본만 사용.
 */
test('financial history keeps partial scope and missing amounts explicit and rejects false complete totals', function incompleteTotals() {
  const source = financial(), row = source.data.summary.annualTotals[0]
  row.monthCount = 11
  assert.equal(historicalFinancialSection(source, context), null)
  row.fullPeriodCoverage = false; row.actualProfitWon = null; source.data.complete = false
  assert.equal(historicalFinancialSection(source, context).annual[0].actualProfitWon, null)
  row.actualRevenueWon = 9007199254740993
  assert.equal(historicalFinancialSection(source, context), null)
  const report = financialReport({ context, observations: [source] })
  assert.equal(report.history.length, 0); assert.equal(report.failures[0].invalid, true)
})
