/**
 * 비어 있지 않은 실제 문자열만 표시 후보로 읽는다.
 * Args: value(원본 값).
 * Returns: 문자열 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
function textValue(value) {
  return typeof value === 'string' && value.trim() ? value : null;
}

/**
 * 원 단위 십진 문자열을 정밀도 손실 없이 검증한다.
 * Args: value(원본 금액).
 * Returns: 정확한 십진 문자열 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
function moneyValue(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  const raw = value === null || value === undefined ? '' : String(value);
  return /^-?\d+(?:\.\d+)?$/.test(raw) ? raw : null;
}

/**
 * 식별자는 문자열로 정규화하되 미확인 값을 합치지 않는다.
 * Args: value(원천 식별자).
 * Returns: 숫자 식별자 문자열 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
function identifier(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  return /^\d+$/.test(raw) ? raw : null;
}

/**
 * 정확한 원 금액을 화면에서만 정수 억 원으로 표시한다.
 * Args: value(정확한 원 단위 금액), signed(양수 부호 표시 여부).
 * Returns: 정수 억 원 문자열, 1억 미만 범위 문구 또는 —.
 * Raises: 없음. Side Effects: 없음. 원값은 유지하고 부동소수점 변환을 사용하지 않는다.
 */
export function formatWonEok(value, signed = false) {
  return formatCompactNumber(value, { unit: '억 원', scale: 8, signed });
}

/**
 * 저장된 추적 상태를 계획 차이와 원문의 확인 수준으로 표시한다.
 * Args: code(원천 추적 상태).
 * Returns: 원천 코드와 표시 라벨·색·필터 그룹.
 * Raises: 없음. Side Effects: 없음. 상태를 사람의 승인으로 해석하지 않는다.
 */
function caseStatus(code) {
  const known = {
    WAITING: ['확인 대기', 'info', 'WAITING'],
    PARTIAL: ['일부 차이 감소', 'warning', 'ATTENTION'],
    REFLECTED: ['계획 차이 상쇄', 'success', 'ALIGNED'],
    NORMALIZED: ['계획 차이 정상범위', 'success', 'ALIGNED'],
    UNREFLECTED: ['차이 유지', 'warning', 'ATTENTION'],
    NOT_REFLECTED: ['예정 월 차이 유지', 'warning', 'ATTENTION'],
    NOT_NORMALIZED: ['정상화 미확인', 'warning', 'ATTENTION'],
    OPPOSITE_OBSERVED: ['같은 건인지 확인', 'warning', 'ATTENTION'],
    NEEDS_REVIEW: ['근거 확인 필요', 'warning', 'ATTENTION'],
    UNVERIFIED: ['근거 확인 필요', 'neutral', 'UNREVIEWED'],
    NO_BASE: ['비교 기준 확인 필요', 'neutral', 'UNREVIEWED'],
    SOURCE_ONLY: ['소명 원문 확보', 'neutral', 'UNREVIEWED'],
  };
  const actual = textValue(code) || 'UNVERIFIED';
  const [label, tone, group] = known[actual] || ['판정 확인 필요', 'neutral', 'UNREVIEWED'];
  return { code: actual, label, tone, group };
}

/**
 * 조회 관찰이 현재 분석의 확정 기준을 명시적으로 가리키는지 확인한다.
 * Args: observation(관찰), basis(현재 분석 기준).
 * Returns: 다른 기준이 명시되지 않았으면 true.
 * Raises: 없음. Side Effects: 없음.
 */
function sameBasis(observation, basis) {
  const source = observation?.data?.basis;
  const params = observation?.source?.params || {};
  if (basis?.id && source?.id && String(basis.id) !== String(source.id)) return false;
  if (basis?.id && observation?.data?.run?.masterId && String(basis.id) !== String(observation.data.run.masterId)) return false;
  if (basis?.year && params.year && Number(basis.year) !== Number(params.year)) return false;
  if (basis?.month && params.month && Number(basis.month) !== Number(params.month)) return false;
  return true;
}

