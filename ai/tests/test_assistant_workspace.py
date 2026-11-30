"""보고서 작성·후속 보완·소명·가정·오류의 대표 경로를 외부 호출 없이 검증한다."""
from __future__ import annotations

from copy import deepcopy
import json
import unittest
from unittest.mock import Mock
from langchain_core.messages import AIMessage

from test_assistant_guards import native_call, observation_fixture, plan_arguments, request_fixture, selection_arguments, missing_arguments
from test_assistant_read_extensions import extended_observation
from app.config import Settings
from app.decision_agent import assistant_graph as graph
from app.decision_agent.assistant_core import exact_json, normalize_arguments, pointer_scalar, tool_schemas
from app.decision_agent.assistant_models import AssistantRequest
from app.decision_agent.assistant_presentation import citation_catalog, model_observation


def workspace_request(message: str = "조직별 손익을 경영회의 보고서로 정리해줘") -> dict:
    """저장된 틀이나 이전 관찰에 의존하지 않는 보고서 합성 요청을 만든다.

    Args: message 현재 사용자의 요청 원문.
    Returns: 기존 내부 계약에 편집 문맥만 추가한 요청.
    Raises: 없음.
    Side Effects: 메모리 사전만 생성한다.
    """
    value = request_fixture()
    value.update(message=message, workspace={"reportTitle": "경영회의 검토", "previousSummary": None,
                                            "openQuestions": [], "intent": "CREATE"})
    return value


def scenario_arguments() -> dict:
    """필수 가정이 모두 제공된 독립 시뮬레이션 합성 입력을 만든다.

    Args: 없음.
    Returns: 금액을 십진 문자열로 고정한 계산기 입력.
    Raises: 없음.
    Side Effects: 실제 계산·저장·모델 호출은 수행하지 않는다.
    """
    return {"targetProfitEok": "1070", "targetYear": 2026, "protectedCategories": ["HEADCOUNT", "RND"],
            "candidates": [{"id": "a", "organizationId": "7", "title": "납품 일정 조정", "type": "REVENUE",
                            "amountEok": "200.12345678", "contributionMarginPercent": "25.123456",
                            "implementationCostEok": "5", "embeddedEffectEok": "0", "recognitionMonth": 12,
                            "category": "REVENUE", "duplicateGroup": "delivery", "assumptionNote": "사용자가 제공한 조건부 가정"}]}


