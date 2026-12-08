import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import PrimeVue from 'primevue/config'

const modules = new Map(), basis = { masterId: '101', year: 2026, baseMonth: 11, analysisId: null, revision: null }
/** 실제 SFC와 하위 컴포넌트를 파일 생성 없이 컴파일한다.
 * Args: filename SFC URL. Returns: 메모리 모듈 URL Promise. Raises: 소스·컴파일 오류. Side Effects: 소스 읽기·메모리 캐시.
 */
async function compileSfc(filename) {
  if (modules.has(filename.href)) return modules.get(filename.href)
  const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
  let code = compileScript(descriptor, { id: 'workspace-insight-test', inlineTemplate: true }).content
  for (const [match, quote, specifier] of [...code.matchAll(/from (['"])([^'"]+)\1/g)]) {
    const resolved = specifier.endsWith('.vue') ? await compileSfc(new URL(specifier, filename)) : specifier.startsWith('.') ? new URL(specifier, filename).href : import.meta.resolve(specifier)
    code = code.replace(match, `from ${quote}${resolved}${quote}`)
  }
  const result = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  modules.set(filename.href, result); return result
}
/** 성공 관찰을 실제 새 보고서 섹션으로 렌더링한다.
 * Args: observations 합성 관찰. Returns: HTML Promise. Raises: 컴파일·렌더 오류. Side Effects: 메모리 렌더.
 */
async function render(observations) {
  const component = (await import(await compileSfc(new URL('./DecisionWorkspaceInsights.vue', import.meta.url)))).default
  return renderToString(createSSRApp(component, { response: { context: basis, observations } }).use(PrimeVue))
}
/** 시뮬레이션의 정확한 조건부 금액과 보호 제약 제외를 같은 보고서에 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 메모리 렌더.
 */
test('simulation document labels assumptions and preserves decimal effects and exclusions', async function scenarioReport() {
  const html = await render([{ id: 'sim', label: '가정 시뮬레이션', tool: 'scenario_simulate', status: 'SUCCESS', basis,
    data: { saved: false, assumptionStatus: 'UNVERIFIED', unit: 'KRW', candidates: [{ id: 'c1', title: '매출 증가 가정' }, { id: 'c2', title: '보호 비용 가정' }], result: { baselineProfitWon: '92000000000', conditionalOutlookWon: '95000000000.123456', conditionalGapWon: '5000000000', effects: [{ candidateId: 'c1', netEffectWon: '3000000000.123456', included: true }, { candidateId: 'c2', netEffectWon: '1000000000', included: false, exclusionReasons: ['PROTECTED_CATEGORY'] }] } } }])
  assert.match(html, /검증 전 가정 · 조건부 계산/)
  assert.match(html, /950\.00000000123456억/)
  assert.match(html, /30\.00000000123456억/)
  assert.match(html, /보호할 비용에 해당/)
  assert.ok(!html.includes('검증된 개선 효과'))
})
/** 소명 원문을 안전하게 표시하며 반복 분류의 한계와 실제 업무 링크를 함께 제공한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 메모리 렌더.
 */
test('insight document distinguishes repeated classification, live workflow and escaped explanation evidence', async function explanationsReport() {
  const html = await render([
    { id: 'detail', label: '소명 상세', tool: 'explanation_detail', status: 'SUCCESS', basis, data: { selectedExplanation: { answer: '<script>합성 원문</script>' }, roundCount: 2, evidenceCount: 1, comparisonRowCount: 1, evidence: [{ sourceSheet: '손익', sourceCell: 'A10', amount: '123456789.123456' }], link: { path: '/monthly', query: { requestId: '1', organizationId: '2', reviewItemId: '3' } } } },
    { id: 'trends', label: '기간별 소명', tool: 'explanation_trends', status: 'SUCCESS', basis, data: { periods: [{ year: 2026, month: 10, status: 'TRUNCATED' }], complete: false, repetitions: [{ organizationName: '합성 조직', itemName: '외주비', categoryName: '일정 조정', periodCount: 2 }] } },
    { id: 'workflow', label: '업무 현황', tool: 'workflow_status', status: 'SUCCESS', basis, data: { scope: 'LIVE_MONTHLY_WORKFLOW', executed: false, year: 2026, month: 11, organizations: [{ organizationId: '2', organizationName: '합성 조직', requestedCount: 3, waitingReplyCount: 1, reviewNeededCount: 1, acceptedCount: 1, link: { path: '/monthly', query: { requestId: '1', organizationId: '2' } } }] } },
  ])
  assert.ok(!html.includes('<script>합성 원문'))
  assert.match(html, /&lt;script&gt;합성 원문/)
  assert.match(html, /A10/); assert.match(html, /1\.23456789123456억/)
  assert.match(html, /같은 원인이나 향후 개선 효과로 확정하지 않습니다/)
  assert.match(html, /일부 기간이나 항목의 자료가 충분하지 않습니다/)
  assert.match(html, /회신·검토 진행에 따라 바뀔 수 있습니다/)
  // 업무 링크는 주소 이동이 아니라 월간 관리 화면을 여는 버튼이다(예전 /planning/gap 주소는 없다).
  assert.match(html, /<button type="button" class="insight-work-link">소명 검토 화면 열기/)
  assert.doesNotMatch(html, /planning\/gap/)
})

/** 역사 원문의 기간·이전 수정본·현재 메모와 상속 메모를 실제 화면에서 구분한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 메모리 렌더.
 */
test('history document renders scoped original replies and distinct inherited planning notes', async function historyDocument() {
  const html = await render([{ id: 'history', label: '과거 소명', tool: 'historical_explanations', status: 'SUCCESS', basis,
    data: { scope: 'FIXED_MASTER_ORGANIZATIONS_HISTORY', scopeKey: 'history:101', basisMasterId: '101', unit: 'KRW', knowledgeAsOf: '2026-11-30T00:00:00Z',
      fromMonth: '2024-01', toMonth: '2025-12', periods: [], complete: true, total: 30, returned: 1, offset: 0, limit: 10, hasMore: true, nextOffset: 1,
      items: [{ explanationId: '501', organizationId: '2', organizationName: '합성 미디어', itemName: '제휴상품', sourceSubmissionId: '50', itemYear: 2024, itemMonth: 12,
        verdict: 'ACCEPTED', scenario: 'ACTUAL', active: false, isLatestSubmission: false, answer: '<script>정산 9억 이연</script>', reviewNote: null,
        inheritedReview: { sourceExplanationId: '400', reviewNote: '이전 계약 확인 메모', reviewerName: '검토 담당', reviewedAt: '2024-12-20' } }] } }])
  assert.match(html, /2024년 12월/); assert.match(html, /이전 수정본의 소명 이력/)
  assert.match(html, /현재 원문 페이지 1건 \/ 해당 범위 전체 30건/); assert.match(html, /다음 페이지 있음/)
  assert.match(html, /&lt;script&gt;정산 9억 이연/); assert.ok(!html.includes('<script>정산'))
  assert.match(html, /이전 소명 검토 의견 · 원소명 400/); assert.match(html, /이전 계약 확인 메모/)
  assert.match(html, /연결된 검토 의견이 확인되지 않았습니다/)
})

/** 연간계획 소명과 커버리지를 현재 월별 실적·수정본으로 표시하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('annual plan history labels its confirmed year and versions independently from the current financial basis', async function annualPlanDocument() {
  const html = await render([{ id: 'annual', label: '연간 계획 근거', tool: 'historical_explanations', status: 'SUCCESS', basis,
    data: { scope: 'FIXED_MASTER_ORGANIZATIONS_HISTORY', scopeKey: 'history:101:ANNUAL_PLAN', basisMasterId: '101', unit: 'KRW', knowledgeAsOf: '2026-11-30T00:00:00Z',
      fromMonth: '2024-01', toMonth: '2024-12', sourceType: 'ANNUAL_PLAN', periods: [], complete: true,
      annualPeriods: [{ year: 2024, masterId: '12', seq: 3, organizationCount: 10, expectedOrganizationCount: 10, complete: true, status: 'AVAILABLE' }],
      total: 1, returned: 1, offset: 0, limit: 10, hasMore: false, nextOffset: null,
      items: [{ explanationId: '501', organizationId: '2', organizationName: '합성 미디어', itemName: '제휴상품', sourceSubmissionId: '50', itemYear: 2024, itemMonth: 12,
        verdict: 'ACCEPTED', scenario: 'PLAN', sourceMasterType: 'ANNUAL_PLAN', sourceYear: 2024, sourceMasterIds: ['11', '12'], sourceMasterSeqs: [2, 3],
        isLatestSubmission: false, answer: '<script>계약 예정 물량으로 연간 계획 산정</script>', reviewNote: null }] } }])
  assert.match(html, /2024년 연간계획 확정본 · 확정 2·3차 · 원천 ID 11, 12/)
  assert.match(html, /연간계획 확정본 확인 범위/); assert.match(html, /요청 조직 원천 확인/)
  assert.match(html, /연간 계획에 대한 회신 · 실적 소명과 구분/)
  assert.match(html, /현재 기준의 실적·추정 소명 및 이익 개선 실적과 구분/)
  assert.match(html, /&lt;script&gt;계약 예정 물량/)
  assert.ok(!html.includes('이전 수정본의 소명 이력') && !html.includes('해당 기간 최신 확정 제출본') && !html.includes('<script>계약'))
})
