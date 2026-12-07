import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceScenarioStudioMarkup } from './workforce-scenario-view.js';

/**
 * 선택안·빈 조건·복합 조건을 가진 시나리오 편집 초안을 구성한다.
 * Args: 없음. Returns: 실제 업무 자료를 포함하지 않는 독립 초안.
 * Raises: 없음. Side Effects: 메모리 객체만 만들며 API·파일·계산 결과를 생성하지 않는다.
 */
function studioDraft() {
  return { year: 2026, baselineMode: 'mock', scenarios: [
    { id: 'a', name: '성장안', events: [{ id: 'hire-a', type: 'HIRE', count: '', month: '', annualCostPerPersonWon: '' }] },
    { id: 'b', name: '효율화안', events: [{ id: 'hire-b', type: 'HIRE', count: '50', month: '7', annualCostPerPersonWon: '9000' }, { id: 'exit-b', type: 'EXIT', count: '20', month: '9' }], payAdjustment: { ratePercent: '-3', month: '10' } },
    { id: 'c', name: '현행 유지안', events: [] }
  ] };
}

test('운영안과 검토 방향을 먼저 고르며 빈 초안에 인원과 적용월을 만들지 않는다', () => {
  const draft = studioDraft(), before = structuredClone(draft);
  const html = workforceScenarioStudioMarkup({ draft, selectedScenarioId: 'a' });
  assert.match(html, /aria-label="시나리오 설계"/);
  assert.match(html, /data-workforce-compose-scenario="a" aria-pressed="true"/);
  assert.equal((html.match(/data-workforce-compose-mode=/g) || []).length, 4);
  for (const mode of ['hire', 'exit', 'pay', 'keep']) assert.ok(html.includes(`data-workforce-compose-mode="${mode}" aria-pressed="false"`));
  assert.match(html, /조건 선택 전/);
  assert.doesNotMatch(html, /월 미정 · 인원 미정 채용/);
  assert.match(html, /변경할 항목을 선택하세요/);
  assert.doesNotMatch(html, /data-workforce-compose-field=|data-workforce-compose-apply=|data-workforce-compose-value=/);
  assert.match(html, /목업 인력 기준 · 2026/);
  assert.deepEqual(draft, before);
});

test('채용 방향은 현재 편집값과 명시적인 인원·월 선택만 제공한다', () => {
  const editor = { scenarioId: 'a', eventId: 'hire-a', values: { count: '', month: '' }, error: '' };
  const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode: 'hire', editor });
  assert.match(html, /data-workforce-compose-mode="hire" aria-pressed="true"/);
  assert.match(html, /data-workforce-compose-field="count" aria-label="채용 인원" value="" placeholder="인원"/);
  assert.match(html, /<option value="" selected>월 선택<\/option>/);
  for (const count of [50, 100, 200]) assert.ok(html.includes(`data-workforce-compose-target="count" data-workforce-compose-value="${count}" aria-pressed="false"`));
  assert.equal((html.match(/data-workforce-compose-field="month"/g) || []).length, 1);
  assert.doesNotMatch(html, /data-workforce-compose-target="month"|ws-thought-map|ws-connections|ws-thought-hub/);
  assert.match(html, /data-workforce-compose-apply="true"(?: disabled)?>조건 적용하고 비교/);
  assert.match(html, /아직 계산에 반영되지 않았습니다/);
  assert.match(html, /data-workforce-compose-apply="true" disabled/);
  assert.match(html, /인원과 적용월을 선택하세요/);
  assert.doesNotMatch(html, /data-workforce-compose-target="count"[^>]*aria-pressed="true"/);
});

test('복합 시나리오의 원래 조건을 모두 보여 주고 지정한 입퇴사만 편집 대상으로 표시한다', () => {
  const draft = studioDraft();
  draft.scenarios[1].events.push({ id: 'exit-b-later', type: 'EXIT', count: '10', month: '12' });
  const before = structuredClone(draft);
  const editor = { scenarioId: 'b', eventId: 'exit-b', values: { count: '20', month: '9' }, error: '' };
  const html = workforceScenarioStudioMarkup({ draft, selectedScenarioId: 'b', selectedEventId: 'exit-b', mode: 'exit', editor });
  assert.match(html, /7월 · 50명 채용/);
  assert.match(html, /9월 · 20명 퇴직/);
  assert.match(html, /10월 · 인건비 -3% 조정/);
  assert.match(html, /<select data-workforce-compose-event aria-label="편집할 입퇴사">/);
  assert.match(html, /<option value="exit-b" selected>9월 · 20명 퇴직<\/option>/);
  assert.match(html, /<option value="exit-b-later">12월 · 10명 퇴직<\/option>/);
  assert.doesNotMatch(html, /<option value="hire-b"/);
  assert.match(html, /data-workforce-compose-field="count" aria-label="퇴직 인원" value="20"/);
  assert.match(html, /<option value="9" selected>9월<\/option>/);
  assert.match(html, /다른 입퇴사 조건은 유지됩니다/);
  assert.match(html, /몇 명이 퇴직하나요/);
  assert.doesNotMatch(html, /퇴직 처리합니다/);
  assert.deepEqual(draft, before);
});

