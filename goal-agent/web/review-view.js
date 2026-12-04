import { escapeHtml as esc } from './presentation.js';
import { formatWonEok } from './review-cases.js';

/**
 * 확인된 상태 라벨을 안전한 색상 배지로 표시한다.
 * Args: status(어댑터 상태 객체). Returns: 상태 배지 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function statusBadge(status) {
  const tone = ['attention', 'warning', 'danger', 'waiting', 'muted', 'success', 'aligned', 'neutral', 'info'].includes(status?.tone) ? status.tone : 'neutral';
  return `<span class="review-status" data-tone="${tone}"><i aria-hidden="true"></i>${esc(status?.label || '아직 확인 전')}</span>`;
}

/**
 * 실제 조회된 기간을 표시하며 누락된 시점을 추정하지 않는다.
 * Args: period(시작·종료 월). Returns: 사람이 읽는 기간 문자열.
 * Raises: 없음. Side Effects: 없음.
 */
function periodLabel(period) {
  const from = period?.from || period?.baseMonth;
  const to = period?.to;
  if (from && to && from !== to) return `${from} — ${to}`;
  return from || to || '기간 확인 필요';
}

/**
 * 원 금액을 억 원 단위로 표시하며 미확인 값을 0으로 바꾸지 않는다.
 * Args: value(원 단위 문자열 또는 null), signed(부호 표시 여부).
 * Returns: 금액 HTML. Raises: 없음. Side Effects: 없음.
 */
function money(value, signed = false) {
  const formatted = formatWonEok(value, signed);
  return formatted === '—' ? '<span class="review-unknown">미확인</span>' : `<span class="num">${esc(formatted)}</span>`;
}

/**
 * 실제 관찰과 같은 소명 식별자로 연결된 설명·숫자·검토 의견만 고른다.
 * Args: item(정규화된 검토 사건). Returns: 연결된 원문·월별 관찰·기획 의견과 표시 상태.
 * Raises: 없음. Side Effects: 없음. 문장 유사도나 계획 차이로 인과관계를 추정하지 않는다.
 */
function connectionEvidence(item) {
  const evidenceIds = new Set(item.evidenceIds || []);
  const claims = (item.claims || []).filter((claim) => claim.text && claim.explanationId && claim.evidenceId && evidenceIds.has(claim.evidenceId));
  const notes = (item.planningNotes || []).filter((note) => note.text && note.explanationId && note.evidenceId && evidenceIds.has(note.evidenceId)
    && claims.some((claim) => claim.explanationId === note.explanationId && (!note.month || note.month === claim.month) && (!note.orgName || note.orgName === claim.orgName)));
  const hasMonthlySource = Boolean(item.hasDetail && item.detailEvidenceId && evidenceIds.has(item.detailEvidenceId) && item.orgName && item.item);
  const months = hasMonthlySource ? (item.months || []).filter((row) => row.month && (row.state === 'CONFIRMED' && row.actualWon != null || row.state === 'UNCONFIRMED' && row.estimateWon != null)) : [];
  const numericClaims = claims.filter((claim) => claim.orgName === item.orgName && months.some((row) => row.month === claim.month));
  const matchedClaim = numericClaims.find((claim) => notes.some((note) => note.explanationId === claim.explanationId)) || numericClaims[0] || claims.find((claim) => notes.some((note) => note.explanationId === claim.explanationId)) || claims[0];
  const matchedNotes = matchedClaim ? notes.filter((note) => note.explanationId === matchedClaim.explanationId) : [];
  const hasNumbers = Boolean(matchedClaim && numericClaims.includes(matchedClaim));
  const hasPlanning = matchedNotes.length > 0;
  return { claims, notes, months, matchedClaim, matchedNotes, hasNumbers, hasPlanning,
    complete: hasNumbers && hasPlanning,
    summary: hasNumbers && hasPlanning ? '조직 설명 · 월별 숫자 · 기획 의견이 같은 소명으로 이어져 있어요.'
      : hasNumbers ? '설명에 월별 숫자가 연결됐어요. 기획팀 의견을 더 확인해 주세요.'
        : matchedClaim ? '소명 원문은 확보했어요. 대상 월의 숫자를 더 연결해야 해요.' : '이 소명의 원문과 숫자를 아직 함께 확인하지 않았어요.' };
}

