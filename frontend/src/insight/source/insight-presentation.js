import { formatMoney, formatRoundedMoney } from '../../lib/decimal-display.js'

const COMPLETED = new Set(['REFLECTED', 'NORMALIZED'])

/** 화면 상태 태그의 이름·색. 목록 카드와 상세가 같은 표를 참조한다(따로 만들지 않는다). */
export const INSIGHT_STAGE = {
  REVIEW: { label: '확인 필요', tone: 'bad' }, PROGRESS: { label: '진행 중', tone: 'mute' },
  DONE: { label: '확인 완료', tone: 'ok' }, EXCLUDED: { label: '추적 제외', tone: 'excl' },
}

/** 서버가 검증한 판정으로 완료 여부만 가른다. 담당자 결정(계속 추적 등)은 여기서 보지 않는다(insightCategory 가 합친다).
 * DONE = 시스템이 반영·정상화를 검증한 건, REVIEW = 그 밖의 미해결 건(예정월 미확정 WAITING 포함 — 이유는 판정 문구로 보여 준다).
 * Args: status 저장된 판정. Returns: 'REVIEW'|'DONE'. Raises: 없음. Side Effects: 없음; 금액·기간으로 판정을 새로 만들지 않는다.
 */
export function insightStage(status) {
  return COMPLETED.has(status) ? 'DONE' : 'REVIEW'
}

/** 담당자가 계속 추적하기로 한 건인지(가장 최근 결정이 TRACK). 확인 필요로 옮기거나 재개·제외하면 아니다. */
export function isInsightTracked(item) {
  return item?.decision?.action === 'TRACK'
}

/** 담당자가 추적 제외한 건인지(가장 최근 결정이 EXCLUDE). 재개한 건은 제외가 아니다.
 * Args: item 목록·상세 신호. Returns: 제외 여부. Raises: 없음. Side Effects: 없음.
 */
export function isInsightExcluded(item) {
  return item?.decision?.action === 'EXCLUDE'
}

/** 담당자 처리 기록에 보이는 결정 이름. 결정 종류마다 실제로 한 일을 그대로 쓴다(모르는 값은 값 자체). */
export const INSIGHT_DECISION_LABEL = { EXCLUDE: '추적 제외', RESUME: '추적 재개', TRACK: '계속 추적', REVIEW: '확인 필요로 이동', COMPLETE: '확인 완료' }
export function insightDecisionLabel(action) { return INSIGHT_DECISION_LABEL[action] || String(action || '') }

/** 담당자가 직접 "확인 완료"로 처리한 건인지(가장 최근 결정이 COMPLETE). 다시 열면(RESUME) 아니다. 추적 제외와 다르다. */
export function isInsightCompleted(item) {
  return item?.decision?.action === 'COMPLETE'
}

/** 목록·상세·건수·버튼이 함께 쓰는 하나의 상태 매핑. 우선순위: 담당자 제외 > 담당자 확인 완료 > 서버 검증 완료 > 담당자 계속 추적 > 확인 필요.
 * 처음 분석에서 이미 완료된 건은 확인 필요를 거치지 않고 처리 이력에만 나타난다. 판정(status)은 바꾸지 않는다.
 * Args: item 신호. Returns: EXCLUDED·DONE(처리 이력) 또는 PROGRESS·REVIEW. Raises: 없음. Side Effects: 없음.
 */
export function insightCategory(item) {
  if (isInsightExcluded(item)) return 'EXCLUDED'
  if (isInsightCompleted(item) || insightStage(item?.status) === 'DONE') return 'DONE'
  return isInsightTracked(item) ? 'PROGRESS' : 'REVIEW'
}

/** 신호가 속한 목록(탭·필터). Args: item 신호. Returns: {mode: 'review'|'progress'|'history', filter}. Raises: 없음. Side Effects: 없음. */
export function insightListOf(item) {
  const filter = insightCategory(item)
  return { mode: filter === 'DONE' || filter === 'EXCLUDED' ? 'history' : filter === 'PROGRESS' ? 'progress' : 'review', filter }
}

