import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createRenderer, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAppStore } from './live-store.js'
import { helperScreenContext } from './helper-context.js'
import { helperIntent, helperReadBase, helperScopeLabel, unresolvedHelperOrganization } from './helper-assistance.js'

const widgetUrl = new URL('./HelperWidget.vue', import.meta.url)
const descriptor = parse(readFileSync(widgetUrl, 'utf8')).descriptor
// 스타일 애니메이션만 제외하고 실제 템플릿·입력 이벤트·조회 흐름을 메모리에서 실행한다.
const compiled = compileScript(descriptor, { id: 'helper-widget-regression', inlineTemplate: true }).content
  .replace(/import ['"][^'"]+\.css['"]/g, '')
  .replace('Transition as _Transition', 'BaseTransition as _Transition')
  .replace(/from (['"])([^'"]+)\1/g, (_, quote, specifier) => `from ${quote}${specifier.startsWith('.') ? new URL(specifier, widgetUrl).href : import.meta.resolve(specifier)}${quote}`)
const HelperWidget = (await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)).default
const organizations = [{ id: '1', name: '네트워크인프라부문' }, { id: '2', name: '플랫폼부문' }]

test('조직 확인은 등록 이름·일반 범위와 미등록 이름·번호를 구분한다', () => {
  for (const question of ['네트워크인프라부문 매출', '전사 매출', '그럼 다른 사업부 매출은?', '이 조직의 매출']) {
    assert.equal(unresolvedHelperOrganization(question, organizations), false, question)
  }
  for (const question of ['없는사업부 매출', '사업부99의 매출', '미등록부서 소명']) {
    assert.equal(unresolvedHelperOrganization(question, organizations), true, question)
  }
})

/** 브라우저 대신 렌더링 결과와 입력 리스너를 보관하는 노드를 만든다.
 * Args: type 태그 또는 노드 종류, text 초기 문자열. Returns: 메모리 노드.
 * Raises: 없음. Side Effects: 없음.
 */
function node(type, text = '') {
  return {
    type, tagName: type.toUpperCase(), text, props: {}, children: [], parent: null, style: {}, listeners: {}, value: '',
    /** 입력 리스너를 등록한다. Args: name 이벤트, listener 콜백. Returns: 없음. Raises: 없음. Side Effects: 노드 메모리 변경. */
    addEventListener(name, listener) { this.listeners[name] = listener },
    /** 입력 리스너를 제거한다. Args: name 이벤트. Returns: 없음. Raises: 없음. Side Effects: 노드 메모리 변경. */
    removeEventListener(name) { delete this.listeners[name] },
    /** 포커스를 기록한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 모의 document 변경. */
    focus() { globalThis.document.activeElement = this },
    /** 입력 노드의 문서 루트를 반환한다. Args: 없음. Returns: 모의 document. Raises: 없음. Side Effects: 없음. */
    getRootNode() { return globalThis.document },
  }
}

/** 노드를 기존 부모에서 분리한다.
 * Args: target 메모리 노드. Returns: 없음. Raises: 없음. Side Effects: 메모리 트리 변경.
 */
function removeNode(target) {
  if (!target.parent) return
  target.parent.children.splice(target.parent.children.indexOf(target), 1)
  target.parent = null
}

/** 부모의 기준 노드 앞에 삽입한다.
 * Args: target 노드, parent 부모, anchor 기준 노드. Returns: 없음. Raises: 없음. Side Effects: 메모리 트리 변경.
 */
function insertNode(target, parent, anchor = null) {
  removeNode(target)
  const index = anchor ? parent.children.indexOf(anchor) : -1
  parent.children.splice(index < 0 ? parent.children.length : index, 0, target)
  target.parent = parent
}

/** 다음 형제 노드를 반환한다.
 * Args: target 노드. Returns: 다음 형제 또는 null. Raises: 없음. Side Effects: 없음.
 */
function sibling(target) {
  return target.parent?.children[target.parent.children.indexOf(target) + 1] || null
}

/** 렌더링된 속성을 기록한다.
 * Args: target 노드, key 속성명, previous 이전 값, value 새 값. Returns: 없음. Raises: 없음. Side Effects: 노드 속성 변경.
 */
function patchProperty(target, key, previous, value) {
  target.props[key] = value
  if (key === 'value') target.value = value
}

/** 문자열과 기존 자식 목록을 교체한다.
 * Args: target 노드, text 문자열. Returns: 없음. Raises: 없음. Side Effects: 메모리 트리 변경.
 */
function setElementText(target, text) {
  target.text = text
  target.children = []
}

/** 텍스트 노드의 문자열을 교체한다.
 * Args: target 노드, text 문자열. Returns: 없음. Raises: 없음. Side Effects: 메모리 노드 변경.
 */
function setText(target, text) { target.text = text }

/** 메모리 노드의 부모를 반환한다.
 * Args: target 노드. Returns: 부모 또는 null. Raises: 없음. Side Effects: 없음.
 */
function parentNode(target) { return target.parent }

/** 렌더러용 텍스트 노드를 만든다.
 * Args: text 문자열. Returns: 텍스트 노드. Raises: 없음. Side Effects: 없음.
 */
function textNode(text) { return node('#text', text) }

/** 렌더러용 주석 노드를 만든다.
 * Args: text 문자열. Returns: 주석 노드. Raises: 없음. Side Effects: 없음.
 */
function commentNode(text) { return node('#comment', text) }

/** 렌더러의 네임스페이스 인자를 표시 문자열과 구분하여 요소를 만든다.
 * Args: type 태그. Returns: 요소 노드. Raises: 없음. Side Effects: 없음.
 */
function elementNode(type) { return node(type) }

const renderer = createRenderer({ createElement: elementNode, createText: textNode, createComment: commentNode,
  insert: insertNode, remove: removeNode, patchProp: patchProperty, setElementText, setText, parentNode, nextSibling: sibling })

/** 렌더링 트리에서 조건에 맞는 모든 노드를 찾는다.
 * Args: root 시작 노드, predicate 조건 함수. Returns: 일치 노드 배열. Raises: 없음. Side Effects: 없음.
 */
function findAll(root, predicate) {
  return [...(predicate(root) ? [root] : []), ...root.children.flatMap(child => findAll(child, predicate))]
}

/** 주석을 제외한 노드의 표시 문자열을 반환한다.
 * Args: target 노드. Returns: 표시 문자열. Raises: 없음. Side Effects: 없음.
 */
function content(target) {
  return target.type === '#comment' ? '' : target.text + target.children.map(content).join('')
}

/** Vue와 읽기 요청의 마이크로태스크를 기다린다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음. Side Effects: 대기 중인 메모리 작업 실행.
 */
async function settle() {
  for (let index = 0; index < 15; index++) await nextTick()
}

/** 실제 헬퍼를 독립 Pinia·라우터·읽기 응답으로 마운트한다.
 * Args: t 테스트 정리 컨텍스트, initial 화면 조건 덮어쓰기. Returns: 입력·관찰 도구.
 * Raises: 예상하지 않은 API 요청 또는 컴포넌트 오류. Side Effects: 메모리 DOM·모의 읽기 호출만 사용하며 파일·네트워크를 생성하지 않는다.
 */
async function mountHelper(t, initial = {}) {
  const previousDocument = globalThis.document
  const previousDocumentClass = globalThis.Document
  globalThis.Document = class MemoryDocument {}
  globalThis.document = Object.assign(new globalThis.Document(), { activeElement: null, addEventListener() {}, removeEventListener() {} })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ name: 'home', path: '/', component: { render: () => null } }] })
  await router.push('/')
  const pinia = createPinia(), store = useAppStore(pinia), root = node('root'), calls = []
  store.actor = { id: 7, role: 'planner' }
  store.organizations = organizations.map(org => ({ ...org }))
  helperScreenContext.value = { page: 'home', actorId: 7, year: 2026, month: 11, period: 'MONTH', masterId: 202611,
    versionLabel: 'master_2026_11', ...initial }
  const control = { failNext: false, pending: null }
  /** 선택 기간에 해당하는 손익 조회 응답을 반환한다.
   * Args: path 실제 컴포넌트의 API 경로. Returns: Promise<조회 응답>.
   * Raises: 예약한 실패 또는 알 수 없는 경로. Side Effects: 호출 목록과 예약 상태를 메모리에 기록한다.
   */
  store.api = async function api(path, options = {}) {
    // 실제 fetch처럼 취소된 신호로는 요청을 보내지 않는다.
    if (options.signal?.aborted) { const stopped = new Error('aborted'); stopped.name = 'AbortError'; throw stopped }
    const url = new URL(path, 'https://helper.invalid'), params = Object.fromEntries(url.searchParams)
    calls.push({ path: url.pathname, ...params, ...(options.body ? { body: options.body } : {}) })
    if (url.pathname === '/api/v1/home/status') {
      if (control.pending) { const wait = control.pending; control.pending = null; await wait }
      const id = Number(params.year) * 100 + Number(params.month)
      return { master: { id, label: `master_${params.year}_${params.month}` }, masters: [
        { id, label: `master_${params.year}_${params.month}` }, { id: id + 1000000, label: `alternate_${params.year}_${params.month}` },
      ] }
    }
    if (control.failNext) { control.failNext = false; throw new Error('fixture read failure') }
    const values = control.values || ['OP', 'REVENUE', 'COST'].map(key => ({ key, actual: '1200000000', plan: '1000000000', vsPlanAmount: '200000000' }))
    if (url.pathname === '/api/v1/home/pnl') return { dataStatus: 'CONFIRMED', kpis: values }
    if (url.pathname === '/api/v1/home/division-pnl') return { dataStatus: 'CONFIRMED', included: true, values }
    if (url.pathname === '/api/v1/home/divisions') return { dataStatus: 'CONFIRMED', columns: organizations.map(org => ({
      organization: org, op: '1200000000', revenue: '1200000000', vsPlanAmount: '200000000',
    })) }
    if (url.pathname === '/api/v1/archive/explanations') return control.explanations || { items: [], years: [2026] }
    if (url.pathname === '/api/v1/helper/interpret') return control.interpret || { suggestions: [] }
    throw new Error(`unexpected API: ${url.pathname}`)
  }
  const app = renderer.createApp(HelperWidget)
  app.use(pinia).use(router)
  app.mount(root)
  t.after(() => { app.unmount(); helperScreenContext.value = null; globalThis.document = previousDocument; globalThis.Document = previousDocumentClass })
  await settle()
  await findAll(root, item => item.props['aria-label'] === '셀장고 헬퍼 열기')[0].props.onClick()
  await settle()

  /** 표시된 입력창으로 질문을 작성하고 폼을 제출한다.
   * Args: question 자연어 질문. Returns: Promise<void>. Raises: 입력 DOM이 없으면 assertion 오류. Side Effects: 실제 v-model·submit 이벤트 실행.
   */
  async function ask(question) {
    const input = findAll(root, item => item.type === 'input')[0]
    assert.ok(input)
    input.value = question
    input.listeners.input({ target: input })
    await nextTick()
    findAll(root, item => item.type === 'form')[0].props.onSubmit({ preventDefault() {} })
    await settle()
  }

  /** 표시된 버튼을 이름으로 찾아 클릭한다.
   * Args: label 정확한 버튼 문자열. Returns: Promise<void>. Raises: 버튼이 없으면 assertion 오류. Side Effects: 실제 click 이벤트 실행.
   */
  async function click(label) {
    const button = findAll(root, item => item.type === 'button' && content(item) === label).at(-1)
    assert.ok(button, `${label} 버튼이 필요합니다`)
    button.props.onClick()
    await settle()
  }

  /** 현재 화면 조건을 바꾸고 관찰자가 반영되기를 기다린다.
   * Args: change 바꿀 조건. Returns: Promise<void>. Raises: 없음. Side Effects: 공유 화면 기준 메모리 변경.
   */
  async function screen(change) {
    helperScreenContext.value = { ...helperScreenContext.value, ...change }
    await settle()
  }

  /** 카드의 표시 문자열을 반환한다.
   * Args: className CSS 클래스명. Returns: 문자열 배열. Raises: 없음. Side Effects: 없음.
   */
  function texts(className) {
    return findAll(root, item => String(item.props.class || '').split(' ').includes(className)).map(content)
  }

  /** 마지막 수치 요청을 반환한다.
   * Args: 없음. Returns: API 호출 기록 또는 undefined. Raises: 없음. Side Effects: 없음.
   */
  function lastRead() { return calls.filter(call => call.path !== '/api/v1/home/status').at(-1) }

  return { ask, click, screen, texts, lastRead, calls, control, store }
}

