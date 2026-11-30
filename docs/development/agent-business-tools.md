# 보고서 작업공간의 업무 조회·가정 계산 도구

## 범위와 경계

`DecisionAssistantTools`의 기존 권한·고정 마스터 검사 후 `DecisionBusinessTools`를 호출한다. 새 도구는 업무 데이터를 저장하지 않는다. 기존 소명 상세·원천 셀·마감 현황 서비스를 사용하며, 고정 제출본과 과거 확정본의 범위를 보장하기 위한 읽기 쿼리는 `DecisionBusinessReadStore`와 `DecisionHistoricalReadStore`에 둔다. 현재 손익의 재무 기준은 선택 마스터로 고정하고, 과거 근거는 실행 시작 때 고정한 `knowledgeAsOf`까지 알려진 자료로 별도 조회한다.

| 도구 | 인자 | 실제 동작 |
| --- | --- | --- |
| `explanation_detail` | `explanationId`, `offset=0`, `limit=10` | 같은 실행의 성공한 소명 조회에 실제 나타난 ID만 상세 서비스에 연결한다. 서버가 해당 검토 항목·조직·제출본을 다시 확인한다. 원문, 수락된 회차, 다른 회차, 원천 셀을 분리한다. |
| `explanation_trends` | 선택 `organizationId`, `reportItemId`, `comparison=ACTUAL_VS_PLAN`, `months=12`(최대 36), `offset=0`, `limit=50`(최대 100) | 월별 Gap 분류 대상 소명을 실제 SQL 페이지로 읽는다. 월별 선절단은 없고, 현재 월은 선택 마스터·과거 월은 지식 기준시각까지 발행된 최신 확정본이다. |
| `historical_explanations` | 선택 `organizationId`, `reportItemId`, `sourceType=MONTHLY`(또는 `ANNUAL_PLAN`/`ALL_CONFIRMED`), `endMonth=YYYY-MM`, `months=36`(최대 60), `offset=0`, `limit=50`(최대 100) | 과거 확정 원천의 수락 소명을 비활성 여부나 Gap 임계치로 제외하지 않는다. 원문·기획팀 검토 메모·검토자·회차·수정본 출처와 전체 조직/월별 건수를 반환한다. |
| `financial_trends` | 선택 `organizationId`, `endMonth=YYYY-MM`, `months=36`(최대 60), `offset=0`, `limit=50`(최대 200) | 월별 조직 실적과 해당 확정본에 고정된 계획을 비교한다. 전체 조회 범위의 `monthlyTotals`·`annualTotals`는 서버에서 계산한다. |
| `report_item_breakdown` | 선택 `organizationId`, `reportItemId`, `offset=0`, `limit=50`(최대 200) | 고정 원천의 조직×보고항목 전체를 안정적인 다음 페이지로 조회한다. |
| `approved_explanations` | 선택 `organizationId`, `offset=0`, `limit=50`(최대 100) | 고정 제출본의 승인 소명을 실제 DB에서 조회한다. 저장 연구의 최초 50개 표본으로 조회 범위를 제한하지 않는다. |
| `workflow_status` | 선택 `organizationId` | 기존 HOME 마감·할 일 API와 고정 마스터 조직의 최신 제출·요청·미회신·검토 현황을 읽는다. 기존 업무 화면 링크를 제공한다. |
| `scenario_simulate` | `targetProfitEok`, `targetYear`, `protectedCategories`, `candidates` | 저장 분석 없이 기존 `DecisionScenarioCalculator`로 가정 후보의 순효과·기간·보호 비용·중복을 검사한다. |

