"""인력 대화의 화면 초안과 도구 변경을 검증하며 계산 전 설정 근거를 제공한다."""
from copy import deepcopy
from decimal import Decimal, ROUND_HALF_UP, localcontext
import re

from .workforce import (
    HIRE_TYPES, MAX_ALLOCATIONS, MAX_ANNUAL_MAN_MONTHS, MAX_HEADCOUNT, _allocation_entries,
    _budget_cost, _cost, _event_cost, _decimal_text, _integer, _pay_rate,
)
from .workforce_baseline import load_workforce_baselines


VIEWS = {"company", "control", "organizations", "explanations", "workforce"}
FOCUSES = {"overview", "settings", "cost", "headcount", "allocation", "profit", "drivers", "decision"}
PATCH_FIELDS = {"settings", "scenarioUpdates", "replaceScenarios", "focus", "autoCalculate"}
SETTING_FIELDS = {"year", "baselineMode", "profitTarget", "baselineHeadcount", "annualCostPerPersonWon", "annualTotalCostWon",
                  "requiredAnnualManMonths", "maxAdditionalCostWon"}


def _text(value: object, label: str, maximum: int, *, empty: bool = False) -> str:
    """화면 입력의 문자열 길이와 제어 문자를 검사한다.

    Args: value 입력, label 오류 항목명, maximum 최대 길이, empty 빈 문자열 허용 여부.
    Returns: 양끝 공백을 제거한 문자열.
    Raises: ValueError 문자열 형식·길이·제어 문자 오류.
    Side Effects: 없음.
    """
    if not isinstance(value, str) or len(value) > maximum or re.search(r"[\x00-\x1f\x7f]", value) or (not empty and not value.strip()):
        raise ValueError(f"{label}의 내용과 길이를 확인해 주세요.")
    return value.strip()


def _draft_integer(value: object, label: str, minimum: int, maximum: int) -> int | str:
    """입력 중인 정수 문자열이나 빈 값을 실행 가능한 값과 구분하여 보존한다.

    Args: value 화면 값, label 항목명, minimum 최솟값, maximum 최댓값.
    Returns: 검증한 정수·정수 문자열 또는 빈 문자열.
    Raises: ValueError 잘못된 타입·숫자·범위.
    Side Effects: 없음. 빈 값을 임의 숫자로 채우지 않는다.
    """
    if value == "" or value is None:
        return ""
    if isinstance(value, str):
        if not re.fullmatch(r"[0-9]{1,10}", value):
            raise ValueError(f"{label}은 정수 또는 빈 값이어야 합니다.")
        _integer(int(value), label, minimum, maximum)
        return value
    return _integer(value, label, minimum, maximum)


def _draft_money(value: object) -> str:
    """화면 금액의 제한된 숫자·한국어 단위 표현을 계산하지 않고 전달한다.

    Args: value 원·만원·억 입력란의 문자열.
    Returns: 길이와 문자 범위를 검사한 문자열 또는 빈 문자열.
    Raises: ValueError 미허용 문자·타입·길이.
    Side Effects: 없음. 단위 변환과 수치 추정은 수행하지 않는다.
    """
    text = _text(value, "인건비 입력", 80, empty=True)
    if text and not re.fullmatch(r"[0-9,. 천백십만억원]+", text):
        raise ValueError("인건비 문맥에는 숫자와 금액 단위만 전달해 주세요.")
    return text


def _draft_id(value: object, label: str) -> str:
    """시나리오·입퇴사 초안의 화면 식별자를 제한된 문자로 검사한다.

    Args: value 식별자, label 오류 항목명.
    Returns: 검증한 식별자.
    Raises: ValueError 식별자 형식·길이 오류.
    Side Effects: 없음.
    """
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,95}", value):
        raise ValueError(f"{label}의 식별자가 올바르지 않습니다.")
    return value


