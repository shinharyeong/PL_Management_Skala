"""모델의 핵심 논점·판단 근거·다음 결정 계약과 이전 결과 초기화를 검증한다."""

from copy import deepcopy
import json
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import public_analysis
from goal_agent.calculation import calculate
from goal_agent.config import Config
from goal_agent.graph import Agent, TOOLS
import test_app as fixtures


def decision_fixture() -> tuple[Agent, dict, dict]:
    """서로 다른 조회 근거와 이전 판단이 있는 메모리 분석을 만든다.

    Args: 없음. Returns: 검증 대상 Agent·분석·실행 객체.
    Raises: 계산 계약 오류. Side Effects: 합성 메모리 객체만 생성한다.
    """
    goal = {"targetProfitEok": "1000", "marginPercent": "25", "protectPeople": True, "protectRD": True}
    evidence = [{"id": identifier, "tool": "company_pnl", "label": "전사 손익", "source": {}, "capturedAt": "2026-12-02T00:00:00Z",
        "data": {"kpis": [{"key": "OP", "actual": amount, "vsPlanAmount": "-8000000000"}]}}
        for identifier, amount in [("ev-current", "92000000000"), ("ev-other", "88000000000")]]
    analysis = {"id": "analysis-brief", "basis": {"id": "1", "year": 2026, "month": 11}, "goal": goal,
        "currentProfitWon": "92000000000", "scenario": "mix", "revision": 1, "history": [], "evidence": evidence,
        "answer": "이전 판단", "answerFacts": [], "answerEvidenceIds": [], "missingInformation": [],
        "decisionBrief": {"headline": "이전 논점"}, **calculate("92000000000", goal, [], "mix", [])}
    run = {"id": "run-brief", "status": "RUNNING", "trace": [], "usage": {"inputTokens": 0, "outputTokens": 0}}
    return Agent(Config(), object(), analysis, run, provider=object()), analysis, run


def brief_payload(agent: Agent) -> dict:
    """서로 다른 사실을 본문과 판단 근거에 인용하는 종료 요청을 만든다.

    Args: agent 실제 fact 목록이 구성된 Agent.
    Returns: 검증 가능한 finish_answer 인자.
    Raises: StopIteration: 합성 fact 구조 불일치. Side Effects: 메모리 객체만 생성한다.
    """
    facts = {item["path"]: item["id"] for item in agent.analysis["evidence"][0]["facts"]}
    return {"answer": f"현재 전망은 [[{facts['/kpis/0/actual']}]]입니다.", "evidenceIds": ["ev-current"],
        "actions": ["OPEN_EVIDENCE"], "missingInformation": [], "decisionBrief": {
            "headline": "추가 개선 근거 확인이 먼저입니다", "rationale": f"계획 차이는 [[{facts['/kpis/0/vsPlanAmount']}]]이며 후보는 검토 전입니다.",
            "nextStep": "담당 조직의 반영 시점과 증빙을 확인하세요.", "keywords": ["반영 시점", "조직 소명"]}}