class AssistantWorkspaceTests(unittest.TestCase):
    """범위·인용·진단의 회귀를 검사하며 모델의 의미 정확도 평가와 구분한다."""

    def setUp(self) -> None:
        """테스트별 메모리 사용량과 합성 모델 설정을 초기화한다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 프로세스 안의 메모리 사용량만 지운다.
        """
        graph.CallLog.clear()
        self.settings = Settings(openai_api_key="synthetic-key", ai_daily_call_limit=1000)

    def test_required_report_scope_requeries_before_finishing(self) -> None:
        """조직 소명 보완 중 빠진 기본 손익 조회를 종료 전에 한 번 요청한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미조회 범위 누락 또는 재조회 실패.
        Side Effects: 합성 모델과 메모리 조회만 실행한다.
        """
        request = workspace_request()
        request["workspace"]["requiredTools"] = ["company_pnl", "organization_pnl"]
        proposal = selection_arguments()
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("organization_pnl", {}, 1), native_call("finish_answer", proposal, 2),
            native_call("company_pnl", {}, 3), native_call("finish_answer", proposal, 4)])
        callback = Mock(side_effect=[observation_fixture("organization_pnl", 1), observation_fixture("company_pnl", 2)])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual([call.args[0] for call in callback.call_args_list], ["organization_pnl", "company_pnl"])
        self.assertEqual(result["status"], "COMPLETED")
        self.assertIn("REPORT_SECTIONS_PENDING", result["diagnostics"]["validationCodes"])
        self.assertEqual(result["diagnostics"]["modelCalls"], 5)

    def test_independent_reads_share_selection_and_keep_separate_observations(self) -> None:
        """독립 조회를 한 번에 선택해도 각 원장과 도구 예산을 따로 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 호출 생략·원장 혼합·잘못된 예산 집계.
        Side Effects: 합성 모델과 도구 대역만 실행한다.
        """
        request = workspace_request()
        request["workspace"]["requiredTools"] = ["company_pnl", "organization_pnl"]
        batch = AIMessage(content="", tool_calls=[
            *native_call("company_pnl", {}, 1).tool_calls, *native_call("organization_pnl", {}, 2).tool_calls])
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            batch, native_call("finish_answer", selection_arguments(), 3)])
        callback = Mock(side_effect=[observation_fixture("company_pnl", 1), observation_fixture("organization_pnl", 2)])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual([item["id"] for item in result["observations"]], ["obs-1", "obs-2"])
        self.assertEqual((result["diagnostics"]["modelCalls"], result["diagnostics"]["toolCalls"]), (3, 2))

    def test_scope_reminder_is_bounded_and_never_replays_old_tool_arguments(self) -> None:
        """미조회 안내를 한 번만 제공하고 이후 미완료 표시는 서버에 남긴다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 무한 재요청·이전 자료 호출·범위 오판.
        Side Effects: 합성 모델과 메모리 조회만 실행한다.
        """
        request = workspace_request()
        request["workspace"]["requiredTools"] = ["company_pnl", "organization_pnl"]
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("organization_pnl", {}, 1), native_call("finish_answer", selection_arguments(), 2),
            native_call("finish_answer", selection_arguments(), 3)])
        callback = Mock(return_value=observation_fixture("organization_pnl"))
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(callback.call_count, 1)
        self.assertEqual(model.call_count, 4)
        self.assertEqual(len(result["observations"]), 1)
        self.assertEqual(graph.missing_workspace_tools({"workspace_required_tools": ["company_pnl", "organization_pnl"],
            "observations": [observation_fixture("company_pnl", status="ERROR")]}), ["organization_pnl"])
        for tools in (["report_export"], ["SELECT 1"], ["company_pnl"] * 20):
            with self.subTest(required=tools), self.assertRaises(ValueError):
                AssistantRequest.model_validate({**request, "workspace": {**request["workspace"], "requiredTools": tools}})

    def test_new_tool_arguments_reject_scope_and_preserve_decimal_values(self) -> None:
        """새 도구에도 기존 범위와 십진 문자열 검증을 동일하게 적용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 범위 우회·금액 정밀도 손실.
        Side Effects: 합성 입력을 메모리에서 검증한다.
        """
        expected = {"comparison": "ACTUAL_VS_PLAN", "months": 12, "offset": 0, "limit": 50}
        self.assertEqual(normalize_arguments("explanation_trends", {}), expected)
        self.assertEqual(normalize_arguments("explanation_detail", {"explanationId": "8"}),
                         {"explanationId": "8", "offset": 0, "limit": 10})
        self.assertEqual(normalize_arguments("workflow_status", {}), {})
        args = scenario_arguments()
        self.assertEqual(normalize_arguments("scenario_simulate", args), args)
        net_profit = scenario_arguments()
        net_profit["candidates"][0].update(type="NET_PROFIT", contributionMarginPercent=None)
        normalized = normalize_arguments("scenario_simulate", net_profit)
        self.assertNotIn("contributionMarginPercent", normalized["candidates"][0])
        for tool, original in (("explanation_detail", {"explanationId": "8"}), ("explanation_trends", {}),
                               ("workflow_status", {}), ("scenario_simulate", args)):
            for injected in ({"masterId": "4"}, {"ownerId": "1"}, {"sql": "SELECT 1"}, {"approved": True}):
                with self.subTest(tool=tool, injected=injected), self.assertRaises(ValueError):
                    normalize_arguments(tool, {**original, **injected})

    def test_valid_unresolved_finish_can_select_untried_read_tool_once(self) -> None:
        """상위 차이만 읽고 상세 표를 사용자에게 요구하려던 모델이 허용 도구를 다시 선택할 수 있다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 자동 도구 호출·인용 발명·검토 메시지 누락.
        Side Effects: 합성 모델과 메모리 도구 대역만 실행한다.
        """
        request = workspace_request("항목별 계획과 전망을 보고서에 보여줘")
        summary = observation_fixture("profit_drivers", 1)
        detail = extended_observation("report_item_breakdown")
        detail["id"] = "obs-2"
        option = next(item["id"] for item in citation_catalog([detail]) if item["path"] == "/data/items/0/facts/profitImpactWon")
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("profit_drivers", {}, 1), native_call("finish_answer", missing_arguments(), 2),
            native_call("report_item_breakdown", {"limit": 50}, 3), native_call("finish_answer", selection_arguments(option), 4)])
        callback = Mock(side_effect=[summary, detail])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual([item.args[0] for item in callback.call_args_list], ["profit_drivers", "report_item_breakdown"])
        notices = [json.loads(item.content) for item in model.call_args_list[3].args[1]
                   if getattr(item, "type", "") == "tool" and '"REVIEW_AVAILABLE_TOOLS"' in item.content]
        self.assertEqual(len(notices), 1)
        self.assertEqual(notices[0]["unresolvedIds"], ["r1"])
        self.assertIn("report_item_breakdown", notices[0]["untriedTools"])
        self.assertNotIn("profit_drivers", notices[0]["untriedTools"])
        self.assertNotIn("report_export", notices[0]["untriedTools"])
        self.assertEqual(result["diagnostics"]["validationCodes"], [])

    def test_capability_review_does_not_force_queries_or_resolve_real_missing_input(self) -> None:
        """정상적인 미해결 제안은 재검토 이후에도 추가 도구 없이 같은 상태로 종료할 수 있다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 무한 재검토·불필요 조회·가짜 완료.
        Side Effects: 합성 모델과 메모리 대역만 사용한다.
        """
        request = workspace_request("추가 근거가 필요한 사항을 정리해줘")
        proposal = missing_arguments()
        proposal["requirements"][0]["missingInformation"] = "계약 변경 가능 여부에 대한 담당자 확인이 필요합니다."
        proposal["requirements"][0]["followUpQuestion"] = "계약 변경 가능 여부를 확인해 줄 수 있나요?"
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("company_pnl", {}, 1), native_call("finish_answer", proposal, 2), native_call("finish_answer", proposal, 3)])
        callback = Mock(return_value=observation_fixture())
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(result["status"], "NEEDS_INPUT")
        self.assertEqual(result["brief"]["requirements"][0]["missingInformation"], proposal["requirements"][0]["missingInformation"])
        self.assertEqual((model.call_count, callback.call_count), (4, 1))
        self.assertEqual(result["diagnostics"]["validationCodes"], [])

    def test_capability_review_respects_finalization_repair_and_budget_boundaries(self) -> None:
        """마지막 호출·수정·축약·시간 부족에서는 추가 재검토를 요구하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 예산 초과·수정 범위 이탈.
        Side Effects: 메모리 상태만 검사하며 모델·도구를 호출하지 않는다.
        """
        state = {"workspace": True, "capability_reminded": False, "model_count": 3, "tool_count": 1,
                 "clock": lambda: 1.0, "deadline": 70.0, "context": {"analysisId": None},
                 "tool_calls": [{"tool": "company_pnl"}], "observations": []}
        finished = {"brief": {"requirements": [{"id": "r1", "status": "NEEDS_INPUT"}]}}
        self.assertIsNotNone(graph.workspace_capability_review(state, finished))
        changes = [{"workspace": False}, {"capability_reminded": True}, {"finalization_only": True},
                   {"compact_finish": True}, {"repair_proposal": {}}, {"model_count": graph.MAX_MODEL_CALLS - 1},
                   {"tool_count": graph.MAX_TOOL_CALLS}, {"deadline": 1.1}]
        for change in changes:
            with self.subTest(change=change):
                self.assertIsNone(graph.workspace_capability_review({**state, **change}, finished))
        self.assertIsNone(graph.workspace_capability_review(state, {"brief": {"requirements": [{"id": "r1", "status": "ANSWERED"}]}}))

    def test_capability_review_timeout_preserves_verified_partial_and_original_reason(self) -> None:
        """추가 검토 모델이 실패해도 검증된 판단·인용·미해결 상태를 잃지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 부분 판단 소실·가짜 완료·중단 원인 변조.
        Side Effects: 합성 모델과 메모리 도구만 호출한다.
        """
        request = workspace_request("계약 변경 근거와 손익을 정리해줘")
        proposal = selection_arguments()
        proposal["requirements"][0].update(status="NEEDS_INPUT", missingInformation="계약 변경 확인이 필요합니다.",
                                             followUpQuestion="계약 변경 가능 여부를 확인해 줄 수 있나요?")
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("company_pnl", {}, 1), native_call("finish_answer", proposal, 2), TimeoutError()])
        with self.assertLogs(graph.logger, level="WARNING"):
            result = graph.run_assistant(request, settings=self.settings, model_caller=model,
                                         tool_caller=Mock(return_value=observation_fixture()), clock=lambda: 1.0)
        self.assertEqual((result["status"], result["mode"]), ("NEEDS_INPUT", "UNAVAILABLE"))
        self.assertEqual(result["answer"], proposal["summary"])
        self.assertEqual(result["brief"]["findings"][0]["text"], proposal["findings"][0]["text"])
        self.assertEqual(result["brief"]["requirements"][0]["status"], "NEEDS_INPUT")
        self.assertEqual(result["citations"][0]["quote"], "-15000000000.125")
        self.assertEqual(result["diagnostics"]["completionReason"], "MODEL_TIMEOUT")
        self.assertIn("MODEL_TIMEOUT", result["diagnostics"]["validationCodes"])
        self.assertEqual(result["diagnostics"]["modelCalls"], 4)
        self.assertTrue(any("모델 응답" in item for item in result["limitations"]))

    def test_capability_partial_keeps_output_limit_and_revalidates_current_ledger(self) -> None:
        """실제 출력 한도는 보존하고 현재 근거나 원장이 무효면 이전 제안을 복원하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 한도 은폐·오래된 인용 복원·도구 오류 복원.
        Side Effects: 메모리 상태만 검증하며 모델·도구를 호출하지 않는다.
        """
        proposal = selection_arguments()
        proposal["requirements"][0].update(status="NEEDS_INPUT", missingInformation="계약 변경 확인이 필요합니다.",
                                             followUpQuestion="계약 변경 가능 여부를 확인해 줄 수 있나요?")
        state = {"capability_review_proposal": proposal, "observations": [observation_fixture()],
                 "requirements": plan_arguments()["requirements"], "limitations": ["기존 제한"]}
        result = graph.output_limit(state)
        self.assertEqual(result["status"], "LIMIT_REACHED")
        self.assertEqual(result["completion_reason"], "MODEL_OUTPUT_LIMIT")
        self.assertEqual(result["answer"], proposal["summary"])
        self.assertEqual(result["limitations"][0], "기존 제한")
        invalid = {**state, "observations": []}
        self.assertIsNone(graph.terminal(invalid, "FAILED", "모델 중단", mode="UNAVAILABLE")["brief"])
        self.assertIsNone(graph.terminal(state, "FAILED", "원장 오류", reason="TOOL_FAILURE")["brief"])
        completed = {**state, "capability_review_proposal": selection_arguments()}
        self.assertIsNone(graph.verified_capability_partial(completed))

    def test_assumption_contract_rejects_missing_and_unreviewed_input_promotion(self) -> None:
        """누락 값을 자동으로 채우거나 후보를 검증 완료로 승격하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 누락·범위 밖·검증 상태 인자 수락.
        Side Effects: 합성 입력만 검증한다.
        """
        changes = [{"contributionMarginPercent": None}, {"contributionMarginPercent": "100.1"},
                   {"contributionMarginPercent": "25.1234567"}, {"amountEok": 200}, {"amountEok": "0"},
                   {"implementationCostEok": "-1"}, {"recognitionMonth": True}, {"evidenceStatus": "REVIEWED"}]
        for change in changes:
            args = scenario_arguments()
            args["candidates"][0].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                normalize_arguments("scenario_simulate", args)
        for key in ("implementationCostEok", "embeddedEffectEok", "recognitionMonth", "assumptionNote"):
            args = scenario_arguments()
            del args["candidates"][0][key]
            with self.subTest(missing=key), self.assertRaises(ValueError):
                normalize_arguments("scenario_simulate", args)
        for key in ("candidates", "protectedCategories"):
            args = scenario_arguments()
            args[key].append(deepcopy(args[key][0]))
            with self.subTest(duplicate=key), self.assertRaises(ValueError):
                normalize_arguments("scenario_simulate", args)

    def test_workspace_is_optional_and_not_an_authority_source(self) -> None:
        """이전 보고서 문맥은 허용하되 원장·권한·인용 입력을 받지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 권한 주입·기존 요청 비호환.
        Side Effects: 계약과 프롬프트 문자열만 읽는다.
        """
        self.assertIsNone(AssistantRequest.model_validate(request_fixture()).workspace)
        value = workspace_request()
        self.assertEqual(AssistantRequest.model_validate(value).workspace.intent, "CREATE")
        self.assertEqual(AssistantRequest.model_validate(value).workspace.reportScope, [])
        value["workspace"]["reportScope"] = ["조직별 계획 차이", "소명 이력과 반복 분류"]
        self.assertEqual(AssistantRequest.model_validate(value).workspace.reportScope, value["workspace"]["reportScope"])
        for scope in (["범위"] * 13, ["범" * 401]):
            with self.subTest(scope_count=len(scope)), self.assertRaises(ValueError):
                AssistantRequest.model_validate({**value, "workspace": {**value["workspace"], "reportScope": scope}})
        for injected in ({"observations": []}, {"citations": []}, {"toolAccessToken": "forged"}, {"masterId": "8"}):
            with self.subTest(injected=injected), self.assertRaises(ValueError):
                AssistantRequest.model_validate({**value, "workspace": {**value["workspace"], **injected}})
        self.assertIn("검증된 근거가 아니다", graph.WORKSPACE_PROMPT)
        self.assertIn("자료 틀이 없어도", graph.WORKSPACE_PROMPT)
        value["workspace"].update(originalRequest="목표와 조직별 차이를 검토해줘", previousInputs=scenario_arguments())
        self.assertEqual(AssistantRequest.model_validate(value).workspace.previousInputs, scenario_arguments())
        for previous in ({"note": "가" * 4000}, {"amount": float("nan")}):
            with self.subTest(previous_size=len(str(previous))), self.assertRaises(ValueError):
                AssistantRequest.model_validate({**value, "workspace": {**value["workspace"], "previousInputs": previous}})

    def test_report_can_finish_from_actual_observations_without_template_lookup(self) -> None:
        """일반 보고서는 실제 조회와 최종 판단으로 완성하며 저장 틀이 필수가 아니다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 불필요한 틀 조회·진단 숫자 불일치.
        Side Effects: 모델·업무 조회 대역만 실행한다.
        """
        request = workspace_request()
        value = observation_fixture("organization_pnl")
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
                                  native_call("organization_pnl", {}, 1), native_call("finish_answer", selection_arguments(), 2)])
        callback = Mock(return_value=value)
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual([call.args[0] for call in callback.call_args_list], ["organization_pnl"])
        self.assertEqual(result["diagnostics"], {"modelCalls": 3, "toolCalls": 1, "elapsedMs": 0,
            "plannedRequirements": 1, "answeredRequirements": 1, "unresolvedRequirements": 0,
            "successfulObservations": 1, "failedObservations": 0, "citationCount": 1, "validationCodes": [],
            "completionReason": "COMPLETED", "semanticValidation": "NOT_PERFORMED"})

    def test_followup_requeries_and_never_cites_previous_report_as_current_evidence(self) -> None:
        """후속 편집은 이전 설명을 참고하더라도 새 관찰의 인용만 받는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 이전 보고서 수치·관찰을 근거로 사용.
        Side Effects: 합성 모델·업무 조회만 호출한다.
        """
        request = workspace_request("현재 확인한 손익 차이를 더 짧게 정리해줘")
        request["workspace"].update(intent="REFINE", previousSummary="이전 문맥의 합성 수치 999999999", openQuestions=["조직별 차이를 더 확인해야 하는가?"])
        value = observation_fixture("organization_pnl")
        value["data"]["amountWon"] = "123.456"
        option = next(item["id"] for item in citation_catalog([value]) if item["path"] == "/data/amountWon")
        proposal = selection_arguments(option)
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
                                  native_call("organization_pnl", {}, 1), native_call("finish_answer", proposal, 2)])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=Mock(return_value=value))
        self.assertEqual(result["citations"][0]["quote"], "123.456")
        self.assertNotIn("999999999", exact_json(result))
        self.assertNotIn("synthetic-capability", str(model.call_args.args[1]))

    def test_provider_timeout_preserves_pending_plan_without_inventing_findings(self) -> None:
        """중단은 자료 부재가 아니며 미완료 요구와 실제 관찰을 남긴다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 실패 숨김·근거 발명·오류 원문 노출.
        Side Effects: 합성 모델과 조회 대역만 사용한다.
        """
        request = workspace_request()
        value = observation_fixture("organization_pnl")
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
                                  native_call("organization_pnl", {}, 1), TimeoutError("private-provider-detail")])
        with self.assertLogs(graph.logger, level="WARNING"):
            result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=Mock(return_value=value))
        self.assertEqual((result["status"], result["mode"]), ("FAILED", "UNAVAILABLE"))
        self.assertEqual(result["observations"], [value])
        self.assertEqual((result["brief"]["findings"], result["citations"]), ([], []))
        self.assertEqual(result["brief"]["requirements"][0]["status"], "NEEDS_INPUT")
        self.assertIn("자료가 없다는 판정은 아닙니다", result["brief"]["requirements"][0]["missingInformation"])
        self.assertEqual(result["diagnostics"]["completionReason"], "MODEL_TIMEOUT")
        self.assertEqual(result["diagnostics"]["validationCodes"], ["MODEL_TIMEOUT"])
        self.assertEqual(result["diagnostics"]["unresolvedRequirements"], 1)
        self.assertNotIn("private-provider-detail", exact_json(result))

    def test_refinement_retains_original_scope_and_recalculates_prior_assumptions(self) -> None:
        """후속 수정이 원래 조직 비교와 가정 조건을 유지하되 실제 결과는 다시 조회한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원래 범위·가정 유실·이전 결과 재사용.
        Side Effects: 합성 모델·업무 콜백만 호출한다.
        """
        request = workspace_request("추가 매출 가정만 300억으로 바꿔줘")
        original = "조직별 계획 차이와 개선 가정을 경영회의 보고서로 정리해줘"
        request["workspace"].update(intent="REFINE", originalRequest=original, previousInputs={"scenario_simulate": scenario_arguments()})
        changed = scenario_arguments()
        changed["candidates"][0]["amountEok"] = "300"
        plan = {"requirements": [{"id": "r1", "requestQuote": request["message"], "question": "원래 보고서의 조직별 차이는 무엇인가?"},
                                 {"id": "r2", "requestQuote": request["message"], "question": "변경된 가정의 계산 결과는 무엇인가?"}]}
        org = observation_fixture("organization_pnl")
        simulation = observation_fixture("scenario_simulate", 2)
        simulation["data"] = {"assumptionStatus": "UNVERIFIED", "inputBasis": "UNCONFIRMED_ASSUMPTIONS",
                               "assumptionsConfirmed": False, "needsConfirmation": True, "saved": False,
                               "input": changed, "result": {"gapWon": "123.456"}}
        catalog = citation_catalog([org, simulation])
        org_id = next(item["id"] for item in catalog if item["observationId"] == "obs-1" and item["path"] == "/data/amountWon")
        scenario_id = next(item["id"] for item in catalog if item["observationId"] == "obs-2" and item["path"] == "/data/result/gapWon")
        finish = selection_arguments(org_id)
        finish["findings"].append({"id": "f2", "kind": "FACT", "text": "수정한 가정의 조건부 계산 결과를 확인했습니다.",
                                   "citationIds": [scenario_id], "uncertainty": None})
        finish["requirements"].append({"id": "r2", "status": "ANSWERED", "findingIds": ["f2"],
                                       "missingInformation": None, "followUpQuestion": None})
        model = Mock(side_effect=[native_call("plan_analysis", plan, 0), native_call("organization_pnl", {}, 1),
                                  native_call("scenario_simulate", changed, 2), native_call("finish_answer", finish, 3)])
        callback = Mock(side_effect=[org, simulation])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback)
        sent_context = json.loads(model.call_args_list[0].args[1][1].content)["workspace"]
        self.assertEqual(sent_context["originalRequest"], original)
        self.assertEqual(sent_context["previousInputs"], {"scenario_simulate": scenario_arguments()})
        self.assertEqual([call.args[0] for call in callback.call_args_list], ["organization_pnl", "scenario_simulate"])
        self.assertEqual(callback.call_args_list[1].args[1]["candidates"][0]["amountEok"], "300")
        self.assertEqual(result["diagnostics"]["answeredRequirements"], 2)
        self.assertEqual([item["quote"] for item in result["citations"]], ["-15000000000.125", "123.456"])

    def test_tool_transport_failure_is_separate_from_model_unavailability(self) -> None:
        """업무 API 실패와 모델 실패를 별도의 고정 진단으로 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 오류 분류 오류·비밀 노출.
        Side Effects: 합성 전송 오류만 발생시킨다.
        """
        request = workspace_request()
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0), native_call("company_pnl", {}, 1)])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model,
                                     tool_caller=Mock(side_effect=RuntimeError("private-db-secret")))
        self.assertEqual(result["mode"], "MODEL")
        self.assertEqual(result["diagnostics"]["completionReason"], "TOOL_FAILURE")
        self.assertEqual(result["diagnostics"]["validationCodes"], ["TOOL_FAILURE"])
        self.assertEqual(result["diagnostics"]["toolCalls"], 0)
        self.assertNotIn("private-db-secret", exact_json(result))

    def test_repaired_contract_failure_remains_visible_in_quality_diagnostics(self) -> None:
        """답변을 재검증해 완료해도 반복된 형식 오류가 진단에서 사라지지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 오류 코드·최종 결과 불일치.
        Side Effects: 합성 모델 응답만 처리한다.
        """
        request = workspace_request()
        good = plan_arguments(request["message"])
        bad = plan_arguments("없는 사용자 요청")
        model = Mock(side_effect=[native_call("plan_analysis", bad, 0), native_call("plan_analysis", good, 1),
                                  native_call("company_pnl", {}, 2), native_call("finish_answer", selection_arguments(), 3)])
        with self.assertLogs(graph.logger, level="WARNING"):
            result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=Mock(return_value=observation_fixture()))
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual(result["diagnostics"]["validationCodes"], ["PLAN_QUOTE"])
        self.assertEqual(result["diagnostics"]["modelCalls"], 4)

    def test_scenario_year_mismatch_never_calls_backend_or_silently_changes_basis(self) -> None:
        """다른 목표 연도의 가정 계산을 선택 기준의 수치로 대체하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 다른 연도 계산·기준 자동 변경.
        Side Effects: 합성 모델만 호출하며 업무 조회를 실행하지 않는다.
        """
        request = workspace_request("다음 연도 목표에 맞춰 가정을 계산해줘")
        args = scenario_arguments()
        args["targetYear"] = 2027
        callback = Mock()
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0), native_call("scenario_simulate", args, 1)])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback)
        callback.assert_not_called()
        self.assertEqual(result["status"], "NEEDS_INPUT")
        self.assertEqual(result["context"]["year"], 2026)
        self.assertEqual(result["diagnostics"]["unresolvedRequirements"], 1)

    def test_explanation_history_projection_retains_actual_text_and_origin(self) -> None:
        """회신 원문과 이력의 정확한 scalar 경로를 모델과 보고서가 공유한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원문·경로 변경.
        Side Effects: 합성 관찰만 투영한다.
        """
        value = observation_fixture("explanation_detail")
        value["data"] = {"explanationId": "8", "source": {"reviewItemId": "9", "year": 2026, "month": 11},
                         "selectedExplanation": {"id": "8", "round": 2, "answer": "납품 일정 변경에 따른 매출 인식 이연입니다.",
                                                 "verdict": "ACCEPTED", "reviewNote": "수주 일정 확인 후 수락"},
                         "rounds": [{"id": "8", "answer": "납품 일정 변경에 따른 매출 인식 이연입니다."}],
                         "evidence": [], "roundCount": 1, "offset": 0, "limit": 10, "nextOffset": None}
        before = deepcopy(value)
        catalog = citation_catalog([value])
        option = next(item for item in catalog if item["path"] == "/data/selectedExplanation/answer")
        self.assertEqual(option["quote"], value["data"]["selectedExplanation"]["answer"])
        self.assertEqual(model_observation(value, catalog)["context"]["source"]["reviewItemId"], "9")
        for item in catalog:
            scalar = pointer_scalar(value, item["path"])
            self.assertEqual(item["quote"], scalar if isinstance(scalar, str) else exact_json(scalar))
        self.assertEqual(value, before)

    def test_partial_periods_and_unverified_scenario_are_not_projected_as_complete(self) -> None:
        """원천 기간 누락과 조건부 가정 상태가 모델 문맥에서 유지된다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 부분 자료·가정의 완료 승격.
        Side Effects: 합성 관찰만 투영한다.
        """
        trends = observation_fixture("explanation_trends")
        trends["data"] = {"complete": False, "comparison": "ACTUAL_VS_PLAN", "scope": "SELECTED_ORGANIZATION",
                          "items": [{"organizationName": "합성 조직", "itemName": "매출", "answer": "납품 이연",
                                     "explanationId": "8", "itemYear": 2026, "itemMonth": 11}],
                          "periods": [{"year": 2026, "month": 10, "status": "MISSING_BASELINE"}],
                          "repetitions": [], "loadedCount": 1, "nextOffset": None}
        scenario = observation_fixture("scenario_simulate", 2)
        scenario["data"] = {"assumptionStatus": "UNVERIFIED", "needsConfirmation": True, "saved": False,
                            "result": {"gapWon": "7000000000", "candidateEffects": [{"included": False,
                                       "exclusionReasons": ["보호 대상 비용"]}]}}
        for value in (trends, scenario):
            view = model_observation(value, citation_catalog([value]))
            if value is trends:
                self.assertFalse(view["context"]["complete"])
                self.assertEqual(view["context"]["periods"][0]["status"], "MISSING_BASELINE")
            else:
                self.assertEqual(view["context"]["assumptionStatus"], "UNVERIFIED")
                self.assertFalse(view["context"]["saved"])

    def test_all_new_tools_use_native_strict_schemas_without_write_tools(self) -> None:
        """도구 호출은 strict native 계약이며 승인·발송·직접 저장 도구는 생기지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 새 도구 누락·허용되지 않은 도구.
        Side Effects: 스키마 사전만 생성한다.
        """
        schemas = tool_schemas([], plan_arguments()["requirements"])
        names = {item["function"]["name"] for item in schemas}
        self.assertTrue({"explanation_detail", "explanation_trends", "workflow_status", "scenario_simulate"} <= names)
        self.assertFalse({"approve", "send", "create_work_item", "execute_sql"} & names)
        self.assertTrue(all(item["function"]["parameters"]["additionalProperties"] is False for item in schemas))
        self.assertNotIn("synthetic", json.dumps(schemas))


if __name__ == "__main__":
    unittest.main()
