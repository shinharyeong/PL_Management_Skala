<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { REASON_BY_SIGNAL, formatEok, impactText, reasonChipClass } from '../format.js'
import '../insight.css'

/** 03-2 전사 소명 인사이트(기존 앱의 새 메뉴): 왼쪽 신호 카드, 오른쪽 선택한 신호 상세. 숫자·문장·이름은 모두 데이터에서 받는다.
 * 태그는 보고서 4단계(소명 분류)의 분류함 4종(월정액 추정 Gap · 이연 효과 · 일시적 효과 · 기타 과추정 등)과 같다.
 * 아래 "분류된 소명 확인 현황"은 실제 DB의 분류 결과와 확인 상태(소명과 다름 · 소명대로 · 확인 대기)를 그대로 보여 준다.
 * Emits: navigate(화면 이름) — "사업부별로 보기"는 월간 시트 관리로 보낸다(조직별 Gap 은 거기서 연다). */
const emit = defineEmits(['navigate'])
const signals = ref(null), listError = ref('')
const currentId = ref(null), detail = ref(null), detailError = ref(''), loadingDetail = ref(false)

async function openSignal(id) {
  currentId.value = id; detailError.value = ''; loadingDetail.value = true
  try { const value = await source.signal(id); if (currentId.value === id) detail.value = value }
  catch (cause) { if (currentId.value === id) { detail.value = null; detailError.value = cause?.message || '불러오지 못했습니다.' } }
  finally { if (currentId.value === id) loadingDetail.value = false }
}
/** 기간(Figma 03-2): 최근 3개월 · 최근 6개월 · 올해 전체. 고르면 그 기간의 신호를 서버에서 다시 받는다(서버가 저장한 값). */
const PERIODS = [{ key: '3m', label: '최근 3개월' }, { key: '6m', label: '최근 6개월' }, { key: 'year', label: '올해 전체' }]
const period = ref('6m')
/** 직접 선택: 최근 2~11개월. 3·6개월·올해 전체는 위 버튼. 서버에는 '4m' 같은 키로 보낸다(저장된 기간 중에서만 답한다). */
const CUSTOM = Array.from({ length: 10 }, (_, i) => i + 2)
const customMonths = computed({
  get: () => (/^\d+m$/.test(period.value) && !['3m', '6m'].includes(period.value) ? Number(period.value.slice(0, -1)) : ''),
  set: n => { if (n) period.value = `${n}m` },
})
const periodLabel = computed(() => PERIODS.find(p => p.key === period.value)?.label || `최근 ${period.value.slice(0, -1)}개월`)
/** 태그 4종 = 보고서 4단계 분류함. 분류한 소명이 이후 달 숫자에서 소명대로 흘러갔는지 확인한다(기타는 확인 안 함). */
const TAGS = [
  { type: 'RECURRING', name: '월정액 추정 Gap', rule: '매월 이어진다고 한 차이가 이후 달에도 이어지는지' },
  { type: 'DEFERRAL', name: '이연 효과', rule: '다른 달로 넘어간 금액이 그 달에 반영됐는지' },
  { type: 'TEMPORARY', name: '일시적 효과', rule: '한 번뿐이라 한 차이가 이후 달에 사라졌는지' },
  { type: 'OTHER', name: '기타 과추정 등', rule: '위에 안 맞는 소명이라 확인하지 않아요' },
]
const STATUS = { SIGNAL: { label: '소명과 다름', tone: 'bad' }, KEPT: { label: '소명대로', tone: 'ok' }, WAITING: { label: '확인 대기', tone: 'wait' },
  NO_BASE: { label: '비교 금액 없음', tone: 'mute' }, SKIPPED: { label: '확인 안 함', tone: 'mute' } }
