import { initialWorkforceDraft } from './workforce-view.js';
import { parseWorkforceMoney, formatWorkforceMoney, parseWorkforceBudget, formatWorkforceBudget } from './workforce-money.js';

/**
 * 아직 인원·시점·별도 단가를 정하지 않은 입력 자리인지 확인한다.
 * Args: event(초안의 입퇴사 항목). Returns: 명시한 조건이 전혀 없는지 여부.
 * Raises: 없음. Side Effects: 없음. 일부 입력한 항목을 빈 가정으로 취급하지 않는다.
 */
function emptyWorkforceEvent(event) {
  return event && ['count', 'month', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].every(key => String(event[key] ?? '').trim() === '');
}

/**
 * 선택한 운영 방향과 기존 조건으로 독립된 시나리오 편집 스냅샷을 만든다.
 * Args: draft(전체 초안), mode(hire·exit·pay·keep), scenarioId(선택안), eventId(선택 항목 또는 생략).
 * Returns: 대상 식별자·현재 값·빈 오류를 가진 편집 객체. 미지정 인원·월·비율은 빈칸이다.
 * Raises: Error 없는 시나리오·항목 또는 허용하지 않은 방향.
 * Side Effects: 없음. 카드 선택만으로 초안·계산 결과를 변경하지 않는다.
 */
export function createWorkforceComposer(draft, mode, scenarioId = '', eventId = '') {
  if (!['hire', 'exit', 'pay', 'keep'].includes(mode)) throw new Error('검토할 방향을 선택해 주세요.');
  const scenario = scenarioId ? draft.scenarios.find(item => item.id === scenarioId) : draft.scenarios[0];
  if (!scenario) throw new Error('시나리오를 다시 선택해 주세요.');
  const type = mode === 'exit' ? 'EXIT' : 'HIRE';
  const event = ['hire', 'exit'].includes(mode) ? eventId ? scenario.events.find(item => item.id === eventId)
    : scenario.events.find(item => item.type === type) || scenario.events.find(emptyWorkforceEvent) : null;
  if (eventId && (!event || event.type !== type && !emptyWorkforceEvent(event))) throw new Error('같은 구분의 입퇴사 항목을 선택해 주세요.');
  return { mode, scenarioId: scenario.id, eventId: event?.id || '', error: '', values: {
    count: event?.count ?? '', month: mode === 'pay' ? scenario.payAdjustment?.month ?? '' : event?.month ?? '',
    ratePercent: scenario.payAdjustment?.ratePercent ?? '', moneyUnit: draft.moneyUnit || 'won',
    annualCostPerPersonWon: event?.annualCostPerPersonWon ?? '',
    oneTimeCostPerPersonWon: event?.oneTimeCostPerPersonWon ?? '', hireType: event?.hireType || 'GENERAL' } };
}

/**
 * 선택을 마친 한 운영 조건을 검증해 원자적으로 해당 시나리오에 반영한다.
 * Args: draft(전체 초안), editor(선택 방향·대상·편집 값).
 * Returns: 변경된 새 초안. keep은 해당안 입퇴사·조정을 모두 지우는 명시적 현행 유지다.
 * Raises: Error 없는 대상·잘못된 숫자·누락 월·이벤트 개수 한도 초과.
 * Side Effects: 없음. 다른 안·기준·예산 조건·채용자 별도 단가는 보존한다. 빈 입력 자리만 대체한다.
 */
export function applyWorkforceComposer(draft, editor) {
  if (!editor || !['hire', 'exit', 'pay', 'keep'].includes(editor.mode)) throw new Error('검토할 방향을 먼저 선택해 주세요.');
  const next = structuredClone(draft), scenario = next.scenarios.find(item => item.id === editor.scenarioId);
  if (!scenario) throw new Error('시나리오가 바뀌었습니다. 다시 선택해 주세요.');
  if (editor.mode === 'keep') {
    scenario.events = []; delete scenario.payAdjustment;
    return next;
  }
  const values = editor.values || {}, month = requiredInteger(String(values.month ?? '').trim(), '적용월');
  if (month < 1 || month > 12) throw new Error('적용월은 1~12월로 선택해 주세요.');
  if (editor.mode === 'pay') {
    const ratePercent = workforcePayRate(String(values.ratePercent ?? '').trim());
    scenario.payAdjustment = { month: String(month), ratePercent };
    scenario.events = scenario.events.filter(event => !emptyWorkforceEvent(event));
    return next;
  }
  const count = requiredInteger(String(values.count ?? '').trim(), '입퇴사 인원');
  if (count < 1 || count > 1000000) throw new Error('입퇴사 인원은 1~1,000,000명으로 선택해 주세요.');
  const type = editor.mode === 'hire' ? 'HIRE' : 'EXIT';
  let event = scenario.events.find(item => item.id === editor.eventId);
  if (editor.eventId && (!event || event.type !== type && !emptyWorkforceEvent(event))) throw new Error('입퇴사 항목이 바뀌었습니다. 다시 선택해 주세요.');
  if (!event) {
    if (scenario.events.length >= 24) throw new Error('입퇴사 조건은 시나리오당 최대 24개입니다.');
    event = { id: nextId(`${scenario.id}-event`, scenario.events), annualCostPerPersonWon: '' };
    scenario.events.push(event);
  }
  Object.assign(event, { type, count: String(count), month: String(month) });
  if (Object.hasOwn(values, 'annualCostPerPersonWon') && type === 'HIRE') event.annualCostPerPersonWon = String(values.annualCostPerPersonWon).trim()
    ? formatWorkforceMoney(parseWorkforceMoney(values.annualCostPerPersonWon, draft.moneyUnit || 'won'), draft.moneyUnit || 'won') : '';
  if (Object.hasOwn(values, 'oneTimeCostPerPersonWon')) event.oneTimeCostPerPersonWon = String(values.oneTimeCostPerPersonWon).trim()
    ? formatWorkforceBudget(workforceEventCost(values.oneTimeCostPerPersonWon, draft.moneyUnit || 'won'), draft.moneyUnit || 'won') : '';
  if (type === 'HIRE' && Object.hasOwn(values, 'hireType')) {
    if (!['GENERAL', 'NEW_GRAD', 'EXPERIENCED', 'CONTRACT'].includes(values.hireType)) throw new Error('채용 유형을 선택해 주세요.');
    event.hireType = values.hireType;
  }
  if (type === 'EXIT') { event.annualCostPerPersonWon = ''; delete event.hireType; }
  return next;
}