test('RCA: 최근 본 셀 질문은 없는 위치로 이동하지 않고 현재 미제공임을 안내한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('최근 본 셀은 어디 있어?')
  assert.match(helper.texts('hp-bubble').at(-1), /현재 화면에서 제공되지 않습니다/)
  assert.equal(helper.calls.length, 0)
})

test('RCA: 업로드와 보완 회신은 역할 안내와 경영기획팀 현황 버튼만 제공한다', async t => {
  const helper = await mountHelper(t)
  for (const question of ['엑셀 파일을 어떻게 올려?', '보완 소명에 어떻게 회신해?']) {
    await helper.ask(question)
    const reply = helper.texts('hp-bubble').at(-1)
    assert.match(reply, /조직 담당자/)
    assert.match(reply, /조직별 진행 현황 위치로 이동/)
    assert.doesNotMatch(reply, /파일 업로드 위치로 이동|소명 회신 위치로 이동/)
  }
  assert.equal(helper.calls.length, 0)
})

test('RCA: 제출본 승인 순서는 안내만 제공하고 승인 API를 호출하지 않는다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('제출본을 승인하는 순서 알려줘')
  assert.match(helper.texts('hp-bubble').at(-1), /검토·소명을 완료/)
  assert.match(helper.texts('hp-bubble').at(-1), /조직별 진행 현황 위치로 이동/)
  assert.equal(helper.calls.length, 0)
})

