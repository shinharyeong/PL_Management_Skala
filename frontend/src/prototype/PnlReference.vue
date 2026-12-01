<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { usePrototypeStore } from './live-store.js'
import { seoulPeriod } from './domain.js'
import { homeMoney } from './home-money.js'
import { GRAINS, aggregate, compareRows, comparisonOptions, describeChanges, masterComparable, monthFromCompany, monthFromDivision,
  periodCount, periodLabel, periodMonths, resolveTarget, sideLabel, signOf } from './pnl-reference.js'

/** 보고서 시작 화면의 손익 참고자료(읽기 전용). 보고서 작성 단계·정의는 건드리지 않는다.
 * 전사는 홈 손익(GET /api/v1/home/pnl, 월간), 사업부는 GET /api/v1/home/division-pnl, 버전 목록은 GET /api/v1/masters를 쓴다.
 * 분기·연간은 월별 확정 실적(계획)을 합산하고, 한 달이라도 확정 값이 없으면 비교하지 않는다. AI 호출 없음. */
const store = usePrototypeStore()
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

const opened = ref(false), ready = ref(false), initError = ref('')
const orgs = ref([])
const now = seoulPeriod()
const years = Array.from({ length: 4 }, (_, i) => now.year - i)
const form = reactive({ scope: 'ALL', grain: 'MONTH', year: now.year, period: now.month, code: 'PLAN',
  customYear: now.year - 1, customPeriod: now.month, customKind: 'ACTUAL', baseMaster: '', targetMaster: '' })
const masters = ref([]), mastersState = ref('idle')
const state = ref('idle'), result = ref(null), loadError = ref('')
const cache = new Map()
let runSeq = 0, masterSeq = 0

const options = computed(() => comparisonOptions(form.grain))
const periodOptions = computed(() => Array.from({ length: periodCount(form.grain) }, (_, i) => i + 1))
const periodSuffix = computed(() => form.grain === 'QUARTER' ? '분기' : '월')
const masterEnabled = computed(() => masterComparable(form.grain))
const scopeName = computed(() => form.scope === 'ALL' ? '전사' : orgs.value.find(o => String(o.id) === String(form.scope))?.name || '사업부')
const signed = value => value == null ? '—' : (signOf(value) > 0 ? '+' : '') + homeMoney(value)
const rateText = value => value == null ? '—' : (signOf(value) > 0 ? '+' : '') + value + '%'
const tone = value => signOf(value) > 0 ? 'up' : signOf(value) < 0 ? 'down' : ''
const kst = value => value ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : ''
const masterText = item => item.label + (item.createdAt ? ` · 확정 ${kst(item.createdAt)}` : '')

async function api(path) { return store.api(path, { signal: controller.signal }) }

/** 처음 펼칠 때만 조직 목록과 기본 기준 월(가장 최근 확정 마스터가 있는 달)을 읽는다. */
async function initialize() {
  if (ready.value) return
  initError.value = ''
  try {
    orgs.value = await store.pages('/api/v1/organizations?active=true')
    for (const year of [now.year, now.year - 1]) {
      const list = await api(`/api/v1/masters?year=${year}`)
      const latest = (list.items || []).filter(item => item.id).map(item => item.month).sort((a, b) => b - a)[0]
      if (latest) { Object.assign(form, { year, period: latest, customYear: year - 1, customPeriod: latest }); break }
    }
    ready.value = true
  } catch (cause) {
    if (cause?.name !== 'AbortError') initError.value = '손익 참고자료를 준비하지 못했습니다. 다시 펼쳐 주세요.'
  }
}

function onToggle(event) {
  opened.value = event.target.open
  if (opened.value) initialize()
}

