"""선택 소명에서 후속조치 초안을 준비하는 실제 도구·근거·종료 연결을 검증한다."""
from copy import deepcopy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

from goal_agent.config import Config
from goal_agent.facts import fact_catalog
from goal_agent.followups import prepare_followup, current_followup, request_text
from goal_agent.graph import Agent
from goal_agent.provider import ModelUnavailable


def fixture() -> tuple[dict, dict, dict]:
    """조회모드 분석과 실제 단건 응답 형태의 합성 소명을 만든다.

    Args: 없음.
    Returns: 분석·실행·도구 인자.
    Raises: 없음.
    Side Effects: 메모리 객체만 생성한다.
    """
    basis = {"id": "35", "year": 2026, "month": 10, "label": "master_ver10.01"}
    source = {"id": "ev-case", "tool": "explanations", "label": "선택 보고 항목의 수락 소명",
              "capturedAt": "2026-12-02T00:00:00Z", "source": {"path": "/api/v1/report/explanations"},
              "data": {"masterId": "35", "year": 2026, "month": 10, "comparison": "ACTUAL_VS_PLAN",
                       "scope": "ACCEPTED_EXPLANATION_CASE", "organizationId": "12", "items": [
                           {"organization": {"id": "12", "name": "경영지원부문", "code": "HQ"},
                            "explanationId": "101", "item": "기타외주용역비", "gapAmount": "1300000000",
                            "answer": "결산 전환 자문비 13억원이 일회성으로 발생했습니다. 다음 달 추가 자문비는 없습니다."}]}}
    analysis = {"id": "analysis-query", "mode": "PNL_QUERY", "revision": 1, "basis": basis,
                "currentProfitWon": None, "goal": None, "scenario": None, "metrics": None,
                "candidates": [], "evidence": [source], "warnings": [], "history": []}
    run = {"id": "run-followup", "trace": [], "usage": {"inputTokens": 0, "outputTokens": 0},
           "selectedExplanation": {"organizationId": "12", "explanationId": "101"}}
    args = {"evidenceId": "ev-case", "organizationId": "12", "explanationId": "101",
            "questions": ["다음 달 추가 비용이 없다는 근거와 계약 종료 범위를 확인해 주세요."],
            "actions": ["다음 월 확정 실적에서 같은 항목의 재발 여부와 잔여 계약을 확인"]}
    return analysis, run, args


class FollowupBusiness:
    """네트워크 없이 같은 단건 조회만 제공하는 업무 어댑터 대역."""

    def __init__(self, source: dict):
        """대역 원문과 호출 기록을 초기화한다.

        Args: source 단건 수락 소명 관찰.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 메모리 초기화.
        """
        self.source, self.calls = source, []

    async def query(self, tool: str, args: dict, basis: dict) -> dict:
        """선택한 단건을 실제 API 관찰 형태로 반환한다.

        Args: tool 도구명, args 선택 ID, basis 기준본.
        Returns: 합성 단건 관찰.
        Raises: AssertionError 선택 범위가 다를 때.
        Side Effects: 메모리 호출 기록만 갱신한다.
        """
        assert tool == "explanations" and args == {"organizationId": "12", "explanationId": "101", "comparison": "ACTUAL_VS_PLAN"}
        assert basis["id"] == "35"
        self.calls.append((tool, args))
        return {key: deepcopy(value) for key, value in self.source.items() if key not in {"id", "tool", "capturedAt"}}


class FollowupProvider:
    """소명 단건 조회·초안 준비·초안 인용 종료를 순서대로 선택하는 합성 모델."""

    def __init__(self):
        """호출 문맥과 도구 선택 단계를 초기화한다.

        Args: 없음.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 메모리 초기화.
        """
        self.step, self.inputs, self.source_id = 0, [], None

    async def generate(self, messages: list, tools: list) -> dict:
        """실제 LangGraph를 통과하는 순차 도구 호출을 반환한다.

        Args: messages 그래프 대화, tools 허용 스키마.
        Returns: 함수 호출·모델 항목·사용량 대역.
        Raises: AssertionError 필요한 도구가 없을 때.
        Side Effects: 단계·입력 기록을 메모리에 갱신한다.
        """
        self.inputs.append(deepcopy(messages))
        self.step += 1
        if self.step == 1:
            name, args = "explanations", {"organizationId": "12", "explanationId": "101", "comparison": "ACTUAL_VS_PLAN"}
        elif self.step == 2:
            self.source_id = json.loads(messages[-1]["output"])["id"]
            name = "prepare_followup"
            args = fixture()[2] | {"evidenceId": self.source_id}
        else:
            draft_id = json.loads(messages[-1]["output"])["id"]
            name, args = "finish_answer", {"answer": "소명에 연결된 추가 확인 요청과 개선 조치 초안을 준비했습니다.",
                "evidenceIds": [self.source_id, draft_id], "actions": ["OPEN_DRAFT"], "missingInformation": []}
        assert name in {tool["name"] for tool in tools}
        identifier = f"call-{self.step}"
        return {"items": [{"type": "function_call", "name": name, "call_id": identifier, "arguments": json.dumps(args)}],
                "calls": [{"id": identifier, "name": name, "args": args}], "usage": {}}


