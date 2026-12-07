import test from 'node:test';
import assert from 'node:assert/strict';
import { installPnlSceneMotion } from './pnl-scene-motion.js';

/**
 * 모션의 프레임·미디어·문서 상태만 메모리에서 제공한다.
 * Args: reduced(모션 감소), fine(정밀 포인터), legacy(구형 미디어 구독 API).
 * Returns: 모의 문서·창·장면 생성·이벤트 전달·프레임 실행 인터페이스.
 * Raises: 없음. Side Effects: 반환 객체 내부 메모리만 생성한다. 브라우저·네트워크·파일 접근 없음.
 */
function fixture({ reduced = false, fine = true, legacy = false } = {}) {
  const listeners = new Map(), frames = new Map(), scenes = new Set();
  let nextFrame = 0;

  /** 목적: 변화 리스너를 가진 미디어 대역 생성. Args: matches. Returns: 미디어 객체. Raises: 없음. Side Effects: 메모리만 생성. */
  function media(matches) {
    const subscribers = new Set();
    const result = {
      matches, subscribers,
      /** 목적: 구독 추가. Args: type, listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
      addEventListener(type, listener) { if (type === 'change') subscribers.add(listener); },
      /** 목적: 구독 해제. Args: type, listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
      removeEventListener(type, listener) { if (type === 'change') subscribers.delete(listener); },
      /** 목적: 조건 변경 전달. Args: value. Returns: 없음. Raises: 없음. Side Effects: 메모리·리스너 호출. */
      change(value) { this.matches = value; for (const listener of subscribers) listener({ matches: value }); }
    };
    if (legacy) {
      /** 목적: 구형 구독 추가. Args: listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
      result.addListener = function addListener(listener) { subscribers.add(listener); };
      /** 목적: 구형 구독 제거. Args: listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
      result.removeListener = function removeListener(listener) { subscribers.delete(listener); };
      delete result.addEventListener; delete result.removeEventListener;
    }
    return result;
  }

  const reducedMedia = media(reduced), fineMedia = media(fine);
  const toggle = {
    tagName: 'BUTTON', disabled: true, textContent: '', attributes: {},
    /** 목적: 버튼 속성 저장. Args: key, value. Returns: 없음. Raises: 없음. Side Effects: 메모리 변경. */
    setAttribute(key, value) { this.attributes[key] = value; },
    /** 목적: 모션 버튼 찾기. Args: selector. Returns: 버튼 또는 null. Raises: 없음. Side Effects: 없음. */
    closest(selector) { return selector === '[data-scene-motion-toggle]' ? this : null; }
  };
  const root = {
    body: { dataset: { sceneMotion: 'paused' } }, hidden: false,
    /** 목적: 버튼 조회. Args: selector. Returns: 버튼 배열. Raises: 없음. Side Effects: 없음. */
    querySelectorAll(selector) { return selector === '[data-scene-motion-toggle]' ? [toggle] : []; },
    /** 목적: 문서 소속 검사. Args: node. Returns: 소속 여부. Raises: 없음. Side Effects: 없음. */
    contains(node) { return scenes.has(node); },
    /** 목적: 문서 이벤트 등록. Args: type, listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
    addEventListener(type, listener) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(listener); },
    /** 목적: 문서 이벤트 제거. Args: type, listener. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); }
  };
  const window = {
    /** 목적: 모션 미디어 조회. Args: query. Returns: 미디어 객체. Raises: 없음. Side Effects: 없음. */
    matchMedia(query) { return query === '(prefers-reduced-motion: reduce)' ? reducedMedia : fineMedia; },
    /** 목적: 프레임 예약. Args: callback. Returns: 0부터 시작하는 프레임 ID. Raises: 없음. Side Effects: Map 변경. */
    requestAnimationFrame(callback) { const id = nextFrame++; frames.set(id, callback); return id; },
    /** 목적: 예약 취소. Args: id. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
    cancelAnimationFrame(id) { frames.delete(id); }
  };

  /**
   * 문서에 새 공간 장면과 장식 스타일 대역을 추가한다.
   * Args: bounds(장면 좌표·크기). Returns: 연결 상태와 레이아웃 읽기 횟수를 가진 장면.
   * Raises: 없음. Side Effects: 장면 집합에 메모리 요소 추가.
   */
  function createScene(bounds = { left: 100, top: 200, width: 400, height: 200 }) {
    const values = new Map();
    const node = {
      isConnected: true, reads: 0, values, bounds,
      style: {
        /** 목적: CSS 변수 저장. Args: key, value. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
        setProperty(key, value) { values.set(key, value); },
        /** 목적: CSS 변수 삭제. Args: key. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
        removeProperty(key) { values.delete(key); }
      },
      /** 목적: 공간 장면 찾기. Args: selector. Returns: 현재 장면 또는 null. Raises: 없음. Side Effects: 없음. */
      closest(selector) { return selector === '[data-pnl-scene="spatial"]' ? this : null; },
      /** 목적: 프레임 내 레이아웃 읽기 추적. Args: 없음. Returns: bounds. Raises: 없음. Side Effects: reads 증가. */
      getBoundingClientRect() { this.reads++; return this.bounds; }
    };
    scenes.add(node); return node;
  }

  return { root, window, toggle, frames, listeners, reducedMedia, fineMedia, createScene,
    /** 목적: 문서 이벤트 전달. Args: type, event. Returns: 없음. Raises: 리스너 오류. Side Effects: 등록 리스너 호출. */
    emit(type, event = {}) { for (const listener of listeners.get(type) || []) listener(event); },
    /** 목적: 현재 예약된 프레임만 실행. Args: 없음. Returns: 없음. Raises: 프레임 오류. Side Effects: Map 제거·콜백 호출. */
    flush() { const scheduled = [...frames.values()]; frames.clear(); for (const callback of scheduled) callback(); }
  };
}

test('고빈도 포인터는 최신 좌표 하나와 프레임 하나만 사용하고 회전 범위를 제한한다', () => {
  const env = fixture(), scene = env.createScene();
  const dispose = installPnlSceneMotion(env);
  assert.equal(env.root.body.dataset.sceneMotion, 'running');
  assert.equal(env.toggle.disabled, false);
  assert.equal(env.toggle.attributes['aria-pressed'], 'false');
  for (let index = 0; index < 100; index++) env.emit('pointermove', { target: scene, pointerType: 'mouse', clientX: 300 + index, clientY: 300 });
  assert.equal(env.frames.size, 1);
  assert.equal(scene.reads, 0);
  env.flush();
  assert.equal(scene.reads, 1);
  assert.equal(scene.values.get('--scene-y'), '1.98deg');
  assert.equal(scene.values.get('--scene-x'), '0.00deg');
  assert.equal(env.frames.size, 0);
  env.emit('pointermove', { target: scene, pointerType: 'mouse', clientX: 10000, clientY: -10000 });
  env.flush();
  assert.equal(scene.values.get('--scene-y'), '4.00deg');
  assert.equal(scene.values.get('--scene-x'), '4.00deg');
  assert.equal(scene.values.get('--scene-glow-x'), '80.00%');
  assert.equal(scene.values.get('--scene-glow-y'), '20.00%');
  dispose();
});

test('같은 장면의 자식 이동은 유지하고 밖으로 나가면 예약과 CSS를 해제한다', () => {
  const env = fixture(), scene = env.createScene();
  const dispose = installPnlSceneMotion(env);
  env.emit('pointermove', { target: scene, clientX: 150, clientY: 250 });
  env.flush();
  const child = {
    /** 목적: 같은 장면 자식 대역. Args: selector. Returns: 장면. Raises: 없음. Side Effects: 없음. */
    closest(selector) { return scene.closest(selector); }
  };
  env.emit('pointerout', { target: scene, relatedTarget: child });
  assert.equal(scene.values.size, 4);
  env.emit('pointermove', { target: child, clientX: 200, clientY: 250 });
  assert.equal(env.frames.size, 1);
  env.emit('pointerout', { target: child, relatedTarget: null });
  assert.equal(env.frames.size, 0);
  assert.equal(scene.values.size, 0);
  dispose();
});

test('수동 정지는 미디어·탭 변화 후에도 유지하며 업무 클릭은 건드리지 않는다', () => {
  const env = fixture(), scene = env.createScene();
  const dispose = installPnlSceneMotion(env);
  env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
  env.emit('click', { target: env.toggle });
  assert.equal(env.root.body.dataset.sceneMotion, 'paused');
  assert.equal(env.toggle.textContent, '모션 켜기');
  assert.equal(env.toggle.attributes['aria-pressed'], 'true');
  assert.equal(env.frames.size, 0);
  env.root.hidden = true; env.emit('visibilitychange');
  env.root.hidden = false; env.emit('visibilitychange');
  env.fineMedia.change(false); env.fineMedia.change(true);
  assert.equal(env.root.body.dataset.sceneMotion, 'paused');
  env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
  assert.equal(env.frames.size, 0);
  env.emit('click', { target: scene });
  assert.equal(env.root.body.dataset.sceneMotion, 'paused');
  env.emit('click', { target: env.toggle });
  assert.equal(env.root.body.dataset.sceneMotion, 'running');
  assert.equal(env.toggle.textContent, '모션 끄기');
  dispose();
});

test('모션 감소·정밀 포인터 없음은 장식을 시작하지 않고 설정 변경 즉시 멈춘다', () => {
  for (const options of [{ reduced: true }, { fine: false }]) {
    const env = fixture(options), scene = env.createScene();
    const dispose = installPnlSceneMotion(env);
    assert.equal(env.root.body.dataset.sceneMotion, 'paused');
    assert.equal(env.toggle.disabled, true);
    env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
    env.emit('click', { target: env.toggle });
    assert.equal(env.frames.size, 0);
    assert.equal(scene.values.size, 0);
    env.reducedMedia.change(false); env.fineMedia.change(true);
    assert.equal(env.toggle.disabled, false);
    assert.equal(env.root.body.dataset.sceneMotion, 'running');
    env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
    env.flush();
    env.reducedMedia.change(true);
    assert.equal(env.toggle.textContent, '모션 줄임');
    assert.equal(scene.values.size, 0);
    assert.equal(env.root.body.dataset.sceneMotion, 'paused');
    dispose();
  }
});

test('숨겨진 탭·터치·분리된 장면·빈 배치에는 프레임이나 기울기를 남기지 않는다', () => {
  const env = fixture(), scene = env.createScene();
  const dispose = installPnlSceneMotion(env);
  env.emit('pointermove', { target: scene, pointerType: 'touch', clientX: 100, clientY: 200 });
  assert.equal(env.frames.size, 0);
  env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
  env.root.hidden = true; env.emit('visibilitychange');
  assert.equal(env.frames.size, 0);
  assert.equal(env.root.body.dataset.sceneMotion, 'paused');
  env.root.hidden = false; env.emit('visibilitychange');
  env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
  scene.isConnected = false;
  env.flush();
  assert.equal(scene.reads, 0);
  assert.equal(scene.values.size, 0);
  const empty = env.createScene({ left: 0, top: 0, width: 0, height: 0 });
  env.emit('pointermove', { target: empty, clientX: 100, clientY: 200 });
  env.flush();
  assert.equal(empty.values.size, 0);
  const replacement = env.createScene();
  env.emit('pointermove', { target: replacement, clientX: 100, clientY: 200 });
  env.flush();
  assert.equal(replacement.values.size, 4);
  dispose();
});

test('정리와 구형 미디어 구독은 예약·이벤트·스타일을 남기지 않고 중복 호출에 안전하다', () => {
  for (const legacy of [false, true]) {
    const env = fixture({ legacy }), scene = env.createScene();
    const dispose = installPnlSceneMotion(env);
    env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
    env.flush();
    env.emit('pointermove', { target: scene, clientX: 110, clientY: 220 });
    dispose(); dispose();
    assert.equal(env.frames.size, 0);
    assert.equal(scene.values.size, 0);
    assert.equal(env.toggle.disabled, true);
    assert.equal(env.root.body.dataset.sceneMotion, 'paused');
    assert.equal(env.reducedMedia.subscribers.size, 0);
    assert.equal(env.fineMedia.subscribers.size, 0);
    assert.ok([...env.listeners.values()].every(items => items.size === 0));
    env.emit('pointermove', { target: scene, clientX: 100, clientY: 200 });
    assert.equal(env.frames.size, 0);
  }
  assert.doesNotThrow(() => installPnlSceneMotion({ root: null, window: null })());
});
