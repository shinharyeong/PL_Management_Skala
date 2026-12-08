<script setup>
import vTableViewport from './table-viewport.js'
import {confirmBusinessAction} from './business-confirm.js'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useAppStore } from './live-store.js'
import { useHelperScreenContext } from './helper-context.js'
import { saveFile } from './live-api.js'
import { seoulPeriod } from './domain.js'
import { applyReportProposals, reportDefinition, reportRequest } from './report-api.js'
import { reportPngOf } from './report-export.js'
import StructureReview from '../components/StructureReview.vue'
import ReportStart from '../components/ReportStart.vue'
import PnlReference from './PnlReference.vue'
import ReportDataSelect from '../components/ReportDataSelect.vue'
import ReportClassify from '../components/ReportClassify.vue'
import ReportStudio from '../components/ReportStudio.vue'
import { numberBlocks, pageSizes } from '../lib/structure-review.js'
import { STEP_LABELS, blockYearMonth, isTextual } from '../lib/report-studio.js'
import '../styles/report-studio.css'
import '../styles/report-setup.css'

const store = useAppStore()
const steps = STEP_LABELS
const step = ref(0), busy = ref(false), error = ref(''), notice = ref('')
const definition = ref(null), draftName = ref('새 경영 보고서'), templates = ref([]), cursor = ref(null), metrics = ref([]), orgs = ref([])
const saved = ref(null), savedContent = ref(''), job = ref(null), pageImages = ref([])
const periods = ref(null), base = ref(seoulPeriod())
const validBase=computed(()=>periods.value?.months?.some(p=>p.month===base.value.month&&['CONFIRMED','PROVISIONAL'].includes(p.state)))
const categories = ref([]), explanations = ref(null), editPreview = ref([])
const excludedExplanations = ref(new Set())   // 이 초안에서만 제외(생성에서 뺀다); 전사 공통 소명 상태는 바꾸지 않는다
function toggleExplanationInclude(id) {
  const next = new Set(excludedExplanations.value)
  if (next.has(id)) next.delete(id); else next.add(id)
  excludedExplanations.value = next
}
/** 3단계에서 고른 금액 단위 중 가장 많이 쓴 단위(없으면 억원). 4단계 소명 금액을 이 단위로 보여 준다. */
const reportUnit = computed(() => {
  const count = {}
  for (const block of definition.value?.blocks || []) if (!isTextual(block)) count[block.unit || '억원'] = (count[block.unit || '억원'] || 0) + 1
  return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || '억원'
})
const COMPARISONS = ['ACTUAL_VS_PLAN', 'ESTIMATE_VS_PLAN']   // 실적 비교(기준 월 항목)와 추정 비교(기준 월+1 항목)를 모두 불러와 한 목록으로 쓴다. 화면에서 고르지 않는다.
const results = ref(null)
const instruction = ref(''), editResult = ref(null), editSource = ref(''), undo = ref(null)
const addedKind = ref('metric_table'), addedMetric = ref('영업이익')
const pdfInput = ref(null), uploading = ref(false), controller = new AbortController()
const pageSizeMap = computed(() => pageSizes(definition.value))
const dirty = computed(() => definition.value && JSON.stringify(definition.value) !== savedContent.value)
const assignable = computed(() => categories.value.filter(item => item.assignable))


/** 연결이 끝난 화면의 응답을 차단하는 인증 요청을 보낸다.
 * Args: path 공개 API 경로, options 전송 옵션.
 * Returns: API 응답 Promise. Raises: HTTP·중단 오류.
 * Side Effects: 인증된 HTTP 요청.
 */
async function api(path, options = {}) { return store.api(path, { ...options, signal: controller.signal }) }

/** 화면 작업을 직렬 실행하고 오류를 표시한다.
 * Args: work 실행할 비동기 작업.
 * Returns: 완료 여부. Raises: 없음; 오류를 화면에 표시한다.
 * Side Effects: 화면 상태와 work가 정의한 서버 작업.
 */
async function run(work) {
  if (busy.value) return false
  busy.value = true; error.value = ''; notice.value = ''
  try { await work(); return !controller.signal.aborted }
  catch (cause) { if (!controller.signal.aborted && cause.name !== 'AbortError') error.value = cause.message; return false }
  finally { busy.value = false }
}

/** 서버의 자료 틀 목록을 다음 페이지까지 추가한다.
 * Args: reset 첫 페이지부터 다시 조회할지 여부.
 * Returns: Promise<void>. Raises: HTTP 오류.
 * Side Effects: 자료 틀 목록과 다음 페이지 위치 변경.
 */
const templateView = ref('active')                   // 'active' 사용 중 · 'archived' 보관함 — 같은 카드 안에서 거르는 보기
async function loadTemplates(reset = false) {
  const response = await reportRequest(api, 'templates', { cursor: reset ? null : cursor.value, state: templateView.value })
  templates.value = [...(reset ? [] : templates.value), ...(response.items || [])]
  cursor.value = response.nextCursor
}

