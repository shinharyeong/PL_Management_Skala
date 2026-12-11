import assert from 'node:assert/strict'
import test from 'node:test'
import { formatEok, reasonChipClass, sheetChipClass} from './format.js'

test('금액은 서식만 바꾸고 부호를 지킨다', () => {
  assert.equal(formatEok('600000000', { sign: true }), '+6억')
  assert.equal(formatEok('-250000000'), '-2.5억')
  assert.equal(formatEok('0'), '0')
  assert.equal(formatEok('30000000'), '3,000만원')
  assert.equal(formatEok(null), '—')
  assert.equal(formatEok('abc'), '—')
})

test('칩은 보고서 분류 4종만 그리고 서버 목록 그대로 쓴다(없으면 칩 없음)', () => {
  assert.equal(reasonChipClass('RECURRING'), 'chip-recurring'); assert.equal(reasonChipClass('DEFERRAL'), 'chip-deferral')
  assert.equal(reasonChipClass('TEMPORARY'), 'chip-temporary'); assert.equal(reasonChipClass('OTHER'), 'chip-other'); assert.equal(reasonChipClass('X'), '')
})

test('월간 시트 칩은 모르는 종류도 기본 모양으로 그린다', () => {
  assert.equal(sheetChipClass('REPEAT'), 'ai-chip-repeat'); assert.equal(sheetChipClass('PROMISE'), 'ai-chip-promise'); assert.equal(sheetChipClass('NEW'), 'ai-chip-default')
})
