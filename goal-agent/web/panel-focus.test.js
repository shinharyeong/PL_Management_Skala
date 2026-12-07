import test from 'node:test';
import assert from 'node:assert/strict';
import { installPanelFocus } from './panel-focus.js';

/**
 * 집중 보기가 사용하는 DOM 이동·이벤트·포커스만 메모리에서 제공한다.
 * Args: 없음. Returns: 문서·두 패널·이벤트 전달·제어기 생성 재료.
 * Raises: 잘못된 DOM 이동 시 Error. Side Effects: 메모리 객체만 생성하며 브라우저·파일·네트워크를 쓰지 않는다.
 */
function fixture() {
  let root;
  /**
   * 최소 요소를 만들고 원본 노드의 위치·연결·이벤트를 추적한다.
   * Args: tag(태그), id(선택 ID), dataset(선택 data 속성). Returns: 메모리 요소.
   * Raises: 없음. Side Effects: 새 메모리 객체 생성.
   */
  function element(tag = 'div', id = '', dataset = {}) {
    const classes = new Set(), listeners = new Map(), attributes = new Map();
    return {
      tagName: tag.toUpperCase(), id, dataset, parentNode: null, children: [], hidden: false, disabled: false, style: {}, open: false, textContent: '',
      classList: {
        /** 목적: 클래스 추가. Args: name. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
        add(name) { classes.add(name); },
        /** 목적: 클래스 제거. Args: name. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
        remove(name) { classes.delete(name); },
        /** 목적: 클래스 여부. Args: name. Returns: bool. Raises: 없음. Side Effects: 없음. */
        contains(name) { return classes.has(name); }
      },
      listeners,
      /** 목적: 현재 문서 연결 검사. Args: 없음. Returns: bool. Raises: 없음. Side Effects: 없음. */
      get isConnected() { return this === root?.body || Boolean(this.parentNode?.isConnected); },
      /** 목적: 속성 보관. Args: key,value. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
      setAttribute(key, value) { attributes.set(key, value); },
      /** 목적: 속성 읽기. Args: key. Returns: 값/null. Raises: 없음. Side Effects: 없음. */
      getAttribute(key) { return attributes.get(key) ?? null; },
      /** 목적: 조상 포함 관계. Args: target. Returns: bool. Raises: 없음. Side Effects: 없음. */
      contains(target) { return target === this || this.children.some(child => child.contains(target)); },
      /** 목적: 지원하는 선택자 검사. Args: selector. Returns: bool. Raises: 없음. Side Effects: 없음. */
      matches(selector) {
        if (selector.startsWith('#')) return this.id === selector.slice(1);
        return selector === '[data-focus-open]' ? Object.hasOwn(this.dataset, 'focusOpen') : selector === '[data-focus-panel]' && Object.hasOwn(this.dataset, 'focusPanel');
      },
      /** 목적: 선택자 조상 찾기. Args: selector. Returns: 요소/null. Raises: 없음. Side Effects: 없음. */
      closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector) || null; },
      /** 목적: 자손 선택자 조회. Args: selector. Returns: 요소 배열. Raises: 없음. Side Effects: 없음. */
      querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); },
      /** 목적: 원본 노드 이동. Args: child. Returns: 없음. Raises: 없음. Side Effects: 양 부모 children 변경. */
      append(child) { child.remove(); this.children.push(child); child.parentNode = this; },
      /** 목적: 원위치 표시 추가. Args: child,before. Returns: 없음. Raises: Error 대상없음. Side Effects: children 변경. */
      insertBefore(child, before) {
        const index = this.children.indexOf(before); if (index < 0) throw new Error('missing child');
        child.remove(); this.children.splice(index, 0, child); child.parentNode = this;
      },
      /** 목적: 원위치로 원본 교체. Args: replacement. Returns: 없음. Raises: 없음. Side Effects: 두 노드 위치 변경. */
      replaceWith(replacement) {
        const parent = this.parentNode; if (!parent) return;
        replacement.remove(); const index = parent.children.indexOf(this); parent.children[index] = replacement;
        replacement.parentNode = parent; this.parentNode = null;
      },
      /** 목적: 부모에서 요소 제거. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 연결 관계 변경. */
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; },
      /** 목적: 초점 기록. Args: options. Returns: 없음. Raises: 없음. Side Effects: activeElement 변경. */
      focus(options) { root.activeElement = this; this.focusOptions = options; },
      /** 목적: 고정 크기 제공. Args: 없음. Returns: 높이. Raises: 없음. Side Effects: 없음. */
      getBoundingClientRect() { return { height: 440 }; },
      /** 목적: 모달 열기 기록. Args: 없음. Returns: 없음. Raises: Error 실패주입. Side Effects: open 변경. */
      showModal() { if (this.failModal) throw new Error('modal failed'); this.open = true; },
      /** 목적: 모달 닫기 기록. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: open 변경. */
      close() { this.open = false; },
      /** 목적: 이벤트 등록. Args: type,listener. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
      addEventListener(type, listener) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(listener); },
      /** 목적: 이벤트 해제. Args: type,listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
      removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
      /** 목적: 이벤트 전달. Args: type,event. Returns: 전달 이벤트. Raises: 리스너오류. Side Effects: 리스너 호출. */
      emit(type, event = {}) {
        const delivered = { target: this, prevented: false,
          /** 목적: 기본 동작 취소 기록. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: prevented 변경. */
          preventDefault() { this.prevented = true; }, ...event };
        for (const listener of listeners.get(type) || []) listener(delivered); return delivered;
      }
    };
  }
  root = element('document'); root.body = element('body'); root.activeElement = null;
  /** 목적: 문서 요소 생성. Args: tag. Returns: 요소. Raises: 없음. Side Effects: 메모리 생성. */
  root.createElement = function createElement(tag) { return element(tag); };
  /** 목적: 문서 ID 조회. Args: id. Returns: 요소/null. Raises: 없음. Side Effects: 없음. */
  root.getElementById = function getElementById(id) { return root.body.querySelectorAll(`#${id}`)[0] || null; };
  /** 목적: 문서 소속 판정. Args: target. Returns: bool. Raises: 없음. Side Effects: 없음. */
  root.contains = function contains(target) { return root.body.contains(target); };
  const dashboard = element('section', 'dashboardView'), dialog = element('dialog', 'panelFocusDialog');
  const content = element('div', 'panelFocusContent'), title = element('h2', 'panelFocusTitle'), closeButton = element('button', 'panelFocusClose');
  const before = element(), after = element(), panel = element('section', '', { focusPanel: 'month"[]', focusTitle: '전사 월별 손익' });
  const trigger = element('button', '', { focusOpen: 'month"[]' }), input = element('input'); input.value = '사용자가 입력한 값';
  const second = element('section', '', { focusPanel: 'organizations', focusTitle: '조직별 비교' });
  const secondTrigger = element('button', '', { focusOpen: 'organizations' });
  panel.append(trigger); panel.append(input); second.append(secondTrigger);
  root.body.append(dashboard); root.body.append(dialog);
  dashboard.append(before); dashboard.append(panel); dashboard.append(second); dashboard.append(after);
  dialog.append(title); dialog.append(closeButton); dialog.append(content);
  return { root, element, dashboard, dialog, content, title, closeButton, before, after, panel, trigger, input, second, secondTrigger,
    /** 목적: 실제 문서 클릭 전달. Args: target. Returns: 전달 이벤트. Raises: 리스너 오류. Side Effects: 등록 동작 수행. */
    click(target) { return root.emit('click', { target }); } };
}

