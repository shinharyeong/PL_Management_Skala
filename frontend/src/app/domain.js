export const statuses = ['검토 필요', '검토 완료', '소명 진행중', '재검토 필요', '소명 승인 완료', '제외됨']
export const statusTones = ['review', 'submitted', 'progress', 'recheck', 'approved', 'excluded']
export const comparisonTypes = ['실적 vs 계획', '추정 vs 추정', '추정 vs 계획']
/** 비교 기준·현재 금액. 월간 항목은 flattenGapTree가 비교 종류별로 서버 금액(baselineAmount·currentAmount)을 채운다. */
export function valuesFor(item) {
  return { base: item.baselineAmount, current: item.currentAmount }
}
// datetime-local omits a zone; business deadlines are always entered in Seoul time.
export function seoulDeadline(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN
  const timestamp = Date.parse(`${value}:00+09:00`)
  if (!Number.isFinite(timestamp)) return NaN
  return new Date(timestamp + 9 * 60 * 60 * 1000).toISOString().slice(0, 16) === value ? timestamp : NaN
}
export function createMonthlySession() {
  return {
    draft: { baseVersion: 'fixed', compareVersion: 'latest', type: comparisonTypes[0], rateEnabled: true, amountEnabled: true, rate: 5, minimum: 10000000 },
    minimumUnit: 'THOUSAND', applied: null, selection: [], stage: '전체', search: '', sort: '차액 내림차순', unit: 'THOUSAND',
    activeCell: '', detailSource: 'cart', columnWidths: null,
  }
}
export function seoulPeriod() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric' }).formatToParts(new Date())
  return { year: Number(parts.find(p => p.type === 'year').value), month: Number(parts.find(p => p.type === 'month').value) }
}
