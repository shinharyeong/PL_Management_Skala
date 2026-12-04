"""문제가 남은 표·차트 영역만 확대해 다시 읽기(VLM 영역 재질문).

페이지 전체를 다시 보내지 않고, 구조 오류가 남은 표(다단 머리글·병합 칸·열 정렬)·차트(유형·범례·축 라벨)의 신뢰할 수 있는 박스를 여백을 조금 포함해 잘라
더 높은 해상도로 보낸다. 안전 원칙:
- 이미지는 페이지 단위 읽기와 **같은 숫자 가림 코드(extract._mask_image)**를 쓴 그림에서 잘라 만들고, 가려진 칸이 실제로 검은지 확인한 것만 보낸다. 확인하지 못하면 보내지 않는다.
- 글자층이 없는 쪽·이미지 파일·박스를 믿을 수 없는 블록·다른 표/차트가 섞여 보이는 영역은 건너뛴다(기존 안전 경로 그대로).
- 모델에는 행·열·머리글 관계(표), 유형·축·범례·항목명(차트)만 묻는다. 좌표는 묻지 않으므로 좌표 변환은 없고 블록의 박스는 기존 PDF 쪽 좌표(pt) 그대로다.
- 받은 결과는 PDF 글자층과 대조해 대상 문제가 실제로 줄었고 원문 글자·기존 항목이 사라지지 않았을 때만 채택한다. 아니면 이전 블록을 그대로 둔다.
- 블록당 최대 1회, 쪽마다 기존 재질문 예산(ai_review_max_rounds) 안에서만 부른다. 정상 블록에는 부르지 않는다.
남기는 기록(info["region"])은 쪽 번호·블록 종류·경로·시도/채택 여부·건너뛴 이유뿐이다(글·숫자·이미지 없음).
"""
from __future__ import annotations

import io
import json
from difflib import SequenceMatcher

from . import extract as X
from . import vlm as V

REGION_TASK = "pdf_structure_region"
REGION_DPI = 200                       # 영역을 잘라 보낼 해상도(페이지 읽기는 100)
MAX_SIDE_PX = 1800                     # 잘라 보내는 그림의 긴 변 상한(넘으면 해상도를 낮춘다)
MAX_PAGE_PIXELS = 30_000_000           # 이보다 큰 쪽은 높은 해상도로 그리지 않는다
PAD_FRAC, CHART_PAD_FRAC, PAD_MIN_PT = 0.05, 0.12, 6.0
MIN_W_PT, MIN_H_PT = 40.0, 18.0        # 이보다 작은 박스는 믿고 자르기 어렵다
MAX_PAGE_FRAC = 0.70                   # 쪽의 70% 를 넘는 박스는 영역이 아니라 쪽 전체나 다름없다
MAX_LINES_SENT = 80
STRUCT_CODES = ("header_ambiguous", "table_alignment")      # 표 구조 오류(다단 머리글·병합·열 정렬)
CHART_TYPES = ("bar", "line", "donut", "waterfall")


