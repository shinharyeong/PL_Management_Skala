import test from 'node:test'
import assert from 'node:assert/strict'
import { buildChangeMap, changeCounts, answerLayout, explanationClipboard, explanationLabel, explanationRowFor, explanationRows, explanationRowById, explanationCell, columnPixels, detectUnit, matchUnit, mergeLayout, rowLabel, reasonIndex, splitSource, tooltipLines, visibleSize, wonText } from './workbook-changes.js'

const review = { groups: [
  { group: 'REVENUE', months: [{ month: 11, scenario: 'ACTUAL', items: [
    { reviewItemId: '1', name: '제휴상품', sourceCell: '매출_세부!AB7', baseline: '13565175000', current: '15661836000', rate: '15.5', answerState: 'WRITTEN' },
    { reviewItemId: '2', name: '잘못된 주소', sourceCell: 'AB7', baseline: '1', current: '2', rate: '1', answerState: 'WRITTEN' },
  ] }] },
  { group: 'COST', months: [{ month: 12, scenario: 'ESTIMATE', items: [
    { reviewItemId: '3', name: '기본급', sourceCell: "'OpEx_세부'!$AM$8", baseline: null, previous: '100', current: '120', rate: '20', answerState: 'UNANSWERED' },
  ] }] },
] }
const history = { dates: [
  { changedAt: '2026-11-26T07:49:55Z', state: 'EXPLAINED', items: [{ name: '제휴상품', month: 11, scenario: 'ACTUAL', explanation: '처음 사유' }] },
  { changedAt: '2026-11-27T01:00:00Z', state: 'RE_EXPLAINED', items: [{ name: '제휴상품', month: 11, scenario: 'ACTUAL', explanation: '보완한 사유' }] },
  { changedAt: '2026-11-25T00:00:00Z', state: 'EXPLAINED', items: [{ name: '기본급', month: 11, scenario: 'ACTUAL', explanation: '다른 월 사유' }] },
] }

test('원천 셀 주소를 시트와 셀로 나누고 따옴표·$ 표시를 없앤다', () => {
  assert.deepEqual(splitSource('매출_세부!AB7'), { sheet: '매출_세부', cell: 'AB7' })
  assert.deepEqual(splitSource("'OpEx_세부'!$AM$8"), { sheet: 'OpEx_세부', cell: 'AM8' })
  assert.equal(splitSource('AB7'), null)
  assert.equal(splitSource('시트!A0'), null)
})

test('같은 항목은 가장 늦은 날짜의 소명 사유를 쓴다', () => {
  assert.equal(reasonIndex(history).get('제휴상품|11|ACTUAL').reason, '보완한 사유')
})

test('바뀐 셀마다 금액과 사유를 붙이고, 월·구분이 다른 사유는 붙이지 않는다', () => {
  const changes = buildChangeMap(review, history)
  assert.equal(changes.size, 2)
  const sales = changes.get('매출_세부!AB7')
  assert.equal(sales.reason, '보완한 사유'); assert.equal(sales.reasonState, 'RE_EXPLAINED')
  assert.equal(sales.baseline, '13565175000'); assert.equal(sales.current, '15661836000')
  const pay = changes.get('OpEx_세부!AM8')
  assert.equal(pay.baseline, '100'); assert.equal(pay.reason, '')
  assert.deepEqual(changeCounts(changes), { '매출_세부': { answer: 1, source: 0 }, 'OpEx_세부': { answer: 1, source: 0 } })
})

test('금액 문자열은 정밀도를 잃지 않고 표시한다', () => {
  assert.equal(wonText('9007199254740993.12'), '9,007,199,254,740,993.12원')
  assert.equal(wonText('-1500'), '-1,500원')
  assert.equal(wonText(null), '—')
})

test('말풍선에 항목·변경·사유·상태를 보여 주고 사유가 없으면 알린다', () => {
  const changes = buildChangeMap(review, history)
  const lines = tooltipLines(changes.get('매출_세부!AB7'))
  assert.deepEqual(lines.map(l => l.label), ['항목', '변경', '사유', '상태'])
  assert.match(lines[1].text, /13,565,175,000원 → 15,661,836,000원 \(\+15\.5%\)/)
  assert.equal(tooltipLines(changes.get('OpEx_세부!AM8'))[2].text, '작성된 소명이 없습니다.')
})

