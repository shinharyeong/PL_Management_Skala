"""월별 확정본을 각각 조회해 기준월까지의 손익 관제 자료를 묶는다."""
import asyncio
from copy import deepcopy
from decimal import Decimal, localcontext
import re
from typing import Any

from .business import BusinessClient, BusinessError
from .chat_context import split_dashboard_prompt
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


def selected_timeline_request(message: str, year: int) -> bool:
    """선택 기준의 월별 손익 자료를 요청하는 질문에 조회 완료 조건을 부여한다.

    Args: message 현재 질문, year 현재 선택한 확정본의 연도.
    Returns: 전사 월별 손익 자료 조회 여부. 단순 화면 이동과 다른 연도 요청은 False.
    Raises: 없음.
    Side Effects: 없음. 질문에 적힌 연월이나 버전으로 확정본을 변경하지 않는다.
    """
    message, organization_hint = split_dashboard_prompt(message)
    monthly = r"(?:월\s*별|달\s*마다|월간\s*(?:실적\s*)?(?:추이|흐름))"
    metric = r"(?:손익|영업\s*이익|매출|영업\s*비용|실적|계획\s*대비)"
    version = r"(?:선택한?|현재|이전|직전|이|해당|같은)\s*(?:확정\s*본|버전|기준\s*본)(?:\s*(?:기준으로|기준|으로는|으로|에서|의|만))*"
    corporate = r"(?:전사|회사\s*전체)(?:의)?"
    if organization_hint and not re.search(corporate, message):
        return False
    if not re.search(rf"(?:{version}|{corporate})\s*{monthly}\s*(?:{corporate}\s*)?{metric}|{monthly}\s*{corporate}\s*{metric}", message):
        return False
    if any(int(mentioned) != year for mentioned in re.findall(r"(?<!\d)(20\d{2})\s*년", message)) \
            or re.search(r"(?<!\d)(?:1[0-2]|[1-9])\s*월|다음\s*달|지난\s*달|작년|전년|지난\s*해|내년|연간\s*전망|실적\s*제출|재제출|인력\s*시뮬레이션|사업부|부문|본부|부서|조직|팀(?:의|에서|은|이|\s|$)|센터", message):
        return False
    direct_data = re.search(r"소명|숫자|금액|얼마|알려|조회|분석|비교해|정리", message)
    screen = re.search(r"화면|탭|메뉴|대시보드|차트|그래프|도표", message)
    if screen and not direct_data:
        return False
    return bool(direct_data or re.search(r"보여|확인|어떻|뭐", message))


def current_period_comparison_request(message: str, year: int) -> bool:
    """전사 기준월 실적과 같은 연도의 연간 전망을 같이 묻는 요청만 식별한다.

    Args: message 사용자 질문, year 현재 선택한 확정본의 연도.
    Returns: 현재 두 기간을 서버에서 확인해야 하면 True.
    Raises: 없음.
    Side Effects: 없음. 명시된 조직·다른 월이나 다른 연도를 바꾸지 않는다.
    """
    if any(int(mentioned) != year for mentioned in re.findall(r"(?<!\d)(20\d{2})(?!\d)", message)) \
            or re.search(r"(?<!\d)(?:1[0-2]|[1-9])\s*월(?!\s*별)|월\s*별|지난\s*달|다음\s*달|작년|전년|내년|사업부|부문|본부|부서|조직|센터|인력\s*시뮬레이션", message):
        return False
    return all(re.search(term, message) for term in (
        r"전사|회사\s*전체", r"영업\s*이익|손익", r"기준\s*월|이번\s*달|당월", r"실적",
        r"(?:연간|올해)\s*(?:영업\s*이익\s*)?(?:전망|추정)", r"비교|나란히|함께|각각",
    ))


def period_comparison_data(tool: str, observation: dict[str, Any], basis: dict[str, Any]) -> dict[str, Any]:
    """두 기간의 출처와 영업이익 원 단위 값이 실제 조회와 일치하는지 검증한다.

    Args: tool 기준월 또는 연간 전사 도구, observation 조회 결과, basis 선택 확정본.
    Returns: 같은 확정본에서 검증된 해당 기간의 전사 KPI 데이터.
    Raises: BusinessError 범위 불일치 또는 영업이익 값 미확인.
    Side Effects: 없음. 기간·출처·원 금액을 변경하지 않는다.
    """
    if tool == "monthly_pnl":
        data = _checked_data(observation, basis)["company"]
    else:
        source, data = observation.get("source"), observation.get("data")
        if not isinstance(source, dict) or source.get("path") != "/api/v1/home/pnl" \
                or source.get("params") != {"masterId": basis["id"], "year": basis["year"], "month": basis["month"], "period": "YEAR"} \
                or not isinstance(data, dict) or data.get("dataStatus") != "CONFIRMED":
            raise BusinessError("BASIS_MISMATCH", "선택 확정본의 연간 전망 출처를 확인하지 못했습니다.", 409)
    op_rows = [row for row in _kpis(data) if row["key"] == "OP"]
    if len(op_rows) != 1 or op_rows[0]["actual"] is None:
        raise BusinessError("INCOMPLETE_BASIS", "조회한 기간의 전사 영업이익 금액을 확인하지 못했습니다.", 409)
    return data


async def monthly_timeline_observation(business: BusinessClient, basis: dict[str, Any]) -> dict[str, Any]:
    """대시보드와 같은 월별 자료에서 답변에 필요한 전사 수치와 기준월 소명만 선택한다.

    Args: business 인증 업무 클라이언트, basis 사용자가 선택한 확정 마스터.
    Returns: 원 단위 월별 실적·계획·차이, 월별 조회 상태, 선택 기준월 수락 소명과 출처.
    Raises: BusinessError 인증·권한 또는 확정본 목록 조회 실패. ValueError 선택 기준 오류.
    Side Effects: 기존 월별 대시보드와 같은 읽기 API를 실행한다. 조회 범위와 데이터는 바꾸지 않는다.
    """
    timeline = await dashboard_timeline(business, basis)
    selected = timeline["months"][basis["month"] - 1]
    monthly = selected["monthly"]
    scope = monthly["explanationScope"] if monthly else {
        "status": "UNAVAILABLE", "acceptedCount": None,
        "message": "선택한 확정본의 월간 실적과 연결된 수락 소명을 확인하지 못했습니다.",
    }
    months = [{"month": row["month"], "status": row["status"], "basis": row["basis"],
               "company": row["company"], "planSource": row["monthly"]["planSource"] if row["monthly"] else None}
              for row in timeline["months"]]
    explanations = [{**case, "organization": org["organization"]} for org in (monthly or {}).get("organizations", [])
                    for case in org["explanationCases"] if case["status"] == "ACCEPTED"]
    data = {"basis": timeline["basis"], "period": timeline["period"], "unit": timeline["unit"],
            "policy": timeline["policy"], "months": months, "explanationScope": scope, "explanations": explanations}
    warnings = [timeline["message"]]
    if scope["status"] != "AVAILABLE":
        warnings.append(scope["message"])
    if any(row["status"] == "UNAVAILABLE" for row in months):
        warnings.append("일부 확정월 손익은 조회하지 못했습니다. 조회한 월의 자료만 확인할 수 있습니다.")
    return {"label": "선택 확정본의 월별 손익과 기준월 수락 소명", "data": data,
            "source": {"path": "/api/dashboard/timeline", "params": {"masterId": basis["id"], "year": basis["year"]}},
            "warnings": warnings}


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
