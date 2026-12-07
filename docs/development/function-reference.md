# 프론트·이슈 수정 및 보고서 연결 함수 명세

## P&L Agent 업무 예시와 위임 점검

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
| `clearBasisResult` / `clearAnalysisSession` | 기준 변경 시 현재 대화/대시보드 보기를 유지한다. 계정 초기화는 대화 보기로 돌아오며 이전 대화·초안은 폐기한다. |
| `addMessage` / `pollRun` | 본문은 `chatContent` 단일 영역에서 맨 아래로 이동한다. 모델의 화면 선택 후 답변이 추가되면 대화 보기로 돌아와 좁은 화면에서도 답변을 표시한다. |
| `openWorkspace(view,options)` | `control`을 열 때 현재 조직 ID를 조회된 조직 목록과 대조해 월별 필터에 전달한다. 모델의 월별 차트·표 요청은 도구 설명에서 `control`로 구분한다. 기존 화면 이동·인력 초안·요청 검토 동작은 유지한다. |
| `restoreConversation` / `sendPrompt` | 기준·계정·대화 초기화 시 예시를 닫고, 실제 실행 시작 성공 시 대화 보기를 표시한다. 늦은 응답은 기존 수명 검증으로 폐기한다. |

## 2026-12-07 플랫폼 업무 헬퍼

모델 설정: 독립 `goal_agent.config.Config.model` 기본값은 `gpt-5.6-sol`이다. `load_config`는 기존처럼 환경변수 → 선택 dotenv → 기본값 순서로 읽는다. Docker overlay는 모델을 명시해 전달한다. 플랫폼 AI는 GPT-5의 기존 Chat Completions·JSON 경로, 독립 Agent는 Responses 도구 호출 경로를 사용한다. 모델·추론 수준만 변경하며 도구 권한과 업무 API 주소는 유지한다.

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

아래 경로는 `goal-agent/` 기준이다. 기존 플랫폼은 읽기 전용 참고 출처이며 이 연결은 독립 Agent에만 추가한다. 호출은 `open_workspace(workflow) → 요청 목록 GET → 사용자 초안 → 미리보기 POST → 최종 버튼 → 권한·상태 재검증 → 고정 원 서버 POST → 처리 상태 GET` 순서다. 모델은 화면만 열고 발송·승인을 호출하거나 완료를 주장하지 않는다. API·권한·기간 상세는 [도구 계약](agent-tool-contract.md), 검증 범위와 플랫폼 참고 출처는 [구현 기록](pnl-decision-agent.md)에 둔다.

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
| `useInsightSummary/loadActiveSummary/inactiveSummaryScope` / `App.insightSummaryScope` | 인사이트 화면의 기획 사용자 범위에서만 메뉴 요약을 조회. Agent 진입·새로고침의 무관한 요약 호출을 제거하고 화면 이탈 후 늦은 응답은 폐기. DB 쓰기 없음. |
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

| 프론트 정의 (`frontend/src/app/`) | 입력·출력·호출 관계와 부작용 |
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
| `App.loadDecisionAgentPanel` | 메뉴 진입 시 새 패널 동적 import. 기존 역할별 route guard 유지 |

신규 검증은 `backend/.../decisionagent/*Test.java`, `ai/tests/test_decision_agent*.py`,
`frontend/src/app/decision-agent-api.test.js`에 있다. 테스트 생성과 실제 실행 여부는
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

정의 경로는 `frontend/src/app/` 기준이다. 모든 HTTP 호출은 기존 인증 클라이언트의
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
| `App.loadOrgImprovementPanel` | org-improvements 진입 → 조직 개선 업무 화면 지연 로드. 기존 org-* 역할별 라우트 가드를 사용 |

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

