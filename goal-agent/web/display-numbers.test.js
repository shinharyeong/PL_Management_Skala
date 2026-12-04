import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCompactNumber, displayCompactFact, displayFactText } from './display-numbers.js';

/**
 * 큰 십진 금액과 반올림 경계를 문자열 정밀도로 판정하는지 확인한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 반올림 또는 부호가 틀린 경우. Side Effects: 없음.
 */
function integerRoundingPreservesPrecision() {
  assert.equal(formatCompactNumber('9007199254740993.499999999999999999', { unit: '억 원' }), '약 9,007,199,254,740,993억 원');
  assert.equal(formatCompactNumber('9007199254740993.500000000000000000', { unit: '억 원' }), '약 9,007,199,254,740,994억 원');
  assert.equal(formatCompactNumber('-2.5', { unit: '억 원' }), '약 −3억 원');
  assert.equal(formatCompactNumber('2.5', { unit: '억 원', signed: true }), '약 +3억 원');
  assert.equal(formatCompactNumber('30.0000', { unit: '억 원' }), '30억 원');
  assert.equal(formatCompactNumber(1800000000n, { unit: '억 원', scale: 8 }), '18억 원');
  assert.equal(formatCompactNumber('149999999.9999999999', { unit: '억 원', scale: 8 }), '약 1억 원');
  assert.equal(formatCompactNumber('150000000.0000000000', { unit: '억 원', scale: 8 }), '약 2억 원');
}
test('소수는 정수로 표시하고 큰 금액·반올림 경계의 정밀도는 잃지 않는다', integerRoundingPreservesPrecision);

/**
 * 작은 실제 값·0·미확인이 같은 표시로 합쳐지지 않는지 확인한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 비영 값 또는 결측이 0으로 표시된 경우. Side Effects: 없음.
 */
function smallAmountsKeepTheirDirection() {
  assert.equal(formatCompactNumber('0.4', { unit: '억 원' }), '1억 원 미만');
  assert.equal(formatCompactNumber('-0.4', { unit: '억 원' }), '1억 원 미만 감소');
  assert.equal(formatCompactNumber('0.4', { unit: '억 원', signed: true }), '1억 원 미만 증가');
  assert.equal(formatCompactNumber('1', { unit: '억 원', scale: 8 }), '1억 원 미만');
  assert.equal(formatCompactNumber('-0.0001', { unit: '%' }), '1% 미만 감소');
  assert.equal(formatCompactNumber('0.999999999999999999', { unit: '억 원' }), '1억 원 미만');
  assert.equal(formatCompactNumber('-0.000', { unit: '억 원', signed: true }), '0억 원');
  assert.equal(formatCompactNumber(null, { unit: '억 원' }), '—');
  assert.equal(formatCompactNumber('0.4'), '0 초과 1 미만');
  assert.equal(formatCompactNumber('-0.4'), '−1 초과 0 미만');
}
test('1단위 미만의 비영 값과 부호를 보존하고 0·미확인을 분리한다', smallAmountsKeepTheirDirection);

/**
 * 숫자 형식과 단위 전환 자릿수가 불명확한 입력을 표시하지 않는지 확인한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 잘못된 입력이 금액으로 표시된 경우. Side Effects: 없음.
 */
function unsafeInputsAreUnknown() {
  for (const value of [undefined, '', 'NaN', 'Infinity', '1e8', '1,000', ' 12 ', true, {}, Number.MAX_SAFE_INTEGER + 1, 0.1, NaN]) {
    assert.equal(formatCompactNumber(value), '—');
  }
  for (const scale of [-1, 1.5, 19, NaN, '8']) assert.equal(formatCompactNumber('123', { scale }), '—');
  assert.equal(formatCompactNumber(12, { unit: '%' }), '12%');
}
test('안전하지 않은 number와 불명확한 입력은 미확인으로 남긴다', unsafeInputsAreUnknown);

/**
 * 구조화된 금융 사실만 정수로 표시하며 원본과 비금융 단위를 보존한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 단위 전환이나 원본 보존이 실패한 경우. Side Effects: 없음.
 */
function typedFactsRemainIntact() {
  const fact = Object.freeze({ value: '123456789.123', unit: 'WON', display: '1.23456789123억 원' });
  assert.equal(displayCompactFact(fact), '약 1억 원');
  assert.equal(fact.value, '123456789.123');
  assert.equal(fact.display, '1.23456789123억 원');
  assert.equal(displayCompactFact({ value: '-15.5', unit: 'EOK' }), '약 −16억 원');
  assert.equal(displayCompactFact({ value: '25.49', unit: 'PERCENT' }), '약 25%');
  assert.equal(displayCompactFact({ value: '0.25', unit: 'PERCENT_POINT' }), '1%p 미만');
  assert.equal(displayCompactFact({ value: '2026-09', unit: 'PERIOD', display: '2026년 9월' }), '2026년 9월');
  assert.equal(displayCompactFact({ value: '2700', unit: 'COUNT', display: '2700건' }), '2700건');
  assert.equal(displayCompactFact({ value: '1.2', display: '원문 1.2' }), '원문 1.2');
  assert.equal(displayCompactFact({ value: null, unit: 'WON', display: '이전 10억 원' }), '—');
  assert.equal(displayCompactFact(null), '—');
}
test('단위가 확인된 수치의 표시만 바꾸고 원문·원값은 유지한다', typedFactsRemainIntact);

