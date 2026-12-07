const VERSION = 1;
const MAX_BYTES = 4_000_000;
const MAX_RECORDS = 80;
const TYPES = new Set(['ANALYSIS', 'WORKFORCE', 'WORKFLOW']);

/**
 * 동일 출처의 업무 서버와 로그인 계정을 보관함 키로 분리한다.
 * Args: owner(업무 서버와 계정 ID를 결합한 문자열).
 * Returns: 버전이 지정된 저장 키.
 * Raises: Error 계정 식별자 누락. Side Effects: 없음.
 */
function archiveKey(owner) {
  if (typeof owner !== 'string' || !owner || owner.length > 500) throw new Error('기록을 보관할 계정을 확인해 주세요.');
  return `pnl-workspace:v${VERSION}:${encodeURIComponent(owner)}`;
}

/**
 * 기록에 실행 자격·비밀값이 섞이지 않도록 JSON 사본을 만든다.
 * Args: value(조회 결과 또는 사용자 가정).
 * Returns: 비밀·실행 토큰 필드를 제외한 독립 JSON.
 * Raises: Error 직렬화할 수 없는 값. Side Effects: 없음.
 */
function publicCopy(value) {
  return JSON.parse(JSON.stringify(value, (key, item) => /token|password|secret|authorization|cookie|apiKey|accessKey|idempotency|fingerprint|commandJson/i.test(key)
    || key.startsWith('_') ? undefined : item));
}

/**
 * 완료된 조회·인력 계산·업무 상태를 실행 권한 없는 보관 스냅샷으로 만든다.
 * Args: input(id/type/basis/analysis/draft/result/context/title/createdAt).
 * Returns: 검증된 보관 기록. 분석은 답변에서 인용한 근거만 포함한다.
 * Raises: Error 지원하지 않는 유형·누락된 자료·잘못된 기준.
 * Side Effects: 없음. 네트워크·저장·업무 실행을 하지 않는다.
 */
export function workspaceRecord(input) {
  const { id, type, basis, createdAt } = input || {};
  if (typeof id !== 'string' || !id || id.length > 200 || !TYPES.has(type)
    || !basis || !Number.isInteger(basis.year) || basis.year < 2000 || basis.year > 2100
    || basis.month != null && (!Number.isInteger(basis.month) || basis.month < 1 || basis.month > 12)
    || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) throw new Error('보관할 결과의 기준을 확인하지 못했습니다.');
  const record = { version: VERSION, id, type, basis: publicCopy(basis), createdAt,
    title: typeof input.title === 'string' ? input.title.slice(0, 100) : '',
    question: typeof input.question === 'string' ? input.question.slice(0, 2000) : '', note: '' };
  if (type === 'ANALYSIS') {
    const source = input.analysis;
    if (source?.mode !== 'PNL_QUERY' || !source.answer || String(source.basis?.id) !== String(basis.id)
      || source.basis.year !== basis.year || source.basis.month !== basis.month) throw new Error('조회 답변의 기준이 일치하지 않습니다.');
    const ids = new Set([...(source.answerEvidenceIds || []), source.monthlyPnlEvidenceId].filter(Boolean));
    record.analysis = publicCopy({ id: source.id, revision: source.revision, mode: source.mode, basis: source.basis,
      answer: source.answer, answerEvidenceIds: source.answerEvidenceIds, answerFacts: source.answerFacts,
      monthlyPnlEvidenceId: source.monthlyPnlEvidenceId, missingInformation: source.missingInformation,
      evidence: (source.evidence || []).filter(item => ids.has(item.id)) });
  } else if (type === 'WORKFORCE') {
    if (!input.draft || input.result?.kind !== 'WORKFORCE_SIMULATION' || input.result.inputs?.year !== basis.year
      || Number(input.draft.year) !== basis.year) throw new Error('완료된 인력 계산과 기준 연도를 확인해 주세요.');
    if (!Array.isArray(input.result.scenarios) || !input.result.scenarios.length || input.result.scenarios.length > 4
      || !Array.isArray(input.result.inputs.scenarios) || !Array.isArray(input.draft.scenarios)) throw new Error('보관할 인력 운영안을 확인해 주세요.');
    if (input.result.scenarios.some(item => !item || typeof item.id !== 'string' || typeof item.name !== 'string')
      || [...input.result.inputs.scenarios, ...input.draft.scenarios].some(item => !item || typeof item.id !== 'string'
        || !Array.isArray(item.events) || item.events.some(event => !event || !['HIRE', 'EXIT'].includes(event.type)))) throw new Error('보관할 인력 조건을 확인해 주세요.');
    const linked = input.result.profitComparison?.basis;
    if (linked && (String(linked.id) !== String(basis.id) || linked.year !== basis.year || linked.month !== basis.month)) throw new Error('인력 계산의 손익 기준이 다릅니다.');
    record.draft = publicCopy(input.draft); record.result = publicCopy(input.result);
  } else {
    const context = input.context;
    if (!context?.organization?.id || !Array.isArray(context.submissions) || context.submissions.some(item => !item || typeof item !== 'object') || String(context.basis?.id) !== String(basis.id)
      || context.basis.year !== basis.year || context.basis.month !== basis.month) throw new Error('업무 상태의 기준이 다릅니다.');
    record.context = publicCopy(context);
    record.result = input.result ? publicCopy(input.result) : null;
  }
  return record;
}

