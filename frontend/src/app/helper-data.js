import { homeMoney } from './home-money.js'
import { compare, subtract } from './exact-money.js'
import { dateTime } from './presentation.js'
import { organizationWorkflowStatus } from './review-status.js'

const METRIC_NAMES = { OP: '영업이익', REVENUE: '매출', COST: '영업비용' }
const DATA_NAMES = { CONFIRMED: '확정', PROVISIONAL: '잠정', NONE: '자료 없음' }
const MAX_REQUEST_PAGES = 20

/** 조회 전에 선택한 기간과 식별자를 검사한다.
 * Args: scope 화면의 선택 조건, monthly 월이 필요한 조회 여부.
 * Returns: 숫자로 검증된 year/month를 포함한 조건의 복사본.
 * Raises: 기간·식별자가 없거나 올바르지 않으면 Error. Side Effects: 없음; 서버를 호출하지 않는다.
 */
function checkedScope(scope, monthly = true) {
  const year = Number(scope?.year), month = Number(scope?.month)
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error('조회할 연도를 먼저 선택해 주세요.')
  if (monthly && (!Number.isInteger(month) || month < 1 || month > 12)) throw new Error('조회할 기준월을 먼저 선택해 주세요.')
  for (const key of ['masterId', 'organizationId', 'requestId']) {
    if (scope?.[key] != null && scope[key] !== '' && !/^\d+$/.test(String(scope[key]))) throw new Error('선택한 자료를 다시 확인해 주세요.')
  }
  return { ...scope, year, month: monthly ? month : null }
}

/** 손익 답변에 고정할 기간·조직·버전 문구를 만든다.
 * Args: scope 조회 조건, dataStatus 서버 자료 상태, master 선택한 확정본 정보.
 * Returns: 해당 답변의 기준 문자열. Raises: 없음. Side Effects: 없음.
 */
function pnlBasis(scope, dataStatus, master) {
  const period = scope.period === 'YEAR' ? `${scope.year}년 연간 전망 · ${scope.month}월 기준` : `${scope.year}년 ${scope.month}월`
  const version = dataStatus === 'CONFIRMED' && master?.id ? master.label || scope.versionLabel || '선택 확정본' : ''
  return [period, scope.organizationName || (scope.organizationId ? '선택 조직' : '전사'), version, DATA_NAMES[dataStatus] || '자료 상태 확인 필요'].filter(Boolean).join(' · ')
}

/** 읽기 결과가 없거나 제공되지 않는 항목의 빈 카드를 구성한다.
 * Args: title 제목, basis 조회 기준, description 빈 결과의 확인된 이유, resolvedScope 실제 조회 조건.
 * Returns: 공통 data 카드. Raises: 없음. Side Effects: 없음.
 */
function emptyCard(title, basis, description, resolvedScope) {
  return { kind: 'data', title, basis, description, metrics: [], columns: [], rows: [], empty: true, resolvedScope: { ...resolvedScope } }
}

/** 서버 금액을 억원 단위로 정밀하게 표시한다.
 * Args: value 원 단위 십진 문자열, signed 양수 부호 표시 여부.
 * Returns: 소수 둘째 자리까지 버림 표시한 억원 문자열 또는 —. Raises: 없음. Side Effects: 없음; 원값은 변경하지 않는다.
 */
function money(value, signed = false) {
  const formatted = homeMoney(value)
  return formatted === '—' ? formatted : `${signed && compare(value, '0') > 0 ? '+' : ''}${formatted}억 원`
}

/** 계획 대비 금액의 유불리를 지표 성격에 맞춰 표시한다.
 * Args: amount 차이 원값, metric 지표 코드.
 * Returns: positive/negative/neutral 중 하나. Raises: 없음. Side Effects: 없음.
 */
function differenceTone(amount, metric) {
  if (amount == null) return 'neutral'
  const sign = compare(amount, '0') * (metric === 'COST' ? -1 : 1)
  return sign > 0 ? 'positive' : sign < 0 ? 'negative' : 'neutral'
}

/** 검증된 손익 원값에서 핵심 수치와 비교 표를 구성한다.
 * Args: scope 조건, dataStatus 자료 상태, master 고정 확정본, values {actual,plan,diff} 원화 값.
 * Returns: 반올림 없는 손익 data 카드. Raises: 없음. Side Effects: 없음; 서버 원값을 raw로 함께 보존한다.
 */