`comparison`은 `ACTUAL_VS_PLAN`, `ACTUAL_VS_PREVIOUS`, `ESTIMATE_VS_PREVIOUS`, `ESTIMATE_VS_PLAN` 중 하나다. `explanation_detail`의 기본/최대 limit은 10/20이며 추세·역사 조회의 페이지 한도는 위 표를 따른다. 역사·추세·항목 조회 offset은 0~1,000,000이다. 공통 `total`, `returned`, `offset`, `limit`, `hasMore`, `nextOffset`, `scopeKey`로 같은 범위의 이어 읽기를 지원한다. `complete`는 원천 기간·조직·금액 범위의 결측 여부이며, 다음 원문 페이지가 남았는지는 `hasMore`로 별도 판단한다. 정상적인 페이지 나눔은 `truncated=false`다. 전체 집계를 확인했다는 것과 원문 전체를 읽었다는 것은 구분한다.

`endMonth`는 기본적으로 현재 재무 기준월이고, 그 이후 월은 거부한다. 예를 들어 2026년 기준에서 `months=24,endMonth=2025-12`를 지정하면 정확히 2024년 1월~2025년 12월을 읽는다. 과거 월의 수정 버전 순번을 현재 마스터의 순번으로 제한하지 않는다. 원천이 없는 월·조직은 `periods`에 `MISSING_BASELINE`·`MISSING_ORGANIZATION`으로 남기며 0원으로 대체하지 않는다. 12월의 추정 Gap 비교처럼 적용할 다음 기간이 없으면 `NO_APPLICABLE_PERIOD`로 명시한다.

## 소명·추세의 의미

`explanation_detail`은 `explanation_overview.items[].explanationId`, `approved_explanations.items[].facts.explanationId`, `explanation_trends.items[].explanationId`, `historical_explanations.items[].explanationId`로 실제 반환된 ID만 허용한다. 승인된 원천의 비활성 검토항목은 역사 근거이므로 상세 조회에서 차단하지 않는다. 허용 제출본·조직·현재 수락 여부 검사는 유지한다. 다른 관찰의 임의 문자열이나 상세 조회에서 유추한 ID는 허용하지 않는다. 상세의 `link.query`에는 서버가 확인한 `requestId`, `organizationId`, `submissionId`, `reviewItemId`를 제공한다. 변경용 상태 토큰과 파일 URL은 공통 JSON 경계에서 제거한다. 첨부 본문은 읽지 않는다.

`rounds`, `comparisonRows`, `evidence`는 각각 같은 offset/limit로 나누며, 각 목록 전체 수와 `nextOffset`을 제공한다. `selectedExplanation`은 선택한 수락 소명이고, 이후 검토 중 회차와 구분한다.

추세의 `repetitions`는 **현재 페이지에서 같은 조직·보고 항목·저장된 분류**가 서로 다른 월에 등장한 경우다. 같은 원인이 반복되었다거나 위험이 증가했다는 인과 판단이 아니다. 분류되지 않은 항목을 임의로 묶지 않는다. 각 `items`에는 원문, 소명·검토 항목·제출본 ID, 해당 월의 masterId와 기간을 함께 제공한다. Gap 금액을 여러 월에 걸쳐 더하지 않는다. 분류와 수락 상태는 조회 시점 값이므로 과거 발행 시점에 동결된 승인 상태라고 표현하지 않는다.

## 가정 계산 계약

후보는 1~10개이며 다음 필드를 모두 명시한다.

| 필드 | 의미·검증 |
| --- | --- |
| `id`, `organizationId`, `title` | 중복 없는 후보 ID, 고정 기준에 포함된 조직, 200자 이내 제목 |
| `type`, `amountEok` | `REVENUE` 또는 `NET_PROFIT`, 양수 억원 십진 문자열 |
| `contributionMarginPercent` | 매출 유형은 0~100의 소수 6자리 이내 문자열, 직접 증익은 null 또는 생략을 받아 서버에서 null로 정규화 |
| `implementationCostEok`, `embeddedEffectEok` | 명시한 추가 비용과 이미 기준에 반영된 효과. 없는 입력을 자동으로 0으로 만들지 않음 |
| `recognitionMonth` | 1~24 정수. 실적 기간 및 목표 연도 밖 효과는 기존 계산기가 제외 |
| `category` | 기존 후보 비용 분류. 보호 비용이 있으면 UNKNOWN도 제외 |
| `duplicateGroup` | 같은 효과를 묶는 100자 이내 문자열, 빈 문자열 허용 |
| `assumptionNote` | 1~1000자 가정 설명 |

