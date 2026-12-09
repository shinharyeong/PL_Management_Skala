import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { pnlDecision, pnlMoneyState } from './pnl-decision.js';

/**
 * 원 단위 십진 문자열의 소수점만 이동해 정확한 억 단위로 표시한다.
 * Args: value(원 단위 문자열), signed(양수 부호 표시 여부).
 * Returns: 쉼표가 있는 억 단위 문자열 또는 —. 유효 숫자는 반올림하지 않는다.
 * Raises: 없음. Side Effects: 없음. 금액을 Number로 변환하거나 새 금액을 계산하지 않는다.
 */
export function exactEok(value, signed = false) {
  if (exactWon(value) === '—') return '—';
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const padded = whole.padStart(9, '0');
  const integer = padded.slice(0, -8).replace(/^0+(?=\d)/, '');
  const decimal = (padded.slice(-8) + fraction).replace(/0+$/, '');
  const nonzero = /[1-9]/.test(integer + decimal);
  const prefix = nonzero ? negative ? '-' : signed ? '+' : '' : '';
  return prefix + integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (decimal ? `.${decimal}` : '');
}

/**
 * 확인된 금액의 부호를 계획 차이·영업손익 상태로 구분한다.
 * Args: value(원 단위 문자열 또는 null).
 * Returns: positive/negative/zero/missing 중 하나.
 * Raises: 없음. Side Effects: 없음. 음수 0은 손실로 표시하지 않는다.
 */
function moneyState(value) {
  return pnlMoneyState(value);
}

/**
 * 비교 금액을 정확한 억 단위와 원 단위 접근성 설명으로 렌더한다.
 * Args: value(확인된 원 금액), signed(양수 부호 표시 여부).
 * Returns: HTML 이스케이프된 금액 마크업. 결측에는 단위를 붙이지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function amountMarkup(value, signed = false) {
  if (exactWon(value) === '—') return '<span class="pnl-answer-missing">미확인</span>';
  return `<span class="pnl-answer-number" title="${esc(exactWon(value, signed))}원">${esc(exactEok(value, signed))}</span>`;
}

/**
 * 계획·실적을 동일한 0 기준 축의 막대로 비교한다.
 * Args: plan(확인된 계획 원값), actual(확인된 실적 원값).
 * Returns: 장식용 막대와 설명 HTML. 하나라도 결측이면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. Number는 막대의 좌표에만 사용한다.
 */
function comparisonChart(plan, actual) {
  if (exactWon(plan) === '—' || exactWon(actual) === '—') return '';
  const values = [Number(plan), Number(actual)];
  if (!values.every(Number.isFinite)) return '';
  const lower = Math.min(0, ...values), upper = Math.max(0, ...values);
  const span = upper - lower;
  const zero = span ? -lower / span * 100 : 50;
  const bars = values.map((value, index) => {
    const end = span ? (value - lower) / span * 100 : zero;
    const start = Math.min(zero, end), width = Math.abs(end - zero);
    return `<div class="pnl-answer-bar-row"><span>${index ? '실적' : '계획'}</span><div class="pnl-answer-bar-track" style="--zero:${zero.toFixed(4)}%"><i class="pnl-answer-bar ${index ? 'is-actual' : 'is-plan'}" style="left:${start.toFixed(4)}%;width:${width.toFixed(4)}%"></i></div></div>`;
  }).join('');
  return `<figure class="pnl-answer-chart" aria-label="영업이익 계획 ${esc(exactEok(plan))}억원, 실적 ${esc(exactEok(actual))}억원. 같은 0 기준 축으로 비교합니다."><div aria-hidden="true">${bars}<div class="pnl-answer-axis"><span>${lower < 0 ? '손실' : ''}</span><span class="pnl-answer-zero" style="left:${zero.toFixed(4)}%">0</span><span>${upper > 0 ? '이익' : ''}</span></div></div><figcaption>동일 축 · 0 기준</figcaption></figure>`;
}

