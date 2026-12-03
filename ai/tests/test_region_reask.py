"""표 대조 규칙(위치 근거)과 문제 영역 확대 재질문. VLM·OpenAI 는 모의 응답만 쓰고 PDF 는 합성(PyMuPDF)이다."""
from __future__ import annotations

import io
import json
from types import SimpleNamespace

import pytest

fitz = pytest.importorskip("fitz")
from PIL import Image

from app.pdf_structure import extract as X
from app.pdf_structure import extract_structure
from app.pdf_structure import region_reask as RR
from app.pdf_structure import vlm as V
from app.services import openai_client


# ---------------------------------------------------------------- 합성 자료
def T(*r):
    return [{"type": "text", "text": x} if x else {"type": "number"} for x in r]


def tbl(rows, hr=1, cols=3):
    return {"columns": cols, "header_rows": hr, "unit_hint": None, "rows": rows, "number_cells": sum(c["type"] == "number" for r in rows for c in r)}


def block(rows, ids, bbox, page=1, flags=None, **extra):
    return {"kind": "table", "page": page, "bbox": bbox, "line_ids": ids, "needs_review": flags or [], "table": tbl(rows), "from_vlm": True, **extra}


def _put(pg, x, y, t, size=10, right=None):
    if right is not None:
        x = right - fitz.get_text_length(t, fontname="helv", fontsize=size)
    pg.insert_text((x, y), t, fontname="helv", fontsize=size)


def make_pdf() -> bytes:
    """표 A(두 줄 머리글)·표 B(같은 'Plan/Actual' 머리글, 떨어져 있음)·작은 범례가 있는 그래프를 한 쪽에 둔다. 숫자 칸이 있다."""
    doc = fitz.open()
    pg = doc.new_page()
    _put(pg, 60, 100, "Org"); _put(pg, 200, 100, "Revenue")
    _put(pg, 200, 116, "Plan"); _put(pg, 300, 116, "Actual")
    for y, name, a, b in ((134, "Div A", "100.5", "99.0"), (150, "Div B", "80.2", "81.0")):
        _put(pg, 60, y, name); _put(pg, 0, y, a, right=230); _put(pg, 0, y, b, right=330)
    _put(pg, 60, 400, "Org"); _put(pg, 200, 400, "Plan"); _put(pg, 300, 400, "Actual")
    for y, name, a, b in ((418, "Div C", "10.5", "9.0"), (434, "Div D", "8.2", "8.1")):
        _put(pg, 60, y, name); _put(pg, 0, y, a, right=230); _put(pg, 0, y, b, right=330)
    _put(pg, 60, 600, "Sample chart", 11)
    for i, (label, h) in enumerate((("Alpha", 40), ("Beta", 70))):
        x = 80 + i * 90
        pg.draw_rect(fitz.Rect(x, 690 - h, x + 40, 690), fill=(0.2, 0.4, 0.8))
        _put(pg, x, 705, label, 9)
    _put(pg, 340, 640, "Plan", 8); _put(pg, 340, 655, "Actual", 8)
    out = doc.tobytes()
    doc.close()
    return out


@pytest.fixture(scope="module")
def pdf():
    return make_pdf()


@pytest.fixture(scope="module")
def read(pdf):
    pages, all_lines, body, imgs = X.read_pdf(pdf)
    return pages, all_lines


def _lines_between(lines, top, bottom):
    return [l for l in lines if top < l.top < bottom]


def _table_a(read, flagged=True, rows=None, **kw):
    pages, all_lines = read
    ls = _lines_between(all_lines[0], 90, 160)
    g = {"kind": "table", "rows": rows or [["Org", "Revenue", None], [None, "Plan", "Actual"], ["Div A", None, None], ["Div B", None, None]], "header_rows": 2}
    table, flags, labels = V.table_from_group(g)
    b = {"kind": "table", "page": 1, "bbox": X._bbox(ls), "line_ids": [l.lid for l in ls], "needs_review": flags if flagged else [], "table": table, "date_labels": labels, "from_vlm": True}
    return b


