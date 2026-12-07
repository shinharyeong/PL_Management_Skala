"""확정 기준의 업무 손익을 대시보드에 필요한 항목으로 제한한다."""
import asyncio
from collections import Counter
import re
from typing import Any

from .business import BusinessClient, BusinessError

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


def _explanation_cases(row: dict[str, Any], basis: dict[str, Any], duplicate_ids: set[str] | None = None) -> list[dict[str, Any]]:
    """현재 조직·확정월·비교에 연결된 소명 항목을 건수·원문 제한 없이 담는다.

    Args: row 조직별 월간 관찰, basis 확정 마스터의 ID·연월, duplicate_ids 조직 간에도 중복된 소명 ID.
    Returns: 검증한 모든 항목과 수락 소명 전체 원문. 수락 전 항목은 업무 소명 ID와 원문이 없다.
    Raises: 없음. 검증할 수 없는 항목은 제외하며 호출자가 제공 범위를 표시한다.
    Side Effects: 없음. 원문 공백·줄바꿈을 수정하거나 내용을 요약·재조회하지 않는다.
    """
    result = []
    year, month, master_id = basis.get("year"), basis.get("month"), basis.get("id")
    organization = row.get("organization")
    if not isinstance(organization, dict) or not isinstance(organization.get("id"), str) \
            or not re.fullmatch(r"[1-9][0-9]{0,18}", organization["id"]) \
            or not isinstance(master_id, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", master_id) \
            or type(year) is not int or type(month) is not int or not 1 <= month <= 12 \
            or row.get("explanationStatus") not in ("AVAILABLE", "NONE_IN_THRESHOLD_SCOPE"):
        return result
    comparison = "ACTUAL_VS_PLAN"
    comparison_key = f"{master_id}:{year}:{month:02d}:{comparison}:{organization['id']}"
    if row.get("comparisonKey") != comparison_key:
        return result
    expected_basis = (comparison_key, year, month, comparison)
    accepted = row.get("explanations")
    local_ids = Counter(card.get("explanationId") for card in accepted if isinstance(card, dict)
                        and isinstance(card.get("explanationId"), str)) if isinstance(accepted, list) else Counter()
    excluded_ids = (duplicate_ids or set()) | {identifier for identifier, count in local_ids.items() if count > 1}
    for status, cards in (("REVIEWING", row.get("reviewing")), ("ACCEPTED", accepted)):
        if not isinstance(cards, list):
            continue
        for ordinal, card in enumerate(cards, 1):
            if not isinstance(card, dict) or not isinstance(card.get("organization"), dict):
                continue
            item = card.get("item")
            if card["organization"].get("id") != organization["id"] or not isinstance(item, str) or not item.strip():
                continue
            explanation_id, answer = None, None
            if status == "ACCEPTED":
                if row.get("explanationStatus") != "AVAILABLE":
                    continue
                explanation_id, answer = card.get("explanationId"), card.get("answer")
                card_basis = (card.get("comparisonKey"), card.get("year"), card.get("month"), card.get("comparison"))
                if card_basis != expected_basis or not isinstance(explanation_id, str) \
                        or not re.fullmatch(r"[1-9][0-9]{0,18}", explanation_id) or explanation_id in excluded_ids \
                        or card.get("masterId", master_id) != master_id or card.get("organizationId", organization["id"]) != organization["id"] \
                        or card.get("status") not in (None, "ACCEPTED") or card.get("verdict") not in (None, "ACCEPTED"):
                    continue
                if not isinstance(answer, str) or not answer.strip():
                    continue
            elif card.get("status") not in (None, "REVIEWING", "PENDING", "REJECTED") \
                    or card.get("verdict") not in (None, "PENDING", "REJECTED"):
                continue
            result.append({
                "id": f"accepted:{explanation_id}" if explanation_id else f"reviewing:{ordinal}",
                "explanationId": explanation_id,
                "status": status,
                "item": item,
                "gapWon": _amount(card.get("gapAmount")),
                "reason": answer,
                "reasonTruncated": False,
                "masterId": master_id,
                "organizationId": organization["id"],
                "comparisonKey": comparison_key,
                "year": year,
                "month": month,
                "comparison": comparison,
            })
    return result


def _case_coverage(row: dict[str, Any], cases: list[dict[str, Any]], available: bool) -> dict[str, Any]:
    """조회 원천 건수와 실제 검증을 통과한 제공 건수를 구분한다.

    Args: row 원천 건수를 포함한 조직 관찰, cases 제공할 검증 항목, available 소명 조회 가능 여부.
    Returns: COMPLETE·PARTIAL·UNAVAILABLE과 실제 제공한 상태별 건수. 조회 불가는 영 대신 None.
    Raises: 없음.
    Side Effects: 없음. 원천 건수·손익 금액·수락 상태를 변경하지 않는다.
    """
    if not available or row.get("explanationStatus") not in ("AVAILABLE", "NONE_IN_THRESHOLD_SCOPE"):
        return {"caseCoverage": "UNAVAILABLE", "returnedAcceptedCount": None, "returnedReviewingCount": None}
    accepted = sum(case["status"] == "ACCEPTED" for case in cases)
    reviewing = sum(case["status"] == "REVIEWING" for case in cases)
    complete = isinstance(row.get("explanations"), list) and isinstance(row.get("reviewing"), list) \
        and len(row["explanations"]) == accepted and len(row["reviewing"]) == reviewing \
        and all(type(row.get(key)) is int and row[key] == actual
                for key, actual in (("acceptedCount", accepted), ("reviewingCount", reviewing)))
    return {"caseCoverage": "COMPLETE" if complete else "PARTIAL",
            "returnedAcceptedCount": accepted, "returnedReviewingCount": reviewing}


def _sum_counts(rows: list[dict[str, Any]], key: str) -> int | None:
    """모든 조직에서 확인한 소명 건수만 전사 제공 범위에 합산한다.

    Args: rows 조직 요약 목록, key 합산할 상태별 건수 키.
    Returns: 확인한 정수 건수 합계 또는 하나라도 미확인이면 None.
    Raises: 없음. Side Effects: 없음. 결측·조회 불가를 영으로 대체하지 않는다.
    """
    return sum(row[key] for row in rows) if all(type(row.get(key)) is int and row[key] >= 0 for row in rows) else None


def _monthly_summary(observation: dict[str, Any] | BusinessError) -> dict[str, Any]:
    """월간 손익 관찰을 조회용 지표와 조직별 소명 요약으로 제한한다.

    Args: observation 기존 monthly_pnl 관찰 또는 업무 조회 오류.
    Returns: 조직별 계획·실적·차액·순위, 원천 소명 건수와 검증된 전체 수락 원문·제공 범위.
    Raises: KeyError: 어댑터 관찰의 필수 대시보드 필드가 누락된 경우.
    Side Effects: 없음. 수락 원문만 그대로 반환하며 수락 전 원문과 내부 검토 의견은 반환하지 않는다.
    """
    if isinstance(observation, BusinessError):
        return {"status": "UNAVAILABLE", "kpis": [], "total": None, "organizations": [],
                "planSource": None, "explanationScope": None, "rankingStatus": None}
    data = observation["data"]
    scope = data["explanationScope"]
    explanation_available = scope["status"] == "AVAILABLE"
    rows = []
    identifiers = Counter(card.get("explanationId") for row in data["organizations"]
                          for card in (row["explanations"] if isinstance(row.get("explanations"), list) else []) if isinstance(card, dict)
                          and isinstance(card.get("explanationId"), str))
    duplicate_ids = {identifier for identifier, count in identifiers.items() if count > 1}
    for row in data["organizations"]:
        overview = {key: row[key] for key in ("actualWon", "planWon", "gapWon", "rank", "acceptedCount",
                                               "reviewingCount", "explanationStatus")}
        overview["organization"] = {key: row["organization"].get(key) for key in ("id", "name", "code")}
        overview["explanationCases"] = _explanation_cases(row, data["basis"], duplicate_ids) if explanation_available else []
        overview.update(_case_coverage(row, overview["explanationCases"], explanation_available))
        rows.append(overview)
    explanation_summary = {"status": scope["status"], "scope": scope["scope"],
                           "planSubmissionVerified": scope.get("planSubmissionVerified"),
                           "relationship": scope.get("relationship"), "message": scope.get("message"),
                           "acceptedCount": _sum_counts(rows, "acceptedCount") if explanation_available else None,
                           "reviewingCount": _sum_counts(rows, "reviewingCount") if explanation_available else None,
                           "previewLimitPerStatus": None,
                           "caseCoverage": "UNAVAILABLE" if not explanation_available else "COMPLETE"
                               if all(row["caseCoverage"] == "COMPLETE" for row in rows) else "PARTIAL",
                           "returnedAcceptedCount": _sum_counts(rows, "returnedAcceptedCount") if explanation_available else None,
                           "returnedReviewingCount": _sum_counts(rows, "returnedReviewingCount") if explanation_available else None}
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