정의 경로는 `frontend/src/app/` 기준이다. 질문 화면은 확정 마스터만으로도 조회할 수 있고,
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
| `graph.Agent.model_node/observe/tool_node/execute` | 신규 인사이트·과거 월·저장 틀 미리보기 도구를 모델에 제공. `read_evidence`는 기존 관찰 재사용, 동일 원문 관찰은 같은 ID 보존. 종료 직전 모델 호출은 실제 근거의 최종 답변에 예약. 틀 미리보기 성공 시 `reportTemplateSelection`만 선택하고 파일 저장은 실행하지 않음. |
| `facts.fact_catalog/collect_facts/render_answer` | 일반 금액·인사이트 계획 차이·보고서 정확 `won`·기준 월·명시적 응답 건수를 각각 WON/PERCENT/PERCENT_POINT/PERIOD/COUNT로 구분. 워터폴 amount·기여 합계 total·항목명·영업이익률 %와 차이 %p를 실제 DTO 경로에 연결. 보고서 반올림 value·delta·missing 셀은 수치로 승격하지 않음. 자연어에는 간결한 값만, `answerFacts`에는 경로·조직·단위를 유지. |
| `business._objects/_insight_period/_check_template_tree` | 객체 배열·인사이트 기간·저장 틀 트리 검증. SQL/query/qspec/metricId와 다른 기간의 틀은 거부. 외부 호출 없음. |
| `BusinessClient._historical_basis/_completed_insight_run` | 과거 연월 또는 선택 마스터 → 비교 전용 기준/최신 완료 실행. GET만 수행, 현재 목표 기준 변경 없음. |
| `BusinessClient._assert_report_basis/_stored_template/template_preview/template_export` | 저장된 틀 ID·버전·기준 → 월간 미리보기 JSON/XLSX bytes. 마스터·보고서 기간·source를 대조하고 기존 읽기 전용 POST만 호출. SQL 입력·서버 파일·업무 DB 저장 없음. |
| `app.create_app.lifespan/session_is_live/check_session_after_wait` | 메모리 수명과 네트워크 대기 후 세션 유효성 검사. 서버 종료·로그아웃 후의 늦은 응답/작업 차단. |
| `app.create_app.login/create_analysis` | 동시에 처리 중인 예약까지 세션·검토안 상한에 포함. 실패 시 예약 해제, 동일 세션 중복 로그인 차단. |
| `app.create_app.settle_run/run_finished` | 완료·실패·시작 전 취소를 한 번만 반영하고 busy/revision/작업 정리. API 쓰기 없음. |
| `app.create_app.report_templates/template_preview/template_export` | 소유 검토안·expectedRevision·저장 틀 ID/버전 → 업무 자료 조회·안전한 attachment. 대기 후에도 revision·세션 검사. 사용자 SQL 필드 거부. |
| `web/review-flow.js startReview/recalculateAndReview/sameRevision/templateSelectionUpdate` | 계산 성공의 새 revision으로 Agent 재판단 연결. 틀 선택은 selectedRunId로 같은 실행 재렌더와 새 실행의 재선택을 구분. 모델 실패와 계산 성공을 분리하고 문서 버전 불일치 차단. |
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
| `web/review-cases.js reviewCases/formatWonEok/filterReviewCases/reviewCaseCounts` | 실제 관찰 → 같은 사건의 화면 모델·원값을 보존한 억 단위 정수 표시·확보한 자료 검색·범위 내 건수. API 호출·업무 저장·금융 금액 재계산 없음. |
| `web/review-cases.js textValue/moneyValue/identifier/caseStatus/sameBasis/caseBalance/caseMonths/acceptedExplanations/baseCase/withDetail/explanationCase/connectPlanningReviews` | 원천 형식·기준·실행·소명 ID를 확인하고 조직 원문/기획 메모/자동 해석을 구분. 계획 차이는 정산 잔액으로 변환하지 않으며, 추정·결측·거래 반영액 미확인을 유지. |
| `web/review-view.js statusBadge/periodLabel/money/reviewListMarkup/claimMarkup/planningMarkup/monthTableMarkup/approvalMarkup/reviewDetailMarkup/reviewEmptyMarkup/reviewSummaryMarkup` | 정규화 사건 → 이스케이프된 목록·검토 카드·원문·월별 표·독립 승인 단계·임시 메모. 새로운 판정·승인·재무 계산·파일 생성 없음. |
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
| `web/presentation.js formatEok/evidenceFacts`, `web/review-cases.js formatWonEok` | 공통 표시 함수 호출. 근거의 단위가 명시된 경우에만 화면 수치를 정수로 바꾸고, 인용 원문과 기간·건수는 그대로 유지. |
| `web/app.js money/moneyMarkup/renderAnalysis/renderScenarios/reportMarkup/renderBriefing` | 억 단위 서버 값 → 단위를 포함한 요약 문자열 또는 이스케이프 HTML. 원 입력·API 요청은 그대로 사용. 반올림된 개별 값을 정확한 등식으로 보여 주지 않고 조건부 전망 관계로 설명. |
| `web/review-view.js connectionEvidence` | 실제 evidenceIds·소명 식별자·조직·대상 월 → 연결된 조직 설명·월별 관찰·같은 소명의 검토 의견. 문장 유사도·계획 차이로 인과관계 또는 효과 확인을 만들지 않음. |
| `web/review-view.js linkedNumbersMarkup/connectionProofMarkup` | 연결 정보 → 대표 월별 관찰과 펼칠 수 있는 연결 기준. 분석 기준본과 각 월 원천 기준본을 구분하며 금액 합산·상태 변경 없음. |
| `web/review-view.js reviewSummaryMarkup/reviewDetailMarkup` | 확보한 cases로 연결 건수 계산 → 3단 근거 카드. 조회 목록만 있는 건은 미연결로 표시. 전체 월별 수치·승인 단계는 기본 접힘. |