/**
 * 서버가 제공한 계획·실적·차이를 한 표에 표시한다.
 * Args: plan(계획 원값), actual(실적 원값), gap(차이 원값).
 * Returns: 억원 단위 비교표 HTML. 결측 계획을 차이로 역산하지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function comparisonTable(plan, actual, gap) {
  return `<div class="pnl-answer-table-wrap"><table class="pnl-answer-table"><caption>계획·실적 <span>억원</span></caption><thead><tr><th scope="col">계획</th><th scope="col">실적</th><th scope="col">차이</th></tr></thead><tbody><tr><td>${amountMarkup(plan)}</td><td>${amountMarkup(actual)}</td><td data-tone="${moneyState(gap)}">${amountMarkup(gap, true)}</td></tr></tbody></table></div>`;
}

/**
 * 같은 조직·월·비교 건으로 연결된 수락 원문만 선택한다.
 * Args: report(검증된 월간 보고), row(선택 조직 비교 행).
 * Returns: 검증된 수락 원문 배열. 다른 비교·수락 전 원문은 제외한다.
 * Raises: 없음. Side Effects: 없음. 소명 차이를 조직 손익 차이의 전체 원인으로 합산하지 않는다.
 */
function matchedExplanations(report, row) {
  if (!row || row.explanationStatus !== 'AVAILABLE' || report.explanationScope?.status === 'UNAVAILABLE') return [];
  return (row.explanations || []).filter(item => item?.comparisonKey === row.comparisonKey
    && item.comparison === report.comparison && item.year === report.basis.year && item.month === report.basis.month
    && String(item.organization?.id) === row.organization.id && (item.status == null || item.status === 'ACCEPTED')
    && (item.verdict == null || item.verdict === 'ACCEPTED')
    && typeof item.answer === 'string' && item.answer.trim());
}

/**
 * 소명 원문의 단락과 줄바꿈을 보존하고 첫 단락의 시각적 위계만 높인다.
 * Args: answer(검증된 수락 원문 문자열).
 * Returns: HTML 이스케이프된 전체 단락. 문장을 요약하거나 원인을 추출하지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function reasonParagraphs(answer) {
  return answer.replace(/\r\n?/g, '\n').split(/\n[\t ]*\n/).filter(paragraph => paragraph.trim())
    .map((paragraph, index) => `<p${index === 0 ? ' class="pnl-answer-reason-lead"' : ''}>${esc(paragraph).replaceAll('\n', '<br>')}</p>`).join('');
}

/**
 * 수락 소명의 원문 조회와 후속 검토를 동일 기준의 식별자에 고정한다.
 * Args: report(검증된 보고), row(선택 조직), item(같은 비교의 수락 소명).
 * Returns: 조회·검토 버튼 또는 식별자 미확인 문구.
 * Raises: 없음. Side Effects: 없음. 업무 발송이나 모델 호출을 직접 수행하지 않는다.
 */
function explanationActions(report, row, item) {
  if (typeof item.explanationId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(item.explanationId)) return '<span class="pnl-answer-case-unavailable">원문 식별자 미확인</span>';
  const scope = `data-pnl-answer-basis="${esc(report.basis.id)}" data-pnl-answer-year="${esc(report.basis.year)}" data-pnl-answer-month="${esc(report.basis.month)}" data-pnl-answer-organization="${esc(row.organization.id)}" data-pnl-answer-explanation="${esc(item.explanationId)}"`;
  return `<div class="pnl-answer-case-actions"><button type="button" data-pnl-answer-case="read" ${scope}>원문 확인 <span aria-hidden="true">↗</span></button><button type="button" data-pnl-answer-case="followup" ${scope}>후속 검토</button></div>`;
}

/**
 * 같은 조직·기준으로 검증된 소명 한 건의 전체 원문과 항목 차액을 표시한다.
 * Args: report(선택 기준), row(해당 조직), item(수락 소명).
 * Returns: 기본 노출 원문 카드 HTML. 항목 차액을 조직 영업이익으로 표시하지 않는다.
 * Raises: 없음. Side Effects: 없음. 조회·후속 검토는 식별자를 가진 버튼만 제공한다.
 */
