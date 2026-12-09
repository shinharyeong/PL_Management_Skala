import test from 'node:test';
import assert from 'node:assert/strict';
import { initialWorkforceDraft as createWorkforceDraft } from './workforce-view.js';
import { currentWorkspaceSelection, presetWorkforceDraft, updateWorkforceField, editWorkforceRows, duplicateWorkforceScenario, workforcePayload, workforceProfitRequest, selectedWorkforceBaseline, createWorkforceEditor, applyWorkforceInlineField, applyWorkforcePatch, workforceChatContext, createWorkforceComposer, applyWorkforceComposer, workforceExampleDraft, hasCompleteWorkforceBaseline } from './workforce-state.js';

/**
 * 비교안 복제가 입퇴사·인건비 조정·단위·운영 조건을 보존하고 원본과 독립적인지 검사한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 값 손실 또는 원본 변경.
 * Side Effects: 메모리 초안만 사용한다.
 */
test('운영안 복제는 모든 비용 가정과 운영 기준을 보존하고 독립된 식별자를 만든다', function duplicateCompleteScenario() {
  const draft = inlineDraft();
  draft.constraints = { requiredAnnualManMonths: '12500', maxAdditionalCostWon: '50000' };
  Object.assign(draft.scenarios[0].events[0], { hireType: 'EXPERIENCED', annualCostPerPersonWon: '12000', oneTimeCostPerPersonWon: '300' });
  draft.scenarios[0].events.push({ id: 'exit-1', type: 'EXIT', count: '2', month: '9', oneTimeCostPerPersonWon: '2000' });
  draft.scenarios[0].payAdjustment = { month: '8', ratePercent: '3' };
  const before = structuredClone(draft), { draft: next, scenarioId } = duplicateWorkforceScenario(draft, 'scenario-1');
  const copied = next.scenarios.find(item => item.id === scenarioId);
  assert.equal(next.scenarios.length, 3);
  assert.equal(copied.name, '채용안 · 비교');
  assert.notEqual(scenarioId, 'scenario-1');
  assert.deepEqual(copied.payAdjustment, draft.scenarios[0].payAdjustment);
  assert.deepEqual(copied.events.map(({ id, ...event }) => event), draft.scenarios[0].events.map(({ id, ...event }) => event));
  assert.deepEqual(next.constraints, draft.constraints);
  for (const key of ['year', 'moneyUnit', 'profitTarget', 'baselineMode', 'baselineHeadcount', 'annualCostPerPersonWon']) assert.equal(next[key], draft[key]);
  const eventIds = next.scenarios.flatMap(item => item.events.map(event => event.id));
  assert.equal(eventIds.length, new Set(eventIds).size);
  copied.events[0].count = '5'; copied.payAdjustment.ratePercent = '10'; next.constraints.maxAdditionalCostWon = '0';
  assert.deepEqual(draft, before);
  assert.deepEqual(next.scenarios[0], before.scenarios[0]);
});

/**
 * 기존 이름과 충돌하는 비교안에 고유 접미사를 붙이고 긴 이름의 길이를 제한한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 이름 또는 ID 충돌.
 * Side Effects: 메모리 초안만 사용한다.
 */
test('복제 이름은 40자 안에서 중복을 피하고 다른 시나리오의 이벤트 ID도 재사용하지 않는다', function duplicateNamesAndIds() {
  const draft = inlineDraft();
  draft.scenarios[0].name = '가'.repeat(80);
  draft.scenarios[1].name = '가'.repeat(35) + ' · 비교';
  draft.scenarios[1].events = [{ id: 'scenario-3-event-1', type: 'HIRE', count: '1', month: '1', annualCostPerPersonWon: '' }];
  const { draft: next, scenarioId } = duplicateWorkforceScenario(draft, 'scenario-1');
  const copied = next.scenarios.find(item => item.id === scenarioId);
  assert.ok(copied.name.length <= 40);
  assert.equal(copied.name, '가'.repeat(33) + ' · 비교 2');
  assert.equal(copied.events[0].id, 'scenario-3-event-2');
});

/**
 * 현행 유지안을 임의 입퇴사 없이 복제하고 상한·없는 대상을 원본 변경 없이 거부한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 상한 또는 실패 원자성 위반.
 * Side Effects: 메모리 초안만 사용한다.
 */
test('현행 유지 복제와 복제 한도·잘못된 대상 처리는 원본을 보존한다', function duplicateLimits() {
  const draft = inlineDraft(), before = JSON.stringify(draft);
  const first = duplicateWorkforceScenario(draft, 'scenario-2');
  assert.deepEqual(first.draft.scenarios.at(-1).events, []);
  const second = duplicateWorkforceScenario(first.draft, 'scenario-2');
  assert.equal(second.draft.scenarios.at(-1).name, '현행 유지 · 비교 2');
  assert.throws(() => duplicateWorkforceScenario(second.draft, 'scenario-2'), /최대 4개/);
  assert.throws(() => duplicateWorkforceScenario(draft, 'unknown'), /다시 선택/);
  const malformed = structuredClone(draft); malformed.scenarios[0].events = null;
  assert.throws(() => duplicateWorkforceScenario(malformed, 'scenario-1'), /입퇴사 조건/);
  const ambiguous = structuredClone(draft); ambiguous.scenarios[1].id = 'scenario-1';
  assert.throws(() => duplicateWorkforceScenario(ambiguous, 'scenario-1'), /다시 선택/);
  assert.equal(JSON.stringify(draft), before);
});

/**
 * 구상·단위 전환·자연어 후속 문맥에서 채용 유형과 일회성 금액을 손실 없이 유지한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 단위·필드 손실.
 * Side Effects: 메모리 초안만 변경한다.
 */
