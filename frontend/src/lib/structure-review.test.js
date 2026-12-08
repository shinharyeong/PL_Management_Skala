import assert from 'node:assert/strict'
import test from 'node:test'
import { blockPlainText, boxStyle, changeKind, chartShapeChoices, chartTypeOf, kindChoices, shapeOf, listRows, numberBlocks, pageSizes, reviewCount, reviewReasons, tableView, tidyNotes } from './structure-review.js'

const definition = { extraction: { pages: [{ no: 1, width: 842, height: 595 }, { no: 2, width: 0, height: 595 }, { no: 'x', width: 1, height: 1 }] } }

test('page sizes keep only valid pages from the analysis result', () => {
  assert.deepEqual(pageSizes(definition), { 1: { width: 842, height: 595 } })
  assert.deepEqual(pageSizes({}), {})
  assert.deepEqual(pageSizes(null), {})
})

test('box position is a percentage of the page size and is clamped to the page', () => {
  const sizes = pageSizes(definition)
  const style = boxStyle({ page: 1, bbox: [84.2, 59.5, 421, 297.5] }, sizes)
  assert.deepEqual(style, { left: '10.000%', top: '10.000%', width: '40.000%', height: '40.000%' })
  const wide = boxStyle({ page: 1, bbox: [-20, 0, 900, 595] }, sizes)
  assert.equal(wide.left, '0.000%')
  assert.equal(wide.width, '100.000%')
})

test('no box is drawn when position information is missing or broken', () => {
  const sizes = pageSizes(definition)
  assert.equal(boxStyle({ page: 1 }, sizes), null)
  assert.equal(boxStyle({ page: 1, bbox: [1, 2, 3] }, sizes), null)
  assert.equal(boxStyle({ page: 1, bbox: [10, 10, 5, 50] }, sizes), null)
  assert.equal(boxStyle({ page: 1, bbox: [1, 2, NaN, 4] }, sizes), null)
  assert.equal(boxStyle({ page: 3, bbox: [1, 2, 30, 40] }, sizes), null)
  assert.equal(boxStyle({ page: 1, bbox: [1, 2, 30, 40] }, {}), null)
})

test('review reasons carry label, text and help; unknown codes fall back to the code', () => {
  const reasons = reviewReasons({ needs_review: [{ code: 'header_ambiguous', reason: '병합 범위를 모릅니다' }, { code: 'brand_new_code', reason: 'x' }, null] })
  assert.equal(reasons.length, 3)
  assert.equal(reasons[0].label, '표 머리 병합 확인')
  assert.match(reasons[0].help, /병합/)
  assert.equal(reasons[1].label, 'brand_new_code')
  assert.equal(reasons[1].help, '')
  assert.deepEqual(reviewReasons({}), [])
  assert.equal(reviewCount([{ needs_review: [{}] }, { needs_review: [] }, {}]), 1)
})

test('tidy notes show the rule names and keep unknown keys', () => {
  assert.deepEqual(tidyNotes({ tidy: ['tidy:chart', 'tidy:future'] }), ['막대·이름·눈금을 한 차트로 묶음', 'tidy:future'])
  assert.deepEqual(tidyNotes({}), [])
})