def _draft_constraints(value: object) -> dict:
    """입력 중인 연간 필요량과 표시 단위 금액을 추정 없이 대화 문맥에 보존한다.

    Args: value 선택적인 조건 초안 객체. 값은 문자열이며 빈 입력을 허용한다.
    Returns: 지정된 키와 검증한 문자열만 담은 독립 객체.
    Raises: ValueError 미허용 키·타입·길이·필요량 범위·금액 문자 오류.
    Side Effects: 없음. 표시 단위 금액을 계산하거나 비어 있는 조건을 채우지 않는다.
    """
    if not isinstance(value, dict) or set(value) - {"requiredAnnualManMonths", "maxAdditionalCostWon"}:
        raise ValueError("인력 조건 문맥에는 연간 총 필요 M/M과 연간 추가 인건비 한도만 전달해 주세요.")
    result = {}
    if "requiredAnnualManMonths" in value:
        required = value["requiredAnnualManMonths"]
        if not isinstance(required, str):
            raise ValueError("필요 M/M 초안은 정수 문자열이나 빈 값이어야 합니다.")
        result["requiredAnnualManMonths"] = _draft_integer(required, "연간 총 필요 M/M", 0, MAX_ANNUAL_MAN_MONTHS)
    if "maxAdditionalCostWon" in value:
        result["maxAdditionalCostWon"] = _draft_money(value["maxAdditionalCostWon"])
    return result


def _target(value: object, organization_ids: set[str]) -> str:
    """화면에서 확인된 조직 또는 전사·미연결 범위만 허용한다.

    Args: value 연결 범위, organization_ids 전달 문맥에서 검증한 조직 ID 집합.
    Returns: 전사·미연결 또는 검증한 조직 ID.
    Raises: ValueError 미확인 조직·형식.
    Side Effects: 없음. 목록 밖의 조직을 추측하지 않는다.
    """
    if not isinstance(value, str) or value not in {"company", "none"} | organization_ids:
        raise ValueError("화면에서 확인한 조직이나 전사 손익만 선택해 주세요.")
    return value


