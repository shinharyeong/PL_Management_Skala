import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceDecisionMarkup, workforceWaterfallMarkup } from './workforce-decision-view.js';
import { workforceMarkup } from './workforce-view.js';

/**
 * 일회성 비용을 월·연 원인 합계에 포함하며 반복 급여와 구분한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 표시·합계 검증 오류.
 * Side Effects: 메모리 HTML만 생성한다.
 */
test('일회성 채용·퇴직 비용은 별도 원인으로 표시하고 합계 누락을 거부한다', function oneTimeWaterfall() {
  const breakdown = { baselineCostWon: '100', hireCostWon: '40', exitCostWon: '-10', payAdjustmentCostWon: '13', oneTimeCostWon: '50', totalCostWon: '193', deltaCostWon: '93' };
  const html = workforceWaterfallMarkup({ breakdown, period: '8월' });
  assert.match(html, /data-cost-driver="oneTimeCostWon" data-value="50"/);
  assert.match(html, /8월 일회성 비용 \+50원/);
  assert.doesNotMatch(html, /NaN|Infinity|확인할 수 없습니다/);
  assert.match(workforceWaterfallMarkup({ breakdown: { ...breakdown, totalCostWon: '143' } }), /확인할 수 없습니다/);
  const result = decisionFixture();
  result.inputs.scenarios[0].events[0] = { type: 'HIRE', count: 20, month: 7, hireType: 'EXPERIENCED', oneTimeCostPerPersonWon: '1500000' };
  const report = workforceDecisionMarkup({ result, selectedScenarioId: 'a' });
  assert.match(report, /20명 경력 채용/);
  assert.match(report, /7월 1인당 일회성 비용 1,500,000원/);
});

/**
 * 원인 분해와 연간 조건 판정을 가진 독립 합성 결과를 구성한다.
 * Args: 없음. Returns: 월별 적용 조건과 두 시나리오의 결과 객체.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 API·파일·업무 자료를 사용하지 않는다.
 */
function decisionFixture() {
  const annual = { baselineCostWon: '1200000000', hireCostWon: '240000000', exitCostWon: '-120000000', payAdjustmentCostWon: '66000000', totalCostWon: '1386000000', deltaCostWon: '186000000' };
  const monthly = { baselineCostWon: '100000000', hireCostWon: '20000000', exitCostWon: '-10000000', payAdjustmentCostWon: '5500000', totalCostWon: '115500000', deltaCostWon: '15500000' };
  return { kind: 'WORKFORCE_SIMULATION', inputs: { year: 2026, scenarios: [{ id: 'a', events: [{ type: 'HIRE', count: 20, month: 1 }, { type: 'EXIT', count: 10, month: 1 }], payAdjustment: { month: 1, ratePercent: '5' } }, { id: 'b', events: [] }] },
    baselineSource: { source: 'MOCK', organizationName: '서비스사업부' }, baseline: { headcount: 100, annualManMonths: 1200, annualCostWon: '1200000000', monthlyCostWon: '100000000' },
    constraints: { period: 'YEAR', year: 2026, requiredAnnualManMonths: 1200, maxAdditionalCostWon: '200000000' }, scenarios: [
      { id: 'a', name: '채용·퇴직 조정안', annualManMonths: 1320, deltaManMonths: 120, annualCostWon: annual.totalCostWon, deltaCostWon: annual.deltaCostWon, costBreakdown: annual,
        decision: { status: 'FEASIBLE', capacity: { status: 'MET', requiredManMonths: 1200, availableManMonths: 1320, shortfallManMonths: 0, surplusManMonths: 120 }, budget: { status: 'WITHIN', limitWon: '200000000', additionalCostWon: '186000000', headroomWon: '14000000', excessWon: 0 } },
        months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, headcount: 110, manMonths: 110, deltaManMonths: 10, costWon: monthly.totalCostWon, deltaCostWon: monthly.deltaCostWon, costBreakdown: monthly, activeEvents: [{ eventIndex: 1, type: 'EXIT', count: 10, month: 1 }], activePayAdjustment: { month: 1, ratePercent: '5' } })) },
      { id: 'b', name: '인상 중심안', annualManMonths: 1100, deltaManMonths: -100, annualCostWon: '1500000000', deltaCostWon: '300000000', costBreakdown: { baselineCostWon: '1200000000', hireCostWon: '300000000', exitCostWon: '-200000000', payAdjustmentCostWon: '200000000', totalCostWon: '1500000000', deltaCostWon: '300000000' },
        decision: { status: 'INFEASIBLE', capacity: { status: 'SHORTFALL', requiredManMonths: 1200, availableManMonths: 1100, shortfallManMonths: 100, surplusManMonths: 0 }, budget: { status: 'EXCEEDED', limitWon: '200000000', additionalCostWon: '300000000', headroomWon: '0', excessWon: '100000000' } }, months: [] }
    ] };
}

