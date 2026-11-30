import test from 'node:test'
import assert from 'node:assert/strict'
import { formatMoney, formatRoundedMoney } from './decimal-display.js'

/** 보고서 표시의 반올림과 원 금액의 정밀 표시를 분리하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('executive figures round only their display and retain exact source formatting', function displayOnlyRounding() {
  const raw = '146092115000'
  assert.equal(formatRoundedMoney(raw), '1,460.92')
  assert.equal(formatMoney(raw, 'HUNDRED_MILLION'), '1,460.92115')
  assert.equal(formatMoney(raw, 'KRW'), '146,092,115,000')
  assert.equal(formatRoundedMoney('100000000000'), '1,000.00')
  assert.equal(formatRoundedMoney('900719925474099312345.000000'), '9,007,199,254,740.99')
})

/** 십진 경계·음수·영·결측에서 부동소수점 오류나 음수 영을 만들지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 메모리만 사용.
 */
test('rounding handles exact positive and negative ties and missing values', function roundingBoundaries() {
  assert.equal(formatRoundedMoney('1499999.999999'), '0.01')
  assert.equal(formatRoundedMoney('1500000'), '0.02')
  assert.equal(formatRoundedMoney('-1500000'), '-0.02')
  assert.equal(formatRoundedMoney('-499999.999999'), '0.00')
  assert.equal(formatRoundedMoney('0'), '0.00')
  assert.equal(formatRoundedMoney(null), '—')
  assert.equal(formatRoundedMoney('1e8'), '—')
  assert.equal(formatRoundedMoney('100', 'UNKNOWN'), '—')
  assert.equal(formatRoundedMoney('100', 'KRW', -1), '—')
})
