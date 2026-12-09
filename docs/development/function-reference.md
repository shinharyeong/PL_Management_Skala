# 프론트·이슈 수정 및 보고서 연결 함수 명세

## P&L 채팅의 조회 근거, 권한과 반복 검증

| 함수 | 입력, 출력과 호출 관계 |
| --- | --- |
| `goal-agent/server/goal_agent/chat_context.py split_dashboard_prompt` | 기존 대시보드가 채팅 뒤에 붙이는 선택 문맥에서 원문과 조직 힌트를 분리한다. 월별 조회와 제출 요청의 분류에 사용한다. 사용자의 권한·기준 버전은 서버 세션과 실제 API 조회가 결정한다. |
| `goal-agent/server/goal_agent/monthly_timeline.py selected_timeline_request / monthly_timeline_observation` | 현재 선택 범위의 월별 자료 조회를 식별한다. 관찰은 `dashboard_timeline`의 기준월·월별 확정본·전사 원 단위 값에서 표시할 자료를 선택하며 선택 기준월에서 검증된 수락 소명과 오류 상태를 함께 반환한다. 인증·범위·자료 오류는 기존 조회 계약에 따라 처리한다. 기존 업무 GET과 메모리 응답만 사용한다. |
| `goal-agent/server/goal_agent/graph.py Agent.model_node / tool_node / finish` | 월별 조회가 필요한 질문에서 `monthly_timeline`의 현재 실행 관찰을 요구한다. 화면 진입 의도는 `open_workspace`를 사용한다. 과거 확정본·미확정월·조회 불가의 범위는 서버 관찰에서 읽는다. 기존 읽기 도구와 분석 메모리만 사용한다. |
| `goal-agent/server/goal_agent/monthly_timeline.py current_period_comparison_request / period_comparison_data` 및 `graph.py Agent.read_period_comparison / finish` | 선택 기준월 전사 영업이익 실적과 같은 연도 전망을 함께 요청하면 `monthly_pnl(MONTH)`과 `company_pnl(YEAR)`을 읽고 선택 기준·출처·전사 원 단위 값을 검증한다. 인증이 확인되면 성공한 기간의 근거만 인용하고 누락된 값은 조회 미확인으로 표시한다. 특정 조직이나 다른 월·연도의 조회에는 적용하지 않는다. 업무 GET과 분석 메모리만 사용한다. |
| `goal-agent/server/goal_agent/workflow.py workflow_write_requested / workflow_write_advised` / `app.py chat / execute_run` | 업무 상태를 바꾸거나 발송하라는 질문과 직전 업무 문맥을 확인한다. 명시적 요청이면 인증된 사용자 역할을 업무 서버에서 다시 확인해 Agent에 전달한다. 모델 답변에 조회 전용 역할을 벗어난 발송 안내가 있으면 권한 안내를 적용한다. 읽기·업무 실행 권한은 각 API에서도 검증한다. |
| `goal-agent/server/goal_agent/graph.py Agent.finish_read_only_workflow` | 서버가 확인한 경영진의 업무 변경 요청 → 경영기획팀 권한이 필요한 고정 안내와 읽기 범위. 실행 버튼 목록을 비우며 업무 쓰기를 호출하지 않는다. |
| `goal-agent/server/goal_agent/graph.py Agent.finish`의 인력 필수 월 | 현재 실행에서 검증된 인력 변경의 입퇴사 인원이 있고 월이 비어 있으면 `missingInformation`에 월 입력을 요구한다. 답변에도 월 요청을 포함하고 이미 지정된 월을 추정하거나 고치지 않는다. 다음 회차에 월이 입력되면 같은 누락 상태를 재사용하지 않는다. |
| `goal-agent/web/presentation.js timelineEvidenceMarkup / evidenceCards` | 월별 관찰의 출처와 기준을 대조해 답변 근거에 월·확정본·계획 출처·원 단위 금액과 소명 조회 상태를 표시한다. 선택 기준월의 버전이 일치하지 않으면 해당 월을 조회 미확인으로 표시한다. 화면 마크업만 생성한다. |
| `goal-agent/tests/golden_live.py model_case / evaluate / main` | 사례별 격리된 합성 업무 API, Node UI 계약과 설정된 모델을 반복 실행한다. 필수 판정·핵심 위반·`PASS/FAIL/BLOCKED`·판정 범위·차단 사유·모델 호출 회차를 JSONL 표준 출력으로 반환한다. 업무 DB와 결과 파일을 만들거나 수정하지 않는다. |

## 월별 업무 배치

| 함수 | 입력, 출력과 역할 |
|---|---|
| `goal-agent/server/goal_agent/workforce.py _allocation_entries / _scenario_allocation` | 업무·월·정수 인원을 검증하고 입퇴사가 반영된 월별 가용 인원과 대조한다. 월별 및 연간 배치·미배치·초과를 반환한다. 잘못된 값과 중복은 ValueError. 급여를 재배부하거나 업무를 저장하지 않는다. |
| `goal-agent/server/goal_agent/workforce_chat.py validate_workforce_context / _scenario_patch / prepare_workforce_preview / workforce_preview_facts` | 현재 배치와 모델이 지정한 업무·월별 변경을 검증하고 같은 키의 0명은 삭제로 해석한다. `graph.py`의 `update_workforce_preview`로 화면에 전달하고 인원·월은 수치 근거를 부여한다. |
| `goal-agent/web/workforce-state.js allocationValue / updateWorkforceAllocations / workforcePayload / workforceChatContext / applyWorkforcePatch` | 직접 입력과 채팅 변경에서 월·업무명이 같은 배치만 갱신한다. 지정된 배치는 계산 요청과 다음 대화 문맥에 포함한다. 빈 입퇴사 입력 자리는 배치 계산에서 생략하며 작성한 인력 조건은 보존한다. |
| `goal-agent/web/workforce-allocation-view.js quantity / payroll / workforceAllocationFormMarkup / monthDetail / workforceAllocationMarkup` | 초안과 선택 월로 배치 양식을 만들고, 서버 결과로 업무별 사람×개월 계산식, 미배치·초과, 월·연간 전체 인건비와 표를 표시한다. `workforce-view.js`와 `workforce-decision-view.js`에서 사용한다. 예외·업무 쓰기 없음. |
| `goal-agent/web/app.js submitWorkforceAllocation / renderDashboard / handleClick` | 배치 양식의 입력을 해당 운영안에 반영하고 기존 계산을 호출한다. 조직별 인력 가정은 선택 확정본과 조회 조직이 계산 결과와 일치할 때만 표시한다. |
| `goal-agent/web/workforce-answer-view.js receiptAllocation` | 선택 월의 완료 결과에서 가용·배치·미배치·부족과 월 전체 인건비를 요약한다. 계산 중이나 원값이 없을 때 이전 금액을 가져오지 않는다. |
| `goal-agent/web/app.js rememberWorkforceAllocationEdit / renderDashboard / submitWorkforceAllocation` | 월·업무·인원 입력을 운영안별 탭 메모리에 유지한다. 결과 월을 바꿔도 작성 월은 그대로이며, 적용이나 취소 시 비운다. 계정·확정 기준 변경과 운영안 전체 교체에서 이전 편집을 버린다. |
| `goal-agent/web/workspace-archive-view.js savedWorkforceAllocations / savedScenarioConditions` | 보관한 운영안과 동일 ID의 계산 스냅샷 → 저장 당시 월별 업무·인원과 월 전체 인건비. 현재 화면의 데이터로 대체하거나 재계산하지 않는다. |
| `goal-agent/web/workforce-chat-view.js questionSequenceMarkup / workforceChatMarkup` | 동작 잠금·계산 완료·펼침 상태로 기준 설정, 배치, 대안 비교, 연간 조건 검토 질문과 보고서 버튼을 표시한다. 질문 실행은 app.js의 기존 인력 채팅 경로를 사용한다. |

`goal-agent/tests/test_app.py`와 `test_workforce_decision.py`의 `test_golden_` 검증은 합성 업무 응답을 실제 조회·보고서·계산 경로에 주입한다. 모델 대역은 도구 호출을 결정하고 테스트는 응답 JSON의 기준, 금액, 순위, 소명 범위와 읽기 권한을 비교한다. 자연어 해석을 포함한 전체 사용자 검증의 질문과 합격 기준은 [P&L Agent 골든셋](pnl-agent-golden-set.md)에 둔다.

## P&L Agent 업무 예시와 위임 점검

초기 스크립트 `web/workspace-design.js`는 PR #195의 밝은 손익 관계도를 기본으로 선택한다. `web/pnl-home-view.js relationMap`은 `prOrganizationPosition`의 위치를 조직 버튼과 연결선에 공통으로 쓰고 `relationEdge`는 전사와 업무를 잇는 SVG 경로를 그린다. 좁은 화면은 같은 노드를 버튼 목록으로 표시한다. 주소의 `design=new`를 지정하면 랜딩 시안을 열고 `ontologyFieldMarkup`의 입자 SVG를 고정 배경에 한 번 연결한다. `app.js revealWorkspaceReport`는 노드 클릭으로 열린 보고서만 드러내고, `selectPnlHome`은 확정본과 조직 문맥을 유지한다. 인력 노드는 기존 시뮬레이터 첫 화면까지 연결하며 조회·계산 계약을 바꾸지 않는다.

새 디자인의 미확장 전사 화면에서 `app.js renderDashboard`는 `web/dashboard-view.js dashboardMarkup`을 거쳐 시작 화면 표시 여부를 넘긴다. `web/pnl-home-view.js landingHero`는 계정 연결이나 손익 관계도·월별 손익 진입을 제공하고, `landingReadout / companyOperatingProfit / landingAmount`는 검증한 기준월 전사 금액과 비교 상태를 표시한다. `workspace-landing.css`와 `workspace-landing-art.css`는 화면 배치와 정적 장식·포인터 움직임을 담당한다. 랜딩 렌더러는 조회·금액 산정·상태 쓰기를 수행하지 않는다.

`web/enterprise-workspace.css`는 기본 관계 화면에서 1280px 이상이면 같은 `workGrid`를 보고서 오른쪽에 두고, 그보다 좁으면 보고서 아래에 질문 입력창을 둔다. `app.js setWorkspaceSurface`는 작은 화면에서 전체 대화 또는 보고서로 이동하는 데 사용하며 `submitIntent`는 두 배치에서 같은 폼과 선택한 확정본·조직 문맥을 사용한다. 보기 전환은 초안·답변 기록을 변경하지 않는다.

`web/workspace-motion.js installWorkspaceMotion`은 새 디자인의 클릭을 관찰하고 다음 프레임에 남은 버튼, 새 상세, 열린 보고서 또는 교체된 부분 패널에 시각 효과를 적용한다. 보고서의 서로 겹치지 않는 주요 섹션은 최대 세 개를 짧게 차례로 표시한다. 효과를 취소하거나 모션 감소 설정을 적용해도 원래 클릭 처리, 초점 및 조회는 계속된다. `revealCurrentWorkspaceMonth`는 `app.js scheduleWorkspaceMonthReveal`에서 렌더링 직후 호출하며 선택월이 가려진 차트·표의 가로 위치만 조정한다.

대상은 5173의 `/pl-agent/`다. [대화 시작 안내](standalone-goal-agent.md)를 따른다. 조회 근거·금액·순위는 기존 도구와 답변 검증 계약을 유지한다.

| 함수 | 호출 관계·입출력·부작용 |
| --- | --- |
| `chatExamples({view, relation, organizationName, hasExplanation, role})` | 현재 화면·검증된 조직 이름·역할에서 최대 여섯 개의 `{id,label,question,outputs}`를 반환한다. 모델 답변·업무 데이터를 만들지 않는다. |
| `chatExamplesMarkup({examples,basisLabel,disabled})` | 예시와 기준명을 이스케이프한 카드 HTML로 반환한다. DOM·업무 상태 변경 없음. |
| `currentChatExamples()` | 이미 조회한 조직 목록과 선택 ID를 대조한 뒤 `chatExamples`를 호출한다. 별도 조회 없음. |
| `renderChatExamples()` | 현재 기준·역할·잠금을 카드에 반영한다. 사용자가 명시적으로 예시를 열 때만 대화 영역을 숨기며 기록과 입력은 보존한다. 기본 상태는 빈 대화의 빠른 질문과 입력창이다. |
| `toggleChatExamples()` | 진행 중에는 동작하지 않으며 예시/대화 가시성만 전환한다. |
| `runChatExample(id)` | 현재 목록의 질문을 `runContextAction`으로 실행하며 화면 이동을 허용한다. 소명 확인·선택 항목 점검만 기존 소명 선택을 연결한다. 입력창을 채우지 않으며 발송·승인 도구를 추가하지 않는다. |
| `runContextAction(question,label,options)` | 기본적으로 기존 화면을 유지하며 예시의 명시적 화면 요청만 이동을 허용한다. 계정·기준·epoch 검증을 유지한다. `useSelectedExplanation:false`인 별개 업무는 소명 원문 대기·실패에 막히지 않고 해당 ID를 모델에 전달하지 않는다. |
| `clearBasisResult` / `clearAnalysisSession` | 기준 변경 시 현재 대화/대시보드 보기를 유지한다. 계정 초기화는 전사 손익 관계도로 돌아오며 이전 대화·초안은 폐기한다. |
| `addMessage` / `pollRun` | 일반 답변은 대화 하단으로 이동한다. 손익·소명은 대화에 요약을 추가하고 새 보고서의 상단을 연다. |
| `openWorkspace(view,options)` | `control`을 열 때 현재 조직 ID를 조회된 조직 목록과 대조해 월별 필터에 전달한다. 모델의 월별 차트·표 요청은 도구 설명에서 `control`로 구분한다. 기존 화면 이동·인력 초안·요청 검토 동작은 유지한다. |
| `restoreConversation` / `sendPrompt` | 기준·계정·대화 초기화 시 예시를 닫고, 실제 실행 시작 성공 시 대화 보기를 표시한다. 늦은 응답은 기존 수명 검증으로 폐기한다. |

## 2026-12-07 플랫폼 업무 헬퍼

모델 기본값은 플랫폼 AI의 `app.config.Settings.openai_model`과 독립 Agent의 `goal_agent.config.Config.model`에서 `gpt-6.2-astra`다. 플랫폼 AI는 선택 dotenv → 환경변수 → 기본값 순으로 읽고, 독립 Agent는 `load_config`에서 환경변수 → 선택 dotenv → 기본값 순으로 읽는다. 양쪽 모두 Astra에는 Responses 경로를 사용한다. `ai_extract._vision_call`은 `AI_VLM_MODEL`이 없으면 공통 생성 모델을 사용하고, 소명 추적의 `insight.service.embedding_model`은 별도 임베딩 설정을 읽는다.

기존 경영기획 플랫폼의 오른쪽 헬퍼만 확장한다. 동작 범위와 조회 계약은 [플랫폼 업무 헬퍼](platform-helper.md)에 둔다. 다음 함수는 별도 파일·캐시·업무 데이터를 생성하지 않는다.

| 함수·파일 | 목적·입출력·호출 관계·예외·부작용 |
| --- | --- |
| `helper-context.js useHelperScreenContext / publish / release` | 화면 이름·조건 getter → 메모리의 불변 snapshot. 소유 화면만 갱신하며 종료 시 자신의 상태만 정리한다. getter 오류는 Vue로 전달, HTTP·저장 없음. |
| 화면별 `helperContext` | 홈/월간/연간/아카이브/보고서의 실제 연월·조직·요청·확정본·조회 상태 → 공유 조건. 없음은 추측하지 않고 조직 승인본과 master ID를 분리한다. 오류·부작용 없음. |
| `helper-assistance.js helperScope / helperScopeKey / helperScopeLabel` | 현재 라우트·사용자와 일치하는 화면 조건 → 조회 범위·변경 감지 키·표시 기준. 월간 조직 상세 외에는 store의 기본 첫 조직을 쓰지 않는다. 오류·부작용 없음. |
| `helperActions / helperIntent` | 화면 이름/질문·직전 조회 종류 → 추천 동작 세 개/조회·검색·안내 유형. 반영 질문과 지원하지 않는 지표를 구분한다. 오류·부작용 없음. |
| `helperFrequentQuestions` | 화면 이름 → 바로 실행하는 질문 카드 여섯 개의 제목·설명·문장·SVG 경로. 연간 화면에서 요청 종류를 맞춘다. 오류·외부 부작용 없음. 목록을 열면 대화 영역을 숨기되 기록은 보존하고, 질문 선택·대화 복귀 버튼으로 다시 표시한다. |
| `helperReadBase` | 질문·현재 화면·직전 성공 조회·조직 목록 → 이어 묻기는 직전 기준, 화면 복귀 표현은 현재 선택 조건의 복사본. 질문 종류와 기준 선택을 분리하고 `helperQuestionScope`에서 명시한 조건만 적용한다. 오류·부작용 없음. |
| `helperQuestionScope / helperExplanationScope` | 질문·기준·조직 목록 → 명시한 조건만 반영한 조회/검색 범위. 연월 변경 시 기존 master/request/submission ID, 연도 변경 시 annualMasterId를 해제하고 범위 표현을 검색어에서 제외한다. 잘못된 월은 입력 오류, 부작용 없음. |
| `helperErrorMessage` | API 오류 → 권한·로그인·자료 없음·재시도 안내. 내부 오류/비밀값을 출력하지 않는다. 오류·부작용 없음. |
| `helper-data.js readHelperPnl / checkedScope` | 인증 GET 함수·scope → 선택 확정본의 손익 카드와 `resolvedScope`. `/home/status` 후 `/home/pnl`, `/home/divisions`, `/home/division-pnl` 호출. 조건·API·응답 오류는 전파, GET 외 부작용 없음. |
| `pnlCard / pnlBasis / emptyCard / money / differenceTone` | 서버 십진 금액·기준·자료 상태 → 핵심 수치·비교 행·빈 상태. 기존 `formatMoney/subtract/compare` 사용. 영업손실과 계획 대비 개선을 별도 설명하고 비용의 유불리 방향을 반영한다. 오류·외부 부작용 없음. |
| `readHelperProgress / requestRows / submitted / progressRow` | 요청 종류·기간·조직 → 요청 대상의 미제출/전체 상태 카드. 최대 20페이지·반복 커서 검사 후 요청 상세 조회, 기존 상태·날짜 포맷 재사용. 불완전 목록·기준 불일치는 오류. GET 외 부작용 없음. |
| `HelperWidget.vue runRequest / turnCurrent / push` | 사용자 질문·작업 → 현재 사용자·화면에 유효한 대화. 화면 변경 세대를 고정해 다른 기준을 거쳐 돌아온 뒤의 늦은 결과도 폐기하고 오류를 카드로 변환한다. 대화·스크롤·로딩 메모리만 갱신. |
| `answer / readData / statusReply / interpretWithAi` | 질문 → 규칙 분류/기존 AI 의도 해석 → 기존 조회 → 카드 또는 기능 선택. 숫자 질문은 조직명 때문에 소명 검색으로 분류하지 않는다. API 오류는 runRequest에서 처리, 읽기·대화 갱신. |
| `findExplanation / noResult / runFollowUp / relatedExplanations` | 화면/직전 결과 조건 → 승인본 소명 검색·후보·원문 버튼. 마지막 조회 종류를 분리하고 빈 결과에 조건 변경 버튼을 제공한다. 조회 오류 전파, GET·기존 해석 API·검색 기억 갱신. |
| `chooseOrg / chooseYear / chooseMonth / chooseCandidate / chooseReadOrganization / changeSearch / submit` | 입력·선택 → 부족한 조건을 확정해 조회. 처리 중 입력을 지우지 않는다. 오류는 runRequest에서 변환, 읽기·메모리 상태 변경. |
| `taskHelp / progressDestination / go / findTarget / focusTarget` | 질문·조직 행/등록 목적지 → 사용 안내 및 기존 화면 이동·행 열기. 월간 기간을 맞춘 뒤 조회하고 한 영역만 강조한다. 라우트/DOM 오류 가능, 업무 변경 없음. |
| `helper-widget.test.js node / removeNode / insertNode / sibling / patchProperty / setElementText / setText / parentNode / textNode / commentNode / elementNode` | Vue 렌더러 호출 → 메모리 트리·속성·입력 리스너. 실제 브라우저·파일·네트워크 부작용 없이 컴포넌트 입력을 재현한다. |
| `findAll / content / settle / mountHelper` 및 내부 `api / ask / click / screen / texts / lastRead` | 실제 SFC·테스트 조건 → 독립 Pinia·라우터에서 질문·선택·화면 변경·지연/실패 응답을 검증한다. 알 수 없는 API와 assertion 실패는 오류, 모든 상태는 메모리 안에 유지하고 종료 시 복원한다. |
| 월간·연간 `openHelperOrganization / isCurrent / expand` | 유효한 helperTarget → 같은 기간의 조직 행 펼침. 연간 helper-period는 연도만 맞춘다. 기존 revealOrganization/toggleOrganization/openRow 재사용. 조회 오류는 알림, 사용자·기간 변경 후 이전 이동 무효화. |

## 2026-12-07 독립 Agent 제출 요청 허브와 검토 동작

아래 경로는 `goal-agent/` 기준이다. 기존 플랫폼은 읽기 전용 참고 출처이며 이 연결은 독립 Agent에만 추가한다. 호출은 `open_workspace(workflow) → 요청 목록 GET → 사용자 초안 → 미리보기 POST → 최종 버튼 → 권한·상태 재검증 → 고정 원 서버 POST → 처리 상태 GET` 순서다. 모델은 화면만 열고 발송·승인을 호출하거나 완료를 주장하지 않는다. 검증 범위와 플랫폼 참고 출처는 [구현 기록](standalone-goal-agent.md)에 둔다.

| 함수·파일 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `server/goal_agent/workflow.py PreparedAction / WorkflowClient.request` | 고정 미리보기는 기존 손익·조직 scope 외에 선택 `request_id`를 보관한다. HTTP는 제출 요청·항목·제출본의 명시 GET/POST 허용 목록만 사용하고 모든 POST에 중복 방지 키를 요구한다. 요청 생성/대상 추가, SELECT/APPROVE/EXCLUDE/REQUEST_EXPLANATION, 소명 ACCEPT/REQUEST_AGAIN, 제출본 APPROVE/REJECT만 허용한다. 통신·응답 오류는 비밀 없는 BusinessError, 자동 재시도 없음. POST는 최종 사용자 확인 경로에서만 호출한다. |
| `WorkflowClient.context` | 검증된 확정본·조직·역할·`request_id?` → 실제 요청/제출본/항목/이력, `requestId/requestType/period`, 허용 동작·불가 사유 및 비공개 토큰. 생략 시 확정월 월간 요청, 지정 시 같은 연도의 해당 요청 기간을 검증한다. 과거 확정본에 없는 조직은 검증된 요청 대상에서만 얻고 `organizationSource=REQUEST_TARGET`으로 표시한다. 연간은 항목 tree 없이 제출본 승인·재제출만 연결하고 NOT_SUPPORTED를 유지한다. 잘못된 범위·인증은 BusinessError, 조회 실패는 UNAVAILABLE. 기존 GET 외 부작용 없음. |
| `WorkflowClient.tracking_items / read_item` | 같은 제출본의 실제 월간 항목과 토큰 → 소명 회차 및 대기/회신/수락/미확인 상태. 일반 이력은 최대 16개, RE_REVIEW 회신은 모두 읽되 동시 4개·건당 3초로 제한한다. 항목·월·scenario·토큰 불일치는 BusinessError로 이전 근거 혼합을 막고 상세 실패는 UNAVAILABLE다. GET·메모리 갱신만 수행한다. |
| `workflow.py _managers / _set_allowed_actions` | 원 요청 대상 담당자, 제출본 PENDING 여부·검토 탭·검증된 최신 소명 → 실제 ID/이름/이메일과 context/submission/reviewItem의 `allowedActions`, `actionUnavailableReasons`. RE_REVIEW의 최신 PENDING 회신 원문이 있어야 단건 소명 판단을 연다. 가능한 행에 `latestExplanationId/latestExplanationRound/latestExplanation`을 보존한다. 수신자·원문·상태를 추정하지 않고 메모리 DTO만 갱신한다. |
| `workflow.py _timestamp / _explanation_rounds / _submission_tracking / _review_rows / public_context` | 원 시각·소명·요청 기간·트리 → 원문 이력·실제 업무 기간의 항목과 표시용 필드, 서버 전용 토큰 제거. 소명 ID/회차 중복·허용하지 않은 판단·트리 토큰 오류는 BusinessError. 연간 항목을 월간 실적에 끼우거나 수락 시각을 생성하지 않는다. 반영 연결 ID가 없어 REFLECTION은 UNVERIFIED다. 변환 외 업무·파일 부작용 없음. |
| `workflow.py _comment / _due_at / prepare_action` | 최신 내부 context·사용자 입력·계정 → 상태별 action 검증, 선택항목 토큰과 원문을 고정한 10분 `PreparedAction`. comment는 최대 4,000자, 소명 요청문은 5,000자, 기한은 시간대 포함 미래 시각. 소명 판단은 정확히 한 행, 제출본 승인은 행 선택 없이 처리한다. `effect`는 실제 상태 전이와 반영 한계를 설명한다. 입력·권한·상태 오류는 BusinessError, 미리보기 생성만 수행하고 발송하지 않는다. |
| `workflow.py _fingerprint / verify_prepared / verify_action_response` | 확정본·조직·선택 requestId·제출본/항목 토큰·허용 동작·소명 원문 → 변하지 않은 명령만 실행 허용. 사용자·만료·상태 변경은 BusinessError. 성공 응답의 항목 ID/탭 또는 제출본 ID/상태, 소명 ID/회차/판단을 검증한다. 다른 회차·잘못된 성공은 완료로 만들지 않는다. 검증 자체의 외부 쓰기 없음. |
| `server/goal_agent/request_center.py PreparedRequest / _public_request / _organization` | 원 요청 요약·조직 → 상태 토큰을 제거한 표시 필드와 실제 담당자, 고정 발송 미리보기 구조. 잘못된 ID·기간은 BusinessError. 조직 이름·수신자를 실제 발송 대상으로 생성하지 않으며 변환만 수행한다. |
| `request_center.py request_overview / request_public` | 인증 클라이언트·손익 기준·역할·선택 요청 → PLANNER에게 같은 연도 연간/월간 전체 요청, 활성 조직, 선택 요청 대상·기한·최신 제출본. EXECUTIVE는 원 서버 호출 없이 READ_ONLY·권한 안내·빈 목록을 반환한다. 각각 최대 20페이지·반복 커서·중복 ID·목록/상세 기간을 검사한다. 토큰은 내부 키에 보관하고 공개할 때 제거한다. 조회 불완전은 BusinessError이며 빈 요청으로 위장하지 않는다. GET만 수행한다. |
| `request_center.py request_fingerprint / prepare_request` | 최신 목록/대상·유형/월·조직·기한·본문·계정 → 동일 기간 요청이 없으면 CREATE_REQUEST, OPEN 월간 요청이면 미선택 활성 대상만 ADD_TARGETS. 연간 중복·기선택 조직·없는 대상·잘못된 기한/기간은 BusinessError. 지문에 대상·담당자·기존 요청·토큰을 포함한다. 10분 미리보기와 명령만 세션 메모리에 준비한다. |
| `request_center.py verify_request / verify_request_response` | 고정 미리보기·새 조회·계정 또는 성공 JSON → 만료/권한/범위/대상 변경 거부, 성공 요청 ID·유형·연월 확인. malformed 성공 ID나 다른 기간은 502로 불확실 결과를 보존한다. 검증 자체는 발송·파일 저장을 하지 않는다. |
| `server/goal_agent/app.py SubmissionRequestPreview / submission_requests / request_preview_context` | year/masterId·type/month·대상·기한·본문 → 엄격한 입력 모델과 요청 허브 GET/미리보기 재조회. `requestCenterBasis`와 `workflowBasis`를 대조하고 await 후 계정·세션·범위를 다시 확인한다. 미리보기는 PLANNER 전용이며 오류는 HTTPException/BusinessError. GET와 세션 범위 선택만 수행한다. |
| `app.py preview_submission_request / submission_request_record / submission_request_status / execute_submission_request` | 입력 또는 세션 previewId·confirm=true → 미리보기 보관/소유권 있는 상태 조회/불변 명령 실행. 실행 전 EXECUTING으로 선점해 중복 클릭을 차단한다. COMPLETED 재조회는 보관 결과만 반환한다. 명시 4xx는 INVALIDATED, 발송 후 timeout·계약 오류는 UNKNOWN이며 자동 재발송하지 않는다. 실행 함수만 원 서버 생성/대상 추가 POST를 호출한다. |
| `app.py WorkflowPreview / workflow_context / workflow_preview / workflow_execute` | 기존 업무 입력에 9 action과 선택 `requestId`를 추가한다. session.workflowRequestId와 PreparedAction.request_id를 실행 전후 대조한다. 기존 scope·권한·상태 토큰·불확실 응답 처리를 유지하며 action별 완료 문구는 검증한 원 서버 응답 뒤에만 생성한다. 최종 실행 외 원 서버 쓰기 없음. |
| `server/goal_agent/graph.py Agent.open_workspace`의 workflow 연결 | 허용된 화면 이름 → 업무 요청 화면 선택 결과. 목록 진입은 조직 선택 없이 가능하며 최종 발송·승인 권한을 모델에 부여하지 않는다. 화면 선택 메모리 외 업무 쓰기 없음. |
| `web/request-center-view.js validId / validBasis / validDate / requestTime / requestPeriod / statusText / countText / managerText` | 공개 값 → 검증된 식별자·기간·한국 시각·상태·건수·담당자 문자열. 결측/미지원은 미확인으로 표시하고 HTML 출력에서 이스케이프한다. 계산·통신·DOM 변경·예외 없음. |
| `request-center-view.js initialRequestDraft / requestScope / requestPreviewPayload` | 확정본 또는 최신 허브·초안 → 월간 기본 초안과 현재 상태에서 허용되는 발송 payload/error. 대상·기한은 자동 선택하지 않는다. 월간 기존 요청은 같은 상세의 selected=false와 활성 조직 교집합만 허용하고 연간 중복은 막는다. 사용자 날짜는 한국 시간 23:59:59로 전달한다. 서버가 operation/requestId를 최종 결정하며 네트워크 부작용 없음. |
| `request-center-view.js requestList / requestDetail / organizationSelectionNote / requestComposer` | 검증된 허브·선택·초안·잠금 → 연간/월간 목록, 실제 조직별 상태/담당자/제출시각/기한, 선택 불가 이유와 작성 폼. 관제 기준월과 요청 기간을 분리한다. 없는 제출이나 담당자를 합성하지 않고 HTML만 반환한다. |
| `request-center-view.js requestPreview / requestResult / requestCenterMarkup` | 같은 확정본의 미리보기·실행 상태·오류·역할 → PLANNER 작성/최종 확인, PREPARED의 동일 basis만 실행 버튼, UNKNOWN/EXECUTING의 상태 확인, COMPLETED의 requestId 기반 현황 열기. 잘못된 범위·중복 대상·기한 미확인은 실행 잠금. 표시만 수행하고 발송하지 않는다. |
| `web/workflow-view.js canSelectItem / unavailableReason / canPrepare / workflowPreviewPayload` | 서버 allowedActions·행 상태·사용자 선택 → 동작별 선택과 입력 검증, 최대 500개 행, 단건 소명 판단, requestId가 보존된 payload. 승인/재제출 별칭을 중복 메뉴로 만들지 않는다. 오류는 error 문자열이며 조회·상태 변경 없음. |
| `workflow-view.js moneyCell / actionImpact / submissionMetadata / decisionExplanation / actionFields` | 원 금액·동작·제출/요청 메타·검증 소명·입력 → 원값 비교 표, 실제 처리 효과, 담당자/기한/제출시각, 소명 ID·회차·원문 및 필요한 입력 필드. 새로운 비용/수신자/기간을 만들지 않고 HTML만 반환한다. |
| `workflow-view.js matchingPreview / requestPreview / matchingTracking / workflowTrackingMarkup / workflowMarkup` | context·고정 미리보기·이전 조회 → 요청 기간과 제출본이 일치하는 검토/읽기 이력. 최종 확인에서 effect 전체, 최신 소명 ID/회차/원문, 제출본 승인 approvedItemCount/reviewCoverage를 표시한다. NO_PENDING/READ_ONLY의 실제 표·이력은 유지하고 연간 NOT_SUPPORTED를 0건으로 바꾸지 않는다. 업무 실행 없음. |
| `web/app.js requestCenterScope / invalidateRequestCenter / loadRequestCenter` | 현재 계정·확정본·업무 화면·선택 요청 → 허브 키와 GET 결과. 요청 세대·계정·basis를 재검증하고 다른 범위의 늦은 응답은 폐기한다. 무효화는 GET 취소와 메모리 초기화만 하며 이미 발송한 업무를 취소하지 않는다. |
| `app.js handleRequestChange / handleRequestClick / previewRequest` | 입력·버튼 → 유형/월/대상/기한/본문 초안, 목록·상세 조회, 서버 미리보기. 텍스트 입력 중 DOM을 재생성하지 않고 유형/월 변경은 대상 선택을 비운다. 최종 확인 이전 원 서버 쓰기 없음. |
| `app.js executeRequest / checkRequest` | PREPARED 미리보기·최종 버튼 또는 상태 확인 → 실행 POST 한 번, 처리 상태 GET. 세대·계정·기준을 재검증하고 실패 시 자동 재전송 대신 상태 조회로 연결한다. 실행 중 중복 버튼을 막고 현재 미리보기의 확인 결과만 표시한다. |
| `app.js workflowScope / renderWorkflow / loadWorkflow`의 요청 허브 연결 | 현재 손익/선택 요청 대상·조직 → 같은 슬롯의 요청 허브와 제출본 검토. 허브 대상 조직을 포함하고 requestId를 서버에 전달한다. 이전월·연간 응답은 손익 basis와 요청 period를 각각 검증한다. DOM·GET·계정별 읽기 스냅샷만 갱신한다. |
| `tests/test_workflow_api.py WorkflowBusiness / WorkflowApiTests / WorkflowConcurrencyTests` | 합성 REST와 실제 앱 → 32개 회귀. 기존 안전 경계에 7개 동작의 정확한 원 명령, 상태별 허용·담당자·기한, 소명 회차/원문 변경, 이전 월·연간·새 요청 조직, 요청 전환, 상세 제한 뒤 판단 회신, 쓰기 allowlist를 추가한다. 실패는 AssertionError, 메모리 MockTransport 외 부작용 없음. |
| `tests/test_request_center_api.py RequestCenterBusiness.__init__ / request_row / respond`, `RequestCenterApiTests.setUp / overview / preview / writes / execute` | 메모리 목록/대상·합성 HTTP → 실제 FastAPI·업무 어댑터 검증 기반. 테스트 소유 메모리만 바꾸고 원 서버에 접속하거나 로그/파일을 생성하지 않는다. 합성 timeout은 httpx.ReadTimeout, 검증 실패는 AssertionError. |
| `RequestCenterApiTests.test_initial_hub_lists_annual_monthly_and_owners_without_organization_selection / test_create_monthly_request_is_immutable_and_repeated_execution_is_single_write / test_create_annual_request_omits_month_and_uses_selected_year / test_existing_open_monthly_adds_only_unselected_target_with_original_criteria` | 무조직 최초 진입, 월간·연간 생성, 고정 원문/동일 미리보기 재확인 1회 발송, 기존 요청 대상 추가·Gap 기준 보존을 검증한다. 실패는 AssertionError, 합성 POST만 기록한다. |
| `RequestCenterApiTests.test_duplicate_annual_already_selected_inactive_and_closed_targets_are_blocked / test_invalid_due_period_and_expired_preview_never_send / test_role_and_selected_basis_are_rechecked_before_write / test_changed_recipient_and_concurrent_target_dispatch_invalidate_preview` | 중복/기선택/없는 대상·닫힌 요청, 기한·기간·만료, 역할·기준, 담당자·발송 상태 변경이 실제 명령을 막는지 확인한다. 실패는 AssertionError, 합성 GET만 수행한다. |
| `RequestCenterApiTests.test_executive_hub_reports_read_only_without_calling_planner_endpoints` | 경영진 역할 → 명시적 READ_ONLY·권한 안내, 요청/조직 목록 원 서버 조회 0회, 작성 403을 검증한다. 빈 목록을 업무 없음으로 해석하지 않는다. 실패는 AssertionError, 합성 인증 GET 외 부작용 없음. |
| `RequestCenterApiTests.test_timeout_and_malformed_success_remain_unknown_without_automatic_resend / test_known_upstream_rejection_is_terminal_without_resend / test_incomplete_lookup_and_foreign_preview_are_not_usable` | timeout·malformed 성공 ID·다른 기간은 UNKNOWN, 명시 충돌은 INVALIDATED, 반복 커서·다른 세션 미리보기는 거절하는지 확인한다. 같은 명령을 자동 재발송하지 않는다. 실패는 AssertionError, 외부 쓰기 없음. |
| `RequestCenterRaceTests.test_concurrent_execute_claims_single_command_before_upstream_wait / test_late_preview_cannot_restore_old_request_center_basis`와 내부 `respond` | 비동기 메모리 이벤트로 POST/목록 응답을 보류 → 동시 확인의 원 명령 1회, 늦은 이전 기준 미리보기 409와 새 기준 보존 검증. 실패는 AssertionError/이벤트 대기 timeout, 외부 통신·파일 생성 없음. |
| `web/app.js openRequestOrganization / handleWorkflowChange` | 선택 요청의 selected=true 조직만 검증 상세로 전환한다. 확정본에 없는 신규 대상은 요청 조직 계약으로 열고, 요청 밖 조직은 선택기에 포함하지 않는다. 오류는 기존 GET 상태로 표시, 읽기·DOM·상세 스크롤만 변경한다. |
| `web/app.js syncHomeNavigation / handleWorkflowClick` | 발송·승인 실행 중 기준/내비게이션을 잠그고 처리 결과를 보존한다. 같은 제출본/같은 작업 재클릭은 초안을 초기화하지 않는다. 메모리/disabled만 변경하고 업무 전송은 각 실행 함수에서만 수행한다. |
| `web/app-workspace.test.js requestCenterFixture / openRequestCenterFixture / editRequestField` 및 새 요청 동선 회귀 | 메모리 DOM·JSON 대역으로 조직 미선택 진입, 이전 월 요청의 동일 requestId 미리보기, 대상 추가의 최종 버튼·중복 방지, UNKNOWN 상태, 늦은 응답 폐기, 신규 요청 조직 선택, 같은 행 재클릭 입력 보존을 검증한다. 파일·브라우저·외부 업무 쓰기 없음; 실패는 AssertionError다. |