/**
 * 현재 실행에서 확인한 화면 선택만 읽는다.
 * Args: selection(서버 화면 선택), runId(완료 실행), previousKey(이미 적용한 실행).
 * Returns: 허용한 선택 또는 null. Raises: 없음. Side Effects: 없음.
 */
export function currentWorkspaceSelection(selection, runId, previousKey) {
  return selection && selection.selectedRunId === runId && runId !== previousKey
    && ['company', 'control', 'organizations', 'explanations', 'workforce', 'workflow'].includes(selection.view)
    ? selection : null;
}

/**
 * 대화의 새 시나리오를 적용하면서 사용자가 입력한 기준 가정을 보존한다.
 * Args: draft(현재 입력), scenarios(도구가 확인한 시나리오).
 * Returns: 새 입력 객체. Raises: 없음. Side Effects: 없음.
 */
export function presetWorkforceDraft(draft, scenarios) {
  if (!Array.isArray(scenarios) || !scenarios.length) return structuredClone(draft);
  return { ...initialWorkforceDraft(scenarios), year: draft.year,
    baselineHeadcount: draft.baselineHeadcount, annualCostPerPersonWon: draft.annualCostPerPersonWon,
    moneyUnit: draft.moneyUnit || 'won', profitTarget: draft.profitTarget || 'none', baselineMode: draft.baselineMode || 'manual',
    ...(draft.constraints ? { constraints: { ...draft.constraints } } : {}) };
}

/**
 * 공통 표시 단위를 바꾸면서 입력한 금액의 원값을 보존한다.
 * Args: draft(현재 초안), unit(원·만원·억원 식별자).
 * Returns: 변경 여부. Raises: Error 단위 또는 변환할 기존 금액 오류.
 * Side Effects: 전체 변환 검증 후 금액 입력과 공통 단위를 함께 갱신한다.
 */
function changeMoneyUnit(draft, unit) {
  if (!['won', 'manwon', 'eok'].includes(unit)) throw new Error('금액 단위를 선택해 주세요.');
  const previous = draft.moneyUnit || 'won';
  if (previous === unit) return false;
  const targets = [draft, ...draft.scenarios.flatMap(scenario => scenario.events.filter(event => event.type === 'HIRE'))];
  const converted = targets.map(target => String(target.annualCostPerPersonWon || '').trim()
    ? formatWorkforceMoney(parseWorkforceMoney(target.annualCostPerPersonWon, previous), unit) : '');
  const budget = String(draft.constraints?.maxAdditionalCostWon ?? '').trim();
  const convertedBudget = budget ? formatWorkforceBudget(parseWorkforceBudget(budget, previous), unit) : '';
  const events = draft.scenarios.flatMap(scenario => scenario.events);
  const convertedOneTime = events.map(event => String(event.oneTimeCostPerPersonWon ?? '').trim()
    ? formatWorkforceBudget(workforceEventCost(event.oneTimeCostPerPersonWon, previous), unit) : '');
  targets.forEach((target, index) => { target.annualCostPerPersonWon = converted[index]; });
  events.forEach((event, index) => { if (Object.hasOwn(event, 'oneTimeCostPerPersonWon')) event.oneTimeCostPerPersonWon = convertedOneTime[index]; });
  if (draft.constraints) draft.constraints.maxAdditionalCostWon = convertedBudget;
  draft.moneyUnit = unit;
  return true;
}

/**
 * 허용한 입력 필드 하나를 메모리 초안에 반영한다.
 * Args: draft(초안), dataset(입력 요소 속성), value(입력 문자열).
 * Returns: 반영 여부. Raises: Error 공통 금액 단위를 변경할 수 없는 입력.
 * Side Effects: 해당 초안 필드 또는 공통 단위와 금액 입력을 갱신한다.
 */
export function updateWorkforceField(draft, dataset, value) {
  const field = dataset.workforceField;
  if (['requiredAnnualManMonths', 'maxAdditionalCostWon'].includes(field) && !dataset.workforceScenario) {
    draft.constraints = { ...draft.constraints, [field]: value };
    return true;
  }
  if (field === 'baselineMode' && !dataset.workforceScenario) {
    if (!['mock', 'manual'].includes(value)) return false;
    draft.baselineMode = value;
    return true;
  }
  if (draft.baselineMode === 'mock' && !dataset.workforceScenario
    && ['baselineHeadcount', 'annualCostPerPersonWon'].includes(field)) return false;
  if (field === 'moneyUnit' && !dataset.workforceScenario) return changeMoneyUnit(draft, value);
  if (field === 'profitTarget' && !dataset.workforceScenario) {
    if (!['none', 'company'].includes(value) && !/^[1-9][0-9]{0,18}$/.test(value)) return false;
    if (value !== draft.profitTarget) delete draft.constraints;
    draft.profitTarget = value;
    return true;
  }
  const scenario = draft.scenarios.find(item => item.id === dataset.workforceScenario);
  if (scenario && ['payRatePercent', 'payMonth'].includes(field)) {
    scenario.payAdjustment = { month: '', ratePercent: '', ...scenario.payAdjustment,
      [field === 'payMonth' ? 'month' : 'ratePercent']: value };
    return true;
  }
  const event = scenario?.events.find(item => item.id === dataset.workforceEvent);
  if (event && ['type', 'count', 'month', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].includes(field)) {
    if (field === 'type' && !['HIRE', 'EXIT'].includes(value)) return false;
    event[field] = value;
    if (event.type === 'EXIT') { event.annualCostPerPersonWon = ''; delete event.hireType; }
  } else if (scenario && !dataset.workforceEvent && field === 'name') scenario.name = value;
  else if (!dataset.workforceScenario && ['year', 'baselineHeadcount', 'annualCostPerPersonWon'].includes(field)) {
    if (field === 'year' && String(value) !== String(draft.year)) delete draft.constraints;
    draft[field] = value;
  }
  else return false;
  return true;
}

