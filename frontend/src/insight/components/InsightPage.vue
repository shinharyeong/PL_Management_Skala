<script setup>
import vTableViewport from '../../app/table-viewport.js'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { helperTarget, helperTargetFresh, settleHelperTarget } from '../../app/helper-target.js'
import { reasonChipClass } from '../format.js'
import {
  INSIGHT_STAGE as STAGE, amountState, filteredInsightSignals, insightAmount as amount, insightAmountTitle as amountTitle, insightCardAmount, insightCategory as category,
  insightArchiveQuery, insightEvidenceList, insightEvidenceRole, insightMonthPeriod, insightNextAction, insightListOf, insightMonthState, insightPeriodLine, insightReason, isInsightExcluded as excluded, isInsightCompleted as completed, insightDecisionLabel as decisionLabel,
  parseSignalSummary, readableMonths, selectedInsightSignal,
} from '../source/insight-presentation.js'
import InsightTrackingSummary from './InsightTrackingSummary.vue'
import '../insight.css'
import '../insight-workspace.css'

/** 저장된 소명 추적 결과를 상태·기간별로 읽는다. 금액 계산과 반영 판정은 서버 결과를 따른다.
 * Props: 없음. Emits: navigate 기존 월간 시트 이동. Side Effects: 목록·상세 조회만; 모델·업무 변경 호출 없음.
 */
const emit = defineEmits(['navigate'])
const signals = ref(null), listError = ref('')
const currentId = ref(null), detail = ref(null), detailError = ref(''), loadingDetail = ref(false)
let listGeneration = 0, detailGeneration = 0
const TAGS = [
  { type: 'RECURRING', name: '월정액 추정 Gap' }, { type: 'DEFERRAL', name: '이연 효과' },
  { type: 'TEMPORARY', name: '일시적 효과' }, { type: 'OTHER', name: '기타 과추정 등' },
]
const TAG_BY_NAME = Object.fromEntries(TAGS.map(item => [item.name, item.type]))
const showHelp = ref(false)
const PERIODS = [{ key: '3m', label: '최근 3개월' }, { key: '6m', label: '최근 6개월' }, { key: '12m', label: '최근 1년' }]
/** 1~12개월을 직접 고르는 목록(12개월은 '최근 1년'). 위 버튼과 같은 값을 쓴다. */
const MONTH_CHOICES = Array.from({ length: 12 }, (_, index) => ({ key: `${index + 1}m`, label: index === 11 ? '최근 1년' : `최근 ${index + 1}개월` }))
const period = ref('6m')
const periodLabel = computed(() => MONTH_CHOICES.find(item => item.key === period.value)?.label || '선택한 기간')
const mode = ref('review'), statusFilter = ref('ALL')
const MODES = [{ key: 'review', label: '확인 필요' }, { key: 'progress', label: '진행 중' }, { key: 'history', label: '처리 이력' }]
/** 처리 이력만 완료·제외를 나눠 찾는 드롭다운을 둔다(추적 중은 현재 탭의 건을 모두 보여 준다). */
const HISTORY_FILTERS = [{ key: 'ALL', label: '전체' }, { key: 'DONE', label: '확인 완료' }, { key: 'EXCLUDED', label: '추적 제외' }]
const listed = computed(() => filteredInsightSignals(signals.value, statusFilter.value, mode.value))
const track = computed(() => detail.value?.track || null)
const evidence = computed(() => insightEvidenceList(detail.value?.evidences))
/** AI가 확정 숫자와 소명 원문만으로 쓴 설명 문장(AI 호출이 성공했을 때만 보인다. 실패해 코드 문장으로 대신한 것은 판정 이유와 겹쳐 숨긴다). */
const aiNote = computed(() => (detail.value?.explanationSource === 'ai' && detail.value.aiExplanation ? readableMonths(detail.value.aiExplanation) : ''))
const reason = computed(() => (detail.value ? insightReason(detail.value) : ''))
const nextAction = computed(() => (detail.value ? insightNextAction(detail.value) : ''))
const periodLine = computed(() => (track.value ? insightPeriodLine(track.value.claim, track.value.originClaim) : ''))
/** 제외한 건이 마지막으로 받은 시스템 판정(근거 영역에서만 보여 준다). Args: 없음. Returns: 이름·이유 또는 null. Raises: 없음. Side Effects: 없음. */
const lastSystemJudgement = computed(() => (detail.value && excluded(detail.value) ? { label: STAGE[category({ status: detail.value.status })].label, reason: insightReason({ ...detail.value, decision: null }) } : null))
/** 확인 필요일 때만 담당자 질문 초안을 보인다(기존 초안 값이 있을 때). */
const showDraft = computed(() => !!detail.value && !excluded(detail.value) && category({ status: detail.value.status }) === 'REVIEW' && !!track.value?.questionDraft?.trim())

