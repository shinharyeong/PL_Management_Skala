import { escapeHtml as esc } from './presentation.js';

const SETTINGS = Object.freeze([
  { key: 'baseline', label: '기준 인원', example: '기준 인원을 300명으로 바꿔줘', hint: '직접 입력 기준으로 전환하고 현재 인원을 설정합니다.' },
  { key: 'cost-setting', label: '인건비', example: '1인당 연간 인건비를 9,150만원으로 바꿔줘', extraExample: '기준 연간 총인건비를 4,000억원으로 설정해줘', hint: '1인당 금액 또는 전체 연간 인건비를 원·만원·억원으로 입력할 수 있습니다.' },
  { key: 'events', label: '채용·퇴직', example: '시나리오 A에 7월 100명 채용을 반영해줘', hint: '대상 시나리오와 인원, 적용월을 함께 입력합니다.' },
  { key: 'month', label: '적용월', example: '시나리오 A의 채용 적용월을 7월로 바꿔줘', hint: '선택한 입퇴사 조건이 시작되는 월을 바꿉니다.' },
  { key: 'pay-rate', label: '인상률', example: '시나리오 A에 7월부터 인건비 5% 인상을 반영해줘', hint: '적용월부터 전체 인원의 인건비를 조정합니다.' }
]);
const VIEWS = Object.freeze([
  { key: 'cost', label: '인건비 증감' },
  { key: 'headcount', label: 'M/M' },
  { key: 'profit', label: '영업이익' }
]);
const MONEY_UNITS = Object.freeze({ won: '원', manwon: '만원', eok: '억원' });

/**
 * 채팅 안의 설정·결과 이동 버튼을 선택 상태와 함께 표시한다.
 * Args: item(허용된 동작과 라벨), focus(현재 선택 동작), busy(동작 잠금).
 * Returns: 상위 이벤트 핸들러로 전달할 버튼 HTML.
 * Raises: 없음. Side Effects: 없음. 입력 변경·화면 이동·메시지 전송을 수행하지 않는다.
 */
function keywordButton(item, focus, busy) {
  return `<button type="button" data-workforce-chat="${item.key}" aria-pressed="${focus === item.key}"${busy ? ' disabled' : ''}>${item.label}</button>`;
}

/**
 * 채팅의 계산 상태를 실제 결과·조회·입력 상태에서 짧게 표현한다.
 * Args: draft(현재 초안), result(현재 표시 결과), baselineContext(목업 기준 조회 상태), busy(계산 중), error(오류), notice(상위 화면 상태 안내).
 * Returns: 상태 라벨과 짧은 설명. 금액이나 완성되지 않은 결과를 만들지 않는다.
 * Raises: 없음. Side Effects: 없음. 시나리오 계산이나 네트워크 호출을 하지 않는다.
 */
function chatStatus(draft, result, baselineContext, busy, error, notice) {
  if (error) return { label: '확인 필요', detail: error, state: 'error' };
  if (busy) return { label: '계산 중', detail: notice || '입력한 조건을 반영하고 있습니다.', state: 'busy' };
  if (notice) return { label: '조건 반영', detail: notice, state: 'ready' };
  if (result?.kind === 'WORKFORCE_SIMULATION' && Array.isArray(result.scenarios) && result.scenarios.length) {
    return { label: '계산 완료', detail: `${result.scenarios.length}개 시나리오를 비교합니다.`, state: 'ready' };
  }
  if (draft?.baselineMode === 'mock' && baselineContext?.status === 'loading') return { label: '기준 조회 중', detail: '인력 기준을 불러오고 있습니다.', state: 'busy' };
  if (draft?.baselineMode === 'mock' && baselineContext?.status === 'error') return { label: '입력 필요', detail: '목업 기준을 확인하거나 직접 입력해 주세요.', state: 'error' };
  return { label: '입력 필요', detail: '조건을 선택하거나 채팅으로 입력해 주세요.', state: 'idle' };
}

/**
 * 시나리오 선택을 실제 목록과 현재 식별자에 대응시켜 표시한다.
 * Args: scenarios(실제 초안 또는 계산 결과), selectedId(선택 식별자), preview(결과 보기 선택 여부), busy(잠금).
 * Returns: 상위 핸들러에 전달할 선택 HTML. 없는 선택을 다른 시나리오로 바꾸지 않는다.
 * Raises: 없음. Side Effects: 없음. 입력·결과를 변경하거나 계산하지 않는다.
 */
