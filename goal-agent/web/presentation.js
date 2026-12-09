/**
 * 외부 문자열을 템플릿의 텍스트·속성 위치에 안전하게 표시한다.
 * Args: value(표시할 값).
 * Returns: HTML 예약 문자를 이스케이프한 문자열.
 * Raises: 없음. Side Effects: 없음.
 */
export function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

/**
 * 서버의 십진수 억 단위를 화면용 정수 문자열로 표시한다.
 * Args: value(십진수 문자열 또는 null), signed(양수에 + 표시 여부).
 * Returns: 단위 없는 반올림 표시. 1 미만은 범위 문구, 미확인 값은 —.
 * Raises: 없음. Side Effects: 없음. 원값은 유지하며 단위 포함 화면에는 formatCompactNumber를 사용한다.
 */
export function formatEok(value, signed = false) {
  return formatCompactNumber(value, { signed });
}

/**
 * API 응답에서 사람이 읽을 수 있는 텍스트만 추출한다.
 * Args: value(문자열 또는 label/message/text를 가진 객체).
 * Returns: 텍스트. 구조가 맞지 않으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음.
 */
export function readable(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  for (const key of ['message', 'text', 'label', 'title', 'reason']) {
    if (typeof value[key] === 'string') return value[key];
  }
  return '';
}

/**
 * 목표 계산 또는 목표 없는 손익 조회 분석의 최소 표시 계약을 검증한다.
 * Args: value(API 분석 객체).
 * Returns: 검증된 원본 분석 객체.
 * Raises: Error: 필수 구조·ID·목표 계산 금액 누락 또는 조회/계산 범위가 섞인 경우.
 * Side Effects: 없음. 금액이나 누락 값을 만들어 보완하지 않는다.
 */
export function validateAnalysis(value) {
  if (!value || typeof value.id !== 'string' || !Number.isInteger(value.revision) || !value.basis) {
    throw new Error('분석 결과의 기준본·버전 정보를 확인할 수 없습니다.');
  }
  if (value.mode === 'PNL_QUERY') {
    if (value.goal !== null || value.metrics !== null) throw new Error('손익 조회와 목표 계산의 범위를 확인할 수 없습니다.');
  } else {
    if (!value.goal || !value.metrics) throw new Error('분석 결과의 목표·계산 정보를 확인할 수 없습니다.');
    for (const key of ['currentEok', 'gapEok', 'projectedEok', 'residualEok', 'gainEok', 'salesEok', 'salesGainEok', 'costEok']) {
      if (formatEok(value.metrics[key]) === '—') throw new Error('서버 계산 결과에 확인되지 않은 금액이 있습니다.');
    }
  }
  for (const key of ['candidates', 'scenarios', 'evidence', 'warnings']) {
    if (!Array.isArray(value[key])) throw new Error('분석 결과의 근거 목록 형식이 올바르지 않습니다.');
  }
  return value;
}

/**
 * 현재 기준본에서 표시할 보호 조건 문구를 만든다.
 * Args: goal(서버의 목표·보호 조건).
 * Returns: 적용 중인 조건 문자열 배열.
 * Raises: 없음. Side Effects: 없음.
 */
export function constraintLabels(goal) {
  const labels = [];
  if (goal?.protectPeople) labels.push('인력 감축 제외');
  if (goal?.protectRD) labels.push('R&D 예산 축소 제외');
  return labels;
}

/**
 * 서버가 단위까지 확인한 사실을 화면용 정수와 조직·항목 표로 표시한다.
 * Args: facts(서버 fact 배열).
 * Returns: 이스케이프된 숫자·조직·항목 표. 유효한 사실이 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 원본 수치와 소명 원문을 수정하지 않는다.
 */
export function evidenceFacts(facts) {
  if (!Array.isArray(facts)) return '';
  let rows = '';
  for (const fact of facts) {
    if (typeof fact.display !== 'string' || !fact.display || !fact.label) continue;
    rows += `<tr><td>${escapeHtml(fact.subject || '조회 항목')}</td><th scope="row">${escapeHtml(fact.label)}</th><td class="num">${escapeHtml(displayCompactFact(fact))}</td></tr>`;
  }
  return rows ? `<div class="evidence-table-wrap"><table class="evidence-facts"><thead><tr><th>조직 / 항목</th><th>지표</th><th>조회값</th></tr></thead><tbody>${rows}</tbody></table></div>` : '';
}