test('비교안 추가는 기존 동작으로 연결하고 네 개 안에서는 추가를 비활성화한다', () => {
  const draft = studioDraft();
  assert.match(workforceScenarioStudioMarkup({ draft }), /data-workforce-action="add-scenario">비교안 추가/);
  draft.scenarios.push({ id: 'd', name: '추가 검토안', events: [] });
  assert.match(workforceScenarioStudioMarkup({ draft }), /data-workforce-action="add-scenario" disabled>비교안 추가/);
});

test('0% 조정과 미입력 비율을 구분하고 0%를 실제 선택으로 보존한다', () => {
  const editor = { scenarioId: 'b', eventId: '', values: { ratePercent: '0', month: '10' }, error: '' };
  const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'b', mode: 'pay', editor });
  assert.match(html, /data-workforce-compose-field="ratePercent" aria-label="인건비 조정률" value="0"/);
  assert.match(html, /data-workforce-compose-target="ratePercent" data-workforce-compose-value="0" aria-pressed="true">0%/);
  assert.match(html, /전체 인력의 총인건비에 적용됩니다/);
  editor.values.ratePercent = '';
  const empty = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'b', mode: 'pay', editor });
  assert.match(empty, /data-workforce-compose-field="ratePercent" aria-label="인건비 조정률" value=""/);
  assert.match(empty, /data-workforce-compose-value="0" aria-pressed="false"/);
});

test('인원이나 조정률만으로 계산하지 않고 적용월까지 명시하면 적용 동작을 제공한다', () => {
  for (const mode of ['hire', 'exit', 'pay']) {
    const values = mode === 'pay' ? { ratePercent: '0', month: '' } : { count: '100', month: '' };
    const editor = { scenarioId: 'a', eventId: 'hire-a', values };
    const missing = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode, editor });
    assert.match(missing, /data-workforce-compose-field="month" aria-label="시나리오 적용월" required/);
    assert.match(missing, /data-workforce-compose-apply="true" disabled/);
    assert.match(missing, /data-workforce-compose-hint>(?:인원|조정률)과 적용월을 선택하세요/);
    editor.values.month = '9';
    const complete = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode, editor });
    assert.match(complete, /data-workforce-compose-apply="true">조건 적용하고 비교/);
    assert.match(complete, /data-workforce-compose-hint>선택한 조건으로 인건비와 영업이익 영향을 다시 계산합니다/);
  }
});

test('선택 비용은 기본 접힘으로 보존하고 1인당 연간·일회성 단위와 정확한 원 금액을 구분한다', () => {
  for (const [moneyUnit, label, annualCostPerPersonWon, oneTimeCostPerPersonWon] of [
    ['manwon', '만원', '9,000', '100'], ['won', '원', '90000000', '1000000'], ['eok', '억원', '0.9', '0.01']
  ]) {
    const editor = { scenarioId: 'a', eventId: 'hire-a', values: { count: '100', month: '7', moneyUnit, hireType: 'EXPERIENCED', annualCostPerPersonWon, oneTimeCostPerPersonWon } };
    const before = structuredClone(editor);
    const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode: 'hire', editor });
    assert.match(html, /<details class="ws-cost-assumptions"><summary>선택 사항 · 채용 유형과 별도 비용/);
    assert.match(html, /<option value="EXPERIENCED" selected>경력<\/option>/);
    assert.match(html, /채용자 1인당 연간 총인건비/);
    assert.match(html, /1인당 일회성 채용 비용/);
    assert.ok(html.includes(`value="${annualCostPerPersonWon}" placeholder="비우면 현재 기준 사용"><span>${label}</span>`));
    assert.ok(html.includes(`value="${oneTimeCostPerPersonWon}" placeholder="별도 비용이 있을 때만"><span>${label}</span>`));
    assert.match(html, /data-workforce-compose-money-hint="annualCostPerPersonWon" aria-live="polite">90,000,000원/);
    assert.match(html, /data-workforce-compose-money-hint="oneTimeCostPerPersonWon" aria-live="polite">1,000,000원/);
    assert.deepEqual(editor, before);
  }
  const exit = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'b', mode: 'exit', editor: { scenarioId: 'b', eventId: 'exit-b', values: { count: '20', month: '9', moneyUnit: 'manwon', oneTimeCostPerPersonWon: '300' } } });
  assert.match(exit, /1인당 일회성 퇴직 비용/);
  assert.doesNotMatch(exit, /data-workforce-compose-field="annualCostPerPersonWon"|data-workforce-compose-field="hireType"/);
});