const checks = ref([]), activeTag = ref('')
const tagOf = signal => REASON_BY_SIGNAL[signal.signalType] || ''
const tagName = type => TAGS.find(t => t.type === type)?.name || ''
const classifiedCount = type => checks.value.filter(c => c.reason === type).length
const signalCount = type => (signals.value || []).filter(s => tagOf(s) === type).length
const shownSignals = computed(() => (signals.value || []).filter(s => !activeTag.value || tagOf(s) === activeTag.value))
const shownChecks = computed(() => checks.value.filter(c => !activeTag.value || c.reason === activeTag.value))
const statusCount = key => checks.value.filter(c => c.status === key).length
const toggleTag = type => { activeTag.value = activeTag.value === type ? '' : type }
async function load() {
  listError.value = ''; signals.value = null; detail.value = null; currentId.value = null; detailError.value = ''
  const mine = period.value
  try {
    const [list, rows] = await Promise.all([source.signals(mine), source.checks(mine)])
    if (mine !== period.value) return
    signals.value = list; checks.value = rows
  } catch (cause) { listError.value = cause?.message || '불러오지 못했습니다.'; return }
  const wanted = pendingSignalId.value
  pendingSignalId.value = null
  const first = signals.value.find(s => s.id === wanted)?.id || signals.value[0]?.id
  if (first) openSignal(first)
}
onMounted(load)
watch(period, load)
watch(pendingSignalId, id => { if (id && signals.value?.some(s => s.id === id)) { pendingSignalId.value = null; openSignal(id) } })
</script>

