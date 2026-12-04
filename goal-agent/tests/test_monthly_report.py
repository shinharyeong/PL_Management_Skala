"""실제 월간 어댑터 형식으로 보고서의 기간·소명·정밀 금액·화면 동작을 확인한다."""
from copy import deepcopy
import unittest

from goal_agent.config import Config
from goal_agent.followups import prepare_followup
from goal_agent.graph import Agent
from goal_agent.monthly_report import monthly_evidence, monthly_report_data
from test_app import MockBusiness


class MonthlyReportTests(unittest.IsolatedAsyncioTestCase):
    """업무 HTTP 대역과 현재 관찰만 사용해 보고서 데이터 경계를 검증한다."""

    async def asyncSetUp(self) -> None:
        """공용 어댑터가 구성한 월간 관찰을 메모리에 준비한다.

        Args: 없음. Returns: 없음. Raises: 업무 대역·어댑터 오류.
        Side Effects: 합성 메모리 HTTP 호출. 파일·외부 API 접근 없음.
        """
        business = MockBusiness()
        business.explanations = {"items": [{"explanationId": "711", "organization": {"id": "20", "name": "미디어사업부"},
            "item": "검증용 자문비", "gapAmount": "1300000", "answer": "검증용 일회성 계약이 종료되었습니다."}], "reviewing": []}
        self.client = business("https://business.example.test")
        basis = {"id": "1", "year": 2026, "month": 11, "label": "master_ver11.01"}
        observation = await self.client.query("monthly_pnl", {}, basis)
        self.evidence = {"id": "ev-month", "tool": "monthly_pnl", "capturedAt": "2026-12-03T00:00:00Z", **observation}
        self.analysis = {"id": "query", "mode": "PNL_QUERY", "revision": 2, "basis": basis,
            "monthlyPnlEvidenceId": self.evidence["id"], "evidence": [self.evidence], "warnings": [],
            "answer": "조회한 당월 실적과 소명에 근거한 월간 보고 초안입니다.", "answerEvidenceIds": [self.evidence["id"]]}

    async def test_report_preserves_backend_order_values_and_source(self) -> None:
        """보고서가 순위를 다시 계산하지 않고 같은 관찰·원문을 복사하는지 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 원값·범위·복사 오류.
        Side Effects: 메모리만 사용한다.
        """
        before = deepcopy(self.analysis)
        report = monthly_report_data(self.analysis)
        self.assertEqual(report["kind"], "MONTHLY_REPORT")
        self.assertEqual(report["monthly"], self.evidence["data"])
        self.assertEqual(report["evidenceId"], "ev-month")
        self.assertEqual(report["interpretation"], self.analysis["answer"])
        self.assertIn("2026년 11월", report["flashText"])
        self.assertIn("1,610,000,000원", report["flashText"])
        self.assertIn("수락 소명: 1건", report["flashText"])
        self.assertIn("메일을 발송하지 않았습니다", report["flashText"])
        report["monthly"]["organizations"].clear()
        self.assertEqual(self.analysis, before)

    async def test_missing_plan_actual_zero_and_large_amount_stay_distinct(self) -> None:
        """계획 결측·실제 영·큰 정밀 금액을 서로 바꾸지 않는지 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 결측·금액 왜곡.
        Side Effects: 합성 관찰만 변경한다.
        """
        monthly = self.evidence["data"]
        monthly["planSource"]["status"] = "UNAVAILABLE"
        monthly["rankingStatus"], monthly["worstUnderperformance"] = "PARTIAL", None
        monthly["company"]["kpis"][0].update(actual="0", vsPlanAmount=None)
        for row in monthly["organizations"]:
            row.update(planWon=None, gapWon=None, rank=None)
        monthly["organizations"][0]["actualWon"] = "9007199254740993.000001"
        report = monthly_report_data(self.analysis)
        self.assertIn("전사 영업이익 실적: 0원", report["flashText"])
        self.assertIn("전사 영업이익 계획 차이: 미확인", report["flashText"])
        self.assertIn("승인 계획 비교값 미제공", report["flashText"])
        self.assertIn("승인 계획 제출본 ID: 공용 API 미제공", report["flashText"])
        self.assertEqual(report["monthly"]["organizations"][0]["actualWon"], "9007199254740993.000001")
        self.assertIsNone(report["monthly"]["organizations"][0]["planWon"])

    async def test_wrong_basis_period_source_or_scope_is_rejected(self) -> None:
        """다른 기준·기간·단위와 조직 일부만 조회한 자료의 전사 보고를 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 자료 허용.
        Side Effects: 복사한 합성 관찰만 변경한다.
        """
        for path, value in [("basis.id", "2"), ("basis.year", 2025), ("basis.month", 10),
                            ("period", "YEAR"), ("unit", "USD"), ("comparison", "ESTIMATE_VS_PLAN"),
                            ("selectedOrganizationId", "20"), ("planSource.fromMonth", 10),
                            ("explanationScope.month", 10)]:
            with self.subTest(path=path):
                analysis = deepcopy(self.analysis)
                parent = analysis["evidence"][0]["data"]
                parts = path.split(".")
                for part in parts[:-1]:
                    parent = parent[part]
                parent[parts[-1]] = value
                with self.assertRaises(ValueError):
                    monthly_report_data(analysis)
        analysis = deepcopy(self.analysis)
        analysis["evidence"][0]["source"]["params"]["masterId"] = "2"
        with self.assertRaises(ValueError):
            monthly_report_data(analysis)

    async def test_unobserved_or_uncited_answer_cannot_become_report_interpretation(self) -> None:
        """현재 관찰 포인터가 없는 보고와 관련 없는 이전 답변 재사용을 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 근거 없는 보고 허용.
        Side Effects: 합성 분석만 변경한다.
        """
        for pointer in (None, "ev-previous"):
            with self.subTest(pointer=pointer):
                analysis = {**self.analysis, "monthlyPnlEvidenceId": pointer}
                with self.assertRaises(ValueError):
                    monthly_evidence(analysis)
        self.analysis["answerEvidenceIds"] = ["ev-other"]
        self.analysis["answer"] = "이전 분석의 해석입니다."
        self.assertEqual(monthly_report_data(self.analysis)["interpretation"], "")

    async def test_explanation_mismatch_and_unavailable_are_distinct(self) -> None:
        """다른 소명 연결을 거부하고 조회 불가를 영 건으로 표시하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 소명·거짓 빈 상태.
        Side Effects: 합성 분석만 변경한다.
        """
        analysis = deepcopy(self.analysis)
        analysis["evidence"][0]["data"]["organizations"][0]["explanations"][0]["month"] = 10
        with self.assertRaises(ValueError):
            monthly_report_data(analysis)
        monthly = self.evidence["data"]
        monthly["explanationScope"]["status"] = "UNAVAILABLE"
        for row in monthly["organizations"]:
            row.update(explanations=[], acceptedCount=None, reviewingCount=None, explanationStatus="UNAVAILABLE")
        report = monthly_report_data(self.analysis)
        self.assertIn("수락 소명: 현재 기준에서 조회 불가", report["flashText"])
        self.assertNotIn("수락 소명: 0건", report["flashText"])

    async def test_followup_requires_same_actual_source(self) -> None:
        """월간 보고의 같은 수락 소명에 연결된 미발송 초안만 포함한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 소명의 초안 연결.
        Side Effects: 합성 HTTP 조회와 메모리 초안 구성만 수행한다.
        """
        self.analysis["followupEvidenceId"] = "ev-missing"
        with self.assertRaises(ValueError):
            monthly_report_data(self.analysis)
        observation = await self.client.query("explanations", {"organizationId": "20", "explanationId": "711", "comparison": "ACTUAL_VS_PLAN"}, self.analysis["basis"])
        source = {"id": "ev-case", "tool": "explanations", **observation}
        self.analysis["evidence"].append(source)
        prepared = prepare_followup(self.analysis, {"evidenceId": "ev-case", "organizationId": "20", "explanationId": "711",
            "questions": ["계약 종료 증빙을 확인해 주세요."], "actions": ["다음 월 동일 비용의 재발 여부를 점검합니다."]})
        draft = {"id": "ev-draft", "tool": "prepare_followup", **prepared}
        self.analysis["evidence"].append(draft)
        self.analysis["followupEvidenceId"] = "ev-draft"
        self.assertEqual(monthly_report_data(self.analysis)["followup"]["explanationId"], "711")
        draft["data"]["sent"] = True
        with self.assertRaises(ValueError):
            monthly_report_data(self.analysis)

    async def test_finish_requires_current_monthly_citation_and_keeps_template_path(self) -> None:
        """조회 보고 열기의 실근거 검증과 기존 저장 틀 미리보기 호환을 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 근거 없는 화면 동작 허용.
        Side Effects: 그래프 종료 검증과 메모리 상태 갱신만 수행한다.
        """
        run = {"id": "run-report", "trace": []}
        agent = Agent(Config(), object(), self.analysis, run, provider=object())
        args = {"answer": "월간 보고를 준비했습니다.", "evidenceIds": ["ev-month"], "actions": ["OPEN_REPORT"], "missingInformation": []}
        agent.finish(args)
        self.assertEqual(run["actions"], ["OPEN_REPORT"])
        self.analysis.pop("monthlyPnlEvidenceId")
        with self.assertRaises(ValueError):
            agent.finish(args)
        template = {"id": "ev-template", "tool": "report_template_preview", "data": {}, "source": {}, "label": "저장 틀"}
        self.analysis["evidence"].append(template)
        self.analysis["reportTemplateSelection"] = {"id": "3", "version": 1, "selectedRunId": run["id"]}
        agent.finish({**args, "evidenceIds": ["ev-template"]})
        self.assertEqual(run["actions"], ["OPEN_REPORT"])
        self.analysis["reportTemplateSelection"]["selectedRunId"] = "older-run"
        with self.assertRaises(ValueError):
            agent.finish({**args, "evidenceIds": ["ev-template"]})
