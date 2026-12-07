import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceAnswerMarkup } from './workforce-answer-view.js';

/**
 * 계산 응답과 입력 스냅샷이 같은 두 운영안의 합성 표시 자료를 만든다.
 * Args: 없음. Returns: 선택안 B·기준 인원·정밀 서버값을 가진 독립 객체.
 * Raises: 없음. Side Effects: 없음. 실제 인력·API·파일을 사용하거나 비용을 산출하지 않는다.
 */
function receiptFixture() {
  const scenarios = [
    { id: 'a', name: '현행 유지', events: [] },
    { id: 'b', name: '하반기 채용', events: [{ id: 'hire-b', type: 'HIRE', hireType: 'EXPERIENCED', count: 40, month: 7, annualCostPerPersonWon: '96000000', oneTimeCostPerPersonWon: '1500000' }], payAdjustment: { month: 9, ratePercent: '2.75' } },
  ];
  const result = {
    kind: 'WORKFORCE_SIMULATION', unit: 'KRW', effectType: 'COST_ONLY_ASSUMPTION', source: 'MOCK_BASELINE', baselineSource: { source: 'MOCK' },
    inputs: { year: 2026, baselineHeadcount: 300, annualCostPerPersonWon: '91500000', scenarios: structuredClone(scenarios) },
    scenarios: [
      { id: 'a', name: '현행 유지', deltaCostWon: '0', operatingProfitImpactWon: '0', annualManMonths: 3600, endingHeadcount: 300, decision: { status: 'INFEASIBLE' } },
      { id: 'b', name: '하반기 채용', deltaCostWon: '2100000000.125', operatingProfitImpactWon: '-2099999999.875', annualManMonths: 3840, endingHeadcount: 340, decision: { status: 'FEASIBLE' },
        months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, headcount: 340, manMonths: 340, deltaCostWon: '175000000.010416' })) },
    ],
  };
  return { draft: { year: 2026, baselineMode: 'mock', scenarios }, result, selectedScenarioId: 'b', status: 'ready' };
}

test('완료 답변은 선택안 조건 다음에 서버 비용·투입량·이익 영향을 정확히 표시한다', () => {
  const props = receiptFixture(), before = structuredClone(props), html = workforceAnswerMarkup(props);
  assert.match(html, /data-workforce-answer-state="ready"/);
  assert.match(html, /<h3>하반기 채용<\/h3>/);
  assert.match(html, /목업 인력 기준/);
  assert.match(html, /2026년 · 연간/);
  assert.match(html, /반영한 조건/);
  assert.match(html, /7월부터 · 경력 채용 40명 · 1인 연간 9,600만원 · 1인 일회성 150만원/);
  assert.match(html, /9월부터 · 인건비 2.75% 조정/);
  assert.match(html, /title="91,500,000원">9,150만원/);
  assert.match(html, /title="\+2,100,000,000.125원" data-workforce-answer-amount="2100000000.125">\+21.00000000125/);
  assert.match(html, /data-workforce-answer-amount="-2099999999.875">-20.99999999875/);
  assert.match(html, /3,840<small>M\/M<\/small>/);
  assert.match(html, /연말 인원 340<small>명<\/small>/);
  assert.match(html, /인건비 변화만 반영한 연간 가정/);
  assert.match(html, />영업이익 영향<\/span>/);
  assert.match(html, /매출·생산성 효과는 포함하지 않습니다/);
  assert.ok(html.indexOf('반영한 조건') < html.indexOf('서버 계산 결과'));
  assert.ok(html.indexOf('서버 계산 결과') < html.indexOf('운영안 비교'));
  assert.doesNotMatch(html, /추천안|최적|1위|실제 영업이익/);
  assert.deepEqual(props, before);
});

test('대기·입력 필요·실패·조건 반영 상태는 이전 결과를 완료나 금액으로 표시하지 않는다', () => {
  for (const status of ['pending', 'needs-input', 'error', 'applied']) {
    const html = workforceAnswerMarkup({ ...receiptFixture(), status });
    assert.match(html, new RegExp(`data-workforce-answer-state="${status}"`));
    assert.doesNotMatch(html, /data-workforce-answer-amount|서버 계산 결과|계산 완료|21\.00000000125|3,840/);
    assert.match(html, /입력한 조건/);
  }
});

