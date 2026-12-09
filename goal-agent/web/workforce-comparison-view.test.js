import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceComparisonMarkup } from './workforce-comparison-view.js';
import { workforceDecisionMarkup } from './workforce-decision-view.js';
import { workforceMarkup } from './workforce-view.js';

/**
 * 운영 조건과 서버 비교 계약을 갖는 독립 합성 결과를 만든다.
 * Args: 없음. Returns: 수정 가능한 메모리 테스트 결과.
 * Raises: 없음. Side Effects: 파일·업무 자료·API를 사용하지 않는다.
 */
function comparisonFixture() {
  return {
    kind: 'WORKFORCE_SIMULATION', source: 'MOCK_BASELINE', inputs: { year: 2026 },
    constraints: { period: 'YEAR', year: 2026, requiredAnnualManMonths: 1200, maxAdditionalCostWon: '200000000' },
    scenarios: [
      { id: 'a', name: '상반기 채용안', annualManMonths: 1320, annualCostWon: '1386000000', deltaCostWon: '186000000', operatingProfitImpactWon: '-186000000', endingHeadcount: 110, decision: { status: 'FEASIBLE' }, months: [] },
      { id: 'b', name: '분할 채용안', annualManMonths: 1260, annualCostWon: '1340000000', deltaCostWon: '140000000', operatingProfitImpactWon: '-140000000', endingHeadcount: 105, decision: { status: 'FEASIBLE' }, months: [] }
    ],
    scenarioComparison: {
      version: 1, period: 'YEAR', unit: 'KRW',
      pairs: [{ scenarioId: 'a', referenceScenarioId: 'b',
        annual: { costDifferenceWon: '46000000', manMonthDifference: 60, operatingProfitImpactDifferenceWon: '-46000000', endingHeadcountDifference: 5 },
        months: [{ month: 7, costDifferenceWon: '-12345678.123456789012', manMonthDifference: -2, operatingProfitImpactDifferenceWon: '12345678.123456789012', headcountDifference: -2 }] }],
      decisionSupport: { status: 'AVAILABLE', criterion: 'LOWEST_ADDITIONAL_COST_AMONG_FEASIBLE', feasibleScenarioIds: ['a', 'b'], lowestAdditionalCostScenarioIds: ['b'] }
    }
  };
}

/**
 * 우선안과 조건·출처·한계를 함께 제시하고 실제 실행으로 표현하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 표시 누락·변경.
 * Side Effects: 메모리 HTML만 생성한다.
 */
test('검토 우선안은 서버 후보와 두 운영 조건을 근거로 표시한다', function executiveEvidence() {
  const result = comparisonFixture(), before = structuredClone(result), html = workforceComparisonMarkup({ result });
  assert.match(html, /<h4>분할 채용안<\/h4>/);
  assert.match(html, /운영 조건을 충족하는 안 중 추가 인건비가 가장 낮습니다/);
  assert.match(html, /선정 근거/);
  assert.match(html, /연간 필요 투입량 1,200<small>M\/M/);
  assert.match(html, /추가 인건비 한도 <span class="wc-number" title="200,000,000원">2<small>억원/);
  assert.match(html, /title="\+140,000,000원">\+1\.4/);
  assert.match(html, /목업 인원·단가 기준/);
  assert.match(html, /매출·생산성·업무 품질 효과는 검증되지 않았습니다/);
  assert.match(html, /인사·예산 승인과 별개/);
  assert.match(html, /data-workforce-open-report>보고서 미리보기/);
  assert.deepEqual(result, before);
});

