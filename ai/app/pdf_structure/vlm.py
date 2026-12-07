"""구성 추출의 주역: 페이지 그림(숫자 가림)을 VLM 이 읽어 블록 구조 JSON 을 만든다. 코드는 검사·대조만 한다.

VLM 이 뽑는 것: 블록 종류(제목/문장/표/계층 목록/차트/각주/숫자 카드), 계층(I·II·III, 가·나·다, 중첩 불릿), 합쳐진 표 머리칸,
각주 연결(※, 1) 2)), 날짜 의미('26.11월 → 기준 월, 전년比 → 전년 동월 대비, 추정比 → 직전 추정 대비, 추이 → 최근 N개월).
숫자는 그림에서 칠해 보내고, VLM 은 숫자 칸을 null/{수치} 로만 돌려준다. 키 없음·상한·실패 시 호출 쪽이 코드 규칙으로 대체한다.
노란 표시(needs_review): 모델이 애매하다고 한 것 · pdfplumber 글자와 대조 실패 · 지표 사전에 없음 · 범위가 조직에 없음 · 날짜 해석.
"""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

from . import extract as X
from . import table_header as TH

VLM_KINDS = ("title", "paragraph", "table", "list", "footnote", "chart", "numbercard")
PROMPT_VERSION = "pdf-vlm-v7"
MAX_LINES_PER_PAGE = 200                                            # 이보다 줄이 많은 쪽은 줄 목록을 보내지 않는다(입력 토큰 폭증 방지)
MEANINGS = ("base_month", "yoy", "vs_estimate", "vs_plan", "vs_prev_month", "trend_n", "other")

SYSTEM = """당신은 보고서 그림(페이지 한 장)의 구성을 읽는 도우미다. 페이지 그림과, 있으면 코드가 뽑은 "줄 목록"을 받는다. 금액·비율 같은 숫자는 검게 가려져 있다(줄 목록에서는 {수치}).
줄 목록의 각 줄: id, text(글자), cells(간격이 큰 덩어리 수), size(글자 크기), bold, x(왼쪽 위치), x1(오른쪽 끝), top(위쪽 위치), cuts(있으면: 자를 위치 후보).
같은 높이에 있는 줄들이 서로 다른 칸(x 위치가 다름)이면 서로 다른 블록일 수 있다. 줄 id 로만 묶는다.
cuts 의 각 후보: n(후보 번호), l(후보 왼쪽 글자 앞부분), r(오른쪽 글자 앞부분), v=1(위아래 여러 줄에서 같은 자리에 이어진 후보: 경계일 가능성이 크다는 단서일 뿐 자동으로 자르지 않는다).
한 줄에 서로 다른 구역(나란한 칸·카드·제목)의 글자가 섞여 있을 때만 최상위 splits=[{"line":"L7","cuts":[1]}] 로 그 줄을 자른다. 자른 줄은 조각 L7a, L7b(왼쪽부터)가 되고, blocks 의 lines 에는 조각 이름을 쓴다(자르지 않은 줄은 숫자 id 그대로).
표의 열 간격도 후보로 나오지만 표 한 줄은 자르지 않는다. 의미를 보고 정한다. 후보 번호가 없는 줄은 자를 수 없다.
그림 속 내용을 위에서 아래(왼쪽에서 오른쪽) 순서의 블록으로 나눠 JSON 으로 돌려준다. 종류(kind):
 title(제목·소제목), paragraph(문장), table(표), list(번호·불릿·계층 목록), footnote(※·*·1) 2) 각주), chart(그래프: 막대·선·도넛·워터폴), numbercard(큰 숫자 한 개와 이름이 있는 카드).
공통: lines=이 블록이 차지하는 줄 id 목록(읽는 순서, id 숫자만), uncertain(true/false: 종류나 경계가 애매하면 true), uncertain_reason(짧게).
위치는 좌표로 적지 않는다(chart 는 예외: 아래). 박스는 코드가 lines 의 실제 글자 위치로 만든다.
줄 목록이 있으면: 모든 줄 id 는 블록 하나의 lines 에 정확히 한 번만 쓴다. 장식·로고·쪽 번호 줄은 최상위 ignored_lines 에 적는다. 글자·숫자는 lines 에 적지 않는다(id 만).
줄 목록이 없거나, 그림(차트 등)에 글자 줄이 없으면 lines 는 빈 배열로 두고 bbox=[x0,y0,x1,y1] (그림 크기를 1000 으로 본 상대 좌표)를 대신 적는다.
- title: text, level(1 문서 제목 / 2 소제목)
- paragraph: text
- table: rows(행 목록, 각 행은 칸 목록. 글자 칸은 그대로, 가려진 숫자 칸은 null), header_rows(머리줄 수), header_spans=[{"row":0,"col":1,"colspan":2,"rowspan":1}] (합쳐진 머리칸만; 병합된 머리 칸은 header_spans 에 반드시 적고, rows 의 모든 줄은 같은 칸 수로 맞춘다. 병합으로 가려진 칸은 null),
  date_labels=[{"text":"머리칸 글자","meaning":"base_month|yoy|vs_estimate|vs_plan|vs_prev_month|trend_n|other","n":숫자또는null}]
  (예: '26.11월 → base_month, 전년比 → yoy, 추정比 → vs_estimate, 계획比 → vs_plan, 전월比 → vs_prev_month, 최근 6개월 추이 → trend_n 에 n=6)
- list: items=[{"marker":"I." 또는 "가." 또는 "1." 또는 "•","text":...,"level":0|1|2}] (들여쓰기·기호로 계층을 읽는다: I·II·III > 가·나·다 > 불릿)
- footnote: marker(※, *, 1) 등), text, footnote_of(붙은 블록의 번호, blocks 배열 순서 0부터, 모르면 null)
- chart: chart_type(bar|line|donut|waterfall|other), title(있으면), categories(축 글자 목록), series(범례 글자 목록). 값은 적지 않는다. 축 글자·제목 줄이 줄 목록에 있으면 그 id 를 lines 에 넣는다.
  chart 는 lines 가 있어도 bbox=[x0,y0,x1,y1] (그림 크기를 1000 으로 본 상대 좌표)를 반드시 함께 적는다: 그래프 본체·축·눈금·범례·그래프에 속한 제목과 단위를 모두 감싸는 가장 작은 사각형. 그 아래의 독립 해설 문장, 옆의 표·다른 카드·다른 그래프는 넣지 않는다.
- numbercard: cards=[{"label":"카드 이름","unit":"단위 글자(억원 등)","delta_label":"전년比 같은 보조 글자 또는 null"}]. 숫자는 적지 않는다. 카드 이름 줄이 줄 목록에 있으면 그 id 를 lines 에 넣는다.
글자 속 금액·비율·건수 같은 숫자는 적지 말고 그 자리에 {수치} 라고 쓴다. 날짜(연·월·차)는 그대로 쓴다. 장식·로고·페이지 번호는 블록으로 만들지 않는다.
JSON 하나만: {"blocks":[{"kind":"title","lines":[0],"text":"...","level":1},...],"splits":[],"ignored_lines":[]}"""


def _norm(t: str) -> str:
    t = unicodedata.normalize("NFC", str(t or ""))
    t = re.sub(r"\{수치\}|[\s·•\-–—:：,.()\[\]※*<>]", "", t)
    return t.lower()


def _page_text(lines) -> str:
    return _norm(" ".join(X.mask(l.raw)[0] for l in lines))


def _texts(b: dict) -> list[str]:
    k = b["kind"]
    if k in ("title", "paragraph", "footnote"):
        return [b.get("text") or ""]
    if k == "table":
        return [c["text"] for r in b["table"]["rows"] for c in r if c["type"] == "text"]
    if k == "list":
        out = []

        def walk(items):
            for it in items:
                out.append(it["text"])
                walk(it.get("children") or [])
        walk(b["items"])
        return out
    if k == "chart":
        return list(b.get("categories") or []) + list(b.get("series") or [])
    if k == "numbercard":
        return [c.get("label") or "" for c in b.get("cards") or []]
    return []


