import assert from 'node:assert/strict'
import test from 'node:test'
import { formatEok, impactText, reasonChipClass, sheetChipClass, visibleReasonChips, visibleRows } from './format.js'

test('금액은 서식만 바꾸고 부호를 지킨다', () => {
  assert.equal(formatEok('600000000', { sign: true }), '+6억')
  assert.equal(formatEok('-250000000'), '-2.5억')
  assert.equal(formatEok('0'), '0')
  assert.equal(formatEok('30000000'), '3,000만원')
  assert.equal(formatEok(null), '—')
  assert.equal(formatEok('abc'), '—')
})

test('목록 카드 금액은 종류별 표기를 쓰고 모르는 종류는 금액만 보여 준다', () => {
  assert.equal(impactText({ kind: 'MONTHLY', amountWon: '600000000' }), '월 +6억')
  assert.equal(impactText({ kind: 'DEFERRED', amountWon: '900000000' }), '이연 9억')
  assert.equal(impactText({ kind: 'OTHER', amountWon: '100000000' }), '+1억')
  assert.equal(impactText(null), '')
})

test('칩은 보고서 분류 4종만 그리고 서버 목록 그대로 쓴다(없으면 칩 없음)', () => {
  assert.equal(visibleReasonChips([]).length, 0)
  assert.equal(visibleReasonChips(undefined).length, 0)
  assert.deepEqual(visibleReasonChips([{ type: 'DEFERRAL', label: '이연 효과' }]).map(c => c.label), ['이연 효과'])
  assert.equal(visibleReasonChips([{ type: 'DEFERRAL', label: '이연 효과' }, { type: 'TEMPORARY', label: '일시적 효과' }]).length, 2)
  assert.equal(visibleReasonChips([{ type: 'UNKNOWN', label: '기타' }, { type: 'DEFERRAL' }]).length, 0)
  assert.equal(reasonChipClass('RECURRING'), 'chip-recurring'); assert.equal(reasonChipClass('DEFERRAL'), 'chip-deferral')
  assert.equal(reasonChipClass('TEMPORARY'), 'chip-temporary'); assert.equal(reasonChipClass('OTHER'), 'chip-other'); assert.equal(reasonChipClass('X'), '')
})

test('월간 시트 칩은 모르는 종류도 기본 모양으로 그린다', () => {
  assert.equal(sheetChipClass('REPEAT'), 'ai-chip-repeat'); assert.equal(sheetChipClass('PROMISE'), 'ai-chip-promise'); assert.equal(sheetChipClass('NEW'), 'ai-chip-default')
})

test('접힌 상위 항목 아래 행만 숨기고 형제 항목은 남긴다', () => {
  const rows = [{ id: 'a', level: 0 }, { id: 'b', level: 1 }, { id: 'c', level: 2 }, { id: 'd', level: 3 }, { id: 'e', level: 1 }, { id: 'f', level: 3 }]
  assert.deepEqual(visibleRows(rows, new Set()).map(r => r.id), ['a', 'b', 'c', 'd', 'e', 'f'])
  assert.deepEqual(visibleRows(rows, new Set(['b'])).map(r => r.id), ['a', 'b', 'e', 'f'])
  assert.deepEqual(visibleRows(rows, new Set(['a'])).map(r => r.id), ['a'])
  assert.deepEqual(visibleRows(undefined, new Set()), [])
})
