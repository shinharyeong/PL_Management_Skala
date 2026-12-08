import test from 'node:test'
import assert from 'node:assert/strict'
import { differentRequestedYears, fetchWorkspaceArtifact, recalledWorkspace, rememberWorkspace, runFinished, workspaceReport, validWorkspaceBasis, waitForWorkspace } from './decision-workspace-api.js'
import { workflowTarget, workspaceInsights } from './decision-workspace-insights.js'

const basis = { masterId: '101', label: '11월 확정본', year: 2026, month: 11 }
const context = { masterId: '101', masterLabel: basis.label, year: 2026, baseMonth: 11, analysisId: null, revision: null }
const id = 'c81d29d1-0aaf-4900-a78b-765678952fb8'

/** 실제 관찰 계약을 가진 단일 문서의 합성 세션을 만든다.
 * Args: 없음. Returns: 합성 세션. Raises: 없음. Side Effects: 없음.
 */
function sessionFixture() {
  return { id, basis, revision: 1, report: { id: 'report-1', revision: 1, basis, request: '목표 비교',
    response: { mode: 'MODEL', status: 'COMPLETED', context, observations: [{ id: 'goal', tool: 'goal_preview', status: 'SUCCESS', label: '목표 비교', basis: context,
      data: { saved: false, year: 2026, baseMonth: 11, unit: 'KRW', basis: 'FIXED_ANNUAL_OUTLOOK', baselineProfitWon: '123456789.123456', targetProfitWon: '100000000000', gapWon: '99876543210.876544', signedGapWon: '99876543210.876544', surplusWon: '0', forecastMeetsTarget: false } }], limitations: [] } } }
}

/** 기존 보고서의 미재확인을 현재 숫자로 복사하지 않고 명시적으로 표시한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 세션만 변경한다.
 */
test('unqueried report sections remain visible without copying earlier financial values', function reportContinuity() {
  const session = sessionFixture()
  session.report.sections = [{ tool: 'company_pnl', label: '전사 손익', status: 'NOT_RECHECKED',
    observationIds: [], lastVerifiedRevision: 1, lastVerifiedAt: '2026-11-30T01:00:00Z', message: '이번 실행에서 재확인하지 못했습니다.' }]
  const report = workspaceReport(session)
  assert.equal(report.result.state, 'PARTIAL')
  assert.equal(report.result.sections[0].status, 'NOT_RECHECKED')
  assert.equal(report.result.goal.baselineProfitWon, '123456789.123456')
  assert.equal(report.result.sources.length, 1)
  for (const change of [{ status: 'READY' }, { observationIds: ['previous-company-result'] }, { lastVerifiedRevision: 2 }, { status: 'APPROVED' }]) {
    const changed = structuredClone(session)
    Object.assign(changed.report.sections[0], change)
    assert.equal(workspaceReport(changed), null)
  }
})

/** 문서와 기준이 같을 때 서버 금액을 보존하고 기준·revision 혼합을 차단한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만 수행.
 */
test('workspace document keeps exact observations and rejects a different revision or baseline', function reportBasis() {
  const session = sessionFixture()
  const report = workspaceReport(session)
  assert.equal(report.result.goal.baselineProfitWon, '123456789.123456')
  assert.equal(report.result.goal.gapWon, '99876543210.876544')
  assert.equal(workspaceReport({ ...session, revision: 2 }), null)
  assert.equal(workspaceReport({ ...session, basis: { ...basis, masterId: '102' } }), null)
  assert.equal(workspaceReport({ ...session, report: { ...session.report, response: { ...session.report.response, context: { ...context, baseMonth: 10 } } } }), null)
})

/** 기준 누락과 다른 기간의 명시적 요청을 자동 보정하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 없음.
 */
test('missing basis stays missing and explicit other years require confirmation', function periodChoice() {
  assert.equal(validWorkspaceBasis({ ...basis, month: 0 }), false)
  assert.equal(validWorkspaceBasis({ ...basis, masterId: 101 }), false)
  assert.deepEqual(differentRequestedYears('2025년과 2026년 비교, 2025년 기준', 2026), [2025])
  assert.deepEqual(differentRequestedYears('목표 2025억으로', 2026), [])
})

/** 다른 세션의 늦은 실행이나 알 수 없는 종료 상태를 거절한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 없음.
 */