test('채용 유형과 일회성 비용은 구상에서 선택하고 단위를 바꿔도 원값을 보존한다', function eventCostUnits() {
  const draft = inlineDraft(), editor = createWorkforceComposer(draft, 'hire', 'scenario-1');
  editor.values.hireType = 'EXPERIENCED'; editor.values.annualCostPerPersonWon = '1억';
  editor.values.oneTimeCostPerPersonWon = '150만원';
  const next = applyWorkforceComposer(draft, editor);
  const first = workforcePayload(next).scenarios[0].events[0];
  assert.equal(first.hireType, 'EXPERIENCED');
  assert.equal(first.annualCostPerPersonWon, '100000000');
  assert.equal(first.oneTimeCostPerPersonWon, '1500000');
  updateWorkforceField(next, { workforceField: 'moneyUnit' }, 'eok');
  assert.equal(next.scenarios[0].events[0].oneTimeCostPerPersonWon, '0.015');
  assert.deepEqual(workforcePayload(next).scenarios[0].events[0], first);
  assert.equal(draft.scenarios[0].events[0].oneTimeCostPerPersonWon, undefined);
});

/**
 * 채팅 편집에서 퇴직 비용은 독립 적용하고 채용 전용 단가·유형은 허용하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 적용 대상 또는 비용 해제 오류.
 * Side Effects: 메모리 초안만 변경한다.
 */
test('퇴직 일회성 비용은 직접 편집·영 비용 해제하며 채용 단가를 추정하지 않는다', function inlineExitCost() {
  const draft = inlineDraft(); draft.scenarios[0].events[0].type = 'EXIT';
  const editor = createWorkforceEditor(draft, 'events', {}, 'scenario-1');
  const next = applyWorkforceInlineField(draft, editor, 'oneTimeCostPerPersonWon', '3천만원', {});
  assert.equal(workforcePayload(next).scenarios[0].events[0].oneTimeCostPerPersonWon, '30000000');
  assert.throws(() => applyWorkforceInlineField(next, editor, 'eventAnnualCostPerPersonWon', '1억', {}), /채용 항목/);
  assert.throws(() => applyWorkforceInlineField(next, editor, 'oneTimeCostPerPersonWon', '-1', {}));
  assert.throws(() => applyWorkforceInlineField(next, editor, 'oneTimeCostPerPersonWon', '1000000000000.000001원', {}), /1조원/);
  const cleared = applyWorkforceInlineField(next, editor, 'oneTimeCostPerPersonWon', '0', {});
  assert.equal(workforcePayload(cleared).scenarios[0].events[0].oneTimeCostPerPersonWon, '0');
});

/**
 * 서버 도구의 원 단위 이벤트를 화면 단위로 바꿔 복원하고 채팅 문맥에 같은 조건을 전달한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 필드 손실·원값 변경.
 * Side Effects: 메모리 객체만 생성한다.
 */
test('자연어 채용 변경의 일회성 비용과 유형은 초안 및 재계산 요청으로 이어진다', function patchedEventCost() {
  const draft = inlineDraft();
  const next = applyWorkforcePatch(draft, { settings: {}, replaceScenarios: false, scenarioUpdates: [{ id: 'scenario-1', events: [
    { type: 'HIRE', count: 100, month: 7, hireType: 'NEW_GRAD', oneTimeCostPerPersonWon: '1234567.123456' }
  ] }] }, {}, {});
  const event = workforcePayload(next).scenarios[0].events[0];
  assert.equal(event.oneTimeCostPerPersonWon, '1234567.123456');
  assert.equal(event.hireType, 'NEW_GRAD');
  assert.equal(event.annualCostPerPersonWon, undefined);
});

/**
 * 기존 직접 입력 계약을 검증하는 초안을 명시적으로 만든다.
 * Args: scenarios(시나리오). Returns: 직접 입력 초안. Raises: 없음. Side Effects: 없음.
 */
function initialWorkforceDraft(scenarios) {
  return { ...createWorkforceDraft(scenarios), baselineMode: 'manual' };
}

/**
 * 직접 편집 검증용으로 채용안과 현행 유지안을 가진 완성된 초안을 만든다.
 * Args: 없음. Returns: 인원·단가·기간이 명시된 독립 초안.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function inlineDraft() {
  return { ...initialWorkforceDraft([{ name: '채용안', hires: 100, month: 7 }, { name: '현행 유지', hires: 0, exits: 0 }]),
    baselineHeadcount: '1000', annualCostPerPersonWon: '6000', moneyUnit: 'manwon', profitTarget: 'none' };
}

/**
 * 소수 원 단가를 포함한 선택 가능한 고정 목업 기준을 만든다.
 * Args: 없음. Returns: 단위 보존 검증에 사용하는 합성 카탈로그 상태.
 * Raises: 없음. Side Effects: 파일·네트워크 없이 메모리 객체만 생성한다.
 */
function inlineBaseline() {
  return { status: 'ready', catalog: { kind: 'WORKFORCE_BASELINES', source: 'MOCK', datasetId: 'inline-fixture-2026', year: 2026,
    items: [{ organizationId: null, organizationName: '전사', headcount: 300, annualCostPerPersonWon: '60000000.123456', annualCostWon: '18000000037.0368' }] } };
}

test('방향 선택은 입력 스냅샷만 만들고 적용할 때 같은 항목과 별도 단가를 보존한다', () => {
  const draft = inlineDraft();
  draft.scenarios[0].events[0].annualCostPerPersonWon = '8000';
  draft.constraints = { requiredAnnualManMonths: '12000', maxAdditionalCostWon: '100000' };
  const before = structuredClone(draft), editor = createWorkforceComposer(draft, 'hire', 'scenario-1');
  editor.values.count = '200'; editor.values.month = '8';
  assert.deepEqual(draft, before);
  const changed = applyWorkforceComposer(draft, editor);
  assert.equal(changed.scenarios[0].events[0].count, '200');
  assert.equal(changed.scenarios[0].events[0].month, '8');
  assert.equal(changed.scenarios[0].events[0].annualCostPerPersonWon, '8000');
  assert.deepEqual(changed.scenarios[1], before.scenarios[1]);
  assert.deepEqual(changed.constraints, before.constraints);
  assert.deepEqual(draft, before);
});

