<script setup>
import vTableViewport from '../../prototype/table-viewport.js'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { reasonChipClass } from '../format.js'
import { formatMoney, formatRoundedMoney } from '../../lib/decimal-display.js'
import { filteredInsightSignals, groupInsightEvidence, insightMonthState, insightStage as stage, selectedInsightSignal } from '../source/insight-presentation.js'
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
const STAGE = { WAITING: { label: '확인 대기', tone: 'mute' }, PARTIAL: { label: '일부만 반영', tone: 'wait' }, OVERDUE: { label: '미반영', tone: 'bad' }, DONE: { label: '반영 완료', tone: 'ok' } }
const DETAIL = { OPPOSITE_OBSERVED: '같은 건인지 확인 필요', NEEDS_REVIEW: '자료 부족', NOT_NORMALIZED: '정상화 안 됨' }
const showHelp = ref(false)
const PERIODS = [{ key: '3m', label: '최근 3개월' }, { key: '6m', label: '최근 6개월' }, { key: '12m', label: '최근 1년' }]
const period = ref('6m')
const CUSTOM = Array.from({ length: 10 }, (_, index) => index + 2).filter(month => ![3, 6].includes(month))
const customMonths = computed({
  get: () => (/^\d+m$/.test(period.value) && !PERIODS.some(item => item.key === period.value) ? Number(period.value.slice(0, -1)) : ''),
  set: value => { if (value) period.value = `${value}m` },
})
const periodLabel = computed(() => PERIODS.find(item => item.key === period.value)?.label || `최근 ${period.value.slice(0, -1)}개월`)
const statusFilter = ref('ALL')
const FILTERS = [{ key: 'ALL', label: '진행 중' }, { key: 'WAITING', label: '확인 대기' }, { key: 'PARTIAL', label: '일부만 반영' }, { key: 'OVERDUE', label: '미반영' }, { key: 'DONE', label: '반영 완료' }]
const shown = computed(() => filteredInsightSignals(signals.value))
const doneCount = computed(() => countOf('DONE'))
const listed = computed(() => filteredInsightSignals(signals.value, statusFilter.value))
const tagCounts = computed(() => TAGS.map(item => ({ ...item, n: listed.value.filter(signal => lit(signal.chips).has(item.type)).length })))
const track = computed(() => detail.value?.track || null)
const evidence = computed(() => groupInsightEvidence(detail.value?.evidences))

/** 사람이 붙인 분류 키만 선택한다. Args: chips 저장 태그. Returns: 키 집합. Raises: 없음. Side Effects: 없음. */
function lit(chips) { return new Set((chips || []).map(item => item.type)) }
/** 저장 월의 짧은 표기만 만든다. Args: month YYYY-MM. Returns: 월 문구. Raises: 없음. Side Effects: 없음. */
function ym(month) { return month ? `${Number(month.slice(5))}월` : '' }
/** 저장 연월의 표기만 만든다. Args: month YYYY-MM. Returns: 연월 문구. Raises: 없음. Side Effects: 없음. */
function ymFull(month) { return month ? `${month.slice(2, 4)}년 ${Number(month.slice(5))}월` : '' }
/** 정확한 원금액은 유지하고 표시만 억원 두 자리로 반올림한다.
 * Args: value 원문 금액, options.sign 부호 표시. Returns: 금액 문구. Raises: 없음. Side Effects: 계산·판정 없음.
 */
function amount(value, { sign = false } = {}) {
  const formatted = formatRoundedMoney(value, 'HUNDRED_MILLION', 2)
  if (formatted === '—') return formatted
  const prefix = sign && !formatted.startsWith('-') && !/^0(?:\.0+)?$/.test(formatted) ? '+' : ''
  return `${prefix}${formatted}억`
}
/** 표시 반올림 전 원금액을 보존한다. Args: value 원문 금액. Returns: 원금액 안내. Raises: 없음. Side Effects: 없음. */
function amountTitle(value) { const formatted = formatMoney(value, 'KRW'); return formatted === '—' ? '자료 없음' : `원금액 ${formatted}원` }
/** 서버 상태에 해당하는 저장 건수를 센다. Args: key 상태 필터. Returns: 건수. Raises: 없음. Side Effects: 없음. */
function countOf(key) { return filteredInsightSignals(signals.value, key).length }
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
/** 필터 변경 후 실제 표시 목록 안에서만 상세를 유지한다.
 * Args: key 상태 필터. Returns: 없음. Raises: 없음. Side Effects: 필터·선택 변경, 필요한 상세 GET.
 */
