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


# ---- 채팅은 질문이 지정한 조직 안에서만 답한다 (12/7 오전 QA)
_INFO = {"orgs": [{"code": "F25", "name": "AI사업부"}, {"code": "F12", "name": "미디어사업부"}, {"code": "F13", "name": "B2B사업부"}], "months": [{"year": 2026, "month": 10}]}


def _query(q, monkeypatch, seen):
    def fake_gap(base, metric, limit):
        seen["orgs"] = list(C.D.QUERY_ORGS.get())
        return {"text": "ok", "table": None}
    monkeypatch.setattr(C.D, "q_org_plan_gap", fake_gap)
    return C._run_query(q, {"year": 2026, "month": 10}, _INFO, ["영업이익"], {(2026, 10)}, _res)


def test_named_orgs_restrict_the_query_and_are_cleared_afterwards(monkeypatch):
    seen = {}
    r = _query({"type": "org_plan_gap", "metric": "영업이익", "orgs": ["미디어사업부", "B2B사업부"]}, monkeypatch, seen)
    assert r["status"] == "answer" and seen["orgs"] == ["F12", "F13"]
    assert list(C.D.QUERY_ORGS.get()) == []                                              # 다음 질문으로 새지 않는다


def test_unknown_named_orgs_never_widen_the_answer_to_every_org(monkeypatch):
    seen = {}
    r = _query({"type": "org_plan_gap", "metric": "영업이익", "orgs": ["없는사업부"]}, monkeypatch, seen)
    assert r["status"] == "no_data" and "전 조직으로 넓혀" in r["message"] and "orgs" not in seen    # 조직을 못 찾으면 조회 자체를 하지 않는다


def test_partially_unknown_orgs_answer_for_the_known_ones_and_say_so(monkeypatch):
    seen = {}
    r = _query({"type": "org_plan_gap", "metric": "영업이익", "orgs": ["AI사업부", "없는사업부"]}, monkeypatch, seen)
    assert r["status"] == "answer" and seen["orgs"] == ["F25"] and "없는사업부" in r["message"]


def test_company_wide_value_on_a_partial_provisional_month_says_so_instead_of_summing_a_few_orgs(monkeypatch):
    monkeypatch.setattr(C.D, "partial_company_note", lambda b: "2026년 11월은 아직 마감 전인 잠정 자료로 4개 조직만 있어 전사 값을 낼 수 없습니다.")
    monkeypatch.setattr(C.D, "q_value", lambda *a, **k: (_ for _ in ()).throw(AssertionError("전사 합계를 만들면 안 된다")))
    r = C._run_query({"type": "value", "metric": "영업이익", "year": 2026, "month": 11}, {"year": 2026, "month": 10}, {**_INFO, "months": [{"year": 2026, "month": 10}, {"year": 2026, "month": 11}]}, ["영업이익"], {(2026, 10), (2026, 11)}, _res)
    assert r["status"] == "answer" and "전사 값을 낼 수 없습니다" in r["message"]


def test_chart_request_pointing_at_the_selection_takes_that_blocks_orgs_when_unambiguous(monkeypatch):
    monkeypatch.setattr(C.D, "months", lambda: {"orgs": [{"code": "F12", "name": "미디어사업부"}, {"code": "F13", "name": "B2B사업부"}, {"code": "F36", "name": "네트워크인프라부문"}]})
    blocks = [{"id": "t", "kind": "table", "scope_orgs": ["F36", "F13", "F12", "F12", "F13"][:5]}, {"id": "c", "kind": "chart", "scope": ["F12", "F13"]}]
    assert C._orgs_from_request("그래프 조직 2개의 영업이익 워터폴 차트 추가", blocks) == ["미디어사업부", "B2B사업부"]      # 개수로 블록을 가린다
    assert C._orgs_from_request("선택한 조직 워터폴 추가", blocks) == []                                          # 블록이 둘이고 고른 수도 없으면 임의로 고르지 않는다
    assert C._orgs_from_request("영업이익 워터폴 차트 추가", blocks) == []                                         # 선택을 가리키지 않으면 전 조직


def test_gap_list_question_without_an_org_is_answered_as_a_gap_list_not_a_clarification(monkeypatch):
    monkeypatch.setattr(C, "_call_ai", lambda s, request, context: ({"intent": "query", "query": {"type": "org_explanation", "month": 11, "year": 2025}}, {"calls": 1, "input_tokens": 0, "output_tokens": 0, "seconds": 0.0, "cached": False}))
    monkeypatch.setattr(C.D, "months", lambda: {"db_ready": True, "metrics": ["영업이익"], "orgs": _INFO["orgs"], "months": [{"year": 2025, "month": 11}]})
    seen = {}
    monkeypatch.setattr(C.D, "q_gap_orgs", lambda base: seen.setdefault("called", True) and {"text": "Gap 목록", "table": None})
    r = C.interpret("25년 11월 소명 있는 Gap은?", {"year": 2025, "month": 11}, [])
    assert r["status"] == "answer" and seen.get("called")


def test_changing_a_chart_that_does_not_exist_asks_instead_of_replacing_a_table():
    blocks = [{"id": "t", "kind": "table", "label": "조직별 영업이익"}]
    r = C._plan_edits([{"op": "replace_block", "target": {"id": "t"}, "kind": "chart", "metric": "영업이익", "chart_type": "donut"}], blocks, ["영업이익"], _res, "차트를 도넛으로 바꿔줘", [])
    assert r["status"] == "clarify" and "바꿀 차트가 없어요" in r["message"]
    ok = C._plan_edits([{"op": "replace_block", "target": {"id": "t"}, "kind": "chart", "metric": "영업이익", "chart_type": "donut"}], blocks, ["영업이익"], _res, "이 표를 도넛 차트로 바꿔줘", [])
    assert ok["status"] == "edit"                                                           # 표를 바꾸겠다고 말했으면 그대로 진행