test('merged table headers are shown with colspan and rowspan, numbers are hidden', () => {
  const block = {
    kind: 'table',
    table: {
      header_rows: 2, number_cells: 2,
      header_cells: [[{ j: 0, text: '사업부', rowspan: 2 }, { j: 1, text: '영업이익', colspan: 2 }], [{ j: 0, text: '사업부', hide: true }, { j: 1, text: '계획' }, { j: 2, text: '실적' }]],
      rows: [[{ type: 'text', text: '사업부' }, { type: 'text', text: '영업이익' }, { type: 'text', text: '' }], [{ type: 'text', text: '' }, { type: 'text', text: '계획' }, { type: 'text', text: '실적' }], [{ type: 'text', text: '사업부1' }, { type: 'number' }, { type: 'number' }]],
    },
  }
  const view = tableView(block)
  assert.deepEqual(view.head[0], [{ text: '사업부', colspan: 1, rowspan: 2 }, { text: '영업이익', colspan: 2, rowspan: 1 }])
  assert.deepEqual(view.head[1], [{ text: '계획', colspan: 1, rowspan: 1 }, { text: '실적', colspan: 1, rowspan: 1 }])
  assert.deepEqual(view.body, [['사업부1', '▒', '▒']])
  const plain = tableView({ table: { header_rows: 1, rows: [[{ type: 'text', text: 'A' }], [{ type: 'number' }]] } })
  assert.deepEqual(plain.head, [[{ text: 'A', colspan: 1, rowspan: 1 }]])
  assert.deepEqual(tableView({}).body, [])
  assert.deepEqual(tableView({ table: { header_rows: 0, rows: [[{ type: 'text', text: '▲ {수치}p' }]] } }).body, [['▲ ▒p']])      // 가린 숫자 자리는 ▒
})

test('nested list items are flattened with their depth', () => {
  const rows = listRows([{ marker: '가.', text: '시기 이동', children: [{ marker: '–', text: '사업부9', children: [] }] }, { marker: '나.', text: '계약' }])
  assert.deepEqual(rows, [{ depth: 0, marker: '가.', text: '시기 이동' }, { depth: 1, marker: '–', text: '사업부9' }, { depth: 0, marker: '나.', text: '계약' }])
  assert.deepEqual(listRows(undefined), [])
})

test('kind choices offer every kind whatever the current one is', () => {
  const all = ['title', 'paragraph', 'list', 'table', 'chart', 'numbercard', 'footnote', 'image', 'other']
  assert.deepEqual(kindChoices({ kind: 'paragraph' }).map(c => c.value), all)
  assert.deepEqual(kindChoices({ kind: 'table' }).map(c => c.value), all)
  assert.deepEqual(kindChoices({ kind: 'chart' }).map(c => c.label), ['제목', '문장', '목록', '표', '차트', '핵심 지표 카드', '주석 & 각주', '이미지', '기타'])
})

test('changing the kind keeps id/number/position and replaces data conditions that belong to the old kind', () => {
  const title = { kind: 'paragraph', text: '제목 같은 문장' }
  assert.equal(changeKind(title, 'title'), true)
  assert.equal(title.kind, 'title'); assert.equal(title.text, '제목 같은 문장'); assert.equal(title.level, 2)
  const table = { id: 'b8', n: 8, page: 1, bbox: [1, 2, 3, 4], kind: 'table', scope_orgs: ['F10'], extra_cols: ['계획'], table: { rows: [[{ type: 'text', text: '구분' }, { type: 'text', text: '매출' }]], header_rows: 1 } }
  assert.equal(changeKind(table, 'chart'), true)
  assert.deepEqual([table.id, table.n, table.page, table.bbox], ['b8', 8, 1, [1, 2, 3, 4]])
  assert.equal(table.scope_orgs, undefined); assert.equal(table.extra_cols, undefined); assert.equal(table.table, undefined)   // 표의 행·열 설정으로 차트를 조회하지 않는다
  assert.deepEqual(table.categories, []); assert.ok(table.needs_review.some(f => f.code === 'kind_changed'))              // 다시 확인할 사유
  assert.equal(changeKind(table, 'table'), true)
  assert.equal(table.table.rows[0][1].text, '매출')                                                                          // 돌아오면 이전 표 내용이 그대로
  const chart = { kind: 'chart', categories: ['사업부1', '사업부2'], series: ['계획', '실적'], chart_type: 'bar', scope: ['F10'], title: '차트' }
  changeKind(chart, 'table'); assert.equal(chart.scope, undefined); assert.equal(chart.categories, undefined)               // 이전 차트의 범주가 남지 않는다
  changeKind(chart, 'chart'); assert.deepEqual(chart.categories, ['사업부1', '사업부2']); assert.deepEqual(chart.scope, ['F10'])
  const img = { kind: 'paragraph', text: '로고' }
  changeKind(img, 'image'); assert.equal(img.kind, 'image'); assert.ok(!(img.needs_review || []).some(f => f.code === 'kind_changed'))
  const other = { kind: 'paragraph', text: '?' }
  changeKind(other, 'other'); assert.ok(other.needs_review.some(f => f.code === 'unclassified'))
  assert.equal(changeKind({ kind: 'title', text: 'x' }, 'title'), false)
  assert.equal(changeKind({ kind: 'paragraph', text: 'x' }, 'nope'), false)
  assert.equal(changeKind(null, 'title'), false)
})