function explanationCardMarkup(report, row, item) {
  return `<article class="pnl-answer-explanation"><header><div><span class="pnl-answer-case-status">조직 제출 · 수락</span><h5>${esc(item.item || '소명 항목')}</h5></div><dl><dt>항목 차이</dt><dd>${amountMarkup(item.gapAmount, true)}${exactWon(item.gapAmount) === '—' ? '' : '<small>억원</small>'}</dd></dl></header><blockquote aria-label="수락 소명 원문">${reasonParagraphs(item.answer)}</blockquote>${explanationActions(report, row, item)}</article>`;
}

/**
 * 같은 비교의 수락 원문을 기본 노출 카드로 보여 주고 조회 범위를 함께 표시한다.
 * Args: report(검증된 월간 보고), row(선택 조직 행).
 * Returns: 전체 원문·항목 차액·동일 기준 조회 버튼 또는 범위가 명시된 빈 상태 HTML.
 * Raises: 없음. Side Effects: 없음. 수락 원문을 손익 전체의 원인으로 확정하지 않는다.
 */
function explanationMarkup(report, row) {
  if (!row) return '';
  const items = matchedExplanations(report, row);
  if (row.explanationStatus !== 'AVAILABLE' || !items.length) {
    const unavailable = report.explanationScope?.status === 'UNAVAILABLE' || row.explanationStatus === 'UNAVAILABLE';
    const label = unavailable ? '소명 조회 미확인' : row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '조회 범위에 수락 소명 없음'
      : row.explanationStatus === 'AVAILABLE' ? '소명 연결 확인 필요' : '소명 조회 미확인';
    return `<section class="pnl-answer-explanation-state" aria-label="수락 소명 조회 상태"><strong>${label}</strong>${!unavailable && row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '<p>임계값 초과 항목의 조회 결과입니다. 전체 소명 이력의 부재를 뜻하지 않습니다.</p>' : ''}</section>`;
  }
  return `<section class="pnl-answer-explanations" aria-label="같은 비교의 수락 소명"><header><h4>수락 소명 <span>${items.length}건</span></h4><p>${esc(row.organization.name)} · ${esc(report.basis.year)}년 ${esc(report.basis.month)}월 · 계획 대비</p></header>${items.map(item => explanationCardMarkup(report, row, item)).join('')}<div class="pnl-answer-case-scope">${report.explanationScope?.planSubmissionVerified === false ? '<p>소명과 손익의 계획 제출본 일치 여부는 확인되지 않았습니다.</p>' : ''}<p>조회 범위는 임계값 초과 항목입니다. 항목별 설명이며 조직 영업이익 차이 전체의 원인을 뜻하지 않습니다. 원인 설명의 전체 포함 범위는 미확인입니다.</p></div></section>`;
}

/**
 * 손익 조회 없이 소명 도구만 반환된 답변을 조직별 원문 카드로 표시한다.
 * Args: report(EXPLANATION_ANSWER 기준·카드·조회 상태), interpretation(동일 실행의 해석 원문 또는 빈 문자열).
 * Returns: 같은 월·조직·계획 대비 수락 원문 HTML. 지원하지 않는 보고 형식은 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 조직 영업이익·원인 요약·차액 합계를 만들지 않는다.
 */
