import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';
import * as presentation from './presentation.js';
import * as numbers from './display-numbers.js';
import * as review from './review-flow.js';
import * as templates from './template-preview.js';
import * as monthlyPnl from './monthly-pnl.js';
import * as dashboardView from './dashboard-view.js';
import * as followup from './followup-view.js';
import * as monthlyReport from './monthly-report-view.js';
import * as workforceView from './workforce-view.js';
import * as workforceState from './workforce-state.js';
import * as workforceMoney from './workforce-money.js';
import * as workforceProfit from './workforce-profit-view.js';
import * as workforceChat from './workforce-chat-view.js';

const appSource = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const initialHtml = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

/**
 * 앱에서 사용하는 클래스 목록의 최소 메모리 대역을 만든다.
 * Args: 없음. Returns: add/remove/toggle/contains 인터페이스.
 * Raises: 없음. Side Effects: 반환 객체의 Set만 갱신한다.
 */
function classList() {
  const values = new Set();
  return {
    /** 목적: 클래스 추가. Args: names 목록. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
    add(...names) { for (const name of names) values.add(name); },
    /** 목적: 클래스 제거. Args: names 목록. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
    remove(...names) { for (const name of names) values.delete(name); },
    /** 목적: 조건부 클래스 전환. Args: name, force. Returns: 없음. Raises: 없음. Side Effects: Set 변경. */
    toggle(name, force = !values.has(name)) { if (force) values.add(name); else values.delete(name); },
    /** 목적: 클래스 조회. Args: name. Returns: 존재 여부. Raises: 없음. Side Effects: 없음. */
    contains(name) { return values.has(name); }
  };
}

/** HTML 배치 없이 앱 상태 갱신에 필요한 요소 속성만 보관하는 대역. */
class MemoryElement {
  /** 목적: 요소 상태 초기화. Args: document, tag, attributes, owner. Returns: 없음. Raises: 없음. Side Effects: 메모리 생성. */
  constructor(document, tag = 'div', attributes = {}, owner = null) {
    this.document = document; this.tagName = tag.toUpperCase(); this.attributes = attributes; this.owner = owner;
    this.id = attributes.id || ''; this.dataset = {}; this.style = {}; this.classList = classList();
    this.children = []; this.options = []; this.value = attributes.value || ''; this.textContent = '';
    this.hidden = Object.hasOwn(attributes, 'hidden'); this.disabled = Object.hasOwn(attributes, 'disabled');
    this.open = false; this.type = attributes.type || ''; this.markup = ''; this.scrollHeight = 0;
    for (const [key, value] of Object.entries(attributes)) {
      if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    }
  }
  /** 목적: 현재 문자열 조회. Args: 없음. Returns: HTML. Raises: 없음. Side Effects: 없음. */
  get innerHTML() { return this.markup; }
  /** 목적: 실제 렌더러 출력의 ID·필드 등록. Args: html. Returns: 없음. Raises: 없음. Side Effects: 메모리 요소 교체. */
  set innerHTML(html) {
    this.document.elements = this.document.elements.filter(node => node.owner !== this);
    this.markup = html; this.children = [];
    this.document.parse(html, this);
  }
  /** 목적: 자식 수 조회. Args: 없음. Returns: 개수. Raises: 없음. Side Effects: 없음. */
  get childElementCount() { return this.children.length; }
  /** 목적: 현재 선택 옵션 조회. Args: 없음. Returns: 옵션 배열. Raises: 없음. Side Effects: 없음. */
  get selectedOptions() { return this.options.filter(option => option.value === this.value).slice(0, 1); }
  /** 목적: 속성 갱신. Args: name, value. Returns: 없음. Raises: 없음. Side Effects: 메모리 변경. */
  setAttribute(name, value) { this.attributes[name] = value; }
  /** 목적: 속성 존재 조회. Args: name. Returns: 존재 여부. Raises: 없음. Side Effects: 없음. */
  hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
  /** 목적: 대화 요소 추가. Args: nodes. Returns: 없음. Raises: 없음. Side Effects: 자식 목록 변경. */
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  /** 목적: 자식·옵션 교체. Args: nodes. Returns: 없음. Raises: 없음. Side Effects: 자식·선택값 변경. */
  replaceChildren(...nodes) {
    this.children = nodes;
    if (this.tagName === 'SELECT') { this.options = nodes; this.value = nodes[0]?.value || ''; }
  }
  /** 목적: 선택 옵션 추가. Args: option. Returns: 없음. Raises: 없음. Side Effects: 옵션 목록 변경. */
  add(option) { this.options.push(option); }
  /** 목적: 모달 닫기. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: open 변경. */
  close() { this.open = false; }
  /** 목적: 모달 열기. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: open 변경. */
  showModal() { this.open = true; }
  /** 목적: 포커스 기록. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: activeElement 변경. */
  focus() { this.document.activeElement = this; }
  /** 목적: 화면 내 결과 이동 요청 기록. Args: options. Returns: 없음. Raises: 없음. Side Effects: 메모리 이동 옵션 기록. */
  scrollIntoView(options) { this.scrollOptions = options; }
  /** 목적: 선택 이벤트에서 버튼 식별. Args: selector. Returns: 대응 요소 또는 null. Raises: 없음. Side Effects: 없음. */
  closest(selector) { return this.tagName.toLowerCase() === selector ? this : this.parent?.closest(selector) || null; }
  /** 목적: 요소 범위 내 필드 탐색. Args: selector. Returns: 요소 배열. Raises: 없음. Side Effects: 없음. */
  querySelectorAll(selector) { return this.document.querySelectorAll(selector).filter(node => node.owner === this); }
  /** 목적: 합성 폼 유효성 반환. Args: 없음. Returns: boolean. Raises: 없음. Side Effects: 없음. */
  reportValidity() { return this.valid !== false; }
  /** 목적: 입력 오류 기록. Args: message. Returns: 없음. Raises: 없음. Side Effects: 메모리 변경. */
  setCustomValidity(message) { this.validationMessage = message; }
}

/** 실제 HTML의 ID와 동적 필드만 해석하는 메모리 문서. 레이아웃이나 브라우저를 모사하지 않는다. */
class MemoryDocument {
  /** 목적: 정적 DOM 등록. Args: html. Returns: 없음. Raises: 없음. Side Effects: 메모리 생성. */
  constructor(html) {
    this.elements = []; this.listeners = new Map(); this.body = new MemoryElement(this, 'body');
    this.parse(html);
  }
  /** 목적: 렌더링 문자열의 태그·속성을 등록. Args: html, owner. Returns: 없음. Raises: 없음. Side Effects: 요소 목록 변경. */
  parse(html, owner = null) {
    for (const match of html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
      const attributes = {};
      for (const attribute of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attributes[attribute[1]] = attribute[2] ?? '';
      this.elements.push(new MemoryElement(this, match[1], attributes, owner));
    }
  }
  /** 목적: 등록 ID 조회. Args: id. Returns: 요소 또는 null. Raises: 없음. Side Effects: 없음. */
  getElementById(id) { return this.elements.find(node => node.id === id) || null; }
  /** 목적: 새 대화 요소 생성. Args: tag. Returns: 요소. Raises: 없음. Side Effects: 메모리 생성. */
  createElement(tag) { return new MemoryElement(this, tag); }
  /** 목적: 실제 앱 이벤트 핸들러 등록. Args: type, callback. Returns: 없음. Raises: 없음. Side Effects: 등록 목록 변경. */
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  /** 목적: 단일 요소 조회. Args: selector. Returns: 요소 또는 null. Raises: 없음. Side Effects: 없음. */
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  /** 목적: 앱에서 사용하는 필드 선택자 조회. Args: selector. Returns: 일치 요소 배열. Raises: 없음. Side Effects: 없음. */
  querySelectorAll(selector) {
    return this.elements.filter(node => selector.split(',').some(raw => {
      const part = raw.trim();
      if (part === '#workforceForm button[type="submit"]') return node.owner?.id === 'dashboardView' && node.tagName === 'BUTTON' && node.type === 'submit';
      if (part === 'dialog[open]') return node.tagName === 'DIALOG' && node.open;
      if (part.startsWith('#')) return node.id === part.slice(1);
      const attribute = part.match(/^\[([^\]]+)\]$/);
      return attribute ? node.hasAttribute(attribute[1]) : false;
    }));
  }
  /** 목적: 실제 등록 핸들러로 합성 사용자 이벤트 전달. Args: type, target, properties(키·IME 등 추가 이벤트 속성). Returns: 핸들러 결과. Raises: 핸들러 오류. Side Effects: 앱 상태 변경. */
  emit(type, target, properties = {}) { return this.listeners.get(type)?.({ target, preventDefault() {}, ...properties }); }
}

/**
 * 실제 app.js를 실제 표시·상태 모듈과 함께 평가하고 HTTP·DOM만 대체한다.
 * Args: 없음. Returns: 앱 메모리·등록 이벤트·API 응답 대역.
 * Raises: 미등록 API 호출 또는 실제 앱 초기화 오류.
 * Side Effects: vm 메모리만 생성한다. 파일·네트워크·브라우저·실제 타이머는 사용하지 않는다.
 */
