# 보고서 작업공간의 업무 조회·가정 계산 도구

## 범위와 경계

`DecisionAssistantTools`의 기존 권한·고정 마스터 검사 후 `DecisionBusinessTools`를 호출한다. 새 도구는 업무 데이터를 저장하지 않는다. 기존 소명 상세·원천 셀·마감 현황 서비스를 사용하며, 고정 제출본과 과거 확정본의 범위를 보장하기 위한 읽기 쿼리는 `DecisionBusinessReadStore`에 둔다.

| 도구 | 인자 | 실제 동작 |
| --- | --- | --- |
| `explanation_detail` | `explanationId`, `offset=0`, `limit=10` | 같은 실행의 성공한 소명 조회에 실제 나타난 ID만 상세 서비스에 연결한다. 서버가 해당 검토 항목·조직·제출본을 다시 확인한다. 원문, 수락된 회차, 다른 회차, 원천 셀을 분리한다. |
| `explanation_trends` | 선택 `organizationId`, `reportItemId`, `comparison=ACTUAL_VS_PLAN`, `months=3`, `offset=0`, `limit=10` | 고정 기준월과 과거 월별 확정본을 조회한다. 과거 확정본은 현재 기준 발행 시각 이전의 최신 버전만 사용한다. |
| `workflow_status` | 선택 `organizationId` | 기존 HOME 마감·할 일 API와 고정 마스터 조직의 최신 제출·요청·미회신·검토 현황을 읽는다. 기존 업무 화면 링크를 제공한다. |
| `scenario_simulate` | `targetProfitEok`, `targetYear`, `protectedCategories`, `candidates` | 저장 분석 없이 기존 `DecisionScenarioCalculator`로 가정 후보의 순효과·기간·보호 비용·중복을 검사한다. |

`comparison`은 `ACTUAL_VS_PLAN`, `ACTUAL_VS_PREVIOUS`, `ESTIMATE_VS_PREVIOUS`, `ESTIMATE_VS_PLAN` 중 하나다. 소명 페이지의 `offset`은 0~10000, `limit`은 1~20이다. 월별 추세는 2~6개월이며, 각 월에서 최대 200개를 읽는다. 원천 전체 수와 실제 읽은 수를 함께 반환하고 상한에 걸리면 `complete=false`로 남긴다. 12월 기준 추정 비교는 대상 기간이 없어 완료로 표시하지 않는다.

## 소명·추세의 의미

`explanation_detail`은 `explanation_overview.items[].explanationId`, `approved_explanations.items[].facts.explanationId`, `explanation_trends.items[].explanationId`로 실제 반환된 ID만 허용한다. 다른 관찰의 임의 문자열이나 상세 조회에서 유추한 ID는 허용하지 않는다. 상세의 `link.query`에는 서버가 확인한 `requestId`, `organizationId`, `submissionId`, `reviewItemId`를 제공한다. 변경용 상태 토큰과 파일 URL은 공통 JSON 경계에서 제거한다. 첨부 본문은 읽지 않는다.

`rounds`, `comparisonRows`, `evidence`는 각각 같은 offset/limit로 나누며, 각 목록 전체 수와 `nextOffset`을 제공한다. `selectedExplanation`은 선택한 수락 소명이고, 이후 검토 중 회차와 구분한다.

추세의 `repetitions`는 **같은 조직·보고 항목·저장된 분류**가 서로 다른 월에 등장한 경우다. 같은 원인이 반복되었다거나 위험이 증가했다는 인과 판단이 아니다. 분류되지 않은 항목을 임의로 묶지 않는다. 각 `items`에는 원문, 소명·검토 항목·제출본 ID, 해당 월의 masterId와 기간을 함께 제공한다. Gap 금액을 여러 월에 걸쳐 더하지 않는다. 분류와 수락 상태는 조회 시점 값이므로 과거 발행 시점에 동결된 승인 상태라고 표현하지 않는다.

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

기존 `report_item_breakdown`은 전체 조직에서 상위 100개 손익 근거를 읽은 뒤 조직·항목을 필터링하여, 실제 데이터가 있는 조직을 찾지 못할 수 있었다. 이제 `DecisionBusinessReadStore.pnlItems`가 고정 제출본의 SQL WHERE에 조직·항목 조건을 먼저 적용한다. 범위 전체 건수 `availableCount`와 표시 상한, `hasMore`를 반환한다. `sourceLimit=null`, `sourceLimitMayApply=false`이며, 저장 분석이 있어도 최초 조사에 제한적으로 포착한 근거를 재사용하지 않는다. 고정 제출본의 현재 읽기 값임을 명시하고 `capturedAt=null`을 유지한다. 기존 조사 저장본은 변경하지 않는다.

