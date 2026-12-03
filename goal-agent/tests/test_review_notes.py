"""소명 추적 원문과 실제 기획 검토 의견의 ID·기간·실행 연결을 검사한다."""
from copy import deepcopy
import json
import unittest

import httpx

from goal_agent.business import BusinessClient, BusinessError, review_evidence_row
from goal_agent.config import Config
from goal_agent.graph import Agent


def fixture() -> tuple[dict, dict, dict]:
    """같은 소명의 조회 원문과 실제 검토 상세 대역을 만든다.

    Args: 없음. Returns: 기준본·관찰·상세 응답. Raises: 없음. Side Effects: 메모리 객체만 생성.
    """
    basis = {"id": "31", "year": 2026, "month": 12}
    source = {"id": "ev-signal", "tool": "insight_signal", "label": "추적 상세", "source": {}, "capturedAt": "2026-12-02T00:00:00Z",
        "data": {"basis": basis, "card": {"id": 101}, "runId": 67, "run": {"id": "67", "masterId": "31", "status": "DONE"},
            "evidenceRows": [{"organization": {"id": "20", "name": "미디어사업부"}, "month": "2026-10", "reviewItemId": 500,
                "explanationId": 600, "answer": "정산 일정이 다음 달로 이연되었습니다.", "role": "ORIGIN"}]}}
    detail = {"id": "500", "scenario": "ACTUAL", "month": 10, "stateToken": "internal-state-not-exposed",
        "explanations": [{"id": "599", "answer": "다른 회차 원문입니다.", "reviewNote": "다른 검토 의견", "verdict": "REJECTED"},
            {"id": "600", "round": 2, "answer": "정산 일정이 다음 달로 이연되었습니다. 후속 반영을 확인할 예정입니다.",
             "reviewNote": "계약 일정은 확인했고 반영 결과는 후속 확인합니다.", "verdict": "ACCEPTED",
             "requestNote": "정산 일정 근거를 확인해 주세요.", "approvedLabel": "2026년 10월 확정", "answeredAt": "2026-11-01T00:00:00Z"}]}
    return basis, source, detail


