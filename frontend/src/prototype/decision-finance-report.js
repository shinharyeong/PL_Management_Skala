import { successfulObservations } from './decision-conversation-api.js'
import { compare } from './exact-money.js'
import { historicalExplanationRows, historicalFinancialSection } from './decision-history-report.js'

const COMPANY_LABELS = { REVENUE: '매출 전망', COST: '영업비용 전망', OP: '영업이익 전망' }
const COMPARISONS = { ACTUAL_VS_PLAN: '실적 · 계획 대비', ACTUAL_VS_PREVIOUS: '실적 · 이전 추정 대비', ESTIMATE_VS_PREVIOUS: '추정 · 이전 추정 대비', ESTIMATE_VS_PLAN: '추정 · 계획 대비' }

/** 현재 실행에서 읽은 손익과 관련 소명을 본문 표시 모델로 옮긴다.
 * Args: response 고정 기준의 Agent 응답. Returns: 금액·기간·조회 상태·원문 출처.
 * Raises: 없음. Side Effects: 없음; 합계·차이·개선 효과를 새로 계산하지 않는다.
 */
export function financialReport(response) {
  const observations = successfulObservations(response)
  const result = { company: emptySection(), months: [], history: [], items: [], waterfalls: [], explanations: [], queried: [], failures: [] }
  const context = response?.context
  for (const observation of Array.isArray(response?.observations) ? response.observations : []) {
    if (!sameBasis(observation, context)) continue
    if (!result.queried.includes(observation.tool)) result.queried.push(observation.tool)
    if (observation.status !== 'SUCCESS') result.failures.push({ tool: observation.tool, sourceObservationId: observation.id })
  }
  for (const observation of observations) {
    if (observation.tool === 'financial_trends') {
      const section = historicalFinancialSection(observation, context)
      if (!section) result.failures.push({ tool: observation.tool, sourceObservationId: observation.id, invalid: true })
      else {
        const previous = result.history.findIndex(item => item.scopeKey === section.scopeKey)
        if (previous < 0) result.history.push(section)
        else result.history[previous] = { ...section, sourceObservationIds: [...new Set([...result.history[previous].sourceObservationIds, ...section.sourceObservationIds])] }
      }
    }
    for (const { bodyPaths, ...row } of historicalExplanationRows(observation, context)) {
      const previous = result.explanations.findIndex(item => item.id === row.id)
      if (previous < 0) result.explanations.push(row)
      else result.explanations[previous] = { ...result.explanations[previous], ...row }
    }
    if (observation.tool === 'company_pnl') result.company = companySection(observation)
    if (observation.tool === 'monthly_pnl') {
      const section = monthlySection(observation, context)
      if (section) result.months.push(section)
      else result.failures.push({ tool: observation.tool, sourceObservationId: observation.id, invalid: true })
    }
    if (observation.tool === 'report_item_breakdown') {
      const section = itemSection(observation, context)
      if (section) result.items.push(section)
      else result.failures.push({ tool: observation.tool, sourceObservationId: observation.id, invalid: true })
    }
    if (observation.tool === 'pnl_waterfall') {
      const section = waterfallSection(observation)
      if (section) result.waterfalls.push(section)
      else result.failures.push({ tool: observation.tool, sourceObservationId: observation.id, invalid: true })
    }
    if (observation.tool === 'approved_explanations') appendApproved(result.explanations, observation, context)
    if (observation.tool === 'explanation_overview') appendOverview(result.explanations, observation, context)
  }
  if (result.company.status === 'UNQUERIED' && result.queried.includes('company_pnl')) result.company.status = 'FAILED'
  return result
}

/** 미조회와 실제 빈 결과를 구분하는 기본 상태를 만든다.
 * Args: 없음. Returns: 미조회 회사 손익. Raises: 없음. Side Effects: 없음.
 */
function emptySection() { return { status: 'UNQUERIED', metrics: [], rows: [], sourceObservationId: null, dataStatus: null } }

