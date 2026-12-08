import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INSIGHT_STAGE, amountState, filteredInsightSignals, insightCardAmount, insightCategory, insightEvidenceList, insightListOf, insightArchiveQuery, insightMonthPeriod, insightNextAction, insightMonthState, insightPeriodLine,
  insightReason, insightStage, isInsightExcluded, parseSignalSummary, selectedInsightSignal, unconfirmedFollowups,
} from '../insight/source/insight-presentation.js'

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
  assert.deepEqual(filteredInsightSignals(items).map(item => item.id), ['waiting', 'partial', 'late', 'review'])   // 담당자가 계속 추적을 고르기 전에는 모두 확인 필요(예정월 미확정 포함)
  assert.deepEqual(filteredInsightSignals(items, 'DONE', 'history').map(item => item.id), ['reflected', 'normalized'])
  assert.deepEqual(filteredInsightSignals(items, 'REVIEW').map(item => item.id), ['waiting', 'partial', 'late', 'review'])
  assert.deepEqual(filteredInsightSignals(items, 'PROGRESS'), [])
  assert.equal(insightStage('OPPOSITE_OBSERVED'), 'REVIEW')
  assert.equal(insightStage('WAITING'), 'REVIEW')
  assert.equal(insightStage('NORMALIZED'), 'DONE')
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
  assert.equal(insightMonthState({ state: 'UNCONFIRMED', cumulative: '0' }), '추정 자료(미확정)')
  assert.equal(insightMonthState({ state: 'MISSING' }), '확정 자료 없음')
})

