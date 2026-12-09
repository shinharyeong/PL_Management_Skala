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
import * as pnlAnswerData from './pnl-answer-data.js';
import * as explanationAnswerData from './explanation-answer-data.js';
import * as pnlAnswerView from './pnl-answer-view.js';
import * as pnlResultView from './pnl-result-view.js';
import * as dashboardView from './dashboard-view.js';
import * as followup from './followup-view.js';
import * as monthlyReport from './monthly-report-view.js';
import * as workforceView from './workforce-view.js';
import * as workforceState from './workforce-state.js';
import * as workforceMoney from './workforce-money.js';
import * as workforceProfit from './workforce-profit-view.js';
import * as workforceChat from './workforce-chat-view.js';
import * as workforceAnswerView from './workforce-answer-view.js';
import * as workforceScenario from './workforce-scenario-view.js';
import * as workforceExecutiveReport from './workforce-executive-report.js';
import * as workflowView from './workflow-view.js';
import * as requestCenterView from './request-center-view.js';
import * as workspaceArchive from './workspace-archive.js';
import * as workspaceArchiveView from './workspace-archive-view.js';
import * as chatExampleView from './chat-examples.js';
import { installWorkspaceMotion, revealCurrentWorkspaceMonth } from './workspace-motion.js';
import { ONTOLOGY_FIELD } from './pnl-home-view.js';

const appSource = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const initialHtml = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const designSource = readFileSync(new URL('./workspace-design.js', import.meta.url), 'utf8');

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
    this.open = Object.hasOwn(attributes, 'open'); this.type = attributes.type || ''; this.markup = ''; this.scrollHeight = 0;
    for (const [key, value] of Object.entries(attributes)) {
      if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
    }
  }
  /** 목적: 현재 문자열 조회. Args: 없음. Returns: HTML. Raises: 없음. Side Effects: 없음. */
  get innerHTML() { return this.markup; }
  /** 목적: 실제 렌더러 출력의 ID·필드 등록. Args: html. Returns: 없음. Raises: 없음. Side Effects: 메모리 요소 교체. */
  set innerHTML(html) {
    this.document.elements = this.document.elements.filter(node => {
      if (node.owner === this) return false;
      for (let parent = node.parent; parent; parent = parent.parent) if (parent === this) return false;
      return true;
    });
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
  close() {
    if (!this.open) return;
    this.open = false;
    this.document.emit('close', this);
  }
  /** 목적: 모달 열기. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: open 변경. */
  showModal() { this.open = true; }
  /** 목적: 포커스 기록. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: activeElement 변경. */
  focus() { this.document.activeElement = this; }
  /** 목적: 화면 내 결과 이동 요청 기록. Args: options. Returns: 없음. Raises: 없음. Side Effects: 메모리 이동 옵션 기록. */
  scrollIntoView(options) { this.scrollOptions = options; }
  /** 목적: 선택 이벤트에서 버튼 식별. Args: selector. Returns: 대응 요소 또는 null. Raises: 없음. Side Effects: 없음. */
  closest(selector) {
    const matches = selector.startsWith('.')
      ? String(this.className || this.attributes.class || '').split(/\s+/).includes(selector.slice(1))
      : this.tagName.toLowerCase() === selector;
    return matches ? this : this.parent?.closest(selector) || null;
  }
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
    const parents = owner ? [owner] : [];
    const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    for (const match of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
      const tag = match[2].toLowerCase();
      if (match[1]) {
        const index = parents.findLastIndex(node => node.tagName.toLowerCase() === tag);
        if (index >= 0) parents.length = index;
        continue;
      }
      const attributes = {};
      for (const attribute of match[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attributes[attribute[1]] = attribute[2] ?? '';
      const node = new MemoryElement(this, tag, attributes, owner);
      node.parent = parents.at(-1) || null;
      this.elements.push(node);
      if (!voidTags.has(tag) && !match[0].endsWith('/>')) parents.push(node);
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
      if (part.startsWith('.')) return String(node.attributes.class || '').split(/\s+/).includes(part.slice(1));
      const attribute = part.match(/^\[([^\]="\s]+)(?:="([^"]*)")?\]$/);
      return attribute ? node.hasAttribute(attribute[1]) && (attribute[2] === undefined || node.attributes[attribute[1]] === attribute[2]) : false;
    }));
  }
  /** 목적: 실제 등록 핸들러로 합성 사용자 이벤트 전달. Args: type, target, properties(키·IME 등 추가 이벤트 속성). Returns: 핸들러 결과. Raises: 핸들러 오류. Side Effects: 앱 상태 변경. */
  emit(type, target, properties = {}) { return this.listeners.get(type)?.({ target, preventDefault() {}, ...properties }); }
}

/**
 * 실제 app.js를 실제 표시·상태 모듈과 함께 평가하고 HTTP·DOM만 대체한다.
 * Args: storage(선택적인 앱 인스턴스 간 공유 메모리 저장소), design(선택 화면 스타일). Returns: 앱 메모리·등록 이벤트·API 응답 대역.
 * Raises: 미등록 API 호출 또는 실제 앱 초기화 오류.
 * Side Effects: vm 메모리만 생성한다. 파일·네트워크·브라우저·실제 타이머는 사용하지 않는다.
 */
function harness({ storage = memoryStorage(), design = 'classic' } = {}) {
  const document = new MemoryDocument(initialHtml), calls = [], replies = new Map(), timers = new Map();
  document.body.dataset.workspaceDesign = design;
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
  const context = vm.createContext({ ...presentation, ...numbers, ...review, ...templates, ...monthlyPnl, ...pnlAnswerData, ...explanationAnswerData, ...pnlAnswerView, ...pnlResultView,
    ...dashboardView, ...followup, ...monthlyReport, ...workforceView, ...workforceState, ...workforceMoney, ...workforceProfit, ...workforceChat, ...workforceAnswerView, ...workforceScenario, ...workforceExecutiveReport, ...workflowView, ...requestCenterView, ...workspaceArchive, ...workspaceArchiveView, ...chatExampleView,
    esc: presentation.escapeHtml, document, request, Option, structuredClone, AbortController, URLSearchParams, ONTOLOGY_FIELD,
    window: { confirm: () => true }, navigator: {}, localStorage: storage,
    /** 목적: 독립 모듈로 검증하는 집중 보기 수명 대역. Args: 없음. Returns: 닫기 인터페이스. Raises: 없음. Side Effects: 없음. */
    installPanelFocus() { return {
      /** 목적: 브라우저 전용 집중 보기 닫기 대역. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
      close() {}
    }; },
    /** 목적: 타이머 등록만 수행. Args: callback. Returns: ID. Raises: 없음. Side Effects: 메모리 기록. */
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    /** 목적: 합성 타이머 취소. Args: id. Returns: 없음. Raises: 없음. Side Effects: 메모리 삭제. */
    clearTimeout(id) { timers.delete(id); }
  });
  assert.equal((appSource.match(/^void perform\(bootstrap\);$/gm) || []).length, 1);
  const executable = appSource.replace(/^import .*;\n/gm, '').replace(/^void perform\(bootstrap\);$/m, '');
  vm.runInContext(`${executable}\nglobalThis.appUnderTest = { state, workspace, dashboard, timeline, workflow, requestCenter, archive, loadRequestCenter, previewRequest, executeRequest, checkRequest, loadWorkflow, previewWorkflow, executeWorkflow, checkWorkflow, openPnlOverview, pollRun, applyWorkspaceSelection, calculateWorkforce, clearAnalysisSession, perform, renderDashboard, loadDashboard, loadWorkforceBaselines, sendPrompt, setBusy, restoreConversation, openHistory, openArchivedRecord, reuseArchivedRecord, rememberWorkspace, openWorkforceReport, saveWorkforceReport };`, context);
  return { app: context.appUnderTest, document, calls, timers, storage,
    /** 목적: 다음 요청 응답 예약. Args: path, response. Returns: 없음. Raises: 없음. Side Effects: 응답 큐 변경. */
    reply(path, response) { const queue = replies.get(path) || []; queue.push(response); replies.set(path, queue); } };
}

/**
 * 브라우저·디스크 없이 앱 인스턴스 사이에서 공유할 저장소 대역을 만든다.
 * Args: 없음. Returns: localStorage 호환 getItem/setItem/removeItem 객체.
 * Raises: 없음. Side Effects: 반환 객체 안의 Map만 변경한다.
 */
function memoryStorage() {
  const values = new Map();
  return {
    /** 목적: 저장값 조회. Args: key. Returns: 문자열 또는 null. Raises: 없음. Side Effects: 없음. */
    getItem(key) { return values.get(key) ?? null; },
    /** 목적: 저장값 갱신. Args: key, value. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
    setItem(key, value) { values.set(key, String(value)); },
    /** 목적: 저장값 제거. Args: key. Returns: 없음. Raises: 없음. Side Effects: Map 변경. */
    removeItem(key) { values.delete(key); }
  };
}

/**
 * 공용 업무 서버, 권한 거절, 로컬 계정 목록과 이미 연결한 계정의 안내를 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 로그인 동선 불일치.
 * Side Effects: 메모리 모달과 합성 계정 조회만 사용한다.
 */
test('업무 계정 연결은 공용 서버에서 일반 로그인, 로컬에서 개발 계정 선택을 표시한다', async function accountConnectionFollowsServerMode() {
  const cases = [
    { businessUrl: 'https://business.example.test', platformLogin: true, calls: 0 },
    { businessUrl: 'http://backend:8080', status: 403, platformLogin: true, calls: 1 },
    { businessUrl: 'http://backend:8080', platformLogin: false, calls: 1 },
    { businessUrl: 'http://backend:8080', actor: { id: '1', name: '기획자' }, platformLogin: false, calls: 0 }
  ];
  for (const expected of cases) {
    const h = harness();
    h.app.state.config = { businessUrl: expected.businessUrl, devLogin: true };
    h.app.state.actor = expected.actor || null;
    const denied = Object.assign(new Error('접근 거절'), { status: expected.status });
    h.reply('/api/auth/accounts', expected.status ? denied : [{ name: '기획팀', email: 'planner@example.test' }]);
    await h.document.emit('click', h.document.getElementById('accountBtn'));
    await nextTurn();
    const link = h.document.getElementById('authPlatformLogin');
    assert.equal(link.hidden, !expected.platformLogin);
    assert.equal(link.attributes.href, '/#/login');
    assert.equal(h.document.getElementById('accessKeyInput'), null);
    assert.equal(h.calls.filter(call => call.path === '/api/auth/accounts').length, expected.calls);
    assert.equal(h.document.getElementById('reloadAccounts').hidden, expected.platformLogin || Boolean(expected.actor));
    assert.equal(h.document.getElementById('accountList').children.length, Number(expected.calls && !expected.status));
  }
});

/**
 * 전사 차트와 조직·차이·수락 소명이 같은 기준에 연결된 홈 자료를 만든다.
 * Args: 없음. Returns: 선택 기준·이전 월·전사 대시보드·월별 응답의 합성 객체.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 실제 업무 수치를 읽거나 계산하지 않는다.
 */
function pnlHomeFixture() {
  const basis = { id: '35', year: 2026, month: 10, label: '합성 10월 확정본' };
  const previousBasis = { id: '34', year: 2026, month: 9, label: '합성 9월 확정본' };
  const monthly = { status: 'AVAILABLE', total: { op: '300000000', vsPlanAmount: '-200000000' },
    kpis: [{ key: 'OP', actual: '300000000', vsPlanAmount: '-200000000' }],
    planSource: { status: 'AVAILABLE', label: '합성 승인 계획', year: 2026, fromMonth: 10, toMonth: 10 },
    explanationScope: { status: 'AVAILABLE', acceptedCount: 1, reviewingCount: 1 }, organizations: [
      { organization: { id: '7', name: '합성사업부', code: 'S7' }, rank: 1, actualWon: '-100000000', planWon: '100000000', gapWon: '-200000000',
        acceptedCount: 1, reviewingCount: 1, explanationStatus: 'AVAILABLE', explanationCases: [
          { explanationId: '91', status: 'ACCEPTED', item: '합성 용역비', reason: '같은 월의 합성 수락 사유', gapWon: '-20000000', year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN' },
          { explanationId: '92', status: 'REVIEWING', item: '수락 전 합성 항목', reason: '수락 전 원문을 확정 사유로 쓰지 않음', gapWon: '-10000000', year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN' },
          { explanationId: '93', status: 'ACCEPTED', item: '다른 월의 합성 항목', reason: '9월 원문은 연결하지 않음', gapWon: '-5000000', year: 2026, month: 9, comparison: 'ACTUAL_VS_PLAN' }
        ] },
      { organization: { id: '8', name: '합성지원부', code: 'S8' }, rank: 2, actualWon: '400000000', planWon: '400000000', gapWon: '0',
        acceptedCount: 0, reviewingCount: 0, explanationStatus: 'AVAILABLE', explanationCases: [] }
    ] };
  const previousMonthly = structuredClone(monthly);
  previousMonthly.planSource = { ...monthly.planSource, fromMonth: 9, toMonth: 9 };
  previousMonthly.explanationScope = { status: 'AVAILABLE', acceptedCount: 0, reviewingCount: 0 };
  previousMonthly.organizations = monthly.organizations.map(row => ({ ...structuredClone(row), acceptedCount: 0, reviewingCount: 0, explanationCases: [] }));
  const company = { actualWon: '300000000', planWon: '500000000', gapWon: '-200000000', revenueWon: '2000000000', costWon: '1700000000' };
  return { basis, previousBasis, snapshot: { basis, monthly, annual: { status: 'UNAVAILABLE' } }, previousSnapshot: { basis: previousBasis, monthly: previousMonthly },
    timeline: { basis, period: 'MONTHLY_SERIES', unit: 'KRW', policy: 'LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS', months: [
      { month: 9, status: 'AVAILABLE', basis: previousBasis, monthly: previousMonthly, company: { ...company } },
      { month: 10, status: 'AVAILABLE', basis, monthly, company: { ...company } }
    ] } };
}

/**
 * 실제 홈 렌더러에 인증·선택 월·서버 합성 자료를 연결한다.
 * Args: h(메모리 앱). Returns: 같은 기준의 합성 자료.
 * Raises: 렌더러 오류. Side Effects: 메모리 앱·DOM만 준비하며 API는 호출하지 않는다.
 */
function preparePnlHome(h) {
  const data = pnlHomeFixture();
  h.app.state.config = { year: 2026, modelConfigured: true };
  h.app.state.actor = { id: '1', name: '합성 기획자' }; h.app.state.year = 2026;
  h.app.state.bases = [data.basis, data.previousBasis];
  h.app.state.analysis = { ...completedRun().analysis, workspaceSelection: undefined };
  h.app.dashboard.status = 'ready'; h.app.dashboard.snapshot = data.snapshot; h.app.dashboard.key = '1:2026:35';
  h.app.timeline.status = 'ready'; h.app.timeline.snapshot = data.timeline; h.app.timeline.basis = data.basis; h.app.timeline.key = '1:2026:35';
  const select = h.document.getElementById('basisSelect'); select.value = '35';
  select.options = [{ value: '35', textContent: data.basis.label }, { value: '34', textContent: data.previousBasis.label }];
  h.app.renderDashboard(true);
  h.app.setBusy(false);
  return data;
}

/**
 * 실제 홈 관계·조직·질문·상세 버튼을 선택한다.
 * Args: h(메모리 앱), attribute(버튼 식별 속성), value(선택값).
 * Returns: 클릭한 요소. Raises: AssertionError 버튼 누락.
 * Side Effects: 실제 앱 이벤트와 메모리 DOM·허용된 조회 기록을 갱신한다.
 */
async function clickPnlHome(h, attribute, value) {
  const button = h.document.querySelectorAll(`[${attribute}]`).find(node => node.tagName === 'BUTTON' && node.attributes[attribute] === value);
  assert.ok(button, `홈 동작 ${attribute}=${value}`);
  h.document.emit('click', button); await nextTurn();
  return button;
}

/**
 * 버튼으로 시작한 조회가 현재 화면을 유지하며 완료되는 합성 응답을 준비한다.
 * Args: h(메모리 앱), runId(새 실행 식별자).
 * Returns: 현재 기준과 연결한 완료 응답. Raises: 없음.
 * Side Effects: 메모리 응답 큐만 추가하며 실제 API나 모델을 호출하지 않는다.
 */
function prepareContextAnswer(h, runId) {
  const response = completedRun(runId);
  response.analysis = { ...structuredClone(h.app.state.analysis), revision: h.app.state.analysis.revision + 1, workspaceSelection: undefined };
  response.answer = '선택한 범위의 자료를 확인했습니다.';
  h.reply(`/api/analyses/${h.app.state.analysis.id}/chat`, { id: runId, status: 'QUEUED' });
  h.reply(`/api/runs/${runId}`, response);
  return response;
}

/**
 * 손익 비교를 검증하기 위한 합성 수치와 조직을 현재 실행 응답에 연결한다.
 * Args: runId(합성 실행 식별자).
 * Returns: 전사 조회 근거를 인용하면서 합성 인프라 조직의 세 금액을 설명하는 완료 응답.
 * Raises: 없음. Side Effects: 메모리만 사용하며 업무 자료나 조회 결과를 저장하지 않는다.
 */
function financialAnswerRun(runId = 'run-financial-answer') {
  const response = completedRun(runId), basis = response.analysis.basis;
  const other = { organization: { id: '12', name: '합성 지원 조직' }, rank: 1,
    planWon: '-70000000000', actualWon: '-71300000000', gapWon: '-1300000000',
    comparisonKey: '35:12:2026-10:ACTUAL_VS_PLAN', explanationStatus: 'NONE_IN_THRESHOLD_SCOPE',
    acceptedCount: 0, reviewingCount: 0, explanations: [], reviewing: [] };
  const selected = { ...other, organization: { id: '1', name: '합성 인프라 조직' }, rank: 8,
    planWon: '-300000120000', actualWon: '-299412345000', gapWon: '587775000',
    comparisonKey: '35:1:2026-10:ACTUAL_VS_PLAN' };
  const evidence = { id: 'monthly-financial-answer', tool: 'monthly_pnl', capturedAt: '2026-12-04T03:00:00Z',
    data: { basis, period: 'MONTH', unit: 'KRW', comparison: 'ACTUAL_VS_PLAN',
      selectedOrganizationId: null, rankingStatus: 'COMPLETE', organizations: [other, selected],
      worstUnderperformance: { organizationId: '12', gapWon: other.gapWon, rank: 1 },
      total: { op: '150023456000', vsPlanAmount: '1701230000' },
      planSource: { status: 'AVAILABLE', label: '승인 계획', year: 2026, fromMonth: 10, toMonth: 10,
        system: '경영팀을 부탁해', path: '/api/v1/home/divisions', amountDerivation: 'ACTUAL_MINUS_BACKEND_DIFFERENCE' },
      explanationScope: { status: 'AVAILABLE', scope: 'THRESHOLD_EXCEEDED_ACCEPTED', planSubmissionVerified: false } } };
  response.answer = '합성 인프라 조직의 영업이익 실적은 -2994.12345억 원, 계획은 -3000.0012억 원이며 계획 대비 차이는 5.87775억 원입니다. 조직 실적은 계획보다 양호하지만 영업이익 자체는 음수입니다. 같은 기준월 전사 영업이익 실적은 1500.23456억 원입니다.';
  response.citations = [evidence.id];
  response.trace = [{ tool: 'monthly_pnl', status: 'SUCCESS', observationId: evidence.id }];
  response.analysis = { ...response.analysis, workspaceSelection: undefined, answer: response.answer,
    evidence: [evidence], monthlyPnlEvidenceId: evidence.id, answerEvidenceIds: [evidence.id],
    answerFacts: ['actualWon', 'planWon', 'gapWon'].map((key, index) => ({
      id: `fact-${evidence.id}-${index}`, evidenceId: evidence.id, path: `/organizations/1/${key}`,
      value: selected[key], unit: 'WON', subject: selected.organization.name })) };
  return response;
}

/**
 * 현재 준비된 분석과 손익 답변의 읽기 폴링을 같은 실행으로 묶는다.
 * Args: h(메모리 앱), response(완료 응답), queued(수동 완료할 Promise 또는 생략).
 * Returns: 없음. Raises: 없음. Side Effects: 메모리 실행 상태와 합성 응답 큐만 변경한다.
 */
function queueFinancialAnswer(h, response, queued = response) {
  h.app.state.run = { id: response.id, analysisId: h.app.state.analysis.id, epoch: h.app.state.epoch,
    status: 'RUNNING', failures: 0, contextual: true, preserveWorkspace: true };
  h.reply(`/api/runs/${response.id}`, queued);
}

/**
 * 현재 추가된 Agent 대화의 실제 렌더링 문자열을 모은다.
 * Args: h(메모리 앱).
 * Returns: Agent 본문 HTML 목록. Raises: 없음.
 * Side Effects: 없음. 메모리 DOM만 읽고 파일이나 브라우저를 사용하지 않는다.
 */
function agentMessageBodies(h) {
  return h.document.getElementById('extraMessages').children.flatMap(block =>
    block.children.filter(node => node.className === 'agent-message').map(node => node.innerHTML));
}

/**
 * 현재 합성 기준에 연결된 수락 소명을 손익 답변과 월간 보고의 공통 근거로 만든다.
 * Args: h(현재 기준을 준비한 메모리 앱).
 * Returns: 실제 표시 검증을 통과하는 독립 MONTHLY_REPORT 응답.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 API·모델·파일을 사용하지 않는다.
 */
function acceptedCaseReport(h) {
  const basis = structuredClone(h.app.state.analysis.basis), home = h.app.dashboard.snapshot.monthly;
  const organizations = home.organizations.map(row => ({ ...structuredClone(row),
    comparisonKey: `${basis.id}:${basis.year}:${String(basis.month).padStart(2, '0')}:ACTUAL_VS_PLAN:${row.organization.id}`,
    explanations: [], reviewing: [], acceptedCount: 0, reviewingCount: 0, explanationStatus: 'NONE_IN_THRESHOLD_SCOPE' }));
  const selected = organizations[0];
  selected.explanationStatus = 'AVAILABLE'; selected.acceptedCount = 1;
  selected.explanations = [{ explanationId: '91', organization: structuredClone(selected.organization),
    comparisonKey: selected.comparisonKey, year: basis.year, month: basis.month, comparison: 'ACTUAL_VS_PLAN', status: 'ACCEPTED',
    item: '합성 용역비', gapAmount: '-20000000', answer: '  계약 조건을 변경한 수락 원문입니다.\n\n둘째 문단의 증빙 <확인>이 필요합니다.  ' }];
  const monthly = { basis: structuredClone(basis), period: 'MONTH', unit: 'KRW', comparison: 'ACTUAL_VS_PLAN',
    selectedOrganizationId: selected.organization.id, rankingStatus: 'COMPLETE', organizations,
    worstUnderperformance: { organizationId: selected.organization.id, gapWon: selected.gapWon, rank: selected.rank },
    total: structuredClone(home.total), company: { kpis: structuredClone(home.kpis) },
    planSource: { ...structuredClone(home.planSource), path: '/api/v1/home/divisions' },
    explanationScope: { status: 'AVAILABLE', scope: 'THRESHOLD_EXCEEDED_ACCEPTED', planSubmissionVerified: false } };
  const evidence = { id: 'monthly-accepted-case', tool: 'monthly_pnl', capturedAt: '2026-12-04T00:00:00Z', data: monthly,
    source: { path: '/api/v1/home/divisions', params: { masterId: basis.id, year: basis.year, month: basis.month, period: 'MONTH' } } };
  return { kind: 'MONTHLY_REPORT', basis, monthly, evidenceId: evidence.id, generatedAt: '2026-12-04T00:01:00Z',
    flashText: '합성 월간 보고 초안', interpretation: '같은 항목의 증빙을 확인합니다.', limitations: ['계획 제출본 ID 미제공'],
    analysis: { ...structuredClone(h.app.state.analysis), evidence: [evidence], monthlyPnlEvidenceId: evidence.id,
      answerEvidenceIds: [evidence.id], answer: '같은 기준월 수락 원문을 확인했습니다.' } };
}

/**
 * 실제 손익 답변 렌더러의 소명 조회·후속 버튼을 메모리 대화에 배치한다.
 * Args: h(현재 홈과 기준을 준비한 앱).
 * Returns: 해당 답변의 근거 보고 객체. Raises: AssertionError 원문 버튼 렌더 실패.
 * Side Effects: 메모리 분석·대화 DOM만 갱신한다.
 */
function mountAcceptedCaseAnswer(h) {
  const report = acceptedCaseReport(h);
  h.app.state.analysis = report.analysis;
  h.app.restoreConversation(report.analysis);
  h.document.emit('click', h.document.querySelector('[data-pnl-result-open]'));
  assert.ok(h.document.querySelector('[data-pnl-answer-case="read"]'));
  return report;
}

/**
 * 답변 카드가 고정한 원문 조회에 사용할 독립 API 응답을 준비한다.
 * Args: reason(전체 수락 원문).
 * Returns: 같은 확정본·조직·월·소명 식별자를 포함한 읽기 응답.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function acceptedCaseResponse(reason = '  같은 소명의 전체 원문\n\n계약 변경과 증빙을 확인합니다.  ') {
  return { masterId: '35', year: 2026, month: 10, organizationId: '7', explanationId: '91', comparison: 'ACTUAL_VS_PLAN', reason };
}

/**
 * 소명 도구만 성공한 답변의 실제 인용·관찰 계약을 준비한다.
 * Args: h(현재 기준의 메모리 앱), runId(완료 실행 ID).
 * Returns: monthly_pnl 없이 explanations 근거를 인용한 완료 응답.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function explanationOnlyRun(h, runId = 'run-explanation-only') {
  const report = acceptedCaseReport(h), card = structuredClone(report.monthly.organizations[0].explanations[0]);
  const evidence = { id: 'accepted-explanation-only', tool: 'explanations', capturedAt: '2026-12-04T00:00:00Z',
    data: { items: [card], reviewing: [{ organization: { id: '7' }, answer: '수락 전 회신은 공개하지 않습니다.' }] },
    source: { path: '/api/v1/report/explanations', params: { year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN' } } };
  const answer = '같은 항목의 수락 설명입니다. 증빙과 발생 기간을 확인해 주세요.';
  return { ...completedRun(runId), answer, citations: [evidence.id],
    trace: [{ tool: 'explanations', status: 'SUCCESS', observationId: evidence.id }],
    analysis: { ...structuredClone(h.app.state.analysis), workspaceSelection: undefined, answer, evidence: [evidence],
      monthlyPnlEvidenceId: null, answerFacts: [], answerEvidenceIds: [evidence.id] } };
}

/**
 * 소명 도구 단독 완료 답변이 전체 원문 카드와 동일 조회 버튼으로 표시되는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 원문 누락·다른 근거·수락 전 원문 노출.
 * Side Effects: 메모리 실행 폴링·읽기 API·대화 DOM만 변경한다.
 */
test('explanations 단독 답변도 실제 관찰 원문을 카드로 보여 주고 같은 소명 조회로 이어진다', async function explanationOnlyAnswerCard() {
  const h = harness(); preparePnlHome(h);
  const response = explanationOnlyRun(h), original = JSON.stringify(response);
  queueFinancialAnswer(h, response); await h.app.pollRun();
  assert.match(agentMessageBodies(h).at(-1), /보고서 열기/);
  assert.doesNotMatch(agentMessageBodies(h).at(-1), /계약 조건을 변경한 수락 원문입니다/);
  assert.equal(h.document.getElementById('pnlResultDialog').open, true);
  const html = h.document.getElementById('pnlResultContent').innerHTML;
  assert.match(html, /pnl-explanation-answer/);
  assert.match(html, /합성 용역비/);
  assert.match(html, /계약 조건을 변경한 수락 원문입니다/);
  assert.match(html, /둘째 문단의 증빙 &lt;확인&gt;이 필요합니다/);
  assert.match(html, /data-pnl-answer-explanation="91"/);
  assert.doesNotMatch(html, /수락 전 회신은 공개하지 않습니다|계획 미달|전사 참고/);
  assert.equal(JSON.stringify(response), original);
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', acceptedCaseResponse());
  await clickPnlHome(h, 'data-pnl-answer-case', 'read');
  assert.equal(h.app.dashboard.context.explanation.explanationId, '91');
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].method, 'GET');
});

/**
 * 대화 복원에도 인용된 수락 원문 카드를 표시하며 인용되지 않은 자료는 포함하지 않는다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 과거 원문 누락 또는 미인용 원문 노출.
 * Side Effects: 메모리 복원 DOM만 변경한다. 새 API나 모델 호출 없음.
 */
test('소명 단독 답변 복원은 같은 인용 원문 카드를 유지하고 미인용 자료를 숨긴다', function restoreExplanationOnlyAnswer() {
  const h = harness(); preparePnlHome(h);
  const response = explanationOnlyRun(h), analysis = response.analysis;
  analysis.evidence.push({ ...structuredClone(analysis.evidence[0]), id: 'uncited-explanation',
    data: { items: [{ ...structuredClone(analysis.evidence[0].data.items[0]), explanationId: '99', answer: '인용하지 않은 별도 소명' }], reviewing: [] } });
  const input = h.document.getElementById('intentInput'); input.value = '복원 전에 작성한 질문';
  h.app.restoreConversation(analysis);
  assert.equal(h.document.getElementById('pnlResultDialog').open, false);
  h.document.emit('click', h.document.querySelector('[data-pnl-result-open]'));
  const html = h.document.getElementById('pnlResultContent').innerHTML;
  assert.match(html, /pnl-explanation-answer/);
  assert.match(html, /둘째 문단의 증빙 &lt;확인&gt;이 필요합니다/);
  assert.doesNotMatch(html, /인용하지 않은 별도 소명/);
  assert.equal(h.document.getElementById('restoredSources').dataset.answerSources, 'accepted-explanation-only');
  assert.equal(input.value, '복원 전에 작성한 질문');
  assert.equal(h.calls.length, 0);
});

/**
 * 초기 대시보드에 없던 수락 소명이 최신 실제 관찰에 포함된 답변을 준비한다.
 * Args: h(메모리 앱), status(초기 소명 없음·조회 불가 또는 대시보드 오류).
 * Returns: 최신 소명 완료 응답. Raises: AssertionError 실제 폴링·렌더 실패.
 * Side Effects: 메모리 대시보드·분석·대화와 합성 폴링 기록만 변경한다.
 */
async function prepareFreshExplanation(h, status = 'NONE_IN_THRESHOLD_SCOPE') {
  preparePnlHome(h);
  const response = explanationOnlyRun(h), monthly = h.app.dashboard.snapshot.monthly;
  for (const row of monthly.organizations) {
    row.explanationCases = []; row.explanationStatus = status === 'NONE_IN_THRESHOLD_SCOPE' ? status : 'UNAVAILABLE';
    row.acceptedCount = status === 'NONE_IN_THRESHOLD_SCOPE' ? 0 : null;
  }
  monthly.explanationScope = { status: status === 'NONE_IN_THRESHOLD_SCOPE' ? 'AVAILABLE' : 'UNAVAILABLE',
    acceptedCount: status === 'NONE_IN_THRESHOLD_SCOPE' ? 0 : null };
  if (status === 'ERROR') { h.app.dashboard.snapshot = null; h.app.dashboard.status = 'error'; }
  queueFinancialAnswer(h, response); await h.app.pollRun();
  assert.ok(h.document.querySelector('[data-pnl-answer-case="read"]'));
  return response;
}

/**
 * 이전 대시보드 캐시의 빈 결과나 조회 실패가 최신 검증 원문 확인을 막지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 원문 조회·문맥·입력 불일치.
 * Side Effects: 메모리 실제 앱 클릭과 읽기 API만 실행한다.
 */
test('초기 소명 없음 또는 조회 실패 뒤 최신 답변의 수락 원문은 동일 단건 GET으로 열린다', async function freshCaseBypassesStaleDashboard() {
  for (const status of ['NONE_IN_THRESHOLD_SCOPE', 'UNAVAILABLE', 'ERROR']) {
    const h = harness(); await prepareFreshExplanation(h, status);
    const before = JSON.stringify(h.app.dashboard.snapshot), input = h.document.getElementById('intentInput'); input.value = '계속 작성할 질문';
    const response = acceptedCaseResponse('새로 수락된 전체 원문\n후속 확인 내용');
    h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', response);
    await clickPnlHome(h, 'data-pnl-answer-case', 'read');
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].path, '/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7');
    assert.equal(h.calls[1].method, 'GET');
    assert.equal(h.app.dashboard.context.caseOriginal, response.reason);
    assert.equal(h.document.getElementById('dashboardCaseItem').textContent, '합성 용역비');
    assert.equal(h.document.getElementById('dashboardCaseReason').textContent, response.reason);
    assert.equal(input.value, '계속 작성할 질문');
    assert.equal(JSON.stringify(h.app.dashboard.snapshot), before);
    assert.equal(h.app.state.busy, false);
    assert.ok(h.document.querySelectorAll('[data-followup-prompt]').every(button => !button.disabled));
  }
});

/**
 * 최신 수락 답변의 후속 검토가 단건 재확인 성공 뒤에만 같은 ID로 이어지는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 잘못된 ID·업무 발송·입력 변경.
 * Side Effects: 메모리 GET·읽기 Agent 실행만 기록한다.
 */
test('대시보드 소명 조회 불가여도 최신 수락 답변의 후속 검토는 재확인한 ID로 이어진다', async function freshCaseFollowup() {
  const h = harness(); await prepareFreshExplanation(h, 'UNAVAILABLE');
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', acceptedCaseResponse());
  prepareContextAnswer(h, 'run-fresh-case-followup');
  h.document.getElementById('intentInput').value = '내 입력 유지';
  await clickPnlHome(h, 'data-pnl-answer-case', 'followup');
  assert.equal(h.calls[1].method, 'GET');
  const chats = h.calls.filter(call => call.path.endsWith('/chat'));
  assert.equal(chats.length, 1);
  assert.deepEqual(chats[0].body.selectedExplanation, { organizationId: '7', explanationId: '91' });
  assert.equal(h.document.getElementById('intentInput').value, '내 입력 유지');
  assert.ok(h.calls.every(call => !/workflow|execute|send/.test(call.path)));
});

/**
 * 클릭한 보고서에 해당 소명과 조직이 없거나 기준이 바뀌면 조회하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 근거 없는 원문 요청.
 * Side Effects: 합성 근거·메모리 오류만 갱신한다.
 */
test('원문 버튼의 속성만으로는 미인용 수락 전 다른 조직의 소명을 조회할 수 없다', async function freshCaseNeedsCurrentEvidence() {
  for (const change of ['uncited', 'reviewing', 'organization', 'basis']) {
    const h = harness(); preparePnlHome(h);
    const response = explanationOnlyRun(h); queueFinancialAnswer(h, response); await h.app.pollRun();
    const button = h.document.querySelector('[data-pnl-answer-case="followup"]');
    if (change === 'uncited') button.dataset.pnlAnswerExplanation = '99';
    if (change === 'reviewing') button.dataset.pnlAnswerExplanation = '98';
    if (change === 'organization') button.dataset.pnlAnswerOrganization = '8';
    if (change === 'basis') h.app.state.analysis.basis.id = '34';
    h.document.emit('click', button); await nextTurn();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.dashboard.context, null);
    assert.equal(h.app.state.run, null);
  }
});

