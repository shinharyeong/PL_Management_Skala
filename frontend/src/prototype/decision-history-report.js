const COMPARISONS = { ACTUAL_VS_PLAN: '실적 · 계획 대비', ACTUAL_VS_PREVIOUS: '실적 · 이전 추정 대비', ESTIMATE_VS_PREVIOUS: '추정 · 이전 추정 대비', ESTIMATE_VS_PLAN: '추정 · 계획 대비' }
const AMOUNTS = ['actualRevenueWon', 'actualCostWon', 'actualProfitWon', 'planRevenueWon', 'planCostWon', 'planProfitWon', 'profitDifferenceWon']

/** 과거 조회의 재무 기준·기간·실제 페이지 계약을 검증한다.
 * Args: observation 성공 원장, context 현재 재무 기준. Returns: 유효한 원문 데이터 또는 null.
 * Raises: 없음. Side Effects: 없음; 과거 기간을 현재 전망으로 바꾸지 않는다.
 */
export function historicalScope(observation, context) {
  const data = observation?.data, basis = observation?.basis
  if (observation?.status !== 'SUCCESS' || !context || basis?.masterId !== context.masterId || basis.year !== context.year
    || basis.baseMonth !== context.baseMonth || (basis.analysisId ?? null) !== (context.analysisId ?? null)
    || (basis.revision ?? null) !== (context.revision ?? null) || !data || data.basisMasterId !== context.masterId
    || data.scope !== 'FIXED_MASTER_ORGANIZATIONS_HISTORY' || data.unit !== 'KRW' || !text(data.scopeKey)
    || !text(data.knowledgeAsOf) || !period(data.fromMonth) || !period(data.toMonth) || data.fromMonth > data.toMonth
    || data.toMonth > `${context.year}-${String(context.baseMonth).padStart(2, '0')}` || !Array.isArray(data.periods)
    || !validPage(data) || typeof data.complete !== 'boolean'
    || observation.tool === 'historical_explanations' && !validHistorySources(data)) return null
  return data
}

/** 과거·추세 소명의 실제 본문과 검토 메모 위치를 표시용으로 보존한다.
 * Args: observation 성공 원장, context 현재 기준. Returns: 인용 위치·기간·수정본 정보를 가진 소명 배열.
 * Raises: 없음. Side Effects: 없음; 서로 다른 소명이나 수정본을 이름으로 합치지 않는다.
 */
export function historicalExplanationRows(observation, context) {
  const historical = observation?.tool === 'historical_explanations', data = observation?.data
  if (!historical && observation?.tool !== 'explanation_trends') return []
  if (historical ? !historicalScope(observation, context) : !validTrend(observation, context)) return []
  const result = []
  for (const [index, item] of data.items.entries()) {
    const scenario = historical ? item?.scenario : item?.itemScenario
    const sourceType = historical ? item?.sourceMasterType ?? 'MONTHLY' : 'MONTHLY'
    const annual = sourceType === 'ANNUAL_PLAN'
    if (!text(item?.explanationId) || !text(item.answer) || !text(item.organizationId) || !text(item.sourceSubmissionId)
      || !Number.isInteger(item.itemYear) || !Number.isInteger(item.itemMonth) || item.itemMonth < 1 || item.itemMonth > 12
      || !['MONTHLY', 'ANNUAL_PLAN'].includes(sourceType)
      || (annual ? scenario !== 'PLAN' : !['ACTUAL', 'ESTIMATE'].includes(scenario))) continue
    const month = `${item.itemYear}-${String(item.itemMonth).padStart(2, '0')}`
    if (historical && (item.verdict !== 'ACCEPTED' || month < data.fromMonth || month > data.toMonth)) continue
    if (historical && ((data.sourceType ?? 'MONTHLY') !== 'ALL_CONFIRMED' && (data.sourceType ?? 'MONTHLY') !== sourceType)) continue
    if (annual && !validAnnualSource(item, data)) continue
    if (!historical && !data.periods.some(value => value.masterId === item.masterId && value.year === item.year && value.month === item.month)) continue
    const inherited = historical && text(item.inheritedReview?.sourceExplanationId) && text(item.inheritedReview.reviewNote)
      ? { sourceExplanationId: item.inheritedReview.sourceExplanationId, reviewNote: item.inheritedReview.reviewNote,
        reviewedAt: text(item.inheritedReview.reviewedAt), reviewerName: text(item.inheritedReview.reviewerName) } : null
    result.push({ id: item.explanationId, label: [text(item.organizationName), text(item.itemName)].filter(Boolean).join(' · ') || '승인 소명',
      organizationId: item.organizationId, reportItemId: text(item.reportItemId), submissionId: item.sourceSubmissionId,
      year: item.itemYear, month: item.itemMonth, active: historical ? item.active : undefined,
      sourceMasterType: sourceType, sourceYear: annual ? item.sourceYear : null,
      sourceMasterIds: annual ? [...item.sourceMasterIds] : [], sourceMasterSeqs: annual ? [...item.sourceMasterSeqs] : [],
      provenanceLabel: annual ? `${item.sourceYear}년 연간계획 확정본 · 확정 ${item.sourceMasterSeqs.join('·')}차 · 원천 ID ${item.sourceMasterIds.join(', ')}` : null,
      isLatestSubmission: historical && !annual ? item.isLatestSubmission : undefined, submissionSeq: historical ? item.submissionSeq : null,
      comparisonLabel: annual ? '연간 계획에 대한 회신 · 실적 소명과 구분'
        : historical ? `${scenario === 'ACTUAL' ? '실적' : '추정'}에 대한 회신 · 비교 기준은 원문 확인` : COMPARISONS[data.comparison],
      answer: item.answer, reviewNote: text(item.reviewNote), reviewerName: text(item.reviewerName), reviewerRole: text(item.reviewerRole),
      inheritedReview: inherited, sourceObservationId: observation.id,
      bodyPaths: [`/data/items/${index}/answer`, ...(text(item.reviewNote) ? [`/data/items/${index}/reviewNote`] : []),
        ...(inherited ? [`/data/items/${index}/inheritedReview/reviewNote`] : [])] })
  }
  return result
}