def _table_b(read):
    pages, all_lines = read
    ls = _lines_between(all_lines[0], 390, 450)
    g = {"kind": "table", "rows": [["Org", "Plan", "Actual"], ["Div C", None], ["Div D", None, None]], "header_rows": 1}      # 칸 수가 들쭉날쭉(table_alignment)
    table, flags, labels = V.table_from_group(g)
    return {"kind": "table", "page": 1, "bbox": X._bbox(ls), "line_ids": [l.lid for l in ls], "needs_review": flags, "table": table, "date_labels": labels, "from_vlm": True}


GOOD_B = {"rows": [["Org", "Plan", "Actual"], ["Div C", None, None], ["Div D", None, None]], "header_rows": 1}

GOOD = {"rows": [["Org", "Revenue", None], [None, "Plan", "Actual"], ["Div A", None, None], ["Div B", None, None]], "header_rows": 2,
        "header_spans": [{"row": 0, "col": 1, "colspan": 2, "rowspan": 1}, {"row": 0, "col": 0, "colspan": 1, "rowspan": 2}], "uncertain": False}


class Ask:
    """영역 재질문 모의: 보낸 그림·요청을 기록하고 정해진 답(또는 예외)을 돌려준다."""

    def __init__(self, *answers):
        self.answers, self.calls, self.pngs, self.systems, self.texts = list(answers), 0, [], [], []

    def __call__(self, png, system, text):
        self.calls += 1
        self.pngs.append(png)
        self.systems.append(system)
        self.texts.append(text)
        a = self.answers.pop(0) if self.answers else {}
        if isinstance(a, Exception):
            raise a
        return a, 100, 40


def run(blocks, read, pdf, ask, budget=2, used=None, limited=None, ready=lambda: None):
    pages, all_lines = read
    return RR.improve_regions(blocks, pages=pages, all_lines=all_lines, pdf_bytes=pdf, ask=ask, ready=ready, per_page_budget=budget, used_by_page=used, limited_pages=limited)


# ---------------------------------------------------------------- 표 대조 규칙(위치 근거)
def test_separate_tables_with_the_same_header_do_not_borrow_each_others_rows():
    """같은 'Plan/Actual' 머리글을 쓰는 별개 표: 위치가 떨어져 있으면 글자가 비슷해도 서로의 줄을 가져오지 않는다."""
    hdr = T("Org", "Plan", "Actual")
    a = block([hdr, T("Div A", "", "")], [1, 2], [50, 100, 340, 130])                                     # VLM 이 읽은 표 A(줄 하나 부족)
    rule_a = block([hdr, T("Div A", "", ""), T("Div B", "", "")], [1, 2, 3], [50, 100, 340, 160])
    rule_b = block([hdr, T("Div A", "", ""), T("Div C", "", ""), T("Div D", "", "")], [20, 21, 22, 23], [50, 400, 340, 460])      # 머리글·첫 줄 이름이 같은 다른 표(아래쪽)
    before = json.dumps(a["table"])
    assert V.reconcile_tables([a], [rule_b]) == 0                                                         # 위치가 다른 후보만 있으면 아무것도 하지 않는다
    assert json.dumps(a["table"]) == before and a["needs_review"] == []
    assert V.reconcile_tables([a], [rule_b, rule_a]) == 1                                                 # 같은 자리의 표 A 에서만 보충한다
    assert [r[0]["text"] for r in a["table"]["rows"]] == ["Org", "Div A", "Div B"] and "Div C" not in json.dumps(a["table"])
    assert a["needs_review"][0]["code"] == "table_shape" and a["needs_review"][0]["detail"]["added_rows"] == 1