/**
 * 월간 관찰의 조회 범위 미확인과 같은 관찰 안의 중복 ID를 후속 근거로 허용하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 모호한 소명 조회.
 * Side Effects: 합성 월간 근거·버튼 오류만 변경한다.
 */
test('월간 소명 범위가 미확인이거나 같은 관찰의 ID가 중복되면 원문 버튼을 거부한다', async function monthlyCaseNeedsVerifiedScope() {
  for (const change of ['missing-scope', 'partial-scope', 'duplicate-row', 'duplicate-organization']) {
    const h = harness(); preparePnlHome(h); mountAcceptedCaseAnswer(h);
    const monthly = h.app.state.analysis.evidence[0].data, row = monthly.organizations[0];
    if (change === 'missing-scope') delete monthly.explanationScope.status;
    if (change === 'partial-scope') monthly.explanationScope.status = 'PARTIAL';
    if (change === 'duplicate-row') row.explanations.push(structuredClone(row.explanations[0]));
    if (change === 'duplicate-organization') monthly.organizations[1].explanations.push(structuredClone(row.explanations[0]));
    await clickPnlHome(h, 'data-pnl-answer-case', 'read');
    assert.equal(h.calls.length, 0);
    assert.equal(h.app.dashboard.context, null);
  }
});

/**
 * 서로 다른 실제 관찰에서 완전히 같은 소명을 인용하면 유일한 원문으로 조회한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 정상 중복 인용 거부.
 * Side Effects: 메모리 근거·원문 GET만 추가한다.
 */
test('서로 다른 인용 관찰의 동일 원문은 같은 단건 조회로 확인한다', async function exactCaseAcrossObservations() {
  const h = harness(); preparePnlHome(h); mountAcceptedCaseAnswer(h);
  const analysis = h.app.state.analysis, card = structuredClone(analysis.evidence[0].data.organizations[0].explanations[0]);
  analysis.evidence.push({ id: 'same-accepted-case', tool: 'explanations', data: { items: [card], reviewing: [] },
    source: { path: '/api/v1/report/explanations', params: { year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN' } } });
  analysis.answerEvidenceIds.push('same-accepted-case');
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', acceptedCaseResponse());
  await clickPnlHome(h, 'data-pnl-answer-case', 'read');
  assert.equal(h.calls.length, 1);
  assert.equal(h.app.dashboard.context.caseOriginal, acceptedCaseResponse().reason);
});

/**
 * 전사 월간 조회가 한 조직을 강조하면서 두 조직의 원문을 보유한 실제 완료 응답을 만든다.
 * Args: h(현재 기준 메모리 앱).
 * Returns: monthly_pnl만 성공한 두 조직 원문 완료 응답.
 * Raises: 없음. Side Effects: 합성 데이터만 만들며 API·원천·파일을 변경하지 않는다.
 */
function wholeMonthlyCaseRun(h) {
  const report = acceptedCaseReport(h), row = report.monthly.organizations[1];
  report.monthly.selectedOrganizationId = null;
  row.explanationStatus = 'AVAILABLE'; row.acceptedCount = 1;
  row.explanations = [{ ...structuredClone(report.monthly.organizations[0].explanations[0]), explanationId: '94',
    organization: structuredClone(row.organization), comparisonKey: row.comparisonKey,
    item: '지원조직 자문비', answer: '다른 조직에서 수락한 계약 사유입니다.' }];
  report.analysis.answerFacts = [{ evidenceId: report.evidenceId, path: '/organizations/0/gapWon',
    value: report.monthly.organizations[0].gapWon, unit: 'WON' }];
  return { ...completedRun('run-all-monthly-cases'), analysis: report.analysis, answer: '최대 미달 조직과 조회된 조직별 수락 사유를 확인했습니다.',
    citations: [report.evidenceId], trace: [{ tool: 'monthly_pnl', status: 'SUCCESS', observationId: report.evidenceId }] };
}

/**
 * 전사 원조회에서 강조 조직 밖의 원문도 해당 조직·ID로 재확인할 수 있는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 다른 조직 누락 또는 ID 변경.
 * Side Effects: 실제 앱 폴링·원문 버튼·메모리 GET만 실행한다.
 */
test('전사 월간 답변에서 강조 조직 밖의 수락 원문도 실제 같은 조직 GET으로 열린다', async function wholeMonthlyAnswerCase() {
  const h = harness(); preparePnlHome(h);
  const response = wholeMonthlyCaseRun(h); queueFinancialAnswer(h, response); await h.app.pollRun();
  const html = h.document.getElementById('pnlResultContent').innerHTML;
  assert.match(html, /최대 미달 조직/);
  assert.match(html, /조직별 영업이익 비교/);
  assert.match(html, /계획 대비 차이 순서 · 2개 조직/);
  assert.match(html, /data-pnl-answer-explanation="91"/);
  assert.match(html, /data-pnl-answer-explanation="94"/);
  const original = { ...acceptedCaseResponse('지원조직의 재확인 원문'), organizationId: '8', explanationId: '94' };
  h.reply('/api/dashboard/explanations/94?year=2026&masterId=35&organizationId=8', original);
  const button = h.document.querySelectorAll('[data-pnl-answer-case="read"]').find(item => item.dataset.pnlAnswerExplanation === '94');
  assert.ok(button); h.document.emit('click', button); await nextTurn();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].path, '/api/dashboard/explanations/94?year=2026&masterId=35&organizationId=8');
  assert.equal(h.app.dashboard.context.organizationId, '8');
  assert.equal(h.app.dashboard.context.caseOriginal, original.reason);
});

/**
 * 같은 기준의 다음 답변 이후에도 이전 보고서의 소명 버튼이 당시 근거를 사용하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 보고서 또는 원문 연결 오류.
 * Side Effects: 메모리 대화·모달·읽기 API만 변경한다.
 */
test('나중 답변 뒤에도 이전 보고서와 같은 조직의 수락 원문을 다시 연다', async function earlierReportCase() {
  const h = harness(); preparePnlHome(h);
  const response = wholeMonthlyCaseRun(h); queueFinancialAnswer(h, response); await h.app.pollRun();
  const dialog = h.document.getElementById('pnlResultDialog');
  const reopen = h.document.querySelector('[data-pnl-result-open]');
  assert.equal(dialog.open, true);
  dialog.close();
  assert.equal(h.document.activeElement, reopen);
  const later = explanationOnlyRun(h, 'run-next-explanation');
  queueFinancialAnswer(h, later); await h.app.pollRun();
  assert.doesNotMatch(h.document.getElementById('pnlResultContent').innerHTML, /data-pnl-answer-explanation="94"/);
  dialog.close();
  h.document.emit('click', reopen);
  assert.equal(dialog.open, true);
  assert.equal(h.document.getElementById('pnlResultContent').scrollTop, 0);
  const button = h.document.querySelectorAll('[data-pnl-answer-case="read"]').find(item => item.dataset.pnlAnswerExplanation === '94');
  assert.ok(button);
  const original = { ...acceptedCaseResponse('이전 보고서의 같은 조직 원문'), organizationId: '8', explanationId: '94' };
  h.reply('/api/dashboard/explanations/94?year=2026&masterId=35&organizationId=8', original);
  h.document.emit('click', button); await nextTurn();
  assert.equal(dialog.open, false);
  assert.equal(h.calls.length, 3);
  assert.equal(h.app.dashboard.context.caseOriginal, original.reason);
  h.app.restoreConversation(null);
  h.document.emit('click', reopen);
  assert.equal(dialog.open, false);
});

/**
 * 최신 답변이 있더라도 원문 재확인이 실패하면 이전 사유로 후속 검토를 진행하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 실패 후 후속 실행.
 * Side Effects: 합성 오류 GET과 화면 상태만 기록한다.
 */
test('새 수락 답변의 원문 조회 오류는 표시하고 후속 검토를 실행하지 않는다', async function freshCaseReadFailure() {
  for (const status of [403, 404, 409]) {
    const h = harness(); await prepareFreshExplanation(h, 'UNAVAILABLE');
    const error = new Error('같은 수락 원문을 재확인하지 못했습니다.'); error.status = status;
    h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', error);
    await clickPnlHome(h, 'data-pnl-answer-case', 'followup');
    assert.equal(h.calls.length, 2);
    assert.equal(h.app.dashboard.context.caseOriginal, undefined);
    assert.match(h.document.getElementById('dashboardCaseStatus').textContent, /재확인하지 못했습니다/);
    assert.equal(h.app.state.run, null);
    assert.equal(h.app.state.busy, false);
    assert.ok(h.document.querySelectorAll('[data-followup-prompt]').every(button => button.disabled));
  }
});

/**
 * 대시보드 실패와 무관하게 재확인한 원문 옆 후속 버튼이 같은 소명 ID를 사용하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 잠금 유지·다른 ID 후속 요청.
 * Side Effects: 메모리 원문 조회와 읽기 Agent 실행만 기록한다.
 */
test('대시보드 조회 실패 중에도 확인한 원문 옆 후속 버튼은 같은 ID로 작동한다', async function freshCaseSidebarFollowup() {
  const h = harness(); await prepareFreshExplanation(h, 'ERROR');
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', acceptedCaseResponse());
  await clickPnlHome(h, 'data-pnl-answer-case', 'read');
  prepareContextAnswer(h, 'run-fresh-sidebar-followup');
  await clickPnlHome(h, 'data-followup-prompt', 'request');
  const chats = h.calls.filter(call => call.path.endsWith('/chat'));
  assert.equal(chats.length, 1);
  assert.deepEqual(chats[0].body.selectedExplanation, { organizationId: '7', explanationId: '91' });
  assert.ok(h.calls.every(call => !/workflow|execute|send/.test(call.path)));
});

/**
 * 같은 원문을 확인하는 동안 계정·기준·세대가 바뀌면 늦은 사유와 후속 검토를 버린다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 오래된 원문·대화 실행.
 * Side Effects: 메모리 요청 대기와 세션 상태만 변경한다.
 */
test('원문 재확인 중 계정 기준 세대가 바뀌면 늦은 응답과 후속 검토를 적용하지 않는다', async function freshCaseLateResponse() {
  for (const change of ['actor', 'basis', 'epoch', 'logout']) {
    const h = harness(); await prepareFreshExplanation(h);
    const pending = deferred(); h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', pending.promise);
    await clickPnlHome(h, 'data-pnl-answer-case', 'followup');
    const context = h.app.dashboard.context;
    assert.equal(h.app.state.busy, true);
    if (change === 'actor') h.app.state.actor = { id: '2', name: '다른 계정' };
    if (change === 'basis') h.document.getElementById('basisSelect').value = '34';
    if (change === 'epoch') h.app.state.epoch += 1;
    if (change === 'logout') h.app.clearAnalysisSession();
    pending.resolve(acceptedCaseResponse('늦게 도착한 원문')); await nextTurn();
    assert.equal(context.caseOriginal, undefined);
    assert.notEqual(h.document.getElementById('dashboardCaseReason').textContent, '늦게 도착한 원문');
    assert.ok(h.calls.every(call => !call.path.endsWith('/chat')));
    assert.equal(h.app.state.run, null);
    assert.equal(h.app.state.busy, false);
  }
});

/**
 * 빠른 재클릭이 같은 원문 GET이나 후속 검토 실행을 중복 생성하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 중복 호출 또는 잠금 미해제.
 * Side Effects: 메모리 클릭·대기 응답과 읽기 Agent 요청만 기록한다.
 */
test('원문 확인 중 중복 클릭을 잠그고 성공 뒤 후속 검토를 한 번만 실행한다', async function freshCaseDuplicateClick() {
  const h = harness(); await prepareFreshExplanation(h);
  const pending = deferred(); h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', pending.promise);
  prepareContextAnswer(h, 'run-fresh-case-once');
  const button = await clickPnlHome(h, 'data-pnl-answer-case', 'followup');
  assert.equal(button.disabled, true);
  h.document.emit('click', button); await nextTurn();
  assert.equal(h.calls.length, 2);
  pending.resolve(acceptedCaseResponse()); await nextTurn(); await nextTurn();
  assert.equal(h.calls.filter(call => call.path.startsWith('/api/dashboard/explanations/')).length, 1);
  assert.equal(h.calls.filter(call => call.path.endsWith('/chat')).length, 1);
  assert.equal(h.app.state.busy, false);
});

/**
 * 답변에서 누른 원문 확인이 같은 비교 건의 읽기 요청과 문맥으로 이어지는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 다른 원문·입력 변경·업무 실행.
 * Side Effects: 실제 앱 이벤트와 메모리 HTTP·DOM만 사용한다.
 */
test('손익 답변의 원문 확인은 같은 소명 GET과 항목·기간·전체 원문으로 이어지며 질문을 채우지 않는다', async function answerCaseRead() {
  const h = harness(); preparePnlHome(h); mountAcceptedCaseAnswer(h);
  const input = h.document.getElementById('intentInput'); input.value = '계속 작성 중인 질문';
  const response = acceptedCaseResponse();
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', response);
  await clickPnlHome(h, 'data-pnl-answer-case', 'read');
  assert.deepEqual(h.calls, [{ path: '/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', method: 'GET', body: undefined }]);
  assert.equal(h.app.dashboard.context.explanation.explanationId, '91');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(h.app.dashboard.context.caseOriginal, response.reason);
  assert.equal(h.document.getElementById('dashboardCaseReason').textContent, response.reason);
  assert.equal(h.document.getElementById('dashboardCaseItem').textContent, '합성 용역비');
  assert.match(h.document.getElementById('dashboardCasePeriod').textContent, /2026년 10월.*계획 대비/);
  assert.equal(h.document.getElementById('dashboardCaseSource').open, true);
  assert.equal(h.document.getElementById('dashboardCaseRead').hidden, true);
  assert.equal(input.value, '계속 작성 중인 질문');
  assert.equal(h.app.state.run, null);
  assert.equal(h.app.state.busy, false);
});

/**
 * 답변 카드의 후속 검토가 먼저 같은 원문을 확인한 뒤 그 ID만 대화로 전달하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 다른 ID·입력 자동 채움·발송.
 * Side Effects: 합성 GET·대화 실행·폴링만 기록하고 업무 요청은 실행하지 않는다.
 */
test('손익 답변의 후속 검토는 같은 원문 재조회 뒤 해당 ID로만 대화하며 발송하지 않는다', async function answerCaseFollowup() {
  const h = harness(); preparePnlHome(h); mountAcceptedCaseAnswer(h);
  const input = h.document.getElementById('intentInput'); input.value = '작성 중인 문장 유지';
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', acceptedCaseResponse());
  prepareContextAnswer(h, 'run-answer-case-followup');
  await clickPnlHome(h, 'data-pnl-answer-case', 'followup');
  assert.equal(h.calls[0].method, 'GET');
  assert.equal(h.calls[0].path, '/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7');
  const request = h.calls.find(call => call.path.endsWith('/chat'));
  assert.ok(request);
  assert.deepEqual(request.body.selectedExplanation, { organizationId: '7', explanationId: '91' });
  assert.match(request.body.message, /추가 확인 요청과 개선 조치 검토안/);
  assert.match(request.body.message, /담당자·기한은 미지정/);
  assert.equal(input.value, '작성 중인 문장 유지');
  assert.equal(h.calls.length, 3);
  assert.ok(h.calls.every(call => !/workflow|execute|send/.test(call.path)));
});

/**
 * 오래된 답변과 현재 조회에서 수락하지 않은 소명을 실행 경계에서 거부하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 잘못된 기준·원문 요청.
 * Side Effects: 메모리 버튼 속성과 앱 오류 표시만 변경한다.
 */
test('답변 소명 버튼은 다른 기준·조직·수락 전·다른 월 소명을 조회하지 않는다', async function rejectAnswerCaseScope() {
  for (const mutation of [{ pnlAnswerBasis: '34' }, { pnlAnswerYear: '2025' }, { pnlAnswerMonth: '9' },
    { pnlAnswerOrganization: '8' }, { pnlAnswerExplanation: '92' }, { pnlAnswerExplanation: '93' }, { pnlAnswerExplanation: '999' }]) {
    const h = harness(); preparePnlHome(h); mountAcceptedCaseAnswer(h);
    const input = h.document.getElementById('intentInput'); input.value = '보존할 질문';
    const button = h.document.querySelector('[data-pnl-answer-case="followup"]'); Object.assign(button.dataset, mutation);
    h.document.emit('click', button); await nextTurn();
    assert.equal(h.calls.length, 0);
    assert.equal(h.app.dashboard.context, null);
    assert.equal(h.app.state.run, null);
    assert.equal(input.value, '보존할 질문');
  }
});

/**
 * 원문 조회 실패나 다른 소명 응답 뒤에는 후속 모델 실행을 하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 잘못된 원문 채택·후속 실행.
 * Side Effects: 합성 GET과 오류 안내만 변경한다.
 */
test('소명 원문 응답의 기준·조직·ID 불일치는 후속 검토로 넘어가지 않는다', async function rejectAnswerCaseResponse() {
  for (const change of [{ masterId: '34' }, { year: 2025 }, { month: 9 }, { organizationId: '8' },
    { explanationId: '92' }, { comparison: 'FORECAST_VS_PLAN' }, { reason: '  ' }]) {
    const h = harness(); preparePnlHome(h); mountAcceptedCaseAnswer(h);
    h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', { ...acceptedCaseResponse(), ...change });
    await clickPnlHome(h, 'data-pnl-answer-case', 'followup');
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].method, 'GET');
    assert.equal(h.app.dashboard.context.caseOriginal, undefined);
    assert.match(h.document.getElementById('dashboardCaseStatus').textContent, /확인하지 못했습니다/);
    assert.equal(h.app.state.run, null);
  }
});

/**
 * 보고서 원문 버튼이 같은 분석 버전의 전체 사유를 별도 읽기 문맥으로 여는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 보고서·문맥·입력 불일치.
 * Side Effects: 메모리 보고서와 원문 DOM만 갱신한다. 네트워크·모델·발송 없음.
 */
test('월간 보고의 원문 확인은 같은 버전의 항목과 전체 사유를 바로 열고 입력을 유지한다', async function monthlyReportCaseRead() {
  const h = harness(); preparePnlHome(h);
  const report = acceptedCaseReport(h), original = JSON.stringify(report);
  h.app.state.report = report;
  h.document.getElementById('reportContent').innerHTML = monthlyReport.monthlyReportMarkup(report);
  h.document.getElementById('reportDialog').showModal();
  const input = h.document.getElementById('intentInput'); input.value = '보고서에서 작성하던 질문';
  await clickPnlHome(h, 'data-report-case', '91');
  assert.equal(h.document.getElementById('reportDialog').open, false);
  assert.equal(h.document.getElementById('dashboardCaseSource').open, true);
  assert.equal(h.document.getElementById('dashboardCaseItem').textContent, '합성 용역비');
  assert.match(h.document.getElementById('dashboardCasePeriod').textContent, /2026년 10월.*계획 대비/);
  assert.equal(h.document.getElementById('dashboardCaseReason').textContent, report.monthly.organizations[0].explanations[0].answer);
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(h.app.dashboard.context.explanation.explanationId, '91');
  assert.equal(h.calls.length, 0);
  assert.equal(input.value, '보고서에서 작성하던 질문');
  assert.equal(JSON.stringify(report), original);
});

/**
 * 렌더 후 버전·수락 상태가 달라진 보고서의 원문 연결을 다시 검증하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 오래된 보고서·수락 전 원문 공개.
 * Side Effects: 메모리 보고서·버튼·오류 안내만 변경한다.
 */
test('보고서 원문 버튼은 다른 분석 버전과 수락 범위를 벗어난 카드를 거부한다', async function rejectMonthlyReportCase() {
  for (const mutation of [
    (h, report) => { h.app.state.analysis.revision += 1; },
    (h, report) => { report.monthly.organizations[0].explanations[0].status = 'REVIEWING'; },
    (h, report) => { report.monthly.organizations[0].explanations[0].year = 2025; },
    (h, report) => { report.monthly.organizations[0].explanations[0].organization.id = '8'; },
    (h, report) => { report.monthly.organizations[0].explanations[0].comparisonKey = 'other-comparison'; }
  ]) {
    const h = harness(); preparePnlHome(h);
    const report = acceptedCaseReport(h); h.app.state.report = report;
    h.document.getElementById('reportContent').innerHTML = monthlyReport.monthlyReportMarkup(report);
    h.document.getElementById('reportDialog').showModal();
    const button = h.document.querySelector('[data-report-case="91"]'); assert.ok(button);
    mutation(h, report);
    h.document.emit('click', button); await nextTurn();
    assert.equal(h.document.getElementById('reportDialog').open, true);
    assert.equal(h.app.dashboard.context, null);
    assert.equal(h.calls.length, 0);
    assert.ok(h.document.getElementById('reportError').textContent);
  }
});

/**
 * 같은 비교의 판단 버튼이 현재 조직 화면만 전환하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 실제 앱 클릭 핸들러와 메모리 DOM만 갱신한다.
 */
test('판단 카드의 다음 확인은 같은 조직 소명으로 이동하고 모델·업무 전송·입력 채우기를 하지 않는다', async function decisionNavigation() {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7');
  const input = h.document.getElementById('intentInput'); input.value = '작성 중인 질문';
  const button = h.document.querySelector('[data-pnl-answer-action]');
  assert.equal(button.dataset.pnlAnswerAction, 'explanations');
  const calls = h.calls.length;
  h.document.emit('click', button); await nextTurn();
  assert.equal(h.app.workspace.homeRelation, 'explanations');
  assert.equal(h.app.workspace.homeOrganizationId, '7');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(input.value, '작성 중인 질문');
  assert.equal(h.calls.length, calls);
  assert.equal(h.app.state.run, null);
});

/**
 * 과거 판단의 다른 확정본이나 없는 조직을 현재 문맥에 적용하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 메모리 버튼·기준 선택·오류 안내만 갱신한다.
 */
