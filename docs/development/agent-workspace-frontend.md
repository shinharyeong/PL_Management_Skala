# 보고서 작업공간 프론트엔드

`LiveDecisionAgentPanel.vue`의 기본 화면은 하나의 문서를 갱신하는 `DecisionReportWorkspace.vue`다. 이전 목표 폼·저장 분석·후보 편집·업무 처리·대화 화면은 `DecisionAdvancedWorkbench.vue`에 보존하고 **저장 분석·실행 업무**에서 연다.

최신 PR #136의 AI 드롭다운·아카이브 메뉴를 유지한 채 이 진입 화면을 연결한다. 기존 Agent 화면에 추가된 `vTableViewport`는 이동된 `DecisionAdvancedWorkbench` 루트에 적용하여 기존 업무 표의 내부 스크롤을 유지한다. 새 보고서 작업공간은 문서 전체를 읽는 기존 스크롤 흐름을 유지한다. `PrototypeApp`의 인사이트 요약은 여전히 인증된 기획자가 인사이트 화면에 진입할 때만 조회한다.

## 기준과 문서 수명

- 최초 접속은 `/workspace/basis`의 `proposed`를 사용한다. 클라이언트가 현재 연도나 목록 첫 행으로 최신 기준을 추정하지 않는다.
- 이전 사용자 세션 ID가 있으면 `/workspace/sessions/{id}`를 읽는다. 유효한 이전 기준을 최신본으로 조용히 바꾸지 않는다. `lastRunId`가 있으면 마지막 실행도 읽어 실패 안내와 마지막 정상 문서를 함께 복원한다.
- 기준 변경은 이전 문서를 숨기고 새 임시 세션을 준비한다. 이전 실행의 늦은 응답은 화면 세대 번호와 중단 신호로 차단한다.
- 자연어에 다른 연도가 명시되면 현재 기준 유지 또는 기준 변경을 확인한다. 금액에 들어 있는 네 자리 수를 연도로 해석하지 않는다. 복잡한 기간 요청의 조회 가능 여부는 Agent가 확인한다.
- 임시 세션은 약 1시간 또는 서버 재시작까지 이어진다. 브라우저에는 사용자별 세션 UUID만 저장하고 보고서 본문·근거·인증값은 추가 저장하지 않는다.

## 실행과 다운로드

`submit → executeRequest → POST sessions/{id}/runs → followRun → GET runs/{id} → GET sessions/{id}` 순서로 실행한다. 후속 요청은 같은 기준의 문서를 교체한다. 실패한 갱신은 앞선 정상 문서를 유지한다. 네트워크 오류의 재전송은 원래 `requestId`를 유지하고, 이미 접수한 실행은 조회만 다시 연결한다.

`acceptSession → nextTick(scrollReport)`는 새 문서 ID가 표시될 때 DOM 갱신을 기다린 뒤 현재 보고서 상단으로 이동한다. 최초 생성·후속 문서 갱신·새로고침 복원에 적용되며, 같은 문서의 반복 폴링에서는 이동하지 않는다. `scrollReport`는 `reportDocument.scrollIntoView({block: 'start', behavior: 'auto'})`만 호출하며 입력값·키보드 초점·조회 상태는 변경하지 않는다. 문서의 `scroll-margin-top: 95px`로 상단 고정 메뉴와 간격을 둔다.

보고서가 있으면 요청 폼에 `has-report` 클래스를 붙이고 입력란을 2행으로 표시한다. PrimeVue `Textarea`의 루트가 직접 `<textarea>`이므로 `.workspace-composer.has-report > textarea` 선택자가 적용된다. 마지막 스타일 선언의 최소 높이 56px가 앞선 38px 선언보다 우선하고, 최대 높이 120px는 유지된다. 이는 고정 높이가 아니라 보완 요청을 적을 수 있는 축소된 입력 범위다.

`download → POST sessions/{id}/export → fetchWorkspaceArtifact → saveReportBlob`은 현재 revision에 대응하는 보고서와 근거를 내려받는다. API 영수증의 만료·MIME·파일 크기를 검증한다. 보고서에서 직접 업무 발송·승인 API를 실행하지 않는다. 업무 링크는 `/planning/gap`과 숫자 식별자만 허용하고 요청·조직 ID가 없으면 노출하지 않는다.

