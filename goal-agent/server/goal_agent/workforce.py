"""사용자가 직접 입력한 인력 가정만으로 월별 인건비와 비용 차이의 영향을 계산한다."""
from decimal import Decimal, ROUND_HALF_UP, localcontext
import re
from typing import Any


MAX_HEADCOUNT = 1_000_000
MAX_PERSON_COST = Decimal("1000000000000")


def _integer(value: Any, label: str, minimum: int, maximum: int) -> int:
    """불리언·실수를 제외한 범위 내 정수 입력을 확인한다.

    Args: value 입력값, label 오류에 표시할 항목명, minimum 최솟값, maximum 최댓값.
    Returns: 확인한 정수.
    Raises: ValueError 정수 형식 또는 범위 오류.
    Side Effects: 없음.
    """
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f"{label}은 {minimum:,}~{maximum:,} 범위의 정수로 입력해 주세요.")
    return value


def _cost(value: Any, label: str) -> Decimal:
    """양수인 연간 일인당 비용의 십진 문자열과 계산 한도를 검사한다.

    Args: value 원 단위 십진 문자열, label 오류에 표시할 항목명.
    Returns: 유한한 양수 Decimal.
    Raises: ValueError 문자열·정밀도·양수·한도 조건 오류.
    Side Effects: 없음. 실수 변환·반올림·ERP 조회를 하지 않는다.
    """
    if not isinstance(value, str) or len(value) > 40:
        raise ValueError(f"{label}은 원 단위 십진수 문자열로 입력해 주세요.")
    text = value.strip()
    if not re.fullmatch(r"[0-9]{1,18}(?:\.[0-9]{1,6})?", text):
        raise ValueError(f"{label}은 쉼표·지수 표기 없이 소수 여섯 자리 이내로 입력해 주세요.")
    result = Decimal(text)
    if not result.is_finite() or result <= 0 or result > MAX_PERSON_COST:
        raise ValueError(f"{label}은 영보다 크고 일조 원 이하인 비용이어야 합니다.")
    return result


def _decimal_text(value: Decimal) -> str:
    """유한한 금액을 불필요한 소수점 영 없이 일반 문자열로 표시한다.

    Args: value 계산에 사용한 Decimal.
    Returns: 음수 영·지수 표기 없는 십진수 문자열.
    Raises: 없음.
    Side Effects: 없음. Decimal 정밀도를 변경하지 않는다.
    """
    if value == 0:
        return "0"
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _label(value: Any, field: str, maximum: int) -> str:
    """시나리오 식별자와 표시 이름을 제한된 길이의 문자열로 정규화한다.

    Args: value 입력값, field 항목명, maximum 최대 문자열 길이.
    Returns: 양끝 공백을 제거한 문자열.
    Raises: ValueError 빈 값·길이 초과·제어 문자.
    Side Effects: 없음. 입력 객체를 바꾸지 않는다.
    """
    if not isinstance(value, str) or not value.strip() or len(value) > maximum \
            or re.search(r"[\x00-\x1f\x7f]", value):
        raise ValueError(f"{field}은 제어 문자 없이 {maximum}자 이내로 입력해 주세요.")
    return value.strip()


def _pay_rate(value: Any) -> Decimal:
    """전체 인건비에 적용할 부호 있는 증감률을 제한된 정밀도로 검사한다.

    Args: value 퍼센트 단위 십진 문자열.
    Returns: -100보다 크고 1000 이하이며 소수 네 자리 이내인 Decimal.
    Raises: ValueError 형식·정밀도·허용 범위 오류.
    Side Effects: 없음. 실수 변환이나 반올림을 하지 않는다.
    """
    if not isinstance(value, str) or not re.fullmatch(r"[+-]?[0-9]{1,4}(?:\.[0-9]{1,4})?", value):
        raise ValueError("인건비 증감률은 소수 네 자리 이내의 퍼센트 문자열로 입력해 주세요.")
    rate = Decimal(value)
    if not Decimal(-100) < rate <= Decimal(1000):
        raise ValueError("인건비 증감률은 -100%보다 크고 1000% 이하여야 합니다.")
    return rate


