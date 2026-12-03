"""월별 확정본을 각각 조회해 기준월까지의 손익 관제 자료를 묶는다."""
import asyncio
from copy import deepcopy
from decimal import Decimal, localcontext
import re
from typing import Any

from .business import BusinessClient, BusinessError
from .dashboard import _kpis, _monthly_summary


def _check_basis(basis: dict[str, Any]) -> None:
    """타임라인을 구성할 선택 확정본의 식별자와 연월을 확인한다.

    Args: basis 서버가 선택한 확정본.
    Returns: 없음.
    Raises: ValueError 선택 기준의 ID·연도·월 형식 오류.
    Side Effects: 없음. 기준을 변경하거나 조회하지 않는다.
    """
    if not isinstance(basis, dict) or not isinstance(basis.get("id"), str) \
            or not re.fullmatch(r"[1-9][0-9]{0,18}", basis["id"]) \
            or type(basis.get("year")) is not int or not 2000 <= basis["year"] <= 9999 \
            or type(basis.get("month")) is not int or not 1 <= basis["month"] <= 12:
        raise ValueError("월별 관제의 선택 확정본과 기준 연월을 확인해 주세요.")


def _company_summary(data: dict[str, Any]) -> dict[str, str | None]:
    """전사 월간 KPI의 원값과 그 차이로 복원한 계획을 분리해 반환한다.

    Args: data 검증한 monthly_pnl 관찰의 data.
    Returns: 전사 영업이익 실적·계획·차이와 매출·비용의 원 단위 문자열 또는 None.
    Raises: 없음. 누락되거나 중복된 KPI는 미확인으로 남긴다.
    Side Effects: 없음. 조직 합계·추세 보간·반올림·순위 재계산을 하지 않는다.
    """
    kpis = _kpis(data["company"])
    selected = {}
    for key in ("REVENUE", "COST", "OP"):
        matches = [item for item in kpis if item["key"] == key]
        selected[key] = matches[0] if len(matches) == 1 else {}
    actual, gap = selected["OP"].get("actual"), selected["OP"].get("vsPlanAmount")
    with localcontext() as context:
        context.prec = 220
        plan = format(Decimal(actual) - Decimal(gap), "f") if actual is not None and gap is not None else None
    return {"actualWon": actual, "planWon": plan, "gapWon": gap,
            "revenueWon": selected["REVENUE"].get("actual"), "costWon": selected["COST"].get("actual")}


def _checked_data(observation: dict[str, Any], basis: dict[str, Any]) -> dict[str, Any]:
    """한 달의 실제 조회 출처와 반환된 손익·계획 기간을 대조한다.

    Args: observation monthly_pnl 업무 관찰, basis 해당 월에 선택한 확정본.
    Returns: 같은 월과 마스터의 관찰 data.
    Raises: BusinessError 잘못된 관찰 형식, 다른 마스터·기간 또는 미확정 데이터.
    Side Effects: 없음. 오류를 다른 월의 자료로 대체하지 않는다.
    """
    data = observation.get("data") if isinstance(observation, dict) else None
    source = observation.get("source") if isinstance(observation, dict) else None
    if not isinstance(data, dict) or not isinstance(data.get("basis"), dict) \
            or any(data["basis"].get(key) != basis[key] for key in ("id", "year", "month")) \
            or data.get("period") != "MONTH" or data.get("unit") != "KRW" \
            or data.get("comparison") != "ACTUAL_VS_PLAN" or data.get("selectedOrganizationId") is not None:
        raise BusinessError("BASIS_MISMATCH", "해당 월의 확정본과 월간 손익 기준이 일치하지 않습니다.", 409)
    if not isinstance(source, dict) or source.get("path") != "/api/v1/home/divisions" \
            or not isinstance(source.get("params"), dict) \
            or any(source["params"].get(key) != value for key, value in {
                "masterId": basis["id"], "year": basis["year"], "month": basis["month"], "period": "MONTH"}.items()):
        raise BusinessError("BASIS_MISMATCH", "해당 월의 손익 조회 출처를 확인하지 못했습니다.", 409)
    plan, company = data.get("planSource"), data.get("company")
    if not isinstance(plan, dict) or any(plan.get(key) != value for key, value in {
            "year": basis["year"], "fromMonth": basis["month"], "toMonth": basis["month"]}.items()) \
            or not isinstance(company, dict) or company.get("dataStatus") != "CONFIRMED":
        raise BusinessError("BASIS_MISMATCH", "해당 월의 확정 실적과 계획 비교 기간이 일치하지 않습니다.", 409)
    return data