/** 틀 목록 보기를 바꾼다(사용 중 ↔ 보관함). 새 탭으로 가지 않고 같은 카드에서 목록만 다시 읽는다. */
async function showTemplates(view) { templateView.value = view === 'archived' ? 'archived' : 'active'; await loadTemplates(true) }
/** 틀을 보관함으로 옮기거나 되돌린다. 내용은 지우지 않으므로 확인 창 없이 바로 하고, 목록에서 빠지면 알려 준다. */
async function moveTemplate(id, to) {
  await reportRequest(api, to === 'archive' ? 'templateArchive' : 'templateRestore', { id })
  await loadTemplates(true)
  notice.value = to === 'archive' ? '보관함으로 옮겼어요. 보관함에서 복원하거나 삭제할 수 있어요.' : '사용 중 목록으로 되돌렸어요.'
}
/** 보관함의 틀을 완전히 지운다. 되돌릴 수 없으므로 먼저 확인한다. */
async function deleteTemplate(id) {
  const item = templates.value.find(t => t.id === id)
  try { await confirmBusinessAction({ title: '이 틀을 완전히 삭제할까요?', confirmLabel: '삭제', message: '삭제한 틀은 목록과 불러오기에서 사라지고 되돌릴 수 없어요.', impact: '이미 만든 보고서 파일에는 영향이 없어요.', details: [{ label: '틀', value: item?.name || '' }] }) } catch { return }
  await reportRequest(api, 'templateDelete', { id })
  await loadTemplates(true)
  notice.value = '삭제했어요.'
}

/** 화면 초기 목록과 기본 기준 월을 서버에서 읽는다.
 * Args: 없음. Returns: Promise<void>. Raises: HTTP 오류.
 * Side Effects: 서버 조회와 화면 목록 변경.
 */
async function initialize() {
  await loadTemplates(true)
  periods.value = await reportRequest(api, 'periods')
  if (periods.value.default) base.value = { ...periods.value.default }
  if (periods.value.year !== base.value.year) periods.value = await reportRequest(api, 'periods', base.value)
  metrics.value = []
  let metricCursor
  do {
    const response = await reportRequest(api, 'metrics', { cursor: metricCursor })
    metrics.value.push(...(response.items || [])); metricCursor = response.nextCursor
  } while (metricCursor)
  categories.value = (await reportRequest(api, 'categories')).items || []
  orgs.value = await loadReportOrgs()
}
/** 조직 선택 목록. 조회 DB 의 정규 조직(같은 이름의 값 없는 보조 코드를 뺀 목록)을 서버에서 받고, 받지 못하면 앱 조직을 이름 기준으로 한 번씩만 보인다.
 * 보조 코드(예: 같은 이름이 두 번 보이던 미디어사업부·네트워크인프라부문)를 고르면 값이 없어 조직이 조용히 빠지던 문제를 막는다.
 * Args: 없음. Returns: [{code, name}]. Raises: HTTP 오류는 앱 조직 목록으로 대신한다. Side Effects: 읽기 조회만. */
async function loadReportOrgs() {
  try {
    const reply = await reportRequest(api, 'data', { base: { ...base.value }, blocks: [] })
    if (Array.isArray(reply.organizations) && reply.organizations.length) return reply.organizations.map(o => ({ code: o.code, name: o.name }))
  } catch { /* 앱 조직 목록으로 대신한다 */ }
  const seen = new Set()
  return ((await reportRequest(api, 'organizations')).items || []).map(o => ({ code: o.code, name: o.name })).filter(o => !seen.has(o.name) && seen.add(o.name))
}
onMounted(() => run(initialize))

/** 다운로드한 페이지 이미지의 브라우저 메모리를 해제한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: object URL 해제와 이미지 목록 초기화.
 */
function clearImages() { for (const page of pageImages.value) URL.revokeObjectURL(page.url); pageImages.value = [] }
onBeforeUnmount(() => { controller.abort(); clearImages(); document.body.classList.remove('report-printing') })

/** 새 자료 틀 작업을 시작하며 이전 분석 결과를 분리한다.
 * Args: value 사용할 정의, record 저장된 틀이면 서버 메타데이터.
 * Returns: 없음. Raises: Error 잘못된 자료 틀.
 * Side Effects: 편집·조회·저장 상태 초기화.
 */
function openDefinition(value, record = null) {
  definition.value = numberBlocks(reportDefinition(value)); saved.value = record
  savedContent.value = record ? JSON.stringify(definition.value) : ''
  results.value = null; editResult.value = null; undo.value = null
  step.value = record ? 2 : 1
}

/** 기존 자료 틀의 최신 버전을 불러온다.
 * Args: id 자료 틀 ID. Returns: Promise<void>. Raises: HTTP·정의 오류.
 * Side Effects: 서버 조회와 현재 작업 교체.
 */
async function loadTemplate(id) {
  const record = await reportRequest(api, 'template', { id })
  clearImages(); job.value = null; openDefinition(record.definition, record)
}

/** PDF 작업의 최신 상태와 성공한 분석 결과를 읽는다.
 * Args: 없음. Returns: Promise<void>. Raises: HTTP·분석 오류.
 * Side Effects: 서버 조회, 분석 정의와 마스킹 이미지 메모리 표시.
 */
