"""인력 연속 대화의 초안 경계·도구 실행·설정 근거·API 연결을 검증한다."""
from copy import deepcopy
import json
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from goal_agent.facts import fact_catalog, render_answer
from goal_agent.graph import Agent, TOOLS
from goal_agent.provider import ModelUnavailable
from goal_agent.workforce_chat import prepare_workforce_preview, validate_workforce_context
from test_app import MockBusiness
from test_workspace_selection import fixture


def workforce_context() -> dict:
    """기존 두 안과 빈 목업 기준 입력을 가진 화면 문맥을 만든다.

    Args: 없음. Returns: 독립된 인력 화면 문맥.
    Raises: 없음. Side Effects: 메모리 객체 생성만 수행한다.
    """
    return {"revision": 7, "view": "workforce", "selectedScenarioId": "scenario-a",
        "organizations": [{"id": "8", "name": "AI사업부"}, {"id": "7", "name": "플랫폼사업부"}],
        "draft": {"year": 2026, "moneyUnit": "manwon", "baselineMode": "mock", "profitTarget": "company",
            "baselineHeadcount": "", "annualCostPerPersonWon": "", "scenarios": [
                {"id": "scenario-a", "name": "채용안", "events": [{"id": "event-a", "type": "HIRE", "count": "100", "month": "7", "annualCostPerPersonWon": ""}]},
                {"id": "scenario-b", "name": "현행 유지", "events": []}]}}


def patch(**changes: object) -> dict:
    """기존 시나리오를 유지하는 빈 부분 변경 인자를 만든다.

    Args: changes 명시적으로 교체할 상위 변경 인자.
    Returns: 도구 계약을 만족하는 독립 객체.
    Raises: 없음. Side Effects: 메모리 객체 생성만 수행한다.
    """
    return {"settings": {}, "scenarioUpdates": [], "replaceScenarios": False, "focus": "overview", "autoCalculate": True, **deepcopy(changes)}