test('입력 필요는 구체 누락 항목을 표시하고 원문 오류를 실행하지 않는다', () => {
  const html = workforceAnswerMarkup({ ...receiptFixture(), status: 'needs-input', error: '적용월 미입력 <확인>', notice: '조건을 반영했습니다.' });
  assert.match(html, /적용월 미입력 &lt;확인&gt;/);
  assert.doesNotMatch(html, /조건을 반영했습니다|<확인>/);
  assert.match(workforceAnswerMarkup({ status: 'unknown' }), /data-workforce-answer-state="needs-input"/);
});

test('입퇴사 없는 현행 유지는 선택하지 않은 상태와 구분하고 불필요한 인원 입력을 요구하지 않는다', () => {
  for (const status of ['pending', 'applied', 'ready']) {
    const html = workforceAnswerMarkup({ ...receiptFixture(), selectedScenarioId: 'a', status });
    assert.match(html, /현재 인원 유지/);
    assert.doesNotMatch(html, /변경할 운영안과 조건을 선택|변경할 인원/);
  }
  const unselected = workforceAnswerMarkup({ ...receiptFixture(), selectedScenarioId: 'missing', status: 'applied' });
  assert.match(unselected, /변경할 운영안과 조건을 선택해 주세요/);
  assert.doesNotMatch(unselected, /현재 인원 유지/);
});

test('완료 계약·연도·선택안이 맞지 않으면 다른 안으로 대체하지 않고 계산 확인 상태로 내린다', () => {
  const mutations = [
    props => { props.result.kind = 'OTHER'; },
    props => { props.result.unit = 'EOK'; },
    props => { props.result.effectType = 'ACTUAL'; },
    props => { props.result.inputs.year = 2025; },
    props => { props.result.inputs.year = '2026'; },
    props => { props.selectedScenarioId = 'missing'; },
    props => { props.result.scenarios[0].id = 'b'; },
    props => { props.result.inputs.scenarios.push(structuredClone(props.result.inputs.scenarios[1])); },
    props => { props.result.inputs.scenarios = []; },
    props => { props.result.scenarios[1].name = null; },
  ];
  for (const mutate of mutations) {
    const props = receiptFixture();
    mutate(props);
    const html = workforceAnswerMarkup(props);
    assert.match(html, /data-workforce-answer-state="error"/);
    assert.doesNotMatch(html, /data-workforce-answer-amount|계산 완료|서버 계산 결과/);
  }
});

test('금액과 투입량 결측은 0으로 만들지 않고 미확인으로 남긴다', () => {
  const props = receiptFixture();
  Object.assign(props.result.scenarios[1], { deltaCostWon: null, operatingProfitImpactWon: '2e9', annualManMonths: null, endingHeadcount: -1, months: null });
  props.result.scenarios = [props.result.scenarios[1]];
  props.result.inputs.annualCostPerPersonWon = null;
  props.result.inputs.baselineHeadcount = null;
  const html = workforceAnswerMarkup(props);
  assert.match(html, /계산 완료/);
  assert.ok((html.match(/미확인/g) || []).length >= 6);
  assert.doesNotMatch(html, /data-workforce-answer-amount|>0<small>|2e9/);
  assert.match(html, /월별 세부 결과를 확인하지 못했습니다/);
});

test('큰 소수 금액을 반올림하거나 단가로부터 재계산하지 않는다', () => {
  const props = receiptFixture();
  props.result.scenarios[1].deltaCostWon = '900719925474099312345.123456';
  props.result.inputs.annualCostPerPersonWon = '900719925474099312345.123456';
  const html = workforceAnswerMarkup(props);
  assert.match(html, /title="\+900,719,925,474,099,312,345.123456원"/);
  assert.match(html, /data-workforce-answer-amount="900719925474099312345.123456">\+9,007,199,254,740.99312345123456/);
  assert.match(html, /title="900,719,925,474,099,312,345.123456원">900,719,925,474,099,312,345.123456원/);
  assert.doesNotMatch(html, /Infinity|NaN|9.007199/);
});

test('원·만원·억원 단가 표시도 소수 원값을 유지하고 목업과 직접 입력 출처를 구분한다', () => {
  const props = receiptFixture();
  props.result.source = 'USER_INPUT';
  delete props.result.baselineSource;
  props.result.inputs.annualCostPerPersonWon = '100000000.123456';
  props.result.inputs.scenarios[1].events[0].oneTimeCostPerPersonWon = '1234.123456';
  const html = workforceAnswerMarkup(props);
  assert.match(html, /직접 입력 기준/);
  assert.doesNotMatch(html, /목업 인력 기준/);
  assert.match(html, /title="100,000,000.123456원">1.00000000123456억원/);
  assert.match(html, /1인 일회성 1,234.123456원/);
  assert.match(workforceAnswerMarkup({ draft: { baselineMode: 'mock' }, status: 'pending', baselineContext: { status: 'loading' } }), /목업 기준 조회 중/);
  assert.match(workforceAnswerMarkup({ draft: { baselineMode: 'manual' }, status: 'applied' }), /직접 입력 기준/);
  assert.match(workforceAnswerMarkup(), /인력 기준 미확인/);
});

