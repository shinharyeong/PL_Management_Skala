"""본 서비스 토큰 연결(/api/auth/token)·경영진 허용·배포 설정(내부 주소·쿠키 경로)을 검증한다."""
from __future__ import annotations

import os
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from dataclasses import replace

from goal_agent.app import create_app
from goal_agent.config import Config, load_config
from test_app import FakeProvider, MockBusiness


class TokenLinkTests(unittest.TestCase):
    """같은 도메인 본 서비스에서 로그인한 토큰으로 다시 로그인하지 않고 들어온다."""

    def setUp(self) -> None:
        self.business = MockBusiness()
        self.config = Config(origin="http://testserver", business_url="https://business.example.test", api_key="")

    def application(self, provider: FakeProvider | None = None, **changes: object):
        return create_app(replace(self.config, **changes), client_factory=self.business, provider=provider)

    def test_executive_token_opens_session_without_dev_login(self) -> None:
        """경영진 토큰은 개발 로그인이 꺼져 있어도 세션을 만들고, 토큰을 새로 발급·폐기하지 않는다."""
        self.business.planner_role = "EXECUTIVE"
        app = self.application(FakeProvider(), dev_login=False, cookie_path="/pl-agent")
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 403)
            response = client.post("/api/auth/token", json={"token": "main-service-token"})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["actor"]["role"], "EXECUTIVE")
            self.assertNotIn("main-service-token", response.text)
            self.assertIn("Path=/pl-agent", response.headers["set-cookie"])
            self.assertIn("HttpOnly", response.headers["set-cookie"])
            calls = [(item["method"], item["path"], item["authorization"]) for item in self.business.requests]
            self.assertIn(("GET", "/api/v1/me", "Bearer main-service-token"), calls)
            self.assertNotIn("/api/v1/dev/sessions", [path for _, path, _ in calls])
            self.assertNotIn("DELETE", [method for method, _, _ in calls])
            client.cookies.set("goal_session", next(iter(app.state.sessions)), path="/")
            self.assertTrue(client.get("/api/auth/session").json()["authenticated"])

    def test_expired_or_organization_token_is_rejected(self) -> None:
        """만료 토큰은 401, 조직 담당자 토큰은 403이고 세션이 남지 않는다."""
        app = self.application(FakeProvider())
        with TestClient(app) as client:
            expired = client.post("/api/auth/token", json={"token": "expired-token"})
            self.assertEqual(expired.status_code, 401)
            self.assertEqual(expired.json()["detail"]["code"], "LOGIN_REQUIRED")
            self.business.planner_role = "ORG_MANAGER"
            organization = client.post("/api/auth/token", json={"token": "org-token"})
            self.assertEqual(organization.status_code, 403)
            self.assertEqual(client.post("/api/auth/token", json={"token": "bad token!"}).status_code, 422)
            self.assertFalse(app.state.sessions)


class DeploymentConfigTests(unittest.TestCase):
    """클러스터 배포용 설정: 내부 Service 주소는 HTTP 허용, 외부 주소는 HTTPS만, 쿠키 경로 검사."""

    def load(self, **env: str):
        values = {"GOAL_ENV_FILE": "/nonexistent/goal-agent.env", **env}
        with mock.patch.dict(os.environ, values, clear=False):
            for key in ("GOAL_BUSINESS_URL", "GOAL_COOKIE_PATH"):
                if key not in env:
                    os.environ.pop(key, None)
            return load_config()

    def test_internal_service_http_and_cookie_path(self) -> None:
        config = self.load(GOAL_BUSINESS_URL="http://backend:8080", GOAL_ORIGIN="https://p1-2.skala-ai.com", GOAL_COOKIE_PATH="/pl-agent")
        self.assertEqual(config.business_url, "http://backend:8080")
        self.assertEqual(config.cookie_path, "/pl-agent")
        with self.assertRaises(ValueError):
            self.load(GOAL_BUSINESS_URL="http://business.example.com")
        with self.assertRaises(ValueError):
            self.load(GOAL_COOKIE_PATH="pl-agent; Domain=evil")

    def test_blank_model_uses_astra_and_explicit_model_takes_precedence(self) -> None:
        """빈 설정의 Astra 기본값과 명시한 모델 선택을 검사한다.

        Args: 없음. Returns: 없음. Raises: AssertionError.
        Side Effects: 테스트에서 환경변수만 잠시 바꾼다.
        """
        self.assertEqual(self.load(OPENAI_MODEL="  ").model, "gpt-6.2-astra")
        self.assertEqual(self.load(OPENAI_MODEL=" gpt-6-luna ").model, "gpt-6-luna")


if __name__ == "__main__":
    unittest.main()
