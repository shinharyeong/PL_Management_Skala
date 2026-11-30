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
    { id: 'detail', label: '소명 상세', tool: 'explanation_detail', status: 'SUCCESS', basis, data: { selectedExplanation: { answer: '<script>합성 원문</script>' }, roundCount: 2, evidenceCount: 1, comparisonRowCount: 1, evidence: [{ sourceSheet: '손익', sourceCell: 'A10', amount: '123456789.123456' }], link: { path: '/planning/gap', query: { requestId: '1', organizationId: '2', reviewItemId: '3' } } } },
    { id: 'trends', label: '기간별 소명', tool: 'explanation_trends', status: 'SUCCESS', basis, data: { periods: [{ year: 2026, month: 10, status: 'TRUNCATED' }], complete: false, repetitions: [{ organizationName: '합성 조직', itemName: '외주비', categoryName: '일정 조정', periodCount: 2 }] } },
    { id: 'workflow', label: '업무 현황', tool: 'workflow_status', status: 'SUCCESS', basis, data: { scope: 'LIVE_MONTHLY_WORKFLOW', executed: false, year: 2026, month: 11, organizations: [{ organizationId: '2', organizationName: '합성 조직', requestedCount: 3, waitingReplyCount: 1, reviewNeededCount: 1, acceptedCount: 1, link: { path: '/planning/gap', query: { requestId: '1', organizationId: '2' } } }] } },
  ])
  assert.ok(!html.includes('<script>합성 원문'))
  assert.match(html, /&lt;script&gt;합성 원문/)
  assert.match(html, /A10/); assert.match(html, /1\.23456789123456억/)
  assert.match(html, /같은 원인이나 향후 개선 효과로 확정하지 않습니다/)
  assert.match(html, /일부 기간이나 항목의 자료가 충분하지 않습니다/)
  assert.match(html, /회신·검토 진행에 따라 바뀔 수 있습니다/)
  assert.match(html, /href="\/planning\/gap\?requestId=1&amp;organizationId=2&amp;reviewItemId=3"/)
})
