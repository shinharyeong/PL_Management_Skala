"""종료 전 원문 범위 재검토가 모델 선택·집계·조회 예산을 보존하는지 검증한다."""
from copy import deepcopy
import json
import unittest
from unittest.mock import Mock

from app.config import Settings
from app.decision_agent import assistant_graph as graph
from app.decision_agent.assistant_presentation import citation_catalog, model_observation
from test_assistant_guards import native_call, observation_fixture, plan_arguments, selection_arguments
from test_assistant_workspace import workspace_request


def page(index: int = 1, offset: int = 0, size: int = 2, total: int = 4, scope: str = "all",
         tool: str = "historical_explanations", organization: str | None = None) -> dict:
    """정확한 범위와 원문 ID가 있는 합성 페이지를 만든다.

    Args: index 관찰 번호, offset/size/total 페이지, scope 범위, tool 도구, organization 선택 조직.
    Returns: 합성 서버 관찰. Raises: 없음. Side Effects: 메모리만.
    """
    result = observation_fixture(tool, index)
    result["data"] = {"scopeKey": scope, "total": total, "offset": offset, "returned": size, "limit": size,
                      "nextOffset": offset + size if offset + size < total else None,
                      "hasMore": offset + size < total, "complete": True,
                      "fromMonth": "2024-01", "toMonth": "2024-12", "knowledgeAsOf": "2026-11-30T00:00:00Z",
                      "selectedOrganizationId": organization, "reportItemId": None,
                      "items": [{"explanationId": str(i), "answer": "정산 시점에 대한 조직 회신입니다."}
                                for i in range(offset, offset + size)]}
    return result


def review_state(observations: list[dict]) -> dict:
    """실제 모델 문맥과 남은 예산을 가진 종료 직전 합성 상태를 구성한다.

    Args: observations 합성 원장. Returns: 종료 재검토 입력. Raises: 없음. Side Effects: 메모리만.
    """
    return {"workspace": True, "capability_reminded": False, "model_count": 3, "tool_count": len(observations),
            "clock": lambda: 1.0, "deadline": 180.0, "context": {"analysisId": None}, "tool_calls": [],
            "observations": observations,
            "model_views": {o["id"]: {"context": model_observation(o, citation_catalog(observations))["context"]} for o in observations}}


def completed(citations: list[dict] | None = None) -> dict:
    """모든 요구가 답변됐다고 제안한 검증 후 최소 입력을 만든다.

    Args: citations 선택한 실제 경로 목록. Returns: 범위 검토용 완료 제안. Raises: 없음. Side Effects: 메모리만.
    """
    return {"brief": {"requirements": [{"id": "r1", "status": "ANSWERED"}]}, "citations": citations or []}


