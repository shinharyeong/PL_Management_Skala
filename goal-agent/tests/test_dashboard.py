"""관제의 수락 소명 전체 제공과 공개 범위·원문·누락 상태를 메모리에서 검증한다."""
from copy import deepcopy
import unittest

from goal_agent.business import BusinessError
from goal_agent.dashboard import _explanation_cases, _monthly_summary


def observation() -> dict:
    """수락 소명과 원천 범위를 가진 월간 합성 관찰 한 건을 만든다.

    Args: 없음. Returns: 독립적으로 변경 가능한 합성 관찰.
    Raises: 없음. Side Effects: 메모리 객체만 생성하며 파일·업무 자료를 사용하지 않는다.
    """
    key = "1:2026:11:ACTUAL_VS_PLAN:20"
    return {"data": {
        "basis": {"id": "1", "year": 2026, "month": 11},
        "explanationScope": {"status": "AVAILABLE", "scope": "THRESHOLD_EXCEEDED_ACCEPTED",
                             "planSubmissionVerified": False, "relationship": "SAME_ORGANIZATION_MONTH_COMPARISON",
                             "message": "같은 조직·월·계획 비교의 임계값 초과 수락 범위"},
        "company": {"kpis": [{"key": "OP", "actual": "-0.000001", "vsPlanAmount": "10"}]},
        "total": {"op": "-0.000001", "revenue": "10", "vsPlanAmount": "10"},
        "rankingStatus": "COMPLETE",
        "planSource": {"status": "AVAILABLE", "label": "기준월 승인 계획", "year": 2026, "fromMonth": 11, "toMonth": 11},
        "organizations": [{"organization": {"id": "20", "name": "합성 조직", "code": "F20"},
            "actualWon": "9007199254740993.123456", "planWon": "9007199254740994.123456", "gapWon": "-1", "rank": 1,
            "acceptedCount": 1, "reviewingCount": 0, "explanationStatus": "AVAILABLE", "comparisonKey": key,
            "reviewing": [], "explanations": [{"organization": {"id": "20"}, "explanationId": "10", "item": "외주비",
                "gapAmount": "-20000000.123456", "answer": "  계약 변경 원문\n두 번째 문단  ", "reviewNote": "비공개 검토 의견",
                "comparisonKey": key, "year": 2026, "month": 11, "comparison": "ACTUAL_VS_PLAN"}]}]}}


