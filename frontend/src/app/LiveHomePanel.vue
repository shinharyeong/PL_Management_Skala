<script setup>
import copy from './copy-text.js'
import { computed, ref, watch, nextTick, onBeforeUnmount, onMounted, onUpdated } from 'vue'
import { pickMonthlyRequest } from './monthly-period.js'
const homeRoot=ref(null)
let homeLayoutObserver
// 사업부별 손익의 미승인 줄: 최신 제출 상태를 짧은 문구로
const PENDING_LABELS = { NOT_SUBMITTED: '제출 전', DRAFT: '제출 전', PENDING: '검토 중', REJECTED: '재제출 요청', APPROVED: '확정본 반영 전' }
function pendingLabel(status) { return PENDING_LABELS[status] || '승인 전' }
function sizeHome(){
 const root=homeRoot.value;if(!root)return
 root.style.setProperty('--home-height',Math.max(160,window.innerHeight-root.getBoundingClientRect().top-16)+'px')
 // 전사 요약은 첫 화면 아래 끝까지 채워 영업이익률 줄이 화면 맨 아래에 오게 한다. 사업부별 손익은 그 아래로 스크롤해서 본다.
 const content=root.querySelector('.hp-scroll-content'),summary=root.querySelector('.hp-main-column .hp-summary:not(.hp-summary-expanded)')
 if(content&&summary){const offset=summary.getBoundingClientRect().top-content.getBoundingClientRect().top+content.scrollTop;root.style.setProperty('--hp-summary-fill',Math.max(320,Math.floor(content.clientHeight-offset))+'px')}
}
onUpdated(sizeHome)
onMounted(()=>{homeLayoutObserver=new ResizeObserver(sizeHome);homeLayoutObserver.observe(document.querySelector('.topbar'));window.addEventListener('resize',sizeHome);sizeHome()})
onBeforeUnmount(()=>{homeLayoutObserver?.disconnect();window.removeEventListener('resize',sizeHome)})

import { useAppStore } from './live-store.js'
import { seoulPeriod } from './domain.js'
import {homeMoney} from './home-money.js'
import { compare, subtract } from './exact-money.js'
import {layoutHomeWaterfall, layoutHomeFlowRows, waterfallStepDescription} from './home-waterfall-layout.js'
import {annualProgress} from './home-annual-progress.js'
import {closingStep} from './home-closing.js'
import {homeTodoItems,homeTodoDestination,annualWorkYears,annualFocusYear,annualTodoItems} from './home-todos.js'
import vOverlayScroll from './overlay-scrollbar.js'
import './home.css'
import './home-live.css'
import './home-work-dock.css'