async function refreshJob() {
  if (!job.value?.id) return
  job.value = await reportRequest(api, 'job', { id: job.value.id })
  if (job.value.status === 'FAILED') throw new Error(job.value.errorMessage || 'PDF 분석에 실패했습니다. 다시 시도하거나 직접 만들어 주세요.')
  if (job.value.status !== 'SUCCEEDED') return
  openDefinition(job.value.definition)
  clearImages()
  for (const page of job.value.pages || []) {
    const blob = await reportRequest(api, 'page', { id: job.value.id, no: page.no })
    if (!controller.signal.aborted) pageImages.value.push({ no: page.no, url: URL.createObjectURL(blob) })
  }
}

/** 선택한 PDF를 업로드하고 비동기 분석 상태를 조회한다.
 * Args: event PrimeVue FileUpload select 이벤트. Returns: Promise<void>. Raises: run에서 처리.
 * Side Effects: 서버 PDF 작업 생성과 화면 상태 변경.
 */
async function uploadPdf(event) {
  const file = event.files?.[0]
  if (!file) return
  pdfInput.value?.clear()
  uploading.value = true
  try { await run(async () => { clearImages(); job.value = await reportRequest(api, 'pdf', { file }); await refreshJob() }) }
  finally { uploading.value = false }
  pollJob()
}

/** 분석이 끝날 때까지 3초마다 상태를 확인한다(최대 5분: 추론 모델은 쪽마다 수십 초 걸릴 수 있다). 화면을 떠나거나 단계가 바뀌면 멈춘다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음(오류는 화면에 표시).
 * Side Effects: 서버 조회, 완료 시 분석 정의 표시.
 */
async function pollJob() {
  for (let i = 0; i < 100 && job.value?.status === 'RUNNING' && step.value === 0 && !controller.signal.aborted; i++) {
    await new Promise(resolve => setTimeout(resolve, 3000))
    if (job.value?.status !== 'RUNNING' || step.value !== 0 || controller.signal.aborted) break
    try { job.value = await reportRequest(api, 'job', { id: job.value.id }) } catch { continue }   // 진행 중에는 조용히 조회(화면을 잠그지 않는다)
    if (job.value?.status !== 'RUNNING') await run(refreshJob)
  }
  if (job.value?.status === 'RUNNING' && step.value === 0 && !controller.signal.aborted) notice.value = 'PDF 분석이 평소보다 오래 걸리고 있습니다. 잠시 뒤 “상태 새로고침”을 눌러 확인해 주세요.'
}

/** 편집한 정의의 이전 데이터·AI 제안을 무효화한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 화면의 계산 결과·제안 초기화.
 */
function invalidate() { results.value = null; editResult.value = null; editPreview.value = [] }

/** 확인이 필요한 추출 블록을 사용자가 확인했음을 반영한다.
 * Args: block 확인할 블록. Returns: 없음. Raises: 없음.
 * Side Effects: 확인 목록과 오래된 결과를 초기화한다.
 */
function acknowledgeBlock(block) { block.needs_review = []; invalidate() }

/** 기준 월 변경에 맞춰 이전 조회 결과를 비운다.
 * Args: month 선택한 월 숫자. Returns: 없음. Raises: 없음.
 * Side Effects: 기준 월과 데이터·소명·질문 결과를 변경한다.
 */
function changeMonth(month) { base.value.month = month; invalidate(); explanations.value = null; excludedExplanations.value = new Set() }

/** 선택한 기간 관계를 서버의 기준 월 규칙으로 변환한다.
 * Args: block 편집할 블록, rule base 또는 base_offset. Returns: 없음. Raises: 없음.
 * Side Effects: 블록 기간과 오래된 결과를 변경한다.
 */
/** 이 블록만 고정 연·월을 쓰게 한다(다른 블록·기준 월과 따로). Args: block 블록, year·month 고른 연월. Side Effects: 블록 기간 변경, 오래된 결과 무효화. */
function changeFixed(block, year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) { error.value = '연·월을 다시 골라 주세요.'; return }
  block.period = { rule: 'fixed', year, month }
  invalidate()
}
function changePeriod(block, rule) { block.period = rule === 'base' ? { rule: 'base' } : { rule: 'base_offset', offset: -1 }; invalidate() }

/** 월 이동 값을 반영하고 0은 기준 월로 정규화한다.
 * Args: block 편집할 블록, offset 이동할 개월 수. Returns: 없음. Raises: 없음.
 * Side Effects: 유효한 정수이면 블록 기간·오래된 결과를 변경하고, 아니면 오류만 표시한다.
 */
function changeOffset(block, offset) {
  const months = offset ?? 0
  if (!Number.isInteger(months) || months < -24 || months > 24) { error.value = '월 이동 값은 -24부터 24까지의 정수로 입력해 주세요.'; return }
  block.period = months ? { rule: 'base_offset', offset: months } : { rule: 'base' }
  invalidate()
}

/** 블록의 조직 범위를 바꾼다. 비우면(전체 선택 해제) 적재된 조직 전체를 그대로 쓴다.
 * 서버 계약의 필드 이름이 종류마다 다르다(표: scope_orgs 배열, 차트: scope 배열, 숫자 카드: scope_org 단일 코드) — 화면은 몰라도 되게 여기서 맞춘다.
 * Args: block 블록, codes 포함할 조직 코드 목록. Returns: 없음. Raises: 없음. Side Effects: 블록 정의 변경. */