/**
 * 동률인 서버 후보를 원래 순서로 보존하고 클라이언트 비용 순위를 만들지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 후보·순서 변경.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('동률 우선안은 모두 표시하며 서버 선정 순서를 보존한다', function tiedCandidates() {
  const result = comparisonFixture();
  result.scenarios[0].deltaCostWon = '140000000';
  result.scenarioComparison.decisionSupport.lowestAdditionalCostScenarioIds = ['b', 'a'];
  const html = workforceComparisonMarkup({ result });
  assert.match(html, /<h4>분할 채용안 · 상반기 채용안<\/h4>/);
  assert.match(html, /추가 인건비가 같은 안/);
  assert.doesNotMatch(html, /최적|자동 승인|1위/);
});

/**
 * 필수 조건 결측과 명시된 영 조건을 구분한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 결측을 영·충족으로 대체한 경우.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('조건이 일부만 있으면 우선안을 보류하고 명시된 0 조건은 유효하다', function requiredConditions() {
  for (const key of ['requiredAnnualManMonths', 'maxAdditionalCostWon']) {
    const result = comparisonFixture(); result.constraints[key] = null;
    const html = workforceComparisonMarkup({ result });
    assert.match(html, /인건비 계산 완료 · 우선안 미선정/);
    assert.match(html, /data-workforce-chat="criteria">조건 설정/);
    assert.doesNotMatch(html, /<h4>분할 채용안<\/h4>|추가 인건비가 가장 낮습니다/);
  }
  const zero = comparisonFixture();
  Object.assign(zero.constraints, { requiredAnnualManMonths: 0, maxAdditionalCostWon: '0' });
  zero.scenarios[1].deltaCostWon = '0';
  assert.match(workforceComparisonMarkup({ result: zero }), /<h4>분할 채용안<\/h4>/);
});

/**
 * 비교 계약이나 후보 연결 오류가 있으면 임의 추천을 하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 후보 표시.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('버전·기간·단위·선정 기준과 후보 ID 불일치는 검토 우선안을 만들지 않는다', function invalidRecommendation() {
  for (const mutation of [
    result => { result.scenarioComparison.version = 2; },
    result => { result.scenarioComparison.period = 'MONTH'; },
    result => { result.scenarioComparison.unit = 'EOK'; },
    result => { result.scenarioComparison.decisionSupport.criterion = 'CHEAPEST'; },
    result => { delete result.scenarioComparison.decisionSupport.criterion; },
    result => { result.scenarioComparison.decisionSupport.lowestAdditionalCostScenarioIds = ['unknown']; },
    result => { result.scenarioComparison.decisionSupport.lowestAdditionalCostScenarioIds = ['b', 'b']; },
    result => { result.scenarioComparison.decisionSupport.feasibleScenarioIds = ['a']; },
    result => { result.scenarios[1].decision.status = 'INFEASIBLE'; },
    result => { result.scenarios[1].deltaCostWon = null; },
    result => { result.constraints.year = 2025; }
  ]) {
    const result = comparisonFixture(); mutation(result);
    const html = workforceComparisonMarkup({ result });
    assert.doesNotMatch(html, /<h4>분할 채용안<\/h4>|추가 인건비가 가장 낮습니다/);
  }
});

/**
 * 모든 안이 미충족이면 서버의 부족량·초과액을 보여 주고 저비용안을 추천하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 미충족 사유·추천.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('조건 충족안이 없으면 운영안별 부족 투입량과 한도 초과를 표시한다', function infeasibleReasons() {
  const result = comparisonFixture();
  Object.assign(result.scenarioComparison.decisionSupport, { status: 'NONE_FEASIBLE', feasibleScenarioIds: [], lowestAdditionalCostScenarioIds: [] });
  result.scenarios[0].decision = { status: 'INFEASIBLE', capacity: { status: 'SHORTFALL', shortfallManMonths: 120 } };
  result.scenarios[1].decision = { status: 'INFEASIBLE', budget: { status: 'EXCEEDED', excessWon: '30000000' } };
  const html = workforceComparisonMarkup({ result });
  assert.match(html, /조건을 모두 충족하는 안이 없습니다/);
  assert.match(html, /투입량 120<small>M\/M<\/small> 부족/);
  assert.match(html, /title="30,000,000원">0\.3<small>억원<\/small><\/span> 초과/);
  assert.doesNotMatch(html, /추가 인건비가 가장 낮습니다|<h4>분할 채용안<\/h4>/);
});

/**
 * 연간 우선안의 월별 부족과 전체 급여를 미리보기 첫 표에서 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 연간 판정과 월 부족 혼동 또는 결과 위계 오류.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('연간 조건을 충족한 우선안도 월별 부족과 연간 총인건비를 같은 행에 표시한다', function annualFeasibleWithMonthlyShortage() {
  const result = comparisonFixture();
  const monthlyAllocation = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, overallocatedManMonths: index ? 0 : 5,
    assignments: index ? [] : [{ name: '결산 지원', count: 105 }] }));
  result.scenarios[1].allocation = { months: monthlyAllocation };
  const overview = workforceDecisionMarkup({ result, selectedScenarioId: 'b', focus: 'overview' });
  const decision = workforceDecisionMarkup({ result, selectedScenarioId: 'b', focus: 'decision' });
  for (const html of [overview, decision]) {
    assert.match(html, /id="workforceDecisionSummary"[^>]*><header class="wc-executive-brief"[\s\S]*?<h4>분할 채용안<\/h4>/);
    assert.equal((html.match(/class="wc-scenario-table"/g) || []).length, 1);
    const recommended = html.match(/<tr data-workforce-decision-scenario="b"[\s\S]*?<\/tr>/)?.[0] || '';
    assert.match(recommended, /title="\+140,000,000원"/);
    assert.match(recommended, /총 인건비 <span class="wc-number" title="1,340,000,000원"/);
    assert.match(recommended, /연간 조건 충족/);
    assert.match(recommended, /1월 5명 부족/);
    assert.match(html, /배치 미설정/);
    assert.match(html, /data-workforce-report-detail="allocation"><summary>/);
    assert.ok(html.indexOf('1월 5명 부족') < html.indexOf('data-workforce-report-detail="allocation"'));
  }
  assert.match(overview, /data-workforce-report-detail="drivers"><summary>/);
  monthlyAllocation.pop();
  const incomplete = workforceComparisonMarkup({ result });
  assert.match(incomplete, /월별 배치 미확인/);
  assert.doesNotMatch(incomplete, /부족 없음/);
});

/**
 * 입력한 업무 배치가 없는 경우와 일부 또는 전체 기간에서 부족이 없는 경우를 구분한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증한 월 범위 또는 미설정 표시 오류.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('배치 삭제 후 빈 결과와 입력한 월의 부족 없음은 다른 상태다', function allocationScope() {
  const result = comparisonFixture();
  const months = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, overallocatedManMonths: 0, assignments: [] }));
  result.scenarios[1].allocation = { months };
  const empty = workforceComparisonMarkup({ result });
  assert.equal([...empty.matchAll(/배치 미설정/g)].length, 2);
  assert.doesNotMatch(empty, /부족 없음/);
  months[0].assignments.push({ name: '결산 지원', count: 4 });
  assert.match(workforceComparisonMarkup({ result }), /입력한 1개월에서 부족 없음/);
  for (const month of months.slice(1)) month.assignments.push({ name: '결산 지원', count: 4 });
  assert.match(workforceComparisonMarkup({ result }), /12개월 부족 없음/);
});

/**
 * 선택 방향과 기간이 일치하는 서버 차액만 정밀 표시한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 반올림·기간·방향 오류.
 * Side Effects: 메모리 HTML만 생성한다.
 */
