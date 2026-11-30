<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import PButton from 'primevue/button'
import PTextarea from 'primevue/textarea'
import PSelect from 'primevue/select'
import PMessage from 'primevue/message'
import PTag from 'primevue/tag'
import PDialog from 'primevue/dialog'
import ReportDataTable from '../components/ReportDataTable.vue'
import DecisionPreviewReport from './DecisionPreviewReport.vue'
import DecisionWorkspaceInsights from './DecisionWorkspaceInsights.vue'
import { usePrototypeStore } from './live-store.js'
import { observationExplanations, observationTables } from './decision-conversation-api.js'
import { saveReportBlob } from './decision-report-tools.js'
import { workDateText } from './decision-workflow-api.js'
import { differentRequestedYears, fetchWorkspaceArtifact, recalledWorkspace, rememberWorkspace, runFinished, validWorkspaceBasis, waitForWorkspace, workspacePhase, workspaceQualityNotes, workspaceReport, workspaceRequest } from './decision-workspace-api.js'

const emit = defineEmits(['advanced'])
const store = usePrototypeStore()
const options = ref([]), proposed = ref(null), selected = ref(null), selection = ref(null)
const session = ref(null), activeRun = ref(null), question = ref(''), error = ref(''), notice = ref('')
const reportDocument = ref(null)
const initializing = ref(true), running = ref(false), exporting = ref(false)
const basisVisible = ref(false), periodVisible = ref(false), sourceVisible = ref(false), source = ref(null)
const controller = new AbortController()
let generation = 0, pollController = null, retryIntent = null
const examples = [
  { label: '전사 손익과 주요 원인', text: '전사 손익과 조직별 계획 대비 차이를 확인하고, 소명 근거와 추가로 확인할 사항을 한 장 보고서로 정리해 줘.' },
  { label: '목표 달성 경로', text: '영업이익 목표를 1,000억 원으로 잡고, 현재 전망과 부족액을 확인해 줘. 인력과 R&D 비용을 보호하며 검토할 개선 방향을 정리해 줘.' },
  { label: '미완료 업무 점검', text: '현재 기획팀이 확인해야 할 소명과 미완료 업무를 확인하고 다음 행동을 정리해 줘.' },
]
/** 고정 기준 또는 아직 제안 중인 기준을 반환한다.
 * Args: 없음. Returns: 기준 DTO 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentBasis() { return session.value?.basis || selected.value }
const basis = computed(currentBasis)
/** 기준과 revision이 검증된 현재 문서를 반환한다.
 * Args: 없음. Returns: 보고서 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentReport() { return workspaceReport(session.value) }
const report = computed(currentReport)
/** 요청에 명시된 다른 연도를 반환한다.
 * Args: 없음. Returns: 다른 연도 배열. Raises: 없음. Side Effects: 없음.
 */
function requestedYears() { return differentRequestedYears(question.value, basis.value?.year) }
const otherYears = computed(requestedYears)
/** 화면 수명에 요청 중단을 연결한다.
 * Args: path API 경로, settings 요청 옵션. Returns: 응답 Promise. Raises: HTTP·중단 오류. Side Effects: 인증 HTTP 요청.
 */
function api(path, settings = {}) { return store.api(path, { ...settings, signal: settings.signal ? AbortSignal.any([controller.signal, settings.signal]) : controller.signal }) }
/** 응답 세션을 검증하여 현재 화면과 재접속 ID에 연결한다.
 * Args: value 서버 세션. Returns: 없음. Raises: 기준·ID 형식 오류. Side Effects: 세션·기준·ID 기억 변경, 새 문서 표시 시 본문으로 이동.
 */