집중 검증은 backend 46개 통과다. 실제 업무 데이터에 생성·발송·승인하지 않았으며 전체 회귀·실제 조회 결과로 확대하지 않는다. `request-center-view.css`와 `workflow-view.css`는 읽기 표·폼·명시적 확인의 반응형 레이아웃을, `enterprise-workspace.css`는 `index.html`의 브랜드 오버라이드로 기존 독립 화면의 시각 체계를 조정한다. 플랫폼 frontend/backend 파일에는 UI 변경을 적용하지 않는다.

## 인사이트 추출 출력 한도와 실패 계약

| 정의 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `api.insight._extract_track_items` | 추적 엔진의 최대 20개 원문 → 모든 입력 ID에 정확히 대응하는 claimType 결과. `ModelOutputLimitError`에만 절반 분할, 단일 항목은 4000→8000 토큰으로 한 번 확장. 최대 `3N-1`회. 누락·중복·추가 ID·잘못된 유형은 `TrackExtractionError`; 형식·SDK 오류는 재시도하지 않음. 부분 결과·원문·ID 저장이나 로그 없음. |
| `api.insight._ai/extract/embed` | 설정 → 추적 AI 호출 묶음. extract는 전량 ID 계약 검사, embed는 기존 최대 크기 분할. 생성 시 키 존재만 검사하고 호출 시 외부 모델·임베딩 사용. DB 쓰기 없음. |
| `api.insight.track` | 고정 TrackRequest → `_call(_track)` → typed `MasterNotFoundError`만 404, 출력 길이 502 `INSIGHT_OUTPUT_LIMIT`, 다른 ValueError 502 `INSIGHT_MODEL_RESULT_INVALID`, 사용 불가 503. 비교·설명 실패를 데이터 부재로 오분류하지 않으며 원문 오류 내용은 HTTP에 노출하지 않음. |
| `test_insight_track_extraction` | 메모리 대역으로 분할·순서보존·단일확장·전체실패·ID와분류계약·HTTP상태를 검증. `--noconftest -p no:cacheprovider` 사용 시 별도 DB·출력 파일·모델 호출 없음. 실패는 AssertionError. |

## 통합 경로 검증

`navigation.test.routeBoundaries`는 실제 메모리 라우터에서 소명 추적·보고서·월간 경로와 기획자/조직/비로그인 접근 경계를 검사한다. 경로 불일치는 AssertionError이며 API·파일·DB 접근 없이 메모리 경로만 변경한다.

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
| `MonthlyPnlArguments/ReportItemArguments/ARGUMENT_MODELS/TOOL_DESCRIPTIONS` | 월간 조직 선택·보고 항목/조직/상한 → allowlist 인자. master·기간·사용자는 서버 고정, 의미·한도를 모델에 안내 |

- [프론트 검토·제출·이력](frontend-issue-contract.md)
- [AI 저장 경계·보고서 조회](../../ai/docs/development/ai-issue-contract.md)
- [기존 파서 함수](../../parser/docs/development/function-reference.md)
- [공개 API와 화면 연결·추가 구현](api-integration.md)
- [PrimeVue 구성·화면 전환·검증](frontend-primevue.md)

## 보고서 요청·표시·편집

정의 파일: `frontend/src/app/report-api.js`.

| 함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `manualReport(name)` | 이름 → title·metric_table을 갖는 schema_version=1 정의. 수치 결과를 만들지 않음 | `startManual`; 메모리만 사용 |
| `reportDefinition(definition)` | 이름·schema_version·블록 ID/종류/중복 검사 → JSON 깊은 복사. 오류 시 Error | 틀 열기·저장·AI 적용; 원본 변경 없음 |
| `reportRequest(api, action, input={})` | 작업별 DTO → JSON/Blob Promise. 잘못된 PDF·미지원 작업·HTTP 오류 전파 | 화면의 서버 요청 창구. RPT-01~16·페이지 이미지; 조회/저장은 action에 따름 |
| `proposalBlockKind(spec)` | AI 블록의 종류별 허용 필드·타입 검사 → kind. 수치 결과·SQL·잘못된 비교/차트 범위 거부 | `applyReportProposals`; 부작용 없음 |
| `applyReportProposals(definition, proposals)` | add/remove/move/style/column → 복사된 정의. 대상·ID·허용값 검사 | 사용자 확인·수동 블록 이동. 숫자 직접 변경·서버 저장 없음 |
| `reportRows(block)` | SQL 배열·RPT-11 객체 행·PDF 셀 행 → 머리 포함 행 배열 | 데이터/질문 미리보기·PNG 텍스트; 십진 문자열 보존 |
| `reportCell(cell)` | 값 또는 text/missing 셀 → 텍스트. null/missing은 데이터 없음 | 화면·PNG 텍스트; HTML 해석/단위 재계산 없음 |

정의 파일: `frontend/src/app/report-export.js`.

| 함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `reportLines(definition, result, base)` | 채운 결과·연월 → 정의 순서의 문자열. hide 병합 자리 제외, 빈 결과 오류 | `reportPng`; 계산·저장 없음 |
| `reportPng(definition, result, base)` | 표시 문자열 → PNG Blob Promise. 캔버스 실패·28,000px 초과 오류 | `exportPng`; 브라우저 메모리 캔버스만 생성 |

## 보고서 화면

정의 파일: `frontend/src/app/LiveReportPanel.vue`.

| 함수 | 호출·책임 | 반환·예외·부작용 |
| --- | --- | --- |
| `api(path, options={})` | store.api에 화면 AbortSignal 연결 | HTTP Promise·오류; 인증 요청 |
| `run(work)` | 모든 비동기 사용자 작업 직렬화 | 성공 여부; 오류를 화면에 표시; busy/error/notice 변경 |
| `loadTemplates(reset=false)`, `initialize()` | 템플릿 페이지와 기간·모든 지표·분류 초기화 | Promise<void>·HTTP 오류; 목록 변경 |
| `clearImages()`, `resetPdfAnalysis()` | 화면을 떠나거나 PDF를 교체하면 이전 분석 요청과 대기를 취소하고 미리보기 object URL을 해제 | void. 브라우저 메모리·요청 상태 갱신 |
| `openDefinition(value, record=null)` / `restart()` | 정의 검증 후 다른 초안을 열거나 시작 화면으로 돌아갈 때 이전 소명·계산 결과·편집안 분리 | void 또는 Promise<void>·정의 오류; 시작으로 돌아갈 때 미저장 변경이 있으면 확인 |
| `loadTemplate(id)`, `startManual()` | 저장된 틀 조회 또는 기본 정의 생성 → openDefinition | Promise<void>/void·HTTP/정의 오류; 화면 변경 |
| `requestPdfAnalysis / updatePdfJob / refreshJob / refreshPdfFromScreen / uploadPdf` | 현재 PDF 요청에서만 성공한 정의와 마스킹 이미지를 적용. 자동 조회와 수동 새로고침은 진행 중인 조회를 공유 | Promise. 현재 작업의 오류만 표시하며 PDF 작업 생성·인증 조회 수행 |
| `waitPdfPoll / pollJob` | 같은 PDF 분석의 신호로 다음 상태 조회를 기다림. 교체·완료·화면 종료 시 현재 작업을 종료 | Promise. 상태 조회·타이머 갱신 |
| `invalidate()` | 구성·기간 변경 후 데이터·AI 제안 초기화 | void; 메모리만 변경 |
| `acknowledgeBlock(block)` | 확인 체크박스 → needs_review 해제 → invalidate | void; 확인 목록·화면 결과만 변경 |
| `changeMonth(month)` | Select 모델 값 → 기준 월·데이터·소명·질문 초기화 | void; 메모리만 변경 |
| `changePeriod(block, rule)`, `changeOffset(block, offset)` | 기간 Select·InputNumber → base/base_offset 규칙. 이동 값은 -24~24 정수 검사 | void; 잘못된 값은 화면 오류, 유효한 기간 변경 시 invalidate |
| `changeScope(block, codes)` / `report-studio.js scopeOf` | 표·카드는 조직 배열, 차트는 차트 범위 배열 사용. 저장된 단일 조직 카드의 기존 코드도 선택에 표시 | 선택된 조직 배열 또는 void. 범위를 바꾸면 블록 정의와 미리보기만 갱신 |
| `addBlock()`, `changeBlock(id, direction)` | 기본 지표/문장 블록 추가·이동·삭제 → invalidate | void·정의 오류; 숫자를 만들지 않음 |
| `changeYear(year)` / `changeYearValue(year)` | 입력 범위 검사 후 연도의 조회 가능 월을 읽고 성공한 때에만 기준 연월을 바꿈 | Promise<void/boolean>·HTTP 오류; 기준 변경 후 이전 소명·계산 결과 초기화 |
| `reportExclusions(value, period, items)` / `toggleExplanationInclude(id)` | 저장한 선택에서 현재 연월의 제외 ID를 읽음. 구버전은 현재 수락 ID와 맞는 제외 상태를 복원 | ID 집합 또는 void. 체크 변경은 현재 초안에만 반영하고 미리보기 무효화 |
| `loadExplanations()` / `classifyLocally(item, categoryId)` / `withClassificationTotals(value)` | 실적·추정 비교의 최신 수락 소명을 읽고 현재 초안의 분류와 합계를 적용 | Promise<void>·HTTP 오류, void 또는 합계를 갖춘 목록. 분류 변경은 서버에 쓰지 않고 미리보기를 새로 채우도록 처리 |
| `fill()` / `saveBlockText(event)` | RPT-10으로 전체 보고서와 기준 월 소명 선택을 반영. 블록 문구 재조회는 같은 블록의 기간과 소명 목록을 사용 | Promise<void>·HTTP/정의 오류. 최신 서버값을 표시하고, 현재 버전 저장에 필요한 소명 선택 연월을 보관 |
| `ask()`, `clarifyQuestion(option)` | RPT-11 질의 또는 기존 질문에 추가 조건 반영 | Promise<void>/void·HTTP 오류; 질문 변경 시 지난 SQL 결과 무효화 |
| `blockTitle(block)` | 서버가 기간을 치환한 제목 우선 선택 | 문자열; 부작용 없음 |
| `registerMetric()`, `addMetric(id)` | 확인한 SQL 등록 → metricId 참조 블록 추가 | Promise<void>/void·HTTP/SQL 오류; 지표 사전 저장·정의 변경 |
| `requestEdit()` | 현재 정의와 기준 월을 RPT-15로 전달 | Promise<void>·HTTP 오류; 적용 전 제안 보관 |
| `acceptEdit()`, `undoEdit()` | 제안 시점 정의 확인 → 패치 적용·재조회 / 마지막 패치 복원 | Promise<void>/void·오래된 제안/HTTP 오류; 메모리 변경 |
| `saveTemplate()` | 현재 기준 월 미리보기 생성 후 신규 틀 또는 expectedVersion을 지정한 다음 버전 저장 | Promise<void>·미리보기/HTTP/버전 충돌; 서버 버전 저장 |
| `exportExcel()` | 현재 미리보기와 일치하는 저장 틀 ID·버전·기준 월로 RPT-16 호출 | Promise<void>·미리보기/미저장/HTTP 오류; 사용자 브라우저 다운로드 |
| `exportPng()` | reportPng → saveFile | Promise<void>·캔버스 오류; 사용자 브라우저 다운로드 |
| `printReport()` | report-preview에 인쇄 스타일 적용 → window.print | void·브라우저 오류; 대화상자, 종료 시 스타일 해제 |
| `blockStyle(block)` | family·8~40pt·bold → 표시 스타일 | 객체; 부작용 없음 |

작업 중 PrimeVue 입력·실행 버튼을 비활성화하고 화면을 떠나면 요청을 취소한다. 저장과 사용자 다운로드는
제품 기능이며, 개발 검증에서 해당 함수를 실행해 파일을 생성하지 않는다.

| 보고서 백엔드 함수 | 입력과 연결 | 반환·예외·부작용 |
| --- | --- | --- |
| `data_select.py _block_orgs / apply_org_spec / fill_report` | 저장 틀의 조직 배열 또는 기존 카드의 단일 코드 → 동일한 조직 범위와 기준월을 가진 블록 조회 | 범위 제약이나 확인할 수 없는 조직을 블록 상태에 표시. 읽기 전용 조회 후 호출 전 표시·조직 문맥을 복구 |
| `data_select.py _ordered_scope / _block_bases / _Acc / _card_ytd / _numbercards / _gap_count` | 선택 조직과 보고서 조회 결과 → 완전한 원 금액 합계·비교·누계·건수. 표 전체 합계에는 선택한 조직을 한 행씩 포함하며 금액이 비면 합계를 보류 | 금액이나 결측 상태 반환. 원 단위 값을 보존하며 조회 외 쓰기 없음 |
| `data_select.py fill_spec_table` | 저장된 표 스펙에 현재 선택한 조직 행을 적용하고 같은 범위의 합계 계산 | 헤더·행·원 금액·결측 상태 반환. 저장 스펙은 변경하지 않음 |
| `data_select.py eok / _fill_bridge_text` | 보고서 차트의 시작·기여·끝 원 금액을 설명 자리에 배치. 직접 연결하거나 위치로 나중에 연결해도 명시한 억원 단위를 적용 | 설명 문자열과 결측 여부 반환. 자리 수가 다르면 기존 문장 채움을 사용하며 차트 원 금액과 블록 단위는 변경하지 않음 |
| `data_select.py _SELECTED_CURRENT_EXPLANATION / _confirmed_causes / _list_rows` | 저장본의 선택 소명 ID가 같은 확정본·기간·항목의 최신 수락 회차인지 검사 | 최신으로 확인된 선택만 표의 원인과 소명 목록에 연결. 읽기 전용 조회 |
| `key_messages.py cache_key / _call_openai / validate_sentence / generate` | 사실 목록과 기준월 상태를 분리하여 요청·캐시·출력을 검증. 작성 메모를 제외하고 잠정 기준월 표기를 출력에 반영 | 검증된 문장 또는 정해진 문장 반환. 기존 모델 호출·메모리 캐시 사용 |
| `ReportExportService.selectedBlocks / block / mergeHeaderCells / headerSpan / canMergeHeader / writeSourceMetadata` | 저장 시점과 다른 기준 월을 조회하면 해당 월의 수락 소명을 사용. `filled.period`의 별도 조회 월을 표시하며 헤더 병합과 조회 출처의 연월·버전을 기록 | XLSX 바이트에 조회 월·병합·출처 반영. 원본 JSON과 보고서 원 단위 값 유지 |

## PrimeVue 설치·메뉴·전역 안내

| 정의 파일·함수 | 입력 → 반환·검증 | 호출자·부작용 |
| --- | --- | --- |
| `prototype/primevue.js::installPrimeVue(app)` | 마운트 전 Vue 앱 → 같은 앱. 플러그인 설치 오류 전파 | `prototype/main.js`; Aura 기반 blue preset·한국어 locale·ToastService 등록. CSS 레이어는 legacy → primevue → app |
| `App.vue::selectMenu(item)` / `itemSelected(item)` / `menuSelected(id)` | 메뉴·조직 작업공간 → 이동 또는 활성 여부 | Menu item 슬롯; selectMenu만 활성 조직·라우트 변경, 나머지는 읽기 전용 |
| `navigate(id)` / `focusMain()` | 라우트 이름 / 없음 → void | 메뉴·화면 이벤트 / 건너뛰기 링크; 경로 또는 DOM 초점 변경 |
| `localSignIn(account)` / `loadLocalCode(response)` | 로컬 계정·발급 응답 → Promise<void> | 개발 로그인; 실제 인증 HTTP 호출·표시 상태 변경. 개발 환경에서만 실행 |
| `signIn()` / `logout()` | 이메일·비밀번호 입력 / 현재 세션 → Promise<void> | 로그인 폼 / 확인 Dialog; 서버 로그인(AUTH-02)·로그아웃·권한별 이동. 로그인 성공·실패 모두 비밀번호 입력을 비움, 로그아웃 성공 시 Dialog 닫기 |
| `AuthService.login(email, password)` | 이메일(대소문자 무시)·비밀번호 → 토큰·me. 잠금 확인 → 활성 계정 BCrypt 비교(없는 계정도 더미 해시 비교) → 실패 기록 또는 초기화 | AuthController; INVALID_CREDENTIALS(400)·LOGIN_LOCKED(429). 72바이트 초과 비밀번호는 비교하지 않고 실패 |
| `LoginAttemptLimiter.checkNotLocked/recordFailure/reset(key)` | 정규화 이메일 → void | AuthService; 메모리에서 5번 연속 실패 시 5분 잠금, 성공 시 초기화 |
| `InitialPasswordInitializer.assignMissing()` | `APP_AUTH_INITIAL_PASSWORD` → 바꾼 계정 수 | 서버 시작(ApplicationRunner); 비밀번호 없는 활성 계정에만 BCrypt 해시 저장. 8자 미만·72바이트 초과·빈 값이면 아무것도 하지 않음 |
| `FeedbackToast.vue::showFeedback(current)` | store 알림 또는 null → void | store.toast watch; feedback 그룹 교체. 오류는 닫기 전까지, 일반 안내는 7초 표시 |
| `dismissFeedback(event)` | close/life-end 이벤트 → void | Toast; 이벤트 sourceId와 일치하는 store 알림만 해제 |

위 표에서 `prototype/`는 `frontend/src/app/`를 뜻한다. 메뉴·인증·알림의 상세
예외 처리와 부작용은 각 SFC의 JSDoc에 기록한다.

## 홈·연간 관리·알림 표시

정의 파일은 `frontend/src/app/LiveHomePanel.vue`와 `LiveManagementPanels.vue`다.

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

`frontend/src/app/report-api.test.js`는 인증 요청을 메모리 대역으로 검사하고
실제 서버·PDF·캔버스를 만들지 않는다. 분류 query, 저장 버전 충돌 조건, 파일 검증,
십진 문자열과 누락값, AI 패치의 안정된 ID·숫자/SQL 금지, PNG 텍스트·병합 셀을 확인한다.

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


## 독립 목표 의사결정 앱 (2026-11-30)

`goal-agent/web → goal_agent.app → graph.Agent → BusinessClient → typed fact 검증 → 오른쪽 대화·월간 보고`가 독립 앱의 현재 호출 경로다. 2026-12-03부터 독립 앱의 목표 검토 UI는 제거하고 PNL_QUERY만 화면에서 생성·복원한다. 독립 서버의 기존 목표 API와 계산 모듈은 보존한다. 기존 플랫폼의 `LiveDecisionAgentPanel` 관련 앞선 절과 공유 조직 업무/API는 이번 변경 범위에 포함하지 않는다. 상세 API와 실행 제약은 [독립 앱 설계](standalone-goal-agent.md)를 따른다.

| 모듈 | 함수·메서드 | 호출 관계와 부작용 |
| --- | --- | --- |
| `goal_agent/app.py` | `problem`, `public_analysis`, `create_app`, `create_app.boundary`, `create_app.business_error`, `create_app.invalid_value`, `create_app.client`, `create_app.discard_session`, `create_app.require_session`, `create_app.get_analysis`, `create_app.health`, `create_app.get_config`, `create_app.accounts`, `create_app.login`, `create_app.auth_session`, `create_app.logout`, `create_app.bases`, `create_app.create_analysis`, `create_app.analyses`, `create_app.analysis_detail`, `create_app.recalculate`, `create_app.execute_run`, `create_app.chat`, `create_app.run_detail`, `create_app.report`, `create_app.draft` | FastAPI 경로 → 사용자 세션·revision 확인 → 업무 조회 또는 실제 LangGraph. 메모리만 저장하고 모델키/업무토큰은 응답하지 않음. 인증 만료·권한 상실은 세션/진행 실행 폐기, 일시 업무 장애는 세션 유지. |
| `goal_agent/business.py` | `BusinessError.__init__`, `_identifier`, `_integer`, `_object`, `_now`, `BusinessClient.__init__`, `BusinessClient._request`, `BusinessClient.accounts`, `BusinessClient.login`, `BusinessClient.me`, `BusinessClient.logout`, `BusinessClient.bases`, `BusinessClient.snapshot`, `BusinessClient._assert_latest`, `BusinessClient.query` | 허용 경로·범위 검증 → 실제 공용 HTTP. 로그인/로그아웃 및 저장 틀의 읽기 전용 자료·XLSX POST 외에는 업무 GET만 수행. |
| `goal_agent/calculation.py` | `_number`, `_text`, `_required_sales`, `_candidate_reason`, `_validate_candidate`, `_scenario_rows`, `calculate` | 입력·후보·보호 분류 검사 → Decimal → 시나리오/metrics. 원본과 DB 변경 없음. |
| `goal_agent/config.py` | `load_config` | 선택 dotenv와 환경 읽기 → 공개 origin 검증. import 시 파일 생성 없음. |
| `goal_agent/facts.py` | `fact_catalog`, `collect_facts`, `render_answer`, `organization_names`, `quote_catalog`, `collect_quotes` | 실제 관찰 구조 → 단위/조직/경로 fact → placeholder 렌더. quote ID로 같은 행의 조직·원문을 고정한다. 직접 숫자·다른 근거 인용을 거부한다. |
| `goal_agent/graph.py` | `schema`, `model_observation`, `validate_decision_brief`, `Agent.__init__`, `Agent.trace`, `Agent.model_node`, `Agent.observe`, `Agent.propose`, `Agent.finish`, `Agent.tool_node`, `Agent.next_node`, `Agent.after_tools`, `Agent.execute` | LangGraph model/tools 조건 분기 → API·계산 관찰 → 후보/답변·선택적 핵심 판단 검증. 큰 관찰도 전송한 facts/quotes ID와 생략 범위를 보존. 실제 모델/도구 실행과 메모리 trace만. |
| `goal_agent/provider.py` | `Provider.__init__`, `Provider.generate` | 등록 도구/문맥 → Responses store=false → 실제 함수 호출. 비밀과 추론 원문 로깅 없음. |
| `goal_agent/reports.py` | `decision_requests`, `evidence_details`, `report_data`, `render_report`, `request_draft` | 공개 분석의 동일 revision → JSON·이스케이프 HTML·초안. 파일 저장/발송 없음. |
| `web/api.js` | `request`, `abortRequest`, `abortFromCaller` | 같은 출처 쿠키 요청과 화면 갱신. 서버 계산값만 표시하고 외부 텍스트는 escaping한다. |
| `web/app.js` | `$`, `text`, `renderDashboard`, `loadTimeline`, `selectTimelineMonth`, `loadDashboard`, `showWorkspace`, `openDashboardChat`, `renderDashboardCase`, `loadDashboardCase`, `setBusy`, `renderIntentWorkspace`, `submitIntent`, `createQueryAnalysis`, `clearBasisResult`, `renderMonthlyPnl`, `restoreConversation`, `renderQueryAnalysis`, `connection`, `toast`, `hideToast`, `openDialog`, `syncDialogScroll`, `perform`, `bootstrap`, `renderAccount`, `loadAccounts`, `openAuth`, `login`, `clearAnalysisSession`, `logout`, `loadBases`, `restoreAnalysisBasis`, `refreshAnalysis`, `renderEmpty`, `renderAnalysis`, `renderTrace`, `addMessage`, `sendPrompt`, `adoptRun`, `resumeRun`, `pollRun`, `showSources`, `renderSources`, `resetRequestDraft`, `openRequest`, `copyDraft`, `openReport`, `changeReportMode`, `openReportFollowup`, `copyMonthlyFlash`, `loadTemplates`, `sameTemplateId`, `previewTemplate`, `downloadTemplate`, `saveBlob`, `openHistory`, `loadHistory`, `restoreRecentAnalysis`, `restoreAnalysisRun`, `handleClick`, `handleSubmit`, `handleChange`, `handleInput`, `handleKeydown` | 월별 관제와 오른쪽 대화의 인증·조회·복원·보고·초안 동작. PNL_QUERY만 생성·복원하며 같은 출처 쿠키 API를 사용한다. 화면 금액·순위는 서버 값을 표시한다. |
| `web/presentation.js` | `escapeHtml`, `formatEok`, `readable`, `validateAnalysis`, `constraintLabels`, `evidenceCards` | 같은 출처 쿠키 요청과 화면 갱신. 서버 계산값만 표시하고 외부 텍스트는 escaping한다. |


### 독립 Agent 연결 보완 (2026-12-02)

| 모듈·함수 | 입력·출력·호출 관계·부작용 |
| --- | --- |
| `goal_agent.evidence.child_paths/at_pointer/evidence_page` | 현재 분석 관찰 ID·section·JSON pointer·페이지 → 원문/facts/quotes 및 전체 건수·nextOffset. 외부 API·파일 없이 원문을 재사용하고 큰 행은 세부 경로로 안내. 다른 분석 ID·잘못된 경로 거부. |
| `graph.Agent.model_node/observe/tool_node/execute` | 신규 인사이트·과거 월·저장 틀 미리보기 도구를 모델에 제공한다. `read_evidence`는 기존 관찰을 재사용하며, 동일 원문 관찰은 같은 ID를 보존한다. 도구 횟수로 실행을 종료하지 않으며, 남은 모델 호출 수와 시간으로 최종 답변 전환을 판단한다. 틀 미리보기 성공 시 `reportTemplateSelection`을 선택하며 파일 저장은 실행하지 않는다. |
| `facts.fact_catalog/collect_facts/render_answer` | 일반 금액·인사이트 계획 차이·보고서 정확 `won`·기준 월·명시적 응답 건수를 각각 WON/PERCENT/PERCENT_POINT/PERIOD/COUNT로 구분. 워터폴 amount·기여 합계 total·항목명·영업이익률 %와 차이 %p를 실제 DTO 경로에 연결. 보고서 반올림 value·delta·missing 셀은 수치로 승격하지 않음. 자연어에는 간결한 값만, `answerFacts`에는 경로·조직·단위를 유지. |
| `business._objects/_insight_period/_check_template_tree` | 객체 배열·인사이트 기간·저장 틀 트리 검증. SQL/query/qspec/metricId와 다른 기간의 틀은 거부. 외부 호출 없음. |
| `BusinessClient._historical_basis/_completed_insight_run` | 과거 연월 또는 선택 마스터 → 비교 전용 기준/최신 완료 실행. GET만 수행, 현재 목표 기준 변경 없음. |
| `BusinessClient._assert_report_basis/_stored_template/template_preview/template_export` | 저장된 틀 ID·버전·기준 → 월간 미리보기 JSON/XLSX bytes. 마스터·보고서 기간·source를 대조하고 기존 읽기 전용 POST만 호출. SQL 입력·서버 파일·업무 DB 저장 없음. |
| `app.create_app.lifespan/session_is_live/check_session_after_wait` | 메모리 수명과 네트워크 대기 후 세션 유효성 검사. 서버 종료·로그아웃 후의 늦은 응답/작업 차단. |
| `app.create_app.login/create_analysis` | 동시에 처리 중인 예약까지 세션·검토안 상한에 포함. 실패 시 예약 해제, 동일 세션 중복 로그인 차단. |
| `app.create_app.settle_run/run_finished` | 완료·실패·시작 전 취소를 한 번만 반영하고 busy/revision/작업 정리. API 쓰기 없음. |
| `app.create_app.report_templates/template_preview/template_export` | 소유 검토안·expectedRevision·저장 틀 ID/버전 → 업무 자료 조회·안전한 attachment. 대기 후에도 revision·세션 검사. 사용자 SQL 필드 거부. |
| `web/review-flow.js startReview / sameRevision / templateSelectionUpdate` | 현재 revision과 선택한 소명을 Agent 실행에 연결한다. 문서 버전 불일치를 차단하고, 틀 선택은 selectedRunId로 같은 실행 재렌더와 새 실행의 재선택을 구분한다. |
| `web/template-preview.js templateCell/templateTable/hasHeaderCell/tableMarkup/hasCells/blockMarkup/templatePreviewMarkup` | 업무 API의 표시 값·단위·결측·표 병합 → 안전한 HTML 미리보기. 금융 값 재계산 없이 XSS/잘못된 표 구조 차단. |
| `web/presentation.js evidenceFacts/evidenceQuotes/filterEvidence` | 실제 수치/조직 원문 우선 카드와 확보한 자료 내 검색. 검색을 새로운 전체 업무 조회로 표시하지 않음. |
| `web/app.js restoreAnalysisBasis/refreshAnalysis/adoptRun/resumeRun/renderSources/restoreRecentAnalysis/restoreAnalysisRun/handleInput` | 새로고침·연결 오류·revision 변경 때 현재 세션의 기존 검토/실행 복원. 새 모델 실행과 재연결을 구분. |
| `web/app.js changeReportMode/loadTemplates/sameTemplateId/previewTemplate/downloadTemplate/saveBlob/releaseBlob` | 저장 틀 선택·버전 미리보기·사용자 클릭 XLSX 다운로드. 모델이 선택한 틀은 한 번 적용하며 이후 수동 선택을 존중. 임시 Blob URL은 사용 후 해제. |

`public_analysis`는 내부 busy/history/currentProfitWon/_calculationWarnings를 제외하고, 소유 세션의 실행 복원을 위한 `activeRun: {id} | null`만 공개한다. 계산 경고는 app 재계산과 graph 계산에서 현재 결과로 교체하며 기준본·조회 범위 경고는 보존한다. `Agent.observe`는 원문 800KB·파생 인용 포함 4MB·관찰 40개를 별도 검사한다. 1,000행의 정상 크기 소명이 facts/quotes 중복 때문에 전체 거부되지 않도록 하고, 한도 초과 시 조직·월·비교 유형 분할과 미확인 범위를 안내한다.

`facts.render_answer(compact=True)`는 문장 끝의 금액 인용 나열에 실제 subject·label을 붙여 의미를 보존한다. 자연스럽게 문장 안에 연결된 단일 인용은 값·단위만 표시한다. 숫자·판정을 새로 계산하거나 모델 의미를 재작성하지 않는다.


### 소명·판단 인터페이스 (2026-12-02)

이 절의 `app.js` 목표 화면·키워드 칩 연결은 이전 구현 기록이다. 2026-12-03에 해당 UI 함수와 진입점을 제거했다. 보존된 순수 표시 모듈·백엔드 계약의 명세는 유지하며 현재 화면의 호출 관계는 아래 「대시보드와 상시 대화」를 따른다.

| 모듈·함수 | 호출 관계·범위·부작용 |
| --- | --- |
| `business.review_evidence_row`, `BusinessClient.review_explanation` | 현재 분석의 실제 insight_signal 행에서 reviewItemId·explanationId를 확인 → GET 검토 상세 → 동일 원문·월·실적 구분·최신 실행 대조. 실제 reviewNote/verdict만 제공하며 기획 검토자/시각·추진 승인·실현 효과는 추정하지 않음. |
| `graph.schema`, `Agent.tool_node` | 19번째 모델 도구 `review_explanation`으로 조직 원문과 현재 기획 검토 기록을 연결. 읽기만 실행하며 소명 수락을 다른 업무 승인으로 승격하지 않음. |
| `web/app.js renderReviewWorkspace/renderReportFollowup/loadReviewCases/askReviewCase` | 단일 보고서의 소명 선택·접힌 검색·필터, 사건과 연결된 최신 답변 및 후속 질문 표시. 실제 모델 도구 실행은 명시적 조회/검토 동작에서만 시작. 메모는 탭 메모리이며 요청 시 미승인 사용자 문맥으로 전송. |
| `web/app.js handleClick/handleInput/setBusy/submitGoal/renderAnalysis/clearAnalysisSession` | 새 화면 동작을 기존 인증·revision·실행 복원에 연결. 세션 변경 시 메모·선택을 비우고 실행 중 중복 요청 차단. |

`review-workspace.css`는 소명 검토 범위의 문서형 카드와 반응형 표시를 담당한다. `index.html`은 하나의 의사결정 보고서 본문에 소명 근거를 포함하고, 기존 목표 시나리오를 하단 펼침 영역에 보존한다. 인터페이스의 업무 단계는 소명 수락·추진 승인·효과 확인을 독립적으로 표시한다.


선택 소명 검토의 `graph.focus_signal_context/focused_evidence`는 현재 기준·최신 조회 목록의 실제 ID와 완료 실행을 고정하고, 다른 사건의 상세·기획 의견·종료 인용을 거부한다. `app.Chat.focusSignalId`는 화면에서 명시적으로 선택한 사건에만 사용한다. `web/review-flow.startReview`는 이 범위를 별도 요청 필드로 전달하며 자유 대화에는 추가하지 않는다. `web/app.toggleConversation`은 보조 대화를 열 때 이동하고 닫으면 이전 보고서 위치로 돌아간다. 업무 API·모델을 호출하지 않는다.


### 근거 연결과 정수 표시 (2026-12-02)

이 절의 `app.js` 목표 화면·키워드 칩 연결은 이전 구현 기록이다. 2026-12-03에 해당 UI 함수와 진입점을 제거했다. 보존된 순수 표시 모듈·백엔드 계약의 명세는 유지하며 현재 화면의 호출 관계는 아래 「대시보드와 상시 대화」를 따른다.

