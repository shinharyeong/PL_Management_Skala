# 프론트·이슈 수정 및 보고서 연결 함수 명세

## 인사이트 추출 출력 한도와 실패 계약

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `api.insight._extract_track_items` | 추적 엔진의 최대 20개 원문 → 모든 입력 ID에 정확히 대응하는 claimType 결과. `ModelOutputLimitError`에만 절반 분할, 단일 항목은 4000→8000 토큰으로 한 번 확장. 최대 `3N-1`회. 누락·중복·추가 ID·잘못된 유형은 `TrackExtractionError`; 형식·SDK 오류는 재시도하지 않음. 부분 결과·원문·ID 저장이나 로그 없음. |
| `api.insight._ai/extract/embed` | 설정 → 추적 AI 호출 묶음. extract는 전량 ID 계약 검사, embed는 기존 최대 크기 분할. 생성 시 키 존재만 검사하고 호출 시 외부 모델·임베딩 사용. DB 쓰기 없음. |
| `api.insight.track` | 고정 TrackRequest → `_call(_track)` → typed `MasterNotFoundError`만 404, 출력 길이 502 `INSIGHT_OUTPUT_LIMIT`, 다른 ValueError 502 `INSIGHT_MODEL_RESULT_INVALID`, 사용 불가 503. 비교·설명 실패를 데이터 부재로 오분류하지 않으며 원문 오류 내용은 HTTP에 노출하지 않음. |
| `test_insight_track_extraction` | 메모리 대역으로 분할·순서보존·단일확장·전체실패·ID와분류계약·HTTP상태를 검증. `--noconftest -p no:cacheprovider` 사용 시 별도 DB·출력 파일·모델 호출 없음. 실패는 AssertionError. |

## 과거 조회 결과의 보고서 표시 연결

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `historicalScope/validPage/period` | 고정 기준·과거 원장 → 기준 ID·기간·단위·scope·페이지 건수와 nextOffset 일치를 검증. 잘못된 범위는 null/false. DB·파일·모델 접근 없음. |
| `historicalExplanationRows/validTrend` | `reportIssues`, `financialReport`, `workspaceInsights` → 역사·추세 원문의 ID·기간·실제 본문 경로·수정본 상태·기획 메모를 보존. 현재 메모와 상속 메모는 분리. 범위·승인·페이지가 다르면 빈 배열. 본문 ID나 날짜만 인용한 논점 연결은 기존 `citesExplanation`에서 거절. |
| `historicalFinancialSection/totals/money/count/text` | `financialReport` → 전체 범위 annualTotals/monthlyTotals의 정밀 원 문자열·실제 월/조직 범위·부분 조회 상태. 기간·금액·완전성 계약 오류는 null. 페이지를 합산하거나 현재 전망으로 승격하지 않음. 같은 scopeKey는 표 하나만 유지. |
| `DecisionFinanceReport` 과거 표 / `DecisionReportIssues` / `DecisionWorkspaceInsights` | 표시 모델 → 과거 합계 본문, 월별 세부 표, 해당 기간의 최신/이전 수정본, 조직 원문·현재 검토 의견·이전 소명 검토 의견. 많은 원문은 details에 접고 핵심 논점의 실제 인용 회신을 우선 표시. 원금액은 title과 조회 근거에 보존. source 이벤트 외 업무 실행 없음. |
| `DecisionPreviewReport.historicalFocus/executiveSummary` | 첫 핵심 논점(없으면 첫 FACT)의 실제 인용 경로와 `financial_trends`의 동일 실행 원천 ID를 대조. 단일·완전한 연간 합계 행이 특정되면 그 연도 실적·계획 차이를 제목에 표시하며, 복수 범위·부분 범위·모호한 인용은 중립 제목과 실제 조회 기간을 표시. 현재 company_pnl 배경 숫자를 과거 질문의 핵심 결과로 승격하지 않음. 질문 키워드 분기·새 계산·부작용 없음. |
| `decision-history-report.test.js`, `historyDocument/historicalFigures` | 합성 메모리와 실제 SFC SSR로 역사 논점 연결·잘못된 범위 거부·상속 메모 구분·부분 집계·금액 정밀도·HTML escaping을 검증. 실패는 AssertionError. 실제 DB·모델·파일 생성 없음. |

## 2026-11-30 전체 조회 범위·과거 소명·월별 손익 연결

호출 경로는 `질문 → plan_analysis → 전사/조직 집계 → 질문에 필요한 변동 항목 → 과거 회신·기획 검토 의견 → 필요한 상세 → finish_answer`다. 이는 모델의 조회 선택 지침이며 모든 질문에 같은 도구 순서를 강제로 실행하지 않는다. 현재 전망의 `snapshot/masterId/asOf`는 고정하고, 과거 자료의 인지 시점은 실행 시작의 `knowledgeAsOf`로 별도 고정한다. 따라서 기준월 이전의 자료를 뒤늦게 적재했어도 실행 시작 전에 발행된 확정 원천이면 과거 조회에 포함할 수 있다. 과거 금액을 현재 전망에 합산하지 않는다.

`historical_explanations`와 `financial_trends`에 `endMonth="2025-12", months=24`를 주면 2024·2025년만 조회한다. `endMonth` 생략 시 현재 재무 기준월까지이며, 그 이후 업무 월은 거절한다. `complete`는 원천 기간·조직·금액 정합성, `hasMore/nextOffset`은 원문 페이지 잔여, `modelRowCoverage`는 반환된 행 중 모델에게 완전하게 전달한 행을 나타낸다. 서버 집계가 전량을 대상으로 한다는 사실만으로 원문 전체를 읽거나 의미를 검증했다고 표시하지 않는다. 상세 계약은 [보고서 작업공간](agent-report-workspace.md), [업무 도구](agent-business-tools.md), [API](../api/decision-assistant.yaml)를 따른다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `config.Settings/get_settings`의 Agent 예산 | `AI_ASSISTANT_MAX_MODEL_CALLS` 기본 16(4~32), `AI_ASSISTANT_MAX_TOOL_CALLS` 기본 32(8~64), `AI_ASSISTANT_MAX_SECONDS` 기본 180(30~480)을 읽어 범위 내로 제한. 잘못된 정수·실수는 설정 오류. 값 읽기만 수행하며 새 파일·DB·모델 호출 없음. 일일 한도와 한 실행의 예산은 별개다. |
| `assistant_graph.run_assistant/agent_node/tools_node` | 검증 요청·설정 → 단조 시계 마감과 호출 예산을 가진 LangGraph 상태. 재귀 상한은 `max_model_calls * 3 + 8`; 계획·종료·문장 수정도 같은 모델 예산을 사용. 유한 예산 소진 시 실제 부분 관찰을 보존하고 완료로 승격하지 않음. 모델·허용 callback만 호출, DB 직접 접근 없음. |
| `DecisionAssistantGateway.grant/Run` | `Clock.instant()`로 실행 시작 `knowledgeAsOf`와 600초 만료를 함께 고정. 재무 snapshot.asOf는 변경하지 않음. 6인자 Run 생성자는 지식 기준을 받고 기존 5인자 생성자는 호환용으로 snapshot.asOf를 사용. capability는 메모리에만 저장하며 비밀 토큰은 출력하지 않음. |
| `DecisionAssistantGateway.call/DecisionAssistantResponseValidator.validate`의 크기 경계 | Spring 호출 상한은 `app.decision-agent.max-tool-calls` 기본 32(8~64). 개별 관찰 256KiB, 누적 원장 1536KiB, 최종 공개 응답 2MiB를 검증. Python 원장·응답 상한과 일치시키며 한도 오류는 안전한 부분 결과로 남김. 내부 assistant 요청 본문 256KiB 상한은 유지. |
| `ReportAiClient`의 assistant 전송 제한 | 기본 HTTP 대기 240초를 사용. Agent 전체 시간을 늘릴 때 서버 대기 제한도 함께 맞춰야 하며 capability 600초보다 길게 실행하지 않음. 검증용 runtime은 HTTP 300초를 사용한다. 요청 전송 외 파일·DB 부작용 없음. |
| `HistoricalExplanationArguments/FinancialTrendsArguments` | 선택 organizationId·endMonth·months·offset·limit을 엄격하게 검사. months 기본 36/최대 60, offset 최대 1000000, limit 기본 50. historical은 sourceType=MONTHLY/ANNUAL_PLAN/ALL_CONFIRMED(기본 MONTHLY)·reportItemId 선택·limit 최대 100, financial은 limit 최대 200. `endMonth`는 `YYYY-MM` 형식이며 masterId·knowledgeAsOf·SQL 등 추가 필드는 거부. 기준월 이후 여부는 Spring에서 검증. |
| `ExplanationArguments/ReportItemArguments/ExplanationTrendsArguments/ExplanationDetailArguments` | 승인 소명 limit 기본 50/최대 100·offset 최대 10000; 보고 항목 limit 기본 50/최대 200·offset 최대 1000000; 소명 추세 months 기본 12/1~36·limit 기본 50/최대 100·offset 최대 1000000; 상세 limit 기본 10/최대 20·offset 최대 1000000. 타입·허용 필드·범위 오류는 ValidationError. 외부 호출 없음. |
| `WorkspaceContext.requiredTools` | 중복 없는 허용 도구 최대 21개. 이전 도구명만 현재 실행의 재확인 대상으로 전달하고 과거 관찰·수치를 재사용하지 않음. 잘못된 이름·중복은 검증 오류. |
| `DecisionBusinessTools.normalize/historyEnd` | 허용 도구 인자를 정규화하고 재무 기준월 이내의 종료 월을 반환. 다른 조직·잘못된 날짜·미래 기간·범위 밖 값은 호출 전에 거절. DB·모델·파일 부작용 없음. |
| `DecisionBusinessTools.history/financialTrends/historyValue` | 고정 Run·정규 인자 → 읽기 저장소 호출 → `total/returned/offset/limit/hasMore/nextOffset/complete/truncated=false/scopeKey` 공통 응답. total을 넘는 offset은 ToolFailure. summary는 전량 집계, items는 페이지이며 periods에 누락을 명시. 같은 기준·기간·필터·지식 시점을 scopeKey로 묶고 DB는 SELECT만 실행. |
| `DecisionBusinessTools.trends/repetitions` | 현재 조직 범위의 기준월 이하 월별 확정본 → Gap 비교 소명의 연속 SQL 페이지와 월별 존재·건수. 과거 확정본 선택은 knowledgeAsOf까지 허용. 반복 분류는 현재 페이지의 동일 조직·항목·분류 관찰이며 동일 사건 판정이 아님. `periods.returnedInPage`는 페이지마다 달라지므로 scopeKey를 동일 범위 식별에 사용. 읽기만 수행. |
| `DecisionBusinessTools.detail/detailSources` | 이번 실행의 현황·추세·과거 소명에 실제 반환된 explanationId → 허용 원천 제출본의 회차·비교·증빙 상세. 아직 반환되지 않은 ID·다른 실행·범위 밖 원천은 ToolFailure. 원문 DB 읽기만 수행하며 승인·증빙 다운로드 없음. |
| `DecisionBusinessReadStore.pnlItems/trend` 페이지 오버로드 | Snapshot·조직·항목·offset/limit → 전체 필터를 SQL에 적용한 전체 건수와 페이지. 기존 limit 인자 오버로드는 offset 0으로 위임. PNL은 동일 제출본의 12개월 계획 충족 여부를 유지하고, 추세는 수락 회신·검토 의견·원천 ID를 반환. 전체 집계와 페이지를 같은 SQL에서 읽어 빈 마지막 페이지에도 total 보존. DB 오류 전파, SELECT만 수행. |
| `DecisionBusinessReadStore.historicalBaseline/historicalExplanations/financialHistory/HistoryPage` | 요청 월의 지식 시점까지 발행된 확정본 조회 / `DecisionHistoricalReadStore`의 역사 소명·손익 조회 위임 / total·items·summary·periods·complete 반환. 현재 재무 기준을 교체하지 않고 허용 조직을 유지. DB 조회 오류 전파, 쓰기 없음. |
| `DecisionHistoricalReadStore.parameters/PERIODS/ANNUAL_PERIODS/HISTORY` | Snapshot·knowledgeAsOf·months·endMonth·조직 → 바인딩 인자·기간별 확정 원천. 기준월은 선택 마스터 이후 seq를 배제하고 과거 월은 실행 시점까지 발행된 원천을 허용. ANNUAL_PERIODS는 해당 연도·지식 시각 내 연간 확정 원천을 읽되 월별 seq와 비교하지 않는다. HISTORY는 sourceType에 따라 월별 또는 연간 PLAN 확정 원천의 수락 회신만 포함하며 회신 검토/응답 시각도 knowledgeAsOf 이하로 제한. SQL·조직 범위를 모델 입력으로 받지 않음. |
| `DecisionHistoricalReadStore.explanations/explanationRow` | 고정 기간·조직·선택 항목·페이지 → 승인 원문과 reviewNote/reviewerName/reviewerRole, 원천 master·submission ID, itemYear/itemMonth, active/isLatestSubmission/reviewRound/inheritedFromId 및 sourceMasterType/sourceYear/ID·seq 1:1 목록과 분리된 월별·연간 건수. 상속 경로는 같은 조직·항목·연월·구분, 승인 제출·수락 회신·확정 원천·지식 시각을 검사하고 순환을 제외해 가장 가까운 이전 검토를 별도 inheritedReview로 반환. 현재 의견에 복사하지 않으며 withInheritedReviewNoteCount로 별도 집계. 비활성 항목·이전 수정본도 보존. DB 오류 전파, SELECT만 수행. |
| `DecisionHistoricalReadStore.financial/financialRow/financialTotals` | 월별 최신 확정본의 ACTUAL과 master_source.plan_submission_id의 PLAN → 조직·월 정밀 원 금액, 전체 범위 monthlyTotals/annualTotals. 매출·비용·이익·계획차이와 fullPeriodCoverage/monthCount/organizationCount/missingAmountCount 제공. 연간 합계는 12개월·기대 조직이 모두 있어야 전체 연도 범위로 표시. null을 0으로 채우지 않으며 AI가 합산하지 않음. DB 오류 전파, SELECT만 수행. |
| `DecisionHistoricalReadStore.periods/annualPeriods/money` | 요청한 모든 월의 마스터·조직 존재 여부 → AVAILABLE/MISSING_BASELINE/MISSING_ORGANIZATION / BigDecimal → 정밀 원 문자열 또는 null. 소명 0건과 원천 미존재를 구분. periods는 월별, annualPeriods는 연도별 확정 계획의 masterId/seq/허용 조직 커버리지다. ANNUAL_PLAN만 선택하면 월별 coverage로 complete를 떨어뜨리지 않는다. 두 함수는 SELECT, money는 메모리 변환만 수행. |
| `assistant_presentation.financial_trend_scalars` | financial_trends 원문 → annualTotals·monthlyTotals의 실제/계획 이익·차이·연월·완전성 인용을 우선 배정하고 개별 행으로 확장. 최대 128개 후보와 48KiB 모델 메시지 한도 내에서 원문 path/값을 보존. 새 합계 계산·원문 변경 없음. |
| `assistant_presentation.page_context/page_coverage` | 페이지 원문·24KiB 문맥 예산 → 전체량·범위·summary·periods 우선 보존 후 완전한 행만 전달 / sourceReturnedRows·modelCompleteRows·allReturnedRowsVisible 및 sourceTotal/sourceOffset/sourceHasMore. 큰 메타데이터도 예산을 넘으면 생략 상태를 표시. 조회 완료와 모델 노출을 구분하며 원문을 변경하거나 DB에 재접속하지 않음. |
| `assistant_presentation.model_observation/available_details` | 성공 관찰 → 최대 48KiB 모델 메시지와 인용·근거 선택지·modelRowCoverage. 문맥에서 생략된 첫 행 offset을 상세 경로 목록에 우선 노출. 전체 조회 페이지가 있어도 숨긴 원문을 읽었다고 표시하지 않음. 공개 원장은 원문 그대로 유지. |
| `assistant_presentation.explanation_scalars/explanation_options` | 실제 반환된 승인 소명·현황·과거 소명·추세 행의 answer/reviewNote와 과거 소명 inheritedReview.reviewNote를 메타데이터보다 우선하여 인용 후보와 선택지로 전달. 현재·이전 검토 의견은 분리. 선택지는 최대 100개이며 발췌 길이·인용 가능 여부·없는 기록을 구분. 원문 없는 기획 의견이나 소명 ID 생성 없음. |
| `assistant_brief.explanation_body_paths/DecisionIssueEvidence.sources` | 과거·추세 원문의 answer/reviewNote도 현재 원장의 논점 근거로 연결. itemYear/itemMonth/scenario와 실제 sourceMasterIds를 보존하며 소명 ID·본문 인용 일치만 허용. 메타데이터 인용만으로 조직 사유를 확정하지 않음. 메모리 검증만 수행. |
| `DecisionWorkspaceReport.incompleteDataPages/allDataPages/rowIdentity` | 도구별 성공 관찰을 scopeKey로 묶어 전체 건수·offset 연속성·행의 안정 ID·중복·누락·원천 complete를 검증. 상세는 rounds/comparisonRows/evidence 각각 검사. nextOffset이 있는 단일 페이지도 부분 조회이며 동일 범위의 전 페이지가 일관되게 모이면 페이지 한계를 해소. 다른 필터·기간끼리 합쳐 완료 처리하지 않음. DB·모델 호출 없음. |
| `test_assistant_history_coverage/DecisionWorkspaceCoverageTest/DecisionAssistantTest` | 새 도구 인자·미래/임의 기준 차단, 전체 집계 보존·본문 노출/생략·다음 상세 offset, 유한 예산, 페이지 누락·중복·원천 부족, 지식 기준과 재무 기준 분리 회귀. 합성 메모리 대역만 사용하며 실제 모델·DB 쓰기 없음. |

보고서 section의 READY는 해당 조회 범위와 페이지 계약의 충족을 뜻한다. 수천 건 원문에 대한 의미 검토 보증은 아니다. 원장·시간·호출 예산에 닿으면 남은 범위를 표시하고, 다음 실행에서는 필요한 원문을 다시 읽는다.

## 2026-11-30 핵심 논점과 소명·기획 검토 연결

공개 `Brief.issues`는 모델이 직접 선정한 최대 세 논점이다. 각 논점은 현재 실행의 FACT·INTERPRETATION과 실제 소명 ID를 참조한다. UI가 조직 이름이나 금액 순위로 임의 논점을 만들지 않는다. AI 검토 초안은 실제 담당자의 검토 기록·결재와 구분한다. 상세 계약은 [Agent API](../api/decision-assistant.yaml), [AI 작업공간](../../ai/docs/agent-workspace.md), [프론트 표시 계약](agent-workspace-frontend.md)을 따른다.

| 함수·계약 | 호출 관계·입출력·부작용·제약 |
| --- | --- |
| `ReportIssue/GroundedFinish/Brief` | 최대 세 논점의 제목·사실·해석·실제 소명 참조 계약. 생략한 issues는 빈 배열로 수용하고 Java의 기존 세 인자 Brief 생성자는 같은 기본값 유지. |
| `assistant_brief.explanation_body_paths/resolve_issues` | `resolve_brief → resolve_issues`; 성공한 현재 관찰의 승인된 조직 회신과 검토 메모 본문 인용을 논점에 연결. 과거 소명·추세의 answer/reviewNote도 실제 소명 ID·기간으로 구분. 잘못된 종류·중복·다른 소명·메타데이터 인용은 검증 오류. DB·파일 접근 없음. |
| `assistant_brief.prose_field` | 숫자 표현 수정의 `issues.N.title` 위치만 허용. 수정으로 논점 참조·원문·증빙을 바꾸지 않음. |
| `assistant_presentation.explanation_scalars/explanation_options` | 관찰 원문의 회신·기록 의견·검토자 역할과 실제 소명 ID/본문 citation ID를 모델 문맥에 전달. ID별 원문 발췌와 `PRESENT/EMPTY/NOT_PROVIDED`, 발췌 잘림·인용 가용성을 분리해 제공. 과거 소명의 `inheritedReview`는 원 소명 ID·검토시각·인용을 별도 전달하고 현재 `reviewNote`로 합치지 않음. 바이트 예산과 원문 경로 유지, 없는 의견 생성 없음. |
| `DecisionIssueEvidence.sources/add/matching` | 승인 소명·현황·과거 소명·추세·선택 상세의 실제 본문을 현재 관찰에서 추출하고 해당 본문 인용과 일치하는 소명만 반환. 과거 소명의 명시된 `inheritedReview.reviewNote`도 현재 계승 소명의 본문 경로로 허용하며 XLSX에 이전 검토 기록으로 별도 출력. 빈 회신·미수락 상세·ID/날짜 인용·자기 자신을 원본으로 둔 상속은 연결하지 않음. |
| `DecisionAssistantBriefValidator.issues` | 공개 brief의 논점 개수·중복·FACT/INTERPRETATION 참조와 현재 원장 소명 인용을 검증. 불일치 시 계약 오류, 입력·DB 변경 없음. |
| `DecisionResearchStore.loadApprovedExplanations` 검토 기록 | 기존 read-only 조회에서 `reviewNote/reviewerName/reviewerRole`을 함께 제공. 없는 기록은 null이며 실제 역할 확인 없이 기획팀 의견으로 해석하지 않음. |
| `DecisionWorkspaceReport.issueSummary` | 검증 보고서 → XLSX 첫 시트의 논점·사실·조직 원문·기록 의견·AI 초안. 논점에서 사용한 사실은 중복 나열하지 않고 원장 시트를 보존. 파일 바이트는 메모리에서만 조립. |
| `reportIssues(definitions, findings, observations, context)` | `analysisBrief → reportIssues → buildPreviewResult.issues`; 논점 제목·참조 중복·FACT/INTERPRETATION 종류와 동일 실행의 소명 본문 인용을 검사하고 표시 모델 반환. 실제 없는 소명·기획 의견을 만들지 않으며 잘못된 연결은 null 반환. |
| `explanationRows/citesExplanation` | 승인 소명·소명 현황·과거 소명·추세·선택 상세의 실제 회신/검토 메모 위치만 식별. ID·날짜만 인용한 연결이나 다른 기준 원장은 거부. 비교 기간·검토자 역할·과거 비활성 여부를 보존하고 다른 소명 내용을 합치지 않음. |
| `historicalScope/validHistorySources/validAnnualSource/identifier` (`decision-history-report.js`) | 현재 마스터·기간·페이지 검증 후 역사 소명의 MONTHLY/ANNUAL_PLAN/ALL_CONFIRMED 출처와 별도 annualPeriods를 검사. PLAN 행은 연간 원천의 같은 연도와 ID·차수 배열이 있어야 표시하며 소스 유형 혼용·불명확한 원천은 제외. 기존 MONTHLY 응답 호환, 메모리 검증만 수행. |
| `historicalExplanationRows` 연간계획 표시 | 검증된 PLAN 회신 → sourceMasterType/sourceYear/sourceMasterIds/sourceMasterSeqs와 연간계획 provenanceLabel. 핵심 논점·금융 부록·심층 근거가 같은 라벨 사용. 월별 최신·이전 수정본 표시를 붙이지 않으며 인용은 answer/reviewNote 실제 본문만 허용. 금액 계산·DB 호출 없음. |
| `references/text` (`decision-report-issues.js`) | 참조 목록의 상한·중복과 문자열 형식 검사. 입력 불변·외부 접근 없음. |
| `DecisionPreviewReport.currentIssues` | 현재 READY/PARTIAL 보고서의 검증된 논점만 선택. 이전 기준/진행 중에는 숨기며 미편집 보고서는 기존 자료와 안내 유지. |
| `DecisionPreviewReport.executiveSummary/explanationOnlyFocus` 작업공간 | 첫 논점 FACT의 실제 인용이 소명 본문이고 금융 도구 인용이 없으면 논점 제목 또는 brief 요약을 표시하고 현재 전사 숫자는 별도 카드에 유지. 과거 손익 인용은 기간별 초점을 유지하며 그 외 현재 company_pnl 영업이익 전망·계획 차이가 모두 있으면 정밀 원값의 표시 반올림으로 숫자 결론 구성. 질문 키워드 판단 없음. 미확인 수치를 채우지 않으며 기존 목표 화면 유지. |
| `DecisionReportIssues.reviewLabel/openSource` | 확인된 PLANNER 역할의 기록만 기획팀 명칭 사용. 논점의 원문 관찰 ID를 부모로 전달하며 요청·저장·승인을 실행하지 않음. |

검증은 다른 조직의 소명 연결·메타데이터만의 인용·잘못된 설명 유형·이전 기준·없는 기록 의견을 거부하는 메모리 회귀와 실제 컴포넌트 렌더링을 포함한다.

## 2026-11-30 보고서 숫자 표시와 재확인 범위

상세 계약은 [보고서 작업공간](agent-report-workspace.md), [프론트 표시 계약](agent-workspace-frontend.md), [AI 작업공간 명세](../../ai/docs/agent-workspace.md)를 따른다. 최신 develop `cd007a1`의 PR #128·#129를 반영한 조회 개선이며 Agent 실행 자체는 RDS를 읽기만 한다. 별도로 승인된 합성 데이터 적재의 쓰기 범위는 문서 말미에 구분한다.