억 원 입력은 정수 16자리·소수 8자리 이내 문자열이며, 지수·음수·JSON 실수·선행 0 형식을 허용하지 않는다. 목표 연도와 고정 전망 연도가 다르면 계산하지 않는다. 보호 비용은 `HEADCOUNT`, `RND`의 중복 없는 목록이다.

서버가 모든 후보를 `ASSUMPTION`으로 생성한다. 도구 인자에 `REVIEWED`, 승인 상태 등을 넣을 수 없다. 응답은 `inputBasis=UNCONFIRMED_ASSUMPTIONS`, `assumptionsConfirmed=false`, `needsConfirmation=true`, `saved=false`이며 입력 가정 전체와 계산 결과를 함께 보여준다. 이는 산식 검증이지 사용자 확인·사업 실행 가능성·효과 실현 검증이 아니다. Agent는 입력이 부족하면 확인 질문을 해야 한다.

## 항목 조회 누락 수정

기존 `report_item_breakdown`은 전체 조직에서 상위 100개 손익 근거를 읽은 뒤 조직·항목을 필터링하여, 실제 데이터가 있는 조직을 찾지 못할 수 있었다. 이제 `DecisionBusinessReadStore.pnlItems`가 고정 제출본의 SQL WHERE에 조직·항목 조건을 먼저 적용한다. 범위 전체 건수 `availableCount`와 표시 상한, `hasMore`를 반환한다. `sourceLimit=null`, `sourceLimitMayApply=false`이며, 저장 분석이 있어도 최초 조사에 제한적으로 포착한 근거를 재사용하지 않는다. 고정 제출본의 현재 읽기 값임을 명시하고 `capturedAt=null`을 유지한다. 기존 조사 저장본은 변경하지 않는다. `offset`과 안정 정렬을 지원하며 빈 마지막 페이지에서도 전체 건수를 보존한다. 차이 금액의 절댓값을 우선 정렬하고 조직/항목 ID로 동률 순서를 고정한다.

## 역사 데이터와 현재 숫자의 구분

`historical_explanations`는 `explanationId`를 안정 ID로 사용한다. `isLatestSubmission`, `submissionSeq`, `active`, `reviewRound`, `inheritedFromId`, `sourceMasterIds`로 이전 수정본·회차·계승 회신을 구분한다. 서로 다른 회신을 자동으로 독립 사건이라고 세거나 과거 소명 금액을 현재 손익에 더하지 않는다. `summary`의 조직·월별 건수와 검토 메모 보유 수는 전체 범위 집계이고 `items`는 실제 읽은 원문 페이지다.

`sourceType=MONTHLY` 기본값은 월별 확정 원천만 조회한다. `ANNUAL_PLAN`은 연간 확정 계획의 수락 소명만, `ALL_CONFIRMED`는 두 확정 원천을 함께 읽는다. 전체 승인·확정 소명 요청은 `ALL_CONFIRMED`를 사용한다. 연간 계획만 검토할 때 월별 수천 건을 먼저 훑지 않고 `ANNUAL_PLAN`으로 바로 페이지 조회한다. 미수락·미승인·확정 마스터에 포함되지 않은 회신은 확정 근거로 승격하지 않는다.

각 행의 `sourceMasterType`은 `MONTHLY` 또는 `ANNUAL_PLAN`이다. 연간 행은 `scenario=PLAN`, `sourceYear=itemYear`이며 `sourceMasterIds`와 `sourceMasterSeqs`는 ID 오름차순의 1:1 목록이다. 연간 master는 조회 연도와 `knowledgeAsOf`까지만 허용하고, 서로 독립인 월별 master의 seq 상한을 연간 master에 적용하지 않는다. 현재 월별 재무 기준의 계획을 바꾸는 동작은 아니다.

