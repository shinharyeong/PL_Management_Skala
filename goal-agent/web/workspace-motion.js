const CONTROL = 'button, a[href], summary';
const REPLACED_REGION = '#pnlWorkflowSlot, #workforceScenarioStudioContent, #workforceChat, #chatContent, #historyBody, #pnlResultContent';
const REPORT_LAYER = '.timeline-month-summary, .pnl-gap-focus, .pnl-selected-organization, .timeline-section, .pnl-linked-explanations, .pnl-home-table-scroll, .pnl-result-comparison, .pnl-answer-heading, .workforce-heading, .workforce-entry, .workforce-basis-step, .rc-toolbar, .wf-report';

/**
 * 클릭 이후 이미 렌더링된 요소에만 시각 효과를 연결한다.
 * Args: root(앱 문서), window(미디어 및 프레임 API).
 * Returns: 설치한 리스너와 효과를 해제하는 함수.
 * Raises: 없음. 필요한 브라우저 API가 없으면 빈 정리 함수를 반환한다.
 * Side Effects: 모션 리스너와 Web Animation만 관리한다. 원래 클릭·조회·초점·레이아웃은 변경하지 않는다.
 */
export function installWorkspaceMotion({ root = globalThis.document, window = globalThis.window } = {}) {
  if (!root?.body || !window?.matchMedia || !window.requestAnimationFrame || !window.cancelAnimationFrame) {
    /** 목적: 미지원 환경의 정리 대역. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
    return function disposeUnavailableMotion() {};
  }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const dashboard = root.getElementById('dashboardView');
  const chat = root.getElementById('workGrid');
  let frame = null;
  const animations = [];

  /**
   * 새 디자인에서 사용자가 허용한 움직임인지 확인한다.
   * Args: 없음. Returns: 효과 허용 여부.
   * Raises: 없음. Side Effects: 없음.
   */
  function canAnimate() { return root.body.dataset.workspaceDesign === 'new' && !reducedMotion.matches && !root.hidden; }

  /**
   * 지나간 클릭의 효과가 다음 클릭과 겹치지 않도록 정리한다.
   * Args: 없음. Returns: 없음.
   * Raises: 없음. Side Effects: 예약 프레임과 현재 효과만 취소한다.
   */
  function stopMotion() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    for (const animation of animations.splice(0)) animation.cancel();
  }

  /**
   * 움직여도 되는 실제 화면 요소인지 확인한다.
   * Args: target(버튼, 상세 또는 대화 패널). Returns: 사용 가능한 요소 또는 undefined.
   * Raises: 없음. Side Effects: 요소의 연결 상태와 레이아웃을 읽는다.
   */
  function visible(target) {
    return target?.isConnected && target.getClientRects().length && typeof target.animate === 'function' ? target : undefined;
  }

  /**
   * 클릭한 곳에서 새 상세가 들어오는 방향을 정한다.
   * Args: target(화면에 남은 요소), origin(클릭 직전 위치), expansion(새 영역 여부).
   * Returns: 없음.
   * Raises: 없음. Side Effects: 요소에 배치를 바꾸지 않는 scale·translate·opacity 효과를 적용한다.
   */
  function play(target, origin, expansion) {
    if (!expansion) {
      const restingScale = Number(window.getComputedStyle?.(target).scale) || 1;
      animations.push(target.animate(
        [{ scale: '.972' }, { scale: String(Math.max(restingScale + .023, 1.055)), offset: .48 }, { scale: String(restingScale) }],
        { duration: 300, easing: 'cubic-bezier(.2,.75,.28,1)' }
      ));
      return;
    }
    const bounds = target.getBoundingClientRect();
    const leftRoom = Math.min(22, Math.max(0, bounds.left - 6));
    const rightRoom = Math.min(22, Math.max(0, window.innerWidth - bounds.right - 6));
    const shiftX = Math.max(-leftRoom, Math.min(rightRoom, (origin.x - bounds.left - bounds.width / 2) * .07));
    const shiftY = Math.max(-18, Math.min(18, (origin.y - bounds.top - bounds.height / 2) * .07));
    animations.push(target.animate(
      [
        { opacity: .62, scale: '.968', translate: `${shiftX}px ${shiftY}px` },
        { opacity: 1, scale: '1.009', translate: '0 0', offset: .70 },
        { opacity: 1, scale: '1', translate: '0 0' }
      ],
      { duration: 258, easing: 'cubic-bezier(.16,.72,.24,1)' }
    ));
    const layers = Array.from(target.querySelectorAll?.(REPORT_LAYER) || []);
    const sheets = layers.filter(layer => !layers.some(other => other !== layer && other.contains(layer))).slice(0, 3);
    for (const [index, sheet] of sheets.entries()) {
      animations.push(sheet.animate(
        [{ opacity: .55, translate: '0 12px' }, { opacity: 1, translate: '0 0' }],
        { duration: 195, delay: 25 + index * 34, fill: 'backwards', easing: 'cubic-bezier(.2,.75,.25,1)' }
      ));
    }
  }

  /**
   * 버튼 누름은 원래 동작에 맡기고 다음 프레임에 표시할 노드나 상세를 찾아 강조한다.
   * Args: event(포인터, 터치 또는 키보드에서 발생한 클릭).
   * Returns: 없음.
   * Raises: 없음. Side Effects: 새 디자인의 렌더링 후 애니메이션을 예약한다.
   */
  function onClick(event) {
    if (!canAnimate()) return;
    const control = event.target?.closest?.(CONTROL);
    if (!control || control.matches(':disabled, [aria-disabled="true"]') || !control.closest('.workspace, dialog')) return;
    const start = control.getBoundingClientRect();
    const origin = { x: start.left + start.width / 2, y: start.top + start.height / 2 };
    const previousDialogs = new Set(root.querySelectorAll('dialog[open]'));
    const previousDashboard = dashboard?.firstElementChild;
    const previousSurface = root.body.dataset.workspaceSurface;
    const regionId = control.closest(REPLACED_REGION)?.id;
    stopMotion();
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (!canAnimate()) return;
      const dialog = Array.from(root.querySelectorAll('dialog[open]')).find(item => !previousDialogs.has(item));
      const surface = root.body.dataset.workspaceSurface;
      const dashboardChanged = dashboard?.firstElementChild !== previousDashboard;
      const detail = dashboard?.querySelector('[data-pnl-detail]') ||
        dashboard?.querySelector('.workforce-workspace, .pnl-relation-map') || dashboard?.firstElementChild;
      const next = visible(dialog) ||
        (surface !== previousSurface ? visible(surface === 'chat' ? chat : detail) : undefined) ||
        (dashboardChanged ? visible(detail) : undefined);
      const button = visible(control);
      const fallback = !button && regionId ? visible(root.getElementById(regionId)) : undefined;
      const target = next || button || fallback;
      if (target) play(target, origin, Boolean(next || fallback));
    });
  }

  root.addEventListener('click', onClick, true);
  reducedMotion.addEventListener?.('change', stopMotion);

  /**
   * 설치한 클릭·미디어 리스너를 제거한다.
   * Args: 없음. Returns: 없음.
   * Raises: 없음. Side Effects: 아직 남은 시각 효과도 취소한다.
   */
  return function disposeWorkspaceMotion() {
    root.removeEventListener('click', onClick, true);
    reducedMotion.removeEventListener?.('change', stopMotion);
    stopMotion();
  };
}

/**
 * 새로 열린 월별 표나 차트의 가로 화면에 선택월을 포함한다.
 * Args: dashboard(현재 대시보드 DOM).
 * Returns: 없음.
 * Raises: 없음. Side Effects: 월별 영역의 scrollLeft만 갱신하며 페이지 초점과 세로 위치는 변경하지 않는다.
 */
export function revealCurrentWorkspaceMonth(dashboard) {
  for (const panel of dashboard.querySelectorAll('.timeline-chart-scroll, .timeline-table-scroll')) {
    if (panel.scrollWidth <= panel.clientWidth || panel.clientWidth === 0) continue;
    const current = panel.querySelector('thead [aria-current="date"], .timeline-chart-months [aria-current="date"]');
    if (!current) continue;
    const bounds = panel.getBoundingClientRect(), month = current.getBoundingClientRect();
    if (month.left < bounds.left || month.right > bounds.right) {
      panel.scrollLeft += (month.left + month.right) / 2 - (bounds.left + bounds.right) / 2;
    }
  }
}
