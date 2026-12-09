import test from 'node:test';
import assert from 'node:assert/strict';
import { initialWorkforceDraft, workforceBaselineMarkup, workforceMarkup } from './workforce-view.js';

/**
 * 서버가 계산한 형태의 인력 가정 비교 응답을 만든다.
 * Args: 없음.
 * Returns: 0 인원·음수 영업이익 영향·소수 원 금액을 포함한 합성 결과.
 * Raises: 없음. Side Effects: 없음. 실제 계산 API·업무 자료를 사용하지 않는다.
 */
function fixtureResult() {
  return { kind: 'WORKFORCE_SIMULATION', baseline: { headcount: 0, annualCostWon: '0', monthlyCostWon: '0' }, scenarios: [
    { id: 'scenario-1', name: '시나리오 A', endingHeadcount: 100, annualCostWon: '9007199254740993123.12', deltaCostWon: '125000000', operatingProfitImpactWon: '-125000000', months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, headcount: index < 2 ? 0 : 100, hires: index === 2 ? 100 : 0, exits: 0, costWon: index < 2 ? '0' : '12345678.12', deltaCostWon: index < 2 ? '0' : '12345678.12', operatingProfitImpactWon: index < 2 ? '0' : '-12345678.12' })) },
    { id: 'scenario-2', name: '시나리오 B', endingHeadcount: 200, annualCostWon: '250000000', deltaCostWon: '-250000000', operatingProfitImpactWon: '250000000', months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, headcount: 200, hires: index === 0 ? 200 : 0, exits: 0, costWon: '20833333.333333333333', deltaCostWon: '20833333.333333333333', operatingProfitImpactWon: '-20833333.333333333333' })) }
  ], assumptions: ['월초 입퇴사', '매출과 기타 비용 고정'], inputs: {} };
}

/**
 * 실제 영 값과 음수 가정 영업이익을 포함한 같은 기준월의 연결 응답을 만든다.
 * Args: 없음. Returns: 인력 결과와 확정 월간 비교 계약의 합성 객체.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 원금액·증감을 재계산하지 않는다.
 */
function profitFixtureResult() {
  const result = fixtureResult(), basis = { id: '35', year: 2026, month: 1, label: '합성 1월 확정본' };
  result.inputs.year = 2026;
  result.profitComparison = { basis, scope: { type: 'COMPANY', organizationId: null, name: '전사' }, status: 'AVAILABLE',
    months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, status: index ? 'AFTER_BASIS' : 'AVAILABLE',
      basis: index ? null : basis, actualWon: index ? null : '0', planWon: index ? null : '0', gapWon: index ? null : '0',
      planSource: index ? null : { status: 'AVAILABLE', year: 2026, fromMonth: 1, toMonth: 1, label: '승인 계획' } })),
    scenarios: result.scenarios.map((scenario, scenarioIndex) => ({ id: scenario.id, name: scenario.name,
      months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, baselineOperatingProfitWon: index ? null : '0',
        adjustedOperatingProfitWon: index ? null : scenarioIndex ? '-25000000' : '0', baselineGapWon: index ? null : '0',
        adjustedGapWon: index ? null : scenarioIndex ? '-25000000' : '0', operatingProfitImpactWon: scenarioIndex ? '-25000000' : '0' })) })) };
  return result;
}

/**
 * 전사와 두 조직을 구분하는 합성 목업 기준 목록을 만든다.
 * Args: 없음.
 * Returns: 서버 응답 형태의 목업 인력 기준 조회 상태.
 * Raises: 없음. Side Effects: 없음. 파일·실제 인사 자료·API를 사용하지 않는다.
 */
function baselineFixture() {
  return { status: 'ready', catalog: { kind: 'WORKFORCE_BASELINES', source: 'MOCK', datasetId: 'workforce-demo-2026-v1', label: '2026 인력 기준 (목업)', year: 2026, asOf: '2026-01-01', items: [
    { organizationId: null, organizationName: '전사', organizationCode: null, headcount: 300, annualCostPerPersonWon: '60000000', annualCostWon: '18000000000' },
    { organizationId: '7', organizationName: '서비스사업부', organizationCode: 'SERVICE', headcount: 40, annualCostPerPersonWon: '70000000', annualCostWon: '2800000000' },
    { organizationId: '8', organizationName: 'AI사업부', organizationCode: 'AI', headcount: 60, annualCostPerPersonWon: '80000000', annualCostWon: '4800000000' }
  ] } };
}