/**
 * 계정별 보관함을 읽고 버전·기록 계약을 검증한다.
 * Args: owner(계정 범위), storage(localStorage 호환 저장소).
 * Returns: 최근 순의 독립 기록 배열.
 * Raises: Error 저장 불가·손상된 기록. Side Effects: 저장소 읽기만 수행한다.
 */
export function readWorkspaceRecords(owner, storage) {
  if (!storage?.getItem) throw new Error('이 브라우저에서 기록 보관을 사용할 수 없습니다.');
  const text = storage.getItem(archiveKey(owner));
  if (!text) return [];
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('보관 기록을 읽지 못했습니다. 기존 기록은 유지했습니다.'); }
  if (data?.version !== VERSION || !Array.isArray(data.records) || data.records.length > MAX_RECORDS) throw new Error('보관 기록 형식을 확인해 주세요.');
  const seen = new Set();
  return data.records.map(item => {
    const checked = workspaceRecord(item);
    if (seen.has(checked.id)) throw new Error('중복된 보관 기록이 있습니다.');
    seen.add(checked.id);
    return { ...checked, note: typeof item.note === 'string' ? item.note.slice(0, 1000) : '' };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * 보관함 전체를 용량 확인 후 한 번에 기록한다.
 * Args: owner(계정 범위), records(검증한 배열), storage(저장소).
 * Returns: 없음. Raises: Error 용량 초과·저장 거부.
 * Side Effects: 해당 계정의 한 키만 교체한다. 실패 시 오래된 기록을 삭제하지 않는다.
 */
function writeRecords(owner, records, storage) {
  const serialized = JSON.stringify({ version: VERSION, records });
  if (records.length > MAX_RECORDS || serialized.length * 2 > MAX_BYTES) throw new Error('보관함이 가득 찼습니다. 필요 없는 기록을 삭제한 뒤 다시 저장해 주세요.');
  try { storage.setItem(archiveKey(owner), serialized); }
  catch { throw new Error('브라우저가 기록 저장을 허용하지 않았습니다. 현재 결과는 화면에 유지됩니다.'); }
}

/**
 * 완료 결과를 같은 ID의 메모를 보존하며 보관한다.
 * Args: owner(계정 범위), input(기록 입력), storage(저장소).
 * Returns: 저장한 기록. Raises: Error 입력·보관함·용량 오류.
 * Side Effects: 해당 계정 기록만 저장한다. 다른 계정·ERP·서버 세션을 변경하지 않는다.
 */
export function saveWorkspaceRecord(owner, input, storage) {
  const records = readWorkspaceRecords(owner, storage), record = workspaceRecord(input);
  if (record.type === 'WORKFLOW') {
    const signature = workflowSignature(record);
    const previous = records.find(item => item.type === 'WORKFLOW' && workflowSignature(item) === signature);
    if (previous) record.id = previous.id;
  }
  record.note = records.find(item => item.id === record.id)?.note || '';
  writeRecords(owner, [record, ...records.filter(item => item.id !== record.id)], storage);
  return record;
}

/**
 * 조회 시각만 바뀐 동일 업무 상태의 중복 보관을 방지한다.
 * Args: record(검증된 업무 기록).
 * Returns: 실제 상태와 결과의 비교 문자열. Raises: 없음. Side Effects: 없음.
 */
function workflowSignature(record) {
  const context = publicCopy(record.context);
  delete context.checkedAt;
  if (context.basis) delete context.basis.capturedAt;
  return JSON.stringify({ context, result: record.result });
}

/**
 * 선택한 보관 결과에 사용자의 판단 근거를 덧붙인다.
 * Args: owner(계정 범위), id(기록 ID), note(최대 천 자 메모), storage(저장소).
 * Returns: 수정한 기록. Raises: Error 기록 없음·길이·저장 오류.
 * Side Effects: 메모만 바꾸며 계산값·조회 근거는 유지한다.
 */
export function annotateWorkspaceRecord(owner, id, note, storage) {
  if (typeof note !== 'string' || note.length > 1000) throw new Error('판단 메모는 1,000자 이내로 입력해 주세요.');
  const records = readWorkspaceRecords(owner, storage), record = records.find(item => item.id === id);
  if (!record) throw new Error('보관 기록을 찾을 수 없습니다.');
  record.note = note.trim(); writeRecords(owner, records, storage); return record;
}

/**
 * 사용자가 선택한 보관 기록 한 건을 삭제한다.
 * Args: owner(계정 범위), id(기록 ID), storage(저장소).
 * Returns: 없음. Raises: Error 보관함·저장 오류.
 * Side Effects: 해당 계정의 지정 기록만 삭제한다. ERP·세션 결과는 유지한다.
 */
export function removeWorkspaceRecord(owner, id, storage) {
  writeRecords(owner, readWorkspaceRecords(owner, storage).filter(item => item.id !== id), storage);
}