function harness() {
  const document = new MemoryDocument(initialHtml), calls = [], replies = new Map(), timers = new Map();
  let timerId = 0;
  /** 목적: 합성 API 호출 기록과 준비 응답 반환. Args: path, options. Returns: 응답 Promise. Raises: 미등록 호출. Side Effects: 메모리 기록. */
  async function request(path, options = {}) {
    calls.push({ path, method: options.method || 'GET', body: options.body === undefined ? undefined : structuredClone(options.body) });
    const queue = replies.get(path);
    if (!queue?.length) throw new Error(`준비되지 않은 API: ${path}`);
    const reply = queue.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  }
  /** 목적: 선택 옵션 대역 생성. Args: label, value. Returns: 옵션 객체. Raises: 없음. Side Effects: 메모리 생성. */
  function Option(label, value = '') { this.textContent = label; this.value = value; }
  const context = vm.createContext({ ...presentation, ...numbers, ...review, ...templates, ...monthlyPnl,
    ...dashboardView, ...followup, ...monthlyReport, ...workforceView, ...workforceState, ...workforceMoney, ...workforceProfit, ...workforceChat,
    esc: presentation.escapeHtml, document, request, Option, structuredClone, AbortController, URLSearchParams,
    window: { confirm: () => true }, navigator: {},
    /** 목적: 타이머 등록만 수행. Args: callback. Returns: ID. Raises: 없음. Side Effects: 메모리 기록. */
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    /** 목적: 합성 타이머 취소. Args: id. Returns: 없음. Raises: 없음. Side Effects: 메모리 삭제. */
    clearTimeout(id) { timers.delete(id); }
  });
  assert.equal((appSource.match(/^void perform\(bootstrap\);$/gm) || []).length, 1);
  const executable = appSource.replace(/^import .*;\n/gm, '').replace(/^void perform\(bootstrap\);$/m, '');
  vm.runInContext(`${executable}\nglobalThis.appUnderTest = { state, workspace, dashboard, timeline, pollRun, applyWorkspaceSelection, calculateWorkforce, clearAnalysisSession, perform, renderDashboard, loadWorkforceBaselines, sendPrompt };`, context);
  return { app: context.appUnderTest, document, calls, timers,
    /** 목적: 다음 요청 응답 예약. Args: path, response. Returns: 없음. Raises: 없음. Side Effects: 응답 큐 변경. */
    reply(path, response) { const queue = replies.get(path) || []; queue.push(response); replies.set(path, queue); } };
}

/**
 * 현재 실행과 같은 두 채용 시나리오를 가진 완료 응답을 만든다.
 * Args: runId(실행 ID). Returns: 손익 조회 분석과 완료 실행 DTO.
 * Raises: 없음. Side Effects: 합성 메모리만 생성한다.
 */
function completedRun(runId = 'run-workforce') {
  const analysis = { id: 'analysis-query', revision: 2, mode: 'PNL_QUERY', goal: null, metrics: null,
    basis: { id: '35', year: 2026, month: 10, label: '합성 확정본' },
    candidates: [], scenarios: [], evidence: [], warnings: [], missingInformation: [],
    workspaceSelection: { view: 'workforce', selectedRunId: runId, scenarios: [
      { name: '100명 채용', hires: 100, exits: 0, month: null }, { name: '200명 채용', hires: 200, exits: 0, month: null }] } };
  return { id: runId, status: 'COMPLETED', analysis, answer: '인력 시뮬레이션 화면을 열었습니다.', actions: [], citations: [], trace: [] };
}

/**
 * 현재 초안 버전에 한정된 자연어 변경 도구의 완료 응답을 만든다.
 * Args: h(메모리 앱), runId(실행 ID), patch(도구가 반환한 변경 계약), revision(요청 당시 초안 버전).
 * Returns: 실제 완료 실행 DTO의 합성 변경 응답.
 * Raises: 없음. Side Effects: 합성 객체만 생성하며 입력 변경·계산·모델 호출 없음.
 */
function patchedRun(h, runId, patch, revision = h.app.workspace.revision) {
  const response = completedRun(runId);
  response.analysis.revision = h.app.state.analysis.revision + 1;
  response.analysis.workspaceSelection = { view: 'workforce', selectedRunId: runId,
    expectedWorkforceRevision: revision,
    workforcePatch: { settings: {}, scenarioUpdates: [], replaceScenarios: false, focus: 'overview', autoCalculate: true, ...patch } };
  response.answer = '인력 가정을 반영했습니다.';
  return response;
}

/**
 * 실제 대화 요청과 완료 폴링에 합성 도구 응답을 연결한다.
 * Args: h(메모리 앱), runId(새 실행 ID), patch(구조화 변경), message(사용자 원문).
 * Returns: 없음. Raises: 실제 요청·응답 계약 오류.
 * Side Effects: 앱 대화·폴링·후속 계산 흐름과 메모리 API 기록을 갱신한다.
 */
async function finishPreviewChat(h, runId, patch, message) {
  h.reply(`/api/analyses/${h.app.state.analysis.id}/chat`, { id: runId, status: 'QUEUED' });
  h.reply(`/api/runs/${runId}`, patchedRun(h, runId, patch));
  await h.app.sendPrompt(message); await nextTurn();
}

/**
 * 실제 폴링에 완료 응답을 전달해 초기 전사 화면에서 인력 화면까지 전환한다.
 * Args: h(메모리 앱), organizationId(처음 선택한 실제 합성 조직 또는 null), baselineMode(직접 입력 또는 목업 기준).
 * Returns: 없음.
 * Raises: AssertionError 실행 종료 실패. Side Effects: 실제 앱 상태와 메모리 DOM 변경.
 */
async function finishWorkspaceRun(h, organizationId = null, baselineMode = 'manual') {
  const response = completedRun();
  h.app.workspace.draft.baselineMode = baselineMode;
  h.app.state.config = { year: 2026, modelConfigured: true };
  h.app.state.actor = { id: '1', name: '합성 기획자' };
  h.app.state.bases = [response.analysis.basis]; h.app.state.year = 2026;
  h.app.state.analysis = { ...response.analysis, revision: 1, workspaceSelection: undefined };
  h.app.state.run = { id: response.id, analysisId: response.analysis.id, epoch: h.app.state.epoch, status: 'RUNNING', failures: 0 };
  h.app.dashboard.status = 'ready';
  h.app.dashboard.snapshot = { basis: response.analysis.basis, monthly: { status: 'AVAILABLE',
    organizations: [{ organization: { id: '7', name: '합성사업부', code: 'S7' } }] } };
  if (organizationId) h.app.dashboard.context = { organizationId, label: '합성사업부', question: '선택 질문' };
  const basis = h.document.getElementById('basisSelect');
  basis.value = '35'; basis.options = [{ value: '35', textContent: '합성 확정본' }];
  h.reply(`/api/runs/${response.id}`, response);
  await h.app.pollRun();
  assert.equal(h.app.state.run, null);
  assert.equal(h.app.state.busy, false);
}

/**
 * 실제 input 핸들러에 수동 입력을 전달한다.
 * Args: h, field, value, scenarioIndex(선택 이벤트의 시나리오 순번).
 * Returns: 없음. Raises: 없음. Side Effects: 실제 초안과 계산 결과 상태 갱신.
 */
function enter(h, field, value, scenarioIndex = null) {
  const scenario = scenarioIndex === null ? null : h.app.workspace.draft.scenarios[scenarioIndex];
  h.document.emit('input', { dataset: { workforceField: field, ...(scenario ? {
    workforceScenario: scenario.id, workforceEvent: scenario.events[0].id } : {}) }, value });
}

/**
 * 사용자가 확인한 기준과 적용월을 실제 입력 이벤트로 채운다.
 * Args: h. Returns: 없음. Raises: 없음. Side Effects: 실제 편집 초안 변경.
 */
function fillAssumptions(h) {
  enter(h, 'baselineHeadcount', '300'); enter(h, 'annualCostPerPersonWon', '6000');
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  changeProfitTarget(h, 'none');
}

/**
 * 실제 변경 핸들러로 손익 연결 대상을 고른다.
 * Args: h(메모리 앱), value(company·none·실제 조직 ID).
 * Returns: 없음. Raises: 없음. Side Effects: 입력 초안과 연결 문맥을 갱신한다.
 */
function changeProfitTarget(h, value) {
  h.document.emit('change', { dataset: { workforceField: 'profitTarget' }, value });
}

/**
 * 실제 대화 키워드를 눌러 해당 조건의 인라인 편집기를 연다.
 * Args: h(메모리 앱), key(설정 또는 보기 키워드).
 * Returns: 없음. Raises: AssertionError 해당 버튼이 없을 때.
 * Side Effects: 실제 앱 선택과 메모리 DOM만 갱신한다.
 */
function openInlineEditor(h, key) {
  const button = h.document.querySelectorAll('[data-workforce-chat]').find(node => node.dataset.workforceChat === key);
  assert.ok(button, `대화 키워드 ${key}`);
  h.document.emit('click', button);
}