def validate_workforce_context(value: object) -> dict:
    """대화에 필요한 화면 초안만 복사하고 토큰·결과 등 미허용 필드를 거부한다.

    Args: value 채팅의 선택적 workforceContext 객체. 조건 초안과 selectedMonth는 선택 사항이다.
    Returns: 정해진 필드·타입·개수·길이를 만족하는 독립 문맥 객체.
    Raises: ValueError 누락·추가 필드·타입·한도·조직·선택 식별자 오류.
    Side Effects: 없음. 모델·ERP·파일 접근과 계산을 하지 않는다.
    """
    fields = {"revision", "view", "draft", "organizations", "selectedScenarioId"}
    if not isinstance(value, dict) or not fields.issubset(value) or set(value) - fields - {"selectedMonth"}:
        raise ValueError("인력 대화에는 현재 초안·선택 조직·화면 revision만 전달해 주세요.")
    revision = _integer(value["revision"], "인력 화면 revision", 0, 2_147_483_647)
    if not isinstance(value["view"], str) or value["view"] not in VIEWS:
        raise ValueError("인력 대화의 현재 화면을 확인해 주세요.")
    organizations = value["organizations"]
    if not isinstance(organizations, list) or len(organizations) > 100:
        raise ValueError("인력 대화 조직은 백 개 이내의 목록이어야 합니다.")
    organization_ids, sanitized_organizations = set(), []
    for organization in organizations:
        if not isinstance(organization, dict) or set(organization) != {"id", "name"} \
                or not isinstance(organization["id"], str) or not re.fullmatch(r"[1-9][0-9]{0,18}", organization["id"]) \
                or organization["id"] in organization_ids:
            raise ValueError("인력 대화의 조직 식별자가 잘못되었거나 중복되었습니다.")
        organization_ids.add(organization["id"])
        sanitized_organizations.append({"id": organization["id"], "name": _text(organization["name"], "조직명", 80)})
    draft = value["draft"]
    draft_fields = {"year", "moneyUnit", "baselineMode", "profitTarget", "baselineHeadcount", "annualCostPerPersonWon", "scenarios"}
    if not isinstance(draft, dict) or not draft_fields.issubset(draft) or set(draft) - draft_fields - {"constraints"}:
        raise ValueError("인력 초안에는 기준 설정과 시나리오만 전달해 주세요.")
    if draft["moneyUnit"] not in ("won", "manwon", "eok") or draft["baselineMode"] not in ("mock", "manual"):
        raise ValueError("인력 초안의 금액 단위와 기준 모드를 확인해 주세요.")
    normalized = {"year": _draft_integer(draft["year"], "인력 기준 연도", 2000, 2100),
        "moneyUnit": draft["moneyUnit"], "baselineMode": draft["baselineMode"],
        "profitTarget": _target(draft["profitTarget"], organization_ids),
        "baselineHeadcount": _draft_integer(draft["baselineHeadcount"], "기준 인원", 0, MAX_HEADCOUNT),
        "annualCostPerPersonWon": _draft_money(draft["annualCostPerPersonWon"]), "scenarios": []}
    if "constraints" in draft:
        normalized["constraints"] = _draft_constraints(draft["constraints"])
    scenarios = draft["scenarios"]
    if not isinstance(scenarios, list) or len(scenarios) > 4:
        raise ValueError("인력 초안 시나리오는 네 개 이내여야 합니다.")
    scenario_ids, event_ids = set(), set()
    for scenario in scenarios:
        if not isinstance(scenario, dict) or set(scenario) - {"id", "name", "events", "payAdjustment", "allocations"} \
                or not {"id", "name", "events"}.issubset(scenario):
            raise ValueError("인력 시나리오 초안 필드를 확인해 주세요.")
        identifier = _draft_id(scenario["id"], "시나리오")
        if identifier in scenario_ids or not isinstance(scenario["events"], list) or len(scenario["events"]) > 24:
            raise ValueError("시나리오 식별자 중복 또는 입퇴사 개수 한도를 확인해 주세요.")
        scenario_ids.add(identifier)
        item = {"id": identifier, "name": _text(scenario["name"], "시나리오 이름", 40, empty=True), "events": []}
        for event in scenario["events"]:
            required_event = {"id", "type", "count", "month", "annualCostPerPersonWon"}
            if not isinstance(event, dict) or not required_event.issubset(event) or set(event) - required_event - {"oneTimeCostPerPersonWon", "hireType"} \
                    or event["type"] not in ("HIRE", "EXIT"):
                raise ValueError("입퇴사 초안 필드를 확인해 주세요.")
            event_id = _draft_id(event["id"], "입퇴사")
            if event_id in event_ids:
                raise ValueError("입퇴사 초안 식별자가 중복되었습니다.")
            event_ids.add(event_id)
            item["events"].append({"id": event_id, "type": event["type"],
                "count": _draft_integer(event["count"], "입퇴사 인원", 1, MAX_HEADCOUNT),
                "month": _draft_integer(event["month"], "입퇴사 월", 1, 12),
                "annualCostPerPersonWon": _draft_money(event["annualCostPerPersonWon"])})
            if "oneTimeCostPerPersonWon" in event:
                item["events"][-1]["oneTimeCostPerPersonWon"] = _draft_money(event["oneTimeCostPerPersonWon"])
            if "hireType" in event:
                if event["type"] != "HIRE" or not isinstance(event["hireType"], str) or event["hireType"] not in HIRE_TYPES:
                    raise ValueError("채용 유형을 확인해 주세요.")
                item["events"][-1]["hireType"] = event["hireType"]
        if "payAdjustment" in scenario:
            adjustment = scenario["payAdjustment"]
            if adjustment is None:
                item["payAdjustment"] = None
            else:
                if not isinstance(adjustment, dict) or set(adjustment) != {"month", "ratePercent"}:
                    raise ValueError("전체 인건비 초안에는 반영 월과 증감률만 전달해 주세요.")
                rate = adjustment["ratePercent"]
                item["payAdjustment"] = {"month": _draft_integer(adjustment["month"], "인건비 증감 월", 1, 12),
                    "ratePercent": "" if rate == "" else _decimal_text(_pay_rate(rate))}
        if "allocations" in scenario:
            item["allocations"] = _allocation_entries(scenario["allocations"])
        normalized["scenarios"].append(item)
    selected_id = value["selectedScenarioId"]
    if not isinstance(selected_id, str) or (selected_id and selected_id not in scenario_ids):
        raise ValueError("선택한 인력 시나리오가 현재 초안에 없습니다.")
    result = {"revision": revision, "view": value["view"], "draft": normalized,
              "organizations": sanitized_organizations, "selectedScenarioId": selected_id}
    if "selectedMonth" in value:
        result["selectedMonth"] = _integer(value["selectedMonth"], "인력 보기 월", 0, 12)
    return result


