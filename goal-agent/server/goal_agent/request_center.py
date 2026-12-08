"""제출 요청 목록과 신규·추가 요청의 검토/실행 계약."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
from uuid import uuid4

from .business import BusinessError, _identifier, _object, _objects
from .workflow import WorkflowClient


@dataclass(frozen=True)
class PreparedRequest:
    """사용자가 검토한 제출 요청과 서버 전용 재검증 정보."""
    identifier: str
    scope: tuple[int, str]
    actor_id: str
    expires_at: datetime
    public_json: str
    command_json: str
    path: str
    fingerprint: str
    idempotency_key: str


def _public_request(row: dict) -> dict:
    """목록에서 필요한 업무 속성만 공개하고 상태 토큰을 제거한다.

    Args: row 원 서버 요청.
    Returns: 표시용 요청 객체.
    Raises: BusinessError 잘못된 ID 또는 기간.
    Side Effects: 없음.
    """
    identifier = _identifier(row.get("id"))
    if row.get("type") not in {"MONTHLY_ACTUAL", "ANNUAL_PLAN"} or not isinstance(row.get("year"), int):
        raise BusinessError("UPSTREAM_CONTRACT", "제출 요청의 기간을 확인하지 못했습니다.")
    if (row["type"] == "MONTHLY_ACTUAL" and (type(row.get("month")) is not int or not 1 <= row["month"] <= 12)
            or row["type"] == "ANNUAL_PLAN" and row.get("month") is not None):
        raise BusinessError("UPSTREAM_CONTRACT", "제출 요청의 월을 확인하지 못했습니다.")
    return {"id": identifier, **{key: row.get(key) for key in (
        "type", "year", "month", "title", "status", "message", "dueAt", "requestedAt",
        "submittedCount", "targetCount", "gapCriteria")}}


def _organization(row: dict) -> dict:
    """조직 선택에 필요한 이름과 실제 담당자를 정리한다.

    Args: row 원 서버 조직.
    Returns: ID·이름·코드·담당자.
    Raises: BusinessError 잘못된 식별자.
    Side Effects: 없음.
    """
    return {"id": _identifier(row.get("id")), "name": str(row.get("name") or "이름 미확인"),
            "code": row.get("code"), "managers": [{"name": str(item.get("name") or "담당자"),
            "email": item.get("email")} for item in _objects(row.get("managers"))]}


async def request_overview(client: WorkflowClient, basis: dict, role: str,
                           request_id: str | None = None) -> dict:
    """확정 손익 기준과 구분하여 같은 연도 제출 요청 및 선택 대상을 읽는다.

    Args: client 인증 업무 연결, basis 확정 손익 기준, role 최신 역할, request_id 선택 요청.
    Returns: 전체 요청·활성 조직·선택 요청 상세. 토큰은 서버 전용 키에 보관.
    Raises: BusinessError 불완전 목록·기준 불일치·조회 실패.
    Side Effects: 원 서버 GET만 수행한다.
    """
    if role != "PLANNER":
        return {"basis": dict(basis), "role": role, "status": "READ_ONLY",
                "message": "제출 요청은 경영기획팀 전용입니다. 경영진은 확정 손익과 수락 소명을 조회할 수 있습니다.",
                "requests": [], "organizations": [], "selected": None}
    requests = []
    for kind in ("MONTHLY_ACTUAL", "ANNUAL_PLAN"):
        cursor, seen = None, set()
        for _ in range(20):
            page = await client.request("GET", "/submission-requests", params={
                "type": kind, "year": basis["year"], "limit": 100, **({"cursor": cursor} if cursor else {})})
            for row in _objects(page.get("items")):
                if row.get("type") == kind and row.get("year") == basis["year"]:
                    requests.append(_public_request(row))
            cursor = page.get("nextCursor")
            if not cursor:
                break
            if not isinstance(cursor, str) or cursor in seen:
                raise BusinessError("REQUEST_LIST_INCOMPLETE", "요청 목록을 끝까지 확인하지 못했습니다.")
            seen.add(cursor)
        else:
            raise BusinessError("REQUEST_LIST_INCOMPLETE", "요청 목록이 조회 범위를 넘었습니다.")
    if len({row["id"] for row in requests}) != len(requests):
        raise BusinessError("UPSTREAM_CONTRACT", "제출 요청 목록이 중복되었습니다.")
    organizations, cursor, seen = [], None, set()
    for _ in range(20):
        page = await client.business._request("GET", "/organizations", params={"limit": 100, **({"cursor": cursor} if cursor else {})})
        organizations.extend(_organization(row) for row in _objects(page.get("items")))
        cursor = page.get("nextCursor")
        if not cursor:
            break
        if not isinstance(cursor, str) or cursor in seen:
            raise BusinessError("ORGANIZATION_LIST_INCOMPLETE", "요청 대상 조직을 끝까지 확인하지 못했습니다.")
        seen.add(cursor)
    else:
        raise BusinessError("ORGANIZATION_LIST_INCOMPLETE", "대상 조직이 조회 범위를 넘었습니다.")
    if len({row["id"] for row in organizations}) != len(organizations):
        raise BusinessError("UPSTREAM_CONTRACT", "요청 대상 조직이 중복되었습니다.")
    result = {"basis": dict(basis), "role": role, "status": "READY", "requests": requests,
              "organizations": organizations, "selected": None, "checkedAt": datetime.now(timezone.utc).isoformat()}
    if request_id:
        request_id = _identifier(request_id)
        listed = next((row for row in requests if row["id"] == request_id), None)
        if listed is None:
            raise BusinessError("REQUEST_NOT_FOUND", "선택 연도의 제출 요청을 다시 확인해 주세요.", 404)
        detail = await client.request("GET", "/submission-requests/" + request_id)
        current = _public_request(_object(detail.get("request")))
        if any(current[key] != listed[key] for key in ("id", "type", "year", "month")):
            raise BusinessError("WORKFLOW_CHANGED", "제출 요청의 기간이 바뀌었습니다.", 409)
        targets = []
        for row in _objects(detail.get("targets")):
            target = {"organization": _organization(_object(row.get("organization"))),
                      **{key: row.get(key) for key in ("selected", "requestedAt", "dueAt", "displayStatus", "workflowStatus")}}
            latest = row.get("latestSubmission")
            target["latestSubmission"] = {key: latest.get(key) for key in (
                "id", "status", "displayStatus", "label", "submittedAt")} if isinstance(latest, dict) else None
            targets.append(target)
        if len({row["organization"]["id"] for row in targets}) != len(targets):
            raise BusinessError("UPSTREAM_CONTRACT", "요청 대상 조직이 중복되었습니다.")
        result["selected"] = {"request": current, "targets": targets}
        result["_stateToken"] = _object(detail.get("request")).get("stateToken")
    return result


def request_public(context: dict) -> dict:
    """서버 내부 재검증 속성을 제외한 목록을 반환한다.

    Args: context 요청 목록.
    Returns: 공개 목록.
    Raises: 없음.
    Side Effects: 없음.
    """
    return {key: value for key, value in context.items() if not key.startswith("_")}


def request_fingerprint(context: dict, payload: dict) -> str:
    """발송 대상·기간·기존 요청 상태가 같은지 비교할 지문을 만든다.

    Args: context 재조회 목록/상세, payload 사용자 요청.
    Returns: SHA-256 지문.
    Raises: 없음.
    Side Effects: 없음.
    """
    ids = set(payload.get("organizationIds", []))
    matching = [row for row in context["requests"] if row["type"] == payload["type"] and row["month"] == payload.get("month")]
    value = {"basis": context["basis"], "requests": matching, "selected": context.get("selected"),
             "organizations": [row for row in context["organizations"] if row["id"] in ids], "token": context.get("_stateToken")}
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def prepare_request(context: dict, payload: dict, actor_id: str) -> PreparedRequest:
    """새 제출 요청 또는 기존 월간 요청의 대상 추가를 명시적 미리보기로 고정한다.

    Args: context 최신 전체 목록, payload 기간·조직·기한·본문, actor_id 사용자.
    Returns: 10분 유효 불변 미리보기.
    Raises: BusinessError 권한·중복·입력·기간·대상 변경.
    Side Effects: 없음. 승인/발송/확정본 변경 없음.
    """
    if context.get("role") != "PLANNER":
        raise BusinessError("PLANNER_REQUIRED", "요청 작성은 경영기획팀 계정에서 할 수 있습니다.", 403)
    kind, month = payload.get("type"), payload.get("month")
    if kind not in {"MONTHLY_ACTUAL", "ANNUAL_PLAN"} or (kind == "MONTHLY_ACTUAL" and (type(month) is not int or not 1 <= month <= 12)) or (kind == "ANNUAL_PLAN" and month is not None):
        raise BusinessError("INVALID_PERIOD", "월간 실적의 월 또는 연간 계획을 선택해 주세요.", 422)
    ids = payload.get("organizationIds")
    if not isinstance(ids, list) or not ids or len(ids) > 500 or len(set(ids)) != len(ids):
        raise BusinessError("INVALID_TARGETS", "요청할 조직을 중복 없이 선택해 주세요.", 422)
    ids = [_identifier(identifier) for identifier in ids]
    organizations = [row for row in context["organizations"] if row["id"] in ids]
    if len(organizations) != len(ids):
        raise BusinessError("INVALID_TARGETS", "현재 활성 조직을 다시 선택해 주세요.", 409)
    try:
        due = datetime.fromisoformat(str(payload.get("dueAt") or "").replace("Z", "+00:00"))
        if due.tzinfo is None or due <= datetime.now(timezone.utc):
            raise ValueError()
    except (ValueError, TypeError):
        raise BusinessError("INVALID_DUE_DATE", "현재 시각 이후의 회신 기한을 선택해 주세요.", 422) from None
    message = payload.get("message") or ""
    if not isinstance(message, str) or len(message) > 5000:
        raise BusinessError("INVALID_MESSAGE", "요청 내용을 5,000자 이내로 입력해 주세요.", 422)
    matches = [row for row in context["requests"] if row["type"] == kind and row["month"] == month]
    if len(matches) > 1:
        raise BusinessError("UPSTREAM_CONTRACT", "같은 기간의 요청이 중복되어 있습니다.", 409)
    operation, path = "CREATE_REQUEST", "/submission-requests"
    command = {"type": kind, "year": context["basis"]["year"], "month": month,
               "organizationIds": ids, "dueAt": due.isoformat(), "message": message.strip() or None}
    if matches:
        existing = matches[0]
        selected = context.get("selected")
        if not selected or selected["request"]["id"] != existing["id"]:
            raise BusinessError("REQUEST_DETAIL_REQUIRED", "기존 요청의 대상 조직을 먼저 확인해 주세요.", 409)
        if kind != "MONTHLY_ACTUAL" or selected["request"].get("status") != "OPEN":
            raise BusinessError("REQUEST_ALREADY_EXISTS", "같은 기간의 요청이 있습니다. 열린 월간 요청에만 대상을 추가할 수 있습니다.", 409)
        allowed = {row["organization"]["id"] for row in selected["targets"] if row.get("selected") is False
                   and row.get("displayStatus") not in {"EXCLUDED", "REJECTED"}}
        if any(identifier not in allowed for identifier in ids):
            raise BusinessError("TARGET_ALREADY_SELECTED", "이미 요청했거나 제외된 조직입니다. 대상 상태를 다시 확인해 주세요.", 409)
        operation, path = "ADD_TARGETS", f"/submission-requests/{existing['id']}/targets"
        command = {key: command[key] for key in ("organizationIds", "dueAt", "message")}
    identifier, expiry = str(uuid4()), datetime.now(timezone.utc) + timedelta(minutes=10)
    public = {"previewId": identifier, "status": "PREPARED", "operation": operation,
              "basis": context["basis"], "type": kind, "year": context["basis"]["year"], "month": month,
              "period": f"{context['basis']['year']}년" + (f" {month}월" if month else " 연간 계획"),
              "requestId": matches[0]["id"] if matches else None, "organizations": organizations,
              "dueAt": command["dueAt"], "message": command["message"], "expiresAt": expiry.isoformat(),
              "gapCriteria": matches[0].get("gapCriteria") if matches else None,
              "gapCriteriaSource": "기존 요청 기준" if matches else "발송 시 플랫폼의 현재 Gap 기준 적용"}
    return PreparedRequest(identifier, (context["basis"]["year"], context["basis"]["id"]), actor_id,
                           expiry, json.dumps(public, ensure_ascii=False), json.dumps(command, ensure_ascii=False),
                           path, request_fingerprint(context, payload), str(uuid4()))


def verify_request(prepared: PreparedRequest, context: dict, actor_id: str) -> None:
    """발송 직전에 사용자·기한·대상 상태의 변경을 검사한다.

    Args: prepared 고정 미리보기, context 재조회 목록, actor_id 최신 사용자.
    Returns: 없음.
    Raises: BusinessError 만료·권한·상태 변경.
    Side Effects: 없음.
    """
    public, command = json.loads(prepared.public_json), json.loads(prepared.command_json)
    payload = {"type": public["type"], "month": public["month"], "organizationIds": command["organizationIds"],
               "dueAt": command["dueAt"], "message": command["message"]}
    if prepared.actor_id != actor_id or prepared.expires_at <= datetime.now(timezone.utc):
        raise BusinessError("PREVIEW_EXPIRED", "미리보기가 만료되었습니다. 내용을 다시 확인해 주세요.", 409)
    prepare_request(context, payload, actor_id)
    if prepared.fingerprint != request_fingerprint(context, payload):
        raise BusinessError("WORKFLOW_CHANGED", "요청 대상이나 업무 상태가 바뀌었습니다. 새 미리보기를 확인해 주세요.", 409)


def verify_request_response(prepared: PreparedRequest, response: dict) -> str:
    """플랫폼 성공 응답의 요청 ID와 기간을 검증한다.

    Args: prepared 발송 명령, response 원 서버 성공 응답.
    Returns: 확인된 요청 ID.
    Raises: BusinessError 성공 여부를 확정할 수 없는 응답.
    Side Effects: 없음.
    """
    public = json.loads(prepared.public_json)
    current = _object(response.get("request")) if isinstance(response.get("request"), dict) else response
    try:
        identifier = _identifier(current.get("id"))
    except BusinessError:
        raise BusinessError("REQUEST_OUTCOME_UNKNOWN", "발송 결과의 요청 ID를 확인하지 못했습니다.", 502) from None
    if (any(current.get(key) != public.get(key) for key in ("type", "year", "month"))
            or public.get("requestId") and identifier != public["requestId"]):
        raise BusinessError("REQUEST_OUTCOME_UNKNOWN", "발송 결과의 대상 기간을 확인하지 못했습니다.", 502)
    return identifier