/** 탭(확인 필요·진행 중·처리 이력)과 (처리 이력의) 상태 필터로 저장 결과에서 목록을 고른다. 'active' 는 확인 필요+진행 중을 함께 본다.
 * Args: signals 저장된 신호 목록, filter ALL 또는 분류 키, mode review|progress|history|active. Returns: 조건에 맞는 새 목록(서버 순서 유지, active 는 확인 필요가 먼저).
 * Raises: 없음. Side Effects: 없음; 서버 분석·이력 삭제를 하지 않는다.
 */
export function filteredInsightSignals(signals, filter = 'ALL', mode = 'active') {
  const picked = (signals || []).filter(item => {
    const list = insightListOf(item)
    if (mode === 'active') return list.mode !== 'history' && (filter === 'ALL' || list.filter === filter)
    return list.mode === mode && (filter === 'ALL' || list.filter === filter)
  })
  return mode === 'active' ? [...picked].sort((a, b) => (insightCategory(a) === 'REVIEW' ? 0 : 1) - (insightCategory(b) === 'REVIEW' ? 0 : 1)) : picked
}

/** 현재 목록에서만 상세 선택을 유지하고 빈 필터에서는 해제한다.
 * Args: listed 표시 목록, currentId 기존 선택. Returns: 선택 ID 또는 null.
 * Raises: 없음. Side Effects: 없음; 숨겨진 완료 건이나 이전 상세를 재사용하지 않는다.
 */
export function selectedInsightSignal(listed, currentId) {
  return listed.find(item => item.id === currentId)?.id || listed[0]?.id || null
}

/** 확정 자료의 상태만 표시하고 과거 월의 반영 판정을 재구성하지 않는다.
 * Args: row 월별 원문 행. Returns: 확정·미확정·자료 없음 안내.
 * Raises: 없음. Side Effects: 없음; 누계 0이나 현재 예정월로 반영·지연을 추정하지 않는다.
 */
export function insightMonthState(row) {
  return { CONFIRMED: '확정', UNCONFIRMED: '미확정 · 추정 참고', MISSING: '확정 자료 없음' }[row?.state] || '상태 확인 필요'
}

/** 월별 표의 한 달이 추적 기간(소명 기준월 ~ 반영 예정월)에서 어디에 놓이는지. 기간 밖 월은 참고용이다.
 * Args: month 'YYYY-MM', claim {baseMonth, targetMonth}. Returns: {label, inPeriod}. Raises: 없음. Side Effects: 없음; 같은 형식 문자열 비교만 쓴다.
 */
export function insightMonthPeriod(month, claim) {
  const base = claim?.baseMonth, target = claim?.targetMonth
  if (!month || !base) return { label: '', inPeriod: true }
  if (month < base) return { label: '기간 이전', inPeriod: false }
  if (month === base) return { label: '소명 기준월', inPeriod: true }
  if (!target) return { label: '추적 중', inPeriod: true }
  if (month === target) return { label: '반영 예정월', inPeriod: true }
  if (month < target) return { label: '추적 기간', inPeriod: true }
  return { label: '예정월 이후 · 참고', inPeriod: false }
}

/** 아카이브로 가는 라우트 쿼리. 제출 ID까지 찾았으면 그 소명 행까지, 못 찾았으면 사업부·연월까지만 연다.
 * Args: ref {organizationId, month 'YYYY-MM', explanationId}, hit 검색 결과(없으면 null). Returns: 쿼리 또는 null(사업부·연월을 모를 때).
 */
export function insightArchiveQuery(ref, hit) {
  if (hit?.submissionId != null) return { org: String(hit.organizationId), year: String(hit.year), month: String(hit.submissionMonth), version: String(hit.submissionId), explanation: String(hit.explanationId) }
  const [year, month] = String(ref?.month || '').split('-').map(Number)
  if (!ref?.organizationId || !year || !month) return null
  return { org: String(ref.organizationId), year: String(year), month: String(month) }
}

