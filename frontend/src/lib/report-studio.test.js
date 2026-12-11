import assert from 'node:assert/strict'
import test from 'node:test'
import { stepsLikeChart, applyShownEdit, titleAbove, circled, compareOf, eok, highlightParts, isTextual, layoutWidth, monthCell, needsCompare, nextCompare, nextScope, orgMode, orgSpecIssue, periodLabel, periodText, reorder, scopeNeeded, scopeOf, styleCss, withStyle, blockLabel, blockSummary, detectOriginalMonth, periodWhen, shiftMonth } from './report-studio.js'

test('amounts are shown in 억원 with one decimal and a sign when asked', () => {
  assert.equal(eok('53780000000'), '537.8억')
  assert.equal(eok(-40000000, { sign: true }), '−0.4억')
  assert.equal(eok(40000000, { sign: true }), '+0.4억')
  assert.equal(eok(0, { sign: true }), '0.0억')
  assert.equal(eok('-74000000'), '−0.7억')
  assert.equal(eok(null), '—')
  assert.equal(eok('x'), '—')
  assert.equal(eok(4000000, { sign: true }), '+400만원')     // 0.04억은 0.0억이 되므로 만원 단위로 보여 준다
  assert.equal(eok(123456789, { unit: '백만원' }), '123백만원')
  assert.equal(eok(-123456789, { sign: true, unit: '천원' }), '−123,457천원')
  assert.equal(eok(123456789, { unit: '원' }), '123,456,789원')
  assert.equal(eok(1234567890000, { unit: '조원' }), '1.23조원')
  assert.equal(eok(123456789, { unit: '없는단위' }), '1.2억')
})

test('month cells follow the master state', () => {
  assert.deepEqual(monthCell({ state: 'CONFIRMED' }), { cls: 'def', label: '확정' })
  assert.deepEqual(monthCell({ state: 'PROVISIONAL' }), { cls: 'prov', label: '잠정' })
  assert.deepEqual(monthCell({ state: 'NONE' }), { cls: 'none', label: '데이터 없음' })
  assert.deepEqual(monthCell(undefined), { cls: 'none', label: '데이터 없음' })
})

test('block numbers and period text', () => {
  assert.equal(circled(1), '①')
  assert.equal(circled(20), '⑳')
  assert.equal(circled(21), '21')
  assert.equal(periodText({}), '기준 월 따름')
  assert.equal(periodText({ period: { rule: 'base_offset', offset: -1 } }), '기준 월 −1개월')
  assert.equal(periodText({ period: { rule: 'base_offset', offset: 2 } }), '기준 월 +2개월')
  assert.equal(periodText({ period: { rule: 'base_offset', offset: 0 } }), '기준 월 따름')
  assert.equal(isTextual({ kind: 'footnote' }), true)
  assert.equal(isTextual({ kind: 'table' }), false)
})

test('highlight parts keep the original text and mark values and missing slots', () => {
  const text = '영업이익 28.1억 계획 대비 △0.4억, 추정 [값] 데이터 없음 12건'
  const parts = highlightParts(text)
  assert.equal(parts.map(p => p.text).join(''), text)
  assert.deepEqual(parts.filter(p => p.kind === 'val').map(p => p.text), ['28.1억', '△0.4억', '12건'])
  assert.deepEqual(parts.filter(p => p.kind === 'miss').map(p => p.text), ['[값]', '데이터 없음'])
  assert.deepEqual(highlightParts(''), [])
  assert.deepEqual(highlightParts(null), [])
})