test('RCA: 직전 검색 후 완전한 12월 질문은 새 검색 조건을 그대로 사용한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('네트워크인프라부문 2026년 11월 외주비 소명 찾아줘')
  await helper.ask('네트워크인프라부문 2026년 12월 외주비 소명 찾아줘')
  const request = helper.calls.filter(call => call.path === '/api/v1/archive/explanations').at(-1)
  assert.equal(request.organizationId, '1')
  assert.equal(request.year, '2026')
  assert.equal(request.month, '12')
  assert.match(request.q, /외주비/)
  assert.ok(!helper.calls.some(call => call.path === '/api/v1/helper/interpret'))
})

test('RCA: 모르는 조직의 수치 조회는 전사·직전 조직으로 대체하지 않고 선택을 기다린다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('10월 매출 알려줘')
  const count = helper.calls.length
  await helper.ask('없는사업부의 11월 매출 보여줘')
  assert.equal(helper.calls.length, count)
  assert.match(helper.texts('hp-bubble').at(-1), /조직명을 찾지 못/)
  assert.match(helper.texts('hp-bubble').at(-1), /네트워크인프라부문/)
  await helper.click('네트워크인프라부문')
  assert.equal(helper.lastRead().organizationId, '1')
  assert.equal(helper.lastRead().month, '11')
  assert.equal(helper.texts('helper-result-title').at(-1), '네트워크인프라부문 매출')
})