function changeScope(block, codes) {
  if (block.kind === 'numbercard') block.scope_org = codes[0] || undefined
  else if (block.kind === 'chart') block.scope = codes.length ? codes : undefined
  else block.scope_orgs = codes.length ? codes : undefined
  invalidate()
}

/** 두 자료(A·B) 비교 차트의 각 자료 연·월·실적/계획/추정을 바꾼다(원본 글자 추측 대신 사용자가 직접 고른 조건).
 * Args: block 차트 블록, next {a,b} 전체. Returns: 없음. Raises: 없음. Side Effects: 블록 정의 변경. */
function changeCompare(block, next) {
  block.compare = next
  invalidate()
}


/** 사용자가 고른 종류의 빈 보고 블록을 추가한다.
 * Args: 없음. Returns: Promise<void>. Raises: Error 잘못된 정의, HTTP 오류.
 * Side Effects: 현재 정의 변경. 이미 채운 결과가 있으면(5단계) 새 블록 값만 조회해 이어 붙이고, 그 전이면(1단계) 그대로 둔다.
 */
async function addBlock() {
  const before = new Set(definition.value.blocks.map(block => block.id))
  if (addedKind.value === 'paragraph') {
    let index = definition.value.blocks.length + 1
    while (definition.value.blocks.some(block => block.id === `text-${index}`)) index++
    definition.value.blocks.push({ id: `text-${index}`, kind: 'paragraph', text: '' })
  } else {
    const spec = addedKind.value === 'numbercard' ? { type: 'numbercard', cards: [{ label: addedMetric.value, unit: '억원', delta_label: '계획比' }] }
      : addedKind.value === 'chart' ? { type: 'chart', metric: addedMetric.value, chart_type: 'bar', limit: 10 }
        : { type: 'metric_table', metrics: [addedMetric.value], compare: ['계획'] }
    definition.value = applyReportProposals(definition.value, [{ op: 'add_block', patch: { spec } }])
  }
  numberBlocks(definition.value)
  const added = definition.value.blocks.filter(block => !before.has(block.id))
  if (results.value && added.length) {
    const data = await reportRequest(api, 'data', { base: { ...base.value }, blocks: added })
    results.value = { ...results.value, blocks: [...results.value.blocks, ...(data.blocks || [])] }
  } else {
    invalidate()
  }
}

/** 한 블록을 이동하거나 삭제한다.
 * Args: id 블록 ID, direction up/down/remove.
 * Returns: 없음. Raises: Error 잘못된 편집 대상.
 * Side Effects: 화면 정의 변경. 이동은 기존 결과를 그대로 두고, 삭제는 그 블록의 결과만 지운다(전체를 비우지 않는다).
 */
function changeBlock(id, direction) {
  definition.value = applyReportProposals(definition.value, [{ op: direction === 'remove' ? 'remove_block' : 'move_block', target: id, patch: { direction } }])
  if (direction === 'remove' && results.value) results.value = { ...results.value, blocks: results.value.blocks.filter(block => block.id !== id) }
}

/** 기준 연도의 조회 가능 월과 소명 상태를 갱신한다.
 * Args: 없음. Returns: Promise<void>. Raises: HTTP 오류.
 * Side Effects: 서버 조회와 오래된 결과 초기화.
 */
async function changeYear() { periods.value = await reportRequest(api, 'periods', base.value);const available=periods.value.months?.filter(p=>['CONFIRMED','PROVISIONAL'].includes(p.state))||[];if(!available.some(p=>p.month===base.value.month))base.value.month=available.at(-1)?.month||null; invalidate(); explanations.value = null; excludedExplanations.value = new Set() }

/** InputNumber가 확정한 연도로 조회 가능 월을 갱신한다.
 * Args: year 확정한 연도 숫자. Returns: Promise<boolean>. Raises: 없음(화면 오류로 표시).
 * Side Effects: 2000~9999 정수 연도만 변경·조회하며, 아니면 오류만 표시한다. blur 이후 모델 갱신을 사용한다.
 */
function changeYearValue(year) {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) { error.value = '연도는 2000부터 9999까지의 정수로 입력해 주세요.'; return Promise.resolve(false) }
  base.value.year = year
  return run(changeYear)
}


/** 선택한 기준 월의 승인 소명을 실적·추정 비교 모두 읽어 한 목록으로 합친다.
 * 소명마다 어느 비교에서 왔는지(comparison)를 달아 두어 분류를 저장할 때 그 비교로 보낸다. 합계는 두 비교의 합이다.
 * Args: 없음. Returns: Promise<void>. Raises: 두 비교 모두 실패하면 HTTP 오류.
 * Side Effects: 서버 조회와 소명 목록 갱신.
 */
