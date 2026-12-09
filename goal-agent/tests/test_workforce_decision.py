"""월별 비용 원인과 연간 인력·비용 조건의 계산 및 API 경계를 검증한다."""
from copy import deepcopy
from decimal import Decimal
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from goal_agent.workforce import simulate_workforce
from test_app import FakeProvider, MockBusiness
from test_workforce import payload
from test_workforce_baseline import fixed_payload


class WorkforceDecisionTests(unittest.TestCase):
    """월초 가정과 반올림된 월 합계에 기초한 원인·조건 판단을 확인한다."""

    def test_cost_causes_follow_cumulative_order_and_reconcile_rounding(self) -> None:
        """개별 원인을 따로 반올림하면 잃는 영점 차이를 단계별 총액 차이로 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 원인 순서·월합·차액 불일치.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([{"type": "HIRE", "count": 2, "month": 1, "annualCostPerPersonWon": "2"},
                            {"type": "EXIT", "count": 1, "month": 1}], headcount=2, cost="1")
        original["scenarios"][0]["payAdjustment"] = {"month": 1, "ratePercent": "50"}
        scenario = simulate_workforce(original)["scenarios"][0]
        expected = {"baselineCostWon": "0", "hireCostWon": "1", "exitCostWon": "-1",
                    "payAdjustmentCostWon": "1", "oneTimeCostWon": "0", "totalCostWon": "1", "deltaCostWon": "1"}
        self.assertTrue(all(row["costBreakdown"] == expected for row in scenario["months"]))
        self.assertEqual(scenario["costBreakdown"], {"baselineCostWon": "0", "hireCostWon": "12", "exitCostWon": "-12",
            "payAdjustmentCostWon": "12", "oneTimeCostWon": "0", "totalCostWon": "12", "deltaCostWon": "12"})
        self.assertEqual((scenario["annualCostWon"], scenario["deltaCostWon"]), ("12", "12"))

    def test_active_conditions_keep_original_event_indexes_and_start_month(self) -> None:
        """누적 적용 조건은 입력 순서의 식별자를 보존하고 반영 전 달에는 노출하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 적용 월·순서·객체 공유 오류.
        Side Effects: 결과 객체의 복사 독립성만 시험한다.
        """
        original = payload([{"type": "EXIT", "count": 1, "month": 3},
                            {"type": "HIRE", "count": 1, "month": 2, "annualCostPerPersonWon": "8"}], headcount=2, cost="5")
        original["scenarios"][0]["payAdjustment"] = {"month": 4, "ratePercent": "+50.0000"}
        before = deepcopy(original)
        result = simulate_workforce(original)
        scenario, months = result["scenarios"][0], result["scenarios"][0]["months"]
        self.assertEqual(months[0]["activeEvents"], [])
        self.assertEqual(months[1]["activeEvents"], [{"eventIndex": 1, "type": "HIRE", "count": 1, "month": 2, "annualCostPerPersonWon": "8"}])
        self.assertEqual([event["eventIndex"] for event in months[2]["activeEvents"]], [0, 1])
        self.assertIsNone(months[2]["activePayAdjustment"])
        self.assertEqual(months[3]["activePayAdjustment"], {"month": 4, "ratePercent": "50"})
        self.assertEqual(scenario["costBreakdown"], {"baselineCostWon": "12", "hireCostWon": "11", "exitCostWon": "-10",
            "payAdjustmentCostWon": "9", "oneTimeCostWon": "0", "totalCostWon": "22", "deltaCostWon": "10"})
        months[2]["activeEvents"][0]["count"] = 99
        months[3]["activePayAdjustment"]["ratePercent"] = "0"
        self.assertEqual(months[4]["activeEvents"][0]["count"], 1)
        self.assertEqual(months[4]["activePayAdjustment"]["ratePercent"], "50")
        self.assertEqual(result["inputs"]["scenarios"][0]["events"][0]["count"], 1)
        self.assertEqual(original, before)

    def test_cost_breakdowns_sum_exactly_for_large_fractional_and_negative_changes(self) -> None:
        """큰 금액·소수 단가·채용과 퇴직·인하에서도 월·연 원인 합계가 결과에 일치한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 정밀도·부호·반올림 합계 오류.
        Side Effects: 메모리 Decimal 계산만 수행한다.
        """
        for rate in ("-99.9999", "0", "4.125", "1000"):
            original = payload([{"type": "HIRE", "count": 4, "month": 3, "annualCostPerPersonWon": "999999999999.999999"},
                                {"type": "EXIT", "count": 20, "month": 7}], headcount=999990, cost="999999999999.123456")
            original["scenarios"][0]["payAdjustment"] = {"month": 5, "ratePercent": rate}
            result = simulate_workforce(original)
            scenario = result["scenarios"][0]
            for row in [*scenario["months"], scenario]:
                breakdown = row["costBreakdown"]
                causes = sum(Decimal(breakdown[key]) for key in ("hireCostWon", "exitCostWon", "payAdjustmentCostWon", "oneTimeCostWon"))
                self.assertEqual(causes, Decimal(row["deltaCostWon"]))
                self.assertEqual(Decimal(breakdown["baselineCostWon"]) + causes, Decimal(breakdown["totalCostWon"]))
                self.assertEqual(breakdown["totalCostWon"], row.get("costWon", row.get("annualCostWon")))
                self.assertEqual(Decimal(breakdown["deltaCostWon"]), -Decimal(row["operatingProfitImpactWon"]))
            for key, value in scenario["costBreakdown"].items():
                self.assertEqual(Decimal(value), sum(Decimal(row["costBreakdown"][key]) for row in scenario["months"]))

    def test_absent_constraints_preserve_inputs_and_do_not_invent_requirements(self) -> None:
        """기존 요청의 inputs를 유지하고 조건 미지정과 영 값을 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입력 계약·미설정 값 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([])
        result = simulate_workforce(original)
        self.assertEqual(result["inputs"], original)
        self.assertEqual(result["constraints"], {"period": "YEAR", "year": 2027})
        self.assertEqual(result["scenarios"][0]["decision"], {
            "status": "NOT_SET",
            "capacity": {"status": "NOT_SET", "requiredManMonths": None, "availableManMonths": 120,
                         "shortfallManMonths": None, "surplusManMonths": None},
            "budget": {"status": "NOT_SET", "limitWon": None, "additionalCostWon": "0", "headroomWon": None, "excessWon": None}})
        empty = simulate_workforce({**original, "constraints": {}})
        self.assertEqual(empty["inputs"]["constraints"], {})
        self.assertEqual(empty["scenarios"][0]["decision"], result["scenarios"][0]["decision"])

    def test_decisions_use_total_annual_capacity_and_net_additional_cost(self) -> None:
        """한쪽 조건·경계 일치·부분 부족·예산 초과를 서로 다른 상태로 판단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 총량·순증감·상태 판정 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([{"type": "HIRE", "count": 2, "month": 7}])
        cases = [({}, "NOT_SET", "NOT_SET", "NOT_SET"),
                 ({"requiredAnnualManMonths": 132}, "PARTIAL", "MET", "NOT_SET"),
                 ({"maxAdditionalCostWon": "12000000"}, "PARTIAL", "NOT_SET", "WITHIN"),
                 ({"requiredAnnualManMonths": 132, "maxAdditionalCostWon": "12000000"}, "FEASIBLE", "MET", "WITHIN"),
                 ({"requiredAnnualManMonths": 133}, "INFEASIBLE", "SHORTFALL", "NOT_SET"),
                 ({"maxAdditionalCostWon": "11999999.999999"}, "INFEASIBLE", "NOT_SET", "EXCEEDED"),
                 ({"requiredAnnualManMonths": 133, "maxAdditionalCostWon": "0"}, "INFEASIBLE", "SHORTFALL", "EXCEEDED")]
        for constraints, status, capacity_status, budget_status in cases:
            with self.subTest(constraints=constraints):
                result = simulate_workforce({**original, "constraints": constraints})
                decision = result["scenarios"][0]["decision"]
                self.assertEqual((decision["status"], decision["capacity"]["status"], decision["budget"]["status"]),
                                 (status, capacity_status, budget_status))
                self.assertEqual((decision["capacity"]["availableManMonths"], decision["budget"]["additionalCostWon"]), (132, "12000000"))
                if capacity_status == "SHORTFALL":
                    self.assertEqual((decision["capacity"]["shortfallManMonths"], decision["capacity"]["surplusManMonths"]), (1, 0))
                if budget_status == "EXCEEDED":
                    self.assertEqual(decision["budget"]["headroomWon"], "0")
        fractional = simulate_workforce({**original, "constraints": {"maxAdditionalCostWon": "11999999.999999"}})
        self.assertEqual(fractional["scenarios"][0]["decision"]["budget"]["excessWon"], "0.000001")

    def test_savings_meet_zero_budget_and_zero_requirement_is_real_condition(self) -> None:
        """음수 순비용은 영 한도를 충족하며 영 필요량도 설정된 조건으로 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 절감·영 한도·미입력 혼동.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([{"type": "EXIT", "count": 2, "month": 7}])
        original["constraints"] = {"requiredAnnualManMonths": 0, "maxAdditionalCostWon": "000.000000"}
        result = simulate_workforce(original)
        decision = result["scenarios"][0]["decision"]
        self.assertEqual(result["constraints"], {"period": "YEAR", "year": 2027, "requiredAnnualManMonths": 0, "maxAdditionalCostWon": "0"})
        self.assertEqual(decision["status"], "FEASIBLE")
        self.assertEqual(decision["capacity"], {"status": "MET", "requiredManMonths": 0, "availableManMonths": 108,
                         "shortfallManMonths": 0, "surplusManMonths": 108})
        self.assertEqual(decision["budget"], {"status": "WITHIN", "limitWon": "0", "additionalCostWon": "-12000000",
                         "headroomWon": "12000000", "excessWon": "0"})
        self.assertEqual(original["constraints"]["maxAdditionalCostWon"], "000.000000")

    def test_constraints_reject_null_empty_extra_and_out_of_range_values(self) -> None:
        """실행 API의 조건은 명시적인 숫자만 허용하며 빈 초안·결과 주입을 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위·정밀도·필드 검증 실패.
        Side Effects: 메모리 입력 검증만 수행한다.
        """
        invalid = [None, [], "", {"status": "FEASIBLE"}]
        invalid += [{"requiredAnnualManMonths": value} for value in (None, "", "120", True, -1, 1.5, 12000001)]
        invalid += [{"maxAdditionalCostWon": value} for value in (None, "", 0, True, "-1", "NaN", "1e3", "1,000",
                    "0.0000001", "1000000000000000000.000001")]
        for constraints in invalid:
            with self.subTest(constraints=constraints), self.assertRaises(ValueError):
                simulate_workforce({**payload([]), "constraints": constraints})
        maximum = simulate_workforce({**payload([], headcount=1000000),
            "constraints": {"requiredAnnualManMonths": 12000000, "maxAdditionalCostWon": "1000000000000000000"}})
        self.assertEqual(maximum["scenarios"][0]["decision"]["status"], "FEASIBLE")


