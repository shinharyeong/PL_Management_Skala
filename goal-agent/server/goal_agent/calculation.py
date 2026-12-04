"""사용자가 확인한 개선 가정만 반영하는 원 단위 손익 계산 모듈."""

from __future__ import annotations

from decimal import Decimal, DecimalException, ROUND_CEILING, localcontext
from typing import Any


WON_PER_EOK = Decimal("100000000")
MAX_EOK = Decimal("1000000000000")
SALES_STEP_WON = Decimal("10000000")
ZERO = Decimal("0")
SCENARIO_NAMES = {
    "mix": "매출 확대 + 비용 개선",
    "sales": "매출 확대 단독",
    "balanced": "매출·비용 균형",
}


def _number(value: Any, field: str, *, won: bool = False) -> Decimal:
    """부동소수점 오차 없이 유한한 금액 또는 비율을 읽고 입력 한도를 검사한다.

    Args: value: 문자열·정수·Decimal 입력. field: 오류에 표시할 필드명. won: 원 단위 입력 여부.
    Returns: 유한한 Decimal 값.
    Raises: ValueError: 형식 오류, 실수·불리언, 비유한 값 또는 1조 억원 초과 입력.
    Side Effects: 없음.
    """
    if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
        raise ValueError(f"{field}: 금액은 십진수 문자열이어야 합니다.")
    try:
        text = str(value).strip()
        if not text or "_" in text or len(text) > 128:
            raise ValueError(f"{field}: 올바른 십진수 값을 입력해 주세요.")
        result = Decimal(text)
        limit = MAX_EOK * WON_PER_EOK if won else MAX_EOK
        if not result.is_finite() or result.copy_abs() > limit:
            raise ValueError(f"{field}: 유한한 값이며 절댓값이 1조 억원 이하여야 합니다.")
        if result and result.adjusted() < -32:
            raise ValueError(f"{field}: 소수점 정밀도는 32자리 범위까지 지원합니다.")
        return result
    except DecimalException:
        raise ValueError(f"{field}: 올바른 십진수 값을 입력해 주세요.") from None


def _text(value: Decimal) -> str:
    """수치를 JSON에 손실 없는 십진수 문자열로 전달한다.

    Args: value: 유한한 계산 결과.
    Returns: 불필요한 소수점 0과 음수 0을 제거한 일반 십진수 문자열.
    Raises: 없음.
    Side Effects: 없음.
    """
    if value == ZERO:
        return "0"
    normalized = value.normalize()
    return format(normalized, "f")


def _required_sales(profit_won: Decimal, margin: Decimal) -> Decimal:
    """필요 이익을 매출로 역산하고 0.1억원 단위로 올림한다.

    Args: profit_won: 필요한 영업이익 원 금액. margin: 0 초과 1 이하 공헌이익률.
    Returns: 음수가 아닌 필요 매출 원 금액.
    Raises: DecimalException: 계산 정밀도 범위를 벗어난 입력.
    Side Effects: 없음.
    """
    if profit_won <= ZERO:
        return ZERO
    return (profit_won / margin / SALES_STEP_WON).to_integral_value(rounding=ROUND_CEILING) * SALES_STEP_WON


def _candidate_reason(candidate: dict[str, Any], amount: Decimal | None, goal: dict[str, Any]) -> str | None:
    """금액·근거·사용자 확인·보호 비용 조건으로 후보의 계산 가능 여부를 판단한다.

    Args: candidate: 형식 검사가 끝난 후보. amount: 억원 금액 또는 미확인 None. goal: 보호 제약.
    Returns: 제외 사유 또는 계산 가능한 경우 None.
    Raises: 없음.
    Side Effects: 없음.
    """
    if amount is None:
        return "개선 가능 금액이 확인되지 않았습니다."
    if amount < ZERO:
        return "음수 개선 금액은 반영할 수 없습니다."
    if candidate.get("alreadyIncluded") is not False:
        return "기준 전망에 이미 반영된 효과입니다." if candidate.get("alreadyIncluded") is True else "기준 전망 반영 여부가 확인되지 않았습니다."
    if candidate.get("status", "UNVERIFIED") != "USER_ASSUMPTION":
        return "사용자가 확인하지 않은 모델 제안은 계산에 반영하지 않습니다."
    if not candidate.get("evidenceIds"):
        return "연결된 근거가 없습니다."
    if candidate["kind"] == "COST":
        category = candidate.get("category", "UNKNOWN")
        if category == "PERSONNEL" and goal.get("protectPeople", True):
            return "인력 비용 보호 제약에 따라 제외했습니다."
        if category == "RND" and goal.get("protectRD", True):
            return "R&D 비용 보호 제약에 따라 제외했습니다."
        if category == "UNKNOWN" and (goal.get("protectPeople", True) or goal.get("protectRD", True)):
            return "보호 비용인지 확인되지 않은 비용 후보는 제외했습니다."
    return None


