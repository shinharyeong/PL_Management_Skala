"""항목 표의 원문 페이지와 모델 전달 행을 분리하고 정밀 인용·이어읽기를 검증한다."""
from __future__ import annotations

from copy import deepcopy
import re
import unittest

from test_assistant_read_extensions import extended_observation
from app.decision_agent.assistant_core import exact_json, pointer_scalar
from app.decision_agent.assistant_presentation import MAX_MODEL_VIEW_BYTES, citation_catalog, model_observation


def item_observation(count: int) -> dict:
    """모든 행의 조직·항목과 정밀 금액이 구별되는 합성 항목 표를 만든다.

    Args: count 반환 행수.
    Returns: 고정 기준의 합성 보고 항목 관찰.
    Raises: 없음.
    Side Effects: 메모리 객체만 생성하며 DB·파일·모델에 접근하지 않는다.
    """
    observation = extended_observation("report_item_breakdown")
    first = observation["data"]["items"][0]
    observation["data"].update({"availableCount": count, "sourceLimit": None, "sourceLimitMayApply": False, "hasMore": False})
    observation["data"]["items"] = [
        {**deepcopy(first), "refId": f"pnl-7-{index + 1}", "label": f"미디어사업부 · 일반광고비 항목{index + 1}",
         "facts": {**first["facts"], "reportItemId": str(index + 1), "forecastWon": "12345678901.123456",
                   "planWon": "12000000000", "varianceWon": f"{index + 1}.123456", "profitImpactWon": f"-{index + 1}.123456"}}
        for index in range(count)
    ]
    return observation


class AssistantItemProjectionTests(unittest.TestCase):
    """일반 조회의 압축 규칙은 유지하며 항목 표만 행 단위로 확장하는 회귀 검증."""

    def test_all_sixteen_and_twenty_rows_and_original_citations_reach_model(self) -> None:
        """보통 크기 표는 일부 행만 보이는 문제 없이 원문 금액·경로를 모두 전달한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 행 누락·원문 변경·가짜 인용·예산 초과.
        Side Effects: 메모리 합성 관찰과 모델 투영만 생성한다.
        """
        for count in (16, 20):
            with self.subTest(count=count):
                observation = item_observation(count)
                before = deepcopy(observation)
                view = model_observation(observation, citation_catalog([observation]))
                self.assertEqual(view["modelRowCoverage"]["modelVisibleRows"], count)
                self.assertTrue(view["modelRowCoverage"]["allReturnedRowsVisible"])
                self.assertFalse(view["modelRowCoverage"]["modelRowsTruncated"])
                self.assertTrue(view["contextTruncated"])
                self.assertEqual(len(view["context"]["items"]), count)
                visible_citations = set()
                for option in view["citationOptions"]:
                    original = pointer_scalar(observation, option["sourceField"])
                    self.assertEqual(option["value"], original if isinstance(original, str) else exact_json(original))
                    match = re.fullmatch(r"/data/items/(\d+)/facts/profitImpactWon", option["sourceField"])
                    if match:
                        visible_citations.add(int(match.group(1)))
                self.assertEqual(visible_citations, set(range(count)))
                self.assertEqual(view["context"]["items"][-1]["facts"]["forecastWon"], "12345678901.123456")
                self.assertNotIn("text", view["context"]["items"][0])
                self.assertLessEqual(len(exact_json(view).encode()), MAX_MODEL_VIEW_BYTES)
                self.assertEqual(observation, before)

    def test_model_row_limit_offers_next_unseen_row_without_claiming_source_truncation(self) -> None:
        """원천 전체가 반환되어도 모델 행 제한은 별도 표시하고 아직 안 본 행부터 이어 읽는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 범위 혼동·동일 페이지 반복·과도한 문맥.
        Side Effects: 메모리 합성 자료만 사용한다.
        """
        observation = item_observation(300)
        view = model_observation(observation, citation_catalog([observation]))
        coverage = view["modelRowCoverage"]
        self.assertEqual((coverage["sourceReturnedRows"], coverage["sourceTotal"]), (300, 300))
        self.assertGreater(coverage["modelVisibleRows"], 20)
        self.assertLess(coverage["modelVisibleRows"], 300)
        self.assertFalse(coverage["sourceHasMore"])
        self.assertTrue(coverage["modelRowsTruncated"])
        detail = next(item for item in view["availableDetails"] if item["path"] == "/data/items")
        self.assertEqual((detail["offset"], detail["limit"], detail["total"]), (coverage["modelVisibleRows"], 10, 300))
        self.assertLessEqual(len(exact_json(view).encode()), MAX_MODEL_VIEW_BYTES)

    def test_source_pagination_is_not_hidden_by_complete_model_page(self) -> None:
        """현재 페이지를 모두 읽어도 원천에 다음 페이지가 있으면 전체 자료를 읽었다고 표시하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 페이지 범위를 DB 전체로 확대.
        Side Effects: 메모리 합성 자료만 사용한다.
        """
        observation = item_observation(16)
        observation["data"].update({"availableCount": 70, "hasMore": True})
        view = model_observation(observation, citation_catalog([observation]))
        coverage = view["modelRowCoverage"]
        self.assertEqual(coverage["sourceTotal"], 70)
        self.assertTrue(coverage["sourceHasMore"])
        self.assertTrue(coverage["allReturnedRowsVisible"])
        self.assertFalse(coverage["modelRowsTruncated"])

    def test_oversized_row_is_not_split_into_fake_missing_financial_values(self) -> None:
        """한 행이 예산을 넘으면 금액 일부를 null로 바꾸지 않고 행 전체의 미전달을 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 금액 결측 발명·예산 초과.
        Side Effects: 메모리 합성 자료만 사용한다.
        """
        observation = item_observation(2)
        observation["data"]["items"][0]["label"] = "매우 긴 조직·항목 원문" * 1000
        before = deepcopy(observation)
        view = model_observation(observation, citation_catalog([observation]))
        self.assertEqual(view["modelRowCoverage"]["modelVisibleRows"], 0)
        self.assertTrue(view["modelRowCoverage"]["modelRowsTruncated"])
        detail = next(item for item in view["availableDetails"] if item["path"] == "/data/items")
        self.assertEqual(detail["offset"], 0)
        self.assertLessEqual(len(exact_json(view).encode()), MAX_MODEL_VIEW_BYTES)
        self.assertEqual(observation, before)


if __name__ == "__main__":
    unittest.main()