test('chart shapes: every shape is listed and unsupported ones are disabled with a reason', () => {
  const choices = chartShapeChoices({ kind: 'chart', categories: ['a', 'b'], series: ['계획'] })
  assert.deepEqual(choices.map(c => c.label), ['막대', '묶은 막대', '누적 막대', '선', '워터폴', '원·도넛', '복합'])
  const by = Object.fromEntries(choices.map(c => [c.value, c]))
  assert.equal(by.bar.disabled, false); assert.equal(by.line.disabled, false); assert.equal(by.donut.disabled, false)
  assert.equal(by.grouped.disabled, true); assert.match(by.grouped.reason, /계열/)
  assert.equal(by.waterfall.disabled, true); assert.match(by.waterfall.reason, /3개/)
  assert.equal(by.stacked.disabled, true); assert.equal(by.combo.disabled, true)
  const rich = Object.fromEntries(chartShapeChoices({ kind: 'chart', categories: ['시작', '효과', '끝'], series: ['계획', '실적'] }).map(c => [c.value, c]))
  assert.equal(rich.grouped.disabled, false); assert.equal(rich.waterfall.disabled, false)
  assert.equal(chartTypeOf('grouped'), 'bar'); assert.equal(shapeOf({ chart_type: 'bar', series: ['a', 'b'] }), 'grouped'); assert.equal(shapeOf({ chart_type: 'line' }), 'line')
})

test('plain text of data blocks joins their visible words', () => {
  assert.equal(blockPlainText({ kind: 'list', items: [{ text: 'a', children: [{ text: 'b' }] }] }), 'a b')
  assert.equal(blockPlainText({ kind: 'chart', title: '추이', categories: ['6월', '7월'], series: ['영업이익'] }), '추이 6월 7월 영업이익')
  assert.equal(blockPlainText({ kind: 'numbercard', cards: [{ label: '매출' }, { label: '비용' }] }), '매출 비용')
})

test('block numbers are assigned once, kept across moves, and new blocks always get a fresh number', () => {
  const def = { blocks: [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }] }
  numberBlocks(def)
  assert.deepEqual(def.blocks.map(b => b.display_number), [1, 2, 3])
  const [first, , third] = def.blocks
  def.blocks = [third, first, def.blocks[1]]                 // 순서만 바꿈(이동) — 번호는 그대로 따라가야 한다
  numberBlocks(def)
  assert.deepEqual(def.blocks.map(b => ({ id: b.id, n: b.display_number })), [{ id: 'b3', n: 3 }, { id: 'b1', n: 1 }, { id: 'b2', n: 2 }])
  def.blocks.push({ id: 'b4' })                               // 새 블록은 기존 번호와 안 겹치는 새 번호를 받는다
  numberBlocks(def)
  assert.equal(def.blocks.at(-1).display_number, 4)
  def.blocks.splice(1, 1)                                     // b1 제거 후에도 남은 번호를 재사용하지 않는다
  def.blocks.push({ id: 'b5' })
  numberBlocks(def)
  assert.equal(def.blocks.at(-1).display_number, 5)
  assert.deepEqual(numberBlocks({ blocks: [] }).blocks, [])
})
