"""직접 입력 인력 가정의 입퇴사 시점·정밀 계산·범위 검증을 확인한다."""
from copy import deepcopy
from decimal import Decimal
import unittest

from goal_agent.workforce import simulate_workforce


def payload(events: list[dict], headcount: int = 10, cost: str = "12000000") -> dict:
    """하나의 독립 시나리오를 가진 최소 유효 입력을 만든다.

    Args: events 입퇴사 가정, headcount 기준 인원, cost 연간 일인당 비용.
    Returns: 직접 입력 계약을 만족하는 새로운 사전.
    Raises: 없음. Side Effects: 메모리 객체만 생성한다.
    """
    return {"year": 2027, "baselineHeadcount": headcount, "annualCostPerPersonWon": cost,
            "scenarios": [{"id": "case-a", "name": "입력 시나리오", "events": deepcopy(events)}]}


class WorkforceTests(unittest.TestCase):
    """ERP·외부 모델 없이 사용자 입력만으로 비용 가정 결과를 검증한다."""

    def test_monthly_allocations_expose_unassigned_and_shortfall_without_changing_payroll(self) -> None:
        """업무에 투입한 인원을 더하고 월초 인력 변화와 비교하되 인건비는 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 배치·가용량·비용 혼합.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([{"type": "HIRE", "count": 2, "month": 2},
                            {"type": "EXIT", "count": 1, "month": 4}], headcount=30)
        before = simulate_workforce(original)["scenarios"][0]
        original["scenarios"][0]["allocations"] = [
            {"name": " 업무 A ", "month": 1, "count": 4},
            {"name": "업무 B", "month": 1, "count": 5},
            {"name": "업무 A", "month": 2, "count": 33},
        ]
        result = simulate_workforce(original)["scenarios"][0]
        allocation = result.pop("allocation")
        self.assertEqual(allocation["months"][0], {
            "month": 1, "headcount": 30, "assignedManMonths": 9,
            "unassignedManMonths": 21, "overallocatedManMonths": 0,
            "assignments": [{"name": "업무 A", "count": 4}, {"name": "업무 B", "count": 5}],
        })
        self.assertEqual(allocation["months"][1], {
            "month": 2, "headcount": 32, "assignedManMonths": 33,
            "unassignedManMonths": 0, "overallocatedManMonths": 1,
            "assignments": [{"name": "업무 A", "count": 33}],
        })
        self.assertEqual(tuple(allocation[key] for key in (
            "annualAvailableManMonths", "annualAssignedManMonths",
            "annualUnassignedManMonths", "annualOverallocatedManMonths")), (373, 42, 332, 1))
        self.assertEqual(before, result)
        self.assertEqual(original["scenarios"][0]["allocations"][0]["name"], " 업무 A ")

    def test_rejects_invalid_monthly_allocations(self) -> None:
        """월·인원·이름 제약과 시나리오별 중복 배치 방지를 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 배치 수용.
        Side Effects: 메모리 검증만 수행한다.
        """
        valid = {"name": "업무 A", "month": 1, "count": 4}
        rejected = [None, [valid, {**valid, "name": " 업무 A "}], [{**valid, "count": 0}],
                    [{**valid, "count": 2.5}], [{**valid, "count": True}], [{**valid, "month": 13}],
                    [{**valid, "name": ""}], [{**valid, "other": "값"}], [valid] * 121]
        for allocations in rejected:
            with self.subTest(allocations=allocations):
                original = payload([])
                original["scenarios"][0]["allocations"] = allocations
                with self.assertRaises(ValueError):
                    simulate_workforce(original)

    def test_pay_adjustment_covers_existing_and_new_staff_from_its_month(self) -> None:
        """전체 인건비 증감이 반영 월의 기존 인력과 채용 인력에 함께 적용된다.

        Args: 없음. Returns: 없음. Raises: AssertionError 적용 범위·시점·기준 변경 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([{"type": "HIRE", "count": 2, "month": 7}])
        original["scenarios"][0]["payAdjustment"] = {"month": 8, "ratePercent": "+5.0000"}
        result = simulate_workforce(original)
        scenario = result["scenarios"][0]
        self.assertEqual(result["inputs"]["scenarios"][0]["payAdjustment"], {"month": 8, "ratePercent": "5"})
        self.assertEqual([scenario["months"][index]["costWon"] for index in (5, 6, 7)], ["10000000", "12000000", "12600000"])
        self.assertEqual(scenario["annualCostWon"], "135000000")
        self.assertEqual(scenario["deltaCostWon"], "15000000")
        self.assertEqual(scenario["operatingProfitImpactWon"], "-15000000")
        self.assertEqual((scenario["annualManMonths"], scenario["deltaManMonths"]), (132, 12))
        self.assertEqual(result["baseline"]["annualCostWon"], "120000000")
        self.assertEqual(original["scenarios"][0]["payAdjustment"]["ratePercent"], "+5.0000")

    def test_pay_decrease_and_zero_rate_preserve_people_and_original_results(self) -> None:
        """전체 비용 감소는 이익 증가이며 영 증감은 기존 계산과 동일하다.

        Args: 없음. Returns: 없음. Raises: AssertionError 부호·인원·영 증감 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([])
        unchanged = simulate_workforce(original)
        self.assertNotIn("payAdjustment", unchanged["inputs"]["scenarios"][0])
        for rate, annual, impact in (("-10", "114000000", "6000000"), ("0", "120000000", "0")):
            adjusted = deepcopy(original)
            adjusted["scenarios"][0]["payAdjustment"] = {"month": 7, "ratePercent": rate}
            result = simulate_workforce(adjusted)
            scenario = result["scenarios"][0]
            self.assertEqual((scenario["annualCostWon"], scenario["operatingProfitImpactWon"]), (annual, impact))
            self.assertEqual(scenario["deltaManMonths"], 0)
            self.assertEqual(result["baseline"], unchanged["baseline"])
            if rate == "0":
                expected = deepcopy(unchanged["scenarios"][0])
                for row in expected["months"][6:]:
                    row["activePayAdjustment"] = {"month": 7, "ratePercent": "0"}
                self.assertEqual(scenario, expected)

    def test_pay_adjustment_precedes_monthly_rounding(self) -> None:
        """증감률은 반올림 전 전체 월 비용에 적용하고 그 후 원 단위로 반올림한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 반올림 순서 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([], headcount=1, cost="4")
        original["scenarios"][0]["payAdjustment"] = {"month": 1, "ratePercent": "100"}
        result = simulate_workforce(original)
        self.assertEqual(result["baseline"]["monthlyCostWon"], "0")
        self.assertTrue(all(month["costWon"] == "1" for month in result["scenarios"][0]["months"]))
        self.assertEqual(result["scenarios"][0]["deltaCostWon"], "12")

    def test_pay_adjustment_rejects_missing_month_precision_and_nonfinite_rates(self) -> None:
        """불완전한 증감률 가정과 영 이하 배율·과도한 인상을 계산하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 증감률 허용.
        Side Effects: 메모리 입력 검증만 수행한다.
        """
        invalid = [None, {}, {"month": None, "ratePercent": "5"}, {"month": 13, "ratePercent": "5"},
                   {"month": 1, "ratePercent": 5}, {"month": 1, "ratePercent": "-100"},
                   {"month": 1, "ratePercent": "1000.0001"}, {"month": 1, "ratePercent": "0.00001"},
                   {"month": 1, "ratePercent": "NaN"}, {"month": 1, "ratePercent": "Infinity"},
                   {"month": 1, "ratePercent": "5", "actualWon": "1"}]
        for adjustment in invalid:
            original = payload([])
            original["scenarios"][0]["payAdjustment"] = adjustment
            with self.subTest(adjustment=adjustment), self.assertRaises(ValueError):
                simulate_workforce(original)

    def test_empty_events_preserve_baseline_for_every_month(self) -> None:
        """현행 유지안을 입퇴사 없이 기준과 같은 월 비용·영 차이로 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 현행 유지안의 인원·비용 변경.
        Side Effects: 메모리 계산과 결과 복사 검증만 수행한다.
        """
        for headcount, cost in ((0, "12000000"), (3, "2"), (10, "12000000")):
            with self.subTest(headcount=headcount, cost=cost):
                original = payload([], headcount=headcount, cost=cost)
                original["scenarios"].append({"id": "hire", "name": "채용 비교", "events": [{"type": "HIRE", "count": 1, "month": 7}]})
                before = deepcopy(original)
                result = simulate_workforce(original)
                unchanged = result["scenarios"][0]
                self.assertEqual(len(unchanged["months"]), 12)
                for month, row in enumerate(unchanged["months"], 1):
                    self.assertEqual(row, {"month": month, "headcount": headcount, "hires": 0, "exits": 0,
                                           "manMonths": headcount, "deltaManMonths": 0,
                                           "costWon": result["baseline"]["monthlyCostWon"], "deltaCostWon": "0",
                                           "operatingProfitImpactWon": "0", "activeEvents": [], "activePayAdjustment": None,
                                           "costBreakdown": {"baselineCostWon": result["baseline"]["monthlyCostWon"],
                                               "hireCostWon": "0", "exitCostWon": "0", "payAdjustmentCostWon": "0", "oneTimeCostWon": "0",
                                               "totalCostWon": result["baseline"]["monthlyCostWon"], "deltaCostWon": "0"}})
                self.assertEqual(unchanged["endingHeadcount"], headcount)
                self.assertEqual(unchanged["annualCostWon"], result["baseline"]["annualCostWon"])
                self.assertEqual((unchanged["deltaCostWon"], unchanged["operatingProfitImpactWon"]), ("0", "0"))
                self.assertEqual(result["scenarios"][1]["endingHeadcount"], headcount + 1)
                self.assertEqual(result["inputs"]["scenarios"][0]["events"], [])
                result["inputs"]["scenarios"][0]["events"].append({"type": "HIRE", "count": 99, "month": 1})
                self.assertEqual(original, before)

    def test_hire_begins_in_selected_month_and_impact_has_opposite_sign(self) -> None:
        """입사 월부터 급여를 반영하고 비용 증가와 이익 영향을 반대 부호로 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 월·금액·부호 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        result = simulate_workforce(payload([{"type": "HIRE", "count": 2, "month": 7}]))
        scenario = result["scenarios"][0]
        self.assertEqual(result["baseline"], {"headcount": 10, "annualManMonths": 120, "annualCostWon": "120000000", "monthlyCostWon": "10000000"})
        self.assertEqual(scenario["months"][5], {"month": 6, "headcount": 10, "hires": 0, "exits": 0,
            "manMonths": 10, "deltaManMonths": 0,
            "costWon": "10000000", "deltaCostWon": "0", "operatingProfitImpactWon": "0",
            "activeEvents": [], "activePayAdjustment": None,
            "costBreakdown": {"baselineCostWon": "10000000", "hireCostWon": "0", "exitCostWon": "0",
                              "payAdjustmentCostWon": "0", "oneTimeCostWon": "0", "totalCostWon": "10000000", "deltaCostWon": "0"}})
        self.assertEqual(scenario["months"][6], {"month": 7, "headcount": 12, "hires": 2, "exits": 0,
            "manMonths": 12, "deltaManMonths": 2,
            "costWon": "12000000", "deltaCostWon": "2000000", "operatingProfitImpactWon": "-2000000",
            "activeEvents": [{"eventIndex": 0, "type": "HIRE", "count": 2, "month": 7, "annualCostPerPersonWon": "12000000"}],
            "activePayAdjustment": None,
            "costBreakdown": {"baselineCostWon": "10000000", "hireCostWon": "2000000", "exitCostWon": "0",
                              "payAdjustmentCostWon": "0", "oneTimeCostWon": "0", "totalCostWon": "12000000", "deltaCostWon": "2000000"}})
        self.assertEqual((scenario["endingHeadcount"], scenario["annualCostWon"], scenario["deltaCostWon"], scenario["operatingProfitImpactWon"]),
                         (12, "132000000", "12000000", "-12000000"))
        self.assertEqual(result["inputs"]["scenarios"][0]["events"][0]["annualCostPerPersonWon"], "12000000")
        self.assertEqual(result["status"], "UNCONFIRMED")
        self.assertEqual(result["source"], "USER_INPUT")
        self.assertFalse(result["erpWriteback"])

    def test_exit_removes_existing_cost_in_exit_month_including_year_edges(self) -> None:
        """퇴직 월의 급여를 제외하며 첫 달·마지막 달 경계도 동일하게 처리한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 퇴직 반영 시점 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        for month, expected_cost in ((1, "96000000"), (4, "102000000"), (12, "118000000")):
            with self.subTest(month=month):
                scenario = simulate_workforce(payload([{"type": "EXIT", "count": 2, "month": month}]))["scenarios"][0]
                self.assertEqual(scenario["months"][month - 1]["costWon"], "8000000")
                self.assertEqual(scenario["months"][month - 1]["headcount"], 8)
                self.assertEqual(scenario["months"][month - 1]["exits"], 2)
                self.assertEqual(scenario["annualCostWon"], expected_cost)
                self.assertEqual(Decimal(scenario["operatingProfitImpactWon"]), -Decimal(scenario["deltaCostWon"]))

    def test_different_hire_salaries_keep_existing_exit_cost(self) -> None:
        """입사자별 단가와 기존 인력 퇴직을 서로 섞지 않고 누적한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입사·퇴직 단가 혼합.
        Side Effects: 메모리 계산만 수행한다.
        """
        events = [
            {"type": "HIRE", "count": 2, "month": 3, "annualCostPerPersonWon": "24000000"},
            {"type": "HIRE", "count": 1, "month": 7, "annualCostPerPersonWon": "6000000"},
            {"type": "EXIT", "count": 1, "month": 9},
        ]
        scenario = simulate_workforce(payload(events, headcount=2))["scenarios"][0]
        self.assertEqual([scenario["months"][index]["costWon"] for index in (1, 2, 6, 8)],
                         ["2000000", "6000000", "6500000", "5500000"])
        self.assertEqual((scenario["endingHeadcount"], scenario["annualCostWon"], scenario["operatingProfitImpactWon"]),
                         (4, "63000000", "-39000000"))

    def test_zero_headcount_and_full_exit_stay_real_zero(self) -> None:
        """기준 인원이 영인 경우와 기존 인력이 모두 퇴직한 경우를 영으로 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실제 영 처리 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        empty = simulate_workforce(payload([{"type": "HIRE", "count": 1, "month": 12}], headcount=0, cost="120"))
        self.assertEqual(empty["baseline"]["annualCostWon"], "0")
        self.assertTrue(all(row["headcount"] == 0 and row["costWon"] == "0" for row in empty["scenarios"][0]["months"][:11]))
        self.assertEqual(empty["scenarios"][0]["annualCostWon"], "10")
        exited = simulate_workforce(payload([{"type": "EXIT", "count": 2, "month": 1}], headcount=2, cost="120"))["scenarios"][0]
        self.assertEqual((exited["endingHeadcount"], exited["annualCostWon"], exited["operatingProfitImpactWon"]), (0, "0", "240"))

    def test_monthly_total_rounding_and_annual_sum_are_consistent(self) -> None:
        """개인별 금액이 아닌 월 총액을 사사오입하고 연간은 표시 월 금액을 합산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 반올림·합계 불일치.
        Side Effects: 메모리 계산만 수행한다.
        """
        result = simulate_workforce(payload([{"type": "HIRE", "count": 1, "month": 12}], headcount=3, cost="2.000000"))
        self.assertEqual(result["inputs"]["annualCostPerPersonWon"], "2")
        self.assertEqual(result["baseline"]["monthlyCostWon"], "1")
        self.assertEqual(result["baseline"]["annualCostWon"], "12")
        scenario = result["scenarios"][0]
        self.assertEqual(sum(Decimal(row["costWon"]) for row in scenario["months"]), Decimal(scenario["annualCostWon"]))
        self.assertEqual(sum(Decimal(row["deltaCostWon"]) for row in scenario["months"]), Decimal(scenario["deltaCostWon"]))
        self.assertEqual(scenario["operatingProfitImpactWon"], "0")
        self.assertEqual(result["rounding"], {"unit": "KRW", "mode": "ROUND_HALF_UP", "annual": "SUM_OF_ROUNDED_MONTHS"})

    def test_scenarios_are_independent_and_inputs_are_not_changed(self) -> None:
        """각 시나리오가 같은 기준에서 시작하고 원본 객체를 공유·수정하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 시나리오 간 누적·입력 변경.
        Side Effects: 결과 메모리 사전만 시험적으로 변경한다.
        """
        original = payload([{"type": "HIRE", "count": 2, "month": 7}])
        original["scenarios"].append({"id": "case-b", "name": "별도 시나리오", "events": [{"type": "EXIT", "count": 2, "month": 4}]})
        before = deepcopy(original)
        result = simulate_workforce(original)
        self.assertEqual([item["annualCostWon"] for item in result["scenarios"]], ["132000000", "102000000"])
        self.assertEqual([item["endingHeadcount"] for item in result["scenarios"]], [12, 8])
        result["inputs"]["scenarios"][0]["events"][0]["count"] = 99
        self.assertEqual(original, before)

    def test_excessive_exit_cannot_use_new_hires_as_existing_headcount(self) -> None:
        """신규 입사자가 많아도 누적 퇴직은 기준 기존 인원을 초과할 수 없다.

        Args: 없음. Returns: 없음. Raises: AssertionError 과도한 기존 인력 퇴직 허용.
        Side Effects: 메모리 검증만 수행한다.
        """
        cases = [
            [{"type": "HIRE", "count": 10, "month": 1}, {"type": "EXIT", "count": 3, "month": 2}],
            [{"type": "EXIT", "count": 1, "month": 2}, {"type": "EXIT", "count": 2, "month": 3}],
        ]
        for events in cases:
            with self.subTest(events=events), self.assertRaisesRegex(ValueError, "누적 퇴직"):
                simulate_workforce(payload(events, headcount=2))
        with self.assertRaisesRegex(ValueError, "별도 연간 단가"):
            simulate_workforce(payload([{"type": "EXIT", "count": 1, "month": 3, "annualCostPerPersonWon": "12000000"}]))

    def test_invalid_scalar_boundaries_and_overflow_are_rejected(self) -> None:
        """불리언·비유한·음수·정밀도·인원 및 금액 한도 오류를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 입력 허용.
        Side Effects: 메모리 검증만 수행한다.
        """
        initial = payload([{"type": "HIRE", "count": 1, "month": 1}])
        for field, value in [("year", True), ("year", 1999), ("year", 2101), ("baselineHeadcount", -1),
                             ("baselineHeadcount", 1.5), ("baselineHeadcount", True), ("baselineHeadcount", 1000001),
                             ("annualCostPerPersonWon", 12000000), ("annualCostPerPersonWon", "0"),
                             ("annualCostPerPersonWon", "-1"), ("annualCostPerPersonWon", "NaN"),
                             ("annualCostPerPersonWon", "Infinity"), ("annualCostPerPersonWon", "1e12"),
                             ("annualCostPerPersonWon", "1,000"), ("annualCostPerPersonWon", "0.0000001"),
                             ("annualCostPerPersonWon", "1000000000000.000001")]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                simulate_workforce({**initial, field: value})
        for field, value in [("type", "PROMOTE"), ("count", 0), ("count", -1), ("count", True),
                             ("count", 1000001), ("month", 0), ("month", 13), ("month", 1.0)]:
            with self.subTest(event_field=field, value=value), self.assertRaises(ValueError):
                simulate_workforce(payload([{**initial["scenarios"][0]["events"][0], field: value}]))
        with self.assertRaisesRegex(ValueError, "월별 결과 인원"):
            simulate_workforce(payload([{"type": "HIRE", "count": 2, "month": 1}], headcount=999999))

    def test_array_sizes_duplicate_ids_and_unknown_fields_are_rejected(self) -> None:
        """시나리오·가정 개수와 중복 식별자·미허용 필드를 제한한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입력 구조 오류 허용.
        Side Effects: 메모리 검증만 수행한다.
        """
        valid = payload([{"type": "HIRE", "count": 1, "month": 1}])
        for scenarios in ([], valid["scenarios"] * 2, valid["scenarios"] * 5):
            with self.subTest(scenarios=scenarios), self.assertRaises(ValueError):
                simulate_workforce({**valid, "scenarios": scenarios})
        for events in (None, {}, "", valid["scenarios"][0]["events"] * 25):
            with self.subTest(events=events), self.assertRaises(ValueError):
                simulate_workforce(payload(events))
        with self.assertRaises(ValueError):
            simulate_workforce({**valid, "erpMasterId": "35"})
        with self.assertRaises(ValueError):
            simulate_workforce(payload([{"type": "HIRE", "count": 1, "month": 1, "confirmed": True}]))

    def test_maximum_supported_cost_keeps_exact_string_totals(self) -> None:
        """자바스크립트 안전 정수를 넘는 비용도 문자열·Decimal로 정확히 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 큰 금액 정밀도 손실.
        Side Effects: 메모리 계산만 수행한다.
        """
        result = simulate_workforce(payload([{"type": "EXIT", "count": 1, "month": 12}], headcount=1000000, cost="1000000000000"))
        self.assertEqual(result["baseline"]["monthlyCostWon"], "83333333333333333")
        self.assertEqual(result["baseline"]["annualCostWon"], "999999999999999996")
        scenario = result["scenarios"][0]
        self.assertEqual(Decimal(scenario["annualCostWon"]), sum(Decimal(row["costWon"]) for row in scenario["months"]))
        self.assertTrue(all(isinstance(row["costWon"], str) for row in scenario["months"]))
