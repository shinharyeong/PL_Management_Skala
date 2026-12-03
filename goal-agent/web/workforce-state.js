import { initialWorkforceDraft } from './workforce-view.js';
import { parseWorkforceMoney, formatWorkforceMoney } from './workforce-money.js';

/**
 * 현재 실행에서 확인한 화면 선택만 읽는다.
 * Args: selection(서버 화면 선택), runId(완료 실행), previousKey(이미 적용한 실행).
 * Returns: 허용한 선택 또는 null. Raises: 없음. Side Effects: 없음.
 */
export function currentWorkspaceSelection(selection, runId, previousKey) {
  return selection && selection.selectedRunId === runId && runId !== previousKey
    && ['company', 'control', 'organizations', 'explanations', 'workforce'].includes(selection.view)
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
    moneyUnit: draft.moneyUnit || 'won', profitTarget: draft.profitTarget || 'none', baselineMode: draft.baselineMode || 'manual' };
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
  targets.forEach((target, index) => { target.annualCostPerPersonWon = converted[index]; });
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
  if (event && ['type', 'count', 'month', 'annualCostPerPersonWon'].includes(field)) {
    if (field === 'type' && !['HIRE', 'EXIT'].includes(value)) return false;
    event[field] = value;
    if (event.type === 'EXIT') event.annualCostPerPersonWon = '';
  } else if (scenario && !dataset.workforceEvent && field === 'name') scenario.name = value;
  else if (!dataset.workforceScenario && ['year', 'baselineHeadcount', 'annualCostPerPersonWon'].includes(field)) draft[field] = value;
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
  return { year: requiredInteger(draft.year, '연도'), ...baseline, scenarios: draft.scenarios.map(scenario => ({
      id: scenario.id, name: scenario.name.trim(), events: scenario.events.map(event => {
        const value = { type: event.type, count: requiredInteger(event.count, '입퇴사 인원'), month: requiredInteger(event.month, '적용월') };
        if (event.type === 'HIRE' && String(event.annualCostPerPersonWon || '').trim()) value.annualCostPerPersonWon = parseWorkforceMoney(event.annualCostPerPersonWon, draft.moneyUnit || 'won');
        return value;
      }), ...(scenario.payAdjustment && (String(scenario.payAdjustment.ratePercent || '').trim()
        || String(scenario.payAdjustment.month || '').trim()) ? { payAdjustment: {
          ratePercent: workforcePayRate(scenario.payAdjustment.ratePercent),
          month: requiredInteger(scenario.payAdjustment.month, '인건비 조정 적용월') } } : {})
    })) };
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
 * 선택한 설정의 현재 값을 채팅에서 편집할 수 있도록 복사한다.
 * Args: draft(공유 초안), key(설정 키), baselineContext(목업 기준), scenarioId(시나리오), eventId(입퇴사).
 * Returns: 단위를 포함한 편집 스냅샷 또는 설정 외 키의 null.
 * Raises: 없음. Side Effects: 없음. 조회 실패는 스냅샷 오류에 담고 누락된 인원·월은 채우지 않는다.
 */
