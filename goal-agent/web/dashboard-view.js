import { exactWon } from './monthly-pnl.js';
import { escapeHtml as esc } from './presentation.js';
import { dashboardCharts } from './dashboard-charts.js';
import { monthlyTimelineMarkup } from './monthly-timeline.js';
import { pnlHomeMarkup } from './pnl-home-view.js';

const questions = Object.freeze({
  'monthly-report': Object.freeze({ label: '월간 보고 준비', question: '선택한 기준월의 월간 손익을 조회해서 마감 속보와 상세 보고를 준비해줘. 전사 손익, 조직별 계획 비교, 소명 사유와 후속 확인을 세 장으로 정리하고 확인되지 않은 계획과 원인은 표시해줘.' }),
  monthly: Object.freeze({ label: '기준월 영업이익', question: '선택한 기준월의 전사 영업이익은 얼마인가요? 확인 가능한 계획 차이도 알려줘.' }),
  organizations: Object.freeze({ label: '조직별 계획 비교', question: '선택한 기준월에 영업이익이 계획보다 가장 크게 미달한 조직과 차액을 알려줘.' }),
  explanations: Object.freeze({ label: '수락 소명', question: '선택한 기준월의 계획 대비 수락 소명을 조직별로 보여줘.' }),
  reviewing: Object.freeze({ label: '수락 전 항목', question: '선택한 기준월의 계획 대비 수락 전 항목과 추가로 확인할 근거를 알려줘. 미회신 여부나 담당자 조치 상태는 확인된 경우에만 언급해줘.' }),
  annual: Object.freeze({ label: '연간 영업이익 전망', question: '선택한 확정본 기준 연간 영업이익 전망과 기간을 알려줘.' })
});

/**
 * 대시보드에서 선택한 지표의 첫 질문을 만든다.
 * Args: topic(지표 식별자), organizationName(선택 조직 표시명), caseItem(선택 수락 소명의 보고 항목).
 * Returns: 표시 제목과 즉시 조회 버튼이 실행할 질문 또는 미지원 지표의 null.
 * Raises: 없음. Side Effects: 없음. 질문을 실행하지 않는다.
 */
export function dashboardQuestion(topic, organizationName = '', caseItem = '') {
  if (topic === 'explanation-case' && typeof organizationName === 'string' && organizationName.trim()
    && typeof caseItem === 'string' && caseItem.trim()) {
    const label = `${organizationName.trim()} · ${caseItem.trim()}`;
    return { label, question: `선택한 기준월의 ${label} 수락 소명 원문을 보여줘. 어떤 차이를 설명하는지, 다음 검토에서 확인할 점은 무엇인지 알려줘.` };
  }
  if (topic === 'organization' && typeof organizationName === 'string' && organizationName.trim()) {
    const name = organizationName.trim();
    return { label: name, question: `선택한 기준월의 ${name} 영업이익 계획·실적·차액과 관련 수락 소명을 알려줘.` };
  }
  return Object.hasOwn(questions, topic) ? questions[topic] : null;
}

/**
 * 대시보드 카드에서 확인된 원 금액과 누락 상태를 구분한다.
 * Args: amount(서버의 원 단위 문자열 또는 null), signed(양수 부호 표시 여부).
 * Returns: 숫자와 단위를 분리한 안전한 문자열. 누락 시 대시를 유지한다.
 * Raises: 없음. Side Effects: 없음. 원 금액을 반올림하지 않는다.
 */
function amountMarkup(amount, signed = false) {
  const value = exactWon(amount, signed);
  return value === '—' ? value : `${esc(value)}<span class="erp-amount-unit">원</span>`;
}

/**
 * 실제로 읽은 소명 건수만 숫자로 표시한다.
 * Args: count(서버의 건수 또는 null).
 * Returns: 건 단위 문자열 또는 미확인 대시.
 * Raises: 없음. Side Effects: 없음.
 */
function countLabel(count) {
  return Number.isSafeInteger(count) && count >= 0 ? `${count.toLocaleString('ko-KR')}건` : '—';
}