test('큰 시트는 줄이되 바뀐 셀이 있는 곳까지는 보여 준다', () => {
  const range = { s: { r: 0, c: 0 }, e: { r: 999, c: 199 } }
  assert.deepEqual(visibleSize(range, [], { rows: 400, cols: 80 }), { rows: 400, cols: 80, truncated: true })
  assert.deepEqual(visibleSize(range, [{ r: 599, c: 9 }], { rows: 400, cols: 80 }), { rows: 600, cols: 80, truncated: true })
  assert.deepEqual(visibleSize({ s: { r: 0, c: 0 }, e: { r: 9, c: 4 } }), { rows: 10, cols: 5, truncated: false })
})

test('항목 상세가 있으면 원천 칸마다 그 칸의 값과 최신 회신을 붙이고 합계를 따로 둔다', () => {
  const details = new Map([['1', { rows: [
    { sourceCell: '매출_세부!AB7', baseline: '9000000000', current: '10000000000', rate: '11.1' },
    { sourceCell: '매출_세부!AB8', baseline: '4565175000', current: '5661836000', rate: '24.0' },
  ], explanations: [{ answer: '첫 회신' }, { answer: '최신 회신' }] }]])
  const changes = buildChangeMap(review, history, details)
  assert.equal(changes.get('매출_세부!AB8').current, '5661836000')
  assert.equal(changes.get('매출_세부!AB7').reason, '최신 회신')
  assert.equal(changes.get('매출_세부!AB7').total.current, '15661836000')
  const lines = tooltipLines(changes.get('매출_세부!AB8'))
  assert.deepEqual(lines.map(l => l.label), ['항목', '변경', '합계', '사유', '상태'])
  assert.match(lines[1].text, /4,565,175,000원 → 5,661,836,000원/)
})

test('답안지 칸이 있으면 그 칸에 사유를 붙이고 세부 칸은 근거로만 표시한다', () => {
  const withAnswer = { groups: [{ group: 'REVENUE', months: [{ month: 11, scenario: 'ACTUAL', items: [
    { reviewItemId: '1', name: '제휴상품', sourceCell: '매출_세부!AB7', answerCell: '답안지!AB12', baseline: '13565175000', current: '15661836000', rate: '15.5', answerState: 'WRITTEN' },
  ] }] }] }
  const details = new Map([['1', { rows: [
    { sourceCell: '매출_세부!AB7', baseline: '9000000000', current: '10000000000', rate: '11.1' },
    { sourceCell: '매출_세부!AB8', baseline: '4565175000', current: '5661836000', rate: '24.0' },
  ], explanations: [{ answer: '최신 회신' }] }]])
  const changes = buildChangeMap(withAnswer, history, details)
  const answer = changes.get('답안지!AB12')
  assert.equal(answer.kind, 'answer'); assert.equal(answer.current, '15661836000'); assert.equal(answer.reason, '최신 회신')
  assert.deepEqual(answer.sources, ['매출_세부!AB7', '매출_세부!AB8'])
  const source = changes.get('매출_세부!AB8')
  assert.equal(source.kind, 'source'); assert.equal(source.answerCell, '답안지!AB12'); assert.equal(source.current, '5661836000')
  assert.deepEqual(changeCounts(changes), { '답안지': { answer: 1, source: 0 }, '매출_세부': { answer: 0, source: 2 } })
  assert.deepEqual(tooltipLines(answer).map(l => l.label), ['항목', '변경', '사유', '상태', '근거'])
  assert.match(tooltipLines(source)[2].text, /답안지!AB12의 근거/)
  assert.ok(!tooltipLines(source).some(l => l.label === '사유'))
})

test('말풍선 금액은 엑셀과 같은 단위로 소수점만 옮겨 보여 준다', () => {
  assert.equal(wonText('2264692000', '천원'), '2,264,692천원')
  assert.equal(wonText('-1500', '천원'), '-1.5천원')
  assert.equal(wonText('999', '천원'), '0.999천원')
  assert.equal(wonText('0', '천원'), '0천원')
  assert.equal(wonText('150000000', '억원'), '1.5억원')
  const lines = tooltipLines({ kind: 'answer', name: '기본료', month: 11, scenario: 'ACTUAL', baseline: '2248271000', current: '2264692000', rate: '0.7' }, '천원')
  assert.match(lines[1].text, /^2,248,271천원 → 2,264,692천원/)
})