/**
 * 렌더된 인라인 필드에 실제 입력·확정 변경 이벤트를 순서대로 전달한다.
 * Args: h(메모리 앱), field(인라인 필드), value(입력 문자열).
 * Returns: 변경 이벤트 대상. Raises: AssertionError 필드가 없을 때.
 * Side Effects: 앱 편집 초안·유효한 경우 계산 요청·메모리 DOM 갱신.
 */
async function changeInlineField(h, field, value) {
  const input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === field);
  assert.ok(input, `인라인 필드 ${field}`);
  input.value = value; h.document.emit('input', input); h.document.emit('change', input);
  await nextTurn();
  return input;
}

/**
 * 인라인 시나리오·이벤트 또는 보기 시나리오 선택을 변경한다.
 * Args: h(메모리 앱), attribute(선택기 data 속성), value(실제 선택 ID).
 * Returns: 없음. Raises: AssertionError 선택기가 없을 때.
 * Side Effects: 실제 선택 핸들러와 메모리 DOM 갱신.
 */
async function selectInlineChoice(h, attribute, value) {
  const select = h.document.querySelector(`[${attribute}]`);
  assert.ok(select, `선택기 ${attribute}`);
  select.value = value; h.document.emit('change', select); await nextTurn();
}

/**
 * 렌더된 증감 또는 프리셋 버튼을 눌러 직접 값 변경을 수행한다.
 * Args: h(메모리 앱), attribute(버튼 data 속성), value(증감 또는 프리셋), target(대상 필드).
 * Returns: 없음. Raises: AssertionError 버튼이 없을 때.
 * Side Effects: 실제 클릭 핸들러·유효한 경우 계산 요청·메모리 DOM 갱신.
 */
async function clickInlineControl(h, attribute, value, target) {
  const button = h.document.querySelectorAll(`[${attribute}]`).find(node => node.attributes[attribute] === value
    && node.dataset.workforceInlineTarget === target);
  assert.ok(button, `인라인 동작 ${target} ${value}`);
  h.document.emit('click', button); await nextTurn();
}

/**
 * 기준 출처와 범위를 대조할 읽기 전용 목업 응답을 만든다.
 * Args: year(지원 연도). Returns: 전사·두 조직의 합성 기준 목록.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다. 실제 목업 파일이나 업무 데이터를 읽지 않는다.
 */
function mockBaselineCatalog(year = 2026) {
  return { kind: 'WORKFORCE_BASELINES', source: 'MOCK', datasetId: `workforce-demo-${year}-v1`,
    label: `${year} 인력 기준 (목업)`, year, asOf: `${year}-01-01`, items: [
      { organizationId: null, organizationName: '전사', organizationCode: null, headcount: 300,
        annualCostPerPersonWon: '60000000', annualCostWon: '18000000000' },
      { organizationId: '7', organizationName: '합성사업부', organizationCode: 'S7', headcount: 40,
        annualCostPerPersonWon: '70000000', annualCostWon: '2800000000' },
      { organizationId: '8', organizationName: '합성지원부', organizationCode: 'S8', headcount: 60,
        annualCostPerPersonWon: '80000000', annualCostWon: '4800000000' }
    ] };
}

/**
 * 렌더링된 공통 단위 선택기에 실제 input·change 순서로 변경을 전달한다.
 * Args: h(메모리 앱), value(새 표시 단위).
 * Returns: 변경 이벤트의 대상 요소. Raises: AssertionError 선택기가 없을 때.
 * Side Effects: 실제 단위 변경 핸들러와 메모리 DOM을 갱신한다.
 */
function changeUnit(h, value) {
  const select = h.document.querySelectorAll('[data-workforce-field]').find(node => node.dataset.workforceField === 'moneyUnit');
  assert.ok(select);
  select.value = value;
  h.document.emit('input', select);
  h.document.emit('change', select);
  return select;
}

/**
 * UI가 금액을 재계산하지 않고 그대로 표시할 합성 서버 결과를 만든다.
 * Args: 없음. Returns: 계산 결과 DTO.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function simulationResult() {
  return { kind: 'WORKFORCE_SIMULATION', year: 2026,
    baseline: { headcount: 300, annualCostWon: '18000000000', monthlyCostWon: '1500000000' },
    scenarios: [{ id: 'scenario-1', name: '100명 채용', endingHeadcount: 400, annualCostWon: '22500000000', deltaCostWon: '4500000000', operatingProfitImpactWon: '-4500000000', months: [] },
      { id: 'scenario-2', name: '200명 채용', endingHeadcount: 500, annualCostWon: '24000000000', deltaCostWon: '6000000000', operatingProfitImpactWon: '-6000000000', months: [] }], assumptions: ['합성 계산 결과'] };
}

/**
 * 같은 확정본의 월별 맨먼스·비용·손익 연결 결과를 만든다.
 * Args: organizationId(전사는 null, 조직은 실제 합성 ID).
 * Returns: 실제 표시 계약을 따르는 합성 서버 결과.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다. 업무 API·파일을 사용하지 않는다.
 */
function linkedSimulationResult(organizationId = null) {
  const result = simulationResult(), basis = completedRun().analysis.basis;
  result.inputs = { year: 2026 };
  result.baseline.annualManMonths = 3600;
  result.scenarios.forEach((scenario, index) => {
    const start = index ? 7 : 4, added = index ? 200 : 100, delta = index ? '1000000000' : '500000000';
    scenario.annualManMonths = index ? 4800 : 4500; scenario.deltaManMonths = index ? 1200 : 900;
    scenario.months = Array.from({ length: 12 }, (_, ordinal) => ({ month: ordinal + 1,
      headcount: ordinal + 1 >= start ? 300 + added : 300, manMonths: ordinal + 1 >= start ? 300 + added : 300,
      deltaManMonths: ordinal + 1 >= start ? added : 0, deltaCostWon: ordinal + 1 >= start ? delta : '0',
      costWon: ordinal + 1 >= start ? index ? '2500000000' : '2000000000' : '1500000000',
      operatingProfitImpactWon: ordinal + 1 >= start ? `-${delta}` : '0' }));
  });
  result.profitComparison = { basis, scope: { type: organizationId ? 'ORGANIZATION' : 'COMPANY', organizationId,
    name: organizationId ? '합성사업부' : '전사' }, status: 'AVAILABLE', note: '합성 실적에 비용 증감만 반영',
    months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1,
      status: index < 10 ? 'AVAILABLE' : 'AFTER_BASIS',
      basis: index < 10 ? index === 9 ? basis : { id: String(index + 25), year: 2026, month: index + 1, label: `합성 ${index + 1}월` } : null,
      actualWon: index < 10 ? '10000000000' : null, planWon: index < 10 ? '11000000000' : null,
      gapWon: index < 10 ? '-1000000000' : null,
      planSource: index < 10 ? { status: 'AVAILABLE', label: '합성 승인 계획', year: 2026, fromMonth: index + 1, toMonth: index + 1 } : null })),
    scenarios: result.scenarios.map((scenario, index) => ({ id: scenario.id, name: scenario.name,
      months: scenario.months.map(month => ({ month: month.month,
        baselineOperatingProfitWon: month.month <= 10 ? '10000000000' : null,
        adjustedOperatingProfitWon: month.month > 10 ? null : month.deltaManMonths ? index ? '9000000000' : '9500000000' : '10000000000',
        baselineGapWon: month.month <= 10 ? '-1000000000' : null,
        adjustedGapWon: month.month > 10 ? null : month.deltaManMonths ? index ? '-2000000000' : '-1500000000' : '-1000000000',
        operatingProfitImpactWon: month.operatingProfitImpactWon })) })) };
  return result;
}

/**
 * 전사 목업 기준과 같은 입력·출처를 가진 손익 연결 응답을 만든다.
 * Args: 없음. Returns: 전사 합성 계산 결과와 고정 목업 출처.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 서버 계산을 실행하지 않는다.
 */
function mockSimulationResult() {
  const result = linkedSimulationResult(), catalog = mockBaselineCatalog(), item = catalog.items[0];
  result.source = 'MOCK_BASELINE';
  result.inputs = { year: catalog.year, baselineHeadcount: item.headcount, annualCostPerPersonWon: item.annualCostPerPersonWon };
  result.baselineSource = { source: catalog.source, datasetId: catalog.datasetId, label: catalog.label,
    year: catalog.year, asOf: catalog.asOf, ...item };
  return result;
}

/**
 * 늦은 API 응답을 수동 완료할 Promise를 만든다.
 * Args: 없음. Returns: promise와 resolve/reject.
 * Raises: 없음. Side Effects: 메모리 Promise만 생성한다.
 */
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

