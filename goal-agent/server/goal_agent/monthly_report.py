"""현재 월간 조회 근거로 마감 속보와 상세 보고의 같은 데이터 묶음을 만든다."""
from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal
import re

from .followups import current_followup


def _amount(value: object, signed: bool = False) -> str:
    """원 금액의 형식을 확인하고 정밀도를 잃지 않는 표시 문자열을 만든다.

    Args: value 원 단위 십진 문자열 또는 None, signed 양수 부호 표시 여부.
    Returns: 천 단위 쉼표와 원 단위 또는 미확인 문구.
    Raises: ValueError 숫자 유형·길이·형식 오류.
    Side Effects: 없음. 반올림·실수 변환·결측값의 영 대체를 하지 않는다.
    """
    if value is None:
        return "미확인"
    if not isinstance(value, str) or len(value) > 100 or not re.fullmatch(r"-?\d+(?:\.\d+)?", value):
        raise ValueError("월간 보고의 원 단위 금액을 확인하지 못했습니다.")
    return format(Decimal(value), "+,f" if signed else ",f") + "원"


def monthly_evidence(analysis: dict) -> dict:
    """현재 질문의 전사 월간 근거가 같은 확정본·기간·조직에 속하는지 확인한다.

    Args: analysis 고정 기준과 monthlyPnlEvidenceId를 가진 분석.
    Returns: 검증된 monthly_pnl 관찰. 원 금액·결측·백엔드 순서를 그대로 보존한다.
    Raises: ValueError 미조회 근거, 기준·기간·출처 불일치, 조직 필터 또는 잘못된 행.
    Side Effects: 없음. API 호출·순위 재계산·예전 근거 자동 선택을 하지 않는다.
    """
    pointer = analysis.get("monthlyPnlEvidenceId")
    matches = [item for item in analysis.get("evidence", []) if item.get("id") == pointer]
    if not pointer or len(matches) != 1 or matches[0].get("tool") != "monthly_pnl":
        raise ValueError("월간 보고를 열기 전에 현재 질문에서 전사 monthly_pnl을 조회해 주세요.")
    observation, basis = matches[0], analysis.get("basis", {})
    data, source = observation.get("data", {}), observation.get("source", {})
    if not isinstance(data, dict) or not isinstance(source, dict) or not isinstance(data.get("basis"), dict) \
            or any(data["basis"].get(key) != basis.get(key) for key in ("id", "year", "month")) \
            or data.get("period") != "MONTH" or data.get("unit") != "KRW" or data.get("comparison") != "ACTUAL_VS_PLAN" \
            or data.get("selectedOrganizationId") is not None:
        raise ValueError("월간 보고는 선택 확정본의 같은 기준월 전사 실적 비교가 필요합니다.")
    params = source.get("params")
    if source.get("path") != "/api/v1/home/divisions" or not isinstance(params, dict) \
            or any(params.get(key) != value for key, value in {
                "masterId": basis.get("id"), "year": basis.get("year"), "month": basis.get("month"), "period": "MONTH"}.items()):
        raise ValueError("월간 보고의 실제 조회 출처와 선택 기준이 일치하지 않습니다.")
    company, plan, scope = data.get("company"), data.get("planSource"), data.get("explanationScope")
    if not isinstance(company, dict) or company.get("dataStatus") != "CONFIRMED" or not isinstance(company.get("kpis"), list) \
            or not isinstance(plan, dict) or plan.get("status") not in {"AVAILABLE", "PARTIAL", "UNAVAILABLE"} \
            or any(plan.get(key) != value for key, value in {"year": basis.get("year"), "fromMonth": basis.get("month"), "toMonth": basis.get("month")}.items()) \
            or not isinstance(scope, dict) or scope.get("status") not in {"AVAILABLE", "UNAVAILABLE"} \
            or any(scope.get(key) != value for key, value in {"year": basis.get("year"), "month": basis.get("month"), "comparison": "ACTUAL_VS_PLAN"}.items()):
        raise ValueError("월간 보고의 확정 상태·계획 기간·소명 범위를 확인하지 못했습니다.")
    for kpi in company["kpis"]:
        if not isinstance(kpi, dict):
            raise ValueError("전사 월간 지표의 형식을 확인하지 못했습니다.")
        _amount(kpi.get("actual"))
        _amount(kpi.get("vsPlanAmount"))
    rows, seen, explanation_ids = data.get("organizations"), set(), set()
    if not isinstance(rows, list):
        raise ValueError("조직별 월간 손익 목록이 필요합니다.")
    for row in rows:
        organization = row.get("organization") if isinstance(row, dict) else None
        if not isinstance(organization, dict) or not isinstance(organization.get("id"), str) \
                or not re.fullmatch(r"[1-9][0-9]{0,18}", organization["id"]) or organization["id"] in seen \
                or not isinstance(organization.get("name"), str) or not organization["name"].strip():
            raise ValueError("월간 보고의 조직 식별자가 올바르지 않습니다.")
        seen.add(organization["id"])
        key = f"{basis['id']}:{basis['year']}:{basis['month']:02d}:ACTUAL_VS_PLAN:{organization['id']}"
        if row.get("comparisonKey") != key or not isinstance(row.get("explanations"), list) \
                or (row.get("rank") is not None and (type(row["rank"]) is not int or row["rank"] < 1)):
            raise ValueError("조직의 비교 식별자·순위·소명 목록을 확인하지 못했습니다.")
        for field in ("actualWon", "planWon", "gapWon"):
            _amount(row.get(field))
        if row.get("rank") is not None and (row.get("actualWon") is None or row.get("gapWon") is None):
            raise ValueError("금액이 미확인인 조직에는 확정 순위를 표시할 수 없습니다.")
        if scope["status"] == "AVAILABLE" and (type(row.get("acceptedCount")) is not int or row["acceptedCount"] != len(row["explanations"])):
            raise ValueError("수락 소명 건수와 조회 원문 목록이 일치하지 않습니다.")
        if scope["status"] == "UNAVAILABLE" and (row["explanations"] or row.get("acceptedCount") is not None):
            raise ValueError("조회 불가 소명을 확인된 원문·건수로 표시할 수 없습니다.")
        for card in row["explanations"]:
            if not isinstance(card, dict) or not isinstance(card.get("organization"), dict) \
                    or card["organization"].get("id") != organization["id"] \
                    or any(card.get(field) != expected for field, expected in {
                        "comparisonKey": key, "year": basis["year"], "month": basis["month"], "comparison": "ACTUAL_VS_PLAN"}.items()) \
                    or not isinstance(card.get("explanationId"), str) or not re.fullmatch(r"[1-9][0-9]{0,18}", card["explanationId"]) \
                    or card["explanationId"] in explanation_ids \
                    or any(not isinstance(card.get(field), str) or not card[field].strip() for field in ("answer", "item")):
                raise ValueError("월간 보고의 소명과 조직·비교 기준이 일치하지 않습니다.")
            _amount(card.get("gapAmount"))
            explanation_ids.add(card["explanationId"])
    worst = data.get("worstUnderperformance")
    if worst is not None and (not isinstance(worst, dict) or not any(
            row["organization"]["id"] == worst.get("organizationId") and row.get("rank") == worst.get("rank")
            and row.get("gapWon") == worst.get("gapWon") and row.get("gapWon") is not None
            and Decimal(row["gapWon"]) < 0 for row in rows)):
        raise ValueError("최대 미달 조직의 차액·순위가 조회 행과 일치하지 않습니다.")
    return observation


