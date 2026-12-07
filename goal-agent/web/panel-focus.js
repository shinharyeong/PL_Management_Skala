/**
 * 지원하지 않는 DOM 환경에서 사용할 빈 집중 보기 제어기를 만든다.
 * Args: 없음. Returns: 호출 가능한 close/dispose 객체.
 * Raises: 없음. Side Effects: 없음.
 */
function emptyController() {
  return {
    /** 목적: 빈 닫기. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
    close() {},
    /** 목적: 빈 정리. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
    dispose() {}
  };
}

/**
 * 대시보드 또는 오른쪽 대화의 읽기 패널 하나를 원본 DOM 그대로 집중 보기에 연결한다.
 * Args: root(현재 문서; 생략하면 globalThis.document).
 * Returns: close(focus=true)와 dispose() 제어기. 렌더 전 close(false)로 기존 패널을 복구한다.
 * Raises: 없음. 필요한 DOM·dialog API가 없으면 빈 제어기를 반환한다.
 * Side Effects: 클릭/cancel/close 리스너, 원본 패널의 임시 이동, body·패널 클래스와 포커스만 변경한다.
 * 조회·복제·숫자 계산·입력 재생성·저장·업무 상태 변경을 하지 않으며 import 시 부작용은 없다.
 * @param {{root?: Document}} [options]
 * @returns {{close: (focus?: boolean) => void, dispose: () => void}}
 */
export function installPanelFocus({ root = globalThis.document } = {}) {
  const dialog = root?.getElementById?.('panelFocusDialog');
  const content = root?.getElementById?.('panelFocusContent');
  const title = root?.getElementById?.('panelFocusTitle');
  const closeButton = root?.getElementById?.('panelFocusClose');
  if (!root?.body || !content || !title || !closeButton || typeof root.createElement !== 'function'
    || typeof root.addEventListener !== 'function' || typeof root.removeEventListener !== 'function'
    || typeof dialog?.showModal !== 'function' || typeof dialog.close !== 'function') return emptyController();
  let active = null, disposed = false;

  /**
   * 요소가 여전히 현재 문서에 연결돼 있는지 확인한다.
   * Args: node(검사 요소). Returns: 현재 문서 소속 여부.
   * Raises: 없음. Side Effects: DOM 연결만 읽는다.
   */
  function connected(node) { return Boolean(node?.isConnected && (!root.contains || root.contains(node))); }

  /**
   * 열린 패널을 원래 위치로 돌리고 필요하면 시작 버튼에 초점을 복원한다.
   * Args: focus(시작 버튼 또는 대시보드로 포커스를 복원할지; 렌더 전에는 false).
   * Returns: 없음. Raises: 없음.
   * Side Effects: 원본 DOM 복구·임시 요소 제거·dialog 닫기·클래스 및 선택적 포커스 복원.
   * 원래 화면이 사라졌으면 패널을 폐기하며, 이미 교체된 대시보드에 옛 내용을 삽입하지 않는다.
   */
  function close(focus = true) {
    const previous = active;
    if (!previous) return;
    active = null;
    previous.panel.classList.remove('is-focus-panel');
    if (connected(previous.placeholder)) previous.placeholder.replaceWith(previous.panel);
    else previous.panel.remove();
    previous.placeholder.remove();
    root.body.classList.remove('has-panel-focus');
    if (dialog.open) dialog.close();
    if (focus) {
      const target = connected(previous.trigger) ? previous.trigger : root.getElementById('dashboardView');
      target?.focus?.({ preventScroll: true });
    }
  }

  /**
   * 유효한 확대 버튼의 동일 ID 패널을 하나만 찾아 집중 보기에 연다.
   * Args: trigger(클릭한 확대 버튼). Returns: 열기 성공 여부.
   * Raises: 없음. dialog 열기 실패는 DOM을 복구하고 false를 반환한다.
   * Side Effects: 패널 이동·위치 보존 요소 생성·제목·접근성·포커스 갱신. 버튼 ID를 CSS에 삽입하지 않는다.
   */
  function open(trigger) {
    if (disposed || trigger.disabled || trigger.getAttribute?.('aria-disabled') === 'true' || !connected(trigger)) return false;
    const identifier = trigger.dataset.focusOpen;
    if (typeof identifier !== 'string' || !identifier) return false;
    if (active?.panel.dataset.focusPanel === identifier) return true;
    const dashboard = [root.getElementById('dashboardView'), root.getElementById('workGrid')].find(surface => surface?.contains(trigger));
    if (!dashboard) return false;
    close(false);
    const matches = [...dashboard.querySelectorAll('[data-focus-panel]')].filter(panel => panel.dataset.focusPanel === identifier);
    if (matches.length !== 1 || !connected(matches[0]) || matches[0].hidden) return false;
    const panel = matches[0], parent = panel.parentNode;
    if (!parent || !panel.contains(trigger)) return false;
    const placeholder = root.createElement('span');
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.className = 'panel-focus-placeholder';
    const height = panel.getBoundingClientRect?.().height;
    placeholder.style.display = 'block';
    placeholder.style.visibility = 'hidden';
    if (Number.isFinite(height) && height > 0) placeholder.style.height = `${height}px`;
    try {
      parent.insertBefore(placeholder, panel);
      active = { panel, placeholder, trigger };
      content.append(panel);
      panel.classList.add('is-focus-panel');
      title.textContent = panel.dataset.focusTitle || '선택 영역';
      root.body.classList.add('has-panel-focus');
      dialog.showModal();
      closeButton.focus({ preventScroll: true });
      return true;
    } catch {
      close(false);
      return false;
    }
  }

  /**
   * 확대·닫기 버튼과 모달 배경 클릭만 집중 보기 동작으로 처리한다.
   * Args: event(click 이벤트). Returns: 없음. Raises: 없음.
   * Side Effects: 명시한 보기 DOM만 열고 닫으며 패널 내부의 업무 버튼은 기존 이벤트에 맡긴다.
   */
  function onClick(event) {
    if (disposed) return;
    if (event.target === dialog || event.target?.closest?.('#panelFocusClose') === closeButton) {
      if (active) { event.preventDefault(); close(); }
      return;
    }
    const trigger = event.target?.closest?.('[data-focus-open]');
    if (trigger && open(trigger)) event.preventDefault();
  }

  /**
   * Escape의 기본 닫기를 동일한 복구 경로로 처리한다.
   * Args: event(dialog cancel 이벤트). Returns: 없음. Raises: 없음.
   * Side Effects: 원래 패널 위치와 시작 버튼의 포커스 복원.
   */
  function onCancel(event) { if (active) { event.preventDefault(); close(); } }

  /**
   * 외부에서 dialog를 닫은 경우에도 원래 패널을 복구한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 아직 남은 집중 보기 문맥만 정리한다.
   */
  function onClose() { if (!dialog.open) close(); }

  /**
   * 열린 패널을 복구하고 설치한 리스너를 한 번만 제거한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: DOM 복구와 이벤트 해제. 직접 입력·서버 상태에는 접근하지 않는다.
   */
  function dispose() {
    if (disposed) return;
    disposed = true; close(false);
    root.removeEventListener('click', onClick);
    dialog.removeEventListener('cancel', onCancel);
    dialog.removeEventListener('close', onClose);
  }

  root.addEventListener('click', onClick);
  dialog.addEventListener('cancel', onCancel);
  dialog.addEventListener('close', onClose);
  return { close, dispose };
}
