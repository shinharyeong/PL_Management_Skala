"""관찰의 금액·비율을 서버가 식별하고 모델의 숫자 대신 렌더링한다."""
from decimal import ROUND_DOWN, Context, Decimal, InvalidOperation
import re
from typing import Any
from .workforce_chat import workforce_preview_facts

MONEY = {"actual": "전망", "op": "영업이익", "revenue": "매출", "cost": "비용", "vsPlanAmount": "계획 대비 차이",
         "vsPrevEstimateAmount": "이전 추정 대비 차이",
         "opDiff": "영업이익 차이", "gapAmount": "소명 대상 차액", "gapTotal": "조회 범위 차액 합계", "classifiedTotal": "분류 차액 합계"}
PERCENT = {"vsPlanRate": "계획 대비 비율", "vsPrevEstimateRate": "이전 추정 대비 비율", "opMarginRate": "영업이익률", "opMargin": "영업이익률", "opDiffRate": "영업이익 차이율", "opContributionRate": "영업이익 기여율"}
MARGIN = {"actualRate": "영업이익률", "planRate": "계획 영업이익률", "prevEstimateRate": "이전 추정 영업이익률",
          "vsPlanPoint": "계획 대비 영업이익률 차이", "vsPrevEstimatePoint": "이전 추정 대비 영업이익률 차이"}
EOK = {"targetProfitEok": "영업이익 목표", "currentEok": "현재 연간 전망", "gapEok": "필요한 이익 개선", "projectedEok": "후보 가정 반영 전망", "residualEok": "잔여 Gap",
       "gainEok": "후보 가정의 이익 효과", "salesEok": "매출 조건", "salesGainEok": "매출 가정의 이익 효과", "costEok": "순절감 조건",
       "missingSalesEok": "추가 매출 근거 필요액", "missingCostEok": "추가 순절감 근거 필요액"}
KEYS = {"OP": "영업이익", "REVENUE": "매출", "COST": "영업비용"}
INSIGHT_MONEY = {"amountWon": "소명 항목 차액", "impactWon": "기준 항목 차액", "gapWon": "계획 차이",
    "originDifferenceWon": "최초 계획 차이", "cumulativeDifferenceWon": "누적 계획 차이", "offsetGapWon": "확인된 계획 차이 감소분",
    "remainingGapWon": "남은 계획 차이 · 정산 잔액 아님", "plan": "항목 계획", "actual": "항목 실적",
    "estimate": "항목 추정", "diff": "항목 계획 차이", "cumulative": "항목 누적 계획 차이"}
MONTHLY_OP_MONEY = {"actualWon": "기준월 영업이익 실적", "planWon": "기준월 영업이익 계획",
                    "gapWon": "기준월 영업이익 계획 대비 차이"}
TIMELINE_MONEY = {"actualWon": "영업이익 실적", "planWon": "영업이익 승인 계획", "gapWon": "영업이익 계획 대비 차이",
                  "revenueWon": "매출 실적", "costWon": "영업비용 실적"}
PERIODS = {"month": "대상 월", "baseMonth": "최초 기준 월", "targetMonth": "예정 월", "periodFrom": "시작 월",
           "periodTo": "마지막 월", "firstMonth": "최초 월", "lastMonth": "마지막 월"}


def fact_catalog(observation: dict) -> list[dict]:
    """알려진 금액·비율 필드만 경로·조직과 함께 사실 목록으로 만든다.

    Args: observation 실제 API/계산 관찰.
    Returns: 서버가 값과 단위를 결정한 fact 목록.
    Raises: 없음. 미확인 숫자 필드는 제외한다.
    Side Effects: 없음.
    """
    if observation["tool"] == "update_workforce_preview":
        return workforce_preview_facts(observation)
    result: list[dict] = []
    subject = observation["label"]
    if observation["tool"] in {"insight_signals", "report_templates"} and isinstance(observation["data"], dict) and isinstance(observation["data"].get("items"), list):
        count = len(observation["data"]["items"])
        result.append({"id": f"fact-{observation['id']}-0", "evidenceId": observation["id"], "path": "/items",
            "subject": subject, "label": "이번 응답의 항목 수", "value": str(count), "unit": "COUNT", "display": f"{count}건"})
    basis = observation["data"].get("basis") if isinstance(observation["data"], dict) else None
    if (observation["tool"].startswith("historical_") or observation["tool"] in {"monthly_pnl", "monthly_timeline", "monthly_metrics"}) and isinstance(basis, dict) and type(basis.get("year")) is int and type(basis.get("month")) is int:
        subject = f"{basis['year']}년 {basis['month']}월 · {subject}"
        result.append({"id": f"fact-{observation['id']}-0", "evidenceId": observation["id"], "path": "/basis",
            "subject": subject, "label": "비교 기준 월", "value": f"{basis['year']:04d}-{basis['month']:02d}",
            "unit": "PERIOD", "display": f"{basis['year']}년 {basis['month']}월"})
    collect_facts(observation["data"], "", subject, observation, result)
    return result