/**
 * 원문 대상 월과 후속 월에서 실제 조회한 금액을 짧게 보여 준다.
 * Args: linked(동일 사건의 연결 정보). Returns: 월별 관찰 요약 HTML.
 * Raises: 없음. Side Effects: 없음. 수치를 합산하거나 거래 반영액으로 바꾸지 않는다.
 */
function linkedNumbersMarkup(linked) {
  if (!linked.hasNumbers) return '<p class="review-missing">소명 대상 월과 대응하는 숫자가 아직 연결되지 않았어요.</p><small class="review-stage-note">원문이 있어도 월별 자료의 연결은 따로 확인합니다.</small>';
  const origin = linked.months.find((row) => row.month === linked.matchedClaim.month);
  const rows = [origin, ...linked.months.filter((row) => row.month > origin.month)].slice(0, 3);
  let html = '<dl class="review-linked-numbers">';
  for (const row of rows) {
    const confirmed = row.state === 'CONFIRMED';
    html += `<div><dt>${esc(row.month)}<small>${row === origin ? '소명 대상 월' : '후속 관찰 월'}</small></dt><dd><span>${confirmed ? '실적' : '미확정 추정'}</span><strong>${money(confirmed ? row.actualWon : row.estimateWon)}</strong>${row.planWon != null ? `<small>계획 ${money(row.planWon)}</small>` : '<small>계획 미확인</small>'}</dd></div>`;
  }
  return `${html}</dl><p class="review-stage-note">같은 추적 건의 조직·항목·대상 월로 연결한 관찰입니다.</p>`;
}

/**
 * 자료를 이어 붙인 기준과 연결하지 못한 부분을 사람이 읽는 말로 설명한다.
 * Args: item(검토 사건), linked(검증된 연결 정보), basisLabel(현재 분석 기준명). Returns: 접힌 연결 근거 HTML.
 * Raises: 없음. Side Effects: 없음. 월별 확정본과 현재 분석 기준을 동일 버전으로 간주하지 않는다.
 */
function connectionProofMarkup(item, linked, basisLabel) {
  const matched = linked.matchedClaim;
  const recordedVersions = linked.months.filter((row) => row.masterId != null || row.masterSeq != null).length;
  return `<details class="review-connection-proof"><summary>연결 근거 확인 <span>무엇을 기준으로 이어졌나요?</span></summary><dl><div><dt>조직 · 항목</dt><dd>${esc(item.orgName || '조직 미확인')}${item.item ? ` · ${esc(item.item)}` : ' · 항목 미확인'}<small>${linked.hasNumbers ? '같은 추적 상세에서 받은 원문과 월별 자료입니다.' : '월별 수치와의 대응은 아직 확인 전입니다.'}</small></dd></div><div><dt>대상 월</dt><dd>${esc(matched?.month || '원문 대상 월 미확인')}<small>${linked.hasNumbers ? '이 회신의 대상 월과 월별 관찰의 월이 일치합니다.' : '소명 대상 월에 해당하는 관찰을 더 연결해야 합니다.'}</small></dd></div><div><dt>분석 기준</dt><dd>${esc(basisLabel || '기준본 미확인')}<small>월별 숫자는 각 월의 확정본 또는 추정 자료입니다. ${recordedVersions ? `${recordedVersions}개 월에 원천 기준본 정보가 있습니다.` : '원천 월별 기준본 정보는 아직 미확인입니다.'}</small></dd></div><div><dt>기획 의견 대응</dt><dd>${linked.hasPlanning ? '같은 소명에 대한 검토 기록' : '같은 소명에 대한 검토 의견 미연결'}<small>${linked.hasPlanning ? '조직 원문과 검토 의견의 소명 식별자가 같고, 둘 다 조회 출처에 연결되어 있습니다.' : '기획팀 의견이 다른 회신에 달렸거나 대응이 확인되지 않으면 연결된 것으로 표시하지 않습니다.'}</small></dd></div></dl><p class="review-proof-boundary">여기서 확인하는 것은 자료 사이의 연결입니다. 설명한 원인이 금액 변화를 만들었는지, 같은 거래가 실제 반영됐는지는 별도 근거가 필요합니다.</p></details>`;
}

