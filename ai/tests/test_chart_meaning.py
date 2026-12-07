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
    block = {"chart_type": "bar", "title": "월별 영업이익 전년 동월 비교", "categories": ["1월", "2월"], "series": ["2026년 실적", "2025년 실적"],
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
    assert [x["won"] for x in r["datasets"][0]["rows"]] == ["18", "19"]
    assert [x["won"] for x in r["datasets"][1]["rows"]] == ["17", "19"]
    assert r["missing"] is False


def test_two_year_trend_with_no_data_is_missing_not_crash(monkeypatch):
    monkeypatch.setattr(D, "_val", lambda con, version, y, m, scenario, col, org=None: None)
    r = run({"chart_type": "line", "title": "월별 영업이익 전년 동월 비교", "categories": ["1월", "2월"], "series": ["2026년 실적", "2025년 실적"]})
    assert r["missing"] is True
