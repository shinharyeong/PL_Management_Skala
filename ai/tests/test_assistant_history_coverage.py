"""과거 근거·검토 의견·모델 전달 범위와 실행 예산을 외부 호출 없이 검증한다."""
from copy import deepcopy
import unittest
from unittest.mock import Mock

from app.config import Settings
from app.decision_agent import assistant_graph as graph
from app.decision_agent.assistant_core import normalize_arguments, exact_json
from app.decision_agent.assistant_presentation import citation_catalog, model_observation, MAX_MODEL_VIEW_BYTES
from app.decision_agent.assistant_brief import explanation_body_paths
from app.decision_agent.assistant_diagnostics import execution_diagnostics
from test_assistant_guards import observation_fixture, request_fixture, native_call, plan_arguments


class AssistantHistoryCoverageTests(unittest.TestCase):
    """조회된 행과 실제 전달한 원문을 구분하고 임의 권한·기간 주입을 차단한다."""

    def test_history_contract_is_paginated_and_does_not_accept_knowledge_override(self):
        """역사 조회의 페이지는 확장하되 기준 시각은 사용자가 바꾸지 못한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        for tool in ("historical_explanations", "financial_trends"):
            expected = {"months": 36, "offset": 0, "limit": 50}
            if tool == "historical_explanations":
                expected["sourceType"] = "MONTHLY"
            self.assertEqual(normalize_arguments(tool, {}), expected)
            for values in ({"months": 61}, {"knowledgeAsOf": "2026-12-31"}, {"masterId": "1"}, {"offset": -1}):
                with self.subTest(tool=tool, values=values), self.assertRaises(ValueError):
                    normalize_arguments(tool, values)

    def test_annual_plan_source_selection_and_provenance_reach_model(self):
        """연간 확정 계획만 선택하고 원천 타입·연도·차수와 별도 커버리지를 모델에 전달한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        for source in ("MONTHLY", "ANNUAL_PLAN", "ALL_CONFIRMED"):
            self.assertEqual(normalize_arguments("historical_explanations", {"sourceType": source})["sourceType"], source)
        for source in ("ALL", "ANNUAL", True, 1):
            with self.assertRaises(ValueError):
                normalize_arguments("historical_explanations", {"sourceType": source})
        observation = observation_fixture("historical_explanations")
        row = {"explanationId": "192", "answer": "연간 계획의 단가 가정을 검토했습니다.", "scenario": "PLAN",
               "sourceMasterType": "ANNUAL_PLAN", "sourceYear": 2025, "sourceMasterIds": ["11", "13"], "sourceMasterSeqs": [1, 3]}
        observation["data"] = {"sourceType": "ANNUAL_PLAN", "items": [row], "periods": [],
                               "annualPeriods": [{"year": 2025, "masterId": "13", "seq": 3, "complete": True}],
                               "summary": {"annualPlanExplanationCount": 192, "monthlyExplanationCount": 0}}
        view = model_observation(observation, citation_catalog([observation]))
        self.assertEqual(view["context"]["sourceType"], "ANNUAL_PLAN")
        self.assertEqual(view["context"]["periods"], [])
        self.assertEqual(view["context"]["annualPeriods"], observation["data"]["annualPeriods"])
        option = view["explanationOptions"][0]
        for key in ("sourceMasterType", "sourceYear", "sourceMasterIds", "sourceMasterSeqs"):
            self.assertEqual(option[key], row[key])

    def test_history_page_transmits_more_than_four_rows_with_real_review_notes(self):
        """짧은 과거 소명 페이지와 기획 의견을 모든 행에 대해 원문 그대로 전달한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 합성 메모리만."""
        observation = observation_fixture("historical_explanations")
        observation["data"] = {"total": 80, "offset": 0, "limit": 30, "hasMore": True, "nextOffset": 30,
                               "items": [{"explanationId": str(index + 1), "answer": "정산 이연 사유를 회신했습니다.",
                                          "reviewNote": "정산 근거의 반영 월을 확인했습니다."} for index in range(30)]}
        before = deepcopy(observation)
        view = model_observation(observation, citation_catalog([observation]))
        self.assertEqual(view["modelRowCoverage"]["arrays"]["items"]["modelCompleteRows"], 30)
        self.assertTrue(view["modelRowCoverage"]["sourceHasMore"])
        self.assertEqual(view["context"]["items"], observation["data"]["items"])
        self.assertEqual(len(view["explanationOptions"]), 30)
        self.assertTrue(all(item["reviewNoteState"] == "PRESENT" for item in view["explanationOptions"]))
        self.assertIn((observation["id"], "/data/items/29/reviewNote"), explanation_body_paths([observation])["30"])
        self.assertLessEqual(len(exact_json(view).encode()), MAX_MODEL_VIEW_BYTES)
        self.assertEqual(observation, before)

    def test_large_history_page_reports_model_omission_separately_from_source(self):
        """서버 전체 페이지를 받았어도 문맥에 못 담은 원문은 미전달로 표시한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 합성 메모리만."""
        observation = observation_fixture("historical_explanations")
        observation["data"] = {"total": 50, "offset": 0, "hasMore": False, "nextOffset": None,
                               "items": [{"explanationId": str(i + 1), "answer": "긴 원문 검토 조건 " * 400} for i in range(50)]}
        view = model_observation(observation, citation_catalog([observation]))
        coverage = view["modelRowCoverage"]
        self.assertFalse(coverage["sourceHasMore"])
        self.assertLess(coverage["arrays"]["items"]["modelCompleteRows"], 50)
        self.assertFalse(coverage["arrays"]["items"]["allReturnedRowsVisible"])
        detail = next(item for item in view["availableDetails"] if item["path"] == "/data/items")
        self.assertEqual(detail["offset"], coverage["arrays"]["items"]["modelCompleteRows"])
        self.assertLessEqual(len(exact_json(view).encode()), MAX_MODEL_VIEW_BYTES)

    def test_inherited_review_keeps_original_attribution_and_current_review_empty(self):
        """상속 검토 의견을 현재 회차 의견으로 바꾸지 않고 원 출처·본문 인용을 전달한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 합성 메모리만."""
        observation = observation_fixture("historical_explanations")
        row = {"explanationId": "92", "answer": "이전 정산 회신을 유지합니다.", "reviewNote": None,
               "inheritedReview": {"sourceExplanationId": "91", "reviewNote": "이전 계약 근거를 확인했습니다.",
                                   "reviewerName": "합성 검토자", "reviewedAt": "2024-10-01T00:00:00Z"}}
        observation["data"] = {"items": [row]}
        view = model_observation(observation, citation_catalog([observation]))
        option = view["explanationOptions"][0]
        self.assertEqual(option["reviewNoteState"], "EMPTY")
        self.assertIsNone(option["reviewNoteExcerpt"])
        self.assertEqual(option["inheritedReview"]["sourceExplanationId"], "91")
        self.assertTrue(option["inheritedReview"]["reviewCitationIds"])
        self.assertIn("현재 회차", option["inheritedReview"]["attribution"])
        inherited_path = (observation["id"], "/data/items/0/inheritedReview/reviewNote")
        self.assertIn(inherited_path, explanation_body_paths([observation])["92"])
        self.assertNotIn("91", explanation_body_paths([observation]))
        row["inheritedReview"]["sourceExplanationId"] = "92"
        self.assertNotIn(inherited_path, explanation_body_paths([observation])["92"])
        invalid_view = model_observation(observation, citation_catalog([observation]))
        self.assertIsNone(invalid_view["explanationOptions"][0]["inheritedReview"])

    def test_default_model_budget_is_larger_but_finite(self):
        """복잡한 조회 예산은 늘리되 반복 실패를 무한 실행하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 모델·도구 대역만."""
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(), 0)] +
                                [native_call("unsupported", {}, i) for i in range(1, 20)])
        tool = Mock()
        result = graph.run_assistant(request_fixture(), settings=Settings(openai_api_key="synthetic", ai_daily_call_limit=1000),
                                     model_caller=model, tool_caller=tool, clock=lambda: 1.0)
        self.assertEqual((model.call_count, result["status"]), (16, "LIMIT_REACHED"))
        self.assertEqual(result["diagnostics"]["modelCalls"], 16)
        tool.assert_not_called()

    def test_diagnostics_preserve_elapsed_time_within_expanded_execution_budget(self):
        """확장 실행의 실제 시간을 이전 표시 상한으로 잘라 보고하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 합성 시계·메모리만."""
        response = {"status": "LIMIT_REACHED", "mode": "MODEL", "observations": [], "toolCalls": [], "citations": []}
        for seconds, expected in ((241.0, 241000), (480.0, 480000), (481.0, 480000)):
            state = {"model_count": 32, "started_at": 0.0, "clock": lambda value=seconds: value, "completion_reason": "TIME_LIMIT"}
            diagnostics = execution_diagnostics(state, response)
            self.assertEqual(diagnostics["elapsedMs"], expected)
            self.assertEqual(diagnostics["modelCalls"], 32)
            self.assertEqual(diagnostics["completionReason"], "TIME_LIMIT")

    def test_financial_summary_preserves_full_periods_and_citable_server_totals(self):
        """월별 상세가 페이지여도 서버의 전체 연도·월 합계와 그 인용을 보존한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리 합성 값만."""
        observation = observation_fixture("financial_trends")
        annual = [{"year": year, "actualProfitWon": str(year * 100), "planProfitWon": str(year * 100 + 10),
                   "profitDifferenceWon": "-10", "fullPeriodCoverage": True} for year in (2024, 2025)]
        monthly = [{"year": year, "month": month, "actualProfitWon": str(month * 100),
                    "planProfitWon": str(month * 100), "profitDifferenceWon": "0"}
                   for year in (2024, 2025) for month in range(1, 13)]
        observation["data"] = {"fromMonth": "2024-01", "toMonth": "2025-12", "knowledgeAsOf": "2026-11-30T00:00:00Z",
                               "scope": "FIXED_MASTER_ORGANIZATIONS_HISTORY", "scopeKey": "synthetic-range",
                               "summary": {"annualTotals": annual, "monthlyTotals": monthly},
                               "periods": [{"year": row["year"], "month": row["month"], "status": "AVAILABLE"} for row in monthly],
                               "total": 240, "returned": 50, "offset": 0, "limit": 50, "hasMore": True,
                               "nextOffset": 50, "complete": True,
                               "items": [{"rowId": str(i), "actualProfitWon": "1", "planProfitWon": "1", "profitDifferenceWon": "0"} for i in range(50)]}
        view = model_observation(observation, citation_catalog([observation]))
        self.assertEqual(view["context"]["summary"]["annualTotals"], annual)
        self.assertEqual(view["context"]["summary"]["monthlyTotals"], monthly)
        self.assertEqual(len(view["context"]["periods"]), 24)
        self.assertEqual(view["context"]["nextOffset"], 50)
        self.assertTrue(any(item["sourceField"] == "/data/summary/annualTotals/1/actualProfitWon" for item in view["citationOptions"]))
        self.assertLessEqual(len(exact_json(view).encode()), MAX_MODEL_VIEW_BYTES)