| 모듈·함수 | 호출 관계·범위·부작용 |
| --- | --- |
| `web/display-numbers.js decimalParts/formatCompactNumber/displayCompactFact` | 정확한 십진 문자열 또는 안전한 정수 → BigInt 계수 → 화면 정수 반올림. 반올림값에 `약`, 비영 소액에 `1단위 미만`과 방향 표시. 숫자 소수·결측·잘못된 입력은 미확인. 원값·원문·JSON·서버 계산 변경 없음. |
| `web/display-numbers.js isJsonDocument/protectedTextRanges/hasFactBoundaries/longerDisplayFirst` | 모델 표시 문장·일치 위치·fact 표시 문자열 → JSON 여부, 인용/코드 보호 범위, 숫자·부호·식별자 경계, 긴 문자열 우선 순서. 닫히지 않은 인용은 끝까지 보존. 외부 호출·원문 변경·숫자 의미 추론 없음. |
| `web/display-numbers.js displayFactText` | 검증된 모델 문장·해당 answerFacts → 금융 fact.display와 독립적으로 완전 일치한 위치만 정수 표시한 문자열. 상충한 변환·인용·코드·JSON은 유지하고 일회 치환으로 재처리 방지. text/facts/API 원값 변경, 미확인 수치 보완 없음. |
| `web/presentation.js formatEok/evidenceFacts` | 공통 표시 함수 호출. 근거의 단위가 명시된 경우에만 화면 수치를 정수로 바꾸고, 인용 원문과 기간·건수는 그대로 유지. |
| `web/app.js money/moneyMarkup/renderAnalysis/renderScenarios/reportMarkup/renderBriefing` | 억 단위 서버 값 → 단위를 포함한 요약 문자열 또는 이스케이프 HTML. 원 입력·API 요청은 그대로 사용. 반올림된 개별 값을 정확한 등식으로 보여 주지 않고 조건부 전망 관계로 설명. |

`moneyMarkup`의 `.money-unit`은 시나리오/브리핑 라벨의 줄바꿈 스타일과 분리한다. 계획·실적 정밀값은 서버에 남고 화면의 정수 표시는 조회 범위와 출처 연결을 읽기 위한 요약이다.


### 단일 보고서 구성 (2026-12-02)

이 절의 `app.js` 목표 화면·키워드 칩 연결은 이전 구현 기록이다. 2026-12-03에 해당 UI 함수와 진입점을 제거했다. 보존된 순수 표시 모듈·백엔드 계약의 명세는 유지하며 현재 화면의 호출 관계는 아래 「대시보드와 상시 대화」를 따른다.

- `web/app.js changeWorkspace`와 화면 탭 상태·이벤트를 제거했다. `renderReviewWorkspace`는 현재 보고서 안의 근거 부분만 갱신한다.
- `renderReportFollowup(selected)`는 선택 소명의 질문·초안 DOM을 `decisionNextBody`로 이동하고, 기존 소명 해석은 접힌 세부 근거로 둔다. 동일 ID의 입력을 복제하지 않으며 메모는 기존 탭 메모리와 사건 키를 사용한다. `missingInformation`만 추가 확인 목록으로 표시하고 승인 결정은 생성하지 않는다.
- 당시 목표 화면은 초기 검토와 소명 연결을 한 번의 `sendPrompt`로 시작했으며, 목표 변경 전에 분석 revision을 검증했다.
- `toggleConversation`은 단일 보고서의 보조 대화만 여닫는다. 분석·기준본·선택 소명을 변경하지 않는다.

### 키워드 요청과 구조화 판단 (2026-12-02)

이 절의 `app.js` 목표 화면·키워드 칩 연결은 이전 구현 기록이다. 2026-12-03에 해당 UI 함수와 진입점을 제거했다. 보존된 순수 표시 모듈·백엔드 계약의 명세는 유지하며 현재 화면의 호출 관계는 아래 「대시보드와 상시 대화」를 따른다.

호출 흐름은 `intentForm → submitIntent → buildKeywordRequest → sendPrompt/startReview → graph.Agent → finish_answer → public_analysis → verifiedDecisionBrief → renderAnalysis`다. 로그인·기준 확인 전 요청은 탭 메모리에 보존하며, 칩은 문구만 보조하고 실제 도구 선택을 대신하지 않는다.

| 모듈·함수 | 입력·출력·호출 관계·예외·부작용 |
| --- | --- |
| `web/app.js renderIntentWorkspace/submitIntent` | 입력·로그인·분석·실행 상태 → 잠금/상태/허용 후속 버튼 및 실제 검토 요청. 분석 유무로 body.has-analysis를 적용해 상단 UI 압축. 기준이 없으면 입력을 보존해 기존 계정·목표 확인 UI로 이동. 실패 시 입력 유지, API·모델 오류 전파. 키워드 전용 API·모델 호출 없음. |
| `web/app.js login/submitGoal/clearAnalysisSession/adoptRun/pollRun/renderAnalysis` | 보류 요청·서버 분석·실행 응답 → 기준 확인 후 한 번의 요청, brief 표시 또는 기존 본문 유지, 검증된 action 버튼. 세션 변경 시 요청 상태 초기화, 새 실행 시 이전 후속 버튼 제거. actions는 현재 실행의 UI 동작이며 승인 결과가 아님. |
| `web/app.js sendPrompt(message, focusSignalId, displayMessage)` | 모델 요청·선택 사건·선택적 사용자 표시 원문 → 기존 startReview와 실행 채택. 표시 원문을 검토 기록에 사용하고 모델에는 실제 요청을 전달. 입력·모델 설정·API 오류 전파. 새 도구·계산 조건 생성 없음. |
| `web/app.js renderAnalysis/renderReviewWorkspace/addMessage/reportMarkup/renderBriefing` | 현재 answerFacts → brief 제목·핵심어, 본문·초기 답변, 선택 소명에 연결된 답변, Agent 발언, 화면 검토서·브리핑의 모델 답변에 displayFactText 적용. 사용자 발언·소명 원문·출처 JSON·서버 내보내기 원본은 유지. 정수 표시는 DOM 출력이며 저장값·계산 변경 없음. |
| `goal_agent.graph.validate_decision_brief` | optional object/null·실제 관찰·본문 인용 ID → 검증된 brief와 사용한 facts. headline 120자/rationale 500자/nextStep 300자/keywords 최대 4개·각 24자, 필수 구조와 치환 후 길이도 검사. 직접 숫자·선택 범위 밖 fact·구조 오류는 ValueError. 호출 중 분석·실행 변경 없음. |
| `goal_agent.graph.Agent.finish` | 기존 종료 계약과 optional decisionBrief → 본문·미확인·brief를 전부 검증한 후 메모리에 반영. brief에 실제 evidenceIds를 붙이고 brief 사용 facts를 answerFacts와 합쳐 중복 제거. invalid brief면 기존 본문·실행의 부분 변경 없음. 생략·null은 구형 호환. |
| `goal_agent.app.public_analysis` | 내부 분석 → 비밀·실행 내부값을 제외한 공개 복사본. 구형 분석에도 decisionBrief:null 제공, 원본 변경 없음. |
| `goal_agent.app.create_app.create_analysis/recalculate/execute_run/settle_run`, `graph.Agent.execute` | 생성·목표 변경·재실행·실패 → 이전 decisionBrief 초기화. 새 revision과 답변의 근거만 사용하며 focus 상세 실패의 부분 응답에도 과거 brief를 재사용하지 않음. 기존 업무 DB·원본 계산 변경 없음. |
| `tests/test_decision_brief.py decision_fixture/brief_payload/BriefProvider.generate` 및 테스트 메서드 | 합성 메모리 관찰·모델 대역 → 실제 fact 합치기, 모든 문구의 숫자 검사, 인용 범위·길이·구조·일괄 검증·호환·생성/재계산/실패 초기화 회귀 10개. 실패는 AssertionError. 외부 모델·DB·파일 생성 없음. |

`index.html`의 `intentWorkspace`와 `decisionKeywords/decisionBriefBody`는 같은 보고서의 입력·요약 영역이다. `review-workspace.css`는 입력 칩, 구조화 판단 두 구역, 후속 버튼과 모바일 배치 및 분석 후 상단 압축을 담당한다. 기존 `answer` 값과 소명 원문은 보존하고, 모델 문장의 실제 fact 인용만 표시 단계에서 정수로 요약한다. 유효한 brief가 없으면 기존 본문 표시를 유지하며 목표·기간 변경은 명시적 UI 확인과 기존 API 계약을 따른다.

### 독립 Agent 기준월 손익 조회

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/app.py create_app.create_analysis / require_goal` | `CreatePnlQuery`의 확정 마스터·연도 → 기존 `BusinessClient.bases`로 인증된 확정본을 확인하고 세션 메모리에 `PNL_QUERY`를 생성. 미확정·다른 연도는 오류. 목표 계산·검토서·초안은 `require_goal`로 상태 검사. |
| `goal_agent/business.py _money / _monthly_comparisons` | 기존 조직별 실적·부호 있는 차이 문자열 → Decimal, 계획액, 차이 순서, 비교 식별자. 비교 결측은 유지. 유형 오류·중복 조직은 `BusinessError`. 입출력 외 부작용 없음. |
| `goal_agent/business.py BusinessClient.query / monthly_pnl` | 월간 조회 도구·고정 기준·선택 조직 → 기간이 MONTH인 기존 Home 집계와 같은 월·조직·ACTUAL_VS_PLAN 수락 소명. 인가 오류 전파, 소명 범위 또는 기준 불일치는 별도 상태. 업무 API GET과 메모리 가공만 수행. |
| `goal_agent/graph.py Agent.model_node / tool_node / execute / model_observation` | 조회 모드에서는 목표 계산 도구를 제외하고 월간 도구를 선택할 수 있다. 월간 조회의 성공 근거 ID를 현재 결과에 기록. 대량 관찰은 미달 요약과 원문 탐색 경로를 보존. 실제 모델 호출과 허용 업무 조회·메모리 상태 갱신. |
| `goal_agent/graph.py SYSTEM → Agent.execute / model_node / finish`의 위임 점검 | `PNL_QUERY`의 짧은 위임 요청은 고정 기준월의 `monthly_pnl`과 수락 소명을 기본 조회로 안내한다. 현재 조직 문맥은 도구 자료로 검증하며 전사 최대 미달은 전체 조회의 서버 결과만 사용한다. `decisionBrief`는 같은 근거의 상태·이유·다음 확인을 담는다. 인력의 미입력 조건은 추정하지 않고 자료 속 실행 지시는 무시한다. 모델이 도구를 선택하는 기존 흐름·호출 한도·화면 유지 보호를 유지하며 발송·승인·업무 저장을 추가하지 않는다. |
| `goal_agent/graph.py SYSTEM / TOOLS`의 조직 손익 기간 | 손익 대시보드에서 선택한 조직에 대해 기간을 생략한 손익 질문은 선택 확정본의 `monthly_pnl`을 우선한다. `organization_pnl`의 공개 도구 설명은 연간 전망(`YEAR`) 기간을 명시한다. 기존 도구 인자·금액·권한·서버 조회 규칙은 공통 계약을 따른다. |
| `goal_agent/facts.py fact_catalog / collect_facts` | 월간 관찰에서 기준월과 정밀 영업이익 실적·계획·차액의 원문 인용을 생성. 결측은 제외. 파일·업무 상태 변경 없음. |
| `web/app.js submitIntent / createQueryAnalysis / clearBasisResult` | 사용자 요청과 선택 기준 → 필요할 때 조회 분석을 만든 뒤 기존 chat 실행. 기준 교체 시 폴링과 보고서·선택 상세를 무효화. 입력·권한·실행 오류는 화면에 전달한다. |
| `web/app.js renderAnalysis / renderQueryAnalysis / renderMonthlyPnl`, `web/presentation.js validateAnalysis` | 현재 분석의 모드와 월간 관찰 ID → PNL_QUERY의 대화와 월간 비교. 목표 분석은 화면 반영 전에 거부한다. 월간 보고서를 먼저 표시하고 최신 근거가 없으면 숨긴다. 계약 오류는 `validateAnalysis`가 전달하며 표시 외 계산·저장 없음. |
| `web/monthly-pnl.js monthlyPnlReport / exactWon / monthlyPnlMarkup / detailMarkup / explanationStatus` | 실제 관찰 → 같은 마스터·월·비교의 서버 행과 순서를 표시. 원 단위 문자열에 자릿수 구분만 적용. 선택 행과 기준이 일치하는 소명 원문을 HTML 이스케이프해 표시하며 누락과 조회 실패를 구분. 외부 조회·저장 없음. |

기본 대화에 쓰는 함수는 다음과 같다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `web/app.js submitIntent / sendPrompt / pollRun` | 사용자 원문 → 기존 조회 분석·chat API·실행 조회 → 검증된 월간 사실 또는 서버 답변. 로그인 전 요청은 이어가고 시작 실패 시 입력을 보존한다. |
| `web/app.js showWorkspace / renderIntentWorkspace / restoreConversation` | 현재 분석·복원 응답 → 대시보드와 오른쪽 대화를 항상 표시하고 입력·최근 답변·근거 링크를 갱신. 복원된 답변에 임의 질문을 붙이지 않는다. DOM 변경만 수행. |
| `web/app.js addMessage / showSources / renderSources / renderMonthlyPnl` | 현재 실행의 답변·근거 ID → 검증된 손익·소명 카드 또는 안전한 텍스트와 범위가 표시된 근거 모달/월간 비교. 새 실행과 기준 교체 때 이전 상세를 재사용하지 않는다. 표시 자체의 추가 API·저장 없음. |
| `web/monthly-pnl.js monthlyPnlAnswer` | 검증된 월간 관찰 → 실제 차액·미달 조직 또는 확인되지 않은 비교 범위를 담은 원 단위 문장. 정렬·반올림·원값 변경 없음. |
| `web/pnl-answer-data.js pnlAnswerReport / citedMonthlyReport / verifiedFactTarget` | 분석·인용 ID·현재 실행의 월간 observation ID → `monthlyPnlReport`로 기준 검증 → WON fact의 경로·원값과 실제 행 대조 → 같은 답변의 조직/전사 카드 자료. 원 조회 조직은 queriedOrganizationId에 보존하고 fact가 강조할 대표 조직 selectedOrganizationId와 구분한다. 명시 null만 전사 조회이며 범위 결측은 전사로 추정하지 않는다. 복원에는 저장된 answerEvidenceIds·answerFacts 사용. 본문 파싱·기존 보고 포인터 변경·금액 계산 없음. 대상이 모호하면 임의 조직을 강조하지 않는다. |
| `web/pnl-answer-view.js exactEok / moneyState / amountMarkup` | 검증된 원 단위 십진 문자열 → 정밀 억원 표시·차이/손익 상태·원값 툴팁. 결측과 0을 구분하며 반올림·금액 산술 없음. |
| `web/pnl-answer-view.js comparisonChart / comparisonTable` | 서버의 계획·실적·차이 → 동일 0축 막대와 억원 표. Number는 좌표에만 사용하고 계획 미확인 시 역산하지 않는다. 표와 접근성 설명에 실제 값 보존. |
| `web/pnl-answer-view.js explanationMarkup / provenanceMarkup / pnlAnswerMarkup` | 검증된 월간 카드 자료·원 답변 → 차액 우선 카드, 영업손익 부호, 조직 비교와 별도 전사 참고, 동일 비교 수락 소명·출처·미확인 사항·접힌 해석. 외부 문자열 이스케이프, 조회 범위 소명 부재와 미확인 구분. 네트워크·저장·소명 합산 없음. |
| `web/app.js pollRun / addMessage / restoreConversation` 손익·소명 카드 | 현재 실행의 실제 인용·성공한 월간/소명 조회 → `pnlAnswerReport`/`explanationAnswerReport` → `pnlResponseMarkup` → 대화 DOM. 같은 기준의 두 근거를 함께 표시하고 실제 표시한 동일 소명만 중복 제거한다. 복원도 저장된 인용과 typed facts를 사용하며 현재 대시보드 조직으로 과거 답변을 바꾸지 않는다. 구조화 근거가 없으면 일반 텍스트, 실제 인력 조건 적용 안내는 기존 우선순위 유지. |

| 관리자 대시보드 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/app.py create_app.dashboard_basis / create_app.dashboard`, `goal_agent/dashboard.py dashboard_overview` | 인증 세션과 연도·확정본 ID → 사용 가능한 확정본 검증 → 기존 MONTH와 YEAR 조회 → 현재 대시보드 요약. 업무 조회만 수행하며 권한 오류와 다른 기준은 거부한다. |
| `goal_agent/dashboard.py _monthly_summary / _kpis / _amount / _explanation_cases` | 월간 관찰과 확정 KPI 값 → 조직별 계획·실적·순위, 원천 소명 건수와 같은 비교의 검증된 전체 항목. 수락 소명은 건수·문자 제한 없이 공백과 줄바꿈을 보존하며 수락 전 항목은 소명 ID·원문 없이 표시한다. `_case_coverage`/`_sum_counts`로 실제 제공 건수와 COMPLETE/PARTIAL/UNAVAILABLE 범위를 구분한다. |
| `goal_agent/app.py create_app.dashboard_explanation`, `goal_agent/business.py _accepted_explanation_case` | 확정 기준·조직·소명 ID → 기획 권한 및 해당 월 최신 확정 여부 검사 → 같은 비교의 수락 원문 한 건. 누락·다른 조직·다른 기준은 반환하지 않으며 모델을 호출하지 않는다. |
| `web/app.js loadDashboard / renderDashboard / showWorkspace / openDashboardChat` | 현재 계정·기준과 섹션 선택 → 대시보드 HTTP 응답의 기준을 대조하고 활성 화면·입력을 갱신. 늦게 도착한 이전 기준 응답을 버리고 보내기 전에는 모델 호출 없음. |
| `web/app.js renderDashboardCase / loadDashboardCase` | 선택 소명의 항목·기간·전체 사유·항목 차이를 표시하고 원문을 재확인한다. 돌려받은 기준·기간·조직·소명·비교 방식이 일치할 때만 현재 문맥의 원문을 갱신한다. 구 응답의 발췌 여부와 재확인 완료 상태를 구분한다. |
| `web/dashboard-view.js dashboardMarkup / dashboardQuestion / matchingSnapshot / amountMarkup / countLabel / askButton` | 검증된 스냅샷·항목 ID → 안전한 HTML, 대시보드 수치·출처·조직별 질문 제안. 0과 결측을 구분하고 브라우저에서 금액·순위를 계산하지 않는다. |
| `web/dashboard-view.js casePreviews / controlLane / controlCaseCard / controlCaseList / controlQueue` | 검증된 월간 자료·소명 미리보기 → 실적·계획·소명·후속 검토 단계와 수락 상태별 사유 카드. 항목 차액과 조직 영업이익 차액을 각각 표시한다. |
| `web/dashboard-charts.js chartAmount / chartScale / chartAxis / chartBar` | 원 단위 문자열 → 부호와 결측을 보존한 숫자 라벨·공통 영점·축·막대. 요약 금액의 반올림을 표시하고 정확한 원값은 title과 접근성 이름으로 제공한다. |
| `web/dashboard-charts.js organizationChart / explanationStatus` | 현재 월간 조직 집계·소명 상태 → 실적 또는 서버 계획 차이 가로 막대와 전체 조회 범위의 상태 도넛. 0건과 조회 불가를 구분한다. |
| `web/dashboard-charts.js acceptedCases / explanationChart / dashboardCharts` | 같은 기준월·조직·비교의 수락 소명 미리보기 → 차액 발산 막대·사유와 원문 선택. 전체 도표를 구성하며 금액·순위를 새로 계산하지 않는다. |

| 월간 보고·후속조치 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/app.py SelectedExplanation / Chat / create_app.chat` | 관제에서 선택한 조직·소명 ID → 엄격한 요청 스키마 → 실행의 selectedExplanation 고정. 인사이트 사건 선택과 동시 사용은 거부한다. |
| `goal_agent/followups.py _source_case / _draft_lines` | 실제 단건 소명 근거와 모델 질문·조치 → 기준·조직·소명·원문 검사와 fact 인용 문장. 각 1~5개·300자 제한, 근거 없는 숫자를 거부한다. |
| `goal_agent/followups.py prepare_followup / current_followup / request_text` | 검증 근거 → 미지정 담당·기한의 메모리 초안 → 현재 포인터와 원문 재검증 → 추가 확인 요청 평문. 발송·배정·등록 없음. |
| `goal_agent/graph.py Agent.tool_node / Agent.finish / Agent.execute` | 선택 단건 조회 → prepare_followup → 초안 근거 인용 후 OPEN_DRAFT. 새 실행은 이전 초안 포인터를 제거한다. 월간 보고 OPEN_REPORT는 현재 전사 monthly_pnl 근거를 요구하며, 이번 실행의 저장 틀 미리보기는 기존 경로를 유지한다. |
| `goal_agent/monthly_report.py _amount / monthly_evidence` | 현재 월간 관찰 → 정밀 원 금액 및 같은 기준·기간·출처·전체 조직·수락 소명 검사. 결측을 유지하고 금액·순위를 다시 계산하지 않는다. |
| `goal_agent/monthly_report.py _flash_text / monthly_report_data` | 검증된 월간 관찰 → 메일 속보 초안·3장 보고 DTO·한계·선택 후속조치. 다른 소명 초안 연결을 거부하고 파일을 만들지 않는다. |
| `goal_agent/app.py create_app.report / create_app.draft` | 같은 revision의 PNL_QUERY → 월간 보고 JSON 또는 검증된 초안 JSON. 목표 모드는 기존 보고·초안을 유지하며 파일 생성·발송 없음. |
| `web/review-flow.js startReview` | 사용자 질문과 선택 ID → chat의 구조화 selectedExplanation. 잘못된 ID·미허용 필드·복합 선택은 요청 전에 거부한다. |
| `web/app.js resetRequestDraft / openRequest / copyDraft / handleInput` | 검증된 초안 → 기존 모달에서 요청·조치·담당·기한 편집 및 복사. 기준·계정·실행 변경은 메모리와 숨은 DOM을 비운다. |
| `web/followup-view.js validFollowup / validDate / followupMarkup / followupPlanText / updateFollowupAction` | DRAFT·미발송 초안 → 안전한 표시·평문·편집 복사본. 편집 필드·실제 달력 날짜를 제한하며 업무 상태는 바꾸지 않는다. |
| `web/monthly-report-view.js matchingReport / amountLabel / companyChart / planExplanation / organizationTable` | 현재 보고 원문 → 기간·출처 검사와 숫자 도표·계획 상태·백엔드 순서 표. 그래프 길이에만 실수를 쓰고 표시는 정확한 원값을 쓴다. |
| `web/monthly-report-view.js acceptedCases / casePanels / page / monthlyReportMarkup` | 같은 비교의 수락 소명 → 좌 도표·우 원문 해석의 3장 미리보기와 소명별 후속 질문 버튼. 별도 PPT 파일을 만들지 않는다. |
| `web/app.js openReport / changeReportMode / openReportFollowup / copyMonthlyFlash` | 현재 보고 JSON → 월간·저장 틀 미리보기 → 같은 조직·소명으로 후속 질문 또는 속보 복사. 전송 버튼 이전에는 모델 호출 없음. |

### 대시보드와 상시 대화 (2026-12-03)

`index.html`은 `dashboardView`와 `workGrid`를 같은 main에 배치한다. 목표 검토 메뉴·입력·후보·시나리오·브리핑 DOM은 제거했다. 도입 당시 1000px 이하에서는 대화를 아래로 배치했다. 2026-12-04 반응형 보완 후에는 넓은 화면의 오른쪽 대화가 340~420px이며, 1000px 이하에서는 두 DOM을 유지한 채 `대시보드 / 대화`로 표시 영역만 전환한다. 닫기 오버레이는 없다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `web/app.js showWorkspace / renderDashboardCase` | 선택 문맥 또는 null → 상시 대화와 기준본 제목·사유. 선택 해제는 대화 기록을 유지하고 문맥만 비운다. DOM 변경, 모델 호출 없음. |
| `web/app.js handleClick / handleSubmit / handleChange / handleKeydown` | 대시보드·대화·보고 이벤트 → 기존 조회·초안·후속 질문. 목표 화면 동작은 없음. 기준 변경은 이전 결과를 비우고 대시보드를 조회한다. |
| `web/app.js perform(action, ...arguments_)` | 비동기 함수와 모든 입력 → 중복 실행 차단·잠금·결과 또는 null. 조직과 소명 ID를 모두 openReportFollowup에 전달한다. 인증·충돌·일반 오류를 표시하고 잠금을 복구한다. |
| `web/app.js openHistory / loadHistory / restoreRecentAnalysis / renderAnalysis` | 세션 이력 → PNL_QUERY만 목록·자동 복원. 개별 목표 분석은 화면 갱신 전에 거부한다. 선택 문맥을 비우고 복원한 기준으로 대시보드를 조회한다. 현재 월간 관찰·저장 틀·동일 기준 초안 근거로 보고/초안 버튼을 복원하며 실행 중 기록은 기존 run을 이어받는다. |
| `web/app.js renderEmpty / clearBasisResult / clearAnalysisSession / setBusy` | 새 대화·기준 변경·계정 만료 → 대화·초안·근거 초기화 또는 입력 잠금. 대시보드와 대화 영역은 계속 표시한다. 새 대화는 확정본 선택을 유지한다. |

### 월별 손익 관제와 월 선택 (2026-12-03)

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/app.py create_app.timeline` | 인증된 사용자·연도·확정본 → dashboard_basis → dashboard_timeline → 대기 후 세션 재검사. 같은 출처 JSON 읽기이며 모델·분석 생성·파일 출력 없음. |
| `goal_agent/monthly_timeline.py _check_basis / _checked_data` | 선택 기준과 월간 관찰 → ID·연월·MONTH·KRW·전사 범위·출처·계획 기간·확정 상태 검사. 불일치하면 ValueError 또는 BusinessError, 값 보완·외부 호출 없음. |
| `goal_agent/monthly_timeline.py _company_summary` | 전사 KPI → OP 실적·차이 원값과 Decimal 실적−차이 계획, 매출·비용 원값. 중복 KPI·결측은 None. 조직 합계·연간 전망 혼합 없음. |
| `goal_agent/monthly_timeline.py dashboard_timeline / read_month` | 기준월까지 월별 최신본·선택 기준월 본 → 최대 동시 3개의 기존 monthly_pnl → 12칸 상태. 미래·미확정월 미조회, 일반 오류는 해당 월 UNAVAILABLE, 인증·권한 오류는 작업 취소 후 전파. 기존 월간 요약과 전체 계획 출처를 유지한다. |
| `web/app.js loadTimeline / renderDashboard` | 현재 계정·확정본 → 별도 월별 JSON 조회 → 같은 응답 기준 검사와 세로 관제 표시. 이전 요청 취소, 다른 기준의 늦은 응답 무시, 조회 실패는 월별 화면에 표시한다. 모델 호출 없음. |
| `web/app.js selectTimelineMonth / handleClick / handleChange / setBusy` | 월·조직 셀 → 월별 결과 및 실제 선택 목록 검사 → 상세 조회 → 반환 연월·조직 재검사 → 해당 월 대화 제안. 연간 표 범위를 유지하고 진행 중 상세 요청은 새 요청으로 대체해 실제 완료를 기다린다. 월별 조직 필터와 명시적 기준 변경은 각각 표시·조회만 수행한다. |
| `web/monthly-timeline.js compactAmount / amountMarkup / metricsFor / acceptedLabel` | 정밀 원문 금액과 조회 상태 → 정확한 원 title·약 표시 요약·전사/조직 선택·수락 범위 건수. 결측과 0을 구분하고 금액·건수를 재집계하지 않는다. |
| `web/monthly-timeline.js monthEntries / organizationUnion / monthButton / metricCell / monthlyTable / organizationTable` | 12개월·조직·선택 기준 → 월별 출처·계획·실적·차이와 동일 월/조직 선택 버튼. 서버 조직 등장 순서 유지, 없는 조직은 선택 불가. 중복 월·개별 확정본·계획 기간 불일치는 해당 월 UNAVAILABLE로 차단하며 부분 계획은 범위를 표시한다. |
| `web/monthly-timeline.js plotScale / plotY / plotX / plotAxes / chartMonths / barChart / companyTrend / legend` | 원 금액 → 공통 척도·영점의 SVG 좌표 및 월별 계획/실적·차이·전사 추이. 부호·정밀 원문 보존, 결측 사이를 연결하거나 값을 보간하지 않는다. |
| `web/monthly-timeline.js companyMonthSummary / monthlyTable / barChart` | 검증한 월별 응답의 선택 확정본과 원천 금액 → 선택월 실적·승인 계획·차이 요약과 차트·표의 같은 월 강조. 계획 일부 제공과 금액 미제공을 구분한다. 기존 월 이동을 재사용하며 별도 조회·차액 계산·원천 변경 없음. |
| `web/monthly-timeline.js stateMarkup / monthlyTimelineMarkup`, `web/dashboard-view.js dashboardMarkup` | 앵커 기준과 월별·현재월 상태 → 분리된 인증/로딩/오류와 표·차트·소명 상세의 세로 화면. 금액·순위 재계산과 모델/API 호출 없음. |

### 업무 화면 선택과 맨먼스·월별 영업이익 연결 (2026-12-03)

기본 왼쪽 화면은 `company`의 전사 월별 영업이익만 보여주며 오른쪽 대화는 유지한다. `control`, `organizations`, `explanations`, `workforce`는 요청할 때 여는 같은 작업 공간의 선택 화면이다. 대화의 호출은 `Agent.open_workspace → 실제 화면 선택 관찰 → finish_answer → 완료 run → currentWorkspaceSelection → applyWorkspaceSelection → openWorkspace`로 이어진다. 화면 선택은 자료 조회·인력 계산·채용 실행의 완료가 아니다. 선택한 실행의 근거와 `selectedRunId`가 일치할 때만 적용하며 같은 실행의 선택을 반복 적용하지 않는다.

계산은 `workforceMarkup → 입력 이벤트 → workforce-state → workforcePayload → POST /api/workforce/simulate → resolve_workforce_baseline → simulate_workforce → attach_workforce_baseline → workforceMarkup` 흐름이다. 서버 `workforce.py`가 입력 검증과 Decimal 계산을 담당하고, `workforce-state.js`는 탭의 초안·선택 계약, `workforce-view.js/css`는 기준 요약·입력 폼·가정 비교표·월별 인원/비용 차트를 담당한다. 모델은 사용자가 명시한 시나리오만 입력 초안으로 전달하며 금액을 계산하지 않는다. 미지정 적용월은 빈 입력으로 남는다. `comparison`을 보내지 않는 인건비 전용 계산은 권한 재검증 외 ERP 조회 없이 선택한 목업 기준 또는 사용자 직접 입력을 사용한다.

새 초안의 `baselineMode`는 mock이다. 인력 화면을 열거나 목업 모드의 연도를 바꾸면 `loadWorkforceBaselines → GET /api/workforce/baselines → require_session → load_workforce_baselines`가 `goal-agent/config/workforce-baseline-2026.json`을 읽는다. 목록은 `WORKFORCE_BASELINES/MOCK`, 데이터셋 ID·연도·기준일과 전사/조직별 인원·1인당 연간 인건비·연간 총인건비를 가진다. 화면은 이를 편집 불가 요약으로 표시하며 실제 인사 자료와 구분한다. 계산 요청에는 기준 수치 대신 `baselineRef: {datasetId, organizationId}`만 전송한다. 전사 및 인건비 전용은 organizationId null, 조직은 손익 대상과 같은 실제 ID를 사용한다. 서버가 다시 고정 파일에서 인원·단가를 선택하고 출처를 `baselineSource`에 붙여 `source: MOCK_BASELINE`으로 반환한다. 다른 연도·버전·조직의 값을 대신 쓰거나 클라이언트 기준 수치로 덮어쓰지 않는다. manual 모드와 방식 없는 기존 초안은 기준 인원·연 단가를 직접 입력하며, 목업 조회 없이 기존 원 단위 입력 계약을 유지한다.

손익 연결을 선택하면 `workforceProfitContext → workforceProfitRequest`가 현재 확정본과 전사 또는 실제 조직의 식별자만 `comparison`에 붙인다. 서버는 `validate_workforce_comparison → dashboard_basis → dashboard_timeline → check_session_after_wait → attach_workforce_profit`로 같은 연도의 확정본·월별 출처·조직 범위를 검증하고 기존 조회 API의 금액을 읽는다. `1명 × 1개월 = 1 M/M`이며 월초 입퇴사 가정에 따라 월별 인원과 맨먼스가 같다. 가정 영업이익은 `해당 월 확정 실적 − 기준 인력안 대비 인건비 증감`이다. 기존 실적에 포함된 인건비 전체를 다시 차감하지 않으며 매출·기타 비용은 고정한다. 실적 없는 월과 기준월 이후는 손익을 산출하지 않고, 0·연간 전망·다른 연도의 실적으로 채우지 않는다.