function acceptSession(value) {
  if (!value?.id || !validWorkspaceBasis(value.basis) || !Number.isInteger(value.revision)) throw new Error('보고서 작업공간의 기준 정보를 확인하지 못했습니다.')
  if (value.report && !workspaceReport(value)) throw new Error('보고서와 현재 확정 기준이 일치하지 않아 표시하지 않았습니다. 같은 작업에 다시 연결해 주세요.')
  const changed = session.value?.report?.id !== value.report?.id
  if (changed) { source.value = null; sourceVisible.value = false }
  session.value = value; selected.value = value.basis; rememberWorkspace(store.actor?.id, value.id)
  if (changed && value.report) nextTick(scrollReport)
}
/** 새 보고서가 준비되면 입력 여백 대신 결론과 숫자가 먼저 보이게 한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 현재 문서의 화면 위치만 이동하며 초점·입력·조회는 바꾸지 않는다.
 */
function scrollReport() { reportDocument.value?.scrollIntoView({ block: 'start', behavior: 'auto' }) }
/** 최신 기준 제안과 이전 작업을 읽고 진행 중이던 실행을 다시 연결한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 실패 이유 표시. Side Effects: 인증 조회·세션 복원·실행 폴링.
 */
async function initialize() {
  initializing.value = true; error.value = ''
  const current = ++generation, remembered = recalledWorkspace(store.actor?.id)
  const responses = await Promise.allSettled([workspaceRequest(api, 'basis'), remembered ? workspaceRequest(api, `sessions/${remembered}`) : Promise.resolve(null)])
  if (current !== generation || controller.signal.aborted) return
  if (responses[0].status === 'fulfilled') {
    options.value = (responses[0].value.options || []).filter(validWorkspaceBasis)
    proposed.value = validWorkspaceBasis(responses[0].value.proposed) ? responses[0].value.proposed : null
    selected.value = proposed.value
  } else error.value = responses[0].reason.message || '확정 기준을 불러오지 못했습니다.'
  try {
    if (responses[1].status === 'fulfilled' && responses[1].value) {
      acceptSession(responses[1].value); notice.value = '이전에 검토하던 기준과 보고서를 이어서 열었습니다.'
    } else if (remembered) {
      const cause = responses[1].reason
      if ([404, 410].includes(cause?.status)) { session.value = null; activeRun.value = null; retryIntent = null; rememberWorkspace(store.actor?.id, null); notice.value = '이전 임시 작업이 만료되어 최신 확정본을 제안했습니다.' }
      else { error.value = cause?.message || '이전 작업을 확인하지 못했습니다. 다시 연결해 주세요.'; selected.value = null }
    }
  } catch (cause) { error.value = cause.message }
  initializing.value = false
  if (session.value?.activeRunId || session.value?.lastRunId) await reconnect()
}
/** 현재 선택을 유지하며 기준 창을 연다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 다이얼로그 표시.
 */
function openBasis() { selection.value = basis.value?.masterId || null; basisVisible.value = true; periodVisible.value = false }
/** 선택한 기준의 새 보고서를 준비하고 이전 문서·늦은 응답을 분리한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 폴링 중단·기준 변경·ID 기억 해제; 서버 작업 삭제 없음.
 */
function changeBasis() {
  const next = options.value.find(matchesSelection)
  /** 선택한 ID의 기준을 찾는다.
   * Args: item 기준. Returns: 일치 여부. Raises: 없음. Side Effects: 없음.
   */
  function matchesSelection(item) { return item.masterId === selection.value }
  if (!next) return
  basisVisible.value = false
  if (next.masterId === basis.value?.masterId) return
  generation++; pollController?.abort(); pollController = null
  selected.value = next; session.value = null; activeRun.value = null; retryIntent = null
  running.value = false; error.value = ''; source.value = null; sourceVisible.value = false
  rememberWorkspace(store.actor?.id, null)
  notice.value = '선택한 기준으로 새 보고서를 준비합니다. 앞선 기준의 결과를 섞지 않습니다.'
}
/** 예시를 요청 초안에 넣고 실행은 사용자에게 맡긴다.
 * Args: example 선택 예시. Returns: 없음. Raises: 없음. Side Effects: 입력 변경.
 */
function useExample(example) { question.value = example.text }
/** 다른 연도는 기준을 유지하기 전에 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음. Side Effects: 확인 창 또는 실행 요청.
 */
