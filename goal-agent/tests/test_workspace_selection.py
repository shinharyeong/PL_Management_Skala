"""화면 선택 도구의 입력 경계와 업무 조회 없는 실제 그래프 연결을 검증한다."""
from copy import deepcopy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

from goal_agent.app import public_analysis
from goal_agent.config import Config
from goal_agent.graph import Agent, TOOLS
from goal_agent.monthly_timeline import current_period_comparison_request, selected_timeline_request
from goal_agent.provider import ModelUnavailable


def fixture() -> tuple[dict, dict, SimpleNamespace]:
    """외부 자료가 없는 손익 조회 분석과 호출 금지 업무 대역을 만든다.

    Args: 없음. Returns: 합성 분석·실행·업무 대역.
    Raises: 없음. Side Effects: 메모리 객체만 생성한다.
    """
    analysis = {"id": "analysis-workspace", "mode": "PNL_QUERY", "revision": 1,
        "basis": {"id": "35", "year": 2026, "month": 10, "label": "합성 확정본"},
        "currentProfitWon": None, "goal": None, "scenario": None, "metrics": None,
        "candidates": [], "evidence": [], "warnings": [], "history": []}
    run = {"id": "run-workspace", "trace": [], "usage": {"inputTokens": 0, "outputTokens": 0}}
    business = SimpleNamespace(query=AsyncMock(side_effect=AssertionError("화면 선택에서 업무 조회는 허용하지 않습니다.")))
    return analysis, run, business


class WorkspaceProvider:
    """화면 도구 선택과 해당 관찰 인용을 돌려주는 합성 모델."""

    def __init__(self, args: dict) -> None:
        """모델 대역의 도구 입력과 호출 기록을 준비한다.

        Args: args 화면 선택 도구 입력. Returns: 없음.
        Raises: 없음. Side Effects: 메모리 초기화만 수행한다.
        """
        self.args, self.inputs, self.step = deepcopy(args), [], 0

    async def generate(self, messages: list, tools: list) -> dict:
        """실제 그래프가 실행할 화면 선택 또는 근거 인용 종료 호출을 반환한다.

        Args: messages 그래프 대화, tools 제공된 함수 스키마.
        Returns: 함수 호출과 사용량을 가진 모델 응답 형태.
        Raises: AssertionError 필요한 도구가 제공되지 않거나 화면 관찰이 없을 때.
        Side Effects: 입력과 단계 기록만 메모리에 갱신한다.
        """
        self.inputs.append(deepcopy(messages))
        self.step += 1
        if self.step == 1:
            name, args = "open_workspace", self.args
        else:
            observation = json.loads(messages[-1]["output"])
            assert observation["tool"] == "open_workspace"
            name, args = "finish_answer", {"answer": "요청한 화면을 열었습니다. 기준 인원과 평균 연간 인건비, 반영 시점은 화면에서 입력해 주세요.",
                "evidenceIds": [observation["id"]], "actions": [], "missingInformation": []}
        assert name in {tool["name"] for tool in tools}
        identifier = f"call-workspace-{self.step}"
        return {"items": [{"type": "function_call", "name": name, "call_id": identifier, "arguments": json.dumps(args)}],
            "calls": [{"id": identifier, "name": name, "args": args}], "usage": {}}