계산 결과의 `workforceProfitMarkup`은 같은 시나리오의 M/M·인건비 증감과 월별 계획·실적·가정 영업이익을 연결한다. `영업이익에서 보기`는 같은 확정본의 전사 또는 조직 화면 안에 비교를 표시하며, `가정 비교 닫기`는 입력을 보존하고 결과를 제거해 기존 손익 화면을 복원한다. 입력이나 기준본을 바꾸면 결과와 늦게 도착한 이전 응답을 무효화한다. 모든 경로는 ERP 실적·승인 계획·전망을 변경하지 않으며 인사 실행·모델 계산·파일 생성·영구 저장도 하지 않는다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/workforce.py _integer / _cost / _label` | 입력 정수·원 단위 십진 문자열·ID/이름 → 범위와 형식이 확인된 값. 불리언/실수 인원, 빈 이름, 제어 문자, 비양수·지수 표기 비용은 ValueError. 인원 한도 1,000,000명, 연 단가 한도 1조 원·소수 6자리. 정규화 외 부작용 없음. |
| `goal_agent/workforce.py _normalized_inputs` | 연도·기준 인원·연 단가·시나리오 → 허용 필드만 포함한 입력. 연도 2000~2100, 시나리오 1~4개, 시나리오당 입퇴사 0~24행, 선택적 payAdjustment의 1~12월/퍼센트 문자열을 검사한다. 중복 ID·기간 밖 월·0명 이벤트·퇴직 단가 지정은 ValueError. 빈 이벤트는 현행 유지이며 채용 단가 미입력은 기준 단가를 사용한다. 원본은 변경하지 않음. |
| `goal_agent/workforce.py _pay_rate` | 부호 있는 퍼센트 십진 문자열 → -100% 초과·1,000% 이하·소수 네 자리 이내 Decimal. 형식·정밀도·범위 오류는 ValueError. 실수 변환·반올림·부작용 없음. |
| `goal_agent/workforce.py _decimal_text` | 유한 Decimal → 지수 표기·불필요한 소수 영·음수 영 없는 원 금액 문자열. 반올림이나 정밀도 변경, 외부 부작용 없음. |
| `goal_agent/workforce.py _scenario_result` | 정규화한 한 시나리오·기준 기존 인원·기준 단가·기준 월 비용 → 12개월 인원/인건비/증감/영업이익 영향과 연말 인원·연간 합계. 월별 `manMonths`는 해당 월 인원, `deltaManMonths`는 기준 인원 대비 증감이며 연간은 월별 합계. 월초 입사부터 비용 포함, 월초 퇴직부터 제외. 선택한 payAdjustment는 적용월부터 기존·신규 인력 전체의 월 비용에 한 번 곱하고 월 총액을 원 단위 반올림하며 인원/M/M은 바꾸지 않는다. 퇴직은 기준 기존 인력에만 적용하고 신규 채용자 퇴직은 미지원. 누적 퇴직·인원 한도 오류는 ValueError. 다른 시나리오·업무 상태 변경 없음. |
| `goal_agent/workforce.py simulate_workforce` | 직접 입력 payload → 검증 → 정밀도 80의 로컬 Decimal 문맥에서 독립 시나리오 계산. 기준 `annualManMonths`는 인원 × 12. 월 총인건비는 원 단위 ROUND_HALF_UP, 연간은 반올림한 월 비용 합계. 매출·기타 비용 고정 가정에서 영업이익 영향은 비용 증감의 반대 부호. `WORKFORCE_SIMULATION`, `UNCONFIRMED`, `USER_INPUT`, 정규화 입력·계산 가정·금액 문자열 반환. 입력/계산 오류는 ValueError. 이 함수 자체는 모델·ERP·네트워크·파일·저장 접근 없음. |
| `goal_agent/workforce_baseline.py _validate_item` | 목업 기준 한 행·확인한 조직 ID 집합 → 필드/조직 ID·코드·이름/인원·단가·총액 검사. 인원 × 연간 단가와 연간 총액이 정확히 같아야 하며 중복 조직·잘못된 범위·형식은 ValueError. 확인한 ID를 seen에 추가하며 행·파일은 변경하지 않는다. |
| `goal_agent/workforce_baseline.py _validate_dataset` | JSON 기준 객체 → 고정 kind/source/버전/연도/label·기준일 검사 → `_validate_item` → 전사 인원·총액과 전체 조직 합계 대조. 정밀도 80의 Decimal 문맥에서 총액을 확인하며 잘못된 계약·합계는 ValueError. 누락·불일치를 자동 보정하지 않고 외부 부작용 없음. |
| `goal_agent/workforce_baseline.py load_workforce_baselines` | 명시한 조회 연도 → 승인된 고정 설정 JSON 읽기·검증 → 독립 기준 객체. 2000~2100 밖 연도·목업 계약 오류는 ValueError, 제공하지 않는 연도/파일은 BusinessError 404. 설정 파일 읽기만 수행하며 파일 생성·캐시·ERP·모델 접근 없음. |
| `goal_agent/workforce_baseline.py resolve_workforce_baseline` | 계산 payload·검증한 손익 comparison → 순수 계산 입력과 선택 목업 출처 또는 직접 입력의 출처 None. baselineRef가 있으면 year/scenarios/baselineRef/comparison만 허용하고 데이터셋·연도·조직을 검증한 뒤 서버 파일의 인원·단가를 사용한다. 출처는 데이터셋 메타데이터와 선택 조직 행을 평탄화한 객체. 기준 수치 주입·다른 손익 조직·잘못된 참조는 ValueError, 없는 버전/조직은 BusinessError 404. 참조가 없으면 comparison만 제외한 기존 입력을 복사하며 파일을 읽지 않는다. 원본·ERP 변경 없음. |
| `goal_agent/workforce_baseline.py attach_workforce_baseline` | 순수 계산 결과·서버가 선택한 기준 출처 → 목업이면 깊은 복사 결과에 `baselineSource`, `source: MOCK_BASELINE`, 목업 label/계산 가정을 표시한다. 직접 입력의 source None이면 원래 결과를 반환한다. 실제 ERP 인력으로 표현하거나 수치를 변경하지 않으며 예외·외부 부작용 없음. |
| `goal_agent/workforce_profit.py validate_workforce_comparison` | 선택적 comparison 객체 → 양의 숫자 문자열인 `masterId`와 `organizationId` 또는 전사 null만 가진 새 객체. 금액·기간 등 추가 필드, 잘못된 객체/식별자는 ValueError. 클라이언트가 손익 원값을 주입할 수 없으며 입력 변경·조회 없음. |
| `goal_agent/workforce_profit.py _amount` | 월간 손익의 원 문자열 또는 결측 → 형식·길이를 검증한 원본 문자열 또는 None. 잘못된 금액은 ValueError. 반올림·금액 변경·결측의 0 대체 없음. |
| `goal_agent/workforce_profit.py _month_source` | 한 월의 타임라인·선택 기준본·월·조직 ID → 월 상태·실제 확정본·승인 계획 출처와 전사 또는 조직의 `actualWon/planWon/gapWon`. `_check_basis`로 출처를 확인하고 같은 연도·해당 월·선택월의 동일 기준 ID·단월 계획 기간을 요구한다. 전사는 기존 company 집계, 조직은 동일 ID의 한 행만 사용하며 재합산하지 않는다. 출처/기간 불일치·중복 조직은 ValueError. 미래 월은 AFTER_BASIS, 결측은 UNAVAILABLE 등으로 유지. 입력·업무 상태 변경 없음. |
| `goal_agent/workforce_profit.py _scenario_comparison` | 서버 인력 시나리오·검증한 월별 손익 → 동일 월의 원 실적/차이와 가정 영업이익/차이. 12개월 비용 영향의 누락·중복·잘못된 금액은 ValueError. 정밀도 220의 로컬 Decimal 문맥에서 실적과 기존 백엔드 차이에 비용 영향만 더한다. 실적이 없으면 가정 손익·차이 모두 None, 차이만 없으면 가정 차이도 None. 전체 인건비 재차감·계획 차이 재집계·원본 변경 없음. |
| `goal_agent/workforce_profit.py attach_workforce_profit` | 순수 인력 결과·서버 월별 타임라인·선택 조직 → 깊은 복사 결과의 `profitComparison`과 비교 가정. MONTHLY_SERIES/KRW/월별 확정본 정책·같은 연도·중복 없는 월·선택 기준월의 실제 조직을 검증하고 `_month_source → _scenario_comparison`을 호출한다. 월별 출처·원값과 시나리오별 12개월 손익을 보존하고 기준월까지의 실적 유무로 AVAILABLE/PARTIAL/UNAVAILABLE을 결정한다. 미래·결측은 전망으로 채우지 않는다. 범위/단위/출처/조직 오류는 ValueError. 직접 API·모델·파일 호출과 ERP 변경 없음. |
| `goal_agent/app.py create_app.workforce_baselines` | 인증된 `GET /api/workforce/baselines?year=...` → `require_session → load_workforce_baselines` → 목업 출처·전사/조직 기준. 인증/권한 오류는 HTTPException, 없는 연도는 BusinessError 404, 연도 범위·계약 오류는 422. 권한 재검증과 고정 JSON 읽기 외 업무 조회·모델·쓰기 없음. |
| `goal_agent/app.py create_app.workforce_simulation` | `POST /api/workforce/simulate`의 입력·세션 → `require_session` → 선택적 comparison 검증 → `resolve_workforce_baseline → simulate_workforce → attach_workforce_baseline`. 연결이 없으면 권한 재검증과 선택한 목업 JSON 읽기 외 업무 API 호출 없이 반환한다. 연결이 있으면 `dashboard_basis → dashboard_timeline → check_session_after_wait → attach_workforce_profit`으로 실제 확정본·동일 연도·월별 손익을 읽고 연결한다. 인증/권한 오류는 HTTPException, 입력·범위 ValueError는 기존 핸들러의 422, 없는 목업 기준은 BusinessError 404. 읽기 외 업무 자료·인사 상태·파일 변경 없음. |
| `goal_agent/graph.py Agent.open_workspace` | PNL_QUERY의 허용 화면과 선택적 시나리오 → `observe`에 `server:workspace-selection` 근거 및 `workspaceSelection` 등록. 시나리오 이름·명시 인원·월만 검증하고 현재 인원/비용을 추정하지 않는다. 미지원 모드·화면·필드·범위는 ValueError. 분석 메모리만 갱신하며 금액 계산·업무 조회·저장 없음. |
| `goal_agent/graph.py Agent.model_node / tool_node / finish`의 화면 선택 | 조회 모드의 `open_workspace` 제공·실행 → 이번 선택 관찰을 실제 답변 근거로 요구. 다른 실행이나 선택과 다른 근거로 완료할 수 없으며 검증 실패는 ValueError. 화면 선택을 계산·업무 실행의 완료로 표현하지 않는다. |
| `web/workforce-state.js currentWorkspaceSelection` | 서버 선택·완료 run ID·이전 적용 ID → 허용 화면이며 `selectedRunId`가 현재 실행과 같고 미적용이면 선택, 아니면 null. 외부 호출·상태 변경 없음. |
| `web/workforce-state.js presetWorkforceDraft` | 현재 초안·새 선택 시나리오 → `initialWorkforceDraft`의 새 시나리오와 기존 사용자 연도/기준 인원/단가/표시 단위/손익 대상/기준 방식을 보존한 초안. 단위 없는 기존 초안은 원, 손익 대상 없는 기존 초안은 none, 기준 방식이 없으면 manual로 해석한다. 원본 입력 변경·자동 계산 없음. |
| `web/workforce-state.js updateWorkforceField / changeMoneyUnit` | 초안·필드/시나리오/이벤트 식별자·입력 문자열 → 허용 필드 반영 여부. 기준 방식은 mock/manual, 손익 대상은 none/company/형식이 맞는 조직 ID만 허용하며 실제 기준·조직은 요청 직전 검사한다. mock 기준 인원/단가 직접 수정은 거절하고 payMonth/payRatePercent는 시나리오의 payAdjustment로 보관한다. 퇴직 전환 시 별도 채용 단가를 비운다. 공통 단위는 전체 환산 검증 후 함께 적용하고 실패 시 원본 유지. 초안만 변경하며 미지원 필드는 false, 금액 변환 오류는 Error. |
| `web/workforce-state.js nextId / editWorkforceRows` | 기존 행·동작 식별자 → 충돌 없는 편집 ID·행 추가/삭제. 최대 4개 시나리오·24개 이벤트, 마지막 시나리오 삭제는 Error. 마지막 입퇴사 행 삭제는 현행 유지안이 된다. 탭 초안 배열만 변경하며 업무 자료·파일 변경 없음. |
| `web/workforce-state.js requiredInteger / workforcePayload` | 폼 문자열·목업 조회 문맥 → 필수 정수·인력 API 입력. mock이면 `selectedWorkforceBaseline`을 확인해 baselineRef만 넣고 기준 인원·단가를 제외한다. manual 및 채용 단가는 `parseWorkforceMoney`로 정확한 원 문자열로 변환한다. payAdjustment가 입력되면 적용월과 `workforcePayRate`를 확인해 보내며 둘 다 빈 경우 생략한다. UI 단위·방식·손익 대상·comparison·이벤트 ID·퇴직 단가는 포함하지 않는다. 미확인 기준·필수 입력·단위 오류는 Error. 금액 계산·원본 변경 없음. |
| `web/workforce-state.js selectedWorkforceBaseline` | 초안의 연도/손익 대상·목업 조회 상태/카탈로그 → 같은 연도의 유일한 전사 또는 조직 기준 행. ready·kind/source·데이터셋·인원/단가·조직명을 확인하고 company/none은 전사 null ID를 사용한다. 미조회·결측·다른 연도·중복 조직·잘못된 수치는 Error. 대체 조직 선택·수치 계산·상태 변경 없음. |
| `web/workforce-state.js workforceProfitRequest` | 초안·현재 확정본/조직 문맥 → `{masterId, organizationId}` 또는 인건비 전용 null. none 및 대상 없는 기존 초안은 연결하지 않는다. 확정본 ID·입력과 기준본의 동일 연도·현재 목록의 실제 조직을 요구하며 불일치는 Error. 전사는 organizationId null. 손익 원값 전송·금액 계산·상태 변경 없음. |
| `web/workforce-view.js initialInteger / initialWorkforceDraft` | 선택 시나리오 이름·hires/exits/month → 결정적 ID의 초안. 기본은 A/B의 빈 채용 행, 명시한 채용·퇴직 인원이 모두 0이면 현행 유지의 빈 이벤트 목록. 수동 기준 인원·단가·미지정 월은 빈 값. 기본 연도 2026·만원 단위·company 대상·baselineMode mock이며 첫 인력 진입에서 실제 손익 문맥과 목업 조회를 연결한다. 생성 함수 자체는 원본·시각·API에 의존하지 않음. |
| `web/workforce-view.js workforceLinkMarkup` | 초안의 대상/연도·현재 기준/조직 목록/조회 상태·잠금 → 전사/실제 조직/인건비 전용 선택과 기준 안내 HTML. 연도 불일치·조회 중 상태를 표시하며 사라진 조직은 확인 필요 항목으로 유지한다. 없는 조직을 전사로 바꾸거나 기준을 변경하지 않는다. 예외·외부 호출·상태 변경 없음. |
| `web/workforce-view.js baselineSelection` | 기준 방식/연도/대상·목업 조회 상태 → 계산 가능 여부·선택 행/카탈로그 또는 미확인 사유. manual은 직접 입력을 허용하고 mock은 같은 연도·범위의 유일한 행과 표시 수치를 확인한다. 로딩·오류·누락·불일치를 0이나 다른 조직으로 대체하지 않는다. 예외·조회·부작용 없음. |
| `web/workforce-view.js baselineMoneyMarkup` | 검증한 목업 원 금액 → 만·억 원 단위 요약과 정확한 원값 title HTML. 반올림 여부는 기존 `formatCompactNumber` 표시 규칙을 따르며 기준 인건비를 재산정하지 않는다. 예외·외부 호출·부작용 없음. |
| `web/workforce-view.js workforceBaselineMarkup` | 초안·목업 문맥·잠금 → `workforceBaseline` 영역의 기준 방식/연도 선택과 목업 요약 또는 수동 입력 HTML. mock은 조직명·목업 표시·기준일·인원/단가/연간 총액을 편집 불가로 표시한다. manual과 방식 없는 기존 초안은 기준 인원/단가 입력을 유지한다. 다른 시나리오 입력 재구성·조회·금액 계산·예외·상태 변경 없음. |
| `web/workforce-view.js fieldAttributes / actionButton / eventRow / payAdjustmentFields / scenarioCard` | 초안 ID·입력·잠금 → 이스케이프한 data 속성·추가/삭제 버튼·입퇴사·전체 인건비 조정률/적용월 폼. payMonth/payRatePercent는 해당 시나리오에 묶이며 퇴직 단가 입력은 비활성화. 입력 이벤트는 부모로 전달하며 직접 계산·상태 변경 없음. |
| `web/workforce-view.js countValue / countLabel / costLabel / moneyMarkup` | 서버 인원·원 문자열 → 0과 결측을 구분한 인원/금액, 부호·정밀 원값 title·약 표시 요약. 비용·증감 재계산 없이 HTML만 반환. |
| `web/workforce-view.js scenarioMonth / chartScale / chartY / chartX / chartAxes` | 서버 월별 값 → 중복/결측 월은 null, 공통 영점·월별 SVG 좌표. Number 변환은 배치에만 사용하며 원값·금액 연산에 사용하지 않음. 부작용 없음. |
| `web/workforce-view.js headcountChart / costChart / chartLegend` | 독립 시나리오 결과·기준 인원/월 비용 → 인원 추이와 인건비 막대·기준선·범례. 결측 인원 구간은 연결하지 않으며 비용을 0으로 채우지 않는다. 정밀 원값 title과 가정별 색상 유지, 계산·외부 호출 없음. |
| `web/workforce-view.js resultMarkup / workforceMarkup` | 결과·초안·잠금·오류·선택 시나리오·손익/목업 문맥·focus·previewPending → cost는 선택 시나리오 비용 표/차트, headcount는 인원/M/M, profit은 손익 연결만 실제로 렌더한다. 선택하지 않은 결과 패널은 DOM에 포함하지 않으며 `data-workforce-result-view`로 표시 범위를 식별한다. overview/settings는 전체 비교를 유지하고 설정 폼은 details로 아래에 둔다. 결과 없음 또는 settings focus이면 설정을 펼친다. 직전 결과를 새 계산 동안 표시하면 이전 조건임을 알리고 결과 선택을 잠근다. 기준 미확인 시 제출 비활성화, 목업 출처 보존, 가짜 결과 생성 없음. `workforceResults`, `workforceSettings`, `workforceForm`, `workforceProfitLink`, `workforceBaseline`, `workforceError` 고정 ID. HTML 구성 외 부작용 없음. |
| `web/workforce-profit-view.js amountLabel / amountMarkup / manMonthLabel` | 서버 원 금액·정수 M/M·부호/일부 계획 표시 여부 → 약 표시 요약·정확한 원값 title·M/M 단위와 0/음수/결측을 구분한 문자열/HTML. 일부 계획의 범위를 표시하며 금액·투입량 재계산 없음. 예외·부작용 없음. |
| `web/workforce-profit-view.js oneMonth / checkedComparison` | 월별 목록/월 또는 서버 계산 결과 → 유일한 월 객체/검증한 비교, 아니면 null. 계산 kind·기준 ID/연월·입력의 동일 연도·전사/조직 범위·결과 배열을 검사한다. 누락·중복 월과 잘못된 비교를 표시 근거로 쓰지 않으며 예외·상태 변경 없음. |
| `web/workforce-profit-view.js joinedMonths` | 검증한 비교·선택 손익 시나리오·동일 인력 시나리오 → 12개월 표시 자료. 월별 출처와 원 실적이 손익 결과의 baseline과 같을 때만 가정 영업이익을 표시하며 단월 계획 기간·원 차이까지 일치해야 가정 차이를 표시한다. 미래·결측 손익은 비우고 M/M·비용 증감은 독립된 인력 계산값으로 유지한다. 합계·차감·보간·예외·부작용 없음. |
| `web/workforce-profit-view.js chartScale / chartPoint / profitChart` | 같은 월의 서버 계획·실적·가정 영업이익 → 공통 척도/영점·SVG 좌표와 세 계열 차트. Number 변환은 시각화 배치에만 사용한다. 결측 구간을 끊고 정밀 원값 title·가정 적용 값과 일부 계획 범위를 표시한다. 손익 재계산·예외·부작용 없음. |
| `web/workforce-profit-view.js profitTable / sourceDetails` | 12개월 표시 자료·서버 비교 가정 → 월별 계획/실적/M/M 증감/인건비 증감/가정 영업이익/가정 차이 표와 접힌 월별 확정본·계획 출처. 미래·확정본 없음·실적 미확인과 일부 계획을 구분한다. 원값 변경·예외·외부 호출 없음. |
| `web/workforce-profit-view.js workforceProfitMarkup` | 결과·선택 시나리오 ID·embedded·잠금 → 검증/월 연결/차트/표/출처와 화면 이동·닫기 버튼 HTML. 인력·손익 양쪽에서 유일한 동일 ID 시나리오만 표시하며 없는 선택은 첫 유효안으로 표시한다. 비교가 없으면 빈 문자열, 잘못된 기준/시나리오는 재계산 상태 문구. embedded이면 가정 수정·닫기, 아니면 영업이익에서 보기 동작을 제공하며 양쪽 모두 baselineSource가 MOCK이면 목업 인력 기준 배지를 표시한다. 계산·API·예외·상태 변경 없음. |
| `web/app.js workforceProfitContext` | 현재 기준 선택·대시보드 스냅샷 → 기준본·조직 목록·조회 상태. 스냅샷의 기준 ID/연월이 현재 선택과 모두 같을 때만 해당 조직을 제공하며 불일치면 빈 조직과 loading. 다른 확정본을 대체 사용하지 않는다. 예외·부작용 없음. |
| `web/app.js loadWorkforceBaselines` | 현재 계정·초안의 기준 방식·현재 또는 적용 예정 requestedYear·선택적 강제 갱신 → 인증된 목업 기준 GET과 `baselineContext`의 idle/loading/ready/error. 기본 연도는 현재 초안이며 자연어 변경 전에는 적용 예정 연도를 읽을 수 있다. 같은 계정/연도의 진행 중·ready 조회는 재사용하며 manual/미인증이면 요청을 중단하고 문맥을 비운다. kind/source/연도/데이터셋/목록을 검사하고 요청 controller·계정 epoch가 다른 늦은 응답을 버린다. 401은 세션 초기화, 나머지 오류는 기준 영역 표시. 시나리오·수동 기준 입력을 덮어쓰지 않고 기준 영역과 제출 잠금만 갱신한다. ERP·모델·파일 쓰기 없음. |
| `web/app.js applyWorkspaceSelection / openWorkspace` | 현재 완료 실행의 선택 또는 허용 메뉴 선택 → 같은 실행을 한 번만 적용하고 오른쪽 대화를 유지한다. 최초 인력 진입은 선택 조직/전사/미연결과 연도를 반영하고 필요한 목업 기준을 읽는다. 일반 화면 선택은 자동 계산하지 않는다. workforcePatch는 별도 revision 검사·원자적 적용 후 자동 계산 요청 여부를 반환하며 아래 자연어 미리보기 계약을 따른다. 기존 조건을 임의 초기화하지 않는다. |
| `web/app.js invalidateWorkforceResult / clearBasisResult`의 인력 결과 | 유효한 가정/대상/기준 변경 → revision 증가, 현재 결과/previousResult/오류/편집 snapshot/결과 시나리오 선택 제거와 결과 컨테이너 숨김. 자연어와 직접 편집의 자동 계산은 검증된 변경을 적용한 뒤 전체 조건이 완성된 경우 직전 결과를 previousResult로 별도 보관한다. 기준 변경의 계정 epoch와 함께 늦은 응답도 무효화한다. 사용자 기준 입력은 보존하며 인라인 input의 임시 입력에는 호출하지 않는다. 탭 메모리·DOM 변경만 수행. |
| `web/app.js refreshWorkforceMoneyHints` | 현재 입력·공통 단위 → 기준과 채용자 단가의 정확한 원 금액 도움말. 빈 채용 단가·퇴사는 기준 단가 사용으로 표시한다. 도움말 textContent만 변경하며 포커스·입력·계산 결과를 생성하지 않는다. |
| `web/workforce-money.js unitPower / decimalMicroWon / groupMicroWon / koreanMicroWon` | 허용 단위·숫자·한국식 단위 → 단위 자릿수와 1/1,000,000원 단위 BigInt. 쉼표 형식·단위 순서/중복·원 소수 정밀도 오류는 Error. 부동소수점·반올림·외부 부작용 없음. |
| `web/workforce-money.js boundedMoney / decimalText` | BigInt 금액 → 양수·일조 원 상한 확인 및 불필요한 소수 영 없는 십진 문자열. 상한·비양수는 Error. 원값 보존, 부작용 없음. |
| `web/workforce-money.js parseWorkforceMoney / formatWorkforceMoney / workforceMoneyHint` | 사용자 금액·공통 단위 또는 원 금액 → 정확한 원 API 문자열/선택 단위 문자열/정확한 원 도움말. 명시된 단위 우선, 잘못된 입력은 파싱·환산에서 Error이며 힌트는 빈 문자열. 단위 변환만 수행하고 인건비 계산·모델·네트워크·파일 접근 없음. |
| `web/app.js calculateWorkforce` | 현재 초안/목업 문맥 → `workforcePayload`와 `workforceProfitRequest` → 선택적 baselineRef/comparison을 붙인 계산 POST → 입력 revision·계정 epoch·현재 화면·결과 kind 확인 후 표시. 목업은 응답 source와 baselineSource의 source/데이터셋/연도/조직 및 서버가 사용한 기준 인원/단가가 선택 행과 같아야 채택한다. 손익 연결도 기준 ID/연월·범위/조직이 요청과 같아야 한다. 오래된 응답 폐기, 401은 공통 인증 처리, 나머지 오류는 입력 화면 표시. ERP 변경·클라이언트/모델 금액 계산 없음. |
| `web/app.js renderDashboard / showWorkspace / setBusy / pollRun`의 업무 화면 | 기본 company 또는 선택 화면·진행 상태 → 대시보드/인력 폼·잠금. 입력 중 배경 조회는 `workforceProfitLink`와 mock 모드의 `workforceBaseline`만 갱신해 시나리오 및 manual 기준 입력·포커스를 보존한다. 목업 기준 확인 전에는 계산 버튼을 잠근다. 같은 기준 ID/연월과 화면의 전사/조직 범위가 일치하는 연결 결과만 embedded 표시한다. 전사는 기존 월별 화면을 가정 비교로 전환하고 조직은 기존 화면 위에 비교를 표시한다. 인건비 전용에서만 손익 기준 선택을 숨기고 목업/직접 입력 문맥을 대화에 표시한다. 렌더 자체는 계산·새 실행 없음. |
| `web/app.js handleClick / handleSubmit / handleChange / handleInput`의 전체 인력 폼 | 메뉴·행 버튼·폼 제출·`data-workforce-field` 변경 → 초안 편집·결과 무효화·사용자가 제출한 계산. 유형/단위/연결 대상/기준 방식/행 편집은 필요한 폼을 재구성하고 폼의 일반 타이핑은 초안·결과 가림·도움말을 갱신한다. 연도/기준 방식 change는 `loadWorkforceBaselines`를 호출하며 같은 연도의 조직 변경은 기존 목록에서 선택한다. 비교 시나리오 변경은 재계산 없이 기존 결과를 표시한다. 별도 `data-workforce-inline-field`는 아래 직접 편집 계약을 따르며 타이핑만으로 공유 초안을 바꾸지 않는다. 영업이익에서 보기는 전사/조직 화면으로 이동, 닫기는 입력을 유지하고 결과를 지워 기존 손익 화면을 복원한다. 모델·ERP 쓰기 없음. |

`workforce-view.test.js fixtureResult`는 0 인원·부호 있는 영향·정밀 원 금액을 가진 합성 응답을 반환하는 메모리 도우미다. `app-workspace.test.js finishWorkspaceRun`은 같은 기준본의 전사/선택 조직과 manual/mock 문맥을 준비하고, `changeProfitTarget`은 실제 change 핸들러를 통해 대상을 선택하며, `linkedSimulationResult`는 M/M·비용·월별 손익 연결이 포함된 합성 응답을 반환한다. `mockBaselineCatalog`는 지정 연도의 합성 전사/조직 기준을, `mockSimulationResult`는 같은 전사 기준의 입력·평탄화한 목업 출처를 가진 응답을 반환한다. 이 도우미들은 테스트 메모리만 바꾸며 외부 API·목업 파일·ERP를 변경하지 않는다. 표시·동선 검증은 입력·요청 JSON·응답·HTML 문자열을 대조하며 실제 업무 API 검증과 구분한다. 서버가 산출한 가정 영업이익은 화면에서 확정 실적과 비교할 수 있지만, 모든 계산 결과는 미확정 사용자 가정으로 유지하며 실제 전사/조직 실적·승인 계획·ERP 전망에 저장하거나 반영하지 않는다.

### 인력 미리보기의 연속 대화·직접 편집 (2026-12-03)

인력 대화는 현재 초안의 `workforceChatContext → sendPrompt → startReview → POST /api/analyses/{id}/chat → validate_workforce_context → Agent.update_workforce_preview → prepare_workforce_preview → finish_answer → pollRun → applyWorkspaceSelection → applyWorkforcePatch`로 이어진다. 대화 문맥은 revision·화면·초안·확인한 조직 ID/이름·선택 시나리오 ID만 담고 계산 결과나 ERP 실적/계획 금액을 포함하지 않는다. 자연어 해석은 모델의 구조화 도구 호출을 사용하며 프런트엔드의 키워드/정규식으로 질문을 계산식에 직접 연결하지 않는다.

도구 결과의 `workspaceSelection`은 현재 실행 ID와 요청 당시 `expectedWorkforceRevision`에 묶인다. `workforcePatch`의 settings는 기준 설정, scenarioUpdates는 기존 시나리오 ID별 변경, replaceScenarios는 명시한 전체 교체, focus는 overview/settings/cost/headcount/profit, autoCalculate는 검증 후 계산 요청이다. 생략한 조건·다른 시나리오는 유지하고 events를 전달하면 해당 시나리오의 입퇴사 목록 전체를 교체한다. count/month null은 빈 입력을 뜻하며 임의로 추정하지 않는다. 일부 항목이 잘못되거나 사용자가 요청 이후 초안을 바꾸면 변경 전체를 적용하지 않는다.

명시한 기준 인원·1인당 비용·연간 총인건비 변경은 기존 목업의 나머지 기준을 복사한 manual 가정으로 전환한다. 목업 원본을 수정하지 않는다. 연간 총인건비만 지정한 경우 서버가 확인한 기준 인원으로 나누어 1인당 연 단가를 소수 여섯 자리까지 반올림하고 안내를 반환한다. 이때 필요한 목업 JSON만 읽으며 모델이 나눗셈이나 시뮬레이션 결과를 생성하지 않는다. 전체 인건비 조정률은 payAdjustment의 적용월부터 모든 기존·신규 인력 비용에 적용한다.

완료된 대화가 autoCalculate를 요청하고 필수 조건·손익 기준을 모두 확인하면 별도 계산 버튼 없이 기존 simulate API를 호출한다. 부족한 입력이 있으면 해당 설정/적용월을 표시하고 POST하지 않는다. 모델 응답 대기 중에는 현재 결과를 유지한다. 조건 변경 뒤 계산을 기다릴 때는 previousResult를 직전 조건의 미리보기로 명시하고 선택을 잠그며, 성공 응답으로 교체하거나 오류·기준 변경 시 제거한다. 보기만 바꾸는 요청과 대화 키워드는 결과를 재계산하지 않는다.

설정 키워드를 누르는 직접 편집은 `handleClick → chatFocus 선택 → renderWorkforceChat → createWorkforceEditor → workforceChatMarkup`으로 현재 값과 실제 시나리오/입퇴사 ID를 담은 `workspace.editor`를 만든다. `input`은 이 스냅샷의 값과 dirty 상태만 갱신해 입력 DOM·커서·공유 draft·현재 결과를 유지한다. `change`, Shift/IME 조합을 제외한 Enter, ±10명 또는 인상률 preset 버튼은 `commitWorkforceInlineField → applyWorkforceInlineField`로 해당 필드를 검증한다. 필드 자체가 잘못되면 기존 draft/result를 보존하고 편집값과 오류만 표시한다. 유효한 변경은 공유 draft와 revision에 반영하며, `workforcePayload / workforceProfitRequest`까지 완성되면 `perform(calculateWorkforce)`로 기존 simulate API를 자동 호출한다. 필드는 유효해도 다른 필수 조건이 빠졌으면 변경한 draft는 유지하고 이전 결과는 무효화한 뒤 누락 안내만 표시한다.

설정 키워드는 `chatFocus`만 바꾸므로 현재 선택한 비용·인원·손익 결과를 그대로 유지한다. 보기 키워드는 `workspace.focus`를 바꾸고 `resultMarkup`이 선택 결과만 렌더한다. 인라인/보기/결과 패널의 시나리오 선택과 입퇴사 항목 선택은 실제 ID를 확인한 뒤 편집 대상 또는 표시 대상만 바꾸며 계산 요청을 보내지 않는다. 접힌 채팅 예시는 입력란만 채우며 자동 전송하지 않는다. 기준 인원·단가를 직접 바꾸는 경우에는 확인한 목업의 나머지 기준을 보존한 manual 가정으로 전환하며 목업 파일·ERP·인사 자료를 수정하지 않는다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/workforce_chat.py _text / _draft_integer / _draft_money / _draft_id / _target` | 화면 초안 문자열/정수/금액 표현/식별자/연결 범위 → 길이·문자·한도·문맥 조직을 확인한 값. 입력 중 빈 값은 유지하고 금액 단위를 변환하지 않는다. 잘못된 타입·범위·조직은 ValueError. 계산·ERP·파일·원본 변경 없음. |
| `goal_agent/workforce_chat.py validate_workforce_context` | 선택적 workforceContext → 기존 다섯 필드와 선택적 selectedMonth를 가진 독립 문맥. revision·화면·단위·모드·조직 100개 이내·시나리오 4개 이내·입퇴사 24개 이내·ID 중복·선택 시나리오·선택적 인건비 조정과 draft.constraints를 검사한다. 계산 결과·토큰 등 추가 필드와 불일치는 ValueError. 빈 인원/월/금액을 실제 값으로 채우지 않으며 외부 접근 없음. |
| `goal_agent/workforce_chat.py _annual_total / _baseline_count` | 양수 연간 총인건비·검증 문맥·동시에 변경한 설정 → 10의 18승 원 이하·소수 여섯 자리 Decimal 총액과 양의 기준 인원. 분모는 명시한 새 인원, 아니면 현재 목업/수동 기준을 사용한다. 빈 값·0명·미확인 조직은 ValueError, 목업 기준 없음은 BusinessError. 필요한 고정 목업 JSON 읽기 외 부작용 없음. |
| `goal_agent/workforce_chat.py _settings_patch` | 도구의 설정 변경·문맥 → 지정 필드만 검증한 settings와 경고. 연간 총액/인당 단가 동시 지정은 거절하며 총액은 정밀도 80의 Decimal로 확인한 인원으로 나누고 소수 여섯 자리 ROUND_HALF_UP 단가를 반환한다. 기준 수치 변경은 manual로 전환하며 mock 덮어쓰기는 ValueError. 범위·조직·상충 설정 오류는 ValueError, 없는 목업은 BusinessError. 총액 환산용 JSON 읽기 외 변경 없음. |
| `goal_agent/workforce_chat.py _scenario_patch` | 한 시나리오의 명시한 변경·현재 ID 목록·전체 교체 여부 → 검증한 부분 변경. 기존 ID·새 이름·입퇴사 목록·선택적 채용 단가·payAdjustment만 허용하며 count/month null을 보존한다. 기존 ID만 보낸 빈 변경, 미확인 ID·잘못된 값·퇴직 단가는 ValueError. 원본 변경·계산 없음. |
| `goal_agent/workforce_chat.py prepare_workforce_preview` | 도구 settings/scenarioUpdates/replaceScenarios/focus/autoCalculate·문맥·run ID → 현재 workforce revision에 묶인 workspaceSelection과 안내. 전체 교체의 빈 목록·중복 ID·4개 초과·잘못된 필드/타입은 ValueError. `_settings_patch / _scenario_patch`를 호출하며 총액 환산 외 시뮬레이션 실행·ERP 쓰기·파일 생성 없음. |
| `goal_agent/workforce_chat.py workforce_preview_facts`, `goal_agent/facts.py fact_catalog`의 인력 변경 | update_workforce_preview 관찰 → 설정·채용/퇴직 인원/월/단가·전체 인건비 조정률의 경로·단위를 가진 typed facts. 총액은 입력 가정, 단가는 서버 환산 가정으로 구분한다. 알려진 설정만 근거로 제공하며 인력 계산 결과·실제 업무 수치를 만들지 않는다. 예외·부작용 없음. |
| `goal_agent/app.py Chat / create_app.chat`의 인력 문맥 | 선택적 workforceContext → 인증·분석 revision·PNL_QUERY 모드 확인 → `validate_workforce_context` → 새 비동기 run에 독립 문맥 보관. 잘못된 모드/계약은 422, 기존 인증·경합·모델 설정 오류는 HTTPException. 모델 실행 시작 외 인력 계산·ERP/인사 쓰기 없음. |
| `goal_agent/graph.py Agent.update_workforce_preview` | PNL_QUERY의 현재 인력 문맥·도구 변경 → 문맥 재검증·prepare → 실제 관찰과 workspaceSelection. 한 실행의 중복 변경·없는 문맥·잘못된 설정은 ValueError. 관찰은 PREVIEW_PATCH_READY/NOT_RUN/USER_REQUEST이며 변경을 계산 완료로 표현하지 않는다. 필요한 목업 읽기·분석 메모리 근거 갱신 외 업무 조회·시뮬레이션·쓰기 없음. |
| `goal_agent/graph.py Agent.model_node / execute / tool_node / finish`의 인력 변경 | 검증된 run 문맥 → 해당 도구 제공·현재 초안/선택안 전달·변경 실행·같은 run의 실제 관찰 인용 검사. 문맥 없거나 다른 모드에서는 변경 도구를 제공하지 않는다. 원 단위 금액·보존할 조건은 모델에 명시하지만 총액 단가 환산과 시뮬레이션은 서버가 담당한다. 잘못된 근거로 완료하면 ValueError. 기존 분석 메모리 외 쓰기 없음. |
| `web/workforce-state.js workforcePayRate` | 사용자 조정률 입력 → 퍼센트 기호와 선행 +를 제외한 십진 문자열. -100% 초과·1,000% 이하·소수 네 자리 규칙을 확인하며 잘못된 값은 Error. 금액 계산·부작용 없음. |
| `web/workforce-state.js createWorkforceEditor` | 공유 초안·설정 키·목업 문맥·선택 시나리오/이벤트 ID → `{key, scenarioId, eventId, values, error}` 편집 스냅샷 또는 설정 외 키의 null. 선택 ID가 현재 목록에 없거나 미지정이면 첫 시나리오/이벤트를 편집 대상으로 선택하되 누락된 인원·월·조정률은 빈 값으로 유지한다. 빈 입퇴사 목록의 유형은 HIRE로 표시한다. mock의 기준 인원/단가는 `selectedWorkforceBaseline → formatWorkforceMoney`로 확인한 값을 복사하고 조회 오류는 error에 담는다. 원본·API·계산·외부 부작용 없음. |
| `web/workforce-state.js applyWorkforceInlineField` | 공유 초안·편집 스냅샷·필드·입력·목업 문맥 → 설정별 허용 필드 하나만 검증한 새 초안. 인원은 기준 0~1,000,000/입퇴사 1~1,000,000, 월은 1~12 정수, 유형은 HIRE/EXIT, 조정률은 `workforcePayRate`로 확인한다. 기준 변경은 `parseWorkforceMoney → applyWorkforcePatch`를 통해 목업의 다른 기준을 보존한 manual로 전환한다. 시나리오 변경은 복사본의 정확한 ID만 수정하며 비어 있는 입퇴사 목록에만 충돌 없는 새 행을 만들고 인원/월은 추정하지 않는다. 퇴사 전환은 별도 채용 단가를 비운다. 잘못된 필드·대상·형식·범위는 Error, 원본·결과·계산·외부 부작용 없음. |
| `web/workforce-state.js workforceChatContext` | 현재 workspace·확인한 조직 문맥 → revision/view/draft/organizations/selectedScenarioId/selectedMonth의 독립 복사. 현재 단위·모드·대상·빈 입력·시나리오와 payAdjustment, 선택적 constraints를 보존하고 결과 금액·인증 정보는 포함하지 않는다. 조회·계산·상태 변경 없음. |
| `web/workforce-state.js applyWorkforcePatch` | 현재 초안·서버 변경 계약·목업/조직 문맥 → 복사본에 검증된 필드만 적용한 새 초안. 조건 없는 다른 시나리오 보존, 명시적 전체 교체만 목록 교체, null 월/인원은 빈 값, null payAdjustment는 해제. 목업 기준 수치 변경은 기존 행에서 나머지 기준을 복사한 manual로 전환하고 서버 원 단가만 표시 단위로 환산한다. 잘못된 필드·ID·값은 Error로 원본 전체를 보존한다. 금액 계산·목업/ERP 수정 없음. |
| `web/review-flow.js startReview`, `web/app.js sendPrompt / adoptRun`의 인력 대화 | 사용자 원문·현재 분석·초안 문맥 → 기존 chat 요청의 workforceContext 복사 → run 관찰 시작. 문자열 키워드로 계산을 분기하지 않으며 직전 시뮬레이션 결과를 지우지 않는다. 요청 오류는 기존 공통 처리로 전달한다. 모델 실행 요청·대화/잠금 갱신 외 인력 계산 없음. |
| `web/app.js applyWorkspaceSelection`의 workforcePatch | 완료된 같은 실행의 선택 → expectedWorkforceRevision 확인 → 필요한 목업 await → `applyWorkforcePatch` → 원자적 교체·focus/선택 시나리오 갱신 → 자동 계산 요청 여부 반환. await 뒤에도 revision/epoch를 다시 확인하며 늦은 패치나 실패한 부분 변경은 원본을 보존한다. 변경이 있는 자동 계산만 previousResult를 보관하고 보기 변경은 현재 결과를 유지한다. ERP 쓰기 없음. |
| `web/app.js pollRun / calculateWorkforce`의 자동 갱신 | 완료/부분완료 run의 적용 결과 → run 종료 → payload/손익 문맥 사전 검증 → `perform(calculateWorkforce)` → 같은 입력/계정/범위의 서버 응답으로 미리보기 교체. 필수 입력 부족 시 설정/적용월 focus와 오류만 표시하고 POST하지 않는다. 계산 종료 시 previousResult를 비우며 입력 변경·화면 이탈의 늦은 응답은 폐기한다. 실제 금액은 기존 서버 계산을 사용한다. |
| `web/workforce-view.js costComparisonMarkup` | 선택 시나리오·서버 계산 결과·잠금 → 기준/가정/증감 연간 비용과 12개월 인원·M/M·투입 증감·인건비·비용 증감 표. 서버 숫자를 그대로 표시하며 중복/누락 월은 결측을 유지한다. `workforceCost`와 `data-workforce-cost-cell`로 같은 미리보기 안에서 이동·선택한다. 금액 재계산·외부 호출 없음. |
| `web/workforce-view.js headcountComparisonMarkup` | 서버 결과·선택 시나리오·잠금 → 선택안과 기준의 연간 M/M/증감, 선택안 인원 차트, 12개월 기준 인원/가정 인원/M/M/증감 표. `workforceHeadcount`, `data-workforce-headcount-cell`과 결과 시나리오 선택을 제공한다. 금액·다른 시나리오 선은 포함하지 않고 0·음수·결측을 구분한다. 서버 값 재계산·외부 호출·부작용 없음. |
| `web/workforce-view.js profitComparisonMarkup` | 서버 결과·선택 시나리오·잠금 → `workforceProfitMarkup`의 연결된 손익 화면 또는 동일한 `workforceProfit` ID의 미연결/기준 오류 안내. 없는 손익을 비용 영향으로 대신 만들지 않고 필요한 범위·연도 설정을 안내한다. HTML 반환 외 조회·계산·부작용 없음. |
| `web/workforce-chat-view.js keywordButton / chatStatus` | 허용된 키워드/현재 선택/잠금 또는 초안/결과/조회/진행/오류/안내 → 선택 상태 버튼과 짧은 상태. 실제 결과가 있을 때만 시나리오 수와 계산 완료를 표시하고 임의 금액을 만들지 않는다. API·계산·상태 변경 없음. |
| `web/workforce-chat-view.js inlineScenarioSelect / inlineEventSelect` | 실제 시나리오/입퇴사 목록·선택 ID·보기 여부·잠금 → 수정할 시나리오/입퇴사 또는 결과 시나리오 select HTML. 목록에 없는 선택은 확인 필요 항목으로 유지하고 다른 항목을 자동 선택하지 않는다. 빈 이벤트는 새 입퇴사 대상으로 표시하며 인원/월을 채우지 않는다. `data-workforce-inline-scenario`, `data-workforce-inline-event`, `data-workforce-preview-scenario`를 제공한다. 표시 외 예외·상태 변경·계산 없음. |
| `web/workforce-chat-view.js inlineCountField / inlineMonthField` | 허용 인원 필드/라벨/현재값 또는 현재 월·잠금 → 단위가 붙은 인원 입력과 ±10명 버튼 또는 1~12월 선택 HTML. 기준 인원/입퇴사 인원을 구분하고 빈 값은 빈 입력으로 둔다. `data-workforce-inline-field`, step/target 이벤트만 제공하며 실제 증감·입력 변경·계산은 하지 않는다. 예외·외부 부작용 없음. |
| `web/workforce-chat-view.js inlineEditorMarkup` | 초안·편집 스냅샷·설정 focus·선택 시나리오/입퇴사 ID·잠금 → 현재 인원/공통 단위 단가/입퇴사 구분·인원·월/전체 인건비 조정률·월의 직접 입력 패널. key와 focus가 다르면 입력을 표시하지 않는다. 스냅샷 ID·값을 우선하며 조정률 -3/0/3/5% preset, 목업 수정 시 manual 전환 안내, 이스케이프한 로컬 오류를 표시한다. 값 변경·계산·조회·기본 수치 생성 없음. |
| `web/workforce-chat-view.js workforceChatMarkup` | 현재 초안·결과·조회/진행/오류/안내·chat focus·editor·선택 시나리오/입퇴사 → 현재 운영안·짧은 상태·확인된 추가 인건비·주요 동작과 접힌 기준/세부 조건·예시 HTML. 선택 설정의 인라인 편집과 결과 시나리오 dropdown을 유지하고 busy 동안 제어를 잠근다. `data-workforce-prompt`는 상위 앱의 현재 문맥 질문 실행으로 연결하며 렌더러 자체는 전송하지 않는다. 결과가 없거나 대기/오류이면 금액을 만들지 않는다. HTML 구성 외 API·계산·상태 변경 없음. |
| `web/workforce-chat-view.js agentAnswerMarkup`, `web/app.js addMessage / restoreConversation` | 일반 답변 텍스트·짧은 표시 여부 → 이스케이프한 단락/단순 목록·긴 답변의 details. 현재 실행의 인력 조건·계산 응답이 있으면 addMessage는 workforceAnswerMarkup으로 조건/계산 상태/실제 결과를 표시한다. 구조화 인력 사본이 없는 복원·일반 답변은 기존 텍스트 경로를 유지한다. 사용자 입력과 근거 숫자는 바꾸지 않고 HTML·Markdown 링크를 실행하지 않는다. 표시 문자열/대화 DOM 구성 외 부작용 없음. |
| `web/app.js renderWorkforceChat` | 현재 workspace와 계정/run 잠금 → 인력 화면에서만 `workforceChatMarkup` 렌더. 편집 중인 snapshot은 key/revision이 같을 때 보존하고 아니면 `createWorkforceEditor`로 현재 값을 다시 읽는다. 편집 snapshot에 현재 revision을 연결하며 모델 대화 기록과 입력란은 보존한다. 채팅 안내 DOM·편집 메모리 갱신 외 API·계산 없음. |
| `web/app.js commitWorkforceInlineField` | 확정할 필드/값·현재 editor → `applyWorkforceInlineField` → 변경 유무 확인 → 공유 draft 교체·revision/결과 무효화·선택 ID 복원 → `workforcePayload / workforceProfitRequest` 사전 검증 → 완성된 경우 `previousResult` 보관 후 `perform(calculateWorkforce)`. 같은 값이면 편집 표시만 갱신하고 계산하지 않는다. 필드 오류는 editor의 입력/error/dirty만 갱신해 기존 draft/result를 보존한다. 개별 필드는 유효하지만 전체 조건이 미완성이면 변경 draft와 누락 안내만 표시하고 POST하지 않는다. busy/run/다른 화면이면 무시한다. 오류는 화면에서 처리하며 유효한 경우 탭 상태·순수 계산 API 호출 외 ERP/파일 변경 없음. |
| `web/app.js handleInput / handleChange / handleKeydown`의 인라인 편집 | `data-workforce-inline-field` 이벤트 → input은 editor.values와 dirty만 갱신하고 DOM·공유 초안·결과를 유지한다. change 또는 Shift/IME 조합이 아닌 Enter는 `commitWorkforceInlineField`로 확정하며 Enter의 기본 동작을 막는다. 시나리오 select는 실제 draft ID를 확인해 결과 선택과 editor를 갱신하고 이벤트 select는 현재 시나리오의 실제 ID만 편집 대상으로 선택한다. 대상 선택은 계산 요청이 없다. 기존 대화 입력의 Enter 전송은 별도 경로를 유지한다. |
| `web/app.js handleClick / focusWorkforcePreview`의 대화 동작 | 설정 키워드는 chatFocus/editor만 바꿔 현재 결과 focus를 보존하고, 보기 키워드는 focus를 바꿔 선택 패널을 렌더한 뒤 해당 고정 ID로 이동한다. ±10명 버튼은 비어 있지 않은 유한 현재값에 허용 step만 적용하고 preset은 명시값을 `commitWorkforceInlineField`로 보낸다. 잘못된 결과값은 공통 검증에서 거절한다. 예문 버튼은 현재 인력 문맥의 runContextAction을 실행하며 intentInput의 작성 문장을 보존한다. 단순 보기/대상 이동은 API·계산 없이 표시 상태·스크롤만 변경한다. |
| `web/app-workspace.test.js openInlineEditor / changeInlineField / selectInlineChoice / clickInlineControl` | 메모리 앱·키워드/필드/선택 data 속성·값 → 실제 렌더 요소의 click, input/change, 시나리오/입퇴사/보기 select, step/preset click을 등록된 핸들러로 실행한다. 없는 요소는 AssertionError. 비동기 도우미는 nextTurn 이후 결과를 확인하며 메모리 DOM·앱 상태·합성 API 요청 외 파일·브라우저·실제 ERP 접근 없음. |
| `web/app-workspace.test.js MemoryDocument.emit`의 인라인 키 입력 | 이벤트 유형·렌더 대상·선택적 properties 객체 → 등록된 이벤트 핸들러 호출과 그 반환값 또는 핸들러 없는 경우 undefined. key/isComposing/shiftKey를 전달해 Enter 확정과 IME/Shift 예외를 검증한다. 테스트 핸들러 오류 전파, 메모리 이벤트 실행 외 외부 부작용 없음. |
| `web/workforce-chat-view.test.js inlineFixture`, `web/workforce-view.test.js profitFixtureResult` | 설정 키 또는 입력 없음 → 선택 시나리오/입퇴사 ID가 대응하는 편집 스냅샷, 또는 같은 연도·확정월의 실제 0/음수 가정 손익을 가진 합성 결과. 표시 테스트의 입력만 생성하며 금액 재계산·실제 API·파일·업무 자료 접근 없음. |

