/** 셀장고 헬퍼의 규칙 처리(순수 함수): 현재 화면의 추천 질문, 메뉴·화면 위치 찾기, 소명 검색 질문 분해, 결과 표시 문구.
 * 서버·AI를 부르지 않는다. 메뉴 이름은 router.js의 pageTitles(= 실제 화면 문구)를 그대로 쓴다. */
import { pageTitles } from './router.js'

const title = name => pageTitles[name] || name

/** 화면 이름 → 이동 대상(메뉴). aliases는 사용자가 쓸 만한 말(띄어쓰기·기호 무시). */
export const PAGE_LINKS = [
  { page: 'home', aliases: ['전사손익', '손익현황', '홈'] },
  { page: 'notifications', aliases: ['알림모아보기', '알림'] },
  { page: 'monthly', aliases: ['월간관리', '월간시트관리', '월간시트'] },
  { page: 'annual', aliases: ['연간관리', '연간계획관리', '연간계획'] },
  { page: 'organizations', aliases: ['아카이브'] },
  { page: 'insights', aliases: ['소명추적에이전트', '소명추적', 'AI소명'] },
  { page: 'reports', aliases: ['보고서생성', '보고서만들기', '보고서'] },
].map(link => ({ ...link, title: title(link.page) }))

/** 화면 안 위치. target: 화면 안에서 찾을 요소({ attr } data-helper-target 값 또는 { text, tags } 제목·요약·버튼 글자), state: 화면 안 상태를 바꾸는 대상(기존 핸들러를 쓴다). */
export const DESTINATIONS = [
  { id: 'home-summary', page: 'home', place: '전사 요약', aliases: ['전사요약'], target: { text: '전사 요약', tags: 'h2' } },
  { id: 'home-divisions', page: 'home', place: '사업부별 손익', aliases: ['사업부별손익', '사업부손익'], target: { text: '사업부별 손익', tags: 'h2' } },
  { id: 'home-flow', page: 'home', place: '손익 흐름', aliases: ['손익흐름'], target: { text: '손익 흐름', tags: 'h2' } },
  { id: 'home-drivers', page: 'home', place: '손익 변동 원인', aliases: ['변동원인'], target: { text: '손익 변동 원인', tags: 'h2' } },
  { id: 'monthly-progress', page: 'monthly', place: '조직별 진행 현황', aliases: ['월간진행현황', '월간조직별'], target: { text: '조직별 진행 현황', tags: 'h2' } },
  { id: 'monthly-request', page: 'monthly-request', place: '월간 시트 요청 작성', aliases: ['월간시트요청', '월간요청', '시트요청'], how: { steps: ['월간 시트 요청 작성 화면에서 요청 대상 조직과 회신 기한을 정해 요청을 보내요.'], also: [] }, target: null },
  { id: 'submission-approval', page: 'monthly', place: '제출본 승인', aliases: ['제출본승인', '제출승인'], how: { steps: ['월간 시트 관리에서 조직을 펼쳐 제출본을 확인합니다.', '선택한 검토·소명을 완료한 뒤 제출본 승인을 누릅니다.'], also: ['monthly-progress'], guideOnly: true }, target: null },
  { id: 'org-upload', page: 'monthly', place: '조직 담당자 파일 업로드', aliases: ['엑셀파일업로드', '엑셀업로드', '파일업로드'], how: { steps: ['조직 담당자의 요청함에서 제출 요청을 엽니다.', '파일을 선택하고 검증을 시작한 뒤 필요한 소명을 작성해 제출합니다.'], also: ['monthly-progress'], guideOnly: true }, note: '조직 담당자용 절차입니다. 경영기획팀은 조직별 진행 현황에서 제출 여부를 확인합니다.', target: null },
  { id: 'org-explanation', page: 'monthly', place: '조직 담당자 소명 회신', aliases: ['보완소명회신', '보완소명에회신', '조직담당자소명회신', '재소명회신'], how: { steps: ['조직 담당자의 요청함에서 소명 요청을 엽니다.', '요청 항목의 소명을 작성한 뒤 소명 회신을 보냅니다.'], also: ['monthly-progress'], guideOnly: true }, note: '조직 담당자용 절차입니다. 경영기획팀은 조직별 진행 현황에서 회신을 확인합니다.', target: null },
  { id: 'annual-progress', page: 'annual', place: '조직별 진행 현황', aliases: ['연간계획제출현황', '연간제출현황', '연간진행현황', '연간조직별'], target: { text: '조직별 진행 현황', tags: 'h2' } },
  { id: 'annual-request', page: 'annual-request', place: '연간 계획 요청 작성', aliases: ['연간계획요청', '연간요청'], how: { steps: ['연간 계획 요청 작성 화면에서 계획 연도, 요청 대상, 회신 기한, 메시지를 정해 보내요.'], also: [] }, target: null },
  { id: 'archive-search', page: 'organizations', place: '소명 위치 찾기', aliases: ['소명찾기', '소명찾는법', '소명검색', '소명위치찾기'], how: { steps: ['아카이브 화면에서 이 헬퍼에 ‘사업부 · 연월 · 항목 소명 어디 있어?’처럼 물어보세요.', '연도를 빼면 연도를 고르게 하고, 결과의 ‘소명 위치로 이동’을 누르면 승인본의 소명 행이 강조돼요.', '찾은 뒤 ‘그럼 5월은?’처럼 바뀐 조건만 말하면 같은 조건으로 다시 찾아요.'], also: [] }, target: { text: '조직 선택', tags: 'h2' } },
  { id: 'archive-orgs', page: 'organizations', place: '조직 선택', aliases: ['아카이브조직'], target: { text: '조직 선택', tags: 'h2' } },
  { id: 'archive-monthly-master', page: 'organizations', place: '월별 취합본', aliases: ['월별취합본', '월취합본', '취합본'], target: { text: '월별 취합본', tags: 'button' } },
  { id: 'archive-annual-master', page: 'organizations', place: '연간 취합본', aliases: ['연간취합본'], target: { text: '연간 취합본', tags: 'button' } },
  { id: 'insights-history', page: 'insights', place: '처리 이력', aliases: ['처리이력', '반영완료이력', '추적제외한건', '제외한건'], how: { steps: ['왼쪽 목록 위의 ‘처리 이력’ 탭을 눌러요.', '확인 완료한 건과 추적 제외한 건은 ‘이력 종류’ 드롭다운으로 나눠 볼 수 있어요.'], also: ['insights-exclude'] }, target: { attr: 'insights-history' }, state: 'insights-history' },
  { id: 'insights-exclude', page: 'insights', place: '추적 제외·재개 버튼', aliases: ['추적제외', '추적재개', '제외버튼', '재개버튼', '제외하려면', '제외하는', '제외방법', '재개하려면', '제외'], how: { steps: ['추적 제외 버튼은 상세 카드 우측 상단에 있어요.', '누르면 메모(선택)만 입력하는 창이 열리고, 메모 없이도 저장할 수 있어요.', '제외한 건은 처리 이력 › 추적 제외에서 다시 볼 수 있고, 같은 자리의 ‘추적 재개’로 되돌릴 수 있어요.'], also: ['insights-history'] }, target: { attr: 'insights-action' }, note: '헬퍼는 위치만 안내해요. 추적 제외·재개는 상세 카드에서 직접 눌러 주세요.' },
  { id: 'insights-evidence', page: 'insights', place: '근거', aliases: ['추적근거', '근거소명', '근거소명보기'], how: { steps: ['상세 근거 목록의 최초 소명과 후속 소명'], also: [] }, target: { attr: 'insights-evidence' } },
  { id: 'insights-status', page: 'insights', place: '상태 설명', aliases: ['상태설명', '상태의미'], how: { steps: ['목록 제목 옆 i 클릭 시 상태 설명 표시'], also: [] }, target: { attr: 'insights-help' } },
  { id: 'reports-pnl', page: 'reports', place: '손익 참고자료', aliases: ['손익참고자료', '참고자료'], how: { steps: ['보고서 시작 화면의 손익 참고자료', '기간, 사업부, 비교 대상 선택'], also: [] }, target: { text: '손익 참고자료', tags: 'summary' } },
  { id: 'reports-template', page: 'reports', place: '저장한 틀', aliases: ['내틀로시작', '저장한틀', '저장된틀'], how: { steps: ['저장한 틀 선택 후 틀 적용'], also: ['reports-pdf'] }, target: { text: '저장한 틀', tags: 'h2' } },
  { id: 'reports-pdf', page: 'reports', place: 'PDF 분석', aliases: ['pdf분석', 'pdf에서틀', 'pdf틀', 'pdf업로드', '보고서업로드'], how: { steps: ['PDF 업로드(최대 30MB)', '저장한 틀에서 재사용'], also: ['reports-template'] }, target: { text: 'PDF 분석', tags: 'h2' } },
  { id: 'notifications-list', page: 'notifications', place: '업무 알림', aliases: ['업무알림', '소명회신알림'], target: { text: '', tags: 'main h2' } },
]

