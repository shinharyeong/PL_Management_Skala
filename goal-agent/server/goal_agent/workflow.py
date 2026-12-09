"""확정 손익과 분리한 최신 제출본의 후속 조치 조회·검토·실행 계약."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import asyncio
import hashlib
import json
import re
from typing import Any
from uuid import uuid4

import httpx

from .business import BusinessClient, BusinessError, MAX_RESPONSE_BYTES, _identifier, _object, _objects
from .chat_context import split_dashboard_prompt

ITEM_ACTIONS = ("SELECT_REVIEW_ITEMS", "APPROVE_REVIEW_ITEMS", "EXCLUDE_REVIEW_ITEMS", "REQUEST_EXPLANATION",
                "ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN")
SUBMISSION_ACTIONS = ("APPROVE_SUBMISSION", "REJECT_SUBMISSION", "REQUEST_RESUBMISSION")
WORKFLOW_ACTIONS = (*ITEM_ACTIONS, *SUBMISSION_ACTIONS)

_CHAT_WORKFLOW_WRITE = re.compile(
    r"(?:재제출|재상신|다시(?:제출하|내)(?:라고|달라고)|소명(?:을)?(?:요청|재요청|수락)|"
    r"제출(?:본|요청)|승인|반려|수락|업무요청)"
    r"(?:요청|을|를|로|좀|새로|지금|바로|다시|미리보기|초안|하도록|하라고|해달라고){0,6}"
    r"(?:(?:진행|실행|처리|작성|만들어|보내|발송|전송|올려)?(?:해|하여)?"
    r"(?:줘|주세요|주십시오|줄래|주실|주시|줄수|주면|달라|달라고|줬으면)|"
    r"(?:해|보내|진행해|처리해|실행|발송|전송)$)"
)
_CHAT_WORKFLOW_CONFIRM = re.compile(
    r"(?:그대로|그거|그걸|이대로|바로|지금)*(?:보내|발송해|전송해|실행해|진행해|요청해|처리해)"
    r"(?:줘|주세요|주실래요|줄래요)?"
)
_CHAT_WORKFLOW_TOPIC = re.compile(r"재제출|재상신|제출(?:본|요청|업무)|업무요청|소명(?:요청|수락|재요청)|승인|반려")
_CHAT_WORKFLOW_ADVICE = re.compile(
    r"(?:발송|전송|실행|승인|반려|재제출)(?:버튼|메뉴)?(?:을|를)?(?:누르|눌러|클릭|선택해|하세요|하십시오|해주시|하시면)"
    r"|보내(?:세요|십시오|주시면)"
)


def workflow_write_requested(message: str, analysis: dict) -> bool:
    """채팅 문장에 제출 업무의 변경·발송을 직접 부탁하는 표현이 있는지 확인한다.

    Args: message 이번 채팅 원문, analysis 선택 화면과 이전 채팅을 서버에 보관한 검토안.
    Returns: 명시적 변경 요청이면 True. 모호한 표현은 일반 대화에서 처리한다.
    Raises: 없음.
    Side Effects: 없음. 실제 실행 권한은 확인 및 전송 API에서 독립적으로 검증한다.
    """
    question, _ = split_dashboard_prompt(message)
    normalized = "".join(question.split()).rstrip(".?!。？！")
    if _CHAT_WORKFLOW_WRITE.search(normalized):
        return True
    if not _CHAT_WORKFLOW_CONFIRM.fullmatch(normalized):
        return False
    prompts = ("".join(split_dashboard_prompt(item["content"])[0].split()).rstrip(".?!。？！")
               for item in reversed(analysis.get("history", [])) if item["role"] == "user")
    previous = next((prompt for prompt in prompts if not _CHAT_WORKFLOW_CONFIRM.fullmatch(prompt)), "")
    return ((analysis.get("workspaceSelection") or {}).get("view") == "workflow"
            or _CHAT_WORKFLOW_WRITE.search(previous) is not None)


def workflow_write_advised(reply: str, message: str) -> bool:
    """업무 화면이 선택되지 않은 답변에서도 보호된 제출 작업의 전송 안내를 식별한다.

    Args: reply 모델 문구, message 사용자가 보낸 이번 질문.
    Returns: 답변에 명시적 제출 작업 지시가 있거나 해당 업무 문맥에서 전송을 안내하면 True.
    Raises: 없음.
    Side Effects: 없음. 인증된 사용자 권한은 호출자가 확인한다.
    """
    question, _ = split_dashboard_prompt(message)
    text = "".join(reply.split()).rstrip(".?!。？！")
    return (_CHAT_WORKFLOW_WRITE.search(text) is not None
            or (_CHAT_WORKFLOW_TOPIC.search("".join(question.split())) is not None
                and _CHAT_WORKFLOW_ADVICE.search(text) is not None))


@dataclass(frozen=True)
class PreparedAction:
    """세션에서만 보관하는 변경 불가 미리보기와 원 서버 명령."""
    identifier: str
    scope: tuple[int, str, str]
    actor_id: str
    expires_at: datetime
    public_json: str
    command_json: str
    path: str
    fingerprint: str
    idempotency_key: str
    request_id: str | None = None


class WorkflowClient:
    """모델 도구와 분리된 제한된 제출 업무 HTTP 연결."""

    def __init__(self, business: BusinessClient) -> None:
        """기존 사용자 인증과 테스트 전송 계층을 재사용한다.

        Args: business 인증된 기존 읽기 클라이언트.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 없음.
        """
        self.business = business

    async def request(self, method: str, path: str, *, params: dict | None = None,
                      body: dict | None = None, idempotency_key: str | None = None) -> dict:
        """제출 업무의 고정 경로만 크기 제한과 중복 방지 키를 붙여 호출한다.

        Args: method GET/POST, path 제한 경로, params 조회 조건, body 명령, idempotency_key 실행 중복 방지 키.
        Returns: 원 서버 JSON 객체.
        Raises: BusinessError 경로·통신·업무 상태·응답 오류.
        Side Effects: GET은 조회만, POST는 사용자가 확인한 항목·소명·제출본 판단을 실제 처리한다. 자동 재시도 없음.
        """
        readable = path in {"/submission-requests", "/review-items"} or re.fullmatch(r"/(?:submission-requests|submissions|review-items)/[1-9][0-9]{0,18}", path)
        writable = (path == "/review-items/actions" and body and body.get("action") in {"SELECT", "APPROVE", "EXCLUDE", "REQUEST_EXPLANATION"}) or (
            re.fullmatch(r"/submissions/[1-9][0-9]{0,18}/decisions", path) and body and body.get("decision") in {"APPROVE", "REJECT"}) or (
            re.fullmatch(r"/review-items/[1-9][0-9]{0,18}/decisions", path) and body and body.get("verdict") in {"ACCEPT", "REQUEST_AGAIN"}) or (
            path == "/submission-requests" and body and body.get("type") in {"MONTHLY_ACTUAL", "ANNUAL_PLAN"}) or (
            re.fullmatch(r"/submission-requests/[1-9][0-9]{0,18}/targets", path) and body and isinstance(body.get("organizationIds"), list))
        if not ((method == "GET" and readable and body is None) or (method == "POST" and writable and idempotency_key)):
            raise BusinessError("UNSUPPORTED_OPERATION", "지원하지 않는 후속 조치입니다.", 400)
        headers = {"Accept": "application/json", "Authorization": "Bearer " + (self.business.token or "")}
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        try:
            async with httpx.AsyncClient(base_url=self.business.base_url, transport=self.business.transport,
                                         timeout=20.0, follow_redirects=False, trust_env=False) as client:
                async with client.stream(method, "/api/v1" + path, params=params, json=body, headers=headers) as response:
                    if not 200 <= response.status_code < 300:
                        code, message = {
                            401: ("AUTH_REQUIRED", "업무 서버에 다시 로그인해 주세요."),
                            403: ("WORKFLOW_FORBIDDEN", "이 계정은 해당 후속 조치를 처리할 수 없습니다."),
                            404: ("WORKFLOW_UNAVAILABLE", "업무 서버에서 후속 조치 API 또는 대상을 찾지 못했습니다."),
                            409: ("WORKFLOW_CHANGED", "검토 상태가 바뀌었습니다. 최신 내역을 다시 확인해 주세요."),
                            422: ("WORKFLOW_INVALID", "요청 내용 또는 회신 기한을 확인해 주세요."),
                        }.get(response.status_code, ("WORKFLOW_UNAVAILABLE", "업무 서버가 후속 조치를 처리하지 못했습니다."))
                        raise BusinessError(code, message, response.status_code if response.status_code >= 400 else 502)
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        if len(raw) + len(chunk) > MAX_RESPONSE_BYTES:
                            raise BusinessError("RESPONSE_TOO_LARGE", "후속 조치 응답이 허용 크기를 넘었습니다.")
                        raw.extend(chunk)
                    return _object(json.loads(raw))
        except BusinessError:
            raise
        except (httpx.HTTPError, ValueError, UnicodeError):
            raise BusinessError("WORKFLOW_UNAVAILABLE", "업무 서버의 처리 결과를 확인하지 못했습니다.", 502) from None

    async def context(self, basis: dict, organization_id: str, role: str, request_id: str | None = None) -> dict:
        """확정본의 조직에서 선택 요청 또는 같은 기준월의 최신 제출본을 별도 조회한다.

        Args: basis 서버가 확인한 확정본, organization_id 선택 조직, role 최신 사용자 역할,
            request_id 같은 연도에서 명시적으로 선택한 제출 요청. 없으면 확정 기준월 월간 요청.
        Returns: 공개 조회 정보와 서버 전용 상태 토큰.
        Raises: BusinessError 잘못된 조직·기준 또는 인증 실패. 조회 불가 업무 API는 UNAVAILABLE로 표현한다.
        Side Effects: 기존 업무 GET만 수행한다. 확정 손익·소명은 변경하지 않는다.
        """
        organization_id = _identifier(organization_id)
        request_id = _identifier(request_id) if request_id is not None else None
        divisions = _object(await self.business._request("GET", "/home/divisions", params={
            "masterId": basis["id"], "year": basis["year"], "month": basis["month"], "period": "MONTH"}))
        if divisions.get("dataStatus") != "CONFIRMED":
            raise BusinessError("BASIS_MISMATCH", "선택 확정본의 조직 범위를 확인하지 못했습니다.", 409)
        organizations = [_object(row.get("organization")) for row in _objects(divisions.get("columns"))]
        selected = [row for row in organizations if row.get("id") == organization_id]
        selected_detail = None
        organization_source = "CONFIRMED_BASIS"
        if not selected and request_id is not None and role == "PLANNER":
            selected_detail = await self.request("GET", "/submission-requests/" + request_id)
            current_request = _object(selected_detail.get("request"))
            if current_request.get("id") != request_id or current_request.get("year") != basis["year"]:
                raise BusinessError("WORKFLOW_CHANGED", "선택한 제출 요청의 연도를 확인해 주세요.", 409)
            selected = [_object(target.get("organization")) for target in _objects(selected_detail.get("targets"))
                        if _object(target.get("organization")).get("id") == organization_id]
            organization_source = "REQUEST_TARGET"
        if len(selected) != 1:
            raise BusinessError("INVALID_ORGANIZATION", "선택 확정본 또는 제출 요청에 포함된 조직을 선택해 주세요.", 400)
        result = {"basis": dict(basis), "organization": {key: selected[0].get(key) for key in ("id", "name", "code")},
                  "organizationSource": organization_source,
                  "requestId": request_id, "requestType": "MONTHLY_ACTUAL", "period": f"{basis['year']:04d}.{basis['month']:02d}",
                  "role": role, "status": "NO_PENDING", "message": "이 기준월에 검토 대기 중인 최신 제출본이 없습니다.",
                  "submissions": [], "requests": [], "allowedActions": [],
                  "actionUnavailableReasons": {action: "검토 대기 중인 최신 제출본이 없습니다." for action in WORKFLOW_ACTIONS},
                  "checkedAt": datetime.now(timezone.utc).isoformat(), "_tokens": {}}
        if role != "PLANNER":
            return {**result, "status": "READ_ONLY", "message": "경영진 계정은 손익과 소명을 조회할 수 있습니다.",
                    "actionUnavailableReasons": {action: "경영기획팀 계정에서 처리할 수 있습니다." for action in WORKFLOW_ACTIONS}}
        try:
            requests, cursor, seen = [], None, set()
            if request_id is not None:
                if selected_detail is None:
                    selected_detail = await self.request("GET", "/submission-requests/" + request_id)
                request = _object(selected_detail.get("request"))
                monthly = request.get("type") == "MONTHLY_ACTUAL"
                if (request.get("id") != request_id or request.get("year") != basis["year"]
                        or request.get("type") not in {"MONTHLY_ACTUAL", "ANNUAL_PLAN"}
                        or (monthly and (type(request.get("month")) is not int or not 1 <= request["month"] <= 12))
                        or (not monthly and request.get("month") is not None)):
                    raise BusinessError("WORKFLOW_CHANGED", "선택한 제출 요청의 연도·기간을 확인해 주세요.", 409)
                requests = [request]
                result.update(requestType=request["type"], period=(f"{basis['year']:04d}.{request['month']:02d}" if monthly else str(basis["year"])))
            else:
                for _ in range(20):
                    page = await self.request("GET", "/submission-requests", params={"type": "MONTHLY_ACTUAL", "year": basis["year"],
                        "limit": 100, **({"cursor": cursor} if cursor else {})})
                    requests.extend(row for row in _objects(page.get("items")) if row.get("type") == "MONTHLY_ACTUAL"
                                    and row.get("year") == basis["year"] and row.get("month") == basis["month"])
                    cursor = page.get("nextCursor")
                    if not cursor:
                        break
                    if not isinstance(cursor, str) or cursor in seen:
                        raise BusinessError("WORKFLOW_UNAVAILABLE", "제출 요청 목록을 완전하게 확인하지 못했습니다.")
                    seen.add(cursor)
                else:
                    raise BusinessError("WORKFLOW_UNAVAILABLE", "제출 요청 목록이 조회 범위를 넘었습니다.")
            for request in requests:
                current_request_id = _identifier(request.get("id"))
                detail = selected_detail if selected_detail is not None else await self.request("GET", "/submission-requests/" + current_request_id)
                current = _object(detail.get("request"))
                if any(current.get(key) != request.get(key) for key in ("id", "type", "year", "month")):
                    raise BusinessError("WORKFLOW_CHANGED", "제출 요청의 기준월이 바뀌었습니다.", 409)
                targets = [row for row in _objects(detail.get("targets"))
                           if _object(row.get("organization")).get("id") == organization_id and row.get("selected") is True]
                if len(targets) > 1:
                    raise BusinessError("UPSTREAM_CONTRACT", "대상 조직이 중복되어 후속 조치를 연결하지 못했습니다.")
                if not targets:
                    continue
                target = targets[0]
                result["organization"]["managers"] = _managers(_object(target.get("organization")).get("managers"))
                request_record = {"id": current_request_id, "title": current.get("title"), "type": current["type"],
                                  "year": current["year"], "month": current.get("month"),
                                  "requestedAt": _timestamp(target.get("requestedAt") or current.get("requestedAt")),
                                  "dueAt": _timestamp(target.get("dueAt") or current.get("dueAt")),
                                  "status": target.get("displayStatus"), "workflowStatus": target.get("workflowStatus"),
                                  "managers": _managers(_object(target.get("organization")).get("managers"))}
                result["requests"].append(request_record)
                if not isinstance(target.get("latestSubmission"), dict):
                    continue
                latest = targets[0]["latestSubmission"]
                submission_id = _identifier(latest.get("id"))
                submission = await self.request("GET", "/submissions/" + submission_id)
                monthly = current["type"] == "MONTHLY_ACTUAL"
                month = current.get("month")
                period = f"{basis['year']:04d}.{month:02d}" if monthly else str(basis["year"])
                if (submission.get("id") != submission_id or submission.get("requestId") != current_request_id
                        or _object(submission.get("organization")).get("id") != organization_id
                        or submission.get("kind") != current["type"] or submission.get("period") != period
                        or submission.get("status") != latest.get("status")):
                    raise BusinessError("WORKFLOW_CHANGED", "최신 제출본의 조직·기간·상태가 바뀌었습니다.", 409)
                public = {key: submission.get(key) for key in ("id", "label", "status", "requestId", "requestTitle", "period", "kind")}
                public.update(canRequestExplanation=False, canRequestResubmission=False, reviewItems=[],
                              submittedAt=_timestamp(submission.get("submittedAt")), dueAt=request_record["dueAt"],
                              managers=request_record["managers"], allowedActions=[],
                              actionUnavailableReasons={action: "검토 대기 중인 최신 제출본만 처리할 수 있습니다." for action in WORKFLOW_ACTIONS},
                              tracking=_submission_tracking(submission, request_record, {**basis, "month": month}, organization_id))
                result["submissions"].append(public)
                pending = submission.get("status") == "PENDING"
                if not monthly:
                    _set_allowed_actions(public, pending)
                    public["tracking"]["detailStatus"] = "NOT_SUPPORTED"
                    public["tracking"]["detailMessage"] = "연간 계획의 항목별 검토는 기존 플랫폼에서 확인해 주세요. 제출본 승인·재제출 요청을 지원합니다."
                    if pending:
                        state_token = submission.get("stateToken")
                        if not isinstance(state_token, str) or not state_token:
                            raise BusinessError("WORKFLOW_UNSUPPORTED", "업무 서버가 상태 검증 정보를 제공하지 않습니다.", 422)
                        result["_tokens"][submission_id] = {"submission": state_token, "items": {}}
                        public["canRequestResubmission"] = True
                    continue
                try:
                    tree = await self.request("GET", "/review-items", params={"view": "PLANNER", "requestId": current_request_id,
                        "organizationId": organization_id, "comparison": "ACTUAL_VS_PLAN", "tab": "ALL"})
                except BusinessError as error:
                    if pending or error.status == 401:
                        raise
                    public["tracking"]["detailStatus"] = "UNAVAILABLE"
                    continue
                if _object(tree.get("submission")).get("id") != submission_id or tree["submission"].get("status") != submission.get("status"):
                    raise BusinessError("WORKFLOW_CHANGED", "검토 중 새 제출본이 도착했습니다. 다시 조회해 주세요.", 409)
                rows, tokens = _review_rows(_objects(tree.get("tree")), month, allow_actions=pending)
                public["reviewItems"] = rows
                public["tracking"]["items"] = await self.tracking_items(rows, month, tokens)
                _set_allowed_actions(public, pending)
                public["tracking"]["detailStatus"] = "PARTIAL" if any(
                    item["status"] in {"UNAVAILABLE", "NOT_LOADED"} for item in public["tracking"]["items"]) else "AVAILABLE"
                if not pending:
                    continue
                state_token = submission.get("stateToken")
                if not isinstance(state_token, str) or not state_token:
                    raise BusinessError("WORKFLOW_UNSUPPORTED", "업무 서버가 상태 검증 정보를 제공하지 않습니다.", 422)
                result["_tokens"][submission_id] = {"submission": state_token, "items": tokens}
                public.update(reviewItems=rows, canRequestResubmission=True,
                              canRequestExplanation=any(row["canRequestExplanation"] for row in rows))
            if any(row["canRequestResubmission"] for row in result["submissions"]):
                result.update(status="READY", message="선택한 요청의 최신 제출본을 검토합니다.")
            result["allowedActions"] = [action for action in WORKFLOW_ACTIONS if any(
                action in row["allowedActions"] for row in result["submissions"])]
            result["actionUnavailableReasons"] = {action: "현재 제출본 상태에서 처리할 수 있는 항목이 없습니다."
                for action in WORKFLOW_ACTIONS if action not in result["allowedActions"]}
            return result
        except BusinessError as error:
            if error.status == 401:
                raise
            return {**result, "status": "UNAVAILABLE", "message": error.message, "code": error.code, "submissions": [], "requests": [], "_tokens": {},
                    "allowedActions": [], "actionUnavailableReasons": {action: "최신 업무 상태를 다시 조회해 주세요." for action in WORKFLOW_ACTIONS}}

    async def tracking_items(self, rows: list[dict], month: int, tokens: dict) -> list[dict]:
        """현재 제출본·월의 검토 항목에서 소명 요청·회신·판단 이력을 제한 조회한다.

        Args: rows 같은 제출본의 기준월 실적 행, month 기준월, tokens 트리의 원 서버 상태 토큰.
        Returns: 항목별 진행 상태와 소명 회차. 일반 이력은 최대 16개, 판단 대기 회신은 모두 확인한다.
        Raises: BusinessError 인증 오류 또는 상세 조회 중 항목 상태 변경.
        Side Effects: 소명 진행 항목의 고정 GET 경로만 호출한다. 발송·승인·파일 저장 없음.
        """
        result, lookups, history_count = [], [], 0
        for row in rows:
            item = {"reviewItemId": row["id"], "label": row["label"], "tab": row["tab"], "rounds": []}
            if row["tab"] not in {"IN_PROGRESS", "RE_REVIEW", "ACCEPTED", "APPROVED"}:
                result.append({**item, "status": "NOT_REQUESTED"})
                continue
            if row["tab"] != "RE_REVIEW" and history_count >= 16:
                result.append({**item, "status": "NOT_LOADED"})
                continue
            if row["tab"] != "RE_REVIEW":
                history_count += 1
            result.append(item)
            lookups.append((len(result) - 1, row, item))
        semaphore = asyncio.Semaphore(4)

        async def read_item(position: int, row: dict, item: dict) -> None:
            """한 항목의 현재 소명 회차를 제한된 동시성으로 읽어 제자리에 연결한다.

            Args: position 반환 위치, row 원 트리 행, item 공개 추적 행.
            Returns: 없음.
            Raises: BusinessError 인증 또는 상태 변경 오류.
            Side Effects: 읽기 GET과 결과 메모리 갱신만 수행한다. 상세 지연은 미확인으로 남긴다.
            """
            try:
                async with semaphore:
                    detail = await asyncio.wait_for(self.request("GET", "/review-items/" + row["id"]), timeout=3)
                if detail.get("id") != row["id"] or detail.get("month") != month or detail.get("scenario") != "ACTUAL":
                    raise BusinessError("WORKFLOW_CHANGED", "소명 상세의 항목·기준월이 바뀌었습니다.", 409)
                if tokens.get(row["id"]) and detail.get("stateToken") != tokens[row["id"]]:
                    raise BusinessError("WORKFLOW_CHANGED", "소명 상태가 갱신되었습니다. 최신 상태를 다시 조회해 주세요.", 409)
                rounds = _explanation_rounds(_objects(detail.get("explanations")))
                latest = rounds[-1] if rounds else None
                status = "ACCEPTED" if latest and latest["verdict"] == "ACCEPTED" else (
                    "RE_REQUESTED" if latest and latest["verdict"] == "REJECTED" else (
                    "REPLY_RECEIVED" if latest and latest["answeredAt"] else (
                    "WAITING_REPLY" if latest and latest["requestedAt"] else "NO_EXPLANATION")))
                result[position] = {**item, "status": status, "rounds": rounds}
            except BusinessError as error:
                if error.status == 401 or error.code == "WORKFLOW_CHANGED":
                    raise
                result[position] = {**item, "status": "UNAVAILABLE"}
            except TimeoutError:
                result[position] = {**item, "status": "UNAVAILABLE"}
        await asyncio.gather(*(read_item(position, row, item) for position, row, item in lookups))
        return result


def _managers(value: Any) -> list[dict]:
    """원 서버 요청 대상의 수신 담당자 필드만 표시용으로 보존한다.

    Args: value 조직 상세의 managers 목록 또는 누락값.
    Returns: 확인된 담당자 ID·이름·이메일. 필드 누락을 추정하지 않는다.
    Raises: 없음. 잘못된 구조의 담당자는 표시하지 않는다.
    Side Effects: 없음. 수신자를 생성하거나 연락하지 않는다.
    """
    return [{key: row[key] for key in ("id", "name", "email") if isinstance(row.get(key), str)}
            for row in value if isinstance(row, dict) and isinstance(row.get("name"), str)] if isinstance(value, list) else []


def _set_allowed_actions(submission: dict, pending: bool) -> None:
    """현재 제출본·검토 탭과 검증된 최신 소명으로 수행 가능한 업무를 명시한다.

    Args: submission 같은 요청·조직·기간으로 검증된 공개 제출본, pending 검토 대기 상태 여부.
    Returns: 없음. 항목과 제출본에 허용 동작·불가 사유를 연결한다.
    Raises: 없음. 소명 상세 미확인 시 판단 동작을 허용하지 않는다.
    Side Effects: 전달받은 메모리 DTO만 갱신한다.
    """
    tracking = {item["reviewItemId"]: item for item in submission["tracking"]["items"]}
    for row in submission["reviewItems"]:
        actions = []
        if pending and row["tab"] == "NEEDS_REVIEW":
            actions.append("SELECT_REVIEW_ITEMS")
        if pending and row["tab"] in {"NEEDS_REVIEW", "SELECTED"}:
            actions.extend(("APPROVE_REVIEW_ITEMS", "EXCLUDE_REVIEW_ITEMS", "REQUEST_EXPLANATION"))
        item = tracking.get(row["id"], {})
        rounds = item.get("rounds") or []
        latest = rounds[-1] if rounds else None
        answered = bool(latest and isinstance(latest.get("answer"), str) and latest["answer"].strip())
        if pending and row["tab"] == "RE_REVIEW" and latest and latest["verdict"] == "PENDING" and answered:
            actions.extend(("ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN"))
            row.update(latestExplanationId=latest["id"], latestExplanationRound=latest["round"], latestExplanation=dict(latest))
        row["allowedActions"] = actions
        reasons = {}
        for action in ITEM_ACTIONS:
            if action in actions:
                continue
            if not pending:
                reason = "검토 대기 중인 최신 제출본만 처리할 수 있습니다."
            elif action in {"ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN"}:
                reason = "회신 원문을 확인하지 못했습니다. 다시 조회해 주세요." if item.get("status") in {"UNAVAILABLE", "NOT_LOADED"} else "아직 판단하지 않은 소명 회신이 있어야 합니다."
            elif action == "SELECT_REVIEW_ITEMS":
                reason = "검토 필요 상태인 항목만 새로 선정할 수 있습니다."
            else:
                reason = "검토 필요 또는 선정됨 상태인 항목만 처리할 수 있습니다."
            reasons[action] = reason
        row["actionUnavailableReasons"] = reasons
    allowed = [action for action in WORKFLOW_ACTIONS if pending and (
        action in SUBMISSION_ACTIONS or any(action in row["allowedActions"] for row in submission["reviewItems"]))]
    submission["allowedActions"] = allowed
    submission["actionUnavailableReasons"] = {action: (
        "검토 대기 중인 최신 제출본만 처리할 수 있습니다." if not pending else "현재 상태에서 처리할 수 있는 항목이 없습니다.")
        for action in WORKFLOW_ACTIONS if action not in allowed}


def _timestamp(value: Any) -> str | None:
    """원 서버가 제공한 시간대 포함 시각만 표시용으로 보존한다.

    Args: value 원 서버 시각 또는 누락값.
    Returns: 원 ISO 문자열 또는 None.
    Raises: 없음.
    Side Effects: 없음. 사건 시각을 추정하거나 현재 시각으로 채우지 않는다.
    """
    if not isinstance(value, str) or len(value) > 64:
        return None
    try:
        return value if datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo is not None else None
    except ValueError:
        return None


def _explanation_rounds(items: list[dict]) -> list[dict]:
    """동일 항목 상세의 소명 회차를 명시된 ID·시각·판단으로 정규화한다.

    Args: items 기존 상세 API의 explanations 목록.
    Returns: 회차 순서의 공개 소명 이력. 첨부 URL·인증값은 포함하지 않는다.
    Raises: BusinessError 중복 식별자·회차 또는 미지원 판단값.
    Side Effects: 없음. 소명 수락 시각을 생성하거나 항목 차이를 합산하지 않는다.
    """
    result, identifiers, rounds = [], set(), set()
    for item in items:
        identifier, number = _identifier(item.get("id")), item.get("round")
        if identifier in identifiers or type(number) is not int or number < 1 or number in rounds \
                or item.get("verdict") not in {"PENDING", "ACCEPTED", "REJECTED"}:
            raise BusinessError("UPSTREAM_CONTRACT", "소명 회차의 상태 연결을 확인하지 못했습니다.")
        identifiers.add(identifier)
        rounds.add(number)
        result.append({"id": identifier, "round": number, "verdict": item["verdict"],
                       "requestedAt": _timestamp(item.get("requestedAt")), "dueAt": _timestamp(item.get("dueAt")),
                       "answeredAt": _timestamp(item.get("answeredAt")),
                       **{key: item.get(key) if isinstance(item.get(key), str) else None
                          for key in ("requestNote", "answer", "reviewNote")}})
    return sorted(result, key=lambda item: item["round"])


def _submission_tracking(submission: dict, request: dict, basis: dict, organization_id: str) -> dict:
    """제출 요청부터 검토까지 실제 이력과 확정 손익 반영 확인 범위를 구분한다.

    Args: submission 검증된 최신 제출본 상세, request 동일 요청 대상 정보, basis 확정 손익 기준,
        organization_id 확인된 조직 ID.
    Returns: 공개 단계·원 서버 처리 이력·소명 입력 현황 및 반영 미확인 상태.
    Raises: 없음. 상세 선택 필드가 없으면 미확인을 유지한다.
    Side Effects: 없음. 승인 상태만으로 선택 확정 마스터 반영을 단정하지 않는다.
    """
    submitted_at, reviewed_at = _timestamp(submission.get("submittedAt")), _timestamp(submission.get("reviewedAt"))
    status = submission.get("status")
    events = []
    if request.get("requestedAt"):
        events.append({"event": "REQUESTED", "at": request["requestedAt"], "label": request.get("title") or "월간 제출 요청"})
    for event in submission.get("history") or []:
        if not isinstance(event, dict) or event.get("event") not in {"SUBMITTED", "RESUBMITTED", "RESUBMIT_REQUESTED", "APPROVED"}:
            continue
        events.append({"event": event["event"], "at": _timestamp(event.get("at")),
                       "label": event.get("label") if isinstance(event.get("label"), str) else "제출본 처리"})
    written = [{"reviewItemId": row.get("reviewItemId"), "item": row.get("item"), "answer": row["answer"]}
               for row in submission.get("explanations") or [] if isinstance(row, dict)
               and row.get("month") == basis["month"] and row.get("scenario") == "ACTUAL"
               and isinstance(row.get("answer"), str) and row["answer"].strip()]
    approved_count = submission.get("approvedItemCount")
    return {"scope": {"masterId": basis["id"], "year": basis["year"], "month": basis["month"],
                      "organizationId": organization_id, "requestId": request["id"], "submissionId": submission["id"]},
            "stages": [{"key": "REQUEST", "status": "DONE", "at": request.get("requestedAt")},
                       {"key": "REPLY", "status": "DONE" if status in {"PENDING", "APPROVED", "REJECTED"} else "UNVERIFIED", "at": submitted_at},
                       {"key": "REVIEW", "status": "DONE" if status == "APPROVED" else "RETURNED" if status == "REJECTED" else "WAITING", "at": reviewed_at},
                       {"key": "REFLECTION", "status": "UNVERIFIED", "at": None}],
            "events": events, "writtenExplanations": written, "items": [], "detailStatus": "UNAVAILABLE",
            "replyMessage": submission.get("replyMessage") if isinstance(submission.get("replyMessage"), str) else None,
            "reviewComment": submission.get("reviewComment") if isinstance(submission.get("reviewComment"), str) else None,
            "approvedItemCount": approved_count if type(approved_count) is int and approved_count >= 0 else None,
            "reflection": {"status": "UNVERIFIED", "message": "제출본과 선택 확정 마스터의 반영 연결 ID가 없어 손익 반영 여부는 미확인입니다."}}


def _review_rows(nodes: list[dict], month: int, parents: tuple[str, ...] = (), *, allow_actions: bool = True) -> tuple[list[dict], dict]:
    """계층 표에서 기준월 실적 검토 항목과 상태 토큰을 분리한다.

    Args: nodes 검증된 계층 행, month 선택 기준월, parents 상위 항목 이름, allow_actions 대기 제출본의 요청 허용 여부.
    Returns: 공개 항목 목록과 서버 전용 토큰 사전.
    Raises: BusinessError 중복 항목·상태 토큰 오류.
    Side Effects: 없음.
    """
    rows, tokens = [], {}
    for node in nodes:
        path = (*parents, str(node.get("name") or "항목"))
        if node.get("reviewItemId") is not None and node.get("scenario") == "ACTUAL" and node.get("month") == month:
            identifier = _identifier(node["reviewItemId"])
            token = node.get("stateToken")
            if (allow_actions and (not isinstance(token, str) or not token)) or any(row["id"] == identifier for row in rows):
                raise BusinessError("WORKFLOW_UNSUPPORTED", "검토 항목의 상태 검증 정보를 확인하지 못했습니다.", 422)
            rows.append({"id": identifier, "label": " · ".join(path), "month": month, "scenario": "ACTUAL",
                         "tab": node.get("tab"), "planWon": node.get("plan"), "actualWon": node.get("actual"),
                         "gapWon": node.get("diff"), "canRequestExplanation": allow_actions and node.get("tab") in {"NEEDS_REVIEW", "SELECTED"}})
            if isinstance(token, str) and token:
                tokens[identifier] = token
        children, child_tokens = _review_rows(_objects(node.get("children") or []), month, path, allow_actions=allow_actions)
        if {row["id"] for row in rows} & {row["id"] for row in children}:
            raise BusinessError("UPSTREAM_CONTRACT", "검토 항목 식별자가 중복되었습니다.")
        rows.extend(children)
        tokens.update(child_tokens)
    return rows, tokens


def public_context(context: dict) -> dict:
    """업무 조회에서 서버 전용 상태 토큰을 제거한다.

    Args: context 내부 조회 결과.
    Returns: 공개 DTO 복사본.
    Raises: 없음.
    Side Effects: 없음.
    """
    return {key: value for key, value in context.items() if not key.startswith("_")}


def prepare_action(context: dict, payload: dict, actor_id: str, now: datetime | None = None) -> PreparedAction:
    """조회에서 확인한 대상과 사용자 입력만으로 변경 불가 실행 미리보기를 만든다.

    Args: context 최신 내부 조회, payload 요청 입력, actor_id 로그인 사용자, now 선택 테스트 시각.
    Returns: 10분 동안 유효한 세션 보관 명령.
    Raises: BusinessError 권한·대상·상태·내용·기한 오류.
    Side Effects: UUID·현재 시각 읽기만; 업무 서버를 변경하지 않는다.
    """
    now = now or datetime.now(timezone.utc)
    if context.get("role") != "PLANNER":
        raise BusinessError("PLANNER_REQUIRED", "후속 조치는 경영기획팀 계정으로 실행해 주세요.", 403)
    if context.get("status") != "READY":
        raise BusinessError("NO_PENDING_SUBMISSION", context.get("message") or "검토 대기 제출본이 없습니다.", 409)
    submission = next((row for row in context["submissions"] if row["id"] == payload["submissionId"]), None)
    if not submission or not submission["canRequestResubmission"]:
        raise BusinessError("WORKFLOW_CHANGED", "최신 검토 대기 제출본을 선택해 주세요.", 409)
    identifiers = payload.get("reviewItemIds") or []
    if len(set(identifiers)) != len(identifiers):
        raise BusinessError("INVALID_REVIEW_ITEMS", "검토 항목을 중복 선택할 수 없습니다.", 422)
    rows = {row["id"]: row for row in submission["reviewItems"]}
    if any(identifier not in rows for identifier in identifiers):
        raise BusinessError("INVALID_REVIEW_ITEMS", "같은 제출본의 기준월 실적 항목을 선택해 주세요.", 422)
    action = payload["action"]
    if action not in WORKFLOW_ACTIONS:
        raise BusinessError("UNSUPPORTED_OPERATION", "지원하지 않는 후속 조치입니다.", 422)
    if action not in submission.get("allowedActions", []):
        raise BusinessError("WORKFLOW_ACTION_UNAVAILABLE", submission.get("actionUnavailableReasons", {}).get(action) or "현재 상태에서 실행할 수 없는 업무입니다.", 409)
    tokens = context["_tokens"][submission["id"]]
    selected_items = [{"id": identifier, "label": rows[identifier]["label"]} for identifier in identifiers]
    public = {"action": action, "basis": context["basis"], "organization": context["organization"],
              "requestId": context.get("requestId"), "requestType": submission.get("kind", "MONTHLY_ACTUAL"),
              "submission": {key: submission[key] for key in ("id", "label", "period")}, "items": selected_items}
    if action in ITEM_ACTIONS and (not identifiers or any(action not in rows[identifier].get("allowedActions", []) for identifier in identifiers)):
        raise BusinessError("WORKFLOW_ACTION_UNAVAILABLE", "선택한 업무를 처리할 수 있는 검토 항목만 선택해 주세요.", 409)
    if action == "REQUEST_EXPLANATION":
        if not identifiers or any(not rows[identifier]["canRequestExplanation"] for identifier in identifiers):
            raise BusinessError("EXPLANATION_NOT_REQUESTABLE", "미요청 검토 항목만 소명을 요청할 수 있습니다.", 409)
        message = (payload.get("message") or "").strip()
        if not message or len(message) > 5000 or payload.get("comment"):
            raise BusinessError("INVALID_MESSAGE", "소명 요청 메시지를 입력해 주세요.", 422)
        due = _due_at(payload.get("dueAt"), now, required=True)
        path = "/review-items/actions"
        command = {"action": "REQUEST_EXPLANATION", "items": [{"reviewItemId": identifier, "expectedStateToken": tokens["items"][identifier]} for identifier in identifiers],
                   "message": message, "dueAt": due}
        public.update(message=message, dueAt=due)
    elif action in {"SELECT_REVIEW_ITEMS", "APPROVE_REVIEW_ITEMS", "EXCLUDE_REVIEW_ITEMS"}:
        comment = _comment(payload, required=False)
        if payload.get("dueAt"):
            raise BusinessError("INVALID_DUE_DATE", "항목 선정·승인에는 회신 기한을 입력하지 않습니다.", 422)
        path = "/review-items/actions"
        command = {"action": {"SELECT_REVIEW_ITEMS": "SELECT", "APPROVE_REVIEW_ITEMS": "APPROVE", "EXCLUDE_REVIEW_ITEMS": "EXCLUDE"}[action],
                   "items": [{"reviewItemId": identifier, "expectedStateToken": tokens["items"][identifier]} for identifier in identifiers], "note": comment}
        public.update(comment=comment, effect="검토 대상으로 선정합니다." if action == "SELECT_REVIEW_ITEMS" else "선택 항목을 소명 없이 승인합니다. 항목 삭제나 검토 대상 제외가 아닙니다.")
    elif action in {"ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN"}:
        if len(identifiers) != 1:
            raise BusinessError("INVALID_REVIEW_ITEMS", "판단할 소명 항목을 한 개 선택해 주세요.", 422)
        again = action == "REQUEST_EXPLANATION_AGAIN"
        comment = _comment(payload, required=again)
        if not again and payload.get("dueAt"):
            raise BusinessError("INVALID_DUE_DATE", "소명 수락에는 회신 기한을 입력하지 않습니다.", 422)
        due = _due_at(payload.get("dueAt"), now, required=False) if again else None
        row = rows[identifiers[0]]
        path = "/review-items/" + row["id"] + "/decisions"
        command = {"verdict": "REQUEST_AGAIN" if again else "ACCEPT", "note": comment,
                   "expectedStateToken": tokens["items"][row["id"]]}
        if due is not None:
            command["dueAt"] = due
        public.update(comment=comment, explanation=dict(row["latestExplanation"]),
                      effect="현재 소명을 보완 요청하고 새 회차를 엽니다." if again else "현재 회차의 소명을 수락합니다. 제출본 승인은 별도입니다.")
        if due is not None:
            public["dueAt"] = due
    elif action in SUBMISSION_ACTIONS:
        approve = action == "APPROVE_SUBMISSION"
        comment = _comment(payload, required=not approve)
        if payload.get("dueAt") or (approve and identifiers):
            raise BusinessError("INVALID_REVIEW_ITEMS", "제출본 승인은 항목 선택 없이, 재제출 요청은 항목을 선택하여 검토할 수 있습니다. 회신 기한은 지정하지 않습니다.", 422)
        path = "/submissions/" + submission["id"] + "/decisions"
        command = {"decision": "APPROVE" if approve else "REJECT", "comment": comment, "rejectedReviewItemIds": identifiers,
                   "expectedStateToken": tokens["submission"]}
        public.update(comment=comment, effect=("현재 수락·직접 승인된 항목만 반영됩니다. 미검토 항목이 남아 있어도 제출본은 승인되며, 대상 조직의 승인이 모두 완료되면 새 확정본이 생성될 수 있습니다."
                      if approve else "최신 제출본을 재제출 요청 상태로 바꿉니다."))
        if approve:
            public["approvedItemCount"] = submission["tracking"].get("approvedItemCount")
            public["reviewCoverage"] = submission["tracking"].get("detailStatus")
    scope = (context["basis"]["year"], context["basis"]["id"], context["organization"]["id"])
    fingerprint = _fingerprint(context, submission["id"], identifiers)
    command_json = json.dumps(command, ensure_ascii=False, sort_keys=True)
    digest = hashlib.sha256(json.dumps([actor_id, scope, path, command_json], ensure_ascii=False).encode()).hexdigest()
    identifier, expiry = str(uuid4()), now + timedelta(minutes=10)
    public.update(previewId=identifier, status="PREPARED", expiresAt=expiry.isoformat())
    return PreparedAction(identifier, scope, actor_id, expiry, json.dumps(public, ensure_ascii=False),
                          command_json, path, fingerprint, "goal-" + digest, context.get("requestId"))


def _comment(payload: dict, *, required: bool) -> str:
    """업무 판단 사유의 길이와 서로 다른 메시지 필드 혼용을 검증한다.

    Args: payload 사용자 명령, required 비어 있지 않은 사유 필수 여부.
    Returns: 앞뒤 공백을 제거한 사유. 선택 입력을 비우면 빈 문자열.
    Raises: BusinessError 사유 미입력·길이 초과·메시지 혼용.
    Side Effects: 없음.
    """
    value = payload.get("comment") or ""
    if not isinstance(value, str) or len(value.strip()) > 4000 or (required and not value.strip()) or payload.get("message"):
        raise BusinessError("INVALID_COMMENT", "처리 사유를 4,000자 이내로 입력해 주세요.", 422)
    return value.strip()


def _due_at(value: Any, now: datetime, *, required: bool) -> str | None:
    """회신 기한을 시간대가 포함된 미래 시각으로 검증한다.

    Args: value 입력 기한, now 기준 시각, required 필수 여부.
    Returns: ISO 시각 또는 생략한 선택 기한의 None.
    Raises: BusinessError 시각 형식·시간대·미래 여부 오류.
    Side Effects: 없음.
    """
    if not value and not required:
        return None
    try:
        due = datetime.fromisoformat(value or "")
    except (TypeError, ValueError):
        raise BusinessError("INVALID_DUE_DATE", "시간대가 포함된 회신 기한을 입력해 주세요.", 422) from None
    if due.tzinfo is None or due <= now:
        raise BusinessError("INVALID_DUE_DATE", "회신 기한은 현재 시각 이후여야 합니다.", 422)
    return due.isoformat()


def _fingerprint(context: dict, submission_id: str, identifiers: list[str]) -> str:
    """명령 대상 제출본·항목의 현재 상태를 안정적인 비교 문자열로 만든다.

    Args: context 최신 조회, submission_id 대상, identifiers 선택 검토 항목.
    Returns: 기준·상태 토큰·표시 항목의 JSON 문자열.
    Raises: BusinessError 대상이 최신 대기 제출본에 없는 경우.
    Side Effects: 없음.
    """
    submission = next((row for row in context["submissions"] if row["id"] == submission_id), None)
    tokens = context.get("_tokens", {}).get(submission_id)
    if not submission or not tokens or not submission["canRequestResubmission"]:
        raise BusinessError("WORKFLOW_CHANGED", "제출본이 처리되었거나 최신 제출본이 바뀌었습니다.", 409)
    rows = [row for row in submission["reviewItems"] if row["id"] in identifiers]
    return json.dumps({"basis": context["basis"], "organization": context["organization"], "requestId": context.get("requestId"),
                       "submission": {key: submission[key] for key in ("id", "label", "status", "requestId", "period")},
                       "allowedActions": submission.get("allowedActions", []),
                       "token": tokens["submission"], "items": rows,
                       "itemTokens": {key: value for key, value in tokens["items"].items() if key in identifiers}}, sort_keys=True)


def verify_prepared(prepared: PreparedAction, context: dict, actor_id: str) -> None:
    """실행 직전 사용자·기한·원문 기준과 최신 검토 상태의 일치를 확인한다.

    Args: prepared 세션 보관 명령, context 새로 조회한 상태, actor_id 재인증 사용자.
    Returns: 없음.
    Raises: BusinessError 사용자·기간 만료·상태 변경.
    Side Effects: 없음.
    """
    if actor_id != prepared.actor_id or context.get("role") != "PLANNER":
        raise BusinessError("PLANNER_REQUIRED", "요청을 준비한 경영기획팀 계정으로 실행해 주세요.", 403)
    if datetime.now(timezone.utc) >= prepared.expires_at:
        raise BusinessError("PREVIEW_EXPIRED", "미리보기가 만료되었습니다. 내용을 다시 확인해 주세요.", 409)
    public = json.loads(prepared.public_json)
    if context.get("status") != "READY" or _fingerprint(context, public["submission"]["id"], [row["id"] for row in public["items"]]) != prepared.fingerprint:
        raise BusinessError("WORKFLOW_CHANGED", "대상 또는 검토 상태가 바뀌었습니다. 새 미리보기를 확인해 주세요.", 409)
    if public.get("dueAt") and datetime.fromisoformat(public["dueAt"]) <= datetime.now(timezone.utc):
        raise BusinessError("INVALID_DUE_DATE", "회신 기한이 지났습니다. 새 기한으로 검토해 주세요.", 422)


def verify_action_response(prepared: PreparedAction, response: dict) -> None:
    """원 서버 성공 응답의 대상과 처리 상태를 확인한다.

    Args: prepared 실행 명령, response 원 서버 JSON 응답.
    Returns: 없음.
    Raises: BusinessError 성공 여부를 증명하지 못하는 응답.
    Side Effects: 없음.
    """
    public = json.loads(prepared.public_json)
    if public["action"] in {"REQUEST_EXPLANATION", "SELECT_REVIEW_ITEMS", "APPROVE_REVIEW_ITEMS", "EXCLUDE_REVIEW_ITEMS"}:
        rows = _objects(response.get("items"))
        expected = {row["id"] for row in public["items"]}
        tab = {"REQUEST_EXPLANATION": "IN_PROGRESS", "SELECT_REVIEW_ITEMS": "SELECTED", "APPROVE_REVIEW_ITEMS": "ACCEPTED", "EXCLUDE_REVIEW_ITEMS": "ACCEPTED"}[public["action"]]
        if len(rows) != len(expected) or {row.get("reviewItemId") for row in rows} != expected or any(row.get("tab") != tab for row in rows):
            raise BusinessError("UPSTREAM_CONTRACT", "요청한 검토 항목의 처리 결과를 확인하지 못했습니다.")
    elif public["action"] in {"ACCEPT_EXPLANATION", "REQUEST_EXPLANATION_AGAIN"}:
        explanation = _object(response.get("explanation"))
        previous = public["explanation"]
        again = public["action"] == "REQUEST_EXPLANATION_AGAIN"
        valid_id = (isinstance(explanation.get("id"), str) and re.fullmatch(r"[1-9][0-9]{0,18}", explanation["id"]))
        if (not valid_id or not isinstance(response.get("stateToken"), str) or not response["stateToken"]
                or response.get("tab") != ("IN_PROGRESS" if again else "ACCEPTED")
                or explanation.get("verdict") != ("PENDING" if again else "ACCEPTED")
                or type(explanation.get("round")) is not int or explanation["round"] != previous["round"] + (1 if again else 0)
                or (again and explanation["id"] == previous["id"]) or (not again and explanation["id"] != previous["id"])):
            raise BusinessError("UPSTREAM_CONTRACT", "판단한 소명 회차의 처리 결과를 확인하지 못했습니다.")
    else:
        submission = _object(response.get("submission"))
        expected = "APPROVED" if public["action"] == "APPROVE_SUBMISSION" else "REJECTED"
        if submission.get("id") != public["submission"]["id"] or submission.get("status") != expected:
            raise BusinessError("UPSTREAM_CONTRACT", "요청한 제출본의 처리 결과를 확인하지 못했습니다.")
