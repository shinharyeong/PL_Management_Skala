import { historicalExplanationRows } from './decision-history-report.js'

const COMPARISONS = { ACTUAL_VS_PLAN: '실적 · 계획 대비', ACTUAL_VS_PREVIOUS: '실적 · 이전 추정 대비', ESTIMATE_VS_PREVIOUS: '추정 · 이전 추정 대비', ESTIMATE_VS_PLAN: '추정 · 계획 대비' }
const ISSUE_FIELDS = ['explanationIds', 'factFindingIds', 'id', 'opinionFindingId', 'title']

/** 모델이 선정한 논점과 같은 실행의 사실·검토 초안·소명 원문만 연결한다.
 * Args: definitions 공개 논점 계약, findings 검증된 설명, observations 현재 성공 원장, context 고정 기준.
 * Returns: 표시용 논점 배열 또는 잘못된 참조가 있으면 null. Raises: 없음.
 * Side Effects: 없음; 중요도를 재선정하거나 소명과 금액 사이의 인과관계를 생성하지 않는다.
 */
export function reportIssues(definitions, findings, observations, context) {
  if (definitions === undefined) return []
  if (!Array.isArray(definitions) || definitions.length > 3) return null
  const byId = new Map(findings.map(item => [item.id, item])), explanations = explanationRows(observations, context)
  const ids = new Set(), titles = new Set(), result = []
  for (const issue of definitions) {
    if (!issue || typeof issue !== 'object' || Object.keys(issue).sort().join(',') !== ISSUE_FIELDS.join(',')
      || !text(issue.id, 100) || ids.has(issue.id) || !text(issue.title, 120) || titles.has(issue.title.trim())
      || !references(issue.factFindingIds, 1, 3) || !references(issue.explanationIds, 0, 3)) return null
    const facts = issue.factFindingIds.map(id => byId.get(id))
    if (facts.some(item => !item || item.kind !== 'FACT')) return null
    const opinion = issue.opinionFindingId === null ? null : byId.get(issue.opinionFindingId)
    if (issue.opinionFindingId !== null && (!text(issue.opinionFindingId, 100) || opinion?.kind !== 'INTERPRETATION')) return null
    const citations = [...facts, ...(opinion ? [opinion] : [])].flatMap(item => item.citations)
    const linked = []
    for (const id of issue.explanationIds) {
      const row = explanations.find(item => item.id === id && citations.some(citation => citesExplanation(citation, item)))
      if (!row) return null
      const { bodyPaths, ...visible } = row
      linked.push(visible)
    }
    ids.add(issue.id); titles.add(issue.title.trim())
    result.push({ id: issue.id, title: issue.title, facts, opinion, explanations: linked,
      sourceObservationIds: [...new Set([...citations.map(item => item.observationId), ...linked.map(item => item.sourceObservationId)])] })
  }
  return result
}

/** 같은 기준의 승인 소명과 선택 상세에서 원문·검토 기록의 위치를 수집한다.
 * Args: observations 현재 원장, context 고정 기준. Returns: 원문 위치를 가진 소명 행.
 * Raises: 없음. Side Effects: 없음; ID·이름으로 다른 소명 내용을 합치지 않는다.
 */
function explanationRows(observations, context) {
  const rows = []
  for (const observation of observations) {
    const basis = observation?.basis, data = observation?.data
    if (observation?.status !== 'SUCCESS' || !data || !context || basis?.masterId !== context.masterId
      || basis.year !== context.year || basis.baseMonth !== context.baseMonth
      || (basis.analysisId ?? null) !== (context.analysisId ?? null) || (basis.revision ?? null) !== (context.revision ?? null)) continue
    rows.push(...historicalExplanationRows(observation, context))
    if (observation.tool === 'approved_explanations') {
      for (const [index, item] of (Array.isArray(data.items) ? data.items : []).entries()) {
        const facts = item?.facts
        if (item?.kind !== 'APPROVED_EXPLANATION' || !facts || !text(facts.explanationId, 100) || !text(item.text)) continue
        rows.push({ id: facts.explanationId, label: text(item.label) || '승인 소명', organizationId: text(item.organizationId),
          year: facts.year ?? context.year, month: facts.month, active: facts.active, answer: item.text,
          comparisonLabel: facts.scenario === 'ESTIMATE' ? '추정에 대한 회신 · 비교 기준은 원문 확인' : '실적에 대한 회신 · 비교 기준은 원문 확인',
          reviewNote: text(facts.reviewNote), reviewerName: text(facts.reviewerName), reviewerRole: text(facts.reviewerRole),
          sourceObservationId: observation.id, bodyPaths: [`/data/items/${index}/text`, ...(text(facts.reviewNote) ? [`/data/items/${index}/facts/reviewNote`] : [])] })
      }
    }
    if (observation.tool === 'explanation_overview') {
      for (const [index, item] of (Array.isArray(data.items) ? data.items : []).entries()) {
        if (!text(item?.explanationId, 100) || !text(item.answer)) continue
        rows.push({ id: item.explanationId, label: [text(item.organization?.name), text(item.item)].filter(Boolean).join(' · ') || '승인 소명',
          organizationId: text(item.organization?.id), year: data.itemYear, month: data.itemMonth,
          comparisonLabel: COMPARISONS[data.comparison] || '비교 기준은 원문 확인', answer: item.answer,
          reviewNote: text(item.reviewNote), reviewerName: null, reviewerRole: null,
          sourceObservationId: observation.id, bodyPaths: [`/data/items/${index}/answer`, ...(text(item.reviewNote) ? [`/data/items/${index}/reviewNote`] : [])] })
      }
    }
    if (observation.tool === 'explanation_detail') {
      const item = data.selectedExplanation, source = data.source
      if (!text(item?.id, 100) || item.verdict !== 'ACCEPTED' || !text(item.answer)) continue
      rows.push({ id: item.id, label: text(data.path) || '승인 소명 상세', organizationId: text(source?.organizationId),
        year: source?.year, month: source?.month, comparisonLabel: source?.scenario === 'ESTIMATE' ? '추정에 대한 회신 · 비교 기준은 원문 확인' : '실적에 대한 회신 · 비교 기준은 원문 확인',
        answer: item.answer, reviewNote: text(item.reviewNote), reviewerName: null, reviewerRole: null,
        sourceObservationId: observation.id, bodyPaths: ['/data/selectedExplanation/answer', ...(text(item.reviewNote) ? ['/data/selectedExplanation/reviewNote'] : [])] })
    }
  }
  return rows
}

/** 논점이 실제 회신이나 기록된 검토 의견을 인용했는지 검사한다.
 * Args: citation 검증된 인용, row 소명 원문 위치. Returns: 동일 관찰·본문 위치 여부.
 * Raises: 없음. Side Effects: 없음; ID·날짜 인용만으로 소명 연결을 허용하지 않는다.
 */
function citesExplanation(citation, row) { return citation.observationId === row.sourceObservationId && row.bodyPaths.includes(citation.path) }

/** 참조 식별자 목록의 범위와 중복을 검사한다.
 * Args: values 참조 배열, min 최소 개수, max 최대 개수. Returns: 유효 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function references(values, min, max) { return Array.isArray(values) && values.length >= min && values.length <= max && values.every(value => text(value, 100)) && new Set(values).size === values.length }

/** 빈 문자열이나 계약 상한을 넘는 문자열을 표시하지 않는다.
 * Args: value 입력, max 문자 상한. Returns: 원문 또는 null. Raises: 없음. Side Effects: 없음.
 */
function text(value, max = 10000) { return typeof value === 'string' && value.trim() && value.length <= max ? value : null }