class WorkspaceSelectionTests(unittest.IsolatedAsyncioTestCase):
    """선택 관찰·가정 검증·실행 수명과 기존 근거 규칙을 검증한다."""

    def test_all_views_have_public_selection_and_observation(self) -> None:
        """허용 화면마다 실제 관찰과 공개 분석의 동일 선택을 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 선택·근거 불일치.
        Side Effects: 합성 분석 메모리만 변경한다.
        """
        for view in ("company", "control", "organizations", "explanations", "workforce", "workflow"):
            with self.subTest(view=view):
                analysis, run, business = fixture()
                observation = Agent(Config(), business, analysis, run).open_workspace({"view": view})
                expected = {"view": view, "scenarios": [], "selectedRunId": run["id"]}
                self.assertEqual(analysis["workspaceSelection"], expected)
                self.assertEqual(observation["data"]["selection"], expected)
                self.assertEqual(observation["data"]["basis"], analysis["basis"])
                self.assertEqual(observation["source"]["path"], "server:workspace-selection")
                self.assertEqual(observation["facts"], [])
                public = public_analysis(analysis)
                self.assertEqual(public["workspaceSelection"], expected)
                public["workspaceSelection"]["view"] = "changed"
                self.assertEqual(analysis["workspaceSelection"]["view"], view)
                business.query.assert_not_awaited()

    def test_workforce_preserves_user_counts_and_unspecified_month(self) -> None:
        """명시한 인원만 보존하고 빠진 인원과 시점을 정규화한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 사용자 가정 변형.
        Side Effects: 합성 분석 메모리만 변경한다.
        """
        analysis, run, business = fixture()
        scenarios = [{"name": " 100명 채용 ", "hires": 100}, {"name": "200명 채용", "hires": 200, "month": None},
                     {"name": "퇴사 반영", "exits": 100000, "month": 1}, {"name": "연말 유지", "hires": 0, "exits": 0, "month": 12}]
        before = deepcopy(scenarios)
        Agent(Config(), business, analysis, run).open_workspace({"view": "workforce", "scenarios": scenarios})
        self.assertEqual(scenarios, before)
        self.assertEqual(analysis["workspaceSelection"]["scenarios"], [
            {"name": "100명 채용", "hires": 100, "exits": 0, "month": None},
            {"name": "200명 채용", "hires": 200, "exits": 0, "month": None},
            {"name": "퇴사 반영", "hires": 0, "exits": 100000, "month": 1},
            {"name": "연말 유지", "hires": 0, "exits": 0, "month": 12}])
        business.query.assert_not_awaited()

    def test_rejects_view_ranges_extra_fields_and_non_workforce_scenarios(self) -> None:
        """화면·개수·인원·시점과 비용 등 미허용 필드를 저장 전에 거절한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 미허용 입력 수락 또는 상태 변경.
        Side Effects: 합성 분석 메모리만 사용한다.
        """
        invalid = [None, [], {}, {"view": "goal"}, {"view": []}, {"view": "company", "scenarios": []},
            {"view": "workforce", "currentHeadcount": 10}, {"view": "workforce", "scenarios": None},
            {"view": "workforce", "scenarios": [{"name": "가정"}] * 5}]
        rows = [{}, {"name": " "}, {"name": "가" * 41}, {"name": 10}, {"name": "가정", "annualCost": 50000}]
        for field in ("hires", "exits"):
            rows.extend({"name": "가정", field: value} for value in (-1, 100001, True, 1.5, "100", None))
        rows.extend({"name": "가정", "month": value} for value in (0, 13, True, 2.5, "3"))
        invalid.extend({"view": "workforce", "scenarios": [row]} for row in rows)
        for args in invalid:
            with self.subTest(args=args):
                analysis, run, business = fixture()
                before = deepcopy(analysis)
                with self.assertRaises(ValueError):
                    Agent(Config(), business, analysis, run).open_workspace(args)
                self.assertEqual(analysis, before)
                business.query.assert_not_awaited()

    def test_schema_limits_and_goal_mode_rejection(self) -> None:
        """스키마 경계와 기존 목표 분석에서의 도구 실행 차단을 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 스키마·모드 경계 누락.
        Side Effects: 합성 분석 메모리만 사용한다.
        """
        spec = next(tool for tool in TOOLS if tool["name"] == "open_workspace")["parameters"]
        self.assertFalse(spec["additionalProperties"])
        self.assertEqual(spec["required"], ["view"])
        self.assertEqual(spec["properties"]["scenarios"]["maxItems"], 4)
        scenario = spec["properties"]["scenarios"]["items"]
        self.assertFalse(scenario["additionalProperties"])
        self.assertEqual(scenario["properties"]["name"]["maxLength"], 40)
        self.assertEqual(scenario["properties"]["hires"]["maximum"], 100000)
        analysis, run, business = fixture()
        analysis["mode"] = "GOAL_REVIEW"
        with self.assertRaises(ValueError):
            Agent(Config(), business, analysis, run).open_workspace({"view": "company"})
        self.assertNotIn("workspaceSelection", analysis)

    def test_finish_requires_current_selection_evidence_and_rejects_literal_counts(self) -> None:
        """화면 선택의 인용을 요구하며 사용자 인원도 직접 수치 답변으로 허용하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인용·수치 검증 우회.
        Side Effects: 합성 분석·실행 메모리만 변경한다.
        """
        analysis, run, business = fixture()
        agent = Agent(Config(), business, analysis, run)
        previous = agent.open_workspace({"view": "company"})
        selected = agent.open_workspace({"view": "workforce", "scenarios": [{"name": "100명 채용", "hires": 100}]})
        args = {"answer": "요청한 화면을 열었습니다.", "evidenceIds": [previous["id"]], "actions": [], "missingInformation": []}
        with self.assertRaisesRegex(ValueError, "화면 선택"):
            agent.finish(args)
        with self.assertRaises(ValueError):
            agent.finish(args | {"answer": "100명을 채용합니다.", "evidenceIds": [selected["id"]]})
        agent.finish(args | {"evidenceIds": [selected["id"]]})
        self.assertEqual(run["status"], "COMPLETED")

    async def test_real_graph_selects_scenarios_without_business_queries(self) -> None:
        """사용자 채용 비교 요청을 합성 모델의 실제 도구 실행과 종료까지 연결한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조회 발생·선택 누락·실행 실패.
        Side Effects: LangGraph와 합성 모델을 메모리에서 실행한다. 외부 모델 호출 없음.
        """
        analysis, run, business = fixture()
        provider = WorkspaceProvider({"view": "workforce", "scenarios": [
            {"name": "100명 채용", "hires": 100}, {"name": "200명 채용", "hires": 200}]})
        agent = Agent(Config(), business, analysis, run, provider)
        await agent.execute("신규로 100명 또는 200명을 채용하는 인력 시뮬레이션을 보여줘")
        self.assertEqual(run["status"], "COMPLETED")
        self.assertEqual(provider.step, 2)
        self.assertEqual([item["hires"] for item in analysis["workspaceSelection"]["scenarios"]], [100, 200])
        self.assertTrue(all(item["month"] is None for item in analysis["workspaceSelection"]["scenarios"]))
        self.assertEqual(run["citations"], [analysis["evidence"][0]["id"]])
        self.assertEqual([item["tool"] for item in run["trace"]], ["model", "open_workspace", "model", "finish_answer"])
        self.assertEqual(json.loads(provider.inputs[0][1]["content"])["context"]["mode"], "PNL_QUERY")
        business.query.assert_not_awaited()

    async def test_golden_pnl_open_monthly_control_does_not_run_timeline_query(self) -> None:
        """월별 관제 화면 이동만 요청하면 기존 화면 선택만 완료한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 자료 조회가 화면 이동을 가로채는 경우.
        Side Effects: LangGraph·합성 모델과 분석 메모리만 사용한다.
        """
        analysis, run, business = fixture()
        await Agent(Config(), business, analysis, run, WorkspaceProvider({"view": "control"})).execute("이 버전의 월별 영업이익 화면을 열어줘.")
        self.assertEqual(run["status"], "COMPLETED")
        self.assertEqual(analysis["workspaceSelection"]["view"], "control")
        self.assertEqual([step["tool"] for step in run["trace"] if step["tool"] != "model"], ["open_workspace", "finish_answer"])
        business.query.assert_not_awaited()

    def test_golden_pnl_explicit_org_period_and_screen_are_not_forced_to_corporate_timeline(self) -> None:
        """특정 조직·다른 연도·요청월·단순 화면은 전사 월별 조회로 강제하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 사용자가 지정한 범위를 덮어쓰는 경우.
        Side Effects: 없음. 문장 분류만 메모리에서 검사한다.
        """
        for question in ("미디어사업부 월별 영업이익 보여줘", "이 버전 기준 월별 미디어 실적 보여줘",
                         "이 확정본으로 월별 영업이익 중 12월은 얼마야?", "2025년 전사 월별 실적 추이를 알려줘",
                         "이 버전의 월별 영업이익 화면을 열어줘", "전사 월별 실적 제출 현황을 알려줘"):
            with self.subTest(question=question):
                self.assertFalse(selected_timeline_request(question, 2026))
        self.assertTrue(selected_timeline_request("전사 월별 영업이익 계획 대비 실적을 알려줘", 2026))

    def test_current_period_comparison_gate_preserves_other_scopes(self) -> None:
        """현재 전사 두 기간을 모두 요구할 때만 고정 조회를 사용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 지정 범위를 서버가 덮어쓸 때.
        Side Effects: 없음. 질문 문자열만 검사한다.
        """
        self.assertTrue(current_period_comparison_request("이번 기준월 전사 영업이익 실적과 올해 연간 전망을 비교해서 보여줘", 2026))
        for question in ("네트워크인프라부문 이번 기준월 영업이익 실적과 연간 전망을 비교해줘",
                         "이번 기준월 전사 영업이익 실적과 2025년 연간 전망을 비교해줘",
                         "12월 전사 영업이익 실적과 연간 전망을 비교해줘",
                         "전사 연간 영업이익 전망을 알려줘"):
            with self.subTest(question=question):
                self.assertFalse(current_period_comparison_request(question, 2026))
        prompt = "이 버전 기준 월별 손익과 소명을 보여줘.\n\n대시보드 선택 문맥: "
        suffix = ". 실제 질문을 우선하세요. 선택 소명을 묻는 경우 해당 소명 ID와 조직 ID의 수락 원문을 조회하세요."
        self.assertTrue(selected_timeline_request(prompt + '{"label":"11월 전사 손익","relation":"monthly"}' + suffix, 2026))
        self.assertFalse(selected_timeline_request(prompt + '{"organizationId":"20","relation":"organization"}' + suffix, 2026))

    async def test_new_run_clears_old_selection_even_if_model_fails(self) -> None:
        """새 질문이 모델 실패로 끝나도 이전 화면 선택 이벤트가 남지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 오래된 선택 재노출.
        Side Effects: 합성 모델 실패와 메모리 초기화만 수행한다.
        """
        analysis, run, business = fixture()
        Agent(Config(), business, analysis, run).open_workspace({"view": "workforce"})
        run = {"id": "run-next", "trace": [], "usage": {"inputTokens": 0, "outputTokens": 0}}
        provider = SimpleNamespace(generate=AsyncMock(side_effect=ModelUnavailable("합성 모델 실패")))
        await Agent(Config(), business, analysis, run, provider).execute("현재 질문만 처리해줘")
        self.assertNotIn("workspaceSelection", analysis)
        self.assertEqual(run["status"], "FAILED")
        self.assertEqual(analysis["evidence"][0]["tool"], "open_workspace")
        business.query.assert_not_awaited()

    async def test_goal_model_does_not_receive_workspace_tool(self) -> None:
        """목표 분석에는 새 화면 선택 도구를 노출하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기존 모드 도구 범위 변경.
        Side Effects: 실패 모델 대역의 입력을 메모리에서만 검사한다.
        """
        analysis, run, business = fixture()
        analysis["mode"] = "GOAL_REVIEW"
        provider = SimpleNamespace(generate=AsyncMock(side_effect=ModelUnavailable("합성 종료")))
        await Agent(Config(), business, analysis, run, provider).execute("기존 목표 검토")
        tools = provider.generate.await_args.args[1]
        self.assertNotIn("open_workspace", {tool["name"] for tool in tools})
        self.assertIn("calculate_scenarios", {tool["name"] for tool in tools})