/**
 * 현재 목록에서 사용하지 않는 편집 ID를 만든다.
 * Args: prefix(ID 접두사), items(기존 행).
 * Returns: 미사용 문자열. Raises: 없음. Side Effects: 없음.
 */
function nextId(prefix, items) {
  let index = 1;
  while (items.some(item => item.id === `${prefix}-${index}`)) index++;
  return `${prefix}-${index}`;
}

/**
 * 현재 운영안의 모든 조건을 독립된 비교안으로 복제한다.
 * Args: draft(전체 인력 초안), sourceId(복제할 시나리오 ID).
 * Returns: 새 초안 draft와 새 선택 대상 scenarioId. 이름은 대화 편집 계약에 맞춰 중복 없는 비교 접미사를 붙여 40자 이내로 만든다.
 * Raises: Error 잘못된 초안·없는 또는 중복된 원본·시나리오 네 개 상한·입퇴사 배열 오류.
 * Side Effects: 없음. 원본·기준 인원·단가·조직·운영 조건을 변경하지 않고 계산도 수행하지 않는다.
 */
export function duplicateWorkforceScenario(draft, sourceId) {
  if (!draft || !Array.isArray(draft.scenarios) || draft.scenarios.some(item => !item || typeof item.id !== 'string')) {
    throw new Error('복제할 인력 시나리오를 확인해 주세요.');
  }
  const matches = draft.scenarios.filter(item => item.id === sourceId);
  if (matches.length !== 1) throw new Error('복제할 시나리오를 다시 선택해 주세요.');
  if (draft.scenarios.length >= 4) throw new Error('시나리오는 최대 4개까지 비교할 수 있습니다.');
  if (!draft.scenarios.every(item => Array.isArray(item.events) && item.events.every(event => event && typeof event === 'object' && !Array.isArray(event)))) {
    throw new Error('복제할 입퇴사 조건을 확인해 주세요.');
  }
  const next = structuredClone(draft), scenarioId = nextId('scenario', next.scenarios);
  const source = next.scenarios.find(item => item.id === sourceId), copy = structuredClone(source);
  const existingNames = new Set(next.scenarios.map(item => String(item.name || '').trim()));
  const baseName = String(source.name || '').trim() || '시나리오';
  let suffix = ' · 비교', name = baseName.slice(0, 40 - suffix.length).trimEnd() + suffix, index = 2;
  while (existingNames.has(name)) {
    suffix = ` · 비교 ${index++}`;
    name = baseName.slice(0, 40 - suffix.length).trimEnd() + suffix;
  }
  copy.id = scenarioId; copy.name = name;
  const existingEvents = next.scenarios.flatMap(item => item.events);
  copy.events = copy.events.map(event => {
    const id = nextId(`${scenarioId}-event`, existingEvents);
    const copied = { ...event, id }; existingEvents.push(copied); return copied;
  });
  next.scenarios.push(copy);
  return { draft: next, scenarioId };
}

/**
 * 입퇴사 행과 시나리오를 허용 개수 내에서 추가하거나 삭제한다.
 * Args: draft(입력), dataset(동작 버튼 속성).
 * Returns: 변경 여부. Raises: Error 개수 상한 또는 마지막 시나리오 삭제.
 * Side Effects: draft의 시나리오·이벤트 배열을 갱신한다. 모든 이벤트를 지우면 현행 유지 가정이 된다.
 */
export function editWorkforceRows(draft, dataset) {
  const action = dataset.workforceAction;
  const scenario = draft.scenarios.find(item => item.id === dataset.workforceScenario);
  if (action === 'add-scenario') {
    if (draft.scenarios.length >= 4) throw new Error('시나리오는 최대 4개까지 비교할 수 있습니다.');
    const id = nextId('scenario', draft.scenarios);
    draft.scenarios.push({ id, name: `시나리오 ${draft.scenarios.length + 1}`,
      events: [{ id: `${id}-event-1`, type: 'HIRE', count: '', month: '', annualCostPerPersonWon: '' }] });
  } else if (action === 'remove-scenario' && scenario) {
    if (draft.scenarios.length <= 1) throw new Error('시나리오를 하나 이상 유지해 주세요.');
    draft.scenarios = draft.scenarios.filter(item => item !== scenario);
  } else if (action === 'add-event' && scenario) {
    if (scenario.events.length >= 24) throw new Error('입퇴사 조건은 시나리오당 최대 24개입니다.');
    scenario.events.push({ id: nextId(`${scenario.id}-event`, scenario.events), type: 'HIRE', count: '', month: '', annualCostPerPersonWon: '' });
  } else if (action === 'remove-event' && scenario && scenario.events.some(item => item.id === dataset.workforceEvent)) {
    scenario.events = scenario.events.filter(item => item.id !== dataset.workforceEvent);
  } else return false;
  return true;
}

/**
 * 필수 정수를 빈칸에서 0으로 변환하지 않고 읽는다.
 * Args: value(입력), label(항목명).
 * Returns: 정수. Raises: Error 빈칸 또는 비정수. Side Effects: 없음.
 */
function requiredInteger(value, label) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error(`${label}을 입력해 주세요.`);
  return Number(value);
}

/**
 * 선택 범위의 연간 총 필요 M/M 입력을 유효한 정수로 확인한다.
 * Args: value(사용자가 명시한 필요 투입량). Returns: 0~12,000,000의 정수.
 * Raises: Error 빈 값·소수·범위 오류. Side Effects: 없음. 기준 인원에서 필요량을 추정하지 않는다.
 */
function requiredAnnualManMonths(value) {
  const count = requiredInteger(value, '연간 총 필요 M/M');
  if (count > 12000000) throw new Error('연간 총 필요 M/M는 0~12,000,000 범위로 입력해 주세요.');
  return count;
}

/**
 * 사용자가 정한 연간 조건만 계산 요청에 포함하며 미입력과 영 값을 구분한다.
 * Args: draft(표시 단위와 조건 입력). Returns: 명시한 조건 객체 또는 빈 객체.
 * Raises: Error 입력 형식·범위 오류. Side Effects: 없음. 충족 여부와 비용을 계산하지 않는다.
 */
