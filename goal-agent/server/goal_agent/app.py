"""독립 화면·인증·분석·LangGraph 작업을 제공하는 별도 FastAPI 서버."""
from __future__ import annotations
import asyncio
from copy import deepcopy
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from functools import partial
import json
from pathlib import Path
import secrets
import time
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4
from fastapi import FastAPI, Request, Response, HTTPException, Query
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from .business import BusinessClient, BusinessError
from .calculation import calculate
from .config import Config, load_config
from .dashboard import dashboard_overview
from .monthly_timeline import dashboard_timeline
from .graph import Agent, focus_signal_context
from .facts import fact_catalog, quote_catalog
from .followups import current_followup, request_text
from .monthly_report import monthly_report_data
from .reports import render_report, report_data, request_draft
from .workforce import simulate_workforce
from .workforce_baseline import attach_workforce_baseline, load_workforce_baselines, resolve_workforce_baseline
from .workforce_profit import attach_workforce_profit, validate_workforce_comparison
from .workforce_chat import validate_workforce_context
from .workflow import WorkflowClient, prepare_action, public_context, verify_prepared, verify_action_response, workflow_write_requested
from .request_center import request_overview, request_public, prepare_request, verify_request, verify_request_response
from llm_runtime.usage import configure_logging


class Payload(BaseModel):
    """정의하지 않은 인자를 거부하는 요청 공통 계약."""
    model_config = ConfigDict(extra="forbid")


class Login(Payload):
    email: str = Field(min_length=3, max_length=254)
    accessKey: str | None = Field(default=None, max_length=512)


class TokenLogin(Payload):
    """본 서비스(같은 도메인) 로그인 토큰. 브라우저 탭의 sessionStorage에서 한 번 넘겨받는다."""
    token: str = Field(min_length=1, max_length=4096, pattern=r"^[A-Za-z0-9_.-]+$")


# 경영기획팀과 경영진(조회 전용)이 쓴다. 업무 서버가 경영진에게 조회 API만 열어 준다.
ALLOWED_ROLES = {"PLANNER", "EXECUTIVE"}


class CreateAnalysis(Payload):
    masterId: str = Field(pattern=r"^[1-9][0-9]{0,15}$")
    year: int = Field(ge=2000, le=2100)
    targetProfitEok: str = Field(max_length=30)
    marginPercent: str = Field(default="25", max_length=20)
    protectPeople: bool = True
    protectRD: bool = True
    scenario: Literal["mix", "sales", "balanced"] = "mix"


class CreatePnlQuery(Payload):
    """목표 없이 확정 마스터를 선택하는 손익 조회 요청."""
    mode: Literal["PNL_QUERY"]
    masterId: str = Field(pattern=r"^[1-9][0-9]{0,15}$")
    year: int = Field(ge=2000, le=2100)


class Assumption(Payload):
    id: str = Field(max_length=64)
    amountEok: str = Field(max_length=30)
    alreadyIncluded: Literal[False]
    category: Literal["GENERAL", "PERSONNEL", "RND", "UNKNOWN"] = "UNKNOWN"


class Recalculate(Payload):
    expectedRevision: int = Field(ge=1)
    targetProfitEok: str | None = Field(default=None, max_length=30)
    marginPercent: str | None = Field(default=None, max_length=20)
    protectPeople: bool | None = None
    protectRD: bool | None = None
    scenario: Literal["mix", "sales", "balanced"] | None = None
    candidateIds: list[str] | None = Field(default=None, max_length=100)
    candidateAssumptions: list[Assumption] | None = Field(default=None, max_length=100)


class SelectedExplanation(Payload):
    """관제에서 사용자가 선택한 조직과 수락 소명의 고정 식별자."""
    organizationId: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    explanationId: str = Field(pattern=r"^[1-9][0-9]{0,18}$")


class Chat(Payload):
    expectedRevision: int = Field(ge=1)
    message: str = Field(min_length=1, max_length=6000)
    focusSignalId: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,18}$")
    selectedExplanation: SelectedExplanation | None = None
    workforceContext: dict | None = None
    preserveWorkspace: bool = Field(default=False, strict=True)


class Draft(Payload):
    audience: str = Field(default="사업부 담당자 및 경영기획팀", min_length=1, max_length=100)
    expectedRevision: int | None = Field(default=None, ge=1)


class TemplateRequest(Payload):
    """저장된 보고서 틀의 선택 버전만 허용하는 조회 요청."""
    expectedRevision: int = Field(ge=1)
    templateId: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    version: int | None = Field(default=None, ge=1)


class WorkflowPreview(Payload):
    """선택 기준과 사용자가 검토할 후속 조치 입력."""
    year: int = Field(ge=2000, le=2100)
    masterId: str = Field(pattern=r"^[1-9][0-9]{0,15}$")
    organizationId: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    action: Literal["REQUEST_EXPLANATION", "REQUEST_RESUBMISSION", "SELECT_REVIEW_ITEMS", "APPROVE_REVIEW_ITEMS",
                    "EXCLUDE_REVIEW_ITEMS", "ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN", "APPROVE_SUBMISSION", "REJECT_SUBMISSION"]
    requestId: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,18}$")
    submissionId: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    reviewItemIds: list[str] = Field(default_factory=list, max_length=500)
    message: str | None = Field(default=None, max_length=5000)
    dueAt: str | None = Field(default=None, max_length=64)
    comment: str | None = Field(default=None, max_length=4000)


class WorkflowExecute(Payload):
    """서버가 보관한 미리보기의 명시적 최종 확인."""
    confirm: Literal[True]


class SubmissionRequestPreview(Payload):
    """제출 요청의 사용자 입력. 실행 경로와 대상 추가 여부는 서버가 결정한다."""
    year: int = Field(ge=2000, le=2100)
    masterId: str = Field(pattern=r"^[1-9][0-9]{0,15}$")
    type: Literal["MONTHLY_ACTUAL", "ANNUAL_PLAN"]
    month: int | None = Field(default=None, ge=1, le=12, strict=True)
    organizationIds: list[str] = Field(min_length=1, max_length=500)
    dueAt: str = Field(max_length=64)
    message: str | None = Field(default=None, max_length=5000)


def problem(status: int, code: str, message: str) -> HTTPException:
    """비밀 없는 API 오류를 구성한다.

    Args: status HTTP 상태, code 식별자, message 사용자 설명.
    Returns: HTTPException.
    Raises: 없음.
    Side Effects: 없음.
    """
    return HTTPException(status, detail={"code": code, "message": message})


def public_analysis(analysis: dict) -> dict:
    """인증·실행 내부값을 제외한 현재 분석을 복사한다.

    Args: analysis 서버 메모리 분석.
    Returns: 근거의 facts·quotes, 선택적 decisionBrief, 진행 실행 ID만 담은 activeRun을 갖춘 공개 DTO.
    Raises: 없음.
    Side Effects: 없음.
    """
    result = deepcopy({k: v for k, v in analysis.items() if k not in {"history", "currentProfitWon", "busy", "_calculationWarnings"}})
    result.setdefault("decisionBrief", None)
    result["activeRun"] = {"id": analysis["busy"]} if analysis.get("busy") else None
    for evidence in result.get("evidence", []):
        if "facts" not in evidence:
            evidence["facts"] = fact_catalog(evidence)
        if "quotes" not in evidence:
            evidence["quotes"] = quote_catalog(evidence)
    return result


