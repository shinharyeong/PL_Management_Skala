export function homeTodoItems(annual, monthly) {
  return [['ANNUAL',annual],['MONTHLY',monthly]].flatMap(([scope,items]) =>
    (items || []).filter(item=>Number(item.count)>0).map(item=>({...item,scope})))
}
export function homeTodoDestination(todo) {
  return todo.key==='REQUEST_NEEDED' ? (todo.scope==='ANNUAL'?'annual-request':'monthly-request')
    : todo.scope==='ANNUAL'?'annual':'monthly'
}

const ANNUAL_WORK = ['NOT_SUBMITTED', 'REVIEW_NEEDED', 'EXPLANATION_REVIEW_NEEDED']

/** 홈에서 살펴볼 연간 계획 연도: 올해와, 요청이 있는 올해 이후 연도(#135).
 * Args: requests 연간 요청 목록({year}), year 손익 조회 연도. Returns: 오름차순 연도 배열. Raises: 없음. Side Effects: 없음.
 */
export function annualWorkYears(requests, year) {
  return [...new Set([year, ...(requests || []).map(row => Number(row.year)).filter(y => y >= year)])].sort((a, b) => a - b)
}

/** 연간 마감 진행 카드에 보일 연도: 제출·검토가 남은 가장 이른 연도, 없으면 올해.
 * Args: byYear [{year, items}], year 올해. Returns: 연도. Raises: 없음. Side Effects: 없음.
 */
export function annualFocusYear(byYear, year) {
  return (byYear || []).find(({ items }) => (items || []).some(item => ANNUAL_WORK.includes(item.key) && Number(item.count) > 0))?.year ?? year
}

/** 연도별 연간 To Do를 합친다. 올해가 아닌 연도는 제목에 연도를 붙이고, 요청 작성 할 일은 올해만 둔다.
 * Args: byYear [{year, items}], year 올해. Returns: To Do 항목(year 포함). Raises: 없음. Side Effects: 없음.
 */
export function annualTodoItems(byYear, year) {
  return (byYear || []).flatMap(({ year: y, items }) => (items || [])
    .filter(item => Number(item.count) > 0 && (y === year || item.key !== 'REQUEST_NEEDED'))
    .map(item => ({ ...item, year: y, label: y === year ? item.label : `${y}년 ${item.label}` })))
}
