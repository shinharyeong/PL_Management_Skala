"""조회한 수락 소명에 연결한 추가 확인·개선 조치 초안을 메모리에서 구성한다."""
from copy import deepcopy
from decimal import Decimal, InvalidOperation
import re

from .facts import render_answer


def _source_case(analysis: dict, evidence_id: str, organization_id: str, explanation_id: str) -> tuple[dict, dict]:
    """현재 기준의 실제 단건 수락 소명 관찰과 원문을 확인한다.

    Args: analysis 현재 분석, evidence_id 조회 근거, organization_id 조직, explanation_id 소명 식별자.
    Returns: 같은 기준·조직·소명의 관찰과 카드.
    Raises: ValueError 미조회 근거, 다른 기준·비교·조직·소명, 잘못된 원문·금액.
    Side Effects: 없음. 근거를 조회하거나 수정하지 않는다.
    """
    if not isinstance(evidence_id, str) or not evidence_id.strip() or len(evidence_id) > 100:
        raise ValueError("먼저 조회한 수락 소명 근거 ID를 지정해 주세요.")
    if any(not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", value)
           or int(value) > 9223372036854775807 for value in (organization_id, explanation_id)):
        raise ValueError("조회한 조직과 소명의 실제 ID를 지정해 주세요.")
    matches = [item for item in analysis.get("evidence", []) if item.get("id") == evidence_id]
    if len(matches) != 1 or matches[0].get("tool") != "explanations":
        raise ValueError("후속조치 초안은 먼저 조회한 수락 소명 한 건의 근거가 필요합니다.")
    source, basis = matches[0], analysis.get("basis")
    data = source.get("data")
    if not isinstance(basis, dict) or not isinstance(data, dict) \
            or data.get("scope") != "ACCEPTED_EXPLANATION_CASE" or data.get("comparison") != "ACTUAL_VS_PLAN" \
            or data.get("masterId") != basis.get("id") \
            or type(data.get("year")) is not int or data["year"] != basis.get("year") \
            or type(data.get("month")) is not int or data["month"] != basis.get("month") \
            or data.get("organizationId") != organization_id:
        raise ValueError("선택 기준월·확정본·조직의 실적 대비 계획 소명 한 건을 다시 조회해 주세요.")
    items = data.get("items")
    if not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict):
        raise ValueError("후속조치 초안에는 수락 소명 한 건의 원문이 필요합니다.")
    card = items[0]
    organization = card.get("organization")
    if not isinstance(organization, dict) or organization.get("id") != organization_id \
            or card.get("explanationId") != explanation_id \
            or any(not isinstance(value, str) or not value.strip()
                   for value in (organization.get("name"), card.get("item"), card.get("answer"))):
        raise ValueError("조직·소명 ID와 조회한 원문이 일치하지 않습니다.")
    gap = card.get("gapAmount")
    try:
        if not isinstance(gap, str) or len(gap) > 100 or not Decimal(gap).is_finite():
            raise ValueError("보고 항목의 확인된 차액이 필요합니다.")
    except InvalidOperation as error:
        raise ValueError("보고 항목의 확인된 차액이 필요합니다.") from error
    return source, card


def _draft_lines(values: list[str], source: dict) -> list[str]:
    """질문·조치 문장을 제한하고 숫자는 실제 소명 근거로만 렌더링한다.

    Args: values 모델이 제안한 질문 또는 조치, source 검증된 단건 근거.
    Returns: 같은 근거의 수치만 인용한 문장 목록.
    Raises: ValueError 개수·길이·내용 형식 또는 근거 없는 숫자.
    Side Effects: 없음.
    """
    if not isinstance(values, list) or not 1 <= len(values) <= 5 \
            or any(not isinstance(value, str) or not value.strip() or len(value) > 300 for value in values):
        raise ValueError("질문과 조치는 각각 비어 있지 않은 문장 한 개부터 다섯 개까지, 문장당 삼백 자 이내로 작성해 주세요.")
    result = [render_answer(value.strip(), [source], [source["id"]], compact=True)[0] for value in values]
    if any(len(value) > 300 for value in result):
        raise ValueError("근거 값을 표시한 질문·조치는 문장당 삼백 자 이내여야 합니다.")
    return result


