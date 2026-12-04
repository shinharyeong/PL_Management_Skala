<script setup>
import vTableViewport from '../../app/table-viewport.js'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { helperTarget, helperTargetFresh, settleHelperTarget } from '../../app/helper-target.js'
import { reasonChipClass } from '../format.js'
import {
  INSIGHT_STAGE as STAGE, amountState, filteredInsightSignals, insightAmount as amount, insightAmountTitle as amountTitle, insightCardAmount, insightCategory as category,
  insightEvidenceList, insightEvidenceRole, insightListOf, insightMonthState, insightPeriodLine, insightReason, isInsightExcluded as excluded,
  parseSignalSummary, readableMonths, selectedInsightSignal,
} from '../source/insight-presentation.js'
import InsightTrackingSummary from './InsightTrackingSummary.vue'
import '../insight.css'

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
const period = ref('6m')
const CUSTOM = Array.from({ length: 10 }, (_, index) => index + 2).filter(month => ![3, 6].includes(month))
const customMonths = computed({
  get: () => (/^\d+m$/.test(period.value) && !PERIODS.some(item => item.key === period.value) ? Number(period.value.slice(0, -1)) : ''),
  set: value => { if (value) period.value = `${value}m` },
})
const periodLabel = computed(() => PERIODS.find(item => item.key === period.value)?.label || `최근 ${period.value.slice(0, -1)}개월`)
const mode = ref('active'), statusFilter = ref('ALL')
const MODES = [{ key: 'active', label: '추적 중' }, { key: 'history', label: '처리 이력' }]
/** 처리 이력만 완료·제외를 나눠 찾는 드롭다운을 둔다(추적 중은 현재 탭의 건을 모두 보여 준다). */
const HISTORY_FILTERS = [{ key: 'ALL', label: '전체' }, { key: 'DONE', label: '확인 완료' }, { key: 'EXCLUDED', label: '추적 제외' }]
const listed = computed(() => filteredInsightSignals(signals.value, statusFilter.value, mode.value))
const track = computed(() => detail.value?.track || null)
const evidence = computed(() => insightEvidenceList(detail.value?.evidences))
/** AI가 확정 숫자와 소명 원문만으로 쓴 설명 문장(AI 호출이 성공했을 때만 보인다. 실패해 코드 문장으로 대신한 것은 판정 이유와 겹쳐 숨긴다). */
const aiNote = computed(() => (detail.value?.explanationSource === 'ai' && detail.value.aiExplanation ? readableMonths(detail.value.aiExplanation) : ''))
const reason = computed(() => (detail.value ? insightReason(detail.value) : ''))
const periodLine = computed(() => (track.value ? insightPeriodLine(track.value.claim, track.value.originClaim) : ''))
/** 제외한 건이 마지막으로 받은 시스템 판정(근거 영역에서만 보여 준다). Args: 없음. Returns: 이름·이유 또는 null. Raises: 없음. Side Effects: 없음. */
const lastSystemJudgement = computed(() => (detail.value && excluded(detail.value) ? { label: STAGE[category({ status: detail.value.status })].label, reason: insightReason({ ...detail.value, decision: null }) } : null))
/** 확인 필요일 때만 담당자 질문 초안을 보인다(기존 초안 값이 있을 때). */
const showDraft = computed(() => !!detail.value && !excluded(detail.value) && category({ status: detail.value.status }) === 'REVIEW' && !!track.value?.questionDraft?.trim())