def collect_facts(value: Any, path: str, subject: str, observation: dict, result: list[dict]) -> None:
    """관찰 구조를 따라 명시적으로 알려진 단위의 잎만 수집한다.

    Args: value JSON, path 실제 경로, subject 조직/항목, observation 근거, result 수집 목록.
    Returns: 없음.
    Raises: 없음. 유한 Decimal이 아닌 값은 생략한다.
    Side Effects: result 메모리 목록만 추가한다.
    """
    if isinstance(value, list):
        for index, item in enumerate(value):
            collect_facts(item, f"{path}/{index}", subject, observation, result)
        return
    if not isinstance(value, dict):
        return
    if observation["tool"] == "monthly_timeline" and re.fullmatch(r"/months/\d+", path) and value.get("status") == "AVAILABLE":
        basis = value.get("basis")
        if isinstance(basis, dict) and type(basis.get("year")) is int and type(basis.get("month")) is int:
            period = f"{basis['year']}년 {basis['month']}월"
            subject = f"{period} · 전사"
            result.append({"id": f"fact-{observation['id']}-{len(result)}", "evidenceId": observation["id"], "path": f"{path}/basis",
                "subject": subject, "label": "확정 실적 월", "value": f"{basis['year']:04d}-{basis['month']:02d}",
                "unit": "PERIOD", "display": period})
    if observation["tool"] == "report_template_preview" and value.get("missing") is True:
        return
    org = value.get("organization")
    if isinstance(org, dict) and isinstance(org.get("name"), str):
        subject = org["name"]
    insight = observation["tool"] in {"insight_signal", "insight_signals"}
    if insight and isinstance(value.get("orgName"), str) and ("orgId" in value or "organizationId" in value):
        subject = value["orgName"]
    if insight and isinstance(value.get("month"), str):
        subject = f"{subject} · {value['month']}"
    if insight and path.endswith("/balance") and value.get("scope") != "ITEM_PLAN_VARIANCE_REFERENCE":
        return
    for key in ("reportItemName", "name", "key", "item", "label"):
        if isinstance(value.get(key), str):
            detail = KEYS.get(value[key], value[key])
            subject = detail if subject == observation["label"] else f"{subject} · {detail}"
            break
    if observation["tool"] == "calculate_scenarios" and path == "/metrics":
        subject = "선택 경로"
    for key, raw in value.items():
        location = f"{path}/{key}"
        if isinstance(raw, (dict, list)):
            collect_facts(raw, location, subject, observation, result)
            continue
        if observation["tool"] == "insight_summary" and key == "signalCount" and type(raw) is int and raw >= 0:
            result.append({"id": f"fact-{observation['id']}-{len(result)}", "evidenceId": observation["id"], "path": location,
                "subject": subject, "label": "요약 신호 수", "value": str(raw), "unit": "COUNT", "display": f"{raw}건"})
            continue
        if insight and key in PERIODS and isinstance(raw, str) and re.fullmatch(r"\d{4}-(?:0[1-9]|1[0-2])", raw):
            result.append({"id": f"fact-{observation['id']}-{len(result)}", "evidenceId": observation["id"], "path": location,
                "subject": subject, "label": PERIODS[key], "value": raw, "unit": "PERIOD", "display": f"{raw[:4]}년 {int(raw[5:])}월"})
            continue
        report_money = observation["tool"] == "report_template_preview" and key == "won"
        if observation["tool"] == "report_template_preview" and not report_money:
            continue
        special_money = "워터폴 금액" if observation["tool"] == "waterfall" and key == "amount" else "전사 영업이익 계획 차이" if observation["tool"] == "profit_drivers" and key == "total" and path == "" else None
        if observation["tool"] == "monthly_pnl" and (path == "/worstUnderperformance" or re.fullmatch(r"/organizations/\d+", path)):
            special_money = MONTHLY_OP_MONEY.get(key)
        if observation["tool"] == "monthly_timeline" and re.fullmatch(r"/months/\d+/company", path):
            special_money = TIMELINE_MONEY.get(key)
        if observation["tool"] == "monthly_metrics" and re.fullmatch(r"/values/\d+", path):
            special_money = {"actual": "기준월 실적", "plan": "기준월 계획", "previousEstimate": "전월에 예측한 기준월 추정",
                             "profitImpactWon": "다른 손익이 같을 때 비용 차이의 이익 영향"}.get(key)
        margin = observation["tool"] in {"company_pnl", "historical_pnl", "monthly_pnl"} and path.endswith("/opMargin") and key in MARGIN
        unit = "PERCENT_POINT" if margin and key.endswith("Point") else "PERCENT" if margin else "WON" if key in MONEY or (insight and key in INSIGHT_MONEY) or report_money or special_money else "PERCENT" if key in PERCENT else "EOK" if key in EOK and observation["tool"] == "calculate_scenarios" else None
        if unit is None or raw is None or isinstance(raw, bool):
            continue
        try:
            numeric = Decimal(str(raw))
            if not numeric.is_finite():
                continue
        except InvalidOperation:
            continue
        if unit in ("WON", "EOK"):
            display, money_unit = money_display(numeric if unit == "WON" else numeric.scaleb(8, Context(prec=len(numeric.as_tuple().digits) + 9)))
        else:
            display, money_unit = format(numeric, "f"), None
            if "." in display:
                display = display.rstrip("0").rstrip(".")
        label = ("보고서 셀의 원 금액" if report_money else None) or special_money or (MARGIN[key] if margin else None) or (INSIGHT_MONEY.get(key) if insight else None) or MONEY.get(key) or PERCENT.get(key) or EOK[key]
        if key == "actual" and observation["tool"] in {"historical_pnl", "monthly_pnl"}:
            label = "월 실적" if observation["data"].get("period") == "MONTH" else "연간 전망"
        result.append({"id": f"fact-{observation['id']}-{len(result)}", "evidenceId": observation["id"], "path": location,
            "subject": subject, "label": label, "value": str(raw), "unit": unit,
            "display": display + ("%p" if unit == "PERCENT_POINT" else "%" if unit == "PERCENT" else money_unit)})


