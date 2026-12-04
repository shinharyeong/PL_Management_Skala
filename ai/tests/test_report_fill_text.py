"""보고서 문장·제목·카드 채우기: 원래 월 표기 감지·변경, 방향 말 부호, 조직 수·Gap 건수, {수치} 누출 방지. DB 대신 고정 값을 쓴다."""
import pytest

from app.pdf_structure import data_select as D

BASE = {"year": 2026, "month": 10}


@pytest.fixture(autouse=True)
def fixed_values(monkeypatch):
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: {"현재": 155_900_000_000, "계획": 100_000_000_000, "직전 월": 180_000_000_000, "전년 동월": 150_000_000_000, "직전 추정": None})


def test_original_month_is_detected_from_every_common_notation():
    assert D.detect_orig_month(["'26.11월 전사 마감"]) == (2026, 11)
    assert D.detect_orig_month(["사업부 월간 경영 브리핑", "2026년 11월 · 경영기획팀"]) == (2026, 11)
    assert D.detect_orig_month(["기준 2026.11 자료"]) == (2026, 11) and D.detect_orig_month(["기준 2026-11 자료"]) == (2026, 11)
    assert D.detect_orig_month(["월 표기 없음", "13월은 없다"]) is None


def test_retime_changes_year_month_forms_and_leaves_other_months_alone():
    text = "2026년 11월 · 경영기획팀 / '26.11월 실적 / 2026.11 마감 / 11월 → 12월 이연"
    out = D.retime(text, (2026, 11), {"year": 2026, "month": 10})
    assert out.startswith("2026년 10월 · 경영기획팀") and "'26.10월 실적" in out and "2026.10 마감" in out
    assert "11월 → 12월 이연" in out                                                                      # 화살표로 이어진 날짜는 그대로
    assert D.retime("2025년 11월 · 비교", (2026, 11), {"year": 2026, "month": 10}) == "2025년 11월 · 비교"      # 다른 해는 건드리지 않는다
    assert D.retime("2026년 11월", (26, 11), {"year": 2027, "month": 1}) == "2027년 1월"                   # 두 자리 연도로 와도 같다


def test_direction_word_follows_the_real_sign_and_value_is_absolute():
    sentence = "영업이익 {수치} 원 · 계획 대비 {수치} 원 하회"
    text, missing = D._fill_sentence(None, {}, BASE, sentence, ["영업이익"])
    assert not missing and "계획 대비 559.0억 상회" in text and "하회" not in text                          # 차이 +559: '하회'가 '상회'로
    text2, _ = D._fill_sentence(None, {}, BASE, "영업이익 {수치} · 전월 대비 {수치} 감소", ["영업이익"])
    assert "△241.0억" in text2 or "-241.0억" in text2                                                       # 방향 말이 없으면 부호 표기를 그대로 쓴다
    neg, _ = D._fill_sentence(None, {}, BASE, "영업이익 {수치} · 전월 대비 {수치} 상회", ["영업이익"])
    assert "241.0억 하회" in neg and "상회" not in neg                                                       # 차이 −241: '상회'가 '하회'로


def test_org_count_and_gap_total_are_filled_and_nothing_leaks_as_a_placeholder():
    orgs = [{"code": "A", "name": "가"}, {"code": "B", "name": "나"}]
    gset = {"groups": [{"total_won": 100_000_000, "cards": [1, 2, 3]}, {"total_won": 2, "cards": [4, 5]}]}
    assert D._fill_text(None, {}, BASE, "{수치} 사업부 경영 브리핑 샘플", [], gset, orgs) == ("2개 사업부 경영 브리핑 샘플", False)
    assert D._fill_text(None, {}, BASE, "11월은 소명 대상 Gap 총 {수치} (OP Gap {수치})", [], gset, orgs)[0].startswith("11월은 소명 대상 Gap 총 5건 (OP Gap ")
    text, missing = D._fill_text(None, {}, BASE, "11월 계획 Gap {수치} 구성", [], gset, orgs)
    assert not missing and text == "11월 계획 Gap +1.0억 구성"
    left, miss = D._fill_text(None, {}, BASE, "알 수 없는 {수치} 문장", [], {"groups": []}, [])
    assert miss and left == "알 수 없는 [값] 문장"                                                          # 못 채우면 [값]으로 두고 '채우지 못함'을 알린다(숫자를 지어내지 않는다)


def test_gap_count_card_uses_the_months_gap_cards(monkeypatch):
    monkeypatch.setattr(D, "gaps", lambda y, m: {"groups": [{"cards": [1, 2, 3]}, {"cards": [4]}]})
    cards, miss = D._numbercards(None, {}, BASE, [{"label": "소명 대상 Gap", "delta_label": None}, {"label": "알 수 없는 지표", "delta_label": None}], ["매출", "영업비용", "영업이익"])
    assert (cards[0]["value"], cards[0]["unit"], cards[0]["missing"]) == ("4", "건", False)
    assert cards[1]["missing"] is True and miss is True
    monkeypatch.setattr(D, "gaps", lambda y, m: {"groups": []})
    empty, _ = D._numbercards(None, {}, BASE, [{"label": "소명 대상 Gap", "delta_label": None}], ["매출"])
    assert empty[0]["missing"] is True and empty[0]["value"] is None                                        # 데이터가 없으면 0건이 아니라 없음