test('RCA: 모르는 조직의 소명 검색도 전사 검색 없이 선택한 조직만 조회한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('없는사업부의 11월 외주비 소명 찾아줘')
  assert.equal(helper.calls.length, 0)
  await helper.click('플랫폼부문')
  assert.equal(helper.lastRead().organizationId, '2')
  assert.equal(helper.lastRead().month, '11')
  assert.equal(helper.lastRead().q, '외주비')
})

test('RCA: 조직을 고른 뒤 여러 기간을 고를 때 조직 선택을 다시 묻지 않는다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('없는사업부의 2026년 1월부터 3월까지 매출 알려줘')
  await helper.click('플랫폼부문')
  assert.equal(helper.calls.length, 0)
  await helper.click('3월')
  assert.equal(helper.lastRead().organizationId, '2')
  assert.equal(helper.lastRead().month, '3')
})

test('화면 11월에서 10월 조회 후 지표를 이어 물으면 동일 월·확정본을 유지한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('10월 영업이익 알려줘')
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().month, '10')
  assert.equal(helper.lastRead().masterId, '202610')
  assert.equal(helper.texts('helper-result-title').at(-1), '전사 매출')
  assert.match(helper.texts('helper-result-basis').at(-1), /2026년 10월.*master_2026_10/)
})