| 함수·계약 | 호출 관계·입출력·부작용·제약 |
| --- | --- |
| `WorkspaceContext.requiredTools` / 호환 생성자 | `DecisionWorkspaceService.execute → ComposeRequest → AssistantRequest.workspace`; 기본 손익과 이전 검토 항목의 도구명만 전달. 과거 숫자·관찰 ID·임의 실행 인자를 넣지 않는다. |
| `assistant_graph.missing_workspace_tools(state)` | `tools_node` 종료 전에 현재 관찰에 없는 도구명을 중복 제거. 오류 관찰은 이미 시도한 범위로 취급. DB·모델 호출 없음. |
| `assistant_graph.workspace_capability_review(state, finished)` | 유효한 종료 제안 → 남은 예산 안에서 원문 범위 또는 미시도 읽기 도구 재검토를 최대 한 번 안내. 모든 요구가 ANSWERED여도 조회 페이지·모델 전달 원문이 남으면 REVIEW_COVERAGE를 전달. 추가 조회·선택 범위 재조회·한계 명시 중 모델이 직접 선택하며 도구나 답변 상태를 자동 결정하지 않음. 최종 호출·문장 수정 중·축약·예산 부족은 안내하지 않음. 문장 수정이 성공한 뒤 전체 검증을 통과하면 잠금을 해제한 종료 지점에서 같은 범위 검토를 적용. |
| `assistant_graph.source_scope_coverage/pending_source_scopes` | 성공 관찰의 scopeKey·total·offset·nextOffset·complete와 실제 ToolMessage context 사본 → 연속된 조회 위치·모델 전달 위치·남은 원문 메타데이터. 다른 scope 합산·겹친 페이지 중복 계산을 하지 않음. observation_detail의 실제 완전한 행 전달은 반영. 서버 전체 재무 합계만 인용한 답변 또는 실제 인용된 좁은 완료 범위는 불필요한 광역 원문 전수를 강제하지 않음. DB·모델 호출·키워드 판단 없음. |
| `assistant_graph.verified_capability_partial/terminal/output_limit` | 추가 검토 전의 유효한 제안을 현재 원장과 계획으로 재검증. 미완료 제안은 미완료 상태를 보존하고 범위 재검토 전 완료 제안은 모델 장애 시 FAILED로 표시하며 검증된 설명만 보존. 실제 한도는 LIMIT_REACHED 유지. 검증 실패한 제안은 복구하지 않음. |
| `assistant_diagnostics.execution_diagnostics` | 복원한 미완료 답변에도 실제 모델 장애·시간·출력 한도 원인을 보존. 수치·인용·완료 개수는 최종 공개 응답 기준으로 계산하고 완료 판정을 승격하지 않음. 경과 시간은 480000ms까지 표시해 확장된 실행을 이전 180000ms로 잘라 보고하지 않음. |
| `assistant_graph.tools_node/run_assistant` | 남은 예산이 충분하면 미조회 범위를 한 번만 안내. native 도구 검증을 유지하고 모델이 조회 순서를 선택. 예산 소진 시 과거 값 복사 없이 서버 sections에 미완료로 남김. |
| `llm.ask_tools` | 업무 조회 단계에서 여러 native 호출 선택을 허용하고 계획·종료·수정은 단일 제어 호출을 유지. 실제 도구 실행은 `tools_node`에서 순차 검증하며 설정된 모델·도구 예산을 공유한다. 기본값은 모델 16회·도구 32회다. |
| `assistant_presentation.report_item_scalars/report_item_context/report_item_coverage` | 원문 경로를 유지한 항목 표를 최대 200행·24KiB 문맥 예산 내에서 완전한 행 단위로 전달. 행별 이익 영향 인용을 고르게 배정하고 원천 페이지와 모델 행 생략을 구분. 초과 행은 다음 offset부터 상세 조회하며 원본·금액·의미 판정은 변경하지 않는다. |
| `DecisionWorkspaceReport.compose/requiredTools/incomplete` | 현재 기준의 검증 원장으로 숫자와 조회 범위를 조립. 기본 손익·이전 항목 합집합을 유지하며 원본 인용은 이번 실행 ID만 사용. 범위·페이지·금액 누락은 완료와 구분. |
| `DecisionWorkspaceReport.sections/section/sameBasis/limited/fullOrganizationScope/incompletePages/allExplanationPages/empty/message` | 원장 기준 일치, 전체/선택 조직, 소명 페이지 중복·누락·혼합, 영과 결측을 구분해 상태 판정. 상세 계약과 호출 관계는 작업공간 문서 참조. |
| `DecisionWorkspaceReport.financeSummary/financeRow/amount/metricLabel/export` | 같은 보고서의 실제 전사·조직·항목·구성 금액을 XLSX 손익 요약으로 옮김. 원 단위 문자열·출처·비교 기준을 보존하고 역산·DB·디스크 쓰기 없음. |
| `DecisionWorkspaceReport.historicalFinanceSummary/historyTotalRows` | `export`에서 동일 기준의 성공한 `financial_trends`가 있을 때만 `과거 확정 손익` 시트를 추가. 서버 연·월 합계의 원 문자열, 기간·조직·누락·완전성·관찰 ID·원문 경로를 보존. 같은 범위 페이지는 집계 한 번과 개별 원문 조회량으로 구분하며 현재 전망과 합산하지 않음. 오류는 내보내기 전체 실패로 전파하고 메모리만 사용. |
| `DecisionWorkspaceReport.validateHistoryData/validateHistoryTotals/historyMonth/nonnegativeCount/invalidHistory` | 현재 마스터·과거 기간·페이지 건수·정밀 금액·집계 중복·연간 12개월과 기대 조직 수를 검증. 결측 금액은 null로 보존하되 전체 범위 충족으로 표시하지 못하게 차단. 계약 불일치는 원문을 포함하지 않는 `IllegalArgumentException`; 외부 접근·금액 재계산 없음. |
| `DecisionWorkspaceReport.sameHistorySummary` | 같은 scopeKey의 기간·필터·지식 시각·summary·periods·complete·total을 비교. 페이지 위치는 달라도 집계는 동일해야 하며 충돌하면 파일 생성 거절. 최신 페이지 임의 선택이나 중복 합산 없음. |
| `DecisionWorkspaceHistoryExportTest` | 메모리 JSON과 XLSX로 정확한 원 문자열·현재/과거 시트 분리·12개월 원문 경로·페이지 중복 제거·선택 조직 범위·상충 집계 거절·결측 표시·다른 기준 제외를 검증. 실제 DB·모델·외부 fixture·디스크 저장 없음. |
| `DecisionResearchStore.loadApprovedExplanations(snapshot, organizationId, offset, limit)` / `ExplanationPage` | 고정 제출본·연도·실적/추정 기간·조직을 먼저 적용하고 단일 SQL에서 전체 건수와 페이지 반환. 끝 페이지 이후에도 total 보존. 읽기 전용이며 다른 제출본으로 범위를 넓히지 않는다. |
| `DecisionAssistantTools.explanations(run, org, offset, limit)` | 선택 분석의 저장 표본에 의존하지 않고 고정 제출본의 수락 소명을 실제 SQL로 페이지 조회. `totalScope=FIXED_SUBMISSIONS/sourceTotalKnown/hasMore/nextOffset/complete`으로 전체량·현재 페이지·원천 정합성을 분리하며 저장 표본은 수정하지 않는다. |
| `workspaceReport/workspaceSections` | 세션·기준·revision 및 현재 관찰 ID만 sections에 연결. READY/EMPTY에 성공 원문이 없거나 과거 ID·미래 revision이면 거절. 미재확인은 PARTIAL로 표시하며 과거 숫자 복사·재계산 없음. |
| `financialReport` 및 숫자 본문 컴포넌트 | `buildPreviewResult → DecisionPreviewReport → DecisionFinanceReport`; 실제 도구의 정밀 금액을 카드·표·구성도로 표시. 전사 확정 계획과 동일 제출본 계획, 연간 전망과 월간 소명을 구분. 상세 함수 목록은 프론트 표시 계약 참조. |
| `formatRoundedMoney` / `DecisionFinanceReport.exactTitle` / `DecisionPreviewReport.exactMoneyTitle` | 원 단위 정밀 문자열을 BigInt로 표시 반올림하여 본문은 소수 두 자리로 제공. 계산 원문은 변경하지 않고 title·출처·내보내기에는 정밀값 보존. 기존 `formatMoney` 계약은 유지. |
| `useInsightSummary/loadActiveSummary/inactiveSummaryScope` / `PrototypeApp.insightSummaryScope` | 인사이트 화면의 기획 사용자 범위에서만 메뉴 요약을 조회. Agent 진입·새로고침의 무관한 요약 호출을 제거하고 화면 이탈 후 늦은 응답은 폐기. DB 쓰기 없음. |
| `DecisionReportWorkspace.acceptSession/scrollReport` | 새 보고서 ID를 수락한 뒤 nextTick에 본문으로 화면 이동. 같은 문서의 폴링에는 반복 이동하지 않으며 입력 초점·데이터·조회는 바꾸지 않는다. |

이 문서는 develop `5366fa8` 이후 이슈 #57·#62·#63 작업과 PR #96 반영 후 PrimeVue 전환의 함수·호출 관계를 관리한다.
모든 기존 함수의 전수 목록은 아니다. 상세 입력·출력·예외·부작용은 정의 파일의 한국어
docstring/JSDoc을 기준으로 한다.

## 통합 경로 검증

`navigation.test.agentRouteBoundaries`는 실제 메모리 라우터에서 Agent·기존 보고서·월간 경로 공존과 기획자/조직/비로그인 접근 경계를 검사한다. 경로 불일치는 AssertionError이며 API·파일·DB 접근 없이 메모리 경로만 변경한다.

## 메모리 세션 로그아웃

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `AuthController.logout` | 인증 필터가 토큰을 기록한 HTTP 요청 → CurrentUser 확인 → AuthService.logout → 본문 없는 204. 기존 Idempotency-Key는 선택이며 무시. 인증 실패는 UNAUTHENTICATED, DB 멱등 executor·업무 저장 없이 현재 메모리 세션만 폐기 |
| `AuthLogoutTest.logoutWithoutIdempotencyKeyRevokesOnlyCurrentSessionWithoutDatabaseAccess/logoutIgnoresLegacyIdempotencyHeaderWithoutDatabaseAccess` | 실제 SessionTokenStore와 메모리 HTTP → 키 없이·기존 키와 함께 204, 해당 세션 폐기와 다른 세션 보존, 사용자·메일·프로필 저장소 미호출 검증. 실제 DB·네트워크·파일 사용 없음 |
| `AuthLogoutTest.unauthenticatedRequestCannotRevokeSession` | 인증 거부 대역 → 예외와 기존 토큰 보존 검증. 세션 폐기 전에 인증을 확인하며 DB·네트워크·파일 사용 없음 |

## 임시 모델 호출 한도

| 함수 | 입출력·호출 관계·예외·부작용 |
| --- | --- |
| `config._daily_call_limit` | `_read`로 일일 한도·선택 만료일·복구 한도를 읽어 한국 시간의 현재 적용값 반환. 만료일은 해당 날짜까지 포함하며 다음 날 복구값(기본 30) 적용. 잘못된 날짜·정수는 ValueError. 파일 변경·캐시 없음 |
| `config.get_settings` | 요청별 재정의가 없으면 `_daily_call_limit`을 호출하여 매 요청에 현재 한도 반영. 프로세스 재시작 없이 만료일 경과를 반영하며 기존 사용량은 초기화하지 않음 |
| `test_config_daily_limit` | 한국 시간 날짜 경계·명시적 복구값·만료일 없는 기존 설정·잘못된 날짜의 다섯 회귀. 파일·DB·실제 모델 호출 없음 |

## Luna 공통 모델 전송과 답변 복구

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `responses_adapter.input_content/response_input` | LangChain 텍스트·이미지·함수·ToolMessage → Responses 입력. 정확한 call_id와 암호화된 reasoning 항목만 현재 메모리에서 재전달. 원본 불변, 지원하지 않는 역할/블록은 ValueError |
| `responses_adapter.response_tools` | 등록된 function schema → 평탄한 Responses 함수 정의. 명시적 strict 유지, 생략이면 false로 선택 인자 의미 보존. 내장 도구 거부 |
| `responses_adapter.response_message` | SDK Response → 공개 텍스트·native 함수·잘못된 인자·사용량·종료 이유를 가진 AIMessage. 평문 추론 폐기. 제공자 실패·거절·미등록 출력 거부. 출력 한도는 length로 보존 |
| `responses_adapter.generate_response` | 공식 SDK·현재 메시지·설정 → Responses 한 번. store=false, 암호화 추론 포함, reasoning effort, 추론 포함 max_output_tokens. Tool 또는 JSON 형식 지정. DB·파일 접근 없음 |
| `llm._SdkChatModel._generate/ask_tools` | GPT-6은 Responses, 이전 모델은 기존 Chat Completions 전송. plan/finish/repair 하나만 허용된 단계는 required, 업무 조회 선택은 auto. 같은 공식 SDK factory와 사용량 계약 유지 |
| `llm.is_reasoning_model/chat_model` | 실제 모델 이름 → GPT-5·GPT-6·o 숫자 계열 판별 및 공통 LangChain 모델 구성. GPT-6은 Responses·OPENAI_REASONING_EFFORT, GPT-5·o는 Chat Completions·AI_REASONING_EFFORT와 max_completion_tokens를 사용. 생성 시 외부 호출 없음. 제공자 지원 여부를 보증하지 않음 |
| `test_llm.test_reasoning_models_use_max_completion_tokens_and_no_temperature/test_reasoning_tool_calls_keep_legacy_effort_and_native_schema` | 합성 SDK → GPT-5·o의 기존 JSON/도구 호출·추론 설정·토큰 상한 및 GPT-6 설정과의 분리 검사. 잘못된 인자는 AssertionError. 모델·DB·파일 접근 없음 |
| `llm.ModelOutputLimitError.__init__/ask_json` | 완료 JSON → JsonReply. length이면 유효 JSON이어도 원문 없는 전용 오류와 사용량 보존. 외부 모델 한 번, 파일·원문 로그 없음 |
| `ResponsesAdapterTests/OutputItem/response` | 합성 SDK 항목·함수 왕복·이미지·JSON·암호화 추론·길이 종료·거절·미등록 도구·제어 함수 선택 회귀. 실제 모델·DB·파일 없음 |
| `discovery_core.numeric_claim_kind/_NUMERIC_CLAIM` | 설명 → 원문 없는 수치 분류 또는 None. 차이만·전사만 등 일반 조사 허용, 명백한 한글 금액·유니코드 수치·비율 거부. 의미의 진실성을 보증하지 않음 |
| `assistant_core.FinishValidationError.__init__/assistant_brief.validate_prose` | 검증 실패 → 고정 코드·허용 필드 위치·수치 종류만 전달. 원문·금액을 진단 로그에 넣지 않음. 정확한 근거 인용과 숫자 포함 조직명 검사 유지 |
| `assistant_graph.verified_summary_partial/terminal` | 요약만 수치 검증 실패한 마지막 제안 → 전체 재검증에 통과한 개별 설명을 시스템 안내와 LIMIT_REACHED로 반환. 다른 오류/잘린 출력에는 적용하지 않음. 원본 불변·완료로 승격하지 않음 |
| `MonthlyPnlArguments/ReportItemArguments/ARGUMENT_MODELS/TOOL_DESCRIPTIONS` | 월간 조직 선택·보고 항목/조직/상한 → allowlist 인자. master·기간·사용자는 서버 고정, 의미·한도를 모델에 안내 |
| `assistant_presentation.projected_data/FIELD_LABELS/KEY_ORDER` | 새 도구 관찰 → 기간·단위·비교 기준·상한을 보존한 모델 문맥·인용. 공개 원장은 원문을 유지 |
| `test_assistant_numeric_boundaries/test_assistant_read_extensions` | 정상 한국어/명백한 금액, 안전한 오류 종류, 요약만 실패한 부분 brief, 새 도구 범위·실제 경로·모델 선택 회귀. 외부 접근·파일 생성 없음 |
| `assistant_core.tool_schemas` | 실제 요청·계획·인용 → 단계별 함수 schema. 짧은 질문은 requestQuote를 원문 enum으로 한정하고 긴 질문은 기존 부분 인용 계약 유지. 마지막 호출은 finish_answer만 제공 |
| `assistant_graph.agent_node/tools_node` | 남은 호출 수 → 최종 호출의 종료 전용 schema·state, 추가 업무 조회의 FINALIZATION_ONLY 거부. 미해결 요구도 유지. 현재 실행에서 설정된 유한 예산 유지·계획 자동 생성 없음 |
| `test_assistant_planning_budget` | 원문 인용 enum·긴 질문 계약·마지막 종료 전용·조회 차단 및 요구 보존 회귀. 실제 모델·DB·파일 없음 |
| `discovery_core.GoalValidationError.__init__/ambiguous_protection_request/validate_goal` | 목표 원문·모델 인용 → 단위·연도·보호 제안 검증. 명시적 감축 금지와 취소·조건부·축소 허용을 구분, 기존 확정·보장 주장 차단 유지. 실패는 원문 없는 고정 코드 |
| `discovery_graph.interpret_goal/GOAL_RULES` | 목표 제안 → 원문 인용 검증·MODEL 또는 명시적 TEMPLATE 대체. 여러 보호 범주는 같은 원문 문장을 인용하도록 안내. 검증 실패는 코드만 기록하며 보호 조건 직접 확인 안내 |
| `test_decision_goal_validation.goal_fixture/GoalValidationTests` | 합성 목표 대역 → 명시적 감축 금지·조건/취소/역방향 배제·명사형 확정 주장 거부·원문 없는 오류 코드 7개 회귀. 모델·DB·파일 접근 없음 |

- [프론트 검토·제출·이력](frontend-issue-contract.md)
- [AI 저장 경계·보고서 조회](../../ai/docs/development/ai-issue-contract.md)
- [기존 파서 함수](../../parser/docs/development/function-reference.md)
- [공개 API와 화면 연결·추가 구현](api-integration.md)
- [PrimeVue 구성·화면 전환·검증](frontend-primevue.md)
- [경영 의사결정 에이전트](pnl-decision-agent.md)

## 보고서 요청·표시·편집

정의 파일: `frontend/src/prototype/report-api.js`.

| 함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `manualReport(name)` | 이름 → title·metric_table을 갖는 schema_version=1 정의. 수치 결과를 만들지 않음 | `startManual`; 메모리만 사용 |
| `reportDefinition(definition)` | 이름·schema_version·블록 ID/종류/중복 검사 → JSON 깊은 복사. 오류 시 Error | 틀 열기·저장·AI 적용; 원본 변경 없음 |
| `reportRequest(api, action, input={})` | 작업별 DTO → JSON/Blob Promise. 잘못된 PDF·미지원 작업·HTTP 오류 전파 | 화면의 서버 요청 창구. RPT-01~16·페이지 이미지; 조회/저장은 action에 따름 |
| `proposalBlockKind(spec)` | AI 블록의 종류별 허용 필드·타입 검사 → kind. 수치 결과·SQL·잘못된 비교/차트 범위 거부 | `applyReportProposals`; 부작용 없음 |
| `applyReportProposals(definition, proposals)` | add/remove/move/style/column → 복사된 정의. 대상·ID·허용값 검사 | 사용자 확인·수동 블록 이동. 숫자 직접 변경·서버 저장 없음 |
| `reportRows(block)` | SQL 배열·RPT-11 객체 행·PDF 셀 행 → 머리 포함 행 배열 | 데이터/질문 미리보기·PNG 텍스트; 십진 문자열 보존 |
| `reportCell(cell)` | 값 또는 text/missing 셀 → 텍스트. null/missing은 데이터 없음 | 화면·PNG 텍스트; HTML 해석/단위 재계산 없음 |

정의 파일: `frontend/src/prototype/report-export.js`.

| 함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `reportLines(definition, result, base)` | 채운 결과·연월 → 정의 순서의 문자열. hide 병합 자리 제외, 빈 결과 오류 | `reportPng`; 계산·저장 없음 |
| `reportPng(definition, result, base)` | 표시 문자열 → PNG Blob Promise. 캔버스 실패·28,000px 초과 오류 | `exportPng`; 브라우저 메모리 캔버스만 생성 |

## 보고서 화면

정의 파일: `frontend/src/prototype/LiveReportPanel.vue`.

| 함수 | 호출·책임 | 반환·예외·부작용 |
| --- | --- | --- |
| `api(path, options={})` | store.api에 화면 AbortSignal 연결 | HTTP Promise·오류; 인증 요청 |
| `run(work)` | 모든 비동기 사용자 작업 직렬화 | 성공 여부; 오류를 화면에 표시; busy/error/notice 변경 |
| `loadTemplates(reset=false)`, `initialize()` | 템플릿 페이지와 기간·모든 지표·분류 초기화 | Promise<void>·HTTP 오류; 목록 변경 |
| `clearImages()` | 새 작업·unmount 시 object URL 해제 | void; 브라우저 메모리 해제 |
| `openDefinition(value, record=null)` | 정의 검증 후 결과·편집·저장 상태 초기화 | void·Error; 현재 작업 교체 |
| `loadTemplate(id)`, `startManual()` | 저장된 틀 조회 또는 기본 정의 생성 → openDefinition | Promise<void>/void·HTTP/정의 오류; 화면 변경 |
| `refreshJob()`, `uploadPdf(event)` | FileUpload의 files에서 PDF 선택 → 업로드·상태 조회 → 성공 정의와 마스킹 이미지 | Promise<void>; 실패는 run 처리; 선택 파일 UI 초기화·서버 작업 생성·인증 이미지 조회 |
| `invalidate()` | 구성·기간 변경 후 데이터·AI 제안 초기화 | void; 메모리만 변경 |
| `acknowledgeBlock(block)` | 확인 체크박스 → needs_review 해제 → invalidate | void; 확인 목록·화면 결과만 변경 |
| `changeMonth(month)` | Select 모델 값 → 기준 월·데이터·소명·질문 초기화 | void; 메모리만 변경 |
| `changePeriod(block, rule)`, `changeOffset(block, offset)` | 기간 Select·InputNumber → base/base_offset 규칙. 이동 값은 -24~24 정수 검사 | void; 잘못된 값은 화면 오류, 유효한 기간 변경 시 invalidate |
| `addBlock()`, `changeBlock(id, direction)` | 기본 지표/문장 블록 추가·이동·삭제 → invalidate | void·정의 오류; 숫자를 만들지 않음 |
| `changeYear()` | 기준 연도 기간 조회·소명/질문 결과 초기화 | Promise<void>·HTTP 오류 |
| `changeYearValue(year)` | InputNumber 모델 → 2000~9999 정수 검사 → run(changeYear) | Promise<boolean>; 잘못된 값은 요청 없이 안내, 유효하면 기준 연도 변경·조회 |
| `loadExplanations()`, `classify(item, categoryId)` | 비교 기준의 승인 소명 조회·분류 저장 후 재조회 | Promise<void>·HTTP 오류; categoryId만 본문, comparison은 query |
| `fill()` | 현재 정의·기준 월을 RPT-10으로 조회 | Promise<void>·HTTP/정의 오류; 서버값 표시·추론된 표 spec 유지 |
| `ask()`, `clarifyQuestion(option)` | RPT-11 질의 또는 기존 질문에 추가 조건 반영 | Promise<void>/void·HTTP 오류; 질문 변경 시 지난 SQL 결과 무효화 |
| `blockTitle(block)` | 서버가 기간을 치환한 제목 우선 선택 | 문자열; 부작용 없음 |
| `registerMetric()`, `addMetric(id)` | 확인한 SQL 등록 → metricId 참조 블록 추가 | Promise<void>/void·HTTP/SQL 오류; 지표 사전 저장·정의 변경 |
| `requestEdit()` | 현재 정의와 기준 월을 RPT-15로 전달 | Promise<void>·HTTP 오류; 적용 전 제안 보관 |
| `acceptEdit()`, `undoEdit()` | 제안 시점 정의 확인 → 패치 적용·재조회 / 마지막 패치 복원 | Promise<void>/void·오래된 제안/HTTP 오류; 메모리 변경 |
| `saveTemplate()` | 신규 틀 또는 expectedVersion을 지정한 다음 버전 저장 | Promise<void>·HTTP/버전 충돌; 서버 버전 저장 |
| `exportExcel()` | 저장된 틀 ID·버전·기준 월로 RPT-16 호출 | Promise<void>·미저장/HTTP 오류; 사용자 브라우저 다운로드 |
| `exportPng()` | reportPng → saveFile | Promise<void>·캔버스 오류; 사용자 브라우저 다운로드 |
| `printReport()` | report-preview에 인쇄 스타일 적용 → window.print | void·브라우저 오류; 대화상자, 종료 시 스타일 해제 |
| `blockStyle(block)` | family·8~40pt·bold → 표시 스타일 | 객체; 부작용 없음 |

작업 중 PrimeVue 입력·실행 버튼을 비활성화하고 화면을 떠나면 요청을 취소한다. 저장과 사용자 다운로드는
제품 기능이며, 개발 검증에서 해당 함수를 실행해 파일을 생성하지 않는다.

## PrimeVue 설치·메뉴·전역 안내

| 정의 파일·함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `prototype/primevue.js::installPrimeVue(app)` | 마운트 전 Vue 앱 → 같은 앱. 플러그인 설치 오류 전파 | `prototype/main.js`; Aura 기반 blue preset·한국어 locale·ToastService 등록. CSS 레이어는 legacy → primevue → app |
| `PrototypeApp.vue::selectMenu(item)` / `itemSelected(item)` / `menuSelected(id)` | 메뉴·조직 작업공간 → 이동 또는 활성 여부 | Menu item 슬롯; selectMenu만 활성 조직·라우트 변경, 나머지는 읽기 전용 |
| `navigate(id)` / `focusMain()` | 라우트 이름 / 없음 → void | 메뉴·화면 이벤트 / 건너뛰기 링크; 경로 또는 DOM 초점 변경 |
| `localSignIn(account)` / `loadLocalCode(response)` | 로컬 계정·발급 응답 → Promise<void> | 개발 로그인; 실제 인증 HTTP 호출·표시 상태 변경. 개발 환경에서만 실행 |
| `requestCode()` / `resendCode()` / `changeEmail()` | 현재 인증 입력 → Promise<void> 또는 void | 로그인 폼; 코드 요청·대기시간 확인·단계 초기화, 오류는 화면 안내 |
| `signIn()` / `logout()` | 현재 인증 상태 → Promise<void> | 로그인 폼 / 확인 Dialog; 서버 로그인·로그아웃·권한별 이동. 로그아웃 성공 시 Dialog 닫기 |
| `FeedbackToast.vue::showFeedback(current)` | store 알림 또는 null → void | store.toast watch; feedback 그룹 교체. 오류는 닫기 전까지, 일반 안내는 7초 표시 |
| `dismissFeedback(event)` | close/life-end 이벤트 → void | Toast; 이벤트 sourceId와 일치하는 store 알림만 해제 |

위 표에서 `prototype/`는 `frontend/src/prototype/`를 뜻한다. 메뉴·인증·알림의 상세
예외 처리와 부작용은 각 SFC의 JSDoc에 기록한다.

## 홈·연간 관리·알림 표시

정의 파일은 `frontend/src/prototype/LiveHomePanel.vue`와 `LiveManagementPanels.vue`다.

| 파일·함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| Home `buildFinancialRows()` / `financialRowClass(row)` | 손익 응답 → 이익률을 포함한 행 / 강조 클래스 | financialRows computed / DataTable rowClass. 원문 금액·원본 응답 변경 없음 |
| Home `buildWaterfallChart()` / `buildDriverChart()` | 서버 손익·원인 목록 → labels·datasets | 두 computed → Chart. Number 변환은 기하 좌표에만 적용 |
| Home `chartTick(value)` | Chart.js 축 좌표 → 억원 눈금(최대 소수 6자리) | 축 ticks callback. 업무 금액 표시·계산에 사용하지 않음 |
| Home `waterfallTooltip(context)` / `driverTooltip(context)` | dataIndex → 서버 원문 금액 표시 | tooltip callback. 부동소수점 좌표를 금액으로 다시 사용하지 않음 |
| Management `validYear(value)` | 입력 → 2000~9999 정수 여부 | load/send/loadArchive. null·문자열·소수는 유효 연도로 처리하지 않음 |
| Management `load()` / `send()` / `loadArchive()` | 현재 화면·선택·유효 연도 → Promise<void> | watch / 요청 폼 / 조직·월 선택. 기존 API 조회·요청 수행, 오류 안내와 이전 응답 차단 유지 |
| Management `changeArchiveYear(value)` | InputNumber의 숫자/null → Promise<void> | update:modelValue → loadArchive. 기준 연도 변경·읽기 조회 |
| Management `annualExpansion()` / `annualRowClass(target)` / `versionRowClass(version)` | 펼친 조직·선택 버전 → 확장 사전 / 강조 클래스 | computed·DataTable. ID를 숫자로 변환하지 않음 |
| Management `flattenArchiveChanges()` | 날짜별 변경 이력 → changedAt을 추가한 복사 행 | archiveChanges computed → DataTable. 원본 소명·항목 보존 |
| `buildChangeMap()` (`lib/workbook-changes.js`) | 검토 목록(answerCell·sourceCell) + 항목 상세 + 변경 이력 → 칸별 변경 정보 | 아카이브 버전 엑셀 보기(acceptedOnly: 최신 소명 수락 항목만)(`SubmissionWorkbookViewer`)에서 답안지 칸은 빨간색·사유, 세부 원천 칸은 근거로 표시 |
| `matchUnit()` (`lib/workbook-changes.js`) | 서버 금액(원) + 엑셀 칸 숫자 → 그 칸 단위(원·천원·백만원·억원) | 엑셀 보기 말풍선 금액을 시트 단위(답안지 억원·세부 천원)로 표시 |
| Management `bulkAccept()` | 확인한 대기 조직 → Promise<void> | Dialog 수락 버튼. Dialog 닫기·제출본 재조회·순차 승인·결과별 안내 |

`LiveNotifications.vue`는 기존 조회·읽음 처리 함수를 유지하며 필터를 Button·Checkbox,
알림을 Card·Tag로 표시한다. 도달하지 않는 Management의 옛 보고서 placeholder와
`hideNumbers` 상태는 제거했으며 보고서 메뉴는 `LiveReportPanel`을 사용한다.

## 월간 계층·버전 비교

| 정의 파일·함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `prototype/monthly-view-model.js::buildGapTree(items, level=0, path=[])` | 검토 항목 → 대·중·소 TreeNode와 원본 leaf | LiveGapTable computed. 재귀 분류·exact-money.sum 합계, ID/stateToken·null 보존, 원본 변경 없음 |
| `canSelectGapItem(row, editable)` | 항목·편집 허용 → boolean | LiveGapTable.selectable. 검토 필요/검토 완료만 선택 가능 |
| `groupVersionRows(rows)` | 원천 셀 행 → 시트별 연속 행 | LiveReviewDetail.sourceRows. 셀·버전 금액 배열은 보존 |
| `LiveGapTable.vue::money(value)` / `rate(row)` / `delta(row)` | 원문 금액 → 단위·차이율·부호 표시 | TreeTable 셀. formatMoney·percent·subtract 사용 |
| `selectable(row)` / `severity(status)` / `expandGroups(nodes)` | 업무 항목·상태·트리 → 선택 여부·Tag 색상·void | Checkbox·Tag / 결과 watch. expandGroups만 expandedKeys 변경 |
| `MonthlyPanel.vue::signed(value, displayUnit)` | 차액 문자열 → 부호·표시 단위 | DataTable 셀; 정확한 비교·표시, 부작용 없음 |
| `openCalculatorDetail(item)` / `toggleOrganization(org)` | 항목·조직 → void | 상세 버튼 / 조직 행. 원래 화면을 보존해 이동, 조직 행 확장·최신 제출본 조회 |
| `selectRecipients(checked)` / `downloadMonthlySubmission(org)` | Checkbox boolean / 조직 → void 또는 Promise<boolean> | 요청 대상 전체 선택 / 파일 버튼. 선택 ID 목록 변경 또는 기존 제출 파일 다운로드 |
| `excludeSelected()` | 선택 항목·제외 사유 → Promise<void> | 제외 버튼 → store.excludeItems. 성공 후 선택·사유 초기화, 실패 시 입력을 유지하고 화면 안내 |
| `LiveReviewDetail.vue::state(value)` / `verdict(value)` / `date(value)` / `signed(value)` | 서버 상태·시각·금액 → 표시 문자열 | 표·Panel·상세 요약. 서울 시각·원문 금액 보존 |
| `loadDetail(id)` | reviewItem ID → void | id watch → store.openDetail. 이전 상세·근거·버전·메모 초기화, 조회 오류 표시 |
| `downloadAttachment(file)` / `decideExplanation(decision)` | 첨부 DTO / ACCEPT·REQUEST_AGAIN → Promise<boolean> | 버튼 → store.run. 권한이 있는 파일 다운로드 또는 소명 결정·상세 재조회 |

기존 월간 계산·제출 승인·소명 요청 API는 유지한다. TreeTable의 전체 선택은 선택 가능한
leaf ID만 사용하고, 제출본이 승인됐거나 처리 중이면 선택을 막는다. 분류 합계와 차액은
십진 문자열 연산이며 PrimeVue의 숫자 정렬·합계로 바꾸지 않는다.

