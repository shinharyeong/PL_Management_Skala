"""확정 기준의 업무 손익을 대시보드에 필요한 항목으로 제한한다."""
import asyncio
import re
from typing import Any

from .business import BusinessClient, BusinessError

CASE_PREVIEW_LIMIT = 3
REASON_PREVIEW_LENGTH = 220


def _amount(value: Any) -> str | None:
    """업무 API가 제공한 원 단위 십진 문자열을 그대로 선택한다.

    Args: value 업무 API의 금액 또는 결측값.
    Returns: 유효한 원 단위 십진 문자열 또는 None.
    Raises: 없음.
    Side Effects: 없음. 반올림이나 결측값 보간을 하지 않는다.
    """
    return value if isinstance(value, str) and len(value) <= 100 and re.fullmatch(r"-?\d+(?:\.\d+)?", value) else None


def _kpis(data: dict[str, Any]) -> list[dict[str, str | None]]:
    """전사 손익 요약의 승인된 지표와 금액 필드만 선택한다.

    Args: data 기준월 또는 연간 전망의 공용 전사 손익 응답.
    Returns: 지표 키와 실적·비교액 문자열을 가진 행. 그 외 지표는 제외한다.
    Raises: 없음.
    Side Effects: 없음. 손익 내역이나 소명 원문을 복제하지 않는다.
    """
    items = data.get("kpis")
    if not isinstance(items, list):
        return []
    return [
        {"key": item["key"], "actual": _amount(item.get("actual")), "vsPlanAmount": _amount(item.get("vsPlanAmount"))}
        for item in items if isinstance(item, dict) and item.get("key") in ("REVENUE", "COST", "OP")
    ]


def _explanation_cases(row: dict[str, Any], basis: dict[str, Any]) -> list[dict[str, Any]]:
    """현재 조직과 확정월의 검증된 소명 항목을 관제 요약에 제한하여 담는다.

    Args: row 조직별 월간 관찰, basis 확정 마스터의 기준 연도와 월.
    Returns: 상태별 최대 세 건의 항목 차액과 수락 소명 원문 일부. 수락 전 항목은 업무 소명 ID와 원문이 없다.
    Raises: KeyError: 관찰의 기준월이나 조직 비교 키가 누락된 경우.
    Side Effects: 없음. 원문 정리·요약 생성이나 추가 조회는 하지 않는다.
    """
    result = []
    year, month = basis["year"], basis["month"]
    comparison = "ACTUAL_VS_PLAN"
    expected_basis = (row["comparisonKey"], year, month, comparison)
    for status, cards in (("REVIEWING", row["reviewing"]), ("ACCEPTED", row["explanations"])):
        emitted = 0
        for ordinal, card in enumerate(cards, 1):
            if emitted == CASE_PREVIEW_LIMIT:
                break
            item = card.get("item")
            if card.get("organization", {}).get("id") != row["organization"]["id"] or not isinstance(item, str) or not item.strip():
                continue
            explanation_id, answer = None, None
            if status == "ACCEPTED":
                explanation_id, answer = card.get("explanationId"), card.get("answer")
                card_basis = (card.get("comparisonKey"), card.get("year"), card.get("month"), card.get("comparison"))
                if card_basis != expected_basis or not isinstance(explanation_id, str) or not explanation_id.isdecimal():
                    continue
                if not isinstance(answer, str) or not answer.strip():
                    continue
                answer = answer.strip()
            result.append({
                "id": f"accepted:{explanation_id}" if explanation_id else f"reviewing:{ordinal}",
                "explanationId": explanation_id,
                "status": status,
                "item": item,
                "gapWon": _amount(card.get("gapAmount")),
                "reason": answer[:REASON_PREVIEW_LENGTH] if answer else None,
                "reasonTruncated": answer is not None and len(answer) > REASON_PREVIEW_LENGTH,
                "year": year,
                "month": month,
                "comparison": comparison,
            })
            emitted += 1
    return result


def _monthly_summary(observation: dict[str, Any] | BusinessError) -> dict[str, Any]:
    """월간 손익 관찰을 조회용 지표와 조직별 소명 요약으로 제한한다.

    Args: observation 기존 monthly_pnl 관찰 또는 업무 조회 오류.
    Returns: 조직별 계획·실적·차액·순위, 소명 범위의 전체 건수와 미리보기.
    Raises: KeyError: 어댑터 관찰의 필수 대시보드 필드가 누락된 경우.
    Side Effects: 없음. 수락된 원문의 제한된 일부를 반환하며 내부 검토 의견을 반환하지 않는다.
    """
    if isinstance(observation, BusinessError):
        return {"status": "UNAVAILABLE", "kpis": [], "total": None, "organizations": [],
                "planSource": None, "explanationScope": None, "rankingStatus": None}
    data = observation["data"]
    scope = data["explanationScope"]
    explanation_available = scope["status"] == "AVAILABLE"
    rows = []
    for row in data["organizations"]:
        overview = {key: row[key] for key in ("actualWon", "planWon", "gapWon", "rank", "acceptedCount",
                                               "reviewingCount", "explanationStatus")}
        overview["organization"] = {key: row["organization"].get(key) for key in ("id", "name", "code")}
        overview["explanationCases"] = _explanation_cases(row, data["basis"]) if explanation_available else []
        rows.append(overview)
    explanation_summary = {"status": scope["status"], "scope": scope["scope"],
                           "acceptedCount": sum(row["acceptedCount"] for row in rows) if explanation_available else None,
                           "reviewingCount": sum(row["reviewingCount"] for row in rows) if explanation_available else None,
                           "previewLimitPerStatus": CASE_PREVIEW_LIMIT}
    total = data["total"]
    return {
        "status": "AVAILABLE",
        "kpis": _kpis(data["company"]),
        "total": {key: _amount(total.get(key)) for key in ("op", "revenue", "vsPlanAmount")} if isinstance(total, dict) else None,
        "organizations": rows,
        "planSource": {key: data["planSource"][key] for key in ("status", "label", "year", "fromMonth", "toMonth")},
        "explanationScope": explanation_summary,
        "rankingStatus": data["rankingStatus"],
    }


async def dashboard_overview(business: BusinessClient, basis: dict[str, Any]) -> dict[str, Any]:
    """같은 확정 마스터의 월간 실적과 연간 전망을 별도로 읽어 요약한다.

    Args: business 인증된 업무 API 클라이언트, basis 서버가 확인한 확정 기준본.
    Returns: 기준본 및 월간·연간 대시보드 요약. 한쪽이 조회에 실패하면 해당 범위만 미확인으로 표시한다.
    Raises: BusinessError: 업무 인증·권한 실패. 그 외 예상하지 못한 호출 및 응답 오류는 전파한다.
    Side Effects: 공용 업무 API 조회만 실행한다. 모델 호출·업무 저장·파일 생성 없음.
    """
    monthly, annual = await asyncio.gather(
        business.query("monthly_pnl", {}, basis),
        business.query("company_pnl", {}, basis),
        return_exceptions=True,
    )
    for outcome in (monthly, annual):
        if isinstance(outcome, BaseException) and (
            not isinstance(outcome, BusinessError) or outcome.status in (401, 403)
        ):
            raise outcome
    profits = [] if isinstance(annual, BusinessError) else [
        item["actual"] for item in _kpis(annual["data"]) if item["key"] == "OP"
    ]
    profit = profits[0] if len(profits) == 1 else None
    return {"basis": basis, "monthly": _monthly_summary(monthly),
            "annual": {"status": "AVAILABLE" if profit is not None else "UNAVAILABLE", "profitWon": profit}}