test('이어 묻는 조직 변경은 기간·확정본·직전 지표를 유지한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('네트워크인프라부문 10월 영업이익 알려줘')
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().organizationId, '1')
  await helper.ask('그럼 플랫폼부문은?')
  assert.equal(helper.lastRead().organizationId, '2')
  assert.equal(helper.lastRead().month, '10')
  assert.equal(helper.lastRead().masterId, '202610')
  assert.equal(helper.texts('helper-result-title').at(-1), '플랫폼부문 매출')
})

test('다른 조직이라는 질문은 선택 버튼을 제공하고 같은 비교 기준으로 조회한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('네트워크인프라부문 10월 매출 알려줘')
  const count = helper.calls.length
  await helper.ask('그럼 다른 조직은?')
  assert.equal(helper.calls.length, count)
  await helper.click('플랫폼부문')
  assert.equal(helper.lastRead().organizationId, '2')
  assert.equal(helper.lastRead().month, '10')
  assert.equal(helper.texts('helper-result-title').at(-1), '플랫폼부문 매출')
})

test('여러 조직을 언급한 후속 질문의 선택 버튼도 직전 조회 기준을 유지한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('10월 영업이익 알려줘')
  const count = helper.calls.length
  await helper.ask('그럼 네트워크인프라부문과 플랫폼부문 매출은?')
  assert.equal(helper.calls.length, count)
  await helper.click('플랫폼부문')
  assert.equal(helper.lastRead().organizationId, '2')
  assert.equal(helper.lastRead().month, '10')
  assert.equal(helper.lastRead().masterId, '202610')
  assert.equal(helper.texts('helper-result-title').at(-1), '플랫폼부문 매출')
})

test('이번 달과 현재 화면 기준 표현은 화면에 선택된 월로 돌아간다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('10월 영업이익 알려줘')
  await helper.ask('이번 달 매출 알려줘')
  assert.equal(helper.lastRead().month, '11')
  assert.equal(helper.lastRead().masterId, '202611')
  await helper.ask('10월 영업이익 알려줘')
  await helper.ask('현재 화면 기준으로 매출 알려줘')
  assert.equal(helper.lastRead().month, '11')
  assert.equal(helper.texts('helper-result-title').at(-1), '전사 매출')
})