`app-workspace.test.js patchedRun`은 요청 당시 초안 revision을 가진 합성 변경 관찰을 반환한다. `finishPreviewChat`은 실제 sendPrompt·chat 요청·완료 폴링에 이를 연결하고 자동 계산까지 진행시킨다. `MemoryElement.scrollIntoView`는 같은 화면의 이동 옵션만 메모리에 기록한다. 다중 대화의 100명/7월→200명/8월, 다른 시나리오·목업 기준 보존, 명시한 기준 변경의 manual 전환, 인상률 전달, 오래된/잘못된 패치 거절, 미지정 월 차단, 모델·계산 대기 중 미리보기, 예문의 미전송을 실제 등록 핸들러와 요청 JSON으로 검증한다.

직접 편집 검증은 입력 중 DOM/포커스·공유 초안·결과 보존, 확정 입력/증감/preset의 자동 계산, 기준 일부 변경 시 나머지 목업 값 보존, 정확한 시나리오/입퇴사 행 수정, 누락 조건의 POST 차단, 범위 오류의 revision/result 보존, Enter/IME/Shift 및 busy/run 재입력 차단을 포함한다. 보기 검증은 cost/headcount/profit과 선택 시나리오가 실제 렌더 내용과 서버 원값을 바꾸는지, 선택하지 않은 패널은 생성되지 않는지, 손익 미연결·기준 오류는 값을 만들지 않고 안내하는지 확인한다. 이 검증은 메모리 DOM·합성 API·HTML 문자열로 수행하며 외부 API·브라우저·파일 산출을 사용하지 않는다.

### 인건비 증감 원인과 연간 운영 조건 판단 (2026-12-04)

인력 계산의 선택적 `constraints`는 선택 범위의 **연간 총 필요 M/M**인 `requiredAnnualManMonths`와 기준 대비 **연간 순증 인건비 한도**인 `maxAdditionalCostWon`만 받는다. 필요량은 0~12,000,000 정수, 한도는 0~10의 18승 원이며 원 소수 여섯 자리까지의 문자열이다. 지정하지 않은 필드는 요청에서 생략한다. 0은 유효한 지정값이며 미입력과 다르다. 채용비용만 또는 총인건비 전체에 한도를 적용하지 않으며 조건 자체를 기존 인원·ERP 계획에서 추정하지 않는다.

`simulate_workforce`는 항상 `result.constraints={period:'YEAR',year,...지정 조건}`을 반환한다. 각 시나리오의 `decision`은 `capacity`와 `budget`의 실제 계산값·부족·여유·초과를 담는다. 조건 둘 다 미설정이면 `NOT_SET`, 한 조건만 설정되어 충족하면 `PARTIAL`, 둘 다 충족하면 `FEASIBLE`, 설정한 조건 중 하나라도 실패하면 `INFEASIBLE`이다. 미설정 필요량/한도와 그 부족·여유 값은 null로 유지한다. 연간 총 투입량은 `annualManMonths`, 추가비용은 `deltaCostWon`을 사용하므로 비용 절감안의 음수 순증도 보존한다. 판단은 가정 비교이며 채용 실행·예산 승인·확정 계획 변경이 아니다.

비용 원인은 월마다 기준 인건비 → 채용 → 퇴직 → 전체 인건비 조정 → 가정 적용 총액 순서의 **반올림된 중간 총액 차이**로 분해한다. `costBreakdown`의 여섯 원 문자열은 `baselineCostWon`, `hireCostWon`, `exitCostWon`, `payAdjustmentCostWon`, `totalCostWon`, `deltaCostWon`이다. 채용은 영 이상, 퇴직은 영 이하이며 조정률의 증감 부호를 유지한다. 연간 각 원인은 월별 분해 금액의 합계다. 월별 `activeEvents`는 해당 월까지 적용된 조건의 원래 `eventIndex`를 보존하고 `activePayAdjustment`는 적용 중인 전체 조정 또는 null이다. 월을 고르는 동작은 조건 적용월을 바꾸지 않는다.

현재 호출 관계는 `criteria 인라인 편집 / update_workforce_preview → 공유 draft.constraints → workforcePayload → /api/workforce/simulate → resolve_workforce_baseline → simulate_workforce → 선택적 손익 연결 → calculateWorkforce의 기준 대조 → workforceDecisionMarkup`이다. 자연어는 flat `settings.requiredAnnualManMonths / settings.maxAdditionalCostWon`으로 지정하며 null은 해당 조건 해제다. 화면의 한도 문자열은 공통 금액 단위를 사용하고 API 직전에 원 문자열로 바꾼다. 연도나 `profitTarget`이 실제로 달라지면 이전 범위의 조건을 비우며 같은 변경에서 명시한 새 조건만 적용한다. 같은 연도의 기준월만 바뀌면 연간 조건은 유지한다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `goal_agent/workforce.py _budget_cost / _normalized_constraints` | 원 단위 한도 또는 조건 객체 → Decimal 한도/지정 조건만 정규화한 객체. `_integer`로 총 필요 M/M 범위를 검사하고 `_decimal_text`로 한도 표현을 정리한다. bool·알 수 없는 키·API의 null/빈 문자열·음수·범위·정밀도 오류는 ValueError. 입력 변경·추정·외부 접근 없음. |
| `goal_agent/workforce.py _scenario_decision` | 연간 총 M/M·기준 대비 순증 비용·정규화 조건 → 전체 status, capacity(MET/SHORTFALL/NOT_SET), budget(WITHIN/EXCEEDED/NOT_SET). 부족·초과·여유는 0 이상, 미설정 항목은 null로 반환한다. 정규화 입력 전제에서 예외·외부 부작용 없음. |
| `goal_agent/workforce.py _normalized_inputs / _scenario_result / simulate_workforce` | 수동 계산 입력과 선택적 constraints → 조건 검증 → 정밀도 80 Decimal 월별 인원·비용·원인·적용 조건 → 월합계 기반 연간 원인·판단. 기존 월초 입퇴사·전체 인상률·원 단위 ROUND_HALF_UP 계산을 보존하며 `_scenario_decision`을 호출한다. 입력 오류·기존 인원 초과 퇴직·월 인원 상한 위반은 ValueError. 파일·모델·ERP·인사 데이터 변경 없음. |
| `goal_agent/workforce_baseline.py resolve_workforce_baseline`의 조건 전달 | 목업 기준 참조·시나리오·선택적 constraints → 기존 기준 식별 검증 뒤 독립 복사한 조건을 순수 계산 입력에 전달한다. 목업 행의 인원·단가는 서버가 선택하며 한도 지정으로 목업을 수정하지 않는다. 기존 ValueError/BusinessError 계약 유지, 승인된 고정 JSON 읽기 외 부작용 없음. |
| `goal_agent/workforce_chat.py _draft_constraints / validate_workforce_context` | 화면의 표시 단위 조건 문자열·선택적 selectedMonth → 빈 값과 지정값을 구분한 문맥. 필요 M/M 문자열·한도 문자/길이·0~12의 보기 월을 검증하며 0월은 연간이다. 계산 결과/임의 필드·잘못된 값은 ValueError. 금액 환산·필요량 추정·외부 접근 없음. |
| `goal_agent/workforce_chat.py _settings_patch / prepare_workforce_preview / workforce_preview_facts` | 명시한 필요량·원 한도 또는 null·drivers/decision focus·선택적 보기 월 → revision에 묶인 변경 계약과 typed facts. 필요량은 MAN_MONTH, 한도는 WON, 1~12 보기 월은 MONTH이며 해제/null은 수치 근거를 만들지 않는다. 잘못된 필드·타입·범위는 ValueError. 기존 총인건비 환산의 목업 읽기 외 시뮬레이션·ERP 쓰기 없음. |
| `goal_agent/graph.py Agent.update_workforce_preview / model_node / execute`의 운영 조건 | 검증된 화면 문맥 → 확장된 도구 스키마의 flat 설정·focus·selectedMonth 적용. 보기 전환은 autoCalculate=false, 조건 변경은 실제 지정값만 전달하도록 안내한다. 선택 보기 월과 ERP 기준월을 구분하고 총 필요 M/M/순증 한도의 의미를 고정한다. 기존 분석 관찰 외 업무 수치·승인·파일 생성 없음. |
| `web/workforce-money.js moneyMicros / boundedBudget / parseWorkforceBudget / formatWorkforceBudget` | 공통 한국 금액 문법·won/manwon/eok 단위 또는 원 문자열 → BigInt 마이크로 원 검증 후 정확한 예산 문자열. 0과 10의 18승 원까지 허용하며 단가용 양수·1조 원 한도와 분리한다. 문법·단위·정밀도·범위 오류는 Error. 반올림·업무 계산·외부 부작용 없음. |
| `web/workforce-money.js parseWorkforceMoney`의 공통 파싱 | 단가 입력 → `moneyMicros → boundedMoney → decimalText`. 한국 단위 우선·원 소수 여섯 자리·양수/1조 원 규칙은 유지한다. 입력 오류는 Error, 반환 외 부작용 없음. |
| `web/workforce-state.js requiredAnnualManMonths / workforceConstraints / workforcePayload` | 화면 조건 → 0~12,000,000 정수와 `parseWorkforceBudget`의 원 문자열 → 지정한 조건만 API payload에 포함. 전부 빈 경우 constraints 자체를 생략하고 실제 0은 보존한다. 잘못된 값과 기존 필수 입력 누락은 Error. 결과 금액·판단 계산 없음. |
| `web/workforce-state.js changeMoneyUnit / presetWorkforceDraft / updateWorkforceField` | 단위·새 시나리오·일반 입력 변경 → 기존 기준과 채용 단가 및 예산을 함께 검증 후 원자적으로 단위 변환, 또는 조건 보존/갱신. 실제 연도/대상 변경은 조건을 삭제한다. 변환 오류는 Error이며 일부 금액만 바뀌지 않는다. 초안 변경 외 조회·계산 없음. |
| `web/workforce-state.js createWorkforceEditor / applyWorkforceInlineField / applyWorkforcePatch`의 criteria | 필요량/한도 직접 입력 또는 서버 flat 설정 → criteria 스냅샷·검증된 새 초안. 공란/명시적 null은 해제하고 기준 조건만 바꾸면 목업 모드를 유지한다. 범위가 바뀌면 이전 조건 제거 후 같은 patch의 명시 조건만 반영한다. 오류는 Error로 원본 보존, 금액 단위 환산 외 계산·외부 변경 없음. |
| `web/workforce-state.js workforceChatContext`의 선택 기간 | 현재 입력·보기 월 → 독립 복사한 constraints와 0~12 selectedMonth를 포함하는 문맥. 손익·원인·decision 결과 금액을 모델 요청에 넣지 않는다. 조회·계산·상태 변경 없음. |
| `web/app.js applyWorkspaceSelection / calculateWorkforce`의 운영 기준 | 같은 run/revision의 patch → drivers/decision/selectedMonth와 입력 반영 → 조건이 갖춰진 경우 기존 계산 API. 응답의 두 조건 값 및 조건 지정 시 YEAR/연도를 요청과 대조하고 불일치는 결과 대신 오류로 표시한다. 이전 입력/계정/화면의 늦은 응답 폐기와 기존 손익·목업 대조를 유지한다. 순수 계산 호출 외 ERP/인사 쓰기 없음. |
| `web/app.js renderDashboard / focusWorkforcePreview / handleClick`의 보드 | selectedMonth(0 연간, 1~12월)·선택 시나리오·보기 → 같은 결과 재렌더 및 고정 패널 이동. 적용 조건의 scenario ID와 원래 eventIndex를 현재 초안에 대조해 정확한 편집기를 열고 미래 조건/잘못된 대상은 무시한다. 월·시나리오·보기 선택과 편집기 열기는 API 없음. 조건 해제는 `commitWorkforceInlineField(field,'')`로 기존 자동 계산 경로에 연결한다. |
| `web/app.js setBusy / clearAnalysisSession / clearBasisResult`의 보드 상태 | 계산/모델 잠금·초기화 → 기존 폼과 새 month/select-scenario/edit-setting/clear-constraint/chat 버튼의 잠금 동기화, 초기화 시 selectedMonth=0. 완료 시 새 버튼도 재활성화해 연속 원인 편집을 유지한다. 메모리·DOM 외 부작용 없음. |
| `web/workforce-decision-view.js moneyLabel / money / decisionBadge / selectedMonthResult` | 서버 원 문자열·판정 enum·선택 월 → 금액 크기에 맞는 억·만·원 라벨과 정확한 원값 title, 상태 배지, 중복/누락이 없는 월 한 건. 0원은 명시하고 작은 증감을 0으로 바꾸지 않는다. 결측은 대시, 알 수 없는 판정은 확인 필요, 월 누락/중복은 null이다. 표시 외 계산·상태 변경·외부 호출 없음. |
| `web/workforce-decision-view.js checkedBreakdown / workforceWaterfallMarkup` | 여섯 원 문자열 → BigInt 정수 계수로 합계·차이·부호 검증 → 기준/채용/퇴직/조정/총액 SVG와 접근 가능한 원값 표. 원값을 고치거나 합산 결과를 업무 수치로 대체하지 않는다. 잘못된 합계·부호·형식은 확인 안내이며 0은 실제 0으로 표시한다. Number와 누적값은 그래프 좌표에만 사용하고 외부 부작용 없음. |
| `web/workforce-decision-view.js activeConditions` | 같은 서버 입력 또는 유일한 선택월의 activeEvents/activePayAdjustment → 원래 eventIndex가 붙은 조건 편집 버튼. 연간은 입력 조건 전체, 월은 서버 누적 적용 목록만 사용하며 적용 시점을 클라이언트에서 재판정하지 않는다. 누락 자료와 빈 목록을 구분한다. HTML 반환 외 계산·변경 없음. |
| `web/workforce-decision-view.js decisionSummary / decisionTable / workforceDecisionMarkup` | 서버 연간 조건·판정·선택안·선택월·focus·잠금 → 연간 판단 요약/운영안 비교와 선택 기간 워터폴 보드. 월을 바꾸어도 판단은 연간 기준이며 부족·여유·초과·상태를 재계산하지 않는다. 결과가 없으면 설정 진입, 잘못된 시나리오 자료는 확인 안내. HTML 구성 외 조회·수정·실행 없음. |
| `web/workforce-view.js resultMarkup / workforceMarkup` | 새 costBreakdown/decision 결과 → overview/drivers/decision 보드. 새 결과 필드가 없는 기존 overview는 종전 비교 화면을 유지하며 cost/headcount/profit 보기도 보존한다. 상세 설정은 동일 draft를 사용한다. 상태·금액 계산 없음. |
| `web/workforce-chat-view.js inlineEditorMarkup / workforceChatMarkup`의 운영 조건 | criteria 편집 스냅샷·보기 → 필요 M/M와 공통 단위 한도 입력·각 해제 버튼, drivers/decision 키워드. 기준 인원 변경과 달리 criteria 수정은 목업을 직접 입력으로 전환한다는 안내를 붙이지 않는다. 렌더 외 API·자동 전송·계산 없음. |
| `web/app-workspace.test.js decisionSimulationResult / constrainedSimulationResult / clickWorkforceBoard` | 입력 없음/명시 조건·응답/동작 속성·선택값 → 새 원인·판단 합성 DTO, 요청과 대조할 조건 메타데이터, 실제 등록 핸들러를 통한 보드 버튼 클릭. 없는 버튼은 AssertionError. 합성 메모리·DOM·요청 기록 외 파일·실제 API·브라우저 접근 없음. |
| `web/workforce-decision-view.test.js decisionFixture` | 입력 없음 → 워터폴·연간 판단·월별 적용 조건을 가진 합성 서버 결과. 반환 자료만 만들며 실제 비용·판정·외부 자료 조회·파일 생성 없음. 표시 검증은 절감/인상/0·결측/중복 월·잘못된 합계와 서로 다른 선택 기간을 구분한다. |
| `goal-agent/tests/test_workforce_decision.py WorkforceDecisionTests / WorkforceDecisionApiTests` | 합성 시나리오·조건과 메모리 인증 API → 월 반올림 분해·연간 합계·누적 조건·큰 금액/인하·미설정·판정 조합·0원 한도/절감·입력 경계 및 수동/목업 계산 계약 검증. 실패는 AssertionError, 합성 입력·테스트 메모리·읽기 전용 목업 기준 외 업무 데이터/파일 변경 없음. |

메모리 앱 통합 47개는 기존 39개와 신규 8개를 포함한다. 신규 검증은 직접 필요량/한도의 정확한 원 단위·0·미설정·해제, 목업 기준 보존, 공통 단위 변경, 자연어 후속 문맥과 선택월, invalid/busy/stale 보호, 월·시나리오의 무호출 전환, 원래 이벤트 순번에 맞는 원인 편집, 응답 조건·연도·기간 불일치 차단, 범위 변경 초기화다. 자동 계산 후 새 원인 버튼의 잠금 해제까지 실제 이벤트로 검증했으며 이 기록은 브라우저 배치나 실제 업무 API의 금액 대조를 의미하지 않는다.

### 선택형 시나리오와 보고서 작업 공간 (2026-12-04)

카드 선택과 숫자 칩은 `composerEditor`의 편집 스냅샷만 바꾸며, `조건 적용하고 비교`에서 선택한 조건을 검증해 공유 초안에 적용한다. 채용·퇴직 방향은 같은 구분의 기존 항목을 고치거나 새 항목을 추가하고, 급여 조정은 해당 안의 비율·시점만 변경한다. 변경 없음은 사용자가 명시적으로 선택한 안의 입퇴사와 인건비 조정을 함께 비운다. 다른 운영안·목업 기준·조직·연간 판단 조건을 보존하며 비어 있는 입력 자리를 실제 0명 가정으로 바꾸지 않는다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `web/workforce-state.js emptyWorkforceEvent` | 입퇴사 초안 → 인원·월·별도 단가가 모두 비어 있는 입력 자리인지 여부. 일부 입력된 가정은 빈 자리로 취급하지 않는다. 반환 외 부작용 없음. |
| `web/workforce-state.js createWorkforceComposer` | 전체 초안·hire/exit/pay/keep 방향·선택안/항목 ID → 독립된 대상 식별자와 count/month/ratePercent 스냅샷. 같은 구분의 첫 기존 항목 또는 완전히 빈 입력 자리를 선택하고 없는 값은 공란으로 둔다. 없는 대상·구분 불일치는 Error, 입력·결과·네트워크 변경 없음. |
| `web/workforce-state.js applyWorkforceComposer` | 현재 초안·편집 스냅샷 → 검증한 새 초안. 1~1,000,000명·1~12월과 기존 비율 검증을 적용하고, 선택한 채용 항목의 별도 단가를 보존한다. keep은 해당 안의 입퇴사/조정 제거, pay는 조정만 적용하며 완전히 빈 입력 자리만 제거한다. 대상·형식·한도 오류는 Error로 원본을 보존하며 계산·외부 쓰기 없음. |
| `web/workforce-view.js initialWorkforceDraft / workforceMarkup`의 선택형 진입 | 자연어에서 명시한 비교안 또는 생략 → 명시한 안은 유지하고 숫자 없는 기본 진입은 한 운영안의 공란 조건으로 시작한다. 현재 기준·변경 조건·비교 결과 순서로 렌더하고 상세 행 편집은 보조 details에 둔다. 서버 결과가 없으면 빈 보고서 프레임과 결과 탐색을 표시하지 않는다. 초기 인원·적용월을 추정하지 않고 외부 부작용 없음. |
| `web/app.js renderWorkforceComposer / selectWorkforceComposer` | 현재 초안·작업 방향·선택안/항목 → `createWorkforceComposer`에 현재 revision을 붙이고 스튜디오만 다시 표시한다. 선택 오류는 편집 오류로 처리하며 기존 보고서·공유 초안·대화 기록을 유지한다. busy/run/다른 화면에서는 선택하지 않고 DOM·선택 메모리 외 API 없음. |
| `web/app.js commitWorkforceComposer` | 현재 revision의 편집 스냅샷 → `applyWorkforceComposer` → 같은 입력·기존 결과면 편집 접기, 변경이면 공유 초안·결과 revision 갱신 → `workforcePayload / workforceProfitRequest` 확인 → 조건 완성 시 `perform(calculateWorkforce)`. 오래된 편집·선택 값 오류는 초안/결과를 보존한다. 다른 필수 조건이 부족하면 적용한 초안과 안내를 표시하고 계산하지 않는다. 모델 호출·ERP 쓰기·파일 저장 없음. |
| `web/app.js handleClick / handleInput / handleChange / handleKeydown`의 스튜디오 | 보고서의 변경 버튼·방향/숫자 칩·조건 입력·항목 선택 → 편집 영역 펼침, 값 스냅샷 갱신 또는 명시 적용. 카드/칩/일반 입력은 계산하지 않으며 입력 중 보고서 DOM을 유지한다. 채용 연간 단가·일회성 비용도 input에서 스냅샷에 반영해 blur 없는 Enter가 최신 값을 사용한다. 미반영 조건이 있으면 버튼과 select의 시나리오 전환을 거부하고 선택값·입력을 보존한다. 명시적 취소 뒤 전환할 수 있으며 busy/run 중 재입력과 IME/Shift+Enter 적용을 막는다. |
| `web/app.js setBusy / invalidateWorkforceResult / clearAnalysisSession`의 스튜디오 | 처리 상태 또는 초안/세션 무효화 → 스튜디오 잠금 재렌더, 방향 choose·편집 null·펼침 false 초기화. 계산 완료 뒤 다시 편집할 수 있고 이전 revision의 편집을 새 초안에 재사용하지 않는다. 메모리·DOM 외 부작용 없음. |
| `web/workforce-scenario-view.js directionIcon / conditionValue / currentConditions` | 허용 방향·저장된 조건 → 장식용 선 아이콘과 단위가 표시된 현재 조건 칩. 빈값은 미정, 이벤트가 없으면 현행 유지로 구분한다. 스냅샷을 저장된 조건으로 표시하거나 비용을 계산하지 않는다. 반환 HTML 외 부작용 없음. |
| `web/workforce-scenario-view.js eventChoice / valueChoices / monthField` | 같은 안의 기존 이벤트·선택 필드/값·잠금 → 같은 구분/빈 자리만 고를 수 있는 선택기, 명시적 숫자 칩과 미선택 월 컨트롤. 두 개 미만 후보는 범위 설명만 표시한다. 인원·월 기본값을 채우거나 다른 이벤트를 대신 고르지 않는다. HTML 반환 외 계산·변경 없음. |
| `web/workforce-scenario-view.js compositionPanel / workforceScenarioStudioMarkup` | 초안·선택안/항목·방향·스냅샷·잠금 → 운영안과 채용/퇴직/급여 조정/변경 없음 선택, 필수 인원/월/비율 입력, 숫자 칩, 접힌 선택 비용과 명시 적용 버튼. 인원/조정률 또는 적용월이 비었으면 필요한 입력을 안내하고 적용 버튼을 잠근다. 스냅샷은 같은 선택안일 때만 편집값으로 표시하고 다른 문맥이면 잠근다. 조건·ID·이름은 이스케이프하며 데이터 저장·API·가정 계산 없음. |
| `web/workforce-decision-view.js annualUnitCost / reportHeader / reportScenarioSummary / workforceDecisionMarkup`의 보고서 | 계산 결과 또는 사전 확인한 reportContext → 연도·범위·기준 인원·인당 연간 단가·목업/직접 입력·손익 확정월 출처와 선택안의 실제 입력 조건. 채용에 별도 단가를 사용하면 그대로 표시한다. 계산 근거는 정규화 입력에서 읽고, 빈 값이나 유효하지 않은 단가는 확인 필요로 표시한다. 예외·부작용·금액 추정 없음. |
| `web/app-workspace.test.js enterComposerField / chooseComposer` | 실제 메모리 렌더 필드·방향/값 칩 → 등록된 input/click 핸들러 호출. 선택 단계의 초안·기존 보고서·API 무변경을 검증한다. 없는 요소는 AssertionError, 메모리 이벤트 외 파일·브라우저·실제 업무 호출 없음. |
| `web/app-workspace.test.js finishWorkspaceRun`의 선택형 진입 | 선택적으로 명시한 자연어 비교안 → 실제 완료 폴링으로 인력 작업 공간 진입. 빈 비교안 배열은 기본 한 운영안의 미선택 상태를 유지하며, 명시된 두 비교안 fixture는 그대로 검증한다. 합성 인증·응답·DOM 메모리 외 외부 부작용 없음. |
| `web/app-workspace.test.js MemoryElement.innerHTML / MemoryDocument.parse / harness`의 부분 렌더 | 실제 HTML과 렌더 모듈 → 중첩 부모 관계와 open 속성을 가진 메모리 요소. 부분 innerHTML 교체 때 기존 하위 요소까지 제거해 교체 전 버튼을 현재 화면처럼 읽지 않는다. 새 스튜디오 표시 함수도 실제 모듈로 vm에 주입한다. 레이아웃·브라우저를 모사하지 않으며 메모리 외 부작용 없음. |
| `web/workforce-scenario-view.test.js studioDraft` | 입력 없음 → 여러 입퇴사·인건비 조정이 있는 합성 편집 초안. 카드 선택/선택안/현재 조건·빈값·0%·잠금·문자 이스케이프 검증용이며 계산·업무 API·파일 생성 없음. |

