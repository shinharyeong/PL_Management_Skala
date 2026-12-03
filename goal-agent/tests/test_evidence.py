"""이미 읽은 관찰의 후속 질문·페이지·원문 경로를 검증한다."""
import json
import unittest
from goal_agent.calculation import calculate
from goal_agent.config import Config
from goal_agent.evidence import evidence_page
from goal_agent.facts import fact_catalog, quote_catalog
from goal_agent.graph import Agent


def source() -> dict:
    """조직별 수치와 원문을 가진 합성 관찰을 만든다.

    Args: 없음. Returns: 실제 업무 관찰과 같은 구조. Raises: 없음. Side Effects: 없음.
    """
    result = {"id": "ev-existing", "tool": "organization_pnl", "label": "조직 손익",
              "capturedAt": "2026-12-02T00:00:00Z", "source": {"path": "/api/v1/home/divisions", "params": {}},
              "data": {"items": [{"organization": {"id": str(i + 1), "name": f"조직{i}"}, "op": str((i + 1) * 100000000),
                                   "answer": "기존 고객의 정산이 다음 달로 변경되었습니다."} for i in range(40)]}, "warnings": []}
    result.update(facts=fact_catalog(result), quotes=quote_catalog(result))
    return result


class EvidenceTests(unittest.TestCase):
    """모델에 처음 생략된 관찰도 원문 경로를 보존하여 다시 읽는다."""

    def test_pages_keep_ids_and_reveal_remaining_rows(self):
        """수치와 원문 페이지가 전체 건수·다음 위치·실제 ID를 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 누락·잘못된 종료. Side Effects: 없음.
        """
        e = source()
        first = evidence_page([e], {"evidenceId": e["id"], "limit": 30})
        last = evidence_page([e], {"evidenceId": e["id"], "offset": first["nextOffset"]})
        self.assertEqual(first["total"], 40)
        self.assertEqual(first["items"] + last["items"], e["facts"])
        self.assertIsNone(last["nextOffset"])
        self.assertTrue(first["partial"])
        quotes = evidence_page([e], {"evidenceId": e["id"], "section": "quotes", "offset": 39})
        self.assertEqual(quotes["items"][0], e["quotes"][39])

    def test_large_row_can_be_drilled_without_inventing_data(self):
        """큰 행은 읽을 경로를 안내하고 원문 문자열은 끝까지 이어 읽을 수 있다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원문 손실. Side Effects: 합성 메모리 변경.
        """
        e = source()
        e["data"]["items"][0]["answer"] = "실제 원문입니다. " * 3000
        page = evidence_page([e], {"evidenceId": e["id"], "section": "data", "path": "/items", "limit": 1})
        self.assertTrue(page["items"][0]["omitted"])
        self.assertIn("/items/0/answer", page["items"][0]["availablePaths"])
        pieces, offset = [], 0
        while offset is not None:
            part = evidence_page([e], {"evidenceId": e["id"], "section": "data", "path": "/items/0/answer", "offset": offset})
            pieces.append(part["items"])
            offset = part["nextOffset"]
        self.assertEqual("".join(pieces), e["data"]["items"][0]["answer"])

    def test_other_analysis_and_invalid_paths_are_rejected(self):
        """임의 ID·경로·잘못된 페이지 인자로 다른 자료에 접근하지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 조회 범위 우회. Side Effects: 없음.
        """
        e = source()
        for args in ({"evidenceId": "other"}, {"evidenceId": e["id"], "offset": -1},
                     {"evidenceId": e["id"], "section": "data", "path": "/items/900"},
                     {"evidenceId": e["id"], "section": "data", "path": "file:///etc/passwd"},
                     {"evidenceId": e["id"], "limit": True}):
            with self.subTest(args=args), self.assertRaises(ValueError):
                evidence_page([e], args)