test('실제 pollRun이 기본 전사 화면을 인력 화면으로 바꾸고 기준·적용월은 비워 둔다', async () => {
  const h = harness();
  assert.equal(h.app.workspace.view, 'company');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-workspace-mode="company"/);
  assert.equal(h.document.getElementById('workforceForm'), null);
  await finishWorkspaceRun(h);
  assert.equal(h.app.workspace.view, 'workforce');
  assert.equal(h.app.workspace.selectionKey, 'run-workforce');
  assert.deepEqual(h.app.workspace.draft.scenarios.map(item => item.events[0].count), ['100', '200']);
  assert.equal(h.app.workspace.draft.baselineHeadcount, '');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '');
  assert.equal(h.app.workspace.draft.moneyUnit, 'manwon');
  assert.ok(h.app.workspace.draft.scenarios.every(item => item.events[0].month === ''));
  assert.equal(h.document.getElementById('basisStrip').hidden, false);
  assert.equal(h.app.workspace.draft.profitTarget, 'company');
  assert.equal(h.document.getElementById('dashboardChatTitle').textContent, '인력 시뮬레이션');
  assert.equal(h.document.getElementById('dashboardChatBasis').textContent, '직접 입력 · 가정 비교');
  assert.equal(h.document.getElementById('extraMessages').childElementCount, 1);
  assert.deepEqual(h.calls.map(call => call.path), ['/api/runs/run-workforce']);
  await h.app.calculateWorkforce();
  assert.match(h.app.workspace.error, /인건비.*입력/);
  assert.equal(h.calls.length, 1);
  enter(h, 'baselineHeadcount', '300'); enter(h, 'annualCostPerPersonWon', '6000');
  await h.app.calculateWorkforce();
  assert.match(h.app.workspace.error, /적용월.*입력/);
  assert.equal(h.calls.length, 1);
});

test('실제 폼 입력·제출이 계산 계약으로 POST하고 입력 수정은 결과만 숨긴다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', simulationResult());
  h.document.emit('submit', h.document.getElementById('workforceForm'));
  await nextTurn();
  const post = h.calls.find(call => call.path === '/api/workforce/simulate');
  assert.equal(post.method, 'POST');
  assert.deepEqual(post.body, { year: 2026, baselineHeadcount: 300, annualCostPerPersonWon: '60000000', scenarios: [
    { id: 'scenario-1', name: '100명 채용', events: [{ type: 'HIRE', count: 100, month: 4 }] },
    { id: 'scenario-2', name: '200명 채용', events: [{ type: 'HIRE', count: 200, month: 7 }] }] });
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /시나리오 비교/);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /22,500,000,000원/);
  assert.equal(h.document.getElementById('workforceResults').hidden, false);
  assert.equal(h.document.getElementById('workforceForm').attributes['aria-busy'], 'false');
  assert.equal(h.app.state.busy, false);
  const form = h.document.getElementById('workforceForm');
  enter(h, 'baselineHeadcount', '301');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.document.getElementById('workforceResults').hidden, true);
  assert.equal(h.document.getElementById('workforceForm'), form);
  assert.equal(h.app.workspace.draft.baselineHeadcount, '301');
  assert.equal(h.calls.length, 2);
});

test('다른 실행의 선택과 재적용을 막고 새 시나리오에서도 수동 기준은 보존한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const before = JSON.stringify(h.app.workspace.draft);
  h.app.applyWorkspaceSelection({ view: 'company', selectedRunId: 'old-run' }, 'new-run');
  h.app.applyWorkspaceSelection(completedRun().analysis.workspaceSelection, 'run-workforce');
  assert.equal(h.app.workspace.view, 'workforce');
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  h.app.applyWorkspaceSelection({ view: 'workforce', selectedRunId: 'run-next', scenarios: [{ name: '추가 채용', hires: 50, month: null }] }, 'run-next');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '6000');
  assert.equal(h.app.workspace.draft.moneyUnit, 'manwon');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '50');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '');
});

test('계산 중 입력을 바꾸거나 전사 화면으로 돌아가면 늦은 결과를 폐기한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const first = deferred(); h.reply('/api/workforce/simulate', first.promise);
  const pending = h.app.calculateWorkforce();
  enter(h, 'month', '5', 0); first.resolve(simulationResult()); await pending;
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '5');
  const second = deferred(); h.reply('/api/workforce/simulate', second.promise);
  const leaving = h.app.calculateWorkforce();
  const back = h.document.querySelectorAll('[data-workspace-view]').find(node => node.dataset.workspaceView === 'company');
  h.document.emit('click', back); second.resolve(simulationResult()); await leaving;
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.document.getElementById('workforceForm'), null);
  assert.equal(h.document.getElementById('basisStrip').hidden, false);
});

test('새 대화는 전사 화면으로 돌아가고 계정 초기화는 가정·선택·늦은 응답을 비운다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.document.emit('click', h.document.getElementById('newChat'));
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.state.analysis, null);
  assert.equal(h.document.getElementById('extraMessages').childElementCount, 0);
  h.app.applyWorkspaceSelection({ view: 'workforce', selectedRunId: 'run-again', scenarios: [] }, 'run-again');
  const response = deferred(); h.reply('/api/workforce/simulate', response.promise);
  const pending = h.app.calculateWorkforce();
  h.app.clearAnalysisSession(); response.resolve(simulationResult()); await pending;
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.workspace.selectionKey, '');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.state.actor, null);
  assert.equal(h.app.state.analysis, null);
  assert.equal(h.document.getElementById('workforceForm'), null);
  assert.deepEqual(h.calls.map(call => call.path), ['/api/runs/run-workforce', '/api/workforce/simulate']);
});

test('인력 화면을 나간 뒤 도착한 계산 오류는 다음 진입에 남기지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const response = deferred(); h.reply('/api/workforce/simulate', response.promise);
  const pending = h.app.calculateWorkforce();
  h.document.emit('click', h.document.querySelectorAll('[data-workspace-view]').find(node => node.dataset.workspaceView === 'company'));
  response.reject(new Error('늦게 도착한 합성 오류')); await pending;
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.workspace.error, '');
});

test('계산 API의 인증 만료는 실제 공통 처리에서 인력 입력과 결과를 초기화한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const expired = new Error('합성 인증 만료'); expired.status = 401;
  h.reply('/api/workforce/simulate', expired);
  h.document.emit('submit', h.document.getElementById('workforceForm'));
  await nextTurn();
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.workspace.selectionKey, '');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.state.actor, null);
  assert.equal(h.app.state.busy, false);
  assert.equal(h.document.getElementById('workforceForm'), null);
  assert.match(h.document.getElementById('connectionMessage').textContent, /세션이 만료/);
});

test('만원 입력과 명시한 한국 금액은 같은 원값을 보내며 도움말만 갱신한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  for (const raw of ['6,000', '6천만원', '0.6억']) {
    const form = h.document.getElementById('workforceForm');
    const input = h.document.querySelectorAll('[data-workforce-field]').find(node =>
      node.dataset.workforceField === 'annualCostPerPersonWon' && !node.dataset.workforceScenario);
    input.focus(); input.value = raw; h.document.emit('input', input);
    const hint = h.document.querySelectorAll('[data-workforce-money-hint]').find(node => node.dataset.workforceMoneyHint === 'baseline');
    assert.equal(hint.textContent, '60,000,000원');
    assert.equal(h.document.activeElement, input);
    assert.equal(h.document.getElementById('workforceForm'), form);
    assert.equal(h.app.workspace.draft.annualCostPerPersonWon, raw);
    h.reply('/api/workforce/simulate', simulationResult());
    h.document.emit('submit', form); await nextTurn();
    assert.equal(h.calls.at(-1).body.annualCostPerPersonWon, '60000000');
    assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  }
});

test('공통 단위 변경은 기준·채용 단가를 함께 환산하고 다음 대화에도 단위를 유지한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'annualCostPerPersonWon', '8천만원', 0);
  h.reply('/api/workforce/simulate', simulationResult());
  await h.app.calculateWorkforce();
  changeUnit(h, 'eok');
  assert.equal(h.app.workspace.draft.moneyUnit, 'eok');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '0.6');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].annualCostPerPersonWon, '0.8');
  assert.equal(h.app.workspace.draft.scenarios[1].events[0].annualCostPerPersonWon, '');
  assert.equal(h.app.workspace.result, null);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /60,000,000원/);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /80,000,000원/);
  h.reply('/api/workforce/simulate', simulationResult());
  await h.app.calculateWorkforce();
  const post = h.calls.at(-1).body;
  assert.equal(post.annualCostPerPersonWon, '60000000');
  assert.equal(post.scenarios[0].events[0].annualCostPerPersonWon, '80000000');
  assert.equal(Object.hasOwn(post.scenarios[1].events[0], 'annualCostPerPersonWon'), false);
  h.app.applyWorkspaceSelection({ view: 'workforce', selectedRunId: 'run-units', scenarios: [{ name: '다음 채용', hires: 50, month: 7 }] }, 'run-units');
  assert.equal(h.app.workspace.draft.moneyUnit, 'eok');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '0.6');
  changeUnit(h, 'won');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '60000000');
});