/** 근거 소명은 소명 ID 단위로 한 번씩만, 문장이 같아도 ID가 다르면 따로, 월 → 처음 소명 → 후속 순으로 둔다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('evidence list renders each explanation id once in time order and keeps same-text records with different ids', function evidenceById() {
  const items = [
    { explanationId: '3', role: 'FOLLOWUP', orgName: '미디어', month: '2026-08', text: '남은 금액 반영' },
    { explanationId: '1', role: 'ORIGIN', orgName: '미디어', month: '2026-05', text: '<script>같은 문장</script>' },
    { explanationId: '2', role: 'RELATED', orgName: '미디어', month: '2026-06', text: '<script>같은 문장</script>' },
    { explanationId: '1', role: 'ORIGIN', orgName: '미디어', month: '2026-05', text: '<script>같은 문장</script>' },
  ]
  const before = JSON.stringify(items), list = insightEvidenceList(items)
  assert.deepEqual(list.map(item => item.explanationId), ['1', '2', '3'])
  assert.equal(list[0].text, list[1].text)
  assert.equal(JSON.stringify(items), before)
})

/** 같은 건으로 검증된 후속 소명은 근거 목록에 있고, 후보 영역에는 연결을 확인하지 못한 것만 남는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('only unconfirmed follow-up candidates stay in the collapsed candidate list', function candidatesOnly() {
  const track = { followups: [{ explanationId: 1, result: 'same', verified: true }, { explanationId: 2, result: 'same', verified: false }, { explanationId: 3, result: 'different', verified: true }, { explanationId: 4, result: 'unsure' }] }
  assert.deepEqual(unconfirmedFollowups(track).map(item => item.explanationId), [2, 3, 4])
  assert.deepEqual(unconfirmedFollowups(null), [])
})

/** 상태 태그 표는 목록과 상세가 같은 것을 쓰고, 담당자 제외가 자료 판정보다 먼저다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('one stage table maps every server status to the four screen tags', function stageTable() {
  assert.deepEqual(Object.values(INSIGHT_STAGE).map(item => item.label), ['확인 필요', '진행 중', '확인 완료', '추적 제외'])
  for (const status of ['PARTIAL', 'NEEDS_REVIEW', 'OPPOSITE_OBSERVED', 'NOT_REFLECTED', 'NOT_NORMALIZED']) assert.equal(insightStage(status), 'REVIEW')
  assert.equal(insightStage('WAITING'), 'REVIEW')                      // 증거 상태는 WAITING 그대로, 화면 묶음은 담당자 선택 전까지 확인 필요
  assert.equal(insightStage('REFLECTED'), 'DONE'); assert.equal(insightStage('NORMALIZED'), 'DONE')
})

/** 기간은 한 줄로, 연도가 바뀔 때만 연도를, 최초 예정월이 다를 때만 최초 일정을 보인다. 예정월이 없으면 날짜를 만들지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('period line shows one sentence with years only across years and the original target only when it changed', function periodLine() {
  assert.equal(insightPeriodLine({ baseMonth: '2026-04', targetMonth: '2026-06' }, { targetMonth: '2026-06' }), '4월 소명 → 6월 반영 예정')
  assert.equal(insightPeriodLine({ baseMonth: '2026-09', targetMonth: '2026-12' }, { targetMonth: '2026-10' }), '9월 소명 → 12월 반영 예정 (최초 예정 10월)')
  assert.equal(insightPeriodLine({ baseMonth: '2025-12', targetMonth: '2026-01' }, null), '25년 12월 소명 → 26년 1월 반영 예정')
  assert.equal(insightPeriodLine({ baseMonth: '2026-04', targetMonth: null }, null), '4월 소명(반영 예정월 미확인)')
  assert.equal(insightPeriodLine({}, null), '')
})

/** 목록 카드 금액은 소명 기준월 계획 차이로 이름을 붙이고, 0과 값 없음을 구분하며, 의미를 모르면 숫자 줄을 만들지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('card amount is labeled as the plan difference of the claim month and distinguishes zero from missing', function cardAmount() {
  const summary = '미디어사업부 · 제휴상품 · 2026-07 → 2026-08'
  assert.deepEqual(parseSignalSummary(summary), { text: '미디어사업부 / 제휴상품', baseMonth: '2026-07', targetMonth: '2026-08' })
  assert.deepEqual(parseSignalSummary('모양이 다른 요약'), { text: '모양이 다른 요약', baseMonth: null, targetMonth: null })
  assert.deepEqual(insightCardAmount({ orgSummary: summary, impact: { kind: 'MONTHLY', amountWon: '0' } }), { label: '7월 계획 차이', won: '0', zero: true })
  assert.equal(insightCardAmount({ orgSummary: summary, impact: { kind: 'MONTHLY', amountWon: '-2100000000' } }).zero, false)
  assert.equal(insightCardAmount({ orgSummary: summary, impact: null }), null)
  assert.equal(insightCardAmount({ orgSummary: summary, impact: { kind: 'DEFERRED', amountWon: '900000000' } }), null)
  assert.equal(insightCardAmount({ orgSummary: summary, impact: { kind: 'MONTHLY', amountWon: undefined } }), null)
  assert.deepEqual(['0', '0.00', null, '', 'x', '-5'].map(amountState), ['zero', 'zero', 'missing', 'missing', 'missing', 'value'])
})

/** 같은 확인 필요 태그라도 실제 판정값에 따라 이유가 다르고, 자료 부족을 미반영으로 단정하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만.
 */
