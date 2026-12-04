"""인사이트·과거 비교·저장 보고서의 공개 API 연결을 메모리로 검증한다."""
from copy import deepcopy
import json
import unittest

import httpx

from goal_agent.business import BusinessClient, BusinessError


class ConnectedBusinessTests(unittest.IsolatedAsyncioTestCase):
    """실제 어댑터와 HTTP 대역으로 조회 범위와 무저장 보고서 계약을 검사한다."""

    def setUp(self) -> None:
        """현재·과거 기준과 저장 보고서 대역을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 메모리 초기화만 수행한다.
        """
        self.calls = []
        self.basis = {"id": "29", "year": 2026, "month": 11, "label": "master_ver11.01"}
        self.masters = [{**self.basis, "state": "CONFIRMED", "seq": 1},
            {"id": "20", "year": 2025, "month": 12, "label": "master_ver12.01", "state": "CONFIRMED", "seq": 1}]
        self.runs = [{"id": 3, "master_id": 29, "status": "DONE", "error": "private provider diagnostic"}]
        self.run_detail = None
        self.detail = {"card": {"id": 101, "status": "WAITING", "impact": {"kind": "GAP", "amountWon": "1200000000"}},
            "runId": 3, "track": {"remainingGapWon": "1200000000"}, "evidences": [
                {"organizationId": 1, "orgName": "미디어사업부", "quote": "미반영 정산 금액은 다음 달 확인합니다.", "month": "2026-10", "role": "ORIGIN", "reviewItemId": 5, "explanationId": 6}]}
        self.template = {"id": "1", "name": "손익 검토", "version": 2, "latestVersion": 2,
            "definition": {"schema_version": 1, "name": "손익 검토", "blocks": [
                {"id": "title", "kind": "title", "text": "손익 검토"},
                {"id": "pnl", "kind": "metric_table", "metrics": ["매출", "영업비용", "영업이익"], "compare": ["계획"]}]}}
        self.report_source = {"year": 2026, "month": 11, "version": "master-2026-11"}
        self.report_master = "29"
        self.change_insight = self.change_master = self.change_detail_run = False
        self.xlsx = b"PK\x03\x04memory-only-test"
        self.client = BusinessClient("https://business.example", "test-token", transport=httpx.MockTransport(self.respond))

    def respond(self, request: httpx.Request) -> httpx.Response:
        """허용된 공개 API의 합성 응답과 실행 경합을 제공한다.

        Args: request 실제 어댑터 요청.
        Returns: 메모리 HTTP 응답.
        Raises: JSON 입력 오류.
        Side Effects: 테스트 호출 기록과 선택한 경합 상태만 변경한다.
        """
        self.calls.append(request)
        route = request.url.path
        if route == "/api/v1/masters":
            year = int(request.url.params["year"])
            return httpx.Response(200, json={"items": [m for m in self.masters if m["year"] == year]})
        if route == "/api/v1/insight/runs":
            return httpx.Response(200, json=self.runs)
        if route == "/api/v1/insight/runs/3":
            return httpx.Response(200, json=self.run_detail or self.runs[-1])
        if route == "/api/v1/insight/signals":
            if self.change_insight:
                self.runs.insert(0, {"id": 4, "master_id": 29, "status": "DONE"})
            return httpx.Response(200, json=[self.detail["card"]])
        if route == "/api/v1/insight/signals/101":
            if self.change_detail_run:
                self.runs.insert(0, {"id": 4, "master_id": 29, "status": "DONE"})
            return httpx.Response(200, json=self.detail)
        if route == "/api/v1/home/pnl":
            return httpx.Response(200, json={"dataStatus": "CONFIRMED", "kpis": [{"key": "OP", "actual": "90000000000.123456"}]})
        if route == "/api/v1/report/explanations":
            return httpx.Response(200, json={"gapTotal": "1200000000", "items": [], "reviewing": []})
        if route == "/api/v1/report/templates/1":
            return httpx.Response(200, json=self.template)
        if route == "/api/v1/report/periods":
            return httpx.Response(200, json={"year": 2026, "months": [{"month": 11, "state": "CONFIRMED", "masterId": self.report_master}]})
        if route == "/api/v1/report/data":
            body = json.loads(request.content)
            if self.change_master:
                self.masters.append({**self.masters[0], "id": "30", "seq": 2})
            return httpx.Response(200, json={"dataStatus": "CONFIRMED", "source": self.report_source,
                "blocks": [{"id": block["id"], "kind": block["kind"], "missing": False, "rows": [[{"won": "90000000000.123456"}]]} for block in body["blocks"]]})
        if route == "/api/v1/report/export":
            return httpx.Response(200, content=self.xlsx, headers={"Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"})
        return httpx.Response(404)

    async def test_insight_list_uses_pinned_master_and_completed_run(self) -> None:
        """목록은 선택 마스터의 완료 실행을 조회 전후 고정한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        result = await self.client.query("insight_signals", {"period": "year"}, self.basis)
        self.assertEqual(result["data"]["run"]["masterId"], "29")
        self.assertNotIn("error", result["data"]["run"])
        self.assertEqual(result["source"]["params"], {"masterId": "29", "period": "year"})
        self.assertTrue(all(r.method == "GET" for r in self.calls))

    async def test_insight_detail_preserves_trace_and_normalizes_quote(self) -> None:
        """추적 수치 원문과 같은 조직의 인용을 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        result = await self.client.query("insight_signal", {"signalId": "101"}, self.basis)
        data = result["data"]
        self.assertEqual(data["track"], self.detail["track"])
        self.assertEqual(data["evidenceRows"][0]["organization"], {"id": "1", "name": "미디어사업부"})
        self.assertEqual(data["evidenceRows"][0]["answer"], self.detail["evidences"][0]["quote"])
        self.assertEqual(sum(r.url.path == "/api/v1/insight/runs" for r in self.calls), 2)

    async def test_insight_detail_rejects_other_basis(self) -> None:
        """다른 마스터의 상세 ID를 현재 분석에 끼우지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        self.run_detail = {**self.runs[0], "master_id": 20}
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("insight_signal", {"signalId": "101"}, self.basis)
        self.assertEqual(raised.exception.code, "BASIS_MISMATCH")

    async def test_insight_detail_rejects_old_completed_run_on_same_master(self) -> None:
        """같은 마스터여도 최신 완료 목록과 다른 이전 실행 상세는 섞지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 메모리 실행 목록 변경과 대역 GET만 수행한다.
        """
        self.runs.insert(0, {"id": 4, "master_id": 29, "status": "DONE"})
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("insight_signal", {"signalId": "101"}, self.basis)
        self.assertEqual(raised.exception.code, "INSIGHT_CHANGED")

    async def test_reanalysis_during_detail_read_is_rejected(self) -> None:
        """상세 조회 도중 최신 완료 실행이 바뀌면 이전 근거를 반환하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 메모리 실행 목록 변경과 대역 GET만 수행한다.
        """
        self.change_detail_run = True
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("insight_signal", {"signalId": "101"}, self.basis)
        self.assertEqual(raised.exception.code, "INSIGHT_CHANGED")

    async def test_pending_insights_are_not_reported_as_empty(self) -> None:
        """완료 실행이 없는 상태를 실제 추적 0건으로 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        self.runs[0]["status"] = "RUNNING"
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("insight_signals", {}, self.basis)
        self.assertEqual(raised.exception.code, "INSIGHT_NOT_READY")

    async def test_reanalysis_during_list_read_is_rejected(self) -> None:
        """읽기 중 새 완료 실행이 생기면 혼합된 목록을 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 메모리 실행 목록만 변경한다.
        """
        self.change_insight = True
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("insight_signals", {}, self.basis)
        self.assertEqual(raised.exception.code, "INSIGHT_CHANGED")

    async def test_historical_pnl_keeps_primary_basis_and_exact_amount(self) -> None:
        """과거 월 조회는 별도 기준을 표시하고 현재 기준을 변경하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        original = deepcopy(self.basis)
        result = await self.client.query("historical_pnl", {"year": 2025, "month": 12}, self.basis)
        self.assertEqual(result["data"]["basis"]["id"], "20")
        self.assertEqual(result["source"]["params"], {"year": 2025, "month": 12, "masterId": "20", "period": "MONTH"})
        self.assertEqual(result["data"]["pnl"]["kpis"][0]["actual"], "90000000000.123456")
        self.assertEqual(self.basis, original)

    async def test_historical_explanations_preserve_period_and_scope(self) -> None:
        """과거 소명도 그 월 최신 확정본과 비교 유형을 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        result = await self.client.query("historical_explanations", {"year": 2025, "month": 12}, self.basis)
        self.assertEqual(result["data"]["basis"]["id"], "20")
        self.assertEqual(result["data"]["comparison"], "ACTUAL_VS_PLAN")
        self.assertEqual(sum(r.url.path.endswith("/masters") for r in self.calls), 3)

    async def test_new_tools_reject_override_injection_and_future_month(self) -> None:
        """URL·현재 기준 덮어쓰기·미래 비교를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 외부 요청 없음.
        """
        for tool, args in (("insight_signal", {"signalId": "../runs"}),
                           ("insight_signals", {"masterId": "20"}),
                           ("historical_pnl", {"year": 2026, "month": 12}),
                           ("historical_explanations", {"year": 2025, "month": 12, "url": "https://bad.example"})):
            with self.subTest(tool=tool), self.assertRaises(BusinessError):
                await self.client.query(tool, args, self.basis)
        self.assertFalse(self.calls)

    async def test_template_preview_uses_only_stored_blocks_and_exact_version(self) -> None:
        """미리보기는 저장 틀의 정확한 버전을 기존 데이터 API로 채운다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 합성 읽기·메모리 보고서 호출만 수행한다.
        """
        result = await self.client.template_preview("1", 2, self.basis)
        body = json.loads(next(r.content for r in self.calls if r.url.path.endswith("/data")))
        self.assertEqual(body, {"base": {"year": 2026, "month": 11}, "blocks": self.template["definition"]["blocks"]})
        self.assertEqual(result["template"]["version"], 2)
        self.assertEqual(result["data"]["source"], self.report_source)

    async def test_template_sql_metric_queries_and_period_changes_are_rejected(self) -> None:
        """직접·중첩 SQL과 지표 SQL·다른 기간을 실행하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 틀 GET만 수행한다.
        """
        original = deepcopy(self.template)
        for change in ({"sql": "SELECT 1"}, {"metricId": "7"}, {"qspec": {}},
                       {"query": "SELECT 1"}, {"spec": {"Query": {"select": "*"}}},
                       {"spec": {"sql_text": "SELECT 1"}}, {"period": {"rule": "base_offset", "offset": 1}}):
            with self.subTest(change=change):
                self.calls.clear()
                self.template = deepcopy(original)
                self.template["definition"]["blocks"][1].update(change)
                with self.assertRaises(BusinessError):
                    await self.client.template_preview("1", 2, self.basis)
                self.assertTrue(all(r.method == "GET" for r in self.calls))

    async def test_template_preview_rejects_wrong_or_missing_source(self) -> None:
        """기준 출처가 빠지거나 다른 버전이면 보고서 성공으로 반환하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 읽기 호출만 수행한다.
        """
        for source in (None, {"year": 2026, "month": 11, "version": "wrong"}):
            with self.subTest(source=source):
                self.report_source = source
                with self.assertRaises(BusinessError) as raised:
                    await self.client.template_preview("1", 2, self.basis)
                self.assertEqual(raised.exception.code, "BASIS_MISMATCH")

    async def test_template_preview_rejects_master_change_during_fill(self) -> None:
        """값 채우기 도중 확정본이 갱신되면 결과를 폐기한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 메모리 마스터 목록만 갱신한다.
        """
        self.change_master = True
        with self.assertRaises(BusinessError) as raised:
            await self.client.template_preview("1", 2, self.basis)
        self.assertEqual(raised.exception.code, "BASIS_MISMATCH")

    async def test_report_period_master_must_match_before_filling(self) -> None:
        """월간 보고서 API가 다른 확정본을 가리키면 채우기 자체를 시작하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        self.report_master = "30"
        with self.assertRaises(BusinessError) as raised:
            await self.client.template_preview("1", 2, self.basis)
        self.assertEqual(raised.exception.code, "BASIS_MISMATCH")
        self.assertTrue(all(r.method == "GET" for r in self.calls))

    async def test_export_pins_template_version_and_returns_memory_bytes(self) -> None:
        """XLSX는 같은 저장 버전과 월로 생성하고 파일로 쓰지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 대역 읽기·메모리 내보내기 호출만 수행한다.
        """
        result = await self.client.template_export("1", None, self.basis)
        body = json.loads(next(r.content for r in self.calls if r.url.path.endswith("/export")))
        self.assertEqual(body, {"templateId": "1", "version": 2, "period": {"year": 2026, "month": 11}, "format": "XLSX"})
        self.assertEqual(result["content"], self.xlsx)
        self.assertEqual(result["filename"], "report-1-v2-2026-11.xlsx")
        self.assertEqual({r.url.path for r in self.calls if r.method == "POST"}, {"/api/v1/report/data", "/api/v1/report/export"})

    async def test_export_rejects_json_disguised_as_xlsx(self) -> None:
        """XLSX 헤더만 있고 실제 바이트가 JSON이면 내보내기를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패.
        Side Effects: 메모리 응답만 확인한다.
        """
        self.xlsx = b'{"error":true}'
        with self.assertRaises(BusinessError) as raised:
            await self.client.template_export("1", 2, self.basis)
        self.assertEqual(raised.exception.code, "UPSTREAM_CONTRACT")


if __name__ == "__main__":
    unittest.main()
