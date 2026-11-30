import { buildPreviewResult } from './decision-preview-result.js'

const ROOT = '/api/v1/decision-agent/workspace'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const TERMINAL = new Set(['COMPLETED', 'PARTIAL', 'FAILED'])
const QUALITY_NOTES = {
  SEMANTIC_REVIEW_REQUIRED: '숫자와 근거 연결을 확인한 결과입니다. 해석과 인과관계의 타당성은 검토가 필요합니다.',
  NO_VERIFIED_BRIEF: '근거가 확인된 설명을 완성하지 못했습니다.',
  NEEDS_INPUT: '확인하지 못한 요청 항목과 추가 질문이 남아 있습니다.',
  LIMIT_REACHED: '이번 실행 범위에서 완료하지 못한 항목이 있습니다. 이어서 검토하도록 요청할 수 있습니다.',
  TOOL_FAILURE: '일부 자료 조회에 실패했습니다.', TOOL_RETURNED_ERROR: '일부 자료 조회에 실패했습니다.',
  MODEL_UNAVAILABLE: '모델에 연결하지 못해 보고서 작성을 완료하지 못했습니다.',
  VALIDATION_FAILED: '생성한 답변의 근거를 확인하지 못해 해당 설명을 제외했습니다.',
  MODEL_CALL_LIMIT: '이번 실행의 모델 호출 한도에 도달했습니다.',
  TOOL_CALL_LIMIT: '이번 실행의 자료 조회 한도에 도달했습니다.',
  TIME_LIMIT: '이번 실행의 처리 시간이 끝났습니다.',
  RESPONSE_SIZE_LIMIT: '조회 결과가 커서 일부 내용의 추가 확인이 필요합니다.',
  REPORT_SCOPE_NOT_RECHECKED: '이전 보고서의 일부 항목을 이번 실행에서 다시 확인하지 못했습니다.',
  MISSING_REPORT_SECTIONS: '손익 보고서에 필요한 조회가 아직 남아 있습니다.',
  PARTIAL_REPORT_SECTIONS: '일부 항목은 선택 범위·페이지·금액 결측 때문에 부분 확인으로 표시했습니다.',
}

/** 품질 진단 코드를 검토자가 이해할 수 있는 제한 설명으로 바꾼다.
 * Args: quality 서버 진단 집계. Returns: 중복 없는 안내 문장. Raises: 없음. Side Effects: 성공 점수·추정 정확도를 만들지 않는다.
 */
export function workspaceQualityNotes(quality) {
  const notes = new Set()
  for (const code of quality?.codes || []) if (QUALITY_NOTES[code]) notes.add(QUALITY_NOTES[code])
  return [...notes]
}

/** 인증된 작업공간 API에 요청한다.
 * Args: api 기존 인증 클라이언트, path 작업공간 상대 경로, options 요청 옵션.
 * Returns: 서버 응답 Promise. Raises: HTTP·중단 오류. Side Effects: HTTP 요청; 업무 데이터를 직접 수정하지 않는다.
 */
export function workspaceRequest(api, path, options = {}) { return api(`${ROOT}/${path}`, options) }

/** 서버가 제공한 확정 기준의 최소 계약을 확인한다.
 * Args: basis 기준 DTO. Returns: 기준 유효 여부. Raises: 없음. Side Effects: 없음.
 */
export function validWorkspaceBasis(basis) {
  return Boolean(basis && /^\d+$/.test(basis.masterId) && typeof basis.masterId === 'string'
    && typeof basis.label === 'string' && Number.isInteger(basis.year)
    && Number.isInteger(basis.month) && basis.month >= 1 && basis.month <= 12)
}

/** 현재 작업공간과 같은 기준·revision의 문서만 표시 모델로 바꾼다.
 * Args: session 작업공간 DTO. Returns: 검증한 단일 보고서 또는 null.
 * Raises: 없음. Side Effects: 계산·API·원문 변경 없이 기존 보고서 검증 함수를 사용한다.
 */
