import { exactWon } from './monthly-pnl.js';

/**
 * 업무 식별자를 정밀도 손실 없이 비교 가능한 문자열로 확인한다.
 * Args: value(문자열 또는 안전한 양의 정수 식별자).
 * Returns: 양의 정수 문자열 또는 null. Raises: 없음. Side Effects: 없음.
 */
function identifier(value) {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return value;
  return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
}

/**
 * 메타데이터에 명시된 기준과 비교를 현재 분석에 대조한다.
 * Args: metadata(관찰·원천·카드의 객체), basis(검증한 분석 기준).
 * Returns: 명시된 모든 기준이 일치하면 true. Raises: 없음.
 * Side Effects: 없음. 누락한 필드를 실제 원천에 존재하는 메타데이터로 만들지 않는다.
 */
function matchingMetadata(metadata, basis) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  for (const [key, expected] of [['year', basis.year], ['month', basis.month], ['comparison', 'ACTUAL_VS_PLAN']]) {
    if (Object.hasOwn(metadata, key) && metadata[key] !== expected) return false;
  }
  if (Object.hasOwn(metadata, 'masterId') && identifier(metadata.masterId) !== identifier(basis.id)) return false;
  if (Object.hasOwn(metadata, 'basis')) {
    const nested = metadata.basis;
    if (!nested || identifier(nested.id) !== identifier(basis.id) || nested.year !== basis.year || nested.month !== basis.month) return false;
  }
  return true;
}

/**
 * 실제 explanations 조회 계약에서 연월·비교와 선택 조직 범위를 확인한다.
 * Args: evidence(분석에 보관한 실제 관찰), basis(현재 분석 기준).
 * Returns: 검증된 items·선택 조직 또는 null. Raises: 없음.
 * Side Effects: 없음. 일반 조회는 분석에 귀속되고 source.params에 연월·비교가 있으며,
 * 서버가 조회 전후 같은 최신 확정본을 검사한다. 단건의 추가 masterId·조직 메타도 모두 대조한다.
 */
function observationScope(evidence, basis) {
  if (!matchingMetadata(evidence, basis) || evidence.tool !== 'explanations' || evidence.source?.path !== '/api/v1/report/explanations') return null;
  const data = evidence.data, params = evidence.source.params === undefined ? {} : evidence.source.params;
  if (!matchingMetadata(data, basis) || !matchingMetadata(params, basis) || !Array.isArray(data.items)
    || !['year', 'month', 'comparison'].every(key => Object.hasOwn(data, key) || Object.hasOwn(params, key))
    || Object.hasOwn(data, 'reviewing') && !Array.isArray(data.reviewing)) return null;
  const organizations = [data, params].filter(value => Object.hasOwn(value, 'organizationId')).map(value => identifier(value.organizationId));
  if (organizations.some(value => !value) || new Set(organizations).size > 1) return null;
  if (Object.hasOwn(data, 'scope') && (data.scope !== 'ACCEPTED_EXPLANATION_CASE'
    || !Object.hasOwn(data, 'masterId') || !Object.hasOwn(data, 'organizationId') || data.items.length !== 1)) return null;
  return { items: data.items, organizationId: organizations[0] || null };
}

/**
 * 수락 items의 원문·금액·조직을 같은 비교의 표시 카드로 읽는다.
 * Args: item(수락 목록 항목), basis(현재 기준), evidenceId(실제 인용 ID), organizationId(선택 조직 또는 null).
 * Returns: 원문과 정밀 금액 또는 명시적인 금액 결측 null을 그대로 가진 카드. 잘못된 카드는 null. Raises: 없음.
 * Side Effects: 없음. reviewing은 입력하지 않으며 결측을 영으로 대체하거나 항목명으로 조직·원인을 합치지 않는다.
 */
function acceptedCard(item, basis, evidenceId, organizationId) {
  if (!matchingMetadata(item, basis) || typeof item.explanationId !== 'string' || !identifier(item.explanationId)
    || Object.hasOwn(item, 'status') && item.status !== 'ACCEPTED'
    || Object.hasOwn(item, 'verdict') && item.verdict !== 'ACCEPTED'
    || typeof item.item !== 'string' || !item.item.trim() || typeof item.answer !== 'string' || !item.answer.trim()
    || item.gapAmount !== null && exactWon(item.gapAmount) === '—' || typeof item.organization?.id !== 'string' || !identifier(item.organization.id)
    || typeof item.organization?.name !== 'string' || !item.organization.name.trim()
    || organizationId && item.organization.id !== organizationId) return null;
  return { explanationId: item.explanationId, item: item.item, answer: item.answer, gapAmount: item.gapAmount,
    organization: { id: item.organization.id, name: item.organization.name }, year: basis.year, month: basis.month,
    comparison: 'ACTUAL_VS_PLAN', evidenceId };
}