/**
 * 같은 행의 조직에 연결된 실제 소명 원문을 표시한다.
 * Args: quotes(서버 quote 배열).
 * Returns: 안전한 원문 카드 HTML.
 * Raises: 없음. Side Effects: 없음. 원문을 요약하거나 인과를 추정하지 않는다.
 */
export function evidenceQuotes(quotes) {
  if (!Array.isArray(quotes)) return '';
  let html = '';
  for (const quote of quotes) {
    if (typeof quote.text !== 'string' || !quote.text) continue;
    html += `<blockquote class="evidence-quote"><header>${escapeHtml(quote.organizationName || '조직 미확인')}<span>실제 소명 원문</span></header><p>${escapeHtml(quote.text)}</p></blockquote>`;
  }
  return html;
}

/**
 * 확보한 근거 안에서 출처·조직·지표·소명 문구를 검색한다.
 * Args: items(서버 evidence 배열), query(검색어).
 * Returns: 일치한 원본 근거 배열. 검색은 추가 업무 조회를 실행하지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
export function filterEvidence(items, query) {
  if (!Array.isArray(items)) return [];
  const needle = String(query || '').trim().toLocaleLowerCase('ko-KR');
  if (!needle) return items;
  const matches = [];
  for (const evidence of items) {
    const terms = [readable(evidence.label), evidence.tool, evidence.source?.path];
    for (const fact of evidence.facts || []) terms.push(fact.subject, fact.label, fact.display);
    for (const quote of evidence.quotes || []) terms.push(quote.organizationName, quote.text);
    if (terms.join(' ').toLocaleLowerCase('ko-KR').includes(needle)) matches.push(evidence);
  }
  return matches;
}

/**
 * 답변에 인용된 월별 조회의 확정본·금액·소명 상태를 근거 표로 표시한다.
 * Args: evidence(검증된 월별 도구 관찰).
 * Returns: 같은 출처의 월별 영업이익 근거 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 금액 재계산·추가 조회를 수행하지 않는다.
 */
function timelineEvidenceMarkup(evidence) {
  const data = evidence.data, basis = data?.basis, params = evidence.source?.params;
  if (evidence.tool !== 'monthly_timeline' || !basis || data.period !== 'MONTHLY_SERIES' || data.unit !== 'KRW'
    || typeof basis.id !== 'string' || !Number.isInteger(basis.year) || !Number.isInteger(basis.month)
    || !Array.isArray(data.months) || !params || params.masterId !== basis.id || params.year !== basis.year) return '';
  const states = { NO_CONFIRMED_MASTER: '확정본 없음', AFTER_BASIS: '기준월 이후', UNAVAILABLE: '조회 미확인' };
  const rows = [];
  for (const month of data.months) {
    if (!Number.isInteger(month?.month) || month.month < 1 || month.month > 12) continue;
    const source = month.planSource;
    const sameScope = month.month <= basis.month && month.basis?.year === basis.year && month.basis.month === month.month
      && (month.month !== basis.month || month.basis.id === basis.id)
      && source?.year === basis.year && source.fromMonth === month.month && source.toMonth === month.month;
    if (month.status !== 'AVAILABLE' || !sameScope) {
      rows.push(`<tr><th scope="row">${month.month}월</th><td colspan="4">${states[month.status] || states.UNAVAILABLE}</td></tr>`);
      continue;
    }
    const values = ['planWon', 'actualWon', 'gapWon'].map(key => {
      const value = month.company?.[key];
      return `<td class="num">${typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? escapeHtml(value) : '미확인'}</td>`;
    }).join('');
    rows.push(`<tr><th scope="row">${month.month}월</th><td>${escapeHtml(month.basis.label || month.basis.id)}${source.label ? `<br>${escapeHtml(source.label)}` : ''}</td>${values}</tr>`);
  }
  if (!rows.length) return '';
  const scope = data.explanationScope;
  const explanation = scope?.status === 'AVAILABLE' && Number.isSafeInteger(scope.acceptedCount) && scope.acceptedCount >= 0
    ? `기준월 수락 소명 ${scope.acceptedCount}건` : '기준월 수락 소명 조회 미확인';
  return `<div class="evidence-table-wrap"><table class="evidence-facts"><caption>월별 영업이익 · 원</caption><thead><tr><th scope="col">월</th><th scope="col">확정본 · 계획 출처</th><th scope="col">계획</th><th scope="col">실적</th><th scope="col">차이</th></tr></thead><tbody>${rows.join('')}</tbody></table></div><p class="server-note">${explanation}</p>`;
}