/** 사람이 붙인 분류 키만 선택한다. Args: chips 저장 태그. Returns: 키 집합. Raises: 없음. Side Effects: 없음. */
function lit(chips) { return new Set((chips || []).map(item => item.type)) }
/** 이 소명의 판정 범위(소명 기준월 ~ 예정월, 늦게 확인한 월까지) 안의 달인지. 밖의 달은 참고용이라 누계·영향에 쓰지 않는다. */
function inScope(m) {
  const claim = track.value?.claim, confirmed = track.value?.confirmedMonth
  return insightMonthPeriod(m.month, claim).inPeriod || (!!confirmed && m.month <= confirmed && m.month >= (claim?.baseMonth || ''))
}
/** 저장 연월의 표기만 만든다. Args: month YYYY-MM. Returns: 연월 문구. Raises: 없음. Side Effects: 없음. */
function ymFull(month) { return month ? `${month.slice(2, 4)}년 ${Number(month.slice(5))}월` : '' }
/** 서버 상태에 해당하는 저장 건수를 센다. Args: key 상태 필터, tab 진행 중·처리 이력. Returns: 건수. Raises: 없음. Side Effects: 없음. */
function countOf(key, tab = mode.value) { return filteredInsightSignals(signals.value, key, tab).length }
/** 빈 목록·기준 변경 때 이전 상세와 늦은 응답을 해제한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 상세 상태만 초기화한다.
 */
function clearDetail() { detailGeneration++; currentId.value = null; detail.value = null; detailError.value = ''; loadingDetail.value = false }
/** 현재 선택의 상세만 반영한다.
 * Args: id 저장 신호 ID. Returns: Promise<void>. Raises: 조회 실패는 현재 오류로 표시.
 * Side Effects: 상세 GET과 현재 세대 표시만 갱신한다.
 */
async function openSignal(id) {
  const generation = ++detailGeneration
  currentId.value = id; detail.value = null; detailError.value = ''; loadingDetail.value = true
  try { const value = await source.signal(id); if (generation === detailGeneration && currentId.value === id) detail.value = value }
  catch (cause) { if (generation === detailGeneration) detailError.value = cause?.message || '불러오지 못했습니다.' }
  finally { if (generation === detailGeneration) loadingDetail.value = false }
}
/** 탭·이력 필터 변경 후 실제 표시 목록 안에서만 상세를 유지한다(없으면 첫 건, 목록이 비면 상세를 비운다).
 * Args: tab 추적 중·처리 이력, key 처리 이력의 상태 필터. Returns: 없음. Raises: 없음. Side Effects: 목록 선택 변경, 필요한 상세 GET.
 */
function show(tab, key = 'ALL') {
  if (!MODES.some(item => item.key === tab)) return
  if (tab === 'history' && !HISTORY_FILTERS.some(item => item.key === key)) return
  mode.value = tab; statusFilter.value = tab === 'history' ? key : 'ALL'
  const id = selectedInsightSignal(listed.value, currentId.value)
  if (!id) clearDetail()
  else if (id !== currentId.value) openSignal(id)
}
/** 다른 화면에서 지정한 완료 건도 완료 필터를 통해 연다.
 * Args: id 지정 신호. Returns: 선택 성공 여부. Raises: 없음. Side Effects: 필터 변경·상세 GET·대기 ID 해제.
 */
function openPendingSignal(id) {
  const item = signals.value?.find(signal => signal.id === id)
  if (!item) return false
  const list = insightListOf(item)
  mode.value = list.mode; statusFilter.value = 'ALL'
  pendingSignalId.value = null; openSignal(id); return true
}
/** 기간의 저장 목록을 읽고 늦은 응답·완료 이력 선택을 분리한다.
 * Args: 없음. Returns: Promise<void>. Raises: 조회 오류는 현재 범위에서 표시.
 * Side Effects: 목록·첫 상세 GET만 수행하며 모델을 재실행하지 않는다.
 */
