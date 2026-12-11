"""P&L Agent(경영진 전용)의 제출 업무 조회 범위와 채팅 쓰기 요청 차단.

P&L Agent는 조회 전용이다. 제출 요청·소명 요청·승인 같은 업무 처리는 본 서비스(경영기획팀 화면)에서만 한다.
"""
from __future__ import annotations

from datetime import datetime, timezone
import re

from .business import BusinessClient, BusinessError, _identifier, _object, _objects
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


class WorkflowClient:
    """제출 업무 화면의 조회 범위만 확인하는 연결. 업무 서버에 쓰기 요청을 보내지 않는다."""

    def __init__(self, business: BusinessClient) -> None:
        """기존 사용자 인증과 테스트 전송 계층을 재사용한다.

        Args: business 인증된 기존 읽기 클라이언트.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 없음.
        """
        self.business = business

    async def context(self, basis: dict, organization_id: str, role: str, request_id: str | None = None) -> dict:
        """확정본에 포함된 조직인지 확인하고 조회 전용 안내를 돌려준다.

        Args: basis 서버가 확인한 확정본, organization_id 선택 조직, role 최신 사용자 역할,
            request_id 화면이 선택한 제출 요청(표시용).
        Returns: 기준·조직·READ_ONLY 상태. 처리 가능한 업무는 없다.
        Raises: BusinessError 잘못된 조직·기준 또는 인증 실패.
        Side Effects: 업무 GET(/home/divisions)만 수행한다.
        """
        organization_id = _identifier(organization_id)
        request_id = _identifier(request_id) if request_id is not None else None
        divisions = _object(await self.business._request("GET", "/home/divisions", params={
            "masterId": basis["id"], "year": basis["year"], "month": basis["month"], "period": "MONTH"}))
        if divisions.get("dataStatus") != "CONFIRMED":
            raise BusinessError("BASIS_MISMATCH", "선택 확정본의 조직 범위를 확인하지 못했습니다.", 409)
        selected = [row for row in (_object(item.get("organization")) for item in _objects(divisions.get("columns")))
                    if row.get("id") == organization_id]
        if len(selected) != 1:
            raise BusinessError("INVALID_ORGANIZATION", "선택 확정본에 포함된 조직을 선택해 주세요.", 400)
        return {"basis": dict(basis), "organization": {key: selected[0].get(key) for key in ("id", "name", "code")},
                "organizationSource": "CONFIRMED_BASIS", "requestId": request_id, "requestType": "MONTHLY_ACTUAL",
                "period": f"{basis['year']:04d}.{basis['month']:02d}", "role": role, "status": "READ_ONLY",
                "message": "경영진 계정은 손익과 소명을 조회할 수 있습니다.", "submissions": [], "requests": [],
                "allowedActions": [],
                "actionUnavailableReasons": {action: "경영기획팀 계정에서 처리할 수 있습니다." for action in WORKFLOW_ACTIONS},
                "checkedAt": datetime.now(timezone.utc).isoformat()}


def public_context(context: dict) -> dict:
    """업무 조회에서 서버 전용 상태 토큰을 제거한다.

    Args: context 내부 조회 결과.
    Returns: 공개 DTO 복사본.
    Raises: 없음.
    Side Effects: 없음.
    """
    return {key: value for key, value in context.items() if not key.startswith("_")}
