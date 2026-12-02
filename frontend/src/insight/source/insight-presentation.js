const COMPLETED = new Set(['REFLECTED', 'NORMALIZED'])

/** 서버 판정을 업무 목록의 상태 묶음으로 표시한다.
 * Args: status 저장된 판정. Returns: 대기·일부·미반영·완료 묶음.
 * Raises: 없음. Side Effects: 없음; 금액·기간으로 판정을 새로 만들지 않는다.
 */
export function insightStage(status) {
  if (COMPLETED.has(status)) return 'DONE'
  if (status === 'PARTIAL') return 'PARTIAL'
  return ['NOT_REFLECTED', 'NOT_NORMALIZED'].includes(status) ? 'OVERDUE' : 'WAITING'
}

/** 담당자가 추적 제외한 건인지(가장 최근 결정이 EXCLUDE). 재개한 건은 제외가 아니다.
 * Args: item 목록·상세 신호. Returns: 제외 여부. Raises: 없음. Side Effects: 없음.
 */
export function isInsightExcluded(item) {
  return item?.decision?.action === 'EXCLUDE'
}

/** 탭 분류 기준. 담당자 제외가 자료 판정보다 우선하고, 판정 자체(status)는 바꾸지 않는다.
 * Args: item 신호. Returns: WAITING·PARTIAL·OVERDUE(진행 중) 또는 DONE·EXCLUDED(처리 이력). Raises: 없음. Side Effects: 없음.
 */
export function insightCategory(item) {
  return isInsightExcluded(item) ? 'EXCLUDED' : insightStage(item?.status)
}

/** 신호가 속한 목록(탭·필터). Args: item 신호. Returns: {mode: 'active'|'history', filter}. Raises: 없음. Side Effects: 없음. */
export function insightListOf(item) {
  const filter = insightCategory(item)
  return { mode: filter === 'DONE' || filter === 'EXCLUDED' ? 'history' : 'active', filter }
}

/** 진행 중·처리 이력 탭과 상태 필터로 저장 결과에서 목록을 고른다.
 * Args: signals 저장된 신호 목록, filter ALL 또는 분류 키, mode active|history. Returns: 조건에 맞는 새 목록.
 * Raises: 없음. Side Effects: 없음; 서버 분석·이력 삭제를 하지 않는다.
 */
export function filteredInsightSignals(signals, filter = 'ALL', mode = 'active') {
  return (signals || []).filter(item => {
    const list = insightListOf(item)
    return list.mode === mode && (filter === 'ALL' || list.filter === filter)
  })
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

/** 동일 조직·전체 원문·분류의 중복만 묶어 타임라인의 근거 ID를 보존한다.
 * Args: evidences 저장된 원래 소명·후속 회신·관련 근거. Returns: main·related 표시 묶음.
 * Raises: 없음. Side Effects: 없음; 끝 문장 일치만으로 다른 조직·다른 원인을 합치지 않는다.
 */
export function groupInsightEvidence(evidences) {
  const main = [], groups = new Map()
  for (const item of evidences || []) {
    const organization = item.organizationId || item.orgId || item.orgName || item.explanationId
    if (item.role === 'RELATED') {
      const key = JSON.stringify([organization, item.text, item.category])
      const group = groups.get(key) || { key, reason: item.text, orgName: item.orgName, category: item.category, months: new Map(), ids: [] }
      if (!group.months.has(item.month)) group.months.set(item.month, item.text)
      if (!group.ids.includes(item.explanationId)) group.ids.push(item.explanationId)
      groups.set(key, group)
    } else {
      const duplicate = main.find(row => row.role === item.role && row.month === item.month && row.text === item.text
        && row.organization === organization && row.category === item.category)
      if (duplicate) { if (!duplicate.ids.includes(item.explanationId)) duplicate.ids.push(item.explanationId) }
      else main.push({ ...item, organization, ids: [item.explanationId] })
    }
  }
  return { main, related: [...groups.values()].map(group => ({ ...group, months: [...group.months.entries()].sort(([a], [b]) => a.localeCompare(b)) })) }
}