async function load() {
  const generation = ++listGeneration
  mode.value = 'review'; statusFilter.value = 'ALL'; toast.value = null; listError.value = ''; signals.value = null; clearDetail()
  try { const list = await source.signals(period.value); if (generation !== listGeneration) return; signals.value = list }
  catch (cause) { if (generation === listGeneration) listError.value = cause?.message || '불러오지 못했습니다.'; return }
  const wanted = pendingSignalId.value
  if (wanted && openPendingSignal(wanted)) return
  if (applyHelperTarget()) return
  pendingSignalId.value = null
  if (!listed.value.length) mode.value = MODES.find(item => countOf('ALL', item.key))?.key || 'review'      // 확인 필요가 비었으면 건이 있는 탭을 먼저 보인다
  const first = selectedInsightSignal(listed.value, null)
  if (first) openSignal(first)
}
const dialog = ref(null), toast = ref(null), resumingNow = ref(false)
/** 자료 판정 기준 분류(제외 여부와 무관). Args: item 신호. Returns: REVIEW·PROGRESS·DONE. Raises: 없음. Side Effects: 없음. */
function stageOf(item) { return category({ status: item.status }) }
const memoBox = ref(null)
const current = computed(() => signals.value?.find(item => item.id === currentId.value) || null)
const MEMO_MAX = 500
/** 현재 건의 담당자 결정을 목록·상세에 반영한다. Args: id 신호, decision 서버가 돌려준 결정. Returns: 없음. Raises: 없음. Side Effects: 화면 상태만 갱신(판정 status 불변). */
function applyDecision(id, decision) {
  signals.value = signals.value.map(item => item.id === id ? { ...item, decision } : item)
}
/** 추적 제외 모달을 연다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모 입력 초기화, 입력란 포커스. */
function openExclude() {
  if (!current.value) return
  dialog.value = { id: current.value.id, memo: '', saving: false, error: '' }
  nextTick(() => memoBox.value?.focus())
}
/** 모달을 닫는다(저장 중에는 닫지 않는다). Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 모달 상태만 해제. */
function closeExclude() { if (dialog.value && !dialog.value.saving) dialog.value = null }
/** 추적 제외를 서버에 저장하고 성공하면 현재 목록에서 빼 다음 건을 선택한다.
 * Args: 없음. Returns: Promise<void>. Raises: 저장 오류는 모달에 표시하고 메모·현재 카드를 그대로 둔다.
 * Side Effects: POST 1회(중복 클릭 무시), 목록 상태·선택 갱신. 서버 판정과 소명 원문은 바뀌지 않는다.
 */
async function submitExclude() {
  const box = dialog.value
  if (!box || box.saving) return
  box.saving = true; box.error = ''
  try {
    const decision = await source.excludeSignal(box.id, box.memo.trim())
    const before = listed.value.map(item => item.id), at = before.indexOf(box.id)
    applyDecision(box.id, decision)
    dialog.value = null
    toast.value = { text: '추적에서 제외했어요. 처리 이력에서 볼 수 있어요.', id: box.id, history: true }
    if (currentId.value === box.id) {
      const after = listed.value
      const next = after[Math.min(Math.max(at, 0), after.length - 1)]?.id
      if (next) openSignal(next); else clearDetail()
    }
  } catch (cause) { box.error = cause?.message || '저장하지 못했어요. 다시 시도해 주세요.'; box.saving = false }
}
/** 방금 제외한 건을 처리 이력 → 추적 제외에서 연다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 탭·선택 변경. */
function openHistory() {
  const id = toast.value?.id
  if (!id) return
  mode.value = 'history'; statusFilter.value = 'EXCLUDED'; openSignal(id)
}
let moving = false
const movingNow = ref(false)
/** 담당자의 계속 추적·확인 필요로 이동을 서버에 저장하고, 건이 속한 탭으로 따라간다(판정 status 는 바뀌지 않는다).
 * Args: kind 'track'|'review'. Returns: Promise<void>. Raises: 저장 오류는 알림으로 표시하고 현재 상태를 유지한다.
 * Side Effects: POST 1회(중복 클릭 무시), 목록 결정·탭 갱신.
 */
async function move(kind) {
  const item = current.value
  if (!item || moving) return
  moving = true; movingNow.value = true; toast.value = null
  try {
    const decision = await (kind === 'track' ? source.trackSignal(item.id) : source.reviewSignal(item.id))
    applyDecision(item.id, decision || null)
    if (detail.value?.id === item.id) detail.value = { ...detail.value, decision: decision || null }
    const list = insightListOf(current.value)
    mode.value = list.mode; statusFilter.value = 'ALL'
    toast.value = { text: kind === 'track' ? '계속 추적으로 옮겼어요. 진행 중 탭에서 볼 수 있어요.' : '확인 필요로 옮겼어요.' }
  } catch (cause) { toast.value = { text: cause?.message || '저장하지 못했어요. 다시 시도해 주세요.', error: true } }
  finally { moving = false; movingNow.value = false }
}
let completing = false
const completingNow = ref(false)
/** 담당자가 이 건을 "확인 완료"로 처리한다(추적 제외와 다름. 제외했던 건도 바로 옮긴다) 후 처리 이력 → 확인 완료로 따라간다.
 * Args: 없음. Returns: Promise<void>. Raises: 저장 오류는 알림으로 표시하고 현재 상태를 유지한다.
 * Side Effects: POST 1회(중복 클릭 무시), 목록 결정·탭 갱신. 서버 판정(status)과 소명 원문은 바뀌지 않는다.
 */