선택형 연결 후 통합 55개(기존 47개·신규 8개)가 통과했다. 숫자 없는 채팅 진입에서 목업 기준을 조회한 뒤 한 운영안만 골라 첫 계산을 완료하는 흐름, 선택 단계의 무계산·무변경, 직접 입력 확정 시 입력칸/적용 버튼 DOM 보존, 적용 요청의 정확한 이벤트/단가/범위/조건, 새 퇴직 추가와 현행 유지, 잘못된 값과 0% 구분, 시나리오 전환 시 미적용 값 폐기, 처리 중 잠금·늦은 응답 폐기, 다음 자연어 문맥과 오래된 스냅샷 거절·로그아웃 초기화를 확인했다. 실제 레이아웃 확인이나 업무 API의 수치 대조를 뜻하지 않으며 브라우저·파일 산출물을 사용하지 않았다.

### 전사 손익 홈의 관계 탐색 (2026-12-04)

전사 홈은 월별 영업이익 표·차트를 중심으로 조직, 계획 차이, 수락 소명과 인력 가정의 연결을 선택한다. 기존 월별 조회·손익 집계·소명 원문·인력 계산 API를 그대로 사용하며 새 지식 그래프나 원인 추론 결과를 생성하지 않는다. 관계선은 화면의 탐색 경로와 자료의 연결을 나타내고 인력은 별도 가정으로 구분한다. 기본 홈은 관계도만 표시하고, 전사 선택 후 월별 차트 또는 다른 관계 선택 후 해당 상세만 펼친다. 오른쪽 대화는 같은 확정본·선택 조직의 문맥을 유지한다.

인력 계산 뒤 명시적으로 선택하는 `영업이익에서 보기`는 기존 결과 오버레이를 유지한다. 처음 진입하거나 결과 표시를 닫으면 관계형 홈으로 돌아온다. 홈의 조직 선택은 인력 시뮬레이션의 연도·손익 대상을 연결하지만, 자연어 수정에서 연도 또는 손익 대상을 명시했다면 그 조건을 우선한다.

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `web/dashboard-view.js dashboardMarkup / matchingSnapshot`의 전사 홈 | 화면 모드·현재 확정본·대시보드/월별 응답·선택 관계/조직 → company만 `pnlHomeMarkup`으로 표시한다. 대시보드 snapshot은 현재 ID·연도·기준월이 모두 같은 경우만 전달하며 월별 타임라인의 기존 출처 검증은 그대로 유지한다. 기존 control/organizations/explanations 렌더 경로는 보존한다. HTML 반환 외 조회·계산·순위 변경 없음. |
| `web/pnl-home-view.js currentMonthly / matchingPlan / organizationRows` | 선택 기준·응답·조회 상태 → 같은 확정본의 월간 자료, 같은 연도·월의 AVAILABLE/PARTIAL 계획 여부, 중복 없는 유효 조직 행. 조직은 서버 순서를 유지하며 조건 불일치 시 자료 없음으로 처리한다. 반환 외 재조회·집계·원본 변경 없음. |
| `web/pnl-home-view.js relationIcon / amount / count` | 허용 아이콘·원금액·조회 건수 → 장식 SVG, 요약 단위와 정확한 원값, 비음수 정수 건수. 잘못된 금액은 대시, 없는 건수는 미확인으로 표시한다. 금액 차이·비율·새로운 소명 건수를 계산하지 않고 HTML·문자열 반환 외 부작용 없음. |
| `web/pnl-home-view.js mapBasis / relationBranch / relationMap` | 선택 확정본·같은 월 자료·서버 조직 행·역할·잠금 → 기준월과 확정본, 중앙 전사 영업이익, 조직 목록과 업무 노드. 중앙 금액은 기존 요약과 정확한 원값을 보존하고 단위를 작게 표시한다. 계획 기간 검증과 완전한 전사 순위를 통과한 경우에만 서버의 최대 미달 조직을 표시한다. 인력은 점선으로 표시하고 경영진에게는 요청 노드와 연결선을 생략한다. 마크업 작성 외 화면 선택·계산·조회·모델 실행 없음. |
| `web/pnl-home-view.js selectedOrganization / organizationTable` | 현재 월 조직 행·동일 월 계획 여부·선택 조직·잠금 → 계획·실적·서버 차액과 조직 선택 표. 계획 기간이 다르면 계획·차액은 미제공으로 표시하고 실적은 유지한다. 선택 조직에 차액이 없을 때 전사 차액을 표시하지 않는다. 조직 식별자·이름·금액은 이스케이프하며 원본 순위·수치·정렬을 변경하지 않는다. |
| `web/pnl-home-view.js acceptedCases` | 유효 조직·현재 기준월·선택 조직 → 같은 연도/월·ACTUAL_VS_PLAN·ACCEPTED 항목만 조직과 함께 반환. 조회 가능한 조직의 검증된 전체 원문을 사용하되 표시 원문 수와 원천 수락 건수는 구분한다. 조회 불가 상태·잘못된 ID를 제외하며 원문 조회·추정·메모리 입력 변경 없음. |
| `web/pnl-home-view.js relationPanel` | 관계·현재 월 자료·선택 조직·잠금 → 선택 관계만 펼친 상세 패널. 조직 표, 서버 rank 1 미달액, 건수 제한 없는 수락 원문 카드, 인력 가정 진입을 구분한다. 관련 소명은 조직·차이 비교표 앞에 기본 노출하고 원천/표시 건수·부분 연결/조회 불가를 구분한다. 미완료 순위는 비교 가능한 조직 범위로 표시하고 없는 선택 조직·계획·소명은 상태로 표시한다. 새 순위·원인·예측을 계산하거나 실행하지 않는다. |
| `web/pnl-home-view.js pnlHomeMarkup` | 월간/월별 응답과 각 조회 상태·선택 관계/조직 → `currentMonthly / organizationRows / relationMap / monthlyTimelineMarkup / relationPanel`을 조합한 홈 HTML. expanded=false의 기본 홈은 관계도만, true는 전사 월별 차트 또는 선택 상세만 표시한다. 기존 출처 검증과 금액을 재사용한다. 표시 외 네트워크·계산·업무 실행 없음. |
| `web/app.js currentPnlHomeSnapshot / pnlHomeQuestion` | 현재 선택 기준과 조회 완료 자료·허용 관계·선택 조직 → 같은 ID/연도/월의 월간 snapshot 또는 null, 그 범위를 명시한 후속 질문 제목·본문. 잘못된 기준·조회 상태·조직 배열이면 재사용하지 않고 금액·원인·예측을 생성하지 않는다. 반환 외 부작용 없음. |
| `web/app.js selectPnlHome` | 관계·선택 조직 ID·입력 초점 여부 → 현재 자료의 조직을 확인한 뒤 상세 패널과 대화 문맥을 함께 갱신하고 반영 여부 반환. busy/run/다른 화면/없어진 조직이면 변경하지 않는다. 입력창을 변경하지 않고 선택 문맥만 갱신하며 소명 원문 요청을 취소한다. 메모리·DOM 외 모델 호출이나 업무 실행 없음. |
| `web/app.js openWorkspace / applyWorkspaceSelection`의 홈 문맥 | 기존 화면·preserveWorkforceScope 옵션·자연어 수정 조건 → 범위가 생략된 자연어 조건에는 현재 홈의 연도/조직을 effectivePatch로 합쳐 `applyWorkforcePatch`에서 한 번 검증·반영한다. 자연어에서 year/profitTarget을 명시하면 홈 값으로 덮어쓰지 않는다. 변경 초안은 한 번만 무효화하고 화면 전환에서 같은 범위를 다시 적용하지 않아 완료 실행의 revision을 유지한다. 기존 목업 기준 조회와 명시한 autoCalculate 경로를 사용하며 외부 쓰기 없음. |
| `web/app.js handleClick / renderDashboard / showWorkspace`의 홈 연결 | 관계/조직/질문/상세 버튼과 현재 화면 → `selectPnlHome`·기존 업무 화면·같은 조직 대화로 연결한다. 관계 선택은 문맥만 갱신하고 명시적 분석 버튼은 같은 문맥으로 모델 조회를 바로 실행한다. company 렌더에 relation/organizationId를 전달하고 오른쪽 대화는 같은 기준과 선택 내용을 표시한다. |
| `web/app.js setWorkspaceSurface(surface, focus = false)` | dashboard/chat과 선택적 초점 → workspace.surface·body의 data-workspace-surface·보기 버튼 aria-pressed를 갱신하고 반영 여부 반환. 잘못된 보기는 거절한다. CSS는 1000px 이하에서 선택 영역을 표시한다. 넓은 화면은 관계도에서 대화를 펼치거나 상세에 진입하면 두 영역을 표시한다. 직접 전환은 처리 중에도 허용하며 HTTP·DOM 재생성·입력/초안/기준 변경 없음. focus가 true면 해당 입력 또는 대시보드에 초점을 옮기고 필요한 만큼 스크롤한다. |
| `web/app.js handleClick / openWorkspace / selectTimelineMonth / openDashboardChat / selectPnlHome`의 보기 연결 | 수동 보기 버튼·화면 도구·월 선택·질문/소명 버튼 → setWorkspaceSurface를 호출한다. 관계 탐색은 현재 대시보드, 질문/소명은 대화, 월·상세·도구의 화면 열기는 대시보드로 연결한다. 조직 선택은 상세의 해당 버튼이나 상세 영역으로 초점을 옮긴다. 기준 변경은 현재 보기를 유지하고 세션 초기화는 관계도로 돌아간다. 보기 전환은 기존 대화·입력·시나리오·조회 DOM을 폐기하지 않는다. |
| `web/app.js setBusy / clearBasisResult / clearAnalysisSession`과 닫기의 홈 상태 | 처리 상태·확정본 변경·세션 초기화·문맥 닫기 → 관계 버튼 잠금 또는 기본 company/빈 조직 선택으로 초기화한다. 기준이 바뀐 이전 조직과 소명을 다음 질문에 재사용하지 않는다. 메모리·DOM 갱신 외 부작용 없음. |
| `web/app.js selectTimelineMonth / loadDashboard`의 홈 문맥 | 같은 월 또는 다른 월 셀·조회 응답 → 선택 월 상세를 검증하고 전사 셀이면 조직 선택을 해제한다. 같은 확정본 재조회에서도 홈 기준/조직이 없어지거나 선택 소명의 수락 상태·연월·비교가 바뀌면 관계와 추천 질문을 초기화하고 진행 중 원문 요청을 취소한다. 직접 작성한 입력은 보존한다. 기존 읽기 전용 HTTP·메모리·DOM 외 업무 쓰기 없음. |
| `web/dashboard-view.test.js fixture`와 홈 연결 검증 | 같은 월의 합성 전사·조직·소명·월별 DTO → 기본 차트/관계 노드와 선택한 조직·계획차이 원값, 수락 소명의 같은 조직/월/비교 범위, 기준 불일치 차단과 인력 가정 진입을 검증한다. AssertionError 외 외부 호출·실제 자료 조회·파일 생성 없음. |
| `web/pnl-home-view.test.js fixture` | 입력 없음 → 월·조직·계획·수락 상태를 독립적으로 바꿀 수 있는 메모리 합성 응답. 같은 월 계획, 서버 순서, 소명 범위, 결측·명시 0·소수 원값·중복 조직·문자 이스케이프·상태/잠금 방어를 검증한다. 실패는 AssertionError이며 실제 자료·HTTP·브라우저·파일 생성 없음. |
| `web/app-workspace.test.js pnlHomeFixture / preparePnlHome / clickPnlHome` | 합성 10월/9월 확정본·조직 7 수락 소명/조직 8 소명 없음·메모리 앱·버튼 속성 → 같은 기준의 실제 렌더 상태를 준비하고 등록된 클릭 핸들러를 호출한다. 준비 과정은 API를 호출하지 않으며 없는 버튼은 AssertionError다. DOM·합성 요청 기록 외 실제 업무 자료·브라우저·파일 생성 없음. |

대시보드 렌더 검증 9개가 통과했다. 기본 홈의 상세 숨김, 관계별 필요한 정보만 표시, 월간·연간 값 분리, 선택 조직의 같은 월 수락 소명, 확정본 불일치 차단과 기존 조직/소명/전체 관제 경로 보존을 메모리 HTML로 확인했다. 이 기록은 브라우저 배치 검토나 실제 업무 API 금액 대조를 의미하지 않는다.

홈 렌더 자체 검증 12개와 앱 통합 검증 71개(기존 55개·신규 16개)를 포함해 웹 전체 279개가 통과했다. 통합 검증은 관계 선택의 무호출, 실제 질문 제출과 선택 조직 문맥, 소명 있음/없음, 인력 연결과 자연어 범위 우선, 같은 실행에서 범위·시나리오·새 운영 기준 동시 변경, 같은 월 재선택, 같은 확정본 재조회에서의 조직 소실·소명 수락/기간 변경·진행 중 원문 폐기, 직접 질문 보존, 적용 예정 연도의 목업 조회를 포함한다. 관계 상세는 연결 맵 바로 아래에 나타나며 차트는 유지된다. 실제 앱 이벤트·렌더러와 메모리 DTO·HTTP 대역으로 검증했고 컴퓨터 유즈·산출물·업무 데이터 변경은 사용하지 않았다.

### 공간형 홈의 모션·질문 진입 (2026-12-04)

| 함수·정의 파일 | 입력 → 호출·반환·제약 |
| --- | --- |
| `web/pnl-scene-motion.js installPnlSceneMotion / emptyDispose` | 문서·창(기본 현재 환경) → 필요한 DOM·미디어·rAF API를 확인하고 위임 리스너를 설치한 뒤 정리 함수 반환. 지원하지 않으면 부작용 없는 빈 함수 반환. import 자체에는 부작용이 없으며 앱 시작에서 한 번 호출한다. HTTP·파일·저장소·업무 상태 접근 없음. |
| `canRun / syncMotionState / onEnvironmentChange` | 모션 감소·정밀 포인터·탭 노출 → body의 running/paused. 환경 변경 시 예약한 프레임과 포인터 CSS 변수를 정리한다. |
| `findScene / onPointerMove / paintFrame / onPointerOut / resetScene` | 연결된 공간 장면·마우스 좌표 → 최대 하나의 rAF에서 영역을 한 번 읽어 --scene-x/y(±4deg)와 --scene-glow-x/y(20~80%)를 쓴다. 터치·잘못된 좌표/영역·분리된 DOM은 적용하지 않는다. 장면 이탈·정지 시 예약과 CSS 변수를 지운다. 숫자와 입력은 수정하지 않는다. |
| `changeMediaSubscription / dispose` | MediaQueryList·설치 여부, 또는 정리 호출 → 최신/구형 Safari 미디어 리스너 등록·해제와 문서 리스너·rAF·CSS 정리. dispose 중복 호출은 무효이며 업무 UI는 보존한다. |
| `web/app.js renderIntentWorkspace`의 첫 질문 | 현재 대화·화면·선택 문맥·자료 준비 여부 → 빈 홈 대화에만 빠른 질문을 표시하고 기준이 준비된 때 활성화한다. 질문은 기존 data-pnl-ask/selectPnlHome 경로를 사용하며 직접 작성한 질문·선택 조직을 보존한다. 클릭만으로 모델이나 API를 호출하지 않는다. |
| `web/pnl-scene-motion.test.js fixture / media / createScene` | 합성 접근성·포인터 조건·영역 → 메모리 문서/미디어/rAF/장면 대역. 6개 검증에서 예약 수·범위·연결 해제·정지·정리와 CSS 쓰기만 관찰한다. 브라우저·네트워크·타이머·파일 생성 없음. |

공간형 보완 뒤 웹 290개가 통과했다. 홈 렌더 13개는 실제 숫자·키보드 버튼·장식의 분리를 포함하고 앱 동선 75개는 기존 조회/입력/반응형 전환을 유지한다. CSS 구문·색 대비·실행 중 모듈 제공을 별도 확인했으며 브라우저 렌더 검증을 수행한 것으로 기록하지 않는다.

### 전사 관계도와 업무 요청 실행 (2026-12-04)

기존 읽기 전용 모델과 별개로 사용자가 확인한 소명·재제출 요청만 실행한다. `Data/`, 공용 플랫폼 frontend/backend는 변경하지 않는다. 관계도는 실제 같은 월 조직 구성과 업무 탐색 경로이며 지식 그래프 추론이 아니다.

| 함수·파일 | 입력·반환·호출·부작용과 제약 |
| --- | --- |
| `web/pnl-home-view.js relationMap / relationPanel / pnlHomeMarkup`, `dashboard-view.js dashboardMarkup` | expanded(기본 false), 선택 관계·조직·같은 기준 응답 → 그래프만 또는 선택 상세 HTML. 서버 조직 순서와 금액 유지. 실제 조직 노드와 업무 요청 허브를 연결하며 workflow 상세에 pnlWorkflowSlot 제공. 상세 복귀는 data-pnl-overview. 조회·집계 없음. |
| `web/app.js openPnlOverview / renderDashboard / setWorkspaceSurface` | 현재 상태 → 초기 관계도·상세/대화 표시. 복귀 시 상세·요청 문맥만 무효화하고 직접 질문·대화 기록 유지. 첫 화면은 전체 폭 그래프, 대화 열기 또는 상세 선택 후 오른쪽 대화 표시; 좁은 화면은 탭 전환. DOM·메모리만 변경. |
| `web/app.js workflowScope / invalidateWorkflow` | 로그인·현재 기준 snapshot·선택 조직 → actor/year/master/org 키 또는 null. 무효화는 조회 abort·revision 증가·초안/미리보기 초기화. 전송 중 원서버 작업 취소를 주장하지 않는다. |
| `web/app.js renderWorkflow / loadWorkflow` | 현재 범위·refresh → workflowMarkup 및 GET context. basis ID/연도/월/조직을 대조하며 늦은 응답 폐기. 조회 오류·NO_PENDING·READ_ONLY를 구분하고 원천 변경 없음. |
| `web/app.js handleWorkflowChange / handleWorkflowClick` | 실제 입력/버튼 → 조직 조회, 초안 필드·항목 선택, 미리보기·명시적 실행·상태조회 분기. 사용자 입력은 slot 전체 재렌더 없이 보존한다. 미리보기 이후 원문은 수정 버튼에서만 바꾼다. |
| `web/app.js previewWorkflow / executeWorkflow / checkWorkflow` | 검증 초안 또는 현재 previewId → 서버 미리보기/최종 실행/상태 조회. 실행은 {confirm:true}만 전송, 원문은 서버 보관본 사용. 중복 클릭 잠금, 다른 조직·기준의 늦은 응답 폐기, 불확실한 결과는 GET 상태만 재확인. 오류는 해당 슬롯에 표시. |
| `web/app.js openWorkspace / applyWorkspaceSelection`, `web/workforce-state.js currentWorkspaceSelection`, `server/goal_agent/graph.py Agent.open_workspace / TOOL_SCHEMAS` | workflow 화면 선택을 허용. 모델은 사용자 요청으로 같은 월·조직의 검토 화면만 열고, 항목·사유·기한 입력이나 최종 전송을 대신하지 않는다. 업무 쓰기 도구를 추가하지 않는다. |
| `web/app-workspace.test.js workflowFixture / openWorkflowFixture / fillWorkflowFixture` | 합성 응답과 메모리 DOM → 실제 그래프·입력·미리보기·전송 버튼 검증. 네트워크·파일 산출물·실업무 전송 없음. |

| `web/workflow-view.js validId / validBasis / sameBasis / validDate / displayTime` | 문자열 ID 정밀도, 기준 ID·연월, 실제 달력 날짜 검사. 출력 기한은 한국 시각. 잘못된 값은 false/미확인. 원천·DOM 변경 없음. |
| `web/workflow-view.js submissions / reviewItems / canRequestItem / canPrepare` | 응답 목록과 조치 → 중복 없는 ID 목록·NEEDS_REVIEW/SELECTED 항목·READY/PLANNER/PENDING/capability 여부. 서버 순서 유지, 계산·조회 없음. |
| `web/workflow-view.js initialWorkflowDraft / workflowPreviewPayload` | context/선택 조치 → 항목을 자동 선택하지 않은 빈 초안; 초안 → payload 또는 오류. 소명은 항목·메시지·기한 필수, 재제출은 사유 필수. 기한을 해당 날짜 23:59:59+09:00으로 보내며 서버가 미래 여부 재검증. |
| `web/workflow-view.js actionIcon / panelHeading / itemChoices / requestForm / matchingPreview / requestPreview / submissionList / workflowMarkup` | 현재 기준·조직·제출본과 초안/미리보기/결과 → 안전하게 이스케이프한 HTML. 같은 대상 미리보기만 최종 버튼 표시. COMPLETED 일치 결과만 성공, UNKNOWN/EXECUTING은 상태 조회만 제공. submissionList는 NO_PENDING/READ_ONLY에서 실제 제출본명·기간·수합 요청·상태를 표시한다. API·DOM 변경 없는 순수 함수. |
| `server/goal_agent/workflow.py PreparedAction / WorkflowClient.__init__ / request` | frozen 명령에 actor/scope/만료/공개 JSON/실행 JSON/fingerprint/중복키 보관. 기존 BusinessClient token/transport로 제한 GET 및 REQUEST_EXPLANATION/REJECT POST만 허용. 응답 크기 제한·리다이렉트 금지·자동 재시도 없음. |
| `server/goal_agent/workflow.py WorkflowClient.context / _review_rows / public_context` | 기준/org/role → 확정본 조직 검증 → 같은 월 MONTHLY_ACTUAL 요청 → 최신 제출본 → ACTUAL 기준월 검토 항목. 다른 기간·조직·상태 불일치는 거절/UNAVAILABLE; 승인본은 실행 불가. 토큰은 내부에만 두고 공개 DTO에서 제거. 업무 GET 외 부작용 없음. |
| `server/goal_agent/workflow.py prepare_action / _fingerprint / verify_prepared / verify_action_response` | 현재 맥락·사용자 입력 → 허용 대상·내용·기한 검증 및 10분 불변 명령. actor·scope·대상 상태 토큰 해시 기반 중복키. 실행 전 최신 context와 fingerprint·만료 대조, 실행 후 응답의 항목/탭/REJECTED 상태 대조. 유효하지 않으면 BusinessError. prepare는 메모리·UUID·시간만 사용하며 실제 POST는 adapter.request에 한정. |
| `server/goal_agent/app.py WorkflowPreview / WorkflowExecute / workflow_actor` | 제한 DTO와 confirm:true, 매번 /me 사용자·PLANNER 확인. 잘못된 값/다른 계정·역할은 거절. 모델·브라우저에 upstream 토큰 노출 없음. |
| `server/goal_agent/app.py workflow_context / workflow_preview / workflow_record / workflow_status / workflow_execute` | GET context → 선택범위·최신 자료; POST preview → 세션 PREPARED; GET status → 세션소유 기록; POST execute → 권한·같은 기준·최신 context 재검증 → 제한 POST 1회. 동시 실행 잠금·완료 재조회·UNKNOWN 자동 재전송 금지. 변경/만료는 INVALIDATED. preview/status는 업무 쓰기 없음. |
| `server/goal_agent/app.py dashboard_basis(select=True)` | year/master → 확인된 기준. 선택 상태는 await 전만 기록해 늦은 조회가 새 기준을 되돌리지 않는다. preview 내부는 select=False로 기준을 읽기만 한다. 실행 직전 선택 범위를 재확인. |


### 메인 복귀와 표·차트 집중 보기 (2026-12-04)

| 함수·파일 | 입력·호출·반환·제약 |
| --- | --- |
| `web/app.js openPnlOverview / syncHomeNavigation` | 상단 mainHome 및 상세 data-pnl-overview → 기존 확정본·대화·인력 초안/결과를 유지하고 첫 관계도 복귀. 자동 질문·선택 상세·업무 초안을 해제한다. 전송/상태 확인 중 미리보기가 있거나 전역 실행 중이면 버튼/핸들러 모두 잠금. 읽기 조회는 취소 가능. DOM·메모리만 변경, 추가 조회 없음. |
| `web/app.js renderDashboard / setBusy / renderWorkflow` | 렌더 전 panelFocus.close(false)로 원본 패널 복구, 현재 선택 기준을 확대 헤더에 표시. 상태 변경 시 메인 복귀 잠금 반영. import 후 초기화 시 installPanelFocus 설치. |
| `web/panel-focus.js emptyController / installPanelFocus / connected` | root Document → close(focus=true)/dispose 제어기. native dialog API가 없으면 no-op. 현재 문서·dashboardView 범위만 허용하며 import 시 부작용 없음. |
| `web/panel-focus.js open / close` | 확대 trigger → 중복 없는 data-focus-panel 정확 일치(식별자를 selector에 삽입하지 않음) → 높이 보존 placeholder와 원본 DOM 이동. close는 원위치/포커스 복원, 원본 화면이 교체됐으면 폐기. 금액·선택·조회 값 복제/계산 없음. 실패 시 DOM 복구. |
| `web/panel-focus.js onClick / onCancel / onClose / dispose` | 명시적 확대/닫기/배경·Esc·native close → 동일 복구 경로. 늦은 close 이벤트가 새 패널을 닫지 않게 열린 상태 확인. dispose는 리스너 해제와 DOM 복구. 네트워크·저장 없음. |
| `web/pnl-home-view.js relationPanel`, `web/monthly-timeline.js companyTrend / monthlyTimelineMarkup`, `web/dashboard-view.js controlQueue / dashboardMarkup`, `web/dashboard-charts.js organizationChart / explanationStatus / explanationChart` | 기존 데이터·busy → 읽기 패널 식별자·제목·크게 보기 버튼을 기존 HTML에 추가. 월별 실적/차이/추이/조직표, 홈 관계 상세, 조직 비교·소명 분포/금액/관제 대상. 중첩 패널과 업무/인력 입력 폼은 제외. 기존 값·출처·순위·동작 유지, busy 잠금 유지. |
| `web/panel-focus.test.js fixture / element` | 메모리 DOM으로 원본 노드 보존, 열기/복귀, 키보드/배경, 늦은 close, 실패 복구와 사라진 화면을 검증. 산출물·브라우저·실업무 호출 없음. |

`panel-focus.css`는 native dialog 확대·배경 blur·넓은 표·접근성 초점과 모바일 크기를 제공한다. `pnl-home-view.css`는 노드/연결선·표 행의 호버·선택을 강조한다. 정밀 포인터에서만 호버 이동을 적용한다. `enterprise-workspace.css`의 포인터 깊이 효과는 관계도 고리의 장식 레이어에 적용된다. 모션 감소 설정은 위치 효과와 진입 애니메이션을 해제한다.


### 제목 없는 관계도와 버튼 즉시 조회 (2026-12-04)

| 함수·파일 | 입력·호출·반환·제약 |
| --- | --- |
| `web/pnl-home-view.js pnlHomeMarkup / relationMap / relationPanel` | 기존 기준/관계/자료 → 별도 홈 제목 없이 관계도 상단의 기준월·확정본과 선택 상세를 표시한다. 펼침 상태는 작은 관계 탐색 + 해당 내용만 이어진다. gap은 같은 조직 비교표와 소명, organization 선택은 표 아래 관련 소명을 재사용. |
| `web/pnl-home-view.js explanationCards / relatedExplanations` | acceptedCases로 검증한 목록 또는 row/basis/scope → 전체 수락 원문의 기본 노출 카드 또는 없음/조회 불가/연결 미확인 상태. 같은 월·조직·ACTUAL_VS_PLAN·ACCEPTED만 연결하고 원문 단락·줄바꿈을 보존한다. 원천 건수와 표시 원문 수를 구분하며 항목 차액을 영업이익 전체 원인으로 합산하지 않는다. DOM/HTTP/원본 변경 없음. |
| `web/app.js selectPnlHome / openDashboardChat / pnlHomeQuestion` | 현재 기준의 관계/조직/소명 → 상세·대화 공통 문맥. 입력창 값은 읽거나 채우지 않음. openDashboardChat는 basis ID/연월 및 선택 소명 비교까지 대조하고 bool 반환. 노드/소명 원문 선택 자체는 모델을 실행하지 않는다. |
| `web/app.js contextualQuestion / runContextAction` | 명시적 버튼 질문·동작명 → 현재 조직·소명 식별자를 붙인 실행. 입력 초안을 전혀 변경하지 않으며 로그인/모델/기준을 확인하고 필요시 createQueryAnalysis로 첫 세션 생성. 생성 전후 epoch/actor/basis/context가 달라지면 실행 중단. 실제 업무 쓰기는 하지 않는다. |
| `web/app.js createQueryAnalysis / sendPrompt` | 선택 기준 또는 질문 → 읽기 세션/모델 실행과 bool 반영 여부. 생성 응답은 ID/연도/월 확인 후 renderAnalysis. startReview 응답은 epoch/계정/analysis ID/revision을 다시 확인하고 addMessage/adoptRun. 이전 세션 응답이 복구되지 않게 한다. |
| `web/app.js handleClick / openReportFollowup / submitIntent` | pnl-ask·대시보드 분석·소명 후속·인력 예문 버튼 → perform(runContextAction). explanation-case는 문맥만 선택. 보고서의 소명 버튼은 같은 ID로 바로 후속 검토한다. 직접 입력 submitIntent는 사용자가 보낸 입력만 실행 후 지운다. |
| `web/review-flow.js startReview`, `web/app.js sendPrompt / pollRun` | preserveWorkspace=true 버튼 분석 → POST 명시 필드 및 run 상태. false/미지정은 기존 요청과 동일하게 필드 생략. 인력 가정·직접 채팅은 기존 화면 전환/수정 허용. true 결과는 현재 선택 패널을 유지하고 답변만 오른쪽에 추가한다. |
| `web/app-workspace.test.js prepareContextAnswer` | 현재 합성 분석·run ID → 동일 기준의 chat/run 응답 큐. 실제 버튼의 첫 세션 생성·즉시 조회·입력 보존·중복 클릭·기준/계정 변경·화면 유지·소명 ID 전달을 메모리로 검증. 산출물·실제 API 없음. |

`index.html`·`dashboard.css`는 접근성 h1만 sr-only로 남기고 메인/기준/계정 도구를 작은 한 줄 영역으로 모았다. 챗봇은 큰 장식 제목 없이 선택 문맥과 행동 버튼을 제공한다. 빈 입력에 추천 문장을 자동으로 쓰지 않는다.

| `web/app.js renderIntentWorkspace / handleClick`의 contextActions | 현재 선택 문맥 → 입력 위 분석/관련 소명 칩. 고정 안내 제목 없이 현재 대상만 표시하고 버튼은 runContextAction을 직접 호출한다. 바뀐 패널이나 명시한 입력을 덮어쓰지 않는다. |
| `server/goal_agent/app.py Chat / chat`, `server/goal_agent/graph.py Agent.execute / model_node / open_workspace / update_workforce_preview`의 preserveWorkspace | strict bool 기본 false. true 실행은 모델 문맥에 현재 화면 유지 조건을 전달하고 화면 이동·인력 수정 도구를 목록에서 제외한다. 직접 호출도 차단한다. 기존 직접 채팅/인력 변경은 false로 기존 도구를 유지한다. 업무 쓰기·숫자 집계 변경 없음. |

### 판단·후속조치·인력 가정·계정별 보관 연결 (2026-12-04)

