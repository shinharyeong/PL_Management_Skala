import { escapeHtml as esc } from './presentation.js';
import { parseWorkforceBudget, workforceMoneyHint } from './workforce-money.js';

const DIRECTIONS = Object.freeze([
  { id: 'hire', label: '채용', note: '인원을 늘릴 때', symbol: 'people' },
  { id: 'exit', label: '퇴직', note: '인원이 줄어들 때', symbol: 'balance' },
  { id: 'pay', label: '급여 조정', note: '전체 인건비를 바꿀 때', symbol: 'tune' },
  { id: 'keep', label: '변경 없음', note: '현재 기준을 비교할 때', symbol: 'steady' }
]);

/**
 * 검토 방향을 구분하는 장식용 선 아이콘을 표시한다.
 * Args: name(내부에서 정한 아이콘 이름). Returns: 접근성 읽기에서 제외한 SVG.
 * Raises: 없음. Side Effects: 없음. 외부 이미지나 스크립트를 불러오지 않는다.
 */
function directionIcon(name) {
  const paths = {
    people: '<circle cx="10" cy="8" r="3"/><path d="M4 20v-2a6 6 0 0 1 12 0v2M19 6v6m-3-3h6"/>',
    balance: '<path d="M4 7h16M12 4v16M5 7l-3 7h6L5 7zm14 0-3 7h6l-3-7zM8 20h8"/>',
    tune: '<path d="M4 6h5m5 0h6M4 12h11m4 0h1M4 18h2m5 0h9"/><circle cx="11.5" cy="6" r="2.5"/><circle cx="17" cy="12" r="2"/><circle cx="8.5" cy="18" r="2.5"/>',
    steady: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="12" cy="12" r="8.5"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.steady}</svg>`;
}

/**
 * 명시된 인원·월을 읽기 위한 단위를 붙이며 빈값은 미정으로 남긴다.
 * Args: value(원 입력), unit(명·월), missing(빈값 안내). Returns: 일반 텍스트.
 * Raises: 없음. Side Effects: 없음. 값을 보정하거나 계산하지 않는다.
 */
function conditionValue(value, unit, missing) {
  const raw = String(value ?? '').trim();
  if (!raw) return missing;
  return `${/^\d{1,7}$/.test(raw) ? Number(raw).toLocaleString('ko-KR') : raw}${unit}`;
}

/**
 * 선택안에 이미 반영된 모든 입퇴사와 인건비 조정 조건을 나열한다.
 * Args: scenario(현재 초안 한 건). Returns: 조건 칩 또는 현행 유지 안내 HTML.
 * Raises: 없음. Side Effects: 없음. 편집 스냅샷을 반영된 조건처럼 표시하지 않는다.
 */
function currentConditions(scenario) {
  const events = Array.isArray(scenario?.events) ? scenario.events : [];
  const adjustment = scenario?.payAdjustment;
  const chosen = events.filter(event => ['count', 'month', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].some(key => String(event?.[key] ?? '').trim()));
  const chips = chosen.map(event => `<span class="ws-existing-condition"><i class="is-${event?.type === 'EXIT' ? 'exit' : 'hire'}" aria-hidden="true"></i>${esc(conditionValue(event?.month, '월', '월 미정'))} · ${esc(conditionValue(event?.count, '명', '인원 미정'))} ${event?.type === 'EXIT' ? '퇴직' : event?.type === 'HIRE' ? '채용' : '구분 미정'}</span>`);
  if (adjustment) chips.push(`<span class="ws-existing-condition"><i class="is-pay" aria-hidden="true"></i>${esc(conditionValue(adjustment.month, '월', '월 미정'))} · 인건비 ${esc(conditionValue(adjustment.ratePercent, '%', '비율 미정'))} 조정</span>`);
  return `<div class="ws-current-conditions"><span>현재 비교 조건</span><div>${chips.length ? chips.join('') : `<span class="ws-existing-condition is-steady">${events.length ? '조건 선택 전' : '기준 인원·인건비 유지'}</span>`}</div></div>`;
}

/**
 * 같은 선택안의 기존 입퇴사를 식별자로 선택할 수 있게 표시한다.
 * Args: scenario(선택안), selectedId(편집 이벤트 ID), mode(채용·퇴직 방향), busy(잠금).
 * Returns: 같은 구분 또는 미입력 자리의 후보가 두 개 이상이면 선택 컨트롤, 그 외에는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 다른 이벤트를 대신 고르거나 추가하지 않는다.
 */
function eventChoice(scenario, selectedId, mode, busy) {
  const type = mode === 'exit' ? 'EXIT' : 'HIRE';
  const events = Array.isArray(scenario?.events) ? scenario.events.filter(event => event && (event.type === type
    || ['count', 'month', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].every(key => String(event[key] ?? '').trim() === ''))) : [];
  if (events.length < 2) return '';
  const known = events.some(event => event?.id === selectedId);
  return `<label class="ws-event-choice"><span>편집할 입퇴사</span><select data-workforce-compose-event aria-label="편집할 입퇴사"${busy ? ' disabled' : ''}>${known ? '' : `<option value="${esc(selectedId || '')}" selected>항목 선택</option>`}${events.map(event => `<option value="${esc(event?.id || '')}"${event?.id === selectedId ? ' selected' : ''}>${esc(conditionValue(event?.month, '월', '월 미정'))} · ${esc(conditionValue(event?.count, '명', '인원 미정'))} ${event?.type === 'EXIT' ? '퇴직' : '채용'}</option>`).join('')}</select><small>다른 입퇴사 조건은 유지됩니다.</small></label>`;
}

/**
 * 인원·비율을 명시적으로 고르는 빠른 선택 버튼을 만든다.
 * Args: field(허용된 편집 항목), values(후보 값), selected(스냅샷 값), unit(표시 단위), busy(잠금).
 * Returns: 값과 대상 필드를 구분한 버튼 HTML.
 * Raises: 없음. Side Effects: 없음. 선택이나 계산을 실행하지 않는다.
 */
function valueChoices(field, values, selected, unit, busy) {
  return values.map(value => `<button type="button" data-workforce-compose-target="${field}" data-workforce-compose-value="${value}" aria-pressed="${String(selected ?? '') === String(value)}"${busy ? ' disabled' : ''}>${value > 0 && field === 'ratePercent' ? '+' : ''}${value}${unit}</button>`).join('');
}

/**
 * 선택한 시점과 필수 여부를 표시하는 월 선택 컨트롤을 구성한다.
 * Args: value(스냅샷 적용월), busy(잠금). Returns: 미선택을 유지하는 월 선택 HTML.
 * Raises: 없음. Side Effects: 없음. 현재월·기준월을 기본값으로 채우지 않는다.
 */
function monthField(value, busy) {
  const raw = String(value ?? ''), known = /^(?:[1-9]|1[0-2])$/.test(raw);
  return `<label class="ws-sentence-month"><span>언제부터 적용하나요? <small>필수</small></span><select data-workforce-compose-field="month" aria-label="시나리오 적용월" required${busy ? ' disabled' : ''}><option value=""${known ? '' : ' selected'}>월 선택</option>${Array.from({ length: 12 }, (_, index) => `<option value="${index + 1}"${raw === String(index + 1) ? ' selected' : ''}>${index + 1}월</option>`).join('')}</select><small>선택한 월의 월초부터 반영</small></label>`;
}

/**
 * 일회성 비용의 명시적인 영 값을 미입력과 구분해 표시한다.
 * Args: value(숫자 또는 한국식 금액 입력), unit(원·만원·억원 식별자).
 * Returns: 영이면 비용 없음 안내, 양수이면 정확한 원 금액, 미입력·잘못된 값이면 빈 문자열.
 * Raises: 없음. 파서 오류는 빈 안내로 처리하며 입력 검증은 기존 적용 단계가 수행한다.
 * Side Effects: 없음. 입력을 바꾸거나 비용·원값을 합산하지 않는다.
 */
function oneTimeCostHint(value, unit) {
  try {
    if (parseWorkforceBudget(value, unit) === '0') return '0원 · 별도 일회성 비용 없음';
  } catch { return ''; }
  return workforceMoneyHint(value, unit);
}

/**
 * 고른 변경 항목의 필수 입력과 선택 비용을 나누어 구성한다.
 * Args: mode(검토 방향), scenario(선택안), editor(편집 스냅샷), selectedEventId(현재 입퇴사), busy(잠금).
 * Returns: 조건 선택·적용 버튼 HTML. mode가 없으면 방향 선택 안내만 표시한다.
 * Raises: 없음. Side Effects: 없음. 편집값을 초안이나 계산 결과로 확정하지 않는다.
 */
function compositionPanel(mode, scenario, editor, selectedEventId, busy) {
  const direction = DIRECTIONS.find(item => item.id === mode);
  if (!direction) return '<div class="ws-composition-empty"><p>변경할 항목을 선택하세요.</p><span>인원과 적용 시점을 입력한 뒤 결과를 비교합니다.</span></div>';
  const matches = editor?.scenarioId === scenario.id;
  const values = matches && editor.values && typeof editor.values === 'object' ? editor.values : {};
  const locked = busy || !matches;
  let content = '';
  if (mode === 'hire' || mode === 'exit') {
    content = `${eventChoice(scenario, matches ? editor.eventId || selectedEventId : selectedEventId, mode, locked)}<div class="ws-condition-fields"><div class="ws-condition-item"><label class="ws-sentence-number"><span>${mode === 'hire' ? '몇 명을 채용하나요?' : '몇 명이 퇴직하나요?'} <small>필수</small></span><div class="ws-number-unit"><input type="number" inputmode="numeric" min="1" max="1000000" step="1" data-workforce-compose-field="count" aria-label="${mode === 'hire' ? '채용' : '퇴직'} 인원" value="${esc(values.count ?? '')}" placeholder="인원" required${locked ? ' disabled' : ''}><span>명</span></div></label><div class="ws-choice-row" aria-label="인원 빠른 선택">${valueChoices('count', [50, 100, 200], values.count, '명', locked)}</div></div>${monthField(values.month, locked)}</div>`;
  }
  if (mode === 'pay') content = `<p class="ws-edit-scope">입퇴사 반영 후 전체 인력의 총인건비에 적용됩니다.</p><div class="ws-condition-fields"><div class="ws-condition-item"><label class="ws-sentence-number"><span>얼마나 조정하나요? <small>필수</small></span><div class="ws-number-unit"><input type="text" inputmode="decimal" data-workforce-compose-field="ratePercent" aria-label="인건비 조정률" value="${esc(values.ratePercent ?? '')}" placeholder="예: 3" required${locked ? ' disabled' : ''}><span>%</span></div><small>인상은 양수, 인하는 음수로 입력</small></label><div class="ws-choice-row" aria-label="조정률 빠른 선택">${valueChoices('ratePercent', [-3, 0, 3, 5], values.ratePercent, '%', locked)}</div></div>${monthField(values.month, locked)}</div>`;
  if (mode === 'hire' || mode === 'exit') {
    const unit = { won: '원', manwon: '만원', eok: '억원' }[values.moneyUnit] || '원';
    content += `<details class="ws-cost-assumptions"><summary>선택 사항 · ${mode === 'hire' ? '채용 유형과 별도 비용' : '퇴직 일회성 비용'}</summary><div class="ws-cost-fields">${mode === 'hire' ? `<label><span>채용 유형</span><select data-workforce-compose-field="hireType"${locked ? ' disabled' : ''}>${Object.entries({ GENERAL: '일반', NEW_GRAD: '신입', EXPERIENCED: '경력', CONTRACT: '계약' }).map(([key, label]) => `<option value="${key}"${(values.hireType || 'GENERAL') === key ? ' selected' : ''}>${label}</option>`).join('')}</select></label><label><span>채용자 1인당 연간 총인건비</span><div class="ws-number-unit"><input type="text" inputmode="text" data-workforce-compose-field="annualCostPerPersonWon" value="${esc(values.annualCostPerPersonWon ?? '')}" placeholder="비우면 현재 기준 사용"${locked ? ' disabled' : ''}><span>${unit}</span></div><small class="ws-cost-hint" data-workforce-compose-money-hint="annualCostPerPersonWon" aria-live="polite">${esc(workforceMoneyHint(values.annualCostPerPersonWon, values.moneyUnit || 'won'))}</small></label>` : ''}<label><span>1인당 일회성 ${mode === 'hire' ? '채용' : '퇴직'} 비용</span><div class="ws-number-unit"><input type="text" inputmode="text" data-workforce-compose-field="oneTimeCostPerPersonWon" value="${esc(values.oneTimeCostPerPersonWon ?? '')}" placeholder="별도 비용이 있을 때만"${locked ? ' disabled' : ''}><span>${unit}</span></div><small class="ws-cost-hint" data-workforce-compose-money-hint="oneTimeCostPerPersonWon" aria-live="polite">${esc(oneTimeCostHint(values.oneTimeCostPerPersonWon, values.moneyUnit || 'won'))}</small></label></div><p>일회성 비용은 적용월에 한 번만 반영합니다.</p></details>`;
  }
  if (mode === 'keep') content = `<div class="ws-keep-statement"><span class="ws-keep-icon">${directionIcon('steady')}</span><strong>현재 인원과 인건비를 유지합니다.</strong><p>선택안의 입퇴사·인건비 조정을 비우고 기준과 비교합니다.</p></div>`;
  const missing = mode !== 'keep' && (!/^(?:[1-9]|1[0-2])$/.test(String(values.month ?? ''))
    || String(mode === 'pay' ? values.ratePercent ?? '' : values.count ?? '').trim() === '');
  return `<section class="ws-composition" aria-label="${direction.label} 조건"><header><span class="ws-composition-kind">${direction.label} 조건</span><span class="ws-draft-label">아직 계산에 반영되지 않았습니다</span></header>${content}${editor?.error && matches ? `<p class="ws-composition-error" role="alert">${esc(editor.error)}</p>` : ''}<footer><span data-workforce-compose-hint>${missing ? mode === 'pay' ? '조정률과 적용월을 선택하세요.' : '인원과 적용월을 선택하세요.' : '선택한 조건으로 인건비와 영업이익 영향을 다시 계산합니다.'}</span><div><button type="button" class="ws-cancel" data-workforce-compose-cancel${locked ? ' disabled' : ''}>취소</button><button type="button" class="ws-apply" data-workforce-compose-apply="true"${locked || missing ? ' disabled' : ''}>조건 적용하고 비교</button></div></footer></section>`;
}

/**
 * 비교안과 변경 항목을 고른 뒤 필수 조건을 입력하는 인력 편집기를 구성한다.
 * Args: draft(현재 초안), selectedScenarioId(선택안), selectedEventId(선택 입퇴사), mode(choose·hire·exit·pay·keep), editor(편집 스냅샷), busy(잠금).
 * Returns: 실제 시나리오 선택·변경 항목·조건 편집 HTML. 유효하지 않은 선택은 안내만 표시한다.
 * Raises: 없음. Side Effects: 없음. 기본값·계산값·추천 순위를 만들거나 입력·결과·서버를 변경하지 않는다.
 */
export function workforceScenarioStudioMarkup({ draft, selectedScenarioId = '', selectedEventId = '', mode = 'choose', editor = null, busy = false } = {}) {
  const scenarios = Array.isArray(draft?.scenarios) ? draft.scenarios.filter(item => item && typeof item.id === 'string' && item.id) : [];
  const selected = selectedScenarioId ? scenarios.find(item => item.id === selectedScenarioId) : scenarios[0];
  if (!selected) return '<section class="workforce-scenario-studio"><p class="ws-selection-missing" role="status">편집할 운영안을 선택해 주세요.</p></section>';
  const locked = busy ? ' disabled' : '';
  return `<section class="workforce-scenario-studio" aria-label="시나리오 설계"><header class="ws-studio-heading"><div><span class="ws-eyebrow">변경 조건</span><h3>무엇을 바꾸시겠어요?</h3></div><span class="ws-baseline-label">${draft?.baselineMode === 'mock' ? '목업 인력 기준' : '직접 입력 기준'} · ${esc(draft?.year ?? '연도 미정')}</span></header><div class="ws-scenario-choices" role="group" aria-label="편집할 운영안">${scenarios.map(item => `<button type="button" data-workforce-compose-scenario="${esc(item.id)}" aria-pressed="${item.id === selected.id}"${locked}><span>${esc(item.name || '이름 없는 운영안')}</span><small>${item.id === selected.id ? '선택됨' : '선택'}</small></button>`).join('')}<button type="button" class="ws-add-scenario" data-workforce-action="add-scenario"${busy || scenarios.length >= 4 ? ' disabled' : ''}>비교안 추가</button></div>${currentConditions(selected)}<div class="ws-direction-options" role="group" aria-label="변경할 항목">${DIRECTIONS.map(item => `<button type="button" class="ws-thought-card is-${item.id}" data-workforce-compose-mode="${item.id}" aria-pressed="${mode === item.id}"${locked}><span class="ws-thought-icon">${directionIcon(item.symbol)}</span><span><strong>${item.label}</strong><small>${item.note}</small></span><span class="ws-thought-check" aria-hidden="true">${mode === item.id ? '✓' : ''}</span></button>`).join('')}</div>${compositionPanel(mode, selected, editor, selectedEventId, busy)}</section>`;
}