async function complete() {
  const item = current.value
  if (!item || completing) return
  completing = true; completingNow.value = true; toast.value = null
  try {
    const decision = await source.completeSignal(item.id)
    applyDecision(item.id, decision || null)
    if (detail.value?.id === item.id) detail.value = { ...detail.value, decision: decision || null }
    mode.value = 'history'; statusFilter.value = 'DONE'
    toast.value = { text: '확인 완료로 처리했어요. 처리 이력 → 확인 완료에서 볼 수 있어요.' }
    await openSignal(item.id)
  } catch (cause) { toast.value = { text: cause?.message || '저장하지 못했어요. 다시 시도해 주세요.', error: true } }
  finally { completing = false; completingNow.value = false }
}
let resuming = false
/** 제외한 건을 다시 추적하고 최신 자료 판정에 해당하는 목록으로 돌아간다(이미 확인 완료면 처리 이력 → 확인 완료).
 * Args: 없음. Returns: Promise<void>. Raises: 저장 오류는 알림으로 표시하고 현재 상태를 유지한다.
 * Side Effects: POST 1회(중복 클릭 무시), 탭·필터·상세 갱신.
 */
async function resume() {
  const item = current.value
  if (!item || resuming) return
  resuming = true; resumingNow.value = true; toast.value = null
  try {
    const decision = await source.resumeSignal(item.id)
    applyDecision(item.id, decision || null)
    const list = insightListOf(current.value)
    mode.value = list.mode; statusFilter.value = list.mode === 'history' ? list.filter : 'ALL'
    toast.value = { text: '추적을 재개했어요.' }
    await openSignal(item.id)
  } catch (cause) { toast.value = { text: cause?.message || '재개하지 못했어요. 다시 시도해 주세요.', error: true } }
  finally { resuming = false; resumingNow.value = false }
}
/** 목록·상세에 보일 제목. 담당자가 고친 제목이 있으면 그것을 쓴다. Args: item 신호 카드. Returns: 제목. */
const AUTO_TAIL = /\s*(대상 월 확정 전이라 확인 대기|확인 필요|반영 확인|정상화 확인|일부만 반영됐어요|대상 월에 반영되지 않았어요|정상화되지 않았어요|반대 방향 차이 관찰 · 같은 건인지 확인 필요)$/
function listTitle(item) { return item.customTitle || item.title.replace(AUTO_TAIL, '') }
const detailTitle = computed(() => detail.value?.customTitle || (track.value?.claim?.reason ? `“${track.value.claim.reason}”` : detail.value?.title || ''))
const titleEdit = ref(null), titleBox = ref(null)
const TITLE_MAX = 200
/** 제목 입력을 연다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 입력 상태 설정, 포커스. */
function openTitleEdit() {
  if (!detail.value) return
  titleEdit.value = { id: detail.value.id, text: detail.value.customTitle || detailTitle.value.replace(/^“|”$/g, ''), saving: false, error: '' }
  nextTick(() => titleBox.value?.focus())
}
/** 제목을 저장한다. 빈 값이면 자동 제목으로 되돌린다. Args: reset true 면 자동 제목으로 되돌린다. Returns: Promise<void>.
 * Raises: 저장 오류는 입력 옆에 표시하고 입력을 그대로 둔다. Side Effects: POST 1회; 목록·상세의 제목만 바뀐다(소명 원문·판정 불변).
 */
async function saveTitle(reset = false) {
  const box = titleEdit.value
  if (!box || box.saving) return
  const text = reset ? '' : box.text.trim()
  if (text.length > TITLE_MAX) { box.error = `제목은 ${TITLE_MAX}자까지 입력할 수 있어요.`; return }
  box.saving = true; box.error = ''
  try {
    const saved = await source.retitleSignal(box.id, text)
    signals.value = signals.value.map(item => item.id === box.id ? { ...item, customTitle: saved } : item)
    if (detail.value?.id === box.id) detail.value = { ...detail.value, customTitle: saved }
    titleEdit.value = null
    toast.value = { text: saved ? '제목을 바꿨어요.' : '자동 제목으로 되돌렸어요.' }
  } catch (cause) { box.error = cause?.message || '제목을 저장하지 못했어요. 다시 시도해 주세요.'; box.saving = false }
}
/** 아카이브의 해당 소명 칸으로 간다. 제출 ID를 찾지 못하면 그 달의 사업부 아카이브까지만 연다.
 * Args: ref {organizationId, month, explanationId, quote}. Returns: Promise<void>. Raises: 검색 오류는 알림으로 보이고 이동하지 않는다. Side Effects: 읽기 전용 검색 후 화면 이동.
 */
