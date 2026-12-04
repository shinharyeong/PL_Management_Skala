import { formatMoney, formatRoundedMoney } from '../../lib/decimal-display.js'

const COMPLETED = new Set(['REFLECTED', 'NORMALIZED'])

/** 화면 상태 태그의 이름·색. 목록 카드와 상세가 같은 표를 참조한다(따로 만들지 않는다). */
export const INSIGHT_STAGE = {
  REVIEW: { label: '확인 필요', tone: 'bad' }, PROGRESS: { label: '진행 중', tone: 'mute' },
  DONE: { label: '확인 완료', tone: 'ok' }, EXCLUDED: { label: '추적 제외', tone: 'excl' },
}

/** 서버의 세부 판정을 화면의 네 묶음(확인 필요·진행 중·확인 완료·추적 제외) 중 상태 셋으로 표시한다.
 * REVIEW(확인 필요) = 일부만 반영됐거나 반영 근거가 부족해 담당자가 봐야 하는 건,
 * PROGRESS(진행 중) = 예정 월 실적이 확정되면 시스템이 다시 확인할 건,
 * DONE(확인 완료) = 시스템이 반영 또는 정상화를 확인한 건.
 * Args: status 저장된 판정. Returns: 'REVIEW'|'PROGRESS'|'DONE'. Raises: 없음. Side Effects: 없음; 금액·기간으로 판정을 새로 만들지 않는다.
 */
export function insightStage(status) {
  if (COMPLETED.has(status)) return 'DONE'
  if (status === 'WAITING') return 'PROGRESS'            // 대상 월 미확정: 실적이 확정되면 시스템이 자동으로 다시 본다
  return 'REVIEW'                                        // PARTIAL·NEEDS_REVIEW·OPPOSITE_OBSERVED·NOT_REFLECTED·NOT_NORMALIZED: 담당자가 봐야 하는 건
}

/** 담당자가 추적 제외한 건인지(가장 최근 결정이 EXCLUDE). 재개한 건은 제외가 아니다.
 * Args: item 목록·상세 신호. Returns: 제외 여부. Raises: 없음. Side Effects: 없음.
 */
export function isInsightExcluded(item) {
  return item?.decision?.action === 'EXCLUDE'
}

/** 탭 분류 기준. 담당자 제외가 자료 판정보다 우선하고, 판정 자체(status)는 바꾸지 않는다.
 * Args: item 신호. Returns: REVIEW·PROGRESS(추적 중) 또는 DONE·EXCLUDED(처리 이력). Raises: 없음. Side Effects: 없음.
 */
export function insightCategory(item) {
  return isInsightExcluded(item) ? 'EXCLUDED' : insightStage(item?.status)
}

/** 신호가 속한 목록(탭·필터). Args: item 신호. Returns: {mode: 'active'|'history', filter}. Raises: 없음. Side Effects: 없음. */
export function insightListOf(item) {
  const filter = insightCategory(item)
  return { mode: filter === 'DONE' || filter === 'EXCLUDED' ? 'history' : 'active', filter }
}

const ACTIVE_ORDER = { REVIEW: 0, PROGRESS: 1 }

/** 추적 중 목록을 확인 필요 → 진행 중 순으로 둔다. 같은 상태 안에서는 서버가 준 순서를 그대로 유지한다(안정 정렬).
 * 서버는 기간 조건의 전체 목록을 한 번에 주므로(페이지네이션 없음) 받은 목록 전체를 정렬해도 순서가 왜곡되지 않는다.
 * Args: items 추적 중 신호. Returns: 새 목록. Raises: 없음. Side Effects: 없음.
 */
export function orderActiveInsights(items) {
  return [...items].sort((a, b) => (ACTIVE_ORDER[insightCategory(a)] ?? 2) - (ACTIVE_ORDER[insightCategory(b)] ?? 2))
}

/** 추적 중·처리 이력 탭과 (처리 이력의) 상태 필터로 저장 결과에서 목록을 고른다.
 * Args: signals 저장된 신호 목록, filter ALL 또는 분류 키, mode active|history. Returns: 조건에 맞는 새 목록(추적 중은 확인 필요가 먼저).
 * Raises: 없음. Side Effects: 없음; 서버 분석·이력 삭제를 하지 않는다.
 */
export function filteredInsightSignals(signals, filter = 'ALL', mode = 'active') {
  const picked = (signals || []).filter(item => {
    const list = insightListOf(item)
    return list.mode === mode && (filter === 'ALL' || list.filter === filter)
  })
  return mode === 'active' ? orderActiveInsights(picked) : picked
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
        : `${target} 실적이 확정되면 시스템이 다시 확인해요.`
    case 'REFLECTED':
      return `후속 소명이 같은 건을 말하고, ${target || '대상 월'}까지 누계 차이가 Gap 기준 안으로 상쇄돼 반영이 확인됐어요.`
    case 'NORMALIZED':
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
