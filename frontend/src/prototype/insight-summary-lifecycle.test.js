import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, nextTick, ref } from 'vue'
import { useInsightSummary, useMonthlyMarks } from '../insight-demo/source/use-insight.js'
import { source } from '../insight-demo/source/insight-source.js'

/** Vue watcher와 응답 마이크로태스크를 파일·타이머 없이 처리한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음. Side Effects: 메모리 작업 대기.
 */
async function flush() { await nextTick(); await Promise.resolve(); await nextTick() }

/** 같은 조직에서 마감 월만 바꿀 때 이전 월 표시가 남지 않는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 API 대역과 watcher만 만들고 복구한다.
 */
test('monthly marks reload for a different request of the same organization', async function monthlyScope() {
  const previous = source.monthlyMarks, calls = [], org = ref({ id: '2', requestId: '10' }), scope = effectScope()
  let result
  /** 조회 요청별 합성 표시를 제공한다. Args: value 조직 범위. Returns: 합성 표시 Promise. Raises: 없음. Side Effects: 호출 범위 기록. */
  async function load(value) { calls.push(value.requestId); return [{ reviewItemId: value.requestId, questionDraft: value.requestId }] }
  /** 현재 조직·요청 범위를 읽는다. Args: 없음. Returns: 조직 범위. Raises: 없음. Side Effects: 없음. */
  function getOrg() { return org.value }
  try {
    source.monthlyMarks = load
    scope.run(() => { result = useMonthlyMarks(getOrg) })
    await flush()
    assert.ok(result.markOf({ id: '10' }))
    org.value = { id: '2', requestId: '11' }; await flush()
    assert.deepEqual(calls, ['10', '11'])
    assert.equal(result.markOf({ id: '10' }), null)
    assert.ok(result.markOf({ id: '11' }))
  } finally { scope.stop(); source.monthlyMarks = previous }
})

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