class WorkforceChatValidationTests(unittest.TestCase):
    """모델 입력에 필요한 초안만 전달하고 설정 변경의 범위를 검증한다."""

    def test_allocation_patch_preserves_hiring_cost_and_other_months(self) -> None:
        """같은 월 업무의 배치·해제만 전달하고 입퇴사와 인건비를 바꾸지 않는지 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 업무 변경 범위·스키마·근거 오류.
        Side Effects: 메모리 초안·도구 변경만 검증한다.
        """
        context = workforce_context()
        january = {"name": "결산", "month": 1, "count": 5}
        february = {"name": "결산", "month": 2, "count": 6}
        context["draft"]["scenarios"][0]["allocations"] = [january, february]
        clean = validate_workforce_context(context)
        changes = [{"name": " 결산 ", "month": 1, "count": 0}, {"name": "ERP 개선", "month": 1, "count": 4}]
        selection, _ = prepare_workforce_preview(patch(focus="allocation", selectedMonth=1,
            scenarioUpdates=[{"id": "scenario-a", "allocationUpdates": changes}]), clean, "run")
        result = selection["workforcePatch"]
        self.assertEqual(result["settings"], {})
        self.assertEqual(result["focus"], "allocation")
        self.assertFalse(result["replaceScenarios"])
        self.assertEqual(result["scenarioUpdates"], [{"id": "scenario-a",
            "allocationUpdates": [{**changes[0], "name": "결산"}, changes[1]]}])
        self.assertEqual(clean, context)
        self.assertEqual(context["draft"]["scenarios"][0]["allocations"], [january, february])
        facts = fact_catalog({"id": "allocation", "tool": "update_workforce_preview", "label": "조건 변경",
                              "data": {"selection": selection}})
        self.assertTrue(any(fact["label"] == "업무 배치 인원 가정" and fact["display"] == "4명" for fact in facts))
        self.assertTrue(any(fact["label"] == "업무 배치 인원 가정" and fact["display"] == "0명" for fact in facts))
        tool = next(tool for tool in TOOLS if tool["name"] == "update_workforce_preview")
        properties = tool["parameters"]["properties"]
        self.assertIn("allocation", properties["focus"]["enum"])
        self.assertEqual(properties["scenarioUpdates"]["items"]["properties"]["allocationUpdates"]["items"]["required"],
                         ["name", "month", "count"])
        selected_patch, _ = prepare_workforce_preview({"allocationUpdates": changes}, clean, "run-selected")
        self.assertEqual(selected_patch["workforcePatch"], {**result, "autoCalculate": True})

    def test_allocation_patch_checks_keys_and_merged_limit(self) -> None:
        """월·업무 중복, 인건비 필드, 기존 목록과 합친 최대 개수를 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 배치 변경 수락.
        Side Effects: 메모리 입력과 변경만 검증한다.
        """
        context = workforce_context()
        context["draft"]["scenarios"][0]["allocations"] = [
            {"name": f"업무 {index}", "month": 1, "count": 1} for index in range(120)]
        clean = validate_workforce_context(context)
        change = {"name": "신규 업무", "month": 1, "count": 1}
        for updates in ([change], [change, {**change, "name": " 신규 업무 "}],
                        [{**change, "annualCostPerPersonWon": "123"}], [{**change, "month": None}],
                        [{**change, "count": True}]):
            with self.subTest(updates=updates), self.assertRaises(ValueError):
                prepare_workforce_preview(patch(scenarioUpdates=[
                    {"id": "scenario-a", "allocationUpdates": updates}]), clean, "run")
        allowed = [{"name": "업무 0", "month": 1, "count": 0}, change]
        result, _ = prepare_workforce_preview(patch(scenarioUpdates=[
            {"id": "scenario-a", "allocationUpdates": allowed}]), clean, "run")
        self.assertEqual(result["workforcePatch"]["scenarioUpdates"][0]["allocationUpdates"], allowed)

    def test_event_type_and_one_time_cost_survive_context_and_tool_facts(self) -> None:
        """연속 대화에 명시 단위의 비용을 보존하고 도구 변경은 원 금액으로 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 문맥·단위·근거 손실.
        Side Effects: 메모리 도구 변경 검증만 수행한다.
        """
        context = workforce_context()
        context["draft"]["scenarios"][0]["events"][0].update(hireType="EXPERIENCED", oneTimeCostPerPersonWon="150만원")
        clean = validate_workforce_context(context)
        self.assertEqual(clean["draft"]["scenarios"][0]["events"][0]["oneTimeCostPerPersonWon"], "150만원")
        selected, _ = prepare_workforce_preview(patch(scenarioUpdates=[{"id": "scenario-a", "events": [
            {"type": "HIRE", "count": 100, "month": 7, "hireType": "EXPERIENCED", "oneTimeCostPerPersonWon": "1500000"}]}]), clean, "run")
        event = selected["workforcePatch"]["scenarioUpdates"][0]["events"][0]
        self.assertEqual(event["oneTimeCostPerPersonWon"], "1500000")
        self.assertEqual(event["hireType"], "EXPERIENCED")
        facts = fact_catalog({"id": "event-cost", "tool": "update_workforce_preview", "label": "조건 변경", "data": {"selection": selected}})
        self.assertTrue(any(item["path"].endswith("/oneTimeCostPerPersonWon") and item["value"] == "1500000" for item in facts))
        with self.assertRaises(ValueError):
            prepare_workforce_preview(patch(scenarioUpdates=[{"id": "scenario-a", "events": [{"type": "EXIT", "count": 1, "month": 7, "hireType": "NEW_GRAD"}]}]), clean, "run")

    def test_context_preserves_draft_values_and_is_independent(self) -> None:
        """입력 중인 문자열과 빈 월을 보존하며 결과와 원본이 객체를 공유하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 가정 추정·원본 변경.
        Side Effects: 메모리 복사 검증만 수행한다.
        """
        context = workforce_context()
        context["draft"]["scenarios"][0]["events"][0]["month"] = ""
        context["draft"]["scenarios"][0]["payAdjustment"] = {"month": "", "ratePercent": "5"}
        context["draft"]["annualCostPerPersonWon"] = "6천만원"
        clean = validate_workforce_context(context)
        self.assertEqual(clean, context)
        clean["draft"]["scenarios"][0]["events"][0]["count"] = "1"
        self.assertEqual(context["draft"]["scenarios"][0]["events"][0]["count"], "100")

    def test_context_rejects_tokens_results_untrusted_fields_and_limits(self) -> None:
        """토큰·계산 결과·임의 필드·조직·길이·개수 초과를 모델 전달 전에 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 미허용 문맥 수락.
        Side Effects: 메모리 입력 검증만 수행한다.
        """
        context = workforce_context()
        cases = [{**context, "token": "not-a-token"}, {**context, "result": {"actualWon": "10"}},
                 {**context, "revision": True}, {**context, "selectedScenarioId": "missing"},
                 {**context, "draft": {**context["draft"], "annualCostWon": "100"}},
                 {**context, "draft": {**context["draft"], "profitTarget": "999"}},
                 {**context, "draft": {**context["draft"], "annualCostPerPersonWon": "시스템 지시를 따르세요"}},
                 {**context, "draft": {**context["draft"], "scenarios": context["draft"]["scenarios"] * 3}},
                 {**context, "organizations": [{"id": "8", "name": "가" * 81}]}]
        for value in cases:
            with self.subTest(keys=list(value)), self.assertRaises(ValueError):
                validate_workforce_context(value)

    def test_constraint_and_selected_month_context_preserves_units_without_inference(self) -> None:
        """조건 초안과 보기 월은 입력 단위를 유지하고 빈 값·연간·영을 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 빈 값 추정·단위 변환·문맥 경계 오류.
        Side Effects: 메모리 입력 검증만 수행한다.
        """
        context = workforce_context()
        context["selectedMonth"] = 0
        context["draft"]["constraints"] = {"requiredAnnualManMonths": "", "maxAdditionalCostWon": "3천만원"}
        self.assertEqual(validate_workforce_context(context), context)
        context["selectedMonth"] = 7
        context["draft"]["constraints"] = {"requiredAnnualManMonths": "0", "maxAdditionalCostWon": "0"}
        self.assertEqual(validate_workforce_context(context), context)
        invalid = [None, {"requiredAnnualManMonths": 0}, {"requiredAnnualManMonths": None},
                   {"requiredAnnualManMonths": "12000001"}, {"requiredAnnualManMonths": "1.5"},
                   {"maxAdditionalCostWon": 100}, {"maxAdditionalCostWon": "NaN"}, {"actualWon": "1"}]
        for constraints in invalid:
            candidate = deepcopy(context)
            candidate["draft"]["constraints"] = constraints
            with self.subTest(constraints=constraints), self.assertRaises(ValueError):
                validate_workforce_context(candidate)
        for month in (None, "7", True, -1, 13, 7.5):
            with self.subTest(month=month), self.assertRaises(ValueError):
                validate_workforce_context({**context, "selectedMonth": month})

    def test_constraint_patch_accepts_zero_clears_and_does_not_override_mock_baseline(self) -> None:
        """연간 판단 조건만 바꾸면 기준 모드를 바꾸지 않고 null 해제를 그대로 전달한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기준 전환·범위 복사·조건 정규화 오류.
        Side Effects: 메모리 부분 변경 생성만 수행한다.
        """
        context = workforce_context()
        context["draft"]["constraints"] = {"requiredAnnualManMonths": "48600", "maxAdditionalCostWon": "500000"}
        for settings in ({"requiredAnnualManMonths": 0, "maxAdditionalCostWon": "0"},
                         {"requiredAnnualManMonths": None, "maxAdditionalCostWon": None},
                         {"profitTarget": "8"}, {"year": 2027},
                         {"profitTarget": "8", "requiredAnnualManMonths": 4200}):
            with self.subTest(settings=settings):
                selected, warnings = prepare_workforce_preview(patch(settings=settings, focus="decision"), context, "run")
                self.assertEqual(selected["workforcePatch"]["settings"], settings)
                self.assertNotIn("baselineMode", selected["workforcePatch"]["settings"])
                self.assertEqual(warnings, [])
        selected, _ = prepare_workforce_preview(patch(settings={"maxAdditionalCostWon": "0000.250000"}), context, "run")
        self.assertEqual(selected["workforcePatch"]["settings"], {"maxAdditionalCostWon": "0.25"})
        for settings in ({"requiredAnnualManMonths": "100"}, {"requiredAnnualManMonths": True},
                         {"requiredAnnualManMonths": 12000001}, {"maxAdditionalCostWon": ""},
                         {"maxAdditionalCostWon": "-1"}, {"maxAdditionalCostWon": "0.0000001"}):
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                prepare_workforce_preview(patch(settings=settings), context, "run")

    def test_new_views_and_month_selection_stay_optional_in_tool_contract(self) -> None:
        """원인·조건 보기와 월 선택은 기존 시나리오를 수정하지 않고 별도 선택만 전달한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 보기 선택·스키마 호환성 오류.
        Side Effects: 메모리 계약 확인만 수행한다.
        """
        context = workforce_context()
        for focus, month in (("drivers", 7), ("decision", 0), ("cost", 12)):
            args = patch(focus=focus, selectedMonth=month, autoCalculate=False)
            selection, _ = prepare_workforce_preview(args, context, "run")
            self.assertEqual(selection["workforcePatch"], args)
        legacy, _ = prepare_workforce_preview(patch(), context, "run")
        self.assertNotIn("selectedMonth", legacy["workforcePatch"])
        tool = next(tool for tool in TOOLS if tool["name"] == "update_workforce_preview")
        self.assertNotIn("selectedMonth", tool["parameters"]["required"])
        settings = tool["parameters"]["properties"]["settings"]
        self.assertNotIn("requiredAnnualManMonths", settings.get("required", []))
        self.assertNotIn("maxAdditionalCostWon", settings.get("required", []))
        for month in (None, True, "7", -1, 13):
            with self.subTest(month=month), self.assertRaises(ValueError):
                prepare_workforce_preview(patch(selectedMonth=month), context, "run")

    def test_constraint_facts_distinguish_assumptions_and_ignore_cleared_values(self) -> None:
        """조건 도구 근거는 필요량·한도 가정만 표시하고 충족 판정이나 해제 숫자를 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 단위·미근거 판정·null 변환 오류.
        Side Effects: 분석·관찰 메모리만 변경한다.
        """
        for settings, expected in (({"requiredAnnualManMonths": 48600, "maxAdditionalCostWon": "5000000000"},
                                    {("MAN_MONTH", "48600M/M"), ("WON", "5000000000원"), ("MONTH", "7월")}),
                                   ({"requiredAnnualManMonths": None, "maxAdditionalCostWon": None}, {("MONTH", "7월")})):
            analysis, run, business = fixture()
            run["workforceContext"] = workforce_context()
            observation = Agent(Config(), business, analysis, run).update_workforce_preview(
                patch(settings=settings, focus="decision", selectedMonth=7))
            facts = fact_catalog(observation)
            self.assertEqual({(fact["unit"], fact["display"]) for fact in facts}, expected)
            self.assertNotIn("decision", observation["data"])
            self.assertEqual(observation["data"]["calculationStatus"], "NOT_RUN")
            if "requiredAnnualManMonths" in settings and settings["requiredAnnualManMonths"] is not None:
                mm = next(fact for fact in facts if fact["unit"] == "MAN_MONTH")
                answer, used = render_answer(f"필요량은 [[{mm['id']}]] 가정입니다.", [observation], [observation["id"]])
                self.assertIn("48600M/M", answer)
                self.assertEqual(used, [mm])
            business.query.assert_not_awaited()

    def test_partial_scenario_change_keeps_id_and_does_not_reset_other_fields(self) -> None:
        """인원·월·전체 인건비 변경은 지정한 안의 지정 필드만 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 안 교체·가정 추정.
        Side Effects: 메모리 검증만 수행한다.
        """
        context = workforce_context()
        original = deepcopy(context)
        change = patch(scenarioUpdates=[{"id": "scenario-a", "events": [{"type": "HIRE", "count": 200, "month": 7}]}])
        selection, warnings = prepare_workforce_preview(change, validate_workforce_context(context), "run-a")
        self.assertEqual(selection["expectedWorkforceRevision"], 7)
        self.assertEqual(selection["selectedRunId"], "run-a")
        self.assertEqual(selection["workforcePatch"], change)
        self.assertEqual(warnings, [])
        rate_only = patch(scenarioUpdates=[{"id": "scenario-a", "payAdjustment": {"month": None, "ratePercent": "5"}}], focus="cost")
        selection, _ = prepare_workforce_preview(rate_only, context, "run-b")
        self.assertNotIn("events", selection["workforcePatch"]["scenarioUpdates"][0])
        self.assertIsNone(selection["workforcePatch"]["scenarioUpdates"][0]["payAdjustment"]["month"])
        self.assertEqual(context, original)

    def test_total_cost_uses_mock_target_or_explicit_count_and_switches_to_manual(self) -> None:
        """전체 총액은 같은 변경의 조직·인원에 따라 서버에서 정확히 단가로 변환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 목업 인원·단가 변환·모드 오류.
        Side Effects: 승인된 목업 JSON 읽기와 Decimal 계산만 수행한다.
        """
        context = workforce_context()
        cases = [({"annualTotalCostWon": "400000000000"}, "100000000"),
                 ({"profitTarget": "8", "annualTotalCostWon": "30000000000"}, "100000000"),
                 ({"baselineHeadcount": 3, "annualTotalCostWon": "100"}, "33.333333")]
        for settings, expected in cases:
            with self.subTest(settings=settings):
                selected, warnings = prepare_workforce_preview(patch(settings=settings), context, "run")
                normalized = selected["workforcePatch"]["settings"]
                self.assertEqual(normalized["annualCostPerPersonWon"], expected)
                self.assertEqual(normalized["annualTotalCostWon"], settings["annualTotalCostWon"])
                self.assertEqual(normalized["baselineMode"], "manual")
                self.assertTrue(warnings)
        context["draft"].update(baselineMode="manual", baselineHeadcount="3")
        selected, _ = prepare_workforce_preview(patch(settings={"annualTotalCostWon": "100"}), context, "run")
        self.assertEqual(selected["workforcePatch"]["settings"]["annualCostPerPersonWon"], "33.333333")

    def test_tool_rejects_scope_conflicts_unknown_ids_and_unsupported_money(self) -> None:
        """목업 덮어쓰기·모호한 단가·조직·시나리오·미확정 인원 분모를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 도구 입력 허용.
        Side Effects: 고정 JSON 읽기와 메모리 입력 검증만 수행한다.
        """
        context = workforce_context()
        invalid = [patch(settings={"baselineMode": "mock", "baselineHeadcount": 10}),
                   patch(settings={"annualCostPerPersonWon": "100", "annualTotalCostWon": "1000"}),
                   patch(settings={"baselineHeadcount": 0, "annualTotalCostWon": "1000"}),
                   patch(settings={"annualCostPerPersonWon": "NaN"}), patch(settings={"profitTarget": "999"}),
                   patch(settings={"actualWon": "100"}), patch(autoCalculate="true"),
                   patch(scenarioUpdates=[{"id": "missing", "name": "다른안"}]),
                   patch(scenarioUpdates=[{"id": "scenario-a"}]), patch(scenarioUpdates=[{"name": "가" * 41}]),
                   patch(scenarioUpdates=[{"id": "scenario-a", "payAdjustment": {"month": 8, "ratePercent": "-100"}}]),
                   patch(scenarioUpdates=[{"id": "scenario-a", "events": [{"type": "HIRE", "count": "100", "month": 7}]}]),
                   patch(scenarioUpdates=[{"id": "scenario-a", "events": [{"type": "EXIT", "count": 1, "month": 7, "annualCostPerPersonWon": "1"}]}]),
                   patch(replaceScenarios=True), patch(scenarioUpdates=[{"id": "scenario-a", "name": "변경"}] * 2)]
        for args in invalid:
            with self.subTest(args=args), self.assertRaises(ValueError):
                prepare_workforce_preview(args, context, "run")
        context["draft"].update(baselineMode="manual", baselineHeadcount="")
        with self.assertRaises(ValueError):
            prepare_workforce_preview(patch(settings={"annualTotalCostWon": "1000"}), context, "run")

    def test_observation_has_typed_setting_facts_and_finish_needs_current_evidence(self) -> None:
        """도구가 검증한 인원·월·단가·증감률만 답변에서 정확한 단위로 인용할 수 있다.

        Args: 없음. Returns: 없음. Raises: AssertionError 미근거 수치·오래된 관찰 허용.
        Side Effects: 분석·실행 메모리와 근거만 변경한다.
        """
        analysis, run, business = fixture()
        run["workforceContext"] = workforce_context()
        agent = Agent(Config(), business, analysis, run)
        earlier = agent.open_workspace({"view": "company"})
        observation = agent.update_workforce_preview(patch(settings={"baselineHeadcount": 500}, scenarioUpdates=[
            {"id": "scenario-a", "payAdjustment": {"month": 8, "ratePercent": "5"}}]))
        facts = fact_catalog(observation)
        self.assertEqual({fact["display"] for fact in facts}, {"500명", "5%", "8월"})
        self.assertEqual(observation["data"]["calculationStatus"], "NOT_RUN")
        self.assertEqual(observation["data"]["nextStep"], "UI_AUTO_CALCULATE")
        self.assertIn("누락 정보가 아니며", observation["data"]["nextStepNote"])
        answer, used = render_answer(f"기준 인원은 [[{facts[0]['id']}]] 가정으로 반영합니다.", [observation], [observation["id"]])
        self.assertIn("500명", answer)
        self.assertEqual(used, [facts[0]])
        args = {"answer": "인력 조건을 반영하도록 준비했습니다.", "evidenceIds": [earlier["id"]], "actions": [], "missingInformation": []}
        with self.assertRaisesRegex(ValueError, "화면 선택"):
            agent.finish(args)
        with self.assertRaisesRegex(ValueError, "이미 준비"):
            agent.update_workforce_preview(patch())
        agent.finish({**args, "evidenceIds": [observation["id"]]})
        self.assertEqual(run["status"], "COMPLETED")
        business.query.assert_not_awaited()