class DecisionBriefValidationTests(unittest.TestCase):
    """동일 근거 검증·일괄 반영·구형 응답 호환을 확인한다."""

    def test_brief_uses_actual_facts_and_unions_citations(self) -> None:
        """본문과 짧은 판단의 사실 인용을 합쳐 실제 출처와 함께 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 인용·출처 누락. Side Effects: 합성 메모리 반영.
        """
        agent, analysis, run = decision_fixture()
        payload = brief_payload(agent)
        agent.finish(payload)
        self.assertEqual(analysis["answer"], "현재 전망은 920억 원입니다.")
        self.assertEqual(analysis["decisionBrief"]["rationale"], "계획 차이는 -80억 원이며 후보는 검토 전입니다.")
        self.assertEqual(analysis["decisionBrief"]["evidenceIds"], ["ev-current"])
        self.assertEqual({fact["path"] for fact in analysis["answerFacts"]}, {"/kpis/0/actual", "/kpis/0/vsPlanAmount"})
        self.assertEqual(run["status"], "COMPLETED")
        self.assertEqual(payload["decisionBrief"]["rationale"].count("[["), 1)
        self.assertEqual(public_analysis(analysis)["decisionBrief"], analysis["decisionBrief"])

    def test_all_text_fields_reject_direct_numbers_atomically(self) -> None:
        """잘못된 판단·핵심어가 기존 본문이나 실행 결과를 일부 덮어쓰지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 무근거 숫자 허용·부분 반영. Side Effects: 합성 메모리만 생성.
        """
        for field in ["headline", "rationale", "nextStep", "keywords"]:
            with self.subTest(field=field):
                agent, analysis, run = decision_fixture()
                payload = brief_payload(agent)
                payload["decisionBrief"][field] = ["추가 30억"] if field == "keywords" else "추가 30억을 확보합니다."
                before_analysis, before_run = deepcopy(analysis), deepcopy(run)
                with self.assertRaises(ValueError):
                    agent.finish(payload)
                self.assertEqual(analysis, before_analysis)
                self.assertEqual(run, before_run)

    def test_brief_cannot_quote_an_unselected_observation(self) -> None:
        """보관된 자료라도 본문에서 선택하지 않은 관찰의 fact를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 근거 범위 침범. Side Effects: 합성 메모리만 생성.
        """
        agent, analysis, run = decision_fixture()
        payload = brief_payload(agent)
        payload["decisionBrief"]["nextStep"] = f"비교 값 [[{analysis['evidence'][1]['facts'][0]['id']}]]을 확인하세요."
        before = deepcopy(analysis)
        with self.assertRaises(ValueError):
            agent.finish(payload)
        self.assertEqual(analysis, before)
        self.assertNotIn("answer", run)

    def test_shape_and_length_contract_is_enforced(self) -> None:
        """비어 있는 문구·과도한 길이·키워드 개수·추가 필드를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 구조 제한 누락. Side Effects: 합성 메모리만 생성.
        """
        invalid = [[], {}, {"headline": " "}, {"headline": "가" * 121}, {"rationale": "가" * 501},
            {"nextStep": "가" * 301}, {"keywords": ["가"] * 5}, {"keywords": ["가" * 25]},
            {"keywords": [None]}, {"keywords": "키워드"}, {"unexpected": "값"}]
        for change in invalid:
            with self.subTest(change=change):
                agent, analysis, _ = decision_fixture()
                payload = brief_payload(agent)
                payload["decisionBrief"] = {**payload["decisionBrief"], **change} if isinstance(change, dict) and change else change
                with self.assertRaises(ValueError):
                    agent.finish(payload)
                self.assertEqual(analysis["decisionBrief"]["headline"], "이전 논점")

    def test_missing_and_null_briefs_keep_legacy_answers_working(self) -> None:
        """구형 모델 응답을 허용하면서 이전 핵심 판단을 재사용하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 호환 실패·오래된 판단 노출. Side Effects: 합성 메모리 반영.
        """
        for omit in [True, False]:
            agent, analysis, _ = decision_fixture()
            payload = brief_payload(agent)
            if omit:
                payload.pop("decisionBrief")
            else:
                payload["decisionBrief"] = None
            agent.finish(payload)
            self.assertTrue(analysis["answer"])
            self.assertIsNone(analysis["decisionBrief"])
        old = {"answer": "이전 응답", "evidence": []}
        self.assertIsNone(public_analysis(old)["decisionBrief"])
        self.assertNotIn("decisionBrief", old)
        finish = next(tool for tool in TOOLS if tool["name"] == "finish_answer")
        self.assertNotIn("decisionBrief", finish["parameters"]["required"])

    def test_repeated_facts_are_deduplicated(self) -> None:
        """본문과 여러 판단 필드에서 같은 fact를 써도 출처 목록을 중복하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 중복 인용 목록. Side Effects: 합성 메모리 반영.
        """
        agent, analysis, _ = decision_fixture()
        payload = brief_payload(agent)
        payload["decisionBrief"]["rationale"] = payload["answer"]
        payload["decisionBrief"]["nextStep"] = payload["answer"]
        agent.finish(payload)
        self.assertEqual(len(analysis["answerFacts"]), 1)

    def test_length_is_checked_after_fact_rendering(self) -> None:
        """짧은 fact 자리표시자도 실제 금액으로 펼친 뒤 화면 길이를 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 렌더링 후 제한 우회. Side Effects: 합성 메모리만 변경.
        """
        agent, analysis, run = decision_fixture()
        payload = brief_payload(agent)
        analysis["evidence"][0]["data"]["kpis"][0]["actual"] = "9" * 160
        payload["decisionBrief"]["headline"] = payload["answer"]
        before = deepcopy(analysis)
        with self.assertRaises(ValueError):
            agent.finish(payload)
        self.assertEqual(analysis, before)
        self.assertNotIn("answer", run)