test('제목 글자에서 금액 단위를 찾고, 지원금 같은 낱말은 단위로 보지 않는다', () => {
  assert.equal(detectUnit(["▣ '27년 경영계획_매출 (천원, IFRS후)"]), '천원')
  assert.equal(detectUnit(['고객기변지원금', '단위: 백만원']), '백만원')
  assert.equal(detectUnit(['고객기변지원금']), '천원')
})

test('엑셀 열 너비를 픽셀로 바꾸고 병합 칸은 숨긴 행·열을 빼고 펼친다', () => {
  assert.equal(columnPixels({ width: 10 }), 75)
  assert.equal(columnPixels(undefined), 64)
  // A1:C2 병합, B열 숨김 → 왼쪽 위 칸이 2행 × 2열(A, C)을 차지한다.
  const { spans, covered } = mergeLayout([{ s: { r: 0, c: 0 }, e: { r: 1, c: 2 } }], [0, 1, 2], [0, 2, 3])
  assert.deepEqual(spans.get('0,0'), { rowspan: 2, colspan: 2 })
  assert.deepEqual([...covered].sort(), ['0,2', '1,0', '1,2'])
})

test('엑셀 칸 숫자와 서버 금액을 견줘 시트 단위를 찾는다(답안지 억원, 세부 천원)', () => {
  assert.equal(matchUnit('2264692000', 22.64692), '억원')
  assert.equal(matchUnit('1358815000', 1358815), '천원')
  assert.equal(matchUnit('1500', 1500), '원')
  assert.equal(matchUnit('1500', 0), null)
  assert.equal(matchUnit('1500', 7), null)
})

test('답안지에서 기간 머리글 행과 계획·실적·추정 열 묶음, 항목 계층을 찾는다', () => {
  const sheet = { '4,9': '2026년', '5,9': '계획', '4,10': '2026년', '5,10': '계획', '4,11': '2026년', '5,11': '실적', '5,12': '추정', '4,12': '2026년',
    '9,1': '매출', '11,3': '음성기본료' }
  const get = (r, c) => sheet[`${r},${c}`] === undefined ? undefined : { t: 's', v: sheet[`${r},${c}`] }
  const layout = answerLayout(get, { s: { r: 0, c: 0 }, e: { r: 20, c: 12 } })
  assert.deepEqual(layout, { kind: 'answer', headerRow: 4, firstCol: 9, plan: [9, 10], actual: [11, 12] })
  assert.deepEqual(rowLabel(get, 11, 9), { text: '음성기본료', depth: 3 })
  assert.equal(rowLabel(get, 12, 9), null)
  assert.equal(answerLayout(() => undefined, { s: { r: 0, c: 0 }, e: { r: 5, c: 5 } }), null)
})

test('세부 시트는 묶음 머리글(\'26년 계획 등)부터 다음 머리글 앞까지를 한 묶음으로 나눈다', () => {
  const sheet = { '2,0': '조직명', '2,5': "'26년 계획", '2,8': "'26년 실적", '2,11': '2027년 계획' }
  const get = (r, c) => sheet[`${r},${c}`] === undefined ? undefined : { t: 's', v: sheet[`${r},${c}`] }
  assert.deepEqual(answerLayout(get, { s: { r: 0, c: 0 }, e: { r: 30, c: 12 } }),
    { kind: 'detail', headerRow: 2, firstCol: 5, plan: [5, 6, 7, 11, 12], actual: [8, 9, 10] })
})

test('아카이브 보기는 최신 소명이 수락된 항목만 칸으로 남긴다', () => {
  const twoItems = { groups: [{ group: 'REVENUE', months: [{ month: 11, scenario: 'ACTUAL', items: [
    { reviewItemId: '1', name: '승인된 항목', sourceCell: '매출_세부!AB7', answerCell: '답안지!AB12', current: '1', answerState: 'WRITTEN' },
    { reviewItemId: '2', name: '회신 대기 항목', sourceCell: '매출_세부!AB8', answerCell: '답안지!AB13', current: '1', answerState: 'WRITTEN' },
    { reviewItemId: '3', name: '검토 필요 항목', sourceCell: '매출_세부!AB9', answerCell: '답안지!AB14', current: '1', answerState: 'UNANSWERED' },
  ] }] }] }
  const details = new Map([
    ['1', { explanations: [{ answer: '첫 회신', verdict: 'REJECTED' }, { answer: '보완 회신', verdict: 'ACCEPTED' }] }],
    ['2', { explanations: [{ answer: '회신', verdict: 'PENDING' }] }],
    ['3', { explanations: [] }],
  ])
  const changes = buildChangeMap(twoItems, null, details, { acceptedOnly: true })
  assert.deepEqual([...changes.keys()].sort(), ['답안지!AB12', '매출_세부!AB7'])
  assert.equal(changes.get('답안지!AB12').reason, '보완 회신')
  assert.equal(buildChangeMap(twoItems, null, details).size, 6)
})