test('review reasons differ by the real verdict and never claim non-reflection for missing evidence', function reasons() {
  const claim = { baseMonth: '2026-07', targetMonth: '2026-08', comparedTo: 'PLAN' }
  const make = (status, statusReason = '', extra = {}) => ({ status, track: { claim: { ...claim, ...extra }, statusReason, balance: null } })
  const texts = {
    noBasis: insightReason(make('NEEDS_REVIEW', '이 추적은 확정 계획 비교만 지원합니다. 소명의 비교 기준을 확인해야 해요.')),
    missing: insightReason(make('NEEDS_REVIEW', '2026-08 확정 실적 자료가 없어 확인이 필요해요.')),
    previous: insightReason(make('NEEDS_REVIEW', '이 추적은 확정 계획 비교만 지원합니다.', { comparedTo: 'PREVIOUS' })),
    partial: insightReason(make('PARTIAL')), opposite: insightReason(make('OPPOSITE_OBSERVED')),
    notReflected: insightReason(make('NOT_REFLECTED')), notNormalized: insightReason(make('NOT_NORMALIZED')),
  }
  assert.equal(new Set(Object.values(texts)).size, 7)
  assert.match(texts.noBasis, /비교 기준 미확인/); assert.match(texts.missing, /26년 8월 확정 실적 없음/)
  assert.match(texts.opposite, /동일 거래 여부 미확인/)
  const missingBaseline = insightReason(make('NEEDS_REVIEW', '기준 월의 확정 차이를 알 수 없어 확인이 필요해요.'))
  assert.match(missingBaseline, /기준월 계획 차이 미확인/)
  assert.doesNotMatch(missingBaseline, /차이 없음/)
  assert.ok(!/반영되지 않았|반영 안 됨/.test(Object.values(texts).join(' ')))
  assert.match(insightReason(make('WAITING')), /8월 실적 확정 대기/)
  assert.match(insightReason({ ...make('WAITING'), track: { claim, balance: { progress: 'PARTIAL' } } }), /일부 반영/)
  assert.match(insightReason(make('REFLECTED')), /반영 확인/); assert.match(insightReason(make('NORMALIZED')), /정상화 확인/)
  assert.match(insightReason({ ...make('NOT_REFLECTED'), decision: { action: 'EXCLUDE' } }), /담당자 추적 제외/)
  assert.match(insightReason({ status: 'UNKNOWN_STATUS', track: null }), /판정 근거 부족/)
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
  assert.deepEqual(filteredInsightSignals(items, 'REVIEW').map(item => item.id), ['waiting', 'resumed'])
  assert.deepEqual(filteredInsightSignals(items, 'PROGRESS'), [])
  assert.deepEqual(filteredInsightSignals(items, 'ALL', 'history').map(item => item.id), ['late', 'done', 'doneExcluded'])
  assert.deepEqual(filteredInsightSignals(items, 'EXCLUDED', 'history').map(item => item.id), ['late', 'doneExcluded'])
  assert.deepEqual(filteredInsightSignals(items, 'DONE', 'history').map(item => item.id), ['done'])
  assert.equal(items[0].status, 'NOT_REFLECTED')
  assert.equal(isInsightExcluded(items[4]), false)
  assert.equal(insightCategory(items[0]), 'EXCLUDED')
  assert.deepEqual(insightListOf({ ...items[0], decision: { action: 'RESUME' } }), { mode: 'review', filter: 'REVIEW' })
  assert.deepEqual(insightListOf(items[2]), { mode: 'history', filter: 'DONE' })
})

test('월별 표의 각 달이 추적 기간 안인지 구분한다', () => {
  const claim = { baseMonth: '2026-03', targetMonth: '2026-05' }
  assert.deepEqual(insightMonthPeriod('2026-02', claim), { label: '기간 이전', inPeriod: false })
  assert.deepEqual(insightMonthPeriod('2026-03', claim), { label: '소명 기준월', inPeriod: true })
  assert.deepEqual(insightMonthPeriod('2026-04', claim), { label: '추적 기간', inPeriod: true })
  assert.deepEqual(insightMonthPeriod('2026-05', claim), { label: '반영 예정월', inPeriod: true })
  assert.deepEqual(insightMonthPeriod('2026-06', claim), { label: '예정월 이후(참고)', inPeriod: false })
  assert.equal(insightMonthPeriod('2026-06', { baseMonth: '2026-03' }).label, '추적 중')
  assert.equal(insightMonthPeriod('2026-06', null).label, '')
})

test('아카이브 쿼리는 제출 ID를 찾으면 소명 행까지, 못 찾으면 사업부·연월까지만 만든다', () => {
  const hit = { submissionId: '307', organizationId: '10', year: 2026, submissionMonth: 4, explanationId: 4719 }
  assert.deepEqual(insightArchiveQuery({ organizationId: 10, month: '2026-04', explanationId: 4719 }, hit), { org: '10', year: '2026', month: '4', version: '307', explanation: '4719' })
  assert.deepEqual(insightArchiveQuery({ organizationId: 10, month: '2026-04' }, null), { org: '10', year: '2026', month: '4' })
  assert.equal(insightArchiveQuery({ month: '2026-04' }, null), null)
})