/** 한 달 값(원 단위). 같은 조건은 다시 부르지 않는다. 실패한 조회는 캐시에서 지운다. */
function fetchMonth(scope, year, month, masterId) {
  const key = [scope, year, month, masterId || ''].join('|')
  if (!cache.has(key)) {
    const extra = masterId ? `&masterId=${encodeURIComponent(masterId)}` : ''
    const promise = scope === 'ALL'
      ? api(`/api/v1/home/pnl?period=MONTH&year=${year}&month=${month}${extra}`).then(monthFromCompany)
      : api(`/api/v1/home/division-pnl?year=${year}&month=${month}&organizationId=${encodeURIComponent(scope)}${extra}`).then(monthFromDivision)
    cache.set(key, promise.catch(cause => { cache.delete(key); throw cause }))
  }
  return cache.get(key)
}

async function side(scope, grain, year, period, kind, masterId) {
  const months = periodMonths(grain, period)
  const rows = await Promise.all(months.map(async month => ({ month, data: await fetchMonth(scope, year, month, masterId) })))
  return aggregate(rows, kind)
}

/** 같은 달의 실제 확정 마스터 목록(최신 순). 생성 대기 행은 뺀다. */
async function loadMasters() {
  const my = ++masterSeq
  masters.value = []; mastersState.value = 'loading'
  try {
    const list = await api(`/api/v1/masters?year=${form.year}&month=${form.period}`)
    if (my !== masterSeq) return
    masters.value = (list.items || []).filter(item => item.id && item.state === 'CONFIRMED')
    form.baseMaster = masters.value[0]?.id || ''
    form.targetMaster = masters.value[1]?.id || ''
    mastersState.value = 'ready'
  } catch (cause) {
    if (my === masterSeq && cause?.name !== 'AbortError') mastersState.value = 'error'
  }
}

const versionReady = computed(() => form.code !== 'MASTER' || (mastersState.value === 'ready' && form.baseMaster && form.targetMaster && form.baseMaster !== form.targetMaster))
const missingText = (label, aggregateResult, grain, year, kind) => aggregateResult.none
  ? `${label} 자료가 없습니다.`
  : `확정 ${kind === 'PLAN' ? '계획' : '실적'} 부족 · ${label}의 ${year}년 ${aggregateResult.missing.map(month => `${month}월`).join(', ')} 확정 ${kind === 'PLAN' ? '계획' : '실적'}이 없어 비교하지 않습니다.`

/** 조건으로 기준·비교 값을 읽어 표를 만든다. 늦게 도착한 이전 조건의 응답은 버린다. */
async function run() {
  if (!opened.value || !ready.value) return
  const my = ++runSeq
  const { scope, grain, year, period, code } = form
  if (code === 'MASTER' && (!masterEnabled.value || !versionReady.value)) { state.value = 'idle'; result.value = null; return }
  state.value = 'loading'; loadError.value = ''
  try {
    let base, target, baseLabel, targetLabel
    if (code === 'MASTER') {
      const pick = id => masters.value.find(item => item.id === id)
      baseLabel = sideLabel(grain, year, period, 'ACTUAL', pick(form.baseMaster)?.label)
      targetLabel = sideLabel(grain, year, period, 'ACTUAL', pick(form.targetMaster)?.label)
      ;[base, target] = await Promise.all([side(scope, grain, year, period, 'ACTUAL', form.baseMaster), side(scope, grain, year, period, 'ACTUAL', form.targetMaster)])
    } else {
      const t = resolveTarget(code, { grain, year, period }, { year: form.customYear, period: form.customPeriod, kind: form.customKind })
      baseLabel = sideLabel(grain, year, period, 'ACTUAL')
      targetLabel = sideLabel(grain, t.year, t.period, t.kind)
      ;[base, target] = await Promise.all([side(scope, grain, year, period, 'ACTUAL'), side(scope, grain, t.year, t.period, t.kind)])
      base.kind = 'ACTUAL'; base.year = year; target.kind = t.kind; target.year = t.year
    }
    if (my !== runSeq) return
    const notes = []
    if (!base.values) notes.push(missingText('기준 기간', base, grain, base.year ?? year, base.kind || 'ACTUAL'))
    if (!target.values) notes.push(missingText('비교 대상', target, grain, target.year ?? year, target.kind || 'ACTUAL'))
    const rows = compareRows(base.values, target.values)      // 한쪽이라도 없으면 차액·차이율은 계산하지 않는다(—)
    const lines = base.values && target.values ? describeChanges(rows, homeMoney, targetLabel) : []
    result.value = { baseLabel, targetLabel, rows, notes, lines, empty: !!(base.none && target.none) }
    state.value = 'ready'
  } catch (cause) {
    if (my !== runSeq || cause?.name === 'AbortError') return
    state.value = 'error'; result.value = null
    loadError.value = '손익 자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
  }
}