test('확대는 패널을 복제하지 않고 이동하며 닫으면 순서·입력·포커스를 복원한다', () => {
  const env = fixture(), controller = installPanelFocus(env), originalChildren = [...env.dashboard.children];
  env.click(env.trigger);
  assert.equal(env.dialog.open, true); assert.equal(env.content.children[0], env.panel);
  assert.equal(env.title.textContent, '전사 월별 손익'); assert.equal(env.root.activeElement, env.closeButton);
  assert.equal(env.root.body.classList.contains('has-panel-focus'), true);
  assert.equal(env.panel.classList.contains('is-focus-panel'), true);
  assert.equal(env.dashboard.children[1].style.height, '440px');
  env.input.value = '확대 중 수정'; controller.close();
  assert.deepEqual(env.dashboard.children, originalChildren); assert.equal(env.input.value, '확대 중 수정');
  assert.equal(env.content.children.length, 0); assert.equal(env.dialog.open, false);
  assert.equal(env.root.activeElement, env.trigger); assert.deepEqual(env.trigger.focusOptions, { preventScroll: true });
  assert.equal(env.panel.classList.contains('is-focus-panel'), false); assert.equal(env.root.body.classList.contains('has-panel-focus'), false);
});

test('disabled·aria-disabled·중복 ID·패널 밖 버튼은 집중 보기를 열지 않는다', () => {
  const env = fixture(); installPanelFocus(env);
  env.trigger.disabled = true; env.click(env.trigger); assert.equal(env.dialog.open, false);
  env.trigger.disabled = false; env.trigger.setAttribute('aria-disabled', 'true'); env.click(env.trigger); assert.equal(env.dialog.open, false);
  env.trigger.setAttribute('aria-disabled', 'false');
  const duplicate = env.element('section', '', { focusPanel: env.trigger.dataset.focusOpen }); env.dashboard.append(duplicate);
  env.click(env.trigger); assert.equal(env.dialog.open, false); duplicate.remove();
  const outside = env.element('button', '', { focusOpen: env.trigger.dataset.focusOpen }); env.root.body.append(outside);
  env.click(outside); assert.equal(env.dialog.open, false);
  env.dashboard.append(outside); env.click(outside); assert.equal(env.dialog.open, false);
});