## 조직 파일 선택·제출·소명

| 정의 파일·함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `lib/org-upload.js::singleFileSelection(event, extension, maxBytes, message)` | FileUpload 이벤트·형식·한도 → file/error | 두 공개 선택 함수. originalEvent의 다중 선택도 거부; 파일 읽기·업로드 없음 |
| `submissionFileSelection(event)` / `evidenceFileSelection(event)` | 파일 선택 → file/error | LiveOrgPanel / CurrentSubmissionReviews. 제출 XLSX/XLSB 20MiB와 소명 PDF/XLSX/PNG/JPEG 16MiB 구분 |
| `LiveOrgPanel.vue::chooseFile(event)` / `clearFile()` | 선택 이벤트 / 없음 → void | FileUpload select/clear. 파일·오류 상태만 변경 |
| `statusSeverity(value)` / `date(value)` / `toggleHistory(id)` / `closePreview(visible)` | 상태·시각·ID·Dialog 모델 → 표시값 또는 void | Tag·DataTable·Dialog. 펼침/미리보기 상태만 변경; 처리 중 확인창 닫기 방지 |
| `resetHistory()` / `open(item)` / `reload()` | 현재 필터 / 요청 DTO / 없음 → void 또는 Promise<void> | 필터 초기화·요청 열기·상태 새로고침. 활성 요청·화면 변경 또는 서버 최신 토큰 조회 |
| `upload()` / `validate()` / `confirm()` / `submit()` / `template()` | 현재 선택·제출 상태 → Promise<void> | 검증 시작·검증·미리보기·확정·양식 버튼. 기존 요청/상태토큰 계약과 사용자 다운로드 유지 |
| `CurrentSubmissionReviews.vue::chooseAttachment(event)` / `clearAttachment()` / `attach()` | 파일 선택 / 없음 → void 또는 Promise<void> | FileUpload·첨부하기 버튼. 선택만으로 전송하지 않으며 첨부 시 token·Idempotency-Key 유지 |
| `load()` / `select(id)` / `command(action)` / `download(item)` / `dispose()` | 현재 제출·reviewItem·명령·첨부 → Promise<void> 또는 void | 조회·저장/검토·파일 버튼·unmount. HTTP 취소·세대 번호·권한 검사 유지 |
| `CurrentSubmissionHistory.vue::load(id)` / `download()` / `eventLabel(event)` / `dispose()` | 제출 ID·처리 이벤트 → Promise<void>·문자열·void | 확장 행. HIST-02 조회·원본 다운로드·이벤트 표시·요청 취소; 다운로드 시점 파일명·signal 보존 |

`lib/`와 컴포넌트 이름은 `frontend/src/` 아래 경로다. 제출 파일은 선택 후 **검증 시작**,
소명 근거 파일은 선택 후 **첨부하기**를 눌러 전송한다. 보고서 PDF 선택·분석은 기존처럼
선택 이벤트에서 분석 작업을 요청하는 별도 흐름이다.

## 보고서 표·차트 어댑터

| 정의 파일·함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `lib/report-display.js::reportTableModel(data)` | PDF/SQL 결과 → headers·rows·width | ReportDataTable computed. header_rows·hdr·hide와 colspan/rowspan 좌표·원문 값 보존 |
| `reportBodyCell(row, column)` | 원본 cells·열 좌표 → colspan/rowSpan/style | Column pass-through. hide는 display:none, 원본 좌표 보존. rowSpan 표기로 PrimeVue의 소문자 rowspan=null 덮어쓰기 방지 |
| `reportChartModel(block)` | chart_type·name/won/text → type·labels·values·rows | ReportChart computed. bar/line/donut/waterfall 좌표만 Number, 누락값은 null 유지 |
| `components/ReportDataTable.vue::columnPassThrough(column)` | 열 좌표 → bodyCell callback 설정 | Column. 현재 parent.props.rowData와 원 열 좌표를 reportBodyCell에 전달 |
| `components/ReportChart.vue::exactTooltip(context)` | Chart.js dataIndex → 원문 text | tooltip callback. 표에도 원문 text 표시; 기하 좌표를 업무 금액으로 사용하지 않음 |

두 어댑터는 서버를 호출하거나 파일을 만들지 않는다. 차트 waterfall은 서버가 전달한
부호 있는 증감 행을 누적하는 표시 모델이며 새 업무 손익을 계산하거나 저장하지 않는다.

## 회귀 검증

`frontend/src/prototype/report-api.test.js`는 인증 요청을 메모리 대역으로 검사하고
실제 서버·PDF·캔버스를 만들지 않는다. 분류 query, 저장 버전 충돌 조건, 파일 검증,
십진 문자열과 누락값, AI 패치의 안정된 ID·숫자/SQL 금지, PNG 텍스트·병합 셀을 확인한다.

## 경영 의사결정 에이전트 계산·의사결정서

공개 호출은 `LiveDecisionAgentPanel → decisionRequest → DecisionAgentController →
DecisionAgentService`로 연결된다. 수치는 Spring에서만 계산하고, 설명 요청은
`DecisionNarrativeService → /v1/decision-agent/compose → compose_analysis`로 전달한다.
아래 표와 각 정의의 한국어 Args/Returns/Raises/Side Effects를 함께 본다.