/**
 * 조회한 사건을 선택 가능한 요약 목록으로 만든다.
 * Args: cases(조회 사건 배열), selectedKey(선택된 사건 키).
 * Returns: 사건 선택 버튼 HTML. Raises: 없음. Side Effects: 없음.
 */
export function reviewListMarkup(cases, selectedKey) {
  if (!cases?.length) return '<div class="review-list-empty"><strong>일치하는 소명이 없어요.</strong><p>검색어나 확인 상태를 바꿔 보세요.</p></div>';
  let html = '';
  for (const item of cases) {
    const selected = item.key === selectedKey;
    const period = periodLabel(item.period);
    html += `<button class="review-case${selected ? ' is-selected' : ''}" data-review-select="${esc(item.key)}" aria-pressed="${selected}"><span class="review-case-top">${statusBadge(item.status)}<span class="review-case-arrow" aria-hidden="true">↗</span></span><strong>${esc(item.title || '소명 검토')}</strong><span class="review-case-org">${esc(item.orgName || '조직 확인 필요')}${item.item ? `<span>·</span>${esc(item.item)}` : ''}</span><span class="review-case-foot"><span>${period === '기간 확인 필요' ? '추적 목록의 요약' : esc(period)}</span><span>${item.hasDetail ? '원문 연결됨' : '상세 확인 전'}</span></span></button>`;
  }
  return html;
}

/**
 * 실제 원문과 역할·월을 보존해 접을 수 있는 인용 목록으로 표시한다.
 * Args: claims(정규화된 원문 배열). Returns: 인용 HTML.
 * Raises: 없음. Side Effects: 없음. 원문을 요약하거나 판정을 만들지 않는다.
 */
function claimMarkup(claims) {
  if (!claims?.length) return '<p class="review-missing">연결된 조직 소명 원문을 아직 확인하지 않았어요.</p>';
  let html = '';
  for (const claim of claims) {
    const text = String(claim.text || '');
    if (!text) continue;
    html += `<blockquote class="review-quote"><div class="review-quote-meta"><span>${esc(claim.orgName || '조직 소명')}</span><time>${esc(claim.month || '')}</time></div><p class="review-quote-preview${text.length > 140 ? ' is-clamped' : ''}">${esc(text)}</p>${text.length > 140 ? `<details><summary>소명 원문 전체 보기</summary><p>${esc(text)}</p></details>` : ''}</blockquote>`;
  }
  return html || '<p class="review-missing">연결된 조직 소명 원문이 없습니다.</p>';
}