class ReuseProvider:
    """후속 요청에서 저장된 관찰을 고르는 모델 대역."""

    def __init__(self):
        """호출 수를 초기화한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 초기화.
        """
        self.calls = 0
        self.available = []

    async def generate(self, messages, tools):
        """원문 재조회 없이 저장된 수치 페이지를 읽고 답변한다.

        Args: messages 실제 그래프 입력, tools 도구 목록. Returns: 실제 함수 호출 구조.
        Raises: AssertionError: 관찰 연결 실패. Side Effects: 호출 수 갱신만.
        """
        self.calls += 1
        self.available.append([tool["name"] for tool in tools])
        if self.calls == 1:
            name, args = "read_evidence", {"evidenceId": "ev-existing", "offset": 39}
        else:
            observation = json.loads(next(item["output"] for item in reversed(messages) if item.get("type") == "function_call_output"))
            fact = observation["items"][0]
            name, args = "finish_answer", {"answer": f"확인한 조직의 이익은 [[{fact['id']}]]입니다.",
                "evidenceIds": ["ev-existing"], "actions": ["OPEN_EVIDENCE"], "missingInformation": []}
        call_id = f"reuse-{self.calls}"
        return {"items": [{"type": "function_call", "name": name, "call_id": call_id, "arguments": json.dumps(args)}],
                "calls": [{"name": name, "id": call_id, "args": args}], "usage": {}}


class ReuseGraphTests(unittest.IsolatedAsyncioTestCase):
    """LangGraph 후속 질문에서 동일 관찰이 재활용되는지 검사한다."""

    async def test_followup_reads_saved_evidence_without_business_calls(self):
        """이전 관찰을 인용해 답변하며 원천 API·모델 숫자 직접 작성이 필요 없다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 중복 조회·근거 손실. Side Effects: 합성 그래프 메모리만.
        """
        goal = {"targetProfitEok": "100", "marginPercent": "25", "protectPeople": True, "protectRD": True}
        analysis = {"basis": {}, "goal": goal, "scenario": "mix", "evidence": [source()], "history": [], "revision": 1,
                    "currentProfitWon": "4000000000", **calculate("4000000000", goal, [], "mix", [])}
        run = {"trace": [], "usage": {"inputTokens": 0, "outputTokens": 0}}
        provider = ReuseProvider()
        agent = Agent(Config(max_model_calls=2), object(), analysis, run, provider)
        await agent.execute("이미 확인한 조직을 정리해줘")
        self.assertEqual(run["status"], "COMPLETED")
        self.assertEqual(run["answer"], "확인한 조직의 이익은 40억 원입니다.")
        self.assertEqual(len(analysis["evidence"]), 1)
        self.assertEqual(run["trace"][1]["status"], "REUSED")
        self.assertEqual(provider.available[-1], ["finish_answer"])

    async def test_identical_observation_does_not_exhaust_evidence_capacity(self):
        """반복 조회의 같은 자료는 기존 근거 ID를 재사용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 근거 중복 누적. Side Effects: 합성 관찰 메모리만.
        """
        e = source()
        analysis = {"evidence": [e], "warnings": []}
        agent = Agent(Config(), object(), analysis, {"trace": []}, ReuseProvider())
        for _ in range(45):
            same = agent.observe(e["tool"], {k: e[k] for k in ("label", "data", "source", "warnings")})
            self.assertEqual(same["id"], e["id"])
        self.assertEqual(len(analysis["evidence"]), 1)

    async def test_large_explanation_keeps_original_and_derived_catalogs(self):
        """정상 크기 원문이 인용 목록 중복 때문에 거부되지 않고 끝 행까지 읽힌다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 중복 크기 차단·행 누락. Side Effects: 합성 메모리만.
        """
        rows = [{"organization": {"id": "20", "name": "미디어사업부"}, "gapAmount": "-1800000000",
            "answer": "OTT 결합 정산이 다음 달로 이연되어 해당 월 매출이 감소했습니다.", "reviewNote": "일정 근거를 확인했으며 다음 월 반영 여부를 확인합니다."} for _ in range(1000)]
        agent = Agent(Config(), object(), {"evidence": [], "warnings": []}, {"trace": []}, ReuseProvider())
        result = agent.observe("explanations", {"label": "승인 소명", "data": {"items": rows}})
        self.assertEqual(len(result["facts"]), 1000)
        self.assertEqual(len(result["quotes"]), 2000)
        page = evidence_page([result], {"evidenceId": result["id"], "section": "quotes", "offset": 1999})
        self.assertEqual(page["items"][0]["path"], "/items/999/reviewNote")
        self.assertIsNone(page["nextOffset"])