test('잘못된 금액이 있으면 공통 단위 변경과 일부 환산을 함께 거절한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'annualCostPerPersonWon', '아직 미정', 0);
  const before = JSON.stringify(h.app.workspace.draft);
  const select = changeUnit(h, 'eok');
  assert.equal(select.value, 'manwon');
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  assert.match(h.document.getElementById('workforceError').textContent, /금액 입력/);
  assert.equal(h.document.getElementById('workforceError').hidden, false);
  assert.equal(h.calls.length, 1);
  enter(h, 'annualCostPerPersonWon', '8000', 0);
  assert.equal(h.document.getElementById('workforceError').hidden, true);
  changeUnit(h, 'eok');
  assert.equal(h.app.workspace.draft.moneyUnit, 'eok');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].annualCostPerPersonWon, '0.8');
});

test('손익 연결 계산은 같은 확정본·전사 식별자만 추가하고 맨먼스와 영업이익을 함께 표시한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  changeProfitTarget(h, 'company');
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  h.document.emit('submit', h.document.getElementById('workforceForm')); await nextTurn();
  const post = h.calls.at(-1);
  assert.deepEqual(post.body.comparison, { masterId: '35', organizationId: null });
  assert.deepEqual(Object.keys(post.body).sort(), ['annualCostPerPersonWon', 'baselineHeadcount', 'comparison', 'scenarios', 'year']);
  assert.equal(post.body.annualCostPerPersonWon, '60000000');
  assert.equal(h.app.workspace.result.profitComparison.scope.type, 'COMPANY');
  const html = h.document.getElementById('dashboardView').innerHTML;
  assert.match(html, /월별 영업이익 연결/);
  assert.match(html, /9,500,000,000원/);
  assert.match(html, /\+100 M\/M/);
  assert.match(html, /기준월 이후/);
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-1');
  const select = h.document.querySelector('[data-workforce-profit-scenario]');
  select.value = 'scenario-2'; h.document.emit('change', select);
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /9,000,000,000원/);
  assert.equal(h.calls.length, 2);
});

test('선택 조직으로 인력 화면을 열고 그 조직 손익만 계산에 연결한다', async () => {
  const h = harness(); await finishWorkspaceRun(h, '7');
  assert.equal(h.app.workspace.draft.profitTarget, '7');
  fillAssumptions(h); changeProfitTarget(h, '7');
  h.reply('/api/workforce/simulate', linkedSimulationResult('7'));
  await h.app.calculateWorkforce();
  assert.deepEqual(h.calls.at(-1).body.comparison, { masterId: '35', organizationId: '7' });
  assert.equal(h.app.workspace.result.profitComparison.scope.name, '합성사업부');
  const show = h.document.querySelector('[data-workforce-show-profit]');
  h.document.emit('click', show);
  assert.equal(h.app.workspace.view, 'organizations');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /workforce-profit is-embedded/);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /합성사업부/);
});

test('연도·조직 불일치는 조회 전에 막고 다른 기준으로 온 결과도 표시하지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h); changeProfitTarget(h, 'company');
  enter(h, 'year', '2027'); await h.app.calculateWorkforce();
  assert.match(h.app.workspace.error, /연도/);
  assert.equal(h.calls.length, 1);
  enter(h, 'year', '2026'); changeProfitTarget(h, '999'); await h.app.calculateWorkforce();
  assert.match(h.app.workspace.error, /연결 조직/);
  assert.equal(h.calls.length, 1);
  changeProfitTarget(h, 'company');
  const mismatch = linkedSimulationResult('7');
  h.reply('/api/workforce/simulate', mismatch); await h.app.calculateWorkforce();
  assert.equal(h.app.workspace.result, null);
  assert.match(h.app.workspace.error, /손익 기준/);
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /class="workforce-profit/);
});

test('전사 영업이익에서 가정을 비교하고 닫으면 원래 월별 화면으로 복귀한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h); changeProfitTarget(h, 'company');
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  h.document.emit('click', h.document.querySelector('[data-workforce-show-profit]'));
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.document.getElementById('workforceForm'), null);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /workforce-profit is-embedded/);
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /data-workspace-mode="company"/);
  h.document.emit('click', h.document.querySelector('[data-workforce-clear-profit]'));
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-workspace-mode="company"/);
});

test('확정본을 바꾸면 기존 연결 결과와 진행 중인 이전 기준 응답을 폐기한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h); changeProfitTarget(h, 'company');
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const delayed = deferred(); h.reply('/api/workforce/simulate', delayed.promise);
  const pending = h.app.calculateWorkforce();
  const basis = { id: '34', year: 2026, month: 9, label: '합성 9월 확정본' };
  h.app.state.bases.push(basis);
  h.reply('/api/dashboard?year=2026&masterId=34', { basis, monthly: { status: 'AVAILABLE', organizations: [] } });
  h.reply('/api/dashboard/timeline?year=2026&masterId=34', { basis, period: 'MONTHLY_SERIES', unit: 'KRW', policy: 'LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS', months: [] });
  const select = h.document.getElementById('basisSelect'); select.value = '34';
  h.document.emit('change', select); delayed.resolve(linkedSimulationResult()); await pending; await nextTurn();
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.workspace.error, '');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.app.dashboard.snapshot.basis.id, '34');
  assert.equal(h.app.timeline.snapshot.basis.id, '34');
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /class="workforce-profit(?: is-embedded)?"/);
});

test('목업 기준은 인력 화면을 열 때만 읽고 기준 수치를 편집 입력으로 만들지 않는다', async () => {
  const h = harness(), catalog = mockBaselineCatalog();
  assert.equal(h.app.workspace.draft.baselineMode, 'mock');
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.calls.length, 0);
  h.reply('/api/workforce/baselines?year=2026', catalog);
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  assert.equal(h.app.workspace.baselineContext.status, 'ready');
  assert.equal(h.app.workspace.baselineContext.catalog.datasetId, catalog.datasetId);
  assert.deepEqual(h.calls.map(call => [call.method, call.path]), [
    ['GET', '/api/runs/run-workforce'], ['GET', '/api/workforce/baselines?year=2026']
  ]);
  assert.equal(h.app.workspace.draft.baselineHeadcount, '');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '');
  const fields = h.document.querySelectorAll('[data-workforce-field]');
  assert.equal(fields.some(node => ['baselineHeadcount', 'annualCostPerPersonWon'].includes(node.dataset.workforceField)
    && !node.dataset.workforceScenario), false);
  const html = h.document.getElementById('workforceBaseline').innerHTML;
  assert.match(html, /목업/);
  assert.match(html, /workforce-baseline-summary/);
  assert.match(html, /300/);
  assert.equal(h.document.querySelector('[data-workforce-baseline-ready]').disabled, false);
  assert.equal(h.calls.some(call => call.method === 'POST'), false);
});

test('목업 계산은 원값 대신 기준 참조를 전송하고 조직을 바꾸면 해당 조직 기준을 고른다', async () => {
  const h = harness(), catalog = mockBaselineCatalog();
  h.reply('/api/workforce/baselines?year=2026', catalog);
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  h.app.workspace.draft.baselineHeadcount = '999';
  h.app.workspace.draft.annualCostPerPersonWon = '1';
  h.reply('/api/workforce/simulate', mockSimulationResult());
  h.document.emit('submit', h.document.getElementById('workforceForm')); await nextTurn();
  const company = h.calls.at(-1);
  assert.equal(company.method, 'POST');
  assert.deepEqual(Object.keys(company.body).sort(), ['baselineRef', 'comparison', 'scenarios', 'year']);
  assert.deepEqual(company.body.baselineRef, { datasetId: catalog.datasetId, organizationId: null });
  assert.deepEqual(company.body.comparison, { masterId: '35', organizationId: null });
  assert.equal(h.app.workspace.result.source, 'MOCK_BASELINE');
  assert.equal(h.app.workspace.result.inputs.baselineHeadcount, 300);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /목업/);
  changeProfitTarget(h, '7');
  assert.equal(h.app.workspace.result, null);
  const html = h.document.getElementById('dashboardView').innerHTML;
  assert.match(html, /합성사업부/);
  assert.match(html, /40/);
  assert.match(html, /70,000,000/);
  assert.equal(h.calls.filter(call => call.path.startsWith('/api/workforce/baselines')).length, 1);
  const pending = deferred(); h.reply('/api/workforce/simulate', pending.promise);
  const calculating = h.app.calculateWorkforce();
  const organization = h.calls.at(-1);
  assert.deepEqual(Object.keys(organization.body).sort(), ['baselineRef', 'comparison', 'scenarios', 'year']);
  assert.deepEqual(organization.body.baselineRef, { datasetId: catalog.datasetId, organizationId: '7' });
  assert.deepEqual(organization.body.comparison, { masterId: '35', organizationId: '7' });
  changeProfitTarget(h, 'company'); pending.resolve(mockSimulationResult()); await calculating;
  assert.equal(h.app.workspace.result, null);
});

test('목업 계산 응답의 기준 출처나 기준 수치가 다르면 결과를 표시하지 않는다', async () => {
  const h = harness();
  h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  const wrongSource = mockSimulationResult(); wrongSource.baselineSource.organizationId = '7';
  h.reply('/api/workforce/simulate', wrongSource); await h.app.calculateWorkforce();
  assert.equal(h.app.workspace.result, null);
  assert.match(h.app.workspace.error, /목업 인력 기준/);
  const wrongAmount = mockSimulationResult(); wrongAmount.inputs.annualCostPerPersonWon = '1';
  h.reply('/api/workforce/simulate', wrongAmount); await h.app.calculateWorkforce();
  assert.equal(h.app.workspace.result, null);
  assert.match(h.app.workspace.error, /목업 인력 기준/);
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /class="workforce-profit/);
});

