"""2026년 합성 시나리오의 계획·실적·회신 원천. 파일·DB 부작용 없는 값 생성기."""
from pathlib import Path
from io import BytesIO
import sys
from zipfile import ZipFile, ZipInfo

LABEL = "SCN26-OTT-20261130"
ORGS = [
    ("D100", "네트워크인프라부문"), ("F1000", "미디어사업부"),
    ("F10", "MNO사업부"), ("F13", "B2B사업부"), ("F16", "엔터프라이즈사업부"),
    ("F20", "플랫폼사업부"), ("F25", "AI사업부"), ("F37", "마케팅부문"),
    ("F38", "고객사업부"), ("F39", "경영지원부문"),
]
ITEMS = ["음성기본료", "Data기본료", "솔루션/수주", "제휴상품", "고객모집수수료", "일반광고비", "급여", "지급수수료"]
# 조직별 월 계획(억원). 모든 금액은 합성값이며 실제 ERP 실적이 아니다.
PLANS = {
    "D100": [20, 50, 25, 5, 10, 5, 40, 35],
    "F1000": [8, 12, 30, 100, 30, 20, 35, 40],
    "F10": [90, 110, 10, 5, 55, 10, 70, 55],
    "F13": [10, 20, 80, 10, 15, 5, 40, 50],
    "F16": [3, 12, 70, 5, 5, 5, 30, 35],
    "F20": [2, 8, 15, 40, 10, 8, 20, 18],
    "F25": [1, 6, 35, 8, 3, 4, 20, 14],
    "F37": [1, 2, 3, 4, 3, 7, 6, 4],
    "F38": [12, 18, 5, 5, 6, 2, 15, 12],
    "F39": [1, 1, 8, 2, 1, 1, 7, 6],
}
CASES = {
    ("F13", "솔루션/수주", 9): (-12, "B2B-검수-09: 공공 SI 검수 12억원이 11월로 이연되었습니다. 인식 조건 충족 여부를 11월 검수서로 확인하겠습니다.", "deferral_pending"),
    ("F13", "솔루션/수주", 11): (12, "B2B-검수-09: 9월 이연한 12억원을 11월 검수 완료 후 전액 반영했습니다. 추가 지연은 없습니다.", "deferral_realized"),
    ("D100", "지급수수료", 9): (4, "망복구-09: 집중호우 긴급 복구비 4억원이 일시 발생했습니다. 10월부터 월 계획 수준으로 정상화됩니다.", "temporary_resolved"),
    ("F37", "일반광고비", 9): (7, "캠페인-09: 신규 상품 출시로 광고비 7억원이 일시 증가했습니다. 10월에는 계획 수준으로 정상화될 예정입니다.", "temporary_persistent"),
    ("F37", "일반광고비", 10): (7, "캠페인-09: 10월에도 캠페인 계약이 유지되어 광고비 7억원이 추가 집행됐습니다. 지난달 정상화 예상은 충족하지 못했습니다. 11월 계약 종료 여부를 재검토합니다.", "temporary_persistent"),
    ("F39", "지급수수료", 10): (3, "결산전환-10: 결산 시스템 전환 자문비 3억원을 일회성 집행했습니다. 11월부터 추가 자문비는 발생하지 않습니다.", "temporary_resolved"),
    ("F20", "제휴상품", 10): (4, "제휴확대-10: 신규 제휴 채널의 가입자 증가로 매출이 4억원 개선되었습니다. 일회성 정산이 아닌 지속 매출이며 잔여 기간 추정에도 반영했습니다.", "recurring_gap"),
    ("F16", "솔루션/수주", 12): (5, "기업검수-12: 계약 범위 내 추가 설치 검수가 완료되어 12월 매출이 5억원 증가했습니다. 계약 변경 내역과 검수서를 대조했습니다.", "other_reviewed"),
}


def amount(code: str, item: str, month: int, scenario: str, revised: bool = False) -> int:
    """월별 천원 금액을 생성한다.

    Args: 조직·항목·월·계획/실적/추정 구분, 10월 수정본 여부.
    Returns: 천원 정수.
    Raises: KeyError/ValueError: 알 수 없는 조직·항목·구분.
    Side Effects: 없음.
    """
    value = PLANS[code][ITEMS.index(item)]
    if scenario == "계획":
        return value * 100000
    if scenario not in ("실적", "추정"):
        raise ValueError("UNKNOWN_SCENARIO")
    if code == "F1000" and item == "제휴상품":
        value = {9: 82, 10: 112 if revised else 106, 11: 100, 12: 106 if revised else 112}.get(month, 100)
    elif code == "F25" and item == "솔루션/수주" and month >= 9:
        value -= 5
    elif code == "F20" and item == "제휴상품" and month >= 10:
        value += 4
    else:
        value += CASES.get((code, item, month), (0,))[0]
    return value * 100000