test('월을 변경하면 해당 월의 확정본을 다시 찾고 명시하지 않은 조직은 유지한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('네트워크인프라부문 10월 매출 알려줘')
  await helper.ask('그럼 9월은?')
  assert.equal(helper.lastRead().month, '9')
  assert.equal(helper.lastRead().masterId, '202609')
  assert.equal(helper.lastRead().organizationId, '1')
  assert.match(helper.texts('helper-result-basis').at(-1), /2026년 9월.*master_2026_9/)
})

test('1월에서 지난달을 이어 물으면 전년도 12월의 확정본을 조회한다', async t => {
  const helper = await mountHelper(t, { month: 1, masterId: 202601, versionLabel: 'master_2026_1' })
  await helper.ask('영업이익 알려줘')
  await helper.ask('그럼 지난달은?')
  assert.equal(helper.lastRead().year, '2025')
  assert.equal(helper.lastRead().month, '12')
  assert.equal(helper.lastRead().masterId, '202512')
})

test('화면의 월·조직·버전 변경은 새 질문에 적용하고 이전 카드 기준은 보존한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('10월 영업이익 알려줘')
  const originalBasis = helper.texts('helper-result-basis')[0]
  await helper.screen({ month: 9, masterId: 202609, versionLabel: 'master_2026_9' })
  assert.match(helper.texts('helper-context-note').join(''), /기준.*변경/)
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().month, '9')
  await helper.screen({ organizationId: '2', organizationName: '플랫폼부문' })
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().organizationId, '2')
  await helper.screen({ masterId: 1202609, versionLabel: 'alternate_2026_9' })
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().masterId, '1202609')
  assert.equal(helper.texts('helper-result-basis')[0], originalBasis)
  assert.match(helper.texts('helper-result-basis').at(-1), /플랫폼부문.*alternate_2026_9/)
})

test('선택한 확정본은 지표 후속 질문에도 유지한다', async t => {
  const helper = await mountHelper(t, { month: 10, masterId: 1202610, versionLabel: 'alternate_2026_10' })
  await helper.ask('영업이익 알려줘')
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().masterId, '1202610')
  assert.match(helper.texts('helper-result-basis').at(-1), /alternate_2026_10/)
})

test('조회 실패는 직전 성공한 조회 조건을 덮어쓰지 않는다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('10월 영업이익 알려줘')
  helper.control.failNext = true
  await helper.ask('그럼 9월은?')
  assert.match(helper.texts('helper-result-basis').at(-1), /2026년 9월/)
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().month, '10')
  assert.equal(helper.lastRead().masterId, '202610')
})

test('관련 소명 질문은 문장 내 위치와 관계없이 직전 조직·월을 유지한다', () => {
  const screen = { year: 2026, month: 11 }
  const previous = { year: 2026, month: 10, organizationId: '1', masterId: 202610 }
  for (const question of ['해당 소명 보여줘', '10월 관련 소명 보여줘', '이 조직 소명 보여줘']) {
    assert.deepEqual(helperReadBase(question, screen, previous, organizations), previous)
  }
  assert.equal(helperReadBase('이번 달 관련 소명 보여줘', screen, previous).month, 11)
})

test('소명을 이어 물으면 같은 조직·월을 검색하고 일반 표현을 검색어에 넣지 않는다', async t => {
  const helper = await mountHelper(t)
  for (const question of ['그러면 소명 보여줘', '해당 소명 보여줘', '그럼 소명도 보여줘', '10월 관련 소명 보여줘']) {
    await helper.ask('네트워크인프라부문 10월 매출 알려줘')
    await helper.ask(question)
    assert.equal(helper.lastRead().path, '/api/v1/archive/explanations', question)
    assert.equal(helper.lastRead().organizationId, '1', question)
    assert.equal(helper.lastRead().month, '10', question)
    assert.equal(helper.lastRead().q, undefined, question)
  }
  await helper.ask('네트워크인프라부문 10월 매출 알려줘')
  await helper.ask('현재 화면 기준으로 소명 보여줘')
  assert.equal(helper.lastRead().path, '/api/v1/archive/explanations')
  assert.equal(helper.lastRead().month, '11')
  assert.equal(helper.lastRead().organizationId, undefined)
  assert.equal(helper.lastRead().q, undefined)
  assert.ok(!helper.calls.some(call => call.path === '/api/v1/helper/interpret'))
})