/** 월별 확정본과 연간계획의 원천 범위·기간 커버리지를 서로 섞지 않고 검증한다.
 * Args: data 역사 소명 응답. Returns: 출처 유형과 연간 기간 계약의 일치 여부.
 * Raises: 없음. Side Effects: 없음; sourceType이 없는 기존 응답은 월별 범위로만 해석한다.
 */
function validHistorySources(data) {
  const type = data.sourceType ?? 'MONTHLY'
  if (!['MONTHLY', 'ANNUAL_PLAN', 'ALL_CONFIRMED'].includes(type)) return false
  if (type === 'MONTHLY') return data.annualPeriods === undefined || Array.isArray(data.annualPeriods) && data.annualPeriods.length === 0
  if (!Array.isArray(data.annualPeriods) || type === 'ANNUAL_PLAN' && data.periods.length !== 0) return false
  const first = Number(data.fromMonth.slice(0, 4)), last = Number(data.toMonth.slice(0, 4)), years = new Set()
  for (const value of data.annualPeriods) {
    if (!Number.isInteger(value?.year) || value.year < first || value.year > last || years.has(value.year)
      || !count(value.organizationCount) || !count(value.expectedOrganizationCount) || typeof value.complete !== 'boolean'
      || !['AVAILABLE', 'MISSING_BASELINE', 'MISSING_ORGANIZATION'].includes(value.status)) return false
    if (value.status === 'MISSING_BASELINE' ? value.masterId !== null || value.seq !== null
      : !identifier(value.masterId) || !Number.isSafeInteger(value.seq) || value.seq < 1) return false
    if (value.complete && (value.status !== 'AVAILABLE' || value.organizationCount !== value.expectedOrganizationCount)) return false
    if (data.complete && !value.complete) return false
    years.add(value.year)
  }
  return years.size === last - first + 1
}

/** 연간 계획 회신이 같은 연도의 명시적인 확정 원천·버전 이력에 속하는지 검사한다.
 * Args: item 승인 소명 행, data 연간 커버리지를 가진 조회. Returns: 출처 메타데이터 일치 여부.
 * Raises: 없음. Side Effects: 없음; 여러 확정 버전의 원천을 현재 월별 수정본으로 바꾸지 않는다.
 */
function validAnnualSource(item, data) {
  return item.sourceYear === item.itemYear && Array.isArray(item.sourceMasterIds) && item.sourceMasterIds.length > 0
    && item.sourceMasterIds.every(identifier) && new Set(item.sourceMasterIds).size === item.sourceMasterIds.length
    && Array.isArray(item.sourceMasterSeqs) && item.sourceMasterSeqs.length === item.sourceMasterIds.length
    && item.sourceMasterSeqs.every(value => Number.isSafeInteger(value) && value > 0)
    && data.annualPeriods.some(value => value.year === item.sourceYear && value.masterId !== null)
}

/** 데이터 원천 ID의 문자열 형태를 검증한다.
 * Args: value 원천 ID. Returns: 양의 정수 문자열 여부. Raises: 없음. Side Effects: 없음.
 */
function identifier(value) { return typeof value === 'string' && /^[1-9]\d*$/.test(value) }

/** 전체 조회 범위의 서버 합계를 원문 페이지와 구분해 보고서에 연결한다.
 * Args: observation 과거 손익 원장, context 현재 기준. Returns: 기간·연간/월간 합계 또는 null.
 * Raises: 없음. Side Effects: 없음; 조직별 페이지를 합산하거나 연간 전망에 더하지 않는다.
 */
