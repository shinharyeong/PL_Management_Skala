# 보고서 작업공간 AI 구현·함수 명세

2026-11-30 작업공간 확장은 기존 LangGraph의 `계획 → 도구 선택 → 실제 관찰 → 검증된 종료` 구조를 유지한다. 프론트의 하나의 보고서를 수정하는 요청과 세션 실행은 Spring이 관리한다. AI 실행은 매번 새 capability와 원장으로 시작하며, 이전 보고서 문장은 편집 문맥으로만 전달된다. 그래프 체크포인터나 업무 DB 쓰기는 추가하지 않았다.

## 함수와 호출 관계

모든 구현 함수는 소스 docstring의 Args·Returns·Raises·Side Effects를 기준으로 한다. 이 표는 전체 [함수 명세서](../../docs/development/function-reference.md)에서 참조할 상세 목록이다.

| 함수·계약 | 역할·입출력·호출 관계 |
| --- | --- |
| `assistant_models.WorkspaceContext` | `AssistantRequest.workspace`의 제목·이전 요약·미완료 질문·CREATE/REFINE/CONTINUE 편집 의도. 권한·관찰·인용을 받지 않는다. |
| `assistant_models.WorkspaceContext.validate_previous_inputs` | 원래 요청과 이전 가정 입력을 편집 문맥으로만 받으며 이전 입력은 유효한 JSON·12000바이트 이하인지 검사한다. 기존 계산 결과나 승인 근거로 승격하지 않는다. |
| `assistant_models.ExplanationDetailArguments` | 현재 실행에서 확인한 소명 ID와 상세 페이지 조건. `normalize_arguments → explanation_detail` 콜백으로 전달한다. |
| `assistant_models.ExplanationTrendsArguments` | 같은 기준으로 과거 월을 읽는 비교·조직·보고 항목·기간 수·페이지 계약. |
| `assistant_models.WorkflowStatusArguments` | 고정 기준월의 현재 업무 상태 조회에 사용할 선택 조직 계약. |
| `assistant_models.ScenarioAssumption.validate_amounts` | 양수 가정 금액, 매출 가정의 공헌이익률, 순이익 가정의 마진 부재 검사. 십진 문자열을 환산하지 않는다. |
| `assistant_models.ScenarioSimulationArguments.validate_inputs` | 양수 목표와 중복 후보 ID·보호 조건 검사. 각 효과는 Spring 계산기가 산출한다. |
| `assistant_graph.run_assistant` | optional workspace 문맥을 검증하고 전용 지침을 추가한다. 단기 토큰은 closure에만 보관한다. 모델 여섯 번·도구 여덟 번·칠십 초 한도를 유지한다. |
| `assistant_graph.agent_node` | 실제 모델 호출·반환을 처리하고 공급자 실패의 고정 코드와 종료 이유를 남긴다. 원문 예외는 응답에 노출하지 않는다. |
| `assistant_graph.tools_node` | 네 신규 도구도 기존 native 인자·관찰 검증 경계를 통과한다. 시뮬레이션 목표 연도가 다르면 계산 전에 미해결 종료한다. |
| `assistant_graph.missing_workspace_tools` | 현재 실행에서 아직 시도하지 않은 `requiredTools`를 찾는다. `tools_node`는 종료·재조회 예산이 남으면 한 번만 미조회 범위를 안내한다. 실패 관찰은 반복 호출하지 않으며 이전 숫자·인자는 복사하지 않는다. 최종 범위 미완료는 Spring의 보고서 sections에도 남긴다. |
| `assistant_graph.terminal` | 기존 실제 관찰을 유지하면서 실패·한도를 분류한다. 이미 검증된 부분 설명 보존 규칙을 유지한다. |
| `assistant_graph.output_limit` | 출력 길이 한도로 잘린 모델 결과를 완성된 답변으로 사용하지 않으며 해당 종료 이유를 기록한다. |
| `assistant_graph.unresolved_workspace_brief` | 수락된 계획이 있지만 종료 설명이 없으면 시스템 미완료 안내를 만든다. `resolve_brief`로 재검증하며 findings·citations를 생성하지 않는다. 실행 미완료를 자료 부재로 표현하지 않는다. |
| `assistant_graph.finalize_node` | 최종 brief·관찰·인용과 진단을 응답으로 구성한다. 크기 제한으로 설명을 제거하면 진단 건수도 최종 응답에 맞춘다. |
| `assistant_diagnostics.execution_diagnostics` | 실제 모델 수·공개 원장 수·시계·brief·인용으로 진단을 만든다. ToolMessage의 고정 allowlist 오류 코드만 읽고 원문은 반환하지 않는다. |

