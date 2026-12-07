<script setup>
import copy from './copy-text.js'
import {isDevelopmentEntry} from '../lib/development-entry.js'
import PButton from 'primevue/button'
import PInputText from 'primevue/inputtext'
import PDialog from 'primevue/dialog'
import PMenu from 'primevue/menu'
import PBadge from 'primevue/badge'
import PMessage from 'primevue/message'
import PProgressBar from 'primevue/progressbar'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from './live-store.js'
const HomePanel = defineAsyncComponent(() => import('./LiveHomePanel.vue'))
const MonthlyPanel = defineAsyncComponent(() => import('./MonthlyPanel.vue'))
const OrgPanel = defineAsyncComponent(() => import('./LiveOrgPanel.vue'))
const ManagementPanels = defineAsyncComponent(() => import('./LiveManagementPanels.vue'))
const ReportPanel = defineAsyncComponent(() => import('./LiveReportPanel.vue'))
const InsightPage = defineAsyncComponent(() => import('../insight/components/InsightPage.vue'))
import { useInsightSummary } from '../insight/source/use-insight.js'
/** 목표 의사결정 화면을 해당 메뉴 진입 시 불러온다.
 * Args: 없음. Returns: Vue 컴포넌트 모듈 Promise.
 * Raises: 모듈 로드 오류. Side Effects: 화면 코드 지연 로드.
 */
function loadDecisionAgentPanel() { return import('./LiveDecisionAgentPanel.vue') }
const DecisionAgentPanel = defineAsyncComponent(loadDecisionAgentPanel)
/** 조직의 개선 검토·실행 화면을 진입 시 불러온다.
 * Args: 없음. Returns: Vue 모듈 Promise. Raises: 모듈 로드 오류.
 * Side Effects: 화면 코드 지연 로드.
 */
function loadOrgImprovementPanel() { return import('./OrgImprovementPanel.vue') }
const OrgImprovementPanel = defineAsyncComponent(loadOrgImprovementPanel)
import { seoulPeriod } from './domain.js'
import { pageTitles, homeOf } from './router.js'
import FeedbackToast from './FeedbackToast.vue'
import MonthlyTabs from './MonthlyTabs.vue'
import HelperWidget from './HelperWidget.vue'
import BusinessConfirm from './BusinessConfirm.vue'
import {settleBusinessConfirmation} from './business-confirm.js'

const CopyEditor = defineAsyncComponent(() => import('./CopyEditor.vue'))
const LoginArtwork = defineAsyncComponent(() => import('./LoginArtwork.vue'))
const LandingSwitch = defineAsyncComponent(() => import('./LandingSwitch.vue'))
const store = useAppStore()
const route = useRoute(), router = useRouter()
watch(()=>store.error,value=>{if(value&&store.toast?.message!==value)store.notify(value,'error')})
const page = computed(() => String(route.name || 'login'))
const email = ref(''), password = ref(''), authError = ref('')
const logoutVisible = ref(false)
const logoutDialog = ref(null)
const developmentEntry = isDevelopmentEntry(window.location.pathname)
const localAccounts=ref([]), devAccountsError=ref('')
/** 개발용 계정 선택에서 경영진·경영기획팀·조직 담당자를 색으로 나눈다. 계정 이름(소속 조직명)이 글자로도 구분해 준다. */
const accountKind=account=>account.name==='경영진'?'executive':account.name==='경영기획팀'?'planner':'org'
// 배포 환경은 접근 키가 있어야 계정 목록·로그인이 열린다(로컬은 키 없이 열림). 키는 메모리에만 둔다.
const devAccessKey=ref(''), devKeyRequired=ref(false)
async function loadDevAccounts() {
  devAccountsError.value=''
  try {
    localAccounts.value=await store.developmentAccounts(devAccessKey.value.trim())
    devKeyRequired.value=false
    if(!localAccounts.value.length) devAccountsError.value='DB에 활성 계정이 없습니다.'
  } catch(e) {
    localAccounts.value=[]
    if(e.status===403) { devKeyRequired.value=true; if(devAccessKey.value) devAccountsError.value='접근 키가 맞지 않습니다.' }
    else devAccountsError.value='개발용 계정 목록을 불러오지 못했습니다. 서버의 개발 도구 활성화 설정을 확인해 주세요.'
  }
}
onMounted(()=>{ if(developmentEntry) loadDevAccounts() })
/** 로컬 인증 서버에서 선택 계정의 세션을 발급한다.
 * Args: account 로컬 계정. Returns: Promise<void>.
 * Raises: 서버 오류는 store.run이 표시한다. Side Effects: 인증 요청과 화면 이동.
 */