test('기본 초안은 목업 기준을 선택하고 직접 입력값과 채용 인원·비용·월을 비워 둔다', () => {
  const draft = initialWorkforceDraft();
  assert.equal(draft.year, 2026);
  assert.equal(draft.moneyUnit, 'manwon');
  assert.equal(draft.baselineMode, 'mock');
  assert.equal(draft.baselineHeadcount, '');
  assert.equal(draft.annualCostPerPersonWon, '');
  assert.deepEqual(draft.scenarios.map(scenario => scenario.name), ['시나리오 A']);
  assert.deepEqual(draft.scenarios.map(scenario => scenario.id), ['scenario-1']);
  for (const scenario of draft.scenarios) {
    assert.equal(scenario.events.length, 1);
    assert.equal(scenario.events[0].type, 'HIRE');
    assert.equal(scenario.events[0].count, '');
    assert.equal(scenario.events[0].month, '');
    assert.equal(scenario.events[0].annualCostPerPersonWon, '');
  }
  assert.deepEqual(draft, initialWorkforceDraft());
});

test('선택한 100명·200명 시나리오와 명시한 월만 초안에 반영한다', () => {
  const source = [{ name: '100명 채용', hires: 100, month: 4 }, { name: '200명 채용', hires: 200 }, { name: '입퇴사 조정', hires: 0, exits: 20, month: 13 }];
  const before = structuredClone(source);
  const draft = initialWorkforceDraft(source);
  assert.equal(draft.scenarios[0].events[0].count, '100');
  assert.equal(draft.scenarios[0].events[0].month, '4');
  assert.equal(draft.scenarios[1].events[0].count, '200');
  assert.equal(draft.scenarios[1].events[0].month, '');
  assert.deepEqual(draft.scenarios[2].events.map(event => [event.type, event.count, event.month]), [['EXIT', '20', '']]);
  assert.deepEqual(source, before);
  assert.equal(new Set(draft.scenarios.flatMap(scenario => scenario.events.map(event => event.id))).size, 3);
});

test('명시한 입퇴사 0명은 현행 유지안이며 누락된 입력을 0명으로 만들지 않는다', () => {
  const sources = [{ name: '현행 유지', hires: 0, exits: 0, month: 7 }, { name: '미입력' }];
  const before = structuredClone(sources);
  const draft = initialWorkforceDraft(sources);
  assert.deepEqual(draft.scenarios[0].events, []);
  assert.equal(draft.scenarios[1].events.length, 1);
  assert.equal(draft.scenarios[1].events[0].count, '');
  assert.deepEqual(sources, before);
  const html = workforceMarkup({ draft: { ...draft, scenarios: [draft.scenarios[0]] } });
  assert.match(html, /입퇴사 없음 · 현재 인원 유지/);
  assert.doesNotMatch(html, /data-workforce-field="count"|data-workforce-field="month"/);
  assert.match(html, /data-workforce-action="add-event" data-workforce-scenario="scenario-1"/);
});

test('초기 화면은 시작 방법만 제시하고 편집 폼과 고정 결과 컨테이너를 보존한다', () => {
  const html = workforceMarkup();
  assert.match(html, /<h2>인력 시뮬레이션<\/h2>/);
  assert.match(html, /class="workforce-entry-source">2026년 · 전사 · 목업 인력 기준/);
  assert.match(html, /data-workforce-entry="examples">예시로 시작/);
  assert.match(html, /data-workforce-entry="manual">내 조건 입력/);
  assert.match(html, /id="workforceInputs" class="workforce-inputs" hidden>/);
  assert.doesNotMatch(html, /인력 운영 시뮬레이션 보고서|class="workforce-view-nav"/);
  assert.match(html, /id="workforceScenarioStudio" class="workforce-studio-shell">/);
  assert.match(html, /id="workforceForm"/);
  assert.match(html, /id="workforceResults"/);
  assert.match(html, /id="workforceError" class="workforce-error" role="alert" hidden/);
  assert.match(html, /id="workforceBaseline"/);
  assert.match(html, /<option value="mock" selected>목업 기준/);
  assert.match(html, /사용 가능한 인력 기준이 없습니다/);
  assert.doesNotMatch(html, /data-workforce-field="baselineHeadcount"|data-workforce-field="annualCostPerPersonWon" value=""/);
  assert.match(html, /data-workforce-baseline-ready="false" disabled/);
  assert.match(html, /min="1" max="1000000" step="1" data-workforce-field="count"/);
  assert.match(html, /maxlength="40"/);
  assert.match(html, /data-workforce-action="add-scenario"/);
  assert.match(html, /data-workforce-action="add-event" data-workforce-scenario="scenario-1"/);
  assert.match(html, /data-workforce-action="remove-event" data-workforce-scenario="scenario-1" data-workforce-event="event-1-1"/);
  assert.doesNotMatch(html, /workforce-comparison|data-workforce-waterfall|title="0원"/);
});