작업공간의 `requiredTools`는 서버가 기본 손익과 기존 보고서의 조회 범위를 유지하기 위해 제공한다. 조회 순서·추가 조사·해석은 모델이 실제 관찰을 보고 선택한다. `REPORT_SECTIONS_PENDING`은 종료 전 보완 안내이며 숫자 오류나 데이터 부재를 뜻하지 않는다. 모델 요약의 숫자 제한은 유지하고 검증된 숫자는 보고서의 전용 카드·표에서 표시한다.

`llm.ask_tools`는 업무 조회 단계에 `parallel_tool_calls=true`를 전달하여 독립 조회를 같은 모델 응답에서 선택할 수 있게 한다. 계획·종료·문장 수정만 허용된 단계는 여전히 단일 호출이다. 실제 HTTP 도구 실행은 기존 그래프에서 순차적으로 권한·인자·원장·호출 한도를 검증하며, 이 변경은 DB 병렬 작업이나 도구 예산 확대가 아니다.

`report_item_breakdown`은 중복 설명을 생략한 항목 표를 최대 20행·별도 바이트 예산 내에서 원문 경로 그대로 전달한다. `report_item_context`는 행 중간을 null로 잘라 보내지 않으며 `report_item_scalars`는 모든 전달 행에 핵심 금액 인용을 우선 배정한다. `report_item_coverage`의 `modelRowCoverage`는 원천 반환 행과 모델에 보이는 행을 구분한다. 전체 행이 보인다는 사실은 의미·인과 검증 완료와 다르다. 초과분은 `availableDetails`의 미전달 offset부터 조회하고 사용자에게 이미 존재하는 표를 다시 제출하도록 요구하지 않는다.

`approved_explanations`는 선택 조직에 먼저 범위를 적용하고 `offset/limit`로 읽는다. `FIXED_SUBMISSIONS`의 total은 고정 제출본의 선택 범위 전체, `CAPTURED_EVIDENCE`는 불변 조사에 저장된 부분집합이다. 두 개수를 전사 데이터 전체량으로 혼동하지 않는다.
| `assistant_presentation.projected_data` | 신규 소명 상세·반복 기록·업무 상태·가정 결과의 원문 경로를 보존해 모델용 문맥으로 제한한다. 공개 관찰을 변경하지 않는다. |
| `api.contract.decision_agent_assistant` | 인증된 내부 HTTP 입력의 workspace와 출력 diagnostics를 기존 계약 경계로 전달한다. |

호출 흐름은 `Spring ComposeAssistantRequest → FastAPI AssistantRequest → run_assistant → StateGraph(agent/tools) → finalize_node → Spring 원장·brief·diagnostics 검증 → 통합 보고서`다. 작업공간의 일반 보고서는 저장 틀 없이 최종 판단과 실제 관찰을 조립한다. 기존 저장 틀의 XLSX를 명시한 요청만 `report_templates → report_preview → report_export`를 사용한다.

`REFINE`은 `originalRequest`에 담긴 원래 보고서 범위를 유지하고 최신 요청의 변경을 반영한다. `reportScope`는 서버가 이전 보고서의 요구 질문을 최대 열두 개 누적한 문맥이며 최근 대화가 잘려도 기존 검토 범위를 유지하는 데 쓴다. 서버가 이전 성공 관찰에서 가져온 `previousInputs`는 미확인 가정으로만 재사용한다. 새 모델 실행은 유지하는 재무 항목을 다시 조회하고 시나리오를 다시 계산하며, 변경 문장 하나만 반환해 기존 보고서 범위를 지우지 않도록 지시한다. 이 지침의 의미 준수는 모델 평가 대상이며 계약 검증이 이를 완전히 증명하지는 않는다.

## 진단 계약과 한계