class BriefProvider(fixtures.FakeProvider):
    """기존 합성 LangGraph 모델에 짧은 실제 근거 판단을 추가한다."""

    async def generate(self, messages: list[dict], tools: list[dict]) -> dict:
        """종료 호출에만 새 계약을 추가하며 실제 모델은 호출하지 않는다.

        Args: messages 모델 문맥, tools 도구 스키마. Returns: 합성 함수 호출.
        Raises: ModelUnavailable: 지정한 장애 시나리오. Side Effects: 대역 호출 메모리만 변경.
        """
        result = await super().generate(messages, tools)
        call = result["calls"][0]
        if call["name"] == "finish_answer":
            call["args"]["decisionBrief"] = {"headline": "조직별 실행 조건 확인이 필요합니다", "rationale": "확인된 소명은 검토 후보이며 실현 효과가 아닙니다.",
                "nextStep": "조직 담당자에게 반영 시점과 근거를 확인하세요.", "keywords": ["소명 근거", "실현 조건"]}
            result["items"][0]["arguments"] = json.dumps(call["args"], ensure_ascii=False)
        return result


class DecisionBriefLifecycleTests(unittest.TestCase):
    """새 분석·재계산·실패 후 공개 응답에 이전 논점이 남지 않는지 확인한다."""

    def test_new_analysis_and_recalculation_clear_brief(self) -> None:
        """최초 null·실제 graph 저장·새 목표 revision 초기화를 검증한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 초기화·공개 DTO 불일치. Side Effects: 합성 앱·모델 메모리만 변경.
        """
        helper = fixtures.AppIntegrationTests()
        helper.setUp()
        with TestClient(helper.application(BriefProvider())) as client:
            helper.login(client)
            analysis = helper.create_analysis(client)
            self.assertIsNone(analysis["decisionBrief"])
            result = helper.complete_run(client, analysis)["analysis"]
            self.assertTrue(result["decisionBrief"]["headline"])
            changed = client.post(f"/api/analyses/{analysis['id']}/calculate", json={"expectedRevision": result["revision"], "targetProfitEok": "900"})
            self.assertEqual(changed.status_code, 200)
            self.assertIsNone(changed.json()["decisionBrief"])
            self.assertIsNone(changed.json()["answer"])
            self.assertEqual(changed.json()["answerFacts"], [])

    def test_failed_followup_clears_prior_brief(self) -> None:
        """성공한 판단 뒤 모델 장애가 나도 이전 논점을 현재 결과로 노출하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 오래된 판단 재노출. Side Effects: 합성 앱·모델 메모리만 변경.
        """
        helper, provider = fixtures.AppIntegrationTests(), BriefProvider()
        helper.setUp()
        with TestClient(helper.application(provider)) as client:
            helper.login(client)
            first = helper.complete_run(client, helper.create_analysis(client))
            self.assertTrue(first["analysis"]["decisionBrief"])
            provider.fail = True
            failed = helper.complete_run(client, first["analysis"])
            self.assertEqual(failed["status"], "FAILED")
            self.assertIsNone(failed["analysis"]["decisionBrief"])
            self.assertIsNone(client.get(f"/api/analyses/{first['analysis']['id']}").json()["decisionBrief"])


class DecisionBriefExecuteTests(unittest.IsolatedAsyncioTestCase):
    """HTTP 래퍼 없이도 그래프 실행 시작이 이전 판단을 비우는지 확인한다."""

    async def test_execute_clears_brief_before_model_failure(self) -> None:
        """실행 초기에 이전 논점을 제거하고 모델 오류 뒤에도 되살리지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 초기화 누락. Side Effects: 대역 그래프 메모리 실행.
        """
        agent, analysis, run = decision_fixture()
        agent.provider = fixtures.FakeProvider(fail=True)
        await agent.execute("기존 근거를 다시 검토해 주세요.")
        self.assertEqual(run["status"], "FAILED")
        self.assertIsNone(analysis["decisionBrief"])
        self.assertIsNone(analysis["answer"])
