<script setup>
import vTableViewport from '../../prototype/table-viewport.js'
import { computed, onMounted, ref, watch } from 'vue'
import { source } from '../source/insight-source.js'
import { pendingSignalId } from '../source/use-insight.js'
import { formatEok, reasonChipClass } from '../format.js'
import '../insight.css'

/** 전사 소명 인사이트: 소명에서 말한 약속(다음 달 반영·정상화)이 이후 확정 실적에서 지켜졌는지 추적한 결과.
 * 데이터는 분석 실행(마스터 확정 → AI 추적)이 저장한 결과만 읽는다. 기간 필터는 저장된 결과를 거를 뿐 AI 를 다시 부르지 않는다.
 * 태그 4종(보고서 4단계 분류함)은 항상 보이고, 근거 소명에 사람이 붙인 분류만 강조한다(미분류를 '기타'로 만들지 않음).
 * Emits: navigate(화면 이름) — "월간 시트에서 보기"는 월간 시트 관리로 보낸다. */
const emit = defineEmits(['navigate'])
const signals = ref(null), listError = ref('')
const currentId = ref(null), detail = ref(null), detailError = ref(''), loadingDetail = ref(false)

const TAGS = [
  { type: 'RECURRING', name: '월정액 추정 Gap' }, { type: 'DEFERRAL', name: '이연 효과' },
  { type: 'TEMPORARY', name: '일시적 효과' }, { type: 'OTHER', name: '기타 과추정 등' },
]
const TAG_BY_NAME = Object.fromEntries(TAGS.map(t => [t.name, t.type]))
/** 화면 상태는 세 가지: 확인 대기(아직 판단할 수 없음) · 일부만 반영 · 미반영(하나도 안 들어옴). 반영이 확인되면 목록에서 빠진다.
 * 확인 대기의 이유(약속한 달 확정 전 · 같은 건인지 확인 필요 · 자료 부족)는 상태 옆에 작게 보여 준다. */
const DONE = ['REFLECTED', 'NORMALIZED']
const stage = status => (DONE.includes(status) ? 'DONE' : status === 'PARTIAL' ? 'PARTIAL'
  : ['NOT_REFLECTED', 'NOT_NORMALIZED'].includes(status) ? 'OVERDUE' : 'WAITING')
const STAGE = { WAITING: { label: '확인 대기', tone: 'mute' }, PARTIAL: { label: '일부만 반영', tone: 'wait' }, OVERDUE: { label: '미반영', tone: 'bad' }, DONE: { label: '반영 완료', tone: 'ok' } }
const DETAIL = { OPPOSITE_OBSERVED: '같은 건인지 확인 필요', NEEDS_REVIEW: '자료 부족', NOT_NORMALIZED: '정상화 안 됨' }
const showHelp = ref(false)
const CLAIM = { DEFERRAL: '다음 달 반영(이연)', NORMALIZE: '일시적 · 정상화', OFFSET: '다른 달에 상쇄', ONE_OFF: '일회성', NONE: '약속 없음' }
const lit = chips => new Set((chips || []).map(c => c.type))
const ym = m => (m ? `${Number(m.slice(5))}월` : '')
const ymFull = m => (m ? `${m.slice(2, 4)}년 ${Number(m.slice(5))}월` : '')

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
const tagCounts = computed(() => TAGS.map(t => ({ ...t, n: shown.value.filter(s => lit(s.chips).has(t.type)).length })))
const shown = computed(() => (signals.value || []).filter(s => stage(s.status) !== 'DONE'))
const doneCount = computed(() => (signals.value || []).length - shown.value.length)
const countOf = key => shown.value.filter(s => stage(s.status) === key).length
/** 상태 필터: 전체 → 확인 대기 · 일부만 반영 · 미반영. 고르면 그 상태만 목록에 남는다(저장된 결과를 거르기만 함). */
const statusFilter = ref('ALL')
const listed = computed(() => (statusFilter.value === 'ALL' ? shown.value : shown.value.filter(s => stage(s.status) === statusFilter.value)))
const FILTERS = [{ key: 'ALL', label: '전체' }, { key: 'WAITING', label: '확인 대기' }, { key: 'PARTIAL', label: '일부만 반영' }, { key: 'OVERDUE', label: '미반영' }]
const pickFilter = key => {
  statusFilter.value = key
  if (!listed.value.some(s => s.id === currentId.value) && listed.value[0]) openSignal(listed.value[0].id)
}

