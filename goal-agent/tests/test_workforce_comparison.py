"""같은 계산 기준 운영안의 정밀 차이와 조건부 비용 후보를 메모리에서 검증한다."""
from copy import deepcopy
from decimal import Decimal
import unittest

from goal_agent.workforce import simulate_workforce
from goal_agent.workforce_comparison import workforce_scenario_comparison


def scenario(identifier: str, *, count: int = 0, month: int = 7, one_time: str | None = None) -> dict:
    """동일한 채용 단가의 명시적 검증 운영안을 만든다.

    Args: identifier 운영안 ID, count 채용 인원, month 적용 월, one_time 인당 일회성 원 비용.
    Returns: 순수 계산 입력용 운영안.
    Raises: 없음.
    Side Effects: 메모리 객체만 생성한다.
    """
    events = []
    if count:
        event = {"type": "HIRE", "count": count, "month": month, "annualCostPerPersonWon": "120000000"}
        if one_time is not None:
            event["oneTimeCostPerPersonWon"] = one_time
        events.append(event)
    return {"id": identifier, "name": identifier, "events": events}


def payload(scenarios: list[dict], constraints: dict | None = None) -> dict:
    """같은 연도·기준 인원·단가를 공유하는 검증 요청을 만든다.

    Args: scenarios 운영안, constraints 선택적 연간 운영 조건.
    Returns: 검증용 계산 요청.
    Raises: 없음.
    Side Effects: 메모리 객체만 생성한다.
    """
    result = {"year": 2026, "baselineHeadcount": 100, "annualCostPerPersonWon": "90000000", "scenarios": scenarios}
    if constraints is not None:
        result["constraints"] = constraints
    return result


