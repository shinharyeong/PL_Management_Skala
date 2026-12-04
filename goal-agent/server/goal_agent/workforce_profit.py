"""입력 인력 가정의 비용 증감만 같은 연도의 확정 월간 영업이익에 대조한다."""
from copy import deepcopy
from decimal import Decimal, localcontext
import re

from .monthly_timeline import _check_basis
from .workforce import _decimal_text


def validate_workforce_comparison(value: dict) -> dict:
    """손익 연결 요청의 식별자만 허용하고 금액·기간 주입을 차단한다.

    Args: value 확정본과 선택 조직을 가진 comparison 객체.
    Returns: masterId·organizationId를 가진 새 객체.
    Raises: ValueError 미허용 필드·식별자·객체 형식.
    Side Effects: 없음. 업무 자료를 읽거나 입력 객체를 변경하지 않는다.
    """
    if not isinstance(value, dict) or set(value) - {"masterId", "organizationId"} \
            or not isinstance(value.get("masterId"), str) or not re.fullmatch(r"[1-9][0-9]{0,15}", value["masterId"]):
        raise ValueError("손익 연결에는 선택 확정본과 선택 조직만 지정해 주세요.")
    organization = value.get("organizationId")
    if organization is not None and (not isinstance(organization, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", organization)):
        raise ValueError("연결할 조직 식별자를 확인해 주세요.")
    return {"masterId": value["masterId"], "organizationId": organization}


def _amount(value: object) -> str | None:
    """월간 손익의 유효한 원 문자열을 반올림 없이 읽는다.

    Args: value 업무 집계 금액 또는 결측.
    Returns: 원본 원 문자열 또는 None.
    Raises: ValueError 결측이 아닌 잘못된 금액.
    Side Effects: 없음. 결측을 영으로 바꾸지 않는다.
    """
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 100 or not re.fullmatch(r"-?[0-9]+(?:\.[0-9]+)?", value):
        raise ValueError("월간 손익의 원 단위 금액을 확인하지 못했습니다.")
    return value


def _month_source(entry: dict, basis: dict, month: int, organization_id: str | None) -> dict:
    """한 월의 확정본·계획 기간과 조직 범위를 검증해 연결할 수치를 고른다.

    Args: entry 해당 월 타임라인 응답, basis 선택 범위 기준, month 월, organization_id 선택 조직 또는 전사 None.
    Returns: 월·조회 상태·출처·전사 또는 해당 조직의 실제 원 금액.
    Raises: ValueError 확정본·계획 기간 불일치 또는 중복 조직.
    Side Effects: 없음. 원천 금액·순위·소명을 수정하거나 합산하지 않는다.
    """
    empty = {"month": month, "status": "AFTER_BASIS" if month > basis["month"] else "UNAVAILABLE",
             "basis": None, "actualWon": None, "planWon": None, "gapWon": None, "planSource": None}
    if month > basis["month"]:
        return empty
    status = entry.get("status", "UNAVAILABLE")
    if status != "AVAILABLE":
        empty["status"] = status if status in {"NO_CONFIRMED_MASTER", "UNAVAILABLE"} else "UNAVAILABLE"
        return empty
    source_basis, monthly = entry.get("basis"), entry.get("monthly")
    _check_basis(source_basis)
    if source_basis["year"] != basis["year"] or source_basis["month"] != month \
            or month == basis["month"] and source_basis["id"] != basis["id"]:
        raise ValueError("손익 연결 월의 확정본이 선택 기준과 다릅니다.")
    plan = monthly.get("planSource") if isinstance(monthly, dict) else None
    if not isinstance(plan, dict) or any(plan.get(key) != expected for key, expected in {
            "year": basis["year"], "fromMonth": month, "toMonth": month}.items()):
        raise ValueError("손익 연결 계획의 적용 기간이 해당 월과 다릅니다.")
    if organization_id is None:
        values = entry.get("company")
    else:
        matches = [row for row in monthly.get("organizations", [])
                   if isinstance(row, dict) and isinstance(row.get("organization"), dict)
                   and row["organization"].get("id") == organization_id]
        if len(matches) > 1:
            raise ValueError("같은 월의 조직 식별자가 중복되었습니다.")
        values = matches[0] if matches else None
    if not isinstance(values, dict):
        return {**empty, "basis": deepcopy(source_basis), "planSource": deepcopy(plan)}
    amounts = {key: _amount(values.get(key)) for key in ("actualWon", "planWon", "gapWon")}
    return {**empty, "status": "AVAILABLE" if amounts["actualWon"] is not None else "UNAVAILABLE",
            "basis": deepcopy(source_basis), "planSource": deepcopy(plan), **amounts}


def _scenario_comparison(scenario: dict, months: list[dict]) -> dict:
    """같은 월의 인건비 증감 효과만 확정 실적과 계획 차액에 더한다.

    Args: scenario 서버 계산한 인력 시나리오, months 검증한 손익 월별 수치.
    Returns: 시나리오 ID·이름과 실제·가정 영업이익·가정 차액의 열두 달 목록.
    Raises: ValueError 계산 월 누락·중복·잘못된 영향 금액.
    Side Effects: 없음. 인건비 전체를 재차 차감하거나 원천 값을 변경하지 않는다.
    """
    impacts = {}
    for row in scenario["months"]:
        month = row.get("month")
        if type(month) is not int or not 1 <= month <= 12 or month in impacts:
            raise ValueError("인력 계산의 월별 결과가 중복되거나 올바르지 않습니다.")
        impacts[month] = _amount(row.get("operatingProfitImpactWon"))
    if set(impacts) != set(range(1, 13)) or any(value is None for value in impacts.values()):
        raise ValueError("인력 계산의 열두 달 영향을 확인하지 못했습니다.")
    result = []
    with localcontext() as context:
        context.prec = 220
        for row in months:
            impact = impacts[row["month"]]
            actual, gap = row["actualWon"], row["gapWon"]
            result.append({"month": row["month"], "baselineOperatingProfitWon": actual,
                           "adjustedOperatingProfitWon": _decimal_text(Decimal(actual) + Decimal(impact)) if actual is not None else None,
                           "baselineGapWon": gap,
                           "adjustedGapWon": _decimal_text(Decimal(gap) + Decimal(impact)) if actual is not None and gap is not None else None,
                           "operatingProfitImpactWon": impact})
    return {"id": scenario["id"], "name": scenario["name"], "months": result}


def attach_workforce_profit(result: dict, timeline: dict, organization_id: str | None = None) -> dict:
    """인력 계산과 같은 연도의 확정 월간 손익에 증분 비용의 가정 효과를 연결한다.

    Args: result 순수 인력 계산 결과, timeline 서버가 조회한 월별 확정본 시계열, organization_id 선택 조직 또는 전사 None.
    Returns: 원본을 공유하지 않는 계산 결과와 profitComparison. 미래·결측 월의 가정 영업이익은 None.
    Raises: ValueError 다른 연도·기간·단위·출처, 선택월에 없는 조직, 잘못된 월별 수치.
    Side Effects: 없음. API·모델·파일에 접근하지 않고 ERP 실적·전망·계획을 변경하지 않는다.
    """
    if not isinstance(result, dict) or result.get("kind") != "WORKFORCE_SIMULATION" \
            or not isinstance(timeline, dict) or timeline.get("period") != "MONTHLY_SERIES" \
            or timeline.get("unit") != "KRW" or timeline.get("policy") != "LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS":
        raise ValueError("인력 계산과 월간 손익의 기간·단위를 확인해 주세요.")
    basis = timeline.get("basis")
    _check_basis(basis)
    if result.get("inputs", {}).get("year") != basis["year"]:
        raise ValueError("인력 시뮬레이션 연도와 연결할 손익 연도를 같게 선택해 주세요.")
    if organization_id is not None and (not isinstance(organization_id, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", organization_id)):
        raise ValueError("연결할 조직 식별자를 확인해 주세요.")
    source_months = timeline.get("months")
    if not isinstance(source_months, list):
        raise ValueError("월별 손익 목록을 확인하지 못했습니다.")
    indexed = {}
    for row in source_months:
        month = row.get("month") if isinstance(row, dict) else None
        if type(month) is not int or not 1 <= month <= 12 or month in indexed:
            raise ValueError("월별 손익의 월이 중복되거나 올바르지 않습니다.")
        indexed[month] = row
    months = [_month_source(indexed.get(month, {}), basis, month, organization_id) for month in range(1, 13)]
    name = "전사"
    if organization_id is not None:
        selected = indexed.get(basis["month"], {})
        rows = selected.get("monthly", {}).get("organizations", []) if isinstance(selected.get("monthly"), dict) else []
        matches = [row.get("organization") for row in rows if isinstance(row, dict)
                   and isinstance(row.get("organization"), dict) and row["organization"].get("id") == organization_id]
        if selected.get("status") != "AVAILABLE" or len(matches) != 1 \
                or not isinstance(matches[0].get("name"), str) or not matches[0]["name"].strip():
            raise ValueError("선택 확정본의 기준월에서 연결할 조직을 확인하지 못했습니다.")
        name = matches[0]["name"]
    available = sum(row["actualWon"] is not None for row in months)
    updated = deepcopy(result)
    updated["profitComparison"] = {
        "basis": deepcopy(basis), "scope": {"type": "COMPANY" if organization_id is None else "ORGANIZATION",
                                            "organizationId": organization_id, "name": name},
        "status": "AVAILABLE" if available == basis["month"] else "PARTIAL" if available else "UNAVAILABLE",
        "months": months, "scenarios": [_scenario_comparison(scenario, months) for scenario in result["scenarios"]],
        "note": "확정 실적에 인력 가정의 증분 비용만 대조한 가정 비교입니다. 실적·계획 원값과 기존 인건비는 유지하며, 기준월 이후는 전망으로 채우지 않습니다.",
    }
    updated["assumptions"].append("연결 영업이익 = 해당 월 확정 실적 − 기준 인력안 대비 인건비 증감. 기존 실적에 반영된 인건비 전체를 다시 차감하지 않으며 실제 실적·승인 계획·전망을 변경하지 않습니다.")
    return updated