test('새 퇴직 조건은 실제 채용을 유지하며 빈 입력 자리만 대체한다', () => {
  const draft = inlineDraft(), editor = createWorkforceComposer(draft, 'exit', 'scenario-1');
  assert.equal(editor.eventId, ''); assert.equal(editor.values.month, '');
  editor.values.count = '50'; editor.values.month = '10';
  const changed = applyWorkforceComposer(draft, editor);
  assert.deepEqual(changed.scenarios[0].events[0], draft.scenarios[0].events[0]);
  assert.equal(changed.scenarios[0].events[1].type, 'EXIT');
  assert.equal(changed.scenarios[0].events[1].annualCostPerPersonWon, '');
  const blank = createWorkforceDraft(), exit = createWorkforceComposer(blank, 'exit');
  exit.values = { count: '10', month: '4', ratePercent: '' };
  assert.equal(applyWorkforceComposer(blank, exit).scenarios[0].events.length, 1);
  assert.equal(applyWorkforceComposer(blank, exit).scenarios[0].events[0].type, 'EXIT');
});

test('조정률 영과 현행 유지는 명시적으로 반영하며 다른 운영안을 유지한다', () => {
  const blank = createWorkforceDraft(), pay = createWorkforceComposer(blank, 'pay');
  pay.values.ratePercent = '0'; pay.values.month = '7';
  const adjusted = applyWorkforceComposer(blank, pay);
  assert.deepEqual(adjusted.scenarios[0].events, []);
  assert.deepEqual(adjusted.scenarios[0].payAdjustment, { month: '7', ratePercent: '0' });
  const draft = inlineDraft();
  draft.scenarios[0].payAdjustment = { month: '8', ratePercent: '5' };
  const maintained = applyWorkforceComposer(draft, createWorkforceComposer(draft, 'keep', 'scenario-1'));
  assert.deepEqual(maintained.scenarios[0].events, []);
  assert.equal(maintained.scenarios[0].payAdjustment, undefined);
  assert.deepEqual(maintained.scenarios[1], draft.scenarios[1]);
});

test('선택형 설정의 결측·범위·사라진 항목은 일부 반영 없이 거절한다', () => {
  const draft = inlineDraft(), before = structuredClone(draft);
  for (const values of [{ month: '', count: '100' }, { month: '13', count: '100' }, { month: '7', count: '0' }, { month: '7', count: '1000001' }]) {
    assert.throws(() => applyWorkforceComposer(draft, { ...createWorkforceComposer(draft, 'hire'), values }));
    assert.deepEqual(draft, before);
  }
  assert.throws(() => applyWorkforceComposer(draft, { ...createWorkforceComposer(draft, 'hire'), eventId: 'deleted' }), /바뀌었습니다/);
  assert.throws(() => createWorkforceComposer(draft, 'exit', 'scenario-1', draft.scenarios[0].events[0].id), /같은 구분/);
  assert.throws(() => createWorkforceComposer(draft, 'unknown'), /방향/);
});

test('운영 기준은 미설정·0·큰 예산을 구분하며 시나리오와 목업 기준을 보존한다', () => {
  const draft = inlineDraft(), editor = createWorkforceEditor(draft, 'criteria', {});
  assert.equal(editor.values.requiredAnnualManMonths, '');
  assert.equal(Object.hasOwn(workforcePayload(draft), 'constraints'), false);
  const required = applyWorkforceInlineField(draft, editor, 'requiredAnnualManMonths', '12600', {});
  const both = applyWorkforceInlineField(required, createWorkforceEditor(required, 'criteria', {}), 'maxAdditionalCostWon', '0억원', {});
  assert.deepEqual(workforcePayload(both).constraints, { requiredAnnualManMonths: 12600, maxAdditionalCostWon: '0' });
  assert.deepEqual(both.scenarios, draft.scenarios);
  assert.equal(draft.constraints, undefined);
  const cleared = applyWorkforceInlineField(both, createWorkforceEditor(both, 'criteria', {}), 'requiredAnnualManMonths', '', {});
  assert.deepEqual(workforcePayload(cleared).constraints, { maxAdditionalCostWon: '0' });
  const large = applyWorkforceInlineField(cleared, createWorkforceEditor(cleared, 'criteria', {}), 'maxAdditionalCostWon', '1000000000000000000원', {});
  assert.equal(workforcePayload(large).constraints.maxAdditionalCostWon, '1000000000000000000');
});

test('필요 투입량 범위와 예산 오류는 초안을 바꾸지 않고 단위 변경은 예산까지 원자적으로 보존한다', () => {
  const draft = { ...inlineDraft(), constraints: { requiredAnnualManMonths: '12000', maxAdditionalCostWon: '300000.0000000001' } };
  const before = structuredClone(draft), editor = createWorkforceEditor(draft, 'criteria', {});
  for (const value of ['-1', '0.5', '12000001', 'NaN']) assert.throws(() => applyWorkforceInlineField(draft, editor, 'requiredAnnualManMonths', value, {}));
  assert.throws(() => applyWorkforceInlineField(draft, editor, 'maxAdditionalCostWon', '-2억', {}));
  assert.deepEqual(draft, before);
  updateWorkforceField(draft, { workforceField: 'moneyUnit' }, 'eok');
  assert.equal(draft.constraints.maxAdditionalCostWon, '30.00000000000001');
  assert.equal(workforcePayload(draft).constraints.maxAdditionalCostWon, '3000000000.000001');
  draft.constraints.maxAdditionalCostWon = '잘못된 예산';
  const invalid = structuredClone(draft);
  assert.throws(() => updateWorkforceField(draft, { workforceField: 'moneyUnit' }, 'won'));
  assert.deepEqual(draft, invalid);
});

test('자연어 운영 기준은 부분 변경·해제를 보존하고 다른 연도·조직에 이전 조건을 재사용하지 않는다', () => {
  const draft = { ...inlineDraft(), constraints: { requiredAnnualManMonths: '12600', maxAdditionalCostWon: '300000' } };
  const patch = { settings: { maxAdditionalCostWon: '0' }, scenarioUpdates: [], replaceScenarios: false };
  const next = applyWorkforcePatch(draft, patch, {}, {});
  assert.deepEqual(workforcePayload(next).constraints, { requiredAnnualManMonths: 12600, maxAdditionalCostWon: '0' });
  const cleared = applyWorkforcePatch(next, { ...patch, settings: { maxAdditionalCostWon: null } }, {}, {});
  assert.deepEqual(workforcePayload(cleared).constraints, { requiredAnnualManMonths: 12600 });
  const moved = applyWorkforcePatch(draft, { ...patch, settings: { year: 2027, requiredAnnualManMonths: 13000 } }, {}, {});
  assert.deepEqual(workforcePayload(moved).constraints, { requiredAnnualManMonths: 13000 });
  updateWorkforceField(next, { workforceField: 'profitTarget' }, 'company');
  assert.equal(next.constraints, undefined);
  const preset = presetWorkforceDraft(draft, [{ name: '유지', hires: 0, exits: 0 }]);
  assert.deepEqual(preset.constraints, draft.constraints);
  const context = workforceChatContext({ draft, revision: 2, view: 'workforce', selectedMonth: 7 }, {});
  assert.equal(context.selectedMonth, 7);
  assert.deepEqual(context.draft.constraints, draft.constraints);
});