test('공통 단위는 한 곳에서 선택하고 빈 인건비에 금액을 자동 입력하지 않는다', () => {
  const html = workforceMarkup({ draft: { ...initialWorkforceDraft(), baselineMode: 'manual' } });
  assert.equal((html.match(/data-workforce-field="moneyUnit"/g) || []).length, 1);
  assert.match(html, /<option value="manwon" selected>만원/);
  assert.match(html, /<option value="won">원/);
  assert.match(html, /<option value="eok">억원/);
  assert.match(html, /placeholder="예: 6,000 또는 6천만원"/);
  assert.match(html, /data-workforce-money-hint="baseline" aria-live="polite"><\/small>/);
  assert.match(html, /data-workforce-money-hint="event-1-1" data-workforce-scenario="scenario-1" aria-live="polite">기준 인건비 사용/);
  assert.doesNotMatch(html, /value="6000"|value="60000000"|inputmode="decimal" data-workforce-field="annualCostPerPersonWon"/);
});

test('선택 단위와 명시한 한글 단위를 정확한 원 확인값으로 보여준다', () => {
  for (const [moneyUnit, value] of [['manwon', '6,000'], ['eok', '0.6'], ['won', '60,000,000']]) {
    const draft = initialWorkforceDraft([{ name: '채용', hires: 100, month: 7 }]);
    Object.assign(draft, { baselineMode: 'manual', moneyUnit, annualCostPerPersonWon: value });
    draft.scenarios[0].events[0].annualCostPerPersonWon = '7천만원';
    const html = workforceMarkup({ draft });
    assert.match(html, new RegExp(`<option value="${moneyUnit}" selected>`));
    assert.match(html, /data-workforce-money-hint="baseline"[^>]*>[^<]*60,000,000원/);
    assert.match(html, /data-workforce-money-hint="event-1-1"[^>]*>[^<]*70,000,000원/);
    assert.ok(html.includes(`value="${value}"`));
    assert.match(html, /value="7천만원"/);
  }
});

test('단위 없는 기존 초안은 원 단위를 유지하고 잘못된 금액을 확인값으로 만들지 않는다', () => {
  const draft = initialWorkforceDraft();
  delete draft.moneyUnit;
  delete draft.baselineMode;
  draft.annualCostPerPersonWon = '60000000';
  let html = workforceMarkup({ draft });
  assert.match(html, /<option value="won" selected>원/);
  assert.match(html, /data-workforce-money-hint="baseline"[^>]*>[^<]*60,000,000원/);
  draft.annualCostPerPersonWon = '6천만??';
  html = workforceMarkup({ draft });
  assert.match(html, /value="6천만\?\?"/);
  assert.match(html, /data-workforce-money-hint="baseline" aria-live="polite"><\/small>/);
  assert.doesNotMatch(html, /60,000,000원/);
});

test('0 인원·0원과 음수 및 양수 영업이익 영향을 구분해 표시한다', () => {
  const html = workforceMarkup({ result: fixtureResult() });
  assert.match(html, /<td>0명<\/td>/);
  assert.match(html, /title="0원">0원/);
  assert.match(html, /data-sign="negative" title="-125,000,000원">약 −1억/);
  assert.match(html, /data-sign="positive" title="\+250,000,000원">약 \+3억/);
  assert.match(html, /data-workforce-month="1" data-value="0"/);
  assert.match(html, />가정 비교<\/span>/);
  assert.doesNotMatch(html, /계획 대비|실적 대비|NaN|Infinity/);
});

test('정밀 원금액은 title에 보존하고 서버 증감과 영향 금액을 재계산하지 않는다', () => {
  const html = workforceMarkup({ result: fixtureResult() });
  assert.match(html, /title="9,007,199,254,740,993,123\.12원"/);
  assert.match(html, /약 90,071,992,547억/);
  assert.match(html, /title="\+125,000,000원"/);
  assert.match(html, /인건비 20,833,333\.333333333333원<\/title>/);
  assert.match(html, /data-value="20833333\.333333333333"/);
});

test('월별 인원과 비용이 없으면 0으로 채우거나 인원 선을 연결하지 않는다', () => {
  const result = fixtureResult();
  result.scenarios[0].months[1].headcount = null;
  result.scenarios[0].months[1].costWon = null;
  const html = workforceMarkup({ result });
  const path = html.match(/class="workforce-line" data-workforce-series="scenario-1"[^>]*><path d="([^"]*)"/)[1];
  assert.equal((path.match(/M/g) || []).length, 2);
  assert.doesNotMatch(html, /class="workforce-bar" data-workforce-series="scenario-1" data-workforce-month="2"/);
  assert.match(html, /class="workforce-bar" data-workforce-series="scenario-1" data-workforce-month="1" data-value="0"/);
});