function workforceConstraints(draft) {
  const values = draft.constraints || {}, constraints = {};
  if (String(values.requiredAnnualManMonths ?? '').trim()) constraints.requiredAnnualManMonths = requiredAnnualManMonths(values.requiredAnnualManMonths);
  if (String(values.maxAdditionalCostWon ?? '').trim()) constraints.maxAdditionalCostWon = parseWorkforceBudget(String(values.maxAdditionalCostWon), draft.moneyUnit || 'won');
  return constraints;
}

/**
 * 폼 입력을 계산 API 계약으로 변환하고 필수 입력을 확인한다.
 * Args: draft(편집용 입력), baselineContext(조회한 목업 기준과 조회 상태).
 * Returns: 목업 기준 식별자 또는 수동 기준값을 포함한 API 입력. Raises: Error 기준 자료·필수 입력 누락.
 * Side Effects: 없음. 표시 단위만 정확한 원 문자열로 변환하고 인건비를 계산하지 않는다.
 */
export function workforcePayload(draft, baselineContext = {}) {
  let baseline;
  if (draft.baselineMode === 'mock') {
    const row = selectedWorkforceBaseline(draft, baselineContext);
    baseline = { baselineRef: { datasetId: baselineContext.catalog.datasetId, organizationId: row.organizationId } };
  } else {
    const cost = String(draft.annualCostPerPersonWon).trim();
    if (!cost) throw new Error('1인당 연간 총인건비를 입력해 주세요.');
    baseline = { baselineHeadcount: requiredInteger(draft.baselineHeadcount, '현재 인원'),
      annualCostPerPersonWon: parseWorkforceMoney(cost, draft.moneyUnit || 'won') };
  }
  const constraints = workforceConstraints(draft);
  return { year: requiredInteger(draft.year, '연도'), ...baseline,
    ...(Object.keys(constraints).length ? { constraints } : {}), scenarios: draft.scenarios.map(scenario => ({
      id: scenario.id, name: scenario.name.trim(),
      ...(Array.isArray(scenario.allocations) ? { allocations: scenario.allocations.map(item => allocationValue(item)) } : {}),
      events: scenario.events.filter(event => !Array.isArray(scenario.allocations) || !emptyWorkforceEvent(event)).map(event => {
        const value = { type: event.type, count: requiredInteger(event.count, '입퇴사 인원'), month: requiredInteger(event.month, '적용월') };
        if (event.type === 'HIRE' && String(event.annualCostPerPersonWon || '').trim()) value.annualCostPerPersonWon = parseWorkforceMoney(event.annualCostPerPersonWon, draft.moneyUnit || 'won');
        if (String(event.oneTimeCostPerPersonWon ?? '').trim()) value.oneTimeCostPerPersonWon = workforceEventCost(event.oneTimeCostPerPersonWon, draft.moneyUnit || 'won');
        if (event.type === 'HIRE' && event.hireType) {
          if (!['GENERAL', 'NEW_GRAD', 'EXPERIENCED', 'CONTRACT'].includes(event.hireType)) throw new Error('채용 유형을 확인해 주세요.');
          value.hireType = event.hireType;
        }
        return value;
      }), ...(scenario.payAdjustment && (String(scenario.payAdjustment.ratePercent || '').trim()
        || String(scenario.payAdjustment.month || '').trim()) ? { payAdjustment: {
          ratePercent: workforcePayRate(scenario.payAdjustment.ratePercent),
          month: requiredInteger(scenario.payAdjustment.month, '인건비 조정 적용월') } } : {})
    })) };
}

/**
 * 인력비 검토 예시의 선택 단계에 해당하는 독립 초안을 만든다.
 * Args: draft(현재 연도·표시 단위·손익 대상), step(1~4 단계 번호 또는 문자열).
 * Returns: 해당 단계까지의 예시 조건을 처음부터 구성한 초안.
 * Raises: Error 지원하지 않는 단계 또는 금액 단위.
 * Side Effects: 없음. 현재 초안·계산 결과를 변경하거나 비용과 판정을 계산하지 않는다.
 */
export function workforceExampleDraft(draft, step) {
  const stage = Number(step);
  if ((typeof step !== 'string' && typeof step !== 'number') || ![1, 2, 3, 4].includes(stage)) {
    throw new Error('인력비 검토 예시 단계를 다시 선택해 주세요.');
  }
  const choices = [{ name: '현행 유지안', hires: 0, exits: 0 }];
  if (stage >= 3) choices.push({ name: '2월 3명 채용안', hires: 3, month: 2 });
  const example = initialWorkforceDraft(choices), moneyUnit = draft.moneyUnit || 'won';
  if (stage >= 2) {
    const allocations = [{ month: 1, name: '결산 지원', count: 4 }, { month: 1, name: '시스템 전환', count: 5 },
      { month: 2, name: '시스템 전환', count: 6 }];
    for (const scenario of example.scenarios) updateWorkforceAllocations(scenario, allocations);
  }
  return { ...example, year: draft.year, moneyUnit, profitTarget: draft.profitTarget || 'none', baselineMode: 'manual',
    baselineHeadcount: '30', annualCostPerPersonWon: formatWorkforceMoney('60000000', moneyUnit),
    ...(stage === 4 ? { constraints: { requiredAnnualManMonths: '380', maxAdditionalCostWon: formatWorkforceBudget('200000000', moneyUnit) } } : {}) };
}

/**
 * 전체 인건비 조정률을 비용 계산 없이 API의 십진 문자열로 확인한다.
 * Args: value(증감률 입력). Returns: 퍼센트 기호 없는 문자열.
 * Raises: Error 형식·허용 범위 오류. Side Effects: 없음.
 */
function workforcePayRate(value) {
  const rate = String(value ?? '').trim().replace(/%$/, '').replace(/^\+/, '');
  if (!/^-?\d+(?:\.\d{1,4})?$/.test(rate) || Number(rate) <= -100 || Number(rate) > 1000) {
    throw new Error('인건비 조정률은 -100% 초과, 1,000% 이하로 입력해 주세요.');
  }
  return rate.replace(/^(-?)0+(?=\d)/, '$1');
}