export function createWorkforceEditor(draft, key, baselineContext, scenarioId = '', eventId = '') {
  if (!['baseline', 'cost-setting', 'events', 'month', 'pay-rate'].includes(key)) return null;
  const scenario = scenarioId ? draft.scenarios.find(item => item.id === scenarioId) : draft.scenarios[0];
  const event = eventId ? scenario?.events.find(item => item.id === eventId) : scenario?.events[0];
  const values = { baselineHeadcount: draft.baselineHeadcount, annualCostPerPersonWon: draft.annualCostPerPersonWon,
    moneyUnit: draft.moneyUnit || 'won', type: event?.type || 'HIRE', count: event?.count ?? '',
    month: key === 'pay-rate' ? scenario?.payAdjustment?.month ?? '' : event?.month ?? '',
    ratePercent: scenario?.payAdjustment?.ratePercent ?? '' };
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
    events: ['type', 'count', 'month'], month: ['month'], 'pay-rate': ['ratePercent', 'month'] };
  if (!allowed[editor?.key]?.includes(field)) throw new Error('수정할 설정을 다시 선택해 주세요.');
  const raw = String(value ?? '').trim();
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
    event[field] = normalized;
    if (event.type === 'EXIT') event.annualCostPerPersonWon = '';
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
    selectedScenarioId: workspace.profitScenarioId || draft.scenarios[0]?.id || '',
    organizations: (profitContext?.organizations || []).map(item => ({ id: String(item.id), name: item.name })),
    draft: { year: draft.year, moneyUnit: draft.moneyUnit || 'won', baselineMode: draft.baselineMode || 'manual',
      profitTarget: draft.profitTarget || 'none', baselineHeadcount: draft.baselineHeadcount,
      annualCostPerPersonWon: draft.annualCostPerPersonWon,
      scenarios: draft.scenarios.map(item => ({ id: item.id, name: item.name,
        events: item.events.map(event => ({ ...event })),
        ...(item.payAdjustment ? { payAdjustment: { ...item.payAdjustment,
          ratePercent: String(item.payAdjustment.ratePercent || '').trim() ? workforcePayRate(item.payAdjustment.ratePercent) : '' } } : {}) })) } };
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
  if (Object.keys(settings).some(key => !['year', 'profitTarget', 'baselineMode', 'baselineHeadcount', 'annualCostPerPersonWon', 'annualTotalCostWon'].includes(key))) throw new Error('지원하지 않는 인력 설정입니다.');
  if (Object.hasOwn(settings, 'year')) {
    if (!Number.isInteger(settings.year) || settings.year < 2000 || settings.year > 2100) throw new Error('인력 기준 연도를 확인해 주세요.');
    next.year = settings.year;
  }
  if (Object.hasOwn(settings, 'profitTarget')) {
    if (!['company', 'none'].includes(settings.profitTarget) && !profitContext?.organizations?.some(item => item.id === settings.profitTarget)) throw new Error('현재 확정본의 조직을 선택해 주세요.');
    next.profitTarget = settings.profitTarget;
  }
  const override = ['baselineHeadcount', 'annualCostPerPersonWon', 'annualTotalCostWon'].some(key => Object.hasOwn(settings, key));
  if (settings.baselineMode && !['mock', 'manual'].includes(settings.baselineMode)) throw new Error('인력 기준 방식을 확인해 주세요.');
  if (override && settings.baselineMode === 'mock') throw new Error('목업 기준을 직접 덮어쓸 수 없습니다.');
  if ((override || settings.baselineMode === 'manual') && next.baselineMode === 'mock') {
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
    if (!change || Object.keys(change).some(key => !['id', 'name', 'events', 'payAdjustment'].includes(key))) throw new Error('시나리오 변경 항목을 확인해 주세요.');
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
    if (Object.hasOwn(change, 'events')) {
      if (!Array.isArray(change.events) || change.events.length > 24) throw new Error('입퇴사 조건은 시나리오당 24개까지 가능합니다.');
      scenario.events = change.events.map((event, index) => {
        if (!event || !['HIRE', 'EXIT'].includes(event.type)
          || event.count !== null && (!Number.isInteger(event.count) || event.count < 1 || event.count > 1000000)
          || event.month !== null && (!Number.isInteger(event.month) || event.month < 1 || event.month > 12)) throw new Error('입퇴사 인원과 적용 월을 확인해 주세요.');
        if (event.type === 'EXIT' && event.annualCostPerPersonWon != null) throw new Error('퇴직에는 기준 인건비를 사용합니다.');
        return { id: `${scenario.id}-event-${index + 1}`, type: event.type, count: event.count === null ? '' : String(event.count),
          month: event.month === null ? '' : String(event.month), annualCostPerPersonWon: event.annualCostPerPersonWon == null ? ''
            : formatWorkforceMoney(parseWorkforceMoney(event.annualCostPerPersonWon, 'won'), next.moneyUnit || 'won') };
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
