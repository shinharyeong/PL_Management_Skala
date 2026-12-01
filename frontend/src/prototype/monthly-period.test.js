import test from 'node:test'
import assert from 'node:assert/strict'
import { monthlyPeriodOptions, pickMonthlyRequest, samePeriod } from './monthly-period.js'

const rows = [{ id: 'oct', year: 2026, month: 10 }, { id: 'nov', year: 2026, month: 11 }]

test('이번 달 요청이 있으면 그 요청을 연다', () => {
  assert.equal(pickMonthlyRequest(rows, null, { year: 2026, month: 11 })?.id, 'nov')
})

test('달이 바뀌어 이번 달 요청이 없으면 가장 최근 이전 요청을 이어서 연다', () => {
  assert.equal(pickMonthlyRequest(rows, null, { year: 2026, month: 12 })?.id, 'nov')
})

test('새해로 넘어가도 지난해 12월 요청을 이어서 연다', () => {
  const withDec = [...rows, { id: 'dec', year: 2026, month: 12 }]
  assert.equal(pickMonthlyRequest(withDec, null, { year: 2027, month: 1 })?.id, 'dec')
})

test('고른 기간을 우선하고, 그 기간에 요청이 없으면 null', () => {
  assert.equal(pickMonthlyRequest(rows, { year: 2026, month: 10 }, { year: 2026, month: 12 })?.id, 'oct')
  assert.equal(pickMonthlyRequest(rows, { year: 2026, month: 12 }, { year: 2026, month: 12 }), null)
})

test('미래 요청만 있으면 고르지 않는다', () => {
  assert.equal(pickMonthlyRequest([{ id: 'jan', year: 2027, month: 1 }], null, { year: 2026, month: 12 }), null)
})

test('기간 선택지는 요청한 달과 이번 달을 최신 순으로 보여 준다', () => {
  assert.deepEqual(monthlyPeriodOptions(rows, { year: 2026, month: 12 }), [
    { year: 2026, month: 12, requested: false },
    { year: 2026, month: 11, requested: true },
    { year: 2026, month: 10, requested: true },
  ])
})

test('samePeriod는 연·월이 같을 때만 참', () => {
  assert.equal(samePeriod({ year: 2026, month: 11 }, { year: '2026', month: '11' }), true)
  assert.equal(samePeriod({ year: 2026, month: 11 }, null), false)
})
