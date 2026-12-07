<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from './live-store.js'
import { applyChanges, archiveQuery, asksHow, conditionText, contextFor, DESTINATIONS, followUpFrom, hitPath, hitRound, hitTarget, isLeadingFollowUp, matchDestination, matchPage, needsInterpretation, parseExplanationQuery, looksLikeExplanationSearch, statusKind } from './helper-guide.js'
import { requestHelperTarget } from './helper-target.js'
import './helper.css'
import './helper-theme.css'

/** 셀장고 헬퍼: 우측 하단 `?` 말풍선. 메뉴·화면 위치와 승인본 소명 위치를 짧은 경로와 바로가기 버튼으로 안내한다.
 * 규칙으로 처리하고, 규칙이 알아보지 못한 자유 입력에만 서버의 AI 해석(/api/v1/helper/interpret)을 쓴다.
 * 업무 변경(추적 제외·재개 등)은 실행하지 않고 위치만 안내한다. 모델에는 질문 한 줄만 보낸다.
 * 본문 폭을 바꾸지 않는 고정 오버레이로 표시한다. */
const store = useAppStore(), route = useRoute(), router = useRouter()
const open = ref(false), input = ref(''), busy = ref(false), log = ref([]), chat = ref(null), query = ref(null), launcher = ref(null), panel = ref(null)
const context = computed(() => contextFor(String(route.name || '')))
// 직전 소명 검색 조건 한 건(세션 메모리). 새 검색이나 사용자 변경(로그아웃)에서 바뀌거나 지워진다. 확정되지 않은 조건은 채우지 않는다.
const memory = ref(null)
let nextId = 1, generation = 0
watch(() => store.actor?.id, () => { memory.value = null; log.value = [] })
onBeforeUnmount(() => { generation++; document.removeEventListener('keydown', onEscape) })
// 헬퍼가 열려 있는 동안은 포커스가 본문에 있어도 Esc로 닫는다.
function onEscape(event) { if (event.key === 'Escape' && open.value) hide() }
onMounted(() => document.addEventListener('keydown', onEscape))


/** 대화 한 줄을 추가하고 아래로 내린다. Args: item {kind, ...}. Side Effects: log 갱신, 스크롤. */
async function push(item) {
  log.value.push({ id: nextId++, ...item })
  await nextTick()
  if (chat.value) chat.value.scrollTop = chat.value.scrollHeight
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
  return (store.organizations || []).map(org => ({ id: String(org.id), name: org.name }))
}