/**
 * 같은 선택 기준에 해당하는 스냅샷인지 검사한다.
 * Args: basis(현재 선택한 기준), snapshot(서버 대시보드 응답).
 * Returns: ID·연도·기준월이 같은 응답 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
function matchingSnapshot(basis, snapshot) {
  return basis && snapshot?.basis && String(basis.id) === String(snapshot.basis.id)
    && basis.year === snapshot.basis.year && basis.month === snapshot.basis.month ? snapshot : null;
}

/**
 * 한 영역을 선택하거나 바로 조회하는 버튼을 구성한다.
 * Args: topic(허용된 대시보드 주제), label(표시 제목 또는 조직명), busy(질문 시작 불가 여부),
 *   organizationId(실제 조직 식별자), explanationId(수락 소명의 실제 식별자).
 * Returns: HTML 이스케이프한 버튼.
 * Raises: 없음. Side Effects: 없음. API를 호출하지 않는다.
 */
function askButton(topic, label, busy, organizationId = null, explanationId = null) {
  const isOrganization = topic === 'organization';
  const organization = organizationId ? ` data-dashboard-organization="${esc(organizationId)}"` : '';
  const caseId = topic === 'explanation-case' && explanationId ? ` data-dashboard-case="${esc(explanationId)}"` : '';
  const buttonLabel = topic === 'explanation-case' ? '이 소명 확인' : isOrganization ? '분석' : '분석 보기';
  return `<button class="erp-ask${isOrganization ? ' erp-ask--row' : ''}" type="button"
    data-dashboard-topic="${esc(topic)}"${organization}${caseId} aria-label="${esc(label)} 분석"${busy ? ' disabled' : ''}>
    <span>${buttonLabel}</span><span class="erp-ask-arrow" aria-hidden="true">↗</span>
  </button>`;
}

/**
 * 같은 조직·기준월에서 확보한 소명만 수락 상태별로 모은다.
 * Args: organizations(서버의 현재 조직별 요약), basis(검증한 확정 기준).
 * Returns: 표시 가능한 수락 소명 및 수락 전 항목의 배열.
 * Raises: 없음. Side Effects: 없음. 항목의 금액과 상태를 다시 산정하지 않는다.
 */
function casePreviews(organizations, basis) {
  const accepted = [], reviewing = [];
  for (const row of organizations) {
    const organization = row.organization;
    if (!organization?.id || !organization?.name || !Array.isArray(row.explanationCases)) continue;
    for (const item of row.explanationCases) {
      if (!item || item.year !== basis?.year || item.month !== basis.month || item.comparison !== 'ACTUAL_VS_PLAN'
        || typeof item.item !== 'string' || !item.item.trim()) continue;
      const preview = { ...item, organization, actualWon: row.actualWon, organizationGapWon: row.gapWon };
      if (item.status === 'ACCEPTED' && row.explanationStatus === 'AVAILABLE'
        && typeof item.explanationId === 'string' && /^[1-9]\d*$/.test(item.explanationId)
        && (item.masterId == null || String(item.masterId) === String(basis.id))
        && (item.organizationId == null || item.organizationId === organization.id)) {
        accepted.push(preview);
      } else if (item.status === 'REVIEWING') reviewing.push(preview);
    }
  }
  return { accepted, reviewing };
}

/**
 * 확정 실적부터 후속 검토까지 현재 업무 흐름을 표시한다.
 * Args: monthly(월간 스냅샷), scope(소명 조회 범위와 건수), busy(질문 버튼 잠금 여부).
 * Returns: 영업이익 계획값과 보고 항목 소명 상태를 구분한 흐름 HTML.
 * Raises: 없음. Side Effects: 없음. 승인이나 조치 상태를 변경하지 않는다.
 */
