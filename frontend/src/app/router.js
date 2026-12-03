import copy from './copy-text.js'
import { createRouter } from 'vue-router'

export const pageTitles = copy.pages

// Client navigation guards complement server authorization.
export function createAppRouter(history, store) {
  const router = createRouter({ history, routes: [
    { path: '/', name: 'landing', component: { render: () => null } },
    ...Object.keys(pageTitles).map(name => ({ path: `/${name}`, name, component: { render: () => null } })),
    { path: '/:pathMatch(.*)*', redirect: '/login' },
  ] })
  router.beforeEach(to => {
    if (to.name === 'landing') {
      return store.actor ? { name: store.actor.role === 'org' ? 'org-requests' : 'home', replace: true } : true
    }
    if (to.name === 'login') return store.actor ? { name: store.actor.role === 'org' ? 'org-requests' : 'home', replace: true } : true
    if (!store.actor) return { name: 'login', replace: true }
    const isOrgPage = String(to.name).startsWith('org-')
    if (store.actor.role === 'org' && !isOrgPage) return { name: 'org-requests', replace: true }
    if (store.actor.role !== 'org' && isOrgPage) return { name: 'home', replace: true }
    if (['org-upload', 'org-explanation'].includes(to.name)) {
      const request = store.activeOrgRequest
      if (!request || request.status === '제출 완료' ||
        (to.name === 'org-explanation') !== (request.type === 'explanation')) {
        return { name: 'org-requests', replace: true }
      }
    }
    if (to.name === 'calculator' && store.live && !store.activeOrg) return { name: 'monthly', replace: true }
    // 와이어프레임 4-3: 선택 항목은 Gap 상세(cell)에서 바로 검토한다. 예전 workspace 주소는 cell로 보낸다.
    if (to.name === 'workspace') return { name: store.carts[store.activeOrg]?.length ? 'cell' : 'monthly', replace: true }
    // 최근 본 셀은 장바구니와 무관하게 클릭한 항목을 그대로 연다(#132). 장바구니·검토 건수는 바꾸지 않는다.
    if (to.name === 'cell' && store.live && isRecentCellEntry(store)) return
    if (to.name === 'cell' && store.live) {
      const cart = store.carts[store.activeOrg] || []
      if (!cart.length) return { name: 'monthly', replace: true }
      const session = store.monthlySession?.(store.activeOrg)
      if (session && !cart.some(item => item.id === session.activeCell)) session.activeCell = cart[0].id
    }
    if ((to.name === 'cell' || (to.name === 'calculator' && !store.live)) && !store.items[store.activeOrg]?.length) return { name: 'monthly', replace: true }
  })
  return router
}

/** 홈 '최근 본 셀'에서 연 상세인지 판단한다.
 * Args: store 화면 store. Returns: 최근 조회 대상 조직·항목과 현재 세션이 일치하면 true.
 * Raises: 없음. Side Effects: 없음.
 */
export function isRecentCellEntry(store) {
  const target = store.recentCellTarget
  if (!target || String(target.organizationId) !== String(store.activeOrg)) return false
  const session = store.monthlySessions?.[store.activeOrg]
  return session?.detailSource === 'recent' && String(session.activeCell) === String(target.id)
}