def create_app(config: Config | None = None, client_factory=BusinessClient, provider=None) -> FastAPI:
    """설정과 검증 가능한 의존성으로 독립 앱을 만든다.

    Args: config 선택 설정, client_factory 업무 API 생성기, provider 테스트용 모델.
    Returns: FastAPI 앱.
    Raises: ValueError: 환경 설정 오류.
    Side Effects: 초기 메모리 구성만 수행한다. DB·파일 생성·외부 연결 없음.
    """
    cfg = config or load_config()
    sessions: dict[str, dict] = {}
    tasks: dict[str, asyncio.Task] = {}
    pending_logins = 0
    closing = False

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        """서버 종료 시 세션과 모든 진행 모델 작업을 함께 정리한다.

        Args: application 현재 FastAPI 앱.
        Returns: 앱 수명 동안 실행되는 비동기 컨텍스트.
        Raises: CancelledError: 서버 종료 자체가 취소된 경우.
        Side Effects: 종료 시 메모리 세션 삭제·진행 작업 취소. 업무 API·DB 변경 없음.
        """
        nonlocal closing
        configure_logging()
        try:
            yield
        finally:
            closing = True
            sessions.clear()
            pending = list(tasks.values())
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            tasks.clear()

    app = FastAPI(title="Goal Decision Agent", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.sessions, app.state.config = sessions, cfg
    web = Path(__file__).resolve().parents[2] / "web"

    @app.middleware("http")
    async def boundary(request: Request, call_next):
        """호스트·origin·본문 크기를 검사하고 민감 응답 캐시를 막는다.

        Args: request 요청, call_next 다음 처리기.
        Returns: 검증된 응답 또는 경계 오류.
        Raises: 없음.
        Side Effects: HTTP 요청 처리, 보안 헤더 추가.
        """
        host = request.url.hostname
        allowed = {urlsplit(cfg.origin).hostname, "127.0.0.1", "localhost"}
        if host not in allowed:
            return JSONResponse({"detail": {"code": "HOST_REJECTED", "message": "허용하지 않은 접속 주소입니다."}}, status_code=400)
        origin = request.headers.get("origin")
        if request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in {cfg.origin, str(request.base_url).rstrip("/")}:
            return JSONResponse({"detail": {"code": "ORIGIN_REJECTED", "message": "같은 앱에서 요청해 주세요."}}, status_code=403)
        if request.method not in {"GET", "HEAD"}:
            try:
                declared = int(request.headers.get("content-length", "0"))
            except ValueError:
                declared = 65537
            if declared > 65536 or declared < 0:
                return JSONResponse({"detail": {"code": "REQUEST_TOO_LARGE", "message": "요청이 너무 큽니다."}}, status_code=413)
            body = bytearray()
            async for chunk in request.stream():
                if len(body) + len(chunk) > 65536:
                    return JSONResponse({"detail": {"code": "REQUEST_TOO_LARGE", "message": "요청이 너무 큽니다."}}, status_code=413)
                body.extend(chunk)
            request._body = bytes(body)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        return response

    @app.exception_handler(BusinessError)
    async def business_error(request: Request, error: BusinessError):
        """업무 API 오류를 원문 비밀 없이 표시한다.

        Args: request 요청, error 어댑터 오류.
        Returns: JSON 오류 응답.
        Raises: 없음.
        Side Effects: 업무 API가 인증 만료를 반환하면 해당 앱 세션과 진행 작업을 폐기한다.
        """
        status = getattr(error, "status", 502)
        if not isinstance(status, int) or status < 400:
            status = 502
        if status == 401:
            await discard_session(request.cookies.get("goal_session", ""))
        return JSONResponse({"detail": {"code": getattr(error, "code", "BUSINESS_API_ERROR"), "message": str(error)}}, status_code=status)

    @app.exception_handler(ValueError)
    async def invalid_value(request: Request, error: ValueError):
        """입력·계산 오류를 사용자 확인 요청으로 반환한다.

        Args: request 요청, error 검증 오류.
        Returns: 422 JSON.
        Raises: 없음.
        Side Effects: 없음.
        """
        return JSONResponse({"detail": {"code": "INVALID_INPUT", "message": str(error)[:500]}}, status_code=422)

    def client(session: dict | None = None, key: str | None = None):
        """사용자 인증을 서버 내부에서만 업무 API에 연결한다.

        Args: session 선택 세션, key 개발 접근 키.
        Returns: BusinessClient.
        Raises: 어댑터 설정 오류.
        Side Effects: 네트워크 호출 없음.
        """
        return client_factory(cfg.business_url, token=session["token"] if session else None, access_key=key)

    async def discard_session(sid: str) -> dict | None:
        """세션과 그 세션이 시작한 진행 작업을 함께 폐기한다.

        Args: sid 폐기할 독립 앱 세션 ID.
        Returns: 폐기한 내부 세션 또는 존재하지 않으면 None.
        Raises: CancelledError: 현재 HTTP 요청 자체가 취소된 경우.
        Side Effects: 세션 메모리를 삭제하고 진행 작업을 취소한다. 업무 API·DB 변경 없음.
        """
        session = sessions.pop(sid, None)
        if session:
            current = asyncio.current_task()
            pending = [tasks[rid] for rid in session["runs"] if rid in tasks and tasks[rid] is not current]
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        return session

    def session_is_live(session: dict) -> bool:
        """현재 앱에 남아 있는 동일 세션이며 유효 시간이 남았는지 확인한다.

        Args: session 앞선 요청에서 얻은 내부 세션.
        Returns: 종료·로그아웃·만료되지 않은 동일 객체이면 True.
        Raises: 없음.
        Side Effects: 메모리·단조 시각 읽기만 수행한다.
        """
        return not closing and session["expires"] > time.monotonic() and any(item is session for item in sessions.values())

    async def check_session_after_wait(request: Request, session: dict) -> None:
        """업무 API 대기 사이 로그아웃·만료된 세션의 후속 처리를 막는다.

        Args: request 원 요청, session await 이전의 세션.
        Returns: 없음.
        Raises: HTTPException: 세션이 폐기되거나 만료된 경우.
        Side Effects: 같은 세션이 만료됐다면 진행 작업을 함께 취소한다.
        """
        sid = request.cookies.get("goal_session", "")
        if sessions.get(sid) is not session or not session_is_live(session):
            if sessions.get(sid) is session:
                await discard_session(sid)
            raise problem(401, "LOGIN_REQUIRED", "경영기획팀 계정으로 다시 로그인해 주세요.")

    async def require_session(request: Request) -> dict:
        """쿠키 소유권·만료와 실제 업무 서버의 기획팀 권한을 검사한다.

        Args: request 현재 요청.
        Returns: 유효한 서버 내부 세션.
        Raises: HTTPException: 인증 만료·권한 부족. BusinessError: 일시적인 업무 서버 조회 실패.
        Side Effects: 30초마다 /me를 읽는다. 인증·권한 만료 시 세션과 진행 작업을 폐기하며 일시 장애는 유지한다.
        """
        sid = request.cookies.get("goal_session", "")
        session = sessions.get(sid)
        if not session or session["expires"] <= time.monotonic():
            await discard_session(sid)
            raise problem(401, "LOGIN_REQUIRED", "경영기획팀 계정으로 다시 로그인해 주세요.")
        if time.monotonic() - session["checked"] > 30:
            try:
                me = await client(session).me()
            except BusinessError as error:
                if error.status in {401, 403}:
                    await discard_session(sid)
                    if error.status == 401:
                        raise problem(401, "LOGIN_REQUIRED", "경영기획팀 계정으로 다시 로그인해 주세요.") from None
                    raise problem(403, "PLANNER_REQUIRED", "경영기획팀 권한을 다시 확인해 주세요.") from None
                raise
            await check_session_after_wait(request, session)
            upstream_user = me.get("user")
            if me.get("role") not in ALLOWED_ROLES or not isinstance(upstream_user, dict) or str(upstream_user.get("id")) != session["actor"]["id"]:
                await discard_session(sid)
                raise problem(403, "PLANNER_REQUIRED", "경영기획팀 권한이 필요합니다.")
            session["actor"]["role"] = me["role"]
            session["checked"] = time.monotonic()
        return session

    def get_analysis(session: dict, identifier: str, expected: int | None = None, *, require_idle: bool = False) -> dict:
        """로그인 세션 안의 분석과 revision을 확인한다.

        Args: session 소유 세션, identifier 분석 ID, expected 수정 전 revision, require_idle 문서 생성의 실행 종료 요구.
        Returns: 내부 분석.
        Raises: HTTPException: 다른 사용자/없는 분석·경합·실행 중.
        Side Effects: 없음.
        """
        analysis = session["analyses"].get(identifier)
        if not analysis:
            raise problem(404, "ANALYSIS_NOT_FOUND", "현재 세션의 검토안을 찾을 수 없습니다.")
        if (expected is not None and analysis["revision"] != expected) or (analysis.get("busy") and (expected is not None or require_idle)):
            raise problem(409, "ANALYSIS_CHANGED", "검토안이 바뀌었거나 실행 중입니다. 최신 결과를 확인해 주세요.")
        return analysis

    def require_goal(analysis: dict) -> None:
        """목표·후보 계산 결과가 필요한 기능의 실행 조건을 확인한다.

        Args: analysis 소유권을 검증한 분석 또는 손익 조회 세션.
        Returns: 없음.
        Raises: HTTPException: 목표가 없는 손익 조회에서 목표 기능을 요청한 경우.
        Side Effects: 없음.
        """
        if analysis.get("mode") == "PNL_QUERY":
            raise problem(409, "GOAL_REQUIRED", "이 기능을 사용하려면 목표 검토를 시작해 주세요.")

    @app.get("/health")
    async def health():
        """프로세스 생존 상태를 제공한다.

        Args: 없음.
        Returns: 상태·실제 엔진 종류.
        Raises: 없음.
        Side Effects: 없음. 외부 모델 성공을 뜻하지 않는다.
        """
        return {"status": "UP", "engine": "langgraph"}

    @app.get("/api/config")
    async def get_config():
        """키 값 없이 연결 상태와 선택 모델을 알린다.

        Args: 없음.
        Returns: 공개 설정.
        Raises: 없음.
        Side Effects: 날짜 읽기만 수행한다.
        """
        from zoneinfo import ZoneInfo
        return {"businessUrl": cfg.business_url, "model": cfg.model, "modelConfigured": bool(cfg.api_key),
                "engine": "langgraph", "year": datetime.now(ZoneInfo("Asia/Seoul")).year, "devLogin": cfg.dev_login}

    @app.get("/api/auth/accounts")
    async def accounts(request: Request):
        """기존 서버가 허용한 개발 계정만 보여 준다.

        Args: request 선택 X-Dev-Access-Key 헤더.
        Returns: 원 서버 개발 계정 목록.
        Raises: HTTPException 또는 BusinessError: 개발 로그인 비활성·인증 실패.
        Side Effects: 원 서버 읽기 요청. 계정을 생성하지 않는다.
        """
        if not cfg.dev_login:
            raise problem(403, "DEV_LOGIN_DISABLED", "이 서버에서는 개발 계정 로그인이 꺼져 있습니다.")
        return await client(key=request.headers.get("x-dev-access-key")).accounts()

    def open_session(token: str, me: dict, response: Response) -> dict:
        """업무 서버가 확인한 사용자로 독립 앱 세션을 만들고 HttpOnly 쿠키를 붙인다.

        Args: token 업무 서버 세션 토큰, me 업무 서버 /me 응답, response 쿠키 설정 응답.
        Returns: 토큰 없는 사용자 정보.
        Raises: HTTPException: 허용하지 않은 역할·응답 형식 오류·종료 중.
        Side Effects: 세션 메모리 추가, 쿠키 설정(경로 cfg.cookie_path).
        """
        if me.get("role") not in ALLOWED_ROLES:
            raise problem(403, "PLANNER_REQUIRED", "이 앱은 경영기획팀·경영진 계정으로 사용합니다.")
        user = me.get("user")
        if not isinstance(user, dict) or isinstance(user.get("id"), bool) or not str(user.get("id", "")).isdigit() or not isinstance(user.get("name"), str) or not user["name"].strip():
            raise problem(502, "UPSTREAM_CONTRACT", "업무 서버의 사용자 정보를 확인하지 못했습니다.")
        if closing:
            raise problem(503, "SERVER_CLOSING", "서버가 종료 중입니다. 잠시 후 다시 접속해 주세요.")
        actor = {"id": str(user["id"]), "name": user["name"], "role": me["role"]}
        sid = secrets.token_urlsafe(32)
        sessions[sid] = {"token": token, "actor": actor, "checked": time.monotonic(),
                         "expires": time.monotonic() + cfg.session_seconds, "analyses": {}, "runs": {}, "creating": 0}
        response.set_cookie("goal_session", sid, max_age=cfg.session_seconds, httponly=True, samesite="strict",
                            secure=cfg.origin.startswith("https:"), path=cfg.cookie_path)
        return actor

    @app.post("/api/auth/token")
    async def token_login(payload: TokenLogin, request: Request, response: Response):
        """같은 도메인 본 서비스에서 이미 로그인한 토큰으로 세션을 만든다(다시 로그인하지 않음).

        Args: payload 본 서비스 토큰, request 현재 요청, response 쿠키 설정 응답.
        Returns: 토큰 없는 로그인 사용자.
        Raises: HTTPException/BusinessError: 토큰 만료(401)·역할(403)·용량·업무 서버 오류.
        Side Effects: 업무 서버 /me 조회 후 세션 생성. 토큰을 발급·폐기하지 않는다(본 서비스 세션과 공유).
        """
        nonlocal pending_logins
        for sid, item in list(sessions.items()):
            if item["expires"] <= time.monotonic():
                await discard_session(sid)
        if request.cookies.get("goal_session") in sessions:
            raise problem(409, "ALREADY_LOGGED_IN", "이미 연결된 계정이 있습니다.")
        if closing or len(sessions) + pending_logins >= 16:
            raise problem(429, "SESSION_CAPACITY", "현재 접속 세션이 많습니다. 잠시 후 다시 시도해 주세요.")
        pending_logins += 1
        try:
            try:
                me = await client_factory(cfg.business_url, token=payload.token).me()
            except BusinessError as error:
                if error.status == 401:
                    raise problem(401, "LOGIN_REQUIRED", "본 서비스에서 다시 로그인해 주세요.") from None
                raise
            if not isinstance(me, dict):
                raise problem(502, "UPSTREAM_CONTRACT", "업무 서버의 사용자 정보를 확인하지 못했습니다.")
            return {"actor": open_session(payload.token, me, response)}
        finally:
            pending_logins -= 1

    @app.post("/api/auth/login")
    async def login(payload: Login, request: Request, response: Response):
        """업무 서버의 기존 개발 인증을 사용하고 HttpOnly 세션을 발급한다.

        Args: payload 계정/접근 키, request 현재 요청, response 쿠키 설정 응답.
        Returns: 토큰 없는 로그인 사용자.
        Raises: HTTPException/BusinessError: 권한·용량·로그인 오류.
        Side Effects: 예약 수를 포함한 용량 검사 후 인증 세션 생성. 실패한 발급 토큰은 가능한 경우 폐기한다.
        """
        nonlocal pending_logins
        if not cfg.dev_login:
            raise problem(403, "DEV_LOGIN_DISABLED", "개발 로그인이 꺼져 있습니다.")
        for sid, item in list(sessions.items()):
            if item["expires"] <= time.monotonic():
                await discard_session(sid)
        old_id = request.cookies.get("goal_session")
        if old_id in sessions:
            raise problem(409, "ALREADY_LOGGED_IN", "기존 계정에서 로그아웃한 뒤 다시 선택해 주세요.")
        if closing or len(sessions) + pending_logins >= 16:
            raise problem(429, "SESSION_CAPACITY", "현재 접속 세션이 많습니다. 잠시 후 다시 시도해 주세요.")
        pending_logins += 1
        issued_token = None
        accepted = False
        try:
            result = await client().login(payload.email, payload.accessKey)
            issued_token = result.get("token")
            me = result.get("me")
            if not isinstance(issued_token, str) or not issued_token or not isinstance(me, dict):
                raise problem(502, "UPSTREAM_CONTRACT", "업무 서버의 로그인 응답을 확인하지 못했습니다.")
            actor = open_session(issued_token, me, response)
            accepted = True
            return {"actor": actor}
        finally:
            pending_logins -= 1
            if not accepted and isinstance(issued_token, str) and issued_token:
                try:
                    await client_factory(cfg.business_url, token=issued_token).logout()
                except BusinessError:
                    pass

    @app.get("/api/auth/session")
    async def auth_session(request: Request):
        """현재 독립 앱 세션만 확인한다.

        Args: request 세션 쿠키.
        Returns: authenticated와 actor.
        Raises: BusinessError: 원 서버 재검증 오류.
        Side Effects: 필요시 원 서버 /me 읽기.
        """
        try:
            session = await require_session(request)
            return {"authenticated": True, "actor": session["actor"]}
        except HTTPException as error:
            if error.status_code == 401:
                return {"authenticated": False, "actor": None}
            raise

    @app.delete("/api/auth/session")
    async def logout(request: Request, response: Response):
        """진행 작업을 취소하고 양쪽 인증 세션을 종료한다.

        Args: request 쿠키, response 삭제 쿠키 응답.
        Returns: 로그아웃 상태.
        Raises: 없음. 원 서버 실패여도 앱 세션을 폐기한다.
        Side Effects: 실행 취소·메모리 삭제·원 서버 인증 종료. 업무 데이터 변경 없음.
        """
        session = await discard_session(request.cookies.get("goal_session", ""))
        if session:
            try:
                await client(session).logout()
            except BusinessError:
                pass
        response.delete_cookie("goal_session", path=cfg.cookie_path)
        return {"authenticated": False}

    @app.get("/api/workforce/baselines")
    async def workforce_baselines(request: Request, year: int = Query(ge=2000, le=2100)) -> dict:
        """기획 계정에 명시된 연도의 고정 목업 인력 기준을 제공한다.

        Args: request 현재 세션, year 조회 연도.
        Returns: 목업 출처와 전사·조직별 기준 인원·연간 단가.
        Raises: HTTPException 인증·권한 오류. BusinessError 해당 연도 기준 없음(404).
        Side Effects: 인증 권한 재검증과 승인된 목업 JSON 읽기만 수행한다. 업무 조회·모델·쓰기 없음.
        """
        await require_session(request)
        return load_workforce_baselines(year)

    @app.post("/api/workforce/simulate")
    async def workforce_simulation(payload: dict, request: Request) -> dict:
        """기획 계정의 인력 가정을 계산하고 요청한 확정 월간 손익에 증분 비용을 대조한다.

        Args: payload 수동 기준 또는 고정 목업 baselineRef·입퇴사 시나리오와 선택적 손익 comparison, request 현재 세션 요청.
        Returns: 정규화 입력과 미확정 월별·연간 인건비·M/M, 선택 시 같은 연도 월간 손익과의 가정 비교.
        Raises: HTTPException 인증·권한 오류. ValueError 입력·계산 한도 오류는 기존 핸들러에서 422로 반환한다.
        Side Effects: 고정 기준 참조 시 목업 JSON, 손익 연결 시 확정본과 월간 손익을 읽는다. 수동 계산은 필요한 권한 재검증만 수행한다.
            모델 호출·업무 저장·파일 생성 없음.
        """
        session = await require_session(request)
        comparison = validate_workforce_comparison(payload["comparison"]) if "comparison" in payload else None
        resolved, baseline_source = resolve_workforce_baseline(payload, comparison)
        result = attach_workforce_baseline(simulate_workforce(resolved), baseline_source)
        if comparison is None:
            return result
        business = client(session)
        basis = await dashboard_basis(request, business, session, result["inputs"]["year"], comparison["masterId"])
        timeline = await dashboard_timeline(business, basis)
        await check_session_after_wait(request, session)
        return attach_workforce_profit(result, timeline, comparison["organizationId"])

    @app.get("/api/bases")
    async def bases(request: Request, year: int):
        """기존 업무 API의 실제 확정 기준본을 제공한다.

        Args: request 사용자, year 업무 연도.
        Returns: 확정 목록과 미래 월을 제외한 자동 제안.
        Raises: BusinessError/HTTPException: 조회·인증 실패.
        Side Effects: 원 서버 읽기.
        """
        session = await require_session(request)
        if year < 2000 or year > 2100:
            raise problem(422, "INVALID_YEAR", "지원하는 연도는 2000~2100입니다.")
        result = await client(session).bases(year)
        await check_session_after_wait(request, session)
        return result

    async def dashboard_basis(request: Request, business: BusinessClient, session: dict, year: int, master_id: str,
                              *, select: bool = True) -> dict:
        """대시보드에서 사용하는 확정 기준과 현재 세션을 대조한다.

        Args: request 현재 요청, business 인증 업무 클라이언트, session 요청 세션,
            year 업무 연도, master_id 선택 확정본 ID, select 새 화면 선택을 조회 시작 시 기록할지 여부.
        Returns: 요청한 연도의 확정 기준본.
        Raises: HTTPException 또는 BusinessError: 인증·권한·기준본 조회 실패.
        Side Effects: 기존 확정본 목록을 읽고 화면 선택일 때만 대기 전에 세션 기준을 기록한다.
        """
        if select:
            session["workflowBasis"] = (year, master_id)
        choices = await business.bases(year)
        await check_session_after_wait(request, session)
        basis = next((item for item in choices["items"] if item["id"] == master_id), None)
        if basis is None:
            raise problem(404, "BASIS_NOT_FOUND", "선택한 연도에서 확정 마스터를 찾지 못했습니다.")
        return basis

    async def workflow_actor(request: Request, session: dict, business: BusinessClient) -> dict:
        """후속 조치에서 캐시 없이 현재 사용자와 역할을 원 서버에서 확인한다.

        Args: request 요청, session 소유 세션, business 인증 업무 클라이언트.
        Returns: 최신 actor.
        Raises: HTTPException 또는 BusinessError 인증·권한·사용자 변경.
        Side Effects: /me 조회와 세션 역할 갱신. 권한 상실 시 세션 폐기.
        """
        me = await business.me()
        await check_session_after_wait(request, session)
        upstream_user = me.get("user")
        if me.get("role") not in ALLOWED_ROLES or not isinstance(upstream_user, dict) or str(upstream_user.get("id")) != session["actor"]["id"]:
            await discard_session(request.cookies.get("goal_session", ""))
            raise problem(403, "PLANNER_REQUIRED", "후속 조치의 사용자 권한을 확인해 주세요.")
        session["actor"]["role"] = me["role"]
        session["checked"] = time.monotonic()
        return session["actor"]

    @app.get("/api/workflow/context")
    async def workflow_context(request: Request, year: int = Query(ge=2000, le=2100),
                               masterId: str = Query(pattern=r"^[1-9][0-9]{0,15}$"),
                               organizationId: str = Query(pattern=r"^[1-9][0-9]{0,18}$"),
                               requestId: str | None = Query(default=None, pattern=r"^[1-9][0-9]{0,18}$")) -> dict:
        """확정 손익 기준과 구분하여 선택 요청의 최신 제출 업무를 연다.

        Args: request 인증 요청, year 기준 연도, masterId 확정본, organizationId 조직,
            requestId 같은 연도의 선택 요청. 생략하면 확정월 월간 요청.
        Returns: 최신 제출본·요청 기간 항목·가능한 조치. 서버 상태 토큰은 제외한다.
        Raises: HTTPException 또는 BusinessError 기준·조직·인증 오류.
        Side Effects: 업무 GET과 세션 선택 범위 갱신만 수행한다.
        """
        session = await require_session(request)
        scope = (year, masterId, organizationId)
        session["workflowScope"], session["workflowBasis"] = scope, scope[:2]
        session["workflowRequestId"] = requestId
        business = client(session)
        actor = await workflow_actor(request, session, business)
        basis = await dashboard_basis(request, business, session, year, masterId, select=False)
        context = await WorkflowClient(business).context(basis, organizationId, actor["role"], request_id=requestId)
        await check_session_after_wait(request, session)
        if session.get("workflowScope") != scope or session.get("workflowBasis") != scope[:2] or session.get("workflowRequestId") != requestId:
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "선택 기준 또는 조직이 바뀌었습니다. 최신 내역을 확인해 주세요.")
        return public_context(context)

    @app.post("/api/workflow/actions/preview")
    async def workflow_preview(payload: WorkflowPreview, request: Request) -> dict:
        """사용자 입력을 실제 최신 제출본과 대조해 검토용 명령을 세션에 보관한다.

        Args: payload 대상·항목·메시지·기한·사유, request 인증 요청.
        Returns: 실제 처리 범위와 원문을 담은 미리보기.
        Raises: HTTPException 또는 BusinessError 권한·기준·항목·입력 오류.
        Side Effects: 업무 GET과 세션 메모리 보관만. 요청·선정·승인·소명 판단은 실행하지 않는다.
        """
        session = await require_session(request)
        business = client(session)
        actor = await workflow_actor(request, session, business)
        if actor["role"] != "PLANNER":
            raise problem(403, "PLANNER_REQUIRED", "후속 조치는 경영기획팀 계정으로 실행해 주세요.")
        scope = (payload.year, payload.masterId, payload.organizationId)
        if session.get("workflowScope") != scope or session.get("workflowBasis") != scope[:2] or session.get("workflowRequestId") != payload.requestId:
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "선택 기준과 조직의 최신 내역을 먼저 열어 주세요.")
        basis = await dashboard_basis(request, business, session, payload.year, payload.masterId, select=False)
        context = await WorkflowClient(business).context(basis, payload.organizationId, actor["role"], request_id=payload.requestId)
        await check_session_after_wait(request, session)
        if session.get("workflowScope") != scope or session.get("workflowBasis") != scope[:2] or session.get("workflowRequestId") != payload.requestId:
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "선택 기준 또는 조직이 바뀌었습니다. 다시 확인해 주세요.")
        prepared = prepare_action(context, payload.model_dump(), actor["id"])
        records = session.setdefault("workflowActions", {})
        if len(records) >= 50:
            expired = [key for key, value in records.items() if value["prepared"].expires_at < datetime.now(timezone.utc)]
            for key in expired:
                if records[key]["status"] != "EXECUTING":
                    records.pop(key)
        if len(records) >= 50:
            raise problem(429, "PREVIEW_LIMIT", "열린 미리보기가 많습니다. 잠시 후 다시 확인해 주세요.")
        records[prepared.identifier] = {"prepared": prepared, "status": "PREPARED"}
        return json.loads(prepared.public_json)

    def workflow_record(session: dict, preview_id: str) -> dict:
        """현재 세션이 소유한 미리보기만 찾는다.

        Args: session 인증 세션, preview_id 불투명 미리보기 식별자.
        Returns: 내부 처리 상태.
        Raises: HTTPException 다른 세션 또는 없는 미리보기.
        Side Effects: 없음.
        """
        record = session.get("workflowActions", {}).get(preview_id)
        if record is None:
            raise problem(404, "PREVIEW_NOT_FOUND", "현재 세션의 미리보기를 찾지 못했습니다.")
        return record

    @app.get("/api/workflow/actions/{preview_id}")
    async def workflow_status(preview_id: str, request: Request) -> dict:
        """재전송 없이 세션 미리보기의 처리 상태를 확인한다.

        Args: preview_id 미리보기 ID, request 인증 요청.
        Returns: 검토 원문·현재 상태·완료 결과.
        Raises: HTTPException 또는 BusinessError 인증·소유권 오류.
        Side Effects: 메모리와 인증 상태 읽기만 수행한다.
        """
        session = await require_session(request)
        record = workflow_record(session, preview_id)
        return {**json.loads(record["prepared"].public_json), "status": record["status"],
                **({"result": record["result"]} if "result" in record else {})}

    @app.post("/api/workflow/actions/{preview_id}/execute")
    async def workflow_execute(preview_id: str, payload: WorkflowExecute, request: Request) -> dict:
        """최종 확인한 명령을 최신 권한·기준·상태 재검증 후 한 번만 실행한다.

        Args: preview_id 세션 미리보기, payload 명시적 확인, request 인증 요청.
        Returns: 원 서버가 성공을 확인한 완료 결과. 중복 호출은 보관 결과를 반환한다.
        Raises: HTTPException 또는 BusinessError 권한·만료·변경·중복 실행·결과 불확실.
        Side Effects: 확인한 항목 선정·승인, 소명 요청·판단 또는 제출본 승인·재제출을 원 서버에 기록한다. 자동 재시도·모델 실행 없음.
        """
        session = await require_session(request)
        record = workflow_record(session, preview_id)
        if record["status"] == "COMPLETED":
            return record["result"]
        if record["status"] != "PREPARED":
            code = "ACTION_OUTCOME_UNKNOWN" if record["status"] == "UNKNOWN" else "ACTION_NOT_READY"
            raise problem(409, code, "처리 상태를 다시 조회해 주세요. 같은 요청을 자동 재전송하지 않습니다.")
        prepared = record["prepared"]
        if session.get("workflowScope") != prepared.scope or session.get("workflowBasis") != prepared.scope[:2] or session.get("workflowRequestId") != prepared.request_id:
            record["status"] = "INVALIDATED"
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "선택 기준 또는 조직이 바뀌었습니다. 새 미리보기를 확인해 주세요.")
        record["status"] = "EXECUTING"
        sent = False
        try:
            business = client(session)
            actor = await workflow_actor(request, session, business)
            if actor["role"] != "PLANNER":
                raise problem(403, "PLANNER_REQUIRED", "후속 조치는 경영기획팀 계정으로 실행해 주세요.")
            choices = await business.bases(prepared.scope[0])
            basis = next((row for row in choices["items"] if row["id"] == prepared.scope[1]), None)
            if basis is None:
                raise problem(409, "WORKFLOW_SCOPE_CHANGED", "선택 확정본을 다시 확인해 주세요.")
            workflow = WorkflowClient(business)
            context = await workflow.context(basis, prepared.scope[2], actor["role"], request_id=prepared.request_id)
            await check_session_after_wait(request, session)
            verify_prepared(prepared, context, actor["id"])
            if session.get("workflowScope") != prepared.scope or session.get("workflowBasis") != prepared.scope[:2] or session.get("workflowRequestId") != prepared.request_id:
                raise problem(409, "WORKFLOW_SCOPE_CHANGED", "선택 기준 또는 조직이 바뀌었습니다. 다시 확인해 주세요.")
            sent = True
            upstream = await workflow.request("POST", prepared.path, body=json.loads(prepared.command_json), idempotency_key=prepared.idempotency_key)
            verify_action_response(prepared, upstream)
            public = json.loads(prepared.public_json)
            result = {"previewId": preview_id, "status": "COMPLETED", "action": public["action"],
                      "message": {"REQUEST_EXPLANATION": "소명을 요청했습니다.", "REQUEST_RESUBMISSION": "재제출을 요청했습니다.",
                                  "REJECT_SUBMISSION": "재제출을 요청했습니다.", "SELECT_REVIEW_ITEMS": "소명 대상을 선정했습니다.",
                                  "APPROVE_REVIEW_ITEMS": "검토 항목을 승인했습니다.", "EXCLUDE_REVIEW_ITEMS": "소명 없이 승인했습니다.",
                                  "ACCEPT_EXPLANATION": "소명을 수락했습니다.", "REQUEST_EXPLANATION_AGAIN": "소명을 다시 요청했습니다.",
                                  "APPROVE_SUBMISSION": "제출본을 승인했습니다."}[public["action"]]}
            record.update(status="COMPLETED", result=result)
            return result
        except BaseException as error:
            known_rejection = isinstance(error, BusinessError) and 400 <= error.status < 500
            record["status"] = "UNKNOWN" if sent and not known_rejection else "INVALIDATED"
            if record["status"] == "UNKNOWN" and isinstance(error, Exception):
                raise problem(502, "ACTION_OUTCOME_UNKNOWN", "업무 서버의 처리 결과를 확인하지 못했습니다. 최신 상태를 조회해 주세요.") from None
            raise

    @app.get("/api/workflow/requests")
    async def submission_requests(request: Request, year: int = Query(ge=2000, le=2100),
                                  masterId: str = Query(pattern=r"^[1-9][0-9]{0,15}$"),
                                  requestId: str | None = Query(default=None, pattern=r"^[1-9][0-9]{0,18}$")) -> dict:
        """조직을 선택하기 전에도 연간·월간 제출 업무 목록을 연다.

        Args: request 인증 요청, year 조회 연도, masterId 손익 기준, requestId 선택 요청.
        Returns: 요청 목록·담당자·기한·제출 상태.
        Raises: HTTPException 또는 BusinessError 권한·조회·기준 변경.
        Side Effects: GET과 세션 기준 선택만. 발송하지 않는다.
        """
        session = await require_session(request)
        scope = (year, masterId)
        session["requestCenterBasis"], session["workflowBasis"] = scope, scope
        business = client(session)
        actor = await workflow_actor(request, session, business)
        basis = await dashboard_basis(request, business, session, year, masterId, select=False)
        overview = await request_overview(WorkflowClient(business), basis, actor["role"], requestId)
        await check_session_after_wait(request, session)
        if session.get("requestCenterBasis") != scope or session.get("workflowBasis") != scope:
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "손익 기준이 바뀌었습니다. 요청 목록을 다시 확인해 주세요.")
        return request_public(overview)

    async def request_preview_context(request: Request, session: dict, business: BusinessClient,
                                      actor: dict, year: int, master_id: str, kind: str, month: int | None) -> dict:
        """동일 기간 요청을 찾아 대상 추가 검증에 필요한 상세까지 조회한다.

        Args: request 인증 요청, session 세션, business 연결, actor 사용자, year/master_id 기준, kind/month 업무 기간.
        Returns: 대상 추가 상세가 포함된 최신 목록.
        Raises: HTTPException 또는 BusinessError 권한·기준·조회 오류.
        Side Effects: GET만.
        """
        if actor["role"] != "PLANNER":
            raise problem(403, "PLANNER_REQUIRED", "제출 요청은 경영기획팀 계정에서 작성해 주세요.")
        scope = (year, master_id)
        if session.get("requestCenterBasis") != scope or session.get("workflowBasis") != scope:
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "현재 기준의 요청 목록을 먼저 열어 주세요.")
        basis = await dashboard_basis(request, business, session, year, master_id, select=False)
        workflow_client = WorkflowClient(business)
        overview = await request_overview(workflow_client, basis, actor["role"])
        existing = next((row for row in overview["requests"] if row["type"] == kind and row["month"] == month), None)
        if existing:
            overview = await request_overview(workflow_client, basis, actor["role"], existing["id"])
        await check_session_after_wait(request, session)
        if session.get("requestCenterBasis") != scope or session.get("workflowBasis") != scope:
            raise problem(409, "WORKFLOW_SCOPE_CHANGED", "손익 기준이 바뀌었습니다. 다시 확인해 주세요.")
        return overview

    @app.post("/api/workflow/requests/preview")
    async def preview_submission_request(payload: SubmissionRequestPreview, request: Request) -> dict:
        """발송 대상·기간·원문을 확정해 검토용 미리보기만 보관한다.

        Args: payload 사용자 입력, request 인증 요청.
        Returns: 10분 유효 미리보기.
        Raises: HTTPException 또는 BusinessError 입력·대상·상태 오류.
        Side Effects: 원 서버 GET 및 세션 메모리만. 요청 발송 없음.
        """
        session = await require_session(request)
        business = client(session)
        actor = await workflow_actor(request, session, business)
        context = await request_preview_context(request, session, business, actor, payload.year,
                                                payload.masterId, payload.type, payload.month)
        prepared = prepare_request(context, payload.model_dump(), actor["id"])
        records = session.setdefault("submissionRequestActions", {})
        for key in [key for key, row in records.items() if row["status"] != "EXECUTING" and row["prepared"].expires_at < datetime.now(timezone.utc)]:
            records.pop(key)
        if len(records) >= 50:
            raise problem(429, "PREVIEW_LIMIT", "열린 미리보기가 많습니다. 잠시 후 다시 확인해 주세요.")
        records[prepared.identifier] = {"prepared": prepared, "status": "PREPARED"}
        return json.loads(prepared.public_json)

    def submission_request_record(session: dict, identifier: str) -> dict:
        """현재 세션 소유의 발송 미리보기만 찾는다.

        Args: session 인증 세션, identifier 미리보기 ID.
        Returns: 보관된 실행 상태.
        Raises: HTTPException 미리보기 없음.
        Side Effects: 없음.
        """
        record = session.get("submissionRequestActions", {}).get(identifier)
        if record is None:
            raise problem(404, "PREVIEW_NOT_FOUND", "현재 세션의 발송 미리보기를 찾지 못했습니다.")
        return record

    @app.get("/api/workflow/requests/actions/{preview_id}")
    async def submission_request_status(preview_id: str, request: Request) -> dict:
        """중복 발송 없이 요청 처리 결과만 읽는다.

        Args: preview_id 미리보기 ID, request 인증 요청.
        Returns: 검토 원문·처리 상태·확인된 결과.
        Raises: HTTPException 또는 BusinessError 인증·소유권 오류.
        Side Effects: 세션 읽기만.
        """
        session = await require_session(request)
        record = submission_request_record(session, preview_id)
        return {**json.loads(record["prepared"].public_json), "status": record["status"],
                **({"result": record["result"]} if "result" in record else {})}

    @app.post("/api/workflow/requests/actions/{preview_id}/execute")
    async def execute_submission_request(preview_id: str, payload: WorkflowExecute, request: Request) -> dict:
        """명시적으로 확인한 요청을 최신 상태와 대조한 뒤 한 번만 발송한다.

        Args: preview_id 검토한 미리보기, payload confirm=true, request 인증 요청.
        Returns: 확인된 요청 ID와 완료 상태.
        Raises: HTTPException 또는 BusinessError 만료·권한·변경·불확실 결과.
        Side Effects: 신규 요청 생성 또는 대상 추가. 재전송 없이 불확실 상태를 보관한다.
        """
        session = await require_session(request)
        record = submission_request_record(session, preview_id)
        if record["status"] == "COMPLETED":
            return record["result"]
        if record["status"] != "PREPARED":
            raise problem(409, "ACTION_NOT_READY", "처리 상태를 먼저 확인해 주세요. 같은 요청은 다시 발송하지 않습니다.")
        prepared = record["prepared"]
        record["status"], sent = "EXECUTING", False
        try:
            public = json.loads(prepared.public_json)
            business = client(session)
            actor = await workflow_actor(request, session, business)
            context = await request_preview_context(request, session, business, actor, prepared.scope[0],
                                                    prepared.scope[1], public["type"], public["month"])
            verify_request(prepared, context, actor["id"])
            sent = True
            upstream = await WorkflowClient(business).request("POST", prepared.path,
                body=json.loads(prepared.command_json), idempotency_key=prepared.idempotency_key)
            request_id = verify_request_response(prepared, upstream)
            result = {"previewId": preview_id, "requestId": request_id, "status": "COMPLETED",
                      "operation": public["operation"], "message": "제출 요청을 발송했습니다." if public["operation"] == "CREATE_REQUEST" else "추가 조직에 제출을 요청했습니다."}
            record.update(status="COMPLETED", result=result)
            return result
        except BaseException as error:
            known_rejection = isinstance(error, BusinessError) and 400 <= error.status < 500
            record["status"] = "UNKNOWN" if sent and not known_rejection else "INVALIDATED"
            if record["status"] == "UNKNOWN" and isinstance(error, Exception):
                raise problem(502, "ACTION_OUTCOME_UNKNOWN", "발송 결과를 확인하지 못했습니다. 요청 목록에서 처리 상태를 확인해 주세요.") from None
            raise

    @app.get("/api/dashboard")
    async def dashboard(
        request: Request,
        year: int = Query(ge=2000, le=2100),
        masterId: str = Query(pattern=r"^[1-9][0-9]{0,15}$"),
    ) -> dict:
        """사용자가 선택한 확정본의 조회용 대시보드를 반환한다.

        Args: request 현재 사용자 세션, year 업무 연도, masterId 선택 확정 기준본 ID.
        Returns: 선택 기준본의 월간 실적·조직별 상태와 별도 연간 전망 요약.
        Raises: HTTPException 또는 BusinessError: 인증·권한·확정본 조회·기준 불일치 오류.
        Side Effects: 기존 업무 API 조회만 수행한다. 분석 생성·모델 호출·파일 저장 없음.
        """
        session = await require_session(request)
        business = client(session)
        basis = await dashboard_basis(request, business, session, year, masterId)
        overview = await dashboard_overview(business, basis)
        await check_session_after_wait(request, session)
        return overview

    @app.get("/api/dashboard/timeline")
    async def timeline(
        request: Request,
        year: int = Query(ge=2000, le=2100),
        masterId: str = Query(pattern=r"^[1-9][0-9]{0,15}$"),
    ) -> dict:
        """선택 연도의 월별 확정 손익을 출처가 구분된 관제 시계열로 반환한다.

        Args: request 현재 사용자 세션, year 업무 연도, masterId 조회 범위의 기준 확정본.
        Returns: 월별 확정본·계획·실적·차액과 조회 상태를 가진 12개월 시계열.
        Raises: HTTPException 또는 BusinessError 인증·권한·확정본 오류.
        Side Effects: 기존 업무 API 읽기만 수행한다. 모델 호출·업무 저장·파일 생성 없음.
        """
        session = await require_session(request)
        business = client(session)
        basis = await dashboard_basis(request, business, session, year, masterId)
        result = await dashboard_timeline(business, basis)
        await check_session_after_wait(request, session)
        return result

    @app.get("/api/dashboard/explanations/{explanation_id}")
    async def dashboard_explanation(
        explanation_id: str,
        request: Request,
        year: int = Query(ge=2000, le=2100),
        masterId: str = Query(pattern=r"^[1-9][0-9]{0,15}$"),
        organizationId: str = Query(pattern=r"^[1-9][0-9]{0,18}$"),
    ) -> dict:
        """같은 확정본과 조직에 연결된 수락 소명 한 건의 원문을 조회한다.

        Args: explanation_id 수락 소명 ID, request 인증 요청, year 업무 연도,
            masterId 선택 확정본, organizationId 화면에서 선택한 조직.
        Returns: 원문과 대조에 필요한 기준본·월·조직·소명 식별자.
        Raises: HTTPException 또는 BusinessError: 인증·권한·기준 또는 소명 불일치.
        Side Effects: 기존 업무 조회만 실행한다. 모델 호출과 업무 상태 변경 없음.
        """
        session = await require_session(request)
        business = client(session)
        basis = await dashboard_basis(request, business, session, year, masterId)
        observation = await business.query(
            "explanations",
            {"comparison": "ACTUAL_VS_PLAN", "organizationId": organizationId, "explanationId": explanation_id},
            basis,
        )
        await check_session_after_wait(request, session)
        card = observation["data"]["items"][0]
        return {"masterId": basis["id"], "year": basis["year"], "month": basis["month"],
                "comparison": "ACTUAL_VS_PLAN", "organizationId": card["organization"]["id"],
                "explanationId": card["explanationId"], "reason": card["answer"]}

    @app.post("/api/analyses", status_code=201)
    async def create_analysis(payload: CreateAnalysis | CreatePnlQuery, request: Request):
        """확정 마스터를 고정하고 손익 조회 또는 무후보 목표 검토안을 만든다.

        Args: payload 선택 마스터와 조회 모드 또는 목표·시나리오, request 사용자.
        Returns: 조회 기준 또는 서버 계산을 포함한 목표 분석.
        Raises: HTTPException/ValueError/BusinessError: 입력·권한·데이터 오류.
        Side Effects: 업무 API 읽기와 앱 세션 메모리 생성.
        """
        session = await require_session(request)
        if len(session["analyses"]) + session.get("creating", 0) >= 10:
            raise problem(429, "ANALYSIS_CAPACITY", "한 세션에서는 검토안 10개까지 만들 수 있습니다.")
        if isinstance(payload, CreatePnlQuery):
            session["creating"] += 1
            try:
                choices = await client(session).bases(payload.year)
                await check_session_after_wait(request, session)
            finally:
                session["creating"] -= 1
            master = next((item for item in choices["items"] if item["id"] == payload.masterId), None)
            if master is None:
                raise problem(404, "BASIS_NOT_FOUND", "선택한 연도에서 확정 마스터를 찾지 못했습니다.")
            basis = {**master, "capturedAt": datetime.now(timezone.utc).isoformat()}
            analysis = {"id": str(uuid4()), "revision": 1, "mode": payload.mode, "basis": basis,
                        "goal": None, "currentProfitWon": None, "metrics": None, "scenario": None,
                        "candidates": [], "candidateIds": [], "scenarios": [], "warnings": [], "history": [],
                        "answer": None, "evidence": [], "missingInformation": []}
            session["analyses"][analysis["id"]] = analysis
            return public_analysis(analysis)
        goal = payload.model_dump(include={"targetProfitEok", "marginPercent", "protectPeople", "protectRD"})
        calculate("0", goal, [], payload.scenario, [])
        session["creating"] = session.get("creating", 0) + 1
        try:
            snapshot = await client(session).snapshot(payload.masterId, payload.year)
            await check_session_after_wait(request, session)
        finally:
            session["creating"] -= 1
        result = calculate(snapshot["currentProfitWon"], goal, [], payload.scenario, [])
        evidence = {"id": "ev-" + uuid4().hex[:12], "tool": "company_pnl", "label": "선택 확정본의 연간 손익 전망",
                    "data": snapshot["pnl"], "capturedAt": snapshot["basis"]["capturedAt"], "source": {"path": "/api/v1/home/pnl", "params": {"period": "YEAR", "year": payload.year, "month": snapshot["basis"]["month"], "masterId": payload.masterId}}}
        analysis = {"id": str(uuid4()), "revision": 1, "basis": snapshot["basis"], "goal": goal,
                    "currentProfitWon": snapshot["currentProfitWon"], "scenario": payload.scenario, "candidateIds": [],
                    "answer": None, "decisionBrief": None, "evidence": [evidence], "history": [], "missingInformation": [],
                    "_calculationWarnings": list(result["warnings"]), **result}
        analysis["warnings"] = list(dict.fromkeys(analysis["warnings"] + [snapshot["basis"].get("comparisonNote", "계획 비교는 업무 API의 조회 시점 기준입니다.")]))
        session["analyses"][analysis["id"]] = analysis
        return public_analysis(analysis)

    @app.get("/api/analyses")
    async def analyses(request: Request):
        """현재 사용자 세션의 검토안 이력을 반환한다.

        Args: request 사용자.
        Returns: 기준·목표·revision·생성 시각 요약.
        Raises: HTTPException: 인증 오류.
        Side Effects: 세션 메모리 읽기.
        """
        session = await require_session(request)
        keys = ("id", "revision", "basis", "goal", "metrics", "scenario", "mode")
        return {"items": [{k: a[k] for k in keys if k in a} for a in reversed(list(session["analyses"].values()))]}

    @app.get("/api/analyses/{identifier}")
    async def analysis_detail(identifier: str, request: Request):
        """소유 검토안의 최신 revision을 반환한다.

        Args: identifier 분석 ID, request 사용자.
        Returns: 공개 분석.
        Raises: HTTPException: 인증/소유권 오류.
        Side Effects: 세션 메모리 읽기.
        """
        return public_analysis(get_analysis(await require_session(request), identifier))

    @app.post("/api/analyses/{identifier}/calculate")
    async def recalculate(identifier: str, payload: Recalculate, request: Request):
        """사용자가 명시한 가정만 새 revision으로 계산한다.

        Args: identifier 분석, payload 변경과 이전 revision, request 사용자.
        Returns: 이전 계산 경고를 현재 계산 경고로 교체하고 조회 범위 경고를 유지한 새 분석.
        Raises: HTTPException/ValueError: 경합·가정·계산 오류.
        Side Effects: 검증 후 메모리 분석 교체. DB 변경 없음.
        """
        session = await require_session(request)
        original = get_analysis(session, identifier, payload.expectedRevision)
        require_goal(original)
        changed = deepcopy(original)
        for key in ("targetProfitEok", "marginPercent", "protectPeople", "protectRD"):
            value = getattr(payload, key)
            if value is not None:
                changed["goal"][key] = value
        if payload.scenario is not None:
            changed["scenario"] = payload.scenario
        candidates = {c["id"]: c for c in changed["candidates"]}
        for assumption in payload.candidateAssumptions or []:
            if assumption.id not in candidates:
                raise problem(422, "UNKNOWN_CANDIDATE", "현재 분석의 후보를 선택해 주세요.")
            candidates[assumption.id].update(amountEok=assumption.amountEok, alreadyIncluded=False, status="USER_ASSUMPTION", category=assumption.category)
        if payload.candidateIds is not None:
            changed["candidateIds"] = payload.candidateIds
        result = calculate(changed["currentProfitWon"], changed["goal"], changed["candidates"], changed["scenario"], changed["candidateIds"])
        previous_warnings = original.get("_calculationWarnings")
        if previous_warnings is None:
            previous_warnings = calculate(original["currentProfitWon"], original["goal"], original["candidates"], original["scenario"], original.get("candidateIds", []))["warnings"]
        warnings = [warning for warning in changed["warnings"] if warning not in previous_warnings]
        changed.update(result)
        changed["_calculationWarnings"] = list(result["warnings"])
        changed["warnings"] = list(dict.fromkeys(warnings + result["warnings"]))
        changed["revision"] += 1
        changed["answer"] = None
        changed["decisionBrief"] = None
        changed["answerEvidenceIds"] = []
        changed["answerFacts"] = []
        changed.pop("monthlyPnlEvidenceId", None)
        changed["missingInformation"] = []
        changed["history"] = []
        changed["evidence"] = [e for e in changed["evidence"] if e["tool"] != "calculate_scenarios"]
        session["analyses"][identifier] = changed
        return public_analysis(changed)

    def settle_run(session: dict, analysis: dict, run: dict, working: dict | None = None) -> None:
        """실행 종료를 한 번만 반영하고 실패·시작 전 취소에도 busy를 해제한다.

        Args: session 소유 세션, analysis 실행 전 객체, run 실행 상태, working 검토한 결과 또는 초기화 실패의 None.
        Returns: 없음.
        Raises: 없음. 정상 JSON 분석 객체를 전제로 한다.
        Side Effects: 유효한 소유 세션에만 새 revision을 반영하고 작업 메모리를 해제한다.
        """
        if run["status"] not in {"COMPLETED", "PARTIAL", "FAILED"}:
            run.update(status="FAILED", phase="DONE", error="실행이 취소되었습니다. 다시 요청해 주세요.")
        if analysis.get("busy") == run["id"]:
            if session_is_live(session) and session["analyses"].get(analysis["id"]) is analysis:
                result = working if working is not None else deepcopy(analysis)
                if run["status"] == "FAILED":
                    result.update(answer=None, answerEvidenceIds=[], answerFacts=[], missingInformation=[], decisionBrief=None)
                    result.pop("followupEvidenceId", None)
                result.pop("busy", None)
                result["revision"] = analysis["revision"] + 1
                session["analyses"][analysis["id"]] = result
                run["analysis"] = public_analysis(result)
            analysis.pop("busy", None)
        tasks.pop(run["id"], None)

    async def execute_run(session: dict, analysis: dict, run: dict, message: str, actor_role: str) -> None:
        """요청을 백그라운드에서 실행하고 같은 검토안에 원자적으로 반영한다.

        Args: session 소유자, analysis 실행 대상, run 진행 결과, message 요청,
            actor_role 작업 시작 시 서버에서 확인한 역할.
        Returns: 없음.
        Raises: CancelledError: 로그아웃·서버 종료 취소.
        Side Effects: 실제 LangGraph/읽기 API 실행과 메모리 revision 증가.
        """
        working = None
        try:
            working = deepcopy(analysis)
            working.update(answer=None, answerEvidenceIds=[], answerFacts=[], missingInformation=[], decisionBrief=None)
            await Agent(cfg, client(session), working, run, provider, actor_role=actor_role).execute(message)
        except asyncio.CancelledError:
            run.update(status="FAILED", phase="DONE", error="로그아웃 또는 서버 종료로 실행을 취소했습니다.")
            raise
        except Exception:
            run.update(status="FAILED", phase="DONE", error="실행 준비 중 오류가 발생했습니다. 다시 요청해 주세요.")
        finally:
            settle_run(session, analysis, run, working)

    def run_finished(task: asyncio.Task, session: dict, analysis: dict, run: dict) -> None:
        """코루틴이 시작되기 전에 취소된 경우에도 종료 상태와 busy를 정리한다.

        Args: task 완료한 작업, session 소유자, analysis 시작 전 객체, run 실행 기록.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 완료 예외를 회수하고 미정리 실행을 한 번만 확정한다.
        """
        if not task.cancelled():
            task.exception()
        settle_run(session, analysis, run)

    @app.post("/api/analyses/{identifier}/chat", status_code=202)
    async def chat(identifier: str, payload: Chat, request: Request):
        """세션 권한과 revision을 확인한 뒤 실제 Agent 작업을 시작한다.

        Args: identifier 분석, payload 사용자 요청, request 사용자.
        Returns: 실행 ID와 초기 상태.
        Raises: HTTPException: 경합·용량·모델 설정 오류.
        Side Effects: LangGraph 비동기 작업 생성. 외부 발송·DB 쓰기 없음.
        """
        session = await require_session(request)
        analysis = get_analysis(session, identifier, payload.expectedRevision)
        if not payload.message.strip():
            raise problem(422, "EMPTY_REQUEST", "검토할 요청을 입력해 주세요.")
        if payload.focusSignalId and payload.selectedExplanation:
            raise problem(422, "CONFLICTING_FOCUS", "소명 추적과 관제 소명 중 한 가지 대상을 선택해 주세요.")
        actor_role = session["actor"]["role"]
        if analysis.get("mode") == "PNL_QUERY" and workflow_write_requested(payload.message, analysis):
            actor = await workflow_actor(request, session, client(session))
            analysis = get_analysis(session, identifier, payload.expectedRevision)
            actor_role = actor["role"]
            read_only_workflow = actor_role == "EXECUTIVE"
        else:
            read_only_workflow = False
        focus = focus_signal_context(analysis["evidence"], analysis["basis"], payload.focusSignalId) if payload.focusSignalId else {}
        if payload.selectedExplanation:
            focus["selectedExplanation"] = payload.selectedExplanation.model_dump()
        if payload.workforceContext is not None:
            if analysis.get("mode") != "PNL_QUERY":
                raise problem(422, "WORKFORCE_CONTEXT_UNAVAILABLE", "인력 대화 문맥은 손익 조회 화면에서만 사용할 수 있습니다.")
            focus["workforceContext"] = validate_workforce_context(payload.workforceContext)
        if not cfg.api_key and provider is None and not read_only_workflow:
            raise problem(503, "MODEL_NOT_CONFIGURED", "서버의 OPENAI_API_KEY를 설정해 주세요. 계산·조회는 사용할 수 있습니다.")
        if len(tasks) >= 4 or len(session["runs"]) >= 60:
            raise problem(429, "RUN_CAPACITY", "진행 중인 실행 또는 세션 기록이 많습니다. 완료 후 다시 시도해 주세요.")
        rid = str(uuid4())
        for previous_run in session["runs"].values():
            if previous_run.get("analysisId") == identifier:
                previous_run.pop("analysis", None)
        run = {"id": rid, "analysisId": identifier, "status": "QUEUED", "phase": "QUEUED", "trace": [], "actions": [],
               "preserveWorkspace": payload.preserveWorkspace, "usage": {"inputTokens": 0, "outputTokens": 0}, **focus}
        session["runs"][rid] = run
        analysis["busy"] = rid
        task = asyncio.create_task(execute_run(session, analysis, run, payload.message.strip(), actor_role))
        tasks[rid] = task
        task.add_done_callback(partial(run_finished, session=session, analysis=analysis, run=run))
        return {"id": rid, "status": "QUEUED"}

    @app.get("/api/runs/{identifier}")
    async def run_detail(identifier: str, request: Request):
        """소유자의 실제 모델·도구 진행과 결과만 반환한다.

        Args: identifier 실행 ID, request 사용자.
        Returns: 실행 결과.
        Raises: HTTPException: 인증·다른 사용자 실행 접근.
        Side Effects: 메모리 읽기.
        """
        session = await require_session(request)
        if identifier not in session["runs"]:
            raise problem(404, "RUN_NOT_FOUND", "현재 세션의 실행을 찾을 수 없습니다.")
        return deepcopy(session["runs"][identifier])

    @app.get("/api/analyses/{identifier}/report")
    async def report(identifier: str, request: Request, format: str = "json", expectedRevision: int | None = None):
        """현재 기준의 월간 보고 또는 목표 계산 검토서를 생성한다.

        Args: identifier 분석, request 사용자, format json 또는 html, expectedRevision 선택한 문서 버전.
        Returns: 월간 보고 JSON, 목표 검토 JSON 또는 목표 검토 다운로드 HTML.
        Raises: HTTPException: 인증·형식 오류. ValueError: 월간 조회 근거 누락·기준 불일치.
        Side Effects: 파일 저장 없는 메모리 렌더링.
        """
        stored = get_analysis(await require_session(request), identifier, expectedRevision, require_idle=True)
        if stored.get("mode") == "PNL_QUERY":
            if format != "json":
                raise problem(422, "INVALID_FORMAT", "월간 보고는 현재 화면 미리보기와 JSON 조회를 지원합니다.")
            return monthly_report_data(public_analysis(stored))
        require_goal(stored)
        analysis = public_analysis(stored)
        if format == "html":
            return HTMLResponse(render_report(analysis), headers={"Content-Disposition": 'attachment; filename="goal-decision-report.html"'})
        if format != "json":
            raise problem(422, "INVALID_FORMAT", "json 또는 html 형식만 지원합니다.")
        return report_data(analysis)

    @app.get("/api/analyses/{identifier}/report-templates")
    async def report_templates(identifier: str, request: Request, limit: int = Query(default=20, ge=1, le=100), cursor: str | None = None):
        """현재 검토안 소유자에게 기존 업무 서버의 저장된 보고서 틀을 제공한다.

        Args: identifier 검토안, request 세션, limit 페이지 크기, cursor 기존 업무 API 커서.
        Returns: items·nextCursor와 조회 경고·출처·revision.
        Raises: HTTPException/BusinessError: 인증·실행 중·revision 변경·조회 실패.
        Side Effects: 기존 보고서 틀 GET만 수행한다. 틀이나 데이터를 저장하지 않는다.
        """
        session = await require_session(request)
        analysis = get_analysis(session, identifier, require_idle=True)
        revision = analysis["revision"]
        args = {"limit": limit}
        if cursor is not None:
            args["cursor"] = cursor
        result = await client(session).query("report_templates", args, analysis["basis"])
        await check_session_after_wait(request, session)
        get_analysis(session, identifier, revision, require_idle=True)
        return {**result["data"], "source": result["source"], "warnings": result.get("warnings", []), "revision": revision}

    @app.post("/api/analyses/{identifier}/template-preview")
    async def template_preview(identifier: str, payload: TemplateRequest, request: Request):
        """저장된 틀·고정 기준·동일 revision으로 업무 보고서 미리보기를 조회한다.

        Args: identifier 검토안, payload 저장 틀 ID·버전·revision, request 세션.
        Returns: 기존 업무 API가 계산한 미리보기와 선택 revision.
        Raises: HTTPException/BusinessError: 권한·기준·실행 중·조회 도중 revision 변경.
        Side Effects: 업무 보고서 읽기만 수행한다. 사용자 SQL·업무 저장을 허용하지 않는다.
        """
        session = await require_session(request)
        analysis = get_analysis(session, identifier, payload.expectedRevision, require_idle=True)
        result = await client(session).template_preview(payload.templateId, payload.version, analysis["basis"])
        await check_session_after_wait(request, session)
        get_analysis(session, identifier, payload.expectedRevision, require_idle=True)
        return {**result, "revision": payload.expectedRevision}

    @app.post("/api/analyses/{identifier}/template-export")
    async def template_export(identifier: str, payload: TemplateRequest, request: Request):
        """기존 보고서 틀의 XLSX를 현재 revision과 같은 고정 기준으로 내려준다.

        Args: identifier 검토안, payload 틀 ID·버전·revision, request 세션.
        Returns: 안전한 파일명과 revision 헤더를 가진 XLSX 응답.
        Raises: HTTPException/BusinessError: 권한·기준·동시 수정·내보내기 조회 실패.
        Side Effects: 기존 읽기 전용 보고서 내보내기 API 호출. 서버 파일·업무 DB 생성 없음.
        """
        session = await require_session(request)
        analysis = get_analysis(session, identifier, payload.expectedRevision, require_idle=True)
        result = await client(session).template_export(payload.templateId, payload.version, analysis["basis"])
        await check_session_after_wait(request, session)
        get_analysis(session, identifier, payload.expectedRevision, require_idle=True)
        return Response(content=result["content"], media_type=result["mediaType"], headers={
            "Content-Disposition": f'attachment; filename="goal-report-template-{payload.templateId}.xlsx"',
            "X-Analysis-Revision": str(payload.expectedRevision),
        })

    @app.post("/api/analyses/{identifier}/draft")
    async def draft(identifier: str, payload: Draft, request: Request):
        """사용자가 검토할 요청 초안을 만든다.

        Args: identifier 분석, payload 대상·선택 revision, request 사용자.
        Returns: 초안과 revision, 손익 조회에서는 검증된 소명과 조치 제안.
        Raises: HTTPException: 인증·소유권 오류. ValueError: 소명 초안 근거 누락·기준 불일치.
        Side Effects: 없음. 실제 발송·업무 저장을 하지 않는다.
        """
        stored = get_analysis(await require_session(request), identifier, payload.expectedRevision, require_idle=True)
        if stored.get("mode") == "PNL_QUERY":
            evidence = current_followup(stored)
            data = deepcopy(evidence["data"])
            return {"text": request_text(data), "revision": stored["revision"],
                    "followup": data, "evidenceId": evidence["id"]}
        require_goal(stored)
        analysis = public_analysis(stored)
        return {"text": request_draft(analysis, payload.audience), "revision": analysis["revision"]}

    app.mount("/", StaticFiles(directory=web, html=True, check_dir=False), name="web")
    return app


app = create_app()