def _flash_text(monthly: dict) -> str:
    """검증된 같은 월 숫자와 확인 범위만 담은 마감 속보 초안을 만든다.

    Args: monthly 검증된 monthly_pnl 데이터.
    Returns: 기준·전사 영업이익·비교 상태·소명 범위·미발송 상태를 담은 평문.
    Raises: ValueError 잘못된 금액. KeyError 검증 데이터 누락.
    Side Effects: 없음. 메일을 보내거나 문서를 저장하지 않는다.
    """
    basis = monthly["basis"]
    profit = next((item for item in monthly["company"]["kpis"] if item.get("key") == "OP"), {})
    plan_state = {"AVAILABLE": "전체 조직 비교 가능", "PARTIAL": "일부 조직만 비교 가능", "UNAVAILABLE": "조직별 승인 계획 비교값 미제공"}[monthly["planSource"]["status"]]
    accepted = sum(row["acceptedCount"] for row in monthly["organizations"]) if monthly["explanationScope"]["status"] == "AVAILABLE" else None
    return "\n".join([
        f"[마감 속보 초안] {basis['year']}년 {basis['month']}월 손익",
        f"기준: {basis.get('label', basis['id'])} · masterId {basis['id']} · 당월 실적 / 원 단위",
        f"전사 영업이익 실적: {_amount(profit.get('actual'))}",
        f"전사 영업이익 계획 차이: {_amount(profit.get('vsPlanAmount'), signed=True)}",
        f"조직별 계획 비교: {plan_state}",
        "승인 계획 제출본 ID: " + (str(monthly["planSource"]["submissionId"]) if monthly["planSource"].get("submissionId") is not None else "공용 API 미제공"),
        f"수락 소명: {accepted}건 (계획 차이 임계값 초과 항목의 조회 범위)" if accepted is not None else "수락 소명: 현재 기준에서 조회 불가",
        "상세 보고에서 조직별 금액, 보고 항목의 소명 사유와 추가 확인 사항을 검토합니다.",
        "소명 항목의 차액은 조직 전체 영업이익의 원인 또는 개선 효과로 확정하지 않습니다.",
        "이 문서는 검토용 속보 초안이며 메일을 발송하지 않았습니다.",
    ])