test('과거 기준 판단 버튼과 없는 조직의 판단 버튼은 현재 화면·업무 상태를 바꾸지 않는다', async function staleDecisionNavigation() {
  for (const mutation of [{ pnlAnswerBasis: '34' }, { pnlAnswerYear: '2025' }, { pnlAnswerMonth: '9' }, { pnlAnswerOrganization: '999' }]) {
    const h = harness(); preparePnlHome(h);
    await clickPnlHome(h, 'data-pnl-organization', '7');
    const button = h.document.querySelector('[data-pnl-answer-action]'); Object.assign(button.dataset, mutation);
    const before = JSON.stringify({ workspace: h.app.workspace, context: h.app.dashboard.context, workflow: h.app.workflow });
    const calls = h.calls.length;
    h.document.emit('click', button); await nextTurn();
    assert.equal(JSON.stringify({ workspace: h.app.workspace, context: h.app.dashboard.context, workflow: h.app.workflow }), before);
    assert.equal(h.calls.length, calls);
    assert.equal(h.app.state.run, null);
  }
});

/**
 * 완료한 손익 답변을 새 앱 인스턴스에서 같은 계정으로만 다시 볼 수 있는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 공유 메모리 저장소와 합성 읽기 API만 사용한다. 실제 저장소·파일을 쓰지 않는다.
 */
test('보관함은 서버 세션이 비어도 같은 계정 기록을 유지하고 다른 계정·업무 서버와 분리한다', async function archiveAcrossInstances() {
  const storage = memoryStorage(), first = harness({ storage }); preparePnlHome(first);
  const response = financialAnswerRun('run-archived-answer'); queueFinancialAnswer(first, response);
  await first.app.pollRun();
  assert.equal(first.app.archive.error, '');
  const next = harness({ storage }); preparePnlHome(next);
  next.reply('/api/analyses', { items: [] }); await next.app.openHistory();
  assert.match(next.document.getElementById('historyBody').innerHTML, /data-archive-id="answer:run-archived-answer"/);
  assert.match(next.document.getElementById('historyBody').innerHTML, /서버 재시작 후에도 유지/);
  next.app.state.actor = { id: '2', name: '다른 기획자' };
  next.reply('/api/analyses', { items: [] }); await next.app.openHistory();
  assert.doesNotMatch(next.document.getElementById('historyBody').innerHTML, /answer:run-archived-answer/);
  next.app.state.actor = { id: '1', name: '처음 기획자' };
  next.app.state.config.businessUrl = 'https://different-business.example';
  next.reply('/api/analyses', { items: [] }); await next.app.openHistory();
  assert.doesNotMatch(next.document.getElementById('historyBody').innerHTML, /answer:run-archived-answer/);
});

/**
 * 보관 결과의 판단 버튼이 현재 분석과 실행 가능한 업무 문맥을 변경하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 보관 모달과 메모리 저장소만 갱신한다.
 */
test('보관한 손익 판단은 읽기 전용으로 열리고 현재 분석·초안·요청을 덮어쓰지 않는다', async function archiveReadOnly() {
  const h = harness(); preparePnlHome(h);
  const analysis = financialAnswerRun().analysis;
  h.app.rememberWorkspace({ type: 'ANALYSIS', id: 'archived-review', basis: analysis.basis, analysis });
  const before = JSON.stringify({ analysis: h.app.state.analysis, workspace: h.app.workspace, workflow: h.app.workflow, context: h.app.dashboard.context });
  const calls = h.calls.length;
  h.app.openArchivedRecord('archived-review');
  const html = h.document.getElementById('historyBody').innerHTML;
  assert.match(html, /archive-snapshot/);
  assert.match(html, /합성 인프라 조직/);
  const button = h.document.querySelectorAll('[data-pnl-answer-action]').find(node => node.closest('.archive-snapshot'));
  assert.ok(button, '보관 결과의 기준 고정 판단 버튼');
  h.document.emit('click', button); await nextTurn();
  assert.equal(JSON.stringify({ analysis: h.app.state.analysis, workspace: h.app.workspace, workflow: h.app.workflow, context: h.app.dashboard.context }), before);
  assert.equal(h.calls.length, calls);
  assert.equal(h.app.state.run, null);
});

/**
 * 보관한 인력 조건을 다시 쓸 때 당시 결과를 복사하지 않고 현재 같은 기준을 조회·재계산하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 합성 GET과 순수 계산 응답, 메모리 보관소만 사용한다. 업무 전송은 하지 않는다.
 */
test('보관 인력 조건 재사용은 현재 확정본을 확인하고 새 계산 결과가 올 때까지 이전 결과를 표시하지 않는다', async function archivedWorkforceRecalculation() {
  const h = harness(), data = preparePnlHome(h);
  const draft = workforceView.initialWorkforceDraft([{ name: '100명 채용', hires: 100, exits: 0, month: 4 },
    { name: '200명 채용', hires: 200, exits: 0, month: 7 }]);
  Object.assign(draft, { baselineMode: 'manual', baselineHeadcount: '300', annualCostPerPersonWon: '6000', profitTarget: '7' });
  const previous = linkedSimulationResult('7');
  previous.inputs = workforceState.workforcePayload(draft);
  assert.ok(h.app.rememberWorkspace({ id: 'saved-workforce', type: 'WORKFORCE', basis: data.basis, draft, result: previous }), h.app.archive.error);
  for (let index = 0; index < 2; index++) {
    h.reply('/api/bases?year=2026', { items: [data.basis], defaultId: '35' });
    h.reply('/api/dashboard?year=2026&masterId=35', data.snapshot);
    h.reply('/api/dashboard/timeline?year=2026&masterId=35', data.timeline);
  }
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  h.reply('/api/workforce/simulate', pending);
  const reusing = h.app.reuseArchivedRecord('saved-workforce');
  await nextTurn();
  const calls = h.calls.filter(call => call.path === '/api/workforce/simulate');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.comparison, { masterId: '35', organizationId: '7' });
  assert.equal(calls[0].body.baselineHeadcount, 300);
  assert.equal(calls[0].body.annualCostPerPersonWon, '60000000');
  assert.equal(h.app.workspace.result, null);
  const fresh = linkedSimulationResult('7');
  fresh.inputs = workforceState.workforcePayload(draft);
  fresh.scenarios[0].annualCostWon = '23000000000';
  finish(fresh); await reusing;
  assert.equal(h.app.workspace.result.scenarios[0].annualCostWon, '23000000000');
  assert.notEqual(h.app.workspace.result.scenarios[0].annualCostWon, previous.scenarios[0].annualCostWon);
  assert.equal(h.app.workspace.error, '');
  assert.equal(h.calls.some(call => call.path.endsWith('/chat') || call.path.startsWith('/api/workflow')), false);
});

/**
 * 같은 실행의 조직 사실이 전사 최다 미달 행 대신 선택 조직의 비교 카드로 표시되는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
 * Side Effects: 메모리 앱의 읽기 폴링과 대화 렌더링만 수행한다.
 */
test('손익 답변은 실제 조직 사실의 개선액·영업손실·계획실적 표와 전사 참고를 나눠 표시한다', async function financialAnswerCard() {
  const h = harness(); preparePnlHome(h);
  const response = financialAnswerRun(); queueFinancialAnswer(h, response);
  await h.app.pollRun();
  const [receipt] = agentMessageBodies(h);
  assert.match(receipt, /보고서 열기/);
  assert.doesNotMatch(receipt, /pnl-answer-table/);
  assert.equal(h.document.getElementById('pnlResultDialog').open, true);
  const html = h.document.getElementById('pnlResultContent').innerHTML;
  assert.match(html, /pnl-answer-card/);
  assert.match(html, /합성 인프라 조직/);
  assert.match(html, /계획 상회/); assert.match(html, /영업손실/);
  assert.match(html, /\+5\.87775/); assert.match(html, /-2,994\.12345/); assert.match(html, /-3,000\.0012/);
  assert.match(html, /pnl-answer-table/); assert.match(html, /pnl-answer-company/);
  assert.match(html, /1,500\.23456/); assert.match(html, /\+17\.0123/);
  assert.match(html, /계획본 연결 미확인/);
  assert.match(html, /<details[^>]*><summary>해석<\/summary>/);
  assert.ok(html.includes(response.answer));
  assert.equal(h.app.state.run, null);
  assert.deepEqual(h.calls.map(call => call.path), [`/api/runs/${response.id}`]);
});

/**
 * 기록 복원이 현재 화면 조직이 아닌 저장된 답변 사실로 동일한 비교 카드를 만드는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
 * Side Effects: 복원 DOM과 메모리 선택 문맥만 갱신한다.
 */
test('손익 기록 복원도 저장된 근거로 같은 카드와 접힌 해석을 표시한다', function restoredFinancialCard() {
  const h = harness(); preparePnlHome(h);
  const response = financialAnswerRun();
  h.app.dashboard.context = { organizationId: '12', label: '다른 선택 조직' };
  h.app.restoreConversation(response.analysis);
  h.document.emit('click', h.document.querySelector('[data-pnl-result-open]'));
  const html = h.document.getElementById('pnlResultContent').innerHTML;
  assert.match(html, /<summary>해석<\/summary>/);
  assert.match(html, /합성 인프라 조직/); assert.match(html, /\+5\.87775/);
  assert.equal(h.document.getElementById('restoredAnswer').hidden, false);
  assert.equal(h.calls.length, 0);
});

/**
 * 모델 문장에 금액이 있어도 월간 원본 근거가 없으면 숫자 카드를 합성하지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
 * Side Effects: 메모리 읽기 폴링과 일반 답변 렌더링만 수행한다.
 */
test('구조화 손익 근거가 없는 답변은 문장 속 금액으로 차트나 비교표를 만들지 않는다', async function noFinancialEvidence() {
  const h = harness(); preparePnlHome(h);
  const response = financialAnswerRun();
  response.analysis.evidence = []; response.analysis.answerEvidenceIds = []; response.analysis.answerFacts = [];
  response.analysis.monthlyPnlEvidenceId = null; response.citations = []; response.trace = [];
  queueFinancialAnswer(h, response); await h.app.pollRun();
  const [html] = agentMessageBodies(h);
  assert.match(html, /agent-answer/); assert.ok(html.includes(response.answer));
  assert.doesNotMatch(html, /pnl-answer-card|pnl-answer-table/);
});

/**
 * 기준월 전환 후 도착한 이전 실행 결과를 대화나 비교 카드에 붙이지 않는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
 * Side Effects: 지연 Promise와 메모리 기준 변경만 수행한다.
 */
test('기준본 변경 뒤 도착한 손익 답변은 이전 월 카드로 남지 않는다', async function lateFinancialAnswer() {
  const h = harness(), data = preparePnlHome(h), waiting = deferred();
  const response = financialAnswerRun(); queueFinancialAnswer(h, response, waiting.promise);
  const polling = h.app.pollRun();
  h.app.state.epoch += 1; h.app.state.run = null;
  h.app.state.analysis = { ...h.app.state.analysis, basis: data.previousBasis };
  waiting.resolve(response); await polling;
  assert.deepEqual(agentMessageBodies(h), []);
  assert.equal(h.app.state.analysis.basis.month, 9);
});

/**
 * 다른 기준월의 근거가 잘못 연결된 응답은 카드보다 일반 답변으로 제한하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
 * Side Effects: 메모리 응답의 근거 기준만 바꾸고 읽기 폴링을 수행한다.
 */
test('손익 답변의 근거 기준월이 분석과 다르면 카드에 금액을 표시하지 않는다', async function mismatchedFinancialBasis() {
  const h = harness(), data = preparePnlHome(h), response = financialAnswerRun();
  response.analysis.evidence[0].data.basis = data.previousBasis;
  queueFinancialAnswer(h, response); await h.app.pollRun();
  const [html] = agentMessageBodies(h);
  assert.match(html, /agent-answer/); assert.doesNotMatch(html, /pnl-answer-card|pnl-answer-table/);
});

/**
 * 확정 손익과 별개의 같은 월 검토 대기 제출본을 만든다.
 * Args: 없음. Returns: 업무 맥락·미리보기 합성 응답. Raises: 없음.
 * Side Effects: 메모리 자료만 생성하며 실제 업무 API를 호출하지 않는다.
 */
function workflowFixture() {
  const context = { basis: pnlHomeFixture().basis, organization: { id: '7', name: '합성사업부' }, role: 'PLANNER', status: 'READY', submissions: [
    { id: '401', label: '새 합성 제출본', period: '2026.10', status: 'PENDING', canRequestExplanation: true, canRequestResubmission: true,
      reviewItems: [{ id: '501', label: '합성 검토 항목', month: 10, scenario: 'ACTUAL', tab: 'NEEDS_REVIEW', gapWon: '-1200000', canRequestExplanation: true }] }
  ] };
  const preview = { previewId: 'preview-memory', status: 'PREPARED', action: 'REQUEST_EXPLANATION', basis: context.basis, organization: context.organization,
    submission: { id: '401', label: '새 합성 제출본', period: '2026.10' }, items: [{ id: '501', label: '합성 검토 항목' }],
    message: '차이 발생 사유 확인', dueAt: '2027-01-01T23:59:59+09:00', expiresAt: '2027-01-01T10:00:00Z' };
  return { context, preview };
}

/**
 * 실제 그래프·업무 버튼으로 합성 조직의 요청 화면을 연다.
 * Args: h(메모리 앱), context(합성 응답). Returns: Promise<void>. Raises: 버튼 누락.
 * Side Effects: 읽기 호출을 메모리에 기록하고 요청 폼을 렌더한다.
 */
async function openWorkflowFixture(h, context = workflowFixture().context) {
  preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7');
  h.reply('/api/workflow/context?year=2026&masterId=35&organizationId=7', context);
  h.reply('/api/workflow/requests?year=2026&masterId=35', { ...requestCenterFixture(), role: context.role });
  await clickPnlHome(h, 'data-pnl-relation', 'workflow');
}

/**
 * 실제 요청 필드 이벤트로 항목·내용·기한을 입력한다.
 * Args: h(메모리 앱). Returns: 없음. Raises: 요소 누락.
 * Side Effects: 입력 이벤트만 발생시키며 전송하지 않는다.
 */
function fillWorkflowFixture(h) {
  const item = h.document.querySelector('[data-workflow-item="501"]'); item.checked = true; h.document.emit('change', item);
  for (const [field, value] of [['message', '차이 발생 사유 확인'], ['dueDate', '2027-01-01']]) {
    const input = h.document.querySelector(`[data-workflow-field="${field}"]`); input.value = value; h.document.emit('input', input);
  }
}

/**
 * 실제 요청 계약을 따른 월간/연간 목록과 미선택 조직을 메모리에서 준비한다.
 * Args: requestId(상세 선택). Returns: 합성 공개 요청 목록. Raises: 없음.
 * Side Effects: 메모리만 생성한다.
 */
function requestCenterFixture(requestId = '') {
  const organizations = [{ id: '7', name: '합성사업부', managers: [{ name: '담당자 A' }] }, { id: '8', name: '추가 대상 조직', managers: [{ name: '담당자 B' }] }];
  const requests = [{ id: '80', type: 'MONTHLY_ACTUAL', year: 2026, month: 10, title: '10월 실적 제출', status: 'OPEN', submittedCount: 1, targetCount: 1, dueAt: '2027-01-01T18:00:00+09:00' },
    { id: '79', type: 'MONTHLY_ACTUAL', year: 2026, month: 9, title: '9월 실적 제출', status: 'OPEN', submittedCount: 1, targetCount: 1 },
    { id: '70', type: 'ANNUAL_PLAN', year: 2026, month: null, title: '2026 계획', status: 'OPEN', submittedCount: 1, targetCount: 1 }];
  return { basis: pnlHomeFixture().basis, role: 'PLANNER', status: 'READY', requests, organizations,
    selected: requestId ? { request: requests.find(row => row.id === requestId), targets: [
      { organization: organizations[0], selected: true, displayStatus: 'SUBMITTED', latestSubmission: { id: '401', status: 'PENDING' } },
      { organization: organizations[1], selected: false, displayStatus: 'NOT_REQUESTED', latestSubmission: null }] } : null };
}

/**
 * 조직 선택 없이 관계도에서 제출 요청 목록을 연다.
 * Args: h(메모리 앱), overview(합성 API). Returns: Promise<void>. Raises: AssertionError 버튼 없음.
 * Side Effects: GET을 기록하고 실제 이벤트 핸들러를 실행한다.
 */
async function openRequestCenterFixture(h, overview = requestCenterFixture()) {
  preparePnlHome(h);
  h.reply('/api/workflow/requests?year=2026&masterId=35', overview);
  await clickPnlHome(h, 'data-pnl-relation', 'workflow');
}

/**
 * 요청 작성 필드에 실제 change/input 이벤트를 보낸다.
 * Args: h(앱), field(입력키), value(입력값). Returns: Promise<void>. Raises: AssertionError 필드 누락.
 * Side Effects: 선택·문구 초안만 바꾼다.
 */
async function editRequestField(h, field, value) {
  const node = h.document.querySelector(`[data-request-field="${field}"]`);
  assert.ok(node); node.value = value;
  h.document.emit(['type', 'month'].includes(field) ? 'change' : 'input', node); await nextTurn();
}

/**
 * 처음 열린 업무요청에서도 목록과 다음 행동이 있고 조회 외 전송이 없는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 동선 오류.
 * Side Effects: 메모리 이벤트·GET만.
 */
test('업무요청은 조직 미선택 상태에서도 월간·연간 요청과 작성 버튼을 표시한다', async function requestCenterEntry() {
  const h = harness(); await openRequestCenterFixture(h);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].method, 'GET');
  assert.ok(h.document.querySelector('[data-request-open="80"]'));
  assert.ok(h.document.querySelector('[data-request-open="70"]'));
  assert.equal(h.document.querySelector('[data-request-new]').disabled, false);
  assert.equal(h.document.querySelector('[data-workflow-organization]'), null);
  assert.equal(h.app.workflow.context, null);
});

/**
 * 과거 월 요청에서 조직을 열고 승인해도 손익 기준월로 명령이 바뀌지 않는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 범위 오류.
 * Side Effects: 합성 조회·미리보기만.
 */
test('9월 요청의 검토와 승인 미리보기는 10월 관제 기준과 requestId를 함께 유지한다', async function previousRequestReview() {
  const h = harness(); await openRequestCenterFixture(h);
  h.reply('/api/workflow/requests?year=2026&masterId=35&requestId=79', requestCenterFixture('79'));
  await clickPnlHome(h, 'data-request-open', '79');
  const { context, preview } = workflowFixture();
  context.requestId = '79'; context.period = '2026.09'; context.requestType = 'MONTHLY_ACTUAL';
  context.submissions[0].period = '2026.09'; context.submissions[0].allowedActions = ['APPROVE_SUBMISSION'];
  h.reply('/api/workflow/context?year=2026&masterId=35&organizationId=7&requestId=79', context);
  await clickPnlHome(h, 'data-request-review', '7');
  assert.match(h.document.getElementById('pnlWorkflowSlot').innerHTML, /요청 기간 2026년 9월/);
  await clickPnlHome(h, 'data-workflow-action', 'APPROVE_SUBMISSION');
  h.reply('/api/workflow/actions/preview', { ...preview, action: 'APPROVE_SUBMISSION', requestId: '79' });
  await h.app.previewWorkflow();
  assert.equal(h.calls.at(-1).body.requestId, '79');
  assert.equal(h.calls.at(-1).body.masterId, '35');
  assert.equal(h.calls.at(-1).body.submissionId, '401');
  assert.ok(h.calls.every(call => !call.path.endsWith('/execute')));
});

/**
 * 대상 추가의 입력·검토·명시적 최종 발송을 실제 버튼으로 연결한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 계약 오류.
 * Side Effects: 합성 발송 기록만. 외부 업무 변경 없음.
 */
test('요청 작성은 기선택 조직을 잠그고 추가 대상과 기한을 검토한 뒤 한 번 발송한다', async function requestTargetsPreviewExecute() {
  const h = harness(); await openRequestCenterFixture(h);
  h.reply('/api/workflow/requests?year=2026&masterId=35&requestId=80', requestCenterFixture('80'));
  await clickPnlHome(h, 'data-request-new', '');
  assert.equal(h.document.querySelector('[data-request-organization="7"]').disabled, true);
  const target = h.document.querySelector('[data-request-organization="8"]'); target.checked = true; h.document.emit('change', target);
  await editRequestField(h, 'dueDate', '2027-01-01'); await editRequestField(h, 'message', '확정 산식 기준으로 제출해 주세요.');
  const preview = { previewId: 'request-preview', status: 'PREPARED', operation: 'ADD_TARGETS', basis: pnlHomeFixture().basis,
    type: 'MONTHLY_ACTUAL', year: 2026, month: 10, requestId: '80', organizations: [requestCenterFixture().organizations[1]], dueAt: '2027-01-01T23:59:59+09:00', message: '확정 산식 기준으로 제출해 주세요.' };
  h.reply('/api/workflow/requests/preview', preview); await clickPnlHome(h, 'data-request-preview', '');
  assert.deepEqual(h.calls.at(-1).body.organizationIds, ['8']);
  assert.equal(h.calls.at(-1).body.dueAt, preview.dueAt);
  assert.ok(h.calls.every(call => !call.path.endsWith('/execute')));
  const waiting = deferred();
  h.reply('/api/workflow/requests/actions/request-preview/execute', waiting.promise);
  const execute = h.document.querySelector('[data-request-execute]');
  h.document.emit('click', execute); h.document.emit('click', execute); await nextTurn();
  assert.equal(h.document.getElementById('basisSelect').disabled, true);
  h.app.openPnlOverview(); assert.equal(h.app.workspace.homeRelation, 'workflow');
  waiting.resolve({ previewId: preview.previewId, requestId: '80', status: 'COMPLETED', message: '추가 조직에 요청했습니다.' }); await nextTurn();
  assert.equal(h.calls.filter(call => call.path.endsWith('/execute')).length, 1);
  assert.deepEqual(h.calls.at(-1).body, { confirm: true });
  assert.equal(h.app.requestCenter.result.status, 'COMPLETED');
  assert.equal(h.document.getElementById('basisSelect').disabled, false);
  assert.ok(h.document.querySelector('[data-request-open="80"]'));
});

/**
 * 발송 결과가 유실되면 같은 요청을 다시 보내지 않고 상태 조회만 허용한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 재발송 오류.
 * Side Effects: 합성 실행 오류·GET만.
 */
test('새 제출 요청 응답 유실은 UNKNOWN을 유지하고 자동 재발송하지 않는다', async function requestUnknownOutcome() {
  const h = harness(); await openRequestCenterFixture(h);
  const preview = { previewId: 'lost-request', status: 'PREPARED', operation: 'CREATE_REQUEST', basis: pnlHomeFixture().basis,
    type: 'MONTHLY_ACTUAL', year: 2026, month: 11, organizations: requestCenterFixture().organizations, dueAt: '2027-01-01T23:59:59+09:00' };
  h.app.requestCenter.preview = preview; h.app.renderDashboard(true);
  h.reply('/api/workflow/requests/actions/lost-request/execute', new Error('응답 유실'));
  h.reply('/api/workflow/requests/actions/lost-request', { ...preview, status: 'UNKNOWN' });
  await clickPnlHome(h, 'data-request-execute', 'lost-request');
  assert.equal(h.app.requestCenter.result.status, 'UNKNOWN');
  assert.equal(h.document.querySelector('[data-request-execute]'), null);
  assert.ok(h.document.querySelector('[data-request-check="lost-request"]'));
  await h.app.executeRequest();
  assert.equal(h.calls.filter(call => call.path.endsWith('/execute')).length, 1);
});

/**
 * 대기 중 목록의 늦은 응답이 메인 복귀 후 이전 업무를 복원하지 않는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError stale 응답 오류.
 * Side Effects: 메모리 지연 응답만.
 */
test('요청 목록 조회 중 메인으로 돌아오면 늦은 목록과 초안은 폐기한다', async function lateRequestCenterResponse() {
  const h = harness(), waiting = deferred(); preparePnlHome(h);
  h.reply('/api/workflow/requests?year=2026&masterId=35', waiting.promise);
  await clickPnlHome(h, 'data-pnl-relation', 'workflow');
  h.app.openPnlOverview(); waiting.resolve(requestCenterFixture()); await nextTurn();
  assert.equal(h.app.requestCenter.overview, null); assert.equal(h.app.requestCenter.draft, null);
  assert.equal(h.app.workspace.homeExpanded, false);
});

/**
 * 과거 확정본에 없는 실제 요청 대상도 조직 선택기로 검토할 수 있는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 대상 연결 오류.
 * Side Effects: 합성 GET과 선택 상태만.
 */
test('요청 조직 선택기는 확정본 외 신규 대상을 열고 요청 밖 조직은 표시하지 않는다', async function requestOrganizationSelector() {
  const h = harness(); await openRequestCenterFixture(h);
  const overview = requestCenterFixture('80'); overview.selected.targets[1].selected = true;
  overview.selected.targets[1].latestSubmission = { id: '402', status: 'PENDING' };
  h.reply('/api/workflow/requests?year=2026&masterId=35&requestId=80', overview);
  await clickPnlHome(h, 'data-request-open', '80');
  const { context } = workflowFixture(); context.requestId = '80';
  h.reply('/api/workflow/context?year=2026&masterId=35&organizationId=7&requestId=80', context);
  await clickPnlHome(h, 'data-request-review', '7');
  const selector = h.document.querySelector('[data-workflow-organization]');
  const options = h.document.elements.filter(node => node.tagName === 'OPTION' && node.parent === selector).map(node => node.value);
  assert.ok(options.includes('8')); assert.ok(!options.includes('12'));
  const nextContext = structuredClone(context); nextContext.organization = overview.organizations[1]; nextContext.submissions[0].id = '402';
  h.reply('/api/workflow/context?year=2026&masterId=35&organizationId=8&requestId=80', nextContext);
  selector.value = '8'; h.document.emit('change', selector); await nextTurn();
  assert.equal(h.app.workflow.context.organization.id, '8');
  assert.equal(h.app.workspace.homeOrganizationId, '8');
});

/**
 * 이미 선택한 제출본/작업을 재클릭해도 입력 중인 사유와 기한이 지워지지 않는지 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 입력 유실.
 * Side Effects: 합성 UI 이벤트만.
 */
test('같은 제출본과 같은 작업을 다시 선택하면 작성 중 입력을 보존한다', async function preserveWorkflowDraftReselection() {
  const h = harness(); await openWorkflowFixture(h); fillWorkflowFixture(h);
  const before = JSON.stringify(h.app.workflow.draft);
  await clickPnlHome(h, 'data-workflow-select-submission', '401');
  await clickPnlHome(h, 'data-workflow-action', 'REQUEST_EXPLANATION');
  assert.equal(JSON.stringify(h.app.workflow.draft), before);
  assert.ok(h.calls.every(call => call.method === 'GET'));
});

test('관계도로 복귀하면 차트와 상세를 접고 직접 쓴 대화는 보존한다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'company');
  h.document.getElementById('intentInput').value = '직접 작성한 질문';
  await clickPnlHome(h, 'data-pnl-overview', '');
  assert.equal(h.app.workspace.homeExpanded, false);
  assert.equal(h.document.body.classList.contains('pnl-graph-overview'), true);
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /data-pnl-detail|data-timeline-mode/);
  assert.equal(h.document.getElementById('intentInput').value, '직접 작성한 질문');
  await clickPnlHome(h, 'data-pnl-relation', 'company');
  await clickPnlHome(h, 'data-workspace-surface', 'chat');
  assert.equal(h.app.workspace.surface, 'chat'); assert.equal(h.app.workspace.homeExpanded, true);
  await clickPnlHome(h, 'data-workspace-surface', 'dashboard');
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.equal(h.calls.length, 0);
});

test('조직 노드에서 소명 요청은 미리보기 뒤 최종 전송으로만 실행한다', async () => {
  const h = harness(), { preview } = workflowFixture(); await openWorkflowFixture(h);
  assert.equal(h.app.workflow.context.organization.id, '7');
  assert.equal(h.calls.length, 2); assert.ok(h.calls.every(call => call.method === 'GET'));
  fillWorkflowFixture(h);
  h.reply('/api/workflow/actions/preview', preview);
  h.document.emit('submit', h.document.getElementById('workflowForm')); await nextTurn();
  assert.equal(h.calls.length, 3); assert.ok(h.calls.every(call => !call.path.endsWith('/execute')));
  assert.equal(h.calls.at(-1).body.dueAt, '2027-01-01T23:59:59+09:00');
  assert.deepEqual(h.calls.at(-1).body.reviewItemIds, ['501']);
  assert.match(h.document.getElementById('pnlWorkflowSlot').innerHTML, /새 합성 제출본/);
  h.reply('/api/workflow/actions/preview-memory/execute', { previewId: preview.previewId, status: 'COMPLETED', action: preview.action, message: '소명 요청 완료' });
  const button = h.document.querySelector('[data-workflow-execute]');
  h.document.emit('click', button); h.document.emit('click', button); await nextTurn();
  assert.equal(h.calls.filter(call => call.path.endsWith('/execute')).length, 1);
  assert.deepEqual(h.calls.at(-1).body, { confirm: true });
  assert.equal(h.app.workflow.result.status, 'COMPLETED');
  assert.match(h.document.getElementById('pnlWorkflowSlot').innerHTML, /소명 요청 완료/);
});