def _annual_total(value: object) -> Decimal:
    """전체 연간 인건비를 원 단위 양수 십진 문자열로 검사한다.

    Args: value 전체 연간 인건비 문자열.
    Returns: 10의 18승 원 이하인 Decimal 총액.
    Raises: ValueError 타입·정밀도·양수·한도 오류.
    Side Effects: 없음.
    """
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,19}(?:\.[0-9]{1,6})?", value):
        raise ValueError("전체 연간 인건비는 원 단위 십진 문자열로 입력해 주세요.")
    amount = Decimal(value)
    if not Decimal(0) < amount <= Decimal("1000000000000000000"):
        raise ValueError("전체 연간 인건비의 양수 범위를 확인해 주세요.")
    return amount


def _baseline_count(context: dict, settings: dict) -> int:
    """같은 변경의 인원 또는 현재 선택한 목업·수동 인원으로 총액의 분모를 결정한다.

    Args: context 검증된 화면 문맥, settings 검증 중인 설정 변경.
    Returns: 영보다 큰 기준 인원.
    Raises: ValueError 빈 인원·영 인원·없는 선택 조직. BusinessError 목업 연도 없음.
    Side Effects: 현재 모드가 목업이면 승인된 기준 JSON만 읽는다.
    """
    if "baselineHeadcount" in settings:
        return _integer(settings["baselineHeadcount"], "총인건비 적용 기준 인원", 1, MAX_HEADCOUNT)
    draft = context["draft"]
    if draft["baselineMode"] == "mock":
        year = settings.get("year", draft["year"])
        dataset = load_workforce_baselines(int(year)) if year != "" else None
        target = settings.get("profitTarget", draft["profitTarget"])
        organization_id = None if target in {"company", "none"} else target
        selected = next((item for item in dataset["items"] if item["organizationId"] == organization_id), None) if dataset else None
        if selected is None:
            raise ValueError("총인건비에 적용할 목업 기준 인원을 확인하지 못했습니다.")
        return selected["headcount"]
    count = draft["baselineHeadcount"]
    return _integer(int(count) if count != "" else None, "총인건비 적용 기준 인원", 1, MAX_HEADCOUNT)


