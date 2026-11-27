<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { formatEok, impactText, reasonChipClass, visibleReasonChips } from '../format.js'
import '../insight.css'

/** 03-2 전사 소명 인사이트(기존 앱의 새 메뉴): 왼쪽 신호 카드, 오른쪽 선택한 신호 상세. 숫자·문장·이름은 모두 데이터에서 받는다.
 * 칩은 서버가 준 사유 유형(이연 효과 / 일시적 효과)만 그린다. 분류가 없으면 칩이 없다.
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
/** 신호 4가지 기준 = 보고서 4단계의 소명 분류 4종. 분류한 소명이 이후 달 데이터에서 지켜졌는지 확인한다. check=false 는 확인하지 않는 분류. */
const SIGNAL_KINDS = [
  { type: 'RECURRING_CHECK', name: '월정액 추정 Gap', rule: '매월 반복된다고 했는데 이후 달에 차이가 사라졌거나 크게 달라짐', check: true },
  { type: 'DEFERRAL_CHECK', name: '이연 효과', rule: '다른 달로 넘어간다고 했는데 이후 달에 반대 방향 반영이 없음', check: true },
  { type: 'TEMPORARY_CHECK', name: '일시적 효과', rule: '한 번으로 끝난다고 했는데 이후 달에도 같은 방향 차이가 남음', check: true },
  { type: 'OTHER', name: '기타 과추정 등', rule: '위에 안 맞는 소명(분류 안 한 소명 포함)은 확인하지 않아요', check: false },
]
const kindOf = type => SIGNAL_KINDS.find(k => k.type === type)
const kindCount = type => (signals.value || []).filter(s => s.signalType === type).length
async function load() {
  listError.value = ''; signals.value = null; detail.value = null; currentId.value = null; detailError.value = ''
  const mine = period.value
  try { const list = await source.signals(mine); if (mine !== period.value) return; signals.value = list } catch (cause) { listError.value = cause?.message || '불러오지 못했습니다.'; return }
  const wanted = pendingSignalId.value
  pendingSignalId.value = null
  const first = signals.value.find(s => s.id === wanted)?.id || signals.value[0]?.id
  if (first) openSignal(first)
}
onMounted(load)
watch(period, load)
watch(pendingSignalId, id => { if (id && signals.value?.some(s => s.id === id)) { pendingSignalId.value = null; openSignal(id) } })
const byKeyboard = computed(() => signals.value || [])
</script>

<template>
  <section class="page-stack insight-page">
    <header class="page-heading"><h1>전사 소명 인사이트 <span class="ai-mark big">AI 에이전트</span></h1><p>여러 달 · 여러 사업부의 소명을 원인별로 묶어서 보여줘요.</p>
      <div class="insight-seg" role="group" aria-label="기간 선택"><button v-for="p in PERIODS" :key="p.key" type="button" :class="{ on: period === p.key }" :aria-pressed="period === p.key" @click="period = p.key">{{ p.label }}</button>
        <select class="insight-custom" :class="{ on: customMonths }" aria-label="기간 직접 선택 (최근 N개월)" v-model="customMonths"><option value="">직접 선택</option><option v-for="n in CUSTOM" :key="n" :value="n">최근 {{ n }}개월</option></select></div></header>
    <ul class="insight-kinds" aria-label="소명 분류 4가지 기준"><li v-for="k in SIGNAL_KINDS" :key="k.type" :class="{ off: !k.check }"><b>{{ k.name }}<em v-if="k.check"> {{ kindCount(k.type) }}건</em></b><span>{{ k.rule }}</span></li></ul>
    <p v-if="listError" class="error" role="alert">{{ listError }}</p>
    <p v-else-if="!signals" class="muted">불러오는 중입니다…</p>
    <div v-else class="insight-grid">
      <section class="card insight-list" aria-label="전사 신호">
        <h2>{{ periodLabel }} 전사 신호</h2>
        <button v-for="(signal, i) in byKeyboard" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><small>신호 {{ i + 1 }}</small><span v-if="kindOf(signal.signalType)" class="insight-kind">{{ kindOf(signal.signalType).name }}</span>
            <span v-for="chip in visibleReasonChips(signal.chips)" :key="chip.type" class="insight-chip" :class="reasonChipClass(chip.type)">{{ chip.label }}</span>
            <b>{{ impactText(signal.impact) }}</b></span>
          <strong>{{ signal.title }}</strong><small>{{ signal.orgSummary }}</small>
        </button>
        <p v-if="!signals.length" class="muted">이 기간에는 전사 신호가 없어요.</p>
      </section>

      <article class="card insight-detail" aria-live="polite">
        <p v-if="detailError" class="error" role="alert">{{ detailError }}</p>
        <p v-else-if="loadingDetail && !detail" class="muted">불러오는 중입니다…</p>
        <template v-else-if="detail">
          <header class="insight-dhead"><h2>{{ detail.title }}</h2>
            <span v-for="chip in visibleReasonChips(detail.chips)" :key="chip.type" class="insight-chip" :class="reasonChipClass(chip.type)">{{ chip.label }}</span></header>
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
  </section>
</template>