def _normalized_inputs(payload: dict) -> dict:
    """직접 입력 계약과 시나리오·입퇴사 가정을 확인한 새 객체를 만든다.

    Args: payload 연도·기준 인원·연간 일인 비용·시나리오 입력.
    Returns: 사용자 객체와 공유하지 않는 정규화 입력 사전. 빈 입퇴사 목록은 현행 유지 가정이다.
    Raises: ValueError 필수·미허용 필드, 잘못된 숫자, 중복 ID, 배열 크기 또는 퇴직 비용 변경.
    Side Effects: 없음. 입력 자료를 변경하거나 업무 시스템에 저장하지 않는다.
    """
    required = {"year", "baselineHeadcount", "annualCostPerPersonWon", "scenarios"}
    if not isinstance(payload, dict) or set(payload) != required:
        raise ValueError("연도·기준 인원·연간 일인당 비용·시나리오만 입력해 주세요.")
    year = _integer(payload["year"], "계획 연도", 2000, 2100)
    headcount = _integer(payload["baselineHeadcount"], "기준 인원", 0, MAX_HEADCOUNT)
    person_cost = _cost(payload["annualCostPerPersonWon"], "기준 연간 일인당 비용")
    raw_scenarios = payload["scenarios"]
    if not isinstance(raw_scenarios, list) or not 1 <= len(raw_scenarios) <= 4:
        raise ValueError("시나리오는 한 개부터 네 개까지 입력해 주세요.")
    scenarios, seen = [], set()
    for raw in raw_scenarios:
        if not isinstance(raw, dict) or set(raw) - {"id", "name", "events", "payAdjustment"} \
                or not {"id", "name", "events"}.issubset(raw):
            raise ValueError("각 시나리오에는 식별자·이름·입퇴사 가정과 선택적 전체 인건비 증감만 입력해 주세요.")
        identifier = _label(raw["id"], "시나리오 식별자", 64)
        name = _label(raw["name"], "시나리오 이름", 80)
        if identifier in seen:
            raise ValueError("시나리오 식별자는 서로 달라야 합니다.")
        seen.add(identifier)
        if not isinstance(raw["events"], list) or len(raw["events"]) > 24:
            raise ValueError("시나리오별 입퇴사 가정은 스물네 개 이내의 목록으로 입력해 주세요. 빈 목록은 현행 유지입니다.")
        events = []
        for raw_event in raw["events"]:
            if not isinstance(raw_event, dict) or set(raw_event) - {"type", "count", "month", "annualCostPerPersonWon"} \
                    or not {"type", "count", "month"}.issubset(raw_event):
                raise ValueError("입퇴사 가정에는 구분·인원·시작 월과 선택적 입사 비용만 입력해 주세요.")
            kind = raw_event["type"]
            if not isinstance(kind, str) or kind not in {"HIRE", "EXIT"}:
                raise ValueError("입퇴사 구분은 HIRE 또는 EXIT여야 합니다.")
            count = _integer(raw_event["count"], "입퇴사 인원", 1, MAX_HEADCOUNT)
            month = _integer(raw_event["month"], "입퇴사 월", 1, 12)
            event = {"type": kind, "count": count, "month": month}
            if kind == "HIRE":
                cost = _cost(raw_event["annualCostPerPersonWon"], "입사자 연간 일인당 비용") if "annualCostPerPersonWon" in raw_event else person_cost
                event["annualCostPerPersonWon"] = _decimal_text(cost)
            elif "annualCostPerPersonWon" in raw_event:
                raise ValueError("퇴직은 기존 인력의 기준 비용을 사용합니다. 퇴직 가정에 별도 비용을 지정할 수 없습니다.")
            events.append(event)
        scenario = {"id": identifier, "name": name, "events": events}
        if "payAdjustment" in raw:
            adjustment = raw["payAdjustment"]
            if not isinstance(adjustment, dict) or set(adjustment) != {"month", "ratePercent"}:
                raise ValueError("전체 인건비 증감에는 반영 월과 증감률만 지정해 주세요.")
            scenario["payAdjustment"] = {
                "month": _integer(adjustment["month"], "인건비 증감 반영 월", 1, 12),
                "ratePercent": _decimal_text(_pay_rate(adjustment["ratePercent"])),
            }
        scenarios.append(scenario)
    return {"year": year, "baselineHeadcount": headcount,
            "annualCostPerPersonWon": _decimal_text(person_cost), "scenarios": scenarios}


def _scenario_result(scenario: dict, headcount: int, person_cost: Decimal, baseline_month: Decimal) -> dict:
    """독립된 시나리오의 월초 입퇴사를 반영해 열두 달 인원과 인건비를 계산한다.

    Args: scenario 정규화 시나리오, headcount 기준 기존 인원, person_cost 기준 연간 일인당 비용,
        baseline_month 원 단위로 반올림한 기준 월간 총인건비.
    Returns: 월별 인원·비용·기준 대비 차이와 월합계 기반 연간 결과.
    Raises: ValueError 기존 인원보다 많은 누적 퇴직 또는 월별 결과 인원 한도 초과.
    Side Effects: 없음. 다른 시나리오·입력 가정·ERP 수치를 변경하지 않는다.
    """
    remaining, hired_count, hired_annual_cost = headcount, 0, Decimal(0)
    months = []
    for month in range(1, 13):
        events = [event for event in scenario["events"] if event["month"] == month]
        hires = sum(event["count"] for event in events if event["type"] == "HIRE")
        exits = sum(event["count"] for event in events if event["type"] == "EXIT")
        remaining -= exits
        if remaining < 0:
            raise ValueError(f"{scenario['name']}: 누적 퇴직 인원은 기준 기존 인원을 넘을 수 없습니다. 신규 입사자의 퇴직은 지원하지 않습니다.")
        hired_count += hires
        total_headcount = remaining + hired_count
        if total_headcount > MAX_HEADCOUNT:
            raise ValueError(f"{scenario['name']}: 월별 결과 인원은 {MAX_HEADCOUNT:,}명을 넘을 수 없습니다.")
        hired_annual_cost += sum((Decimal(event["annualCostPerPersonWon"]) * event["count"]
                                 for event in events if event["type"] == "HIRE"), Decimal(0))
        raw_cost = (remaining * person_cost + hired_annual_cost) / Decimal(12)
        adjustment = scenario.get("payAdjustment")
        if adjustment is not None and month >= adjustment["month"]:
            raw_cost *= Decimal(1) + Decimal(adjustment["ratePercent"]) / Decimal(100)
        cost = raw_cost.quantize(Decimal(1), rounding=ROUND_HALF_UP)
        delta = cost - baseline_month
        months.append({"month": month, "headcount": total_headcount, "hires": hires, "exits": exits,
                       "manMonths": total_headcount, "deltaManMonths": total_headcount - headcount,
                       "costWon": _decimal_text(cost), "deltaCostWon": _decimal_text(delta),
                       "operatingProfitImpactWon": _decimal_text(-delta)})
    annual = sum((Decimal(item["costWon"]) for item in months), Decimal(0))
    delta = annual - baseline_month * 12
    return {"id": scenario["id"], "name": scenario["name"], "months": months,
            "annualManMonths": sum(item["manMonths"] for item in months),
            "deltaManMonths": sum(item["deltaManMonths"] for item in months),
            "endingHeadcount": months[-1]["headcount"], "annualCostWon": _decimal_text(annual),
            "deltaCostWon": _decimal_text(delta), "operatingProfitImpactWon": _decimal_text(-delta)}