def prepare_followup(analysis: dict, args: dict, selected_explanation: dict | None = None) -> dict:
    """조회한 수락 소명에서 사용자 검토용 후속조치 초안 관찰을 만든다.

    Args: analysis 고정 분석, args 근거·조직·소명 ID와 질문·조치 문장, selected_explanation 화면에서 선택한 ID 또는 None.
    Returns: 원문·차액·확인 질문·담당과 기한이 미지정된 조치를 담은 관찰.
    Raises: ValueError 인자·선택·조회 근거 불일치 또는 근거 없는 수치.
    Side Effects: 없음. 발송·업무 등록·승인·기한 약속을 수행하지 않는다.
    """
    required = {"evidenceId", "organizationId", "explanationId", "questions", "actions"}
    if not isinstance(args, dict) or set(args) != required:
        raise ValueError("수락 소명 근거·조직·소명 ID와 확인 질문·조치만 지정해 주세요.")
    if selected_explanation is not None and (
            not isinstance(selected_explanation, dict)
            or any(args[key] != selected_explanation.get(key) for key in ("organizationId", "explanationId"))):
        raise ValueError("관제에서 선택한 조직과 소명의 후속조치만 작성할 수 있습니다.")
    source, card = _source_case(analysis, args["evidenceId"], args["organizationId"], args["explanationId"])
    questions, titles = _draft_lines(args["questions"], source), _draft_lines(args["actions"], source)
    organization = {key: card["organization"][key] for key in ("id", "name")}
    data = {"basis": deepcopy(analysis["basis"]), "sourceEvidenceId": source["id"], "organization": organization,
            "explanationId": args["explanationId"], "item": card["item"], "gapWon": card["gapAmount"],
            "reason": card["answer"], "subject": f"{organization['name']} · {card['item']} 추가 확인 및 개선 조치 검토",
            "questions": questions,
            "actions": [{"id": f"action-{index + 1}", "title": title, "owner": None, "dueDate": None, "status": "DRAFT"}
                        for index, title in enumerate(titles)], "status": "DRAFT", "sent": False}
    return {"label": "선택 소명의 추가 확인·개선 조치 초안", "data": data,
            "source": {"path": "server:followup-draft", "params": {"sourceEvidenceId": source["id"],
                       "organizationId": args["organizationId"], "explanationId": args["explanationId"]}},
            "warnings": ["사용자 검토용 초안입니다. 요청 발송·업무 등록·추진 승인·조치 완료를 수행하지 않았습니다.",
                         "담당자와 기한은 아직 지정하지 않았습니다. 보고 항목 차액은 조직 전체 영업이익 차이나 개선 효과가 아닙니다."]}


def current_followup(analysis: dict) -> dict:
    """현재 초안 포인터와 원천 소명의 기준·내용 일치를 다시 검증한다.

    Args: analysis 현재 분석 메모리.
    Returns: 현재 기준에 속한 검증된 후속조치 관찰.
    Raises: ValueError 초안 미준비, 다른 기준·원천, 변경된 원문·조치 상태.
    Side Effects: 없음. 예전 실행의 관찰을 자동 선택하지 않는다.
    """
    pointer = analysis.get("followupEvidenceId")
    matches = [item for item in analysis.get("evidence", []) if item.get("id") == pointer]
    if not pointer or len(matches) != 1 or matches[0].get("tool") != "prepare_followup":
        raise ValueError("현재 질문에서 먼저 후속조치 초안을 준비해 주세요.")
    observation = matches[0]
    data = observation.get("data")
    if not isinstance(data, dict) or not isinstance(data.get("basis"), dict) \
            or any(data["basis"].get(key) != analysis.get("basis", {}).get(key) for key in ("id", "year", "month")) \
            or data.get("status") != "DRAFT" or data.get("sent") is not False:
        raise ValueError("현재 기준의 미발송 초안을 확인하지 못했습니다.")
    organization = data.get("organization")
    if not isinstance(organization, dict):
        raise ValueError("초안의 대상 조직을 확인하지 못했습니다.")
    _, card = _source_case(analysis, data.get("sourceEvidenceId"), organization.get("id"), data.get("explanationId"))
    if organization != {key: card["organization"][key] for key in ("id", "name")} \
            or any(data.get(key) != card.get(source) for key, source in (("item", "item"), ("gapWon", "gapAmount"), ("reason", "answer"))):
        raise ValueError("초안과 조회한 소명 원문·차액이 일치하지 않습니다.")
    questions, actions = data.get("questions"), data.get("actions")
    if not isinstance(questions, list) or not 1 <= len(questions) <= 5 \
            or any(not isinstance(value, str) or not value.strip() or len(value) > 300 for value in questions) \
            or not isinstance(actions, list) or not 1 <= len(actions) <= 5:
        raise ValueError("초안의 확인 질문과 개선 조치를 확인하지 못했습니다.")
    for index, action in enumerate(actions):
        if not isinstance(action, dict) or action.get("id") != f"action-{index + 1}" \
                or not isinstance(action.get("title"), str) or not action["title"].strip() or len(action["title"]) > 300 \
                or action.get("status") != "DRAFT" or action.get("owner") is not None or action.get("dueDate") is not None:
            raise ValueError("사용자 검토 전 조치의 담당·기한·상태를 확인하지 못했습니다.")
    return observation


def request_text(data: dict) -> str:
    """검증된 초안을 사용자가 편집·복사할 수 있는 일반 텍스트로 만든다.

    Args: data current_followup으로 검증한 초안 관찰의 data.
    Returns: 제목·기준·항목 차액·원문·질문과 미발송 상태를 표시한 문자열. 개선 조치 표는 별도로 표시한다.
    Raises: KeyError 필수 검증 데이터 누락, InvalidOperation 잘못된 차액.
    Side Effects: 없음. 파일·클립보드·업무 데이터에 쓰지 않는다.
    """
    basis = data["basis"]
    gap = format(Decimal(data["gapWon"]), "+,f")
    return "\n".join([
        f"[후속조치 검토 초안] {data['subject']}",
        f"기준: {basis['year']}년 {basis['month']}월 · {basis.get('label', basis['id'])} · masterId {basis['id']}",
        f"대상: {data['organization']['name']} · {data['item']} · 소명 ID {data['explanationId']}",
        f"보고 항목 계획 대비 차액: {gap}원 (조직 전체 영업이익 차이·개선 효과 아님)",
        "", "수락 소명 원문:", data["reason"], "", "추가 확인 요청:",
        *[f"- {question}" for question in data["questions"]],
        "", "개선 조치의 담당자와 기한은 별도 검토표에서 확인할 항목입니다.",
        "이 문서는 검토용 초안이며 아직 발송되지 않았습니다. 업무 등록·추진 승인·조치 완료를 뜻하지 않습니다.",
    ])