def test_missing_row_of_the_same_table_is_added_at_the_right_place_only_when_columns_and_order_agree():
    hdr = T("Org", "Plan", "Actual")
    rule = block([hdr, T("Div A", "", ""), T("Div B", "", ""), T("Div C", "", "")], [1, 2, 3, 4], [50, 100, 340, 180])
    vlm = block([hdr, T("Div A", "", ""), T("Div C", "", "")], [1, 2, 4], [50, 100, 340, 180])
    assert V.reconcile_tables([vlm], [rule]) == 1
    assert [r[0]["text"] for r in vlm["table"]["rows"]] == ["Org", "Div A", "Div B", "Div C"]            # 빠진 줄이 제 자리(가운데)에 들어간다
    swapped = block([hdr, T("Div C", "", ""), T("Div A", "", "")], [1, 4, 2], [50, 100, 340, 180])
    assert V.reconcile_tables([swapped], [rule]) == 0                                                     # 행 순서가 어긋나면 기존 표를 유지하고 확인만 요청
    assert [r[0]["text"] for r in swapped["table"]["rows"]] == ["Org", "Div C", "Div A"] and swapped["needs_review"][0]["code"] == "table_shape"
    narrow = block([T("Org", "Plan"), T("Div A", ""), T("Div C", "")], [1, 2, 4], [50, 100, 340, 180])
    narrow["table"]["columns"] = 2
    assert V.reconcile_tables([narrow], [rule]) == 0                                                      # 열 수가 다르면 행 수만 보고 바꾸지 않는다
    assert len(narrow["table"]["rows"]) == 3


def test_ambiguous_or_unlocated_candidates_are_never_replaced_automatically():
    hdr = T("Org", "Plan", "Actual")
    vlm = block([hdr, T("Div A", "", "")], [1, 2], [50, 100, 340, 130])
    twin1 = block([hdr, T("Div A", "", ""), T("Div B", "", "")], [1, 2, 3], [50, 100, 340, 160])
    twin2 = block([hdr, T("Div A", "", ""), T("Div X", "", "")], [1, 2, 9], [50, 100, 340, 160])         # 같은 자리에 비슷한 후보가 둘
    assert V.reconcile_tables([vlm], [twin1, twin2]) == 0
    assert len(vlm["table"]["rows"]) == 2 and vlm["needs_review"][0]["detail"]["match"] == "ambiguous"
    nowhere = {"kind": "table", "page": 1, "needs_review": [], "table": tbl([hdr, T("Div A", "", "")])}
    rule = {"kind": "table", "page": 1, "needs_review": [], "table": tbl([hdr, T("Div A", "", ""), T("Div B", "", "")])}
    assert V.reconcile_tables([nowhere], [rule]) == 0                                                     # 좌표·줄 번호가 없으면 같은 표라고 말할 수 없다
    assert len(nowhere["table"]["rows"]) == 2 and nowhere["needs_review"][0]["detail"]["match"] == "no_location"


def test_merged_header_conflict_and_untrusted_rule_table_keep_the_vlm_table():
    hdr, sub = T("Org", "Revenue", ""), T("", "Plan", "Actual")
    rule = block([hdr, sub, T("Div A", "", ""), T("Div B", "", "")], [1, 2, 3, 4], [50, 100, 340, 180])
    vlm = block([T("Div A", "", ""), T("Div B", "", "")], [3, 4], [50, 130, 340, 180])
    vlm["table"]["header_spans"] = [{"row": 0, "col": 1, "colspan": 2, "rowspan": 1}]
    assert V.reconcile_tables([vlm], [rule]) == 0 and len(vlm["table"]["rows"]) == 2                      # 병합 머리 자리에 줄을 끼우면 병합 관계가 어긋난다
    rule2 = block([T("Org", "Plan", "Actual"), T("Div A", "", ""), T("Div B", "", "")], [1, 2, 3], [50, 100, 340, 160], flags=[{"code": "table_alignment", "reason": "x"}])
    vlm2 = block([T("Org", "Plan", "Actual"), T("Div A", "", "")], [1, 2], [50, 100, 340, 130])
    assert V.reconcile_tables([vlm2], [rule2]) == 0 and len(vlm2["table"]["rows"]) == 2                   # 규칙 표 자체의 칸 정렬이 불확실하면 믿지 않는다