/**
 * 서로 다른 관찰이 같은 소명을 동일 원문으로 읽었는지 확인한다.
 * Args: card(검증한 수락 카드). Returns: evidenceId를 제외한 원값의 비교 문자열.
 * Raises: 없음. Side Effects: 없음. 원문을 정리하거나 숫자를 변환하지 않는다.
 */
function cardSignature(card) {
  const { evidenceId, ...content } = card;
  return JSON.stringify(content);
}

/**
 * 실제 인용과 현재 성공 관찰에 포함된 수락 소명만 구조화한다.
 * Args: analysis(고정 기준과 실제 관찰), evidenceIds(답변 인용 ID), observationIds(현재 성공 조회 ID; null은 복원 모드).
 * Returns: 수락 카드와 AVAILABLE/NONE_IN_THRESHOLD_SCOPE/UNAVAILABLE 상태 또는 소명 인용이 없을 때 null.
 * Raises: 없음. Side Effects: 없음. 원문·금액·근거를 변경하지 않고 합계·기여율·전체 원인을 산출하지 않는다.
 * 유효한 items가 명시적으로 비고 검증 실패가 없는 경우에만 없음이다. 같은 ID의 충돌은 모두 제외하고,
 * 별도 관찰의 완전히 같은 원문만 하나로 표시한다. 일반 조회의 master는 고정 분석 귀속으로 검증한다.
 */
export function explanationAnswerReport(analysis, { evidenceIds = analysis?.answerEvidenceIds, observationIds = null } = {}) {
  const basis = analysis?.basis;
  if (!basis || !identifier(basis.id) || !Number.isInteger(basis.year) || basis.year < 2000 || basis.year > 9999
    || !Number.isInteger(basis.month) || basis.month < 1 || basis.month > 12 || !Array.isArray(analysis.evidence)
    || !Array.isArray(evidenceIds) || !evidenceIds.length || evidenceIds.some(id => typeof id !== 'string' || !id)
    || observationIds !== null && (!Array.isArray(observationIds) || observationIds.some(id => typeof id !== 'string' || !id))) return null;
  const allowed = observationIds === null ? null : new Set(observationIds);
  const cardsById = new Map(), blockedIds = new Set(), usedEvidenceIds = [];
  let relevant = false, partial = false, explicitEmpty = false;
  for (const evidenceId of new Set(evidenceIds)) {
    const matches = analysis.evidence.filter(item => item?.id === evidenceId);
    if (!matches.some(item => item.tool === 'explanations')) {
      if (!matches.length) partial = true;
      continue;
    }
    relevant = true;
    if (matches.length !== 1 || allowed && !allowed.has(evidenceId)) { partial = true; continue; }
    const scope = observationScope(matches[0], basis);
    if (!scope) { partial = true; continue; }
    usedEvidenceIds.push(evidenceId);
    if (!scope.items.length) explicitEmpty = true;
    for (const item of scope.items) {
      const card = acceptedCard(item, basis, evidenceId, scope.organizationId);
      if (!card) {
        partial = true;
        if (typeof item?.explanationId === 'string' && identifier(item.explanationId)) blockedIds.add(item.explanationId);
        continue;
      }
      const previous = cardsById.get(card.explanationId);
      if (previous) {
        partial = true;
        if (previous.evidenceId === evidenceId || cardSignature(previous) !== cardSignature(card)) blockedIds.add(card.explanationId);
      } else cardsById.set(card.explanationId, card);
    }
  }
  if (!relevant) return null;
  const cards = [...cardsById.values()].filter(card => !blockedIds.has(card.explanationId));
  const status = cards.length ? 'AVAILABLE' : explicitEmpty && !partial ? 'NONE_IN_THRESHOLD_SCOPE' : 'UNAVAILABLE';
  return { kind: 'EXPLANATION_ANSWER', basis: { ...basis }, cards, evidenceIds: usedEvidenceIds, status,
    ...(partial ? { message: cards.length ? '일부 근거가 중복되거나 비교 범위를 확인하지 못해 검증된 수락 원문만 표시합니다.'
      : '같은 기준월·조직·계획 비교의 수락 원문 연결을 확인하지 못했습니다.' } : {}), planSubmissionVerified: false };
}