`profit_drivers`는 상위 차이 요약이며 모든 항목의 계획·전망 비교표를 대신하지 않는다. 항목별 표는
`report_item_breakdown`에서 실제 원문을 읽고 `availableCount/hasMore`로 범위를 확인한다.
작업공간의 구조·인용 검증을 통과한 종료 제안에 `NEEDS_INPUT/UNSUPPORTED`가 남고 아직 시도하지 않은
읽기 도구가 있으면, 모델·도구·시간 예산이 허용할 때 `REVIEW_AVAILABLE_TOOLS` 제어 메시지를 한 번 제공한다.
모델이 도구 설명과 필수 인자를 검토한 뒤 필요한 조회를 선택하며, 자료 부족이나 미지원이 맞으면 같은 종료를
그대로 유지할 수 있다. 키워드 기반 자동 조회, 부족 인자 생성, `ANSWERED` 강제 승격은 수행하지 않는다.
`capability_reminded`는 기존 보고서 범위 재확인 안내와 별도로 한 번만 적용하며 마지막 호출·축약 종료·숫자 문장
수정 중에는 개입하지 않는다. 재검토 메시지는 검증 오류가 아니므로 `validationCodes`에 오류를 추가하지 않는다.
추가 검토 중 모델 장애·시간·호출·출력 한도에 도달하면 재검토 전 제안을 현재 원장과 불변 계획으로 다시 검증하여
기존 판단·인용·미해결 항목을 부분 결과로 보존한다. 실제 한도는 `LIMIT_REACHED`, 모델 장애는 `UNAVAILABLE`과
`NEEDS_INPUT`으로 표시하고 진단에는 원래 중단 원인을 유지한다. 인용 재검증 실패나 도구 원장 오류에서는 복원하지 않는다.

`diagnostics`의 도구·관찰·인용·요구 건수는 최종 공개 응답과 일치한다. 전송에 실패하여 원장에 남지 않은 Tool 시도는 공개 `toolCalls` 건수에 넣지 않으며 `TOOL_FAILURE`로 구분한다. 모델 실패·시간 초과·출력 길이·전체 시간·도구 호출 한도·형식 검증의 차이를 확인할 수 있다. `elapsedMs`의 표시 상한은 180000이다.

`semanticValidation=NOT_PERFORMED`는 인과 관계와 업무 해석의 참·거짓을 별도 모델이나 사람에게 검증받았다는 의미가 아님을 나타낸다. 정확한 인용 경로가 있어도 그 문장이 원인·우선순위를 충분히 설명하는지는 별도 업무 평가 대상이다. 공급자 응답을 모사한 회귀 시험 통과는 실제 Luna의 업무 답변 정확도 점수가 아니다.

## 대표 회귀 검증

### 핵심 논점과 기획 검토 초안

`finish_answer.issues`와 공개 `brief.issues`는 최대 세 개의 핵심 논점을 연결한다. 각 항목은
`id/title/factFindingIds/opinionFindingId/explanationIds`로 구성한다. 모델이 우선순위를 선정하며,
프론트가 금액 순서나 키워드만으로 기획 의견을 합성하지 않는다. 이전 입력에서 `issues`가 생략되면 빈 목록을
사용한다. 확인된 사실이 없으면 논점을 억지로 생성하지 않는다.

후속 요청이 논점 순서나 구성을 바꾸는 편집이어도 `summary`에는 수정된 보고서의 업무 판단과 핵심 결론을
유지한다. 정리·재배치·작성 완료 같은 처리 알림을 보고서 결론이나 논점 제목으로 사용하지 않는다. 편집 완료
상태는 화면에서 안내하고, 모델은 현재 확인한 손익·조직 차이·검토 판단을 문서에 남긴다.
요약의 독자는 경영회의 참석자로 두고 업무 판단과 근거상 핵심 제한·필요 확인만 두 문장 이내로 작성한다.
어떤 순서로 배치했는지, 회신을 어떻게 구분하거나 초안으로 제시하는지 같은 문서 편집 방식 설명도 제외한다.

`factFindingIds`는 기존 `FACT` 설명 한 개부터 세 개, `opinionFindingId`는 기존 `INTERPRETATION` 설명
하나 또는 null이다. 의견은 AI의 기획 검토 초안이며 실제 기획팀의 결정·승인을 뜻하지 않는다. 조직 회신의
`reviewNote/reviewerName/reviewerRole`은 원문에 존재하는 경우에만 실제 기록으로 전달한다. 이름이나 역할을
모르는 경우 기획팀이 작성했다고 추정하지 않는다. 월간 회신을 연간 차이의 확정 원인으로 승격하거나 서로 다른
계획 기준의 차이를 합산하지 않는다.