const jumping = ref('')
async function openArchive(ref) {
  const key = `${ref.organizationId}|${ref.month}|${ref.explanationId ?? ''}`
  if (jumping.value) return
  jumping.value = key
  try {
    const hit = ref.explanationId != null ? await source.archiveHit(ref).catch(() => null) : null
    const query = insightArchiveQuery(ref, hit)
    if (!query) { toast.value = { text: '이 소명의 아카이브 위치를 알 수 없어요.', error: true }; return }
    emit('navigate', 'organizations', query)
  } finally { jumping.value = '' }
}
/** 숫자 출처 한 달의 아카이브 바로가기 정보. 그 달의 근거 소명이 있으면 그 소명 칸까지, 없으면 사업부·연월까지. */
function sourceRef(m) {
  const own = evidence.value.find(e => e.month === m.month && e.explanationId != null)
  return { organizationId: track.value?.orgId ?? own?.organizationId, month: m.month, explanationId: own?.explanationId, quote: own?.text }
}
/** 결정 시각의 표시용 문구. Args: value ISO 시각. Returns: 문구. Raises: 없음. Side Effects: 없음. */
function when(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) }
/** 셀장고 헬퍼가 요청한 목적지를 처리한다. 처리 이력은 기존 탭 핸들러(show)를 그대로 쓴다. 업무 변경은 실행하지 않는다.
 * Args: 없음. Returns: 이 화면의 요청을 처리했으면 true. Raises: 없음. Side Effects: 탭 전환, 필요한 상세 GET, 요청 해제. */
function applyHelperTarget() {
  const request = helperTarget.value
  if (!request || request.page !== 'insights' || !signals.value || !helperTargetFresh(request)) return false
  settleHelperTarget(request)
  if (request.id === 'insights-history') { show('history'); return true }
  return false
}
watch(helperTarget, applyHelperTarget)
/** 화면 이탈 후 응답을 무효화한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 조회 세대만 증가한다. */
function dispose() { listGeneration++; clearDetail() }
onMounted(load)
watch(period, load)
watch(pendingSignalId, id => { if (id) openPendingSignal(id) })
onBeforeUnmount(dispose)
</script>