async function localSignIn(account) {
  if(!developmentEntry || store.busy) return
  if(await store.run(()=>store.developmentLogin(account.email,devAccessKey.value.trim()))) navigate(homeOf(store.actor.role))
}

const plannerMenus = [{ id: 'notifications', label: '알림 모아보기' }, { id: 'home', label: '전사 손익 현황' }, { id: 'monthly', label: '월간 시트 관리' }, { id: 'annual', label: '연간 계획 관리' }, { id: 'organizations', label: '아카이브' }]
const aiMenu = ref(null), aiMenuOpen = ref(false)
const aiPages = ['insights', 'reports', 'decision-agent']
const aiMenuModel = computed(() => [
  {label:'AI 소명 추적 에이전트',command:()=>navigate('insights')},
  {label:'보고서 자료 생성 에이전트',command:()=>navigate('reports')},
  {label:'목표 의사결정 에이전트',command:()=>navigate('decision-agent')},
])
watch(page,()=>aiMenu.value?.hide())
// 로그아웃은 이름 영역을 눌러 여는 프로필 메뉴 안에 둔다. 누르면 기존 확인 대화상자를 연다.
const userMenu = ref(null), userMenuOpen = ref(false)
const userMenuModel = [{ id: 'logout', command: () => logoutDialog.value?.showModal() }]
watch(page,()=>userMenu.value?.hide())
const orgMenus = [{ id: 'org-requests', label: '요청함', icon: 'inbox' }, { id: 'org-improvements', label: '개선 검토·실행 과제' }, { id: 'org-history', label: '제출 이력 관리', icon: 'history' }]
/** AI 소명 추적 에이전트 화면에서만 인증된 기획자의 배지 데이터를 요청한다.
 * Args: 없음. Returns: 활성 사용자 ID 또는 null. Raises: 없음.
 * Side Effects: 없음; Agent 등 다른 화면의 진입으로 인사이트 API를 호출하지 않는다.
 */
function insightSummaryScope() { return page.value === 'insights' && store.actor?.role === 'planner' ? store.actor.id : null }
const insightSummary = useInsightSummary(insightSummaryScope)
const menus = computed(() => store.actor?.role === 'org' ? orgMenus : plannerMenus)
const menuModel = computed(() => menus.value.flatMap(menu => [
  { ...menu, label: copy.pages[menu.id] || menu.label, count: menu.id === 'notifications' ? store.unread : menu.id === 'insights' ? insightSummary.value?.signalCount : null },
  ...(menu.id === 'monthly' ? store.workspaces.map(work => ({ id: 'workspace', org: work.org, label: work.name, count: work.count })) : []),
]))

/** 메인 메뉴 또는 조직 작업공간으로 이동한다.
 * Args: item 메뉴 항목과 선택적 org 코드.
 * Returns: 없음. Raises: 라우터 오류.
 * Side Effects: 활성 조직을 갱신하고 라우트를 이동한다.
 */
function selectMenu(item) {
  if (item.org) store.activeOrg = item.org
  navigate(item.id)
}

/** 메뉴의 현재 페이지 여부를 반환한다.
 * Args: item 메뉴 항목과 선택적 org 코드.
 * Returns: boolean. Raises: 없음. Side Effects: 없음.
 */
function itemSelected(item) {
  return item.org ? ['workspace', 'cell'].includes(page.value) && store.activeOrg === item.org : menuSelected(item.id)
}
const monthlyPages = ['monthly', 'monthly-request', 'calculator', 'workspace', 'cell']
/** 페이지 그룹에 속하는 메뉴인지 확인한다.
 * Args: id 메뉴 ID. Returns: boolean.
 * Raises: 없음. Side Effects: 없음.
 */
