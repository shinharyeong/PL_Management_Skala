"""고정 목업 인력 기준의 합계·출처·조직 경계와 변조 거부를 검증한다."""
from copy import deepcopy
from decimal import Decimal
import unittest

from goal_agent.business import BusinessError
from goal_agent.workforce import simulate_workforce
from goal_agent.workforce_baseline import (
    _validate_dataset, attach_workforce_baseline, load_workforce_baselines, resolve_workforce_baseline,
)


def fixed_payload(organization_id: str | None = None) -> dict:
    """고정 기준을 참조하는 최소 현행 유지 입력을 생성한다.

    Args: organization_id 선택 조직 또는 전사의 None.
    Returns: 인원·비용을 직접 담지 않은 독립 요청 객체.
    Raises: 없음. Side Effects: 메모리 객체 생성만 수행한다.
    """
    return {"year": 2026, "baselineRef": {"datasetId": "workforce-demo-2026-v1", "organizationId": organization_id},
            "scenarios": [{"id": "keep", "name": "현행 유지", "events": []}]}


class WorkforceBaselineTests(unittest.TestCase):
    """파일 쓰기 없이 승인된 설정과 서버 계산의 일관성을 검증한다."""

    def test_mock_metadata_identifiers_and_company_totals_reconcile(self) -> None:
        """기존 조직 식별자만 사용하며 전사 인원·총액·가중 단가를 정확히 맞춘다.

        Args: 없음. Returns: 없음. Raises: AssertionError 출처·조직·합계 불일치.
        Side Effects: 고정 목업 JSON 읽기와 메모리 계산만 수행한다.
        """
        dataset = load_workforce_baselines(2026)
        self.assertEqual({key: dataset[key] for key in ("kind", "source", "datasetId", "label", "year", "asOf")},
                         {"kind": "WORKFORCE_BASELINES", "source": "MOCK", "datasetId": "workforce-demo-2026-v1",
                          "label": "2026 인력 기준 (목업)", "year": 2026, "asOf": "2026-01-01"})
        company, *organizations = dataset["items"]
        self.assertIsNone(company["organizationId"])
        self.assertEqual({item["organizationId"]: (item["organizationName"], item["organizationCode"]) for item in organizations},
                         {"12": ("경영지원부문", "F39"), "8": ("AI사업부", "F25"), "10": ("마케팅부문", "F37"),
                          "11": ("고객사업부", "F38"), "5": ("B2B사업부", "F13"), "2": ("미디어사업부", "F12"),
                          "1": ("네트워크인프라부문", "F36"), "7": ("플랫폼사업부", "F20"), "3": ("MNO사업부", "F10"),
                          "6": ("엔터프라이즈사업부", "F16")})
        self.assertEqual(sum(row["headcount"] for row in organizations), company["headcount"])
        self.assertEqual(sum(Decimal(row["annualCostWon"]) for row in organizations), Decimal(company["annualCostWon"]))
        self.assertEqual(Decimal(company["annualCostWon"]) / company["headcount"], Decimal("91500000"))
        self.assertEqual((company["headcount"], company["annualCostWon"]), (4000, "366000000000"))
        monthly = []
        for row in dataset["items"]:
            with self.subTest(organization=row["organizationId"]):
                resolved, source = resolve_workforce_baseline(fixed_payload(row["organizationId"]))
                result = attach_workforce_baseline(simulate_workforce(resolved), source)
                self.assertEqual(result["baseline"]["annualCostWon"], row["annualCostWon"])
                self.assertEqual(result["scenarios"][0]["deltaCostWon"], "0")
                monthly.append(Decimal(result["baseline"]["monthlyCostWon"]))
        self.assertEqual(monthly[0], sum(monthly[1:]))

    def test_selected_baseline_provenance_and_monthly_hires_are_independent(self) -> None:
        """선택 조직의 고정 단가로 M/M·비용을 계산하며 요청과 원본 결과를 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 원본 변경·단가·출처·M/M 오류.
        Side Effects: 고정 JSON 읽기와 메모리 계산만 수행한다.
        """
        payload = fixed_payload("8")
        payload["scenarios"][0]["events"] = [{"type": "HIRE", "count": 100, "month": 7}]
        before = deepcopy(payload)
        resolved, source = resolve_workforce_baseline(payload)
        calculated = simulate_workforce(resolved)
        result = attach_workforce_baseline(calculated, source)
        self.assertEqual(result["baselineSource"], {"source": "MOCK", "datasetId": "workforce-demo-2026-v1",
            "label": "2026 인력 기준 (목업)", "year": 2026, "asOf": "2026-01-01", "organizationId": "8",
            "organizationName": "AI사업부", "organizationCode": "F25", "headcount": 300,
            "annualCostPerPersonWon": "108000000", "annualCostWon": "32400000000"})
        self.assertEqual((result["source"], result["status"], result["erpWriteback"]), ("MOCK_BASELINE", "UNCONFIRMED", False))
        self.assertIn("목업", result["label"])
        self.assertIn("실제 ERP 인력·인건비가 아닙니다", result["assumptions"][0])
        self.assertEqual(result["scenarios"][0]["deltaManMonths"], 600)
        self.assertEqual(result["scenarios"][0]["deltaCostWon"], "5400000000")
        self.assertEqual(result["scenarios"][0]["months"][6]["operatingProfitImpactWon"], "-900000000")
        self.assertEqual(calculated["source"], "USER_INPUT")
        result["baselineSource"]["headcount"] = 0
        result["inputs"]["scenarios"][0]["events"][0]["count"] = 1
        self.assertEqual(payload, before)
        self.assertEqual(source["headcount"], 300)
        self.assertEqual(load_workforce_baselines(2026)["items"][2]["headcount"], 300)

    def test_unknown_year_version_and_organization_never_fall_back(self) -> None:
        """없는 연도·버전·조직을 전사 또는 다른 연도로 자동 치환하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 미등록 기준 허용·상태 불일치.
        Side Effects: 고정 JSON 읽기와 입력 검증만 수행한다.
        """
        with self.assertRaises(BusinessError) as caught:
            load_workforce_baselines(2027)
        self.assertEqual((caught.exception.status, caught.exception.code), (404, "WORKFORCE_BASELINE_NOT_FOUND"))
        for reference in ({"datasetId": "unknown", "organizationId": None},
                          {"datasetId": "workforce-demo-2026-v1", "organizationId": "999"}):
            with self.subTest(reference=reference), self.assertRaises(BusinessError) as caught:
                resolve_workforce_baseline({**fixed_payload(), "baselineRef": reference})
            self.assertEqual(caught.exception.status, 404)
        for year in (2027, "2026", True):
            with self.subTest(year=year), self.assertRaisesRegex(ValueError, "연도"):
                resolve_workforce_baseline({**fixed_payload(), "year": year})

    def test_fixed_reference_rejects_overrides_extra_fields_and_scope_mismatch(self) -> None:
        """기준값 덮어쓰기와 손익 비교 조직 혼합을 계산 전에 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 변조·잘못된 참조 허용.
        Side Effects: 메모리 입력 검증만 수행한다.
        """
        payload = fixed_payload("8")
        for override in ({"baselineHeadcount": 300}, {"annualCostPerPersonWon": "108000000"},
                         {"source": "ERP"}, {"baselineSource": {}}, {"actualWon": "1000000000"}):
            with self.subTest(override=override), self.assertRaises(ValueError):
                resolve_workforce_baseline({**payload, **override})
        for reference in (None, {}, {"datasetId": "workforce-demo-2026-v1"},
                          {"datasetId": "workforce-demo-2026-v1", "organizationId": 8},
                          {**payload["baselineRef"], "headcount": 1}):
            with self.subTest(reference=reference), self.assertRaises(ValueError):
                resolve_workforce_baseline({**payload, "baselineRef": reference})
        for base_id, comparison_id in (("8", "7"), (None, "8"), ("8", None)):
            with self.subTest(base_id=base_id, comparison_id=comparison_id), self.assertRaisesRegex(ValueError, "조직"):
                resolve_workforce_baseline(fixed_payload(base_id), {"masterId": "1", "organizationId": comparison_id})
        resolved, source = resolve_workforce_baseline(payload, {"masterId": "1", "organizationId": "8"})
        self.assertEqual((resolved["baselineHeadcount"], source["organizationId"]), (300, "8"))

    def test_dataset_validation_rejects_inconsistent_totals_and_real_source_claims(self) -> None:
        """설정의 출처·합계·중복 조직이 훼손되면 값을 임의 보정하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 데이터셋 허용.
        Side Effects: 고정 JSON을 읽고 메모리 복사본만 변경한다.
        """
        original = load_workforce_baselines(2026)
        invalid = []
        invalid.append({**deepcopy(original), "source": "ERP"})
        invalid.append({**deepcopy(original), "asOf": "2027-01-01"})
        duplicate = deepcopy(original)
        duplicate["items"].append(deepcopy(duplicate["items"][1]))
        invalid.append(duplicate)
        wrong_person_cost = deepcopy(original)
        wrong_person_cost["items"][0]["annualCostPerPersonWon"] = "1"
        invalid.append(wrong_person_cost)
        wrong_sum = deepcopy(original)
        wrong_sum["items"][1].update(headcount=201, annualCostWon="16884000000")
        invalid.append(wrong_sum)
        for dataset in invalid:
            with self.subTest(source=dataset["source"], count=len(dataset["items"])), self.assertRaises(ValueError):
                _validate_dataset(dataset)
        self.assertEqual(load_workforce_baselines(2026), original)

    def test_manual_inputs_keep_the_original_contract(self) -> None:
        """수동 기준 요청은 연도·인원·단가 계약과 USER_INPUT 출처를 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기존 요청 변경.
        Side Effects: 메모리 복사와 순수 계산만 수행한다.
        """
        manual = {"year": 2027, "baselineHeadcount": 10, "annualCostPerPersonWon": "12000000",
                  "scenarios": [{"id": "keep", "name": "유지", "events": []}], "comparison": {"masterId": "1"}}
        resolved, source = resolve_workforce_baseline(manual)
        self.assertIsNone(source)
        self.assertNotIn("comparison", resolved)
        result = attach_workforce_baseline(simulate_workforce(resolved), source)
        self.assertEqual((result["source"], result["baseline"]["annualCostWon"]), ("USER_INPUT", "120000000"))
        self.assertNotIn("baselineSource", result)