<template>
  <section class="page-stack insight-page viewport-screen" v-table-viewport.fill="24" tabindex="0" aria-label="AI 소명 추적 에이전트 콘텐츠">
    <header class="page-heading"><h1 title="소명에서 말한 내용과 이후 확정 실적의 계획 차이를 함께 확인합니다.">AI 소명 추적 에이전트</h1>
      <div class="insight-seg" role="group" aria-label="기간 선택"><button v-for="p in PERIODS" :key="p.key" type="button" :class="{ on: period === p.key }" :aria-pressed="period === p.key" @click="period = p.key">{{ p.label }}</button>
        <select class="insight-custom" :class="{ on: !PERIODS.some(p => p.key === period) }" aria-label="기간 직접 선택 (1~12개월)" :value="PERIODS.some(p => p.key === period) ? 'custom' : period" @change="period = $event.target.value"><option value="custom" disabled>직접 선택</option><option v-for="c in MONTH_CHOICES" :key="c.key" :value="c.key">{{ c.label }}</option></select></div></header>

    <p v-if="listError" class="error" role="alert">{{ listError }}</p>
    <p v-else-if="!signals" class="muted">불러오는 중입니다…</p>
    <section v-else-if="!signals.length" class="card insight-empty" aria-live="polite">
      <strong>{{ periodLabel }}에는 추적 중인 소명 약속이 없어요.</strong>
      <p>실적이 확정되면 소명에서 "다음 달 반영", "일시적" 같은 약속을 찾아 추적을 시작해요.</p>
    </section>
    <div v-else class="insight-grid">
      <section class="card insight-list" aria-label="추적 건">
        <header class="insight-list-head">
          <h2>추적 건
            <button type="button" class="insight-help" data-helper-target="insights-help" aria-label="상태 설명" :aria-expanded="showHelp" aria-controls="insight-status-help" @click="showHelp = !showHelp" @keydown.esc="showHelp = false">i</button></h2>
          <div class="insight-modes" role="group" aria-label="목록 선택">
            <button v-for="m in MODES" :key="m.key" type="button" :data-helper-target="m.key === 'history' ? 'insights-history' : undefined" :class="{ on: mode === m.key }" :aria-pressed="mode === m.key" @click="show(m.key)">{{ m.label }} <b>{{ countOf('ALL', m.key) }}</b></button>
          </div>
          <label v-if="mode === 'history'" class="insight-histfilter">
            <span>이력 종류</span>
            <select :value="statusFilter" aria-label="처리 이력 종류" @change="show('history', $event.target.value)">
              <option v-for="f in HISTORY_FILTERS" :key="f.key" :value="f.key">{{ f.label }} {{ countOf(f.key, 'history') }}</option>
            </select>
          </label>
        </header>
        <aside v-if="showHelp" id="insight-status-help" class="insight-helpbox insight-status-guide" aria-label="추적 상태 설명">
          <span><b>확인 필요</b> 처음 등록된 미해결 건이에요. 예정월 실적이 아직 확정 전인 건도 담당자가 계속 추적을 고르기 전에는 여기에 있어요.</span>
          <span><b>진행 중</b> 담당자가 “계속 추적”을 누른 건이에요. 확정 전인지, 일부 반영인지, 비교 근거가 필요한지는 상세에서 확인해요.</span>
          <span><b>확인 완료</b> 시스템이 확정 자료로 반영·정상화를 검증했거나 담당자가 확인을 마친 건이에요. 처리 이력에서 근거와 담당자 기록을 확인할 수 있어요.</span>
          <span><b>추적 제외</b> 담당자가 추적을 끝낸 건이에요. 메모 확인과 재개가 가능해요(처리 이력).</span>
        </aside>
        <p v-if="!listed.length" class="muted">{{ mode === 'review' ? '확인할 건이 없어요.' : mode === 'progress' ? '계속 추적 중인 건이 없어요. 확인 필요에서 “계속 추적”을 누르면 여기로 옮겨져요.' : '이 종류의 처리 이력이 없어요.' }}</p>
        <button v-for="signal in listed" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><span class="insight-status" :class="'st-' + STAGE[category(signal)].tone">{{ STAGE[category(signal)].label }}</span></span>
          <strong>{{ listTitle(signal) }}</strong>
          <small>{{ parseSignalSummary(signal.orgSummary).text }}</small>
          <small v-if="parseSignalSummary(signal.orgSummary).baseMonth" class="insight-speriod">{{ insightPeriodLine({ baseMonth: parseSignalSummary(signal.orgSummary).baseMonth, targetMonth: parseSignalSummary(signal.orgSummary).targetMonth }) }}</small>
          <span v-if="insightCardAmount(signal)" class="insight-samount"><small>{{ insightCardAmount(signal).label }}</small><b :title="amountTitle(insightCardAmount(signal).won)">{{ amount(insightCardAmount(signal).won, { sign: true }) }}</b></span>
        </button>
      </section>

      <article class="card insight-detail" aria-live="polite">
        <p v-if="detailError" class="error" role="alert">{{ detailError }}</p>
        <p v-else-if="loadingDetail && !detail" class="muted">불러오는 중입니다…</p>
        <template v-else-if="detail">
          <header class="insight-dhead">
            <div class="insight-dtop">
              <span class="insight-status big" :class="'st-' + STAGE[category(detail)].tone">{{ STAGE[category(detail)].label }}</span>
              <h2 v-if="!titleEdit">{{ detailTitle }}</h2>
              <form v-else class="insight-titleform" @submit.prevent="saveTitle()">
                <input ref="titleBox" v-model="titleEdit.text" type="text" :maxlength="TITLE_MAX" aria-label="추적 건 제목" @keydown.esc="titleEdit = null">
                <button type="submit" class="insight-action solid" :disabled="titleEdit.saving">저장</button>
                <button v-if="detail.customTitle" type="button" class="insight-action" :disabled="titleEdit.saving" @click="saveTitle(true)">자동 제목으로</button>
                <button type="button" class="insight-action" :disabled="titleEdit.saving" @click="titleEdit = null">취소</button>
                <small v-if="titleEdit.error" class="error" role="alert">{{ titleEdit.error }}</small>
              </form>
              <div class="insight-detail-actions">
              <button v-if="!titleEdit" type="button" class="insight-action insight-titlebtn" @click="openTitleEdit">제목 수정</button>
              <template v-if="excluded(detail)">
                <button type="button" class="insight-action" data-helper-target="insights-action" :disabled="resumingNow" @click="resume">추적 재개</button>
                <button type="button" class="insight-action solid" :disabled="completingNow" @click="complete">확인 완료로 이동</button>
              </template>
              <button v-else-if="completed(detail)" type="button" class="insight-action" :disabled="resumingNow" @click="resume">다시 열기</button>
              <template v-else-if="category(detail) !== 'DONE'">
                <button v-if="category(detail) === 'REVIEW'" type="button" class="insight-action solid" :disabled="movingNow" @click="move('track')">계속 추적</button>
                <button v-else type="button" class="insight-action" :disabled="movingNow" @click="move('review')">확인 필요로 이동</button>
                <button type="button" class="insight-action" :disabled="completingNow" @click="complete">확인 완료</button>
                <button type="button" class="insight-action is-danger" data-helper-target="insights-action" @click="openExclude">추적 제외</button>
              </template>
              </div>
            </div>
            <div v-if="excluded(detail)" class="insight-exclusion">
              <p v-if="detail.decision.memo" class="insight-memo"><b>제외 메모</b> · {{ detail.decision.memo }}</p>
              <p v-if="detail.decision.decidedBy || detail.decision.decidedAt" class="insight-memo"><b>처리</b> · {{ [detail.decision.decidedBy, when(detail.decision.decidedAt)].filter(Boolean).join(' · ') }}</p>
            </div>
          </header>
          <div class="insight-tagrow insight-category" role="group" aria-label="보고서 분류(사람이 분류한 것만 강조)">
            <span class="insight-category-label">보고서 분류</span>
            <span v-for="t in TAGS" :key="t.type" class="insight-chip" :class="[reasonChipClass(t.type), { dim: !lit(detail.chips).has(t.type) }]">{{ t.name }}</span>
            <small v-if="!detail.chips.length" class="muted">아직 분류하지 않은 소명이에요</small>
          </div>

          <aside class="insight-ainote" aria-label="검토 요약">
            <p class="insight-review-reason">{{ reason }}</p>
            <p v-if="nextAction && nextAction !== reason" class="insight-next-action">{{ nextAction }}</p>
            <details v-if="aiNote" class="insight-ai-explanation"><summary><span class="ai-mark">AI</span> 설명</summary><p>{{ aiNote }}</p></details>
          </aside>

          <dl class="insight-meta">
            <div><dt>관련 사업부</dt><dd>{{ detail.relatedOrgs.map(o => o.name).join(' · ') }}</dd></div>
            <div><dt>항목</dt><dd>{{ detail.itemPath || track?.item }}</dd></div>
            <div class="wide"><dt>추적 기간</dt><dd :title="track ? `${track.claim.baseMonth} → ${track.claim.targetMonth || '미정'}` : ''">{{ track ? (periodLine || '기간 미확인') : detail.periodText }}</dd></div>
          </dl>

          <InsightTrackingSummary v-if="track" :track="track" />
          <dl v-else class="insight-meta"><div><dt>전사 영향</dt><dd :title="amountTitle(detail.companyImpact?.amountWon)">{{ detail.impact && amountState(detail.companyImpact?.amountWon) !== 'missing' ? amount(detail.companyImpact.amountWon, { sign: true }) : '확정 전' }}</dd></div></dl>

          <section v-if="evidence.length || lastSystemJudgement" class="insight-evidence-block" aria-label="근거 소명">
            <h3 class="insight-sub">근거 소명 <small class="muted">{{ evidence.length }}건 · 원문 인용 그대로, 시간순</small></h3>
            <p v-if="lastSystemJudgement" class="insight-last"><b>제외 당시 시스템 판정</b> · {{ lastSystemJudgement.label }} — {{ lastSystemJudgement.reason }}</p>
            <ol v-if="evidence.length" class="insight-timeline">
              <li v-for="e in evidence" :key="e.explanationId ?? (e.role + e.month + e.text)" :class="e.role === 'ORIGIN' ? 'origin' : e.role === 'FOLLOWUP' ? 'follow' : 'related'">
                <div class="insight-tl-head"><span class="insight-role">{{ insightEvidenceRole(e.role) }}</span><b>{{ e.orgName }} · {{ readableMonths(e.month) }}분</b>
                  <span v-if="e.category" class="insight-chip sm" :class="reasonChipClass(TAG_BY_NAME[e.category])">{{ e.category }}</span>
                  <small class="muted">소명 {{ e.explanationId }}</small>
                  <button v-if="e.organizationId && e.explanationId != null" type="button" class="insight-jump" :disabled="!!jumping" @click="openArchive({ organizationId: e.organizationId, month: e.month, explanationId: e.explanationId, quote: e.text })">아카이브 소명칸 ›</button></div>
                <p>“{{ e.text }}”</p>
              </li>
            </ol>
          </section>

          <template v-if="track">
            <details class="insight-monthly"><summary>월별 차이 보기 <small class="muted">이후 월은 참고용 · 이 소명의 누계에 더하지 않아요</small></summary>
              <div class="table-scroll"><table class="insight-trend"><thead><tr><th>월</th><th class="number">계획</th><th class="number">확정 실적</th><th class="number">차이</th><th class="number">누계</th><th>구분</th><th>자료</th><th></th></tr></thead>
                <tbody><tr v-for="m in track.months" :key="m.month" :class="{ target: m.month === track.claim.targetMonth, pending: m.state !== 'CONFIRMED', outside: !inScope(m) }">
                  <td>{{ ymFull(m.month) }}</td>
                  <td class="number" :title="amountTitle(m.plan)">{{ amount(m.plan) }}</td>
                  <td class="number" :title="amountTitle(m.actual)">{{ m.state === 'CONFIRMED' ? amount(m.actual) : m.state === 'MISSING' ? '자료 없음' : '확정 대기' }}</td>
                  <td class="number" :title="amountTitle(m.diff)">{{ m.state === 'CONFIRMED' ? amount(m.diff, { sign: true }) : '—' }}<small v-if="m.belowThreshold" class="muted"> (Gap 기준 미만)</small></td>
                  <td class="number" :title="amountTitle(m.cumulative)">{{ m.state === 'CONFIRMED' && inScope(m) ? amount(m.cumulative, { sign: true }) : '—' }}</td>
                  <td><span class="insight-mperiod" :class="{ out: !inScope(m) }">{{ insightMonthPeriod(m.month, track.claim).label }}</span></td>
                  <td><span class="insight-mnote">{{ insightMonthState(m) }}</span></td>
                  <td><button v-if="m.state === 'CONFIRMED' && sourceRef(m).organizationId" type="button" class="insight-jump" :disabled="!!jumping" @click="openArchive(sourceRef(m))">아카이브 ›</button></td>
                </tr></tbody></table></div></details>
          </template>

          <section v-if="showDraft" class="insight-draft">
            <small>다음 소명 요청 때 쓸 질문 초안 · 자동으로 보내지 않아요</small>
            <p>{{ track.questionDraft }}</p>
          </section>
          <div v-if="track" class="insight-open"><button type="button" class="ai-link" @click="emit('navigate', 'monthly')">월간 시트에서 열기</button></div>

          <details v-if="detail.decisions?.length" class="insight-decisions"><summary>담당자 처리 기록 {{ detail.decisions.length }}건</summary>
            <ol><li v-for="(d, i) in detail.decisions" :key="i">{{ when(d.decidedAt) }} · {{ d.decidedBy }} · {{ decisionLabel(d.action) }}<template v-if="d.memo"> · {{ d.memo }}</template></li></ol></details>
        </template>
      </article>
    </div>

    <div v-if="toast" class="insight-toast" :class="{ err: toast.error }" :role="toast.error ? 'alert' : 'status'">
      <span>{{ toast.text }}</span>
      <button v-if="toast.history" type="button" class="insight-action solid" @click="openHistory">처리 이력 보기</button>
      <button type="button" class="insight-action" @click="toast = null">닫기</button>
    </div>

    <div v-if="dialog" class="insight-modal" @click.self="closeExclude" @keydown.esc="closeExclude">
      <form class="insight-dialog" role="dialog" aria-modal="true" aria-labelledby="insight-exclude-title" @submit.prevent="submitExclude">
        <h2 id="insight-exclude-title">추적 대상에서 제외</h2>
        <p class="muted">이 건은 처리 이력으로 이동해요. 메모는 필요할 때 남겨 주세요.</p>
        <label>메모 (선택)<textarea ref="memoBox" v-model="dialog.memo" rows="3" :maxlength="MEMO_MAX" placeholder="예: 사업부 소명 확인. 추가 확인 불필요." :disabled="dialog.saving"></textarea></label>
        <p v-if="dialog.error" class="error" role="alert">{{ dialog.error }}</p>
        <div class="insight-dialog-actions">
          <button type="button" class="insight-action" :disabled="dialog.saving" @click="closeExclude">취소</button>
          <button type="submit" class="insight-action solid" :disabled="dialog.saving">{{ dialog.saving ? '저장 중…' : dialog.error ? '다시 시도' : '추적 제외' }}</button>
        </div>
      </form>
    </div>
  </section>
</template>