test('입력·이름·식별자·가정과 오류 문구를 안전하게 이스케이프한다', () => {
  const draft = initialWorkforceDraft([{ name: '<img src=x>', hires: 100 }]);
  draft.baselineMode = 'manual';
  draft.scenarios[0].id = '" onfocus="bad';
  draft.annualCostPerPersonWon = '" autofocus';
  const result = fixtureResult();
  result.scenarios[0].name = '<script>이름</script>';
  result.assumptions.push('<img src=bad>');
  const html = workforceMarkup({ draft, result });
  assert.match(html, /value="&lt;img src=x&gt;"/);
  assert.match(html, /data-workforce-scenario="&quot; onfocus=&quot;bad"/);
  assert.match(html, /&lt;script&gt;이름&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=bad&gt;/);
  assert.doesNotMatch(html, /<script>|<img src=|" onfocus="bad/);
  const failed = workforceMarkup({ result, error: '<연결 오류>' });
  assert.match(failed, /role="alert">&lt;연결 오류&gt;/);
  assert.match(failed, /마지막 계산 결과입니다/);
  assert.match(failed, /workforce-comparison/);
});

test('퇴사는 기준 인건비를 사용하며 전체 작업 중 편집·추가·계산을 잠근다', () => {
  const draft = initialWorkforceDraft([{ name: '퇴사', exits: 20, month: 5 }]);
  const html = workforceMarkup({ draft });
  assert.match(html, /<option value="EXIT" selected>퇴사/);
  assert.match(html, /data-workforce-field="annualCostPerPersonWon" data-workforce-scenario="scenario-1" data-workforce-event="event-1-1" value="" placeholder="기준 인건비 적용" disabled/);
  const busy = workforceMarkup({ draft, busy: true });
  assert.match(busy, /id="workforceForm" aria-busy="true"/);
  assert.match(busy, /계산 중…/);
  assert.ok([...busy.matchAll(/<(?:input|select|button)\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
});

test('계산 가정은 접어 두고 다른 종류의 결과는 표시하지 않는다', () => {
  const html = workforceMarkup({ result: fixtureResult() });
  assert.match(html, /<details class="workforce-assumptions"><summary>계산 가정/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  const other = workforceMarkup({ result: { ...fixtureResult(), kind: 'MONTHLY_REPORT' } });
  assert.doesNotMatch(other, /workforce-comparison|data-workforce-waterfall/);
});

test('기본 목업 기준은 전사 인원·비용을 읽기 전용으로 표시하고 직접 입력을 요구하지 않는다', () => {
  const draft = initialWorkforceDraft(), baselineContext = baselineFixture();
  const before = structuredClone({ draft, baselineContext });
  const html = workforceMarkup({ draft, baselineContext });
  assert.match(html, /<strong>전사<\/strong><span class="workforce-mock-badge">목업/);
  assert.match(html, /2026-01-01 기준/);
  assert.match(html, /<dt>현재 인원<\/dt><dd>300명<\/dd>/);
  assert.match(html, /title="60,000,000원">6,000만 원/);
  assert.match(html, /title="18,000,000,000원">180억 원/);
  assert.match(html, /실제 인사 자료와 무관한 가정값/);
  assert.ok(html.indexOf('class="workforce-baseline-summary"') < html.indexOf('class="workforce-baseline-options"'));
  assert.match(html, /<details class="workforce-baseline-options"><summary>기준 방식·연도 변경/);
  assert.match(html, /data-workforce-baseline-ready="true">조건 적용하고 비교/);
  assert.doesNotMatch(html, /data-workforce-field="baselineHeadcount"|data-workforce-field="annualCostPerPersonWon" value=/);
  assert.deepEqual({ draft, baselineContext }, before);
});

test('조직 선택은 정확히 같은 조직 기준만 표시하고 인건비 단독 비교는 전사 기준을 쓴다', () => {
  for (const [profitTarget, name, count, perPerson] of [['company', '전사', '300', '6,000'], ['none', '전사', '300', '6,000'], ['7', '서비스사업부', '40', '7,000'], ['8', 'AI사업부', '60', '8,000']]) {
    const html = workforceBaselineMarkup({ draft: { ...initialWorkforceDraft(), profitTarget }, baselineContext: baselineFixture() });
    assert.ok(html.includes(`<strong>${name}</strong>`));
    assert.ok(html.includes(`<dd>${count}명</dd>`));
    assert.ok(html.includes(`>${perPerson}만 원</span>`));
    assert.doesNotMatch(html, /data-workforce-field="baselineHeadcount"|data-workforce-scenario/);
    assert.equal((html.match(/data-workforce-field="year"/g) || []).length, 1);
  }
});

test('목업 조회 전·조회 중·실패·없는 조직·다른 연도는 임의 값을 넣지 않고 계산을 잠근다', () => {
  const draft = initialWorkforceDraft();
  const cases = [
    [{ status: 'idle' }, draft, '사용 가능한 인력 기준이 없습니다'],
    [{ status: 'loading', catalog: baselineFixture().catalog }, draft, '인력 기준을 불러오는 중'],
    [{ status: 'error', error: '<조회 오류>' }, draft, '&lt;조회 오류&gt;'],
    [baselineFixture(), { ...draft, profitTarget: '99' }, '선택한 범위의 인력 기준이 없습니다'],
    [baselineFixture(), { ...draft, year: 2027 }, '2026년 목업 기준입니다']
  ];
  for (const [baselineContext, current, message] of cases) {
    const html = workforceMarkup({ draft: current, baselineContext });
    assert.ok(html.includes(message));
    assert.match(html, /data-workforce-baseline-ready="false" disabled/);
    assert.doesNotMatch(html, /workforce-baseline-summary|<dd>300명|<조회 오류>/);
  }
});

test('중복 조직·잘못된 기준 값·목업 아닌 출처는 사용 가능한 기준으로 표시하지 않는다', () => {
  for (const change of [
    context => context.catalog.items.push(context.catalog.items[0]),
    context => context.catalog.items[0].headcount = null,
    context => context.catalog.items[0].annualCostPerPersonWon = 'invalid',
    context => context.catalog.items[0].annualCostPerPersonWon = '0',
    context => context.catalog.datasetId = '',
    context => context.catalog.source = 'ERP'
  ]) {
    const baselineContext = baselineFixture();
    change(baselineContext);
    const html = workforceMarkup({ baselineContext });
    assert.match(html, /data-workforce-baseline-ready="false" disabled/);
    assert.doesNotMatch(html, /workforce-baseline-summary/);
  }
});

test('목업 요약과 결과는 출처를 명시하고 이름·기준일·오류를 이스케이프한다', () => {
  const baselineContext = baselineFixture();
  baselineContext.catalog.items[0].organizationName = '<img src=x>';
  baselineContext.catalog.label = '<script>기준</script>';
  baselineContext.catalog.asOf = '" onmouseover="bad';
  const result = { ...fixtureResult(), baselineSource: { source: 'MOCK', label: '합성 기준' } };
  const html = workforceMarkup({ baselineContext, result });
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /&lt;script&gt;기준&lt;\/script&gt;/);
  assert.match(html, /&quot; onmouseover=&quot;bad/);
  assert.match(html, /<span class="workforce-mock-badge">목업 인력 기준<\/span>/);
  assert.doesNotMatch(html, /<img|<script|" onmouseover="bad/);
});

test('직접 입력 전환과 방식 없는 기존 초안은 입력값을 보존하며 목업 장애의 영향을 받지 않는다', () => {
  for (const baselineMode of ['manual', undefined]) {
    const draft = { ...initialWorkforceDraft(), baselineMode, baselineHeadcount: '0', annualCostPerPersonWon: '9,150' };
    const html = workforceMarkup({ draft, baselineContext: { status: 'error' } });
    assert.match(html, /<option value="manual" selected>직접 입력/);
    assert.match(html, /data-workforce-field="baselineHeadcount" value="0"/);
    assert.match(html, /data-workforce-field="annualCostPerPersonWon" value="9,150"/);
    assert.match(html, /data-workforce-baseline-ready="true">조건 적용하고 비교/);
    assert.doesNotMatch(html, /workforce-baseline-summary|불러오지 못했습니다/);
  }
});

test('계산 후 비교 결과를 조건보다 먼저 표시하고 세부 보기와 편집은 접어 둔다', () => {
  const result = fixtureResult();
  const html = workforceMarkup({ result });
  assert.ok(html.indexOf('id="workforceResults"') < html.indexOf('id="workforceInputs"'));
  assert.ok(html.indexOf('id="workforceBasis"') < html.indexOf('id="workforceScenarioStudio"'));
  assert.match(html, /class="workforce-view-nav"/);
  assert.match(html, /data-workforce-chat="overview" aria-pressed="true">비교/);
  assert.match(html, /data-workforce-chat="allocation" aria-pressed="false">월별 배치/);
  assert.match(html, /data-workforce-chat="cost" aria-pressed="false">인건비/);
  assert.match(html, /data-workforce-chat="profit" aria-pressed="false">손익/);
  assert.match(html, /<details class="workforce-other-views"><summary>세부 보기/);
  assert.match(html, /id="workforceInputs" class="workforce-inputs">/);
  assert.match(html, /id="workforceSettings" class="workforce-settings"><summary>/);
  assert.match(workforceMarkup({ result, focus: 'settings' }), /id="workforceInputs" class="workforce-inputs" open>/);
  assert.match(workforceMarkup({ result, entryMode: 'examples' }), /data-workforce-entry="examples">다음 예시 질문/);
  assert.match(workforceMarkup({ result, entryMode: 'examples', exampleActive: true }), /data-workforce-entry="manual">내 조건으로 돌아가기/);
  assert.match(workforceMarkup({ entryMode: 'examples', exampleActive: true }), /data-workforce-entry="manual">내 조건으로 돌아가기/);
  assert.match(workforceMarkup({ result, focus: 'cost' }), /data-workforce-focus="cost"/);
  assert.match(workforceMarkup({ result, focus: '<img>' }), /data-workforce-focus="overview"/);
});

/**
 * 업무 배치 보기는 계산 전·후와 미적용 편집 중에 폼을 조건 편집 접기 밖에 표시한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 폼 숨김, 중복, 편집값 소실.
 * Side Effects: 메모리 HTML만 생성한다.
 */
test('월별 배치 보기에서 폼을 열어 두고 작성 중인 입력을 보존한다', function allocationEditorVisibility() {
  const result = fixtureResult();
  const edit = { month: '8', name: '결산 지원', count: '4' };
  for (const options of [{}, { result }, { result, allocationEdit: edit }]) {
    const html = workforceMarkup({ ...options, focus: 'allocation' });
    const section = html.match(/<section id="workforceAllocationSettings"[\s\S]*?<\/section>/)?.[0] || '';
    assert.match(section, /id="workforceAllocationForm"/);
    assert.match(section, />배치 적용<\/button>/);
    assert.equal([...html.matchAll(/id="workforceAllocationForm"/g)].length, 1);
    assert.ok(html.indexOf(section) < html.indexOf('id="workforceResults"'));
    assert.match(html, /id="workforceInputs" class="workforce-inputs">/);
    if (options.allocationEdit) {
      assert.match(section, /value="8" selected>8월/);
      assert.match(section, /value="결산 지원"/);
      assert.match(section, /value="4" type="number"/);
    }
  }
});

test('첫 입력 경로는 기준 확인과 조건 편집이며 고정 식별자와 세부 폼 값을 보존한다', () => {
  const draft = initialWorkforceDraft();
  draft.scenarios[0].events[0] = { ...draft.scenarios[0].events[0], count: '120', month: '8' };
  const before = structuredClone(draft);
  const html = workforceMarkup({ draft, baselineContext: baselineFixture(), entryMode: 'manual' });
  const form = html.slice(html.indexOf('<form id="workforceForm"'), html.indexOf('</form>') + 7);
  assert.match(form, /id="workforceBasis"/);
  assert.match(form, /id="workforceSettings" class="workforce-settings"><summary>/);
  assert.match(form, /data-workforce-field="count"[^>]*value="120"/);
  assert.match(form, /data-workforce-field="month"[^>]*>[\s\S]*?<option value="8" selected>8월/);
  assert.doesNotMatch(form, /id="workforceScenarioStudio"/);
  for (const id of ['workforceForm', 'workforceBasis', 'workforceSettings', 'workforceScenarioStudio', 'workforceScenarioStudioContent', 'workforceResults']) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `${id}는 한 번만 존재해야 한다`);
  }
  assert.match(html, /<div id="workforceResults" aria-live="polite" tabindex="-1"><\/div>/);
  assert.match(html, /id="workforceInputs" class="workforce-inputs" open>/);
  assert.match(html, /id="workforceScenarioStudio" class="workforce-studio-shell" open/);
  assert.doesNotMatch(html, /class="workforce-view-nav"|class="workforce-result-section-heading"/);
  assert.deepEqual(draft, before);
});

test('인건비 증감 미리보기는 같은 시나리오의 서버 연간·월별 값과 인원 문맥을 보존한다', () => {
  const result = fixtureResult();
  result.scenarios[1].months[0].manMonths = 200;
  result.scenarios[1].months[0].deltaManMonths = -10;
  result.scenarios[1].months[1].deltaCostWon = null;
  const html = workforceMarkup({ result, profitScenarioId: 'scenario-2', focus: 'cost' });
  const preview = html.slice(html.indexOf('id="workforceResults"'), html.indexOf('id="workforceInputs"'));
  assert.match(preview, /시나리오 B/);
  assert.match(preview, /기준 연간 인건비/);
  assert.match(preview, /title="-250,000,000원"/);
  assert.match(preview, /data-workforce-cost-cell="headcount:1">200명/);
  assert.match(preview, /data-workforce-cost-cell="manMonths:1">200 M\/M/);
  assert.match(preview, /data-workforce-cost-cell="deltaManMonths:1">-10 M\/M/);
  assert.match(preview, /data-workforce-cost-cell="deltaCostWon:1"><span class="workforce-money" data-sign="positive" title="\+20,833,333\.333333333333원"/);
  assert.match(preview, /data-workforce-cost-cell="deltaCostWon:2"><span class="workforce-muted">미확인/);
  assert.doesNotMatch(preview, /id="workforceHeadcount"|id="workforceProfit"|workforce-comparison/);
});

test('인건비 보기는 선택안 비용 표와 차트만 표시하고 다른 결과 패널을 렌더링하지 않는다', () => {
  const result = profitFixtureResult(), before = structuredClone(result);
  const html = workforceMarkup({ result, profitScenarioId: 'scenario-2', focus: 'cost' });
  const preview = html.slice(html.indexOf('id="workforceResults"'), html.indexOf('id="workforceInputs"'));
  assert.match(preview, /data-workforce-result-view="cost" aria-label="인건비 보기"/);
  assert.match(preview, /<option value="scenario-2" selected>시나리오 B/);
  assert.match(preview, /title="-250,000,000원"/);
  assert.match(preview, /class="workforce-bar" data-workforce-series="scenario-2" data-workforce-month="1" data-value="20833333\.333333333333"/);
  assert.doesNotMatch(preview, /data-workforce-series="scenario-1"|class="workforce-line"|id="workforceHeadcount"|id="workforceProfit"|workforce-comparison/);
  const zero = workforceMarkup({ result, profitScenarioId: 'scenario-1', focus: 'cost' });
  assert.match(zero, /data-workforce-cost-cell="costWon:1"><span class="workforce-money" title="0원">0원/);
  assert.deepEqual(result, before);
});

test('인원 보기는 선택안의 서버 M/M와 증감·인원 차트만 표시하고 영·음수·결측을 구분한다', () => {
  const result = profitFixtureResult();
  result.baseline.annualManMonths = 1200;
  Object.assign(result.scenarios[1], { annualManMonths: 600, deltaManMonths: -600 });
  Object.assign(result.scenarios[1].months[0], { headcount: 0, manMonths: 0, deltaManMonths: -100 });
  Object.assign(result.scenarios[1].months[1], { headcount: null, manMonths: null, deltaManMonths: null });
  const before = structuredClone(result);
  const html = workforceMarkup({ result, profitScenarioId: 'scenario-2', focus: 'headcount' });
  const preview = html.slice(html.indexOf('id="workforceResults"'), html.indexOf('id="workforceInputs"'));
  assert.match(preview, /data-workforce-result-view="headcount"/);
  assert.match(preview, /id="workforceHeadcount"/);
  assert.match(preview, /<select data-workforce-profit-scenario>/);
  assert.match(preview, /<option value="scenario-2" selected>시나리오 B/);
  assert.match(preview, /<dt>기준 연간 투입량<\/dt><dd>1,200 M\/M/);
  assert.match(preview, /<dt>가정 적용 투입량<\/dt><dd>600 M\/M/);
  assert.match(preview, /<dt>연간 투입 증감<\/dt><dd>-600 M\/M/);
  assert.match(preview, /data-workforce-headcount-cell="headcount:1">0명/);
  assert.match(preview, /data-workforce-headcount-cell="manMonths:1">0 M\/M/);
  assert.match(preview, /data-workforce-headcount-cell="deltaManMonths:1">-100 M\/M/);
  assert.match(preview, /data-workforce-headcount-cell="headcount:2">미확인/);
  assert.match(preview, /data-workforce-headcount-cell="manMonths:2">—/);
  assert.match(preview, /class="workforce-baseline"/);
  assert.match(preview, /class="workforce-line" data-workforce-series="scenario-2"/);
  assert.doesNotMatch(preview, /data-workforce-series="scenario-1"|class="workforce-bar"|id="workforceCost"|id="workforceProfit"|workforce-comparison|workforce-money/);
  const path = preview.match(/data-workforce-series="scenario-2"[^>]*><path d="([^"]*)"/)[1];
  assert.equal((path.match(/M/g) || []).length, 2);
  assert.deepEqual(result, before);
});

