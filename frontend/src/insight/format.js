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

/** 보고서 4단계 소명 분류 4종(분류함 이름) → 칩 종류. 화면의 태그는 이 4가지뿐이다. */
export const REASON_BY_NAME = { '월정액 추정 Gap': 'RECURRING', '이연 효과': 'DEFERRAL', '일시적 효과': 'TEMPORARY', '기타 과추정 등': 'OTHER' }

/** 칩 모양 이름: 분류 4종만 그린다. 모르는 값은 칩을 그리지 않도록 빈 문자열. */
export function reasonChipClass(type) {
  return { RECURRING: 'chip-recurring', DEFERRAL: 'chip-deferral', TEMPORARY: 'chip-temporary', OTHER: 'chip-other' }[type] || ''
}

/** 월간 시트 AI 칩 모양: 알려진 kind 는 색을 나누고 모르는 kind 는 기본 모양. */
export function sheetChipClass(kind) {
  return { REPEAT: 'ai-chip-repeat', PROMISE: 'ai-chip-promise' }[kind] || 'ai-chip-default'
}
