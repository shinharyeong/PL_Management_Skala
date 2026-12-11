"""P&L Agent(경영진 전용)의 제출 요청 화면 조회 범위.

제출 요청 작성·발송은 본 서비스(경영기획팀 화면)에서만 한다. 여기서는 조회 전용 안내만 돌려준다.
"""
from __future__ import annotations

from .workflow import WorkflowClient


async def request_overview(client: WorkflowClient, basis: dict, role: str,
                           request_id: str | None = None) -> dict:
    """제출 요청 화면의 조회 전용 안내를 만든다.

    Args: client 인증 업무 연결(호출 규약 유지), basis 확정 손익 기준, role 최신 역할, request_id 선택 요청(미사용).
    Returns: 기준·역할·READ_ONLY 상태와 빈 요청 목록.
    Raises: 없음.
    Side Effects: 없음. 업무 서버를 호출하지 않는다.
    """
    return {"basis": dict(basis), "role": role, "status": "READ_ONLY",
            "message": "제출 요청은 경영기획팀 전용입니다. 경영진은 확정 손익과 수락 소명을 조회할 수 있습니다.",
            "requests": [], "organizations": [], "selected": None}


def request_public(context: dict) -> dict:
    """서버 내부 속성을 제외한 목록을 반환한다.

    Args: context 요청 목록.
    Returns: 공개 목록.
    Raises: 없음.
    Side Effects: 없음.
    """
    return {key: value for key, value in context.items() if not key.startswith("_")}
