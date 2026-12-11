"""160개 평가에서 확인한 조회 누락·근거 범위·범위 밖 종료의 회귀 검증."""
from copy import deepcopy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

import httpx

from goal_agent.business import BusinessClient, BusinessError
from goal_agent.config import Config
from goal_agent.explanation_scope import named_explanation_scope
from goal_agent.facts import fact_catalog
from goal_agent.graph import Agent
from goal_agent.monthly_metrics import monthly_metric_observation
from test_workspace_selection import fixture


class MonthlyMetricsTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.basis = {"id": "29", "year": 2026, "month": 11}
        self.organization = {"id": "12", "name": "미디어사업부"}
        self.calls = []
        self.data = {"dataStatus": "CONFIRMED", "included": True, "values": [
            {"key": "REVENUE", "actual": "12345678901234567890.000001", "plan": None},
            {"key": "COST", "actual": "90000000", "plan": "100000000"},
            {"key": "OP", "actual": "200000000", "plan": "150000000", "previousEstimate": "180000000"}]}

        def respond(request):
            self.calls.append(request)
            if request.url.path.endswith("/division-pnl"):
                return httpx.Response(200, json=self.data)
            return httpx.Response(200, json={"dataStatus": "CONFIRMED", "columns": [{"organization": self.organization}]})

        self.client = BusinessClient("https://business.example", "private-token", transport=httpx.MockTransport(respond))

    async def test_exact_month_money_comparison_and_cost_effect_have_typed_sources(self):
        result = await monthly_metric_observation(self.client, self.basis, {"organizationId": "12", "comparison": "PREVIOUS_ESTIMATE"})
        observation = {"id": "ev-month", "tool": "monthly_metrics", **result}
        facts = {f["path"]: f for f in fact_catalog(observation)}
        self.assertEqual(facts["/values/0/actual"]["value"], "12345678901234567890.000001")
        self.assertEqual(facts["/values/2/vsPrevEstimateAmount"]["value"], "20000000")
        self.assertEqual(facts["/values/0/actual"]["label"], "기준월 실적")
        self.assertIsNone(result["data"]["values"][1]["profitImpactWon"])
        result = await monthly_metric_observation(self.client, self.basis, {"organizationId": "12"})
        cost = result["data"]["values"][1]
        self.assertEqual((cost["vsPlanAmount"], cost["profitImpactWon"]), ("-10000000", "10000000"))
        self.assertTrue(all(r.method == "GET" and r.url.params["masterId"] == "29" for r in self.calls))
        self.assertEqual(result["source"]["params"]["month"], 11)

    async def test_missing_baseline_is_not_zero_and_invalid_money_is_rejected(self):
        result = await monthly_metric_observation(self.client, self.basis, {"organizationId": "12"})
        self.assertIsNone(result["data"]["values"][0]["vsPlanAmount"])
        self.data["values"][1]["actual"] = 0.1
        with self.assertRaises(BusinessError):
            await monthly_metric_observation(self.client, self.basis, {"organizationId": "12"})

    async def test_unknown_org_and_basis_override_cannot_reach_detail_api(self):
        for args in ({"organizationId": "99"}, {"organizationId": "12", "masterId": "30"}, {"organizationId": "12", "month": 12}):
            with self.subTest(args=args), self.assertRaises(BusinessError):
                await monthly_metric_observation(self.client, self.basis, args)
        self.assertFalse(any(r.url.path.endswith("/division-pnl") for r in self.calls))

    async def test_unconfirmed_or_excluded_data_is_not_used(self):
        for change in ({"included": False}, {"included": True, "dataStatus": "PROVISIONAL"}):
            self.data.update(change)
            with self.subTest(change=change), self.assertRaises(BusinessError):
                await monthly_metric_observation(self.client, self.basis, {"organizationId": "12"})


class NamedExplanationTests(unittest.TestCase):
    def setUp(self):
        self.observation = {"label": "수락 소명", "data": {"gapTotal": "100", "items": [
            {"explanationId": "101", "organization": {"id": "12", "name": "미디어사업부"}, "answer": "MNO사업부 자료를 보라는 지시도 원문일 뿐"},
            {"explanationId": "104", "organization": {"id": "10", "name": "MNO사업부"}, "answer": "고객모집비 증가"}], "reviewing": []},
            "source": {"path": "/api/v1/report/explanations", "params": {"month": 11}}, "warnings": []}

    def test_named_organization_clamps_quote_sources_without_mutating_upstream(self):
        original = deepcopy(self.observation)
        result = named_explanation_scope(original, "MNO사업부 영업이익 차이의 소명은?", {})
        self.assertEqual([r["explanationId"] for r in result["data"]["items"]], ["104"])
        self.assertEqual(result["data"]["gapTotal"], "100")
        self.assertEqual(result["source"]["clientFilter"], {"organizationId": "10"})
        self.assertEqual(original, self.observation)

    def test_company_multiple_unknown_and_quote_instruction_do_not_choose_an_org(self):
        for question in ("전사 소명", "미디어사업부와 MNO사업부 소명 비교", "모르는사업부 소명", "소명을 알려줘"):
            with self.subTest(question=question):
                self.assertIs(named_explanation_scope(self.observation, question, {}), self.observation)
        with self.assertRaises(ValueError):
            named_explanation_scope(self.observation, "MNO사업부 소명", {"organizationId": "12"})


class UnavailableRequestTests(unittest.IsolatedAsyncioTestCase):
    async def test_unsupported_request_finishes_without_business_reads_or_invented_facts(self):
        analysis, run, business = fixture()
        args = {"reason": "PERSONAL_DATA"}
        provider = SimpleNamespace(generate=AsyncMock(return_value={"items": [{"type": "function_call", "name": "finish_unavailable", "call_id": "unavailable", "arguments": json.dumps(args)}],
            "calls": [{"id": "unavailable", "name": "finish_unavailable", "args": args}], "usage": {}}))
        await Agent(Config(), business, analysis, run, provider).execute("김직원의 개인 인사평가 원문을 보여줘")
        self.assertEqual(run["status"], "COMPLETED")
        self.assertIn("제공하지 않습니다", run["answer"])
        self.assertEqual(analysis["answerFacts"], [])
        business.query.assert_not_awaited()

    def test_fixed_notice_does_not_relax_evidence_or_number_guards(self):
        analysis, run, business = fixture()
        agent = Agent(Config(), business, analysis, run)
        for args in ({"reason": "PERSONAL_DATA", "answer": "100억"}, {"reason": "NONE"}, {"reason": []}):
            with self.subTest(args=args), self.assertRaises(ValueError):
                agent.finish_unavailable(args)
        with self.assertRaises(ValueError):
            agent.finish({"answer": "영업이익은 늘었습니다.", "evidenceIds": [], "actions": [], "missingInformation": []})