function pnlCard(scope, dataStatus, master, values) {
  const metric = scope.metric || 'OP', name = METRIC_NAMES[metric]
  const basis = pnlBasis(scope, dataStatus, master)
  const title = `${scope.organizationName || (scope.organizationId ? '선택 조직' : '전사')} ${name}`
  if (dataStatus === 'NONE' || values.actual == null) return emptyCard(title, basis, '선택한 기준의 손익 자료가 없습니다.', scope)
  const currentLabel = scope.period === 'YEAR' ? '연간 전망' : '실적'
  const tone = differenceTone(values.diff, metric)
  const metrics = [{ label: currentLabel, value: money(values.actual), raw: values.actual }]
  if (values.plan != null) metrics.push({ label: '계획', value: money(values.plan), raw: values.plan })
  if (values.diff != null) metrics.push({ label: '계획 대비', value: money(values.diff, true), raw: values.diff, tone })
  const columns = [{ key: 'name', label: '항목' }, { key: 'actual', label: currentLabel, numeric: true }]
  if (values.plan != null) columns.push({ key: 'plan', label: '계획', numeric: true })
  if (values.diff != null) columns.push({ key: 'diff', label: '차이', numeric: true })
  let description = values.plan == null ? '이 조회에는 계획 비교 금액이 제공되지 않습니다.' : '차이 = 실적 − 계획'
  if (scope.period === 'YEAR' && values.plan != null) description = '차이 = 연간 전망 − 연간 계획'
  if (metric === 'OP' && compare(values.actual, '0') < 0) description = values.diff != null && compare(values.diff, '0') > 0 ? '계획보다 양호하지만 영업손실 상태입니다.' : '영업손실 상태입니다.'
  return {
    kind: 'data', title, basis, description, metrics, columns, resolvedScope: { ...scope },
    rows: [{ name, organizationId: scope.organizationId ? String(scope.organizationId) : null, organizationName: scope.organizationName || '전사', actual: money(values.actual), plan: money(values.plan), diff: money(values.diff, true), raw: { ...values }, tone }],
  }
}

/** 현재 화면의 기준을 고정해 기존 손익 API를 읽는다.
 * Args: api 인증된 GET 함수, scope {year,month,period,masterId?,versionLabel?,organizationId?,organizationName?,metric?}.
 * Returns: 동일 기준의 손익 data 카드와 resolvedScope; 자료 없음과 잠정 상태를 구분한다.
 * Raises: 조건 오류·서버 오류·예상하지 못한 응답은 Error. Side Effects: 기존 /api/v1/home GET 요청만 수행한다.
 */
