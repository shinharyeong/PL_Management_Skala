import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkforceMoney, formatWorkforceMoney, workforceMoneyHint, parseWorkforceBudget, formatWorkforceBudget } from './workforce-money.js';

test('선택 단위 숫자와 쉼표를 정확한 원으로 변환한다', () => {
  assert.equal(parseWorkforceMoney('6,000', 'manwon'), '60000000');
  assert.equal(parseWorkforceMoney('0.6', 'eok'), '60000000');
  assert.equal(parseWorkforceMoney('60,000,000'), '60000000');
  assert.equal(parseWorkforceMoney(' 6,000.125 ', 'manwon'), '60001250');
});

test('명시한 원·한국 단위가 화면 선택 단위보다 우선한다', () => {
  for (const input of ['6천만원', '6000만원', '0.6억', '60,000,000원', '6천만 원']) {
    for (const unit of ['won', 'manwon', 'eok']) assert.equal(parseWorkforceMoney(input, unit), '60000000');
  }
  assert.equal(parseWorkforceMoney('1억 2천만원'), '120000000');
  assert.equal(parseWorkforceMoney('1억2천만'), '120000000');
  assert.equal(parseWorkforceMoney('6천5백만원'), '65000000');
  assert.equal(parseWorkforceMoney('1억2천5백만3천2백원'), '125003200');
  assert.equal(parseWorkforceMoney('5천원', 'eok'), '5000');
});

test('원 소수 정밀도를 단위 전환과 반복 왕복에서도 잃지 않는다', () => {
  const values = ['0.000001', '60000000.123456', '999999999999.999999', '1000000000000'];
  for (const value of values) {
    for (const unit of ['won', 'manwon', 'eok']) {
      const formatted = formatWorkforceMoney(value, unit);
      assert.equal(parseWorkforceMoney(formatted, unit), value);
    }
  }
  assert.equal(formatWorkforceMoney('60000000', 'manwon'), '6000');
  assert.equal(formatWorkforceMoney('60000000', 'eok'), '0.6');
  assert.equal(parseWorkforceMoney('0.00000000000001억'), '0.000001');
  assert.equal(parseWorkforceMoney('0.123456000000원'), '0.123456');
  assert.throws(() => parseWorkforceMoney('0.0000001원'), /여섯 자리/);
  assert.throws(() => parseWorkforceMoney('0.000000000000001억'), /여섯 자리/);
});

test('빈칸·쉼표 오류·음수·임의 문구·중복 및 역전 단위를 거부한다', () => {
  for (const value of ['', ' ', '6,00', '6000,000', '6, 000', '6 000', '-6000', '+6000', '.6억',
    'NaN', 'Infinity', '1e8', '6천만원 정도', '연 6천만원', '1억2억', '1만2억', '1천2천만원',
    '1백2천만원', '1억원원', '1억원 2천만원', '억', '만', '육천만원', '0', '0만원']) {
    assert.throws(() => parseWorkforceMoney(value), Error, value);
  }
  for (const value of [null, undefined, true, 60000000, {}, []]) assert.throws(() => parseWorkforceMoney(value));
  assert.throws(() => parseWorkforceMoney('1000000000000.000001'), /1조/);
  assert.throws(() => parseWorkforceMoney('1', 'million'));
  assert.throws(() => parseWorkforceMoney('1'.repeat(161)));
  assert.throws(() => formatWorkforceMoney('6천만원', 'won'));
});

test('입력 확인 힌트는 정확한 원값을 표시하고 작성 중 오류를 숨긴다', () => {
  assert.equal(workforceMoneyHint('6천만원', 'won'), '60,000,000원');
  assert.equal(workforceMoneyHint('6000.0000123456', 'manwon'), '60,000,000.123456원');
  for (const value of ['', '0', '6천만우', '6,']) assert.equal(workforceMoneyHint(value, 'manwon'), '');
  assert.equal(workforceMoneyHint('1', 'unknown'), '');
});

test('예산은 0원과 큰 조직 한도를 단가와 구분하고 단위 왕복에서도 원 정밀도를 보존한다', () => {
  for (const input of ['0', '0원', '0만원', '0억']) assert.equal(parseWorkforceBudget(input, 'manwon'), '0');
  for (const value of ['0', '2500000000', '12345678901234567.123456', '1000000000000000000']) {
    for (const unit of ['won', 'manwon', 'eok']) assert.equal(parseWorkforceBudget(formatWorkforceBudget(value, unit), unit), value);
  }
  assert.equal(parseWorkforceBudget('25억'), '2500000000');
  for (const input of ['', '-1', 'NaN', '1e8', '1000000000000000000.000001']) assert.throws(() => parseWorkforceBudget(input));
  assert.throws(() => parseWorkforceMoney('0'));
  assert.throws(() => parseWorkforceMoney('1000000000001'));
});