test('재제출 요청은 같은 제출본과 사유를 미리보기로 전달한다', async () => {
  const h = harness(), { preview } = workflowFixture(); await openWorkflowFixture(h);
  await clickPnlHome(h, 'data-workflow-action', 'REQUEST_RESUBMISSION');
  const input = h.document.querySelector('[data-workflow-field="comment"]'); input.value = '인식 월 확인 후 재제출'; h.document.emit('input', input);
  h.reply('/api/workflow/actions/preview', { ...preview, action: 'REQUEST_RESUBMISSION', items: [], comment: input.value });
  h.document.emit('submit', h.document.getElementById('workflowForm')); await nextTurn();
  assert.equal(h.calls.at(-1).body.submissionId, '401');
  assert.equal(h.calls.at(-1).body.comment, '인식 월 확인 후 재제출');
  assert.equal(h.calls.at(-1).body.action, 'REQUEST_RESUBMISSION');
  assert.equal(h.calls.at(-1).body.message, undefined);
  assert.ok(h.calls.every(call => !call.path.endsWith('/execute')));
});

test('요청 조회 중 기준을 바꾸면 늦은 업무 응답과 미리보기를 폐기한다', async () => {
  const h = harness(); preparePnlHome(h); const { context } = workflowFixture();
  await clickPnlHome(h, 'data-pnl-organization', '7');
  let resolve;
  h.reply('/api/workflow/context?year=2026&masterId=35&organizationId=7', new Promise(done => { resolve = done; }));
  await clickPnlHome(h, 'data-pnl-relation', 'workflow');
  h.app.openPnlOverview(); h.document.getElementById('basisSelect').value = '34';
  resolve(context); await nextTurn();
  assert.equal(h.app.workflow.context, null); assert.equal(h.app.workflow.preview, null);
  assert.equal(h.app.workspace.homeExpanded, false);
  assert.equal(h.calls.length, 2); assert.ok(h.calls.every(call => call.method === 'GET'));
});

test('전송 결과 불명은 상태 조회만 하고 자동으로 재전송하지 않는다', async () => {
  const h = harness(), { preview } = workflowFixture(); await openWorkflowFixture(h); fillWorkflowFixture(h);
  h.reply('/api/workflow/actions/preview', preview); await h.app.previewWorkflow();
  h.reply('/api/workflow/actions/preview-memory/execute', new Error('연결 종료'));
  h.reply('/api/workflow/actions/preview-memory', { ...preview, status: 'UNKNOWN' });
  await clickPnlHome(h, 'data-workflow-execute', preview.previewId);
  assert.equal(h.app.workflow.result.status, 'UNKNOWN');
  assert.equal(h.calls.filter(call => call.path.endsWith('/execute')).length, 1);
  assert.equal(h.document.querySelector('[data-workflow-execute]'), null);
  h.reply('/api/workflow/actions/preview-memory', { ...preview, status: 'COMPLETED', result: { previewId: preview.previewId, status: 'COMPLETED', message: '확인 완료' } });
  await clickPnlHome(h, 'data-workflow-check', preview.previewId);
  assert.equal(h.app.workflow.result.status, 'COMPLETED');
  assert.equal(h.calls.filter(call => call.path.endsWith('/execute')).length, 1);
});

test('수락 완료 제출본과 경영진 계정에는 요청 전송 폼을 표시하지 않는다', async () => {
  for (const mode of ['NO_PENDING', 'READ_ONLY']) {
    const h = harness(), { context } = workflowFixture(); context.status = mode;
    context.role = mode === 'READ_ONLY' ? 'EXECUTIVE' : 'PLANNER'; context.submissions[0].status = 'APPROVED';
    await openWorkflowFixture(h, context);
    assert.equal(h.document.getElementById('workflowForm'), null);
    assert.equal(h.document.querySelector('[data-workflow-execute]'), null);
    assert.equal(h.calls.length, 2); assert.ok(h.calls.every(call => call.method === 'GET'));
  }
});

test('대화의 업무 요청 화면 선택은 전체 제출 요청 목록을 열며 전송하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  h.reply('/api/workflow/requests?year=2026&masterId=35', requestCenterFixture());
  await h.app.applyWorkspaceSelection({ view: 'workflow', scenarios: [], selectedRunId: 'run-workflow' }, 'run-workflow');
  await nextTurn();
  assert.equal(h.app.workspace.homeRelation, 'workflow'); assert.equal(h.app.workspace.homeExpanded, true);
  assert.match(h.document.getElementById('pnlWorkflowSlot').innerHTML, /제출 요청/);
  assert.ok(h.document.querySelector('[data-request-open="80"]'));
  assert.ok(h.calls.every(call => call.method === 'GET'));
});

test('홈은 관계도만 열고 전사 선택 뒤 월별 차트를 펼친다', async () => {
  const h = harness(); preparePnlHome(h);
  const first = h.document.getElementById('dashboardView').innerHTML;
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.workspace.homeRelation, 'company');
  assert.doesNotMatch(first, /data-timeline-mode="company"/);
  assert.equal(h.document.getElementById('pnlLandingTitle'), null);
  assert.equal(h.app.workspace.homeExpanded, false);
  assert.equal(h.document.body.classList.contains('pnl-graph-overview'), true);
  await clickPnlHome(h, 'data-pnl-relation', 'company');
  assert.equal(h.app.workspace.homeExpanded, true);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-timeline-mode="company"/);
  assert.doesNotMatch(first, /같은 월의 합성 수락 사유/);
  for (const relation of ['company', 'organizations', 'gap', 'explanations', 'workforce']) {
    assert.ok(h.document.querySelectorAll('[data-pnl-relation]').some(node => node.dataset.pnlRelation === relation));
  }
  await clickPnlHome(h, 'data-pnl-relation', 'organizations');
  assert.equal(h.app.workspace.view, 'company');
  assert.equal(h.app.workspace.homeRelation, 'organizations');
  assert.equal(h.app.dashboard.context.home, true);
  assert.equal(h.app.dashboard.context.relation, 'organizations');
  assert.equal(h.document.activeElement?.id, 'pnlRelationDetail');
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.equal(h.calls.length, 0);
});

test('관계에서 고른 조직은 차이·소명·질문 문맥에 이어지고 직접 쓴 질문을 보존한다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations');
  await clickPnlHome(h, 'data-pnl-organization', '7');
  assert.equal(h.app.workspace.homeOrganizationId, '7');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(h.document.activeElement?.id, 'pnlRelationDetail');
  const selectedRow = h.document.querySelectorAll('[data-pnl-organization="7"]').find(node => node.closest('.pnl-home-table'));
  assert.ok(selectedRow);
  h.document.emit('click', selectedRow); await nextTurn();
  assert.equal(h.document.activeElement?.dataset.pnlOrganization, '7');
  assert.equal(h.document.activeElement?.closest('.pnl-relation-detail')?.id, 'pnlRelationDetail');
  assert.equal(h.document.getElementById('intentInput').value, '');
  await clickPnlHome(h, 'data-pnl-relation', 'gap');
  assert.equal(h.app.workspace.homeOrganizationId, '7');
  assert.equal(h.app.dashboard.context.relation, 'gap');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /-200,000,000/);
  const input = h.document.getElementById('intentInput'); input.value = '내가 작성 중인 구체적인 확인 질문';
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(input.value, '내가 작성 중인 구체적인 확인 질문');
  prepareContextAnswer(h, 'run-context-explanations');
  await clickPnlHome(h, 'data-pnl-ask', 'explanations');
  assert.equal(input.value, '내가 작성 중인 구체적인 확인 질문');
  const request = h.calls.find(call => call.path.endsWith('/chat'));
  assert.ok(request); assert.match(request.body.message, /합성사업부/);
  assert.match(request.body.message, /수락 소명/);
  assert.doesNotMatch(request.body.message, /내가 작성 중인 구체적인 확인 질문/);
  h.document.emit('click', h.document.getElementById('closeDashboardChat')); await nextTurn();
  assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.app.workspace.homeOrganizationId, '');
  assert.equal(h.app.dashboard.context, null); assert.equal(input.value, '내가 작성 중인 구체적인 확인 질문');
  assert.equal(h.calls.length, 2);
});

/**
 * 기준본을 고르기 전에는 사업 숫자를 불러오지 않고 선택 안내를 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 안내·조회 경계 위반.
 * Side Effects: 메모리 화면에서만 질문을 제출한다.
 */
test('확정본 미선택 질문은 선택 안내를 표시하고 조회하지 않는다', async function chooseFinancialBasisBeforeChat() {
  const h = harness();
  h.app.state.actor = { id: '1', role: 'PLANNER' };
  const input = h.document.getElementById('intentInput');
  input.value = '이번 달 영업이익 보여줘';
  h.document.emit('submit', h.document.getElementById('intentForm'));
  await nextTurn();
  assert.match(h.document.getElementById('connectionMessage').textContent, /확정 기준본을 선택/);
  assert.equal(input.value, '이번 달 영업이익 보여줘');
  assert.equal(h.app.state.run, null);
  assert.deepEqual(h.calls, []);
});

test('오른쪽 채팅 제출은 홈에서 선택한 조직을 보내고 선택 상세를 유지한다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'gap');
  const response = completedRun('run-home-question'); response.analysis.workspaceSelection = undefined;
  response.answer = '선택 조직의 계획과 실적을 확인했습니다.';
  h.reply('/api/analyses/analysis-query/chat', { id: response.id, status: 'QUEUED' });
  h.reply(`/api/runs/${response.id}`, response);
  h.document.getElementById('intentInput').value = '이 조직의 계획 차이를 설명해줘';
  h.document.emit('submit', h.document.getElementById('intentForm')); await nextTurn();
  assert.equal(h.app.workspace.view, 'company'); assert.equal(h.app.workspace.homeRelation, 'gap');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-pnl-detail="gap"/);
  const chat = h.calls.find(call => call.path.endsWith('/chat'));
  assert.equal(chat.method, 'POST');
  assert.equal(Object.hasOwn(chat.body, 'preserveWorkspace'), false);
  assert.match(chat.body.message, /^이 조직의 계획 차이를 설명해줘/);
  assert.match(chat.body.message, /"organizationId":"7"/);
  assert.equal(h.calls.length, 2); assert.equal(h.app.state.run, null);
});

test('분석 버튼 연속 클릭은 입력을 채우지 않고 같은 월·조직 조회 한 건만 시작한다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'gap');
  let resolve;
  const response = completedRun('run-one-button'); response.analysis.workspaceSelection = undefined;
  h.reply('/api/analyses/analysis-query/chat', new Promise(done => { resolve = done; }));
  h.reply(`/api/runs/${response.id}`, response);
  const button = h.document.querySelector('[data-context-action="analyze"]');
  assert.ok(button);
  h.document.emit('click', button); h.document.emit('click', button); await nextTurn();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].body.expectedRevision, 2);
  assert.match(h.calls[0].body.message, /2026년 10월/);
  assert.match(h.calls[0].body.message, /합성사업부/);
  assert.equal(h.document.getElementById('intentInput').value, '');
  resolve({ id: response.id, status: 'QUEUED' }); await nextTurn();
  assert.equal(h.calls.filter(call => call.path.endsWith('/chat')).length, 1);
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.equal(h.app.state.run, null);
});

test('조직 노드 선택 후 대화의 분석·관련 소명 칩은 빈 입력으로 같은 패널의 조회를 이어간다', async () => {
  const h = harness(); preparePnlHome(h);
  assert.equal(h.document.getElementById('contextActions').hidden, true);
  await clickPnlHome(h, 'data-pnl-organization', '7');
  assert.equal(h.document.getElementById('contextActions').hidden, false);
  assert.ok(h.document.querySelector('[data-context-action="analyze"]'));
  assert.ok(h.document.querySelector('[data-context-action="explanations"]'));
  assert.equal(h.document.getElementById('intentInput').value, '');
  for (const action of ['analyze', 'explanations']) {
    prepareContextAnswer(h, `run-context-chip-${action}`);
    await clickPnlHome(h, 'data-context-action', action);
    const request = h.calls.filter(call => call.path.endsWith('/chat')).at(-1);
    assert.match(request.body.message, /2026년 10월/);
    assert.match(request.body.message, /합성사업부/);
    assert.match(request.body.message, /"organizationId":"7"/);
    if (action === 'explanations') assert.match(request.body.message, /수락 소명/);
    assert.equal(request.body.preserveWorkspace, true);
    assert.equal(h.document.getElementById('intentInput').value, '');
    assert.equal(h.app.workspace.view, 'company'); assert.equal(h.app.workspace.homeRelation, 'organizations');
    assert.equal(h.app.workspace.homeOrganizationId, '7'); assert.equal(h.app.workspace.surface, 'chat');
    assert.equal(h.app.state.run, null);
  }
  assert.equal(h.calls.length, 4);
  assert.ok(h.calls.every(call => /^\/api\/(?:analyses\/[^/]+\/chat|runs\/[^/]+)$/.test(call.path)));
});

test('홈에서 보고서를 연 다음 질문과 업무 예시를 이용할 수 있다', async () => {
  const h = harness({ design: 'new' }), { basis } = preparePnlHome(h);
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.match(initialHtml, /<body\b[^>]*data-workspace-surface="dashboard"/);
  assert.doesNotMatch(initialHtml, /data-pnl-chat-toggle|workspaceDesignToggle/);
  assert.match(h.document.getElementById('workspaceAtmosphere').innerHTML, /class="pnl-ontology-field"/);
  const introduction = h.document.getElementById('pnlLandingTitle')?.closest('section');
  const reportEntry = h.document.querySelectorAll('[data-pnl-relation="company"]')
    .find(node => introduction && node.closest('section') === introduction);
  assert.ok(reportEntry);
  assert.ok(h.document.querySelector('[href="#pnlOntology"]'));
  assert.ok(h.document.getElementById('pnlOntology'));
  h.document.emit('click', reportEntry); await nextTurn();
  assert.equal(h.document.activeElement?.id, 'pnlRelationDetail');
  assert.equal(h.document.getElementById('pnlLandingTitle'), null);
  assert.equal(h.document.getElementById('basisSelect').value, basis.id);
  const toggle = await clickPnlHome(h, 'data-workspace-surface', 'chat');
  assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(toggle.attributes['aria-pressed'], 'true');
  assert.equal(h.document.getElementById('chatExamples').hidden, true);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'false');
  assert.equal(h.document.getElementById('chatLog').attributes['aria-live'], 'polite');
  assert.equal(h.document.getElementById('chatEmpty').hidden, false);
  assert.equal(h.document.getElementById('intentInput').disabled, false);
  const quick = h.document.querySelectorAll('[data-chat-quick]');
  assert.equal(quick.length, 3);
  assert.ok(quick.every(button => !button.disabled));
  assert.deepEqual(quick.map(button => button.dataset.chatExample), ['checkup', 'gap', 'trend']);
  h.document.emit('click', h.document.getElementById('chatExamplesToggle')); await nextTurn();
  assert.equal(h.document.getElementById('chatExamples').hidden, false);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'true');
  h.app.restoreConversation(null); h.app.setBusy(false);
  assert.equal(h.document.getElementById('chatExamples').hidden, true);
  assert.equal(h.document.getElementById('chatEmpty').hidden, false);
  await clickPnlHome(h, 'data-pnl-overview', '');
  assert.equal(h.document.activeElement?.id, 'pnlLandingTitle');
  assert.equal(h.calls.length, 0);
});

/** 목적: 관계도 기본값과 선택 가능한 랜딩 시안을 검증한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 문서 속성만 바꾼다. */
test('손익 관계도를 기본으로 열고 주소에 new를 지정하면 랜딩 시안을 표시한다', function workspaceDesignByAddress() {
  assert.match(initialHtml, /<body\b[^>]*data-workspace-design="classic"/);
  for (const [search, expected] of [['', 'classic'], ['?design=classic', 'classic'], ['?design=unknown', 'classic'], ['?design=new', 'new']]) {
    const document = new MemoryDocument(initialHtml);
    vm.runInNewContext(designSource, { document, window: { location: { search } }, URLSearchParams });
    assert.equal(document.body.dataset.workspaceDesign, expected);
  }
});

/** 목적: 기본 관계도에서 같은 폼으로 바로 질문하고 대화 기록을 유지하는지 검증한다. Args: 없음. Returns: Promise<void>. Raises: AssertionError. Side Effects: 메모리 DOM과 응답 큐만 갱신한다. */
test('기본 관계도에서 보고서를 펼치기 전에 전사 손익을 질문할 수 있다', async function submitQuestionFromPnlOverview() {
  const h = harness(), { basis } = preparePnlHome(h);
  const form = h.document.getElementById('intentForm'), input = h.document.getElementById('intentInput');
  assert.equal(h.document.querySelectorAll('#intentInput').length, 1);
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.equal(h.app.workspace.homeExpanded, false);
  assert.equal(input.disabled, false);
  prepareContextAnswer(h, 'run-overview-question');
  input.value = '이번 기준월 전사 영업이익 알려줘';
  h.document.emit('submit', form); await nextTurn();
  assert.equal(h.calls.find(call => call.path.endsWith('/chat')).body.message, '이번 기준월 전사 영업이익 알려줘');
  assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(h.app.workspace.homeExpanded, false);
  await clickPnlHome(h, 'data-workspace-surface', 'dashboard');
  assert.equal(h.document.getElementById('intentForm'), form);
  assert.equal(h.document.getElementById('basisSelect').value, basis.id);
  assert.equal(h.document.getElementById('extraMessages').childElementCount, 2);
});

/** 목적: 첫 클릭이 같은 월·조직의 인력 시뮬레이터를 여는지 검증한다. Args: 없음. Returns: Promise<void>. Raises: AssertionError. Side Effects: 메모리 UI와 합성 읽기 요청을 갱신한다. */
test('인력 노드의 첫 클릭이 선택 조직의 인력 시뮬레이터를 열고 계산은 실행하지 않는다', async function openWorkforceReportFromOverview() {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7');
  h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await clickPnlHome(h, 'data-pnl-relation', 'workforce');
  assert.equal(h.app.workspace.view, 'workforce');
  assert.equal(h.app.workspace.draft.profitTarget, '7');
  assert.equal(h.app.workspace.draft.year, 2026);
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /class="workforce-workspace"/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].method, 'GET');
});

/**
 * 화면 지오메트리를 건드리지 않고 클릭 효과의 대상과 프레임을 기록한다.
 * Args: 없음. Returns: 클릭·모션·프레임을 기록하는 메모리 대역.
 * Raises: 없음. Side Effects: 테스트 소유 메모리의 배열과 맵만 갱신한다.
 */
function workspaceMotionFixture() {
  const calls = [], frames = new Map(), handlers = new Map(), dialogs = [];
  let frameId = 0;
  const bounds = { left: 12, right: 308, top: 90, bottom: 290, width: 296, height: 200 };
  /** 목적: 실제 효과를 받는 가상 노드를 만든다. Args: name. Returns: 노드. Raises: 없음. Side Effects: 재생 요청을 기록한다. */
  function node(name) {
    return {
      isConnected: true,
      /** 목적: 표시 영역을 반환한다. Args: 없음. Returns: 영역 목록. Raises: 없음. Side Effects: 없음. */
      getClientRects() { return [bounds]; },
      /** 목적: 배치 위치를 반환한다. Args: 없음. Returns: 위치. Raises: 없음. Side Effects: 없음. */
      getBoundingClientRect() { return bounds; },
      /** 목적: 재생한 효과를 기록한다. Args: keyframes, options. Returns: 취소 함수. Raises: 없음. Side Effects: 재생과 취소를 기록한다. */
      animate(keyframes, options) {
        calls.push({ name, keyframes, options });
        return { cancel: () => calls.push({ cancelled: name }) };
      }
    };
  }
  const control = { ...node('control'), matches: () => false, closest: () => ({}) };
  const dashboard = { firstElementChild: node('first'), querySelector: () => null };
  const chat = node('chat'), media = { matches: false };
  const root = {
    body: { dataset: { workspaceDesign: 'new', workspaceSurface: 'dashboard' } },
    getElementById: id => id === 'dashboardView' ? dashboard : chat,
    querySelectorAll: () => dialogs,
    addEventListener: (type, handler) => handlers.set(type, handler),
    removeEventListener: type => handlers.delete(type)
  };
  const window = {
    innerWidth: 320, matchMedia: () => media,
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => frames.delete(id)
  };
  return { calls, root, window, media, node, dialogs, control, dashboard,
    emit: () => handlers.get('click')?.({ target: { closest: () => control } }),
    flush: () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(run => run()); }
  };
}

/** 목적: 기존 버튼과 새 상세에 올바른 효과가 적용되는지 확인한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 효과만 기록한다. */
test('클릭한 버튼은 커졌다가 제자리로 돌아오고 교체된 상세는 선택 위치에서 들어온다', function workspaceMotionTargets() {
  const h = workspaceMotionFixture();
  const dispose = installWorkspaceMotion(h);
  h.emit();
  assert.equal(h.calls.length, 0);
  h.flush();
  assert.equal(h.calls[0].name, 'control');
  assert.ok(Number(h.calls[0].keyframes[1].scale) > 1);
  assert.equal(h.calls[0].keyframes.at(-1).scale, '1');
  h.emit();
  h.control.isConnected = false;
  h.dashboard.firstElementChild = h.node('detail');
  h.flush();
  assert.equal(h.calls.at(-1).name, 'detail');
  assert.ok(Number(h.calls.at(-1).keyframes[0].scale) < 1);
  assert.equal(h.calls.at(-1).keyframes.at(-1).translate, '0 0');
  h.emit();
  h.dialogs.push(h.node('report'));
  h.flush();
  assert.equal(h.calls.at(-1).name, 'report');
  dispose();
  assert.deepEqual(h.calls.at(-1), { cancelled: 'report' });
});

/** 목적: 주요 보고서 내용이 겹치지 않게 짧은 시차로 나오는지 확인한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 효과만 기록한다. */
test('보고서가 열릴 때 최대 세 개의 독립 섹션을 차례로 표시한다', function workspaceReportLayers() {
  const h = workspaceMotionFixture();
  installWorkspaceMotion(h);
  h.emit();
  const sections = ['summary', 'chart', 'notes', 'table'].map(name => ({ ...h.node(name), contains: () => false }));
  h.dialogs.push({ ...h.node('report'), querySelectorAll: () => sections });
  h.flush();
  assert.deepEqual(h.calls.map(call => [call.name, call.options.delay ?? 0]), [
    ['report', 0], ['summary', 25], ['chart', 59], ['notes', 93]
  ]);
});

/** 목적: 현재 디자인과 모션 감소 설정을 존중하는지 확인한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 효과만 기록한다. */
test('기존 디자인과 모션 감소에서는 클릭 확대를 실행하지 않는다', function workspaceMotionPreferences() {
  const h = workspaceMotionFixture();
  installWorkspaceMotion(h);
  h.root.body.dataset.workspaceDesign = 'classic';
  h.emit();
  h.flush();
  h.root.body.dataset.workspaceDesign = 'new';
  h.emit();
  h.media.matches = true;
  h.flush();
  assert.equal(h.calls.length, 0);
});

/** 목적: 가려진 기준월을 가로 영역 안에서만 밝히는지 확인한다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 가로 위치만 갱신한다. */
test('좁은 월별 영역은 세로 위치를 유지하며 선택월을 가로로 보여준다', function workspaceMonthReveal() {
  const current = { getBoundingClientRect: () => ({ left: 710, right: 790 }) };
  const panel = {
    clientWidth: 300, scrollWidth: 1120, scrollLeft: 0, scrollTop: 42,
    getBoundingClientRect: () => ({ left: 10, right: 310 }),
    querySelector: () => current
  };
  revealCurrentWorkspaceMonth({ querySelectorAll: () => [panel] });
  assert.equal(panel.scrollLeft, 590);
  assert.equal(panel.scrollTop, 42);
});

test('바로 질문 버튼은 예시 목록 없이 실행하고 완료 답변을 대화에 유지한다', async () => {
  const h = harness(); preparePnlHome(h);
  const quick = h.document.querySelectorAll('[data-chat-quick]').find(button => button.dataset.chatExample === 'checkup');
  const input = h.document.getElementById('intentInput'); input.value = '아직 작성 중인 질문';
  prepareContextAnswer(h, 'run-quick-checkup');
  h.document.emit('click', quick); await nextTurn();
  assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(h.document.body.dataset.workspaceSurface, 'chat');
  assert.equal(h.document.getElementById('chatExamples').hidden, true);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'false');
  assert.equal(h.document.getElementById('chatEmpty').hidden, true);
  assert.equal(h.document.getElementById('extraMessages').childElementCount, 2);
  assert.equal(input.value, '아직 작성 중인 질문');
  assert.equal(h.calls.filter(call => call.path.endsWith('/chat')).length, 1);
});

test('업무 예시는 기존 대화를 가리고 닫으면 같은 대화와 입력 초안을 보존한다', async () => {
  const h = harness(); preparePnlHome(h);
  const input = h.document.getElementById('intentInput'); input.value = '이어서 작성 중인 질문';
  const history = h.document.getElementById('extraMessages');
  const prior = h.document.createElement('div'); prior.textContent = '이미 확인한 손익 답변'; history.append(prior);
  h.app.setBusy(false);
  const panel = h.document.getElementById('chatExamples');
  const toggle = h.document.getElementById('chatExamplesToggle');
  assert.equal(panel.hidden, true);
  h.document.emit('click', toggle); await nextTurn();
  assert.equal(panel.hidden, false);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'true');
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  assert.equal(history.children[0], prior);
  assert.equal(input.value, '이어서 작성 중인 질문');
  h.document.emit('click', toggle); await nextTurn();
  assert.equal(panel.hidden, true);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'false');
  assert.equal(toggle.attributes['aria-expanded'], 'false');
  assert.equal(history.children[0], prior);
  assert.equal(input.value, '이어서 작성 중인 질문');
  assert.equal(h.calls.length, 0);
});

test('월별 업무 예시는 입력을 보존하고 선택 조직을 관제 화면과 다음 예시로 이어간다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations');
  await clickPnlHome(h, 'data-pnl-organization', '7');
  const input = h.document.getElementById('intentInput'); input.value = '내가 작성하던 후속 질문';
  const example = h.document.querySelector('[data-chat-example="trend"]'); assert.ok(example);
  const response = prepareContextAnswer(h, 'run-chat-example');
  response.analysis.workspaceSelection = { view: 'control', selectedRunId: response.id, scenarios: [] };
  await clickPnlHome(h, 'data-chat-example', example.dataset.chatExample);
  const chat = h.calls.find(call => call.path.endsWith('/chat'));
  assert.ok(chat); assert.match(chat.body.message, /합성사업부.*월별 계획/);
  assert.notEqual(chat.body.preserveWorkspace, true);
  assert.equal(chat.body.expectedRevision, 2);
  assert.equal(input.value, '내가 작성하던 후속 질문');
  assert.equal(h.document.getElementById('chatExamples').hidden, true);
  assert.equal(h.app.state.run, null);
  assert.equal(h.app.workspace.view, 'control');
  assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(h.document.body.dataset.workspaceSurface, 'chat');
  assert.equal(h.document.getElementById('chatEmpty').hidden, true);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'false');
  assert.equal(h.app.dashboard.context, null);
  assert.equal(h.app.timeline.organizationId, '7');
  h.document.emit('click', h.document.getElementById('chatExamplesToggle')); await nextTurn();
  assert.match(h.document.getElementById('chatExamples').innerHTML, /합성사업부.*월별 계획/);
  const organization = h.document.getElementById('timelineOrganization'); assert.ok(organization);
  organization.value = '8'; h.document.emit('change', organization); await nextTurn();
  assert.equal(h.app.timeline.organizationId, '8');
  assert.match(h.document.getElementById('chatExamples').innerHTML, /합성지원부.*월별 계획/);
  assert.doesNotMatch(h.document.getElementById('chatExamples').innerHTML, /합성사업부/);
  assert.ok(h.calls.every(call => /^\/api\/(?:analyses\/[^/]+\/chat|runs\/[^/]+)$/.test(call.path)));
});