def test_best_rule_box_returns_nothing_when_two_similar_tables_are_equally_close():
    hdr = T("계획", "실적")
    b = block([hdr, T("사업부", "")], [], [0, 0, 1, 1])
    b["bbox"] = [0, 0, 1, 1]
    r1, r2 = block([hdr, T("사업부", "")], [1], [50, 100, 340, 130]), block([hdr, T("사업부", "")], [5], [50, 400, 340, 430])
    assert V._best_rule_box(b, [r1, r2]) is None and V._best_rule_box(b, [r1]) == [50, 100, 340, 130]


# ---------------------------------------------------------------- 영역 그림(숫자 가림 확인)
def test_region_image_is_cropped_from_the_same_masked_page_and_numbers_are_black(pdf, read):
    import pdfplumber
    pages, all_lines = read
    ls = _lines_between(all_lines[0], 90, 160)
    box = RR.target_box(_table_a(read), pages[0], all_lines[0], [])
    with pdfplumber.open(io.BytesIO(pdf)) as doc:
        words = doc.pages[0].extract_words()
        png, meta = RR.render_masked_region(doc.pages[0], box, words)
        im = Image.open(io.BytesIO(png)).convert("L")
        scale = meta["dpi"] / 72.0
        assert meta["dpi"] >= 150 and max(im.size) <= RR.MAX_SIDE_PX and abs(im.width - (box[2] - box[0]) * scale) < 3
        nums = [w for w in words if X.NUM_CELL.match(w["text"]) and box[0] <= w["x0"] and w["x1"] <= box[2] and box[1] <= w["top"] and w["bottom"] <= box[3]]
        assert nums
        for w in nums:                                                                                    # 영역 안의 숫자 단어는 전부 검다
            r = (int((w["x0"] - box[0]) * scale) + 1, int((w["top"] - box[1]) * scale) + 1, int((w["x1"] - box[0]) * scale) - 1, int((w["bottom"] - box[1]) * scale) - 1)
            assert im.crop(r).getextrema()[1] <= 8


def test_region_image_is_skipped_when_masking_cannot_be_verified_or_there_is_no_text_layer(pdf, read, monkeypatch):
    import pdfplumber
    pages, all_lines = read
    box = RR.target_box(_table_a(read), pages[0], all_lines[0], [])
    with pdfplumber.open(io.BytesIO(pdf)) as doc:
        words = doc.pages[0].extract_words()
        with pytest.raises(RR.Skip) as e:
            RR.render_masked_region(doc.pages[0], box, [])
        assert e.value.reason == "no_text_layer"
        monkeypatch.setattr(X, "_mask_image", lambda img, page, scale: None)                               # 가림이 적용되지 않은 그림은 보내지 않는다
        with pytest.raises(RR.Skip) as e2:
            RR.render_masked_region(doc.pages[0], box, words)
        assert e2.value.reason == "mask_unverified"


# ---------------------------------------------------------------- 영역 재질문: 대상·채택·거절
def test_flagged_multi_header_table_is_reread_once_and_replaced_when_the_problem_is_gone(pdf, read):
    b = _table_a(read)
    assert [f["code"] for f in b["needs_review"]] == ["header_ambiguous"]
    ask = Ask(GOOD)
    info = run([b], read, pdf, ask)
    assert (ask.calls, info["attempted"], info["adopted"], info["kept"]) == (1, 1, 1, 0)
    assert ask.systems[0] == RR.TABLE_SYSTEM and "Revenue" in ask.texts[0] and "100.5" not in ask.texts[0]    # 글자층 줄만, 숫자는 가림
    assert not any(f["code"] == "header_ambiguous" for f in b["needs_review"])
    assert b["table"]["header_spans"] and b["table"]["header_cells"][0][1]["colspan"] == 2
    assert info["items"] == [{"page": 1, "kind": "table", "path": "region", "trigger": "table_structure", "asked": True, "adopted": True, "dpi": info["items"][0]["dpi"], "result": "ok"}]
    assert "Org" not in json.dumps(info) and "Revenue" not in json.dumps(info)                              # 기록에는 글·숫자가 없다