export function historicalFinancialSection(observation, context) {
  const data = historicalScope(observation, context)
  if (observation?.tool !== 'financial_trends' || !data || !Array.isArray(data.summary?.annualTotals) || !Array.isArray(data.summary?.monthlyTotals)) return null
  const annual = totals(data.summary.annualTotals, true, data), monthly = totals(data.summary.monthlyTotals, false, data)
  if (!annual || !monthly) return null
  return { sourceObservationId: observation.id, sourceObservationIds: [observation.id], scopeKey: data.scopeKey, fromMonth: data.fromMonth, toMonth: data.toMonth,
    knowledgeAsOf: data.knowledgeAsOf, selectedOrganizationId: text(data.selectedOrganizationId), total: data.total,
    returned: data.returned, offset: data.offset, hasMore: data.hasMore, complete: data.complete,
    annual, monthly, periods: data.periods }
}

/** 합계 행의 기간·금액·누락 메타데이터를 검사하며 원 정밀도를 유지한다.
 * Args: values 서버 합계 행, annual 연간 여부, data 조회 범위. Returns: 표시 행 또는 null.
 * Raises: 없음. Side Effects: 없음; 미확인 금액은 0으로 바꾸지 않는다.
 */
function totals(values, annual, data) {
  const result = [], seen = new Set()
  for (const item of values) {
    if (!Number.isInteger(item?.year) || (!annual && (!Number.isInteger(item.month) || item.month < 1 || item.month > 12))
      || !['monthCount', 'organizationCount', 'rowCount', 'missingAmountCount'].every(key => count(item[key]))
      || typeof item.fullPeriodCoverage !== 'boolean' || !AMOUNTS.every(key => item[key] === null || money(item[key]))) return null
    const key = annual ? String(item.year) : `${item.year}-${String(item.month).padStart(2, '0')}`
    if (seen.has(key) || (annual ? key < data.fromMonth.slice(0, 4) || key > data.toMonth.slice(0, 4) : key < data.fromMonth || key > data.toMonth)) return null
    if (item.fullPeriodCoverage && (item.missingAmountCount !== 0 || item.monthCount !== (annual ? 12 : 1) || AMOUNTS.some(field => item[field] === null))) return null
    seen.add(key)
    result.push({ ...item, id: key })
  }
  return result
}

/** 추세 조회의 고정 기준과 실제 페이지 계약을 검사한다.
 * Args: observation 관찰, context 기준. Returns: 유효 여부. Raises: 없음. Side Effects: 없음.
 */
function validTrend(observation, context) {
  const basis = observation?.basis, data = observation?.data
  return Boolean(context && observation.status === 'SUCCESS' && basis?.masterId === context.masterId && basis.year === context.year
    && basis.baseMonth === context.baseMonth && (basis.analysisId ?? null) === (context.analysisId ?? null)
    && (basis.revision ?? null) === (context.revision ?? null) && data?.scope === 'FIXED_MASTER_ORGANIZATIONS'
    && COMPARISONS[data.comparison] && Array.isArray(data.periods) && validPage(data))
}

/** 페이지 일부를 전체 원문 검토 완료로 오인하지 않도록 건수와 다음 위치를 검사한다.
 * Args: data 페이지. Returns: 유효 여부. Raises: 없음. Side Effects: 없음.
 */
function validPage(data) {
  return Array.isArray(data.items) && count(data.total) && count(data.returned) && count(data.offset) && count(data.limit)
    && data.returned === data.items.length && data.returned <= data.limit && data.offset + data.returned <= data.total
    && data.hasMore === (data.offset + data.returned < data.total)
    && data.nextOffset === (data.hasMore ? data.offset + data.returned : null)
}

/** 유효한 연월 문자열만 받는다.
 * Args: value 연월. Returns: 유효 여부. Raises: 없음. Side Effects: 없음.
 */
function period(value) { return typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) }

/** 정확한 원 금액 문자열인지 검사한다.
 * Args: value 금액. Returns: 유효 여부. Raises: 없음. Side Effects: 없음.
 */
function money(value) { return typeof value === 'string' && /^-?(?:0|[1-9][0-9]{0,39})(?:\.[0-9]{1,14})?$/.test(value) }

/** 비음수 정수 건수만 받는다.
 * Args: value 건수. Returns: 유효 여부. Raises: 없음. Side Effects: 없음.
 */
function count(value) { return Number.isSafeInteger(value) && value >= 0 }

/** 비어 있지 않은 원문만 보존한다.
 * Args: value 원문. Returns: 원문 또는 null. Raises: 없음. Side Effects: 없음.
 */
function text(value) { return typeof value === 'string' && value.trim() ? value : null }
