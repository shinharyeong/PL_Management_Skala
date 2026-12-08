"""차트에 적힌 글자(제목·축·범례)가 가리키는 뜻대로 값을 채우는지 검사한다. DB 대신 고정 값을 쓴다."""
import pytest

from app.pdf_structure import data_select as D

METRICS = ["매출", "영업비용", "영업이익"]
ORGS = [{"code": "A", "name": "가사업부"}, {"code": "B", "name": "나사업부"}, {"code": "C", "name": "다사업부"}]
VALS = {  # (지표, 조직) → 현재·계획. 조직이 None 이면 전사 합계
    ("revenue_won", None): (1000, 950), ("cost_won", None): (900, 880), ("op_won", None): (100, 70),
    ("op_won", "A"): (50, 30), ("op_won", "B"): (30, 40), ("op_won", "C"): (20, 0),
}


@pytest.fixture(autouse=True)
def fake_db(monkeypatch):
    monkeypatch.setattr(D, "_best_version", lambda info, y, m: "v1")
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: {"현재": VALS[(col, org)][0], "계획": VALS[(col, org)][1], "직전 월": None, "전년 동월": None, "직전 추정": None})


class Con:
    def execute(self, sql, args=()):
        class R:
            def fetchall(self_):
                return [{"st": "수락", "n": 21}, {"st": "검토 중", "n": 1}]
        return R()


INFO = {"orgs": ORGS, "months": []}
BASE = {"year": 2026, "month": 11}


def run(block, limit=8):
    return D._chart_by_meaning(Con(), INFO, BASE, block, METRICS, limit)


def test_basis_words():
    assert D._basis_of("실적") == "현재" and D._basis_of("계획") == "계획" and D._basis_of("전월 대비") == "직전 월" and D._basis_of("무엇") is None


def test_bridge_walks_from_plan_to_actual():
    r = run({"chart_type": "waterfall", "title": "영업이익 차이 브리지", "categories": ["계획", "매출 차이", "비용 영향", "실적"], "series": []})
    assert [x["name"] for x in r["rows"]] == ["계획", "매출 차이", "비용 영향", "실적"]
    assert [int(x["won"]) for x in r["rows"]] == [70, 50, -20, 100]            # 매출 +50, 비용이 20 늘어 이익 -20
    assert sum(int(x["won"]) for x in r["rows"][1:-1]) == 100 - 70


def test_metric_by_basis_groups_series():
    r = run({"chart_type": "bar", "title": "전사 매출·영업비용", "categories": ["매출", "영업비용"], "series": ["계획", "실적"]})
    assert [d["label"] for d in r["datasets"]] == ["계획", "실적"]
    assert [x["won"] for x in r["datasets"][1]["rows"]] == ["1000", "900"] and [x["won"] for x in r["datasets"][0]["rows"]] == ["950", "880"]


def test_org_difference_is_actual_minus_plan_sorted():
    r = run({"chart_type": "bar", "title": "사업부별 영업이익 차이", "categories": ["x"], "series": ["영업이익 차이"]})
    assert [(x["name"], x["won"]) for x in r["rows"]] == [("가사업부", "20"), ("다사업부", "20"), ("나사업부", "-10")]


def test_explanation_donut_counts_accepted_and_rest():
    r = run({"chart_type": "donut", "title": "Gap 소명 수락 현황", "categories": ["수락", "수락 외"], "series": []})
    assert [(x["name"], x["won"]) for x in r["rows"]] == [("수락", "21"), ("수락 외", "1")]


def test_unreadable_chart_falls_back():
    assert run({"chart_type": "bar", "title": "기타", "categories": ["a"], "series": []}) is None