function inlineScenarioSelect(scenarios, selectedId, preview, busy) {
  const items = Array.isArray(scenarios) ? scenarios.filter(item => typeof item?.id === 'string' && item.id) : [];
  const known = items.some(item => item.id === selectedId);
  return `<label class="workforce-inline-scenario"><span>시나리오</span><select ${preview ? 'data-workforce-preview-scenario' : 'data-workforce-inline-scenario'} aria-label="${preview ? '미리보기' : '수정할'} 시나리오"${busy || !items.length ? ' disabled' : ''}>${known ? '' : `<option value="${esc(selectedId || '')}" selected${selectedId ? ' disabled' : ''}>${selectedId ? '선택 시나리오 확인 필요' : '시나리오 선택'}</option>`}${items.map(item => `<option value="${esc(item.id)}"${item.id === selectedId ? ' selected' : ''}>${esc(item.name || '이름 없는 시나리오')}</option>`).join('')}</select></label>`;
}

/**
 * 선택한 시나리오의 입퇴사 항목을 실제 ID와 현재 인원·월로 구분한다.
 * Args: scenario(선택 초안), eventId(선택 이벤트 식별자), busy(잠금).
 * Returns: 이벤트 선택 HTML. 빈 목록은 새 입퇴사 입력 대상으로 표시한다.
 * Raises: 없음. Side Effects: 없음. 이벤트를 생성하거나 기본 인원·월을 채우지 않는다.
 */
function inlineEventSelect(scenario, eventId, busy) {
  const events = Array.isArray(scenario?.events) ? scenario.events : [];
  const known = events.some(event => event.id === eventId);
  return `<label class="workforce-inline-event"><span>입퇴사 항목</span><select data-workforce-inline-event aria-label="수정할 입퇴사 항목"${busy || !events.length ? ' disabled' : ''}>${known ? '' : `<option value="${esc(eventId || '')}" selected${eventId ? ' disabled' : ''}>${eventId ? '선택 항목 확인 필요' : events.length ? '항목 선택' : '새 입퇴사'}</option>`}${events.map((event, index) => `<option value="${esc(event.id)}"${event.id === eventId ? ' selected' : ''}>${index + 1}. ${event.type === 'EXIT' ? '퇴사' : '채용'} · ${esc(String(event.count ?? '').trim() || '인원 미정')}${String(event.count ?? '').trim() ? '명' : ''} · ${esc(String(event.month ?? '').trim() || '월 미정')}${String(event.month ?? '').trim() ? '월' : ''}</option>`).join('')}</select></label>`;
}

/**
 * 인원 필드와 명시적인 10명 증감 버튼을 렌더한다.
 * Args: field(허용된 인원 필드), label(입력명), value(현재 편집값), busy(잠금).
 * Returns: 인원 입력과 단계 버튼 HTML. 빈 값을 0으로 바꾸지 않는다.
 * Raises: 없음. Side Effects: 없음. 실제 증감은 상위 핸들러가 처리한다.
 */
function inlineCountField(field, label, value, busy) {
  const locked = busy ? ' disabled' : '';
  return `<label><span>${label}</span><div class="workforce-inline-stepper"><button type="button" data-workforce-inline-step="-10" data-workforce-inline-target="${field}" aria-label="${label} 10명 줄이기"${locked}>−10</button><div><input type="number" inputmode="numeric" min="${field === 'baselineHeadcount' ? '0' : '1'}" max="1000000" step="1" data-workforce-inline-field="${field}" aria-label="${label}" value="${esc(value ?? '')}" placeholder="입력"${locked}><span>명</span></div><button type="button" data-workforce-inline-step="10" data-workforce-inline-target="${field}" aria-label="${label} 10명 늘리기"${locked}>+10</button></div></label>`;
}

/**
 * 인력 조건의 적용월을 1~12월 선택으로 표시한다.
 * Args: value(현재 적용월), busy(잠금).
 * Returns: 월 입력 HTML. 누락된 월은 빈 선택으로 유지한다.
 * Raises: 없음. Side Effects: 없음.
 */
function inlineMonthField(value, busy) {
  const valid = /^[1-9]$|^1[0-2]$/.test(String(value ?? ''));
  return `<label><span>적용월</span><select data-workforce-inline-field="month" aria-label="적용월"${busy ? ' disabled' : ''}><option value=""${valid ? '' : ' selected'}>월 선택</option>${Array.from({ length: 12 }, (_, index) => `<option value="${index + 1}"${String(value) === String(index + 1) ? ' selected' : ''}>${index + 1}월부터</option>`).join('')}</select></label>`;
}