def _settings_patch(value: object, context: dict) -> tuple[dict, list[str]]:
    """요청한 설정만 검사하고 전체 총액의 단가를 서버에서 정밀하게 도출한다.

    Args: value 도구 설정 변경과 선택적 연간 판단 조건, context 검증된 현재 초안 문맥.
    Returns: 정규화한 변경 설정과 총액 파생 시 반올림 안내. 조건의 null은 명시적 해제다.
    Raises: ValueError 필드·범위·상충 설정·미확인 조직·분모 오류. BusinessError 없는 목업 기준.
    Side Effects: 총액 파생 시 필요한 목업 JSON 읽기 외 부작용 없음.
    """
    if not isinstance(value, dict) or set(value) - SETTING_FIELDS:
        raise ValueError("인력 기준 설정에 허용된 변경 필드만 지정해 주세요.")
    settings, warnings = {}, []
    if "year" in value:
        settings["year"] = _integer(value["year"], "인력 기준 연도", 2000, 2100)
    if "baselineMode" in value:
        if value["baselineMode"] not in ("mock", "manual"):
            raise ValueError("인력 기준은 목업 또는 직접 입력으로 선택해 주세요.")
        settings["baselineMode"] = value["baselineMode"]
    if "profitTarget" in value:
        settings["profitTarget"] = _target(value["profitTarget"], {item["id"] for item in context["organizations"]})
    if "baselineHeadcount" in value:
        settings["baselineHeadcount"] = _integer(value["baselineHeadcount"], "기준 인원", 0, MAX_HEADCOUNT)
    if "annualCostPerPersonWon" in value:
        settings["annualCostPerPersonWon"] = _decimal_text(_cost(value["annualCostPerPersonWon"], "기준 연간 일인당 비용"))
    if "requiredAnnualManMonths" in value:
        settings["requiredAnnualManMonths"] = None if value["requiredAnnualManMonths"] is None else _integer(
            value["requiredAnnualManMonths"], "연간 총 필요 M/M", 0, MAX_ANNUAL_MAN_MONTHS)
    if "maxAdditionalCostWon" in value:
        settings["maxAdditionalCostWon"] = None if value["maxAdditionalCostWon"] is None else _decimal_text(_budget_cost(value["maxAdditionalCostWon"]))
    if "annualTotalCostWon" in value:
        if "annualCostPerPersonWon" in value:
            raise ValueError("연간 총인건비와 일인당 비용 중 사용자가 지정한 한 가지 기준만 전달해 주세요.")
        total = _annual_total(value["annualTotalCostWon"])
        count = _baseline_count(context, settings)
        with localcontext() as decimal_context:
            decimal_context.prec = 80
            per_person = (total / Decimal(count)).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
        settings["annualTotalCostWon"] = _decimal_text(total)
        settings["annualCostPerPersonWon"] = _decimal_text(_cost(_decimal_text(per_person), "총액에서 산출한 일인당 비용"))
        warnings.append("전체 연간 인건비를 기준 인원으로 나눈 단가는 소수 여섯 자리로 반올림합니다. 월 총액 반올림으로 연간 계산 합계에 소액 차이가 생길 수 있습니다.")
    overrides = {"baselineHeadcount", "annualCostPerPersonWon", "annualTotalCostWon"}.intersection(settings)
    if overrides:
        if value.get("baselineMode") == "mock":
            raise ValueError("고정 목업 기준을 직접 덮어쓸 수 없습니다. 변경한 인원·비용은 직접 입력 가정으로 사용해 주세요.")
        settings["baselineMode"] = "manual"
    return settings, warnings


