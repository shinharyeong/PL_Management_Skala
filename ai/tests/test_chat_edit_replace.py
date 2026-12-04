from app.pdf_structure import chat_edit as C


def _res(status, message, **kw):
    return {"status": status, "message": message, **kw}


BLOCKS = [{"id": "b1", "kind": "title", "label": "보고서"}, {"id": "b2", "kind": "table", "label": "사업부별 영업이익 계획 대비"},
          {"id": "b3", "kind": "chart", "label": "영업이익 Gap", "chart_type": "bar"}]


def test_replace_block_becomes_add_then_remove_in_the_same_place():
    r = C._plan_edits([{"op": "replace_block", "target": {"id": "b2"}, "kind": "chart", "metric": "영업이익", "chart_type": "waterfall", "title": "영업이익 워터폴"}],
                      BLOCKS, ["매출", "영업비용", "영업이익"], _res, "표를 워터폴 차트로 바꿔줘", [])
    assert r["status"] == "edit"
    assert [p["op"] for p in r["plan"]] == ["add_block", "remove_block"]
    assert r["plan"][0]["after"] == "b2" and r["plan"][0]["spec"]["chart_type"] == "waterfall" and r["plan"][0]["spec"]["title"] == "영업이익 워터폴"
    assert r["plan"][1]["ids"] == ["b2"]


def test_replace_block_without_a_findable_target_asks_instead_of_refusing():
    r = C._plan_edits([{"op": "replace_block", "target": {"id": "zz"}, "kind": "chart", "metric": "영업이익"}], BLOCKS, ["영업이익"], _res, "바꿔줘", [])
    assert r["status"] == "clarify"


def test_history_keeps_recent_turns_and_resets():
    C.reset_history("u-test")
    C.remember("u-test", "워터폴로 바꿔줘", "어느 블록인가요?")
    C.remember("u-test", "막대그래프로 된 거", "")
    h = C._history("u-test")
    assert [t["role"] for t in h] == ["user", "assistant", "user", "assistant"] and h[0]["text"] == "워터폴로 바꿔줘"
    C.reset_history("u-test")
    assert C._history("u-test") == []