test('비교 순서·조건 상태는 서버 응답을 따르고 첫 번째 안 대신 선택한 안을 강조한다', () => {
  const props = receiptFixture(), html = workforceAnswerMarkup(props);
  assert.ok(html.indexOf('data-workforce-select-scenario="a"') < html.indexOf('data-workforce-select-scenario="b"'));
  assert.match(html, /data-workforce-select-scenario="a" aria-pressed="false"/);
  assert.match(html, /data-workforce-select-scenario="b" aria-pressed="true"/);
  assert.match(html, /조건 미충족/);
  assert.match(html, /조건 충족/);
  props.result.scenarios = [props.result.scenarios[1]];
  assert.doesNotMatch(workforceAnswerMarkup(props), /운영안 비교|data-workforce-select-scenario/);
});

test('월별 서버값은 열두 달 표에서 그대로 표시하고 합계나 누락 월을 채우지 않는다', () => {
  const props = receiptFixture(), html = workforceAnswerMarkup(props);
  assert.match(html, /<details class="wfa-months"><summary>/);
  assert.equal((html.match(/<th scope="row">\d+월/g) || []).length, 12);
  assert.equal((html.match(/data-workforce-answer-amount="175000000.010416"/g) || []).length, 12);
  assert.match(html, /data-workforce-answer-amount="175000000.010416">\+1.75000000010416/);
  assert.doesNotMatch(html, /합계|월평균/);
  props.result.scenarios[1].months.pop();
  const missing = workforceAnswerMarkup(props);
  assert.match(missing, /월별 세부 결과를 확인하지 못했습니다/);
  assert.doesNotMatch(missing, /class="wfa-months"/);
  props.result.scenarios[1].months.push(structuredClone(props.result.scenarios[1].months[0]));
  assert.doesNotMatch(workforceAnswerMarkup(props), /class="wfa-months"/);
});

test('긴 조건은 접혀도 빠짐없이 남고 모델 원문은 한 번만 안전하게 보존한다', () => {
  const props = receiptFixture();
  props.result.inputs.scenarios[1].events.push(
    { type: 'EXIT', count: 7, month: 8 },
    { type: 'HIRE', hireType: 'NEW_GRAD', count: 19, month: 10 },
    { type: 'HIRE', hireType: 'CONTRACT', count: 3, month: 11 },
  );
  props.interpretation = '<img src=x> 해석 한 번\n\n원문 보존 123.456';
  const html = workforceAnswerMarkup(props);
  assert.match(html, /<details><summary>나머지 조건 2개/);
  for (const condition of ['경력 채용 40명', '퇴직 7명', '신입 채용 19명', '계약 채용 3명', '인건비 2.75% 조정']) assert.equal(html.split(condition).length, 2);
  assert.match(html, /<details class="wfa-interpretation"><summary>설명 보기/);
  assert.equal(html.split('해석 한 번').length, 2);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img|<details[^>]* open/);
});

test('결과 버튼은 기존 앱 계약을 사용하며 과거 답변이나 계산 중에는 모두 잠긴다', () => {
  const html = workforceAnswerMarkup(receiptFixture());
  for (const key of ['events', 'profit', 'decision']) assert.match(html, new RegExp(`data-workforce-chat="${key}"`));
  assert.match(html, /data-workforce-open-report/);
  assert.doesNotMatch(html, /data-workforce-chat="settings"|onclick|data-workforce-prompt/);
  for (const extra of [{ actionsDisabled: true }, { status: 'pending' }]) {
    const locked = workforceAnswerMarkup({ ...receiptFixture(), ...extra });
    assert.ok([...locked.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
  }
});

test('조건·운영안 이름·상태 안내도 속성이나 HTML을 실행하지 않는다', () => {
  const props = receiptFixture();
  props.result.scenarios[1].name = '<script>이름</script>';
  props.result.inputs.scenarios[1].events[0].count = '40<img>';
  props.notice = '"<안내>"';
  const html = workforceAnswerMarkup(props);
  assert.match(html, /&lt;script&gt;이름&lt;\/script&gt;/);
  assert.match(html, /40&lt;img&gt;명/);
  assert.match(html, /&quot;&lt;안내&gt;&quot;/);
  assert.doesNotMatch(html, /<script|<img/);
});
