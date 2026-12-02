import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregate, changeRate, compareRows, comparisonOptions, describeChanges, masterComparable, monthFromCompany, monthFromDivision, periodLabel, periodMonths, resolveTarget, sideLabel } from './pnl-reference.js'

const month = (status, revenue, cost, op, plan = {}) => ({ status, values: {
  REVENUE: { actual: revenue, plan: plan.revenue ?? null }, COST: { actual: cost, plan: plan.cost ?? null }, OP: { actual: op, plan: plan.op ?? null } } })

test('기간 단위별 빠른 비교 목록과 버전 비교 가능 여부', () => {
  assert.deepEqual(comparisonOptions('MONTH').map(o => o.label), ['같은 기간 계획', '전월 실적', '전년 동월 실적', '직접 선택', '마스터 버전 비교'])
  assert.deepEqual(comparisonOptions('QUARTER').map(o => o.label), ['같은 기간 계획', '전분기 실적', '전년 동분기 실적', '직접 선택', '마스터 버전 비교'])
  assert.deepEqual(comparisonOptions('YEAR').map(o => o.label), ['같은 연도 계획', '전년 실적', '직접 선택', '마스터 버전 비교'])
  assert.equal(masterComparable('MONTH'), true)
  assert.equal(masterComparable('QUARTER'), false)
  assert.equal(masterComparable('YEAR'), false)   // 연간 계획 master를 연간 실적 master로 취급하지 않는다
})

test('기간의 월과 이름', () => {
  assert.deepEqual(periodMonths('MONTH', 11), [11])
  assert.deepEqual(periodMonths('QUARTER', 3), [7, 8, 9])
  assert.equal(periodMonths('YEAR', 1).length, 12)
  assert.equal(periodLabel('QUARTER', 2026, 3), '2026년 3분기')
  assert.equal(sideLabel('MONTH', 2026, 10, 'ACTUAL'), '2026년 10월 확정 실적')
  assert.equal(sideLabel('YEAR', 2026, 1, 'PLAN'), '2026년 확정 계획')
  assert.equal(sideLabel('MONTH', 2026, 8, 'ACTUAL', 'master_ver8.01'), '2026년 8월 master_ver8.01 실적')
})

test('빠른 비교는 같은 단위의 이전 기간·전년·계획으로 바뀐다', () => {
  assert.deepEqual(resolveTarget('PREVIOUS', { grain: 'MONTH', year: 2026, period: 1 }), { year: 2025, period: 12, kind: 'ACTUAL' })
  assert.deepEqual(resolveTarget('PREVIOUS', { grain: 'QUARTER', year: 2026, period: 1 }), { year: 2025, period: 4, kind: 'ACTUAL' })
  assert.deepEqual(resolveTarget('LAST_YEAR', { grain: 'QUARTER', year: 2026, period: 3 }), { year: 2025, period: 3, kind: 'ACTUAL' })
  assert.deepEqual(resolveTarget('PLAN', { grain: 'YEAR', year: 2026, period: 1 }), { year: 2026, period: 1, kind: 'PLAN' })
  assert.deepEqual(resolveTarget('CUSTOM', { grain: 'YEAR', year: 2026, period: 1 }, { year: '2024', period: '7', kind: 'PLAN' }), { year: 2024, period: 1, kind: 'PLAN' })
  assert.equal(resolveTarget('MASTER', { grain: 'MONTH', year: 2026, period: 8 }), null)
})

test('전사 응답의 계획은 실적 − 계획 대비 차액으로 정확히 되돌린다', () => {
  const data = monthFromCompany({ dataStatus: 'CONFIRMED', kpis: [
    { key: 'REVENUE', actual: '1048229075000', vsPlanAmount: '2569834000' },
    { key: 'COST', actual: '892540320000', vsPlanAmount: null },
    { key: 'OP', actual: '155688755000', vsPlanAmount: '-1.5' }] })
  assert.equal(data.values.REVENUE.plan, '1045659241000')
  assert.equal(data.values.COST.plan, null)                 // 계획이 없으면 만들지 않는다
  assert.equal(data.values.OP.plan, '155688755001.5')
  assert.equal(monthFromDivision({ dataStatus: 'CONFIRMED', included: false, values: [] }).status, 'NONE')
})