/** 근거 소명을 소명 ID 단위로 한 번씩만, 월 → 처음 소명 → 후속 순으로 늘어놓는다.
 * 같은 ID가 여러 출처에서 다시 나오면 한 번만 싣고, 문장이 같아도 ID가 다르면 따로 둔다.
 * Args: evidences 저장된 처음 소명·확인된 후속 소명·같은 문장으로 다시 적힌 소명. Returns: 시간순 목록(입력은 바꾸지 않는다).
 * Raises: 없음. Side Effects: 없음; 후속 답변 후보(연결 미확인)는 여기에 올리지 않는다.
 */
export function insightEvidenceList(evidences) {
  const seen = new Set(), rows = []
  for (const item of evidences || []) {
    const key = item.explanationId != null ? `id:${item.explanationId}` : `${item.role}|${item.month}|${item.text}`
    if (seen.has(key)) continue
    seen.add(key); rows.push(item)
  }
  const roleOrder = { ORIGIN: 0, FOLLOWUP: 1, RELATED: 2 }
  return rows.sort((a, b) => String(a.month || '').localeCompare(String(b.month || ''))
    || (roleOrder[a.role] ?? 3) - (roleOrder[b.role] ?? 3)
    || String(a.explanationId ?? '').localeCompare(String(b.explanationId ?? ''), 'en', { numeric: true }))
}

/** 근거로 확인된 연결이 아닌 후속 답변 후보만 고른다(같은 건으로 검증된 것은 근거 소명에 있다).
 * Args: track 추적. Returns: 접어서 보여 줄 후보 목록. Raises: 없음. Side Effects: 없음.
 */
export function unconfirmedFollowups(track) {
  return (track?.followups || []).filter(item => !(item.result === 'same' && item.verified))
}

/** 근거 소명의 역할 이름. Args: role 서버 역할. Returns: 화면 문구. Raises: 없음. Side Effects: 없음. */
export function insightEvidenceRole(role) {
  return { ORIGIN: '처음 소명', FOLLOWUP: '후속 소명 · 같은 건으로 확인', RELATED: '같은 문장으로 다시 적힌 소명' }[role] || '소명'
}

// ---------------------------------------------------------------- 기간·금액·판정 이유 표시(서버 값을 모양만 바꾼다)

/** 'YYYY-MM' → '4월' 또는 '26년 4월'. 월이 아니면 빈 글자. Args: ym 연월, withYear 연도 포함. Returns: 문구. Raises: 없음. Side Effects: 없음. */
export function monthLabel(ym, withYear = false) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''))
  if (!m) return ''
  return `${withYear ? `${m[1].slice(2)}년 ` : ''}${Number(m[2])}월`
}

/** 서버 문장 속 'YYYY-MM' 을 '26년 8월'로 바꾼다(다른 글자는 그대로). Args: text 서버 문장. Returns: 문장. Raises: 없음. Side Effects: 없음. */
export function readableMonths(text) {
  return String(text || '').replace(/(\d{4})-(\d{2})/g, (_, y, mo) => `${y.slice(2)}년 ${Number(mo)}월`)
}

/** 기간 한 줄: '4월 소명 → 6월 반영 예정'. 연도가 다르면 연도를 붙이고, 예정월이 없으면 날짜를 만들지 않는다.
 * 최초 예정월이 현재와 실제로 다를 때만 최초 일정을 덧붙인다.
 * Args: claim 현재 약속, originClaim 최초 약속. Returns: 한 줄 문구(기준월이 없으면 빈 글자). Raises: 없음. Side Effects: 없음.
 */
export function insightPeriodLine(claim, originClaim) {
  const base = claim?.baseMonth, target = claim?.targetMonth
  if (!base) return ''
  if (!target) return `${monthLabel(base)} 소명 · 반영 예정월 미확인`
  const years = base.slice(0, 4) !== target.slice(0, 4)
  let line = `${monthLabel(base, years)} 소명 → ${monthLabel(target, years)} 반영 예정`
  const first = originClaim?.targetMonth
  if (first && first !== target) line += ` (최초 예정 ${monthLabel(first, first.slice(0, 4) !== target.slice(0, 4))})`
  return line
}

