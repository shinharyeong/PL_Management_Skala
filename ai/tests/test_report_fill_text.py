"""보고서 문장·제목·카드 채우기: 원래 월 표기 감지·변경, 방향 말 부호, 조직 수·Gap 건수, {수치} 누출 방지. DB 대신 고정 값을 쓴다."""
import pytest

from app.pdf_structure import data_select as D

BASE = {"year": 2026, "month": 10}


def test_item_specific_revenue_is_not_replaced_with_company_revenue():
    text = "제휴상품 매출 / 11월 당월. 계획 {수치} 원 | 실적 {수치} 원. Gap {수치} 원"
    out, missing = D._fill_text(None, {}, BASE, text, ["매출"], {}, [])
    assert missing and out.count("[값]") == 3
    assert "1559" not in out


def test_named_org_without_matching_scope_is_not_company_total():
    out, missing = D._fill_text(None, {}, BASE, "미디어사업부 매출 {수치}", ["매출"], {},
                                [{"code": "F12", "name": "미디어사업부"}])
    assert missing and out == "미디어사업부 매출 [값]"


def test_named_org_with_explicit_matching_scope_can_be_filled(monkeypatch):
    scopes = []
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: scopes.append(org) or {"현재": 100_000_000})
    token = D.SCOPE_ORG.set("F12")
    try:
        out, missing = D._fill_text(None, {}, BASE, "미디어사업부 매출 {수치}", ["매출"], {},
                                    [{"code": "F12", "name": "미디어사업부"}])
        assert not missing and "[값]" not in out and scopes == ["F12"]
    finally:
        D.SCOPE_ORG.reset(token)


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
    assert "241.0억 감소" in text2                                                                          # 차이 −241: 실제로 감소가 맞으므로 '감소'가 그대로 유지(증가로 안 바뀜)
    neg, _ = D._fill_sentence(None, {}, BASE, "영업이익 {수치} · 전월 대비 {수치} 상회", ["영업이익"])
    assert "241.0억 하회" in neg and "상회" not in neg                                                       # 차이 −241: '상회'가 '하회'로
    up, _ = D._fill_sentence(None, {}, BASE, "영업이익 {수치} · 전월 대비 {수치} 증가", ["영업이익"])
    assert "241.0억 감소" in up and "증가" not in up                                                         # 차이 −241인데 '증가'라고 적혀 있으면 실제 부호에 맞게 '감소'로 바꾼다(QA에서 재현된 역할 혼동 방지)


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
    b = {"rows": _table("사업부1", "사업부2", "사업부9"), "header_rows": 1, "_gset": {"groups": [{"scenario": "ACTUAL", "basis_label": "계획 대비", "cards": []}]}}      # 판정 열은 gap 뷰를 근거로 한다(Gap 없음 → 'Gap 기준 미만')
    out, missing = D._fill_table(None, {}, BASE, b, ["영업이익"], ORGS, {}, None)
    assert [row[0]["text"] for row in out[1:]] == ["MNO사업부", "미디어사업부", "B2B사업부"]
    assert out[1][1]["text"] == "F10-값" and not missing
    assert "사업부1" in b["_org_note"] and "3곳" in b["_org_note"]
    rows = _table("사업부1", "사업부2", "사업부3", "사업부4")
    out2, _ = D._fill_table(None, {}, BASE, {"rows": rows, "header_rows": 1}, ["영업이익"], ORGS, {}, None)
    assert len(out2) == 4 and all(row[0]["text"] in {x["name"] for x in ORGS} for row in out2[1:])        # 조직이 모자라 남는 행은 '데이터 없음'으로 두지 않고 뺀다


