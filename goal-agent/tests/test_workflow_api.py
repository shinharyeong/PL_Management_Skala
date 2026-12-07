"""후속 업무의 실제 HTTP 계약과 세션 경계를 외부 쓰기 없이 검증한다."""
from dataclasses import replace
import asyncio
from datetime import datetime, timedelta, timezone
import json
import unittest

import httpx
from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from goal_agent.business import BusinessError
from goal_agent.workflow import WorkflowClient
from test_app import MockBusiness


class WorkflowBusiness(MockBusiness):
    """원 서버 계약에 맞는 제출 요청·검토 항목을 메모리에서 제공한다."""

    def __init__(self) -> None:
        """상태 전이와 실패를 확인할 합성 응답을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 생성만.
        """
        super().__init__()
        self.workflow_calls = []
        self.submission_id = "90"
        self.submission_status = "PENDING"
        self.submission_token = "submission-state-v1"
        self.item_token = "item-state-v1"
        self.period = "2026.11"
        self.unavailable = False
        self.write_error = None
        self.bad_success = False
        self.tracking_details = {}
        self.submission_extra = {}
        self.has_submission = True
        self.item_tab = "NEEDS_REVIEW"
        self.request_month = 11
        self.request_year = 2026
        self.request_type = "MONTHLY_ACTUAL"
        self.managers = [{"id": "8", "name": "조직 담당자", "email": "owner@example.test"}]
        self.response_override = None
        self.organization_id = "20"

    def respond(self, request: httpx.Request) -> httpx.Response:
        """제출 업무 요청을 기록하고 실제 서비스와 같은 합성 JSON을 돌려준다.

        Args: request 메모리 HTTP 요청.
        Returns: 합성 JSON 응답.
        Raises: httpx.ReadTimeout 설정된 실행 응답 유실.
        Side Effects: 메모리 호출 기록만; 네트워크·업무 데이터 변경 없음.
        """
        path = request.url.path
        if path == "/api/v1/masters":
            data = super().respond(request).json()
            data["items"].append({**data["items"][0], "id": "2", "month": 10, "label": "master_ver10.01"})
            return httpx.Response(200, json=data)
        if not any(path.startswith("/api/v1/" + prefix) for prefix in ("submission-requests", "submissions", "review-items")):
            return super().respond(request)
        body = json.loads(request.content) if request.content else None
        self.workflow_calls.append({"path": path, "method": request.method, "body": body,
                                    "key": request.headers.get("idempotency-key"), "params": dict(request.url.params)})
        if self.unavailable:
            return httpx.Response(404)
        if request.method == "POST":
            if self.write_error == "timeout":
                raise httpx.ReadTimeout("합성 응답 유실", request=request)
            if self.write_error:
                return httpx.Response(self.write_error)
            if self.bad_success:
                return httpx.Response(200, json={})
            if self.response_override is not None:
                return httpx.Response(200, json=self.response_override)
            if path == "/api/v1/review-items/actions":
                tab = {"REQUEST_EXPLANATION": "IN_PROGRESS", "SELECT": "SELECTED", "APPROVE": "ACCEPTED", "EXCLUDE": "ACCEPTED"}[body["action"]]
                return httpx.Response(200, json={"items": [{"reviewItemId": item["reviewItemId"], "tab": tab, "stateToken": "after"} for item in body["items"]], "tabCounts": {}})
            if path == "/api/v1/review-items/701/decisions":
                latest = self.tracking_details["701"]["explanations"][-1]
                again = body["verdict"] == "REQUEST_AGAIN"
                return httpx.Response(200, json={"explanation": {**latest, "id": "900" if again else latest["id"],
                    "round": latest["round"] + (1 if again else 0), "verdict": "PENDING" if again else "ACCEPTED"},
                    "tab": "IN_PROGRESS" if again else "ACCEPTED", "stateToken": "after"})
            return httpx.Response(200, json={"submission": {"id": self.submission_id, "status": "APPROVED" if body.get("decision") == "APPROVE" else "REJECTED"}})
        request_row = {"id": "40", "type": self.request_type, "year": self.request_year, "month": self.request_month, "title": "11월 실적",
                       "requestedAt": "2026-11-20T09:00:00+09:00", "dueAt": "2026-12-10T18:00:00+09:00"}
        if path == "/api/v1/submission-requests":
            return httpx.Response(200, json={"items": [request_row, {**request_row, "id": "39", "month": 10}], "nextCursor": None})
        if path == "/api/v1/submission-requests/40":
            return httpx.Response(200, json={"request": request_row, "targets": [{"organization": {"id": self.organization_id,
                "name": "업무 대상 조직", "code": "TARGET", "managers": self.managers}, "selected": True,
                "latestSubmission": {"id": self.submission_id, "status": self.submission_status} if self.has_submission else None}]})
        if path == "/api/v1/submissions/" + self.submission_id:
            return httpx.Response(200, json={"id": self.submission_id, "status": self.submission_status, "label": "media_ver11.02",
                "requestId": "40", "requestTitle": "11월 실적", "period": self.period, "kind": self.request_type,
                "organization": {"id": self.organization_id}, "stateToken": self.submission_token, **self.submission_extra})
        if path.startswith("/api/v1/review-items/") and path.rsplit("/", 1)[-1] in self.tracking_details:
            return httpx.Response(200, json=self.tracking_details[path.rsplit("/", 1)[-1]])
        if path == "/api/v1/review-items":
            row = {"name": "인건비", "reviewItemId": "701", "scenario": "ACTUAL", "month": self.request_month, "tab": self.item_tab,
                   "stateToken": self.item_token, "plan": "100", "actual": "140", "diff": "40", "children": []}
            return httpx.Response(200, json={"submission": {"id": self.submission_id, "status": self.submission_status}, "tree": [
                {"name": "비용", "children": [row, {**row, "reviewItemId": "702", "tab": "ACCEPTED"},
                    {**row, "reviewItemId": "703", "month": 10}, {**row, "reviewItemId": "704", "scenario": "ESTIMATE"}]}]})
        return httpx.Response(404)


