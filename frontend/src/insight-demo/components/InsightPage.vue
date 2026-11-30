<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { formatEok, reasonChipClass } from '../format.js'
import '../insight.css'

/** 전사 소명 인사이트: 소명에서 말한 주장(이연·정상화)이 이후 확정 실적과 누계에 어떻게 나타났는지 추적한 결과.
 * 데이터는 분석 실행(마스터 확정 → AI 추적)이 저장한 결과만 읽는다. 기간 필터는 같은 추적 이력을 거를 뿐 AI 를 다시 부르지 않는다.
 * 태그 4종(보고서 4단계 분류함)은 항상 보이고, 근거 소명에 사람이 붙인 분류만 강조한다(미분류를 '기타'로 만들지 않음).
 * Emits: navigate(화면 이름) — "월간 시트에서 보기"는 월간 시트 관리로 보낸다. */
const emit = defineEmits(['navigate'])
const signals = ref(null), listError = ref('')
const currentId = ref(null), detail = ref(null), detailError = ref(''), loadingDetail = ref(false)

const TAGS = [
  { type: 'RECURRING', name: '월정액 추정 Gap' }, { type: 'DEFERRAL', name: '이연 효과' },
  { type: 'TEMPORARY', name: '일시적 효과' }, { type: 'OTHER', name: '기타 과추정 등' },
]
const STATUS = {
  NOT_REFLECTED: { label: '반영 안 됨', tone: 'bad' }, NOT_NORMALIZED: { label: '정상화 안 됨', tone: 'bad' }, PARTIAL: { label: '일부 반영', tone: 'bad' },
  OPPOSITE_OBSERVED: { label: '반대 방향 관찰 · 확인 필요', tone: 'wait' }, NEEDS_REVIEW: { label: '확인 필요', tone: 'wait' },
  WAITING: { label: '확인 대기', tone: 'mute' }, REFLECTED: { label: '반영 확인', tone: 'ok' }, NORMALIZED: { label: '정상화 확인', tone: 'ok' },
}
const CLAIM = { DEFERRAL: '이연(다른 달로 넘어감)', NORMALIZE: '정상화(일시적)', OFFSET: '상쇄', ONE_OFF: '일회성', NONE: '주장 없음' }
const MONTH_STATE = { CONFIRMED: '확정', UNCONFIRMED: '미확정(추정 참고)', MISSING: '확정 자료 없음' }
const lit = chips => new Set((chips || []).map(c => c.type))

async function openSignal(id) {
  currentId.value = id; detailError.value = ''; loadingDetail.value = true
  try { const value = await source.signal(id); if (currentId.value === id) detail.value = value }
  catch (cause) { if (currentId.value === id) { detail.value = null; detailError.value = cause?.message || '불러오지 못했습니다.' } }
  finally { if (currentId.value === id) loadingDetail.value = false }
}
/** 기간: 최근 3개월 · 6개월 · 1년(12m). 직접 선택은 최근 2~11개월. 'year'(올해 전체)와 섞지 않는다. */
const PERIODS = [{ key: '3m', label: '최근 3개월' }, { key: '6m', label: '최근 6개월' }, { key: '12m', label: '최근 1년' }]
const period = ref('6m')
const CUSTOM = Array.from({ length: 10 }, (_, i) => i + 2).filter(n => ![3, 6].includes(n))
const customMonths = computed({
  get: () => (/^\d+m$/.test(period.value) && !PERIODS.some(p => p.key === period.value) ? Number(period.value.slice(0, -1)) : ''),
  set: n => { if (n) period.value = `${n}m` },
})
const periodLabel = computed(() => PERIODS.find(p => p.key === period.value)?.label || `최근 ${period.value.slice(0, -1)}개월`)
const counts = computed(() => {
  const out = Object.fromEntries(TAGS.map(t => [t.type, 0]))
  for (const s of signals.value || []) for (const c of s.chips || []) if (c.type in out) out[c.type] += 1
  return out
})
const openCount = computed(() => (signals.value || []).filter(s => !['REFLECTED', 'NORMALIZED'].includes(s.status)).length)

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
const track = computed(() => detail.value?.track || null)
const versionText = v => `${v.month} 확정 v.${String(v.seq).padStart(2, '0')}`
/** 근거 소명: 역할·월·원문이 같은 소명(다른 마감에서 같은 내용을 다시 적은 경우)은 한 줄로 묶고 소명 ID 를 함께 보여 준다. */
const evidenceRows = computed(() => {
  const out = new Map()
  for (const e of detail.value?.evidences || []) {
    const key = `${e.role}|${e.orgName}|${e.month}|${e.text}`
    const row = out.get(key)
    if (row) { if (!row.ids.includes(e.explanationId)) row.ids.push(e.explanationId); row.similarity = row.similarity ?? e.similarity; row.category = row.category || e.category }
    else out.set(key, { ...e, ids: [e.explanationId] })
  }
  return [...out.values()]
})
</script>