/** 화면 안 요소를 찾는다: data-helper-target 또는 제목·요약·버튼 글자. */
function findTarget(spec) {
  if (!spec) return null
  if (spec.attr) return document.querySelector(`[data-helper-target="${spec.attr}"]`)
  const scope = document.getElementById('main-content') || document
  const tags = spec.tags === 'main h2' ? 'h2' : spec.tags
  return [...scope.querySelectorAll(tags)].find(el => !spec.text || el.textContent.replace(/\s+/g, ' ').includes(spec.text)) || null
}
/** 대상이 렌더링될 때까지 기다린 뒤 접힌 섹션을 펼치고 포커스를 보낸다. */
async function focusTarget(spec, ticket) {
  for (let tries = 0; tries < 40; tries++) {
    if (ticket !== generation) return false
    const el = findTarget(spec)
    if (el) {
      for (let node = el; node; node = node.parentElement) if (node.tagName === 'DETAILS' && !node.open) node.open = true
      if (!el.hasAttribute('tabindex') && !/^(BUTTON|SUMMARY|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.setAttribute('tabindex', '-1')
      el.focus({ preventScroll: true })
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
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
 * Args: dest {page, id, query?, target?, params?}. Side Effects: 라우트 이동, 화면 상태 요청, 포커스. 업무 변경 없음. */
async function go(dest) {
  const ticket = ++generation
  if (!sameLocation(dest.page, dest.query)) await router.push({ name: dest.page, query: dest.query })
  if (ticket !== generation) return
  requestHelperTarget({ page: dest.page, id: dest.id, ...(dest.params || {}) })
  if (matchMedia('(max-width: 900px)').matches) open.value = false
  const found = await focusTarget(dest.target, ticket)
  if (!found && dest.target && ticket === generation) push({ kind: 'text', text: '화면은 열었지만 해당 위치를 찾지 못했어요. 화면 위쪽부터 확인해 주세요.' })
}

const destById = id => DESTINATIONS.find(dest => dest.id === id)
function destinationReply(dest) {
  const pageTitle = contextFor(dest.page).title
  push({ kind: 'place', path: `${pageTitle}${dest.target || !dest.place ? ' › ' + dest.place : ''}`, label: `${dest.place} 위치로 이동`, dest, note: dest.note || '' })
}
/** 등록된 절차 설명(짧은 문장들)과 바로가기. 바로가기는 화면 이동·펼치기·포커스까지만 한다. */
function procedureReply(dest) {
  const buttons = [dest, ...(dest.how.also || []).map(destById).filter(Boolean)].map(item => ({ label: `${item.place} 위치로 이동`, dest: item }))
  push({ kind: 'procedure', title: `${contextFor(dest.page).title} › ${dest.place}`, steps: dest.how.steps, buttons, note: dest.note || '' })
}
/** 수치·반영 여부 질문: 값을 계산하거나 판정하지 않고 해당 화면으로만 안내한다. */
function statusReply(kind) {
  if (kind === 'reflection') {
    return push({ kind: 'places', text: '반영 여부는 소명 추적 화면의 판정(확정 자료 기준)에서 확인해요. 헬퍼는 반영 여부를 판단하지 않아요.',
      buttons: [{ label: 'AI 소명 추적 에이전트로 이동', dest: { page: 'insights', id: 'page' } }, { label: '처리 이력 위치로 이동', dest: destById('insights-history') }] })
  }
  push({ kind: 'places', text: '수치는 손익 화면에서 확인해요. 헬퍼는 금액을 계산하거나 판정하지 않아요.',
    buttons: ['home-divisions', 'home-summary', 'reports-pnl'].map(destById).map(dest => ({ label: `${dest.place} 위치로 이동`, dest })) })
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
  return store.api(`/api/v1/archive/explanations?${params}`)
}
function hitDestination(hit) {
  return { page: 'organizations', id: 'archive-explanation', query: archiveQuery(hit), params: { ...archiveQuery(hit) }, target: { attr: 'archive-explanation' } }
}
const searchTargets = orgs => (orgs.length ? orgs.slice(0, 3) : [null])
async function searchAll(parsed, keywords = parsed.keywords) {
  const results = await Promise.all(searchTargets(parsed.orgs).map(org => searchExplanations({ orgId: org?.id, year: parsed.year, month: parsed.month, keywords })))
  return { items: results.flatMap(result => result.items), years: [...new Set(results.flatMap(result => result.years))].sort((a, b) => b - a), truncated: results.some(result => result.truncated) }
}
/** AI 해석 API 호출. 질문 한 줄과 필요한 검색 조건만 보낸다. Raises: 호출 오류(호출부가 규칙 안내로 대신한다). */
function interpretCall(question, extra = {}) {
  return store.api('/api/v1/helper/interpret', { method: 'POST', body: { question, ...extra } })
}
const contextOf = conditions => ({ organization: conditions.orgs?.length === 1 ? conditions.orgs[0].name : null, year: conditions.year || null, month: conditions.month || null, keywords: conditions.keywords || [] })

/** 소명 위치 찾기. 직전 조건을 기억해 두고, 연도가 여러 개면 고르게 하며, 결과가 없을 때만 검색어 후보를 보완한다. */
async function findExplanation(parsed, ask, { suggested = false } = {}) {
  if (!parsed.orgs.length && !parsed.keywords.length) {
    const all = await organizations()
    await push({ kind: 'orgchoice', text: '어느 사업부의 소명인지 골라 주세요.', orgs: all, parsed, ask })
    return
  }
  if (!parsed.month && !parsed.keywords.length && !parsed.year) {
    await push({ kind: 'text', text: '몇 월 소명인지, 또는 어떤 항목인지 알려 주세요. 예: ‘4월 공공 SI 검수 소명’' })
    return
  }
  memory.value = { orgs: parsed.orgs.slice(0, 3), year: parsed.year || null, month: parsed.month || null, keywords: [...parsed.keywords] }
  const found = await searchAll(parsed)
  if (!found.items.length) return await noResult(parsed, ask, suggested)
  const conditions = conditionText(memory.value)
  if (!parsed.year && found.years.length > 1) {
    await push({ kind: 'yearchoice', text: '여러 연도에서 찾았어요. 연도를 골라 주세요.', years: found.years, parsed, ask, conditions })
    return
  }
  await push({ kind: 'hits', text: found.items.length === 1 ? '소명 위치를 찾았어요.' : '찾은 위치 중에서 골라 주세요.', items: found.items, truncated: found.truncated, conditions })
}

/** 결과가 없을 때만 검색어 후보를 최대 두 개 받아 같은 승인본 검색을 다시 한다. 후보가 여러 건이면 고르게 하고, 없으면 조건을 다시 묻는다. */
async function noResult(parsed, ask, suggested) {
  const conditions = conditionText(memory.value || parsed)
  const again = `‘${conditions}’에 맞는 승인본 소명을 찾지 못했어요. 사업부·연월·항목명을 다시 알려 주세요.`
  if (suggested || !parsed.keywords.length) return push({ kind: 'text', text: again })
  let words = []
  try { words = (await interpretCall(ask, { failedKeywords: parsed.keywords, lastSearch: contextOf(parsed) })).suggestions || [] } catch { /* AI를 못 쓰면 직접 검색 안내만 한다 */ }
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
  return push({ kind: 'text', text: again })
}

/** 직전 조건에서 바뀐 값만 반영해 다시 찾는다(이어 묻기). */
async function runFollowUp(next, ask) {
  const labels = { org: '사업부', year: '연도', month: '월', keywords: '검색어' }
  await push({ kind: 'text', text: `직전 검색에서 ${next.changed.map(key => labels[key]).join('·')}만 바꿔 다시 찾을게요.` })
  return findExplanation({ orgs: next.orgs || next.conditions?.orgs, year: next.year, month: next.month, keywords: next.keywords }, ask)
}

/** 자유 입력 한 건 처리: 등록된 화면·절차 → 이어 묻기 → 수치·반영 안내 → 소명 검색 → 메뉴 → (그 밖의 애매한 글만) AI 해석 → 안내 문구. */
async function answer(raw) {
  const text = raw.trim()
  if (!text || busy.value) return
  await push({ kind: 'user', text })
  busy.value = true
  try {
    const orgs = await organizations()
    const searchLike = looksLikeExplanationSearch(text, orgs)
    const dest = matchDestination(text)
    if (dest && !searchLike) return destinationOrProcedure(dest, text)
    const follow = followUpFrom(text, orgs, memory.value)
    if (follow) return await runFollowUp(follow, text)
    const kind = !searchLike ? statusKind(text) : null
    if (kind) return statusReply(kind)
    if (searchLike) return await findExplanation(parseExplanationQuery(text, orgs), text)
    const page = matchPage(text)
    if (page) return push({ kind: 'place', path: page.title, label: `${page.title}으로 이동`, dest: { page: page.page, id: 'page' } })
    if (isLeadingFollowUp(text) && !memory.value) return push({ kind: 'text', text: '이어서 물어볼 직전 검색이 없어요. 사업부·월·항목을 함께 알려 주세요. 예: ‘B2B사업부 4월 검수 소명’' })
    if (needsInterpretation(text, orgs)) return await interpretWithAi(text, orgs)
    await push({ kind: 'text', text: '화면 위치와 소명 위치를 안내해 드려요. 메뉴 이름을 입력하거나 아래 추천 질문을 골라 주세요.' })
  } catch (cause) {
    await push({ kind: 'text', text: cause?.message ? `찾는 중 문제가 생겼어요. ${cause.message}` : '찾는 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' })
  } finally { busy.value = false }
}

/** 등록된 문구로 처리하기 어려운 입력만 서버 AI로 의도와 바뀐 조건을 받는다. 절차 문구·권한·검색 결과·이동 링크는 이 코드가 정한다. 실패하면 규칙 안내로 돌아간다. */
async function interpretWithAi(text, orgs) {
  let result
  try { result = await interpretCall(text, memory.value ? { lastSearch: contextOf(memory.value) } : {}) }
  catch {
    // AI를 쓸 수 없어도 입력한 말을 검색어로 직접 찾는다(검색어 보완은 건너뛴다). 검색어가 없으면 안내만 한다.
    const direct = parseExplanationQuery(text, orgs)
    if (direct.keywords.length) {
      await push({ kind: 'text', text: '질문을 자동으로 해석하지는 못했지만, 입력한 말로 직접 찾아볼게요.' })
      return findExplanation(direct, text, { suggested: true })
    }
    return push({ kind: 'text', text: '질문을 자동으로 해석하지 못했어요. 메뉴 이름이나 ‘사업부 · 월 · 항목 소명’ 형태로 입력하거나 추천 질문을 골라 주세요.' })
  }
  const resolveOrgs = name => orgs.filter(org => name && parseExplanationQuery(name, [org]).orgs.length)
  if (result.intent === 'find_explanation') {
    return findExplanation({ orgs: resolveOrgs(result.organization), year: result.year, month: result.month, keywords: result.keywords || [] }, text)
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
    const dest = matchDestination(hint), page = matchPage(result.page || '')
    if (dest) return result.intent === 'procedure' && dest.how ? procedureReply(dest) : destinationReply(dest)
    if (page) return push({ kind: 'place', path: page.title, label: `${page.title}으로 이동`, dest: { page: page.page, id: 'page' } })
  }
  if (result.intent === 'status_question') return statusReply(statusKind(`${text} ${hint}`) || (/(소명|추적|반영)/.test(hint) ? 'reflection' : 'numbers'))
  await push({ kind: 'text', text: '어떤 화면을 찾는지 알아보지 못했어요. 메뉴 이름이나 추천 질문을 써 주세요.' })
}

async function chooseOrg(choice, org) {
  await push({ kind: 'user', text: org.name })
  busy.value = true
  try { await findExplanation({ ...choice.parsed, orgs: [org] }, choice.ask) } catch (cause) { await push({ kind: 'text', text: cause?.message || '찾지 못했어요.' }) } finally { busy.value = false }
}
async function chooseYear(choice, year) {
  await push({ kind: 'user', text: `${year}년` })
  busy.value = true
  try { await findExplanation({ ...choice.parsed, year }, choice.ask) } catch (cause) { await push({ kind: 'text', text: cause?.message || '찾지 못했어요.' }) } finally { busy.value = false }
}
async function chooseCandidate(choice, candidate) {
  await push({ kind: 'user', text: candidate.word })
  busy.value = true
  try { await findExplanation({ ...choice.parsed, keywords: candidate.keywords }, choice.ask, { suggested: true }) } catch (cause) { await push({ kind: 'text', text: cause?.message || '찾지 못했어요.' }) } finally { busy.value = false }
}
function submit() { const text = input.value; input.value = ''; answer(text) }
</script>

<template>
  <!-- 가장자리의 도움말 탭에서 기존 오버레이 패널을 연다. -->
  <Transition name="hp-launch-motion">
  <button v-show="!open" ref="launcher" class="hp-launch" type="button" aria-controls="sheetfridge-helper" :aria-expanded="open" aria-label="셀장고 헬퍼 열기" title="셀장고 헬퍼" @click="show"><svg class="hp-launch-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 16v1"/></svg><span class="hp-launch-label">도움말</span></button>
  </Transition>
  <Transition name="hp-panel-motion">
  <aside v-show="open" id="sheetfridge-helper" ref="panel" class="hp-panel" role="complementary" aria-labelledby="hp-title">
    <div class="hp-head"><div><h2 id="hp-title">셀장고 헬퍼</h2><p>현재 화면 · {{ context.title }}</p></div><button class="hp-close" type="button" aria-label="헬퍼 닫기" @click="hide"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg></button></div>
    <div ref="chat" class="hp-chat" role="log" aria-live="polite" aria-label="안내 대화">
      <div class="hp-bubble">{{ context.hint }}</div>
      <div class="hp-choices"><button v-for="ask in context.asks" :key="ask" type="button" class="hp-quick" :disabled="busy" @click="answer(ask)">{{ ask }}</button></div>
      <template v-for="item in log" :key="item.id">
        <div v-if="item.kind === 'user'" class="hp-bubble hp-user">{{ item.text }}</div>
        <div v-else-if="item.kind === 'text'" class="hp-bubble">{{ item.text }}</div>
        <div v-else-if="item.kind === 'place'" class="hp-bubble"><b>{{ item.path }}</b><div class="hp-result"><button type="button" class="hp-go" @click="go(item.dest)">{{ item.label }} →</button></div><small v-if="item.note" class="hp-more">{{ item.note }}</small></div>
        <div v-else-if="item.kind === 'procedure'" class="hp-bubble"><b>{{ item.title }}</b>
          <ol class="hp-steps"><li v-for="step in item.steps" :key="step">{{ step }}</li></ol>
          <div class="hp-result"><button v-for="button in item.buttons" :key="button.label" type="button" class="hp-go" @click="go(button.dest)">{{ button.label }} →</button></div>
          <small v-if="item.note" class="hp-more">{{ item.note }}</small></div>
        <div v-else-if="item.kind === 'places'" class="hp-bubble">{{ item.text }}
          <div class="hp-result"><button v-for="button in item.buttons" :key="button.label" type="button" class="hp-go" @click="go(button.dest)">{{ button.label }} →</button></div></div>
        <div v-else-if="item.kind === 'candidates'" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="candidate in item.candidates" :key="candidate.word" type="button" class="hp-quick" :disabled="busy" @click="chooseCandidate(item, candidate)">‘{{ candidate.word }}’로 찾기 ({{ candidate.count }}건)</button></div></div>
        <div v-else-if="item.kind === 'orgchoice'" class="hp-bubble">{{ item.text }}<div class="hp-choices"><button v-for="org in item.orgs" :key="org.id" type="button" class="hp-quick" :disabled="busy" @click="chooseOrg(item, org)">{{ org.name }}</button></div></div>
        <div v-else-if="item.kind === 'yearchoice'" class="hp-bubble">{{ item.text }}<small v-if="item.conditions" class="hp-cond">조건 · {{ item.conditions }}</small><div class="hp-choices"><button v-for="year in item.years" :key="year" type="button" class="hp-quick" :disabled="busy" @click="chooseYear(item, year)">{{ year }}년</button></div></div>
        <div v-else-if="item.kind === 'hits'" class="hp-bubble">{{ item.text }}<small v-if="item.conditions" class="hp-cond">조건 · {{ item.conditions }}</small>
          <div v-for="hit in item.items" :key="hit.explanationId" class="hp-result">
            <p><b>{{ hit.organizationName }} · {{ hit.itemName }}</b></p>
            <small>{{ hitPath(hit) }} · {{ hitTarget(hit) }} 소명</small>
            <small>{{ hitRound(hit) }}</small>
            <small class="hp-snippet">“{{ hit.explanation }}”</small>
            <button type="button" class="hp-go" :aria-label="`${hit.organizationName} ${hit.year}년 ${hit.submissionMonth}월 ${hit.itemName} 소명 위치로 이동`" @click="go(hitDestination(hit))">소명 위치로 이동 →</button>
          </div>
          <small v-if="item.truncated" class="hp-more">결과가 많아 일부만 보여 드려요. 연월이나 항목명을 더 적어 주세요.</small>
        </div>
      </template>
      <p v-if="busy" class="hp-busy" role="status">찾는 중…</p>
    </div>
    <form class="hp-compose" @submit.prevent="submit">
      <input ref="query" v-model="input" required maxlength="150" aria-label="위치 질문" placeholder="어디에 있는지 물어보세요" autocomplete="off">
      <button class="hp-send" type="submit" :disabled="busy">찾기</button>
    </form>
  </aside>
  </Transition>
</template>