test('업무 예시는 선택 조직과 확정본에 맞춰 갱신되고 요청도 같은 조직을 따른다', async () => {
  const h = harness(); const data = preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations');
  await clickPnlHome(h, 'data-pnl-organization', '7');
  h.document.emit('click', h.document.getElementById('chatExamplesToggle')); await nextTurn();
  if (h.document.getElementById('chatExamples').hidden) {
    h.document.emit('click', h.document.getElementById('chatExamplesToggle')); await nextTurn();
  }
  assert.match(h.document.getElementById('chatExamples').innerHTML, /합성사업부/);
  assert.match(h.document.getElementById('chatExamples').innerHTML, /합성 10월 확정본/);
  const example = h.document.querySelector('[data-chat-example]'); assert.ok(example);
  prepareContextAnswer(h, 'run-chat-example-organization');
  await clickPnlHome(h, 'data-chat-example', example.dataset.chatExample);
  const chat = h.calls.find(call => call.path.endsWith('/chat'));
  assert.match(chat.body.message, /합성사업부/);
  assert.match(chat.body.message, /"organizationId":"7"/);
  h.document.getElementById('basisSelect').value = data.previousBasis.id;
  h.app.dashboard.snapshot = data.previousSnapshot;
  h.document.emit('click', h.document.getElementById('chatExamplesToggle')); await nextTurn();
  assert.match(h.document.getElementById('chatExamples').innerHTML, /합성 9월 확정본/);
  assert.doesNotMatch(h.document.getElementById('chatExamples').innerHTML, /합성 10월 확정본/);
});

test('모델 연결이 없거나 조회 중이면 업무 예시를 실행하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  h.app.state.config.modelConfigured = false; h.app.setBusy(false);
  const noModel = h.document.querySelector('[data-chat-example]'); assert.ok(noModel);
  assert.equal(noModel.disabled, true);
  h.document.emit('click', noModel); await nextTurn();
  assert.equal(h.calls.length, 0);
  h.app.state.config.modelConfigured = true; h.app.setBusy(true);
  const busy = h.document.querySelector('[data-chat-example]'); assert.ok(busy);
  assert.equal(busy.disabled, true);
  h.document.emit('click', busy); await nextTurn();
  assert.equal(h.calls.length, 0);
});

test('업무 예시 실행 중 계정이 해제되면 늦은 응답을 대화로 복원하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  let resolve;
  h.reply('/api/analyses/analysis-query/chat', new Promise(done => { resolve = done; }));
  const example = h.document.querySelector('[data-chat-example]'); assert.ok(example);
  await clickPnlHome(h, 'data-chat-example', example.dataset.chatExample);
  assert.equal(h.calls.length, 1);
  h.app.clearAnalysisSession();
  resolve({ id: 'run-example-after-logout', status: 'QUEUED' }); await nextTurn();
  assert.equal(h.app.state.actor, null); assert.equal(h.app.state.analysis, null); assert.equal(h.app.state.run, null);
  assert.equal(h.document.getElementById('extraMessages').childElementCount, 0);
  assert.ok(h.calls.every(call => !call.path.startsWith('/api/runs/')));
});

test('소명 원문 오류나 조회 중에도 월별·미달·인력 예시는 소명 식별자 없이 같은 조직을 조회한다', async () => {
  for (const status of ['error', 'pending']) {
    for (const id of ['trend', 'gap', 'workforce']) {
      const h = harness(); preparePnlHome(h);
      await clickPnlHome(h, 'data-pnl-organization', '7');
      await clickPnlHome(h, 'data-pnl-relation', 'explanations');
      await clickPnlHome(h, 'data-dashboard-case', '91');
      let resolve;
      if (status === 'pending') {
        h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', new Promise(done => { resolve = done; }));
        h.document.emit('click', h.document.getElementById('dashboardCaseRead')); await nextTurn();
      } else h.app.dashboard.context.caseError = '원문 조회 실패';
      const input = h.document.getElementById('intentInput'); input.value = '작성 중인 질문';
      prepareContextAnswer(h, `run-example-${status}-${id}`);
      await clickPnlHome(h, 'data-chat-example', id);
      const chat = h.calls.find(call => call.path.endsWith('/chat'));
      assert.ok(chat, `${status} / ${id}`);
      assert.equal(chat.body.selectedExplanation, undefined);
      assert.doesNotMatch(chat.body.message, /"explanationId"|"comparison"/);
      assert.match(chat.body.message, /"organizationId":"7"/);
      assert.equal(input.value, '작성 중인 질문');
      assert.equal(h.app.state.run, null);
      if (resolve) {
        resolve({ masterId: '35', year: 2026, month: 10, organizationId: '7', explanationId: '91', comparison: 'ACTUAL_VS_PLAN', reason: '뒤늦게 확인된 수락 원문' });
        await nextTurn();
      }
    }
  }
});

test('선택 소명을 사용하는 소명·점검 예시는 원문 오류나 조회 중에 실행하지 않는다', async () => {
  for (const status of ['error', 'pending']) {
    for (const id of ['explanations', 'checkup']) {
      const h = harness(); preparePnlHome(h);
      await clickPnlHome(h, 'data-pnl-organization', '7');
      await clickPnlHome(h, 'data-pnl-relation', 'explanations');
      await clickPnlHome(h, 'data-dashboard-case', '91');
      let resolve;
      if (status === 'pending') {
        h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', new Promise(done => { resolve = done; }));
        h.document.emit('click', h.document.getElementById('dashboardCaseRead')); await nextTurn();
      } else h.app.dashboard.context.caseError = '원문 조회 실패';
      await clickPnlHome(h, 'data-chat-example', id);
      assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false, `${status} / ${id}`);
      assert.match(h.document.getElementById('connectionMessage').textContent, /수락 원문.*재확인/);
      assert.equal(h.app.state.run, null);
      if (resolve) {
        resolve({ masterId: '35', year: 2026, month: 10, organizationId: '7', explanationId: '91', comparison: 'ACTUAL_VS_PLAN', reason: '뒤늦게 확인된 수락 원문' });
        await nextTurn();
      }
    }
  }
});

test('모델 설정이 없으면 버튼 조회 오류를 보이고 작성 중인 입력을 보존한다', async () => {
  const h = harness(); preparePnlHome(h); h.app.state.config.modelConfigured = false;
  await clickPnlHome(h, 'data-pnl-relation', 'gap');
  const input = h.document.getElementById('intentInput'); input.value = '내가 이어서 쓸 내용';
  await clickPnlHome(h, 'data-pnl-ask', 'gap');
  assert.equal(h.calls.length, 0);
  assert.equal(input.value, '내가 이어서 쓸 내용');
  assert.equal(h.app.state.run, null); assert.equal(h.app.state.busy, false);
  assert.match(h.document.getElementById('connectionMessage').textContent, /Agent 연결|모델|설정/);
});

test('버튼 조회의 화면 선택 도구 응답은 현재 읽는 관계 상세를 교체하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7'); await clickPnlHome(h, 'data-pnl-relation', 'gap');
  const response = completedRun('run-preserve-detail');
  response.analysis.workspaceSelection = { view: 'control', selectedRunId: response.id, scenarios: [] };
  response.answer = '선택한 조직의 차이를 확인했습니다.';
  h.reply('/api/analyses/analysis-query/chat', { id: response.id, status: 'QUEUED' });
  h.reply(`/api/runs/${response.id}`, response);
  await clickPnlHome(h, 'data-pnl-ask', 'gap');
  assert.equal(h.app.workspace.view, 'company'); assert.equal(h.app.workspace.homeRelation, 'gap');
  assert.equal(h.app.workspace.homeOrganizationId, '7');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-pnl-detail="gap"/);
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.equal(h.calls.find(call => call.path.endsWith('/chat')).body.preserveWorkspace, true);
  assert.equal(h.calls.length, 2); assert.equal(h.app.state.run, null);
});

test('버튼 조회의 분석 생성 중 기준이 바뀌면 이전 범위 실행을 시작하지 않는다', async () => {
  const h = harness(); preparePnlHome(h); h.app.state.analysis = null;
  await clickPnlHome(h, 'data-pnl-relation', 'gap');
  let resolve;
  h.reply('/api/analyses', new Promise(done => { resolve = done; }));
  await clickPnlHome(h, 'data-pnl-ask', 'gap');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].path, '/api/analyses');
  h.app.state.epoch++; h.document.getElementById('basisSelect').value = '34'; h.app.dashboard.context = null;
  resolve({ ...completedRun().analysis, workspaceSelection: undefined }); await nextTurn();
  assert.ok(h.calls.every(call => !call.path.endsWith('/chat')));
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.equal(h.app.state.run, null); assert.equal(h.app.state.busy, false);
});

test('첫 분석 버튼은 선택 기준의 세션을 만들고 입력 없이 같은 조직 조회를 완료한다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7'); await clickPnlHome(h, 'data-pnl-relation', 'gap');
  const analysis = { ...structuredClone(h.app.state.analysis), revision: 1 };
  h.app.state.analysis = null;
  h.reply('/api/analyses', analysis);
  h.reply('/api/analyses/analysis-query/chat', { id: 'run-first-action', status: 'QUEUED' });
  const response = completedRun('run-first-action'); response.analysis.workspaceSelection = undefined;
  h.reply('/api/runs/run-first-action', response);
  await clickPnlHome(h, 'data-pnl-ask', 'gap');
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls[0].body, { masterId: '35', year: 2026, mode: 'PNL_QUERY' });
  assert.match(h.calls[1].body.message, /"organizationId":"7"/);
  assert.equal(h.calls[1].body.expectedRevision, 1);
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.equal(h.app.workspace.homeOrganizationId, '7'); assert.equal(h.app.workspace.homeRelation, 'gap');
  assert.equal(h.app.state.run, null);
});

test('버튼 조회 시작 응답을 기다리는 중 세션이 해제되면 늦은 실행을 복원하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7'); await clickPnlHome(h, 'data-pnl-relation', 'gap');
  let resolve;
  h.reply('/api/analyses/analysis-query/chat', new Promise(done => { resolve = done; }));
  await clickPnlHome(h, 'data-pnl-ask', 'gap');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].path, '/api/analyses/analysis-query/chat');
  h.app.clearAnalysisSession();
  resolve({ id: 'run-after-session-cleared', status: 'QUEUED' }); await nextTurn();
  assert.equal(h.app.state.actor, null); assert.equal(h.app.state.analysis, null); assert.equal(h.app.state.run, null);
  assert.equal(h.app.state.busy, false);
  assert.equal(h.document.getElementById('extraMessages').childElementCount, 0);
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.ok(h.calls.every(call => !call.path.startsWith('/api/runs/')));
});

test('기존 조직 차트 버튼은 선택한 조직을 즉시 조회하고 입력 초안을 유지한다', async () => {
  const h = harness(); preparePnlHome(h);
  h.app.workspace.view = 'organizations'; h.app.renderDashboard(true);
  const input = h.document.getElementById('intentInput'); input.value = '작성 중인 후속 질문';
  prepareContextAnswer(h, 'run-organization-action');
  const button = h.document.querySelectorAll('[data-dashboard-topic]').find(node => node.dataset.dashboardTopic === 'organization' && node.dataset.dashboardOrganization === '7');
  assert.ok(button); h.document.emit('click', button); await nextTurn();
  const request = h.calls.find(call => call.path.endsWith('/chat'));
  assert.ok(request); assert.match(request.body.message, /합성사업부/);
  assert.match(request.body.message, /"organizationId":"7"/);
  assert.equal(input.value, '작성 중인 후속 질문');
  assert.equal(h.app.workspace.surface, 'chat'); assert.equal(h.calls.length, 2);
});

test('소명 후속 버튼은 선택 원문의 식별자를 바로 조회에 연결하고 전송은 하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  await clickPnlHome(h, 'data-dashboard-case', '91');
  assert.equal(h.document.getElementById('intentInput').value, '');
  prepareContextAnswer(h, 'run-case-followup');
  await clickPnlHome(h, 'data-followup-prompt', 'request');
  const request = h.calls.find(call => call.path.endsWith('/chat'));
  assert.ok(request); assert.deepEqual(request.body.selectedExplanation, { organizationId: '7', explanationId: '91' });
  assert.equal(h.document.getElementById('intentInput').value, '');
  assert.ok(h.calls.every(call => !/workflow|execute/.test(call.path)));
  assert.equal(h.calls.length, 2);
});

test('소명 관계는 같은 월의 수락 원문 조회로 이어지고 수락 전·다른 월 항목을 섞지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations');
  await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  const html = h.document.getElementById('dashboardView').innerHTML;
  assert.match(html, /같은 월의 합성 수락 사유/);
  assert.doesNotMatch(html, /수락 전 원문을 확정 사유로 쓰지 않음|9월 원문은 연결하지 않음/);
  await clickPnlHome(h, 'data-dashboard-case', '91');
  assert.equal(h.app.dashboard.context.explanation.explanationId, '91');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(h.app.dashboard.context.caseBasis.id, '35');
  assert.equal(h.calls.length, 0);
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', {
    masterId: '35', year: 2026, month: 10, organizationId: '7', explanationId: '91', comparison: 'ACTUAL_VS_PLAN', reason: '같은 비교 건에서 읽은 합성 전체 원문'
  });
  h.document.emit('click', h.document.getElementById('dashboardCaseRead')); await nextTurn();
  assert.equal(h.app.dashboard.context.caseOriginal, '같은 비교 건에서 읽은 합성 전체 원문');
  assert.equal(h.document.getElementById('dashboardCaseReason').textContent, '같은 비교 건에서 읽은 합성 전체 원문');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].method, 'GET');
});

test('수락 소명이 없는 조직에서는 다른 조직의 사유를 대신 연결하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations');
  await clickPnlHome(h, 'data-pnl-organization', '8');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  const html = h.document.getElementById('dashboardView').innerHTML;
  assert.match(html, /소명[^<]*(?:없|미확인)|수락[^<]*없/);
  assert.doesNotMatch(html, /같은 월의 합성 수락 사유|data-dashboard-case="91"/);
  assert.equal(h.app.dashboard.context.organizationId, '8');
  assert.equal(h.calls.length, 0);
});

test('홈 관계와 조직 선택은 처리 중·잘못된 항목·다른 기준의 자료를 거절한다', async () => {
  const h = harness(); preparePnlHome(h);
  const forged = attribute => new MemoryElement(h.document, 'button', attribute);
  const before = structuredClone({ relation: h.app.workspace.homeRelation, organization: h.app.workspace.homeOrganizationId, context: h.app.dashboard.context });
  h.document.emit('click', forged({ 'data-pnl-relation': 'invented' }));
  h.document.emit('click', forged({ 'data-pnl-organization': '999' }));
  assert.equal(h.app.workspace.homeRelation, before.relation); assert.equal(h.app.workspace.homeOrganizationId, before.organization);
  h.app.state.busy = true;
  h.document.emit('click', forged({ 'data-pnl-relation': 'organizations' }));
  assert.equal(h.app.workspace.homeRelation, 'company');
  h.app.state.busy = false; h.app.state.run = { id: 'pending-home' };
  h.document.emit('click', forged({ 'data-pnl-organization': '7' }));
  assert.equal(h.app.workspace.homeOrganizationId, '');
  h.app.state.run = null; h.app.dashboard.snapshot.basis = { ...h.app.dashboard.snapshot.basis, id: '34' };
  h.app.renderDashboard(true);
  h.document.emit('click', forged({ 'data-pnl-relation': 'explanations' }));
  h.document.emit('click', forged({ 'data-pnl-organization': '7' }));
  assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.app.workspace.homeOrganizationId, '');
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /같은 월의 합성 수락 사유/);
  assert.equal(h.calls.length, 0);
});

test('월별 차트의 확정본 전환은 관계 선택과 조직을 비우고 같은 월 질문으로 이어진다', async () => {
  const h = harness(), data = preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  h.reply('/api/dashboard?year=2026&masterId=34', data.previousSnapshot);
  await clickPnlHome(h, 'data-pnl-relation', 'company');
  await clickPnlHome(h, 'data-timeline-master', '34');
  assert.equal(h.document.getElementById('basisSelect').value, '34');
  assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.app.workspace.homeOrganizationId, '');
  assert.equal(h.app.dashboard.snapshot.basis.month, 9);
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.equal(h.app.dashboard.context.organizationId, undefined);
  assert.equal(h.app.timeline.basis.id, '35');
  assert.equal(h.calls.length, 1);
  h.app.clearAnalysisSession();
  assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.app.workspace.homeOrganizationId, '');
  assert.equal(h.app.dashboard.context, null);
});

test('현재 기준월을 차트에서 다시 고르면 이전 조직 관계를 전사 월 문맥으로 되돌린다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  await clickPnlHome(h, 'data-pnl-relation', 'company');
  await clickPnlHome(h, 'data-timeline-master', '35');
  assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.app.workspace.homeOrganizationId, '');
  assert.equal(h.app.dashboard.context.organizationId, undefined);
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.equal(h.document.getElementById('basisSelect').value, '35');
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /같은 월의 합성 수락 사유/);
  assert.equal(h.calls.length, 0);
});

test('같은 기준 새 조회에서 선택 조직이나 기간이 바뀌면 자동 문맥만 비우고 직접 쓴 질문은 보존한다', async () => {
  for (const variant of ['organization', 'month']) for (const typed of [false, true]) {
    const h = harness(), data = preparePnlHome(h);
    await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
    await clickPnlHome(h, 'data-pnl-relation', 'explanations');
    if (typed) h.document.getElementById('intentInput').value = '직접 쓴 질문은 그대로 둬';
    const refreshed = structuredClone(data.snapshot);
    if (variant === 'organization') refreshed.monthly.organizations = refreshed.monthly.organizations.filter(row => row.organization.id !== '7');
    else refreshed.basis.month = 9;
    h.reply('/api/dashboard?year=2026&masterId=35', refreshed);
    await h.app.loadDashboard(true);
    assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.app.workspace.homeOrganizationId, '');
    assert.equal(h.app.dashboard.context, null);
    assert.equal(h.document.getElementById('intentInput').value, typed ? '직접 쓴 질문은 그대로 둬' : '');
    assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /같은 월의 합성 수락 사유/);
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].method, 'GET');
  }
});

test('홈에서 연 수락 소명의 조직이 새 조회에서 사라지면 늦은 원문도 화면에 복원하지 않는다', async () => {
  const h = harness(), data = preparePnlHome(h), pending = deferred();
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations'); await clickPnlHome(h, 'data-dashboard-case', '91');
  const originalContext = h.app.dashboard.context;
  assert.equal(originalContext.home, undefined); assert.equal(originalContext.explanation.explanationId, '91');
  h.reply('/api/dashboard/explanations/91?year=2026&masterId=35&organizationId=7', pending.promise);
  h.document.emit('click', h.document.getElementById('dashboardCaseRead')); await nextTurn();
  const refreshed = structuredClone(data.snapshot);
  refreshed.monthly.organizations = refreshed.monthly.organizations.filter(row => row.organization.id !== '7');
  h.reply('/api/dashboard?year=2026&masterId=35', refreshed); await h.app.loadDashboard(true);
  assert.equal(h.app.dashboard.context, null); assert.equal(h.app.workspace.homeOrganizationId, '');
  assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.document.getElementById('dashboardCaseSource').hidden, true);
  pending.resolve({ masterId: '35', year: 2026, month: 10, organizationId: '7', explanationId: '91', comparison: 'ACTUAL_VS_PLAN', reason: '뒤늦게 돌아온 이전 조직 원문' });
  await nextTurn();
  assert.equal(originalContext.caseOriginal, undefined); assert.equal(h.app.dashboard.context, null);
  assert.equal(h.document.getElementById('dashboardCaseSource').hidden, true);
  assert.notEqual(h.document.getElementById('dashboardCaseReason').textContent, '뒤늦게 돌아온 이전 조직 원문');
  assert.equal(h.calls.length, 2); assert.ok(h.calls.every(call => call.method === 'GET'));
});

test('홈에서 연 소명이 같은 조직의 최신 수락 비교에 없으면 소명 문맥을 해제한다', async () => {
  for (const variant of ['removed', 'status', 'year', 'month', 'comparison']) {
    const h = harness(), data = preparePnlHome(h);
    await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
    await clickPnlHome(h, 'data-pnl-relation', 'explanations'); await clickPnlHome(h, 'data-dashboard-case', '91');
    const refreshed = structuredClone(data.snapshot), row = refreshed.monthly.organizations[0];
    if (variant === 'removed') row.explanationCases = row.explanationCases.filter(item => item.explanationId !== '91');
    else Object.assign(row.explanationCases[0], { [variant]: { status: 'REVIEWING', year: 2025, month: 9, comparison: 'FORECAST_VS_PLAN' }[variant] });
    h.reply('/api/dashboard?year=2026&masterId=35', refreshed); await h.app.loadDashboard(true);
    assert.equal(h.app.dashboard.context, null); assert.equal(h.app.workspace.homeOrganizationId, '');
    assert.equal(h.app.workspace.homeRelation, 'company'); assert.equal(h.document.getElementById('intentInput').value, '');
    assert.equal(h.document.getElementById('dashboardCaseSource').hidden, true);
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].method, 'GET');
  }
});

test('선택 조직에서 인력 가정으로 이동하면 기존 운영안은 유지하고 손익 범위만 정확히 잇는다', async () => {
  const h = harness(); preparePnlHome(h);
  h.app.workspace.profitContextInitialized = true;
  h.app.workspace.draft.constraints = { requiredAnnualManMonths: '48000', maxAdditionalCostWon: '100000' };
  const scenarios = structuredClone(h.app.workspace.draft.scenarios);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await clickPnlHome(h, 'data-pnl-relation', 'workforce');
  assert.equal(h.app.workspace.view, 'workforce');
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.equal(h.app.workspace.draft.profitTarget, '7'); assert.equal(h.app.workspace.draft.year, 2026);
  assert.equal(h.app.workspace.draft.constraints, undefined);
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios), JSON.stringify(scenarios));
  assert.equal(h.app.workspace.baselineContext.status, 'ready');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].path, '/api/workforce/baselines?year=2026');
});

test('홈 조직 문맥의 자연어 인력 화면 열기도 이전 전사 연결을 그대로 재사용하지 않는다', async () => {
  const h = harness(); preparePnlHome(h);
  h.app.workspace.profitContextInitialized = true;
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '8');
  const response = completedRun('run-home-workforce'); response.analysis.workspaceSelection.scenarios = [];
  h.app.state.run = { id: response.id, analysisId: response.analysis.id, epoch: h.app.state.epoch, status: 'RUNNING', failures: 0 };
  h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog()); h.reply(`/api/runs/${response.id}`, response);
  await h.app.pollRun(); await nextTurn();
  assert.equal(h.app.workspace.view, 'workforce'); assert.equal(h.app.workspace.draft.profitTarget, '8');
  assert.equal(h.app.workspace.homeOrganizationId, '8'); assert.equal(h.app.state.run, null);
  assert.ok(h.calls.every(call => call.path.startsWith('/api/runs/') || call.path.startsWith('/api/workforce/baselines')));
});

test('홈 선택과 다른 손익 대상·연도를 자연어로 명시하면 그 범위를 우선한다', async () => {
  for (const settings of [{ profitTarget: '8' }, { year: 2027, profitTarget: 'none' }]) {
    const h = harness(); preparePnlHome(h);
    h.app.workspace.profitContextInitialized = true;
    h.app.workspace.draft.baselineMode = 'manual';
    await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
    await finishPreviewChat(h, `run-home-explicit-${settings.year || 'scope'}`, { settings, autoCalculate: false }, '지정한 연도와 손익 범위로 인력 가정을 열어줘');
    assert.equal(h.app.workspace.view, 'workforce');
    assert.equal(h.app.workspace.draft.profitTarget, settings.profitTarget);
    assert.equal(h.app.workspace.draft.year, settings.year || 2026);
    assert.equal(h.app.workspace.patchAppliedRunId, `run-home-explicit-${settings.year || 'scope'}`);
    assert.equal(h.app.state.run, null);
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
    assert.ok(h.calls.every(call => call.path.includes('/chat') || call.path.startsWith('/api/runs/')));
  }
});

test('홈에서 인력 조건을 자연어로 바꾸면 선택 조직 연결과 수정이 같은 완료 실행에 적용된다', async () => {
  const h = harness(); preparePnlHome(h);
  h.app.workspace.profitContextInitialized = true;
  h.app.workspace.draft.baselineMode = 'manual';
  h.app.workspace.draft.constraints = { requiredAnnualManMonths: '3600', maxAdditionalCostWon: '10000' };
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  const scenarioId = h.app.workspace.draft.scenarios[0].id;
  await finishPreviewChat(h, 'run-home-conditions', { autoCalculate: false, settings: { requiredAnnualManMonths: 480, maxAdditionalCostWon: '200000000' },
    scenarioUpdates: [{ id: scenarioId, name: '선택 조직 채용안', events: [{ type: 'HIRE', count: 10, month: 11 }] }] }, '이 조직에 11월부터 10명을 채용하고 연간 480 M/M, 추가 인건비 2억원 조건으로 보여줘');
  assert.equal(h.app.workspace.view, 'workforce');
  assert.equal(h.app.workspace.draft.profitTarget, '7');
  assert.equal(h.app.workspace.draft.scenarios[0].name, '선택 조직 채용안');
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '10');
  assert.equal(h.app.workspace.draft.constraints.requiredAnnualManMonths, '480');
  assert.equal(h.app.workspace.draft.constraints.maxAdditionalCostWon, '20000');
  assert.equal(h.app.workspace.patchAppliedRunId, 'run-home-conditions');
  assert.equal(h.app.state.run, null);
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
});

test('이전 인력 초안의 연도가 달라도 선택 홈 조직의 목업을 읽어 직접 입력안으로 전환한다', async () => {
  const h = harness(); preparePnlHome(h);
  h.app.workspace.profitContextInitialized = true;
  h.app.workspace.draft.year = 2027;
  h.app.workspace.baselineContext = { status: 'ready', catalog: mockBaselineCatalog(2027), error: '' };
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await finishPreviewChat(h, 'run-home-baseline-year', { autoCalculate: false, settings: { baselineHeadcount: 45 } }, '이 기준월 조직의 인력 기준을 45명으로 바꿔줘');
  assert.equal(h.app.workspace.view, 'workforce'); assert.equal(h.app.workspace.draft.year, 2026);
  assert.equal(h.app.workspace.draft.profitTarget, '7'); assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '45');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '7000');
  assert.equal(h.app.workspace.baselineContext.catalog, null);
  assert.equal(h.app.workspace.patchAppliedRunId, 'run-home-baseline-year');
  assert.equal(h.app.state.run, null);
  assert.deepEqual(h.calls.filter(call => call.path.startsWith('/api/workforce/baselines')).map(call => call.path), ['/api/workforce/baselines?year=2026']);
});

test('대시보드로 시작하며 대화와 대시보드 전환은 처리 중에도 입력·선택·결과 DOM을 보존한다', async () => {
  const h = harness(); preparePnlHome(h);
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-pnl-expanded="false"/);
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  const input = h.document.getElementById('intentInput'); input.value = '이 조직의 다음 달 조건을 작성 중';
  const message = h.document.createElement('p'); message.textContent = '이미 확인한 대화';
  h.document.getElementById('extraMessages').append(message);
  const chart = h.document.querySelectorAll('[data-timeline-mode]')[0];
  const selected = h.document.querySelectorAll('[data-pnl-organization]').find(node => node.dataset.pnlOrganization === '7');
  const context = h.app.dashboard.context, draft = JSON.stringify(h.app.workspace.draft);
  for (const active of ['idle', 'busy', 'run']) {
    h.app.state.run = active === 'run' ? { id: 'pending-surface' } : null; h.app.setBusy(active === 'busy');
    for (const surface of ['chat', 'dashboard']) {
      await clickPnlHome(h, 'data-workspace-surface', surface);
      assert.equal(h.app.workspace.surface, surface); assert.equal(h.document.body.dataset.workspaceSurface, surface);
      for (const button of h.document.querySelectorAll('[data-workspace-surface]').filter(node => node.tagName === 'BUTTON')) {
        assert.equal(String(button.attributes['aria-pressed']), String(button.dataset.workspaceSurface === surface));
        assert.equal(button.disabled, false);
      }
      assert.equal(h.document.getElementById('intentInput'), input); assert.equal(input.value, '이 조직의 다음 달 조건을 작성 중');
      assert.equal(h.document.querySelectorAll('[data-timeline-mode]')[0], chart);
      assert.ok(h.document.querySelectorAll('[data-pnl-organization]').includes(selected));
      assert.equal(h.document.getElementById('extraMessages').children[0], message);
      assert.equal(h.app.dashboard.context, context); assert.equal(h.app.workspace.homeOrganizationId, '7');
      assert.equal(JSON.stringify(h.app.workspace.draft), draft);
      assert.equal(h.document.getElementById('basisSelect').value, '35');
    }
  }
  h.document.emit('click', new MemoryElement(h.document, 'button', { 'data-workspace-surface': 'invented' }));
  assert.equal(h.app.workspace.surface, 'dashboard'); assert.equal(h.calls.length, 0);
});