class WorkforceDecisionApiTests(unittest.TestCase):
    """실제 HTTP 경계에서 수동·목업 조건과 원인 금액을 확인한다."""

    def test_golden_staffing_comparison_separates_assignments_payroll_and_constraints(self) -> None:
        """골든셋 WF-01의 두 안에서 배치, 월 인건비, 연간 판단을 대조한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인원·비용·판정 또는 조회 경계 오류.
        Side Effects: 모델·업무 네트워크 없이 테스트 앱 메모리에서만 계산한다.
        """
        business, provider = MockBusiness(), FakeProvider(fail=True)
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                         client_factory=business, provider=provider)
        allocations = [{"month": 1, "name": "결산 지원", "count": 4},
                       {"month": 1, "name": "시스템 전환", "count": 5},
                       {"month": 2, "name": "시스템 전환", "count": 6}]
        request = {**payload([], headcount=30, cost="60000000"),
                   "constraints": {"requiredAnnualManMonths": 380, "maxAdditionalCostWon": "200000000"},
                   "scenarios": [{"id": "keep", "name": "현행 유지안", "events": [], "allocations": allocations},
                                 {"id": "hire", "name": "2월 채용안", "events": [{"type": "HIRE", "count": 3, "month": 2}],
                                  "allocations": allocations}]}
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
            before = len(business.requests)
            response = client.post("/api/workforce/simulate", json=request)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(len(business.requests), before)
            self.assertEqual(provider.messages, [])

        result = response.json()
        self.assertEqual(result["baseline"]["annualCostWon"], "1800000000")
        keep, hire = result["scenarios"]
        for row in (keep, hire):
            january = row["allocation"]["months"][0]
            self.assertEqual((january["headcount"], january["assignedManMonths"], january["unassignedManMonths"]), (30, 9, 21))
            self.assertEqual(row["months"][0]["costWon"], "150000000")
            self.assertEqual(row["allocation"]["annualAssignedManMonths"], 15)
        self.assertEqual((keep["annualManMonths"], keep["decision"]["status"], keep["decision"]["capacity"]["shortfallManMonths"]),
                         (360, "INFEASIBLE", 20))
        self.assertEqual((hire["months"][1]["headcount"], hire["months"][1]["costWon"], hire["annualManMonths"]),
                         (33, "165000000", 393))
        self.assertEqual((hire["annualCostWon"], hire["deltaCostWon"], hire["operatingProfitImpactWon"]),
                         ("1965000000", "165000000", "-165000000"))
        self.assertEqual((hire["decision"]["status"], hire["decision"]["budget"]["headroomWon"]), ("FEASIBLE", "35000000"))

    def test_authenticated_manual_and_mock_constraints_are_server_calculated(self) -> None:
        """같은 조건 계약이 양쪽 기준에 적용되며 결과 주입·잘못된 한도는 거부된다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증·변조·금액·불필요한 조회 오류.
        Side Effects: 고정 목업 JSON 읽기와 메모리 HTTP·계산만 수행한다.
        """
        business, provider = MockBusiness(), FakeProvider(fail=True)
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                         client_factory=business, provider=provider)
        manual = {**payload([{"type": "HIRE", "count": 2, "month": 7}]),
                  "constraints": {"requiredAnnualManMonths": 132, "maxAdditionalCostWon": "12000000"}}
        mock = fixed_payload("8")
        mock["scenarios"][0]["events"] = [{"type": "HIRE", "count": 100, "month": 7}]
        mock["constraints"] = {"requiredAnnualManMonths": 4200, "maxAdditionalCostWon": "5400000000"}
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/workforce/simulate", json=manual).status_code, 401)
            self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
            before = deepcopy(business.requests)
            for request, annual_mm, additional in ((manual, 132, "12000000"), (mock, 4200, "5400000000")):
                with self.subTest(baseline=request.get("baselineRef")):
                    response = client.post("/api/workforce/simulate", json=request)
                    self.assertEqual(response.status_code, 200, response.text)
                    result, scenario = response.json(), response.json()["scenarios"][0]
                    self.assertEqual(scenario["decision"]["status"], "FEASIBLE")
                    self.assertEqual(scenario["decision"]["capacity"]["availableManMonths"], annual_mm)
                    self.assertEqual(scenario["costBreakdown"]["hireCostWon"], additional)
                    self.assertEqual(scenario["costBreakdown"]["deltaCostWon"], additional)
                    self.assertEqual(result["inputs"]["constraints"], request["constraints"])
                    self.assertEqual(result["constraints"]["year"], request["year"])
                    for constraints in (None, {"maxAdditionalCostWon": "-1"}, {"requiredAnnualManMonths": None}, {"decision": "FEASIBLE"}):
                        rejected = client.post("/api/workforce/simulate", json={**request, "constraints": constraints})
                        self.assertEqual(rejected.status_code, 422, rejected.text)
            self.assertEqual(business.requests, before)
            self.assertEqual(provider.messages, [])
