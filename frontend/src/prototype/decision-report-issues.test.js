import test from 'node:test'
import assert from 'node:assert/strict'
import { reportIssues } from './decision-report-issues.js'
import { analysisBrief } from './decision-conversation-api.js'
import { buildPreviewResult } from './decision-preview-result.js'

/** 실제 데이터 없이 논점·조직 회신·검토 기록이 연결된 응답을 만든다.
 * Args: 없음. Returns: 독립된 합성 응답. Raises: 없음. Side Effects: 없음.
 */
function fixture() {
  const context = { masterId: '7', year: 2026, baseMonth: 10, analysisId: null, revision: null }
  const observations = [
    { id: 'pnl', tool: 'company_pnl', status: 'SUCCESS', basis: { ...context }, data: { planDifferenceWon: '-1000000000' } },
    { id: 'explain', tool: 'approved_explanations', status: 'SUCCESS', basis: { ...context }, data: { items: [
      { kind: 'APPROVED_EXPLANATION', refId: 'explanation-20', organizationId: 'a', label: '합성 가부문 · 광고', text: '광고 집행 시점을 앞당겼습니다.', facts: { explanationId: '20', year: 2026, month: 11, scenario: 'ESTIMATE', active: true, reviewNote: '집행 시점과 계약 내용을 추가 대조해 주세요.', reviewerName: '검토 담당', reviewerRole: 'PLANNER' } },
      { kind: 'APPROVED_EXPLANATION', refId: 'explanation-21', organizationId: 'b', label: '합성 나부문 · 광고', text: '계약 조건이 변경되었습니다.', facts: { explanationId: '21', year: 2026, month: 10, scenario: 'ACTUAL', active: false, reviewNote: null, reviewerName: null, reviewerRole: null } },
    ] } },
  ]
  const financial = { observationId: 'pnl', path: '/data/planDifferenceWon', quote: '-1000000000' }
  const explanation = { observationId: 'explain', path: '/data/items/0/text', quote: observations[1].data.items[0].text }
  const note = { observationId: 'explain', path: '/data/items/0/facts/reviewNote', quote: observations[1].data.items[0].facts.reviewNote }
  const findings = [
    { id: 'f1', kind: 'FACT', text: '전망은 계획에 미달합니다.', citations: [financial], uncertainty: null },
    { id: 'f2', kind: 'FACT', text: '해당 조직은 광고 집행 시점이 앞당겨졌다고 회신했습니다.', citations: [explanation], uncertainty: null },
    { id: 'p1', kind: 'INTERPRETATION', text: '집행 시점과 계약 조건을 먼저 대조할 필요가 있습니다.', citations: [note, explanation], uncertainty: '회신은 잔여 추정에 관한 설명이며 연간 차이 전체의 원인으로 확정하지 않습니다.' },
  ]
  const issues = [{ id: 'i1', title: '집행 시점 조정의 영향 확인', factFindingIds: ['f1', 'f2'], opinionFindingId: 'p1', explanationIds: ['20'] }]
  return { context, observations, mode: 'MODEL', status: 'COMPLETED', answer: '계획 차이와 관련 회신을 검토했습니다.', citations: [financial, explanation, note],
    brief: { summary: '계획 차이와 관련 회신을 검토했습니다.', findings, issues,
      requirements: [{ id: 'r1', requestQuote: '계획 차이와 소명을 검토해 줘', question: '차이와 회신 검토', status: 'ANSWERED', findingIds: ['f1', 'f2', 'p1'], missingInformation: null, followUpQuestion: null }] } }
}

/** 논점의 원문·실제 검토 기록·AI 해석을 구분해 기존 표시 경로까지 연결한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('report issue links current findings, organization reply and real review note without rewriting', function issueFlow() {
  const response = fixture(), before = JSON.stringify(response)
  const brief = analysisBrief(response)
  assert.equal(brief.issues.length, 1)
  const issue = brief.issues[0]
  assert.equal(issue.facts.length, 2); assert.equal(issue.opinion.kind, 'INTERPRETATION')
  assert.equal(issue.explanations[0].answer, response.observations[1].data.items[0].text)
  assert.equal(issue.explanations[0].reviewNote, '집행 시점과 계약 내용을 추가 대조해 주세요.')
  assert.equal(issue.explanations[0].reviewerRole, 'PLANNER')
  assert.equal(issue.explanations[0].month, 11)
  assert.match(issue.explanations[0].comparisonLabel, /추정/)
  const result = buildPreviewResult({ phase: 'RESULT', payload: { ...response.context, message: '계획 차이와 소명을 검토해 줘' }, response }, response.context)
  assert.equal(result.issues[0].id, 'i1')
  assert.equal(JSON.stringify(response), before)
})

/** 다른 조직·다른 행의 소명을 존재한다는 이유로 논점에 연결하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 사본만 수정.
 */
