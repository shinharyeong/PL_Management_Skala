"""제출 요청 허브의 미리보기·발송·재검증 경계를 실제 외부 쓰기 없이 확인한다."""
from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import asyncio
import json
import unittest

import httpx
from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from test_app import MockBusiness


class RequestCenterBusiness(MockBusiness):
    """제출 요청 생성과 대상 추가의 실제 REST 계약을 메모리로 제공한다."""

    def __init__(self) -> None:
        """연간·월간 요청과 실제 수신 담당자 형태의 합성 응답을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리만 생성한다.
        """
        super().__init__()
        self.calls = []
        self.organizations = [{"id": "20", "name": "미디어사업부", "code": "F20",
                               "managers": [{"id": "8", "name": "담당자", "email": "owner@example.test"}]},
                              {"id": "30", "name": "플랫폼사업부", "code": "F30", "managers": []}]
        self.rows = [self.request_row("40", "MONTHLY_ACTUAL", 11), self.request_row("41", "ANNUAL_PLAN", None)]
        self.targets = {row["id"]: [{"organization": deepcopy(org), "selected": org["id"] == "20",
            "displayStatus": "SUBMITTED" if org["id"] == "20" else "NOT_REQUESTED",
            "workflowStatus": "APPROVED" if org["id"] == "20" else "NOT_REQUESTED",
            "requestedAt": "2026-11-20T00:00:00Z" if org["id"] == "20" else None,
            "dueAt": "2099-01-01T00:00:00Z" if org["id"] == "20" else None,
            "latestSubmission": {"id": "90", "status": "APPROVED", "label": "승인 제출본", "submittedAt": "2026-11-21T00:00:00Z"}
                if org["id"] == "20" else None} for org in self.organizations] for row in self.rows}
        self.write_error = None
        self.write_response = None
        self.list_error = None
        self.repeated_cursor = False

    def request_row(self, identifier: str, kind: str, month: int | None) -> dict:
        """동일 연도의 요청 요약 DTO를 만든다.

        Args: identifier 요청 ID, kind 연간/월간 유형, month 월 또는 None.
        Returns: 합성 요약. Raises: 없음. Side Effects: 없음.
        """
        return {"id": identifier, "type": kind, "year": 2026, "month": month,
            "title": "연간 계획" if month is None else f"{month}월 실적", "status": "OPEN",
            "message": "검토 요청", "dueAt": "2099-01-01T00:00:00Z", "requestedAt": "2026-11-20T00:00:00Z",
            "submittedCount": 1, "targetCount": 1, "stateToken": "private-request-token",
            "gapCriteria": {"percentEnabled": True, "percent": "5", "amountEnabled": True, "amount": "10000000"} if month else None}

    def respond(self, request: httpx.Request) -> httpx.Response:
        """허용된 요청만 합성 응답으로 처리하고 변경 명령을 메모리에 기록한다.

        Args: request 실제 어댑터 HTTP 요청.
        Returns: 기존 플랫폼 형태의 응답.
        Raises: httpx.ReadTimeout 설정한 응답 유실.
        Side Effects: 테스트 메모리만 갱신한다. 외부 네트워크·DB 쓰기는 없다.
        """
        path = request.url.path
        if path == "/api/v1/masters":
            data = super().respond(request).json()
            data["items"].append({**data["items"][0], "id": "2", "month": 10, "label": "master_ver10.01"})
            return httpx.Response(200, json=data)
        if not (path.startswith("/api/v1/submission-requests") or path == "/api/v1/organizations"):
            return super().respond(request)
        body = json.loads(request.content) if request.content else None
        self.calls.append({"path": path, "method": request.method, "body": body,
                           "key": request.headers.get("idempotency-key"), "params": dict(request.url.params)})
        if self.planner_role != "PLANNER":
            return httpx.Response(403)
        if request.method == "POST":
            if self.write_error == "timeout":
                raise httpx.ReadTimeout("합성 응답 유실", request=request)
            if self.write_error:
                return httpx.Response(self.write_error)
            if self.write_response is not None:
                return httpx.Response(200, json=self.write_response)
            if path.endswith("/targets"):
                identifier = path.split("/")[-2]
                row = next(item for item in self.rows if item["id"] == identifier)
                for target in self.targets[identifier]:
                    if target["organization"]["id"] in body["organizationIds"]:
                        target.update(selected=True, displayStatus="WAITING", dueAt=body["dueAt"])
                return httpx.Response(200, json=row)
            row = {**self.request_row("50", body["type"], body.get("month")), "dueAt": body["dueAt"], "message": body["message"]}
            self.rows.append(row)
            return httpx.Response(201, json=row)
        if self.list_error:
            return httpx.Response(self.list_error)
        if path == "/api/v1/organizations":
            return httpx.Response(200, json={"items": self.organizations, "nextCursor": None})
        if path == "/api/v1/submission-requests":
            rows = [row for row in self.rows if row["type"] == request.url.params.get("type")]
            return httpx.Response(200, json={"items": rows, "nextCursor": "loop" if self.repeated_cursor else None})
        identifier = path.rsplit("/", 1)[-1]
        row = next((row for row in self.rows if row["id"] == identifier), None)
        if row is None:
            return httpx.Response(404)
        return httpx.Response(200, json={"request": row, "targets": self.targets.get(identifier, [])})