def money_display(won: Decimal) -> tuple[str, str]:
    """답변 문장용 금액 표시. 원 금액(value)은 바꾸지 않고 표시만 화면 규칙(NFR-DISP-001)을 따른다.

    Args: won 원 단위 십진 금액. Returns: (쉼표가 붙은 숫자 문자열, 단위 "억 원" 또는 "원").
    Raises: 없음. Side Effects: 없음.
    0.01억 원 이상은 전사 손익 화면처럼 억 원 소수 셋째 자리부터 버리고(0 쪽으로) 끝자리 0은 생략한다.
    그보다 작으면 0으로 보이지 않게 원 단위 정확한 값으로 쓴다.
    """
    # 기본 28자리 정밀도를 넘는 큰 금액도 반올림·예외 없이 다루도록 자릿수에 맞춘 정밀도를 쓴다.
    context = Context(prec=max(28, len(won.as_tuple().digits) + abs(won.as_tuple().exponent) + 12))
    eok = context.divide(won, Decimal(100000000))
    if abs(eok) < Decimal("0.01"):
        text = format(won, ",f")
        return (text.rstrip("0").rstrip(".") if "." in text else text), "원"
    text = format(eok.quantize(Decimal("0.01"), rounding=ROUND_DOWN, context=context), ",f")
    return text.rstrip("0").rstrip("."), "억 원"