/**
 * 채팅 직접 입력에 목업 조회가 필요한 경우와 값 검증의 경계를 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 목업 의존·부분 입력·유효성 처리 문제.
 * Side Effects: 메모리 초안만 사용한다.
 */
test('채팅에 인원과 단가가 있으면 목업 오류와 무관하며 한쪽 변경만 기존 기준을 사용한다', function completeBaselineOverridesMock() {
  const draft = { ...inlineDraft(), baselineMode: 'mock', baselineHeadcount: '', annualCostPerPersonWon: '' };
  const unavailable = { status: 'error', error: '목업 조회 실패' };
  const patch = { settings: { baselineMode: 'manual', baselineHeadcount: 30, annualCostPerPersonWon: '60000000' }, scenarioUpdates: [], replaceScenarios: false };
  assert.equal(hasCompleteWorkforceBaseline(patch.settings), true);
  const direct = applyWorkforcePatch(draft, patch, unavailable, {});
  assert.equal(direct.baselineMode, 'manual');
  assert.equal(workforcePayload(direct).baselineHeadcount, 30);
  assert.equal(workforcePayload(direct).annualCostPerPersonWon, '60000000');
  assert.deepEqual(direct.scenarios, draft.scenarios);
  const partial = { ...patch, settings: { baselineHeadcount: 0 } };
  assert.equal(hasCompleteWorkforceBaseline(partial.settings), false);
  assert.throws(() => applyWorkforcePatch(draft, partial, unavailable, {}), /목업 조회 실패/);
  const countOnly = applyWorkforcePatch(draft, partial, inlineBaseline(), {});
  assert.equal(workforcePayload(countOnly).baselineHeadcount, 0);
  assert.equal(workforcePayload(countOnly).annualCostPerPersonWon, '60000000.123456');
  assert.throws(() => applyWorkforcePatch(draft, { ...patch, settings: { ...patch.settings, baselineHeadcount: -1 } }, unavailable, {}), /기준 인원/);
  assert.equal(draft.baselineMode, 'mock');
});

/**
 * 예시 단계를 건너뛰어도 현재 작업의 조건이 예시에 넘어가지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 예시 입력·변경 범위 문제.
 * Side Effects: 메모리의 초안과 계산 요청만 사용한다.
 */
test('예시 단계마다 기준값과 필요한 가정만 새로 적용하고 현재 작업을 보존한다', function isolatedWorkforceExamples() {
  const current = { ...inlineDraft(), year: '2027', moneyUnit: 'eok', profitTarget: '17', constraints: { requiredAnnualManMonths: '5000', maxAdditionalCostWon: '9' } };
  current.scenarios[0].payAdjustment = { month: '1', ratePercent: '10' };
  current.scenarios[0].allocations = [{ month: 3, name: '원래 업무', count: 20 }];
  const original = structuredClone(current);
  const first = workforceExampleDraft(current, '1');
  assert.equal(first.profitTarget, '17');
  assert.equal(first.year, '2027');
  assert.equal(first.moneyUnit, 'eok');
  assert.equal(first.baselineMode, 'manual');
  const firstPayload = workforcePayload(first);
  assert.deepEqual(firstPayload, { year: 2027, baselineHeadcount: 30, annualCostPerPersonWon: '60000000',
    scenarios: [{ id: 'scenario-1', name: '현행 유지안', events: [] }] });
  const allocations = [{ month: 1, name: '결산 지원', count: 4 }, { month: 1, name: '시스템 전환', count: 5 }, { month: 2, name: '시스템 전환', count: 6 }];
  const second = workforcePayload(workforceExampleDraft(current, 2));
  assert.equal(second.scenarios.length, 1);
  assert.deepEqual(second.scenarios[0].allocations, allocations);
  assert.equal(second.constraints, undefined);
  const third = workforcePayload(workforceExampleDraft(current, 3));
  assert.deepEqual(third.scenarios[0].allocations, allocations);
  assert.deepEqual(third.scenarios[1].allocations, allocations);
  assert.deepEqual(third.scenarios[1].events, [{ type: 'HIRE', count: 3, month: 2 }]);
  assert.equal(third.constraints, undefined);
  const fourth = workforcePayload(workforceExampleDraft(current, 4));
  assert.deepEqual(fourth.scenarios, third.scenarios);
  assert.deepEqual(fourth.constraints, { requiredAnnualManMonths: 380, maxAdditionalCostWon: '200000000' });
  assert.throws(() => workforceExampleDraft(current, 5), /예시 단계/);
  assert.deepEqual(current, original);
});

test('인라인 목업 편집은 단위를 보존한 스냅샷이며 변경 시에만 독립 직접 입력으로 전환한다', () => {
  const baseline = inlineBaseline();
  const draft = { ...inlineDraft(), baselineMode: 'mock', baselineHeadcount: '', annualCostPerPersonWon: '' };
  const original = structuredClone({ draft, baseline });
  const editor = createWorkforceEditor(draft, 'cost-setting', baseline);
  assert.equal(editor.values.baselineHeadcount, '300');
  assert.equal(editor.values.annualCostPerPersonWon, '6000.0000123456');
  assert.equal(editor.error, '');
  const next = applyWorkforceInlineField(draft, editor, 'annualCostPerPersonWon', '0.8억', baseline);
  assert.equal(next.baselineMode, 'manual');
  assert.equal(next.baselineHeadcount, '300');
  assert.equal(next.annualCostPerPersonWon, '8000');
  assert.equal(workforcePayload(next).annualCostPerPersonWon, '80000000');
  assert.equal(Object.hasOwn(workforcePayload(next), 'baselineRef'), false);
  assert.deepEqual({ draft, baseline }, original);
  const countEditor = createWorkforceEditor(draft, 'baseline', baseline);
  const zero = applyWorkforceInlineField(draft, countEditor, 'baselineHeadcount', '0', baseline);
  assert.equal(workforcePayload(zero).baselineHeadcount, 0);
  assert.equal(workforcePayload(zero).annualCostPerPersonWon, '60000000.123456');
});