class RequestCenterApiTests(unittest.TestCase):
    """조직 선택 전 허브부터 최종 확인까지 사용자 경로의 HTTP 계약을 검증한다."""

    def setUp(self) -> None:
        """인증 세션·메모리 업무 서버·미발송 초안을 준비한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 로그인 오류. Side Effects: 메모리만 초기화.
        """
        self.business = RequestCenterBusiness()
        self.app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"),
                              client_factory=self.business, provider=object())
        self.client = TestClient(self.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
        self.scope = {"year": 2026, "masterId": "1"}
        self.payload = {**self.scope, "type": "MONTHLY_ACTUAL", "month": 12, "organizationIds": ["20"],
                        "dueAt": "2099-01-01T18:00:00+09:00", "message": "12월 실적을 제출해 주세요."}

    def overview(self, **changes) -> dict:
        """현재 손익 기준에 속하는 업무 허브를 조회한다.

        Args: changes 조회 조건 변경. Returns: 응답 JSON. Raises: AssertionError 조회 실패. Side Effects: 합성 GET만.
        """
        response = self.client.get("/api/workflow/requests", params={**self.scope, **changes})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def preview(self, **changes) -> dict:
        """발송 없이 고정 미리보기만 준비한다.

        Args: changes 입력 변경. Returns: 검토 DTO. Raises: AssertionError 검토 실패. Side Effects: 합성 GET·세션 메모리만.
        """
        self.overview()
        response = self.client.post("/api/workflow/requests/preview", json={**self.payload, **changes})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def writes(self) -> list[dict]:
        """실제 네트워크 대신 기록한 변경 명령만 반환한다.

        Args: 없음. Returns: 합성 POST 목록. Raises: 없음. Side Effects: 없음.
        """
        return [call for call in self.business.calls if call["method"] == "POST"]

    def execute(self, preview: dict) -> httpx.Response:
        """미리보기의 최종 확인 경로를 실행한다.

        Args: preview 고정 미리보기. Returns: 앱 응답. Raises: 없음. Side Effects: 합성 POST만 발생할 수 있다.
        """
        return self.client.post(f"/api/workflow/requests/actions/{preview['previewId']}/execute", json={"confirm": True})

    def test_initial_hub_lists_annual_monthly_and_owners_without_organization_selection(self) -> None:
        """모든 제출본이 승인됐어도 최초 허브에 요청 목록·담당자·기한을 보여 준다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조회 누락. Side Effects: 합성 GET만.
        """
        data = self.overview()
        self.assertEqual(data["status"], "READY")
        self.assertEqual({row["type"] for row in data["requests"]}, {"ANNUAL_PLAN", "MONTHLY_ACTUAL"})
        self.assertEqual(data["organizations"][0]["managers"][0]["email"], "owner@example.test")
        self.assertIsNone(data["selected"])
        detail = self.overview(requestId="40")
        self.assertEqual(detail["selected"]["targets"][0]["latestSubmission"]["status"], "APPROVED")
        self.assertEqual(detail["selected"]["targets"][0]["dueAt"], "2099-01-01T00:00:00Z")
        self.assertNotIn("stateToken", json.dumps(detail))
        self.assertNotIn("private-request-token", json.dumps(detail))
        self.assertFalse(self.writes())

    def test_create_monthly_request_is_immutable_and_repeated_execution_is_single_write(self) -> None:
        """월간 미리보기는 발송하지 않으며 확인한 원문을 한 번만 전송한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 변조·중복 발송. Side Effects: 합성 POST만.
        """
        preview = self.preview()
        self.assertEqual(preview["operation"], "CREATE_REQUEST")
        self.assertFalse(self.writes())
        path = f"/api/workflow/requests/actions/{preview['previewId']}/execute"
        self.assertEqual(self.client.post(path, json={"confirm": False}).status_code, 422)
        self.assertEqual(self.client.post(path, json={"confirm": True, "message": "변조"}).status_code, 422)
        first = self.execute(preview)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(self.execute(preview).json(), first.json())
        self.assertEqual(len(self.writes()), 1)
        call = self.writes()[0]
        self.assertEqual(call["path"], "/api/v1/submission-requests")
        self.assertTrue(call["key"])
        self.assertEqual(call["body"], {"type": "MONTHLY_ACTUAL", "year": 2026, "month": 12,
            "organizationIds": ["20"], "dueAt": self.payload["dueAt"], "message": self.payload["message"]})
        self.assertEqual(self.client.get(path.removesuffix("/execute")).json()["status"], "COMPLETED")

    def test_create_annual_request_omits_month_and_uses_selected_year(self) -> None:
        """같은 연도 연간 요청이 없으면 월 없는 연간 계약으로 생성한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기간 혼합. Side Effects: 합성 POST만.
        """
        self.business.rows = [row for row in self.business.rows if row["type"] != "ANNUAL_PLAN"]
        preview = self.preview(type="ANNUAL_PLAN", month=None, message="연간 계획 제출")
        self.assertEqual(preview["period"], "2026년 연간 계획")
        response = self.execute(preview)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.writes()[0]["body"]["type"], "ANNUAL_PLAN")
        self.assertIsNone(self.writes()[0]["body"]["month"])
        self.assertEqual(self.writes()[0]["body"]["year"], 2026)

    def test_existing_open_monthly_adds_only_unselected_target_with_original_criteria(self) -> None:
        """동일 월 요청은 새로 만들지 않고 미선택 조직을 기존 기준에 추가한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 중복 요청·잘못된 대상. Side Effects: 합성 POST만.
        """
        preview = self.preview(month=11, organizationIds=["30"], message="추가 실적 요청")
        self.assertEqual(preview["operation"], "ADD_TARGETS")
        self.assertEqual(preview["requestId"], "40")
        self.assertEqual(preview["gapCriteria"], self.business.rows[0]["gapCriteria"])
        response = self.execute(preview)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.writes()[0]["path"], "/api/v1/submission-requests/40/targets")
        self.assertEqual(self.writes()[0]["body"], {"organizationIds": ["30"], "dueAt": self.payload["dueAt"], "message": "추가 실적 요청"})

    def test_duplicate_annual_already_selected_inactive_and_closed_targets_are_blocked(self) -> None:
        """중복 연간·이미 요청한 조직·없는 조직·닫힌 요청은 미리보기에서 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위 우회. Side Effects: 합성 GET만.
        """
        self.overview()
        changes = [{"type": "ANNUAL_PLAN", "month": None}, {"month": 11, "organizationIds": ["20"]},
                   {"organizationIds": ["99"]}, {"organizationIds": ["20", "20"]}]
        for change in changes:
            response = self.client.post("/api/workflow/requests/preview", json={**self.payload, **change})
            self.assertIn(response.status_code, (409, 422), response.text)
        self.business.rows[0]["status"] = "CLOSED"
        response = self.client.post("/api/workflow/requests/preview", json={**self.payload, "month": 11, "organizationIds": ["30"]})
        self.assertEqual(response.status_code, 409, response.text)
        self.assertFalse(self.writes())

    def test_invalid_due_period_and_expired_preview_never_send(self) -> None:
        """과거·시간대 없는 기한과 잘못된 기간, 만료 미리보기를 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입력 검증 우회. Side Effects: 합성 GET만.
        """
        self.overview()
        for change in ({"dueAt": "2020-01-01T00:00:00Z"}, {"dueAt": "2099-01-01T00:00:00"},
                       {"type": "ANNUAL_PLAN", "month": 12}, {"month": None}, {"month": True}):
            response = self.client.post("/api/workflow/requests/preview", json={**self.payload, **change})
            self.assertEqual(response.status_code, 422, response.text)
        preview = self.preview()
        session = next(iter(self.app.state.sessions.values()))
        record = session["submissionRequestActions"][preview["previewId"]]
        record["prepared"] = replace(record["prepared"], expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))
        self.assertEqual(self.execute(preview).status_code, 409)
        self.assertFalse(self.writes())

    def test_role_and_selected_basis_are_rechecked_before_write(self) -> None:
        """미리보기 이후 역할 또는 손익 기준이 바뀌면 발송하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 역할·범위 우회. Side Effects: 합성 GET만.
        """
        preview = self.preview()
        self.business.planner_role = "EXECUTIVE"
        self.assertEqual(self.execute(preview).status_code, 403)
        response = self.client.post("/api/workflow/requests/preview", json=self.payload)
        self.assertEqual(response.status_code, 403)
        self.business.planner_role = "PLANNER"
        preview = self.preview()
        self.overview(masterId="2")
        self.assertEqual(self.execute(preview).status_code, 409)
        self.assertFalse(self.writes())

    def test_changed_recipient_and_concurrent_target_dispatch_invalidate_preview(self) -> None:
        """검토 후 담당자 또는 대상 발송 상태가 달라지면 원문 확인부터 다시 시작한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 낡은 대상 발송. Side Effects: 합성 GET만.
        """
        preview = self.preview()
        self.business.organizations[0]["managers"][0]["email"] = "changed@example.test"
        self.assertEqual(self.execute(preview).status_code, 409)
        preview = self.preview(month=11, organizationIds=["30"])
        self.business.targets["40"][1]["selected"] = True
        self.assertEqual(self.execute(preview).status_code, 409)
        self.assertFalse(self.writes())

    def test_executive_hub_reports_read_only_without_calling_planner_endpoints(self) -> None:
        """경영진에게 요청 목록 조회 권한을 추정하지 않고 명시적 읽기 제한을 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 권한 밖 조회. Side Effects: 합성 인증 GET만.
        """
        self.business.planner_role = "EXECUTIVE"
        data = self.overview()
        self.assertEqual(data["status"], "READ_ONLY")
        self.assertEqual(data["role"], "EXECUTIVE")
        self.assertEqual(data["requests"], [])
        self.assertEqual(data["organizations"], [])
        self.assertTrue(data.get("message"))
        self.assertIsNone(data["selected"])
        self.assertFalse(self.business.calls)
        response = self.client.post("/api/workflow/requests/preview", json=self.payload)
        self.assertEqual(response.status_code, 403, response.text)
        self.assertFalse(self.writes())

    def test_timeout_and_malformed_success_remain_unknown_without_automatic_resend(self) -> None:
        """발송 후 응답 유실·잘못된 성공 본문을 완료나 확정 실패로 바꾸지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 재발송·거짓 완료. Side Effects: 합성 POST만.
        """
        for failure in ("timeout", "invalid_id", "wrong_period"):
            with self.subTest(failure=failure):
                self.business.write_error = None
                self.business.write_response = None
                preview = self.preview()
                if failure == "timeout":
                    self.business.write_error = "timeout"
                else:
                    self.business.write_response = self.business.request_row("bad" if failure == "invalid_id" else "50", "MONTHLY_ACTUAL", 10)
                before = len(self.writes())
                response = self.execute(preview)
                self.assertEqual(response.status_code, 502, response.text)
                path = f"/api/workflow/requests/actions/{preview['previewId']}"
                status = self.client.get(path)
                self.assertEqual(status.status_code, 200, status.text)
                self.assertEqual(status.json()["status"], "UNKNOWN")
                self.assertEqual(self.execute(preview).status_code, 409)
                self.assertEqual(len(self.writes()), before + 1)

    def test_known_upstream_rejection_is_terminal_without_resend(self) -> None:
        """원 서버 충돌 응답은 재시도 없이 실패로 남겨 부분 발송을 추정하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 재전송. Side Effects: 합성 POST만.
        """
        preview = self.preview()
        self.business.write_error = 409
        self.assertEqual(self.execute(preview).status_code, 409)
        self.assertEqual(self.execute(preview).status_code, 409)
        status = self.client.get(f"/api/workflow/requests/actions/{preview['previewId']}").json()
        self.assertEqual(status["status"], "INVALIDATED")
        self.assertEqual(len(self.writes()), 1)

    def test_incomplete_lookup_and_foreign_preview_are_not_usable(self) -> None:
        """불완전 요청 목록을 빈 목록으로 바꾸지 않고 다른 세션 미리보기를 숨긴다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조회·소유권 우회. Side Effects: 합성 GET만.
        """
        self.business.repeated_cursor = True
        response = self.client.get("/api/workflow/requests", params=self.scope)
        self.assertEqual(response.status_code, 502, response.text)
        self.business.repeated_cursor = False
        preview = self.preview()
        self.client.cookies.clear()
        path = f"/api/workflow/requests/actions/{preview['previewId']}"
        self.assertEqual(self.client.get(path).status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "other@example.test"}).status_code, 200)
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertFalse(self.writes())