def test_reread_that_invents_text_or_drops_source_rows_is_rejected_and_the_block_is_untouched(pdf, read):
    for answer, why in (
        ({**GOOD, "rows": [["Org", "Revenue", None], [None, "Plan", "Actual"], ["Div Z", None, None], ["Div B", None, None]]}, "text_not_in_source"),     # 원문에 없는 글자
        ({**GOOD, "rows": [["Org", "Revenue", None], [None, "Plan", "Actual"], ["Div A", None, None]]}, "lost_items"),                                     # 원문 줄(Div B)이 사라짐
        ({"rows": "x"}, "bad_format"),
    ):
        b = _table_a(read)
        before = json.dumps([b["table"], b["needs_review"]], sort_keys=True)
        info = run([b], read, pdf, Ask(answer))
        assert info["adopted"] == 0 and info["kept"] == 1 and info["items"][0]["result"] == why
        assert json.dumps([b["table"], b["needs_review"]], sort_keys=True) == before


def test_reread_without_a_real_improvement_or_with_new_alignment_problems_is_rejected(pdf, read):
    b = _table_a(read)
    same = run([b], read, pdf, Ask({**{k: v for k, v in GOOD.items() if k != "header_spans"}}))             # 병합 관계를 여전히 못 줌: 대상 문제 그대로
    assert same["adopted"] == 0 and same["items"][0]["result"] == "not_improved"
    ragged = run([_table_a(read)], read, pdf, Ask({**GOOD, "rows": [["Org", "Revenue", None], [None, "Plan"], ["Div A", None, None], ["Div B", None, None]]}))
    assert ragged["adopted"] == 0 and ragged["items"][0]["result"] in ("new_issue", "not_improved", "lost_items")


def test_normal_blocks_and_unflagged_charts_make_no_region_call(pdf, read):
    ok = _table_a(read, flagged=False)
    chart_ok = {"kind": "chart", "page": 1, "bbox": [60, 640, 300, 720], "line_ids": [], "needs_review": [], "chart_type": "bar", "categories": ["Alpha"], "series": [], "from_vlm": True}
    flagged_other = {**ok, "needs_review": [{"code": "kind_ambiguous", "reason": "x"}, {"code": "text_mismatch", "reason": "y"}]}               # 구조 오류가 아닌 노란 표시
    ask = Ask(GOOD)
    info = run([ok, chart_ok, flagged_other], read, pdf, ask)
    assert ask.calls == 0 and info["candidates"] == 0 and info["attempted"] == 0


def test_failed_call_keeps_the_block_and_stops_more_calls_on_that_page(pdf, read):
    a, b = _table_a(read), _table_b(read)
    before = json.dumps(a["table"], sort_keys=True)
    ask = Ask(RuntimeError("timeout"), GOOD_B)
    info = run([a, b], read, pdf, ask)
    assert ask.calls == 1 and info["adopted"] == 0 and info["skipped"].get("ai_error") == 1 and info["skipped"].get("ai_unavailable") == 1
    assert json.dumps(a["table"], sort_keys=True) == before and any(f["code"] == "header_ambiguous" for f in a["needs_review"])
    blocked = run([_table_a(read)], read, pdf, Ask(GOOD), ready=lambda: (_ for _ in ()).throw(RuntimeError("daily limit")))
    assert blocked["calls"] == 0 and blocked["skipped"].get("ai_error") == 1                                  # 하루 한도 등으로 막히면 부르지 않는다