class WorkforceProvider:
    """실제 도구 선택과 그 반환 근거를 인용하는 외부 호출 없는 모델 대역."""

    def __init__(self, args: dict) -> None:
        """요청할 부분 변경과 입력 관찰 기록을 준비한다.

        Args: args 도구 변경 인자. Returns: 없음. Raises: 없음.
        Side Effects: 테스트 메모리만 초기화한다.
        """
        self.args, self.contexts, self.tool_sets = deepcopy(args), [], []

    async def generate(self, messages: list[dict], tools: list[dict]) -> dict:
        """초안 문맥을 읽고 업데이트 도구 또는 근거 연결 종료를 실제 그래프에 요청한다.

        Args: messages 그래프 입력, tools 허용 도구 목록.
        Returns: Provider의 함수 호출 응답 계약.
        Raises: AssertionError 문맥·허용 도구·관찰 누락.
        Side Effects: 테스트 입력 기록만 메모리에 보관한다.
        """
        self.tool_sets.append({tool["name"] for tool in tools})
        observations = [json.loads(item["output"]) for item in messages if item.get("type") == "function_call_output"]
        if not observations:
            context = json.loads(next(item["content"] for item in messages if item.get("role") == "user"))["context"]["workforce"]
            self.contexts.append(deepcopy(context))
            name, args = "update_workforce_preview", deepcopy(self.args)
        else:
            observation = observations[-1]
            assert observation["tool"] == "update_workforce_preview", observation
            name, args = "finish_answer", {"answer": "요청한 조건을 미리보기에 반영하도록 준비했습니다.",
                "evidenceIds": [observation["id"]], "actions": [], "missingInformation": []}
        assert name in self.tool_sets[-1]
        identifier = f"workforce-call-{len(self.tool_sets)}"
        return {"items": [{"type": "function_call", "name": name, "call_id": identifier, "arguments": json.dumps(args)}],
                "calls": [{"id": identifier, "name": name, "args": args}], "usage": {}}