/**
 * API의 계획 차이 계산 범위만 읽고 거래 실현액은 별도로 미확인 상태로 둔다.
 * Args: source(인사이트 balance).
 * Returns: 안전한 계획 차이와 거래 실현액 null.
 * Raises: 없음. Side Effects: 없음. 원문 금액이나 실현액을 추산하지 않는다.
 */
function caseBalance(source) {
  const supported = source?.scope === 'ITEM_PLAN_VARIANCE_REFERENCE';
  return {
    scope: supported ? source.scope : null,
    scopeNote: supported ? textValue(source.scopeNote) || '조직·항목 전체의 계획 차이입니다. 해당 거래의 정산 잔액이나 추가 개선액이 아닙니다.' : '계획 차이를 계산할 기준이 확인되지 않았습니다.',
    originDifferenceWon: supported ? moneyValue(source.originDifferenceWon) : null,
    cumulativeDifferenceWon: supported ? moneyValue(source.cumulativeDifferenceWon) : null,
    offsetGapWon: supported ? moneyValue(source.offsetGapWon) : null,
    remainingGapWon: supported ? moneyValue(source.remainingGapWon) : null,
    transactionRecognizedWon: null,
  };
}

/**
 * 확정 실적과 미확정 추정을 구분하여 월별 관찰을 정규화한다.
 * Args: rows(추적 월별 원천 관찰).
 * Returns: 원 단위 문자열·기준 버전이 보존된 월별 배열.
 * Raises: 없음. Side Effects: 없음. 실적·추정 차이를 서로 대체하지 않는다.
 */
function caseMonths(rows) {
  const result = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !/^\d{4}-\d{2}$/.test(String(row.month || ''))) continue;
    const confirmed = row.state === 'CONFIRMED';
    result.push({ month: row.month, state: textValue(row.state) || 'MISSING', planWon: moneyValue(row.plan),
      actualWon: confirmed ? moneyValue(row.actual) : null, estimateWon: moneyValue(row.estimate),
      differenceWon: confirmed ? moneyValue(row.diff) : null, cumulativeWon: confirmed ? moneyValue(row.cumulative) : null,
      masterId: identifier(row.masterId), masterSeq: row.masterSeq ?? null });
  }
  return result;
}

/**
 * 선택 기준에서 조회한 수락 소명을 실제 소명 ID로 색인한다.
 * Args: evidence(분석 관찰), basis(현재 기준).
 * Returns: 소명 ID와 원문 행·출처의 Map.
 * Raises: 없음. Side Effects: 없음. 항목명·문장 유사도로 합치지 않는다.
 */
function acceptedExplanations(evidence, basis) {
  const result = new Map();
  for (const observation of evidence) {
    if (observation.tool !== 'explanations' || !sameBasis(observation, basis)) continue;
    for (const row of Array.isArray(observation.data?.items) ? observation.data.items : []) {
      const id = identifier(row?.explanationId);
      if (id && textValue(row.answer)) result.set(id, { row, observation });
    }
  }
  return result;
}

/**
 * 요약과 상세의 공통 사건 모델을 구성한다.
 * Args: card(실제 목록 카드), observation(근거), basis(현재 기준).
 * Returns: 미조회·미확인 정보를 명시한 사건 모델.
 * Raises: 없음. Side Effects: 없음.
 */
function baseCase(card, observation, basis) {
  const signalId = identifier(card.id);
  const key = `signal:${signalId}`;
  return { id: key, key, signalId, trackKey: null, title: textValue(card.title) || '소명 추적',
    orgName: textValue(card.orgSummary) || '조직 상세 확인 필요', item: null,
    period: { from: null, to: null, baseMonth: null, targetMonth: null }, basis,
    status: caseStatus(card.status), hasDetail: false, evidenceIds: [observation.id], claims: [], planningNotes: [], reviewNoteState: 'NOT_PROVIDED',
    runId: identifier(observation.data?.run?.id), detailEvidenceId: null, approvalContext: null,
    assessment: { text: null, source: null, reason: null }, months: [], balance: caseBalance(null),
    approvals: { explanation: 'UNAVAILABLE', execution: 'UNAVAILABLE', effect: 'UNAVAILABLE' },
    nextQuestion: null, tags: Array.isArray(card.tags) ? [...card.tags] : [],
    warnings: [...(Array.isArray(observation.warnings) ? observation.warnings : []), '목록 요약만 조회했습니다. 원문·월별 수치는 상세 확인이 필요합니다.'] };
}

