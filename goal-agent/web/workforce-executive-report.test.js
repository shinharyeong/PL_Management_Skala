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
  assert.match(html, /경영진 검토용/); assert.match(html, /인건비 계산 완료/);
  assert.match(html, /목업 인력 기준/); assert.match(html, /생산성/); assert.match(html, /작성 의견/);
  assert.match(html, /미확정 인력 가정 · 연간 비교/);
  assert.match(html, /기준 1인당 연간 인건비<\/dt><dd>확인 필요/);
  assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<button\b|<select\b|id="workforceDecision"/);
  assert.match(html, /<th scope="row"><div class="wc-scenario-pick">합성 운영안<\/div>/);
  assert.match(html, /<details class="wc-review-boundaries" data-workforce-report-detail="boundaries" open>/);
  assert.equal(JSON.stringify(result), before);
});

/**
 * 선택월 보고서가 같은 비용·배치 기간과 계산의 정밀 입력을 보여 주는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 기간·금액 누락 또는 원본 변경.
 * Side Effects: 메모리 테스트 데이터와 HTML만 생성한다.
 */
test('선택월 보고서는 해당 월의 비용과 배치, 연간 판정과 정확한 인당 단가를 함께 보존한다', function reportPeriodAndUnitCosts() {
  const result = resultFixture();
  Object.assign(result.inputs, { baselineHeadcount: 37, annualCostPerPersonWon: '78340000.123456' });
  result.inputs.scenarios[0].events.push({ type: 'HIRE', count: 3, month: 7, hireType: 'EXPERIENCED', annualCostPerPersonWon: '115230000.25' });
  const selected = result.scenarios[0];
  selected.decision.status = 'FEASIBLE';
  selected.months = [{ month: 8, costWon: '270355833', costBreakdown: { baselineCostWon: '241548333', hireCostWon: '28807500', exitCostWon: '0',
    payAdjustmentCostWon: '0', oneTimeCostWon: '0', totalCostWon: '270355833', deltaCostWon: '28807500' } }];
  selected.allocation = { months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, headcount: 37,
    assignedManMonths: 0, unassignedManMonths: 37, overallocatedManMonths: 0, assignments: [] })) };
  const alternate = { ...selected, id: 'b', name: '기준 운영안' };
  result.scenarios.push(alternate);
  result.scenarioComparison = { version: 1, period: 'YEAR', unit: 'KRW', pairs: [{ scenarioId: 'a', referenceScenarioId: 'b',
    months: [{ month: 8, costDifferenceWon: '28807500', operatingProfitImpactDifferenceWon: '-28807500', manMonthDifference: 3, headcountDifference: 3 }] }] };
  const before = structuredClone(result);
  const html = workforceExecutiveReportMarkup({ result, selectedScenarioId: 'a', referenceScenarioId: 'b', selectedMonth: 8 });
  assert.match(html, /미확정 인력 가정 · 8월 상세/);
  assert.match(html, /8월 차이.*wf-export-selected">기준 운영안/);
  assert.match(html, /8월 인건비 증감 원인/);
  assert.match(html, /data-cost-driver="totalCostWon" data-value="270355833"/);
  assert.match(html, /8월 업무 배치 상세/);
  assert.match(html, /연간 조건 충족/);
  assert.match(html, /기준 인원<\/dt><dd>37명/);
  assert.match(html, /기준 1인당 연간 인건비<\/dt><dd>78,340,000\.123456원/);
  assert.match(html, /7월부터 3명 경력 채용 · 1인당 연간 인건비 115,230,000\.25원/);
  assert.doesNotMatch(html, /1월 업무 배치 상세|연간 인건비 증감 원인/);
  assert.deepEqual(result, before);
});

/** 목적: 선택안 없는 결과를 다른 운영안으로 대체하지 않음. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
test('executive report rejects absent calculation and unknown selected scenario', () => {
  assert.equal(workforceExecutiveReportMarkup(), '');
  assert.equal(workforceExecutiveReportMarkup({ result: resultFixture(), selectedScenarioId: 'unknown' }), '');
});
