import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import PrimeVue from 'primevue/config'
import { buildPreviewResult } from './decision-preview-result.js'

let component
const compiledModules = new Map()
/** SFC와 하위 SFC를 파일 생성 없이 메모리 모듈로 컴파일한다.
 * Args: filename SFC 파일 URL. Returns: data URL Promise. Raises: 읽기·컴파일·해석 오류.
 * Side Effects: 소스 읽기와 메모리 캐시만 사용한다.
 */
async function sfcModule(filename) {
  if (compiledModules.has(filename.href)) return compiledModules.get(filename.href)
  const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
  let code = compileScript(descriptor, { id: 'preview-report-test', inlineTemplate: true }).content
  const imports = [...code.matchAll(/from (['"])([^'"]+)\1/g)]
  for (const [match, quote, specifier] of imports) {
    const resolved = specifier.endsWith('.vue') ? await sfcModule(new URL(specifier, filename))
      : specifier.startsWith('.') ? new URL(specifier, filename).href : import.meta.resolve(specifier)
    code = code.replace(match, `from ${quote}${resolved}${quote}`)
  }
  const result = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  compiledModules.set(filename.href, result)
  return result
}
/** 실제 보고서와 하위 결과 컴포넌트를 메모리에서 불러온다.
 * Args: 없음. Returns: 컴포넌트 Promise. Raises: 소스·컴파일 오류. Side Effects: 소스 읽기만 수행.
 */
async function reportComponent() {
  if (!component) component = (await import(await sfcModule(new URL('./DecisionPreviewReport.vue', import.meta.url)))).default
  return component
}
/** 검증 DTO를 실제 PrimeVue 컴포넌트의 HTML로 렌더링한다.
 * Args: result 보고서 DTO, workspace 작업공간 표시 여부. Returns: HTML Promise. Raises: 렌더링 오류. Side Effects: 메모리 렌더링만 수행.
 */
async function renderReport(result, workspace = false) { return renderToString(createSSRApp(await reportComponent(), { result, workspace, year: 2026, baselineLabel: '선택한 확정 기준' }).use(PrimeVue)) }
/** 상태별 테스트에 필요한 보고서 기본 구조를 만든다.
 * Args: overrides 바꿀 필드. Returns: 합성 DTO. Raises: 없음. Side Effects: 없음.
 */
function reportData(overrides = {}) { return { state: 'EMPTY', context: null, goal: null, organizations: [], organizationCount: null, explanationCount: null, warnings: [], sources: [], capturedAt: null, ...overrides } }

/** 분석 표시 모델의 사실·해석·미해결 질문을 합성한다.
 * Args: 없음. Returns: 표시용 분석. Raises: 없음. Side Effects: 없음.
 */
function reportBrief() {
  const requirements = [{ id: 'r1', question: '계획 대비 차이 확인', status: 'ANSWERED', statusLabel: '답변됨' },
    { id: 'r2', question: '개선 가능성 확인', status: 'NEEDS_INPUT', statusLabel: '추가 확인', missingInformation: '납품 일정과 추가 비용 자료가 필요합니다.', followUpQuestion: '조직이 확인한 납품 일정은 언제인가요?' }]
  return { summary: '계획 차이는 확인했지만 개선 가능성은 추가 자료가 필요합니다.', answeredCount: 1, requirements, unresolved: [requirements[1]],
    findings: [{ id: 'f1', kind: 'FACT', kindLabel: '확인된 사실', text: '해당 사업부는 계획에 미달합니다.', uncertainty: null, citations: [{ observationId: 'obs-1', label: '조직 손익', field: '계획 대비 차이', displayQuote: '-1.23456789123456억 원' }] },
      { id: 'f2', kind: 'INTERPRETATION', kindLabel: '근거 해석', text: '소명과 계획 차이를 함께 검토할 필요가 있습니다.', uncertainty: '소명이 차이 전체를 설명하는지는 확인이 필요합니다.', citations: [{ observationId: 'obs-2', label: '승인 소명', field: '근거 내용', displayQuote: '납품 일정 변경' }] },
      { id: 'f3', kind: 'HYPOTHESIS', kindLabel: '검토 가설', text: '납품 일정 회복을 검토할 수 있습니다.', uncertainty: '금액과 반영 시점은 아직 확인하지 않았습니다.', citations: [{ observationId: 'obs-2', label: '승인 소명', field: '근거 내용', displayQuote: '<script>원문 텍스트</script>' }] }] }
}

/** 보고서가 정형 지표를 넘어 근거 해석·가설·구체적 질문을 같은 카드에 담는지 검증한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행.
 */
test('report renders grounded explanation and actual follow-up requirements with safe citations', async function analysisReport() {
  const html = await renderReport(reportData({ state: 'PARTIAL', status: 'NEEDS_INPUT', brief: reportBrief(), sources: [{ id: 'obs-1', label: '조직 손익' }, { id: 'obs-2', label: '승인 소명' }] }))
  assert.match(html, /계획 차이는 확인했지만 개선 가능성은 추가 자료가 필요합니다/)
  assert.match(html, /확인된 사실/); assert.match(html, /근거 해석/); assert.match(html, /검토 가설/)
  assert.match(html, /판단의 한계/); assert.match(html, /금액과 반영 시점은 아직 확인하지 않았습니다/)
  assert.match(html, /조직이 확인한 납품 일정은 언제인가요/)
  assert.match(html, /-1\.23456789123456억 원/)
  assert.match(html, /1 \/ 2개 답변/)
  assert.ok(!html.includes('<script>원문'))
  assert.ok(!html.includes('목표 기간과 확정 기준이 같은 범위인지 확인합니다'))
  assert.equal((html.match(/class="preview-report"/g) || []).length, 1)
})

/** 미조회 상태를 0원·0건이나 완료로 표현하지 않는지 검증한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행.
 */
test('empty report shows one report outline without invented figures or zero evidence count', async function emptyReport() {
  const html = await renderReport(reportData())
  assert.match(html, /검토할 목표를 기다리고 있습니다/)
  assert.match(html, /승인 소명은 추가 확인이 필요합니다/)
  assert.ok(!html.includes('승인 소명 0건'))
  assert.equal((html.match(/class="preview-report"/g) || []).length, 1)
  assert.ok(!html.includes('완료되었습니다'))
})

/** 부분 결과에서도 정확한 전망·목표·차이와 전체 조직 수가 보존되는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행.
 */
test('partial report renders precise backend goal values and keeps total organization count', async function partialReport() {
  const organizations = []
  for (let index = 1; index <= 5; index++) organizations.push({ id: String(index), name: `사업부 ${index}`, actualWon: '146092115000', planDifferenceWon: index === 5 ? '-123456789.123456' : '123456789.123456', direction: index === 5 ? 'DECREASE' : 'INCREASE', favorability: index === 5 ? 'UNFAVORABLE' : 'FAVORABLE', missing: false })
  const html = await renderReport(reportData({ state: 'PARTIAL', context: { masterLabel: '11월 확정', year: 2026, baseMonth: 11 }, goal: { baselineProfitWon: '146092115000', targetProfitWon: '100000000000', gapWon: '0', surplusWon: '46092115000', forecastMeetsTarget: true }, organizations, organizationCount: 16, explanationCount: 0, sources: [{ id: 'obs-1', label: '목표 비교 원문' }], capturedAt: '2026-11-26T00:00:00Z' }))
  assert.match(html, /현재 전망은 목표 이상입니다/)
  assert.match(html, /1,460\.92115/)
  assert.match(html, /460\.92115/)
  assert.match(html, /-1\.23456789123456/)
  assert.match(html, /계획 미달/)
  assert.match(html, /16개 조직 중/)
  assert.match(html, /5개 표시/)
  assert.match(html, /승인 소명 0건 조회/)
  assert.match(html, /답변 일부 미완료/)
  assert.match(html, /목표 비교 원문/)
})

/** 실제 차이 조회 계약을 보고서까지 연결해 누락된 표를 표시하고 미조회 전망을 구분한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 자료의 메모리 투영·SSR만 수행한다.
 */
test('driver-only results render organization differences with their limited scope and source', async function driverOnlyReport() {
  const context = { masterId: '101', year: 2026, baseMonth: 10, analysisId: null, revision: null }
  const observation = { id: 'driver-source', tool: 'profit_drivers', label: '합성 손익 차이', status: 'SUCCESS', basis: context,
    data: { total: '-9', items: [{ organization: { id: 'synthetic-org', name: '합성 조직' }, opDiff: '-123456789.123456', opDiffRate: '-1.2' }] }, warnings: [] }
  const result = buildPreviewResult({ phase: 'RESULT', source: 'CHAT', payload: { masterId: '101', analysisId: null, expectedRevision: null },
    response: { mode: 'MODEL', status: 'NEEDS_INPUT', context, observations: [observation], limitations: [] } }, context)
  const html = await renderReport(result)
  assert.match(html, /합성 조직/)
  assert.match(html, /-1\.23456789123456/)
  assert.match(html, /차이만 조회/)
  assert.match(html, /연간 전망 미조회/)
  assert.match(html, /전체 조직 수는 조회되지 않았습니다/)
  assert.match(html, /합성 손익 차이/)
  assert.ok(!html.includes('조직별 계획 차이는 추가 조회가 필요합니다'))
  assert.ok(!html.includes('기준 1개 조직 중'))
})

/** stale·로딩 상태에서는 이전 금액이 DTO에 남아 있어도 표시하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행.
 */
test('stale and loading report states suppress old goal values and source actions', async function staleReport() {
  const previous = { goal: { baselineProfitWon: '9876543210000', targetProfitWon: '100000000000', surplusWon: '9776543210000', gapWon: '0', forecastMeetsTarget: true }, organizations: [{ id: 'old', name: '이전 조직', actualWon: '9876543210000' }], sources: [{ id: 'old', label: '이전 원문' }], brief: reportBrief() }
  for (const state of ['STALE', 'LOADING']) {
    const html = await renderReport(reportData({ ...previous, state }))
    assert.ok(!html.includes('98,765.4321') && !html.includes('이전 조직') && !html.includes('이전 원문'))
    assert.ok(!html.includes('납품 일정') && !html.includes('근거를 연결한 분석'))
    assert.match(html, state === 'STALE' ? /기준이 바뀌어 다시 비교가 필요합니다/ : /현재 전망과 목표를 확인하고 있습니다/)
  }
})

/** 중단된 분석의 유효 문장은 남기고 미완료 안내와 서버 원인을 가리지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 DTO의 메모리 SSR만 수행한다.
 */
test('partial narrative is shown with incomplete status and the server reason rather than generic retry advice', async function partialNarrative() {
  const brief = reportBrief(), reason = '시스템 안내: 모델 응답의 요약 검증을 완료하지 못했습니다.'
  const html = await renderReport(reportData({ state: 'PARTIAL', status: 'LIMIT_REACHED', brief,
    executionSummary: '조회 성공 2건 · 답변 미완료', incompleteReason: reason, sources: [{ id: 'obs-1', label: '합성 조회 근거' }] }))
  assert.ok(html.includes(brief.summary))
  assert.ok(html.includes(brief.findings[0].text))
  assert.ok(html.includes(reason))
  assert.match(html, /조회 성공 2건 · 답변 미완료/)
  assert.ok(!html.includes('질문 범위를 좁혀'))
  assert.ok(!html.includes('요청 항목 확인 완료'))
  const stale = await renderReport(reportData({ state: 'STALE', brief, executionSummary: '조회 성공 2건 · 답변 미완료', incompleteReason: reason }))
  assert.ok(!stale.includes(reason))
  assert.ok(!stale.includes(brief.findings[0].text))
})

/** 실제 도구 응답을 한 장 보고서에 연결하고 파일·소명 범위와 원문 이스케이프를 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError. Side Effects: 메모리 응답 투영·SSR만 사용한다.
 */
test('report tool results render preview, linked download and explanation coverage even after incomplete narrative', async function reportTools() {
  const context = { masterId: '101', year: 2026, baseMonth: 10, analysisId: null, revision: null }
  /** 같은 기준의 성공 관찰을 만든다. Args: tool 이름, id 식별자, data 자료. Returns: 관찰. Raises: 없음. Side Effects: 없음. */
  function observation(tool, id, data) { return { tool, id, data, label: tool, basis: context, status: 'SUCCESS', warnings: [] } }
  const basis = { masterId: '101', year: 2026, month: 10, sourceVersion: 'master-2026-10' }
  const observations = [
    observation('report_preview', 'obs-1', { ...basis, templateId: '7', templateVersion: 3, templateName: '경영회의 자료', blockId: null, dataStatus: 'CONFIRMED', saved: false,
      blocks: [{ id: 't', kind: 'title', text: '실제 조회한 보고서' }, { id: 'p', kind: 'paragraph', text: '<script>수락 소명 원문</script>' }, { id: 'c', kind: 'numbercard', cards: [{ label: '조회 금액', won: '-123456789.123456' }] }] }),
    observation('report_export', 'obs-2', { artifactId: '12345678-1234-4321-8432-123456789012', previewObservationId: 'obs-1', filename: '경영회의_2026-10.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', byteSize: 4000, expiresAt: '2099-01-01T00:00:00Z',
      ready: true, masterId: '101', templateId: '7', templateVersion: 3, format: 'XLSX', saved: false }),
    observation('explanation_overview', 'obs-3', { ...basis, comparison: 'ESTIMATE_VS_PREVIOUS', itemYear: 2026, itemMonth: 11, itemScenario: 'ESTIMATE', hasApplicablePeriod: true,
      selectedOrganizationId: '8', summary: { acceptedCount: 12, reviewingCount: 4, unclassifiedAcceptedCount: 2, fullyClassified: false },
      gapTotalWon: '-123456789.123456', classifiedTotalWon: '-100000000', matchesGapTotal: false,
      categoryTotals: [{ categoryId: '1', name: '집행 시점', gapAmountWon: '-100000000', subtotal: true }], categories: { items: [{ id: '1', name: '집행 시점' }] },
      items: [{ explanationId: '20', organization: { id: '8', name: '조회한 조직' }, item: '광고비', gapAmount: '-123456789.123456', answer: '<img src=x onerror=bad()>일정 변경', categoryId: '1' }],
      reviewing: [{ organization: { name: '확인 조직' }, item: '임차료', gapAmount: '150000000' }], offset: 0, limit: 10, nextOffset: 10, hasMore: true }),
  ]
  const result = buildPreviewResult({ executionId: 'current-report', phase: 'RESULT', source: 'CHAT', payload: { masterId: '101', analysisId: null, expectedRevision: null },
    response: { mode: 'MODEL', status: 'LIMIT_REACHED', context, observations, limitations: [] } }, context)
  const html = await renderReport(result)
  assert.match(html, /실제 조회한 보고서/); assert.match(html, /XLSX 다운로드/); assert.match(html, /경영회의_2026-10.xlsx/)
  assert.match(html, /보고서 파일을 준비했습니다/); assert.ok(!html.includes('목표 비교 자료를 추가로 확인해야 합니다'))
  assert.match(html, /조회한 페이지의 수락 원문 1건 확인/); assert.ok(!html.includes('승인 소명은 추가 확인이 필요합니다'))
  assert.match(html, /-1\.23456789123456억 원/); assert.match(html, /서버 메모리에만 보관/)
  assert.match(html, /소명 대상: 2026년 11월 · 추정/); assert.match(html, /전사 수락 소명/); assert.match(html, /12건/)
  assert.match(html, /위 분류 합계·건수는 전사 기준/); assert.match(html, /상위 합계/); assert.match(html, /영업이익 영향이나 개선 가능액이 아닙니다/)
  assert.match(html, /상세 자료가 더 있습니다/); assert.match(html, /수락 소명이 없는 항목을 모두 미회신으로 판단하지 않습니다/)
  assert.ok(!html.includes('<script>수락') && !html.includes('<img src=x'))
  assert.equal((html.match(/class="preview-report"/g) || []).length, 1)
  for (const state of ['LOADING', 'STALE', 'EMPTY']) {
    const hidden = await renderReport({ ...result, state })
    assert.ok(!hidden.includes('경영회의_2026-10.xlsx') && !hidden.includes('실제 조회한 보고서') && !hidden.includes('조회한 조직'))
    assert.ok(!hidden.includes('보고서 파일을 준비했습니다') && !hidden.includes('수락 원문 1건'))
  }
  const repeated = { ...result, explanationCount: 3, toolResults: { ...result.toolResults,
    explanations: [...result.toolResults.explanations, { ...result.toolResults.explanations[0], observationId: 'obs-4', comparison: 'ACTUAL_VS_PLAN' }] } }
  const repeatedHtml = await renderReport(repeated)
  assert.match(repeatedHtml, /조회한 페이지의 수락 원문 1건 확인/)
  assert.match(repeatedHtml, /별도 승인 소명 조회 3건과 중복될 수 있습니다/)
  assert.ok(!repeatedHtml.includes('수락 원문 12건') && !repeatedHtml.includes('수락 원문 2건'))
  for (const [excluded, expected] of [[['artifacts'], '보고서 미리보기를 확인했습니다'], [['artifacts', 'previews'], '전사 소명 현황을 확인했습니다']]) {
    const toolResults = { ...result.toolResults }
    for (const key of excluded) toolResults[key] = []
    const partialHtml = await renderReport({ ...result, toolResults })
    assert.ok(partialHtml.includes(expected)); assert.ok(!partialHtml.includes('보고서 파일을 준비했습니다'))
  }
})

/** 빈 자료 틀 목록을 목표 비교 실패와 구분하고 아직 없는 파일을 약속하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError. Side Effects: 합성 결과의 메모리 SSR만 사용한다.
 */
test('empty report template catalog has an explicit report preparation state', async function emptyTemplates() {
  const toolResults = { templates: [{ observationId: 'obs-1', items: [], nextCursor: null }], previews: [], artifacts: [], explanations: [], invalidCount: 0 }
  const result = reportData({ state: 'PARTIAL', sources: [{ id: 'obs-1', label: '보고서 자료 틀 조회' }], toolResults })
  const html = await renderReport(result)
  assert.match(html, /사용 가능한 보고서 자료 틀이 없습니다/)
  assert.match(html, /이번 실행에서 파일을 만들지 않았습니다/)
  assert.ok(!html.includes('XLSX 다운로드') && !html.includes('목표 비교 자료를 추가로 확인해야 합니다'))
  const stale = await renderReport({ ...result, state: 'STALE', explanationCount: 19 })
  assert.ok(!stale.includes('자료 틀을 등록한 뒤') && !stale.includes('승인 소명 19건'))
})

/** 작업공간에서 사용할 합성 관찰을 보고서 표시 모델까지 연결한다.
 * Args: tools 도구·반환값 목록. Returns: 표시 모델. Raises: 없음. Side Effects: 합성 메모리만 사용.
 */
function workspaceFinancialData(tools) {
  const context = { masterId: '77', masterLabel: '합성 확정본', year: 2026, baseMonth: 10, analysisId: null, revision: null }
  const observations = tools.map(([tool, data], index) => ({ id: `obs-${index}`, tool, label: `합성 ${tool}`, status: 'SUCCESS', basis: { ...context }, data }))
  return buildPreviewResult({ phase: 'RESULT', source: 'CHAT', payload: { masterId: '77', analysisId: null, expectedRevision: null },
    response: { mode: 'MODEL', status: 'COMPLETED', context, observations, limitations: [] } }, context)
}

/** 과거 합계를 현재 전망과 별도 본문에 표시하고 부분 원문 조회를 전체 검토로 표현하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 메모리 SSR만 사용.
 */
test('workspace renders historical annual totals and monthly details with exact source values and explicit page scope', async function historicalFigures() {
  const row = { year: 2024, monthCount: 12, organizationCount: 10, rowCount: 120, missingAmountCount: 0, fullPeriodCoverage: true,
    actualRevenueWon: '200000000000', actualCostWon: '153096000000', actualProfitWon: '46904000000',
    planRevenueWon: '200000000000', planCostWon: '150896000000', planProfitWon: '49104000000', profitDifferenceWon: '-2200000000' }
  const data = { scope: 'FIXED_MASTER_ORGANIZATIONS_HISTORY', scopeKey: 'financial:77', basisMasterId: '77', knowledgeAsOf: '2026-11-30T00:00:00Z',
    unit: 'KRW', fromMonth: '2024-01', toMonth: '2025-12', periods: [], complete: false, selectedOrganizationId: null,
    items: [{}], total: 120, returned: 1, offset: 0, limit: 50, hasMore: true, nextOffset: 1,
    summary: { annualTotals: [row], monthlyTotals: [{ ...row, month: 12, monthCount: 1, rowCount: 10 }] } }
  const html = await renderReport(workspaceFinancialData([['financial_trends', data]]), true)
  assert.match(html, /과거 확정 손익 비교/); assert.match(html, /2024-01 ~ 2025-12/)
  assert.match(html, /469\.04/); assert.match(html, /491\.04/); assert.match(html, /-22/)
  assert.match(html, /원금액 46,904,000,000원/)
  assert.match(html, /현재 연간 전망과 별도로 표시합니다/)
  assert.match(html, /전체 조직·월 120개/); assert.match(html, /다음 원문 페이지 있음/)
  assert.match(html, /표시된 부분 합계를 전체 연간 실적으로 해석하지 않습니다/)
  assert.match(html, /2024년 12월/)
  const company = { kpis: [{ key: 'OP', actual: '111600000000', vsPlanAmount: '-2400000000' }], rows: [] }
  const focused = workspaceFinancialData([['financial_trends', { ...data, complete: true }], ['company_pnl', company]])
  focused.brief = { ...reportBrief(), findings: [{ id: 'history-fact', kind: 'FACT', text: '과거 실적을 확인했습니다.',
    citations: [{ observationId: 'obs-0', path: '/data/summary/annualTotals/0/actualProfitWon', displayQuote: '469.04억 원' }] }] }
  const focusedHtml = await renderReport(focused, true)
  const conclusion = focusedHtml.match(/<section class="executive-overview"[\s\S]*?<\/section>/)?.[0] || ''
  assert.match(conclusion, /2024년 영업이익 실적 469\.04억 원 · 계획 대비 -22\.00억 원/)
  assert.ok(!conclusion.includes('1,116'))
  assert.match(focusedHtml, /2026 FIXED BASIS/)
  assert.match(focusedHtml, /재무 기준 2026년 10월 유지/)
  focused.brief.findings[0].citations = [{ observationId: 'obs-1', path: '/data/kpis/0/actual', displayQuote: '1,116억 원' }]
  const ambiguousHtml = await renderReport(focused, true)
  const ambiguous = ambiguousHtml.match(/<section class="executive-overview"[\s\S]*?<\/section>/)?.[0] || ''
  assert.match(ambiguous, /조회한 과거 기간의 확정 손익을 비교했습니다/)
  assert.ok(!ambiguous.includes('1,116'))
})

/** 목표 없이 전사 손익을 조회하면 정밀 전망·차이를 접히지 않은 본문에 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('workspace shows company financial metrics without requiring a target tool', async function companyInBody() {
  const result = workspaceFinancialData([['company_pnl', { kpis: [{ key: 'OP', actual: '146092115000', vsPlanAmount: '-2069485000' }, { key: 'REVENUE', actual: '300000000000', vsPlanAmount: '0' }, { key: 'COST', actual: '153907885000', vsPlanAmount: '2069485000' }], rows: [] }]])
  const html = await renderReport(result, true)
  assert.match(html, /영업이익 전망/); assert.match(html, /1,460\.92115/); assert.match(html, /-20\.69485/)
  assert.match(html, />1,460\.92<\/strong>/)
  assert.match(html, /원금액 146,092,115,000원/)
  assert.match(html, /소수 둘째 자리 반올림/)
  assert.match(html, /1~10월 실적 \+ 11~12월 추정/)
  assert.ok(html.indexOf('1,460.92115') < html.indexOf('report-appendix'))
  assert.ok(!html.includes('목표까지 부족액') && !html.includes('경영 목표'))
  assert.match(html, /조직별 계획 차이는 추가 조회가 필요합니다/)
  const stale = await renderReport({ ...result, state: 'STALE' }, true)
  assert.ok(!stale.includes('1,460.92115'))
})

/** 모델의 편집 안내는 부록에 원문으로 남기고 핵심 결론은 현재 전사 원금액으로 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 관찰·메모리 SSR만 사용.
 */
test('workspace leads with company amounts and preserves AI editorial summary only in its appendix', async function financialExecutive() {
  const brief = { ...reportBrief(), summary: '미디어사업부를 먼저 배치해 보고서를 정리했습니다. 추가 검토가 필요합니다.' }
  const result = { ...workspaceFinancialData([['company_pnl', { kpis: [{ key: 'OP', actual: '146092115000', vsPlanAmount: '-2069485000' }], rows: [] }]]), brief }
  const html = await renderReport(result, true)
  const conclusion = html.match(/<section class="executive-overview"[\s\S]*?<\/section>/)?.[0] || ''
  assert.match(conclusion, /영업이익 전망 1,460\.92억 원 · 계획 대비 -20\.69억 원/)
  assert.ok(!conclusion.includes('먼저 배치') && !conclusion.includes('추가 검토가 필요'))
  assert.ok(html.indexOf('AI 종합 설명') > html.indexOf('report-analysis-appendix'))
  assert.ok(html.includes(brief.summary))
  assert.equal((html.match(/미디어사업부를 먼저 배치/g) || []).length, 1)
  assert.ok(!/<details[^>]*report-analysis-appendix[^>]*\bopen(?:[\s=>])/.test(html))
  const existing = await renderReport(result)
  assert.ok(existing.includes(brief.summary) && !existing.includes('AI 종합 설명'))
})

/** 실제 0원 차이를 결측과 구별하고 양수 계획 차이의 부호도 원값대로 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 관찰·메모리 SSR만 사용.
 */
test('workspace executive distinguishes zero amounts from missing values and preserves positive signs', async function zeroExecutive() {
  for (const [actual, difference, expected] of [['146092115000', '0', '영업이익 전망 1,460.92억 원 · 계획 대비 0.00억 원'], ['0', '100000000', '영업이익 전망 0.00억 원 · 계획 대비 +1.00억 원']]) {
    const result = workspaceFinancialData([['company_pnl', { kpis: [{ key: 'OP', actual, vsPlanAmount: difference }], rows: [] }]])
    const html = await renderReport(result, true)
    const conclusion = html.match(/<section class="executive-overview"[\s\S]*?<\/section>/)?.[0] || ''
    assert.ok(conclusion.includes(expected))
  }
})

/** 전사 금액 누락·실패는 0원으로 보완하지 않고 논점 제목, 기존 요약 순서로 결론을 선택한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 관찰·메모리 SSR만 사용.
 */
test('workspace executive falls back to the first issue then legacy summary when company amounts are missing', async function missingExecutive() {
  const brief = reportBrief(), issue = { id: 'issue-one', title: '광고비의 연간 예산 조정 확인', facts: [brief.findings[0]], opinion: null, explanations: [], sourceObservationIds: ['obs-1'] }
  for (const [actual, vsPlanAmount] of [[null, '-100000000'], ['100000000', null], ['invalid', '0']]) {
    const result = { ...workspaceFinancialData([['company_pnl', { kpis: [{ key: 'OP', actual, vsPlanAmount }], rows: [] }]]), brief, issues: [issue] }
    const html = await renderReport(result, true)
    const conclusion = html.match(/<section class="executive-overview"[\s\S]*?<\/section>/)?.[0] || ''
    assert.ok(conclusion.includes(issue.title) && !conclusion.includes('영업이익 전망') && !conclusion.includes(brief.summary))
    const legacy = await renderReport({ ...result, issues: [] }, true)
    assert.match(legacy, /<h3[^>]*>계획 차이는 확인했지만 개선 가능성은 추가 자료가 필요합니다\.<\/h3>/)
  }
  const failed = reportData({ state: 'PARTIAL', brief, issues: [issue], finance: { company: { status: 'FAILED', metrics: [{ key: 'OP', actualWon: '100000000', planDifferenceWon: '0' }] } } })
  const failedHtml = await renderReport(failed, true)
  assert.match(failedHtml, /<h3[^>]*>광고비의 연간 예산 조정 확인<\/h3>/)
})

/** 항목 비교와 월간 회신을 서로 다른 기준으로 부록에 보존하고 안전하게 이스케이프한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('workspace preserves detailed item numbers and monthly replies in the appendix with their distinct basis', async function detailInBody() {
  const result = workspaceFinancialData([
    ['report_item_breakdown', { period: 'YEAR', unit: 'KRW', year: 2026, baseMonth: 10, comparison: 'SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK', availableCount: 1, hasMore: false, items: [{ refId: 'pnl-1-8', kind: 'PNL', organizationId: '1', label: '합성 조직 · 광고', facts: { reportItemId: '8', kind: 'COST', forecastWon: '1000000000', planWon: '900000000', varianceWon: '100000000', profitImpactWon: '-100000000', sourceSubmissionIds: ['53'], comparison: 'SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK' } }] }],
    ['approved_explanations', { items: [{ refId: 'explanation-88', kind: 'APPROVED_EXPLANATION', organizationId: '1', label: '합성 조직 · 광고', text: '<script>집행 시점 조정</script>', facts: { explanationId: '88', reportItemId: '8', submissionId: '53', year: 2026, month: 10, scenario: 'ACTUAL', active: false } }] }],
  ])
  const html = await renderReport(result, true)
  assert.match(html, /차이를 만든 매출·비용 항목/); assert.match(html, /이익 영향/)
  assert.match(html, /확정 연간 계획과 비교 기준이 다릅니다/)
  assert.match(html, /연간 차이 전체의 원인이나 검증된 개선 효과로 해석하지 않습니다/)
  assert.match(html, /현재 검토 대상에서 제외된 이력/)
  assert.ok(html.indexOf('집행 시점 조정') > html.indexOf('report-analysis-appendix'))
  assert.ok(!html.includes('<script>집행'))
})

/** 핵심 논점이 사실·조직 소명·실제 기록·AI 초안을 순서대로 보여주며 전체 표는 부록에 둔다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 DTO의 메모리 SSR만 사용.
 */
test('workspace presents linked issues before appendices and distinguishes planner records from AI drafts', async function editorialIssues() {
  const brief = reportBrief()
  const issue = { id: 'issue-one', title: '납품 일정과 손익 반영 시점 확인', facts: [brief.findings[0]], opinion: brief.findings[1],
    explanations: [{ id: 'ex-1', label: '합성 조직 · 납품', organizationId: 'org-1', year: 2026, month: 10,
      comparisonLabel: '실적 · 계획 대비', answer: '<script>조직 회신</script>납품 일정 변경', reviewNote: '<img src=x>회계 인식 시점 재확인',
      reviewerName: '합성 검토자', reviewerRole: 'PLANNER', sourceObservationId: 'obs-2', active: false }], sourceObservationIds: ['obs-1', 'obs-2'] }
  const html = await renderReport(reportData({ state: 'PARTIAL', brief, issues: [issue] }), true)
  assert.ok(html.indexOf('핵심 논점과 기획 검토') < html.indexOf('report-analysis-appendix'))
  const body = html.slice(html.indexOf('class="report-issues"'), html.indexOf('report-analysis-appendix'))
  assert.ok(body.indexOf('해당 사업부는 계획에 미달합니다') < body.indexOf('조직 소명'))
  assert.ok(body.indexOf('조직 소명') < body.indexOf('기획팀 기록 의견'))
  assert.ok(body.indexOf('기획팀 기록 의견') < body.indexOf('AI 초안'))
  assert.match(body, /기록 작성자 · 합성 검토자/)
  assert.match(body, /2026년 10월 · 실적 · 계획 대비/)
  assert.match(body, /현재 검토 대상에서 제외된 이력/)
  assert.match(body, /검토 조건/)
  assert.ok(!html.includes('<script>조직') && !html.includes('<img src=x>'))
  assert.ok(html.indexOf('조직이 확인한 납품 일정은 언제인가요') > html.indexOf('검토 진행과 남은 확인'))
  assert.ok(!html.includes('executive-next__question'))
  assert.ok(!html.includes('논점별 편집 미완료'))
})

/** 핵심 논점의 연간계획 출처를 당시 연도·확정 차수로 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('workspace issue labels annual confirmed planning evidence without monthly revision wording', async function annualPlanIssue() {
  const brief = reportBrief(), issue = { id: 'annual', title: '계약 물량과 계획 가정 확인', facts: [brief.findings[0]], opinion: null,
    explanations: [{ id: 'ex-plan', label: '합성 조직 · 계약 매출', year: 2024, month: 12, sourceMasterType: 'ANNUAL_PLAN',
      comparisonLabel: '연간 계획에 대한 회신 · 실적 소명과 구분', provenanceLabel: '2024년 연간계획 확정본 · 확정 2차 · 원천 ID 11',
      answer: '계약 예정 물량을 반영했습니다.', reviewNote: null, sourceObservationId: 'annual-source' }], sourceObservationIds: ['annual-source'] }
  const html = await renderReport(reportData({ state: 'PARTIAL', brief, issues: [issue] }), true)
  const body = html.slice(html.indexOf('class="report-issues"'), html.indexOf('report-analysis-appendix'))
  assert.match(body, /2024년 연간계획 확정본 · 확정 2차 · 원천 ID 11/)
  assert.match(body, /연간 계획에 대한 회신 · 실적 소명과 구분/)
  assert.ok(!body.includes('이전 수정본의 소명 이력') && !body.includes('해당 기간의 최신 확정 제출본'))
})

/** 연간계획 회신만 인용한 논점에 현재 전사 전망을 제목으로 덮어쓰지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 인용·메모리 SSR만 사용.
 */
test('workspace explanation-only focus preserves annual planning issue headline and keeps current finance in its separate card', async function explanationHeadline() {
  const result = workspaceFinancialData([['company_pnl', { kpis: [{ key: 'OP', actual: '111600000000', vsPlanAmount: '-2400000000' }], rows: [] }]])
  const source = { id: 'annual', tool: 'historical_explanations', status: 'SUCCESS', data: { sourceType: 'ANNUAL_PLAN' } }
  const fact = { id: 'annual-fact', kind: 'FACT', text: '당시 계약 물량을 연간 계획에 반영했습니다.',
    citations: [{ observationId: source.id, path: '/data/items/0/answer', observation: source, displayQuote: '계약 예정 물량으로 계획 산정' }] }
  result.brief = { ...reportBrief(), summary: '당시 계획 가정의 근거를 확인했습니다.', findings: [fact] }
  result.issues = [{ id: 'annual-issue', title: '2025년 계약 물량에 따른 연간 계획 가정 검토', facts: [fact], opinion: null, explanations: [], sourceObservationIds: [source.id] }]
  for (const tool of ['historical_explanations', 'approved_explanations', 'explanation_overview', 'explanation_detail', 'explanation_trends']) {
    source.tool = tool
    const html = await renderReport(result, true)
    const headline = html.match(/<div class="executive-conclusion"[\s\S]*?<h3[^>]*>(.*?)<\/h3>/)?.[1] || ''
    assert.equal(headline, result.issues[0].title)
    assert.ok(!headline.includes('1,116'))
    assert.match(html, /2026 FIXED BASIS/); assert.match(html, /원금액 111,600,000,000원/)
  }
  const fallback = await renderReport({ ...result, issues: [] }, true)
  assert.match(fallback, /<h3[^>]*>당시 계획 가정의 근거를 확인했습니다\.<\/h3>/)
  fact.citations.push({ observationId: 'obs-0', path: '/data/kpis/0/actual', observation: { tool: 'company_pnl', status: 'SUCCESS' }, displayQuote: '1,116억 원' })
  const financial = await renderReport(result, true)
  assert.match(financial, /<h3[^>]*>영업이익 전망 1,116\.00억 원 · 계획 대비 -24\.00억 원<\/h3>/)
})

/** 기록·소명·초안의 결측을 과장하지 않고 이전 기준의 논점도 숨긴다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 합성 DTO의 메모리 SSR만 사용.
 */
test('workspace missing issue evidence stays explicit and stale issues never appear', async function missingIssueEvidence() {
  const brief = reportBrief(), issue = { id: 'issue-one', title: '아직 확인할 논점', facts: [brief.findings[0]], opinion: null, explanations: [], sourceObservationIds: ['obs-1'] }
  const result = reportData({ state: 'PARTIAL', brief, issues: [issue] })
  const html = await renderReport(result, true)
  assert.match(html, /이 논점에 연결해 확인한 소명이 없습니다. 전체 소명이 없다는 뜻은 아닙니다/)
  assert.match(html, /기획 검토 초안을 아직 작성하지 못했습니다/)
  const noRecord = await renderReport({ ...result, issues: [{ ...issue, explanations: [{ id: 'ex-1', label: '조직 회신', year: 2026, month: 10, comparisonLabel: '실적', answer: '회신 원문', reviewNote: null, reviewerRole: null, sourceObservationId: 'obs-1' }] }] }, true)
  assert.match(noRecord, /이 회신에 연결된 검토 의견은 확인되지 않았습니다/)
  assert.ok(!noRecord.includes('기획팀 기록 의견'))
  const legacy = await renderReport({ ...result, issues: [] }, true)
  assert.match(legacy, /논점별 편집 미완료/)
  assert.ok(legacy.includes(brief.findings[0].text))
  for (const state of ['STALE', 'LOADING']) {
    const hidden = await renderReport({ ...result, state }, true)
    assert.ok(!hidden.includes('아직 확인할 논점') && !hidden.includes('기획 검토 초안'))
  }
})

/** 이전 항목이 재조회되지 않았거나 현재 조회가 실패했을 때 빈 데이터로 위장하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('workspace keeps explicit unqueried failed and not rechecked section explanations', async function missingSectionStates() {
  const result = reportData({ state: 'PARTIAL', sections: [{ tool: 'company_pnl', status: 'FAILED', message: '전사 손익 조회 실패: 연결 확인 필요' },
    { tool: 'organization_pnl', status: 'UNQUERIED', message: '조직 손익은 이번 실행에서 조회하지 않았습니다.' },
    { tool: 'report_item_breakdown', label: '항목 비교', status: 'NOT_RECHECKED', message: '이전 항목 비교를 이번 실행에서 다시 확인하지 못했습니다.' }] })
  const html = await renderReport(result, true)
  assert.match(html, /전사 손익 조회 실패: 연결 확인 필요/)
  assert.match(html, /조직 손익은 이번 실행에서 조회하지 않았습니다/)
  assert.match(html, /이전 항목 비교를 이번 실행에서 다시 확인하지 못했습니다/)
  assert.ok(!html.includes('전망 0') && !html.includes('완료되었습니다'))
})

/** 기준월 도구의 금액을 전사 연간 전망과 구분된 표에 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('workspace renders the selected month without promoting its amounts to annual KPI cards', async function monthlyBody() {
  const result = workspaceFinancialData([['monthly_pnl', { period: 'MONTH', unit: 'KRW', year: 2026, month: 10, companyScope: 'ALL_MASTER_ORGANIZATIONS', selectedOrganizationId: '1', company: { kpis: [{ key: 'OP', actual: '12300000000', vsPlanAmount: '-100000000' }], rows: [] }, organizations: { summary: { scopeOrganizationCount: 1, rankedByOpPlanDifference: [{ organization: { id: '1', name: '선택 조직' }, actualWon: '100000000', planDifferenceWon: '-1000000' }] } } }]])
  const html = await renderReport(result, true)
  assert.match(html, /2026년 10월 실적/)
  assert.match(html, /전체 마스터 조직 합계/)
  assert.match(html, /선택 조직/)
  assert.ok(html.indexOf('123') > html.indexOf('2026년 10월 실적'))
  assert.equal(result.finance.company.metrics.length, 0)
})
