import { versionLabel } from './presentation.js'
import { parseExplanationQuery, asksHow, followUpFrom, isLeadingFollowUp } from './helper-guide.js'

/** 화면에서 명시적으로 선택한 업무 기준만 헬퍼에 전달한다.
 * Args: route 현재 라우트, store 업무 스토어, published 화면이 발행한 기준.
 * Returns: 화면·사용자에 귀속된 조회 조건. Raises: 없음. Side Effects: 없음.
 */
export function helperScope(route, store, published) {
  const page = String(route.name || '')
  const valid = published?.page === page && String(published.actorId) === String(store.actor?.id)
  if (valid) return { ...published }
  const monthly = ['monthly', 'monthly-request', 'calculator', 'cell', 'workspace'].includes(page)
  const request = monthly ? store.monthlyRequest?.request : null
  const period = monthly ? store.monthlyShown || store.monthlyPeriod || request : null
  const detail = ['calculator', 'cell', 'workspace'].includes(page)
  const org = detail ? store.organizations.find(item => String(item.id) === String(store.activeOrg)) : null
  return { page, actorId: store.actor?.id, year: period?.year || null, month: period?.month || null,
    period: 'MONTH', requestId: request?.id, requestType: monthly ? 'MONTHLY_ACTUAL' : null,
    organizationId: org?.id, organizationName: org?.name }
}

/** 조건 변경 감지용 키를 만든다. 로딩 상태 변화는 대화 기준 변경으로 취급하지 않는다.
 * Args: scope 화면 기준. Returns: 안정적인 문자열. Raises: 없음. Side Effects: 없음.
 */
export function helperScopeKey(scope) {
  return JSON.stringify([scope.page, scope.actorId, scope.year, scope.month, scope.period, scope.masterId,
    scope.organizationId, scope.requestId, scope.versionLabel, scope.submissionId, scope.annualMasterId])
}

/** 현재 화면의 기준을 짧게 표시한다. 연간 요청과 연간 전망을 구분한다.
 * Args: scope 화면 기준. Returns: 표시 문자열. Raises: 없음. Side Effects: 없음.
 */
export function helperScopeLabel(scope) {
  const parts = []
  if (scope.year) parts.push(scope.month ? `${scope.year}년 ${scope.month}월` : `${scope.year}년`)
  if (scope.requestType === 'ANNUAL_PLAN') parts.push('연간 계획')
  else if (scope.page === 'organizations' && scope.period === 'YEAR') parts.push(scope.annualMasterId ? '연간 확정 계획' : '연간 계획')
  else if (scope.period === 'YEAR') parts.push('연간 전망')
  if (scope.versionLabel) parts.push(versionLabel(scope.versionLabel))
  if (scope.organizationName) parts.push(scope.organizationName)
  return parts.join(' · ')
}

const ACTIONS = {
  home: [['계획과 비교', '영업이익 계획과 실적 비교해줘'], ['소명 찾기', '소명 찾아줘'], ['현재 기준', '현재 기준 알려줘']],
  monthly: [['미제출 조직', '전체 미제출 조직 보여줘'], ['진행 현황', '전체 제출 진행 현황 보여줘'], ['요청 작성', '월간 시트 요청 어떻게 해?']],
  annual: [['미제출 조직', '전체 연간 계획 미제출 조직 보여줘'], ['진행 현황', '전체 연간 계획 제출 진행 현황 보여줘'], ['요청 작성', '연간 계획 요청 어떻게 해?']],
  organizations: [['소명 찾기', '소명 찾아줘'], ['월별 취합본', '월별 취합본 어디 있어?'], ['현재 기준', '현재 기준 알려줘']],
  insights: [['근거 소명', '추적 근거 어디 있어?'], ['상태 안내', '상태 설명 알려줘'], ['처리 이력', '처리 이력 어디 있어?']],
  reports: [['손익 참고자료', '손익 참고자료 어디 있어?'], ['저장한 틀', '내 틀로 시작 어디 있어?'], ['PDF 불러오기', 'PDF에서 틀 만들기 어떻게 해?']],
  notifications: [['월간 진행 현황', '월간 진행 현황 어디 있어?'], ['소명 찾기', '소명 찾아줘'], ['처리 이력', '처리 이력 어디 있어?']],
}