`periods`는 월별 확정 원천 커버리지, `annualPeriods`는 연간 원천의 연도별 최신 확정 ID·seq·허용 조직 충족 상태다. 연간만 조회하면 `periods=[]`이며 없는 월별 실적 때문에 `complete=false`로 만들지 않는다. 전체 원천 조회는 두 커버리지를 모두 만족해야 한다. `summary.months`는 월별 소명, `summary.annualPlans`는 연간 계획 소명이며 `monthlyExplanationCount`·`annualPlanExplanationCount`와 조직별 `sourceMasterType`도 분리한다. 원문 페이지의 `scopeKey`에는 선택한 sourceType이 포함된다. 보고서와 XLSX는 연간계획 확정본·연도·원천 ID·차수를 표시하고 월별 실적 소명으로 해석하지 않는다.

계승된 회신의 현재 `reviewNote`가 비어 있어도 이전 검토 기록은 별도 `inheritedReview`로 확인한다. `sourceExplanationId`, `sourceReviewItemId`, `sourceSubmissionId`, `reviewNote`, `reviewerName`, `reviewerRole`, `reviewedAt`와 대상 연월·구분을 함께 반환한다. 같은 조직·항목·연월·구분의 수락 소명이며 승인 제출·확정 원천·지식 기준시각을 충족한 상속 경로만 따라가고, 순환 참조는 제외한다. 원본에 기록된 가장 가까운 검토 의견을 제공하며 현재 회차의 검토 의견으로 복사하거나 표시하지 않는다. `summary.withInheritedReviewNoteCount`는 이 별도 기록을 보유한 행 수다. 모델·화면·XLSX는 `inheritedReview.reviewNote` 본문 경로를 인용하고 “이전 소명 검토 의견”으로 구분한다.

`financial_trends`는 현재의 선택 마스터를 다른 최신 버전으로 바꾸지 않는다. 과거 각 월은 `knowledgeAsOf`까지 발행된 최신 확정본이며 계획은 그 마스터의 `plan_submission_id`를 사용한다. `summary.monthlyTotals`와 `summary.annualTotals`는 전체 원천에서 계산한 합계다. `monthCount`, `organizationCount`, `fullPeriodCoverage`가 불완전하면 그 숫자를 완전한 전사 연간 실적으로 설명하지 않는다. 누락 금액은 `amountsComplete=false`, `missingAmountCount`, `complete=false`로 표시한다.

## 함수 명세·호출 관계

