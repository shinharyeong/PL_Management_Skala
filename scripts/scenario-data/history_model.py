"""2024·2025년 열 조직의 합성 손익과 설명 원천. 계산은 원 단위 정수이며 파일·DB에 쓰지 않는다."""
from __future__ import annotations

from copy import deepcopy
from io import BytesIO
from pathlib import Path
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import scenario_model as base

LABEL = "SCN-HISTORY-2024-2025-20261130"
YEARS = (2024, 2025)
ORGS = tuple(base.ORGS)
ITEMS = tuple(base.ITEMS)
WON = 100_000_000
SEASON = (94, 94, 98, 99, 100, 102, 99, 98, 101, 103, 105, 107)


def validate_scope(year: int, code: str, month: int, close: int = 12) -> None:
    """생성 범위를 명시적으로 제한한다.

    Args: year 연도, code 조직, month 대상 월, close 마감월.
    Returns: 없음. Raises: ValueError: 지원하지 않는 범위. Side Effects: 없음.
    """
    if year not in YEARS or code not in dict(ORGS) or not 1 <= month <= 12 or not 0 <= close <= 12:
        raise ValueError("INVALID_HISTORY_SCOPE")


def plan_won(year: int, code: str, item: str, month: int) -> int:
    """연도별 성장 단계와 월 계절성을 반영한 합성 계획을 계산한다.

    Args: year/code/item/month 기준. Returns: 원 단위 정수.
    Raises: ValueError/KeyError: 잘못된 범위·항목. Side Effects: 없음.
    """
    validate_scope(year, code, month)
    index = ITEMS.index(item)
    scale = (74 if index < 4 else 77) if year == 2024 else (86 if index < 4 else 88)
    if code == "F25":
        scale = (50 if index < 4 else 64) if year == 2024 else (72 if index < 4 else 80)
    return base.PLANS[code][index] * WON * scale * SEASON[month - 1] // 10_000