export function workspaceReport(session) {
  const report = session?.report, basis = session?.basis
  if (!validWorkspaceBasis(basis) || !report || report.revision !== session.revision
    || report.basis?.masterId !== basis.masterId || report.basis?.year !== basis.year
    || report.basis?.month !== basis.month || !report.response) return null
  const response = report.response
  if (response.context?.masterId !== basis.masterId || response.context?.year !== basis.year
    || response.context?.baseMonth !== basis.month || response.context?.analysisId != null) return null
  const result = buildPreviewResult({ phase: 'RESULT', source: 'WORKSPACE', executionId: report.id,
    payload: { masterId: basis.masterId, analysisId: null, expectedRevision: null, message: report.request }, response },
  { masterId: basis.masterId, year: basis.year, analysisId: null, revision: null })
  const sections = workspaceSections(report)
  if (sections === null) return null
  result.sections = sections
  if (sections.some(section => !['READY', 'EMPTY'].includes(section.status)) && result.state === 'READY') {
    result.state = 'PARTIAL'
    result.incompleteReason = '확인된 숫자는 표시했으며, 아직 조회하거나 재확인하지 못한 보고서 항목은 아래에 구분했습니다.'
  }
  return ['STALE', 'LOADING'].includes(result.state) ? null : { ...report, result }
}

/** 현재 문서의 조회 범위를 검증하고 과거 숫자가 새 근거로 섞이지 않게 한다.
 * Args: report 기준·revision 검증을 마친 서버 보고서.
 * Returns: 현재 관찰 ID만 포함한 범위 상태 배열, 계약 오류면 null. 이전 계약은 빈 배열.
 * Raises: 없음. Side Effects: 없음; 이전 금액을 복사하거나 새 조회를 실행하지 않는다.
 */
function workspaceSections(report) {
  if (report.sections == null) return []
  if (!Array.isArray(report.sections) || report.sections.length > 32) return null
  const observations = new Map((report.response.observations || []).map(item => [item.id, item]))
  const statuses = new Set(['READY', 'PARTIAL', 'EMPTY', 'FAILED', 'NOT_RECHECKED', 'UNQUERIED'])
  const tools = new Set(), result = []
  for (const section of report.sections) {
    if (!section || typeof section.tool !== 'string' || !/^[a-z_]{1,100}$/.test(section.tool)
      || tools.has(section.tool) || !statuses.has(section.status) || typeof section.label !== 'string'
      || typeof section.message !== 'string' || !Array.isArray(section.observationIds)
      || section.observationIds.some(id => observations.get(id)?.tool !== section.tool)
      || (['READY', 'EMPTY'].includes(section.status) && (!section.observationIds.length
        || section.observationIds.some(id => observations.get(id)?.status !== 'SUCCESS')))
      || (['NOT_RECHECKED', 'UNQUERIED'].includes(section.status) && section.observationIds.length)
      || (section.lastVerifiedRevision != null && (!Number.isInteger(section.lastVerifiedRevision)
        || section.lastVerifiedRevision < 1 || section.lastVerifiedRevision > report.revision))
      || (section.lastVerifiedAt != null && !Number.isFinite(Date.parse(section.lastVerifiedAt)))) return null
    tools.add(section.tool)
    result.push({ tool: section.tool, label: section.label, status: section.status, message: section.message,
      observationIds: [...section.observationIds], lastVerifiedRevision: section.lastVerifiedRevision ?? null,
      lastVerifiedAt: section.lastVerifiedAt ?? null })
  }
  return result
}

/** 실행 응답을 현재 세션과 연결하고 종료 여부를 확인한다.
 * Args: run 서버 실행 DTO, sessionId 요청 세션. Returns: 종료 여부.
 * Raises: 다른 세션·알 수 없는 상태의 Error. Side Effects: 없음.
 */
export function runFinished(run, sessionId) {
  if (!run || run.sessionId !== sessionId || !UUID.test(run.id)
    || !['QUEUED', 'RUNNING', ...TERMINAL].includes(run.status)) throw new Error('현재 보고서와 실행 기준이 달라 결과를 표시하지 않았습니다.')
  return TERMINAL.has(run.status)
}

/** 실제 서버 단계에 대응하는 진행 문구를 반환한다.
 * Args: run 실행 DTO. Returns: 사용자용 진행 문장. Raises: 없음. Side Effects: 예상 진행률을 만들지 않는다.
 */
export function workspacePhase(run) {
  if (run?.status === 'FAILED') return '작업을 완료하지 못했습니다.'
  if (run?.status === 'PARTIAL') return '확인된 내용과 남은 질문을 정리했습니다.'
  if (run?.status === 'COMPLETED') return '보고서를 업데이트했습니다.'
  return { QUEUED: '자료 검토를 준비하고 있습니다.', ANALYZING: '필요한 자료와 근거를 확인하고 있습니다.', COMPOSING: '확인된 숫자와 판단을 보고서로 정리하고 있습니다.', DONE: '검토 결과를 확인하고 있습니다.' }[run?.phase] || '작업 상태를 확인하고 있습니다.'
}