test('합산은 확정 월이 모두 있을 때만 하고 누락을 0으로 채우지 않는다', () => {
  const ok = aggregate([{ month: 7, data: month('CONFIRMED', '100', '60', '40') }, { month: 8, data: month('CONFIRMED', '0.5', '1', '-0.5') }], 'ACTUAL')
  assert.deepEqual(ok.values, { REVENUE: '100.5', COST: '61', OP: '39.5' })
  const partial = aggregate([{ month: 10, data: month('CONFIRMED', '1', '1', '0') }, { month: 11, data: month('PROVISIONAL', '1', '1', '0') }, { month: 12, data: month('NONE', null, null, null) }], 'ACTUAL')
  assert.deepEqual(partial, { missing: [11, 12], none: false })   // 잠정(추정 포함)은 확정 실적이 아니다
  const plan = aggregate([{ month: 1, data: month('CONFIRMED', '1', '1', '0', { revenue: '2', cost: '1', op: '1' }) }], 'PLAN')
  assert.deepEqual(plan.values, { REVENUE: '2', COST: '1', OP: '1' })
  assert.equal(aggregate([{ month: 1, data: month('CONFIRMED', '1', '1', '0') }], 'PLAN').none, true)
})

test('차액·차이율은 백엔드 규칙(기준 − 비교, |비교| 기준, HALF_UP 1자리)과 같다', () => {
  assert.equal(changeRate('105', '100'), '5.0')
  assert.equal(changeRate('-110', '-100'), '-10.0')             // 음수 비교값은 절댓값으로 나눈다
  assert.equal(changeRate('100.05', '100'), '0.1')              // 0.05 → 반올림
  assert.equal(changeRate('99.95', '100'), '-0.1')
  assert.equal(changeRate('99.99', '100'), '0.0')               // -0.01 → 0.0 (음수 0 표시 없음)
  assert.equal(changeRate('5', '0'), null)
  assert.equal(changeRate(null, '1'), null)
  const rows = compareRows({ REVENUE: '120', COST: '80', OP: '40' }, { REVENUE: '100', COST: '90', OP: '10' })
  assert.deepEqual(rows.map(r => [r.diff, r.rate]), [['20', '20.0'], ['-10', '-11.1'], ['30', '300.0']])
})

test('주요 변동 문장은 표 숫자만으로 만든다', () => {
  const money = value => value
  const lines = describeChanges(compareRows({ REVENUE: '120', COST: '110', OP: '10' }, { REVENUE: '100', COST: '80', OP: '20' }), money, '2026년 10월 확정 실적')
  assert.equal(lines[0], '2026년 10월 확정 실적과 비교하면 영업이익은 10억원 줄었습니다(-50.0%).')
  assert.equal(lines[1], '매출은 20억원 늘었습니다(+20.0%). 영업비용은 30억원 늘었습니다(+37.5%).')
  assert.equal(lines[2], '영업비용 증가액이 매출 증가액보다 커서 영업이익이 줄었습니다.')
  assert.deepEqual(describeChanges(compareRows({ REVENUE: '1', COST: '1', OP: '0' }, null), money, 'x'), [])
  const mixed = describeChanges(compareRows({ REVENUE: '90', COST: '85', OP: '5' }, { REVENUE: '100', COST: '80', OP: '20' }), money, 'x')
  assert.equal(mixed[2], '매출은 줄고 영업비용은 늘어 영업이익이 줄었습니다.')
  const costFlat = describeChanges(compareRows({ REVENUE: '100.4', COST: '80', OP: '20.4' }, { REVENUE: '100', COST: '80', OP: '20' }), money, 'x')
  assert.equal(costFlat[1], '매출은 0.4억원 늘었습니다(+0.4%). 영업비용은 변동이 없습니다.')
  assert.equal(costFlat[2], '영업비용 변동 없이 매출이 늘어 영업이익이 늘었습니다.')
  const tiny = describeChanges(compareRows({ REVENUE: '100.01', COST: '80', OP: '20.01' }, { REVENUE: '100', COST: '80', OP: '20' }), money, 'x')
  assert.match(tiny[1], /\(0\.0%\)/)                            // 반올림해 0.0%면 +를 붙이지 않는다(표와 같은 표기)
})
