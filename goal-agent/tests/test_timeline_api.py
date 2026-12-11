"""월별 관제 API의 인증·선택 기준·읽기 전용 응답 경계를 검증한다."""
import time
import unittest

from fastapi.testclient import TestClient
import httpx

from goal_agent.app import create_app
from goal_agent.config import Config
from test_app import FakeProvider, MockBusiness


class TimelineApiBusiness(MockBusiness):
    """기존 업무 대역에 서로 다른 두 월의 확정본과 전사 실적을 추가한다."""

    def respond(self, request: httpx.Request) -> httpx.Response:
        """기존 인증·집계 경로를 유지하고 월별 출처와 전사 금액만 달리한다.

        Args: request 실제 업무 어댑터의 메모리 HTTP 요청.
        Returns: 기존 응답 또는 월별 합성 JSON.
        Raises: ValueError 기존 대역 요청 오류.
        Side Effects: 상위 대역의 메모리 요청 기록만 갱신한다. 외부 호출 없음.
        """
        response = super().respond(request)
        if request.method == "GET" and request.url.path == "/api/v1/masters":
            return httpx.Response(200, json={"items": [
                {"id": "1", "year": 2026, "month": 11, "seq": 1, "label": "master_ver11.01", "state": "CONFIRMED"},
                {"id": "2", "year": 2026, "month": 10, "seq": 1, "label": "master_ver10.01", "state": "CONFIRMED"}]})
        if response.status_code == 200 and request.url.path == "/api/v1/home/pnl" \
                and request.url.params.get("period") == "MONTH" and request.url.params.get("month") == "10":
            return httpx.Response(200, json={"dataStatus": "CONFIRMED", "kpis": [
                {"key": "OP", "actual": "-100.000001", "vsPlanAmount": "-20.000002"}]})
        return response