test('홈 관계는 대시보드에서 읽고 질문과 소명 선택은 같은 문맥의 대화 보기로 이어진다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-workspace-surface', 'dashboard');
  await clickPnlHome(h, 'data-pnl-relation', 'organizations'); await clickPnlHome(h, 'data-pnl-organization', '7');
  await clickPnlHome(h, 'data-pnl-relation', 'gap');
  assert.equal(h.app.workspace.surface, 'dashboard');
  const input = h.document.getElementById('intentInput'); input.value = '지금 작성한 문장을 그대로 물어볼게';
  prepareContextAnswer(h, 'run-gap-button');
  await clickPnlHome(h, 'data-pnl-ask', 'gap');
  assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(input.value, '지금 작성한 문장을 그대로 물어볼게');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  await clickPnlHome(h, 'data-workspace-surface', 'dashboard');
  assert.equal(h.app.workspace.homeRelation, 'gap');
  await clickPnlHome(h, 'data-pnl-relation', 'explanations');
  assert.equal(h.app.workspace.surface, 'dashboard');
  await clickPnlHome(h, 'data-dashboard-case', '91');
  assert.equal(h.app.workspace.surface, 'chat'); assert.equal(h.document.activeElement, input);
  assert.equal(h.app.dashboard.context.explanation.explanationId, '91');
  assert.equal(h.app.dashboard.context.organizationId, '7');
  assert.equal(h.calls.length, 2);
});

test('대화에서 업무 화면을 열어도 완료 답변은 대화 표면과 같은 스크롤 영역에 남는다', async () => {
  const h = harness(); preparePnlHome(h);
  await clickPnlHome(h, 'data-workspace-surface', 'chat');
  const chatLog = h.document.getElementById('chatLog'), input = h.document.getElementById('intentInput');
  const chatContent = h.document.getElementById('chatContent'); chatContent.scrollHeight = 620;
  const response = completedRun('run-responsive-view');
  response.analysis.workspaceSelection = { view: 'organizations', selectedRunId: response.id };
  response.answer = '조직별 비교를 열었습니다.';
  h.app.state.run = { id: response.id, analysisId: response.analysis.id, epoch: h.app.state.epoch, status: 'RUNNING', failures: 0 };
  h.reply(`/api/runs/${response.id}`, response);
  await h.app.pollRun(); await nextTurn();
  assert.equal(h.app.workspace.view, 'organizations'); assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(h.document.body.dataset.workspaceSurface, 'chat');
  assert.equal(h.document.getElementById('chatExamples').hidden, true);
  assert.equal(h.document.getElementById('workGrid').dataset.chatExamplesOpen, 'false');
  assert.equal(chatContent.scrollTop, 620);
  assert.equal(h.document.getElementById('chatLog'), chatLog); assert.equal(h.document.getElementById('intentInput'), input);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-workspace-mode="organizations"/);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].path, '/api/runs/run-responsive-view');
});

test('기준본 변경은 대화 보기를 유지하고 세션 초기화는 관계도로 돌아가 이전 선택을 비운다', async () => {
  const h = harness(), data = preparePnlHome(h);
  await clickPnlHome(h, 'data-workspace-surface', 'chat');
  h.reply('/api/dashboard?year=2026&masterId=34', data.previousSnapshot);
  h.reply('/api/dashboard/timeline?year=2026&masterId=34', { ...data.timeline, basis: data.previousBasis, months: data.timeline.months.filter(item => item.month === 9) });
  const select = h.document.getElementById('basisSelect'); select.value = '34';
  h.document.emit('change', select); await nextTurn();
  assert.equal(h.app.workspace.surface, 'chat'); assert.equal(h.document.body.dataset.workspaceSurface, 'chat');
  assert.equal(h.app.dashboard.snapshot.basis.id, '34');
  h.app.clearAnalysisSession();
  assert.equal(h.app.workspace.surface, 'dashboard'); assert.equal(h.document.body.dataset.workspaceSurface, 'dashboard');
  assert.equal(h.document.getElementById('chatExamples').hidden, true);
  assert.equal(h.document.getElementById('chatEmpty').hidden, false);
  assert.equal(h.app.state.actor, null); assert.equal(h.app.dashboard.context, null);
  assert.equal(h.calls.length, 2); assert.ok(h.calls.every(call => call.method === 'GET'));
});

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
 * Args: h(메모리 앱), organizationId(처음 선택한 실제 합성 조직 또는 null), baselineMode(직접 입력 또는 목업 기준), scenarios(명시한 자연어 비교안 또는 생략).
 * Returns: 없음.
 * Raises: AssertionError 실행 종료 실패. Side Effects: 실제 앱 상태와 메모리 DOM 변경.
 */
async function finishWorkspaceRun(h, organizationId = null, baselineMode = 'manual', scenarios = undefined) {
  const response = completedRun();
  if (scenarios !== undefined) response.analysis.workspaceSelection.scenarios = scenarios;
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
  const button = h.document.querySelectorAll('[data-workforce-chat]').find(node => node.dataset.workforceChat === key && !node.disabled);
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
  const button = h.document.querySelectorAll(`[${attribute}]`).find(node => node.tagName === 'BUTTON' && node.attributes[attribute] === value
    && node.dataset.workforceInlineTarget === target);
  assert.ok(button, `인라인 동작 ${target} ${value}`);
  h.document.emit('click', button); await nextTurn();
}

/**
 * 실제 보드의 월·시나리오·조건·기준 해제 버튼을 속성으로 골라 누른다.
 * Args: h(메모리 앱), attribute(동작 속성), value(선택값), filters(같아야 하는 추가 속성).
 * Returns: 클릭한 요소. Raises: AssertionError 대응 버튼이 없을 때.
 * Side Effects: 등록된 클릭 핸들러와 메모리 DOM·요청 기록만 갱신한다.
 */
async function clickWorkforceBoard(h, attribute, value, filters = {}) {
  const button = h.document.querySelectorAll(`[${attribute}]`).find(node => node.tagName === 'BUTTON' && node.attributes[attribute] === value
    && Object.entries(filters).every(([name, expected]) => node.attributes[name] === expected));
  assert.ok(button, `인력 보드 동작 ${attribute} ${value}`);
  h.document.emit('click', button); await nextTurn();
  return button;
}

/**
 * 시나리오 선택 화면의 실제 입력 필드에 임시 값을 작성한다.
 * Args: h(메모리 앱), field(인원·월·인상률·단가·일회성 비용), value(사용자 입력 문자열).
 * Returns: 작성한 요소. Raises: AssertionError 필드가 없을 때.
 * Side Effects: 편집 스냅샷만 갱신하도록 실제 입력 핸들러를 호출한다. 적용·API 호출은 요청하지 않는다.
 */
function enterComposerField(h, field, value) {
  const input = h.document.querySelectorAll('[data-workforce-compose-field]').find(node => node.dataset.workforceComposeField === field);
  assert.ok(input, `시나리오 선택 필드 ${field}`);
  input.value = value; h.document.emit('input', input);
  return input;
}

/**
 * 실제 선택 카드나 값 칩을 눌러 시나리오 편집 스냅샷을 갱신한다.
 * Args: h(메모리 앱), mode(작업 카드 또는 null), field(선택 필드 또는 null), value(선택값).
 * Returns: 없음. Raises: AssertionError 대응 카드·칩이 없을 때.
 * Side Effects: 실제 클릭 핸들러를 통해 선택·메모리 DOM만 갱신한다.
 */
async function chooseComposer(h, mode, field = null, value = null) {
  if (!h.document.getElementById('workforceScenarioStudio')?.open) {
    const open = h.document.querySelector('[data-workforce-compose-open]');
    if (open) h.document.emit('click', open);
  }
  if (mode) await clickWorkforceBoard(h, 'data-workforce-compose-mode', mode);
  if (field) {
    const choice = h.document.querySelectorAll('[data-workforce-compose-value]').find(node => node.dataset.workforceComposeTarget === field && node.dataset.workforceComposeValue === value);
    if (choice) await clickWorkforceBoard(h, 'data-workforce-compose-value', value, { 'data-workforce-compose-target': field });
    else {
      const input = enterComposerField(h, field, value);
      h.document.emit('change', input); await nextTurn();
    }
  }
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
 * 채팅 결과 검증에 필요한 서버 출처·정규화 입력을 기존 월별 합성 응답에 붙인다.
 * Args: 없음. Returns: 두 운영안의 비용 가정 응답. Raises: 없음.
 * Side Effects: 메모리 객체만 생성하며 금액을 다시 계산하지 않는다.
 */
function receiptSimulationResult() {
  const result = linkedSimulationResult();
  Object.assign(result, { unit: 'KRW', effectType: 'COST_ONLY_ASSUMPTION', source: 'USER_INPUT' });
  Object.assign(result.inputs, { baselineHeadcount: 300, annualCostPerPersonWon: '60000000', scenarios: [
    { id: 'scenario-1', name: '100명 채용', events: [{ type: 'HIRE', count: 100, month: 4 }] },
    { id: 'scenario-2', name: '200명 채용', events: [{ type: 'HIRE', count: 200, month: 7 }] }
  ] });
  return result;
}

/**
 * 현재 메모리 대화에서 조건·결과 카드가 있는 실제 본문을 읽는다.
 * Args: h(메모리 앱). Returns: 인력 답변 요소 목록. Raises: 없음.
 * Side Effects: 없음. 브라우저나 파일을 사용하지 않는다.
 */
function workforceReceiptBodies(h) {
  return h.document.getElementById('extraMessages').children.flatMap(block =>
    block.children.filter(node => node.className?.split(' ').includes('workforce-answer-message')));
}

/**
 * 선택 비용 입력 직후 Enter에도 화면의 최신 값과 단위가 계산에 전달되는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 입력 누락·단위 불일치.
 * Side Effects: 메모리 입력·합성 계산 요청만 변경한다.
 */
test('채용 단가와 일회성 비용은 blur 없이 Enter해도 최신 입력으로 한 번만 계산한다', async function composerMoneyEnterUsesTypedValues() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  await chooseComposer(h, 'hire');
  enterComposerField(h, 'annualCostPerPersonWon', '1억 2천만원');
  const money = enterComposerField(h, 'oneTimeCostPerPersonWon', '300만원');
  assert.equal(h.app.workspace.composerEditor.values.annualCostPerPersonWon, '1억 2천만원');
  assert.equal(h.app.workspace.composerEditor.values.oneTimeCostPerPersonWon, '300만원');
  assert.match(h.document.querySelector('[data-workforce-compose-money-hint="oneTimeCostPerPersonWon"]').textContent, /3,000,000/);
  h.reply('/api/workforce/simulate', simulationResult());
  h.document.emit('keydown', money, { key: 'Enter' }); await nextTurn();
  const calculations = h.calls.filter(call => call.path === '/api/workforce/simulate');
  assert.equal(calculations.length, 1);
  assert.equal(calculations[0].body.scenarios[0].events[0].annualCostPerPersonWon, '120000000');
  assert.equal(calculations[0].body.scenarios[0].events[0].oneTimeCostPerPersonWon, '3000000');
});

/**
 * 필수값 입력 시 같은 버튼을 활성화하고 미적용 조건이 선택 전환에 유실되지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 유실·활성 상태 불일치.
 * Side Effects: 메모리 UI·입력 스냅샷만 변경한다.
 */
test('인원과 월을 채우면 계산 버튼이 활성화되고 다른 안 선택은 미적용 입력을 보존한다', async function composerRequiredValuesAndDirtySelection() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  await chooseComposer(h, 'exit');
  const button = h.document.querySelector('[data-workforce-compose-apply]');
  assert.equal(button.disabled, true);
  enterComposerField(h, 'count', '10'); assert.equal(button.disabled, true);
  enterComposerField(h, 'month', '9'); assert.equal(button.disabled, false);
  assert.equal(h.document.querySelector('[data-workforce-compose-apply]'), button);
  const editor = h.app.workspace.composerEditor, draft = JSON.stringify(h.app.workspace.draft);
  const select = h.document.createElement('select'); select.attributes['data-workforce-preview-scenario'] = '';
  select.value = 'scenario-2'; h.document.emit('change', select);
  assert.equal(select.value, 'scenario-1');
  assert.equal(h.app.workspace.composerEditor, editor);
  assert.equal(JSON.stringify(h.app.workspace.draft), draft);
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  select.value = 'scenario-2'; h.document.emit('change', select);
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.equal(h.app.workspace.composerEditor, null);
  assert.equal(h.calls.filter(call => call.path === '/api/workforce/simulate').length, 0);
});

/**
 * 자연어 조건 적용 뒤 같은 답변이 대기에서 실제 서버 금액으로 갱신되는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 이전 숫자 노출·중복 답변·선택 불일치.
 * Side Effects: 실제 앱 폴링·메모리 계산 응답과 DOM만 변경한다.
 */
test('인력 채팅은 같은 답변에서 조건·계산 중·완료 결과를 보여주고 비교안 선택을 따른다', async function workforceChatReceiptLifecycle() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const pending = deferred(); h.reply('/api/workforce/simulate', pending.promise);
  await finishPreviewChat(h, 'run-receipt', { scenarioUpdates: [{ id: 'scenario-1', events: [{ type: 'HIRE', count: 100, month: 4 }] }] }, '4월부터 100명 채용하면?');
  const receipt = workforceReceiptBodies(h).at(-1), count = workforceReceiptBodies(h).length;
  assert.match(receipt.innerHTML, /data-workforce-answer-state="pending"/);
  assert.match(receipt.innerHTML, /4월부터 · 채용 100명/);
  assert.doesNotMatch(receipt.innerHTML, /data-workforce-answer-amount/);
  pending.resolve(receiptSimulationResult()); await nextTurn();
  assert.equal(workforceReceiptBodies(h).length, count);
  assert.equal(workforceReceiptBodies(h).at(-1), receipt);
  assert.match(receipt.innerHTML, /data-workforce-answer-state="ready"/);
  assert.match(receipt.innerHTML, /data-workforce-chat="overview"[^>]*>비교 결과 보기/);
  assert.match(receipt.innerHTML, /<details class="wfa-calculation-details">/);
  assert.equal(h.document.body.dataset.workspaceSurface, 'dashboard');
  assert.equal(h.app.workspace.focus, 'overview');
  assert.equal(h.document.getElementById('workforceResults').scrollOptions?.block, 'start');
  assert.match(receipt.innerHTML, /data-workforce-answer-amount="4500000000"/);
  assert.match(receipt.innerHTML, /4,500<small>M\/M/);
  assert.match(receipt.innerHTML, /직접 입력 기준/);
  const second = receipt.querySelectorAll('[data-workforce-select-scenario]').find(node => node.dataset.workforceSelectScenario === 'scenario-2');
  assert.ok(second); h.document.emit('click', second); await nextTurn();
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.match(receipt.innerHTML, /<h3>200명 채용<\/h3>/);
  assert.match(receipt.innerHTML, /7월부터 · 채용 200명/);
  assert.match(receipt.innerHTML, /4,800<small>M\/M/);
  assert.equal(h.calls.filter(call => call.path === '/api/workforce/simulate').length, 1);
  openInlineEditor(h, 'baseline');
  const unchanged = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  unchanged.value = '300'; h.document.emit('input', unchanged);
  assert.ok(receipt.querySelectorAll('[data-workforce-chat]').every(node => node.disabled));
  h.document.emit('change', unchanged); await nextTurn();
  assert.ok(receipt.querySelectorAll('[data-workforce-chat]').every(node => !node.disabled));
});

/**
 * 과거 대화는 수치 사본을 보존하고 바뀐 초안에 과거 버튼이 작동하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 과거 동작 재활성·수치 변조.
 * Side Effects: 합성 대화·입력·버튼 상태만 변경한다.
 */
test('과거 인력 답변과 입력 후 답변은 잠기고 기존 계산 숫자를 유지한다', async function workforceReceiptHistoryLocks() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', receiptSimulationResult());
  await finishPreviewChat(h, 'run-receipt-first', {}, '현재 조건 계산해줘');
  const old = workforceReceiptBodies(h).at(-1);
  h.reply('/api/workforce/simulate', receiptSimulationResult());
  await finishPreviewChat(h, 'run-receipt-second', {}, '다시 계산해줘');
  const current = workforceReceiptBodies(h).at(-1);
  assert.notEqual(old, current);
  h.app.setBusy(true); h.app.setBusy(false);
  assert.match(old.className, /workforce-answer-history/);
  assert.ok(old.querySelectorAll('[data-workforce-chat],[data-workforce-select-scenario],[data-workforce-open-report]').every(node => node.disabled));
  const immutableResult = h.app.workspace.result;
  enter(h, 'baselineHeadcount', '310');
  h.app.setBusy(false);
  assert.match(current.className, /workforce-answer-history/);
  assert.match(current.innerHTML, /data-workforce-answer-amount="4500000000"/);
  assert.ok(current.querySelectorAll('[data-workforce-chat],[data-workforce-select-scenario],[data-workforce-open-report]').every(node => node.disabled));
  assert.equal(immutableResult.inputs.baselineHeadcount, 300);
  assert.equal(h.app.workspace.result, null);
});

/**
 * 누락 입력이나 계산 실패를 이전 결과의 성공 카드로 표시하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 누락 안내 또는 상태 오표시.
 * Side Effects: 합성 입력·실패 응답·대화 DOM만 변경한다.
 */
test('인력 답변은 적용월 누락과 계산 실패를 구분하고 과거 금액을 숨긴다', async function workforceReceiptMissingAndFailed() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', receiptSimulationResult());
  await finishPreviewChat(h, 'run-receipt-valid', {}, '계산해줘');
  await finishPreviewChat(h, 'run-receipt-missing', { scenarioUpdates: [{ id: 'scenario-1', events: [{ type: 'HIRE', count: 10, month: null }] }] }, '10명으로 바꾸고 월은 미정');
  const missing = workforceReceiptBodies(h).at(-1).innerHTML;
  assert.match(missing, /data-workforce-answer-state="needs-input"/);
  assert.match(missing, /적용월/);
  assert.doesNotMatch(missing, /data-workforce-answer-amount/);
  h.reply('/api/workforce/simulate', new Error('계산 서비스 연결 실패'));
  await finishPreviewChat(h, 'run-receipt-error', { scenarioUpdates: [{ id: 'scenario-1', events: [{ type: 'HIRE', count: 10, month: 4 }] }] }, '4월부터 적용해줘');
  const failed = workforceReceiptBodies(h).at(-1).innerHTML;
  assert.match(failed, /data-workforce-answer-state="error"/);
  assert.match(failed, /계산 서비스 연결 실패/);
  assert.doesNotMatch(failed, /data-workforce-answer-amount/);
});

/**
 * 모델 실행 실패가 남아 있는 직전 계산을 새 요청의 완료 결과로 표시하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 실패 상태의 과거 금액 노출.
 * Side Effects: 합성 모델 오류·메모리 대화만 갱신한다.
 */
test('인력 자연어 실행 실패는 직전 계산이 있어도 오류 카드로 표시한다', async function workforceModelFailureDoesNotReuseReceipt() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', receiptSimulationResult()); await h.app.calculateWorkforce();
  const previous = h.app.workspace.result;
  h.reply('/api/analyses/analysis-query/chat', { id: 'run-receipt-model-error', status: 'QUEUED' });
  h.reply('/api/runs/run-receipt-model-error', { id: 'run-receipt-model-error', status: 'FAILED', error: '모델 연결을 확인해 주세요.', trace: [] });
  await h.app.sendPrompt('채용 인원을 바꿔줘'); await nextTurn();
  const body = workforceReceiptBodies(h).at(-1).innerHTML;
  assert.match(body, /data-workforce-answer-state="error"/);
  assert.match(body, /모델 연결을 확인해 주세요/);
  assert.doesNotMatch(body, /data-workforce-answer-amount/);
  assert.equal(h.app.workspace.result, previous);
  assert.equal(h.app.state.run, null);
});

/**
 * 다른 입력 경로와 자연어 변경이 작성 중인 조건을 버리지 않고 취소 후에는 정상 동작하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 입력 유실·잠금 해제 실패.
 * Side Effects: 실제 이벤트와 메모리 초안만 변경하며 API를 호출하지 않는다.
 */
test('미적용 조건 동안 기준·단위·행추가·대화 편집을 잠그고 취소하면 복원한다', async function workforcePendingEditsStayInPlace() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  await chooseComposer(h, 'hire'); enterComposerField(h, 'count', '123');
  enterComposerField(h, 'annualCostPerPersonWon', '9500');
  const editor = h.app.workspace.composerEditor, draft = JSON.stringify(h.app.workspace.draft), calls = h.calls.length;
  for (const [id, attempted, original] of [['basisSelect', '34', '35'], ['yearSelect', '2027', '2026']]) {
    const select = h.document.getElementById(id);
    assert.equal(select.disabled, true); select.value = attempted; h.document.emit('change', select);
    assert.equal(select.value, original); assert.equal(h.app.workspace.composerEditor, editor);
  }
  assert.equal(h.document.getElementById('refreshBasis').disabled, true);
  for (const raw of ['0', '0원', '0만원']) {
    enterComposerField(h, 'oneTimeCostPerPersonWon', raw);
    assert.equal(h.document.querySelector('[data-workforce-compose-money-hint="oneTimeCostPerPersonWon"]').textContent, '0원 · 별도 일회성 비용 없음');
  }
  const unit = h.document.querySelectorAll('[data-workforce-field]').find(node => node.dataset.workforceField === 'moneyUnit');
  assert.equal(unit.disabled, true); unit.value = 'eok'; h.document.emit('change', unit);
  enter(h, 'baselineHeadcount', '301');
  assert.equal(h.app.workspace.composerEditor, editor);
  assert.equal(editor.values.count, '123'); assert.equal(editor.values.annualCostPerPersonWon, '9500');
  assert.equal(JSON.stringify(h.app.workspace.draft), draft);
  assert.ok(h.document.querySelectorAll('[data-workforce-action],[data-workforce-inline-field]').every(node => node.disabled));
  await assert.rejects(h.app.sendPrompt('7월로 바꿔줘'), /조건을 적용하거나 편집 취소/);
  assert.equal(h.calls.length, calls);
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  const restored = h.document.querySelectorAll('[data-workforce-field]').find(node => node.dataset.workforceField === 'moneyUnit');
  assert.equal(restored.disabled, false);
  openInlineEditor(h, 'baseline');
  const input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  input.value = '350'; h.document.emit('input', input);
  assert.ok(h.document.querySelectorAll('[data-workforce-compose-mode]').every(node => node.disabled));
  enter(h, 'annualCostPerPersonWon', '7000');
  assert.equal(h.app.workspace.editor.values.baselineHeadcount, '350');
  assert.equal(JSON.stringify(h.app.workspace.draft), draft);
  await clickWorkforceBoard(h, 'data-workforce-inline-cancel', '');
  assert.equal(h.app.workspace.editor.values.baselineHeadcount, '300');
  assert.ok(h.document.querySelectorAll('[data-workforce-compose-mode]').every(node => !node.disabled));
  assert.equal(h.calls.length, calls);
});

/**
 * 취소를 누르기 전에 blur 자동 계산을 막고 키보드 취소도 원래 값을 유지하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 취소 전에 계산 실행.
 * Side Effects: 메모리 포인터·키보드 이벤트와 편집기만 변경한다.
 */
test('인라인 취소는 포인터 blur 자동 계산을 막고 Escape도 원래 값을 복원한다', async function workforceInlineCancelPreventsBlurCommit() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  openInlineEditor(h, 'baseline');
  const before = JSON.stringify(h.app.workspace.draft), calls = h.calls.length;
  let input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  input.value = '400'; h.document.emit('input', input);
  const cancel = h.document.querySelector('[data-workforce-inline-cancel]'); let prevented = false;
  h.document.emit('pointerdown', cancel, {
    /** 목적: 취소 버튼 포커스 이동 차단 기록. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 플래그 갱신. */
    preventDefault() { prevented = true; }
  });
  assert.equal(prevented, true);
  h.document.emit('click', cancel); await nextTurn();
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  assert.equal(h.app.workspace.editor.values.baselineHeadcount, '300');
  input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  input.value = '500'; h.document.emit('input', input);
  h.document.emit('keydown', input, { key: 'Escape' });
  assert.equal(h.app.workspace.editor.values.baselineHeadcount, '300');
  assert.equal(JSON.stringify(h.app.workspace.draft), before);
  assert.equal(h.calls.length, calls);
});

/**
 * 좁은 화면에서 원인 수정과 결과 보기가 숨은 영역 대신 해당 표면을 열도록 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 표면·선택 이벤트 불일치.
 * Side Effects: 메모리 반응형 보기·포커스만 변경한다.
 */
test('원인표 수정은 채팅 편집기를 열고 결과 키워드는 대시보드를 연다', async function workforceResponsiveEditingNavigation() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.reply('/api/workforce/simulate', decisionSimulationResult()); await h.app.calculateWorkforce();
  const first = h.app.workspace.draft.scenarios[0];
  await clickWorkforceBoard(h, 'data-workforce-edit-setting', 'events', { 'data-workforce-edit-scenario': first.id });
  assert.equal(h.app.workspace.surface, 'chat');
  assert.equal(h.document.body.dataset.workspaceSurface, 'chat');
  assert.equal(h.app.workspace.editor.scenarioId, first.id);
  openInlineEditor(h, 'cost');
  assert.equal(h.app.workspace.surface, 'dashboard');
  assert.equal(h.document.body.dataset.workspaceSurface, 'dashboard');
  assert.ok(h.document.getElementById('workforceCost').scrollOptions);
});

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
 * 비용 원인과 연간 필요 M/M·추가 인건비 판단을 가진 새 서버 결과를 만든다.
 * Args: 없음. Returns: 두 채용안의 합성 워터폴·월별 적용 조건·판단 DTO.
 * Raises: 없음. Side Effects: 메모리 객체만 생성하며 실제 금액이나 판정은 계산하지 않는다.
 */
function decisionSimulationResult() {
  const result = linkedSimulationResult();
  result.constraints = { period: 'YEAR', year: 2026, requiredAnnualManMonths: 4500, maxAdditionalCostWon: '5000000000' };
  result.inputs.constraints = { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '5000000000' };
  result.inputs.scenarios = result.scenarios.map((scenario, index) => ({ id: scenario.id, name: scenario.name,
    events: [{ type: 'HIRE', count: index ? 200 : 100, month: index ? 7 : 4 }] }));
  result.scenarios.forEach((scenario, index) => {
    scenario.costBreakdown = { baselineCostWon: '18000000000', hireCostWon: index ? '6000000000' : '4500000000',
      exitCostWon: '0', payAdjustmentCostWon: '0', totalCostWon: scenario.annualCostWon, deltaCostWon: scenario.deltaCostWon };
    scenario.decision = { status: index ? 'INFEASIBLE' : 'FEASIBLE',
      capacity: { status: 'MET', requiredManMonths: 4500, availableManMonths: index ? 4800 : 4500,
        shortfallManMonths: 0, surplusManMonths: index ? 300 : 0 },
      budget: { status: index ? 'EXCEEDED' : 'WITHIN', limitWon: '5000000000', additionalCostWon: scenario.deltaCostWon,
        headroomWon: index ? '0' : '500000000', excessWon: index ? '1000000000' : '0' } };
    scenario.months.forEach(month => {
      month.costBreakdown = { baselineCostWon: '1500000000', hireCostWon: month.deltaCostWon,
        exitCostWon: '0', payAdjustmentCostWon: '0', totalCostWon: month.costWon, deltaCostWon: month.deltaCostWon };
      month.activeEvents = month.month < (index ? 7 : 4) ? []
        : [{ eventIndex: 0, type: 'HIRE', count: index ? 200 : 100, month: index ? 7 : 4 }];
      month.activePayAdjustment = null;
    });
  });
  return result;
}

/**
 * 선택안과 두 기준안의 명시적 서버 비교 응답을 만든다.
 * Args: 없음. Returns: 세 운영안·두 방향 비교·조건 충족 우선안이 있는 합성 결과.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다. 금액 차이는 재계산하지 않는다.
 */
function executiveSimulationResult() {
  const result = decisionSimulationResult();
  const copy = structuredClone(result.scenarios[0]);
  copy.id = 'scenario-3'; copy.name = '100명 채용 · 비교';
  result.scenarios.push(copy);
  result.inputs.scenarios.push({ ...structuredClone(result.inputs.scenarios[0]), id: copy.id, name: copy.name });
  result.profitComparison.scenarios.push({ ...structuredClone(result.profitComparison.scenarios[0]), id: copy.id, name: copy.name });
  result.scenarioComparison = { version: 1, period: 'YEAR', unit: 'KRW', pairs: [
    { scenarioId: 'scenario-1', referenceScenarioId: 'scenario-2',
      annual: { costDifferenceWon: '-1500000000', manMonthDifference: -300,
        operatingProfitImpactDifferenceWon: '1500000000', endingHeadcountDifference: -100 }, months: [] },
    { scenarioId: 'scenario-1', referenceScenarioId: 'scenario-3',
      annual: { costDifferenceWon: '0', manMonthDifference: 0,
        operatingProfitImpactDifferenceWon: '0', endingHeadcountDifference: 0 }, months: [] },
    { scenarioId: 'scenario-3', referenceScenarioId: 'scenario-1',
      annual: { costDifferenceWon: '0', manMonthDifference: 0,
        operatingProfitImpactDifferenceWon: '0', endingHeadcountDifference: 0 }, months: [] }
  ], decisionSupport: { status: 'AVAILABLE', feasibleScenarioIds: ['scenario-1', 'scenario-3'],
    lowestAdditionalCostScenarioIds: ['scenario-1', 'scenario-3'] } };
  return result;
}

