import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { formatCompactNumber } from './display-numbers.js';
import { workforceMoneyHint } from './workforce-money.js';
import { workforceProfitMarkup, manMonthLabel } from './workforce-profit-view.js';
import { workforceDecisionMarkup } from './workforce-decision-view.js';
import { workforceScenarioStudioMarkup } from './workforce-scenario-view.js';
import { workforceAllocationFormMarkup, workforceAllocationMarkup } from './workforce-allocation-view.js';

const COLORS = ['#377ba7', '#47958a', '#a180b4', '#ba9360', '#657cba', '#b87779'];
const CHART = Object.freeze({ left: 84, top: 30, width: 1092, height: 180 });
const MONEY_UNITS = Object.freeze({ won: '원', manwon: '만원', eok: '억원' });

/**
 * 명시된 비음수 정수만 입력 초안 문자열로 변환한다.
 * Args: value(사용자가 선택한 인원 또는 월).
 * Returns: 명시된 정수 문자열 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 값이 없을 때 임의 숫자를 넣지 않는다.
 */
function initialInteger(value) {
  return (typeof value === 'string' && /^\d+$/.test(value) || Number.isSafeInteger(value) && value >= 0) ? String(value) : '';
}

/**
 * 자연어에서 선택한 시나리오를 편집 가능한 인력 가정으로 만든다.
 * Args: scenarios(이름·hires·exits·month가 명시된 선택 시나리오 배열).
 * Returns: 목업 기준·전사 손익 연결·공통 만원 단위와 결정적 ID를 가진 2026년 초안. 기본은 한 안이고 입력값은 비운다. 명시한 입퇴사 0명은 현행 유지한다.
 * Raises: 없음. Side Effects: 없음. 원본 입력·날짜·네트워크에 의존하지 않는다.
 */
export function initialWorkforceDraft(scenarios = []) {
  const sources = Array.isArray(scenarios) && scenarios.length ? scenarios : [{ name: '시나리오 A' }];
  return { year: 2026, moneyUnit: 'manwon', profitTarget: 'company', baselineMode: 'mock', baselineHeadcount: '', annualCostPerPersonWon: '', scenarios: sources.map((source, index) => {
    const values = source && typeof source === 'object' ? source : {};
    const month = initialInteger(values.month);
    const events = [];
    for (const [key, type] of [['hires', 'HIRE'], ['exits', 'EXIT']]) {
      if (initialInteger(values[key]) !== '' && Number(values[key]) > 0) events.push({ type, count: initialInteger(values[key]) });
    }
    const unchanged = initialInteger(values.hires) === '0' && initialInteger(values.exits) === '0';
    if (!events.length && !unchanged) events.push({ type: 'HIRE', count: '' });
    return { id: `scenario-${index + 1}`, name: typeof values.name === 'string' && values.name.trim() ? values.name : `시나리오 ${index + 1}`, events: events.map((event, eventIndex) => ({ id: `event-${index + 1}-${eventIndex + 1}`, ...event, month: Number(month) >= 1 && Number(month) <= 12 ? month : '', annualCostPerPersonWon: '' })) };
  }) };
}

/**
 * 현재 확정본에서 확인한 조직만 인력 가정의 손익 연결 대상으로 제시한다.
 * Args: draft(선택 대상·연도), profitContext(현재 기준·확인한 조직 목록·조회 상태), busy(동작 잠금).
 * Returns: 연결 대상 선택과 기준 안내 HTML. Raises: 없음.
 * Side Effects: 없음. 없는 조직을 전사로 대신 선택하거나 기준을 변경하지 않는다.
 */