def monthly_report_data(analysis: dict) -> dict:
    """월간 조회와 소명·후속 검토를 같은 분석 버전의 상세 보고 DTO로 묶는다.

    Args: analysis 공개 분석 또는 서버 분석. 현재 질문의 월간 관찰이 필요하다.
    Returns: MONTHLY_REPORT, 분석·기준·원문 월간 자료·속보 초안·검증된 해석·선택 후속조치.
    Raises: ValueError 월간·후속조치 근거 불일치.
    Side Effects: 현재 시각 읽기와 복사만 수행한다. API·파일·업무 상태를 변경하지 않는다.
    """
    observation = monthly_evidence(analysis)
    monthly = observation["data"]
    followup = current_followup(analysis)["data"] if analysis.get("followupEvidenceId") else None
    if followup is not None and not any(card["explanationId"] == followup["explanationId"]
            and row["organization"]["id"] == followup["organization"]["id"]
            for row in monthly["organizations"] for card in row["explanations"]):
        raise ValueError("후속조치 초안이 현재 월간 보고의 수락 소명에 연결되지 않았습니다.")
    interpretation = analysis.get("answer") if observation["id"] in analysis.get("answerEvidenceIds", []) else None
    plan_limits = ["승인 계획 제출본 ID는 현재 공용 API가 제공하지 않아 동일 계획 버전까지 대조하지 못했습니다."] if monthly["planSource"].get("submissionId") is None else []
    limitations = list(dict.fromkeys([*observation.get("warnings", []), *plan_limits,
        "소명은 조직이 제출한 보고 항목의 사유이며 조직 전체 영업이익 차이의 인과관계를 증명하지 않습니다.",
        "담당·기한·추가 증빙과 개선 효과는 별도 확인이 필요하며 보고서 작성은 업무 발송·승인·조치 완료가 아닙니다."]))
    return {"kind": "MONTHLY_REPORT", "analysis": deepcopy(analysis), "basis": deepcopy(analysis["basis"]),
            "generatedAt": datetime.now(timezone.utc).isoformat(), "monthly": deepcopy(monthly),
            "evidenceId": observation["id"], "flashText": _flash_text(monthly),
            "interpretation": interpretation if isinstance(interpretation, str) and interpretation.strip() else "",
            "followup": deepcopy(followup), "limitations": limitations}