def explanation(code: str, item: str, month: int, scenario: str, revised: bool = False) -> tuple[str, str]:
    """시점과 항목에 맞는 조직 회신 및 분류 키를 제공한다.

    Args: 조직·항목·월·scenario, 수정본 여부.
    Returns: 합성 표시가 있는 회신과 분류 키.
    Raises: 없음.
    Side Effects: 없음.
    """
    prefix = f"[{LABEL} · 합성 시연] "
    if scenario != "ACTUAL":
        return prefix + f"{month}월 {item} 추정은 현재 계약·인식 일정의 검토 가정입니다. 확정 실적이나 실현된 개선 효과가 아닙니다.", "unclassified"
    if code == "F1000" and item == "제휴상품" and month >= 9:
        texts = {
            9: "OTT-2026-09-A: OTT 결합 정산 18억원이 10월로 넘어가 9월 제휴상품 매출은 계획 100억원 대비 82억원입니다. 다른 증감 원인은 없으며, 이 정산건 18억원의 다음 달 인식을 확인하겠습니다.",
            10: ("OTT-2026-09-A: 9월 이연 정산 18억원 중 12억원이 10월에 반영됐습니다. 종전 6억원 회신과 106억원 제출본에서 누락된 정산 6억원을 추가 확인해 112억원으로 수정 제출합니다. 남은 6억원은 12월 정산 예정입니다." if revised else "OTT-2026-09-A: 9월 이연 정산 18억원 중 6억원만 10월 반영되어 제휴상품 매출은 106억원입니다. 나머지 12억원은 12월 정산 예정입니다. 다른 증감은 없습니다."),
            11: "OTT-2026-09-A: 11월 매출은 계획과 같은 100억원입니다. 정산 추가 반영은 없으며 10월 회신의 12월 정산 일정을 유지합니다.",
            12: ("OTT-2026-09-A: 10월 수정 확정으로 남은 6억원이 12월 모두 반영되어 매출은 106억원입니다. 9월부터 누적 이연 차이는 0원이며 OTT 정산 완료를 확인합니다." if revised else "OTT-2026-09-A: 남은 12억원을 12월에 반영할 예정입니다. 확정 시 정산 내역을 확인합니다."),
        }
        return prefix + texts[month], "deferral_realized" if month == 12 else "deferral_pending"
    if code == "F25" and item == "솔루션/수주" and month >= 9:
        return prefix + "AI구독-09: 고객 전환율이 계획에 미달해 솔루션 매출이 월 5억원씩 부족합니다. 단순 이연이 아닌 반복되는 수요 차이로 잔여 추정을 낮췄습니다. 근거 없는 다음 달 회복은 가정하지 않습니다.", "recurring_gap"
    if code == "F20" and item == "제휴상품" and month >= 10:
        return prefix + "제휴확대-10: 신규 제휴 채널의 가입자 증가로 계획 40억원 대비 매출이 월 4억원 개선되어 44억원입니다. 일회성 정산이 아닌 지속 매출이며 잔여 기간 추정에도 반영했습니다.", "recurring_gap"
    case = CASES.get((code, item, month))
    if case:
        return prefix + case[1], case[2]
    return prefix + f"{month}월 {item}은 계약 단가와 수량을 대조해 계획 범위임을 확인했습니다. 추가 이연·개선 약속은 없습니다.", "other_reviewed"


def review_note(code: str, item: str, month: int, scenario: str, revised: bool = False) -> str:
    """조직 회신과 구분되는 경영기획 검토 의견을 만든다.

    Args: 조직·항목·월·구분·수정본 여부.
    Returns: 합성 검토 의견.
    Raises: 없음.
    Side Effects: 없음.
    """
    if code == "F1000" and item == "제휴상품" and scenario == "ACTUAL" and month >= 9:
        return f"[{LABEL} · 합성 기획검토] OTT-2026-09-A 정산명세와 해당 제출본을 대조했습니다. 항목 전체 차이를 이 정산 한 건으로 설명하는 시나리오 가정입니다. " + ("10월 추가 6억원은 수정본으로만 반영하고 종전 106억원은 이력으로 보존합니다." if revised and month == 10 else "인식 예정액은 실현 효과에 더하지 않으며 확정 월별 차이와 같은 건의 후속 회신을 함께 확인합니다.")
    return f"[{LABEL} · 합성 기획검토] 계약·집행 내역과 회신 범위를 확인했습니다. 반복 원인과 일회성 요인을 구분하고, 아직 발생하지 않은 효과는 확정 실적에서 제외합니다."