def _validate_candidate(candidate: Any, seen_ids: set[str]) -> Decimal | None:
    """후보의 계산 관련 필드 형식과 고유 식별자를 검사한다.

    Args: candidate: 원본 후보 객체. seen_ids: 앞서 확인한 후보 식별자 집합.
    Returns: Decimal 억원 금액 또는 금액이 없으면 None.
    Raises: ValueError: 잘못된 필드, 중복 식별자, 비유한 값 또는 금액 한도 초과.
    Side Effects: seen_ids에 유효한 후보 식별자를 추가한다. 원본 후보는 수정하지 않는다.
    """
    if not isinstance(candidate, dict):
        raise ValueError("후보는 객체여야 합니다.")
    identifier = candidate.get("id")
    if not isinstance(identifier, str) or not identifier.strip() or identifier in seen_ids:
        raise ValueError("후보 id는 비어 있지 않은 고유 문자열이어야 합니다.")
    seen_ids.add(identifier)
    kind = candidate.get("kind")
    if not isinstance(kind, str) or kind not in {"SALES", "COST"}:
        raise ValueError(f"{identifier}: 후보 kind는 SALES 또는 COST여야 합니다.")
    category = candidate.get("category", "UNKNOWN")
    if not isinstance(category, str) or category not in {"GENERAL", "PERSONNEL", "RND", "UNKNOWN"}:
        raise ValueError(f"{identifier}: 알 수 없는 비용 분류입니다.")
    status = candidate.get("status", "UNVERIFIED")
    if not isinstance(status, str) or status not in {"UNVERIFIED", "USER_ASSUMPTION"}:
        raise ValueError(f"{identifier}: 알 수 없는 후보 상태입니다.")
    if candidate.get("alreadyIncluded") is not None and type(candidate["alreadyIncluded"]) is not bool:
        raise ValueError(f"{identifier}: 이미 반영 여부는 boolean 또는 null이어야 합니다.")
    evidence = candidate.get("evidenceIds", [])
    if not isinstance(evidence, list) or any(not isinstance(item, str) or not item.strip() for item in evidence):
        raise ValueError(f"{identifier}: 근거 식별자는 문자열 목록이어야 합니다.")
    duplicate_key = candidate.get("duplicateKey")
    if duplicate_key is not None and (not isinstance(duplicate_key, str) or not duplicate_key.strip()):
        raise ValueError(f"{identifier}: 중복 효과 식별자는 비어 있지 않은 문자열이어야 합니다.")
    return None if candidate.get("amountEok") is None else _number(candidate["amountEok"], f"{identifier}.amountEok")


def _scenario_rows(gap_won: Decimal, sales_won: Decimal, cost_won: Decimal, margin: Decimal) -> list[dict[str, str]]:
    """실제 확보 후보와 목표를 충족하는 수학적 대안을 구분해 계산한다.

    Args: gap_won: 목표 부족 이익. sales_won: 선택한 유효 매출 후보. cost_won: 선택한 유효 절감 후보. margin: 공헌이익률.
    Returns: 혼합·매출 단독·균형 대안의 필요 금액과 추가 확보 부족액.
    Raises: DecimalException: 계산 정밀도 범위를 벗어난 입력.
    Side Effects: 없음.
    """
    result = []
    for identifier, needed_cost in (("mix", min(cost_won, gap_won)), ("sales", ZERO), ("balanced", gap_won / 2)):
        needed_sales = _required_sales(gap_won - needed_cost, margin)
        result.append({
            "id": identifier,
            "name": SCENARIO_NAMES[identifier],
            "salesEok": _text(needed_sales / WON_PER_EOK),
            "costEok": _text(needed_cost / WON_PER_EOK),
            "missingSalesEok": _text(max(ZERO, needed_sales - sales_won) / WON_PER_EOK),
            "missingCostEok": _text(max(ZERO, needed_cost - cost_won) / WON_PER_EOK),
        })
    return result