test('일회성 비용의 명시적 0원은 비용 없음으로 표시하고 미입력·오류·연간 단가 0과 구분한다', () => {
  for (const moneyUnit of ['won', 'manwon', 'eok']) {
    for (const value of ['0', '0원', '0만원', '0억원', '0.000000원']) {
      const editor = { scenarioId: 'a', eventId: 'hire-a', values: { count: '10', month: '7', moneyUnit, annualCostPerPersonWon: '0', oneTimeCostPerPersonWon: value } };
      const before = structuredClone(editor);
      const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode: 'hire', editor });
      assert.match(html, /data-workforce-compose-money-hint="oneTimeCostPerPersonWon" aria-live="polite">0원 · 별도 일회성 비용 없음<\/small>/);
      assert.match(html, /data-workforce-compose-money-hint="annualCostPerPersonWon" aria-live="polite"><\/small>/);
      assert.deepEqual(editor, before);
    }
  }
  for (const oneTimeCostPerPersonWon of ['', '잘못된 금액', '-0', '0,00', '1000000000001원']) {
    const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode: 'exit', editor: { scenarioId: 'a', values: { count: '10', month: '7', moneyUnit: 'won', oneTimeCostPerPersonWon } } });
    assert.match(html, /data-workforce-compose-money-hint="oneTimeCostPerPersonWon" aria-live="polite"><\/small>/);
    assert.doesNotMatch(html, /별도 일회성 비용 없음/);
  }
});

test('현행 유지는 제거할 조건 범위를 밝히며 적용 전에는 현재 조건을 보존한다', () => {
  const draft = studioDraft(), before = structuredClone(draft);
  const html = workforceScenarioStudioMarkup({ draft, selectedScenarioId: 'b', mode: 'keep', editor: { scenarioId: 'b', values: {} } });
  assert.match(html, /선택안의 입퇴사·인건비 조정을 비우고 기준과 비교합니다/);
  assert.match(html, /선택한 조건으로 인건비와 영업이익 영향을 다시 계산합니다/);
  assert.match(html, /7월 · 50명 채용/);
  assert.match(html, /data-workforce-compose-apply="true"(?: disabled)?>조건 적용하고 비교/);
  assert.doesNotMatch(html, /data-workforce-compose-field=/);
  assert.deepEqual(draft, before);
  assert.match(workforceScenarioStudioMarkup({ draft, selectedScenarioId: 'c' }), /기준 인원·인건비 유지/);
});

test('계산 중에는 방향·시나리오·입력·빠른 선택·적용을 모두 잠근다', () => {
  const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'b', mode: 'hire', busy: true, editor: { scenarioId: 'b', eventId: 'hire-b', values: { count: '50', month: '7' } } });
  const controls = html.match(/<(?:button|input|select)\b[^>]*>/g) || [];
  assert.ok(controls.length >= 16);
  assert.ok(controls.every(control => /\bdisabled(?:[ >])/.test(control)));
});

test('다른 선택안의 오래된 스냅샷은 값과 오류를 노출하지 않고 적용을 막는다', () => {
  const editor = { scenarioId: 'b', eventId: 'exit-b', values: { count: '999', month: '12' }, error: '오래된 조건 오류' };
  const html = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'a', mode: 'exit', editor });
  assert.match(html, /data-workforce-compose-field="count" aria-label="퇴직 인원" value="" placeholder="인원" required disabled/);
  assert.match(html, /data-workforce-compose-apply="true" disabled/);
  assert.doesNotMatch(html, /999|오래된 조건 오류/);
  const missing = workforceScenarioStudioMarkup({ draft: studioDraft(), selectedScenarioId: 'deleted' });
  assert.match(missing, /편집할 운영안을 선택해 주세요/);
  assert.doesNotMatch(missing, /data-workforce-compose-mode=/);
});

test('이름·식별자·원 조건·편집값·오류의 HTML을 안전하게 표시한다', () => {
  const draft = { year: '<script>2026</script>', baselineMode: 'manual', scenarios: [{ id: 'a" onclick="bad', name: '<img onerror=bad>', events: [{ id: 'x"', type: 'HIRE', count: '<b>1</b>', month: '"' }], payAdjustment: { month: '<svg>', ratePercent: '" onfocus="bad' } }] };
  const editor = { scenarioId: draft.scenarios[0].id, eventId: 'x"', values: { count: '"><script>bad</script>', month: '' }, error: '<img src=x>' };
  const html = workforceScenarioStudioMarkup({ draft, selectedScenarioId: draft.scenarios[0].id, mode: 'hire', editor });
  assert.match(html, /data-workforce-compose-scenario="a&quot; onclick=&quot;bad"/);
  assert.match(html, /&lt;img onerror=bad&gt;/);
  assert.match(html, /&lt;script&gt;2026&lt;\/script&gt;/);
  assert.match(html, /role="alert">&lt;img src=x&gt;/);
  assert.match(html, /직접 입력 기준/);
  assert.doesNotMatch(html, /<script>|<img |<b>|<svg>/);
});