export async function readHelperPnl(api, scope) {
  const selected = checkedScope(scope)
  selected.period = selected.period === 'YEAR' ? 'YEAR' : 'MONTH'
  selected.metric = selected.metric || 'OP'
  if (!METRIC_NAMES[selected.metric]) throw new Error('매출·영업비용·영업이익 중 조회할 항목을 선택해 주세요.')
  const status = await api(`/api/v1/home/status?year=${selected.year}&month=${selected.month}`)
  const fixedMaster = selected.masterId ? (status.masters || []).find(master => String(master.id) === String(selected.masterId)) || { id: selected.masterId, label: selected.versionLabel } : status.master
  selected.masterId = fixedMaster?.id || null
  selected.versionLabel = fixedMaster?.id ? fixedMaster.label || selected.versionLabel || '' : ''
  const params = new URLSearchParams({ year: String(selected.year), month: String(selected.month), period: selected.period })
  if (fixedMaster?.id) params.set('masterId', String(fixedMaster.id))
  if (selected.organizationId && selected.period === 'MONTH' && selected.metric !== 'OP') {
    params.set('organizationId', String(selected.organizationId))
    const result = await api(`/api/v1/home/division-pnl?${params}`)
    const value = result.values?.find(item => item.key === selected.metric)
    if (!result.included) return emptyCard(`${selected.organizationName || '선택 조직'} ${METRIC_NAMES[selected.metric]}`, pnlBasis(selected, result.dataStatus, fixedMaster), '이 조직은 선택한 손익 자료에 포함되어 있지 않습니다.', selected)
    if (!value && result.dataStatus !== 'NONE') throw new Error('손익 항목을 확인하지 못했습니다. 다시 조회해 주세요.')
    return pnlCard(selected, result.dataStatus, fixedMaster, { actual: value?.actual ?? null, plan: value?.plan ?? null, diff: subtract(value?.actual, value?.plan) })
  }
  if (selected.organizationId) {
    const result = await api(`/api/v1/home/divisions?${params}`)
    const row = result.columns?.find(item => String(item.organization?.id) === String(selected.organizationId))
    if (!row) return emptyCard(`${selected.organizationName || '선택 조직'} ${METRIC_NAMES[selected.metric]}`, pnlBasis(selected, result.dataStatus, fixedMaster), '이 조직은 선택한 손익 자료에 포함되어 있지 않습니다.', selected)
    if (selected.metric === 'COST') return emptyCard(`${selected.organizationName || row.organization.name} 영업비용`, pnlBasis(selected, result.dataStatus, fixedMaster), '조직별 연간 영업비용은 이 조회에서 제공되지 않습니다.', selected)
    const actual = selected.metric === 'OP' ? row.op : row.revenue
    const diff = selected.metric === 'OP' ? row.vsPlanAmount : null
    return pnlCard({ ...selected, organizationName: selected.organizationName || row.organization.name }, result.dataStatus, fixedMaster, { actual, plan: subtract(actual, diff), diff })
  }
  const result = await api(`/api/v1/home/pnl?${params}`)
  const value = result.kpis?.find(item => item.key === selected.metric)
  if (!value && result.dataStatus !== 'NONE') throw new Error('손익 항목을 확인하지 못했습니다. 다시 조회해 주세요.')
  return pnlCard(selected, result.dataStatus, fixedMaster, { actual: value?.actual ?? null, plan: subtract(value?.actual, value?.vsPlanAmount), diff: value?.vsPlanAmount ?? null })
}

/** 선택 연도의 요청 목록을 끝까지 읽되 반복 커서와 과다 페이지를 차단한다.
 * Args: api 인증된 GET 함수, scope 검증된 연도·요청 유형.
 * Returns: 전체 요청 행 배열. Raises: 조회 오류·커서 반복·페이지 한도 초과 시 Error.
 * Side Effects: 제출 요청 목록 GET만 수행하며 중간 목록을 완전한 결과로 반환하지 않는다.
 */
async function requestRows(api, scope) {
  const rows = [], cursors = new Set()
  let cursor = null
  for (let page = 0; page < MAX_REQUEST_PAGES; page++) {
    const params = new URLSearchParams({ type: scope.requestType, year: String(scope.year), limit: '100' })
    if (cursor) params.set('cursor', cursor)
    const result = await api(`/api/v1/submission-requests?${params}`)
    if (!Array.isArray(result.items)) throw new Error('요청 목록을 확인하지 못했습니다. 다시 조회해 주세요.')
    rows.push(...result.items)
    if (!result.nextCursor) return rows
    if (cursors.has(result.nextCursor)) throw new Error('요청 목록을 모두 확인하지 못했습니다. 다시 조회해 주세요.')
    cursor = result.nextCursor
    cursors.add(cursor)
  }
  throw new Error('요청 목록이 많아 모두 확인하지 못했습니다. 요청을 선택한 뒤 다시 조회해 주세요.')
}

/** 대상 조직의 제출 여부를 실제 최신 제출본 상태로 판별한다.
 * Args: target 요청 대상 행. Returns: 검토 대기 또는 승인 제출본이면 true.
 * Raises: 없음. Side Effects: 없음; 재제출 요청과 미요청을 제출 완료로 취급하지 않는다.
 */
function submitted(target) {
  return target.selected === true && ['PENDING', 'APPROVED'].includes(target.latestSubmission?.status)
}

/** 요청별 조직 진행 상태를 원문 식별자와 함께 표시한다.
 * Args: target 요청 대상 행. Returns: 비교 표 행.
 * Raises: 없음. Side Effects: 없음; 재제출 요청을 일반 검토 상태와 구별한다.
 */