function pickFilter(key) {
  if (!FILTERS.some(item => item.key === key)) return
  statusFilter.value = key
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
  statusFilter.value = stage(item.status) === 'DONE' ? 'DONE' : 'ALL'
  pendingSignalId.value = null; openSignal(id); return true
}
/** 기간의 저장 목록을 읽고 늦은 응답·완료 이력 선택을 분리한다.
 * Args: 없음. Returns: Promise<void>. Raises: 조회 오류는 현재 범위에서 표시.
 * Side Effects: 목록·첫 상세 GET만 수행하며 모델을 재실행하지 않는다.
 */
async function load() {
  const generation = ++listGeneration
  statusFilter.value = 'ALL'; listError.value = ''; signals.value = null; clearDetail()
  try { const list = await source.signals(period.value); if (generation !== listGeneration) return; signals.value = list }
  catch (cause) { if (generation === listGeneration) listError.value = cause?.message || '불러오지 못했습니다.'; return }
  const wanted = pendingSignalId.value
  if (wanted && openPendingSignal(wanted)) return
  pendingSignalId.value = null
  const first = selectedInsightSignal(listed.value, null)
  if (first) openSignal(first)
}
/** 화면 이탈 후 응답을 무효화한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 조회 세대만 증가한다. */
function dispose() { listGeneration++; clearDetail() }
onMounted(load)
watch(period, load)
watch(pendingSignalId, id => { if (id) openPendingSignal(id) })
onBeforeUnmount(dispose)
</script>

