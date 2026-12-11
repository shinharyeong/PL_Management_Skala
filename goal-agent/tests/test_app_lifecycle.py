"""await 경계의 용량·세션 소유권·실행 종료·보고서 버전을 검증한다."""

import asyncio
from copy import deepcopy
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import httpx

from goal_agent.app import create_app, public_analysis
from goal_agent.business import BusinessError
from goal_agent.config import Config
from goal_agent.graph import Agent as RealAgent


def cancel_before_start(coroutine) -> asyncio.Task:
    """코루틴이 첫 줄을 실행하기 전에 취소된 Task를 만든다.

    Args: coroutine 앱의 실행 코루틴. Returns: 취소 요청된 Task.
    Raises: RuntimeError: 실행 루프 없음. Side Effects: 테스트 루프 작업 생성·즉시 취소.
    """
    task = asyncio.create_task(coroutine)
    task.cancel()
    return task


class ControlledBusiness:
    """외부 호출 없이 인증·전망·보고서 응답을 원하는 await 경계에서 멈추는 대역."""

    def __init__(self) -> None:
        """대기 신호와 정상 응답 상태를 초기화한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 신호 생성.
        """
        self.login_gate, self.snapshot_gate, self.me_gate, self.report_gate = [asyncio.Event() for _ in range(4)]
        for gate in (self.login_gate, self.snapshot_gate, self.me_gate, self.report_gate):
            gate.set()
        self.login_started, self.snapshot_started, self.me_started, self.report_started = [asyncio.Event() for _ in range(4)]
        self.login_calls = self.snapshot_calls = self.report_calls = self.logout_calls = 0
        self.login_role = "EXECUTIVE"
        self.me_user_id = "1"
        self.fail_snapshot = self.fail_logout = False

    def __call__(self, base_url: str, token: str | None = None, access_key: str | None = None):
        """서버 의존성 팩토리 계약을 만족하는 읽기 대역을 반환한다.

        Args: base_url 출처, token 토큰, access_key 접근 키. Returns: 현재 대역.
        Raises: 없음. Side Effects: 없음.
        """
        return self

    async def login(self, email: str, access_key: str | None = None) -> dict:
        """로그인 응답을 지정된 신호까지 지연한다.

        Args: email 계정, access_key 접근 키. Returns: 합성 로그인 응답.
        Raises: CancelledError: 요청 취소. Side Effects: 호출 건수·시작 신호 갱신.
        """
        self.login_calls += 1
        self.login_started.set()
        await self.login_gate.wait()
        return {"token": f"synthetic-{self.login_calls}", "me": {"role": self.login_role, "user": {"id": "1", "name": "기획 담당자"}}}

    async def logout(self) -> None:
        """토큰 정리 실패를 선택적으로 재현한다.

        Args: 없음. Returns: 없음. Raises: BusinessError: 선택한 정리 장애.
        Side Effects: 합성 종료 호출 횟수 증가.
        """
        self.logout_calls += 1
        if self.fail_logout:
            raise BusinessError("UPSTREAM_UNAVAILABLE", "합성 정리 실패", 502)

    async def me(self) -> dict:
        """재검증 대기 중 로그아웃과 사용자 교체를 재현한다.

        Args: 없음. Returns: 합성 사용자. Raises: CancelledError: 요청 취소.
        Side Effects: 시작 신호 갱신.
        """
        self.me_started.set()
        await self.me_gate.wait()
        return {"role": "EXECUTIVE", "user": {"id": self.me_user_id, "name": "기획 담당자"}}

    async def snapshot(self, master_id: str, year: int) -> dict:
        """확정 전망을 반환하거나 지연·조회 실패를 재현한다.

        Args: master_id 확정본, year 연도. Returns: basis·currentProfitWon·pnl.
        Raises: BusinessError: 선택한 조회 장애. Side Effects: 호출 건수·시작 신호 갱신.
        """
        self.snapshot_calls += 1
        self.snapshot_started.set()
        await self.snapshot_gate.wait()
        if self.fail_snapshot:
            raise BusinessError("UPSTREAM_UNAVAILABLE", "합성 전망 실패", 502)
        return {"basis": {"id": master_id, "year": year, "month": 11, "label": "master-11",
                          "capturedAt": "2026-11-30T00:00:00Z"}, "currentProfitWon": "92000000000",
                "pnl": {"kpis": [{"key": "OP", "actual": "92000000000"}]}}

    async def query(self, tool: str, args: dict, basis: dict) -> dict:
        """저장된 보고서 틀 목록의 실제 어댑터 계약을 반환한다.

        Args: tool 도구, args 조회 조건, basis 기준. Returns: 목록 관찰.
        Raises: AssertionError: 예상하지 않은 도구. Side Effects: 보고서 호출 수 증가.
        """
        assert tool == "report_templates"
        self.report_calls += 1
        return {"data": {"items": [{"id": "2", "name": "손익 틀", "version": 3}], "nextCursor": None},
                "source": {"path": "/api/v1/report/templates", "params": args}, "warnings": ["합성 조회 범위"]}

    async def template_preview(self, template_id: str, version: int | None, basis: dict) -> dict:
        """보고서 읽기 응답 대기 중 revision 변경을 재현한다.

        Args: template_id 저장 틀, version 버전, basis 고정 기준. Returns: 미리보기 DTO.
        Raises: CancelledError: 요청 취소. Side Effects: 호출 수·시작 신호 갱신.
        """
        self.report_calls += 1
        self.report_started.set()
        await self.report_gate.wait()
        return {"template": {"id": template_id, "name": "손익 틀", "version": version or 3, "definition": {}},
                "basis": deepcopy(basis), "data": {"dataStatus": "CONFIRMED", "blocks": [], "source": {}},
                "source": {"path": "/api/v1/report/data", "params": {}}, "warnings": []}

    async def template_export(self, template_id: str, version: int | None, basis: dict) -> dict:
        """보고서 내보내기 응답과 신뢰할 수 없는 파일명을 재현한다.

        Args: template_id 저장 틀, version 버전, basis 기준. Returns: 메모리 파일 DTO.
        Raises: CancelledError: 요청 취소. Side Effects: 합성 보고서 조회만 수행.
        """
        preview = await self.template_preview(template_id, version, basis)
        return {"content": b"PK\x03\x04synthetic-workbook", "filename": 'unsafe"\r\nInjected: header.xlsx',
                "mediaType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "basis": preview["basis"], "template": preview["template"], "warnings": []}


class ControlledAgent:
    """실행 시작·초기화 예외·취소·완료만 제어하는 Agent 수명 대역."""

    def __init__(self) -> None:
        """대기 신호를 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 신호 생성.
        """
        self.gate, self.started, self.cancelled = asyncio.Event(), asyncio.Event(), asyncio.Event()
        self.fail_init = False

    def __call__(self, config, client, analysis: dict, run: dict, provider=None, *, actor_role: str | None = None):
        """Agent 생성 시점 장애 또는 실행 객체를 제공한다.

        Args: config 설정, client 대역, analysis 작업 사본, run 상태, provider 미사용, actor_role 실행의 인증 역할.
        Returns: 실행 대역. Raises: RuntimeError: 선택한 초기화 장애.
        Side Effects: 현재 테스트 실행의 메모리 참조 설정.
        """
        if self.fail_init:
            raise RuntimeError("합성 초기화 장애")
        self.analysis, self.run = analysis, run
        return self

    async def execute(self, message: str) -> None:
        """승인된 완료 신호를 기다리며 취소를 기록한다.

        Args: message 사용자 요청. Returns: 없음. Raises: CancelledError: 실행 취소.
        Side Effects: 합성 실행 상태·시작·취소 신호 갱신.
        """
        self.run.update(status="RUNNING", phase="THINKING")
        self.started.set()
        try:
            await self.gate.wait()
        except asyncio.CancelledError:
            self.cancelled.set()
            raise
        self.analysis["answer"] = "합성 실행을 완료했습니다."
        self.run.update(status="COMPLETED", phase="DONE", answer=self.analysis["answer"])


class AppLifecycleTests(unittest.IsolatedAsyncioTestCase):
    """동일 이벤트 루프에서 겹치는 ASGI 요청을 재현한다."""

    async def asyncSetUp(self) -> None:
        """앱·HTTP 대역·Agent 대역의 수명을 시작한다.

        Args: 없음. Returns: 없음. Raises: 앱 초기화 오류.
        Side Effects: 메모리 앱·대역 생성. 네트워크·파일 없음.
        """
        self.business, self.agent = ControlledBusiness(), ControlledAgent()
        self.agent_patch = patch("goal_agent.app.Agent", self.agent)
        self.agent_patch.start()
        self.app = create_app(Config(origin="http://testserver"), client_factory=self.business, provider=object())
        self.life = self.app.router.lifespan_context(self.app)
        await self.life.__aenter__()
        self.life_open = True
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://testserver")

    async def asyncTearDown(self) -> None:
        """진행 작업과 ASGI 클라이언트를 종료한다.

        Args: 없음. Returns: 없음. Raises: 종료 오류.
        Side Effects: 메모리 작업 취소·대역 해제만 수행.
        """
        if self.life_open:
            await self.life.__aexit__(None, None, None)
        await self.client.aclose()
        self.agent_patch.stop()

    async def login(self) -> dict:
        """기획팀 합성 세션을 생성한다.

        Args: 없음. Returns: 내부 세션. Raises: AssertionError: 로그인 실패.
        Side Effects: 합성 세션 생성.
        """
        response = await self.client.post("/api/auth/login", json={"email": "planner@example.test"})
        self.assertEqual(response.status_code, 200, response.text)
        return self.app.state.sessions[self.client.cookies["goal_session"]]

    async def create_analysis(self) -> dict:
        """확정 전망에서 검토안을 만든다.

        Args: 없음. Returns: 공개 검토안. Raises: AssertionError: 생성 실패.
        Side Effects: 합성 전망 조회·분석 메모리 생성.
        """
        response = await self.client.post("/api/analyses", json={"masterId": "1", "year": 2026, "targetProfitEok": "1070"})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    async def start_run(self, analysis: dict) -> str:
        """검토안의 현재 revision으로 실행을 시작한다.

        Args: analysis 검토안. Returns: 실행 ID. Raises: AssertionError: 시작 실패.
        Side Effects: 앱의 비동기 작업 생성.
        """
        response = await self.client.post(f"/api/analyses/{analysis['id']}/chat", json={"expectedRevision": analysis["revision"], "message": "검토해 주세요."})
        self.assertEqual(response.status_code, 202, response.text)
        return response.json()["id"]

    async def finished(self, identifier: str) -> dict:
        """끝난 작업의 상태와 원자적으로 반영된 결과를 기다린다.

        Args: identifier 실행 ID. Returns: 최종 실행. Raises: AssertionError: 미완료.
        Side Effects: 메모리 HTTP 조회만 수행한다.
        """
        for _ in range(50):
            result = (await self.client.get(f"/api/runs/{identifier}")).json()
            if result.get("phase") == "DONE":
                return result
            await asyncio.sleep(0)
        self.fail("실행이 종료되지 않았습니다.")

    async def test_parallel_login_reserves_remaining_capacity(self) -> None:
        """로그인 응답 대기 중에도 마지막 세션 자리를 예약한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 용량 경쟁 발생. Side Effects: 합성 병렬 요청.
        """
        session = await self.login()
        for index in range(14):
            self.app.state.sessions[f"occupied-{index}"] = deepcopy(session)
        self.client.cookies.clear()
        self.business.login_started.clear()
        self.business.login_gate.clear()
        first = asyncio.create_task(self.client.post("/api/auth/login", json={"email": "first@example.test"}))
        await asyncio.wait_for(self.business.login_started.wait(), 1)
        try:
            second = await asyncio.wait_for(self.client.post("/api/auth/login", json={"email": "second@example.test"}), 1)
            self.assertEqual(second.status_code, 429)
        finally:
            self.business.login_gate.set()
            first_response = await first
        self.assertEqual(first_response.status_code, 200)
        self.assertEqual(len(self.app.state.sessions), 16)

    async def test_parallel_analysis_creation_reserves_capacity_and_releases_failure(self) -> None:
        """전망 조회 대기 중 분석 자리를 예약하며 실패하면 예약을 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 분석 상한 또는 예약 누수. Side Effects: 합성 병렬 요청.
        """
        session = await self.login()
        initial = await self.create_analysis()
        for index in range(8):
            session["analyses"][f"occupied-{index}"] = deepcopy(session["analyses"][initial["id"]])
        self.business.snapshot_started.clear()
        self.business.snapshot_gate.clear()
        self.business.fail_snapshot = True
        first = asyncio.create_task(self.client.post("/api/analyses", json={"masterId": "1", "year": 2026, "targetProfitEok": "1070"}))
        await asyncio.wait_for(self.business.snapshot_started.wait(), 1)
        try:
            response = await asyncio.wait_for(self.client.post("/api/analyses", json={"masterId": "1", "year": 2026, "targetProfitEok": "1070"}), 1)
            self.assertEqual(response.status_code, 429)
        finally:
            self.business.snapshot_gate.set()
            self.assertEqual((await first).status_code, 502)
        self.business.fail_snapshot = False
        await self.create_analysis()
        self.assertEqual(len(session["analyses"]), 10)

    async def test_logout_while_snapshot_waits_does_not_create_orphan_analysis(self) -> None:
        """조회 중 로그아웃된 세션으로 분석 생성 결과를 내보내지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 폐기 세션 사용. Side Effects: 합성 세션 종료.
        """
        session = await self.login()
        self.business.snapshot_gate.clear()
        pending = asyncio.create_task(self.client.post("/api/analyses", json={"masterId": "1", "year": 2026, "targetProfitEok": "1070"}))
        await asyncio.wait_for(self.business.snapshot_started.wait(), 1)
        await self.client.delete("/api/auth/session")
        self.business.snapshot_gate.set()
        self.assertEqual((await pending).status_code, 401)
        self.assertEqual(session["analyses"], {})
        self.assertFalse(self.app.state.sessions)

    async def test_logout_while_revalidation_waits_cannot_restore_old_session(self) -> None:
        """권한 재검증 성공 응답이 늦게 도착해도 로그아웃을 되돌리지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 이전 세션 부활. Side Effects: 합성 인증 경쟁.
        """
        session = await self.login()
        session["checked"] = time.monotonic() - 31
        self.business.me_gate.clear()
        pending = asyncio.create_task(self.client.get("/api/analyses"))
        await asyncio.wait_for(self.business.me_started.wait(), 1)
        await self.client.delete("/api/auth/session")
        self.business.me_gate.set()
        self.assertEqual((await pending).status_code, 401)
        self.assertFalse(self.app.state.sessions)

    async def test_busy_analysis_rejects_report_draft_and_templates_without_revision(self) -> None:
        """revision 생략으로도 실행 중인 검토안의 문서를 생성하지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 실행 중 문서 생성. Side Effects: 합성 작업 시작·종료.
        """
        await self.login()
        analysis = await self.create_analysis()
        await self.start_run(analysis)
        await asyncio.wait_for(self.agent.started.wait(), 1)
        for suffix in ("report", "report?format=html", "report-templates"):
            self.assertEqual((await self.client.get(f"/api/analyses/{analysis['id']}/{suffix}")).status_code, 409)
        self.assertEqual((await self.client.post(f"/api/analyses/{analysis['id']}/draft", json={})).status_code, 409)
        for suffix in ("template-preview", "template-export"):
            self.assertEqual((await self.client.post(f"/api/analyses/{analysis['id']}/{suffix}", json={"expectedRevision": 1, "templateId": "2"})).status_code, 409)
        self.assertEqual(self.business.report_calls, 0)

    async def test_agent_initialization_failure_clears_stale_answer_and_can_retry(self) -> None:
        """Agent 생성 실패도 이전 답변을 지우고 새 revision으로 재시도할 수 있게 한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: stale 답변·busy 잔류. Side Effects: 합성 실패·재시도.
        """
        session = await self.login()
        analysis = await self.create_analysis()
        session["analyses"][analysis["id"]].update(answer="이전 성공 답변", answerFacts=[{"old": True}], answerEvidenceIds=["old"])
        self.agent.fail_init = True
        failed = await self.finished(await self.start_run(analysis))
        self.assertEqual(failed["status"], "FAILED")
        self.assertIsNone(failed["analysis"]["answer"])
        self.assertEqual(failed["analysis"]["answerFacts"], [])
        self.assertEqual(failed["analysis"]["revision"], 2)
        self.agent.fail_init = False
        self.agent.gate.set()
        completed = await self.finished(await self.start_run(failed["analysis"]))
        self.assertEqual(completed["status"], "COMPLETED")
        self.assertEqual(completed["analysis"]["revision"], 3)

    async def test_server_shutdown_cancels_agent_and_discards_session(self) -> None:
        """서버 수명 종료 시 실행 중 모델 작업과 세션을 함께 정리한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 종료 작업 누수. Side Effects: 메모리 앱 종료.
        """
        session = await self.login()
        analysis = await self.create_analysis()
        identifier = await self.start_run(analysis)
        await asyncio.wait_for(self.agent.started.wait(), 1)
        await self.life.__aexit__(None, None, None)
        self.life_open = False
        self.assertTrue(self.agent.cancelled.is_set())
        self.assertFalse(self.app.state.sessions)
        self.assertEqual(session["runs"][identifier]["status"], "FAILED")
        self.assertNotIn("busy", session["analyses"][analysis["id"]])

    async def test_cancelled_before_coroutine_starts_releases_busy_and_allows_retry(self) -> None:
        """실행 본문 진입 전 취소에도 최종 상태·revision·busy를 정리한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 시작 전 취소 후 작업 고착.
        Side Effects: 합성 Task 즉시 취소·재시도.
        """
        await self.login()
        analysis = await self.create_analysis()
        proxy = SimpleNamespace(create_task=cancel_before_start, current_task=asyncio.current_task,
                                gather=asyncio.gather, CancelledError=asyncio.CancelledError)
        with patch("goal_agent.app.asyncio", proxy):
            failed = await self.finished(await self.start_run(analysis))
        self.assertEqual(failed["status"], "FAILED")
        self.assertEqual(failed["analysis"]["revision"], 2)
        self.assertFalse(self.agent.started.is_set())
        self.agent.gate.set()
        retried = await self.finished(await self.start_run(failed["analysis"]))
        self.assertEqual(retried["status"], "COMPLETED")

    async def test_nonplanner_cleanup_failure_preserves_authorization_error(self) -> None:
        """거부된 계정의 토큰 정리 장애가 역할 거부 응답을 덮어쓰지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 권한 오류 유실. Side Effects: 합성 토큰 정리 시도.
        """
        self.business.login_role, self.business.fail_logout = "ORG", True
        response = await self.client.post("/api/auth/login", json={"email": "org@example.test"})
        self.assertEqual(response.status_code, 403)
        self.assertFalse(self.app.state.sessions)
        self.assertEqual(self.business.logout_calls, 1)

    async def test_initial_public_evidence_is_enriched_without_mutating_storage(self) -> None:
        """첫 생성 응답부터 사실·원문 목록을 제공하며 공개 복사가 내부 원본을 바꾸지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 초기 근거 누락·원본 변경. Side Effects: 합성 분석 생성.
        """
        session = await self.login()
        analysis = await self.create_analysis()
        self.assertEqual(analysis["evidence"][0]["facts"][0]["display"], "920억 원")
        self.assertEqual(analysis["evidence"][0]["quotes"], [])
        stored = session["analyses"][analysis["id"]]
        before = deepcopy(stored)
        public_analysis(stored)
        self.assertEqual(stored, before)

    async def test_active_run_restores_owned_progress_and_clears_after_completion(self) -> None:
        """새로고침한 소유자만 실제 진행 ID를 이어받고 완료 후에는 진행 필드가 비워진다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 진행 ID 유실·타 세션 노출·완료 상태 잔류.
        Side Effects: 합성 실행과 별도 세션 생성.
        """
        await self.login()
        analysis = await self.create_analysis()
        self.assertIsNone(analysis["activeRun"])
        identifier = await self.start_run(analysis)
        await asyncio.wait_for(self.agent.started.wait(), 1)
        detail = await self.client.get(f"/api/analyses/{analysis['id']}")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.json()["activeRun"], {"id": identifier})
        self.assertFalse({"busy", "history", "currentProfitWon"}.intersection(detail.json()))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://testserver") as other:
            self.assertEqual((await other.post("/api/auth/login", json={"email": "other@example.test"})).status_code, 200)
            self.assertEqual((await other.get(f"/api/analyses/{analysis['id']}")).status_code, 404)
            self.assertEqual((await other.get(f"/api/runs/{identifier}")).status_code, 404)
        self.agent.gate.set()
        finished = await self.finished(identifier)
        self.assertIsNone(finished["analysis"]["activeRun"])
        self.assertIsNone((await self.client.get(f"/api/analyses/{analysis['id']}")).json()["activeRun"])

    async def test_recalculation_replaces_resolved_candidate_warnings_and_keeps_scope(self) -> None:
        """보호 해제·분류 확인 뒤에는 이전 제외 사유를 지우고 업무 조회 범위는 남긴다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 해결된 경고 잔존·범위 경고 유실.
        Side Effects: 합성 후보와 메모리 분석을 변경하며 외부 요청은 하지 않는다.
        """
        session = await self.login()
        for category, correction in (("PERSONNEL", {"protectPeople": False}), ("UNKNOWN", {"category": "GENERAL"})):
            with self.subTest(category=category):
                analysis = await self.create_analysis()
                stored = session["analyses"][analysis["id"]]
                stored["candidates"].append({"id": "candidate-test", "kind": "COST", "amountEok": None,
                    "category": "UNKNOWN", "alreadyIncluded": None, "status": "UNVERIFIED",
                    "evidenceIds": [stored["evidence"][0]["id"]]})
                scope = "선택 조직 조회이며 합계는 전사 기준입니다."
                stored["warnings"].append(scope)
                path = f"/api/analyses/{analysis['id']}/calculate"
                assumption = {"id": "candidate-test", "amountEok": "30", "alreadyIncluded": False, "category": category}
                blocked = await self.client.post(path, json={"expectedRevision": 1, "candidateIds": ["candidate-test"],
                    "candidateAssumptions": [assumption]})
                self.assertEqual(blocked.status_code, 200, blocked.text)
                excluded_reason = blocked.json()["candidates"][0]["exclusionReason"]
                no_candidates = next(w for w in blocked.json()["warnings"] if "선택 후보가 없습니다" in w)
                self.assertIn(excluded_reason, blocked.json()["warnings"])
                update = {"expectedRevision": blocked.json()["revision"]}
                if "category" in correction:
                    update["candidateAssumptions"] = [{**assumption, **correction}]
                else:
                    update.update(correction)
                response = await self.client.post(path, json=update)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result["metrics"]["gainEok"], "30")
                self.assertNotIn(excluded_reason, result["warnings"])
                self.assertNotIn(no_candidates, result["warnings"])
                self.assertIn(scope, result["warnings"])
                self.assertIn("계획 비교는 업무 API의 조회 시점 기준입니다.", result["warnings"])
                self.assertTrue(any("조건부 가정" in warning for warning in result["warnings"]))
                self.assertNotIn("_calculationWarnings", result)

    async def test_goal_increase_removes_old_achieved_warning(self) -> None:
        """목표를 상향해 Gap이 생기면 이전 목표 달성 안내가 보고서에 남지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 이전 목표 경고 잔존.
        Side Effects: 합성 목표를 두 번 재계산한다.
        """
        await self.login()
        analysis = await self.create_analysis()
        path = f"/api/analyses/{analysis['id']}/calculate"
        achieved = await self.client.post(path, json={"expectedRevision": 1, "targetProfitEok": "900"})
        self.assertEqual(achieved.status_code, 200, achieved.text)
        old_warning = next(w for w in achieved.json()["warnings"] if "이미 목표에 도달" in w)
        response = await self.client.post(path, json={"expectedRevision": 2, "targetProfitEok": "1070"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["metrics"]["gapEok"], "150")
        self.assertNotIn(old_warning, response.json()["warnings"])
        report = await self.client.get(f"/api/analyses/{analysis['id']}/report")
        self.assertNotIn(old_warning, report.text)

    async def test_graph_calculation_replaces_only_prior_calculation_warnings(self) -> None:
        """그래프의 연속 계산도 제외 사유를 갱신하고 관찰에서 얻은 경고는 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 계산 경고 누적·조회 경고 유실.
        Side Effects: 실제 도구 노드를 메모리에서 실행하며 업무·모델 API는 호출하지 않는다.
        """
        session = await self.login()
        analysis = await self.create_analysis()
        stored = session["analyses"][analysis["id"]]
        scope = "이 관찰은 선택 월의 수락 소명만 포함합니다."
        stored["warnings"].append(scope)
        stored["candidates"] = [{"id": "candidate-test", "kind": "COST", "amountEok": "30",
            "category": "PERSONNEL", "alreadyIncluded": False, "status": "USER_ASSUMPTION",
            "evidenceIds": [stored["evidence"][0]["id"]]}]
        stored["candidateIds"] = ["candidate-test"]
        run = {"trace": [], "usage": {"inputTokens": 0, "outputTokens": 0}}
        agent = RealAgent(Config(), object(), stored, run, object())
        state = {"messages": [], "calls": [{"id": "calculate-test", "name": "calculate_scenarios", "args": {}}]}
        await agent.tool_node(state)
        excluded_reason = stored["candidates"][0]["exclusionReason"]
        no_candidates = next(w for w in stored["warnings"] if "선택 후보가 없습니다" in w)
        self.assertIn(excluded_reason, stored["warnings"])
        stored["goal"]["protectPeople"] = False
        await agent.tool_node(state)
        self.assertEqual(stored["metrics"]["gainEok"], "30")
        self.assertNotIn(excluded_reason, stored["warnings"])
        self.assertNotIn(no_candidates, stored["warnings"])
        self.assertIn(scope, stored["warnings"])
        self.assertIn("계획 비교는 업무 API의 조회 시점 기준입니다.", stored["warnings"])
        self.assertEqual([row["status"] for row in run["trace"]], ["SUCCESS", "SUCCESS"])

    async def test_template_endpoints_accept_only_saved_identifiers_and_export_safe_headers(self) -> None:
        """저장 틀만 미리보기·다운로드하며 SQL과 임의 헤더 파일명은 허용하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 틀 계약·보안 경계 오류. Side Effects: 메모리 보고서 조회.
        """
        await self.login()
        analysis = await self.create_analysis()
        path = f"/api/analyses/{analysis['id']}"
        listing = await self.client.get(path + "/report-templates?limit=10")
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(listing.json()["items"][0]["id"], "2")
        payload = {"expectedRevision": 1, "templateId": "2", "version": 3}
        preview = await self.client.post(path + "/template-preview", json=payload)
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["revision"], 1)
        self.assertEqual(preview.json()["basis"]["id"], "1")
        exported = await self.client.post(path + "/template-export", json=payload)
        self.assertEqual(exported.status_code, 200)
        self.assertEqual(exported.content, b"PK\x03\x04synthetic-workbook")
        self.assertEqual(exported.headers["content-disposition"], 'attachment; filename="goal-report-template-2.xlsx"')
        self.assertEqual(exported.headers["x-analysis-revision"], "1")
        count = self.business.report_calls
        for suffix in ("template-preview", "template-export"):
            self.assertEqual((await self.client.post(path + "/" + suffix, json={**payload, "sql": "select * from forbidden"})).status_code, 422)
        self.assertEqual(self.business.report_calls, count)

    async def test_template_result_rejects_revision_changed_while_upstream_waits(self) -> None:
        """보고서 응답 대기 중 검토안이 바뀌면 이전 결과를 현재 문서로 반환하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 서로 다른 revision 문서 혼합. Side Effects: 합성 동시 수정.
        """
        await self.login()
        analysis = await self.create_analysis()
        path = f"/api/analyses/{analysis['id']}"
        for suffix in ("template-preview", "template-export"):
            self.business.report_gate.clear()
            self.business.report_started.clear()
            pending = asyncio.create_task(self.client.post(path + "/" + suffix, json={"expectedRevision": analysis["revision"], "templateId": "2"}))
            await asyncio.wait_for(self.business.report_started.wait(), 1)
            response = await self.client.post(path + "/calculate", json={"expectedRevision": analysis["revision"], "targetProfitEok": "1000"})
            self.assertEqual(response.status_code, 200)
            analysis = response.json()
            self.business.report_gate.set()
            self.assertEqual((await pending).status_code, 409)

    async def test_template_endpoints_enforce_session_ownership_before_upstream(self) -> None:
        """별도 세션은 다른 검토안의 저장 틀·미리보기·파일을 조회할 수 없다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 보고서 소유권 우회.
        Side Effects: 두 개 합성 세션 생성.
        """
        await self.login()
        analysis = await self.create_analysis()
        self.client.cookies.clear()
        await self.login()
        path = f"/api/analyses/{analysis['id']}"
        self.assertEqual((await self.client.get(path + "/report-templates")).status_code, 404)
        for suffix in ("template-preview", "template-export"):
            response = await self.client.post(path + "/" + suffix, json={"expectedRevision": 1, "templateId": "2"})
            self.assertEqual(response.status_code, 404)
        self.assertEqual(self.business.report_calls, 0)

    async def test_logout_during_template_read_rejects_completed_result(self) -> None:
        """보고서 응답이 늦게 도착해도 로그아웃한 세션에 파일 데이터를 반환하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 종료 세션으로 보고서 반환.
        Side Effects: 합성 읽기 대기·세션 종료.
        """
        await self.login()
        analysis = await self.create_analysis()
        self.business.report_gate.clear()
        pending = asyncio.create_task(self.client.post(f"/api/analyses/{analysis['id']}/template-export", json={"expectedRevision": 1, "templateId": "2"}))
        await asyncio.wait_for(self.business.report_started.wait(), 1)
        await self.client.delete("/api/auth/session")
        self.business.report_gate.set()
        response = await pending
        self.assertEqual(response.status_code, 401)
        self.assertNotIn("synthetic-workbook", response.text)


if __name__ == "__main__":
    unittest.main()