/**
 * 일회성 일인당 비용 입력을 명시 단위와 정밀도를 유지한 원 금액으로 검사한다.
 * Args: value(금액 입력), unit(공통 단위). Returns: 영 이상 일조 원 이하 십진 문자열.
 * Raises: Error 형식·단위·금액 한도 오류. Side Effects: 없음. 비용을 합산하지 않는다.
 */
function workforceEventCost(value, unit) {
  const amount = parseWorkforceBudget(value, unit), [whole, fraction = ''] = amount.split('.');
  if (BigInt(whole) > 1000000000000n || BigInt(whole) === 1000000000000n && /[1-9]/.test(fraction)) throw new Error('1인당 일회성 비용은 1조원 이하여야 합니다.');
  return amount;
}

/**
 * 선택한 설정의 현재 값을 채팅에서 편집할 수 있도록 복사한다.
 * Args: draft(공유 초안), key(설정 키), baselineContext(목업 기준), scenarioId(시나리오), eventId(입퇴사).
 * Returns: 단위를 포함한 편집 스냅샷 또는 설정 외 키의 null.
 * Raises: 없음. Side Effects: 없음. 조회 실패는 스냅샷 오류에 담고 누락된 인원·월은 채우지 않는다.
 */
export function createWorkforceEditor(draft, key, baselineContext, scenarioId = '', eventId = '') {
  if (!['baseline', 'cost-setting', 'events', 'month', 'pay-rate', 'criteria'].includes(key)) return null;
  const scenario = scenarioId ? draft.scenarios.find(item => item.id === scenarioId) : draft.scenarios[0];
  const event = eventId ? scenario?.events.find(item => item.id === eventId) : scenario?.events[0];
  const values = { baselineHeadcount: draft.baselineHeadcount, annualCostPerPersonWon: draft.annualCostPerPersonWon,
    moneyUnit: draft.moneyUnit || 'won', type: event?.type || 'HIRE', count: event?.count ?? '',
    month: key === 'pay-rate' ? scenario?.payAdjustment?.month ?? '' : event?.month ?? '',
    ratePercent: scenario?.payAdjustment?.ratePercent ?? '',
    eventAnnualCostPerPersonWon: event?.annualCostPerPersonWon ?? '',
    oneTimeCostPerPersonWon: event?.oneTimeCostPerPersonWon ?? '', hireType: event?.hireType || 'GENERAL',
    requiredAnnualManMonths: draft.constraints?.requiredAnnualManMonths ?? '',
    maxAdditionalCostWon: draft.constraints?.maxAdditionalCostWon ?? '' };
  let error = ['events', 'month', 'pay-rate'].includes(key) && !scenario ? '수정할 시나리오를 다시 선택해 주세요.'
    : ['events', 'month'].includes(key) && eventId && !event ? '수정할 입퇴사 항목을 다시 선택해 주세요.' : '';
  if (draft.baselineMode === 'mock' && ['baseline', 'cost-setting'].includes(key)) {
    try {
      const row = selectedWorkforceBaseline(draft, baselineContext);
      values.baselineHeadcount = String(row.headcount);
      values.annualCostPerPersonWon = formatWorkforceMoney(row.annualCostPerPersonWon, values.moneyUnit);
    } catch (failure) { error = failure.message; }
  }
  return { key, scenarioId: scenario?.id || scenarioId, eventId: event?.id || eventId, values, error };
}

/**
 * 채팅에서 직접 바꾼 필드 하나를 검증한 후 복사본에 적용한다.
 * Args: draft(현재 초안), editor(선택 설정·대상), field(필드), value(입력), baselineContext(목업 기준).
 * Returns: 해당 필드만 바뀐 새 초안. Raises: Error 대상·입력 형식·범위 오류.
 * Side Effects: 없음. 목업은 직접 입력 기준으로 복사하고 다른 시나리오·입퇴사 조건을 보존한다.
 */
export function applyWorkforceInlineField(draft, editor, field, value, baselineContext) {
  const allowed = { baseline: ['baselineHeadcount'], 'cost-setting': ['annualCostPerPersonWon'],
    events: ['type', 'count', 'month', 'eventAnnualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'], month: ['month'], 'pay-rate': ['ratePercent', 'month'],
    criteria: ['requiredAnnualManMonths', 'maxAdditionalCostWon'] };
  if (!allowed[editor?.key]?.includes(field)) throw new Error('수정할 설정을 다시 선택해 주세요.');
  const raw = String(value ?? '').trim();
  if (editor.key === 'criteria') {
    const normalized = raw === '' ? '' : field === 'requiredAnnualManMonths' ? String(requiredAnnualManMonths(raw))
      : formatWorkforceBudget(parseWorkforceBudget(raw, draft.moneyUnit || 'won'), draft.moneyUnit || 'won');
    return { ...structuredClone(draft), constraints: { ...draft.constraints, [field]: normalized } };
  }
  let normalized = raw;
  if (['baselineHeadcount', 'count', 'month'].includes(field)) {
    const labels = { baselineHeadcount: '기준 인원', count: '입퇴사 인원', month: '적용월' };
    const number = requiredInteger(raw, labels[field]);
    const min = field === 'baselineHeadcount' ? 0 : 1, max = field === 'month' ? 12 : 1000000;
    if (number < min || number > max) throw new Error(`${labels[field]}은 ${min.toLocaleString('ko-KR')}~${max.toLocaleString('ko-KR')}${field === 'month' ? '월' : '명'}으로 입력해 주세요.`);
    normalized = String(number);
  }
  if (field === 'ratePercent') normalized = workforcePayRate(raw);
  if (field === 'type' && !['HIRE', 'EXIT'].includes(raw)) throw new Error('채용 또는 퇴사를 선택해 주세요.');
  if (field === 'hireType' && !['GENERAL', 'NEW_GRAD', 'EXPERIENCED', 'CONTRACT'].includes(raw)) throw new Error('채용 유형을 선택해 주세요.');
  if (field === 'oneTimeCostPerPersonWon') normalized = raw ? formatWorkforceBudget(workforceEventCost(raw, draft.moneyUnit || 'won'), draft.moneyUnit || 'won') : '';
  if (field === 'eventAnnualCostPerPersonWon') normalized = raw ? formatWorkforceMoney(parseWorkforceMoney(raw, draft.moneyUnit || 'won'), draft.moneyUnit || 'won') : '';
  if (['baseline', 'cost-setting'].includes(editor.key)) {
    const settings = field === 'baselineHeadcount' ? { baselineHeadcount: Number(normalized) }
      : { annualCostPerPersonWon: parseWorkforceMoney(raw, draft.moneyUnit || 'won') };
    return applyWorkforcePatch(draft, { settings, scenarioUpdates: [], replaceScenarios: false }, baselineContext, {});
  }
  const next = structuredClone(draft), scenario = next.scenarios.find(item => item.id === editor.scenarioId);
  if (!scenario) throw new Error('수정할 시나리오를 다시 선택해 주세요.');
  if (editor.key === 'pay-rate') {
    scenario.payAdjustment = { month: '', ratePercent: '', ...scenario.payAdjustment, [field]: normalized };
  } else {
    let event = scenario.events.find(item => item.id === editor.eventId);
    if (!event && (editor.eventId || scenario.events.length)) throw new Error('수정할 입퇴사 항목을 다시 선택해 주세요.');
    if (!event) {
      event = { id: nextId(`${scenario.id}-event`, scenario.events), type: 'HIRE', count: '', month: '', annualCostPerPersonWon: '' };
      scenario.events.push(event);
    }
    if (event.type === 'EXIT' && ['eventAnnualCostPerPersonWon', 'hireType'].includes(field)) throw new Error('채용 항목에서만 채용 유형과 연간 단가를 바꿀 수 있습니다.');
    event[field === 'eventAnnualCostPerPersonWon' ? 'annualCostPerPersonWon' : field] = normalized;
    if (event.type === 'EXIT') { event.annualCostPerPersonWon = ''; delete event.hireType; }
  }
  return next;
}

