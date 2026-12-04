import { request } from './api.js';
import { escapeHtml as esc, readable, validateAnalysis, evidenceCards, evidenceFacts, filterEvidence } from './presentation.js';
import { displayFactText } from './display-numbers.js';
import { startReview, sameRevision, templateSelectionUpdate } from './review-flow.js';
import { templatePreviewMarkup } from './template-preview.js';
import { exactWon, monthlyPnlReport, monthlyPnlMarkup, monthlyPnlAnswer } from './monthly-pnl.js';
import { dashboardMarkup, dashboardQuestion } from './dashboard-view.js';
import { followupMarkup, followupPlanText, updateFollowupAction } from './followup-view.js';
import { monthlyReportMarkup } from './monthly-report-view.js';
import { initialWorkforceDraft, workforceMarkup, workforceLinkMarkup, workforceBaselineMarkup } from './workforce-view.js';
import { currentWorkspaceSelection, presetWorkforceDraft, updateWorkforceField, editWorkforceRows, workforcePayload, workforceProfitRequest, selectedWorkforceBaseline, workforceChatContext, applyWorkforcePatch, createWorkforceEditor, applyWorkforceInlineField } from './workforce-state.js';
import { workforceMoneyHint } from './workforce-money.js';
import { workforceProfitMarkup } from './workforce-profit-view.js';
import { workforceChatMarkup, agentAnswerMarkup } from './workforce-chat-view.js';

const state = { config: null, actor: null, bases: [], year: null, analysis: null, busy: false, run: null, epoch: 0, report: null, draft: '', draftRevision: null, draftEvidenceId: null, followup: null, history: [], templates: [], templateCursor: null, templatePreview: null, reportModePreference: 'decision', templateChoice: null, templateSuggestionKey: '', pendingTemplateSelection: null };
let toastTimer;
let pollTimer;
const monthlyState = { selected: '', evidenceId: '' };
const intentState = { pending: '', activeRequest: '', status: '', actions: [] };
const dashboard = { view: 'dashboard', context: null, request: null, key: '', snapshot: null, status: 'signed-out', message: '', organizationMetric: 'actual' };
const timeline = { request: null, key: '', basis: null, snapshot: null, status: 'signed-out', message: '', organizationId: '' };
const workspace = { view: 'company', selectionKey: '', patchAppliedRunId: '', draft: initialWorkforceDraft(), result: null, previousResult: null, error: '', revision: 0, profitScenarioId: '', profitContextInitialized: false, baselineContext: { status: 'idle', catalog: null, error: '' }, focus: 'overview', chatFocus: 'overview', notice: '', editor: null, eventId: '' };
let workforceBaselineRequest = null;
let workforceBaselineKey = '';
let caseRequest = null;
let sourceEvidenceIds = null;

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
  renderWorkforceChat();
  if (workspace.view === 'workforce') {
    if (!force && $('workforceForm')) {
      if ($('workforceProfitLink')) $('workforceProfitLink').innerHTML = workforceLinkMarkup({ draft: workspace.draft,
        profitContext: workforceProfitContext(), busy: state.busy || Boolean(state.run) });
      if (workspace.draft.baselineMode === 'mock' && $('workforceBaseline')) $('workforceBaseline').innerHTML = workforceBaselineMarkup({ draft: workspace.draft,
        baselineContext: workspace.baselineContext, busy: state.busy || Boolean(state.run) });
      return;
    }
    $('dashboardView').innerHTML = `<button type="button" class="text-btn workspace-back" data-workspace-view="company">← 전사 영업이익</button>${workforceMarkup({ draft: workspace.draft, result: workspace.result || workspace.previousResult, previewPending: Boolean(workspace.previousResult), busy: state.busy || Boolean(state.run), error: workspace.error, profitScenarioId: workspace.profitScenarioId, profitContext: workforceProfitContext(), baselineContext: workspace.baselineContext, focus: workspace.focus })}`;
    return;
  }
  const basis = state.bases.find(item => String(item.id) === $('basisSelect').value);
  const comparison = workspace.result?.profitComparison;
  const matching = comparison && basis && ['company', 'organizations'].includes(workspace.view)
    && comparison.basis.id === basis.id && comparison.basis.year === basis.year && comparison.basis.month === basis.month
    && (workspace.view === 'company' ? comparison.scope.type === 'COMPANY' : comparison.scope.type === 'ORGANIZATION');
  const overlay = matching ? workforceProfitMarkup({ result: workspace.result, selectedScenarioId: workspace.profitScenarioId,
    embedded: true, busy: state.busy || Boolean(state.run) }) : '';
  $('dashboardView').innerHTML = overlay + (matching && workspace.view === 'company' ? '' : dashboardMarkup({
    displayMode: workspace.view,
    basis, snapshot: dashboard.snapshot, status: dashboard.status, message: dashboard.message,
    busy: state.busy || Boolean(state.run), organizationMetric: dashboard.organizationMetric,
    timeline: timeline.snapshot, timelineBasis: timeline.basis || basis, timelineStatus: timeline.status,
    timelineMessage: timeline.message, timelineOrganizationId: timeline.organizationId
  }));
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
    selectedScenarioId: workspace.profitScenarioId || workspace.draft.scenarios[0]?.id || '', selectedEventId: workspace.eventId });
}

