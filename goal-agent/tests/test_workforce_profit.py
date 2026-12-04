"""인력 M/M과 확정 월별 손익의 증분 비용 연결을 메모리로 검증한다."""
from copy import deepcopy
import unittest

from goal_agent.workforce import simulate_workforce
from goal_agent.workforce_profit import attach_workforce_profit, validate_workforce_comparison


def fixture() -> tuple[dict, dict]:
    """서로 다른 전사·조직 금액과 기준월 이후 결측을 가진 입력을 만든다.

    Args: 없음. Returns: 순수 인력 계산 결과와 2026년 10월 범위의 합성 손익.
    Raises: 없음. Side Effects: 메모리 객체만 생성한다.
    """
    result = simulate_workforce({"year": 2026, "baselineHeadcount": 10, "annualCostPerPersonWon": "120",
        "scenarios": [{"id": "hire", "name": "채용", "events": [{"type": "HIRE", "count": 2, "month": 7}]},
                      {"id": "exit", "name": "퇴직", "events": [{"type": "EXIT", "count": 1, "month": 4}]}]})
    basis = {"id": "10", "year": 2026, "month": 10, "label": "합성 확정본"}
    months = []
    for month in range(1, 13):
        row = {"month": month, "status": "AFTER_BASIS"}
        if month <= 10:
            row.update(status="AVAILABLE", basis={**basis, "id": str(month), "month": month},
                company={"actualWon": "1000.000001", "planWon": "1100.000002", "gapWon": "-100.000001"},
                monthly={"planSource": {"year": 2026, "fromMonth": month, "toMonth": month, "status": "AVAILABLE"},
                    "organizations": [{"organization": {"id": "20", "name": "선택 조직"},
                        "actualWon": "200", "planWon": "500", "gapWon": "-300"}]})
        months.append(row)
    return result, {"basis": basis, "period": "MONTHLY_SERIES", "unit": "KRW",
                    "policy": "LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS", "months": months}


