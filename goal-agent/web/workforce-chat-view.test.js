import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceChatMarkup, agentAnswerMarkup } from './workforce-chat-view.js';

/**
 * 편집 상태와 초안의 식별자가 대응하는 합성 채팅 입력을 만든다.
 * Args: key(선택한 설정 키).
 * Returns: 표시용 초안·편집 스냅샷·현재 선택 객체.
 * Raises: 없음. Side Effects: 없음. API·파일·실제 인력 데이터를 사용하지 않는다.
 */
function inlineFixture(key) {
  return { focus: key, selectedScenarioId: 'b', selectedEventId: 'exit-b', draft: { baselineMode: 'mock', moneyUnit: 'manwon', scenarios: [
    { id: 'a', name: '시나리오 A', events: [] },
    { id: 'b', name: '시나리오 B', events: [{ id: 'hire-b', type: 'HIRE', count: '40', month: '7' }, { id: 'exit-b', type: 'EXIT', count: '20', month: '9' }] }
  ] }, editor: { key, scenarioId: 'b', eventId: 'exit-b', values: { baselineHeadcount: '300', annualCostPerPersonWon: '9,150', moneyUnit: 'manwon', count: '20', type: 'EXIT', month: '9', ratePercent: '5' }, error: '' } };
}

test('직접 입력을 시작한 대화의 세부 설정에서 필요한 키워드를 다시 열 수 있다', () => {
  const html = workforceChatMarkup({ entryMode: 'manual', ...inlineFixture('cost-setting') });
  assert.match(html, /<details class="workforce-chat-more"><summary>세부 설정과 보기/);
  for (const key of ['baseline', 'cost-setting', 'events', 'month', 'pay-rate', 'cost', 'headcount', 'profit', 'allocation']) {
    assert.ok(html.includes(`data-workforce-chat="${key}"`));
  }
  assert.match(html, />설정<\/span>/);
  assert.match(html, />보기<\/span>/);
  assert.match(html, /목업 기준/);
  assert.match(html, /<details class="workforce-chat-examples"><summary>/);
  assert.match(html, /data-workforce-prompt="1인당 연간 인건비를 9,150만원으로 바꿔줘"/);
  assert.match(html, /data-workforce-prompt="기준 연간 총인건비를 4,000억원으로 설정해줘"/);
  assert.ok([...html.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes('type="button"')));
  assert.doesNotMatch(html, /onclick|onsubmit|data-prompt=|type="submit"/);
});