function controlLane(monthly, scope, busy) {
  const monthlyState = monthly?.status, planState = monthly?.planSource?.status;
  const scopeAvailable = scope?.status === 'AVAILABLE';
  const actual = monthlyState === 'AVAILABLE' ? exactWon(monthly.total?.op ?? monthly.kpis?.find(item => item.key === 'OP')?.actual) : '—';
  const gap = monthlyState === 'AVAILABLE' ? exactWon(monthly.total?.vsPlanAmount, true) : '—';
  const stages = [
    { label: '실적 확인', status: actual !== '—' ? `${actual}원` : monthlyState ? '실적 미확인' : '조회 전', tone: actual !== '—' ? 'ready' : 'muted', note: '선택 기준월의 전사 영업이익', topic: 'monthly' },
    { label: '계획 비교', status: gap !== '—' ? `${gap}원` : planState === 'AVAILABLE' ? '조직별 비교 가능' : planState === 'PARTIAL' ? '일부 조직만 비교 가능' : planState === 'UNAVAILABLE' ? '승인 계획값 미제공' : '조회 전', tone: planState === 'AVAILABLE' ? 'ready' : planState ? 'attention' : 'muted', note: gap !== '—' ? '전사 영업이익의 계획 대비 차이' : '조직별 월간 영업이익 기준', topic: 'organizations' },
    { label: '소명 연결', status: scopeAvailable ? `수락 소명 ${countLabel(scope.acceptedCount)}` : scope ? '소명 조회 불가' : '조회 전', tone: scopeAvailable ? 'ready' : 'muted', note: '보고 항목에 연결된 수락 원문', topic: 'explanations' },
    { label: '후속 검토', status: scopeAvailable ? `수락 전 ${countLabel(scope.reviewingCount)}` : scope ? '검토 상태 미확인' : '조회 전', tone: scopeAvailable && scope.reviewingCount > 0 ? 'attention' : scopeAvailable ? 'ready' : 'muted', note: '현재 조회 범위의 수락 전 항목', topic: 'reviewing' }
  ];
  let markup = '';
  for (const step of stages) {
    markup += `<li class="erp-control-step" data-tone="${step.tone}">
      <span>${step.label}</span><strong>${step.status}</strong><p>${step.note}</p>
      ${step.topic ? askButton(step.topic, step.label, busy) : ''}
    </li>`;
  }
  return `<section class="erp-control-flow" aria-labelledby="erp-flow-title"><h3 id="erp-flow-title">기준월 업무 흐름</h3><ol class="erp-control-lane">${markup}</ol></section>`;
}

/**
 * 개별 보고 항목의 실제 소명 발췌 또는 수락 전 상태를 표시한다.
 * Args: item(조직과 기준을 확인한 소명 미리보기), busy(질문 버튼 잠금 여부).
 * Returns: HTML 이스케이프한 사례 카드.
 * Raises: 없음. Side Effects: 없음. 항목 차액을 조직 영업이익 차액에 합산하지 않는다.
 */
function controlCaseCard(item, busy) {
  const accepted = item.status === 'ACCEPTED', organization = item.organization;
  const reason = accepted && typeof item.reason === 'string' && item.reason.trim()
    ? `<blockquote class="erp-control-quote">${esc(item.reason)}${item.reasonTruncated ? '…' : ''}</blockquote>`
    : `<p class="erp-control-empty">${accepted ? '표시할 수락 원문이 없습니다.' : '수락된 원문을 아직 확인할 수 없습니다.'}</p>`;
  const gap = exactWon(item.gapWon, true);
  const actual = exactWon(item.actualWon), organizationGap = exactWon(item.organizationGapWon, true);
  return `<article class="erp-control-case" data-state="${accepted ? 'accepted' : 'reviewing'}">
    <div class="erp-control-case-heading"><div><p>${esc(organization.name)}</p><h5>${esc(item.item)}</h5></div><span>${accepted ? '수락' : '수락 전'}</span></div>
    <p class="erp-control-case-finance">조직 영업이익 ${actual === '—' ? '실적 미확인' : amountMarkup(item.actualWon)}
      · ${organizationGap === '—' ? '계획 차이 미확인' : `계획 대비 ${amountMarkup(item.organizationGapWon, true)}`}</p>
    ${reason}
    <div class="erp-control-case-meta">
      ${gap === '—' ? '<span>항목 차액 미확인</span>' : `<span>항목 차액 ${amountMarkup(item.gapWon, true)}</span>`}
      ${accepted ? askButton('explanation-case', `${organization.name} · ${item.item}`, busy, organization.id, item.explanationId)
        : askButton('organization', organization.name, busy, organization.id)}
    </div>
  </article>`;
}

/**
 * 수락·수락 전 항목 목록에서 처음 몇 건만 바로 보여준다.
 * Args: previews(현재 확인한 미리보기), limit(기본 표시 건수), busy(질문 버튼 잠금 여부), empty(빈 상태 문구).
 * Returns: 사례 카드와 필요시 추가 미리보기 접기 HTML.
 * Raises: 없음. Side Effects: 없음. 서버의 전체 소명 건수라고 표시하지 않는다.
 */
function controlCaseList(previews, limit, busy, empty) {
  if (!previews.length) return `<p class="erp-control-empty">${esc(empty)}</p>`;
  let visible = '', remaining = '';
  for (const [index, item] of previews.entries()) {
    if (index < limit) visible += controlCaseCard(item, busy);
    else remaining += controlCaseCard(item, busy);
  }
  if (remaining) {
    visible += `<details class="erp-control-more"><summary>미리보기 ${previews.length - limit}건 더 보기</summary>${remaining}</details>`;
  }
  return visible;
}