/**
 * 현재 인력 입력과 편집 번호만 대화 도구의 문맥으로 복사한다.
 * Args: workspace(인력 화면 메모리), profitContext(확인된 조직 목록).
 * Returns: 결과 금액·인증정보를 포함하지 않는 편집 문맥.
 * Raises: 없음. Side Effects: 없음. 전달 값은 사용자 또는 목업 설정이며 업무 실적은 포함하지 않는다.
 */
export function workforceChatContext(workspace, profitContext) {
  const draft = workspace.draft;
  return { revision: workspace.revision, view: workspace.view,
    selectedMonth: Number.isInteger(workspace.selectedMonth) && workspace.selectedMonth >= 0 && workspace.selectedMonth <= 12 ? workspace.selectedMonth : 0,
    selectedScenarioId: workspace.profitScenarioId || draft.scenarios[0]?.id || '',
    organizations: (profitContext?.organizations || []).map(item => ({ id: String(item.id), name: item.name })),
    draft: { year: draft.year, moneyUnit: draft.moneyUnit || 'won', baselineMode: draft.baselineMode || 'manual',
      profitTarget: draft.profitTarget || 'none', baselineHeadcount: draft.baselineHeadcount,
      annualCostPerPersonWon: draft.annualCostPerPersonWon,
      ...(draft.constraints ? { constraints: {
        requiredAnnualManMonths: String(draft.constraints.requiredAnnualManMonths ?? ''),
        maxAdditionalCostWon: String(draft.constraints.maxAdditionalCostWon ?? '') } } : {}),
      scenarios: draft.scenarios.map(item => ({ id: item.id, name: item.name,
        events: item.events.map(event => ({ ...event })),
        ...(Array.isArray(item.allocations) ? { allocations: item.allocations.map(value => allocationValue(value)) } : {}),
        ...(item.payAdjustment ? { payAdjustment: { ...item.payAdjustment,
          ratePercent: String(item.payAdjustment.ratePercent || '').trim() ? workforcePayRate(item.payAdjustment.ratePercent) : '' } } : {}) })) } };
}

/**
 * 한 달의 전일제 업무 배치 인원과 이름을 확인한다.
 * Args: item(배치 항목), allowZero(삭제 입력 허용).
 * Returns: 공백을 정리한 업무명과 정수 월·인원.
 * Raises: Error 업무명·월·인원 형식 또는 범위 오류. Side Effects: 없음.
 */
function allocationValue(item, allowZero = false) {
  const name = typeof item?.name === 'string' ? item.name.trim() : '';
  if (!name || [...name].length > 60) throw new Error('업무명을 1~60자로 입력해 주세요.');
  const month = requiredInteger(item.month, '배치 월'), count = requiredInteger(item.count, '배치 인원');
  if (month < 1 || month > 12) throw new Error('배치 월은 1~12월 중에서 선택해 주세요.');
  if (count > 1000000 || (!allowZero && count === 0)) throw new Error('배치 인원을 확인해 주세요.');
  return { name, month, count };
}

/**
 * 지정한 시나리오의 업무명과 월이 같은 배치만 덮어쓰거나 삭제한다.
 * Args: scenario(편집 사본), updates(월·업무명·인원 배열, 0이면 삭제).
 * Returns: 없음. Raises: Error 중복·잘못된 입력·상한 초과.
 * Side Effects: 해당 시나리오의 배치만 교체한다. 급여·입퇴사 조건은 보존한다.
 */
export function updateWorkforceAllocations(scenario, updates) {
  if (!scenario || !Array.isArray(updates) || updates.length > 120) throw new Error('수정할 업무 배치를 확인해 주세요.');
  const entries = new Map(), touched = new Set();
  for (const item of scenario.allocations || []) {
    const value = allocationValue(item);
    entries.set(`${value.month}:${value.name}`, value);
  }
  for (const item of updates) {
    const value = allocationValue(item, true), key = `${value.month}:${value.name}`;
    if (touched.has(key)) throw new Error('같은 월과 업무의 배치가 중복되었습니다.');
    touched.add(key);
    if (value.count) entries.set(key, value);
    else entries.delete(key);
  }
  if (entries.size > 120) throw new Error('시나리오당 업무 배치는 최대 120개입니다.');
  scenario.allocations = [...entries.values()];
}