def events(year: int, code: str, item: str, month: int) -> list[dict]:
    """당월 차이를 설명하는 식별 가능한 원인 목록을 만든다.

    Args: year/code/item/month 범위. Returns: 사건 ID·차액·조직 답변·분류·인지월 목록.
    Raises: ValueError: 지원하지 않는 범위. Side Effects: 없음.
    """
    validate_scope(year, code, month)
    result = []
    strength = 1 if year == 2024 else 2
    if code == "F1000" and item == "제휴상품":
        amount, first = (15, 5) if year == 2024 else (20, 8)
        remaining = amount - first
        event = f"OTT-{year}-05-A"
        if month == 5:
            result.append(dict(id=event, delta=-amount, known=5, category="deferral_pending", text=f"OTT 결합 정산 {amount}억원이 6월로 이연됐습니다. 5월에는 인식하지 않았고 6월 정산명세로 반영 여부를 확인하겠습니다."))
        if month == 6:
            result.append(dict(id=event, delta=first, known=6, category="deferral_pending", text=f"5월 이연한 {amount}억원 중 {first}억원만 6월에 반영했습니다. 남은 {remaining}억원은 8월 정산 예정입니다."))
        if month == 7:
            result.append(dict(id=event, delta=0, known=7, category="deferral_pending", text=f"7월 추가 반영은 없습니다. 미반영 {remaining}억원은 8월 정산 예정이며 대기 상태를 유지합니다."))
        if month == 8:
            result.append(dict(id=event, delta=remaining, known=8, category="deferral_realized", text=f"남은 {remaining}억원을 8월 반영해 정산을 완료했습니다. 5~8월 이 건의 누적 차이는 0원입니다."))
        if year == 2024 and month == 12:
            result.append(dict(id="OTT-2024-12-CROSS", delta=-9, known=12, category="deferral_pending", text="연말 제휴 정산 9억원이 2025년 1월로 이연됐습니다. 2024년에는 매출로 인식하지 않았고 다음 연도 정산명세를 확인하겠습니다."))
        if year == 2025 and month == 1:
            result.append(dict(id="OTT-2024-12-CROSS", delta=9, known=1, category="deferral_realized", text="2024년 12월 이연한 9억원을 2025년 1월 전액 반영했습니다. 연도를 넘긴 동일 정산 건이며 별도 신규 매출 효과로 중복 계산하지 않습니다."))
    if code == "F13" and item == "솔루션/수주":
        amount = 12 if year == 2024 else 18
        if month in (4, 6):
            result.append(dict(id=f"B2B-{year}-04-검수", delta=-amount if month == 4 else amount, known=month,
                category="deferral_pending" if month == 4 else "deferral_realized",
                text=f"공공 SI 검수 {amount}억원이 6월로 이연됐습니다. 인식조건을 충족한 검수서 수령 전에는 반영하지 않습니다." if month == 4 else f"4월 이연했던 공공 SI 검수 {amount}억원을 6월 검수 완료 후 반영했습니다. 같은 계약의 후속 회신입니다."))
    if code == "D100" and item == "지급수수료" and month in (7, 8):
        amount = 6 if year == 2024 else 8
        result.append(dict(id=f"망복구-{year}-07", delta=amount if month == 7 else 0, known=month,
            category="temporary_resolved", text=f"집중호우 망 복구비 {amount}억원이 7월 일시 발생했습니다. 8월부터 월 계획 수준으로 정상화될 예정입니다." if month == 7 else "7월 망 복구 작업을 종료했고 8월 추가 복구비는 0원입니다. 월 비용이 계획 수준으로 정상화됐습니다."))
    if code == "F10" and item == "Data기본료" and month >= 7:
        result.append(dict(id=f"MNO-{year}-07-단가", delta=-4 + strength, known=7, category="recurring_gap", text=f"경쟁 요금제 대응으로 가입자당 단가가 하락해 월 {4-strength}억원 매출이 부족합니다. 일시적 이연이 아닌 지속 요인이므로 7월 이후 잔여 추정에도 반영했습니다."))
    if code == "F16" and item == "솔루션/수주" and month >= 4:
        result.append(dict(id=f"기업-{year}-04-유지보수", delta=1 + strength, known=4, category="recurring_gap", text=f"유지보수 고객 확대 계약이 개시돼 월 {1+strength}억원 매출이 개선됐습니다. 계약기간에 걸친 반복 매출이며 4월 이후 잔여 추정에도 반영했습니다."))
    if code == "F20" and item == "제휴상품" and month >= 3:
        result.append(dict(id=f"플랫폼-{year}-03-채널", delta=1 + strength, known=3, category="recurring_gap", text=f"신규 제휴 채널 활성화로 월 {1+strength}억원 매출이 증가했습니다. 일회성 정산이 아닌 가입자 기반 매출이며 이 효과는 전망에 이미 포함했습니다."))
    if code == "F25" and item == "솔루션/수주" and month >= 6:
        result.append(dict(id=f"AI-{year}-06-전환율", delta=-(2 + strength), known=6, category="recurring_gap", text=f"유료 전환율이 계획을 밑돌아 월 {2+strength}억원이 부족합니다. 다음 달 일괄 회복 근거가 없어 6월 이후 추정을 낮췄습니다. 2026년 목표 수립 시 동일 수요 원인을 재검토해야 합니다."))
    if code == "F37" and item == "일반광고비" and month in (3, 4, 5):
        amount = 3 + strength
        text = f"봄 캠페인으로 광고비 {amount}억원이 일시 증가했고 4월 정상화를 예상합니다." if month == 3 else f"캠페인이 연장돼 4월에도 {amount}억원이 추가 집행됐습니다. 지난달 정상화 약속을 충족하지 못했으며 5월 종료 여부를 확인합니다." if month == 4 else "캠페인이 종료돼 5월 추가 광고비는 0원이고 계획 수준으로 정상화됐습니다. 3~4월 초과 집행은 실제 비용으로 남습니다."
        result.append(dict(id=f"광고-{year}-03-연장", delta=amount if month < 5 else 0, known=month, category="temporary_persistent" if month == 4 else "temporary_resolved", text=text))
    if code == "F38" and item == "고객모집수수료" and month >= 9:
        result.append(dict(id=f"고객-{year}-09-채널개선", delta=-strength, known=9, category="recurring_gap", text=f"디지털 채널 비중 확대로 고객모집수수료가 월 {strength}억원 감소했습니다. 고객 획득 물량을 유지하는 가정이며 감소액은 잔여 추정에 이미 반영했습니다."))
    if code == "F39" and item == "지급수수료" and month in (10, 11):
        result.append(dict(id=f"지원-{year}-10-전환", delta=strength + 1 if month == 10 else 0, known=month, category="temporary_resolved", text=f"결산 시스템 전환 자문비 {strength+1}억원이 일회성 발생했습니다. 11월에는 추가 비용이 없습니다." if month == 10 else "시스템 전환 자문 계약을 종료했고 11월 추가 집행은 0원입니다. 당월 비용은 계획 수준입니다."))
    return result


