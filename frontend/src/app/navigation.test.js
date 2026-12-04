import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter } from './router.js'

test('public landing and login stay separate while dev and authenticated entries keep their workflow', async () => {
  const store = { actor: null }
  const router = createAppRouter(createMemoryHistory(), store)
  await router.push('/')
  assert.equal(router.currentRoute.value.name, 'landing')
  await router.push('/login')
  assert.equal(router.currentRoute.value.name, 'login')
  await router.push('/monthly')
  assert.equal(router.currentRoute.value.name, 'login')
  const devRouter = createAppRouter(createMemoryHistory('/dev'), store)
  await devRouter.push('/')
  assert.equal(devRouter.currentRoute.value.name, 'landing')
  await devRouter.push('/login')
  assert.equal(devRouter.currentRoute.value.name, 'login')
  for (const [role, destination] of [['planner', 'home'], ['org', 'org-requests']]) {
    store.actor = { role }
    await router.push('/')
    assert.equal(router.currentRoute.value.name, destination)
    await router.push('/login')
    assert.equal(router.currentRoute.value.name, destination)
  }
})

test('connected calculator opens before fetching results; cell requires context and workspace now opens cell', async () => {
  const store = {live:true,actor:{role:'planner'},activeOrg:'1',items:{},carts:{}}
  const router=createAppRouter(createMemoryHistory(),store)
  await router.push('/calculator')
  assert.equal(router.currentRoute.value.name,'calculator')
  await router.push('/cell')
  assert.equal(router.currentRoute.value.name,'monthly')
  await router.push('/workspace')
  assert.equal(router.currentRoute.value.name,'monthly')
  store.items['1']=[{id:'2'}];store.carts['1']=[{id:'2'}]
  await router.push('/workspace')
  assert.equal(router.currentRoute.value.name,'cell')
})

test('최근 본 셀은 장바구니와 상관없이 클릭한 항목을 연다(#132)', async () => {
  const sessions={}
  const store={live:true,actor:{role:'planner'},activeOrg:'1',items:{},carts:{},monthlySessions:sessions,
    monthlySession(org){return sessions[org] ||= {activeCell:'',detailSource:'cart'}},
    recentCellTarget:{id:'recent-1',organizationId:'1',item:{id:'recent-1'}}}
  store.monthlySession('1').activeCell='recent-1';store.monthlySession('1').detailSource='recent'
  const router=createAppRouter(createMemoryHistory(),store)
  // A: 장바구니가 비어 있어도 열린다
  await router.push('/cell')
  assert.equal(router.currentRoute.value.name,'cell')
  assert.equal(sessions['1'].activeCell,'recent-1')
  // B: 장바구니에 다른 항목만 있어도 클릭한 ID를 유지하고 장바구니는 그대로 둔다
  await router.push('/monthly')
  store.carts['1']=[{id:'another-item'}];store.items['1']=[{id:'another-item'}]
  await router.push('/cell')
  assert.equal(router.currentRoute.value.name,'cell')
  assert.equal(sessions['1'].activeCell,'recent-1')
  assert.deepEqual(store.carts['1'],[{id:'another-item'}])
  // 장바구니에서 연 상세는 기존처럼 장바구니 항목으로 맞춘다
  await router.push('/monthly')
  sessions['1'].detailSource='cart'
  await router.push('/cell')
  assert.equal(sessions['1'].activeCell,'another-item')
})

test('direct links and browser history cannot enter another role or an invalid workflow', async () => {
  // 라우터 가드가 읽는 필드만 가진 store. 조직 요청 상태는 live-store와 같은 getter 형태로 둔다.
  const orgRequests = [{ id: 'explanation-11', type: 'explanation', status: '작성 필요' }]
  const store = { live: false, actor: null, activeRequest: '', activeOrg: 'F10', items: { F10: [{ id: 'A1' }] }, carts: {},
    get activeOrgRequest() { return orgRequests.find(request => request.id === this.activeRequest) || null },
    activateOrgRequest(id) { this.activeRequest = id; return !!this.activeOrgRequest } }
  const router = createAppRouter(createMemoryHistory(), store)
  await router.push('/calculator')
  assert.equal(router.currentRoute.value.name, 'login')
  store.actor = { role: 'org', orgId: 'F10' }
  await router.push('/home')
  assert.equal(router.currentRoute.value.name, 'org-requests')
  store.activateOrgRequest('explanation-11')
  await router.push('/org-explanation')
  assert.equal(router.currentRoute.value.name, 'org-explanation')
  await router.push('/org-upload')
  assert.equal(router.currentRoute.value.name, 'org-requests')
  store.activeRequest = 'unknown'
  await router.push('/org-explanation')
  assert.equal(router.currentRoute.value.name, 'org-requests')
  store.actor = { role: 'planner' }
  await router.push('/org-history')
  assert.equal(router.currentRoute.value.name, 'home')
  await router.push('/workspace')
  assert.equal(router.currentRoute.value.name, 'monthly')
  store.activeOrg = 'F30'
  await router.push('/calculator')
  assert.equal(router.currentRoute.value.name, 'monthly')
  store.actor = null
  await router.push('/home')
  assert.equal(router.currentRoute.value.name, 'login')
})

/** 최신 업무 경로와 Agent의 기획자·조직 직접 진입이 함께 유지되는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 경로·역할 검증 실패.
 * Side Effects: 메모리 라우터만 이동하며 API·파일·실제 로그인에 접근하지 않는다.
 */
test('Agent routes coexist with report and monthly pages while preserving role boundaries', async function agentRouteBoundaries() {
  const store = { live: true, actor: { role: 'planner' }, items: {}, carts: {} }
  const router = createAppRouter(createMemoryHistory(), store)
  for (const page of ['decision-agent', 'reports', 'monthly']) {
    await router.push(`/${page}`)
    assert.equal(router.currentRoute.value.name, page)
  }
  await router.push('/org-improvements')
  assert.equal(router.currentRoute.value.name, 'home')
  store.actor = { role: 'org' }
  await router.push('/org-improvements')
  assert.equal(router.currentRoute.value.name, 'org-improvements')
  await router.push('/decision-agent')
  assert.equal(router.currentRoute.value.name, 'org-requests')
  store.actor = null
  await router.push('/org-improvements')
  assert.equal(router.currentRoute.value.name, 'login')
})

test('경영진은 안내 화면만 열고 다른 역할은 경영진 화면에 들어가지 않는다', async () => {
  const store = { live: true, actor: { role: 'executive' }, items: {}, carts: {} }
  const router = createAppRouter(createMemoryHistory(), store)
  for (const page of ['/home', '/monthly', '/org-requests', '/login', '/']) {
    await router.push(page)
    assert.equal(router.currentRoute.value.name, 'executive', page)
  }
  store.actor = { role: 'planner' }
  await router.push('/monthly')   // 같은 주소 재이동은 가드를 거치지 않으므로 먼저 다른 화면으로 옮긴다
  await router.push('/executive')
  assert.equal(router.currentRoute.value.name, 'home')
  store.actor = { role: 'org' }
  await router.push('/org-history')
  await router.push('/executive')
  assert.equal(router.currentRoute.value.name, 'org-requests')
})