/** 화면별 안내 문구와 추천 질문(실제 화면의 제목·메뉴 기준). */
export const CONTEXTS = {
  home: { hint: '전사 요약과 사업부별 손익을 확인하는 화면이에요.', asks: ['전사 요약은 어디 있어?', '사업부별 손익은 어디 있어?'] },
  notifications: { hint: '업무 요청과 소명 회신 알림을 모아 보는 화면이에요.', asks: ['소명 추적은 어디서 봐?', '아카이브는 어디 있어?'] },
  monthly: { hint: '마감 월을 선택해 조직별 제출·소명 진행 상황을 확인해요.', asks: ['조직별 진행 현황은 어디 있어?', '월간 시트 요청은 어디서 해?'] },
  annual: { hint: '연도를 선택해 조직별 연간 계획 제출 상태를 확인해요.', asks: ['연간 계획 요청은 어디서 해?', '아카이브는 어디 있어?'] },
  organizations: { hint: '사업부·월·항목을 알려 주면 승인본과 소명 위치를 찾아 드려요.', asks: ['B2B사업부 2024년 4월 공공 SI 검수 소명 어디 있어?', '월별 취합본은 어디 있어?'] },
  insights: { hint: '왼쪽에서 추적 건과 처리 이력을 고르고, 오른쪽에서 근거를 확인해요.', asks: ['처리 이력은 어디 있어?', '추적 근거는 어디 있어?'] },
  reports: { hint: '시작 화면에서 PDF나 저장한 틀을 고를 수 있어요.', asks: ['손익 참고자료는 어디 있어?', '저장한 틀은 어디 있어?'] },
}
const DEFAULT_CONTEXT = { hint: '화면 위치를 안내해 드려요. 메뉴 이름이나 찾는 소명을 입력해 보세요.', asks: ['아카이브는 어디 있어?', '손익 참고자료는 어디 있어?'] }
const ROUTE_GROUPS = { 'monthly-request': 'monthly', calculator: 'monthly', workspace: 'monthly', cell: 'monthly', 'annual-request': 'annual' }