test('목업 기준의 누락 조직과 미지원 연도는 수치 대체 없이 계산 전에 차단한다', async () => {
  const h = harness(), catalog = mockBaselineCatalog();
  catalog.items = catalog.items.filter(item => item.organizationId !== '7');
  h.reply('/api/workforce/baselines?year=2026', catalog);
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  changeProfitTarget(h, '7'); await h.app.calculateWorkforce();
  assert.equal(h.app.workspace.result, null);
  assert.match(h.app.workspace.error, /기준|조직/);
  assert.equal(h.document.querySelector('[data-workforce-baseline-ready]').disabled, true);
  assert.equal(h.calls.some(call => call.method === 'POST'), false);
  const unsupported = new Error('해당 연도의 목업 기준이 없습니다.'); unsupported.status = 404;
  h.reply('/api/workforce/baselines?year=2027', unsupported);
  changeProfitTarget(h, 'none');
  h.document.emit('change', { dataset: { workforceField: 'year' }, value: '2027' }); await nextTurn();
  assert.equal(h.app.workspace.baselineContext.status, 'error');
  assert.equal(h.app.workspace.baselineContext.catalog, null);
  await h.app.calculateWorkforce();
  assert.equal(h.app.workspace.result, null);
  assert.match(h.app.workspace.error, /기준|연도/);
  assert.equal(h.calls.some(call => call.method === 'POST'), false);
  assert.equal(h.calls.at(-1).path, '/api/workforce/baselines?year=2027');
});

test('기준 조회가 늦게 끝나도 새 연도의 목업을 이전 응답으로 교체하지 않는다', async () => {
  const h = harness(), earlier = deferred(), later = deferred();
  h.reply('/api/workforce/baselines?year=2026', earlier.promise);
  await finishWorkspaceRun(h, null, 'mock');
  assert.equal(h.app.workspace.baselineContext.status, 'loading');
  h.reply('/api/workforce/baselines?year=2027', later.promise);
  h.document.emit('change', { dataset: { workforceField: 'year' }, value: '2027' });
  later.resolve(mockBaselineCatalog(2027)); await nextTurn();
  assert.equal(h.app.workspace.baselineContext.status, 'ready');
  assert.equal(h.app.workspace.baselineContext.catalog.year, 2027);
  earlier.resolve(mockBaselineCatalog()); await nextTurn();
  assert.equal(h.app.workspace.draft.year, '2027');
  assert.equal(h.app.workspace.baselineContext.status, 'ready');
  assert.equal(h.app.workspace.baselineContext.catalog.datasetId, 'workforce-demo-2027-v1');
  assert.equal(h.app.workspace.baselineContext.error, '');
  assert.equal(h.calls.some(call => call.method === 'POST'), false);
});

test('목업을 읽는 중 직접 입력으로 바꾸면 늦은 응답이 입력 기준을 덮어쓰지 않는다', async () => {
  const h = harness(), pending = deferred();
  h.reply('/api/workforce/baselines?year=2026', pending.promise);
  await finishWorkspaceRun(h, null, 'mock');
  h.document.emit('change', { dataset: { workforceField: 'baselineMode' }, value: 'manual' });
  fillAssumptions(h);
  pending.resolve(mockBaselineCatalog()); await nextTurn();
  assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '6000');
  assert.equal(h.app.workspace.result, null);
  h.reply('/api/workforce/simulate', simulationResult()); await h.app.calculateWorkforce();
  const post = h.calls.at(-1).body;
  assert.equal(post.baselineHeadcount, 300);
  assert.equal(post.annualCostPerPersonWon, '60000000');
  assert.equal(Object.hasOwn(post, 'baselineRef'), false);
});

test('대화의 후속 변경은 기존 기준과 다른 시나리오를 보존하고 완료 뒤 자동 계산한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const scenarioId = h.app.workspace.draft.scenarios[0].id;
  const otherBefore = JSON.stringify(h.app.workspace.draft.scenarios[1]);
  h.reply('/api/workforce/simulate', simulationResult());
  await finishPreviewChat(h, 'run-july', { scenarioUpdates: [
    { id: scenarioId, name: '7월 채용', events: [{ type: 'HIRE', count: 100, month: 7 }] }
  ] }, '첫 번째 안을 7월에 100명 채용하는 것으로 바꿔줘');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '100');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '7');
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[1]), otherBefore);
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  h.reply('/api/workforce/simulate', simulationResult());
  await finishPreviewChat(h, 'run-august', { scenarioUpdates: [
    { id: scenarioId, events: [{ type: 'HIRE', count: 200, month: 8 }] }
  ], focus: 'cost' }, '그 안을 200명으로 늘리고 8월부터로 늦춰줘. 인건비를 보여줘');
  assert.equal(h.app.workspace.draft.scenarios[0].id, scenarioId);
  assert.equal(h.app.workspace.draft.scenarios[0].name, '7월 채용');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '200');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '8');
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[1]), otherBefore);
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '6000');
  assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  const calculations = h.calls.filter(call => call.path === '/api/workforce/simulate');
  assert.equal(calculations.length, 2);
  assert.deepEqual(calculations[1].body.scenarios[0].events, [{ type: 'HIRE', count: 200, month: 8 }]);
  assert.equal(calculations[1].body.baselineHeadcount, 300);
  assert.equal(calculations[1].body.annualCostPerPersonWon, '60000000');
  assert.equal(h.app.state.run, null);
});

test('모델 응답을 기다리는 동안 미리보기를 유지하고 대화에는 초안 문맥만 보낸다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const previous = h.app.workspace.result, revision = h.app.workspace.revision, response = deferred();
  h.reply('/api/analyses/analysis-query/chat', { id: 'run-waiting', status: 'QUEUED' });
  h.reply('/api/runs/run-waiting', response.promise);
  await h.app.sendPrompt('인원은 그대로 두고 비용을 먼저 보여줘');
  const chat = h.calls.find(call => call.path === '/api/analyses/analysis-query/chat');
  const context = chat.body.workforceContext;
  assert.equal(chat.body.message, '인원은 그대로 두고 비용을 먼저 보여줘');
  assert.deepEqual(Object.keys(context).sort(), ['draft', 'organizations', 'revision', 'selectedScenarioId', 'view']);
  assert.equal(context.revision, revision);
  assert.equal(context.view, 'workforce');
  assert.equal(context.draft.baselineHeadcount, '300');
  assert.deepEqual(context.organizations, [{ id: '7', name: '합성사업부' }]);
  assert.equal(Object.hasOwn(context, 'result'), false);
  assert.doesNotMatch(JSON.stringify(context), /actualWon|planWon|profitComparison|adjustedOperatingProfitWon/);
  assert.equal(h.app.workspace.result, previous);
  assert.equal(h.document.getElementById('workforceResults').hidden, false);
  assert.equal(h.app.state.run.id, 'run-waiting');
  response.resolve(patchedRun(h, 'run-waiting', { focus: 'cost', autoCalculate: false }, revision)); await nextTurn();
  assert.equal(h.calls.filter(call => call.path === '/api/workforce/simulate').length, 1);
  assert.equal(h.app.workspace.result, previous);
  assert.equal(h.app.workspace.focus, 'cost');
  const html = h.document.getElementById('dashboardView').innerHTML;
  assert.match(html, /data-workforce-focus="cost"/);
  assert.match(html, /월별 인원/);
  assert.match(html, /data-workforce-cost-cell="headcount:4">400명/);
  assert.match(html, /data-workforce-cost-cell="manMonths:4">400 M\/M/);
  assert.ok(h.document.getElementById('workforceCost').scrollOptions);
});

test('대기 중 사용자가 바꾼 초안에는 이전 버전의 자연어 변경을 적용하지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const revision = h.app.workspace.revision, pending = deferred();
  const stale = patchedRun(h, 'run-stale', { scenarioUpdates: [
    { id: h.app.workspace.draft.scenarios[0].id, events: [{ type: 'HIRE', count: 900, month: 12 }] }
  ] }, revision);
  h.reply('/api/analyses/analysis-query/chat', { id: 'run-stale', status: 'QUEUED' });
  h.reply('/api/runs/run-stale', pending.promise);
  await h.app.sendPrompt('첫 안을 수정해줘');
  enter(h, 'count', '150', 0);
  const revised = JSON.stringify(h.app.workspace.draft);
  pending.resolve(stale); await nextTurn();
  assert.equal(JSON.stringify(h.app.workspace.draft), revised);
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '150');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '4');
  assert.ok(h.app.workspace.revision > revision);
  assert.equal(h.calls.some(call => call.path === '/api/workforce/simulate'), false);
});