/**
 * 완성된 운영안 복제가 독립 조건을 만들고 같은 서버 계산으로 이어지는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 합성 응답·메모리 DOM만 사용한다. 실제 계산 서버나 파일에 쓰지 않는다.
 */
test('보고서의 운영안 복제는 채용 구분·단가·일회성 비용·인상률과 운영 기준을 보존해 자동 계산한다', async function duplicateCompleteWorkforceScenario() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  const source = h.app.workspace.draft.scenarios[0];
  Object.assign(source.events[0], { hireType: 'EXPERIENCED', annualCostPerPersonWon: '8000', oneTimeCostPerPersonWon: '500' });
  source.events.push({ id: 'scenario-1-exit', type: 'EXIT', count: '20', month: '10', oneTimeCostPerPersonWon: '2000' });
  source.payAdjustment = { month: '7', ratePercent: '3' };
  h.reply('/api/workforce/simulate', decisionSimulationResult()); await h.app.calculateWorkforce();
  const original = JSON.stringify(h.app.workspace.draft), previous = h.app.workspace.result, calls = h.calls.length;
  const pending = deferred(); h.reply('/api/workforce/simulate', pending.promise);
  await clickWorkforceBoard(h, 'data-workforce-duplicate-scenario', 'scenario-1');
  const draft = h.app.workspace.draft, copied = draft.scenarios[2], request = h.calls.at(-1);
  assert.equal(h.calls.length, calls + 1);
  assert.equal(request.path, '/api/workforce/simulate');
  assert.equal(h.app.state.busy, true);
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.workspace.previousResult, previous);
  assert.equal(h.app.workspace.profitScenarioId, copied.id);
  assert.equal(h.app.workspace.referenceScenarioId, 'scenario-1');
  assert.equal(copied.name, '100명 채용 · 비교');
  assert.equal(JSON.stringify({ ...draft, scenarios: draft.scenarios.slice(0, 2) }), original);
  assert.notEqual(copied, source);
  assert.notEqual(copied.events[0], source.events[0]);
  assert.notEqual(copied.payAdjustment, source.payAdjustment);
  const eventIds = draft.scenarios.flatMap(scenario => scenario.events.map(event => event.id));
  assert.equal(new Set(eventIds).size, eventIds.length);
  assert.deepEqual(request.body.scenarios[2].events, request.body.scenarios[0].events);
  assert.deepEqual(request.body.scenarios[2].events[0], { type: 'HIRE', count: 100, month: 4,
    hireType: 'EXPERIENCED', annualCostPerPersonWon: '80000000', oneTimeCostPerPersonWon: '5000000' });
  assert.deepEqual(request.body.scenarios[2].payAdjustment, { month: 7, ratePercent: '3' });
  assert.deepEqual(request.body.constraints, { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '5000000000' });
  assert.equal(request.body.baselineHeadcount, 300);
  assert.equal(request.body.annualCostPerPersonWon, '60000000');
  pending.resolve(executiveSimulationResult()); await nextTurn();
  assert.equal(h.app.workspace.error, '');
  assert.equal(h.app.workspace.result.scenarios.length, 3);
  assert.equal(h.app.workspace.previousResult, null);
  assert.equal(h.app.workspace.profitScenarioId, copied.id);
  assert.equal(h.document.querySelector('[data-workforce-open-report]').disabled, false);
  assert.equal(h.document.querySelector('[data-workforce-reference-scenario]').disabled, false);
  assert.ok(h.document.querySelectorAll('[data-workforce-duplicate-scenario]').every(node => !node.disabled));
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
});

/**
 * 실제 처리 래퍼가 계산 후 복제·보고·비교 제어를 풀고 업무 한도를 보존하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 합성 계산 응답과 실제 메모리 이벤트만 사용한다. 외부 요청·파일 생성은 없다.
 */
test('perform 계산 완료 후 보고·복제·기준안은 다시 사용 가능하며 네 번째 운영안 뒤 복제 한도는 유지된다', async function workforceControlsAfterPerform() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.app.workspace.draft = workforceState.duplicateWorkforceScenario(h.app.workspace.draft, 'scenario-1').draft;
  h.reply('/api/workforce/simulate', executiveSimulationResult()); await h.app.perform(h.app.calculateWorkforce);
  assert.equal(h.app.state.busy, false);
  assert.equal(h.document.querySelector('[data-workforce-open-report]').disabled, false);
  assert.equal(h.document.querySelector('[data-workforce-reference-scenario]').disabled, false);
  assert.ok(h.document.querySelectorAll('[data-workforce-duplicate-scenario]').every(node => !node.disabled));
  const fourthResult = executiveSimulationResult(), fourth = structuredClone(fourthResult.scenarios[0]);
  fourth.id = 'scenario-4'; fourth.name = '100명 채용 · 비교 2';
  fourthResult.scenarios.push(fourth);
  fourthResult.inputs.scenarios.push({ ...structuredClone(fourthResult.inputs.scenarios[0]), id: fourth.id, name: fourth.name });
  fourthResult.profitComparison.scenarios.push({ ...structuredClone(fourthResult.profitComparison.scenarios[0]), id: fourth.id, name: fourth.name });
  h.reply('/api/workforce/simulate', fourthResult);
  await clickWorkforceBoard(h, 'data-workforce-duplicate-scenario', 'scenario-1');
  assert.equal(h.app.workspace.draft.scenarios.length, 4);
  assert.equal(h.app.state.busy, false);
  assert.equal(h.document.querySelector('[data-workforce-open-report]').disabled, false);
  assert.equal(h.document.querySelector('[data-workforce-reference-scenario]').disabled, false);
  assert.ok(h.document.querySelectorAll('[data-workforce-duplicate-scenario]').every(node => node.disabled));
  const calls = h.calls.length;
  await clickWorkforceBoard(h, 'data-workforce-duplicate-scenario', 'scenario-1');
  assert.equal(h.calls.length, calls);
  assert.equal(h.app.workspace.draft.scenarios.length, 4);
  const nodes = h.document.querySelectorAll('[data-workforce-open-report],[data-workforce-reference-scenario],[data-workforce-duplicate-scenario]');
  h.app.workspace.result = null; h.app.setBusy(false);
  assert.ok(nodes.every(node => node.disabled));
});

/**
 * 단일 운영안에서는 비교 기준이 없는 잠금을 계산 완료 뒤에도 유지하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 메모리 DOM과 합성 계산만 사용한다. 실제 데이터·파일을 변경하지 않는다.
 */
test('단일 운영안 계산은 보고·복제만 풀고 존재하지 않는 비교 기준은 잠근다', async function workforceSingleScenarioControls() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.app.workspace.draft.scenarios = h.app.workspace.draft.scenarios.slice(0, 1);
  const result = decisionSimulationResult();
  result.scenarios = result.scenarios.slice(0, 1); result.inputs.scenarios = result.inputs.scenarios.slice(0, 1);
  result.profitComparison.scenarios = result.profitComparison.scenarios.slice(0, 1);
  h.reply('/api/workforce/simulate', result); await h.app.perform(h.app.calculateWorkforce);
  assert.equal(h.app.workspace.error, '');
  assert.equal(h.app.state.busy, false);
  assert.equal(h.document.querySelector('[data-workforce-open-report]').disabled, false);
  assert.equal(h.document.querySelector('[data-workforce-duplicate-scenario]').disabled, false);
  assert.equal(h.document.querySelector('[data-workforce-reference-scenario]').disabled, true);
  h.app.setBusy(true); h.app.setBusy(false);
  assert.equal(h.document.querySelector('[data-workforce-reference-scenario]').disabled, true);
});

/**
 * 비교 기준 변경이 저장된 서버 차액만 교체하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 실제 change 핸들러·메모리 DOM만 갱신한다. 계산·모델 요청은 추가하지 않는다.
 */
test('비교 기준안 선택은 같은 결과의 서버 차액만 표시하고 조건·금액·선택안을 바꾸지 않는다', async function selectWorkforceReference() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.app.workspace.draft = workforceState.duplicateWorkforceScenario(h.app.workspace.draft, 'scenario-1').draft;
  h.reply('/api/workforce/simulate', executiveSimulationResult()); await h.app.calculateWorkforce();
  const original = JSON.stringify(h.app.workspace.draft), result = h.app.workspace.result;
  const money = JSON.stringify(result), calls = h.calls.length;
  await selectInlineChoice(h, 'data-workforce-reference-scenario', 'scenario-2');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /title="-1,500,000,000원"/);
  await selectInlineChoice(h, 'data-workforce-reference-scenario', 'scenario-3');
  assert.equal(h.app.workspace.referenceScenarioId, 'scenario-3');
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-1');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /value="scenario-3" selected/);
  const comparison = h.document.querySelector('.wc-relative-comparison');
  assert.ok(comparison);
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.app.workspace.result, result);
  assert.equal(JSON.stringify(result), money);
  assert.equal(h.calls.length, calls);
  await selectInlineChoice(h, 'data-workforce-reference-scenario', 'scenario-1');
  assert.equal(h.app.workspace.referenceScenarioId, 'scenario-3');
  await selectInlineChoice(h, 'data-workforce-reference-scenario', 'unknown');
  assert.equal(h.app.workspace.referenceScenarioId, 'scenario-3');
  assert.equal(h.calls.length, calls);
});

/**
 * 보고서 카드에서 미적용 조건을 잃거나 복제하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 메모리 입력·클릭·토스트만 변경한다. 미적용 조건의 API 계산은 하지 않는다.
 */
test('보고서의 다른 운영안 선택과 복제는 작성 중인 입력을 유지하며 편집 취소 후 전환된다', async function protectDirtyWorkforceComparison() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.reply('/api/workforce/simulate', decisionSimulationResult()); await h.app.calculateWorkforce();
  const original = JSON.stringify(h.app.workspace.draft), calls = h.calls.length;
  await chooseComposer(h, 'hire'); enterComposerField(h, 'count', '123');
  const editor = h.app.workspace.composerEditor;
  await clickWorkforceBoard(h, 'data-workforce-select-scenario', 'scenario-2');
  await clickWorkforceBoard(h, 'data-workforce-duplicate-scenario', 'scenario-1');
  await chooseComposer(h, 'exit');
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-1');
  assert.equal(h.app.workspace.composerEditor, editor);
  assert.equal(h.app.workspace.composerEditor.values.count, '123');
  assert.equal(h.app.workspace.composerMode, 'hire');
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.calls.length, calls);
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  await clickWorkforceBoard(h, 'data-workforce-select-scenario', 'scenario-2');
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.equal(h.app.workspace.composerEditor, null);
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.calls.length, calls);
});

/**
 * 완료된 결과의 고정 보고서와 작성 의견을 실제 이벤트로 검증한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 메모리 모달·계정 보관소만 갱신한다. 파일·인쇄·업무 API는 실행하지 않는다.
 */
test('경영진 보고는 완료 결과를 고정해 열고 작성 의견과 당시 조건을 같은 계정에 보관한다', async function workforceExecutiveReportSnapshot() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  changeProfitTarget(h, 'company');
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.app.workspace.draft = workforceState.duplicateWorkforceScenario(h.app.workspace.draft, 'scenario-1').draft;
  h.reply('/api/workforce/simulate', executiveSimulationResult()); await h.app.calculateWorkforce();
  assert.equal(h.app.workspace.error, '');
  assert.ok(h.app.workspace.result);
  h.app.workspace.referenceScenarioId = 'scenario-2';
  h.app.workspace.selectedMonth = 8;
  const original = JSON.stringify(h.app.workspace.result), draft = JSON.stringify(h.app.workspace.draft), calls = h.calls.length;
  await clickWorkforceBoard(h, 'data-workforce-open-report', '');
  assert.equal(h.app.state.report.kind, 'WORKFORCE_REPORT');
  assert.equal(h.app.state.report.selectedMonth, 8);
  assert.equal(h.app.state.report.referenceScenarioId, 'scenario-2');
  assert.equal(h.document.getElementById('reportDialog').open, true);
  assert.equal(h.document.getElementById('reportDialogTitle').textContent, '인력 운영 검토 보고서');
  assert.equal(h.document.querySelector('.report-controls').hidden, true);
  assert.equal(h.document.getElementById('printReport').disabled, false);
  assert.ok(h.document.querySelectorAll('[data-workforce-select-scenario],[data-workforce-duplicate-scenario],[data-workforce-reference-scenario],[data-workforce-open-report],[data-workforce-month],[data-workforce-chat]')
    .filter(node => node.closest('.workforce-executive-export')).every(node => node.disabled));
  const markup = h.document.getElementById('reportContent').innerHTML;
  assert.match(markup, /검토 우선안/);
  assert.match(markup, /8월 상세/);
  assert.match(markup, /8월 인건비 증감 원인/);
  assert.match(markup, /선택안의 확정 손익 연결/);
  assert.match(markup, /직무별 필요 역량/);
  assert.notEqual(h.app.state.report.result, h.app.workspace.result);
  assert.equal(JSON.stringify(h.app.state.report.result), original);
  const note = h.document.getElementById('workforceReportNoteInput');
  note.value = '조건 충족 동률 두 안은 직무 적합성을 확인한 뒤 결정. <검토 의견>';
  h.document.emit('input', note);
  assert.equal(h.document.getElementById('workforceReportMemo').textContent, note.value);
  h.app.workspace.draft.scenarios[0].name = '보고서 이후 변경';
  h.app.workspace.result.scenarios[0].deltaCostWon = '1';
  await clickWorkforceBoard(h, 'data-workforce-save-report', '');
  const saved = workspaceArchive.readWorkspaceRecords('business|1', h.storage).find(record => record.id.startsWith('workforce-report:'));
  assert.ok(saved);
  assert.equal(saved.note, note.value);
  assert.equal(JSON.stringify(saved.result), original);
  assert.equal(JSON.stringify(saved.draft), draft);
  assert.match(h.document.getElementById('workforceReportSaveStatus').textContent, /작성 의견을 보관/);
  assert.equal(h.calls.length, calls);
});

/**
 * 이전 결과·미완료 계산·미적용 편집을 새 보고서로 포장하지 않는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패.
 * Side Effects: 메모리 앱 상태만 바꾼다. 보고서 파일이나 외부 요청을 생성하지 않는다.
 */
test('경영진 보고는 결과 없음·갱신 대기·작성 중 조건과 실행 중 응답을 거절한다', async function rejectIncompleteWorkforceReport() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  const result = h.app.workspace.result, calls = h.calls.length;
  h.app.workspace.previousResult = result;
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  h.app.workspace.previousResult = null;
  await chooseComposer(h, 'hire'); enterComposerField(h, 'count', '123');
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  openInlineEditor(h, 'baseline');
  const input = h.document.querySelectorAll('[data-workforce-inline-field]').find(node => node.dataset.workforceInlineField === 'baselineHeadcount');
  input.value = '350'; h.document.emit('input', input);
  assert.equal(h.app.workspace.editor.dirty, true);
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  await changeInlineField(h, 'baselineHeadcount', '-1');
  assert.ok(h.app.workspace.editor.error);
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  h.app.workspace.editor.dirty = false;
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  h.app.workspace.editor = null;
  h.app.state.run = { id: 'pending-workforce' };
  assert.throws(() => h.app.openWorkforceReport(), /계산이 완료된 뒤/);
  assert.equal(h.document.getElementById('reportDialog').open, false);
  assert.equal(h.calls.length, calls);
});

/**
 * 요청과 응답의 조건 일치 검증에 사용할 서버 기준 메타데이터를 붙인다.
 * Args: constraints(합성 요청의 조건), result(별도 응답 또는 기존 손익 연결 fixture).
 * Returns: 연간 조건이 명시된 합성 응답. Raises: 없음.
 * Side Effects: 전달한 메모리 응답만 갱신하며 실제 비용·판정은 계산하지 않는다.
 */
function constrainedSimulationResult(constraints, result = linkedSimulationResult()) {
  result.constraints = { period: 'YEAR', year: result.year, ...constraints };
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

/**
 * 인력 가정을 연 조직과 월별 실적의 조회 조직이 일치할 때만 가정 차트를 표시한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 조직 선택·차트 불일치.
 * Side Effects: 메모리 앱의 보기와 가짜 계산 응답만 변경한다.
 */
test('인력 가정은 연 조직의 월별 실적만 선택하고 다른 조직·전체 조직에서는 숨긴다', async function workforceProfitOrganizationScope() {
  const h = harness(); await finishWorkspaceRun(h, '7');
  assert.equal(h.app.workspace.draft.profitTarget, '7');
  fillAssumptions(h); changeProfitTarget(h, '7');
  h.reply('/api/workforce/simulate', linkedSimulationResult('7'));
  await h.app.calculateWorkforce();
  assert.deepEqual(h.calls.at(-1).body.comparison, { masterId: '35', organizationId: '7' });
  assert.equal(h.app.workspace.result.profitComparison.scope.name, '합성사업부');
  const fixture = pnlHomeFixture();
  Object.assign(h.app.timeline, { status: 'ready', snapshot: fixture.timeline, basis: fixture.basis, organizationId: '8' });
  const show = h.document.querySelector('[data-workforce-show-profit]');
  h.document.emit('click', show);
  assert.equal(h.app.workspace.view, 'organizations');
  assert.equal(h.app.timeline.organizationId, '7');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /<option value="7" selected>/);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /workforce-profit is-embedded/);
  assert.match(h.document.getElementById('dashboardView').innerHTML, /합성사업부/);
  const callCount = h.calls.length;
  for (const organizationId of ['8', '', '7']) {
    const select = h.document.getElementById('timelineOrganization');
    select.value = organizationId;
    h.document.emit('change', select);
    assert.equal(h.app.timeline.organizationId, organizationId);
    const markup = h.document.getElementById('dashboardView').innerHTML;
    assert.equal(markup.includes('workforce-profit is-embedded'), organizationId === '7');
  }
  assert.equal(h.calls.length, callCount);
});

/**
 * 조회 월을 바꿔도 편집 중인 배치가 보존되고 대상 월에만 적용되는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 계산 요청 또는 표시 범위 불일치.
 * Side Effects: 메모리 화면·계산 응답 대역만 사용한다.
 */
test('업무 배치 양식은 조회 월이 바뀌어도 입력을 유지하고 원래 배치 월로 계산한다', async function workforceAllocationForm() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const draft = h.app.workspace.draft, scenario = draft.scenarios[0];
  scenario.allocations = [{ name: '결산', month: 1, count: 4 }];
  const result = linkedSimulationResult();
  const assignments = [{ name: '결산', count: 4 }, { name: '시스템 전환', count: 5 }];
  result.scenarios[0].allocation = { annualAvailableManMonths: 3600, annualAssignedManMonths: 9,
    annualUnassignedManMonths: 3591, annualOverallocatedManMonths: 0, months: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1, headcount: 300, assignedManMonths: index ? 0 : 9, unassignedManMonths: index ? 300 : 291,
      overallocatedManMonths: 0, assignments: index ? [] : assignments
    })) };
  h.app.workspace.result = result; h.app.renderDashboard(true);
  await clickWorkforceBoard(h, 'data-workforce-chat', 'allocation');
  assert.equal(h.document.getElementById('workforceAllocationForm').closest('details'), null);
  const before = h.calls.length;
  h.document.getElementById('workforceAllocationMonth').value = '1';
  h.document.getElementById('workforceAllocationName').value = '시스템 전환';
  h.document.getElementById('workforceAllocationCount').value = '5';
  h.document.emit('input', h.document.getElementById('workforceAllocationCount'));
  h.document.emit('click', h.document.querySelector('[data-workforce-month="2"]'));
  assert.equal(h.app.workspace.selectedMonth, 2);
  assert.equal(h.calls.length, before);
  assert.equal(h.document.getElementById('workforceAllocationName').value, '시스템 전환');
  assert.equal(h.document.getElementById('workforceAllocationCount').value, '5');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /<option value="1" selected>1월<\/option>/);
  h.document.getElementById('workforceAllocationMonth').value = '1';
  h.reply('/api/workforce/simulate', result);
  h.document.emit('submit', h.document.getElementById('workforceAllocationForm'));
  await nextTurn();
  const post = h.calls.at(-1);
  assert.equal(post.path, '/api/workforce/simulate');
  assert.deepEqual(post.body.scenarios[0].allocations, assignments.map(item => ({ ...item, month: 1 })));
  assert.deepEqual(post.body.scenarios[0].events, workforceState.workforcePayload(draft).scenarios[0].events);
  assert.equal(h.app.workspace.focus, 'allocation');
  assert.equal(h.app.workspace.selectedMonth, 1);
  const html = h.document.getElementById('dashboardView').innerHTML;
  assert.match(html, /4명 × 1개월 = 4 M\/M/);
  assert.match(html, /5명 × 1개월 = 5 M\/M/);
  assert.match(html, /가용 300명 − 배치 9명 = <strong>291명 미배치/);
  assert.match(html, /1월 전체 인건비/);
  assert.match(html, /title="1,500,000,000원"/);
  assert.equal(h.document.getElementById('workforceAllocationForm').closest('details'), null);
  assert.equal(h.document.getElementById('workforceAllocationName').value, '');
  const after = h.calls.length;
  const pending = h.document.getElementById('workforceAllocationCount');
  pending.value = '7'; h.document.emit('input', pending);
  h.document.emit('click', h.document.getElementById('workforceAllocationCancel'));
  assert.equal(pending.value, '');
  assert.equal(h.calls.length, after);
  assert.equal(h.app.workspace.draft.scenarios[0].allocations[1].count, 5);
});

/**
 * 미적용 업무 배치를 보존하고 입력을 취소한 뒤 확정본 전환을 허용한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 값 또는 조회 조건이 사라질 때.
 * Side Effects: 메모리 폼과 합성 기준 조회만 갱신한다.
 */
test('확정본 전환은 미적용 업무 배치를 보호하고 입력 취소 후에는 진행된다', async function protectPendingAllocationOnBasisChange() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const result = linkedSimulationResult();
  h.app.workspace.result = result; h.app.renderDashboard(true);
  await clickWorkforceBoard(h, 'data-workforce-chat', 'allocation');
  const select = h.document.getElementById('basisSelect');
  const name = h.document.getElementById('workforceAllocationName');
  const count = h.document.getElementById('workforceAllocationCount');
  const previousId = select.value;
  const previousCalls = h.calls.length;
  const nextBasis = { id: '34', year: 2026, month: 9, label: '9월 확정본' };
  h.app.state.bases.push(nextBasis);
  name.value = '결산 지원'; count.value = '4'; h.document.emit('input', count);
  select.value = nextBasis.id; h.document.emit('change', select);
  assert.equal(select.value, previousId);
  assert.equal(h.app.workspace.result, result);
  assert.equal(name.value, '결산 지원');
  assert.equal(count.value, '4');
  assert.equal(h.calls.length, previousCalls);
  assert.match(h.document.getElementById('toast').textContent, /업무 배치를 적용하거나 입력 취소/);
  h.document.emit('click', h.document.getElementById('workforceAllocationCancel'));
  select.value = nextBasis.id; h.document.emit('change', select);
  await nextTurn();
  assert.equal(select.value, nextBasis.id);
  assert.equal(h.app.workspace.result, null);
  assert.ok(h.calls.slice(previousCalls).some(call => call.path.includes('masterId=34')));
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

/** 목적: 전사 노드가 일단 연 인력 가정에서 벗어나 원래 보고서를 여는지 검증한다. Args: 없음. Returns: Promise<void>. Raises: AssertionError. Side Effects: 메모리의 화면 선택과 합성 응답만 변경한다. */
test('전사 노드로 돌아오면 기존 인력 가정을 보존하고 손익 보고서를 연다', async function workspaceCompanyReportAfterProjection() {
  const h = harness();
  await finishWorkspaceRun(h);
  fillAssumptions(h); changeProfitTarget(h, 'company');
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await h.app.calculateWorkforce();
  h.document.emit('click', h.document.querySelector('[data-workforce-show-profit]'));
  assert.match(h.document.getElementById('dashboardView').innerHTML, /workforce-profit is-embedded/);
  const projection = h.app.workspace.result;
  await clickPnlHome(h, 'data-pnl-overview', '');
  await clickPnlHome(h, 'data-pnl-relation', 'company');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /data-pnl-detail="company"/);
  assert.doesNotMatch(h.document.getElementById('dashboardView').innerHTML, /workforce-profit is-embedded/);
  assert.equal(h.app.workspace.result, projection);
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
  assert.deepEqual(Object.keys(context).sort(), ['draft', 'organizations', 'revision', 'selectedMonth', 'selectedScenarioId', 'view']);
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

/**
 * 목업 조회 실패 뒤 완전한 직접 입력을 추가 조회 없이 서버 계산으로 연결하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 잘못된 조회 또는 계산 요청.
 * Side Effects: 메모리 모델 실행과 합성 계산 응답만 변경한다.
 */
test('채팅에서 인원과 단가를 함께 입력하면 실패한 목업을 다시 요청하지 않고 계산한다', async function completeWorkforceBaselineSkipsMock() {
  const h = harness();
  const baselinePath = '/api/workforce/baselines?year=2026';
  h.reply(baselinePath, new Error('목업 조회 실패'));
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  assert.equal(h.app.workspace.baselineContext.status, 'error');
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  const priorLookups = h.calls.filter(call => call.path === baselinePath).length;
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await finishPreviewChat(h, 'run-manual-while-mock-unavailable', { settings: { baselineHeadcount: 30, annualCostPerPersonWon: '60000000' } },
    '기준 인원 30명, 인당 연간 인건비 6천만 원으로 계산해줘');
  const post = h.calls.at(-1);
  assert.equal(post.path, '/api/workforce/simulate');
  assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  assert.equal(post.body.baselineHeadcount, 30);
  assert.equal(post.body.annualCostPerPersonWon, '60000000');
  assert.equal(Object.hasOwn(post.body, 'baselineRef'), false);
  assert.equal(h.calls.filter(call => call.path === baselinePath).length, priorLookups);
  assert.ok(h.app.workspace.result);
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

test('대화 키워드는 같은 미리보기 위치를 바꾸고 예문 버튼은 입력란을 채우지 않고 조회한다', async () => {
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
  prepareContextAnswer(h, 'run-workforce-keyword');
  h.document.emit('click', prompt); await nextTurn();
  assert.equal(h.document.getElementById('intentInput').value, '');
  const request = h.calls.find(call => call.path.endsWith('/chat'));
  assert.ok(request); assert.match(request.body.message, /인건비.*5%/);
  assert.equal(Object.hasOwn(request.body, 'preserveWorkspace'), false);
  assert.equal(h.calls.length, calls + 2);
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
  await clickWorkforceBoard(h, 'data-workforce-inline-cancel', '');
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

test('판단 기준을 직접 고치면 같은 입력안에 정확한 단위로 계산하고 0과 미지정을 구분한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  assert.equal(Object.hasOwn(h.calls.at(-1).body, 'constraints'), false);
  const scenarios = JSON.stringify(h.app.workspace.draft.scenarios);
  openInlineEditor(h, 'criteria');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ requiredAnnualManMonths: 4500 }));
  await changeInlineField(h, 'requiredAnnualManMonths', '4500');
  assert.deepEqual(h.calls.at(-1).body.constraints, { requiredAnnualManMonths: 4500 });
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' }));
  await changeInlineField(h, 'maxAdditionalCostWon', '30억');
  assert.deepEqual(h.calls.at(-1).body.constraints, { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' });
  assert.equal(h.app.workspace.draft.baselineMode, 'manual');
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios), scenarios);
  assert.equal(h.app.workspace.result.kind, 'WORKFORCE_SIMULATION');
  for (const field of ['requiredAnnualManMonths', 'maxAdditionalCostWon']) {
    h.reply('/api/workforce/simulate', constrainedSimulationResult({ requiredAnnualManMonths: 0,
      maxAdditionalCostWon: field === 'requiredAnnualManMonths' ? '3000000000' : '0' }));
    await changeInlineField(h, field, '0');
  }
  assert.deepEqual(h.calls.at(-1).body.constraints, { requiredAnnualManMonths: 0, maxAdditionalCostWon: '0' });
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '0' }));
  await clickWorkforceBoard(h, 'data-workforce-clear-constraint', 'requiredAnnualManMonths');
  assert.deepEqual(h.calls.at(-1).body.constraints, { maxAdditionalCostWon: '0' });
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await clickWorkforceBoard(h, 'data-workforce-clear-constraint', 'maxAdditionalCostWon');
  assert.equal(Object.hasOwn(h.calls.at(-1).body, 'constraints'), false);
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
});