/**
 * 채팅 설정의 확정 입력을 공유 초안에 반영하고 완성된 조건이면 같은 미리보기를 재계산한다.
 * Args: field(허용된 편집 필드), value(입력값). Returns: 없음.
 * Raises: 없음. Side Effects: 초안·편집 번호·표시 갱신과 순수 계산 API 호출. 필드 오류는 기존 결과를 보존하고 전체 조건 결측은 결과를 숨긴다.
 */
async function commitWorkforceInlineField(field, value) {
  const editor = workspace.editor;
  if (!editor || state.busy || state.run || workspace.view !== 'workforce') return;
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
  const ids = { settings: 'workforceSettings', cost: 'workforceCost', headcount: 'workforceHeadcount', profit: 'workforceProfit' };
  const target = $(ids[workspace.focus]);
  if (target && workspace.focus === 'settings') target.open = true;
  target?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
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
 * Args: refresh(같은 연도도 다시 읽을지). Returns: 없음. Raises: 없음. 오류는 기준 영역에 표시한다.
 * Side Effects: 읽기 전용 기준 API 호출·메모리·표시 갱신. 시나리오 입력·ERP 데이터는 변경하지 않는다.
 */
async function loadWorkforceBaselines(refresh = false) {
  const year = String(workspace.draft.year), epoch = state.epoch;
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
      if (workspace.draft.baselineMode === 'mock' && workspace.baselineContext.status !== 'ready') await loadWorkforceBaselines(true);
      if (revision !== workspace.revision || epoch !== state.epoch) return false;
      const next = applyWorkforcePatch(workspace.draft, patch, workspace.baselineContext, workforceProfitContext());
      const changed = JSON.stringify(next) !== JSON.stringify(workspace.draft);
      const preferredScenario = patch.scenarioUpdates.find(item => item.id)?.id || workspace.profitScenarioId;
      const previous = workspace.result;
      if (changed) {
        workspace.draft = next; invalidateWorkforceResult();
        if (patch.autoCalculate === true) workspace.previousResult = previous;
      }
      if (next.scenarios.some(item => item.id === preferredScenario)) workspace.profitScenarioId = preferredScenario;
      workspace.focus = ['overview', 'settings', 'cost', 'headcount', 'profit'].includes(patch.focus) ? patch.focus : 'overview';
      workspace.chatFocus = workspace.focus;
      workspace.notice = changed ? '요청한 조건을 미리보기에 반영했습니다.' : '';
      workspace.profitContextInitialized = true;
      openWorkspace('workforce');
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
    workspace.draft = presetWorkforceDraft(workspace.draft, valid.scenarios);
    invalidateWorkforceResult();
  }
  openWorkspace(valid.view);
  return false;
}

/**
 * 확인된 업무 화면을 열고 이전 소명 선택 문맥을 해제한다.
 * Args: view(허용한 업무 화면).
 * Returns: 없음. Raises: 없음. Side Effects: 화면 전환과 해당 DOM 갱신.
 */
function openWorkspace(view) {
  if (!['company', 'control', 'organizations', 'explanations', 'workforce'].includes(view)) return;
  if (view === 'workforce' && !workspace.profitContextInitialized) {
    const context = workforceProfitContext();
    const selected = dashboard.context?.organizationId || timeline.organizationId;
    workspace.draft.profitTarget = context.organizations.some(item => item.id === selected) ? selected : context.basis ? 'company' : 'none';
    if (context.basis) workspace.draft.year = context.basis.year;
    workspace.profitContextInitialized = true;
  }
  workspace.view = view;
  caseRequest?.abort(); caseRequest = null; dashboard.context = null;
  renderDashboard(true); showWorkspace();
  if (view === 'workforce') void loadWorkforceBaselines();
}

/**
 * 가정 변경 후 이전 계산 결과를 숨겨 입력과 결과가 섞이지 않게 한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 결과·오류 초기화와 변경 번호 증가. 입력 포커스는 유지한다.
 */
