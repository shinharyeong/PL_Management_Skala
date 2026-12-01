// 월간 관리의 '처리 중인 마감 월'. 달력의 이번 달과 분리한다(#130).
// 11월 마감은 12월 초까지 이어지므로, 이번 달 요청이 없으면 가장 최근의 이전 요청을 연다.

const key = period => Number(period.year) * 12 + Number(period.month)

/** 표시할 월간 요청을 고른다.
 * Args: rows 월간 요청 목록({year,month}), chosen 사용자가 고른 기간 또는 null, today 달력의 이번 달.
 * Returns: 요청 행 또는 null(고른 기간·이번 달에 요청이 없음). Raises: 없음. Side Effects: 없음.
 */
export function pickMonthlyRequest(rows, chosen, today) {
  const list = rows || []
  if (chosen) return list.find(row => key(row) === key(chosen)) || null
  const current = list.find(row => key(row) === key(today))
  if (current) return current
  return list.filter(row => key(row) < key(today)).sort((a, b) => key(b) - key(a))[0] || null
}

/** 월간 관리 기간 선택지: 요청이 있는 달 + 이번 달(요청 전이어도 고를 수 있게), 최신 순.
 * Args: rows 월간 요청 목록, today 이번 달. Returns: [{year,month,requested}]. Raises: 없음. Side Effects: 없음.
 */
export function monthlyPeriodOptions(rows, today) {
  const byKey = new Map((rows || []).map(row => [key(row), { year: row.year, month: row.month, requested: true }]))
  if (!byKey.has(key(today))) byKey.set(key(today), { year: today.year, month: today.month, requested: false })
  return [...byKey.entries()].sort((a, b) => b[0] - a[0]).map(([, period]) => period)
}

export const samePeriod = (a, b) => !!a && !!b && key(a) === key(b)