class ReviewNotesTests(unittest.IsolatedAsyncioTestCase):
    """원문에 연결된 소명만 읽고 의견·승인을 과장하지 않는다."""

    def setUp(self) -> None:
        """검증된 인사이트와 현재 검토 상세의 대역을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 초기화.
        """
        self.basis, self.source, self.detail = fixture()
        self.run_id, self.calls, self.change_run = 67, [], False
        self.client = BusinessClient("https://business.example", "memory-token", transport=httpx.MockTransport(self.respond))

    def respond(self, request: httpx.Request) -> httpx.Response:
        """추적 실행과 선택 검토 항목의 읽기 응답만 제공한다.

        Args: request 어댑터 요청. Returns: 합성 HTTP 응답. Raises: 없음. Side Effects: 호출 기록·선택 경합만 갱신.
        """
        self.calls.append((request.method, request.url.path))
        if request.url.path == "/api/v1/insight/runs":
            return httpx.Response(200, json=[{"id": self.run_id, "master_id": 31, "status": "DONE"}])
        if request.url.path == "/api/v1/review-items/500":
            if self.change_run:
                self.run_id = 68
            return httpx.Response(200, json=self.detail)
        return httpx.Response(404)

    async def read(self) -> dict:
        """선택한 동일 소명의 현재 기획 의견을 읽는다.

        Args: 없음. Returns: 검증된 관찰. Raises: BusinessError 검증 실패. Side Effects: 대역 GET만 수행.
        """
        return await self.client.review_explanation("500", "600", self.basis, self.source)

    async def test_exact_explanation_and_scope_are_returned_without_internal_state(self) -> None:
        """요청한 소명 ID의 의견과 출처만 반환하고 금액·다른 회차·상태 토큰은 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 불일치. Side Effects: 대역 조회.
        """
        result = await self.read()
        data = result["data"]
        self.assertEqual((data["sourceEvidenceId"], data["sourceRunId"], data["signalId"]), ("ev-signal", "67", "101"))
        self.assertEqual((data["reviewItemId"], data["explanationId"], data["verdict"], data["reviewNoteState"]), ("500", "600", "ACCEPTED", "PRESENT"))
        self.assertEqual(data["organization"]["id"], "20")
        self.assertNotIn("stateToken", data)
        self.assertNotIn("rows", data)
        self.assertNotIn("다른 검토 의견", json.dumps(result, ensure_ascii=False))
        self.assertTrue(all(method == "GET" for method, _ in self.calls))
        self.assertTrue(any("현재 검토 기록" in note for note in result["warnings"]))

    async def test_empty_and_not_provided_review_notes_are_distinguished(self) -> None:
        """의견 필드가 비었거나 제공되지 않은 상태를 실제 기록과 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 상태 오인. Side Effects: 대역 데이터만 변경.
        """
        self.detail["explanations"][1]["reviewNote"] = None
        self.assertEqual((await self.read())["data"]["reviewNoteState"], "EMPTY")
        self.detail["explanations"][1].pop("reviewNote")
        self.assertEqual((await self.read())["data"]["reviewNoteState"], "NOT_PROVIDED")

    async def test_different_period_scenario_item_or_answer_is_rejected(self) -> None:
        """다른 월·시나리오·항목·변경된 원문을 현재 근거에 연결하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 연결. Side Effects: 대역 데이터만 변경.
        """
        original = deepcopy(self.detail)
        for field, value in (("id", "501"), ("month", 11), ("scenario", "ESTIMATE")):
            self.detail = {**deepcopy(original), field: value}
            with self.subTest(field=field), self.assertRaises(BusinessError):
                await self.read()
        self.detail = deepcopy(original)
        self.detail["explanations"][1]["answer"] = "원래 설명과 다른 회신입니다."
        with self.assertRaises(BusinessError) as error:
            await self.read()
        self.assertEqual(error.exception.code, "EXPLANATION_CHANGED")

    async def test_missing_selected_round_does_not_fall_back_to_other_explanation(self) -> None:
        """선택 ID가 사라지면 다른 회차나 이전 소명으로 대체하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 의견 노출. Side Effects: 대역 데이터만 변경.
        """
        self.detail["explanations"] = self.detail["explanations"][:1]
        with self.assertRaises(BusinessError) as error:
            await self.read()
        self.assertEqual(error.exception.code, "EXPLANATION_NOT_FOUND")

    async def test_old_or_concurrently_changed_run_is_rejected(self) -> None:
        """구실행 원문과 조회 중 바뀐 실행을 최신 판단에 섞지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실행 혼합. Side Effects: 대역 실행 번호만 변경.
        """
        self.run_id = 68
        with self.assertRaises(BusinessError):
            await self.read()
        self.assertNotIn(("GET", "/api/v1/review-items/500"), self.calls)
        self.run_id, self.change_run = 67, True
        with self.assertRaises(BusinessError) as error:
            await self.read()
        self.assertEqual(error.exception.code, "INSIGHT_CHANGED")

    async def test_unobserved_pair_and_foreign_basis_are_rejected_before_http(self) -> None:
        """서로 다른 원문 행의 ID 조합과 다른 분석 기준은 조회하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조회 범위 우회. Side Effects: 없음.
        """
        self.source["data"]["evidenceRows"].append({**self.source["data"]["evidenceRows"][0], "reviewItemId": 501, "explanationId": 601})
        with self.assertRaises(BusinessError):
            await self.client.review_explanation("500", "601", self.basis, self.source)
        foreign = {**self.basis, "id": "32"}
        with self.assertRaises(BusinessError):
            review_evidence_row(self.source, "500", "600", foreign)
        self.assertEqual(self.calls, [])

    async def test_graph_tool_connects_only_current_analysis_evidence(self) -> None:
        """모델 도구가 실제 관찰을 통해 읽고 임의 근거 ID는 업무 요청 전에 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 임의 호출. Side Effects: 대역 API·분석 메모리만 갱신.
        """
        analysis = {"basis": self.basis, "evidence": [self.source], "warnings": []}
        run = {"trace": []}
        agent = Agent(Config(), self.client, analysis, run, provider=object())
        state = {"messages": [], "tool_calls": 0, "calls": [{"id": "good", "name": "review_explanation", "args": {
            "evidenceId": "ev-signal", "reviewItemId": "500", "explanationId": "600"}}]}
        result = await agent.tool_node(state)
        observation = json.loads(result["messages"][-1]["output"])
        self.assertEqual(observation["tool"], "review_explanation")
        self.assertEqual(observation["data"]["reviewNoteState"], "PRESENT")
        before = len(self.calls)
        state["calls"][0]["args"]["evidenceId"] = "ev-other-analysis"
        result = await agent.tool_node(state)
        self.assertTrue(json.loads(result["messages"][-1]["output"])["error"])
        self.assertEqual(len(self.calls), before)


if __name__ == "__main__":
    unittest.main()