/**
 * 상위 상태가 준비한 편집 스냅샷을 채팅의 실제 입력 컨트롤로 구성한다.
 * Args: draft(현재 초안), editor(선택 키·ID·값·오류 스냅샷), focus(설정 키), selectedScenarioId(시나리오), selectedEventId(입퇴사), busy(잠금).
 * Returns: 설정 패널 HTML. 값 수정·계산·초안 동기화는 수행하지 않는다.
 * Raises: 없음. Side Effects: 없음. 기본 인원·비율·월을 임의로 만들지 않는다.
 */
function inlineEditorMarkup(draft, editor, focus, selectedScenarioId, selectedEventId, busy) {
  const selected = SETTINGS.find(item => item.key === focus);
  if (!selected) return '';
  if (!editor || editor.key !== focus) return `<section class="workforce-inline-editor"><h4>${selected.label}</h4><p class="workforce-inline-note">현재 값을 확인할 수 없습니다. 항목을 다시 선택해 주세요.</p></section>`;
  const values = editor.values || {}, locked = busy ? ' disabled' : '';
  const scenarioId = editor.scenarioId ?? selectedScenarioId, eventId = editor.eventId ?? selectedEventId;
  const scenario = draft?.scenarios?.find(item => item.id === scenarioId);
  const scoped = ['events', 'month', 'pay-rate'].includes(focus);
  const moneyUnit = values.moneyUnit || draft?.moneyUnit;
  const unit = Object.hasOwn(MONEY_UNITS, moneyUnit) ? MONEY_UNITS[moneyUnit] : '원';
  let fields = '';
  if (focus === 'baseline') fields = inlineCountField('baselineHeadcount', '기준 인원', values.baselineHeadcount, busy);
  if (focus === 'cost-setting') fields = `<label><span>1인당 연간 총인건비</span><div class="workforce-inline-money"><input type="text" inputmode="text" data-workforce-inline-field="annualCostPerPersonWon" aria-label="1인당 연간 총인건비" value="${esc(values.annualCostPerPersonWon ?? '')}" placeholder="금액 입력"${locked}><span>${unit}</span></div></label>`;
  if (focus === 'events') fields = `<label><span>구분</span><select data-workforce-inline-field="type" aria-label="채용 또는 퇴사"${locked}><option value=""${!['HIRE', 'EXIT'].includes(values.type) ? ' selected' : ''}>구분 선택</option><option value="HIRE"${values.type === 'HIRE' ? ' selected' : ''}>채용</option><option value="EXIT"${values.type === 'EXIT' ? ' selected' : ''}>퇴사</option></select></label>${inlineCountField('count', '입퇴사 인원', values.count, busy)}${inlineMonthField(values.month, busy)}`;
  if (focus === 'month') fields = inlineMonthField(values.month, busy);
  if (focus === 'pay-rate') fields = `<label><span>전체 인건비 조정률</span><div class="workforce-inline-money"><input type="text" inputmode="decimal" data-workforce-inline-field="ratePercent" aria-label="전체 인건비 조정률" value="${esc(values.ratePercent ?? '')}" placeholder="비율 입력"${locked}><span>%</span></div></label><div class="workforce-inline-presets" aria-label="인건비 조정률 빠른 선택">${['-3', '0', '3', '5'].map(value => `<button type="button" data-workforce-inline-value="${value}" data-workforce-inline-target="ratePercent" aria-label="인건비 ${value}% 조정" aria-pressed="${String(values.ratePercent) === value}"${locked}>${Number(value) > 0 ? '+' : ''}${value}%</button>`).join('')}</div>${inlineMonthField(values.month, busy)}`;
  return `<section class="workforce-inline-editor" aria-label="${selected.label} 수정"><h4>${selected.label}</h4>${scoped ? inlineScenarioSelect(draft?.scenarios, scenarioId, false, busy) : ''}${['events', 'month'].includes(focus) ? inlineEventSelect(scenario, eventId, busy) : ''}<div class="workforce-inline-fields">${fields}</div>${draft?.baselineMode === 'mock' && !scoped ? '<p class="workforce-inline-source">목업 기준 · 수정하면 직접 입력으로 전환</p>' : ''}<p class="workforce-inline-note">값을 바꾸면 미리보기에 반영됩니다.</p>${editor.error ? `<p class="workforce-inline-error" role="alert">${esc(editor.error)}</p>` : ''}</section>`;
}

