import test from 'node:test';
import assert from 'node:assert/strict';
import { pnlDecision, pnlMoneyState } from './pnl-decision.js';

/**
 * 계획 상회와 실제 손실이 독립된 상태인지 검증한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('positive plan gap with actual loss asks for structure without inventing a cause', function improvingLoss() {
  const result = pnlDecision({ actualWon: '-313426492000', gapWon: '595188000', organization: true,
    explanationStatus: 'NONE_IN_THRESHOLD_SCOPE', planSubmissionVerified: false });
  assert.equal(result.plan, 'positive'); assert.equal(result.profit, 'negative');
  assert.equal(result.title, '계획 상회 · 영업손실');
  assert.equal(result.action, 'organizations');
  assert.ok(result.checks.some(item => item.includes('매출 귀속·공통비 배부 기준')));
  assert.ok(result.checks.some(item => item.includes('계획 제출본 연결은 미확인')));
  assert.ok(!JSON.stringify(result).includes('흑자'));
});

/**
 * 실제 연결한 수락 원문이 있는 때만 소명 확인을 먼저 제시한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('misses route to matched explanation or request review without executing writes', function explanationNextStep() {
  const input = { actualWon: '100', gapWon: '-50', organization: true, explanationStatus: 'AVAILABLE', matchedExplanations: 1 };
  assert.equal(pnlDecision(input).action, 'explanations');
  assert.equal(pnlDecision({ ...input, matchedExplanations: 0 }).action, 'workflow');
  assert.equal(pnlDecision({ ...input, explanationStatus: 'UNAVAILABLE' }).actionLabel, '소명 요청 검토');
  assert.equal(pnlDecision({ ...input, organization: false }).action, 'organizations');
  assert.ok(!['SEND', 'APPROVE', 'REQUEST_EXPLANATION'].includes(pnlDecision(input).action));
});

/**
 * 실제 0·결측·다른 기간 계획을 정상 또는 미달로 오인하지 않는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 없음.
 */
test('zero, missing and invalid plan periods remain distinct', function zeroAndUnknown() {
  assert.equal(pnlMoneyState('-0.000'), 'zero');
  assert.equal(pnlMoneyState(null), 'missing');
  assert.equal(pnlMoneyState('1e9'), 'missing');
  assert.equal(pnlMoneyState('9007199254740993.000001'), 'positive');
  assert.equal(pnlDecision({ actualWon: '0', gapWon: '0' }).plan, 'zero');
  assert.equal(pnlDecision({ actualWon: null, gapWon: '-1' }).title, '실적 연결 확인 필요');
  assert.equal(pnlDecision({ actualWon: '-1', gapWon: '1', planAvailable: false }).title, '계획 비교값 확인 필요');
  assert.equal(pnlDecision().action, 'organizations');
});