def test_unresolved_rows_cause_column_never_echoes_the_original_pdf_example_text(monkeypatch):
    """QA 재현: 조직이 안 풀린(resolved=False) 행의 '주요 원인' 칸은, PDF에 적혀 있던 예시 문구를 그대로 보여주지 않고 '—'로 둔다."""
    monkeypatch.setattr(D, "_calc", lambda con, info, base, cache, col, metric, org: ("1.0", False, 100))
    head = [{"type": "text", "text": "사업부"}, {"type": "text", "text": "영업이익"}, {"type": "text", "text": "주요 원인"}]
    rows = [head,
            [{"type": "text", "text": "MNO사업부"}, {"type": "number"}, {"type": "number"}],
            [{"type": "text", "text": "전사 합계 예시"}, {"type": "number"}, {"type": "text", "text": "여기에 소명 요약 예시를 적습니다"}]]
    b = {"rows": rows, "header_rows": 1}
    out, _ = D._fill_table(None, {}, BASE, b, ["영업이익"], ORGS, {"F10": "진짜 승인된 사유"}, None)
    assert out[1][2]["text"] == "진짜 승인된 사유"                                 # 풀린 조직은 실제 원인
    assert out[2][2]["text"] == "—" and out[2][2]["missing"] is True              # 안 풀린 행은 PDF 예시 문구가 새지 않는다
    assert "여기에 소명 요약 예시를 적습니다" not in [c["text"] for r in out for c in r]


def test_scope_orgs_wider_than_the_original_pdf_rows_expands_the_table_instead_of_capping_it(monkeypatch):
    """3단계에서 원본(2행)보다 많은 조직을 범위로 고르면, 원본 행 수로 자르지 않고 그만큼 행을 늘려 보여준다."""
    monkeypatch.setattr(D, "_calc", lambda con, info, base, cache, col, metric, org: (f"{org}-값", False, 100))
    b = {"rows": _table("사업부1", "사업부2"), "header_rows": 1, "_gset": {"groups": [{"scenario": "ACTUAL", "basis_label": "계획 대비", "cards": []}]}}
    scoped = D.SCOPE_ORGS.set(["F10", "F12", "F13"])                         # 원본은 2행인데 조직 3개를 범위로 골랐다
    try:
        out, missing = D._fill_table(None, {}, BASE, b, ["영업이익"], ORGS, {}, None)
    finally:
        D.SCOPE_ORGS.reset(scoped)
    assert [row[0]["text"] for row in out[1:]] == ["MNO사업부", "미디어사업부", "B2B사업부"]       # 3행으로 늘어남(2행으로 안 잘림)
    assert out[3][1]["text"] == "F13-값" and not missing
    assert "3개 조직" in b["_org_note"]


def test_headline_with_a_single_slot_after_the_compare_word_fills_the_difference_not_the_current_value(monkeypatch):
    """QA 재현: '전년 동월 대비 {수치} 증가'처럼 비교 말이 자리보다 앞에 오고 자리가 하나뿐이면, 그 자리는 현재값이 아니라
    현재−전년동월의 차이여야 한다. 640.6억→−613.4억(실제로는 감소)이면 차이는 −1,254.0억이고 '증가'는 '감소'로 바뀌어야 한다."""
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: {"현재": -61_340_000_000, "계획": None, "직전 월": None, "전년 동월": 64_060_000_000, "직전 추정": None})
    text, missing = D._fill_sentence(None, {}, BASE, "11월 영업이익, 전년 동월 대비 {수치} 증가", ["영업이익"])
    assert not missing
    assert "1,254.0억 감소" in text                      # 올바른 차이와, 실제 부호에 맞춘 방향 말
    assert "613.4" not in text                           # 현재값이 증감 자리에 새지 않는다
    assert "증가" not in text


def test_a_basis_word_without_compare_asks_for_that_years_own_value_not_a_difference(monkeypatch):
    """QA 재현: '전년 11월 {수치}원 → 올해 11월 {수치}원'처럼 '대비'가 없는 기준 말은 그 시점 자신의 값이지, 현재와의 차이가 아니다."""
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: {"현재": -61_340_000_000, "계획": None, "직전 월": None, "전년 동월": 64_060_000_000, "직전 추정": None})
    text, missing = D._fill_sentence(None, {}, BASE, "영업이익 전년 11월 {수치}원 → 올해 11월 {수치}원", ["영업이익"])
    assert not missing
    assert "640.6억" in text and "613.4억" in text        # 두 값 모두 각자의 절대값(전년 실적·올해 실적)이지 차이가 아니다