function menuSelected(id) { return id === 'monthly' ? monthlyPages.includes(page.value) : id === 'annual' ? page.value.startsWith('annual') : id === 'org-requests' ? ['org-requests', 'org-upload', 'org-explanation'].includes(page.value) : page.value === id }
/** 지정한 이름의 화면으로 이동한다.
 * Args: id 라우트 이름. Returns: 없음.
 * Raises: 라우터 오류. Side Effects: 브라우저 경로 변경.
 */
/** query 는 아카이브 바로가기처럼 목적지를 함께 넘길 때만 쓴다(이벤트 객체 등은 무시). */
function navigate(id, query) { router.push(query && typeof query === 'object' && !query.target ? { name: id, query } : { name: id }) }
/** 건너뛰기 링크의 본문에 초점을 둔다.
 * Args: 없음. Returns: 없음.
 * Raises: 없음. Side Effects: DOM 초점 변경.
 */
function focusMain() { document.getElementById('main-content')?.focus() }
watch(page, async value => {
  document.title = value === 'landing' ? '셀장고 · 숫자와 이유를, 한곳에' : `${pageTitles[value] || '로그인'} · 경영팀을 부탁해`
  await nextTick()
  window.scrollTo({ top: 0 })
  const heading = document.querySelector('main h1')
  heading?.setAttribute('tabindex', '-1')
  heading?.focus({ preventScroll: true })
}, { immediate: true })
/** 이메일(아이디)과 비밀번호로 로그인한다. 실패하면 비밀번호 입력만 비운다.
 * Args: 없음. Returns: Promise<void>.
 * Raises: 없음; store.run이 표시한다. Side Effects: 서버 세션 요청과 권한별 화면 이동.
 */
async function signIn(){if(store.busy)return;authError.value='';if(await store.run(()=>store.login(email.value.trim(),password.value))){password.value='';navigate(homeOf(store.actor.role))}else{password.value='';authError.value=store.error}}
/** 서버 세션을 해제하고 로그인 화면으로 돌아간다.
 * Args: 없음. Returns: Promise<void>.
 * Raises: 없음; store.run이 표시한다. Side Effects: 로그아웃 요청과 인증 상태·대화상자·경로 변경.
 */
async function logout(){if(await store.run(()=>store.logout())){password.value='';authError.value='';email.value='';logoutVisible.value=false;logoutDialog.value?.close();router.replace({name:'login'})}}
watch(()=>store.actor,actor=>{if(!actor)router.replace({name:'login'})})
/** 경영진은 본 서비스 화면 대신 같은 도메인의 P&L Agent(/pl-agent/)로 보낸다. 이미 그 경로라면(P&L Agent 서버에 닿지 못해 이 앱이 열린 경우) 안내만 보여 이동을 반복하지 않는다. */
watch(()=>[page.value,store.actor?.role],([current,role])=>{if(role==='executive'&&current==='executive'&&!window.location.pathname.startsWith('/pl-agent'))window.location.assign('/pl-agent/')},{immediate:true})
let pageLoad=0
onUnmounted(()=>pageLoad++)
// 요청 화면에 들어가기 전에 보던 월간 기간. 요청을 새로 만들지 않고 나오면 이 기간으로 되돌린다(이번 달로 바뀐 채 남지 않게).
let periodBeforeRequest=null, requestIdOnEntry=null
watch(page,async (value,old)=>{
  const current=++pageLoad
  if(!store.actor)return
  try{
    await store.refreshBadge()
    // 월간 시트 요청은 달력의 이번 달 요청을 만들거나 보탠다. 지난달 마감을 보던 중이어도 이번 달로 맞춘다(#130).
    if(value==='monthly-request'){periodBeforeRequest=store.monthlyPeriod;const p=seoulPeriod();store.monthlyPeriod={year:p.year,month:p.month}}
    else if(old==='monthly-request'&&(store.monthlyRequest?.request?.id??null)===requestIdOnEntry)store.monthlyPeriod=periodBeforeRequest
    if(current===pageLoad&&['monthly','monthly-request'].includes(value))await store.loadMonthly()
    if(current===pageLoad&&value==='monthly-request')requestIdOnEntry=store.monthlyRequest?.request?.id??null
  }catch(error){if(current===pageLoad&&error.name!=='AbortError')store.error=error.message}
}, { immediate: true })
watch(() => route.fullPath, () => settleBusinessConfirmation(false))
watch(() => store.actor?.id, () => settleBusinessConfirmation(false))
</script>