test('인라인 단가는 원·만원·억원과 명시 단위를 원 소수 여섯 자리까지 정확히 전달한다', () => {
  for (const [unit, input] of [['won', '60000000.123456'], ['manwon', '6000.0000123456'], ['eok', '0.60000000123456']]) {
    const draft = { ...inlineDraft(), moneyUnit: unit };
    const original = structuredClone(draft);
    const editor = createWorkforceEditor(draft, 'cost-setting', {});
    const next = applyWorkforceInlineField(draft, editor, 'annualCostPerPersonWon', input, {});
    assert.equal(workforcePayload(next).annualCostPerPersonWon, '60000000.123456');
    assert.deepEqual(next.scenarios, draft.scenarios);
    assert.deepEqual(draft, original);
    const explicit = applyWorkforceInlineField(draft, editor, 'annualCostPerPersonWon', '6천만원', {});
    assert.equal(workforcePayload(explicit).annualCostPerPersonWon, '60000000');
  }
});

test('인라인 편집은 선택한 시나리오의 선택 이벤트만 변경하고 퇴사 전환에서만 채용 단가를 제거한다', () => {
  const draft = inlineDraft();
  draft.scenarios[1].events = [
    { id: 'event-b1', type: 'HIRE', count: '30', month: '3', annualCostPerPersonWon: '7000' },
    { id: 'event-b2', type: 'HIRE', count: '20', month: '9', annualCostPerPersonWon: '8000' }
  ];
  const original = structuredClone(draft);
  const editor = createWorkforceEditor(draft, 'events', {}, 'scenario-2', 'event-b2');
  assert.equal(editor.scenarioId, 'scenario-2');
  assert.equal(editor.eventId, 'event-b2');
  assert.equal(editor.values.count, '20');
  const next = applyWorkforceInlineField(draft, editor, 'count', '200', {});
  assert.deepEqual(next.scenarios[0], original.scenarios[0]);
  assert.deepEqual(next.scenarios[1].events[0], original.scenarios[1].events[0]);
  assert.deepEqual(next.scenarios[1].events[1], { ...original.scenarios[1].events[1], count: '200' });
  const exit = applyWorkforceInlineField(next, editor, 'type', 'EXIT', {});
  assert.equal(exit.scenarios[1].events[1].annualCostPerPersonWon, '');
  assert.equal(exit.scenarios[1].events[1].month, '9');
  assert.equal(exit.scenarios[1].events[1].count, '200');
  assert.equal(workforcePayload(exit).scenarios[1].events[0].annualCostPerPersonWon, '70000000');
  assert.equal(Object.hasOwn(workforcePayload(exit).scenarios[1].events[1], 'annualCostPerPersonWon'), false);
  assert.deepEqual(draft, original);
});

test('빈 현행 유지안의 새 이벤트는 입력한 필드만 채우고 빈 인원·월로 계산하지 않는다', () => {
  const draft = inlineDraft(), before = structuredClone(draft);
  const countEditor = createWorkforceEditor(draft, 'events', {}, 'scenario-2');
  assert.equal(countEditor.eventId, '');
  assert.equal(countEditor.values.count, '');
  assert.equal(countEditor.values.month, '');
  const countOnly = applyWorkforceInlineField(draft, countEditor, 'count', '50', {});
  assert.deepEqual(countOnly.scenarios[1].events[0], { id: 'scenario-2-event-1', type: 'HIRE', count: '50', month: '', annualCostPerPersonWon: '' });
  assert.throws(() => workforcePayload(countOnly), /적용월/);
  const monthEditor = createWorkforceEditor(countOnly, 'month', {}, 'scenario-2', 'scenario-2-event-1');
  const complete = applyWorkforceInlineField(countOnly, monthEditor, 'month', '8', {});
  assert.deepEqual(workforcePayload(complete).scenarios[1].events, [{ type: 'HIRE', count: 50, month: 8 }]);
  const monthFirst = applyWorkforceInlineField(draft, createWorkforceEditor(draft, 'month', {}, 'scenario-2'), 'month', '7', {});
  assert.equal(monthFirst.scenarios[1].events[0].count, '');
  assert.throws(() => workforcePayload(monthFirst), /입퇴사 인원/);
  assert.deepEqual(draft, before);
});

test('인라인 인원·월·비용의 빈값과 범위 오류는 원본을 바꾸지 않고 거부한다', () => {
  const draft = inlineDraft(), before = structuredClone(draft);
  const cases = [
    ['baseline', 'baselineHeadcount', ['', '-1', '1.5', '1000001', 'NaN']],
    ['events', 'count', ['', '0', '-1', '2.5', '1000001', '1e3']],
    ['month', 'month', ['', '0', '13', '7.5']],
    ['cost-setting', 'annualCostPerPersonWon', ['', '0', '-1', 'NaN', '1e6', '100000001', '0.00000000001']]
  ];
  for (const [key, field, values] of cases) {
    const editor = createWorkforceEditor(draft, key, {}, 'scenario-1');
    for (const value of values) {
      assert.throws(() => applyWorkforceInlineField(draft, editor, field, value, {}), undefined, `${key}/${field}/${value}`);
      assert.deepEqual(draft, before);
    }
  }
  assert.throws(() => applyWorkforceInlineField(draft, createWorkforceEditor(draft, 'events', {}, 'scenario-1'), 'annualCostPerPersonWon', '7000', {}), /설정/);
  assert.throws(() => applyWorkforceInlineField(draft, { key: 'events', scenarioId: 'missing', eventId: '' }, 'count', '1', {}), /시나리오/);
  assert.throws(() => applyWorkforceInlineField(draft, { key: 'events', scenarioId: 'scenario-1', eventId: 'missing' }, 'count', '1', {}), /항목/);
  assert.deepEqual(draft, before);
});