/** 현재 화면에서 쓸 수 있는 세 개의 도움 동작을 제공한다.
 * Args: page 라우트 이름. Returns: label/question 배열. Raises: 없음. Side Effects: 없음.
 */
export function helperActions(page) {
  const group = ['monthly-request', 'calculator', 'cell', 'workspace'].includes(page) ? 'monthly' : page === 'annual-request' ? 'annual' : page
  return (ACTIONS[group] || ACTIONS.notifications).map(([label, question]) => ({ label, question }))
}

/** 헬퍼 첫 화면에서 바로 실행할 수 있는 자주 쓰는 도움을 제공한다.
 * Args: page 현재 라우트 이름. Returns: 제목·설명·질문·아이콘 경로 여섯 개.
 * Raises: 없음. Side Effects: 없음; 연간 화면에서는 요청·현황 질문도 연간 기준으로 맞춘다.
 */
export function helperFrequentQuestions(page) {
  const annual = String(page).startsWith('annual')
  return [
    { label: '계획 대비 실적', description: '영업이익과 차이 금액 확인', question: '영업이익 계획과 실적 비교해줘', icon: 'M4 20h16M7 16V9m5 7V4m5 12v-5' },
    { label: '미제출 조직', description: annual ? '연간 계획 제출 현황 확인' : '아직 제출하지 않은 조직 확인', question: annual ? '전체 연간 계획 미제출 조직 보여줘' : '전체 미제출 조직 보여줘', icon: 'M9 5H5v15h14V5h-4M9 3h6v4H9zM8 12h5m-5 4h8' },
    { label: '소명 찾기', description: '현재 기준의 소명과 원문 찾기', question: '소명 찾아줘', icon: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm5-1 5 5' },
    { label: '요청 작성 방법', description: annual ? '연간 계획 요청 순서 안내' : '월간 시트 요청 순서 안내', question: annual ? '연간 계획 요청 어떻게 해?' : '월간 시트 요청 어떻게 해?', icon: 'm12 5 7 7-7 7M4 12h15' },
    { label: '처리 이력', description: '소명 처리 내역 확인', question: '소명 처리 이력 어디 있어?', icon: 'M4 11a8 8 0 1 1 2 7M4 4v7h7m1-4v5l3 2' },
    { label: '보고서 틀 불러오기', description: '저장한 틀로 보고서 시작', question: '내 틀로 시작 어떻게 해?', icon: 'M5 3h10l4 4v14H5zM15 3v5h4M9 12h6m-6 4h6' },
  ]
}

/** 조회·안내 질문을 분리한다. 조직 이름만으로 수치 질문을 소명 검색에 넘기지 않는다.
 * Args: text 질문, lastKind 직전 조회 유형. Returns: basis/progress/pnl/explanation/followup 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
export function helperIntent(text, lastKind = null) {
  const value = String(text).replace(/\s/g, '')
  const pnlQuestion = /(영업이익|매출|영업비용|손익|실적|계획)/.test(value) && /(얼마|비교|차이|알려|보여|어때|대비|미달|금액|[은는도]\?)/.test(value)
  if (/(반영|정상화)/.test(value) && !/어디|위치/.test(value)) return 'reflection'
  if (/어디|위치/.test(value) || asksHow(text)) return null
  if (/영업이익률|인건비|순이익|현금|부채|자산/.test(value)) return 'unsupported-metric'
  if (/미제출|안(냈|낸|내|올)|제출.*(진행|현황|상태)|진행현황|제출대기/.test(value)) return 'progress'
  if (/소명/.test(value)) return /(요청|재제출|보완)/.test(value) ? null : 'explanation'
  if (pnlQuestion) return 'pnl'
  if (/(현재|지금|선택|기준).*(기준|버전|확정본)|무슨버전|어떤버전/.test(value)) return 'basis'
  if (lastKind && /^(그럼|그러면|그렇다면|이어서|같은기준|다른조직|다른사업부|다른부문|지난달|전월|이번달|이번기준월|\d{1,2}월|\d{4}년|전사|전체)/.test(value)) return 'followup'
  return null
}

/** 질문 분류와 별개로 이어 묻기의 기준을 선택한다. 화면 복귀 표현을 우선한다.
 * Args: text 질문, screen 현재 화면 기준, previous 직전 성공 조회 기준 또는 null, organizations 조직 목록.
 * Returns: 화면 또는 직전 조회 기준의 복사본. 명시한 조건은 helperQuestionScope에서 적용한다.
 * Raises: 없음. Side Effects: 없음; 달력의 현재 월을 추정하지 않는다.
 */
export function helperReadBase(text, screen, previous, organizations = []) {
  const value = String(text).replace(/\s/g, '')
  if (!previous) return { ...screen }
  if (/이번(달|기준월)|(?:현재|지금|선택한|선택된)?화면(?:의)?기준|현재선택(?:한|된)?기준/.test(value)) return { metric: previous.metric, ...screen }
  const continuing = isLeadingFollowUp(text)
    || /^(이어서|같은기준|그기준|이기준|해당기준|이조직|그조직|해당조직|관련소명|소명도|다른조직|다른사업부|다른부문|지난달|전월|전사|전체)/.test(value)
    || (/소명/.test(value) && /이조직|그조직|해당|관련|소명도/.test(value))
    || /(영업이익|매출|영업비용|손익|실적|계획)[은는도][?？]*$/.test(value)
    || followUpFrom(text, organizations, { orgs: [], year: previous.year, month: previous.month, keywords: [] })
  return { ...(continuing ? previous : screen) }
}

/** 등록 목록과 맞지 않는 명시적 조직명은 전사·직전 조직으로 대체하지 않는다. */
export function unresolvedHelperOrganization(text, organizations = []) {
  let rest = String(text ?? '').replace(/\s/g, '').replace(/^(?:그럼|그러면|그렇다면|이어서|그리고|현재|지금)/, ' ')
  for (const org of [...organizations].sort((a, b) => b.name.length - a.name.length)) {
    rest = rest.replaceAll(org.name.replace(/\s/g, ''), ' ')
  }
  const names = rest.match(/[가-힣A-Za-z0-9/&._-]*(?:사업부|부문|본부|부서|조직|팀)\d*|\bF\d+\b/g) || []
  return names.some(name => !/^(?:전사|전체|모든|각|어느|다른|이|그|해당|선택|선택한|선택된)?(?:사업부|부문|본부|부서|조직|팀)$/.test(name))
}

/** 질문에 명시한 조건만 덮어쓰고 기간이 달라지면 이전 확정본 ID를 해제한다.
 * Args: text 질문, scope 화면 또는 직전 답변 기준, organizations 조회 가능한 조직 목록,
 *       period 여러 기간 중 사용자가 고른 기간 {year, month}(없으면 질문에서 고른 기간).
 * Returns: 새 조회 조건. Raises: 명시한 월이 1~12가 아니면 입력 오류. Side Effects: 없음.
 */
export function helperQuestionScope(text, scope, organizations = [], period = null) {
  const statedMonth = /(\d+)\s*월/.exec(text)
  if (statedMonth && (Number(statedMonth[1]) < 1 || Number(statedMonth[1]) > 12)) {
    const error = new Error('월은 1월부터 12월까지 선택해 주세요.')
    error.code = 'HELPER_INPUT'
    throw error
  }
  const parsed = parseExplanationQuery(text, organizations), next = { ...scope }
  const asked = period || parsed
  if (asked.year) next.year = asked.year
  if (asked.month) next.month = asked.month
  if (/지난\s*달|전월/.test(text) && !asked.month && next.year && next.month) {
    next.year -= next.month === 1 ? 1 : 0
    next.month = next.month === 1 ? 12 : next.month - 1
  }
  if (next.year !== scope.year || next.month !== scope.month) {
    delete next.masterId; delete next.versionLabel; delete next.requestId; delete next.submissionId
  }
  if (next.year !== scope.year) delete next.annualMasterId
  if (/연간|올해|올\s*해/.test(text) && !/연간\s*계획.*(제출|요청)/.test(text)) next.period = 'YEAR'
  if (/월별|이번\s*달|이번\s*기준월|전월|지난\s*달/.test(text) || asked.month) next.period = 'MONTH'
  if (/연간\s*계획.*(제출|요청)|연간.*미제출/.test(text)) next.requestType = 'ANNUAL_PLAN'
  if (/월간.*(제출|요청)|월간.*미제출/.test(text)) next.requestType = 'MONTHLY_ACTUAL'
  if (next.requestType !== scope.requestType) delete next.requestId
  if (parsed.orgs.length === 1) {
    next.organizationId = parsed.orgs[0].id; next.organizationName = parsed.orgs[0].name
  }
  if (/전사|전체\s*(조직|사업부)?/.test(text)) { delete next.organizationId; delete next.organizationName }
  next.metric = /매출/.test(text) ? 'REVENUE' : /영업\s*비용/.test(text) ? 'COST' : /영업\s*이익|손익/.test(text) ? 'OP' : scope.metric || 'OP'
  return next
}

/** 소명 검색에 화면의 조직·연월을 채우고 일반 요청 표현을 검색어에서 뺀다.
 * Args: text 질문, scope 현재 기준, organizations 조직 목록.
 * Returns: 기존 소명 검색 계약. Raises: 없음. Side Effects: 없음.
 */
export function helperExplanationScope(text, scope, organizations = []) {
  const cleaned = text
    .replace(/(?:현재|지금|선택한|선택된)?\s*화면(?:의)?\s*기준(?:으로)?|현재\s*선택(?:한|된)?\s*기준(?:으로)?/g, ' ')
    .replace(/이어서|(?:같은|그|이|해당)\s*기준(?:으로)?|해당(?=\s*소명)|소명(?:도|은|는)(?=\s|[?？.!]|$)/g, ' ')
    .replace(/이번\s*(기준월|달)|지난\s*달|전월|전사|전체\s*(조직|사업부)?|현재|지금|선택한|이\s*조직|그\s*조직|해당\s*조직|보여\s*줘|보여주세요|찾아주세요|확인해\s*줘|알려주세요/g, ' ')
  const parsed = parseExplanationQuery(cleaned, organizations)
  const next = helperQuestionScope(text, scope, organizations)
  const scoped = organizations.find(org => String(org.id) === String(next.organizationId))
  return { ...parsed, orgs: parsed.orgs.length ? parsed.orgs : scoped ? [scoped] : [], year: next.year || null, month: next.month || null }
}

/** 오류 원인에 맞는 짧은 안내를 반환한다. 내부 서버 메시지는 그대로 노출하지 않는다.
 * Args: cause API 오류. Returns: 사용자 안내. Raises: 없음. Side Effects: 없음.
 */
export function helperErrorMessage(cause) {
  if (cause?.code === 'HELPER_INPUT') return cause.message
  if (cause?.status === 401 || /UNAUTHORIZED|SESSION_EXPIRED/.test(cause?.code || '')) return '로그인이 만료되었습니다. 다시 로그인해 주세요.'
  if (cause?.status === 403 || /FORBIDDEN|ACCESS_DENIED/.test(cause?.code || '')) return '현재 계정으로 확인할 수 없는 정보입니다.'
  if (cause?.status === 404 || /NOT_FOUND/.test(cause?.code || '')) return '선택한 자료를 찾지 못했습니다. 현재 기준을 확인해 주세요.'
  return '조회가 완료되지 않았습니다. 같은 조건으로 다시 시도할 수 있습니다.'
}
