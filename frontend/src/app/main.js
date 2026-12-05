import { createApp } from 'vue'
import overlayScroll from './overlay-scrollbar.js'
import { createPinia } from 'pinia'
import { createWebHashHistory } from 'vue-router'
import { createAppRouter } from './router.js'
import { useAppStore } from './live-store.js'
import App from './App.vue'
import {installPrimeVue} from './primevue.js'
import './primevue-layout.css'
import './app.css'
import './workspace.css'
import './responsive.css'
import './legacy-design-bridge.css'
import './density.css'
import './display-preview.css'
import './site-landing.css'
import './login-page.css'
import './scrollbar-hover.js'
import {refreshSharedCopy,startSharedCopySync} from './copy-text.js'

// P&L Agent는 /pl-agent/ 아래 상대 경로를 쓴다. 끝 슬래시 없이 들어오면(이 앱이 받음) 슬래시를 붙여 다시 연다.
if (window.location.pathname === '/pl-agent') window.location.replace('/pl-agent/' + window.location.search + window.location.hash)

const pinia = createPinia()
const app = installPrimeVue(createApp(App)).use(pinia)
// 표 위에 겹쳐 뜨는 세로 스크롤바(자리 차지 없음)를 모든 화면에서 v-overlay-scroll로 쓴다.
app.directive('overlay-scroll', overlayScroll)
const store = useAppStore(pinia)
// Confirm authentication before the first route guard can redirect to login.
async function start() {
  try { await store.restoreLogin() }
  catch { store.error = '로그인 상태를 확인하지 못했습니다. 서버 연결을 확인하고 새로고침해 주세요. 저장된 로그인 정보는 유지됩니다.' }
  const router = createAppRouter(createWebHashHistory(), store)
  app.use(router)
  await router.isReady()
  app.mount('#app')
  // 공개 소개 화면은 공통 문구 API를 기다리지 않고 기본 문구로 바로 보여 준다.
  refreshSharedCopy().catch(() => {
    if (router.currentRoute.value.name !== 'landing') store.notify('공통 문구를 불러오지 못해 기본 문구로 표시합니다.','error')
  })
  const stopCopySync=startSharedCopySync()
  if(import.meta.hot) import.meta.hot.dispose(stopCopySync)
}
start()