test('reorder moves a block before or after a target and ignores bad ids', () => {
  const b = ['a', 'b', 'c', 'd'].map(id => ({ id }))
  assert.deepEqual(reorder(b, 'a', 'c', true).map(x => x.id), ['b', 'c', 'a', 'd'])
  assert.deepEqual(reorder(b, 'd', 'a', false).map(x => x.id), ['d', 'a', 'b', 'c'])
  assert.deepEqual(reorder(b, 'b', 'b').map(x => x.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(reorder(b, 'z', 'a').map(x => x.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(reorder(b, 'a', 'z').map(x => x.id), ['a', 'b', 'c', 'd'])
  assert.equal(b.length, 4)                                                        // 원본은 바뀌지 않는다
})

test('layout width is clamped to 15..100', () => {
  assert.equal(layoutWidth({}), 100)
  assert.equal(layoutWidth({ layout: { w: 50.4 } }), 50)
  assert.equal(layoutWidth({ layout: { w: 3 } }), 15)
  assert.equal(layoutWidth({ layout: { w: 400 } }), 100)
  assert.equal(layoutWidth({ layout: { w: 'x' } }), 100)
})

test('style css only accepts known safe values', () => {
  assert.deepEqual(styleCss({}), {})
  const css = styleCss({ style: { family: 'serif', size: 12, color: '#1d6ae5', bold: true, italic: true, underline: true, strike: true, case: 'uppercase', align: 'center', lh: '1.5', ls: 1 } })
  assert.equal(css.fontSize, '12pt'); assert.equal(css.color, '#1d6ae5'); assert.equal(css.fontWeight, '700'); assert.equal(css.textDecoration, 'underline line-through')
  assert.equal(css.textTransform, 'uppercase'); assert.equal(css.textAlign, 'center'); assert.equal(css.lineHeight, '1.5'); assert.equal(css.letterSpacing, '1px')
  const bad = styleCss({ style: { size: 99, color: 'red; background:url(x)', case: 'x', align: 'x', lh: 9, ls: 99 } })
  assert.deepEqual(bad, {})
})

test('with style merges a patch and drops empty values', () => {
  assert.deepEqual(withStyle({ style: { bold: true, size: 12 } }, { bold: false, color: '#1d6ae5' }), { size: 12, color: '#1d6ae5' })
  assert.deepEqual(withStyle({}, { size: 10 }), { size: 10 })
})

test('PDF 원본의 기준 월을 여러 표기에서 읽고, 월을 옮긴 기간을 구체적인 월로 보여 준다', () => {
  assert.deepEqual(detectOriginalMonth([{ text: '제목' }, { text: "'26.11월 전사 마감" }]), { year: 2026, month: 11 })
  assert.deepEqual(detectOriginalMonth([{ text: '2026년 11월 · 경영기획팀' }]), { year: 2026, month: 11 })
  assert.deepEqual(detectOriginalMonth([{ text: '기준 2026-11' }]), { year: 2026, month: 11 })
  assert.equal(detectOriginalMonth([{ text: '월 표기 없음' }, { text: '13월' }]), null)
  assert.deepEqual(shiftMonth({ year: 2026, month: 1 }, -2), { year: 2025, month: 11 })
  const base = { year: 2026, month: 10 }
  assert.equal(periodWhen({}, base), '2026년 10월')
  assert.equal(periodWhen({ period: { rule: 'base_offset', offset: -2 } }, base), '2026년 8월 · 기준 월 −2개월')
  assert.equal(periodWhen({ period: { rule: 'base_offset', offset: 0 } }, base), '2026년 10월')
})

test('3단계 블록 이름은 내부 번호 대신 제목·카드 이름·바로 위 제목·머리글로 알아본다', () => {
  const blocks = [
    { id: 'b1', kind: 'title', text: 'I. 사업부별 영업이익 계획 대비' },
    { id: 'b2', kind: 'table', table: { columns: 3, header_rows: 1, rows: [[{ type: 'text', text: '사업부' }, { type: 'text', text: '영업이익' }, { type: 'text', text: '판정' }], [{ type: 'text', text: '사업부1' }, { type: 'number' }, { type: 'text', text: 'Gap' }]] } },
    { id: 'b3', kind: 'numbercard', cards: [{ label: '매출', delta_label: '계획比' }] },
    { id: 'b4', kind: 'chart', title: '', chart_type: 'bar', categories: ['a', 'b'], series: [] },
    { id: 'b5', kind: 'table', table: { columns: 1, header_rows: 1, rows: [[{ type: 'text', text: '구분' }]] } },
  ]
  assert.equal(blockLabel(blocks[1], blocks, '표'), '표 · I. 사업부별 영업이익 계획 대비')
  assert.equal(blockLabel(blocks[2], blocks, '숫자 카드'), '숫자 카드 · 매출')
  assert.equal(blockLabel(blocks[3], blocks, '차트'), '차트')
  assert.equal(blockLabel(blocks[4], blocks, '표'), '표 · 구분')
  assert.equal(blockSummary(blocks[1]), '1줄 × 3칸 · 열: 사업부 · 영업이익 · 판정')
  assert.equal(blockSummary(blocks[2]), '매출 (계획比)')
  assert.equal(blockSummary(blocks[3]), '막대 · 2개 항목')
})

test('표시 번호가 있으면 2단계와 같은 번호가 3단계 블록 이름 앞에 그대로 보인다', () => {
  const blocks = [{ id: 'b2', display_number: 7, kind: 'table', table: { rows: [[{ type: 'text', text: '사업부' }]] } }]
  assert.equal(blockLabel(blocks[0], blocks, '표'), '#7 표 · 사업부')
  assert.equal(blockLabel({ id: 'x', kind: '표' }, [], '표'), '표')             // 번호가 없으면(예전 저장 틀) 접두어 없이 그대로
})

test('두 단 배치에서는 읽는 순서가 아니라 위치가 가까운 위쪽 제목을 블록 제목으로 쓰고, 가려 둔 {수치} 자리는 이름에 남기지 않는다', () => {
  const blocks = [
    { id: 'l', kind: 'title', page: 1, bbox: [40, 100, 300, 120], text: 'I. 왼쪽 표 제목' },
    { id: 'r', kind: 'title', page: 1, bbox: [400, 100, 700, 120], text: 'II. 오른쪽 차트 제목' },
    { id: 't', kind: 'table', page: 1, bbox: [40, 140, 300, 300], table: { columns: 1, header_rows: 1, rows: [[{ type: 'text', text: '구분' }]] } },
    { id: 'c', kind: 'chart', page: 1, bbox: [400, 140, 700, 300], chart_type: 'bar', categories: ['a'], series: [] },
  ]
  assert.equal(titleAbove(blocks[2], blocks), 'I. 왼쪽 표 제목')                                   // 읽는 순서상 바로 앞은 II. 이지만 위치로는 I.
  assert.equal(blockLabel(blocks[2], blocks, '표'), '표 · I. 왼쪽 표 제목')
  assert.equal(blockLabel(blocks[3], blocks, '차트'), '차트 · II. 오른쪽 차트 제목')
  assert.equal(blockSummary({ kind: 'numbercard', cards: [{ label: '소명 대상 Gap', delta_label: 'OP Gap {수치} · 수락 {수치}' }] }), '소명 대상 Gap (OP Gap · 수락)')
  assert.equal(blockSummary({ kind: 'numbercard', cards: [{ label: '매출', delta_label: '계획比 {수치}' }] }), '매출 (계획比)')
})

test('블록 자료 조건(spec)에 따라 기간 표시·조직 선택 필요 여부가 달라진다', () => {
  assert.equal(periodLabel({}), '기준 월')                                                              // 분류 없음(예전 블록) → 안전한 기본값
  assert.equal(periodLabel({ data_spec: { period: { mode: 'single' } } }), '기준 월')
  assert.equal(periodLabel({ data_spec: { period: { mode: 'compare', compare_basis: 'yoy' } } }), '기준 월 · 전년 동월 대비')
  assert.equal(periodLabel({ data_spec: { period: { mode: 'trend', trend_months: 11 } } }), '최근 11개월 추이')
  assert.equal(orgMode({}), 'company')
  assert.equal(scopeNeeded({ data_spec: { org: { mode: 'company' } } }), false)
  assert.equal(scopeNeeded({ data_spec: { org: { mode: 'select_n' } } }), true)
})

test('조직 선택은 종류마다 다른 필드를 배열 하나로 다루고, 1개 제한·상한을 지킨다', () => {
  const table = { kind: 'table', data_spec: { org: { mode: 'select_n', max_count: 2 } }, scope_orgs: ['F10'] }
  assert.deepEqual(scopeOf(table), ['F10'])
  assert.deepEqual(nextScope(table, 'F12'), ['F10', 'F12'])                     // 상한 안이면 추가
  assert.deepEqual(nextScope({ ...table, scope_orgs: ['F10', 'F12'] }, 'F13'), ['F10', 'F12'])   // 상한(2) 넘으면 그대로
  assert.deepEqual(nextScope(table, 'F10'), [])                                 // 이미 고른 건 다시 누르면 빠진다
  const card = { kind: 'numbercard', data_spec: { org: { mode: 'single' } }, scope_org: 'F10' }
  assert.deepEqual(scopeOf(card), ['F10'])
  assert.deepEqual(nextScope(card, 'F12'), ['F12'])                             // single: 새로 고르면 이전 선택을 대체
  const chart = { kind: 'chart', data_spec: { org: { mode: 'select_n' } }, scope: ['F10'] }
  assert.deepEqual(nextScope(chart, 'F12'), ['F10', 'F12'])
})

test('orgSpecIssue는 체크박스로는 못 만들지만 저장 틀이 바뀌어 생길 수 있는 어긋남을 수정 방법과 함께 알려준다', () => {
  assert.equal(orgSpecIssue({ title: '전사 요약', data_spec: { org: { mode: 'company' } }, scope_orgs: ['F10'] }),
    "'전사 요약'은 전사 범위입니다. 조직 선택을 모두 해제해 주세요.")
  assert.equal(orgSpecIssue({ title: '사업부 카드', data_spec: { org: { mode: 'single' } }, scope_orgs: ['F10', 'F12'] }),
    "'사업부 카드'은 조직을 1개만 선택할 수 있습니다. 2개 중 1개만 남겨 주세요.")
  assert.equal(orgSpecIssue({ title: '상위 변동', data_spec: { org: { mode: 'select_n', max_count: 2 } }, scope_orgs: ['F10', 'F12', 'F13'] }),
    "'상위 변동'은 최대 2개까지 선택할 수 있습니다. 1개를 빼 주세요.")
  assert.equal(orgSpecIssue({ data_spec: { org: { mode: 'select_n', max_count: 2 } }, scope_orgs: ['F10'] }), null)
  assert.equal(orgSpecIssue({}), null)
})

test('두 시점 비교가 필요한 차트는 자료 A/B를 임의로 고를 수 있고, 한쪽만 바꿔도 다른 쪽은 그대로 남는다', () => {
  const trendChart = { kind: 'chart', data_spec: { period: { mode: 'trend' } } }
  const waterfall = { kind: 'chart', data_spec: { period: { mode: 'compare', compare_basis: 'yoy' } } }
  const single = { kind: 'chart', data_spec: { period: { mode: 'single' } } }
  assert.equal(needsCompare(trendChart), true)
  assert.equal(needsCompare(waterfall), true)
  assert.equal(needsCompare(single), false)
  assert.equal(compareOf(trendChart), null)                                       // 아직 직접 고르지 않음(원문 글자로 자동 추정 중)
  const base = { year: 2026, month: 11 }
  const first = nextCompare(trendChart, 'b', { year: 2026, month: 4 }, base)
  assert.deepEqual(first, { a: { year: 2025, month: 11, scenario: 'ACTUAL' }, b: { year: 2026, month: 4, scenario: 'ACTUAL' } })
  const withCompare = { ...trendChart, compare: first }
  const second = nextCompare(withCompare, 'a', { month: 10 }, base)
  assert.deepEqual(second.a, { year: 2025, month: 10, scenario: 'ACTUAL' })
  assert.deepEqual(second.b, { year: 2026, month: 4, scenario: 'ACTUAL' })          // b 쪽은 안 바꿨으니 그대로
})

test('분석이 조직 제약을 못 정한 차트도 범주가 조직 이름이면 조직을 고를 수 있다', () => {
  assert.equal(scopeNeeded({ kind: 'chart', categories: ['사업부17', '사업부15', '사업부1', '사업부4'] }), true)
  assert.equal(scopeNeeded({ kind: 'chart', categories: ['미디어사업부', 'B2B사업부', '경영지원부문'] }), true)
  assert.equal(scopeNeeded({ kind: 'chart', chart_type: 'waterfall', categories: ['전년 동월 실적', '매출 효과', '비용 효과', '당월 실적'] }), false)   // 워터폴 단계 이름은 조직이 아니다
  assert.equal(scopeNeeded({ kind: 'chart', categories: ['1월', '2월', '3월'] }), false)
  assert.equal(scopeNeeded({ kind: 'table', data_spec: { org: { mode: 'multi' } } }), true)
})

test('보이는 글을 고쳐도 숫자 자리({수치})와의 연결이 유지된다', () => {
  const template = "경영기획팀 이상민입니다. 1차 마감 기준 '26.11월 전사 영업이익은 {수치}으로 계획 {수치}, 전월 {수치}입니다."
  const shown = "경영기획팀 이상민입니다. 1차 마감 기준 '26.10월 전사 영업이익은 1,559.0억으로 계획 +16.2억, 전월 +96.1억입니다."
  const edited = shown.replace('이상민', '신하령')
  const out = applyShownEdit(template, shown, edited)
  assert.equal(out.linked, true)
  assert.equal(out.text, template.replace('이상민', '신하령'))                          // 이름만 바뀌고 {수치}·'26.11월(원본 기준 월)은 그대로
  assert.ok(out.text.includes('{수치}') && out.text.includes("'26.11월"))
})

test('숫자를 직접 고쳤거나 위치를 정할 수 없으면 고친 글을 그대로 저장한다', () => {
  const template = '영업이익은 {수치}입니다. 영업이익은 {수치}입니다.'
  const shown = '영업이익은 10억입니다. 영업이익은 10억입니다.'
  assert.deepEqual(applyShownEdit(template, shown, '영업이익은 11억입니다. 영업이익은 10억입니다.'), { text: '영업이익은 11억입니다. 영업이익은 10억입니다.', linked: false })
  assert.equal(applyShownEdit('같은 말 같은 말 {수치}', '같은 말 같은 말 5억', '다른 말 같은 말 5억').linked, true)   // 앞뒤 글자를 늘려 한 곳을 찾는다
  assert.deepEqual(applyShownEdit('가', '가', '가'), { text: '가', linked: true })
})

test('사업부별 원인을 늘어놓는 목록도 조직 범위를 고를 수 있고, 블록 이름에 {수치} 가 새지 않는다', () => {
  const list = { kind: 'list', title: '11월 계획 Gap {수치} 구성', items: [{ text: '신규 회선 계약·재제출 반영 (F10 +0.4, F37 +0.5)' }] }
  assert.equal(scopeNeeded(list), true)
  assert.equal(scopeNeeded({ kind: 'list', items: [{ text: '일반 설명 문장' }] }), false)
  assert.equal(blockLabel({ ...list, title: '' , items: [{ text: '11월 계획 Gap {수치} 구성' }] }, [], '목록'), '목록 · 11월 계획 Gap 구성')
})

test('두 시점 비교 차트와 단계 이름이 남은 막대는 조직 선택과 블록 자신의 달 선택을 연다', () => {
  const trend = { kind: 'chart', chart_type: 'line', categories: ['1월', '2월'], data_spec: { period: { mode: 'trend' } } }
  assert.equal(scopeNeeded(trend), true); assert.equal(needsCompare(trend), true)
  const bar = { kind: 'chart', chart_type: 'bar', categories: ['전년 동월 실적', '매출 효과', '비용 효과', '당월 실적'] }
  assert.equal(stepsLikeChart(bar), true); assert.equal(needsCompare(bar), true); assert.equal(scopeNeeded(bar), true)
  assert.equal(stepsLikeChart({ ...bar, chart_type: 'waterfall' }), false)          // 워터폴이면 단계 그대로
  assert.equal(needsCompare({ kind: 'chart', chart_type: 'bar', categories: ['매출', '영업비용'] }), false)
})

test('자료 A/B 추천값은 비교 기준에서 만들어 두 칸이 같은 달로 보이지 않는다', async () => {
  const { defaultCompare, effectiveCompare, nextCompare } = await import('./report-studio.js')
  const base = { year: 2026, month: 9 }
  const yoy = { kind: 'chart', data_spec: { period: { mode: 'compare', compare_basis: 'yoy' } } }
  assert.deepEqual(defaultCompare(yoy, base), { a: { year: 2025, month: 9, scenario: 'ACTUAL' }, b: { year: 2026, month: 9, scenario: 'ACTUAL' } })
  const trend = { kind: 'chart', data_spec: { period: { mode: 'trend', trend_months: 11 } } }
  assert.equal(defaultCompare(trend, base).a.year, 2025)                                  // 월별 추이는 기본이 YoY
  const plan = { kind: 'chart', data_spec: { period: { mode: 'compare', compare_basis: 'plan' } } }
  assert.equal(defaultCompare(plan, base).a.scenario, 'PLAN')
  assert.equal(defaultCompare({ ...yoy, data_spec: { period: { mode: 'compare', compare_basis: 'mom' } } }, { year: 2026, month: 1 }).a.month, 12)   // 연 경계
  // 한 칸만 바꿔도 다른 칸은 보이던 추천값을 그대로 유지한다
  const next = nextCompare(yoy, 'b', { month: 4 }, base)
  assert.deepEqual(next.a, { year: 2025, month: 9, scenario: 'ACTUAL' })
  assert.deepEqual(next.b, { year: 2026, month: 4, scenario: 'ACTUAL' })
  assert.equal(effectiveCompare({ ...yoy, compare: next }, base).b.month, 4)
})

test('이 블록만 고정한 기간은 목록에 연·월로 보인다', async () => {
  const { periodLabel } = await import('./report-studio.js')
  assert.equal(periodLabel({ kind: 'chart', period: { rule: 'fixed', year: 2026, month: 5 } }), '2026년 5월 · 이 블록만')
})

test('블록이 실제로 읽는 달: 기준 월 따라가기·이동·고정', async () => {
  const { blockYearMonth } = await import('./report-studio.js')
  const base = { year: 2026, month: 10 }
  assert.deepEqual(blockYearMonth({ kind: 'list' }, base), { year: 2026, month: 10 })
  assert.deepEqual(blockYearMonth({ period: { rule: 'base_offset', offset: -1 } }, base), { year: 2026, month: 9 })
  assert.deepEqual(blockYearMonth({ period: { rule: 'fixed', year: 2025, month: 12 } }, base), { year: 2025, month: 12 })
  assert.deepEqual(blockYearMonth({ period: { rule: 'base_offset', offset: -10 } }, base), { year: 2025, month: 12 })
})

test('단일 조직 카드의 빈 선택은 전사 조회로 통과하지 않는다',()=>{
 const card={kind:'numbercard',title:'미디어사업부 매출',data_spec:{org:{mode:'single',min_count:1,max_count:1}},scope_orgs:[]}
 assert.match(orgSpecIssue(card),/1개 선택/)
 assert.equal(orgSpecIssue({...card,scope_orgs:['F12']}),null)
 assert.match(orgSpecIssue({kind:'chart',data_spec:{org:{mode:'select_n',min_count:2}},scope:['F12']}),/최소 2개/)
 assert.equal(orgSpecIssue({kind:'numbercard',data_spec:{org:{mode:'company'}},scope_orgs:[]}),null)
})