class TimelineApiTests(unittest.TestCase):
    """모델을 호출하지 않는 관제 요청의 실제 FastAPI 계약을 확인한다."""

    def setUp(self) -> None:
        """월별 업무 대역과 호출되면 실패하는 모델 대역을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 앱과 테스트 메모리 초기화. 포트·파일·모델 호출 없음.
        """
        self.business, self.provider = TimelineApiBusiness(), FakeProvider(fail=True)
        self.business.explanations = {"items": [], "reviewing": []}
        self.app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                              client_factory=self.business, provider=self.provider)

    def login(self, client: TestClient) -> None:
        """기획 계정으로 실제 앱의 메모리 세션을 발급받는다.

        Args: client 포트 없이 실행한 앱 클라이언트.
        Returns: 없음. Raises: AssertionError 합성 로그인 실패.
        Side Effects: 앱·업무 대역의 로그인 메모리만 생성한다.
        """
        response = client.post("/api/auth/login", json={"email": "planner@example.test"})
        self.assertEqual(response.status_code, 200, response.text)

    def test_auth_basis_contract_exact_values_and_basis_change_without_model(self) -> None:
        """로그인·확정본을 확인하고 기준 변경 시 새 기간과 원 금액을 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증·금액·기간·조회 계약 오류.
        Side Effects: 메모리 HTTP 조회만 수행한다.
        """
        with TestClient(self.app) as client:
            url = "/api/dashboard/timeline?year=2026&masterId=1"
            self.assertEqual(client.get(url).status_code, 401)
            self.login(client)
            missing = client.get("/api/dashboard/timeline?year=2026&masterId=999")
            self.assertEqual(missing.status_code, 404)
            self.assertEqual(missing.json()["detail"]["code"], "BASIS_NOT_FOUND")
            self.assertFalse(any(item["path"] == "/api/v1/home/pnl" for item in self.business.requests))
            response = client.get(url)
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual(result["basis"]["id"], "1")
            self.assertEqual((result["period"], result["unit"]), ("MONTHLY_SERIES", "KRW"))
            self.assertEqual(result["policy"], "LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS")
            self.assertEqual([item["month"] for item in result["months"]], list(range(1, 13)))
            self.assertEqual(result["months"][10]["company"], {"actualWon": "1610000000", "planWon": "2050000000", "gapWon": "-440000000", "revenueWon": None, "costWon": None})
            self.assertEqual(result["months"][9]["company"]["actualWon"], "-100.000001")
            self.assertEqual(result["months"][9]["company"]["planWon"], "-79.999999")
            self.assertEqual(result["months"][9]["monthly"]["planSource"]["fromMonth"], 10)
            self.assertEqual(result["months"][9]["monthly"]["planSource"]["toMonth"], 10)
            self.assertTrue(all(item["status"] == "NO_CONFIRMED_MASTER" for item in result["months"][:9]))
            self.assertEqual(result["months"][11]["status"], "AFTER_BASIS")
            before_change = len(self.business.requests)
            earlier = client.get("/api/dashboard/timeline?year=2026&masterId=2")
            self.assertEqual(earlier.status_code, 200, earlier.text)
            changed = earlier.json()
            self.assertEqual((changed["basis"]["id"], changed["basis"]["month"]), ("2", 10))
            self.assertEqual(changed["months"][9]["company"]["actualWon"], "-100.000001")
            self.assertEqual(changed["months"][10]["status"], "AFTER_BASIS")
            self.assertIsNone(changed["months"][10]["company"])
            changed_pnl = [item for item in self.business.requests[before_change:] if item["path"] == "/api/v1/home/pnl"]
            self.assertEqual([item["params"] for item in changed_pnl], [{"masterId": "2", "year": "2026", "month": "10", "period": "MONTH"}])
            self.assertEqual(self.provider.messages, [])
            self.assertEqual(client.get("/api/analyses").json(), {"items": []})
            self.assertTrue(all(item["method"] == "GET" for item in self.business.requests if item["path"] != "/api/v1/dev/sessions"))

    def test_executive_role_is_required_on_login_and_revalidation(self) -> None:
        """조직 계정 및 재검증에서 경영진 권한을 잃은 계정의 관제 접근을 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 경영진 권한 우회·세션 잔류.
        Side Effects: 합성 계정·세션 메모리만 변경한다.
        """
        with TestClient(self.app) as client:
            denied = client.post("/api/auth/login", json={"email": "organization@example.test"})
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(client.get("/api/dashboard/timeline?year=2026&masterId=1").status_code, 401)
            self.login(client)
            self.business.planner_role = "ORG"
            for session in self.app.state.sessions.values():
                session["checked"] = time.monotonic() - 31
            response = client.get("/api/dashboard/timeline?year=2026&masterId=1")
            self.assertEqual(response.status_code, 403, response.text)
            self.assertEqual(response.json()["detail"]["code"], "EXECUTIVE_REQUIRED")
            self.assertEqual(self.app.state.sessions, {})
            self.assertEqual(self.provider.messages, [])

    def test_read_failure_preserves_session_but_read_401_discards_it(self) -> None:
        """일반 조회 장애는 월별 미확인, 읽기 중 인증 만료는 세션 해제로 처리한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 장애·인증 구분 오류.
        Side Effects: 합성 업무 오류 및 앱 메모리 세션 처리만 수행한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            url = "/api/dashboard/timeline?year=2026&masterId=1"
            self.business.pnl_errors["MONTH"] = 503
            partial = client.get(url)
            self.assertEqual(partial.status_code, 200, partial.text)
            self.assertEqual([item["status"] for item in partial.json()["months"][9:11]], ["UNAVAILABLE", "UNAVAILABLE"])
            self.assertTrue(self.app.state.sessions)
            self.business.pnl_errors["MONTH"] = 401
            expired = client.get(url)
            self.assertEqual(expired.status_code, 401, expired.text)
            self.assertEqual(expired.json()["detail"]["code"], "AUTH_REQUIRED")
            self.assertEqual(self.app.state.sessions, {})
            self.assertFalse(client.get("/api/auth/session").json()["authenticated"])
            self.assertEqual(client.get(url).status_code, 401)
            self.assertEqual(self.provider.messages, [])