/**
 * 실제 기획 검토 메모만 표시하고 AI 해석과 구분한다.
 * Args: notes(원천 API와 연결된 검토 메모 배열), state(조회·기재 상태). Returns: 메모 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
function planningMarkup(notes, state) {
  if (!notes?.length) return `<div class="review-missing-note"><span class="review-outline-label">${state === 'EMPTY' ? '검토 의견 미기재' : '검토 의견 미확인'}</span><p>${state === 'EMPTY' ? '조회한 검토 기록에 별도의 의견이 기재되지 않았어요.' : '현재 자료에 기획팀의 검토 의견이 연결되지 않았어요.'}</p><small>Agent 해석은 기획팀의 승인이나 의견을 대신하지 않습니다.</small></div>`;
  let html = '';
  for (const note of notes) {
    if (!note.text) continue;
    html += `<blockquote class="review-planning-note"><span class="review-outline-label">기획팀 검토 원문 · 현재 저장본</span><p>${esc(note.text)}</p>${note.approvedLabel || note.verdict ? `<small>${esc(note.approvedLabel || note.verdict)}</small>` : ''}</blockquote>`;
  }
  return html || '<p class="review-missing">원천 자료에 검토 의견이 기재되지 않았습니다.</p>';
}

/**
 * 확정 실적·추정·누락 월을 서로 다른 상태로 표시한다.
 * Args: months(원천 월별 수치 배열). Returns: 월별 비교 표 HTML.
 * Raises: 없음. Side Effects: 없음. 차액·누적액을 브라우저에서 계산하지 않는다.
 */
function monthTableMarkup(months) {
  if (!months?.length) return '<p class="review-missing">월별 비교 자료를 아직 연결하지 않았어요.</p>';
  let rows = '';
  for (const row of months) {
    const confirmed = row.state === 'CONFIRMED';
    const estimated = row.state === 'UNCONFIRMED';
    const label = confirmed ? '확정 실적' : estimated ? '미확정 추정' : '자료 없음';
    const amount = confirmed ? row.actualWon : estimated ? row.estimateWon : null;
    rows += `<tr><th scope="row">${esc(row.month || '월 미확인')}<span class="review-month-state" data-state="${confirmed ? 'confirmed' : estimated ? 'estimated' : 'missing'}">${label}</span></th><td>${money(row.planWon)}</td><td>${money(amount)}</td><td>${money(confirmed || estimated ? row.differenceWon : null, true)}</td><td>${money(confirmed || estimated ? row.cumulativeWon : null, true)}</td></tr>`;
  }
  return `<div class="review-table-scroll"><table class="review-month-table"><caption>월별 계획과 실적·추정 비교 · 단위: 억 원</caption><thead><tr><th scope="col">대상 월 / 상태</th><th scope="col">계획</th><th scope="col">실적 · 추정</th><th scope="col">계획 차이</th><th scope="col">누적 차이</th></tr></thead><tbody>${rows}</tbody></table></div><p class="review-table-note">확정 전 월은 추정값입니다. 이 표의 차이는 항목 전체의 계획 차이이며, 같은 정산 건의 반영액을 뜻하지 않습니다.</p>`;
}

/**
 * 소명 수락·추진 승인·효과 확인을 독립적인 확인 단계로 표시한다.
 * Args: approvals(확인된 업무 단계), context(소명 판정 대상 월·조직). Returns: 상태 구분 HTML.
 * Raises: 없음. Side Effects: 없음. 인사이트 판정으로 승인 단계를 승격하지 않는다.
 */
function approvalMarkup(approvals, context) {
  const explanation = { ACCEPTED: '수락 이력 확인', PENDING: '검토 대기', REJECTED: '보완·반려 이력 확인' }[approvals?.explanation] || '이력 미확인';
  const subject = [context?.month, context?.orgName].filter(Boolean).join(' ');
  return `<div class="review-approval-row" aria-label="서로 다른 업무 확인 단계"><div><span class="review-stage-index">01</span><span>소명 수락</span><strong>${explanation}</strong></div><div><span class="review-stage-index">02</span><span>추진 승인</span><strong>이력 미연결</strong></div><div><span class="review-stage-index">03</span><span>실현 효과 확인</span><strong>거래 근거 미연결</strong></div></div>${subject ? `<p class="review-approval-context">소명 판정 대상: ${esc(subject)} 회신</p>` : ''}`;
}

