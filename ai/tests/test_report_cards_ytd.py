"""데이터4형 카드·설명: 기준 월에 맞춰 카드 이름이 바뀌고, 비교 표기만 있는 카드와 '1~N월 누계' 카드·설명 문장이 대표 지표로 채워진다."""
from decimal import Decimal

import pytest

from app.pdf_structure import data_select as D

METRICS = ["매출", "영업비용", "영업이익"]
ALL = {"A", "B"}


@pytest.fixture(autouse=True)
def fake(monkeypatch):
    monkeypatch.setattr(D, "_best_version", lambda info, y, m: f"v{y}-{m}")
    monkeypatch.setattr(D, "_val", lambda con, ver, y, m, sc, col, org=None: Decimal(100 * (y - 2024) + m) * Decimal(10) ** 8)          # 2025년 m월=100+m, 2026년 m월=200+m (억)
    monkeypatch.setattr(D, "_org_cover", lambda con, ver, y, m, sc: ALL)
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: {"현재": Decimal(200 + m) * Decimal(10) ** 8, "전년 동월": Decimal(100 + m) * Decimal(10) ** 8, "계획": None, "직전 월": None, "직전 추정": None})
    tok = D.CARD_METRIC.set("영업이익")
    yield
    D.CARD_METRIC.reset(tok)


def test_card_names_follow_the_report_month():
    assert D._retime_card_label("11월 영업이익", {"year": 2026, "month": 9}) == "9월 영업이익"
    assert D._retime_card_label("1~11월 누계", {"year": 2026, "month": 9}) == "1~9월 누계"
    assert D._retime_card_label("전년 동월 대비", {"year": 2026, "month": 9}) == "전년 동월 대비"


def test_compare_only_card_uses_the_reports_headline_metric_with_diff_and_rate():
    cards, missing = D._numbercards(None, {}, {"year": 2026, "month": 9}, [{"label": "전년 동월 대비", "delta_label": "증가율"}], METRICS)
    assert missing is False and cards[0]["value"] == "+100.0"                    # 209 − 109
    assert cards[0]["delta"] == "증가율 +91.7%"                                  # 분모는 비교 대상(전년 동월 109)


def test_ytd_card_and_sentence_sum_january_to_the_report_month_for_both_years():
    cards, missing = D._numbercards(None, {}, {"year": 2026, "month": 3}, [{"label": "1~11월 누계", "delta_label": "전년 대비"}], METRICS)
    cur, prev = sum(200 + m for m in (1, 2, 3)), sum(100 + m for m in (1, 2, 3))      # 606, 306
    assert cards[0]["label"] == "1~3월 누계" and cards[0]["won"] == str(cur * 10 ** 8)
    assert cards[0]["delta"].startswith(f"전년 대비 +{cur - prev}")
    text, empty = D._fill_ytd_sentence(None, {}, {"year": 2026, "month": 3}, "누계 영업이익 {수치}원 → {수치}원 | 전년 대비 {수치}원 ({수치}%)")
    assert empty is False and text == "누계 영업이익 306.0억원 → 606.0억원 | 전년 대비 +300.0억원 (+98.0%)"


def test_ytd_is_not_computed_when_some_months_have_only_part_of_the_orgs(monkeypatch):
    monkeypatch.setattr(D, "_org_cover", lambda con, ver, y, m, sc: {"A"} if (y, m) == (2026, 3) else ALL)
    cards, missing = D._numbercards(None, {}, {"year": 2026, "month": 3}, [{"label": "1~11월 누계", "delta_label": "전년 대비"}], METRICS)
    assert missing is True and cards[0]["value"] is None


def test_year_label_prefers_the_comparison_word_over_actual():
    assert D._basis_of("전년 동월 실적") == "전년 동월" and D._basis_of("당월 실적") == "현재" and D._basis_of("실적") == "현재" and D._basis_of("계획") == "계획"


def test_ytd_sentence_adds_the_percent_sign_once():
    text, _ = D._fill_ytd_sentence(None, {}, {"year": 2026, "month": 3}, "누계 영업이익 {수치}원 → {수치}원 | 전년 대비 {수치}원 ({수치})")
    assert text.endswith("(+98.0%)")


def test_explicit_waterfall_maps_cost_effect_to_operating_cost(monkeypatch):
    vals = {("op_won", 4): 45, ("op_won", 11): 60, ("revenue_won", 4): 120, ("revenue_won", 11): 150, ("cost_won", 4): 75, ("cost_won", 11): 90}
    monkeypatch.setattr(D, "_val", lambda con, ver, y, m, sc, col, org=None: vals.get((col, m)))

    class Con:
        pass
    block = {"chart_type": "waterfall", "title": "11월 영업이익 변동 요인", "categories": ["전년 동월 실적", "매출 효과", "비용 효과", "당월 실적"], "series": [],
             "compare": {"a": {"year": 2026, "month": 4, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 11, "scenario": "ACTUAL"}}}
    r = D._chart_by_meaning(Con(), {"orgs": [], "months": []}, {"year": 2026, "month": 11}, block, ["매출", "영업비용", "영업이익"], 10)
    assert [int(x["won"]) for x in r["rows"]] == [45, 30, -15, 60]


def test_bridge_sentence_finds_the_chart_above_it_by_position_even_when_reading_order_is_off():
    rows = [{"name": "전년 동월 실적", "won": "13283000000"}, {"name": "매출 효과", "won": "4577000000", "type": "delta"}, {"name": "비용 효과", "won": "-3231000000", "type": "delta"}, {"name": "당월 실적", "won": "14629000000"}]
    blocks = [{"id": "c1", "kind": "chart", "page": 1, "bbox": [40, 500, 555, 738]}, {"id": "c0", "kind": "chart", "page": 1, "bbox": [40, 220, 555, 480]}]
    sentence = {"id": "t", "kind": "paragraph", "page": 1, "bbox": [65, 753, 292, 763]}
    assert D._chart_rows_above(sentence, blocks, {"c1": rows, "c0": [{"name": "x"}]}) is rows                      # 더 가까운 아래쪽 차트
    assert D._chart_rows_above({**sentence, "bbox": [65, 484, 300, 494]}, blocks, {"c1": rows, "c0": [{"name": "x"}]}) == [{"name": "x"}]
    assert D._chart_rows_above({**sentence, "bbox": None}, blocks, {"c1": rows}) is None
