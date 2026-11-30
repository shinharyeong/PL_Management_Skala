"""2026 시나리오의 보고서 틀·SQL 지표·소명 분류 API 입력을 순수 함수로 제공한다.

이 모듈은 import·함수 호출 시 네트워크·DB·파일을 읽거나 쓰지 않는다.
등록·분류 실행과 기존 항목 재사용 판단은 상위 실행기가 담당한다.
기본 틀은 Agent report_preview가 지원하는 기준월 블록만 사용한다.
SQL 지표는 일반 보고서 화면 전용이며 기본 틀에 자동으로 연결하지 않는다.
"""
from __future__ import annotations

from copy import deepcopy
import re
from typing import Any


def template_payloads(label: str = "2026 손익 시나리오") -> dict[str, dict[str, Any]]:
    """저장 API에 보낼 세 자료 틀의 최초 버전 요청을 만든다.

    Args:
        label: 기존 틀과 구분할 공통 이름. 세부 이름 포함 120자 이하여야 한다.
    Returns:
        monthly_pnl·deferral_review·executive_review별 name·definition 요청 사본.
        POST /api/v1/report/templates에 각 값을 전달한다.
    Raises:
        ValueError: 이름이 비어 있거나 API 길이 제한을 넘는 경우.
    Side Effects:
        없음. 금액·조직·승인 결과를 생성하거나 API를 호출하지 않는다.
    """
    if not isinstance(label, str) or not label.strip():
        raise ValueError("자료 틀의 공통 이름이 필요합니다.")
    names = {
        "monthly_pnl": f"{label.strip()} · 월간 손익",
        "deferral_review": f"{label.strip()} · 이연 검토 원문",
        "executive_review": f"{label.strip()} · 경영진 월간 검토",
    }
    if any(len(name) > 120 for name in names.values()):
        raise ValueError("자료 틀의 전체 이름은 120자 이하여야 합니다.")
    blocks = {
        "monthly_pnl": [
            {"id": "title", "kind": "title", "text": names["monthly_pnl"]},
            {"id": "scope", "kind": "paragraph", "text": "선택한 기준월의 실적과 확정 계획을 비교합니다. 연간 전망과 구분해 읽습니다."},
            {"id": "monthly-summary", "kind": "metric_table", "title": "당월 손익과 계획 차이", "metrics": ["매출", "영업비용", "영업이익"], "compare": ["계획"], "unit": "억원"},
            {"id": "organization-profit", "kind": "chart", "title": "조직별 당월 영업이익", "metric": "영업이익", "chart_type": "bar", "limit": 10, "unit": "억원"},
        ],
        "deferral_review": [
            {"id": "title", "kind": "title", "text": names["deferral_review"]},
            {"id": "scope", "kind": "paragraph", "text": "수락 소명 원문과 월간 손익 비교를 함께 검토합니다. 아래 소명 목록은 조회된 첫 비교 그룹이며 이연 유형만 선별한 목록이 아닙니다. 이후 월 반영 여부와 분류 이력은 별도 확인이 필요합니다."},
            {"id": "monthly-comparison", "kind": "metric_table", "title": "당월 실적의 계획·전월 비교", "metrics": ["매출", "영업비용", "영업이익"], "compare": ["계획", "직전 월"], "unit": "억원"},
            {"id": "accepted-replies", "kind": "explist", "title": "조회된 비교 그룹의 Gap와 수락 소명 원문"},
            {"id": "evidence-limit", "kind": "footnote", "text": "Gap 합계는 절감액이나 연간 이익 개선액이 아닙니다. 원문의 이연 설명만으로 이후 실현을 확정하지 않습니다."},
        ],
        "executive_review": [
            {"id": "title", "kind": "title", "text": names["executive_review"]},
            {"id": "scope", "kind": "paragraph", "text": "경영진의 당월 손익 검토 자료입니다. 연간 목표 달성 판단·개선 과제 승인·기획팀의 확정 의견을 대신하지 않습니다."},
            {"id": "monthly-kpis", "kind": "numbercard", "title": "당월 손익", "unit": "억원", "cards": [{"label": "매출", "delta_label": "계획"}, {"label": "영업비용", "delta_label": "계획"}, {"label": "영업이익", "delta_label": "계획"}]},
            {"id": "monthly-comparison", "kind": "metric_table", "title": "계획·직전 추정 대비 당월 차이", "metrics": ["영업이익", "매출", "영업비용"], "compare": ["계획", "직전 추정"], "unit": "억원"},
            {"id": "accepted-replies", "kind": "explist", "title": "조회된 비교 그룹의 소명 검토자료"},
            {"id": "review-limit", "kind": "footnote", "text": "실제 원문·금액이 없는 칸은 데이터 없음으로 표시합니다. 기획팀 기록 의견과 AI 검토 초안은 Agent의 논점 보고서에서 구분해 확인합니다."},
        ],
    }
    return {
        key: {"name": name, "definition": {"schema_version": 1, "name": name, "source": "manual", "blocks": blocks[key]}}
        for key, name in names.items()
    }


