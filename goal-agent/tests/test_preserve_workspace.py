"""화면 내 분석 버튼의 읽기 요청과 일반 채팅의 화면 변경을 분리해 검증한다."""
from copy import deepcopy
import json
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from goal_agent.app import Chat, create_app
from goal_agent.config import Config
from goal_agent.graph import Agent
from goal_agent.provider import ModelUnavailable
from test_app import MockBusiness
from test_workspace_selection import fixture
from test_workforce_chat import workforce_context


class ReadOnlyProvider:
    """현재 화면을 유지한 월간 조회와 근거 기반 종료를 선택하는 모델 대역."""

    def __init__(self, preserve: bool) -> None:
        """검증할 화면 유지 조건과 입력 기록을 준비한다.

        Args: preserve 기대 화면 유지값. Returns: 없음. Raises: 없음. Side Effects: 메모리 생성.
        """
        self.preserve, self.calls = preserve, []

    async def generate(self, messages: list, tools: list) -> dict:
        """모델에 전달된 실제 도구와 문맥을 확인한 뒤 조회·답변을 실행한다.

        Args: messages 대화 문맥, tools 실제 제공 도구. Returns: 합성 모델 응답.
        Raises: AssertionError 화면 유지 조건 누락. Side Effects: 메모리 기록만.
        """
        context = json.loads(next(message["content"] for message in messages if message.get("role") == "user"))["context"]
        assert context["preserveWorkspace"] is self.preserve
        names = {tool["name"] for tool in tools}
        assert ("open_workspace" not in names) is self.preserve
        if self.preserve:
            assert "update_workforce_preview" not in names
        assert "monthly_pnl" in names
        self.calls.append(deepcopy(context))
        observations = [json.loads(message["output"]) for message in messages if message.get("type") == "function_call_output"]
        if not observations:
            name, args = "monthly_pnl", {"organizationId": "20"}
        else:
            name, args = "finish_answer", {"answer": "선택 조직의 기준월 계획과 실적을 확인했습니다.",
                "evidenceIds": [observations[-1]["id"]], "actions": [], "missingInformation": []}
        identifier = "preserve-" + str(len(self.calls))
        return {"items": [{"type": "function_call", "name": name, "call_id": identifier, "arguments": json.dumps(args)}],
                "calls": [{"id": identifier, "name": name, "args": args}], "usage": {}}


class PreserveWorkspaceTests(unittest.IsolatedAsyncioTestCase):
    """도구 노출뿐 아니라 직접 실행 우회도 막는 경계를 확인한다."""

    async def test_preserve_hides_both_tools_even_with_workforce_context(self) -> None:
        """인력 문맥이 있어도 조회 요청에는 화면 이동·조건 변경 도구가 없다.

        Args: 없음. Returns: 없음. Raises: AssertionError 도구 노출 오류. Side Effects: 모델 대역 입력 기록만.
        """
        analysis, run, business = fixture()
        run.update(preserveWorkspace=True, workforceContext=workforce_context())
        provider = SimpleNamespace(generate=AsyncMock(side_effect=ModelUnavailable("합성 종료")))
        await Agent(Config(), business, analysis, run, provider).execute("현재 조건의 인건비 증감을 분석해줘")
        messages, tools = provider.generate.await_args.args
        self.assertNotIn("open_workspace", {tool["name"] for tool in tools})
        self.assertNotIn("update_workforce_preview", {tool["name"] for tool in tools})
        self.assertIn("monthly_pnl", {tool["name"] for tool in tools})
        context = json.loads(next(message["content"] for message in messages if message.get("role") == "user"))["context"]
        self.assertTrue(context["preserveWorkspace"])
        self.assertIn("화면을 열었다거나 설정을 반영했다고 말하지 않는다", messages[0]["content"])

    def test_direct_workspace_and_workforce_calls_are_rejected(self) -> None:
        """모델이 제공되지 않은 도구를 반환해도 화면이나 입력이 바뀌지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 직접 실행 우회. Side Effects: 없음.
        """
        analysis, run, business = fixture()
        run.update(preserveWorkspace=True, workforceContext=workforce_context())
        before = deepcopy(analysis)
        agent = Agent(Config(), business, analysis, run)
        with self.assertRaises(ValueError):
            agent.open_workspace({"view": "organizations"})
        with self.assertRaises(ValueError):
            agent.update_workforce_preview({})
        self.assertEqual(analysis, before)
        business.query.assert_not_awaited()

    def test_default_and_explicit_false_keep_normal_navigation(self) -> None:
        """기존 채팅 기본값과 명시적 false는 화면 선택을 그대로 허용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기존 동작 회귀. Side Effects: 합성 메모리만.
        """
        self.assertFalse(Chat(expectedRevision=1, message="조직별 비교 열어줘").preserveWorkspace)
        for value in (None, False):
            analysis, run, business = fixture()
            if value is not None:
                run["preserveWorkspace"] = value
            Agent(Config(), business, analysis, run).open_workspace({"view": "organizations"})
            self.assertEqual(analysis["workspaceSelection"]["view"], "organizations")


class PreserveWorkspaceApiTests(unittest.TestCase):
    """실제 Chat DTO부터 실행 문맥·월간 읽기 답변까지 연결을 검증한다."""

    def test_api_preserves_flag_and_reads_monthly_pnl_without_navigation(self) -> None:
        """분석 버튼 플래그는 실행에 남고 조회 금액·답변을 유지한 채 화면 도구를 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 문맥·조회·응답 오류. Side Effects: 합성 HTTP와 메모리만.
        """
        for preserve in (True, False):
            with self.subTest(preserve=preserve):
                business, provider = MockBusiness(), ReadOnlyProvider(preserve)
                app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=provider)
                with TestClient(app) as client:
                    self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
                    analysis = client.post("/api/analyses", json={"mode": "PNL_QUERY", "masterId": "1", "year": 2026}).json()
                    body = {"expectedRevision": 1, "message": "이 조직의 기준월 계획 대비 실적을 분석해줘"}
                    if preserve:
                        body["preserveWorkspace"] = True
                    response = client.post(f"/api/analyses/{analysis['id']}/chat", json=body)
                    self.assertEqual(response.status_code, 202, response.text)
                    deadline, result = time.monotonic() + 3, {}
                    while time.monotonic() < deadline:
                        result = client.get("/api/runs/" + response.json()["id"]).json()
                        if result.get("phase") == "DONE":
                            break
                        time.sleep(0.005)
                    self.assertEqual(result["status"], "COMPLETED", result)
                    self.assertIs(result["preserveWorkspace"], preserve)
                    self.assertEqual([item["tool"] for item in result["trace"]], ["model", "monthly_pnl", "model", "finish_answer"])
                    self.assertNotIn("workspaceSelection", result["analysis"])
                    self.assertIn("확인했습니다", result["analysis"]["answer"])
                    self.assertTrue(all(row["method"] == "GET" for row in business.requests if row["path"] != "/api/v1/dev/sessions"))