| 클래스·함수 | 호출 관계·목적 | 입출력·오류·부작용 |
| --- | --- | --- |
| `DecisionAssistantTools.normalize/execute` | 기존 실행 원장 → 신규 도구 정규화·실행 | 공통 객체/권한/고정 기준 검사, 업무 DB 쓰기 없음 |
| `DecisionAssistantTools.reportItems` | `DecisionBusinessReadStore.pnlItems` | 선택 조직·항목, 전체 수+표시 근거, 읽기 오류, DB 읽기 |
| `DecisionBusinessTools.supports/normalize` | 공통 도구 → 허용 인자와 정밀 금액 검증 | 정규 JSON, 형식 오류 시 IllegalArgumentException, 메모리 사본만 변경 |
| `DecisionBusinessTools.detail/detailSources` | 현재 실행 원장 → 소명 ID/제출본 허용 → 기존 detail/evidence 서비스 | 원문·회차·셀·링크, 미관찰/범위/수락 상태 오류, DB 읽기 |
| `DecisionBusinessTools.trends/repetitions` | 과거 master 조회 → 월별 소명 읽기 → 같은 분류의 서로 다른 월 표시 | 원문·월별 출처·완전성·반복 목록, 결측 명시, DB 읽기 |
| `DecisionBusinessTools.history/financialTrends/historyValue/historyEnd` | 재무 기준·지식 기준·선택 기간 검증 → 역사 조회 | 원문/정밀 금액 페이지·전체 분포·원천 누락, 미래 종료 월 거부, DB 읽기 |
| `DecisionBusinessTools.workflow` | HOME status/todos + 조직별 최신 업무 조회 | 전사 집계와 선택 조직 목록·링크, DB 읽기 |
| `DecisionBusinessTools.simulate` | 정규 후보 → 기존 시나리오 계산기 | 미검증 가정·조건부 결과·제외 사유, 연도/금액/조직 오류, 메모리만 |
| `DecisionBusinessTools.won/value/wireIntegers` | 정밀 단위 변환·공통 결과 구성·작은 long 건수의 HTTP 왕복 IntNode 일치 | 정확한 원 문자열·안전 JSON, 변환 오류, 부작용 없음 |
| `DecisionBusinessTools.fields/identifier/text/integer/decimal/invalid` | 정규화 보조 | 허용 키·long ID·길이·범위·정밀 숫자 검사, 고정 안전 오류, 메모리만 |
| `DecisionBusinessReadStore.pnlItems` | 고정 제출본의 범위 조건 → 집계 → LIMIT/OFFSET | 빈 페이지에도 전체 건수·손익 근거 유지, DB 읽기 |
| `DecisionBusinessReadStore.explanation` | 실제 관찰 ID+허용 제출본 → 현재 수락 소명 링크 | 실제 검토 항목·요청·조직·제출본, 부재 시 null, DB 읽기 |
| `DecisionBusinessReadStore.historicalBaseline` | 연·월·asOf → 해당 시각 이전 최신 확정본 | 기준 또는 null, DB 읽기 |
| `DecisionBusinessReadStore.trend` | 고정 월·제출본·조직·비교 → 수락 소명 | 전체 수·상한 내 원문, 대상 기간 없으면 빈 결과, DB 읽기 |
| `DecisionBusinessReadStore.historicalExplanations/financialHistory` | `DecisionHistoricalReadStore`의 기간·지식 시각·조직 조건 조회 | 전체 건수·페이지·원천 완전성, DB 읽기 |
| `DecisionHistoricalReadStore.explanations/financial/financialTotals/periods` | 과거 마스터 원천 → 원문·검토 메모 또는 고정 계획 대비 금액 → 전체 집계·기간 검사 | 고유 원문 ID·실제 수정본·월/연 합계·결측, DB 읽기 |
| `DecisionHistoricalReadStore.explanationRow/financialRow/parameters/money` | 원문 메타데이터·정밀 금액·바인딩 직렬화 | 결측 유지·미래 범위 없음·원 금액 문자열, 부작용 없음 |
| `DecisionBusinessReadStore.workflow` | 고정 기간/조직 → 최신 제출본·현재 회차 | 실제 요청·미회신·수락·기한, DB 읽기 |
| `DecisionBusinessReadStore.parameters/money` | 고정 쿼리 바인딩·결측 보존 | 숫자 ID와 정밀 문자열, 형식 오류, 부작용 없음 |

`DecisionBusinessToolsTest`는 가정 계산·제외 사유·금액/권한 주입·소명 ID 허용·이력 연결·기간 결측·이전 200건 상한 이후 페이지·업무 범위를 메모리 대역으로 검증한다. `DecisionBusinessReadStoreTest`는 실제 생성된 prepared SQL에서 조직/항목 필터가 집계·LIMIT보다 먼저 적용되고, 고정 제출본·현재 회차·수락 상태가 바인딩됨을 DB 연결 없이 검사한다. `DecisionHistoricalReadStoreTest`는 과거 원천의 승인·조직·지식 시각과 고정 계획 조건을 검사한다. 실제 SQL은 기존 RDS의 읽기 전용 연결로도 실행해 페이지·건수·검토 메모·기간 범위를 확인한다. 이 조회 검증은 업무 데이터를 변경하지 않는다.