<template>
  <CopyEditor v-if="developmentEntry" />
  <FeedbackToast />
  <BusinessConfirm />
  <LandingSwitch v-if="page === 'landing'" />
  <div v-else-if="page === 'login'" class="auth-page" :class="{'public-auth':!developmentEntry}">
    <a v-if="developmentEntry" class="brand auth-brand" href="#/" aria-label="셀장고 소개로 돌아가기"><img class="brand-logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="124" height="48"></a>
    <main class="auth-main">
      <a v-if="!developmentEntry" class="brand auth-brand" href="#/" aria-label="셀장고 소개로 돌아가기"><img class="brand-logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="145" height="56"></a>
      <section v-if="developmentEntry" class="auth-form local-account-form"><h1><span data-copy-key="shellText.text003">{{ copy.shellText.text003 }}</span></h1><p class="muted"><span data-copy-key="shellText.text004">{{ copy.shellText.text004 }}</span></p><p class="muted">DB에 있는 계정을 선택하면 이메일 인증 없이 로그인합니다.</p><form v-if="devKeyRequired" class="dev-access-key" @submit.prevent="loadDevAccounts"><label for="dev-access-key">접근 키</label><input id="dev-access-key" v-model="devAccessKey" type="password" autocomplete="off" required><button class="btn primary" type="submit" :disabled="!devAccessKey.trim()">확인</button></form><p v-if="devAccountsError" class="error" role="alert">{{devAccountsError}}</p><p v-if="authError" class="error" role="alert">{{authError}}</p><div class="local-account-list"><button v-for="account in localAccounts" :key="account.email" class="local-account-button" :class="`is-${accountKind(account)}`" :disabled="store.busy" @click="localSignIn(account)"><strong>{{account.name}}</strong><span>{{account.hint}}</span></button></div><p v-if="store.busy" class="muted" role="status"><span data-copy-key="shellText.text005">{{ copy.shellText.text005 }}</span></p><p v-if="store.error" class="error" role="alert">{{store.error}}</p></section>
      <form v-else class="auth-form" @submit.prevent="signIn">
        <LoginArtwork v-if="!developmentEntry" />
        <h1>로그인</h1>
        <p class="muted auth-description">회사 이메일과 비밀번호로<br>로그인해 주세요.</p>
        <div class="field">
          <label for="company-email"><span data-copy-key="login.emailLabel">{{ copy.login.emailLabel }}</span></label>
          <input id="company-email" v-model="email" type="email" autocomplete="email" required placeholder="kim.plan@sk.com" :aria-invalid="!!authError" aria-describedby="auth-help auth-error" @input="authError = ''" />
          <small id="auth-help" class="muted"><span data-copy-key="login.emailHelp">{{ copy.login.emailHelp }}</span></small>
        </div>
        <div class="field">
          <label for="auth-password"><span data-copy-key="login.passwordLabel">{{ copy.login.passwordLabel }}</span></label>
          <input id="auth-password" v-model="password" type="password" autocomplete="current-password" required maxlength="200" :aria-invalid="!!authError" aria-describedby="auth-error" @input="authError = ''" />
        </div>
        <p v-if="authError" id="auth-error" class="error" role="alert">{{ authError }}</p>
        <button class="btn primary auth-cta" type="submit" :disabled="store.busy || !email.trim() || !password">로그인</button>
        <p class="muted"><span data-copy-key="login.loginHelp">{{ copy.login.loginHelp }}</span></p>

      </form>
    </main>
    <footer class="muted"><span data-copy-key="login.footer">{{ copy.login.footer }}</span></footer>
  </div>
  <div v-else-if="store.actor?.role === 'executive'" class="auth-page public-auth executive-page">
    <main class="auth-main">
      <section class="auth-form executive-card" aria-labelledby="executive-title">
        <img class="brand-logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="145" height="56">
        <h1 id="executive-title"><span data-copy-key="executiveText.title">{{ copy.executiveText.title }}</span></h1>
        <p class="muted"><strong>{{ store.actor.name }}</strong> · <span data-copy-key="executiveText.role">{{ copy.executiveText.role }}</span></p>
        <p class="muted auth-description"><span data-copy-key="executiveText.body">{{ copy.executiveText.body }}</span></p>
        <a class="btn primary auth-cta" href="/pl-agent/"><span data-copy-key="executiveText.open">{{ copy.executiveText.open }}</span></a>
        <button class="btn auth-cta" type="button" :disabled="store.busy" @click="logout"><span data-copy-key="login.logout">{{ copy.login.logout }}</span></button>
      </section>
    </main>
  </div>
  <div v-else-if="store.actor" class="app-layout top-layout" :class="{'development-workspace':developmentEntry,'app-busy':store.busy}">
    <a class="skip-link" href="#main-content" @click.prevent="focusMain"><span data-copy-key="shellText.text015">{{ copy.shellText.text015 }}</span></a>
    <div class="topbar-shell">
      <a class="brand standalone-brand" :href="store.actor.role === 'org' ? '#/org-requests' : '#/home'"><img class="brand-logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="145" height="56"></a>
    <header class="topbar">
      <nav class="top-nav" aria-label="주 메뉴">
        <a v-for="menu in menus" :key="menu.id" :href="`#/${menu.id}`" class="top-link" :class="{ active: menuSelected(menu.id) }" :aria-current="menuSelected(menu.id) ? 'page' : undefined">
          <span class="top-link-label" :data-text="copy.pages[menu.id] || menu.label"><span :data-copy-key="'pages.'+menu.id">{{ copy.pages[menu.id] || menu.label }}</span></span><span v-if="menu.id === 'notifications' && store.unread" class="top-count">{{ store.unread }}</span><span v-else-if="menu.id === 'insights' && insightSummary?.signalCount" class="top-count">{{ insightSummary.signalCount }}</span>
        </a>
        <button v-if="store.actor.role==='planner'" class="top-link top-ai-trigger" :class="{active:aiPages.includes(page)}" type="button" aria-haspopup="menu" aria-controls="top-ai-menu" :aria-expanded="aiMenuOpen" @click="aiMenu.toggle($event)">
          <span class="ai-trigger-content">
          <svg class="ai-sparkle" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6L12 3Z" fill="currentColor"/><path d="m20 1 .8 2.2L23 4l-2.2.8L20 7l-.8-2.2L17 4l2.2-.8L20 1Z" fill="currentColor"/></svg>
          <span>AI</span>
          </span>
        </button>
        <PMenu v-if="store.actor.role==='planner'" id="top-ai-menu" ref="aiMenu" class="top-ai-menu" :model="aiMenuModel" popup @show="aiMenuOpen=true" @hide="aiMenuOpen=false" />
      </nav>
      <MonthlyTabs v-if="monthlyPages.includes(page)" :page="page" @navigate="navigate" />
      <div id="topbar-period-slot" class="topbar-period-slot"></div>
      <button class="topbar-user" type="button" :aria-label="`내 정보 (${store.actor.name})`" aria-haspopup="menu" aria-controls="top-user-menu" :aria-expanded="userMenuOpen" @click="userMenu.toggle($event)"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="4.2" fill="currentColor"/><path d="M3.8 20.2c.6-4 4-6.7 8.2-6.7s7.6 2.7 8.2 6.7c.1.5-.3.8-.7.8H4.5c-.4 0-.8-.3-.7-.8Z" fill="currentColor"/></svg></button>
      <PMenu id="top-user-menu" ref="userMenu" class="top-user-menu" :model="userMenuModel" popup @show="userMenuOpen=true" @hide="userMenuOpen=false">
        <template #start><div class="top-user-menu-head"><strong>{{ store.actor.name }}</strong><small>{{ store.actor.role === 'org' ? store.actor.department : '경영기획팀' }}</small><small>{{ store.actor.email }}</small></div></template>
        <template #item="{ props }"><a v-bind="props.action"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span data-copy-key="login.logout">{{ copy.login.logout }}</span></a></template>
      </PMenu>
    </header>
    </div>
    <div class="workspace-shell">
    <main id="main-content" class="main-content" :class="{ 'home-overview': page === 'home', 'notifications-overview': page === 'notifications' }" tabindex="-1">
      <p v-if="store.error" class="notice error" role="alert">{{ store.error }}</p><p v-if="store.busy" class="sr-only" role="status"><span data-copy-key="shellText.text016">{{ copy.shellText.text016 }}</span></p>
      <HomePanel v-if="page === 'home'" @navigate="navigate" />
      <DecisionAgentPanel v-else-if="page === 'decision-agent'" />
      <MonthlyPanel v-else-if="monthlyPages.includes(page)" :page="page" @navigate="navigate" />
      <OrgImprovementPanel v-else-if="page === 'org-improvements'" />
      <OrgPanel v-else-if="page.startsWith('org-')" :page="page" @navigate="navigate" />
      <InsightPage v-else-if="page==='insights'" @navigate="navigate" />
      <ReportPanel v-else-if="page==='reports'" /><ManagementPanels v-else :page="page" @navigate="navigate" />
    </main>
    </div>
    <HelperWidget v-if="store.actor.role==='planner'" />
  </div>
  <dialog ref="logoutDialog" class="confirm-dialog" aria-labelledby="logout-title"><h2 id="logout-title"><span data-copy-key="login.logoutTitle">{{ copy.login.logoutTitle }}</span></h2><p class="muted"><span data-copy-key="login.logoutHelp">{{ copy.login.logoutHelp }}</span></p><div class="actions"><button class="btn" @click="logoutDialog.close()"><span data-copy-key="login.cancel">{{ copy.login.cancel }}</span></button><button class="btn primary" @click="logout"><span data-copy-key="login.logout">{{ copy.login.logout }}</span></button></div></dialog>