test('Esc·닫기 버튼·배경은 복구하고 패널 내부 클릭은 그대로 둔다', () => {
  const env = fixture(); installPanelFocus(env);
  env.click(env.trigger); env.click(env.input); assert.equal(env.dialog.open, true);
  const cancel = env.dialog.emit('cancel'); assert.equal(cancel.prevented, true); assert.equal(env.dialog.open, false);
  env.click(env.trigger); env.click(env.closeButton); assert.equal(env.dialog.open, false);
  env.click(env.trigger); env.click(env.dialog); assert.equal(env.dialog.open, false); assert.equal(env.panel.parentNode, env.dashboard);
});

test('반복 열기와 다른 패널 전환은 하나의 모달만 유지하고 늦은 close 이벤트를 무시한다', () => {
  const env = fixture(); installPanelFocus(env);
  env.click(env.trigger); env.click(env.trigger); assert.equal(env.content.children.length, 1);
  env.click(env.secondTrigger); assert.equal(env.content.children[0], env.second); assert.equal(env.panel.parentNode, env.dashboard);
  env.dialog.emit('close'); assert.equal(env.dialog.open, true); assert.equal(env.second.parentNode, env.content);
  env.dialog.close(); env.dialog.emit('close'); assert.equal(env.second.parentNode, env.dashboard);
});

test('렌더 전 close(false)는 패널을 복구하되 포커스를 강제로 이동하지 않는다', () => {
  const env = fixture(), controller = installPanelFocus(env);
  env.click(env.trigger); controller.close(false);
  assert.equal(env.panel.parentNode, env.dashboard); assert.equal(env.root.activeElement, env.closeButton);
  controller.close(false); assert.equal(env.dashboard.children.length, 4);
});

/** 목적: 오른쪽 소명 원문도 같은 읽기 패널로 확대·복귀한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 DOM 이동만 수행. */
test('오른쪽 대화의 소명 읽기 패널은 원문과 위치를 보존해 확대한다', () => {
  const env = fixture(), chat = env.element('div', 'workGrid');
  env.root.body.append(chat); chat.append(env.panel);
  const controller = installPanelFocus(env);
  env.click(env.trigger);
  assert.equal(env.dialog.open, true); assert.equal(env.content.children[0], env.panel);
  controller.close();
  assert.equal(env.panel.parentNode, chat); assert.equal(env.root.activeElement, env.trigger);
});

test('원래 화면이 제거되면 옛 패널을 새 화면에 삽입하지 않는다', () => {
  const env = fixture(), controller = installPanelFocus(env);
  env.click(env.trigger); env.dashboard.remove();
  const replacement = env.element('section', 'dashboardView'); env.root.body.append(replacement);
  controller.close();
  assert.equal(env.panel.isConnected, false); assert.equal(replacement.children.length, 0);
  assert.equal(env.content.children.length, 0); assert.equal(env.root.activeElement, replacement);
});

test('모달 열기 실패는 원본 패널과 본문 상태를 즉시 복구한다', () => {
  const env = fixture(); installPanelFocus(env); env.dialog.failModal = true;
  env.click(env.trigger);
  assert.equal(env.panel.parentNode, env.dashboard); assert.equal(env.dashboard.children.length, 4);
  assert.equal(env.root.body.classList.contains('has-panel-focus'), false); assert.equal(env.dialog.open, false);
});

test('dispose는 열린 패널과 이벤트를 정리하며 반복 호출과 미지원 환경에 안전하다', () => {
  const env = fixture(), controller = installPanelFocus(env);
  env.click(env.trigger); controller.dispose(); controller.dispose();
  assert.equal(env.panel.parentNode, env.dashboard); assert.equal(env.root.listeners.get('click').size, 0);
  assert.equal(env.dialog.listeners.get('cancel').size, 0); assert.equal(env.dialog.listeners.get('close').size, 0);
  env.click(env.trigger); assert.equal(env.dialog.open, false);
  const unavailable = installPanelFocus({ root: {} }); unavailable.close(); unavailable.dispose();
});