def calculate(
    current_won: str,
    goal: dict,
    candidates: list[dict],
    scenario: str = "mix",
    candidate_ids: list[str] | None = None,
) -> dict:
    """기준 전망과 사용자 확인 후보를 계산해 조건부 전망 및 목표 달성 대안을 반환한다.

    Args: current_won: 기준 연간 영업이익 원 금액 문자열. goal: 목표 억원·공헌이익률·비용 보호 조건.
        candidates: 금액·근거·전망 반영 여부·사용자 확인 상태를 가진 후보 목록.
        scenario: mix, sales, balanced 중 선택한 대안. candidate_ids: 선택 후보 ID 또는 전체 선택인 None.
    Returns: metrics, scenarios, candidates, warnings. 모든 금액은 억원 십진수 문자열이며 이전 전망은 None.
        USER_ASSUMPTION은 조건부 가정이고 추진 승인이나 실현 효과를 의미하지 않는다.
    Raises: ValueError: 잘못된 입력·비유한 수치·1조 억원 초과 금액·범위 밖 이익률·알 수 없는 선택.
    Side Effects: 없음. 입력 수정, DB 접근, 네트워크 호출, 파일 생성은 수행하지 않는다.
    """
    if not isinstance(goal, dict) or not isinstance(candidates, list):
        raise ValueError("목표는 객체, 후보는 목록이어야 합니다.")
    if not isinstance(scenario, str) or scenario not in SCENARIO_NAMES:
        raise ValueError("scenario는 mix, sales, balanced 중 하나여야 합니다.")
    for name in ("protectPeople", "protectRD"):
        if name in goal and type(goal[name]) is not bool:
            raise ValueError(f"{name}: 보호 조건은 boolean이어야 합니다.")
    if candidate_ids is not None and (not isinstance(candidate_ids, list) or any(not isinstance(item, str) for item in candidate_ids)):
        raise ValueError("candidate_ids는 문자열 목록이어야 합니다.")
    try:
        with localcontext() as context:
            context.prec = 160
            current = _number(current_won, "current_won", won=True)
            target = _number(goal.get("targetProfitEok"), "targetProfitEok") * WON_PER_EOK
            margin_percent = _number(goal.get("marginPercent"), "marginPercent")
            if not ZERO < margin_percent <= Decimal("100"):
                raise ValueError("공헌이익률은 0 초과 100 이하여야 합니다.")
            margin = margin_percent / 100
            seen_ids: set[str] = set()
            amounts = [_validate_candidate(candidate, seen_ids) for candidate in candidates]
            selected = seen_ids if candidate_ids is None else set(candidate_ids)
            if not selected <= seen_ids:
                raise ValueError("선택한 후보 ID가 후보 목록에 없습니다.")
            rows = []
            warnings = []
            duplicate_keys: set[str] = set()
            available_sales = available_cost = ZERO
            sales = cost = ZERO
            for candidate, amount in zip(candidates, amounts):
                reason = _candidate_reason(candidate, amount, goal)
                eligible = reason is None
                included = eligible and candidate["id"] in selected
                key = candidate.get("duplicateKey")
                if included and key and key in duplicate_keys:
                    reason = "동일한 중복 효과 식별자를 가진 후보가 이미 선택되어 제외했습니다."
                    eligible = included = False
                if included:
                    if key:
                        duplicate_keys.add(key)
                    amount_won = amount * WON_PER_EOK
                    if candidate["kind"] == "SALES":
                        available_sales += amount_won
                        sales += amount_won
                    else:
                        available_cost += amount_won
                        if scenario == "sales":
                            reason = "매출 확대 단독 시나리오에서는 비용 후보를 반영하지 않습니다."
                            included = False
                        else:
                            cost += amount_won
                elif eligible:
                    reason = "선택하지 않은 후보입니다."
                if reason and not eligible and reason not in warnings:
                    warnings.append(reason)
                rows.append({**candidate, "included": included, "eligible": eligible, "exclusionReason": reason})
            sales_gain = sales * margin
            gain = sales_gain + cost
            projected = current + gain
            gap = max(ZERO, target - current)
            if any(row["included"] for row in rows):
                warnings.insert(0, "반영 효과는 사용자가 확인한 조건부 가정이며, 조직 검증·추진 승인·실현 실적을 의미하지 않습니다.")
            else:
                warnings.insert(0, "현재 계산에 반영할 수 있는 선택 후보가 없습니다. 기준 전망과 남은 목표 차이를 표시합니다.")
            if current >= target:
                warnings.append("기준 전망이 이미 목표에 도달했습니다. 추가 확보 필요 금액은 0입니다.")
            metrics = {
                "currentEok": _text(current / WON_PER_EOK),
                "previousEok": None,
                "changeEok": None,
                "gapEok": _text(gap / WON_PER_EOK),
                "projectedEok": _text(projected / WON_PER_EOK),
                "residualEok": _text(max(ZERO, target - projected) / WON_PER_EOK),
                "gainEok": _text(gain / WON_PER_EOK),
                "salesEok": _text(sales / WON_PER_EOK),
                "salesGainEok": _text(sales_gain / WON_PER_EOK),
                "costEok": _text(cost / WON_PER_EOK),
            }
            return {"metrics": metrics, "scenarios": _scenario_rows(gap, available_sales, available_cost, margin), "candidates": rows, "warnings": warnings}
    except DecimalException:
        raise ValueError("계산 가능한 십진수 범위를 벗어났습니다.") from None