test('자연어 변경에서 적용월이 빠지면 임의 계산 없이 필요한 입력을 남긴다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  await finishPreviewChat(h, 'run-missing-month', { scenarioUpdates: [
    { id: h.app.workspace.draft.scenarios[0].id, events: [{ type: 'HIRE', count: 200, month: null }] }
  ] }, '첫 번째 안을 200명 채용으로 바꿔줘. 시점은 아직 미정이야');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '200');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.calls.some(call => call.path === '/api/workforce/simulate'), false);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /적용월/);
});

test('시나리오만 자연어로 고치면 목업 기준 참조와 손익 연결 범위를 유지한다', async () => {
  const h = harness(); h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  h.reply('/api/workforce/simulate', mockSimulationResult());
  await finishPreviewChat(h, 'run-mock-preview', { scenarioUpdates: h.app.workspace.draft.scenarios.map((scenario, index) => ({
    id: scenario.id, events: [{ type: 'HIRE', count: index ? 200 : 100, month: index ? 8 : 7 }]
  })) }, '첫 안은 7월 100명, 둘째 안은 8월 200명으로 계산해줘');
  const post = h.calls.find(call => call.path === '/api/workforce/simulate');
  assert.ok(post);
  assert.equal(h.app.workspace.draft.baselineMode, 'mock');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '');
  assert.deepEqual(post.body.baselineRef, { datasetId: 'workforce-demo-2026-v1', organizationId: null });
  assert.deepEqual(post.body.comparison, { masterId: '35', organizationId: null });
  assert.equal(Object.hasOwn(post.body, 'baselineHeadcount'), false);
  assert.equal(Object.hasOwn(post.body, 'annualCostPerPersonWon'), false);
  assert.equal(h.app.workspace.result.source, 'MOCK_BASELINE');
});

test('목업의 기준 단가를 명시적으로 바꾸면 기준 인원은 보존한 직접 입력안으로 계산한다', async () => {
  const h = harness(), catalog = mockBaselineCatalog();
  h.reply('/api/workforce/baselines?year=2026', catalog);
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await finishPreviewChat(h, 'run-person-cost', { settings: { annualCostPerPersonWon: '70000000' }, focus: 'settings' },
    '기준 인원은 그대로 두고 1인당 연간 인건비를 7천만원으로 바꿔줘');
  const post = h.calls.find(call => call.path === '/api/workforce/simulate');
  assert.ok(post);
  assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '7000');
  assert.equal(Object.hasOwn(post.body, 'baselineRef'), false);
  assert.equal(post.body.baselineHeadcount, 300);
  assert.equal(post.body.annualCostPerPersonWon, '70000000');
  assert.equal(catalog.items[0].annualCostPerPersonWon, '60000000');
});

test('인건비 인상률 대화는 기존 채용 조건을 유지한 서버 계산 요청으로 이어진다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const events = JSON.stringify(h.app.workspace.draft.scenarios[0].events);
  h.reply('/api/workforce/simulate', simulationResult());
  await finishPreviewChat(h, 'run-pay-rate', { scenarioUpdates: [
    { id: h.app.workspace.draft.scenarios[0].id, payAdjustment: { month: 7, ratePercent: '5' } }
  ], focus: 'cost' }, '첫 번째 안의 인건비를 7월부터 5% 인상해서 보여줘');
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[0].events), events);
  assert.equal(h.app.workspace.draft.scenarios[0].payAdjustment.month, '7');
  assert.equal(h.app.workspace.draft.scenarios[0].payAdjustment.ratePercent, '5');
  const post = h.calls.find(call => call.path === '/api/workforce/simulate');
  assert.deepEqual(post.body.scenarios[0].payAdjustment, { month: 7, ratePercent: '5' });
  assert.equal(Object.hasOwn(post.body.scenarios[1], 'payAdjustment'), false);
});

test('대화 키워드는 같은 미리보기 위치를 바꾸고 예문 버튼은 입력란만 채운다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const previous = h.app.workspace.result, calls = h.calls.length;
  const cost = h.document.querySelectorAll('[data-workforce-chat]').find(node => node.dataset.workforceChat === 'cost');
  assert.ok(cost); h.document.emit('click', cost);
  assert.equal(h.app.workspace.focus, 'cost');
  assert.equal(h.app.workspace.result, previous);
  assert.ok(h.document.getElementById('workforceCost').scrollOptions);
  const setting = h.document.querySelectorAll('[data-workforce-chat]').find(node => node.dataset.workforceChat === 'pay-rate');
  h.document.emit('click', setting);
  assert.equal(h.app.workspace.focus, 'cost');
  assert.equal(h.app.workspace.chatFocus, 'pay-rate');
  assert.equal(h.document.getElementById('workforceSettings').open, false);
  assert.ok(h.document.querySelectorAll('[data-workforce-inline-field]').some(node => node.dataset.workforceInlineField === 'ratePercent'));
  const prompt = h.document.querySelector('[data-workforce-prompt]');
  assert.ok(prompt);
  h.document.emit('click', prompt);
  assert.equal(h.document.getElementById('intentInput').value, prompt.dataset.workforcePrompt);
  assert.match(h.document.getElementById('intentInput').value, /인건비.*5%/);
  assert.equal(h.document.activeElement, h.document.getElementById('intentInput'));
  assert.equal(h.calls.length, calls);
  assert.equal(h.app.workspace.result, previous);
});

test('자연어 변경의 일부 항목이 잘못되면 전체 초안과 마지막 미리보기를 보존한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const previous = h.app.workspace.result, before = JSON.stringify(h.app.workspace.draft);
  await finishPreviewChat(h, 'run-invalid-patch', { settings: { baselineHeadcount: 500 }, scenarioUpdates: [
    { id: h.app.workspace.draft.scenarios[0].id, events: [{ type: 'HIRE', count: 50, month: 9 }] },
    { id: 'scenario-not-present', name: '존재하지 않는 안' }
  ] }, '기준 인원과 시나리오를 함께 수정해줘');
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  assert.equal(h.app.workspace.result, previous);
  assert.match(h.app.workspace.error, /시나리오/);
  assert.equal(h.calls.filter(call => call.path === '/api/workforce/simulate').length, 1);
  assert.equal(h.document.getElementById('workforceResults').hidden, false);
});

test('자동 재계산 중 직전 조건의 미리보기임을 표시하고 응답이 오면 새 결과로 바꾼다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const previous = h.app.workspace.result, pending = deferred();
  h.reply('/api/workforce/simulate', pending.promise);
  await finishPreviewChat(h, 'run-pending-calculation', { scenarioUpdates: [
    { id: h.app.workspace.draft.scenarios[0].id, name: '8월 변경안', events: [{ type: 'HIRE', count: 200, month: 8 }] }
  ], focus: 'cost' }, '첫 번째 안을 8월 200명으로 고쳐줘');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.workspace.previousResult, previous);
  assert.equal(h.document.getElementById('workforceResults').hidden, false);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /새 조건 계산 중.*직전 조건의 미리보기/);
  assert.equal(h.document.querySelector('[data-workforce-profit-scenario]').disabled, true);
  const next = linkedSimulationResult(); next.scenarios[0].name = '8월 변경안';
  pending.resolve(next); await nextTurn();
  assert.equal(h.app.workspace.previousResult, null);
  assert.equal(h.app.workspace.result, next);
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '8');
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /직전 조건의 미리보기/);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /8월 변경안/);
  assert.equal(h.app.state.busy, false);
});

test('채팅의 기준 증감과 단가 편집은 목업 나머지 값을 보존한 직접 입력안으로 자동 계산한다', async () => {
  const h = harness(), catalog = mockBaselineCatalog();
  h.reply('/api/workforce/baselines?year=2026', catalog);
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  openInlineEditor(h, 'baseline');
  assert.equal(h.app.workspace.editor.values.baselineHeadcount, '300');
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await clickInlineControl(h, 'data-workforce-inline-step', '10', 'baselineHeadcount');
  assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '310');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '6000');
  let post = h.calls.at(-1);
  assert.equal(post.path, '/api/workforce/simulate');
  assert.equal(post.body.baselineHeadcount, 310);
  assert.equal(post.body.annualCostPerPersonWon, '60000000');
  assert.equal(Object.hasOwn(post.body, 'baselineRef'), false);
  openInlineEditor(h, 'cost-setting');
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await changeInlineField(h, 'annualCostPerPersonWon', '7천만원');
  post = h.calls.at(-1);
  assert.equal(post.body.baselineHeadcount, 310);
  assert.equal(post.body.annualCostPerPersonWon, '70000000');
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  assert.equal(catalog.items[0].headcount, 300);
  assert.equal(catalog.items[0].annualCostPerPersonWon, '60000000');
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
  h.reply('/api/analyses/analysis-query/chat', { id: 'run-inline-context', status: 'QUEUED' });
  h.reply('/api/runs/run-inline-context', { id: 'run-inline-context', status: 'RUNNING', trace: [] });
  await h.app.sendPrompt('현재 조건으로 계속 비교해줘');
  const context = h.calls.find(call => call.path.endsWith('/chat')).body.workforceContext;
  assert.equal(context.draft.baselineMode, 'manual');
  assert.equal(context.draft.baselineHeadcount, '310');
  assert.equal(workforceMoney.parseWorkforceMoney(context.draft.annualCostPerPersonWon, context.draft.moneyUnit), '70000000');
  assert.equal(Object.hasOwn(context, 'result'), false);
});