</template>

<style>
.app-layout:not(.development-workspace){-webkit-user-select:none;user-select:none}
.app-layout:not(.development-workspace) :is(input,textarea,[contenteditable]:not([contenteditable="false"])){-webkit-user-select:text;user-select:text}

.app-layout .workspace-shell .main-content:is(.notifications-overview,.home-overview){padding-bottom:0}

.topbar .top-ai-trigger{gap:8px;padding:8px 15px;border:1px solid #cbb9ea;background:linear-gradient(115deg,#f1ebff,#eef4ff);color:#65439e;font-family:inherit;font-size:12px;font-weight:700;line-height:1.2;box-shadow:0 2px 7px #7650a51a;cursor:pointer;transition:background .15s,box-shadow .15s}
.topbar .top-ai-trigger:hover{background:linear-gradient(115deg,#e9ddff,#eef4ff);color:#533184;box-shadow:0 3px 10px #7650a52b}
.topbar .top-ai-trigger.active{background:#6946a2;color:#fff;border-color:#6946a2;box-shadow:0 2px 8px #6946a22b}
.top-ai-trigger:focus-visible{outline:2px solid #8d66c4;outline-offset:3px}
.top-ai-menu.p-menu{min-width:230px;padding:6px;border:1px solid #dfd4ef;border-radius:12px;box-shadow:0 10px 32px #30204226;background:#fff}
.top-ai-menu .p-menu-item-link{padding:11px 13px;font-size:13px;color:#49355e;gap:8px;text-decoration:none}
.top-ai-menu .p-menu-item-content{border-radius:7px}
.top-user-menu.p-menu{min-width:220px;padding:6px;border:1px solid #e1e8e4;border-radius:12px;box-shadow:0 10px 32px #18211c1f;background:#fff}
.top-user-menu-head{display:flex;flex-direction:column;gap:2px;padding:10px 12px 8px;border-bottom:1px solid #edf1ef;margin-bottom:4px;line-height:1.35}
.top-user-menu-head strong{font-size:13px;color:#18211c}.top-user-menu-head small{font-size:12px;color:#5f6e66;word-break:break-all}
.top-user-menu .p-menu-item-content{border-radius:8px}
.top-user-menu .p-menu-item-link{display:flex;align-items:center;gap:8px;padding:10px 12px;font-size:13px;color:#18211c;text-decoration:none}
.top-user-menu .p-menu-item-content:hover,.top-user-menu .p-menu-item.p-focus>.p-menu-item-content{background:#f2f5f3}
.top-ai-menu .p-menu-item-content:hover,.top-ai-menu .p-menu-item.p-focus>.p-menu-item-content{background:#f3edfc;color:#5c3895}
</style>