def test_bridge_explanation_sentence_reuses_the_chart_values_instead_of_recomputing():
    """QA 재현: '전년 11월 {수치}원 + 매출 효과 {수치}원 - 비용 효과 {수치}원 = 올해 11월 {수치}원' 같은 설명 문장은
    바로 위 워터폴 차트가 이미 계산한 시작·기여·끝 값을 그대로 쓴다(따로 계산해 다른 숫자가 나오지 않는다)."""
    chart_rows = [{"name": "전년 동월", "won": "66221870000", "text": "662.2", "type": "total"},
                  {"name": "매출", "won": "14269124000", "text": "+142.7", "type": "delta"},
                  {"name": "영업비용", "won": "-542750000", "text": "△5.4", "type": "delta"},
                  {"name": "실적", "won": "79948244000", "text": "799.5", "type": "total"}]
    text, missing = D._fill_bridge_text("전년 11월 {수치}원 + 매출 효과 {수치}원 - 비용 효과 {수치}원 = 올해 11월 {수치}원", chart_rows)
    assert not missing
    assert text == "전년 11월 662.2억원 + 매출 효과 +142.7억원 - 비용 효과 △5.4억원 = 올해 11월 799.5억원"


def test_bridge_explanation_without_a_preceding_chart_or_with_mismatched_slot_count_falls_back():
    assert D._fill_bridge_text("전년 11월 {수치}원 + 매출 효과 {수치}원", None) is None
    assert D._fill_bridge_text("전년 11월 {수치}원 + 매출 효과 {수치}원", [{"won": "1", "type": "total"}]) is None  # 자리 수 안 맞음
    assert D._fill_bridge_text("영업이익은 {수치}입니다", [{"won": "1", "type": "total"}]) is None               # '효과' 글자가 없으면 브리지 문장이 아니다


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


# ---- 명시 조직 선택이 표의 행을 정한다 (12/7 오전 QA 재현)
_ORGS5 = [{"code": c, "name": n} for c, n in (("F10", "MNO사업부"), ("F12", "미디어사업부"), ("F13", "B2B사업부"), ("F16", "엔터프라이즈사업부"), ("F20", "플랫폼사업부"), ("F25", "AI사업부"), ("F37", "마케팅부문"))]


def _t(*labels):
    txt = lambda t: {"type": "text", "text": t}
    num = lambda: {"type": "number"}
    return [[txt("조직"), txt("계획"), txt("실적"), txt("Gap"), txt("주요 원인")]] + [[txt(label), num(), num(), num(), txt("예시 원인")] for label in labels]


_PDF_ROWS = ("사업부1 (F10)", "사업부17 (F37)", "사업부15 (F66)", "사업부9 (F25)", "사업부10 (F43)", "사업부2 (F12)")        # 데이터1 원본: 괄호 안 코드가 실제 다른 조직 코드와 우연히 같다


def _fill(selected, monkeypatch, rank=False, gap=None):
    monkeypatch.setattr(D, "_calc", lambda con, info, base, cache, col, metric, org: (f"{org}-값", False, 100))
    if gap:
        monkeypatch.setattr(D, "_gap_of", lambda con, info, base, code: gap.get(code))
    b = {"rows": _t(*_PDF_ROWS), "header_rows": 1, "_rank": rank, "_scope_requested": len(selected)}
    tok = D.SCOPE_ORGS.set(list(selected))
    try:
        out, missing = D._fill_table(None, {}, BASE, b, ["영업이익"], _ORGS5, {}, None)
    finally:
        D.SCOPE_ORGS.reset(tok)
    return out, missing, b


def test_selected_five_orgs_each_appear_once_even_when_pdf_codes_collide_with_real_orgs(monkeypatch):
    out, _, b = _fill(["F12", "F13", "F16", "F20", "F25"], monkeypatch)
    names = [r[0]["text"] for r in out[1:]]
    assert names == ["미디어사업부", "B2B사업부", "엔터프라이즈사업부", "플랫폼사업부", "AI사업부"]            # 고른 5곳이 한 번씩. PDF의 '(F25)'·'(F10)'은 조직을 정하지 않는다
    assert all("사업부1" not in n and "F66" not in n for n in names)
    assert [r[1]["text"] for r in out[1:]] == ["F12-값", "F13-값", "F16-값", "F20-값", "F25-값"] and "5개 조직" in b["_org_note"]