def _present(t: str, page_norm: str) -> bool:
    n = _norm(t)
    if len(n) < 2:
        return True
    if n in page_norm:
        return True
    if len(n) <= 3:
        return False
    # 부분 일치: 가장 비슷한 같은 길이 구간과 비교(글자 한두 개 오독은 통과, 크게 다르면 실패)
    best = 0.0
    step = max(1, len(n) // 4)
    for i in range(0, max(1, len(page_norm) - len(n) + 1), step):
        best = max(best, SequenceMatcher(None, n, page_norm[i:i + len(n)]).ratio())
        if best >= 0.8:
            return True
    return False


def _pool(lines) -> list[str]:
    """PDF 글자 후보(줄 전체와 칸 하나하나, 숫자는 가림)."""
    out = []
    for l in lines:
        out.append(X.mask(l.raw)[0].strip())
        out += [X.mask(c["text"])[0].strip() for c in l.cells]
    more = []
    for t in out:                                                  # 목록 항목은 앞의 번호·글머리와 뒤의 숫자 자리를 뗀 글자로도 맞춰 본다('3. 일시적/정정 효과 {수치}' → '일시적/정정 효과')
        core = re.sub(r"\s*(\{수치\}\s*)+\S{0,3}$", "", re.sub(r"^\s*(?:\d+[.)]|[•·●○■□▪\-])\s*", "", t)).strip()
        if core and core != t:
            more.append(core)
    return [t for t in dict.fromkeys(out + more) if t]


def _best(t: str, pool: list[str]) -> tuple[str | None, float]:
    n = _norm(t)
    best, br = None, 0.0
    for p in pool:
        r = SequenceMatcher(None, n, _norm(p)).ratio()
        if r > br:
            best, br = p, r
    return best, br


def repair_text(blocks: list[dict], page_lines: dict[int, list], min_ratio: float = 0.62) -> int:
    """VLM 이 그림에서 잘못 읽은 글자를 PDF 에 실제로 있는 글자로 바로잡는다(구조는 VLM, 글자는 PDF). 반환: 고친 글자 수."""
    fixed = 0
    for b in blocks:
        lines = page_lines.get(b["page"])
        if not lines:
            continue
        pool = _pool(lines)

        def fix(t: str) -> str:
            nonlocal fixed
            if not t or len(_norm(t)) < 2 or _norm(t) in _page_text(lines):
                return t
            cand, r = _best(t, pool)
            if cand and r >= min_ratio:
                fixed += 1
                return cand
            return t
        k = b["kind"]
        if k in ("title", "paragraph", "footnote"):
            b["text"] = fix(b["text"])
        elif k == "table":
            for r in b["table"]["rows"]:
                for c in r:
                    if c["type"] == "text":
                        c["text"] = fix(c["text"])
        elif k == "list":
            def walk(items):
                for it in items:
                    it["text"] = fix(it["text"])
                    walk(it.get("children") or [])
            walk(b["items"])
    return fixed


_WORD = re.compile(r"[가-힣]{2,}")


def _page_words(lines) -> set[str]:
    return set(_WORD.findall(" ".join(X.mask(l.raw)[0] for l in lines)))


def _near_word(w: str, words: set[str]) -> str | None:
    """같은 길이이고 글자 대부분이 같은 PDF 단어가 하나뿐일 때만 그 단어(월정액↔원정액 같은 한두 글자 오독)."""
    if len(w) < 3:
        return None
    c = [p for p in words if len(p) == len(w) and SequenceMatcher(None, w, p).ratio() >= 0.6]
    return c[0] if len(c) == 1 else None


def repair_words(blocks: list[dict], page_lines: dict[int, list]) -> int:
    """글자 PDF 의 단어 사전으로 단어 단위 오독을 바로잡는다. 블록 전체가 길게 합쳐 읽혀 줄 단위 대조가 안 맞는 경우를 위한 보정. 반환: 고친 단어 수."""
    fixed = 0
    for b in blocks:
        lines = page_lines.get(b["page"])
        if not lines:
            continue
        words = _page_words(lines)

        def fx(t: str) -> str:
            nonlocal fixed

            def sub(m):
                nonlocal fixed
                w = m.group(0)
                if w in words:
                    return w
                n = _near_word(w, words)
                if n:
                    fixed += 1
                    return n
                return w
            return _WORD.sub(sub, t) if t else t
        k = b["kind"]
        if k in ("title", "paragraph", "footnote"):
            b["text"] = fx(b["text"])
        elif k == "table":
            for r in b["table"]["rows"]:
                for c in r:
                    if c["type"] == "text":
                        c["text"] = fx(c["text"])
        elif k == "list":
            def walk(items):
                for it in items:
                    it["text"] = fx(it["text"])
                    walk(it.get("children") or [])
            walk(b["items"])
    return fixed


def _best_rule_box(b: dict, rule_blocks: list[dict] | None) -> list | None:
    """같은 쪽·같은 종류의 규칙 블록 중 단어가 가장 겹치는 것(Jaccard >= 0.3)의 박스. 없거나, 비슷하게 겹치는 후보가 둘 이상이라 어느 쪽인지 모호하면 None
    (같은 머리글을 쓰는 비슷한 표 둘 중 엉뚱한 표의 박스를 쓰지 않는다)."""
    if not rule_blocks:
        return None
    mine = {w for t in _texts(b) for w in _WORD.findall(t or "")}
    if not mine:
        return None
    scored = []
    for r in rule_blocks:
        if r["kind"] != b["kind"] or r["page"] != b["page"]:
            continue
        theirs = {w for t in _texts(r) for w in _WORD.findall(t or "")}
        scored.append((len(mine & theirs) / max(1, len(mine | theirs)), r))
    if not scored:
        return None
    scored.sort(key=lambda x: -x[0])
    best_j, best = scored[0]
    if best_j < 0.3 or (len(scored) > 1 and scored[1][0] >= best_j - 0.08 and scored[1][0] >= 0.3):
        return None
    return list(best["bbox"])


def fill_missing_lines(missing: dict[int, list], page_lines: dict[int, list], rule_blocks: list[dict], pieces: dict[int, dict] | None = None) -> list[dict]:
    """VLM 이 어느 블록에도 넣지 않은 줄을 코드 규칙 블록으로 채우고 노란 표시(vlm_missed)를 붙인다.
    규칙 블록의 줄이 전부 빠진 줄이면 그 블록을, 규칙 블록과 맞지 않는 줄은 이어진 것끼리 문장 블록으로 만든다."""
    added: list[dict] = []
    for pg, ids in missing.items():
        left = set(ids)
        lines = {l.lid: l for l in page_lines.get(pg, [])}
        lines.update((pieces or {}).get(pg) or {})                    # 쪼갠 조각(이름 '7a')도 줄처럼 찾는다
        for r in rule_blocks:
            if r["page"] != pg or not r.get("line_ids") or not set(r["line_ids"]) <= left:
                continue
            nb = dict(r)
            nb["needs_review"] = list(r["needs_review"]) + [X._flag("vlm_missed", "읽기에서 빠진 글자를 찾아 넣은 부분이에요")]
            nb.update({"from_vlm": False, "from_rules_fill": True})
            added.append(nb)
            left -= set(r["line_ids"])
        run: list[int] = []
        for i in sorted(left, key=_key) + [None]:                      # 이어진 줄 번호끼리 한 문장 블록(조각은 따로)
            if i is not None and isinstance(i, int) and (not run or (isinstance(run[-1], int) and i == run[-1] + 1)):
                run.append(i)
                continue
            if run:
                ls = [lines[j] for j in run if j in lines]
                if ls:
                    text, cnt = X.mask(" ".join(l.raw for l in ls))
                    added.append({"kind": "paragraph", "page": pg, "bbox": X._bbox(ls), "text": text, "numbers_masked": cnt, "line_ids": list(run), "from_ai": True, "from_vlm": False, "from_rules_fill": True,
                                  "needs_review": [X._flag("vlm_missed", "읽기에서 빠진 글자를 문장으로 넣었어요. 종류를 확인해 주세요")]})
            run = [i] if i is not None else []
    return added


def snap_bboxes(blocks: list[dict], page_lines: dict[int, list], page_dims: dict[int, tuple[float, float]], rule_blocks: list[dict] | None = None) -> int:
    """모델이 그린 박스는 글자 위치와 어긋나기 쉽다(특히 세로). 박스 위치의 근거는 모델 좌표가 아니라 PDF 줄 좌표다.
    표·목록은 글자가 가장 많이 겹치는 규칙 블록의 박스를 쓰고, 나머지 글자 블록은 '글자 내용 + 읽는 순서'로 줄을 배정해 그 줄들의 합집합으로 맞춘다.
    끝내 맞추지 못한 블록은 규칙 박스로 대체하거나 box_unresolved 플래그를 단다(경고 없이 떠다니는 박스 금지). 반환: 맞춘 블록 수."""
    SNAP = ("title", "paragraph", "footnote", "table", "list")
    done: set[int] = set()
    exact = {id(b) for b in blocks if b.get("line_ids")}               # 줄 번호로 박스를 만든 블록은 이미 정확하다: 맞출 대상이 아니고, 그 영역의 줄은 다른 블록에 배정하지 않는다
    for b in blocks:                                                   # 표·목록: 같은 쪽의 규칙 블록 중 글자가 가장 겹치는 것의 박스
        if id(b) not in exact and b["kind"] in ("table", "list"):
            fb = _best_rule_box(b, rule_blocks)
            if fb is not None:
                b["bbox"] = fb
                done.add(id(b))
    by_page: dict[int, list[dict]] = {}
    for b in blocks:
        if id(b) not in done and id(b) not in exact and b["kind"] in SNAP:
            by_page.setdefault(b["page"], []).append(b)
    for pg, bs in by_page.items():
        lines = page_lines.get(pg) or []
        taken = [b["bbox"] for b in blocks if (id(b) in done or id(b) in exact) and b["page"] == pg]      # 이미 맞춘 영역의 줄은 다시 배정하지 않는다
        words = {id(b): {w for t in _texts(b) for w in _WORD.findall(t or "")} for b in bs}
        got: dict[int, list] = {id(b): [] for b in bs}
        cursor = 0                                                     # 줄이 배정된 가장 뒤 블록 순번. 앞 순번으로 되돌아가 배정하지 않는다(읽는 순서)
        for l in lines:
            cy = (l.top + l.bottom) / 2
            if any(t[1] <= cy <= t[3] for t in taken):
                continue
            lw = _WORD.findall(X.mask(l.raw)[0].replace("{수치}", " "))
            if not lw:
                continue
            best, bf, bi = None, 0.0, -1
            for i in range(cursor, len(bs)):
                frac = sum(1 for w in lw if w in words[id(bs[i])]) / len(lw)
                if frac > bf:                                          # 같은 값이면 앞 순번(현재 위치에 가까운 쪽)을 쓴다
                    best, bf, bi = bs[i], frac, i
            if best is not None and bf >= 0.7:
                got[id(best)].append(l)
                cursor = bi
        for b in bs:
            hit = got[id(b)]
            if hit:
                b["bbox"] = [round(min(l.x0 for l in hit) - 2, 1), round(min(l.top for l in hit) - 2, 1), round(max(l.x1 for l in hit) + 2, 1), round(max(l.bottom for l in hit) + 2, 1)]
                done.add(id(b))
                continue
            fb = _best_rule_box(b, rule_blocks)
            if fb is not None:
                b["bbox"] = fb
                done.add(id(b))
            elif not any(f["code"] == "box_unresolved" for f in b["needs_review"]):
                b["needs_review"].append(X._flag("box_unresolved", "표시된 영역이 실제 글자 위치와 조금 어긋날 수 있어요"))
    return len(done)


def cross_check(blocks: list[dict], page_lines: dict[int, list]) -> None:
    """VLM 이 읽은 글자를 pdfplumber 글자와 대조한다(글자 PDF 에서만). 맞지 않는 블록은 노란 표시."""
    for b in blocks:
        lines = page_lines.get(b["page"])
        if not lines:
            continue
        pn = _page_text(lines)
        bad = [t for t in _texts(b) if t and not _present(t, pn)]
        words = _page_words(lines)
        odd = sorted({w for t in _texts(b) for w in _WORD.findall(t or "") if w not in words})     # PDF 에 없는 단어(1~2글자 오독도 잡는다)
        if not bad and odd and b["kind"] not in ("chart", "numbercard"):
            b["needs_review"].append(X._flag("text_mismatch", f"원본과 다르게 읽힌 글자가 있을 수 있어요(예: ‘{odd[0]}’{', ‘' + odd[1] + '’' if len(odd) > 1 else ''})", {"words": odd[:12]}))
        if bad:
            b["needs_review"].append(X._flag("text_mismatch", f"원본과 다르게 읽힌 글자가 있을 수 있어요(예: ‘{bad[0][:20]}’)", {"words": [t[:30] for t in bad[:6]]}))


def semantic_flags(blocks: list[dict], known: dict) -> None:
    """지표 사전·조직 범위·날짜 해석을 확인해 노란 표시를 붙인다. known = {metrics, orgs(이름·코드), months[(y,m)]}"""
    metrics = {_norm(m) for m in known.get("metrics", [])}
    orgs = {_norm(o) for o in known.get("orgs", [])}
    for b in blocks:
        if b["kind"] != "table":
            continue
        t = b["table"]
        hr = t["header_rows"]
        labels = [r[0]["text"] for r in t["rows"][hr:] if r and r[0]["type"] == "text"]
        unknown = [l for l in labels if _norm(l) and _norm(l) not in metrics and _norm(l) not in orgs and not _norm(l).startswith(("합계", "소계", "총계")) and _norm(l) != "계" and "전사" not in l]
        org_like = [l for l in labels if re.search(r"사업부|본부|팀|부문", l)]
        miss_org = [l for l in org_like if _norm(l) not in orgs]
        if miss_org:
            b["needs_review"].append(X._flag("scope_unknown", f"조직 목록에 없는 이름: {', '.join(miss_org[:4])}"))
        miss_metric = [l for l in unknown if l not in miss_org]
        if miss_metric and metrics:
            b["needs_review"].append(X._flag("metric_unknown", f"채울 수 없는 항목 이름: {', '.join(miss_metric[:4])}"))
        for d in b.get("date_labels") or []:
            if d.get("meaning") == "other" or d.get("meaning") not in MEANINGS:
                b["needs_review"].append(X._flag("date_semantics", f"‘{str(d.get('text'))[:12]}’가 어느 달을 뜻하는지 정하지 못했어요"))


def lead_header_rows(rows: list, hr: int) -> int:
    """머리줄 수 보정: 맨 위에서부터 숫자 칸이 하나도 없는 줄은 머리줄로 본다(두 줄짜리 머리를 한 줄로 읽은 경우)."""
    n = 0
    for r in rows:
        if any(c.get("type") == "number" for c in r):
            break
        n += 1
    return max(hr, min(n, max(1, len(rows) - 1)))


_IGNORABLE = re.compile(r"[\s\d.,%+\-−–△▲▼/()'~:]*")


def _ignorable(raw: str) -> bool:
    """VLM 이 블록에 넣지 않고 무시해도 되는 줄: 숫자·기호뿐인 줄(쪽 번호 '- 1 -', 차트 눈금·데이터 라벨)."""
    return bool(_IGNORABLE.fullmatch(raw or ""))


_BOX_WHY = "표시된 영역이 실제 글자 위치와 조금 어긋날 수 있어요"
_SNAPPABLE = ("title", "paragraph", "footnote", "table", "list")


def _vlm_bbox(g: dict, W: float, H: float) -> list[float] | None:
    bb = g.get("bbox")
    if isinstance(bb, list) and len(bb) == 4 and all(isinstance(v, (int, float)) for v in bb):
        x0, y0, x1, y1 = [max(0.0, min(1000.0, float(v))) for v in bb]
        return [round(x0 / 1000 * W, 1), round(y0 / 1000 * H, 1), round(max(x1, x0 + 1) / 1000 * W, 1), round(max(y1, y0 + 1) / 1000 * H, 1)]
    return None


CHART_MIN_PT = 20.0                                                 # 차트 시각 박스의 한 변 최소 길이
CHART_MAX_PAGE_FRAC = 0.85                                          # 쪽의 85% 이상이면 쪽 전체나 다름없어 믿지 않는다
CHART_TEXT_OVERLAP = 0.5                                            # 시각 박스가 자기 글자 박스와 이만큼은 겹쳐야 같은 차트다
ENGULF_MIN_LINES = 3                                                # 차트 글자 박스 안에 이 줄 수 이상의 다른 글 블록이 들어와 있으면 독립 해설이 섞인 것(1~2줄은 범례·축 이름 조각일 수 있다)


def chart_visual_box(g: dict, line_box: list[float], W: float, H: float) -> tuple[list[float] | None, bool]:
    """차트의 시각 박스(VLM 이 그림에서 본 본체·축·범례·제목·단위 영역)를 검증한다.

    Args: g VLM 블록(bbox 는 그림 크기 1000 기준), line_box 연결된 글자 줄의 합집합(pt), W·H 쪽 크기(pt).
    Returns: (검증된 박스 또는 None, VLM 이 박스를 줬는지). 박스가 쪽 밖·쪽 전체·너무 작음·자기 글자와 안 겹침이면 None.
    Raises: 없음. Side Effects: 없음. 통과한 박스는 글자 줄 박스와 합쳐 글자가 밖으로 남지 않게 한다.
    """
    vb = _vlm_bbox(g, W, H)
    if vb is None:
        return None, False
    w, h = vb[2] - vb[0], vb[3] - vb[1]
    if w < CHART_MIN_PT or h < CHART_MIN_PT or w * h >= CHART_MAX_PAGE_FRAC * W * H:
        return None, True
    ix, iy = min(vb[2], line_box[2]) - max(vb[0], line_box[0]), min(vb[3], line_box[3]) - max(vb[1], line_box[1])
    area = max(1e-6, (line_box[2] - line_box[0]) * (line_box[3] - line_box[1]))
    if ix <= 0 or iy <= 0 or ix * iy / area < CHART_TEXT_OVERLAP:
        return None, True
    return [round(min(vb[0], line_box[0]), 1), round(min(vb[1], line_box[1]), 1), round(max(vb[2], line_box[2]), 1), round(max(vb[3], line_box[3]), 1)], True


def _overlaps(a: list[float], b: list[float]) -> bool:
    return min(a[2], b[2]) - max(a[0], b[0]) > 0 and min(a[3], b[3]) - max(a[1], b[1]) > 0


def clip_to_neighbors(vb: list[float], line_box: list[float], blocks: list[dict], me: dict) -> list[float] | None:
    """VLM 이 그린 차트 박스는 위치가 어긋나기 쉽다(위쪽 카드·아래 해설까지 번진다). 이웃 블록과 겹친 쪽을 잘라낸다.

    이웃이 차트 자기 글자 박스(line_box) 위·아래·왼쪽·오른쪽에 있으면 그 변만 이웃 앞에서 멈춘다. 이웃이 차트 글자 박스 안으로 들어와 있으면
    (표·카드·3줄 이상 글) 같은 차트인지 알 수 없어 None(박스를 믿지 않는다). 1~2줄 글(범례·축 이름 조각)은 차트 안의 요소로 보고 무시한다.
    Args: vb 검증된 시각 박스(pt), line_box 연결된 글자 줄 박스, blocks 같은 쪽 블록(차트 포함), me 대상 차트 블록.
    Returns: 잘린 박스(글자 박스와 합쳐 글자가 밖에 남지 않게 함) 또는 None. Raises: 없음. Side Effects: 없음.
    """
    x0, y0, x1, y1 = vb
    for o in blocks:
        if o is me or o["page"] != me["page"] or not o.get("bbox") or not (o.get("line_ids") or o["kind"] == "chart"):
            continue
        ob = o["bbox"]
        if not _overlaps([x0, y0, x1, y1], ob):
            continue
        if _overlaps(line_box, ob):
            if o["kind"] in ("table", "numbercard", "chart") or len(o.get("line_ids") or []) >= ENGULF_MIN_LINES:
                return None
            continue
        if ob[3] <= line_box[1] + 1:
            y0 = max(y0, ob[3] + 1)
        elif ob[1] >= line_box[3] - 1:
            y1 = min(y1, ob[1] - 1)
        elif ob[2] <= line_box[0] + 1:
            x0 = max(x0, ob[2] + 1)
        elif ob[0] >= line_box[2] - 1:
            x1 = min(x1, ob[0] - 1)
        else:
            return None
    return [round(min(x0, line_box[0]), 1), round(min(y0, line_box[1]), 1), round(max(x1, line_box[2]), 1), round(max(y1, line_box[3]), 1)]


_LN = re.compile(r"^L?(\d+)([a-z]?)$")


def _lid(name) -> int:
    return name if isinstance(name, int) else int(name[:-1])


def _key(name) -> tuple:
    return (name, "") if isinstance(name, int) else (int(name[:-1]), name[-1])


def _parse_name(v):
    """int / 'L7' / '7' / 'L7a' → (줄 번호, 조각 글자). 알아볼 수 없으면 None."""
    if isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v, ""
    m = _LN.match(v.strip()) if isinstance(v, str) else None
    return (int(m.group(1)), m.group(2)) if m else None


def _make_pieces(splits, by_id: dict) -> tuple[dict, list]:
    """AI 의 splits 를 검사해 조각을 만든다. 없는 줄·없는 후보 번호는 버리고 invalid 로 알린다. 반환: ({줄번호: [조각]}, 잘못된 요청의 줄 번호 목록(알 수 없으면 -1))."""
    pieces, invalid = {}, []
    if splits in (None, []):
        return pieces, invalid
    if not isinstance(splits, list):
        return pieces, [-1]
    for sp in splits:
        pn = _parse_name(sp.get("line")) if isinstance(sp, dict) else None
        if pn is None or pn[1] or pn[0] not in by_id or not isinstance(sp.get("cuts"), list):
            invalid.append(pn[0] if pn and pn[0] in by_id else -1)
            continue
        l = by_id[pn[0]]
        have = {c["cut"] for c in l.cuts}
        good = sorted({c for c in sp["cuts"] if isinstance(c, int) and not isinstance(c, bool) and c in have})
        if len(good) != len(sp["cuts"]):
            invalid.append(l.lid)
        if not good or l.lid in pieces:
            continue
        ps = X.split_line(l, good)
        if len(ps) > 1:
            pieces[l.lid] = ps
    return pieces, invalid


def _expand(v, by_id: dict, pieces: dict, by_name: dict, invalid: list) -> list:
    """블록의 lines 항목 하나 → 줄(또는 조각) 이름 목록. 쪼갠 줄을 통째로 쓰면 모든 조각, 쪼개지 않은 줄의 조각 이름을 쓰면 줄 전체(+무효 표시)."""
    pn = _parse_name(v)
    if pn is None or pn[0] not in by_id:
        return []
    lid, ch = pn
    if not ch:
        return [p.name for p in pieces[lid]] if lid in pieces else [lid]
    if f"{lid}{ch}" in by_name:
        return [f"{lid}{ch}"]
    invalid.append(lid)
    return [p.name for p in pieces[lid]] if lid in pieces else [lid]


def table_from_group(g: dict) -> tuple[dict, list[dict], list[dict]]:
    """VLM 표 JSON 한 개(rows·header_rows·header_spans·date_labels) → (표 구조, 노란 표시, 날짜 라벨). 형식이 어긋나면 ValueError.
    페이지 읽기와 영역 다시 읽기가 같은 코드를 쓴다(숫자 칸은 값 없이 'number', 글자는 코드가 한 번 더 숫자를 가린다)."""
    flags: list[dict] = []
    rows = g.get("rows")
    if not isinstance(rows, list) or not rows or not all(isinstance(r, list) for r in rows):
        raise ValueError("표 행 형식 오류")
    n = max(len(r) for r in rows)
    cells = [[({"type": "number"} if (c is None or (isinstance(c, str) and (X.NUM_CELL.match(c.strip()) or c.strip() == "{수치}"))) else {"type": "text", "text": X.mask(str(c))[0]}) for c in (X.cell_value(v) for v in r)] for r in rows]
    if any(len(r) != n for r in rows):
        flags.append(X._flag("table_alignment", "줄마다 칸 수가 달라요"))
    hr = g.get("header_rows") if isinstance(g.get("header_rows"), int) else 1
    unit = next((c["text"] for r in cells[:2] for c in r if c["type"] == "text" and "단위" in c["text"]), None)
    table = {"columns": n, "header_rows": lead_header_rows(cells, max(0, min(hr, len(rows) - 1))), "unit_hint": unit, "rows": cells,
             "number_cells": sum(c["type"] == "number" for r in cells for c in r)}
    spans = [s for s in (g.get("header_spans") or []) if isinstance(s, dict) and isinstance(s.get("row"), int) and isinstance(s.get("col"), int)]
    if spans:
        table["header_spans"] = [{"row": s["row"], "col": s["col"], "colspan": int(s.get("colspan") or 1), "rowspan": int(s.get("rowspan") or 1)} for s in spans]
    lay = TH.header_layout(cells, table["header_rows"], table.get("header_spans"))       # 머리 격자(병합 반영): 화면은 이 격자로 머리를 그린다
    table["header_grid"], table["header_cells"] = lay["grid"], lay["cells"]
    if lay["ambiguous"] and table["header_rows"] > 1:
        flags.append(X._flag("header_ambiguous", "표 머리가 여러 줄이라 열 이름을 확정하지 못했어요. 열 이름을 확인해 주세요"))
    labels = [{"text": str(d.get("text") or ""), "meaning": d.get("meaning") if d.get("meaning") in MEANINGS else "other", "n": d.get("n") if isinstance(d.get("n"), int) else None}
              for d in (g.get("date_labels") or []) if isinstance(d, dict)]
    return table, flags, labels


def build_blocks(out: dict, page: dict, lines: list | None = None, report: dict | None = None) -> list[dict]:
    """VLM JSON 한 쪽 → 블록. 형식이 어긋나면 ValueError(그 쪽은 코드 규칙으로 대체).
    박스는 VLM 이 알려 준 줄 id 들의 실제 PDF 좌표 합집합으로 만든다(VLM 좌표는 글자 줄이 없는 블록에만 쓴다).
    report 를 주면 줄 검증 결과를 채운다: {"missing": 어느 블록에도 없는 줄 id, "overlap": 여러 블록에 걸친 줄 id}."""
    groups = out.get("blocks")
    if not isinstance(groups, list) or not groups:
        raise ValueError("blocks 가 없음")
    W, H = page["width"], page["height"]
    by_id = {l.lid: l for l in (lines or [])}
    pieces, invalid = _make_pieces(out.get("splits"), by_id)           # 줄 번호 → 조각 목록(쪼갠 줄만)
    by_name: dict = {i: l for i, l in by_id.items() if i not in pieces}
    by_name.update({p.name: p for ps in pieces.values() for p in ps})
    owner: dict = {}                                                   # 줄(또는 조각) 이름 → 먼저 배정한 블록 순번
    overlap: list = []
    res = []
    for gi, g in enumerate(groups):
        if not isinstance(g, dict) or g.get("kind") not in VLM_KINDS:
            raise ValueError("블록 종류 형식 오류")
        k = g["kind"]
        ids, dup = [], []
        for v in (g.get("lines") or []) if isinstance(g.get("lines"), list) else []:
            for nm in _expand(v, by_id, pieces, by_name, invalid):
                if nm in ids:
                    continue
                if nm in owner:
                    dup.append(nm)                                     # 먼저 배정된 블록이 갖는다
                else:
                    ids.append(nm)
        for v in ids:
            owner[v] = gi
        overlap += dup
        if ids:
            bbox = X._bbox([by_name[i] for i in ids])
        else:
            bbox = _vlm_bbox(g, W, H) or [0.0, 0.0, W, H]
        b = {"kind": k, "page": page["page"], "bbox": bbox, "needs_review": [], "line_ids": ids, "from_ai": True, "from_vlm": True, "_g": [gi]}      # _g: 이 블록이 나온 AI 묶음 번호(블록 정리가 합쳐도 이어진다. 확인 루프가 쓰고 마지막에 지운다)
        if dup:
            b["needs_review"].append(X._flag("kind_ambiguous", "한 줄이 두 영역에 걸쳐 있어요"))
        if not ids and (not by_id or k not in _SNAPPABLE):             # 글자 줄이 없는 쪽·차트 등은 VLM 좌표 그대로라 위치를 보증할 수 없다(글자 블록은 뒤의 snap 이 맞추거나 표시)
            b["needs_review"].append(X._flag("box_unresolved", _BOX_WHY))
        if g.get("uncertain") is True:
            b["needs_review"].append(X._flag("vlm_uncertain", "확실하지 않아요: " + str(g.get("uncertain_reason") or "이유를 알 수 없음")[:60]))
        if k in ("title", "paragraph", "footnote"):
            text, cnt = X.mask(str(g.get("text") or ""))
            if not text.strip():
                raise ValueError("글자가 없는 블록")
            b.update({"text": text, "numbers_masked": cnt})
            if k == "title":
                b["level"] = 1 if g.get("level") == 1 else 2
            if k == "footnote":
                b.update({"marker": str(g.get("marker") or "※")[:4], "link": None, "_tgt": g.get("footnote_of")})
        elif k == "table":
            tbl, flags, labels = table_from_group(g)
            b["table"], b["date_labels"] = tbl, labels
            b["needs_review"].extend(flags)
        elif k == "list":
            items = g.get("items")
            if not isinstance(items, list) or not items:
                raise ValueError("목록 항목 없음")
            tree, stack = [], []
            for it in items:
                if not isinstance(it, dict):
                    raise ValueError("목록 항목 형식 오류")
                raw_t = str(it.get("text") or "").strip()
                mk = str(it.get("marker") or "").strip()
                if mk and raw_t.startswith(mk):                          # 모델이 번호를 marker 와 text 에 두 번 적은 경우('1. 1. …')
                    raw_t = raw_t[len(mk):].strip()
                raw_t = re.sub(r"^[•·●○■□▪]\s*", "", raw_t)               # 번호 뒤에 남은 글머리 기호
                text, cnt = X.mask(raw_t)
                lv = it.get("level") if it.get("level") in (0, 1, 2) else 0
                node = {"text": text, "marker": str(it.get("marker") or "•")[:4], "level": 0, "children": [], "numbers_masked": cnt}
                lv = min(lv, len(stack))
                if lv == 0 or not stack:
                    tree.append(node)
                    stack = [node]
                else:
                    node["level"] = lv
                    stack[lv - 1]["children"].append(node)
                    stack = stack[:lv] + [node]
            b["items"] = tree
        elif k == "chart":
            b.update({"chart_type": g.get("chart_type") if g.get("chart_type") in ("bar", "line", "donut", "waterfall") else "other", "title": str(g.get("title") or "")[:80],
                      "categories": [str(x)[:30] for x in (g.get("categories") or [])][:40], "series": [str(x)[:30] for x in (g.get("series") or [])][:10]})
            if ids:                                                    # 글자 줄이 있어도 차트 본체는 글자가 없는 영역이다: 검증된 시각 박스를 보존하고, lines 는 글자 연결에만 쓴다
                vbox, gave = chart_visual_box(g, bbox, W, H)
                if vbox is not None:
                    b["bbox"], b["visual_bbox"] = vbox, vbox
                elif gave:
                    b["needs_review"].append(X._flag("box_unresolved", "차트 그림 영역을 확정하지 못해 글자 위치로만 표시했어요. 영역을 확인해 주세요"))
        else:
            cards = [{"label": str(c.get("label") or "")[:40], "unit": str(c.get("unit") or "")[:10], "delta_label": (str(c.get("delta_label"))[:20] if c.get("delta_label") else None)}
                     for c in (g.get("cards") or []) if isinstance(c, dict)]
            if not cards:
                raise ValueError("카드 없음")
            b["cards"] = cards
        res.append(b)
    for b in res:                                                      # 차트 시각 박스는 이웃 블록(카드·표·해설·다른 차트) 앞에서 멈춘다. 이웃이 차트 글자 안으로 들어와 있으면 믿지 않고 글자 위치 박스로 되돌린다(확인 필요)
        vb = b.get("visual_bbox")
        if not vb:
            continue
        lb = X._bbox([by_name[i] for i in b["line_ids"]])
        clipped = clip_to_neighbors(vb, lb, res, b)
        if clipped is None:
            b.pop("visual_bbox")
            b["bbox"] = lb
            b["needs_review"].append(X._flag("box_unresolved", "차트 영역이 옆의 표나 해설과 겹쳐 글자 위치로만 표시했어요. 영역을 확인해 주세요"))
        else:
            b["bbox"] = b["visual_bbox"] = clipped
    lid_owner: dict[int, set] = {}                                     # 줄 번호 → 그 줄(또는 조각)을 가진 블록들(조각은 서로 다른 블록에 갈 수 있다)
    for nm, gi in owner.items():
        lid_owner.setdefault(_lid(nm), set()).add(gi)
    for gi, b in enumerate(res):                                       # 줄이 떨어져 있으면(사이에 다른 블록의 줄이 끼어 있음) 박스가 넓어진다 → 확인 요청
        ls_ = sorted({_lid(n) for n in b["line_ids"]})
        if len(ls_) < 2:
            continue
        own = [by_id[i] for i in ls_ if i in by_id]
        x_lo = min((l.x0 for l in own), default=None)
        x_hi = max((l.x1 for l in own), default=None)

        def _really_between(i: int) -> bool:                           # 줄 번호상으로는 사이지만, 다른 칸(가로 범위가 안 겹침)이면 실제로 끼어든 게 아니다(여러 단 레이아웃의 흔한 오탐)
            owners = lid_owner.get(i, set())
            if not owners or gi in owners:
                return False
            line = by_id.get(i)
            if line is None or x_lo is None:
                return True
            return not (line.x1 < x_lo or line.x0 > x_hi)
        if any(_really_between(i) for i in range(ls_[0], ls_[-1] + 1)):
            b["needs_review"].append(X._flag("kind_ambiguous", "다른 내용이 사이에 끼어 영역이 넓게 잡혔어요. 묶음을 확인해 주세요"))
    if invalid:
        bad = set(invalid)
        hit = [b for b in res if any(_lid(n) in bad for n in b["line_ids"])] or res[:1]
        for b in hit:
            b["needs_review"].append(X._flag("split_invalid", "줄을 나누려던 시도가 맞지 않아 그대로 두었어요"))
    if report is not None:
        ignored = {v for v in (out.get("ignored_lines") or []) if isinstance(v, int) and v in by_id and _ignorable(by_id[v].raw)} if isinstance(out.get("ignored_lines"), list) else set()      # 쪽 번호·숫자뿐인 줄(차트 눈금·데이터 라벨)만 무시 허용. 글자가 있는 머리말·꼬리말은 놓친 줄로 보고 채워 표시한다
        report["missing"] = sorted((nm for nm in by_name if nm not in owner and _lid(nm) not in ignored), key=_key)
        report["overlap"] = sorted(set(overlap), key=_key)
        report["split_invalid"] = sorted(set(invalid))
        report["pieces"] = {p.name: p for ps in pieces.values() for p in ps}
    return res


# ---------------- 박스 확인 루프 ----------------
# 박스를 만든 뒤 박스 그림을 AI 가 보고 점검하고, 문제가 있는 블록(과 주변 블록)만 줄 목록·후보로 다시 묻는다. 좌표·숫자는 주고받지 않는다. 박스는 매번 코드가 줄 좌표로 다시 만든다.
REVIEW_TYPES = ("merge_columns", "split_needed", "wrong_kind", "missing_lines", "should_merge")
REVIEW_PAD_PT = 10.0                                               # 문제 블록의 '주변'으로 보는 거리(pt): 박스를 이만큼 넓혀 겹치는 블록

REVIEW_SYSTEM = """당신은 보고서 페이지의 블록 박스를 점검하는 도우미다. 페이지 그림에는 박스(파랑=문제 표시 없음, 노랑=확인 필요)와 박스 왼쪽 위의 블록 번호가 그려져 있다(숫자는 검게 가려져 있다). 블록 목록(번호, 종류, 줄 이름, 글자 앞부분)도 받는다.
박스가 알맞은지 보고 문제만 적는다. type:
 merge_columns(나란한 서로 다른 칸·카드·단이 한 박스에 합쳐졌다), split_needed(한 줄 안에 서로 다른 구역의 글자가 섞여 줄을 쪼개야 한다), should_merge(한 덩어리가 박스 둘 이상으로 갈라졌다), wrong_kind(종류가 그림과 다르다), missing_lines(박스에 들어가지 않은 글자가 있다).
좌표·숫자·글자를 적지 않는다. block 은 그림에 적힌 블록 번호, reason 은 짧게.
JSON 하나만: {"issues":[{"block":3,"type":"merge_columns","reason":"..."}]}. 문제가 없으면 {"issues":[]}."""


def _label(nm) -> str:
    return f"L{nm}"


def _block_rows(built: list[dict], by_name: dict) -> str:
    rows = []
    for n, b in enumerate(built, 1):
        ids = b["line_ids"]
        head = X.mask_all(by_name[ids[0]].raw)[:20] if ids and ids[0] in by_name else ""
        rows.append({"n": n, "kind": b["kind"], "lines": [_label(i) for i in ids[:12]] + (["…"] if len(ids) > 12 else []), "head": head, "yellow": bool(b["needs_review"])})
    import json
    return json.dumps(rows, ensure_ascii=False)


def _flag_count(built: list[dict], rep: dict) -> int:
    """'나쁨'의 기준: 검증 플래그 수(블록의 노란 표시 + 놓친 줄 + 겹친 줄 + 잘못된 쪼개기 요청)."""
    return sum(len(b["needs_review"]) for b in built) + len(rep.get("missing") or []) + len(rep.get("overlap") or []) + len(rep.get("split_invalid") or [])


def _issues(resp: dict, n_blocks: int) -> list[dict]:
    out = []
    for it in (resp.get("issues") if isinstance(resp, dict) and isinstance(resp.get("issues"), list) else []):
        if isinstance(it, dict) and isinstance(it.get("block"), int) and not isinstance(it.get("block"), bool) and 1 <= it["block"] <= n_blocks and it.get("type") in REVIEW_TYPES:
            out.append({"block": it["block"], "type": it["type"], "reason": X.mask_all(str(it.get("reason") or ""))[:60]})
    return out


def _near(built: list[dict], idx: set[int]) -> set[int]:
    """문제 블록 + 읽는 순서로 앞뒤 블록 + 박스를 REVIEW_PAD_PT 만큼 넓혔을 때 겹치는 블록(줄이 있는 블록만)."""
    keep = set(idx)
    for i in idx:
        keep |= {i - 1, i + 1}
        x0, y0, x1, y1 = built[i]["bbox"]
        for j, b in enumerate(built):
            a0, b0, a1, b1 = b["bbox"]
            if a0 <= x1 + REVIEW_PAD_PT and a1 >= x0 - REVIEW_PAD_PT and b0 <= y1 + REVIEW_PAD_PT and b1 >= y0 - REVIEW_PAD_PT:
                keep.add(j)
    return {i for i in keep if 0 <= i < len(built) and built[i]["line_ids"]}


def _merge(out: dict, affected: set[int], aff_lids: set[int], new: dict) -> dict:
    """다시 받은 답으로 해당 블록들만 갈아 끼운다. 새 답이 영향 범위 밖의 줄을 쓰면 그 줄은 버린다(다른 블록을 건드리지 않는다)."""
    groups = out["blocks"]
    fresh = []
    for g in (new.get("blocks") if isinstance(new.get("blocks"), list) else []):
        if not isinstance(g, dict):
            continue
        ls = [v for v in (g.get("lines") if isinstance(g.get("lines"), list) else []) if (pn := _parse_name(v)) and pn[0] in aff_lids]
        if ls:
            fresh.append({**g, "lines": ls})
    at = sum(1 for i in range(min(affected)) if i not in affected)
    kept = [g for i, g in enumerate(groups) if i not in affected]
    sp_old = [x for x in (out.get("splits") if isinstance(out.get("splits"), list) else []) if isinstance(x, dict) and (pn := _parse_name(x.get("line"))) and pn[0] not in aff_lids]
    sp_new = [x for x in (new.get("splits") if isinstance(new.get("splits"), list) else []) if isinstance(x, dict) and (pn := _parse_name(x.get("line"))) and pn[0] in aff_lids]
    return {**out, "blocks": kept[:at] + fresh + kept[at:], "splits": sp_old + sp_new}


def review_loop(page: dict, lines: list, out: dict, built: list[dict], rep: dict, png: bytes, *, review, reask, max_rounds: int, ready, defer=None) -> tuple[list[dict], dict, dict]:
    """박스 확인 루프. 문제가 없거나 재질문이 max_rounds 회에 이르면 멈춘다(0 이면 호출하지 않는다).
    review(png, text)->(json,tin,tout), reask(png, lines, note)->(json,tin,tout). ready() 는 키·하루 한도를 확인하고 막히면 예외 → 루프 없이 지금 결과로 끝낸다.
    defer(block, issue)->bool: 페이지 전체 재질문 대신 영역 재질문(region_reask)으로 다룰 문제(예: 그래프 범주 글자가 박스 밖). 이번 점검의 문제가 모두 여기에 해당하면 페이지 재질문을 하지 않고 표시만 남긴다.
    재질문 결과가 이전보다 나쁘면(플래그 수 증가) 이전 결과를 유지한다. 끝까지 남은 문제는 블록에 review_unresolved 를 단다.
    반환: (블록 목록, 줄 검증 결과 rep, 루프 정보 info)."""
    from .box_draw import draw_boxes
    info = {"rounds": 0, "review_calls": 0, "reask_calls": 0, "input_tokens": 0, "output_tokens": 0, "issues_found": 0, "unresolved": 0, "reverted": 0, "stopped": ""}
    if max_rounds <= 0 or review is None or reask is None or not lines:
        return built, rep, info
    issues: list[dict] = []
    for rnd in range(max_rounds + 1):
        by_name = {l.lid: l for l in lines}
        by_name.update(rep.get("pieces") or {})
        try:
            ready()
            text = "블록 목록:\n" + _block_rows(built, {**by_name}) + "\n그림의 박스를 점검해 주세요."
            resp, tin, tout = review(draw_boxes(png, page["width"], built), text)
        except Exception as e:  # noqa: BLE001  (한도·키·호출 실패: 루프 없이 지금 결과로 끝낸다)
            info["stopped"] = str(e)[:80] or type(e).__name__
            break
        info["review_calls"] += 1
        info["input_tokens"] += tin
        info["output_tokens"] += tout
        issues = _issues(resp, len(built))
        info["issues_found"] += len(issues)
        if not issues or rnd == max_rounds:
            break
        if defer is not None and all(defer(built[it["block"] - 1], it) for it in issues):          # 영역 재질문이 맡을 문제뿐이면 페이지 전체 이미지를 다시 보내지 않는다
            info["deferred"] = info.get("deferred", 0) + len(issues)
            break
        idx = _near(built, {it["block"] - 1 for it in issues})
        aff_lids = {_lid(n) for i in idx for n in built[i]["line_ids"]} | {_lid(n) for n in rep.get("missing") or [] if any(it["type"] == "missing_lines" for it in issues)}
        affected = {g for i in idx for g in built[i].get("_g", [])}
        for _ in range(len(out["blocks"])):                              # 영향 범위의 줄을 가진 AI 묶음은 통째로 다시 받는다(닫힐 때까지)
            more = {gi for gi, g in enumerate(out["blocks"]) if isinstance(g, dict) and any((pn := _parse_name(v)) and pn[0] in aff_lids for v in (g.get("lines") if isinstance(g.get("lines"), list) else []))} - affected
            if not more:
                break
            affected |= more
            aff_lids |= {pn[0] for gi in more for v in (out["blocks"][gi].get("lines") if isinstance(out["blocks"][gi].get("lines"), list) else []) if (pn := _parse_name(v))}
        if not affected:
            info["stopped"] = "다시 물을 AI 묶음을 찾지 못함"
            break
        sub = [l for l in lines if l.lid in aff_lids]
        why = "; ".join(f"{_label(built[it['block'] - 1]['line_ids'][0]) if built[it['block'] - 1]['line_ids'] else '블록' + str(it['block'])}: {it['type']} {it['reason']}" for it in issues)
        try:
            ready()
            new, tin, tout = reask(png, sub, "점검에서 나온 문제: " + why + "\n이 목록의 줄만 다시 블록으로 묶어 주세요(형식은 처음과 같다: blocks, splits). 목록에 없는 줄 id 는 쓰지 않는다.")
        except Exception as e:  # noqa: BLE001
            info["stopped"] = str(e)[:80] or type(e).__name__
            break
        info["reask_calls"] += 1
        info["input_tokens"] += tin
        info["output_tokens"] += tout
        try:
            merged = _merge(out, affected, aff_lids, new)
            rep2: dict = {}
            built2 = build_tidy(merged, page, lines, rep2)
        except (ValueError, KeyError, TypeError):
            info["reverted"] += 1
            break
        if _flag_count(built2, rep2) > _flag_count(built, rep):         # 나빠졌으면 이전 결과를 유지하고 멈춘다
            info["reverted"] += 1
            break
        out, built, rep = merged, built2, rep2
        info["rounds"] += 1
        issues = []                                                    # 방금 고친 결과는 아직 점검 전이다(다음 점검에서 다시 채워진다)
    for it in issues:
        b = built[it["block"] - 1]
        b["needs_review"].append(X._flag("review_unresolved", f"자동 점검에서 확인이 더 필요하다고 나왔어요: {it['reason'] or '이유를 알 수 없음'}", {"type": it["type"]}))
    info["unresolved"] = len(issues)
    return built, rep, info


def build_tidy(out: dict, page: dict, lines: list | None, report: dict | None = None) -> list[dict]:
    """build_blocks + 블록 정리(block_tidy). 글자 줄이 없는 쪽은 정리하지 않는다. 쪼갠 조각은 report["pieces"] 에 같이 등록된다."""
    from .block_tidy import tidy_blocks
    rep = report if report is not None else {}
    built = build_blocks(out, page, lines, rep)
    if lines:
        built, _ = tidy_blocks(built, lines, lines[0].shapes, (page["width"], page["height"]), rep.setdefault("pieces", {}))
    return built


def extract_pages(s, pages: list[dict], all_lines: list[list], images: list[bytes], rule_blocks: list[dict], *, call, allow_raw_image: bool, max_pages: int, ready, review=None, reask=None, max_rounds: int = 0, defer=None) -> tuple[list[dict], dict]:
    """쪽마다 VLM 을 부르고, 실패한 쪽은 코드 규칙 블록으로 채운다. call(png, lines)->(json,tin,tout). lines 는 그 쪽 줄 목록(너무 많거나 글자가 없으면 빈 목록)"""
    info = {"used": False, "mode": "rules", "note": "", "calls": 0, "input_tokens": 0, "output_tokens": 0, "model": s.openai_model, "engine": "vlm", "prompt_version": PROMPT_VERSION, "pages_vlm": 0, "pages_rules": 0}
    out_blocks: list[dict] = []
    done = 0
    for pi, lines in enumerate(all_lines, 1):
        page_rules = [b for b in rule_blocks if b["page"] == pi]
        if not lines and not allow_raw_image:
            info["note"] += f"{pi}쪽은 글자가 없는 그림이라 숫자를 가릴 수 없어 읽지 않았습니다(옵션을 켜면 숫자가 그대로 전송됩니다). "
            info["pages_rules"] += 1
            continue
        if done >= max_pages:
            out_blocks += page_rules
            info["pages_rules"] += 1
            info["note"] += f"{pi}쪽부터는 AI 상한({max_pages}쪽)이라 코드 규칙으로 읽었습니다. "
            continue
        try:
            ready()
            sent = lines if 0 < len(lines) <= MAX_LINES_PER_PAGE else []
            if len(lines) > MAX_LINES_PER_PAGE:
                info["note"] += f"{pi}쪽: 줄이 {len(lines)}개로 많아 줄 목록 없이 그림만 보냈습니다(박스는 글자 대조로 맞춤). "
                info.setdefault("pages_without_lines", []).append(pi)
            out, tin, tout = call(images[pi - 1], sent)
            rep: dict = {}
            built = build_tidy(out, pages[pi - 1], sent, rep)
            if sent and max_rounds > 0 and review is not None:                    # 박스 확인 루프(0 이면 끔)
                built, rep, rv = review_loop(pages[pi - 1], sent, out, built, rep, images[pi - 1], review=review, reask=reask, max_rounds=max_rounds, ready=ready, defer=defer)
                tin += rv["input_tokens"]
                tout += rv["output_tokens"]
                tot = info.setdefault("review", {"max_rounds": max_rounds, "pages": {}, "rounds": 0, "review_calls": 0, "reask_calls": 0, "unresolved": 0, "reverted": 0})
                tot["pages"][pi] = {k: rv[k] for k in ("rounds", "review_calls", "reask_calls", "issues_found", "unresolved", "reverted", "stopped")} | ({"deferred": rv["deferred"]} if rv.get("deferred") else {})
                for k in ("rounds", "review_calls", "reask_calls", "unresolved", "reverted"):
                    tot[k] += rv[k]
            if rep.get("missing"):
                info.setdefault("missing_lines", {})[pi] = rep["missing"]
            if rep.get("pieces"):
                info.setdefault("pieces", {})[pi] = rep["pieces"]
        except Exception as e:  # noqa: BLE001  (AiUnavailable·ValueError·KeyError 모두 그 쪽만 규칙으로 대체)
            out_blocks += page_rules
            info["pages_rules"] += 1
            info["note"] += f"{pi}쪽: {e} — 코드 규칙 결과 사용. "
            continue
        done += 1
        info["calls"] += 1
        info["input_tokens"] += tin
        info["output_tokens"] += tout
        info["pages_vlm"] += 1
        info["used"] = True
        out_blocks += built
    if info["used"]:
        info["mode"] = "vlm"
    return out_blocks, info


def _row_texts(table: dict) -> list[str]:
    return [" ".join(str(c.get("text") or "") for c in r if c.get("type") == "text").strip() for r in table["rows"]]


def _row_diff(t: dict, rt: dict) -> dict:
    """모델 표와 PDF 글자 표의 줄 차이: PDF 에만 있는 줄(모델이 놓침) · 모델에만 있는 줄."""
    mine, theirs = _row_texts(t), _row_texts(rt)
    nm, nt = [_norm(x) for x in mine], [_norm(x) for x in theirs]
    return {"model_rows": len(mine), "pdf_rows": len(theirs),
            "missing_in_model": [theirs[i] for i, x in enumerate(nt) if x and x not in nm][:6],
            "extra_in_model": [mine[i] for i, x in enumerate(nm) if x and x not in nt][:6]}


def _ids(b: dict) -> set[int]:
    return {i for i in (b.get("line_ids") or []) if isinstance(i, int)}


def _bbox_reliable(b: dict) -> bool:
    bb = b.get("bbox")
    return (isinstance(bb, (list, tuple)) and len(bb) == 4 and bb[2] > bb[0] and bb[3] > bb[1]
            and not any(f.get("code") == "box_unresolved" for f in (b.get("needs_review") or [])))


def table_location_score(a: dict, r: dict) -> tuple[float | None, str]:
    """두 표가 같은 자리의 같은 표일 위치 근거(0~1)와 근거 종류. 줄 번호 겹침(같은 PDF 줄을 썼는지)과 박스 겹침(작은 쪽이 큰 쪽 안에 든 비율) 중 큰 값.
    둘 다 쓸 수 없으면 (None, 'none') — 위치를 모르니 같은 표라고 말할 수 없다. 좌표는 PDF 쪽 좌표(pt)다."""
    scores = []
    ia, ir = _ids(a), _ids(r)
    if ia and ir:
        scores.append((len(ia & ir) / min(len(ia), len(ir)), "lines"))
    if _bbox_reliable(a) and _bbox_reliable(r):
        x0, y0 = max(a["bbox"][0], r["bbox"][0]), max(a["bbox"][1], r["bbox"][1])
        x1, y1 = min(a["bbox"][2], r["bbox"][2]), min(a["bbox"][3], r["bbox"][3])
        inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
        small = min((a["bbox"][2] - a["bbox"][0]) * (a["bbox"][3] - a["bbox"][1]), (r["bbox"][2] - r["bbox"][0]) * (r["bbox"][3] - r["bbox"][1]))
        scores.append((inter / small if small > 0 else 0.0, "bbox"))
    return max(scores, key=lambda x: x[0]) if scores else (None, "none")


def _cell_key(c: dict) -> str:
    return "#" if c.get("type") == "number" else _norm(c.get("text") or "")


def _row_same(x: list, y: list) -> bool:
    """두 줄이 같은 줄인가: 칸 수가 같고 칸마다 숫자 칸은 숫자 칸끼리, 글자 칸은 글자가 같거나 거의 같다."""
    if len(x) != len(y):
        return False
    for c, d in zip(x, y):
        kc, kd = _cell_key(c), _cell_key(d)
        if kc == kd:
            continue
        if "#" in (kc, kd) or SequenceMatcher(None, kc, kd).ratio() < 0.85:
            return False
    return True


def merge_missing_rows(t: dict, rt: dict) -> tuple[list | None, str]:
    """같은 표로 확인된 규칙 표(원문 글자)에서 VLM 표가 놓친 줄만 알맞은 자리에 끼워 넣은 새 행 목록. 충돌이 있으면 (None, 이유).
    조건: 열 수 일치 · VLM 의 모든 줄이 규칙 표에서 같은 순서로 찾아짐(행 순서·열 대응 충돌 없음) · 끼우는 자리가 머리줄 안이 아님 · 규칙 표 자체의 칸 정렬 경고 없음."""
    if t["columns"] != rt["columns"]:
        return None, "열 수가 달라요"
    if any(f.get("code") == "table_alignment" for f in (rt.get("_flags") or [])):
        return None, "원본 글자 표의 칸 정렬이 불확실해요"
    pos, j = [], 0
    for row in t["rows"]:
        while j < len(rt["rows"]) and not _row_same(row, rt["rows"][j]):
            j += 1
        if j >= len(rt["rows"]):
            return None, "읽은 줄의 순서·칸이 원본 글자 표와 맞지 않아요"
        pos.append(j)
        j += 1
    missing = [k for k in range(len(rt["rows"])) if k not in set(pos)]
    if not missing:
        return [], "빠진 줄 없음"
    if min(missing) < max(1, t["header_rows"]) and (t.get("header_spans") or t["header_rows"] > 1):
        return None, "빠진 줄이 병합된 머리줄 자리에 있어요"                # 병합 머리 사이에 줄을 끼우면 병합 관계가 어긋난다
    merged = [t["rows"][pos.index(k)] if k in set(pos) else rt["rows"][k] for k in range(len(rt["rows"]))]
    return merged, ""


def reconcile_tables(vlm_blocks: list[dict], rule_blocks: list[dict]) -> int:
    """VLM 이 읽은 표를 같은 쪽·같은 자리의 PDF 글자 표(규칙 결과)와 맞춰 본다. 반환: 규칙 표로 빠진 줄을 보충한 표 수.
    같은 표인지는 위치(같은 PDF 줄 · 박스 겹침)와 글자(셀 글자 겹침)를 함께 본다. 'plan/actual/diff' 같은 머리글이 같아도 떨어진 표는 다른 표다.
    - 위치와 글자가 모두 맞는 후보가 하나일 때만 같은 표로 보고, VLM 표가 놓친 줄만 끼워 넣는다(열·행 순서·머리줄 충돌이 없을 때). 행·열 수가 다르다는 이유만으로 바꾸지 않는다.
    - 후보가 여럿(표가 섞였을 수 있음)이거나 위치를 알 수 없으면 바꾸지 않고, 모양이 다를 때만 확인 근거를 남긴다. 충돌이 있으면 VLM 표를 두고 확인을 요청한다."""
    fixed = 0
    for b in vlm_blocks:
        if b["kind"] != "table":
            continue
        t = b["table"]
        mine = {_norm(c["text"]) for r in t["rows"] for c in r if c["type"] == "text" and _norm(c["text"])}
        cands = []
        for r in rule_blocks:
            if r["kind"] != "table" or r["page"] != b["page"]:
                continue
            theirs = {_norm(c["text"]) for rr in r["table"]["rows"] for c in rr if c["type"] == "text" and _norm(c["text"])}
            j = len(mine & theirs) / max(1, len(mine | theirs))
            loc, basis = table_location_score(b, r)
            cands.append((r, j, loc, basis, len(mine & theirs) / max(1, len(mine))))
        similar = [c for c in cands if c[1] >= 0.35]
        if not similar:
            continue
        same = [c for c in similar if c[2] is not None and c[2] >= 0.5]
        if len(same) == 1:
            r, j, loc, basis, cont = same[0]
            rt = {**r["table"], "_flags": r.get("needs_review") or []}
            if (len(t["rows"]), t["columns"]) == (len(rt["rows"]), rt["columns"]):
                continue
            detail = {**_row_diff(t, r["table"]), "match": basis, "location_score": round(loc, 2), "text_overlap": round(j, 2), "text_contained": round(cont, 2)}
            if len(rt["rows"]) > len(t["rows"]) and rt["columns"] == t["columns"] and cont >= 0.8:      # VLM 이 읽은 글자가 거의 다 원본 글자 표 안에 있어야 같은 표의 줄 누락으로 본다
                merged, why = merge_missing_rows(t, rt)
                if merged:
                    added = len(merged) - len(t["rows"])
                    t["rows"] = merged
                    t["number_cells"] = sum(c["type"] == "number" for r_ in merged for c in r_)
                    if not t.get("header_spans"):                                      # 머리줄이 빠졌던 표: 머리 격자를 새 줄 기준으로 다시 만든다(병합 머리가 있는 표는 위에서 충돌로 걸러진다)
                        t["header_rows"] = lead_header_rows(merged, rt["header_rows"])
                        lay = TH.header_layout(merged, t["header_rows"], None)
                        t["header_grid"], t["header_cells"] = lay["grid"], lay["cells"]
                    b["needs_review"].append(X._flag("table_shape", f"읽기에서 빠진 {added}줄을 원본 글자 표에서 보충했어요. 줄이 맞는지 확인해 주세요", {**detail, "added_rows": added}))
                    fixed += 1
                    continue
                reason = f"읽은 표({len(t['rows'])}줄×{t['columns']}칸)와 원본 글자 표({len(rt['rows'])}줄×{rt['columns']}칸)가 달라요({why}). 줄·칸이 맞는지 확인해 주세요"
            else:
                reason = f"읽은 표({len(t['rows'])}줄×{t['columns']}칸)와 원본 글자 표({len(rt['rows'])}줄×{rt['columns']}칸)가 달라요. 줄·칸이 맞는지 확인해 주세요"
            b["needs_review"].append(X._flag("table_shape", reason, detail))
        elif len(same) > 1:
            best = max(same, key=lambda c: c[1])[0]["table"]
            if (len(t["rows"]), t["columns"]) != (len(best["rows"]), best["columns"]):
                b["needs_review"].append(X._flag("table_shape", "이 표와 비슷한 표가 같은 자리에 여러 개라 어느 표와 맞는지 정하지 못했어요. 줄·칸이 맞는지 확인해 주세요",
                                                 {"match": "ambiguous", "candidates": len(same)}))
        elif all(c[2] is None for c in similar):
            r = max(similar, key=lambda c: c[1])[0]["table"]
            if (len(t["rows"]), t["columns"]) != (len(r["rows"]), r["columns"]):
                b["needs_review"].append(X._flag("table_shape", "표의 위치를 알 수 없어 원본 글자 표와 같은 표인지 정하지 못했어요. 줄·칸이 맞는지 확인해 주세요", {"match": "no_location"}))
    return fixed


def add_missed(vlm_blocks: list[dict], rule_blocks: list[dict], page_dims: dict[int, tuple[float, float]]) -> list[dict]:
    """VLM 이 놓친 글자 블록을 코드 규칙 블록으로 채워 넣고 노란 표시(vlm_missed)를 붙인다. 그래프·숫자 카드 안쪽에서 뽑힌 조각은 넣지 않는다."""
    by_page: dict[int, str] = {}
    for b in vlm_blocks:
        by_page[b["page"]] = by_page.get(b["page"], "") + " " + " ".join(_texts(b))
    pnorm = {p: _norm(t) for p, t in by_page.items()}
    zones = [(b["page"], b["bbox"]) for b in vlm_blocks if b["kind"] in ("chart", "numbercard")]
    added = []
    owned = {(b["page"], i) for b in vlm_blocks for i in (b.get("line_ids") or [])} | {(b["page"], _lid(i)) for b in vlm_blocks for i in (b.get("line_ids") or []) if isinstance(i, str)}      # 쪼갠 줄은 조각 중 하나라도 블록에 있으면 그 줄은 처리된 것
    for r in rule_blocks:
        if r["kind"] not in ("title", "paragraph", "footnote"):          # 표·목록은 쪼개 읽는 방식이 달라 중복이 생기므로 채우지 않는다
            continue
        if r.get("line_ids") and all((r["page"], i) in owned for i in r["line_ids"]):      # 그 줄들은 이미 VLM 블록(예: 표 캡션을 표 안에 넣음)이 가졌다: 중복으로 채우지 않는다
            continue
        txt = _norm(" ".join(_texts(r)))
        if len(txt) < 2:
            continue
        if txt in pnorm.get(r["page"], ""):
            continue
        rw = [w for t in _texts(r) for w in _WORD.findall(t or "")]
        bag = set(w for b in vlm_blocks if b["page"] == r["page"] for t in _texts(b) for w in _WORD.findall(t or ""))
        if rw and sum(1 for w in rw if w in bag) >= 0.8 * len(rw):          # 모델이 다른 블록에 합쳐 읽었을 뿐이면 놓친 것이 아니다
            continue
        if any(SequenceMatcher(None, txt, _norm(t)).ratio() >= 0.6 for b in vlm_blocks if b["page"] == r["page"] for t in _texts(b) if t):
            continue
        # 일부 글자만 겹쳐도(합쳐 읽은 경우) 놓친 것으로 보지 않는다
        if sum(1 for t in _texts(r) if t and _norm(t) in pnorm.get(r["page"], "")) >= max(1, len(_texts(r)) // 2):
            continue
        cx, cy = (r["bbox"][0] + r["bbox"][2]) / 2, (r["bbox"][1] + r["bbox"][3]) / 2
        W, H = page_dims.get(r["page"], (1.0, 1.0))
        if any(p == r["page"] and z[0] - 0.02 * W <= cx <= z[2] + 0.02 * W and z[1] - 0.02 * H <= cy <= z[3] + 0.02 * H for p, z in zones):
            continue
        nb = dict(r)
        nb["needs_review"] = list(r["needs_review"]) + [X._flag("vlm_missed", "읽기에서 빠진 부분을 찾아 넣었어요")]
        nb["from_vlm"] = False
        nb["from_rules_fill"] = True
        added.append(nb)
    return added


def coverage(vlm_blocks: list[dict], rule_blocks: list[dict]) -> dict:
    """VLM 결과와 코드 규칙 결과를 글자로 맞춰 본다: 서로 놓친 블록 수."""
    def key(b):
        return _norm(" ".join(_texts(b)))[:60]
    vk = [key(b) for b in vlm_blocks if b["kind"] not in ("chart", "numbercard")]
    rk = [key(b) for b in rule_blocks]

    def match(a, pool):
        return any(a and SequenceMatcher(None, a, p).ratio() >= 0.6 for p in pool if p)
    return {"vlm": len(vlm_blocks), "rules": len(rule_blocks), "rules_not_in_vlm": sum(not match(r, vk) for r in rk), "vlm_not_in_rules": sum(not match(v, rk) for v in vk)}
