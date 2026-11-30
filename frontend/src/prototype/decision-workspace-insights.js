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

/** 기존 업무 화면의 허용 경로와 숫자 식별자만 링크로 만든다.
 * Args: link 서버 업무 링크. Returns: 내부 상대 URL 또는 null. Raises: 없음. Side Effects: 탐색이나 업무 실행 없음.
 */
export function workflowHref(link) {
  if (link?.path !== '/planning/gap' || !link.query || typeof link.query !== 'object') return null
  const query = new URLSearchParams()
  for (const key of ['requestId', 'organizationId', 'submissionId', 'reviewItemId']) {
    const value = link.query[key]
    if (value != null && !/^[1-9]\d*$/.test(String(value))) return null
    if (value != null) query.set(key, String(value))
  }
  return query.has('requestId') && query.has('organizationId') ? `/planning/gap?${query}` : null
}
