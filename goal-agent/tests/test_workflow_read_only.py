"""P&L Agent(경영진 전용)의 업무 화면이 조회 전용이고 업무 서버에 쓰지 않는지 확인한다."""
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from test_app import MockBusiness


class WorkflowReadOnlyTests(unittest.TestCase):
    """경영진 로그인 상태에서 업무·요청 화면 조회와 경영기획팀 계정 차단을 검증한다."""

    def setUp(self) -> None:
        """메모리 업무 서버와 경영진 세션을 준비한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 로그인 실패. Side Effects: 메모리만 초기화.
        """
        self.business = MockBusiness()
        self.app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                              client_factory=self.business, provider=object())
        self.client = TestClient(self.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "ceo@example.test"}).status_code, 200)

    def writes(self) -> list[dict]:
        """로그인 외 업무 서버 쓰기 요청만 모은다.

        Args: 없음. Returns: 합성 쓰기 요청. Raises: 없음. Side Effects: 없음.
        """
        return [item for item in self.business.requests
                if item["method"] != "GET" and item["path"] != "/api/v1/dev/sessions"]

    def test_workflow_context_is_read_only_for_confirmed_organization(self) -> None:
        """확정본의 조직을 고르면 처리 가능한 업무 없이 조회 전용 안내만 돌려준다.

        Args: 없음. Returns: 없음. Raises: AssertionError 쓰기 가능 표시. Side Effects: 합성 GET만.
        """
        response = self.client.get("/api/workflow/context", params={"year": 2026, "masterId": "1", "organizationId": "20"})
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual((data["status"], data["role"]), ("READ_ONLY", "EXECUTIVE"))
        self.assertEqual(data["organization"]["id"], "20")
        self.assertEqual((data["allowedActions"], data["submissions"]), ([], []))
        self.assertFalse(any(key.startswith("_") for key in data))
        self.assertFalse(self.writes())

    def test_unknown_organization_is_rejected(self) -> None:
        """확정본에 없는 조직은 조회하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위 밖 조직 허용. Side Effects: 합성 GET만.
        """
        response = self.client.get("/api/workflow/context", params={"year": 2026, "masterId": "1", "organizationId": "99"})
        self.assertEqual(response.status_code, 400, response.text)

    def test_request_hub_is_read_only_without_upstream_request_reads(self) -> None:
        """요청 화면은 업무 서버 요청 목록을 읽지 않고 조회 전용 안내만 돌려준다.

        Args: 없음. Returns: 없음. Raises: AssertionError 요청 목록 조회·쓰기. Side Effects: 합성 GET만.
        """
        response = self.client.get("/api/workflow/requests", params={"year": 2026, "masterId": "1"})
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual((data["status"], data["requests"], data["selected"]), ("READ_ONLY", [], None))
        self.assertFalse(any("/submission-requests" in item["path"] for item in self.business.requests))
        self.assertFalse(self.writes())

    def test_workflow_routes_are_read_only(self) -> None:
        """업무·요청 화면 경로는 조회(GET)만 제공한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 쓰기 경로 존재. Side Effects: 없음.
        """
        methods = {method for route in self.app.routes if getattr(route, "path", "").startswith("/api/workflow")
                   for method in getattr(route, "methods", set())}
        self.assertTrue(methods)
        self.assertLessEqual(methods, {"GET", "HEAD"})

    def test_planner_account_cannot_open_pl_agent(self) -> None:
        """경영기획팀 계정은 P&L Agent 세션을 받지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 경영기획팀 세션 발급. Side Effects: 합성 인증 종료.
        """
        self.business.planner_role = "PLANNER"
        with TestClient(self.app) as client:
            response = client.post("/api/auth/login", json={"email": "planner@example.test"})
            self.assertEqual(response.status_code, 403, response.text)
            self.assertEqual(response.json()["detail"]["code"], "EXECUTIVE_REQUIRED")
            self.assertNotIn("goal_session", client.cookies)


if __name__ == "__main__":
    unittest.main()