async function submit() {
  if (!question.value.trim() || !basis.value || running.value || initializing.value) return
  if (otherYears.value.length) { periodVisible.value = true; return }
  await executeRequest()
}
/** 요청과 revision을 멱등 키에 고정해 문서를 갱신한다.
 * Args: retry 동일 요청 재시도 여부. Returns: Promise<void>. Raises: 없음; 실패 이유 표시.
 * Side Effects: 임시 세션 생성·Agent 실행·폴링. 업무 저장·발송·승인 없음.
 */
async function executeRequest(retry = false) {
  if (!basis.value || running.value || controller.signal.aborted) return
  periodVisible.value = false; error.value = ''; notice.value = ''; running.value = true
  const current = ++generation, requestController = new AbortController()
  pollController?.abort(); pollController = requestController
  try {
    if (!session.value) {
      const created = await workspaceRequest(api, 'sessions', { method: 'POST', body: { masterId: basis.value.masterId }, signal: requestController.signal })
      if (current !== generation) return
      acceptSession(created)
    }
    if (!retry || !retryIntent) retryIntent = { sessionId: session.value.id, body: { message: question.value.trim(), expectedRevision: session.value.revision, requestId: crypto.randomUUID() } }
    if (retryIntent.sessionId !== session.value.id) throw new Error('기준이 바뀌었습니다. 새 요청으로 보고서를 작성해 주세요.')
    const run = await workspaceRequest(api, `sessions/${session.value.id}/runs`, { method: 'POST', body: retryIntent.body, signal: requestController.signal })
    if (current !== generation) return
    question.value = ''; activeRun.value = run
    await followRun(run, session.value.id, current, requestController.signal)
  } catch (cause) {
    if (current === generation && !controller.signal.aborted && cause.name !== 'AbortError') {
      if (cause.status === 409) { retryIntent = null; activeRun.value = null }
      error.value = cause.message || '연결이 끊겼습니다. 같은 작업에 다시 연결해 주세요.'
    }
  }
  finally { if (current === generation) { running.value = false; pollController = null } }
}
/** 완료한 현재 실행의 문서만 교체한다.
 * Args: initial 실행, sessionId 세션, current 화면 세대, signal 중단 신호. Returns: Promise<void>.
 * Raises: HTTP·기준·상태 오류. Side Effects: 조회·문서 갱신; 실패 시 이전 보고서 유지.
 */
async function followRun(initial, sessionId, current, signal) {
  let run = initial
  while (current === generation && !controller.signal.aborted) {
    activeRun.value = run
    if (runFinished(run, sessionId)) break
    await waitForWorkspace(signal); run = await workspaceRequest(api, `runs/${run.id}`, { signal })
  }
  if (current !== generation || controller.signal.aborted) return
  const latest = await workspaceRequest(api, `sessions/${sessionId}`, { signal })
  if (current !== generation) return
  acceptSession(latest); retryIntent = null
  if (run.status === 'FAILED') error.value = run.errorMessage || '이번 요청을 완료하지 못했습니다. 앞서 확인한 보고서는 유지했습니다.'
  else notice.value = workspacePhase(run)
}
/** 기존 실행에 다시 연결하며 모델 요청을 중복 생성하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 실패 이유 표시. Side Effects: 기존 세션·실행 조회와 폴링.
 */
async function reconnect() {
  if (!session.value || running.value) return
  running.value = true; error.value = ''
  const current = ++generation, requestController = new AbortController(); pollController = requestController
  try {
    const latest = await workspaceRequest(api, `sessions/${session.value.id}`, { signal: requestController.signal })
    if (current !== generation) return
    acceptSession(latest)
    const runId = latest.activeRunId || latest.lastRunId || activeRun.value?.id
    if (runId) await followRun(await workspaceRequest(api, `runs/${runId}`, { signal: requestController.signal }), latest.id, current, requestController.signal)
    else notice.value = '현재 보고서에 다시 연결했습니다.'
  } catch (cause) { if (current === generation && cause.name !== 'AbortError') error.value = cause.message || '작업에 다시 연결하지 못했습니다.' }
  finally { if (current === generation) { running.value = false; pollController = null } }
}
/** 이미 접수된 실행 또는 같은 멱등 요청을 재확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음. Side Effects: 재연결 또는 동일 요청 재전송.
 */