async function loadExplanations() {
  const settled = await Promise.allSettled(COMPARISONS.map(comparison => reportRequest(api, 'explanations', { ...base.value, comparison })))
  const got = settled.map((result, i) => ({ comparison: COMPARISONS[i], result })).filter(entry => entry.result.status === 'fulfilled')
  explanations.value=null
  if(got.length!==COMPARISONS.length)throw new Error('일부 소명을 불러오지 못했습니다. 새로고침으로 실적·추정 소명을 모두 불러온 뒤 진행해 주세요.')
  const total = key => got.reduce((sum, entry) => sum + (Number(entry.result.value[key]) || 0), 0)
  const seen = new Set()
  const overrides = definition.value?.explanationClassification || {}                 // 이 초안에서만 바꾼 분류(전사 공통 상태는 그대로 둔다)
  const items = got.flatMap(entry => (entry.result.value.items || []).map(item => ({ ...item, comparison: entry.comparison })))
    .filter(item => !seen.has(item.explanationId) && seen.add(item.explanationId))
    .map(item => Object.hasOwn(overrides, item.explanationId) ? { ...item, categoryId: overrides[item.explanationId] || null } : item)
  const reviewing = got.flatMap(entry => entry.result.value.reviewing || [])
  const classifiedTotal = items.reduce((sum, item) => sum + (item.categoryId ? Number(item.gapAmount) || 0 : 0), 0)
  explanations.value = { ...got[0].result.value, items, reviewing, gapTotal: total('gapTotal'), classifiedTotal,
    matchesGapTotal: classifiedTotal === total('gapTotal') && !reviewing.length }
}

/** 소명 분류를 이 초안에서만 바꾼다(전사 공통 소명 분류는 건드리지 않는다).
 * Args: item 소명 카드, categoryId 분류 ID 또는 빈 문자열.
 * Returns: void. Raises: 없음.
 * Side Effects: definition.explanationClassification(초안 안에 저장되어 틀과 함께 저장·재사용됨)과 화면 목록 갱신.
 */
function classifyLocally(item, categoryId) {
  definition.value.explanationClassification = { ...(definition.value.explanationClassification || {}), [item.explanationId]: categoryId || null }
  loadExplanations()
}

/** 현재 블록을 기준 월의 실제 데이터로 채운다.
 * Args: 없음. Returns: Promise<void>. Raises: HTTP·정의 오류.
 * Side Effects: 서버 조회와 미리보기 교체.
 */
async function fill() {
  if(!validBase.value)throw new Error('데이터가 있는 기준 월을 선택해 주세요.')
  await loadExplanations()
  const catOf = new Map(categories.value.map((c, i) => [String(c.id), { name: c.name, rank: i }]))     // 4단계에서 정한 분류 이름·순서(목록이 분류별로 묶이게). 값·조직·원문은 서버가 DB 에서 다시 읽는다
  const confirmed = (explanations.value?.items || []).map(item => { const c = catOf.get(String(item.categoryId ?? '')); return { id: item.explanationId, included: !excludedExplanations.value.has(item.explanationId), ...(c ? { category: c.name, rank: c.rank } : {}) } })
  const value = reportDefinition(definition.value)
  for (const block of value.blocks) if (['table', 'spec_table', 'explist', 'list', 'title', 'paragraph', 'footnote'].includes(block.kind)) {
    const own = blockYearMonth(block, base.value)
    if (own.year === Number(base.value.year) && own.month === Number(base.value.month)) block.explanations = confirmed       // 다른 달을 읽는 블록에는 기준 월 소명 ID 를 보내지 않는다(서버가 그 달 조건으로 검사해 모두 탈락시키므로). 보내지 않으면 서버가 그 달의 수락 소명을 자동으로 쓴다
    else delete block.explanations
  }   // 표의 원인 칸뿐 아니라 소명 목록·문장도 같은 포함/제외를 쓰게(서버가 다시 검증)
  results.value = await reportRequest(api, 'data', { base: { ...base.value }, blocks: value.blocks })
  for (const block of definition.value.blocks) {
    const result = results.value.blocks?.find(item => item.id === block.id)
    if (block.kind === 'table' && !block.spec && result?.spec) block.spec = JSON.parse(JSON.stringify(result.spec))
  }
  step.value = 4
}


/** 5단계 블록 편집 저장: 글 블록은 틀(block.text)에 반영하되 숫자 자리는 그대로 두고, 그 블록만 다시 조회해 보이는 글을 갱신한다.
 * 서식·문구만 바꿀 때는 다른 블록의 조회 결과를 건드리지 않는다. 늦게 도착한 이전 응답이 새 편집을 덮어쓰지 않도록 요청 번호를 확인한다.
 * Args: event {id, field: 'text'|'title', text 저장할 틀, rendered 지금 보이는 글}. Returns: Promise<void>. Raises: HTTP 오류(편집은 유지되고 다시 시도할 수 있게 오류를 표시). Side Effects: 정의 변경과 한 블록 조회. */
let textSaveSeq = 0
async function saveBlockText({ id, field, text, rendered }) {
  const block = definition.value.blocks.find(item => item.id === id)
  if (!block) return
  block[field] = text
  if (!results.value || field !== 'text') return
  const seq = ++textSaveSeq
  results.value = { ...results.value, blocks: results.value.blocks.map(item => item.id === id ? { ...item, text: rendered } : item) }       // 바로 보이게
  const confirmed = (explanations.value?.items || []).map(item => ({ id: item.explanationId, included: !excludedExplanations.value.has(item.explanationId) }))
  const data = await reportRequest(api, 'data', { base: { ...base.value }, blocks: [{ ...JSON.parse(JSON.stringify(block)), explanations: confirmed }] })
  if (seq !== textSaveSeq || !results.value) return
  const fresh = data.blocks?.find(item => item.id === id)
  if (fresh) results.value = { ...results.value, blocks: results.value.blocks.map(item => item.id === id ? fresh : item) }
}