## 표시 원칙

- `workspaceReport`는 세션·문서·응답의 마스터, 연도, 월, revision을 대조한 뒤 기존 `buildPreviewResult`에 연결한다.
- 사용자 요청에 없는 목표·조직 표의 빈 틀은 기본 보고서에서 숨긴다. 확인된 숫자와 연결된 근거는 기존 검증기를 사용한다.
- `scenario_simulate`는 검증 전 가정과 조건부 결과로 표시한다. 브라우저에서 금액을 재계산하지 않는다.
- `explanation_detail`은 회신 원문과 원본 시트·셀·금액을 표시하고, `explanation_trends`는 저장 분류의 반복과 조회 누락을 표시한다. 반복을 인과관계로 바꾸지 않는다.
- `workflow_status`는 고정 재무 전망과 구분되는 현재 업무 상태로 표시한다. 실제 요청·회신·검토·수락의 의미를 유지한다.
- 품질 상세는 요청별 완료 범위와 조회 실패·한도·검증 실패 사유를 안내한다. 자체 정확도 점수는 만들지 않는다.

## 함수와 호출 관계

| 파일 | 함수 | 호출 및 역할 |
| --- | --- | --- |
| `LiveDecisionAgentPanel.vue` | `openAdvanced`, `openWorkspace` | 보고서·기존 업무 화면 전환 |
| `DecisionReportWorkspace.vue` | `currentBasis`, `currentReport`, `requestedYears` | 기준·검증 문서·다른 연도 computed |
| 동일 | `api`, `acceptSession`, `initialize` | 인증 요청 수명, 응답 검증, 최초 제안·복원 |
| 동일 | `openBasis`, `changeBasis`, `matchesSelection` | 기준 선택과 기존 문서 분리 |
| 동일 | `useExample`, `submit`, `executeRequest` | 초안 입력, 기간 확인, 멱등 실행 |
| 동일 | `followRun`, `reconnect`, `retry` | 비동기 상태 조회와 재개·재전송 |
| 동일 | `download`, `openSource`, `sourceJson`, `advanced`, `dispose` | 파일·근거·업무 탐색·수명 종료 |
| `decision-workspace-api.js` | `workspaceRequest`, `validWorkspaceBasis`, `workspaceReport` | HTTP 경로, 기준·문서 검증 |
| 동일 | `runFinished`, `workspacePhase`, `workspaceQualityNotes`, `differentRequestedYears` | 실행 상태·품질 안내·기간 확인 |
| 동일 | `recalledWorkspace`, `rememberWorkspace` | 사용자별 세션 ID만 기억 |
| 동일 | `fetchWorkspaceArtifact`, `waitForWorkspace`, `wait`, `finish`, `abort` | 인증 파일 검증·중단 가능한 폴링 대기 |
| `decision-workspace-insights.js` | `workspaceInsights`, `workflowHref` | 동일 기준의 새 도구 추출·업무 링크 제한 |
| `DecisionWorkspaceInsights.vue` | `currentInsights`, `money`, `scenarioTable`, `matchesCandidate`, `repetitionTable`, `workflowTable`, `evidenceTable`, `openSource` | 원본 계산·분류·업무·증빙 표시 |
| `DecisionAdvancedWorkbench.vue` | 기존 `LiveDecisionAgentPanel.vue` 함수 전체, `canLeaveWorkbench` | 기존 기능 이동 및 보고서 복귀 때도 미저장·진행 중 작업 보호 |

검증은 `decision-workspace-api.test.js`의 기준·revision 혼합 차단, 사용자별 재개, 중단, 다운로드 검증, 링크 제한과 `DecisionWorkspaceInsights.test.js`의 실제 SFC 렌더를 포함한다. 브라우저 합성 검증은 최신본 자동 제안, 단일 문서 갱신, 새로고침 복원, 실패 시 문서 유지, 기준 변경, 다른 연도 확인, 모바일 넘침을 확인한다. 합성 검증은 실제 DB·모델 호출을 가로채며 업무 데이터를 쓰지 않는다.

## 보고서 심층 자료의 가독성

### 숫자 본문 연결과 검토 범위 보존