def test_explicit_two_point_compare_overrides_text_guessing_for_arbitrary_months(monkeypatch):
    """3단계에서 자료 A=2026년 11월 실적, B=2026년 4월 실적처럼 임의 두 시점을 직접 고르면, 제목·범례 글자 추측 대신 그 두 시점을 그대로 쓴다."""
    vals = {("op_won", 2026, 11, "ACTUAL"): 32, ("op_won", 2026, 4, "ACTUAL"): 18,
            ("revenue_won", 2026, 11, "ACTUAL"): 100, ("revenue_won", 2026, 4, "ACTUAL"): 80,
            ("cost_won", 2026, 11, "ACTUAL"): 68, ("cost_won", 2026, 4, "ACTUAL"): 62}
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: vals.get((col, y, m, scenario)))
    block = {"chart_type": "bar", "title": "영업이익 두 시점 비교", "categories": ["비교 시점", "기준 시점"], "series": [],
             "compare": {"a": {"year": 2026, "month": 11, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 4, "scenario": "ACTUAL"}}}
    r = run(block)
    assert [x["name"] for x in r["rows"]] == ["2026년 11월", "2026년 4월"]
    assert [x["won"] for x in r["rows"]] == ["32", "18"]
    assert r["missing"] is False


def test_explicit_two_point_compare_decomposes_a_waterfall_into_real_contribution_steps(monkeypatch):
    vals = {("op_won", 2026, 11, "ACTUAL"): 32, ("op_won", 2026, 4, "ACTUAL"): 18,
            ("revenue_won", 2026, 11, "ACTUAL"): 100, ("revenue_won", 2026, 4, "ACTUAL"): 80,
            ("cost_won", 2026, 11, "ACTUAL"): 68, ("cost_won", 2026, 4, "ACTUAL"): 62}
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: vals.get((col, y, m, scenario)))
    block = {"chart_type": "waterfall", "title": "영업이익 비교 워터폴", "categories": ["4월", "매출", "영업비용", "11월"], "series": [],
             "compare": {"a": {"year": 2026, "month": 4, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 11, "scenario": "ACTUAL"}}}
    r = run(block)
    assert [x["name"] for x in r["rows"]] == ["2026년 4월", "매출", "영업비용", "2026년 11월"]
    assert [int(x["won"]) for x in r["rows"]] == [18, 20, -6, 32]      # 매출 +20(100-80), 비용 +6 늘어 이익 -6, 18+20-6=32
    assert r["missing"] is False


def test_two_year_monthly_trend_fills_both_series_by_year_not_by_plan_actual(monkeypatch):
    """'2026년 실적 / 2025년 실적' 범례의 월별 선그래프: 계획/실적이 아니라 '어느 연도'로 두 계열을 나눠 채운다."""
    vals = {(2026, 1): 18, (2026, 2): 19, (2025, 1): 17, (2025, 2): 19}
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: vals.get((y, m)))
    r = run({"chart_type": "line", "title": "월별 영업이익 전년 동월 비교", "categories": ["1월", "2월"], "series": ["2026년 실적", "2025년 실적"]})
    assert [d["label"] for d in r["datasets"]] == ["2026년 실적", "2025년 실적"]
    assert [x["won"] for x in r["datasets"][0]["rows"]][:2] == ["18", "19"]          # 월은 기준 월(11월)까지 이어지고 값이 없는 달은 비워 둔다
    assert [x["won"] for x in r["datasets"][1]["rows"]][:2] == ["17", "19"]
    assert len(r["datasets"][0]["rows"]) == 11 and r["datasets"][0]["rows"][5]["won"] is None
    assert r["missing"] is False


def test_monthly_trend_follows_the_report_base_month(monkeypatch):
    """기준 월을 9월로 바꾸면 두 해 모두 1~9월까지만, 범례의 연도도 기준 해와 그 전해로 바뀐다."""
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: y * 100 + m)
    r = D._chart_by_meaning(Con(), INFO, {"year": 2026, "month": 9}, {"chart_type": "line", "title": "월별 영업이익 추이", "categories": [f"{i}월" for i in range(1, 12)], "series": ["2026년 실적", "2025년 실적"]}, METRICS, 10)
    assert [d["label"] for d in r["datasets"]] == ["2026년 실적", "2025년 실적"]
    assert [len(d["rows"]) for d in r["datasets"]] == [9, 9]
    assert r["datasets"][1]["rows"][8]["name"] == "9월" and r["datasets"][1]["rows"][8]["won"] == str(2025 * 100 + 9)


