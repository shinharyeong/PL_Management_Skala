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