def forecast_delta(year: int, code: str, item: str, month: int, close: int) -> int:
    """마감 시점에 알려진 가정만으로 잔여 추정 차이를 계산한다.

    Args: year/code/item, month 미래 월, close 마감월. Returns: 억원 정수 차이.
    Raises: ValueError: 범위 오류. Side Effects: 없음. 미래 실제 지연을 미리 반영하지 않는다.
    """
    validate_scope(year, code, month, close)
    if month <= close:
        raise ValueError("FORECAST_REQUIRES_FUTURE_MONTH")
    if code == "F1000" and item == "제휴상품":
        amount, first = (15, 5) if year == 2024 else (20, 8)
        if close == 5 and month == 6:
            return amount
        if close in (6, 7) and month == 8:
            return amount - first
    if code == "F13" and item == "솔루션/수주" and close in (4, 5) and month == 6:
        return 12 if year == 2024 else 18
    return sum(e["delta"] for e in events(year, code, item, month) if e["category"] == "recurring_gap" and e["known"] <= close)


def amount(year: int, code: str, item: str, month: int, scenario: str, close: int = 12) -> int:
    """계획·실적·추정을 기존 파서 계약의 천원 정수로 반환한다.

    Args: year/code/item/month, scenario PLAN/ACTUAL/ESTIMATE 또는 한국어, close 마감월.
    Returns: 천원 단위 정수. Raises: ValueError: 잘못된 구분·기간. Side Effects: 없음.
    """
    validate_scope(year, code, month, close)
    scenario = {"계획": "PLAN", "실적": "ACTUAL", "추정": "ESTIMATE"}.get(scenario, scenario)
    if scenario not in ("PLAN", "ACTUAL", "ESTIMATE"):
        raise ValueError("UNKNOWN_HISTORY_SCENARIO")
    delta = 0 if scenario == "PLAN" else sum(e["delta"] for e in events(year, code, item, month)) if scenario == "ACTUAL" else forecast_delta(year, code, item, month, close)
    value = plan_won(year, code, item, month) + delta * WON
    if value < 0 or value % 1000:
        raise ValueError("INVALID_HISTORY_AMOUNT")
    return value // 1000


def actual_comparison_context(year: int, month: int, scenario: str, close: int, causes: list[dict]) -> str:
    """앞으로 작성할 사건 회신에 합성 작성자가 정한 계획 비교 가정을 명시한다.

    Args: year/month 소명 대상, scenario 구분, close 새 제출의 마감월, causes 계획 대비 사건 차이.
    Returns: 2025년 5월 이후 마감의 ACTUAL 사건에만 붙이는 비교 기준 문장. 다른 범위는 빈 문자열.
    Raises: 없음. 호출자는 모델의 유효한 연월·사건 목록을 전달한다.
    Side Effects: 없음. 기존 승인 원문·재무 금액·XLSX를 변경하거나 실제 거래 효과를 검증하지 않는다.
    """
    if year != 2025 or not 5 <= close <= 12 or scenario != "ACTUAL" or not causes:
        return ""
    delta = sum(cause["delta"] for cause in causes)
    return (f"비교 기준은 {year}년 {month}월 확정 연간계획 대비 당월 실적(PLAN)이며, "
            f"이 사건의 당월 차이는 {delta:+d}억원입니다. 원금·반영액·잔여 예정액은 각각의 시점으로 구분합니다. "
            "재제출 Gap의 PREVIOUS 비교는 이 회신의 비교 기준이 아닙니다. ")


def explanation(year: int, code: str, item: str, month: int, scenario: str, close: int) -> tuple[str, str]:
    """조직 회신을 실제·추정과 사건 ID를 구분하여 만든다.

    Args: year/code/item/month/scenario/close 범위. Returns: 회신 원문과 분류 키.
    Raises: ValueError: 범위 오류. Side Effects: 없음. 2025년 5월 이후 새 ACTUAL 사건 회신만 비교 가정을 보강한다.
    """
    validate_scope(year, code, month, close)
    prefix = f"[{LABEL} · 합성 시연] "
    if scenario != "ACTUAL":
        label = "연간 계획" if scenario == "PLAN" else f"{close}월 시점의 잔여 추정"
        return prefix + f"{year}년 {month}월 {item} {label}입니다. 알려진 계약·단가·인식 일정만 반영한 가정이며 미래 실현 효과가 아닙니다.", "unclassified"
    causes = events(year, code, item, month)
    if causes:
        return prefix + actual_comparison_context(year, month, scenario, close, causes) + " ".join(e["id"] + ": " + e["text"] for e in causes), causes[0]["category"]
    return prefix + f"{year}년 {month}월 {item}은 합성 계약 단가·수량을 대조해 계획 범위로 확인했습니다. 새로운 이연·정상화 약속은 없습니다.", "other_reviewed"