test('서버가 준 reflected(제출본 승인 때 승인됨)를 소명 판단보다 먼저 쓴다', () => {
  const review = { groups: [{ group: 'REVENUE', months: [{ month: 11, scenario: 'ACTUAL', items: [
    { reviewItemId: '1', name: '반영됨', sourceCell: '매출_세부!AB7', current: '1', reflected: true },
    { reviewItemId: '2', name: '나중에 수락', sourceCell: '매출_세부!AB8', current: '1', reflected: false },
  ] }] }] }
  // 2번은 승인 뒤에 소명이 수락됐어도 승인 순간에는 승인됨이 아니었으므로 빠진다.
  const details = new Map([['1', { explanations: [] }], ['2', { explanations: [{ verdict: 'ACCEPTED' }] }]])
  assert.deepEqual([...buildChangeMap(review, null, details, { acceptedOnly: true }).keys()], ['매출_세부!AB7'])
})

const rawHistory = { dates: [
  { changedAt: '2026-11-26T07:49:55Z', state: 'EXPLAINED', items: [
    { no: 1, code: 'R1', name: '제휴상품', month: 11, scenario: 'ACTUAL', explanation: '처음 사유\n둘째 줄' },
    { no: 2, code: 'R1', name: '제휴상품', month: 12, scenario: 'ESTIMATE', explanation: '추정 사유' },
    { no: 3, code: 'R2', name: '빈 소명', month: 11, scenario: 'ACTUAL', explanation: '  ' },
  ] },
  { changedAt: '2026-11-27T01:00:00Z', state: 'RE_EXPLAINED', items: [
    { no: 1, code: 'R1', name: '제휴상품', month: 11, scenario: 'ACTUAL', explanation: '보완한 사유' },
  ] },
] }

test('소명 원문 행은 이력 순서대로, 소명이 있는 항목만, 재소명도 따로 남긴다', () => {
  const rows = explanationRows(rawHistory)
  assert.deepEqual(rows.map(r => r.explanation), ['처음 사유\n둘째 줄', '추정 사유', '보완한 사유'])
  assert.equal(new Set(rows.map(r => r.key)).size, 3)
  assert.equal(explanationLabel(rows[1]), '제휴상품 · 12월 추정')
  assert.deepEqual(explanationRows(null), [])
})

test('여러 근거 칸이 있어도 원문 행은 복제되지 않는다', () => {
  const review = { groups: [{ months: [{ month: 11, scenario: 'ACTUAL', items: [
    { reviewItemId: '9', name: '제휴상품', answerCell: '답안지!V8', sourceCell: '매출_세부!AB5', reflected: true },
  ] }] }] }
  const details = new Map([['9', { rows: [{ sourceCell: '매출_세부!AB5' }, { sourceCell: '매출_세부!AB6' }, { sourceCell: '매출_세부!AB7' }],
    explanations: [{ round: 1, answer: '처음 사유\n둘째 줄', answeredAt: '2026-11-26T07:40:00Z' }] }]])
  const changes = buildChangeMap(review, rawHistory, details, { acceptedOnly: true })
  assert.equal(changes.size, 4)
  assert.equal(changes.get('답안지!V8').reviewItemId, '9')
  assert.equal(explanationRows(rawHistory).length, 3)
})