`explanation_body_paths → resolve_issues`는 현재 성공 원장에 있는 소명 ID와 연결된 설명의 본문 인용을 함께
확인한다. 승인 소명은 `items[].text/facts.reviewNote`, 소명 현황은 `items[].answer/reviewNote`, 상세 조회는
수락된 `selectedExplanation.answer/reviewNote`만 허용한다. ID나 건수 같은 메타데이터만 인용해서 소명을
연결할 수 없다. 세 경로 모두 비어 있지 않은 조직 회신 `text/answer`가 필수이며 검토 의견만 있는 행은
소명 선택지와 논점 연결에서 제외한다. 이 검증은 조직 회신과 논점 사이의 의미적 인과관계까지 증명하지는 않는다.

`assistant_presentation.explanation_scalars`는 승인 소명 본문과 기록된 검토 의견을 먼저 인용 후보로 배정한다.
`explanation_options`는 실제 전달한 인용 후보에 대응하는 소명 ID, 원문 표시명, 회신·의견 발췌와 citation ID를
한 묶음으로 안내한다. `reviewNoteState`는 비어 있지 않은 기록 `PRESENT`, 반환 필드가 null·공백인 `EMPTY`,
조회 자체가 필드를 제공하지 않은 `NOT_PROVIDED`를 구분한다. 발췌 잘림과 인용 후보 제공 여부도 별도로
전달하므로 긴 메모나 모델 문맥 생략을 기록 부재로 바꾸지 않는다. 단순 확인 문구도 존재하는 기록이며,
구체적인 업무 판단의 충분함과 다르다. 모델은 선택한 ID의 현재 회신만 서술하고 이전 보고서·다른 소명의
원인을 가져오지 않으며, 기록의 존재 안내보다 실제 회신과 확인할 조건의 해석에 집중하도록 지시한다.
이 전달 방식과 지침은 모델 문장의 의미 정확성을 보증하지 않는다. `projected_data`는 원문 경로를 유지하며
소명 목록과 기록 의견을 투영한다. 공개 원장은 바꾸지 않고
전체 모델 문맥 12KB 제한을 유지한다. 숫자 오류 수정을 위한 `prose_field/numeric_repair_fields`는
`issues.N.title`만 수정할 수 있으며 소명 ID·근거·의견 연결은 바꿀 수 없다.

`test_assistant_issues.py`는 지원하는 세 소명 경로, 기존 종료 호환, 미관찰·메타데이터만 인용한 소명 거부,
미수락 상세 거부, 사실·의견 종류 혼합 거부, 제목 중복·숫자 제목 수정, 원문 검토 의견과 실제 선택지 및
모델 문맥 한도를 합성 입력으로 검증한다. 추가로 확인 문구가 있는 급여 소명의 ID별 원문 묶음, null·미제공
기록의 구분, 긴 의견·인용 생략 상태, 다른 소명과 원문을 섞지 않는 투영을 검증한다.

`test_assistant_workspace.py`는 틀 없는 보고서 작성, 이전 보고서 후속 수정 시 재조회, 소명 이력의 원문 인용, 과거 기간 누락, 미검증 시뮬레이션, 시뮬레이션 연도 불일치, 누락 금액·시점·보호 조건, 공급자 timeout, 업무 API 실패, 검증 재시도 진단을 다룬다. `test_assistant_guards.py`는 실제 인증된 ASGI 요청에서 workspace 수락·scope 주입 거부·diagnostics 응답을 추가 검증한다.

검증 명령은 `PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=ai:ai/tests <승인된 venv>/bin/python -B -m unittest discover -s ai/tests -p 'test_assistant*.py'`다. `test_decision_agent`, `test_decision_agent_runtime`, `test_decision_agent_http`, `test_decision_goal_validation`, `test_decision_discovery`, `test_stateless_runtime`도 함께 확인한다. 자동 임시 PostgreSQL을 만드는 일반 pytest fixture를 실행하지 않는다.

추가 실모델 업무 평가는 사용자 질문·선택 기준·기대 도구·필수 인용·누락 허용 범위를 정해 수행해야 한다. 전사 계획 비교, 소명 원문·반복 사유, 실제 미회신 상태, 가정 입력 부족, 다기간 자료 누락, 이전 보고서 보완을 구분한다. `diagnostics`는 이 평가를 조사할 근거이며 의미 정확도를 자동 채점하는 대체 수단은 아니다.