/**
 * 보고 항목에 붙은 수락 소명과 후속 검토 상태를 한 업무 목록에 표시한다.
 * Args: organizations(현재 조직 목록), basis(선택 확정 기준), scope(소명 조회 범위), busy(질문 버튼 잠금 여부).
 * Returns: 소명 관제 업무 목록과 해당 영역 집중 보기 진입 HTML.
 * Raises: 없음. Side Effects: 없음. 확인되지 않은 원인이나 완료를 만들어 표시하지 않는다.
 */
function controlQueue(organizations, basis, scope, busy) {
  const available = scope?.status === 'AVAILABLE';
  const { accepted, reviewing } = available ? casePreviews(organizations, basis) : { accepted: [], reviewing: [] };
  const scopeText = available ? '계획 대비 차이가 임계값을 넘은 보고 항목' : scope ? '이 기준의 소명 자료를 조회하지 못했습니다.' : '확정 기준본을 조회하면 소명이 표시됩니다.';
  const acceptedEmpty = available ? (scope.acceptedCount ? '수락 원문 연결을 확인하지 못했습니다.' : '조회 범위에 수락 소명이 없습니다.') : '수락 소명 원문을 조회하지 못했습니다.';
  const reviewingEmpty = available ? (scope.reviewingCount ? '수락 전 항목 미리보기가 없습니다.' : '조회 범위에 수락 전 항목이 없습니다.') : '수락 전 항목의 상태가 확인되지 않았습니다.';
  const truncated = available && (accepted.length < scope.acceptedCount || reviewing.length < scope.reviewingCount);
  return `<section class="erp-control-queue" data-focus-panel="dashboard-explanations" data-focus-title="소명 관제" aria-labelledby="erp-control-title">
    <div class="erp-control-queue-heading"><div><h3 id="erp-control-title">소명 관제</h3><p>${scopeText}</p></div>
      ${askButton('explanations', '같은 기준월 소명 목록', busy)}<button type="button" class="text-btn focus-panel-open" data-focus-open="dashboard-explanations" aria-label="소명 관제 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button></div>
    <div class="erp-control-columns">
      <section class="erp-control-column" aria-labelledby="erp-accepted-title">
        <div class="erp-control-column-heading"><h4 id="erp-accepted-title">수락된 사유</h4><span>${available ? countLabel(scope.acceptedCount) : '미확인'}</span></div>
        ${controlCaseList(accepted, accepted.length, busy, acceptedEmpty)}
      </section>
      <section class="erp-control-column" aria-labelledby="erp-reviewing-title">
        <div class="erp-control-column-heading"><h4 id="erp-reviewing-title">수락 전 항목</h4><span>${available ? countLabel(scope.reviewingCount) : '미확인'}</span></div>
        ${controlCaseList(reviewing, 3, busy, reviewingEmpty)}
      </section>
    </div>
    <p class="erp-control-boundary">소명은 각 보고 항목의 설명입니다. 항목 차액과 조직 영업이익 차액은 별도로 표시합니다.${truncated || scope?.caseCoverage === 'PARTIAL' ? ' 일부 항목의 원문 연결을 확인하지 못했습니다. 확인된 수락 사유만 표시합니다.' : ''}</p>
  </section>`;
}

/**
 * 전사 손익 관계 홈 또는 선택한 조직·소명·관제 상세를 표시한다.
 * Args: basis(선택 기준), snapshot(대시보드 응답), status(화면 조회 상태),
 *   message(조회 오류), busy(동작 잠금), organizationMetric(조직 차트 지표), timeline(월별 응답),
 *   timelineBasis(연간 표 범위 기준), timelineStatus/timelineMessage(월별 조회 상태), timelineOrganizationId(선택 조직), displayMode(company/control/organizations/explanations), relation(홈에서 선택한 연결), relationOrganizationId(연결한 실제 조직), expanded(홈의 선택 상세 표시 여부), landing(새 홈 소개를 표시할지)를 가진 객체.
 * Returns: 전사 홈의 차트·관계 탐색 또는 기존 상세 대시보드 HTML. 조회 안 된 값은 0으로 채우지 않는다.
 * Raises: 없음. Side Effects: 없음. 순위 및 차액은 서버 값을 쓰고 조회를 실행하지 않는다.
 */