/** 저장된 지표를 자료 틀에 참조로 추가한다.
 * Args: id 서버 지표 ID. Returns: 없음. Raises: 없음.
 * Side Effects: 현재 정의 변경; SQL은 서버에서 해석한다.
 */
function addMetric(id) {
  const metric = metrics.value.find(item => item.id === id)
  if (!metric || !definition.value) return
  let index = definition.value.blocks.length + 1
  while (definition.value.blocks.some(block => block.id === `metric-${index}`)) index++
  definition.value.blocks.push({ id: `metric-${index}`, kind: 'table', title: metric.name, metricId: id })
  invalidate()
}

/** AI 편집안을 요청하되 현재 정의에는 적용하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: HTTP·정의 오류.
 * Side Effects: AI 호출과 제안 미리보기 표시.
 */
async function requestEdit() {
  editSource.value = JSON.stringify(definition.value)
  const value = reportDefinition(definition.value)
  value.baseRule = { mode: 'fixed', ...base.value }
  const reply = await reportRequest(api, 'edit', { definition: value, instruction: instruction.value.trim() })
  editPreview.value = []
  if (reply.status === 'EDIT' && reply.proposals?.some(p => p.op === 'add_block')) {   // 추가될 차트·표를 채팅 안에서 미리 보여 준다(값은 코드가 계산한 데이터)
    const ids = new Set(value.blocks.map(block => block.id))
    const added = applyReportProposals(value, reply.proposals).blocks.filter(block => !ids.has(block.id))
    if (added.length) {
      const data = await reportRequest(api, 'data', { base: { ...base.value }, blocks: added })
      editPreview.value = added.map(block => ({ block, result: data.blocks?.find(item => item.id === block.id) || null }))
    }
  }
  editResult.value = reply
}

/** 확인한 AI 편집안을 적용하고 데이터 미리보기를 다시 만든다.
 * Args: 없음. Returns: Promise<void>. Raises: Error 오래된 제안, HTTP 오류.
 * Side Effects: 정의 변경·되돌리기 상태 보관·데이터 조회.
 */
async function acceptEdit() {
  if (JSON.stringify(definition.value) !== editSource.value) throw new Error('자료 구성이 바뀌었습니다. 편집안을 다시 요청해 주세요.')
  const proposals=editResult.value?.proposals||[]
  if(!proposals.length)throw new Error('적용할 편집안이 없습니다.')
  await confirmBusinessAction({title:'AI 편집안을 적용할까요?',confirmLabel:'편집안 적용',message:'확인한 변경안을 현재 보고서에 적용합니다.',impact:'적용 후 되돌리기로 이전 구성으로 돌아갈 수 있습니다.',details:[{label:'보고서',value:definition.value.name},{label:'변경',value:proposals.map(p=>({add_block:'블록 추가',remove_block:'블록 삭제',move_block:'블록 이동',set_style:'서식 변경',update_block:'블록 수정'}[p.op]||'블록 변경')+' · '+(definition.value.blocks.find(b=>b.id===p.target)?.title||'선택한 블록')).join('\n')}]})
  if (JSON.stringify(definition.value) !== editSource.value) throw new Error('자료 구성이 바뀌었습니다. 편집안을 다시 요청해 주세요.')
  const next = numberBlocks(applyReportProposals(definition.value, proposals))
  undo.value = JSON.stringify(definition.value); definition.value = next; invalidate(); await fill()
}

/** 마지막 AI 편집을 되돌린다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 정의 복원과 결과 초기화.
 */
async function undoEdit() {
  if (!undo.value) return
  const hadResults = !!results.value
  definition.value = JSON.parse(undo.value); undo.value = null; invalidate()
  if (hadResults) await fill()                                                  // 되돌린 뒤에도 빈 화면으로 두지 않고 복원한 조건으로 바로 다시 채운다
}

/** 현재 구성을 새 틀 또는 기존 틀의 다음 버전으로 저장한다.
 * Args: 없음. Returns: Promise<void>. Raises: HTTP·버전 충돌 오류.
 * Side Effects: 서버에 불변 틀 버전 저장.
 */
async function saveTemplate() {
  await confirmBusinessAction({title:'자료 틀을 저장할까요?',confirmLabel:'새 버전 저장',message:'현재 구성을 새 버전으로 저장합니다. 이전 버전은 유지됩니다.',details:[{label:'자료 틀',value:definition.value?.name||draftName.value}]})
  if(controller.signal.aborted)return
  const record = await reportRequest(api, 'save', { definition: definition.value, id: saved.value?.id, expectedVersion: saved.value?.latestVersion, sourcePdfJobId: job.value?.status === 'SUCCEEDED' ? job.value.id : null })
  saved.value = record; definition.value = record.definition; savedContent.value = JSON.stringify(record.definition)
  await loadTemplates(true); notice.value = `자료 틀 ${record.version}버전을 저장했습니다.`; store.notify(notice.value)
}

/** 저장된 현재 버전과 기준 월을 XLSX로 내려받는다.
 * Args: 없음. Returns: Promise<void>. Raises: Error 미저장 변경, HTTP 오류.
 * Side Effects: 서버 조회와 사용자 브라우저 다운로드.
 */
