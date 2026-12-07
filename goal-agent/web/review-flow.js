import { request } from './api.js';
import { validateAnalysis } from './presentation.js';

export const INITIAL_REVIEW = '선택한 기준본의 목표와 전망 차이를 검토해줘. 조직별 손익과 승인된 소명 근거를 조회하고, 확인된 사실·개선 검토 후보·추가 확인할 질문을 정리해줘. 소명의 차액을 개선 가능액으로 단정하지 말고 후보 금액이 확인되지 않으면 미확인으로 남겨줘.';
export const UPDATED_REVIEW = '방금 사용자가 목표·보호 조건·선택 경로 또는 후보 가정을 변경했어. 현재 분석의 최신 계산 결과와 이미 확인한 근거로 핵심 판단을 다시 작성해줘. 이전 조건의 결론을 재사용하지 말고, 조건부 개선 효과와 남은 목표 차이, 필요한 확인과 다음 결정을 연결해줘. 새 자료가 필요한 경우에만 조회하고, 사용자 가정액을 검증된 개선액으로 취급하지 마.';

/**
 * 현재 분석 버전에 묶인 실제 Agent 검토 실행을 시작한다.
 * Args: analysis(현재 분석), message(검토 요청), send(API 함수), options(선택 소명·workforceContext·preserveWorkspace 화면 유지).
 * Returns: 실행 ID와 대기 상태를 가진 서버 응답.
 * Raises: HTTP 오류 또는 잘못된 실행 계약.
 * Side Effects: 실제 모델·도구 실행 요청. 업무 데이터 저장·발송은 없다.
 */
export async function startReview(analysis, message, send = request, options = {}) {
  const body = { message, expectedRevision: analysis.revision };
  if (options.preserveWorkspace !== undefined && typeof options.preserveWorkspace !== 'boolean') throw new Error('화면 유지 조건을 확인해 주세요.');
  if (options.preserveWorkspace === true) body.preserveWorkspace = true;
  if (options.workforceContext != null) body.workforceContext = structuredClone(options.workforceContext);
  if (options.focusSignalId !== undefined && options.focusSignalId !== null) {
    if (!/^[1-9][0-9]{0,18}$/.test(String(options.focusSignalId))) throw new Error('확인한 소명의 식별자가 올바르지 않습니다.');
    body.focusSignalId = String(options.focusSignalId);
  }
  if (options.selectedExplanation != null) {
    const selected = options.selectedExplanation;
    if (body.focusSignalId || !selected || Object.keys(selected).some(key => !['organizationId', 'explanationId'].includes(key))
      || !['organizationId', 'explanationId'].every(key => typeof selected[key] === 'string' && /^[1-9][0-9]{0,18}$/.test(selected[key]))) {
      throw new Error('관제에서 선택한 조직과 소명의 식별자를 확인해 주세요.');
    }
    body.selectedExplanation = { organizationId: selected.organizationId, explanationId: selected.explanationId };
  }
  const run = await send(`/api/analyses/${encodeURIComponent(analysis.id)}/chat`, { method: 'POST', body });
  if (!run || typeof run.id !== 'string' || !['QUEUED', 'RUNNING'].includes(run.status)) throw new Error('Agent 실행 번호를 확인하지 못했습니다. 검토 기록에서 상태를 확인해 주세요.');
  return run;
}

/**
 * 서버 재계산 결과를 표시한 뒤 그 새 버전으로 핵심 판단을 갱신한다.
 * Args: analysis(변경 전 분석), changes(사용자 변경), options(send/onCalculated/review).
 * Returns: 계산 분석과 실행 정보. 검토 시작 실패는 reviewError로 분리한다.
 * Raises: 계산 HTTP·분석 계약 오류. 계산 실패 시 모델은 호출하지 않는다.
 * Side Effects: 계산 요청, onCalculated 콜백, 선택한 경우 실제 Agent 검토 요청.
 */
export async function recalculateAndReview(analysis, changes, options = {}) {
  const send = options.send || request;
  const calculated = validateAnalysis(await send(`/api/analyses/${encodeURIComponent(analysis.id)}/calculate`, { method: 'POST', body: { ...changes, expectedRevision: analysis.revision } }));
  if (calculated.id !== analysis.id || calculated.revision <= analysis.revision) throw new Error('변경한 검토 버전이 확인되지 않았습니다. 최신 결과를 다시 불러와 주세요.');
  options.onCalculated?.(calculated);
  if (options.review === false) return { analysis: calculated, run: null, reviewError: null };
  try { return { analysis: calculated, run: await startReview(calculated, UPDATED_REVIEW, send), reviewError: null }; }
  catch (reviewError) { return { analysis: calculated, run: null, reviewError }; }
}

/**
 * 화면과 문서가 같은 분석·버전인지 확인한다.
 * Args: current(현재 분석), snapshot(문서가 반환한 분석).
 * Returns: 일치하는 분석 스냅샷.
 * Raises: Error: 다른 기준 또는 버전 문서인 경우.
 * Side Effects: 없음.
 */
export function sameRevision(current, snapshot) {
  validateAnalysis(snapshot);
  if (snapshot.id !== current.id || snapshot.revision !== current.revision) throw new Error('검토 내용이 변경되었습니다. 최신 분석을 다시 불러온 뒤 문서를 확인해 주세요.');
  return snapshot;
}

/**
 * Agent가 새 실행에서 명시적으로 선택한 보고서 틀만 한 번 적용한다.
 * Args: analysis(서버 분석), previousKey(마지막으로 확인한 선택 이벤트).
 * Returns: 새 이벤트의 key·selection 또는 null.
 * Raises: 없음. Side Effects: 없음. 같은 실행의 재렌더링은 수동 선택을 덮지 않는다.
 */
export function templateSelectionUpdate(analysis, previousKey) {
  const selection = analysis?.reportTemplateSelection;
  if (!selection?.id || !Number.isInteger(selection.version)) return null;
  const key = `${analysis.id}:${selection.id}:${selection.version}:${selection.selectedRunId || ''}`;
  return key === previousKey ? null : { key, selection };
}