<template>
  <section class="page-stack insight-page">
    <header class="page-heading"><h1>전사 소명 인사이트 <span class="ai-mark big">AI 에이전트</span></h1>
      <p>소명에서 말한 내용이 이후 확정 실적과 누계에 어떻게 나타났는지 추적해요.</p>
      <div class="insight-seg" role="group" aria-label="기간 선택"><button v-for="p in PERIODS" :key="p.key" type="button" :class="{ on: period === p.key }" :aria-pressed="period === p.key" @click="period = p.key">{{ p.label }}</button>
        <select class="insight-custom" :class="{ on: customMonths }" aria-label="기간 직접 선택 (최근 N개월)" v-model="customMonths"><option value="">직접 선택</option><option v-for="n in CUSTOM" :key="n" :value="n">최근 {{ n }}개월</option></select></div></header>

    <div class="insight-tags" aria-label="보고서 4단계 분류 4종">
      <div v-for="t in TAGS" :key="t.type" class="insight-tag" :class="'tag-' + t.type.toLowerCase()">
        <span class="insight-chip" :class="reasonChipClass(t.type)">{{ t.name }}</span>
        <span class="insight-tag-num"><b>{{ counts[t.type] }}</b><small>추적 건에 붙은 분류</small></span>
      </div>
    </div>

    <p v-if="listError" class="error" role="alert">{{ listError }}</p>
    <p v-else-if="!signals" class="muted">불러오는 중입니다…</p>
    <section v-else-if="!signals.length" class="card insight-empty" aria-live="polite">
      <strong>{{ periodLabel }}에는 추적 중인 소명 주장이 없어요.</strong>
      <p>마스터가 확정되면 그 달 소명에서 이연·정상화 주장을 찾아 추적을 시작해요. 아직 분석이 실행되지 않았을 수도 있어요.</p>
    </section>
    <div v-else class="insight-grid">
      <section class="card insight-list" aria-label="추적 건">
        <h2>{{ periodLabel }} 추적 건 <small class="muted">{{ signals.length }}건 · 확인 필요 {{ openCount }}건</small></h2>
        <button v-for="(signal, i) in signals" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><small>신호 {{ i + 1 }}</small><span class="insight-status" :class="'st-' + (STATUS[signal.status]?.tone || 'mute')">{{ STATUS[signal.status]?.label || signal.status }}</span>
            <b>{{ signal.impact ? formatEok(signal.impact.amountWon, { sign: true }) : '' }}</b></span>
          <strong>{{ signal.title }}</strong>
          <span class="insight-tagrow"><span v-for="t in TAGS" :key="t.type" class="insight-chip" :class="[reasonChipClass(t.type), { dim: !lit(signal.chips).has(t.type) }]">{{ t.name }}</span></span>
          <small>{{ signal.orgSummary }}</small>
        </button>
      </section>

      <article class="card insight-detail" aria-live="polite">
        <p v-if="detailError" class="error" role="alert">{{ detailError }}</p>
        <p v-else-if="loadingDetail && !detail" class="muted">불러오는 중입니다…</p>
        <template v-else-if="detail">
          <header class="insight-dhead"><h2>{{ detail.title }}</h2>
            <span class="insight-status" :class="'st-' + (STATUS[detail.status]?.tone || 'mute')">{{ STATUS[detail.status]?.label || detail.status }}</span></header>
          <span class="insight-tagrow"><span v-for="t in TAGS" :key="t.type" class="insight-chip" :class="[reasonChipClass(t.type), { dim: !lit(detail.chips).has(t.type) }]">{{ t.name }}</span>
            <small v-if="!detail.chips.length" class="muted">근거 소명이 아직 보고서에서 분류되지 않았어요</small></span>
          <dl class="insight-meta">
            <div><dt>관련 사업부</dt><dd>{{ detail.relatedOrgs.map(o => o.name).join(' · ') }} ({{ detail.relatedOrgs.length }}곳)</dd></div>
            <div><dt>항목</dt><dd>{{ detail.itemPath || track?.item }}</dd></div>
            <div><dt>기간</dt><dd>{{ track ? `${track.claim.baseMonth} → ${track.claim.targetMonth} (${track.months.length}개월)` : detail.periodText }}</dd></div>
            <div><dt>전사 영향</dt><dd>{{ detail.impact ? `기준 월 확정 계획 대비 ${formatEok(detail.companyImpact.amountWon, { sign: true })}` : '기준 월 확정 전' }}</dd></div>
          </dl>

          <template v-if="track">
            <h3 class="insight-sub">전사 합계 추이 <small class="muted">계획 대비 차이 · 확정 버전 기준 · {{ track.statusReason }}</small></h3>
            <div class="table-scroll"><table><thead><tr><th>월</th><th>사용한 버전</th><th class="number">계획</th><th class="number">실적</th><th class="number">차이</th><th class="number">누계</th><th>상태</th></tr></thead>
              <tbody><tr v-for="m in track.months" :key="m.month" :class="{ 'insight-target': m.month === track.claim.targetMonth }">
                <td>{{ m.month }}<small v-if="m.month === track.claim.baseMonth" class="muted"> 소명 월</small><small v-if="m.month === track.claim.targetMonth" class="muted"> 대상 월</small></td>
                <td>{{ m.masterId ? `master ${m.masterId} · v.${String(m.masterSeq).padStart(2, '0')}` : '—' }}</td>
                <td class="number">{{ formatEok(m.plan) }}</td>
                <td class="number">{{ m.state === 'UNCONFIRMED' ? `(추정) ${formatEok(m.estimate)}` : formatEok(m.actual) }}</td>
                <td class="number">{{ formatEok(m.diff, { sign: true }) }}<small v-if="m.belowThreshold" class="muted"> Gap 기준 미만</small></td>
                <td class="number">{{ formatEok(m.cumulative, { sign: true }) }}</td>
                <td>{{ MONTH_STATE[m.state] || m.state }}</td>
              </tr></tbody></table></div>
          </template>

          <h3 class="insight-sub"><span class="ai-mark">AI</span> {{ detail.explanationSource === 'ai' ? '소명과 확정 숫자를 대조했어요' : '코드가 확인한 내용' }}</h3>
          <p class="insight-aibox">{{ detail.aiExplanation }}</p>

          <h3 class="insight-sub">사업부별 행과 근거 소명</h3>
          <dl v-if="track" class="insight-claim">
            <div><dt>주장</dt><dd>{{ CLAIM[track.claim.claimType] || track.claim.claimType }} · {{ track.claim.direction }}</dd></div>
            <div><dt>원문 인용</dt><dd>“{{ track.claim.quote }}” <small class="muted">(소명 {{ track.originExplanationId }} · 원문에서 확인)</small></dd></div>
            <div><dt>사용한 확정 버전</dt><dd>{{ track.versions.map(versionText).join(' · ') || '없음' }}</dd></div>
          </dl>
          <ul class="insight-evid"><li v-for="(e, i) in evidenceRows" :key="i">
            <span class="insight-role">{{ e.role === 'ORIGIN' ? '원래 소명' : e.role === 'FOLLOWUP' ? '후속 회신' : '같은 주장(다른 달)' }}</span>
            <b>{{ e.orgName }} · {{ e.month }}</b> “{{ e.text }}”
            <span v-if="e.category" class="insight-chip" :class="reasonChipClass({ '월정액 추정 Gap': 'RECURRING', '이연 효과': 'DEFERRAL', '일시적 효과': 'TEMPORARY', '기타 과추정 등': 'OTHER' }[e.category])">{{ e.category }}</span>
            <small class="muted">소명 {{ e.ids.join(' · ') }}<template v-if="e.ids.length > 1"> (같은 내용 {{ e.ids.length }}건)</template></small>
            <small v-if="e.similarity != null" class="muted"> · 유사도 {{ e.similarity.toFixed(2) }}</small>
          </li></ul>
          <details v-if="track?.followups?.length" class="insight-cands"><summary>후속 회신 후보 {{ track.followups.length }}건(검색 결과)</summary>
            <ul><li v-for="f in track.followups" :key="f.explanationId">소명 {{ f.explanationId }} · {{ f.month }} · 유사도 {{ f.similarity ?? '—' }} · AI 판정 {{ f.result }}{{ f.verified ? '' : '(검증 실패)' }}</li></ul></details>
          <p v-if="track" class="muted">질문 초안(자동 발송하지 않음): {{ track.questionDraft }}</p>
          <button type="button" class="ai-link" @click="emit('navigate', 'monthly')">월간 시트에서 보기 →</button>
        </template>
      </article>
    </div>
  </section>
</template>