/**
 * 목업을 참조하지 않아도 되는 두 직접 입력 필드가 있는지 확인한다.
 * Args: settings(도구가 반환한 기준 변경).
 * Returns: 기준 인원과 인당 연간 단가가 모두 명시됐는지 여부. 값 검증은 patch 적용에서 수행한다.
 * Raises: 없음. Side Effects: 없음. 단가나 인원을 추정하지 않는다.
 */
export function hasCompleteWorkforceBaseline(settings) {
  return Boolean(settings && Object.hasOwn(settings, 'baselineHeadcount') && Object.hasOwn(settings, 'annualCostPerPersonWon'));
}

/**
 * 도구가 확인한 변경 필드만 복사한 초안에 적용해 기존 조건을 보존한다.
 * Args: draft(현재 입력), patch(검증된 도구 변경), baselineContext(목업 기준), profitContext(실제 조직 목록).
 * Returns: 변경한 새 초안. Raises: Error 기준·조직·시나리오 ID·필드·입력 오류.
 * Side Effects: 없음. 원본 초안이나 고정 목업을 수정하지 않으며 금액은 원 단위에서 표시 단위로만 환산한다.
 */
export function applyWorkforcePatch(draft, patch, baselineContext, profitContext) {
  if (!patch || typeof patch !== 'object' || !patch.settings || !Array.isArray(patch.scenarioUpdates)
    || typeof patch.replaceScenarios !== 'boolean') throw new Error('인력 조건 변경 내용을 확인하지 못했습니다.');
  const next = structuredClone(draft), settings = patch.settings;
  if (Object.keys(settings).some(key => !['year', 'profitTarget', 'baselineMode', 'baselineHeadcount', 'annualCostPerPersonWon', 'annualTotalCostWon', 'requiredAnnualManMonths', 'maxAdditionalCostWon'].includes(key))) throw new Error('지원하지 않는 인력 설정입니다.');
  if (Object.hasOwn(settings, 'year')) {
    if (!Number.isInteger(settings.year) || settings.year < 2000 || settings.year > 2100) throw new Error('인력 기준 연도를 확인해 주세요.');
    next.year = settings.year;
  }
  if (Object.hasOwn(settings, 'profitTarget')) {
    if (!['company', 'none'].includes(settings.profitTarget) && !profitContext?.organizations?.some(item => item.id === settings.profitTarget)) throw new Error('현재 확정본의 조직을 선택해 주세요.');
    next.profitTarget = settings.profitTarget;
  }
  if (String(next.year) !== String(draft.year) || next.profitTarget !== draft.profitTarget) delete next.constraints;
  for (const field of ['requiredAnnualManMonths', 'maxAdditionalCostWon']) {
    if (!Object.hasOwn(settings, field)) continue;
    const value = settings[field];
    if (value !== null && field === 'requiredAnnualManMonths' && !Number.isInteger(value)) throw new Error('연간 총 필요 M/M는 정수로 입력해 주세요.');
    const normalized = value === null ? '' : field === 'requiredAnnualManMonths' ? String(requiredAnnualManMonths(value))
      : formatWorkforceBudget(parseWorkforceBudget(value, 'won'), next.moneyUnit || 'won');
    next.constraints = { ...next.constraints, [field]: normalized };
  }
  const override = ['baselineHeadcount', 'annualCostPerPersonWon', 'annualTotalCostWon'].some(key => Object.hasOwn(settings, key));
  if (settings.baselineMode && !['mock', 'manual'].includes(settings.baselineMode)) throw new Error('인력 기준 방식을 확인해 주세요.');
  if (override && settings.baselineMode === 'mock') throw new Error('목업 기준을 직접 덮어쓸 수 없습니다.');
  if ((override || settings.baselineMode === 'manual') && next.baselineMode === 'mock' && !hasCompleteWorkforceBaseline(settings)) {
    const row = selectedWorkforceBaseline(next, baselineContext);
    next.baselineHeadcount = String(row.headcount);
    next.annualCostPerPersonWon = formatWorkforceMoney(row.annualCostPerPersonWon, next.moneyUnit || 'won');
  }
  if (settings.baselineMode) next.baselineMode = settings.baselineMode;
  if (override) next.baselineMode = 'manual';
  if (Object.hasOwn(settings, 'baselineHeadcount')) {
    if (!Number.isInteger(settings.baselineHeadcount) || settings.baselineHeadcount < 0 || settings.baselineHeadcount > 1000000) throw new Error('기준 인원을 확인해 주세요.');
    next.baselineHeadcount = String(settings.baselineHeadcount);
  }
  if (Object.hasOwn(settings, 'annualCostPerPersonWon')) next.annualCostPerPersonWon = formatWorkforceMoney(parseWorkforceMoney(settings.annualCostPerPersonWon, 'won'), next.moneyUnit || 'won');
  if (Object.hasOwn(settings, 'annualTotalCostWon') && !Object.hasOwn(settings, 'annualCostPerPersonWon')) throw new Error('총인건비에서 환산한 1인당 단가가 없습니다.');
  if (patch.replaceScenarios) next.scenarios = [];
  const touched = new Set();
  for (const change of patch.scenarioUpdates) {
    if (!change || Object.keys(change).some(key => !['id', 'name', 'events', 'payAdjustment', 'allocationUpdates'].includes(key))) throw new Error('시나리오 변경 항목을 확인해 주세요.');
    let scenario = change.id ? next.scenarios.find(item => item.id === change.id) : null;
    if (change.id && !scenario && !patch.replaceScenarios) throw new Error('수정할 시나리오가 바뀌었습니다. 다시 요청해 주세요.');
    if (!scenario) {
      scenario = { id: nextId('scenario', next.scenarios), name: '', events: [] };
      next.scenarios.push(scenario);
    }
    if (touched.has(scenario.id)) throw new Error('같은 시나리오 변경이 중복되었습니다.');
    touched.add(scenario.id);
    if (Object.hasOwn(change, 'name')) {
      if (typeof change.name !== 'string' || !change.name.trim() || change.name.length > 40) throw new Error('시나리오 이름을 확인해 주세요.');
      scenario.name = change.name.trim();
    }
    if (!scenario.name) throw new Error('새 시나리오 이름을 확인해 주세요.');
    if (Object.hasOwn(change, 'allocationUpdates')) updateWorkforceAllocations(scenario, change.allocationUpdates);
    if (Object.hasOwn(change, 'events')) {
      if (!Array.isArray(change.events) || change.events.length > 24) throw new Error('입퇴사 조건은 시나리오당 24개까지 가능합니다.');
      scenario.events = change.events.map((event, index) => {
        if (!event || !['HIRE', 'EXIT'].includes(event.type)
          || event.count !== null && (!Number.isInteger(event.count) || event.count < 1 || event.count > 1000000)
          || event.month !== null && (!Number.isInteger(event.month) || event.month < 1 || event.month > 12)) throw new Error('입퇴사 인원과 적용 월을 확인해 주세요.');
        if (event.type === 'EXIT' && event.annualCostPerPersonWon != null) throw new Error('퇴직에는 기준 인건비를 사용합니다.');
        if (event.hireType != null && (event.type !== 'HIRE' || !['GENERAL', 'NEW_GRAD', 'EXPERIENCED', 'CONTRACT'].includes(event.hireType))) throw new Error('채용 유형을 확인해 주세요.');
        return { id: `${scenario.id}-event-${index + 1}`, type: event.type, count: event.count === null ? '' : String(event.count),
          month: event.month === null ? '' : String(event.month), annualCostPerPersonWon: event.annualCostPerPersonWon == null ? ''
            : formatWorkforceMoney(parseWorkforceMoney(event.annualCostPerPersonWon, 'won'), next.moneyUnit || 'won'),
          ...(event.oneTimeCostPerPersonWon != null ? { oneTimeCostPerPersonWon: formatWorkforceBudget(workforceEventCost(event.oneTimeCostPerPersonWon, 'won'), next.moneyUnit || 'won') } : {}),
          ...(event.hireType ? { hireType: event.hireType } : {}) };
      });
    }
    if (Object.hasOwn(change, 'payAdjustment')) {
      const pay = change.payAdjustment;
      if (pay === null) delete scenario.payAdjustment;
      else {
        if (!pay || pay.month !== null && (!Number.isInteger(pay.month) || pay.month < 1 || pay.month > 12)) throw new Error('인건비 조정 적용 월을 확인해 주세요.');
        scenario.payAdjustment = { month: pay.month === null ? '' : String(pay.month), ratePercent: workforcePayRate(pay.ratePercent) };
      }
    }
  }
  if (!next.scenarios.length || next.scenarios.length > 4) throw new Error('시나리오는 1~4개까지 비교할 수 있습니다.');
  return next;
}