/**
 * 실제 상세 원문과 추적 수치를 같은 사건에 연결한다.
 * Args: entry(사건 모델), observation(검증된 상세 관찰), accepted(수락 소명 색인), linked(이미 연결한 소명 ID).
 * Returns: 상세가 연결된 새 사건 모델.
 * Raises: 없음. Side Effects: linked 메모리 집합만 갱신한다.
 */
function withDetail(entry, observation, accepted, linked) {
  const data = observation.data || {}, track = data.track || {};
  const claims = [], notes = [], evidenceIds = new Set([...entry.evidenceIds, observation.id]);
  const originals = Array.isArray(data.evidences) ? data.evidences : [];
  const originId = identifier(track.originExplanationId);
  for (const row of originals) {
    const explanationId = identifier(row.explanationId);
    if (!explanationId || !textValue(row.quote)) continue;
    const match = accepted.get(explanationId);
    const verifiedMatch = match && identifier(match.row.organization?.id) === identifier(row.organizationId) ? match : null;
    const text = verifiedMatch ? verifiedMatch.row.answer : row.quote;
    if (verifiedMatch) evidenceIds.add(verifiedMatch.observation.id);
    linked.add(explanationId);
    claims.push({ text, month: textValue(row.month), role: textValue(row.role), orgName: textValue(row.orgName), explanationId,
      reviewItemId: identifier(row.reviewItemId), organizationId: identifier(row.organizationId), evidenceId: verifiedMatch?.observation.id || observation.id });
    if (verifiedMatch && textValue(verifiedMatch.row.reviewNote)) notes.push({ text: verifiedMatch.row.reviewNote, evidenceId: verifiedMatch.observation.id, explanationId });
  }
  const originAccepted = originId && accepted.get(originId);
  const sameOrigin = originAccepted && identifier(originAccepted.row.organization?.id) === identifier(track.orgId);
  return { ...entry, trackKey: textValue(track.trackKey), hasDetail: true,
    runId: identifier(data.run?.id || data.runId), detailEvidenceId: observation.id,
    orgName: textValue(track.orgName) || entry.orgName, item: textValue(track.item) || textValue(data.itemPath),
    period: { from: textValue(data.periodFrom), to: textValue(data.periodTo), baseMonth: textValue(track.claim?.baseMonth), targetMonth: textValue(track.claim?.targetMonth) },
    status: caseStatus(track.status || data.card?.status), claims, planningNotes: notes, evidenceIds: [...evidenceIds], reviewNoteState: notes.length ? 'PRESENT' : 'NOT_PROVIDED',
    assessment: { text: textValue(data.aiExplanation) || textValue(track.explanation), source: textValue(data.explanationSource) || textValue(track.explanationSource), reason: textValue(track.statusReason) },
    months: caseMonths(track.months), balance: caseBalance(track.balance),
    approvals: { explanation: sameOrigin ? 'ACCEPTED' : 'UNAVAILABLE', execution: 'UNAVAILABLE', effect: 'UNAVAILABLE' },
    approvalContext: sameOrigin ? { explanationId: originId, month: textValue(track.claim?.baseMonth), orgName: textValue(track.orgName) } : null,
    nextQuestion: textValue(track.questionDraft), warnings: [...(Array.isArray(observation.warnings) ? observation.warnings : [])] };
}

/**
 * 추적 상세에 연결되지 않은 수락 소명을 독립적인 원문 사건으로 표시한다.
 * Args: explanationId(실제 소명 ID), source(원문 행과 관찰), basis(현재 기준).
 * Returns: 원문·계획 차이를 갖고 추적/승인은 미확인인 사건.
 * Raises: 없음. Side Effects: 없음.
 */