test('인라인 인상률은 선택안에만 적용하고 적용월이 없으면 계산을 요구하지 않는다', () => {
  const draft = inlineDraft(), before = structuredClone(draft);
  const editor = createWorkforceEditor(draft, 'pay-rate', {}, 'scenario-2');
  const rateOnly = applyWorkforceInlineField(draft, editor, 'ratePercent', '+5%', {});
  assert.deepEqual(rateOnly.scenarios[1].payAdjustment, { month: '', ratePercent: '5' });
  assert.throws(() => workforcePayload(rateOnly), /조정 적용월/);
  assert.deepEqual(rateOnly.scenarios[0], before.scenarios[0]);
  const monthEditor = createWorkforceEditor(rateOnly, 'pay-rate', {}, 'scenario-2');
  const complete = applyWorkforceInlineField(rateOnly, monthEditor, 'month', '8', {});
  assert.deepEqual(workforcePayload(complete).scenarios[1].payAdjustment, { month: 8, ratePercent: '5' });
  const zero = applyWorkforceInlineField(complete, createWorkforceEditor(complete, 'pay-rate', {}, 'scenario-2'), 'ratePercent', '0', {});
  assert.deepEqual(workforcePayload(zero).scenarios[1].payAdjustment, { month: 8, ratePercent: '0' });
  for (const [input, expected] of [['00005', '5'], ['-00003', '-3'], ['+00005.1250%', '5.1250']]) {
    const normalized = applyWorkforceInlineField(complete, createWorkforceEditor(complete, 'pay-rate', {}, 'scenario-2'), 'ratePercent', input, {});
    assert.equal(workforcePayload(normalized).scenarios[1].payAdjustment.ratePercent, expected);
  }
  for (const value of ['', '-100', '1000.0001', '5.00001', 'NaN', 'Infinity']) {
    assert.throws(() => applyWorkforceInlineField(draft, editor, 'ratePercent', value, {}));
  }
  assert.deepEqual(draft, before);
});

test('목업 기준 조회 실패는 인라인 스냅샷에서 알리고 기준 변경과 원본 수정은 거부한다', () => {
  const draft = { ...inlineDraft(), baselineMode: 'mock', baselineHeadcount: '', annualCostPerPersonWon: '' };
  const before = structuredClone(draft), context = { status: 'error', error: '합성 조회 실패' };
  const editor = createWorkforceEditor(draft, 'baseline', context);
  assert.equal(editor.error, '합성 조회 실패');
  assert.equal(editor.values.baselineHeadcount, '');
  assert.throws(() => applyWorkforceInlineField(draft, editor, 'baselineHeadcount', '10', context), /합성 조회 실패/);
  assert.deepEqual(draft, before);
});

test('명시한 시나리오·이벤트가 사라진 편집은 첫 항목을 대신 수정하지 않는다', () => {
  const draft = inlineDraft(), before = structuredClone(draft);
  const scenarioEditor = createWorkforceEditor(draft, 'events', {}, 'removed-scenario');
  assert.equal(scenarioEditor.scenarioId, 'removed-scenario');
  assert.equal(scenarioEditor.values.count, '');
  assert.match(scenarioEditor.error, /시나리오/);
  assert.throws(() => applyWorkforceInlineField(draft, scenarioEditor, 'count', '1', {}), /시나리오/);
  const eventEditor = createWorkforceEditor(draft, 'month', {}, 'scenario-1', 'removed-event');
  assert.equal(eventEditor.scenarioId, 'scenario-1');
  assert.equal(eventEditor.eventId, 'removed-event');
  assert.equal(eventEditor.values.month, '');
  assert.match(eventEditor.error, /항목/);
  assert.throws(() => applyWorkforceInlineField(draft, eventEditor, 'month', '1', {}), /항목/);
  const initial = createWorkforceEditor(draft, 'events', {});
  assert.equal(initial.scenarioId, 'scenario-1');
  assert.equal(initial.eventId, draft.scenarios[0].events[0].id);
  assert.equal(initial.values.count, '100');
  assert.deepEqual(draft, before);
});

test('현재 완료 실행의 허용 화면만 한 번 적용한다', () => {
  const selection = { view: 'workforce', selectedRunId: 'run-2', scenarios: [] };
  assert.equal(currentWorkspaceSelection(selection, 'run-2', ''), selection);
  assert.equal(currentWorkspaceSelection(selection, 'run-1', ''), null);
  assert.equal(currentWorkspaceSelection(selection, 'run-2', 'run-2'), null);
  assert.equal(currentWorkspaceSelection({ ...selection, view: 'goal' }, 'run-2', ''), null);
});

test('채용 100명과 200명 선택은 수동 기준을 보존하고 월을 만들지 않는다', () => {
  const draft = initialWorkforceDraft();
  Object.assign(draft, { baselineHeadcount: '1000', annualCostPerPersonWon: '60000000.123456', year: '2027', moneyUnit: 'won' });
  const result = presetWorkforceDraft(draft, [{ name: '100명 채용', hires: 100, exits: 0, month: null }, { name: '200명 채용', hires: 200, exits: 0 }]);
  assert.equal(result.baselineHeadcount, '1000');
  assert.equal(result.annualCostPerPersonWon, '60000000.123456');
  assert.equal(result.year, '2027');
  assert.deepEqual(result.scenarios.map(item => item.events.map(event => [event.type, event.count, event.month])), [[['HIRE', '100', '']], [['HIRE', '200', '']]]);
  assert.equal(draft.scenarios[0].events[0].count, '');
});

test('빈 필수 입력은 0으로 전송하지 않고 정확한 비용 문자열을 보존한다', () => {
  const draft = initialWorkforceDraft([{ name: '채용', hires: 100, month: 7 }]);
  draft.moneyUnit = 'won';
  assert.throws(() => workforcePayload(draft), /인건비/);
  draft.annualCostPerPersonWon = '60000000.123456';
  assert.throws(() => workforcePayload(draft), /현재 인원/);
  draft.baselineHeadcount = '0';
  assert.deepEqual(workforcePayload(draft), { year: 2026, baselineHeadcount: 0, annualCostPerPersonWon: '60000000.123456', scenarios: [{ id: 'scenario-1', name: '채용', events: [{ type: 'HIRE', count: 100, month: 7 }] }] });
  draft.scenarios[0].events[0].month = '';
  assert.throws(() => workforcePayload(draft), /적용월/);
});