class WorkflowApiTests(unittest.TestCase):
    """화면에서 여는 조회·미리보기·명시적 실행의 업무 안전 경계를 확인한다."""

    def setUp(self) -> None:
        """인증된 합성 앱과 기본 소명 요청을 준비한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 로그인 실패. Side Effects: 메모리 앱 시작만.
        """
        self.business = WorkflowBusiness()
        self.app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=self.business, provider=object())
        self.client = TestClient(self.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
        self.scope = {"year": 2026, "masterId": "1", "organizationId": "20"}
        self.payload = {**self.scope, "action": "REQUEST_EXPLANATION", "submissionId": "90", "reviewItemIds": ["701"],
                        "message": "인건비 증가 사유와 근거를 회신해 주세요.", "dueAt": "2099-01-01T23:59:59+09:00"}

    def context(self, **changes) -> dict:
        """선택 기준의 후속 업무를 조회한다.

        Args: changes 조회 조건 변경. Returns: 응답 JSON. Raises: AssertionError 조회 실패. Side Effects: 합성 GET만.
        """
        response = self.client.get("/api/workflow/context", params={**self.scope, **changes})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def preview(self, **changes) -> dict:
        """조회 후 확인 가능한 미리보기를 준비한다.

        Args: changes 명령 변경. Returns: 미리보기 JSON. Raises: AssertionError 검토 실패. Side Effects: 세션 메모리만.
        """
        self.context()
        response = self.client.post("/api/workflow/actions/preview", json={**self.payload, **changes})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def writes(self) -> list:
        """기록된 합성 쓰기 요청만 반환한다.

        Args: 없음. Returns: 요청 목록. Raises: 없음. Side Effects: 없음.
        """
        return [row for row in self.business.workflow_calls if row["method"] == "POST"]

    def pending_explanation(self) -> None:
        """판단 대기 중인 최신 소명 회신을 같은 항목·월·상태에 연결한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 합성 메모리만 갱신.
        """
        self.business.item_tab = "RE_REVIEW"
        self.business.tracking_details["701"] = {"id": "701", "month": 11, "scenario": "ACTUAL",
            "stateToken": self.business.item_token, "explanations": [{"id": "800", "round": 1, "verdict": "PENDING",
            "requestedAt": "2026-12-01T00:00:00Z", "answeredAt": "2026-12-02T00:00:00Z", "answer": "채용 증원 근거입니다."}]}

    def test_allowed_actions_use_submission_state_item_tab_and_verified_reply(self) -> None:
        """상태와 회신 원문을 검증한 경우에만 해당 업무를 열고 담당자·기한을 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 권한 안내. Side Effects: 합성 GET만.
        """
        self.business.submission_extra["submittedAt"] = "2026-12-01T00:00:00Z"
        context = self.context()
        submission = context["submissions"][0]
        self.assertEqual(context["organization"]["managers"], self.business.managers)
        self.assertEqual(submission["submittedAt"], "2026-12-01T00:00:00Z")
        self.assertEqual(submission["dueAt"], context["requests"][0]["dueAt"])
        self.assertIn("APPROVE_SUBMISSION", submission["allowedActions"])
        self.assertIn("SELECT_REVIEW_ITEMS", submission["reviewItems"][0]["allowedActions"])
        self.assertNotIn("ACCEPT_EXPLANATION", submission["reviewItems"][0]["allowedActions"])
        self.assertEqual(submission["reviewItems"][1]["allowedActions"], [])
        self.pending_explanation()
        item = self.context()["submissions"][0]["reviewItems"][0]
        self.assertEqual(item["allowedActions"], ["ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN"])
        self.assertEqual(item["latestExplanationId"], "800")
        self.assertEqual(item["latestExplanation"]["answer"], "채용 증원 근거입니다.")
        self.business.tracking_details.clear()
        item = self.context()["submissions"][0]["reviewItems"][0]
        self.assertNotIn("ACCEPT_EXPLANATION", item["allowedActions"])
        self.assertIn("원문을 확인하지 못", item["actionUnavailableReasons"]["ACCEPT_EXPLANATION"])
        self.assertFalse(self.writes())

    def test_item_selection_and_approval_send_exact_platform_actions(self) -> None:
        """선정과 두 승인 동작을 토큰을 붙인 원 서버 명령으로 한 번만 실행한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 계약 불일치. Side Effects: 합성 POST만.
        """
        for action, upstream in (("SELECT_REVIEW_ITEMS", "SELECT"), ("APPROVE_REVIEW_ITEMS", "APPROVE"), ("EXCLUDE_REVIEW_ITEMS", "EXCLUDE")):
            with self.subTest(action=action):
                preview = self.preview(action=action, message=None, dueAt=None, comment="검토했습니다.")
                before = len(self.writes())
                path = f"/api/workflow/actions/{preview['previewId']}/execute"
                response = self.client.post(path, json={"confirm": True})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(self.client.post(path, json={"confirm": True}).json(), response.json())
                self.assertEqual(len(self.writes()), before + 1)
                self.assertEqual(self.writes()[-1]["body"], {"action": upstream, "note": "검토했습니다.",
                    "items": [{"reviewItemId": "701", "expectedStateToken": "item-state-v1"}]})
                if action != "SELECT_REVIEW_ITEMS":
                    self.assertIn("삭제나 검토 대상 제외가 아닙니다", preview["effect"])

    def test_explanation_accept_and_request_again_verify_current_round(self) -> None:
        """검증한 회신 한 건을 수락하거나 사유를 붙여 새 회차로 보완 요청한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 원문·판단 오류. Side Effects: 합성 POST만.
        """
        self.pending_explanation()
        for action, verdict in (("ACCEPT_EXPLANATION", "ACCEPT"), ("REQUEST_EXPLANATION_AGAIN", "REQUEST_AGAIN")):
            with self.subTest(action=action):
                preview = self.preview(action=action, message=None, dueAt=None, comment="추가 근거 확인")
                self.assertEqual(preview["explanation"]["id"], "800")
                response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(self.writes()[-1]["path"], "/api/v1/review-items/701/decisions")
                self.assertEqual(self.writes()[-1]["body"], {"verdict": verdict, "note": "추가 근거 확인", "expectedStateToken": "item-state-v1"})

    def test_submission_approval_and_rejection_alias_keep_effect_and_tokens(self) -> None:
        """제출본 승인 반영 한계를 미리 알리고 승인·재제출 별칭의 정확한 명령을 보낸다.

        Args: 없음. Returns: 없음. Raises: AssertionError 상태 전이 오류. Side Effects: 합성 POST만.
        """
        for action, decision in (("APPROVE_SUBMISSION", "APPROVE"), ("REJECT_SUBMISSION", "REJECT")):
            with self.subTest(action=action):
                preview = self.preview(action=action, reviewItemIds=[], message=None, dueAt=None, comment="검토 결과")
                if decision == "APPROVE":
                    self.assertIn("미검토 항목이 남아 있어도", preview["effect"])
                    self.assertIn("새 확정본", preview["effect"])
                response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(self.writes()[-1]["body"], {"decision": decision, "comment": "검토 결과",
                    "rejectedReviewItemIds": [], "expectedStateToken": "submission-state-v1"})

    def test_action_input_mismatch_and_unverified_explanations_never_write(self) -> None:
        """상태에 맞지 않는 선택·빈 보완 사유·잘못된 기한은 실행 명령이 되지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 검증 우회. Side Effects: 합성 GET만.
        """
        self.context()
        invalid = [
            {"action": "APPROVE_SUBMISSION", "reviewItemIds": ["701"]},
            {"action": "APPROVE_REVIEW_ITEMS", "reviewItemIds": ["702"]},
            {"action": "SELECT_REVIEW_ITEMS", "reviewItemIds": []},
            {"action": "ACCEPT_EXPLANATION", "reviewItemIds": ["701"]},
        ]
        for change in invalid:
            response = self.client.post("/api/workflow/actions/preview", json={**self.payload, "message": None, "dueAt": None, **change})
            self.assertIn(response.status_code, (409, 422), response.text)
        self.pending_explanation()
        for change in ({"comment": ""}, {"comment": "보완", "dueAt": "2020-01-01T00:00:00Z"}):
            response = self.client.post("/api/workflow/actions/preview", json={**self.payload,
                "action": "REQUEST_EXPLANATION_AGAIN", "message": None, "dueAt": None, **change})
            self.assertEqual(response.status_code, 422, response.text)
        self.assertFalse(self.writes())

    def test_changed_reply_and_wrong_success_round_block_completion(self) -> None:
        """미리보기 후 회신 변경은 발송 전에 막고 다른 회차 성공은 완료로 표시하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 완료. Side Effects: 합성 POST만.
        """
        self.pending_explanation()
        preview = self.preview(action="ACCEPT_EXPLANATION", message=None, dueAt=None)
        self.business.tracking_details["701"]["explanations"][0]["answer"] = "변경된 원문"
        response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 409, response.text)
        self.assertFalse(self.writes())
        preview = self.preview(action="REQUEST_EXPLANATION_AGAIN", message=None, dueAt=None, comment="보완")
        self.business.response_override = {"explanation": {"id": "800", "round": 1, "verdict": "ACCEPTED"}, "tab": "ACCEPTED", "stateToken": "new"}
        path = f"/api/workflow/actions/{preview['previewId']}/execute"
        response = self.client.post(path, json={"confirm": True})
        self.assertNotEqual(response.status_code, 200)
        self.assertEqual(self.client.get(path.removesuffix("/execute")).json()["status"], "UNKNOWN")
        self.client.post(path, json={"confirm": True})
        self.assertEqual(len(self.writes()), 1)

    def test_explicit_previous_month_request_preserves_financial_basis_and_uses_request_period(self) -> None:
        """확정 손익은 유지하고 선택한 이전 월 요청의 제출본·항목·토큰만 처리한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 기간 혼합. Side Effects: 합성 POST만.
        """
        self.business.request_month = 10
        self.business.period = "2026.10"
        context = self.context(requestId="40")
        self.assertEqual(context["basis"]["month"], 11)
        self.assertEqual(context["requestId"], "40")
        self.assertEqual(context["period"], "2026.10")
        self.assertTrue(all(item["month"] == 10 for item in context["submissions"][0]["reviewItems"]))
        self.assertEqual(context["submissions"][0]["tracking"]["scope"]["month"], 10)
        response = self.client.post("/api/workflow/actions/preview", json={**self.payload, "requestId": "40"})
        self.assertEqual(response.status_code, 200, response.text)
        preview = response.json()
        self.assertEqual(preview["submission"]["period"], "2026.10")
        response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(self.writes()), 1)

    def test_annual_request_supports_submission_decisions_without_monthly_review_tree(self) -> None:
        """연간 요청은 연도 제출본을 검증하고 월간 항목을 섞지 않고 승인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 연간 범위 오류. Side Effects: 합성 POST만.
        """
        self.business.request_type = "ANNUAL_PLAN"
        self.business.request_month = None
        self.business.period = "2026"
        context = self.context(requestId="40")
        self.assertEqual(context["status"], "READY")
        self.assertEqual(context["requestType"], "ANNUAL_PLAN")
        self.assertEqual(context["period"], "2026")
        row = context["submissions"][0]
        self.assertEqual(row["reviewItems"], [])
        self.assertEqual(row["tracking"]["detailStatus"], "NOT_SUPPORTED")
        self.assertEqual(row["allowedActions"], ["APPROVE_SUBMISSION", "REJECT_SUBMISSION", "REQUEST_RESUBMISSION"])
        self.assertFalse(any(call["path"] == "/api/v1/review-items" for call in self.business.workflow_calls))
        response = self.client.post("/api/workflow/actions/preview", json={**self.payload, "requestId": "40",
            "action": "APPROVE_SUBMISSION", "reviewItemIds": [], "message": None, "dueAt": None})
        self.assertEqual(response.status_code, 200, response.text)
        preview = response.json()
        self.assertEqual(preview["requestType"], "ANNUAL_PLAN")
        self.assertEqual(preview["reviewCoverage"], "NOT_SUPPORTED")
        response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 200, response.text)

    def test_request_selection_change_and_wrong_year_block_commands(self) -> None:
        """명시 요청 선택을 해제하거나 다른 연도 요청이면 이전 미리보기를 보내지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 요청 범위 우회. Side Effects: 합성 GET만.
        """
        self.context(requestId="40")
        response = self.client.post("/api/workflow/actions/preview", json={**self.payload, "requestId": "40"})
        self.assertEqual(response.status_code, 200, response.text)
        self.context()
        response = self.client.post(f"/api/workflow/actions/{response.json()['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 409, response.text)
        self.business.request_year = 2025
        self.assertEqual(self.context(requestId="40")["status"], "UNAVAILABLE")
        self.assertFalse(self.writes())

    def test_explicit_request_can_review_new_target_outside_confirmed_basis(self) -> None:
        """과거 확정 손익에 없는 새 조직도 같은 연도 요청의 실제 대상이면 검토한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조직 범위 오류. Side Effects: 합성 GET만.
        """
        self.business.organization_id = "99"
        context = self.context(requestId="40", organizationId="99")
        self.assertEqual(context["status"], "READY")
        self.assertEqual(context["organization"]["id"], "99")
        self.assertEqual(context["organizationSource"], "REQUEST_TARGET")
        self.assertEqual(context["basis"]["id"], "1")
        self.assertEqual(context["submissions"][0]["tracking"]["scope"]["organizationId"], "99")
        invalid = self.client.get("/api/workflow/context", params={**self.scope, "organizationId": "99"})
        self.assertEqual(invalid.status_code, 400, invalid.text)
        missing = self.client.get("/api/workflow/context", params={**self.scope, "requestId": "40", "organizationId": "98"})
        self.assertEqual(missing.status_code, 400, missing.text)
        self.assertFalse(self.writes())

    def test_reply_decisions_remain_available_after_history_lookup_limit(self) -> None:
        """앞선 일반 이력이 16개여도 뒤의 회신 대기 판단은 실제 원문을 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 판단 항목 누락. Side Effects: 합성 GET만.
        """
        rows = [{"id": str(900 + index), "label": "합성 이력", "tab": "IN_PROGRESS"} for index in range(18)]
        rows.append({"id": "701", "label": "판단할 회신", "tab": "RE_REVIEW"})
        self.pending_explanation()
        workflow = WorkflowClient(self.business("https://business.example.test", token="synthetic"))
        tracking = asyncio.run(workflow.tracking_items(rows, 11, {"701": self.business.item_token}))
        self.assertEqual(tracking[-1]["status"], "REPLY_RECEIVED")
        self.assertEqual(tracking[-1]["rounds"][0]["id"], "800")
        self.assertEqual([row["status"] for row in tracking[16:18]], ["NOT_LOADED", "NOT_LOADED"])
        self.assertFalse(self.writes())

    def test_workflow_write_allowlist_requires_supported_operation_and_idempotency(self) -> None:
        """확인된 업무 경로도 중복 방지 키가 없거나 미지원 동작이면 호출하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 허용 목록 우회. Side Effects: 없음.
        """
        workflow = WorkflowClient(self.business("https://business.example.test", token="synthetic"))
        for path, body, key in (("/review-items/701/decisions", {"verdict": "DELETE"}, "key"),
                                ("/submissions/90/decisions", {"decision": "APPROVE"}, None),
                                ("/submission-requests", {"type": "ANNUAL_PLAN"}, None),
                                ("/submission-requests/40/targets", {"organizationIds": ["20"]}, None),
                                ("/users/1", {"action": "APPROVE"}, "key")):
            with self.subTest(path=path, key=key), self.assertRaises(BusinessError):
                asyncio.run(workflow.request("POST", path, body=body, idempotency_key=key))
        self.assertFalse(self.business.workflow_calls)

    def test_context_separates_confirmed_basis_and_current_pending_submission(self) -> None:
        """확정본과 최신 제출본을 구별하고 기준월 실적만 선택 가능하게 한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위 오류. Side Effects: 합성 GET만.
        """
        data = self.context()
        self.assertEqual(data["status"], "READY")
        self.assertEqual(data["basis"]["id"], "1")
        submission = data["submissions"][0]
        self.assertEqual(submission["id"], "90")
        self.assertEqual([row["id"] for row in submission["reviewItems"]], ["701", "702"])
        self.assertTrue(submission["reviewItems"][0]["canRequestExplanation"])
        self.assertFalse(submission["reviewItems"][1]["canRequestExplanation"])
        self.assertNotIn("stateToken", json.dumps(data))
        self.assertFalse(self.writes())

    def test_explicit_explanation_execution_is_immutable_and_idempotent(self) -> None:
        """미리보기는 발송하지 않고 확인한 본문과 상태 토큰만 한 번 전송한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 명령·중복 오류. Side Effects: 합성 POST 기록만.
        """
        preview = self.preview()
        self.assertFalse(self.writes())
        path = "/api/workflow/actions/" + preview["previewId"] + "/execute"
        self.assertEqual(self.client.post(path, json={"confirm": False}).status_code, 422)
        self.assertEqual(self.client.post(path, json={"confirm": True, "message": "변조"}).status_code, 422)
        response = self.client.post(path, json={"confirm": True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.post(path, json={"confirm": True}).json(), response.json())
        self.assertEqual(len(self.writes()), 1)
        command = self.writes()[0]
        self.assertTrue(command["key"].startswith("goal-"))
        self.assertEqual(command["body"]["items"], [{"reviewItemId": "701", "expectedStateToken": "item-state-v1"}])
        self.assertEqual(command["body"]["message"], self.payload["message"])
        status = self.client.get(path.removesuffix("/execute")).json()
        self.assertEqual(status["status"], "COMPLETED")
        self.assertEqual(status["result"], response.json())

    def test_resubmission_uses_same_pending_submission_and_reason(self) -> None:
        """재제출 명령은 현재 대기 제출본과 검토한 사유만 보낸다.

        Args: 없음. Returns: 없음. Raises: AssertionError 대상 오류. Side Effects: 합성 POST만.
        """
        preview = self.preview(action="REQUEST_RESUBMISSION", message=None, dueAt=None, comment="인건비 산식을 수정해 주세요.")
        response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.writes()[0]["path"], "/api/v1/submissions/90/decisions")
        self.assertEqual(self.writes()[0]["body"], {"decision": "REJECT", "comment": "인건비 산식을 수정해 주세요.",
            "rejectedReviewItemIds": ["701"], "expectedStateToken": "submission-state-v1"})

    def test_changed_item_submission_and_latest_version_are_rejected(self) -> None:
        """미리보기 후 항목·제출본 토큰 또는 최신 제출본 변경 시 보내지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 낡은 상태 실행. Side Effects: 합성 GET만.
        """
        for field, changed in (("item_token", "v2"), ("submission_token", "v2"), ("submission_id", "91")):
            with self.subTest(field=field):
                original = getattr(self.business, field)
                preview = self.preview()
                setattr(self.business, field, changed)
                response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
                self.assertEqual(response.status_code, 409, response.text)
                setattr(self.business, field, original)
        self.assertFalse(self.writes())

    def test_approved_snapshot_and_no_pending_are_not_requestable(self) -> None:
        """승인된 최신 제출본은 상태만 보여 주고 재제출 대상으로 쓰지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 승인본 변형. Side Effects: 합성 GET만.
        """
        self.business.submission_status = "APPROVED"
        context = self.context()
        self.assertEqual(context["status"], "NO_PENDING")
        self.assertFalse(context["submissions"][0]["canRequestResubmission"])
        self.assertEqual(self.client.post("/api/workflow/actions/preview", json=self.payload).status_code, 409)
        self.assertFalse(self.writes())

    def test_accepted_explanation_other_month_and_duplicates_cannot_be_requested(self) -> None:
        """수락 소명과 다른 월 항목, 중복 항목의 소명 요청을 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 대상 오류. Side Effects: 합성 GET만.
        """
        self.context()
        for identifiers, expected in ((["702"], 409), (["703"], 422), (["701", "701"], 422), ([], 409)):
            response = self.client.post("/api/workflow/actions/preview", json={**self.payload, "reviewItemIds": identifiers})
            self.assertEqual(response.status_code, expected, response.text)
        self.assertFalse(self.writes())

    def test_exec_role_change_is_checked_without_auth_cache(self) -> None:
        """30초 인증 캐시가 남아 있어도 경영진으로 바뀌면 실행을 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 권한 우회. Side Effects: 합성 GET만.
        """
        preview = self.preview()
        self.business.planner_role = "EXECUTIVE"
        response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 403, response.text)
        self.assertFalse(self.writes())
        calls = len(self.business.workflow_calls)
        self.assertEqual(self.context()["status"], "READ_ONLY")
        self.assertEqual(calls, len(self.business.workflow_calls))

    def test_scope_change_invalidates_preview(self) -> None:
        """다른 조직을 연 뒤 이전 미리보기를 보낼 수 없다.

        Args: 없음. Returns: 없음. Raises: AssertionError 선택 범위 오류. Side Effects: 합성 GET만.
        """
        preview = self.preview()
        self.context(organizationId="30")
        response = self.client.post(f"/api/workflow/actions/{preview['previewId']}/execute", json={"confirm": True})
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(response.json()["detail"]["code"], "WORKFLOW_SCOPE_CHANGED")
        self.assertFalse(self.writes())

    def test_period_mismatch_and_unsupported_server_are_unavailable(self) -> None:
        """기간 불일치나 미지원 API를 빈 대기 목록으로 오인하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 상태 오표시. Side Effects: 합성 GET만.
        """
        self.business.period = "2026.10"
        self.assertEqual(self.context()["status"], "UNAVAILABLE")
        self.business.period = "2026.11"
        self.business.unavailable = True
        self.assertEqual(self.context()["status"], "UNAVAILABLE")

    def test_invalid_due_and_empty_messages_are_rejected_before_write(self) -> None:
        """지난 기한·시간대 없는 기한·빈 내용을 보내지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 입력 오류. Side Effects: 합성 GET만.
        """
        self.context()
        for change in ({"dueAt": "2020-01-01T00:00:00Z"}, {"dueAt": "2099-01-01"}, {"message": "  "}, {"dueAt": "n/a"}):
            response = self.client.post("/api/workflow/actions/preview", json={**self.payload, **change})
            self.assertEqual(response.status_code, 422, response.text)
        self.assertFalse(self.writes())

    def test_uncertain_result_is_terminal_and_state_check_does_not_resend(self) -> None:
        """응답 유실과 성공 계약 불일치 때 완료로 표시하거나 재전송하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 중복 처리. Side Effects: 합성 POST 기록만.
        """
        for timeout in (True, False):
            with self.subTest(timeout=timeout):
                preview = self.preview()
                self.business.write_error = "timeout" if timeout else None
                self.business.bad_success = not timeout
                path = f"/api/workflow/actions/{preview['previewId']}"
                before = len(self.writes())
                response = self.client.post(path + "/execute", json={"confirm": True})
                self.assertEqual(response.status_code, 502, response.text)
                self.assertEqual(response.json()["detail"]["code"], "ACTION_OUTCOME_UNKNOWN")
                self.assertEqual(self.client.get(path).json()["status"], "UNKNOWN")
                self.assertEqual(self.client.post(path + "/execute", json={"confirm": True}).status_code, 409)
                self.assertEqual(len(self.writes()), before + 1)
                self.business.write_error = None
                self.business.bad_success = False

    def test_known_upstream_conflict_stops_execution(self) -> None:
        """재조회 이후 경쟁 갱신도 원 서버 상태 검증에서 거부된다.

        Args: 없음. Returns: 없음. Raises: AssertionError 충돌 오처리. Side Effects: 합성 POST만.
        """
        preview = self.preview()
        self.business.write_error = 409
        path = f"/api/workflow/actions/{preview['previewId']}"
        self.assertEqual(self.client.post(path + "/execute", json={"confirm": True}).status_code, 409)
        self.assertEqual(self.client.get(path).json()["status"], "INVALIDATED")

    def test_preview_ownership_expiration_and_duplicate_fingerprint(self) -> None:
        """미리보기는 세션에 종속되고 만료되며 같은 상태 명령은 같은 중복 방지 키를 쓴다.

        Args: 없음. Returns: 없음. Raises: AssertionError 소유권·만료·키 오류. Side Effects: 메모리 인증·조회만.
        """
        first, second = self.preview(), self.preview()
        session = next(iter(self.app.state.sessions.values()))
        records = session["workflowActions"]
        self.assertEqual(records[first["previewId"]]["prepared"].idempotency_key, records[second["previewId"]]["prepared"].idempotency_key)
        record = records[first["previewId"]]
        record["prepared"] = replace(record["prepared"], expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))
        self.assertEqual(self.client.post(f"/api/workflow/actions/{first['previewId']}/execute", json={"confirm": True}).status_code, 409)
        self.client.cookies.clear()
        self.assertEqual(self.client.get(f"/api/workflow/actions/{second['previewId']}").status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "other@example.test"}).status_code, 200)
        self.assertEqual(self.client.get(f"/api/workflow/actions/{second['previewId']}").status_code, 404)
        self.assertFalse(self.writes())


    def test_approved_submission_keeps_actual_history_and_unverified_reflection(self) -> None:
        """수락 후에도 실제 제출·검토 이력을 조회하고 확정 손익 반영을 따로 남긴다.

        Args: 없음. Returns: 없음. Raises: AssertionError 이력·범위 오류. Side Effects: 합성 GET만.
        """
        self.business.submission_status = "APPROVED"
        self.business.submission_extra = {"submittedAt": "2026-12-01T10:00:00+09:00", "reviewedAt": "2026-12-03T14:30:00+09:00",
            "approvedItemCount": 2, "replyMessage": "추가 근거를 반영했습니다.", "history": [
                {"event": "SUBMITTED", "at": "2026-12-01T10:00:00+09:00", "label": "최초 제출"},
                {"event": "APPROVED", "at": "2026-12-03T14:30:00+09:00", "label": "제출본 수락"}],
            "explanations": [{"reviewItemId": "701", "item": "인건비", "month": 11, "scenario": "ACTUAL", "answer": "신규 채용"},
                             {"reviewItemId": "703", "item": "다른 월", "month": 10, "scenario": "ACTUAL", "answer": "연결 금지"}]}
        context = self.context()
        row = context["submissions"][0]
        tracking = row["tracking"]
        self.assertEqual(context["status"], "NO_PENDING")
        self.assertFalse(row["canRequestResubmission"])
        self.assertTrue(all(not item["canRequestExplanation"] for item in row["reviewItems"]))
        self.assertEqual([stage["status"] for stage in tracking["stages"]], ["DONE", "DONE", "DONE", "UNVERIFIED"])
        self.assertEqual([event["event"] for event in tracking["events"]], ["REQUESTED", "SUBMITTED", "APPROVED"])
        self.assertEqual(tracking["reflection"]["status"], "UNVERIFIED")
        self.assertEqual(tracking["scope"]["masterId"], "1")
        self.assertEqual(tracking["approvedItemCount"], 2)
        self.assertEqual(len(tracking["writtenExplanations"]), 1)
        self.assertFalse(self.writes())

    def test_explanation_tracking_distinguishes_waiting_reply_received_and_accepted(self) -> None:
        """소명 요청·회신·수락 상태는 같은 항목의 실제 마지막 회차로 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 단계 오류. Side Effects: 합성 GET만.
        """
        self.business.item_tab = "IN_PROGRESS"
        round_one = {"id": "800", "round": 1, "verdict": "PENDING", "requestedAt": "2026-12-01T00:00:00Z",
                     "dueAt": "2026-12-10T00:00:00Z", "requestNote": "채용 근거 확인", "answeredAt": None, "answer": None}
        detail = {"id": "701", "month": 11, "scenario": "ACTUAL", "stateToken": self.business.item_token, "explanations": [round_one]}
        self.business.tracking_details["701"] = detail
        for expected, changes in [("WAITING_REPLY", {}), ("REPLY_RECEIVED", {"answeredAt": "2026-12-02T00:00:00Z", "answer": "채용 근거"}),
                                  ("ACCEPTED", {"verdict": "ACCEPTED", "reviewNote": "근거 확인"}), ("RE_REQUESTED", {"verdict": "REJECTED"})]:
            round_one.update(changes)
            item = self.context()["submissions"][0]["tracking"]["items"][0]
            self.assertEqual(item["status"], expected)
            self.assertEqual(item["rounds"][0]["id"], "800")
        self.assertFalse(self.writes())

    def test_tracking_rejects_changed_item_month_and_state_token(self) -> None:
        """현재 트리와 상세의 기준월·상태가 달라지면 이전 근거를 섞지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 혼합 근거. Side Effects: 합성 GET만.
        """
        self.business.item_tab = "IN_PROGRESS"
        original = {"id": "701", "month": 11, "scenario": "ACTUAL", "stateToken": self.business.item_token, "explanations": []}
        for change in [{"month": 10}, {"id": "999"}, {"scenario": "ESTIMATE"}, {"stateToken": "newer-state"}]:
            self.business.tracking_details["701"] = {**original, **change}
            context = self.context()
            self.assertEqual(context["status"], "UNAVAILABLE")
            self.assertEqual(context["code"], "WORKFLOW_CHANGED")
            self.assertEqual(context["submissions"], [])
        self.assertFalse(self.writes())

    def test_request_without_submission_remains_waiting_without_fake_receipt(self) -> None:
        """제출본이 아직 없는 실제 요청도 기한과 함께 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 가짜 제출. Side Effects: 합성 GET만.
        """
        self.business.has_submission = False
        context = self.context()
        self.assertEqual(context["status"], "NO_PENDING")
        self.assertEqual(context["submissions"], [])
        self.assertEqual(context["requests"][0]["id"], "40")
        self.assertEqual(context["requests"][0]["dueAt"], "2026-12-10T18:00:00+09:00")
        self.assertFalse(self.writes())

    def test_item_tracking_is_bounded_and_unloaded_items_remain_unknown(self) -> None:
        """상세 읽기를 16개로 제한하고 나머지를 완료나 소명 없음으로 바꾸지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 무제한 조회. Side Effects: 합성 GET만.
        """
        rows = [{"id": str(800 + index), "label": "합성 항목", "tab": "IN_PROGRESS"} for index in range(18)]
        for row in rows:
            self.business.tracking_details[row["id"]] = {"id": row["id"], "month": 11, "scenario": "ACTUAL", "stateToken": "same",
                "explanations": [{"id": str(1000 + int(row["id"])), "round": 2, "verdict": "PENDING", "requestedAt": "2026-12-01T00:00:00Z"}]}
        workflow = WorkflowClient(self.business("https://business.example.test", token="synthetic"))
        items = asyncio.run(workflow.tracking_items(rows, 11, {row["id"]: "same" for row in rows}))
        self.assertEqual([item["reviewItemId"] for item in items], [row["id"] for row in rows])
        self.assertEqual([item["status"] for item in items[:16]], ["WAITING_REPLY"] * 16)
        self.assertEqual([item["status"] for item in items[16:]], ["NOT_LOADED", "NOT_LOADED"])
        self.assertEqual(len([call for call in self.business.workflow_calls if call["path"].startswith("/api/v1/review-items/")]), 16)
        self.assertFalse(self.writes())