test('목업 기준의 판단 조건만 수정하면 기준 참조와 조직을 유지하고 직접 입력으로 바꾸지 않는다', async () => {
  const h = harness(); h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  openInlineEditor(h, 'criteria');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '0' }, mockSimulationResult()));
  await changeInlineField(h, 'maxAdditionalCostWon', '0');
  const body = h.calls.at(-1).body;
  assert.deepEqual(body.baselineRef, { datasetId: 'workforce-demo-2026-v1', organizationId: null });
  assert.deepEqual(body.comparison, { masterId: '35', organizationId: null });
  assert.deepEqual(body.constraints, { maxAdditionalCostWon: '0' });
  assert.equal(Object.hasOwn(body, 'baselineHeadcount'), false);
  assert.equal(Object.hasOwn(body, 'annualCostPerPersonWon'), false);
  assert.equal(h.app.workspace.draft.baselineMode, 'mock');
  assert.equal(h.app.workspace.result.source, 'MOCK_BASELINE');
  assert.equal(h.calls.filter(call => call.path.startsWith('/api/workforce/baselines')).length, 1);
});

test('추가 인건비 한도는 공통 금액 단위 변경 후에도 같은 원값으로 전송한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  openInlineEditor(h, 'criteria');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '3000010000' }));
  await changeInlineField(h, 'maxAdditionalCostWon', '30억 1만원');
  assert.equal(h.calls.at(-1).body.constraints.maxAdditionalCostWon, '3000010000');
  const calls = h.calls.length;
  changeUnit(h, 'eok');
  assert.equal(h.app.workspace.draft.constraints.maxAdditionalCostWon, '30.0001');
  assert.equal(h.app.workspace.draft.annualCostPerPersonWon, '0.6');
  assert.equal(h.calls.length, calls);
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '3000010000' })); await h.app.calculateWorkforce();
  assert.equal(h.calls.at(-1).body.constraints.maxAdditionalCostWon, '3000010000');
  openInlineEditor(h, 'criteria');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '0' })); await changeInlineField(h, 'maxAdditionalCostWon', '0');
  changeUnit(h, 'won');
  assert.equal(h.app.workspace.draft.constraints.maxAdditionalCostWon, '0');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '0' })); await h.app.calculateWorkforce();
  assert.equal(h.calls.at(-1).body.constraints.maxAdditionalCostWon, '0');
});

test('자연어로 지정한 연간 판단 기준은 자동 계산과 다음 대화 문맥에 이어지고 null로 해제된다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const first = h.app.workspace.draft.scenarios[0];
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' }));
  await finishPreviewChat(h, 'run-criteria', { settings: { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' },
    focus: 'decision' }, '연간 4500 M/M이 필요하고 추가 인건비는 30억까지로 비교해줘');
  assert.deepEqual(h.calls.at(-1).body.constraints, { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' });
  assert.equal(h.app.workspace.focus, 'decision');
  assert.equal(h.app.workspace.draft.constraints.requiredAnnualManMonths, '4500');
  assert.equal(h.app.workspace.draft.constraints.maxAdditionalCostWon, '300000');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' }));
  await finishPreviewChat(h, 'run-criteria-followup', { scenarioUpdates: [{ id: first.id,
    events: [{ type: 'HIRE', count: 150, month: 8 }] }], focus: 'drivers', selectedMonth: 8 }, '첫 번째 안은 8월에 150명 채용으로 바꾸고 그달 원인을 보여줘');
  const chat = h.calls.filter(call => call.path.endsWith('/chat')).at(-1).body.workforceContext;
  assert.deepEqual(chat.draft.constraints, { requiredAnnualManMonths: '4500', maxAdditionalCostWon: '300000' });
  assert.equal(chat.selectedMonth, 0);
  assert.equal(JSON.stringify(chat).includes('costBreakdown'), false);
  assert.equal(JSON.stringify(chat).includes('profitComparison'), false);
  assert.deepEqual(h.calls.at(-1).body.constraints, { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '3000000000' });
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].events, [{ type: 'HIRE', count: 150, month: 8 }]);
  assert.equal(h.app.workspace.focus, 'drivers');
  assert.equal(h.app.workspace.selectedMonth, 8);
  h.reply('/api/workforce/simulate', linkedSimulationResult());
  await finishPreviewChat(h, 'run-criteria-clear', { settings: { requiredAnnualManMonths: null, maxAdditionalCostWon: null } }, '판단 기준 두 개를 해제해줘');
  assert.equal(Object.hasOwn(h.calls.at(-1).body, 'constraints'), false);
  assert.equal(h.calls.filter(call => call.path.endsWith('/chat')).at(-1).body.workforceContext.selectedMonth, 8);
});

test('잘못된 판단 기준은 이전 계산을 보존하고 계산 중 입력과 오래된 응답을 차단한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', linkedSimulationResult()); await h.app.calculateWorkforce();
  openInlineEditor(h, 'criteria');
  const before = JSON.stringify(h.app.workspace.draft), revision = h.app.workspace.revision;
  const result = h.app.workspace.result, calls = h.calls.length;
  for (const [field, value] of [['requiredAnnualManMonths', '-1'], ['requiredAnnualManMonths', '1.5'], ['maxAdditionalCostWon', '-1억']]) {
    await changeInlineField(h, field, value);
    assert.equal(JSON.stringify(h.app.workspace.draft), before);
    assert.equal(h.app.workspace.revision, revision);
    assert.equal(h.app.workspace.result, result);
    assert.ok(h.app.workspace.editor.error);
    assert.equal(h.calls.length, calls);
  }
  const pending = deferred(); h.reply('/api/workforce/simulate', pending.promise);
  await changeInlineField(h, 'requiredAnnualManMonths', '4500');
  assert.equal(h.app.state.busy, true);
  const submitted = h.calls.length;
  await changeInlineField(h, 'maxAdditionalCostWon', '30억');
  assert.equal(h.calls.length, submitted);
  assert.equal(h.app.workspace.draft.constraints.maxAdditionalCostWon ?? '', '');
  enter(h, 'requiredAnnualManMonths', '4800');
  pending.resolve(linkedSimulationResult()); await nextTurn();
  assert.equal(h.app.workspace.draft.constraints.requiredAnnualManMonths, '4800');
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.state.busy, false);
});

test('새 보드의 월과 시나리오 선택은 같은 서버 원인을 표시하고 연간 판단을 재계산하지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.reply('/api/workforce/simulate', decisionSimulationResult()); await h.app.calculateWorkforce();
  const result = h.app.workspace.result, calls = h.calls.length;
  assert.ok(h.document.getElementById('workforceDrivers'));
  assert.ok(h.document.getElementById('workforceDecision'));
  assert.equal(h.app.workspace.selectedMonth, 0);
  assert.equal(h.document.querySelectorAll('[data-cost-driver]').find(node => node.dataset.costDriver === 'hireCostWon').dataset.value, '4500000000');
  assert.equal(h.document.querySelectorAll('[data-workforce-decision-scenario]').length, 2);
  await clickWorkforceBoard(h, 'data-workforce-month', '7');
  assert.equal(h.app.workspace.selectedMonth, 7);
  assert.equal(h.document.querySelectorAll('[data-cost-driver]').find(node => node.dataset.costDriver === 'hireCostWon').dataset.value, '500000000');
  await clickWorkforceBoard(h, 'data-workforce-select-scenario', 'scenario-2');
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-2');
  assert.equal(h.app.workspace.selectedMonth, 7);
  assert.equal(h.document.querySelectorAll('[data-cost-driver]').find(node => node.dataset.costDriver === 'hireCostWon').dataset.value, '1000000000');
  openInlineEditor(h, 'drivers');
  assert.equal(h.app.workspace.focus, 'drivers');
  assert.ok(h.document.getElementById('workforceDrivers'));
  openInlineEditor(h, 'decision');
  assert.equal(h.app.workspace.focus, 'decision');
  assert.ok(h.document.getElementById('workforceDecision'));
  openInlineEditor(h, 'overview');
  await clickWorkforceBoard(h, 'data-workforce-month', '0');
  assert.equal(h.document.querySelectorAll('[data-cost-driver]').find(node => node.dataset.costDriver === 'hireCostWon').dataset.value, '6000000000');
  assert.equal(h.app.workspace.result, result);
  assert.equal(h.calls.length, calls);
});

test('선택월 적용 조건은 정확한 시나리오와 이벤트의 편집기를 열고 수정만 자동 계산한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  const first = h.app.workspace.draft.scenarios[0], second = h.app.workspace.draft.scenarios[1];
  second.events[0].count = '100';
  second.events.push({ id: 'second-hire-condition', type: 'HIRE', count: '100', month: '7', annualCostPerPersonWon: '' });
  second.payAdjustment = { month: '7', ratePercent: '0' };
  const response = decisionSimulationResult();
  response.inputs.scenarios[1].events = [{ type: 'HIRE', count: 100, month: 7 }, { type: 'HIRE', count: 100, month: 7 }];
  response.inputs.scenarios[1].payAdjustment = { month: 7, ratePercent: '0' };
  response.scenarios[1].months.filter(month => month.month >= 7).forEach(month => {
    month.activeEvents = [{ eventIndex: 0, type: 'HIRE', count: 100, month: 7 }, { eventIndex: 1, type: 'HIRE', count: 100, month: 7 }];
    month.activePayAdjustment = { month: 7, ratePercent: '0' };
  });
  h.reply('/api/workforce/simulate', response); await h.app.calculateWorkforce();
  const originalFirst = JSON.stringify(first), calls = h.calls.length;
  await clickWorkforceBoard(h, 'data-workforce-select-scenario', second.id);
  await clickWorkforceBoard(h, 'data-workforce-month', '7');
  await clickWorkforceBoard(h, 'data-workforce-edit-setting', 'events', {
    'data-workforce-edit-scenario': second.id, 'data-workforce-edit-event-index': '1' });
  assert.equal(h.app.workspace.editor.scenarioId, second.id);
  assert.equal(h.app.workspace.editor.eventId, 'second-hire-condition');
  assert.equal(h.app.workspace.editor.values.count, '100');
  assert.equal(h.app.workspace.selectedMonth, 7);
  assert.equal(h.calls.length, calls);
  h.reply('/api/workforce/simulate', response); await changeInlineField(h, 'count', '120');
  assert.deepEqual(h.calls.at(-1).body.scenarios[1].events, [
    { type: 'HIRE', count: 100, month: 7 }, { type: 'HIRE', count: 120, month: 7 }]);
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[0]), originalFirst);
  assert.equal(h.app.workspace.profitScenarioId, second.id);
  await clickWorkforceBoard(h, 'data-workforce-edit-setting', 'pay-rate', { 'data-workforce-edit-scenario': second.id });
  assert.equal(h.app.workspace.editor.scenarioId, second.id);
  assert.equal(h.app.workspace.editor.key, 'pay-rate');
  assert.equal(h.app.workspace.editor.values.ratePercent, '0');
  h.reply('/api/workforce/simulate', response); await changeInlineField(h, 'ratePercent', '3');
  assert.deepEqual(h.calls.at(-1).body.scenarios[1].payAdjustment, { month: 7, ratePercent: '3' });
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
});

test('다른 운영 기준으로 돌아온 결과는 표시하지 않고 범위나 연도를 바꾸면 이전 기준을 비운다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '0');
  for (const overrides of [{ requiredAnnualManMonths: 4600 }, { maxAdditionalCostWon: '1' }, { year: 2027 }, { period: 'MONTH' }]) {
    const response = constrainedSimulationResult({ requiredAnnualManMonths: 4500, maxAdditionalCostWon: '0' });
    Object.assign(response.constraints, overrides);
    h.reply('/api/workforce/simulate', response); await h.app.calculateWorkforce();
    assert.equal(h.app.workspace.result, null);
    assert.match(h.app.workspace.error, /운영 기준/);
  }
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ requiredAnnualManMonths: 4500, maxAdditionalCostWon: '0' }));
  await h.app.calculateWorkforce(); assert.ok(h.app.workspace.result);
  const calls = h.calls.length;
  changeProfitTarget(h, 'company');
  assert.equal(h.app.workspace.draft.constraints, undefined);
  assert.equal(h.app.workspace.result, null);
  enter(h, 'requiredAnnualManMonths', '4800'); enter(h, 'maxAdditionalCostWon', '500000');
  enter(h, 'year', '2027');
  assert.equal(h.app.workspace.draft.constraints, undefined);
  assert.equal(h.calls.length, calls);
});

test('숫자 없는 인력 화면은 두 시작 방법을 제공하고 직접 입력으로 첫 보고서를 계산한다', async () => {
  const h = harness(); h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await finishWorkspaceRun(h, null, 'mock', []); await nextTurn();
  const start = h.document.getElementById('workforceEntry');
  assert.ok(start);
  assert.equal(h.document.getElementById('workforceInputs').hidden, true);
  const beforeEntry = h.calls.length;
  await clickWorkforceBoard(h, 'data-workforce-entry', 'examples');
  assert.equal(h.document.body.dataset.workspaceSurface, 'chat');
  assert.equal(h.document.getElementById('workforceQuestionSequence').open, true);
  await clickWorkforceBoard(h, 'data-workforce-entry', 'manual');
  assert.equal(h.document.body.dataset.workspaceSurface, 'dashboard');
  assert.equal(h.document.getElementById('workforceInputs').hidden, false);
  assert.equal(h.document.getElementById('workforceInputs').open, true);
  assert.equal(h.document.activeElement, h.document.getElementById('workforceBasis'));
  assert.equal(h.calls.length, beforeEntry);
  assert.equal(h.app.workspace.draft.scenarios.length, 1);
  const first = h.app.workspace.draft.scenarios[0];
  assert.equal(first.events[0].count, '');
  assert.equal(first.events[0].month, '');
  assert.equal(h.app.workspace.result, null);
  const calls = h.calls.length;
  await chooseComposer(h, 'hire', 'count', '100');
  await chooseComposer(h, null, 'month', '4');
  assert.equal(h.calls.length, calls);
  const response = mockSimulationResult();
  response.scenarios = response.scenarios.slice(0, 1);
  response.profitComparison.scenarios = response.profitComparison.scenarios.slice(0, 1);
  h.reply('/api/workforce/simulate', response);
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.equal(h.calls.at(-1).body.scenarios.length, 1);
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].events, [{ type: 'HIRE', count: 100, month: 4, hireType: 'GENERAL' }]);
  assert.deepEqual(h.calls.at(-1).body.baselineRef, { datasetId: 'workforce-demo-2026-v1', organizationId: null });
  assert.ok(h.app.workspace.result);
  assert.equal(h.app.workspace.error, '');
});

/**
 * 예시를 별도 가정으로 실행하고 이전 운영안·공유 초안·판정 화면을 복구하는지 검사한다.
 * Args: 없음. Returns: Promise<void>. Raises: AssertionError 예시 요청 또는 이전 상태 불일치.
 * Side Effects: 메모리 초안과 합성 결과만 바꾼다.
 */
test('예시 계산은 이전 급여 인상과 운영 조건을 가져오지 않고 내 조건으로 돌아갈 수 있다', async function workforceExampleKeepsOriginalScenario() {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const { workspace } = h.app;
  workspace.draft.scenarios[0].payAdjustment = { month: '1', ratePercent: '10' };
  workspace.draft.constraints = { requiredAnnualManMonths: '500', maxAdditionalCostWon: '300' };
  workspace.result = decisionSimulationResult();
  workspace.selectedMonth = 8;
  workspace.focus = workspace.chatFocus = 'drivers';
  h.app.renderDashboard(true);
  const original = { draft: workspace.draft, result: workspace.result, month: workspace.selectedMonth };
  const archiveCount = workspaceArchive.readWorkspaceRecords('business|1', h.storage).length;
  const before = h.calls.length;
  await clickWorkforceBoard(h, 'data-workforce-entry', 'examples');
  assert.equal(workspace.draft, original.draft);
  const exampleResult = receiptSimulationResult();
  exampleResult.inputs = { year: 2026, baselineHeadcount: 30, annualCostPerPersonWon: '60000000',
    scenarios: [{ id: 'scenario-1', name: '현행 유지안', events: [] }] };
  exampleResult.scenarios = [{ ...exampleResult.scenarios[0], name: '현행 유지안', annualCostWon: '1800000000',
    annualManMonths: 360, deltaManMonths: 0, deltaCostWon: '0', operatingProfitImpactWon: '0' }];
  delete exampleResult.profitComparison;
  h.reply('/api/workforce/simulate', exampleResult);
  await clickWorkforceBoard(h, 'data-workforce-example-step', '1');
  assert.deepEqual(h.calls.slice(before).map(call => call.path), ['/api/workforce/simulate']);
  assert.deepEqual(h.calls.at(-1).body, { year: 2026, baselineHeadcount: 30, annualCostPerPersonWon: '60000000',
    scenarios: [{ id: 'scenario-1', name: '현행 유지안', events: [] }] });
  assert.equal(workspace.result, exampleResult);
  assert.equal(h.document.body.dataset.workspaceSurface, 'dashboard');
  assert.match(h.document.getElementById('dashboardView').innerHTML, /내 조건으로 돌아가기/);
  assert.equal(workspaceArchive.readWorkspaceRecords('business|1', h.storage).length, archiveCount);
  await clickWorkforceBoard(h, 'data-workforce-entry', 'manual');
  assert.equal(workspace.draft, original.draft);
  assert.equal(workspace.result, original.result);
  assert.equal(workspace.selectedMonth, original.month);
  assert.equal(workspace.focus, 'drivers');
  assert.equal(h.document.getElementById('workforceQuestionSequence'), null);
  assert.equal(h.calls.length, before + 1);
});

test('시나리오 카드와 값 칩은 초안으로만 선택하고 적용할 때 같은 보고서를 계산한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  enter(h, 'requiredAnnualManMonths', '4500'); enter(h, 'maxAdditionalCostWon', '500000');
  h.reply('/api/workforce/simulate', decisionSimulationResult()); await h.app.calculateWorkforce();
  const draft = JSON.stringify(h.app.workspace.draft), result = h.app.workspace.result, calls = h.calls.length;
  await chooseComposer(h, 'hire', 'count', '200');
  await chooseComposer(h, null, 'month', '8');
  const applyButton = h.document.querySelector('[data-workforce-compose-apply]');
  const countInput = enterComposerField(h, 'count', '200');
  h.document.emit('change', countInput);
  assert.equal(h.document.querySelector('[data-workforce-compose-apply]'), applyButton);
  assert.ok(h.document.querySelectorAll('[data-workforce-compose-field]').includes(countInput));
  assert.equal(h.app.workspace.composerEditor.values.count, '200');
  assert.equal(h.app.workspace.composerEditor.values.month, '8');
  assert.equal(JSON.stringify(h.app.workspace.draft), draft);
  assert.equal(h.app.workspace.result, result);
  assert.equal(h.calls.length, calls);
  h.reply('/api/workforce/simulate', decisionSimulationResult());
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  const body = h.calls.at(-1).body;
  assert.equal(h.calls.length, calls + 1);
  assert.equal(h.calls.at(-1).path, '/api/workforce/simulate');
  assert.deepEqual(body.scenarios[0].events, [{ type: 'HIRE', count: 200, month: 8, hireType: 'GENERAL' }]);
  assert.deepEqual(body.scenarios[1].events, [{ type: 'HIRE', count: 200, month: 7 }]);
  assert.deepEqual(body.constraints, { requiredAnnualManMonths: 4500, maxAdditionalCostWon: '5000000000' });
  assert.equal(body.baselineHeadcount, 300);
  assert.equal(body.annualCostPerPersonWon, '60000000');
  assert.ok(h.app.workspace.result);
  assert.equal(h.calls.some(call => call.path.endsWith('/chat')), false);
});

test('선택한 입퇴사만 고치고 다른 이벤트와 운영안·인건비 조정은 보존한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  const first = h.app.workspace.draft.scenarios[0], second = h.app.workspace.draft.scenarios[1];
  first.events.push({ id: 'hire-later', type: 'HIRE', count: '50', month: '10', annualCostPerPersonWon: '7000' });
  first.payAdjustment = { month: '7', ratePercent: '3' };
  const other = JSON.stringify(second);
  h.app.renderDashboard(true);
  await chooseComposer(h, 'hire');
  await selectInlineChoice(h, 'data-workforce-compose-event', 'hire-later');
  assert.equal(h.app.workspace.composerEditor.eventId, 'hire-later');
  enterComposerField(h, 'count', '120');
  h.reply('/api/workforce/simulate', simulationResult());
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  const body = h.calls.at(-1).body;
  assert.deepEqual(body.scenarios[0].events, [
    { type: 'HIRE', count: 100, month: 4 },
    { type: 'HIRE', count: 120, month: 10, annualCostPerPersonWon: '70000000', hireType: 'GENERAL' }
  ]);
  assert.deepEqual(body.scenarios[0].payAdjustment, { month: 7, ratePercent: '3' });
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[1]), other);
  await chooseComposer(h, 'exit', 'count', '50');
  await chooseComposer(h, null, 'month', '9');
  assert.equal(h.app.workspace.composerEditor.eventId, '');
  h.reply('/api/workforce/simulate', simulationResult());
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].events, [
    ...body.scenarios[0].events, { type: 'EXIT', count: 50, month: 9 }
  ]);
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].payAdjustment, body.scenarios[0].payAdjustment);
});

test('현행 유지 카드는 적용 전 조건을 보존하고 적용 후 해당 운영안의 가정만 비운다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.app.workspace.draft.scenarios[0].payAdjustment = { month: '7', ratePercent: '5' };
  enter(h, 'maxAdditionalCostWon', '0');
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '0' })); await h.app.calculateWorkforce();
  const original = JSON.stringify(h.app.workspace.draft), other = JSON.stringify(h.app.workspace.draft.scenarios[1]);
  const calls = h.calls.length;
  await chooseComposer(h, 'keep');
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.calls.length, calls);
  h.reply('/api/workforce/simulate', constrainedSimulationResult({ maxAdditionalCostWon: '0' }));
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].events, []);
  assert.equal(Object.hasOwn(h.calls.at(-1).body.scenarios[0], 'payAdjustment'), false);
  assert.deepEqual(h.calls.at(-1).body.constraints, { maxAdditionalCostWon: '0' });
  assert.equal(JSON.stringify(h.app.workspace.draft.scenarios[1]), other);
  assert.equal(h.app.workspace.draft.baselineHeadcount, '300');
});

test('결측과 잘못된 값은 적용하지 않고 0퍼센트 인건비 조정은 명시한 조건으로 전달한다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', simulationResult()); await h.app.calculateWorkforce();
  const original = JSON.stringify(h.app.workspace.draft), result = h.app.workspace.result, calls = h.calls.length;
  await chooseComposer(h, 'hire');
  for (const value of ['', '0', '-1', '1.5', '1000001']) {
    enterComposerField(h, 'count', value);
    await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
    assert.equal(JSON.stringify(h.app.workspace.draft), original);
    assert.equal(h.app.workspace.result, result);
    assert.ok(h.app.workspace.composerEditor.error || h.document.querySelector('[data-workforce-compose-apply]').disabled);
    assert.equal(h.calls.length, calls);
  }
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  await chooseComposer(h, 'pay', 'ratePercent', '0');
  assert.equal(h.app.workspace.composerEditor.values.month, '');
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.calls.length, calls);
  await chooseComposer(h, null, 'month', '10');
  h.reply('/api/workforce/simulate', simulationResult());
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].payAdjustment, { month: 10, ratePercent: '0' });
  assert.deepEqual(h.calls.at(-1).body.scenarios[0].events, [{ type: 'HIRE', count: 100, month: 4 }]);
});

test('운영안·방향 전환은 미적용 입력을 보존하고 명시적으로 취소한 뒤 저장된 조건을 읽는다', async () => {
  const h = harness(); h.reply('/api/workforce/baselines?year=2026', mockBaselineCatalog());
  await finishWorkspaceRun(h, null, 'mock'); await nextTurn();
  enter(h, 'month', '4', 0); enter(h, 'month', '7', 1);
  const original = JSON.stringify(h.app.workspace.draft), calls = h.calls.length;
  await chooseComposer(h, 'hire', 'count', '50');
  const editor = h.app.workspace.composerEditor;
  await clickWorkforceBoard(h, 'data-workforce-compose-scenario', 'scenario-2');
  await chooseComposer(h, 'exit');
  assert.equal(h.app.workspace.profitScenarioId, 'scenario-1');
  assert.equal(h.app.workspace.composerMode, 'hire');
  assert.equal(h.app.workspace.composerEditor, editor);
  assert.equal(h.app.workspace.composerEditor.values.count, '50');
  assert.match(h.document.getElementById('toast').textContent, /편집 취소 후 전환/);
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.calls.length, calls);
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  assert.equal(h.app.workspace.composerEditor, null);
  await clickWorkforceBoard(h, 'data-workforce-compose-scenario', 'scenario-2');
  await chooseComposer(h, 'hire');
  assert.equal(h.app.workspace.composerEditor.values.count, '200');
  await clickWorkforceBoard(h, 'data-workforce-compose-scenario', 'scenario-1');
  await chooseComposer(h, 'hire');
  assert.equal(h.app.workspace.composerEditor.values.count, '100');
  assert.equal(JSON.stringify(h.app.workspace.draft), original);
  assert.equal(h.calls.length, calls);
  await chooseComposer(h, null, 'count', '200');
  h.reply('/api/workforce/simulate', mockSimulationResult());
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  const body = h.calls.at(-1).body;
  assert.deepEqual(body.baselineRef, { datasetId: 'workforce-demo-2026-v1', organizationId: null });
  assert.deepEqual(body.comparison, { masterId: '35', organizationId: null });
  assert.equal(Object.hasOwn(body, 'baselineHeadcount'), false);
  assert.equal(h.app.workspace.draft.baselineMode, 'mock');
});

test('시나리오 적용 계산 중 재편집을 막고 다른 기준의 늦은 응답을 표시하지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  h.reply('/api/workforce/simulate', simulationResult()); await h.app.calculateWorkforce();
  await chooseComposer(h, 'hire', 'count', '200');
  const pending = deferred(); h.reply('/api/workforce/simulate', pending.promise);
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.equal(h.app.state.busy, true);
  const calls = h.calls.length, saved = JSON.stringify(h.app.workspace.draft);
  assert.ok(h.document.querySelectorAll('[data-workforce-compose-mode]').every(node => node.disabled));
  await chooseComposer(h, 'exit');
  assert.equal(JSON.stringify(h.app.workspace.draft), saved);
  assert.equal(h.calls.length, calls);
  enter(h, 'year', '2027');
  pending.resolve(simulationResult()); await nextTurn();
  assert.equal(h.app.workspace.result, null);
  assert.equal(h.app.workspace.draft.year, '2027');
  assert.equal(h.app.state.busy, false);
});

test('시나리오 선택 적용값은 다음 자연어 요청에 이어지고 이전 스냅샷은 새 초안을 덮지 않는다', async () => {
  const h = harness(); await finishWorkspaceRun(h); fillAssumptions(h);
  await chooseComposer(h, 'hire', 'count', '200');
  await chooseComposer(h, null, 'month', '8');
  h.reply('/api/workforce/simulate', simulationResult());
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  await chooseComposer(h, 'hire', 'count', '50');
  const stale = h.app.workspace.composerEditor;
  await clickWorkforceBoard(h, 'data-workforce-compose-cancel', '');
  await finishPreviewChat(h, 'run-after-composer', { scenarioUpdates: [{ id: 'scenario-1', events: [{ type: 'HIRE', count: 150, month: 9 }] }],
    focus: 'drivers', autoCalculate: false }, '첫 번째 안을 9월 150명으로 바꿔줘');
  const context = h.calls.findLast(call => call.path.endsWith('/chat')).body.workforceContext;
  assert.equal(context.draft.scenarios[0].events[0].count, '200');
  assert.equal(context.draft.scenarios[0].events[0].month, '8');
  const current = JSON.stringify(h.app.workspace.draft), calls = h.calls.length;
  h.app.workspace.composerEditor = stale;
  h.app.workspace.composerMode = 'hire';
  h.app.renderDashboard(true);
  await clickWorkforceBoard(h, 'data-workforce-compose-apply', 'true');
  assert.equal(JSON.stringify(h.app.workspace.draft), current);
  assert.equal(h.calls.length, calls);
  assert.equal(h.app.workspace.draft.scenarios[0].events[0].count, '150');
  h.app.clearAnalysisSession();
  assert.equal(h.app.workspace.composerEditor, null);
  assert.equal(h.app.workspace.composerMode, 'choose');
});