export function dashboardMarkup({ basis, snapshot, status = 'no-basis', message = '', busy = false, organizationMetric = 'actual',
  timeline = null, timelineBasis = basis, timelineStatus = 'no-basis', timelineMessage = '', timelineOrganizationId = '', displayMode = 'company',
  relation = 'company', relationOrganizationId = '', expanded = false, landing = false, role = 'PLANNER' } = {}) {
  const mode = ['company', 'control', 'organizations', 'explanations'].includes(displayMode) ? displayMode : 'company';
  const current = matchingSnapshot(basis, snapshot);
  if (mode === 'company') return `<div class="erp-dashboard pnl-home-dashboard" data-workspace-mode="company">${pnlHomeMarkup({
    basis, snapshot: current, status, message, busy, timeline, timelineBasis, timelineStatus, timelineMessage,
    relation, organizationId: relationOrganizationId, expanded, landing, role
  })}</div>`;
  const monthly = current?.monthly;
  const annual = current?.annual;
  const explanations = monthly?.explanationScope;
  const controlsLocked = busy || status !== 'ready' || !current;
  const organizations = monthly?.status === 'AVAILABLE' && Array.isArray(monthly.organizations) ? monthly.organizations : [];
  const kpis = monthly?.status === 'AVAILABLE' && Array.isArray(monthly.kpis) ? monthly.kpis : [];
  const explanationCount = explanations?.status === 'AVAILABLE' ? countLabel(explanations.acceptedCount) : '—';
  const monthlyAmount = monthly?.status === 'AVAILABLE' ? monthly.total?.op ?? kpis.find(item => item.key === 'OP')?.actual : null;
  const planStatus = monthly?.planSource?.status;
  const monthNote = monthly?.status === 'AVAILABLE' && monthly.total?.vsPlanAmount != null
    ? `계획 대비 ${amountMarkup(monthly.total.vsPlanAmount, true)}` : '전사 월간 실적';
  const planNote = planStatus === 'AVAILABLE' ? esc(monthly.planSource.label || '동일 월 승인 계획')
    : planStatus === 'PARTIAL' ? '일부 조직의 승인 계획 제공' : '승인 계획 비교값 미제공';
  const statusLabel = { 'signed-out': '계정 연결 필요', 'no-basis': '확정 기준본을 선택하세요', loading: '기준본 조회 중',
    error: '조회 실패', ready: '' };
  const statusText = message || (Object.hasOwn(statusLabel, status) ? statusLabel[status] : '');
  const statusAction = status === 'signed-out' ? '<button type="button" class="erp-ask" data-dashboard-connect>계정 연결</button>'
    : status === 'error' ? '<button type="button" class="erp-ask" data-dashboard-retry>다시 조회</button>' : '';
  const organizationNote = monthly?.status === 'AVAILABLE' ? planNote : '월간 실적·승인 계획';
  const explanationNote = explanations?.status === 'UNAVAILABLE' ? '이 확정본의 소명 자료를 확인할 수 없습니다.' : '기준월 계획 대비 · 임계값 초과 항목';
  const cards = [
    { topic: 'monthly', data: amountMarkup(monthlyAmount), note: monthNote, icon: 'chart' },
    { topic: 'organizations', data: monthly?.status === 'AVAILABLE' ? `${organizations.length}개 조직` : '—', note: organizationNote, icon: 'layers' },
    { topic: 'explanations', data: explanationCount, note: explanationNote, icon: 'doc' },
    { topic: 'annual', data: amountMarkup(annual?.status === 'AVAILABLE' ? annual.profitWon : null), note: '확정 실적과 남은 월 전망을 포함', icon: 'target' }
  ];
  const heading = basis && Number.isInteger(basis.year) && Number.isInteger(basis.month)
    ? `<div class="erp-period"><span>${basis.year}년 ${basis.month}월</span><strong>${esc(basis.label || '')}</strong></div>` : '';
  const tableRows = organizations.map(row => {
    const name = typeof row.organization?.name === 'string' ? row.organization.name : '조직명 미확인';
    const rank = Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : '—';
    const gapClass = typeof row.gapWon === 'string' && row.gapWon.startsWith('-') ? ' erp-table-negative' : '';
    const count = row.explanationStatus === 'AVAILABLE' || row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? countLabel(row.acceptedCount) : '—';
    return `<tr><td class="erp-table-rank">${rank}</td><th scope="row">${esc(name)}${row.organization?.code ? `<span class="erp-org-code">${esc(row.organization.code)}</span>` : ''}</th>
      <td>${amountMarkup(row.actualWon)}</td><td>${amountMarkup(row.planWon)}</td><td class="erp-table-gap${gapClass}">${amountMarkup(row.gapWon, true)}</td>
      <td>${count}</td><td>${askButton('organization', name, busy || !row.organization?.id, row.organization?.id)}</td></tr>`;
  }).join('');
  const emptyText = current && monthly?.status !== 'AVAILABLE' ? '선택 기준본의 조직별 손익을 조회하지 못했습니다.'
    : status === 'loading' ? '조직별 손익을 불러오는 중입니다.' : current ? '이 기준본의 조직별 손익이 없습니다.' : '계정 연결 후 확정 기준본을 선택하면 조직별 손익이 표시됩니다.';
  const organizationPanel = `<section class="erp-org-panel" data-focus-panel="dashboard-organizations" data-focus-title="조직별 월간 영업이익" aria-label="조직별 월간 영업이익">
      <div class="erp-org-header"><div><h3>조직별 월간 영업이익</h3><p>차이 = 실적 − 계획 · 금액 단위: 원</p></div>
        ${monthly?.status === 'AVAILABLE' ? `<span class="erp-plan-state">${planNote}</span>` : ''}<button type="button" class="text-btn focus-panel-open" data-focus-open="dashboard-organizations" aria-label="조직별 월간 영업이익 크게 보기"${busy ? ' disabled' : ''}>크게 보기 ↗</button>
      </div>
      ${tableRows ? `<div class="erp-table-scroll" tabindex="0" role="region" aria-label="조직 손익 표">
        <table class="erp-table"><thead><tr><th scope="col">순위</th><th scope="col">조직</th><th scope="col">실적</th><th scope="col">계획</th><th scope="col">차이</th><th scope="col">수락 소명</th><th scope="col"><span class="sr-only">Agent 질문</span></th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>` : `<p class="erp-table-empty">${esc(emptyText)}</p>`}
    </section>`;
  const titles = { company: '전사 영업이익', control: '손익 관제', organizations: '조직별 비교', explanations: '소명 확인' };
  return `<div class="erp-dashboard" data-workspace-mode="${mode}">
    ${mode !== 'company' || timelineStatus !== 'ready' ? `<div class="erp-dashboard-header">
      <div class="erp-dashboard-title-group"><h2>${titles[mode]}</h2>${heading}</div>
      <div class="erp-dashboard-actions">
        ${mode !== 'company' ? `<button type="button" class="btn outline small" data-workspace-view="company"${busy ? ' disabled' : ''}>전사 영업이익</button>` : ''}
        ${mode === 'control' ? `<button type="button" class="btn outline small" data-dashboard-topic="monthly-report"${controlsLocked ? ' disabled' : ''}>월간 보고 준비</button>` : ''}
      </div>
    </div>` : ''}
    ${statusText && (mode !== 'company' || status === 'signed-out') ? `<div class="erp-dashboard-status" data-state="${esc(status)}"><span role="status">${esc(statusText)}</span>${statusAction}</div>` : ''}
    ${mode !== 'explanations' ? monthlyTimelineMarkup({ basis: timelineBasis, timeline, status: timelineStatus, message: timelineMessage,
      busy, selectedOrganizationId: timelineOrganizationId, activeMasterId: basis?.id ? String(basis.id) : '', mode }) : ''}
    ${mode !== 'company' ? `<div class="erp-detail-heading"><h3>${basis ? `${basis.month}월` : '선택월'} ${mode === 'explanations' ? '소명' : mode === 'organizations' ? '조직 비교' : '상세 관제'}</h3></div>` : ''}
    ${mode === 'control' ? controlLane(monthly, explanations, controlsLocked) : ''}
    ${dashboardCharts({ monthly, basis, busy: controlsLocked, organizationMetric, mode })}
    ${['explanations', 'control'].includes(mode) ? controlQueue(organizations, basis, explanations, controlsLocked) : ''}
    ${mode === 'organizations' ? organizationPanel : ''}
    ${mode === 'control' ? `<details class="erp-control-metrics"><summary>손익 수치 상세</summary>
    <div class="erp-kpis" aria-label="주요 손익 지표">
      ${cards.map(card => `<section class="erp-kpi" data-topic="${card.topic}" aria-label="${esc(questions[card.topic].label)}">
        <span class="erp-kpi-icon" aria-hidden="true"><svg class="icon"><use href="#${card.icon}"/></svg></span>
        <h3>${esc(questions[card.topic].label)}</h3><div class="erp-kpi-amount">${card.data}</div><p>${card.note}</p>
        ${askButton(card.topic, questions[card.topic].label, busy || status !== 'ready')}
      </section>`).join('')}
    </div>
    ${organizationPanel}
    </details>` : ''}
  </div>`;
}