/**
 * 답변에 인용된 실제 표시값만 요약하고 비인용 숫자·정밀한 원값을 유지한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 부분 치환·원본 변경. Side Effects: 없음.
 */
function factTextUsesExactDisplay() {
  const fact = Object.freeze({ value: '2150000000', unit: 'WON', display: '21.5억 원' });
  const facts = Object.freeze([fact, Object.freeze({ value: '25.49', unit: 'PERCENT', display: '25.49%' })]);
  assert.equal(displayFactText('차이는 21.5억 원이고 비율은 25.49%입니다. 별도 31.7억 원은 확인 전입니다.', facts), '차이는 약 22억 원이고 비율은 약 25%입니다. 별도 31.7억 원은 확인 전입니다.');
  assert.equal(displayFactText('121.5억 원, -21.5억 원, −21.5억 원, +21.5억 원, A21.5억 원, 21.5억 원0', facts), '121.5억 원, -21.5억 원, −21.5억 원, +21.5억 원, A21.5억 원, 21.5억 원0');
  assert.equal(displayFactText('25.49%p', facts), '25.49%p');
  assert.equal(displayFactText('21.50억 원', facts), '21.50억 원');
  assert.equal(fact.display, '21.5억 원');
  assert.equal(fact.value, '2150000000');
  const bare = [{ value: '21', unit: 'EOK', display: '21' }];
  assert.equal(displayFactText('121 -21 −21 +21 21.0 21년 21개 (21)', bare), '121 -21 −21 +21 21.0 21년 21개 (21억 원)');
}
test('모델 문장의 fact 표시와 완전히 일치할 때만 요약하고 부분 숫자를 거부한다', factTextUsesExactDisplay);

/**
 * 긴 표시값을 먼저 치환하고 생성된 결과를 다시 사실 문자열로 처리하지 않는다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 순차 재치환 또는 모호한 단위 적용. Side Effects: 없음.
 */
function factTextReplacementIsSinglePass() {
  const facts = [{ value: '1.6', unit: 'EOK', display: '1.6억 원' }, { value: '3', unit: 'EOK', display: '약 2억 원' }];
  assert.equal(displayFactText('1.6억 원 및 약 2억 원', facts), '약 2억 원 및 3억 원');
  const overlapping = [{ value: '25.4', unit: 'PERCENT', display: '25.4%' }, { value: '0.4', unit: 'PERCENT_POINT', display: '25.4%p' }];
  assert.equal(displayFactText('25.4%p와 25.4%', overlapping), '1%p 미만와 약 25%');
  const ambiguous = [{ value: '1.6', unit: 'EOK', display: '1.6억 원' }, { value: '3', unit: 'EOK', display: '1.6억 원' }];
  assert.equal(displayFactText('1.6억 원', ambiguous), '1.6억 원');
}
test('긴 표시값을 우선하는 단일 패스로 처리하고 모호한 중복 근거는 보존한다', factTextReplacementIsSinglePass);

/**
 * 원문 인용·코드·JSON과 근거가 없는 문자열을 표시용 숫자 처리에서 제외한다.
 * Args: 없음. Returns: 없음.
 * Raises: AssertionError: 원문 변경·근거 없는 해석. Side Effects: 없음.
 */
function factTextProtectsOriginalContent() {
  const facts = [{ value: '1.6', unit: 'EOK', display: '1.6억 원' }];
  for (const text of ['{"amount":"1.6억 원"}', '["1.6억 원"]', '"1.6억 원"', '조직 원문 “1.6억 원”', "회신 '1.6억 원'", '원문 「1.6억 원」', '```json\n{"amount":"1.6억 원"}\n```', '`1.6억 원`', '열린 인용 "1.6억 원']) {
    assert.equal(displayFactText(text, facts), text);
  }
  assert.equal(displayFactText('회신 “1.6억 원”에서 확인한 1.6억 원', facts), '회신 “1.6억 원”에서 확인한 약 2억 원');
  assert.equal(displayFactText("don't alter 1.6억 원", facts), "don't alter 약 2억 원");
  assert.equal(displayFactText('원문 1.6억 원', []), '원문 1.6억 원');
  assert.equal(displayFactText('21.5억 원', facts), '21.5억 원');
  assert.equal(displayFactText('1.6억 원', [{ value: null, unit: 'EOK', display: '1.6억 원' }]), '1.6억 원');
  assert.equal(displayFactText('1.6억 원', [{ value: '2', unit: 'COUNT', display: '1.6억 원' }]), '1.6억 원');
  assert.equal(displayFactText(undefined, facts), undefined);
}
test('인용 원문·코드·JSON·근거 없는 문자열은 그대로 유지한다', factTextProtectsOriginalContent);