def _scenario_patch(value: object, existing: dict[str, dict], replace: bool) -> dict:
    """시나리오의 입퇴사와 월별 업무 배치를 구분하여 명시된 변경만 검증한다.

    Args: value 시나리오 변경, existing 현재 초안의 ID별 시나리오, replace 전체 교체 여부.
    Returns: 검증된 부분 변경 객체.
    Raises: ValueError 미허용 필드·ID·인원·월·비용·증감률 또는 빈 변경.
    Side Effects: 없음. 기존 시나리오를 직접 수정하지 않는다.
    """
    if not isinstance(value, dict) or not value or set(value) - {"id", "name", "events", "payAdjustment", "allocationUpdates"}:
        raise ValueError("시나리오 변경에는 이름·입퇴사·인건비 증감·업무 배치만 지정해 주세요.")
    result = {}
    if "id" in value:
        if not isinstance(value["id"], str) or value["id"] not in existing:
            raise ValueError("변경할 시나리오는 현재 초안의 식별자로 지정해 주세요.")
        result["id"] = value["id"]
    if "name" in value:
        result["name"] = _text(value["name"], "시나리오 이름", 40)
    elif replace or "id" not in value:
        raise ValueError("새 시나리오에는 이름을 지정해 주세요.")
    if "events" in value:
        if not isinstance(value["events"], list) or len(value["events"]) > 24:
            raise ValueError("시나리오의 입퇴사 변경은 스물네 개 이내로 지정해 주세요.")
        events = []
        for event in value["events"]:
            if not isinstance(event, dict) or set(event) - {"type", "count", "month", "annualCostPerPersonWon", "oneTimeCostPerPersonWon", "hireType"} \
                    or not {"type", "count", "month"}.issubset(event) or event["type"] not in ("HIRE", "EXIT"):
                raise ValueError("입퇴사 변경에는 구분·인원·월과 선택적 채용 유형·단가·일회성 비용만 지정해 주세요.")
            normalized = {"type": event["type"],
                "count": None if event["count"] is None else _integer(event["count"], "입퇴사 인원", 1, MAX_HEADCOUNT),
                "month": None if event["month"] is None else _integer(event["month"], "입퇴사 월", 1, 12)}
            if "annualCostPerPersonWon" in event:
                if event["type"] == "EXIT":
                    raise ValueError("퇴직에는 기준 인력 비용을 사용하므로 별도 단가를 지정하지 않습니다.")
                normalized["annualCostPerPersonWon"] = _decimal_text(_cost(event["annualCostPerPersonWon"], "채용자 연간 일인당 비용"))
            if "oneTimeCostPerPersonWon" in event:
                normalized["oneTimeCostPerPersonWon"] = _decimal_text(_event_cost(event["oneTimeCostPerPersonWon"]))
            if "hireType" in event:
                if event["type"] != "HIRE" or not isinstance(event["hireType"], str) or event["hireType"] not in HIRE_TYPES:
                    raise ValueError("채용 유형은 입사 항목의 일반·신입·경력·계약 중에서 지정해 주세요.")
                normalized["hireType"] = event["hireType"]
            events.append(normalized)
        result["events"] = events
    if "payAdjustment" in value:
        adjustment = value["payAdjustment"]
        if adjustment is None:
            result["payAdjustment"] = None
        else:
            if not isinstance(adjustment, dict) or set(adjustment) != {"month", "ratePercent"}:
                raise ValueError("전체 인건비 변경에는 반영 월과 증감률만 지정해 주세요.")
            result["payAdjustment"] = {
                "month": None if adjustment["month"] is None else _integer(adjustment["month"], "인건비 증감 월", 1, 12),
                "ratePercent": _decimal_text(_pay_rate(adjustment["ratePercent"]))}
    if "allocationUpdates" in value:
        allocations = _allocation_entries(value["allocationUpdates"], allow_zero=True)
        if allocations:
            before = [] if replace else existing.get(result.get("id"), {}).get("allocations", [])
            remaining = {(entry["month"], entry["name"]) for entry in before}
            for entry in allocations:
                key = (entry["month"], entry["name"])
                if entry["count"]:
                    remaining.add(key)
                else:
                    remaining.discard(key)
            if len(remaining) > MAX_ALLOCATIONS:
                raise ValueError(f"시나리오당 월별 업무 배치는 {MAX_ALLOCATIONS}건 이내로 지정해 주세요.")
            result["allocationUpdates"] = allocations
    if set(result) == {"id"}:
        raise ValueError("기존 시나리오에서 바꿀 조건을 함께 지정해 주세요.")
    return result