<template>
  <section class="page-stack insight-page">
    <header class="page-heading"><h1>전사 소명 인사이트 <span class="ai-mark big">AI 에이전트</span></h1>
      <p>보고서 4단계에서 분류한 소명이 이후 달 숫자에서 소명대로 흘러갔는지 확인해요.</p>
      <div class="insight-seg" role="group" aria-label="기간 선택"><button v-for="p in PERIODS" :key="p.key" type="button" :class="{ on: period === p.key }" :aria-pressed="period === p.key" @click="period = p.key">{{ p.label }}</button>
        <select class="insight-custom" :class="{ on: customMonths }" aria-label="기간 직접 선택 (최근 N개월)" v-model="customMonths"><option value="">직접 선택</option><option v-for="n in CUSTOM" :key="n" :value="n">최근 {{ n }}개월</option></select></div></header>

    <div class="insight-tags" role="group" aria-label="소명 분류 4종(보고서 4단계)">
      <button v-for="t in TAGS" :key="t.type" type="button" class="insight-tag" :class="['tag-' + t.type.toLowerCase(), { on: activeTag === t.type }]" :aria-pressed="activeTag === t.type" @click="toggleTag(t.type)">
        <span class="insight-chip" :class="reasonChipClass(t.type)">{{ t.name }}</span>
        <span class="insight-tag-num"><b>{{ signalCount(t.type) }}</b><small>신호</small><span class="insight-tag-sep" aria-hidden="true">/</span><b>{{ classifiedCount(t.type) }}</b><small>분류</small></span>
        <small class="insight-tag-rule">{{ t.rule }}</small>
      </button>
    </div>

    <p v-if="listError" class="error" role="alert">{{ listError }}</p>
    <p v-else-if="!signals" class="muted">불러오는 중입니다…</p>
    <template v-else>
    <div v-if="shownSignals.length" class="insight-grid">
      <section class="card insight-list" aria-label="전사 신호">
        <h2>{{ periodLabel }} 전사 신호 <small class="muted">{{ shownSignals.length }}건</small></h2>
        <button v-for="(signal, i) in shownSignals" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><small>신호 {{ i + 1 }}</small><span v-if="tagOf(signal)" class="insight-chip" :class="reasonChipClass(tagOf(signal))">{{ tagName(tagOf(signal)) }}</span>
            <b>{{ impactText(signal.impact) }}</b></span>
          <strong>{{ signal.title }}</strong><small>{{ signal.orgSummary }}</small>
        </button>
      </section>

      <article class="card insight-detail" aria-live="polite">
        <p v-if="detailError" class="error" role="alert">{{ detailError }}</p>
        <p v-else-if="loadingDetail && !detail" class="muted">불러오는 중입니다…</p>
        <template v-else-if="detail">
          <header class="insight-dhead"><h2>{{ detail.title }}</h2>
            <span v-if="tagOf(detail)" class="insight-chip big" :class="reasonChipClass(tagOf(detail))">{{ tagName(tagOf(detail)) }}</span></header>
          <dl class="insight-meta">
            <div><dt>관련 사업부</dt><dd>{{ detail.relatedOrgs.map(o => o.name).join(' · ') }} ({{ detail.relatedOrgs.length }}곳)</dd></div>
            <div><dt>항목</dt><dd>{{ detail.itemPath }}</dd></div>
            <div><dt>기간</dt><dd>{{ detail.periodText }}</dd></div>
            <div><dt>전사 영향</dt><dd>{{ detail.companyImpact.label }} {{ formatEok(detail.companyImpact.amountWon, { sign: true }) }}</dd></div>
          </dl>

          <h3 class="insight-sub">{{ detail.trend.caption }}</h3>
          <div class="table-scroll"><table><thead><tr><th>항목</th><th v-for="m in detail.trend.months" :key="m" class="number">{{ m }}</th><th>변화</th></tr></thead>
            <tbody><tr v-for="r in detail.trend.rows" :key="r.label"><th scope="row">{{ r.label }}</th><td v-for="(v, i) in r.values" :key="i" class="number">{{ formatEok(v, { sign: true }) }}</td><td>{{ r.note }}</td></tr></tbody></table></div>

          <h3 class="insight-sub"><span class="ai-mark">AI</span> 소명 글을 읽고 묶었어요</h3>
          <p class="insight-aibox">{{ detail.aiExplanation }}</p>

          <h3 class="insight-sub">사업부별로 보기</h3>
          <div class="table-scroll"><table><thead><tr><th>사업부</th><th>매달 적힌 사유</th><th class="number">기준 대비</th><th>매출 추정</th><th><span class="sr-only">이동</span></th></tr></thead>
            <tbody><tr v-for="r in detail.orgRows" :key="r.orgId"><th scope="row">{{ r.orgName }}</th><td>{{ r.reasonText }}</td><td class="number">{{ formatEok(r.deltaWon, { sign: true }) }}</td><td>{{ r.revenueText }}</td>
              <td><button type="button" class="ai-link" @click="emit('navigate', 'monthly')">사업부별로 보기 →</button></td></tr></tbody></table></div>

          <h3 class="insight-sub">근거가 된 소명</h3>
          <ul class="insight-evid"><li v-for="(e, i) in detail.evidences" :key="i"><b>{{ e.orgName }} · {{ e.month }}</b> “{{ e.text }}”</li></ul>
        </template>
      </article>
    </div>
    <section v-else class="card insight-empty" aria-live="polite">
      <strong>{{ periodLabel }}에는 소명과 다르게 흐른 항목이 없어요.</strong>
      <p>분류된 소명 {{ checks.length }}건 중 소명대로 {{ statusCount('KEPT') }}건 · 확인 대기 {{ statusCount('WAITING') }}건{{ statusCount('NO_BASE') ? ` · 비교 금액 없음 ${statusCount('NO_BASE')}건` : '' }}이에요. 다음 달 실적이 확정되면 다시 확인해요.</p>
    </section>

    <section class="card insight-checks" aria-label="분류된 소명 확인 현황">
      <header class="insight-checks-head"><h2>분류된 소명 확인 현황</h2><small class="muted">보고서 4단계에서 분류한 소명 {{ shownChecks.length }}건{{ activeTag ? ` · ${tagName(activeTag)}만` : '' }}</small></header>
      <div v-if="shownChecks.length" class="table-scroll"><table>
        <thead><tr><th>분류</th><th>사업부 · 항목</th><th>소명 월</th><th>소명 글</th><th class="number">Gap</th><th>확인 결과</th></tr></thead>
        <tbody><tr v-for="c in shownChecks" :key="c.id">
          <td><span class="insight-chip" :class="reasonChipClass(c.reason)">{{ c.category }}</span></td>
          <td><b>{{ c.orgName }}</b> · {{ c.item }}</td><td>{{ c.month }}</td><td class="insight-answer">{{ c.answer }}</td>
          <td class="number">{{ formatEok(c.gapWon, { sign: true }) }}</td>
          <td><span class="insight-status" :class="'st-' + (STATUS[c.status]?.tone || 'mute')">{{ STATUS[c.status]?.label || c.status }}</span></td>
        </tr></tbody></table></div>
      <p v-else class="muted">이 기간에 분류된 소명이 없어요. 보고서 생성 4단계에서 소명을 분류함에 끌어 놓으면 여기에 나타나요.</p>
    </section>
    </template>
  </section>
</template>