/** 사람이 붙인 분류 키만 선택한다. Args: chips 저장 태그. Returns: 키 집합. Raises: 없음. Side Effects: 없음. */
function lit(chips) { return new Set((chips || []).map(item => item.type)) }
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
  mode.value = 'active'; statusFilter.value = 'ALL'; toast.value = null; listError.value = ''; signals.value = null; clearDetail()
  try { const list = await source.signals(period.value); if (generation !== listGeneration) return; signals.value = list }
  catch (cause) { if (generation === listGeneration) listError.value = cause?.message || '불러오지 못했습니다.'; return }
  const wanted = pendingSignalId.value
  if (wanted && openPendingSignal(wanted)) return
  if (applyHelperTarget()) return
  pendingSignalId.value = null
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
  <section class="page-stack insight-page viewport-screen" v-table-viewport="48" tabindex="0" aria-label="AI 소명 추적 에이전트 콘텐츠">
    <header class="page-heading"><h1>AI 소명 추적 에이전트</h1>
      <p>소명에서 말한 내용과 이후 확정 실적의 계획 차이를 함께 확인해요.</p>
      <div class="insight-seg" role="group" aria-label="기간 선택"><button v-for="p in PERIODS" :key="p.key" type="button" :class="{ on: period === p.key }" :aria-pressed="period === p.key" @click="period = p.key">{{ p.label }}</button>
        <select class="insight-custom" :class="{ on: customMonths }" aria-label="기간 직접 선택 (최근 N개월)" v-model="customMonths"><option value="">직접 선택</option><option v-for="n in CUSTOM" :key="n" :value="n">최근 {{ n }}개월</option></select></div></header>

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
            <span class="insight-tip" @mouseenter="showHelp = true" @mouseleave="showHelp = false" @focusin="showHelp = true" @focusout="showHelp = false" @keydown.esc="showHelp = false">
              <button type="button" class="insight-help" data-helper-target="insights-help" aria-label="상태 설명" aria-describedby="insight-status-help">i</button>
              <span v-show="showHelp" id="insight-status-help" class="insight-helpbox" role="tooltip">
                <span><b>확인 필요</b> 일부만 반영됐거나, 반영 근거가 부족해 담당자가 봐야 하는 건이에요(추적 중).</span>
                <span><b>진행 중</b> 예정한 달의 실적이 확정되면 시스템이 다시 확인할 건이에요(추적 중).</span>
                <span><b>확인 완료</b> 소명대로 반영되거나 정상화된 것을 시스템이 확정 자료로 확인했어요(처리 이력).</span>
                <span><b>추적 제외</b> 담당자가 직접 추적을 끝낸 건이에요. 상세에서 메모 확인과 다시 추적이 가능해요(처리 이력).</span>
              </span>
            </span></h2>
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
        <p v-if="!listed.length" class="muted">{{ mode === 'active' ? (countOf('ALL', 'history') ? '추적 중인 건이 없습니다. 처리 이력에서 확인 완료·추적 제외한 건을 볼 수 있어요.' : '추적 중인 건이 없어요.') : '이 종류의 처리 이력이 없어요.' }}</p>
        <button v-for="signal in listed" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><span class="insight-status" :class="'st-' + STAGE[category(signal)].tone">{{ STAGE[category(signal)].label }}</span></span>
          <strong>{{ signal.title.replace(/\s*(대상 월 확정 전이라 확인 대기|확인 필요|반영 확인|정상화 확인|일부만 반영됐어요|대상 월에 반영되지 않았어요|정상화되지 않았어요|반대 방향 차이 관찰 · 같은 건인지 확인 필요)$/, '') }}</strong>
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
              <h2>{{ track?.claim?.reason ? `“${track.claim.reason}”` : detail.title }}</h2>
              <button v-if="excluded(detail)" type="button" class="insight-action" data-helper-target="insights-action" :disabled="resumingNow" @click="resume">추적 재개</button>
              <button v-else-if="stageOf(detail) !== 'DONE'" type="button" class="insight-action" data-helper-target="insights-action" @click="openExclude">추적 제외</button>
            </div>
            <p class="insight-reason">{{ reason }}</p>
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

          <aside v-if="aiNote" class="insight-ainote" aria-label="AI 설명"><span class="ai-mark">AI</span><p>{{ aiNote }}</p></aside>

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
                  <small class="muted">소명 {{ e.explanationId }}<template v-if="e.role === 'FOLLOWUP' && e.similarity != null"> · 유사도 {{ e.similarity.toFixed(2) }}</template></small></div>
                <p>“{{ e.text }}”</p>
              </li>
            </ol>
          </section>

          <template v-if="track">
            <h3 class="insight-sub">조직·항목 월별 추이 <small class="muted">계획 대비 차이 · 확정 버전 기준</small></h3>
            <p class="muted">월별 표는 확정 자료와 차이 누계를 보여 줍니다. 과거 각 월 당시의 반영 판정을 재구성하지 않습니다.</p>
            <div class="table-scroll"><table class="insight-trend"><thead><tr><th>월</th><th class="number">계획</th><th class="number">실적</th><th class="number">차이</th><th class="number">누계</th><th>자료 상태</th></tr></thead>
              <tbody><tr v-for="m in track.months" :key="m.month" :class="{ target: m.month === track.claim.targetMonth, pending: m.state !== 'CONFIRMED' }">
                <td>{{ ymFull(m.month) }} </td>
                <td class="number" :title="amountTitle(m.plan)">{{ amount(m.plan) }}</td>
                <td class="number" :title="amountTitle(m.state === 'UNCONFIRMED' ? m.estimate : m.actual)">{{ m.state === 'UNCONFIRMED' ? amount(m.estimate) : amount(m.actual) }}<small v-if="m.state === 'UNCONFIRMED'" class="muted"> 추정</small></td>
                <td class="number" :title="amountTitle(m.diff)">{{ amount(m.diff, { sign: true }) }}<small v-if="m.belowThreshold" class="muted"> (Gap 기준 미만)</small></td>
                <td class="number" :title="amountTitle(m.cumulative)">{{ amount(m.cumulative, { sign: true }) }}</td>
                <td><span class="insight-mnote">{{ insightMonthState(m) }}</span></td>
              </tr></tbody></table></div>
            <details class="insight-sources"><summary>숫자 출처(확정 버전) 보기</summary>
              <ul><li v-for="m in track.months" :key="m.month">{{ ymFull(m.month) }} · {{ m.state === 'CONFIRMED' ? `확정 v.${String(m.masterSeq).padStart(2, '0')} · master ${m.masterId}` : m.state === 'MISSING' ? '확정 자료 없음' : '아직 확정 전(추정 참고)' }}</li></ul></details>
          </template>

          <section v-if="showDraft" class="insight-draft">
            <small>다음 소명 요청 때 쓸 질문 초안 · 자동으로 보내지 않아요</small>
            <p>{{ track.questionDraft }}</p>
          </section>
          <div v-if="track" class="insight-open"><button type="button" class="ai-link" @click="emit('navigate', 'monthly')">월간 시트에서 열기</button></div>

          <details v-if="detail.decisions?.length" class="insight-decisions"><summary>담당자 처리 기록 {{ detail.decisions.length }}건</summary>
            <ol><li v-for="(d, i) in detail.decisions" :key="i">{{ when(d.decidedAt) }} · {{ d.decidedBy }} · {{ d.action === 'EXCLUDE' ? '추적 제외' : '추적 재개' }}<template v-if="d.memo"> · {{ d.memo }}</template></li></ol></details>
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