/**
 * 인력 작업의 짧은 상태와 설정·결과 바로가기를 채팅 패널에 구성한다.
 * Args: draft(초안), result(현재 표시 결과), baselineContext(기준 조회 상태), focus(선택 키워드), busy(동작 잠금), error(오류), notice(상태 안내), editor(선택 설정의 편집 스냅샷), selectedScenarioId(선택 시나리오), selectedEventId(선택 입퇴사).
 * Returns: 설정을 직접 수정하고 결과를 선택할 채팅 도구 HTML. 접힌 예시 버튼은 입력란 채우기 동작만 요청한다.
 * Raises: 없음. Side Effects: 없음. 직접 계산·입력 변경·메시지 전송을 하지 않는다.
 */
export function workforceChatMarkup({ draft, result, baselineContext = {}, focus = 'overview', busy = false, error = '', notice = '', editor = null, selectedScenarioId = '', selectedEventId = '' } = {}) {
  const status = chatStatus(draft, result, baselineContext, busy, error, notice);
  const selected = SETTINGS.find(item => item.key === focus);
  const mock = result?.baselineSource?.source === 'MOCK' || !result && draft?.baselineMode === 'mock';
  return `<section class="workforce-chat" aria-label="인력 시뮬레이션 대화"><header><strong>인력 시뮬레이션</strong><button type="button" class="workforce-chat-overview" data-workforce-chat="overview"${busy ? ' disabled' : ''}>전체 보기</button></header>
    <div class="workforce-chat-status" data-state="${status.state}"${error ? ' role="alert"' : ' role="status"'}><span>${esc(status.label)}</span>${mock ? '<small>목업 기준</small>' : ''}<p>${esc(status.detail)}</p></div>
    <div class="workforce-chat-group"><span>설정</span><div>${SETTINGS.map(item => keywordButton(item, focus, busy)).join('')}</div></div>
    <div class="workforce-chat-group"><span>보기</span><div>${VIEWS.map(item => keywordButton(item, focus, busy)).join('')}</div></div>
    ${inlineEditorMarkup(draft, editor, focus, selectedScenarioId, selectedEventId, busy)}
    ${VIEWS.some(item => item.key === focus) ? `<div class="workforce-inline-preview">${inlineScenarioSelect(result?.scenarios || draft?.scenarios, selectedScenarioId, true, busy)}</div>` : ''}
    <details class="workforce-chat-examples"><summary>${selected ? `${selected.label} 채팅 예시` : '채팅으로 입력하기'}</summary>${(selected ? [selected] : SETTINGS.slice(1, 3)).map(item => `<div><p>${esc(item.hint)}</p>${[item.example, item.extraExample].filter(Boolean).map(example => `<button type="button" data-workforce-prompt="${esc(example)}"${busy ? ' disabled' : ''}>${esc(example)}<span aria-hidden="true">↗</span></button>`).join('')}</div>`).join('')}</details></section>`;
}

/**
 * 일반 텍스트 답변을 단락·단순 목록으로 구성하고 긴 답변은 접는다.
 * Args: content(모델 답변 문자열), options.brief(짧은 본문 우선 여부, 기본 true).
 * Returns: HTML을 실행하지 않는 답변 HTML. Markdown 링크·태그도 일반 텍스트로 표시한다.
 * Raises: 없음. Side Effects: 없음. 근거·숫자·메시지 내용을 생성하거나 변경하지 않는다.
 */
export function agentAnswerMarkup(content, { brief = true } = {}) {
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) return '';
  const paragraphs = text.split(/\n\s*\n/);
  const blocks = paragraphs.map(block => {
    const lines = block.split('\n');
    if (lines.every(line => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line))) {
      return `<ul>${lines.map(line => `<li>${esc(line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p>${lines.map(line => esc(line)).join('<br>')}</p>`;
  });
  if (!brief || text.length <= 420) return `<div class="agent-answer">${blocks.join('')}</div>`;
  if (blocks.length > 1 && paragraphs[0].length <= 300) return `<div class="agent-answer">${blocks[0]}<details><summary>답변 더 보기</summary>${blocks.slice(1).join('')}</details></div>`;
  const boundary = text.slice(0, 250).lastIndexOf(' '), cutoff = boundary >= 120 ? boundary : 240;
  return `<div class="agent-answer"><p>${esc(text.slice(0, cutoff))}…</p><details><summary>전체 답변</summary>${blocks.join('')}</details></div>`;
}