test('워터폴은 서버 원값과 증감 부호를 보존하고 접근 가능한 원금액 표를 제공한다', () => {
  const breakdown = decisionFixture().scenarios[0].costBreakdown;
  const before = structuredClone(breakdown), html = workforceWaterfallMarkup({ breakdown });
  assert.match(html, /data-workforce-waterfall/);
  assert.match(html, /role="img" aria-label="연간 인건비 증감 원인 워터폴"/);
  assert.match(html, /data-cost-driver="exitCostWon" data-value="-120000000" class="wf-waterfall-bar is-saving"/);
  assert.match(html, /data-cost-driver="payAdjustmentCostWon" data-value="66000000" class="wf-waterfall-bar is-increase"/);
  assert.match(html, /<caption>연간 인건비 증감 원인, 단위 원/);
  assert.match(html, /<details class="wf-exact-values"><summary>원 단위 금액<\/summary>/);
  assert.match(html, /<td>-120,000,000<\/td>/);
  assert.match(html, /연간 가정 적용 1,386,000,000원/);
  assert.deepEqual(breakdown, before);
});

test('비용 절감·0원·큰 정밀 원값을 보존하며 워터폴 좌표는 유한하다', () => {
  for (const breakdown of [
    { baselineCostWon: '100', hireCostWon: '0', exitCostWon: '-40', payAdjustmentCostWon: '-10', totalCostWon: '50', deltaCostWon: '-50' },
    { baselineCostWon: '0', hireCostWon: '0', exitCostWon: '0', payAdjustmentCostWon: '0', totalCostWon: '0', deltaCostWon: '0' },
    { baselineCostWon: '9007199254740993.12', hireCostWon: '0.01', exitCostWon: '-0.02', payAdjustmentCostWon: '0', totalCostWon: '9007199254740993.11', deltaCostWon: '-0.01' }
  ]) {
    const html = workforceWaterfallMarkup({ breakdown });
    assert.match(html, /data-workforce-waterfall/);
    assert.doesNotMatch(html, /NaN|Infinity/);
    assert.ok(html.includes(`data-value="${breakdown.totalCostWon}"`));
  }
  const zero = workforceWaterfallMarkup({ breakdown: { baselineCostWon: '0', hireCostWon: '0', exitCostWon: '0', payAdjustmentCostWon: '0', totalCostWon: '0', deltaCostWon: '0' } });
  assert.equal((zero.match(/class="wf-waterfall-zero"/g) || []).length, 6);
  assert.equal((zero.match(/text-anchor="middle">0원<\/text>/g) || []).length, 6);
  const monthly = workforceWaterfallMarkup({ breakdown: decisionFixture().scenarios[0].months[0].costBreakdown });
  assert.match(monthly, /text-anchor="middle">\+550만<\/text>/);
  const small = workforceWaterfallMarkup({ breakdown: { baselineCostWon: '100', hireCostWon: '0', exitCostWon: '-40', payAdjustmentCostWon: '-10', totalCostWon: '50', deltaCostWon: '-50' } });
  assert.match(small, /text-anchor="middle">−40원<\/text>/);
  assert.doesNotMatch(small, /1억 미만/);
});

