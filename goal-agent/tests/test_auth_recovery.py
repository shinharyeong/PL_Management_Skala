"""업무 인증 만료 후 독립 앱의 재로그인과 진행 작업 정리를 검증한다."""

import asyncio
from threading import Event
import time
import unittest

from fastapi.testclient import TestClient
import httpx

from goal_agent.app import create_app
from goal_agent.business import BusinessClient
from goal_agent.config import Config


class AuthBusiness:
    """인증 재확인 응답을 바꿀 수 있는 메모리 업무 HTTP 대역."""

    def __init__(self) -> None:
        """정상 인증 응답과 조회 전용 HTTP 대역을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 테스트 메모리 초기화만 수행한다.
        """
        self.me_status = 200
        self.me_network_error = False
        self.role = "EXECUTIVE"
        self.user_id = "1"
        self.snapshot_status = 200
        self.transport = httpx.MockTransport(self.respond)

    def __call__(self, base_url: str, token: str | None = None, operator: tuple[str, str] | None = None) -> BusinessClient:
        """실제 업무 어댑터를 네트워크 없는 대역에 연결한다.

        Args: base_url 업무 출처, token 서버 토큰, operator 개발 도구 운영자 자격.
        Returns: 실제 BusinessClient.
        Raises: BusinessError: 어댑터 설정 오류.
        Side Effects: 클라이언트 메모리 생성만 수행한다.
        """
        return BusinessClient(base_url, token=token, operator=operator, transport=self.transport)

    def respond(self, request: httpx.Request) -> httpx.Response:
        """인증과 기준 전망의 합성 API 응답을 제공한다.

        Args: request 실제 어댑터가 만든 요청.
        Returns: 메모리 HTTP 응답.
        Raises: ConnectError: 테스트에서 연결 장애를 선택한 경우.
        Side Effects: 외부 요청·업무 쓰기·파일 생성 없음.
        """
        path = request.url.path
        me = {"user": {"id": self.user_id, "name": "기획 담당자"}, "role": self.role}
        if path == "/api/v1/dev/sessions" and request.method == "POST":
            return httpx.Response(200, json={"token": "test-session-token", "expiresAt": "2099-01-01T00:00:00Z", "me": me})
        if path == "/api/v1/me":
            if self.me_network_error:
                raise httpx.ConnectError("테스트 연결 장애", request=request)
            return httpx.Response(self.me_status, json=me if self.me_status == 200 else {"message": "테스트 오류"})
        if path == "/api/v1/auth/session" and request.method == "DELETE":
            return httpx.Response(204)
        if path == "/api/v1/masters":
            return httpx.Response(200, json={"items": [{"id": "1", "year": 2026, "month": 11, "seq": 1,
                "label": "master_ver11.01", "state": "CONFIRMED", "createdAt": "2026-11-25T00:00:00Z"}]})
        if path == "/api/v1/home/pnl":
            return httpx.Response(self.snapshot_status, json={"dataStatus": "CONFIRMED", "kpis": [{"key": "OP", "actual": "92000000000"}]})
        return httpx.Response(404)


class WaitingProvider:
    """인증이 만료될 때 취소되는 실제 진행 모델 호출의 대역."""

    def __init__(self) -> None:
        """실행 시작과 취소를 확인할 스레드 안전 신호를 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음.
        Side Effects: 메모리 신호 생성만 수행한다.
        """
        self.started, self.cancelled = Event(), Event()

    async def generate(self, messages: list[dict], tools: list[dict]) -> dict:
        """취소가 도착할 때까지 모델 응답을 기다린다.

        Args: messages 모델 입력, tools 허용 도구 목록.
        Returns: 없음. 테스트는 반드시 실행을 취소한다.
        Raises: CancelledError: 세션 폐기에 따른 취소.
        Side Effects: 시작·취소 신호 갱신만 수행한다. 실제 모델 호출 없음.
        """
        self.started.set()
        try:
            await asyncio.Future()
        except asyncio.CancelledError:
            self.cancelled.set()
            raise


