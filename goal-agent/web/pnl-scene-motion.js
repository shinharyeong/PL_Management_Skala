const SCENE_SELECTOR = '[data-pnl-scene="spatial"]';
const MOTION_PROPERTIES = ['--scene-x', '--scene-y', '--scene-glow-x', '--scene-glow-y'];

/**
 * 모션 API가 없는 환경에서 호출 가능한 빈 정리 함수를 제공한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음.
 */
function emptyDispose() {}

/**
 * 공간 손익 화면의 장식 모션을 입력·조회 동작과 독립적으로 연결한다.
 * Args: root(문서), window(미디어 조건·프레임 API를 제공하는 창). 생략 시 현재 환경을 사용한다.
 * Returns: 이벤트·예약 프레임·장면 CSS 변수를 해제하는 dispose 함수.
 * Raises: 없음. 필요한 DOM·프레임 API가 없으면 빈 정리 함수를 반환한다.
 * Side Effects: 문서 이벤트·미디어 리스너, body 모션 속성, 제어 버튼과 장면 CSS 변수만 갱신한다.
 * 원격 호출·저장소·숫자·초안·업무 상태에는 접근하지 않으며 import 자체에는 부작용이 없다.
 */
export function installPnlSceneMotion({ root = globalThis.document, window = globalThis.window } = {}) {
  if (!root?.body || typeof root.addEventListener !== 'function' || typeof root.querySelectorAll !== 'function'
    || typeof window?.matchMedia !== 'function' || typeof window.requestAnimationFrame !== 'function'
    || typeof window.cancelAnimationFrame !== 'function') return emptyDispose;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  let disposed = false, manuallyPaused = false, frame = null, scene = null, point = null;

  /**
   * 현재 환경과 사용자 선택에서 장식 모션을 실행할 수 있는지 확인한다.
   * Args: 없음. Returns: 실행 가능 여부. Raises: 없음. Side Effects: 없음.
   */
  function canRun() {
    return !disposed && !manuallyPaused && !reducedMotion.matches && finePointer.matches && !root.hidden;
  }

  /**
   * 예약한 한 프레임과 이전 장면의 포인터 효과를 함께 해제한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 프레임 취소·장면 CSS 변수 제거·내부 포인터 참조 초기화.
   */
  function resetScene() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null; point = null;
    if (scene) for (const property of MOTION_PROPERTIES) scene.style.removeProperty(property);
    scene = null;
  }

  /**
   * 접근성 상태와 정지 선택을 body와 모든 모션 제어 버튼에 반영한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 모션 속성·버튼 문구·disabled·aria-pressed 갱신. 업무 UI는 재생성하지 않는다.
   */
  function syncControls() {
    const running = canRun();
    root.body.dataset.sceneMotion = running ? 'running' : 'paused';
    for (const button of root.querySelectorAll('[data-scene-motion-toggle]')) {
      if (button.tagName !== 'BUTTON') continue;
      button.disabled = disposed || reducedMotion.matches || !finePointer.matches;
      button.setAttribute('aria-pressed', String(!running));
      button.textContent = reducedMotion.matches ? '모션 줄임' : !finePointer.matches ? '모션 꺼짐' : running ? '모션 끄기' : '모션 켜기';
    }
  }

  /**
   * 포인터 대상이 현재 문서의 연결된 공간 장면에 속하는지 확인한다.
   * Args: target(이벤트 대상). Returns: 장면 요소 또는 null.
   * Raises: 없음. Side Effects: DOM 관계만 읽는다.
   */
  function findScene(target) {
    const candidate = target?.closest?.(SCENE_SELECTOR);
    return candidate?.isConnected && (!root.contains || root.contains(candidate)) ? candidate : null;
  }

  /**
   * 최신 포인터 한 건을 제한된 회전·빛 위치로 변환해 한 프레임에 반영한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 연결된 현재 장면의 CSS 변수만 변경한다. 프레임당 한 번만 레이아웃 범위를 읽는다.
   */
  function paintFrame() {
    frame = null;
    if (!canRun() || !scene?.isConnected || !point) { resetScene(); return; }
    const bounds = scene.getBoundingClientRect();
    if (![bounds.left, bounds.top, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) {
      resetScene(); return;
    }
    const x = Math.max(0, Math.min(1, (point.x - bounds.left) / bounds.width));
    const y = Math.max(0, Math.min(1, (point.y - bounds.top) / bounds.height));
    scene.style.setProperty('--scene-x', `${((.5 - y) * 8).toFixed(2)}deg`);
    scene.style.setProperty('--scene-y', `${((x - .5) * 8).toFixed(2)}deg`);
    scene.style.setProperty('--scene-glow-x', `${(20 + x * 60).toFixed(2)}%`);
    scene.style.setProperty('--scene-glow-y', `${(20 + y * 60).toFixed(2)}%`);
    point = null;
  }

  /**
   * 마우스의 최신 위치만 저장하고 아직 없을 때에만 프레임을 예약한다.
   * Args: event(pointermove 이벤트). Returns: 없음. Raises: 없음.
   * Side Effects: 내부 포인터·단일 프레임 예약. 터치·펜 입력과 클릭 기본 동작은 변경하지 않는다.
   */
  function onPointerMove(event) {
    if (!canRun() || (event.pointerType && event.pointerType !== 'mouse')
      || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    const target = findScene(event.target);
    if (target !== scene) resetScene();
    if (!target) return;
    scene = target; point = { x: event.clientX, y: event.clientY };
    if (frame === null) frame = window.requestAnimationFrame(paintFrame);
  }

  /**
   * 장면 내부 요소 사이 이동은 유지하고 장면 밖으로 나가면 장식을 원위치로 돌린다.
   * Args: event(pointerout 이벤트). Returns: 없음. Raises: 없음.
   * Side Effects: 장면을 나간 경우 프레임 취소와 CSS 변수 제거.
   */
  function onPointerOut(event) {
    if (scene && findScene(event.relatedTarget) !== scene) resetScene();
  }

  /**
   * 모션 버튼의 명시적 선택만 메모리에 반영한다.
   * Args: event(click 이벤트). Returns: 없음. Raises: 없음.
   * Side Effects: 정지 선택·장면 CSS·접근성 상태 갱신. 전파·기본 클릭 동작은 차단하지 않는다.
   */
  function onToggle(event) {
    const button = event.target?.closest?.('[data-scene-motion-toggle]');
    if (!button || button.disabled || disposed || reducedMotion.matches || !finePointer.matches) return;
    manuallyPaused = !manuallyPaused;
    resetScene(); syncControls();
  }

  /**
   * 모션 선호·포인터 종류·탭 노출 변경 시 장식을 멈추고 허용 상태를 다시 표시한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 프레임·CSS 초기화와 제어 표시 갱신. 사용자의 수동 정지 선택은 보존한다.
   */
  function onEnvironmentChange() { resetScene(); syncControls(); }

  /**
   * 미디어 변화 구독을 설치하거나 해제한다.
   * Args: media(MediaQueryList), subscribe(설치 여부). Returns: 없음. Raises: 없음.
   * Side Effects: 최신 API 또는 이전 Safari API의 변화 리스너만 등록·해제한다.
   */
  function changeMediaSubscription(media, subscribe) {
    if (typeof media.addEventListener === 'function') {
      if (subscribe) media.addEventListener('change', onEnvironmentChange);
      else media.removeEventListener('change', onEnvironmentChange);
    } else if (typeof media.addListener === 'function') {
      if (subscribe) media.addListener(onEnvironmentChange);
      else media.removeListener(onEnvironmentChange);
    }
  }

  root.addEventListener('pointermove', onPointerMove, { passive: true });
  root.addEventListener('pointerout', onPointerOut, { passive: true });
  root.addEventListener('click', onToggle);
  root.addEventListener('visibilitychange', onEnvironmentChange);
  changeMediaSubscription(reducedMotion, true);
  changeMediaSubscription(finePointer, true);
  syncControls();

  /**
   * 설치한 이벤트와 예약 모션을 반복 호출에도 안전하게 해제한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 리스너·프레임·CSS 제거와 정지 표시. 데이터·입력·대화 내용은 변경하지 않는다.
   */
  return function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeEventListener('pointermove', onPointerMove);
    root.removeEventListener('pointerout', onPointerOut);
    root.removeEventListener('click', onToggle);
    root.removeEventListener('visibilitychange', onEnvironmentChange);
    changeMediaSubscription(reducedMotion, false);
    changeMediaSubscription(finePointer, false);
    resetScene(); syncControls();
  };
}
