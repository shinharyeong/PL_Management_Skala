/** 표시 서식만 바꾸는 함수들. 계산(합계·비교)은 하지 않는다: 서버가 준 값을 그대로 모양만 바꾼다. */

const EOK = 100000000

/** 원 단위 문자열을 "+6억"/"-2억"/"0"처럼 보여 준다. sign=true 면 양수에 + 를 붙인다. 값이 없거나 숫자가 아니면 '—'. */
export function formatEok(won, { sign = false } = {}) {
  if (won === null || won === undefined || won === '') return '—'
  const n = Number(won)
  if (!Number.isFinite(n)) return '—'
  if (n === 0) return '0'
  const abs = Math.abs(n)
  const text = abs >= EOK ? `${trim(abs / EOK)}억` : `${Math.round(abs / 10000).toLocaleString('ko-KR')}만원`
  return `${n < 0 ? '-' : sign ? '+' : ''}${text}`
}

const trim = value => String(Math.round(value * 10) / 10).replace(/\.0$/, '')

/** 목록 카드 오른쪽 금액: MONTHLY → "월 +6억", DEFERRED → "이연 9억". 모르는 종류는 금액만 보여 준다. */
export function impactText(impact) {
  if (!impact) return ''
  if (impact.kind === 'MONTHLY') return `월 ${formatEok(impact.amountWon, { sign: true })}`
  if (impact.kind === 'DEFERRED') return `이연 ${formatEok(impact.amountWon)}`
  return formatEok(impact.amountWon, { sign: true })
}

/** 보고서 4단계 소명 분류 4종(분류함 이름) → 칩 종류. 화면의 태그는 이 4가지뿐이다. */
export const REASON_BY_NAME = { '월정액 추정 Gap': 'RECURRING', '이연 효과': 'DEFERRAL', '일시적 효과': 'TEMPORARY', '기타 과추정 등': 'OTHER' }
/** 신호 종류(서버 signalType) → 분류 4종 칩 종류. */
export const REASON_BY_SIGNAL = { RECURRING_CHECK: 'RECURRING', DEFERRAL_CHECK: 'DEFERRAL', TEMPORARY_CHECK: 'TEMPORARY' }

/** 칩 모양 이름: 분류 4종만 그린다. 모르는 값은 칩을 그리지 않도록 빈 문자열. */
export function reasonChipClass(type) {
  return { RECURRING: 'chip-recurring', DEFERRAL: 'chip-deferral', TEMPORARY: 'chip-temporary', OTHER: 'chip-other' }[type] || ''
}

/** 월간 시트 AI 칩 모양: 알려진 kind 는 색을 나누고 모르는 kind 는 기본 모양. */
export function sheetChipClass(kind) {
  return { REPEAT: 'ai-chip-repeat', PROMISE: 'ai-chip-promise' }[kind] || 'ai-chip-default'
}

/** 칩 목록에서 그릴 수 있는 것만 남긴다(서버가 준 목록을 그대로, 모르는 유형은 제외). */
export function visibleReasonChips(chips) {
  return (Array.isArray(chips) ? chips : []).filter(chip => reasonChipClass(chip?.type) && chip?.label)
}

/** 접을 수 있는 계층 표에서 접힌 상위 항목 아래의 행을 숨긴다. 접힘은 화면 상태이고 값은 바꾸지 않는다. */
export function visibleRows(rows, collapsedIds) {
  const out = []
  let hideBelow = null
  for (const row of rows || []) {
    if (hideBelow !== null && row.level > hideBelow) continue
    hideBelow = null
    out.push(row)
    if (collapsedIds.has(row.id)) hideBelow = row.level
  }
  return out
}