test('연간과 선택 월 비교는 서버 방향쌍의 금액과 M/M를 그대로 표시한다', function precisePair() {
  const result = comparisonFixture();
  const annual = workforceComparisonMarkup({ result, selectedScenarioId: 'a', referenceScenarioId: 'b' });
  assert.match(annual, /<span>연간 차이<\/span>/);
  assert.match(annual, /title="\+46,000,000원">\+0\.46/);
  assert.match(annual, /<dd>\+60<small>M\/M/);
  assert.match(annual, /<dt>연말 인원 차이<\/dt><dd>\+5<small>명/);
  const month = workforceComparisonMarkup({ result, selectedScenarioId: 'a', referenceScenarioId: 'b', selectedMonth: 7 });
  assert.match(month, /<span>7월 차이<\/span>/);
  assert.match(month, /title="-12,345,678\.123456789012원">-0\.12345678123456789012/);
  assert.match(month, /<dt>7월 인원 차이<\/dt><dd>-2<small>명/);
  assert.match(month, /비용 가정의 차이이며 확정 영업이익이 아닙니다/);
  result.scenarioComparison.pairs[0].annual.costDifferenceWon = '9007199254740993.123456';
  assert.match(workforceComparisonMarkup({ result }), /title="\+9,007,199,254,740,993\.123456원"/);
});

/**
 * 비교쌍 결측·중복·잘못된 월 자료를 원값의 차이로 재계산하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 임의 차액 표시 또는 렌더 오류.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('비교 계약이나 값이 없으면 결측을 표시하고 차액을 재계산하지 않는다', function absentPair() {
  for (const mutation of [
    result => { result.scenarioComparison.pairs = []; },
    result => { result.scenarioComparison.pairs.push(structuredClone(result.scenarioComparison.pairs[0])); },
    result => { result.scenarioComparison.pairs[0].annual.costDifferenceWon = null; },
    result => { result.scenarioComparison.pairs[0].annual.manMonthDifference = null; },
    result => { result.scenarioComparison.pairs[0].scenarioId = 'b'; },
    result => { result.scenarioComparison.unit = 'USD'; }
  ]) {
    const result = comparisonFixture(); mutation(result);
    const html = workforceComparisonMarkup({ result });
    assert.match(html, /같은 조건의 운영안 차이를 확인하려면 다시 계산/);
    assert.doesNotMatch(html, /class="wc-difference-values"/);
  }
  const malformedMonth = comparisonFixture(); malformedMonth.scenarioComparison.pairs[0].months = {};
  assert.match(workforceComparisonMarkup({ result: malformedMonth, selectedMonth: 7 }), /다시 계산/);
  assert.match(workforceComparisonMarkup({ result: comparisonFixture(), selectedMonth: 8 }), /다시 계산/);
});

/**
 * 비교 기준 기본 선택과 명시적 잘못된 선택을 구분한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 기준을 조용히 변경한 경우.
 * Side Effects: 메모리 HTML만 생성한다.
 */