def prepare_workforce_preview(args: object, context: dict, run_id: str) -> tuple[dict, list[str]]:
    """도구가 선택한 인력 변경을 현재 화면 revision에 묶인 적용 요청으로 만든다.

    Args: args 도구 변경 인자와 선택적 보기 월·선택안 배치, context 검증한 현재 초안, run_id 서버 실행 ID.
    Returns: workspaceSelection 객체와 필요한 단가 반올림 안내. 생략한 조건·보기 월은 patch에 넣지 않는다.
    Raises: ValueError 잘못된 변경 구조·중복 ID·개수·타입. BusinessError 없는 목업 기준.
    Side Effects: 총액 변환에 필요한 고정 목업 JSON만 읽는다. 계산 실행·ERP 쓰기·파일 생성 없음.
    """
    fields = PATCH_FIELDS | {"selectedMonth", "allocationUpdates"}
    if not isinstance(args, dict) or set(args) - fields:
        raise ValueError("설정·시나리오 변경·전체 교체 여부·보기·계산 요청을 모두 지정해 주세요.")
    if "allocationUpdates" in args:
        args = {"settings": {}, "scenarioUpdates": [], "replaceScenarios": False,
                "focus": "allocation", "autoCalculate": True, **args}
        allocations = _allocation_entries(args.pop("allocationUpdates"), allow_zero=True)
        selected_id = context["selectedScenarioId"]
        updates = args["scenarioUpdates"]
        if not allocations or not selected_id or args["replaceScenarios"] is not False or not isinstance(updates, list):
            raise ValueError("선택한 운영안의 업무 배치와 월을 지정해 주세요. 전체 교체에는 운영안별 배치를 사용합니다.")
        same = [item for item in updates if isinstance(item, dict) and item.get("id") == selected_id]
        if len(same) > 1 or same and "allocationUpdates" in same[0]:
            raise ValueError("같은 운영안의 업무 배치는 한 곳에만 지정해 주세요.")
        change = {"id": selected_id, **(same[0] if same else {}), "allocationUpdates": allocations}
        args["scenarioUpdates"] = [item for item in updates if not same or item is not same[0]] + [change]
        months = {item["month"] for item in allocations}
        if len(months) == 1:
            args.setdefault("selectedMonth", next(iter(months)))
    if not PATCH_FIELDS.issubset(args):
        raise ValueError("설정·시나리오 변경·전체 교체 여부·보기·계산 요청을 모두 지정해 주세요.")
    if type(args["replaceScenarios"]) is not bool or type(args["autoCalculate"]) is not bool \
            or not isinstance(args["focus"], str) or args["focus"] not in FOCUSES:
        raise ValueError("시나리오 교체·계산 요청·미리보기 항목의 형식을 확인해 주세요.")
    if not isinstance(args["scenarioUpdates"], list) or len(args["scenarioUpdates"]) > 4 \
            or (args["replaceScenarios"] and not args["scenarioUpdates"]):
        raise ValueError("시나리오 변경은 네 개 이내이며 전체 교체에는 새 안이 필요합니다.")
    settings, warnings = _settings_patch(args["settings"], context)
    existing = {item["id"]: item for item in context["draft"]["scenarios"]}
    updates = [_scenario_patch(item, existing, args["replaceScenarios"]) for item in args["scenarioUpdates"]]
    ids = [item["id"] for item in updates if "id" in item]
    if len(ids) != len(set(ids)) or (not args["replaceScenarios"] and len(existing) + sum("id" not in item for item in updates) > 4):
        raise ValueError("시나리오 변경 ID가 중복되었거나 전체 시나리오가 네 개를 넘습니다.")
    patch = {"settings": settings, "scenarioUpdates": updates, "replaceScenarios": args["replaceScenarios"],
             "focus": args["focus"], "autoCalculate": args["autoCalculate"]}
    if "selectedMonth" in args:
        patch["selectedMonth"] = _integer(args["selectedMonth"], "인력 보기 월", 0, 12)
    return {"view": "workforce", "selectedRunId": run_id, "expectedWorkforceRevision": context["revision"],
            "workforcePatch": patch}, warnings