def simulate_workforce(payload: dict) -> dict:
    """ERP와 분리된 직접 입력 인력 가정의 월별 비용 및 비용 변화 효과를 계산한다.

    Args: payload 연도, 기준 인원·연간 일인 비용, 하나부터 네 개의 시나리오. 입퇴사 목록이 비면 현행 유지한다.
    Returns: 정규화 입력·계산 가정·기준 인건비·독립 시나리오별 월간·연간 결과. 금액은 원 문자열.
    Raises: ValueError 입력 형식·한도, 과도한 퇴직 또는 결과 인원 한도 초과.
    Side Effects: 없음. 파일·모델·API·ERP·인사 상태에 접근하거나 데이터를 저장하지 않는다.
    """
    inputs = _normalized_inputs(payload)
    with localcontext() as context:
        context.prec = 80
        headcount = inputs["baselineHeadcount"]
        person_cost = Decimal(inputs["annualCostPerPersonWon"])
        monthly = (headcount * person_cost / Decimal(12)).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        scenarios = [_scenario_result(scenario, headcount, person_cost, monthly) for scenario in inputs["scenarios"]]
        baseline = {"headcount": headcount, "annualManMonths": headcount * 12,
                    "annualCostWon": _decimal_text(monthly * 12), "monthlyCostWon": _decimal_text(monthly)}
    return {"kind": "WORKFORCE_SIMULATION", "status": "UNCONFIRMED", "source": "USER_INPUT", "unit": "KRW",
            "label": "직접 입력 가정 · 미확정 인력 시뮬레이션", "effectType": "COST_ONLY_ASSUMPTION", "erpWriteback": False,
            "inputs": inputs, "baseline": baseline, "scenarios": scenarios,
            "rounding": {"unit": "KRW", "mode": "ROUND_HALF_UP", "annual": "SUM_OF_ROUNDED_MONTHS"},
            "assumptions": [
                "기준 인원과 연간 일인당 비용은 사용자 입력 가정이며, 기준안은 같은 인원·단가가 연중 유지된다고 가정합니다.",
                "맨먼스(M/M)는 인원과 근무 개월의 곱입니다. 월초 입퇴사·전일 근무 가정으로 월별 인원이 해당 월의 M/M이며 연간은 열두 달의 합계입니다.",
                "연간 일인당 비용을 열두 달로 균등 배분합니다. 입사 월부터 비용을 포함하고 퇴직 월부터 제외하는 월초 입퇴사 가정입니다.",
                "퇴직은 기준 기존 인력에만 적용하며 기존 평균 비용을 사용합니다. 신규 입사자의 퇴직은 이 시뮬레이션에서 지원하지 않습니다.",
                "월별 총인건비를 원 단위 사사오입하고 연간 비용은 반올림한 월 금액의 합계로 계산하므로 입력 연 단가의 단순 곱과 소액 차이가 날 수 있습니다.",
                "상여·퇴직금·부대비용을 별도로 자동 가산하지 않습니다. 입력한 연간 단가에 포함한 범위만 계산합니다.",
                "영업이익 영향은 매출과 다른 비용을 고정했을 때 인건비 증감의 반대 부호입니다. ERP 실적이나 확정 전망에 합산하지 않은 가정 효과입니다.",
                *(["전체 인건비 증감은 지정 월부터 기존 인력과 신규 채용을 합친 월 비용에 적용합니다. 기존 기준안은 바꾸지 않으며 증감 적용 후 월 총액을 반올림합니다."]
                  if any("payAdjustment" in scenario for scenario in inputs["scenarios"]) else []),
            ]}