async function exportExcel() {
  if (!saved.value || dirty.value) throw new Error('현재 구성을 먼저 저장한 뒤 내보내 주세요.')
  const file = await reportRequest(api, 'export', { id: saved.value.id, version: saved.value.version, base: { ...base.value } })
  saveFile(file, `보고서_${base.value.year}-${String(base.value.month).padStart(2, '0')}.xlsx`)
}

/** 조회된 보고서 내용을 PNG로 내려받는다.
 * Args: 없음. Returns: Promise<void>. Raises: PNG 생성 오류.
 * Side Effects: 메모리 캔버스와 사용자 브라우저 다운로드.
 */
async function exportPng() {
  saveFile(await reportPngOf(definition.value, results.value, base.value), `보고서_${base.value.year}-${String(base.value.month).padStart(2, '0')}.png`)
}

/** 미리보기 영역만 브라우저 인쇄·PDF 저장 대화상자에 표시한다.
 * Args: 없음. Returns: 없음. Raises: 브라우저 인쇄 오류.
 * Side Effects: 인쇄 대화상자 표시와 인쇄 전용 스타일 활성화.
 */
function printReport() {
  const source=document.querySelector('.report-preview')
  if(!source)throw new Error('인쇄할 보고서를 먼저 생성해 주세요.')
  const output=source.cloneNode(true);output.classList.add('report-print-root')
  output.removeAttribute('id')
  const canvases=source.querySelectorAll('canvas')
  output.querySelectorAll('canvas').forEach((canvas,index)=>{const image=new Image();image.src=canvases[index].toDataURL();image.style.width='100%';canvas.replaceWith(image)})
  document.body.append(output);document.body.classList.add('report-printing')
  const cleanup=()=>{output.remove();document.body.classList.remove('report-printing')}
  window.addEventListener('afterprint',cleanup,{once:true})
  try { window.print() } catch (cause) { cleanup(); throw cause }
}


/** 지금 작업을 닫고 처음(시작) 화면으로 돌아간다. 저장하지 않은 변경이 있으면 먼저 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: 확인 창에서 취소하면 아무것도 바꾸지 않는다.
 * Side Effects: 현재 틀·결과·편집 상태 초기화(저장된 틀과 서버 데이터는 그대로).
 */
async function restart() {
  if (busy.value) return
  if (dirty.value) try { await confirmBusinessAction({ title: '처음으로 돌아갈까요?', confirmLabel: '처음으로', message: '저장하지 않은 변경은 사라집니다. 저장한 틀과 서버 데이터는 그대로예요.', impact: '시작 화면에서 PDF나 저장한 틀을 다시 고를 수 있습니다.', details: [{ label: '보고서', value: definition.value?.name || '' }] }) } catch { return }       // 확인 창에서 취소하면 그대로 둔다
  definition.value = null; saved.value = null; savedContent.value = ''; results.value = null; editResult.value = null; undo.value = null
  explanations.value = null; editPreview.value = []; error.value = ''; notice.value = ''; step.value = 0
}

/** 단계를 옮긴다. 소명 분류 단계에 처음 들어오면 승인 소명을 자동으로 불러온다.
 * Args: next 이동할 단계 번호. Returns: 없음. Raises: 없음(오류는 화면에 표시).
 * Side Effects: 단계 변경, 필요하면 서버 조회.
 */
function goto(next) {
  if (busy.value || (next > 0 && !definition.value)) return
  if(next>=3&&!validBase.value){error.value='데이터가 있는 기준 월을 선택해 주세요.';return}
  step.value = next
  if (next === 3 && !explanations.value) run(loadExplanations)   // 소명 분류 단계에 처음 들어오면 쌓인 승인 소명을 불러온다
  if (next === 4 && !results.value && validBase.value) run(fill)  // 위 단계 탭으로 바로 5단계에 와도(4단계 '보고서 생성'을 거치지 않아도) 빈 화면 대신 바로 채운다
}
/** 보고서에서 고른 기준 연월을 공유한다. 개별 블록의 조직 조건을 전사 범위로 추정하지 않는다.
 * Args: 없음. Returns: 현재 기준 연월·유효 여부·조회 상태.
 * Raises: 없음. Side Effects: 없음.
 */
function helperContext() {
  return {
    actorId: store.actor?.id, year: base.value.year, month: base.value.month, period: 'MONTH',
    loading: busy.value || !periods.value, dataStatus: validBase.value ? periods.value.months.find(item => item.month === base.value.month)?.state : 'NONE',
  }
}
useHelperScreenContext('reports', helperContext)
</script>


