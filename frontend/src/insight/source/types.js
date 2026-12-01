/**
 * AI 소명 인사이트: 프론트와 백엔드의 데이터 약속(계약서).
 * 화면은 이 모양의 값만 받아 그대로 표시한다. 합계·영향 금액·개월 수·비교 결과는 백엔드가 계산해 내려준다.
 * 금액은 원 단위 문자열(부호 포함, 예: "-600000000")로 받고 화면은 서식(억·만원)만 바꾼다.
 *
 * TODO(백엔드 확인): 이 문서의 모든 경로와 필드는 제안이다. 인사이트 API는 아직 api-spec에 없다.
 *
 * @typedef {'DEFERRAL'|'TEMPORARY'} ReasonType
 *   03-2 신호의 칩. 보고서에서 사람이 분류한 사유 유형(이연 효과 / 일시적 효과)을 그대로 받는다. AI가 정하지 않는다.
 *   기타·미분류는 칩이 없다(chips 배열이 비어 있음).
 *
 * @typedef {{type: ReasonType, label: string}} ReasonChip
 *   label 은 서버가 준 이름("이연 효과" 등)이고 화면이 바꾸지 않는다.
 *
 * @typedef {{id: string, name: string}} OrgRef
 *
 * @typedef {{signalCount: number}} InsightSummary
 *   사이드바 배지. 전사 인사이트 = signalCount.
 *
 * ---- 월간 시트 관리(기존 화면에 얹는 AI 표시) ----
 *
 * @typedef {{kind: string, label: string}} SheetChip
 *   표의 AI 표시 칩. kind 는 모양을 구분하는 값(예: "REPEAT" 사유 반복, "PROMISE" 약속 확인 필요).
 *   어느 행에 어떤 칩이 붙는지는 서버가 정한다. 화면은 만들지 않는다.
 *   TODO(백엔드 확인): kind 의 전체 목록. 모르는 kind 는 기본 모양으로 그린다.
 *
 * @typedef {{
 *   title: string,
 *   evidences: string[],
 *   guide: string,
 *   signal: null | {id: string, count: number}
 * }} SheetAiCard
 *   칩을 눌렀을 때 열리는 카드. signal 은 "전사 신호 n → 03-2" 링크(없으면 null).
 *   "자세히 보기 → Gap 상세"는 데이터가 필요 없고 화면이 그 행의 Gap 상세로 이동한다.
 *
 * @typedef {{
 *   itemKey: string,
 *   chip: SheetChip,
 *   card: SheetAiCard,
 *   questionDraft: string,
 *   gapNote: null | {confirmText: string, signalCount: number, signalId: string|null}
 * }} MonthlyMark
 *   한 항목에 붙는 AI 표시 묶음. 표의 칩·카드, 소명 요청 질문 초안(questionDraft, 비어 있으면 초안 없음),
 *   Gap 상세 아래 안내 줄(gapNote: "지난 소명 확인" 문장과 "이 조직이 포함된 전사 신호 n건")을 한 번에 받는다.
 *   TODO(백엔드 확인): itemKey 는 실제 검토 항목 ID 를 기대한다. 현재 apiSource 는 reviewItemId 를 문자열로 넣는다.
 *
 * ---- 03-2 전사 소명 인사이트 ----
 *
 * @typedef {{kind: 'MONTHLY'|'DEFERRED', amountWon: string}} SignalImpact
 *   목록 카드 오른쪽 금액. MONTHLY = "월 +6억", DEFERRED = "이연 9억". 계산은 서버.
 *
 * @typedef {{id: string, signalType?: string, title: string, chips: ReasonChip[], orgSummary: string, impact: SignalImpact}} SignalCard
 *   orgSummary 는 서버가 만든 한 줄(예: "미디어 · B2B · 고객모집비용 · 4개월").
 *
 * @typedef {{label: string, values: string[], note: string}} TrendRow
 *   values 는 months 와 같은 길이. 값은 서버 계산(기준 대비 금액, 원 단위 문자열).
 *
 * @typedef {{
 *   orgId: string, orgName: string, reasonText: string,
 *   deltaWon: string, revenueText: string
 * }} SignalOrgRow
 *   reasonText 는 사업부가 매달 적은 사유 요약(서버가 소명 글에서 뽑아 줌).
 *
 * @typedef {{orgName: string, month: string, text: string}} SignalEvidence
 *   근거가 된 소명(원문 인용).
 *
 * @typedef {{
 *   originDifferenceWon: string|null, cumulativeDifferenceWon: string|null,
 *   offsetGapWon: string|null, remainingGapWon: string|null,
 *   progress: 'PARTIAL'|'REFLECTED'|'UNREFLECTED'|'UNVERIFIED',
 *   scope: 'ITEM_PLAN_VARIANCE_REFERENCE', scopeNote: string, transactionAmountVerified: boolean
 * }} TrackingBalance
 *   조직·항목 전체의 계획 차이 참고 계산. remainingGapWon은 남은 계획 차이이며 거래별 정산 잔액이 아니다.
 *
 * @typedef {{
 *   claim: {baseMonth: string, targetMonth: string, quote: string, claimType: string, direction: string},
 *   originClaim?: {baseMonth: string, targetMonth: string, quote: string},
 *   targetMonthChanges?: {explanationId: string|number, sourceMonth: string, previousTargetMonth: string, targetMonth: string, quote: string}[],
 *   balance?: TrackingBalance, statusReason: string, months: object[], versions: object[], followups: object[]
 * }} SignalTrack
 *   claim은 최신 예정월, originClaim은 최초 원문을 유지한다. months는 월별 금액과 확정 상태이며 당시 판정 이력이 아니다.
 *   현재 신호 status=WAITING과 balance.progress=PARTIAL은 동시에 성립할 수 있다. 화면은 이를 다시 판정하지 않는다.
 *
 * @typedef {SignalCard & {
 *   relatedOrgs: OrgRef[],
 *   itemPath: string,
 *   periodText: string,
 *   companyImpact: {label: string, amountWon: string},
 *   trend: {caption: string, months: string[], rows: TrendRow[]},
 *   aiExplanation: string,
 *   orgRows: SignalOrgRow[],
 *   evidences: SignalEvidence[],
 *   track?: SignalTrack|null
 * }} SignalDetail
 *   aiExplanation 은 소명 글을 읽고 묶어 쓴 설명 문장이다. 판단·원인 추측 문장은 서버(AI)에서도 만들지 않는다.
 *
 * ---- 데이터 가져오는 약속 ----
 *
 * @typedef {{
 *   summary: () => Promise<InsightSummary>,
 *   monthlyMarks: (orgName: string) => Promise<MonthlyMark[]>,
 *   signals: (period?: '3m'|'6m'|'year') => Promise<SignalCard[]>,
 *   signal: (id: string) => Promise<SignalDetail>
 * }} InsightSource
 */

export const REASON_TYPES = ['DEFERRAL', 'TEMPORARY']