class WorkflowConcurrencyTests(unittest.IsolatedAsyncioTestCase):
    """사용자 선택 변경과 중복 클릭이 HTTP 대기와 겹치는 경우를 검증한다."""

    async def test_concurrent_execute_sends_only_once(self) -> None:
        """전송 응답을 기다리는 중 두 번째 실행이 원 서버에 도달하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 중복 전송. Side Effects: 메모리 HTTP만.
        """
        business = WorkflowBusiness()
        entered, release = asyncio.Event(), asyncio.Event()

        async def handler(request: httpx.Request) -> httpx.Response:
            """합성 명령 응답만 잠시 보류한다.

            Args: request HTTP 요청. Returns: 합성 응답. Raises: 없음. Side Effects: 메모리 이벤트 대기.
            """
            if request.method == "POST" and request.url.path == "/api/v1/review-items/actions":
                entered.set()
                await release.wait()
            return business.respond(request)

        business.transport = httpx.MockTransport(handler)
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=object())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://testserver") as client:
            await client.post("/api/auth/login", json={"email": "planner@example.test"})
            scope = {"year": 2026, "masterId": "1", "organizationId": "20"}
            await client.get("/api/workflow/context", params=scope)
            preview = (await client.post("/api/workflow/actions/preview", json={**scope, "action": "REQUEST_EXPLANATION", "submissionId": "90",
                "reviewItemIds": ["701"], "message": "근거 확인", "dueAt": "2099-01-01T00:00:00Z"})).json()
            path = f"/api/workflow/actions/{preview['previewId']}/execute"
            running = asyncio.create_task(client.post(path, json={"confirm": True}))
            await asyncio.wait_for(entered.wait(), 2)
            duplicate = await client.post(path, json={"confirm": True})
            self.assertEqual(duplicate.status_code, 409)
            release.set()
            self.assertEqual((await running).status_code, 200)
            self.assertEqual(len([row for row in business.workflow_calls if row["method"] == "POST"]), 1)

    async def test_late_preview_basis_read_cannot_restore_previous_master(self) -> None:
        """A 미리보기의 늦은 기준 조회가 새로 연 B 화면의 기준을 되돌리지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 선택 되돌림. Side Effects: 메모리 HTTP만.
        """
        business = WorkflowBusiness()
        entered, release = asyncio.Event(), asyncio.Event()
        delay_next_master = False

        async def handler(request: httpx.Request) -> httpx.Response:
            """A 검토 중 첫 기준 조회만 보류해 B 화면 선택과 경합시킨다.

            Args: request HTTP 요청. Returns: 합성 응답. Raises: 없음. Side Effects: 메모리 이벤트 대기.
            """
            nonlocal delay_next_master
            if request.url.path == "/api/v1/masters" and delay_next_master:
                delay_next_master = False
                entered.set()
                await release.wait()
            return business.respond(request)

        business.transport = httpx.MockTransport(handler)
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=object())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://testserver") as client:
            await client.post("/api/auth/login", json={"email": "planner@example.test"})
            scope = {"year": 2026, "masterId": "1", "organizationId": "20"}
            await client.get("/api/workflow/context", params=scope)
            delay_next_master = True
            running = asyncio.create_task(client.post("/api/workflow/actions/preview", json={**scope, "action": "REQUEST_EXPLANATION", "submissionId": "90",
                "reviewItemIds": ["701"], "message": "근거 확인", "dueAt": "2099-01-01T00:00:00Z"}))
            await asyncio.wait_for(entered.wait(), 2)
            await client.get("/api/dashboard", params={"year": 2026, "masterId": "2"})
            release.set()
            response = await running
            self.assertEqual(response.status_code, 409, response.text)
            session = next(iter(app.state.sessions.values()))
            self.assertEqual(session["workflowBasis"], (2026, "2"))
            self.assertFalse(session.get("workflowActions"))