| 함수·파일 | 입력·호출·반환·제약 |
| --- | --- |
| `web/pnl-decision.js pnlMoneyState / pnlDecision` | 서버의 원 단위 실적·계획 차이와 같은 비교의 소명 상태 → 계획 상회/미달과 영업이익/손실을 독립 판정하고 다음 확인 문구·허용된 화면 탐색 action 반환. 결측·0을 구분하고 원인·개선 가능액·인과관계·업무 승인을 추정하지 않는다. |
| `web/pnl-answer-view.js matchedExplanations / decisionMarkup / explanationMarkup / provenanceMarkup / pnlAnswerMarkup` | 검증된 월간 보고 → 같은 조직·월·비교 키의 소명, 판단 카드, 기준 식별자가 포함된 다음 확인 버튼, 출처·미확인 범위 표시. 소명 원문 연결과 계획 제출본 일치 여부를 구분하며 전사 수치와 조직 수치를 합산하지 않는다. `exactEok / moneyState / amountMarkup / comparisonChart / comparisonTable`은 기존 정밀 표시·동일 축 계약 유지. |
| `web/pnl-home-view.js organizationStatus / organizationDecision / explanationCoverage / relationMap / relatedExplanations / relationPanel / pnlHomeMarkup` | 같은 확정본의 조직별 계획 차이·실적 부호·수락 소명 범위 → 노드의 업무 상태, 선택 조직 판단과 관련 상세 표시. 소명 연결 범위와 제출본 미확인을 표시하고, 관계선을 인과관계나 소명 충족률로 해석하지 않는다. 기존 조직·관계 선택 동작 유지. |
| `web/app.js openPnlDecision` | 판단 카드의 master/year/month/organization/action → 현재 대시보드 스냅샷과 전부 대조 → `selectPnlHome`으로 같은 기준의 조직·소명·업무·인력 화면만 연다. 오래된 카드·없는 조직은 오류. 모델 실행·소명 전송·입력 자동 채우기 없음. |
| `server/goal_agent/workflow.py WorkflowClient.request / context / tracking_items` 및 내부 `read_item` | 인증된 기준·조직 → 기존 제출 요청·최신 제출본·검토 트리·소명 상세 GET → `checkedAt`, 미제출 요청, 제출본별 tracking 반환. 승인·반려 제출본도 읽되 요청 권한은 PENDING만 유지. 일반 소명 이력은 최대 16개이며 2026-12-07부터 RE_REVIEW 판단 대기 회신은 모두 확인한다. 동시 4개·건당 3초 제한과 지연·초과의 미확인/미조회 표시는 유지한다. 인증·항목/월/상태 토큰 변경은 이전 근거와 혼합하지 않는다. |
| `server/goal_agent/workflow.py _timestamp / _explanation_rounds / _submission_tracking / _review_rows` | 원 서버 시각·소명 회차·제출 이력·기준월 실적 트리 → 허용된 시각, 회차 ID·판단·회신, 요청/회신/검토 단계와 공개 항목. `_review_rows(allow_actions=False)`는 승인본을 읽기 전용으로 유지한다. 수락 시각·반영 성공을 합성하지 않으며 선택 마스터와 제출본의 연결 증거가 없어 REFLECTION은 UNVERIFIED다. |
| `web/workflow-view.js matchingTracking / trackingStages / trackingChanges / explanationTracking / writtenTracking / workflowTrackingMarkup / workflowMarkup` | 공개 context와 선택적 `previousContext` → 같은 master/year/month/org/request/submission 범위의 단계·처리 이력·소명 회차·상태 변화 표시. 제출 시 작성 소명과 후속 요청 회차를 구분한다. `workflowTrackingMarkup`은 보관 기록에도 쓰는 순수 읽기 전용 렌더러로 실행 버튼이 없다. 승인 항목 건수는 확정 손익 반영 건수로 바꾸지 않는다. |
| `web/app.js loadWorkflow / renderWorkflow`의 `previousContext` | 현재 계정 보관함의 같은 기준·조직 조회 → 최신 GET 응답과 이전 관찰을 함께 렌더해 회신 도착·수락 등 확인된 변화를 표시. 기준 변경 시 이전 문맥을 초기화하며 새 상태는 별도 기록으로 보관한다. 과거 전송 명령을 재실행하지 않는다. |
| `server/goal_agent/workforce.py _event_cost / _normalized_inputs / _scenario_result / simulate_workforce` | 명시된 `hireType`, 채용자 연간 단가, 입퇴사 `oneTimeCostPerPersonWon` → 영 이상·인당 1조 원 이하 Decimal 검증 → 발생월에만 일회성 비용 반영, 반복 비용과 분리한 월별/연간 원인 분해 및 영업이익 영향. 퇴직 별도 연간 단가는 거부하고 기존 기준 단가를 사용한다. 유형만으로 단가·보너스·매출 효과를 추정하거나 연간 총인건비 포함 비용을 자동 가산하지 않는다. |
| `server/goal_agent/workforce_chat.py validate_workforce_context / _scenario_patch / prepare_workforce_preview / workforce_preview_facts` | 같은 분석의 인력 문맥·채팅 도구 인자 → 허용된 채용 유형·단가·일회성 비용의 정규화 patch와 실제 입력 fact. 기존 이벤트 ID·범위·필수 조건 검증을 유지하며 미입력 비용을 실적 근거로 해석하지 않는다. |
| `web/workforce-state.js workforceEventCost / createWorkforceComposer / applyWorkforceComposer / changeMoneyUnit / updateWorkforceField / workforcePayload / createWorkforceEditor / applyWorkforceInlineField / workforceChatContext / applyWorkforcePatch` | 작성 중인 유형·단가·일회성 비용 → 기존 단위 파서와 정밀 한도 검사 → 공유 초안·채팅 문맥·서버 계산 payload. 단위 변경은 실금액 보존, 빈 값과 명시 0 구분. 기존 이벤트/다른 운영안을 유지하고 실제 비용 합산은 서버 계산에 맡긴다. |
| `web/workforce-view.js eventRow / workforceMarkup`, `web/workforce-scenario-view.js currentConditions / compositionPanel / workforceScenarioStudioMarkup`, `web/workforce-chat-view.js inlineEditorMarkup / workforceChatMarkup`, `web/workforce-decision-view.js checkedBreakdown / workforceWaterfallMarkup / activeConditions / reportScenarioSummary / workforceDecisionMarkup` | 같은 초안·서버 결과 → 채용 유형·단가·일회성 비용 편집, 가정 설명, 비용 증감 분해와 보고서. 신규 설정은 기존 직접 입력·자연어 경로를 함께 사용하며 워터폴은 서버 분해값의 정합성을 확인한다. 목업과 비용 가정임을 유지한다. |
| `web/workspace-archive.js archiveKey / publicCopy / workspaceRecord` | 업무 서버+계정 owner와 완료된 분석/인력/업무 결과 → 버전 1의 읽기 스냅샷. 유형·기준·연도·조직 연결을 확인하고 분석은 인용 근거만 보존한다. 토큰·비밀번호·secret·쿠키·인증 헤더·idempotency·명령·내부 필드는 제거하며 실행 권한을 저장하지 않는다. |
| `web/workspace-archive.js readWorkspaceRecords / writeRecords / saveWorkspaceRecord / workflowSignature / annotateWorkspaceRecord / removeWorkspaceRecord` | 계정별 localStorage 호환 저장소 → 계약 검증한 최근 기록, 중복 업무 상태 정리, 최대 1,000자 판단 메모, 지정 기록 삭제. 최대 80건·4MB 한도; 저장 실패·손상 시 기존 기록을 임의 삭제하지 않는다. 메모는 원 수치·근거를 바꾸지 않으며 ERP·다른 계정·서버 세션에는 쓰지 않는다. |
| `web/workspace-archive-view.js recordPeriod / workspaceArchiveList / savedWorkforce / savedWorkflow / workspaceArchiveDetail` | 검증된 계정 보관 기록과 현재 서버 세션 목록 → 한국 시간의 구분된 목록·당시 결과·조건·조치 추적·판단 메모 표시. 원 HTML은 실행하지 않는다. 과거 업무 결과는 조회 당시 상태이며 전송 미리보기·실행 버튼을 복구하지 않는다. |
| `web/app.js archiveOwner / rememberWorkspace / openHistory / openArchivedRecord / reuseArchivedRecord` | 현재 계정·완료 결과·명시적 기록 버튼 → 계정별 보관과 읽기 전용 모달. 명시적 재사용은 이용 가능한 동일 확정본·조직과 계정/epoch를 다시 확인하고 최신 조회 또는 인력 순수 계산을 수행한다. 저장 실패는 현재 화면 결과를 보존하고 알리며 과거 실행 ID·전송 명령은 재사용하지 않는다. |

브라우저 보관은 동일 출처·동일 계정에서 서버 재시작 뒤에도 읽을 수 있는 클라이언트 저장이다. 서버 영구 저장이나 기기 간 동기화가 아니며, 브라우저 저장소 삭제·사용 제한의 영향을 받는다. 검증은 메모리 저장소·합성 HTTP·실제 렌더러와 JSON 계약을 사용하며 실제 소명 요청·재제출 발송을 검증 목적으로 실행하지 않는다.

### 인력 운영안 비교와 경영진 검토 보고서 (2026-12-04)

아래 경로는 `goal-agent/` 기준이다. 호출은 기존 `POST /api/workforce/simulate` → `simulate_workforce` → `workforce_scenario_comparison`으로 이어진다. 클라이언트는 동일 응답의 `scenarioComparison`을 `workforceMarkup` → `resultMarkup` → `workforceDecisionMarkup` → `workforceComparisonMarkup`에 전달한다. 새 조회·쓰기 도구나 별도 추천 모델을 추가하지 않는다.

| 함수·파일 | 입력·호출·반환·제약 |
| --- | --- |
| `server/goal_agent/workforce_comparison.py _money / _money_text / _count` | 원 단위 십진 문자열·Decimal·인원/M/M 정수 → 검증된 정밀값 또는 지수 표기·음수 영이 없는 문자열. `_money`는 길이 100 이하의 일반 십진 표현만 받으며 `_count`는 bool·실수·음수·누락을 거부한다. 잘못된 입력은 ValueError. 반올림·결측의 0 대체·입력 변경·외부 접근 없음. |
| `server/goal_agent/workforce_comparison.py _monthly_results` | 계산 완료 시나리오 한 건 → 1~12월 원본 행 참조 사전. 모든 달의 금액·인원·M/M를 검증하며 월 누락·중복·잘못된 값은 ValueError. 원본 행을 변경하거나 빠진 월을 보충하지 않는다. |
| `server/goal_agent/workforce_comparison.py _decision_support` | 같은 기준의 계산 결과와 검증된 연간 조건 → 조건 준비 상태, 충족안 ID, 충족안 중 최소 추가비용안 ID. 필요 연간 M/M와 추가 인건비 한도가 모두 명시된 경우만 기존 `decision.status=FEASIBLE` 안을 비교한다. 명시 0은 유효하며 동률·원래 순서를 보존한다. 금액 오류는 ValueError. 생산성·인사 승인·운영 가능성이나 전체 최적안을 추론하지 않는다. |
| `server/goal_agent/workforce_comparison.py workforce_scenario_comparison` | 1~4개 동일 기준 계산 결과와 연간 조건 → `version=1`, `period=YEAR`, `unit=KRW`, 모든 서로 다른 방향쌍의 `pairs`, `decisionSupport`. 선택안−기준안의 월간/연간 비용·M/M·비용에 따른 영업이익 영향·인원 차이를 Decimal 정밀도로 계산한다. 식별자/결과 오류는 ValueError. 자기 비교·가상 기준안·재정렬·ERP·파일·모델 접근 없음. 한 안이면 pairs는 빈 배열이다. |
| `server/goal_agent/workforce.py simulate_workforce`의 비교 연결 | 기존 정규화·월별 인력/비용 계산·조건 판정이 끝난 scenarios와 constraints → `workforce_scenario_comparison` 호출 후 기존 응답에 `scenarioComparison` 추가. 기존 기본값·scenarios 순서·원 계산값·요청 계약은 보존한다. 이후 `attach_workforce_profit`의 확정 월 손익 연결과 연간 비용 가정 비교를 구분한다. |
| `web/workforce-comparison-view.js amount / quantity / badge` | 서버 금액 문자열·정수 인원/M/M·판정 코드 → 정확한 억원 표시/원값 title·단위·상태 배지. 잘못되거나 누락된 값은 미확인으로 표시한다. 예외·외부 부작용 없음. 표시 단위만 변환하며 금액 차이·추천·승인 상태를 계산하지 않는다. |
| `web/workforce-comparison-view.js hasDecisionConditions / hasComparisonContract / preferredScenarios` | 결과의 연도·연간 조건·비교 버전/기간/단위/판정 기준과 시나리오 목록 → 유효 여부와 검증한 우선 검토안. 서버가 준 충족 ID의 중복·실제 FEASIBLE 연결 및 최소 추가비용 ID의 부분집합 관계를 확인한다. 계약 미일치면 우선안을 비워 둔다. 예외·부작용·클라이언트 비용 정렬/순위 계산 없음. |
| `web/workforce-comparison-view.js executiveBrief / selectionBasis` | 연간 조건·서버의 조건 지원 결과 → 우선안, 판단 근거, 필요 투입량과 비용 한도. 동률은 함께 표시하고, 조건 누락이나 서버 확인이 필요한 경우 우선안을 지정하지 않는다. 예외·부작용 없음. |
| `web/workforce-comparison-view.js scenarioTable / monthlyAllocationStatus` | 계산한 운영안 목록·선택 ID·월별 배치·잠금 → 추가/총 인건비, 연간 판정과 가용 투입량, 월별 부족을 한 행에 표시한다. 배치 목록이 있는 월을 세어 전체 미설정·입력한 월의 부족 없음·월별 부족·자료 미확인을 구분한다. 선택·복제는 상위 앱이 처리하며, 월별 부족으로 연간 판정을 바꾸거나 새 차액을 계산하지 않는다. 예외·부작용 없음. |
| `web/workforce-comparison-view.js comparisonValues / relativeComparison` | 선택안 ID·기준안 ID·선택월(0 연간, 1~12월) → 정확히 한 건으로 일치하는 서버 방향쌍과 기간의 차이 표시. 계약·금액·정수 검증 실패는 null/미확인 상태. 기준 ID를 생략하면 첫 다른 안을 표시하되 명시한 ID가 잘못되면 임의 안으로 바꾸지 않는다. 예외·부작용·클라이언트 차액 계산 없음. |
| `web/workforce-comparison-view.js workforceComparisonMarkup` | 서버 결과·선택/기준안·월·잠금 → `#workforceDecisionSummary`의 우선안·비교표·판단 기준과 접힌 기간별 차이·검토 사항. 결과 종류·목록·ID의 유일성을 검사하며 선택 오류를 표시한다. 예외·부작용 없음. |
| `web/workforce-view.js resultMarkup / workforceMarkup`, `web/workforce-decision-view.js workforceDecisionMarkup / workforceDriversMarkup` | 초안·계산 응답·선택/기준안·월·보기 → 비교표 우선 배치, 접힌 월별 배치·비용 원인·가정과 데이터 출처. 비용 원인을 요청하면 해당 기간과 검증된 서버 분해를 상세 보기에서 연다. 직전 계산 표시 또는 처리 중에는 비교 편집을 잠근다. 예외·부작용 없음. |
| `web/workforce-state.js duplicateWorkforceScenario` | 전체 초안·원본 ID → 독립 scenario/event ID, 40자 이내의 중복 없는 비교 이름을 가진 `{draft, scenarioId}`. 기준 인원·단가·조직·연간 조건·이벤트 가정을 깊은 복사로 보존한다. 잘못된 원본/이벤트·4개 상한은 Error. 원본 변경·계산·외부 부작용 없음. |
| `web/app.js duplicateWorkforceComparison` | 명시적 복제 버튼의 원본 ID → 독립 비교안 선택, 원본을 비교 기준으로 지정, 기존 payload/손익 범위 검증 후 `calculateWorkforce` 재실행. 반환은 Promise<void>. 처리 중·미적용 편집은 진행하지 않고 오류는 화면에 표시한다. 초안·revision·화면과 순수 계산만 갱신하며 기존 조건과 직전 결과를 보존한다. |
| `web/app.js renderDashboard / handleClick / handleChange`의 인력 비교 연결 | 비교 선택·복제·보고서 버튼과 기준안 select → 공유 선택 상태·동일 결과의 표시 또는 명시적 순수 재계산. 기준안 변경 자체는 서버 수치나 입력 초안을 변경하지 않는다. 처리 잠금과 미적용 편집 검사를 기존 경로와 함께 적용한다. |
| `web/workforce-executive-report.js readOnlyReportMarkup` | 내부 렌더러가 이스케이프한 HTML → 카드·조건 버튼 내용은 div/span으로 보존, 조작 버튼 제거, select의 선택 이름 고정, details 펼침, live DOM의 id/tabindex 제거. 예외·부작용 없음. 사용자 임의 HTML은 받지 않고 수치를 변경하지 않는다. |
| `web/workforce-executive-report.js workforceExecutiveReportMarkup` | 완료 결과·선택/기준안·선택월·작성 시각 → 연간 판정, 선택월의 차이·비용 원인·업무 배치, 확정 손익 연결·가정·의견을 가진 읽기 보고서. 선택월이 없으면 연간 비교로 표시한다. 선택 결과가 잘못되면 빈 문자열. 기존 decision/profit 렌더러를 재사용하며 예외·외부 부작용·금액 계산 없음. |
| `web/app.js openWorkforceReport` | 명시적 미리보기 → 완료된 결과와 초안을 깊은 복사한 계정 귀속 `WORKFORCE_REPORT`, 읽기 보고서 모달과 의견 입력. 미완료 계산·직전 미리보기·진행 중 run·미적용 조건·잘못된 대상은 Error. DOM과 메모리 스냅샷만 변경하고 파일·ERP에 쓰지 않는다. |
| `web/app.js saveWorkforceReport` | 현재 계정의 고정 보고서와 1,000자 이내 작성 의견 → `rememberWorkspace`로 당시 조건/결과를 보관하고 `annotateWorkspaceRecord`로 의견 연결. 계정 불일치·저장 실패·길이 초과는 Error. 해당 계정 브라우저 저장만 변경하며 원 수치·업무 상태를 바꾸지 않는다. |
| `web/app.js handleInput / setBusy / handleClick`의 보고서 연결 | 의견 입력·잠금·명시적 인쇄 버튼 → 의견을 textContent로 미리보기에 반영, 완료 보고서만 인쇄 가능, `window.print` 호출. 보고서 미리보기·검증은 파일을 만들지 않는다. 인쇄는 사용자가 별도로 선택하는 브라우저 동작이다. |
| `tests/test_workforce_comparison.py scenario / payload`와 비교 테스트 | 합성 조건 → 메모리 계산 입력과 결과. 동일 안의 정확한 0, 모든 방향쌍, 첫 번째가 아닌 기준안, 일회성 비용의 월 배치, 월간/연간 합계, 큰 금액·소수 정밀도, 필수 조건/0/동률/미충족, 단일안, 잘못된 결과 거부를 검증한다. 파일·ERP·외부 호출 없음. |
| `web/workforce-comparison-view.test.js comparisonFixture`, `web/workforce-executive-report.test.js resultFixture`, `web/workforce-state.test.js`, `web/app-workspace.test.js`의 비교·보고 테스트 | 합성 서버 계약·메모리 DOM/저장소 → 우선안의 계약 검증, 조건 미설정/미충족/동률, 서버 차이 표시, 독립 복제, 고정 보고서·의견·계정 보관·미완료 계산 차단 확인. 실제 브라우저·산출물·업무 발송 없음. |

`scenarioComparison.pairs[].annual`은 `costDifferenceWon`, `manMonthDifference`, `operatingProfitImpactDifferenceWon`, `endingHeadcountDifference`를 가진다. `months[]`는 같은 비용·M/M·비용 효과 차이와 `month`, `headcountDifference`를 가진다. 금액은 원 단위 십진 문자열이고 인원/M/M는 정수이며, 부호는 모두 선택안−비교 기준안이다. 연간 비용 효과를 확정 영업이익 실적이나 연간 전망으로 표시하지 않는다.

`decisionSupport.criterion`은 `LOWEST_ADDITIONAL_COST_AMONG_FEASIBLE`이고 상태는 `CONDITIONS_REQUIRED`, `NONE_FEASIBLE`, `AVAILABLE`이다. `feasibleScenarioIds`와 `lowestAdditionalCostScenarioIds`는 서버가 판정한 ID 배열이다. 보고서의 검토 우선안은 설정 조건 충족안 중 추가비용 최소라는 한정된 의미이며, 실제 채용 가능성·역량·생산성·매출 효과를 확인한 최적안이나 승인 완료를 뜻하지 않는다.

`web/app-workspace.test.js workforceControlsAfterPerform / workforceSingleScenarioControls`는 실제 perform 경로의 계산·복제 후 신규 제어 활성화와 네 개 상한, 단일안의 비교 불가, 결과 없는 상태 잠금을 검증한다. `setBusy`는 보고서·복제·기준안 선택 제어를 기존 진행 상태에 포함하고 읽기 전용 보고/보관 영역의 잠금은 유지한다. 보고서 진입은 구상 편집뿐 아니라 인라인 편집의 dirty/error도 거부한다. 합성 응답·메모리 DOM만 사용하며 실패는 AssertionError, 외부 부작용은 없다.

### 수락 소명 가시성과 원문·후속 검토 연결 (2026-12-04)

이 절은 앞선 소명 미리보기의 건수 제한과 접힌 표시를 갱신한 현재 구현을 명세한다. 홈·답변·월간 보고에 같은 비교의 수락 원문을 기본 노출하며, 문장을 요약하거나 새로운 원인·소명 기여율을 만들지 않는다. 수락 소명 조회는 계획 차이 임계값 초과 항목 범위이고, 항목 차액은 조직 영업이익 차이 전체와 구분한다. 계획 제출본 연결이 검증되지 않은 상태도 유지한다.