test('분해 금액 누락·합계 또는 차이 불일치·잘못된 부호는 그래프를 만들지 않는다', () => {
  const base = decisionFixture().scenarios[0].costBreakdown;
  for (const change of [{ hireCostWon: null }, { totalCostWon: '1' }, { deltaCostWon: '0' }, { hireCostWon: '-240000000' }, { exitCostWon: '120000000' }, { payAdjustmentCostWon: '<svg>' }]) {
    const html = workforceWaterfallMarkup({ breakdown: { ...base, ...change } });
    assert.match(html, /증감 원인을 확인할 수 없습니다/);
    assert.doesNotMatch(html, /<svg|data-value=/);
  }
});

test('연간 운영안 보드는 판정·부족 M/M·한도 여유와 초과를 서버 값대로 구분한다', () => {
  const result = decisionFixture(), html = workforceDecisionMarkup({ result });
  assert.match(html, /data-workforce-result-view="overview"/);
  assert.match(html, /id="workforceDrivers"/);
  assert.match(html, /id="workforceDecision"/);
  assert.match(html, /조건 충족/);
  assert.match(html, /조건 미충족/);
  assert.match(html, /data-workforce-decision-scenario="b"/);
  assert.match(html, /투입량 100<small>M\/M<\/small> 부족/);
  assert.match(html, /title="100,000,000원">1<small>억원<\/small><\/span> 초과/);
  assert.match(html, /title="14,000,000원">0\.14<small>억원<\/small><\/span> 여유/);
  assert.match(html, /1 M\/M = 1명이 한 달 일할 수 있는 양/);
  assert.match(html, /data-workforce-edit-event-index="0"/);
  assert.match(html, /data-workforce-edit-event-index="1"/);
});

test('월 선택은 서버 active 조건과 월 breakdown만 사용하고 조건 판단은 연간으로 유지한다', () => {
  const result = decisionFixture(), html = workforceDecisionMarkup({ result, selectedMonth: 7 });
  assert.match(html, /data-workforce-month="7" aria-pressed="true"/);
  assert.match(html, /7월 인건비 증감 원인/);
  assert.match(html, /data-cost-driver="totalCostWon" data-value="115500000"/);
  assert.match(html, /data-workforce-edit-setting="events" data-workforce-edit-scenario="a" data-workforce-edit-event-index="1"/);
  assert.doesNotMatch(html, /data-workforce-edit-event-index="0"/);
  assert.match(html, /data-workforce-edit-setting="pay-rate" data-workforce-edit-scenario="a"/);
  assert.match(html, /연간 조건 충족/);
  result.scenarios[0].months[6].costBreakdown = null;
  assert.doesNotMatch(workforceDecisionMarkup({ result, selectedMonth: 7 }), /data-workforce-waterfall/);
  result.scenarios[0].months[6].costBreakdown = { ...result.scenarios[0].costBreakdown, deltaCostWon: '123' };
  assert.doesNotMatch(workforceDecisionMarkup({ result, selectedMonth: 7 }), /title="\+123원"/);
});

test('조건 미설정과 일부 설정을 0원 한도나 조건 충족으로 바꾸지 않는다', () => {
  const result = decisionFixture();
  result.constraints = { period: 'YEAR', year: 2026 };
  result.scenarios[0].decision = { status: 'NOT_SET', capacity: { status: 'NOT_SET', availableManMonths: 1320, shortfallManMonths: null }, budget: { status: 'NOT_SET', additionalCostWon: '186000000' } };
  result.scenarios[1].decision.status = 'PARTIAL';
  const html = workforceDecisionMarkup({ result });
  assert.match(html, /조건 미설정/);
  assert.match(html, /조건 일부 설정/);
  assert.match(html, /필요 투입량 미설정/);
  assert.doesNotMatch(html, /조건 충족/);
});