class WorkforceComparisonTests(unittest.TestCase):
    """표시 순서와 무관한 비교 방향·정밀도·조건부 후보의 회귀."""

    def test_directed_pairs_preserve_order_and_identical_scenarios_have_exact_zero(self) -> None:
        """같은 결과라도 식별자가 다르면 영 차이 쌍을 제공하고 자기 자신은 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 방향·순서·영 값 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        result = simulate_workforce(payload([scenario("z"), scenario("a"), scenario("m")]))
        comparison = result["scenarioComparison"]
        self.assertEqual((comparison["version"], comparison["period"], comparison["unit"]), (1, "YEAR", "KRW"))
        self.assertEqual([(row["scenarioId"], row["referenceScenarioId"]) for row in comparison["pairs"]],
                         [("z", "a"), ("z", "m"), ("a", "z"), ("a", "m"), ("m", "z"), ("m", "a")])
        self.assertEqual(comparison["pairs"][0]["annual"], {"costDifferenceWon": "0", "manMonthDifference": 0,
                         "operatingProfitImpactDifferenceWon": "0", "endingHeadcountDifference": 0})
        self.assertTrue(all(row["costDifferenceWon"] == "0" for row in comparison["pairs"][0]["months"]))
        self.assertEqual([row["id"] for row in result["scenarios"]], ["z", "a", "m"])

    def test_later_reference_and_one_time_cost_have_signed_month_and_annual_differences(self) -> None:
        """마지막 운영안을 비교 기준으로 선택해도 일회성 비용과 기간별 부호가 정확하다.

        Args: 없음. Returns: 없음. Raises: AssertionError 비용·맨먼스·월 경계·부호 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        original = payload([scenario("hire", count=10, one_time="3000000"), scenario("keep")])
        before = deepcopy(original)
        result = simulate_workforce(original)
        forward, reverse = result["scenarioComparison"]["pairs"]
        self.assertEqual((forward["scenarioId"], forward["referenceScenarioId"]), ("hire", "keep"))
        self.assertEqual(forward["annual"], {"costDifferenceWon": "630000000", "manMonthDifference": 60,
                         "operatingProfitImpactDifferenceWon": "-630000000", "endingHeadcountDifference": 10})
        self.assertEqual(forward["months"][5]["costDifferenceWon"], "0")
        self.assertEqual(forward["months"][6], {"month": 7, "costDifferenceWon": "130000000", "manMonthDifference": 10,
                         "operatingProfitImpactDifferenceWon": "-130000000", "headcountDifference": 10})
        self.assertEqual(forward["months"][7]["costDifferenceWon"], "100000000")
        self.assertEqual(reverse["annual"]["costDifferenceWon"], "-630000000")
        self.assertEqual(reverse["annual"]["operatingProfitImpactDifferenceWon"], "630000000")
        self.assertEqual(reverse["annual"]["manMonthDifference"], -60)
        self.assertEqual(original, before)

    def test_all_pair_sums_match_rounded_months_and_keep_large_integer_precision(self) -> None:
        """큰 비용과 소수 단가·인상·퇴직에서도 원래 월합계 기준 차이를 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 정밀도·월합계·객체 독립 오류.
        Side Effects: 메모리 Decimal 계산만 수행한다.
        """
        large = scenario("large", count=100000, month=1)
        large["events"][0]["annualCostPerPersonWon"] = "120000000000"
        large["events"][0]["oneTimeCostPerPersonWon"] = "0.123456"
        cut = {"id": "cut", "name": "cut", "events": [{"type": "EXIT", "count": 10, "month": 4,
               "oneTimeCostPerPersonWon": "123456.123456"}], "payAdjustment": {"month": 8, "ratePercent": "3.125"}}
        result = simulate_workforce(payload([large, cut, scenario("keep")]))
        for pair in result["scenarioComparison"]["pairs"]:
            for key in ("costDifferenceWon", "operatingProfitImpactDifferenceWon"):
                self.assertEqual(Decimal(pair["annual"][key]), sum(Decimal(row[key]) for row in pair["months"]))
            self.assertEqual(pair["annual"]["manMonthDifference"], sum(row["manMonthDifference"] for row in pair["months"]))
            self.assertEqual(Decimal(pair["annual"]["costDifferenceWon"]), -Decimal(pair["annual"]["operatingProfitImpactDifferenceWon"]))
        pair = next(row for row in result["scenarioComparison"]["pairs"] if row["scenarioId"] == "large" and row["referenceScenarioId"] == "keep")
        self.assertEqual(pair["annual"]["costDifferenceWon"], "12000000000012346")
        before = deepcopy(result["scenarios"])
        pair["months"][0]["costDifferenceWon"] = "0"
        self.assertEqual(result["scenarios"], before)

    def test_only_both_conditions_enable_cost_support_and_ties_are_kept(self) -> None:
        """필요량·한도가 모두 있을 때 충족안 안의 비용 최소 동률을 모두 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 미설정·동률·후보 조건 오류.
        Side Effects: 메모리 계산만 수행하며 추천·승인하지 않는다.
        """
        scenarios = [scenario("cheap-but-short"), scenario("tie-b", count=10), scenario("tie-a", count=10), scenario("costly", count=20)]
        for conditions in (None, {"requiredAnnualManMonths": 1260}, {"maxAdditionalCostWon": "2000000000"}):
            support = simulate_workforce(payload(scenarios, conditions))["scenarioComparison"]["decisionSupport"]
            self.assertEqual(support, {"status": "CONDITIONS_REQUIRED", "criterion": "LOWEST_ADDITIONAL_COST_AMONG_FEASIBLE",
                                     "feasibleScenarioIds": [], "lowestAdditionalCostScenarioIds": []})
        support = simulate_workforce(payload(scenarios, {"requiredAnnualManMonths": 1260, "maxAdditionalCostWon": "2000000000"}))["scenarioComparison"]["decisionSupport"]
        self.assertEqual(support["status"], "AVAILABLE")
        self.assertEqual(support["feasibleScenarioIds"], ["tie-b", "tie-a", "costly"])
        self.assertEqual(support["lowestAdditionalCostScenarioIds"], ["tie-b", "tie-a"])

    def test_none_feasible_and_explicit_zero_conditions_are_distinct(self) -> None:
        """충족안 없음과 영 필요량·영 한도의 실제 조건을 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 후보 없음·영 처리 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        scenarios = [scenario("keep"), scenario("hire", count=10)]
        support = simulate_workforce(payload(scenarios, {"requiredAnnualManMonths": 1261, "maxAdditionalCostWon": "0"}))["scenarioComparison"]["decisionSupport"]
        self.assertEqual((support["status"], support["feasibleScenarioIds"], support["lowestAdditionalCostScenarioIds"]), ("NONE_FEASIBLE", [], []))
        support = simulate_workforce(payload(scenarios, {"requiredAnnualManMonths": 0, "maxAdditionalCostWon": "0"}))["scenarioComparison"]["decisionSupport"]
        self.assertEqual((support["status"], support["lowestAdditionalCostScenarioIds"]), ("AVAILABLE", ["keep"]))

    def test_single_scenario_has_no_pair_and_does_not_invent_a_reference(self) -> None:
        """운영안 하나는 기존 기준 차이를 보존하며 임의 비교안을 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 가상 비교안 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        result = simulate_workforce(payload([scenario("only", count=1)]))
        self.assertEqual(result["scenarioComparison"]["pairs"], [])
        self.assertEqual(result["scenarios"][0]["deltaCostWon"], "60000000")

    def test_invalid_computed_months_or_identifiers_are_rejected(self) -> None:
        """누락·중복된 월이나 계산 결과 식별자로 잘못된 비교를 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 누락.
        Side Effects: 메모리 사본만 변경한다.
        """
        source = simulate_workforce(payload([scenario("a"), scenario("b")]))["scenarios"]
        invalid = deepcopy(source); invalid[1]["id"] = "a"
        with self.assertRaisesRegex(ValueError, "식별자"):
            workforce_scenario_comparison(invalid)
        invalid = deepcopy(source); invalid[0]["months"].pop()
        with self.assertRaisesRegex(ValueError, "열두 달"):
            workforce_scenario_comparison(invalid)
        invalid = deepcopy(source); invalid[0]["months"][0]["costWon"] = None
        with self.assertRaisesRegex(ValueError, "원 단위"):
            workforce_scenario_comparison(invalid)