# ---------------------------------------------------------------- 자리표시 조직 행을 적재된 조직으로 채우기
ORGS = [{"code": "F10", "name": "MNO사업부"}, {"code": "F12", "name": "미디어사업부"}, {"code": "F13", "name": "B2B사업부"}]


def _cell(t):
    return {"type": "text", "text": t} if t else {"type": "number"}


def _table(*labels, extra_rows=()):
    head = [_cell("사업부"), _cell("영업이익"), _cell("판정")]
    return [head] + [[_cell(x), _cell(""), _cell("Gap")] for x in labels] + list(extra_rows)


def test_placeholder_rows_are_bound_to_loaded_orgs_in_table_order():
    rows = _table("사업부1", "사업부2", "사업부5")
    bound, dropped = D.bind_placeholder_orgs(rows, 1, 0, ["영업이익"], ORGS)
    assert {i: o["name"] for i, o in bound.items()} == {1: "MNO사업부", 2: "미디어사업부", 3: "B2B사업부"} and dropped == 0
    assert D.bind_placeholder_orgs(rows, 1, 0, ["영업이익"], ORGS[:2]) == ({1: ORGS[0], 2: ORGS[1]}, 1)     # 조직이 모자라면 남는 행 수를 알린다
    scoped = D.SCOPE_ORGS.set(["F13"])
    try:
        assert D.bind_placeholder_orgs(rows, 1, 0, ["영업이익"], ORGS)[0] == {1: ORGS[2]}                  # 범위로 고른 조직만 쓴다
    finally:
        D.SCOPE_ORGS.reset(scoped)


def test_real_org_names_totals_and_single_rows_are_never_rebound():
    assert D.bind_placeholder_orgs(_table("MNO사업부", "미디어사업부", "사업부3"), 1, 0, ["영업이익"], ORGS) == ({}, 0)      # 이미 적재된 조직 행이 대부분이면 건드리지 않는다
    assert D.bind_placeholder_orgs(_table("사업부1"), 1, 0, ["영업이익"], ORGS) == ({}, 0)                                 # 한 행뿐이면 자리표시라고 볼 근거가 부족
    assert D.bind_placeholder_orgs(_table("합계", "사업부1", "사업부2"), 1, 0, ["영업이익"], ORGS)[0].keys() == {2, 3}       # 합계 행은 건너뛴다
    assert D.bind_placeholder_orgs(_table("매출", "영업비용", "영업이익"), 1, 0, ["매출", "영업비용", "영업이익"], ORGS) == ({}, 0)   # 지표 행


def test_fill_table_shows_loaded_org_names_values_and_a_note(monkeypatch):
    monkeypatch.setattr(D, "_calc", lambda con, info, base, cache, col, metric, org: (f"{org}-값", False, 100))
    b = {"rows": _table("사업부1", "사업부2", "사업부9"), "header_rows": 1}
    out, missing = D._fill_table(None, {}, BASE, b, ["영업이익"], ORGS, {}, None)
    assert [row[0]["text"] for row in out[1:]] == ["MNO사업부", "미디어사업부", "B2B사업부"]
    assert out[1][1]["text"] == "F10-값" and not missing
    assert "사업부1" in b["_org_note"] and "3곳" in b["_org_note"]
    rows = _table("사업부1", "사업부2", "사업부3", "사업부4")
    out2, _ = D._fill_table(None, {}, BASE, {"rows": rows, "header_rows": 1}, ["영업이익"], ORGS, {}, None)
    assert len(out2) == 4 and all(row[0]["text"] in {x["name"] for x in ORGS} for row in out2[1:])        # 조직이 모자라 남는 행은 '데이터 없음'으로 두지 않고 뺀다


def test_negated_keyword_is_not_a_hit():
    from app.pdf_structure import data_select as D
    assert D._only_negated("일시적 이연이 아니라 이어지는 차이라서 반영했습니다.", ["이연"])
    assert D._only_negated("이연 아님, 정상 집행", ["이연"])
    assert not D._only_negated("정산이 8월로 이연되어 13억원을 8월에 반영했습니다.", ["이연"])
    assert not D._only_negated("이연이 아니라 했지만 일부는 이연됐습니다.", ["이연"])


def test_deferral_keyword_uses_synonyms_in_text(monkeypatch):
    from app.pdf_structure import data_select as D
    assert "넘어가" in D._SYNONYMS and "이월" in D._SYNONYMS
    assert not D._only_negated("OTT 정산 20억원이 6월로 넘어가 5월에는 인식하지 않았습니다.", list(D._SYNONYMS))
    assert D._only_negated("일시적 이연이 아니라 이어지는 차이라서 반영했습니다.", list(D._SYNONYMS))
