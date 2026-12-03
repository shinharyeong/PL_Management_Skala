import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';

/**
 * 초안 화면에 필요한 식별자·원문·조치 상태를 검사한다.
 * Args: data(서버가 근거를 검증한 후속조치 초안).
 * Returns: 표시 계약을 만족하면 true.
 * Raises: 없음. Side Effects: 없음. 실제 선택 기준과의 일치는 호출자가 검사한다.
 */
function validFollowup(data) {
  if (!data || data.status !== 'DRAFT' || data.sent !== false || !data.basis
    || typeof data.basis.id !== 'string' || !data.basis.id
    || !Number.isInteger(data.basis.year) || !Number.isInteger(data.basis.month)
    || data.basis.month < 1 || data.basis.month > 12
    || typeof data.sourceEvidenceId !== 'string' || !data.sourceEvidenceId
    || typeof data.organization?.id !== 'string' || !data.organization.id
    || typeof data.organization.name !== 'string' || !data.organization.name.trim()
    || typeof data.explanationId !== 'string' || !data.explanationId
    || typeof data.item !== 'string' || !data.item.trim()
    || typeof data.reason !== 'string' || !data.reason.trim()
    || !Array.isArray(data.actions) || !data.actions.length || data.actions.length > 5) return false;
  const ids = new Set();
  return data.actions.every(action => {
    if (!action || typeof action.id !== 'string' || !action.id || ids.has(action.id)
      || action.status !== 'DRAFT' || typeof action.title !== 'string' || !action.title.trim()
      || action.title.length > 300 || (action.owner !== null && (typeof action.owner !== 'string' || action.owner.length > 100))
      || (action.dueDate !== null && !validDate(action.dueDate))) return false;
    ids.add(action.id);
    return true;
  });
}

/**
 * 날짜 문자열이 달력에 실제 존재하는지 확인한다.
 * Args: value(YYYY-MM-DD 문자열).
 * Returns: 유효한 날짜이면 true.
 * Raises: 없음. Side Effects: 없음. 시간대와 오늘 날짜에 의존하지 않는다.
 */
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 같은 소명의 근거와 담당·기한을 편집할 수 있는 검토 초안을 표시한다.
 * Args: data(서버에서 확인한 후속조치 초안 또는 null).
 * Returns: 안전하게 이스케이프한 HTML. 계약에 맞지 않는 값은 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 배정·발송·상태 변경을 수행하지 않는다.
 */
export function followupMarkup(data) {
  if (!validFollowup(data)) return '';
  const gap = exactWon(data.gapWon, true);
  const rows = data.actions.map((action, index) => `<article class="followup-action">
    <div class="followup-action-heading"><strong>조치 ${index + 1}</strong><span>검토 초안</span></div>
    <label class="followup-title-field">확인할 조치
      <textarea data-followup-action="${esc(action.id)}" data-followup-field="title" maxlength="300" rows="2">${esc(action.title)}</textarea>
    </label>
    <div class="followup-assignments">
      <label>담당자 제안<input type="text" data-followup-action="${esc(action.id)}" data-followup-field="owner" maxlength="100" value="${esc(action.owner || '')}" placeholder="미지정" autocomplete="off"></label>
      <label>완료 예정일 제안<input type="date" data-followup-action="${esc(action.id)}" data-followup-field="dueDate" value="${esc(action.dueDate || '')}"></label>
    </div>
  </article>`).join('');
  return `<section class="followup-workspace" aria-label="후속조치 검토안">
    <div class="followup-source">
      <p class="followup-basis">${data.basis.year}년 ${data.basis.month}월 · ${esc(data.basis.label || data.basis.id)}</p>
      <strong>${esc(data.organization.name)} · ${esc(data.item)}</strong>
      <p>${gap === '—' ? '보고 항목 차이 미확인' : `보고 항목 차이 ${esc(gap)}원`}<span>조직 전체 영업이익 차이와 별도</span></p>
      <details><summary>근거가 된 수락 소명 원문</summary><blockquote>${esc(data.reason)}</blockquote>
        <p class="followup-source-id">소명 ${esc(data.explanationId)} · 근거 ${esc(data.sourceEvidenceId)}</p></details>
    </div>
    <header class="followup-heading"><h3>후속조치 검토안</h3><p>담당자와 기한을 검토해 채워 주세요. 입력한 값은 이 탭의 제안으로만 유지됩니다.</p></header>
    <div class="followup-actions">${rows}</div>
    <p class="followup-note">검토 초안 · 요청 발송과 담당자 배정은 실행되지 않았습니다.</p>
  </section>`;
}

/**
 * 편집한 조치·담당·기한을 복사할 수 있는 평문으로 묶는다.
 * Args: data(검증된 초안과 현재 탭에서 편집한 조치).
 * Returns: 담당·기한 미지정과 미발송 상태를 보존한 평문.
 * Raises: Error: 초안 표시 계약이 올바르지 않을 때.
 * Side Effects: 없음. 클립보드·파일·업무 시스템에 쓰지 않는다.
 */
export function followupPlanText(data) {
  if (!validFollowup(data)) throw new Error('후속조치 초안을 확인하지 못했습니다. 다시 준비해 주세요.');
  return ['[후속조치 검토안]',
    `기준: ${data.basis.year}년 ${data.basis.month}월 · ${data.basis.label || data.basis.id}`,
    `대상: ${data.organization.name} · ${data.item} · 소명 ${data.explanationId}`,
    ...data.actions.map((action, index) => `${index + 1}. ${action.title}\n   담당자 제안: ${action.owner?.trim() || '미지정'} / 완료 예정일 제안: ${action.dueDate || '미지정'} / 상태: 검토 초안`),
    '요청 발송과 담당자 배정은 실행되지 않았습니다.'].join('\n');
}

/**
 * 알려진 조치의 편집 가능한 한 필드만 복사해서 갱신한다.
 * Args: data(현재 초안), id(현재 초안의 조치 ID), field(title·owner·dueDate), value(입력 문자열).
 * Returns: 근거와 다른 조치가 유지된 새 초안 객체. 빈 담당자·기한은 null.
 * Raises: Error: 알 수 없는 조치·필드, 빈 조치명, 길이 초과, 잘못된 날짜 또는 계약 오류.
 * Side Effects: 없음. 입력 객체와 업무 상태를 변경하지 않는다.
 */
export function updateFollowupAction(data, id, field, value) {
  if (!validFollowup(data) || !data.actions.some(action => action.id === id)) throw new Error('현재 초안의 조치를 선택해 주세요.');
  if (!['title', 'owner', 'dueDate'].includes(field) || typeof value !== 'string') throw new Error('편집할 수 없는 조치 항목입니다.');
  const cleaned = value.trim();
  if (field === 'title' && (!cleaned || cleaned.length > 300)) throw new Error('조치 내용은 1자부터 300자까지 입력해 주세요.');
  if (field === 'owner' && cleaned.length > 100) throw new Error('담당자는 100자 이내로 입력해 주세요.');
  if (field === 'dueDate' && cleaned && !validDate(cleaned)) throw new Error('완료 예정일을 올바른 날짜로 입력해 주세요.');
  const updated = field === 'title' ? cleaned : cleaned || null;
  return { ...data, actions: data.actions.map(action => action.id === id ? { ...action, [field]: updated } : action) };
}
