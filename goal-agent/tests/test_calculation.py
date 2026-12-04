"""원 단위 계산, 조건부 후보, 보호·중복 제약의 회귀 검증."""

from copy import deepcopy
from decimal import Decimal
import unittest

from goal_agent.calculation import calculate


def candidate(identifier: str, kind: str = "COST", amount: str | None = "30", **changes: object) -> dict:
    """테스트에 필요한 명시적 사용자 가정 후보를 만든다.

    Args: identifier: 고유 ID. kind: 매출 또는 비용. amount: 억원 금액. changes: 덮어쓸 필드.
    Returns: 독립 후보 객체.
    Raises: 없음.
    Side Effects: 없음.
    """
    return {"id": identifier, "organizationName": "미디어사업부", "title": "개선 검토", "kind": kind,
            "amountEok": amount, "category": "GENERAL", "alreadyIncluded": False,
            "evidenceIds": ["evidence-1"], "evidenceQuote": "조직 검토 원문", "condition": "담당자 검증 필요",
            "status": "USER_ASSUMPTION", **changes}


class CalculationTests(unittest.TestCase):
    """목표 의사결정 계산의 업무 경계를 검증한다."""

    def setUp(self) -> None:
        """각 테스트에 독립적인 목표와 기준 전망을 준비한다.

        Args: 없음.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 테스트 인스턴스의 목표·전망 필드를 설정한다.
        """
        self.goal = {"targetProfitEok": "1070", "marginPercent": "25", "protectPeople": True, "protectRD": True}
        self.current = "92000000000"

    def test_reference_decision_sheet(self) -> None:
        """920억원 전망에 매출 200억원·절감 30억원을 넣어 원본 의사결정 예시를 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 계산 불일치. Side Effects: 없음.
        """
        result = calculate(self.current, self.goal, [candidate("sales", "SALES", "200"), candidate("cost")])
        self.assertEqual(result["metrics"], {"currentEok": "920", "previousEok": None, "changeEok": None,
            "gapEok": "150", "projectedEok": "1000", "residualEok": "70", "gainEok": "80",
            "salesEok": "200", "salesGainEok": "50", "costEok": "30"})
        expected = [("mix", "480", "30", "280", "0"), ("sales", "600", "0", "400", "0"), ("balanced", "300", "75", "100", "45")]
        self.assertEqual([(row["id"], row["salesEok"], row["costEok"], row["missingSalesEok"], row["missingCostEok"]) for row in result["scenarios"]], expected)

    def test_unverified_and_incomplete_effects_never_enter_numbers(self) -> None:
        """모델 제안·미확인 금액·반영 여부·근거 누락은 수치에 포함하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미검증 반영 발생. Side Effects: 없음.
        """
        rows = [candidate("model", status="UNVERIFIED"), candidate("missing", amount=None),
                candidate("unknown", alreadyIncluded=None), candidate("included", alreadyIncluded=True),
                candidate("no-evidence", evidenceIds=[]), candidate("negative", amount="-3")]
        result = calculate(self.current, self.goal, rows)
        self.assertEqual(result["metrics"]["gainEok"], "0")
        self.assertTrue(all(not row["eligible"] and not row["included"] and row["exclusionReason"] for row in result["candidates"]))

    def test_protected_costs_and_unknown_category(self) -> None:
        """인력·R&D·분류 미확인 비용을 보호하고 매출에는 비용 분류 보호를 적용하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 보호 정책 불일치. Side Effects: 없음.
        """
        rows = [candidate("person", category="PERSONNEL"), candidate("rnd", category="RND"),
                candidate("unknown", category="UNKNOWN"), candidate("sales", "SALES", "40", category="UNKNOWN")]
        result = calculate(self.current, self.goal, rows)
        self.assertEqual(result["metrics"]["costEok"], "0")
        self.assertEqual(result["metrics"]["salesGainEok"], "10")
        result = calculate(self.current, {**self.goal, "protectPeople": False, "protectRD": False}, rows)
        self.assertEqual(result["metrics"]["costEok"], "90")

    def test_one_protection_still_blocks_unknown_cost(self) -> None:
        """한 종류의 보호 제약만 활성화되어도 분류 미확인 비용은 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미확인 비용 반영. Side Effects: 없음.
        """
        result = calculate(self.current, {**self.goal, "protectPeople": False}, [candidate("u", category="UNKNOWN")])
        self.assertFalse(result["candidates"][0]["included"])

    def test_duplicate_effect_only_counted_once_and_selection_can_change_winner(self) -> None:
        """같은 효과 식별자는 한 번만 계산하고 제외된 후보가 선택 후보를 막지 않게 한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 중복 효과 반영 또는 선택 오류. Side Effects: 없음.
        """
        rows = [candidate("a", duplicateKey="contract-1"), candidate("b", amount="40", duplicateKey="contract-1")]
        result = calculate(self.current, self.goal, rows)
        self.assertEqual(result["metrics"]["costEok"], "30")
        self.assertFalse(result["candidates"][1]["eligible"])
        selected = calculate(self.current, self.goal, rows, candidate_ids=["b"])
        self.assertEqual(selected["metrics"]["costEok"], "40")
        self.assertTrue(selected["candidates"][0]["eligible"])
        self.assertFalse(selected["candidates"][0]["included"])

    def test_sales_scenario_ignores_cost_without_inventing_required_sales(self) -> None:
        """매출 단독의 목표 필요량과 실제 선택한 매출 효과를 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 비용 또는 가상 매출 반영. Side Effects: 없음.
        """
        result = calculate(self.current, self.goal, [candidate("s", "SALES", "200"), candidate("c")], "sales")
        self.assertEqual(result["metrics"]["projectedEok"], "970")
        self.assertEqual(result["metrics"]["costEok"], "0")
        self.assertFalse(result["candidates"][1]["included"])
        self.assertTrue(result["candidates"][1]["eligible"])

    def test_balanced_scenario_does_not_treat_assumed_half_cost_as_available(self) -> None:
        """균형 대안의 75억원 절감 가정을 실제 후보 30억원으로 부풀리지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 가상 절감 반영. Side Effects: 없음.
        """
        result = calculate(self.current, self.goal, [candidate("c")], "balanced")
        self.assertEqual(result["metrics"]["gainEok"], "30")
        self.assertEqual(result["scenarios"][2]["missingCostEok"], "45")

    def test_decimal_precision_and_upward_tenth_rounding(self) -> None:
        """소액 원 단위를 잃지 않고 필요 매출만 0.1억원으로 올림한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 정밀도 또는 반올림 오류. Side Effects: 없음.
        """
        result = calculate("1", {**self.goal, "targetProfitEok": "1", "marginPercent": "30"}, [])
        self.assertEqual(result["metrics"]["currentEok"], "0.00000001")
        self.assertEqual(result["metrics"]["gapEok"], "0.99999999")
        self.assertEqual(result["scenarios"][1]["salesEok"], "3.4")
        result = calculate("0", {**self.goal, "targetProfitEok": "0.3", "marginPercent": "100"}, [candidate("s", "SALES", "0.1"), candidate("c", amount="0.2")])
        self.assertEqual(result["metrics"]["projectedEok"], "0.3")
        self.assertEqual(result["metrics"]["residualEok"], "0")

    def test_negative_forecast_and_target_are_valid(self) -> None:
        """적자 전망에서 적자 축소 목표까지 필요한 개선액을 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 적자 목표 계산 오류. Side Effects: 없음.
        """
        result = calculate("-10000000000", {**self.goal, "targetProfitEok": "-20"}, [])
        self.assertEqual(result["metrics"]["gapEok"], "80")
        self.assertEqual(result["scenarios"][1]["salesEok"], "320")

    def test_tiny_decimal_metrics_use_plain_strings_and_keep_exact_profit(self) -> None:
        """미세 금액도 과학 표기로 바뀌지 않고 매출 이익·절감 합산을 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 지수 표기 또는 정밀도 손실. Side Effects: 없음.
        """
        result = calculate("0", {**self.goal, "targetProfitEok": "0.0000000000001"}, [
            candidate("s", "SALES", "0.00000000000003"), candidate("c", amount="0.00000000000002")])
        self.assertEqual(result["metrics"]["salesGainEok"], "0.0000000000000075")
        self.assertEqual(result["metrics"]["gainEok"], "0.0000000000000275")
        self.assertEqual(result["metrics"]["residualEok"], "0.0000000000000725")
        values = [value for value in result["metrics"].values() if value is not None]
        values += [row[key] for row in result["scenarios"] for key in ("salesEok", "costEok", "missingSalesEok", "missingCostEok")]
        for value in values:
            self.assertNotRegex(value, r"[eE]")
            Decimal(value)
        current = calculate("0.00001", {**self.goal, "targetProfitEok": "0.0000000000002"}, [])
        self.assertEqual(current["metrics"]["currentEok"], "0.0000000000001")

    def test_surplus_and_cost_above_gap_never_make_negative_requirements(self) -> None:
        """목표 초과와 충분한 비용 후보에서도 필요량과 잔여 부족액은 음수가 되지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 음수 필요량 발생. Side Effects: 없음.
        """
        result = calculate(self.current, self.goal, [candidate("large", amount="200")])
        self.assertEqual(result["scenarios"][0]["costEok"], "150")
        self.assertEqual(result["scenarios"][0]["salesEok"], "0")
        self.assertEqual(result["metrics"]["residualEok"], "0")
        result = calculate(self.current, {**self.goal, "targetProfitEok": "900"}, [])
        self.assertEqual(result["metrics"]["gapEok"], "0")
        self.assertTrue(all(row["salesEok"] == row["costEok"] == "0" for row in result["scenarios"]))

    def test_empty_selection_and_zero_effect_are_explicit(self) -> None:
        """빈 선택은 모든 후보를 제외하고 명시된 0원 후보는 유효하게 처리한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 선택 또는 0원 처리 오류. Side Effects: 없음.
        """
        result = calculate(self.current, self.goal, [candidate("c")], candidate_ids=[])
        self.assertEqual(result["metrics"]["gainEok"], "0")
        self.assertFalse(result["candidates"][0]["included"])
        zero = calculate(self.current, self.goal, [candidate("zero", amount="0")])
        self.assertTrue(zero["candidates"][0]["included"])

    def test_malformed_nonfinite_and_out_of_range_values_are_rejected(self) -> None:
        """잘못된 수치·이익률·한도 초과를 명시적인 ValueError로 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 잘못된 입력 수용. Side Effects: 없음.
        """
        for value in ("NaN", "Infinity", "-Infinity", "1_000", "", "money", True, 1.2, "1000000000001"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                calculate(self.current, {**self.goal, "targetProfitEok": value}, [])
        for margin in ("0", "-1", "100.1", "NaN"):
            with self.subTest(margin=margin), self.assertRaises(ValueError):
                calculate(self.current, {**self.goal, "marginPercent": margin}, [])
        with self.assertRaises(ValueError):
            calculate("100000000000000000001", self.goal, [])
        with self.assertRaises(ValueError):
            calculate(self.current, self.goal, [candidate("nan", amount="NaN", status="UNVERIFIED")])
        allowed = calculate("100000000000000000000", {**self.goal, "targetProfitEok": "1000000000000"}, [])
        self.assertEqual(allowed["metrics"]["gapEok"], "0")

    def test_invalid_scenario_selection_and_structures_are_rejected(self) -> None:
        """알 수 없는 대안·후보 선택·잘못된 객체 필드를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 잘못된 구조 수용. Side Effects: 없음.
        """
        with self.assertRaises(ValueError):
            calculate(self.current, self.goal, [], "other")
        with self.assertRaises(ValueError):
            calculate(self.current, self.goal, [], candidate_ids=["missing"])
        for rows in ([candidate("same"), candidate("same")], [candidate("bad", evidenceIds="source")],
                     [candidate("bad", alreadyIncluded=0)], [candidate("bad", kind="OTHER")],
                     [candidate("bad", kind=[])], [candidate("bad", category={})], [candidate("bad", status=[])]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                calculate(self.current, self.goal, rows)
        with self.assertRaises(ValueError):
            calculate(self.current, {**self.goal, "protectPeople": "false"}, [])

    def test_inputs_are_not_mutated_and_metrics_obey_profit_identity(self) -> None:
        """입력 원본을 보존하며 전망·개선액·이익 기여의 등식을 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 입력 변경 또는 산식 불일치. Side Effects: 없음.
        """
        rows = [candidate("s", "SALES", "23.45"), candidate("c", amount="8.76")]
        before = deepcopy((self.goal, rows))
        metrics = calculate(self.current, self.goal, rows)["metrics"]
        self.assertEqual((self.goal, rows), before)
        self.assertEqual(Decimal(metrics["projectedEok"]), Decimal(metrics["currentEok"]) + Decimal(metrics["gainEok"]))
        self.assertEqual(Decimal(metrics["gainEok"]), Decimal(metrics["salesGainEok"]) + Decimal(metrics["costEok"]))


if __name__ == "__main__":
    unittest.main()
