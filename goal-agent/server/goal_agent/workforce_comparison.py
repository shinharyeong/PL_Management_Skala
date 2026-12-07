"""같은 입력 기준으로 계산한 인력 운영안 사이의 차이와 조건 충족 후보를 제공한다."""
from decimal import Decimal, localcontext
import re


def _money(value: object) -> Decimal:
    """계산 결과의 유한한 원 단위 문자열을 정밀 금액으로 읽는다.

    Args: value 순수 인력 계산이 반환한 원 단위 문자열.
    Returns: 반올림하지 않은 Decimal.
    Raises: ValueError 잘못된 타입·금액 표현·과도한 길이.
    Side Effects: 없음. 결측을 영으로 바꾸거나 입력을 수정하지 않는다.
    """
    if not isinstance(value, str) or len(value) > 100 or not re.fullmatch(r"-?[0-9]+(?:\.[0-9]+)?", value):
        raise ValueError("운영안 비교의 원 단위 계산값을 확인하지 못했습니다.")
    return Decimal(value)


def _money_text(value: Decimal) -> str:
    """차이 금액을 부호와 정밀도를 보존한 일반 십진 문자열로 표현한다.

    Args: value 비교 후 Decimal 금액.
    Returns: 지수 표기와 음수 영이 없는 원 문자열.
    Raises: 없음.
    Side Effects: 없음. 금액을 반올림하지 않는다.
    """
    if value == 0:
        return "0"
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _count(value: object) -> int:
    """원 계산의 영 이상 인원·맨먼스를 정수로 확인한다.

    Args: value 인원 또는 M/M 계산 결과.
    Returns: 입력 정수.
    Raises: ValueError 불리언·실수·음수·누락된 결과.
    Side Effects: 없음. 필요 인원이나 생산성을 추정하지 않는다.
    """
    if type(value) is not int or value < 0:
        raise ValueError("운영안 비교의 인원·맨먼스 계산값을 확인하지 못했습니다.")
    return value


def _monthly_results(scenario: dict) -> dict[int, dict]:
    """월별 결과를 누락·중복 없이 원래 월에 대응시킨다.

    Args: scenario 순수 인력 계산의 시나리오 한 건.
    Returns: 열두 달의 원본 행 참조 사전. 참조한 행은 변경하지 않는다.
    Raises: ValueError 월 누락·중복·잘못된 금액·인원 결과.
    Side Effects: 없음. 달을 보충하거나 월별 결과를 재계산하지 않는다.
    """
    if not isinstance(scenario.get("months"), list):
        raise ValueError("운영안 비교의 월별 계산 결과가 없습니다.")
    months = {}
    for row in scenario["months"]:
        month = row.get("month") if isinstance(row, dict) else None
        if type(month) is not int or not 1 <= month <= 12 or month in months:
            raise ValueError("운영안 비교의 월별 결과가 중복되거나 올바르지 않습니다.")
        _money(row.get("costWon"))
        _money(row.get("operatingProfitImpactWon"))
        _count(row.get("manMonths"))
        _count(row.get("headcount"))
        months[month] = row
    if set(months) != set(range(1, 13)):
        raise ValueError("운영안 비교에는 열두 달의 계산 결과가 필요합니다.")
    return months


