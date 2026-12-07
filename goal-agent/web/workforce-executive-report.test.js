import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceExecutiveReportMarkup } from './workforce-executive-report.js';

/**
 * 계산값을 만들지 않고 보고서 계약에 필요한 합성 원문을 준비한다.
 * Args: 없음. Returns: 단일안 합성 결과. Raises: 없음. Side Effects: 없음.
 */
function resultFixture() {
  return { kind: 'WORKFORCE_SIMULATION', source: 'MOCK_BASELINE', baselineSource: { source: 'MOCK', asOf: '2026-01-01', organizationName: '합성 조직' },
    inputs: { year: 2026, scenarios: [{ id: 'a', name: '합성 운영안', events: [] }] },
    baseline: { headcount: 100, annualCostWon: '12000000000' },
    constraints: { year: 2026, period: 'YEAR' },
    scenarios: [{ id: 'a', name: '합성 운영안', annualManMonths: 1200, annualCostWon: '12000000000', deltaCostWon: '0', operatingProfitImpactWon: '0',
      months: [], decision: { status: 'NOT_SET', capacity: { status: 'NOT_SET' }, budget: { status: 'NOT_SET' } } }],
    assumptions: ['상여는 연간 단가에 포함', '<script>실행 금지</script>'] };
}

/** 목적: 보고서의 출처·판단 범위·사용자 의견 자리 확인. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
test('executive report retains assumptions and condition-required state without inventing recommendation', () => {
  const result = resultFixture(), before = JSON.stringify(result);
  const html = workforceExecutiveReportMarkup({ result, selectedScenarioId: 'a', createdAt: '2026-12-04T00:00:00.000Z' });
  assert.match(html, /경영진 검토용/); assert.match(html, /운영 조건을 먼저 정해/);
  assert.match(html, /목업 인력 기준/); assert.match(html, /생산성/); assert.match(html, /작성 의견/);
  assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<button\b|<select\b|id="workforceDecision"/);
  assert.match(html, /class="wc-scenario-pick"[\s\S]*?합성 운영안/);
  assert.match(html, /<th scope="row"><span>합성 운영안<\/span>/);
  assert.match(html, /<details class="wc-review-boundaries" open>/);
  assert.equal(JSON.stringify(result), before);
});

/** 목적: 선택안 없는 결과를 다른 운영안으로 대체하지 않음. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
test('executive report rejects absent calculation and unknown selected scenario', () => {
  assert.equal(workforceExecutiveReportMarkup(), '');
  assert.equal(workforceExecutiveReportMarkup({ result: resultFixture(), selectedScenarioId: 'unknown' }), '');
});