class AuthRecoveryTests(unittest.TestCase):
    """인증 상실과 일시 장애를 구분하는 통합 회귀."""

    def setUp(self) -> None:
        """독립 앱과 실제 HTTP 어댑터의 메모리 검증 환경을 만든다.

        Args: 없음. Returns: 없음. Raises: 테스트 환경 초기화 오류.
        Side Effects: 메모리 앱·테스트 스레드 시작. 산출물·네트워크 생성 없음.
        """
        self.business, self.provider = AuthBusiness(), WaitingProvider()
        self.app = create_app(Config(), client_factory=self.business, provider=self.provider)
        self.client = TestClient(self.app, base_url="http://127.0.0.1:18700")
        self.client.__enter__()
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)

    def tearDown(self) -> None:
        """남은 메모리 세션과 검증 스레드를 종료한다.

        Args: 없음. Returns: 없음. Raises: 테스트 종료 오류.
        Side Effects: 메모리 작업 취소와 테스트 스레드 종료만 수행한다.
        """
        self.client.delete("/api/auth/session")
        self.client.__exit__(None, None, None)

    def require_revalidation(self) -> dict:
        """다음 요청에서 원 업무 서버의 권한을 다시 확인하게 한다.

        Args: 없음. Returns: 현재 내부 세션.
        Raises: StopIteration: 테스트 로그인 세션이 없는 경우.
        Side Effects: 테스트 세션의 마지막 확인 시각만 갱신한다.
        """
        session = next(iter(self.app.state.sessions.values()))
        session["checked"] = time.monotonic() - 31
        return session

    def test_expired_token_allows_login_with_same_cookie(self) -> None:
        """원 서버 토큰 만료 뒤 기존 쿠키로도 다시 로그인할 수 있다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 회귀 실패.
        Side Effects: 합성 로그인과 앱 메모리 정리만 수행한다.
        """
        self.require_revalidation()
        self.business.me_status = 401
        response = self.client.get("/api/auth/session")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"authenticated": False, "actor": None})
        self.assertFalse(self.app.state.sessions)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)

    def test_forbidden_token_removes_session_and_allows_relogin(self) -> None:
        """권한 거부도 잘못된 로컬 세션을 남기지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 회귀 실패.
        Side Effects: 합성 인증 상태와 세션 메모리 변경만 수행한다.
        """
        self.require_revalidation()
        self.business.me_status = 403
        self.assertEqual(self.client.get("/api/analyses").status_code, 403)
        self.assertFalse(self.app.state.sessions)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)

    def test_temporary_http_and_network_failures_keep_session(self) -> None:
        """일시적인 5xx·연결 장애는 사용자의 기존 검토 세션을 폐기하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 회귀 실패.
        Side Effects: 합성 오류를 발생시키고 같은 메모리 세션을 재확인한다.
        """
        session = self.require_revalidation()
        for status, network in ((500, False), (502, False), (200, True)):
            with self.subTest(status=status, network=network):
                self.business.me_status, self.business.me_network_error = status, network
                self.assertGreaterEqual(self.client.get("/api/analyses").status_code, 500)
                self.assertIs(next(iter(self.app.state.sessions.values())), session)
        self.business.me_status, self.business.me_network_error = 200, False
        self.assertEqual(self.client.get("/api/analyses").status_code, 200)

    def test_role_change_removes_session(self) -> None:
        """정상 HTTP 응답이라도 기획팀 권한을 잃으면 세션을 폐기한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 회귀 실패.
        Side Effects: 합성 권한 상태와 앱 메모리 변경만 수행한다.
        """
        self.require_revalidation()
        self.business.role = "ORG"
        self.assertEqual(self.client.get("/api/analyses").status_code, 403)
        self.assertFalse(self.app.state.sessions)

    def test_planner_identity_change_removes_session(self) -> None:
        """같은 PLANNER 역할이라도 토큰의 사용자 ID가 바뀌면 이전 분석 접근을 차단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 다른 사용자 세션 승계.
        Side Effects: 합성 사용자·세션 메모리 변경.
        """
        self.require_revalidation()
        self.business.user_id = "2"
        self.assertEqual(self.client.get("/api/analyses").status_code, 403)
        self.assertFalse(self.app.state.sessions)

    def test_query_unauthorized_clears_session_before_next_me_refresh(self) -> None:
        """재검증 캐시 시간 안의 업무 조회 401도 세션을 정리해 즉시 재로그인할 수 있다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 만료된 세션 고착.
        Side Effects: 합성 조회 실패·세션 정리·재로그인.
        """
        self.business.snapshot_status = 401
        response = self.client.post("/api/analyses", json={"masterId": "1", "year": 2026, "targetProfitEok": "1000"})
        self.assertEqual(response.status_code, 401)
        self.assertFalse(self.app.state.sessions)
        self.assertEqual(self.client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)

    def test_expired_token_cancels_running_agent(self) -> None:
        """인증이 만료된 세션의 진행 모델 호출도 함께 취소한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 회귀 실패.
        Side Effects: 실제 LangGraph의 메모리 실행을 시작하고 취소한다. 외부 모델 호출 없음.
        """
        created = self.client.post("/api/analyses", json={"masterId": "1", "year": 2026, "targetProfitEok": "1000"})
        self.assertEqual(created.status_code, 201)
        analysis = created.json()
        started = self.client.post(f"/api/analyses/{analysis['id']}/chat", json={"expectedRevision": 1, "message": "손익을 확인해 주세요."})
        self.assertEqual(started.status_code, 202)
        self.assertTrue(self.provider.started.wait(3))
        session = self.require_revalidation()
        run = session["runs"][started.json()["id"]]
        self.business.me_status = 401
        self.assertEqual(self.client.get("/api/analyses").status_code, 401)
        self.assertTrue(self.provider.cancelled.wait(3))
        self.assertFalse(self.app.state.sessions)
        self.assertEqual(run["status"], "FAILED")


if __name__ == "__main__":
    unittest.main()
