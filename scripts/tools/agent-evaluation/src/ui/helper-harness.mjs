import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createRenderer, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAppStore } from '../../../../../frontend/src/app/live-store.js'
import { helperScreenContext } from '../../../../../frontend/src/app/helper-context.js'
import { helperIntent, helperReadBase, helperScopeLabel } from '../../../../../frontend/src/app/helper-assistance.js'

const widgetUrl = new URL('../../../../../frontend/src/app/HelperWidget.vue', import.meta.url)
const descriptor = parse(readFileSync(widgetUrl, 'utf8')).descriptor
// 스타일 애니메이션만 제외하고 실제 템플릿·입력 이벤트·조회 흐름을 메모리에서 실행한다.
const compiled = compileScript(descriptor, { id: 'helper-widget-regression', inlineTemplate: true }).content
  .replace(/import ['"][^'"]+\.css['"]/g, '')
  .replace('Transition as _Transition', 'BaseTransition as _Transition')
  .replace(/from (['"])([^'"]+)\1/g, (_, quote, specifier) => `from ${quote}${specifier.startsWith('.') ? new URL(specifier, widgetUrl).href : import.meta.resolve(specifier)}${quote}`)
const HelperWidget = (await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)).default
export const organizations = [{ id: '1', name: '네트워크인프라부문' }, { id: '2', name: '플랫폼부문' }]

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
export async function mountHelper(t, initial = {}) {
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
    calls.push({ path: url.pathname, method: options.method || 'GET', ...params, ...(options.body ? { body: options.body } : {}) })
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

  return { ask, click, screen, texts, lastRead, calls, control, store, settle, buttons: () => findAll(root, n => n.type === 'button').map(content) }
}

export { renderer, node, settle }