`buildPreviewResult → financialReport → DecisionFinanceReport`가 현재 실행에서 성공한 업무 조회의 원 금액을 본문에 배치한다. `company_pnl`은 목표 입력 없이 매출·영업비용·영업이익 전망과 확정 연간 계획 대비 차이를 표시한다. 목표가 있으면 별도 목표 비교를 이어 표시하며, 계획액 자체가 응답에 없으면 차이로 역산해 새 값을 만들지 않는다. 연간 전망은 기준월까지 실적과 잔여월 추정의 합계라는 설명을 유지한다.

- 조직 표는 계획 차이 절댓값이 큰 순으로 표시한다. 전체 조직 조회 뒤 특정 조직을 추가로 읽어도 더 넓은 범위의 표를 유지하며, 각 행은 해당 조회 원문 ID를 가진다.
- `monthly_pnl`은 기준월 실적 표로만 표시한다. 내부 company 합계는 전체 마스터 조직, 조직 표는 선택한 범위라는 차이를 밝히며 월간 금액을 연간 카드에 넣지 않는다.
- `report_item_breakdown`은 같은 제출본의 계획·연간 전망·이익 영향을 표시한다. HOME의 확정 연간 계획과 다른 기준이므로 직접 합산하지 않는다. 영향 절댓값이 큰 6개를 먼저 표시하고 나머지는 펼쳐 확인한다. 전체 조회 범위·미조회 페이지·누락 금액도 구분한다.
- `pnl_waterfall`은 매출·차감 비용·영업이익의 구성표와 막대로 표시한다. 계획 대비 변동이나 추가 개선 가능액으로 설명하지 않는다. 막대 좌표 외 금액은 Number로 변환하지 않는다.
- 승인 소명과 소명 현황의 원문은 대상 월·비교 기준을 표시한 관련 회신이다. 연간 차이 전체의 인과 원인으로 연결하지 않는다. 같은 explanationId로 추가 조회하면 제출·항목 ID와 해당 원문 출처를 유지하고, 명시적으로 `active=false`인 이력은 현재 검토 대상에서 제외됐음을 표시한다.
- 미조회·실패·자료 없음·형식 확인 필요를 구분한다. `Report.sections`의 `NOT_RECHECKED`는 기존 원문 숫자를 다시 섞지 않고 해당 범위를 다시 확인하지 못했다는 설명을 남긴다. 기존 보고서의 항목이 조용히 사라지는 것으로 표현하지 않는다.
- 금융 본문과 작업공간 조직 표는 억원 소수 둘째 자리로 표시만 반올림한다. `formatRoundedMoney`는 기존 십진 파서와 BigInt로 양·음수의 중간값을 0에서 멀어지는 방향으로 반올림하며, 금액을 Number로 변환하지 않는다. 각 값의 title에는 원 단위·억원 단위 정밀값을 함께 유지하고 조회 원문·인용·계산·내보내기의 값은 바꾸지 않는다. 기존 작업공간 밖 화면의 정밀 표시도 유지한다.

| 함수·컴포넌트 | 역할과 호출 관계 |
|---|---|
| `financialReport` | 응답 원장 → 성공한 동일 기준의 company/monthly/item/waterfall/소명 표시 모델 및 실패 상태 |
| `emptySection`, `sameBasis` | 미조회 기본 상태·현재 master/연도/월/분석 revision 일치 검사 |
| `companySection`, `monthlySection` | 같은 원 금액 계약을 기간별 표시 모델로 분리; 전사 합계와 선택 조직 범위 보존 |
| `itemSection`, `waterfallSection` | 비교 기준·정밀 원 금액·원천 ID·조회 상한을 보존하는 표·구성 단계 |
| `appendApproved`, `appendOverview` | 소명 ID로 원문 중복 제거, 기존 식별자·검토 대상 여부·원문 출처 유지 |
| `byImpact`, `money`, `text`, `count` | 정밀 절댓값 정렬 및 형식 검사; 금액 합산·효과 계산 없음 |
| `DecisionFinanceReport.currentMetrics/sectionMessage/pendingSections` | 확인된 KPI 및 상태 사유 선택; 이전 결과 재사용 없음 |
| `money/signed/tone/goalDifference/barWidths/openSource` | 단위 표시·서버 유불리·목표 비교 선택·차트 좌표·현재 관찰 열기 |
| `DecisionPreviewReport.currentFinance/organizationEmptyText` | 상태 변경 시 과거 금액 숨김 및 조직 미조회/실패/미재확인 안내 |
| `formatRoundedMoney`, `DecisionFinanceReport.exactTitle`, `DecisionPreviewReport.exactMoneyTitle` | 원값을 바꾸지 않는 본문 반올림 표시와 마우스 설명의 정밀 원값 |
| `DecisionReportWorkspace.acceptSession → nextTick(scrollReport)` | 유효한 새 문서 ID를 반영한 뒤 DOM 갱신 후 보고서 상단으로 이동. 같은 문서 폴링·초점·입력·조회 결과는 변경하지 않음 |