async function load() {
  statusFilter.value = 'ALL'; listError.value = ''; signals.value = null; detail.value = null; currentId.value = null; detailError.value = ''
  const mine = period.value
  try { const list = await source.signals(mine); if (mine !== period.value) return; signals.value = list } catch (cause) { listError.value = cause?.message || '불러오지 못했습니다.'; return }
  const wanted = pendingSignalId.value
  pendingSignalId.value = null
  const visible = signals.value.filter(s => stage(s.status) !== 'DONE')
  const first = visible.find(s => s.id === wanted)?.id || visible[0]?.id
  if (first) openSignal(first)
}
onMounted(load)
watch(period, load)
watch(pendingSignalId, id => { if (id && signals.value?.some(s => s.id === id)) { pendingSignalId.value = null; openSignal(id) } })

const track = computed(() => detail.value?.track || null)
/** 약속 요약: 기준 월 차이(약속 금액) · 이후 확정 달에 반대 방향으로 들어온 금액 · 남은 금액(마지막 확정 누계). 숫자는 저장된 확정 값 그대로. */
const promise = computed(() => {
  const t = track.value
  if (!t) return null
  const rows = t.months || []
  const base = rows.find(r => r.month === t.claim.baseMonth)
  const baseDiff = base && base.state === 'CONFIRMED' ? Number(base.diff) : null
  const confirmed = rows.filter(r => r.state === 'CONFIRMED')
  const after = confirmed.filter(r => r.month > t.claim.baseMonth)
  const back = baseDiff == null || !after.length ? null : after.reduce((sum, r) => (Math.sign(Number(r.diff)) === -Math.sign(baseDiff) ? sum + Number(r.diff) : sum), 0)
  const last = confirmed[confirmed.length - 1]
  return { baseDiff, back, remaining: last?.cumulative != null ? Number(last.cumulative) : null, targetConfirmed: rows.some(r => r.month === t.claim.targetMonth && r.state === 'CONFIRMED') }
})
/** 달별 진행: 약속한 달부터 확정된 달마다 '미반영 · 지연 N개월'을 순서대로 보여 준다(남은 누계가 0이 되면 반영됨). */
const monthNote = m => {
  const t = track.value
  if (!t) return ''
  if (m.state === 'UNCONFIRMED') return '아직 확정 전'
  if (m.state === 'MISSING') return '확정 자료 없음'
  if (m.month < t.claim.targetMonth) return m.month === t.claim.baseMonth ? '소명한 달' : ''
  if (Number(m.cumulative) === 0) return '반영됨'
  const k = monthsBetween(t.claim.targetMonth, m.month)
  const part = promise.value?.baseDiff != null && Math.sign(Number(m.diff)) === -Math.sign(promise.value.baseDiff)
  return `${k === 0 ? '약속한 달' : `지연 ${k}개월`} · ${part ? '일부만 들어옴' : '안 들어옴'}`
}
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5))
const delay = computed(() => {
  const t = track.value
  if (!t) return 0
  const late = (t.months || []).filter(m => m.state === 'CONFIRMED' && m.month >= t.claim.targetMonth && Number(m.cumulative) !== 0)
  return late.length ? monthsBetween(t.claim.targetMonth, late[late.length - 1].month) + 1 : 0
})
/** 근거 소명: 원래 소명 · 후속 회신은 한 줄씩, '같은 주장'은 사유 문장이 같은 것끼리 한 줄로 묶고 어느 달 소명인지 보여 준다(같은 달·같은 글은 하나로). */
const reasonOf = text => String(text || '').split(/(?<=다\.)\s+/).slice(-1)[0]
const evidence = computed(() => {
  const main = [], groups = new Map()
  for (const e of detail.value?.evidences || []) {
    if (e.role === 'RELATED') {
      const key = reasonOf(e.text)
      const g = groups.get(key) || { reason: key, months: new Map(), ids: [] }
      if (!g.months.has(e.month)) g.months.set(e.month, e.text)
      if (!g.ids.includes(e.explanationId)) g.ids.push(e.explanationId)
      groups.set(key, g)
    } else {
      const dup = main.find(x => x.role === e.role && x.month === e.month && x.text === e.text)
      if (dup) { if (!dup.ids.includes(e.explanationId)) dup.ids.push(e.explanationId) } else main.push({ ...e, ids: [e.explanationId] })
    }
  }
  return { main, related: [...groups.values()].map(g => ({ ...g, months: [...g.months.entries()].sort(([a], [b]) => a.localeCompare(b)) })) }
})
</script>

