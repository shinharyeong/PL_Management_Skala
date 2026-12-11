"""직접 입력 인력 시뮬레이션의 인증·정밀 결과·무조회 API 경계를 검증한다."""
from copy import deepcopy
import time
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from test_app import FakeProvider, MockBusiness


class WorkforceApiTests(unittest.TestCase):
    """업무 수치 조회·모델·저장 없이 기획 계정의 가정만 계산하는지 확인한다."""

    def setUp(self) -> None:
        """인증 업무 대역과 호출되면 실패하는 모델 대역을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 앱·테스트 메모리 초기화만 수행한다.
        """
        self.business, self.provider = MockBusiness(), FakeProvider(fail=True)
        self.app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                              client_factory=self.business, provider=self.provider)
        self.payload = {"year": 2027, "baselineHeadcount": 10, "annualCostPerPersonWon": "12000000",
                        "scenarios": [{"id": "hire", "name": "직접 입력 채용 가정", "events": [
                            {"type": "HIRE", "count": 2, "month": 7}]}]}

    def login(self, client: TestClient) -> None:
        """기획 계정으로 기존 인증 계약의 세션을 만든다.

        Args: client 메모리 앱 클라이언트.
        Returns: 없음. Raises: AssertionError 로그인 실패.
        Side Effects: 합성 인증 세션 메모리만 생성한다.
        """
        response = client.post("/api/auth/login", json={"email": "planner@example.test"})
        self.assertEqual(response.status_code, 200, response.text)

    def test_requires_login_and_returns_exact_assumption_without_queries(self) -> None:
        """로그인 전 요청을 막고 로그인 후 업무 수치를 읽지 않고 비용 가정을 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증·금액·외부 호출·상태 저장 오류.
        Side Effects: 합성 HTTP와 메모리 계산만 수행한다.
        """
        with TestClient(self.app) as client:
            endpoint = "/api/workforce/simulate"
            self.payload["scenarios"].append({"id": "unchanged", "name": "현행 유지", "events": []})
            self.assertEqual(client.post(endpoint, json=self.payload).status_code, 401)
            self.assertEqual(self.business.requests, [])
            self.login(client)
            before_calls = deepcopy(self.business.requests)
            before_sessions = deepcopy(self.app.state.sessions)
            response = client.post(endpoint, json=self.payload)
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual((result["kind"], result["source"], result["status"]),
                             ("WORKFORCE_SIMULATION", "USER_INPUT", "UNCONFIRMED"))
            self.assertFalse(result["erpWriteback"])
            self.assertEqual(result["baseline"]["annualCostWon"], "120000000")
            self.assertEqual(result["scenarios"][0]["annualCostWon"], "132000000")
            self.assertEqual(result["scenarios"][0]["deltaCostWon"], "12000000")
            self.assertEqual(result["scenarios"][0]["operatingProfitImpactWon"], "-12000000")
            self.assertEqual(result["scenarios"][0]["months"][6]["headcount"], 12)
            self.assertEqual(result["inputs"]["scenarios"][1]["events"], [])
            self.assertEqual(result["scenarios"][1]["annualCostWon"], result["baseline"]["annualCostWon"])
            self.assertEqual(result["scenarios"][1]["deltaCostWon"], "0")
            self.assertTrue(all(row["headcount"] == 10 and row["operatingProfitImpactWon"] == "0"
                                for row in result["scenarios"][1]["months"]))
            self.assertEqual(self.business.requests, before_calls)
            self.assertEqual(self.app.state.sessions, before_sessions)
            self.assertEqual(self.provider.messages, [])
            self.assertEqual(client.get("/api/analyses").json(), {"items": []})

    def test_invalid_inputs_use_422_without_business_reads_or_model(self) -> None:
        """잘못된 정수·비용·입력 구조를 기존 입력 오류 응답으로 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입력 오류 허용·외부 호출.
        Side Effects: 합성 HTTP 입력 검증만 수행한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            before = deepcopy(self.business.requests)
            for invalid in ({**self.payload, "baselineHeadcount": -1},
                            {**self.payload, "baselineHeadcount": True},
                            {**self.payload, "annualCostPerPersonWon": "NaN"},
                            {**self.payload, "scenarios": []},
                            {**self.payload, "masterId": "35"}):
                with self.subTest(payload=invalid):
                    response = client.post("/api/workforce/simulate", json=invalid)
                    self.assertEqual(response.status_code, 422, response.text)
                    self.assertTrue(response.json()["detail"]["message"])
            self.assertEqual(client.post("/api/workforce/simulate", json=[]).status_code, 422)
            self.assertEqual(self.business.requests, before)
            self.assertEqual(self.provider.messages, [])

    def test_executive_revalidation_is_preserved(self) -> None:
        """권한 재검증에서 경영진 역할을 잃으면 계산을 제공하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 권한 우회·업무 조회.
        Side Effects: 합성 권한 상태·세션 메모리만 변경한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            self.business.planner_role = "ORG"
            for session in self.app.state.sessions.values():
                session["checked"] = time.monotonic() - 31
            before = len(self.business.requests)
            response = client.post("/api/workforce/simulate", json=self.payload)
            self.assertEqual(response.status_code, 403, response.text)
            self.assertEqual(response.json()["detail"]["code"], "EXECUTIVE_REQUIRED")
            self.assertEqual([item["path"] for item in self.business.requests[before:]], ["/api/v1/me"])
            self.assertEqual(self.app.state.sessions, {})
            self.assertEqual(self.provider.messages, [])

    def test_optional_comparison_reads_actual_month_and_matches_selected_organization(self) -> None:
        """연결을 요청하면 같은 확정본의 전사·선택 조직 월간 실적에 변화분만 대조한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위·증감·읽기 계약 불일치.
        Side Effects: 합성 인증·업무 GET과 메모리 계산만 수행한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            payload = {**self.payload, "year": 2026, "comparison": {"masterId": "1"}}
            before = len(self.business.requests)
            result = client.post("/api/workforce/simulate", json=payload)
            self.assertEqual(result.status_code, 200, result.text)
            comparison = result.json()["profitComparison"]
            self.assertEqual(comparison["basis"]["month"], 11)
            self.assertEqual(comparison["months"][10]["actualWon"], "1610000000")
            self.assertEqual(comparison["scenarios"][0]["months"][10]["adjustedOperatingProfitWon"], "1608000000")
            self.assertEqual(comparison["scenarios"][0]["months"][10]["adjustedGapWon"], "-442000000")
            self.assertIsNone(comparison["scenarios"][0]["months"][11]["adjustedOperatingProfitWon"])
            self.assertEqual(comparison["status"], "PARTIAL")
            org = client.post("/api/workforce/simulate", json={**payload, "comparison": {"masterId": "1", "organizationId": "20"}})
            self.assertEqual(org.status_code, 200, org.text)
            comparison = org.json()["profitComparison"]
            self.assertEqual(comparison["scope"]["name"], "미디어사업부")
            self.assertEqual(comparison["scenarios"][0]["months"][10]["adjustedOperatingProfitWon"], "528000000")
            self.assertEqual(comparison["scenarios"][0]["months"][10]["adjustedGapWon"], "-522000000")
            reads = self.business.requests[before:]
            self.assertTrue(all(item["method"] == "GET" for item in reads))
            self.assertTrue(all(item["params"].get("period") == "MONTH" for item in reads if item["path"].startswith("/api/v1/home/")))
            self.assertEqual(self.provider.messages, [])
            self.assertEqual(client.get("/api/analyses").json(), {"items": []})

    def test_comparison_rejects_unknown_basis_organization_and_injected_financial_values(self) -> None:
        """기준본·조직이 없거나 클라이언트 원금액을 넣으면 계산 연결을 제공하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 허용하지 않은 비교 연결.
        Side Effects: 합성 인증·읽기 요청과 입력 검증만 수행한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            payload = {**self.payload, "year": 2026}
            for comparison, status in (({"masterId": "999"}, 404), ({"masterId": "1", "organizationId": "999"}, 422),
                                       ({"masterId": "1", "actualWon": "100"}, 422), (None, 422),
                                       ({"masterId": "1", "year": 2027}, 422)):
                with self.subTest(comparison=comparison):
                    response = client.post("/api/workforce/simulate", json={**payload, "comparison": comparison})
                    self.assertEqual(response.status_code, status, response.text)
            self.assertEqual(self.provider.messages, [])

    def test_comparison_auth_failure_propagates_and_never_becomes_empty_profit(self) -> None:
        """연결 조회 중 권한 오류를 결측 영업이익으로 숨기지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증 오류 은폐.
        Side Effects: 합성 손익 응답 상태만 변경한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            self.business.pnl_errors["MONTH"] = 403
            response = client.post("/api/workforce/simulate", json={**self.payload, "year": 2026, "comparison": {"masterId": "1"}})
            self.assertEqual(response.status_code, 403, response.text)
            self.assertNotIn("profitComparison", response.json())
            self.assertEqual(self.provider.messages, [])
