"""채용 유형·일회성 비용 가정의 월간 손익 연결과 입력 경계를 검증한다."""
from copy import deepcopy
from decimal import Decimal
import unittest

from goal_agent.workforce import simulate_workforce
from test_workforce import payload


class WorkforceEventCostTests(unittest.TestCase):
    """일회성 비용을 반복 비용과 분리하고 적용월 한 번만 반영하는 계약을 확인한다."""

    def test_one_time_cost_occurs_once_without_pay_multiplier(self) -> None:
        """채용·퇴직 단가와 인상률을 조합해 일회성 금액의 중복·인상 적용을 방지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 월별 비용 또는 분해 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        request = payload([
            {"type": "HIRE", "count": 2, "month": 7, "annualCostPerPersonWon": "2400", "hireType": "EXPERIENCED", "oneTimeCostPerPersonWon": "10"},
            {"type": "EXIT", "count": 1, "month": 8, "oneTimeCostPerPersonWon": "50"},
        ], headcount=10, cost="1200")
        request["scenarios"][0]["payAdjustment"] = {"month": 7, "ratePercent": "10"}
        before = deepcopy(request)
        result = simulate_workforce(request)
        scenario = result["scenarios"][0]
        july, august, september = scenario["months"][6:9]
        self.assertEqual([july["costWon"], august["costWon"], september["costWon"]], ["1560", "1480", "1430"])
        self.assertEqual([july["costBreakdown"]["oneTimeCostWon"], august["costBreakdown"]["oneTimeCostWon"], september["costBreakdown"]["oneTimeCostWon"]], ["20", "50", "0"])
        self.assertEqual([july["costBreakdown"]["payAdjustmentCostWon"], august["costBreakdown"]["payAdjustmentCostWon"]], ["140", "130"])
        self.assertEqual(scenario["costBreakdown"]["oneTimeCostWon"], "70")
        self.assertEqual(july["operatingProfitImpactWon"], "-560")
        self.assertEqual(july["manMonths"], 12)
        self.assertEqual(result["inputs"]["scenarios"][0]["events"][0]["hireType"], "EXPERIENCED")
        self.assertEqual(request, before)

    def test_fractional_costs_reconcile_and_type_does_not_imply_cost(self) -> None:
        """정밀 소수와 연말 이벤트의 비용·영업이익 합계를 보존하고 유형으로 단가를 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 반올림·부호·단가 추론 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        request = payload([{"type": "HIRE", "count": 3, "month": 12, "hireType": "NEW_GRAD", "oneTimeCostPerPersonWon": "0.123456"}], headcount=2, cost="1")
        result = simulate_workforce(request)
        scenario = result["scenarios"][0]
        self.assertEqual(result["inputs"]["scenarios"][0]["events"][0]["annualCostPerPersonWon"], "1")
        self.assertTrue(all(row["costBreakdown"]["oneTimeCostWon"] == "0" for row in scenario["months"][:11]))
        self.assertEqual(scenario["months"][-1]["costWon"], "1")
        for row in [*scenario["months"], scenario]:
            breakdown = row["costBreakdown"]
            causes = sum(Decimal(breakdown[key]) for key in ("hireCostWon", "exitCostWon", "payAdjustmentCostWon", "oneTimeCostWon"))
            self.assertEqual(causes, Decimal(row["deltaCostWon"]))
            self.assertEqual(-causes, Decimal(row["operatingProfitImpactWon"]))

    def test_optional_cost_and_type_reject_invalid_values(self) -> None:
        """음수·과도한 비용·잘못된 유형을 거부하고 명시적 영 비용은 허용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입력 경계 오류.
        Side Effects: 메모리 입력만 사용한다.
        """
        for value in ("-1", "1000000000000.000001", "NaN", True, "1.1234567"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                simulate_workforce(payload([{"type": "HIRE", "count": 1, "month": 1, "oneTimeCostPerPersonWon": value}]))
        for kind, value in (("EXIT", "EXPERIENCED"), ("HIRE", "INVENTED"), ("HIRE", [])):
            with self.subTest(kind=kind, value=value), self.assertRaises(ValueError):
                simulate_workforce(payload([{"type": kind, "count": 1, "month": 1, "hireType": value}]))
        result = simulate_workforce(payload([{"type": "EXIT", "count": 1, "month": 1, "oneTimeCostPerPersonWon": "0"}]))
        self.assertEqual(result["scenarios"][0]["costBreakdown"]["oneTimeCostWon"], "0")