합성 관찰을 실제 Vue·PrimeVue SSR까지 연결하여 목표 없는 손익, 소명과 연간 비교의 구분, 월간/연간 격리, 원문 이스케이프, 실패/미재확인 상태, 조직 전체→상세 조회 후 범위 보존을 검사한다. 검증용 합성 금액은 실제 RDS 수치의 증거로 사용하지 않는다.

`DecisionPreviewReport`의 작업공간 표시는 `핵심 결론 → 손익 숫자 → 핵심 논점과 기획 검토 → 분석 부록 → 조회 근거 → 검토 진행` 순서다. 현재 유효한 `company_pnl`의 영업이익 전망·계획 차이가 모두 있으면 원금액을 표시만 반올림해 `영업이익 전망 …억 원 · 계획 대비 …억 원`을 결론으로 쓴다. 실제 0원은 표시하고 누락을 0원으로 채우지 않는다. 두 금액 중 하나라도 확인되지 않으면 첫 논점 제목을, 논점도 없으면 기존 요약·목표 판단을 사용한다. AI 요약은 편집 완료 안내가 본문 결론으로 올라오지 않도록 닫힌 분석 부록의 **AI 종합 설명**에 원문 그대로 보존한다. `followUpQuestion`·`missingInformation`은 하단 검토 진행에 보존하며 조회를 계속할지 묻는 질문을 경영 결정 안건으로 올리지 않는다. 조직 표·항목 표·손익 구성·전체 회신·분석 카드·심층 자료는 기본적으로 닫힌 분석 부록에서 확인한다. 본문은 데스크톱 17px, 모바일 16px가 기본이다. 이 배치는 작업공간에만 적용하며 기존 목표 비교 화면의 본문과 정밀 금액은 유지한다.

`DecisionReportIssues`는 검증된 `result.issues`의 순서대로 최대 세 논점을 배치한다. 각각 제목과 확인 사실, 조직 소명 원문과 연결된 기록 의견, AI가 작성한 기획 검토 초안과 한계가 이어진다. 기록의 `reviewerRole`이 `PLANNER`일 때만 **기획팀 기록 의견**으로 표시하고, 역할이 확인되지 않으면 **기록된 검토 의견**으로 표시한다. AI 해석에는 항상 **AI 초안**을 붙이며 기록 의견이 없다고 AI 문장을 기록으로 채우지 않는다. 소명이 연결되지 않은 논점은 해당 논점에서 미확인임을 밝히며 전체 소명이 없다고 단정하지 않는다. 회신의 대상 월·비교 기준과 비활성 이력은 유지하고 연간 이익의 확정 원인·개선 효과로 승격하지 않는다. 논점 목록이 비어 있으면 **논점별 편집 미완료**를 표시하고 기존 분석·자료를 부록에 보존한다.