/** 목록 카드의 한 줄 요약('사업부 · 항목 · 2026-04 → 2026-06')을 사업부·항목·기준월·예정월로 나눈다.
 * 목록 응답에는 약속 필드가 따로 없어 서버가 만든 이 한 줄만 읽는다. 모양이 다르면 그대로 보여 주고 날짜는 만들지 않는다.
 * Args: orgSummary 서버 한 줄. Returns: {text, baseMonth, targetMonth}. Raises: 없음. Side Effects: 없음.
 */
export function parseSignalSummary(orgSummary) {
  const parts = String(orgSummary || '').split(' · ')
  const m = parts.length >= 2 ? /^(\d{4}-\d{2}) → (\d{4}-\d{2})$/.exec(parts[parts.length - 1]) : null
  if (!m) return { text: String(orgSummary || ''), baseMonth: null, targetMonth: null }
  return { text: parts.slice(0, -1).join(' · '), baseMonth: m[1], targetMonth: m[2] }
}

/** 금액이 0인지, 값이 있는지, 없는지(미제공·계산 불가)를 구분한다. Args: won 원 단위 십진 문자열. Returns: 'value'|'zero'|'missing'. Raises: 없음. Side Effects: 없음. */
export function amountState(won) {
  if (won === null || won === undefined || won === '') return 'missing'
  const text = String(won).trim()
  if (!/^-?\d+(\.\d+)?$/.test(text)) return 'missing'
  return /^-?0+(\.0+)?$/.test(text) ? 'zero' : 'value'
}

/** 서버 원금액을 억원 소수 둘째 자리로 반올림해 보여 준다(없으면 '—'). Args: value 원 단위, sign 부호. Returns: 문구. Raises: 없음. Side Effects: 없음. */
export function insightAmount(value, { sign = false } = {}) {
  const formatted = formatRoundedMoney(value, 'HUNDRED_MILLION', 2)
  if (formatted === '—') return formatted
  const prefix = sign && !formatted.startsWith('-') && !/^0(?:\.0+)?$/.test(formatted) ? '+' : ''
  return `${prefix}${formatted}억`
}

/** 반올림 전 원금액을 마우스 설명에 보존한다. Args: value 원 단위. Returns: 안내 문구. Raises: 없음. Side Effects: 없음. */
export function insightAmountTitle(value) { const formatted = formatMoney(value, 'KRW'); return formatted === '—' ? '자료 없음' : `원금액 ${formatted}원` }

/** 목록 카드에 보일 금액 하나. 계획 차이(소명 기준월)로 의미가 분명한 값만 돌려주고, 없으면 null(숫자 줄을 만들지 않는다).
 * Args: signal 목록 신호. Returns: {label, won, zero}|null. Raises: 없음. Side Effects: 없음.
 */
export function insightCardAmount(signal) {
  const impact = signal?.impact
  if (!impact || impact.kind !== 'MONTHLY') return null
  const state = amountState(impact.amountWon)
  if (state === 'missing') return null
  const base = parseSignalSummary(signal.orgSummary).baseMonth
  return { label: `${base ? monthLabel(base) : '소명 월'} 계획 차이`, won: impact.amountWon, zero: state === 'zero' }
}

/** 예정월 이후 달에 같은 건으로 늦게 완료된 건인지(서버가 준 확인 월이 예정월과 다를 때). */
const late = track => !!track?.confirmedMonth && !!track?.claim?.targetMonth && track.confirmedMonth !== track.claim.targetMonth
function lateReason(track, word) {
  const t = monthLabel(track.claim.targetMonth), c = monthLabel(track.confirmedMonth)
  return `예정월(${t})에는 ${word}되지 않았지만, ${c}에 같은 건의 후속 소명과 확정 실적으로 ${word}를 확인했어요.`
}

/** 상세 제목 아래 판정 이유 한 문장. 같은 상태 태그라도 실제 판정값·근거에 따라 이유가 달라진다.
 * 반영 여부를 단정하지 않고(자료·연결이 없으면 '확인할 근거가 부족해요'), 서버가 준 판정 이유에 구체적 정보(없는 자료 등)가 있으면 그것을 쓴다.
 * Args: detail 상세(status·track·decision). Returns: 문구. Raises: 없음. Side Effects: 없음; 판정을 새로 만들지 않는다.
 */
