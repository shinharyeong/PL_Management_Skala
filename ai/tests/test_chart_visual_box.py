"""차트 박스: 글자 줄이 있어도 VLM 이 본 차트 그림 영역(본체·축·범례·제목·단위)을 보존한다.

검증하는 것: 글자 영역으로 줄어들지 않음 · 쪽 전체·쪽 밖·자기 글자와 안 겹치는 박스는 버리고 확인 필요 · 옆의 표를 삼키면 버림 ·
박스를 주지 않은 차트는 예전 동작 그대로 · block_tidy 의 chart 규칙이 검증된 박스를 덮어쓰지 않음.
"""
from dataclasses import dataclass, field

from app.pdf_structure import block_tidy as T
from app.pdf_structure import vlm as V

PAGE = {"page": 1, "width": 600.0, "height": 800.0}


@dataclass
class L:
    lid: int
    x0: float
    top: float
    x1: float
    bottom: float
    raw: str = "글자"
    cuts: list = field(default_factory=list)


def _chart(lines, bbox=None):
    g = {"kind": "chart", "lines": lines, "chart_type": "line", "title": "월별 추이", "categories": ["1월", "2월"], "series": ["2025년 실적", "2026년 실적"]}
    if bbox is not None:
        g["bbox"] = bbox
    return g


def _table(lines):
    return {"kind": "table", "lines": lines, "rows": [["항목", "금액"], ["가", None]], "header_rows": 1}


TITLE_LEGEND = [L(0, 50, 100, 300, 115, "월별 영업이익 추이"), L(1, 50, 118, 300, 130, "2025년 실적 2026년 실적")]


def _build(groups, lines):
    return V.build_blocks({"blocks": groups}, PAGE, lines)


def test_chart_keeps_the_visual_box_instead_of_shrinking_to_its_text():
    # 그림 영역은 y 100~400(pt). 글자 줄은 맨 위 100~130 뿐이다
    res = _build([_chart([0, 1], [80, 125, 560, 500])], TITLE_LEGEND)
    b = res[0]
    assert b["bbox"][3] >= 399 and b["visual_bbox"] == b["bbox"]
    assert b["line_ids"] == [0, 1]                                        # 줄은 글자 연결용으로 그대로
    assert not b["needs_review"]


def test_page_sized_or_unrelated_visual_box_is_rejected_and_flagged():
    full = _build([_chart([0, 1], [0, 0, 1000, 1000])], TITLE_LEGEND)[0]
    far = _build([_chart([0, 1], [0, 800, 1000, 1000])], TITLE_LEGEND)[0]      # 자기 글자와 안 겹치는 위치
    for b in (full, far):
        assert "visual_bbox" not in b and b["bbox"][3] <= 131                  # 글자 위치 박스로 되돌아간다
        assert any(f["code"] == "box_unresolved" for f in b["needs_review"])


def test_chart_without_a_box_behaves_as_before():
    b = _build([_chart([0, 1])], TITLE_LEGEND)[0]
    assert "visual_bbox" not in b and b["bbox"] == [50.0, 100.0, 300.0, 130.0] and not b["needs_review"]


def test_visual_box_stops_in_front_of_a_table_below_it():
    # VLM 박스가 아래의 표(줄 2~3)까지 번졌으면 표 앞에서 멈춘다(표는 차트 박스 밖)
    lines = TITLE_LEGEND + [L(2, 100, 200, 250, 215, "항목 금액"), L(3, 100, 220, 250, 235, "가")]
    res = _build([_chart([0, 1], [80, 125, 560, 500]), _table([2, 3])], lines)
    chart, table = res
    assert chart.get("visual_bbox") and chart["bbox"][3] < table["bbox"][1]
    assert not any(f["code"] == "box_unresolved" for f in chart["needs_review"])


def test_visual_box_stops_below_a_card_row_and_above_the_commentary():
    # 데이터4 모양: 위에 KPI 카드, 아래에 독립 해설. VLM 박스는 두 곳까지 번졌다
    lines = [L(0, 56, 164, 120, 173, "11월 영업이익"), L(1, 56, 180, 120, 201, "{수치}"), L(2, 56, 208, 120, 217, "전년 동월"),
             L(3, 40, 254, 174, 268, "월별 영업이익 추이"), L(4, 87, 282, 246, 291, "2026년 실적 2025년 실적"), L(5, 59, 459, 534, 467, "1월 2월 3월"),
             L(6, 65, 483, 315, 492, "누계 영업이익")]
    card = {"kind": "numbercard", "lines": [0, 1, 2], "cards": [{"label": "11월 영업이익", "unit": "", "delta_label": None}]}
    note = {"kind": "paragraph", "lines": [6], "text": "누계 영업이익"}
    res = _build([card, _chart([3, 4, 5], [65, 220, 934, 700]), note], lines)         # 박스 y 176~560pt: 카드(164~217)와 해설(483~492)을 덮는다
    chart = res[1]
    assert chart["visual_bbox"][1] > 217 and chart["visual_bbox"][3] < 483            # 카드 아래 · 해설 위
    assert chart["bbox"][1] <= 254 and chart["bbox"][3] >= 467                          # 자기 글자(제목~축)는 모두 안에


def test_a_table_inside_the_chart_text_area_means_the_box_is_not_trusted():
    # 표의 줄이 차트 글자 박스 안에 들어와 있으면 같은 차트인지 알 수 없다 → 글자 위치로만 표시하고 확인 필요
    lines = [L(0, 50, 100, 300, 115, "월별 영업이익 추이"), L(1, 50, 300, 300, 312, "1월 2월 3월"), L(2, 100, 200, 250, 215, "항목 금액"), L(3, 100, 220, 250, 235, "가")]
    res = _build([_chart([0, 1], [80, 100, 560, 500]), _table([2, 3])], lines)
    chart = res[0]
    assert "visual_bbox" not in chart and any(f["code"] == "box_unresolved" for f in chart["needs_review"])


def test_visual_box_beside_a_table_is_kept():
    # 표가 차트 옆(겹치지 않는 오른쪽)에 있으면 그대로 둔다
    lines = TITLE_LEGEND + [L(2, 400, 200, 550, 215, "항목 금액"), L(3, 400, 220, 550, 235, "가")]
    res = _build([_chart([0, 1], [80, 125, 560, 500]), _table([2, 3])], lines)
    assert res[0].get("visual_bbox") and res[0]["bbox"][2] < 400


def test_tidy_chart_rule_does_not_overwrite_the_verified_visual_box():
    bars = [{"id": i, "kind": "rect", "filled": True, "bbox": [100.0, 200.0 + 20 * i, 100.0 + 50 * (i + 1), 210.0 + 20 * i]} for i in range(3)]
    vis = [80.0, 150.0, 300.0, 400.0]
    chart = {"kind": "chart", "page": 1, "bbox": vis, "visual_bbox": vis, "line_ids": [], "needs_review": [], "chart_type": "bar", "categories": [], "series": [], "title": ""}
    blocks, _ = T.r_chart([chart], T._C([], bars, (600.0, 800.0), {}))
    out = next(b for b in blocks if b["kind"] == "chart")
    assert out["bbox"][1] <= 150.0 and out["bbox"][3] >= 400.0 and out["bbox"][0] <= 80.0 and out["bbox"][2] >= 300.0