def monthly_version_payload(expected_version: int, label: str = "2026 손익 시나리오") -> dict[str, Any]:
    """월간 손익 틀에 비용 상세·소명 원문을 추가한 다음 버전 요청을 만든다.

    Args:
        expected_version: GET /templates/{id}로 확인한 현재 latestVersion. 최초는 1.
        label: 최초 생성 때 사용한 공통 이름.
    Returns:
        POST /api/v1/report/templates/{monthly_pnl_id}/versions용 요청.
        처음 등록한 틀에 expected_version=1로 보내면 버전 2가 된다.
    Raises:
        ValueError: 현재 버전이 양의 정수가 아니거나 이름이 잘못된 경우.
    Side Effects:
        없음. 기존 버전·금액·소명 내용을 변경하지 않는다.
    """
    if type(expected_version) is not int or expected_version < 1:
        raise ValueError("조회한 최신 버전 번호가 필요합니다.")
    definition = deepcopy(template_payloads(label)["monthly_pnl"]["definition"])
    definition["blocks"].extend([
        {"id": "cost-detail", "kind": "breakdown", "title": "당월 영업비용 구성", "metric": "영업비용", "unit": "억원"},
        {"id": "accepted-replies", "kind": "explist", "title": "조회된 비교 그룹의 수락 소명"},
        {"id": "reply-limit", "kind": "footnote", "text": "소명 목록은 조회된 첫 비교 그룹을 표시합니다. 원문은 조직의 설명이며 개선 효과나 추진 승인으로 해석하지 않습니다."},
    ])
    return {"definition": definition, "expectedVersion": expected_version}


def metric_payloads(prefix: str = "SCN26") -> dict[str, dict[str, str]]:
    """일반 보고서 지표 사전에 등록할 읽기 전용 SQL 두 개를 제공한다.

    Args:
        prefix: 기존 지표 코드와 구분할 대문자 코드 접두사.
    Returns:
        organization_monthly_plan_gap·accepted_monthly_replies별 POST /report/metrics 요청.
        SQL은 report.v_op·report.explanation 뷰 계약을 스키마 접두사 없이 사용한다.
    Raises:
        ValueError: 접두사가 영문 대문자로 시작하는 1~40자 대문자·숫자·밑줄이 아닌 경우.
    Side Effects:
        없음. SQL 검증·실행·지표 등록을 수행하지 않는다.
        metricId 블록은 Agent 고정 기준 보고서에서 지원되지 않는다.
    """
    if not isinstance(prefix, str) or re.fullmatch(r"[A-Z][A-Z0-9_]{0,39}", prefix) is None:
        raise ValueError("지표 접두사는 대문자로 시작하는 1~40자 코드여야 합니다.")
    return {
        "organization_monthly_plan_gap": {
            "code": f"{prefix}_ORG_MONTHLY_PLAN_GAP",
            "name": "조직별 당월 영업이익 계획 차이",
            "description": "같은 조회 버전·연월에서 실적과 계획이 모두 있는 조직만 비교합니다. 금액은 원 단위이며 연간 전망이 아닙니다. 일반 보고서 화면 전용 지표입니다.",
            "sqlText": "SELECT a.org_code, a.org_name, a.op_won AS actual_op_won, p.op_won AS plan_op_won, a.op_won - p.op_won AS diff_won FROM v_op a JOIN v_op p ON a.version = p.version AND a.org_code = p.org_code AND a.year = p.year AND a.month = p.month WHERE a.version = :version AND p.version = :version AND a.year = :base_year AND a.month = :base_month AND a.scenario = 'ACTUAL' AND p.scenario = 'PLAN' ORDER BY diff_won ASC, a.org_code LIMIT 100",
        },
        "accepted_monthly_replies": {
            "code": f"{prefix}_ACCEPTED_MONTHLY_REPLIES",
            "name": "기준월 실적 수락 소명 원문 이력",
            "description": "같은 조회 버전·기준월의 수락된 실적 소명 회차를 읽습니다. 여러 수락 회차가 있을 수 있으며 이연 분류만 선별하지 않습니다. 일반 보고서 화면 전용 지표입니다.",
            "sqlText": "SELECT explanation_id, org_code, org_name, item, answer, rounds, year, month FROM explanation WHERE version = :version AND year = :base_year AND month = :base_month AND scenario = 'ACTUAL' AND verdict = 'ACCEPTED' ORDER BY org_code, item, rounds DESC, explanation_id LIMIT 100",
        },
    }