test('issue rejects uncited other organization, metadata-only and stale explanation references', function wrongExplanation() {
  let response = fixture(); response.brief.issues[0].explanationIds = ['21']
  assert.equal(analysisBrief(response), null)
  response = fixture(); response.brief.findings[1].citations = [{ observationId: 'explain', path: '/data/items/0/facts/explanationId', quote: '20' }]
  response.brief.issues[0].opinionFindingId = null
  assert.equal(analysisBrief(response), null)
  response = fixture(); response.observations[1].basis.masterId = 'stale'
  assert.equal(reportIssues(response.brief.issues, response.brief.findings, response.observations, response.context), null)
  response = fixture(); response.brief.issues[0].opinionFindingId = null; response.brief.issues[0].explanationIds = ['21']
  response.brief.findings[1].citations = [{ observationId: 'explain', path: '/data/items/1/facts/reviewNote', quote: 'null' }]
  assert.equal(analysisBrief(response), null)
})

/** 근거 해석을 사실·가설로 바꿔 기획 검토 의견처럼 보이게 하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 사본만 수정.
 */
test('issue rejects incorrect finding roles and duplicated references', function issueReferences() {
  const changes = [
    { opinionFindingId: 'f1' }, { opinionFindingId: 'missing' }, { factFindingIds: ['p1'] },
    { factFindingIds: ['f1', 'f1'] }, { explanationIds: ['20', '20'] }, { extra: 'untrusted' },
  ]
  for (const change of changes) {
    const response = fixture(); Object.assign(response.brief.issues[0], change)
    assert.equal(analysisBrief(response), null)
  }
  const response = fixture(); response.brief.issues.push({ ...response.brief.issues[0], id: 'i2' })
  assert.equal(analysisBrief(response), null)
})

/** 기록 없는 검토 의견과 과거 응답의 미편집 상태를 임의로 채우지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 사본만 수정.
 */
test('missing recorded opinion remains absent and legacy brief has no synthetic issues', function missingNotes() {
  const response = fixture(); delete response.brief.issues
  assert.deepEqual(analysisBrief(response).issues, [])
  const source = fixture()
  source.brief.issues[0].explanationIds = ['21']
  source.brief.issues[0].opinionFindingId = null
  source.brief.findings[1].citations = [{ observationId: 'explain', path: '/data/items/1/text', quote: source.observations[1].data.items[1].text }]
  const issue = analysisBrief(source).issues[0]
  assert.equal(issue.opinion, null); assert.equal(issue.explanations[0].reviewNote, null)
  assert.equal(issue.explanations[0].reviewerRole, null); assert.equal(issue.explanations[0].active, false)
})

/** 상세 도구의 수락된 선택 회신만 실제 검토 메모와 연결한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('accepted detail notes retain source period and unaccepted detail cannot be attached', function detailNotes() {
  const response = fixture(), context = response.context
  const observation = { id: 'detail', tool: 'explanation_detail', status: 'SUCCESS', basis: context, data: { source: { organizationId: 'a', year: 2026, month: 9, scenario: 'ACTUAL' }, path: '가부문 · 광고', selectedExplanation: { id: '20', verdict: 'ACCEPTED', answer: '해당 월 계약 변경', reviewNote: '계약 확인 필요' } } }
  response.observations = [observation]
  response.brief.issues[0].factFindingIds = ['f2']; response.brief.issues[0].opinionFindingId = null
  response.brief.findings[1].citations = [{ observationId: 'detail', path: '/data/selectedExplanation/reviewNote', quote: '계약 확인 필요' }]
  const issue = reportIssues(response.brief.issues, response.brief.findings, [observation], context)[0]
  assert.equal(issue.explanations[0].month, 9); assert.equal(issue.explanations[0].reviewNote, '계약 확인 필요')
  observation.data.selectedExplanation.verdict = 'PENDING'
  assert.equal(reportIssues(response.brief.issues, response.brief.findings, [observation], context), null)
})
