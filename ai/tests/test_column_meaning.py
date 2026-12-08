"""규칙이 못 읽은 열 머리만 AI 에게 의미를 묻는다(하이브리드). 키 없음·실패·범위 밖 답은 지금 동작(unknown)과 같다."""
from app.pdf_structure import column_meaning as CM
from app.pdf_structure import data_select as DS


def _rows(head):
    t = lambda s: {"type": "text", "text": s}
    n = lambda v: {"type": "number", "value": v}
    return [[t("조직")] + [t(h) for h in head], [t("MNO사업부"), n(1), n(2)]]


def _fresh(monkeypatch, answer):
    CM._CACHE.clear()
    monkeypatch.setattr(CM, "ask_labels", lambda heads, settings=None: {h: dict(CM.LABELS[answer[h]]) for h in heads if h in answer})


def test_rule_unknown_header_gets_ai_meaning(monkeypatch):
    _fresh(monkeypatch, {"예상 대비 편차": "plan_gap"})
    cols = DS.derive_spec(_rows(["실적", "예상 대비 편차"]), 1, ["영업이익"], [])["cols"]
    assert cols[0]["t"] == "current"                                   # 규칙이 읽은 열은 AI 를 안 거친다
    assert cols[1] == {"t": "cmp", "name": "계획", "ai": True}


def test_without_ai_the_rule_guess_stays(monkeypatch):
    _fresh(monkeypatch, {})
    cols = DS.derive_spec(_rows(["실적", "예상 대비 편차"]), 1, ["영업이익"], [])["cols"]
    assert cols[1]["t"] == "current"      # AI 가 없으면 규칙 추정(실적) 그대로


def test_ask_labels_drops_answers_outside_the_label_set(monkeypatch):
    CM._CACHE.clear()

    class R:
        data = {"labels": {"A": "plan_gap", "B": "아무말", "C": "none"}}
    monkeypatch.setattr("app.services.llm.ask_json", lambda *a, **k: R())

    class S:
        openai_api_key = "k"
    got = CM.ask_labels(["A", "B", "C"], S())
    assert set(got) == {"A"} and got["A"]["t"] == "cmp"


def test_no_key_means_no_call_and_nothing_cached(monkeypatch):
    CM._CACHE.clear()

    class S:
        openai_api_key = ""
    assert CM.ask_labels(["A"], S()) == {} and not CM._CACHE