const emit = defineEmits(['navigate'])
const store = useAppStore(), period = ref('MONTH')
// 손익·월간 마감은 '처리 중인 마감 월'을 기본으로 본다(월간 관리와 같은 규칙, monthly-period.js).
// 월초에 이번 달 요청이 없으면 가장 최근 이전 요청 월을 보여 줘 홈이 비지 않게 한다. 연간 계획 업무는 달력 연도 기준.
const today = seoulPeriod(), closingPeriod = ref(null)
const year = computed(() => closingPeriod.value?.year ?? today.year), month = computed(() => closingPeriod.value?.month ?? today.month)
const pnl = ref(null), closing = ref(null), todos = ref([]), drivers = ref(null), divisions = ref(null), waterfall = ref(null), loading = ref(false)
const workDock = ref(''), workDockRoot = ref(null), workDockClose = ref(null)
let dockTrigger
async function closeWorkDock(restoreFocus = true) {
  workDock.value = ''
  if (restoreFocus) { await nextTick(); dockTrigger?.focus() }
}
async function toggleWorkDock(kind, event) {
  if (workDock.value === kind) return closeWorkDock()
  dockTrigger = event.currentTarget
  workDock.value = kind
  await nextTick()
  workDockClose.value?.focus()
}
function workDockKeys(event) {
  if (event.key === 'Escape' && !summaryExpanded.value) { event.preventDefault(); closeWorkDock() }
}
function outsideWorkDock(event) {
  if (!workDockRoot.value?.contains(event.target)) closeWorkDock(false)
}
watch(workDock, open => {
  document[open ? 'addEventListener' : 'removeEventListener']('keydown', workDockKeys)
  document[open ? 'addEventListener' : 'removeEventListener']('pointerdown', outsideWorkDock)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', workDockKeys)
  document.removeEventListener('pointerdown', outsideWorkDock)
})
const annualYear = ref(today.year)
const annualDetail = ref(null), annualMaster = ref(null), annualError = ref('')
let generation = 0
onBeforeUnmount(() => generation++)
const summaryExpanded = ref(false), summaryPanel = ref(null), summaryExpandButton = ref(null), summaryCloseButton = ref(null)
async function expandSummary() {
  summaryExpanded.value = true
  await nextTick()
  summaryCloseButton.value?.focus()
}
async function closeSummary() {
  summaryExpanded.value = false
  await nextTick()
  summaryExpandButton.value?.focus()
}
function summaryKeys(event) {
  if (!summaryExpanded.value) return
  if (event.key === 'Escape') { event.preventDefault(); closeSummary(); return }
  if (event.key === 'Tab') {
    const nodes = [...summaryPanel.value.querySelectorAll('button, [tabindex="0"]')]
    const first = nodes[0], last = nodes.at(-1)
    if (event.shiftKey && document.activeElement === first) {event.preventDefault();last?.focus()}
    else if (!event.shiftKey && document.activeElement === last) {event.preventDefault();first?.focus()}
  }
}
watch(summaryExpanded, open => document[open ? 'addEventListener' : 'removeEventListener']('keydown', summaryKeys))
onBeforeUnmount(() => document.removeEventListener('keydown', summaryKeys))
const summaryHead = ref(null), summaryHeadHeight = ref(54)
let summaryHeadObserver
watch(summaryHead, head => {
  summaryHeadObserver?.disconnect()
  if (!head) return
  summaryHeadObserver = new ResizeObserver(() => { summaryHeadHeight.value = head.getBoundingClientRect().height })
  summaryHeadObserver.observe(head)
})
onBeforeUnmount(() => summaryHeadObserver?.disconnect())
const money = homeMoney
const pct = value => value == null ? '—' : value + '%'
const point = value => value == null ? '—' : value + '%p'
const direction = value => value == null ? 0 : compare(value, '0')
const tone = value => value == null ? '' : direction(value) < 0 ? 'hp-decrease' : direction(value) > 0 ? 'hp-increase' : 'muted'
const signedMoney = value => value == null ? '—' : (direction(value) > 0 ? '+' : '') + money(value)
const state = computed(() => ({ CONFIRMED: '확정', PROVISIONAL: '잠정', NONE: '데이터 없음' })[pnl.value?.dataStatus] || '조회 중')
const periodName = computed(() => period.value === 'YEAR' ? `${year.value}년` : `${month.value}월`)
const dateRange = computed(() => {
  const pad = value => String(value).padStart(2, '0')
  const y = year.value, m = month.value, last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${y}.${period.value === 'YEAR' ? '01' : pad(m)}.01 – ${y}.${period.value === 'YEAR' ? '12.31' : pad(m)+'.'+last}`
})
const progressGroups = computed(() => [
  {key:'annual', title:`${annualYear.value}년 연간 계획 마감 진행`, dueAt:annualDetail.value?.request?.dueAt, steps:annualProgress(annualDetail.value,annualMaster.value), error:annualError.value},
  {key:'monthly', title:`${month.value}월 마감 진행`, dueAt:closing.value?.dueAt, steps:closing.value?.steps || []},
].filter(group => group.key === (period.value === 'YEAR' ? 'annual' : 'monthly')))

watch(period, async () => {
  closeWorkDock(false)
  const current = ++generation
  annualError.value = ''; annualDetail.value = null; annualMaster.value = null
  loading.value = true; pnl.value = null; drivers.value = null; divisions.value = null; waterfall.value = null; closing.value = null; todos.value = []
  try {
    if (!closingPeriod.value) {
      const requests = await store.pages('/api/v1/submission-requests?type=MONTHLY_ACTUAL')
      if (current !== generation) return
      const picked = pickMonthlyRequest(requests, null, today)
      closingPeriod.value = picked ? { year: picked.year, month: picked.month } : { year: today.year, month: today.month }
    }
    const query = `year=${year.value}&month=${month.value}&period=${period.value}`
    const results = await Promise.all(['pnl', 'status', 'op-drivers', 'divisions', 'waterfall'].map(path => store.api('/api/v1/home/' + path + '?' + query + (path === 'op-drivers' ? '&limit=3' : ''))))
    annualError.value = ''; annualDetail.value = null; annualMaster.value = null
    // 연간 계획 업무 연도는 손익 조회 연도와 분리한다. 올해 이후 요청 중 제출·검토가 남은 연도를 보여 준다(#135).
    let annualByYear = [{ year: today.year, items: [] }]
    try {
      const requests = await store.pages('/api/v1/submission-requests?type=ANNUAL_PLAN')
      annualByYear = await Promise.all(annualWorkYears(requests, today.year).map(async y => ({ year: y, items: (await store.api(`/api/v1/home/todos?tab=ANNUAL&year=${y}`)).items })))
      const targetYear = annualFocusYear(annualByYear, today.year)
      const request = requests.find(row => row.year === targetYear)
      const [detail, master] = await Promise.all([
        request ? store.api('/api/v1/submission-requests/' + request.id) : Promise.resolve(null),
        store.api('/api/v1/annual-masters?year=' + targetYear),
      ])
      if (current !== generation) return
      annualYear.value = targetYear; annualDetail.value = detail; annualMaster.value = master
    } catch { if (current === generation) annualError.value = '연간 계획 현황을 불러오지 못했습니다.' }
    const monthly = await store.api(`/api/v1/home/todos?tab=MONTHLY&year=${year.value}&month=${month.value}`)
    // 지난달 마감을 보는 중이어도 이번 달 요청을 아직 안 보냈다면 '제출 요청' 할 일은 이번 달 기준으로 남긴다
    if (year.value !== today.year || month.value !== today.month) {
      const now = await store.api(`/api/v1/home/todos?tab=MONTHLY&year=${today.year}&month=${today.month}`)
      monthly.items = [...(now.items || []).filter(item => item.key === 'REQUEST_NEEDED'), ...(monthly.items || []).filter(item => item.key !== 'REQUEST_NEEDED')]
    }
    if (current !== generation) return
    ;[pnl.value, closing.value, drivers.value, divisions.value, waterfall.value] = results
    todos.value = homeTodoItems(annualTodoItems(annualByYear, today.year),monthly.items)
  } catch (error) { if (current === generation) store.error = error.message }
  finally { if (current === generation) loading.value = false }
}, { immediate: true })
function go(todo) {
  closeWorkDock(false)
  // 다음 해 연간 할 일은 그 연도의 연간 계획 관리로 연다(#135)
  if (todo.scope === 'ANNUAL' && todo.year && todo.key !== 'REQUEST_NEEDED') store.notificationTarget = { year: todo.year }
  emit('navigate',homeTodoDestination(todo))
}
async function openRecentCell(cell) {
  if(await store.run(async()=>{
    await store.api('/api/v1/review-items/' + cell.id)
    const submission = cell.submissionId ? await store.api('/api/v1/submissions/' + cell.submissionId) : null
    store.activeOrg = cell.organizationId
    store.currentSubmission = submission
    store.recentCellTarget = cell
    const session = store.monthlySession(cell.organizationId)
    session.activeCell = cell.id; session.detailSource = 'recent'
  })) emit('navigate','cell')
}
// Compact chart coordinates include negative profit without colliding with category labels.
const waterfallPlot = computed(() => layoutHomeWaterfall(waterfall.value?.steps || [], {plotHeight:160}))
const bars = computed(() => waterfallPlot.value.bars)
const flowRows = computed(() => layoutHomeFlowRows(waterfall.value?.steps || []))
const detailRows = computed(() => (pnl.value?.rows || []).filter(row => row.kind !== 'OP'))
const parentLevels = computed(() => new Map(detailRows.value.filter((row,index) => detailRows.value[index+1]?.level > row.level).map(row => [row.reportItemId,row.level])))
const profitRows = computed(() => (pnl.value?.rows || []).filter(row => row.kind === 'OP'))
const driverGroups = computed(() => [
  { key: 'decreases', label: '감소 Top 3', items: (drivers.value?.decreases || []).slice(0,3) },
  { key: 'increases', label: '증가 Top 3', items: (drivers.value?.increases || []).slice(0,3) },
])
const driverMax = computed(() => Math.max(1, ...driverGroups.value.flatMap(group => group.items).map(item => Math.abs(Number(item.opDiff) || 0))))
</script>

<template>
  <div ref="homeRoot" class="home-panel home-live">
    <header class="hp-header"><h1><span data-copy-key="pages.home">{{ copy.pages.home }}</span></h1>

    <p v-if="loading" class="sr-only" role="status"><span data-copy-key="homeText.text004">{{ copy.homeText.text004 }}</span></p>
    <p v-else-if="pnl?.dataStatus === 'NONE'" class="notice hp-data-notice"><span data-copy-key="homeText.text005">{{ copy.homeText.text005 }}</span></p>

    </header>


    <div ref="workDockRoot" class="hp-work-dock">
      <nav class="hp-work-rail" aria-label="조회 기간과 업무">
        <div class="hp-work-period" role="group" aria-label="손익 조회 기간">
          <button type="button" class="hp-work-rail-button hp-work-period-button" :class="{active:period==='MONTH'}" :aria-pressed="period==='MONTH'" @click="period='MONTH'">{{month}}월</button>
          <button type="button" class="hp-work-rail-button hp-work-period-button" :class="{active:period==='YEAR'}" :aria-pressed="period==='YEAR'" @click="period='YEAR'">{{year}}년</button>
        </div>
        <button type="button" class="hp-work-rail-button" :class="{active:workDock==='closing'}" :aria-expanded="workDock==='closing'" aria-controls="home-work-panel" @click="toggleWorkDock('closing',$event)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v17H5zM9 2v4m6-4v4M8 11l2 2 5-5M8 17h8"/></svg><span>마감</span>
        </button>
        <button type="button" class="hp-work-rail-button" :class="{active:workDock==='todos'}" :aria-expanded="workDock==='todos'" aria-controls="home-work-panel" @click="toggleWorkDock('todos',$event)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 6 2 2 3-4m3 2h10M3 13l2 2 3-4m3 2h10M3 20l2 2 3-4m3 2h10"/></svg><span>To Do</span><span v-if="todos.length" class="hp-rail-count">{{todos.length}}</span>
        </button>
      </nav>
      <!-- 오른쪽 업무 레일에서 패널이 살짝 밀려 나오고 닫을 때는 같은 방향으로 빠르게 사라진다(home-work-dock.css). -->
      <Transition name="hp-work-panel">
      <section v-if="workDock" id="home-work-panel" class="hp-work-panel" role="dialog" aria-modal="false" aria-labelledby="home-work-panel-title">
        <header class="hp-work-panel-heading"><h2 id="home-work-panel-title">{{workDock==='closing'?'마감 진행':'To Do'}}</h2><button ref="workDockClose" type="button" class="hp-work-panel-close" aria-label="업무 패널 닫기" @click="closeWorkDock()"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg></button></header>
        <div class="hp-work-panel-content">
      <div v-if="workDock === 'closing'" class="hp-progress-stack">
      <section v-for="group in progressGroups" :key="group.key" class="hp-close-card" :class="'hp-progress-'+group.key" :aria-labelledby="'close-title-'+group.key">
        <div class="hp-section-heading"><h2 :id="'close-title-'+group.key">{{group.title}}</h2></div>
        <p v-if="group.error" class="hp-caption" role="status">{{group.error}}</p>
        <ol v-else class="hp-close-steps" :aria-label="group.title" :style="{gridTemplateColumns:`repeat(${group.steps.length || 5}, minmax(0, 1fr))`}"><li v-for="step in group.steps" :key="step.key" tabindex="0" :class="'hp-step-'+closingStep(step).state" :aria-label="step.label+' · '+closingStep(step).value+' · '+closingStep(step).label" :aria-describedby="'closing-detail-'+group.key+'-'+step.key">
          <span class="hp-step-dot" aria-hidden="true"><svg class="hp-step-ring" viewBox="0 0 36 36"><template v-if="closingStep(step).state==='complete'"><circle class="ring-done" cx="18" cy="18" r="16"/><path class="ring-check" d="m11.5 18.5 4.5 4.5 8.5-9"/></template><template v-else><circle class="ring-track" cx="18" cy="18" r="15"/><circle v-if="closingStep(step).state==='progress'" class="ring-fill" cx="18" cy="18" r="15" :stroke-dasharray="`${closingStep(step).percent*0.9425} 94.25`" transform="rotate(-90 18 18)"/><text v-if="closingStep(step).state==='progress'" class="ring-text" x="18" y="21.5" text-anchor="middle">{{ Math.round(closingStep(step).percent) }}%</text><circle v-else class="ring-idle" cx="18" cy="18" r="3"/></template></svg></span>
          <span class="hp-step-name">{{step.label}}</span>
          <span :id="'closing-detail-'+group.key+'-'+step.key" class="hp-dock-step-value">{{closingStep(step).value}}</span>
        </li></ol>
      </section>
      </div>


          <section v-if="workDock==='todos'" class="hp-dock-todos">
            <div v-for="todo in todos" :key="todo.scope+(todo.year||'')+todo.key" class="hp-todo-row"><button type="button" class="hp-todo-text" :class="{'hp-review':['REVIEW_NEEDED','EXPLANATION_REVIEW_NEEDED'].includes(todo.key)}" @click="go(todo)">{{todo.label}}</button><span class="hp-todo-pending">{{todo.count}}{{todo.key==='REQUEST_NEEDED'?'건':'곳'}}</span></div>
            <p v-if="!todos.length" class="muted">할 일이 없습니다.</p>
          </section>
        </div>
      </section>
      </Transition>
    </div>

    <div class="hp-scroll-content" tabindex="0" role="region" aria-label="전사 손익 콘텐츠">
    <div class="hp-kpi-top">
    <div class="hp-kpis">
      <template v-if="loading && !pnl"><section v-for="n in 3" :key="'sk'+n" class="card hp-kpi skeleton-card" aria-hidden="true"><span class="skeleton-line" style="width:30%" /><span class="skeleton-line" style="width:65%;height:26px" /><span class="skeleton-line" style="width:45%" /></section></template>
      <section v-for="kpi in pnl?.kpis" :key="kpi.key" class="card hp-kpi">
        <p class="hp-kpi-label">{{ { REVENUE: '매출', COST: '영업비용', OP: '영업이익' }[kpi.key] }}</p>
        <strong>{{ money(kpi.actual) }}<span class="hp-kpi-unit" data-copy-key="homeText.text006">{{ copy.homeText.text006 }}</span></strong>
        <p class="hp-caption" :class="tone(kpi.vsPlanAmount)" :aria-label="`계획 대비 ${signedMoney(kpi.vsPlanAmount)}억원 (${pct(kpi.vsPlanRate)})`" title="계획 대비">{{ signedMoney(kpi.vsPlanAmount) }} ({{ pct(kpi.vsPlanRate) }})</p>

      </section>
    </div>
    </div>

    <div class="hp-overview-grid">
      <div class="hp-main-column">
        <Teleport to="body" :disabled="!summaryExpanded"><div class="home-live hp-summary-portal" style="display:contents">
        <div v-if="summaryExpanded" class="hp-summary-backdrop" aria-hidden="true" @click="closeSummary"></div>
        <section ref="summaryPanel" class="hp-summary" :class="{'hp-summary-expanded':summaryExpanded}" :role="summaryExpanded ? 'dialog' : undefined" :aria-modal="summaryExpanded ? 'true' : undefined" aria-labelledby="summary-title">
      <div class="hp-section-heading"><h2 id="summary-title"><span v-if="loading && !closingPeriod" class="skeleton-line skeleton-inline" aria-hidden="true" /><template v-else>{{ periodName }}</template> <span data-copy-key="homeText.text016">{{ copy.homeText.text016 }}</span></h2><span class="hp-caption muted hp-summary-unit">단위 억원</span><button v-if="!summaryExpanded" ref="summaryExpandButton" type="button" class="hp-summary-expand hp-icon-button" aria-label="확대 보기" title="확대 보기" aria-haspopup="dialog" :aria-expanded="false" @click="expandSummary"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg></button><button v-else ref="summaryCloseButton" type="button" class="hp-summary-expand hp-icon-button" aria-label="닫기" title="닫기" @click="closeSummary"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg></button></div>
      <div v-overlay-scroll class="hp-table-scroll" tabindex="0" role="region" aria-labelledby="summary-title"><table class="hp-financial-table"><colgroup><col style="width:24%"><col v-for="column in 5" :key="column" style="width:15.2%"></colgroup>
        <thead ref="summaryHead"><tr><th rowspan="2" scope="col"><span data-copy-key="homeText.text018">{{ copy.homeText.text018 }}</span></th><th scope="col">{{ period === 'YEAR' ? '연간 전망 (실적 + 추정)' : month + '월 실적' }}</th><th colspan="2" scope="colgroup"><span data-copy-key="homeText.text007">{{ copy.homeText.text007 }}</span></th><th colspan="2" scope="colgroup"><span>{{ period === 'YEAR' ? '전년 실적 대비' : copy.homeText.text019 }}</span></th></tr><tr><th scope="col"><span data-copy-key="homeText.text020">{{ copy.homeText.text020 }}</span></th><th scope="col"><span data-copy-key="homeText.text021">{{ copy.homeText.text021 }}</span></th><th scope="col"><span data-copy-key="homeText.text022">{{ copy.homeText.text022 }}</span></th><th scope="col"><span data-copy-key="homeText.text021">{{ copy.homeText.text021 }}</span></th><th scope="col"><span data-copy-key="homeText.text022">{{ copy.homeText.text022 }}</span></th></tr></thead>
        <tbody>
          <template v-if="loading && !detailRows.length"><tr v-for="n in 8" :key="'sk'+n" class="skeleton-row" aria-hidden="true"><td v-for="c in 6" :key="c"><span class="skeleton-line" :style="{width: c===1 ? '55%' : '60%', marginLeft: c===1 ? 0 : 'auto'}" /></td></tr></template>
          <tr v-for="(row, index) in detailRows" :key="row.reportItemId || row.kind + ':' + index" :class="['hp-level-' + Math.min(Math.max(row.level, 1), 3), { 'hp-subrow': row.level > 1, 'hp-emphasis-row': row.level <= 1, 'hp-sticky-parent': parentLevels.has(row.reportItemId) }]" :style="{ '--hp-parent-top': (summaryHeadHeight + (row.level - 1) * 32) + 'px' }"><th scope="row" :style="{ paddingLeft: (12 + row.level * 12) + 'px' }">{{ row.name }}</th><td>{{ money(row.actual) }}</td><td :class="tone(row.vsPlanAmount)">{{ signedMoney(row.vsPlanAmount) }}</td><td :class="tone(row.vsPlanAmount)">{{ pct(row.vsPlanRate) }}</td><td :class="tone(row.vsPrevEstimateAmount)">{{ signedMoney(row.vsPrevEstimateAmount) }}</td><td :class="tone(row.vsPrevEstimateAmount)">{{ pct(row.vsPrevEstimateRate) }}</td></tr>

        </tbody>
        <tfoot v-if="profitRows.length || pnl?.opMargin">
          <tr v-for="(row, index) in profitRows" :key="row.reportItemId || 'profit:' + index" class="hp-profit-row" :style="{ '--hp-footer-offset': ((profitRows.length - index - 1 + (pnl?.opMargin ? 1 : 0)) * 32) + 'px' }"><th scope="row">{{ row.name }}</th><td>{{ money(row.actual) }}</td><td :class="tone(row.vsPlanAmount)">{{ signedMoney(row.vsPlanAmount) }}</td><td :class="tone(row.vsPlanAmount)">{{ pct(row.vsPlanRate) }}</td><td :class="tone(row.vsPrevEstimateAmount)">{{ signedMoney(row.vsPrevEstimateAmount) }}</td><td :class="tone(row.vsPrevEstimateAmount)">{{ pct(row.vsPrevEstimateRate) }}</td></tr>
          <tr v-if="pnl?.opMargin" class="hp-emphasis-row"><th scope="row"><span data-copy-key="homeText.text023">{{ copy.homeText.text023 }}</span></th><td>{{ pct(pnl.opMargin.actualRate) }}</td><td>{{ point(pnl.opMargin.vsPlanPoint) }}</td><td>—</td><td>{{ point(pnl.opMargin.vsPrevEstimatePoint) }}</td><td>—</td></tr>
        </tfoot>
      </table></div>
    </section>
        </div></Teleport>
        <section class="card hp-businesses" aria-labelledby="business-title">
        <div class="hp-section-heading"><h2 id="business-title"><span data-copy-key="homeText.text033">{{ copy.homeText.text033 }}</span></h2><span class="hp-caption muted">단위 억원</span></div>
        <div v-overlay-scroll class="hp-table-scroll" tabindex="0" role="region" aria-labelledby="business-title"><table class="hp-business-table"><colgroup><col style="width:24%"><col v-for="column in 4" :key="column" style="width:19%"></colgroup><thead><tr><th scope="col">사업부</th><th scope="col">매출</th><th scope="col">영업비용</th><th scope="col">영업이익</th><th scope="col" title="영업이익의 계획 대비 차액">계획 대비</th></tr></thead><tbody><template v-if="loading && !divisions"><tr v-for="n in 5" :key="'sk'+n" class="skeleton-row" aria-hidden="true"><td v-for="c in 5" :key="c"><span class="skeleton-line" :style="{width: c===1 ? '65%' : '60%', marginLeft: c===1 ? 0 : 'auto'}" /></td></tr></template><tr v-for="item in divisions?.columns" :key="item.organization.id"><th scope="row">{{ item.organization.name }}</th><td>{{ money(item.revenue) }}</td><td>{{ money(subtract(item.revenue, item.op)) }}</td><td>{{ money(item.op) }}</td><td :class="tone(item.vsPlanAmount)">{{ signedMoney(item.vsPlanAmount) }}</td></tr><tr v-for="item in divisions?.pending" :key="'pending:' + item.organization.id" class="hp-business-pending"><th scope="row" :title="`${pendingLabel(item.status)} · 손익에 아직 반영되지 않았습니다`">{{ item.organization.name }}</th><td v-for="column in 4" :key="column">-</td></tr><tr v-if="!divisions?.columns?.length && !divisions?.pending?.length && !loading"><td colspan="5" class="hp-table-empty"><span data-copy-key="homeText.text038">{{ copy.homeText.text038 }}</span></td></tr></tbody></table></div>
      </section>
      </div>
      <aside class="hp-side-column" aria-label="주요 손익 지표와 분석">
        <section class="card hp-recent-cells" aria-labelledby="recent-cells-title">
          <div class="hp-section-heading"><h2 id="recent-cells-title">최근 본 셀</h2></div>
          <ul v-if="store.recentCells.length" class="hp-recent-cell-list"><li v-for="cell in store.recentCells.slice(0,5)" :key="cell.id"><button type="button" :disabled="store.busy" @click="openRecentCell(cell)"><span class="hp-recent-cell-title">{{cell.name}}</span><span class="hp-recent-cell-meta">{{cell.organizationName}}<span v-if="cell.sourceCell"> · {{cell.sourceCell}}</span></span></button></li></ul>
          <p v-else class="hp-caption muted hp-recent-empty">아직 열어본 셀 항목이 없습니다.</p>
        </section>


        <section class="card hp-waterfall" :class="{ 'hp-is-empty': !bars.length }" aria-labelledby="waterfall-title">
      <div class="hp-section-heading"><h2 id="waterfall-title"><span data-copy-key="homeText.text024">{{ copy.homeText.text024 }}</span></h2><span class="hp-caption muted">단위 억원</span></div>
      <div v-if="loading && !bars.length" class="skeleton-card hp-flow-skeleton" aria-hidden="true"><span v-for="n in 6" :key="n" class="skeleton-line" :style="{width: [92,70,54,40,30,62][n-1]+'%', height:'18px'}" /></div>
      <ol v-if="bars.length" class="hp-flow" aria-label="매출에서 비용 분류별 금액을 차감한 영업이익 흐름"><li v-for="(bar, index) in flowRows" :key="bar.reportItemId || bar.key + ':' + index" class="hp-flow-row" tabindex="0" :title="waterfallStepDescription(bar)" :aria-label="waterfallStepDescription(bar)" :class="bar.cost ? 'hp-flow-cost' : bar.key === 'OP' ? 'hp-flow-profit' : 'hp-flow-total'"><span class="hp-flow-name">{{ bar.name }}</span><span class="hp-flow-track"><i :style="{ left: bar.left + '%', width: bar.width + '%' }"></i></span><span class="hp-flow-value">{{ bar.cost ? '−' : '' }}{{ money(bar.amount) }}</span></li></ol>
            <p v-if="!bars.length && !loading" class="muted hp-caption hp-empty"><span data-copy-key="homeText.text028">{{ copy.homeText.text028 }}</span></p>
    </section>
        <section class="card hp-causes" :class="{ 'hp-is-empty': !driverGroups.some(group => group.items.length) }" aria-labelledby="causes-title">
        <div class="hp-section-heading"><h2 id="causes-title"><span data-copy-key="homeText.text029">{{ copy.homeText.text029 }}</span></h2><span class="hp-caption muted">단위 억원</span></div>
        <h3 :class="tone(drivers?.total)"><span data-copy-key="homeText.text031">{{ copy.homeText.text031 }}</span> {{ signedMoney(drivers?.total) }} <span data-copy-key="homeText.text006">{{ copy.homeText.text006 }}</span></h3>
        <section v-for="group in driverGroups" :key="group.key" class="hp-driver-group">
          <div v-for="item in group.items" :key="item.organization.id + ':' + item.reportItemId" class="hp-cause"><div class="hp-cause-heading"><span>{{ item.reportItemName }} | {{ item.organization.name }}</span><strong :class="tone(item.opDiff)">{{ signedMoney(item.opDiff) }}</strong></div><div class="hp-cause-track"><div :class="direction(item.opDiff) < 0 ? 'decrease' : 'increase'" :style="{ width: Math.abs(Number(item.opDiff)) / driverMax * 100 + '%' }"></div></div></div>
          <p v-if="!group.items.length && !loading" class="hp-caption muted">해당 항목 없음</p>
        </section>
      </section>
      </aside>
    </div>

    </div>
  </div>
</template>

<style scoped>
.home-panel.home-live { height:var(--home-height,calc(100dvh - 160px)); min-height:0; overflow:hidden; }
.hp-header { flex-shrink:0; }
.hp-scroll-content { flex:1; min-height:0; overflow-y:auto; overscroll-behavior-y:contain; display:flex; flex-direction:column; gap:12px; scrollbar-width:none; }
.hp-scroll-content > * { flex-shrink:0; }
.hp-scroll-content::-webkit-scrollbar { display:none; }
</style>