def test_budget_per_block_and_page_limits(pdf, read):
    a = _table_a(read)
    spent = run([a], read, pdf, Ask(GOOD), budget=2, used={1: 2})                                              # 페이지 재질문으로 예산을 다 썼다
    assert spent["calls"] == 0 and spent["skipped"] == {"budget": 1}
    a2, b2 = _table_a(read), _table_b(read)
    ask = Ask({"rows": "x"}, GOOD_B)
    info = run([a2, b2], read, pdf, ask, budget=2)
    assert ask.calls == 2                                                                                     # 블록마다 최대 1회
    ask3 = Ask({"rows": "x"}, GOOD)
    capped = run([_table_a(read), _table_b(read)], read, pdf, ask3, budget=2, limited={1})                    # 줄이 많아 검수 루프가 없던 쪽: 1회로 제한
    assert ask3.calls == 1 and capped["skipped"] == {"budget": 1}


def test_unsafe_regions_are_skipped_and_never_sent(pdf, read):
    pages, all_lines = read
    rival = {**_table_a(read, flagged=False), "bbox": [50, 105, 340, 160], "line_ids": []}
    a = _table_a(read)
    a["bbox"] = [50, 90, 340, 150]                                                                            # 다른 표가 영역에 섞여 보인다
    ask = Ask(GOOD)
    info = run([a, rival], read, pdf, ask)
    assert ask.calls == 0 and info["skipped"] == {"not_isolated": 1}
    unresolved = {**_table_a(read), "needs_review": [{"code": "header_ambiguous", "reason": "x"}, {"code": "box_unresolved", "reason": "y"}]}
    assert run([unresolved], read, pdf, Ask(GOOD))["skipped"] == {"box_unreliable": 1}
    assert run([_table_a(read)], read, None, Ask(GOOD))["skipped"] == {"not_pdf": 1}
    png = io.BytesIO(); Image.new("RGB", (200, 100), "white").save(png, format="PNG")
    assert run([_table_a(read)], read, png.getvalue(), Ask(GOOD))["skipped"] == {"not_pdf": 1}                # 이미지 파일은 영역 재질문 대상이 아니다


def test_small_chart_legend_is_reread_only_with_labels_found_in_the_text_layer(pdf, read):
    pages, all_lines = read
    ls = _lines_between(all_lines[0], 590, 720)
    chart = {"kind": "chart", "page": 1, "bbox": X._bbox(ls), "line_ids": [l.lid for l in ls], "chart_type": "other", "title": "", "categories": [], "series": [], "from_vlm": True,
             "needs_review": [{"code": "vlm_uncertain", "reason": "x"}]}
    bad = run([chart], read, pdf, Ask({"chart_type": "bar", "title": "Sample chart", "categories": ["Alpha", "Gamma"], "series": ["Plan", "Actual"]}))
    assert bad["adopted"] == 0 and bad["items"][0]["result"] == "label_not_in_source" and chart["chart_type"] == "other"      # 글자층에 없는 항목명은 인정하지 않는다
    ask = Ask({"chart_type": "bar", "title": "Sample chart", "categories": ["Alpha", "Beta"], "series": ["Plan", "Actual"], "uncertain": False})
    info = run([chart], read, pdf, ask)
    assert info["adopted"] == 1 and ask.systems[0] == RR.CHART_SYSTEM
    assert (chart["chart_type"], chart["categories"], chart["series"]) == ("bar", ["Alpha", "Beta"], ["Plan", "Actual"]) and not chart["needs_review"]


def test_chart_with_issue_in_the_page_review_defers_the_page_reask_but_a_table_issue_does_not():
    chart = {"kind": "chart", "needs_review": []}
    table = {"kind": "table", "needs_review": []}
    defer = lambda b, it: b["kind"] == "chart" and it["type"] == "missing_lines"
    assert defer(chart, {"type": "missing_lines"}) and not defer(table, {"type": "missing_lines"}) and not defer(chart, {"type": "merge_columns"})