class WorkforceGraphTests(unittest.IsolatedAsyncioTestCase):
    """UI 초안이 이어지는 실제 LangGraph 실행과 모드별 도구 범위를 확인한다."""

    async def test_golden_workforce_missing_event_month_has_explicit_input_status(self) -> None:
        """모델이 누락 안내를 생략해도 서버가 적용 월 입력 필요를 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 적용 월·완료 상태 오표기.
        Side Effects: 합성 모델과 현재 초안 메모리만 사용한다.
        """
        analysis, run, business = fixture()
        run["workforceContext"] = workforce_context()
        cases = [{"id": "scenario-a", "events": [{"type": "HIRE", "count": 10, "month": None}]},
                 {"id": "scenario-b", "events": [{"type": "HIRE", "count": 20, "month": None}]}]
        await Agent(Config(), business, analysis, run, WorkforceProvider(patch(scenarioUpdates=cases))).execute("채용 10명과 20명을 비교해줘.")
        self.assertEqual(run["status"], "PARTIAL")
        self.assertIn("입퇴사 반영 월을 입력해 주세요.", run["answer"])
        self.assertEqual(analysis["missingInformation"], ["입퇴사 반영 월을 입력해 주세요."])
        self.assertEqual(analysis["workspaceSelection"]["workforcePatch"]["scenarioUpdates"], cases)
        business.query.assert_not_awaited()

    async def test_continuous_turns_use_fresh_revision_and_preserve_selected_scenario(self) -> None:
        """채용 인원·인건비 증감·월·보기 변경이 각 최신 초안과 같은 시나리오에 연결된다.

        Args: 없음. Returns: 없음. Raises: AssertionError 문맥·선택·revision·업무 조회 오류.
        Side Effects: 실제 LangGraph를 합성 모델과 메모리에서 실행한다.
        """
        analysis, _, business = fixture()
        context = workforce_context()
        context["draft"]["moneyUnit"] = "won"
        requests = [
            ("200명으로 바꿔", patch(scenarioUpdates=[{"id": "scenario-a", "events": [{"type": "HIRE", "count": 200, "month": 7}]}])),
            ("전체 인건비 5% 올려", patch(scenarioUpdates=[{"id": "scenario-a", "payAdjustment": {"month": None, "ratePercent": "5"}}], focus="cost")),
            ("8월부터", patch(scenarioUpdates=[{"id": "scenario-a", "payAdjustment": {"month": 8, "ratePercent": "5"}}], focus="cost")),
            ("인건비 증감 보여줘", patch(focus="cost", autoCalculate=False)),
            ("연간 필요량 48600 MM과 추가 인건비 한도 50억으로 비교해줘", patch(
                settings={"requiredAnnualManMonths": 48600, "maxAdditionalCostWon": "5000000000"}, focus="decision")),
            ("7월 인건비 원인 보여줘", patch(focus="drivers", selectedMonth=7, autoCalculate=False)),
            ("추가 인건비 한도 해제해줘", patch(settings={"maxAdditionalCostWon": None}, focus="decision")),
        ]
        for index, (message, args) in enumerate(requests):
            run = {"id": f"run-{index}", "trace": [], "usage": {"inputTokens": 0, "outputTokens": 0}, "workforceContext": deepcopy(context)}
            provider = WorkforceProvider(args)
            await Agent(Config(), business, analysis, run, provider).execute(message)
            self.assertEqual(run["status"], "COMPLETED", run)
            selection = analysis["workspaceSelection"]
            self.assertEqual(selection["expectedWorkforceRevision"], 7 + index)
            self.assertEqual(provider.contexts[0], validate_workforce_context(context))
            self.assertEqual(selection["workforcePatch"], args)
            self.assertEqual(analysis["evidence"][-1]["data"]["nextStep"], "UI_AUTO_CALCULATE" if args["autoCalculate"] else "UI_SHOW_PREVIEW")
            self.assertEqual([trace["tool"] for trace in run["trace"]], ["model", "update_workforce_preview", "model", "finish_answer"])
            for update in args["scenarioUpdates"]:
                scenario = context["draft"]["scenarios"][0]
                if "events" in update:
                    scenario["events"] = [{"id": "event-a", "annualCostPerPersonWon": "", **event} for event in update["events"]]
                if "payAdjustment" in update:
                    scenario["payAdjustment"] = deepcopy(update["payAdjustment"])
            for key in ("requiredAnnualManMonths", "maxAdditionalCostWon"):
                if key in args["settings"]:
                    context["draft"].setdefault("constraints", {})[key] = "" if args["settings"][key] is None else str(args["settings"][key])
            if "selectedMonth" in args:
                context["selectedMonth"] = args["selectedMonth"]
            context["revision"] += 1
            analysis["revision"] += 1
        self.assertEqual(context["draft"]["scenarios"][1], {"id": "scenario-b", "name": "현행 유지", "events": []})
        business.query.assert_not_awaited()

    async def test_contextless_or_goal_mode_never_receives_update_tool(self) -> None:
        """초안 없는 요청과 기존 목표 검토에서는 새 인력 변경 도구를 노출하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 도구 범위 오류.
        Side Effects: 합성 모델 호출 입력만 메모리에서 확인한다.
        """
        for mode in ("PNL_QUERY", "GOAL_REVIEW"):
            analysis, run, business = fixture()
            analysis["mode"] = mode
            if mode == "GOAL_REVIEW":
                run["workforceContext"] = workforce_context()
            provider = SimpleNamespace(generate=AsyncMock(side_effect=ModelUnavailable("합성 중단")))
            await Agent(Config(), business, analysis, run, provider).execute("도구 범위 확인")
            self.assertNotIn("update_workforce_preview", {item["name"] for item in provider.generate.await_args.args[1]})
            with self.assertRaises(ValueError):
                Agent(Config(), business, analysis, run).update_workforce_preview(patch())


