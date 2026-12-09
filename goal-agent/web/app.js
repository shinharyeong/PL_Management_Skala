import { request } from './api.js';
import { escapeHtml as esc, readable, validateAnalysis, evidenceCards, evidenceFacts, filterEvidence } from './presentation.js';
import { displayFactText } from './display-numbers.js';
import { startReview, sameRevision, templateSelectionUpdate } from './review-flow.js';
import { templatePreviewMarkup } from './template-preview.js';
import { exactWon, monthlyPnlReport, monthlyPnlMarkup, monthlyPnlAnswer } from './monthly-pnl.js';
import { pnlAnswerReport } from './pnl-answer-data.js';
import { explanationAnswerReport } from './explanation-answer-data.js';
import { pnlResultReceiptMarkup, pnlResultReportMarkup } from './pnl-result-view.js';
import { dashboardMarkup, dashboardQuestion } from './dashboard-view.js';
import { ONTOLOGY_FIELD } from './pnl-home-view.js';
import { followupMarkup, followupPlanText, updateFollowupAction } from './followup-view.js';
import { monthlyReportMarkup } from './monthly-report-view.js';
import { initialWorkforceDraft, workforceMarkup, workforceLinkMarkup, workforceBaselineMarkup } from './workforce-view.js';
import { currentWorkspaceSelection, presetWorkforceDraft, updateWorkforceField, editWorkforceRows, workforcePayload, workforceProfitRequest, selectedWorkforceBaseline, workforceChatContext, applyWorkforcePatch, createWorkforceEditor, applyWorkforceInlineField, createWorkforceComposer, applyWorkforceComposer, duplicateWorkforceScenario, updateWorkforceAllocations, hasCompleteWorkforceBaseline, workforceExampleDraft } from './workforce-state.js';
import { workforceMoneyHint, parseWorkforceBudget } from './workforce-money.js';
import { workforceProfitMarkup } from './workforce-profit-view.js';
import { workforceChatMarkup, agentAnswerMarkup } from './workforce-chat-view.js';
import { workforceAnswerMarkup } from './workforce-answer-view.js';
import { workforceScenarioStudioMarkup } from './workforce-scenario-view.js';
import { installPnlSceneMotion } from './pnl-scene-motion.js';
import { installWorkspaceMotion, revealCurrentWorkspaceMonth } from './workspace-motion.js';
import { workflowMarkup, initialWorkflowDraft, workflowPreviewPayload } from './workflow-view.js';
import { requestCenterMarkup, initialRequestDraft, requestPreviewPayload } from './request-center-view.js';
import { installPanelFocus } from './panel-focus.js';
import { readWorkspaceRecords, saveWorkspaceRecord, annotateWorkspaceRecord, removeWorkspaceRecord } from './workspace-archive.js';
import { workspaceArchiveList, workspaceArchiveDetail } from './workspace-archive-view.js';
import { workforceExecutiveReportMarkup } from './workforce-executive-report.js';
import { chatExamples, chatExamplesMarkup } from './chat-examples.js';

const state = { config: null, actor: null, bases: [], year: null, analysis: null, busy: false, run: null, epoch: 0, report: null, draft: '', draftRevision: null, draftEvidenceId: null, followup: null, history: [], templates: [], templateCursor: null, templatePreview: null, reportModePreference: 'decision', templateChoice: null, templateSuggestionKey: '', pendingTemplateSelection: null };
let toastTimer;
let pollTimer;
const monthlyState = { selected: '', evidenceId: '' };
const intentState = { pending: '', activeRequest: '', status: '', actions: [], examplesOpen: false };
const dashboard = { view: 'dashboard', context: null, request: null, key: '', snapshot: null, status: 'signed-out', message: '', organizationMetric: 'actual' };
const timeline = { request: null, key: '', basis: null, snapshot: null, status: 'signed-out', message: '', organizationId: '' };
let workspaceMonthRevealPending = false;
const requestCenter = { revision: 0, key: '', overview: null, selectedRequestId: '', draft: null, preview: null, result: null, status: 'idle', error: '', busy: false, request: null };
const workflow = { revision: 0, key: '', context: null, previousContext: null, draft: null, preview: null, result: null, status: 'idle', error: '', busy: false, request: null };
const workspace = { view: 'company', surface: 'dashboard', homeExpanded: false, profitExpanded: false, homeRelation: 'company', homeOrganizationId: '', selectionKey: '', patchAppliedRunId: '', draft: initialWorkforceDraft(), result: null, previousResult: null, error: '', revision: 0, profitScenarioId: '', referenceScenarioId: '', profitContextInitialized: false, baselineContext: { status: 'idle', catalog: null, error: '' }, focus: 'overview', chatFocus: 'overview', notice: '', editor: null, eventId: '', selectedMonth: 0, composerMode: 'choose', composerEditor: null, composerOpen: false };
let workforceBaselineRequest = null;
let workforceBaselineKey = '';
let caseRequest = null;
let sourceEvidenceIds = null;
let panelFocus = null;
const archive = { error: '', selectedId: '' };
let workforceAnswer = null;
const workforceEditingLocks = new WeakMap();
const allocationEdits = new Map();
let workforceEntryMode = 'start';
let workforceBeforeExample = null;
const pnlResults = new Map();
let pnlResultSequence = 0;
let openPnlResultId = '';
let pnlResultReturnFocus = null;

/**
 * 현재 업무 서버와 로그인 ID로 브라우저 보관 범위를 지정한다.
 * Args: 없음. Returns: 계정별 범위 문자열. Raises: Error 로그인 없음.
 * Side Effects: 없음. 인증 토큰·비밀번호를 보관 키에 쓰지 않는다.
 */
function archiveOwner() {
  if (!state.actor?.id) throw new Error('계정을 연결한 뒤 기록을 열어 주세요.');
  return `${state.config?.businessUrl || 'business'}|${state.actor.id}`;
}

/**
 * 완료한 결과를 계정별로 보관하고 저장 실패는 현재 결과를 보존한 채 알린다.
 * Args: input(검증을 마친 결과와 기준·유형·선택적 ID).
 * Returns: 저장 기록 또는 null. Raises: 없음.
 * Side Effects: 브라우저의 해당 계정 보관 키만 기록한다. ERP·업무 요청은 변경하지 않는다.
 */