test('기준 미지정은 다른 운영안으로 시작하고 잘못된 명시 기준은 대체하지 않는다', function explicitReference() {
  const result = comparisonFixture();
  assert.match(workforceComparisonMarkup({ result }), /<option value="b" selected>분할 채용안/);
  for (const referenceScenarioId of ['a', 'missing']) {
    const html = workforceComparisonMarkup({ result, referenceScenarioId });
    assert.match(html, /기준안 선택/);
    assert.match(html, /비교 기준 운영안을 선택해 주세요/);
    assert.doesNotMatch(html, /class="wc-difference-values"|value="b" selected/);
  }
  assert.match(workforceComparisonMarkup({ result, selectedScenarioId: 'missing' }), /운영안을 다시 선택/);
});

/**
 * 운영안 선택·복제·기준 변경을 접근 가능한 별도 컨트롤로 제공한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 잠금·컨트롤 누락.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('운영안 표는 선택 상태와 복제·참조 동작을 제공하고 계산 중 잠근다', function comparisonControls() {
  const result = comparisonFixture(), html = workforceComparisonMarkup({ result, selectedScenarioId: 'b' });
  assert.match(html, /data-workforce-select-scenario="b" aria-pressed="true"/);
  assert.match(html, /data-workforce-duplicate-scenario="b">복제해 비교/);
  assert.match(html, /data-workforce-reference-scenario aria-label="비교 기준 운영안"/);
  assert.match(html, /<\/button><button type="button" class="wc-duplicate"/);
  const busy = workforceComparisonMarkup({ result, busy: true });
  assert.ok([...busy.matchAll(/<(?:button|select)\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
  for (const id of ['c', 'd']) result.scenarios.push({ ...result.scenarios[0], id, name: id });
  assert.equal([...workforceComparisonMarkup({ result }).matchAll(/data-workforce-duplicate-scenario="[^"]+" disabled/g)].length, 4);
});

/**
 * 표시 문자열을 이스케이프하고 잘못된 시나리오 목록을 차단한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError HTML 삽입 또는 잘못된 비교.
 * Side Effects: 메모리 객체만 변경한다.
 */
test('운영안 이름을 안전하게 표시하고 중복·불완전 결과는 비교하지 않는다', function safeMarkup() {
  const result = comparisonFixture(); result.scenarios[0].name = '<img src=x onerror=alert(1)>';
  const html = workforceComparisonMarkup({ result });
  assert.match(html, /&lt;img/); assert.doesNotMatch(html, /<img/);
  assert.equal(workforceComparisonMarkup(), '');
  result.scenarios.push({ id: 'bad' });
  assert.equal(workforceComparisonMarkup({ result }), '');
  const duplicate = comparisonFixture(); duplicate.scenarios[1].id = 'a';
  assert.equal(workforceComparisonMarkup({ result: duplicate }), '');
});

/**
 * 결과와 보고서 경유 경로가 선택한 비교 기준과 월을 보존한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 전달 누락·기준 변경.
 * Side Effects: 메모리 HTML만 생성한다.
 */
test('기존 보고서와 Agent 결과 경로가 참조 운영안과 선택 월을 전달한다', function reportIntegration() {
  const result = comparisonFixture(), options = { result, selectedMonth: 7, referenceScenarioId: 'b' };
  assert.match(workforceDecisionMarkup({ ...options, selectedScenarioId: 'a' }), /title="-12,345,678\.123456789012원"/);
  assert.match(workforceMarkup({ ...options, profitScenarioId: 'a' }), /title="-12,345,678\.123456789012원"/);
  assert.match(workforceMarkup({ ...options, profitScenarioId: 'a', referenceScenarioId: 'missing' }), /비교 기준 운영안을 선택해 주세요/);
});