class WorkforceProfitTests(unittest.TestCase):
    """ERP 실적을 덮어쓰지 않고 같은 월의 변화량만 가정하는 경계를 확인한다."""

    def test_man_months_follow_paid_months_and_retirement_sign(self) -> None:
        """7월 100명 채용은 추가 600 M/M이고 퇴직은 음수 변화로 계산한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 투입 기간·증감 부호 오류.
        Side Effects: 메모리 계산만 수행한다.
        """
        result = simulate_workforce({"year": 2026, "baselineHeadcount": 1000, "annualCostPerPersonWon": "60000000",
            "scenarios": [{"id": "hire", "name": "채용", "events": [{"type": "HIRE", "count": 100, "month": 7}]},
                          {"id": "exit", "name": "퇴직", "events": [{"type": "EXIT", "count": 50, "month": 7}]}]})
        self.assertEqual(result["baseline"]["annualManMonths"], 12000)
        hire, exit_ = result["scenarios"]
        self.assertEqual((hire["annualManMonths"], hire["deltaManMonths"]), (12600, 600))
        self.assertEqual((exit_["annualManMonths"], exit_["deltaManMonths"]), (11700, -300))
        self.assertEqual((hire["months"][5]["manMonths"], hire["months"][6]["manMonths"]), (1000, 1100))
        self.assertEqual(hire["months"][6]["deltaManMonths"], 100)

    def test_company_comparison_changes_only_incremental_cost_and_preserves_sources(self) -> None:
        """현재 인건비 전체가 아닌 20원 증감만 실제 월간 영업이익에 반영한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 원금액·월·증분 비용 불일치.
        Side Effects: 합성 결과 복사만 변경한다.
        """
        result, timeline = fixture()
        before = deepcopy((result, timeline))
        linked = attach_workforce_profit(result, timeline)
        comparison = linked["profitComparison"]
        self.assertEqual(comparison["status"], "AVAILABLE")
        self.assertEqual(comparison["scope"], {"type": "COMPANY", "organizationId": None, "name": "전사"})
        july = comparison["scenarios"][0]["months"][6]
        self.assertEqual(july, {"month": 7, "baselineOperatingProfitWon": "1000.000001", "adjustedOperatingProfitWon": "980.000001",
            "baselineGapWon": "-100.000001", "adjustedGapWon": "-120.000001", "operatingProfitImpactWon": "-20"})
        self.assertEqual(comparison["months"][6]["actualWon"], "1000.000001")
        self.assertEqual(comparison["months"][6]["planWon"], "1100.000002")
        self.assertEqual(comparison["months"][6]["basis"]["id"], "7")
        self.assertIsNone(comparison["scenarios"][0]["months"][10]["adjustedOperatingProfitWon"])
        self.assertEqual(comparison["scenarios"][0]["months"][10]["operatingProfitImpactWon"], "-20")
        linked["profitComparison"]["basis"]["label"] = "수정"
        self.assertEqual((result, timeline), before)

    def test_organization_uses_matching_rows_and_retirement_increases_profit(self) -> None:
        """조직별 금액만 사용하고 퇴직의 비용 감소를 영업이익 증가로 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 전사·다른 조직 혼합.
        Side Effects: 메모리 자료만 조회한다.
        """
        result, timeline = fixture()
        comparison = attach_workforce_profit(result, timeline, "20")["profitComparison"]
        self.assertEqual(comparison["scope"]["name"], "선택 조직")
        self.assertEqual(comparison["scenarios"][0]["months"][6]["adjustedOperatingProfitWon"], "180")
        self.assertEqual(comparison["scenarios"][1]["months"][3]["adjustedOperatingProfitWon"], "210")
        self.assertEqual(comparison["scenarios"][1]["months"][3]["adjustedGapWon"], "-290")
        with self.assertRaisesRegex(ValueError, "조직"):
            attach_workforce_profit(result, timeline, "999")

    def test_missing_month_actual_and_plan_are_not_invented(self) -> None:
        """미조회 월·조직 결측·계획 결측은 해당 값만 비운다.

        Args: 없음. Returns: 없음. Raises: AssertionError 결측 영 치환·미래 외삽.
        Side Effects: 합성 입력 사전만 변경한다.
        """
        result, timeline = fixture()
        timeline["months"][0] = {"month": 1, "status": "NO_CONFIRMED_MASTER"}
        timeline["months"][1]["company"] = {"actualWon": "0", "planWon": None, "gapWon": None}
        timeline["months"][2]["monthly"]["organizations"] = []
        company = attach_workforce_profit(result, timeline)["profitComparison"]
        self.assertEqual(company["status"], "PARTIAL")
        self.assertIsNone(company["scenarios"][0]["months"][0]["adjustedOperatingProfitWon"])
        self.assertEqual(company["scenarios"][0]["months"][1]["adjustedOperatingProfitWon"], "0")
        self.assertIsNone(company["scenarios"][0]["months"][1]["adjustedGapWon"])
        org = attach_workforce_profit(result, timeline, "20")["profitComparison"]
        self.assertIsNone(org["scenarios"][0]["months"][2]["adjustedOperatingProfitWon"])
        self.assertEqual(org["months"][10]["status"], "AFTER_BASIS")

    def test_period_year_master_plan_scope_and_duplicate_month_are_rejected(self) -> None:
        """같은 숫자라도 출처 연도·월·확정본이 다르면 연결하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 출처 연결 허용.
        Side Effects: 합성 입력 복사만 변경한다.
        """
        result, original = fixture()
        for field, value in (("period", "YEAR"), ("unit", "EOK"), ("policy", "FORECAST")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                attach_workforce_profit(result, {**original, field: value})
        mismatched = deepcopy(result); mismatched["inputs"]["year"] = 2027
        with self.assertRaisesRegex(ValueError, "연도"):
            attach_workforce_profit(mismatched, original)
        for case in ("master", "period", "duplicate"):
            timeline = deepcopy(original)
            if case == "master": timeline["months"][9]["basis"]["id"] = "99"
            elif case == "period": timeline["months"][6]["monthly"]["planSource"]["fromMonth"] = 1
            else: timeline["months"].append(deepcopy(timeline["months"][0]))
            with self.subTest(case=case), self.assertRaises(ValueError):
                attach_workforce_profit(result, timeline)

    def test_comparison_accepts_identifiers_only(self) -> None:
        """클라이언트 원금액·기준 연도 주입을 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 미허용 입력 수락.
        Side Effects: 입력 계약 검증만 수행한다.
        """
        self.assertEqual(validate_workforce_comparison({"masterId": "10"}), {"masterId": "10", "organizationId": None})
        for value in (None, [], {}, {"masterId": 10}, {"masterId": "10", "organizationId": ""},
                      {"masterId": "10", "year": 2027}, {"masterId": "10", "actualWon": "100"}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_workforce_comparison(value)