function rememberWorkspace(input) {
  if (!state.actor) return null;
  try {
    const record = saveWorkspaceRecord(archiveOwner(), { createdAt: new Date().toISOString(),
      id: `${input.type}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, ...input }, globalThis.localStorage);
    archive.error = ''; text('historyBtn', '기록'); return record;
  } catch (error) {
    archive.error = error.message; text('historyBtn', '기록 · 저장 확인'); return null;
  }
}

/**
 * 고정된 화면 ID의 요소를 찾는다.
 * Args: id(화면 요소 ID). Returns: HTMLElement.
 * Raises: 없음. Side Effects: DOM 읽기.
 */
function $(id) { return document.getElementById(id); }

/**
 * 화면 문자열을 HTML 실행 없이 갱신한다.
 * Args: id(대상 ID), value(표시 값). Returns: 없음.
 * Raises: 없음. Side Effects: 대상 textContent 갱신.
 */
function text(id, value) { const node = $(id); if (node) node.textContent = value ?? ''; }

/**
 * 선택된 기준과 조회 상태를 관리자 대시보드에 표시한다.
 * Args: force(입력 중인 인력 폼도 갱신할지). Returns: 없음. Raises: 없음.
 * Side Effects: 대시보드 DOM만 갱신한다.
 */
function renderDashboard(force = false) {
  panelFocus?.close(false);
  syncWorkforceAnswer();
  renderChatExamples();
  const focusBasis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  text('panelFocusBasis', focusBasis ? `현재 선택 · ${focusBasis.year}년 ${focusBasis.month}월 · ${focusBasis.label}` : '');
  document.body.classList.toggle('workforce-mode', workspace.view === 'workforce');
  document.body.classList.toggle('pnl-home-mode', workspace.view === 'company');
  document.body.classList.toggle('pnl-graph-overview', workspace.view === 'company' && !workspace.homeExpanded);
  renderWorkforceChat();
  if (workspace.view === 'workforce') {
    if (!force && $('workforceForm')) {
      if ($('workforceProfitLink')) $('workforceProfitLink').innerHTML = workforceLinkMarkup({ draft: workspace.draft,
        profitContext: workforceProfitContext(), busy: state.busy || Boolean(state.run) });
      if (workspace.draft.baselineMode === 'mock' && $('workforceBaseline')) $('workforceBaseline').innerHTML = workforceBaselineMarkup({ draft: workspace.draft,
        baselineContext: workspace.baselineContext, busy: state.busy || Boolean(state.run) });
      return;
    }
    const area = $('dashboardView');
    const openDetails = new Set([...area.querySelectorAll('[data-workforce-report-detail]')]
      .filter(detail => detail.open).map(detail => detail.dataset.workforceReportDetail));
    const selected = workspace.draft.scenarios.find(item => item.id === workspace.profitScenarioId) || workspace.draft.scenarios[0];
    $('dashboardView').innerHTML = `<button type="button" class="text-btn workspace-back" data-workspace-view="company">전사 영업이익</button>${workforceMarkup({ draft: workspace.draft, result: workspace.result || workspace.previousResult, previewPending: Boolean(workspace.previousResult), busy: state.busy || Boolean(state.run), error: workspace.error, profitScenarioId: workspace.profitScenarioId, referenceScenarioId: workspace.referenceScenarioId, profitContext: workforceProfitContext(), baselineContext: workspace.baselineContext, focus: workspace.focus, selectedMonth: workspace.selectedMonth, composerMode: workspace.composerMode, composerEditor: workspace.composerEditor, composerOpen: workspace.composerOpen, allocationEdit: allocationEdits.get(selected?.id), entryMode: workforceEntryMode, exampleActive: Boolean(workforceBeforeExample) })}`;
    for (const detail of area.querySelectorAll('[data-workforce-report-detail]')) {
      if (openDetails.has(detail.dataset.workforceReportDetail)) detail.open = true;
    }
    syncWorkforceEditingLocks();
    return;
  }
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  const comparison = workspace.result?.profitComparison;
  const matching = comparison && basis && ['company', 'organizations'].includes(workspace.view)
    && (workspace.view !== 'company' || (workspace.profitExpanded && workspace.homeExpanded && workspace.homeRelation === 'company'))
    && comparison.basis.id === basis.id && comparison.basis.year === basis.year && comparison.basis.month === basis.month
    && (workspace.view === 'company' ? comparison.scope.type === 'COMPANY'
      : comparison.scope.type === 'ORGANIZATION' && timeline.organizationId === comparison.scope.organizationId);
  const overlay = matching ? workforceProfitMarkup({ result: workspace.result, selectedScenarioId: workspace.profitScenarioId,
    embedded: true, busy: state.busy || Boolean(state.run) }) : '';
  $('dashboardView').innerHTML = overlay + (matching && workspace.view === 'company' ? '' : dashboardMarkup({
    role: state.actor?.role, displayMode: workspace.view, expanded: workspace.homeExpanded, relation: workspace.homeRelation, relationOrganizationId: workspace.homeOrganizationId,
    landing: document.body.dataset.workspaceDesign === 'new',
    basis, snapshot: dashboard.snapshot, status: dashboard.status, message: dashboard.message,
    busy: state.busy || Boolean(state.run), organizationMetric: dashboard.organizationMetric,
    timeline: timeline.snapshot, timelineBasis: timeline.basis || basis, timelineStatus: timeline.status,
    timelineMessage: timeline.message, timelineOrganizationId: timeline.organizationId
  }));
  renderWorkflow();
  scheduleWorkspaceMonthReveal();
}

/**
 * 월별 표와 차트가 표시된 뒤 선택한 월을 화면 안으로 가져온다.
 * Args: 없음. Returns: 없음.
 * Raises: 없음. 프레임 API가 없으면 표시를 그대로 유지한다.
 * Side Effects: 준비된 가로 스크롤 영역만 다음 프레임에 이동한다.
 */
function scheduleWorkspaceMonthReveal() {
  if (workspaceMonthRevealPending || !window.requestAnimationFrame) return;
  workspaceMonthRevealPending = true;
  window.requestAnimationFrame(() => {
    workspaceMonthRevealPending = false;
    revealCurrentWorkspaceMonth($('dashboardView'));
  });
}

/**
 * 현재 인력 미리보기의 설정·결과 키워드를 대화 옆에 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 인력 대화 안내 영역만 갱신하며 채팅 기록과 입력은 보존한다.
 */
function renderWorkforceChat() {
  const node = $('workforceChat');
  if (!node) return;
  node.hidden = workspace.view !== 'workforce';
  if (node.hidden) return;
  if (!workspace.editor?.dirty || workspace.editor.revision !== workspace.revision || workspace.editor.key !== workspace.chatFocus) {
    workspace.editor = createWorkforceEditor(workspace.draft, workspace.chatFocus, workspace.baselineContext,
      workspace.profitScenarioId, workspace.eventId);
    if (workspace.editor) workspace.editor.revision = workspace.revision;
  }
  node.innerHTML = workforceChatMarkup({ draft: workspace.draft, result: workspace.result,
    baselineContext: workspace.baselineContext, focus: workspace.chatFocus, busy: state.busy || Boolean(state.run),
    error: workspace.error, notice: workspace.notice, editor: workspace.editor,
    selectedScenarioId: workspace.profitScenarioId || workspace.draft.scenarios[0]?.id || '', selectedEventId: workspace.eventId,
    entryMode: workforceEntryMode, exampleActive: Boolean(workforceBeforeExample),
    examplesOpen: workforceEntryMode === 'examples' && ($('workforceQuestionSequence')?.open ?? true) });
  syncWorkforceEditingLocks();
  syncWorkforceAnswer();
}

/**
 * 보고서를 유지한 채 선택 중인 시나리오 구상 영역만 갱신한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 스튜디오 콘텐츠와 펼침 상태를 갱신한다. 계산·공유 초안 변경은 하지 않는다.
 */
function renderWorkforceComposer() {
  const node = $('workforceScenarioStudioContent');
  if (!node || workspace.view !== 'workforce') return;
  node.innerHTML = workforceScenarioStudioMarkup({ draft: workspace.draft, selectedScenarioId: workspace.profitScenarioId,
    selectedEventId: workspace.composerEditor?.eventId || '', mode: workspace.composerMode,
    editor: workspace.composerEditor, busy: state.busy || Boolean(state.run) });
  if (workspace.composerOpen && $('workforceScenarioStudio')) {
    const inputs = $('workforceInputs');
    if (inputs) { inputs.hidden = false; inputs.open = true; }
    $('workforceScenarioStudio').open = true;
  }
  syncWorkforceEditingLocks();
}

/**
 * 미적용 조건을 다른 입력 경로가 덮어쓰지 않도록 현재 편집기 밖의 제어만 잠근다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: disabled 상태만 갱신하며 취소·적용 뒤 기존 비활성 조건을 복원한다. 입력 포커스·값·DOM은 보존한다.
 */
function syncWorkforceEditingLocks() {
  const composer = Boolean(workspace.composerEditor?.dirty), inline = Boolean(workspace.editor?.dirty);
  const shared = '#yearSelect,#basisSelect,#refreshBasis,[data-workforce-field],[data-workforce-action],[data-workforce-entry],[data-workforce-example-step],[data-workforce-chat],[data-workforce-edit-setting],[data-workforce-clear-constraint],[data-workforce-clear-profit],[data-workforce-select-scenario],[data-workforce-duplicate-scenario],[data-workforce-reference-scenario],[data-workforce-inline-scenario],[data-workforce-inline-event],[data-workforce-preview-scenario],[data-workforce-profit-scenario],[data-workforce-allocation-control],#workforceForm button[type="submit"]';
  const inlineControls = '[data-workforce-inline-field],[data-workforce-inline-step],[data-workforce-inline-value]';
  const composerControls = '[data-workforce-compose-mode],[data-workforce-compose-scenario],[data-workforce-compose-event],[data-workforce-compose-field],[data-workforce-compose-value],[data-workforce-compose-apply]';
  const groups = [[shared, composer || inline], [inlineControls, composer], [composerControls, inline]];
  for (const [selector, locked] of groups) for (const node of document.querySelectorAll(selector)) {
    if (locked) {
      if (!workforceEditingLocks.has(node)) workforceEditingLocks.set(node, node.disabled);
      node.disabled = true;
    } else if (workforceEditingLocks.has(node)) {
      node.disabled = state.busy || Boolean(state.run) || workforceEditingLocks.get(node);
      workforceEditingLocks.delete(node);
    }
  }
}

/**
 * 별도 편집 경로에 미적용 입력이 있으면 변경을 막고 적용·취소 방법을 알린다.
 * Args: allowed(현재 계속 편집할 composer 또는 inline, 공통 설정은 빈 문자열).
 * Returns: 다른 경로가 잠겨 있는지 여부. Raises: 없음.
 * Side Effects: 잠긴 경우 안내만 표시하며 초안과 편집 값을 보존한다.
 */
function hasPendingWorkforceEdit(allowed = '') {
  const pending = allowed !== 'composer' && workspace.composerEditor?.dirty || allowed !== 'inline' && workspace.editor?.dirty;
  if (pending) toast('작성 중인 조건을 적용하거나 편집 취소 후 변경해 주세요.');
  return Boolean(pending);
}

/**
 * 현재 범위나 초안을 교체하기 전에 적용하지 않은 업무 배치를 확인한다.
 * Args: 없음. Returns: 전환을 막아야 하는지. Raises: 없음.
 * Side Effects: 적용 또는 취소 안내만 표시하고 작성값은 유지한다.
 */
function hasPendingAllocationEdit() {
  if (!allocationEdits.size) return false;
  toast('작성 중인 업무 배치를 적용하거나 입력 취소한 뒤 진행해 주세요.');
  return true;
}

/**
 * 조건 입력 중 포커스를 보존하면서 계산 버튼·누락 안내·금액 단위 확인을 갱신한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 구상 편집기의 버튼과 도움말 DOM만 갱신한다. 초안·계산값은 변경하지 않는다.
 */
function refreshWorkforceComposerControls() {
  const editor = workspace.composerEditor, values = editor?.values || {}, mode = workspace.composerMode;
  const monthMissing = !/^(?:[1-9]|1[0-2])$/.test(String(values.month ?? ''));
  const missing = ['hire', 'exit'].includes(mode) ? !String(values.count ?? '').trim() || monthMissing
    : mode === 'pay' ? !String(values.ratePercent ?? '').trim() || monthMissing : false;
  const button = document.querySelector('[data-workforce-compose-apply]');
  if (button) button.disabled = state.busy || Boolean(state.run) || !editor || editor.revision !== workspace.revision || missing;
  const hint = document.querySelector('[data-workforce-compose-hint]');
  if (hint) hint.textContent = missing ? mode === 'pay' ? '조정률과 적용월을 선택하세요.' : '인원과 적용월을 선택하세요.'
    : '선택한 조건으로 인건비와 영업이익 영향을 다시 계산합니다.';
  for (const node of document.querySelectorAll('[data-workforce-compose-money-hint]')) {
    const field = node.dataset.workforceComposeMoneyHint, raw = String(values[field] ?? '').trim();
    const unit = values.moneyUnit || workspace.draft.moneyUnit || 'won';
    let zeroOneTimeCost = false;
    try { zeroOneTimeCost = field === 'oneTimeCostPerPersonWon' && raw && parseWorkforceBudget(raw, unit) === '0'; } catch {}
    node.textContent = zeroOneTimeCost ? '0원 · 별도 일회성 비용 없음' : raw ? workforceMoneyHint(raw, unit) || '금액과 단위를 확인하세요.'
      : field === 'annualCostPerPersonWon' ? '현재 기준의 1인당 연간 인건비를 사용합니다.' : '미입력 시 별도 일회성 비용은 없습니다.';
  }
}

/**
 * 선택한 방향·운영안의 현재 조건을 독립 편집기로 펼친다.
 * Args: mode(허용 운영 방향), scenarioId(선택안), eventId(선택 입퇴사 또는 생략).
 * Returns: 없음. Raises: 없음. 잘못된 대상은 현재 입력에 오류로 표시한다.
 * Side Effects: 편집 스냅샷·선택·DOM만 갱신하고 초안과 기존 보고서는 유지한다.
 */
function selectWorkforceComposer(mode, scenarioId = workspace.profitScenarioId, eventId = '') {
  if (state.busy || state.run || workspace.view !== 'workforce') return;
  if (hasPendingWorkforceEdit('composer')) return;
  if (workspace.composerEditor?.dirty) { toast('작성 중인 조건을 반영하거나 편집 취소 후 전환해 주세요.'); return; }
  try {
    const editor = createWorkforceComposer(workspace.draft, mode, scenarioId, eventId);
    workspace.composerMode = mode; workspace.composerEditor = { ...editor, revision: workspace.revision };
    workspace.composerOpen = true; workspace.profitScenarioId = editor.scenarioId;
    renderWorkforceComposer();
  } catch (error) {
    if (workspace.composerEditor) workspace.composerEditor.error = error.message;
    renderWorkforceComposer();
  }
}

/**
 * 현재 운영안을 복제하고 조건이 완성된 경우 서버 비교를 다시 계산한다.
 * Args: sourceId(복제할 운영안 ID). Returns: Promise<void>. Raises: 없음.
 * Side Effects: 독립 ID의 초안 추가·순수 계산·화면 갱신. 기존 조건과 미적용 편집은 보존한다.
 */
async function duplicateWorkforceComparison(sourceId) {
  if (state.busy || state.run || workspace.view !== 'workforce') return;
  if (hasPendingWorkforceEdit('composer')) return;
  if (workspace.composerEditor?.dirty) { toast('작성 중인 조건을 반영하거나 편집 취소 후 복제해 주세요.'); return; }
  try {
    const copied = duplicateWorkforceScenario(workspace.draft, sourceId), previous = workspace.result;
    workspace.draft = copied.draft; invalidateWorkforceResult(); workspace.profitScenarioId = copied.scenarioId;
    workspace.referenceScenarioId = sourceId; workspace.composerMode = 'choose'; workspace.composerEditor = null;
    workspace.composerOpen = true; workspace.focus = 'overview';
    workforcePayload(workspace.draft, workspace.baselineContext);
    workforceProfitRequest(workspace.draft, workforceProfitContext());
    workspace.previousResult = previous;
    await perform(calculateWorkforce);
  } catch (error) { workspace.error = error.message; renderDashboard(true); }
}

/**
 * 현재 운영안의 배치 양식 입력을 월별 결과 보기와 독립적으로 기억한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 탭의 미적용 입력과 안내만 갱신한다. 계산·저장 없음.
 */
function rememberWorkforceAllocationEdit() {
  const form = $('workforceAllocationForm');
  if (state.busy || state.run || workspace.view !== 'workforce' || !form) return;
  allocationEdits.set(form.dataset.scenarioId, { month: $('workforceAllocationMonth').value,
    name: $('workforceAllocationName').value, count: $('workforceAllocationCount').value });
  $('workforceAllocationPending').hidden = false;
}

/**
 * 양식의 한 달 배치 변경을 선택안에 반영하고 같은 기준으로 계산한다.
 * Args: form(현재 업무 배치 양식). Returns: Promise<void>.
 * Raises: 없음. Side Effects: 초안·화면·계산만 갱신한다. 다른 업무와 인건비 조건은 유지한다.
 */
async function submitWorkforceAllocation(form) {
  if (state.busy || state.run || workspace.view !== 'workforce' || form !== $('workforceAllocationForm')
    || hasPendingWorkforceEdit()) return;
  const draft = structuredClone(workspace.draft);
  const scenario = draft.scenarios.find(item => item.id === form.dataset.scenarioId);
  const month = Number($('workforceAllocationMonth').value);
  try {
    updateWorkforceAllocations(scenario, [{ month, name: $('workforceAllocationName').value,
      count: $('workforceAllocationCount').value }]);
  } catch (error) {
    toast(error.message);
    return;
  }
  const previous = workspace.result;
  allocationEdits.delete(scenario.id);
  workspace.draft = draft;
  invalidateWorkforceResult();
  workspace.previousResult = previous;
  workspace.focus = 'allocation';
  workspace.selectedMonth = month;
  workspace.profitScenarioId = scenario.id;
  await perform(calculateWorkforce);
}

/**
 * 선택 카드에서 완성한 조건을 한 번에 반영하고 기존 API로 보고서를 갱신한다.
 * Args: 없음. Returns: 비동기 완료. Raises: 없음. 오류는 편집기 또는 기존 결과 안내에 표시한다.
 * Side Effects: 검증 후 초안·revision·결과 갱신. 오래된 편집기·잘못된 입력은 이전 초안과 보고서를 보존한다.
 */
async function commitWorkforceComposer() {
  if (state.busy || state.run || workspace.view !== 'workforce' || !workspace.composerEditor) return;
  const editor = workspace.composerEditor;
  try {
    if (editor.revision !== workspace.revision) throw new Error('조건이 바뀌었습니다. 운영 방향을 다시 선택해 주세요.');
    const next = applyWorkforceComposer(workspace.draft, editor);
    if (JSON.stringify(next) === JSON.stringify(workspace.draft) && workspace.result) {
      workspace.composerOpen = false; workspace.composerMode = 'choose'; workspace.composerEditor = null; renderDashboard(true); return;
    }
    const previous = workspace.result;
    workspace.draft = next; invalidateWorkforceResult();
    workspace.profitScenarioId = editor.scenarioId; workspace.eventId = editor.eventId;
    workspace.profitContextInitialized = true; workspace.focus = 'overview';
    try { workforcePayload(next, workspace.baselineContext); workforceProfitRequest(next, workforceProfitContext()); }
    catch (missing) {
      workspace.error = missing.message; workspace.composerOpen = true; renderDashboard(true); return;
    }
    workspace.previousResult = previous;
    await perform(calculateWorkforce, { resultFocus: 'overview' });
  } catch (error) {
    editor.error = error.message; workspace.composerEditor = editor; workspace.composerOpen = true; renderWorkforceComposer();
  }
}

/**
 * 채팅 설정의 확정 입력을 공유 초안에 반영하고 완성된 조건이면 같은 미리보기를 재계산한다.
 * Args: field(허용된 편집 필드), value(입력값). Returns: 없음.
 * Raises: 없음. Side Effects: 초안·편집 번호·표시 갱신과 순수 계산 API 호출. 필드 오류는 기존 결과를 보존하고 전체 조건 결측은 결과를 숨긴다.
 */
async function commitWorkforceInlineField(field, value) {
  const editor = workspace.editor;
  if (!editor || state.busy || state.run || workspace.view !== 'workforce') return;
  if (hasPendingWorkforceEdit('inline')) return;
  try {
    const next = applyWorkforceInlineField(workspace.draft, editor, field, value, workspace.baselineContext);
    const changed = JSON.stringify(next) !== JSON.stringify(workspace.draft);
    if (!changed) { workspace.editor = null; renderWorkforceChat(); return; }
    const previous = workspace.result;
    workspace.draft = next; invalidateWorkforceResult();
    workspace.profitScenarioId = editor.scenarioId;
    workspace.eventId = editor.eventId || next.scenarios.find(item => item.id === editor.scenarioId)?.events[0]?.id || '';
    workspace.profitContextInitialized = true;
    try {
      workforcePayload(next, workspace.baselineContext);
      workforceProfitRequest(next, workforceProfitContext());
    } catch (missing) {
      workspace.error = missing.message; renderDashboard(true); return;
    }
    workspace.previousResult = previous;
    await perform(calculateWorkforce);
  } catch (error) {
    editor.values[field] = String(value ?? ''); editor.error = error.message; editor.dirty = true;
    workspace.editor = editor; renderWorkforceChat();
  }
}

/**
 * 미리보기 안의 선택 결과 또는 설정 영역으로 이동한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 해당 설정을 펼치고 화면 스크롤만 변경한다.
 */
function focusWorkforcePreview() {
  const focus = workspace.focus;
  const summary = focus === 'overview' || focus === 'decision';
  const ids = { settings: 'workforceBasis', allocation: 'workforceAllocationSettings', cost: 'workforceCost', headcount: 'workforceHeadcount', profit: 'workforceProfit', drivers: 'workforceDrivers' };
  if (focus === 'settings' && $('workforceInputs')) $('workforceInputs').open = true;
  const target = summary ? $(workspace.result ? 'workforceDecisionSummary' : 'workforceEntry') || $('workforceResults') : $(ids[focus]);
  target?.scrollIntoView?.({ behavior: 'auto', block: summary ? 'start' : 'nearest' });
}

/**
 * 현재 계산 조건을 유지한 채 예시 질문이나 직접 입력으로 이동한다.
 * Args: mode(예시 또는 직접 입력). Returns: 없음. Raises: 없음.
 * Side Effects: 입력·대화 보기와 초점만 갱신한다. 질문이나 계산을 자동 실행하지 않는다.
 */
function openWorkforceEntry(mode) {
  if (workspace.view !== 'workforce' || state.busy || state.run || !['examples', 'manual'].includes(mode) || hasPendingWorkforceEdit()) return;
  if (mode === 'manual' && workforceBeforeExample && hasPendingAllocationEdit()) return;
  workforceEntryMode = mode;
  if (mode === 'examples') {
    if (!workspace.result) {
      workspace.focus = workspace.chatFocus = 'overview';
      workspace.composerOpen = false;
    }
    renderDashboard(true);
    setWorkspaceSurface('chat');
    const sequence = $('workforceQuestionSequence');
    if (sequence) {
      sequence.open = true;
      sequence.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
      sequence.querySelector?.('summary')?.focus({ preventScroll: true });
    }
    return;
  }
  const previous = workforceBeforeExample;
  if (previous) {
    invalidateWorkforceResult();
    Object.assign(workspace, previous);
    workforceBeforeExample = null;
  }
  workspace.focus = previous?.result ? previous.focus : 'settings';
  workspace.chatFocus = previous?.result ? previous.chatFocus : 'overview';
  renderDashboard(true);
  setWorkspaceSurface('dashboard');
  focusWorkforcePreview();
  if (workspace.focus === 'settings') $('workforceBasis')?.focus?.({ preventScroll: true });
}

/**
 * 선택한 예시의 고정 가정을 실제 계산 API에 보내고 이전 작업을 탭에 보관한다.
 * Args: step(예시 단계). Returns: Promise<void>. Raises: 잘못된 예시 또는 계산 인증 오류.
 * Side Effects: 예시 초안·화면과 계산을 갱신한다. 기존 작업과 승인 자료를 덮어쓰거나 모델을 호출하지 않는다.
 */
async function runWorkforceExample(step) {
  if (workspace.view !== 'workforce' || state.run || hasPendingWorkforceEdit() || hasPendingAllocationEdit()) return;
  if (!state.actor) { await openAuth(); return; }
  const next = workforceExampleDraft(workspace.draft, step);
  workforceBeforeExample ??= {
    draft: workspace.draft, result: workspace.result, error: workspace.error, notice: workspace.notice,
    profitScenarioId: workspace.profitScenarioId, referenceScenarioId: workspace.referenceScenarioId,
    selectedMonth: workspace.selectedMonth, eventId: workspace.eventId, focus: workspace.focus, chatFocus: workspace.chatFocus
  };
  workforceEntryMode = 'examples';
  invalidateWorkforceResult();
  workspace.draft = next;
  workspace.referenceScenarioId = '';
  workspace.selectedMonth = Number(step) === 2 ? 1 : 0;
  workspace.focus = workspace.chatFocus = 'overview';
  setWorkspaceSurface('dashboard');
  await calculateWorkforce({ resultFocus: Number(step) === 2 ? 'allocation' : 'overview' });
}

/**
 * 현재 확정본에 대응하는 조직만 인력 가정의 연결 대상으로 제공한다.
 * Args: 없음. Returns: 확정본·조직·조회 상태.
 * Raises: 없음. Side Effects: 없음. 다른 월이나 조직의 자료를 대신 쓰지 않는다.
 */
function workforceProfitContext() {
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value) || null;
  const snapshot = dashboard.snapshot;
  const matching = basis && snapshot?.basis?.id === basis.id && snapshot.basis.year === basis.year && snapshot.basis.month === basis.month;
  return { basis, organizations: matching ? (snapshot.monthly?.organizations || []).map(item => item.organization) : [],
    status: matching ? dashboard.status : 'loading' };
}

/**
 * 선택 연도의 고정 목업 인력 기준을 조회하고 늦게 도착한 이전 요청은 버린다.
 * Args: refresh(같은 연도도 다시 읽을지), requestedYear(현재 또는 적용 예정 연도).
 * Returns: 없음. Raises: 없음. 오류는 기준 영역에 표시한다.
 * Side Effects: 읽기 전용 기준 API 호출·메모리·표시 갱신. 시나리오 입력·ERP 데이터는 변경하지 않는다.
 */
async function loadWorkforceBaselines(refresh = false, requestedYear = workspace.draft.year) {
  const year = String(requestedYear), epoch = state.epoch;
  const key = state.actor && workspace.draft.baselineMode === 'mock' ? `${state.actor.id}:${year}` : '';
  if (!refresh && key && key === workforceBaselineKey
    && (workforceBaselineRequest || workspace.baselineContext.status === 'ready')) return;
  workforceBaselineRequest?.abort(); workforceBaselineRequest = null; workforceBaselineKey = key;
  workspace.baselineContext = { status: key ? 'loading' : 'idle', catalog: null, error: '' };
  renderDashboard();
  if (!key) return;
  const controller = new AbortController(); workforceBaselineRequest = controller;
  try {
    const catalog = await request(`/api/workforce/baselines?year=${encodeURIComponent(year)}`, { signal: controller.signal });
    if (workforceBaselineRequest !== controller || state.epoch !== epoch) return;
    if (catalog?.kind !== 'WORKFORCE_BASELINES' || catalog.source !== 'MOCK'
      || catalog.year !== Number(year) || !Array.isArray(catalog.items)
      || typeof catalog.datasetId !== 'string' || !catalog.datasetId) throw new Error('선택 연도의 목업 인력 기준을 확인하지 못했습니다.');
    workspace.baselineContext = { status: 'ready', catalog, error: '' };
  } catch (error) {
    if (workforceBaselineRequest !== controller || state.epoch !== epoch) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    workspace.baselineContext = { status: 'error', catalog: null, error: error.message };
  } finally {
    if (workforceBaselineRequest === controller) {
      workforceBaselineRequest = null;
      if (workspace.view === 'workforce') { renderDashboard(); setBusy(state.busy); }
    }
  }
}

/**
 * 같은 실행의 도구 선택으로 왼쪽 업무 화면을 전환한다.
 * Args: selection(화면 선택), runId(완료 실행 ID).
 * Returns: 자동 계산이 필요한지 나타내는 Promise 또는 적용할 선택이 없는 undefined.
 * Raises: 없음. Side Effects: 필요 시 목업 기준 읽기와 입력·화면·선택 문맥 갱신. 잘못된 변경은 기존 입력을 보존한다.
 */
async function applyWorkspaceSelection(selection, runId) {
  const valid = currentWorkspaceSelection(selection, runId, workspace.selectionKey);
  if (!valid) return;
  workspace.selectionKey = runId;
  if (valid.view === 'workforce' && valid.workforcePatch) {
    const patch = valid.workforcePatch, revision = workspace.revision, epoch = state.epoch;
    if (valid.expectedWorkforceRevision !== revision) {
      workspace.error = '요청 후 인력 조건이 바뀌었습니다. 현재 조건에서 다시 요청해 주세요.';
      renderWorkforceChat(); return false;
    }
    try {
      const home = dashboard.context?.home ? currentPnlHomeSnapshot() : null;
      const inheritHome = home && !Object.hasOwn(patch.settings, 'profitTarget') && !Object.hasOwn(patch.settings, 'year');
      const effectivePatch = inheritHome ? { ...patch, settings: { year: home.basis.year,
        profitTarget: workspace.homeOrganizationId || 'company', ...patch.settings } } : patch;
      const nextYear = effectivePatch.settings.year ?? Number(workspace.draft.year);
      if (workspace.draft.baselineMode === 'mock' && !hasCompleteWorkforceBaseline(effectivePatch.settings) && (workspace.baselineContext.status !== 'ready'
        || workspace.baselineContext.catalog?.year !== nextYear)) await loadWorkforceBaselines(true, nextYear);
      if (revision !== workspace.revision || epoch !== state.epoch) return false;
      const next = applyWorkforcePatch(workspace.draft, effectivePatch, workspace.baselineContext, workforceProfitContext());
      const changed = JSON.stringify(next) !== JSON.stringify(workspace.draft);
      const preferredScenario = patch.scenarioUpdates.find(item => item.id)?.id || workspace.profitScenarioId;
      const previous = workspace.result;
      if (changed) {
        if (patch.replaceScenarios) allocationEdits.clear();
        workspace.draft = next; invalidateWorkforceResult();
        if (patch.autoCalculate === true) workspace.previousResult = previous;
      }
      if (next.scenarios.some(item => item.id === preferredScenario)) workspace.profitScenarioId = preferredScenario;
      workspace.focus = ['overview', 'settings', 'cost', 'headcount', 'profit', 'drivers', 'decision', 'allocation'].includes(patch.focus) ? patch.focus : 'overview';
      if (workforceEntryMode === 'start' && (changed || workspace.focus !== 'overview')) workforceEntryMode = 'manual';
      if (Number.isInteger(patch.selectedMonth) && patch.selectedMonth >= 0 && patch.selectedMonth <= 12) workspace.selectedMonth = patch.selectedMonth;
      workspace.chatFocus = workspace.focus;
      workspace.notice = changed ? '요청한 조건을 미리보기에 반영했습니다.' : '';
      workspace.profitContextInitialized = true;
      openWorkspace('workforce', { preserveWorkforceScope: true });
      if (workspace.draft.baselineMode === 'mock' && workspace.baselineContext.catalog?.year !== Number(workspace.draft.year)) await loadWorkforceBaselines(true);
      if (revision + Number(changed) !== workspace.revision || epoch !== state.epoch) return false;
      workspace.patchAppliedRunId = runId;
      focusWorkforcePreview();
      return patch.autoCalculate === true;
    } catch (error) {
      if (revision === workspace.revision && epoch === state.epoch) { workspace.error = error.message; renderWorkforceChat(); }
      return false;
    }
  }
  if (valid.view === 'workforce' && valid.scenarios?.length) {
    workforceEntryMode = 'manual';
    allocationEdits.clear();
    workspace.draft = presetWorkforceDraft(workspace.draft, valid.scenarios);
    invalidateWorkforceResult();
  }
  openWorkspace(valid.view);
  return false;
}

/**
 * 확인된 업무 화면을 열고 이전 소명 선택 문맥을 해제한다.
 * Args: view(허용한 업무 화면), preserveWorkforceScope(명시한 인력 범위를 유지할지), showProfitProjection(인력 가정 결과를 전사 화면에 열지).
 * Returns: 없음. Raises: 없음. Side Effects: 화면 전환과 해당 DOM 갱신.
 */
function openWorkspace(view, { preserveWorkforceScope = false, showProfitProjection = false } = {}) {
  if (view === 'workflow') {
    const snapshot = currentPnlHomeSnapshot(), selected = workspace.homeOrganizationId || dashboard.context?.organizationId || timeline.organizationId;
    const row = snapshot?.monthly.organizations.find(item => item.organization.id === selected);
    workspace.view = 'company'; workspace.homeExpanded = true; workspace.homeRelation = 'workflow'; workspace.homeOrganizationId = row?.organization.id || '';
    caseRequest?.abort(); caseRequest = null;
    dashboard.context = snapshot ? { ...pnlHomeQuestion('workflow', snapshot, row), home: true, relation: 'workflow',
      organizationId: row?.organization.id, homeBasisId: String(snapshot.basis.id) } : null;
    setWorkspaceSurface('dashboard'); renderDashboard(true); showWorkspace(); void loadRequestCenter(); void loadWorkflow(); return;
  }
  if (!['company', 'control', 'organizations', 'explanations', 'workforce'].includes(view)) return;
  workspace.profitExpanded = showProfitProjection;
  if (view === 'control' && dashboard.context) {
    const selected = dashboard.context.organizationId || workspace.homeOrganizationId;
    timeline.organizationId = currentPnlHomeSnapshot()?.monthly.organizations.some(row => row.organization.id === selected) ? selected : '';
  }
  if (view === 'workforce' && !preserveWorkforceScope && dashboard.context?.home && currentPnlHomeSnapshot()) {
    const snapshot = currentPnlHomeSnapshot(), target = workspace.homeOrganizationId || 'company';
    if (target === 'company' || snapshot.monthly.organizations.some(row => row.organization?.id === target)) {
      const changed = String(workspace.draft.year) !== String(snapshot.basis.year) || workspace.draft.profitTarget !== target;
      updateWorkforceField(workspace.draft, { workforceField: 'year' }, snapshot.basis.year);
      updateWorkforceField(workspace.draft, { workforceField: 'profitTarget' }, target);
      if (changed) invalidateWorkforceResult();
      workspace.profitContextInitialized = true;
    }
  }
  if (view === 'workforce' && !workspace.profitContextInitialized) {
    const context = workforceProfitContext();
    const selected = dashboard.context?.organizationId || timeline.organizationId;
    workspace.draft.profitTarget = context.organizations.some(item => item.id === selected) ? selected : context.basis ? 'company' : 'none';
    if (context.basis) workspace.draft.year = context.basis.year;
    workspace.profitContextInitialized = true;
  }
  workspace.view = view;
  setWorkspaceSurface('dashboard');
  if (view === 'company') { workspace.homeExpanded = true; workspace.homeRelation = 'company'; workspace.homeOrganizationId = ''; }
  caseRequest?.abort(); caseRequest = null; dashboard.context = null;
  renderDashboard(true); showWorkspace(); setWorkspaceSurface('dashboard', true);
  if (view === 'workforce') void loadWorkforceBaselines();
}

/**
 * 가정 변경 후 이전 계산 결과를 숨겨 입력과 결과가 섞이지 않게 한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 결과·오류 초기화와 변경 번호 증가. 입력 포커스는 유지한다.
 */
function invalidateWorkforceResult() {
  workspace.composerMode = 'choose'; workspace.composerEditor = null; workspace.composerOpen = false;
  workspace.profitExpanded = false;
  workspace.revision++; workspace.result = null; workspace.previousResult = null; workspace.error = ''; workspace.profitScenarioId = '';
  workspace.notice = '';
  workspace.editor = null;
  if ($('workforceResults')) $('workforceResults').hidden = true;
  if ($('workforceError')) { text('workforceError', ''); $('workforceError').hidden = true; }
  syncWorkforceAnswer();
}

/**
 * 입력 포커스를 유지하면서 원 단위 확인값과 기준 단가 사용 여부를 갱신한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 인력 폼의 금액 도움말 textContent만 갱신한다.
 */
function refreshWorkforceMoneyHints() {
  for (const node of document.querySelectorAll('[data-workforce-money-hint]')) {
    const event = workspace.draft.scenarios.find(item => item.id === node.dataset.workforceScenario)
      ?.events.find(item => item.id === node.dataset.workforceMoneyHint);
    const baseline = node.dataset.workforceMoneyHint === 'baseline';
    const raw = baseline ? workspace.draft.annualCostPerPersonWon : event?.annualCostPerPersonWon;
    node.textContent = !baseline && (event?.type === 'EXIT' || !String(raw || '').trim())
      ? '기준 인건비 사용' : workforceMoneyHint(raw || '', workspace.draft.moneyUnit || 'won');
  }
}

/**
 * 목업 기준 식별자 또는 수동 기준과 입퇴사 가정을 서버에 보내 동일 입력의 결과를 표시한다.
 * Args: resultFocus(완료 시 열 결과 보기, 생략하면 현재 보기 유지). Returns: 없음.
 * Raises: 인증 오류는 공통 처리에 전달한다.
 * Side Effects: 순수 계산 API 호출과 현재 화면 갱신. ERP 데이터·계획을 변경하지 않는다.
 */
async function calculateWorkforce({ resultFocus = null } = {}) {
  const revision = workspace.revision, epoch = state.epoch;
  workspace.result = null; workspace.error = ''; renderDashboard(true);
  try {
    const body = workforcePayload(workspace.draft, workspace.baselineContext);
    const baseline = body.baselineRef ? selectedWorkforceBaseline(workspace.draft, workspace.baselineContext) : null;
    const profitContext = workforceProfitContext();
    const comparison = workforceProfitRequest(workspace.draft, profitContext);
    if (comparison) body.comparison = comparison;
    const result = await request('/api/workforce/simulate', { method: 'POST', body, timeoutMs: 60000 });
    if (revision !== workspace.revision || epoch !== state.epoch || workspace.view !== 'workforce') return;
    if (result?.kind !== 'WORKFORCE_SIMULATION') throw new Error('인력 계산 결과를 확인하지 못했습니다.');
    for (const field of ['requiredAnnualManMonths', 'maxAdditionalCostWon']) {
      if (result.constraints?.[field] !== body.constraints?.[field]) throw new Error('입력한 운영 기준과 계산 결과가 다릅니다. 다시 계산해 주세요.');
    }
    if (body.constraints && (result.constraints?.period !== 'YEAR' || result.constraints.year !== body.year)) throw new Error('운영 기준의 연도를 확인하지 못했습니다. 다시 계산해 주세요.');
    if (baseline && (result.source !== 'MOCK_BASELINE' || result.baselineSource?.source !== 'MOCK'
      || result.baselineSource.datasetId !== body.baselineRef.datasetId
      || result.baselineSource.organizationId !== body.baselineRef.organizationId
      || result.baselineSource.year !== body.year || result.inputs?.baselineHeadcount !== baseline.headcount
      || result.inputs.annualCostPerPersonWon !== baseline.annualCostPerPersonWon)) throw new Error('선택한 목업 인력 기준과 계산 결과가 다릅니다. 다시 계산해 주세요.');
    if (comparison && (result.profitComparison?.basis?.id !== comparison.masterId
      || result.profitComparison.basis.year !== body.year
      || result.profitComparison.basis.month !== profitContext.basis.month
      || result.profitComparison.scope?.type !== (comparison.organizationId ? 'ORGANIZATION' : 'COMPANY')
      || result.profitComparison.scope?.organizationId !== comparison.organizationId)) throw new Error('연결한 손익 기준과 계산 결과가 다릅니다. 다시 계산해 주세요.');
    workspace.result = result;
    if (!result.scenarios.some(item => item.id === workspace.profitScenarioId)) workspace.profitScenarioId = result.scenarios[0]?.id || '';
    workspace.notice = '';
    if (resultFocus) {
      workspace.focus = workspace.chatFocus = resultFocus;
      setWorkspaceSurface('dashboard');
    }
    if (!workforceBeforeExample) rememberWorkspace({ type: 'WORKFORCE', basis: result.profitComparison?.basis || { year: result.inputs.year },
      draft: workspace.draft, result, title: result.scenarios.map(item => item.name).join(' · ') });
  } catch (error) {
    if (error.status === 401) throw error;
    if (revision !== workspace.revision || epoch !== state.epoch || workspace.view !== 'workforce') return;
    workspace.error = error.message;
  } finally {
    if (revision === workspace.revision && epoch === state.epoch && workspace.view === 'workforce') {
      workspace.previousResult = null; renderDashboard(true); focusWorkforcePreview();
    }
  }
}

/**
 * 기준 연도의 월별 확정본을 별도 요청으로 읽고 다른 기준의 늦은 응답을 버린다.
 * Args: refresh(같은 범위의 새 조회 여부). Returns: 없음. Raises: 없음. 오류는 월별 관제에 표시한다.
 * Side Effects: 기존 요청 취소와 메모리·대시보드 갱신. 분석 생성·모델 호출 없음.
 */
async function loadTimeline(refresh = false) {
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  const key = state.actor && basis ? `${state.actor.id}:${basis.year}:${basis.id}` : '';
  if (!refresh && key && timeline.key === key && (timeline.request || timeline.snapshot)) return;
  timeline.request?.abort(); timeline.request = null; timeline.snapshot = null; timeline.message = '';
  timeline.key = key; timeline.basis = basis || null; timeline.organizationId = '';
  timeline.status = !state.actor ? 'signed-out' : !basis ? 'no-basis' : 'loading'; renderDashboard();
  if (timeline.status !== 'loading') return;
  const controller = new AbortController(); timeline.request = controller;
  try {
    const params = new URLSearchParams({ year: String(basis.year), masterId: String(basis.id) });
    const result = await request(`/api/dashboard/timeline?${params}`, { signal: controller.signal, timeoutMs: 60000 });
    if (timeline.request !== controller) return;
    if (String(result?.basis?.id) !== String(basis.id) || result.basis.year !== basis.year || result.basis.month !== basis.month) {
      throw new Error('월별 관제의 조회 범위가 선택한 기준과 다릅니다.');
    }
    timeline.snapshot = result; timeline.status = 'ready';
  } catch (error) {
    if (timeline.request !== controller) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    timeline.status = 'error'; timeline.message = error.message;
  } finally {
    if (timeline.request === controller) { timeline.request = null; renderDashboard(); }
  }
}

/**
 * 월·조직 셀의 확정본으로 하단 관제와 대화를 함께 전환한다.
 * Args: masterId(셀의 확정본), month(선택 월 문자열), organizationId(선택 조직 또는 undefined).
 * Returns: 없음. Raises: Error 현재 관제 응답에 없는 월·조직 또는 상세 조회 실패.
 * Side Effects: 이전 대화 문맥 초기화·기준 선택·해당 월 조회·질문 제안. 연간 표 범위는 유지한다.
 */
async function selectTimelineMonth(masterId, month, organizationId) {
  const entry = timeline.snapshot?.months?.find(item => item.month === Number(month)
    && String(item.basis?.id) === masterId && item.status === 'AVAILABLE');
  if (!entry || !state.bases.some(item => String(item.id) === masterId && item.month === entry.month)) {
    throw new Error('현재 월별 관제에서 확인된 확정본을 선택해 주세요.');
  }
  if (organizationId && !entry.monthly?.organizations?.some(row => row.organization.id === organizationId)) {
    throw new Error('선택 월에 포함된 조직을 확인하지 못했습니다.');
  }
  const changed = $('basisSelect').value !== masterId;
  if (changed && hasPendingAllocationEdit()) return;
  if (changed) { $('basisSelect').value = masterId; clearBasisResult(); }
  showWorkspace(); await loadDashboard(Boolean(dashboard.request));
  const detail = dashboard.snapshot;
  if (dashboard.status !== 'ready' || String(detail?.basis?.id) !== masterId
    || detail.basis.year !== entry.basis.year || detail.basis.month !== entry.month
    || detail.monthly?.status !== 'AVAILABLE') {
    throw new Error('선택 월 상세를 조회하지 못했습니다. 월별 관제에서 다시 선택해 주세요.');
  }
  if (organizationId && !detail.monthly.organizations.some(row => row.organization.id === organizationId)) {
    throw new Error('선택 월 상세에서 해당 조직을 확인하지 못했습니다. 월별 관제를 다시 조회해 주세요.');
  }
  if (organizationId) timeline.organizationId = organizationId;
  if (workspace.view === 'company') {
    workspace.homeExpanded = true;
    workspace.homeRelation = organizationId ? 'organizations' : 'company';
    workspace.homeOrganizationId = organizationId || '';
  }
  renderDashboard(); openDashboardChat(organizationId ? 'organization' : 'monthly', organizationId);
  setWorkspaceSurface('dashboard', true);
}

/**
 * 올해 또는 선택 확정본의 현황을 업무 API에서만 읽는다.
 * Args: refresh(같은 기준도 다시 조회할지). Returns: 없음. Raises: 없음. 실패 사유는 대시보드에 표시한다.
 * Side Effects: 이전 기준의 HTTP 요청을 취소하고 현재 기준의 요약을 메모리와 화면에 반영한다.
 */
async function loadDashboard(refresh = false) {
  const masterId = $('basisSelect').value, year = state.year;
  const key = state.actor && masterId ? `${state.actor.id}:${year}:${masterId}` : '';
  if (!refresh && key && dashboard.key === key && (dashboard.request || dashboard.snapshot)) return;
  dashboard.request?.abort();
  dashboard.request = null; dashboard.snapshot = null; dashboard.message = '';
  dashboard.key = key;
  dashboard.status = !state.actor ? 'signed-out' : !masterId ? 'no-basis' : 'loading';
  renderDashboard();
  if (dashboard.status !== 'loading') return;
  const controller = new AbortController();
  dashboard.request = controller;
  try {
    const params = new URLSearchParams({ year: String(year), masterId });
    const result = await request(`/api/dashboard?${params}`, { signal: controller.signal });
    if (dashboard.request !== controller) return;
    if (String(result?.basis?.id) !== masterId || result.basis.year !== year) {
      throw new Error('선택한 확정 기준과 다른 자료가 반환됐습니다.');
    }
    dashboard.snapshot = result;
    dashboard.status = 'ready';
    const home = currentPnlHomeSnapshot(), homeOrganization = workspace.homeOrganizationId || dashboard.context?.organizationId;
    const homeRow = home?.monthly.organizations.find(row => row.organization?.id === homeOrganization);
    const selectedCase = dashboard.context?.explanation;
    const staleCase = selectedCase && !homeRow?.explanationCases?.some(item => item.explanationId === selectedCase.explanationId
      && item.status === 'ACCEPTED' && item.year === result.basis.year && item.month === result.basis.month && item.comparison === 'ACTUAL_VS_PLAN');
    if (workspace.view === 'company' && (!home || (homeOrganization && !homeRow) || staleCase
      || (dashboard.context?.home && dashboard.context.homeBasisId !== String(result.basis.id)))) {
      caseRequest?.abort(); caseRequest = null;
      dashboard.context = null; workspace.homeRelation = 'company'; workspace.homeOrganizationId = '';
      showWorkspace();
    }
  } catch (error) {
    if (dashboard.request !== controller) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    dashboard.status = 'error';
    dashboard.message = error.message;
  } finally {
    if (dashboard.request === controller) { dashboard.request = null; renderDashboard(); }
  }
}

/**
 * 대시보드와 대화의 공통 문맥을 표시하고 좁은 화면의 선택 보기를 유지한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 화면 배치·선택 문맥·접근성 문구 갱신. 대화는 닫지 않는다.
 */
function showWorkspace() {
  dashboard.view = 'dashboard';
  document.body.classList.add('dashboard-view', 'dashboard-chat-open');
  document.body.classList.remove('goal-workspace');
  $('dashboardView').hidden = false; $('workGrid').hidden = false;
  setWorkspaceSurface(workspace.surface);
  $('dashboardChatContext').hidden = false;
  const context = dashboard.context;
  const titles = { company: '전사 영업이익', control: '손익 관제', organizations: '조직별 비교', explanations: '소명', workforce: '인력 시뮬레이션' };
  text('dashboardChatTitle', context?.label || titles[workspace.view]);
  text('dashboardChatBasis', workspace.view === 'workforce' ? workspace.draft.baselineMode === 'mock' ? '목업 인력 기준 · 가정 비교' : '직접 입력 · 가정 비교' : $('basisSelect').selectedOptions[0]?.textContent || '확정 기준본을 선택하세요');
  $('basisStrip').hidden = workspace.view === 'workforce' && (workspace.draft.profitTarget || 'none') === 'none';
  $('closeDashboardChat').hidden = !context;
  renderDashboardCase(context);
  $('intentInput').placeholder = '질문하거나 다음 작업을 요청하세요';
  renderIntentWorkspace();
}

/**
 * 관계도 대화 또는 좁은 화면의 보기를 전환하며 입력과 조회 결과를 보존한다.
 * Args: surface(dashboard 또는 chat), focus(선택 화면의 입력 또는 제목 영역으로 초점을 옮길지).
 * Returns: 허용된 보기 적용 여부. Raises: 없음.
 * Side Effects: 보기 상태·body 속성·버튼 접근성·선택적 초점을 갱신한다. 상세의 넓은 화면은 CSS가 두 영역을 표시하며 HTTP·렌더 재생성은 없다.
 */
function setWorkspaceSurface(surface, focus = false) {
  if (!['dashboard', 'chat'].includes(surface)) return false;
  const returningToDashboard = surface === 'dashboard' && workspace.surface !== surface;
  workspace.surface = surface; document.body.dataset.workspaceSurface = surface;
  for (const button of document.querySelectorAll('[data-workspace-surface]')) {
    if (button.tagName !== 'BUTTON') continue;
    button.setAttribute('aria-pressed', String(button.dataset.workspaceSurface === surface));
  }
  if (focus) {
    const target = $(surface === 'chat' ? 'intentInput' : 'dashboardView');
    target?.focus?.({ preventScroll: true });
    target?.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
  }
  if (returningToDashboard) scheduleWorkspaceMonthReveal();
  return true;
}

/**
 * 선택 기준과 정확히 일치하는 조회 완료 홈 자료만 반환한다.
 * Args: 없음. Returns: 같은 ID·연도·월의 월간 응답 또는 null.
 * Raises: 없음. Side Effects: 없음. 다른 확정본의 조직과 소명을 선택에 재사용하지 않는다.
 */
function currentPnlHomeSnapshot() {
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value), snapshot = dashboard.snapshot;
  return dashboard.status === 'ready' && basis && snapshot?.basis && String(snapshot.basis.id) === String(basis.id)
    && snapshot.basis.year === basis.year && snapshot.basis.month === basis.month
    && snapshot.monthly?.status === 'AVAILABLE' && Array.isArray(snapshot.monthly.organizations) ? snapshot : null;
}

/**
 * 선택한 상세를 접고 전사 관계도로 돌아간다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 상세 요청·자동 질문을 해제하고 대화 기록을 보존한 채 홈 소개 또는 관계도에 초점을 둔다.
 */
function openPnlOverview() {
  if (state.busy || state.run || (workflow.busy && workflow.preview) || (requestCenter.busy && requestCenter.preview)) return;
  caseRequest?.abort(); caseRequest = null; invalidateWorkflow(); invalidateRequestCenter();
  workspace.view = 'company'; workspace.homeExpanded = false; workspace.profitExpanded = false;
  workspace.homeRelation = 'company'; workspace.homeOrganizationId = ''; dashboard.context = null;
  setWorkspaceSurface('dashboard'); renderDashboard(true); showWorkspace();
  const homeFocus = $('pnlLandingTitle') || document.querySelector('[data-pnl-relation="company"]');
  homeFocus?.focus?.({ preventScroll: true });
  $('dashboardView')?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
}

/**
 * 진행 중 작업의 결과 확인 경로를 유지하도록 메인 복귀 버튼을 잠근다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 복귀 버튼의 disabled만 갱신하며 로그인이나 자료 유무와 무관하게 제공한다.
 */
function syncHomeNavigation() {
  const locked = state.busy || Boolean(state.run) || Boolean(workflow.busy && workflow.preview) || Boolean(requestCenter.busy && requestCenter.preview);
  for (const button of document.querySelectorAll('[data-pnl-overview]')) button.disabled = locked;
  for (const id of ['basisSelect', 'yearSelect', 'refreshBasis']) if ($(id)) $(id).disabled = locked || !state.actor;
  for (const id of ['accountBtn', 'historyBtn', 'newChat', 'intentInput', 'intentSubmit']) if ($(id)) $(id).disabled = locked;
  for (const button of document.querySelectorAll('[data-pnl-relation],[data-pnl-organization],[data-workspace-view]')) button.disabled = locked || !currentPnlHomeSnapshot();
}

/**
 * 요청 화면에서 유효한 확정 기준·조직·로그인 문맥을 식별한다.
 * Args: 없음. Returns: 범위와 재사용 키 또는 null. Raises: 없음.
 * Side Effects: 없음. 상세를 닫거나 기준이 달라지면 이전 응답을 적용하지 않는다.
 */
function workflowScope() {
  const snapshot = currentPnlHomeSnapshot();
  const selectedRequest = requestCenter.key === requestCenterScope()?.key && requestCenter.overview?.selected?.request.id === requestCenter.selectedRequestId ? requestCenter.overview.selected : null;
  if (requestCenter.selectedRequestId && !selectedRequest) return null;
  const organization = selectedRequest ? selectedRequest.targets.find(row => row.selected && row.organization.id === workspace.homeOrganizationId)?.organization
    : snapshot?.monthly.organizations.find(row => row.organization.id === workspace.homeOrganizationId)?.organization;
  if (!state.actor || workspace.view !== 'company' || !workspace.homeExpanded || workspace.homeRelation !== 'workflow' || !organization) return null;
  const params = { year: snapshot.basis.year, masterId: String(snapshot.basis.id), organizationId: organization.id, ...(selectedRequest ? { requestId: selectedRequest.request.id } : {}) };
  return { params, key: `${state.actor.id}:${params.year}:${params.masterId}:${params.organizationId}:${params.requestId || ''}`, basis: snapshot.basis };
}

/**
 * 조직 선택 없이 요청 목록의 로그인·확정본 범위를 확인한다.
 * Args: 없음. Returns: 조회 조건과 키 또는 null. Raises: 없음.
 * Side Effects: 없음.
 */
function requestCenterScope() {
  const snapshot = currentPnlHomeSnapshot();
  if (!state.actor || !snapshot || workspace.view !== 'company' || !workspace.homeExpanded || workspace.homeRelation !== 'workflow') return null;
  const params = { year: snapshot.basis.year, masterId: String(snapshot.basis.id) };
  return { params, key: `${state.actor.id}:${params.year}:${params.masterId}`, basis: snapshot.basis };
}

/**
 * 다른 계정·기준으로 이동할 때 요청 목록과 발송 초안을 폐기한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 읽기 취소와 메모리 초기화. 이미 발송한 업무는 취소하지 않는다.
 */
function invalidateRequestCenter() {
  requestCenter.request?.abort(); requestCenter.revision++;
  Object.assign(requestCenter, { key: '', overview: null, selectedRequestId: '', draft: null, preview: null, result: null, status: 'idle', error: '', busy: false, request: null });
}

/**
 * 월간·연간 요청과 선택 조직 상태를 실제 API에서 읽는다.
 * Args: refresh(재조회), requestId(선택 요청). Returns: Promise<void>. Raises: 없음.
 * Side Effects: GET·슬롯 갱신·선택한 요청 상세로 스크롤. 입력 초안은 같은 기준에서 보존하며 오래된 응답은 폐기한다.
 */
async function loadRequestCenter(refresh = false, requestId = requestCenter.selectedRequestId) {
  const scope = requestCenterScope();
  if (!scope) return;
  if (requestCenter.key !== scope.key) { invalidateRequestCenter(); requestId = ''; }
  if (!refresh && requestCenter.key === scope.key && (requestCenter.overview || requestCenter.busy)) return;
  const focusDetail = requestId && requestId !== requestCenter.selectedRequestId && !requestCenter.draft;
  requestCenter.request?.abort(); requestCenter.revision++;
  Object.assign(requestCenter, { key: scope.key, selectedRequestId: requestId, status: 'loading', busy: true, error: '' });
  const revision = requestCenter.revision, controller = new AbortController(); requestCenter.request = controller; renderWorkflow();
  try {
    const params = { ...scope.params, ...(requestId ? { requestId } : {}) };
    const overview = await request(`/api/workflow/requests?${new URLSearchParams(params)}`, { signal: controller.signal });
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    if (String(overview?.basis?.id) !== scope.params.masterId || overview.basis.year !== scope.basis.year || overview.basis.month !== scope.basis.month
      || (requestId && overview.selected?.request?.id !== requestId) || !Array.isArray(overview.requests) || !Array.isArray(overview.organizations)) {
      throw new Error('선택한 기준과 다른 요청 목록입니다. 다시 조회해 주세요.');
    }
    requestCenter.overview = overview; requestCenter.status = 'ready';
  } catch (error) {
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    requestCenter.status = 'error'; requestCenter.error = error.message;
  } finally {
    if (revision === requestCenter.revision) {
      requestCenter.busy = false; requestCenter.request = null; renderWorkflow();
      if (focusDetail && requestCenter.status === 'ready' && requestCenterScope()?.key === scope.key) document.querySelector('.rc-detail')?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
    }
  }
}

/**
 * 요청 작성의 기간·대상·문구를 메모리 초안에 반영한다.
 * Args: target(입력 요소). Returns: 처리 여부. Raises: 없음.
 * Side Effects: 기간 변경 시 기존 요청 상세만 읽으며 입력 중 메시지 DOM은 보존한다.
 */
function handleRequestChange(target) {
  if (!target.hasAttribute?.('data-request-field') && !target.hasAttribute?.('data-request-organization')) return false;
  if (state.busy || state.run || workflow.busy || requestCenter.busy || requestCenter.preview || !requestCenter.draft || !requestCenterScope()) return true;
  requestCenter.error = ''; requestCenter.result = null;
  const draft = requestCenter.draft, field = target.dataset.requestField;
  if (target.hasAttribute('data-request-organization')) {
    const ids = new Set(draft.organizationIds), id = target.dataset.requestOrganization;
    if (target.checked) ids.add(id); else ids.delete(id);
    draft.organizationIds = [...ids]; renderWorkflow();
    document.querySelector(`[data-request-organization="${id}"]`)?.focus?.({ preventScroll: true });
  } else if (['type', 'month'].includes(field)) {
    if (field === 'type' && ['MONTHLY_ACTUAL', 'ANNUAL_PLAN'].includes(target.value)) draft.type = target.value;
    if (field === 'month' && /^([1-9]|1[0-2])$/.test(target.value)) draft.month = Number(target.value);
    draft.organizationIds = [];
    const existing = requestCenter.overview?.requests.find(row => row.type === draft.type && (draft.type === 'ANNUAL_PLAN' || row.month === draft.month));
    workspace.homeOrganizationId = ''; invalidateWorkflow(); void loadRequestCenter(true, existing?.id || '');
  } else if (['dueDate', 'message'].includes(field)) draft[field] = target.value;
  return true;
}

/**
 * 요청 목록·작성·검토 버튼을 실제 업무 흐름에 연결한다.
 * Args: button(선택 버튼). Returns: 처리 여부. Raises: 없음.
 * Side Effects: 선택/초안/조회 또는 명시적 확인 후 발송. 모델 자동 발송 없음.
 */
function handleRequestClick(button) {
  if (!['open', 'review', 'new', 'cancel', 'refresh', 'preview', 'execute', 'edit', 'check'].some(key => button.hasAttribute(`data-request-${key}`))) return false;
  if (!requestCenterScope() || requestCenter.busy || workflow.busy || state.busy || state.run) return true;
  if (button.dataset.requestCheck && button.dataset.requestCheck === requestCenter.preview?.previewId) { void checkRequest(); return true; }
  if (button.dataset.requestExecute && button.dataset.requestExecute === requestCenter.preview?.previewId) { void executeRequest(); return true; }
  if (button.hasAttribute('data-request-refresh')) { void loadRequestCenter(true); if (workflowScope()) void loadWorkflow(true); return true; }
  if (button.dataset.requestOpen) {
    const id = button.dataset.requestOpen;
    if (!requestCenter.overview?.requests.some(row => row.id === id) && requestCenter.result?.requestId !== id) return true;
    requestCenter.draft = null; requestCenter.preview = null; requestCenter.result = null;
    workspace.homeOrganizationId = ''; invalidateWorkflow(); void loadRequestCenter(true, id); return true;
  }
  if (button.dataset.requestReview) {
    void openRequestOrganization(button.dataset.requestReview); return true;
  }
  if (button.hasAttribute('data-request-new')) {
    if (requestCenter.overview?.role !== 'PLANNER') return true;
    requestCenter.draft = initialRequestDraft(requestCenter.overview.basis); requestCenter.preview = null; requestCenter.result = null;
    const existing = requestCenter.overview.requests.find(row => row.type === 'MONTHLY_ACTUAL' && row.month === requestCenter.draft.month);
    workspace.homeOrganizationId = ''; invalidateWorkflow(); void loadRequestCenter(true, existing?.id || ''); return true;
  }
  if (button.hasAttribute('data-request-cancel')) { requestCenter.draft = null; requestCenter.preview = null; requestCenter.result = null; requestCenter.error = ''; renderWorkflow(); return true; }
  if (button.hasAttribute('data-request-edit') && requestCenter.preview?.status === 'PREPARED' && !requestCenter.result) {
    requestCenter.preview = null; requestCenter.error = ''; renderWorkflow(); return true;
  }
  if (button.hasAttribute('data-request-preview')) void previewRequest();
  return true;
}

/**
 * 선택 요청의 실제 대상 조직만 검토 상세로 열고 해당 위치로 이동한다.
 * Args: organizationId(요청 대상 조직). Returns: Promise<void>. Raises: 없음.
 * Side Effects: 선택 조직의 GET과 상세 스크롤. 과거 확정본에 없는 신규 대상도 요청 계약으로 검증한다.
 */
async function openRequestOrganization(organizationId) {
  if (!requestCenterScope() || requestCenter.busy || workflow.busy || state.busy || state.run) return;
  const selected = requestCenter.overview?.selected;
  if (!selected || selected.request.id !== requestCenter.selectedRequestId
    || !selected.targets.some(row => row.selected && row.organization.id === organizationId)) return;
  workspace.homeOrganizationId = organizationId;
  await loadWorkflow(true);
  if (workspace.homeRelation === 'workflow' && workspace.homeOrganizationId === organizationId && requestCenter.selectedRequestId === selected.request.id) {
    document.querySelector('.workflow-panel')?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
  }
}

/**
 * 검증한 사용자 입력을 서버의 발송 미리보기로 고정한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 미리보기 POST만. 원 서버 업무 쓰기 없음.
 */
async function previewRequest() {
  const scope = requestCenterScope();
  if (!scope || requestCenter.key !== scope.key || requestCenter.busy || workflow.busy || state.busy || state.run || requestCenter.preview) return;
  const { payload, error } = requestPreviewPayload(requestCenter.overview, requestCenter.draft);
  if (error) { requestCenter.error = error; renderWorkflow(); return; }
  const revision = requestCenter.revision; requestCenter.busy = true; requestCenter.error = ''; renderWorkflow();
  try {
    const preview = await request('/api/workflow/requests/preview', { method: 'POST', body: payload });
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    requestCenter.preview = preview;
  } catch (error) {
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    requestCenter.error = error.message;
  } finally {
    if (revision === requestCenter.revision) { requestCenter.busy = false; renderWorkflow(); }
  }
}

/**
 * 사용자가 최종 확인한 제출 요청을 한 번 실행한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 발송 API 한 번 호출. 실패 시 상태 조회로 전환하고 다시 보내지 않는다.
 */
async function executeRequest() {
  const scope = requestCenterScope(), preview = requestCenter.preview;
  if (!scope || requestCenter.key !== scope.key || !preview || preview.status !== 'PREPARED' || requestCenter.result || requestCenter.busy || workflow.busy || state.busy || state.run) return;
  const revision = requestCenter.revision; requestCenter.busy = true; requestCenter.error = ''; renderWorkflow();
  try {
    const result = await request(`/api/workflow/requests/actions/${encodeURIComponent(preview.previewId)}/execute`, { method: 'POST', body: { confirm: true } });
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    requestCenter.result = result;
  } catch (error) {
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    requestCenter.error = error.message; requestCenter.result = { status: 'UNKNOWN', message: '발송 결과를 확인해 주세요.' };
    await checkRequest(true);
  } finally {
    if (revision === requestCenter.revision) { requestCenter.busy = false; renderWorkflow(); }
  }
}

/**
 * 응답이 끊긴 요청의 서버 처리 상태를 재발송 없이 확인한다.
 * Args: afterExecute(발송 오류 내부 호출). Returns: Promise<void>. Raises: 없음.
 * Side Effects: 상태 GET과 화면 갱신만.
 */
async function checkRequest(afterExecute = false) {
  const scope = requestCenterScope(), preview = requestCenter.preview;
  if (!scope || requestCenter.key !== scope.key || !preview || (requestCenter.busy && !afterExecute)) return;
  const revision = requestCenter.revision; requestCenter.busy = true; renderWorkflow();
  try {
    const status = await request(`/api/workflow/requests/actions/${encodeURIComponent(preview.previewId)}`);
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    requestCenter.preview = status;
    requestCenter.result = status.status === 'COMPLETED' ? status.result : status.status === 'PREPARED' ? null
      : { status: status.status, message: status.status === 'UNKNOWN' ? '처리 결과가 미확인입니다. 요청 목록을 확인해 주세요.' : '새 미리보기에서 다시 검토해 주세요.' };
    requestCenter.error = '';
  } catch (error) {
    if (revision !== requestCenter.revision || requestCenterScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    requestCenter.error = error.message;
  } finally {
    if (revision === requestCenter.revision && !afterExecute) { requestCenter.busy = false; renderWorkflow(); }
  }
}

/**
 * 업무 요청 문맥과 미리보기를 무효화한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 조회 취소·세대 증가·메모리 초기화. 이미 전송된 실행을 취소했다고 표시하지 않는다.
 */
function invalidateWorkflow() {
  workflow.request?.abort(); workflow.request = null; workflow.revision++;
  Object.assign(workflow, { key: '', context: null, previousContext: null, draft: null, preview: null, result: null, status: 'idle', error: '', busy: false });
}

/**
 * 같은 기준의 요청 폼 또는 실행 미리보기를 선택 상세에 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 업무 슬롯 DOM만 교체하며 채팅과 손익 자료를 보존한다.
 */
function renderWorkflow() {
  syncHomeNavigation();
  const slot = $('pnlWorkflowSlot');
  if (!slot || workspace.homeRelation !== 'workflow') return;
  const scope = workflowScope(), current = scope && workflow.key === scope.key;
  const snapshot = currentPnlHomeSnapshot();
  const centerCurrent = requestCenter.key === requestCenterScope()?.key;
  const selectedRequest = centerCurrent ? requestCenter.overview?.selected : null;
  const organizations = new Map((selectedRequest ? selectedRequest.targets.filter(row => row.selected).map(row => row.organization)
    : (snapshot?.monthly.organizations || []).map(row => row.organization)).map(row => [row.id, row]));
  const center = requestCenterMarkup({ ...requestCenter, overview: centerCurrent ? requestCenter.overview : null, basis: snapshot?.basis, busy: state.busy || Boolean(state.run) || requestCenter.busy || workflow.busy });
  const detail = workflowMarkup({ basis: snapshot?.basis, organizations: [...organizations.values()],
    organizationId: workspace.homeOrganizationId, context: current ? workflow.context : null, previousContext: current ? workflow.previousContext : null,
    status: current ? workflow.status : 'idle', draft: current ? workflow.draft : null,
    preview: current ? workflow.preview : null, result: current ? workflow.result : null,
    error: current ? workflow.error : '', busy: state.busy || Boolean(state.run) || requestCenter.busy || (current && workflow.busy) });
  slot.innerHTML = center + (workspace.homeOrganizationId ? detail : '');
}

/**
 * 선택 월·조직의 검토 대기 제출본을 읽는다.
 * Args: refresh(기존 선택도 새로 조회할지). Returns: Promise<void>. Raises: 없음.
 * Side Effects: 읽기 API·슬롯 갱신. 다른 조직이나 계정으로 이동한 뒤의 응답은 폐기한다.
 */
async function loadWorkflow(refresh = false) {
  const scope = workflowScope();
  if (!scope) { invalidateWorkflow(); renderWorkflow(); return; }
  if (!refresh && workflow.key === scope.key && (workflow.context || workflow.busy)) { renderWorkflow(); return; }
  invalidateWorkflow(); workflow.key = scope.key; workflow.status = 'loading'; workflow.busy = true;
  try {
    workflow.previousContext = readWorkspaceRecords(archiveOwner(), globalThis.localStorage).find(item => item.type === 'WORKFLOW'
      && String(item.basis.id) === String(scope.basis.id) && item.basis.year === scope.basis.year && item.basis.month === scope.basis.month
      && item.context.organization.id === scope.params.organizationId
      && (item.context.requestId || '') === (scope.params.requestId || ''))?.context || null;
  } catch { workflow.previousContext = null; }
  const revision = workflow.revision, controller = new AbortController(); workflow.request = controller; renderWorkflow();
  try {
    const context = await request(`/api/workflow/context?${new URLSearchParams(scope.params)}`, { signal: controller.signal });
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    if (String(context?.basis?.id) !== scope.params.masterId || context.basis.year !== scope.params.year
      || context.basis.month !== scope.basis.month || String(context.organization?.id) !== scope.params.organizationId
      || (scope.params.requestId && context.requestId !== scope.params.requestId)) {
      throw new Error('선택한 월·조직과 다른 요청 대상이 반환됐습니다. 새로 조회해 주세요.');
    }
    workflow.context = context; workflow.draft = initialWorkflowDraft(context); workflow.status = 'ready';
    rememberWorkspace({ type: 'WORKFLOW', basis: context.basis, context,
      title: `${context.organization.name || '선택 조직'} · 조치 상태` });
  } catch (error) {
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    workflow.status = 'error'; workflow.error = error.message;
  } finally {
    if (workflow.revision === revision) { workflow.busy = false; workflow.request = null; renderWorkflow(); }
  }
}

/**
 * 폼 선택을 요청 초안에 반영한다.
 * Args: target(변경 요소). Returns: 업무 입력 처리 여부. Raises: 없음.
 * Side Effects: 조직은 새로 조회하고 나머지는 메모리 초안만 갱신한다. 입력 중 본문 DOM은 보존한다.
 */
function handleWorkflowChange(target) {
  const isWorkflow = ['data-workflow-organization', 'data-workflow-submission', 'data-workflow-item', 'data-workflow-field'].some(name => target.hasAttribute?.(name));
  if (!isWorkflow) return false;
  if (workflow.busy || requestCenter.busy || state.busy || state.run || workspace.homeRelation !== 'workflow') return true;
  if (target.hasAttribute('data-workflow-organization')) {
    if (requestCenter.overview?.selected) void openRequestOrganization(target.value);
    else selectPnlHome('workflow', target.value);
    return true;
  }
  if (!workflow.draft || workflow.key !== workflowScope()?.key || workflow.preview) return true;
  workflow.error = ''; workflow.result = null;
  if (target.hasAttribute('data-workflow-submission')) {
    if (!workflow.context.submissions.some(item => String(item.id) === target.value)) return true;
    workflow.draft.submissionId = target.value; workflow.draft.reviewItemIds = []; renderWorkflow();
    document.querySelector('[data-workflow-submission]')?.focus?.({ preventScroll: true });
  } else if (target.hasAttribute('data-workflow-item')) {
    const itemId = target.dataset.workflowItem, items = new Set(workflow.draft.reviewItemIds.map(String));
    if (target.checked) items.add(itemId); else items.delete(itemId);
    workflow.draft.reviewItemIds = [...items]; renderWorkflow();
    [...document.querySelectorAll('[data-workflow-item]')].find(node => node.dataset.workflowItem === itemId)?.focus?.({ preventScroll: true });
  } else if (['message', 'dueDate', 'comment'].includes(target.dataset.workflowField)) {
    workflow.draft[target.dataset.workflowField] = target.value;
  }
  return true;
}

/**
 * 업무 요청 버튼을 같은 범위의 초안·미리보기·실행으로 분기한다.
 * Args: button(클릭 버튼). Returns: 처리 여부. Raises: 없음.
 * Side Effects: 명시적 실행 버튼에서만 전송 API를 호출한다.
 */
function handleWorkflowClick(button) {
  if (!['data-workflow-action', 'data-workflow-preview', 'data-workflow-execute', 'data-workflow-edit', 'data-workflow-refresh', 'data-workflow-check', 'data-workflow-select-submission'].some(name => button.hasAttribute(name))) return false;
  if (workflow.busy || requestCenter.busy || state.busy || state.run || !workflowScope()) return true;
  if (button.hasAttribute('data-workflow-refresh')) { void loadWorkflow(true); return true; }
  if (workflow.key !== workflowScope()?.key) return true;
  if (button.dataset.workflowCheck && button.dataset.workflowCheck === workflow.preview?.previewId) { void checkWorkflow(); return true; }
  if (button.dataset.workflowSelectSubmission) {
    const submission = workflow.context?.submissions.find(row => row.id === button.dataset.workflowSelectSubmission);
    if (!submission || submission.id === workflow.draft?.submissionId) return true;
    workflow.draft = { ...initialWorkflowDraft(workflow.context, workflow.draft?.action), submissionId: submission.id, reviewItemIds: [] };
    workflow.preview = null; workflow.result = null; workflow.error = ''; renderWorkflow(); return true;
  }
  if (button.dataset.workflowAction && ['REQUEST_EXPLANATION', 'REQUEST_RESUBMISSION', 'SELECT_REVIEW_ITEMS', 'APPROVE_REVIEW_ITEMS', 'EXCLUDE_REVIEW_ITEMS', 'ACCEPT_EXPLANATION', 'REQUEST_EXPLANATION_AGAIN', 'APPROVE_SUBMISSION', 'REJECT_SUBMISSION'].includes(button.dataset.workflowAction)) {
    if (button.dataset.workflowAction === workflow.draft?.action) return true;
    const submissionId = workflow.draft?.submissionId;
    workflow.draft = initialWorkflowDraft(workflow.context, button.dataset.workflowAction);
    if (workflow.context.submissions.some(row => row.id === submissionId)) workflow.draft.submissionId = submissionId; workflow.preview = null; workflow.result = null; workflow.error = ''; renderWorkflow();
    document.querySelector(`[data-workflow-action="${button.dataset.workflowAction}"]`)?.focus?.({ preventScroll: true });
  } else if (button.hasAttribute('data-workflow-edit')) {
    workflow.preview = null; workflow.error = ''; renderWorkflow();
  } else if (button.hasAttribute('data-workflow-preview')) void previewWorkflow();
  else if (button.dataset.workflowExecute === workflow.preview?.previewId) void executeWorkflow();
  return true;
}

/**
 * 요청 항목·사유·기한을 검증하고 서버에 불변 미리보기를 만든다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 미리보기 API만 호출하며 실제 업무 요청은 전송하지 않는다.
 */
async function previewWorkflow() {
  const scope = workflowScope();
  if (!scope || workflow.key !== scope.key || workflow.busy || state.busy || state.run || workflow.preview) return;
  const { payload, error } = workflowPreviewPayload(workflow.context, workflow.draft);
  if (error) { workflow.error = error; renderWorkflow(); return; }
  const revision = workflow.revision; workflow.busy = true; workflow.error = ''; renderWorkflow();
  try {
    const preview = await request('/api/workflow/actions/preview', { method: 'POST', body: payload });
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    workflow.preview = preview;
  } catch (error) {
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    workflow.error = error.message;
  } finally {
    if (workflow.revision === revision) { workflow.busy = false; renderWorkflow(); }
  }
}

/**
 * 사용자가 확인한 미리보기 한 건을 명시적으로 실행한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음.
 * Side Effects: 제한된 업무 API 실행. 실패 시 미리보기 식별자를 유지해 같은 요청을 재확인한다.
 */
async function executeWorkflow() {
  const scope = workflowScope(), preview = workflow.preview;
  if (!scope || workflow.key !== scope.key || !preview || workflow.result || workflow.busy || state.busy || state.run) return;
  const revision = workflow.revision; workflow.busy = true; workflow.error = ''; renderWorkflow();
  try {
    const result = await request(`/api/workflow/actions/${encodeURIComponent(preview.previewId)}/execute`, { method: 'POST', body: { confirm: true } });
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    workflow.result = result;
    rememberWorkspace({ type: 'WORKFLOW', basis: workflow.context.basis, context: workflow.context, result,
      title: `${workflow.context.organization.name || '선택 조직'} · 요청 처리` });
  } catch (error) {
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    workflow.error = error.message;
    workflow.result = { previewId: preview.previewId, status: 'UNKNOWN', message: '요청 결과를 확인하고 있습니다. 처리 상태를 확인해 주세요.' };
    await checkWorkflow(true);
  } finally {
    if (workflow.revision === revision) { workflow.busy = false; renderWorkflow(); }
  }
}

/**
 * 전송 결과가 불확실할 때 서버에 보관된 실행 상태만 조회한다.
 * Args: afterExecute(현재 실행의 오류 처리에서 호출했는지). Returns: Promise<void>. Raises: 없음.
 * Side Effects: 상태 조회만 수행하며 업무 요청을 다시 전송하지 않는다.
 */
async function checkWorkflow(afterExecute = false) {
  const scope = workflowScope(), preview = workflow.preview;
  if (!scope || workflow.key !== scope.key || !preview || (workflow.busy && !afterExecute)) return;
  const revision = workflow.revision; workflow.busy = true; renderWorkflow();
  try {
    const status = await request(`/api/workflow/actions/${encodeURIComponent(preview.previewId)}`);
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    workflow.preview = status;
    workflow.result = status.status === 'COMPLETED' ? status.result : status.status === 'PREPARED' ? null
      : { previewId: preview.previewId, status: status.status, message: status.message || (status.status === 'UNKNOWN' ? '처리 결과를 확정하지 못했습니다. 제출 상태를 새로 조회해 주세요.' : '요청 처리 상태를 확인해 주세요.') };
    workflow.error = '';
  } catch (error) {
    if (workflow.revision !== revision || workflowScope()?.key !== scope.key) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    workflow.error = error.message;
  } finally {
    if (workflow.revision === revision && !afterExecute) { workflow.busy = false; renderWorkflow(); }
  }
}

/**
 * 선택한 손익 관계와 조직을 같은 월의 후속 질문으로 표현한다.
 * Args: relation(허용 관계), snapshot(같은 기준 자료), row(선택 조직 또는 null).
 * Returns: 질문 제목·본문. Raises: 없음.
 * Side Effects: 없음. 금액·원인·예측을 만들거나 모델을 호출하지 않는다.
 */
function pnlHomeQuestion(relation, snapshot, row) {
  const name = row?.organization.name || '전사', period = `${snapshot.basis.year}년 ${snapshot.basis.month}월`;
  const labels = { company: '전사 손익', organizations: '조직별 구성', gap: '계획 차이', explanations: '수락 소명', workforce: '인력 가정', workflow: '업무 요청' };
  const question = relation === 'workflow' ? `${period} ${name}의 검토 대기 제출본과 소명 요청 상태를 보여줘.`
    : relation === 'workforce' ? `${period} ${name} 영업이익에 연결해 인력 시뮬레이션을 열어줘. 인력 기준과 확정 실적을 구분해줘.`
    : relation === 'explanations' ? `${period} ${name}의 계획 대비 수락 소명을 보여줘. 해당 보고 항목의 설명과 조직 전체 영업이익 차이를 구분해줘.`
      : relation === 'gap' ? row ? `${period} ${name}의 영업이익 계획·실적·차액과 관련 수락 소명을 비교해줘.`
        : `${period} 영업이익이 계획보다 가장 크게 미달한 조직과 차이 금액, 관련 수락 소명을 보여줘.`
        : relation === 'organizations' ? row ? `${period} ${name}의 영업이익과 전사 손익의 관계를 보여줘. 계획·실적과 차이도 확인해줘.`
          : `${period} 전사 영업이익을 조직별 계획·실적·차이로 비교해줘.`
          : `${period} 전사 영업이익의 계획·실적·차이와 월별 흐름을 보여줘.`;
  return { label: row ? `${name} · ${labels[relation]}` : labels[relation], question };
}

/**
 * 홈의 관계·조직 선택을 상세 패널과 오른쪽 대화의 공통 문맥으로 반영한다.
 * Args: relation(허용 관계), organizationId(현재 조직 또는 빈 전사), focusInput(대화 입력 초점 여부), restoring(명시적 보관 기록 재조회 내부 실행 여부).
 * Returns: 유효한 선택 반영 여부. Raises: 없음.
 * Side Effects: DOM·질문 문맥 갱신. 입력창은 변경하지 않는다. workflow는 대상 조회만 연결하며 모델을 호출하지 않는다.
 */
function selectPnlHome(relation, organizationId = workspace.homeOrganizationId, focusInput = false, restoring = false) {
  if (state.busy && !restoring || state.run || (workflow.busy && workflow.preview) || (requestCenter.busy && requestCenter.preview) || workspace.view !== 'company' || !['company', 'organizations', 'gap', 'explanations', 'workforce', 'workflow'].includes(relation)) return false;
  const snapshot = currentPnlHomeSnapshot();
  if (!snapshot) return false;
  const selectedId = relation === 'company' ? '' : organizationId;
  const row = selectedId ? snapshot.monthly.organizations.find(item => item.organization?.id === selectedId) : null;
  if (selectedId && !row) return false;
  const next = pnlHomeQuestion(relation, snapshot, row);
  caseRequest?.abort(); caseRequest = null;
  workspace.homeExpanded = true;
  workspace.profitExpanded = false;
  if (!focusInput && !restoring) setWorkspaceSurface('dashboard');
  workspace.homeRelation = relation; workspace.homeOrganizationId = selectedId;
  dashboard.context = { ...next, home: true, relation, organizationId: row?.organization.id, homeBasisId: String(snapshot.basis.id) };
  renderDashboard(true); showWorkspace();
  if (focusInput) setWorkspaceSurface('chat', true);
  if (relation === 'workflow') { void loadRequestCenter(); void loadWorkflow(); }
  return true;
}

/**
 * 열린 보고서의 제목 근처로 초점과 필요한 스크롤만 옮긴다.
 * Args: target(유지할 보고서 안의 요소, 기본값은 열린 보고서). Returns: 없음.
 * Raises: 없음. Side Effects: 보고서 또는 대시보드의 초점과 현재 레이아웃 스크롤만 갱신한다.
 */
function revealWorkspaceReport(target = $('pnlRelationDetail') || $('dashboardView')) {
  const top = target?.getBoundingClientRect?.().top;
  target?.focus?.({ preventScroll: true });
  if (window.innerWidth <= 1100 || top < 0 || top >= window.innerHeight) {
    target?.scrollIntoView?.({ block: target.id === 'pnlRelationDetail' ? 'start' : 'nearest', behavior: 'instant' });
  }
}

/**
 * 선택한 지표와 같은 기준의 대화 문맥을 연다.
 * Args: topic(대시보드 항목), organizationId(선택 조직 식별자), explanationId(선택 수락 소명 식별자).
 * Returns: 유효한 선택 반영 여부. Raises: 없음.
 * Side Effects: 문맥·포커스만 갱신하며 입력창과 모델 실행은 변경하지 않는다.
 */
function openDashboardChat(topic, organizationId, explanationId) {
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value), snapshot = dashboard.snapshot;
  if (dashboard.status !== 'ready' || !basis || String(snapshot?.basis?.id) !== String(basis.id)
    || snapshot.basis.year !== basis.year || snapshot.basis.month !== basis.month) return false;
  const row = dashboard.snapshot?.monthly?.organizations?.find(item => item.organization.id === organizationId);
  if (organizationId && !row) return false;
  const cases = topic === 'explanation-case' && snapshot.monthly?.explanationScope?.status === 'AVAILABLE' && row?.explanationStatus === 'AVAILABLE'
    ? (row.explanationCases || []).filter(item => item.status === 'ACCEPTED' && item.explanationId === explanationId
      && item.year === basis.year && item.month === basis.month && item.comparison === 'ACTUAL_VS_PLAN'
      && (item.masterId == null || String(item.masterId) === String(basis.id))
      && (item.organizationId == null || item.organizationId === organizationId)) : [];
  const explanation = cases.length === 1 ? cases[0] : null;
  if (topic === 'explanation-case' && !explanation) return false;
  const context = dashboardQuestion(topic, row?.organization.name, explanation?.item);
  if (!context) return false;
  panelFocus?.close(false); caseRequest?.abort(); caseRequest = null;
  if (explanation && workspace.view === 'company') {
    workspace.homeExpanded = true; workspace.homeRelation = 'explanations'; workspace.homeOrganizationId = row.organization.id;
    renderDashboard(true);
  }
  dashboard.context = { ...context, organizationId: row?.organization.id, explanation,
    caseBasis: explanation ? dashboard.snapshot.basis : null };
  $('dashboardCaseSource').open = Boolean(explanation);
  showWorkspace();
  setWorkspaceSurface('chat', true);
  return true;
}

/**
 * 대시보드에서 선택한 수락 소명의 사유와 항목 단위 차이를 대화 옆에 표시한다.
 * Args: context(현재 항목의 맥락 또는 null). Returns: 없음. Raises: 없음.
 * Side Effects: 사유·원문 조회 버튼·금액 표시를 갱신한다.
 */
function renderDashboardCase(context) {
  const card = context?.explanation;
  $('dashboardCaseSource').hidden = !card;
  $('dashboardFollowups').hidden = !card;
  syncCaseFollowups();
  text('dashboardChatType', card ? '수락 소명' : context?.home ? '선택한 손익 관계' : context ? '선택 항목' : 'P&L Agent');
  if (!card) return;
  const basis = context.caseBasis;
  text('dashboardCaseItem', card.item || '수락 소명');
  text('dashboardCasePeriod', basis ? `${basis.year}년 ${basis.month}월 · ${basis.label || basis.id} · 계획 대비` : '조회 기준 미확인');
  $('dashboardCaseSource').dataset.focusTitle = context.label || '수락 소명 원문';
  const gap = exactWon(card.gapWon, true);
  text('dashboardCaseAmount', gap === '—' ? '보고 항목 차이 미제공' : `보고 항목 차이 ${gap}원`);
  text('dashboardCaseReason', context.caseOriginal || card.reason || '확인된 수락 원문이 없습니다.');
  $('dashboardCaseRead').hidden = Boolean(context.caseOriginal);
  $('dashboardCaseRead').disabled = Boolean(caseRequest);
  text('dashboardCaseStatus', context.caseError || (caseRequest ? '원문을 확인하는 중…'
    : context.caseOriginal ? '같은 확정본에서 다시 확인한 수락 원문' : card.reasonTruncated ? '일부 발췌 · 원문 재확인으로 전체 보기' : card.reason ? '조회 범위에서 확인한 수락 원문' : '원문 확인 필요'));
}

/**
 * 선택한 소명의 원문을 다른 항목과 섞지 않고 확인한다.
 * Args: 없음. Returns: 없음. Raises: 없음. 오류는 해당 소명 옆에 표시한다.
 * Side Effects: 기존 업무 조회 HTTP와 현재 소명 내용 갱신. 모델 호출 없음.
 */
async function loadDashboardCase() {
  const context = dashboard.context, card = context?.explanation, basis = context?.caseBasis;
  if (!card || !basis || caseRequest) return;
  const epoch = state.epoch, actorId = state.actor?.id;
  if (!currentCaseContext(context, epoch, actorId)) return;
  const controller = new AbortController();
  caseRequest = controller; context.caseError = '';
  renderDashboardCase(context);
  try {
    const params = new URLSearchParams({ year: String(basis.year), masterId: String(basis.id), organizationId: context.organizationId });
    const result = await request(`/api/dashboard/explanations/${encodeURIComponent(card.explanationId)}?${params}`, { signal: controller.signal });
    if (!currentCaseContext(context, epoch, actorId) || caseRequest !== controller) return;
    if (result.masterId !== basis.id || result.year !== basis.year || result.month !== basis.month
      || result.organizationId !== context.organizationId || result.explanationId !== card.explanationId
      || result.comparison !== card.comparison || typeof result.reason !== 'string' || !result.reason.trim()) {
      throw new Error('선택한 비교와 소명의 원문을 확인하지 못했습니다.');
    }
    context.caseOriginal = result.reason;
  } catch (error) {
    if (!currentCaseContext(context, epoch, actorId) || caseRequest !== controller) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    context.caseError = error.message || '소명 원문을 읽지 못했습니다.';
  } finally {
    if (caseRequest === controller) {
      caseRequest = null;
      if (dashboard.view === 'dashboard' && currentCaseContext(context, epoch, actorId)) renderDashboardCase(context);
    }
  }
}

/**
 * 선택 소명 요청이 시작한 계정·화면 문맥·확정 기준에 여전히 속하는지 확인한다.
 * Args: context(요청 당시 소명 문맥), epoch(요청 당시 세션 세대), actorId(요청 계정 ID).
 * Returns: 같은 계정·문맥·기준을 유지하면 true. Raises: 없음.
 * Side Effects: 없음. 기준 전환이나 늦은 응답으로 다른 소명의 원문을 채우지 않는다.
 */
function currentCaseContext(context, epoch, actorId) {
  const basis = context?.caseBasis, selected = state.bases.find(item => String(item.id) === $('basisSelect').value);
  return Boolean(actorId && state.actor?.id === actorId && state.epoch === epoch && dashboard.context === context
    && basis && selected && String(basis.id) === String(selected.id) && basis.year === selected.year
    && basis.month === selected.month && state.year === basis.year);
}

/**
 * 선택 소명의 현재 계정·기준과 원문 조회 상태로 후속 검토 버튼을 잠근다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 후속 버튼의 disabled만 변경한다. 이전 대시보드 조회 실패로 검증된 새 원문을 막지 않는다.
 */
function syncCaseFollowups() {
  const context = dashboard.context;
  const locked = state.busy || Boolean(state.run) || Boolean(caseRequest) || Boolean(context?.caseError)
    || !context?.explanation || !currentCaseContext(context, state.epoch, state.actor?.id);
  for (const node of document.querySelectorAll('[data-followup-prompt]')) node.disabled = locked;
}

/**
 * 조회·대화·초안 동작의 진행 상태를 화면 제어에 반영한다.
 * Args: busy(진행 중 여부). Returns: 없음. Raises: 없음.
 * Side Effects: 버튼과 입력의 disabled·aria-busy 갱신.
 */
function setBusy(busy) {
  state.busy = busy;
  syncHomeNavigation();
  const locked = busy || Boolean(state.run);
  $('workGrid').setAttribute('aria-busy', String(locked));
  $('newChat').hidden = !state.analysis; $('newChat').disabled = locked;
  $('closeDashboardChat').disabled = locked;
  $('retryRun').hidden = !state.run?.paused; $('retryRun').disabled = busy;
  $('refreshAnalysis').hidden = !state.analysis; $('refreshAnalysis').disabled = locked;
  for (const id of ['accountBtn', 'historyBtn', 'reportMode', 'templateSelect', 'moreTemplates', 'reloadTemplates']) $(id).disabled = locked;
  $('previewTemplate').disabled = locked || !$('templateSelect').value;
  $('downloadTemplate').disabled = locked || !state.templatePreview;
  $('printReport').disabled = locked || ($('reportMode').value === 'template' ? !state.templatePreview : !['MONTHLY_REPORT', 'WORKFORCE_REPORT'].includes(state.report?.kind));
  for (const id of ['basisSelect', 'yearSelect', 'refreshBasis']) $(id).disabled = locked || !state.actor;
  for (const node of document.querySelectorAll('[data-agent-action]')) node.disabled = locked || !state.analysis;
  for (const node of document.querySelectorAll('[data-pnl-result-open]')) node.disabled = locked;
  for (const node of document.querySelectorAll('[data-workforce-entry],[data-workforce-example-step]')) node.disabled = locked;
  for (const node of document.querySelectorAll('[data-workforce-allocation-control]')) node.disabled = locked || Boolean(workspace.previousResult);
  for (const node of document.querySelectorAll('[data-pnl-answer-case],[data-report-case],[data-report-followup]')) node.disabled = locked || Boolean(node.closest('.archive-snapshot'));
  for (const node of document.querySelectorAll('[data-dashboard-topic],[data-dashboard-metric]')) node.disabled = locked || dashboard.status !== 'ready';
  syncCaseFollowups();
  for (const node of document.querySelectorAll('[data-timeline-master],#timelineOrganization')) node.disabled = locked || timeline.status !== 'ready';
  for (const node of document.querySelectorAll('[data-pnl-relation],[data-pnl-organization],[data-pnl-ask],[data-pnl-open]')) node.disabled = locked || !currentPnlHomeSnapshot();
  for (const node of document.querySelectorAll('[data-workspace-view],[data-workforce-action],[data-workforce-field],[data-workforce-profit-scenario],[data-workforce-show-profit],[data-workforce-clear-profit],[data-workforce-compose-open],[data-workforce-month],[data-workforce-select-scenario],[data-workforce-duplicate-scenario],[data-workforce-reference-scenario],[data-workforce-open-report],[data-workforce-edit-setting],[data-workforce-clear-constraint],[data-workforce-chat],[data-workforce-prompt],#workforceForm button[type="submit"]')) {
    const scenario = workspace.draft.scenarios.find(item => item.id === node.dataset.workforceScenario);
    const exitCost = node.dataset.workforceField === 'annualCostPerPersonWon'
      && scenario?.events.find(item => item.id === node.dataset.workforceEvent)?.type === 'EXIT';
    const limit = node.dataset.workforceAction === 'add-scenario' && workspace.draft.scenarios.length >= 4
      || node.dataset.workforceAction === 'remove-scenario' && workspace.draft.scenarios.length <= 1
      || node.dataset.workforceAction === 'add-event' && scenario?.events.length >= 24
      || node.hasAttribute('data-workforce-duplicate-scenario') && workspace.draft.scenarios.length >= 4;
    const needsResult = node.hasAttribute('data-workforce-open-report') || node.hasAttribute('data-workforce-duplicate-scenario')
      || node.hasAttribute('data-workforce-reference-scenario');
    const selectedId = workspace.profitScenarioId || workspace.result?.scenarios[0]?.id;
    const noReference = node.hasAttribute('data-workforce-reference-scenario')
      && !workspace.result?.scenarios.some(item => item.id !== selectedId);
    const readOnly = Boolean(node.closest('.workforce-executive-export') || node.closest('.archive-snapshot') || node.closest('.workforce-answer-history'));
    node.disabled = locked || exitCost || limit || readOnly || noReference
      || needsResult && (!workspace.result || Boolean(workspace.previousResult));
  }
  const calculateButton = document.querySelector('#workforceForm button[type="submit"]');
  if (calculateButton) {
    calculateButton.textContent = locked ? '계산 중…' : '조건 적용하고 비교';
    if (workspace.draft.baselineMode === 'mock') {
      try { selectedWorkforceBaseline(workspace.draft, workspace.baselineContext); }
      catch { calculateButton.disabled = true; }
    }
  }
  $('workforceForm')?.setAttribute('aria-busy', String(locked));
  renderWorkforceComposer();
  renderIntentWorkspace();
  syncWorkforceAnswer();
  syncWorkforceEditingLocks();
}

/**
 * 대화 입력과 진행 상태를 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 입력 잠금·상태 문구와 조회 결과의 후속 동작 DOM 갱신.
 */
function renderIntentWorkspace() {
  renderWorkforceChat();
  const locked = state.busy || Boolean(state.run);
  const hasConversation = Boolean($('extraMessages').childElementCount || !$('restoredAnswer').hidden);
  const showWelcome = workspace.view === 'company' && !hasConversation && !dashboard.context;
  const context = dashboard.context, contextActions = $('contextActions');
  const hasContextActions = Boolean(context?.question && workspace.view !== 'workforce' && context.relation !== 'workflow');
  contextActions.hidden = !hasContextActions;
  contextActions.innerHTML = hasContextActions ? `<button type="button" data-context-action="analyze"${locked ? ' disabled' : ''}>${context.explanation ? '소명 분석' : context.relation === 'workforce' ? '인력 비교' : '선택 항목 분석'}</button>${context.organizationId && !context.explanation && context.relation !== 'explanations' && context.relation !== 'workforce' ? `<button type="button" data-context-action="explanations"${locked ? ' disabled' : ''}>관련 소명 확인</button>` : ''}` : '';
  renderChatExamples();
  document.body.classList.toggle('has-analysis', Boolean(state.analysis));
  document.body.classList.toggle('has-conversation', hasConversation);
  $('intentTitle').hidden = showWelcome || hasConversation || (dashboard.view === 'dashboard' && Boolean(dashboard.context));
  $('intentInput').disabled = locked; $('intentSubmit').disabled = locked;
  text('intentSubmit', '보내기');
  text('intentStatus', state.run && !state.run.paused ? '조회 중…' : intentState.status);
  const labels = { OPEN_REPORT: '월간 보고 보기', OPEN_DRAFT: '확인 요청·조치 초안', OPEN_EVIDENCE: '판단 근거 확인' };
  $('decisionActions').innerHTML = intentState.actions.filter(action => Object.hasOwn(labels, action)).map(action => `<button type="button" class="btn outline" data-agent-action="${action}"${locked ? ' disabled' : ''}>${labels[action]}</button>`).join('');
  $('decisionActions').hidden = !intentState.actions.length;
}

/**
 * 현재 화면의 검증된 조직과 역할로 실행할 예시를 고른다.
 * Args: 없음. Returns: 업무 질문 목록. Raises: 없음.
 * Side Effects: 현재 선택과 이미 조회한 조직 목록을 읽는다. 업무 조회·가정 변경 없음.
 */
function currentChatExamples() {
  const organizationId = workspace.view === 'workforce' ? workspace.draft.profitTarget
    : dashboard.context?.organizationId || (workspace.view === 'company' ? workspace.homeOrganizationId : timeline.organizationId);
  const row = currentPnlHomeSnapshot()?.monthly?.organizations?.find(item => String(item.organization.id) === String(organizationId));
  return chatExamples({ view: workspace.view, relation: dashboard.context?.relation || workspace.homeRelation,
    organizationName: row?.organization.name || '', hasExplanation: Boolean(dashboard.context?.explanation), role: state.actor?.role });
}

/**
 * 업무 예시와 이전 대화 중 하나를 표시하고 현재 기준을 함께 알린다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 예시 DOM·가시성·접근성 속성 갱신. 이전 대화와 입력 초안은 보존한다.
 */
function renderChatExamples() {
  const node = $('chatExamples'), toggle = $('chatExamplesToggle');
  const hasConversation = Boolean($('extraMessages').childElementCount || !$('restoredAnswer').hidden);
  const open = intentState.examplesOpen === true;
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  const disabled = state.busy || Boolean(state.run) || !state.actor || !state.config?.modelConfigured || !basis;
  const basisLabel = basis ? `${basis.year}.${String(basis.month).padStart(2, '0')} · ${basis.label}`
    : state.actor ? '확정 기준본을 선택해 주세요.' : '계정을 연결하면 시작할 수 있습니다.';
  node.hidden = !open;
  node.innerHTML = chatExamplesMarkup({ examples: currentChatExamples(), basisLabel, disabled });
  $('chatEmpty').hidden = hasConversation || Boolean(state.run);
  for (const button of document.querySelectorAll('[data-chat-quick]')) button.disabled = disabled;
  $('workGrid').dataset.chatExamplesOpen = String(open);
  $('chatLog').setAttribute('aria-live', open ? 'off' : 'polite');
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? '대화로 돌아가기' : '업무 예시';
  toggle.disabled = state.busy || Boolean(state.run);
}

/**
 * 업무 예시를 열거나 현재 대화로 돌아간다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 예시 가시성만 변경한다. 입력과 대화 이력은 지우지 않는다.
 */
function toggleChatExamples() {
  if (state.busy || state.run) return;
  intentState.examplesOpen = $('chatExamples').hidden;
  renderIntentWorkspace();
}

/**
 * 선택 시점의 예시 질문을 기존 Agent 도구 실행에 연결한다.
 * Args: id(현재 목록의 예시 ID). Returns: Promise<void>. Raises: 기존 조회·모델 실행 오류.
 * Side Effects: 읽기 Agent 실행과 대화 표시. 입력 초안·업무 상태는 변경하지 않는다.
 */
async function runChatExample(id) {
  if (state.run) return;
  const example = currentChatExamples().find(item => item.id === id);
  if (!example) return;
  intentState.examplesOpen = false;
  const useSelectedExplanation = id === 'explanations' || id === 'checkup' && workspace.view !== 'workforce';
  await runContextAction(example.question, example.question, { preserveWorkspace: false, useSelectedExplanation });
}

/**
 * 사용자 질문을 그대로 보내 Agent 대화를 시작하거나 이어간다.
 * Args: 없음. Returns: 없음. Raises: 입력·로그인·모델 실행 오류.
 * Side Effects: 필요 시 계정/기준 확인, 이후 기존 LangGraph 실행.
 */
async function submitIntent() {
  const raw = $('intentInput').value.trim();
  if (!raw) return;
  if (raw.length > 2000) throw new Error('질문은 2,000자 이내로 입력해 주세요.');
  intentState.pending = raw;
  if (!state.actor) { intentState.status = '계정을 연결한 뒤 입력한 요청을 이어갑니다.'; await openAuth(); return; }
  if ((!state.analysis || state.analysis.mode !== 'PNL_QUERY') && !await createQueryAnalysis()) return;
  intentState.activeRequest = raw; intentState.status = ''; intentState.actions = [];
  const context = dashboard.view === 'dashboard' ? dashboard.context : null;
  const message = contextualQuestion(raw, context);
  const selectedExplanation = context?.explanation
    ? { organizationId: context.organizationId, explanationId: context.explanation.explanationId } : null;
  if (await sendPrompt(message, null, raw, selectedExplanation)) {
    $('intentInput').value = ''; intentState.pending = '';
  }
}

/**
 * 직접 질문 또는 버튼 동작에 현재 선택한 조직·수락 소명을 연결한다.
 * Args: question(요청 원문), context(선택 문맥 또는 null). Returns: Agent 요청 문자열.
 * Raises: 없음. Side Effects: 없음. 입력창·금액·업무 상태를 변경하지 않는다.
 */
function contextualQuestion(question, context) {
  return context ? `${question}\n\n대시보드 선택 문맥: ${JSON.stringify({ label: context.label, relation: context.relation,
    organizationId: context.organizationId, explanationId: context.explanation?.explanationId,
    comparison: context.explanation?.comparison })}. 실제 질문을 우선하세요. 선택 소명을 묻는 경우 해당 소명 ID와 조직 ID의 수락 원문을 조회하세요. 선택 확정본과 기간, 확인된 사실과 확인할 사항을 구분해 주세요.` : question;
}

/**
 * 명시적으로 선택한 분석 버튼을 입력창에 쓰지 않고 바로 조회한다.
 * Args: question(버튼의 실제 요청), label(대화 기록; 기본 요청 원문), options(선택 화면 유지·소명 선택 연결 여부).
 * Returns: Promise<void>. Raises: 로그인·모델·기준·실행 API 오류는 perform에서 표시한다.
 * Side Effects: 필요한 분석 세션과 읽기 Agent 실행만 생성한다. 기존 입력 초안은 보존하며 쓰기 요청은 실행하지 않는다.
 */
async function runContextAction(question, label = question, options = {}) {
  if (state.run || typeof question !== 'string' || !question.trim()) return;
  if (question.length > 2000) throw new Error('요청은 2,000자 이내로 선택해 주세요.');
  setWorkspaceSurface('chat');
  if (!state.actor) { intentState.status = '계정을 연결한 뒤 다시 선택해 주세요.'; await openAuth(); return; }
  if (!state.config?.modelConfigured) throw new Error('Agent 연결을 확인한 뒤 다시 선택해 주세요.');
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  if (!basis) throw new Error('확정 기준본을 선택해 주세요.');
  const context = dashboard.view === 'dashboard' ? dashboard.context : null;
  const useSelectedExplanation = options.useSelectedExplanation !== false && Boolean(context?.explanation);
  if (useSelectedExplanation && (caseRequest || context.caseError || !currentCaseContext(context, state.epoch, state.actor.id))) {
    throw new Error('같은 기준의 수락 원문을 재확인한 뒤 후속 검토를 요청해 주세요.');
  }
  const actorId = state.actor.id, masterId = String(basis.id), year = basis.year;
  let epoch = state.epoch;
  if (!state.analysis || state.analysis.mode !== 'PNL_QUERY' || String(state.analysis.basis?.id) !== masterId
    || state.analysis.basis.year !== year || state.analysis.basis.month !== basis.month) {
    epoch++; await createQueryAnalysis();
  }
  if (state.epoch !== epoch || state.actor?.id !== actorId || $('basisSelect').value !== masterId
    || state.year !== year || dashboard.context !== context) return;
  if (!state.analysis || String(state.analysis.basis.id) !== masterId || state.analysis.basis.year !== year
    || state.analysis.basis.month !== basis.month) throw new Error('선택한 기준의 조회를 준비하지 못했습니다. 다시 선택해 주세요.');
  intentState.activeRequest = label; intentState.status = ''; intentState.actions = [];
  const selectedExplanation = useSelectedExplanation ? { organizationId: context.organizationId, explanationId: context.explanation.explanationId } : null;
  const questionContext = context && !useSelectedExplanation ? { ...context, explanation: null } : context;
  const preserveWorkspace = options.preserveWorkspace ?? (workspace.view !== 'workforce' && context?.relation !== 'workforce');
  await sendPrompt(contextualQuestion(question.trim(), questionContext), null, label, selectedExplanation, { preserveWorkspace });
}

/**
 * 목표 금액 없이 선택한 확정 기준에 읽기 전용 Agent 문맥을 만든다.
 * Args: 없음. Returns: Promise<boolean> 현재 선택에 맞는 생성 결과 반영 여부. Raises: 기준 선택·분석 생성·응답 검증 오류.
 * Side Effects: 서버 세션 메모리의 조회 분석 생성과 화면 갱신. 업무 DB 저장 없음.
 */
async function createQueryAnalysis() {
  const masterId = $('basisSelect').value, year = state.year, actorId = state.actor?.id;
  const basis = state.bases.find(item => String(item.id) === masterId && item.year === year);
  if (!/^[1-9][0-9]{0,15}$/.test(masterId)) throw new Error('확정 기준본을 선택해 주세요.');
  if (!basis) throw new Error('현재 연도의 확정 기준본을 다시 선택해 주세요.');
  const epoch = ++state.epoch;
  const result = await request('/api/analyses', { method: 'POST', body: { masterId, year, mode: 'PNL_QUERY' } });
  if (epoch !== state.epoch || state.actor?.id !== actorId || state.year !== year || $('basisSelect').value !== masterId) return false;
  if (String(result?.basis?.id) !== masterId || result.basis.year !== year || result.basis.month !== basis.month) {
    throw new Error('선택한 기준과 다른 분석이 반환됐습니다. 다시 조회해 주세요.');
  }
  renderAnalysis(result, true);
  return true;
}

/**
 * 새 기준에서 이전 보고서·상세·응답을 다시 사용하지 않도록 화면 문맥을 비운다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 폴링 무효화·분석 표시·선택 상세·다운로드 문맥 초기화. 서버 이력은 유지한다.
 */
function clearBasisResult() {
  allocationEdits.clear();
  if (workforceBeforeExample) workspace.draft = workforceBeforeExample.draft;
  workforceBeforeExample = null;
  workforceEntryMode = 'start';
  invalidateWorkflow(); invalidateRequestCenter(); workspace.homeExpanded = false;
  setWorkspaceSurface(workspace.surface);
  workspace.homeRelation = 'company'; workspace.homeOrganizationId = '';
  workspace.selectedMonth = 0;
  invalidateWorkforceResult();
  state.epoch++; clearTimeout(pollTimer); state.run = null; state.analysis = null;
  state.report = null; state.draft = ''; state.draftRevision = null; state.templatePreview = null;
  resetRequestDraft();
  monthlyState.selected = ''; monthlyState.evidenceId = '';
  caseRequest?.abort(); caseRequest = null;
  dashboard.context = null;
  dashboard.organizationMetric = 'actual';
  showWorkspace();
  intentState.activeRequest = ''; intentState.actions = []; intentState.status = '';
  for (const id of ['sourceDialog', 'reportDialog', 'requestDialog']) $(id).close();
  for (const id of ['sourceBody', 'reportContent']) $(id).replaceChildren();
  renderEmpty();
}

/**
 * 같은 실행의 월간 비교와 선택 조직 상세를 기존 보고서 최상단에 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 보고서 DOM과 선택 ID만 갱신. 조직 정렬·계산·추가 조회는 하지 않는다.
 */
function renderMonthlyPnl() {
  const report = monthlyPnlReport(state.analysis);
  if (monthlyState.evidenceId !== report?.evidenceId) {
    monthlyState.evidenceId = report?.evidenceId || '';
    monthlyState.selected = report?.worstRow?.organization.id || '';
    $('agentAnswerDetails').open = false;
    $('agentExplanation').open = false;
  }
  $('agentAnswerDetails').hidden = !report;
  $('monthlyPnlReport').hidden = !report;
  $('monthlyPnlReport').innerHTML = monthlyPnlMarkup(report, monthlyState.selected);
  const explanation = report && state.analysis.answer;
  $('agentExplanation').hidden = !explanation;
  text('agentExplanationText', explanation);
}

/**
 * 복원 응답에 실제로 확인 가능한 본문과 근거만 연결한다.
 * Args: analysis(복원된 분석 또는 초기 상태의 null).
 * Returns: 없음. Raises: 없음.
 * Side Effects: 대화 DOM을 초기화하고 최근 응답을 표시한다. 이전 질문을 합성하지 않는다.
 */
function restoreConversation(analysis) {
  intentState.examplesOpen = false;
  workforceAnswer = null;
  pnlResults.clear(); openPnlResultId = ''; pnlResultReturnFocus = null;
  $('pnlResultDialog').close(); $('pnlResultContent').innerHTML = '';
  const monthly = monthlyPnlReport(analysis);
  const answerReport = pnlAnswerReport(analysis);
  const answer = analysis?.answer || monthlyPnlAnswer(monthly);
  const ids = [...new Set([...(analysis?.answerEvidenceIds || []), ...(answerReport ? [answerReport.evidenceId] : [])])];
  $('extraMessages').replaceChildren();
  $('restoredAnswer').hidden = !answer;
  const result = registerPnlResult(answerReport, explanationAnswerReport(analysis), answer, analysis);
  $('initialAnswer').innerHTML = result?.markup || agentAnswerMarkup(answer);
  $('restoredSources').hidden = !ids.length;
  $('restoredSources').dataset.answerSources = ids.join(',');
  renderTrace([]);
}

/**
 * 현재 손익 조회의 답변과 월간 비교를 오른쪽 대화에 표시한다.
 * Args: analysis(PNL_QUERY 분석), resetConversation(대화 복원 여부).
 * Returns: 없음. Raises: 없음. Side Effects: 대화·근거·입력과 현재 자료로 열 수 있는 보고·초안 버튼 복원.
 */
function renderQueryAnalysis(analysis, resetConversation) {
  if (resetConversation) {
    restoreConversation(analysis);
    intentState.actions = [];
    if (monthlyPnlReport(analysis) || templateSelectionUpdate(analysis, '')) intentState.actions.push('OPEN_REPORT');
    const followup = analysis.evidence.find(item => item.id === analysis.followupEvidenceId && item.tool === 'prepare_followup');
    if (followup && ['id', 'year', 'month'].every(key => followup.data?.basis?.[key] === analysis.basis[key])
      && followupMarkup(followup.data)) intentState.actions.push('OPEN_DRAFT');
    if (analysis.evidence.length) intentState.actions.push('OPEN_EVIDENCE');
  }
  renderMonthlyPnl();
  $('connectionPanel').hidden = true;
  if ($('sourceDialog').open) renderSources();
  showWorkspace(); setBusy(state.busy);
}

/**
 * 상태와 오류를 연결 영역에 표시한다.
 * Args: message(문구), tone(info/error/success), title(제목).
 * Returns: 없음. Raises: 없음. Side Effects: 연결 패널 표시 갱신.
 */
function connection(message, tone = 'info', title = '업무 데이터에 연결하세요') {
  text('connectionTitle', title);
  text('connectionMessage', message);
  $('connectionPanel').dataset.tone = tone;
  $('connectionPanel').hidden = tone === 'success' || title === '업무 데이터에 연결하세요';
  $('connectBtn').hidden = Boolean(state.actor);
  $('retryConnection').hidden = Boolean(state.config);
}

/**
 * 사용자에게 짧은 처리 상태를 알린다.
 * Args: message(문구). Returns: 없음. Raises: 없음.
 * Side Effects: 토스트 표시와 타이머 교체.
 */
function toast(message) {
  text('toast', message); $('toast').classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 4000);
}

/**
 * 노출 시간이 지난 토스트를 숨긴다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 토스트 DOM 클래스 갱신.
 */
function hideToast() { $('toast').classList.remove('show'); }

/**
 * 대화상자를 표시한다.
 * Args: id(dialog ID). Returns: 없음. Raises: DOM 사용 불가 시 브라우저 오류.
 * Side Effects: 모달 열기와 배경 스크롤 잠금.
 */
function openDialog(id) { if (!$(id).open) $(id).showModal(); document.body.classList.add('no-scroll'); }

/**
 * 열린 모달이 없으면 배경 스크롤 잠금을 해제한다.
 * Args: event(dialog close 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: body 스크롤 잠금 클래스 갱신.
 */
function syncDialogScroll(event) {
  if (!document.querySelector('dialog[open]')) document.body.classList.remove('no-scroll');
  if (event.target.id === 'pnlResultDialog' && !event.target.open) {
    const target = pnlResultReturnFocus;
    openPnlResultId = ''; pnlResultReturnFocus = null;
    $('pnlResultContent').innerHTML = '';
    if (target?.isConnected !== false && !target?.disabled && !document.querySelector('dialog[open]')) {
      target?.focus({ preventScroll: true });
    }
  }
}

/**
 * 비동기 사용자 작업의 중복 실행과 오류를 관리한다.
 * Args: action(실행 함수), arguments_(선택 입력 목록). Returns: 작업 결과 또는 null.
 * Raises: 없음. Side Effects: API 실행, 오류 표시 및 잠금 복구.
 */
async function perform(action, ...arguments_) {
  if (state.busy) return null;
  setBusy(true);
  try { return await action(...arguments_); }
  catch (error) {
    if (error.status === 401) {
      clearAnalysisSession();
      connection('세션이 만료되었습니다. 업무 계정을 다시 연결해 주세요.', 'error', '계정 연결이 필요해요');
      text('accountBtn', '다시 로그인');
    } else if (error.status === 409 && state.analysis && !state.run) {
      try { await refreshAnalysis(); } catch { /* 최신 조회 실패 시 기존 입력과 오류를 보존한다. */ }
      connection(`${error.message} 최신 분석을 확인한 뒤 입력을 다시 적용해 주세요.`, 'info', '다른 실행으로 검토 버전이 바뀌었어요');
    } else connection(error.message, 'error', '요청을 완료하지 못했어요');
    if ($('reportDialog').open) text('reportError', error.message);
    if ($('authDialog').open) text('authError', error.message);
    toast(error.message);
    return null;
  } finally { if (!state.run || !['QUEUED', 'RUNNING'].includes(state.run.status)) setBusy(false); }
}

/**
 * 독립 서버 설정과 기존 세션을 확인한다.
 * Args: 없음. Returns: 없음. Raises: API·응답 검증 오류.
 * Side Effects: 서버 조회, 초기 화면과 로그인 상태 표시.
 */
async function bootstrap() {
  state.config = await request('/api/config');
  state.year = Number(state.config.year) || new Date().getFullYear();
  text('connectionStatus', state.config.modelConfigured ? '연결됨' : '모델 설정 필요');
  const session = await request('/api/auth/session');
  state.actor = session.authenticated ? session.actor : await linkMainSession();
  renderAccount();
  $('retryConnection').hidden = true;
  if (state.actor) { await loadBases(); await restoreRecentAnalysis(); }
  else if (state.config.modelConfigured) $('connectionPanel').hidden = true;
  else connection('서버에 모델 API 키를 설정해야 질문을 보낼 수 있습니다.', 'info', '모델 설정 필요');
  if (dashboard.view === 'dashboard') void loadDashboard();
}

/**
 * 현재 계정과 서버 설정을 헤더에 반영한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 계정 관련 DOM 갱신.
 */
function renderAccount() {
  text('accountBtn', state.actor?.name || '계정 연결');
  $('logoutBtn').hidden = !state.actor;
  $('authUser').hidden = !state.actor;
  text('authUser', state.actor ? `${state.actor.name} (${{ EXECUTIVE: '경영진', PLANNER: '경영기획팀', ORG: '조직 담당자' }[state.actor.role] || '업무 계정'})` : '');
  text('authInfo', state.config ? '업무 계정 연결됨' : '서버 연결 정보를 확인하지 못했습니다.');
}

/**
 * 같은 탭에서 셀장고의 일반 로그인으로 이동할 수 있게 한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 계정 연결 모달의 안내와 이동 버튼만 표시한다.
 */
function showPlatformLogin() {
  $('reloadAccounts').hidden = true;
  $('authPlatformLogin').hidden = false;
  text('authError', '');
  text('authInfo', '셀장고에서 업무 계정으로 로그인한 뒤 P&L Agent를 다시 열어 주세요.');
}

/**
 * 개발 계정 선택에 사용할 기존 업무 API 목록을 조회한다.
 * Args: 없음. Returns: 없음. Raises: 계정 API 오류.
 * Side Effects: 계정 목록 또는 일반 로그인 안내를 표시한다.
 */
async function loadAccounts() {
  $('reloadAccounts').disabled = true;
  text('authError', ''); $('accountList').replaceChildren();
  try {
    const accounts = await request('/api/auth/accounts');
    if (!Array.isArray(accounts)) throw new Error('계정 목록의 형식이 올바르지 않습니다.');
    for (const account of accounts) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'account-choice'; button.dataset.email = account.email;
      const strong = document.createElement('strong'); strong.textContent = account.name || '업무 계정';
      const hint = document.createElement('span'); hint.textContent = account.hint || account.role || '';
      button.append(strong, hint); $('accountList').append(button);
    }
    if (!accounts.length) text('authError', '사용 가능한 업무 계정이 없습니다.');
  } catch (error) {
    if ([403, 404].includes(error.status)) showPlatformLogin();
    else text('authError', error.message);
  } finally { $('reloadAccounts').disabled = false; }
}

/**
 * 연결 계정, 일반 로그인 또는 로컬 개발 계정 선택을 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 모달 표시와 로컬 계정 조회.
 */
async function openAuth() {
  if (!state.config) { await perform(bootstrap); if (!state.config) return; }
  renderAccount(); openDialog('authDialog');
  $('reloadAccounts').hidden = true; $('authPlatformLogin').hidden = true;
  $('accountList').replaceChildren(); text('authError', '');
  if (state.actor) return;
  if (state.config.devLogin && state.config.businessUrl?.startsWith('http://')) {
    $('reloadAccounts').hidden = false;
    await loadAccounts();
  } else {
    showPlatformLogin();
  }
}

const MAIN_SESSION_KEY = 'management-session-v1';

/**
 * 같은 도메인 본 서비스가 이 탭에 저장한 로그인 토큰을 읽는다(형식·만료 확인).
 * Args: storage 세션 저장소(기본 sessionStorage). Returns: 토큰 또는 null. Raises: 없음. Side Effects: 읽기만.
 */
function mainServiceToken(storage = globalThis.sessionStorage) {
  try {
    const value = JSON.parse(storage?.getItem(MAIN_SESSION_KEY) || 'null');
    if (typeof value?.token === 'string' && /^[A-Za-z0-9_.-]{1,4096}$/.test(value.token) && Date.parse(value.expiresAt) > Date.now()) return value.token;
  } catch { /* 저장소 접근 불가·형식 오류는 연결하지 않음으로 처리 */ }
  return null;
}

/**
 * 본 서비스 토큰으로 서버 세션을 만든다. 토큰은 서버에만 보내고 이 앱 저장소에 쓰지 않는다.
 * Args: 없음. Returns: 연결한 사용자 또는 null. Raises: 없음(실패하면 계정 연결 안내로 넘어감).
 * Side Effects: POST api/auth/token.
 */
async function linkMainSession() {
  const token = mainServiceToken();
  if (!token) return null;
  try { return (await request('/api/auth/token', { method: 'POST', body: { token } })).actor || null; }
  catch { return null; }
}

/**
 * 선택한 계정으로 업무 세션을 연결한다.
 * Args: email(기존 계정 이메일). Returns: 없음. Raises: 로그인·기준본 API 오류.
 * Side Effects: HttpOnly 세션 생성, 화면 상태와 기준본 갱신.
 */
async function login(email) {
  const result = await request('/api/auth/login', { method: 'POST', body: { email } });
  const pending = intentState.pending;
  const context = dashboard.context;
  clearAnalysisSession();
  state.actor = result.actor; text('authError', ''); $('authDialog').close(); renderAccount(); await loadBases();
  if (pending) {
    dashboard.context = context;
    showWorkspace();
    intentState.pending = pending; $('intentInput').value = pending; await submitIntent();
  }
}

/**
 * 계정 변경·만료 시 이전 사용자의 대화와 초안을 모두 비운다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 메모리·모달·선택 문맥을 초기화하고 로그인 전 대시보드를 표시한다.
 */
function clearAnalysisSession() {
  allocationEdits.clear();
  workforceBeforeExample = null;
  workforceEntryMode = 'start';
  workforceAnswer = null;
  archive.error = ''; archive.selectedId = ''; text('historyBtn', '기록');
  invalidateWorkflow(); invalidateRequestCenter(); workspace.homeExpanded = false;
  setWorkspaceSurface('dashboard');
  const busy = state.busy;
  workforceBaselineRequest?.abort(); workforceBaselineRequest = null; workforceBaselineKey = '';
  workspace.baselineContext = { status: 'idle', catalog: null, error: '' };
  workspace.focus = 'overview'; workspace.chatFocus = 'overview'; workspace.notice = ''; workspace.editor = null; workspace.eventId = ''; workspace.selectedMonth = 0;
  workspace.view = 'company'; workspace.homeRelation = 'company'; workspace.homeOrganizationId = ''; workspace.selectionKey = ''; workspace.draft = initialWorkforceDraft(); workspace.referenceScenarioId = ''; workspace.profitContextInitialized = false; invalidateWorkforceResult();
  resetRequestDraft(); state.epoch++; clearTimeout(pollTimer);
  state.run = null; state.actor = null; state.analysis = null; state.report = null; state.bases = []; state.history = [];
  state.year = Number(state.config?.year) || new Date().getFullYear();
  state.templates = []; state.templateCursor = null; state.templatePreview = null;
  state.reportModePreference = 'decision'; state.templateChoice = null; state.templateSuggestionKey = ''; state.pendingTemplateSelection = null;
  monthlyState.selected = ''; monthlyState.evidenceId = ''; sourceEvidenceIds = null;
  caseRequest?.abort(); caseRequest = null; dashboard.context = null;
  intentState.pending = ''; intentState.activeRequest = ''; intentState.status = ''; intentState.actions = []; $('intentInput').value = '';
  for (const id of ['sourceDialog', 'reportDialog', 'requestDialog', 'historyDialog']) $(id).close();
  for (const id of ['sourceBody', 'reportContent', 'historyBody']) $(id).replaceChildren();
  $('templateSelect').replaceChildren(new Option('보고서 틀 선택', '')); $('reportMode').value = 'decision';
  $('basisSelect').replaceChildren(new Option('계정 연결 필요', '')); $('yearSelect').replaceChildren(new Option('조회 전', ''));
  renderAccount(); renderEmpty(); setBusy(busy); void loadDashboard(); void loadTimeline();
}

/**
 * 현재 독립 앱의 로그인 세션을 해제한다.
 * Args: 없음. Returns: 없음. Raises: 로그아웃 API 오류.
 * Side Effects: 서버 세션 삭제와 탭 메모리 초기화. 업무 데이터는 변경하지 않는다.
 */
async function logout() {
  await request('/api/auth/session', { method: 'DELETE' });
  clearAnalysisSession();
  $('authDialog').close(); connection('계정 연결을 해제했습니다. 이 세션의 임시 검토 기록도 종료되었습니다.');
}

/**
 * 선택 연도의 확정 기준본 목록을 불러온다.
 * Args: refresh(현재 대시보드 요약도 다시 가져올지). Returns: 없음. Raises: 기준본 API 오류.
 * Side Effects: 기준본 선택 화면 갱신. 서버가 지정한 날짜 기준 기본값만 자동 제안한다.
 */
async function loadBases(refresh = false) {
  const result = await request(`/api/bases?year=${encodeURIComponent(state.year)}`);
  if (!Array.isArray(result.items)) throw new Error('확정 기준본 목록 형식이 올바르지 않습니다.');
  const current = $('basisSelect').value;
  const preferredId = state.analysis?.basis.year === state.year ? state.analysis.basis.id
    : result.items.some(item => String(item.id) === current) ? current : result.defaultId;
  if (current && String(preferredId ?? '') !== current && hasPendingAllocationEdit()) return;
  state.bases = result.items;
  $('yearSelect').replaceChildren();
  const currentYear = Number(state.config.year) || new Date().getFullYear();
  for (let year = currentYear + 1; year >= currentYear - 5; year--) {
    const option = new Option(String(year), String(year), false, year === state.year); $('yearSelect').add(option);
  }
  $('basisSelect').replaceChildren();
  $('basisSelect').add(new Option('확정 기준본을 선택하세요', ''));
  for (const basis of state.bases) $('basisSelect').add(new Option(`${basis.label} · ${basis.month}월`, String(basis.id)));
  if (preferredId !== null && preferredId !== undefined) $('basisSelect').value = String(preferredId);
  if (!$('basisSelect').value) $('basisSelect').value = '';
  if (!state.bases.length) {
    $('basisSelect').add(new Option('확정 기준본 없음', ''));
    connection(`${state.year}년의 확정 기준본이 없습니다. 다른 연도를 선택해 주세요.`, 'info', '확정 자료가 필요해요');
  } else if (state.analysis) {
    connection('현재 분석은 선택 당시 기준본에 고정되어 있습니다. 다른 기준본은 새 검토로 시작합니다.', 'success', '분석 기준본이 고정됐어요');
  } else if (!state.config.modelConfigured) connection('서버에 모델 API 키를 설정해야 질문을 보낼 수 있습니다.', 'info', '모델 설정 필요');
  else $('connectionPanel').hidden = true;
  if (!state.analysis) text('basisCaption', `${state.year}년 · 전사 기준 · ${$('basisSelect').selectedOptions[0]?.textContent || '확정 기준본 선택 필요'}`);
  renderIntentWorkspace();
  showWorkspace(); void loadDashboard(refresh); void loadTimeline(refresh);
}

/**
 * 서버에서 복원한 현재 분석의 고정 기준으로 선택기를 맞춘다.
 * Args: 없음. Returns: 없음. Raises: 기준본 조회 오류.
 * Side Effects: 연도·기준본 선택기 갱신. 현재 분석은 변경하지 않는다.
 */
async function restoreAnalysisBasis() {
  if (!state.analysis) return;
  if (state.year !== state.analysis.basis.year) { state.year = state.analysis.basis.year; await loadBases(); }
  else {
    $('basisSelect').value = String(state.analysis.basis.id);
    showWorkspace(); void loadDashboard();
  }
}

/**
 * 충돌하거나 다른 화면에서 갱신된 현재 분석을 서버에서 다시 읽는다.
 * Args: 없음. Returns: 없음. Raises: 최신 분석 조회 오류.
 * Side Effects: 문서·초안 캐시와 화면을 최신 revision으로 갱신한다.
 */
async function refreshAnalysis() {
  if (!state.analysis) return;
  const result = await request(`/api/analyses/${encodeURIComponent(state.analysis.id)}`);
  state.report = null; state.draft = ''; state.draftRevision = null;
  state.templatePreview = null;
  if ($('reportDialog').open) $('reportContent').innerHTML = '<p class="empty-state">분석 버전이 갱신되었습니다. 검토서를 다시 열거나 저장 틀을 다시 미리봐 주세요.</p>';
  renderAnalysis(result); await restoreAnalysisBasis();
  if (result.activeRun?.id) await restoreAnalysisRun(result.activeRun.id);
}

/**
 * 선택 기준을 유지하면서 조회 전 대화 상태를 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 대화·월간 비교 DOM 초기화. 대시보드는 계속 표시한다.
 */
function renderEmpty() {
  restoreConversation(null); renderMonthlyPnl(); showWorkspace();
}

/**
 * 손익 조회 분석만 현재 대시보드 대화에 반영한다.
 * Args: result(서버 분석), resetConversation(대화 복원 여부).
 * Returns: 없음. Raises: Error 손익 조회가 아닌 분석 또는 잘못된 응답.
 * Side Effects: 현재 분석·보고서 선택·대화 표시 갱신.
 */
function renderAnalysis(result, resetConversation = false) {
  const analysis = validateAnalysis(result);
  if (analysis.mode !== 'PNL_QUERY') throw new Error('손익 관제에서 시작한 조회 기록을 선택해 주세요.');
  if (state.analysis?.id !== analysis.id) {
    resetRequestDraft(); state.templateSuggestionKey = ''; state.pendingTemplateSelection = null;
    state.templateChoice = null; state.reportModePreference = 'decision';
    intentState.actions = []; intentState.activeRequest = ''; intentState.status = '';
  }
  state.analysis = analysis;
  const selected = templateSelectionUpdate(analysis, state.templateSuggestionKey);
  if (selected) { state.templateSuggestionKey = selected.key; state.pendingTemplateSelection = selected.selection; }
  renderQueryAnalysis(analysis, resetConversation);
}

/**
 * 실제 실행에서 반환된 도구 관찰 상태를 표시한다.
 * Args: trace(실행 기록 배열).
 * Returns: 없음. Raises: 없음. Side Effects: Agent 실행 영역 갱신.
 */
function renderTrace(trace) {
  $('agentRun').hidden = !trace.length;
  if (!trace.length) $('agentRun').open = false;
  text('runLabel', '최근 조회 과정');
  let html = '';
  for (const step of trace) {
    const status = String(step.status || '');
    html += `<div class="run-step" data-state="${['FAILED', 'ERROR'].includes(status) ? 'error' : 'info'}"><span>${esc(step.label || step.tool || 'Agent 실행')}</span><span>${esc(status)}</span></div>`;
  }
  $('runSteps').innerHTML = html || '<p class="muted">실제로 실행한 도구·조회·검증 결과를 표시합니다.</p>';
}

/**
 * 답변에 인용된 손익·소명만 해당 대화의 보고서로 기억한다.
 * Args: monthly/explanations(검증된 근거), content(해석), analysis(답변 당시 분석).
 * Returns: 보고서 ID와 채팅 요약 HTML 또는 null.
 * Raises: 없음. Side Effects: 현재 대화의 메모리 결과만 추가한다.
 */
function registerPnlResult(monthly, explanations, content, analysis = state.analysis) {
  if (!state.actor || !analysis) return null;
  const id = String(++pnlResultSequence);
  const markup = pnlResultReceiptMarkup(monthly, explanations, id);
  if (!markup) return null;
  pnlResults.set(id, { monthly, explanations, content, basis: { ...analysis.basis },
    actorId: state.actor.id, analysisId: analysis.id, epoch: state.epoch });
  return { id, markup };
}

/**
 * 현재 대화·확정본에 속한 보고서를 저장 당시 근거로 연다.
 * Args: id(결과 ID), opener(닫은 뒤 초점을 돌려줄 버튼).
 * Returns: 보고서 표시 여부. Raises: 없음.
 * Side Effects: 모달·스크롤·초점만 변경한다. 재조회나 모델 실행 없음.
 */
function openPnlResult(id, opener = null) {
  const result = pnlResults.get(id);
  if (!result || result.actorId !== state.actor?.id || result.epoch !== state.epoch
    || result.analysisId !== state.analysis?.id || ['id', 'year', 'month'].some(key => result.basis[key] !== state.analysis.basis[key])
    || String(result.basis.id) !== $('basisSelect').value || result.basis.year !== state.year) return false;
  const markup = pnlResultReportMarkup(result.monthly, result.explanations, result.content);
  if (!markup) return false;
  panelFocus?.close(false);
  openPnlResultId = id; pnlResultReturnFocus = opener || $('intentInput');
  text('pnlResultTitle', result.monthly ? '월간 손익 분석' : '소명 검토');
  const body = $('pnlResultContent');
  body.innerHTML = markup;
  openDialog('pnlResultDialog');
  body.scrollTop = 0;
  $('pnlResultTitle').focus({ preventScroll: true });
  return true;
}

/**
 * 대화에 검증된 손익 보고서 요약 또는 안전한 텍스트 답변을 추가한다.
 * Args: role(user/agent/system), content(내용), actions(허용 후속 동작), evidenceIds(해당 답변의 실제 근거), summary(실제 적용한 인력 동작 안내), answerReport(검증한 월간 손익), explanationReport(검증한 수락 소명 또는 null), workforceResponse(현재 실행의 인력 조건·계산 상태).
 * Returns: 생성된 대화 블록. Raises: 없음.
 * Side Effects: 대화 DOM과 스크롤 갱신. 본문의 금액을 반올림하지 않는다.
 */
function addMessage(role, content, actions = [], evidenceIds = [], summary = '', answerReport = null, explanationReport = null, workforceResponse = null) {
  const block = document.createElement('div'); block.className = 'message-block new-message';
  if (role !== 'user') { const speaker = document.createElement('div'); speaker.className = 'speaker'; speaker.textContent = role === 'system' ? '검토 기준 변경' : 'P&L Agent'; block.append(speaker); }
  const body = document.createElement('div'); body.className = role === 'user' ? 'user-bubble' : 'agent-message';
  const result = role === 'agent' && !workforceResponse && !summary ? registerPnlResult(answerReport, explanationReport, content) : null;
  if (result) block.dataset.pnlResultId = result.id;
  if (role === 'user') body.textContent = content;
  else body.innerHTML = workforceResponse ? workforceAnswerMarkup(workforceResponse) : summary ? `<div class="agent-answer"><p>${esc(summary)}</p><details><summary>변경 설명</summary>${agentAnswerMarkup(content, { brief: false })}</details></div>`
    : result?.markup || agentAnswerMarkup(content);
  block.append(body);
  const labels = { OPEN_REPORT: '검토서 보기', OPEN_DRAFT: '확인 요청·조치 초안' };
  if (evidenceIds.length) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'chat-action';
    button.dataset.answerSources = evidenceIds.join(','); button.textContent = '답변 근거'; block.append(button);
  }
  for (const action of new Set(!workforceResponse && Array.isArray(actions) ? actions : [])) {
    if (!Object.hasOwn(labels, action)) continue;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'chat-action'; button.dataset.agentAction = action; button.textContent = labels[action]; block.append(button);
  }
  $('extraMessages').append(block);
  if (workforceResponse) {
    if (workforceAnswer) {
      workforceAnswer.body.className = 'agent-message workforce-answer-message workforce-answer-history';
      workforceAnswer.body.innerHTML = workforceAnswerMarkup({ ...workforceAnswer.snapshot, actionsDisabled: true, notice: '이전 요청의 결과입니다.' });
    }
    workforceAnswer = { body, snapshot: structuredClone(workforceResponse), revision: workspace.revision, epoch: state.epoch,
      actorId: state.actor?.id, analysisId: state.analysis?.id, resultRef: workforceResponse.status === 'ready' ? workspace.result : null };
    syncWorkforceAnswer();
  }
  if (result || workforceResponse) block.scrollIntoView({ behavior: 'auto', block: 'start' });
  else $('chatContent').scrollTop = $('chatContent').scrollHeight;
  return block;
}

/**
 * 최신 인력 답변의 조건·계산 사본을 유지하고 현재 화면과 다르면 후속 버튼을 잠근다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 최신 답변 본문만 갱신한다. 이전 조건의 수치를 현재 계산값으로 바꾸지 않는다.
 */
function syncWorkforceAnswer() {
  if (!workforceAnswer) return;
  const current = workforceAnswer.epoch === state.epoch && workforceAnswer.actorId === state.actor?.id
    && workforceAnswer.analysisId === state.analysis?.id && workforceAnswer.revision === workspace.revision
    && workspace.view === 'workforce' && (workforceAnswer.snapshot.status !== 'ready' || workforceAnswer.resultRef === workspace.result);
  if (current && workforceAnswer.snapshot.status === 'ready' && workspace.result?.scenarios.some(item => item.id === workspace.profitScenarioId)) {
    workforceAnswer.snapshot.selectedScenarioId = workspace.profitScenarioId;
    workforceAnswer.snapshot.selectedMonth = workspace.selectedMonth;
  }
  workforceAnswer.body.className = `agent-message workforce-answer-message${current ? '' : ' workforce-answer-history'}`;
  workforceAnswer.body.innerHTML = workforceAnswerMarkup({ ...workforceAnswer.snapshot,
    detailOpen: Boolean(workforceAnswer.body.querySelector?.('.wfa-calculation-details')?.open),
    actionsDisabled: !current || state.busy || Boolean(state.run) || Boolean(workspace.composerEditor?.dirty || workspace.editor?.dirty),
    ...(!current ? { notice: '이전 조건의 결과입니다. 현재 조건은 미리보기에서 확인하세요.' } : {}) });
}

/**
 * 현재 공유 초안과 검증된 계산 상태를 채팅에 표시할 고정 사본으로 만든다.
 * Args: status(pending/ready/needs-input/error/applied), interpretation(해당 실행의 설명).
 * Returns: 원문 조건·현재 서버 결과와 상태를 가진 렌더러 입력. Raises: 없음.
 * Side Effects: 없음. 이전 미리보기 결과는 사용하지 않고 금액을 계산하지 않는다.
 */
function workforceAnswerSnapshot(status, interpretation = '') {
  return structuredClone({ draft: workspace.draft, result: status === 'ready' ? workspace.result : null,
    baselineContext: workspace.baselineContext, selectedScenarioId: workspace.profitScenarioId || workspace.draft.scenarios[0]?.id || '',
    selectedMonth: workspace.selectedMonth, status, error: workspace.error, notice: workspace.notice, interpretation });
}

/**
 * 자연어 요청을 실제 LangGraph 실행으로 전달한다.
 * Args: message(모델 검토 요청), focusSignalId(선택한 사건 또는 null), displayMessage(선택적 사용자 원문), selectedExplanation(관제에서 선택한 조직·소명 ID), preserveWorkspace(버튼 조회 후 선택 화면 유지 여부).
 * Returns: Promise<boolean> 현재 계정·분석 문맥에 실행을 연결했는지 여부. Raises: 실행 시작 API 오류.
 * Side Effects: 서버 모델 실행과 도구 조회, 사용자 원문과 실행 상태 표시. 늦은 이전 계정·분석 응답은 폐기하며 전달용 지시문은 키워드 요청 기록에 노출하지 않는다.
 */
async function sendPrompt(message, focusSignalId = null, displayMessage = null, selectedExplanation = null, { preserveWorkspace = false } = {}) {
  if (!state.analysis || !message.trim()) return false;
  if (workspace.view === 'workforce' && (workspace.composerEditor?.dirty || workspace.editor?.dirty)) throw new Error('작성 중인 조건을 적용하거나 편집 취소 후 질문해 주세요.');
  if (!state.config.modelConfigured) throw new Error('독립 서버에 모델 API 키가 설정되지 않았습니다. 연결 안내를 확인해 주세요.');
  const analysisId = state.analysis.id, revision = state.analysis.revision, epoch = state.epoch, actorId = state.actor?.id;
  const context = focusSignalId || selectedExplanation ? null : workforceChatContext(workspace, workforceProfitContext());
  const run = await startReview(state.analysis, message.trim(), request, { focusSignalId, selectedExplanation, workforceContext: context, preserveWorkspace });
  if (state.epoch !== epoch || state.actor?.id !== actorId || state.analysis?.id !== analysisId || state.analysis.revision !== revision) return false;
  intentState.examplesOpen = false;
  setWorkspaceSurface('chat');
  addMessage('user', displayMessage ?? message.trim());
  adoptRun({ ...run, question: displayMessage ?? message.trim(), contextual: dashboard.view === 'dashboard' && Boolean(dashboard.context), preserveWorkspace, workforceRequest: Boolean(context) });
  return true;
}

/**
 * 서버 실행 번호를 현재 분석에 묶어 관찰을 시작한다.
 * Args: run(생성된 실행). Returns: 없음. Raises: 없음.
 * Side Effects: 화면 잠금과 폴링 시작. 오래된 문서·초안은 비운다.
 */
function adoptRun(run) {
  state.run = { ...run, analysisId: state.analysis.id, epoch: state.epoch, failures: 0, paused: false };
  state.analysis = { ...state.analysis, monthlyPnlEvidenceId: null }; renderMonthlyPnl();
  state.report = null; state.draft = ''; state.draftRevision = null;
  resetRequestDraft();
  state.templatePreview = null;
  intentState.actions = []; intentState.status = '';
  renderTrace([]); setBusy(true); void pollRun();
}

/**
 * 연결 오류로 멈춘 상태 조회를 같은 실행 번호로 재개한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 폴링 재개. 중복 모델 실행을 만들지 않는다.
 */
function resumeRun() {
  if (!state.run?.paused) return;
  state.run.paused = false; state.run.failures = 0; setBusy(true); void pollRun();
}

/**
 * 백그라운드 실행의 관찰과 최종 분석을 조회한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 주기적 읽기 요청과 화면 갱신. 오래된 분석의 응답은 폐기한다.
 */
async function pollRun() {
  const run = state.run;
  if (!run || run.epoch !== state.epoch || run.analysisId !== state.analysis?.id) return;
  try {
    const result = await request(`/api/runs/${encodeURIComponent(run.id)}`, { timeoutMs: 20000 });
    if (state.run !== run || run.epoch !== state.epoch) return;
    run.failures = 0;
    run.status = result.status; renderTrace(result.trace || []);
    if (['QUEUED', 'RUNNING'].includes(result.status)) { pollTimer = setTimeout(pollRun, 1200); return; }
    if (result.analysis) renderAnalysis(result.analysis);
    const autoCalculate = !run.preserveWorkspace && ['COMPLETED', 'PARTIAL'].includes(result.status)
      ? await applyWorkspaceSelection(result.analysis?.workspaceSelection, run.id) : false;
    if (state.run !== run || run.epoch !== state.epoch) return;
    intentState.actions = Array.isArray(result.actions) ? [...new Set(result.actions)] : [];
    intentState.status = '';
    const monthly = monthlyPnlReport(state.analysis);
    const observationIds = (result.trace || []).filter(step => step.tool === 'monthly_pnl'
      && ['SUCCESS', 'REUSED'].includes(step.status)).map(step => step.observationId);
    const answerReport = pnlAnswerReport(result.analysis, { evidenceIds: result.citations, observationIds });
    const explanationIds = (result.trace || []).filter(step => step.tool === 'explanations'
      && ['SUCCESS', 'REUSED'].includes(step.status)).map(step => step.observationId);
    const explanationReport = explanationAnswerReport(result.analysis, { evidenceIds: result.citations, observationIds: explanationIds });
    const answer = result.answer || monthlyPnlAnswer(answerReport || monthly);
    const workforcePatch = result.analysis?.workspaceSelection?.workforcePatch;
    const summary = workforcePatch ? workspace.patchAppliedRunId === run.id
      ? autoCalculate ? '요청한 인력 조건을 반영했습니다. 미리보기를 갱신합니다.' : '선택한 항목을 미리보기에서 확인하세요.'
      : '현재 조건에 변경을 적용하지 못했습니다. 안내된 항목을 확인해 주세요.' : '';
    const workforceRequest = workspace.view === 'workforce' && (workforcePatch
      || result.analysis?.workspaceSelection?.view === 'workforce' || run.workforceRequest && !answerReport && !explanationReport);
    let workforceResponse = null;
    if (workforceRequest) {
      const status = !['COMPLETED', 'PARTIAL'].includes(result.status) || workforcePatch && workspace.patchAppliedRunId !== run.id || workspace.error ? 'error'
        : autoCalculate ? 'pending' : workspace.result ? 'ready' : 'applied';
      workforceResponse = workforceAnswerSnapshot(status, answer);
      if (status === 'error' && result.error) workforceResponse.error = readable(result.error);
      if (status === 'applied') {
        try { workforcePayload(workspace.draft, workspace.baselineContext); workforceProfitRequest(workspace.draft, workforceProfitContext()); }
        catch (missing) { workforceResponse.status = 'needs-input'; workforceResponse.error = missing.message; }
      }
    }
    const answerSources = [...new Set([...(result.citations || []), ...(answerReport ? [answerReport.evidenceId] : [])])];
    const messageBlock = answer || workforceResponse
      ? addMessage('agent', answer || '', result.actions, answerSources, summary, answerReport, explanationReport, workforceResponse)
      : addMessage('agent', readable(result.error) || '답변을 완료하지 못했습니다. 다시 질문해 주세요.');
    intentState.examplesOpen = false;
    const openedWorkforce = workspace.view === 'workforce' && workspace.selectionKey === run.id
      && result.analysis?.workspaceSelection?.view === 'workforce'
      && (!workforcePatch || workspace.patchAppliedRunId === run.id);
    setWorkspaceSurface(openedWorkforce && !autoCalculate ? 'dashboard' : 'chat');
    if (openedWorkforce && !autoCalculate) focusWorkforcePreview();
    const receipt = workforceResponse ? workforceAnswer : null;
    if (result.analysis?.answer && ['COMPLETED', 'PARTIAL'].includes(result.status)) {
      rememberWorkspace({ type: 'ANALYSIS', id: `answer:${run.id}`, basis: result.analysis.basis,
        analysis: result.analysis, question: run.question, title: answerReport?.selectedOrganizationId
          ? `${answerReport.organizations.find(row => row.organization.id === answerReport.selectedOrganizationId)?.organization.name || '조직'} · 손익 판단`
          : `${result.analysis.basis.month}월 · 손익 판단` });
    }
    if (!monthly && (result.status === 'FAILED' || result.status === 'PARTIAL'
      && !(workforcePatch && workspace.patchAppliedRunId === run.id))) {
      const missing = [];
      for (const item of result.analysis?.missingInformation || []) if (readable(item)) missing.push(readable(item));
      connection(readable(result.error) || missing.slice(0, 2).join(' · ') || '확인된 근거까지 결과를 정리했습니다. 실행 기록을 확인해 주세요.', result.status === 'FAILED' ? 'error' : 'info', '추가 확인이 필요한 응답이에요');
    }
    state.run = null; setBusy(false);
    const resultId = messageBlock.dataset.pnlResultId;
    if (resultId && !document.querySelector('dialog[open]')) {
      openPnlResult(resultId, document.querySelector(`[data-pnl-result-open="${resultId}"]`));
    }
    if (autoCalculate && workspace.view === 'workforce') {
      let missingInput = false;
      try {
        workforcePayload(workspace.draft, workspace.baselineContext);
        workforceProfitRequest(workspace.draft, workforceProfitContext());
        await perform(calculateWorkforce, { resultFocus: workspace.focus === 'settings' ? 'overview' : workspace.focus });
      } catch (error) {
        missingInput = true;
        workspace.previousResult = null; workspace.error = error.message; workspace.focus = 'settings';
        workspace.chatFocus = workspace.draft.scenarios.some(item => item.events.some(event => !event.month)
          || item.payAdjustment?.ratePercent && !item.payAdjustment.month) ? 'month' : 'baseline';
        renderDashboard(true); focusWorkforcePreview();
      }
      if (receipt && workforceAnswer === receipt && receipt.revision === workspace.revision && receipt.epoch === state.epoch
        && receipt.actorId === state.actor?.id && receipt.analysisId === state.analysis?.id) {
        receipt.snapshot = workforceAnswerSnapshot(workspace.result ? 'ready' : missingInput ? 'needs-input' : 'error', answer);
        receipt.resultRef = workspace.result;
        syncWorkforceAnswer();
      }
    }
  } catch (error) {
    if (state.run !== run) return;
    if (error.status === 401) {
      clearAnalysisSession(); setBusy(false); connection('세션이 만료됐습니다. 다시 로그인해 주세요.', 'error', '계정 연결이 필요해요'); return;
    }
    if (error.status === 404) {
      state.run = null; setBusy(false); connection('실행 기록이 종료됐습니다. 최신 분석을 불러오거나 다시 로그인해 주세요.', 'error', '실행을 찾을 수 없어요'); return;
    }
    run.failures++;
    if (run.failures < 3) {
      connection('실행 상태 연결을 다시 확인하고 있습니다. 같은 실행을 이어서 조회합니다.', 'info', '연결 재시도 중');
      pollTimer = setTimeout(pollRun, run.failures * 1800); return;
    }
    run.paused = true; setBusy(false);
    connection(`${error.message} ‘진행 상태 다시 연결’을 누르면 같은 실행의 결과를 확인합니다.`, 'error', '상태 연결을 다시 확인해 주세요');
  }
}

/**
 * 특정 답변의 근거 또는 현재 분석 전체 근거를 연다.
 * Args: ids(답변에 연결된 근거 ID 또는 전체를 뜻하는 null).
 * Returns: 없음. Raises: 없음. Side Effects: 근거 모달 표시.
 */
function showSources(ids = null) {
  if (!state.analysis) return;
  sourceEvidenceIds = ids;
  text('sourceDialogTitle', `${state.analysis.basis.label} · ${ids ? '답변 근거' : '조회 근거'}`);
  $('sourceSearch').value = ''; renderSources(); openDialog('sourceDialog');
}

/**
 * 확보한 근거를 조직·지표·원문 검색어로 좁혀 보여준다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 검색 결과와 근거 카드 DOM 갱신. 추가 조회는 하지 않는다.
 */
function renderSources() {
  const evidence = (state.analysis?.evidence || []).filter(item => sourceEvidenceIds === null || sourceEvidenceIds.includes(item.id));
  const items = filterEvidence(evidence, $('sourceSearch').value);
  text('sourceSearchCount', `확보한 자료 ${evidence.length}건 중 ${items.length}건`);
  const selected = sourceEvidenceIds === null && !$('sourceSearch').value.trim() ? evidenceFacts(state.analysis?.answerFacts) : '';
  $('sourceBody').innerHTML = `${selected ? `<section class="source-card cited-facts"><h3>현재 판단에 인용한 수치</h3>${selected}</section>` : ''}${items.length ? evidenceCards(items, $('sourceSearch').value) : '<p class="empty-state">확보한 근거에서 일치하는 자료를 찾지 못했습니다. 검색어를 바꾸거나 Agent에 추가 조회를 요청하세요.</p>'}`;
}

/**
 * 기준·계정·실행이 바뀌면 이전 초안과 편집 내용을 비운다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 탭 메모리와 초안 DOM 초기화. 업무 데이터 변경 없음.
 */
function resetRequestDraft() {
  state.draft = ''; state.draftRevision = null; state.draftEvidenceId = null; state.followup = null;
  $('requestDialog').close(); $('followupPlan').replaceChildren();
  $('requestText').value = ''; $('requestCopyText').value = ''; $('requestCopyFallback').hidden = true;
}

/**
 * 현재 분석 버전의 요청 초안을 서버에서 작성한다.
 * Args: 없음. Returns: 없음. Raises: 초안 API 오류.
 * Side Effects: 초안 생성 API와 탭의 편집 영역 표시. 담당자 발송 없음.
 */
async function openRequest() {
  if (!state.analysis) return;
  const pnl = state.analysis.mode === 'PNL_QUERY';
  if (!state.draft || state.draftRevision !== state.analysis.revision
    || (pnl && state.draftEvidenceId !== state.analysis.followupEvidenceId)) {
    const result = await request(`/api/analyses/${encodeURIComponent(state.analysis.id)}/draft`, { method: 'POST', body: { audience: $('requestOwner').value, expectedRevision: state.analysis.revision } });
    if (result.revision !== state.analysis.revision || typeof result.text !== 'string') throw new Error('검토 요청 초안의 분석 버전을 확인하지 못했습니다. 최신 분석을 다시 불러와 주세요.');
    if (pnl && (!result.followup || result.evidenceId !== state.analysis.followupEvidenceId
      || String(result.followup.basis?.id) !== String(state.analysis.basis.id)
      || result.followup.basis?.year !== state.analysis.basis.year || result.followup.basis?.month !== state.analysis.basis.month)) {
      throw new Error('선택한 기준과 후속조치 초안의 근거가 일치하지 않습니다.');
    }
    state.draft = result.text; state.draftRevision = result.revision;
    state.followup = pnl ? result.followup : null; state.draftEvidenceId = result.evidenceId || null;
  }
  const selected = dashboard.view === 'dashboard' ? dashboard.context : null;
  if (pnl && selected?.explanation && (state.followup?.explanationId !== selected.explanation.explanationId
    || state.followup?.organization.id !== selected.organizationId)) throw new Error('현재 선택한 소명으로 후속조치 초안을 다시 요청해 주세요.');
  text('requestBasis', `${state.analysis.basis.label} · 분석 버전 ${state.draftRevision} · 사용자 검토용 초안`);
  text('requestDialogTitle', pnl ? '확인 요청·후속조치 초안' : '검토 요청 초안');
  text('requestDescription', pnl ? '소명에 근거한 확인 요청과 조치 제안입니다. 담당·기한을 검토해 주세요.' : '담당자가 확인해야 할 조건을 정리했어요.');
  $('requestOwnerField').hidden = pnl;
  $('followupPlan').hidden = !pnl;
  $('followupPlan').innerHTML = pnl ? followupMarkup(state.followup) : '';
  $('requestCopyFallback').hidden = true; $('requestCopyText').value = '';
  $('requestText').value = state.draft; openDialog('requestDialog');
}

/**
 * 요청 초안의 현재 편집 내용을 클립보드에 복사한다.
 * Args: 없음. Returns: 없음. Raises: 브라우저 클립보드 권한 오류.
 * Side Effects: 클립보드 변경. 실패 시 사용자가 수동 복사할 수 있게 선택한다.
 */
async function copyDraft() {
  if ([...$('followupPlan').querySelectorAll('[data-followup-action]')].some(input => !input.reportValidity())) return;
  const content = $('requestText').value + (state.followup ? `\n\n${followupPlanText(state.followup)}` : '');
  try { await navigator.clipboard.writeText(content); toast('요청·조치 초안을 복사했어요.'); }
  catch {
    $('requestCopyText').value = content; $('requestCopyFallback').hidden = false;
    $('requestCopyText').focus(); $('requestCopyText').select(); toast('아래의 전체 초안을 직접 복사해 주세요.');
  }
}

/**
 * 서버가 반환한 동일 분석 스냅샷으로 검토서를 표시한다.
 * Args: 없음. Returns: 없음. Raises: 보고서 API·계약 오류.
 * Side Effects: 읽기 API 호출과 검토서 모달 표시.
 */
async function openReport() {
  document.querySelector('.report-controls').hidden = false;
  const suggested = state.pendingTemplateSelection;
  const templateOnly = state.analysis.mode === 'PNL_QUERY' && suggested;
  const result = templateOnly ? { analysis: state.analysis, kind: 'TEMPLATE_ONLY' }
    : await request(`/api/analyses/${encodeURIComponent(state.analysis.id)}/report?expectedRevision=${state.analysis.revision}`);
  sameRevision(state.analysis, result.analysis); state.report = result;
  text('reportError', '');
  state.pendingTemplateSelection = null;
  if (suggested) state.templateChoice = { ...suggested, id: String(suggested.id) };
  $('reportMode').options[0].textContent = '월간 상세 보고 · 3장';
  $('reportMode').value = suggested ? 'template' : result.kind === 'MONTHLY_REPORT' ? 'decision' : state.reportModePreference;
  openDialog('reportDialog'); await changeReportMode();
  if ($('reportMode').value === 'template' && state.templateChoice) {
    const choice = state.templateChoice;
    const existing = state.templates.find(sameTemplateId.bind(null, choice.id));
    if (existing) {
      Object.assign(existing, choice);
      for (const option of $('templateSelect').options) if (option.value === choice.id) option.textContent = `${choice.name || 'Agent가 조회한 틀'} · v${choice.version}`;
    }
    else { state.templates.push(choice); $('templateSelect').add(new Option(`${choice.name || 'Agent가 조회한 틀'} · v${choice.version}`, choice.id)); }
    $('templateSelect').value = choice.id; await previewTemplate();
  }
}

/**
 * 현재 완료한 인력 계산을 고정된 보고서 미리보기로 연다.
 * Args: 없음. Returns: 없음. Raises: Error 미완료 계산 또는 미적용 조건.
 * Side Effects: 보고 모달과 읽기 스냅샷 갱신. 파일·ERP·추천 결과를 생성하거나 변경하지 않는다.
 */
function openWorkforceReport() {
  if (!workspace.result || workspace.previousResult || state.run || workspace.composerEditor?.dirty || workspace.editor?.dirty || workspace.editor?.error) throw new Error('조건을 보고서에 반영하고 계산이 완료된 뒤 미리보기를 열어 주세요.');
  const result = structuredClone(workspace.result), selectedId = workspace.profitScenarioId || result.scenarios[0]?.id;
  const createdAt = new Date().toISOString();
  const { selectedMonth, referenceScenarioId } = workspace;
  const html = workforceExecutiveReportMarkup({ result, selectedScenarioId: selectedId, referenceScenarioId, selectedMonth, createdAt });
  if (!html) throw new Error('보고서에 사용할 운영안을 확인해 주세요.');
  state.report = { kind: 'WORKFORCE_REPORT', result, draft: structuredClone(workspace.draft), createdAt, owner: archiveOwner(), selectedId, referenceScenarioId, selectedMonth };
  state.templatePreview = null; $('reportMode').value = 'decision'; document.querySelector('.report-controls').hidden = true;
  $('reportDialog').style.width = '1120px'; $('reportDialog').style.maxWidth = 'min(1120px,calc(100vw - 32px))';
  text('reportDialogTitle', '인력 운영 검토 보고서'); text('reportDialogDescription', '설정 조건 · 검토 우선안 · 대안 비교 · 손익 영향');
  $('templatePanel').hidden = true; $('downloadTemplate').hidden = true; text('reportError', '');
  $('reportContent').innerHTML = `<section class="workforce-report-editor"><label for="workforceReportNoteInput">작성 의견</label><textarea id="workforceReportNoteInput" rows="3" maxlength="1000" placeholder="선택 이유와 추가 확인할 내용을 작성하세요."></textarea><button type="button" class="btn outline small" data-workforce-save-report>의견과 결과 보관</button><p id="workforceReportSaveStatus" role="status"></p></section>${html}`;
  openDialog('reportDialog');
}

/**
 * 현재 미리보기의 고정된 조건·결과와 사용자 의견을 계정 보관함에 저장한다.
 * Args: 없음. Returns: 없음. Raises: Error 저장 실패·계정 불일치·의견 길이.
 * Side Effects: 해당 계정 브라우저 기록만 저장한다. 보고서의 수치나 업무 상태는 바꾸지 않는다.
 */
function saveWorkforceReport() {
  const report = state.report;
  if (report?.kind !== 'WORKFORCE_REPORT' || report.owner !== archiveOwner()) throw new Error('현재 계정의 보고서를 다시 열어 주세요.');
  const note = $('workforceReportNoteInput').value;
  if (note.length > 1000) throw new Error('작성 의견은 1,000자 이내로 입력해 주세요.');
  const selected = report.result.scenarios.find(item => item.id === report.selectedId);
  const record = rememberWorkspace({ id: `workforce-report:${report.createdAt}`, type: 'WORKFORCE',
    basis: report.result.profitComparison?.basis || { year: report.result.inputs.year }, draft: report.draft,
    result: report.result, title: `${selected?.name || '선택안'} · 경영진 검토` });
  if (!record) throw new Error(archive.error);
  annotateWorkspaceRecord(archiveOwner(), record.id, note, globalThis.localStorage);
  text('workforceReportSaveStatus', '당시 조건·계산 결과·작성 의견을 보관했습니다.');
}

/**
 * 월간 상세 보고와 저장된 보고서 틀을 전환한다.
 * Args: 없음. Returns: 없음. Raises: 자료 틀 목록 조회 오류.
 * Side Effects: 보고서 모달 내용과 내보내기 동작 표시 갱신.
 */
async function changeReportMode() {
  const template = $('reportMode').value === 'template';
  const monthly = state.analysis?.mode === 'PNL_QUERY';
  const width = monthly && !template ? 1120 : 760;
  $('reportDialog').style.width = `${width}px`;
  $('reportDialog').style.maxWidth = `min(${width}px,calc(100vw - 32px))`;
  state.reportModePreference = $('reportMode').value;
  text('reportDialogTitle', template ? '저장된 월간 보고서' : '월간 상세 보고 · 3장');
  text('reportDialogDescription', template ? '선택한 확정 월 자료를 기존 보고서 틀에 채웁니다.' : '마감 속보와 숫자·소명·후속 검토를 같은 기준으로 확인합니다.');
  $('templatePanel').hidden = !template; $('downloadTemplate').hidden = !template;
  text('reportError', ''); state.templatePreview = null;
  if (!template) $('reportContent').innerHTML = state.report?.kind === 'MONTHLY_REPORT' ? monthlyReportMarkup(state.report)
    : state.report?.kind === 'TEMPLATE_ONLY' ? '<p class="empty-state">월간 상세 보고를 준비하려면 Agent에 선택 기준월의 월간 보고를 요청해 주세요.</p>'
    : '<p class="empty-state">월간 보고를 다시 열어 최신 분석을 조회해 주세요.</p>';
  else {
    $('reportContent').innerHTML = '<p class="empty-state">저장된 틀을 선택한 뒤 미리보기를 눌러 주세요. 현재 분석의 확정 월 자료를 채우며, 같은 기준월의 손익과 소명을 사용합니다.</p>';
    await loadTemplates(true);
  }
  setBusy(state.busy);
}

/**
 * 월간 보고에서 선택한 수락 소명을 같은 기준의 후속 질문으로 연결한다.
 * Args: organizationId(보고서 조직), explanationId(해당 조직의 수락 소명).
 * Returns: 없음. Raises: Error 현재 분석과 보고서 기준 또는 소명 불일치.
 * Side Effects: 보고서 모달을 닫고 같은 소명 ID로 후속 검토를 바로 조회한다. 입력창과 실제 업무 발송은 변경하지 않는다.
 */
async function openReportFollowup(organizationId, explanationId) {
  openReportExplanation(organizationId, explanationId);
  await runContextAction(dashboard.context.question, '선택 소명 후속 검토');
}

/**
 * 보고서의 동일 기준·수락 소명을 오른쪽 원문 영역으로 연결한다.
 * Args: organizationId(보고서 조직), explanationId(수락 소명 ID).
 * Returns: 없음. Raises: Error 기준·분석 버전·원문 연결 불일치.
 * Side Effects: 보고 모달을 닫고 고정된 원문과 맥락을 표시한다. 모델·발송·저장은 실행하지 않는다.
 */
function openReportExplanation(organizationId, explanationId) {
  const report = state.report;
  if (report?.kind !== 'MONTHLY_REPORT' || !monthlyReportMarkup(report)) throw new Error('현재 기준의 월간 보고를 다시 열어 주세요.');
  sameRevision(state.analysis, report.analysis);
  const row = report.monthly.organizations.find(item => item.organization.id === organizationId);
  const matches = row?.explanationStatus === 'AVAILABLE' && report.monthly.explanationScope?.status === 'AVAILABLE'
    ? row.explanations.filter(item => item.explanationId === explanationId && item.comparisonKey === row.comparisonKey
      && item.comparison === 'ACTUAL_VS_PLAN' && item.year === report.basis.year && item.month === report.basis.month
      && String(item.organization?.id) === organizationId && typeof item.answer === 'string' && item.answer.trim()
      && (item.status == null || item.status === 'ACCEPTED') && (item.verdict == null || item.verdict === 'ACCEPTED')) : [];
  const card = matches.length === 1 ? matches[0] : null;
  if (!card) throw new Error('보고서에서 확인한 수락 소명을 선택해 주세요.');
  const question = '이 소명의 추가 확인 요청과 개선 조치 검토안을 준비해줘. 필요한 증빙과 전망 반영 여부를 확인할 질문을 작성하고 담당자·기한은 미지정으로 남겨줘.';
  caseRequest?.abort(); caseRequest = null;
  dashboard.context = { label: `${row.organization.name} · ${card.item}`, question, organizationId,
    explanation: { explanationId, item: card.item, gapWon: card.gapAmount, reason: card.answer, comparison: 'ACTUAL_VS_PLAN' },
    caseBasis: report.basis, caseOriginal: card.answer };
  $('reportDialog').close(); $('dashboardCaseSource').open = true;
  panelFocus?.close(false); showWorkspace(); setWorkspaceSurface('chat', true);
}

/**
 * 현재 보고서의 메일 속보 초안을 사용자가 복사할 수 있게 한다.
 * Args: 없음. Returns: 없음. Raises: 없음. 복사 권한 실패는 직접 선택으로 대체한다.
 * Side Effects: 클립보드 또는 선택 영역 변경. 메일 발송 없음.
 */
async function copyMonthlyFlash() {
  const input = $('monthlyFlashText');
  if (!input || state.report?.kind !== 'MONTHLY_REPORT') return;
  try { await navigator.clipboard.writeText(input.value); toast('마감 속보 초안을 복사했어요.'); }
  catch { input.focus(); input.select(); toast('선택된 속보 초안을 직접 복사해 주세요.'); }
}

/**
 * 현재 분석 권한으로 공용 서비스의 실제 저장 틀 목록을 읽는다.
 * Args: reset(처음부터 조회 여부). Returns: 없음. Raises: 목록·버전 계약 오류.
 * Side Effects: 읽기 API 호출과 목록·페이지 버튼 갱신. 틀을 새로 만들지 않는다.
 */
async function loadTemplates(reset = true) {
  if (!state.analysis) return;
  const cursor = !reset && state.templateCursor ? `&cursor=${encodeURIComponent(state.templateCursor)}` : '';
  const result = await request(`/api/analyses/${encodeURIComponent(state.analysis.id)}/report-templates?limit=20${cursor}`);
  if (!Array.isArray(result.items) || result.revision !== state.analysis.revision) throw new Error('보고서 틀 목록의 분석 기준을 확인하지 못했습니다. 최신 분석을 다시 불러와 주세요.');
  if (reset) {
    state.templates = []; state.templatePreview = null;
    $('reportContent').innerHTML = '<p class="empty-state">저장된 틀을 선택한 뒤 현재 기준으로 미리봐 주세요.</p>';
  }
  for (const item of result.items) {
    if (!item.id && !item.templateId) continue;
    const normalized = { ...item, id: String(item.id ?? item.templateId) };
    if (!state.templates.some(sameTemplateId.bind(null, normalized.id))) state.templates.push(normalized);
  }
  state.templateCursor = result.nextCursor || null;
  const selection = reset ? '' : $('templateSelect').value;
  $('templateSelect').replaceChildren(new Option(state.templates.length ? '보고서 틀을 선택하세요' : '저장된 보고서 틀 없음', ''));
  for (const item of state.templates) $('templateSelect').add(new Option(`${item.name || '이름 없는 틀'}${item.version ? ` · v${item.version}` : ''}`, item.id));
  $('templateSelect').value = selection; $('moreTemplates').hidden = !state.templateCursor;
  text('templateStatus', state.templates.length ? `저장된 틀 ${state.templates.length}개 · 현재 확정 월 기준으로 미리봅니다.` : '사용 가능한 저장 틀이 없습니다. 기존 손익관리 서비스에서 틀을 저장한 뒤 다시 조회하세요.');
  setBusy(state.busy);
}

/**
 * 페이지 목록에서 같은 틀 ID의 중복 추가를 막는다.
 * Args: id(선택 ID), item(저장 틀 항목). Returns: ID 일치 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function sameTemplateId(id, item) { return item.id === id; }

/**
 * 선택한 저장 틀과 현재 분석 revision의 실제 미리보기를 요청한다.
 * Args: 없음. Returns: 없음. Raises: 미지원 틀·기준 불일치·조회 오류.
 * Side Effects: 읽기용 데이터 채우기 API 요청과 문서 갱신. 파일·DB 저장 없음.
 */
async function previewTemplate() {
  const templateId = $('templateSelect').value;
  const template = state.templates.find(sameTemplateId.bind(null, templateId));
  if (!template) throw new Error('미리볼 저장 틀을 선택해 주세요.');
  state.templatePreview = null; text('reportError', '');
  $('reportContent').innerHTML = '<p class="empty-state">선택한 확정 월과 저장 틀로 자료를 조회하고 있습니다.</p>';
  const body = { templateId, expectedRevision: state.analysis.revision };
  if (Number.isInteger(template.version)) body.version = template.version;
  try {
    const result = await request(`/api/analyses/${encodeURIComponent(state.analysis.id)}/template-preview`, { method: 'POST', body });
    $('reportContent').innerHTML = templatePreviewMarkup(result, state.analysis); state.templatePreview = result;
    state.templateChoice = { id: String(result.template.id), name: result.template.name, version: result.template.version };
    text('templateStatus', `${result.template.name} · v${result.template.version} · ${result.basis.year}년 ${result.basis.month}월 자료`);
  } catch (error) {
    $('reportContent').innerHTML = '<p class="empty-state">이 틀의 미리보기를 완료하지 못했습니다. 표시된 원인을 확인하거나 다른 틀을 선택해 주세요.</p>'; throw error;
  }
}

/**
 * 미리본 틀 버전·분석 기준으로 업무 서버의 XLSX를 사용자에게 전달한다.
 * Args: 없음. Returns: 없음. Raises: 기준·버전·권한·파일 응답 오류.
 * Side Effects: 읽기용 내보내기 API와 브라우저 다운로드. 서버 업무 저장 없음.
 */
async function downloadTemplate() {
  const preview = state.templatePreview;
  if (!preview || preview.revision !== state.analysis.revision) throw new Error('현재 기준으로 보고서 틀을 먼저 미리봐 주세요.');
  const result = await request(`/api/analyses/${encodeURIComponent(state.analysis.id)}/template-export`, { method: 'POST', body: { templateId: preview.template.id, version: preview.template.version, expectedRevision: preview.revision }, responseType: 'blob', timeoutMs: 120000 });
  if (result.headers.get('X-Analysis-Revision') !== String(preview.revision)) throw new Error('내려받을 파일의 분석 버전을 확인하지 못했습니다. 다시 미리봐 주세요.');
  saveBlob(result.blob, `goal-report-${String(preview.template.id).replace(/[^a-zA-Z0-9_-]/g, '_')}-v${preview.template.version}.xlsx`);
  toast('같은 틀 버전과 확정 월로 XLSX 다운로드를 시작했어요.');
}

/**
 * 사용자가 요청한 파일의 브라우저 다운로드를 시작한다.
 * Args: blob(인증 응답), filename(앱이 정한 파일명). Returns: 없음.
 * Raises: 브라우저 Blob 사용 오류. Side Effects: 다운로드와 임시 URL 생성·해제.
 */
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
  /**
   * 브라우저가 파일 URL을 읽은 뒤 메모리를 해제한다.
   * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: Blob URL 해제.
   */
  function releaseBlob() { URL.revokeObjectURL(url); }
  setTimeout(releaseBlob, 1000);
}

/**
 * 계정별 브라우저 보관함과 현재 서버 세션의 대화를 함께 표시한다.
 * Args: 없음. Returns: 없음. Raises: 이력 API 오류.
 * Side Effects: 해당 계정의 로컬 기록·서버 이력 읽기와 모달 표시. 계정 변경 뒤 늦은 응답은 폐기한다.
 */
async function openHistory() {
  if (!state.actor) { await openAuth(); return; }
  const epoch = state.epoch, owner = archiveOwner();
  let records = [], error = archive.error;
  try { records = readWorkspaceRecords(owner, globalThis.localStorage); } catch (cause) { error = cause.message; }
  try {
    const result = await request('/api/analyses');
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
    state.history = (result.items || []).filter(item => item.mode === 'PNL_QUERY');
  } catch {
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
    state.history = []; error ||= '서버 대화 목록을 불러오지 못했습니다. 보관 결과는 확인할 수 있습니다.';
  }
  archive.selectedId = '';
  $('historyBody').innerHTML = workspaceArchiveList(records, state.history, error); openDialog('historyDialog');
}

/**
 * 해당 계정의 보관 결과 한 건을 현재 분석과 분리해 연다.
 * Args: id(보관 기록 ID). Returns: 없음. Raises: Error 기록 없음·저장소 오류.
 * Side Effects: 보관 모달만 갱신한다. 과거 실행 번호·전송 미리보기를 복원하지 않는다.
 */
function openArchivedRecord(id) {
  const record = readWorkspaceRecords(archiveOwner(), globalThis.localStorage).find(item => item.id === id);
  if (!record) throw new Error('보관 기록을 찾을 수 없습니다.');
  archive.selectedId = id; $('historyBody').innerHTML = workspaceArchiveDetail(record);
}

/**
 * 보관한 조건을 현재 이용 가능한 기준에 맞춰 새 조회·계산으로 이어간다.
 * Args: id(계정별 보관 ID). Returns: Promise<void>.
 * Raises: Error 기준 삭제·다른 조직·조건 검증·API 오류.
 * Side Effects: 명시적 재사용 버튼에서 기준과 초안을 변경하고 읽기/순수 계산을 수행한다. 업무 전송 없음.
 */
async function reuseArchivedRecord(id) {
  const owner = archiveOwner(), beforeEpoch = state.epoch;
  const record = readWorkspaceRecords(owner, globalThis.localStorage).find(item => item.id === id);
  if (!record) throw new Error('보관 기록을 찾을 수 없습니다.');
  if ((record.basis.id != null || record.type === 'WORKFORCE') && hasPendingAllocationEdit()) return;
  if (record.basis.id != null) {
    const result = await request(`/api/bases?year=${encodeURIComponent(record.basis.year)}`);
    if (state.epoch !== beforeEpoch || !state.actor || archiveOwner() !== owner) return;
    if (!result.items?.some(item => String(item.id) === String(record.basis.id)
      && item.year === record.basis.year && item.month === record.basis.month)) throw new Error('보관 당시 확정본을 현재 조회할 수 없습니다. 보관 결과는 그대로 유지됩니다.');
    clearBasisResult(); state.year = record.basis.year;
    const epoch = state.epoch;
    await loadBases();
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
    $('basisSelect').value = String(record.basis.id);
    await loadDashboard(true);
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
    await loadTimeline(true);
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
    if (!currentPnlHomeSnapshot()) throw new Error('같은 확정본의 최신 손익을 확인한 뒤 다시 열어 주세요.');
  }
  if (record.type === 'WORKFORCE') {
    allocationEdits.clear();
    workforceBeforeExample = null;
    workforceEntryMode = 'manual';
    workspace.draft = structuredClone(record.draft); workspace.profitContextInitialized = true;
    invalidateWorkforceResult(); workspace.composerEditor = null; workspace.composerOpen = false;
    openWorkspace('workforce', { preserveWorkforceScope: true });
    const epoch = state.epoch;
    await loadWorkforceBaselines(true, workspace.draft.year);
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
    await calculateWorkforce();
    if (state.epoch !== epoch || !state.actor || archiveOwner() !== owner) return;
  } else if (record.type === 'WORKFLOW') {
    workspace.view = 'company'; selectPnlHome('workflow', record.context.organization.id, false, true);
  } else {
    const report = pnlAnswerReport(record.analysis);
    workspace.view = 'company'; selectPnlHome(report?.selectedOrganizationId ? 'organizations' : 'company', report?.selectedOrganizationId || '', false, true);
  }
  $('historyDialog').close();
}

/**
 * 손익 판단 카드의 다음 확인을 그 카드와 동일한 현재 기준에서 연다.
 * Args: button(기준·연월·조직을 담은 버튼). Returns: 없음.
 * Raises: Error 현재 기준 불일치 또는 조직 없음.
 * Side Effects: 검증된 관계 화면만 연다. 모델 호출·소명 요청 전송·입력 채우기 없음.
 */
function openPnlDecision(button) {
  const snapshot = currentPnlHomeSnapshot(), data = button.dataset;
  if (!snapshot || String(snapshot.basis.id) !== data.pnlAnswerBasis || String(snapshot.basis.year) !== data.pnlAnswerYear
    || String(snapshot.basis.month) !== data.pnlAnswerMonth) throw new Error('이 판단의 확정본으로 기준을 맞춘 뒤 다시 선택해 주세요.');
  if (data.pnlAnswerOrganization && !snapshot.monthly.organizations.some(row => row.organization.id === data.pnlAnswerOrganization)) throw new Error('현재 기준에서 조직을 확인할 수 없습니다.');
  if (!['organizations', 'explanations', 'workflow', 'workforce'].includes(data.pnlAnswerAction)) return;
  if (button.closest('dialog') === $('pnlResultDialog')) $('pnlResultDialog').close();
  workspace.view = 'company';
  selectPnlHome(data.pnlAnswerAction, data.pnlAnswerOrganization || '');
}

/**
 * 열린 답변 보고서의 인용 근거에서 표시 가능한 동일 소명 한 건을 확인한다.
 * Args: data(버튼의 소명·조직 선택 키), basis(현재 확정 기준), result(보고서의 손익·소명 근거).
 * Returns: 같은 조직·연월·비교의 검증된 수락 원문 카드 또는 null.
 * Raises: 없음. Side Effects: 없음. 버튼 속성이나 이전 대시보드 캐시를 원문 근거로 쓰지 않는다.
 * 서로 다른 관찰이 같은 ID를 인용하면 항목·조직·연월·원문·금액이 모두 같아야 한다.
 */
function currentAnswerExplanation(data, basis, result) {
  if (!result || ['id', 'year', 'month'].some(key => result.basis[key] !== basis[key])
    || !/^[1-9][0-9]{0,18}$/.test(data.pnlAnswerExplanation || '')) return null;
  const { monthly, explanations } = result, candidates = [];
  const queriedOrganizationId = monthly?.queriedOrganizationId;
  const monthlyIdCounts = new Map();
  for (const row of monthly?.organizations || []) {
    for (const card of row.explanations || []) monthlyIdCounts.set(card?.explanationId, (monthlyIdCounts.get(card?.explanationId) || 0) + 1);
  }
  const rows = (monthly?.organizations || []).filter(row => queriedOrganizationId == null || row.organization.id === queriedOrganizationId);
  for (const row of rows) {
    if (row.explanationStatus !== 'AVAILABLE' || monthly.explanationScope?.status !== 'AVAILABLE') continue;
    for (const card of row.explanations || []) {
      if (monthlyIdCounts.get(card?.explanationId) === 1 && card?.comparisonKey === row.comparisonKey && card.comparison === 'ACTUAL_VS_PLAN'
        && card.year === basis.year && card.month === basis.month && String(card.organization?.id) === row.organization.id
        && (card.status == null || card.status === 'ACCEPTED') && (card.verdict == null || card.verdict === 'ACCEPTED')
        && typeof card.item === 'string' && card.item.trim() && typeof card.answer === 'string' && card.answer.trim()) candidates.push(card);
    }
  }
  if (explanations?.status === 'AVAILABLE' && String(explanations.basis.id) === String(basis.id)
    && explanations.basis.year === basis.year && explanations.basis.month === basis.month) candidates.push(...explanations.cards);
  const matches = candidates.filter(card => card.explanationId === data.pnlAnswerExplanation);
  const card = matches[0];
  if (!card || String(card.organization?.id) !== data.pnlAnswerOrganization
    || matches.some(item => String(item.organization?.id) !== data.pnlAnswerOrganization
      || ['year', 'month', 'comparison', 'item', 'answer', 'gapAmount'].some(key => item[key] !== card[key]))) return null;
  return card;
}

/**
 * 답변 카드의 수락 소명을 현재 확정본에서 재확인하고 선택적으로 후속 검토를 요청한다.
 * Args: button(기준·연월·조직·소명 ID와 read/followup 동작).
 * Returns: Promise<void>. Raises: Error 다른 기준·조직·수락 소명 또는 원문 확인 실패.
 * Side Effects: 읽기 API와 원문 표시. followup일 때만 동일 ID의 초안 검토 모델을 호출하며 실제 발송은 하지 않는다.
 */
async function openPnlAnswerCase(button) {
  const data = button.dataset, basis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  if (!state.actor || !basis || String(basis.id) !== data.pnlAnswerBasis || String(basis.year) !== data.pnlAnswerYear
    || String(basis.month) !== data.pnlAnswerMonth || state.year !== basis.year) throw new Error('이 소명의 확정본으로 기준을 맞춘 뒤 다시 열어 주세요.');
  if (!['read', 'followup'].includes(data.pnlAnswerCase)) return;
  const dialog = $('pnlResultDialog'), result = pnlResults.get(openPnlResultId);
  const card = dialog.open && button.closest('dialog') === dialog && result?.actorId === state.actor.id
    && result.epoch === state.epoch && result.analysisId === state.analysis?.id
    && ['id', 'year', 'month'].every(key => state.analysis.basis[key] === result.basis[key])
    ? currentAnswerExplanation(data, basis, result) : null;
  if (!card) throw new Error('현재 답변 근거에서 같은 조직의 수락 소명을 확인하지 못했습니다. 다시 조회해 주세요.');
  dialog.close();
  panelFocus?.close(false); caseRequest?.abort(); caseRequest = null;
  if (workspace.view === 'company') {
    workspace.homeExpanded = true; workspace.homeRelation = 'explanations'; workspace.homeOrganizationId = data.pnlAnswerOrganization;
    renderDashboard(true);
  }
  dashboard.context = { ...dashboardQuestion('explanation-case', card.organization.name, card.item),
    organizationId: data.pnlAnswerOrganization, caseBasis: { ...basis },
    explanation: { explanationId: card.explanationId, item: card.item, gapWon: card.gapAmount,
      reason: card.answer, comparison: card.comparison } };
  $('dashboardCaseSource').open = true; showWorkspace(); setWorkspaceSurface('chat', true);
  const context = dashboard.context;
  const epoch = state.epoch, actorId = state.actor.id;
  await loadDashboardCase();
  if (!currentCaseContext(context, epoch, actorId)) return;
  if (context.caseError || !context.caseOriginal) throw new Error(context.caseError || '수락 원문을 확인한 뒤 다시 요청해 주세요.');
  if (data.pnlAnswerCase === 'followup') {
    await runContextAction('이 소명의 추가 확인 요청과 개선 조치 검토안을 준비해줘. 필요한 증빙과 전망 반영 여부를 확인할 질문을 작성하고 담당자·기한은 미지정으로 남겨줘.', '선택 소명 후속 검토');
  }
}

/**
 * 선택한 서버 분석 스냅샷을 불러온다.
 * Args: id(분석 ID). Returns: 없음. Raises: 분석 API 오류.
 * Side Effects: 현재 분석·근거·대화 화면 갱신.
 */
async function loadHistory(id) {
  const result = await request(`/api/analyses/${encodeURIComponent(id)}`);
  if (result.mode !== 'PNL_QUERY') throw new Error('손익 관제에서 시작한 조회 기록을 선택해 주세요.');
  workspace.view = 'company'; renderDashboard(true);
  caseRequest?.abort(); caseRequest = null; dashboard.context = null; state.epoch++; clearTimeout(pollTimer); state.run = null; state.draft = ''; state.report = null; state.templatePreview = null;
  renderAnalysis(result, true); state.year = result.basis.year; await loadBases(); $('historyDialog').close();
  if (result.activeRun?.id) await restoreAnalysisRun(result.activeRun.id);
}

/**
 * 새로고침 후 서버 세션의 최근 손익 조회 대화를 복원한다.
 * Args: 없음. Returns: 없음. Raises: 세션 검토안 조회 오류.
 * Side Effects: 읽기 API와 현재 화면 복원. 새 모델 실행을 시작하지 않는다.
 */
async function restoreRecentAnalysis() {
  const result = await request('/api/analyses');
  const recent = Array.isArray(result.items) ? result.items.find(item => item.mode === 'PNL_QUERY') : null;
  if (recent?.id) await loadHistory(recent.id);
}

/**
 * 복원한 분석의 진행 중 실행을 서버 상태를 확인한 뒤 이어받는다.
 * Args: id(서버가 알려 준 실행 ID). Returns: 없음. Raises: 없음.
 * Side Effects: 기존 실행 조회·폴링·결과 표시. 모델 중복 호출 없음.
 */
async function restoreAnalysisRun(id) {
  try {
    const run = await request(`/api/runs/${encodeURIComponent(id)}`);
    if (['QUEUED', 'RUNNING'].includes(run.status)) { adoptRun(run); return; }
    if (run.analysis) renderAnalysis(run.analysis, true);
    if (Array.isArray(run.actions)) intentState.actions = run.actions.filter(action => ['OPEN_REPORT', 'OPEN_DRAFT', 'OPEN_EVIDENCE'].includes(action));
    renderIntentWorkspace(); renderTrace(run.trace || []);
  } catch (error) {
    if (error.status === 401) { clearAnalysisSession(); connection('세션이 만료됐습니다. 다시 로그인해 주세요.', 'error', '계정 연결이 필요해요'); return; }
    state.run = { id, analysisId: state.analysis.id, epoch: state.epoch, status: 'UNKNOWN', failures: 0, paused: true };
    setBusy(false); connection('기존 실행 번호를 찾았지만 상태 연결에 실패했습니다. 진행 상태 다시 연결로 이어갈 수 있어요.', 'info', '진행 중 검토를 다시 연결해 주세요');
  }
}

/**
 * 대시보드 선택과 오른쪽 대화·보고서·초안 동작을 연결한다.
 * Args: event(click 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 선택 문맥·모달 갱신 또는 perform으로 관리하는 조회 요청.
 */
function handleClick(event) {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.workforceEntry) { openWorkforceEntry(button.dataset.workforceEntry); return; }
  if (button.dataset.workforceExampleStep) { void perform(runWorkforceExample, button.dataset.workforceExampleStep); return; }
  if (button.hasAttribute('data-workforce-open-report')) { if (!state.busy && !state.run) void perform(openWorkforceReport); return; }
  if (button.hasAttribute('data-workforce-save-report')) { void perform(saveWorkforceReport); return; }
  if (button.dataset.workforceDuplicateScenario) { void duplicateWorkforceComparison(button.dataset.workforceDuplicateScenario); return; }
  if (button.id === 'workforceAllocationCancel') {
    if (state.busy || state.run || workspace.view !== 'workforce') return;
    const form = $('workforceAllocationForm');
    if (!form || button.closest('form') !== form) return;
    allocationEdits.delete(form.dataset.scenarioId);
    $('workforceAllocationName').value = ''; $('workforceAllocationCount').value = '';
    $('workforceAllocationPending').hidden = true;
    $('workforceAllocationName').focus();
    return;
  }
  if (button.dataset.workforceAllocationEdit) {
    if (state.busy || state.run || workspace.view !== 'workforce' || hasPendingWorkforceEdit()) return;
    const form = $('workforceAllocationForm');
    if (!form) return;
    if (allocationEdits.has(form.dataset.scenarioId)) { toast('작성 중인 배치를 적용하거나 입력을 취소해 주세요.'); return; }
    if (workspace.focus !== 'allocation') {
      $('workforceInputs').open = true;
      $('workforceAllocationSettings').open = true;
    }
    $('workforceAllocationMonth').value = button.dataset.month;
    $('workforceAllocationName').value = button.dataset.workforceAllocationEdit;
    $('workforceAllocationCount').value = button.dataset.count;
    rememberWorkforceAllocationEdit();
    $('workforceAllocationCount').focus();
    return;
  }
  if (button.hasAttribute('data-workforce-compose-cancel')) {
    if (state.busy || state.run) return;
    workspace.composerEditor = null; workspace.composerMode = 'choose'; renderWorkforceComposer(); syncWorkforceAnswer(); return;
  }
  if (button.hasAttribute('data-workforce-inline-cancel')) {
    if (state.busy || state.run) return;
    workspace.editor = null; renderWorkforceChat(); syncWorkforceAnswer(); return;
  }
  if (button.dataset.pnlResultOpen) {
    if (!state.busy && !state.run && !openPnlResult(button.dataset.pnlResultOpen, button)) {
      toast('현재 대화에서 이 보고서를 다시 열 수 없습니다.');
    }
    return;
  }
  if (button.dataset.pnlAnswerAction) {
    if (!state.busy && !state.run && !button.closest('.archive-snapshot')) {
      try { openPnlDecision(button); } catch (error) { toast(error.message); }
    }
    return;
  }
  if (button.dataset.pnlAnswerCase) {
    if (!state.busy && !state.run && !button.closest('.archive-snapshot')) void perform(openPnlAnswerCase, button);
    return;
  }
  if (button.hasAttribute('data-archive-back')) { void perform(openHistory); return; }
  if (button.dataset.archiveId) { void perform(openArchivedRecord, button.dataset.archiveId); return; }
  if (button.dataset.archiveReuse) { if (!state.busy && !state.run && !workflow.busy) void perform(reuseArchivedRecord, button.dataset.archiveReuse); return; }
  if (button.dataset.archiveNote) {
    try {
      annotateWorkspaceRecord(archiveOwner(), button.dataset.archiveNote, $('archiveNote').value, globalThis.localStorage);
      text('archiveStatus', '판단 메모를 저장했습니다.');
    } catch (error) { text('archiveStatus', error.message); }
    return;
  }
  if (button.dataset.archiveDelete) {
    try { removeWorkspaceRecord(archiveOwner(), button.dataset.archiveDelete, globalThis.localStorage); void perform(openHistory); }
    catch (error) { text('archiveStatus', error.message); }
    return;
  }
  if (button.id === 'chatExamplesToggle') { toggleChatExamples(); return; }
  if (button.dataset.chatExample) { if (!state.busy && !state.run) void perform(runChatExample, button.dataset.chatExample); return; }
  if (button.dataset.workspaceSurface) { setWorkspaceSurface(button.dataset.workspaceSurface, true); return; }
  if (button.hasAttribute('data-pnl-overview')) { openPnlOverview(); return; }
  if (handleRequestClick(button)) return;
  if (handleWorkflowClick(button)) return;
  if (button.dataset.pnlRelation) {
    const relation = button.dataset.pnlRelation;
    if (selectPnlHome(relation)) {
      if (relation === 'workforce') openWorkspace('workforce');
      else revealWorkspaceReport();
    }
    return;
  }
  if (button.hasAttribute('data-pnl-organization')) {
    const relation = workspace.homeRelation === 'company' ? 'organizations' : workspace.homeRelation;
    const fromTable = Boolean(button.closest('.pnl-home-table'));
    if (selectPnlHome(relation, button.dataset.pnlOrganization)) {
      const selected = fromTable ? [...document.querySelectorAll('[data-pnl-organization]')]
        .find(node => node.dataset.pnlOrganization === workspace.homeOrganizationId && node.closest('.pnl-home-table')) : undefined;
      revealWorkspaceReport(selected);
    }
    return;
  }
  if (button.dataset.pnlAsk) {
    if (selectPnlHome(button.dataset.pnlAsk, workspace.homeOrganizationId, true)) {
      void perform(runContextAction, dashboard.context.question, `${dashboard.context.label} 확인`);
    }
    return;
  }
  if (button.dataset.contextAction) {
    if (state.busy || state.run || !dashboard.context?.question) return;
    if (button.dataset.contextAction === 'analyze') void perform(runContextAction, dashboard.context.question, `${dashboard.context.label} 확인`);
    else if (button.dataset.contextAction === 'explanations') {
      const snapshot = currentPnlHomeSnapshot(), row = snapshot?.monthly.organizations.find(item => item.organization.id === dashboard.context.organizationId);
      if (row) void perform(runContextAction, pnlHomeQuestion('explanations', snapshot, row).question, `${row.organization.name} 소명 확인`);
    }
    return;
  }
  if (button.dataset.pnlOpen) {
    if (state.busy || state.run || workspace.view !== 'company' || !currentPnlHomeSnapshot()) return;
    const view = button.dataset.pnlOpen;
    if (!['control', 'organizations', 'explanations', 'workforce'].includes(view)) return;
    const organizationId = workspace.homeOrganizationId;
    if (!selectPnlHome(workspace.homeRelation, organizationId)) return;
    timeline.organizationId = organizationId;
    openWorkspace(view);
    if (organizationId && view !== 'workforce') { openDashboardChat('organization', organizationId); setWorkspaceSurface('dashboard', true); }
    return;
  }
  if (button.hasAttribute('data-workforce-compose-open')) {
    if (state.busy || state.run || workspace.view !== 'workforce') return;
    workspace.composerOpen = true; renderWorkforceComposer();
    $('workforceScenarioStudio')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    document.querySelector('[data-workforce-compose-mode]')?.focus?.({ preventScroll: true });
    return;
  }
  if (button.dataset.workforceComposeMode) { selectWorkforceComposer(button.dataset.workforceComposeMode); return; }
  if (button.dataset.workforceComposeScenario) {
    if (state.busy || state.run || workspace.view !== 'workforce') return;
    if (workspace.composerEditor?.dirty) { toast('작성 중인 조건을 반영하거나 편집 취소 후 전환해 주세요.'); return; }
    if (!workspace.draft.scenarios.some(item => item.id === button.dataset.workforceComposeScenario)) return;
    workspace.profitScenarioId = button.dataset.workforceComposeScenario;
    workspace.eventId = ''; workspace.editor = null; workspace.composerMode = 'choose'; workspace.composerEditor = null;
    workspace.composerOpen = true; renderDashboard(true); return;
  }
  if (button.hasAttribute('data-workforce-compose-value')) {
    if (state.busy || state.run || workspace.view !== 'workforce' || !workspace.composerEditor) return;
    const field = button.dataset.workforceComposeTarget;
    if (!['count', 'month', 'ratePercent', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].includes(field)) return;
    workspace.composerEditor.values[field] = button.dataset.workforceComposeValue;
    workspace.composerEditor.error = ''; workspace.composerEditor.dirty = true;
    renderWorkforceComposer(); syncWorkforceAnswer();
    [...document.querySelectorAll('[data-workforce-compose-value]')].find(node => node.dataset.workforceComposeTarget === field && node.dataset.workforceComposeValue === button.dataset.workforceComposeValue)?.focus?.({ preventScroll: true });
    return;
  }
  if (button.hasAttribute('data-workforce-compose-apply')) { void commitWorkforceComposer(); return; }
  if (button.hasAttribute('data-workforce-month')) {
    if (state.busy || state.run || workspace.view !== 'workforce' || !workspace.result) return;
    const value = button.dataset.workforceMonth;
    if (!/^(?:[0-9]|1[0-2])$/.test(value)) return;
    workspace.selectedMonth = Number(value);
    renderDashboard(true);
    document.querySelector(`[data-workforce-month="${value}"]`)?.focus?.({ preventScroll: true });
    return;
  }
  if (button.dataset.workforceSelectScenario) {
    if (state.busy || state.run || workspace.view !== 'workforce') return;
    if (workspace.composerEditor?.dirty) { toast('작성 중인 조건을 반영하거나 편집 취소 후 전환해 주세요.'); return; }
    if (!workspace.draft.scenarios.some(item => item.id === button.dataset.workforceSelectScenario)) return;
    workspace.profitScenarioId = button.dataset.workforceSelectScenario;
    workspace.composerMode = 'choose'; workspace.composerEditor = null;
    workspace.eventId = ''; workspace.editor = null; renderDashboard(true);
    [...document.querySelectorAll('[data-workforce-select-scenario]')].find(node => node.dataset.workforceSelectScenario === workspace.profitScenarioId)?.focus?.({ preventScroll: true });
    return;
  }
  if (button.dataset.workforceEditSetting) {
    if (state.busy || state.run || workspace.view !== 'workforce' || !workspace.result) return;
    if (hasPendingWorkforceEdit()) return;
    const key = button.dataset.workforceEditSetting;
    if (!['events', 'pay-rate'].includes(key)) return;
    const scenario = workspace.draft.scenarios.find(item => item.id === button.dataset.workforceEditScenario);
    if (!scenario || !workspace.result.scenarios.some(item => item.id === scenario.id)) return;
    let eventId = '';
    if (key === 'events') {
      const index = button.dataset.workforceEditEventIndex;
      if (!/^(?:0|[1-9]\d*)$/.test(index || '')) return;
      const selectedEvent = scenario.events[Number(index)];
      if (!selectedEvent || workspace.selectedMonth > 0 && Number(selectedEvent.month) > workspace.selectedMonth) return;
      eventId = selectedEvent.id;
    }
    workspace.profitScenarioId = scenario.id; workspace.eventId = eventId;
    workspace.chatFocus = key; workspace.editor = null;
    renderDashboard(true);
    setWorkspaceSurface('chat', true);
    $('workforceChat')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    document.querySelector(`[data-workforce-inline-field="${key === 'events' ? 'count' : 'ratePercent'}"]`)?.focus?.({ preventScroll: true });
    return;
  }
  if (button.dataset.workforceClearConstraint) {
    if (state.busy || state.run || workspace.view !== 'workforce') return;
    const field = button.dataset.workforceClearConstraint;
    if (!['requiredAnnualManMonths', 'maxAdditionalCostWon'].includes(field)) return;
    workspace.chatFocus = 'criteria'; workspace.editor = null; renderWorkforceChat();
    void commitWorkforceInlineField(field, ''); return;
  }
  if (button.hasAttribute('data-workforce-inline-step') || button.hasAttribute('data-workforce-inline-value')) {
    if (state.busy || state.run || !workspace.editor) return;
    const field = button.dataset.workforceInlineTarget;
    let value = button.dataset.workforceInlineValue;
    if (button.hasAttribute('data-workforce-inline-step')) {
      const current = String(workspace.editor.values[field] ?? '').trim();
      const step = Number(button.dataset.workforceInlineStep);
      value = current && Number.isFinite(Number(current)) && [-10, 10].includes(step)
        ? String(Number(current) + step) : current;
    }
    void commitWorkforceInlineField(field, value); return;
  }
  if (button.dataset.workforcePrompt) {
    void perform(runContextAction, button.dataset.workforcePrompt); return;
  }
  if (button.dataset.workforceChat) {
    const key = button.dataset.workforceChat;
    const settings = ['baseline', 'cost-setting', 'events', 'month', 'pay-rate', 'criteria'];
    if (![...settings, 'overview', 'cost', 'headcount', 'profit', 'drivers', 'decision', 'allocation'].includes(key)) return;
    if (state.busy || state.run) return;
    if (hasPendingWorkforceEdit()) return;
    workspace.chatFocus = key;
    workspace.editor = null;
    if (!settings.includes(key)) workspace.focus = key;
    renderDashboard(true);
    if (settings.includes(key)) {
      setWorkspaceSurface('chat');
      $('workforceChat')?.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
    } else {
      setWorkspaceSurface('dashboard', true);
      focusWorkforcePreview();
    }
    return;
  }
  if (button.hasAttribute('data-workforce-show-profit') && workspace.result?.profitComparison) {
    const scope = workspace.result.profitComparison.scope;
    if (scope.type === 'ORGANIZATION') timeline.organizationId = scope.organizationId;
    openWorkspace(scope.type === 'COMPANY' ? 'company' : 'organizations', { showProfitProjection: true });
    return;
  }
  if (button.hasAttribute('data-workforce-clear-profit')) { invalidateWorkforceResult(); renderDashboard(true); return; }
  if (button.dataset.workspaceView) { openWorkspace(button.dataset.workspaceView); return; }
  if (button.dataset.workforceAction) {
    if (state.busy || state.run) return;
    if (hasPendingWorkforceEdit()) return;
    try {
      if (editWorkforceRows(workspace.draft, button.dataset)) {
        if (button.dataset.workforceAction === 'remove-scenario') allocationEdits.delete(button.dataset.workforceScenario);
        invalidateWorkforceResult();
        if (button.dataset.workforceAction === 'add-scenario') {
          workspace.profitScenarioId = workspace.draft.scenarios.at(-1).id; workspace.composerOpen = true;
        }
        renderDashboard(true);
      }
    } catch (error) { workspace.error = error.message; text('workforceError', error.message); $('workforceError').hidden = false; }
    return;
  }
  if (button.hasAttribute('data-close')) { button.closest('dialog')?.close(); return; }
  if (button.dataset.reportCase) { if (!state.busy && !state.run) void perform(openReportExplanation, button.dataset.reportOrganization, button.dataset.reportCase); return; }
  if (button.dataset.reportFollowup) { void perform(openReportFollowup, button.dataset.reportOrganization, button.dataset.reportFollowup); return; }
  if (button.hasAttribute('data-copy-monthly-flash')) { void copyMonthlyFlash(); return; }
  if (button.hasAttribute('data-dashboard-connect')) { void openAuth(); return; }
  if (button.hasAttribute('data-dashboard-retry')) { void loadDashboard(true); return; }
  if (button.hasAttribute('data-timeline-retry')) { void loadTimeline(true); return; }
  if (button.dataset.timelineMaster) { void perform(selectTimelineMonth, button.dataset.timelineMaster, button.dataset.timelineMonth, button.dataset.timelineOrganization); return; }
  if (button.dataset.dashboardMetric) {
    if (!['actual', 'gap'].includes(button.dataset.dashboardMetric)) return;
    dashboard.organizationMetric = button.dataset.dashboardMetric; renderDashboard();
    document.querySelector(`[data-dashboard-metric="${dashboard.organizationMetric}"]`)?.focus({ preventScroll: true }); return;
  }
  if (button.dataset.dashboardTopic) {
    if (state.busy || state.run) return;
    const data = button.dataset, snapshot = currentPnlHomeSnapshot();
    if (data.dashboardBasis && (!snapshot || String(snapshot.basis.id) !== data.dashboardBasis
      || String(snapshot.basis.year) !== data.dashboardYear || String(snapshot.basis.month) !== data.dashboardMonth
      || data.dashboardComparison !== 'ACTUAL_VS_PLAN')) { toast('선택한 확정본의 소명을 다시 열어 주세요.'); return; }
    if (openDashboardChat(button.dataset.dashboardTopic, button.dataset.dashboardOrganization, button.dataset.dashboardCase)
      && button.dataset.dashboardTopic !== 'explanation-case') {
      void perform(runContextAction, dashboard.context.question, `${dashboard.context.label} 확인`);
    }
    return;
  }
  if (button.dataset.followupPrompt && dashboard.context?.explanation) {
    const prompts = {
      request: '이 소명을 근거로 조직에 추가 확인할 요청 초안을 작성해줘. 관련 후속조치도 정리하고 담당자와 기한은 미지정으로 남겨줘.',
      action: '이 소명에 대한 개선 조치 검토안을 만들어줘. 조치별 확인할 증빙과 담당자·기한을 정리하고, 조직에 추가 확인할 요청 초안도 작성해줘. 확인되지 않은 개선 효과와 담당·기한은 만들지 마.'
    };
    if (prompts[button.dataset.followupPrompt]) void perform(runContextAction, prompts[button.dataset.followupPrompt], button.dataset.followupPrompt === 'request' ? '추가 확인 요청 초안' : '개선 조치 검토');
    return;
  }
  if (button.dataset.answerSources) { showSources(button.dataset.answerSources.split(',')); return; }
  if (button.dataset.monthlyOrg) { monthlyState.selected = button.dataset.monthlyOrg; renderMonthlyPnl(); return; }
  if (button.dataset.agentAction) {
    if (button.dataset.agentAction === 'OPEN_REPORT') void perform(openReport);
    if (button.dataset.agentAction === 'OPEN_DRAFT') void perform(openRequest);
    if (button.dataset.agentAction === 'OPEN_EVIDENCE') showSources();
    return;
  }
  if (button.dataset.email) { void perform(login, button.dataset.email); return; }
  if (button.dataset.historyId) { void perform(loadHistory, button.dataset.historyId); return; }
  switch (button.id) {
    case 'closeDashboardChat':
      caseRequest?.abort(); caseRequest = null; dashboard.context = null;
      if (workspace.view === 'company') { workspace.homeRelation = 'company'; workspace.homeOrganizationId = ''; renderDashboard(true); }
      showWorkspace(); $('intentInput').focus(); break;
    case 'dashboardCaseRead': void loadDashboardCase(); break;
    case 'accountBtn': case 'connectBtn': void openAuth(); break;
    case 'newChat':
      if (hasPendingAllocationEdit()) break;
      clearBasisResult(); openPnlOverview(); intentState.pending = ''; $('intentInput').value = ''; $('connectionPanel').hidden = true; $('intentInput').focus(); break;
    case 'reloadAccounts': void loadAccounts(); break;
    case 'retryConnection': void perform(bootstrap); break;
    case 'retryRun': resumeRun(); break;
    case 'refreshAnalysis': void perform(refreshAnalysis); break;
    case 'logoutBtn': if (!state.analysis || window.confirm('연결을 해제하면 현재 세션의 임시 대화·초안이 사라집니다. 연결을 해제할까요?')) void perform(logout); break;
    case 'refreshBasis': void perform(loadBases, true); break;
    case 'copyRequest': void copyDraft(); break;
    case 'saveRequest':
      if ([...$('followupPlan').querySelectorAll('[data-followup-action]')].some(input => !input.reportValidity())) break;
      state.draft = $('requestText').value; state.draftRevision = state.analysis?.revision; $('requestDialog').close(); toast('이 탭에 편집 내용을 유지했어요. 발송되지 않았습니다.'); break;
    case 'historyBtn': void perform(openHistory); break;
    case 'printReport': window.print(); break;
    case 'downloadTemplate': void perform(downloadTemplate); break;
    case 'previewTemplate': void perform(previewTemplate); break;
    case 'reloadTemplates': void perform(loadTemplates, true); break;
    case 'moreTemplates': void perform(loadTemplates, false); break;
    default: break;
  }
}

/**
 * 오른쪽 대화의 사용자 질문을 제출한다.
 * Args: event(submit 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 페이지 이동을 막고 기존 채팅 API를 실행한다.
 */
function handleSubmit(event) {
  if (event.target.id === 'requestCenterForm') { event.preventDefault(); void previewRequest(); return; }
  if (event.target.id === 'workflowForm') { event.preventDefault(); void previewWorkflow(); return; }
  event.preventDefault();
  if (event.target.id === 'intentForm') void perform(submitIntent);
  if (event.target.id === 'workforceAllocationForm' && event.target.reportValidity()) void submitWorkforceAllocation(event.target);
  if (event.target.id === 'workforceForm' && event.target.reportValidity()) void perform(calculateWorkforce, { resultFocus: 'overview' });
}

/**
 * 기준본과 월간 보고서 선택 변경을 처리한다.
 * Args: event(change 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 기준 변경 시 이전 문맥을 비우고 해당 대시보드를 조회한다.
 */
function handleChange(event) {
  const target = event.target;
  if (target.dataset.workforceAllocationField) { rememberWorkforceAllocationEdit(); return; }
  if (['yearSelect', 'basisSelect'].includes(target.id) && (hasPendingWorkforceEdit() || hasPendingAllocationEdit())) {
    target.value = String(target.id === 'yearSelect' ? state.year : dashboard.key.split(':').at(-1) || state.analysis?.basis?.id || dashboard.snapshot?.basis?.id || timeline.basis?.id || '');
    return;
  }
  if (target.hasAttribute?.('data-workforce-reference-scenario')) {
    if (state.busy || state.run || !workspace.result || workspace.view !== 'workforce') return;
    if (!workspace.result.scenarios.some(item => item.id === target.value) || target.value === workspace.profitScenarioId) return;
    workspace.referenceScenarioId = target.value; renderDashboard(true); return;
  }
  if (handleRequestChange(target)) return;
  if (handleWorkflowChange(target)) return;
  if (target.hasAttribute?.('data-workforce-compose-event')) {
    if (workspace.composerEditor?.dirty) {
      target.value = workspace.composerEditor.eventId || '';
      toast('작성 중인 조건을 적용하거나 취소한 뒤 다른 입퇴사를 선택해 주세요.'); return;
    }
    selectWorkforceComposer(workspace.composerMode, workspace.composerEditor?.scenarioId || workspace.profitScenarioId, target.value); return;
  }
  if (target.dataset.workforceComposeField) {
    if (state.busy || state.run || workspace.view !== 'workforce' || !workspace.composerEditor) return;
    if (!['count', 'month', 'ratePercent', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].includes(target.dataset.workforceComposeField)) return;
    workspace.composerEditor.values[target.dataset.workforceComposeField] = target.value;
    workspace.composerEditor.error = ''; workspace.composerEditor.dirty = true;
    for (const node of document.querySelectorAll('[data-workforce-compose-value]')) {
      if (node.dataset.workforceComposeTarget === target.dataset.workforceComposeField) node.setAttribute('aria-pressed', String(node.dataset.workforceComposeValue === target.value));
    }
    const error = document.querySelector('.ws-composition-error');
    if (error) error.hidden = true;
    refreshWorkforceComposerControls(); syncWorkforceAnswer(); syncWorkforceEditingLocks();
    return;
  }
  if (target.dataset.workforceInlineField) {
    void commitWorkforceInlineField(target.dataset.workforceInlineField, target.value); return;
  }
  if (target.hasAttribute?.('data-workforce-inline-scenario') || target.hasAttribute?.('data-workforce-preview-scenario')
    || target.hasAttribute?.('data-workforce-profit-scenario')) {
    if (state.busy || state.run) return;
    if (workspace.composerEditor?.dirty || workspace.editor?.dirty) {
      target.value = workspace.profitScenarioId || workspace.draft.scenarios[0]?.id || '';
      toast('작성 중인 조건을 적용하거나 편집 취소 후 다른 안을 선택해 주세요.'); return;
    }
    if (workspace.draft.scenarios.some(item => item.id === target.value)) {
      workspace.profitScenarioId = target.value; workspace.eventId = ''; workspace.editor = null;
      workspace.composerMode = 'choose'; workspace.composerEditor = null;
      if (target.hasAttribute('data-workforce-allocation-control')) workspace.focus = workspace.chatFocus = 'allocation';
      renderDashboard(true);
    }
    return;
  }
  if (target.hasAttribute?.('data-workforce-inline-event')) {
    if (state.busy || state.run) return;
    if (hasPendingWorkforceEdit()) { target.value = workspace.editor?.eventId || ''; return; }
    const scenario = workspace.draft.scenarios.find(item => item.id === workspace.editor?.scenarioId);
    if (scenario?.events.some(item => item.id === target.value)) {
      workspace.eventId = target.value; workspace.editor = null; renderWorkforceChat();
    }
    return;
  }
  if (target.dataset.workforceField) {
    if (hasPendingWorkforceEdit()) { renderDashboard(true); return; }
    try {
      if (updateWorkforceField(workspace.draft, target.dataset, target.value)) {
        invalidateWorkforceResult();
        if (['type', 'moneyUnit', 'profitTarget', 'baselineMode'].includes(target.dataset.workforceField)) renderDashboard(true);
        else { refreshWorkforceMoneyHints(); renderWorkforceComposer(); }
        renderWorkforceChat();
        if (['profitTarget', 'baselineMode'].includes(target.dataset.workforceField)) showWorkspace();
        if (['year', 'baselineMode'].includes(target.dataset.workforceField)) void loadWorkforceBaselines();
      }
    } catch (error) {
      if (target.dataset.workforceField === 'moneyUnit') target.value = workspace.draft.moneyUnit || 'won';
      workspace.error = `금액 입력을 확인해 주세요. ${error.message}`;
      text('workforceError', workspace.error); $('workforceError').hidden = false;
    }
    return;
  }
  if (target.id === 'yearSelect') {
    clearBasisResult(); state.year = Number(target.value);
    $('basisSelect').replaceChildren(new Option('기준본 조회 중', ''));
    void loadDashboard(); void loadTimeline(); void perform(loadBases);
  } else if (target.id === 'basisSelect') {
    clearBasisResult(); showWorkspace(); renderDashboard(true); void loadDashboard(); void loadTimeline();
  } else if (target.id === 'timelineOrganization') {
    timeline.organizationId = target.value; renderDashboard(); $('timelineOrganization')?.focus({ preventScroll: true });
  } else if (target.id === 'reportMode') void perform(changeReportMode);
  else if (target.id === 'templateSelect') {
    state.templatePreview = null; state.templateChoice = state.templates.find(sameTemplateId.bind(null, target.value)) || null;
    text('reportError', ''); $('reportContent').innerHTML = '<p class="empty-state">선택한 틀의 미리보기를 눌러 주세요.</p>'; setBusy(state.busy);
  }
}

/**
 * 조회 근거 검색 입력에 따라 확보한 자료 표시를 갱신한다.
 * Args: event(input 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 근거 카드 DOM만 갱신한다.
 */
function handleInput(event) {
  if (event.target.dataset.workforceAllocationField) { rememberWorkforceAllocationEdit(); return; }
  if (event.target.id === 'workforceReportNoteInput' && state.report?.kind === 'WORKFORCE_REPORT') {
    text('workforceReportMemo', event.target.value.trim() || '미작성'); text('workforceReportSaveStatus', ''); return;
  }
  if (event.target.dataset.requestField) { handleRequestChange(event.target); return; }
  if (event.target.dataset.workflowField) { handleWorkflowChange(event.target); return; }
  if (event.target.dataset.workforceComposeField) {
    if (state.busy || state.run || workspace.view !== 'workforce' || !workspace.composerEditor) return;
    const field = event.target.dataset.workforceComposeField;
    if (!['count', 'month', 'ratePercent', 'annualCostPerPersonWon', 'oneTimeCostPerPersonWon', 'hireType'].includes(field)) return;
    workspace.composerEditor.values[field] = event.target.value;
    workspace.composerEditor.error = ''; workspace.composerEditor.dirty = true;
    refreshWorkforceComposerControls();
    syncWorkforceAnswer();
    syncWorkforceEditingLocks();
    return;
  }
  if (event.target.dataset.workforceInlineField) {
    if (state.busy || state.run || !workspace.editor) return;
    if (hasPendingWorkforceEdit('inline')) return;
    workspace.editor.values[event.target.dataset.workforceInlineField] = event.target.value;
    workspace.editor.dirty = true;
    syncWorkforceAnswer();
    syncWorkforceEditingLocks();
    return;
  }
  if (event.target.dataset.workforceField) {
    if (['moneyUnit', 'baselineMode', 'profitTarget'].includes(event.target.dataset.workforceField)) return;
    if (hasPendingWorkforceEdit()) { renderDashboard(true); return; }
    if (updateWorkforceField(workspace.draft, event.target.dataset, event.target.value)) {
      invalidateWorkforceResult(); refreshWorkforceMoneyHints(); renderWorkforceComposer(); renderWorkforceChat();
    }
    return;
  }
  if (event.target.dataset.followupAction && state.followup) {
    try {
      state.followup = updateFollowupAction(state.followup, event.target.dataset.followupAction, event.target.dataset.followupField, event.target.value);
      event.target.setCustomValidity('');
    } catch (error) { event.target.setCustomValidity(error.message); }
  }
  if (event.target.id === 'sourceSearch') renderSources();
}

/**
 * 취소 버튼의 포인터 누름이 입력 blur·change 자동 적용을 먼저 일으키지 않게 한다.
 * Args: event(pointerdown 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 인라인 취소의 기본 포커스 이동만 막는다. 실제 취소는 click에서 처리하며 값이나 계산은 변경하지 않는다.
 */
function handlePointerDown(event) {
  const button = event.target.closest('button');
  if (button?.hasAttribute('data-workforce-inline-cancel') && !button.disabled && !state.busy && !state.run) event.preventDefault();
}

/**
 * 조합 중이 아닌 Enter로 설정·대화를 적용하고 Escape로 미적용 보조 입력을 취소한다.
 * Args: event(keydown 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 설정 입력은 직접 계산에 연결하고 대화 입력은 제출한다. Shift+Enter와 IME 조합은 유지한다.
 */
function handleKeydown(event) {
  if (event.target.dataset.workforceInlineField && event.key === 'Escape' && !event.isComposing && !state.busy && !state.run) {
    event.preventDefault(); workspace.editor = null; renderWorkforceChat(); syncWorkforceAnswer(); return;
  }
  if (event.target.dataset.workforceComposeField && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void commitWorkforceComposer(); return;
  }
  if (event.target.dataset.workforceInlineField && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void commitWorkforceInlineField(event.target.dataset.workforceInlineField, event.target.value);
    return;
  }
  if (event.target.id === 'intentInput' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!state.busy && !state.run) $('intentForm').requestSubmit();
  }
}

document.addEventListener('click', handleClick);
document.addEventListener('pointerdown', handlePointerDown);
document.addEventListener('submit', handleSubmit);
document.addEventListener('change', handleChange);
document.addEventListener('input', handleInput);
document.addEventListener('keydown', handleKeydown);
document.addEventListener('close', syncDialogScroll, true);
if (window.matchMedia && window.requestAnimationFrame) {
  installPnlSceneMotion();
  installWorkspaceMotion();
}
panelFocus = installPanelFocus();
if (document.body.dataset.workspaceDesign === 'new') $('workspaceAtmosphere').innerHTML = ONTOLOGY_FIELD;
showWorkspace();
renderDashboard();
setBusy(false);
void perform(bootstrap);