# ---------------------------------------------------------------- 끝에서 끝까지(가짜 클라이언트)
class _Client:
    def __init__(self, page, review=None, region=None):
        self.page, self.review, self.region, self.kinds, self.pngs = page, review or {"issues": []}, region, [], []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        system = kw["messages"][0]["content"]
        self.pngs.append(next(p["image_url"]["url"] for p in kw["messages"][1]["content"] if p["type"] == "image_url"))
        if system == RR.TABLE_SYSTEM or system == RR.CHART_SYSTEM:
            self.kinds.append("region")
            c = self.region
        elif system == V.REVIEW_SYSTEM:
            self.kinds.append("review")
            c = self.review
        else:
            self.kinds.append("vlm")
            c = self.page
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(c)))], usage=SimpleNamespace(prompt_tokens=100, completion_tokens=40))


def _page_json(pdf):
    pages, all_lines = X.read_pdf(pdf)[:2]
    ls = all_lines[0]
    ids = [l.lid for l in _lines_between(ls, 90, 160)]
    others = [l.lid for l in ls if l.lid not in ids]
    return {"blocks": [{"kind": "table", "lines": ids, "rows": GOOD["rows"], "header_rows": 2}, {"kind": "paragraph", "lines": others, "text": "Other text"}], "splits": [], "ignored_lines": []}


def test_end_to_end_flagged_table_costs_one_region_call_and_normal_run_costs_none(pdf, monkeypatch):
    monkeypatch.setenv("AI_REVIEW_MAX_ROUNDS", "2")
    page = _page_json(pdf)
    c = _Client(page, region=GOOD)
    monkeypatch.setattr(openai_client, "make_client", lambda s: c)
    r = extract_structure(pdf, use_ai=True)
    assert c.kinds == ["vlm", "review", "region"] and r["vlm"]["region"]["adopted"] == 1 and r["vlm"]["region"]["calls"] == 1
    table = next(b for b in r["blocks"] if b["kind"] == "table" and b["table"]["header_rows"] == 2)
    assert table["table"]["header_spans"] and not any(f["code"] == "header_ambiguous" for f in table["needs_review"])
    ok_page = json.loads(json.dumps(page))
    ok_page["blocks"][0]["header_spans"] = GOOD["header_spans"]                                              # 처음부터 정상: 영역 호출이 없어야 한다
    c2 = _Client(ok_page, region=GOOD)
    monkeypatch.setattr(openai_client, "make_client", lambda s: c2)
    r2 = extract_structure(pdf, use_ai=True)
    assert "region" not in c2.kinds and "region" not in r2["vlm"] and c2.kinds == ["vlm", "review"]


def test_end_to_end_region_switch_off_restores_the_previous_flow(pdf, monkeypatch):
    monkeypatch.setenv("AI_REVIEW_MAX_ROUNDS", "2")
    monkeypatch.setenv("AI_REGION_REASK", "0")
    c = _Client(_page_json(pdf), region=GOOD)
    monkeypatch.setattr(openai_client, "make_client", lambda s: c)
    r = extract_structure(pdf, use_ai=True)
    assert "region" not in c.kinds and "region" not in r["vlm"] and any(f["code"] == "header_ambiguous" for b in r["blocks"] for f in b["needs_review"])


def test_end_to_end_failed_region_call_keeps_the_page_result(pdf, monkeypatch):
    monkeypatch.setenv("AI_REVIEW_MAX_ROUNDS", "2")
    page = _page_json(pdf)
    c = _Client(page, region={"rows": "bad"})
    monkeypatch.setattr(openai_client, "make_client", lambda s: c)
    r = extract_structure(pdf, use_ai=True)
    assert c.kinds == ["vlm", "review", "region"] and r["vlm"]["region"]["adopted"] == 0
    table = next(b for b in r["blocks"] if b["kind"] == "table" and b["table"]["header_rows"] == 2)
    assert any(f["code"] == "header_ambiguous" for f in table["needs_review"]) and "header_spans" not in table["table"]
