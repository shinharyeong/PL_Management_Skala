"""목업 기준 조회·참조 계산의 인증·변조 방지와 기존 손익 연결을 검증한다."""
from copy import deepcopy
import time
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from test_app import FakeProvider, MockBusiness
from test_workforce_baseline import fixed_payload


class WorkforceBaselineApiTests(unittest.TestCase):
    """파일 생성·외부 모델·업무 쓰기 없이 고정 인력 기준 흐름을 확인한다."""

    def setUp(self) -> None:
        """독립된 메모리 앱과 외부 호출이 필요 없는 업무·모델 대역을 만든다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 테스트 메모리 초기화만 수행한다.
        """
        self.business, self.provider = MockBusiness(), FakeProvider(fail=True)
        self.app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                              client_factory=self.business, provider=self.provider)

    def login(self, client: TestClient) -> None:
        """기획 계정의 기존 인증 세션을 메모리에 만든다.

        Args: client 테스트 HTTP 클라이언트.
        Returns: 없음. Raises: AssertionError 로그인 실패.
        Side Effects: 합성 인증 세션만 생성한다.
        """
        response = client.post("/api/auth/login", json={"email": "planner@example.test"})
        self.assertEqual(response.status_code, 200, response.text)

    def test_catalog_requires_auth_and_unknown_year_is_explicit(self) -> None:
        """기준 목록은 인증 후 제공하고 없는 연도는 대체하지 않고 404로 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증·출처·조회 경계 오류.
        Side Effects: 고정 JSON 읽기와 합성 HTTP만 수행한다.
        """
        with TestClient(self.app) as client:
            self.assertEqual(client.get("/api/workforce/baselines?year=2026").status_code, 401)
            self.assertEqual(client.post("/api/workforce/simulate", json=fixed_payload()).status_code, 401)
            self.assertEqual(self.business.requests, [])
            self.login(client)
            before = deepcopy(self.business.requests)
            response = client.get("/api/workforce/baselines?year=2026")
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual((response.json()["source"], len(response.json()["items"])), ("MOCK", 11))
            missing = client.get("/api/workforce/baselines?year=2027")
            self.assertEqual(missing.status_code, 404)
            self.assertEqual(missing.json()["detail"]["code"], "WORKFORCE_BASELINE_NOT_FOUND")
            self.assertEqual(client.get("/api/workforce/baselines").status_code, 422)
            self.assertEqual(self.business.requests, before)
            self.assertEqual(self.provider.messages, [])

    def test_fixed_company_and_organization_costs_need_no_business_or_model(self) -> None:
        """목업 기준은 서버에서 선택하며 전사·조직의 비용과 M/M에 같은 기준을 적용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 금액·출처·불필요한 외부 접근.
        Side Effects: 고정 JSON 읽기와 합성 HTTP 계산만 수행한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            before_calls, before_sessions = deepcopy(self.business.requests), deepcopy(self.app.state.sessions)
            company = client.post("/api/workforce/simulate", json=fixed_payload())
            self.assertEqual(company.status_code, 200, company.text)
            result = company.json()
            self.assertEqual((result["source"], result["status"], result["erpWriteback"]), ("MOCK_BASELINE", "UNCONFIRMED", False))
            self.assertEqual(result["inputs"]["baselineHeadcount"], 4000)
            self.assertEqual(result["inputs"]["annualCostPerPersonWon"], "91500000")
            self.assertEqual(result["baseline"]["annualCostWon"], "366000000000")
            self.assertEqual(result["scenarios"][0]["annualCostWon"], result["baselineSource"]["annualCostWon"])
            self.assertIsNone(result["baselineSource"]["organizationId"])
            payload = fixed_payload("8")
            payload["scenarios"][0]["events"] = [{"type": "HIRE", "count": 100, "month": 7}]
            organization = client.post("/api/workforce/simulate", json=payload)
            self.assertEqual(organization.status_code, 200, organization.text)
            result = organization.json()
            self.assertEqual(result["baselineSource"]["organizationName"], "AI사업부")
            self.assertEqual(result["inputs"]["baselineHeadcount"], 300)
            self.assertEqual(result["scenarios"][0]["deltaManMonths"], 600)
            self.assertEqual(result["scenarios"][0]["operatingProfitImpactWon"], "-5400000000")
            self.assertEqual(self.business.requests, before_calls)
            self.assertEqual(self.app.state.sessions, before_sessions)
            self.assertEqual(self.provider.messages, [])
            self.assertEqual(client.get("/api/analyses").json(), {"items": []})

    def test_fixed_payload_rejects_client_money_year_and_scope_tampering(self) -> None:
        """클라이언트가 목업 인원·단가·조직과 다른 기준을 섞으면 외부 조회 전에 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 변조 허용 또는 외부 조회.
        Side Effects: 고정 JSON 읽기와 메모리 입력 검증만 수행한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            before = deepcopy(self.business.requests)
            payload = fixed_payload()
            invalid = [({**payload, "baselineHeadcount": 4000}, 422),
                       ({**payload, "annualCostPerPersonWon": "91500000"}, 422),
                       ({**payload, "source": "ERP"}, 422), ({**payload, "year": 2027}, 422),
                       ({**payload, "baselineRef": {"datasetId": "unknown", "organizationId": None}}, 404),
                       ({**payload, "baselineRef": {"datasetId": "workforce-demo-2026-v1", "organizationId": "999"}}, 404),
                       ({**payload, "comparison": {"masterId": "1", "organizationId": "8"}}, 422),
                       ({**fixed_payload("8"), "comparison": {"masterId": "1"}}, 422),
                       ({**fixed_payload("8"), "comparison": {"masterId": "1", "organizationId": "7"}}, 422)]
            for request, status in invalid:
                with self.subTest(request=request):
                    response = client.post("/api/workforce/simulate", json=request)
                    self.assertEqual(response.status_code, status, response.text)
            self.assertEqual(self.business.requests, before)
            self.assertEqual(self.provider.messages, [])

    def test_fixed_baseline_keeps_actual_profit_and_applies_only_delta(self) -> None:
        """목업 인력의 추가 비용만 확정 월간 손익에 대조하고 두 출처를 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실적 혼합·전체 비용 중복 차감·출처 누락.
        Side Effects: 고정 JSON과 합성 업무 GET만 읽고 메모리에서 계산한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            payload = {**fixed_payload(), "comparison": {"masterId": "1"},
                       "constraints": {"requiredAnnualManMonths": 48600, "maxAdditionalCostWon": "5000000000"}}
            payload["scenarios"].append({"id": "hire", "name": "7월 100명 채용", "events": [{"type": "HIRE", "count": 100, "month": 7}]})
            before = len(self.business.requests)
            response = client.post("/api/workforce/simulate", json=payload)
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual(result["source"], "MOCK_BASELINE")
            self.assertEqual(result["baselineSource"]["datasetId"], "workforce-demo-2026-v1")
            self.assertEqual(result["scenarios"][0]["decision"]["status"], "INFEASIBLE")
            self.assertEqual(result["scenarios"][0]["decision"]["capacity"]["shortfallManMonths"], 600)
            self.assertEqual(result["scenarios"][1]["decision"]["status"], "FEASIBLE")
            self.assertEqual(result["scenarios"][1]["costBreakdown"]["hireCostWon"], "4575000000")
            comparison = result["profitComparison"]
            self.assertEqual(comparison["scope"]["type"], "COMPANY")
            self.assertEqual(comparison["basis"]["id"], "1")
            self.assertEqual(comparison["months"][10]["actualWon"], "1610000000")
            self.assertEqual(comparison["scenarios"][0]["months"][10]["adjustedOperatingProfitWon"], "1610000000")
            self.assertEqual(comparison["scenarios"][1]["months"][10]["operatingProfitImpactWon"], "-762500000")
            self.assertEqual(comparison["scenarios"][1]["months"][10]["adjustedOperatingProfitWon"], "847500000")
            self.assertEqual(comparison["scenarios"][1]["months"][10]["adjustedGapWon"], "-1202500000")
            self.assertIsNone(comparison["scenarios"][1]["months"][11]["adjustedOperatingProfitWon"])
            self.assertTrue(all(request["method"] == "GET" for request in self.business.requests[before:]))
            self.assertEqual(self.provider.messages, [])
            self.assertEqual(client.get("/api/analyses").json(), {"items": []})

    def test_catalog_rechecks_executive_role(self) -> None:
        """만료된 인증 확인에서 경영진 권한이 사라지면 고정 기준도 제공하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 권한 우회.
        Side Effects: 합성 인증 상태와 앱 세션 메모리만 변경한다.
        """
        with TestClient(self.app) as client:
            self.login(client)
            self.business.planner_role = "ORG"
            for session in self.app.state.sessions.values():
                session["checked"] = time.monotonic() - 31
            response = client.get("/api/workforce/baselines?year=2026")
            self.assertEqual(response.status_code, 403, response.text)
            self.assertEqual(response.json()["detail"]["code"], "EXECUTIVE_REQUIRED")
            self.assertEqual(self.app.state.sessions, {})
            self.assertEqual(self.provider.messages, [])