export function insightReason(detail) {
  const track = detail?.track, status = detail?.status, claim = track?.claim || {}
  const server = readableMonths(track?.statusReason || '')
  const target = claim.targetMonth ? monthLabel(claim.targetMonth, claim.baseMonth && claim.baseMonth.slice(0, 4) !== claim.targetMonth.slice(0, 4)) : ''
  if (isInsightExcluded(detail)) return '담당자가 추적을 제외했어요. 아래 메모를 확인하고 필요하면 다시 추적할 수 있어요.'
  switch (status) {
    case 'WAITING':
      if (!target) return server || '예정한 달의 실적이 확정되면 시스템이 다시 확인해요.'
      return track?.balance?.progress === 'PARTIAL'
        ? `같은 건의 후속 소명과 일부 차이 감소는 확인됐어요. 새 예정월(${target})의 실적이 확정되면 시스템이 다시 확인해요.`
        : `예정월 실적 확정 전 · ${target} 실적이 확정되면 시스템이 다시 확인해요.`
    case 'REFLECTED':
      if (late(track)) return lateReason(track, '반영')
      return `후속 소명이 같은 건을 말하고, ${target || '대상 월'}까지 누계 차이가 Gap 기준 안으로 상쇄돼 반영이 확인됐어요.`
    case 'NORMALIZED':
      if (late(track)) return lateReason(track, '정상화')
      return `${target || '대상 월'}의 차이가 Gap 기준 안으로 돌아와 정상화가 확인됐어요.`
    case 'PARTIAL':
      return `같은 건의 후속 소명과 차이 감소는 확인됐지만, ${target || '대상 월'}까지 남은 차이가 있어요. 남은 부분의 반영 일정을 확인해 주세요.`
    case 'OPPOSITE_OBSERVED':
      return '계획 대비 차이가 반대 방향으로 바뀐 것은 보이지만, 후속 소명으로 같은 건임을 확인하지 못했어요. 같은 거래인지 확인해 주세요.'
    case 'NOT_REFLECTED':
      return `${target || '대상 월'}에 반대 방향 차이가 확인되지 않았어요. 반영이 늦어지는지 확인해 주세요.`
    case 'NOT_NORMALIZED':
      return `${target || '대상 월'}에도 Gap 기준을 넘는 차이가 남아 있어요. 정상화 일정을 확인해 주세요.`
    case 'NEEDS_REVIEW':
      if (claim.comparedTo === 'PREVIOUS') return '소명이 계획이 아닌 직전 추정을 기준으로 말해, 계획 대비 확정 실적으로는 반영 여부를 확인할 근거가 부족해요.'
      if (/비교 기준/.test(track?.statusReason || '')) return '소명에 비교 기준(계획 대비 등)이 적혀 있지 않아, 반영 여부를 확인할 근거가 부족해요.'
      if (/기준 월의 확정 차이/.test(track?.statusReason || '')) return '소명 기준월의 확정 차이를 알 수 없어, 반영 여부를 확인할 근거가 부족해요.'
      return server || '확인할 근거가 부족해요.'
    default:
      return server || '확인할 근거가 부족해요.'
  }
}

/** AI 설명 옆에 보일 '다음에 할 일' 한 줄. 판정과 담당자 결정으로만 고르며 새 판정을 만들지 않는다.
 * Args: item 상세(status·decision·track). Returns: 문구(필요 없으면 빈 문자열). Raises: 없음. Side Effects: 없음.
 */
export function insightNextAction(item) {
  switch (insightCategory(item)) {
    case 'DONE': return ''
    case 'EXCLUDED': return '다시 확인하려면 추적을 재개하세요.'
    case 'PROGRESS': return item?.status === 'WAITING' ? '예정월 실적이 확정되면 시스템이 다시 확인해요. 검토가 필요하면 확인 필요로 옮기세요.' : '검토가 필요해지면 확인 필요로 옮기세요.'
    default: return item?.status === 'WAITING' ? '예정월 실적 확정 전이에요. 계속 지켜보려면 “계속 추적”을 누르세요.' : '소명과 확정 실적을 확인하고, 계속 지켜볼지 제외할지 정하세요.'
  }
}

