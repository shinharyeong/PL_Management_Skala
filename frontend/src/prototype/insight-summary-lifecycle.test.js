import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, nextTick, ref } from 'vue'
import { useInsightSummary } from '../insight-demo/source/use-insight.js'

/** Vue watcher와 응답 마이크로태스크를 파일·타이머 없이 처리한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음. Side Effects: 메모리 작업 대기.
 */
async function flush() { await nextTick(); await Promise.resolve(); await nextTick() }

/** Agent 등 비관련 화면 진입·새로고침은 API를 호출하지 않고 인사이트 진입 시만 읽는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 watcher만 생성·정리.
 */
test('insight summary loads only in its active scope and preserves successful badge caching', async function lazySummary() {
  const scope = effectScope(), active = ref(null)
  let calls = 0, summary
  /** 활성 사용자 식별자를 읽는다. Args: 없음. Returns: 사용자 또는 null. Raises: 없음. Side Effects: 없음. */
  function getScope() { return active.value }
  /** 실제 API 대신 호출 횟수만 기록한다. Args: 없음. Returns: 합성 요약 Promise. Raises: 없음. Side Effects: 호출수 증가. */
  async function loadSummary() { calls++; return { signalCount: 3 } }
  scope.run(() => { summary = useInsightSummary(getScope, loadSummary) })
  await flush(); assert.equal(calls, 0); assert.equal(summary.value, null)
  active.value = 'planner-1'; await flush()
  assert.equal(calls, 1); assert.equal(summary.value.signalCount, 3)
  active.value = null; await flush(); active.value = 'planner-1'; await flush()
  assert.equal(calls, 1)
  active.value = 'planner-2'; await flush()
  assert.equal(calls, 2)
  scope.stop()
})

/** 이탈 후 늦은 응답은 표시하지 않고 실패한 조회는 재진입 때 다시 시도한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 watcher만 생성·정리.
 */
test('late insight responses cannot populate another page and failed summaries can retry', async function lateSummary() {
  const scope = effectScope(), active = ref('planner-1')
  let resolve, calls = 0, summary
  /** 현재 활성 범위를 읽는다. Args: 없음. Returns: 사용자 또는 null. Raises: 없음. Side Effects: 없음. */
  function getScope() { return active.value }
  /** 지연·실패·성공 응답을 순서대로 제공한다. Args: 없음. Returns: 요약 Promise. Raises: 합성 실패. Side Effects: 호출수 갱신. */
  function loadSummary() { calls++; return calls === 1 ? new Promise(done => { resolve = done }) : calls === 2 ? Promise.reject(new Error('합성 오류')) : Promise.resolve({ signalCount: 5 }) }
  scope.run(() => { summary = useInsightSummary(getScope, loadSummary) })
  active.value = null; await flush(); resolve({ signalCount: 99 }); await flush()
  assert.equal(summary.value, null)
  active.value = 'planner-1'; await flush(); assert.equal(calls, 2); assert.equal(summary.value, null)
  active.value = null; await flush(); active.value = 'planner-1'; await flush()
  assert.equal(calls, 3); assert.equal(summary.value.signalCount, 5)
  scope.stop()
})