/**
 * 선택한 사건의 원문·검토·수치·후속 질문을 한 장의 검토 화면으로 만든다.
 * Args: item(선택 사건), options(note: 탭의 사용자 메모, locked: 조회 동작 잠금, answer: 선택 사건의 근거를 인용한 최신 Agent 답변).
 * Returns: 안전한 상세 검토 HTML. Raises: 없음. Side Effects: 없음.
 */
export function reviewDetailMarkup(item, { note = '', locked = false, answer = '' } = {}) {
  if (!item) return '<div class="review-unselected"><span>CASE REVIEW</span><h2>검토할 소명을 선택하세요.</h2><p>조직의 설명과 숫자를 같은 흐름으로 확인할 수 있어요.</p></div>';
  const key = esc(item.key);
  const disabled = locked ? ' disabled' : '';
  const balance = item.balance || {};
  const scoped = balance.scope === 'ITEM_PLAN_VARIANCE_REFERENCE';
  const hasOriginDifference = scoped && balance.originDifferenceWon != null;
  const useObservedGap = !hasOriginDifference && item.observedGapWon != null;
  const firstDifference = hasOriginDifference ? balance.originDifferenceWon : useObservedGap ? item.observedGapWon : null;
  const question = item.nextQuestion || '소명한 내용의 반영 시점과 금액을 확인할 근거를 정리해 주세요.';
  const assessment = item.assessment?.text || item.assessment?.reason;
  const latestAnswer = typeof answer === 'string' && answer.trim() ? answer.trim() : '';
  const assessmentText = latestAnswer || assessment || (item.hasDetail ? '연결한 자료를 바탕으로 추가 검토를 요청할 수 있어요.' : '상세 근거를 연결하면 기존 추적 판정을 함께 확인할 수 있어요.');
  const balanceNote = balance.scopeNote || (item.hasDetail && balance.originDifferenceWon == null && balance.cumulativeDifferenceWon == null ? '원천 자료에 요약 금액이 제공되지 않았습니다. 아래 월별 자료를 함께 확인하세요.' : '');
  const basisLabel = typeof item.basis === 'string' ? item.basis : item.basis?.label;
  const linked = connectionEvidence(item);
  const primaryClaim = linked.matchedClaim || (item.claims || []).find((claim) => claim.text);
  const otherClaims = (item.claims || []).filter((claim) => claim !== primaryClaim && claim.text);
  const otherNotes = linked.notes.filter((planningNote) => !linked.matchedNotes.includes(planningNote));
  let warnings = '';
  for (const warning of item.warnings || []) if (typeof warning === 'string' && warning) warnings += `<li>${esc(warning)}</li>`;
  return `<article class="review-sheet" aria-labelledby="reviewCaseTitle">
    <header class="review-sheet-head"><div class="review-sheet-eyebrow"><span>소명 검토 기록</span><span>${esc(basisLabel || '현재 분석 기준')}</span></div><div class="review-title-row"><div><p>${esc(item.orgName || '조직 확인 필요')}${item.item ? ` <span>/</span> ${esc(item.item)}` : ''}</p><h2 id="reviewCaseTitle">${esc(item.title || '소명 검토')}</h2></div>${statusBadge(item.status)}</div><div class="review-sheet-meta"><span>${periodLabel(item.period) === '기간 확인 필요' ? '목록 요약 · 상세 확인 전' : esc(periodLabel(item.period))}</span><span>조회 근거 ${(item.evidenceIds || []).length}건</span><button class="text-btn" data-review-source="${key}">연결 근거 보기 <span aria-hidden="true">↗</span></button></div></header>
    ${!item.hasDetail ? `<div class="review-load-callout"><div><strong>설명과 숫자를 함께 확인해 볼까요?</strong><p>목록에서 확인한 요약입니다. 해당 건의 원문과 월별 자료를 연결하면 검토 내용을 채울 수 있어요.</p></div><button class="btn dark small" data-review-detail="${key}"${disabled}>이 소명 자세히 확인</button></div>` : ''}
    <section class="review-evidence-connection" aria-labelledby="reviewConnectionTitle"><div class="review-connection-intro"><span class="review-outline-label">${linked.complete ? '세 자료 연결' : linked.hasNumbers || linked.matchedClaim ? '일부 자료 연결' : '연결 확인 전'}</span><h3 id="reviewConnectionTitle">${esc(linked.summary)}</h3></div><div class="review-connection-chain"><div class="review-connection-stage"><div class="review-section-title"><span>01</span><h3>조직의 설명</h3></div><span class="review-connection-label">${linked.matchedClaim ? '조회 출처에 연결된 원문' : primaryClaim ? '원문 있음 · 대응 확인 전' : '원문 미연결'}</span>${claimMarkup(primaryClaim ? [primaryClaim] : [])}${otherClaims.length ? `<details class="review-other-records"><summary>같은 건의 다른 회신 ${otherClaims.length}건</summary>${claimMarkup(otherClaims)}</details>` : ''}</div><div class="review-connection-stage"><div class="review-section-title"><span>02</span><h3>연결한 숫자</h3></div><span class="review-connection-label">${linked.hasNumbers ? '소명 대상 월과 일치' : '대상 월 자료 미연결'}</span>${linkedNumbersMarkup(linked)}</div><div class="review-connection-stage"><div class="review-section-title"><span>03</span><h3>기획팀 확인</h3></div><span class="review-connection-label">${linked.hasPlanning ? '같은 소명에 달린 검토 의견' : '같은 소명의 검토 의견 미연결'}</span>${planningMarkup(linked.matchedNotes, item.reviewNoteState)}${otherNotes.length ? `<details class="review-other-records"><summary>다른 회신에 연결된 검토 ${otherNotes.length}건</summary>${planningMarkup(otherNotes, 'PRESENT')}</details>` : ''}</div></div><p class="review-connection-boundary">자료 연결은 원인이나 거래 반영의 증명을 뜻하지 않습니다.</p>${connectionProofMarkup(item, linked, basisLabel)}</section>
    <section class="review-assessment"><div class="review-section-title"><span aria-hidden="true">✦</span><h3>연결된 자료를 읽은 Agent 의견</h3><span class="review-outline-label">${latestAnswer ? '이번 Agent 검토' : 'Agent 해석'} · 담당자 확인 전</span></div><p class="review-assessment-preview">${esc(assessmentText)}</p>${assessmentText.length > 180 ? `<details class="review-full-assessment"><summary>검토 내용 전체 보기</summary><p>${esc(assessmentText)}</p></details>` : ''}<p class="review-assessment-source">${latestAnswer ? '이 소명의 근거를 인용한 최신 검토' : '기존 소명 추적의 해석'} · 기획팀 승인 및 거래별 효과 확인과 구분합니다.</p>${latestAnswer && assessment ? `<details class="review-prior-assessment"><summary>기존 추적 판정</summary><p>${esc(assessment)}</p></details>` : ''}</section>
    <section class="review-supporting-details" aria-label="필요할 때 확인하는 수치와 업무 이력"><details class="review-month-details"><summary>월별 숫자 전체 보기 <span>${item.months?.length || 0}개월 자료</span></summary><dl class="review-variance-reference"><div><dt>${useObservedGap ? '소명 대상 차액' : '최초 계획 차이'}</dt><dd>${money(firstDifference, true)}</dd><small>${useObservedGap ? '선택한 비교 기준에서 확인한 차이' : '해당 항목의 계획 차이'}</small></div><div><dt>누적 계획 차이</dt><dd>${money(scoped ? balance.cumulativeDifferenceWon : null, true)}</dd><small>확인한 기간의 항목 전체 차이</small></div></dl>${balanceNote ? `<p class="review-source-note">${esc(balanceNote)}</p>` : ''}${monthTableMarkup(item.months)}</details><details class="review-approval-details"><summary>소명 수락과 승인 단계 확인</summary>${approvalMarkup(item.approvals, item.approvalContext)}</details></section>
    <section class="review-next"><div class="review-section-title"><span>→</span><h3>다음 확인으로 이어가기</h3></div><p class="review-next-question">${esc(question)}</p><label for="reviewNote">내 검토 메모 <span>선택</span></label><textarea id="reviewNote" data-review-note="${key}" rows="3" maxlength="1500" placeholder="추가로 확인할 조건이나 기획팀의 검토 방향을 적어 주세요."${disabled}>${esc(note)}</textarea><div class="review-next-footer"><p>이 메모는 현재 탭의 초안입니다.<br>검토를 요청하면 Agent에게 전달되며 업무 승인·발송으로 저장되지 않습니다.</p><button class="btn dark" data-review-ask="${key}"${disabled}>Agent에 이어서 검토 요청 <span aria-hidden="true">→</span></button></div></section>
    ${warnings ? `<details class="review-limitations"><summary>조회 범위와 판단 조건</summary><ul>${warnings}</ul></details>` : ''}
  </article>`;
}