class DashboardExplanationTests(unittest.TestCase):
    """건수 제한 제거가 수락 경계·동일 비교·원문 정밀성을 훼손하지 않는지 확인한다."""

    def test_all_accepted_and_reviewing_items_are_returned_without_text_loss(self) -> None:
        """상태별 세 건 이후도 포함하고 수락 원문의 공백·줄바꿈·긴 내용을 그대로 제공한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 원문·건수·금액 손실 또는 비공개 자료 노출.
        Side Effects: 합성 관찰과 출력 메모리만 사용한다.
        """
        source = observation()
        row = source["data"]["organizations"][0]
        reason = "  첫 문단\n" + "한글 소명 원문과 숫자 123.456\n" * 100 + "마지막 근거  "
        row["explanations"] = [{**deepcopy(row["explanations"][0]), "explanationId": str(10 + index), "answer": reason}
                               for index in range(8)]
        row["reviewing"] = [{"organization": {"id": "20"}, "item": f"검토 항목 {index}", "gapAmount": "12.34",
                             "answer": "공개 금지 회신", "reviewNote": "공개 금지 의견", "explanationId": "999"}
                            for index in range(6)]
        row["acceptedCount"], row["reviewingCount"] = 8, 6
        before = deepcopy(source)
        summary = _monthly_summary(source)
        actual = summary["organizations"][0]
        accepted = [case for case in actual["explanationCases"] if case["status"] == "ACCEPTED"]
        reviewing = [case for case in actual["explanationCases"] if case["status"] == "REVIEWING"]
        self.assertEqual([case["explanationId"] for case in accepted], [str(index) for index in range(10, 18)])
        self.assertTrue(all(case["reason"] == reason and case["reasonTruncated"] is False for case in accepted))
        self.assertEqual(len(reviewing), 6)
        self.assertTrue(all(case["reason"] is None and case["explanationId"] is None for case in reviewing))
        self.assertEqual(accepted[0]["gapWon"], "-20000000.123456")
        self.assertEqual((accepted[0]["masterId"], accepted[0]["organizationId"], accepted[0]["comparisonKey"]),
                         ("1", "20", row["comparisonKey"]))
        self.assertEqual(actual["caseCoverage"], "COMPLETE")
        self.assertEqual((actual["returnedAcceptedCount"], actual["returnedReviewingCount"]), (8, 6))
        self.assertEqual(summary["explanationScope"]["caseCoverage"], "COMPLETE")
        self.assertIsNone(summary["explanationScope"]["previewLimitPerStatus"])
        self.assertNotIn("공개 금지", repr(summary))
        self.assertNotIn("비공개 검토 의견", repr(summary))
        self.assertEqual(actual["actualWon"], row["actualWon"])
        self.assertEqual(source, before)

    def test_accepted_scope_identity_status_and_full_reason_are_required(self) -> None:
        """다른 기준·조직·상태·잘못된 ID·빈 원문을 소명 없음과 구분해 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 원문 공개 또는 누락 상태 오표시.
        Side Effects: 합성 관찰만 변경한다.
        """
        changes = [{"organization": {"id": "30"}}, {"comparisonKey": "2:2026:11:ACTUAL_VS_PLAN:20"},
                   {"year": 2025}, {"month": 10}, {"comparison": "FORECAST_VS_PLAN"}, {"masterId": "2"},
                   {"organizationId": "30"}, {"explanationId": "0"}, {"explanationId": "٠١"},
                   {"explanationId": "1" * 20}, {"explanationId": 10}, {"status": "REVIEWING"},
                   {"verdict": "PENDING"}, {"status": []}, {"answer": "  \n "}, {"item": ""}]
        for change in changes:
            with self.subTest(change=change):
                source = observation()
                source["data"]["organizations"][0]["explanations"][0].update(change)
                result = _monthly_summary(source)
                row = result["organizations"][0]
                self.assertEqual(row["explanationCases"], [])
                self.assertEqual((row["acceptedCount"], row["returnedAcceptedCount"], row["caseCoverage"]), (1, 0, "PARTIAL"))
                self.assertEqual(row["explanationStatus"], "AVAILABLE")
                self.assertEqual(result["explanationScope"]["caseCoverage"], "PARTIAL")

    def test_invalid_row_comparison_cannot_relabel_a_card_as_current_master(self) -> None:
        """행과 카드가 함께 다른 키여도 현재 확정본의 소명으로 재표시하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 기준의 원문 공개.
        Side Effects: 합성 관찰만 변경한다.
        """
        source = observation()
        row = source["data"]["organizations"][0]
        row["comparisonKey"] = row["explanations"][0]["comparisonKey"] = "2:2026:11:ACTUAL_VS_PLAN:20"
        self.assertEqual(_explanation_cases(row, source["data"]["basis"]), [])
        summary = _monthly_summary(source)
        self.assertEqual(summary["organizations"][0]["caseCoverage"], "PARTIAL")

    def test_duplicate_accepted_ids_within_and_across_organizations_are_ambiguous(self) -> None:
        """중복 ID의 다른 원문을 임의로 선택하지 않고 제공 누락을 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 중복 소명 중 임의 선택.
        Side Effects: 합성 관찰만 변경한다.
        """
        for cross_organization in (False, True):
            with self.subTest(cross_organization=cross_organization):
                source = observation()
                row = source["data"]["organizations"][0]
                if cross_organization:
                    other = deepcopy(row)
                    other["organization"]["id"] = "30"
                    other["comparisonKey"] = "1:2026:11:ACTUAL_VS_PLAN:30"
                    other["explanations"][0]["organization"]["id"] = "30"
                    other["explanations"][0]["comparisonKey"] = other["comparisonKey"]
                    source["data"]["organizations"].append(other)
                else:
                    row["explanations"].append(deepcopy(row["explanations"][0]))
                    row["acceptedCount"] = 2
                summary = _monthly_summary(source)
                self.assertTrue(all(not item["explanationCases"] and item["caseCoverage"] == "PARTIAL"
                                    for item in summary["organizations"]))
                self.assertEqual((summary["explanationScope"]["acceptedCount"], summary["explanationScope"]["returnedAcceptedCount"]), (2, 0))

    def test_unavailable_and_threshold_empty_remain_distinct(self) -> None:
        """조회 불가의 미확인 건수와 임계값 범위 내 실제 영 건수를 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조회 불가를 소명 없음으로 변환.
        Side Effects: 합성 관찰과 오류 객체만 사용한다.
        """
        source = observation()
        source["data"]["explanationScope"]["status"] = "UNAVAILABLE"
        summary = _monthly_summary(source)
        self.assertEqual(summary["explanationScope"]["caseCoverage"], "UNAVAILABLE")
        self.assertIsNone(summary["explanationScope"]["returnedAcceptedCount"])
        self.assertEqual(summary["organizations"][0]["explanationCases"], [])
        self.assertIsNone(summary["organizations"][0]["returnedAcceptedCount"])
        source = observation()
        row = source["data"]["organizations"][0]
        row.update(explanations=[], acceptedCount=0, explanationStatus="NONE_IN_THRESHOLD_SCOPE")
        summary = _monthly_summary(source)
        self.assertEqual(summary["explanationScope"]["scope"], "THRESHOLD_EXCEEDED_ACCEPTED")
        self.assertEqual((summary["explanationScope"]["caseCoverage"], summary["explanationScope"]["acceptedCount"]), ("COMPLETE", 0))
        self.assertEqual(summary["organizations"][0]["explanationStatus"], "NONE_IN_THRESHOLD_SCOPE")
        self.assertIs(_monthly_summary(BusinessError("UPSTREAM", "조회 실패"))["explanationScope"], None)
        source = observation()
        source["data"]["organizations"][0]["explanationStatus"] = "NONE_IN_THRESHOLD_SCOPE"
        summary = _monthly_summary(source)
        self.assertEqual(summary["organizations"][0]["explanationCases"], [])
        self.assertEqual(summary["organizations"][0]["caseCoverage"], "PARTIAL")

    def test_partial_invalid_items_do_not_hide_other_valid_accepted_reasons(self) -> None:
        """한 항목 검증 실패가 다른 수락 원문을 숨기거나 전체 제공으로 바뀌지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 유효 소명 손실 또는 전체 제공 오표시.
        Side Effects: 합성 관찰만 변경한다.
        """
        source = observation()
        row = source["data"]["organizations"][0]
        row["explanations"].append({**deepcopy(row["explanations"][0]), "explanationId": "11", "answer": ""})
        row["acceptedCount"] = 2
        summary = _monthly_summary(source)
        self.assertEqual([item["explanationId"] for item in summary["organizations"][0]["explanationCases"]], ["10"])
        self.assertEqual((summary["explanationScope"]["acceptedCount"], summary["explanationScope"]["returnedAcceptedCount"],
                          summary["explanationScope"]["caseCoverage"]), (2, 1, "PARTIAL"))

    def test_missing_case_lists_or_counts_are_not_confirmed_as_empty(self) -> None:
        """잘못된 관찰 목록·미확인 건수를 임계값 범위 영 건수로 단정하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 결측을 전체 제공 영 건수로 표시.
        Side Effects: 합성 관찰만 변경한다.
        """
        for change in ({"explanations": None}, {"acceptedCount": None}, {"reviewing": None}):
            with self.subTest(change=change):
                source = observation()
                source["data"]["organizations"][0].update(change)
                summary = _monthly_summary(source)
                self.assertEqual(summary["explanationScope"]["caseCoverage"], "PARTIAL")
