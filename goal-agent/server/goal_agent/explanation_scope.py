"""질문에 명시된 실제 조직의 소명만 답변 근거로 연결한다."""
from copy import deepcopy
import re


def named_explanation_scope(observation: dict, question: str, args: dict) -> dict:
    """실제 응답의 정식 조직명 하나가 질문에 있으면 원문 목록을 그 조직으로 한정한다.

    여러 조직·전사 비교 요청은 유지한다. 소명 원문은 조직 결정에 사용하지 않는다.
    서버 합계는 다시 계산하지 않으며 원래 전사 합계임을 표시한다.
    """
    text = re.sub(r"\s+", "", question).casefold()
    if re.search(r"전사|전체|모든|조직별|사업부별|순위", text):
        return observation
    data = observation.get("data", {})
    candidates = {}
    for card in [*data.get("items", []), *data.get("reviewing", [])]:
        organization = card.get("organization")
        if not isinstance(organization, dict):
            continue
        name, identifier = organization.get("name"), organization.get("id")
        if isinstance(name, str) and name.strip() and isinstance(identifier, str) and re.fullmatch(r"[1-9][0-9]*", identifier) \
                and re.sub(r"\s+", "", name).casefold() in text:
            candidates[identifier] = organization
    if len(candidates) != 1:
        return observation
    identifier, organization = next(iter(candidates.items()))
    if args.get("organizationId") and str(args["organizationId"]) != identifier:
        raise ValueError("질문에 명시한 조직과 소명 조회 조직이 다릅니다.")
    selected = deepcopy(observation)
    for key in ("items", "reviewing"):
        if key in selected["data"]:
            selected["data"][key] = [card for card in selected["data"][key] if str(card.get("organization", {}).get("id")) == identifier]
    selected["data"]["organizationSelection"] = {**organization, "mode": "QUESTION_EXACT_NAME"}
    selected["source"]["clientFilter"] = {"organizationId": identifier}
    selected["warnings"] = [*selected.get("warnings", []), "원문 목록은 질문의 명시 조직만 포함합니다. 기존 합계 필드는 전사 합계입니다."]
    return selected
