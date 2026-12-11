<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from './live-store.js'
import { applyChanges, archiveQuery, asksHow, conditionText, contextFor, DESTINATIONS, followUpFrom, hitPath, hitRound, hitTarget, isLeadingFollowUp, matchDestination, matchPage, needsInterpretation, parseExplanationQuery, looksLikeExplanationSearch, resolveHelperNavigation, statusKind } from './helper-guide.js'
import { requestHelperTarget } from './helper-target.js'
import { helperScreenContext } from './helper-context.js'
import { helperActions, helperFrequentQuestions, helperScope, helperScopeKey, helperScopeLabel, helperIntent, helperReadBase, helperQuestionScope, helperExplanationScope, helperErrorMessage, unresolvedHelperOrganization } from './helper-assistance.js'
import { readHelperPnl, readHelperProgress } from './helper-data.js'
import './helper.css'
import './helper-theme.css'

/** 현재 화면의 기준으로 조회·소명 검색·사용 안내를 연결하는 플랫폼 헬퍼.
 * 금액과 업무 상태는 기존 읽기 API로 확인한다. 업무 변경은 해당 화면의 기존 확인 절차에서 실행한다. */
const store = useAppStore(), route = useRoute(), router = useRouter()
const open = ref(false), input = ref(''), busy = ref(false), log = ref([]), chat = ref(null), query = ref(null), launcher = ref(null), panel = ref(null)
const context = computed(() => contextFor(String(route.name || '')))
const scope = computed(() => helperScope(route, store, helperScreenContext.value))
const scopeKey = computed(() => helperScopeKey(scope.value))
const scopeLabel = computed(() => helperScopeLabel(scope.value))
const shortcuts = computed(() => helperActions(String(route.name || '')))
const frequentQuestions = computed(() => {
  const questions = [...shortcuts.value, ...helperFrequentQuestions(String(route.name || ''))]
  return questions.filter((item, index) => !questions.slice(0, index).some(previous => previous.question === item.question || previous.label === item.label))
})
const suggestionsOpen = ref(true)
const busyVisible = ref(false), lastRead = ref(null), contextChanged = ref(false)
let activeTurn = null, scopeRevision = 0
// 한 번의 질문(turn)이 보내는 모든 읽기 요청의 수명. 계정·화면 기준이 바뀌면 진행 중인 요청과 그 뒤에 이어질 요청을 함께 취소한다.
let turnRequests = null
watch(busy, (value, previous, onCleanup) => {
  busyVisible.value = false
  if (!value) return
  const timer = setTimeout(() => { busyVisible.value = true }, 280)
  onCleanup(() => clearTimeout(timer))
})
// 직전 소명 검색 조건 한 건(세션 메모리). 새 검색이나 사용자 변경(로그아웃)에서 바뀌거나 지워진다. 확정되지 않은 조건은 채우지 않는다.
const memory = ref(null)
let nextId = 1, generation = 0
watch(() => store.actor?.id, () => { turnRequests?.abort(); generation++; memory.value = null; lastRead.value = null; log.value = []; suggestionsOpen.value = true })
watch(scopeKey, (next, previous) => {
  if (next === previous) return
  turnRequests?.abort()
  scopeRevision++
  memory.value = null; lastRead.value = null
  contextChanged.value = log.value.length > 0
}, { flush: 'sync' })
onBeforeUnmount(() => { turnRequests?.abort(); generation++; document.removeEventListener('keydown', onEscape) })
// 헬퍼가 열려 있는 동안은 포커스가 본문에 있어도 Esc로 닫는다.
function onEscape(event) { if (event.key === 'Escape' && open.value) hide() }
onMounted(() => document.addEventListener('keydown', onEscape))


/** 요청 시작 시점의 사용자·화면 기준이 유지되는지 확인한다.
 * Args: 없음. Returns: 현재 요청이면 true. Raises: 없음. Side Effects: 없음. */
function turnCurrent() {
  return !activeTurn || (activeTurn.revision === scopeRevision && activeTurn.key === scopeKey.value && activeTurn.actor === store.actor?.id)
}

/** 이번 질문의 수명에 묶인 읽기 요청을 보낸다. 계정·화면 기준이 바뀌어 수명이 끝나면 요청이 취소된다.
 * 늦게 온 응답을 화면에서 버리는 것만으로는 그 응답이 시작하는 후속 조회를 막지 못하므로 요청 자체를 질문 수명에 묶는다.
 * Args: path·options store.api와 같음. Returns: 응답 Promise. Raises: 취소되면 AbortError. Side Effects: 읽기 요청. */
function turnApi(path, options = {}) {
  return store.api(path, turnRequests ? { ...options, signal: turnRequests.signal } : options)
}

/** 대화 한 줄을 추가하고 새 답변의 시작 부분을 보여 준다. 기준 변경 뒤 늦은 응답은 버린다.
 * Args: item 응답 카드. Returns: Promise<void>. Raises: 없음. Side Effects: 메모리 대화·스크롤 갱신. */
async function push(item) {
  if (!turnCurrent()) return
  const id = nextId++
  log.value.push({ id, ...item })
  await nextTick()
  const message = chat.value?.querySelector?.(`[data-helper-message="${id}"]`)
  if (message) chat.value.scrollTop += message.getBoundingClientRect().top - chat.value.getBoundingClientRect().top - 16
}
async function show() {
  open.value = true
  await nextTick()
  query.value?.focus()
}
function hide() {
  open.value = false
  nextTick(() => launcher.value?.focus())
}

/** 사업부 목록을 한 번 불러온다. Returns: [{id, name}]. Raises: 조회 오류는 빈 목록으로 처리한다. */
async function organizations() {
  try {
    if (!store.organizations.length) await store.loadOrganizations()
  } catch { /* 사업부를 모르면 소명 질문은 사업부를 되묻는다 */ }
  return (store.organizations || []).map(org => ({ id: String(org.id), name: org.name, code: org.code }))
}