function explanationCase(explanationId, source, basis) {
  const { row, observation } = source;
  const key = `explanation:${explanationId}`;
  const note = textValue(row.reviewNote);
  const month = basis?.year && basis?.month ? `${basis.year}-${String(basis.month).padStart(2, '0')}` : null;
  return { id: key, key, signalId: null, trackKey: null, title: textValue(row.item) || '승인 소명',
    orgName: textValue(row.organization?.name) || '조직 미확인', item: textValue(row.item), basis,
    period: { from: month, to: month, baseMonth: month, targetMonth: null }, status: caseStatus('SOURCE_ONLY'), hasDetail: true,
    evidenceIds: [observation.id], claims: [{ text: row.answer, month, role: null, orgName: textValue(row.organization?.name),
      explanationId, organizationId: identifier(row.organization?.id), reviewItemId: identifier(row.reviewItemId), evidenceId: observation.id }],
    planningNotes: note ? [{ text: note, evidenceId: observation.id, explanationId }] : [], reviewNoteState: note ? 'PRESENT' : 'NOT_PROVIDED',
    runId: null, detailEvidenceId: null, approvalContext: { explanationId, month, orgName: textValue(row.organization?.name) },
    assessment: { text: null, source: null, reason: null }, months: [], balance: caseBalance(null),
    observedGapWon: moneyValue(row.gapAmount), comparison: observation.source?.params?.comparison || null,
    approvals: { explanation: 'ACCEPTED', execution: 'UNAVAILABLE', effect: 'UNAVAILABLE' }, nextQuestion: null, tags: [],
    warnings: [...(Array.isArray(observation.warnings) ? observation.warnings : []), '소명 수락은 추진 승인이나 효과 확인을 뜻하지 않습니다.'] };
}

/**
 * 동일 실행·사건·소명 행으로 확인된 기획 검토 기록만 사건에 붙인다.
 * Args: cases(현재 사건 Map), evidence(실제 관찰), basis(현재 분석 기준).
 * Returns: 없음.
 * Raises: 없음. Side Effects: cases의 메모리 객체만 교체한다.
 */
function connectPlanningReviews(cases, evidence, basis) {
  for (const observation of evidence) {
    if (observation.tool !== 'review_explanation' || !sameBasis(observation, basis)) continue;
    const data = observation.data || {}, signalId = identifier(data.signalId);
    const entry = cases.get(`signal:${signalId}`);
    if (!entry || !entry.hasDetail || !entry.runId || identifier(data.sourceRunId) !== entry.runId || data.sourceEvidenceId !== entry.detailEvidenceId) continue;
    let linkedClaim = null;
    for (const claim of entry.claims) {
      if (claim.explanationId === identifier(data.explanationId) && claim.reviewItemId === identifier(data.reviewItemId)
          && claim.organizationId === identifier(data.organization?.id) && claim.month === data.month) linkedClaim = claim;
    }
    if (!linkedClaim) continue;
    const notes = [];
    for (const note of entry.planningNotes) if (note.explanationId !== linkedClaim.explanationId) notes.push(note);
    const noteText = textValue(data.reviewNote);
    if (noteText) notes.push({ text: noteText, evidenceId: observation.id, explanationId: linkedClaim.explanationId,
      month: data.month, orgName: textValue(data.organization?.name), verdict: data.verdict, approvedLabel: textValue(data.approvedLabel) });
    const state = ['PRESENT', 'EMPTY', 'NOT_PROVIDED'].includes(data.reviewNoteState) ? data.reviewNoteState : 'NOT_PROVIDED';
    const verdict = ['PENDING', 'ACCEPTED', 'REJECTED'].includes(data.verdict) ? data.verdict : 'UNAVAILABLE';
    const evidenceIds = new Set([...entry.evidenceIds, observation.id]);
    const claims = [];
    for (const claim of entry.claims) claims.push(claim === linkedClaim && textValue(data.answer) ? { ...claim, text: data.answer, evidenceId: observation.id } : claim);
    cases.set(entry.key, { ...entry, claims, planningNotes: notes, reviewNoteState: notes.length ? 'PRESENT' : state,
      evidenceIds: [...evidenceIds], approvals: { ...entry.approvals, explanation: verdict },
      warnings: [...new Set([...entry.warnings, ...(Array.isArray(observation.warnings) ? observation.warnings : [])])],
      approvalContext: { explanationId: linkedClaim.explanationId, month: data.month, orgName: linkedClaim.orgName } });
  }
}

