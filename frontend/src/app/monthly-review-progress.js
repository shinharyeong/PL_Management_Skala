// 같은 추정 항목이 두 비교 기준에 나타나도 업무 건수는 reviewItemId별로 센다.
export function monthlyReviewItems(byComparison, saved = [], preferred = '실적 vs 계획') {
  const rows = new Map(Object.values(byComparison).flat().map(item => [item.id, item]))
  for (const item of byComparison[preferred] || []) rows.set(item.id, item)
  for (const savedItem of saved) {
    const item = byComparison[savedItem.conditions?.type]?.find(row => row.id === savedItem.id)
    if (item) rows.set(item.id, item)
  }
  return [...rows.values()]
}

// 경영기획팀이 처리할 일(회신 도착, 기준 초과인데 아직 요청 전)이 남으면 소명 대기보다 먼저 보인다. 서버 WorkflowStatusSql과 같은 순서다.
export function monthlyExplanationStatus(items) {
  const states = new Set(items.map(item => item.status))
  if (states.has('재검토 필요')) return '소명 회신'
  if (items.some(item => item.gapExceeded && ['검토 필요', '검토 완료'].includes(item.status))) return '검토 중'
  if (states.has('소명 진행중')) return '소명 진행중'
  if (states.has('검토 필요') || states.has('검토 완료')) return '검토 중'
  if (states.has('소명 승인 완료')) return '소명 승인 완료'
  return states.has('제외됨') ? '제외됨' : '대상 없음'
}