test('영업이익 보기는 선택 시나리오의 연결 결과만 보여주고 다른 결과를 숨긴다', () => {
  const result = profitFixtureResult(), before = structuredClone(result);
  const html = workforceMarkup({ result, profitScenarioId: 'scenario-2', focus: 'profit' });
  const preview = html.slice(html.indexOf('id="workforceResults"'), html.indexOf('id="workforceInputs"'));
  assert.match(preview, /data-workforce-result-view="profit" aria-label="영업이익 보기"/);
  assert.match(preview, /id="workforceProfit"/);
  assert.match(preview, /<option value="scenario-2" selected>시나리오 B/);
  assert.match(preview, /data-profit-cell="actualWon:1"><span title="0원">0원/);
  assert.match(preview, /data-profit-cell="adjustedOperatingProfitWon:1"><span title="-25,000,000원"/);
  assert.match(preview, /data-profit-cell="adjustedOperatingProfitWon:2"><span class="workforce-profit-missing">—/);
  assert.doesNotMatch(preview, /id="workforceCost"|id="workforceHeadcount"|workforce-comparison|class="workforce-bar"|class="workforce-line"/);
  assert.deepEqual(result, before);
});

test('손익 연결이 없거나 기준이 맞지 않으면 가정 영업이익을 만들지 않고 설정을 안내한다', () => {
  for (const result of [fixtureResult(), { ...profitFixtureResult(), inputs: { year: 2027 } }]) {
    const html = workforceMarkup({ result, focus: 'profit' });
    const preview = html.slice(html.indexOf('id="workforceResults"'), html.indexOf('id="workforceInputs"'));
    assert.match(preview, /id="workforceProfit"/);
    assert.match(preview, /연결된 월별 영업이익이 없습니다|손익 연결 기준을 확인하지 못했습니다/);
    assert.match(preview, /설정에서 전사 또는 조직의 영업이익을 선택하고 확정본과 같은 연도로 계산해 주세요/);
    assert.doesNotMatch(preview, /data-profit-cell|<svg|title="0원"|125,000,000|250,000,000|id="workforceCost"|id="workforceHeadcount"/);
  }
});