test('새 overview와 원인·판정 보기는 기존 상세 패널을 중복 렌더하지 않는다', () => {
  const result = decisionFixture();
  const overview = workforceMarkup({ result });
  assert.match(overview, /workforce-decision-board/);
  assert.doesNotMatch(overview, /class="workforce-comparison"|id="workforceCost"/);
  const drivers = workforceMarkup({ result, focus: 'drivers', selectedMonth: 7 });
  assert.match(drivers, /id="workforceDrivers"/);
  assert.doesNotMatch(drivers, /id="workforceDecision"/);
  const decision = workforceMarkup({ result, focus: 'decision', profitScenarioId: 'b' });
  assert.match(decision, /id="workforceDecision"/);
  assert.doesNotMatch(decision, /id="workforceDrivers"/);
  assert.match(decision, /data-workforce-select-scenario="b" aria-pressed="true"/);
  assert.match(workforceMarkup({ result, focus: 'cost' }), /id="workforceCost"/);
});

test('표시값은 이스케이프하며 계산 중 선택·기간·조건 편집을 잠근다', () => {
  const result = decisionFixture();
  result.scenarios[0].name = '<img src=x>';
  result.baselineSource.organizationName = '<script>범위</script>';
  const html = workforceDecisionMarkup({ result, busy: true });
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /&lt;script&gt;범위&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img|<script/);
  assert.ok([...html.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
  const empty = workforceDecisionMarkup();
  assert.match(empty, /aria-label="인력 운영 시뮬레이션 보고서"/);
  assert.match(empty, /계산 전/);
  assert.doesNotMatch(empty, /data-workforce-chat="baseline"|data-workforce-chat="criteria"/);
  assert.doesNotMatch(empty, /data-value=|data-workforce-waterfall/);
});

test('보고서는 계산 출처와 선택 운영안의 실제 입력만 요약하고 편집 진입을 제공한다', () => {
  const result = decisionFixture();
  result.baselineSource.asOf = '2026-01-01';
  result.profitComparison = { basis: { year: 2026, month: 10, label: 'master_ver10.01' }, scope: { name: '연결 조직' } };
  const before = structuredClone(result);
  const html = workforceDecisionMarkup({ result, reportContext: { year: 2027, scopeName: '이전 조직', baselineLabel: '이전 기준' } });
  assert.match(html, /<article class="workforce-decision-board wf-report"/);
  assert.match(html, /<h3>인력 운영 시뮬레이션<\/h3>/);
  assert.match(html, /2026년.*연결 조직/);
  assert.match(html, /목업 인력 기준.*2026-01-01 기준/);
  assert.match(html, /2026년 10월 확정 실적.*master_ver10.01/);
  assert.match(html, /data-workforce-compose-open="true"/);
  assert.match(html, /1월부터 20명 채용/);
  assert.match(html, /1월부터 10명 퇴직/);
  assert.match(html, /1월부터 인건비 5% 조정/);
  assert.doesNotMatch(html, /이전 조직|이전 기준|2027년|추천안|최적안/);
  assert.deepEqual(result, before);
  const alternate = workforceDecisionMarkup({ result, selectedScenarioId: 'b' });
  assert.match(alternate, /입퇴사·인건비 조정 없음/);
});

test('계산 전 보고서 프레임은 확인한 문맥만 표시하고 미확인 출처나 금액을 만들지 않는다', () => {
  const empty = workforceDecisionMarkup({ reportContext: { year: 2026, scopeName: '<img src=x>전사', baselineLabel: '목업 기준' } });
  assert.match(empty, /2026년/);
  assert.match(empty, /&lt;img src=x&gt;전사/);
  assert.match(empty, /목업 기준/);
  assert.match(empty, /손익 연결<\/dt><dd>계산 후 표시/);
  assert.match(empty, /추가 인건비<strong>—<\/strong>/);
  assert.doesNotMatch(empty, /<img|0원|M\/M|조건 충족|data-value=|<svg/);
  const unknown = workforceDecisionMarkup({ reportContext: null });
  assert.match(unknown, /연도 미확인/);
  assert.match(unknown, /범위 미확인/);
  const malformed = decisionFixture();
  malformed.profitComparison = { basis: { month: 13 }, scope: { name: '조직' } };
  assert.match(workforceDecisionMarkup({ result: malformed }), /연결 기준 확인 필요/);
});