/** 현재 라우트의 안내. Args: routeName 라우트 이름. Returns: {title, hint, asks}. */
export function contextFor(routeName) {
  const key = ROUTE_GROUPS[routeName] || routeName
  const context = CONTEXTS[key] || DEFAULT_CONTEXT
  return { title: title(routeName), ...context }
}

/** 띄어쓰기·기호를 없애고 소문자로 맞춘다(비교용). */
export function compact(text) {
  return String(text ?? '').toLowerCase().replace(/[\s/·.,?!'"“”‘’()\-~:;]/g, '')
}

/** 질문에 가장 길게 맞는 화면 안 위치. Args: text 질문. Returns: DESTINATIONS 항목 또는 null. */
export function matchDestination(text) {
  const term = compact(text)
  let best = null, bestLength = 0
  for (const dest of DESTINATIONS) {
    for (const alias of [dest.place, ...dest.aliases]) {
      const key = compact(alias)
      if (key && term.includes(key) && key.length > bestLength) { best = dest; bestLength = key.length }
    }
  }
  return best
}

/** 질문에 이름이 나온 화면(메뉴). Args: text 질문. Returns: PAGE_LINKS 항목 또는 null. */
export function matchPage(text) {
  const term = compact(text)
  let best = null, bestLength = 0
  for (const link of PAGE_LINKS) {
    for (const alias of [link.title, ...link.aliases]) {
      const key = compact(alias)
      if (key && term.includes(key) && key.length > bestLength) { best = link; bestLength = key.length }
    }
  }
  return best
}

/** 경영기획팀용 헬퍼의 위치·절차 안내를 한 곳에서 결정한다.
 * 없는 기능은 연결하지 않으며 조직 담당자 절차는 설명만 제공한다.
 * Args: question 원 질문, interpreted 선택 모델 해석, annual 연간 업무 여부.
 * Returns: unavailable 안내 또는 등록된 destination/page, 없으면 null. 업무 변경 없음.
 */
export function resolveHelperNavigation(question, interpreted = {}, { annual = false } = {}) {
  const text = String(question || ''), hint = `${interpreted.page || ''} ${(interpreted.keywords || []).join(' ')}`
  if (/최근\s*본\s*셀/.test(`${text} ${hint}`)) {
    return { kind: 'unavailable', text: '최근 본 셀은 현재 화면에서 제공되지 않습니다.' }
  }
  let dest = matchDestination(text) || matchDestination(hint)
  if (!dest && /제출(?:본)?(?:을|은|의)?\s*승인/.test(text)) dest = DESTINATIONS.find(item => item.id === 'submission-approval')
  if (!dest && /(보완\s*소명|재소명).*회신/.test(text) && (asksHow(text) || /어디|위치/.test(text))) dest = DESTINATIONS.find(item => item.id === 'org-explanation')
  if (!dest && /(엑셀|파일).*(올리|올려|업로드)/.test(text) && asksHow(text)) {
    dest = DESTINATIONS.find(item => item.id === 'org-upload')
  }
  const annualApproval = /월간/.test(`${text} ${hint}`) ? false : /연간/.test(`${text} ${hint}`) || annual
  if (dest?.id === 'submission-approval' && annualApproval) {
    dest = { ...dest, page: 'annual', how: { ...dest.how,
      steps: ['연간 계획 관리에서 조직을 펼쳐 제출본을 확인합니다.', '제출본 승인을 누릅니다.'], also: ['annual-progress'] } }
  }
  if (dest?.how?.guideOnly && dest.id.startsWith('org-') && annualApproval) {
    dest = { ...dest, page: 'annual', how: { ...dest.how, also: ['annual-progress'] } }
  }
  if (dest) return { kind: 'destination', dest }
  const page = matchPage(text) || matchPage(interpreted.page || '')
  return page ? { kind: 'page', page } : null
}

const ORG_SUFFIX = /(사업부|부문|부서|팀)$/
/** 사업부 이름에서 질문에 쓸 만한 표현들(전체 이름, 접미사 뺀 이름). */
function orgKeys(name) {
  return [...new Set([compact(name), compact(String(name).replace(ORG_SUFFIX, ''))].filter(key => key.length >= 2))]
}
function mentions(text, key) {
  const lowered = String(text).toLowerCase()
  if (/^[a-z0-9]+$/.test(key) && key.length <= 3) return new RegExp(`(^|[^a-z0-9])${key}([^a-z0-9]|$)`).test(lowered)
  return compact(text).includes(key)
}

const STOP = new Set(['소명', '어디', '어디있어', '어디에', '있어', '있나요', '있는지', '찾아줘', '찾아', '찾아줘요', '알려줘', '알려', '좀', '위치', '내용', '승인본', '아카이브', '원문', '관련', '에서', '에', '의', '그', '이', '저', '그럼', '그러면', '그렇다면', '그럼요', '그래서', '그리고', '이번엔', '이번에는', '다른', '그건', '그것', '은', '는'])
const PARTICLES = /(은|는|이|가|을|를|의|도|에|에서)$/

/** 소명 찾기 질문을 사업부·연도·월·검색어로 나눈다(규칙).
 * Args: text 질문, organizations [{id, name}]. Returns: { orgs[], year|null, month|null, keywords[] }. */
export function parseExplanationQuery(text, organizations = []) {
  const orgs = organizations.filter(org => orgKeys(org.name).some(key => mentions(text, key)))
  const periods = mentionedPeriods(text)
  // "10월 말고 11월"처럼 뒤에 부정 표현이 붙은 기간은 건너뛰고, 남은 기간 중 첫 번째를 쓴다.
  const first = periods.find(period => !period.excluded) || {}
  const year = first.year || null
  const month = first.month || null
  let rest = String(text).replace(PERIOD_TOKEN, ' ').replace(NEGATION_WORD, ' ')
  for (const org of orgs) for (const key of orgKeys(org.name)) rest = rest.replace(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ')
  for (const name of orgs.map(org => org.name)) rest = rest.replace(name, ' ')
  rest = rest.replace(/[?!.,"'“”‘’()]/g, ' ')
  const keywords = []
  for (const raw of rest.split(/\s+/)) {
    let word = raw.trim()
    if (!word || STOP.has(word)) continue
    if (word.length > 2 && PARTICLES.test(word) && !STOP.has(word.replace(PARTICLES, ''))) word = word.replace(PARTICLES, '')
    if (word.length < 2 || STOP.has(word) || keywords.includes(word)) continue
    keywords.push(word)
  }
  const asked = periods.filter(period => !period.excluded)
  const distinct = asked.filter((period, index) => asked.findIndex(other => other.year === period.year && other.month === period.month) === index)
  // 단일 기간 조회 API이므로 범위도 첫 달로 조용히 축소하지 않는다.
  const multiple = distinct.length > 1
  return { orgs, year, month, keywords: keywords.slice(0, 5), periods: multiple ? distinct : [] }
}

// 연·월 표현 하나: "2025년 12월", "2025년", "12월"
const PERIOD_TOKEN = /(?:(20\d\d)\s*년\s*)?(?<![\d])(1[0-2]|0?[1-9])\s*월|(20\d\d)\s*년/g
// 기간 바로 뒤에 붙어 그 기간을 빼는 말
const NEGATION_AFTER = /^\s*(?:은|는|이|가)?\s*(?:말고|아니고|아니라|대신|빼고|제외(?:하고)?)/
const NEGATION_WORD = /(말고|아니고|아니라|대신|빼고|제외하고|제외)/g

/** 질문에 나온 연·월 표현을 순서대로 읽는다.
 * Args: text 질문. Returns: [{year, month, label, excluded}] — excluded는 바로 뒤에 '말고·대신·빼고' 등이 붙은 기간.
 * Raises: 없음. Side Effects: 없음.
 */
export function mentionedPeriods(text) {
  const value = String(text || ''), found = []
  let lastYear = null
  for (const match of value.matchAll(PERIOD_TOKEN)) {
    const stated = Number(match[1] || match[3]) || null, month = Number(match[2]) || null
    // "2026년 10월 말고 11월"의 11월처럼 연도를 생략한 월은 앞에서 말한 연도를 이어 쓴다.
    const year = stated || (month ? lastYear : null)
    if (stated) lastYear = stated
    const after = value.slice(match.index + match[0].length)
    found.push({ year, month, label: [stated && `${stated}년`, month && `${month}월`].filter(Boolean).join(' '), excluded: NEGATION_AFTER.test(after) })
  }
  return found
}

/** 소명을 찾는 질문처럼 보이는지: 사업부가 나왔거나, 'N월'과 '소명'이 함께 나온 경우. */
export function looksLikeExplanationSearch(text, organizations = []) {
  const parsed = parseExplanationQuery(text, organizations)
  return parsed.orgs.length > 0 || (/(1[0-2]|0?[1-9])\s*월/.test(text) && /소명/.test(text))
}

const SCENARIO = { ACTUAL: '실적', ESTIMATE: '추정', PLAN: '계획' }
/** 검색 결과 한 건의 경로 한 줄: 아카이브 › 2024년 4월 › ver4.01 */
export function hitPath(hit) {
  return `아카이브 › ${hit.year}년 ${hit.submissionMonth}월 › ${hit.approvedLabel}`
}
/** 소명 대상 월·구분: '4월 실적' (제출 월과 다를 수 있다) */
export function hitTarget(hit) {
  return `${hit.targetMonth}월 ${SCENARIO[hit.scenario] || hit.scenario || ''}`.trim()
}
const shortDate = value => {
  const date = new Date(value)
  return value && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: '2-digit', month: '2-digit', day: '2-digit' }).format(date).replace(/\s/g, '') : ''
}
/** 최초 소명과 재소명을 회차·날짜로 구분하는 문구. */
export function hitRound(hit) {
  const base = hit.round === 1 ? '최초 소명' : `재소명 ${hit.round - 1}회차`
  const date = shortDate(hit.answeredAt)
  return date ? `${base} · ${date}` : base
}
/** 아카이브 바로가기의 라우트 쿼리(새로고침 뒤에도 목적지를 복원한다). */
export function archiveQuery(hit) {
  return { org: String(hit.organizationId), year: String(hit.year), month: String(hit.submissionMonth), version: String(hit.submissionId), explanation: String(hit.explanationId) }
}
/** 라우트 쿼리에서 아카이브 목적지를 읽는다. 형식이 맞지 않으면 null. */
export function archiveTargetFromQuery(query = {}) {
  const org = String(query.org ?? ''), version = String(query.version ?? ''), explanation = String(query.explanation ?? '')
  const year = Number(query.year), month = Number(query.month)
  if (!/^\d+$/.test(org) || !Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) return null
  return { org, year, month, version: /^\d+$/.test(version) ? version : '', explanation: /^\d+$/.test(explanation) ? explanation : '' }
}

/** AI 해석이 필요한 자유 입력인지: 규칙으로 화면·사업부·소명 질문 어느 것도 못 알아본 4자 이상의 글. */
export function needsInterpretation(text, organizations = []) {
  const value = String(text ?? '').trim()
  return value.length >= 4 && !matchDestination(value) && !matchPage(value) && !looksLikeExplanationSearch(value, organizations)
}

/** 사용법·절차를 묻는 말인지('~하려면', '어떻게', '방법'). */
export function asksHow(text) {
  return /(하려면|하는\s*법|하는\s*방법|방법|어떻게|절차|순서|해야|하나요|할\s*수)/.test(String(text ?? ''))
}

/** 질문이 수치나 반영 여부를 묻는지 분류한다.
 * Args: text 질문. Returns: reflection/numbers 또는 null. Raises: 없음. Side Effects: 없음.
 * 조회 가능한 수치는 HelperWidget의 기존 API 조회로, 반영 판정은 근거 화면으로 연결한다. */
export function statusKind(text) {
  const term = compact(text)
  if (/(반영|정상화)/.test(term)) return 'reflection'
  if (/(매출|영업이익|영업비용|손익|이익|비용|금액|수치|실적|계획)/.test(term) && /(얼마|몇|어때|알려|보여|확인|수치|금액|많|적|늘|줄)/.test(term)) return 'numbers'
  return null
}

/** 직전 검색 조건 문구: 'B2B사업부 · 4월 · 공공 SI 검수'. 비어 있으면 '전체 사업부'. */
export function conditionText(conditions) {
  const parts = [conditions.orgs?.length ? conditions.orgs.map(org => org.name).join('·') : '전체 사업부']
  if (conditions.year) parts.push(`${conditions.year}년`)
  if (conditions.month) parts.push(`${conditions.month}월`)
  if (conditions.keywords?.length) parts.push(conditions.keywords.join(' '))
  return parts.join(' · ')
}

/** '그럼', '그러면'으로 시작하는 이어 묻기 말투인지. */
export function isLeadingFollowUp(text) {
  return /^\s*(그럼|그러면|그렇다면|그럼요|그래서)/.test(String(text ?? ''))
}

/** 직전 검색(memory)에서 일부 조건만 바꾸는 질문을 규칙으로 처리한다.
 * 사업부·연도·월 중 말한 값만 바꾸고, 말하지 않은 조건과 검색어는 그대로 둔다. 검색어가 새로 나오면 이어 묻기가 아니라 새 검색이다.
 * Args: text 질문, organizations [{id,name}], memory 직전 조건 {orgs, year, month, keywords}.
 * Returns: 바뀐 조건 {orgs, year, month, keywords, changed[]} 또는 null(이어 묻기가 아님). */
export function followUpFrom(text, organizations, memory) {
  if (!memory) return null
  const parsed = parseExplanationQuery(text, organizations)
  if (parsed.keywords.length || !(parsed.orgs.length || parsed.year || parsed.month)) return null
  const changed = []
  const next = { orgs: memory.orgs, year: memory.year, month: memory.month, keywords: memory.keywords }
  if (parsed.orgs.length) { next.orgs = parsed.orgs.slice(0, 3); changed.push('org') }
  if (parsed.year) { next.year = parsed.year; changed.push('year') }
  if (parsed.month) { next.month = parsed.month; changed.push('month') }
  return { ...next, changed }
}

/** AI가 구조화한 바뀐 값(changes)을 직전 조건에 반영한다. 사업부 표현을 확정하지 못하면 추정하지 않고 unresolvedOrg 로 알린다.
 * Returns: { conditions, changed[], unresolvedOrg } */
export function applyChanges(memory, changes, organizations) {
  const next = { orgs: memory.orgs, year: memory.year, month: memory.month, keywords: memory.keywords }
  const changed = []
  let unresolvedOrg = false
  if (changes?.organization) {
    const orgs = organizations.filter(org => parseExplanationQuery(changes.organization, [org]).orgs.length)
    if (orgs.length) { next.orgs = orgs.slice(0, 3); changed.push('org') } else unresolvedOrg = true
  }
  if (changes?.year) { next.year = changes.year; changed.push('year') }
  if (changes?.month) { next.month = changes.month; changed.push('month') }
  if (Array.isArray(changes?.keywords)) { next.keywords = changes.keywords; changed.push('keywords') }
  return { conditions: next, changed, unresolvedOrg }
}
