import test from 'node:test'
import assert from 'node:assert/strict'
import { filteredInsightSignals, insightCategory, insightListOf, isInsightExcluded, groupInsightEvidence, insightMonthState, insightStage, selectedInsightSignal } from '../insight/source/insight-presentation.js'

/** 저장 상태별 목록을 메모리에서만 준비한다. Args: 없음. Returns: 신호 목록. Raises: 없음. Side Effects: 없음. */
function signals() {
  return [
    { id: 'waiting', status: 'WAITING' }, { id: 'partial', status: 'PARTIAL' },
    { id: 'late', status: 'NOT_REFLECTED' }, { id: 'reflected', status: 'REFLECTED' },
    { id: 'normalized', status: 'NORMALIZED' }, { id: 'review', status: 'NEEDS_REVIEW' },
  ]
}

/** 완료 이력을 삭제하지 않고 기본 업무 목록과 별도로 열 수 있다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('active filters retain upstream categories while completed tracks stay accessible', function completedHistory() {
  const items = signals(), before = JSON.stringify(items)
  assert.deepEqual(filteredInsightSignals(items).map(item => item.id), ['waiting', 'partial', 'late', 'review'])
  assert.deepEqual(filteredInsightSignals(items, 'DONE', 'history').map(item => item.id), ['reflected', 'normalized'])
  assert.deepEqual(filteredInsightSignals(items, 'PARTIAL').map(item => item.id), ['partial'])
  assert.deepEqual(filteredInsightSignals(items, 'OVERDUE').map(item => item.id), ['late'])
  assert.equal(insightStage('OPPOSITE_OBSERVED'), 'WAITING')
  assert.equal(JSON.stringify(items), before)
})

/** 빈 필터와 다른 필터가 이전 상세를 남기지 않게 선택을 제한한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('selection never points outside the visible filter and clears an empty list', function selectedScope() {
  const completed = filteredInsightSignals(signals(), 'DONE', 'history')
  assert.equal(selectedInsightSignal(completed, 'partial'), 'reflected')
  assert.equal(selectedInsightSignal(completed, 'normalized'), 'normalized')
  assert.equal(selectedInsightSignal([], 'reflected'), null)
})

/** 누계 영·음수와 현재 예정월로 과거 반영 판정을 만들지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('monthly rows show source confirmation without reconstructing realization or delay', function sourceStateOnly() {
  assert.equal(insightMonthState({ state: 'CONFIRMED', cumulative: '0', month: '2026-12' }), '확정')
  assert.equal(insightMonthState({ state: 'CONFIRMED', cumulative: '-1200000000', month: '2026-10' }), '확정')
  assert.equal(insightMonthState({ state: 'UNCONFIRMED', cumulative: '0' }), '미확정 · 추정 참고')
  assert.equal(insightMonthState({ state: 'MISSING' }), '확정 자료 없음')
})

/** 같은 마지막 문장이거나 다른 조직인 근거를 한 원인으로 합치지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('timeline grouping preserves organization and full explanation context', function distinctEvidence() {
  const items = [
    { explanationId: '1', role: 'RELATED', orgName: '미디어', month: '2026-09', text: 'OTT 정산입니다. 다음 달 확인합니다.' },
    { explanationId: '2', role: 'RELATED', orgName: '미디어', month: '2026-10', text: '외주 비용입니다. 다음 달 확인합니다.' },
    { explanationId: '3', role: 'RELATED', orgName: 'AI', month: '2026-09', text: 'OTT 정산입니다. 다음 달 확인합니다.' },
  ]
  const result = groupInsightEvidence(items)
  assert.equal(result.related.length, 3)
  assert.deepEqual(result.related.map(item => item.reason), items.map(item => item.text))
})

/** 실제 중복만 묶어 원문·달·모든 소명 ID를 남긴다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('duplicate evidence retains all source identifiers and month order without mutation', function exactDuplicates() {
  const items = [
    { explanationId: '1', role: 'RELATED', orgName: '미디어', month: '2026-10', text: '<script>합성 회신</script>', category: '이연 효과' },
    { explanationId: '2', role: 'RELATED', orgName: '미디어', month: '2026-09', text: '<script>합성 회신</script>', category: '이연 효과' },
    { explanationId: '3', role: 'FOLLOWUP', orgName: '미디어', month: '2026-12', text: '남은 금액 확인', category: '이연 효과' },
    { explanationId: '4', role: 'FOLLOWUP', orgName: '미디어', month: '2026-12', text: '남은 금액 확인', category: '이연 효과' },
  ]
  const before = JSON.stringify(items), result = groupInsightEvidence(items)
  assert.equal(result.related.length, 1); assert.equal(result.main.length, 1)
  assert.deepEqual(result.related[0].months.map(([month]) => month), ['2026-09', '2026-10'])
  assert.deepEqual(result.related[0].ids, ['1', '2']); assert.deepEqual(result.main[0].ids, ['3', '4'])
  assert.equal(result.related[0].reason, '<script>합성 회신</script>')
  assert.equal(JSON.stringify(items), before)
})

/** 담당자 제외가 자료 판정보다 우선해 처리 이력으로 가고, 판정과 재개 후 분류는 그대로 유지된다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('excluded tracks move to history without changing their data status and resume restores the list', function exclusionPriority() {
  const excluded = { action: 'EXCLUDE', memo: '확인함' }
  const items = [
    { id: 'late', status: 'NOT_REFLECTED', decision: excluded }, { id: 'waiting', status: 'WAITING' },
    { id: 'done', status: 'REFLECTED' }, { id: 'doneExcluded', status: 'NORMALIZED', decision: excluded },
    { id: 'resumed', status: 'PARTIAL', decision: { action: 'RESUME' } },
  ]
  assert.deepEqual(filteredInsightSignals(items).map(item => item.id), ['waiting', 'resumed'])
  assert.deepEqual(filteredInsightSignals(items, 'PARTIAL').map(item => item.id), ['resumed'])
  assert.deepEqual(filteredInsightSignals(items, 'OVERDUE').map(item => item.id), [])
  assert.deepEqual(filteredInsightSignals(items, 'ALL', 'history').map(item => item.id), ['late', 'done', 'doneExcluded'])
  assert.deepEqual(filteredInsightSignals(items, 'EXCLUDED', 'history').map(item => item.id), ['late', 'doneExcluded'])
  assert.deepEqual(filteredInsightSignals(items, 'DONE', 'history').map(item => item.id), ['done'])
  assert.equal(items[0].status, 'NOT_REFLECTED')
  assert.equal(isInsightExcluded(items[4]), false)
  assert.equal(insightCategory(items[0]), 'EXCLUDED')
  assert.deepEqual(insightListOf({ ...items[0], decision: { action: 'RESUME' } }), { mode: 'active', filter: 'OVERDUE' })
  assert.deepEqual(insightListOf(items[2]), { mode: 'history', filter: 'DONE' })
})