export function explanationAnswerMarkup(report, interpretation = '') {
  if (report?.kind !== 'EXPLANATION_ANSWER' || !report.basis || !Number.isInteger(report.basis.year)
    || !Number.isInteger(report.basis.month) || report.basis.month < 1 || report.basis.month > 12
    || !Array.isArray(report.cards) || !['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE', 'UNAVAILABLE'].includes(report.status)) return '';
  const items = matchedExplanationAnswers(report);
  const organizations = new Map();
  for (const item of items) {
    const group = organizations.get(item.organization.id) || { organization: item.organization, items: [] };
    group.items.push(item); organizations.set(item.organization.id, group);
  }
  const label = report.status === 'UNAVAILABLE' ? '소명 조회 미확인' : report.status === 'NONE_IN_THRESHOLD_SCOPE'
    ? '조회 범위에 수락 소명 없음' : !items.length ? '소명 연결 확인 필요' : '수락 소명';
  const content = [...organizations.values()].map(group => `<section class="pnl-answer-explanations" aria-label="${esc(group.organization.name)} 수락 소명"><header><h4>${esc(group.organization.name)} <span>${group.items.length}건</span></h4><p>${report.basis.year}년 ${report.basis.month}월 · 계획 대비</p></header>${group.items.map(item => explanationCardMarkup(report, group, item)).join('')}</section>`).join('');
  const notice = explanationNoticeMarkup(report.message);
  const empty = `<section class="pnl-answer-explanation-state" aria-label="수락 소명 조회 상태"><strong>${label}</strong>${report.status === 'NONE_IN_THRESHOLD_SCOPE' ? '<p>임계값 초과 항목의 조회 결과입니다. 전체 소명 이력의 부재를 뜻하지 않습니다.</p>' : ''}</section>`;
  const detail = typeof interpretation === 'string' && interpretation.trim()
    ? `<details class="pnl-answer-details"><summary>해석</summary><div class="pnl-answer-detail-body pnl-answer-interpretation">${reasonParagraphs(interpretation)}</div></details>` : '';
  return `<section class="pnl-answer-card pnl-explanation-answer" aria-label="기준월 수락 소명 답변"><header class="pnl-answer-heading"><span>${report.basis.year}년 ${report.basis.month}월 · 계획 대비</span><h3>${label}${items.length ? ` · ${items.length}건` : ''}</h3></header>${notice}${content || empty}<div class="pnl-answer-case-scope pnl-answer-explanation-scope"><p>조회 범위는 임계값 초과 항목입니다. 항목 차액과 조직 전체 영업이익 차이는 별도입니다. 원인 설명의 전체 포함 범위는 미확인입니다.</p>${report.planSubmissionVerified === false ? '<p>소명과 손익의 계획 제출본 일치 여부는 확인되지 않았습니다.</p>' : ''}</div>${detail ? `<div class="pnl-answer-footnotes">${detail}</div>` : ''}</section>`;
}

/**
 * 소명 단독 답변에서 실제 화면에 표시할 수락 카드를 동일 규칙으로 고른다.
 * Args: report(형식 검증을 마친 EXPLANATION_ANSWER).
 * Returns: 같은 기준·비교·유일한 ID의 원문 카드 목록.
 * Raises: 없음. Side Effects: 없음. 원문과 금액을 정리하거나 변경하지 않는다.
 */
function matchedExplanationAnswers(report) {
  return report.status === 'AVAILABLE' ? report.cards.filter(item => item && item.comparison === 'ACTUAL_VS_PLAN'
    && item.year === report.basis.year && item.month === report.basis.month
    && (item.status == null || item.status === 'ACCEPTED')
    && typeof item.organization?.id === 'string' && item.organization.id && typeof item.organization.name === 'string'
    && typeof item.answer === 'string' && item.answer.trim() && typeof item.evidenceId === 'string' && item.evidenceId
    && typeof item.explanationId === 'string' && /^[1-9][0-9]{0,18}$/.test(item.explanationId)
    && report.cards.filter(other => other?.explanationId === item.explanationId).length === 1) : [];
}

/**
 * 조회 범위나 원문 연결의 제한을 안전한 상태 안내로 표시한다.
 * Args: message(확인된 제한 문구 또는 결측).
 * Returns: 상태 문단 HTML 또는 빈 문자열. Raises: 없음. Side Effects: 없음.
 */
function explanationNoticeMarkup(message) {
  return typeof message === 'string' && message.trim()
    ? `<p class="pnl-answer-explanation-state" role="status">${esc(message)}</p>` : '';
}