<template>
  <section class="page-stack insight-page viewport-screen" v-table-viewport="48" tabindex="0" aria-label="전사 인사이트 콘텐츠">
    <header class="page-heading"><h1>전사 소명 인사이트 <span class="ai-mark big">AI 에이전트</span></h1>
      <p>소명에서 약속한 내용이 이후 확정 실적에서 지켜졌는지 따라가요.</p>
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
          <h2>추적 건 <b>{{ shown.length }}</b>
                        <button type="button" class="insight-help" :aria-expanded="showHelp" aria-label="상태 설명" @click="showHelp = !showHelp">i</button></h2>
          <div class="insight-filter" role="group" aria-label="상태로 거르기">
            <button v-for="f in FILTERS" :key="f.key" type="button" :class="['st-' + (f.key === 'ALL' ? 'all' : STAGE[f.key].tone), { on: statusFilter === f.key }]" :aria-pressed="statusFilter === f.key"
              @click="pickFilter(f.key)">{{ f.label }} <b>{{ f.key === 'ALL' ? shown.length : countOf(f.key) }}</b></button>
          </div>
          <div v-if="showHelp" class="insight-helpbox" role="note">
            <p><b>확인 대기</b> 아직 판단할 수 없어요. 약속한 달이 확정 전이거나, 들어온 금액이 그 약속분인지 확인이 필요하거나, 확정 자료가 없을 때예요.</p>
            <p><b>일부만 반영</b> 약속한 달이 지났고, 약속한 금액 중 일부만 들어왔어요.</p>
            <p><b>미반영</b> 약속한 달이 지났는데 들어온 금액이 없어요.</p>
            <p class="muted">반영이 확인된 건은 목록에서 빠져요{{ doneCount ? ` (이 기간 ${doneCount}건)` : '' }}.</p>
          </div>
          <div class="insight-tagcount" aria-label="분류별 건수"><span v-for="t in tagCounts" :key="t.type" class="insight-chip sm" :class="[reasonChipClass(t.type), { dim: !t.n }]">{{ t.name }} {{ t.n }}</span></div>
        </header>
        <p v-if="!shown.length" class="muted">확인할 건이 없어요. 모두 반영됐어요.</p>
        <p v-else-if="!listed.length" class="muted">이 상태인 건이 없어요.</p>
        <button v-for="signal in listed" :key="signal.id" type="button" class="insight-signal" :class="{ active: signal.id === currentId }" :aria-pressed="signal.id === currentId" @click="openSignal(signal.id)">
          <span class="insight-srow"><span class="insight-status" :class="'st-' + STAGE[stage(signal.status)].tone">{{ STAGE[stage(signal.status)].label }}</span>
            <small v-if="DETAIL[signal.status]">{{ DETAIL[signal.status] }}</small>
            <b>{{ signal.impact ? formatEok(signal.impact.amountWon, { sign: true }) : '' }}</b></span>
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
              <small v-if="DETAIL[detail.status]">{{ DETAIL[detail.status] }}</small><small v-if="delay" class="insight-delay">지연 {{ delay }}개월째</small></span>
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
            <div><dt>전사 영향</dt><dd :class="{ neg: detail.impact && Number(detail.companyImpact.amountWon) < 0 }">{{ detail.impact ? formatEok(detail.companyImpact.amountWon, { sign: true }) : '확정 전' }}</dd></div>
          </dl>

          <section v-if="track" class="insight-promise">
            <div class="insight-promise-claim"><small>소명의 약속</small><b>{{ CLAIM[track.claim.claimType] || track.claim.claimType }}</b>
              <span>{{ ym(track.claim.baseMonth) }}분 차이가 {{ ym(track.claim.targetMonth) }}에 {{ track.claim.claimType === 'NORMALIZE' ? '해소' : '반영' }}</span></div>
            <div><small>약속 금액({{ ym(track.claim.baseMonth) }} 차이)</small><b>{{ promise.baseDiff == null ? '확정 전' : formatEok(promise.baseDiff, { sign: true }) }}</b></div>
            <div><small>이후 들어온 금액</small><b>{{ promise.back == null ? '—' : formatEok(promise.back, { sign: true }) }}</b></div>
            <div><small>남은 금액(누계)</small><b :class="{ neg: promise.remaining && promise.remaining !== 0 }">{{ promise.remaining == null ? '—' : formatEok(promise.remaining, { sign: true }) }}</b></div>
            <p class="insight-promise-note">{{ track.statusReason }}<template v-if="delay"> 약속한 달부터 {{ delay }}개월째 반영되지 않았어요.</template></p>
          </section>

          <details v-if="evidence.main.length + evidence.related.length" class="insight-evidence" open><summary>근거 소명 보기 <small class="muted">{{ evidence.main.length + evidence.related.length }}묶음</small></summary>
          <ol class="insight-timeline">
            <li v-for="e in evidence.main" :key="e.role + e.month + e.ids.join()" :class="e.role === 'ORIGIN' ? 'origin' : 'follow'">
              <div class="insight-tl-head"><span class="insight-role">{{ e.role === 'ORIGIN' ? '처음 소명' : '후속 답변' }}</span><b>{{ e.orgName }} · {{ ymFull(e.month) }}분</b>
                <span v-if="e.category" class="insight-chip sm" :class="reasonChipClass(TAG_BY_NAME[e.category])">{{ e.category }}</span>
                <small class="muted">소명 {{ e.ids.join(' · ') }}<template v-if="e.similarity != null"> · 유사도 {{ e.similarity.toFixed(2) }}</template></small></div>
              <p>“{{ e.text }}”</p>
            </li>
            <li v-for="g in evidence.related" :key="g.reason" class="related">
              <div class="insight-tl-head"><span class="insight-role">같은 내용</span><b>{{ g.months.map(([m]) => ym(m) + '분').join(' · ') }} 소명에도 같은 사유가 있어요</b><small class="muted">소명 {{ g.ids.join(' · ') }}</small></div>
              <p>“{{ g.reason }}”</p>
              <details><summary>달별 원문 보기</summary><ul><li v-for="[m, text] in g.months" :key="m"><b>{{ ymFull(m) }}분</b> {{ text }}</li></ul></details>
            </li>
          </ol>
          <details v-if="track?.followups?.length" class="insight-cands"><summary>후속 답변 후보 {{ track.followups.length }}건 · AI 판정 결과</summary>
            <ul><li v-for="f in track.followups" :key="f.explanationId">소명 {{ f.explanationId }} · {{ ymFull(f.month) }}분 · 유사도 {{ f.similarity ?? '—' }} · {{ { same: '같은 건', different: '다른 건', unsure: '판단 어려움' }[f.result] || f.result }}</li></ul></details>

          </details>
          <template v-if="track">
            <h3 class="insight-sub">전사 합계 추이 <small class="muted">계획 대비 · 확정된 숫자 기준</small></h3>
            <div class="table-scroll"><table class="insight-trend"><thead><tr><th>월</th><th class="number">계획</th><th class="number">실적</th><th class="number">차이</th><th class="number">누계</th><th>진행</th><th>근거 숫자</th></tr></thead>
              <tbody><tr v-for="m in track.months" :key="m.month" :class="{ target: m.month === track.claim.targetMonth, pending: m.state !== 'CONFIRMED' }">
                <td>{{ ymFull(m.month) }} </td>
                <td class="number">{{ formatEok(m.plan) }}</td>
                <td class="number">{{ m.state === 'UNCONFIRMED' ? formatEok(m.estimate) : formatEok(m.actual) }}<small v-if="m.state === 'UNCONFIRMED'" class="muted"> 추정</small></td>
                <td class="number" :class="{ neg: Number(m.diff) < 0 }">{{ formatEok(m.diff, { sign: true }) }}<small v-if="m.belowThreshold" class="muted"> (Gap 기준 미만)</small></td>
                <td class="number">{{ formatEok(m.cumulative, { sign: true }) }}</td>
                <td><span v-if="monthNote(m)" class="insight-mnote" :class="{ late: /지연|안 들어옴|일부/.test(monthNote(m)), ok: monthNote(m) === '반영됨' }">{{ monthNote(m) }}</span></td>
                <td><small>{{ m.state === 'CONFIRMED' ? `${ym(m.month)} 확정 v.${String(m.masterSeq).padStart(2, '0')}` : m.state === 'MISSING' ? '확정 자료 없음' : '아직 확정 전' }}</small></td>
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