function invalidateWorkforceResult() {
  workspace.revision++; workspace.result = null; workspace.previousResult = null; workspace.error = ''; workspace.profitScenarioId = '';
  workspace.notice = '';
  workspace.editor = null;
  if ($('workforceResults')) $('workforceResults').hidden = true;
  if ($('workforceError')) { text('workforceError', ''); $('workforceError').hidden = true; }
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
 * Args: 없음. Returns: 없음. Raises: 인증 오류는 공통 처리에 전달한다.
 * Side Effects: 순수 계산 API 호출과 현재 화면 갱신. ERP 데이터·계획을 변경하지 않는다.
 */
async function calculateWorkforce() {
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
  renderDashboard(); openDashboardChat(organizationId ? 'organization' : 'monthly', organizationId);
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
 * 손익 대시보드와 오른쪽 대화를 항상 한 화면에 표시한다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 화면 배치·선택 문맥·접근성 문구 갱신. 대화는 닫지 않는다.
 */
function showWorkspace() {
  dashboard.view = 'dashboard';
  document.body.classList.add('dashboard-view', 'dashboard-chat-open');
  document.body.classList.remove('goal-workspace');
  $('dashboardView').hidden = false; $('workGrid').hidden = false;
  $('dashboardChatContext').hidden = false;
  const context = dashboard.context;
  const titles = { company: '전사 영업이익', control: '손익 관제', organizations: '조직별 비교', explanations: '소명', workforce: '인력 시뮬레이션' };
  text('dashboardChatTitle', context?.label || titles[workspace.view]);
  text('dashboardChatBasis', workspace.view === 'workforce' ? workspace.draft.baselineMode === 'mock' ? '목업 인력 기준 · 가정 비교' : '직접 입력 · 가정 비교' : $('basisSelect').selectedOptions[0]?.textContent || '확정 기준본을 선택하세요');
  $('basisStrip').hidden = workspace.view === 'workforce' && (workspace.draft.profitTarget || 'none') === 'none';
  $('closeDashboardChat').hidden = !context;
  renderDashboardCase(context);
  $('intentInput').placeholder = context ? '선택한 항목에 대해 질문하세요' : workspace.view === 'workforce'
    ? '예: 신규 채용 100명과 200명을 비교해줘' : '예: 손익 관제 보여줘 / 인력 시뮬레이션 열어줘';
  renderIntentWorkspace();
}

/**
 * 선택한 지표를 기반으로 대화창을 열고 시작 질문을 제안한다.
 * Args: topic(대시보드 항목), organizationId(선택 조직 식별자), explanationId(선택 수락 소명 식별자).
 * Returns: 없음. Raises: 없음.
 * Side Effects: 질문 문맥·입력·포커스만 갱신한다. 보내기 전에는 모델을 호출하지 않는다.
 */
function openDashboardChat(topic, organizationId, explanationId) {
  const row = dashboard.snapshot?.monthly?.organizations.find(item => item.organization.id === organizationId);
  const explanation = topic === 'explanation-case'
    ? row?.explanationCases?.find(item => item.status === 'ACCEPTED' && item.explanationId === explanationId)
    : null;
  if (topic === 'explanation-case' && !explanation) return;
  const context = dashboardQuestion(topic, row?.organization.name, explanation?.item);
  if (!context) return;
  const input = $('intentInput');
  if (!input.value.trim() || input.value === dashboard.context?.question) input.value = context.question;
  caseRequest?.abort(); caseRequest = null;
  dashboard.context = { ...context, organizationId: row?.organization.id, explanation,
    caseBasis: explanation ? dashboard.snapshot.basis : null };
  $('dashboardCaseSource').open = Boolean(explanation);
  showWorkspace();
  input.focus();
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
  text('dashboardChatType', card ? '수락 소명' : context ? '선택 항목' : 'P&L Agent');
  if (!card) return;
  const gap = exactWon(card.gapWon, true);
  text('dashboardCaseAmount', gap === '—' ? '보고 항목 차이 미제공' : `보고 항목 차이 ${gap}원`);
  text('dashboardCaseReason', context.caseOriginal || card.reason);
  $('dashboardCaseRead').hidden = Boolean(context.caseOriginal);
  $('dashboardCaseRead').disabled = Boolean(caseRequest);
  text('dashboardCaseStatus', context.caseError || (caseRequest ? '원문을 확인하는 중…'
    : context.caseOriginal ? '같은 확정본의 소명 원문' : card.reasonTruncated ? '원문 발췌' : ''));
}

/**
 * 선택한 소명의 원문을 다른 항목과 섞지 않고 확인한다.
 * Args: 없음. Returns: 없음. Raises: 없음. 오류는 해당 소명 옆에 표시한다.
 * Side Effects: 기존 업무 조회 HTTP와 현재 소명 내용 갱신. 모델 호출 없음.
 */
async function loadDashboardCase() {
  const context = dashboard.context, card = context?.explanation, basis = context?.caseBasis;
  if (!card || !basis || caseRequest) return;
  const controller = new AbortController();
  caseRequest = controller; context.caseError = '';
  renderDashboardCase(context);
  try {
    const params = new URLSearchParams({ year: String(basis.year), masterId: String(basis.id), organizationId: context.organizationId });
    const result = await request(`/api/dashboard/explanations/${encodeURIComponent(card.explanationId)}?${params}`, { signal: controller.signal });
    if (dashboard.context !== context || caseRequest !== controller) return;
    if (result.masterId !== basis.id || result.year !== basis.year || result.month !== basis.month
      || result.organizationId !== context.organizationId || result.explanationId !== card.explanationId
      || result.comparison !== card.comparison || typeof result.reason !== 'string' || !result.reason.trim()) {
      throw new Error('선택한 비교와 소명의 원문을 확인하지 못했습니다.');
    }
    context.caseOriginal = result.reason;
  } catch (error) {
    if (dashboard.context !== context || caseRequest !== controller) return;
    if (error.status === 401) { clearAnalysisSession(); return; }
    context.caseError = error.message || '소명 원문을 읽지 못했습니다.';
  } finally {
    if (caseRequest === controller) {
      caseRequest = null;
      if (dashboard.view === 'dashboard' && dashboard.context === context) renderDashboardCase(context);
    }
  }
}

/**
 * 조회·대화·초안 동작의 진행 상태를 화면 제어에 반영한다.
 * Args: busy(진행 중 여부). Returns: 없음. Raises: 없음.
 * Side Effects: 버튼과 입력의 disabled·aria-busy 갱신.
 */
function setBusy(busy) {
  state.busy = busy;
  const locked = busy || Boolean(state.run);
  $('workGrid').setAttribute('aria-busy', String(locked));
  $('newChat').hidden = !state.analysis; $('newChat').disabled = locked;
  $('closeDashboardChat').disabled = locked;
  $('retryRun').hidden = !state.run?.paused; $('retryRun').disabled = busy;
  $('refreshAnalysis').hidden = !state.analysis; $('refreshAnalysis').disabled = locked;
  for (const id of ['accountBtn', 'historyBtn', 'reportMode', 'templateSelect', 'moreTemplates', 'reloadTemplates']) $(id).disabled = locked;
  $('previewTemplate').disabled = locked || !$('templateSelect').value;
  $('downloadTemplate').disabled = locked || !state.templatePreview;
  $('printReport').disabled = locked || ($('reportMode').value === 'template' ? !state.templatePreview : state.report?.kind !== 'MONTHLY_REPORT');
  for (const id of ['basisSelect', 'yearSelect', 'refreshBasis']) $(id).disabled = locked || !state.actor;
  for (const node of document.querySelectorAll('[data-agent-action]')) node.disabled = locked || !state.analysis;
  for (const node of document.querySelectorAll('[data-dashboard-topic],[data-dashboard-metric],[data-followup-prompt]')) node.disabled = locked || dashboard.status !== 'ready';
  for (const node of document.querySelectorAll('[data-timeline-master],#timelineOrganization')) node.disabled = locked || timeline.status !== 'ready';
  for (const node of document.querySelectorAll('[data-workspace-view],[data-workforce-action],[data-workforce-field],[data-workforce-profit-scenario],[data-workforce-show-profit],[data-workforce-clear-profit],#workforceForm button[type="submit"]')) {
    const scenario = workspace.draft.scenarios.find(item => item.id === node.dataset.workforceScenario);
    const exitCost = node.dataset.workforceField === 'annualCostPerPersonWon'
      && scenario?.events.find(item => item.id === node.dataset.workforceEvent)?.type === 'EXIT';
    node.disabled = locked || exitCost;
  }
  const calculateButton = document.querySelector('#workforceForm button[type="submit"]');
  if (calculateButton) {
    calculateButton.textContent = locked ? '처리 중…' : '비교 계산';
    if (workspace.draft.baselineMode === 'mock') {
      try { selectedWorkforceBaseline(workspace.draft, workspace.baselineContext); }
      catch { calculateButton.disabled = true; }
    }
  }
  $('workforceForm')?.setAttribute('aria-busy', String(locked));
  renderIntentWorkspace();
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
  document.body.classList.toggle('has-analysis', Boolean(state.analysis));
  document.body.classList.toggle('has-conversation', hasConversation);
  $('intentTitle').hidden = hasConversation || (dashboard.view === 'dashboard' && Boolean(dashboard.context));
  $('intentInput').disabled = locked; $('intentSubmit').disabled = locked;
  text('intentSubmit', '보내기');
  text('intentStatus', state.run && !state.run.paused ? '조회 중…' : intentState.status);
  const labels = { OPEN_REPORT: '월간 보고 보기', OPEN_DRAFT: '확인 요청·조치 초안', OPEN_EVIDENCE: '판단 근거 확인' };
  $('decisionActions').innerHTML = intentState.actions.filter(action => Object.hasOwn(labels, action)).map(action => `<button type="button" class="btn outline" data-agent-action="${action}"${locked ? ' disabled' : ''}>${labels[action]}</button>`).join('');
  $('decisionActions').hidden = !intentState.actions.length;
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
  if (!state.analysis || state.analysis.mode !== 'PNL_QUERY') await createQueryAnalysis();
  intentState.activeRequest = raw; intentState.status = ''; intentState.actions = [];
  const context = dashboard.view === 'dashboard' ? dashboard.context : null;
  const message = context
    ? `${raw}\n\n대시보드 선택 문맥: ${JSON.stringify({ label: context.label, organizationId: context.organizationId,
        explanationId: context.explanation?.explanationId, comparison: context.explanation?.comparison })}. 실제 질문을 우선하세요. 선택 소명을 묻는 경우 해당 소명 ID와 조직 ID의 수락 원문을 조회하세요. 선택 확정본과 기간, 확인된 사실과 확인할 사항을 구분해 주세요.`
    : raw;
  const selectedExplanation = context?.explanation
    ? { organizationId: context.organizationId, explanationId: context.explanation.explanationId } : null;
  await sendPrompt(message, null, raw, selectedExplanation);
  $('intentInput').value = ''; intentState.pending = '';
}

/**
 * 목표 금액 없이 선택한 확정 기준에 읽기 전용 Agent 문맥을 만든다.
 * Args: 없음. Returns: 없음. Raises: 기준 선택·분석 생성·응답 검증 오류.
 * Side Effects: 서버 세션 메모리의 조회 분석 생성과 화면 갱신. 업무 DB 저장 없음.
 */
async function createQueryAnalysis() {
  const masterId = $('basisSelect').value;
  if (!/^[1-9][0-9]{0,15}$/.test(masterId)) throw new Error('확정 기준본을 선택해 주세요.');
  const epoch = ++state.epoch;
  const result = await request('/api/analyses', { method: 'POST', body: { masterId, year: state.year, mode: 'PNL_QUERY' } });
  if (epoch !== state.epoch) return;
  renderAnalysis(result, true);
}

/**
 * 새 기준에서 이전 보고서·상세·응답을 다시 사용하지 않도록 화면 문맥을 비운다.
 * Args: 없음. Returns: 없음. Raises: 없음.
 * Side Effects: 폴링 무효화·분석 표시·선택 상세·다운로드 문맥 초기화. 서버 이력은 유지한다.
 */
function clearBasisResult() {
  invalidateWorkforceResult();
  state.epoch++; clearTimeout(pollTimer); state.run = null; state.analysis = null;
  state.report = null; state.draft = ''; state.draftRevision = null; state.templatePreview = null;
  resetRequestDraft();
  monthlyState.selected = ''; monthlyState.evidenceId = '';
  if (dashboard.context && $('intentInput').value === dashboard.context.question) $('intentInput').value = '';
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
  const monthly = monthlyPnlReport(analysis);
  const answer = analysis?.answer || monthlyPnlAnswer(monthly);
  const ids = monthly ? [] : analysis?.answerEvidenceIds || [];
  $('extraMessages').replaceChildren();
  $('restoredAnswer').hidden = !answer;
  $('initialAnswer').innerHTML = agentAnswerMarkup(answer);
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
  text('connectionStatus', state.config.modelConfigured ? 'LangGraph 연결' : '모델 설정 필요');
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
  text('authUser', state.actor ? `${state.actor.name} · ${state.actor.role || '업무 계정'}` : '');
  text('authInfo', state.config ? `업무 API: ${state.config.businessUrl} · 독립 Agent: ${state.config.engine} / ${state.config.model}` : '서버 연결 정보를 확인하지 못했습니다.');
}

/**
 * 개발 계정 선택에 사용할 기존 업무 API 목록을 조회한다.
 * Args: 없음. Returns: 없음. Raises: 계정 API 오류.
 * Side Effects: 계정 목록 표시. 접근 키는 메모리에만 사용한다.
 */
async function loadAccounts() {
  $('reloadAccounts').disabled = true;
  text('authError', ''); $('accountList').replaceChildren();
  const accessKey = $('accessKeyInput').value.trim();
  const headers = accessKey ? { 'X-Dev-Access-Key': accessKey } : {};
  try {
    const accounts = await request('/api/auth/accounts', { headers });
    if (!Array.isArray(accounts)) throw new Error('계정 목록의 형식이 올바르지 않습니다.');
    for (const account of accounts) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'account-choice'; button.dataset.email = account.email;
      const strong = document.createElement('strong'); strong.textContent = account.name || '업무 계정';
      const hint = document.createElement('span'); hint.textContent = account.hint || account.role || '';
      button.append(strong, hint); $('accountList').append(button);
    }
    if (!accounts.length) text('authError', '사용 가능한 업무 계정이 없습니다.');
  } catch (error) {
    text('authError', error.message);
    if (error.status === 403) $('accessKeyField').hidden = false;
  } finally { $('reloadAccounts').disabled = false; }
}

/**
 * 계정 선택 모달을 열고 목록을 갱신한다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 모달 표시와 계정 조회.
 */
async function openAuth() {
  if (!state.config) { await perform(bootstrap); if (!state.config) return; }
  renderAccount(); openDialog('authDialog');
  if (state.config.devLogin) { await loadAccounts(); return; }
  // 운영: 개발 계정 선택 대신 같은 도메인 본 서비스(셀장고) 로그인을 그대로 이어받는다.
  $('reloadAccounts').hidden = true; text('authError', '');
  if (!state.actor) {
    text('authInfo', '셀장고에서 로그인한 뒤 이 화면을 다시 열어 주세요.');
    const link = document.createElement('a'); link.className = 'btn dark small'; link.href = '/'; link.textContent = '셀장고 로그인으로 이동';
    $('accountList').replaceChildren(link);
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
  const result = await request('/api/auth/login', { method: 'POST', body: { email, accessKey: $('accessKeyInput').value.trim() || undefined } });
  const pending = intentState.pending;
  const context = dashboard.context;
  clearAnalysisSession();
  state.actor = result.actor; $('accessKeyInput').value = ''; text('authError', ''); $('authDialog').close(); renderAccount(); await loadBases();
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
  const busy = state.busy;
  workforceBaselineRequest?.abort(); workforceBaselineRequest = null; workforceBaselineKey = '';
  workspace.baselineContext = { status: 'idle', catalog: null, error: '' };
  workspace.focus = 'overview'; workspace.chatFocus = 'overview'; workspace.notice = ''; workspace.editor = null; workspace.eventId = '';
  workspace.view = 'company'; workspace.selectionKey = ''; workspace.draft = initialWorkforceDraft(); workspace.profitContextInitialized = false; invalidateWorkforceResult();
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
  state.bases = result.items;
  $('yearSelect').replaceChildren();
  const currentYear = Number(state.config.year) || new Date().getFullYear();
  for (let year = currentYear + 1; year >= currentYear - 5; year--) {
    const option = new Option(String(year), String(year), false, year === state.year); $('yearSelect').add(option);
  }
  const current = $('basisSelect').value;
  $('basisSelect').replaceChildren();
  $('basisSelect').add(new Option('확정 기준본을 선택하세요', ''));
  for (const basis of state.bases) $('basisSelect').add(new Option(`${basis.label} · ${basis.month}월`, String(basis.id)));
  const preferredId = state.analysis?.basis.year === state.year ? state.analysis.basis.id
    : state.bases.some(item => String(item.id) === current) ? current : result.defaultId;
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
 * 서버 또는 사용자의 대화 내용을 텍스트로만 추가한다.
 * Args: role(user/agent/system), content(내용), actions(허용 후속 동작), evidenceIds(해당 답변이 참조한 실제 근거), summary(화면에서 실제 적용한 인력 동작의 짧은 안내).
 * Returns: 생성된 대화 블록. Raises: 없음.
 * Side Effects: 대화 DOM과 스크롤 갱신. 본문의 금액을 반올림하지 않는다.
 */
function addMessage(role, content, actions = [], evidenceIds = [], summary = '') {
  const block = document.createElement('div'); block.className = 'message-block new-message';
  if (role !== 'user') { const speaker = document.createElement('div'); speaker.className = 'speaker'; speaker.textContent = role === 'system' ? '검토 기준 변경' : 'P&L Agent'; block.append(speaker); }
  const body = document.createElement('div'); body.className = role === 'user' ? 'user-bubble' : 'agent-message';
  if (role === 'user') body.textContent = content;
  else body.innerHTML = summary ? `<div class="agent-answer"><p>${esc(summary)}</p><details><summary>변경 설명</summary>${agentAnswerMarkup(content, { brief: false })}</details></div>` : agentAnswerMarkup(content);
  block.append(body);
  const labels = { OPEN_REPORT: '검토서 보기', OPEN_DRAFT: '확인 요청·조치 초안' };
  if (evidenceIds.length) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'chat-action';
    button.dataset.answerSources = evidenceIds.join(','); button.textContent = '답변 근거'; block.append(button);
  }
  for (const action of new Set(Array.isArray(actions) ? actions : [])) {
    if (!Object.hasOwn(labels, action)) continue;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'chat-action'; button.dataset.agentAction = action; button.textContent = labels[action]; block.append(button);
  }
  $('extraMessages').append(block); $('chatLog').scrollTop = $('chatLog').scrollHeight; return block;
}

/**
 * 자연어 요청을 실제 LangGraph 실행으로 전달한다.
 * Args: message(모델 검토 요청), focusSignalId(선택한 사건 또는 null), displayMessage(선택적 사용자 원문), selectedExplanation(관제에서 선택한 조직·소명 ID).
 * Returns: 없음. Raises: 실행 시작 API 오류.
 * Side Effects: 서버 모델 실행과 도구 조회, 사용자 원문과 실행 상태 표시. 전달용 지시문은 키워드 요청 기록에 노출하지 않는다.
 */
async function sendPrompt(message, focusSignalId = null, displayMessage = null, selectedExplanation = null) {
  if (!state.analysis || !message.trim()) return;
  if (!state.config.modelConfigured) throw new Error('독립 서버에 모델 API 키가 설정되지 않았습니다. 연결 안내를 확인해 주세요.');
  const context = focusSignalId || selectedExplanation ? null : workforceChatContext(workspace, workforceProfitContext());
  const run = await startReview(state.analysis, message.trim(), request, { focusSignalId, selectedExplanation, workforceContext: context });
  addMessage('user', displayMessage ?? message.trim());
  adoptRun({ ...run, contextual: dashboard.view === 'dashboard' && Boolean(dashboard.context) });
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
    const autoCalculate = ['COMPLETED', 'PARTIAL'].includes(result.status)
      ? await applyWorkspaceSelection(result.analysis?.workspaceSelection, run.id) : false;
    if (state.run !== run || run.epoch !== state.epoch) return;
    intentState.actions = Array.isArray(result.actions) ? [...new Set(result.actions)] : [];
    intentState.status = '';
    const monthly = monthlyPnlReport(state.analysis);
    const answer = (run.contextual && result.answer) || monthlyPnlAnswer(monthly) || result.answer;
    const workforcePatch = result.analysis?.workspaceSelection?.workforcePatch;
    const summary = workforcePatch ? workspace.patchAppliedRunId === run.id
      ? autoCalculate ? '요청한 인력 조건을 반영했습니다. 미리보기를 갱신합니다.' : '선택한 항목을 미리보기에서 확인하세요.'
      : '현재 조건에 변경을 적용하지 못했습니다. 안내된 항목을 확인해 주세요.' : '';
    if (answer) addMessage('agent', answer, result.actions, monthly ? [] : result.citations, summary);
    else addMessage('agent', readable(result.error) || '답변을 완료하지 못했습니다. 다시 질문해 주세요.');
    if (!monthly && (result.status === 'FAILED' || result.status === 'PARTIAL'
      && !(workforcePatch && workspace.patchAppliedRunId === run.id))) {
      const missing = [];
      for (const item of result.analysis?.missingInformation || []) if (readable(item)) missing.push(readable(item));
      connection(readable(result.error) || missing.slice(0, 2).join(' · ') || '확인된 근거까지 결과를 정리했습니다. 실행 기록을 확인해 주세요.', result.status === 'FAILED' ? 'error' : 'info', '추가 확인이 필요한 응답이에요');
    }
    state.run = null; setBusy(false);
    if (autoCalculate && workspace.view === 'workforce') {
      try {
        workforcePayload(workspace.draft, workspace.baselineContext);
        workforceProfitRequest(workspace.draft, workforceProfitContext());
        await perform(calculateWorkforce);
      } catch (error) {
        workspace.previousResult = null; workspace.error = error.message; workspace.focus = 'settings';
        workspace.chatFocus = workspace.draft.scenarios.some(item => item.events.some(event => !event.month)
          || item.payAdjustment?.ratePercent && !item.payAdjustment.month) ? 'month' : 'baseline';
        renderDashboard(true); focusWorkforcePreview();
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
 * Side Effects: 보고서 모달을 닫고 질문 문맥·입력만 갱신. 보내기 전에는 모델 호출 없음.
 */
function openReportFollowup(organizationId, explanationId) {
  const report = state.report;
  if (report?.kind !== 'MONTHLY_REPORT' || !monthlyReportMarkup(report)) throw new Error('현재 기준의 월간 보고를 다시 열어 주세요.');
  sameRevision(state.analysis, report.analysis);
  const row = report.monthly.organizations.find(item => item.organization.id === organizationId);
  const card = row?.explanations.find(item => item.explanationId === explanationId);
  if (!card) throw new Error('보고서에서 확인한 수락 소명을 선택해 주세요.');
  const question = '이 소명의 추가 확인 요청과 개선 조치 검토안을 준비해줘. 필요한 증빙과 전망 반영 여부를 확인할 질문을 작성하고 담당자·기한은 미지정으로 남겨줘.';
  caseRequest?.abort(); caseRequest = null;
  dashboard.context = { label: `${row.organization.name} · ${card.item}`, question, organizationId,
    explanation: { explanationId, item: card.item, gapWon: card.gapAmount, reason: card.answer, comparison: 'ACTUAL_VS_PLAN' },
    caseBasis: report.basis, caseOriginal: card.answer };
  $('reportDialog').close(); $('dashboardCaseSource').open = true;
  $('intentInput').value = question; showWorkspace(); $('intentInput').focus();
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
 * 계정별 서버 이력에서 손익 조회 대화만 표시한다.
 * Args: 없음. Returns: 없음. Raises: 이력 API 오류.
 * Side Effects: 이력 조회와 모달 표시.
 */
async function openHistory() {
  if (!state.actor) { await openAuth(); return; }
  const result = await request('/api/analyses'); state.history = (result.items || []).filter(item => item.mode === 'PNL_QUERY');
  let html = '';
  for (const item of state.history) html += `<button class="history-item" data-history-id="${esc(item.id)}"><div><b>${esc(item.title || `${item.basis?.year}년 ${item.basis?.month}월 손익 조회`)}</b><span>${esc(item.basis?.label || item.basisLabel || '')} · 분석 버전 ${esc(item.revision)}</span></div><span class="history-current">불러오기</span></button>`;
  $('historyBody').innerHTML = html || '<div class="empty-state">아직 시작한 손익 대화가 없어요.</div>'; openDialog('historyDialog');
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
    $('intentInput').value = button.dataset.workforcePrompt;
    $('intentInput').focus(); return;
  }
  if (button.dataset.workforceChat) {
    const key = button.dataset.workforceChat;
    const settings = ['baseline', 'cost-setting', 'events', 'month', 'pay-rate'];
    if (![...settings, 'overview', 'cost', 'headcount', 'profit'].includes(key)) return;
    if (state.busy || state.run) return;
    workspace.chatFocus = key;
    workspace.editor = null;
    if (!settings.includes(key)) workspace.focus = key;
    renderDashboard(true);
    if (!settings.includes(key)) focusWorkforcePreview();
    return;
  }
  if (button.hasAttribute('data-workforce-show-profit') && workspace.result?.profitComparison) {
    openWorkspace(workspace.result.profitComparison.scope.type === 'COMPANY' ? 'company' : 'organizations');
    return;
  }
  if (button.hasAttribute('data-workforce-clear-profit')) { invalidateWorkforceResult(); renderDashboard(true); return; }
  if (button.dataset.workspaceView) { openWorkspace(button.dataset.workspaceView); return; }
  if (button.dataset.workforceAction) {
    try {
      if (editWorkforceRows(workspace.draft, button.dataset)) { invalidateWorkforceResult(); renderDashboard(true); }
    } catch (error) { workspace.error = error.message; text('workforceError', error.message); $('workforceError').hidden = false; }
    return;
  }
  if (button.hasAttribute('data-close')) { button.closest('dialog')?.close(); return; }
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
  if (button.dataset.dashboardTopic) { openDashboardChat(button.dataset.dashboardTopic, button.dataset.dashboardOrganization, button.dataset.dashboardCase); return; }
  if (button.dataset.followupPrompt && dashboard.context?.explanation) {
    const prompts = {
      request: '이 소명을 근거로 조직에 추가 확인할 요청 초안을 작성해줘. 관련 후속조치도 정리하고 담당자와 기한은 미지정으로 남겨줘.',
      action: '이 소명에 대한 개선 조치 검토안을 만들어줘. 조치별 확인할 증빙과 담당자·기한을 정리하고, 조직에 추가 확인할 요청 초안도 작성해줘. 확인되지 않은 개선 효과와 담당·기한은 만들지 마.'
    };
    if (prompts[button.dataset.followupPrompt]) { $('intentInput').value = prompts[button.dataset.followupPrompt]; $('intentInput').focus(); } return;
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
      if ($('intentInput').value === dashboard.context?.question) $('intentInput').value = '';
      caseRequest?.abort(); caseRequest = null; dashboard.context = null; showWorkspace(); $('intentInput').focus(); break;
    case 'dashboardCaseRead': void loadDashboardCase(); break;
    case 'accountBtn': case 'connectBtn': void openAuth(); break;
    case 'newChat':
      clearBasisResult(); openWorkspace('company'); intentState.pending = ''; $('intentInput').value = ''; $('connectionPanel').hidden = true; $('intentInput').focus(); break;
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
  event.preventDefault();
  if (event.target.id === 'intentForm') void perform(submitIntent);
  if (event.target.id === 'workforceForm' && event.target.reportValidity()) void perform(calculateWorkforce);
}

/**
 * 기준본과 월간 보고서 선택 변경을 처리한다.
 * Args: event(change 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 기준 변경 시 이전 문맥을 비우고 해당 대시보드를 조회한다.
 */
function handleChange(event) {
  const target = event.target;
  if (target.dataset.workforceInlineField) {
    void commitWorkforceInlineField(target.dataset.workforceInlineField, target.value); return;
  }
  if (target.hasAttribute?.('data-workforce-inline-scenario') || target.hasAttribute?.('data-workforce-preview-scenario')
    || target.hasAttribute?.('data-workforce-profit-scenario')) {
    if (state.busy || state.run) return;
    if (workspace.draft.scenarios.some(item => item.id === target.value)) {
      workspace.profitScenarioId = target.value; workspace.eventId = ''; workspace.editor = null;
      renderDashboard(true);
    }
    return;
  }
  if (target.hasAttribute?.('data-workforce-inline-event')) {
    if (state.busy || state.run) return;
    const scenario = workspace.draft.scenarios.find(item => item.id === workspace.editor?.scenarioId);
    if (scenario?.events.some(item => item.id === target.value)) {
      workspace.eventId = target.value; workspace.editor = null; renderWorkforceChat();
    }
    return;
  }
  if (target.dataset.workforceField) {
    try {
      if (updateWorkforceField(workspace.draft, target.dataset, target.value)) {
        invalidateWorkforceResult();
        if (['type', 'moneyUnit', 'profitTarget', 'baselineMode'].includes(target.dataset.workforceField)) renderDashboard(true);
        else refreshWorkforceMoneyHints();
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
  if (event.target.dataset.workforceInlineField) {
    if (state.busy || state.run || !workspace.editor) return;
    workspace.editor.values[event.target.dataset.workforceInlineField] = event.target.value;
    workspace.editor.dirty = true;
    return;
  }
  if (event.target.dataset.workforceField) {
    if (['moneyUnit', 'baselineMode', 'profitTarget'].includes(event.target.dataset.workforceField)) return;
    if (updateWorkforceField(workspace.draft, event.target.dataset, event.target.value)) {
      invalidateWorkforceResult(); refreshWorkforceMoneyHints(); renderWorkforceChat();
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
 * 조합 중이 아닌 Enter로 채팅 설정을 적용하거나 대화를 전송한다.
 * Args: event(keydown 이벤트). Returns: 없음. Raises: 없음.
 * Side Effects: 설정 입력은 직접 계산에 연결하고 대화 입력은 제출한다. Shift+Enter와 IME 조합은 유지한다.
 */
function handleKeydown(event) {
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
document.addEventListener('submit', handleSubmit);
document.addEventListener('change', handleChange);
document.addEventListener('input', handleInput);
document.addEventListener('keydown', handleKeydown);
document.addEventListener('close', syncDialogScroll, true);
showWorkspace();
renderDashboard();
setBusy(false);
void perform(bootstrap);