def classification_rules() -> dict[str, dict[str, Any]]:
    """시나리오의 검토 의미와 기존 분류표 코드의 명시적 대응을 제공한다.

    Args:
        없음.
    Returns:
        시나리오 키별 categoryCode·categoryName·설명. None은 분류 작업을 하지 않음.
        상위 유형 코드 2는 배정 불가이므로 규칙에 포함하지 않는다.
    Raises:
        없음.
    Side Effects:
        없음. 원문 키워드로 실제 소명을 자동 판정하지 않는다.
    """
    return {
        "recurring_gap": {"categoryCode": 1, "categoryName": "월정액 추정 Gap", "note": "월정액 차이의 지속 여부를 이후 월과 대조하는 수락 소명"},
        "deferral_pending": {"categoryCode": 3, "categoryName": "이연 효과", "note": "인식 시점 이연 설명은 수락했으나 이후 반영은 미확인"},
        "deferral_realized": {"categoryCode": 3, "categoryName": "이연 효과", "note": "이연 설명의 이후 반영 여부를 별도 실적 근거로 대조할 사례; 분류만으로 실현을 확정하지 않음"},
        "temporary_resolved": {"categoryCode": 4, "categoryName": "일시적 효과", "note": "일회성 설명의 다음 월 해소 여부를 대조할 수락 소명"},
        "temporary_persistent": {"categoryCode": 4, "categoryName": "일시적 효과", "note": "일회성 설명 뒤에도 차이가 남는지 대조할 수락 소명"},
        "other_reviewed": {"categoryCode": 5, "categoryName": "기타 과추정 등", "note": "검토 후 명시적으로 기타에 분류할 수락 소명"},
        "unclassified": {"categoryCode": None, "categoryName": None, "note": "수락했으나 분류하지 않은 사례; 기존 분류를 해제하지 않고 API 호출 생략"},
        "awaiting_reply": {"categoryCode": None, "categoryName": None, "note": "미회신·수락 전 사례; 분류 불가이며 API 호출 생략"},
    }


def classification_payload(scenario_key: str, category_items: list[dict[str, Any]]) -> dict[str, str] | None:
    """최신 분류표의 실제 ID로 사용자가 정한 시나리오의 배정 요청을 만든다.

    Args:
        scenario_key: classification_rules의 명시적 시나리오 키.
        category_items: GET /api/v1/report/explanation-categories의 items 원문.
    Returns:
        분류 API의 categoryId 본문 또는 호출을 생략해야 할 때 None.
        실행기는 새 시나리오의 수락 소명 ID만 선택하고 실제 comparison을 별도 전달한다.
    Raises:
        ValueError: 알 수 없는 키·분류 누락/중복·배정 불가·ID 형식 오류.
    Side Effects:
        없음. 기존 소명을 재분류하거나 요청·승인·저장을 실행하지 않는다.
    """
    rules = classification_rules()
    if scenario_key not in rules:
        raise ValueError(f"알 수 없는 시나리오 키: {scenario_key}")
    rule = rules[scenario_key]
    if rule["categoryCode"] is None:
        return None
    candidates = [item for item in category_items if item.get("code") == rule["categoryCode"] and item.get("name") == rule["categoryName"]]
    if len(candidates) != 1 or candidates[0].get("assignable") is not True:
        raise ValueError("최신 분류표에서 배정 가능한 유형을 하나로 확인해야 합니다.")
    category_id = str(candidates[0].get("id", ""))
    if not category_id.isascii() or not category_id.isdecimal() or int(category_id) < 1:
        raise ValueError("분류표의 실제 양의 정수 ID가 필요합니다.")
    return {"categoryId": category_id}