test('계속 추적한 건만 진행 중이고, 완료·제외가 항상 우선하며, 확인 필요로 옮기거나 재개하면 돌아온다', () => {
  const track = { action: 'TRACK' }
  const items = [
    { id: 'waiting', status: 'WAITING', decision: track }, { id: 'partial', status: 'PARTIAL', decision: track },
    { id: 'moved', status: 'PARTIAL', decision: { action: 'REVIEW' } }, { id: 'fresh', status: 'NOT_REFLECTED' },
    { id: 'doneTracked', status: 'NORMALIZED', decision: track }, { id: 'excl', status: 'PARTIAL', decision: { action: 'EXCLUDE' } },
  ]
  assert.deepEqual(filteredInsightSignals(items, 'ALL', 'progress').map(item => item.id), ['waiting', 'partial'])
  assert.deepEqual(filteredInsightSignals(items, 'ALL', 'review').map(item => item.id), ['moved', 'fresh'])
  assert.deepEqual(filteredInsightSignals(items, 'ALL', 'history').map(item => item.id), ['doneTracked', 'excl'])   // 이미 완료된 건은 계속 추적 표시가 있어도 이력
  assert.equal(insightCategory(items[0]), 'PROGRESS')
  assert.equal(insightListOf(items[0]).mode, 'progress')
  assert.equal(insightListOf({ ...items[5], decision: { action: 'RESUME' } }).mode, 'review')       // 재개 후 미해결이면 확인 필요
  assert.match(insightNextAction(items[0]), /실적 확정 후 자동 재확인/)
  assert.match(insightNextAction({ id: 'w', status: 'WAITING' }), /예정월 실적 확정 대기/)
  assert.equal(insightNextAction(items[4]), '')
})

test('예정월 이후 늦게 완료된 건은 예정월 결과와 확인 월을 구분해 설명한다', () => {
  const track = { claim: { baseMonth: '2026-03', targetMonth: '2026-04' }, confirmedMonth: '2026-05' }
  const text = insightReason({ status: 'NORMALIZED', track })
  assert.match(text, /4월/); assert.match(text, /5월/); assert.match(text, /4월 정상화 미확인/)
  assert.doesNotMatch(insightReason({ status: 'NORMALIZED', track: { ...track, confirmedMonth: '2026-04' } }), /4월 정상화 미확인/)
})

test('확인 완료 결정은 추적 제외와 따로 처리 이력의 확인 완료로 간다', () => {
  const open = { id: 1, status: 'NEEDS_REVIEW', decision: null }
  assert.equal(insightCategory(open), 'REVIEW')
  assert.equal(insightCategory({ ...open, decision: { action: 'COMPLETE' } }), 'DONE')
  assert.equal(insightCategory({ ...open, decision: { action: 'EXCLUDE' } }), 'EXCLUDED')
  assert.equal(insightCategory({ ...open, decision: { action: 'RESUME' } }), 'REVIEW')      // 다시 열면 원래 판정 목록으로
  assert.deepEqual(insightListOf({ ...open, decision: { action: 'COMPLETE' } }), { mode: 'history', filter: 'DONE' })
})

test('담당자 처리 기록은 결정 종류마다 실제로 한 일을 보여 준다', async () => {
  const { insightDecisionLabel } = await import('../insight/source/insight-presentation.js')
  assert.deepEqual(['EXCLUDE', 'RESUME', 'TRACK', 'REVIEW', 'COMPLETE'].map(insightDecisionLabel), ['추적 제외', '추적 재개', '계속 추적', '확인 필요로 이동', '확인 완료'])
  assert.equal(insightDecisionLabel('NEW'), 'NEW')
})
