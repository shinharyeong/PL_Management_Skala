import { successfulObservations } from './decision-conversation-api.js'
import { historicalScope, historicalExplanationRows } from './decision-history-report.js'

const TYPES = new Set(['scenario_simulate', 'explanation_detail', 'explanation_trends', 'historical_explanations', 'workflow_status'])

/** 같은 실행·같은 기준에서 성공한 심층 분석 자료만 반환한다.
 * Args: response 검증된 Agent 응답. Returns: 도구별 관찰 배열. Raises: 없음. Side Effects: 없음.
 */
export function workspaceInsights(response) {
  const result = []
  for (const observation of successfulObservations(response)) {
    if (!TYPES.has(observation.tool) || !observation.data || typeof observation.data !== 'object') continue
    const data = observation.data
    if (observation.tool === 'scenario_simulate' && (data.saved !== false || data.assumptionStatus !== 'UNVERIFIED' || data.unit !== 'KRW' || !data.result || !Array.isArray(data.candidates))) continue
    if (observation.tool === 'explanation_detail' && !data.selectedExplanation) continue
    if (observation.tool === 'explanation_trends' && (!Array.isArray(data.periods) || !Array.isArray(data.repetitions))) continue
    if (observation.tool === 'historical_explanations' && !historicalScope(observation, response.context)) continue
    if (observation.tool === 'workflow_status' && (data.scope !== 'LIVE_MONTHLY_WORKFLOW' || data.executed !== false || !Array.isArray(data.organizations))) continue
    result.push({ ...observation, explanationRows: historicalExplanationRows(observation, response.context) })
  }
  return result
}

/** 서버 업무 링크(월간 관리 화면 /monthly)에서 숫자 식별자만 골라 이동 대상으로 만든다.
 * Args: link 서버 업무 링크. Returns: { requestId, organizationId, submissionId?, reviewItemId? } 또는 null.
 * Raises: 없음. Side Effects: 탐색이나 업무 실행 없음. 다른 경로·불완전한 대상은 열지 않는다.
 */
export function workflowTarget(link) {
  if (link?.path !== '/monthly' || !link.query || typeof link.query !== 'object') return null
  const target = {}
  for (const key of ['requestId', 'organizationId', 'submissionId', 'reviewItemId']) {
    const value = link.query[key]
    if (value != null && !/^[1-9]\d*$/.test(String(value))) return null
    if (value != null) target[key] = String(value)
  }
  return target.requestId && target.organizationId ? target : null
}