def stable_workbook(payload: bytes) -> bytes:
    """ZIP 엔트리 시각을 고정해 동일 합성 제출본의 바이트 해시를 재실행 간 유지한다.

    Args: payload 메모리에서 생성한 XLSX bytes.
    Returns: 내용·엔트리 순서·압축방식을 유지하고 시각만 고정한 XLSX bytes.
    Raises: BadZipFile: 잘못된 내부 ZIP 입력.
    Side Effects: 메모리만 사용하며 파일·DB에 쓰지 않는다.
    """
    output = BytesIO()
    with ZipFile(BytesIO(payload)) as source, ZipFile(output, "w") as target:
        for original in source.infolist():
            entry = ZipInfo(original.filename, date_time=(2026, 1, 1, 0, 0, 0))
            entry.compress_type = original.compress_type
            entry.external_attr = original.external_attr
            target.writestr(entry, source.read(original.filename))
    return output.getvalue()


def workbook_bytes(code: str, close: int = 0, revised: bool = False) -> bytes:
    """기존 제출 양식 생성기를 같은 8개 항목 모델로 실행한다.

    Args: 조직코드, 마감월(0은 연간계획), 10월 수정 반영 여부.
    Returns: 파서 계약을 따르는 XLSX bytes.
    Raises: KeyError/ImportError: 잘못된 조직 또는 기존 생성기 누락.
    Side Effects: 메모리에서만 ZIP 생성, 모듈 검색 경로에 기존 script 추가. 파일·DB 쓰기 없음.
    """
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "demo-data"))
    import model as model
    import workbook
    model.ORGS = [(c, n, "", "") for c, n in ORGS]
    model.NAME = dict(ORGS)
    model.ITEMS = ITEMS
    model.REVENUE = [("기본료" if i < 2 else "기업 B2B" if i == 2 else "기타", name, 0,
                      ["일반 제휴 매출", "OTT-2026-09-A 정산"] if code == "F1000" and name == "제휴상품" else [name + " 계약 집계"])
                     for i, name in enumerate(ITEMS[:4])]
    cost_codes = ("60110", "63010", "60020", "64010")
    model.COST = [("마케팅비용" if i < 2 else "인건비" if i == 2 else "기타비용", name, cost_codes[i], 0, [name + " 계약 집계"])
                  for i, name in enumerate(ITEMS[4:])]
    model.SUBS = {name: subs for _, name, _, subs in model.REVENUE}
    model.SUBS.update({name: subs for _, name, _, _, subs in model.COST})
    periods = [(2026, "계획", m) for m in range(1, 13)]
    if close:
        periods += [(2026, "실적" if m <= close else "추정", m) for m in range(1, 13)]
    values = {item: {i: amount(code, item, month, scenario, revised) for i, (_, scenario, month) in enumerate(periods)} for item in ITEMS}
    original_split = model.split
    split_index = 0

    def scenario_split(org_code: str, item: str, total: int, k_seed: str = "") -> list[int]:
        """제휴상품의 합성 정산 원천을 일반 매출과 분리하되 답안지 합계는 유지한다.

        Args: org_code 조직, item 보고항목, total 천원 합계, k_seed 기존 생성기 호환 인자.
        Returns: 일반 제휴 매출과 정산 천원 값 또는 기존 항목의 원천 분할.
        Raises: IndexError: 기존 생성기의 기간 순회 계약이 변경된 경우.
        Side Effects: 현재 workbook의 제휴상품 기간 인덱스만 진행한다. 파일·DB 쓰기 없음.
        """
        nonlocal split_index
        if org_code != "F1000" or item != "제휴상품":
            return original_split(org_code, item, total, k_seed)
        _, _, month = periods[split_index]
        split_index += 1
        ordinary = (82 if month == 9 else 100) * 100000
        return [ordinary, total - ordinary]

    model.split = scenario_split
    try:
        return stable_workbook(workbook.build(code, periods, values, revision=2 if revised else 1))
    finally:
        model.split = original_split