<template>
  <section class="page-stack insight-page viewport-screen" v-table-viewport="48" tabindex="0" aria-label="전사 인사이트 콘텐츠">
    <header class="page-heading"><h1>전사 소명 인사이트 <span class="ai-mark big">AI 에이전트</span></h1>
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
          <h2>추적 건 <b>{{ shown.length }}</b><small class="muted"> · 완료 이력 {{ doneCount }}건</small>
                        <button type="button" class="insight-help" :aria-expanded="showHelp" aria-label="상태 설명" @click="showHelp = !showHelp">i</button></h2>
          <div class="insight-filter" role="group" aria-label="상태로 거르기">
            <button v-for="f in FILTERS" :key="f.key" type="button" :class="['st-' + (f.key === 'ALL' ? 'all' : STAGE[f.key].tone), { on: statusFilter === f.key }]" :aria-pressed="statusFilter === f.key"
              @click="pickFilter(f.key)">{{ f.label }} <b>{{ countOf(f.key) }}</b></button>
          </div>
          <div v-if="showHelp" class="insight-helpbox" role="note">
            <p><b>확인 대기</b> 아직 판단할 수 없어요. 약속한 달이 확정 전이거나, 들어온 금액이 그 약속분인지 확인이 필요하거나, 확정 자료가 없을 때예요.</p>
            <p><b>일부만 반영</b> 현재 기준에서 일부 차이 감소가 확인됐고 추가 확인할 차이가 남아 있어요.</p>
            <p><b>미반영</b> 대상 월의 확정 자료에서 소명 내용의 반영을 확인하지 못했어요.</p>
            <p class="muted">반영이 확인된 건은 진행 목록에서 제외되며 반영 완료 필터에서 이력을 볼 수 있어요.</p>
          </div>
          <div class="insight-tagcount" aria-label="분류별 건수"><span v-for="t in tagCounts" :key="t.type" class="insight-chip sm" :class="[reasonChipClass(t.type), { dim: !t.n }]">{{ t.name }} {{ t.n }}</span></div>
        </header>
        <p v-if="!listed.length" class="muted">{{ statusFilter === 'ALL' && doneCount ? '진행 중인 건이 없습니다. 반영 완료 필터에서 이력을 확인할 수 있어요.' : '이 상태인 건이 없어요.' }}</p>
        <button v-for="signal in listed" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><span class="insight-status" :class="'st-' + STAGE[stage(signal.status)].tone">{{ STAGE[stage(signal.status)].label }}</span>
            <small v-if="DETAIL[signal.status]">{{ DETAIL[signal.status] }}</small>
            <b>{{ signal.impact ? amount(signal.impact.amountWon, { sign: true }) : '' }}</b></span>
          <strong>{{ signal.title.replace(/\s*(대상 월 확정 전이라 확인 대기|확인 필요|반영 확인|정상화 확인|일부만 반영됐어요|대상 월에 반영되지 않았어요|정상화되지 않았어요|반대 방향 차이 관찰 · 같은 건인지 확인 필요)$/, '') }}</strong>
          <small>{{ signal.orgSummary }}</small>
          <span class="insight-tagrow"><span v-for="t in TAGS.filter(t => lit(signal.chips).has(t.type))" :key="t.type" class="insight-chip sm" :class="reasonChipClass(t.type)">{{ t.name }}</span></span>
        </button>
      </section>

      <article class="card insight-detail" aria-live="polite">
        <p v-if="detailError" class="error" role="alert">{{ detailError }}</p>
        <p v-else-if="loadingDetail && !detail" class="muted">불러오는 중입니다…</p>
        <template v-else-if="detail">
          <header class="insight-dhead">
            <span class="insight-dstate"><span class="insight-status big" :class="'st-' + STAGE[stage(detail.status)].tone">{{ STAGE[stage(detail.status)].label }}</span>
              <small v-if="DETAIL[detail.status]">{{ DETAIL[detail.status] }}</small></span>
            <h2>{{ track?.claim?.reason ? `“${track.claim.reason}”` : detail.title }}</h2>
          </header>
          <div class="insight-tagrow" aria-label="보고서 분류(사람이 분류한 것만 강조)">
            <span v-for="t in TAGS" :key="t.type" class="insight-chip" :class="[reasonChipClass(t.type), { dim: !lit(detail.chips).has(t.type) }]">{{ t.name }}</span>
            <small v-if="!detail.chips.length" class="muted">보고서에서 아직 분류하지 않은 소명이에요</small>
          </div>

          <dl class="insight-meta">
            <div><dt>관련 사업부</dt><dd>{{ detail.relatedOrgs.map(o => o.name).join(' · ') }}</dd></div>
            <div><dt>항목</dt><dd>{{ detail.itemPath || track?.item }}</dd></div>
            <div><dt>기간</dt><dd>{{ track ? `${ymFull(track.claim.baseMonth)} → ${ymFull(track.claim.targetMonth)}` : detail.periodText }}</dd></div>
            <div><dt>{{ track ? '소명 월 계획 차이' : '전사 영향' }}</dt><dd :title="amountTitle(detail.companyImpact?.amountWon)">{{ detail.impact ? amount(detail.companyImpact.amountWon, { sign: true }) : '확정 전' }}</dd></div>
          </dl>

          <InsightTrackingSummary v-if="track" :track="track" :status="detail.status" />
          <p v-if="track" class="muted">최초 원문 인용: “{{ track.originClaim?.quote || track.claim.quote }}” · 소명 {{ track.originExplanationId }}</p>

          <details v-if="evidence.main.length + evidence.related.length" class="insight-evidence" open><summary>근거 소명 보기 <small class="muted">{{ evidence.main.length + evidence.related.length }}묶음</small></summary>
          <ol class="insight-timeline">
            <li v-for="e in evidence.main" :key="e.role + e.month + e.ids.join()" :class="e.role === 'ORIGIN' ? 'origin' : 'follow'">
              <div class="insight-tl-head"><span class="insight-role">{{ e.role === 'ORIGIN' ? '처음 소명' : '후속 답변' }}</span><b>{{ e.orgName }} · {{ ymFull(e.month) }}분</b>
                <span v-if="e.category" class="insight-chip sm" :class="reasonChipClass(TAG_BY_NAME[e.category])">{{ e.category }}</span>
                <small class="muted">소명 {{ e.ids.join(' · ') }}<template v-if="e.similarity != null"> · 유사도 {{ e.similarity.toFixed(2) }}</template></small></div>
              <p>“{{ e.text }}”</p>
            </li>
            <li v-for="g in evidence.related" :key="g.key" class="related">
              <div class="insight-tl-head"><span class="insight-role">관련 원문</span><b>{{ g.orgName }} · {{ g.months.map(([m]) => ymFull(m) + '분').join(' · ') }}</b><small class="muted">소명 {{ g.ids.join(' · ') }}</small></div>
              <p>“{{ g.reason }}”</p>
              <details><summary>달별 원문 보기</summary><ul><li v-for="[m, text] in g.months" :key="m"><b>{{ ymFull(m) }}분</b> {{ text }}</li></ul></details>
            </li>
          </ol>
          <details v-if="track?.followups?.length" class="insight-cands"><summary>후속 답변 후보 {{ track.followups.length }}건 · AI 판정 결과</summary>
            <ul><li v-for="f in track.followups" :key="f.explanationId">소명 {{ f.explanationId }} · {{ ymFull(f.month) }}분 · 유사도 {{ f.similarity ?? '—' }} · {{ { same: '같은 건', different: '다른 건', unsure: '판단 어려움' }[f.result] || f.result }}{{ f.verified ? '' : ' (검증 실패)' }}</li></ul></details>

          </details>
          <template v-if="track">
            <h3 class="insight-sub">조직·항목 월별 추이 <small class="muted">계획 대비 차이 · 확정 버전 기준</small></h3>
            <p class="muted">월별 표는 확정 자료와 차이 누계를 보여 줍니다. 과거 각 월 당시의 반영 판정을 재구성하지 않습니다.</p>
            <div class="table-scroll"><table class="insight-trend"><thead><tr><th>월</th><th class="number">계획</th><th class="number">실적</th><th class="number">차이</th><th class="number">누계</th><th>자료 상태</th><th>근거 숫자</th></tr></thead>
              <tbody><tr v-for="m in track.months" :key="m.month" :class="{ target: m.month === track.claim.targetMonth, pending: m.state !== 'CONFIRMED' }">
                <td>{{ ymFull(m.month) }} </td>
                <td class="number" :title="amountTitle(m.plan)">{{ amount(m.plan) }}</td>
                <td class="number" :title="amountTitle(m.state === 'UNCONFIRMED' ? m.estimate : m.actual)">{{ m.state === 'UNCONFIRMED' ? amount(m.estimate) : amount(m.actual) }}<small v-if="m.state === 'UNCONFIRMED'" class="muted"> 추정</small></td>
                <td class="number" :title="amountTitle(m.diff)">{{ amount(m.diff, { sign: true }) }}<small v-if="m.belowThreshold" class="muted"> (Gap 기준 미만)</small></td>
                <td class="number" :title="amountTitle(m.cumulative)">{{ amount(m.cumulative, { sign: true }) }}</td>
                <td><span class="insight-mnote">{{ insightMonthState(m) }}</span></td>
                <td><small>{{ m.state === 'CONFIRMED' ? `${ym(m.month)} 확정 v.${String(m.masterSeq).padStart(2, '0')} · master ${m.masterId}` : m.state === 'MISSING' ? '확정 자료 없음' : '아직 확정 전' }}</small></td>
              </tr></tbody></table></div>
          </template>

          <h3 class="insight-sub"><span class="ai-mark">AI</span> {{ detail.explanationSource === 'ai' ? 'AI 요약' : '확인한 내용 요약' }}</h3>
          <p class="insight-aibox">{{ detail.aiExplanation }}</p>

          <section v-if="track" class="insight-draft">
            <small>다음 소명 요청 때 쓸 질문 초안 · 자동으로 보내지 않아요</small>
            <p>{{ track.questionDraft }}</p>
            <button type="button" class="ai-link" @click="emit('navigate', 'monthly')">월간 시트에서 열기 →</button>
          </section>
        </template>
      </article>
    </div>
  </section>
</template>