/**
 * 같은 소명 ID의 원문과 금액을 두 조회에서 완전히 동일하게 확인했는지 검사한다.
 * Args: first(월간 카드), second(소명 조회 카드).
 * Returns: ID·조직·연월·비교·항목·원문·원 금액이 모두 일치하면 true.
 * Raises: 없음. Side Effects: 없음. 숫자 환산·문자열 정규화로 불일치를 감추지 않는다.
 */
function sameExplanation(first, second) {
  return first.explanationId === second.explanationId && String(first.organization?.id) === second.organization.id
    && ['year', 'month', 'comparison', 'item', 'answer', 'gapAmount'].every(key => first[key] === second[key]);
}

/**
 * 모호한 소명 ID를 월간 대표 조직과 추가 조직에서 함께 제외한다.
 * Args: report(월간 보고), excludedIds(중복·충돌 소명 ID 집합).
 * Returns: 금액·조회 범위·원천 건수를 보존한 보고 사본. Raises: 없음.
 * Side Effects: 없음. 원문이나 근거를 수정하지 않으며 제외를 소명 없음으로 바꾸지 않는다.
 */
function withoutMonthlyExplanations(report, excludedIds) {
  const organizations = report.organizations.map(item => ({ ...item,
    explanations: (item.explanations || []).filter(card => !excludedIds.has(card?.explanationId)) }));
  const worstRow = report.worstRow ? { ...report.worstRow,
    explanations: (report.worstRow.explanations || []).filter(card => !excludedIds.has(card?.explanationId)) } : null;
  return { ...report, organizations, worstRow };
}

/**
 * 월간 원 조회가 전사일 때 대표 조직 밖의 수락 원문도 같은 근거로 표시한다.
 * Args: report(조회 조직을 보존한 월간 자료), interpretation(동일 실행의 해석), comparisonMarkup(같은 조회의 조직 비교표 HTML).
 * Returns: 대표 손익·추가 조직 원문 markup, 실제 표시 cards, 모호한 excludedIds. scope 미확인/조직 조회는 확장하지 않는다.
 * Raises: 없음. Side Effects: 없음. 대표 조직 선택과 원 조회 범위를 구분하고 금액을 합산하지 않는다.
 */
function monthlyResponseParts(report, interpretation, comparisonMarkup) {
  let markup = pnlAnswerMarkup(report, interpretation);
  const excludedIds = new Set();
  if (!markup) return { markup: '', cards: [], excludedIds };
  let row = report.selectedOrganizationId
    ? report.organizations.find(item => item.organization.id === report.selectedOrganizationId) : report.worstRow;
  const queriedRows = report.queriedOrganizationId === null ? report.organizations
    : typeof report.queriedOrganizationId === 'string' ? report.organizations.filter(item => item.organization.id === report.queriedOrganizationId) : row ? [row] : [];
  const identifiers = queriedRows.flatMap(item => (item.explanations || []).map(card => card?.explanationId))
    .filter(id => typeof id === 'string' && /^[1-9][0-9]*$/.test(id));
  for (const id of identifiers) if (identifiers.indexOf(id) !== identifiers.lastIndexOf(id)) excludedIds.add(id);
  if (excludedIds.size) {
    report = withoutMonthlyExplanations(report, excludedIds);
    row = report.selectedOrganizationId ? report.organizations.find(item => item.organization.id === report.selectedOrganizationId) : report.worstRow;
    markup = pnlAnswerMarkup(report, interpretation)
      + explanationNoticeMarkup('같은 소명 ID가 월간 근거에 중복되어 해당 원문을 제외했습니다. 소명 연결을 다시 확인해 주세요.');
  }
  markup += comparisonMarkup;
  const primary = matchedExplanations(report, row);
  if (report.queriedOrganizationId !== null || typeof report.evidenceId !== 'string' || !report.evidenceId) return { markup, cards: primary, excludedIds };
  if (report.explanationScope?.status !== 'AVAILABLE') return { markup: markup
    + explanationNoticeMarkup('전사 수락 소명의 조회 범위를 확인하지 못해 추가 조직 원문을 표시하지 않았습니다.'), cards: primary, excludedIds };
  const otherRows = report.organizations.filter(item => item.organization.id !== row?.organization.id);
  const cards = otherRows.flatMap(item => matchedExplanations(report, item).map(card => ({ ...card, evidenceId: report.evidenceId })));
  const partial = otherRows.some(item => !['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE'].includes(item.explanationStatus)
    || Number.isSafeInteger(item.acceptedCount) && item.acceptedCount > matchedExplanations(report, item).length);
  const supplement = { kind: 'EXPLANATION_ANSWER', basis: report.basis, cards, evidenceIds: [report.evidenceId],
    status: 'AVAILABLE', planSubmissionVerified: report.explanationScope?.planSubmissionVerified === true,
    ...(partial ? { message: '일부 조직의 수락 소명 연결을 확인하지 못했습니다. 확인된 원문만 표시합니다.' } : {}) };
  const visible = matchedExplanationAnswers(supplement);
  if (visible.length !== cards.length) supplement.message = '일부 조직의 수락 소명 연결을 확인하지 못했습니다. 확인된 원문만 표시합니다.';
  return { markup: markup + (visible.length ? explanationAnswerMarkup(supplement) : explanationNoticeMarkup(supplement.message)),
    cards: [...primary, ...visible], excludedIds };
}