export function workforceLinkMarkup({ draft, profitContext = {}, busy = false } = {}) {
  const target = draft?.profitTarget || 'none', basis = profitContext?.basis;
  const organizations = Array.isArray(profitContext?.organizations) ? profitContext.organizations.filter(item => item
    && /^[1-9]\d*$/.test(String(item.id)) && typeof item.name === 'string' && item.name.trim()) : [];
  const missingTarget = !['none', 'company'].includes(target) && !organizations.some(item => String(item.id) === target);
  const validBasis = basis && Number.isInteger(basis.year) && Number.isInteger(basis.month);
  const note = target === 'none' ? '맨먼스와 인건비만 비교합니다.'
    : !validBasis ? '확정본을 선택해 주세요.'
      : `${basis.year}년 ${basis.month}월 · ${basis.label || '선택 확정본'}`;
  const mismatch = target !== 'none' && validBasis && String(draft?.year) !== String(basis.year);
  return `<div class="workforce-link"><label><span>비교 대상</span><select data-workforce-field="profitTarget"${busy ? ' disabled' : ''}>
      <option value="company"${target === 'company' ? ' selected' : ''}>전사</option>
      ${organizations.map(item => `<option value="${esc(item.id)}"${String(item.id) === target ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}
      ${missingTarget ? `<option value="${esc(target)}" selected disabled>선택 조직 확인 필요</option>` : ''}
      <option value="none"${target === 'none' ? ' selected' : ''}>인건비만 비교</option>
    </select></label><div class="workforce-link-basis"><span>${esc(note)}</span>${mismatch ? `<strong>손익 기준 연도 ${basis.year}년에 맞춰 주세요.</strong>` : missingTarget ? '<strong>현재 확정본에서 선택 조직을 확인하지 못했습니다.</strong>' : target !== 'none' && profitContext?.status === 'loading' ? '<span>조직 목록 조회 중…</span>' : ''}</div></div>`;
}

/**
 * 선택한 범위와 연도에 정확히 대응하는 목업 기준 한 건을 확인한다.
 * Args: draft(기준 방식·범위·연도), baselineContext(기준 목록 조회 상태와 응답).
 * Returns: ready(계산 가능 여부), item·catalog(확인한 기준), message(미확인 사유).
 * Raises: 없음. Side Effects: 없음. 다른 조직이나 연도의 값으로 대체하지 않는다.
 */
function baselineSelection(draft, baselineContext) {
  if (draft?.baselineMode !== 'mock') return { ready: true };
  if (baselineContext?.status === 'loading') return { ready: false, message: '인력 기준을 불러오는 중…' };
  if (baselineContext?.status === 'error') return { ready: false, message: baselineContext.error || '인력 기준을 불러오지 못했습니다.' };
  const catalog = baselineContext?.catalog;
  if (baselineContext?.status !== 'ready' || catalog?.kind !== 'WORKFORCE_BASELINES' || catalog.source !== 'MOCK'
    || typeof catalog.datasetId !== 'string' || !catalog.datasetId || !Number.isInteger(catalog.year)
    || !Array.isArray(catalog.items)) return { ready: false, message: '사용 가능한 인력 기준이 없습니다.' };
  if (String(draft?.year) !== String(catalog.year)) return { ready: false, message: `${catalog.year}년 목업 기준입니다. 연도를 맞추거나 직접 입력해 주세요.` };
  const target = draft?.profitTarget || 'none';
  const matches = catalog.items.filter(item => item && (['company', 'none'].includes(target)
    ? item.organizationId === null : /^[1-9]\d*$/.test(target) && item.organizationId === target));
  const item = matches.length === 1 ? matches[0] : null;
  if (!item || typeof item.organizationName !== 'string' || !item.organizationName.trim()
    || !Number.isSafeInteger(item.headcount) || item.headcount < 0 || item.headcount > 1000000
    || !workforceMoneyHint(item.annualCostPerPersonWon, 'won')
    || ![item.annualCostPerPersonWon, item.annualCostWon].every(value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) && exactWon(value) !== '—')) {
    return { ready: false, message: '선택한 범위의 인력 기준이 없습니다. 직접 입력할 수 있습니다.' };
  }
  return { ready: true, item, catalog };
}

/**
 * 목업 인건비를 만·억 원 단위로 읽기 쉽게 표시하고 정확한 원값을 보존한다.
 * Args: value(검증된 비음수 원 문자열).
 * Returns: 단위 요약과 정확한 원값 title을 가진 HTML.
 * Raises: 없음. Side Effects: 없음. 금액을 재산정하지 않으며 반올림된 요약은 기존 표시 함수가 명시한다.
 */
function baselineMoneyMarkup(value) {
  const digits = value.split('.')[0].replace(/^0+/, '').length;
  const options = digits >= 9 ? { unit: '억 원', scale: 8 } : digits >= 5 ? { unit: '만 원', scale: 4 } : { unit: '원' };
  return `<span title="${esc(exactWon(value))}원">${esc(formatCompactNumber(value, options))}</span>`;
}

/**
 * 기준 방식·연도와 선택 범위의 목업 요약 또는 직접 입력 필드를 구성한다.
 * Args: draft(인력 초안), baselineContext(목업 목록과 조회 상태), busy(편집 잠금).
 * Returns: workforceBaseline 컨테이너 안에 넣을 HTML. 기존 방식 없는 초안은 직접 입력으로 유지한다.
 * Raises: 없음. Side Effects: 없음. 시나리오 입력을 다시 만들거나 조회·금액 계산을 하지 않는다.
 */
export function workforceBaselineMarkup({ draft, baselineContext = {}, busy = false } = {}) {
  const current = draft || initialWorkforceDraft(), mock = current.baselineMode === 'mock';
  const locked = busy ? ' disabled' : '', selection = baselineSelection(current, baselineContext);
  const moneyUnit = Object.hasOwn(MONEY_UNITS, current.moneyUnit) ? current.moneyUnit : 'won';
  const example = { won: '예: 60,000,000 또는 6천만원', manwon: '예: 6,000 또는 6천만원', eok: '예: 0.6 또는 6천만원' }[moneyUnit];
  const controls = `<div class="workforce-baseline-controls"><label><span>인력 기준</span><select ${fieldAttributes('baselineMode')}${locked}><option value="mock"${mock ? ' selected' : ''}>목업 기준</option><option value="manual"${mock ? '' : ' selected'}>직접 입력</option></select></label><label class="workforce-baseline-year"><span>연도</span><input type="number" inputmode="numeric" min="2000" max="2100" step="1" ${fieldAttributes('year')} value="${esc(current.year ?? '')}" required${locked}></label></div>`;
  if (!mock) return `${controls}<section class="workforce-baseline-inputs" aria-label="직접 입력 기준"><label><span>현재 인원</span><div class="workforce-input-unit"><input type="number" inputmode="numeric" min="0" max="1000000" step="1" ${fieldAttributes('baselineHeadcount')} value="${esc(current.baselineHeadcount ?? '')}" placeholder="입력" required${locked}><small>명</small></div></label><label class="workforce-baseline-cost"><span>1인당 연간 총인건비</span><div class="workforce-money-input workforce-input-unit"><input type="text" inputmode="text" ${fieldAttributes('annualCostPerPersonWon')} value="${esc(current.annualCostPerPersonWon ?? '')}" placeholder="${example}" required${locked}><small>${MONEY_UNITS[moneyUnit]}</small></div><small class="workforce-money-hint" data-workforce-money-hint="baseline" aria-live="polite">${esc(workforceMoneyHint(current.annualCostPerPersonWon, moneyUnit))}</small></label></section>`;
  if (!selection.ready) return `${controls}<p class="workforce-baseline-state" role="status">${esc(selection.message)}</p>`;
  const { item, catalog } = selection;
  return `<section class="workforce-baseline-summary" aria-label="목업 인력 기준"><header><div><strong>${esc(item.organizationName)}</strong><span class="workforce-mock-badge">목업</span></div><span>${esc(catalog.asOf || `${catalog.year}년`)} 기준</span></header><dl><div><dt>현재 인원</dt><dd>${esc(countLabel(item.headcount))}</dd></div><div><dt>1인당 연간 총인건비</dt><dd>${baselineMoneyMarkup(item.annualCostPerPersonWon)}</dd></div><div><dt>연간 총인건비</dt><dd>${baselineMoneyMarkup(item.annualCostWon)}</dd></div></dl><p>${esc(catalog.label || '인력 기준')} · 실제 인사 자료와 무관한 가정값</p></section><details class="workforce-baseline-options"><summary>기준 방식·연도 변경</summary>${controls}</details>`;
}

/**
 * 입력 필드에 상위 화면이 사용하는 시나리오·이벤트 ID를 붙인다.
 * Args: field(필드명), scenarioId(시나리오 ID), eventId(이벤트 ID).
 * Returns: 이스케이프한 data 속성 문자열.
 * Raises: 없음. Side Effects: 없음.
 */
function fieldAttributes(field, scenarioId = '', eventId = '') {
  return `data-workforce-field="${esc(field)}"${scenarioId ? ` data-workforce-scenario="${esc(scenarioId)}"` : ''}${eventId ? ` data-workforce-event="${esc(eventId)}"` : ''}`;
}

/**
 * 시나리오와 입퇴사 행을 추가·삭제할 버튼을 만든다.
 * Args: action(동작명), label(버튼명), busy(잠금), scenarioId(시나리오 ID), eventId(이벤트 ID).
 * Returns: 부모 이벤트 핸들러에 연결할 버튼 HTML.
 * Raises: 없음. Side Effects: 없음. 직접 입력 상태를 변경하지 않는다.
 */
function actionButton(action, label, busy, scenarioId = '', eventId = '') {
  return `<button type="button" class="workforce-action${action.startsWith('remove') ? ' is-remove' : ''}" data-workforce-action="${esc(action)}"${scenarioId ? ` data-workforce-scenario="${esc(scenarioId)}"` : ''}${eventId ? ` data-workforce-event="${esc(eventId)}"` : ''}${busy ? ' disabled' : ''}>${esc(label)}</button>`;
}

/**
 * 한 입퇴사 이벤트의 가정을 입력하는 행을 구성한다.
 * Args: event(입퇴사 초안), scenarioId(소속 시나리오), busy(잠금), index(행 위치), moneyUnit(공통 입력 단위).
 * Returns: 유형·인원·적용월·선택 인건비 입력 HTML.
 * Raises: 없음. Side Effects: 없음. 퇴사 행의 채용 인건비는 적용하지 않고 비활성화한다.
 */
function eventRow(event, scenarioId, busy, index, moneyUnit) {
  const locked = busy ? ' disabled' : '';
  const exit = event.type === 'EXIT';
  const moneyHint = exit || !String(event.annualCostPerPersonWon || '').trim()
    ? '기준 인건비 사용' : workforceMoneyHint(event.annualCostPerPersonWon, moneyUnit);
  return `<div class="workforce-event"><span class="workforce-event-index" aria-hidden="true">${index + 1}</span>
    <label><span>구분</span><select ${fieldAttributes('type', scenarioId, event.id)}${locked}><option value="HIRE"${!exit ? ' selected' : ''}>입사</option><option value="EXIT"${exit ? ' selected' : ''}>퇴사</option></select></label>
    <label><span>인원</span><div class="workforce-input-unit"><input type="number" inputmode="numeric" min="1" max="1000000" step="1" ${fieldAttributes('count', scenarioId, event.id)} value="${esc(event.count ?? '')}" aria-label="${index + 1}번 ${exit ? '퇴사' : '입사'} 인원" placeholder="입력" required${locked}><small>명</small></div></label>
    <label><span>적용월</span><select ${fieldAttributes('month', scenarioId, event.id)} required${locked}><option value=""${!event.month ? ' selected' : ''}>월 선택</option>${Array.from({ length: 12 }, (_, monthIndex) => `<option value="${monthIndex + 1}"${String(event.month) === String(monthIndex + 1) ? ' selected' : ''}>${monthIndex + 1}월</option>`).join('')}</select></label>
    <label class="workforce-event-cost"><span>채용자 1인당 연간 총인건비 <small>선택</small></span><div class="workforce-money-input workforce-input-unit"><input type="text" inputmode="text" ${fieldAttributes('annualCostPerPersonWon', scenarioId, event.id)} value="${exit ? '' : esc(event.annualCostPerPersonWon ?? '')}" placeholder="${exit ? '기준 인건비 적용' : '기준과 다를 때 입력'}"${busy || exit ? ' disabled' : ''}><small>${MONEY_UNITS[moneyUnit]}</small></div><small class="workforce-money-hint" data-workforce-money-hint="${esc(event.id)}" data-workforce-scenario="${esc(scenarioId)}" aria-live="polite">${esc(moneyHint)}</small></label>
    ${actionButton('remove-event', '행 삭제', busy, scenarioId, event.id)}<details class="workforce-event-assumptions"><summary>${exit ? '퇴직 비용 가정' : '채용 유형·일회성 비용'}</summary><div>${!exit ? `<label><span>채용 유형</span><select ${fieldAttributes('hireType', scenarioId, event.id)}${locked}>${Object.entries({ GENERAL: '일반', NEW_GRAD: '신입', EXPERIENCED: '경력', CONTRACT: '계약' }).map(([key, label]) => `<option value="${key}"${(event.hireType || 'GENERAL') === key ? ' selected' : ''}>${label}</option>`).join('')}</select></label>` : ''}<label><span>1인당 일회성 ${exit ? '퇴직' : '채용'} 비용</span><div class="workforce-input-unit"><input type="text" inputmode="text" ${fieldAttributes('oneTimeCostPerPersonWon', scenarioId, event.id)} value="${esc(event.oneTimeCostPerPersonWon ?? '')}" placeholder="별도 비용이 있을 때 입력"${locked}><small>${MONEY_UNITS[moneyUnit]}</small></div></label></div><p>해당 월 한 번만 반영 · 연간 총인건비에 포함된 비용은 제외</p></details></div>`;
}

/**
 * 적용월부터 전체 인원에게 반영할 선택 인건비 조정 조건을 표시한다.
 * Args: scenario(조정 조건이 선택적으로 포함된 시나리오), busy(편집 잠금).
 * Returns: 조정률·적용월 입력 HTML. 비율 공란은 조정 미적용이다.
 * Raises: 없음. Side Effects: 없음. 입력을 계산하거나 임의 비율을 채우지 않는다.
 */
function payAdjustmentFields(scenario, busy) {
  const adjustment = scenario.payAdjustment || {}, locked = busy ? ' disabled' : '';
  const hasRate = String(adjustment.ratePercent ?? '').trim() !== '';
  return `<div class="workforce-pay-adjustment"><div><strong>전체 인건비 조정</strong><small>선택</small></div><label><span>조정률</span><div class="workforce-input-unit"><input type="text" inputmode="decimal" ${fieldAttributes('payRatePercent', scenario.id)} value="${esc(adjustment.ratePercent ?? '')}" placeholder="예: 5"${adjustment.month ? ' required' : ''}${locked}><small>%</small></div></label><label><span>적용월</span><select ${fieldAttributes('payMonth', scenario.id)}${hasRate ? ' required' : ''}${locked}><option value=""${!adjustment.month ? ' selected' : ''}>월 선택</option>${Array.from({ length: 12 }, (_, index) => `<option value="${index + 1}"${String(adjustment.month) === String(index + 1) ? ' selected' : ''}>${index + 1}월부터</option>`).join('')}</select></label></div>`;
}

/**
 * 시나리오 이름과 입퇴사 입력 행을 하나의 카드로 묶는다.
 * Args: scenario(시나리오 초안), index(표시 순서), busy(잠금), moneyUnit(공통 입력 단위).
 * Returns: 가정 입력 카드 HTML. 빈 이벤트 목록은 입퇴사 없음으로 표시한다.
 * Raises: 없음. Side Effects: 없음.
 */
function scenarioCard(scenario, index, busy, moneyUnit) {
  const events = scenario.events || [];
  return `<section class="workforce-scenario" style="--scenario-color:${COLORS[index % COLORS.length]}"><header><label><span class="workforce-sr-only">시나리오 이름</span><input class="workforce-scenario-name" type="text" ${fieldAttributes('name', scenario.id)} value="${esc(scenario.name || '')}" maxlength="40" placeholder="시나리오 이름" required${busy ? ' disabled' : ''}></label>${actionButton('remove-scenario', '시나리오 삭제', busy, scenario.id)}</header><div class="workforce-event-list">${events.length ? events.map((event, eventIndex) => eventRow(event, scenario.id, busy, eventIndex, moneyUnit)).join('') : '<p class="workforce-muted">입퇴사 없음 · 현재 인원 유지</p>'}</div><footer>${actionButton('add-event', '+ 입퇴사 추가', busy, scenario.id)}</footer>${payAdjustmentFields(scenario, busy)}</section>`;
}

/**
 * 정수 인원을 0과 결측을 구분하여 읽는다.
 * Args: value(정수 또는 정수 문자열).
 * Returns: 정밀 정수 문자열 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
function countValue(value) {
  if (Number.isSafeInteger(value) && value >= 0) return String(value);
  return typeof value === 'string' && value.length <= 80 && /^\d+$/.test(value) ? value : null;
}

/**
 * 인원을 정확한 숫자와 명 단위로 표시한다.
 * Args: value(인원).
 * Returns: 인원 문자열 또는 미확인.
 * Raises: 없음. Side Effects: 없음.
 */
function countLabel(value) {
  const raw = countValue(value);
  return raw === null ? '미확인' : `${raw.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}명`;
}

/**
 * 원 단위 인건비를 간결한 차트 라벨로 표시한다.
 * Args: value(원 단위 문자열), signed(증감 부호 여부).
 * Returns: 정확한 소액 또는 억 원 요약. 결측은 미확인.
 * Raises: 없음. Side Effects: 없음. 금액 계산을 하지 않는다.
 */
function costLabel(value, signed = false) {
  if (exactWon(value) === '—') return '미확인';
  return Math.abs(Number(value)) < 100000000 ? `${exactWon(value, signed)}원` : formatCompactNumber(value, { unit: '억', scale: 8, signed });
}

/**
 * 서버 금액의 정확한 원값과 부호를 결과 표에 보존한다.
 * Args: value(서버 금액), signed(증감 부호 여부).
 * Returns: 원값 title과 요약 금액 HTML 또는 미확인.
 * Raises: 없음. Side Effects: 없음. 결과 값과 인과관계를 다시 산정하지 않는다.
 */
function moneyMarkup(value, signed = false) {
  const exact = exactWon(value, signed);
  if (exact === '—') return '<span class="workforce-muted">미확인</span>';
  const sign = /[1-9]/.test(value) ? value.startsWith('-') ? 'negative' : 'positive' : 'zero';
  return `<span class="workforce-money"${signed ? ` data-sign="${sign}"` : ''} title="${esc(exact)}원">${esc(costLabel(value, signed))}</span>`;
}

/**
 * 월별 결과를 중복이나 누락을 임의 보충하지 않고 읽는다.
 * Args: scenario(서버 시나리오 결과), month(1~12월).
 * Returns: 해당 월 한 건 또는 null.
 * Raises: 없음. Side Effects: 없음. 결측을 0으로 만들지 않는다.
 */
function scenarioMonth(scenario, month) {
  const matches = (scenario.months || []).filter(entry => entry?.month === month);
  return matches.length === 1 ? matches[0] : null;
}

/**
 * 서로 다른 시나리오에 공통으로 적용할 세로 축을 만든다.
 * Args: values(유효한 숫자 문자열), count(인원 차트 여부).
 * Returns: 최솟값·최댓값과 정확한 끝값 라벨.
 * Raises: 없음. Side Effects: 없음. Number는 좌표 배치에만 사용한다.
 */
function chartScale(values, count = false) {
  let minimum = 0, maximum = 0, minimumRaw = '0', maximumRaw = '0';
  for (const value of values) {
    if ((count ? countValue(value) === null : exactWon(value) === '—') || !Number.isFinite(Number(value))) continue;
    const number = Number(value);
    if (number < minimum) { minimum = number; minimumRaw = value; }
    if (number > maximum) { maximum = number; maximumRaw = value; }
  }
  return { minimum, maximum: maximum === minimum ? 1 : maximum, ticks: maximum === minimum ? ['0'] : minimum < 0 && maximum > 0 ? [maximumRaw, '0', minimumRaw] : [maximumRaw, minimumRaw] };
}

/**
 * 공통 척도에서 금액 또는 인원의 세로 좌표를 구한다.
 * Args: value(유효한 숫자), scale(차트 척도).
 * Returns: SVG y 좌표.
 * Raises: 없음. Side Effects: 없음.
 */
function chartY(value, scale) {
  return CHART.top + (scale.maximum - Number(value)) / (scale.maximum - scale.minimum) * CHART.height;
}

/**
 * 한 월의 차트 가로 중앙 좌표를 구한다.
 * Args: month(1~12월).
 * Returns: SVG x 좌표.
 * Raises: 없음. Side Effects: 없음.
 */
function chartX(month) {
  return CHART.left + (month - 0.5) * CHART.width / 12;
}

/**
 * 공통 눈금과 12개월 라벨을 차트에 표시한다.
 * Args: scale(공통 척도), count(인원 차트 여부).
 * Returns: SVG 눈금 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function chartAxes(scale, count = false) {
  return scale.ticks.map(value => `<g class="workforce-gridline"><line x1="${CHART.left}" x2="${CHART.left + CHART.width}" y1="${chartY(value, scale)}" y2="${chartY(value, scale)}"/><text x="${CHART.left - 12}" y="${chartY(value, scale) + 4}" text-anchor="end">${esc(count ? countLabel(value) : costLabel(value))}</text></g>`).join('') + Array.from({ length: 12 }, (_, index) => `<text class="workforce-month-label" x="${chartX(index + 1)}" y="244" text-anchor="middle">${index + 1}월</text>`).join('');
}

/**
 * 기준 인원과 시나리오별 월말 인원을 선으로 비교한다.
 * Args: result(서버 인력 계산 결과).
 * Returns: 인원 추이 SVG. 결측 월 사이에는 선을 잇지 않는다.
 * Raises: 없음. Side Effects: 없음. 인원이나 입퇴사 합계를 재계산하지 않는다.
 */
function headcountChart(result) {
  const baseline = countValue(result.baseline?.headcount);
  const series = result.scenarios;
  const scale = chartScale([baseline, ...series.flatMap(scenario => Array.from({ length: 12 }, (_, index) => countValue(scenarioMonth(scenario, index + 1)?.headcount)))], true);
  let lines = baseline === null ? '' : `<g class="workforce-baseline"><title>기준 인원 ${esc(countLabel(baseline))}</title><line x1="${chartX(1)}" x2="${chartX(12)}" y1="${chartY(baseline, scale)}" y2="${chartY(baseline, scale)}"/></g>`;
  lines += series.map((scenario, index) => {
    let connected = false, path = '', points = '';
    for (let month = 1; month <= 12; month += 1) {
      const value = countValue(scenarioMonth(scenario, month)?.headcount);
      if (value === null) { connected = false; continue; }
      const x = chartX(month), y = chartY(value, scale);
      path += `${connected ? ' L' : ' M'}${x},${y}`; connected = true;
      points += `<g data-workforce-month="${month}" data-value="${esc(value)}"><title>${esc(scenario.name)} · ${month}월 ${esc(countLabel(value))}</title><circle cx="${x}" cy="${y}" r="3.5"/><text x="${x}" y="${y + (index % 2 ? 17 : -10)}" text-anchor="middle">${esc(countLabel(value))}</text></g>`;
    }
    return `<g class="workforce-line" data-workforce-series="${esc(scenario.id)}" style="--series-color:${COLORS[index % COLORS.length]}"><path d="${path.trim()}"/>${points}</g>`;
  }).join('');
  return `<svg viewBox="0 0 1200 264" role="img" aria-label="가정별 월간 인원 추이">${chartAxes(scale, true)}${lines}</svg>`;
}

/**
 * 시나리오별 월간 인건비와 기준 비용을 같은 금액 척도로 비교한다.
 * Args: result(서버 인력 계산 결과).
 * Returns: 정확한 원값 title과 요약 라벨이 있는 막대 차트 SVG.
 * Raises: 없음. Side Effects: 없음. 월 비용이나 증감액을 재계산하지 않는다.
 */
function costChart(result) {
  const baseline = result.baseline?.monthlyCostWon;
  const values = result.scenarios.flatMap(scenario => Array.from({ length: 12 }, (_, index) => scenarioMonth(scenario, index + 1)?.costWon));
  const scale = chartScale([baseline, ...values]);
  const barWidth = Math.min(26, 68 / Math.max(1, result.scenarios.length));
  const baselineLine = exactWon(baseline) === '—' ? '' : `<g class="workforce-baseline"><title>기준 월 인건비 ${esc(exactWon(baseline))}원</title><line x1="${CHART.left}" x2="${CHART.left + CHART.width}" y1="${chartY(baseline, scale)}" y2="${chartY(baseline, scale)}"/></g>`;
  const bars = result.scenarios.map((scenario, index) => Array.from({ length: 12 }, (_, monthIndex) => {
    const month = monthIndex + 1, value = scenarioMonth(scenario, month)?.costWon;
    if (exactWon(value) === '—') return '';
    const x = chartX(month) + (index - (result.scenarios.length - 1) / 2) * (barWidth + 3), y = chartY(value, scale), zero = chartY('0', scale);
    return `<g class="workforce-bar" data-workforce-series="${esc(scenario.id)}" data-workforce-month="${month}" data-value="${esc(value)}" style="--series-color:${COLORS[index % COLORS.length]}"><title>${esc(scenario.name)} · ${month}월 인건비 ${esc(exactWon(value))}원</title><rect x="${x - barWidth / 2}" y="${Math.min(y, zero)}" width="${barWidth}" height="${Math.max(1, Math.abs(y - zero))}"/><text x="${x}" y="${Number(value) < 0 ? y + 14 : y - (index % 2 ? 20 : 7)}" text-anchor="middle">${esc(costLabel(value))}</text></g>`;
  }).join('')).join('');
  return `<svg viewBox="0 0 1200 264" role="img" aria-label="가정별 월간 인건비 비교">${chartAxes(scale)}${baselineLine}${bars}</svg>`;
}

/**
 * 시나리오 이름과 동일 색상의 차트 범례를 구성한다.
 * Args: scenarios(계산 결과 시나리오 배열).
 * Returns: 기준과 시나리오 범례 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function chartLegend(scenarios) {
  return `<div class="workforce-legend"><span><i class="is-baseline"></i>기준</span>${scenarios.map((scenario, index) => `<span><i style="background:${COLORS[index % COLORS.length]}"></i>${esc(scenario.name)}</span>`).join('')}</div>`;
}

/**
 * 현재 선택한 시나리오의 연간 인건비와 월별 인원·투입량·비용 증감을 함께 표시한다.
 * Args: result(서버 계산 결과), selectedScenarioId(선택 시나리오), busy(선택 잠금).
 * Returns: 정확한 서버 값을 유지하는 비용 요약과 12개월 표 HTML.
 * Raises: 없음. Side Effects: 없음. 기준 비용·차액·맨먼스를 새로 계산하거나 결측을 0으로 채우지 않는다.
 */
function costComparisonMarkup(result, selectedScenarioId, busy) {
  const selected = result.scenarios.find(item => item.id === selectedScenarioId) || result.scenarios[0];
  const months = Array.from({ length: 12 }, (_, index) => scenarioMonth(selected, index + 1));
  const rows = [
    { key: 'headcount', label: '월별 인원', count: true },
    { key: 'manMonths', label: '인력 투입량', mm: true },
    { key: 'deltaManMonths', label: '투입 증감', mm: true, signed: true },
    { key: 'costWon', label: '인건비' },
    { key: 'deltaCostWon', label: '인건비 증감', signed: true, emphasis: true }
  ];
  return `<section id="workforceCost" class="workforce-cost-preview" tabindex="-1" aria-label="현재 인건비 증감"><header><div><h3>인건비 증감</h3><span>${esc(selected.name)}${result.baselineSource?.source === 'MOCK' ? ' · 목업 인력 기준' : ''}</span></div><label><span class="workforce-sr-only">인건비 비교 시나리오</span><select data-workforce-profit-scenario${busy ? ' disabled' : ''}>${result.scenarios.map(item => `<option value="${esc(item.id)}"${item.id === selected.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label></header>
    <dl class="workforce-cost-totals"><div><dt>기준 연간 인건비</dt><dd>${moneyMarkup(result.baseline?.annualCostWon)}</dd></div><div><dt>가정 적용 인건비</dt><dd>${moneyMarkup(selected.annualCostWon)}</dd></div><div class="is-change"><dt>연간 증감</dt><dd>${moneyMarkup(selected.deltaCostWon, true)}</dd></div></dl>
    <div class="workforce-table-scroll" role="region" tabindex="0" aria-label="월별 인원·맨먼스·인건비 증감, 가로 스크롤"><table class="workforce-monthly-cost"><thead><tr><th scope="col">구분</th>${months.map((_, index) => `<th scope="col">${index + 1}월</th>`).join('')}</tr></thead><tbody><tr><th scope="row">기준 인건비</th>${months.map(() => `<td>${moneyMarkup(result.baseline?.monthlyCostWon)}</td>`).join('')}</tr>${rows.map(row => `<tr${row.emphasis ? ' class="is-emphasis"' : ''}><th scope="row">${row.label}</th>${months.map((month, index) => `<td data-workforce-cost-cell="${row.key}:${index + 1}">${row.count ? esc(countLabel(month?.[row.key])) : row.mm ? esc(manMonthLabel(month?.[row.key], row.signed)) : moneyMarkup(month?.[row.key], row.signed)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
}

/**
 * 선택한 시나리오의 연간 투입량과 월별 인원·M/M만 표시한다.
 * Args: result(서버 계산 결과), selectedScenarioId(선택 시나리오), busy(선택 잠금).
 * Returns: 선택안과 기준의 투입량 요약·인원 차트·월별 표 HTML.
 * Raises: 없음. Side Effects: 없음. 인원·M/M·증감은 서버 값을 그대로 사용하며 누락값을 산출하지 않는다.
 */
function headcountComparisonMarkup(result, selectedScenarioId, busy) {
  const selected = result.scenarios.find(item => item.id === selectedScenarioId) || result.scenarios[0];
  const months = Array.from({ length: 12 }, (_, index) => scenarioMonth(selected, index + 1));
  const rows = [
    { key: 'headcount', label: '월별 인원', count: true },
    { key: 'manMonths', label: '인력 투입량' },
    { key: 'deltaManMonths', label: '투입 증감', signed: true }
  ];
  return `<section id="workforceHeadcount" class="workforce-cost-preview workforce-headcount-preview" tabindex="-1" aria-label="선택 시나리오 인원과 맨먼스"><header><div><h3>월별 인원·M/M</h3><span>${esc(selected.name)}${result.baselineSource?.source === 'MOCK' ? ' · 목업 인력 기준' : ''}</span></div><label><span class="workforce-sr-only">인원 비교 시나리오</span><select data-workforce-profit-scenario${busy ? ' disabled' : ''}>${result.scenarios.map(item => `<option value="${esc(item.id)}"${item.id === selected.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label></header>
    <dl class="workforce-cost-totals"><div><dt>기준 연간 투입량</dt><dd>${esc(manMonthLabel(result.baseline?.annualManMonths))}</dd></div><div><dt>가정 적용 투입량</dt><dd>${esc(manMonthLabel(selected.annualManMonths))}</dd></div><div class="is-change"><dt>연간 투입 증감</dt><dd>${esc(manMonthLabel(selected.deltaManMonths, true))}</dd></div></dl>
    <div class="workforce-chart-heading">${chartLegend([selected])}</div><div class="workforce-chart-scroll" role="region" tabindex="0" aria-label="선택 시나리오 월별 인원, 가로 스크롤">${headcountChart({ ...result, scenarios: [selected] })}</div>
    <div class="workforce-table-scroll" role="region" tabindex="0" aria-label="월별 인원·맨먼스 증감, 가로 스크롤"><table class="workforce-monthly-cost"><thead><tr><th scope="col">구분</th>${months.map((_, index) => `<th scope="col">${index + 1}월</th>`).join('')}</tr></thead><tbody><tr><th scope="row">기준 인원</th>${months.map(() => `<td>${esc(countLabel(result.baseline?.headcount))}</td>`).join('')}</tr>${rows.map(row => `<tr${row.signed ? ' class="is-emphasis"' : ''}><th scope="row">${row.label}</th>${months.map((month, index) => `<td data-workforce-headcount-cell="${row.key}:${index + 1}">${row.count ? esc(countLabel(month?.[row.key])) : esc(manMonthLabel(month?.[row.key], row.signed))}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="workforce-result-note">1명 × 1개월 = 1 M/M · 월초 입퇴사</p></section>`;
}

/**
 * 연결한 손익만 표시하고 연결 결과가 없거나 잘못되면 필요한 설정을 안내한다.
 * Args: result(서버 계산 결과), selectedScenarioId(선택 시나리오), busy(선택 잠금).
 * Returns: 기존 손익 연결 UI 또는 같은 고정 ID의 미연결 안내 HTML.
 * Raises: 없음. Side Effects: 없음. 인건비 영향으로 영업이익 원값을 만들지 않는다.
 */
function profitComparisonMarkup(result, selectedScenarioId, busy) {
  const comparison = workforceProfitMarkup({ result, selectedScenarioId, busy });
  if (comparison.includes('id="workforceProfit"')) return comparison;
  return `<section id="workforceProfit" class="workforce-profit-empty" tabindex="-1" aria-label="영업이익 연결 상태"><h3>월별 영업이익 연결</h3>${comparison || '<p role="status">연결된 월별 영업이익이 없습니다.</p>'}<p>설정에서 전사 또는 조직의 영업이익을 선택하고 확정본과 같은 연도로 계산해 주세요.</p></section>`;
}

/**
 * 서버가 계산한 인력 가정의 연간 비교와 월별 차트를 표시한다.
 * Args: result(현재 또는 직전 계산 결과), profitScenarioId(선택안), busy(잠금), focus(선택 보기), selectedMonth(0 연간·1~12월), reportContext(계산 전 확인한 범위), referenceScenarioId(차이 비교 기준안).
 * Returns: 원인·조건 판단·인건비·인원·손익 콘텐츠. 신규 overview는 보고서, 구형 응답은 기존 전체 결과를 유지한다.
 * Raises: 없음. Side Effects: 없음. 계획·실적 조회 결과로 표현하거나 결과를 계산하지 않는다.
 */
function resultMarkup(result, profitScenarioId = '', busy = false, focus = 'overview', selectedMonth = 0, reportContext = {}, referenceScenarioId = '') {
  if (result?.kind !== 'WORKFORCE_SIMULATION' || !Array.isArray(result.scenarios) || !result.scenarios.length) return workforceDecisionMarkup({ busy, reportContext });
  if (['drivers', 'decision'].includes(focus) || ['overview', 'settings'].includes(focus) && result.scenarios.some(scenario => scenario.costBreakdown || scenario.decision)) return workforceDecisionMarkup({ result, selectedScenarioId: profitScenarioId, referenceScenarioId, selectedMonth, focus, busy, reportContext });
  const assumptions = Array.isArray(result.assumptions) ? result.assumptions.filter(item => typeof item === 'string') : [];
  const mockBadge = result.baselineSource?.source === 'MOCK' ? '<span class="workforce-mock-badge">목업 인력 기준</span>' : '';
  const selected = result.scenarios.find(item => item.id === profitScenarioId) || result.scenarios[0];
  if (focus === 'allocation') return workforceAllocationMarkup(selected, { selectedMonth, editable: true, busy })
    || '<p class="wf-allocation-empty">업무의 월과 인원을 입력하면 가용 인원과 배치 결과를 비교할 수 있습니다.</p>';
  if (focus === 'cost') return `<div class="workforce-focused-result" data-workforce-result-view="cost" aria-label="인건비 보기">${costComparisonMarkup(result, selected.id, busy)}<section class="workforce-chart-section"><div class="workforce-chart-heading"><h3>월별 인건비</h3>${chartLegend([selected])}</div><div class="workforce-chart-scroll" role="region" tabindex="0" aria-label="선택 시나리오 월별 인건비, 가로 스크롤">${costChart({ ...result, scenarios: [selected] })}</div></section></div>`;
  if (focus === 'headcount') return `<div class="workforce-focused-result" data-workforce-result-view="headcount" aria-label="인원과 맨먼스 보기">${headcountComparisonMarkup(result, selected.id, busy)}</div>`;
  if (focus === 'profit') return `<div class="workforce-focused-result" data-workforce-result-view="profit" aria-label="영업이익 보기">${profitComparisonMarkup(result, selected.id, busy)}</div>`;
  return `${costComparisonMarkup(result, profitScenarioId, busy)}${workforceProfitMarkup({ result, selectedScenarioId: profitScenarioId, busy })}<section class="workforce-results" aria-label="인력 시뮬레이션 계산 결과"><div class="workforce-result-heading"><h3>시나리오 비교</h3><span>가정 비교</span>${mockBadge}</div><div class="workforce-table-scroll" role="region" tabindex="0" aria-label="연간 시나리오 비교, 가로 스크롤"><table class="workforce-comparison"><thead><tr><th scope="col">시나리오</th><th scope="col">연말 인원</th><th scope="col">연간 투입량</th><th scope="col">투입 증감</th><th scope="col">연 인건비</th><th scope="col">기준 대비 증감</th><th scope="col">영업이익 영향</th></tr></thead><tbody><tr class="workforce-baseline-row"><th scope="row">기준</th><td>${esc(countLabel(result.baseline?.headcount))}</td><td>${esc(manMonthLabel(result.baseline?.annualManMonths))}</td><td class="workforce-muted">기준</td><td>${moneyMarkup(result.baseline?.annualCostWon)}</td><td class="workforce-muted">기준</td><td class="workforce-muted">기준</td></tr>${result.scenarios.map((scenario, index) => `<tr><th scope="row"><i style="background:${COLORS[index % COLORS.length]}"></i>${esc(scenario.name)}</th><td>${esc(countLabel(scenario.endingHeadcount))}</td><td>${esc(manMonthLabel(scenario.annualManMonths))}</td><td>${esc(manMonthLabel(scenario.deltaManMonths, true))}</td><td>${moneyMarkup(scenario.annualCostWon)}</td><td>${moneyMarkup(scenario.deltaCostWon, true)}</td><td>${moneyMarkup(scenario.operatingProfitImpactWon, true)}</td></tr>`).join('')}</tbody></table></div><p class="workforce-result-note">1명 × 1개월 = 1 M/M · 월초 입퇴사 · 매출과 기타 비용 고정 · 금액의 원값은 숫자에 마우스를 올려 확인</p>
    <section id="workforceHeadcount" class="workforce-chart-section" tabindex="-1"><div class="workforce-chart-heading"><h3>월별 인원·M/M</h3>${chartLegend(result.scenarios)}</div><p class="workforce-headcount-summary">${esc(selected.name)} · 연간 ${esc(manMonthLabel(selected.annualManMonths))} · 기준 대비 ${esc(manMonthLabel(selected.deltaManMonths, true))}</p><div class="workforce-chart-scroll" role="region" tabindex="0" aria-label="월별 인원 가정 비교, 가로 스크롤">${headcountChart(result)}</div></section>
    <section class="workforce-chart-section"><div class="workforce-chart-heading"><h3>월별 인건비</h3>${chartLegend(result.scenarios)}</div><div class="workforce-chart-scroll" role="region" tabindex="0" aria-label="월별 인건비 가정 비교, 가로 스크롤">${costChart(result)}</div></section>
    ${assumptions.length ? `<details class="workforce-assumptions"><summary>계산 가정</summary><ul>${assumptions.map(item => `<li>${esc(item)}</li>`).join('')}</ul></details>` : ''}</section>`;
}

/**
 * 처음 진입한 화면에서 기준 범위와 시작 방법을 제시한다.
 * Args: mode(시작 방식), context(선택 기준), busy(동작 잠금), exampleActive(별도 예시를 실행 중인지 여부).
 * Returns: 예시와 직접 입력 버튼 또는 예시 실행 안내 HTML.
 * Raises: 없음. Side Effects: 없음. 조건 변경이나 질문 전송을 실행하지 않는다.
 */
function workforceEntryMarkup(mode, context, busy, exampleActive) {
  const locked = busy ? ' disabled' : '';
  const source = [context.year && `${context.year}년`, context.scopeName, context.baselineLabel].filter(Boolean).join(' · ');
  return `<section id="workforceEntry" class="workforce-entry" aria-label="인력 시뮬레이션 시작">
    <h2>${mode === 'examples' ? '예시로 인력비 검토' : '인력 시뮬레이션'}</h2>
    ${source ? `<span class="workforce-entry-source">${esc(source)}</span>` : ''}
    ${mode === 'examples' ? '<p>채팅에서 예시 질문을 하나씩 실행해 보세요.</p>' : ''}
    <div class="workforce-entry-actions">
      ${mode === 'examples' ? '' : `<button type="button" class="workforce-entry-primary" data-workforce-entry="examples"${locked}>예시로 시작</button>`}
      <button type="button" data-workforce-entry="manual"${locked}>${exampleActive ? '내 조건으로 돌아가기' : '내 조건 입력'}</button>
    </div>
  </section>`;
}

/**
 * 결과 탐색을 핵심 보기와 펼칠 수 있는 세부 보기로 나눈다.
 * Args: focus(선택 보기), busy(동작 잠금).
 * Returns: 서버 응답을 다시 조회하지 않는 탐색 버튼 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function workforceResultNavigation(focus, busy) {
  const primary = [['overview', '비교'], ['allocation', '월별 배치'], ['cost', '인건비'], ['profit', '손익']];
  const secondary = [['headcount', '가용 인원'], ['drivers', '비용 원인']];
  const selected = ['settings', 'decision'].includes(focus) ? 'overview' : focus;
  /**
   * 보기 하나를 버튼으로 만들고 현재 선택 상태를 전달한다.
   * Args: item(보기 식별자와 화면 이름).
   * Returns: 버튼 HTML. Raises: 없음. Side Effects: 없음.
   */
  const button = ([key, label]) => `<button type="button" data-workforce-chat="${key}" aria-pressed="${selected === key}"${busy ? ' disabled' : ''}>${label}</button>`;
  return `<nav class="workforce-view-nav" aria-label="인력 분석 보기">${primary.map(button).join('')}
    <details class="workforce-other-views"${secondary.some(([key]) => key === selected) ? ' open' : ''}><summary>세부 보기</summary><div>${secondary.map(button).join('')}</div></details>
  </nav>`;
}

/**
 * 시작 선택, 홈 결과, 조건 편집을 현재 업무 단계에 맞춰 배치한다.
 * Args: draft(초안), result(서버 결과), busy(잠금), error(실패 안내), profitScenarioId(선택안), referenceScenarioId(차이 비교 기준안), profitContext(손익 문맥), baselineContext(목업 문맥), focus(선택 보기), previewPending(직전 결과 표시), selectedMonth(0 연간·1~12월), composerMode(선택 방향), composerEditor(적용 전 조건), composerOpen(조건 편집 펼침), allocationEdit(운영안의 미적용 배치 입력), entryMode(시작·예시·직접 입력), exampleActive(별도 예시를 실행 중인지 여부).
 * Returns: 시작 선택 또는 비교 결과를 먼저 보이는 HTML. 기존 입력 양식의 식별자를 보존한다.
 * Raises: 없음. Side Effects: 없음. 네트워크·저장·입력 변경·업무 데이터 조회를 수행하지 않는다.
 */
export function workforceMarkup({ draft, result, busy = false, error = '', profitScenarioId = '', referenceScenarioId = '', profitContext = {}, baselineContext = {}, focus = 'overview', previewPending = false, selectedMonth = 0, composerMode = 'choose', composerEditor = null, composerOpen = false, allocationEdit = null, entryMode = 'start', exampleActive = false } = {}) {
  const current = draft || initialWorkforceDraft();
  const locked = busy ? ' disabled' : '';
  const moneyUnit = Object.hasOwn(MONEY_UNITS, current.moneyUnit) ? current.moneyUnit : 'won';
  const baseline = baselineSelection(current, baselineContext), baselineReady = baseline.ready;
  const hasResult = result?.kind === 'WORKFORCE_SIMULATION' && Array.isArray(result.scenarios) && result.scenarios.length > 0;
  const activeFocus = ['overview', 'settings', 'drivers', 'decision', 'cost', 'headcount', 'profit', 'allocation'].includes(focus) ? focus : 'overview';
  const allocationScenario = current.scenarios.find(item => item.id === profitScenarioId) || current.scenarios[0];
  const reportContext = { year: current.year, scopeName: baseline.item?.organizationName || (current.profitTarget === 'company' ? '전사' : profitContext.organizations?.find(item => item.id === current.profitTarget)?.name || ''), baselineLabel: baseline.item ? '목업 인력 기준' : current.baselineMode === 'manual' ? '직접 입력 기준' : '' };
  const entryContext = {
    year: current.year,
    scopeName: ['company', 'none'].includes(current.profitTarget) && current.baselineMode === 'mock' ? '전사' : reportContext.scopeName,
    baselineLabel: current.baselineMode === 'mock' ? '목업 인력 기준' : '직접 입력 기준'
  };
  const isAllocationView = activeFocus === 'allocation';
  const editing = activeFocus === 'settings' || composerOpen || Boolean(allocationEdit && !isAllocationView);
  const entering = !hasResult && entryMode !== 'manual' && !editing && !isAllocationView;
  const inputsOpen = editing || !hasResult && !entering && !isAllocationView;
  const allocationForm = workforceAllocationFormMarkup(allocationScenario, selectedMonth, busy || previewPending, current.scenarios, allocationEdit);
  const nextExample = hasResult && entryMode === 'examples' ? `<button type="button" data-workforce-entry="examples"${locked}>다음 예시 질문 <span aria-hidden="true">↗</span></button>` : '';
  const restoreExample = exampleActive ? `<button type="button" data-workforce-entry="manual"${locked}>내 조건으로 돌아가기</button>` : '';
  const headingActions = nextExample || restoreExample ? `<div class="workforce-heading-actions">${nextExample}${restoreExample}</div>` : '';
  return `<div class="workforce-workspace" data-workforce-focus="${activeFocus}">
    ${entering ? workforceEntryMarkup(entryMode, entryContext, busy, exampleActive) : `<header class="workforce-heading"><h2>인력 시뮬레이션</h2>${headingActions}</header>`}
    <p id="workforceError" class="workforce-error" role="alert"${error ? '' : ' hidden'}>${esc(error)}</p>
    ${previewPending && hasResult ? '<p class="workforce-preview-warning" role="status">새 조건 계산 중 · 아래는 직전 조건의 미리보기입니다.</p>' : error && hasResult ? '<p class="workforce-preview-warning">마지막 계산 결과입니다.</p>' : ''}
    ${hasResult ? workforceResultNavigation(activeFocus, busy || previewPending) : ''}
    ${isAllocationView ? `<section id="workforceAllocationSettings" class="workforce-allocation-editor" aria-label="업무 배치 입력" tabindex="-1"><h3>업무 배치 입력</h3>${allocationForm}</section>` : ''}
    <div id="workforceResults" aria-live="polite" tabindex="-1">${hasResult ? resultMarkup(result, profitScenarioId, busy || previewPending, activeFocus, selectedMonth, reportContext, referenceScenarioId) : ''}</div>
    <details id="workforceInputs" class="workforce-inputs"${entering ? ' hidden' : ''}${inputsOpen ? ' open' : ''}>
    <summary>조건 편집</summary>
    <form id="workforceForm"${busy ? ' aria-busy="true"' : ''}><section id="workforceBasis" class="workforce-basis-step" tabindex="-1" aria-label="대상과 현재 기준"><header><h3>대상과 현재 기준</h3></header>
    <div id="workforceProfitLink">${workforceLinkMarkup({ draft: current, profitContext, busy })}</div>
    <div id="workforceBaseline">${workforceBaselineMarkup({ draft: current, baselineContext, busy })}</div>
    <div class="workforce-unit-toolbar"><label><span>금액 입력 단위</span><select ${fieldAttributes('moneyUnit')}${locked}>${Object.entries(MONEY_UNITS).map(([key, label]) => `<option value="${key}"${key === moneyUnit ? ' selected' : ''}>${label}</option>`).join('')}</select></label></div></section>
    <details id="workforceSettings" class="workforce-settings"><summary><span>세부 항목 직접 편집</span><small>여러 입퇴사 항목 · 비교안 이름</small></summary><div class="workforce-advanced-fields"><div class="workforce-scenarios-heading"><h3>시나리오 가정</h3>${actionButton('add-scenario', '+ 시나리오 추가', busy)}</div><div class="workforce-scenarios">${(current.scenarios || []).map((scenario, index) => scenarioCard(scenario, index, busy, moneyUnit)).join('')}</div><div class="workforce-submit-row"><p>월초 입퇴사 · 매출과 기타 비용 고정</p><button class="workforce-calculate" type="submit" data-workforce-baseline-ready="${baselineReady}"${busy || !baselineReady ? ' disabled' : ''}>${busy ? '계산 중…' : '조건 적용하고 비교'}</button></div></div></details></form>
    <details id="workforceScenarioStudio" class="workforce-studio-shell"${(!hasResult && !entering && activeFocus !== 'allocation') || composerOpen ? ' open' : ''}><summary><span>변경 조건</span><small>채용 · 퇴직 · 급여 조정</small></summary><div id="workforceScenarioStudioContent">${workforceScenarioStudioMarkup({ draft: current, selectedScenarioId: profitScenarioId, selectedEventId: composerEditor?.eventId || '', mode: composerMode, editor: composerEditor, busy: busy || previewPending })}</div></details>
    ${isAllocationView ? '' : `<details id="workforceAllocationSettings" class="workforce-studio-shell"${allocationEdit ? ' open' : ''}><summary><span>업무 배치</span><small>월별 가용 인원을 업무에 나누기</small></summary>${allocationForm}</details>`}
    </details></div>`;
}