class RequestCenterRaceTests(unittest.IsolatedAsyncioTestCase):
    """비동기 재조회·발송 대기 동안 중복 확인과 기준 전환 경계를 검증한다."""

    async def test_concurrent_execute_claims_single_command_before_upstream_wait(self) -> None:
        """첫 발송 응답 대기 중 두 번째 확인이 원 서버에 도달하지 않게 한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 중복 발송. Side Effects: 합성 HTTP와 메모리 이벤트만.
        """
        business = RequestCenterBusiness()
        entered, release = asyncio.Event(), asyncio.Event()

        async def respond(request: httpx.Request) -> httpx.Response:
            """명령 응답만 일시 보류해 동시 최종 확인을 재현한다.

            Args: request 합성 HTTP 요청. Returns: 합성 응답. Raises: 없음. Side Effects: 메모리 이벤트 대기만.
            """
            if request.method == "POST" and request.url.path == "/api/v1/submission-requests":
                entered.set()
                await release.wait()
            return business.respond(request)

        business.transport = httpx.MockTransport(respond)
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=object())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
            await client.post("/api/auth/login", json={"email": "planner@example.test"})
            scope = {"year": 2026, "masterId": "1"}
            await client.get("/api/workflow/requests", params=scope)
            response = await client.post("/api/workflow/requests/preview", json={**scope, "type": "MONTHLY_ACTUAL", "month": 12,
                "organizationIds": ["20"], "dueAt": "2099-01-01T00:00:00Z", "message": "제출 요청"})
            self.assertEqual(response.status_code, 200, response.text)
            path = f"/api/workflow/requests/actions/{response.json()['previewId']}/execute"
            first = asyncio.create_task(client.post(path, json={"confirm": True}))
            await asyncio.wait_for(entered.wait(), timeout=3)
            try:
                second = await client.post(path, json={"confirm": True})
                self.assertEqual(second.status_code, 409, second.text)
            finally:
                release.set()
            self.assertEqual((await first).status_code, 200)
            self.assertEqual(len([call for call in business.calls if call["method"] == "POST"]), 1)

    async def test_late_preview_cannot_restore_old_request_center_basis(self) -> None:
        """이전 기준의 늦은 목록 응답이 새 요청 허브 기준을 되돌리지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기준 역전·발송. Side Effects: 합성 HTTP만.
        """
        business = RequestCenterBusiness()
        entered, release = asyncio.Event(), asyncio.Event()
        hold = False

        async def respond(request: httpx.Request) -> httpx.Response:
            """미리보기 첫 목록 조회를 보류하고 새 기준 조회를 통과시킨다.

            Args: request 합성 요청. Returns: 합성 응답. Raises: 없음. Side Effects: 메모리 이벤트만.
            """
            nonlocal hold
            if hold and request.url.path == "/api/v1/submission-requests":
                hold = False
                entered.set()
                await release.wait()
            return business.respond(request)

        business.transport = httpx.MockTransport(respond)
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=object())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
            await client.post("/api/auth/login", json={"email": "planner@example.test"})
            scope = {"year": 2026, "masterId": "1"}
            await client.get("/api/workflow/requests", params=scope)
            hold = True
            first = asyncio.create_task(client.post("/api/workflow/requests/preview", json={**scope,
                "type": "MONTHLY_ACTUAL", "month": 12, "organizationIds": ["20"], "dueAt": "2099-01-01T00:00:00Z"}))
            await asyncio.wait_for(entered.wait(), timeout=3)
            try:
                newer = await client.get("/api/workflow/requests", params={**scope, "masterId": "2"})
                self.assertEqual(newer.status_code, 200, newer.text)
            finally:
                release.set()
            self.assertEqual((await first).status_code, 409)
            session = next(iter(app.state.sessions.values()))
            self.assertEqual(session["requestCenterBasis"], (2026, "2"))
            self.assertFalse(session.get("submissionRequestActions"))
            self.assertFalse([call for call in business.calls if call["method"] == "POST"])