| 함수 | 입력·출력·호출 관계 |
|---|---|
| `DecisionPreviewReport.executiveSummary` | 작업공간의 현재 전사 OP 원금액·계획 차이 → 반올림 숫자 결론. 결측 시 첫 논점 제목 → 기존 요약·목표 판단 순서. AI 요약 원문은 분석 부록에 유지하고 금액을 계산하거나 결측을 0으로 채우지 않음 |
| `pendingRequirements` | 현재 검증 brief → 미해결 질문. 새 과제·승인 지시를 생성하지 않음 |
| `orderedFindings` | 검증 findings → 작업공간에서 사실을 먼저, 해석·가설을 뒤에 표시. 원문·근거·판단 한계 유지 |
| `scopeIndicators` | 실제 조회 수와 요구 항목 상태 → 답변한 요청/읽은 수락 소명/조회 출처. 전사 소명 합계나 금융 완결성으로 환산하지 않음 |
| `reportStatus` | 현재 표시 상태 → 검토 결과·추가 확인 필요·진행. 수치 판단이나 조회 호출 없음 |
| `DecisionPreviewReport.currentIssues` | 현재 READY/PARTIAL 결과의 검증된 논점을 최대 세 개 표시. 이전 상태의 논점·출처를 숨기며 원장이나 의미를 다시 판정하지 않음 |
| `DecisionReportIssues.reviewLabel` | 원문 검토자의 실제 역할 → 기획팀 기록 의견 또는 일반 기록 의견. 역할·검토 사실 생성 없음 |
| `DecisionReportIssues.openSource` | 현재 논점에 연결된 관찰 ID → 부모 source 이벤트. API·DB 변경 없음 |

`DecisionWorkspaceInsights`는 제목 20px, 설명 15~16px, 표 13~14px를 기본으로 사용한다. 가정 계산의 전망·잔여 Gap을 별도 지표 영역으로 구분하고 모바일에서는 세로 행으로 배치한다. 소명 원문·검토 의견·원천 셀은 `조직 회신 원문과 증빙 보기`에서 펼친다. 기간 결측·조회 범위 한계·증빙 추가 페이지 안내는 접지 않고 표시한다. 숫자, 사실/가정 구분, 기존 업무 링크와 함수 호출은 변경하지 않는다.

2026-11-30 검증: 프론트 251개 테스트, SSR 15개 화면, production build를 통과했다. 실제 읽기 전용 RDS와 모델을 통한 조직별 계획 비교→문서 표시→새로고침 재개→XLSX 다운로드를 Chrome에서 확인했다. 페이지 오류와 실패한 API 요청은 없었으며 모바일 390px에서도 가로 넘침이 없었다. 재개 시 실행 요청이 추가되지 않았고 업무 데이터 저장 요청도 없었다.

2026-11-30 숫자 본문 연결 후 추가 검증: 프론트 전체 265개 테스트, SSR 15개 화면 및 production build(411개 모듈)를 통과했다. 이 추가 실행은 합성 관찰·메모리 렌더링과 빌드 검증이며 실제 모델·RDS 왕복 검증과 구분한다.

### 관련 화면에서만 인사이트 요약 조회

기존 `PrototypeApp → useInsightSummary()`는 메뉴 배지를 위해 모든 페이지 진입에 `/api/v1/insight/summary`를 호출했다. 지금은 `insightSummaryScope`가 인사이트 화면의 인증된 기획자 ID를 반환할 때만 요청한다. Agent 화면 진입·새로고침은 이 API를 호출하지 않는다. `useInsightSummary/getScope → loadActiveSummary`는 사용자별 성공 결과를 재사용하고 화면 이탈 후 늦은 응답은 버리며, 실패한 요청은 인사이트 재진입 시 다시 시도한다. 인사이트 목록·상세·월간 표시 API나 DB 스키마는 변경하지 않는다.

후속 검증: 표시 반올림의 큰 십진수·양/음수 경계·영·결측과 인사이트 비활성/최초 활성/캐시/늦은 응답/실패 재시도를 포함하여 프론트 전체 269개 테스트, SSR 15개 화면 및 build 411개 모듈을 통과했다.

### 실제 조회와 후속 보완 검증

2026-11-30 최신 develop `cd007a1` 반영 뒤 읽기 전용 RDS·Luna·Chrome을 연결해 목표 없는 연간 손익 보고서를 검증했다. 이번 최초 실행은 모델 3회와 성공한 업무 조회 4회로 전사 손익·조직 비교·항목 비교·손익 구성을 모두 표시했다. 영업이익 전망 `146092115000`원은 화면에서 `1,460.92`억 원으로 표시되며 원값을 변경하지 않는다.

같은 문서에 두 조직의 승인 소명을 추가한 후속 실행은 기존 네 금융 범위를 재조회해 유지하고 문서를 v2로 갱신했다. 표시된 소명 원문 32건은 전체 소명이 아니므로 소명 섹션과 요청 상태를 미완료로 남겼다. 조회는 성공했지만 응답이 거부되던 페이지 건수의 Java/Python 정수 타입 왕복 오류를 수정하고 별도 회귀로 확인했다.