test('칸의 최신 소명 회차·원문이 하나로 맞을 때만 원문 행을 잇는다', () => {
  const rows = explanationRows(rawHistory)
  const change = { kind: 'answer', name: '제휴상품', month: 11, scenario: 'ACTUAL', reason: '보완한 사유' }
  // 재소명(2회차, 같은 KST 날짜) → 재소명 행
  assert.equal(explanationRowFor(rows, change, { explanations: [{ round: 1, answer: '처음 사유\n둘째 줄' }, { round: 2, answer: '보완한 사유', answeredAt: '2026-11-27T00:30:00Z' }] }), rows[2].key)
  // 1회차 소명 → 1회차 행(같은 항목의 다른 구분과 섞이지 않는다)
  assert.equal(explanationRowFor(rows, { ...change, reason: '' }, { explanations: [{ round: 1, answer: '처음 사유\n둘째 줄' }] }), rows[0].key)
  // 회차 날짜가 다르면 잇지 않는다
  assert.equal(explanationRowFor(rows, change, { explanations: [{ round: 2, answer: '보완한 사유', answeredAt: '2026-11-29T00:30:00Z' }] }), null)
  // 이름만 같고 원문이 다르면 잇지 않는다
  assert.equal(explanationRowFor(rows, { ...change, reason: '다른 사유' }), null)
  // 후보가 여러 개면 강조하지 않는다
  const twice = explanationRows({ dates: [rawHistory.dates[0], { ...rawHistory.dates[0], changedAt: '2026-11-28T00:00:00Z' }] })
  assert.equal(explanationRowFor(twice, { ...change, reason: '추정 사유', month: 12, scenario: 'ESTIMATE' }), null)
  // 근거 칸은 직접 잇지 않는다(답안지 칸으로 바꿔 부른다)
  assert.equal(explanationRowFor(rows, { ...change, kind: 'source' }), null)
})

test('복사 글은 제목행 포함 3열이고 원문의 탭·줄바꿈이 열·행을 밀지 않는다', () => {
  const { text, html } = explanationClipboard([['변경 일자', '변경 항목', '소명 사유'], ['2026. 11. 26. 16:49', '제휴상품 · 11월 실적', '첫줄\r\n둘째\t칸 "인용" <b>']])
  const lines = text.split('\r\n')
  assert.equal(lines.length, 2)
  assert.ok(lines.every(line => line.split('\t').length === 3))
  assert.equal(lines[1].split('\t')[2], '"첫줄 둘째 칸 ""인용"" <b>"')
  assert.ok(html.includes('&lt;b&gt;') && (html.match(/<tr>/g) || []).length === 2)
})

test('소명 ID로 원문 행을 정확히 찾고, 특정할 수 없으면 찾지 않는다', () => {
  const history = { dates: [
    { changedAt: '2026-04-20T01:00:00Z', state: 'EXPLAINED', items: [
      { no: 1, code: 'S1', name: '공공 SI 검수', month: 4, scenario: 'ACTUAL', explanation: '지연', explanationId: 3273, round: 1 },
      { no: 2, code: 'S1', name: '공공 SI 검수', month: 4, scenario: 'ACTUAL', explanation: '같은 항목 같은 번호의 다른 소명', explanationId: 3274, round: 1 }] },
    { changedAt: '2026-04-25T01:00:00Z', state: 'RE_EXPLAINED', items: [
      { no: 1, code: 'S1', name: '공공 SI 검수', month: 4, scenario: 'ACTUAL', explanation: '재소명', explanationId: 3300, round: 2 }] },
  ] }
  const rows = explanationRows(history)
  assert.equal(rows.length, 3)
  assert.equal(rows.find(r => r.explanationId === '3300').round, 2)
  assert.equal(explanationRowById(rows, 3300), rows[2].key)           // 날짜 묶음 순번 no=1이 둘이어도 소명 ID로 구분한다
  assert.equal(explanationRowById(rows, '3274'), rows[1].key)
  assert.equal(explanationRowById(rows, 9999), null)
  assert.equal(explanationRowById(rows, null), null)
  assert.equal(explanationRowById([...rows, { ...rows[0], key: 'dup' }], 3273), null)   // 같은 ID가 둘이면 특정하지 않는다
})

test('소명 ID와 시트 칸의 실제 연결이 있을 때만 위치를 돌려준다', () => {
  const changes = new Map([['답안지!AB12', { kind: 'answer', sheet: '답안지', cell: 'AB12', reviewItemId: '55' }], ['매출!C3', { kind: 'source', sheet: '매출', cell: 'C3', reviewItemId: '55' }]])
  const details = new Map([['55', { explanations: [{ id: 3273 }, { id: 3300 }] }]])
  assert.deepEqual(explanationCell(changes, details, 3300), { sheet: '답안지', cell: 'AB12' })
  assert.equal(explanationCell(changes, details, 1), null)
  assert.equal(explanationCell(changes, new Map([['55', { explanations: [{ answer: 'x' }] }]]), 3273), null)   // 상세에 소명 ID가 없으면 위치를 지어내지 않는다
})