test('퇴사 유형 변경은 채용 단가를 제거하고 다른 입력은 변경하지 않는다', () => {
  const draft = initialWorkforceDraft([{ name: '조건', hires: 1, month: 1 }]);
  const event = draft.scenarios[0].events[0];
  event.annualCostPerPersonWon = '100';
  const dataset = { workforceScenario: 'scenario-1', workforceEvent: event.id, workforceField: 'type' };
  assert.equal(updateWorkforceField(draft, dataset, 'EXIT'), true);
  assert.equal(event.annualCostPerPersonWon, '');
  assert.equal(event.count, '1');
  assert.equal(updateWorkforceField(draft, { ...dataset, workforceField: '__proto__' }, 'x'), false);
  assert.equal(updateWorkforceField(draft, { ...dataset, workforceEvent: 'other' }, 'HIRE'), false);
});

test('추가·삭제 후 ID 중복 없이 경계를 유지한다', () => {
  const draft = initialWorkforceDraft([{ name: 'A' }, { name: 'B' }]);
  editWorkforceRows(draft, { workforceAction: 'remove-scenario', workforceScenario: 'scenario-1' });
  editWorkforceRows(draft, { workforceAction: 'add-scenario' });
  assert.equal(new Set(draft.scenarios.map(item => item.id)).size, 2);
  for (let i = 0; i < 2; i++) editWorkforceRows(draft, { workforceAction: 'add-scenario' });
  assert.throws(() => editWorkforceRows(draft, { workforceAction: 'add-scenario' }), /4개/);
  const scenario = draft.scenarios[0];
  assert.equal(editWorkforceRows(draft, { workforceAction: 'remove-event', workforceScenario: scenario.id, workforceEvent: scenario.events[0].id }), true);
  assert.deepEqual(scenario.events, []);
  editWorkforceRows(draft, { workforceAction: 'add-event', workforceScenario: scenario.id });
  editWorkforceRows(draft, { workforceAction: 'add-event', workforceScenario: scenario.id });
  editWorkforceRows(draft, { workforceAction: 'remove-event', workforceScenario: scenario.id, workforceEvent: scenario.events[0].id });
  editWorkforceRows(draft, { workforceAction: 'add-event', workforceScenario: scenario.id });
  assert.equal(new Set(scenario.events.map(item => item.id)).size, 2);
});

test('현행 유지안을 그대로 전송하고 마지막 입퇴사 행을 지워도 기준 입력을 보존한다', () => {
  const draft = initialWorkforceDraft([{ name: '현행 유지', hires: 0, exits: 0 }, { name: '채용', hires: 100, month: 7 }]);
  Object.assign(draft, { baselineHeadcount: '1000', annualCostPerPersonWon: '6000', year: '2027', moneyUnit: 'manwon' });
  assert.deepEqual(workforcePayload(draft).scenarios[0], { id: 'scenario-1', name: '현행 유지', events: [] });
  const scenario = draft.scenarios[1];
  assert.equal(editWorkforceRows(draft, { workforceAction: 'remove-event', workforceScenario: scenario.id, workforceEvent: scenario.events[0].id }), true);
  const payload = workforcePayload(draft);
  assert.deepEqual(payload.scenarios.map(item => item.events), [[], []]);
  assert.equal(payload.baselineHeadcount, 1000);
  assert.equal(payload.annualCostPerPersonWon, '60000000');
  editWorkforceRows(draft, { workforceAction: 'remove-scenario', workforceScenario: scenario.id });
  assert.throws(() => editWorkforceRows(draft, { workforceAction: 'remove-scenario', workforceScenario: 'scenario-1' }), /하나 이상/);
  editWorkforceRows(draft, { workforceAction: 'add-event', workforceScenario: 'scenario-1' });
  assert.throws(() => workforcePayload(draft), /입퇴사 인원/);
});

test('공통 단위와 명시 단위를 구분해 원 계약으로 변환한다', () => {
  const draft = initialWorkforceDraft([{ name: '채용', hires: 100, month: 7 }]);
  Object.assign(draft, { moneyUnit: 'manwon', baselineHeadcount: '100', annualCostPerPersonWon: '6,000' });
  draft.scenarios[0].events[0].annualCostPerPersonWon = '0.8억';
  assert.equal(workforcePayload(draft).annualCostPerPersonWon, '60000000');
  assert.equal(workforcePayload(draft).scenarios[0].events[0].annualCostPerPersonWon, '80000000');
  draft.annualCostPerPersonWon = '6천만원';
  assert.equal(workforcePayload(draft).annualCostPerPersonWon, '60000000');
});

test('단위 변경은 기준·채용별 비용과 새 시나리오의 기준 단위를 보존한다', () => {
  const draft = initialWorkforceDraft([{ name: '채용', hires: 100, month: 7 }]);
  Object.assign(draft, { moneyUnit: 'manwon', baselineHeadcount: '100', annualCostPerPersonWon: '6,000' });
  draft.scenarios[0].events[0].annualCostPerPersonWon = '8천만원';
  const before = workforcePayload(draft);
  assert.equal(updateWorkforceField(draft, { workforceField: 'moneyUnit' }, 'eok'), true);
  assert.equal(draft.annualCostPerPersonWon, '0.6');
  assert.equal(draft.scenarios[0].events[0].annualCostPerPersonWon, '0.8');
  assert.deepEqual(workforcePayload(draft), before);
  const replacement = presetWorkforceDraft(draft, [{ name: '새 조건', hires: 1, month: 1 }]);
  assert.equal(replacement.moneyUnit, 'eok');
  assert.equal(workforcePayload(replacement).annualCostPerPersonWon, '60000000');
  updateWorkforceField(draft, { workforceField: 'moneyUnit' }, 'won');
  assert.deepEqual(workforcePayload(draft), before);
});

test('부분 입력이 하나라도 있으면 단위나 앞선 금액을 일부 변경하지 않는다', () => {
  const draft = initialWorkforceDraft([{ name: '채용', hires: 100, month: 7 }]);
  Object.assign(draft, { moneyUnit: 'manwon', annualCostPerPersonWon: '6000' });
  draft.scenarios[0].events[0].annualCostPerPersonWon = '아직 미정';
  const original = structuredClone(draft);
  assert.throws(() => updateWorkforceField(draft, { workforceField: 'moneyUnit' }, 'eok'));
  assert.deepEqual(draft, original);
});