새로고침과 기존 사용자 세션 복원은 추가 모델 실행 없이 v2를 유지했다. XLSX 다운로드에서 `손익 요약`·`보고서 확인 범위` 시트와 정밀 영업이익 원값을 확인했다. 다운로드·복원·390px 모바일 검사에서 페이지 오류와 실패한 API 요청, 페이지 전체의 가로 넘침은 없었다. 업무 DB 쓰기·마이그레이션·독립 테스트 DB 생성은 수행하지 않았다. 최신 PR #129의 신규 인사이트 스키마 적용과 해당 파이프라인 실행은 이번 검증에 포함하지 않는다.

### 핵심 논점과 기획 검토 연결 검증

2026-11-30 핵심 논점 연결 후 프론트 전체 276개 테스트, SSR 15개 화면과 production build(414개 모듈)를 통과했다. 이후 null 검토 메모를 본문 근거로 잘못 연결하지 않는 보완은 논점 회귀 5개와 새 빌드로 확인했다. AI Assistant 136개와 백엔드 관련 87개 테스트도 통과했다.

실제 읽기 전용 RDS·Luna·Chrome에서 두 조직의 핵심 논점을 선정하고 각각 조직 소명 원문·기록된 기획팀 검토 의견·AI 검토 초안을 연결했다. 최초 보고서와 논점 순서를 바꾼 후속 보고서의 반복 검증은 실행당 모델 3~5회·성공한 업무 조회 3~5회로 완료됐다. 반복 검증 중 숫자 서술 검증 오류를 기존 수정 경로로 복구한 경우도 확인했다. 전체 소명을 모두 읽은 것은 아니므로 작업공간의 추가 확인 상태를 유지했다. 기획팀 원문이 짧은 확인 문구인 경우에도 이를 실질적인 개선 승인이나 분석 의견으로 확대하지 않는다.

후속 수정에서 숫자·논점·소명 연결을 유지하고, 새로고침은 추가 실행 없이 문서를 복원했다. XLSX에 핵심 논점·조직 회신·AI 의견이 포함됐으며 닫힌 분석 부록과 390px 모바일 표시를 확인했다. 페이지 오류·실패한 API·업무 데이터 저장 요청은 없었다. 이 검증은 실제 연결과 인용 구조의 확인이며 소명과 연간 손익 차이의 인과관계 검증을 뜻하지 않는다.

원문 대조 과정에서 실제 확인 메모를 인용하면서 기록이 없다고 쓰거나 현재 회신에 없는 원인을 서술한 모델 오류를 발견했다. 모델에게 소명 ID별 회신·검토 메모 발췌와 `PRESENT/EMPTY/NOT_PROVIDED`를 함께 전달하고 현재 선택한 회신만 사용하도록 보완했다. 단순 확인 메모는 기록의 존재를 뜻하지만 실질적 개선 판단·승인을 뜻하지 않는다. 이 보완은 자료 전달과 작성 지침의 개선이며 자동 의미 검증은 여전히 `NOT_PERFORMED`다. 근거 링크 검증이 문장 의미의 정확성을 보장하는 것으로 해석하지 않는다.

원문 묶음 보완 후 새 최초 실행과 후속 실행은 모두 모델 4회로 완료됐다. 해당 후속 보고서의 FACT 두 문장과 AI 검토 의견 두 문장을 수동으로 현재 회신·검토 메모와 대조했고, 앞서 발견한 기록 유무 충돌이나 현재 근거에 없는 구체적 원인을 발견하지 못했다. 이 결과는 그 응답에 대한 검토이며 모든 향후 응답의 의미 정확도를 보증하지 않는다.

상단 결론을 현재 영업이익 원값의 표시로 바꾼 뒤 프론트 전체 279개 테스트, SSR 15개 화면과 production build(414개 모듈)를 통과했다. 이미 생성한 실제 보고서를 추가 모델 호출 없이 복원해 숫자 결론·논점·내보내기·모바일 화면을 확인했다. 원본 AI 요약은 분석 부록에 보존하며 XLSX의 AI 설명 원문도 변경하지 않는다.