async function retry() { if (activeRun.value && !['COMPLETED', 'PARTIAL', 'FAILED'].includes(activeRun.value.status)) await reconnect(); else if (retryIntent) await executeRequest(true); else await initialize() }
/** 현재 revision의 숫자·설명·근거를 함께 내려받는다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 다운로드 오류 표시. Side Effects: 메모리 XLSX 요청·인증 다운로드; 업무 저장 없음.
 */
async function download() {
  if (!report.value || exporting.value || running.value) return
  const current = generation, id = session.value.id; exporting.value = true; error.value = ''
  try {
    const artifact = await workspaceRequest(api, `sessions/${id}/export`, { method: 'POST', body: { expectedRevision: session.value.revision } })
    const blob = await fetchWorkspaceArtifact(api, artifact, controller.signal)
    if (current === generation && session.value?.id === id) { saveReportBlob(blob, artifact.filename); notice.value = '보고서와 근거를 포함한 파일 다운로드를 시작했습니다.' }
  } catch (cause) { if (!controller.signal.aborted && current === generation) error.value = cause.message || '보고서 다운로드에 실패했습니다.' }
  finally { exporting.value = false }
}
/** 같은 문서에서 확인된 조회 원문만 연다.
 * Args: id 관찰 ID. Returns: 없음. Raises: 없음. Side Effects: 출처 다이얼로그 표시.
 */
function openSource(id) { for (const item of report.value?.response.observations || []) if (item.id === id) { source.value = item; sourceVisible.value = true; return } }
/** 조회 원문을 안전한 평문으로 표시한다.
 * Args: value 관찰. Returns: JSON 문자열. Raises: 없음. Side Effects: 없음.
 */
function sourceJson(value) { return JSON.stringify(value, null, 2) }
/** 기존 업무 화면 이동을 요청한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 이동 이벤트.
 */
function advanced() { emit('advanced') }
/** 화면 수명을 마칠 때 로컬 요청을 중단한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 폴링·HTTP 중단; 서버 작업은 유지.
 */
function dispose() { generation++; pollController?.abort(); controller.abort() }
onMounted(initialize)
onBeforeUnmount(dispose)
</script>