test('화면 기준 복귀 표현도 손익·제출 현황·소명 조회 의도를 유지한다', () => {
  assert.equal(helperIntent('현재 화면 기준으로 매출 알려줘'), 'pnl')
  assert.equal(helperIntent('현재 화면 기준으로 제출 현황 보여줘'), 'progress')
  assert.equal(helperIntent('현재 화면 기준으로 소명 보여줘'), 'explanation')
  assert.equal(helperIntent('현재 기준 알려줘'), 'basis')
})

test('화면이 A에서 B를 거쳐 A로 돌아와도 이전 요청의 늦은 응답은 폐기한다', async t => {
  const helper = await mountHelper(t)
  let release
  helper.control.pending = new Promise(resolve => { release = resolve })
  await helper.ask('10월 영업이익 알려줘')
  await helper.screen({ month: 9, masterId: 202609, versionLabel: 'master_2026_9' })
  await helper.screen({ month: 11, masterId: 202611, versionLabel: 'master_2026_11' })
  release()
  await settle()
  assert.equal(helper.texts('helper-result-title').length, 0)
  await helper.ask('그럼 매출은?')
  assert.equal(helper.lastRead().month, '11')
})


test('손익은 두 자리로 줄여 표시하고 원금액은 바꾸지 않는다', async t => {
  const helper = await mountHelper(t)
  const values = [{ key: 'OP', actual: '185707889000', vsPlanAmount: '-7905370000' }]
  helper.control.values = values
  await helper.ask('영업이익 알려줘')
  const display = helper.texts('helper-financial-values').at(-1)
  assert.match(display, /1,857\.07억 원/)
  assert.match(display, /1,936\.13억 원/)
  assert.match(display, /-79\.05억 원/)
  assert.equal(values[0].actual, '185707889000')
  assert.equal(values[0].vsPlanAmount, '-7905370000')
})

test('소명 결과는 세 개로 시작하고 더보기와 접기는 검색을 다시 하지 않는다', async t => {
  const helper = await mountHelper(t)
  helper.control.explanations = { years: [2026], items: Array.from({ length: 5 }, (_, index) => ({
    explanationId: String(index + 1), organizationName: '플랫폼부문', itemName: `조회항목${index + 1}`,
    year: 2026, submissionMonth: 11, targetMonth: 11, approvedLabel: 'ver11.01', round: 1,
    scenario: 'ACTUAL', explanation: `소명 원문 ${index + 1}`,
  })) }
  await helper.ask('소명 찾아줘')
  assert.equal(helper.texts('hp-snippet').length, 3)
  const count = helper.calls.length
  await helper.click('더보기 (2)')
  assert.equal(helper.texts('hp-snippet').length, 5)
  await helper.click('접기')
  assert.equal(helper.texts('hp-snippet').length, 3)
  assert.equal(helper.calls.length, count)
})

test('사용 방법 제목은 같은 화면 이름을 반복하지 않는다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('월간 시트 요청 어떻게 해?')
  assert.doesNotMatch(helper.texts('hp-bubble').at(-1), /월간 시트 요청 작성 › 월간 시트 요청 작성/)
})

test('헤더 버전은 화면의 공통 버전 표기를 사용한다', () => {
  assert.equal(helperScopeLabel({year:2026, month:11, versionLabel:'2026-11-01', organizationName:'MNO사업부'}),
    '2026년 11월 · ver11.01 · MNO사업부')
})