def render_answer(answer: str, evidence: list[dict], selected_ids: list[str], *, compact: bool = False) -> tuple[str, list[dict]]:
    """모델의 숫자 대신 실제 인용 경로에서 얻은 수치를 삽입한다.

    Args: answer [[fact-ID]] 문장, evidence 관찰 목록, selected_ids 인용된 관찰 ID, compact 상세 라벨을 별도 facts로 분리.
    Returns: 실제 값으로 렌더링한 문장과 사용한 typed facts.
    Raises: ValueError: 직접 적은 숫자·다른 근거의 fact·미확인 단위.
    Side Effects: 없음. 선택 근거의 실제 조직명과 제한된 보고 항목 코드는 직접 숫자 검사에서 제외하되 인과관계는 자동 검증하지 않는다.
    """
    selected = {e["id"]: e for e in evidence if e["id"] in selected_ids}
    facts = {fact["id"]: fact for e in selected.values() for fact in fact_catalog(e)}
    identifiers = re.findall(r"\[\[([^\[\]]+)\]\]", answer)
    remainder = re.sub(r"\[\[[^\[\]]+\]\]", "", answer)
    for observation in selected.values():
        for name in organization_names(observation["data"]):
            remainder = remainder.replace(name, "")
        remainder = allow_report_item_digits(remainder, observation)
    literal = re.search(r"\d[\d,.]*", remainder)
    if literal:
        excerpt = remainder[max(0, literal.start() - 16):literal.end() + 16]
        raise ValueError(f"본문의 직접 숫자를 수정해야 합니다: {excerpt!r}. 금액·비율은 [[fact-ID]]로 바꾸고 순번·과제 코드·날짜는 숫자 없이 표현하세요.")
    if any(identifier not in facts for identifier in identifiers):
        raise ValueError("인용한 근거의 실제 fact ID만 사용할 수 있습니다.")
    if compact:
        # 문장 뒤에 숫자만 붙이는 모델 표현은 실제 조직·기간·지표를 갖춘 인용으로 보완한다.
        orphan_pattern = r"(?:(?<=니다)|(?<=세요)|(?<=어요)|(?<=에요)|(?<=예요)|(?<=이다)|(?<=[.!?]))[ \t]+(?:\[\[[^\[\]]+\]\][ \t]*)+|(?:\[\[[^\[\]]+\]\][ \t]*){2,}"
        for match in reversed(list(re.finditer(orphan_pattern, answer))):
            references = re.findall(r"\[\[([^\[\]]+)\]\]", match.group())
            details = []
            for identifier in references:
                fact = facts[identifier]
                detail = f"{fact['subject']} · {fact['label']}: {fact['display']}"
                if detail not in details:
                    details.append(detail)
            trailing_space = " " if match.group().endswith((" ", "\t")) else ""
            answer = answer[:match.start()] + " (" + "; ".join(details) + ")" + trailing_space + answer[match.end():]
    used = []
    for identifier in identifiers:
        fact = facts[identifier]
        rendered = fact["display"] if compact else f"{fact['display']} ({fact['subject']} · {fact['label']})"
        answer = answer.replace(f"[[{identifier}]]", rendered)
        if fact not in used:
            used.append(fact)
    return re.sub(r"[ \t]{2,}", " ", answer).strip(), used


def organization_names(value: Any) -> set[str]:
    """실제 조직 필드의 이름만 추려 숫자를 포함한 고유명사를 허용한다.

    Args: value 조회한 JSON.
    Returns: organization.name에 실제 존재하는 조직명 집합.
    Raises: 없음.
    Side Effects: 없음.
    """
    if isinstance(value, list):
        return set().union(*(organization_names(item) for item in value))
    if not isinstance(value, dict):
        return set()
    org = value.get("organization")
    result = {org["name"]} if isinstance(org, dict) and isinstance(org.get("name"), str) else set()
    for item in value.values():
        if isinstance(item, (dict, list)):
            result.update(organization_names(item))
    return result


def safe_report_item_name(value: Any) -> bool:
    """보고 항목의 영문·숫자 결합 코드만 숫자 검사 예외 후보로 확인한다.

    Args: value 구조화된 item 또는 reportItemName의 실제 문자열.
    Returns: B2B·5G처럼 모든 숫자가 영문 코드에 붙은 짧은 이름이면 True.
    Raises: 없음.
    Side Effects: 없음. 숫자만인 이름·금액·수량·기간 문장·자유 원문을 허용하지 않는다.
    """
    if not isinstance(value, str) or value != value.strip() or not 1 <= len(value) <= 120 \
            or not re.fullmatch(r"[A-Za-z0-9가-힣 /&().·_\-]+", value):
        return False
    numbers = list(re.finditer(r"[0-9]+", value))
    amount_units = r"원|억|조|만|천|백|십|달러|유로|엔|위안|USD|KRW|EUR|JPY|CNY|GBP|%|퍼센트|명|건|개월|년|월|일|배|M/M|MM"
    if not numbers or re.search(r"[0-9][0-9,.]*\s*(?:" + amount_units + ")", value, re.IGNORECASE) \
            or re.search(r"(?:USD|KRW|EUR|JPY|CNY|GBP)\s*[0-9]", value, re.IGNORECASE):
        return False
    return all(re.search(r"[A-Za-z]", value[max(0, match.start() - 1):match.start()]
                         + value[match.end():match.end() + 1]) for match in numbers)