`moneyMarkup`의 `.money-unit`은 시나리오/브리핑 라벨의 줄바꿈 스타일과 분리한다. 계획·실적 정밀값은 서버에 남고 화면의 정수 표시는 조회 범위와 출처 연결을 읽기 위한 요약이다.


### 단일 보고서 구성 (2026-12-02)

이 절의 `app.js` 목표 화면·키워드 칩 연결은 이전 구현 기록이다. 2026-12-03에 해당 UI 함수와 진입점을 제거했다. 보존된 순수 표시 모듈·백엔드 계약의 명세는 유지하며 현재 화면의 호출 관계는 아래 「대시보드와 상시 대화」를 따른다.

- `web/app.js changeWorkspace`와 화면 탭 상태·이벤트를 제거했다. `renderReviewWorkspace`는 현재 보고서 안의 근거 부분만 갱신한다.
- `renderReportFollowup(selected)`는 선택 소명의 질문·초안 DOM을 `decisionNextBody`로 이동하고, 기존 소명 해석은 접힌 세부 근거로 둔다. 동일 ID의 입력을 복제하지 않으며 메모는 기존 탭 메모리와 사건 키를 사용한다. `missingInformation`만 추가 확인 목록으로 표시하고 승인 결정은 생성하지 않는다.
- `submitGoal`의 새 분석은 기존 `INITIAL_REVIEW`와 소명 연결 요청을 합친 한 번의 `sendPrompt`로 시작한다. 기존 분석의 목표 변경·재계산은 원래 revision 검증과 재판단을 유지한다.
- `toggleConversation`은 단일 보고서의 보조 대화만 여닫는다. 분석·기준본·선택 소명을 변경하지 않는다.

### 키워드 요청과 구조화 판단 (2026-12-02)

이 절의 `app.js` 목표 화면·키워드 칩 연결은 이전 구현 기록이다. 2026-12-03에 해당 UI 함수와 진입점을 제거했다. 보존된 순수 표시 모듈·백엔드 계약의 명세는 유지하며 현재 화면의 호출 관계는 아래 「대시보드와 상시 대화」를 따른다.

호출 흐름은 `intentForm → submitIntent → buildKeywordRequest → sendPrompt/startReview → graph.Agent → finish_answer → public_analysis → verifiedDecisionBrief → renderAnalysis`다. 로그인·기준 확인 전 요청은 탭 메모리에 보존하며, 칩은 문구만 보조하고 실제 도구 선택을 대신하지 않는다.