/**
 * 같은 실행의 월간 손익과 별도 수락 소명을 손실 없이 하나의 답변으로 조합한다.
 * Args: monthlyReport(검증된 월간 손익 또는 null), explanationReport(검증된 소명 조회 또는 null),
 *   interpretation(같은 실행의 해석 원문), comparisonMarkup(같은 조회의 내부 비교표 HTML).
 * Returns: 손익·전사 조회의 다른 조직 원문·별도 소명 원문·조회 제한 HTML. 지원하는 자료가 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 같은 기준에서 실제 표시된 완전히 동일한 소명만 중복 제거하며,
 * 같은 ID의 원문·조직·금액 충돌은 양쪽 표시에서 제외한다. 해석은 한 번만 표시한다.
 */
export function pnlResponseMarkup(monthlyReport, explanationReport, interpretation = '', comparisonMarkup = '') {
  const parts = monthlyResponseParts(monthlyReport, interpretation, comparisonMarkup), monthly = parts.markup;
  if (!monthly) return explanationAnswerMarkup(explanationReport, interpretation);
  if (!explanationAnswerMarkup(explanationReport)) return monthly;
  if (monthlyReport.basis.id == null || explanationReport.basis.id == null
    || String(monthlyReport.basis.id) !== String(explanationReport.basis.id)
    || monthlyReport.basis.year !== explanationReport.basis.year || monthlyReport.basis.month !== explanationReport.basis.month) {
    return monthly + explanationNoticeMarkup('소명 근거의 확정본 또는 기준월이 달라 원문을 연결하지 않았습니다. 같은 기준으로 다시 조회해 주세요.')
      + explanationNoticeMarkup(explanationReport.message);
  }
  const displayed = parts.cards, added = matchedExplanationAnswers(explanationReport);
  const duplicates = new Set(), conflicts = new Set(parts.excludedIds);
  for (const card of added) {
    const matches = displayed.filter(item => item.explanationId === card.explanationId);
    if (matches.length === 1 && sameExplanation(matches[0], card)) duplicates.add(card.explanationId);
    else if (matches.length) conflicts.add(card.explanationId);
  }
  let content = monthly;
  if (conflicts.size) {
    content = monthlyResponseParts(withoutMonthlyExplanations(monthlyReport, conflicts), interpretation, comparisonMarkup).markup
      + explanationNoticeMarkup('같은 소명 ID의 원문·조직·기간·항목·금액이 일치하지 않아 해당 소명을 제외했습니다. 원문 연결을 다시 확인해 주세요.');
  }
  const remaining = explanationReport.cards.filter(card => !duplicates.has(card?.explanationId) && !conflicts.has(card?.explanationId));
  if (added.length && !added.some(card => !duplicates.has(card.explanationId) && !conflicts.has(card.explanationId))) {
    return content + explanationNoticeMarkup(explanationReport.message);
  }
  return content + explanationAnswerMarkup({ ...explanationReport, cards: remaining });
}