def workforce_preview_facts(observation: dict) -> list[dict]:
    """적용 준비된 인력 가정만 숫자·단위가 명시된 근거로 변환한다.

    Args: observation 서버가 검증한 update_workforce_preview 관찰.
    Returns: 설정·시나리오 가정의 typed fact 목록. 계산 결과를 만들지 않는다.
    Raises: 없음. 알려지지 않은 필드는 포함하지 않는다.
    Side Effects: 없음.
    """
    patch = observation.get("data", {}).get("selection", {}).get("workforcePatch", {})
    values = []
    prefix = "/selection/workforcePatch"
    labels = {"year": ("가정 연도", "YEAR", "년"), "baselineHeadcount": ("기준 인원 가정", "COUNT", "명"),
              "annualCostPerPersonWon": ("일인당 연간 인건비 가정", "WON", "원"),
              "annualTotalCostWon": ("전체 연간 인건비 입력 가정", "WON", "원"),
              "requiredAnnualManMonths": ("연간 총 필요 M/M 가정", "MAN_MONTH", "M/M"),
              "maxAdditionalCostWon": ("연간 추가 인건비 한도 가정", "WON", "원")}
    for key, value in patch.get("settings", {}).items():
        if key in labels and value is not None:
            values.append((f"{prefix}/settings/{key}", "인력 기준", *labels[key], value))
    if patch.get("selectedMonth", 0) > 0:
        values.append((f"{prefix}/selectedMonth", "인력 보기", "선택한 보기 월", "MONTH", "월", patch["selectedMonth"]))
    for index, item in enumerate(patch.get("scenarioUpdates", [])):
        base = f"{prefix}/scenarioUpdates/{index}"
        subject = item.get("name") or "선택 시나리오"
        for event_index, event in enumerate(item.get("events", [])):
            path = f"{base}/events/{event_index}"
            kind = "채용" if event["type"] == "HIRE" else "퇴직"
            if event.get("count") is not None:
                values.append((f"{path}/count", subject, f"{kind} 인원 가정", "COUNT", "명", event["count"]))
            if event.get("month") is not None:
                values.append((f"{path}/month", subject, f"{kind} 반영 월 가정", "MONTH", "월", event["month"]))
            if "annualCostPerPersonWon" in event:
                values.append((f"{path}/annualCostPerPersonWon", subject, "채용자 연간 일인당 비용 가정", "WON", "원", event["annualCostPerPersonWon"]))
            if "oneTimeCostPerPersonWon" in event:
                values.append((f"{path}/oneTimeCostPerPersonWon", subject, f"{kind} 일인당 일회성 비용 가정", "WON", "원", event["oneTimeCostPerPersonWon"]))
        for allocation_index, allocation in enumerate(item.get("allocationUpdates", [])):
            path = f"{base}/allocationUpdates/{allocation_index}"
            values.append((f"{path}/count", allocation["name"], "업무 배치 인원 가정", "COUNT", "명", allocation["count"]))
            values.append((f"{path}/month", allocation["name"], "업무 배치 월 가정", "MONTH", "월", allocation["month"]))
        adjustment = item.get("payAdjustment")
        if adjustment:
            values.append((f"{base}/payAdjustment/ratePercent", subject, "전체 인건비 증감률 가정", "PERCENT", "%", adjustment["ratePercent"]))
            if adjustment.get("month") is not None:
                values.append((f"{base}/payAdjustment/month", subject, "전체 인건비 증감 반영 월 가정", "MONTH", "월", adjustment["month"]))
    return [{"id": f"fact-{observation['id']}-{index}", "evidenceId": observation["id"], "path": path,
             "subject": subject, "label": label, "value": str(value), "unit": unit,
             "display": _decimal_text(Decimal(str(value))) + suffix}
            for index, (path, subject, label, unit, suffix, value) in enumerate(values)]