test('인라인 입력 중에는 결과와 포커스를 유지하고 값을 확정할 때만 자동 계산한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  openInlineEditor(h, 'baseline');
  const previous = h.app.workspace.result, revision = h.app.workspace.revision, calls = h.calls.length;
  const input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  assert.ok(input); input.focus(); input.value = '350'; h.document.emit('input', input);
  assert.equal(h.app.workspace.editor.values.baselineHeadcount, '350');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.app.workspace.revision, revision);
  assert.equal(h.app.workspace.result, previous);
  assert.equal(h.document.activeElement, input);
  assert.equal(h.calls.length, calls);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); h.document.emit('change', input); await nextTurn();
  assert.equal(h.app.workspace.draft.baselineHeadcount, '350');
  assert.equal(h.calls.length, calls + 1);
  assert.equal(h.calls.at(-1).body.baselineHeadcount, 350);
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
});

test('인라인 시나리오와 입퇴사 항목 선택은 지정한 행만 수정한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const first = h.app.workspace.draft.scenarios[0], second = h.app.workspace.draft.scenarios[1];
  first.events.push({ id: 'event-extra-exit', type: 'EXIT', count: '5', month: '11', annualCostPerPersonWon: '' });
  const firstHire = JSON.stringify(first.events[0]); h.app.renderDashboard(true);
  openInlineEditor(h, 'events');
  const calls = h.calls.length;
  await selectInlineChoice(h, 'data-workforce-inline-scenario', second.id);
  assert.equal(h.calls.length, calls);
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await changeInlineField(h, 'count', '220');
  assert.equal(h.app.workspace.draft.scenarios[1].events[0].count, '220');
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[0].events[0]), firstHire);
  assert.equal(h.app.workspace.profitScenarioId, second.id);
  await selectInlineChoice(h, 'data-workforce-inline-scenario', first.id);
  await selectInlineChoice(h, 'data-workforce-inline-event', 'event-extra-exit');
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await changeInlineField(h, 'month', '12');
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[0].events[0]), firstHire);
  assert.equal(h.app.workspace.draft.scenarios[0].events[1].month, '12');
  assert.equal(h.app.workspace.draft.scenarios[0].events[1].type, 'EXIT');
  assert.equal(h.app.workspace.draft.scenarios[0].events[1].count, '5');
  assert.equal(h.app.workspace.draft.scenarios[1].events[0].count, '220');
  const post = h.calls.at(-1).body;
  assert.deepEqual(post.scenarios[0].events[1], { type: 'EXIT', count: 5, month: 12 });
  assert.equal(post.scenarios[1].events[0].count, 220);
  assert.equal(h.calls.filter(call => call.path === '/api/workforce/simulate').length, 2);
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
});

test('인상률 프리셋은 공유 조건에 반영하고 적용월을 지정하면 자동 계산한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const other = JSON.stringify(h.app.workspace.draft.scenarios[1]);
  openInlineEditor(h, 'pay-rate');
  await clickInlineControl(h, 'data-workforce-inline-value', '3', 'ratePercent');
  assert.equal(h.app.workspace.draft.scenarios[0].payAdjustment.ratePercent, '3');
  assert.equal(h.app.workspace.draft.scenarios[0].payAdjustment.month, '');
  assert.match(h.app.workspace.error, /적용월/);
  assert.equal(h.calls.some(call => call.path === '/api/workforce/simulate'), false);
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await changeInlineField(h, 'month', '7');
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].payAdjustment, { month: 7, ratePercent: '3' });
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[1]), other);
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
});

test('범위를 벗어난 인라인 값은 초안·revision·계산 결과를 바꾸지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const before = JSON.stringify(h.app.workspace.draft), previous = h.app.workspace.result;
  const revision = h.app.workspace.revision, calls = h.calls.length;
  openInlineEditor(h, 'events'); await changeInlineField(h, 'count', '-1');
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  assert.equal(h.app.workspace.revision, revision);
  assert.equal(h.app.workspace.result, previous);
  assert.ok(h.app.workspace.editor.error);
  assert.equal(h.calls.length, calls);
  openInlineEditor(h, 'pay-rate'); await changeInlineField(h, 'ratePercent', '-100');
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  assert.equal(h.app.workspace.revision, revision);
  assert.equal(h.app.workspace.result, previous);
  assert.ok(h.app.workspace.editor.error);
  assert.equal(h.calls.length, calls);
});

test('보기와 시나리오 선택은 같은 결과의 비용·인원·손익 내용을 즉시 전환한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const previous = h.app.workspace.result, calls = h.calls.length;
  openInlineEditor(h, 'cost');
  await selectInlineChoice(h, 'data-workforce-preview-scenario', 'scenario-2');
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.ok(h.document.getElementById('workforceCost'));
  assert.equal(h.document.getElementById('workforceHeadcount'), null);
  assert.equal(h.document.getElementById('workforceProfit'), null);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-workforce-cost-cell="headcount:7">500명/);
  openInlineEditor(h, 'headcount');
  assert.equal(h.app.workspace.focus, 'headcount');
  assert.equal(h.document.getElementById('workforceCost'), null);
  assert.ok(h.document.getElementById('workforceHeadcount'));
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-workforce-headcount-cell="manMonths:7">500 M\/M/);
  openInlineEditor(h, 'profit');
  assert.equal(h.app.workspace.focus, 'profit');
  assert.equal(h.document.getElementById('workforceHeadcount'), null);
  assert.ok(h.document.getElementById('workforceProfit'));
  assert.match(h.document.getElementById('dashboardView').innerHTML, /9,000,000,000원/);
  assert.equal(h.app.workspace.result, previous);
  assert.equal(h.calls.length, calls);
  openInlineEditor(h, 'overview');
  assert.ok(h.document.getElementById('workforceCost'));
  assert.ok(h.document.getElementById('workforceHeadcount'));
  assert.ok(h.document.getElementById('workforceProfit'));
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.equal(h.calls.length, calls);
});

test('빈 입퇴사 목록에 값을 넣을 때 미지정 월은 채우지 않고 마지막 조건이 갖춰지면 계산한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.app.workspace.draft.scenarios[0].events = []; h.app.renderDashboard(true);
  openInlineEditor(h, 'events');
  assert.equal(h.app.workspace.editor.values.count, '');
  assert.equal(h.app.workspace.editor.values.month, '');
  await changeInlineField(h, 'count', '10');
  assert.equal(h.app.workspace.draft.scenarios[0].events.length, 1);
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '10');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '');
  assert.equal(h.calls.some(call => call.path === '/api/workforce/simulate'), false);
  await changeInlineField(h, 'type', 'EXIT');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].type, 'EXIT');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].month, '');
  assert.equal(h.calls.some(call => call.path === '/api/workforce/simulate'), false);
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await changeInlineField(h, 'month', '11');
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].events, [{ type: 'EXIT', count: 10, month: 11 }]);
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  assert.equal(h.calls.filter(call => call.path === '/api/workforce/simulate').length, 1);
});

test('인라인 Enter는 값을 적용하되 IME·Shift와 계산 또는 모델 실행 중의 재입력을 막는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  openInlineEditor(h, 'baseline');
  const input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  assert.ok(input); input.value = '330'; h.document.emit('input', input);
  const before = h.calls.length;
  h.document.emit('keydown', input, { key: 'Enter', isComposing: true });
  h.document.emit('keydown', input, { key: 'Enter', shiftKey: true }); await nextTurn();
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(h.calls.length, before);
  const pending = deferred(); h.reply('/api/workforce/simulate', pending.promise);
  h.document.emit('keydown', input, { key: 'Enter' }); await nextTurn();
  assert.equal(h.app.workspace.draft.baselineHeadcount, '330');
  assert.equal(h.calls.at(-1).body.baselineHeadcount, 330);
  assert.equal(h.app.state.busy, true);
  input.value = '340'; h.document.emit('input', input);
  h.document.emit('keydown', input, { key: 'Enter' }); await nextTurn();
  assert.equal(h.app.workspace.draft.baselineHeadcount, '330');
  assert.equal(h.calls.length, before + 1);
  pending.resolve(linkedSimulationResult()); await nextTurn();
  h.reply('/api/analyses/analysis-query/chat', { id: 'run-inline-locked', status: 'QUEUED' });
  h.reply('/api/runs/run-inline-locked', { id: 'run-inline-locked', status: 'RUNNING', trace: [] });
  await h.app.sendPrompt('현재 조건의 차이를 설명해줘');
  const duringRun = h.calls.length;
  const locked = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  assert.ok(locked); locked.value = '350'; h.document.emit('input', locked);
  h.document.emit('keydown', locked, { key: 'Enter' }); await nextTurn();
  assert.equal(h.app.workspace.draft.baselineHeadcount, '330');
  assert.equal(h.calls.length, duringRun);
});