class Skip(Exception):
    """영역 다시 읽기를 건너뛴다. reason 은 info 에 남는 짧은 코드."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# ---------------------------------------------------------------- 대상 고르기
def _unresolved_types(b: dict) -> set[str]:
    return {(f.get("detail") or {}).get("type") for f in b.get("needs_review", []) if f.get("code") == "review_unresolved"} - {None}


def eligible(b: dict) -> str | None:
    """영역 다시 읽기 대상이면 이유 코드, 아니면 None. 구체적인 구조 오류가 남은 표·차트만이며, 모든 노란 표시가 대상은 아니다."""
    if not b.get("from_vlm") or not b.get("needs_review"):         # 노란 표시가 없는 블록(정상)은 다시 읽지 않는다
        return None
    codes = [f["code"] for f in b.get("needs_review", [])]
    if b["kind"] == "table":
        if any(c in STRUCT_CODES for c in codes):
            return "table_structure"
        if any(f["code"] == "table_shape" and "added_rows" not in (f.get("detail") or {}) for f in b.get("needs_review", [])):
            return "table_shape"
        return None
    if b["kind"] == "chart":
        if b.get("chart_type") == "other" or not b.get("categories"):
            return "chart_labels"
        if "vlm_uncertain" in codes:
            return "chart_uncertain"
        if "missing_lines" in _unresolved_types(b):
            return "chart_labels"
    return None


def _inside(l, box) -> bool:
    cx, cy = (l.x0 + l.x1) / 2, (l.top + l.bottom) / 2
    return box[0] <= cx <= box[2] and box[1] <= cy <= box[3]


def _overlap_frac(inner: list, outer: list) -> float:
    """inner 박스가 outer 안에 든 비율(inner 면적 기준)."""
    w = max(0.0, min(inner[2], outer[2]) - max(inner[0], outer[0]))
    h = max(0.0, min(inner[3], outer[3]) - max(inner[1], outer[1]))
    area = (inner[2] - inner[0]) * (inner[3] - inner[1])
    return (w * h) / area if area > 0 else 0.0


def target_box(b: dict, page: dict, lines: list, others: list[dict]) -> list[float]:
    """다시 읽을 영역(PDF 쪽 좌표 pt)을 정한다. 믿을 수 없거나 다른 표·차트가 섞이면 Skip."""
    W, H = float(page["width"]), float(page["height"])
    if not V._bbox_reliable(b):
        raise Skip("box_unreliable")
    x0, y0, x1, y1 = [float(v) for v in b["bbox"]]
    x0, y0, x1, y1 = max(0.0, x0), max(0.0, y0), min(W, x1), min(H, y1)
    if x1 - x0 < MIN_W_PT or y1 - y0 < MIN_H_PT:
        raise Skip("box_too_small")
    if (x1 - x0) * (y1 - y0) > MAX_PAGE_FRAC * W * H:
        raise Skip("box_too_large")
    own = [x0, y0, x1, y1]
    frac = CHART_PAD_FRAC if b["kind"] == "chart" else PAD_FRAC
    pad = max(PAD_MIN_PT, frac * max(x1 - x0, y1 - y0))
    mine = {i for i in (b.get("line_ids") or []) if isinstance(i, int)}
    rivals = [o for o in others if o is not b and o["page"] == b["page"] and o["kind"] in ("table", "chart") and V._bbox_reliable(o)]

    def clean(box: list[float]) -> bool:
        for l in lines:
            if l.lid in mine or not _inside(l, box):
                continue
            if any(l.lid in {i for i in (o.get("line_ids") or []) if isinstance(i, int)} for o in rivals):
                return False
        return not any(_overlap_frac(o["bbox"], box) > 0.1 for o in rivals)       # 다른 표·차트가 10% 넘게 들어오면 섞여 보인다
    for p in (pad, 0.0):
        box = [max(0.0, x0 - p), max(0.0, y0 - p), min(W, x1 + p), min(H, y1 + p)]
        if clean(box):
            return box
    raise Skip("not_isolated")


# ---------------------------------------------------------------- 그림 만들기(숫자 가림 확인)
def _is_number_word(t: str) -> bool:
    return bool(X.NUM_CELL.match(t) or X.mask(t)[1] > 0)


def render_masked_region(pdf_page, box: list[float], words: list[dict]) -> tuple[bytes, dict]:
    """쪽을 높은 해상도로 그려 **기존과 같은 숫자 가림(extract._mask_image)**을 적용한 뒤 영역만 잘라 PNG 로 돌려준다.
    글자층이 없거나, 가려야 할 단어가 실제로 검게 칠해졌는지 확인하지 못하면 Skip(그림을 보내지 않는다)."""
    if not words:
        raise Skip("no_text_layer")
    W, H = float(pdf_page.width), float(pdf_page.height)
    dpi = REGION_DPI
    long_side = max(box[2] - box[0], box[3] - box[1]) * dpi / 72.0
    if long_side > MAX_SIDE_PX:
        dpi = max(100, int(MAX_SIDE_PX / max(box[2] - box[0], box[3] - box[1]) * 72.0))
    if (W * dpi / 72.0) * (H * dpi / 72.0) > MAX_PAGE_PIXELS:
        raise Skip("page_too_large")
    scale = dpi / 72.0
    try:
        img = pdf_page.to_image(resolution=dpi).original.convert("RGB")
        X._mask_image(img, pdf_page, scale)
    except Exception as e:  # noqa: BLE001  (그리기 실패: 마스킹을 보장할 수 없다)
        raise Skip("render_failed") from e
    left, top, right, bottom = [int(round(v * scale)) for v in box]
    left, top, right, bottom = max(0, left), max(0, top), min(img.width, right), min(img.height, bottom)
    if right - left < 8 or bottom - top < 8:
        raise Skip("crop_empty")
    for w in words:                                                # 가려야 할 단어가 모두 검게 칠해졌는지: 그림을 보내기 전에 확인
        if not _is_number_word(w["text"]):
            continue
        rx0, ry0 = max(left, int(w["x0"] * scale) + 1), max(top, int(w["top"] * scale) + 1)
        rx1, ry1 = min(right, int(w["x1"] * scale) - 1), min(bottom, int(w["bottom"] * scale) - 1)
        if rx1 <= rx0 or ry1 <= ry0:
            continue
        if img.crop((rx0, ry0, rx1, ry1)).convert("L").getextrema()[1] > 8:
            raise Skip("mask_unverified")
    crop = img.crop((left, top, right, bottom))
    buf = io.BytesIO()
    crop.save(buf, format="PNG")
    return buf.getvalue(), {"dpi": dpi, "width": crop.width, "height": crop.height}


# ---------------------------------------------------------------- 물을 내용
TABLE_SYSTEM = """당신은 보고서의 표 한 개를 확대한 그림을 읽는 도우미다. 숫자·금액은 검게 가려져 있다. 행·열 구분과 머리글(여러 줄 머리·합쳐진 칸) 관계만 읽는다.
가려진 값을 복원하거나 실제 실적을 추정하지 않는다. 그림에 없는 글자를 만들지 않는다. PDF 글자층에서 읽은 이 영역의 글자 줄(숫자는 {수치})을 참고로 받는다.
JSON 하나만: {"rows":[[칸,...],...],"header_rows":정수,"header_spans":[{"row":0,"col":1,"colspan":2,"rowspan":1}],"date_labels":[{"text":"머리칸 글자","meaning":"base_month|yoy|vs_estimate|vs_plan|vs_prev_month|trend_n|other","n":숫자또는null}],"uncertain":true|false}
- rows: 표의 모든 줄(머리줄 포함, 위에서 아래). 글자 칸은 그림의 글자 그대로, 가려진 숫자 칸은 null. 모든 줄은 같은 칸 수로 맞추고 병합으로 가려진 칸도 null.
- header_rows: 머리줄 수. header_spans: 합쳐진 머리칸만(병합된 칸은 반드시 적는다).
- 이 그림 밖의 표나 문장은 적지 않는다. 확실하지 않으면 uncertain=true."""

CHART_SYSTEM = """당신은 보고서의 그래프 한 개를 확대한 그림을 읽는 도우미다. 숫자·금액은 검게 가려져 있다. 그래프의 유형·제목·축 글자(항목명)·범례 글자만 읽는다.
값(막대 길이·비율 등)은 적지 않고 추정하지 않는다. 그림에 없는 글자를 만들지 않는다. PDF 글자층에서 읽은 이 영역의 글자 줄(숫자는 {수치})을 참고로 받는다.
JSON 하나만: {"chart_type":"bar|line|donut|waterfall|other","title":"제목 또는 빈 글자","categories":["축 글자(항목명)",...],"series":["범례 글자",...],"uncertain":true|false}
- 이 그림 밖의 내용은 적지 않는다. 확실하지 않으면 uncertain=true."""


def _ask_text(lines_in_box: list, problem: str) -> str:
    rows = [{"t": X.mask_all(l.raw)[:80]} for l in sorted(lines_in_box, key=lambda l: (round(l.top / 4), l.x0))[:MAX_LINES_SENT]]
    return "PDF 글자층의 글자 줄(왼쪽 위부터):\n" + json.dumps(rows, ensure_ascii=False) + f"\n점검에서 나온 문제: {problem}\n이 그림의 구조만 JSON 으로 읽어 주세요."


PROBLEM = {"table_structure": "표 머리글(여러 줄·병합 칸)이나 열 정렬을 확정하지 못함", "table_shape": "읽은 표와 원본 글자 표의 줄·칸이 다름",
           "chart_labels": "그래프 유형·축 글자·범례를 확정하지 못함", "chart_uncertain": "그래프의 구조를 확실하게 읽지 못함"}


# ---------------------------------------------------------------- 결과 검증
def _vocab(lines_in_box: list) -> tuple[set[str], str]:
    """영역 글자줄에서 확인 가능한 칸 글자(정규화) 집합과 전체 글자."""
    cells: set[str] = set()
    for l in lines_in_box:
        for c in l.cells:
            n = V._norm(X.mask(c["text"])[0])
            if len(n) >= 2:
                cells.add(n)
        n = V._norm(X.mask(l.raw)[0])
        if len(n) >= 2:
            cells.add(n)
    return cells, V._norm(" ".join(X.mask(l.raw)[0] for l in lines_in_box))


def _verified(label: str, cells: set[str], whole: str) -> bool:
    """라벨이 영역 글자층에서 확인되는가: 칸 글자와 같거나(한두 글자 오독 허용) 한 칸 글자 안에 단어로 들어 있다. 'x1' 이 'x10' 안에 든 것은 인정하지 않는다."""
    n = V._norm(label)
    if len(n) < 2:
        return True
    if n in cells:
        return True
    return any(abs(len(c) - len(n)) <= 2 and SequenceMatcher(None, n, c).ratio() >= 0.92 for c in cells)


def _table_texts(table: dict) -> list[str]:
    return [V._norm(c["text"]) for r in table["rows"] for c in r if c["type"] == "text" and V._norm(c["text"])]


def _target_flags(flags: list[dict]) -> list[str]:
    return [f["code"] for f in flags if f["code"] in STRUCT_CODES]


def _coverage(texts: list[str], region_words: set[str]) -> float:
    """영역의 글자 단어 중 표/차트 글자가 담고 있는 비율."""
    if not region_words:
        return 1.0
    blob = " ".join(texts)
    return sum(1 for w in region_words if w in blob) / len(region_words)


def validate_table(b: dict, resp: dict, lines_in_box: list) -> tuple[dict | None, str]:
    """다시 읽은 표를 채택할지: (새 표 정보, 이유). 채택하지 않으면 (None, 거절 이유 코드)."""
    try:
        table, flags, labels = V.table_from_group(resp)
    except (ValueError, KeyError, TypeError):
        return None, "bad_format"
    cells, whole = _vocab(lines_in_box)
    new_texts, old_texts = _table_texts(table), _table_texts(b["table"])
    unmatched = [t for t in new_texts if not _verified(t, cells, whole)]
    if unmatched and len(unmatched) > max(0, len(new_texts) // 20):
        return None, "text_not_in_source"                       # 원문 글자층에서 확인되지 않는 글자가 많다
    lost = [t for t in old_texts if _verified(t, cells, whole) and t not in set(new_texts) and not any(SequenceMatcher(None, t, n).ratio() >= 0.92 for n in new_texts)]
    if lost:
        return None, "lost_items"                               # 원문에 있던 기존 항목이 사라졌다
    region_words = {w for t in (V._norm(X.mask(l.raw)[0]) for l in lines_in_box) for w in V._WORD.findall(t)}
    new_cov, old_cov = _coverage(new_texts, region_words), _coverage(old_texts, region_words)
    if new_cov + 1e-9 < old_cov:
        return None, "coverage_dropped"
    old_target, new_target = _target_flags(b["needs_review"]), _target_flags(flags)
    if len(new_target) >= len(old_target) and not (len(new_target) == len(old_target) and new_cov >= old_cov + 0.05):
        return None, "not_improved"                             # 대상 문제가 실제로 줄지 않았다(needs_review 개수가 아니라 대상 코드로 본다)
    if set(c for c in (f["code"] for f in flags)) - set(f["code"] for f in b["needs_review"]):
        return None, "new_issue"                                # 새 행·열 불일치 같은 문제가 생겼다
    dup_new = sum(1 for x, y in zip(table["rows"], table["rows"][1:]) if x == y)
    dup_old = sum(1 for x, y in zip(b["table"]["rows"], b["table"]["rows"][1:]) if x == y)
    if dup_new > dup_old:
        return None, "duplicate_rows"
    return {"table": table, "flags": flags, "labels": labels, "coverage": (old_cov, new_cov)}, "ok"


def validate_chart(b: dict, resp: dict, lines_in_box: list) -> tuple[dict | None, str]:
    """다시 읽은 차트를 채택할지. 라벨은 영역 글자층에서 확인되는 것만 인정한다."""
    ctype = resp.get("chart_type") if resp.get("chart_type") in CHART_TYPES else "other"
    cats = [str(x).strip()[:30] for x in (resp.get("categories") or []) if str(x).strip()][:40] if isinstance(resp.get("categories"), list) else None
    series = [str(x).strip()[:30] for x in (resp.get("series") or []) if str(x).strip()][:10] if isinstance(resp.get("series"), list) else None
    if cats is None or series is None:
        return None, "bad_format"
    cells, whole = _vocab(lines_in_box)
    labels = cats + series
    if any(not _verified(x, cells, whole) for x in labels):
        return None, "label_not_in_source"
    old_labels = [str(x) for x in (b.get("categories") or []) + (b.get("series") or [])]
    new_norm = {V._norm(x) for x in labels}
    if any(_verified(x, cells, whole) and V._norm(x) not in new_norm for x in old_labels):
        return None, "lost_items"
    region_words = {w for t in (V._norm(X.mask(l.raw)[0]) for l in lines_in_box) for w in V._WORD.findall(t)}
    old_cov, new_cov = _coverage([V._norm(x) for x in old_labels + [b.get("title") or ""]], region_words), _coverage(list(new_norm) + [V._norm(resp.get("title") or "")], region_words)
    typed = b.get("chart_type") == "other" and ctype != "other"
    filled = not b.get("categories") and bool(cats)
    if not (typed or filled or new_cov >= old_cov + 0.05):
        return None, "not_improved"
    if new_cov + 1e-9 < old_cov:
        return None, "coverage_dropped"
    return {"chart_type": ctype, "title": str(resp.get("title") or "")[:80], "categories": cats, "series": series, "uncertain": resp.get("uncertain") is True, "coverage": (old_cov, new_cov)}, "ok"


def _adopt_table(b: dict, new: dict) -> None:
    b["table"] = new["table"]
    if new["labels"]:
        b["date_labels"] = new["labels"]
    keep = [f for f in b["needs_review"] if f["code"] not in STRUCT_CODES and not (f["code"] == "table_shape" and "added_rows" not in (f.get("detail") or {}))]
    b["needs_review"] = keep + new["flags"]


def _adopt_chart(b: dict, new: dict) -> None:
    b.update({"chart_type": new["chart_type"], "title": new["title"] or b.get("title", ""), "categories": new["categories"], "series": new["series"]})
    drop = {"vlm_uncertain"} if not new["uncertain"] else set()
    resolved = {"review_unresolved"} if any((f.get("detail") or {}).get("type") == "missing_lines" for f in b["needs_review"]) else set()
    b["needs_review"] = [f for f in b["needs_review"] if f["code"] not in drop and not (f["code"] in resolved and (f.get("detail") or {}).get("type") == "missing_lines")]


# ---------------------------------------------------------------- 실행
def improve_regions(blocks: list[dict], *, pages: list[dict], all_lines: list[list], pdf_bytes: bytes | None, ask, ready, per_page_budget: int,
                    used_by_page: dict[int, int] | None = None, limited_pages: set[int] | None = None) -> dict:
    """구조 오류가 남은 표·차트만 영역을 확대해 다시 읽고, 개선이 확인된 블록만 바꾼다. blocks 는 제자리에서 바뀐다.
    ask(png, system, text)->(json, tin, tout). ready() 는 키·하루 한도 확인(막히면 예외 → 그 쪽 영역 호출을 멈춘다).
    per_page_budget: 쪽마다 쓸 수 있는 재질문 수(기존 페이지 재질문 예산), used_by_page: 이미 쓴 수, limited_pages: 줄이 너무 많아 검수 루프가 없던 쪽(영역 호출 1회로 제한).
    반환: 기록 info(쪽·종류·경로·시도·채택 여부와 건너뛴 이유)."""
    info = {"candidates": 0, "attempted": 0, "adopted": 0, "kept": 0, "calls": 0, "input_tokens": 0, "output_tokens": 0, "skipped": {}, "items": []}

    def skip(reason: str, b: dict | None = None) -> None:
        info["skipped"][reason] = info["skipped"].get(reason, 0) + 1
        if b is not None:
            info["items"].append({"page": b["page"], "kind": b["kind"], "path": "region", "asked": False, "adopted": False, "result": reason})

    targets = [(b, eligible(b)) for b in blocks]
    targets = [(b, r) for b, r in targets if r]
    info["candidates"] = len(targets)
    if not targets:
        return info
    if not pdf_bytes or X.is_image(pdf_bytes):
        for b, _ in targets:
            skip("not_pdf", b)
        return info
    import pdfplumber
    used = dict(used_by_page or {})
    stopped: set[int] = set()
    word_cache: dict[int, list[dict]] = {}
    try:
        pdf = pdfplumber.open(io.BytesIO(pdf_bytes))
    except Exception:  # noqa: BLE001
        for b, _ in targets:
            skip("pdf_unreadable", b)
        return info
    with pdf:
        for b, reason in targets:
            pg = b["page"]
            lines = all_lines[pg - 1] if 0 < pg <= len(all_lines) else []
            if not lines:
                skip("no_text_layer", b)
                continue
            budget = (1 if pg in (limited_pages or set()) else per_page_budget) - used.get(pg, 0)
            if pg in stopped or budget <= 0:
                skip("budget" if pg not in stopped else "ai_unavailable", b)
                continue
            try:
                box = target_box(b, pages[pg - 1], lines, blocks)
                if pg not in word_cache:
                    word_cache[pg] = pdf.pages[pg - 1].extract_words()
                png, meta = render_masked_region(pdf.pages[pg - 1], box, word_cache[pg])
            except Skip as e:
                skip(e.reason, b)
                continue
            in_box = [l for l in lines if _inside(l, box)]
            item = {"page": pg, "kind": b["kind"], "path": "region", "trigger": reason, "asked": True, "adopted": False, "dpi": meta["dpi"]}
            try:
                ready()
                resp, tin, tout = ask(png, TABLE_SYSTEM if b["kind"] == "table" else CHART_SYSTEM, _ask_text(in_box, PROBLEM.get(reason, "구조 확인 필요")))
            except Exception as e:  # noqa: BLE001  (한도·키·시간 초과·호출 오류: 이전 블록을 그대로 두고 그 쪽 영역 호출을 멈춘다)
                stopped.add(pg)
                item.update({"asked": False, "result": "ai_error"})
                info["items"].append(item)
                info["skipped"]["ai_error"] = info["skipped"].get("ai_error", 0) + 1
                continue
            used[pg] = used.get(pg, 0) + 1
            info["attempted"] += 1
            info["calls"] += 1
            info["input_tokens"] += tin
            info["output_tokens"] += tout
            new, why = (validate_table if b["kind"] == "table" else validate_chart)(b, resp, in_box)
            if new is None:
                info["kept"] += 1
                item["result"] = why
            else:
                (_adopt_table if b["kind"] == "table" else _adopt_chart)(b, new)
                b["needs_review"] = [f for f in b["needs_review"] if f["code"] != "text_mismatch"]
                pl = {pg: lines}
                V.repair_text([b], pl)
                V.repair_words([b], pl)
                V.cross_check([b], pl)                                  # 교체한 블록도 같은 글자 대조를 다시 거친다
                info["adopted"] += 1
                item.update({"adopted": True, "result": "ok"})
            info["items"].append(item)
    return info