def test_monthly_trend_uses_the_users_a_and_b_ranges_and_keeps_legends_distinct(monkeypatch):
    """자료 A=2026년 11월 실적, B=2026년 4월 실적: 같은 해라도 A는 1~11월, B는 1~4월 두 계열이고 범례가 겹치지 않는다."""
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: 10 + m)
    block = {"chart_type": "line", "title": "월별 영업이익 추이", "categories": [f"{i}월" for i in range(1, 12)], "series": ["2026년 실적", "2025년 실적"],
             "compare": {"a": {"year": 2026, "month": 11, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 4, "scenario": "ACTUAL"}}}
    r = D._chart_by_meaning(Con(), INFO, BASE, block, METRICS, 10)
    assert [d["label"] for d in r["datasets"]] == ["2026년 실적 (1~11월)", "2026년 실적 (1~4월)"]
    assert [x["won"] for x in r["datasets"][0]["rows"]] == [str(10 + m) for m in range(1, 12)]
    assert [x["won"] for x in r["datasets"][1]["rows"]] == [str(10 + m) for m in range(1, 5)] + [None] * 7


def test_two_year_trend_with_no_data_is_missing_not_crash(monkeypatch):
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: None)
    r = run({"chart_type": "line", "title": "월별 영업이익 전년 동월 비교", "categories": ["1월", "2월"], "series": ["2026년 실적", "2025년 실적"]})
    assert r["missing"] is True


# ---- 조직 선택·두 시점 비교·단계 이름이 남은 막대 (12/7 오전 QA 재현)
def _scoped(codes):
    return D.SCOPE_ORGS.set(codes)


def test_gap_bar_keeps_every_selected_org_and_uses_actual_minus_plan():
    tok = _scoped(["A", "B", "C"])
    try:
        out = run({"title": "영업이익 Gap 상위 사업부 (억원)", "chart_type": "bar", "categories": ["가", "나", "다"]})
    finally:
        D.SCOPE_ORGS.reset(tok)
    assert [r["name"] for r in out["rows"]] == ["가사업부", "다사업부", "나사업부"] or len(out["rows"]) == 3     # 고른 3곳이 모두 범주로 남는다
    assert {r["name"]: r["won"] for r in out["rows"]} == {"가사업부": "20", "나사업부": "-10", "다사업부": "20"}   # 실적−계획


def test_selected_org_without_data_stays_as_a_category_with_no_data(monkeypatch):
    real = D._bases
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: {"현재": None, "계획": None, "직전 월": None, "전년 동월": None, "직전 추정": None} if org == "C" else real(con, info, y, m, col, org))
    tok = _scoped(["A", "C"])
    try:
        out = run({"title": "영업이익 Gap 상위 사업부", "chart_type": "bar"})
    finally:
        D.SCOPE_ORGS.reset(tok)
    names = {r["name"]: r for r in out["rows"]}
    assert set(names) == {"가사업부", "다사업부"} and names["다사업부"]["text"] == "데이터 없음" and names["다사업부"]["won"] is None   # 조용히 빼거나 0으로 채우지 않는다


def test_waterfall_step_names_are_not_used_as_categories_when_the_chart_became_a_bar():
    out = run({"title": "11월 영업이익 변동 요인", "chart_type": "bar", "categories": ["전년 동월 실적", "매출 효과", "비용 효과", "당월 실적"]})
    assert {r["name"] for r in out["rows"]} == {"가사업부", "나사업부", "다사업부"}                                   # 조직별 막대. 단계 이름은 남지 않는다
    assert {r["name"]: r["won"] for r in out["rows"]} == {"가사업부": "50", "나사업부": "30", "다사업부": "20"}           # 제목에 '차이'가 없으면 실적 값