/**
 * 로그인·분석·조회 전 상태를 숫자 예시 없이 안내한다.
 * Args: hasAnalysis(고정 분석 존재), hasActor(연결 계정 존재).
 * Returns: 빈 화면 HTML. Raises: 없음. Side Effects: 없음.
 */
export function reviewEmptyMarkup(hasAnalysis, hasActor) {
  const action = !hasActor ? '업무 계정 연결' : !hasAnalysis ? '검토 기준과 목표 설정' : '소명 검토 불러오기';
  return `<div class="review-welcome"><div class="review-welcome-mark" aria-hidden="true">↗</div><span class="review-eyebrow">FROM EXPLANATION TO DECISION</span><h2>설명과 숫자 사이,<br>판단할 근거를 연결합니다.</h2><p>조직이 설명한 내용에 어떤 숫자와 검토 의견이 연결됐는지,<br>같은 소명의 근거를 따라가며 확인하세요.</p><div class="review-welcome-flow"><span><b>01</b>조직의 설명</span><i aria-hidden="true">→</i><span><b>02</b>연결한 숫자</span><i aria-hidden="true">→</i><span><b>03</b>기획팀 확인</span></div><button class="btn dark" data-review-start>${action} <span aria-hidden="true">→</span></button><small>조회한 실제 자료의 연결 범위부터 보여 드립니다.</small></div>`;
}