/**
 * 선택 연도와 조직에 정확히 대응하는 목업 인력 기준을 확인한다.
 * Args: draft(연도·연결 대상), context(목업 카탈로그 조회 상태).
 * Returns: 확인된 기준 행. Raises: Error 미조회·결측·연도·중복 조직·수치 오류.
 * Side Effects: 없음. 다른 조직의 기준을 대신 선택하거나 금액을 계산하지 않는다.
 */
export function selectedWorkforceBaseline(draft, context) {
  const catalog = context?.catalog;
  if (context?.status !== 'ready' || catalog?.kind !== 'WORKFORCE_BASELINES'
    || catalog.source !== 'MOCK' || typeof catalog.datasetId !== 'string' || !catalog.datasetId
    || !Array.isArray(catalog.items)) throw new Error(context?.error || '목업 인력 기준을 불러온 후 계산해 주세요.');
  if (catalog.year !== requiredInteger(draft.year, '연도')) throw new Error('선택 연도의 목업 인력 기준이 없습니다.');
  const organizationId = ['company', 'none'].includes(draft.profitTarget || 'none') ? null : draft.profitTarget;
  const rows = catalog.items.filter(item => item && item.organizationId === organizationId);
  if (rows.length !== 1) throw new Error('선택 조직의 목업 인력 기준이 없습니다.');
  const row = rows[0];
  if (!Number.isSafeInteger(row.headcount) || row.headcount < 0 || row.headcount > 1000000
    || typeof row.annualCostPerPersonWon !== 'string' || !/^\d+(?:\.\d{1,6})?$/.test(row.annualCostPerPersonWon)
    || Number(row.annualCostPerPersonWon) <= 0 || Number(row.annualCostPerPersonWon) > 1e12
    || typeof row.annualCostWon !== 'string' || !/^\d+(?:\.\d{1,6})?$/.test(row.annualCostWon)
    || typeof row.organizationName !== 'string' || !row.organizationName.trim()) throw new Error('목업 인력 기준의 인원·인건비를 확인해 주세요.');
  return row;
}

/**
 * 인력 가정을 연결할 실제 확정본과 조직의 식별자만 계산 요청으로 만든다.
 * Args: draft(인력 입력), context(현재 확정본과 해당 조직 목록).
 * Returns: 비교 식별자 또는 인건비만 비교하는 null.
 * Raises: Error 확정본·연도·조직 불일치. Side Effects: 없음. 손익 금액을 전송하거나 만들지 않는다.
 */
export function workforceProfitRequest(draft, context) {
  const target = draft.profitTarget || 'none';
  if (target === 'none') return null;
  const basis = context?.basis;
  if (!basis || !/^[1-9][0-9]{0,15}$/.test(String(basis.id))) throw new Error('영업이익에 연결할 확정본을 선택해 주세요.');
  if (requiredInteger(draft.year, '연도') !== basis.year) throw new Error('인력 가정과 확정본의 연도를 맞춰 주세요. 다른 연도는 인건비만 비교할 수 있습니다.');
  if (target !== 'company' && !context.organizations?.some(item => item.id === target)) throw new Error('선택 확정본의 연결 조직을 다시 확인해 주세요.');
  return { masterId: String(basis.id), organizationId: target === 'company' ? null : target };
}