def test_ranking_table_orders_the_selected_orgs_by_absolute_gap_and_keeps_missing_ones(monkeypatch):
    gap = {"F12": 16_000_000_000, "F13": 7_000_000_000, "F16": 179_000_000_000, "F20": 60_000_000_000, "F25": None}
    out, _, _ = _fill(["F12", "F13", "F16", "F20", "F25"], monkeypatch, rank=True, gap=gap)
    assert [r[0]["text"] for r in out[1:]] == ["엔터프라이즈사업부", "플랫폼사업부", "미디어사업부", "B2B사업부", "AI사업부"]   # 고른 집합 안에서 |Gap| 큰 순, 값 없는 조직은 맨 뒤에 남긴다


def test_unknown_selected_codes_are_reported_not_silently_dropped(monkeypatch):
    monkeypatch.setattr(D, "_calc", lambda con, info, base, cache, col, metric, org: ("v", False, 1))
    b = {"rows": _t(*_PDF_ROWS), "header_rows": 1, "_scope_requested": 3}
    tok = D.SCOPE_ORGS.set(["F12", "F13"])                                                                  # 화면이 고른 3곳 중 1곳은 조회 DB 에 없는 코드
    try:
        D._fill_table(None, {}, BASE, b, ["영업이익"], _ORGS5, {}, None)
    finally:
        D.SCOPE_ORGS.reset(tok)
    assert "3곳 중 1곳" in b["_org_note"]


def test_verdict_text_links_gap_evidence_and_separates_missing_from_below_threshold():
    gset = {"groups": [{"scenario": "ACTUAL", "basis_label": "계획 대비", "cards": [{"org_code": "F10", "explained": True}, {"org_code": "F12", "explained": False}]}]}
    assert D._verdict_text(gset, "F10") == ("계획 대비 Gap · 소명 수락", False)
    assert D._verdict_text(gset, "F12") == ("계획 대비 Gap · 소명 검토 중", False)
    assert D._verdict_text(gset, "F13") == ("Gap 기준 미만", False)                        # 값은 있는데 gap 뷰에 올라오지 않은 조직
    assert D._verdict_text(gset, "F13", has_data=False) == ("데이터 없음", True)             # 계획·실적 결측은 별도
    assert D._verdict_text({"groups": []}, "F10") == ("판정 근거 없음", True)               # gap 뷰 자체가 없으면 근거 없음(인쇄된 예시 문구를 쓰지 않는다)
    assert D._classify("판정", False, False) == {"t": "verdict"}


def test_explanation_list_follows_its_own_org_scope_and_defaults_to_the_whole_month():
    gset = {"groups": [{"basis_label": "계획 대비", "cards": [
        {"org_code": "F10", "org_name": "MNO사업부", "diff_won": -21 * 10**8, "summary": "요금제", "explained": True},
        {"org_code": "F12", "org_name": "미디어사업부", "diff_won": 13 * 10**8, "summary": "OTT", "explained": True},
        {"org_code": "F25", "org_name": "AI사업부", "diff_won": -7 * 10**8, "summary": "전환율", "explained": True}]}]}
    rows, _ = D._explist(gset)
    assert [r[0]["text"] for r in rows[1:]] == ["MNO사업부", "미디어사업부", "AI사업부"]                   # 범위를 안 고르면 전체
    tok = D.SCOPE_ORGS.set(["F25", "F12"])
    try:
        rows, missing = D._explist(gset)
        none_rows, none_missing = D._explist({**gset, "groups": [{**gset["groups"][0], "cards": [gset["groups"][0]["cards"][0]]}]})
    finally:
        D.SCOPE_ORGS.reset(tok)
    assert [r[0]["text"] for r in rows[1:]] == ["미디어사업부", "AI사업부"] and not missing                      # 고른 조직의 Gap·소명만
    assert len(none_rows) == 1 and none_missing                                                           # 고른 조직에 Gap 이 없으면 빈 목록 + 데이터 없음(다른 조직으로 채우지 않는다)