/** 성공 관찰의 기간·분석 기준을 오류 상태에도 동일하게 적용한다.
 * Args: observation 관찰, context 보고서 기준. Returns: 같은 기준 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function sameBasis(observation, context) {
  const basis = observation?.basis
  return Boolean(context?.masterId && basis && basis.masterId === context.masterId && basis.year === context.year
    && basis.baseMonth === context.baseMonth && (basis.analysisId ?? null) === (context.analysisId ?? null)
    && (basis.revision ?? null) === (context.revision ?? null))
}

/** 전사 손익 원 금액을 KPI와 항목 행으로 연결한다.
 * Args: observation 전사 조회 또는 기간 검증을 통과한 월간 내부 응답. Returns: 원값·계획 차이와 조회 상태.
 * Raises: 없음. Side Effects: 없음; 월간 응답은 상위 함수가 별도 표시 범위로 격리한다.
 */
function companySection(observation) {
  const data = observation.data, section = { ...emptySection(), sourceObservationId: observation.id, dataStatus: text(data?.dataStatus) }
  if (!Array.isArray(data?.kpis) || (data.period != null && data.period !== 'YEAR') || (data.unit != null && data.unit !== 'KRW')) return { ...section, status: 'INVALID' }
  const keys = new Set()
  for (const item of data.kpis) {
    if (!COMPANY_LABELS[item?.key] || keys.has(item.key)) continue
    keys.add(item.key)
    const summary = Array.isArray(data.summary?.metrics) ? data.summary.metrics.find(value => value?.key === item.key) : null
    section.metrics.push({ key: item.key, label: COMPANY_LABELS[item.key], actualWon: money(item.actual), planDifferenceWon: money(item.vsPlanAmount),
      favorability: ['FAVORABLE', 'UNFAVORABLE', 'NEUTRAL'].includes(summary?.favorability) ? summary.favorability : 'UNKNOWN' })
  }
  for (const item of Array.isArray(data.rows) ? data.rows : []) {
    if (!text(item?.name) || !['ITEM', 'OP'].includes(item.kind)) continue
    section.rows.push({ id: text(item.reportItemId) || item.kind, name: item.name, level: count(item.level) ?? 0,
      actualWon: money(item.actual), planDifferenceWon: money(item.vsPlanAmount), explanation: text(item.explanation) })
  }
  section.metrics.sort((left, right) => ['OP', 'REVENUE', 'COST'].indexOf(left.key) - ['OP', 'REVENUE', 'COST'].indexOf(right.key))
  section.status = !section.metrics.length || section.metrics.every(item => item.actualWon === null) ? 'EMPTY'
    : section.metrics.every(item => item.actualWon !== null && item.planDifferenceWon !== null) && section.metrics.length === 3 ? 'READY' : 'PARTIAL'
  return section
}

/** 월간 실적은 연간 지표와 분리하고 전사 합계와 선택 조직의 범위를 보존한다.
 * Args: observation 월간 조회, context 기준. Returns: 월간 표 또는 null.
 * Raises: 없음. Side Effects: 없음; 조직 선택을 전사 합계에 적용하거나 금액을 합산하지 않는다.
 */
function monthlySection(observation, context) {
  const data = observation.data
  if (!data || data.period !== 'MONTH' || data.unit !== 'KRW' || data.year !== context.year || data.month !== context.baseMonth
    || data.companyScope !== 'ALL_MASTER_ORGANIZATIONS') return null
  const company = companySection({ ...observation, data: data.company })
  if (company.status === 'INVALID') return null
  const organizations = [], summary = data.organizations?.summary
  for (const item of Array.isArray(summary?.rankedByOpPlanDifference) ? summary.rankedByOpPlanDifference : []) {
    if (!text(item?.organization?.id)) continue
    organizations.push({ id: item.organization.id, name: text(item.organization.name) || item.organization.id,
      actualWon: money(item.actualWon), planDifferenceWon: money(item.planDifferenceWon) })
  }
  return { sourceObservationId: observation.id, year: data.year, month: data.month, metrics: company.metrics,
    organizations, organizationCount: count(summary?.scopeOrganizationCount), selectedOrganizationId: text(data.selectedOrganizationId) }
}