def test_two_point_compare_by_org_has_orgs_on_the_x_axis_and_two_series(monkeypatch):
    monkeypatch.setattr(D, "_best_version", lambda info, y, m: "provisional-x" if (y, m) == (2026, 11) else "master-x")
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, sc, col, org=None: None if (y, m, org) == (2026, 11, "C") else {"A": 50, "B": 30, "C": 20, None: 100}[org] + (5 if y == 2026 else 0))
    tok = _scoped(["A", "C"])
    try:
        out = run({"title": "월별 영업이익 추이", "chart_type": "line", "metric": None,
                   "compare": {"a": {"year": 2025, "month": 11, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 11, "scenario": "ACTUAL"}}})
    finally:
        D.SCOPE_ORGS.reset(tok)
    assert [d["label"] for d in out["datasets"]] == ["2025년 11월", "2026년 11월 잠정"]                                # 계열 둘 · 잠정 표기
    assert [r["name"] for r in out["datasets"][0]["rows"]] == ["가사업부", "다사업부"]                               # x축은 고른 조직
    assert out["datasets"][1]["rows"][1]["won"] is None and "다사업부" in out["note"]                                # 값이 없는 조직은 남기고 알린다


def test_company_wide_compare_refuses_when_one_side_covers_fewer_orgs(monkeypatch):
    monkeypatch.setattr(D, "_best_version", lambda info, y, m: "provisional-x" if (y, m) == (2026, 11) else "master-x")
    monkeypatch.setattr(D, "_org_cover", lambda con, version, y, m, sc: {"A"} if str(version).startswith("prov") else {"A", "B", "C"})
    out = run({"title": "월별 영업이익 추이", "chart_type": "line",
               "compare": {"a": {"year": 2025, "month": 11, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 11, "scenario": "ACTUAL"}}})
    assert out["missing"] and "전사 데이터 없음" in out["note"] and "잠정" in out["note"]                              # 10곳 합계와 일부 조직 합계로 전사 증감을 만들지 않는다


def test_identical_two_point_compare_means_one_chosen_month_not_the_report_month(monkeypatch):
    seen = {}
    real = D._bases
    monkeypatch.setattr(D, "_bases", lambda con, info, y, m, col, org: (seen.setdefault("month", (y, m)), real(con, info, y, m, col, org))[1])
    one = {"year": 2025, "month": 12, "scenario": "ACTUAL"}
    out = run({"title": "11월 영업이익 변동 요인", "chart_type": "bar", "categories": ["전년 동월 실적", "매출 효과", "비용 효과", "당월 실적"], "compare": {"a": one, "b": dict(one)}})
    assert seen["month"] == (2025, 12)                                                                  # 보고서 공통 월(2026.11)이 아니라 블록이 고른 12월
    assert {r["name"] for r in out["rows"]} == {"가사업부", "나사업부", "다사업부"}                           # 단계 이름이 아니라 조직별 막대


def test_two_point_waterfall_with_several_chosen_orgs_sums_the_same_org_set_on_both_sides(monkeypatch):
    """잠정 달처럼 일부 조직만 있는 달과 비교할 때는 공통 조직을 골라 두 시점 모두 같은 조직 집합의 합으로 단계를 계산한다."""
    data = {("A", 11): {"revenue_won": 100, "cost_won": 60, "op_won": 40}, ("B", 11): {"revenue_won": 50, "cost_won": 30, "op_won": 20},
            ("A", 4): {"revenue_won": 80, "cost_won": 50, "op_won": 30}, ("B", 4): {"revenue_won": 40, "cost_won": 25, "op_won": 15}}
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: data.get((org, m), {}).get(col))
    tok = D.SCOPE_ORGS.set(["A", "B"])
    try:
        r = run({"chart_type": "waterfall", "title": "영업이익 비교", "categories": ["4월", "매출", "영업비용", "11월"], "series": [],
                 "compare": {"a": {"year": 2026, "month": 4, "scenario": "ACTUAL"}, "b": {"year": 2026, "month": 11, "scenario": "ACTUAL"}}})
    finally:
        D.SCOPE_ORGS.reset(tok)
    assert [int(x["won"]) for x in r["rows"]] == [45, 30, -15, 60]                    # 45 + 30 − 15 = 60
    assert "2개 조직" in r["note"]