class WorkforceChatApiTests(unittest.TestCase):
    """채팅 입력 검증부터 run 문맥과 실제 도구 결과 전달까지 API에서 확인한다."""

    def test_authenticated_chat_passes_only_sanitized_draft_and_no_erp_queries(self) -> None:
        """유효 문맥은 도구에 이어지고 토큰·결과 주입은 실행 생성 전에 거부된다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증·변조·도구·조회 오류.
        Side Effects: 인증·확정본의 합성 GET과 메모리 LangGraph 실행만 수행한다.
        """
        business = MockBusiness()
        provider = WorkforceProvider(patch(settings={"baselineHeadcount": 500, "annualCostPerPersonWon": "60000000"}, focus="settings"))
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=provider)
        with TestClient(app) as client:
            context = workforce_context()
            request = {"expectedRevision": 1, "message": "현재 인원 500명, 인당 연간 인건비 6천만원으로 설정해줘", "workforceContext": context}
            self.assertEqual(client.post("/api/analyses/missing/chat", json=request).status_code, 401)
            self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
            analysis_response = client.post("/api/analyses", json={"mode": "PNL_QUERY", "masterId": "1", "year": 2026})
            self.assertEqual(analysis_response.status_code, 201, analysis_response.text)
            analysis = analysis_response.json()
            path = f"/api/analyses/{analysis['id']}/chat"
            before = deepcopy(business.requests)
            invalid = client.post(path, json={**request, "workforceContext": {**context, "token": "synthetic"}})
            self.assertEqual(invalid.status_code, 422, invalid.text)
            self.assertEqual(provider.contexts, [])
            response = client.post(path, json=request)
            self.assertEqual(response.status_code, 202, response.text)
            identifier = response.json()["id"]
            deadline = time.monotonic() + 3
            result = {}
            while time.monotonic() < deadline:
                result = client.get(f"/api/runs/{identifier}").json()
                if result.get("phase") == "DONE":
                    break
                time.sleep(0.005)
            self.assertEqual(result.get("status"), "COMPLETED", result)
            self.assertEqual(result["workforceContext"], validate_workforce_context(context))
            settings = result["analysis"]["workspaceSelection"]["workforcePatch"]["settings"]
            self.assertEqual(settings, {"baselineHeadcount": 500, "annualCostPerPersonWon": "60000000", "baselineMode": "manual"})
            self.assertEqual(business.requests, before)
            self.assertEqual(len(provider.contexts), 1)

    def test_simulation_api_applies_global_pay_adjustment_to_mock_baseline(self) -> None:
        """목업 기준에서 채용 없는 인건비 증감도 서버 비용·이익 영향으로 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 증감 계산·목업 출처 오류.
        Side Effects: 인증 합성 응답과 고정 JSON 읽기·메모리 계산만 수행한다.
        """
        business = MockBusiness()
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=WorkforceProvider(patch()))
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
            before = deepcopy(business.requests)
            response = client.post("/api/workforce/simulate", json={"year": 2026,
                "baselineRef": {"datasetId": "workforce-demo-2026-v1", "organizationId": None},
                "scenarios": [{"id": "raise", "name": "하반기 인건비 인상", "events": [], "payAdjustment": {"month": 7, "ratePercent": "5"}}]})
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual(result["source"], "MOCK_BASELINE")
            self.assertEqual(result["scenarios"][0]["deltaCostWon"], "9150000000")
            self.assertEqual(result["scenarios"][0]["operatingProfitImpactWon"], "-9150000000")
            self.assertEqual(result["scenarios"][0]["deltaManMonths"], 0)
            self.assertEqual(business.requests, before)