class AssistantScopeReviewTests(unittest.TestCase):
    """메타데이터 검토와 모델의 실제 다음 도구 선택을 구분한다."""

    def setUp(self) -> None:
        """합성 호출 기록을 초기화한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 호출 기록만 초기화."""
        graph.CallLog.clear()
        self.settings = Settings(openai_api_key="synthetic", ai_daily_call_limit=1000)

    def test_answered_requirements_still_review_unread_source_page(self) -> None:
        """ANSWERED 제안도 원문 일부만 읽었으면 한 번 범위를 확인한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        notice = graph.workspace_capability_review(review_state([page(size=100, total=178)]), completed())
        self.assertEqual(notice["status"], "REVIEW_COVERAGE")
        scope = notice["openScopes"][0]
        self.assertEqual((scope["sourceTotal"], scope["sourceFetchedRows"], scope["nextOffset"]), (178, 100, 100))
        self.assertTrue(scope["complete"])
        self.assertLessEqual(scope["modelVisibleRows"], 100)

    def test_model_selects_remaining_page_without_automatic_tool_call(self) -> None:
        """메타데이터 안내 뒤 모델이 다음 페이지를 직접 선택한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 모델·도구 대역만."""
        request = workspace_request("조직 소명 전체 범위를 검토해줘")
        first, last = page(), page(2, offset=2)
        option = next(c["id"] for c in citation_catalog([first]) if c["path"] == "/data/items/0/answer")
        proposal = selection_arguments(option)
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("historical_explanations", {"limit": 2}, 1), native_call("finish_answer", proposal, 2),
            native_call("historical_explanations", {"offset": 2, "limit": 2}, 3), native_call("finish_answer", proposal, 4)])
        callback = Mock(side_effect=[first, last])
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual([c.args[1]["offset"] for c in callback.call_args_list], [0, 2])
        notices = [json.loads(m.content) for m in model.call_args_list[3].args[1]
                   if getattr(m, "type", "") == "tool" and '"REVIEW_COVERAGE"' in m.content]
        self.assertEqual(len(notices), 1)
        self.assertEqual(result["diagnostics"]["modelCalls"], 5)

    def test_no_forced_full_read_or_repeated_reminder(self) -> None:
        """재검토 이후 모델이 선택한 종료를 허용하고 같은 안내를 반복하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 대역만."""
        request = workspace_request("확인한 소명의 판단을 정리해줘")
        first = page()
        option = next(c["id"] for c in citation_catalog([first]) if c["path"] == "/data/items/0/answer")
        proposal = selection_arguments(option)
        proposal["summary"] = "확인한 회신에 한정한 결과이며 남은 원문은 추가 검토가 필요합니다."
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("historical_explanations", {"limit": 2}, 1), native_call("finish_answer", proposal, 2),
            native_call("finish_answer", proposal, 3)])
        callback = Mock(return_value=first)
        result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual((callback.call_count, model.call_count), (1, 4))
        self.assertEqual(result["observations"][0]["data"]["hasMore"], True)

    def test_scope_review_runs_after_valid_repair_but_not_during_repair(self) -> None:
        """숫자 수정 중 조회는 막고 수정 검증 완료 뒤에만 원문 범위를 검토한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 합성 대역만."""
        request = workspace_request("소명 원문 전체를 확인해줘")
        first, last = page(), page(2, offset=2)
        option = next(c["id"] for c in citation_catalog([first]) if c["path"] == "/data/items/0/answer")
        proposal = selection_arguments(option)
        broken = deepcopy(proposal)
        broken["summary"] = "2024년 소명 원문을 확인했습니다."
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("historical_explanations", {"limit": 2}, 1), native_call("finish_answer", broken, 2),
            native_call("historical_explanations", {"offset": 2, "limit": 2}, 3),
            native_call("repair_answer", {"updates": [{"path": "summary", "text": proposal["summary"]}]}, 4),
            native_call("historical_explanations", {"offset": 2, "limit": 2}, 5), native_call("finish_answer", proposal, 6)])
        callback = Mock(side_effect=[first, last])
        with self.assertLogs(graph.logger, level="WARNING"):
            result = graph.run_assistant(request, settings=self.settings, model_caller=model, tool_caller=callback, clock=lambda: 1.0)
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual([c.args[1]["offset"] for c in callback.call_args_list], [0, 2])
        self.assertIn("BRIEF_REPAIR", result["diagnostics"]["validationCodes"])
        notices = [json.loads(m.content) for m in model.call_args_list[5].args[1]
                   if getattr(m, "type", "") == "tool" and '"REVIEW_COVERAGE"' in m.content]
        self.assertEqual(len(notices), 1)

    def test_scope_gap_and_overlap_use_positions_not_summed_row_counts(self) -> None:
        """중간 누락을 마지막 페이지로 덮지 않고 겹친 행은 두 번 세지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        gap = graph.pending_source_scopes(review_state([page(total=6), page(2, 4, 2, 6)]), completed())[0]
        self.assertEqual((gap["sourceFetchedRows"], gap["nextOffset"]), (4, 2))
        overlap = review_state([page(size=3, total=5), page(2, 2, 3, 5)])
        self.assertEqual(graph.pending_source_scopes(overlap, completed()), [])
        self.assertEqual(len(graph.source_scope_coverage(overlap)[0]["sourceRows"]), 5)

    def test_inconsistent_scope_totals_are_not_complete(self) -> None:
        """같은 범위의 전체 건수가 바뀌면 전수 확인으로 표시하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        scope = graph.pending_source_scopes(review_state([page(), page(2, 2, 2, 5)]), completed())[0]
        self.assertFalse(scope["metadataConsistent"])
        repeated = page(2, 2)
        repeated["data"]["items"] = deepcopy(page()["data"]["items"])
        self.assertFalse(graph.pending_source_scopes(review_state([page(), repeated]), completed())[0]["metadataConsistent"])

    def test_model_hidden_rows_require_actual_detail_visibility(self) -> None:
        """서버 수신과 모델 전달을 구분하고 실제 상세 문맥으로만 누락을 해소한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        source = page(size=4)
        state = review_state([source])
        state["model_views"][source["id"]]["context"]["items"] = deepcopy(source["data"]["items"][:2])
        notice = graph.pending_source_scopes(state, completed())[0]
        self.assertEqual((notice["sourceFetchedRows"], notice["modelVisibleRows"], notice["nextOffset"]), (4, 2, None))
        self.assertEqual(notice["modelHiddenPages"], [{"observationId": "obs-1", "path": "/data/items", "offset": 2}])
        detail = observation_fixture("observation_detail", 2)
        detail["data"] = {"sourceObservationId": "obs-1", "path": "/data/items", "offset": 2,
                          "value": deepcopy(source["data"]["items"][2:])}
        state["observations"].append(detail)
        state["model_views"]["obs-2"] = {"context": {"value": None}}
        self.assertTrue(graph.pending_source_scopes(state, completed()))
        state["model_views"]["obs-2"]["context"]["value"] = detail["data"]["value"]
        self.assertEqual(graph.pending_source_scopes(state, completed()), [])

    def test_server_financial_aggregate_does_not_require_all_detail_rows(self) -> None:
        """전체 기간 서버 합계만으로 답하면 조직별 원문을 강제로 전수 조회하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        observation = page(tool="financial_trends")
        observation["data"]["summary"] = {"annualTotals": [{"year": 2024, "actualProfitWon": "100"}], "monthlyTotals": []}
        state = review_state([observation])
        finish = completed([{"observationId": "obs-1", "path": "/data/summary/annualTotals/0/actualProfitWon"}])
        self.assertIsNone(graph.workspace_capability_review(state, finish))
        finish["citations"].append({"observationId": "obs-1", "path": "/data/items/0/explanationId"})
        self.assertTrue(graph.pending_source_scopes(state, finish))

    def test_completed_narrow_scope_can_replace_uncited_broad_exploration(self) -> None:
        """실제로 인용한 좁은 범위가 완전하면 초기 전사 탐색의 원문 전수를 강요하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        broad, narrow = page(), page(2, total=2, scope="selected", organization="media")
        state = review_state([broad, narrow])
        finish = completed([{"observationId": "obs-2", "path": "/data/items/0/answer"}])
        self.assertIsNone(graph.workspace_capability_review(state, finish))
        finish["citations"].append({"observationId": "obs-1", "path": "/data/items/0/answer"})
        self.assertTrue(graph.pending_source_scopes(state, finish))
        changed = deepcopy(narrow)
        changed["data"]["toMonth"] = "2025-12"
        self.assertTrue(graph.pending_source_scopes(review_state([broad, changed]), completed([finish["citations"][0]])))

    def test_coverage_review_keeps_existing_budget_and_repair_guards(self) -> None:
        """마지막 호출·수정 잠금·시간 부족에서는 범위 안내로 새 호출을 만들지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만."""
        state = review_state([page()])
        for change in ({"capability_reminded": True}, {"finalization_only": True}, {"repair_proposal": {}},
                       {"compact_finish": True}, {"model_count": graph.MAX_MODEL_CALLS - 1}, {"deadline": 1.1}):
            with self.subTest(change=change):
                self.assertIsNone(graph.workspace_capability_review({**state, **change}, completed()))

    def test_timeout_after_coverage_review_preserves_verified_brief_as_failed(self) -> None:
        """범위 재검토 모델 장애에도 검증된 설명을 남기되 완료로 표시하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 합성 오류와 대역만."""
        request = workspace_request("조회한 조직 소명을 정리해줘")
        first = page()
        option = next(c["id"] for c in citation_catalog([first]) if c["path"] == "/data/items/0/answer")
        proposal = selection_arguments(option)
        model = Mock(side_effect=[native_call("plan_analysis", plan_arguments(request["message"]), 0),
            native_call("historical_explanations", {"limit": 2}, 1), native_call("finish_answer", proposal, 2), TimeoutError()])
        with self.assertLogs(graph.logger, level="WARNING"):
            result = graph.run_assistant(request, settings=self.settings, model_caller=model,
                                         tool_caller=Mock(return_value=first), clock=lambda: 1.0)
        self.assertEqual((result["mode"], result["status"]), ("UNAVAILABLE", "FAILED"))
        self.assertEqual(result["brief"]["summary"], proposal["summary"])
        self.assertEqual(result["diagnostics"]["completionReason"], "MODEL_TIMEOUT")
        self.assertEqual(len(result["observations"]), 1)