| 모듈·함수 | 입력·출력·호출 관계·예외·부작용 |
| --- | --- |
| `web/keyword-intent.js validatedInput/toggleKeyword` | 문자열·허용 키워드 → 최대 180자의 원문과 독립 칩 추가·제거 결과. 앞뒤 공백 외 원문·숫자를 유지하고 잘못된 형식·길이·키워드는 Error. API·모델 호출, 목표·기간 변경 없음. |
| `web/keyword-intent.js buildKeywordRequest` | 짧은 요청 → 원문을 JSON으로 구분한 최대 800자 LangGraph 요청. 형식·이스케이프 후 길이 초과는 Error. 고정 기준·숫자 인용·미확인 안내를 요청하되 금액 파싱·도구 라우팅·자동 필터는 하지 않음. |
| `web/keyword-intent.js validText/verifiedDecisionBrief` | 공개 분석의 선택적 brief → 문장·배열·길이·실제 관찰과 답변 인용 ID를 확인한 복사본 또는 null. 없는 논점·핵심어 생성, 원문 수정, 외부 호출 없음. |
| `web/keyword-intent.js decisionBriefMarkup` | 검증된 brief → displayFactText로 실제 인용값만 정수 표시한 판단 근거·다음 행동의 이스케이프 HTML 또는 빈 문자열. 출처가 없는 응답을 화면 결론으로 보완하지 않음. |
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
| `web/workforce-decision-view.js reportHeader / reportScenarioSummary / workforceDecisionMarkup`의 보고서 | 계산 결과 또는 사전 확인한 reportContext → 연도·범위·목업/직접 입력·손익 확정월 출처, 선택한 운영안의 실제 입력 조건과 기존 원인/판정 보고서. 결과가 있으면 결과 출처를 우선하고 없는 값은 미확인/계산 전으로 표시한다. 최적안·효과·기준월·숫자를 추정하지 않으며 렌더 외 부작용 없음. |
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
| `web/pnl-home-view.js actions / relationMap` | 현재 월 자료·조직·선택 관계·잠금 → 입체 장식 구체 위의 중앙 전사 실적과 주변 조직/계획 차이/소명/인력 카드, 질문·기존 상세 진입 동작. data-pnl-scene/active는 모션·선택 연결선을 위한 표시 계약이며 인력 연결은 가정으로 구분한다. 장식 orb/plane/연결선은 aria-hidden과 pointer-events:none, 실제 숫자·버튼은 별도 평면 요소로 제공한다. 선택 관계는 aria-pressed로 표시한다. 화면 선택이나 모델 실행을 직접 수행하지 않고 마크업만 반환한다. |
| `web/pnl-home-view.js selectedOrganization / organizationTable` | 현재 월 조직 행·동일 월 계획 여부·선택 조직·잠금 → 계획·실적·서버 차액과 조직 선택 표. 계획 기간이 다르면 계획/차액은 숨기고 실적은 유지한다. 조직 식별자·이름·금액은 이스케이프하며 원본 순위·수치·정렬을 변경하지 않는다. |
| `web/pnl-home-view.js acceptedCases` | 유효 조직·현재 기준월·선택 조직 → 같은 연도/월·ACTUAL_VS_PLAN·ACCEPTED 항목만 조직과 함께 반환. 조회 가능한 조직의 검증된 전체 원문을 사용하되 표시 원문 수와 원천 수락 건수는 구분한다. 조회 불가 상태·잘못된 ID를 제외하며 원문 조회·추정·메모리 입력 변경 없음. |
| `web/pnl-home-view.js relationPanel` | 관계·현재 월 자료·선택 조직·잠금 → 선택 관계만 펼친 상세 패널. 조직 표, 서버 rank 1 미달액, 건수 제한 없는 수락 원문 카드, 인력 가정 진입을 구분한다. 관련 소명은 조직·차이 비교표 앞에 기본 노출하고 원천/표시 건수·부분 연결/조회 불가를 구분한다. 미완료 순위는 비교 가능한 조직 범위로 표시하고 없는 선택 조직·계획·소명은 상태로 표시한다. 새 순위·원인·예측을 계산하거나 실행하지 않는다. |
| `web/pnl-home-view.js pnlHomeMarkup` | 월간/월별 응답과 각 조회 상태·선택 관계/조직 → `currentMonthly / organizationRows / relationMap / monthlyTimelineMarkup / relationPanel`을 조합한 홈 HTML. expanded=false의 기본 홈은 관계도만, true는 전사 월별 차트 또는 선택 상세만 표시한다. 기존 출처 검증과 금액을 재사용한다. 표시 외 네트워크·계산·업무 실행 없음. |
| `web/app.js currentPnlHomeSnapshot / pnlHomeQuestion` | 현재 선택 기준과 조회 완료 자료·허용 관계·선택 조직 → 같은 ID/연도/월의 월간 snapshot 또는 null, 그 범위를 명시한 후속 질문 제목·본문. 잘못된 기준·조회 상태·조직 배열이면 재사용하지 않고 금액·원인·예측을 생성하지 않는다. 반환 외 부작용 없음. |
| `web/app.js selectPnlHome` | 관계·선택 조직 ID·입력 초점 여부 → 현재 자료의 조직을 확인한 뒤 상세 패널과 대화 문맥을 함께 갱신하고 반영 여부 반환. busy/run/다른 화면/없어진 조직이면 변경하지 않는다. 입력창을 변경하지 않고 선택 문맥만 갱신하며 소명 원문 요청을 취소한다. 메모리·DOM 외 모델 호출이나 업무 실행 없음. |
| `web/app.js openWorkspace / applyWorkspaceSelection`의 홈 문맥 | 기존 화면·preserveWorkforceScope 옵션·자연어 수정 조건 → 범위가 생략된 자연어 조건에는 현재 홈의 연도/조직을 effectivePatch로 합쳐 `applyWorkforcePatch`에서 한 번 검증·반영한다. 자연어에서 year/profitTarget을 명시하면 홈 값으로 덮어쓰지 않는다. 변경 초안은 한 번만 무효화하고 화면 전환에서 같은 범위를 다시 적용하지 않아 완료 실행의 revision을 유지한다. 기존 목업 기준 조회와 명시한 autoCalculate 경로를 사용하며 외부 쓰기 없음. |
| `web/app.js handleClick / renderDashboard / showWorkspace`의 홈 연결 | 관계/조직/질문/상세 버튼과 현재 화면 → `selectPnlHome`·기존 업무 화면·같은 조직 대화로 연결한다. 관계 선택은 문맥만 갱신하고 명시적 분석 버튼은 같은 문맥으로 모델 조회를 바로 실행한다. company 렌더에 relation/organizationId를 전달하고 오른쪽 대화는 같은 기준과 선택 내용을 표시한다. |
| `web/app.js setWorkspaceSurface(surface, focus = false)` | dashboard/chat과 선택적 초점 → workspace.surface·body의 data-workspace-surface·보기 버튼 aria-pressed를 갱신하고 반영 여부 반환. 잘못된 보기는 거절한다. CSS는 1000px 이하에서 한 영역만 표시하고 넓은 화면에서는 둘 다 유지한다. 직접 전환은 처리 중에도 허용하며 HTTP·DOM 재생성·입력/초안/기준 변경 없음. focus가 true면 해당 입력 또는 대시보드에 초점을 옮기고 필요한 만큼 스크롤한다. |
| `web/app.js handleClick / openWorkspace / selectTimelineMonth / openDashboardChat / selectPnlHome`의 보기 연결 | 수동 보기 버튼·화면 도구·월 선택·질문/소명 버튼 → setWorkspaceSurface를 호출한다. 관계 탐색은 현재 대시보드, 질문/소명은 대화, 월·상세·도구의 화면 열기는 대시보드로 연결한다. showWorkspace는 현재 보기를 보존하며 기준 변경·세션 초기화는 dashboard로 되돌린다. 보기 전환은 기존 대화·입력·시나리오·조회 DOM을 폐기하지 않는다. |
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
| `canRun / syncControls / onToggle / onEnvironmentChange` | 수동 정지·모션 감소·정밀 포인터·탭 노출 → body의 running/paused와 모션 버튼 disabled/aria-pressed/문구. 환경 변경 시 프레임을 정리하고 수동 정지 선택은 메모리에서 유지한다. 클릭 기본 동작·전파는 막지 않는다. |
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