def _decision_support(scenarios: list[dict], constraints: dict) -> dict:
    """두 연간 조건을 모두 지정한 경우에만 충족안과 그 안의 최소 추가비용을 구분한다.

    Args: scenarios 같은 기준의 계산 결과, constraints 검증된 연간 필요 M/M·추가 인건비 한도.
    Returns: 조건 준비 상태, 충족안 ID와 동률을 보존한 최소 추가비용안 ID 목록.
    Raises: ValueError 원 계산의 추가비용 금액 오류.
    Side Effects: 없음. 추천·순위·인사 승인·실제 운영 가능성을 선언하지 않는다.
    """
    criterion = "LOWEST_ADDITIONAL_COST_AMONG_FEASIBLE"
    empty = {"criterion": criterion, "feasibleScenarioIds": [], "lowestAdditionalCostScenarioIds": []}
    if constraints.get("requiredAnnualManMonths") is None or constraints.get("maxAdditionalCostWon") is None:
        return {"status": "CONDITIONS_REQUIRED", **empty}
    feasible = [scenario for scenario in scenarios if scenario.get("decision", {}).get("status") == "FEASIBLE"]
    if not feasible:
        return {"status": "NONE_FEASIBLE", **empty}
    minimum = min(_money(scenario.get("deltaCostWon")) for scenario in feasible)
    return {"status": "AVAILABLE", "criterion": criterion, "feasibleScenarioIds": [scenario["id"] for scenario in feasible],
            "lowestAdditionalCostScenarioIds": [scenario["id"] for scenario in feasible
                                                  if _money(scenario.get("deltaCostWon")) == minimum]}


def workforce_scenario_comparison(scenarios: list[dict], constraints: dict | None = None) -> dict:
    """동일 기준 운영안의 모든 방향쌍을 선택안에서 비교안을 뺀 차이로 구성한다.

    Args: scenarios 검증된 순수 인력 계산 결과 한 개부터 네 개, constraints 같은 계산에 사용한 연간 조건.
    Returns: 버전·기간·단위와 방향쌍의 월간/연간 비용·M/M·비용 효과의 영업이익 차이 및 조건 지원 정보.
    Raises: ValueError 시나리오 중복·누락·잘못된 계산 결과.
    Side Effects: 없음. 입력 순서와 원값을 보존하고 ERP·월 실적·전망·모델·파일에 접근하지 않는다.
    """
    if not isinstance(scenarios, list) or not 1 <= len(scenarios) <= 4 or constraints is not None and not isinstance(constraints, dict):
        raise ValueError("비교할 인력 운영안과 연간 조건을 확인해 주세요.")
    indexed, monthly = {}, {}
    for scenario in scenarios:
        identifier = scenario.get("id") if isinstance(scenario, dict) else None
        if not isinstance(identifier, str) or not identifier or identifier in indexed:
            raise ValueError("비교할 인력 운영안의 식별자가 없거나 중복됩니다.")
        _money(scenario.get("annualCostWon"))
        _money(scenario.get("operatingProfitImpactWon"))
        _count(scenario.get("annualManMonths"))
        _count(scenario.get("endingHeadcount"))
        indexed[identifier] = scenario
        monthly[identifier] = _monthly_results(scenario)
    pairs = []
    with localcontext() as context:
        context.prec = 220
        for scenario in scenarios:
            for reference in scenarios:
                if scenario["id"] == reference["id"]:
                    continue
                months = []
                for month in range(1, 13):
                    selected_row, reference_row = monthly[scenario["id"]][month], monthly[reference["id"]][month]
                    months.append({"month": month,
                        "costDifferenceWon": _money_text(_money(selected_row["costWon"]) - _money(reference_row["costWon"])),
                        "manMonthDifference": selected_row["manMonths"] - reference_row["manMonths"],
                        "operatingProfitImpactDifferenceWon": _money_text(_money(selected_row["operatingProfitImpactWon"]) - _money(reference_row["operatingProfitImpactWon"])),
                        "headcountDifference": selected_row["headcount"] - reference_row["headcount"]})
                pairs.append({"scenarioId": scenario["id"], "referenceScenarioId": reference["id"],
                    "annual": {
                        "costDifferenceWon": _money_text(_money(scenario["annualCostWon"]) - _money(reference["annualCostWon"])),
                        "manMonthDifference": scenario["annualManMonths"] - reference["annualManMonths"],
                        "operatingProfitImpactDifferenceWon": _money_text(_money(scenario["operatingProfitImpactWon"]) - _money(reference["operatingProfitImpactWon"])),
                        "endingHeadcountDifference": scenario["endingHeadcount"] - reference["endingHeadcount"]},
                    "months": months})
        support = _decision_support(scenarios, constraints or {})
    return {"version": 1, "period": "YEAR", "unit": "KRW", "pairs": pairs, "decisionSupport": support}