const SETTLE_TYPES = new Set(['NORMALIZE', 'ONE_OFF'])

/** 관련 표: 판정에 실제로 쓴 월만(소명 기준월·예정월·늦게 확인한 월·같은 건으로 검증된 후속 회신 월)을 오름차순으로 보인다.
 * 확정 실적 칸에는 확정 자료만 넣고, 추정·누락은 '확정 대기'·'자료 없음'으로 구분한다(가짜 0 없음).
 * Args: track 서버 추적. Returns: [{month, label, plan, actual, diff, kind, state}]. Raises: 없음. Side Effects: 없음; 값을 계산하거나 추정하지 않는다.
 */
export function insightRelatedRows(track) {
  const claim = track?.claim || {}, rows = track?.months || []
  const followed = new Set((track?.followups || []).filter(item => item.result === 'same' && item.verified && item.month).map(item => item.month))
  const used = new Set([claim.baseMonth, claim.targetMonth, track?.confirmedMonth, ...(track?.verification?.usedMonths || []), ...followed].filter(Boolean))
  return rows.filter(row => used.has(row.month)).sort((a, b) => a.month.localeCompare(b.month)).map(row => {
    const kinds = []
    if (row.month === claim.baseMonth) kinds.push('소명 기준월')
    if (row.month === claim.targetMonth) kinds.push('예정월')
    if (track?.confirmedMonth === row.month && row.month !== claim.targetMonth) kinds.push('확인 월')
    if (followed.has(row.month)) kinds.push('후속 확인')
    return { month: row.month, label: monthLabel(row.month, true), plan: row.plan ?? null, kind: kinds.join(' · ') || '검증 사용',
      state: row.state, actual: row.state === 'CONFIRMED' ? row.actual : null, diff: row.state === 'CONFIRMED' ? row.diff : null }
  })
}

/** 남은 계획 차이(유형별 검증값). 서버가 준 verification 을 쓰고, 이전 실행 결과에는 이연 건만 기존 잔여 차이를 쓴다.
 * 정상화·일회성 건은 대상 월(또는 확인 월) 차이이고, 이연 건은 남은 누계 차이다. 값이 없으면 0으로 채우지 않는다.
 * Args: track 서버 추적. Returns: {label, state: value|zero|waiting|need, won, basis} 또는 null(검증값을 보일 수 없는 옛 건).
 * Raises: 없음. Side Effects: 없음; 조회 날짜가 아니라 값이 기대는 확정 기준월을 basis 로 알려 준다.
 */
export function insightVerification(track) {
  const claim = track?.claim
  if (!claim?.baseMonth) return null
  const v = track.verification
  const settles = SETTLE_TYPES.has(claim.claimType)
  let label = v?.label, state = v?.state, won = v?.valueWon ?? null, month = v?.month ?? null
  if (!v) {
    const balance = track?.balance?.scope === 'ITEM_PLAN_VARIANCE_REFERENCE' ? track.balance : null
    label = settles ? '정상화 검증(확인 월 차이)' : '남은 누계 차이'
    const confirmed = (track?.months || []).filter(row => row.state === 'CONFIRMED' && (!claim.targetMonth || row.month <= claim.targetMonth))
    if (!settles && balance?.remainingGapWon != null) { state = 'VALUE'; won = balance.remainingGapWon; month = confirmed.at(-1)?.month ?? null }
    else state = 'NEED_BASIS'
  }
  if (state === 'VALUE') return { label, state: amountState(won) === 'zero' ? 'zero' : 'value', won, basis: month ? `${monthLabel(month, true)} 확정 기준` : '확정 자료 기준' }
  if (state === 'WAITING') return { label, state: 'waiting', won: null, basis: '예정월 실적 확정 후 계산' }
  return { label, state: 'need', won: null, basis: '기준월 계획 차이와 비교할 확정 근거가 아직 부족해요' }
}