`panel-focus.css`는 native dialog 확대·배경 blur·넓은 표·접근성 초점과 모바일 크기를 제공한다. `pnl-home-view.css`는 노드/연결선·표 행의 호버·선택을 강조한다. pointer fine에서만 lift를 적용하고 reduced-motion/사용자 모션 정지 시 이동과 진입 애니메이션을 멈춘다.


### 제목 없는 관계도와 버튼 즉시 조회 (2026-12-04)

| 함수·파일 | 입력·호출·반환·제약 |
| --- | --- |
| `web/pnl-home-view.js pnlHomeMarkup / relationMap / relationPanel` | 기존 기준/관계/자료 → 별도 홈 제목·기준본 박스·캔버스 caption 없이 관계도와 선택 상세 표시. 펼침 상태는 작은 관계 탐색 + 해당 내용만 이어진다. gap은 같은 조직 비교표와 소명, organization 선택은 표 아래 관련 소명을 재사용. |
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
| `web/workforce-comparison-view.js unmetReason / executiveBrief` | 서버의 부족 M/M·초과 예산·조건 지원 결과 → 검토 우선안과 선정 근거, 조건 미설정/미충족/재계산 필요 상태. 동률은 함께 표시하고 목업/직접 입력 출처와 비용 효과의 한계를 펼쳐 확인하게 한다. 예외·부작용 없음. 두 운영 조건이 없으면 저비용만으로 우선안을 지정하지 않는다. |
| `web/workforce-comparison-view.js scenarioCards` | 계산 완료 운영안 목록·선택 ID·잠금 → 연간 투입량·추가비용·비용에 따른 이익 영향·판정의 선택 카드와 독립 복제 버튼. 최대 4개 또는 계산 중이면 복제 잠금. 예외·부작용 없음. 실제 선택·복제는 상위 앱이 처리한다. |
| `web/workforce-comparison-view.js comparisonValues / relativeComparison` | 선택안 ID·기준안 ID·선택월(0 연간, 1~12월) → 정확히 한 건으로 일치하는 서버 방향쌍과 기간의 차이 표시. 계약·금액·정수 검증 실패는 null/미확인 상태. 기준 ID를 생략하면 첫 다른 안을 표시하되 명시한 ID가 잘못되면 임의 안으로 바꾸지 않는다. 예외·부작용·클라이언트 차액 계산 없음. |
| `web/workforce-comparison-view.js workforceComparisonMarkup` | 서버 결과·선택/기준안·월·잠금 → 검토 요약, 운영안 카드, 기간별 대안 비교 HTML. 결과 종류·목록·ID의 유일성을 검사하고 선택 오류는 안내로 표시한다. 예외·부작용 없음. 서버의 비교값과 조건 지원 정보만 사용한다. |
| `web/workforce-view.js resultMarkup / workforceMarkup`, `web/workforce-decision-view.js workforceDecisionMarkup` | 기존 초안·결과·보고 문맥에 `referenceScenarioId` 전달 → 보고서 첫 부분의 대안 비교와 기존 비용 분해·조건·월별 상세 연결. 직전 계산 표시 또는 처리 중에는 비교 편집을 잠근다. 외부 호출 없이 표시만 수행하며 기존 손익 연결 범위를 유지한다. |
| `web/workforce-state.js duplicateWorkforceScenario` | 전체 초안·원본 ID → 독립 scenario/event ID, 40자 이내의 중복 없는 비교 이름을 가진 `{draft, scenarioId}`. 기준 인원·단가·조직·연간 조건·이벤트 가정을 깊은 복사로 보존한다. 잘못된 원본/이벤트·4개 상한은 Error. 원본 변경·계산·외부 부작용 없음. |
| `web/app.js duplicateWorkforceComparison` | 명시적 복제 버튼의 원본 ID → 독립 비교안 선택, 원본을 비교 기준으로 지정, 기존 payload/손익 범위 검증 후 `calculateWorkforce` 재실행. 반환은 Promise<void>. 처리 중·미적용 편집은 진행하지 않고 오류는 화면에 표시한다. 초안·revision·화면과 순수 계산만 갱신하며 기존 조건과 직전 결과를 보존한다. |
| `web/app.js renderDashboard / handleClick / handleChange`의 인력 비교 연결 | 비교 선택·복제·보고서 버튼과 기준안 select → 공유 선택 상태·동일 결과의 표시 또는 명시적 순수 재계산. 기준안 변경 자체는 서버 수치나 입력 초안을 변경하지 않는다. 처리 잠금과 미적용 편집 검사를 기존 경로와 함께 적용한다. |
| `web/workforce-executive-report.js readOnlyReportMarkup` | 내부 렌더러가 이스케이프한 HTML → 카드·조건 버튼 내용은 div/span으로 보존, 조작 버튼 제거, select의 선택 이름 고정, details 펼침, live DOM의 id/tabindex 제거. 예외·부작용 없음. 사용자 임의 HTML은 받지 않고 수치를 변경하지 않는다. |
| `web/workforce-executive-report.js workforceExecutiveReportMarkup` | 완료 결과·선택/기준안·작성 시각 → 검토 요약, 대안 차이, 비용 원인, 확정 손익 연결, 가정 범위, 의견 영역을 가진 읽기 보고서. 선택 결과가 잘못되면 빈 문자열. 기존 decision/profit 렌더러를 재사용하며 예외·외부 부작용·새 금액 계산·인력/예산 승인 없음. |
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
| `goal-agent/web/app.js pollRun / addMessage / restoreConversation` | 완료 run의 citations·SUCCESS/REUSED 도구별 observationId → `pnlAnswerReport`/`explanationAnswerReport` → 공통 `pnlResponseMarkup`. 손익과 별도 소명을 함께 인용하면 둘 다 표시하고 어느 구조화 카드도 없을 때만 기존 텍스트를 사용한다. 복원은 저장된 answerEvidenceIds 범위에서 같은 조합 경로를 사용하며 현재 실행 필터만 생략한다. addMessage는 DOM을 갱신하고 pollRun은 기존 폴링·보관 경로를 유지한다. 답변 문장에서 원문·금액을 추출하거나 인용되지 않은 과거 근거를 대신 표시하지 않는다. |
| `goal-agent/web/app.js openDashboardChat / renderDashboardCase / loadDashboardCase` | 홈 선택은 현재 홈의 같은 기준·조직·유일한 수락 소명을, 답변 선택은 검증한 현재 인용 원문을 오른쪽 항목/기간/원문 패널에 연결한다. renderDashboardCase는 원문을 textContent로 표시하고 발췌/확인 완료 상태를 구분한다. loadDashboardCase는 응답 masterId·연월·조직·ID·비교와 `currentCaseContext`를 다시 검사해 계정/기준/문맥 변경·취소 뒤의 늦은 응답을 적용하지 않는다. 오류는 해당 원문 상태에 표시하고 동일 문맥의 인증 만료는 세션을 초기화한다. 입력 초안 변경·모델 실행·업무 발송 없음. |
| `goal-agent/web/app.js currentAnswerExplanation` | 버튼의 조직/소명 선택 키·현재 확정 기준 → 현재 분석의 실제 인용 근거에서 표시 가능한 동일 수락 카드 또는 null. 월간 조회의 queriedOrganizationId(구 응답은 원관찰 selectedOrganizationId) 범위에 있는 모든 유효 행과 단독 소명 보고를 검증한다. 월간 소명 scope는 AVAILABLE이어야 하며 같은 관찰의 중복 ID는 제외한다. 같은 ID를 여러 관찰에서 인용했다면 조직·연월·비교·항목·원문·원 금액의 일치를 요구한다. 버튼 속성이나 오래된 대시보드 캐시를 원문 근거로 쓰지 않는다. 예외·원문/금액 변경·외부 부작용 없음. |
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
| `web/workforce-answer-view.js workforceAnswerMarkup` | 당시 초안/result/기준·선택안·pending/ready/needs-input/error/applied·오류/안내·해석·actionsDisabled → 조건, 실제 효과, 비교, 후속 동작의 답변 카드. ready에서만 checkedReceiptResult의 수치를 표시하며 실패하면 error로 바꾼다. 대기/입력 필요/오류는 이전 result가 있어도 완료로 만들지 않는다. 현재 입력값/원문은 안전하게 표시하며 계산·DOM·API·예외 없음. |
| `web/app.js workforceAnswerSnapshot` | 명시 표시 상태·같은 실행 해석 → 현재 초안·기준 조회·선택안·오류/안내의 독립 사본과 ready일 때만 현재 workspace.result. previousResult는 포함하지 않는다. 순수 사본 외 계산·조회·저장·예외 없음. |
| `web/app.js addMessage`의 인력 답변 | 현재 실행의 workforceResponse → workforceAnswerMarkup → 한 대화 본문과 당시 revision/epoch/계정/분석/resultRef. 이전 인력 답변은 당시 사본을 유지하고 행동 버튼을 잠근다. 범용 답변 동작을 인력 카드에 중복 추가하지 않는다. 대화 DOM·스크롤·메모리 사본을 갱신하며 파일·업무 쓰기 없음. |
| `web/app.js syncWorkforceAnswer` | 최신 인력 답변 사본·현재 workspace/state → 동일 revision/epoch/계정/분석/화면과 ready resultRef 일치 여부를 대조한 본문·동작 잠금. 같은 완료 결과의 선택안만 갱신하고 이전 조건의 수치를 최신 값으로 바꾸지 않는다. 실행/미반영 편집 중에도 버튼을 잠근다. DOM·선택 사본 외 API·계산·저장·예외 없음. |
| `web/app.js pollRun`의 인력 계산 연결 | 완료 모델 실행·적용된 patch·현재 입력/결과 → 대기/조건 반영/입력 필요/오류 카드. COMPLETED/PARTIAL 외 실행 상태나 적용 실패는 이전 결과 유무와 무관하게 error이며 모델 오류를 새 답변에 표시한다. autoCalculate이면 기존 사전 검증과 perform(calculateWorkforce)를 실행한 뒤 같은 답변·revision/epoch/계정/분석일 때만 ready/needs-input/error 사본으로 갱신한다. 계산 응답 금액은 기존 기준/조건 검증을 통과해야 한다. 기존 폴링·순수 계산·DOM/보관 계약 외 새 업무 쓰기 없음. |
| `web/app.js setBusy / invalidateWorkforceResult / clearAnalysisSession`의 인력 답변 수명 | 실행 잠금·초안 변경·세션 초기화 → 최신/과거 카드 동작 잠금 재확인 또는 현재 답변 연결 해제. 과거 카드의 버튼이 새 계산/현재 조건을 제어하지 않게 하고 이전 숫자는 당시 사본으로 남긴다. 기존 메모리·DOM 초기화 외 파일·업무 쓰기 없음. |
| `web/workforce-answer-view.test.js receiptFixture`와 상태/정밀도 검증 | 같은 정규화 입력·선택안·정밀 서버값의 합성 응답 → 완료 카드, 대기/입력 필요/실패/조건 반영에서 이전 결과 숨김, 구체 누락 입력, 현행 유지, 잘못된 계약/중복 ID/다른 연도/없는 선택, 금액·M/M 결측, 큰 소수·단위 변환, 출처, 서버 비교 순서, 월 누락, 전체 해석·조건, 잠금·이스케이프·입력 불변을 검증한다. 비용을 독립 재계산하거나 실제 API·인력·파일을 사용하지 않으며 실패는 AssertionError. |
| `web/workforce-chat-view.test.js inlineFixture`의 간결한 대화 검증 | 현재 운영안·상태·선택 결과 → 기본 네 동작과 접힌 나머지 설정, 정확한 선택안의 연간 추가 비용, 진행/오류/선택 결측일 때 금액 숨김, 정상/dirty/오류 상태 모두의 취소 버튼과 실행 잠금을 검증한다. 기존 인라인 입력·단위·운영 조건·잠금 검증을 유지하며 실패는 AssertionError. 메모리 렌더링 외 부작용 없음. |
| `web/workforce-scenario-view.test.js studioDraft`와 `web/workforce-view.test.js`의 단계형 입력 검증 | 합성 초안·편집값·목업 기준 → 인원/비율뿐 아니라 월까지 명시해야 적용 가능, 선택 비용의 기본 접힘·연간/일회성 단위와 정확한 원값, 기준→조건→결과 순서, workforceBasis/form/필드 고정 ID와 세부 입력값 보존을 검증한다. 첫 결과 전 보고서 숨김과 기존 출처·오류·잠금 검증도 유지한다. 실패는 AssertionError, 메모리 렌더링 외 파일·브라우저·실제 업무 접근 없음. |
| `web/app-workspace.test.js receiptSimulationResult / workforceReceiptBodies` | 기존 합성 월별 응답에 정규화 입력·단위·비용 가정 출처를 붙인 두 운영안, 메모리 대화에서 실제 인력 본문 요소 목록 → 통합 검증 자료. 비용을 다시 계산하거나 실제 네트워크·브라우저·파일을 사용하지 않는다. 메모리 객체 생성/읽기 외 부작용·예외 없음. |
| `web/app-workspace.test.js composerMoneyEnterUsesTypedValues / composerRequiredValuesAndDirtySelection` | 실제 input/change/keydown/click 핸들러 → blur 없는 금액 Enter의 최신 원 금액·한 번 계산, 필수 인원/월을 채운 뒤 같은 적용 버튼 활성화, 미반영 입력의 select 전환 거절·이전 선택 보존·취소 후 전환을 검증한다. 실패는 AssertionError, 메모리 DOM·합성 요청 외 부작용 없음. |
| `web/app-workspace.test.js workforceChatReceiptLifecycle / workforceReceiptHistoryLocks / workforceReceiptMissingAndFailed` | 실제 모델 완료 폴링·지연/실패 합성 계산 응답·대화 DOM → 같은 본문의 pending→ready, 현재 비교안 선택의 무계산 갱신, 과거 답변/변경 초안의 버튼 잠금과 당시 수치 보존, 적용월 누락과 계산 실패 구분·과거 금액 숨김을 검증한다. 실패는 AssertionError, 실제 모델·API·업무 쓰기·파일 부작용 없음. |
| `web/app-workspace.test.js workforceModelFailureDoesNotReuseReceipt` | 직전 계산 결과·실패한 모델 실행 → 새 답변은 오류와 실제 오류 설명을 표시하고 이전 금액을 숨기며 현재 결과 객체는 보존하고 실행 상태를 해제하는지 검증한다. 실패는 AssertionError, 메모리 DOM·합성 요청 외 실제 모델·API·파일 부작용 없음. |
| `web/app-workspace.test.js workforcePendingEditsStayInPlace / workforceResponsiveEditingNavigation` | 실제 이벤트·메모리 초안·반응형 표면 → 미적용 입력 동안 공통 기준/단위/행 추가/다른 편집기/자연어 변경 잠금, 취소 후 원 값·제어 복원, 일회성 0/0원/0만원의 동일 비용 없음, 원인표 수정의 채팅 열기·결과 보기의 대시보드 열기를 검증한다. 실패는 AssertionError, 실제 API·브라우저·파일 부작용 없음. |
| `web/app.js handlePointerDown / handleKeydown`의 보조 입력 취소 | 활성 취소 버튼의 pointerdown 또는 미조합 입력의 Escape → pointerdown 기본 동작을 막아 blur/change 자동 적용 전에 취소를 보장하고, Escape는 editor를 비운 뒤 현재 공유 초안으로 보조 입력과 답변 잠금을 복원한다. busy/run에는 취소하지 않는다. 입력 DOM/포커스 외 초안·결과 변경·계산·API·예외 없음. |
| `web/app-workspace.test.js workforceInlineCancelPreventsBlurCommit`와 내부 `preventCancelBlur` | 실제 pointerdown/click/keydown 핸들러·작성 중인 기준 입력 → 취소 전 blur 방지 여부를 기록하고 클릭/Escape 뒤 원래 초안·기준값·요청 횟수가 보존되는지 검증한다. 실패는 AssertionError, 메모리 이벤트·객체 외 실제 API·파일 부작용 없음. |

`workforce-chat-view.css`의 답변 카드와 인력 입력 CSS는 조건·서버 수치·출처·상태·다음 행동의 위계를 제공한다. 미완성 입력과 미확인 결과를 실제 영 값이나 계산 완료로 표현하지 않으며 원 단위 정밀도와 기존 계산 API 계약을 유지한다.
