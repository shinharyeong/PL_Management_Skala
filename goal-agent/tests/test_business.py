"""공용 업무 API 경계·확정 기준·오류 노출을 파일 없는 HTTP 대역으로 검증한다."""
from __future__ import annotations

from datetime import datetime
import json
import unittest
from unittest.mock import patch
from zoneinfo import ZoneInfo

import httpx

from goal_agent.business import BusinessClient, BusinessError, MAX_RESPONSE_BYTES


class BusinessClientTests(unittest.IsolatedAsyncioTestCase):
    """실제 업무 저장과 네트워크 없이 어댑터 계약을 확인한다."""

    def setUp(self) -> None:
        """HTTP 요청과 확정본 대역을 메모리에 준비한다.

        Args: 없음.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 테스트 객체의 메모리만 초기화한다.
        """
        self.calls = []
        self.masters = [
            {"id": "31", "year": 2026, "month": 12, "seq": 1, "label": "master_ver12.01", "state": "CONFIRMED", "createdAt": "2026-11-30T02:45:19Z"},
            {"id": "29", "year": 2026, "month": 11, "seq": 1, "label": "master_ver11.01", "state": "CONFIRMED", "createdAt": "2026-11-30T02:39:02Z"},
        ]
        self.basis = {"id": "29", "year": 2026, "month": 11, "label": "master_ver11.01"}
        self.divisions = {"dataStatus": "CONFIRMED", "columns": [
            {"organization": {"id": "1", "name": "조직1"}, "op": "30", "vsPlanAmount": "10"},
            {"organization": {"id": "2", "name": "조직2"}, "op": "70", "vsPlanAmount": "-20"}], "total": {"op": "100"}}
        self.report_status = 200
        self.report_items = [{"explanationId": "4", "organization": {"id": "1", "name": "조직1"}, "item": "제휴상품",
                              "gapAmount": "100", "answer": "다음 달 정산"}]
        self.client = BusinessClient("https://business.example", "private-token", operator=("admin", "operator-pass"),
                                     transport=httpx.MockTransport(self.respond))

    def respond(self, request: httpx.Request) -> httpx.Response:
        """허용 경로의 최소 실제 계약을 반환한다.

        Args: request 어댑터가 보낸 요청.
        Returns: JSON HTTP 응답.
        Raises: 없음.
        Side Effects: 메모리 요청 목록에 기록한다.
        """
        self.calls.append(request)
        path = request.url.path
        if path == "/api/v1/dev/accounts":
            return httpx.Response(200, json=[{"email": "planner@example.test", "name": "경영기획팀", "hint": "기획자"}])
        if path == "/api/v1/dev/sessions":
            return httpx.Response(201, json={"token": "issued-token", "expiresAt": "2026-12-01T00:00:00Z", "me": {"user": {"id": "1"}, "role": "PLANNER"}})
        if path == "/api/v1/auth/session":
            return httpx.Response(204)
        if path == "/api/v1/me":
            return httpx.Response(200, json={"user": {"id": "1"}, "role": "PLANNER"})
        if path == "/api/v1/masters":
            return httpx.Response(200, json={"items": self.masters})
        if path == "/api/v1/home/pnl":
            return httpx.Response(200, json={"dataStatus": "CONFIRMED", "kpis": [{"key": "OP", "actual": "111600000000.000001"}], "rows": []})
        if path == "/api/v1/home/divisions":
            return httpx.Response(200, json=self.divisions)
        if path == "/api/v1/report/explanations":
            return httpx.Response(self.report_status, json={"gapTotal": "100", "items": self.report_items, "reviewing": [], "categoryTotals": {}, "classifiedTotal": "0", "matchesGapTotal": False})
        if path == "/api/v1/report/templates":
            return httpx.Response(200, json={"items": [{"id": "1"}], "nextCursor": "next-page"})
        return httpx.Response(404, json={"detail": "private-token credential=do-not-disclose"})

    async def test_login_uses_existing_api_and_returns_me(self) -> None:
        """기존 로그인 계약과 정확한 /me·로그아웃 경로를 확인한다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 요청만.
        """
        accounts = await self.client.accounts()
        login = await self.client.login(accounts[0]["email"])
        me = await self.client.me()
        await self.client.logout()
        self.assertEqual(login["me"]["role"], "PLANNER")
        self.assertEqual(me["user"]["id"], "1")
        self.assertEqual([(r.method, r.url.path) for r in self.calls], [("GET", "/api/v1/dev/accounts"), ("POST", "/api/v1/dev/sessions"), ("GET", "/api/v1/me"), ("DELETE", "/api/v1/auth/session")])
        self.assertEqual(json.loads(self.calls[1].content), {"email": "planner@example.test"})
        for call in self.calls[:2]:
            self.assertEqual((call.headers["X-Dev-Operator-Id"], call.headers["X-Dev-Operator-Password"]), ("admin", "operator-pass"))
        self.assertNotIn("X-Dev-Operator-Id", self.calls[2].headers)

    async def test_future_month_not_automatically_selected(self) -> None:
        """합성 미래 확정본이 있어도 현재 업무 월까지만 자동 선택한다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 시각과 요청만.
        """
        with patch("goal_agent.business._now", return_value=datetime(2026, 11, 30, tzinfo=ZoneInfo("Asia/Seoul"))):
            result = await self.client.bases(2026)
        self.assertEqual(result["defaultId"], "29")
        self.assertEqual(len(result["items"]), 2)

    async def test_snapshot_uses_pinned_year_month_and_exact_amount(self) -> None:
        """마스터의 월과 십진 금액을 변경 없이 전달한다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 요청만.
        """
        result = await self.client.snapshot("29", 2026)
        self.assertEqual(result["currentProfitWon"], "111600000000.000001")
        self.assertEqual(dict(self.calls[-1].url.params), {"period": "YEAR", "year": "2026", "month": "11", "masterId": "29"})
        self.assertIn("잔여 월 추정", result["basis"]["comparisonNote"])
        self.assertTrue(result["basis"]["capturedAt"])

    async def test_model_cannot_override_basis_or_request_arbitrary_url(self) -> None:
        """모델의 기준 변경과 외부 URL·업무 명령을 조회 전에 차단한다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 네트워크 요청 없음.
        """
        for tool, args in (("company_pnl", {"masterId": "31"}), ("company_pnl", {"year": 2025}), ("https://evil.example", {}), ("report_template", {"templateId": "../../admin"}), ("explanations", {"comparison": "ACTUAL_VS_PREVIOUS_ESTIMATE"})):
            with self.subTest(tool=tool, args=args), self.assertRaises(BusinessError):
                await self.client.query(tool, args, self.basis)
        self.assertEqual(self.calls, [])

    async def test_organization_filter_preserves_company_total_label(self) -> None:
        """선택 조직을 전사 합계로 오인하지 않게 범위를 남긴다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만.
        """
        result = await self.client.query("organization_pnl", {"organizationId": "1"}, self.basis)
        self.assertEqual(len(result["data"]["columns"]), 1)
        self.assertEqual(result["data"]["total"]["op"], "100")
        self.assertIn("total은 전사 합계", " ".join(result["warnings"]))
        self.assertEqual(result["source"]["path"], "/api/v1/home/divisions")

    async def test_monthly_comparison_reuses_exact_home_gap_and_same_period_explanations(self) -> None:
        """월간 미달 순서·원 금액·같은 비교 소명과 출처를 연결한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
        Side Effects: 메모리 HTTP 대역만 사용한다.
        """
        result = await self.client.query("monthly_pnl", {}, self.basis)
        data = result["data"]
        self.assertEqual(data["period"], "MONTH")
        self.assertEqual([row["organization"]["id"] for row in data["organizations"]], ["2", "1"])
        worst, second = data["organizations"]
        self.assertEqual((worst["actualWon"], worst["planWon"], worst["gapWon"], worst["rank"]), ("70", "90", "-20", 1))
        self.assertEqual(data["worstUnderperformance"]["organizationId"], "2")
        self.assertEqual(worst["explanationStatus"], "NONE_IN_THRESHOLD_SCOPE")
        self.assertEqual(worst["acceptedCount"], 0)
        self.assertEqual(second["explanationStatus"], "AVAILABLE")
        self.assertEqual(second["explanations"][0]["comparisonKey"], second["comparisonKey"])
        self.assertEqual(second["explanations"][0]["month"], 11)
        self.assertEqual(data["planSource"]["amountDerivation"], "ACTUAL_MINUS_BACKEND_DIFFERENCE")
        self.assertEqual(data["planSource"]["fromMonth"], 11)
        self.assertIsNone(data["planSource"]["submissionId"])
        for request in self.calls:
            self.assertEqual(request.method, "GET")
            if "/home/" in request.url.path:
                self.assertEqual(dict(request.url.params), {"masterId": "29", "year": "2026", "month": "11", "period": "MONTH"})

    async def test_monthly_plan_reconstruction_keeps_precision_and_missing_values(self) -> None:
        """큰 금액의 작은 차이를 정밀 복원하고 결측에 순위를 부여하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
        Side Effects: 메모리 대역의 손익 값만 변경한다.
        """
        self.divisions["columns"][0].update(op="123456789012345678901234567890.000001", vsPlanAmount="-0.000002")
        self.divisions["columns"][1]["vsPlanAmount"] = None
        result = (await self.client.query("monthly_pnl", {}, self.basis))["data"]
        present, missing = result["organizations"]
        self.assertEqual(present["planWon"], "123456789012345678901234567890.000003")
        self.assertEqual(present["gapWon"], "-0.000002")
        self.assertIsNone(missing["planWon"])
        self.assertIsNone(missing["rank"])
        self.assertEqual(result["rankingStatus"], "PARTIAL")

    async def test_old_master_preserves_monthly_numbers_without_claiming_empty_explanations(self) -> None:
        """구마스터의 손익은 유지하고 최신본 전용 소명의 불가를 빈 결과와 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
        Side Effects: 메모리 확정본 목록만 추가한다.
        """
        self.masters.append({**self.masters[1], "id": "30", "seq": 2})
        data = (await self.client.query("monthly_pnl", {}, self.basis))["data"]
        self.assertEqual(data["organizations"][0]["gapWon"], "-20")
        self.assertEqual(data["explanationScope"]["status"], "UNAVAILABLE")
        self.assertEqual(data["explanationScope"]["code"], "BASIS_MISMATCH")
        self.assertTrue(all(row["acceptedCount"] is None and row["explanationStatus"] == "UNAVAILABLE" for row in data["organizations"]))
        self.assertFalse(any(request.url.path.endswith("/report/explanations") for request in self.calls))

    async def test_monthly_explanation_failure_keeps_scope_and_authentication_propagates(self) -> None:
        """소명 API 장애는 미확인으로 남기고 인증·권한 실패는 상위로 전달한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
        Side Effects: 메모리 HTTP 상태만 변경한다.
        """
        self.report_status = 404
        data = (await self.client.query("monthly_pnl", {}, self.basis))["data"]
        self.assertEqual(data["explanationScope"]["status"], "UNAVAILABLE")
        self.assertIsNone(data["organizations"][0]["acceptedCount"])
        for status in (401, 403):
            self.report_status = status
            with self.subTest(status=status), self.assertRaises(BusinessError) as raised:
                await self.client.query("monthly_pnl", {}, self.basis)
            self.assertEqual(raised.exception.status, status)

    async def test_monthly_filter_keeps_global_rank_and_no_deficit_is_not_invented(self) -> None:
        """조직 필터의 전사 순위를 보존하고 모든 조직이 초과이면 미달 대상을 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
        Side Effects: 메모리 대역만 사용한다.
        """
        data = (await self.client.query("monthly_pnl", {"organizationId": "1"}, self.basis))["data"]
        self.assertEqual(data["organizations"][0]["rank"], 2)
        self.assertIsNone(data["worstUnderperformance"])
        self.assertEqual(data["total"]["op"], "100")
        self.divisions["columns"][1]["vsPlanAmount"] = "20"
        data = (await self.client.query("monthly_pnl", {}, self.basis))["data"]
        self.assertIsNone(data["worstUnderperformance"])

    async def test_monthly_query_rejects_override_and_bad_money(self) -> None:
        """마스터·기간 재지정과 float 응답의 정밀도 손실을 차단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 실패.
        Side Effects: 메모리 대역 값만 변경한다.
        """
        for key, value in (("masterId", "31"), ("period", "YEAR"), ("month", 12)):
            with self.subTest(key=key), self.assertRaises(BusinessError):
                await self.client.query("monthly_pnl", {key: value}, self.basis)
        self.assertFalse(self.calls)
        self.divisions["columns"][0]["vsPlanAmount"] = -0.1
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("monthly_pnl", {}, self.basis)
        self.assertEqual(raised.exception.code, "UPSTREAM_CONTRACT")

    async def test_explanations_verify_master_before_and_after_read(self) -> None:
        """masterId 없는 소명 조회를 최신본 확인으로 감싼다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET 3회.
        """
        result = await self.client.query("explanations", {}, self.basis)
        self.assertEqual([r.url.path for r in self.calls], ["/api/v1/masters", "/api/v1/report/explanations", "/api/v1/masters"])
        self.assertEqual(result["source"]["params"], {"year": 2026, "month": 11, "comparison": "ACTUAL_VS_PLAN"})
        self.assertIn("전체 소명 이력이 아니", " ".join(result["warnings"]))

    async def test_selected_explanation_returns_only_exact_accepted_card(self) -> None:
        """선택 건의 정밀 차이와 원문은 보존하고 미선택 카드와 전사 합계를 제외한다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만.
        """
        self.report_items[0].update({"gapAmount": "-0.005", "answer": "공급 지연\n다음 달 정산", "internalField": "제외"})
        self.report_items.append({"explanationId": "5", "organization": {"id": "1", "name": "조직1"},
                                  "item": "다른 항목", "gapAmount": "50", "answer": "다른 원문"})
        result = await self.client.query("explanations", {"comparison": "ACTUAL_VS_PLAN", "organizationId": "1",
                                                           "explanationId": "4"}, self.basis)
        data = result["data"]
        self.assertEqual((data["masterId"], data["year"], data["month"], data["scope"]),
                         ("29", 2026, 11, "ACCEPTED_EXPLANATION_CASE"))
        self.assertEqual(data["items"], [{"explanationId": "4", "organization": {"id": "1", "name": "조직1", "code": None},
                                         "item": "제휴상품", "gapAmount": "-0.005", "answer": "공급 지연\n다음 달 정산"}])
        self.assertNotIn("gapTotal", data)
        self.assertEqual([r.url.path for r in self.calls], ["/api/v1/masters", "/api/v1/report/explanations", "/api/v1/masters"])
        self.assertEqual(dict(self.calls[1].url.params), {"year": "2026", "month": "11", "comparison": "ACTUAL_VS_PLAN"})

    async def test_selected_explanation_rejects_wrong_scope_and_duplicate_cards(self) -> None:
        """선택하지 않은 다른 조직과 중복 원문은 반환하지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만.
        """
        args = {"comparison": "ACTUAL_VS_PLAN", "organizationId": "1", "explanationId": "4"}
        for invalid in ({"comparison": "ACTUAL_VS_PLAN", "explanationId": "4"},
                        {**args, "comparison": "ESTIMATE_VS_PLAN"}, {"organizationId": "1", "explanationId": "4"}):
            with self.subTest(invalid=invalid), self.assertRaises(BusinessError) as rejected:
                await self.client.query("explanations", invalid, self.basis)
            self.assertEqual(rejected.exception.code, "INVALID_ARGUMENT")
        self.assertEqual(self.calls, [])
        for wrong in ({**args, "organizationId": "2"}, {**args, "explanationId": "5"}):
            with self.subTest(wrong=wrong), self.assertRaises(BusinessError) as missing:
                await self.client.query("explanations", wrong, self.basis)
            self.assertEqual(missing.exception.status, 404)
        self.report_items.append(dict(self.report_items[0]))
        with self.assertRaises(BusinessError) as duplicate:
            await self.client.query("explanations", args, self.basis)
        self.assertEqual(duplicate.exception.code, "UPSTREAM_CONTRACT")

    async def test_explanation_read_rejects_basis_changed_during_read(self) -> None:
        """조회 중 새 확정본이 만들어지면 이전 기준 보고서로 합치지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 테스트 마스터 목록과 대역 요청만.
        """
        def changed(request: httpx.Request) -> httpx.Response:
            """소명 응답 직후 새 마스터가 생기는 상황을 만든다.

            Args: request HTTP 요청.
            Returns: 대역 응답.
            Raises: 없음.
            Side Effects: 테스트 목록만 변경.
            """
            response = self.respond(request)
            if request.url.path.endswith("/explanations"):
                self.masters.append({**self.masters[1], "id": "32", "seq": 2})
            return response
        client = BusinessClient("https://business.example", transport=httpx.MockTransport(changed))
        with self.assertRaises(BusinessError) as raised:
            await client.query("explanations", {}, self.basis)
        self.assertEqual(raised.exception.code, "BASIS_MISMATCH")
        self.assertEqual(raised.exception.status, 409)

    async def test_missing_insights_are_unavailable_not_zero(self) -> None:
        """구배포의 404를 인사이트 0건으로 바꾸지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만.
        """
        with self.assertRaises(BusinessError) as raised:
            await self.client.query("insight_summary", {}, self.basis)
        self.assertEqual(raised.exception.code, "TOOL_UNAVAILABLE")
        self.assertEqual(raised.exception.status, 404)
        self.assertNotIn("private-token", str(raised.exception))
        self.assertNotIn("credential", str(raised.exception))

    async def test_unanalysed_insights_do_not_claim_no_explanations(self) -> None:
        """완료 실행 없는 요약의 0건을 선택 기준의 소명 부재로 반환하지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        def unanalysed(request: httpx.Request) -> httpx.Response:
            """완료 인사이트 실행이 없는 공개 API 응답을 반환한다.

            Args: request 조회 요청.
            Returns: masterId 없는 0건 요약.
            Raises: 없음.
            Side Effects: 메모리 응답만 생성한다.
            """
            self.calls.append(request)
            return httpx.Response(200, json={"signalCount": 0, "masterId": None, "asOfMonth": None})
        client = BusinessClient("https://business.example", transport=httpx.MockTransport(unanalysed))
        with self.assertRaises(BusinessError) as raised:
            await client.query("insight_summary", {}, self.basis)
        self.assertEqual(raised.exception.code, "INSIGHT_NOT_READY")
        self.assertEqual(raised.exception.status, 409)
        self.assertIn("소명 데이터가 없다는 뜻은 아니", str(raised.exception))
        self.assertEqual([(request.method, request.url.path) for request in self.calls], [("GET", "/api/v1/insight/summary")])

    async def test_completed_insight_uses_only_matching_master(self) -> None:
        """완료된 동일 기준의 실제 0건과 다른 기준의 요약을 구분한다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만 수행한다.
        """
        for master, code in (("29", None), ("31", "BASIS_MISMATCH")):
            with self.subTest(master=master):
                def completed(request: httpx.Request) -> httpx.Response:
                    """선택한 완료 기준의 요약을 메모리에서 반환한다.

                    Args: request 조회 요청.
                    Returns: 실제 완료 masterId를 가진 합성 요약.
                    Raises: 없음.
                    Side Effects: 메모리 응답만 생성한다.
                    """
                    return httpx.Response(200, json={"signalCount": 0, "masterId": master, "asOfMonth": "2026-11"})
                client = BusinessClient("https://business.example", transport=httpx.MockTransport(completed))
                if code:
                    with self.assertRaises(BusinessError) as raised:
                        await client.query("insight_summary", {}, self.basis)
                    self.assertEqual(raised.exception.code, code)
                    self.assertEqual(raised.exception.status, 409)
                else:
                    result = await client.query("insight_summary", {}, self.basis)
                    self.assertEqual(result["data"]["signalCount"], 0)
                    self.assertEqual(result["data"]["masterId"], self.basis["id"])

    async def test_response_limit_prevents_partial_report(self) -> None:
        """응답 상한 초과를 부분 자료 성공으로 취급하지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 메모리 대역 응답만.
        """
        def oversized(request: httpx.Request) -> httpx.Response:
            """상한보다 큰 JSON 응답을 만든다.

            Args: request 사용하지 않는 요청.
            Returns: 큰 응답.
            Raises: 없음.
            Side Effects: 메모리만 사용.
            """
            return httpx.Response(200, content=b'"' + b'x' * MAX_RESPONSE_BYTES + b'"')
        client = BusinessClient("https://business.example", transport=httpx.MockTransport(oversized))
        with self.assertRaises(BusinessError) as raised:
            await client.me()
        self.assertEqual(raised.exception.code, "RESPONSE_TOO_LARGE")

    async def test_redirect_is_not_followed_and_body_not_exposed(self) -> None:
        """인증값을 다른 출처로 보내는 리디렉션을 따르지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 요청 기록만.
        """
        def redirect(request: httpx.Request) -> httpx.Response:
            """외부 리디렉션 응답을 기록한다.

            Args: request 요청.
            Returns: 302 응답.
            Raises: 없음.
            Side Effects: 메모리 목록만 변경.
            """
            self.calls.append(request)
            return httpx.Response(302, headers={"Location": "https://other.example/steal"}, text="private-token")
        client = BusinessClient("https://business.example", "private-token", transport=httpx.MockTransport(redirect))
        with self.assertRaises(BusinessError) as raised:
            await client.me()
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(raised.exception.status, 502)
        self.assertNotIn("private-token", str(raised.exception))

    async def test_report_pagination_remains_visible(self) -> None:
        """보고서 자료 틀 다음 페이지를 전체 조회로 포장하지 않는다.

        Args: 없음.
        Returns: 없음.
        Raises: AssertionError 실패.
        Side Effects: 대역 GET만.
        """
        result = await self.client.query("report_templates", {"limit": 10}, self.basis)
        self.assertEqual(result["data"]["nextCursor"], "next-page")
        self.assertIn("다음 페이지", " ".join(result["warnings"]))


if __name__ == "__main__":
    unittest.main()