/** 요청에 명시한 다른 연도를 찾아 자동 기준 변경 대신 확인하도록 한다.
 * Args: message 요청 문장, year 현재 기준 연도. Returns: 다른 연도 배열.
 * Raises: 없음. Side Effects: 기간을 추측하거나 기준을 자동 변경하지 않는다.
 */
export function differentRequestedYears(message, year) {
  const result = new Set()
  for (const match of String(message).matchAll(/\b(20\d{2})\s*년/g)) if (Number(match[1]) !== year) result.add(Number(match[1]))
  return [...result]
}

/** 로그인 사용자별 작업공간 식별자를 읽는다.
 * Args: actorId 로그인 사용자 ID, storage 브라우저 저장소. Returns: 유효 ID 또는 null.
 * Raises: 없음; 저장소 비활성은 무시한다. Side Effects: ID 한 개만 읽으며 보고서·인증값은 저장하지 않는다.
 */
export function recalledWorkspace(actorId, storage) {
  if (!actorId) return null
  try { const id = (storage ?? globalThis.localStorage)?.getItem(`decision-workspace:${actorId}`); return UUID.test(id || '') ? id : null } catch { return null }
}

/** 재접속용 세션 ID만 사용자별로 기억하거나 지운다.
 * Args: actorId 로그인 사용자 ID, id 세션 ID 또는 null, storage 브라우저 저장소.
 * Returns: 없음. Raises: 없음; 저장소 비활성은 무시한다. Side Effects: 세션 ID 키 한 개만 쓰거나 지운다.
 */
export function rememberWorkspace(actorId, id, storage) {
  if (!actorId) return
  try {
    const target = storage ?? globalThis.localStorage
    if (UUID.test(id || '')) target?.setItem(`decision-workspace:${actorId}`, id)
    else target?.removeItem(`decision-workspace:${actorId}`)
  } catch {
    // 저장소를 사용할 수 없어도 현재 작업은 계속한다.
  }
}

/** 전체 보고서의 다운로드 영수증과 인증된 파일을 검사한다.
 * Args: api 인증 클라이언트, artifact 서버 영수증, signal 중단 신호, now 현재 시각.
 * Returns: 검증한 Blob Promise. Raises: 만료·형식·HTTP 오류. Side Effects: 인증 GET만 실행한다.
 */
export async function fetchWorkspaceArtifact(api, artifact, signal, now = Date.now()) {
  if (!artifact || !UUID.test(artifact.artifactId) || artifact.contentType !== XLSX
    || typeof artifact.filename !== 'string' || !artifact.filename.endsWith('.xlsx')
    || !Number.isSafeInteger(artifact.byteSize) || artifact.byteSize < 1
    || !(Date.parse(artifact.expiresAt) > now)) throw new Error('보고서 파일이 만료됐거나 형식을 확인할 수 없습니다. 다시 다운로드해 주세요.')
  signal?.throwIfAborted()
  const blob = await api(`/api/v1/decision-agent/report-artifacts/${artifact.artifactId}`, { blob: true, signal })
  signal?.throwIfAborted()
  if (!(blob instanceof Blob) || blob.type !== XLSX || blob.size !== artifact.byteSize) throw new Error('보고서 파일의 형식이나 크기가 일치하지 않습니다.')
  return blob
}

/** 중단 가능한 폴링 간격을 기다린다.
 * Args: signal 중단 신호, milliseconds 간격. Returns: 대기 Promise.
 * Raises: AbortError. Side Effects: 대기 타이머와 리스너를 종료 시 해제한다.
 */
export function waitForWorkspace(signal, milliseconds = 1200) {
  return new Promise(wait)
  /** 타이머와 중단 신호를 같은 대기 수명에 연결한다.
   * Args: resolve 완료 함수, reject 오류 함수. Returns: 없음. Raises: 없음. Side Effects: 타이머·이벤트 리스너 등록.
   */
  function wait(resolve, reject) {
    if (signal?.aborted) { reject(new DOMException('조회 중단', 'AbortError')); return }
    const timer = setTimeout(finish, milliseconds)
    signal?.addEventListener('abort', abort, { once: true })
    /** 대기 후 리스너를 정리한다.
     * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 리스너 해제·Promise 완료.
     */
    function finish() { signal?.removeEventListener('abort', abort); resolve() }
    /** 취소 시 타이머를 정리한다.
     * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 타이머 해제·Promise 거부.
     */
    function abort() { clearTimeout(timer); reject(new DOMException('조회 중단', 'AbortError')) }
  }
}