/**
 * 조회 근거를 수치·소명 원문과 상세 출처 순으로 구성한다.
 * Args: items(서버 evidence 배열), query(선택한 조직·지표·원문 검색어).
 * Returns: 이스케이프된 근거 카드 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
export function evidenceCards(items, query = '') {
  if (!Array.isArray(items) || !items.length) return '<div class="empty-state">확인된 조회 근거가 아직 없습니다.</div>';
  let html = '';
  for (const evidence of items) {
    const label = readable(evidence.label) || evidence.tool || '조회 근거';
    const path = evidence.source?.path ?? '';
    const params = evidence.source?.params ? JSON.stringify(evidence.source.params, null, 2) : '';
    const content = typeof evidence.data === 'string' ? evidence.data : JSON.stringify(evidence.data ?? {}, null, 2);
    let facts = Array.isArray(evidence.facts) ? evidence.facts : [];
    let quotes = Array.isArray(evidence.quotes) ? evidence.quotes : [];
    const needle = String(query).trim().toLocaleLowerCase('ko-KR');
    if (needle && ![label, evidence.tool, path].join(' ').toLocaleLowerCase('ko-KR').includes(needle)) {
      const matchingFacts = [], matchingQuotes = [];
      for (const fact of facts) if ([fact.subject, fact.label, fact.display].join(' ').toLocaleLowerCase('ko-KR').includes(needle)) matchingFacts.push(fact);
      for (const quote of quotes) if ([quote.organizationName, quote.text].join(' ').toLocaleLowerCase('ko-KR').includes(needle)) matchingQuotes.push(quote);
      facts = matchingFacts; quotes = matchingQuotes;
    }
    const timelineSummary = needle ? '' : timelineEvidenceMarkup(evidence);
    const factSummary = timelineSummary || evidenceFacts(facts.slice(0, 6));
    const quoteSummary = evidenceQuotes(quotes.slice(0, 2));
    const moreFacts = timelineSummary ? facts : facts.slice(6);
    html += `<section class="source-card"><div class="source-top"><div><h3>${escapeHtml(label)}</h3><p>${escapeHtml(evidence.capturedAt || '')}</p></div><span class="source-count">수치 ${facts.length} · 원문 ${quotes.length}</span></div>${factSummary}${quoteSummary}${!factSummary && !quoteSummary ? '<p class="server-note">이 자료에는 표시용 수치·소명 원문이 없습니다. 조회 조건과 원본을 확인하세요.</p>' : ''}${moreFacts.length || quotes.length > 2 ? `<details class="evidence-more"><summary>이 자료의 수치·소명 모두 보기</summary>${evidenceFacts(moreFacts)}${evidenceQuotes(quotes.slice(2))}</details>` : ''}<details class="evidence-source"><summary>조회 조건과 원본 데이터</summary><dl><dt>조회 출처</dt><dd class="report-evidence-link">${escapeHtml(path || '서버 도구 관찰')}</dd><dt>조회 조건</dt><dd>${escapeHtml(params || '해당 없음')}</dd></dl><pre class="evidence-raw">${escapeHtml(content)}</pre></details></section>`;
  }
  return html;
}
import { displayCompactFact, formatCompactNumber } from './display-numbers.js';
