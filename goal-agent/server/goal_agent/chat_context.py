"""화면이 채팅 원문 뒤에 넣는 선택 문맥을 읽는다."""

import json


def split_dashboard_prompt(message: str) -> tuple[str, str | None]:
    """채팅 요청과 기존 대시보드가 전달한 조직 힌트를 구분한다.

    Args: message 사용자 문장과 선택적으로 화면이 덧붙인 문맥.
    Returns: 채팅 원문과 선택 조직 힌트. 이 힌트는 사용자의 권한을 나타내지 않는다.
    Raises: 없음. 형식이 다른 메시지는 원문 그대로 반환한다.
    Side Effects: 없음.
    """
    question, marker, suffix = message.partition("\n\n대시보드 선택 문맥: ")
    if not marker:
        return message, None
    try:
        context, end = json.JSONDecoder().raw_decode(suffix)
    except ValueError:
        return message, None
    if not isinstance(context, dict) or not suffix[end:].startswith(". 실제 질문을 우선하세요."):
        return message, None
    organization = context.get("organizationId")
    return question, organization if isinstance(organization, str) and organization else None