test('전체 보기와 설정 보기는 전체 결과를 유지하고 집중 보기의 직전 결과 선택은 계산 중 잠근다', () => {
  const result = profitFixtureResult();
  for (const focus of ['overview', 'settings']) {
    const html = workforceMarkup({ result, focus });
    assert.match(html, /id="workforceCost"/);
    assert.match(html, /id="workforceHeadcount"/);
    assert.match(html, /id="workforceProfit"/);
    assert.match(html, /workforce-comparison/);
    assert.match(html, /<details class="workforce-assumptions">/);
  }
  for (const focus of ['cost', 'headcount', 'profit']) {
    const html = workforceMarkup({ result, focus, previewPending: true, profitScenarioId: 'scenario-2' });
    const preview = html.slice(html.indexOf('id="workforceResults"'), html.indexOf('id="workforceInputs"'));
    assert.match(html, /새 조건 계산 중 · 아래는 직전 조건의 미리보기입니다/);
    assert.ok([...preview.matchAll(/<select\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
    assert.match(preview, /<option value="scenario-2" selected>/);
  }
});

test('전체 인건비 조정은 비율·적용월을 시나리오별로 입력하며 공란은 임의 적용하지 않는다', () => {
  const draft = initialWorkforceDraft([{ name: 'A' }, { name: 'B' }]);
  draft.scenarios[0].payAdjustment = { ratePercent: '-2.5', month: '7' };
  draft.scenarios[1].payAdjustment = { ratePercent: '', month: '' };
  const html = workforceMarkup({ draft });
  assert.match(html, /data-workforce-field="payRatePercent" data-workforce-scenario="scenario-1" value="-2.5"/);
  assert.match(html, /data-workforce-field="payMonth" data-workforce-scenario="scenario-1" required/);
  assert.match(html, /<option value="7" selected>7월부터/);
  assert.match(html, /data-workforce-field="payMonth" data-workforce-scenario="scenario-2"><option value="" selected/);
  assert.doesNotMatch(html, /data-workforce-field="payRatePercent"[^>]* value="5"/);
  draft.scenarios[0].payAdjustment.ratePercent = '" autofocus';
  const busy = workforceMarkup({ draft, busy: true });
  assert.match(busy, /value="&quot; autofocus"/);
  assert.ok([...busy.matchAll(/<(?:input|select|button)\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
});

test('새 조건 계산 중에는 직전 미리보기를 명시하고 결과 선택 동작을 잠근다', () => {
  const html = workforceMarkup({ result: fixtureResult(), previewPending: true });
  assert.match(html, /role="status">새 조건 계산 중 · 아래는 직전 조건의 미리보기입니다/);
  assert.match(html, /id="workforceCost"/);
  assert.match(html, /<select data-workforce-profit-scenario disabled>/);
  assert.doesNotMatch(workforceMarkup({ result: fixtureResult() }), /직전 조건의 미리보기/);
});