/**
 * 손익 상태에서 확인할 항목과 같은 기준에 묶인 화면 탐색 버튼을 만든다.
 * Args: report(검증된 월간 보고), row(선택 조직 또는 null), actual/gap(원 금액).
 * Returns: 판단·검토 항목·화면 이동 요청 HTML.
 * Raises: 없음. Side Effects: 없음. 실제 조회·소명 발송·계획 변경은 실행하지 않는다.
 */
function decisionMarkup(report, row, actual, gap) {
  const decision = pnlDecision({ actualWon: actual, gapWon: gap, organization: Boolean(row),
    explanationStatus: row?.explanationStatus, matchedExplanations: matchedExplanations(report, row).length,
    planSubmissionVerified: report.explanationScope?.planSubmissionVerified });
  return `<section class="pnl-answer-decision" aria-label="판단과 다음 확인"><span>다음 확인</span><strong>${esc(decision.title)}</strong><ul>${decision.checks.map(check => `<li>${esc(check)}</li>`).join('')}</ul><button type="button" data-pnl-answer-action="${decision.action}" data-pnl-answer-basis="${esc(report.basis.id)}" data-pnl-answer-year="${esc(report.basis.year)}" data-pnl-answer-month="${esc(report.basis.month)}" data-pnl-answer-organization="${esc(row?.organization.id || '')}">${esc(decision.actionLabel)} <span aria-hidden="true">↗</span></button></section>`;
}

/**
 * 선택 확정본·승인 계획의 출처와 실제 미확인 사항을 접힌 영역에 보존한다.
 * Args: report(검증된 월간 보고), row(선택 행 또는 null).
 * Returns: 근거·확인사항 HTML. 기간이나 계획 제출본 식별자를 만들어 내지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function provenanceMarkup(report, row) {
  const source = report.planSource || {};
  const period = source.year && source.fromMonth && source.toMonth
    ? `${source.year}년 ${source.fromMonth === source.toMonth ? `${source.fromMonth}월` : `${source.fromMonth}~${source.toMonth}월`}` : '기간 미확인';
  return `<details class="pnl-answer-details"><summary>근거·확인사항</summary><div class="pnl-answer-detail-body"><dl class="pnl-answer-sources"><div><dt>확정본</dt><dd>${esc(report.basis.label || report.basis.id)}</dd></div><div><dt>비교 계획</dt><dd>${esc(source.label || '출처 미확인')} · ${esc(period)}</dd></div><div><dt>출처</dt><dd>${esc(source.system || '미확인')}${source.path ? `<small>${esc(source.path)}</small>` : ''}</dd></div></dl><p class="pnl-answer-note">기준월 비교 · 차이 = 실적 − 계획</p>${source.amountDerivation === 'ACTUAL_MINUS_BACKEND_DIFFERENCE' ? '<p class="pnl-answer-note">계획액은 기존 API의 실적과 계획 차이로 서버에서 복원했습니다.</p>' : ''}${report.explanationScope?.planSubmissionVerified === false ? '<p class="pnl-answer-note">소명과 손익의 계획 제출본 일치 여부는 확인되지 않았습니다.</p>' : ''}${row?.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '<p class="pnl-answer-note">소명 조회는 임계값 초과 항목 범위입니다. 전체 소명의 부재를 뜻하지 않습니다.</p>' : ''}${report.rankingStatus !== 'COMPLETE' ? '<p class="pnl-answer-note">일부 비교값이 없어 전체 조직의 미달 순위를 확정할 수 없습니다.</p>' : ''}</div></details>`;
}

/**
 * 검증된 월간 보고에서 대표 비교와 표시할 최대 미달 여부를 정한다.
 * Args: report(검증된 월간 보고). Returns: 표시 값과 대표 조직 또는 null.
 * Raises: 없음. Side Effects: 없음. 조회 밖의 순위를 만들지 않는다.
 */