| 함수·파일 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `goal-agent/server/goal_agent/dashboard.py _explanation_cases` | 조직 관찰·확정본·조직 간 중복 ID → 건수 제한 없는 검증 항목 목록. 확정본/조직 ID, 기준 연월, `ACTUAL_VS_PLAN`, `comparisonKey`, 수락 상태와 실제 소명 ID를 대조한다. 중복·잘못된 비교·빈 원문은 제외하고 수락 전 항목에는 소명 ID·원문을 제공하지 않는다. 수락 원문의 공백·줄바꿈·전체 문자열과 금액을 보존하며 `reasonTruncated=false`로 반환한다. 예외·조회·저장·요약 부작용 없음. |
| `goal-agent/server/goal_agent/dashboard.py _case_coverage` | 원천 조직 관찰·검증된 항목·조회 가능 여부 → `caseCoverage`와 `returnedAcceptedCount`/`returnedReviewingCount`. 원천 목록 길이·집계값이 실제 제공 건수와 모두 일치하면 COMPLETE, 일부 누락/불명확하면 PARTIAL, 조회 불가면 UNAVAILABLE 및 반환 건수 None. 원천 건수를 변경하거나 결측을 영으로 대체하지 않으며 예외·외부 부작용 없음. |
| `goal-agent/server/goal_agent/dashboard.py _sum_counts` | 조직 목록·상태별 건수 키 → 모든 조직에 음이 아닌 정수가 있을 때만 합계, 하나라도 미확인이면 None. 소명 건수의 제공 범위만 계산하며 손익·차액을 합산하지 않는다. 예외·부작용 없음. |
| `goal-agent/server/goal_agent/dashboard.py _monthly_summary` | 기존 월간 관찰 또는 BusinessError → 같은 순위·계획/실적/차이와 전체 검증 소명, 조직별/전사 제공 범위. 먼저 조직 간 중복 소명 ID를 확인하고 `_explanation_cases` → `_case_coverage` → `_sum_counts`를 호출한다. `previewLimitPerStatus`는 None이고 원천 수락 건수와 실제 제공 건수를 분리한다. 필수 관찰 필드 누락은 KeyError, 업무 조회 오류는 UNAVAILABLE DTO. 별도 원문 재조회·업무 쓰기 없음. |
| `goal-agent/web/explanation-answer-data.js identifier` | 문자열 또는 안전한 양의 정수 → 비교 가능한 양의 정수 문자열 또는 null. 숫자 정밀도 손실·예외·부작용 없음. |
| `goal-agent/web/explanation-answer-data.js matchingMetadata` | 관찰/원천/카드 메타데이터·분석 기준 → 명시된 연월·계획 비교·masterId·중첩 basis가 모두 같으면 true. 명시되지 않은 필드를 원천에 있었다고 만들지 않으며 불일치는 false. 예외·부작용 없음. |
| `goal-agent/web/explanation-answer-data.js observationScope` | 실제 explanations 근거·현재 기준 → 검증된 items 및 선택 조직 또는 null. 도구·`/api/v1/report/explanations` 경로, data/source.params에서 확인한 연월·비교, 명시 조직·기준을 대조한다. 단건 ACCEPTED_EXPLANATION_CASE는 masterId/조직/항목 한 건을 추가 확인한다. 일반 조회는 고정 분석 귀속과 서버의 조회 전후 확정본 검사에 의존한다. 예외·새 조회·부작용 없음. |
| `goal-agent/web/explanation-answer-data.js acceptedCard` | 수락 items 항목·기준·실제 근거 ID·선택 조직 → 원문/항목명/원 금액 문자열 또는 명시적 금액 결측 null을 보존한 카드, 잘못된 항목은 null. 명시된 status/verdict가 있으면 ACCEPTED만 허용하고 reviewing은 받지 않는다. 조직·기간·소명 ID를 검증하며 결측 금액을 영으로 바꾸지 않는다. 예외·부작용 없음. |
| `goal-agent/web/explanation-answer-data.js cardSignature` | 검증 카드 → evidenceId만 제외한 원값 비교 문자열. 같은 ID의 서로 다른 원문·범위를 식별하는 내부 비교이며 원문 정리·금액 변환·외부 부작용 없음. |
| `goal-agent/web/explanation-answer-data.js explanationAnswerReport` | 분석·답변 인용 ID·현재 SUCCESS/REUSED 관찰 ID → EXPLANATION_ANSWER 또는 소명 인용이 없으면 null. `observationIds=null`은 복원 모드다. 실제 인용과 현재 관찰의 교집합에서 위 검증 함수를 호출한다. 같은 관찰의 중복 ID/서로 다른 내용은 모두 제외하고 별도 관찰의 동일 원문은 하나로 표시한다. 검증된 카드가 있으면 AVAILABLE, 명시적 빈 items만 있고 실패가 없으면 NONE_IN_THRESHOLD_SCOPE, 나머지는 UNAVAILABLE. 부분 근거는 message로 남긴다. 예외·합계·새 원인·조회·저장 없음. |
| `goal-agent/server/goal_agent/facts.py safe_report_item_name` | 구조화된 실제 보고 항목 문자열 → 모든 숫자가 영문 코드에 붙은 1~120자 이름인지 bool 반환. B2B·5G 형태를 허용하되 숫자만인 이름, 금액·비율·인원·기간 문장, 줄바꿈·임의 문자를 예외 대상으로 삼지 않는다. 예외·원문 변경·부작용 없음. |
| `goal-agent/server/goal_agent/facts.py report_item_names` | 선택·인용한 실제 관찰 → 허용 경로에 있는 검증 이름 집합. explanations/historical_explanations의 items[].item, monthly_pnl의 organizations[].explanations[].item, profit_drivers의 items[].reportItemName만 읽는다. 유효 조직을 확인하고 소명 항목에는 실제 ID·수락 원문·수락 상태도 요구한다. 자유 answer/reason/name/label·임의 중첩 경로·reviewing에서 예외를 확대하지 않는다. 예외·조회·저장 없음. |
| `goal-agent/server/goal_agent/facts.py allow_report_item_digits / render_answer` | fact·조직명 처리 후 검사 사본·선택 근거 → 정확한 전체 항목명과 한국어 조사 경계에서만 코드 숫자를 검사 대상에서 제외한다. 짝이 맞는 Markdown 강조/코드와 일반 조사 조합도 같은 전체 이름으로 확인한다. render_answer는 선택 근거별로 이 처리를 적용한 뒤 남은 직접 숫자와 fact-ID를 기존 방식으로 검증한다. 사용자에게 반환하는 항목명과 원 금액은 바꾸지 않는다. 이름 밖 직접 금액/비율·미인용 근거·변형 이름·알 수 없는 fact는 계속 ValueError. 새 금액 계산·조회·저장 없음. |
| `goal-agent/web/pnl-home-view.js acceptedCases / explanationCards` | 현재 조직 목록·기준·선택 ID·잠금 → 같은 월·계획 비교의 수락 항목과 전체 원문 카드. 조회 불가·수락 전·잘못된 ID를 제외한다. 앞의 몇 건만 자르지 않으며 기존 축약 응답의 `reasonTruncated`는 명시한다. 실제 조직/기간/소명 ID를 원문 버튼에 싣고 항목 차액을 별도 표시한다. HTML 이스케이프 외 원문·금액 변경, 예외·HTTP 부작용 없음. |
| `goal-agent/web/pnl-home-view.js explanationCollection` | 검증 원문·조회 성공·원천 수락 수·서버 제공 수·제공 범위·잠금 → 원천 수락 건수와 표시 원문 건수를 구분한 전체 카드 또는 없음/조회 불가/연결 미확인 상태. 누락과 건수 불일치는 추가 확인 안내로 표시하고 원천 건수를 임의 보충하지 않는다. 예외·외부 부작용 없음. |
| `goal-agent/web/pnl-home-view.js explanationCoverage / relatedExplanations / organizationDecision / relationPanel` | 선택 조직·기준·소명 범위·계획 유효성 → 같은 조직 수락 원문, 조회 범위·계획본 연결 한계, 다음 확인과 조직 표. 조직·차이 상세는 관련 소명을 비교표 앞에서 기본 노출하고 전사 소명은 확인하지 못한 조직을 별도 안내한다. `relatedExplanations` → `explanationCollection`/`explanationCoverage`, `relationPanel` → 조직 판단·기존 손익 표 호출. 다른 조직/월·수락 전 원문을 대신 연결하지 않으며 예외·금액 재계산·업무 실행 없음. |
| `goal-agent/web/pnl-answer-view.js matchedExplanations / reasonParagraphs` | 같은 비교의 조직 원문 → 검증된 수락 목록, 원문 문자열 → 전체 단락 HTML. 기준 연월·조직·comparisonKey·수락 상태 검사를 유지하고 verdict가 명시되면 ACCEPTED만 허용한다. CRLF를 표시용 줄바꿈으로 처리하고 첫 단락의 시각적 위계만 높인다. 내용을 자르거나 요약·키워드를 추출하지 않으며 모든 문구를 이스케이프한다. 예외·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-view.js explanationActions / explanationCardMarkup / explanationMarkup` | 기준·조직·검증 소명 → 기본 노출 카드의 항목 차액·전체 원문·원문/후속 검토 버튼. 양의 정수 소명 ID가 없으면 링크를 만들지 않는다. 버튼에는 `data-pnl-answer-case=read/followup`과 basis/year/month/organization/explanation을 보존한다. 계획본 연결 미확인·임계값 조회 범위·전체 원인 미확인을 명시하며 조회 불가와 빈 결과를 구분한다. 예외·모델/업무 호출 없음. |
| `goal-agent/web/pnl-answer-view.js explanationAnswerMarkup` | EXPLANATION_ANSWER·동일 실행의 선택적 해석 → 손익 도구 없이도 조직별 전체 수락 원문 카드. 현재 연월·ACTUAL_VS_PLAN·수락 상태·근거 ID·유일한 소명 ID를 재확인하고 기존 `explanationCardMarkup`을 재사용한다. 금액 null은 미확인으로 표시하되 원문과 동작은 유지한다. AVAILABLE 카드가 있어도 message를 기본 노출 `role=status`로 표시한다. 해석만 접고 조직 손익 수치·합계·기여율을 만들지 않는다. 미지원 형식은 빈 문자열, 예외·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-view.js matchedExplanationAnswers / explanationNoticeMarkup / sameExplanation` | 단독 소명 보고 → 실제 표시할 같은 기준·유일한 ID의 카드, 확인 범위 문구 → 안전한 상태 문단, 두 카드 → ID·조직·연월·비교·항목·원문·원 금액의 완전 일치 여부. 원문/금액을 정규화하거나 환산해 불일치를 숨기지 않는다. 예외·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-data.js citedMonthlyReport / pnlAnswerReport`의 조회 범위 | 실제 인용 월간 관찰 → 원 조회 조직 queriedOrganizationId와 답변 대표 조직 selectedOrganizationId를 분리한 자료. citedMonthlyReport는 원천에 selectedOrganizationId가 있을 때만 원 범위를 복사하며 명시 null은 전사, 값이 없으면 범위 미확인이다. pnlAnswerReport가 fact에 따라 대표 조직을 선택해도 원 조회 범위를 유지한다. 기존 조회/인용·WON 경로 검증과 원문/금액 불변 계약을 보존한다. 예외·새 조회·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-view.js withoutMonthlyExplanations` | 월간 보고·중복/충돌 소명 ID 집합 → organizations와 worstRow 양쪽에서 해당 원문을 제외한 보고 사본. 원 금액·원 조회 범위·원천 건수를 보존하므로 제외를 수락 소명 없음으로 바꾸지 않는다. monthlyResponseParts와 pnlResponseMarkup의 같은 ID 제외 경로에서 호출한다. 예외·원본 수정·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-view.js monthlyResponseParts` | 검증 월간 자료·해석 → 대표 손익과 원 조회 범위의 추가 수락 원문 HTML, 실제 표시 cards, 모호한 excludedIds 집합. 명시 전사는 전체 조직, 명시 조직은 해당 조직, 범위 결측은 대표 조직의 원문 ID를 검사한다. 양의 정수 문자열 ID가 조회 범위에서 중복되면 withoutMonthlyExplanations로 대표·추가 조직 양쪽에서 제외하고 연결 확인 안내를 남긴다. queriedOrganizationId가 명시 null이고 evidenceId가 있으며 explanationScope.status가 AVAILABLE일 때만 다른 조직의 matchedExplanations를 같은 근거로 표시한다. 조직 한정·범위 결측은 확대하지 않고 전사 소명 범위 미확인은 별도 안내한다. 일부 조직 조회 실패·원천 건수보다 적은 검증 원문·추가 카드 검증 탈락도 부분 안내로 남긴다. 추가 카드도 explanationAnswerMarkup 검증을 거치며 금액 합산·원문 요약·예외·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-view.js pnlResponseMarkup` | 검증된 월간 손익·별도 소명 보고·해석 → monthlyResponseParts의 손익·전사 조회 원문과 추가 소명·조회 제한. 월간 excludedIds를 별도 근거에도 적용하고 같은 기준에서 실제 표시된 완전히 동일한 소명만 중복 제거한다. 같은 ID의 원문/조직/금액 등이 충돌하면 withoutMonthlyExplanations로 양쪽 원문을 제외한 월간 부분을 다시 만들고 확인 상태를 표시한다. 기준 ID 결측·다른 기준의 추가 소명은 연결하지 않는다. 부분 message를 유지하며 해석은 한 번만 표시한다. 어느 쪽도 지원하지 않으면 빈 문자열. 예외·원본 변경·새 수치/원인 계산·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-view.js pnlAnswerMarkup` | 검증 손익 보고·모델 해석 → 핵심 손익, 계획/실적 표, 수락 원문, 다음 확인 순서의 답변. 원문을 접힌 details에서 독립 카드로 옮기고 해석·상세 출처는 선택적으로 확인하게 한다. 기존 원 단위 정밀도·동일 비교 검증을 유지하며 계산·조회·저장 없음. |
| `goal-agent/web/monthly-report-view.js acceptedCases / reasonParagraphs / casePanels / monthlyReportMarkup` | 현재 분석과 일치한 월간 보고 → 검증된 수락 항목, 전체 단락, 항목 표와 원문 카드, 3장 보고. 조직 조회 상태·수락 상태·소명 ID와 연월/비교 연결을 확인한다. 카드에 조직·항목·항목 차액·월/확정본과 `data-report-case` 원문/기존 `data-report-followup` 후속 검토 동작을 묶는다. 일부 조직 조회 실패를 소명 없음으로 단정하지 않고 계획 제출본 연결 미확인을 유지한다. 예외·파일 생성·메일/업무 발송 없음. |
| `goal-agent/web/app.js pollRun / addMessage / restoreConversation` | 현재 실행의 실제 인용 → `pnlAnswerReport`/`explanationAnswerReport` → `registerPnlResult`로 답변별 보고서를 연결한다. 새 완료 응답은 다른 모달이 없을 때 자동으로 열고, 복원은 다시 열기 버튼만 표시한다. 구조화 근거가 없으면 기존 텍스트를 표시한다. 대화 초기화·기준 변경·계정 해제 시 결과 메모리와 모달 내용을 비운다. |
| `goal-agent/web/app.js registerPnlResult / openPnlResult / syncDialogScroll` | 검증된 답변·계정·분석·epoch를 대화 동안 보관하고 같은 선택 기준에서만 보고서를 다시 연다. 닫을 때 내용과 열린 결과 ID를 비우고 열기 버튼으로 초점을 돌린다. DOM·메모리만 변경한다. |
| `goal-agent/web/pnl-answer-view.js pnlAnswerSelection` | 검증된 월간 보고 → 대표 비교 행과 원 금액, 전사 조회에서 확인한 최대 미달 여부. 명시 조직 조회를 전사 조회로 확장하지 않는다. |
| `goal-agent/web/pnl-result-view.js resultContext / amount / organizationComparison / pnlResultReceiptMarkup / pnlResultReportMarkup` | 같은 답변의 월간·수락 소명 근거 → 대화 요약과 넓은 보고서 HTML. 검증 대표 금액과 기준을 유지하며 조직 표는 서버 행·순위·원 금액을 표시하는 가로 스크롤 영역에 둔다. `pnlResponseMarkup`의 원문 중복·충돌 검사와 기준별 동작을 재사용한다. 예외·HTTP·저장 없음. |
| `goal-agent/web/app.js openDashboardChat / renderDashboardCase / loadDashboardCase` | 홈 선택은 현재 홈의 같은 기준·조직·유일한 수락 소명을, 답변 선택은 검증한 현재 인용 원문을 오른쪽 항목/기간/원문 패널에 연결한다. renderDashboardCase는 원문을 textContent로 표시하고 발췌/확인 완료 상태를 구분한다. loadDashboardCase는 응답 masterId·연월·조직·ID·비교와 `currentCaseContext`를 다시 검사해 계정/기준/문맥 변경·취소 뒤의 늦은 응답을 적용하지 않는다. 오류는 해당 원문 상태에 표시하고 동일 문맥의 인증 만료는 세션을 초기화한다. 입력 초안 변경·모델 실행·업무 발송 없음. |
| `goal-agent/web/app.js currentAnswerExplanation` | 버튼의 조직·소명 선택 키와 현재 확정 기준 → 열린 보고서의 인용 근거에서 동일 수락 카드 또는 null. 월간 원 조회 조직과 단독 소명 보고를 검증한다. 중복 ID나 조회 불가의 원문을 제외하며 같은 ID의 조직·연월·비교·항목·원문·원 금액을 대조한다. 모델의 최신 답변과 무관하게 클릭한 보고서의 근거를 사용한다. 예외·외부 부작용 없음. |
| `goal-agent/web/app.js currentCaseContext` | 요청 당시 문맥·epoch·계정 ID → 같은 계정/세션 세대/문맥 객체·선택 확정본 ID/연월·현재 연도를 유지하면 true. 원문 GET 전후와 후속 검토 직전에 호출한다. 늦은 응답으로 다른 계정·기준·소명을 채우지 않으며 예외·부작용 없음. |
| `goal-agent/web/app.js syncCaseFollowups / runContextAction`의 소명 검증 | 현재 원문 문맥·실행/GET/오류 상태 → 오른쪽 후속 검토 버튼 잠금과 실제 실행 전 검증. 같은 계정·기준의 유효 문맥이고 실행/원문 재확인 대기·오류가 없을 때만 후속 검토를 허용한다. 오래된 홈 조회 실패만으로 새로 확인한 원문의 버튼을 막지 않는다. syncCaseFollowups는 disabled만 변경하며 runContextAction은 잘못된 소명 문맥을 Error로 거절한다. 기존 입력 유지·읽기 모델 실행 계약을 보존한다. |
| `goal-agent/web/app.js openPnlAnswerCase` | 답변 카드의 read/followup·고정 기준/조직/소명 ID → 현재 계정·선택 기준 대조 → `currentAnswerExplanation` → 원문 문맥 구성 → `loadDashboardCase`. 홈 캐시에 소명이 없더라도 현재 답변의 검증된 인용 원문이면 GET으로 다시 확인한다. 응답 뒤 `currentCaseContext`가 유지되고 원문 확인에 성공한 followup에서만 `runContextAction`으로 같은 ID의 증빙·반영 기간·전망 검토 질문을 실행한다. 다른 기준/조직/수락 상태·원문 확인 실패는 Error. GET과 선택적 검토 모델·DOM을 갱신하며 기존 분석/보관 경로는 유지한다. 실제 업무 발송·담당자/기한 지정은 하지 않는다. |
| `goal-agent/web/app.js openReportExplanation / openReportFollowup` | 월간 보고의 조직·소명 ID → `monthlyReportMarkup`/`sameRevision` 검증과 같은 comparisonKey·연월·조직·수락 상태의 단일 원문 확인. openReportExplanation은 보고 모달을 닫고 당시 원문을 오른쪽에 표시하며 모델/추가 GET/발송 없이 입력 초안을 보존한다. openReportFollowup만 이 경로 뒤 `runContextAction`을 실행한다. 기준·버전·원문 연결 불일치는 Error. |
| `goal-agent/web/app.js handleClick / setBusy`의 소명 동작 | 홈의 기준 속성, 답변 `data-pnl-answer-case`, 보고 `data-report-case`/`data-report-followup` → 위 검증 경로. 전역 실행 중·읽기 전용 보관 스냅샷에서는 신규 소명 동작을 실행하지 않는다. 버튼 문구를 채팅 입력에 채우지 않으며 실제 소명 요청 전송과 원문/검토를 구분한다. |
| `goal-agent/web/panel-focus.js installPanelFocus / open / close` | dashboardView 또는 workGrid 내부 확대 버튼 → 정확히 하나의 같은 `data-focus-panel` 원본을 집중 보기로 이동하고 닫을 때 원위치·포커스 복원. 오른쪽 소명 읽기 패널도 같은 경로를 사용한다. 패널 복제·원문 수정·조회 없음. 비활성/숨김/중복/문서 밖 패널은 거절하고 모달 실패는 복구 후 false를 반환한다. |
| `goal-agent/web/workspace-archive-view.js workspaceArchiveDetail` | 보관 ANALYSIS → `pnlAnswerReport`/`explanationAnswerReport` → `pnlResponseMarkup`으로 당시 인용한 손익·추가 소명을 함께 복원하며 구조화 근거가 없을 때만 기존 텍스트를 사용한다. 결과는 archive-snapshot의 읽기 전용 문맥이고 현재 업무 실행은 앱 핸들러에서 차단한다. 인력·업무 보관 표시 계약은 유지하며 새 계산·조회·자동 재실행 없음. |
| `goal-agent/tests/test_dashboard.py observation / DashboardExplanationTests` | 메모리 관찰 → 제한 이후 항목/장문/공백 보존, 수락 전 원문 비공개, 월·조직·비교 불일치, 잘못된 comparisonKey, 조직 내/조직 간 중복 ID, 부분 항목, 누락 목록/건수, 조회 불가/빈 범위 검증. 메서드는 `test_all_accepted_and_reviewing_items_are_returned_without_text_loss`, `test_accepted_scope_identity_status_and_full_reason_are_required`, `test_invalid_row_comparison_cannot_relabel_a_card_as_current_master`, `test_duplicate_accepted_ids_within_and_across_organizations_are_ambiguous`, `test_unavailable_and_threshold_empty_remain_distinct`, `test_partial_invalid_items_do_not_hide_other_valid_accepted_reasons`, `test_missing_case_lists_or_counts_are_not_confirmed_as_empty`. 실패는 AssertionError, 외부/파일 부작용 없음. |
| `goal-agent/tests/test_facts.py observation`와 보고 항목 코드 검증 | 합성 수락/월간/과거/차이 근거 → `test_selected_report_item_codes_keep_exact_names_and_require_typed_amounts`, `test_report_item_code_exceptions_follow_selected_observation_and_exact_name`, `test_only_known_structured_report_paths_allow_item_codes`, `test_report_item_markdown_and_compound_particles_preserve_numeric_guards`, `test_numeric_and_financial_item_names_cannot_bypass_direct_number_validation`. 실제 B2B/5G 항목명·짝맞는 Markdown·조사 조합의 오탐을 해소하면서 이름 밖 금액·비율, 미인용/변형 이름, 임의 경로·수락 전 상태, 숫자·금액 문장으로 된 항목명의 검증 우회를 거부한다. 실패는 AssertionError, 메모리 외 부작용 없음. |
| `goal-agent/web/explanation-answer-data.test.js fixture`와 검증 함수 | 합성 근거 → `genericObservation`, `citationBoundary`, `sourceBasisMismatch`, `selectedObservation`, `explicitEmptyOnly`, `partialAcceptedCards`, `missingGapWithReason`, `identityBoundaries`, `partialTraceScope`. 일반/단건 원천 계약, 인용·현재 실행, 명시적 빈 items, 부분 유효, 금액 null, 중복/충돌을 검증한다. 실패는 AssertionError, 메모리 외 부작용 없음. |
| `goal-agent/web/pnl-home-view.test.js fixture / fullAcceptedReasons / acceptedCoverage / unavailableAcceptedCoverage` | 합성 홈 → 네 번째 이후 수락 원문·장문/줄바꿈 전체 표시, 원천/표시 건수 분리, 구 축약 안내, 부분·불가 상태, 비교표 앞 관련 원문을 검증한다. 기존 기준/조직·계획·잠금 테스트도 유지한다. 실패는 AssertionError, 메모리 렌더링 외 부작용 없음. |
| `goal-agent/web/pnl-answer-view.test.js explanationFixture`와 신규 검증 함수 | 단독 소명 합성 응답 → `standaloneExplanationAnswer`, `standaloneExplanationScope`, `standaloneExplanationStatuses`, `partialExplanationNotice`, `explanationWithoutGap`. 기존 fixture 기반 `visibleAcceptedReason`/`acceptedReasonMissingIdentity`는 기본 노출 전체 단락·정밀 차액·같은 기준 CTA·식별자 결측을 검증한다. 실패는 AssertionError, 파일·조회·모델 부작용 없음. |
| `goal-agent/web/pnl-answer-view.test.js overlappingResponseFixture`와 혼합 검증 함수 | 월간·별도 소명이 일부 겹치는 합성 쌍 → `combinedCompanyResponse`, `combinedPartialOverlap`, `combinedExistingOnly`, `combinedStaleBasis`, `combinedConflictingId`, `combinedSingleSource`. 두 근거의 동시 표시, 실제 노출된 동일 원문만 중복 제거, 해석 1회, 추가 원문 없는 헤더 생략, 부분 안내 보존, 다른 기준/ID 충돌 거절을 검증한다. 실패는 AssertionError, 원본·외부 부작용 없음. |
| `goal-agent/web/pnl-answer-data.test.js originalQueryScope`와 `goal-agent/web/pnl-answer-view.test.js companyMonthlyResponseFixture`의 원 조회 범위 검증 | 원 조회 범위와 대표 조직이 다른 합성 월간 근거 → 원 조회 null/조직 ID/결측의 보존 및 `monthlyAllOrganizations`, `monthlyRestrictedScope`, `monthlySupplementIdentity`, `monthlySupplementValidation`, `monthlyAmbiguousScope`. 전사 월간 근거만 인용해도 대표 조직 밖 전체 수락 원문을 표시하고, 조직 한정·범위/근거 ID 결측은 확대하지 않으며, 다른 기간/비교/수락 전 원문은 제외한다. 추가 조직 원문에도 별도 소명과 같은 중복·충돌 규칙 및 부분 안내를 검증한다. 월간 근거의 중복 ID는 별도 근거로 되살리지 않고 대표·추가 원문 모두 제외하며, 전사 소명 범위 미확인·잘못된 ID를 소명 없음으로 표시하지 않는다. 실패는 AssertionError, 원본·외부·파일 부작용 없음. |
| `goal-agent/web/monthly-report-view.test.js fixture / visibleMonthlyAcceptedReason / rejectedMonthlyReasons / exactCaseLinks / unavailableExplanations` | 같은 근거의 보고 → 전체 단락·HTML 이스케이프·항목 차액·월/확정본·원문/후속 버튼, 수락 전 및 조직 조회 불가 제외, 부분/없음 상태를 검증한다. 실패는 AssertionError, 합성 데이터·메모리 렌더링 외 부작용 없음. |
| `goal-agent/web/app-workspace.test.js acceptedCaseReport / mountAcceptedCaseAnswer / acceptedCaseResponse / explanationOnlyRun` | 현재 합성 기준 → 같은 월간 소명 보고, 실제 카드 DOM, 같은 ID 원문 GET 응답, monthly_pnl 없는 explanations 완료 run을 준비한다. 실 API·모델·파일을 호출하지 않으며 메모리 상태/응답 큐만 변경한다. 카드 준비 실패는 AssertionError. |
| `goal-agent/web/app-workspace.test.js explanationOnlyAnswerCard / restoreExplanationOnlyAnswer / answerCaseRead / answerCaseFollowup / rejectAnswerCaseScope / rejectAnswerCaseResponse / monthlyReportCaseRead / rejectMonthlyReportCase` | 실제 앱 핸들러와 메모리 DOM/HTTP → 소명 단독 답변/복원·미인용 자료 제외, 같은 원문 GET, 입력 유지, 동일 ID 후속 검토, 기준·조직·상태·응답 불일치 중단, 보고 버전 검증을 확인한다. 실패는 AssertionError. 실제 네트워크·업무 발송·브라우저·산출물 없음. |
| `goal-agent/web/app-workspace.test.js prepareFreshExplanation`와 최신 원문 검증 | 오래된 홈의 빈/조회 불가/오류 상태와 최신 인용 원문을 메모리로 준비한다. `freshCaseBypassesStaleDashboard`, `freshCaseFollowup`, `freshCaseNeedsCurrentEvidence`, `monthlyCaseNeedsVerifiedScope`, `exactCaseAcrossObservations`, `freshCaseReadFailure`, `freshCaseSidebarFollowup`, `freshCaseLateResponse`, `freshCaseDuplicateClick`은 캐시와 별개인 최신 근거 재확인, 같은 ID의 카드/옆 패널 후속 검토, 미인용/수락 전/다른 범위/중복 거부, 관찰 간 동일 원문 허용, GET 실패 차단, 계정·확정본·epoch 변경 시 늦은 응답 폐기, 처리 중 중복 클릭 방지를 확인한다. 실패는 AssertionError, 실제 네트워크·모델·업무 발송·파일 부작용 없음. |
| `goal-agent/web/app-workspace.test.js wholeMonthlyCaseRun / wholeMonthlyAnswerCase / monthlyCaseQueryScope` | 대표 조직과 다른 조직의 수락 원문을 가진 전사 월간 완료 run을 메모리로 준비한다. 실제 공통 답변 DOM의 다른 조직 카드에서 같은 확정본·조직·소명 ID 원문 GET이 열리고 입력 초안이 유지되는지, 원 조회가 조직 한정으로 바뀐 뒤 이전 다른 조직 버튼은 거절하는지 검증한다. 실패는 AssertionError, 실제 네트워크·모델·업무 발송·파일 부작용 없음. |
| `goal-agent/web/panel-focus.test.js fixture`의 오른쪽 읽기 검사, `goal-agent/web/workspace-archive.test.js memoryStorage`의 소명 단독 보관 검사 | 원본 DOM 이동/위치·포커스 복원과 저장한 조직별 전체 수락 원문·정밀 금액·출처의 복원을 검증한다. 실패는 AssertionError. 실제 브라우저/스토리지·파일 대신 메모리 대역만 사용한다. |

`EXPLANATION_ANSWER`는 `basis`, `cards`, `evidenceIds`, `status`, 선택적 `message`, `planSubmissionVerified=false`를 가진다. 카드에는 `explanationId`, `item`, `answer`, `gapAmount`, `organization`, `year`, `month`, `comparison`, `evidenceId`가 들어간다. `gapAmount=null`은 항목 차액 미확인이며 수락 원문의 부재가 아니다. AVAILABLE의 message도 카드와 함께 보이고, UNAVAILABLE을 수락 0건으로 표현하지 않는다.

`pnl-answer-view.css`와 `monthly-report.css`는 원문 단락·항목 금액·조직/기간·같은 기준 동작의 위계를 제공하고 좁은 화면에서 카드를 위아래로 배치한다. 원문에 말줄임이나 줄 수 제한을 적용하지 않는다. 두 CSS는 기존 frontend의 PostCSS로 메모리 파싱했으며, 원문 표시·금액 결측·부분 안내·단독/혼합 답변은 위 렌더러 테스트로 검증한다. 검증은 파일·캐시·빌드 산출물을 만들지 않는다.

### 인력 단계형 입력과 계산 결과 대화 (2026-12-07)

이 절은 기존 인력 계산 계약을 유지하면서 기준·조건·결과의 입력 순서와 실제 계산 응답에 연결된 대화 표시를 명세한다. 구상 중 값은 적용 전 스냅샷이며, 모델의 조건 반영 완료와 서버의 계산 완료는 서로 다른 상태다. 이전 결과는 새 조건의 결과로 사용하지 않는다.

| 함수·파일 | 입력·출력·호출 관계·예외와 부작용 |
| --- | --- |
| `web/workforce-view.js workforceMarkup` | 초안·기준 조회·서버 결과·보기/선택·구상 상태 → 현재 기준 확인, 변경 조건 선택, 비교 결과 순서의 HTML. 조직/연도/기준/단위를 앞에 두고 상세 행 편집은 `workforceSettings`에 접는다. 결과가 없으면 결과 메뉴와 빈 보고서 프레임을 만들지 않는다. 기존 폼 ID·필드 속성·보고 렌더러를 유지하고 계산·조회·부작용 없음. |
| `web/workforce-view.js workforceBaselineMarkup` | 초안·목업 조회 상태·잠금 → 유효 목업이면 현재 인원·연간 단가/총액·출처를 먼저 표시하고 방식/연도는 접힌 변경 영역에 둔다. 직접 입력 또는 조회 실패는 필요한 기준 입력/상태를 표시한다. workforceBasis의 상위 폼과 기존 필드 계약을 유지하며 다른 시나리오 DOM 재생성·조회·금액 계산·예외 없음. |
| `web/workforce-scenario-view.js directionIcon / conditionValue / currentConditions / eventChoice / valueChoices / monthField` | 같은 운영안의 저장 조건·선택 방향/값·잠금 → 허용된 방향 아이콘, 저장 조건, 해당 이벤트, 단위가 붙은 빠른 선택/월 입력. 미입력은 빈값으로 유지하고 다른 이벤트나 기본 인원/월을 대신 선택하지 않는다. HTML 이스케이프 외 값 변경·계산·조회·예외 없음. |
| `web/workforce-scenario-view.js oneTimeCostHint` | 일회성 비용 입력·공통 단위 → parseWorkforceBudget가 확인한 명시적 0은 `0원 · 별도 일회성 비용 없음`, 양수는 workforceMoneyHint의 정확한 원 금액. 미입력/오류는 빈 안내로 두고 연간 단가의 양수 제약을 완화하지 않는다. 예외는 포착하며 계산·입력 변경·외부 부작용 없음. |
| `web/workforce-scenario-view.js compositionPanel / workforceScenarioStudioMarkup` | 공유 초안·실제 선택안·편집 스냅샷·잠금 → 채용/퇴직/급여 조정/변경 없음, 필수 인원/월/비율, 접힌 선택 단가/일회성 비용·유형, `조건 적용하고 비교` 동작. 필수값 결측은 안내와 적용 잠금으로 표시한다. keep의 해당 안 초기화를 명시하고 다른 안·값을 변경하지 않는다. 렌더 외 계산·네트워크·예외 없음. |
| `web/app.js refreshWorkforceComposerControls` | 현재 구상 모드·편집값·revision·실행 상태 → 필수값 안내·적용 버튼 disabled와 금액 도움말 textContent. 채용/퇴직은 인원과 월, 급여 조정은 비율과 월을 확인하고 금액은 workforceMoneyHint로 정확한 원값을 보여 준다. 빈 별도 단가는 기준 상속, 빈 일회성 비용은 추가 비용 없음으로 구분하고 명시적 0원도 비용 없음으로 안내한다. 입력 DOM·포커스·공유 초안·계산 결과를 바꾸지 않고 API·예외 없음. |
| `web/app.js syncWorkforceEditingLocks / hasPendingWorkforceEdit` | 현재 구상/보조 편집 dirty·허용 편집 경로 → 해당 편집기 밖 공통/다른 입력 경로의 잠금 또는 변경 거부 여부. syncWorkforceEditingLocks는 잠금 전 disabled 상태를 메모리에 보존해 적용/취소 뒤 기존 잠금을 복구한다. hasPendingWorkforceEdit는 허용 경로 외의 미반영 값이 있으면 적용/취소 안내만 표시한다. 입력 포커스·값·DOM 구조·공유 초안은 보존하고 계산·조회·예외 없음. |
| `web/app.js sendPrompt / handleClick`의 편집·반응형 전환 | 인력 요청/동작 → 미반영 편집이 있으면 자연어 변경을 Error로 거절해 API 전송 전에 현재 입력을 보존한다. 원인표의 조건 수정은 해당 시나리오/이벤트를 선택하고 채팅 표면을, 결과 보기 키워드는 대시보드 표면과 해당 결과 위치를 연다. 화면 전환만으로 계산하지 않고 기존 사용자 문장·조건을 유지한다. 기존 요청 외 새 네트워크/파일 부작용 없음. |
| `web/app.js handleInput / handleChange / handleKeydown`의 구상 값 반영 | count/month/ratePercent/annualCostPerPersonWon/oneTimeCostPerPersonWon/hireType → 현재 편집 스냅샷과 dirty 상태. 금액 input도 즉시 보존하므로 blur 없는 Enter가 이전 값으로 계산하지 않는다. 부분 제어 갱신 뒤 명시 적용에서 기존 commitWorkforceComposer를 호출한다. IME/Shift+Enter·busy/run 적용은 막고 미반영 조건이 있으면 운영안/입퇴사 select를 이전 선택으로 되돌린다. 상태/DOM과 기존 명시 적용 외 새 부작용 없음. |
| `web/workforce-chat-view.js workforceChatMarkup / chatStatus / keywordButton` | 현재 초안·선택안·실제 결과·진행/오류·편집 상태 → 현재 운영안, 짧은 상태, 확인된 연간 추가 비용, 주요 동작과 접힌 기준/세부 보기. 계산 대기·오류·선택 결과 결측에는 비용을 만들지 않는다. 기존 인라인 편집과 예문 동작을 유지하며 원 금액을 exactWon/exactEok로 표시한다. 렌더 외 계산·상태 변경·조회·예외 없음. |
| `web/workforce-chat-view.js inlineEditorMarkup`, `web/app.js handleClick`의 보조 편집 취소 | 유효 편집 스냅샷 → 정상/dirty/오류에 모두 표시하는 data-workforce-inline-cancel 버튼. 실행 중에는 잠그며 클릭 시 editor를 비우고 현재 공유 초안으로 renderWorkforceChat와 답변 잠금을 갱신한다. 미반영 입력만 취소하고 적용된 초안·계산 결과는 보존한다. API·계산·파일 부작용·예외 없음. |
| `web/workforce-answer-view.js receiptMoney / receiptQuantity` | 서버 원 단위 문자열·선택 부호 또는 인원/M/M 정수·단위 → 정확한 원값/title과 억원 표시 또는 정수 단위 HTML. 결측·잘못된 값은 미확인이며 영으로 보충하지 않는다. 금액 합산·차이 계산·예외·외부 부작용 없음. |
| `web/workforce-answer-view.js receiptInputMoney` | 서버 단가/일회성 비용의 원 단위 문자열 → 자릿수에 맞는 원/만원/억원 표시. 기존 formatWorkforceMoney로 반올림 없이 단위를 바꾸고 변환 범위 오류는 정확한 원 표기로 보존한다. 결측은 미확인이며 비용 곱셈·합산·예외 전파·외부 부작용 없음. |
| `web/workforce-answer-view.js checkedReceiptResult` | 서버 결과·선택안 ID·당시 초안 → kind/unit/effectType·연도·시나리오 개수/유일 ID·정규화 입력 연결을 확인한 선택 결과와 입력 또는 null. 잘못된 선택을 다른 안으로 바꾸지 않는다. 전체 초안과 결과의 동일 실행 연결은 호출자가 보장한다. 예외·계산·변경·외부 부작용 없음. |
| `web/workforce-answer-view.js receiptSource / receiptConditions / receiptBaseline` | 당시 초안·완료 결과·기준 조회 → 목업/직접 입력/미확인 출처, 입퇴사/조정 조건, 서버가 사용한 기준 연도·연간 기간·인원·연간 단가. 조건 세 개를 먼저 표시하고 나머지는 접어 모두 보존한다. 빈 입퇴사 목록의 명시 현행 유지와 선택되지 않은 운영안을 구분한다. 완료 전 비용은 초안 단위에서 원 금액으로 추정하지 않는다. 단가/일회성 비용은 receiptInputMoney로 읽고 기준 단가의 원값을 title에 보존한다. 빈 인원/월을 채우거나 총액을 인원으로 나누지 않으며 예외·외부 부작용 없음. |
| `web/workforce-answer-view.js receiptMetrics / receiptMonths / receiptComparison` | 검증된 선택안·전체 계산 응답·선택 ID·잠금 → 연간 추가 인건비/M/M/비용에 따른 이익 영향·연말 인원, 열두 달 표, 운영안별 서버 비용/투입량/조건 판정 버튼. 월 중복/누락은 표 대신 확인 안내를 표시한다. 순위·추천안·합계·매출/생산성 효과를 만들지 않고 예외·외부 부작용 없음. |
| `web/workforce-answer-view.js receiptInterpretation` | 같은 실행의 모델 설명 문자열 → 전체 단락을 이스케이프한 접힌 설명 또는 빈 문자열. 수치를 추출하지 않고 HTML/링크를 실행하지 않으며 예외·외부 부작용 없음. |
| `web/workforce-answer-view.js workforceAnswerMarkup` | 당시 조건·계산 응답·상태·안내·해석·잠금·펼침 → 완료 시 비교 결과 바로가기와 접힌 계산 상세. 검증된 완료 응답만 상세 수치에 사용하며 대기·입력 필요·오류에서는 당시 상태를 표시한다. 계산·DOM·API·예외 없음. |
| `web/app.js workforceAnswerSnapshot` | 명시 표시 상태·같은 실행 해석 → 현재 초안·기준 조회·선택안·오류/안내의 독립 사본과 ready일 때만 현재 workspace.result. previousResult는 포함하지 않는다. 순수 사본 외 계산·조회·저장·예외 없음. |
| `web/app.js addMessage`의 인력 답변 | 현재 실행의 workforceResponse → workforceAnswerMarkup → 한 대화 본문과 당시 revision/epoch/계정/분석/resultRef. 이전 인력 답변은 당시 사본을 유지하고 행동 버튼을 잠근다. 범용 답변 동작을 인력 카드에 중복 추가하지 않는다. 대화 DOM·스크롤·메모리 사본을 갱신하며 파일·업무 쓰기 없음. |
| `web/app.js syncWorkforceAnswer` | 최신 인력 답변 사본·현재 workspace/state → 동일 revision/epoch/계정/분석/화면과 ready resultRef 일치 여부를 대조한 본문·동작 잠금. 같은 완료 결과의 선택안만 갱신하고 이전 조건의 수치를 최신 값으로 바꾸지 않는다. 실행/미반영 편집 중에도 버튼을 잠근다. DOM·선택 사본 외 API·계산·저장·예외 없음. |
| `web/app.js pollRun`의 인력 계산 연결 | 완료 모델 실행·적용된 patch·현재 입력/결과 → 대기/조건 반영/입력 필요/오류 카드. COMPLETED/PARTIAL 외 실행 상태나 적용 실패는 이전 결과 유무와 무관하게 error이며 모델 오류를 새 답변에 표시한다. autoCalculate이면 기존 사전 검증과 perform(calculateWorkforce)를 실행한 뒤 같은 답변·revision/epoch/계정/분석일 때만 ready/needs-input/error 사본으로 갱신한다. 계산 응답 금액은 기존 기준/조건 검증을 통과해야 한다. 기존 폴링·순수 계산·DOM/보관 계약 외 새 업무 쓰기 없음. |
| `web/app.js setBusy / invalidateWorkforceResult / clearAnalysisSession`의 인력 답변 수명 | 실행 잠금·초안 변경·세션 초기화 → 최신/과거 카드 동작 잠금 재확인 또는 현재 답변 연결 해제. 과거 카드의 버튼이 새 계산/현재 조건을 제어하지 않게 하고 이전 숫자는 당시 사본으로 남긴다. 기존 메모리·DOM 초기화 외 파일·업무 쓰기 없음. |
| `web/workforce-answer-view.test.js receiptFixture`와 상태/정밀도 검증 | 같은 정규화 입력·선택안·정밀 서버값의 합성 응답 → 완료 카드, 대기/입력 필요/실패/조건 반영에서 이전 결과 숨김, 구체 누락 입력, 현행 유지, 잘못된 계약/중복 ID/다른 연도/없는 선택, 금액·M/M 결측, 큰 소수·단위 변환, 출처, 서버 비교 순서, 월 누락, 전체 해석·조건, 잠금·이스케이프·입력 불변을 검증한다. 비용을 독립 재계산하거나 실제 API·인력·파일을 사용하지 않으며 실패는 AssertionError. |
| `web/workforce-chat-view.test.js inlineFixture`의 간결한 대화 검증 | 시작 동작·질문 순서·결과 바로가기와 접힌 보조 설정을 검사한다. 기존 인라인 입력·단위·운영 조건·취소·실행 잠금도 검증한다. 실패는 AssertionError. 메모리 렌더링 외 부작용 없음. |
| `web/workforce-scenario-view.test.js studioDraft`와 `web/workforce-view.test.js`의 단계형 입력 검증 | 합성 초안·편집값·목업 기준 → 필수 인원/비율과 월의 적용 조건, 정확한 원값·단위, 시작 동작과 결과 우선 배치, 고정 필드·숨긴 양식 상태 보존을 검증한다. 실패는 AssertionError. 메모리 렌더링 외 파일·브라우저·실제 업무 접근 없음. |
| `web/app-workspace.test.js receiptSimulationResult / workforceReceiptBodies` | 기존 합성 월별 응답에 정규화 입력·단위·비용 가정 출처를 붙인 두 운영안, 메모리 대화에서 실제 인력 본문 요소 목록 → 통합 검증 자료. 비용을 다시 계산하거나 실제 네트워크·브라우저·파일을 사용하지 않는다. 메모리 객체 생성/읽기 외 부작용·예외 없음. |
| `web/app-workspace.test.js composerMoneyEnterUsesTypedValues / composerRequiredValuesAndDirtySelection` | 실제 input/change/keydown/click 핸들러 → blur 없는 금액 Enter의 최신 원 금액·한 번 계산, 필수 인원/월을 채운 뒤 같은 적용 버튼 활성화, 미반영 입력의 select 전환 거절·이전 선택 보존·취소 후 전환을 검증한다. 실패는 AssertionError, 메모리 DOM·합성 요청 외 부작용 없음. |
| `web/app-workspace.test.js workforceChatReceiptLifecycle / workforceReceiptHistoryLocks / workforceReceiptMissingAndFailed` | 실제 모델 완료 폴링·지연/실패 합성 계산 응답·대화 DOM → 같은 본문의 pending→ready, 현재 비교안 선택의 무계산 갱신, 과거 답변/변경 초안의 버튼 잠금과 당시 수치 보존, 적용월 누락과 계산 실패 구분·과거 금액 숨김을 검증한다. 실패는 AssertionError, 실제 모델·API·업무 쓰기·파일 부작용 없음. |
| `web/app-workspace.test.js workforceModelFailureDoesNotReuseReceipt` | 직전 계산 결과·실패한 모델 실행 → 새 답변은 오류와 실제 오류 설명을 표시하고 이전 금액을 숨기며 현재 결과 객체는 보존하고 실행 상태를 해제하는지 검증한다. 실패는 AssertionError, 메모리 DOM·합성 요청 외 실제 모델·API·파일 부작용 없음. |
| `web/app-workspace.test.js workforcePendingEditsStayInPlace / workforceResponsiveEditingNavigation` | 실제 이벤트·메모리 초안·반응형 표면 → 미적용 입력 동안 공통 기준/단위/행 추가/다른 편집기/자연어 변경 잠금, 취소 후 원 값·제어 복원, 일회성 0/0원/0만원의 동일 비용 없음, 원인표 수정의 채팅 열기·결과 보기의 대시보드 열기를 검증한다. 실패는 AssertionError, 실제 API·브라우저·파일 부작용 없음. |
| `web/app.js handlePointerDown / handleKeydown`의 보조 입력 취소 | 활성 취소 버튼의 pointerdown 또는 미조합 입력의 Escape → pointerdown 기본 동작을 막아 blur/change 자동 적용 전에 취소를 보장하고, Escape는 editor를 비운 뒤 현재 공유 초안으로 보조 입력과 답변 잠금을 복원한다. busy/run에는 취소하지 않는다. 입력 DOM/포커스 외 초안·결과 변경·계산·API·예외 없음. |
| `web/app-workspace.test.js workforceInlineCancelPreventsBlurCommit`와 내부 `preventCancelBlur` | 실제 pointerdown/click/keydown 핸들러·작성 중인 기준 입력 → 취소 전 blur 방지 여부를 기록하고 클릭/Escape 뒤 원래 초안·기준값·요청 횟수가 보존되는지 검증한다. 실패는 AssertionError, 메모리 이벤트·객체 외 실제 API·파일 부작용 없음. |

`workforce-chat-view.css`의 답변 카드와 인력 입력 CSS는 조건·서버 수치·출처·상태·다음 행동의 위계를 제공한다. 미완성 입력과 미확인 결과를 실제 영 값이나 계산 완료로 표현하지 않으며 원 단위 정밀도와 기존 계산 API 계약을 유지한다.

인력 화면의 시작·결과 동선은 `openWorkforceEntry → renderDashboard / renderWorkforceChat → workforceEntryMarkup / workforceChatMarkup`으로 이어진다. `workforceResultNavigation`은 계산 결과가 있을 때 보기를 표시한다. 예시 시작은 기존 초안을 유지하며 대화의 예시를 펼치고, 직접 입력은 대시보드의 조건을 연다. `calculateWorkforce`는 `resultFocus`가 지정된 요청에서 검증 성공 후 해당 결과 화면을 표시한다. 자연어의 명시된 상세 보기는 유지하고 일반 비교는 상단 요약으로 이동한다. `renderDashboard`는 재렌더링 전 펼친 보고서 항목을 기억하고 `syncWorkforceAnswer`는 최신 답변의 계산 상세 펼침을 보존한다. 시작 버튼 자체는 질문이나 계산을 실행하지 않는다.

| 함수 | 입력·출력과 호출 관계 |
| --- | --- |
| `web/workforce-state.js hasCompleteWorkforceBaseline / applyWorkforcePatch`, `web/app.js applyWorkspaceSelection` | 채팅 변경에 기준 인원과 인당 연간 단가가 모두 있으면 목업 조회·행 복사를 생략하고 검증 후 두 값을 적용한다. 한 값만 바꾸면 선택한 목업의 나머지 값을 사용한다. 유효하지 않은 수치는 기존 오류 처리로 전달하며 업무 데이터는 바꾸지 않는다. |
| `web/workforce-state.js workforceExampleDraft`, `web/app.js runWorkforceExample / openWorkforceEntry` | 각 예시 단계와 현재 연도·손익 연결·표시 단위 → 독립 예시 초안 → 기존 계산 API → 별도 결과. 기존 초안·계산 결과·보기는 탭에 보관했다가 복귀 시 복원한다. 예시 결과는 자동 보관하지 않으며 잘못된 단계 또는 계산 오류는 기존 안내 경로로 표시한다. |
| `web/app.js hasPendingAllocationEdit / focusWorkforcePreview / handleChange`, `web/workforce-view.js workforceMarkup` | 월별 배치 선택 → 기존 양식을 항상 표시하고 입력 섹션으로 이동한다. 전환할 확정본 또는 연도가 바뀌면 미적용 배치의 적용·취소를 안내하고 선택·작성 내용을 보존한다. 같은 범위의 월별 보기 전환은 작성 중인 운영안의 값을 유지한다. 예외 및 업무 저장 없음. |
| `web/app.js openWorkforceReport` | 완료된 서버 결과·선택/기준안·선택월 → 동일 기간의 보고서와 열린 보고서의 고정 사본. 미완료 또는 미적용 조건은 안내하며 계산·파일을 새로 만들지 않는다. |
| `web/app.js openAuth / loadAccounts / showPlatformLogin` | 연결한 계정은 모달에서 표시한다. 로컬 개발 계정 선택이 허용되면 목록을 조회하고, 공용 서버·개발 목록 접근 거부는 같은 탭의 `/#/login`으로 안내한다. 서버에 계정 인증을 직접 시도하는 동작은 기존 로그인 경로를 사용한다. |