class FollowupTests(unittest.IsolatedAsyncioTestCase):
    """단건 근거·선택 고정·초안 상태와 실제 그래프 연결을 검증한다."""

    def test_prepares_exact_source_without_assigning_owner_or_due_date(self) -> None:
        """서버가 원문·차액을 복사하고 조치의 담당·기한을 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 계약 불일치. Side Effects: 합성 메모리만 사용한다.
        """
        analysis, run, args = fixture()
        before = deepcopy(analysis)
        observation = prepare_followup(analysis, args, run["selectedExplanation"])
        data = observation["data"]
        card = analysis["evidence"][0]["data"]["items"][0]
        self.assertEqual((data["gapWon"], data["reason"], data["item"]), (card["gapAmount"], card["answer"], card["item"]))
        self.assertEqual(data["actions"], [{"id": "action-1", "title": args["actions"][0], "owner": None, "dueDate": None, "status": "DRAFT"}])
        self.assertEqual(data["status"], "DRAFT")
        self.assertIs(data["sent"], False)
        self.assertEqual(analysis, before)
        text = request_text(data)
        self.assertIn("+1,300,000,000원", text)
        self.assertIn("조직 전체 영업이익 차이·개선 효과 아님", text)
        self.assertIn(card["answer"], text)
        self.assertIn("아직 발송되지 않았습니다", text)
        self.assertNotIn(args["actions"][0], text)

    def test_rejects_unobserved_other_basis_scope_and_selected_case(self) -> None:
        """비슷한 원문이어도 단건 근거·기간·ID가 다르면 초안을 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위 누수. Side Effects: 합성 메모리만 사용한다.
        """
        analysis, run, args = fixture()
        invalid_args = [args | {"evidenceId": "ev-unread"}, args | {"organizationId": "2"},
                        args | {"explanationId": "102"}, args | {"extra": True}]
        for invalid in invalid_args:
            with self.subTest(args=invalid), self.assertRaises(ValueError):
                prepare_followup(analysis, invalid, run["selectedExplanation"])
        for key, value in (("masterId", "34"), ("month", 9), ("year", 2025),
                           ("comparison", "ESTIMATE_VS_PLAN"), ("scope", "ALL_EXPLANATIONS")):
            changed = deepcopy(analysis)
            changed["evidence"][0]["data"][key] = value
            with self.subTest(field=key), self.assertRaises(ValueError):
                prepare_followup(changed, args)
        with self.assertRaises(ValueError):
            prepare_followup(analysis, args, {"organizationId": "12", "explanationId": "999"})

    def test_rejects_unbounded_or_unverified_sentences(self) -> None:
        """빈 문장·과다 항목·과도한 길이·직접 숫자를 거부하고 실제 fact는 허용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 누락. Side Effects: 합성 메모리만 사용한다.
        """
        analysis, _, args = fixture()
        for value in ([], [" "], ["확인"] * 6, ["가" * 301], ["추가로 99억원 절감이 가능한지 확인"]):
            with self.subTest(value=value), self.assertRaises(ValueError):
                prepare_followup(analysis, args | {"questions": value})
        identifier = fact_catalog(analysis["evidence"][0])[0]["id"]
        result = prepare_followup(analysis, args | {"questions": [f"항목 차액 [[{identifier}]]의 증빙을 확인해 주세요."]})
        self.assertIn("13억", result["data"]["questions"][0])

    def test_current_draft_requires_pointer_and_unchanged_source(self) -> None:
        """오래된 관찰 자동 선택과 기준·원문·조치 상태 변경을 차단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 오래된 초안 노출. Side Effects: 합성 분석 메모리 변경.
        """
        analysis, run, args = fixture()
        agent = Agent(Config(), object(), analysis, run, provider=object())
        observation = agent.observe("prepare_followup", prepare_followup(analysis, args))
        with self.assertRaises(ValueError):
            current_followup(analysis)
        analysis["followupEvidenceId"] = observation["id"]
        self.assertIs(current_followup(analysis), observation)
        for changed in ("basis", "reason", "action"):
            invalid = deepcopy(analysis)
            if changed == "basis":
                invalid["basis"]["id"] = "34"
            elif changed == "reason":
                invalid["evidence"][-1]["data"]["reason"] = "변경된 사유"
            else:
                invalid["evidence"][-1]["data"]["actions"][0]["status"] = "COMPLETED"
            with self.subTest(change=changed), self.assertRaises(ValueError):
                current_followup(invalid)

    async def test_tool_rejects_other_selected_case_and_finish_requires_draft_citation(self) -> None:
        """실제 도구 노드와 최종 동작은 선택 소명과 준비된 초안을 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실행·인용 검증 누락. Side Effects: 대역 그래프 메모리 변경.
        """
        analysis, run, args = fixture()
        agent = Agent(Config(), object(), analysis, run, provider=object())
        finish = {"answer": "확인 요청 초안을 준비했습니다.", "evidenceIds": ["ev-case"], "actions": ["OPEN_DRAFT"], "missingInformation": []}
        with self.assertRaises(ValueError):
            agent.finish(finish)
        failed = await agent.tool_node({"messages": [], "tool_calls": 0, "calls": [
            {"id": "bad", "name": "prepare_followup", "args": args | {"explanationId": "999"}}]})
        self.assertTrue(json.loads(failed["messages"][-1]["output"])["error"])
        self.assertNotIn("followupEvidenceId", analysis)
        await agent.tool_node({"messages": [], "tool_calls": 0, "calls": [{"id": "good", "name": "prepare_followup", "args": args}]})
        with self.assertRaises(ValueError):
            agent.finish(finish)
        agent.finish(finish | {"evidenceIds": ["ev-case", analysis["followupEvidenceId"]]})
        self.assertEqual(run["status"], "COMPLETED")
        self.assertEqual(run["actions"], ["OPEN_DRAFT"])

    async def test_full_graph_reads_case_prepares_draft_and_exposes_selected_context(self) -> None:
        """자연어 실행의 조회→초안→인용 종료 경로를 외부 모델 없이 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 도구·문맥·초안 연결 실패. Side Effects: 대역 그래프 메모리만 변경한다.
        """
        analysis, run, _ = fixture()
        source = analysis["evidence"].pop()
        analysis["followupEvidenceId"] = "ev-old-draft"
        business, provider = FollowupBusiness(source), FollowupProvider()
        await Agent(Config(), business, analysis, run, provider).execute("이 소명의 추가 확인 요청과 개선 조치 초안을 만들어줘.")
        self.assertEqual(run["status"], "COMPLETED")
        self.assertEqual(len(business.calls), 1)
        self.assertEqual([entry["tool"] for entry in run["trace"] if entry["tool"] != "model"],
                         ["explanations", "prepare_followup", "finish_answer"])
        context = json.loads(next(item["content"] for item in provider.inputs[0] if item.get("role") == "user"))["context"]
        self.assertEqual(context["selectedExplanation"], run["selectedExplanation"])
        self.assertNotEqual(analysis["followupEvidenceId"], "ev-old-draft")
        self.assertIn(current_followup(analysis)["id"], run["citations"])

    async def test_selected_insight_review_cannot_prepare_followup(self) -> None:
        """기존 인사이트 단일 사건 검토의 제한 도구 범위를 넓히지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 허용 범위 확대. Side Effects: 대역 그래프 메모리만 변경한다.
        """
        analysis, run, args = fixture()
        run["focusSignalId"] = "200"
        agent = Agent(Config(), object(), analysis, run, provider=object())
        result = await agent.tool_node({"messages": [], "tool_calls": 0, "calls": [{"id": "blocked", "name": "prepare_followup", "args": args}]})
        self.assertTrue(json.loads(result["messages"][-1]["output"])["error"])
        self.assertNotIn("followupEvidenceId", analysis)

    async def test_new_question_failure_does_not_reuse_previous_draft(self) -> None:
        """후속 질문의 모델 실패 후 이전 초안을 현재 결과로 열지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 이전 초안 재사용. Side Effects: 대역 그래프 메모리만 변경한다.
        """
        analysis, run, args = fixture()
        provider = SimpleNamespace(generate=AsyncMock(side_effect=ModelUnavailable("합성 모델 연결 오류")))
        agent = Agent(Config(), object(), analysis, run, provider=provider)
        previous = agent.observe("prepare_followup", prepare_followup(analysis, args))
        analysis["followupEvidenceId"] = previous["id"]
        await agent.execute("이번에는 소명 원문만 다시 확인해줘.")
        self.assertEqual(run["status"], "FAILED")
        self.assertNotIn("followupEvidenceId", analysis)
        self.assertIn(previous, analysis["evidence"])
        with self.assertRaises(ValueError):
            current_followup(analysis)


if __name__ == "__main__":
    unittest.main()