## 함수 명세·호출 관계

| 클래스·함수 | 호출 관계·목적 | 입출력·오류·부작용 |
| --- | --- | --- |
| `DecisionAssistantTools.normalize/execute` | 기존 실행 원장 → 신규 도구 정규화·실행 | 공통 객체/권한/고정 기준 검사, 업무 DB 쓰기 없음 |
| `DecisionAssistantTools.reportItems` | `DecisionBusinessReadStore.pnlItems` | 선택 조직·항목, 전체 수+표시 근거, 읽기 오류, DB 읽기 |
| `DecisionBusinessTools.supports/normalize` | 공통 도구 → 허용 인자와 정밀 금액 검증 | 정규 JSON, 형식 오류 시 IllegalArgumentException, 메모리 사본만 변경 |
| `DecisionBusinessTools.detail/detailSources` | 현재 실행 원장 → 소명 ID/제출본 허용 → 기존 detail/evidence 서비스 | 원문·회차·셀·링크, 미관찰/범위/수락 상태 오류, DB 읽기 |
| `DecisionBusinessTools.trends/repetitions` | 과거 master 조회 → 월별 소명 읽기 → 같은 분류의 서로 다른 월 표시 | 원문·월별 출처·완전성·반복 목록, 결측 명시, DB 읽기 |
| `DecisionBusinessTools.workflow` | HOME status/todos + 조직별 최신 업무 조회 | 전사 집계와 선택 조직 목록·링크, DB 읽기 |
| `DecisionBusinessTools.simulate` | 정규 후보 → 기존 시나리오 계산기 | 미검증 가정·조건부 결과·제외 사유, 연도/금액/조직 오류, 메모리만 |
| `DecisionBusinessTools.won/value/wireIntegers` | 정밀 단위 변환·공통 결과 구성·작은 long 건수의 HTTP 왕복 IntNode 일치 | 정확한 원 문자열·안전 JSON, 변환 오류, 부작용 없음 |
| `DecisionBusinessTools.fields/identifier/text/integer/decimal/invalid` | 정규화 보조 | 허용 키·long ID·길이·범위·정밀 숫자 검사, 고정 안전 오류, 메모리만 |
| `DecisionBusinessReadStore.pnlItems` | 고정 제출본의 범위 조건 → 집계 → 표시 LIMIT | 전체 건수·손익 근거, DB 읽기 |
| `DecisionBusinessReadStore.explanation` | 실제 관찰 ID+허용 제출본 → 현재 수락 소명 링크 | 실제 검토 항목·요청·조직·제출본, 부재 시 null, DB 읽기 |
| `DecisionBusinessReadStore.historicalBaseline` | 연·월·asOf → 해당 시각 이전 최신 확정본 | 기준 또는 null, DB 읽기 |
| `DecisionBusinessReadStore.trend` | 고정 월·제출본·조직·비교 → 수락 소명 | 전체 수·상한 내 원문, 대상 기간 없으면 빈 결과, DB 읽기 |
| `DecisionBusinessReadStore.workflow` | 고정 기간/조직 → 최신 제출본·현재 회차 | 실제 요청·미회신·수락·기한, DB 읽기 |
| `DecisionBusinessReadStore.parameters/money` | 고정 쿼리 바인딩·결측 보존 | 숫자 ID와 정밀 문자열, 형식 오류, 부작용 없음 |

`DecisionBusinessToolsTest`는 가정 계산·제외 사유·금액/권한 주입·소명 ID 허용·이력 연결·기간 결측·추세 상한·업무 범위를 메모리 대역으로 검증한다. `DecisionBusinessReadStoreTest`는 실제 생성된 prepared SQL에서 조직/항목 필터가 집계·LIMIT보다 먼저 적용되고, 고정 제출본·현재 회차·수락 상태가 바인딩됨을 DB 연결 없이 검사한다. 운영 DB 값이나 업무 상태를 변경하는 검증은 수행하지 않는다.