/**
 * 분석의 실제 관찰을 사건별 정성·정량 검토 모델로 연결한다.
 * Args: analysis(현재 분석과 실제 evidence).
 * Returns: 최신 인사이트 실행과 동일 기준을 사용하는 사건 배열.
 * Raises: 없음. Side Effects: 없음. API·DB·파일을 읽거나 쓰지 않는다.
 */
export function reviewCases(analysis) {
  const evidence = Array.isArray(analysis?.evidence) ? analysis.evidence : [];
  const basis = analysis?.basis || {};
  const accepted = acceptedExplanations(evidence, basis), linked = new Set(), cases = new Map();
  let latestList = null, latestDetail = null;
  for (const observation of evidence) {
    if (!sameBasis(observation, basis)) continue;
    if (observation.tool === 'insight_signals' && Array.isArray(observation.data?.items)) latestList = observation;
    if (observation.tool === 'insight_signal' && identifier(observation.data?.card?.id)) latestDetail = observation;
  }
  const runId = identifier(latestList?.data?.run?.id) || identifier(latestDetail?.data?.run?.id || latestDetail?.data?.runId);
  if (latestList) for (const card of latestList.data.items) {
    if (identifier(card?.id)) {
      const entry = baseCase(card, latestList, basis);
      cases.set(entry.key, entry);
    }
  }
  for (const observation of evidence) {
    if (observation.tool !== 'insight_signal' || !sameBasis(observation, basis)) continue;
    const data = observation.data || {}, signalId = identifier(data.card?.id);
    const detailRun = identifier(data.run?.id || data.runId);
    if (!signalId || (runId && detailRun !== runId)) continue;
    const key = `signal:${signalId}`;
    cases.set(key, withDetail(cases.get(key) || baseCase(data.card, observation, basis), observation, accepted, linked));
  }
  for (const [id, source] of accepted) if (!linked.has(id)) {
    const entry = explanationCase(id, source, basis);
    cases.set(entry.key, entry);
  }
  connectPlanningReviews(cases, evidence, basis);
  return [...cases.values()];
}

/**
 * 확보한 사건만 검색·원천 상태 또는 표시 그룹으로 필터링한다.
 * Args: cases(사건 배열), query(검색어), status(ALL·원천 코드·그룹).
 * Returns: 일치한 원본 사건 배열.
 * Raises: 없음. Side Effects: 없음. 전체 DB 검색으로 확장하지 않는다.
 */
export function filterReviewCases(cases, query = '', status = 'ALL') {
  const result = [], needle = String(query || '').trim().toLocaleLowerCase('ko-KR');
  for (const entry of Array.isArray(cases) ? cases : []) {
    if (status !== 'ALL' && entry.status.code !== status && entry.status.group !== status) continue;
    const terms = [entry.title, entry.orgName, entry.item];
    for (const claim of entry.claims) terms.push(claim.text);
    for (const note of entry.planningNotes) terms.push(note.text);
    if (!needle || terms.join(' ').toLocaleLowerCase('ko-KR').includes(needle)) result.push(entry);
  }
  return result;
}

/**
 * 현재 확보한 사건의 표시 상태별 수를 계산한다.
 * Args: cases(사건 배열).
 * Returns: total/details/attention/waiting/aligned/unreviewed 건수.
 * Raises: 없음. Side Effects: 없음. 전사 전체 건수로 해석하지 않는다.
 */
export function reviewCaseCounts(cases) {
  const counts = { total: 0, details: 0, attention: 0, waiting: 0, aligned: 0, unreviewed: 0 };
  for (const entry of Array.isArray(cases) ? cases : []) {
    counts.total += 1;
    if (entry.hasDetail) counts.details += 1;
    const group = String(entry.status?.group || 'UNREVIEWED').toLowerCase();
    if (Object.hasOwn(counts, group)) counts[group] += 1;
  }
  return counts;
}
import { formatCompactNumber } from './display-numbers.js';