| 백엔드 정의 (`domain/decisionagent/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `controller/DecisionAgentController.baselines/list/get` | 현재 PLANNER의 기준·목록·분석 조회 → service. DB 읽기, 권한/입력/미소유 오류 |
| `create/candidates/run` | 인증 사용자·Idempotency-Key·검증 DTO → IdempotentCommandExecutor → service. 변경과 성공 응답을 같은 트랜잭션으로 기록 |
| `service/DecisionAgentService.baselines/list/get` | 역할 확인 후 loader/store 호출. 타인 분석은 404 |
| `create` | 목표·보호 범주 검증 → baseline.load → store.create. 기준을 복사한 DRAFT revision 1 생성 |
| `candidates` | current → calculator.validate → changed → store.update. 후보 전체 교체, result/narrative 무효화 |
| `run` | current → calculator.calculate → narratives.compose → changed → store.update. 계산 완료 상태 저장 및 내부 AI 요청 |
| `current/changed` | 소유 분석 행 잠금·revision 비교 / 불변 기준을 보존한 다음 상태 구성. 409 또는 다음 revision |
| `service/DecisionBaselineLoader.list/load` | 연도 목록 / 실제 master_source의 제출·조직·12개월 직접 재무 행 확인 후 Snapshot. 누락을 0으로 채우지 않음. DB 읽기 |
| `service/DecisionScenarioCalculator.amount/validate` | 원 단위 문자열 및 후보 의미 검증 → BigDecimal/void. 소수 6자리·양수 목표·근거·조직 오류 거부 |
| `calculate` | snapshot·목표·보호 범주·후보 → 검토/가정 효과·잔여 Gap·제외 사유. 메모리 정밀 계산만 수행 |
| `decimal/gap/invalid` | 지수 없는 문자열 / 음수가 아닌 부족액 / INVALID_REQUEST 구성. 부작용 없음 |
| `service/DecisionAnalysisStore.list/get` | ownerId를 모든 WHERE에 적용. 목록 / JSON 복원 상태, 수정 시 행 잠금 |
| `create/update` | 기준과 상태 생성 / ownerId·expectedRevision으로 가변 상태만 갱신. DB 생성·변경 |
| `encode/decode` | Jackson 직렬화/복원. 변환 실패는 IllegalStateException |
| `service/DecisionNarrativeService.compose/validTexts/fallback` | 계산 결과 전달·설명 계약 검사·장애 시 TEMPLATE 구성. compose만 내부 HTTP 사용. 결과 수치는 변경하지 않음 |

정의 디렉터리는 `backend/src/main/java/io/skala/backend/` 기준이다.
`DecisionAgentDtos` record와 enum은 공개·내부 계약을 정의하며 생성 부작용이 없다.
Flyway `V20261126_0900__decision_agent_analysis.sql`은 분석 테이블과 불변 기준 trigger를
추가한다. 스키마가 배포되기 전에는 새 API를 사용할 수 없다.

| 통합 테스트 정의 (`backend/src/test/java/io/skala/backend/domain/decisionagent/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `DecisionAgentIntegrationTest.setUp` | 요청·대상 조직 등록 → 승인 제출본·master_source → 서로 다른 원천 행의 12개월 기준 생성. `TEST_DB_URL`이 설정된 테스트 DB와 메모리 세션만 변경하며 파일은 만들지 않음 |
| `DecisionAgentIntegrationTest.values` | 계정·월별 원 금액·중복 없는 양수 원천 행 번호 → 재무 행 ID. 같은 제출본·시트의 원천 행 유일성을 지키며 테스트 DB에 12개월 실적·추정 생성; 중복 행이나 DB 오류는 실패로 전파 |

| AI 정의 (`ai/app/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `api/contract.read_decision_request` | 인증된 Request stream → 엄격한 DecisionComposeRequest. 실제 본문 256KiB 초과 413, 계약 오류 422. 메모리 읽기 |
| `decision_agent_compose` | 검증 DTO → threadpool의 compose_analysis → narrative. 연결 오류 422 |
| `decision_agent/models.py` | StrictStr 금액·ID, StrictBool 표시, StrictInt 월 등 DTO와 필드 상한. 입력 금액과 최대 14자리 소수 계산 결과를 구분 |
| `core.validate_context` | 기준/목표 값·후보/효과/조직 연결·시간대 검사. 불일치 ValueError, 재계산·조회 없음 |
| `core.build_catalog/validate_selection/render_narrative` | 고정 결과의 허용 요약·안건 사전 → 모델 선택 ID 검증 → 원문 수치에 연결된 설명. 임의 본문·누락 안건 거부 |
| `graph.append_step` | 기존 상태에 실제 수행 단계를 추가한 복사 목록. 메모리만 사용 |
| `graph.context_node/evidence_node` | 입력 연결 확인 / 입력된 근거 상태·제외 사유를 허용 문장 사전으로 정리. 증빙 외부 조회 없음 |
| `graph.model_selection/narrative_node` | 설정·호출 한도 확인 후 허용 ID 선택을 최대 1회 요청. 실패·미설정·계약 위반은 TEMPLATE, 사용량은 메모리 기록 |
| `graph.decision_node/response_node` | 안건 누락 재확인 / 최종 narrative. 실제 발송·승인 없음 |
| `graph.build_graph/compose_analysis` | 다섯 단계 그래프 컴파일 / 한 요청의 타입·연결 검증과 그래프 실행. 체크포인터·DB·파일 없이 요청별 메모리 사용 |

| 프론트 정의 (`frontend/src/prototype/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `decision-agent-api.exclusionText` | 제외 코드 목록 → 한국어 사유. 알 수 없는 값은 사유 확인 필요로 안내 |
| `decimalText/eokToWon/wonToEok` | 십진 문자열 정규화·소수점 이동. Number 변환·반올림 없이 원/억원 변환, 범위 오류는 Error |
| `emptyCandidate/candidateDraft/candidatePayload/analysisPayload` | 빈 후보·서버 후보 → 편집 복사 / 검증된 후보·목표 요청. 실제 후보 금액·조직은 사용자가 입력 |
| `decisionRequest` | 작업명과 DTO → 6개 공개 operation의 인증 요청. 조회·생성·저장·실행에 따른 서버 부작용 |
| `LiveDecisionAgentPanel.hasChanges/currentResult` | 편집 지문·저장 응답 → dirty·표시 가능한 결과. 미저장 편집 시 과거 결과 숨김 |
| `remainingMonths/effectRows(findCandidate)/progressSteps/analysisOptions` | 고정 월·서버 효과·저장 상태 → 선택지·후보 연결 행·실제 진행 단계·분석 목록. 계산 결과 변경 없음 |
| `constraintText/money/organizationName` | 보호 범주·정밀 금액·조직 ID → 사용자 표시. 숫자는 문자열로 보존 |
| `api/run` | 화면 AbortSignal 연결 / 직렬 실행·오류 표시. HTTP 요청 및 busy 상태 변경 |
| `acceptAnalysis(matchesAnalysis)` | 서버 응답 → 현재 분석·편집 후보·저장 지문·목록 갱신 |
| `readBaselines/refreshBaselines/readInitialData/initialize` | 기준·분석 목록 읽기. 부분 실패 안내와 마스터 부재를 구분 |
| `switchAnalysis/confirmDiscard/discardChanges` | 미저장 전환 확인 / 확인한 전환 수행 / 마지막 저장 후보 복원. 서버 변경 없음 |
| `createWork/createAnalysis/requestCreate` | 목표 검증·새 분석 생성 → 서버 응답 적용. 미저장 후보가 있으면 확인 후 전환 |
| `loadWork/loadAnalysis/requestLoad` | 선택 ID → 저장 분석 조회·적용. 후보 변경 유실 전 확인 |
| `addCandidate/removeCandidate/saveWork/saveCandidates` | 후보 편집 / 최신 revision 조건으로 후보 전체 저장. 저장 시 이전 계산 무효화 |
| `calculateWork/calculate` | dirty면 먼저 저장 → 저장 응답 revision으로 run → 의사결정서 표시 |
| `guardNavigation/warnBeforeUnload/mountPanel/disposePanel` | 미저장·실행 중 이탈 안내 / router.beforeEach·beforeunload 등록·해제와 요청 취소. RouterView 밖 패널 구조에 맞춰 전역 guard를 수명 동안만 등록 |
| `PrototypeApp.loadDecisionAgentPanel` | 메뉴 진입 시 새 패널 동적 import. 기존 역할별 route guard 유지 |

신규 검증은 `backend/.../decisionagent/*Test.java`, `ai/tests/test_decision_agent*.py`,
`frontend/src/prototype/decision-agent-api.test.js`에 있다. 테스트 생성과 실제 실행 여부는
[에이전트 개발 문서의 검증 기록](pnl-decision-agent.md)에서 구분한다.

## 고정 근거 탐색과 자연어 목표 제안 — AI

목표 제안은 `POST /v1/decision-agent/interpret-goal → interpret_goal`로 호출한다.
근거 탐색은 `POST /v1/decision-agent/discover → discover_analysis → DISCOVERY_GRAPH`로
이어지며, 고정 목록에서 읽을 근거를 선택한 뒤 Spring의
`POST /internal/decision-agent/evidence/read`를 한 번 호출한다. AI는 DB를 직접 조회하지 않는다.
목표와 후보는 사용자 확인용이며 자동 저장·추진 승인·계산 반영을 하지 않는다.

| AI 정의 (`ai/app/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `api/contract.read_agent_payload` | 내부 인증된 Request·요청 DTO → 메모리 stream 읽기·Pydantic 검증. 실제 본문 256KiB 초과 413, JSON·필드 오류 422. 본문·토큰 로그 없음 |
| `read_goal_request/read_discovery_request` | Request → 위 reader의 GoalInterpretRequest / DiscoveryRequest. 사용자 지정 URL·알 수 없는 필드 거부 |
| `decision_agent_interpret_goal` | 검증 요청 → threadpool의 interpret_goal → `{mode, goalProposal}`. 의미 오류 422, 모델 최대 한 번 |
| `decision_agent_discover` | 검증 요청 → threadpool의 discover_analysis → `{mode, goalProposal, hypotheses, limitations, steps}`. 연결 오류 422 |
| `decision_agent/discovery_models.py` | 목표·인용·근거 목록·읽기 응답·가설 DTO. ID·금액은 문자열, 제안은 확인 필수. 가설 효과 금액·반영 월은 null만 허용 |
| `discovery_core.money_values` | 원문 금액·통화 단위 → 정확한 원 단위 문자열. 부호·지수 표기·지원 범위 밖 값은 추출하지 않음. 업무 효과 계산 없음 |
| `fallback_goal` | 원문·선택 연도·기존 보호 범주 → 보수적 기본 목표 제안. 복수 금액·취소 표현·다른 지표는 자동 목표 확정을 보류하고 보호 조건은 키워드로 추가하지 않음 |
| `validate_goal` | 모델 목표·원문·선택 연도 → 인용과 단위가 일치하는 확인용 목표. 원문 없는 숫자·연도·인용은 ValueError. 보호 부정·예외는 자동 제안에서 제외 |
| `validate_discovery_context` | 스냅샷·허용 목록 → 조직·ID 중복·기준일 연결 검사. 불일치 ValueError, 외부 조회 없음 |
| `default_references/validate_references` | 허용 목록 → 손익·승인 소명 기본 선택 / 모델 선택 ID 검사. 최대 20개, 목록 밖 ID·중복·의미 없는 빈 조회 거부 |
| `validate_read_result` | 읽기 응답·분석·요청 ID → 분석 ID·revision·근거 집합·kind·조직·label 대조. 응답 순서와 무관하게 같은 집합인지 검사 |
| `fallback_hypotheses` | 실제 읽은 근거 → 조직별 최대 다섯 개 기본 확인 질문. 원문을 인용하며 개선액·실현 시점을 추정하지 않음 |
| `validate_discovery_proposal` | 모델 목표·가설·읽힌 자료 → 인용·참조·조직 검증. 본문 숫자·효과 확정 주장·새 금액 필드 거부. 보호 범주 가설에는 제약 영향 확인 질문 추가 |
| `discovery_tools.read_evidence` | 분석·revision·허용 ref·설정 → 고정 내부 URL의 읽기 POST → 대조된 근거. 공유 내부 토큰과 단기 capability 사용. 15초·응답512KiB 제한, 리디렉션·환경 프록시·증빙 URL 접근 없음 |
| `discovery_graph.step` | 실행 상태 → 실제 수행 내용·상태를 추가한 새 단계 목록. 메모리만 사용 |
| `call_model` | 허용된 원문 자료·설정 → 공통 llm.ask_json JSON 또는 기본 처리 사유. 키·일일 한도 확인, 호출별 최대 20초·재시도 없음, 사용량 메타데이터만 기록 |
| `discovery_context_node/reference_plan_node` | 고정 연결 검사 → 허용 ref 선택. 조회 계획 모델 최대 한 번, 실패 시 기본 선택. 일부 자료만 선택하면 범위 한계 표시 |
| `evidence_read_node` | 선택 ref·닫힌 문맥의 reader → 읽기 Tool 한 번·응답 재검증. 실패는 FAILED 단계와 빈 근거로 표시하고 오류 원문은 숨김 |
| `hypothesis_node` | 읽힌 자료·원문 → 모델 목표·가설 제안 최대 한 번 → 인용·숫자 검증. 실패 시 실제 근거의 기본 질문, 근거 없으면 빈 가설. 자료별 본문 앞 2000자만 모델에 제공하며 잘림을 설명 |
| `discovery_response_node` | 검증된 제안 → 독립 탐색 응답. 효과 금액·반영 월 null, needsConfirmation=true 유지 |
| `build_discovery_graph/discover_analysis/reader` | 다섯 단계 그래프 구성 / 요청 검증·실행 / capability를 닫힌 문맥에만 보관한 내부 읽기. 토큰은 그래프 상태·모델·응답에서 제외. DB·파일·체크포인터 없음 |
| `interpret_goal` | prompt·year → 원문 단위를 대조한 `{mode, goalProposal}`. 모델 최대 한 번, 기본 처리 사유는 uncertainties. Tool·DB 접근 없음 |

`ai/tests/test_decision_discovery.py`의 합성 fixture, 순수 검증, 실제 LangGraph,
httpx 전송 대역, 실제 FastAPI 라우터 검증이 위 경계를 확인한다. 외부 모델과 DB를
호출하지 않으며 모델 없는 경로에서도 근거 읽기를 거친 뒤에만 후보 질문을 만든다.

## 고정 근거 조사와 조직 워크플로 — backend

정의 경로는 `backend/src/main/java/io/skala/backend/` 기준이다. 각 메서드의 한국어
Args/Returns/Raises/Side Effects와 [상세 API 계약](../api/decision-workflow.yaml)을 함께 본다.
조사·요청은 기존 제출/소명 알림과 별도 테이블을 사용한다. AI는 읽기 권한만 받고,
조직 요청 발행·회신·검토·외부 결정 기록·후속 진행은 인증된 사용자의 Spring API 명령으로 처리한다.

| 조사 정의 (`domain/decisionagent/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `controller/DecisionResearchController.goal/get/discover` | PLANNER·목표 또는 분석 ID/revision → service. goal은 헤더 없는 읽기 전용 해석으로 멱등·업무 DB 저장 없음, 기존 Idempotency-Key는 무시. discover만 멱등 실행. get은 미조사 204. 입력 검증과 역할 검사를 거친 뒤 service에 위임 |
| `DecisionResearchController.read` | 내부 토큰 + 단기 capability + 분석/revision/refIds → ai.acceptsToken → evidence.read. 권한 오류 403, DB·상태 변경 없음 |
| `service/DecisionDiscoveryService.interpretGoal` | PLANNER·prompt/year → ReportAiClient.post(내부 interpret-goal) → validGoal → 미확인 목표. 실패 시 null 목표와 확인 안내. AI HTTP와 메모리 검증만 수행하며 분석·연구·멱등 저장소와 DB 트랜잭션을 사용하지 않음 |
| `get/findHypothesis` | 소유 분석 확인 → research.find → 저장된 Research 또는 선택 Hypothesis. 미존재 404, DB 읽기 |
| `discover` | 분석 행 잠금·revision 대조 → research.capture → evidenceTool.grant → 내부 discover → validated 또는 fallback → research.save, finally revoke. 고정 근거와 마지막 가설 DB 저장; Analysis.revision은 유지 |
| `validated` | AI 제안 + 허용 근거 → 목표·인용·참조·조직·null 금액 검사 후 서버 가설 ID 부여. 부적합 응답은 IllegalArgumentException. UUID 생성만 수행 |
| `fallback` | 실제 고정 근거 → 조직별 확인 질문 최대 12개. 금액/시점 null, 근거 없는 개선 효과를 생성하지 않음. UUID 생성 |
| `validGoal/text/texts` | 제안의 양수 목표·연도·보호 범주·확인 플래그와 문장 배열 상한 → boolean. 부작용 없음 |
| `service/DecisionResearchStore.find` | 분석 ID → 저장된 근거·가설 복원 또는 null. DB 읽기 |
| `capture/assertSameAmounts` | 최초 조사 시 기존 baseline 재조회 → 제출 ID/조직/원 단위 금액 대조 → loadEvidence → 불변 근거 저장. 원천 변화는 409; 기존 조사는 재사용 |
| `loadEvidence` | 정확한 고정 제출본 → PNL 최대 100항목 + 수락 소명 최대 50개. PNL 계획은 동일 제출본의 12개월이 완전할 때만 비교. DB 읽기 |
| `save` | 고정 Research + 실행 분석 revision + 가설 → discovery/revision만 교체. 근거/capturedAt은 유지. DB 갱신 |
| `encode/decodeEvidence/decodeDiscovery` | JSON 직렬화/복원. 손상 시 IllegalStateException; 외부 부작용 없음 |
| `service/DecisionEvidenceTool.grant` | 분석/revision/복사 근거 → 3분 capability. 만료 항목 정리, 동시 상한 200, 프로세스 메모리 변경 |
| `read` | capability + 분석/revision/1~20개 고유 ref → 허용 근거만 반환. 만료·범위·중복 오류 403, DB 접근 없음 |
| `revoke` | 종료한 capability → 메모리 권한 삭제. null은 무시 |

`DecisionResearchControllerTest` 6개는 실제 MVC 입력 검증과 목표 해석 서비스에 AI 대역을 연결한다.
멱등 헤더 없는 호출, 기존 헤더 무시·응답 재생 없음, 원문·연도 검증, 기획자 역할과 인증 요구,
AI 실패 대안을 확인하고 모든 경우에 멱등 실행·분석·연구 저장소가 호출되지 않음을 검증한다.
실제 DB·모델·외부 네트워크를 사용하지 않는다.

| 워크플로 정의 (`domain/decisionworkflow/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `controller/DecisionWorkflowController.list/get/followupBaselines` | 현재 사용자·요청/선택 분석 ID → service 조회. 본인 소유 또는 ISSUED 이력이 있는 자기 조직 범위 |
| `create` | PLANNER·분석 ID·후보/가설 요청 → idempotency.execute → service.create → 201. 초안 DB 생성 |
| `issue/reply/review/decide/progress/cancel` | 명령 DTO → mutate → 대응 service. 역할별 변경 API이며 실제 외부 전송 없음 |
| `mutate` | 현재 역할 및 service.get의 조직/소유권 검사 → 멱등 실행. 이전 성공 키가 있어도 변경된 조직 권한을 우회하지 못함 |
| `service/DecisionWorkflowService.list/get/followupBaselines` | 역할 범위를 store에 적용. 후속 기준은 같은 연도·기준월 이후·해당 조직 master만 제시. DB 읽기 |
| `create` | 분석 잠금/revision 확인 → sourceCandidate 또는 discovery.findHypothesis 사본 → 조직 범위 확인 → store.create. 가설 요청의 candidateId는 서버 UUID, 금액 후보는 생성하지 않음 |
| `issue` | lockPlanner → DRAFT·원본 후보·미래 기한 확인 → REQUESTED 및 ISSUED 이벤트. 인앱 요청함 상태만 변경 |
| `reply` | ORG_MANAGER + 요청 잠금 → 상태/revision/조직 검사 → FEASIBLE 후보를 ASSUMPTION으로 정규화 → calculator.validate(localSnapshot) → REPLIED. NOT_FEASIBLE은 후보 없이 근거만 저장 |
| `review` | lockPlanner → 판정. ACCEPT는 policy.acceptedCandidate → analysisService.candidates로 추가/교체; REQUEST_CHANGES는 round 증가; REJECT는 removeLinkedCandidate. 요청 감사 이력 저장 |
| `decide` | ACCEPTED·두 revision 확인 → APPROVE는 policy.approvable 및 해당 후보 순효과 고정, DECLINE은 연결 후보 제거. 외부 결정자/증빙/기한 기록, 실제 임원 인증이나 결재 실행 없음 |
| `progress` | 자기 조직·APPROVED/IN_PROGRESS → 선택 후속 baseline.load → policy.followupOrganization → 담당 조직 연간 전망 차이 고정. 완료는 후속 master 필수이며 과제 인과 효과 확정이 아님 |
| `cancel` | 소유 분석·요청 잠금 → 허용 미완료 상태 확인 → 연결 후보 제거 및 CANCELLED 이력. 수정된 새 후보는 409로 보호 |
| `lockPlanner` | 소유 요청 참조 → 분석 행 → 요청 행 순서로 잠금, 요청/선택 분석 revision 대조. 403/404/409 |
| `save` | 기존 이력 + 이벤트 한 건 → 요청 revision+1 → store.update. 감사 이벤트 상한 500; DB 갱신 |
| `removeLinkedCandidate` | 현재 후보와 요청/수락 사본 대조 → 같은 후보만 제거. 이미 없으면 분석 유지, 새 편집이면 409. 제거 시 분석 revision 증가와 result/narrative 무효화 |
| `localSnapshot/positiveId` | 자기 조직만의 후보 검증 문맥 / 양의 후속 master ID. 외부 조회 없음, 잘못된 ID는 INVALID_REQUEST |
| `service/DecisionWorkflowPolicy.revision/state` | 버전·선행 상태 → 허용 여부. 불일치 409, 부작용 없음 |
| `unchangedSource/acceptedCandidate/approvable` | 원본 후보 일치 / 실현 가능·근거 회신의 REVIEWED 변환 / 최신 완료 계산에 동일 검토 후보가 포함됐는지 검사. 부적합 400/409 |
| `futureDeadline/followupOrganization/text` | 미래 시각 / 같은 연도 후속 월·담당 조직 / 입력 길이 검증. 부적합 400, 부작용 없음 |
| `service/DecisionWorkflowStore.list/get/scope` | 기획자는 owner_id, 조직은 organization_id와 ISSUED 이벤트 조건을 모든 조회/변경에 적용. 발행 전 취소 초안도 조직에 숨김 |
| `create/update` | 후보·가설별 진행 요청 중복 방지 / 예상 revision 조건 갱신. 상태 JSON·식별자·시각 DB 저장. 경쟁 변경 409 |
| `followupBaselines` | 권한 검증된 요청 → 같은 연도 후속월 master 목록. sourceCount는 해당 조직 원천 수 1, DB 읽기 |
| `encode/decode` | WorkItem JSON 직렬화/복원. 실패 시 IllegalStateException |

`DecisionResearchDtos`와 `DecisionWorkflowDtos`는 공개·내부 DTO이며 money/ID는 문자열이다.
`V20261126_1000__decision_agent_research.sql`은 최초 근거 고정 저장을,
`V20261126_1100__decision_workflow.sql::guard_decision_work_item`은 요청 원본 불변성과
revision 증가·이벤트 한 건 추가·기존 이벤트 보존을 강제한다. SQL 함수 입력은 NEW/OLD 행,
반환은 허용된 NEW이며 잘못된 갱신은 예외로 중단한다.

검증 소스는 `decisionagent/service/DecisionResearchTest` 및 `decisionworkflow/DecisionWorkflowServiceTest`,
`DecisionWorkflowPolicyTest`, `DecisionWorkflowAuthorizationTest`에 있다. 운영 DB는 조회만 허용되며
migration 적용·실제 DB 쓰기·실제 알림은 실행하지 않는다. 단위/mock/대역 검증은 실제 DB 통합
검증을 대신하지 않으며 실행 결과는 [개발 문서](pnl-decision-agent.md)에 구분해 기록한다.

## 목표 제안·조직 검토·추진 추적 — 프론트

정의 경로는 `frontend/src/prototype/` 기준이다. 모든 HTTP 호출은 기존 인증 클라이언트의
멱등 키·세션 검증을 거친다. 업무 금액은 원 단위 십진 문자열로 보내고, 억원 입력은
`decision-agent-api`의 문자열 변환만 사용한다. 최종 권한·상태·revision 검증과 계산은
Spring의 책임이며 프론트의 입력 검증으로 대신하지 않는다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `decision-workflow-api.workStateLabel/workStateSeverity` | 서버 상태 → 한국어 업무 상태·PrimeVue 색상. 부작용 없음 |
| `workDateText` | 서버 ISO 시각 → 한국 시간 YYYY-MM-DD HH:mm KST. 누락·잘못된 값을 구분하며 브라우저 현지 시간대에 영향받지 않음 |
| `dueAtKst` | YYYY-MM-DD → 한국 시간 해당 일 23:59:59의 ISO 시각. 없는 날짜·형식 오류는 Error, 부작용 없음 |
| `replyCandidateDraft` | WorkItem → 조직 회신 편집 복사. 가설 금액·반영 월은 빈 값, 후보·조직 ID는 서버 요청의 값으로 고정. 검토 완료 표시를 해제 |
| `workReplyPayload` | 요청·조직 회신 → expectedRevision과 후보/사유/근거. FEASIBLE은 정밀 금액·조직 범위 검사, NOT_FEASIBLE은 candidate=null. 회신만으로 REVIEWED가 되지 않음 |
| `workCreatePayload` | 분석·후보 또는 가설·요청 내용·기한 → expectedAnalysisRevision 및 단일 원천 요청 DTO. 필수 입력 오류, 부작용 없음 |
| `canApproveWork` | 분석·ACCEPTED 요청 → 현재 계산에 포함된 REVIEWED 효과 여부. 안내용 검사이며 최종 판단은 서버가 수행 |
| `workflowRequest` | 인증 함수·operation·DTO → goal/research/discover/items/create/item/followup/issue/reply/review/decision/progress/cancel 공개 API. ID 인코딩과 분석/업무 revision을 보존. 미지원 작업·HTTP 오류 |
| `DecisionGoalAssistant.inputs/invalidate` | 자연어·연도 변경 → 이전 제안·응답 세대 무효화. 로컬 상태만 변경 |
| `propose/applyProposal` | 원문·연도 → 목표 제안 조회 / 사용자가 확인한 제안을 apply 이벤트로 전달. 자동 분석 생성·목표 저장 없음 |
| `money/protectionLabels` | 원 금액·보호 범주 → 정밀 억원·한국어 표시. 부작용 없음 |
| `DecisionEvidenceWorkbench.analysisId/loadResearch/discover` | 분석 ID·revision → 저장 조사 조회 / 고정 손익·승인 소명 조사와 가설 요청. 세대 검사로 다른 분석의 늦은 응답 차단 |
| `selectHypothesis/organization/dispose` | 가설 → 요청 작성 이벤트 / 고정 조직명 표시 / 조회 세대 무효화. 선택으로 발송·금액 반영하지 않음 |
| `DecisionWorkflowPanel.analysisId/requestSource/money/publishItems` | 분석·선택 가설 감시 / 정밀 표시 / 현재 업무 목록과 조회 성공 여부를 보고서에 공유 |
| `acceptItem/run/loadItems/openItem` | 서버 업무 응답 적용 / 변경 요청 직렬화 / 분석별 목록·최신 업무 revision 조회. 오류 표시, 서버 조회·상태 변경 |
| `openCreate/chooseCandidate/createWork/createItem` | 선택 가설 또는 저장 후보 → 요청 초안 작성·검증·저장. 조직 전달은 별도 issue 확인 뒤 실행 |
| `openAction/actionWork/submitAction` | 사용자 확인 → issue/review/decision/cancel 요청. 각 업무 revision, 검토·결정·취소는 분석 revision도 전달. 성공 뒤 분석 재조회로 제거·편입된 후보와 계산 무효화 반영 |
| `dispose` | 컴포넌트 해제 → 늦은 목록 응답 무효화·부모 진행 상태 정리 |
| `DecisionReplyFields.months` | 요청의 고정 baseMonth·year → 잔여 월 선택지. 후보 효과 금액을 추정하거나 자동 채우지 않음 |
| `OrgImprovementPanel.inputSnapshot/hasChanges` | 회신·진척 입력 → 저장 상태와 비교할 지문·dirty. 미저장 입력 유실 방지 |
| `api/money/run` | 화면 AbortSignal이 있는 인증 요청 / 정밀 표시 / 직렬 실행·오류 안내 |
| `acceptItem/loadWork/refresh/openItem(read)` | 자기 조직 요청 목록·최신 단건·후속 기준 조회 → 저장 회신/진척 편집 폼. 조직 범위는 서버가 결정하며 사용자가 임의 지정하지 않음 |
| `discard/confirm/submitWork/submit` | 편집 되돌리기 / 확인 창 / 회신 또는 진척 저장. 완료는 후속 마스터 필수, 후보를 직접 승인·편입하지 않음 |
| `guard/beforeUnload/mount/dispose` | 미저장·실행 중 화면 이탈 검사 / router.beforeEach와 beforeunload 등록·해제 / 요청 취소. 메모리·DOM·HTTP 수명 관리 |
| `LiveDecisionAgentPanel.applyGoalProposal` | 사용자가 확인한 목표 제안 → 금액·제약·연도 폼 반영과 필요한 마스터 목록 갱신. 기존 분석은 변경하지 않음 |
| `prepareWorkRequest/setWorkflowBusy/setWorkflowItems/setWorkflowReady` | 가설 선택 → 조직 요청 탭 / 작업 중 중복 분석 변경 차단 / 업무 목록을 진행 단계·보고서에 연결 |
| `refreshCurrentAnalysis` | 업무 변경 성공 → 기존 result/narrative를 먼저 숨기고 최신 분석 조회·적용. 조회 실패에도 이전 계산 숫자를 계속 표시하지 않음 |
| `DecisionFinalReport.money/brief/organization/rows/protectionText/relevantItems/sourceReferences` | 저장 분석·동일 분석 업무 → 정밀 금액·한 장 문장 요약·과제 효과 연결·보호 조건·업무 행·상위 여섯 원천과 전체 건수. 숫자 재계산 없음 |
| `printReport/finishPrint` | 현재 보고서 DOM → 출력 전용 복제 DOM·브라우저 A4 인쇄 대화상자 / afterprint·오류·unmount 시 정리. 파일을 자동 저장하지 않음. 후보 3건·업무 2건을 넘으면 전체 건수와 상세 화면 위치 표시 |
| `PrototypeApp.loadOrgImprovementPanel` | org-improvements 진입 → 조직 개선 업무 화면 지연 로드. 기존 org-* 역할별 라우트 가드를 사용 |

호출은 `목표 입력 → DecisionGoalAssistant → 사용자 확인 → 분석 생성 →
DecisionEvidenceWorkbench → 가설 선택 → DecisionWorkflowPanel 초안·전달 →
OrgImprovementPanel 회신 → planner 근거 검토 → 분석 재조회 → 기존 시나리오 계산 →
추진 결정 기록 → 조직 실행 기록 → DecisionFinalReport` 순서다. 직접 입력한 후보도 같은
조직 확인 요청으로 연결할 수 있다. 추진 결정 당시 순효과와 후속 조직의 연간 전망 변화는
서로 다른 값으로 표시하며 후속 변화를 특정 과제의 실현 성과로 자동 확정하지 않는다.

`decision-workflow-api.test.js`는 합성 메모리 HTTP, 날짜·정밀 금액, 가설의 미정 효과,
회신 권한 경계, 업무/분석 revision 및 역할별 라우트 분리를 검증한다. 브라우저 통합 검증도
모든 `/api/**` 호출을 합성 응답으로 대체하며 운영 DB·실제 모델을 호출하지 않는다.

## 대화형 Agent — native Tool 호출과 조건부 루프

`POST /v1/decision-agent/assistant → run_assistant → ASSISTANT_GRAPH`는
`agent → tools → agent`를 조건부로 반복한다. 첫 `plan_analysis`에서 현재 질문의 확인 항목을
고정하고, 모델이 관찰에 따라 조회·상세 읽기 도구를 선택한다. `finish_answer`가 요구 항목별
해결 여부와 근거에 연결한 사실·해석·가설을 반환하면 구조화 `brief`를 검증해 종료한다.
기존 고정 단계 `discover`와 `compose`는 별도 기능으로 유지한다.
내부·공개 도구 계약은 [대화형 Agent 도구 계약](agent-tool-contract.md), 분석 설명과 요구 항목은
[근거 기반 대화 분석 계약](agent-analysis-contract.md)에 정의한다.

| 정의 (`ai/app/`) | 입력·출력·호출 관계와 부작용 |
| --- | --- |
| `services/llm.sdk_message` | LangChain system/user/assistant/tool 메시지 → SDK role·tool_call_id·native function 인자. 기존 이미지 content 보존, 미지원 역할 ValueError, 전송 없음 |
| `sdk_tool_calls` | SDK assistant 응답 → 정상 dict 인자와 invalid_tool_calls 분리. JSON 오류를 실행 가능한 호출로 바꾸지 않음 |
| `_SdkChatModel._llm_type/bind_tools` | 모델 종류 / 허용 function schema → native tool Runnable. 도구 선택·병렬 호출 옵션만 바인딩하며 네트워크 호출 없음 |
| `_SdkChatModel._generate` | 메시지·native 도구 옵션 → 동일 OpenAI SDK make_client 경로 한 번 → AIMessage·tool_calls·사용량·허용된 provider finish_reason 메타데이터. 모르는 종료 값은 제외하며 원문을 로그에 남기지 않음. 일반 ask_json의 response_format·이미지 전달 계약 보존 |
| `services/llm.ask_tools` | settings·대화·허용 schema → native AIMessage. json_mode 없이 일반 조회는 tool_choice=auto, plan/finish/repair 단일 제어 함수는 required·parallel_tool_calls=false를 전송하며 도구 자체는 실행하지 않음 |
| `api/contract.read_assistant_request` | 내부 인증된 Request → 기존 256KiB 제한 reader·AssistantRequest. history는 user/assistant 텍스트만, 오류 413/422 |
| `decision_agent_assistant` | 검증 DTO → threadpool run_assistant → 공개 대화 응답. 고정 context 오류 422 |
| `decision_agent/assistant_models.py` | 고정 context·최대 여덟 history·21개 업무 도구 인자·관찰·AnalysisPlan·GroundedFinding·RequirementResolution·GroundedFinish DTO. 요구 항목 최대 6개·설명 최대 8개·설명별 인용 ID 1~4개. FinishAnswer·FinishSelection은 기존 검증·호환 경로에 유지. 모델 인자에서 master·사용자·SQL·URL·새 후보 금액을 받지 않음 |
| `ReportTemplatesArguments/ReportPreviewArguments/ReportExportArguments` | 목록 limit 1~20(기본 10)·이전 nextCursor / 실제 조회한 templateId·정수 version·선택 blockId / 같은 실행의 previewObservationId만 허용하는 DTO. 잘못된 타입·추가 필드·범위는 ValidationError. 선행 관찰과의 일치 여부는 Spring에서 검증하며 정의·SQL·기간·URL·파일 바이트 입력 및 부작용 없음 |
| `ExplanationOverviewArguments` | 비교 enum(기본 ACTUAL_VS_PLAN)·선택 조직 ID·offset 0~10000·limit 1~20(기본 10) → 전사 소명 현황 인자. 잘못된 타입·범위는 ValidationError. 조직 필터는 상세에만 적용하고 합계 범위·대상 기간은 실제 응답에서 확인. 계산·쓰기 없음 |
| `contract.data` | 기준 base·저장 블록 → 기존 `fill_report`의 dataStatus·blocks와 실제 반환 version/base에서 확인한 `source={version,year,month}`. 출처 누락·잘못된 형식은 source=null이며 요청 연월로 보충하지 않음. 기존 블록 처리·조회 오류 전파; 보고서 읽기 경로만 호출하고 파일·DB 저장 없음 |
| `GoalPreviewArguments.positive_target` | 억 원 문자열 → 양수 여부 검증. 목표 연도 targetYear는 별도 필수 정수이며 명시 목표 연도를 기준 연도로 덮어쓰지 않도록 모델에 안내. 원 환산·목표 차이 계산과 기준 연도 일치 검증은 Spring에 위임. 자연어 기간의 의미 해석까지 보증하지 않으며 파일·DB 부작용 없음 |
| `assistant_core.tool_schemas` | DTO·현재 근거 ID·수락한 계획·수정 허용 문장 경로·간결 복구 여부 → 계획 전에는 로컬 plan_analysis만, 이후 읽기 도구와 finish_answer. 숫자 오류 문장 수정 중에는 repair_answer만 제공하며 path enum으로 오류 경로를 제한하고 updates의 최소·최대 개수를 허용 경로 수와 일치시킴. 출력 잘림 뒤에는 finish_answer만 제공하고 요약160자·설명140자·확인/불확실성100자와 설명 최대 max(4, 계획 수)≤6으로 축소하되 모든 계획 ID와 실제 인용 ID 유지. 계획·종료·수정은 strict_schema와 strict:true 사용. 설명·불확실성·미해결 질문은 모델이 작성하고 인용 원문 path·quote를 생성하지 않음 |
| `normalize_arguments/call_key` | 모델 이름·인자 → allowlist·엄격한 타입·상한·후보 중복 검사 / 정렬 JSON 캐시 키. 기본 limit은 drivers 5·승인 소명 50. 도구별 상한·페이지·기간 계약은 아래 과거 근거 명세를 따른다 |
| `exact_json/reject_decimal_numbers` | 정밀 문자열·정수 JSON → 직렬화 / float·Decimal 입력 거부. 원 금액·비율은 backend decimal 문자열을 유지 |
| `validate_observation` | callback·실제 Tool·고정 context → 도구·master·연월·analysis/revision·시점·ERROR 형식·256KiB 대조. 관찰 원문을 변형하지 않음 |
| `pointer_scalar` | 관찰·RFC6901 pointer → scalar. ~0/~1만 해석하며 없는 경로·객체·배열·잘못된 배열 인덱스 거부 |
| `FinishValidationError.__init__` | 내부 오류 코드·안전한 field_issues → 허용된 고정 코드·복구 안내와 최대 8개 필드 오류. 미등록 코드는 INVALID_FINISH로 대체. schema_issues가 걸러 낸 필드 경로·오류 종류만 복구 문구에 포함하며 모델 원문·금액·ID·인자값은 저장하지 않음 |
| `validate_finish` | 기존 종료 인자·이번 성공 관찰 → 정성 summary·정확한 citations·허용 화면 동작. 숫자 문자열은 부호·전 자릿수 일치, 일반 문자열만 부분 인용, bool/null 정확 표현 검사. 현재 resolve_brief는 고정 중립 문장으로 이 함수를 호출해 원문 인용만 검증하며 모델 설명은 validate_prose로 검사. 실패는 원문 없는 FinishValidationError |
| `assistant_brief.schema_issues` | Pydantic ValidationError → 최대 8개 허용 필드 경로·오류 종류. 입력값·URL 제외, 알려진 계약 필드와 제한된 배열 인덱스만 유지하며 미등록 키·오류 종류는 고정 문구로 대체. 파일·로그 부작용 없음 |
| `assistant_core.strict_schema` | JSON Schema 노드 → 기본값 제거·모든 객체 속성 required·additionalProperties false인 복사본. 정성 설명에 숫자·퍼센트 기호 생성 제한 pattern 적용, nullable 타입과 검증 상한 유지. 원본 및 업무 도구 인자 불변. plan_analysis/finish_answer의 strict native 계약에 사용 |
| `assistant_brief.validate_plan` | 모델 계획·현재 질문 → 중복 없는 id·requestQuote·question 목록. 최대 여섯 항목·인용별 500자 계약을 유지하며 실제 부분 문자열인 각 requestQuote의 반복·겹침 출현 위치를 모두 합쳐 문자·결합 부호·숫자·기호가 빠짐없이 덮였는지 검사. 공백·문장부호·제어 문자는 범위 검사에서 제외하고 누락 시 원문 없는 PLAN_COVERAGE 반환. PLAN_SCHEMA에는 안전한 schema_issues 연결. 범위 검사는 요구의 의미 이해·분리·충족을 보증하지 않으며 계획 변경·업무 쓰기·원문 로그 없음 |
| `assistant_brief.uncovered_request_segments` | 현재 요청·실제 부분 인용 목록 → 모든 반복·겹침 인용이 덮지 못한 의미 있는 문자 구간의 원문 부분 문자열. 내부 공백·문장부호·기호를 그대로 보존하고 인용 목록·원문을 변경하지 않음. 빈 인용·원문에 없는 인용은 ValueError. validate_plan의 범위 검사와 PLAN_COVERAGE 복구 안내에서만 사용하며 계획·의미·새 지시를 생성하지 않음 |
| `assistant_brief.validate_prose` | 설명·해당 설명의 인용·실제 관찰·코드가 정한 field_name → 공백·근거 밖 금액/비율·결과 보장·저장/발송 완료 주장 검사. 정확한 이름 필드 전체를 인용한 숫자 포함 조직명만 숫자 검사에서 제외. 오류에는 값 없이 문장 위치만 연결하며 의미 진실성은 보증하지 않음 |
| `assistant_brief.resolve_brief/check_prose` | GroundedFinish 제안·관찰·수락 계획 → summary·brief·인용 합집합·nextActions·COMPLETED/NEEDS_INPUT. 실제 citationIds만 원문으로 복원하고 각 finding의 업무 근거, 해석/가설의 uncertainty, 요구 항목 전체의 상태·findingIds·부족 정보·확인 질문을 검증. 계획 id·requestQuote·question 보존, 최대 32개 인용. 숫자 설명 오류만 모든 문장에서 수집해 최대 여덟 경로를 함께 반환하고 다른 오류는 즉시 전파. 요구 항목 오류 위치는 계획 순서가 아닌 원본 제안의 id→배열 index로 결정. 형식 오류는 BRIEF_SCHEMA와 안전한 필드 복구 안내 |
| `assistant_brief.prose_field` | 종료 제안·서버가 정한 경로 → summary, finding text/uncertainty, requirement missingInformation/followUpQuestion 중 실제 문자열 필드의 부모 사전·키. 인용·식별자·상태·없는 위치는 ValueError. 조회만 하며 의미 검증은 수행하지 않음 |
| `numeric_repair_fields` | 종료 제안·FinishValidationError → BRIEF_NUMERIC이며 실제 존재하는 허용 설명 경로만 반환. 다른 오류·임의 경로는 빈 목록. 원문·금액을 오류·로그에 추가하지 않음 |
| `apply_prose_repair` | 기존 종료 제안·ProseRepair·허용 경로 → deepcopy 사본의 해당 문장만 모델 입력으로 교체. 허용 필드 전부를 각 한 번 수정해야 하며 중복·추가 필드·인용/상태 변경은 BRIEF_REPAIR. 실패 원인은 값 없는 schema_issues 또는 고정된 duplicate_path/path_set_mismatch/invalid_target으로 구분. 원본 관찰·계획·다른 필드는 불변. 호출자는 resolve_brief 전체 재검증 필수이며 문장의 의미 보존 자체는 보증하지 않음 |
| `assistant_tools.call_tool` | 허용 이름·인자·고정 context·closure의 capability → `/internal/decision-agent/tools/call` 고정 경로의 POST 한 번. 남은 예산 이하 최대 10초·256KiB, 프록시·리디렉션·파일·직접 DB 접근 없음 |
| `assistant_graph.terminal/remaining/local_error` | 실제 관찰을 보존한 종료 상태 / 단조 시계의 남은 초 / 실행하지 않은 호출의 ToolMessage. PLAN_COVERAGE만 누락 원문을 untrustedRequestSegments로 모델에 전달하고 새로운 시스템 지시·조회 근거가 아님을 명시. 원문 로그·가짜 관찰 ID·공개 실행 기록·계획 자동 추가 없음 |
| `assistant_graph.output_limit/truncated_response` | provider length → 잘린 본문·native 인자를 대화에서 제거하고 허용 이름·ID와 빈 인자·오류 ToolMessage만 남겨 프로토콜 연결. 고정된 계획·실제 관찰·인용으로 간결 종료를 요청하며 계획 전에는 plan_analysis, 문장 수정 중에는 repair_answer만 유지. 호출/시간 여유가 없으면 명시적인 출력 길이 LIMIT_REACHED와 실제 부분 자료 반환. 원문 로그·부분 JSON 정답 조립·업무 조회 원장 추가 없음 |
| `assistant_graph.SYSTEM_PROMPT/assistant_models.TOOL_DESCRIPTIONS` | 모델 지시: 계획 미달·초과와 시계열 추세 구분, 질문에 필요한 finding 종류만 선택, 우선 확인 요청은 구체적인 조직·자료·이유를 가진 해석으로 답하고 일반론은 ANSWERED로 표시하지 않음. 승인 소명은 items.organizationId·facts 기간·text 회신을 대조하며 계정명 label을 원인으로 취급하지 않음. total 대비 items 상한을 확인해 필요한 누락 조직만 실제 ID로 조회하고 상세 도구는 이미 반환된 원문만 읽도록 안내. 의미 품질에 대한 모델 지시이며 기계적 의미 판정 보증은 아님 |
| `assistant_graph.period_mismatch` | 구조화된 목표 연도와 고정 기준의 불일치를 확인한 상태 → 숫자 없는 기간 확인 안내와 모든 계획 항목을 보존한 MODEL·NEEDS_INPUT. findings·citations 없이 요청 항목의 미완료·확인 질문을 resolve_brief로 재검증. 이전 실제 관찰은 유지하고 새 모델·업무 조회·계산은 수행하지 않음. 자연어 연도 추측 규칙이 아님 |
| `history_model.actual_comparison_context/explanation/review_note` | 2025년 5월 이후 마감의 새 ACTUAL 사건 → 작성자가 명시한 확정 연간 PLAN 대비 당월 실적·사건 차이와 PREVIOUS 재제출 비교 제외 문구. 기존 2024·2025년 4월까지의 원문 및 PLAN·ESTIMATE·무사건 회신을 유지. 원금·반영액·잔여액의 시점 구분, 실제 거래 검증·기존 승인 원문 쓰기 없음. `workbook_bytes` 호출 관계와 260개 원천 해시 불변. |
| `agent_node` | 현재 대화·관찰·계획·예산 → llm.ask_tools 한 번 → pending 호출 또는 실패 종료. 설정된 모델 상한(기본 16회)·호출별 최대 40초와 남은 시간 중 작은 값·전체 시간(기본 180초)·일일 한도 확인. 남은 시간이5초 미만이면 새 모델 호출을 시작하지 않으며 length 메타데이터는 JSON 검증 전에 truncated_response로 처리. 문장 수정도 같은 예산을 쓰며 출력 상한은 min(3000, 256+512×오류 필드 수), 일반 생성은3000토큰. 마지막 두 호출은 해당 단계의 종료 도구를 안내. 모델 오류는 원문 없는 종류 코드만 기록 |
| `tools_node` | pending → plan_analysis 검증·계획 고정 → 도구 인자 검증·cache·callback·모델 입력 또는 resolve_brief. goal_preview의 검증된 targetYear가 context.year와 다르면 callback 전 period_mismatch로 즉시 종료. BRIEF_NUMERIC의 안전한 문장 경로만 메모리에 고정해 repair_answer→apply_prose_repair→전체 resolve_brief 검증. 수정 중 새 조회·계획·인용 변경 금지. 간결 종료 모드도 새 조회·계획 변경을 막고 resolve_brief 전체 검증을 유지하며 다른 종류 오류는 기존 종료 재시도로 복귀. 실제 조회는 설정된 상한(기본 32회), 관찰 원장 누적 1536KiB 제한. 계획/종료/수정은 실제 조회 횟수에서 제외하지만 모델 호출 예산은 유지. Tool 전송·관찰 오류는 MODEL·FAILED로 분류하고 기존 관찰 보존. 거절 로그는 고정 코드·안전한 필드 위치만 기록 |
| `assistant_presentation.projected_data/walk_scalars` | 원본 성공 관찰 → 전사 상세 행·중복 조직 열을 제외한 모델용 참조 / 원본 경로·업무 표시 맥락을 보존한 핵심 scalar 순회. 보고서 목록·채운 블록·파일 준비 메타데이터·소명 전사 summary와 선택 상세/페이지를 구분해 투영하며 내부 fingerprint는 모델용 목록에서 제외. Gap 단순 합계·상위 소계·미분류·대상 기간을 별도 표시하고 수치 계산·원문 변경 없음 |
| `citation_catalog/model_observation` | 실제 성공 관찰 → 안정된 cite-obs-N-M ID·원문 path/quote 목록 / 구조를 보존한 제한 문맥·contextTruncated·availableDetails·인용 목록을 담은 ToolMessage. 공개 원문 보존, 실패 관찰·과거 이력으로 근거를 만들지 않음 |
| `assistant_presentation.context_preview` | 원문·남은 예산·깊이 → 행·필드 관계를 유지하는 제한 문맥. 생략 시 예산의 truncated 표시만 갱신하고 원본 불변. 새 숫자·요약 생성 없음 |
| `available_details/visit` | 성공 관찰·실제 표시 context → 원문에서 상세 읽기가 가능한 경로 목록. 문자열·배열·객체 위치와 읽기 인자를 제한해서 안내하고 상세 결과는 detail_continuations에 위임. detail 자체를 재귀 원천으로 삼지 않음. DB·파일 접근 없음 |
| `detail_continuations/visit` | 상세 페이지·실제 표시 context → 최초 원천의 재조회 위치·긴 하위 값 경로. 실제 표시 길이/행 수에서 작은 페이지로 이어 읽고 배열 하위 경로에 최초 offset을 반영. 숨긴 중간 구간을 읽은 것으로 처리하지 않음. 새 배열 외 부작용 없음 |
| `resolve_selection` | 이전 citationIds/answerStyle/nextActions → 기존 고정 안내·인용 검증을 유지하는 호환 함수. 현재 native finish 실행은 resolve_brief 사용. 알 수 없는 ID·중복·자유 본문·임의 경로 거부 |
| `partial_finish` | 이번 실행 관찰 → 제한된 검증 인용과 부분 결과 안내 또는 인용 없음. 실패/한도를 완료로 바꾸지 않고 실제 조회 결과를 보존 |
| `route_after_agent/route_after_tools` | 상태 → 모델 재선택·도구 실행·최종 응답 분기. 결과에 따른 동적 경로이며 고정 조회 목록을 순서대로 실행하지 않음 |
| `finalize_node` | 종료 상태 → mode/status/answer/context/toolCalls/observations/citations/nextActions/limitations/brief. 실패·한도에서 brief=null과 실제 부분 근거 보존. history·모델 메시지·토큰 제외, 응답 2MiB 한도 검사 |
| `build_assistant_graph/run_assistant/callback` | 조건부 루프 컴파일 / 요청 검증·설정된 예산(기본 180초)·closure 구성·graph 실행 / token 비공개 내부 도구 호출. 체크포인터·파일·직접 DB·업무 쓰기 없음 |

성공 관찰 없이도 미해결 요구 항목과 확인 질문이 있으면 `NEEDS_INPUT`으로 종료할 수 있다.
모델 없음·제공자 실패는 `UNAVAILABLE`와 실패 상태, 예산 소진은 `LIMIT_REACHED`다.
`COMPLETED`는 모든 계획 항목이 실제 finding에 연결되어 ANSWERED이고 종료 계약을 통과한 경우만 반환한다.
이는 요구 항목·근거 연결 검증이며 해석의 진위나 가설의 효과 실현 보증이 아니다.
내부 예외·SQL·비밀·추론 원문은 공개하지 않는다.

| 무네트워크 테스트 정의 (`ai/tests/`) | 검증과 호출 관계 |
| --- | --- |
| `test_assistant_guards.request_fixture/observation_fixture/native_call/finish_arguments` | 합성 입력·관찰·native 메시지·종료 인자를 메모리에서 구성. 실제 자료·비밀 없음 |
| `AssistantCoreGuardTests` | allowlist·scope·history 역할·전체 숫자 인용·JSON pointer·bool/null·거짓 출처·정성 본문·관찰 정밀도 검증 |
| `test_finish_errors_classify_failures_without_source_text` | 합성 오류별 고정 코드 분류와 schema 오류 원문 비노출 검증. 외부 호출·산출물 없음 |
| `test_summary_does_not_mistake_organization_words_for_money` | 일반 조직·조건 문구는 허용하고 실제 한글 금액·Unicode 숫자·비율은 거부하는 경계 검증 |
| `AssistantLoopGuardTests.setUp/test_*/delayed_model` | 실제 LangGraph와 대역 모델·Tool·시계 → 재선택·중복 cache·거짓 인용 수정·오류 보존·model6/tool8/deadline·NEEDS_INPUT 검증. Tool 시간 초과·잘못된 관찰은 MODEL·FAILED와 기존 관찰을 유지하며 모델 미설정·일일 한도를 서로 구분. sleep·외부 호출 없음 |
| `test_rejected_summary_gets_precise_recovery_and_safe_field_logging` | 잘못된 합성 종료 → 고정 코드·안전한 필드 오류 안내 → 재조회 없는 정상 종료. 원문·값을 로그에 남기지 않는지 검증 |
| `DiscoveryCoreTests.test_organization_words_are_allowed_in_goal_and_hypothesis` | 공통 금액 식 변경 후 목표 설명·가설의 일반 조직 문구 허용과 실제 금액 거부 회귀 검증 |
| `NativeAdapterGuardTests.test_invalid_native_arguments_stay_unexecutable` | SDK 잘못된 인자 JSON → invalid_tool_calls·메시지 연결 검증 |
| `AssistantHttpGuardTests.setUp/test_*` | 실제 FastAPI router·무모델 설정 → 인증 선행·256KiB·history/context 오류·UNAVAILABLE 검증 |
| `test_assistant_native_contract.request_fixture/sdk_response` | 합성 고정 요청과 실제 SDK native function 응답 모양 구성 |
| `AdaptiveProvider.__init__/create` | SDK 요청 기록 / 실제 ToolMessage의 관찰 수치에 따라 company_pnl 후 조기 종료 또는 profit_drivers 추가 선택. token 비노출·native schema·tool_call_id 검사 |
| `AssistantNativeContractTests.test_observation_changes_the_next_native_tool_call/backend/client_factory` | 실제 SDK 메시지 어댑터→LangGraph→httpx Client(MockTransport)→Tool 관찰→인용의 두 분기 왕복. callback 경로·헤더·고정 범위·정밀 숫자 검증 |
| `test_provider_failure_never_fabricates_successful_tool_results` | 제공자 실패 → 실제 도구 호출·허위 관찰·성공 답변 없음 확인 |
| `selection_arguments/plan_arguments/missing_arguments` | 합성 관찰·현재 질문 → 구조화 finish·plan_analysis·미해결 확인 질문 인자. 실제 자료·네트워크·파일 부작용 없음 |
| `test_assistant_brief.GroundedBriefTests` | 실제 질문 부분 인용·전체 요청 문자 범위(문장 누락 거부, 모든 문장·공백·문장부호·반복·겹침·숫자·기호)·계획 고정·누락 요구 항목 거부·가설의 근거와 uncertainty·숫자 포함 조직명·최초 계획·상세 원문과 다음 페이지를 무네트워크 검증. 범위 일치가 요구의 의미 충족을 보증하지 않음 |
| `test_uncovered_request_segments_preserve_literal_compound_instructions/test_plan_repair_receives_missing_request_only_as_untrusted_context` | 복합 요청의 실제 누락 구간·내부 공백/기호·반복/겹침 인용 보존과 PLAN_COVERAGE 모델 재계획을 검사. 요청 원문은 수정 문맥에만 전달하고 로그에는 고정 code/fields만 남는지, 코드가 계획 항목을 자동 추가하지 않는지 확인. 조회·파일·실제 모델 없음 |
| `test_assistant_truncation.truncated_call/AssistantTruncationTests.setUp/test_*/model` | 합성 SDK length·깨진 JSON·시계 → 다음 요청의 원문 제거와 native 연결·간결 strict schema·여섯 요구/인용 enum·기존 관찰/계획 불변·추가 조회/계획 변경 거부·명시적으로 설정한 회귀용 6회 상한의 반복 잘림·마감 직전 새 호출 차단·계획/수정 단계별 재시도·종료 메타데이터 allowlist를 검증. 실제 모델·DB·파일·네트워크 없음 |
| `test_assistant_repair.repair_arguments/AssistantProseRepairTests.setUp/test_*/model` | 합성 문장 수정·기간 질문·시계·SDK 대역 → 좁은 필드 교체와 원본/인용/계획 불변, 불법 경로·추가 조회·계획 변경 거부, 숫자 오류 재검증, 명시적으로 설정한 회귀용 반복 수정 6회·전체 70초 한도, SDK only-repair strict/path enum·허용 경로와 updates 개수 일치·원문 없는 수정 오류 구분·여러 숫자 문장 한 번에 복구·역순 요구 항목의 정확한 원본 경로·다른 계약 오류 즉시 거부·여덟 수정 경로 상한 검증. 목표 연도 필수·구조화된 기간 불일치 시 반복 모델에도2회/조회0으로NEEDS_INPUT·이전 관찰과 계획 보존·동일 연도 정상 흐름 및 조회 없는 계획→NEEDS_INPUT 검증. 실제 모델·DB·파일·네트워크 없음 |
| `test_schema_repair_names_fields_without_exposing_values` | 잘못된 구조 → schema_issues/FinishValidationError → 허용 필드와 오류 종류만 포함한 복구 안내. 입력값·임의 필드명·원문 비노출 검증 |
| `test_uncited_suggestion_recovers_as_unresolved_requirement` | 근거 없는 제안을 finding에서 제외하고 미해결 requirement의 부족 자료·확인 질문으로 옮겨 재종료하는 복구 검증 |
| `test_plan_and_finish_use_strict_native_schema` | LangChain→SDK 계획·종료 schema의 strict 플래그·객체 필수 필드·nullable 유지·인용 하한·정성 문장 pattern을 네트워크 없이 검사 |
| `test_assistant_presentation.test_catalog_ids_stay_stable_and_restore_exact_scalars` | 관찰 추가 전후 ID 안정성과 기존 원문 인용 복원 검증 |
| `test_model_view_omits_large_company_rows_without_changing_public_data` | 큰 전사 상세 행 → 경량 모델 입력, 공개 원장 원문 불변 검증 |
| `test_finish_selection_rejects_old_fields_unknown_ids_and_duplicates` | 자유 summary·미등록 근거·중복 선택 거부 검증 |
| `test_partial_response_uses_successful_current_sources_only` | 실패·과거 자료를 제외한 이번 성공 관찰만 부분 결과 인용으로 구성하는지 검증 |
| `test_empty_success_can_finish_with_context_and_needs_input` | 빈 조회 자료 → 실제 기준 문구를 인용하고 NEEDS_INPUT으로 정직하게 종료하는지 검증 |
| `test_goal_preview_accepts_won_precision_without_doing_calculation` | 양수 억 원·소수8자리 입력 검증, AI의 직접 금액 계산 없음 확인 |
| `test_timeout_and_limit_keep_valid_partial_evidence` | 모델 시간 초과·전체 한도 → 실패 상태와 실제 인용 보존 확인 |

기존 `test_llm.py`의 ask_json 요청·이미지·토큰 사용량·오류 호환성 검증은 함께 유지한다.
전체 AI 회귀는 DB 생성 프로그램 탐색과 psycopg 연결을 차단하고 모델 제공자를 대역으로
교체해 실행한다. 승인된 임시 검증 경로 밖에 테스트 산출물을 만들지 않는다.

## 대화형 Agent — Spring 조회 도구와 관찰 검증

정의 경로는 `backend/src/main/java/io/skala/backend/domain/decisionagent/` 기준이다.
공개·내부 DTO와 21 Tool의 인자·결과는 [decision-assistant.yaml](../api/decision-assistant.yaml),
실행 경계는 [대화형 도구 계약](agent-tool-contract.md)을 따른다.
Home·Archive·버전 비교·정밀 계산·기존 Research 읽기·Workflow·보고서·전사 소명 업무 서비스를 재사용한다.
보고서·전사 소명 경로에는 고정 마스터와 기존 보고서 뷰의 원천을 대조하는 읽기 전용 SELECT를 추가한다.
이 검증은 조직·제출본·비교 계획과 원천 변경 여부를 확인하며 손익 계산을 새로 구현하지 않는다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `DecisionAssistantController.ask` | 인증 사용자·Request → Service.ask → 공개 Response. PLANNER·입력·고정 기준 검사. 멱등 executor나 업무 저장 없음 |
| `DecisionAssistantController.call` | 내부 공유 토큰+단기 capability·ToolRequest → Gateway.call. 내부 토큰 실패는 403이며 capability 조회 전에 종료 |
| `DecisionAssistantService.ask/id` | masterId·선택 analysisId/expectedRevision·질문/이력 → 소유권·원천 대조 → capability 발급 → ReportAiClient.post → 최종 권한·원장 검사 → 폐기. HTTP 대기 동안 트랜잭션 없음. ID 범위·권한·버전 오류는 호출 전 거부 |
| `DecisionAssistantGateway.grant/require/revoke` | 실제 사용자·snapshot·선택 analysis·현재 질문 → 메모리 capability / 유효 실행 / 폐기. 현재 질문은 brief.requestQuote 대조에만 사용. TTL 600초, 동시 200개, 만료 회수, 403·429. DB 저장 없음 |
| `DecisionAssistantGateway.call` | token·tool/arguments → 현재 역할·revision 확인 → 정규화·캐시 → 기존 조회 실행 → 안전한 Observation. 고유 호출은 `app.decision-agent.max-tool-calls`(기본 32회, 8~64회)·단일 256KiB·누적 1536KiB 예산. 실패도 안전한 원장에 기록. 성공한 버전 목록만 비교 allowlist에 추가 |
| `DecisionAssistantGateway.Run/Run.calls` | 고정 사용자·재무 기준·선택 분석·만료·실행 시작 `knowledgeAsOf` → 메모리 실행 상태 / 실제 관찰 순서의 call-N 목록. 토큰·SQL·모델 추론은 공개하지 않음 |
| `DecisionAssistantTools.label/normalize/identifier` | allowlist 이름·인자 → 고정 표시명·정규 JSON·검증된 ID. 미허용 필드/null/SQL/URL/scope, 중복 후보, 잘못된 숫자 범위 거부. 기본 limit은 drivers 5·승인 소명/보고 항목 50이며 도구별 상한을 적용. 후보 ID 정렬. goal_preview는 양수 억 원 문자열(정수16자리·소수8자리)과 2000~9999 정수 targetYear를 모두 요구하고 연도를 자동 보충하지 않음 |
| `DecisionAssistantTools.assertCurrent` | Run → 현재 AppUser 활성·PLANNER, 선택 분석 소유권·revision·master 재확인. readOnly DB 조회, 403/404/409 |
| `DecisionAssistantTools.execute` | 고정 Run·도구·정규 인자 → 기존 업무 서비스 또는 `DecisionReportTools/DecisionExplanationTools`의 결과. readOnly 트랜잭션에서 원천 금액·고정 조직을 검증하고 보고서 원천 대조는 전후 별도 읽기 트랜잭션을 사용. 비교 방향·순위는 기존 차이 원값으로 계산하고 목표 비교는 기존 계산기를 재사용. 보고서 XLSX는 메모리에만 준비하며 업무 쓰기 API·파일 저장·발송 없음 |
| `DecisionAssistantTools.observationDetail/boundedInteger` | 이번 실행의 SUCCESS 관찰 ID·/data 아래 pointer·offset/limit → sourceObservationId/path/offset/nextOffset/total/value. offset 0~10000·limit 1~10 검사; 배열 행·객체 속성·문자열 일부만 반환하고 scalar는 offset 0만 허용. 다른 실행·ERROR·detail 재귀·금지 경로 거부. 새 DB·URL·파일 조회 없음 |
| `contextData` | Run → snapshot, 선택 분석의 id/title/revision/목표/보호 조건/후보/result만 공개. 분석 미선택이면 analysis=null |
| `company/comparisonMetric` | 고정 Run·서버 선택 YEAR/MONTH 및 기존 전사 손익 원문·KPI → 원문 보존과 summary.metrics/detailRowCount. 원값 부호로 증가/감소/동일, COST의 증가=불리·감소=유리를 판정하며 결측은 영으로 대체하지 않음 |
| `divisions/rankMetrics` | Run·선택 organizationId·서버 선택 YEAR/MONTH → 고정 조직 columns와 OP 계획 차이 요약. 부호 있는 차이 내림차순과 절댓값 내림차순을 별도 순위로 반환하고 누락은 후순위. 조직별 매출·비용 계획 비교 미제공을 명시. total은 전사 합계, 계획 비교는 조회 시점 기준 |
| `monthly` | Run·선택 조직 → 고정 기준월의 Home.pnl/divisions MONTH 조회와 명시 period/year/month/unit. company 및 organizations.total은 전체 마스터 합계, 조직 필터는 columns/summary에만 적용. 연간 전망과 혼합하지 않으며 DB 읽기만 수행 |
| `reportItems` | Run·조직·reportItemId·offset/limit → `DecisionBusinessReadStore.pnlItems`에서 고정 제출본·조직·항목을 먼저 적용한 SQL 페이지. 기본 50·최대 200행, 전역 100행 표본 상한 제거. 전체 건수·nextOffset·complete와 동일 제출본의 12개월 PLAN 비교 가능 여부를 보존. 원천 계정·전표 행은 아니며 capture/save·업무 쓰기 없음 |
| `goalPreview` | execute에서 targetYear와 고정 Snapshot 연도가 일치한 양수 억 원 목표 → 정확한 원 환산 후 기존 계산기에서 현재 전망·목표·부족액·초과 전망액·부호 차이 반환. 연도 불일치는 원천 재조회·계산 전에 ERROR 관찰로 차단하고 기준 선택·목표 연도 확인을 요청. 자연어의 연도 해석 정확성까지 보장하지 않음. forecastMeetsTarget는 전망 비교이며 실적 달성 아님. saved=false, DB 저장·신규 후보 없음 |
| `explanations` | Run·선택 조직·offset/limit → `DecisionResearchStore.loadApprovedExplanations`의 고정 제출본 실제 SQL 페이지. 기본 50·최대 100행, 전체 건수와 반환 페이지를 구분하며 `reviewNote/reviewerName/reviewerRole`을 회신과 별도로 유지. 저장 Research 표본으로 대체하거나 capture/save를 호출하지 않음 |
| `versions` | Run·조직 → ArchiveQueryService.versions의 기준월 APPROVED·snapshot.asOf 이전 history. 파일/URL·현재 최신 finalLabel 제외 |
| `compare` | Run·조직·baseSubmissionId → 앞선 성공 버전 관찰의 ID 검사 → 고정 sourceSubmissionIds의 조직 제출본 → VersionComparisonService.compare. 기준 ID 생략·자동 최신 대체 없음 |
| `scenario` | Run·선택 candidateIds → 저장 분석 후보만 DecisionScenarioCalculator.calculate로 임시 계산. 새 금액·후보·저장·승인 없음 |
| `workItems` | Run → DecisionWorkflowService.list로 소유 분석의 요청/회신/검토/외부 결정/진척 상태만 투영. source 사본·events·ownerId·파일 제외 |
| `draft` | Run·candidate/hypothesis sourceId → 저장 후보 또는 DiscoveryService.findHypothesis → analysisId/expectedAnalysisRevision/sourceKind/sourceId/organizationId/title/message/needsConfirmation. 기한은 사용자가 입력. 생성·발송하지 않음 |
| `requireAnalysis/value/ToolFailure` | 선택 분석 검증 / 조회 값·비교 기준·한계 봉투 / 노출 가능한 고정 안내 예외. 미선택 분석은 안전한 ERROR 관찰 |
| `DecisionAssistantJson` 생성자·`safe/tree/size/canonical/project/clean` | 공용 mapper 사본 → BigDecimal 문자열 직렬화·결정적 캐시 키·허용 필드 투영·UTF-8 크기. 파일/URL/로컬 경로/stateToken/capability 제거. 공용 ObjectMapper 설정이나 파일 변경 없음 |
| `DecisionAssistantResponseValidator.validate` | AI JSON·실제 Run → 필드/기준/관찰/호출 전체 일치 및 최대 32개 scalar 인용 검증. 숫자 문자열의 부호·전 자릿수, bool/null 정확 표현·RFC6901 escape 대조. brief가 있으면 별도 BriefValidator로 원문 인용·현재 질문·최상위 answer·상태를 함께 검사하고 없으면 기존 정성 답변 계약 유지 |
| `DecisionAssistantBriefValidator` 생성자·`validate` | 정밀 mapper / brief·검증된 인용·성공 원장·현재 질문·answer·status → 타입이 있는 Brief. finding/requirement ID·현재 질문 부분 인용·설명 인용과 최상위 인용의 동일 합집합·불확실성·미해결 정보·완료 상태 검사. 형식·근거 연결 오류 IllegalArgumentException, 쓰기 없음 |
| `DecisionAssistantBriefValidator.prose` | 설명·검증 인용·성공 원장 → 직접 쓴 금액/비율·보장·업무 실행 주장 검사. 차이만·전사만·알 수만·이만 정리 같은 일반어는 허용하되 명백한 수사(십/백/천 포함)·통화 단위는 유지. 구 응답 NUMERIC도 동일 규칙. 정확히 인용한 이름의 숫자만 예외. 해석의 진위를 자동 보증하지 않음 |
| `DecisionAssistantBriefValidator.businessCitation` | 인용·성공 관찰 → 업무 내용 근거 여부. 상세 조회는 /data/value 또는 그 하위 값만 인정하며 원천 ID·offset·total 등 메타데이터만 인용한 finding을 거부. 상태·DB 변경 없음 |
| `DecisionAssistantBriefValidator.text/optionalText/identifier/array/fields` | JSON 값·길이/건수 상한·필수 여부 → 계약에 맞는 문자열·배열 또는 예외. 임의 필드·빈 문자열·초과 길이 거부, nullable 명세 유지. 원문 변경·DB 부작용 없음 |
| `unavailable/exactFields/text/array` | 검증 실패 → 실제 원장만 보존한 UNAVAILABLE/FAILED / 엄격한 객체·문자열·배열 검사. 서버 한계 문구만 공개하고 모델이 추가한 원장·한계 주장을 재사용하지 않음 |
| `DecisionResearchStore.loadEvidence` | Snapshot → 기존 손익 최대 100·수락 소명 최대 50개를 읽기만 수행하는 공개 facade. 기존 capture도 같은 함수를 재사용. 호출자가 기준 수치·권한을 검증하며 research INSERT/UPDATE 없음. 기존 조사 capture의 제한 표본 경로이고, 현재 Agent의 승인 소명·보고 항목 페이지는 이 표본을 사용하지 않음 |
| `SecurityConfig.securityFilterChain` 내부 경로 | `/internal/decision-agent/tools/call`은 bearer 대신 컨트롤러의 내부 공유 토큰+capability 이중 검사를 적용. Ingress에 공개하지 않음 |

호출 관계는 `공개 ask → 기준·권한 확인 → capability → 내부 assistant → plan_analysis → 모델 도구 선택 →
내부 tools/call → 기존 조회 서비스·원문 상세 읽기 → 관찰 원장 → 구조화 finish_answer → 서버 원장·brief 재검사 →
공개 응답 → capability 폐기`다. 사용자 이력은 문맥이며 현재 사실은 이번 실행의 성공 관찰에서만 인용한다.
동일 요청의 캐시 결과도 역할·분석 revision을 다시 확인한다. 비동기 실행 뒤 권한 또는 분석 버전이
바뀌면 최종 응답도 차단한다. 자연어 질문은 기존 저장·승인·발행 API를 자동 호출하지 않는다.

`DecisionAssistantTest`는 실제 DB 없는 회귀로 기존 서비스·고정 master 재사용, 금지 인자,
조직·소유권·revision·역할 철회, 저장 후보 계산, 수동 요청 초안, 만료·동시 capability·실행/바이트 상한,
선행 승인 버전 목록, 가짜 관찰·호출·숫자 인용, 일반 조직 표현 오탐과 실제 금액 차단,
URL 제거·정밀 문자열, HTTP JSON 시간대 왕복을 검증한다.
`distinguishesKoreanParticlesFromAmountsInLegacyAndBriefResponses`는 일반 조사와 실제 한글 금액을
구·신규 응답에서 구분하고, `preservesGroundedPartialBriefWithoutMarkingUnresolvedRequirementsComplete`는
LIMIT_REACHED/FAILED의 유효 설명·미해결 요구를 보존하면서 원장 변조와 거짓 완료를 거부한다.
`readsFixedMonthlyActualsWithoutChangingAnnualReportScope`는 월간 서비스 선택·범위·기간 인자 차단을,
`filtersReportItemEvidenceWithoutClaimingCompleteAccountCoverage`는 전역 상한·조직·항목·결측 계획을,
`reusesCapturedReportItemEvidenceWithoutNewResearchWrite`는 저장 근거 재사용과 쓰기 미호출을 검증한다.
`rejectsMissingOrInvalidTargetYearBeforeCalculation`과
`rejectsMismatchedTargetYearBeforeBaselineReadOrCalculation`은 연도 누락·형식·범위·기준 불일치에서
ERROR 관찰을 남기되 원천 조회·계산기를 호출하지 않는지 확인한다.
`DecisionAssistantControllerTest` 2개는 내부 공유 토큰과 capability 검사를 분리해 확인한다.
실제 DB 연결·migration·업무 상태 변경이나 외부 알림은 실행하지 않는다.

`ReportAiClient` 생성자는 Spring Boot의 `ObjectMapper`를 JSON converter에 주입한다.
내부 assistant·compose·discover 요청의 `OffsetDateTime`이 timestamp 숫자로 바뀌지 않고
공개 API와 같은 ISO 문자열로 전달된다. 공용 mapper 자체는 변경하지 않는다.
`ReportAiClientTest.client`는 토큰 검사용 mapper·클라이언트를 구성하며,
`sendsIsoDatesWithBootMapperThroughActualHttp`는 Jackson 전용 Spring context와 루프백 HTTP
서버를 사용해 실제 전송 JSON의 날짜·내부 헤더·응답 역직렬화를 검증한다.
서버는 finally에서 종료하며 DB·외부 모델·파일을 사용하지 않는다.

## 보고서·전사 소명 API의 Agent 도구 연결

정의 경로는 `backend/src/main/java/io/skala/backend/domain/` 기준이다.
`report_templates → report_preview → report_export`는 기존 자료 틀·값 채우기·XLSX 렌더러를 순서대로 재사용한다.
`explanation_overview`는 기존 전사 소명·분류 API와 같은 업무 서비스를 읽는다.
보고서 뷰가 해당 월 최신 마스터를 사용하므로 구마스터를 최신 데이터로 대체하지 않고 거부한다.
확정 마스터에 저장되지 않은 비교 계획·전월 자료는 조회 시점 기준임을 경고하며,
저장 틀의 문장은 모델이 새로 작성하거나 수치를 검증한 경영 보고서 서술로 취급하지 않는다.

| 정의 | 목적·입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `decisionagent/service/DecisionReportBasisGuard.check` | Snapshot → 새 `REQUIRES_NEW`·readOnly·REPEATABLE_READ 트랜잭션에서 최신 마스터 ID, `report.report_source`의 요청·조직·제출본·확정 계획 연결을 대조 → `SourceBasis(version,fingerprint)`. 재무 행·값·검토 항목·Gap·소명·분류·분류표의 변경 감지 값도 포함. 구마스터·범위 불일치는 ToolFailure, SQL 오류 전파. SELECT만 수행하며 잠금·수치 계산·DB 변경 없음 |
| `DecisionReportBasisGuard.requireSame/digest` | 조회 전후 SourceBasis → 같으면 통과, 다르면 ToolFailure / 식별·변경 감지 문자열 → SHA-256 hex. digest의 실행 환경 오류는 IllegalStateException. 원문을 로그·파일로 남기지 않으며 부작용 없음 |
| `DecisionReportTools.templates` | Run·limit·선택 cursor → 기존 `ReportTemplateService.list/get` → 자료 틀 ID·이름·버전·블록 ID/kind/title·전체 blockCount·잘림 여부·nextCursor. cursor는 같은 실행의 성공 목록에서 반환된 값만 허용. 틀당 블록 메타데이터 최대 20개, 정의·SQL 비공개. 잘못된 cursor는 ToolFailure, 업무 서비스 오류 전파; DB 읽기만 수행 |
| `DecisionReportTools.requireKnown/title` | Run·templateId/version → 성공한 목록 관찰에 실제 존재하는지 검사 / 저장 블록 → title·label 또는 kind의 최대 120자 이름. 미조회 버전은 ToolFailure. 제목을 재무 근거로 생성하지 않으며 원본 변경·외부 호출 없음 |
| `DecisionReportTools.blocks/containsMonthLabels` | 저장 틀·선택 blockId·Run → 고정 범위에서 지원하는 블록 목록 / 차트 categories의 월 표시 여부. SQL·metricId·query·미지원 종류·다른 연월·복수 월/추이 차트·범위 밖 scope/scope_org/scope_orgs 및 조직 행은 ToolFailure. 미지원 부분을 몰래 생략하지 않으며 입력·DB 변경 없음 |
| `DecisionReportTools.preview/checkFilled` | 앞서 확인한 자료 틀 버전·선택 블록 → guard.check → 기존 `ReportAiRelayService.data` → 새 guard.check/requireSame → 채운 블록·source·틀/마스터 식별자·조회 시각·fingerprint·saved=false. checkFilled는 CONFIRMED와 실제 source version/year/month 및 블록 ID·개수·순서 검증. 출처 누락·상태·범위 불일치는 ToolFailure. 결측 블록은 원문대로 남기며 DB 읽기·기존 데이터 API 호출만 수행 |
| `DecisionReportTools.export` | 같은 실행의 성공 previewObservationId → 고정 마스터·원천 fingerprint·틀 버전/정의 fingerprint 재검증 → `ReportExportService.exportFilled` → 원천 재검증 → artifactStore.put. 파일 ID·이름·종류·크기·만료·ready·masterId·templateId/templateVersion·previewObservationId·saved=false만 반환. 미조회/변경된 근거는 ToolFailure. 채운 값 재조회·모델 재생성·업무 저장·발송 없이 실제 XLSX 바이트를 메모리에 준비 |
| `DecisionReportTools.value/failure` | 자료·비교 기준·경고 → 기존 ToolValue / 안전한 안내 → ToolFailure 객체. 추가 예외·부작용 없음 |
| `report/service/ReportExportService.export/exportFilled` | 인증 사용자·저장 틀/버전/선택 블록/기간 → 기존 export는 metric 해석·데이터 API 조회 후 render, exportFilled는 서버 성공 관찰의 블록 순서·개수만 대조하고 같은 render 호출. 두 경로 모두 틀 조회에서 권한 확인. 권한·미존재·잘못된 입력·렌더링 오류 전파. exportFilled는 공개 HTTP에서 임의 filled를 받지 않으며 새 AI·데이터 조회·파일 저장 없음 |
| `ReportExportService.selectedBlocks/render` | 틀·선택 요청 → 순서 보존 블록(없으면 404) / 블록·검증된 채운 값 → 기존 POI 서식의 파일명·XLSX 바이트. Agent 관찰이 있으면 정보 시트에 masterId·sourceVersion·capturedAt·비교 시점 한계 추가. 렌더링 실패는 UncheckedIOException. 메모리 workbook/stream만 사용 |
| `ReportExportService.cell/value/writeNumber` | 원 금액 셀·표의 JSON 값 → 메모리 Excel 셀. won·일반 JSON 숫자는 15자리 이하 정수만 숫자 셀/정수 서식으로 기록하고 소수·큰 정수는 전달된 숫자 문자열 그대로 기록하여 double 변환·정수 표시 손실 방지. SQL 문자열은 숫자/수식으로 해석하지 않고 기존 문자열 정책 유지. NumberFormatException·POI 오류 전파하되 잘못된 won은 기존 표시 텍스트로 대체. 서버 파일·DB 변경 없음 |
| `DecisionReportArtifactStore.assertCurrent` | 인증 사용자 → AppUser의 현재 active·PLANNER 재확인. 역할 철회·비활성·미존재는 403. DB 읽기만 수행 |
| `DecisionReportArtifactStore.put` | 사용자·파일명·XLSX 바이트 → 권한 재확인·만료 회수 후 Receipt. 파일명 경로/제어문자 정제, UUID와 600초 TTL, 입력 바이트 복사. 빈 파일·5MiB 초과는 ToolFailure, 사용자 5개·전체 100개/20MiB 초과는 429. 별도 readOnly 트랜잭션의 권한 읽기와 메모리 보관만 수행 |
| `DecisionReportArtifactStore.get/expire` | 사용자·artifactId → 현재 역할·소유자·TTL 검사 후 Download 바이트 사본 / 현재 시각 → 만료 항목 제거. 미존재·다른 소유자·만료는 404, 권한 철회는 403. DB 권한 읽기·메모리 정리 외 부작용 없으며 서버 재시작 시 산출물 소실 |
| `DecisionReportArtifactStore.Entry/Receipt/Download` | 소유자·파일명·바이트·만료 → 내부 메모리 보관값 / 원문 없는 공개 영수증 / 권한 확인 뒤 다운로드 값. 생성 자체의 외부 부작용 없음. put/get에서 바이트 복사·권한·용량·TTL을 검사 |
| `decisionagent/controller/DecisionReportArtifactController.download` | 인증 GET `/api/v1/decision-agent/report-artifacts/{artifactId}` → currentUser·store.get → XLSX 응답. no-store·nosniff·UTF-8 attachment 파일명 적용. 인증/권한/소유자/TTL 오류 전파. 파일을 서버 디스크에 쓰거나 외부에 발송하지 않음 |
| `DecisionExplanationTools.overview` | Run·comparison·선택 조직·offset/limit → guard 전후 대조·기존 `ReportExplanationService.explanations/categories` → 전사 summary/Gap/분류 합계와 선택 범위의 수락·수락 전 상세 페이지. 범위 밖 조직·원천 변경은 ToolFailure. ACTUAL은 기준월, ESTIMATE는 다음 월이며 12월 추정 대상 없음. 미분류 수량은 int로 만들어 HTTP JSON 왕복 뒤 원장 동등성 유지. DB 읽기만 수행 |
| `DecisionExplanationTools.totals` | 기존 소명 결과·분류표 → 원문 Gap 금액에 분류명·상위 소계 여부를 붙인 목록. 새 합계·부호 변환·이익 효과 계산·쓰기 없음. 예외는 입력 계약 오류만 전파. 상위·하위 금액 중복 합산 금지, 합계 일치만으로 분류 완료·미회신·실현 가능 개선액을 판정하지 않음 |
| `ReportExplanationService.itemMonthOf` | 연도·기준월·비교 enum → 기존 업무 규칙의 대상 연월 또는 null. ACTUAL은 기준월, ESTIMATE는 다음 월이며 12월이면 null. Agent와 기존 서비스가 같은 기간 규칙을 사용. 새 조회·저장·부작용 없음 |

내보내기 파일은 해당 성공 미리보기의 채운 값을 재사용한다. 따라서 export 시점의 재조회 값으로
미리보기 숫자를 바꾸지 않는다. 근거가 달라졌으면 파일을 준비하지 않고 재조회를 요구한다.
`saved=false`는 업무 데이터·영구 보고서가 저장되지 않았다는 뜻이며 `ready=true`이면 실제 메모리
파일이 준비된 상태다. 사용자 클릭 후 인증 다운로드만 실행한다.

| 검증 정의 | 입력·검증 목적·출력·예외와 부작용 |
| --- | --- |
| `DecisionReportToolsTest.prepare/observeTemplates/observe/tree` | 합성 틀·원장·mock 서비스 → 테스트 Run·JSON 및 성공 관찰 구성. 테스트 메모리만 변경하며 DB·AI·파일 호출 없음 |
| `exposesOnlyBoundedTemplateMetadata/requiresObservedTemplateVersionBeforeFill/fillsSelectedTemplateAndChecksFreshSourceBeforeAndAfter` | 자료 틀 메타데이터 상한·선행 목록 버전·기존 값 채우기와 전후 guard 호출 검증. 반환 없음, 실패는 assertion; mock 호출만 기록 |
| `rejectsWrongSourceAndMissingData/rejectsSqlOtherPeriodsAndQueryBlocksBeforeApiCall` | 잘못된 source·상태·블록 및 SQL/metricId·기간·범위 밖 조직 거부 검증. 미지원 입력이 데이터 API까지 도달하지 않는지 확인. 실패는 assertion, 외부 부작용 없음 |
| `exportsOnlyObservedPreviewWithoutRefillingOrSaving/refusesChangedSourceAndUnknownObservationBeforeExport` | 실제 성공 미리보기 재사용·파일 메타데이터 연결·근거 변경/미조회 내보내기 거부 검증. 채우기 재호출·업무 저장 없이 mock 메모리 artifact만 사용 |
| `DecisionReportBasisGuardTest.jdbc/snapshot` | 합성 마스터·조직·제출본·계획·변경 감지 값 → JdbcTemplate/ResultSet mock과 Snapshot. SQL을 실행하지 않으며 설정 오류만 전파 |
| `rejectsOldMasterEvenWithSameMonthLabel/rejectsDifferentSourceOrganizationAndSubmission/detectsPlanAndContentsChangeWhilePreservingVersionLabel` | 같은 연월 라벨의 다른 master·범위 불일치·계획/소명 원천 변경 차단 검증. 반환 없음, 실패는 assertion; DB·파일 없음 |
| `DecisionReportArtifactTest.prepare/preservesPrivateBytesAndRejectsAnotherOwner/expiresAtTheDeclaredDeadline` | 합성 사용자·시계·바이트 → 소유자 검사·입출력 배열 복사·정확한 TTL 경계 검증. 반환 없음, 실패는 assertion; 메모리만 사용 |
| `checksRevokedRoleAndInactiveUserAgain/boundsMemoryAndPerUserArtifacts/sendsNoStoreDownloadWithoutFilenamePathOrHeaderInjection` | 역할 철회·비활성·용량 상한·파일명 정제·다운로드 헤더 검증. 새 역할 DB는 mock이며 실제 인증 요청·디스크 파일 없음 |
| `ReportFilledExportTest.rendersObservedWonAndSourceWithoutCallingAiAgain` | 서버 관찰의 정밀 원 금액·출처 → 메모리 POI XLSX 재열기 → 숫자·정보 시트·미리보기 블록 대조 검증. 기존 AI/metric 서비스 미호출 확인. assertion/IO 오류 전파, workbook/stream 종료, 디스크 저장 없음 |
| `ReportFilledExportTest.preservesDecimalAndLargeValuesAcrossAllCellPaths/assertRenderedValue` | 소수·음수·15자리/초과 정수·원문 SQL 문자열을 담은 표/차트/카드 → 기존 export와 exportFilled의 메모리 XLSX 재열기 → 실제 CellType·DataFormatter 표시·문자열 원문 대조. 정수 숫자 셀 유지와 소수/큰 정수 텍스트 보존·수식처럼 보이는 문자열 미실행 검증. 실패는 assertion/IO 오류, 외부 API는 mock이며 파일·DB 없음 |
| `DecisionExplanationToolsTest.setup/data/empty/org/card` | 합성 월·소명·조직 → mock 업무 서비스·Run·응답 JSON. 테스트 메모리만 사용하고 원천 DB 접근 없음 |
| `distinguishesUnclassifiedAndReviewingEvenWhenSignedTotalsMatch/preservesGlobalTotalsAndPagesOnlySelectedOrganizationDetails/rejectsChangedSourceAndOrganizationsOutsideMaster/exposesEstimateTargetMonthAndDecemberAbsence` | 미분류·수락 전 항목·전사 합계와 조직 상세·페이지·변경 원천/범위·추정 대상월 계약 검증. 실패는 assertion, 실제 DB/모델/파일 없음 |
| `preservesExactLedgerJsonAfterHttpSerialization` | 빈 결과와 미분류 수락 결과 → ObjectMapper 직렬화/재파싱 → JsonNode 전체 동등성과 int 수량 검증. LongNode→IntNode 차이로 실제 원장이 거부되던 회귀 방지. 검증 완화·원문 수정 없이 메모리 바이트만 사용 |
| `ai/tests/test_assistant_report_tools.report_observation/overview_observation` | 도구명·인덱스 → 같은 고정 기준의 합성 보고서/소명 관찰. 파일·DB·실제 모델 호출 없음 |
| `AssistantReportToolTests.test_arguments_preserve_defaults_and_reject_scope_or_payload_injection/test_catalog_exposes_new_tools_after_plan_without_changing_control_contract` | 새 인자 기본값·범위·추가 필드 거부와 plan 이후 21개 업무 도구 노출 검증. 반환 없음, 실패는 assertion; 제어 도구 계약 변경·외부 부작용 없음 |
| `test_report_paths_and_decimal_values_are_original_and_not_generated/test_overview_keeps_full_scope_unclassified_and_page_limits` | 보고서 원문 경로·십진 값·소명 전사/상세 범위·미분류·페이지 표시 검증. 인용 금액 생성·합계 재계산 없음 |
| `test_native_report_sequence_finishes_with_actual_export_readiness/test_export_failure_has_no_download_citation_or_completed_claim` | 가짜 모델·callback으로 실제 LangGraph의 목록→미리보기→파일 준비 및 실패 흐름 실행. 성공한 export만 다운로드 근거로 사용하는지 검증. assertion 실패 외 예외 전파, 실제 API/파일 없음 |
| `ai/tests/test_report_data_source.ReportDataSourceTests.test_returns_actual_fill_source_without_changing_existing_blocks/test_reports_returned_period_instead_of_copying_requested_period/test_missing_source_is_null_without_guessing_from_request/test_invalid_returned_source_shape_is_not_accepted` | mock fill_report의 실제/누락/잘못된 version·base → source·기존 블록 계약 검증. 요청 기간을 출처로 추정하지 않음. 반환 없음, 실패는 assertion; DB·파일 없음 |
| `test_http_contract_preserves_request_and_returns_nullable_source` | TestClient·mock data → 기존 `/v1/data` 요청 및 nullable source HTTP 응답 검증. 프로세스 내 테스트 요청만 수행하고 외부 서버·DB·파일 없음 |

## 대화형 Agent — 프론트 질문·출처·업무 연결

정의 경로는 `frontend/src/prototype/` 기준이다. 질문 화면은 확정 마스터만으로도 조회할 수 있고,
저장 분석이 있으면 그 분석의 ID·revision을 같이 전송한다. 도구 선택은 서버 Agent가 수행하며
프론트는 실제 응답의 실행 내역만 표시한다. 질문으로 저장·승인·발송을 자동 실행하지 않는다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `decision-conversation-api.conversationKey` | master·analysis ID·revision → 기준별 화면 이력 키. 부작용 없음 |
| `conversationHistory/historyExecutionContext` | 완료·실패·부분 조회 문답 → 최근 최대 8개 user/assistant 메시지, 각 2000자. 이전 질문·허용 도구/상태와 검증된 요구 질문/상태·종류별 번호가 붙은 짧은 finding 문구를 문맥으로 전달. 인용·관찰 원문·원문 수치는 제외하고 이전 분석이 현재 사실 근거가 아님을 명시 |
| `successfulObservations` | 응답 → SUCCESS이며 master/analysis/revision/year/baseMonth가 같은 중복 없는 관찰. 완료 실패와 관계없이 실제 조회 결과 표시 |
| `observationForExecution` | 현재 기준 문답·실행 ID·관찰 ID → 해당 문답의 성공 관찰 또는 null. 반복되는 obs-1 등을 다른 실행 원문으로 대체하지 않음 |
| `observationExplanations` | 승인 소명 관찰 → 최대 20개 원문 본문·근거 ID·검토 시각 카드. 요약·문장 추가·저장 없음 |
| `assistantPayload` | 고정 기준·선택 분석·질문·이력 → 공개 assistant 요청 DTO. 필수 기준·질문 길이·분석 master 불일치 Error |
| `validateAssistantResponse` | 응답·원 요청 → mode/status 및 master·analysis·revision 일치 검사. 기준 불일치는 Error. 같은 기준에서 brief만 잘못되면 원문 관찰 보존·brief=null·FAILED와 고정 분석 실패 안내/한계를 담은 사본 반환. 잘못된 모델 answer는 숨기며 성공 관찰 없는 경우 자료 확보를 주장하지 않음 |
| `assistantStatusLabel` | 실제 mode/status/brief → 한도 우선 상태 문구. LIMIT_REACHED는 조회 횟수가 아닌 답변 처리 한도, UNAVAILABLE·FAILED는 답변 생성 중단으로 표시하며 모델 미설정·시간 초과·검증 실패를 임의로 추정하지 않음. 구체 원인은 서버의 안전한 answer를 유지하고 원문 관찰·응답은 변경하지 않음 |
| `assistantExecutionSummary/assistantIncompleteReason/assistantCoverageLabel` | 같은 기준의 성공 조회 수와 실행 상태 → 조회 성과·답변 완료를 분리한 문구 / 실패·한도 응답의 안전한 answer / 검증된 요구 수. 모든 개별 요구가 답변돼도 중단 실행은 전체 미완료로 표시하며 문자열로 원인을 추측하거나 질문 축소를 강요하지 않음 |
| `citationValue/answerCitations` | 관찰·RFC6901 경로·quote → 자체 스칼라 및 검증 인용. prototype·객체 경로 거부, 숫자는 부호 포함 전체 문자열 일치, 일반 텍스트만 부분 인용, null 보존. 금액 표시만 억원으로 변환 |
| `detailCitationOrigin` | 상세 읽기 관찰·인용 경로·현재 성공 관찰 → 원천 도구·원래 필드의 표시 의미. /data/value 인용도 원천 원 단위 금액 서식을 유지하고 출처 자체는 실제 상세 관찰에 연결. 조회·원문 변경 없음 |
| `observationFieldLabel` | 필드·원천 도구 → 표시 제목. monthly_pnl의 actual/actualWon은 해당 월 실적으로 표시해 연간 전망과 구분. 상세 관찰 인용도 원천 도구 의미 유지 |
| `analysisBrief` | 응답·선택 현재 질문 → 근거·요구 항목·상태를 검증하고 표시 라벨/정밀 인용/미해결 목록/answeredCount를 추가한 사본 또는 null. 요구/설명 한도·ID·현재 부분 인용·실제 finding 참조·해석의 uncertainty·미해결 질문 검사. 형식 오류 Error, 재계산·저장 없음 |
| `briefText/citationIdentity/unansweredRequirement` | brief 문자열/인용/요구 항목 → 문자열 유효 여부·인용 조합 키·미해결 여부. analysisBrief의 형식·중복·상태 검사를 보조하며 원문 응답 변경이나 부작용 없음 |
| `findingKindLabel/requirementStatusLabel` | 계약 kind/status → 확인된 사실·근거 해석·검토 가설 / 답변됨·추가 확인·현재 범위 밖 라벨. 새로운 판단·쓰기 없음 |
| `answerActions` | 서버 nextActions → 세 개 허용 업무 탭 탐색. 알 수 없는 동작 제거, 상태 변경 없음 |
| `reviewDraftSource` | 요청 초안 관찰·현재 분석 → 기존 요청 작성 원천. basis와 data revision·조직·단일 원천을 확인하며 효과 금액·기한을 만들지 않음 |
| `observationCell` | 필드·원문·도구 → 정밀 억원·한국어 상태 표시. 원 단위는 Won 접미사 및 기존 HOME 도구 필드 계약으로 식별. OP 차이 부호와 서버의 방향·유불리를 보존. 원본 변경 없음 |
| `observationTables/displayRow/isScalar/scalarRow` | 관찰·정렬 방식 → 기존 ReportDataTable 표시용 복사. 서버 비교 요약 우선, 중첩 조직 이름·코드, 최대 4표·20행·8열. 기본 부호 차이 내림차순, 생략 한도와 접힌 원문 위치 표시 |
| `rowsTable/byDifference` | 행·필드·정렬 기준 → 정확한 십진 문자열의 부호/절댓값 내림차순과 누락 후순위 표. 원본 수치 재계산 없음 |
| `monthlyPnlTables/reportItemTables` | 월간 회사·조직 요약 / 보고 항목의 중첩 facts → 정밀 금액 표. 월 실적은 연간 전망과 분리하고, 상세 항목은 동일 제출본 계획 비교·원천 상한·개선 가능액 아님을 명시. 원문·금액 변경 없음 |
| `goalPreviewTables` | 저장 없는 목표 관찰 → 목표·현재 전망·부족액·초과액 표. saved=false와 전망 비교의 의미 표시, 목표 저장·계산 없음 |
| `askAssistant` | 인증 api·payload·AbortSignal → 공개 POST assistant·응답 기준 검증. HTTP/계약 오류 전달, 조회·보고서 준비·초안 Tool 실행. 업무 저장·발송·승인은 수행하지 않음 |
| `DecisionConversationPanel.currentMaster/scopeKey/basisLabel` | 부모 분석·기준 → 고정 master·분리 키·기준 이름. 계산·저장 없음 |
| `DecisionConversationPanel.hasOrganizationResults` | 같은 실행의 성공한 조직 관찰 여부 → 부호 차이/절댓값 정렬 선택기 표시 |
| `DecisionConversationPanel.briefByTurn/findingSeverity` | 현재 기준의 문답·질문 → 검증된 brief Map / 설명 종류별 PrimeVue 표시. 요약·설명·불확실성·미해결 질문을 연결하고 원문은 접힌 조회 자료로 유지. 출처는 해당 turn ID·observation ID 쌍 사용 |
| `DecisionConversationPanel.reportResults` | 현재 문답 → successfulObservations·reportToolResults의 검증된 보고서·파일·소명 결과. 다른 실행의 preview와 파일을 합치지 않으며 API 호출·금액 계산 없음. 잘못된 형식은 결과의 invalidCount로 표시 |
| `decision-agent-api.isReadOnlyPreviewError/startAnalysisAction` | 정확한 `READ_ONLY_PREVIEW` 오류만 조회 전용으로 인식하고 목표 비교 또는 기존 저장 동작 하나만 호출. 일반 403·503이나 문구만으로 권한·환경을 추정하지 않음 |
| `goalPreviewQuestion/canStartGoalPreview` | 폼의 마스터·연도·정밀 억원 목표 → 목표 대비 부족·초과액과 조직별 계획 차이의 두 조회 요청 및 실행 가능 여부. 목표 형식·상한·현재 기준을 검증하고 기존 질문 초안·실행 중 요청을 보존. 고정 마스터·저장 없음·보호 제약 및 개선 효과 미적용은 API와 조회 전용 폼 안내에서 유지하며 모델 질문에 정책 설명을 중복하지 않음 |
| `LiveDecisionAgentPanel.previewCurrentGoal/requestSavedAnalysis/requestCreate` | 조회 전용이면 대화 공개 메서드로 비교하고 정상 환경이면 기존 생성 흐름 실행. 조회 전용 경로에서 분석 생성 API를 호출하지 않음 |
| `DecisionConversationPanel.requestGoalPreview/sendQuestion/revealConversation` | 확인한 목표 질문 또는 일반 질문 → 동일한 조회 Agent 요청·메모리 문답. 폼 비교는 보고서 실행 이벤트로 연결하며 대화로 자동 이동하지 않음. 초안 충돌·입력 오류 때만 대화 위치를 안내하며 기준 변경 시 요청 중단 |
| `DecisionConversationPanel.publishExecution/openObservation` | 현재 문답 → 실행 ID를 포함한 PENDING/RESULT/ERROR 또는 기준 전환 IDLE 이벤트. 보고서 출처는 현재 기준의 정확한 실행 ID·관찰 ID 쌍에 해당하는 성공 관찰만 원문 창으로 연결. 서버 재조회·저장 없음 |
| `changeScope` | 새 기준 키 → 이전 요청 중단·세대 증가·화면 이력 교체. 최근 4개 기준·각 8문답 메모리만 유지하며 오래된 내용 제거 안내. 서버 저장 없음 |
| `submitQuestion/cancelQuestion/dispose` | 질문 → payload·읽기 요청·실제 답변 / 중단 / 화면 해제. AbortSignal과 세대로 다른 기준의 늦은 응답 차단 |
| `selectMaster/openSource/navigate` | 명시적 사용자 선택 → 기준 선택 이벤트·출처 창·기존 업무 탭. 자동 업무 변경 없음 |
| `draftRequests/prepareDraft` | 현재 분석과 일치하는 초안 관찰 → 요청 원천 목록·부모 prepareWorkRequest. 사용자 확인·기한 입력·저장·전달은 기존 업무 화면에서 각각 수행 |
| `statusLabel/statusSeverity/toolStatus` | 실제 서버 mode/status → assistantStatusLabel 기반 한국어 상태·색상. 한도와 답변 중단을 구분하고 고정 모델 불가 배너로 서버 원인 안내를 덮지 않음. UNAVAILABLE를 완료로 표시하지 않으며 수행하지 않은 진행 단계 생성 없음 |
| `rawDetails` | 관찰 → 접힌 JSON 원문 최대 24000자. 표시 한도 초과는 명시하며 원본은 메모리에 보존 |
| `LiveDecisionAgentPanel.api` | 경로·옵션 → 기존 인증 store.api에 화면 수명과 자식 요청 AbortSignal을 결합해 전달. JSON 요청과 blob 다운로드 옵션을 보존하고 HTTP/AbortError 전파. 명시한 요청만 전송하며 화면 해제·기준 변경 중 취소 지원 |
| `selectConversationMaster/openConversationTab` | 분석 전 master 공유 / 허용 탭 이동. 계산 없는 시나리오는 후보 탭과 실행 안내로 연결하며 자동 계산 없음 |
| `LiveDecisionAgentPanel.previewScope/previewReport/previewBaselineLabel` | 현재 폼·선택 분석·실제 대화 실행 → 보고서 범위와 투영 결과·기준명. 업무 계산·저장 없음 |
| `LiveDecisionAgentPanel.acceptPreviewExecution/openPreviewSource` | 실행 이벤트 → 보고서 메모리 교체·폼 실행 시 보고서 위치 이동. 원문은 실행 ID·관찰 ID 쌍으로 대화의 기존 출처 창에서만 표시 |
| `DecisionPreviewReport.currentGoal/organizationRows/sourceRows` | 검증한 투영 결과 → 목표·최대 5개 조직·출처. 결측을 임의 수치로 대체하지 않음 |
| `DecisionPreviewReport.currentBrief/findingSeverity` | 현재 READY/PARTIAL 투영 → 분석 요약·설명·불확실성·요구 항목 / 종류별 PrimeVue 표시. EMPTY·LOADING·STALE에서는 이전 brief 숨김. baseline 목표 판단과 모델 요약을 구분하며 각 설명의 실제 출처 연결 |
| `DecisionPreviewReport.currentReportTools/explanationEvidenceCaption` | READY/PARTIAL의 검증 toolResults → 보고서 도구 표시 / 실제 overview.items의 explanationId 합집합 → 조회한 소명 원문 건수 문구. 전사 summary를 원문 개수로 사용하거나 별도 approved_explanations 건수와 더하지 않음. 다른 상태에서는 이전 자료 숨김, 예외·API 호출·원문 변경 없음 |
| `DecisionPreviewReport.money/longMoney/signedMoney` | 원 단위 문자열 → 정밀 억원·긴 금액 서식·부호 표시. 반올림·금융 계산 없음 |
| `DecisionPreviewReport.judgment/judgmentDetail/differenceAmount/differenceLabel` | 실제 상태·백엔드 목표 판단 → 핵심 문구·기존 차이 값·지표명. 목표 미조회 때도 실제 파일 준비·보고서 미리보기·소명 현황·빈 자료 틀 목록에 맞춰 안내하며 오류·기준 변경·미조회와 구분. 숫자·완료 상태를 생성하거나 API를 호출하지 않음 |
| `DecisionPreviewReport.directionClass/planDirection/openSource` | 서버의 손익 영향·증감 방향 → 색상·한국어 판단 / 출처 클릭 이벤트. 승인·저장·새 조회 없음 |
| `DecisionPreviewReport.organizationEmptyText` | 실제 조회 조직 수·표시 상태 → 미조회와 조회 결과 0건을 구분한 안내 |
| `DecisionPreviewReport.organizationCaption` | 조직 조회 출처·현재 표시 행 → 전체 조직 손익과 차이 상위 조회의 범위·정렬 안내. profit_drivers만 있으면 연간 전망 미조회·조회된 조직 안의 차이 순서임을 표시하며 전체 순위나 조직 수를 추정하지 않음 |
| `decision-preview-result.buildPreviewResult/emptyResult` | 현재 범위·실행 → 같은 기준의 SUCCESS 관찰·검증 brief·실행 status·조회 성과·안전한 중단 원인·executionId·검증 toolResults를 담은 단일 보고서 DTO 또는 금액/brief/toolResults 없는 상태. EMPTY·LOADING·READY·PARTIAL·STALE·ERROR 구분. 성공 관찰 없이도 유효한 NEEDS_INPUT brief는 질문이 있는 PARTIAL. 답변이 중단돼도 실제 보고서·파일 준비 관찰은 PARTIAL에 보존. 월간/보고항목/보고서·소명 도구 수치를 연간 목표/조직 표에 합산하지 않으며 기준 변경 시 이전 결과 숨김. API·DB 호출 없음 |
| `matchesScope/matchesForm/normalizedGoal` | 마스터·분석 revision·연도·정규화한 폼 목표 → 현재 입력과 실행의 일치 여부. 대화에서 실제 조회한 목표를 폼 값으로 덮지 않음 |
| `observedGoal` | saved=false·KRW·같은 연월·정밀 금액의 성공 관찰 → 원문 목표 비교. 금액 누락은 null, 부족액·초과액 재계산 없음 |
| `observedOrganizations/byPlanDifference` | 성공한 조직 요약 → 정밀 십진 비교로 정렬한 상위 5개·전체 기준 조직 수. 원본 불변, 누락은 후순위 |
| `observedPlanDifferences` | 같은 기준의 SUCCESS profit_drivers.items → 정밀 opDiff와 조직 ID/이름을 보존한 최대 5개 행. organization_pnl 자료가 없을 때만 대체하며 현재 전망·전체 조직 수·방향/유불리는 추정하지 않음. total은 금액이므로 개수로 사용하지 않고 원문 출처 ID 유지 |
| `observedExplanationCount` | 같은 기준의 SUCCESS approved_explanations 관찰 전체 → 실제 items의 refId 합집합 개수. refId는 DecisionResearchStore가 review_explanation 전역 기본키로 만들므로 조직·조회별 복합키를 추가하지 않음. total이나 마지막 조회 건수로 대체하지 않고 미조회·식별 불가=null, 성공 빈 조회=0. 원본 변경 없음 |
| `moneyText/textOrNull/dateText/countOrNull` | 원문 값 → 형식 검증 값 또는 null. 조회 시각을 현재 시각·마스터 기준일로 대체하지 않음 |
| `warningTexts/appendWarnings` | 실제 제한·관찰 경고 → 중복 없는 표시 목록. 새 목록만 갱신하며 원본 응답 불변 |
| `decision-report-tools.reportToolResults/sameBasis` | 관찰 목록·응답 context → 같은 master/연월/analysis/revision의 SUCCESS만 중복 없이 분리한 templates/previews/artifacts/explanations·invalidCount / 기준 일치 여부. export는 같은 실행의 previewObservationId·틀 버전이 맞을 때만 표시. 형식 오류는 숨김 개수로 남기며 예외·새 계산·API 호출 없음 |
| `validTemplate/validPreview/validBlock/validPeriod` | 자료 틀 메타데이터·채운 블록·현재 기준 → ID/버전·블록 중첩 배열·데이터 상태·고정 연월/master/sourceVersion 유효 여부. 잘못된 형식은 false, 원문 텍스트를 HTML로 해석하거나 결측을 채우지 않음. 원본 변경·부작용 없음 |
| `validOverview` | 소명 결과·context → 비교 종류·대상 기간·전사 수량·원 금액 문자열·분류 소계·상세 원문·페이지 계약 유효 여부. 오류는 false. 합계·이익 효과·미회신 여부를 재계산하거나 추정하지 않음 |
| `validArtifact/artifactExpired` | 파일 메타데이터·선택 현재 시각 → UUID·틀/마스터·ready/saved·XLSX 종류·파일명·크기·만료 계약 / 만료 또는 형식 오류 여부. 잘못된 값은 false/만료로 처리하며 URL·파일 접근 없음 |
| `fetchReportArtifact` | 인증 api·검증 artifact·AbortSignal·현재 시각 → 고정 `/api/v1/decision-agent/report-artifacts/{artifactId}` GET의 XLSX Blob. 만료·MIME/바이트 수 불일치·HTTP·취소 오류 전파. 기존 `live-api.createApiClient`의 인증 blob 경로를 재사용하며 임의 URL·DB 변경·파일 저장 없음 |
| `saveReportBlob` | 사용자가 다운로드를 누른 검증 Blob·파일명·DOM·URL 구현 → 임시 링크 클릭 후 링크·객체 URL 해제. DOM/다운로드 오류 전파, finally에서 정리. 사용자 브라우저의 다운로드만 시작하며 자동 클릭·외부 발송 없음 |
| `reportToolMoney/text/count/positive/money` | 원 금액 문자열 → 기존 정밀 억원 서식 또는 대시 / 문자열·비음수/양수 안전 정수·원 금액 형식 → boolean. 예외·금액 합산·이익 영향 변환·부작용 없음 |
| `DecisionReportToolResults.hasResults/source` | 검증 결과 → 카드 표시 여부 / 실제 관찰 ID → 부모 출처 이벤트. invalidCount도 숨긴 자료 안내로 표시. API 호출·새 근거 생성·예외 없음 |
| `DecisionReportToolResults.download/resetDownloads` | 사용자 선택 artifact → 중복 실행 방지·인증 fetchReportArtifact·saveReportBlob·완료/오류 상태 / 기준 변경 → 세대 증가·진행 요청 abort·상태 초기화. 늦게 도착한 Blob은 저장하지 않고 만료/HTTP 오류는 화면에 표시. 명시한 다운로드만 수행 |
| `DecisionReportToolResults.updateNow/mount/dispose` | 현재 시각 → 만료 표시 갱신 / 마운트 → 1초 타이머 / 해제 → 요청 중단·타이머 해제. 메모리/타이머만 변경하고 새 API 호출 없음 |
| `DecisionReportToolResults.hasBlockContent/missingReasons` | 실제 채운 블록 → 내용 존재 여부·기존 결측 사유 텍스트. 표/차트는 기존 보고서 renderer를 재사용하며 원문 HTML 해석·숫자 보충·예외/부작용 없음 |
| `DecisionReportToolResults.categoryTable/reviewingTable/categoryName` | 검증 overview·분류 ID → 기존 ReportDataTable용 분류/수락 전 항목 표·실제 분류명 또는 미분류 안내. 상위 소계 표시·원 Gap 부호 보존. 전사/상세 합계 결합·개선 효과 생성·API 호출 없음 |

호출은 `질문 → assistantPayload → askAssistant → 서버 동적 도구 루프 → 기준 검증 →
실제 호출 내역·analysisBrief/answerCitations → 분석 설명·요구 항목·observationTables/ReportDataTable`이다.
조회 전용 보고서는 같은 실행의 `publishExecution → acceptPreviewExecution →
buildPreviewResult → DecisionPreviewReport`로 연결한다. 출처는
`openPreviewSource → openObservation → observationForExecution`에서 실행 ID와 관찰 ID를 함께 검사한다.
검증된 요청 초안은 `reviewDraftSource → prepareDraft → prepareWorkRequest →
DecisionWorkflowPanel`로 이어지고 사용자가 내용·기한을 확인해 직접 저장한다.

`decision-conversation-api.test.js`는 이력 상한, 기준 분리, 숫자·null 인용, 원 금액 정밀 표시,
조직 이름, 초안 revision, HTTP 중단 신호를 검증한다. `report-display.test.js`는 실제 PrimeVue
HelperSet에서 반복 부모 key=0과 조건부 그룹의 충돌로 본문 열이 두 번 수집되는 경우를 재현하고,
ReportDataTable의 명시적 헤더 그룹 키가 중복을 없애는지 확인한다. 기존 병합 셀 SSR 검증도 유지한다.
`decision-preview-result.test.js`는 기준·목표 변경, 정밀 정렬, 미조회와 0건, 부분 실패·조회 시각,
빈 근거의 확인 질문, 잘못된 분석 설명을 숨겨도 성공 수치·출처가 유지되는지 검증한다.
요약 검증 중단 시 개별 설명·안전한 중단 원인을 PARTIAL로 보존하고, 월간 관찰이 연간 전망 표에
섞이지 않는지도 검사한다. 월간 표·인용의 기간 명칭과 보고 항목별 동일 제출본 계획·원천 상한 안내,
전체 답변 미완료 표시는 합성 응답으로 검증한다.
`DecisionPreviewReport.test.js`는 SSR에서 실제 요약·사실/해석/가설·불확실성·미해결 질문·각 출처,
HTML 이스케이프와 기준 변경·조회 중 이전 숫자/출처/brief 숨김을 확인한다. 대화 회귀는 존재하지 않는
근거·finding 참조·불확실성 누락·미해결 COMPLETED 거부, 번호로 가설을 참조하는 후속 문맥,
반복되는 관찰 ID의 실행별 분리도 검사한다. 2026-11-27 develop `cdbf5e7` 통합 후 전체 프론트 검증은 224건과 빌드 통과다.
이 결과는 실제 모델 응답 품질이나 업무 DB의 최신 데이터 검증을 대신하지 않는다.
합성 브라우저 확인 및 이전 실제 DB·모델 왕복 기록은 현재 brief 계약의 실제 모델 검증과 구분한다.

보고서·소명 도구 추가분의 검증 함수는 다음과 같다. 아래 테스트는 별도 명시가 없으면
합성 입력을 메모리에서 처리하고 결과를 반환하지 않으며 불일치 시 assertion으로 실패한다.
실제 업무 DB·모델·파일 다운로드는 호출하지 않는다.

| 검증 정의 | 입력·검증 목적·예외와 부작용 |
| --- | --- |
| `decision-report-tools.test.observation/preview/artifact/overview` | 도구명·관찰 ID·선택 patch → 고정 기준 합성 관찰·자료 틀·파일 영수증·소명 현황. 원천 파일·DB 생성 없이 테스트 메모리만 구성 |
| `artifactBinding/partialExport` | 같은 실행의 정확한 preview 연결·master/틀 버전·블록 형식 검사, 답변 중단 시 성공 파일 보존과 PENDING/기준 변경 시 숨김 검증. 금액·실행 상태 재계산 없음 |
| `explanationContract/toolHistory` | 소명 전사/선택 상세·정밀 금액·대상 기간 보존과 후속 대화에 새 도구 이름만 남고 파일 식별자/메타데이터가 유출되지 않는지 검증. 원문을 HTML로 실행하거나 합산하지 않음 |
| `downloadContract/api/wrongType/cancelDownload/lateApi` | 합성 Blob·API·AbortController → 고정 URL·만료·MIME·크기·늦은 응답 취소 검증. helper는 테스트 호출/중단만 기록하며 실제 HTTP·다운로드 없음 |
| `authenticatedDownload/fakeFetch/token/clear` | 기존 `createApiClient`·합성 세션·mock fetch → 인증 헤더와 blob 전송 경로 검증. 정상 흐름에서 인증 초기화를 호출하면 assertion. 전역 fetch는 테스트 후 복구하며 외부 접속 없음 |
| `cleanupDownload/remove/click/createElement/appendChild/createObjectURL/revokeObjectURL` | 가짜 DOM·객체 URL → 클릭 성공/오류 모두 링크·URL 해제 검증. 반환은 mock별 객체/표시값, 클릭 실패 예외는 테스트가 확인. 이벤트 배열만 변경하고 실제 브라우저 파일 생성 없음 |
| `DecisionPreviewReport.test.sfcModule/reportComponent/renderReport/reportData/reportBrief` | Vue 소스·합성 보고서 → 기존 renderer와 자식 컴포넌트를 포함한 메모리 SFC/SSR HTML·검증 입력. 소스 읽기·컴파일/렌더링 오류 전파, 임시 모듈/파일 쓰기 없음 |
| `DecisionPreviewReport.test.reportTools/observation` | 합성 목록·미리보기·파일·소명 → 실제 SSR에서 표·파일명·출처·소계/미분류/페이지 한계 및 실패 답변에서도 도구 결과 표시 검증. READY/PARTIAL 외 상태에서는 이전 자료 숨김, 소명 원문은 explanationId로만 중복 제거하고 전사 수량/다른 도구 수량과 합산하지 않음 |
| `DecisionPreviewReport.test.emptyTemplates` | 빈 실제 목록 관찰 → 보고서 자료 틀 없음·추가 입력 안내와 파일 미생성 표시 검증. 비어 있는 결과를 성공 보고서나 미조회로 대체하지 않으며 외부 부작용 없음 |

## 로컬 화면 확인용 임시 실행 도구

아래 파일은 사용자 승인 경로 `/private/tmp/pl-agent-verification/`의 임시 도구이며
제품 코드·배포 구성에 포함하지 않는다. 각 함수의 목적·Args·Returns·Raises·Side Effects는
해당 임시 파일의 한국어 명세에도 기록한다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `readonly-agent-proxy.py: ReadOnlyPreview.respond_problem/proxy/log_message` | 루프백 요청 → 조회·메모리 로그인·저장 없는 대화만 전달, 나머지 변경 요청 403. 고정 오류 JSON·로그 생략. HTTP 통신만 수행. 실제 RDS 읽기 검증 시 18081에서 재실행하며, 미적용 저장 분석 목록은 503 안내 반환 |
| `preview-server.cjs: readFixture/readBody` | 기존 검증 스크립트·HTTP 요청 → 메모리 fixture·크기 제한 JSON. 파일 읽기·본문 오류 가능. 브라우저 실행 코드·실제 DB 연결 없음 |
| `previewResponse/previewHtml/previewLabels` | 합성 응답·기존 dist 문자열 → 고정 예시 안내·전역 합성 배너·합성 로그인·예시 문구. 원본 dist 파일은 변경하지 않음 |
| `serve/main/failure` | 루프백 정적 파일·합성 API 요청 처리 / 5180 서버 시작 / 오류 콘솔 표시. CSP로 외부 연결 차단. 제품·DB·모델 호출 없이 메모리 예시만 사용 |

## 단일 보고서 작업공간·심층 도구·품질 진단

2026-11-30 변경은 [보고서 작업공간](agent-report-workspace.md), [업무 조회 도구](agent-business-tools.md),
[AI 작업공간 계약](../../ai/docs/agent-workspace.md), [화면 작업공간](agent-workspace-frontend.md)의 함수별 명세·호출 관계를 함께 따른다.
기존 `LiveDecisionAgentPanel`의 분석 저장·후보·실행 업무 함수는 `DecisionAdvancedWorkbench`로 이동했다.
기본 진입점은 `LiveDecisionAgentPanel.openAdvanced/openWorkspace`가 보고서 화면과 기존 업무 화면을 전환한다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `DecisionWorkspaceController.basis/create/session/start/run/export/response` | 현재 인증 사용자·유효 요청 → 서비스 호출 및 no-store 응답. 기준 조회·세션 생성·실행 접수/복구·메모리 파일 준비. 권한/만료/충돌 예외 전파. 업무 DB 쓰기 없음 |
| `DecisionWorkspaceService` 생성자·`State/Job` 생성자 | 의존성·기준·소유자·원요청 → 제한 작업자와 내부 메모리 상태. 네트워크·파일 생성 없음 |
| `DecisionWorkspaceService.basis/create/session/run` | 선택 연도/마스터/세션/실행 → 최신 확정본 제안·고정 기준 세션·진행 상태. 활성 PLANNER·소유권·TTL 확인, 읽기만 |
| `DecisionWorkspaceService.start/execute` | 메시지·revision·요청 키 → 중복 없는 비동기 Agent 실행. 동일 기준을 실행 전후 재검증하고 검증 결과만 보고서로 반영. 실패하면 이전 보고서 보존, 오류 코드·관찰 별도 유지 |
| `DecisionWorkspaceService.historyText/previousInputs` | 직전 검증 응답 → 근거가 아닌 이전 대화 문맥·계산 입력. 결과 수치·인용 ID를 새 원장으로 재사용하지 않음. 가정 입력은 미확인 상태 유지, 최대 12KB |
| `DecisionWorkspaceService.export` | 소유자·현재 revision → 동일 보고서의 메모리 XLSX 영수증. 진행 중/낡은 revision/권한 오류 거부, 사용자 클릭 시에만 파일 준비 |
| `DecisionWorkspaceService.require/view/phase/expire/missing/close` | 상태·사용자·시각 → 권한·TTL 검사/DTO/진행 단계/공통 404/작업자 종료. 메모리 상태와 작업자만 변경 |
| `DecisionWorkspaceReport.compose/export/sheet/row/flatten` | 검증 응답·기준 → 공통 보고서·XLSX. 질문별 상태·최종 판단·원문 인용·전체 JSON 경로·빈 컨테이너 보존, 모든 금융 문자열 정밀 유지. 과대 원장/셀은 명시 오류, 디스크 없음 |
| `DecisionBaselineLoader.recent` | 인자 없음 → 기간·버전 내림차순 확정본 최대 100개. DB 읽기, 현재 연도를 추측하지 않음 |
| `DecisionAssistantService.ask` 추가 오버로드 | 서버가 보관한 보고서 문맥 → 기존 읽기 Agent. 내부 전송 실패와 응답 검증 실패 진단을 구별, 활성 권한·기준 종료 검사 유지 |
| `DecisionAssistantResponseValidator.diagnostics/integer/unavailable` | AI 진단+실제 원장+brief → 개수·범위·안전 코드 검증 또는 보존된 실패 관찰. 모델 최대 32회·도구 최대 64회·표시 시간 최대 480000ms를 실제 실행 설정 범위와 맞춤. 정수 범위 실패는 원문·값 없는 VALIDATION_DIAGNOSTICS_LIMIT만 로그에 기록. 의미 검증 완료 주장·위조 원장·인용은 계속 거부 |
| `DecisionAssistantDtos.WorkspaceContext/ComposeRequest/Response` 호환 생성자 | 기존 인자 → optional 작업공간·진단 없는 계약. 메모리 초기화만, 기존 호출 호환 |
| `DecisionWorkspaceTest`의 `prepare/create/request/response` 및 테스트 메서드 | 메모리 대역 → 권한·중복키·revision·실패 보존·기준 변경·만료·작업자 포화·XLSX 검증. 실제 DB·모델 호출 없음 |
| `DecisionAssistantDiagnosticsTest.run` 및 테스트 메서드 | 합성 원장·진단 → 9회 모델과 9/64개 도구 원장의 정상 brief 보존, 32회·480000ms 경계 수락, 초과·위조 완료 수·변조 원장·비밀 코드·의미 검증 위장 거부. 메모리만 사용 |

로컬 검증 프록시 `ReadOnlyPreview.proxy`는 추가로 workspace 세션 생성·실행·내보내기 POST만 허용한다.
이는 위 서비스의 메모리 처리 경로이며 기존 업무 저장·발송·승인·삭제 차단은 유지한다.

### 보고서 읽기 순서와 가독성

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `DecisionPreviewReport.executiveSummary` | 현재 검증 요약 또는 목표 판단 → 결론 첫 문장·나머지 설명. 계산·재요약·문장 생략·외부 부작용 없음 |
| `DecisionPreviewReport.pendingRequirements/orderedFindings` | 검증 brief → 실제 추가 질문 및 사실 우선 카드 순서. 근거·한계·원문 보존, 원본 DTO 변경 없음 |
| `DecisionPreviewReport.scopeIndicators` | 검증된 요구 항목·조회 수 → 답변 요청/읽은 수락 소명/출처 지표. 조회 소명 건수를 전사 합계·조직 커버리지로 바꾸지 않음 |
| `DecisionPreviewReport.reportStatus` | 현재 state → 검토 결과·추가 확인 필요·진행 태그. 업무 상태 변경·추가 조회 없음 |

핵심 본문은 16~17px로 표시하고, 원문·조회 조건·요청별 전체 상태를 펼침 영역으로 제공한다.
미확인 사유·해석의 불확실성은 핵심 화면에 남긴다. 상세 설계는 [작업공간 화면 명세](agent-workspace-frontend.md)를 따른다.

## 2026 합성 시나리오·소명 추적 이력·계획 snapshot

실행 범위와 완료 판정은 [시나리오 데이터셋](scenario-dataset.md)을 따른다. 아래는 2026-11-30 소스 기준의 호출 관계다. 운영 적재·실제 모델·보고서 검증의 완료 범위와 PDF 검토 필요 사항은 해당 문서의 실행 결과를 따른다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `scenario_model.amount/explanation/review_note` | 조직·항목·월·수정 여부 → 천원 금액·합성 조직 회신/분류 키·별도 기획 의견. 잘못된 조직/항목/구분은 오류. 파일·DB·모델 부작용 없음 |
| `scenario_model.workbook_bytes/scenario_split` | 계획/마감월·수정 여부 → 기존 `demo-data/workbook` 생성기로 XLSX 바이트. OTT 일반 매출/정산 원천 분리와 합계 보존. 메모리 모델 설정만 변경하고 파일 쓰기 없음 |
| `scenario_model.stable_workbook` | 메모리 XLSX → ZIP 엔트리 시각을 고정한 바이트. 동일 원천의 SHA-256 재사용 판단을 안정화하며 파일·DB 쓰기 없음 |
| `verify_parser.verify_one/main` | 합성 workbook → 실제 `excel_parser.service_bridge` stdin 호출 → 항목 경로·계정·단위·금액·통제합계 대사. 불일치 시 예외, DB·모델·출력 파일 없음 |
| `apply_migrations.prepare_catalog/classpath/credentials/main` | 최초 17개 SQL의 역사 카탈로그와 로컬 캐시 → 오프라인 Java 검증기. 옛 plan 1200 파일명은 현재 1300의 동일 바이트로 매핑. main은 `--offline-check` 외에는 비밀 읽기·파일 생성·DB 접속 전에 거부하며 credentials는 현재 진입점에서 호출되지 않음 |
| `ApplyScenarioMigrations.require/env/verifyCatalog` | 필수 설정·17개 SQL → allowlist와 SHA-256 검사. 불일치 즉시 중단, 파일 읽기만 |
| `ApplyScenarioMigrations.verifyHistory/verifyScenarioSchema/verifyFlyway` | 최초 적재의 기존 12개→17개 이력·schema 대사 구현을 역사 기록으로 보존. 현재 main은 오프라인 외 모드를 거부하고 이 함수들을 호출하지 않음. 현재 RDS 이력 정정·최신 migration 실행 도구가 아님 |
| `ApplyScenarioMigrations.configuration/main` | 명시 `--offline-check` → 최초 카탈로그 해시·Flyway API 구성만 확인하고 DB 연결 없이 반환. 직접 Java 호출에서도 나머지 모드를 환경·DB 접근 전에 거부. 계획 1300 재번호화와 RDS 정정은 [별도 절차](migration-version-reconciliation.md) 참조 |
| `run_runtime.database_values/environments/main` | 기존 dotenv·명시 PID·선택 `--read-only`, `--local-db` → 기본 backend 쓰기/AI 읽기 또는 별도 포트의 양쪽 DB 읽기 환경, 루프백 서버 수명 관리. 기본은 RDS 터널 25432·SSL require, 로컬 선택은 ROOT/.env의 POSTGRES_DB/USER/PASSWORD·15432·SSL disable. 키는 메모리만, 자동 schema/인사이트/기한 작업 비활성. 실제 시작 때 승인 경로 jar·로그·storage와 프로세스 생성. `--check`는 비밀 없는 DB 대상과 환경 검사만 수행 |
| `seed_scenario.call/connect/session/context` | 명시 API 요청·기존 SSL 터널·계정 → HTTP/DB 연결과 메모리 인증. 접속·권한 오류 전파. 직접 DB 쓰기는 `connect(False)`를 선택한 승인 기반 준비 함수만 |
| `seed_scenario.snapshot/checkpoint/provision` | 기존 행·시나리오 조직 → 원본 행 해시, manifest, 신규 조직/담당자/request_target. 기존 코드·이름 충돌 및 계획 snapshot 누락 시 중단 |
| `seed_scenario.request_for/multipart/org_items` | 기간·조직·파일 또는 검토 응답 → 기존/신규 요청·파일 본문·검토 항목 목록. 없는 요청만 생성, 원본 파일 내용은 메모리로 전달 |
| `seed_scenario.complete_submission` | 조직·단계 → workbook 업로드 → 파싱·검증 → 회신·제출 → 수락·승인 → 분류. 동일 시나리오 승인본 재사용, 기존 PENDING은 대체 사유로 반려 이력 보존. 각 API·상태·금액·출처 확인이 완료 조건 |
| `seed_scenario.reconcile_classifications` | 승인된 합성 제출본·기획 인증·조직·수정 여부 → 현재 수락 소명의 시나리오 분류 누락 복구. 원천 소명과 금액은 수정하지 않고 실제 분류 API만 호출하며 조회·변경 오류 전파 |
| `seed_scenario.validate_pending_replacements` | 다른 PENDING 목록·요청·조직·월 → 사전 58건 영수증의 57·58번 중 원천 SHA/객체 키·현재 PENDING·2026년 11월·요청/조직이 모두 일치하는 ID만 반환. 전체 대상을 반려 API 전에 검사하며 새 업무 제출·영수증 누락·원천 변경은 중단. 파일 읽기와 읽기 전용 SELECT만 실행 |
| `test_seed_scenario_replacements.replacement_fixture/PendingReplacementTests.invoke_guard` 및 테스트 메서드 | 메모리 영수증·DB/API/파일 대역 → 정확한 원본 대기 허용, 새 대기 혼합·원천/기간/조직/상태 이탈·영수증 부재와 적재 본 흐름의 쓰기 전 차단 검증. 실제 접속·모델·파일 생성 없음 |
| `seed_scenario.sync_storage` | 승인된 local storage 객체 → 운영 `p1-2` backend PVC 신규 파일 + SHA-256 대사. 다른 객체 삭제 없음, 충돌/해시 불일치 중단 |
| `seed_scenario.freeze_new_plans/main` | 새 연간 승인본과 phase → 새 master용 요청 계획 FK 선택·단계 적재·기준본 manifest. 기존 master_source 계획은 변경하지 않음, 실제 변경은 `--apply`만 |
| `report_catalog.template_payloads/monthly_version_payload/metric_payloads` | 시나리오 접두사·현재 버전 → 틀 3개·월간 다음 버전·SQL 지표 2개 본문. API 입력 길이/형식 오류 외 부작용 없음 |
| `report_catalog.classification_rules/classification_payload` | 명시적 시나리오와 실제 분류표 → assignable category ID 또는 생략. 키워드로 소명을 재판정하지 않으며 API 호출 없음 |
| `seed_reports.encoded/definition_matches` | 요청·저장 정의 → 안정 JSON 또는 서버 ID를 제외한 정의 일치. 네트워크·파일 없음 |
| `seed_reports.Api.__init__/call/pages` | 고정 18080 API·메모리 토큰 → 실제 JSON/바이너리·전체 커서 목록. 변경 요청 안정 멱등 키, 토큰 저장 없음. HTTP 오류 또는 커서 반복 시 중단 |
| `seed_reports.Api.call(request_scope=...)` | 명시 재시도의 원문 없는 범위 → 기본 키와 구분되는 안정 멱등 키. seed discovery만 분석/조사 revision·이전 결과 해시로 사용하며 기존 일반 API 키·expectedRevision 의미 유지 |
| `seed_reports.ensure_templates/ensure_metrics` | catalog + 기존 API 목록 → 빠진 SCN26 틀·버전·지표만 등록. 동일 이름/코드 충돌·기존 내용 변경 거부. 지표 SQL은 백엔드→report-ai sqlguard 검사 |
| `seed_reports.validate_data/verify_reports` | 실제 틀·확정 연월 → `/report/data`와 `/report/export` → 출처·블록·SQL·XLSX 구조 검증. 셀별 전수 대사를 대신하지 않음 |
| `seed_reports.save_result/verify_pdf/main` | 승인된 `--apply` 및 선택한 기존 PDF → 해시별 reports 결과·실제 PDF 작업. 덮어쓰기·가짜 성공 없음, PDF 미완료/실패를 실패로 기록하고 로그인 토큰은 영수증 제외 |
| `seed_reports.validate_pdf_definition/ensure_pdf_template` | 실제 SUCCEEDED 작업 → 지원 블록·중복 ID·크기·실제 채우기 검사 → `sourcePdfJobId`로 네 번째 틀 등록. 원본 정의는 별도 해시 파일 보존, 저장 id/name 외 전체 정의 및 `needs_review` 일치. 현재 fill 미지원 `list`는 자동 변환 없이 중단 |
| `ReportExportService.block/cell/containsWon/wonHeader` | 실제 `won`을 쓰는 블록 → XLSX의 금액 제목·카드 이름·명시 머리행과 metric_table/breakdown/explist 첫 행의 축약 통화 단위를 원으로 맞춤. 본문 소명·비율·won 없는 SQL 표의 단위는 유지하고 원본 JSON은 변경하지 않음 |
| `ReportFilledExportTest.alignsOnlyMonetaryHeadersWithExportedWonValues` | 메모리 조회 결과 → 신규·관찰 재사용 XLSX의 실제 원 금액/머리글 대사. 소수 정밀도, 소명 6억원 원문, 비율·SQL 미확인 단위 보존 확인. DB·파일 출력 없음 |
| `test_report_views._migration_scripts/_setup/_seed` | 실제 migration 소스·테스트 보고서 스키마 → 원래 버전 순서와 모든 후속 SQL의 격리 이름공간 유지. 확정 마스터 fixture는 `plan_submission_id`를 연간 승인본으로 명시하며 현재 요청 계획과 분리. 원본 SQL/checksum 수정 없음, `_setup/_seed` 실제 DB 실행은 승인된 테스트 환경에 한정 |
| `ReportMigrationFixtureTests.test_explanation_fixture_includes_review_context_in_view_order` 및 뷰 통합 검증 | AI 테스트 DDL의 explanation 22개 열을 실제 migration 뷰와 같은 순서로 유지한다. 통합 검증은 review_item_id·submission_id·수락 소명의 검토 의견·작성자·시각이 원천과 일치하고 미수락 값은 숨겨지는지 확인한다. 메모리 회귀는 DB를 만들지 않으며 실제 PostgreSQL fixture 실행은 CI의 격리 DB에 한정한다. |
| `ReportMigrationFixtureTests` 및 `test_views_follow_the_home_rules_on_the_real_backend_schema` | 메모리 대역의 migration 순서·스키마 치환·고정 계획 출처 검사와 CI PostgreSQL의 실제 뷰 대사. 현재 요청 계획을 비워도 확정 계획 금액이 유지되는지 확인. 로컬 3개 unittest는 소스 읽기·메모리만 사용하며 DB 통합 결과와 구분 |
| `data_select._classify` | PDF 열 머리·숫자 여부·실적 열 존재 → 명시적 대비/比는 비교 차이, 단독 계획은 기존 원값/차이 규칙. 대비율은 금액으로 계산하지 않고 unknown. DB·모델 호출 없음 |
| `ReportComparisonHeaderTests.pdf_block/fill` 및 테스트 메서드 | 실제 PDF와 같은 table 봉투 → 공개 `contract.data`·실제 Decimal 계산 → 계획/실적/차이 852/862/+10억원 구별 및 결측 보존. 순수 분류·DB 대역만 사용하며 원본 정의 변경 없음 |
| `seed_agent.expected_financials/analysis_payload` | 순수 시나리오 모델 → 10개 조직·12개월 원 단위 매출/비용/이익 및 +50억원 목표. 동일 model에서 계산하며 천원을 1000배, 파일·DB·모델 호출 없음 |
| `seed_agent.request_template_drafts` | 인자 없음 → 월간 마감·이연 확인·수정 재제출의 합성 미발송 문구. `request_template` 등록 API 미지원과 단일 제출 양식 다운로드만 제공되는 현 계약을 명시, 저장 없음 |
| `seed_agent.validate_analysis/ensure_analysis` | 명시한 12월 master·모델 계산 → 같은 제목 분석 재사용 또는 DRAFT 한 건 생성 → 조직별 금액 전수 대사. 제목 중복·기준/보호 비용/revision 변경·단위/금액 불일치 시 discover 전에 중단 |
| `seed_agent.ensure_research/grounded_hypotheses` | 고정 분석 → 기존 같은 revision 연구 또는 실제 discover 최대 한 번 → MODEL·조직·원문 인용·미확정 금액 가설 검사. TEMPLATE fallback을 실제 모델 완료로 보고하지 않음 |
| `DiscoveryValidationError.__init__/discovery_graph.validation_details` | 가설·목표·스키마 오류 → 고정 검증 코드와 허용 필드 경로만 반환. 원문·금액·임의 추가 키는 진단 제외 |
| `discovery_graph.call_model/reference_plan_node/hypothesis_node` | 모델 JSON 호출·선택·검증 → 토큰 한도/파싱/공급자 오류 구분, 1,500토큰 계획, 모든 단계 성공 시만 MODEL. 부분 성공은 TEMPLATE와 실제 steps로 보존 |
| `seed_agent.ensure_research --retry-discovery` | 명시 재시도 → 기존 실패 응답을 해시별 감사 파일로 먼저 보존한 뒤 실제 discover 한 번. MODEL과 계획/읽기/제안 검증 모두 완료돼야 DRAFT 진행, 기본 자동 재시도 없음 |
| `test_seed_agent_discovery.research` 및 테스트 메서드 | API/파일 대역 → 명시 재시도·실패 원문 보존 순서·부분 성공 거부·기존 성공 재사용 검사. DB·실모델·파일 쓰기 없음 |
| `seed_agent.ensure_work_item/main` | 실제 저장 가설·미래 기한·`--apply` → DRAFT 한 건 및 reports 영수증. 같은 초안 재사용, revision/state 변경 거부. 기본 dry-run은 계산/콘솔만, issue·회신·검토·추진 승인·외부 발송 호출 없음 |
| `InsightRunService.request/execute/openTracks/save` | master·run → 허용 업무 연월·같은 월 seq·knowledgeAt로 후보 제한 → group별 가장 최근 계산 완료(finished_at, 동률 run ID)한 전체 track JSON 승계 → AI 분석 → 새 signal/evidence·이전 superseded 연결. 최신 재계산된 이전 월 근거를 낡은 동월 결과로 되돌리지 않음. 실행 ID를 업무기간으로 해석하지 않음. 같은 master 재실행도 보존, 완료 건도 수정월이 기간에 속하면 재검증. 누락된 중간 월 회신 복원은 월순 재실행 필요 |
| `DefaultMasterPublisher.publishIfComplete/sameSources/contentSha256` | 조직별 승인본·현재 계획 ID → 새 master와 고정 plan_submission_id. 계획 변경도 구성 변경으로 판단, hash 계산 버전 `master-sources/2.0`, 이전 source 수정 없음 |
| `PnlSnapshotLoader.load/sources` | 지정/최신 master 또는 잠정 요청 → 실적·계획 출처. 확정은 master_source 계획만, 잠정은 request_target 계획. null 고정 계획을 현재 계획으로 대체하지 않음 |
| `HomePnlIntegrationTest.homePnlUsesMasterConfirmedPlanAndPreviousEstimate` | 계획 ID를 명시한 master fixture → HOME 월/연 손익·전월 추정·조직 기여도 대사. 확정 후 현재 요청 계획 FK를 해제해도 고정 계획 대비 값이 유지되는지 확인. TEST_DB_URL의 테스트 DB fixture 추가·변경과 MockMvc 호출 |
| `ReportViewsIntegrationTest.reportViewsMatchHomeAndKeepReportRules` | 같은 확정 계획 fixture → report 뷰와 HOME의 실적·계획 값 대사. 현재 요청 계획 FK 변경 뒤에도 PLAN 매출·영업이익과 HOME 차이가 유지되는지 확인. TEST_DB_URL의 테스트 DB fixture 추가·변경과 MockMvc 호출 |
| `tracking._comparison_matches/comparison_evidence/validate_claim/judge_numbers/progress_balance/update_target` | 비교 원문 인용·명시 문구(계획 금액+단위 대비 금액+단위 포함) → comparedTo/comparisonQuote/comparisonSource, 원문 주장·고정 월별 값·검증된 same 회신 → 상태·항목 전체 계획 차이 참고값·예정월 변경 이력. 과거·추정 계획 수식어와 복합 기준을 임의로 PLAN에 승격하지 않으며 완료에는 대상 반영 월 same 필요. 최초 originClaim 유지, PLAN 외 비교·누락은 미검증, 거래별 정산 잔액 인증 없음. DB·파일 부작용 없음 |
| `tracking.month_rows` | 분석 마스터 연월·월 목록 → 기준월 이내의 고정 확정 실적과 계획, 이후 월은 같은 마스터 추정만 참고. ID가 작은 미래 월도 확정 조회 제외, 추정은 누계·반영 판정 제외 |
| `normalize_metadata.expected_submissions/snapshot/fingerprint` | 최종 manifest·동결 XLSX·DB 조회 → 정확한 신규 61개 승인 원천과 급여 행, 변경 금지 원천·금액·비대상 지문. 기존 58건 대상 포함·범위/해시 이탈 거부 |
| `normalize_metadata.encoded/write_once/normalized` | 감사 객체 → 안정 JSON·덮어쓰지 않는 mode600 전후 기록·cost_type 한 필드만 정규화한 예상 사본. 기존 감사 충돌·혼합 원본 상태 거부 |
| `normalize_metadata.apply/main` | 명시 --apply → advisory/행 잠금·사전 감사 후 정확한 61행 cost_type만 정규화, 금액/원천/비대상 불변 확인 후 commit. 감사와 일치하는 재실행만 noop. 기본 실행 무접속·무쓰기 |
| `test_normalize_metadata.fixture/NormalizeMetadataTests.execute_fake` 및 테스트 메서드 | 메모리 61행·DB/파일 대역 → 단일 필드 변경·범위·혼합 상태 차단·전후 감사·재실행 복구·금액 변경 실패 검증. 실제 DB·파일·모델 사용 없음 |
| `tracking.run/reusable/followups` | master·캐시·승계 track → 추출·임베딩·동일 건 비교·수치 판정·설명. 입력·출력 ID 일치까지 검증한 track-extract/4 캐시만 재사용하고 재사용 fact·승계 claim의 비교 근거를 각각 실제 원문·originText로 재검증. 캐시 입력을 변경하지 않고 달라진 fact만 기존 저장 경로에 반환하며 검증 출처는 멱등성을 유지. 기존 followups/evidenceIds 누적 유지, 양쪽 인용·commonCause/reason/missingInfo/issues 보존. originClaim/targetMonthChanges/balance를 additive 반환, DB 읽기·모델 호출만 |
| `insight.service.compare/validate_continuity` | 원문 쌍·선택 중간 회신 → 모델의 same/different/unsure → A/B 및 continuityCitations의 원 ID·정확 본문 검증 → 인용·공통 원인·이유·부족 정보·issues 반환. 제공한 중간 회신이 있는데 same 판단의 중간 인용이 없거나 조작되면 unsure. 중간 원문도 지시가 아닌 데이터. 모델 호출 오류 전파, DB 쓰기 없음 |
| `tracking.PgTrackStore.followup_explanations` | 기준 마스터·이전에 검증된 same 소명 ID → 승인 제출·수락 실적 회신·업무기간/seq·knowledgeAt 내 실제 원문 재조회. tracking.followups는 동일 조직·항목·시간순·정확 인용을 추가 검증한 continuityEvidence만 비교 모델에 전달. 미래 자료·다른 조직·조작 인용은 제외. SELECT만 수행 |
| `PgTrackStore.explanations/plan` | 고정 master → 최신 수락 소명/당시 고정 계획. 읽기 전용 SQL, 계획 snapshot 컬럼 필수, 현재 request_target fallback 없음 |
| `InsightTrackingSummary.currentStatus/currentBalance/currentChanges` | 서버 track → 상태·계약 범위가 확인된 잔여 차이·원문 예정월 변경 목록. 프론트 재판정·증빙 생성 없음 |
| `InsightTrackingSummary.money/exactTitle` | 원 단위 십진 문자열 → 억원 2자리 표시와 원금액 설명. 표시 반올림만 하며 값 누락을 0으로 만들지 않음 |
| `InsightRunHistoryTest` 테스트·`result`, `PnlPlanSnapshotTest` 테스트·`sourceRow`, `MasterPlanSnapshotTest` 테스트 | 메모리 JDBC 대역 → 재실행 보존·재확정 승계·null 계획 대체 금지·발행 snapshot/hash 검증. 신규 8개 단위 테스트, DB 연결 없음 |

### 시나리오 적재 완료 후 읽기 전용 전수 대사

`scripts/scenario-data/verify_dataset.py`는 기본 실행에서 접속하지 않는다. 전체 단계 완료 뒤
`python -B scripts/scenario-data/verify_dataset.py --run`으로 읽기 전용 검증을 실행하며,
`--write-result`를 추가할 때만 승인된 `/private/tmp/pl-agent-verification/scenario-2026/verify.json`에
실제 결과를 기록한다. 적재 전 `original-submissions.json`은 원본 58건의 ID·상태·원천 해시·객체 키를 보관한다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `verify_dataset.require/read_receipts` | 조건·manifest·원본 제출 영수증 → 유효한 대사 입력. 식별자·7개 테이블·58건 계약 불일치는 오류. 파일 읽기만 |
| `verify_dataset.verify_preservation` | 적재 전 rowHashes·원본 제출 영수증 + 현재 읽기 snapshot → 7개 테이블 전체 행의 multiset 보존·58건 해시/객체 키 대사. 기존 57·58번의 2026년 11월 PENDING→REJECTED와 명시 대체 사유만 허용. SELECT만 |
| `verify_dataset.manifest_submission/expected_cells` | 조직·마감월·수정 여부 → 기록된 ID 및 원 단위 8항목×12월 기준값. 파일/DB 쓰기 없음, 미완료 단계와 잘못된 원천은 오류 |
| `verify_dataset.submission_cells/compare_cells` | 실제 말단 재무 원천·독립 예상값 → 항목·기간·구분별 정확한 십진 금액 전수 대사. 말단이 아닌 행·다른 연도·누락·중복·금액 차이 거부 |
| `verify_dataset.verify_submission/verify_plans` | 승인 제출 ID·새 연간 계획 → 조직·기간·고정 XLSX 해시·모든 금액·10조직×12월×8항목 검증. 원천 XLSX는 메모리 생성만 |
| `verify_dataset.verify_master` | 8/9/10/11/10수정/12 단계 manifest → 각 확정본의 정확한 10조직 출처와 계획 snapshot, 월별 미디어 100/82/106/100/112/106억원 및 전망 합계. 현재 계획으로 과거 계획을 대체하지 않음 |
| `verify_dataset.verify_report_views` | 검증된 제출 원천·확정본 → `report.report_source/fact/v_op/dim_version`의 연간·월별 최신 출처, 10조직·12월 coverage, 말단 합계와 영업이익 대사. 10월 뷰는 수정본, 최초 10월은 고정 master로 별도 검증 |
| `verify_dataset.verify_dataset/write_result/main` | 완료 영수증·명시 실행 인자 → REPEATABLE READ·READ ONLY 단일 snapshot 검증 및 성공/실패 결과. 자동 보정·모델/API 호출 없음. 명시 저장 옵션만 승인된 verify.json 갱신 |

보고서 HTTP와 DB coverage는 별도 계약이다. `POST /api/v1/report/data`는 `base:{year,month}`와
`blocks`를 받아 해당 기준월의 최신 확정 출처를 읽는다. `source.version=master-2026-10`은
고정 master ID가 아니므로 10월 수정 확정 뒤에는 112억원 원천을 가리킨다. 최초 106억원을
검증하려면 이 검증기의 `master-10` snapshot 또는 고정 master를 지원하는 손익/Agent API를 사용해야 한다.
기본 보고서 블록의 당월 수치가 12개월 데이터를 모두 합산했다는 뜻은 아니다.
`report.fact`의 12개월 coverage 대사만으로 HTTP 블록·다운로드 셀·화면 가독성까지 통과했다고 표시하지 않는다.

### 단일 소명 합성 증빙 XLSX

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `evidence_workbook.cell` | 문자열/원 단위 정수 → inline string/숫자 OOXML 셀. 원문을 수식으로 해석하지 않으며 메모리만 사용 |
| `evidence_workbook.worksheet` | 조직·항목·2026년 월·수정 여부 → 단일 사례의 전체항목 계획/실적/차이, 조직 원문, 별도 합성 기획 의견, 단일 원인 명세. OTT는 원천에서 일반 매출과 분리한 당월 정산 반영액을 표시. 실제 ERP 증빙·거래 잔액 인증이 아님을 명시 |
| `evidence_workbook.build` | 같은 입력 → 동일 SHA-256을 갖는 XLSX bytes. ZIP 시간·권한·순서 고정, MIME은 공개 상수 `CONTENT_TYPE`. 잘못된 조직·항목·월은 오류, 파일·DB·API 부작용 없음 |

### 합성 시나리오 최종 브라우저 확인

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `verify_browser.allowsReadRequest` | 요청 메서드·URL·고정 로컬 origin → 허용 여부. 동일 origin의 GET/HEAD, 저장 없는 `/report/data`·`/report/export`의 POST만 허용. 다른 origin·변경 메서드 거부. 순수 함수이며 require로 불러와도 main 실행 없음 |
| `verify_browser.main` | 고정 5174 로컬 화면·명시 개발 기획 계정 → 실제 인사이트 카드·OTT 반영 확인·남은 계획 차이의 표시 0/원금액 0·저장 틀 4종의 가시성 검사. JS 예외, API HTTP 오류와 네트워크 실패 수집. 서비스워커를 차단하고 업무 변경 요청을 중단. 개발 인증 세션만 메모리 생성, 승인된 browser-temp 및 스크린샷 두 개 생성 |

이 검증은 2026 합성 시나리오의 특정 계정·포트·자료 틀 이름에 맞춘 최종 화면 점검이다.
일반 운영 상태 검사나 모든 사용자 권한 테스트가 아니다. 결과 스크린샷은 승인 경로의
`insight-live.png`, `report-templates-live.png`이며, 토큰은 sessionStorage에만 두고 결과에 기록하지 않는다.
`report/data`·`report/export`의 POST 허용은 저장 없는 조회 계약을 따른다. 이 목록 확인 절차가
실제로 두 POST를 호출하거나 보고서 내용·다운로드까지 검증했다는 뜻은 아니다.
추가 검증 시에는 월간 틀의 최신 버전 2, 기간별 최초/수정 master 구분, 모바일 가로 넘침,
틀을 연 뒤 원 단위 값과 XLSX 셀의 일치를 각각 확인한다.

## 최신 인사이트 필터·타임라인 통합

상세 표시 계약과 검증은 [소명 반영 확인 표시](insight-tracking-display.md)를 따른다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
|---|---|
| `insightStage/filteredInsightSignals` | 저장된 상태·필터 → 진행 목록 또는 완료 이력. 서버 판정 유지, 금액 재판단·삭제·모델 호출 없음 |
| `selectedInsightSignal/insightMonthState` | 현재 표시 목록·기존 선택 또는 월별 자료 → 유효 선택/null 및 확정 상태만. 숨겨진 이전 상세·추정 거래 반영을 표시하지 않음 |
| `groupInsightEvidence` | 저장 근거 → 동일 조직·전체 원문·분류로만 묶은 타임라인. 소명 ID·월·원문 보존, 다른 맥락의 끝 문장만 같다고 합치지 않음 |
| `InsightPage.clearDetail/openSignal/load/dispose` | 목록·상세 요청 세대 → 현재 범위 응답만 표시. 빈 필터·기간 전환·이탈 뒤 늦은 응답 무효화, 오류는 현재 범위만 표시 |
| `InsightPage.pickFilter/openPendingSignal` | 사용자 상태 필터·외부 지정 신호 ID → 같은 목록 안에서 상세 선택. 완료 ID는 완료 필터로 연결하며 GET만 실행 |
| `InsightPage.lit/ym/ymFull/countOf/amount/amountTitle` | 분류·연월·필터·원금액 → 표현과 건수. BigInt 기반 표시 반올림·원값 title 보존, 금액 합산·기간 반영 판정 없음 |
| `insight-presentation.test.signals` 및 테스트 함수 | 메모리 저장 결과 → 완료 접근·빈 선택·자료 상태·원문/조직 분리·중복 ID 보존 검증. API·DB·파일 출력 없음 |

## 2024·2025 합성 이력 생성·적재·검증

연도·조직·사건 설계와 실제 완료 수량은 [과거 데이터셋](history-dataset.md)을 따른다. `scripts/scenario-data/`의 함수는 사용자가 승인한 10개 조직·2년 합성 데이터 작업용이며 Agent의 읽기 도구에서 호출하지 않는다. 실제 ERP 전표·계약 자료를 만들었다는 의미가 아니다. `Data/`는 읽기 전용으로 유지한다. 쓰기를 수행하는 실행은 승인된 작업 범위와 `--apply`가 모두 충족되어야 하며 CLI 플래그 자체가 사용자 승인을 대신하지 않는다.

호출은 `history_model → seed_history.main/run_phase → 기존 제출·소명·검토·승인 API → 확정 마스터 → verify_history`다. 필요한 런타임 migration은 별도의 `migrate_history_runtime → MigrateHistoryRuntime → Flyway` 경로로 검증·적용한다. 이후 Agent 검증은 `run_runtime --read-only → historical_explanations/financial_trends`를 사용한다.

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `history_model.validate_scope/plan_won/events` | 2024/2025·기존 조직 코드·8개 보고 항목·월 → 허용 범위 검사, 연도별 성장·계절성을 반영한 원 단위 계획, 사건 ID·차액·조직 회신·분류·인지월. 지원하지 않는 연도/조직/항목/월은 오류. 메모리 계산만 수행하며 DB·파일·모델 호출 없음. |
| `history_model.forecast_delta/amount` | 연월·마감월·PLAN/ACTUAL/ESTIMATE → 해당 마감 시점에 알려진 가정만 반영한 차액·천원 셀 금액. 미래 실제 지연을 앞선 추정에 미리 반영하지 않음. 잘못된 범위·과거 월 추정 요청은 ValueError. 파일·DB 쓰기 없음. |
| `history_model.explanation/review_note` | 같은 합성 사건·마감 시점 → 별도 조직 답변/분류 키와 경영기획 검토 의견. 이연·일부 반영·대기·완료·반복/일회성 원인을 구분하고 합성 표식을 유지. 실제 담당자가 작성한 자료로 바꾸지 않음. 메모리 문자열만 반환. |
| `history_model.workbook_bytes/annual_summary` | 연도·조직·마감월 → 결정적인 XLSX bytes / 연도별 전사 계획·실적 손익 요약. 기존 workbook 생성기와 안정 ZIP 처리를 재사용하고 원천 단위·계획/실적/잔여 추정 구분 유지. 범위·템플릿 오류 전파, 디스크·DB 쓰기 없음. |
| `seed_history.state/checkpoint` | 승인 작업의 기존 manifest / key·비밀 없는 값 → 동일 label의 영수증 읽기 / 원자적 영수증 갱신. 다른 label·파일 오류 거부. checkpoint만 `/private/tmp/pl-agent-verification/history-2024-2025/manifest.json` 및 임시 치환 파일을 생성·변경. |
| `seed_history.preserved_snapshot/preflight` | 기존 RDS → 원본 업무 테이블 행 해시·실제 비교 열 목록 / 조직 매핑·계획 snapshot·기존 요청·대기 제출 충돌. 기본 snapshot은 모든 열을 보호한다. `exclude_review_reflected=True`는 검증기가 정확한 1500 감사로 허용한 경우만 review_item의 새 reflected_at 하나를 제외한다. 읽기 전용 SELECT와 메모리 계산만 수행. |
| `seed_history.prepare/request_for` | 검증된 범위·기획 인증·연월 → 기존 이력 snapshot·빠진 request_target 신규 행 / 기존 요청 재사용 또는 없는 요청만 업무 API 생성. 기존 요청의 메시지·기한·원본을 수정하지 않으며 닫힌 요청·선택 해제 대상은 중단. 최초 영수증과 승인 범위 DB/API 신규 행을 생성. |
| `seed_history.freeze_plan_targets` | 해당 연도 합성 승인 연간계획 10건 → 새 월간 제출을 위한 request_target.plan_submission_id 선택. 해시·승인·조직이 일치하지 않으면 중단. 해당 요청의 계획 FK만 변경하며 이미 발행된 master_source의 고정 계획은 변경하지 않음. |
| `seed_history.source_filename/complete_submission` | 연도·조직·마감월·인증·저장소 → 업무 파일명 계약, XLSX 업로드·실제 파싱·회신·검토·승인·분류 후 submission ID. 같은 SHA의 승인본은 재사용하며 관련 없는 PENDING·반려본·다른 바이트 충돌은 중단. 승인된 새 파일·API 이력·저장 객체·영수증만 생성하고 기존 원본을 반려하거나 덮어쓰지 않음. |
| `seed_history.ensure_followup_replies/classify_submission` | 이번 합성 PENDING 제출 또는 수락 소명 → 차액 없는 대기·정상화 월도 기획 요청/조직 답변 API로 후속 회신 추가 / 실제 분류 API로 누락된 분류 연결. 사건 ID를 보존하며 없는 상태 토큰·범위·API 오류는 중단. 해당 합성 업무·알림 이력만 변경하고 runtime의 외부 메일은 비활성화. |
| `seed_history.sync_storage` | 승인된 임시 storage → 운영 p1-2 backend PVC의 신규 객체 및 SHA-256 대사. 허용 경로 밖·symlink·이전 객체 해시 불일치·동기화 오류는 중단. 신규 파일만 추가하며 기존 객체·Data 원본을 삭제하거나 덮어쓰지 않음. |
| `seed_history.run_phase/main` | `--apply --year`와 plan/월/all → 연간계획 선행 확인, 10개 조직 순차 처리, 발행 master와 원천 ID 일치 대사, 파일 동기화·checkpoint. 세션은 finally에서 폐기. 기본 실행은 사전 조회만 수행하며 apply는 승인된 API/DB/파일 변경을 수행. 실패를 완료로 기록하지 않음. |
| `verify_history.require/expected_cells/verify_parser` | 명시 검증 조건 / 모델 연도·조직·마감월 → 오류 또는 원 단위 예상 셀 / 실제 파서의 전체 셀·조직·보고 항목·단위·통제합계 대사. 오류는 비밀 없는 코드로 종료. XLSX는 메모리 stdin, 파서는 캐시 없이 자식 프로세스로 실행하며 DB·출력 파일·모델 호출 없음. |
| `verify_history.verify_database/main` | 완료 manifest와 선택 연도 → 승인된 제출 상태·원본 SHA·모든 금액·계획 snapshot·10개 조직 소명·기존 행 해시 보존·최신 2026 기준 유지 검사. 누락·금액 불일치·원본 변경은 실패. 기존 파일 읽기와 DB SELECT만 수행하고 요약은 콘솔에 출력. Agent의 원문 의미 검토 완료나 화면 성공을 대신하지 않음. |
| `migrate_history_runtime.catalog/migration_contract` | 검토한 21개 SQL → 이름·SHA·버전·description·줄 구분자를 제외한 Flyway CRC32 계약. 목록·바이트 오류는 DB 접근 전에 중단. 소스 파일 읽기만 수행. |
| `migrate_history_runtime.row_fingerprint/inspect` | 정렬된 DB JSON / 기존 RDS → 원문 없는 건수·SHA, 단일 읽기 snapshot의 이력·스키마·뷰·보존 원본·reflected_at 기대 해시. `review_item` 기존 열과 새 승인 시각은 분리하며 DB·파일 쓰기 없음. |
| `migrate_history_runtime.migration_plan` | 사전 감사 기록·고정 카탈로그 → 1400 검토뷰 rename 여부와 정확한 pending. 검토된 19개 시작·정정19개·답안지20개·완료21개 상태만 허용하며 이력·스키마 불일치는 실패. 읽기만 수행. |
| `migrate_history_runtime.reconcile` | 사전 감사 기록·카탈로그 → 기존 검토뷰 migration 한 행의 version/script만 1400→1600으로 정정. 모든 checksum·성공 상태·스키마 및 잠금 후 이력을 재대조하며 조건이 다르면 rollback. 원본 checksum·설치 메타데이터·업무 데이터는 수정하지 않음. |
| `migrate_history_runtime.verify_result` | 사전/사후 감사 기록·카탈로그 → 기존 9개 영역·뷰·이력 보존, 정확한 승인 시각 backfill·답안지 테이블 비변경, 21개 완료 상태 대사. 허용 범위를 벗어난 변경은 실패. 소스 읽기 외 부작용 없음. |
| `migrate_history_runtime.main/MigrateHistoryRuntime.main` | 명시 `--apply`·고정 카탈로그·기존 SSL 터널 → 독립 감사 JSON·단일 이력 정정·공유 1400/1500만 실제 Flyway 적용. Java target 20261130.1600·pending allowlist·cleanDisabled·validateOnMigrate 유지. 원본 보존과 reflected_at 기대값을 분리 검사. 기본 실행은 읽기만 하며 비밀 없는 코드 출력. |
| `V20261130_1600__report_explanation_review_context.sql` | `report.explanation`의 수락 소명 review_note/reviewer_name/reviewed_at을 별도 제공. 옛 1400과 SQL 바이트·checksum 동일. 공유 1400 답안지 칸과 번호를 분리하며 원본 소명·재무값은 수정하지 않음. |
| `verify_history.validate_reflection_projection/preservation_snapshot` | 옛 manifest·이행 전후 감사·현재 DB → 정확한 1500 성공 checksum, 기존 열·새 열 해시 불변 조건을 모두 확인한 경우만 한 열 제외 비교 사본. 새 열을 이미 포함한 snapshot·불명 감사·다른 변경은 거부한다. 옛 해시 부분집합 검사와 새 열 검증을 모두 유지하며 manifest·DB 쓰기 없음. |
| `test_migrate_history_runtime.snapshot/completed`, `MigrationIntegrationTests` | 소스 계약과 합성 이력 → 초기·재개·완료 및 checksum/순서/스키마/원본/backfill/옛 snapshot 투영 오류 13개 회귀. 파일·DB·네트워크 변경 없이 메모리와 소스 읽기만 사용. |
| `run_runtime.database_values(local_db=False)` | `backend/.env`의 기존 RDS 루프백 25432·SSL require를 기본으로 검증한다. `local_db=True`이면 ROOT/.env의 POSTGRES_DB/USER/PASSWORD로 127.0.0.1:15432·SSL disable 접속 설정을 만든다. 누락·빈 로컬 키 또는 허용되지 않은 RDS 터널은 예외로 중단한다. dotenv 읽기만 하며 DB 접속·파일 생성·비밀 출력은 없다. |
| `run_runtime.environments/main(readonly=True/--read-only, local_db=False/--local-db)` | 선택한 DB → backend 18082/AI 18083의 DB 읽기 전용 검증 프로세스. 기본 적재용 18080/18000과 분리하고 자동 DDL/Flyway·인사이트·알림 작업을 중지한다. AI는 모든 조합에서 읽기 전용이다. `--check`는 DB 종류·호스트·포트·이름을 비밀 없이 출력하고 파일은 생성하지 않는다. 실제 시작은 승인된 scenario-2026 임시 경로의 jar·로그·cache/output·storage와 자식 프로세스를 사용한다. DB 변경 권한을 새로 만들지 않는다. |

`DecisionIssueEvidence.period`는 원문 대상 연월·구분과 연간 계획의 sourceYear·master ID·차수를 내보내기 라벨에 함께 보존한다. 입력은 현재 실행의 원문 JSON이며 금액·상태 계산과 외부 부작용은 없다. `AssistantHistoryCoverageTests.test_annual_plan_source_selection_and_provenance_reach_model` 및 `DecisionBusinessToolsTest.keepsAnnualPlanSourceScopeAndCoverageSeparate`는 선택·scopeKey·연간 coverage·원천의 모델 전달을 검증한다. `DecisionHistoricalReadStoreTest.readsAnnualConfirmedPlanWithoutMonthlySequenceOrCoverage`는 연간 권한·PLAN·지식시각 SQL과 월별 seq 배제를 검사한다.

`ClaimTrackingScenarioTests.test_explicit_plan_amount_comparison_preserves_units_and_rejects_ambiguous_basis`는 금액·단위가 포함된 명시 비교와 과거·추정·복합 기준 경계를 검사한다. `test_current_cache_and_carried_unknown_are_revalidated_from_explicit_source`는 현재 v4 캐시를 모델 재추출 없이 재검증하고 최초 주장·입력 객체를 보존하면서 최종 월의 동일건·숫자 근거로 상태를 다시 판단하는 경로를 검증한다. 실제 DB·모델·파일 생성 없이 합성 대역으로 실행한다.

### RDS·로컬 DB 동기화

실행 절차와 보존 경계는 [로컬 DB 동기화](local-database-sync.md)에 기록한다. 정의 파일은 `scripts/sync-rds-local.py`이며 실행 시에만 dotenv·DB·Docker를 사용한다.

| 함수 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `configuration(local_env)` | 기존 backend/.env와 로컬 POSTGRES_* → 비밀값을 메모리에만 가진 source/target dict. RDS는 25432/p1_2, 로컬은 15432/skala_demo/skala로 제한하고 불일치·누락 시 중단. 설정 파일 읽기만 수행. |
| `connection(settings)` | 검증된 연결값 → UTC·정밀 float 출력·읽기 전용 REPEATABLE READ psycopg 연결. 호출자가 닫으며 DB 오류를 전파하고 쓰기를 수행하지 않음. |
| `summary(conn)` | 읽기 연결 → DB명·서버 버전·인코딩/locale·애플리케이션 스키마·확장 버전·관계 수. 원문·비밀번호 없이 SELECT 결과만 반환. |
| `require_empty(conn)` | 로컬 읽기 연결 → 기존 업무 관계·함수·사용자 타입·비기본 스키마가 있으면 LOCAL_DATABASE_NOT_EMPTY. 삭제나 초기화를 하지 않고 복원을 차단. |
| `sequence_states(conn)` | 읽기 연결 → public/report sequence의 last_value·is_called. nextval/setval을 호출하지 않으며 MVCC snapshot 대상이 아니라 전후 변화 검사에 사용. |
| `schema_catalog(conn)` | 읽기 연결 → 열·제약·인덱스·뷰·sequence 정의·업무 함수·트리거·enum·확장 버전. 환경별 소유자·ACL·OID는 제외, SELECT만 수행. |
| `fingerprint(conn)` | 읽기 snapshot → 각 일반 테이블·materialized view의 행 수와 C 정렬 JSON 텍스트 SHA256, schema catalog, sequence 상태. 확장 소유 테이블은 제외하며 미지원 스키마는 실패. 서버 커서로 전체 행을 읽되 원문 출력·파일 생성 없음. |
| `compare(expected, actual)` | 두 fingerprint → 전수 일치 또는 DATABASE_MISMATCH:영역 오류. 행 수가 같아도 값 해시가 달라지면 실패하며 부작용 없음. |
| `docker_tool(settings, command, input_file, output_file)` | 제한된 연결·pg_dump/pg_restore 인자·승인 파일 스트림 → 일회성 PG18 도구 실행. 비밀번호는 Docker 환경으로 전달하고 stderr의 업무 원문은 출력하지 않음. pg_restore는 15432만 허용. 네트워크·컨테이너를 사용하며 restore만 로컬 DB 쓰기. |
| `write_json(path, value)` | 승인 WORK 직속 경로·비밀 없는 감사 자료 → O_EXCL 0600 JSON. 기존 파일·허용 경로 밖은 실패. 명시한 파일 생성·flush/fsync만 수행. |
| `apply(source, target)` | 검증된 연결 → 빈 PG18 대상·동일 인코딩/locale 확인, RDS snapshot export, custom dump·전수 해시·sequence 동시쓰기 검사, single-transaction 복원, 전수 대사 후 verification.json. RDS 읽기와 승인 WORK의 dump/manifest/verification 생성 및 빈 로컬 DB 쓰기. 기존 파일·DB는 덮어쓰거나 삭제하지 않음. |
| `verify(source, target, current=False)` | 연결·현재 RDS 대사 선택 → 저장 snapshot 또는 현재 RDS와 로컬 전체 대사. 불일치·동시 sequence 변경은 실패. 기존 manifest와 DB 읽기만 수행. |
| `main()` | CLI --check/--apply/--verify/--verify-current·--local-env → 해당 단일 모드. 기본은 읽기 점검이며 --apply만 파일 생성·복원을 수행. 설정·파일·DB 오류를 전파. |