test('구형 단위 없는 초안은 원으로 읽고 빈 선택 단가와 소수 원을 보존한다', () => {
  const draft = initialWorkforceDraft([{ name: '채용', hires: 1, month: 1 }]);
  delete draft.moneyUnit;
  Object.assign(draft, { baselineHeadcount: '0', annualCostPerPersonWon: '1.123456' });
  const original = workforcePayload(draft);
  updateWorkforceField(draft, { workforceField: 'moneyUnit' }, 'eok');
  assert.equal(draft.annualCostPerPersonWon, '0.00000001123456');
  assert.equal(draft.scenarios[0].events[0].annualCostPerPersonWon, '');
  assert.deepEqual(workforcePayload(draft), original);
});

test('손익 연결은 같은 연도의 실제 확정본·조직 식별자만 전송한다', () => {
  const draft = initialWorkforceDraft();
  const context = { basis: { id: '35', year: 2026, month: 10 }, organizations: [{ id: '7', name: '합성사업부' }] };
  updateWorkforceField(draft, { workforceField: 'profitTarget' }, 'company');
  assert.deepEqual(workforceProfitRequest(draft, context), { masterId: '35', organizationId: null });
  updateWorkforceField(draft, { workforceField: 'profitTarget' }, '7');
  assert.deepEqual(workforceProfitRequest(draft, context), { masterId: '35', organizationId: '7' });
  assert.throws(() => workforceProfitRequest(draft, { ...context, organizations: [] }), /연결 조직/);
  assert.throws(() => workforceProfitRequest(draft, { ...context, basis: null }), /확정본/);
  draft.year = '2027';
  assert.throws(() => workforceProfitRequest(draft, context), /연도/);
  updateWorkforceField(draft, { workforceField: 'profitTarget' }, 'none');
  assert.equal(workforceProfitRequest(draft, context), null);
  delete draft.profitTarget;
  assert.equal(workforceProfitRequest(draft, null), null);
});

test('새 시나리오에서도 선택한 손익 조직을 보존하고 잘못된 대상은 거절한다', () => {
  const draft = initialWorkforceDraft();
  assert.equal(updateWorkforceField(draft, { workforceField: 'profitTarget' }, '7'), true);
  const replaced = presetWorkforceDraft(draft, [{ name: '추가 조건', hires: 10, month: 7 }]);
  assert.equal(replaced.profitTarget, '7');
  assert.equal(updateWorkforceField(draft, { workforceField: 'profitTarget' }, 'other'), false);
  assert.equal(draft.profitTarget, '7');
});

test('목업 기준은 숫자 대신 데이터셋·조직 참조만 보내고 단가 변경을 막는다', () => {
  const draft = createWorkforceDraft([{ name: '추가 채용', hires: 100, month: 7 }]);
  const catalog = { kind: 'WORKFORCE_BASELINES', source: 'MOCK', datasetId: 'fixture-2026', year: 2026,
    items: [{ organizationId: null, organizationName: '전사', headcount: 4000, annualCostPerPersonWon: '91500000', annualCostWon: '366000000000' },
      { organizationId: '8', organizationName: 'AI사업부', headcount: 300, annualCostPerPersonWon: '120000000', annualCostWon: '36000000000' }] };
  const context = { status: 'ready', catalog };
  assert.equal(draft.baselineMode, 'mock');
  assert.deepEqual(workforcePayload(draft, context).baselineRef, { datasetId: 'fixture-2026', organizationId: null });
  assert.equal(Object.hasOwn(workforcePayload(draft, context), 'baselineHeadcount'), false);
  assert.equal(Object.hasOwn(workforcePayload(draft, context), 'annualCostPerPersonWon'), false);
  assert.equal(updateWorkforceField(draft, { workforceField: 'baselineHeadcount' }, '999'), false);
  assert.equal(updateWorkforceField(draft, { workforceField: 'annualCostPerPersonWon' }, '1'), false);
  updateWorkforceField(draft, { workforceField: 'profitTarget' }, '8');
  assert.equal(selectedWorkforceBaseline(draft, context).headcount, 300);
  assert.deepEqual(workforcePayload(draft, context).baselineRef, { datasetId: 'fixture-2026', organizationId: '8' });
  const replaced = presetWorkforceDraft(draft, [{ name: '조건 변경', hires: 200, month: 7 }]);
  assert.equal(replaced.baselineMode, 'mock');
  assert.equal(workforcePayload(replaced, context).baselineRef.organizationId, '8');
  updateWorkforceField(draft, { workforceField: 'baselineMode' }, 'manual');
  assert.equal(updateWorkforceField(draft, { workforceField: 'baselineHeadcount' }, '200'), true);
  assert.equal(updateWorkforceField(draft, { workforceField: 'baselineMode' }, 'other'), false);
});

test('목업 기준의 누락·다른 연도·다른 조직·중복을 전사값으로 대신하지 않는다', () => {
  const draft = createWorkforceDraft([{ name: '현행 유지', hires: 0, exits: 0 }]);
  const catalog = { kind: 'WORKFORCE_BASELINES', source: 'MOCK', datasetId: 'fixture-2026', year: 2026,
    items: [{ organizationId: null, organizationName: '전사', headcount: 4000, annualCostPerPersonWon: '91500000', annualCostWon: '366000000000' }] };
  assert.throws(() => workforcePayload(draft, {}), /불러온/);
  assert.throws(() => workforcePayload(draft, { status: 'loading', catalog }), /불러온/);
  const context = { status: 'ready', catalog };
  draft.year = 2027;
  assert.throws(() => workforcePayload(draft, context), /연도/);
  draft.year = 2026; draft.profitTarget = '8';
  assert.throws(() => workforcePayload(draft, context), /조직/);
  draft.profitTarget = 'none';
  assert.equal(workforcePayload(draft, context).baselineRef.organizationId, null);
  catalog.items.push({ ...catalog.items[0] });
  assert.throws(() => workforcePayload(draft, context), /조직/);
});