/** 동일 제출본의 연간 항목 비교를 다른 계획 기준과 분리해 보존한다.
 * Args: observation 상세 조회, context 현재 기준. Returns: 조회 범위·항목 표 또는 null.
 * Raises: 없음. Side Effects: 없음; 원문 목록은 변경하지 않는다.
 */
function itemSection(observation, context) {
  const data = observation.data
  if (!data || data.period !== 'YEAR' || data.unit !== 'KRW' || data.year !== context.year || data.baseMonth !== context.baseMonth
    || data.comparison !== 'SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK' || !Array.isArray(data.items)) return null
  const rows = [], seen = new Set()
  for (const item of data.items) {
    const facts = item?.facts
    if (item?.kind !== 'PNL' || !text(item.refId) || seen.has(item.refId) || !text(item.organizationId) || !text(item.label)
      || !text(facts?.reportItemId) || !['REVENUE', 'COST'].includes(facts.kind) || facts.comparison !== data.comparison) continue
    seen.add(item.refId)
    rows.push({ id: item.refId, organizationId: item.organizationId, reportItemId: facts.reportItemId, label: item.label, kind: facts.kind,
      forecastWon: money(facts.forecastWon), planWon: money(facts.planWon), varianceWon: money(facts.varianceWon), profitImpactWon: money(facts.profitImpactWon),
      sourceSubmissionIds: Array.isArray(facts.sourceSubmissionIds) ? facts.sourceSubmissionIds.filter(text) : [], sourceObservationId: observation.id })
  }
  rows.sort(byImpact)
  return { sourceObservationId: observation.id, rows, total: count(data.availableCount), hasMore: data.hasMore === true,
    invalidCount: data.items.length - rows.length, comparison: data.comparison }
}

/** 연간 손익 구성의 매출·차감 비용·최종 이익을 원래 순서로 보존한다.
 * Args: observation 워터폴 관찰. Returns: 구성 단계 또는 null. Raises: 없음.
 * Side Effects: 없음; 단계별 잔액이나 계획 차이를 새로 만들지 않는다.
 */
function waterfallSection(observation) {
  const data = observation.data
  if (!Array.isArray(data?.steps) || (data.period != null && data.period !== 'YEAR') || (data.unit != null && data.unit !== 'KRW')) return null
  const steps = []
  for (const [index, step] of data.steps.entries()) {
    if (!text(step?.name) || !['TOTAL', 'DEDUCTION'].includes(step.kind) || money(step.amount) === null) return null
    steps.push({ id: `${observation.id}-${index}`, key: step.key, name: step.name, kind: step.kind, amountWon: step.amount })
  }
  return { sourceObservationId: observation.id, steps }
}

/** 승인 소명의 원문·소명 대상 월을 보존하고 연간 원인으로 승격하지 않는다.
 * Args: target 로컬 표시 배열, observation 조회, context 기준. Returns: 없음.
 * Raises: 없음. Side Effects: target에 검증한 현재 실행 행만 추가한다.
 */