<template>
  <main class="report-workspace" aria-label="손익 보고서 작업공간">
    <header class="workspace-heading"><div><p class="workspace-eyebrow">P&amp;L INTELLIGENCE</p><h1>판단에 필요한 내용을, 한 장에.</h1><p>요청하면 근거를 확인하고, 후속 요청을 현재 보고서에 반영합니다.</p></div><PButton label="저장 분석·실행 업무" icon="pi pi-arrow-up-right" text severity="secondary" @click="advanced" /></header>
    <section class="workspace-basis" aria-label="보고서 기준"><div><i class="pi pi-database" aria-hidden="true" /><span v-if="initializing">확정 기준을 확인하고 있습니다.</span><template v-else-if="basis"><strong>{{ basis.label }}</strong><span>{{ basis.year }}년 {{ basis.month }}월 기준</span><PTag :value="basis.masterId === proposed?.masterId ? '최신 확정본' : '선택한 확정본'" severity="secondary" /></template><span v-else>사용 가능한 확정 기준을 확인해 주세요.</span></div><PButton label="기준 변경" icon="pi pi-sliders-h" text severity="secondary" :disabled="initializing || !options.length || exporting" @click="openBasis" /></section>
    <form class="workspace-composer" :class="{ 'has-report': report }" @submit.prevent="submit"><label for="workspace-request">{{ report ? '이 보고서를 어떻게 보완할까요?' : '어떤 판단을 준비할까요?' }}</label><PTextarea id="workspace-request" v-model="question" :rows="report ? 2 : 3" auto-resize maxlength="2000" :disabled="initializing || running" :placeholder="report ? '예: 소명의 반복 원인도 포함하고, 추가 매출 가정을 넣어 부족액을 다시 비교해 줘.' : '예: 각 조직의 계획 대비 차이와 소명 원인을 보고, 목표 1,000억 달성을 위해 확인할 일을 정리해 줘.'" /><div class="workspace-composer__bottom"><span>{{ running ? '페이지를 나갔다 돌아와도 진행 중인 작업에 다시 연결할 수 있습니다.' : report ? '새 요청은 같은 기준의 보고서를 업데이트합니다.' : '기준은 자동 제안됩니다. 기간이 다르면 위에서 변경할 수 있습니다.' }}</span><PButton type="submit" :label="report ? '보고서 업데이트' : '보고서 작성'" icon="pi pi-arrow-up" :loading="running" :disabled="initializing || running || !basis || !question.trim() || exporting" /></div><div v-if="!report && !running" class="workspace-examples"><PButton v-for="example in examples" :key="example.label" :label="example.label" text severity="secondary" size="small" @click="useExample(example)" /></div></form>
    <div v-if="running" class="workspace-progress" role="status" aria-live="polite"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><div><strong>{{ workspacePhase(activeRun) }}</strong><p>기준을 유지하며 조회 → 근거 검토 → 보고서 정리를 진행합니다.</p></div><PTag v-if="report" :value="`현재 문서 v${report.revision} 유지 중`" severity="secondary" /></div>
    <PMessage v-if="error" severity="error" :closable="false" class="workspace-message"><span>{{ error }}</span><PButton v-if="!running" label="다시 연결" text size="small" @click="retry" /></PMessage><p v-if="notice && !error" class="workspace-notice" role="status"><i class="pi pi-check-circle" aria-hidden="true" />{{ notice }}</p>
    <section v-if="report" ref="reportDocument" class="workspace-document" aria-label="현재 검토 보고서"><div class="workspace-document__toolbar"><span><i class="pi pi-file" aria-hidden="true" />검토 문서 v{{ report.revision }}<small>{{ workDateText(report.createdAt) }}</small></span><PButton label="보고서 다운로드" icon="pi pi-download" outlined severity="secondary" :loading="exporting" :disabled="running" @click="download" /></div><DecisionPreviewReport :result="report.result" :title="report.title" :workspace="true" :baseline-label="basis.label" :year="basis.year" :api="api" @source="openSource"><template #insights><DecisionWorkspaceInsights :response="report.response" @source="openSource" /></template></DecisionPreviewReport><details class="workspace-quality"><summary>검토 범위와 실행 내역</summary><div v-if="report.quality" class="workspace-quality__counts"><span>요청 {{ report.quality.requirements }}개</span><span>답변 완료 {{ report.quality.answered }}개</span><span>부분 답변 {{ report.quality.partial }}개</span><span>미완료 {{ report.quality.unanswered }}개</span><span>연결 근거 {{ report.quality.citations }}건</span></div><ol><li v-for="call in report.response.toolCalls || []" :key="call.id"><span>{{ call.label }}</span><PTag :value="call.status === 'SUCCESS' ? '조회 완료' : call.status === 'ERROR' ? '조회 실패' : call.status" :severity="call.status === 'ERROR' ? 'warn' : 'secondary'" /></li></ol><p v-for="note in workspaceQualityNotes(report.quality)" :key="note">{{ note }}</p></details></section>
    <section v-else class="workspace-empty" :aria-busy="running" aria-label="보고서 작성 안내"><div class="workspace-empty__mark"><i :class="running ? 'pi pi-file-edit' : 'pi pi-chart-line'" aria-hidden="true" /></div><p class="workspace-eyebrow">YOUR NEXT DECISION</p><h2>{{ running ? '확인한 내용이 하나의 보고서로 모입니다.' : '요청은 자유롭게, 결과는 정돈된 보고서로.' }}</h2><p>현재 전망과 목표 차이, 조직별 원인, 검토할 가정과 다음 행동을<br class="desktop-break" /> 확인한 근거와 함께 정리합니다.</p><div class="workspace-outline"><span><b>01</b> 핵심 판단</span><span><b>02</b> 수치와 근거</span><span><b>03</b> 시나리오</span><span><b>04</b> 다음 행동</span></div></section>
    <p class="workspace-session-note">작업은 서버에 임시로 보관되며 약 1시간 뒤 또는 서버 재시작 시 만료됩니다. 업무 저장·발송·승인은 연결된 업무 화면에서 직접 확인합니다.</p>
    <PDialog v-model:visible="basisVisible" header="보고서 기준 변경" modal :style="{ width: '32rem', maxWidth: '94vw' }"><div class="workspace-basis-dialog"><p>현재 분석에 사용할 확정본을 선택하세요. 기준을 바꾸면 새 보고서로 시작합니다.</p><label for="workspace-basis-select">확정 기준</label><PSelect id="workspace-basis-select" v-model="selection" :options="options" option-label="label" option-value="masterId" :filter="options.length > 10" placeholder="확정 기준 선택"><template #option="{ option }"><span>{{ option.label }} · {{ option.year }}년 {{ option.month }}월</span></template></PSelect><p v-if="running">현재 서버 작업은 계속 진행됩니다. 새 기준의 결과와 섞이지 않습니다.</p></div><template #footer><PButton label="취소" text severity="secondary" @click="basisVisible = false" /><PButton label="이 기준 사용" :disabled="!selection" @click="changeBasis" /></template></PDialog>
    <PDialog v-model:visible="periodVisible" header="요청 기간을 확인해 주세요" modal :style="{ width: '30rem', maxWidth: '94vw' }"><p class="workspace-period-note">요청에는 {{ otherYears.join('·') }}년이 있지만 현재 기준은 {{ basis?.year }}년 {{ basis?.month }}월입니다. 다른 기간을 분석하려면 기준을 변경하세요. 현재 기준을 유지하면 해당 자료의 조회 가능 여부를 확인합니다.</p><template #footer><PButton label="기준 변경" outlined severity="secondary" @click="openBasis" /><PButton label="현재 기준으로 검토" @click="executeRequest(false)" /></template></PDialog>
    <PDialog v-model:visible="sourceVisible" modal :header="source?.label || '조회 근거'" :style="{ width: '58rem', maxWidth: '96vw' }"><template v-if="source"><div class="workspace-source-basis"><PTag :value="source.status === 'SUCCESS' ? '실제 조회 근거' : '조회 실패'" :severity="source.status === 'SUCCESS' ? 'secondary' : 'warn'" /><p>{{ basis?.label }} · {{ source.basis?.year }}년 {{ source.basis?.baseMonth }}월 · {{ workDateText(source.basis?.capturedAt) }}</p><p v-if="source.basis?.comparisonBasis">{{ source.basis.comparisonBasis }}</p></div><article v-for="explanation in observationExplanations(source)" :key="explanation.id" class="workspace-explanation"><h4>{{ explanation.label }}</h4><p>{{ explanation.text }}</p></article><section v-for="(table, index) in observationTables(source, 'SIGNED_DESC')" :key="index" class="workspace-source-table"><h3>{{ table.label }}</h3><p v-if="table.orderNote">{{ table.orderNote }}</p><ReportDataTable :data="{ table: table.table }" /><small v-if="table.total > 20">전체 {{ table.total }}건 중 20건 표시</small></section><PMessage v-for="warning in source.warnings || []" :key="warning" severity="warn" :closable="false">{{ warning }}</PMessage><details class="workspace-raw"><summary>전체 조회 구조</summary><pre>{{ sourceJson(source) }}</pre></details></template></PDialog>
  </main>