watch(() => form.grain, grain => {
  const count = periodCount(grain)
  if (form.period > count) form.period = count
  if (form.customPeriod > count) form.customPeriod = count
  if (!options.value.some(o => o.code === form.code) || (form.code === 'MASTER' && !masterComparable(grain))) form.code = 'PLAN'
})
watch(() => [form.code, form.grain, form.year, form.period, ready.value], () => {
  if (ready.value && form.code === 'MASTER' && masterEnabled.value) loadMasters()
})
watch(() => [opened.value, ready.value, form.scope, form.grain, form.year, form.period, form.code, form.customYear, form.customPeriod, form.customKind,
  form.baseMaster, form.targetMaster, mastersState.value], run)

/** 기준·비교 마스터가 같아지지 않게 다른 쪽을 바꾼다. */
function pickMaster(which, id) {
  const other = which === 'baseMaster' ? 'targetMaster' : 'baseMaster'
  if (form[other] === id) form[other] = masters.value.find(item => item.id !== id)?.id || ''
  form[which] = id
}
</script>

<template>
  <details class="rs-card rs-ref" @toggle="onToggle">
    <summary><span class="rs-ref-title">손익 참고자료</span><span class="rs-ref-sub">확정 손익을 기간·사업부별로 비교해 봅니다. 보고서 작성 단계에는 영향을 주지 않습니다.</span></summary>
    <p v-if="initError" class="rs-ref-note bad" role="alert">{{ initError }}</p>
    <div v-else-if="!ready" class="rs-ref-note" role="status">불러오는 중…</div>
    <template v-else>
      <div class="rs-ref-controls">
        <label>조회 범위<select v-model="form.scope"><option value="ALL">전사</option><option v-for="org in orgs" :key="org.id" :value="String(org.id)">{{ org.name }}</option></select></label>
        <label>기준 기간<select v-model="form.grain"><option v-for="[code, name] in GRAINS" :key="code" :value="code">{{ name }}</option></select></label>
        <label>연도<select v-model.number="form.year"><option v-for="year in years" :key="year" :value="year">{{ year }}년</option></select></label>
        <label v-if="form.grain !== 'YEAR'">{{ form.grain === 'QUARTER' ? '분기' : '월' }}<select v-model.number="form.period"><option v-for="p in periodOptions" :key="p" :value="p">{{ p }}{{ periodSuffix }}</option></select></label>
      </div>
      <div class="rs-ref-controls">
        <label>비교 대상<select v-model="form.code"><option v-for="option in options" :key="option.code" :value="option.code" :disabled="option.code === 'MASTER' && !masterEnabled">{{ option.label }}{{ option.code === 'MASTER' && !masterEnabled ? ' (월간만)' : '' }}</option></select></label>
        <template v-if="form.code === 'CUSTOM'">
          <label>비교 연도<select v-model.number="form.customYear"><option v-for="year in years" :key="year" :value="year">{{ year }}년</option></select></label>
          <label v-if="form.grain !== 'YEAR'">비교 {{ form.grain === 'QUARTER' ? '분기' : '월' }}<select v-model.number="form.customPeriod"><option v-for="p in periodOptions" :key="p" :value="p">{{ p }}{{ periodSuffix }}</option></select></label>
          <label>비교 데이터<select v-model="form.customKind"><option value="ACTUAL">실적</option><option value="PLAN">계획</option></select></label>
        </template>
        <template v-if="form.code === 'MASTER' && mastersState === 'ready' && masters.length >= 2">
          <label>기준 마스터<select :value="form.baseMaster" @change="pickMaster('baseMaster', $event.target.value)"><option v-for="item in masters" :key="item.id" :value="item.id" :disabled="item.id === form.targetMaster">{{ masterText(item) }}</option></select></label>
          <label>비교 마스터<select :value="form.targetMaster" @change="pickMaster('targetMaster', $event.target.value)"><option v-for="item in masters" :key="item.id" :value="item.id" :disabled="item.id === form.baseMaster">{{ masterText(item) }}</option></select></label>
        </template>
      </div>
      <p v-if="!masterEnabled" class="rs-ref-hint">분기·연간 실적은 월별 확정본을 합산한 값이라 비교할 마스터 버전이 없습니다. 마스터 버전 비교는 월간에서 할 수 있습니다.</p>
      <p v-if="form.code === 'MASTER' && mastersState === 'loading'" class="rs-ref-note" role="status">마스터 버전을 불러오는 중…</p>
      <p v-else-if="form.code === 'MASTER' && mastersState === 'error'" class="rs-ref-note bad" role="alert">마스터 버전 목록을 불러오지 못했습니다.</p>
      <p v-else-if="form.code === 'MASTER' && mastersState === 'ready' && masters.length < 2" class="rs-ref-note" role="status">{{ periodLabel(form.grain, form.year, form.period) }}에는 확정 마스터가 {{ masters.length ? '하나뿐이라' : '없어' }} 버전 비교를 할 수 없습니다.</p>

      <section class="rs-ref-result" aria-live="polite">
        <div class="rs-ref-head"><h3>손익 비교</h3><span>{{ scopeName }} · 단위 억원</span></div>
        <p v-if="state === 'loading'" class="rs-ref-note" role="status"><span class="rs-ref-spin" aria-hidden="true"></span>조회 중…</p>
        <p v-else-if="state === 'error'" class="rs-ref-note bad" role="alert">{{ loadError }} <button type="button" class="rs-btn ghost rs-ref-retry" @click="run">다시 조회</button></p>
        <p v-else-if="result?.empty" class="rs-ref-note" role="status">선택한 범위·기간에 확정 손익 자료가 없습니다. 확정 마스터가 만들어지기 전이거나 이 조직이 그 달 제출 대상이 아닙니다.</p>
        <template v-else-if="result && state === 'ready'">
          <div class="rs-ref-table" tabindex="0" role="region" aria-label="손익 비교 표">
            <table>
              <thead><tr><th scope="col">손익 항목</th><th scope="col">기준값<small>{{ result.baseLabel }}</small></th><th scope="col">비교값<small>{{ result.targetLabel }}</small></th><th scope="col">차액<small>기준 − 비교</small></th><th scope="col">차이율</th></tr></thead>
              <tbody><tr v-for="row in result.rows" :key="row.key" :class="{ strong: row.key === 'OP' }"><th scope="row">{{ row.name }}</th><td>{{ homeMoney(row.current) }}</td><td>{{ homeMoney(row.compared) }}</td><td :class="tone(row.diff)">{{ signed(row.diff) }}</td><td :class="tone(row.diff)">{{ rateText(row.rate) }}</td></tr></tbody>
            </table>
          </div>
          <p v-for="note in result.notes" :key="note" class="rs-ref-note warn" role="status">{{ note }}</p>
          <div v-if="result.lines.length" class="rs-ref-summary"><h4>주요 변동</h4><p v-for="line in result.lines" :key="line">{{ line }}</p><small>표의 숫자로만 만든 문장입니다. 원인은 소명·근거 자료에서 확인해 주세요.</small></div>
        </template>
      </section>
    </template>
  </details>
</template>