function appendApproved(target, observation, context) {
  for (const item of Array.isArray(observation.data?.items) ? observation.data.items : []) {
    const facts = item?.facts
    if (item?.kind !== 'APPROVED_EXPLANATION' || !text(item.refId) || !text(item.text) || !text(item.organizationId)
      || !Number.isInteger(facts?.month) || facts.month < 1 || facts.month > 12 || !['ACTUAL', 'ESTIMATE'].includes(facts.scenario)
      || (facts.year != null && facts.year !== context.year)) continue
    const id = text(facts.explanationId) || item.refId
    const row = { id, label: text(item.label) || '승인 소명', answer: item.text, organizationId: item.organizationId,
      reportItemId: text(facts.reportItemId), submissionId: text(facts.submissionId), year: context.year, month: facts.month, active: facts.active,
      comparisonLabel: facts.scenario === 'ACTUAL' ? '실적에 대한 회신 · 비교 기준은 원문 확인' : '추정에 대한 회신 · 비교 기준은 원문 확인',
      sourceObservationId: observation.id, identitySourceObservationId: observation.id }
    const existing = target.findIndex(value => value.id === id)
    if (existing < 0) target.push(row)
    else target[existing] = { ...row, ...target[existing], reportItemId: row.reportItemId || target[existing].reportItemId,
      submissionId: row.submissionId || target[existing].submissionId, active: typeof row.active === 'boolean' ? row.active : target[existing].active,
      identitySourceObservationId: observation.id }
  }
}

/** 월간 소명 상세의 조직·항목·비교 기준을 금액 분석과 구분해서 보존한다.
 * Args: target 로컬 표시 배열, observation 현황 조회, context 고정 기준. Returns: 없음.
 * Raises: 없음. Side Effects: target에 현재 실행의 승인 원문만 추가한다.
 */
function appendOverview(target, observation, context) {
  const data = observation.data
  if (!data || data.period !== 'MONTH' || data.unit !== 'KRW' || data.year !== context.year || data.month !== context.baseMonth
    || data.hasApplicablePeriod !== true || !COMPARISONS[data.comparison] || !Array.isArray(data.items)
    || data.itemYear !== context.year || data.itemMonth !== context.baseMonth + (data.comparison.startsWith('ESTIMATE') ? 1 : 0)
    || data.itemMonth > 12) return
  for (const item of data.items) {
    if (!text(item?.explanationId) || !text(item.organization?.id) || !text(item.answer) || !text(item.item)) continue
    const row = { id: item.explanationId, label: `${text(item.organization.name) || '조직'} · ${item.item}`, answer: item.answer,
      organizationId: item.organization.id, reportItemId: null, submissionId: null, year: data.itemYear, month: data.itemMonth,
      comparisonLabel: COMPARISONS[data.comparison], sourceObservationId: observation.id }
    const existing = target.findIndex(value => value.id === row.id)
    if (existing < 0) target.push(row)
    else target[existing] = { ...target[existing], ...row, reportItemId: target[existing].reportItemId, submissionId: target[existing].submissionId }
  }
}

/** 실제 서버 이익 영향의 절댓값이 큰 항목을 먼저 정렬한다.
 * Args: left 왼쪽 행, right 오른쪽 행. Returns: 정밀 비교 순서. Raises: 없음.
 * Side Effects: 없음; Number 환산이나 금액 재계산 없음.
 */
function byImpact(left, right) {
  if (left.profitImpactWon === null || right.profitImpactWon === null) return left.profitImpactWon === right.profitImpactWon ? 0 : left.profitImpactWon === null ? 1 : -1
  return compare(right.profitImpactWon.replace(/^-/, ''), left.profitImpactWon.replace(/^-/, ''))
}

/** 금액 문자열만 허용하고 누락·지수·숫자 JSON을 거부한다.
 * Args: value 서버 금액. Returns: 원문 또는 null. Raises: 없음. Side Effects: 없음.
 */
function money(value) { return typeof value === 'string' && /^-?(?:0|[1-9][0-9]{0,39})(?:\.[0-9]{1,14})?$/.test(value) ? value : null }

/** 비어 있지 않은 문자열을 검사한다.
 * Args: value 입력. Returns: 원문 또는 null. Raises: 없음. Side Effects: 없음.
 */
function text(value) { return typeof value === 'string' && value.trim() ? value : null }

/** 실제 건수의 비음수 정수만 보존한다.
 * Args: value 입력. Returns: 건수 또는 null. Raises: 없음. Side Effects: 없음.
 */
function count(value) { return Number.isSafeInteger(value) && value >= 0 ? value : null }