</template>

<style scoped>
.report-workspace{max-width:1160px;margin:0 auto;color:#263b2b;padding:8px 0 28px}.workspace-heading{display:flex;align-items:center;justify-content:space-between;gap:28px;margin:0 0 27px}.workspace-eyebrow{font-size:10px!important;letter-spacing:.18em;color:#486b53;font-weight:750;margin:0 0 10px!important}.workspace-heading h1{font-size:clamp(23px,2.8vw,34px);letter-spacing:-.055em;font-weight:740;line-height:1.4;margin:0 0 10px}.workspace-heading>div>p:last-child{font-size:13px;color:#788178;line-height:1.8;margin:0}.workspace-heading>button{font-size:11px;flex-shrink:0}.workspace-basis{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 2px;border-top:1px solid #dce3da;border-bottom:1px solid #dce3da;margin-bottom:22px}.workspace-basis>div{display:flex;align-items:center;flex-wrap:wrap;gap:11px;font-size:11px;color:#778174}.workspace-basis strong{font-size:12px;color:#344a37;font-weight:650}.workspace-basis .pi{font-size:12px;color:#6d836b}.workspace-basis :deep(.p-tag){font-size:9px;padding:3px 7px;background:#e8eee5;color:#4b6745;font-weight:550}.workspace-basis>button{font-size:11px;flex-shrink:0}.workspace-composer{padding:22px 24px;background:#fff;border:1px solid #d3ddcf;border-radius:12px;box-shadow:0 5px 20px #344a3704;margin-bottom:24px}.workspace-composer.has-report{padding:16px 22px}.workspace-composer.has-report>textarea{min-height:38px!important;max-height:120px}.workspace-composer.has-report .workspace-composer__bottom{padding-top:7px}.workspace-composer>label{display:block;font-size:13px;font-weight:650;letter-spacing:-.02em;margin-bottom:12px}.workspace-composer>textarea{display:block;width:100%;border:0!important;border-radius:0;box-shadow:none!important;padding:0!important;font-size:15px!important;line-height:1.85;resize:none;color:#253b2a;background:transparent}.workspace-composer>textarea::placeholder{color:#9ba495}.workspace-composer__bottom{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:16px}.workspace-composer__bottom>span{color:#899080;font-size:10px;line-height:1.8}.workspace-composer__bottom>button{font-size:12px;flex-shrink:0}.workspace-examples{display:flex;flex-wrap:wrap;gap:6px;padding-top:13px;margin-top:14px;border-top:1px solid #f0f2ed}.workspace-examples>button{font-size:10px;padding:5px 9px;background:#f5f7f2;border-radius:6px;color:#61705b}.workspace-progress{display:flex;align-items:center;gap:15px;padding:17px 20px;background:#edf2e8;border:1px solid #dce5d7;border-radius:8px;margin:0 0 20px;color:#4f6a45}.workspace-progress>div{flex:1}.workspace-progress strong{font-size:12px;font-weight:650}.workspace-progress p{font-size:10px;line-height:1.7;color:#7a8973;margin:5px 0 0}.workspace-progress :deep(.p-tag){font-size:9px}.workspace-notice{font-size:11px;color:#6f8366;display:flex;gap:7px;align-items:center;margin:0 0 16px;line-height:1.8}.workspace-message{margin-bottom:18px}.workspace-message :deep(.p-message-text){display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;font-size:12px}.workspace-document__toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:13px}.workspace-document__toolbar>span{display:flex;align-items:center;gap:9px;font-size:11px;color:#61705c}.workspace-document__toolbar small{font-size:9px;color:#92998c}.workspace-document__toolbar>button{font-size:11px}.workspace-document :deep(.preview-report){border-top-color:#355d3e;--report-ink:#263b2b;--report-blue:#4c7255;--report-muted:#7d8878;--report-green:#326a45;padding:30px 38px 24px;border-color:#dce3d8;box-shadow:0 10px 32px #344a3705}.workspace-document :deep(.preview-report__title){font-size:28px!important}.workspace-document :deep(.preview-report__metrics strong){font-size:36px}.workspace-document :deep(.agent-filled-report),.workspace-document :deep(.agent-explanation-overview){border:0;border-top:1px solid #e5e5e4;border-radius:0;padding:19px 0 0}.workspace-quality{margin-top:15px;padding:15px 2px;color:#7f8a78;font-size:10px}.workspace-quality summary{cursor:pointer;font-size:11px}.workspace-quality__counts{display:flex;flex-wrap:wrap;gap:12px;margin:14px 0}.workspace-quality ol{padding-left:18px;display:grid;gap:8px}.workspace-quality li{line-height:2}.workspace-quality :deep(.p-tag){font-size:8px;margin-left:9px}.workspace-empty{text-align:center;background:linear-gradient(145deg,#fff,#fafcf8);border:1px solid #e0e7db;border-top:3px solid #486843;border-radius:9px;min-height:355px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:37px 28px}.workspace-empty__mark{height:49px;width:49px;border:1px solid #e1e9da;background:#f1f5ec;display:grid;place-items:center;border-radius:13px;margin-bottom:22px;color:#6f8860;font-size:20px}.workspace-empty .workspace-eyebrow{font-size:8px!important;letter-spacing:.19em}.workspace-empty h2{font-size:21px;line-height:1.55;letter-spacing:-.04em;margin:0 0 12px;color:#37503a;font-weight:650}.workspace-empty>p:not(.workspace-eyebrow){font-size:12px;line-height:1.9;color:#8b9582;margin:0}.workspace-outline{display:flex;flex-wrap:wrap;justify-content:center;gap:24px;margin-top:29px;padding-top:22px;border-top:1px solid #e9eee3;font-size:10px;color:#7a8a70}.workspace-outline b{font-size:9px;font-weight:600;margin-right:7px;color:#a0af94}.workspace-session-note{font-size:9px;color:#a0a798;line-height:1.8;margin:17px 2px 0}.workspace-basis-dialog{display:grid;gap:12px;padding:0 0 8px}.workspace-basis-dialog p,.workspace-period-note{font-size:12px;line-height:1.9;color:#75806e;margin:0}.workspace-basis-dialog label{font-size:11px;font-weight:650;margin-top:7px}.workspace-source-basis{font-size:11px;line-height:1.8;color:#71806b;margin-bottom:20px}.workspace-explanation{padding:14px;background:#f6f8f3;border-left:3px solid #9caf90;margin:13px 0}.workspace-explanation h4{font-size:12px;margin:0 0 7px}.workspace-explanation p{font-size:13px;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}.workspace-source-table h3{font-size:13px;margin:20px 0 10px}.workspace-source-table>p,.workspace-source-table>small{font-size:10px;color:#7b8573;line-height:1.8}.workspace-raw{font-size:11px;margin:20px 0}.workspace-raw summary{cursor:pointer;color:#738567}.workspace-raw pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px;line-height:1.8;max-height:420px;overflow:auto}.workspace-source-table{min-width:0;overflow-x:auto}@media(max-width:700px){.workspace-heading{align-items:flex-start;gap:10px}.workspace-heading>button{max-width:115px;font-size:10px}.workspace-heading h1{font-size:23px}.workspace-heading>div>p:last-child{font-size:11px}.workspace-composer{padding:19px 17px}.workspace-composer>textarea{font-size:13px!important}.workspace-composer__bottom{align-items:flex-end}.workspace-composer__bottom>span{font-size:9px}.workspace-composer__bottom>button{font-size:11px}.workspace-basis>div{gap:7px}.workspace-basis strong{font-size:11px}.workspace-document :deep(.preview-report){padding:22px 18px}.workspace-document :deep(.preview-report__title){font-size:22px!important}.workspace-document :deep(.preview-report__metrics strong){font-size:24px}.workspace-document__toolbar small{display:none}.workspace-empty{padding:30px 20px}.workspace-empty h2{font-size:18px}.workspace-outline{gap:13px}.workspace-progress{padding:14px}.workspace-progress>i{font-size:13px}.workspace-progress>span{display:none}.desktop-break{display:none}}@media print{.workspace-heading,.workspace-basis,.workspace-composer,.workspace-progress,.workspace-message,.workspace-notice,.workspace-document__toolbar,.workspace-quality,.workspace-session-note{display:none!important}.report-workspace{max-width:none;padding:0}.workspace-document :deep(.preview-report){box-shadow:none;border:0;padding:0}.workspace-document :deep(button){display:none}}
.workspace-document{scroll-margin-top:95px}
.workspace-composer.has-report{padding:16px 20px}
.workspace-composer.has-report>textarea{min-height:56px!important;margin:8px 0!important;padding:4px 0!important}
.workspace-composer.has-report .workspace-composer__bottom{margin-top:4px}
</style>