def report_item_names(observation: dict) -> set[str]:
    """허용된 실제 조회 경로의 조직별 보고 항목 이름만 읽는다.

    Args: observation 선택·인용된 실제 업무 조회 근거.
    Returns: 소명 items·월간 수락 소명·이익 차이 items에 있는 검증한 이름 집합.
    Raises: 없음.
    Side Effects: 없음. answer/reason/name/label 및 임의 중첩 필드에서 이름을 수집하지 않는다.
    """
    data, tool = observation.get("data"), observation.get("tool")
    if not isinstance(data, dict):
        return set()
    if tool in {"explanations", "historical_explanations", "profit_drivers"}:
        rows = data.get("items")
    elif tool == "monthly_pnl":
        organizations = data.get("organizations")
        rows = [card for row in organizations if isinstance(row, dict) and isinstance(row.get("explanations"), list)
                for card in row["explanations"]] if isinstance(organizations, list) else []
    else:
        return set()
    names = set()
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        org = row.get("organization")
        if not isinstance(org, dict) or not isinstance(org.get("id"), str) or not re.fullmatch(r"[1-9][0-9]*", org["id"]) \
                or not isinstance(org.get("name"), str) or not org["name"].strip():
            continue
        if tool != "profit_drivers" and (not isinstance(row.get("explanationId"), str)
                or not re.fullmatch(r"[1-9][0-9]*", row["explanationId"])
                or not isinstance(row.get("answer"), str) or not row["answer"].strip()
                or row.get("status", "ACCEPTED") != "ACCEPTED" or row.get("verdict", "ACCEPTED") != "ACCEPTED"):
            continue
        name = row.get("reportItemName" if tool == "profit_drivers" else "item")
        if safe_report_item_name(name):
            names.add(name)
    return names


def allow_report_item_digits(text: str, observation: dict) -> str:
    """본문에 정확히 등장한 보고 항목 이름 안의 코드 숫자만 검사에서 제외한다.

    Args: text fact·조직명 예외 처리 후 검사 문장, observation 선택한 실제 근거.
    Returns: 정확한 이름의 숫자만 제거한 검사 사본. 짝이 맞는 Markdown 강조·코드와 일반 조사 조합을 지원한다.
    Raises: 없음.
    Side Effects: 없음. 실제 답변·임의 접두/접미 항목명·이름 밖 직접 숫자·금액은 변경하지 않는다.
    """
    boundary = r"(?:$|[\s,.;:!?()\[\]{}\"'‘’“”])"
    particles = r"(?:(?:에서|으로|에게서|에게|부터|까지|에|로|와|과)(?:는|도|만)?|은|는|이|가|을|를|의|도|만|입니다|이며|이고|이라는|이라고)"
    for name in sorted(report_item_names(observation), key=len, reverse=True):
        suffix = r"(?=" + boundary + "|" + particles + boundary + ")"
        masked = re.sub(r"[0-9]", "", name)
        wrapped = r"(?<![A-Za-z0-9가-힣_/&·.\-*`])(?P<marker>\*\*\*|\*\*|\*|___|__|_|``|`)" \
            + re.escape(name) + r"(?P=marker)(?![*_`])" + suffix
        text = re.sub(wrapped, r"\g<marker>" + masked + r"\g<marker>", text)
        pattern = r"(?<![A-Za-z0-9가-힣_/&·.\-])" + re.escape(name) + suffix
        text = re.sub(pattern, masked, text)
    return text


def quote_catalog(observation: dict) -> list[dict]:
    """실제 조직과 원문 행에 안정적인 선택 ID를 붙인다.

    Args: observation 실제 업무 API 관찰.
    Returns: quote ID·조직·원문·원천 경로 목록.
    Raises: 없음.
    Side Effects: 없음. 문장을 재작성하거나 조직을 추측하지 않는다.
    """
    result: list[dict] = []
    collect_quotes(observation["data"], "", observation["id"], result)
    return result


def collect_quotes(value: Any, path: str, evidence_id: str, result: list[dict]) -> None:
    """조직 객체와 사유가 같이 존재하는 행만 인용 목록에 추가한다.

    Args: value JSON, path 현재 경로, evidence_id 실제 관찰, result 수집 목록.
    Returns: 없음.
    Raises: 없음.
    Side Effects: result 목록만 갱신한다.
    """
    if isinstance(value, list):
        for index, row in enumerate(value):
            collect_quotes(row, f"{path}/{index}", evidence_id, result)
        return
    if not isinstance(value, dict):
        return
    organization = value.get("organization")
    if isinstance(organization, dict) and str(organization.get("id", "")).isdigit() and isinstance(organization.get("name"), str) and organization["name"]:
        for key in ("answer", "text", "explanation", "reason", "reviewNote"):
            raw = value.get(key)
            if isinstance(raw, str) and len(raw.strip()) >= 8:
                result.append({"id": f"quote-{evidence_id}-{len(result)}", "evidenceId": evidence_id,
                    "organizationId": str(organization["id"]), "organizationName": organization["name"],
                    "path": f"{path}/{key}", "text": raw})
    for key, child in value.items():
        if isinstance(child, (list, dict)):
            collect_quotes(child, f"{path}/{key}", evidence_id, result)