/**
 * 금액이나 신뢰도를 합산하지 않고 실제 자료의 연결 건수를 요약한다.
 * Args: counts(어댑터가 계산한 목록 건수), cases(동일 기준의 검토 사건 배열). Returns: 연결 범위 요약 HTML.
 * Raises: 없음. Side Effects: 없음.
 */
export function reviewSummaryMarkup(counts, cases = []) {
  const connections = cases.map(connectionEvidence);
  const withNumbers = connections.filter((linked) => linked.hasNumbers).length;
  const complete = connections.filter((linked) => linked.complete).length;
  const available = connections.length > 0 || counts?.total === 0;
  const entries = [['조회한 소명', counts?.total, '현재 확보한 목록', 'all'], ['설명·숫자 연결', available ? withNumbers : null, '같은 대상 월의 관찰', 'numbers'], ['기획 검토까지 연결', available ? complete : null, '같은 소명의 검토 의견', 'planning'], ['추가 연결 필요', available ? connections.length - complete : null, '숫자 또는 검토 의견 미연결', 'pending']];
  let html = '';
  for (const [label, value, caption, type] of entries) html += `<div class="review-summary-item" data-kind="${type}"><span>${label}</span><strong class="num">${Number.isSafeInteger(value) && value >= 0 ? value : '—'}<small>건</small></strong><p>${caption}</p></div>`;
  return html;
}
