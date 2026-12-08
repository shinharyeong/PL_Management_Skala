import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { formatCompactNumber } from './display-numbers.js';
import { monthlyTimelineMarkup } from './monthly-timeline.js';
import { pnlDecision, pnlMoneyState } from './pnl-decision.js';

const RELATIONS = Object.freeze([
  { id: 'organizations', title: '조직', edge: '조직별 구성', icon: 'organization' },
  { id: 'gap', title: '계획 차이', edge: '계획과 비교', icon: 'difference' },
  { id: 'explanations', title: '수락 소명', edge: '소명으로 확인', icon: 'document' },
  { id: 'workforce', title: '인력 가정', edge: '비용 가정', icon: 'workforce' },
  { id: 'workflow', title: '업무 요청', edge: '소명 · 재제출 요청', icon: 'workflow' }
]);

/**
 * 화면 관계를 구분하는 장식용 선 아이콘을 만든다.
 * Args: name(내부 아이콘 식별자). Returns: 접근성 읽기에서 제외한 SVG.
 * Raises: 없음. Side Effects: 없음. 외부 이미지·스크립트 요청 없음.
 */
function relationIcon(name) {
  const paths = {
    organization: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M5 16v-4h14v4"/>',
    difference: '<path d="M5 4v16M19 4v16M2 8h6M16 16h6M9 8h6M9 16h6"/><circle cx="12" cy="12" r="2"/>',
    document: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h5"/>',
    workforce: '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M18 14a5 5 0 0 1 4 5v2"/>',
    workflow: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="m8 9 2 2 4-4M8 16h8"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.document}</svg>`;
}

/**
 * 선택 기준과 일치하는 월간 응답만 관계 화면의 자료로 읽는다.
 * Args: basis(선택 확정본), snapshot(대시보드 응답), status(조회 상태).
 * Returns: 같은 ID·연도·월의 사용 가능한 월간 응답 또는 null.
 * Raises: 없음. Side Effects: 없음. 다른 마스터의 자료를 연결하지 않는다.
 */
function currentMonthly(basis, snapshot, status) {
  return status === 'ready' && basis && /^[1-9]\d*$/.test(String(basis.id))
    && Number.isSafeInteger(basis.year) && Number.isInteger(basis.month) && basis.month >= 1 && basis.month <= 12
    && snapshot?.basis && String(basis.id) === String(snapshot.basis.id)
    && basis.year === snapshot.basis.year && basis.month === snapshot.basis.month
    && snapshot.monthly?.status === 'AVAILABLE' ? snapshot.monthly : null;
}

/**
 * 승인 계획이 현재 월에 대응하고 일부 또는 전체 비교값을 제공하는지 확인한다.
 * Args: monthly(월간 응답), basis(선택 확정본). Returns: 같은 월의 계획 기간 여부.
 * Raises: 없음. Side Effects: 없음. 계획·차이 값을 산출하거나 다른 기간을 대체하지 않는다.
 */
function matchingPlan(monthly, basis) {
  const plan = monthly?.planSource;
  return Boolean(basis && plan && ['AVAILABLE', 'PARTIAL'].includes(plan.status) && plan.year === basis.year
    && plan.fromMonth === basis.month && plan.toMonth === basis.month);
}

/**
 * 식별자가 중복되지 않는 조직 목록을 서버 순서 그대로 읽는다.
 * Args: monthly(현재 월간 응답). Returns: 유효한 조직 행 배열 또는 빈 배열.
 * Raises: 없음. Side Effects: 없음. 순위·금액·조직 순서를 재산정하지 않는다.
 */
function organizationRows(monthly) {
  const rows = monthly?.organizations;
  if (!Array.isArray(rows)) return [];
  const ids = new Set();
  if (!rows.every(row => {
    const id = row?.organization?.id;
    if (typeof id !== 'string' || !/^[1-9]\d*$/.test(id) || ids.has(id)
      || typeof row.organization.name !== 'string' || !row.organization.name.trim()) return false;
    ids.add(id); return true;
  })) return [];
  return rows;
}

/**
 * 금액의 읽기 쉬운 단위와 정확한 원값을 함께 표시한다.
 * Args: value(서버 원 문자열), signed(증감 부호 여부). Returns: 금액 HTML 또는 미확인 대시.
 * Raises: 없음. Side Effects: 없음. 금액 합계·차이·비율을 계산하지 않는다.
 */
function amount(value, signed = false) {
  if (exactWon(value) === '—') return '<span class="pnl-home-missing">—</span>';
  const digits = value.replace(/^-/, '').split('.')[0].replace(/^0+/, '').length;
  const options = digits >= 9 ? { unit: '억 원', scale: 8, signed } : digits >= 5 ? { unit: '만 원', scale: 4, signed } : { unit: '원', signed };
  return `<span title="${esc(exactWon(value, signed))}원" data-pnl-amount="${esc(value)}">${esc(formatCompactNumber(value, options))}</span>`;
}

/**
 * 조회한 비음수 정수 건수를 표시하고 미확인을 영으로 바꾸지 않는다.
 * Args: value(건수), unit(단위). Returns: 일반 문자열.
 * Raises: 없음. Side Effects: 없음. 건수를 새로 집계하지 않는다.
 */
function count(value, unit = '건') {
  return Number.isSafeInteger(value) && value >= 0 ? `${value.toLocaleString('ko-KR')}${unit}` : '미확인';
}

/**
 * 선택 맥락을 바로 분석하거나 기존 상세 화면으로 이어 주는 동작을 만든다.
 * Args: relation(허용된 관계), label(즉시 분석 버튼명), busy(잠금), open(허용 상세 화면 또는 생략).
 * Returns: 기존 앱이 처리할 버튼 HTML. Raises: 없음.
 * Side Effects: 없음. 질문·화면 이동·업무 실행을 직접 수행하지 않는다.
 */
function actions(relation, label, busy, open = '') {
  return `<div class="pnl-home-actions"><button type="button" class="pnl-home-ask" data-pnl-ask="${relation}"${busy ? ' disabled' : ''}>${esc(label)}</button>${open ? `<button type="button" class="pnl-home-open" data-pnl-open="${open}"${busy ? ' disabled' : ''}>${open === 'workforce' ? '시뮬레이션 열기' : '상세 보기'}</button>` : ''}</div>`;
}

/**
 * 관계도 조직 노드에 계획 차이와 수락 소명 조회 상태를 서로 구분해 표시한다.
 * Args: row(서버 조직 행), planValid(같은 기준월 계획 여부), scope(소명 조회 범위).
 * Returns: 부호 상태·계획 라벨·소명 라벨. 없는 값이나 원문 연결을 추정하지 않는다.
 * Raises: 없음. Side Effects: 없음. 서버 금액·순위·건수를 재계산하지 않는다.
 */
function organizationStatus(row, planValid, scope) {
  const tone = planValid ? pnlMoneyState(row.gapWon) : 'missing';
  const plan = { negative: '계획 미달', positive: '계획 상회', zero: '계획 일치', missing: '계획 미확인' }[tone];
  const explanation = scope?.status !== 'AVAILABLE' || scope.caseCoverage === 'UNAVAILABLE' || row.caseCoverage === 'UNAVAILABLE'
    || !['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE'].includes(row.explanationStatus)
    ? '소명 미확인' : row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '범위 내 소명 없음'
      : Number.isSafeInteger(row.acceptedCount) && row.acceptedCount > 0 ? `수락 ${count(row.acceptedCount)}` : '소명 연결 확인';
  return { tone, plan, explanation };
}

/**
 * 전사 월간 영업이익과 연결된 업무 개체를 고정된 의미 관계로 표시한다.
 * Args: monthly(현재 월간 자료), basis(선택 월), rows(조직 목록), relation(선택 관계), busy(잠금), ready(자료 확인), organizationId(선택 조직).
 * Returns: 실제 조회와 비용 가정을 구분한 공간형 관계 캔버스 HTML.
 * Raises: 없음. Side Effects: 없음. 연결선은 업무 관계이며 인과관계·영향 크기를 추정하지 않는다.
 */
function relationMap(monthly, basis, rows, relation, busy, ready, organizationId, role) {
  const actual = monthly?.total?.op ?? monthly?.kpis?.find(item => item.key === 'OP')?.actual;
  const planValid = matchingPlan(monthly, basis), scope = monthly?.explanationScope;
  const notes = {
    organizations: ready ? Array.isArray(monthly?.organizations) && rows.length === monthly.organizations.length ? `${rows.length.toLocaleString('ko-KR')}개 조직` : '조직 미확인' : '조회 전',
    gap: planValid ? monthly.planSource.status === 'PARTIAL' ? '일부 계획 제공' : '월간 계획 대비' : '계획 미확인',
    explanations: scope?.status === 'AVAILABLE' ? count(scope.acceptedCount) : '조회 미확인',
    workforce: '인건비 시뮬레이션',
    workflow: '소명 요청 · 재제출'
  };
  const organizationNodes = rows.map((row, index) => {
    const angle = (90 + index * 360 / Math.max(rows.length, 1)) * Math.PI / 180;
    return { row, x: 30 + 23 * Math.cos(angle), y: 50 + 38 * Math.sin(angle) };
  });
  return `<section class="pnl-relation-map" data-pnl-scene="spatial" data-pnl-active="${relation}" data-pnl-selected-organization="${esc(organizationId)}" aria-label="전사 손익과 연결된 업무">
    <div class="pnl-spatial-world${rows.length > 12 ? ' is-many-organizations' : ''}" style="--scene-width:${Math.max(900, rows.length * 90)}px;--scene-height:${Math.max(740, rows.length * 65)}px">
      <div class="pnl-network-halo" aria-hidden="true"></div>
      <svg class="pnl-relation-lines" viewBox="0 0 1000 640" preserveAspectRatio="none" aria-hidden="true"><path data-pnl-edge="organizations" d="M690 307L300 320"/><path data-pnl-edge="gap" d="M690 307L820 115"/><path data-pnl-edge="explanations" d="M690 307L900 339"/><path class="is-assumption" data-pnl-edge="workforce" d="M690 307L790 538"/><path data-pnl-edge="workflow" d="M690 307L600 51"${role === 'EXECUTIVE' ? ' style="display:none"' : ''}/>${organizationNodes.map(({ row, x, y }) => `<path class="pnl-organization-edge${row.organization.id === organizationId ? ' is-selected' : ''}" data-pnl-edge="organization" d="M300 320L${(x * 10).toFixed(2)} ${(y * 6.4).toFixed(2)}"/>`).join('')}</svg>
      <div class="pnl-core-zone">
        <button type="button" class="pnl-core-node" data-pnl-relation="company" aria-pressed="${relation === 'company'}"${busy ? ' disabled' : ''}><span class="pnl-core-dot" aria-hidden="true"></span><span class="pnl-core-title">전사 손익</span><strong>${amount(actual)}</strong><small>${basis?.month ? `${esc(basis.month)}월` : '전사'} 영업이익</small><span class="pnl-core-open">월별 손익 보기 <span aria-hidden="true">↗</span></span></button>
      </div>
      <div class="pnl-relation-nodes">${RELATIONS.filter(item => role !== 'EXECUTIVE' || item.id !== 'workflow').map(item => `<div class="pnl-relation-branch is-${item.id}"><span class="pnl-edge-label">${item.edge}</span><button type="button" data-pnl-relation="${item.id}" class="pnl-relation-node" aria-pressed="${relation === item.id}"${busy ? ' disabled' : ''}><span class="pnl-node-icon">${relationIcon(item.icon)}</span><span><strong>${item.title}</strong><small>${esc(notes[item.id])}</small></span>${item.id === 'workforce' ? '<span class="pnl-assumption-mark">가정</span>' : ''}</button></div>`).join('')}</div>
      <div class="pnl-organization-nodes" aria-label="연결된 조직">${organizationNodes.map(({ row, x, y }) => {
        const status = organizationStatus(row, planValid, scope);
        return `<button type="button" class="pnl-organization-node" data-pnl-organization="${esc(row.organization.id)}" data-pnl-plan-state="${status.tone}" aria-pressed="${row.organization.id === organizationId}" aria-label="${esc(row.organization.name)} · ${status.plan} · ${esc(status.explanation)}" style="--node-x:${x.toFixed(2)}%;--node-y:${y.toFixed(2)}%"${busy ? ' disabled' : ''}><span class="pnl-organization-dot" aria-hidden="true"></span><span>${esc(row.organization.name)}</span><small class="pnl-organization-status"><b>${status.plan}</b><span>${esc(status.explanation)}</span></small></button>`;
      }).join('')}</div>
    </div>
    <div class="pnl-scene-footer"><div class="pnl-scene-legend"><span><i></i>업무 연결</span><span><i class="is-assumption"></i>비용 가정</span><span class="pnl-scene-scope">소명: 임계값 초과 항목</span></div><button type="button" class="pnl-network-control" data-pnl-open="control"${busy ? ' disabled' : ''}>손익 관제 <span aria-hidden="true">↗</span></button></div>
  </section>`;
}

/**
 * 선택한 조직의 독립된 계획·손익 상태와 다음 질문을 표시한다.
 * Args: row(선택 조직), planValid(동일 월 계획 여부), busy(잠금).
 * Returns: 조직 상세 요약 HTML. Raises: 없음.
 * Side Effects: 없음. 값·순위·상태를 재계산하지 않는다.
 */
function selectedOrganization(row, planValid, busy) {
  if (!row) return '';
  const decision = pnlDecision({ actualWon: row.actualWon, gapWon: row.gapWon, planAvailable: planValid, organization: true });
  const state = { negative: '영업손실', positive: '영업이익', zero: '영업이익 0', missing: '실적 미확인' }[decision.profit];
  return `<section class="pnl-selected-organization" aria-label="선택 조직 손익"><header><span>선택 조직</span><strong>${esc(row.organization.name)}</strong><span class="pnl-selected-profit" data-state="${decision.profit}">${state}</span></header>${actions('organizations', '조직 분석', busy, 'organizations')}</section>`;
}

/**
 * 서버 순서와 원금액을 유지한 조직 선택 표를 표시한다.
 * Args: rows(조직 행), planValid(동일 월 계획), selectedId(선택 조직), busy(잠금).
 * Returns: 가로 스크롤 가능한 선택 표 HTML. Raises: 없음.
 * Side Effects: 없음. 조직 순위나 차이를 클라이언트에서 만들지 않는다.
 */

// Display-only decimal shift using integer strings; original won remains available on focus.
function tableAmount(value, signed = false) {
  if (exactWon(value) === '—') return '<span class="pnl-home-missing">—</span>';
  const raw = value.replace(/^-/, '').split('.')[0];
  const cents = BigInt(raw) / 1000000n;
  const whole = String(cents / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = value.startsWith('-') ? '−' : signed && BigInt(raw) > 0n ? '+' : '';
  const formatted = cents === 0n && /[1-9]/.test(value) ? `${sign}0.01 미만` : `${sign}${whole}.${String(cents % 100n).padStart(2, '0')}`;
  return `<span tabindex="0" title="${esc(exactWon(value, signed))}원" aria-label="${esc(exactWon(value, signed))}원" data-pnl-amount="${esc(value)}">${formatted}</span>`;
}

function organizationTable(rows, planValid, selectedId, busy) {
  if (!rows.length) return '<p class="pnl-home-empty">이 기준월의 조직별 손익을 확인할 수 없습니다.</p>';
  return `<div class="pnl-home-table-scroll" role="region" tabindex="0" aria-label="기준월 조직별 손익"><table class="pnl-home-table"><caption>단위 억원</caption><thead><tr><th scope="col">조직</th><th scope="col">계획</th><th scope="col">실적</th><th scope="col">차이</th><th scope="col">수락 소명</th></tr></thead><tbody>${rows.map(row => `<tr${row.organization.id === selectedId ? ' class="is-selected"' : ''}><th scope="row"><button type="button" data-pnl-organization="${esc(row.organization.id)}" aria-pressed="${row.organization.id === selectedId}"${busy ? ' disabled' : ''}>${esc(row.organization.name)}</button></th><td>${tableAmount(planValid ? row.planWon : null)}</td><td>${tableAmount(row.actualWon)}</td><td class="${typeof row.gapWon === 'string' && row.gapWon.startsWith('-') ? 'is-negative' : ''}">${tableAmount(planValid ? row.gapWon : null, true)}</td><td>${['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE'].includes(row.explanationStatus) ? count(row.acceptedCount) : '미확인'}</td></tr>`).join('')}</tbody></table></div>`;
}

/**
 * 현재 월·조직·비교에서 수락된 소명 원문만 선택한다.
 * Args: rows(조직 목록), basis(현재 확정본), selectedId(선택 조직 또는 전사).
 * Returns: 조직을 붙인 수락 소명 배열. Raises: 없음.
 * Side Effects: 없음. 원문 수를 원천 수락 건수로 대체하거나 다른 범위로 확장하지 않는다.
 */
function acceptedCases(rows, basis, selectedId) {
  const cases = [];
  for (const row of rows) {
    if (selectedId && row.organization.id !== selectedId || row.explanationStatus !== 'AVAILABLE' || row.caseCoverage === 'UNAVAILABLE') continue;
    for (const item of Array.isArray(row.explanationCases) ? row.explanationCases : []) {
      if (item?.status !== 'ACCEPTED' || item.year !== basis?.year || item.month !== basis?.month
        || item.comparison !== 'ACTUAL_VS_PLAN' || typeof item.explanationId !== 'string' || !/^[1-9]\d*$/.test(item.explanationId)
        || typeof item.item !== 'string' || !item.item.trim()) continue;
      cases.push({ ...item, organization: row.organization, basisId: String(basis.id) });
    }
  }
  return cases;
}

/**
 * 수락이 확인된 모든 소명을 기간·항목 차액·원문 열기 동작과 함께 펼친다.
 * Args: items(acceptedCases가 검증한 소명 목록), busy(잠금).
 * Returns: 조회된 모든 원문의 줄바꿈을 보존한 카드 HTML. Raises: 없음.
 * Side Effects: 없음. 원문을 자르거나 요약하지 않으며 항목 차액을 전체 손익의 원인으로 해석하지 않는다.
 */
function explanationCards(items, busy) {
  return items.map(item => `<article class="pnl-home-case" data-pnl-explanation="${esc(item.explanationId)}"><header><div><span>${esc(item.organization.name)} · ${esc(item.year)}년 ${esc(item.month)}월</span><h4>${esc(item.item)}</h4></div><span class="pnl-accepted">수락 소명</span></header><dl class="pnl-case-facts"><div><dt>비교 분류</dt><dd>계획 대비 항목</dd></div><div><dt>항목 차액</dt><dd>${amount(item.gapWon, true)}</dd></div></dl><div class="pnl-case-reason"><span>소명 원문</span>${typeof item.reason === 'string' && item.reason.trim() ? `<blockquote>${esc(item.reason)}</blockquote>` : '<p class="pnl-case-unavailable">표시할 수락 원문이 없습니다.</p>'}</div><footer><span>${item.reasonTruncated ? '이전 조회의 일부 원문 · 상세에서 전체 확인' : '해당 항목의 수락 원문'}</span><button type="button" data-dashboard-topic="explanation-case" data-dashboard-organization="${esc(item.organization.id)}" data-dashboard-case="${esc(item.explanationId)}" data-dashboard-basis="${esc(item.basisId)}" data-dashboard-year="${esc(item.year)}" data-dashboard-month="${esc(item.month)}" data-dashboard-comparison="ACTUAL_VS_PLAN"${busy ? ' disabled' : ''}>상세 <span aria-hidden="true">↗</span></button></footer></article>`).join('');
}

/**
 * 원천 수락 건수와 실제 표시 원문을 구분하고 없음·조회 불가·부분 연결을 안내한다.
 * Args: items(검증한 수락 원문), available(조회 성공), knownCount(원천 수락 수), returnedCount(서버 반환 수), coverage(서버 연결 상태), busy(잠금), organization(조직 범위 여부).
 * Returns: 건수·전체 펼침 카드 또는 구분된 빈 상태 HTML. Raises: 없음.
 * Side Effects: 없음. 표시 원문 수는 원천 집계나 소명 기여율을 대신하지 않는다.
 */
function explanationCollection({ items, available, knownCount, returnedCount, coverage, busy, organization = false }) {
  const incomplete = coverage === 'PARTIAL' || Number.isSafeInteger(knownCount) && knownCount > items.length
    || Number.isSafeInteger(returnedCount) && returnedCount !== items.length;
  let title = '수락 원문 연결 미확인', message = '이 비교 건의 수락 원문 연결을 확인하지 못했습니다.';
  if (!available) {
    title = '소명 조회 불가'; message = organization ? '이 조직의 수락 소명을 조회하지 못했습니다.' : '이 기준월의 수락 소명을 조회하지 못했습니다.';
  } else if (knownCount === 0 && !items.length) {
    title = '수락 소명 없음'; message = organization ? '이 비교 건에 연결된 수락 소명이 없습니다.' : '조회 범위에 수락된 소명이 없습니다.';
  }
  return `<div class="pnl-case-collection"><div class="pnl-case-counts"><span>근거 <strong>${count(available ? knownCount : null)}</strong></span>${incomplete ? `<span>표시 원문 <strong>${count(available ? items.length : null)}</strong></span>` : ''}</div>${available && items.length ? `<div class="pnl-explanation-list">${explanationCards(items, busy)}</div>${incomplete ? '<p class="pnl-case-coverage-note" role="status">확인된 수락 원문을 모두 표시했습니다. 일부 소명 연결은 추가 확인이 필요합니다.</p>' : ''}` : `<div class="pnl-case-empty" role="status"><strong>${title}</strong><p>${message}</p></div>`}</div>`;
}

/**
 * 현재 조직의 금액·소명에서 확인할 업무와 같은 범위의 탐색 버튼을 제공한다.
 * Args: row(선택 조직), basis(선택 기준월), scope(소명 조회 범위), planValid(같은 월 계획), busy(잠금).
 * Returns: 금액을 중복 표시하지 않는 판단과 다음 확인 HTML.
 * Raises: 없음. Side Effects: 없음. 발송·재제출·원인 확정은 수행하지 않는다.
 */
function organizationDecision(row, basis, scope, planValid, busy, role) {
  if (!row) return '';
  const available = scope?.status === 'AVAILABLE' && scope.caseCoverage !== 'UNAVAILABLE' && row.caseCoverage !== 'UNAVAILABLE';
  const decision = pnlDecision({ actualWon: row.actualWon, gapWon: row.gapWon, planAvailable: planValid,
    organization: true, explanationStatus: available ? row.explanationStatus : 'UNAVAILABLE',
    matchedExplanations: available ? acceptedCases([row], basis, row.organization.id).length : 0,
    planSubmissionVerified: scope?.planSubmissionVerified ?? false });
  return `<section class="pnl-home-decision" aria-label="선택 조직 판단과 다음 확인"><div><span>다음 확인</span><strong>${esc(decision.title)}</strong><ul>${decision.checks.map(check => `<li>${esc(check)}</li>`).join('')}</ul></div>${role === 'EXECUTIVE' && decision.action === 'workflow' ? '' : `<button type="button" data-pnl-answer-action="${decision.action}" data-pnl-answer-basis="${esc(basis.id)}" data-pnl-answer-year="${esc(basis.year)}" data-pnl-answer-month="${esc(basis.month)}" data-pnl-answer-organization="${esc(row.organization.id)}"${busy ? ' disabled' : ''}>${esc(decision.actionLabel)} <span aria-hidden="true">↗</span></button>`}</section>`;
}

/**
 * 소명으로 확인한 범위와 전체 원인·계획본 연결의 미확인을 구분한다.
 * Args: basis(선택 기준월), scope(실제 소명 조회 범위).
 * Returns: 같은 월·계획 비교 연결과 확인 한계를 담은 짧은 HTML.
 * Raises: 없음. Side Effects: 없음. 설명 비율이나 계획 제출본 식별자를 만들지 않는다.
 */
function explanationCoverage(basis, scope) {
  return `<div class="pnl-explanation-coverage"><span>${esc(basis.year)}년 ${esc(basis.month)}월 · 같은 조직 · 계획 대비</span><span>${scope?.planSubmissionVerified === true ? '계획 제출본 연결 확인' : '계획 제출본 연결 미확인'}</span><p>항목별 소명입니다. 조직 영업이익 차이의 전체 원인·설명 비율은 확인되지 않았습니다.</p></div>`;
}

/**
 * 선택 조직의 같은 기준월 수락 소명을 손익 비교 아래에 연결한다.
 * Args: row(선택 조직 또는 null), basis(기준월), scope(소명 조회 범위), busy(잠금).
 * Returns: 원문 카드 또는 없음·조회 미확인 상태 HTML. Raises: 없음.
 * Side Effects: 없음. 다른 조직·기간·수락 전 소명은 연결하지 않는다.
 */
function relatedExplanations(row, basis, scope, busy) {
  if (!row) return '';
  const available = scope?.status === 'AVAILABLE' && scope.caseCoverage !== 'UNAVAILABLE' && row.caseCoverage !== 'UNAVAILABLE' && ['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE'].includes(row.explanationStatus);
  const items = available ? acceptedCases([row], basis, row.organization.id) : [];
  return `<section class="pnl-linked-explanations" data-pnl-linked-explanations="${esc(row.organization.id)}" aria-label="${esc(row.organization.name)} 관련 수락 소명"><div class="pnl-linked-heading"><h4>관련 수락 소명</h4><span>계획 차이 임계값 초과 항목</span></div>${explanationCollection({ items, available, knownCount: row.acceptedCount, returnedCount: row.returnedAcceptedCount, coverage: row.caseCoverage, busy, organization: true })}${explanationCoverage(basis, scope)}</section>`;
}

/**
 * 선택 관계에 필요한 근거와 기존 상세 동작만 펼친다.
 * Args: relation(선택 관계), monthly(동일 월 자료), basis(확정본), rows(조직), organizationId(선택 조직), busy(잠금), ready(조회 가능 여부).
 * Returns: 선택 관계의 패널 HTML 또는 기본 홈의 빈 문자열. 읽기 상세에만 집중 보기 진입을 제공한다.
 * Raises: 없음. Side Effects: 없음. 실제 원인·최적안·추가 숫자를 추정하지 않는다.
 */
function relationPanel(relation, monthly, basis, rows, organizationId, busy, ready, role) {
  if (relation === 'company') return '';
  const selected = organizationId ? rows.find(row => row.organization.id === organizationId) : null;
  const invalidSelection = Boolean(organizationId && !selected), locked = busy || !ready || invalidSelection;
  const planValid = matchingPlan(monthly, basis), scope = monthly?.explanationScope;
  const name = selected?.organization.name || '전사';
  const titles = { organizations: '조직별 손익', gap: '계획 대비 차이', explanations: '연결된 수락 소명', workforce: '인력과 영업이익', workflow: '업무 요청' };
  let body = '';
  if (invalidSelection) body = '<p class="pnl-home-empty">선택한 조직이 현재 기준에 없습니다. 조직을 다시 선택해 주세요.</p>';
  else if (relation === 'organizations') body = `${selectedOrganization(selected, planValid, locked)}${selected ? relatedExplanations(selected, basis, scope, locked) : ''}${organizationDecision(selected, basis, scope, planValid, locked, role)}${organizationTable(rows, planValid, organizationId, locked)}${selected ? '' : actions('organizations', '조직별 차이 분석', locked, 'organizations')}`;
  else if (relation === 'gap') {
    const worst = planValid ? rows.find(row => row.rank === 1 && typeof row.gapWon === 'string' && /^-\d+(?:\.\d+)?$/.test(row.gapWon) && /[1-9]/.test(row.gapWon)) : null;
    const target = selected || worst;
    body = `<div class="pnl-gap-focus"><span>${selected ? '선택 조직' : worst ? monthly.rankingStatus === 'COMPLETE' ? '가장 큰 계획 미달' : '비교 가능한 조직 중 가장 큰 미달' : '기준월 계획 비교'}</span><h4>${esc(target?.organization.name || '전사')}</h4><strong>${amount(planValid ? target?.gapWon ?? monthly?.total?.vsPlanAmount : null, true)}</strong><p>${planValid ? '실적 − 계획' : '같은 월의 승인 계획을 확인할 수 없습니다.'}</p></div>${target ? `<button type="button" class="pnl-gap-select" data-pnl-organization="${esc(target.organization.id)}"${locked ? ' disabled' : ''}>${esc(target.organization.name)} 연결 보기</button>` : ''}${target ? relatedExplanations(target, basis, scope, locked) : ''}${organizationDecision(target, basis, scope, planValid, locked, role)}${target ? organizationTable([target], planValid, target.organization.id, locked) : ''}${actions('gap', '차이 분석', locked, 'organizations')}`;
  } else if (relation === 'explanations') {
    const selectionUnavailable = selected && (selected.caseCoverage === 'UNAVAILABLE' || !['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE'].includes(selected.explanationStatus));
    const available = scope?.status === 'AVAILABLE' && scope.caseCoverage !== 'UNAVAILABLE' && !selectionUnavailable;
    const items = available ? acceptedCases(rows, basis, organizationId) : [];
    const partial = !selected && rows.some(row => ['PARTIAL', 'UNAVAILABLE'].includes(row.caseCoverage) || !['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE'].includes(row.explanationStatus));
    const knownCount = selected ? selectionUnavailable ? null : selected.acceptedCount : scope?.acceptedCount;
    body = `${selectedOrganization(selected, planValid, locked)}<p class="pnl-explanation-scope">${esc(name)} · 계획 차이 임계값 초과 항목</p>${explanationCollection({ items, available, knownCount, returnedCount: selected ? selected.returnedAcceptedCount : scope?.returnedAcceptedCount, coverage: selected ? selected.caseCoverage : scope?.caseCoverage, busy: locked })}${partial ? '<p class="pnl-case-coverage-note" role="status">일부 조직의 수락 소명을 확인하지 못했습니다.</p>' : ''}${basis ? explanationCoverage(basis, scope) : ''}${actions('explanations', '소명 확인', locked, 'explanations')}`;
  } else if (relation === 'workforce') {
    body = `<div class="pnl-workforce-connection"><div><span>확정 손익</span><strong>${esc(name)} 영업이익</strong></div><span class="pnl-assumption-bridge">비용 가정</span><div><span>목업 · 직접 입력</span><strong>채용 · 퇴직 · 인건비</strong></div></div><p class="pnl-home-note">인건비 증감만 같은 월의 영업이익에 대조합니다. 실적과 계획 원값은 유지됩니다.</p>${actions('workforce', '인력 비교', busy || !ready, 'workforce')}`;
  } else if (relation === 'workflow') {
    body = `<div id="pnlWorkflowSlot"></div>`;
  }
  const focusable = ['organizations', 'gap', 'explanations'].includes(relation);
  return `<section id="pnlRelationDetail" class="pnl-relation-detail" data-pnl-detail="${relation}"${focusable ? ` data-focus-panel="home-${relation}" data-focus-title="${esc(name)} · ${titles[relation]}"` : ''} tabindex="-1"><header class="pnl-detail-heading"><div><span>${basis?.month ? `${esc(basis.month)}월` : '선택월'} · ${esc(name)}</span><h3>${titles[relation]}</h3></div>${focusable ? `<button type="button" class="text-btn focus-panel-open" data-focus-open="home-${relation}" aria-label="${titles[relation]} 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button>` : ''}<button type="button" class="pnl-detail-close" data-pnl-overview${busy ? ' disabled' : ''}>관계도로</button></header>${body}${role !== 'EXECUTIVE' && ['organizations', 'explanations'].includes(relation) ? `<div class="pnl-home-actions"><button type="button" data-pnl-relation="workflow"${locked ? ' disabled' : ''}>업무 요청</button></div>` : ''}${planValid && ['organizations', 'gap'].includes(relation) ? `<p class="pnl-plan-source">${esc(monthly.planSource.label || '승인 계획')} · ${esc(basis.year)}년 ${esc(basis.month)}월${monthly.planSource.status === 'PARTIAL' ? ' · 일부 조직 계획 제공' : ''}</p>` : ''}</section>`;
}

/**
 * 별도 페이지 제목 없이 관계도와 선택한 업무 내용만 이어지는 홈 화면을 구성한다.
 * Args: basis/snapshot/status/message(선택월 자료), timeline/timelineBasis/timelineStatus/timelineMessage(월별 범위), relation(선택 관계), organizationId(선택 조직), busy(잠금), expanded(선택 상세 표시 여부).
 * Returns: 제목 프레임 없는 관계도 또는 작은 관계 탐색과 선택 상세 HTML. 전사 선택 때에만 기존 월별 차트를 재사용한다.
 * Raises: 없음. Side Effects: 없음. 금액·순위·기간을 재산정하거나 조회·업무 실행을 하지 않는다.
 */
export function pnlHomeMarkup({ basis, snapshot, status = 'no-basis', message = '', busy = false, timeline = null,
  timelineBasis = basis, timelineStatus = 'no-basis', timelineMessage = '', relation = 'company', organizationId = '', expanded = false, role = 'PLANNER' } = {}) {
  const selected = role === 'EXECUTIVE' && relation === 'workflow' ? 'company' : ['company', ...RELATIONS.map(item => item.id)].includes(relation) ? relation : 'company';
  const monthly = currentMonthly(basis, snapshot, status), rows = organizationRows(monthly), ready = Boolean(monthly);
  const stateText = status === 'signed-out' ? '계정을 연결해 손익을 확인하세요.' : status === 'error' ? message || '손익을 조회하지 못했습니다.'
    : status === 'loading' ? '확정 손익을 불러오는 중입니다.' : !basis ? '확정 기준본을 선택하세요.' : !ready ? '선택 기준의 월간 자료를 확인하지 못했습니다.' : '';
  const stateAction = status === 'signed-out' ? '<button type="button" data-dashboard-connect>계정 연결</button>'
    : status === 'error' ? '<button type="button" data-dashboard-retry>다시 조회</button>' : '';
  const detail = !expanded ? '' : selected !== 'company'
    ? relationPanel(selected, monthly, basis, rows, String(organizationId || ''), busy, ready, role)
    : `<section id="pnlRelationDetail" class="pnl-home-chart" data-pnl-detail="company" tabindex="-1" aria-label="전사 월별 영업이익과 연결"><div class="pnl-chart-caption"><span>월별 계획 · 실적</span><div>${actions('company', '월별 흐름 분석', busy || !ready)}<button type="button" class="pnl-detail-close" data-pnl-overview${busy ? ' disabled' : ''}>관계도로</button></div></div>${monthlyTimelineMarkup({ basis: timelineBasis, timeline, status: timelineStatus, message: timelineMessage, busy,
      activeMasterId: basis?.id ? String(basis.id) : '', mode: 'company' })}</section>`;
  return `<div class="pnl-home" data-pnl-home="${selected}" data-pnl-expanded="${Boolean(expanded)}">${stateText ? `<div class="pnl-home-status" role="status"><span>${esc(stateText)}</span>${stateAction}</div>` : ''}${relationMap(monthly, basis, rows, selected, busy || !ready, ready, String(organizationId || ''), role)}${detail}</div>`;
}