test('선택한 설정 키워드는 실제 입력을 표시하고 예시는 접힌 보조 영역에 둔다', () => {
  const html = workforceChatMarkup(inlineFixture('pay-rate'));
  assert.match(html, /data-workforce-chat="pay-rate" aria-pressed="true"/);
  assert.match(html, /data-workforce-inline-field="ratePercent" aria-label="전체 인건비 조정률" value="5"/);
  assert.match(html, /<details class="workforce-chat-examples"><summary>인상률 채팅 예시/);
  assert.match(html, /data-workforce-prompt="시나리오 A에 7월부터 인건비 5% 인상을 반영해줘"/);
  const contextualExamples = html.match(/<details class="workforce-chat-examples">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(contextualExamples);
  assert.doesNotMatch(contextualExamples, /data-workforce-prompt="기준 인원을|data-workforce-prompt="1인당/);
  assert.match(workforceChatMarkup({ focus: 'cost' }), /data-workforce-chat="cost" aria-pressed="true"/);
  assert.doesNotMatch(workforceChatMarkup({ focus: 'cost' }), /<details[^>]* open/);
});

test('기준 인원과 인건비는 현재 스냅샷·단위를 보여 주고 증감 동작은 정확한 필드를 가리킨다', () => {
  const props = inlineFixture('baseline'), before = structuredClone(props);
  const baseline = workforceChatMarkup(props);
  assert.match(baseline, /data-workforce-inline-field="baselineHeadcount" aria-label="기준 인원" value="300"/);
  assert.match(baseline, /data-workforce-inline-step="-10" data-workforce-inline-target="baselineHeadcount"/);
  assert.match(baseline, /data-workforce-inline-step="10" data-workforce-inline-target="baselineHeadcount"/);
  assert.match(baseline, /목업 기준 · 수정하면 직접 입력으로 전환/);
  assert.match(baseline, /값을 바꾸면 미리보기에 반영됩니다/);
  const cost = workforceChatMarkup(inlineFixture('cost-setting'));
  assert.match(cost, /data-workforce-inline-field="annualCostPerPersonWon"[^>]*value="9,150"/);
  assert.match(cost, /<span>만원<\/span>/);
  assert.doesNotMatch(cost, /data-workforce-inline-scenario/);
  assert.deepEqual(props, before);
});

test('입퇴사 편집은 선택 시나리오와 이벤트를 보존하고 구분·인원·월을 수정할 수 있다', () => {
  const html = workforceChatMarkup(inlineFixture('events'));
  assert.match(html, /data-workforce-inline-scenario/);
  assert.match(html, /<option value="b" selected>시나리오 B/);
  assert.match(html, /data-workforce-inline-event/);
  assert.match(html, /<option value="exit-b" selected>2\. 퇴사 · 20명 · 9월/);
  assert.match(html, /data-workforce-inline-field="type"/);
  assert.match(html, /<option value="EXIT" selected>퇴사/);
  assert.match(html, /data-workforce-inline-field="count" aria-label="입퇴사 인원" value="20"/);
  assert.match(html, /data-workforce-inline-step="10" data-workforce-inline-target="count"/);
  assert.match(html, /data-workforce-inline-field="month"/);
  assert.match(html, /<option value="9" selected>9월부터/);
  const month = workforceChatMarkup(inlineFixture('month'));
  assert.match(month, /data-workforce-inline-event/);
  assert.doesNotMatch(month, /data-workforce-inline-field="count"|data-workforce-inline-field="type"/);
});

test('인상률은 기존 값과 적용월을 보존하며 preset 버튼은 선택 비율만 전달한다', () => {
  const html = workforceChatMarkup(inlineFixture('pay-rate'));
  for (const value of ['-3', '0', '3', '5']) assert.ok(html.includes(`data-workforce-inline-value="${value}" data-workforce-inline-target="ratePercent"`));
  assert.match(html, /data-workforce-inline-value="5"[^>]*aria-pressed="true"/);
  assert.match(html, /data-workforce-inline-field="month"/);
  assert.doesNotMatch(html, /data-workforce-inline-event/);
});

test('보기 선택은 현재 계산 시나리오를 바꾸는 전용 선택을 표시한다', () => {
  const props = inlineFixture('cost');
  props.result = { kind: 'WORKFORCE_SIMULATION', scenarios: [{ id: 'a', name: '결과 A' }, { id: 'b', name: '결과 B' }] };
  for (const focus of ['cost', 'headcount', 'profit']) {
    const html = workforceChatMarkup({ ...props, focus });
    assert.match(html, /data-workforce-preview-scenario/);
    assert.match(html, /<option value="b" selected>결과 B/);
    assert.doesNotMatch(html, /data-workforce-inline-field=/);
  }
});

test('누락값·빈 이벤트·없는 식별자를 다른 값으로 대신하지 않는다', () => {
  const props = inlineFixture('events');
  props.editor = { key: 'events', scenarioId: 'a', eventId: '', values: {}, error: '인원과 월을 입력해 주세요.' };
  const html = workforceChatMarkup(props);
  assert.match(html, /<option value="a" selected>시나리오 A/);
  assert.match(html, /data-workforce-inline-event[^>]* disabled/);
  assert.match(html, /새 입퇴사/);
  assert.match(html, /data-workforce-inline-field="count"[^>]*value=""/);
  assert.match(html, /<option value="" selected>월 선택/);
  assert.match(html, /role="alert">인원과 월을 입력해 주세요/);
  assert.doesNotMatch(html, /data-workforce-inline-field="count"[^>]*value="0"/);
  const missing = workforceChatMarkup({ ...props, selectedScenarioId: 'missing', focus: 'cost' });
  assert.match(missing, /<option value="missing" selected disabled>선택 시나리오 확인 필요/);
});

test('편집값·식별자·오류를 이스케이프하고 계산 중에는 입력과 버튼을 모두 잠근다', () => {
  const props = inlineFixture('cost-setting');
  props.editor.values.annualCostPerPersonWon = '" autofocus';
  props.editor.error = '<img src=x>';
  const html = workforceChatMarkup({ ...props, busy: true });
  assert.match(html, /value="&quot; autofocus"/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img|value="" autofocus/);
  assert.ok([...html.matchAll(/<(?:input|select|button)\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
  const mismatched = workforceChatMarkup({ ...inlineFixture('baseline'), focus: 'events' });
  assert.doesNotMatch(mismatched, /data-workforce-inline-field=/);
});

test('계산 중·완료·조회 실패 상태를 실제 입력과 결과에 맞춰 표시하고 임의 금액을 만들지 않는다', () => {
  const result = { kind: 'WORKFORCE_SIMULATION', baselineSource: { source: 'MOCK' }, scenarios: [{ id: 'a' }, { id: 'b' }] };
  assert.match(workforceChatMarkup({ result }), /계산 완료/);
  assert.match(workforceChatMarkup({ result }), /2개 시나리오를 비교합니다/);
  const busy = workforceChatMarkup({ result, busy: true });
  assert.match(busy, /계산 중/);
  assert.ok([...busy.matchAll(/<button\b[^>]*>/g)].every(([tag]) => tag.includes(' disabled')));
  assert.doesNotMatch(busy, /계산 완료/);
  assert.match(workforceChatMarkup({ draft: { baselineMode: 'mock' }, baselineContext: { status: 'loading' } }), /기준 조회 중/);
  assert.match(workforceChatMarkup({ draft: { baselineMode: 'mock' }, baselineContext: { status: 'error' } }), /직접 입력해 주세요/);
  assert.match(workforceChatMarkup({ notice: '채용 100명을 반영했습니다.' }), /조건 반영/);
});

test('상태 안내와 오류는 HTML로 실행하지 않고 안전하게 표시한다', () => {
  const html = workforceChatMarkup({ error: '<img src=x onerror=bad>', focus: '<script>' });
  assert.match(html, /role="alert"/);
  assert.match(html, /&lt;img src=x onerror=bad&gt;/);
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(workforceChatMarkup({ notice: '"<안내>"' }), /&quot;&lt;안내&gt;&quot;/);
});

test('일반 답변은 단락·목록으로 읽기 쉽게 구성하고 원문 태그나 링크를 실행하지 않는다', () => {
  const html = agentAnswerMarkup('검토 결과입니다.\n다음 항목을 확인했습니다.\n\n- 기준: 300명\n- 인건비: <script>값</script>\n\n[이동](javascript:bad)');
  assert.match(html, /<p>검토 결과입니다\.<br>다음 항목을 확인했습니다\.<\/p>/);
  assert.match(html, /<ul><li>기준: 300명<\/li><li>인건비: &lt;script&gt;값&lt;\/script&gt;<\/li><\/ul>/);
  assert.match(html, /\[이동\]\(javascript:bad\)/);
  assert.doesNotMatch(html, /<script|<a /);
  assert.equal(agentAnswerMarkup(null), '');
});

test('긴 답변은 요지만 보이고 전체 원문은 접힌 영역에 보존한다', () => {
  const text = `계산 결과를 확인했습니다.\n\n${'인건비와 투입 인원을 함께 비교합니다. '.repeat(25)}\n\n- 연간 금액 100원\n- 정확한 영향 -20원`;
  const brief = agentAnswerMarkup(text);
  assert.match(brief, /<p>계산 결과를 확인했습니다\.<\/p><details><summary>답변 더 보기/);
  assert.match(brief, /정확한 영향 -20원/);
  assert.doesNotMatch(brief, /<details[^>]* open/);
  assert.doesNotMatch(agentAnswerMarkup(text, { brief: false }), /<details/);
  const oneParagraph = '공백이 있는 긴 답변입니다. '.repeat(30);
  const single = agentAnswerMarkup(oneParagraph);
  assert.match(single, /…<\/p><details><summary>전체 답변/);
  assert.ok(single.includes(oneParagraph.trim()));
  assert.ok(single.indexOf('<details>') < 330);
});

test('운영 조건은 연간 총 M/M와 순증 비용 한도를 직접 편집하고 개별 해제할 수 있다', () => {
  const props = inlineFixture('criteria');
  props.editor.values.requiredAnnualManMonths = '5000';
  props.editor.values.maxAdditionalCostWon = '100,000';
  const html = workforceChatMarkup(props);
  assert.match(html, /data-workforce-inline-field="requiredAnnualManMonths"[^>]*value="5000"/);
  assert.match(html, /data-workforce-inline-field="maxAdditionalCostWon"[^>]*value="100,000"/);
  assert.match(html, /data-workforce-clear-constraint="requiredAnnualManMonths"/);
  assert.match(html, /data-workforce-clear-constraint="maxAdditionalCostWon"/);
  assert.match(html, /<span>만원<\/span>/);
  assert.match(html, /연간 기준/);
  assert.match(html, /data-workforce-chat="drivers"/);
  assert.match(html, /data-workforce-chat="decision"/);
  assert.doesNotMatch(html, /수정하면 직접 입력으로 전환/);
  props.editor.values.requiredAnnualManMonths = '';
  props.editor.values.maxAdditionalCostWon = '';
  const empty = workforceChatMarkup(props);
  assert.match(empty, /data-workforce-inline-field="requiredAnnualManMonths"[^>]*value=""/);
  assert.match(empty, /data-workforce-inline-field="maxAdditionalCostWon"[^>]*value=""/);
});

test('채팅 첫 화면은 예시와 직접 입력만 열어 두고 계산 결과나 편집을 먼저 내보이지 않는다', () => {
  const html = workforceChatMarkup({ ...inlineFixture('overview'), editor: null });
  assert.match(html, /data-workforce-entry="examples">예시로 시작/);
  assert.match(html, /data-workforce-entry="manual">내 조건 입력/);
  assert.equal((html.match(/<button\b/g) || []).length, 2);
  assert.doesNotMatch(html, /<details|data-workforce-chat|시나리오 B|비교 결과 보기/);
});

/**
 * 고정 가정 실행과 복사할 질문 문장, 예시 보고서의 조건을 검사한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 단계·실행 잠금·보고서·복원 동작 오류.
 * Side Effects: 메모리에서 마크업만 렌더한다.
 */
test('인력비 검토는 독립 단계와 직접 입력 예시 문장, 예시 결과 보고서를 표시한다', function exampleSequenceUsesFixedSteps() {
  const markup = workforceChatMarkup({ entryMode: 'examples' });
  const sequence = markup.match(/<details id="workforceQuestionSequence" class="workforce-question-sequence" open>([\s\S]*?)<\/details>/)?.[1];
  assert.ok(sequence);
  assert.deepEqual([...sequence.matchAll(/data-workforce-example-step="([^"]+)"/g)].map(match => match[1]), ['1', '2', '3', '4']);
  assert.doesNotMatch(sequence, /data-workforce-prompt/);
  const prompts = sequence.match(/<summary>채팅으로 입력할 예시 문장<\/summary><ol>([\s\S]*?)<\/ol>/)?.[1];
  assert.match(prompts, /30명.*6천만 원.*입퇴사 없이/);
  assert.match(prompts, /1월.*4명.*5명.*2월.*6명/);
  assert.match(prompts, /현행 유지안.*2월 3명 채용안.*두 안 모두.*4명.*5명.*6명 배치를 유지/);
  assert.match(prompts, /380 M\/M.*2억 원/);
  assert.doesNotMatch(sequence, /data-workforce-open-report/);
  assert.match(workforceChatMarkup({ entryMode: 'examples', examplesOpen: false }), /id="workforceQuestionSequence" class="workforce-question-sequence">/);
  const result = { kind: 'WORKFORCE_SIMULATION', scenarios: [{}] };
  const ready = workforceChatMarkup({ examplesOpen: true, exampleActive: true, result });
  assert.match(ready, /id="workforceQuestionSequence" class="workforce-question-sequence" open/);
  assert.match(ready, /data-workforce-open-report><strong>비교 보고서 열기/);
  assert.match(ready, /data-workforce-entry="manual">내 조건으로 돌아가기/);
  assert.doesNotMatch(workforceChatMarkup({ examplesOpen: true, result }), /data-workforce-open-report|내 조건으로 돌아가기/);
  const busy = workforceChatMarkup({ examplesOpen: true, exampleActive: true, busy: true, result });
  assert.equal([...busy.matchAll(/data-workforce-example-step="[1-4]" disabled/g)].length, 4);
  assert.match(busy, /data-workforce-open-report disabled/);
});

test('직접 입력 후에는 같은 비교로 안내하고 선택안의 금액을 다시 표시하지 않는다', () => {
  const props = inlineFixture('cost');
  props.result = { kind: 'WORKFORCE_SIMULATION', scenarios: [
    { id: 'a', name: '결과 A', deltaCostWon: '99900000000' },
    { id: 'b', name: '결과 B', deltaCostWon: '2100000000.125' },
  ] };
  const html = workforceChatMarkup(props);
  assert.match(html, /data-workforce-chat="overview">비교 결과 보기/);
  assert.match(html, /2개 시나리오를 비교합니다/);
  assert.doesNotMatch(html, /999,000|99900000000|2100000000|2,100,000,000|선택안 · 연간 추가 인건비/);
  assert.match(workforceChatMarkup({ ...props, busy: true }), /data-workforce-chat="overview" disabled>비교 결과 보기/);
});

test('편집 취소는 정상·작성 중·오류 상태의 편집기 하단에 항상 있고 계산 중에만 잠긴다', () => {
  for (const focus of ['baseline', 'cost-setting', 'events', 'month', 'pay-rate', 'criteria']) {
    for (const patch of [{}, { dirty: true }, { dirty: true, error: '적용월을 입력해 주세요.' }]) {
      const props = inlineFixture(focus);
      Object.assign(props.editor, patch);
      const before = structuredClone(props), html = workforceChatMarkup(props);
      assert.equal((html.match(/data-workforce-inline-cancel/g) || []).length, 1);
      assert.match(html, /<footer class="workforce-inline-footer"><button type="button" data-workforce-inline-cancel title="아직 반영하지 않은 입력을 취소합니다">편집 취소<\/button><\/footer>/);
      assert.deepEqual(props, before);
      assert.match(workforceChatMarkup({ ...props, busy: true }), /data-workforce-inline-cancel[^>]* disabled>편집 취소/);
    }
  }
  assert.doesNotMatch(workforceChatMarkup({ ...inlineFixture('baseline'), focus: 'events' }), /data-workforce-inline-cancel/);
  assert.doesNotMatch(workforceChatMarkup({ focus: 'cost' }), /data-workforce-inline-cancel/);
});