/** 화면 안 요소를 ID·등록된 속성·제목으로 찾는다.
 * Args: spec 등록된 목적지 명세. Returns: 요소 또는 null. Raises: 없음. Side Effects: DOM 읽기. */
function findTarget(spec) {
  if (!spec) return null
  if (spec.id) return document.getElementById(spec.id)
  if (spec.attr) return document.querySelector(`[data-helper-target="${spec.attr}"]`)
  const scope = document.getElementById('main-content') || document
  const tags = spec.tags === 'main h2' ? 'h2' : spec.tags
  return [...scope.querySelectorAll(tags)].find(el => !spec.text || el.textContent.replace(/\s+/g, ' ').includes(spec.text)) || null
}
/** 렌더링된 목적지로 이동하고 해당 부분만 강조한다.
 * Args: spec 목적지, ticket 이동 세대. Returns: Promise<boolean> 이동 성공 여부.
 * Raises: DOM 오류. Side Effects: 접힌 섹션 펼침·포커스·스크롤·강조 변경. */
async function focusTarget(spec, ticket) {
  for (let tries = 0; tries < 40; tries++) {
    if (ticket !== generation) return false
    const el = findTarget(spec)
    if (el) {
      for (let node = el; node; node = node.parentElement) if (node.tagName === 'DETAILS' && !node.open) node.open = true
      if (!el.hasAttribute('tabindex') && !/^(BUTTON|SUMMARY|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.setAttribute('tabindex', '-1')
      el.focus({ preventScroll: true })
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      document.querySelectorAll('.helper-focus-highlight').forEach(target => target.classList.remove('helper-focus-highlight'))
      el.classList.remove('helper-focus-highlight')
      void el.offsetWidth
      el.classList.add('helper-focus-highlight')
      return true
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}
function sameLocation(name, queryObject) {
  if (route.name !== name) return false
  const current = route.query || {}, wanted = queryObject || {}
  const keys = new Set([...Object.keys(current), ...Object.keys(wanted)])
  return [...keys].every(key => String(current[key] ?? '') === String(wanted[key] ?? ''))
}
/** 바로가기: 다른 화면이면 Vue Router로 이동하고, 화면에 목적지를 요청한 뒤 대상에 포커스를 보낸다.
 * Args: dest {page, id, query?, target?, params?}. Returns: Promise<void>. Raises: 라우트 이동 오류.
 * Side Effects: 월간 조회 기간·라우트·화면 상태·포커스 변경, 읽기 API 호출. 업무 데이터 변경 없음. */
async function go(dest) {
  const ticket = ++generation
  if (dest.page === 'annual-request' && !String(route.name).startsWith('annual') && scope.value.year) {
    store.notificationTarget = { year: scope.value.year }
  }
  if (dest.page === 'monthly' && dest.params?.year && dest.params?.month) {
    store.monthlyPeriod = { year: dest.params.year, month: dest.params.month }
    try { await store.loadMonthly() } catch (cause) { return push({ kind: 'error', text: helperErrorMessage(cause) }) }
    if (ticket !== generation) return
  }
  if (!sameLocation(dest.page, dest.query)) await router.push({ name: dest.page, query: dest.query })
  if (ticket !== generation) return
  requestHelperTarget({ page: dest.page, id: dest.id, ...(dest.params || {}) })
  open.value = false
  const found = dest.target ? await focusTarget(dest.target, ticket) : true
  if (!found && dest.target && ticket === generation) {
    open.value = true
    await push({ kind: 'text', text: '화면은 열었지만 해당 위치를 찾지 못했어요. 화면 위쪽부터 확인해 주세요.' })
  }
}

const destById = id => DESTINATIONS.find(dest => dest.id === id)
function destinationReply(dest) {
  if (dest.how?.guideOnly) return procedureReply(dest)
  const pageTitle = contextFor(dest.page).title
  push({ kind: 'place', path: pageTitle === dest.place || !dest.place ? pageTitle : `${pageTitle} › ${dest.place}`, label: `${dest.place} 위치로 이동`, dest, note: dest.note || '' })
}
/** 등록된 절차 설명(짧은 문장들)과 바로가기. 바로가기는 화면 이동·펼치기·포커스까지만 한다. */
function procedureReply(dest) {
  const buttons = [...(dest.how.guideOnly ? [] : [dest]), ...(dest.how.also || []).map(destById).filter(Boolean)].map(item => ({ label: `${item.place} 위치로 이동`, dest: item }))
  push({ kind: 'procedure', title: contextFor(dest.page).title === dest.place ? dest.place : `${contextFor(dest.page).title} › ${dest.place}`, steps: dest.how.steps, buttons, note: dest.note || '' })
}
/** 수치 질문은 기존 API로 읽고 반영 판정은 근거 화면에 연결한다.
 * Args: kind 질문 종류, text 원문. Returns: Promise<void>. Raises: 조회 오류. Side Effects: 읽기 요청·대화 갱신. */
async function statusReply(kind, text = '영업이익 알려줘') {
  if (kind === 'reflection') {
    return push({ kind: 'places', text: '반영 상태와 판단 근거를 함께 확인하세요.',
      buttons: [{ label: '소명 추적 열기', dest: { page: 'insights', id: 'page' } }, { label: '처리 이력', dest: destById('insights-history') }] })
  }
  if (!/(영업\s*이익|매출|영업\s*비용|손익|계획|실적)/.test(text)) {
    return push({ kind: 'help', text: '확인할 항목을 선택해 주세요.', actions: [
      { label: '영업이익', question: '영업이익 알려줘' }, { label: '매출', question: '매출 알려줘' }, { label: '영업비용', question: '영업비용 알려줘' },
    ] })
  }
  return readData('pnl', text)
}

/** 질문 조건을 고정해 기존 조회 API의 결과를 업무 카드로 추가한다.
 * Args: kind pnl/progress, text 원문, base 직전 또는 현재 화면 기준.
 * Returns: Promise<void>. Raises: API 오류. Side Effects: GET 호출·대화와 직전 조회 갱신. */
async function readData(kind, text, base = null, period = null, chosenOrganization = null) {
  const orgs = await organizations()
  base = base || helperReadBase(text, scope.value, lastRead.value?.scope, orgs)
  if (!chosenOrganization && unresolvedHelperOrganization(text, orgs)) {
    return push({ kind: 'readchoice', text: '조직명을 찾지 못했습니다. 확인할 조직을 선택해 주세요.', orgs, queryKind: kind, question: text, queryScope: base })
  }
  // 조회 API는 한 번에 한 기간만 읽는다. 질문에 기간이 둘 이상이면 한쪽만 답하지 않고 기간을 고르게 한다.
  const asked = period ? [] : parseExplanationQuery(text, orgs).periods
  if (asked.length > 1) return push({ kind: 'periodchoice', text: '한 번에 한 기간만 조회할 수 있어요. 먼저 볼 기간을 골라 주세요.', periods: asked, queryKind: kind, question: text, queryScope: base, chosenOrganization })
  const selected = helperQuestionScope(text, base, orgs, period)
  if (chosenOrganization) Object.assign(selected, { organizationId: chosenOrganization.id, organizationName: chosenOrganization.name })
  if (!turnCurrent()) return
  if (base.loading) return push({ kind: 'text', text: '화면의 기준 자료를 불러온 뒤 다시 선택해 주세요.' })
  if (!selected.year || (!(kind === 'progress' && selected.requestType === 'ANNUAL_PLAN') && !selected.month)) {
    return push({ kind: 'places', text: '조회할 기간을 먼저 선택해 주세요.', buttons: [
      { label: '손익 기준 선택', dest: { page: 'home', id: 'page' } },
      { label: '월간 관리', dest: { page: 'monthly', id: 'page' } },
      { label: '연간 계획', dest: { page: 'annual', id: 'page' } },
    ] })
  }
  if (activeTurn) activeTurn.readScope = { ...selected }
  const result = kind === 'progress'
    ? await readHelperProgress(turnApi, selected, { pendingOnly: !/진행|현황|상태/.test(text) || /미제출|안\s*(냈|낸|내)/.test(text) })
    : await readHelperPnl(turnApi, selected)
  if (!turnCurrent()) return
  const resolved = { ...selected, ...result.resolvedScope }
  memory.value = null
  lastRead.value = { kind, scope: resolved, question: text }
  await push({ ...result, queryKind: kind, queryScope: resolved, question: text })
}

/** 결과와 같은 요청 기간의 조직 상세를 열도록 목적지를 만든다.
 * Args: item 조회 카드, row 조직 행. Returns: 기존 화면 목적지. Raises: 없음. Side Effects: 없음. */
function progressDestination(item, row) {
  const annual = item.queryScope.requestType === 'ANNUAL_PLAN'
  return { page: annual ? 'annual' : 'monthly', id: 'helper-organization',
    params: { organizationId: row.organizationId, year: item.queryScope.year, month: item.queryScope.month },
    target: { id: `${annual ? 'annual' : 'monthly'}-org-${row.organizationId}` } }
}

/** 현재 업무에 맞는 기존 요청·검토 화면의 안내를 제공한다.
 * Args: text 질문. Returns: 처리 여부. Raises: 없음. Side Effects: 대화 카드 추가. */
function taskHelp(text) {
  if (!/(소명\s*요청|재제출|다시\s*요청|보완\s*요청)/.test(text)) return false
  const annual = scope.value.requestType === 'ANNUAL_PLAN'
  const dest = { page: annual ? 'annual' : 'monthly', id: 'page' }
  push({ kind: 'procedure', title: annual ? '연간 계획 검토' : /소명/.test(text) ? '소명 요청' : '재제출 요청',
    steps: /소명/.test(text) && !annual
      ? ['조직의 제출본에서 검토할 항목을 선택하세요.', '소명 요청 내용과 대상을 확인한 뒤 보내세요.']
      : ['조직의 제출본과 검토 내용을 확인하세요.', '재제출 사유를 작성한 뒤 요청을 보내세요.'],
    buttons: [{ label: '제출본 검토 열기', dest: scope.value.organizationId ? progressDestination({ queryScope: scope.value }, { organizationId: scope.value.organizationId }) : dest }] })
  return true
}
/** 이 질문에 맞는 등록 항목 안내: 절차를 묻고 설명이 있으면 절차, 아니면 위치. */
function destinationOrProcedure(dest, text) {
  return asksHow(text) && dest.how ? procedureReply(dest) : destinationReply(dest)
}

/** 소명 검색 한 번: 서버의 승인본 읽기 전용 검색을 부른다. Returns: {items, years, truncated}. */
async function searchExplanations({ orgId, year, month, keywords }) {
  const params = new URLSearchParams({ limit: '12' })
  if (orgId) params.set('organizationId', orgId)
  if (year) params.set('year', String(year))
  if (month) params.set('month', String(month))
  if (keywords.length) params.set('q', keywords.join(' '))
  return turnApi(`/api/v1/archive/explanations?${params}`)
}
function hitDestination(hit) {
  return { page: 'organizations', id: 'archive-explanation', query: archiveQuery(hit), params: { ...archiveQuery(hit) }, target: { attr: 'archive-explanation' } }
}
const searchTargets = orgs => (orgs.length ? orgs.slice(0, 3) : [null])
async function searchAll(parsed, keywords = parsed.keywords) {
  const results = await Promise.all(searchTargets(parsed.orgs).map(org => searchExplanations({ orgId: org?.id, year: parsed.year, month: parsed.month, keywords })))
  return { items: results.flatMap(result => result.items), years: [...new Set(results.flatMap(result => result.years))].sort((a, b) => b - a), truncated: results.some(result => result.truncated),
    itemNames: [...new Set(results.flatMap(result => result.itemNames || []))] }
}
/** AI 해석 API 호출. 질문 한 줄과 필요한 검색 조건만 보낸다. Raises: 호출 오류(호출부가 규칙 안내로 대신한다). */
function interpretCall(question, extra = {}) {
  return turnApi('/api/v1/helper/interpret', { method: 'POST', body: { question, ...extra } })
}
const contextOf = conditions => ({ organization: conditions.orgs?.length === 1 ? conditions.orgs[0].name : null, year: conditions.year || null, month: conditions.month || null, keywords: conditions.keywords || [] })

/** 같은 검색 조건의 승인본 소명을 찾고 부족한 조건을 선택하게 한다.
 * Args: parsed 검색 조건, ask 질문, options.suggested 검색어 보완 여부.
 * Returns: Promise<void>. Raises: 조회 오류. Side Effects: 읽기 API·검색 기억·대화 갱신. */
async function findExplanation(parsed, ask, { suggested = false, organizationChosen = false } = {}) {
  if (!turnCurrent()) return
  const availableOrganizations = await organizations()
  if (!organizationChosen && unresolvedHelperOrganization(ask, availableOrganizations)) {
    const keywords = parsed.keywords.filter(word => !unresolvedHelperOrganization(word, availableOrganizations))
    return push({ kind: 'orgchoice', text: '조직명을 찾지 못했습니다. 확인할 조직을 선택해 주세요.', orgs: availableOrganizations, parsed: { ...parsed, orgs: [], keywords }, ask })
  }
  lastRead.value = null
  if (!parsed.orgs.length && !parsed.keywords.length && !(parsed.year && parsed.month)) {
    const all = await organizations()
    if (!all.length) return push({ kind: 'error', text: '선택할 조직이 없습니다. 조직 목록을 확인해 주세요.', retry: ask })
    await push({ kind: 'orgchoice', text: '어느 사업부의 소명인지 골라 주세요.', orgs: all, parsed, ask })
    return
  }
  if (!parsed.month && !parsed.keywords.length && !parsed.year) {
    await push({ kind: 'monthchoice', text: '확인할 소명의 월을 선택해 주세요.', parsed, ask })
    return
  }
  memory.value = { orgs: parsed.orgs.slice(0, 3), year: parsed.year || null, month: parsed.month || null, keywords: [...parsed.keywords] }
  const found = await searchAll(parsed)
  if (!turnCurrent()) return
  if (!found.items.length) return await noResult(parsed, ask, suggested, found.itemNames)
  const conditions = conditionText(memory.value)
  if (!parsed.year && found.years.length > 1) {
    await push({ kind: 'yearchoice', text: '여러 연도에서 찾았어요. 연도를 골라 주세요.', years: found.years, parsed, ask, conditions })
    return
  }
  await push({ kind: 'hits', text: found.items.length === 1 ? '소명 위치를 찾았어요.' : '찾은 위치 중에서 골라 주세요.', items: found.items, truncated: found.truncated, conditions })
}

/** 빈 검색에 조건 선택을 제공하고 필요한 경우 검색어 후보를 확인한다.
 * Args: parsed 검색 조건, ask 질문, suggested 이미 보완했는지 여부.
 * Returns: Promise<void>. Raises: 조회 오류. Side Effects: 해석 API·승인본 읽기·대화 갱신. */
async function noResult(parsed, ask, suggested, itemNames = []) {
  const conditions = conditionText(memory.value || parsed)
  const again = { kind: 'emptysearch', text: '이 조건에 맞는 승인본 소명이 없습니다.', conditions, parsed, ask }
  // 대체 검색어는 서버가 같은 범위에서 소명이 있는 항목 이름 안에서만 고른다. 그 범위에 항목이 하나도 없으면 AI를 부르지 않는다.
  if (suggested || !parsed.keywords.length || !itemNames.length) return push(again)
  let words = []
  try { words = (await interpretCall(ask, { failedKeywords: parsed.keywords, lastSearch: contextOf(parsed) })).suggestions || [] } catch (cause) { if (cause?.name === 'AbortError') throw cause /* AI를 못 쓰면 직접 검색 안내만 한다 */ }
  const candidates = []
  for (const word of words.slice(0, 2)) {
    const keywords = word.split(/\s+/).filter(Boolean).slice(0, 5)
    if (!keywords.length) continue
    const result = await searchAll(parsed, keywords)
    if (result.items.length) candidates.push({ word, keywords, count: result.items.length })
  }
  if (candidates.length === 1) {
    await push({ kind: 'text', text: `‘${parsed.keywords.join(' ')}’는 찾지 못해 비슷한 말 ‘${candidates[0].word}’로 다시 찾았어요.` })
    return findExplanation({ ...parsed, keywords: candidates[0].keywords }, ask, { suggested: true })
  }
  if (candidates.length > 1) return push({ kind: 'candidates', text: `‘${parsed.keywords.join(' ')}’는 찾지 못했어요. 비슷한 말로 찾아볼까요?`, candidates, parsed, ask })
  return push(again)
}

/** 직전 검색에서 바뀐 조건으로 소명을 다시 찾는다.
 * Args: next 새 조건, ask 질문. Returns: Promise<void>. Raises: 조회 오류.
 * Side Effects: 읽기 요청·검색 기억·대화 갱신. */
async function runFollowUp(next, ask) {
  return findExplanation({ orgs: next.orgs || next.conditions?.orgs, year: next.year, month: next.month, keywords: next.keywords }, ask)
}

/** 한 번의 도움 요청을 같은 사용자·화면 기준으로 처리한다.
 * Args: work 비동기 처리, userText 사용자 선택 문구, retry 재시도 질문.
 * Returns: Promise<void>. Raises: 없음(오류 카드로 변환). Side Effects: 대화·로딩 상태 갱신. */
async function runRequest(work, userText, retry = userText) {
  if (busy.value) return
  busy.value = true
  if (userText) suggestionsOpen.value = false
  activeTurn = { key: scopeKey.value, actor: store.actor?.id, scope: { ...scope.value }, revision: scopeRevision }
  const requests = turnRequests = new AbortController()
  contextChanged.value = false
  try {
    if (userText) await push({ kind: 'user', text: userText })
    await work()
  } catch (cause) {
    await push({ kind: 'error', text: helperErrorMessage(cause), retry, basis: helperScopeLabel(activeTurn.readScope || activeTurn.scope) })
  } finally { if (turnRequests === requests) turnRequests = null; activeTurn = null; busy.value = false }
}

/** 조회·사용 안내·소명 검색을 구분하고 기존 자유 입력 해석으로 연결한다.
 * Args: raw 질문. Returns: Promise<void>. Raises: 없음(오류 카드로 변환).
 * Side Effects: 읽기 API·화면 대화 갱신. 업무 변경 없음. */
async function answer(raw) {
  const text = raw.trim()
  if (!text || busy.value) return
  return runRequest(async () => {
    const navigation = resolveHelperNavigation(text, {}, { annual: scope.value.requestType === 'ANNUAL_PLAN' })
    if (navigation?.kind === 'unavailable') return push({ kind: 'text', text: navigation.text })
    if (navigation?.dest?.how?.guideOnly && (asksHow(text) || /어디|위치/.test(text))) return procedureReply(navigation.dest)
    const initialIntent = helperIntent(text, lastRead.value?.kind)
    if (initialIntent === 'basis') return push({ kind: 'basis', text: helperScopeLabel(scope.value) || '이 화면에는 선택된 조회 기간이 없습니다.', title: context.value.title })
    if (initialIntent === 'reflection') return statusReply('reflection', text)
    if (taskHelp(text)) return
    const guide = matchDestination(text)
    if (guide && (asksHow(text) || /어디|위치/.test(text)) && initialIntent == null) return destinationOrProcedure(guide, text)
    if (scope.value.loading && ['pnl', 'progress', 'explanation', 'followup'].includes(initialIntent)) {
      return push({ kind: 'text', text: '화면의 조회 기준을 확인 중입니다. 조회가 끝나면 다시 선택해 주세요. 사용 방법이나 기능 위치는 바로 안내할 수 있습니다.' })
    }
    const orgs = await organizations()
    if (!turnCurrent()) return
    const intent = helperIntent(text, lastRead.value?.kind)
    if (intent === 'basis') return push({ kind: 'basis', text: helperScopeLabel(scope.value) || '이 화면에는 선택된 조회 기간이 없습니다.', title: context.value.title })
    if (intent === 'reflection') return statusReply('reflection', text)
    if (taskHelp(text)) return
    if (intent === 'unsupported-metric') return push({ kind: 'places', text: '이 항목은 관련 화면에서 확인해 주세요.', buttons: [
      { label: '손익 참고자료', dest: destById('reports-pnl') }, { label: '사업부별 손익', dest: destById('home-divisions') },
    ] })
    if (intent === 'pnl' || intent === 'progress' || intent === 'followup') {
      if (intent === 'pnl' && /(가장|순위|어느\s*조직|조직별|사업부별)/.test(text)) return push({ kind: 'places', text: '사업부별 계획 대비 차이를 확인하세요.', buttons: [{ label: '사업부별 손익', dest: destById('home-divisions') }] })
      const kind = intent === 'followup' ? lastRead.value.kind : intent
      const base = helperReadBase(text, scope.value, lastRead.value?.scope, orgs)
      const named = parseExplanationQuery(text, orgs).orgs
      const otherOrg = !named.length && /다른\s*(조직|사업부|부문)/.test(text)
      if (named.length > 1 || otherOrg) return push({ kind: 'readchoice', text: '확인할 조직을 선택해 주세요.', orgs: otherOrg ? orgs : named, queryKind: kind, question: text, queryScope: base })
      return readData(kind, text, base)
    }
    if (intent === 'explanation') {
      const base = helperReadBase(text, scope.value, lastRead.value?.scope, orgs)
      const next = memory.value && /그럼|그러면|도\s*보여/.test(text) ? followUpFrom(text.replace(/소명(?:도)?/g, ''), orgs, memory.value) : null
      return next ? runFollowUp(next, text) : findExplanation(helperExplanationScope(text, base, orgs), text)
    }
    const searchLike = looksLikeExplanationSearch(text, orgs)
    const dest = matchDestination(text)
    if (dest && !searchLike) return destinationOrProcedure(dest, text)
    if (lastRead.value && !/소명/.test(text) && followUpFrom(text, orgs, { orgs: [], year: lastRead.value.scope.year, month: lastRead.value.scope.month, keywords: [] })) {
      return readData(lastRead.value.kind, text)
    }
    const follow = followUpFrom(text, orgs, memory.value)
    if (follow) return await runFollowUp(follow, text)
    const kind = !searchLike ? statusKind(text) : null
    if (kind) return await statusReply(kind, text)
    if (searchLike) return await findExplanation(helperExplanationScope(text, scope.value, orgs), text)
    const page = matchPage(text)
    if (page) return push({ kind: 'place', path: page.title, label: `${page.title}으로 이동`, dest: { page: page.page, id: 'page' } })
    if (isLeadingFollowUp(text) && !memory.value) return push({ kind: 'text', text: '이어서 물어볼 직전 검색이 없어요. 사업부·월·항목을 함께 알려 주세요. 예: ‘B2B사업부 4월 검수 소명’' })
    if (needsInterpretation(text, orgs)) return await interpretWithAi(text, orgs)
    await push({ kind: 'help', text: '확인할 내용이나 하려는 작업을 골라 주세요.', actions: shortcuts.value })
  }, text)
}

/** 자유 입력의 의도를 기존 해석 API로 받고 등록된 기능에 연결한다.
 * Args: text 질문, orgs 권한 있는 조직 목록. Returns: Promise<void>. Raises: 후속 조회 오류.
 * Side Effects: 해석 API·읽기 조회·대화 갱신. 해석 실패 시 기능 선택 버튼을 표시한다. */
async function interpretWithAi(text, orgs) {
  let result
  try { result = await interpretCall(text, memory.value ? { lastSearch: contextOf(memory.value) } : {}) }
  catch {
    return push({ kind: 'help', text: '질문을 해석하지 못했습니다. 필요한 도움을 선택해 주세요.', actions: shortcuts.value })
  }
  if (!turnCurrent()) return
  const resolveOrgs = name => orgs.filter(org => name && parseExplanationQuery(name, [org]).orgs.length)
  if (result.intent === 'find_explanation') {
    const current = helperExplanationScope(text, scope.value, orgs)
    if (result.organization && !resolveOrgs(result.organization).length) {
      const keywords = current.keywords.filter(word => !unresolvedHelperOrganization(word, orgs))
      return push({ kind: 'orgchoice', text: '조직명을 찾지 못했습니다. 확인할 조직을 선택해 주세요.', orgs, parsed: { ...current, orgs: [], keywords }, ask: text })
    }
    return findExplanation({ orgs: result.organization ? resolveOrgs(result.organization) : current.orgs,
      year: result.year || current.year, month: result.month || current.month, keywords: result.keywords || [] }, text)
  }
  if (result.intent === 'follow_up') {
    if (!memory.value) return push({ kind: 'text', text: '이어서 물어볼 직전 검색이 없어요. 사업부·월·항목을 함께 알려 주세요.' })
    const applied = applyChanges(memory.value, result.changes, orgs)
    if (applied.unresolvedOrg) return await push({ kind: 'orgchoice', text: '어느 사업부로 바꿀지 골라 주세요.', orgs, parsed: { ...applied.conditions, orgs: [] }, ask: text })
    // 새 검색어가 나온 말은 직전 조건을 이어받지 않고 새 검색으로 본다('그럼'으로 시작하는 말만 검색어 변경도 이어 묻기로 받는다).
    if (applied.changed.includes('keywords') && !isLeadingFollowUp(text)) {
      return findExplanation({ orgs: resolveOrgs(result.changes?.organization || result.organization), year: result.changes?.year || result.year || null, month: result.changes?.month || result.month || null, keywords: result.changes.keywords || [] }, text)
    }
    if (!applied.changed.length) return push({ kind: 'text', text: `바꿀 조건을 확정하지 못했어요. 지금 조건은 ‘${conditionText(memory.value)}’예요. 바꿀 사업부·연도·월을 알려 주세요.` })
    return runFollowUp({ ...applied.conditions, changed: applied.changed }, text)
  }
  const hint = `${result.page || ''} ${(result.keywords || []).join(' ')}`
  if (result.intent === 'procedure' || result.intent === 'navigate') {
    const navigation = resolveHelperNavigation(text, result, { annual: scope.value.requestType === 'ANNUAL_PLAN' })
    if (navigation?.kind === 'unavailable') return push({ kind: 'text', text: navigation.text })
    if (navigation?.dest) return result.intent === 'procedure' && navigation.dest.how ? procedureReply(navigation.dest) : destinationReply(navigation.dest)
    if (navigation?.page) return push({ kind: 'place', path: navigation.page.title, label: `${navigation.page.title}으로 이동`, dest: { page: navigation.page.page, id: 'page' } })
  }
  if (result.intent === 'status_question') return statusReply(statusKind(`${text} ${hint}`) || (/(소명|추적|반영)/.test(hint) ? 'reflection' : 'numbers'), text)
  await push({ kind: 'help', text: '확인할 내용이나 하려는 작업을 골라 주세요.', actions: shortcuts.value })
}

/** 선택한 조직으로 소명 검색을 이어간다.
 * Args: choice 대기 질문, org 조직. Returns: Promise<void>. Raises: 없음. Side Effects: 읽기 조회·대화 갱신. */
async function chooseOrg(choice, org) {
  return runRequest(() => findExplanation({ ...choice.parsed, orgs: [org] }, choice.ask, { organizationChosen: true }), org.name, choice.ask)
}
/** 선택한 연도로 소명 검색을 이어간다.
 * Args: choice 대기 질문, year 연도. Returns: Promise<void>. Raises: 없음. Side Effects: 읽기 조회·대화 갱신. */
async function chooseYear(choice, year) {
  return runRequest(() => findExplanation({ ...choice.parsed, year }, choice.ask), `${year}년`, choice.ask)
}
/** 선택한 월로 소명 검색을 이어간다. 연도가 없으면 기존 검색의 연도 선택 절차를 따른다.
 * Args: choice 대기 질문, month 월. Returns: Promise<void>. Raises: 없음. Side Effects: 읽기 조회·대화 갱신. */
async function chooseMonth(choice, month) {
  return runRequest(() => findExplanation({ ...choice.parsed, month }, choice.ask), `${month}월`, choice.ask)
}
/** 결과가 없는 검색에서 조직 또는 월 선택 버튼을 표시한다.
 * Args: choice 이전 검색, field org/month. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 조직 목록 읽기·대화 갱신. */
async function changeSearch(choice, field) {
  return runRequest(async () => push({ kind: field === 'org' ? 'orgchoice' : 'monthchoice',
    text: field === 'org' ? '조직을 선택해 주세요.' : '월을 선택해 주세요.',
    orgs: field === 'org' ? await organizations() : [], parsed: choice.parsed, ask: choice.ask }), null, choice.ask)
}
/** 사용자가 고른 검색어 후보로 소명을 조회한다.
 * Args: choice 대기 질문, candidate 검색어. Returns: Promise<void>. Raises: 없음. Side Effects: 읽기 조회·대화 갱신. */
async function chooseCandidate(choice, candidate) {
  return runRequest(() => findExplanation({ ...choice.parsed, keywords: candidate.keywords }, choice.ask, { suggested: true }), candidate.word, choice.ask)
}
/** 조회 결과에 연결된 소명을 동일 연월·조직 조건으로 검색한다.
 * Args: item 손익 조회 카드. Returns: Promise<void>. Raises: 없음. Side Effects: 읽기 조회·대화 갱신. */
async function relatedExplanations(item) {
  return runRequest(async () => findExplanation(helperExplanationScope('소명', item.queryScope, await organizations()), '관련 소명'), '관련 소명')
}
/** 여러 조직이 언급된 조회를 사용자가 고른 한 조직으로 확정한다.
 * Args: item 대기 조회, org 선택 조직. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 읽기 API·대화 갱신. */
async function chooseReadOrganization(item, org) {
  return runRequest(() => readData(item.queryKind, item.question, { ...item.queryScope, organizationId: org.id, organizationName: org.name }, null, org), org.name, item.question)
}
/** 여러 기간이 언급된 조회를 사용자가 고른 한 기간으로 확정한다.
 * Args: item 대기 조회, period 선택 기간 {year, month, label}. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 읽기 API·대화 갱신. */
async function chooseReadPeriod(item, period) {
  return runRequest(() => readData(item.queryKind, item.question, item.queryScope, period, item.chosenOrganization), period.label, item.question)
}
/** 입력을 전송한다. 처리 중에는 작성한 문장을 보존한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 입력창·대화 갱신. */
function submit() { if (busy.value || !input.value.trim()) return; const text = input.value; input.value = ''; answer(text) }
</script>

<template>
  <!-- 가장자리의 도움말 탭에서 기존 오버레이 패널을 연다. -->
  <Transition name="hp-launch-motion">
  <button ref="launcher" class="hp-launch" type="button" aria-controls="sheetfridge-helper" :aria-expanded="open" :aria-label="open ? '헬퍼 최소화' : '셀장고 헬퍼 열기'" :title="open ? '최소화' : '셀장고 헬퍼'" @click="open ? hide() : show()"><svg class="hp-launch-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 16v1"/></svg><span class="hp-launch-label">{{ open ? '최소화' : '도움말' }}</span></button>
  </Transition>
  <Transition name="hp-panel-motion">
  <aside v-show="open" id="sheetfridge-helper" ref="panel" class="hp-panel" role="complementary" aria-labelledby="hp-title">
    <div class="hp-head"><div class="helper-heading"><div class="helper-title-row"><h2 id="hp-title">셀장고 헬퍼</h2><span v-if="scopeLabel" class="helper-header-basis" :title="scopeLabel + (contextChanged ? ' · 현재 기준이 변경되었습니다' : '')">{{ scopeLabel }}</span><span v-if="contextChanged" class="helper-context-note sr-only" role="status">현재 기준이 변경되었습니다</span></div><p>{{ context.title }}</p></div></div>
    <div class="helper-question-toolbar">
      <button id="helper-frequent-title" type="button" class="helper-question-toggle" :class="{'is-active':suggestionsOpen}" :aria-expanded="suggestionsOpen" aria-controls="helper-frequent-questions" @click="suggestionsOpen=!suggestionsOpen">자주 쓰는 질문</button>
    </div>
    <section v-if="suggestionsOpen" id="helper-frequent-questions" class="helper-suggestions" aria-labelledby="helper-frequent-title">

      <div class="helper-question-grid">
        <button v-for="action in frequentQuestions" :key="action.label" type="button" class="helper-question" :disabled="busy" @click="answer(action.question)">
          <span class="helper-question-copy"><strong>{{ action.label }}</strong></span>
        </button>
      </div>
    </section>
    <div ref="chat" class="hp-chat" role="log" aria-live="polite" aria-label="안내 대화">
      <template v-for="item in log" :key="item.id">
        <div v-if="item.kind === 'user'" :data-helper-message="item.id" class="hp-bubble hp-user">{{ item.text }}</div>
        <div v-else-if="item.kind === 'text'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}</div>
        <div v-else-if="item.kind === 'basis'" :data-helper-message="item.id" class="hp-bubble helper-result"><b class="helper-result-title">{{ item.title }}</b><p>{{ item.text }}</p></div>
        <div v-else-if="item.kind === 'help'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<div class="helper-empty-actions"><button v-for="action in item.actions" :key="action.label" class="hp-quick" type="button" :disabled="busy" @click="answer(action.question)">{{ action.label }}</button></div></div>
        <div v-else-if="item.kind === 'error'" :data-helper-message="item.id" class="hp-bubble helper-result" data-state="error"><p>{{ item.text }}</p><small v-if="item.basis" class="helper-result-basis">{{ item.basis }}</small><div v-if="item.retry" class="helper-empty-actions"><button class="hp-go" type="button" :disabled="busy" @click="answer(item.retry)">다시 시도</button></div></div>
        <div v-else-if="item.kind === 'data'" :data-helper-message="item.id" class="hp-bubble helper-result">
          <b class="helper-result-title">{{ item.title }}</b>
          <small class="helper-result-basis">{{ item.basis }}</small>
          <dl v-if="item.queryKind === 'pnl' && item.metrics?.length" class="helper-financial-values">
            <div v-for="metric in item.metrics" :key="metric.label" :class="metric.tone ? 'is-' + metric.tone : ''"><dt>{{ metric.label }}</dt><dd :title="metric.raw != null ? metric.raw + '원' : undefined">{{ metric.value }}</dd></div>
          </dl>
          <div v-else-if="item.metrics?.length" class="helper-metrics helper-progress-metrics">
            <div v-for="metric in item.metrics" :key="metric.label" class="helper-metric"><span>{{ metric.label }}</span><strong>{{ metric.value }}</strong></div>
          </div>
          <p v-if="item.description" class="helper-result-description">{{ item.description }}</p>
          <ul v-if="item.queryKind === 'progress' && item.rows?.length" class="helper-progress-list" :aria-label="item.title">
            <li v-for="row in item.rows" :key="row.organizationId">
              <button type="button" class="helper-progress-row" :aria-label="row.name + ' 제출 현황 열기'" @click="go(progressDestination(item,row))">
                <span class="helper-progress-line"><strong>{{ row.name }}</strong><span class="helper-progress-status" :data-tone="row.tone">{{ row.status }}</span></span>
                <span class="helper-progress-due">회신 기한 <time>{{ row.due }}</time></span>
              </button>
            </li>
          </ul>
          <div class="helper-empty-actions">
            <template v-if="item.queryKind === 'pnl'"><button type="button" class="hp-go" :disabled="busy" @click="relatedExplanations(item)">관련 소명</button><button type="button" class="hp-go" @click="go(destById('home-summary'))">현재 손익 화면</button></template>
            <button v-else type="button" class="hp-go" @click="go({page:item.queryScope.requestType==='ANNUAL_PLAN'?'annual':'monthly',id:'helper-period',params:item.queryScope})">진행 현황 열기</button>
          </div>
        </div>
        <div v-else-if="item.kind === 'place'" :data-helper-message="item.id" class="hp-bubble"><b>{{ item.path }}</b><div class="hp-result"><button type="button" class="hp-go" @click="go(item.dest)">{{ item.label }}</button></div><small v-if="item.note" class="hp-more">{{ item.note }}</small></div>
        <div v-else-if="item.kind === 'procedure'" :data-helper-message="item.id" class="hp-bubble"><b>{{ item.title }}</b>
          <ol class="hp-steps"><li v-for="step in item.steps" :key="step">{{ step }}</li></ol>
          <div class="hp-result"><button v-for="button in item.buttons" :key="button.label" type="button" class="hp-go" @click="go(button.dest)">{{ button.label }}</button></div>
          <small v-if="item.note" class="hp-more">{{ item.note }}</small></div>
        <div v-else-if="item.kind === 'places'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}
          <div class="hp-result"><button v-for="button in item.buttons" :key="button.label" type="button" class="hp-go" @click="go(button.dest)">{{ button.label }}</button></div></div>
        <div v-else-if="item.kind === 'candidates'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="candidate in item.candidates" :key="candidate.word" type="button" class="hp-quick" :disabled="busy" @click="chooseCandidate(item, candidate)">‘{{ candidate.word }}’로 찾기 ({{ candidate.count }}건)</button></div></div>
        <div v-else-if="item.kind === 'orgchoice'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="org in item.orgs" :key="org.id" type="button" class="hp-quick" :disabled="busy" @click="chooseOrg(item, org)">{{ org.name }}<small v-if="org.code" class="helper-org-code">{{ org.code }}</small></button></div></div>
        <div v-else-if="item.kind === 'periodchoice'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="period in item.periods" :key="period.label" type="button" class="hp-quick" :disabled="busy" @click="chooseReadPeriod(item, period)">{{ period.label }}</button></div></div>
        <div v-else-if="item.kind === 'readchoice'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="org in item.orgs" :key="org.id" type="button" class="hp-quick" :disabled="busy" @click="chooseReadOrganization(item, org)">{{ org.name }}<small v-if="org.code" class="helper-org-code">{{ org.code }}</small></button></div></div>
        <div v-else-if="item.kind === 'yearchoice'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<small v-if="item.conditions" class="hp-cond">조건 · {{ item.conditions }}</small><div class="hp-choices"><button v-for="year in item.years" :key="year" type="button" class="hp-quick" :disabled="busy" @click="chooseYear(item, year)">{{ year }}년</button></div></div>
        <div v-else-if="item.kind === 'monthchoice'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="month in 12" :key="month" type="button" class="hp-quick" :disabled="busy" @click="chooseMonth(item, month)">{{ month }}월</button></div></div>
        <div v-else-if="item.kind === 'emptysearch'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<small class="hp-cond">{{ item.conditions }}</small><div class="helper-empty-actions"><button type="button" class="hp-quick" :disabled="busy" @click="changeSearch(item,'org')">조직 바꾸기</button><button type="button" class="hp-quick" :disabled="busy" @click="changeSearch(item,'month')">월 바꾸기</button></div></div>
        <div v-else-if="item.kind === 'hits'" :data-helper-message="item.id" class="hp-bubble">{{ item.text }}<small v-if="item.conditions" class="hp-cond">조건 · {{ item.conditions }}</small>
          <div v-for="hit in item.items.slice(0, item.expanded ? item.items.length : 3)" :key="hit.explanationId" class="hp-result">
            <p><b>{{ hit.organizationName }} · {{ hit.itemName }}</b></p>
            <small>{{ hitPath(hit) }} · {{ hitTarget(hit) }} 소명</small>
            <small>{{ hitRound(hit) }}</small>
            <small class="hp-snippet">“{{ hit.explanation }}”</small>
            <button type="button" class="hp-go" :aria-label="`${hit.organizationName} ${hit.year}년 ${hit.submissionMonth}월 ${hit.itemName} 소명 위치로 이동`" @click="go(hitDestination(hit))">소명 위치로 이동</button>
          </div>
          <button v-if="item.items.length > 3" type="button" class="helper-results-toggle" :aria-expanded="!!item.expanded" @click="item.expanded=!item.expanded">{{ item.expanded ? '접기' : '더보기 (' + (item.items.length - 3) + ')' }}</button>
          <small v-if="item.truncated" class="hp-more">결과가 많아 일부만 보여 드려요. 연월이나 항목명을 더 적어 주세요.</small>
        </div>
      </template>
      <p v-if="busyVisible" class="hp-busy" role="status">확인하고 있습니다…</p>
    </div>

    <form class="hp-compose" @submit.prevent="submit">
      <input ref="query" v-model="input" required maxlength="150" aria-label="업무 질문" placeholder="조회하거나 필요한 도움을 물어보세요" autocomplete="off" :aria-busy="busy">
      <button class="hp-send" type="submit" :disabled="busy || !input.trim()">보내기</button>
    </form>
  </aside>
  </Transition>
</template>