test('가장자리 버튼으로 최소화해도 대화가 유지되고 같은 버튼으로 다시 열린다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('현재 기준 알려줘')
  const answers = helper.texts('hp-bubble')
  await helper.click('최소화')
  assert.deepEqual(helper.texts('hp-launch-label'), ['도움말'])
  await helper.click('도움말')
  assert.deepEqual(helper.texts('hp-launch-label'), ['최소화'])
  assert.deepEqual(helper.texts('hp-bubble'), answers)
})

test('첫 질문 목록도 탭으로 닫고 다시 열 수 있으며 대화와 함께 표시된다', async t => {
  const helper = await mountHelper(t)
  assert.ok(helper.texts('helper-question-copy').length)
  await helper.click('자주 쓰는 질문')
  assert.equal(helper.texts('helper-question-copy').length, 0)
  await helper.ask('현재 기준 알려줘')
  const answers = helper.texts('hp-bubble')
  await helper.click('자주 쓰는 질문')
  assert.ok(helper.texts('helper-question-copy').length)
  assert.deepEqual(helper.texts('hp-bubble'), answers)
})

test('HELP-09: "10월 말고 11월"은 뺀 달이 아니라 남은 달을 조회한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('2026년 10월 말고 11월 전사 영업이익 알려줘')
  assert.equal(helper.lastRead().month, '11')
  assert.equal(helper.lastRead().year, '2026')
  assert.ok(!helper.calls.some(call => call.month === '10'))
})

test('HELP-10: 두 기간을 함께 물으면 한쪽만 답하지 않고 기간을 고르게 하며, 고른 기간만 조회한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('2025년 12월과 2026년 1월 각각 영업이익 알려줘')
  assert.equal(helper.calls.length, 0)
  await helper.click('2026년 1월')
  assert.equal(helper.lastRead().year, '2026')
  assert.equal(helper.lastRead().month, '1')
  assert.ok(!helper.calls.some(call => call.month === '12'))
})

test('HELP-13: 계정이 바뀌면 이전 질문이 시작한 후속 조회도 보내지 않는다', async t => {
  const helper = await mountHelper(t)
  let release
  helper.control.pending = new Promise(resolve => { release = resolve })
  await helper.ask('10월 영업이익 알려줘')
  helper.store.actor = { id: 8, role: 'planner' }
  await settle()
  release()
  await settle()
  assert.ok(!helper.calls.some(call => call.path === '/api/v1/home/pnl'))
  assert.equal(helper.texts('helper-result-title').length, 0)
})

test('기간 범위는 첫 달을 자동 조회하지 않고 선택한 기간만 조회한다', async t => {
  const helper = await mountHelper(t)
  await helper.ask('2026년 1월부터 3월까지 매출 알려줘')
  assert.equal(helper.calls.length, 0)
  await helper.click('3월')
  assert.equal(helper.lastRead().year, '2026')
  assert.equal(helper.lastRead().month, '3')
})

test('HELP-07: 검색이 0건이면 같은 범위 조건으로 대체 검색어를 묻고, 그 범위에 소명 항목이 없으면 묻지 않는다', async t => {
  const helper = await mountHelper(t)
  helper.control.explanations = { items: [], years: [2026], itemNames: ['기타외주용역비', '통신시설수선비'] }
  helper.control.interpret = { suggestions: ['외주용역비'] }
  await helper.ask('네트워크인프라부문 10월 하청 소명 찾아줘')
  const interpret = helper.calls.find(call => call.path === '/api/v1/helper/interpret')
  assert.deepEqual(interpret.body.lastSearch, { organization: '네트워크인프라부문', year: 2026, month: 10, keywords: ['하청'] })
  assert.equal(helper.lastRead().q, '외주용역비')
  helper.control.explanations = { items: [], years: [], itemNames: [] }
  const before = helper.calls.filter(call => call.path === '/api/v1/helper/interpret').length
  await helper.ask('플랫폼부문 3월 하청 소명 찾아줘')
  assert.equal(helper.calls.filter(call => call.path === '/api/v1/helper/interpret').length, before)  // 후보가 없으면 AI를 부르지 않는다
})