test('run polling cannot accept another session or an unknown status', function runScope() {
  assert.equal(runFinished({ id, sessionId: 'one', status: 'RUNNING' }, 'one'), false)
  assert.equal(runFinished({ id, sessionId: 'one', status: 'PARTIAL' }, 'one'), true)
  assert.throws(() => runFinished({ id, sessionId: 'other', status: 'COMPLETED' }, 'one'))
  assert.throws(() => runFinished({ id, sessionId: 'one', status: 'APPROVED' }, 'one'))
})

/** 재개용 저장에는 사용자별 식별자만 남고 다른 사용자의 ID를 사용하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리 Map 변경.
 */
test('session resume persists only a user-scoped identifier', function privateResume() {
  const values = new Map()
  const storage = { getItem: values.get.bind(values), setItem: values.set.bind(values), removeItem: values.delete.bind(values) }
  rememberWorkspace('user-one', id, storage)
  assert.equal(recalledWorkspace('user-one', storage), id)
  assert.equal(recalledWorkspace('user-two', storage), null)
  assert.deepEqual([...values.values()], [id])
  rememberWorkspace('user-one', null, storage)
  assert.equal(recalledWorkspace('user-one', storage), null)
})

/** 취소된 화면의 폴링 대기를 즉시 종료한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 테스트 타이머와 중단 신호만 사용.
 */
test('unmounted or changed basis aborts a pending poll', async function abortPoll() {
  const controller = new AbortController(), waiting = waitForWorkspace(controller.signal, 10000)
  controller.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
})

/** 전체 보고서는 만료·타입·크기 검증을 통과한 인증 파일만 다운로드한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 Blob만 사용.
 */
test('full report export rejects an expired receipt and a mismatched file', async function downloadContract() {
  const blob = new Blob(['xlsx'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const artifact = { artifactId: id, filename: 'report.xlsx', byteSize: blob.size, contentType: blob.type, expiresAt: '2030-01-01T00:00:00Z' }
  let called = 0
  /** 인증 GET 경로와 응답을 검증한다.
   * Args: path 요청 경로. Returns: 합성 Blob. Raises: 검증 실패. Side Effects: 호출 수 증가.
   */
  async function api(path) { called++; assert.equal(path, `/api/v1/decision-agent/report-artifacts/${id}`); return blob }
  assert.equal(await fetchWorkspaceArtifact(api, artifact, null, 0), blob)
  await assert.rejects(fetchWorkspaceArtifact(api, { ...artifact, byteSize: 999 }, null, 0))
  await assert.rejects(fetchWorkspaceArtifact(api, { ...artifact, expiresAt: '2000-01-01' }, null, Date.now()))
  assert.equal(called, 2)
})

/** 새 도구도 같은 실행의 성공 기준을 요구하고 가정 계산을 승인 효과로 바꾸지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 없음.
 */
test('new insights preserve unverified assumptions and reject mismatched observations', function insightScope() {
  const observation = { id: 'simulation', status: 'SUCCESS', tool: 'scenario_simulate', basis: context,
    data: { saved: false, assumptionStatus: 'UNVERIFIED', unit: 'KRW', candidates: [], result: { conditionalEffectWon: '3000000000' } } }
  assert.equal(workspaceInsights({ context, observations: [observation] }).length, 1)
  assert.equal(workspaceInsights({ context, observations: [{ ...observation, basis: { ...context, masterId: '102' } }] }).length, 0)
  assert.equal(workspaceInsights({ context, observations: [{ ...observation, data: { ...observation.data, assumptionStatus: 'APPROVED' } }] }).length, 0)
})

/** 업무 링크는 내부 검토 화면과 완전한 숫자 ID를 요구한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 탐색 없음.
 */
test('workflow links reject arbitrary navigation and incomplete workflow targets', function links() {
  assert.deepEqual(workflowTarget({ path: '/monthly', query: { requestId: '1', organizationId: '2', reviewItemId: '3' } }), { requestId: '1', organizationId: '2', reviewItemId: '3' })
  assert.equal(workflowTarget({ path: 'https://example.com', query: { requestId: '1', organizationId: '2' } }), null)
  assert.equal(workflowTarget({ path: '/planning/gap', query: { requestId: '1', organizationId: '2' } }), null)
  assert.equal(workflowTarget({ path: '/monthly', query: { reviewItemId: '3' } }), null)
  assert.equal(workflowTarget({ path: '/monthly', query: { requestId: '1', organizationId: '2<script>' } }), null)
})