def review_note(year: int, code: str, item: str, month: int, scenario: str, close: int) -> str:
    """조직 회신과 구분되는 기획팀의 검토 판단을 생성한다.

    Args: year/code/item/month/scenario/close 범위. Returns: 합성 검토 메모.
    Raises: ValueError: 범위 오류. Side Effects: 없음. 기존 승인 메모를 수정하지 않고 새 사건 메모에만 비교 가정을 붙인다.
    """
    causes = events(year, code, item, month) if scenario == "ACTUAL" else []
    ids = ", ".join(e["id"] for e in causes) or f"{code}-{year}-{month:02d}"
    category = causes[0]["category"] if causes else "unclassified"
    decision = "후속 월의 실제 인식과 동일 사건 회신을 함께 확인하며 미실현 예정액을 당월 실적으로 더하지 않습니다." if category.startswith("deferral") else "반복 요인의 연간 영향을 검토하고 전망에 포함된 효과를 추가 개선액으로 중복 계산하지 않습니다." if category == "recurring_gap" else "일회성 비용과 정상화 이후의 월 비용을 구분합니다. 과거 초과 집행은 정상화됐다고 소급 제거하지 않습니다." if category.startswith("temporary") else "단가·수량과 해당 제출본을 확인했으며 이전 확정 이력은 보존합니다."
    return f"[{LABEL} · 합성 기획검토] " + actual_comparison_context(year, month, scenario, close, causes) + f"{ids}: {decision}"


def workbook_bytes(year: int, code: str, close: int) -> bytes:
    """기존 양식 계약으로 완전한 12개월 합성 XLSX를 메모리 생성한다.

    Args: year/code 및 close(0=연간계획). Returns: 해시가 안정적인 XLSX bytes.
    Raises: ValueError/ImportError: 범위·생성기 오류. Side Effects: 파일·DB 쓰기 없음; 생성기 전역값은 복원한다.
    """
    validate_scope(year, code, 1, close)
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "demo-data"))
    import model as demo
    import workbook
    keys = ("ORGS", "NAME", "ITEMS", "REVENUE", "COST", "SUBS")
    original = {key: deepcopy(getattr(demo, key)) for key in keys}
    try:
        demo.ORGS = [(c, n, "", "") for c, n in ORGS]
        demo.NAME = dict(ORGS)
        demo.ITEMS = list(ITEMS)
        demo.REVENUE = [("기본료" if i < 2 else "기업 B2B" if i == 2 else "기타", item, 0, [f"{LABEL} {year} {item} 합성 계약 집계"]) for i, item in enumerate(ITEMS[:4])]
        demo.COST = [("마케팅비용" if i < 2 else "인건비" if i == 2 else "기타비용", item, ("60110", "63010", "60020", "64010")[i], 0, [f"{LABEL} {year} {item} 합성 계약 집계"]) for i, item in enumerate(ITEMS[4:])]
        demo.SUBS = {item: rows for _, item, _, rows in demo.REVENUE}
        demo.SUBS.update({item: rows for _, item, _, _, rows in demo.COST})
        periods = [(year, "계획", m) for m in range(1, 13)]
        if close:
            periods += [(year, "실적" if m <= close else "추정", m) for m in range(1, 13)]
        values = {item: {index: amount(year, code, item, month, scenario, close) for index, (_, scenario, month) in enumerate(periods)} for item in ITEMS}
        raw = workbook.build(code, periods, values)
        # 기존 공통 생성기의 인건비 분류 문자열 차이만 원천 XML 단계에서 바로잡는다.
        output = BytesIO()
        with ZipFile(BytesIO(raw)) as source, ZipFile(output, "w") as target:
            for name in source.namelist():
                content = source.read(name)
                if name.startswith("xl/worksheets/"):
                    root = ET.fromstring(content)
                    ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
                    for row in root.findall("s:sheetData/s:row", ns):
                        texts = row.findall("s:c/s:is/s:t", ns)
                        if any(t.text == "급여" for t in texts):
                            for t in texts:
                                if t.text == "사업비성":
                                    t.text = "인건비성"
                    content = ET.tostring(root, encoding="utf-8", xml_declaration=True)
                target.writestr(name, content)
        return base.stable_workbook(output.getvalue())
    finally:
        for key, value in original.items():
            setattr(demo, key, value)


def annual_summary(year: int) -> dict:
    """시나리오 전사 연간 계획·실적 통제합계를 계산한다.

    Args: year 연도. Returns: 원 단위 매출·비용·이익. Raises: ValueError: 연도 오류. Side Effects: 없음.
    """
    result = {}
    for scenario in ("PLAN", "ACTUAL"):
        revenue = sum(amount(year, code, item, month, scenario) * 1000 for code, _ in ORGS for item in ITEMS[:4] for month in range(1, 13))
        cost = sum(amount(year, code, item, month, scenario) * 1000 for code, _ in ORGS for item in ITEMS[4:] for month in range(1, 13))
        result[scenario] = {"revenueWon": revenue, "costWon": cost, "profitWon": revenue - cost}
    return result