<template>
  <section class="rs rs-report-shell viewport-screen" v-table-viewport="48" tabindex="0" aria-label="보고서 자료 생성 에이전트 콘텐츠">
    <header class="rs-top">
      <div class="rs-heading"><h1>보고서 자료 생성 에이전트</h1><p>PDF나 저장한 틀로 시작해 확인한 데이터로 채웁니다.</p></div>
      <button v-if="step > 0" type="button" class="rs-home" :disabled="busy" title="지금 작업을 닫고 PDF·저장한 틀 고르는 첫 화면으로 돌아갑니다" @click="restart">↺ 처음으로</button>
      <nav class="rs-steps" aria-label="보고서 작성 단계">
        <button v-for="(label, i) in steps" :key="label" type="button" class="rs-step" :class="{ on: step === i, done: step > i }" :disabled="busy || (i > 0 && !definition)" :aria-current="step === i ? 'step' : undefined" @click="goto(i)">{{ i + 1 }}. {{ label }}</button>
      </nav>
    </header>
    <div v-if="error" class="rs-msg err" role="alert">{{ error }}</div>
    <div v-if="notice" class="rs-msg info" role="status">{{ notice }}</div>
    <div v-if="busy && !uploading" class="rs-msg info" role="status">처리 중입니다…</div>

    <fieldset :disabled="busy" :aria-busy="busy">
      <ReportStart v-if="step === 0" :templates="templates" :hasMore="!!cursor" :job="job" :busy="busy" :uploading="uploading"
        @pick="file => uploadPdf({ files: [file] })" @refresh="run(refreshJob)" @load="id => run(() => loadTemplate(id))" @more="run(() => loadTemplates())"
        :view="templateView" @view="view => run(() => showTemplates(view))" @archive="id => run(() => moveTemplate(id, 'archive'))" @restore="id => run(() => moveTemplate(id, 'restore'))" @remove="id => run(() => deleteTemplate(id))"><PnlReference /></ReportStart>

      <template v-else-if="definition">
        <template v-if="step === 1">
          <div class="rs-bar">
            <div class="rs-bar-acts"><button type="button" class="back-link" :disabled="busy" @click="goto(0)">다시 올리기</button>
              <input v-model="definition.name" class="rs-input" style="width:260px" maxlength="120" aria-label="자료 틀 이름" :disabled="busy || !!saved" @input="invalidate" /></div>
            <div class="rs-bar-acts"><button type="button" class="rs-btn" :disabled="busy" @click="goto(2)">구성 확정 → 데이터 선택</button></div>
          </div>
          <StructureReview :blocks="definition.blocks" :pages="pageImages" :sizes="pageSizeMap" :busy="busy" @edited="invalidate" @move="changeBlock($event.id, $event.dir)" @remove="changeBlock($event, 'remove')" @acknowledge="acknowledgeBlock" />
        </template>

        <template v-else-if="step === 2">
          <div class="rs-bar"><div class="rs-bar-acts"><button type="button" class="back-link" :disabled="busy" @click="goto(1)">구성 확인</button></div>
            <div class="rs-bar-acts"><button type="button" class="rs-btn" :disabled="busy || !validBase" @click="goto(3)">소명 분류</button></div></div>
          <ReportDataSelect :definition="definition" :base="base" :periods="periods" :metrics="metrics" :orgs="orgs" :busy="busy"
            @year="changeYearValue" @month="changeMonth" @period="changePeriod" @fixed="changeFixed" @offset="changeOffset" @scope="changeScope" @compare="changeCompare" @edited="invalidate" @addMetric="addMetric" />
        </template>

        <template v-else-if="step === 3">
          <div class="rs-bar"><div class="rs-bar-acts"><button type="button" class="back-link" :disabled="busy" @click="goto(2)">데이터 선택</button></div>
            <div class="rs-bar-acts"><button type="button" class="rs-btn" :disabled="busy || !validBase || !explanations" @click="run(fill)">보고서 생성</button></div></div>
          <ReportClassify :explanations="explanations" :categories="assignable" :unit="reportUnit" :busy="busy" :excluded="excludedExplanations"
            @classify="classifyLocally" @load="run(loadExplanations)" @toggleInclude="toggleExplanationInclude" />
        </template>

        <ReportStudio v-else :definition="definition" :results="results" :base="base" :busy="busy" :canUndo="!!undo" :editResult="editResult" :preview="editPreview" :saved="saved" :dirty="!!dirty"
          @back="goto(3)" @fill="run(fill)" @undo="run(undoEdit)" @png="run(exportPng)" @print="run(printReport)" @save="run(saveTemplate)" @xlsx="run(exportExcel)"
          @reorder="definition.blocks = $event" @textsave="run(() => saveBlockText($event))" @remove="changeBlock($event, 'remove')" @add="addedKind = $event.kind; addedMetric = $event.metric; run(addBlock)"
          @edit="instruction = $event; run(requestEdit)" @accept="run(acceptEdit)" @dismiss="editResult = null" />
      </template>
    </fieldset>
    <p v-if="step === 4" class="rs-foot">{{ saved ? `저장 버전 ${saved.version}${dirty ? ' · 저장하지 않은 변경 있음' : ''}` : 'XLSX 내보내기 전에 자료 틀을 저장해 주세요.' }}</p>
  </section>
</template>

<style scoped>
@media print {
 :global(body.report-printing > :not(.report-print-root)){display:none!important}
 :global(body.report-printing){height:auto!important;overflow:visible!important}
 :global(.report-print-root){display:block!important;position:static!important;max-height:none!important;height:auto!important;width:100%!important;overflow:visible!important;margin:0!important;padding:0!important;border:0!important}
 :global(.report-print-root *){max-height:none!important;overflow:visible!important;visibility:visible!important}
 :global(.report-print-root .rs-block){break-inside:avoid}
 :global(.report-print-root button),:global(.report-print-root .rs-resize){display:none!important}
}
</style>