export function pnlAnswerSelection(report) {
  if (!report?.basis || report.period !== 'MONTH' || report.unit !== 'KRW'
    || report.comparison !== 'ACTUAL_VS_PLAN' || !Array.isArray(report.organizations)) return null;
  const selected = report.selectedOrganizationId;
  const row = selected ? report.organizations.find(item => item.organization.id === selected) : report.worstRow || null;
  if (selected && !row) return null;
  const actual = row ? row.actualWon : report.total?.op, gap = row ? row.gapWon : report.total?.vsPlanAmount;
  if (!row && exactWon(actual) === '—' && exactWon(gap) === '—') return null;
  const whole = report.queriedOrganizationId === null || (report.queriedOrganizationId === undefined && !selected);
  const worst = Boolean(whole && row && row.organization.id === report.worstRow?.organization.id
    && report.rankingStatus === 'COMPLETE');
  return { row, actual, gap, worst };
}

/**
 * 같은 실행의 검증된 손익 근거를 핵심 차이·비교표·차트 중심의 카드로 만든다.
 * Args: report(monthlyPnlReport가 검증한 보고), content(같은 실행의 모델 해석 원문).
 * Returns: 안전한 카드 HTML. 근거 또는 명시된 선택 조직이 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 모델 문장에서 금액·조직을 추출하지 않는다.
 */
export function pnlAnswerMarkup(report, content = '') {
  const selection = pnlAnswerSelection(report);
  if (!selection) return '';
  const { row, actual, gap, worst } = selection;
  const plan = row ? row.planWon : null;
  const tone = moneyState(gap), actualState = moneyState(actual);
  const gapLabel = { positive: '계획 상회', negative: '계획 미달', zero: '계획 일치', missing: '계획 비교 미확인' }[tone];
  const status = { positive: '영업이익', negative: '영업손실', zero: '영업이익 0', missing: '실적 미확인' }[actualState];
  const company = row && (exactWon(report.total?.op) !== '—' || exactWon(report.total?.vsPlanAmount) !== '—')
    ? `<section class="pnl-answer-company" aria-label="같은 기준월 전사 참고"><header><strong>전사 참고</strong><span>같은 기준월</span></header><dl><div><dt>영업이익</dt><dd>${amountMarkup(report.total?.op)}<small>억원</small></dd></div><div><dt>계획 대비</dt><dd>${amountMarkup(report.total?.vsPlanAmount, true)}<small>억원</small></dd></div></dl><p>전사 합계 · 위 조직 수치와 구분</p></section>` : '';
  const interpretation = typeof content === 'string' && content.trim()
    ? `<details class="pnl-answer-details"><summary>해석</summary><div class="pnl-answer-detail-body pnl-answer-interpretation">${content.trim().split(/\n\s*\n/).map(paragraph => `<p>${esc(paragraph).replaceAll('\n', '<br>')}</p>`).join('')}</div></details>` : '';
  return `<section class="pnl-answer-card" aria-label="${esc(row?.organization.name || '전사')} 월간 영업이익 비교"><header class="pnl-answer-heading"><span>${esc(report.basis.year)}년 ${esc(report.basis.month)}월 · 기준월</span><h3>${esc(row?.organization.name || '전사 영업이익')}</h3></header><div class="pnl-answer-headline" data-tone="${tone}"><span>${gapLabel}</span><strong>${amountMarkup(gap, true)}${tone !== 'missing' ? '<small>억원</small>' : ''}</strong><div class="pnl-answer-tags"><span data-state="${actualState}">${status}</span>${worst ? '<span>최대 미달 조직</span>' : ''}${report.explanationScope?.planSubmissionVerified === false ? '<span class="is-unverified">계획본 연결 미확인</span>' : ''}</div></div>${comparisonChart(plan, actual)}${comparisonTable(plan, actual, gap)}${explanationMarkup(report, row)}${decisionMarkup(report, row, actual, gap)}${company}<div class="pnl-answer-footnotes">${provenanceMarkup(report, row)}${interpretation}</div></section>`;
}