async def dashboard_timeline(business: BusinessClient, basis: dict[str, Any]) -> dict[str, Any]:
    """기준월까지 월별 확정본을 최대 세 개씩 조회해 열두 달 관제 상태를 만든다.

    Args: business 인증된 업무 API 클라이언트, basis 사용자가 선택한 확정 마스터.
    Returns: 기준·정책·기간·단위와 열두 월의 손익 요약·전사 KPI·조회 상태.
    Raises: ValueError 잘못된 선택 기준. BusinessError 확정본 목록 조회 실패 또는 인증·권한 오류.
        예상하지 못한 어댑터 오류는 전파한다.
    Side Effects: 연도별 확정본과 기준월까지 monthly_pnl 읽기 조회만 수행한다. 모델·파일·업무 쓰기 없음.
    """
    _check_basis(basis)
    choices = await business.bases(basis["year"])
    selected = {}
    for item in choices["items"]:
        if item["year"] != basis["year"] or not 1 <= item["month"] < basis["month"]:
            continue
        previous = selected.get(item["month"])
        if previous is None or (item["seq"], int(item["id"])) > (previous["seq"], int(previous["id"])):
            selected[item["month"]] = item
    selected[basis["month"]] = basis
    semaphore = asyncio.Semaphore(3)

    async def read_month(month: int) -> dict[str, Any]:
        """선택된 한 월의 조회 결과를 같은 월 칸에만 반영한다.

        Args: month 표시할 월 번호.
        Returns: 상태·실제 선택 기준·손익 요약·전사 KPI·사용자 설명.
        Raises: BusinessError 인증·권한 오류. 예상하지 못한 어댑터 오류는 전파한다.
        Side Effects: 기준월까지 확정본이 있는 월만 읽기 API를 호출한다.
        """
        result = {"month": month, "status": "AFTER_BASIS" if month > basis["month"] else "NO_CONFIRMED_MASTER",
                  "basis": None, "monthly": None, "company": None,
                  "message": "선택 기준월 이후입니다. 실적을 조회하지 않았습니다." if month > basis["month"] else "해당 월의 확정 마스터가 없습니다."}
        month_basis = selected.get(month)
        if month_basis is None:
            return result
        result["basis"] = deepcopy(month_basis)
        try:
            async with semaphore:
                observation = await business.query("monthly_pnl", {}, month_basis)
            data = _checked_data(observation, month_basis)
            monthly = _monthly_summary(observation)
            monthly["planSource"] = deepcopy(data["planSource"])
            result.update(status="AVAILABLE", monthly=monthly, company=_company_summary(data),
                          message="해당 월 확정본의 월간 실적과 조회 가능한 계획 비교입니다.")
        except BusinessError as error:
            if error.status in (401, 403) or error.code in {"AUTH_REQUIRED", "FORBIDDEN"}:
                raise
            result.update(status="UNAVAILABLE", message=error.message)
        return result

    tasks = [asyncio.create_task(read_month(month)) for month in range(1, 13)]
    try:
        months = await asyncio.gather(*tasks)
    except BaseException:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    return {"basis": deepcopy(basis), "period": "MONTHLY_SERIES", "unit": "KRW",
            "policy": "LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS", "months": months,
            "message": "이전 월은 각 월의 최신 확정본, 기준월은 선택한 확정본을 사용합니다. 서로 다른 월별 확정본의 비교이며 선택한 한 확정본의 연간 전망을 월별로 분해한 자료가 아닙니다."}