function progressRow(target) {
  const workflow = organizationWorkflowStatus(target)
  const rejected = target.latestSubmission?.status === 'REJECTED'
  const state = rejected ? '재제출 필요' : workflow.label
  return { tone: rejected ? 'red' : workflow.tone, organizationId: String(target.organization.id), name: target.organization.name, status: state, due: dateTime(target.dueAt), submissionId: target.latestSubmission?.id || null, submitted: submitted(target) }
}

/** 현재 선택한 요청의 제출 현황을 기존 요청 API에서 읽는다.
 * Args: api 인증된 GET 함수, scope {year,month?,requestId?,requestType?,organizationId?}, options.pendingOnly 미제출만 표시 여부.
 * Returns: 요청 기준·조직별 상태·resolvedScope를 포함한 data 카드. 연간 요청은 year, 월간 요청은 year/month가 필수다.
 * Raises: 조건 오류·요청 기준 불일치·조회 오류·목록 불완전 시 Error.
 * Side Effects: 제출 요청 목록·상세 GET만 수행한다. 요청·제출·소명 상태와 화면 store는 변경하지 않는다.
 */
export async function readHelperProgress(api, scope, { pendingOnly = true } = {}) {
  const type = scope?.requestType || 'MONTHLY_ACTUAL'
  if (!['MONTHLY_ACTUAL', 'ANNUAL_PLAN'].includes(type)) throw new Error('월간 시트 또는 연간 계획 요청을 선택해 주세요.')
  const selected = { ...checkedScope(scope, type === 'MONTHLY_ACTUAL'), requestType: type }
  const period = type === 'ANNUAL_PLAN' ? `${selected.year}년 연간 계획` : `${selected.year}년 ${selected.month}월 월간 시트`
  const title = pendingOnly ? '미제출 조직' : '제출 현황'
  const basis = `${period} · ${selected.organizationName || (selected.organizationId ? '선택 조직' : '요청 대상 조직')}`
  let requestId = selected.requestId
  if (!requestId) {
    const requests = await requestRows(api, selected)
    requestId = requests.find(request => request.type === type && request.year === selected.year && (type === 'ANNUAL_PLAN' || request.month === selected.month))?.id
  }
  selected.requestId = requestId || null
  if (!requestId) return emptyCard(title, basis, '선택한 기간에는 제출 요청이 없습니다.', selected)
  const detail = await api(`/api/v1/submission-requests/${encodeURIComponent(requestId)}`)
  const request = detail.request
  if (!request || request.type !== type || request.year !== selected.year || (type === 'MONTHLY_ACTUAL' && request.month !== selected.month)) throw new Error('선택한 요청의 기간이 현재 화면과 다릅니다. 요청을 다시 선택해 주세요.')
  if (!Array.isArray(detail.targets)) throw new Error('요청 대상 조직을 확인하지 못했습니다. 다시 조회해 주세요.')
  const targets = detail.targets.filter(target => target.selected === true && (!selected.organizationId || String(target.organization.id) === String(selected.organizationId)))
  if (!targets.length) return emptyCard(title, basis, selected.organizationId ? '이 조직은 선택한 요청의 대상이 아닙니다.' : '선택한 요청에 대상 조직이 없습니다.', selected)
  const completed = targets.filter(submitted).length
  const shown = pendingOnly ? targets.filter(target => !submitted(target)) : targets
  return {
    kind: 'data', title, basis: request.title && request.title !== period ? `${basis} · ${request.title}` : basis, resolvedScope: { ...selected },
    description: pendingOnly && !shown.length ? '요청 대상 조직이 모두 제출했습니다.' : pendingOnly ? '미제출 및 재제출이 필요한 조직입니다.' : '선택한 요청의 최신 제출 상태입니다.',
    metrics: [{ label: '요청 대상', value: `${targets.length}개 조직` }, { label: '제출 완료', value: `${completed}개 조직` }, { label: '미제출', value: `${targets.length - completed}개 조직` }],
    columns: [{ key: 'name', label: '조직' }, { key: 'status', label: '상태' }, { key: 'due', label: '회신 기한' }],
    rows: shown.map(progressRow), empty: !shown.length,
  }
}
