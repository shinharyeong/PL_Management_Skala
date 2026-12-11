"""데이터 선택(구성 확인 다음 단계). 틀의 블록마다 '어느 기간·범위·비교 기준의 데이터로 채울지'를 조회 DB 로 확인한다.

값은 만들지 않는다. 여기서는 (1) 어느 월에 확정/잠정 데이터가 있는지, (2) 블록의 행 이름이 DB 지표에 대응하는지,
(3) 상대 기간이 기준 월에서 실제 어느 월이 되는지, (4) 그 월에 데이터가 있는지만 코드로 답한다. 연도·월·조직 이름은 모두 DB 에서 읽는다.
"""
from __future__ import annotations

import re

from ..chat import db
from ..services.numeric import amount_precision, exact_json_value
from ..report_template import periods
from ..report_template.model import Period

STATE_LABEL = {"master": "확정", "provisional": "잠정"}
COMPARE_WORDS = (("전년", "전년 동월"), ("전월", "직전 월"), ("지난달", "직전 월"), ("계획", "계획"), ("추정", "직전 추정"))
DERIVED = {"영업이익": "v_op"}                      # 합계 행이 없어 DB 뷰가 계산하는 지표(챗봇과 같은 규칙: 매출 − 영업비용)
STRUCT_UNCERTAIN_CODES = {"table_shape", "split_invalid"}   # 2단계 추출이 이미 표 구조 자체를 의심한 경우(머리칸 병합·줄 수 불일치 등) — 이 표는 계산하지 않는다


class OrgSpecViolation(ValueError):
    """block.data_spec.org의 조직 선택 제약을 사용자가 위반했을 때. 조용히 자르거나 하나만 골라 통과시키지 않고,
    어느 박스가 왜 안 되는지 사용자가 고칠 수 있게 그대로 올린다."""


def _block_orgs(block: dict) -> list[str]:
    """저장 버전의 조직 선택을 중복 없이 선택 순서대로 읽는다.

    Args: block 조직 조건을 가진 블록.
    Returns: 조직 코드 목록. 기존 단일 조직 카드의 scope_org를 지원한다.
    Raises: 없음.
    Side Effects: 없음.
    """
    scope = block.get("scope") if block.get("kind") == "chart" else block.get("scope_orgs")
    if not isinstance(scope, list):
        scope = [block.get("scope_org")] if block.get("kind") == "numbercard" else block.get("scope_orgs") or block.get("scope")
    return list(dict.fromkeys(code for code in scope if isinstance(code, str) and code)) if isinstance(scope, list) else []


def apply_org_spec(block: dict) -> dict:
    """block.data_spec.org가 있으면 요청의 scope_org/scope_orgs가 그 조건을 지키는지 검사한다.

    - company: 조직을 하나라도 선택해 보냈으면 위반(전사와 개별 조직 선택은 동시에 성립 불가).
    - single: 조직을 정확히 1개 선택하지 않으면 위반(임의로 첫 번째만 골라 성공 처리하지 않는다).
    - max_count: select_n/fixed_set이 선언한 상한(원본 PDF 행 수가 아니라 AI/사용자가 확정한 업무 제약)을
      넘겨 보냈으면 위반.
    위반이 없으면 block을 그대로 돌려준다. data_spec이 없으면 검사하지 않는다(이전 저장 틀과 호환).
    Raises:
        OrgSpecViolation: 제약을 넘은 선택을 보냈을 때. 메시지에 박스 제목/ID와 현재·허용 개수를 담는다.
    """
    spec = (block.get("data_spec") or {}).get("org")
    if not spec:
        return block
    mode = spec.get("mode")
    max_count = spec.get("max_count")
    scope_orgs = _block_orgs(block)
    name = block.get("title") or block.get("id") or "이 블록"
    legacy_org = block.get("scope_org") if block.get("kind") != "numbercard" else None
    if mode == "company" and (legacy_org or scope_orgs) and block.get("kind") not in ("list", "explist", "chart"):
        raise OrgSpecViolation(f"'{name}'은 전사 범위입니다. 조직 선택을 해제한 뒤 다시 시도해 주세요.")
    if mode == "single" and len(scope_orgs) != 1:
        raise OrgSpecViolation(f"'{name}'은 조직을 정확히 1개만 선택할 수 있습니다. 현재 {len(scope_orgs)}개가 선택됐습니다.")
    min_count = spec.get("min_count")
    if isinstance(min_count, int) and len(scope_orgs) < min_count:
        raise OrgSpecViolation(f"'{name}'은 조직을 최소 {min_count}개 선택해 주세요. 현재 {len(scope_orgs)}개가 선택됐습니다.")
    if max_count and len(scope_orgs) > max_count:
        raise OrgSpecViolation(f"'{name}'은 조직을 최대 {max_count}개까지 선택할 수 있습니다. 현재 {len(scope_orgs)}개가 선택됐습니다.")
    return block


def _con() -> db.Conn | None:
    try:
        return db.open_readonly()
    except Exception:  # noqa: BLE001 — DB 가 아직 없으면 '데이터 없음' 으로 답한다
        return None


def match_org(label: str, orgs: list[dict]) -> str | None:
    """행 이름에서 조직을 찾는다. 코드나 이름이 다른 글자에 붙어 있지 않을 때만 일치로 본다('사업부1' 이 '사업부10' 에 걸리지 않게)."""
    for o in orgs:
        for key in (o["code"], o["name"]):
            if key and re.search(rf"(?<![0-9A-Za-z가-힣]){re.escape(key)}(?![0-9A-Za-z가-힣])", label):
                return o["code"]
    return None


def months() -> dict:
    """백엔드가 정한 월별 출처 상태와 기본 기준 월을 그대로 조회한다.

    Args:
        없음.
    Returns:
        DB 준비 여부, 월별 출처·상태, 기본 월, 지표·조직 목록.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        보고서용 뷰를 읽고 연결을 닫는다. 잠정·확정 판정이나 마스터를 만들지 않는다.
    """
    con = _con()
    if con is None:
        return {"db_ready": False, "months": [], "default": None, "metrics": [], "orgs": []}
    try:
        rows = con.execute("SELECT version, kind, year, month, is_latest FROM dim_version "
                           "WHERE year IS NOT NULL AND month IS NOT NULL AND kind IN ('master','provisional') ORDER BY year, month")
        ms = [{"year": r["year"], "month": r["month"], "kind": r["kind"], "state": STATE_LABEL[r["kind"]],
               "version": r["version"], "is_latest": bool(r["is_latest"])} for r in rows]
        default = next((m for m in ms if m["is_latest"]), None)
        metrics = sorted({r[0] for r in con.execute("SELECT DISTINCT kind FROM fact")} | set(DERIVED))
        all_orgs = [{"code": r["org_code"], "name": r["org_name"]} for r in con.execute("SELECT org_code, org_name FROM dim_org ORDER BY org_code")]
        with_data = {r[0] for r in con.execute("SELECT DISTINCT org_code FROM fact")}
        # 같은 이름의 조직이 코드 둘로 있고 한쪽만 값이 있으면(상위·보조 코드) 값이 있는 쪽만 쓴다: 이름으로 찾았을 때 값 없는 코드로 연결되지 않게
        orgs = [o for o in all_orgs if o["code"] in with_data or not any(x["name"] == o["name"] and x["code"] != o["code"] and x["code"] in with_data for x in all_orgs)]
        return {"db_ready": True, "months": ms, "default": {"year": default["year"], "month": default["month"]} if default else None, "metrics": metrics, "orgs": orgs}
    finally:
        con.close()


def compare_basis(columns: list[str]) -> list[str]:
    out = []
    for c in columns:
        for key, name in COMPARE_WORDS:
            if key in c and name not in out:
                out.append(name)
    return out


def resolve(base: dict, blocks: list[dict]) -> dict:
    """base={'year','month'} 와 블록별 {id, kind, labels, columns, period, text} → 블록별 기간·범위·비교 기준·상태."""
    info = months()
    have = {(m["year"], m["month"]): m for m in info["months"]}
    metrics = set(info["metrics"])
    org_names = {o["name"]: o["code"] for o in info["orgs"]} | {o["code"]: o["code"] for o in info["orgs"]}
    res = []
    for b in blocks:
        kind = b.get("kind")
        labels = [str(x) for x in b.get("labels") or []]
        row = {"id": b["id"], "kind": kind, "months": [], "scope": "—", "compare": [], "metric_match": None, "state": "—", "reason": None}
        if kind in ("title", "footnote"):
            res.append(row)
            continue
        p = Period.model_validate(b.get("period") or {"rule": "base"})
        ms = periods.resolve(p, (base["year"], base["month"]))
        row["months"] = [{"year": y, "month": m, "state": (have[(y, m)]["state"] if (y, m) in have else "데이터 없음")} for y, m in ms]
        row["compare"] = compare_basis([str(c) for c in b.get("columns") or []])
        hit_org = [l for l in labels if match_org(l, info["orgs"])]
        row["scope"] = f"조직별({len(hit_org)}개 일치)" if hit_org else "전사"
        found = sorted({m for l in labels for m in metrics if m in l})
        row["metric_match"] = found
        if not labels and kind in ("paragraph", "list"):
            row["state"], row["reason"] = "문장", "숫자 칸이 문장 속에 있어 데이터 선택 대상이 아니라 문장 생성 때 채웁니다"
        elif not found and not hit_org:
            row["state"], row["reason"] = "데이터 없음", "행 이름이 지표 사전(" + ", ".join(sorted(metrics)) + ")에 없음"
        else:
            sts = [m["state"] for m in row["months"]]
            row["state"] = "데이터 없음" if "데이터 없음" in sts else ("잠정" if "잠정" in sts else "확정")
            if row["state"] == "데이터 없음":
                row["reason"] = "선택한 기간 중 데이터가 없는 월이 있음"
        res.append(row)
    return {"base": base, "blocks": res, "provisional": any(r["state"] == "잠정" for r in res)}


BASIS_LABEL = {"PLAN": "계획 대비", "PREVIOUS": "직전 추정 대비"}


def op_effect(diff, kind):
    """항목 차이가 영업이익에 미치는 값: 매출 차이는 그대로, 영업비용 차이는 부호를 뒤집는다(비용이 늘면 이익은 준다). 구분을 모르면 그대로."""
    if diff is None:
        return None
    return -diff if kind == "영업비용" else diff


@amount_precision()
def gaps(year: int, month: int) -> dict:
    """백엔드 ITEM_GAP과 수락 소명을 보고서 화면용 카드로 읽는다.

    Args:
        year: 기준 연도.
        month: 기준 월. 실적은 이 월, 추정은 다음 월의 항목을 읽는다.
    Returns:
        출처 버전과 비교 종류별 카드. total_won은 해당 보고 항목 차이의 합계이며
        영업이익 기여도나 자체 임계값 판정 결과가 아니다.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        gap·explanation 뷰만 읽는다. 소명을 분류·저장하거나 Gap을 재판정하지 않는다.
    """
    info = months()
    current = next((v for v in info["months"] if v["year"] == year and v["month"] == month), None)
    empty = {"db_ready": info["db_ready"], "version": None, "state": None, "year": year, "month": month, "groups": []}
    if current is None:
        return empty
    con = _con()
    if con is None:
        return {**empty, "db_ready": False}
    try:
        ver = current["version"]
        groups = []
        next_year, next_month = (year + 1, 1) if month == 12 else (year, month + 1)
        keys = con.execute("SELECT scenario, basis, year, month, COUNT(*) n FROM gap WHERE version=? AND gap_type='ITEM_GAP' "
                           "AND ((scenario='ACTUAL' AND year=? AND month=?) OR (scenario='ESTIMATE' AND year=? AND month=?)) "
                           "GROUP BY scenario, basis, year, month ORDER BY scenario, basis", (ver, year, month, next_year, next_month)).fetchall()
        for key in keys:
            rows = con.execute("SELECT gap_id, org_code, org_name, item, diff_won, previous_won, current_won, status, explanation_status FROM gap "
                               "WHERE version=? AND gap_type='ITEM_GAP' AND year=? AND month=? AND scenario=? AND basis=? ORDER BY org_code, gap_id",
                               (ver, key["year"], key["month"], key["scenario"], key["basis"])).fetchall()
            cards = []
            for row in rows:
                gap_key = row["gap_id"].rsplit("-", 1)[0]
                explanations = con.execute("SELECT explanation_id, item, kind, status, answer FROM explanation "
                                           "WHERE version=? AND gap_key=? ORDER BY rounds DESC, explanation_id DESC", (ver, gap_key)).fetchall()
                latest = explanations[0] if explanations else None
                accepted = latest if latest and latest["status"] == "수락" and latest["answer"] and row["explanation_status"] == "수락" else None
                cards.append({"gap_id": row["gap_id"], "org_code": row["org_code"], "org_name": row["org_name"], "item": row["item"],
                              "diff_won": row["diff_won"], "op_won": row["diff_won"], "summary": accepted["answer"] if accepted else None,
                              "items": [row["item"]], "explained": accepted is not None, "explanation_count": len(explanations),
                              "carried_over": False, "status": row["status"]})
            groups.append({"scenario": key["scenario"], "basis": key["basis"], "year": key["year"], "month": key["month"],
                           "basis_label": BASIS_LABEL.get(key["basis"], key["basis"]),
                           "total_won": sum(row["diff_won"] for row in rows), "cards": cards})
        try:                                                                                                 # 항목 이름 → 매출/영업비용: 영업이익에 미치는 값(op_won)은 비용 차이의 부호를 뒤집는다. 구분을 못 읽으면 부호를 바꾸지 않는다
            kinds = {r["item"]: r["k"] for r in con.execute("SELECT item, MIN(kind) AS k FROM fact WHERE version=? GROUP BY item", (ver,)).fetchall()}
        except Exception:  # noqa: BLE001
            kinds = {}
        for g in groups:
            for c in g["cards"]:
                c["op_won"] = op_effect(c["diff_won"], kinds.get(c["item"]))
            g["op_total_won"] = sum(c["op_won"] for c in g["cards"])
        return {"db_ready": True, "version": ver, "state": current["state"], "year": year, "month": month, "groups": groups}
    finally:
        con.close()


# ===================================================================== 5단계: 보고서 값 채우기(코드 계산)
from decimal import ROUND_HALF_UP, Decimal

from . import table_header as TH

METRIC_COL = {"매출": "revenue_won", "영업비용": "cost_won", "영업이익": "op_won"}     # DB 지표 이름 → v_op 컬럼
_KEYWORD = re.compile(r"전년|전월|지난달|계획|추정")
_DATE = re.compile(r"'?(\d{2})\.(\d{1,2})월")


import contextvars

UNIT = contextvars.ContextVar("report_unit", default="억원")
SCOPE_ORG = contextvars.ContextVar("report_scope_org", default=None)
SCOPE_ORGS = contextvars.ContextVar("report_scope_orgs", default=[])
CARD_METRIC = contextvars.ContextVar("report_card_metric", default=None)          # 보고서 머리글이 말하는 대표 지표(지표 이름이 없는 '전년 동월 대비'·'누계' 카드가 쓴다)
QUERY_ORGS = contextvars.ContextVar("report_query_orgs", default=[])        # 채팅 질문이 지정한 조직(코드). 조직별 조회가 이 조직 안에서만 답한다
UNIT_DIV = {"원": Decimal(1), "천원": Decimal(10) ** 3, "만원": Decimal(10) ** 4, "백만원": Decimal(10) ** 6, "억원": Decimal(10) ** 8, "조원": Decimal(10) ** 12}
UNIT_DIGITS = {"원": "1", "천원": "1", "만원": "1", "백만원": "1", "억원": "0.1", "조원": "0.01"}    # 표시 소수 자리(원·천원·만원은 정수)


def eok(won: Decimal | int | str, *, diff: bool = False, plain_sign: bool = True, unit: str | None = None) -> str:
    """원 금액을 표시 단위로 반올림하고 필요한 경우 차이 부호를 붙인다.

    Args: won 원 금액, diff 차이 여부, plain_sign 기존 호출 인자, unit 지정 표시 단위.
    Returns: 단위 문자열을 제외한 표시값. 단위를 생략하면 현재 블록 단위를 쓴다.
    Raises: Decimal 변환 또는 반올림 오류.
    Side Effects: 없음.
    """
    display_unit = unit if unit is not None else UNIT.get()
    if display_unit not in UNIT_DIV:
        display_unit = "억원"
    digits = Decimal(UNIT_DIGITS[display_unit])
    v = (Decimal(won) / UNIT_DIV[display_unit]).quantize(digits, rounding=ROUND_HALF_UP)
    if not diff:
        return f"{v:,}"
    if v == 0:
        return f"{abs(v):,}"
    return (f"+{v:,}" if v > 0 else f"△{abs(v):,}")


def _won(v) -> str | None:
    """내보내기 원 금액을 반올림하지 않은 십진 문자열로 만든다.

    Args:
        v: 원 단위 정수·Decimal 또는 None.
    Returns:
        소수 끝의 불필요한 0을 뺀 정확한 금액 문자열 또는 None.
    Raises:
        decimal.InvalidOperation: 숫자 형식이 잘못된 경우.
    Side Effects:
        없음. Decimal 기본 정밀도에 따른 normalize·quantize를 하지 않는다.
    """
    if v is None:
        return None
    d = Decimal(str(v))
    text = format(d, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


_ORIG_PATTERNS = (
    re.compile(r"'(\d{2})\.(\d{1,2})월"),                      # '26.11월
    re.compile(r"(20\d{2})\s*년\s*(\d{1,2})\s*월"),              # 2026년 11월
    re.compile(r"(?<![\d.])(20\d{2})[.\-/](\d{1,2})(?![\d.\-/]|월)"),   # 2026.11 · 2026-11 · 2026/11
)


def detect_orig_month(texts) -> tuple[int, int] | None:
    """틀의 글(제목·문장)에서 처음 보이는 기준 월 표기를 (연, 월)로 읽는다('26.11월 · 2026년 11월 · 2026.11 · 2026-11). 없으면 None."""
    for text in texts:
        t = str(text or "")
        for rx in _ORIG_PATTERNS:
            m = rx.search(t)
            if m and 1 <= int(m.group(2)) <= 12:
                y = int(m.group(1))
                return (2000 + y if y < 100 else y), int(m.group(2))
    return None


def retime(text: str, orig: tuple[int, int] | None, base: dict) -> str:
    """틀에 적힌 원래 월(예: '26.11월 · 2026년 11월 · 2026.11 · 11월)을 선택한 기준 월로 바꾼다. 원래 월을 모르면 그대로."""
    if not orig:
        return text
    oy, om = orig
    oy4, oy2 = (oy if oy >= 100 else 2000 + oy), oy % 100               # 원래 연도는 두 자리('26)·네 자리(2026) 어느 쪽으로 와도 같게 본다
    yy = f"{base['year'] % 100:02d}"
    text = _DATE.sub(lambda m: f"'{yy}.{base['month']}월" if (int(m.group(1)), int(m.group(2))) == (oy2, om) else m.group(0), text)
    text = re.sub(r"(20\d{2})(\s*년\s*)(\d{1,2})(\s*월)", lambda m: f"{base['year']}{m.group(2)}{base['month']}{m.group(4)}" if (int(m.group(1)), int(m.group(3))) == (oy4, om) else m.group(0), text)
    def ym(m):                                                         # '2026.11' · '2026-11' 같은 연.월 표기(월 글자 없음)
        if int(m.group(1)) == oy4 and int(m.group(3)) == om:
            return f"{base['year']}{m.group(2)}{base['month']:02d}" if len(m.group(3)) == 2 else f"{base['year']}{m.group(2)}{base['month']}"
        return m.group(0)
    text = re.sub(r"(?<![\d.])(20\d{2})([.\-/])(\d{1,2})(?![\d.\-/]|월)", ym, text)
    return re.sub(rf"(?<![\d.'→])(?<!→ )(?<!년 )(?<!년){om}월(?!\s*→)", f"{base['month']}월", text)        # '11월→12월'·'11월 → 12월' 같이 화살표로 이어진 날짜는 월 이동 설명이라 그대로 둔다


def _best_version(info: dict, y: int, m: int) -> str | None:
    x = next((v for v in info["months"] if v["year"] == y and v["month"] == m), None)
    return x["version"] if x else None


def _val(con, version, y, m, scenario, col, org=None):
    if version is None:
        return None
    q = f"SELECT SUM({col}) s, COUNT(*) n FROM v_op WHERE version=? AND year=? AND month=? AND scenario=?" + (" AND org_code=?" if org else "")
    r = con.execute(q, (version, y, m, scenario) + ((org,) if org else ())).fetchone()
    return r["s"] if r and r["n"] else None


def _bases(con, info, y, m, col, org):
    """현재 값과 비교 기준 값들(없으면 None)."""
    ver = _best_version(info, y, m)
    py, pm = (y, m - 1) if m > 1 else (y - 1, 12)
    pver = _best_version(info, py, pm)
    return {"현재": _val(con, ver, y, m, "ACTUAL", col, org),
            "계획": _val(con, ver, y, m, "PLAN", col, org),
            "직전 월": _val(con, pver, py, pm, "ACTUAL", col, org),
            "전년 동월": _val(con, _best_version(info, y - 1, m), y - 1, m, "ACTUAL", col, org),
            "직전 추정": _val(con, pver, y, m, "ESTIMATE", col, org)}


def _cname(word: str) -> str:
    return {"전년": "전년 동월", "전월": "직전 월", "지난달": "직전 월", "계획": "계획", "추정": "직전 추정"}[word]


def _step_metric(label: str, metrics) -> str | None:
    """워터폴 단계 이름('매출 효과'·'비용 효과')이 가리키는 지표. '비용'만 적혀 있어도 영업비용으로 본다."""
    hit = _metric_in(label, metrics)
    if hit:
        return hit
    return "영업비용" if "비용" in label and "영업비용" in metrics else None


def _metric_in(text: str, metrics) -> str | None:
    hits = [(text.find(k), k) for k in metrics if k in text]
    return min(hits)[1] if hits else None


def _accepted_causes(gap_set: dict, year: int, month: int) -> dict[str, str]:
    """블록 기준 월의 실적 원문만 조직별로 묶어 원인 칸에 표시한다.

    Args:
        gap_set: backend Gap과 최신 수락 소명을 읽은 groups 목록.
        year: 보고서 블록의 기준 연도.
        month: 보고서 블록의 기준 월.
    Returns:
        조직 코드별 수락 원문. PLAN/PREVIOUS의 같은 문장은 한 번만 표시한다.
    Raises:
        KeyError: 내부 Gap 카드의 필수 필드가 없는 경우.
    Side Effects:
        없음. 다음 월 추정 사유를 실적 칸에 섞거나 금액을 재배분하지 않는다.
    """
    parts = {}
    for group in gap_set["groups"]:
        if (group["scenario"], group["year"], group["month"]) != ("ACTUAL", year, month):
            continue
        for card in group["cards"]:
            if card["summary"]:
                parts.setdefault(card["org_code"], []).append(card["summary"])
    return {org: " / ".join(dict.fromkeys(texts)) for org, texts in parts.items()}


def apply_confirmed_to_gset(gset: dict, confirmed: dict[str, str]) -> dict:
    """4단계에서 확정한 포함/제외가 원인 칸뿐 아니라 그 Gap을 쓰는 소명 목록(explist)·문장(_fill_text)에도 같이 적용되게,
    카드의 summary·explained를 확정 선택으로 덮어쓴 사본을 돌려준다(원본 gset은 바꾸지 않는다)."""
    out = dict(gset)
    out["groups"] = [
        {**g, "cards": [{**c, "summary": confirmed.get(c["org_code"]), "explained": c["org_code"] in confirmed} for c in g["cards"]]}
        for g in gset.get("groups", [])
    ]
    return out


# 같은 자료의 유효한 최신 회차를 다시 확인해, 예전 틀의 소명 ID가 최신 원문을 대신하지 않게 한다.
_SELECTED_CURRENT_EXPLANATION = (
    "e.version=? AND (e.explanation_id=? OR e.explanation_id=?) AND e.status='수락' "
    "AND e.year=? AND e.month=? AND e.scenario='ACTUAL' AND e.explanation_id=("
    "SELECT candidate.explanation_id FROM explanation candidate WHERE candidate.version=e.version "
    "AND candidate.gap_key=e.gap_key AND candidate.year=e.year AND candidate.month=e.month AND candidate.scenario=e.scenario "
    "ORDER BY candidate.rounds DESC, candidate.explanation_id DESC LIMIT 1)"
)


def _confirmed_causes(con, info: dict, block: dict, year: int, month: int) -> dict[str, str] | None:
    """block.explanations(4단계에서 사용자가 포함/제외를 확정한 소명 ID 목록)가 있으면 그 선택만 DB로 다시 검증해
    조직별 원인 칸을 만든다. 없으면 None을 돌려줘 호출부가 기존 자동 집계(_accepted_causes)를 쓰게 한다.

    Args:
        con: 보고서 조회 연결.
        info: 기준 연월별 조회 버전.
        block: {"explanations": [{"id": 소명ID, "included": bool(기본 True)}, ...]}를 가질 수 있는 블록.
        year, month: 이 블록이 실제로 채워질 기준 연월(기간 규칙 적용 후).
    Returns:
        조직 코드별 원인 문장, 또는 explanations 필드가 없으면 None.
    Raises:
        DB 조회 예외는 호출자에게 전달한다.
    Side Effects:
        읽기 전용 DB 조회. 조회 버전·실적 연월·조직 범위가 일치하고 Gap과 최신 회차가 수락된 원문만 읽는다.
        지난 회차에 지정했던 선택이나 분류를 새 소명으로 옮기지 않는다.
    """
    sel = block.get("explanations")
    if sel is None or not isinstance(sel, list):                      # 필드가 아예 없으면(예전 저장 틀) 자동 집계를 쓰게 한다
        return None
    if not sel:                                                        # 명시적으로 빈 배열(전부 제외)이면 자동으로 다시 채우지 않는다 — 빈 결과를 그대로 돌려준다
        return {}
    ver = next((v["version"] for v in info["months"] if v["year"] == year and v["month"] == month), None)
    if not ver:
        return {}
    scope = set(SCOPE_ORGS.get() or [])
    parts: dict[str, list[str]] = {}
    for item in sel:
        eid = item.get("id") if isinstance(item, dict) else None
        if not eid or (isinstance(item, dict) and item.get("included") is False):
            continue
        row = con.execute(
            f"SELECT e.org_code, e.answer FROM explanation e WHERE {_SELECTED_CURRENT_EXPLANATION}"
            " AND EXISTS (SELECT 1 FROM gap g WHERE g.version=e.version AND g.gap_id LIKE e.gap_key || '-%' "
            "AND g.year=e.year AND g.month=e.month AND g.scenario=e.scenario AND g.explanation_status='수락')",
            (ver, str(eid), f"EX-{eid}", year, month)).fetchone()                 # 화면의 소명 ID(5587)와 보고서용 DB 의 ID(EX-5587) 표기를 모두 맞춘다
        if row and row["answer"] and (not scope or row["org_code"] in scope):
            parts.setdefault(row["org_code"], []).append(row["answer"])
    return {org: " / ".join(dict.fromkeys(texts)) for org, texts in parts.items()}


@amount_precision()
def _title_above(chart: dict, blocks: list[dict], kinds: tuple = ("title",)) -> str:
    """차트 바로 위(같은 쪽, 가로로 겹치는)에 놓인 제목 글자. 없으면 빈 글자."""
    cb = chart.get("bbox")
    if not (isinstance(cb, (list, tuple)) and len(cb) == 4):
        return ""
    best, best_y = "", None
    for o in blocks:
        ob = o.get("bbox")
        if o is chart or o.get("kind") not in kinds or o.get("page") != chart.get("page") or not (isinstance(ob, (list, tuple)) and len(ob) == 4):
            continue
        overlap = min(cb[2], ob[2]) - max(cb[0], ob[0])
        if ob[3] <= cb[1] + 4 and overlap > 0.3 * min(cb[2] - cb[0], ob[2] - ob[0]) and (best_y is None or ob[3] > best_y):
            best, best_y = str(o.get("text") or ""), ob[3]
    return best


_BRIDGE_SLOT = re.compile(r"\{수치\}(?P<unit>\s*(?:백만원|조원|억원|만원|천원|억|원))?")


def _fill_bridge_text(txt: str, chart_rows: list[dict] | None) -> tuple[str, bool] | None:
    """워터폴의 시작·기여·끝 원 금액을 설명 문장의 자리에 억원으로 표시한다.

    Args: txt 수치 자리가 있는 설명 문장, chart_rows 이미 조회된 차트 행.
    Returns: 채운 문장과 결측 여부. 차트가 없거나 자리 수가 다르면 None.
    Raises: 차트 금액의 Decimal 변환 오류.
    Side Effects: 없음. 차트나 다른 블록의 표시 단위는 바꾸지 않는다.
    """
    if not chart_rows or "효과" not in txt:
        return None
    slots = txt.count("{수치}")
    if slots != len(chart_rows):
        return None
    it = iter(chart_rows)
    missing = [False]

    def put(match: re.Match[str]) -> str:
        """차트의 다음 금액을 한 수치 자리의 표시 문자열로 바꾼다.

        Args: match 수치 자리와 기존 단위에 일치한 정규식 결과.
        Returns: 억원 표시 금액 또는 기존 단위를 포함한 결측 표시.
        Raises: 차트 금액의 Decimal 변환 오류.
        Side Effects: 차트 행 반복자를 한 번 진행하고 결측 여부를 기록한다.
        """
        row = next(it)
        suffix = match.group("unit") or ""
        if row.get("won") is None:
            missing[0] = True
            return "[값]" + suffix
        amount = eok(row["won"], diff=row.get("type") == "delta", unit="억원")
        return amount + ("억원" if suffix.endswith("원") else "억")

    return _BRIDGE_SLOT.sub(put, txt), missing[0]


def fill_report(base: dict, blocks: list[dict], orig: tuple[int, int] | None = None) -> dict:
    """백엔드 보고서용 뷰 값과 수락 소명으로 보고서 블록을 채운다.

    Args:
        base: 기준 year·month.
        blocks: 기간·조직·표현 형식을 가진 블록 목록.
        orig: 원래 문서 기준 연월 또는 None.
    Returns:
        채운 블록과 출처 상태. 없는 값은 missing으로 표시한다.
    Raises:
        DB 조회·블록 입력 오류는 호출부에 전달한다.
    Side Effects:
        읽기 전용 DB 조회를 하고 임시 블록 문맥은 반환 전에 복구한다.
    """
    info = months()
    out = {"base": base, "blocks": [], "provisional": False}
    if not info["db_ready"]:
        return exact_json_value(out)
    con = _con()
    unit_token = UNIT.set("억원")
    scope_org_token = SCOPE_ORG.set(None)
    scope_orgs_token = SCOPE_ORGS.set([])
    card_metric_token = CARD_METRIC.set(None)
    try:
        y, m = base["year"], base["month"]
        cur = next((v for v in info["months"] if v["year"] == y and v["month"] == m), None)
        out["state"] = cur["state"] if cur else None
        out["version"] = cur["version"] if cur else None
        metrics = [k for k in info["metrics"] if k in METRIC_COL]
        orgs = info["orgs"]
        codes = {o["code"] for o in orgs}
        heads = " ".join(str(x.get("text") or x.get("title") or "") for x in blocks if x.get("kind") in ("title", "paragraph"))
        CARD_METRIC.set("영업이익" if "영업이익" in heads and "영업이익" in metrics else next((k for k in metrics if k in heads), None))
        gset = gaps(y, m) if cur else {"groups": []}
        gap_sets = {(y, m): gset}
        last_chart_rows: list[dict] | None = None                                                                 # 바로 앞에 채운 차트의 행(워터폴 등) — 뒤따르는 설명 문장이 같은 값을 쓰게
        chart_rows_by_id: dict[str, list[dict]] = {}                                                              # 채운 차트의 행(블록 id별): 읽는 순서가 어긋나도 위치로 찾아 설명 문장이 같은 값을 쓰게
        deferred: list[tuple[dict, dict, str]] = []                                                               # 차트 값이 필요한 설명 문장(결과, 블록, 글): 모든 블록을 채운 뒤 위치로 차트를 찾아 다시 채운다
        for b0 in blocks:
            try:
                b = dict(apply_org_spec(b0))
            except OrgSpecViolation as e:
                out["blocks"].append({"id": b0["id"], "kind": b0.get("kind"), "missing": True, "error": "org_spec", "why": [str(e)]})
                continue
            kind = b.get("kind")
            above = _title_above(b, blocks) if kind == "chart" and not b.get("title") else ""                  # 차트 자체 제목이 비면 그 위에 놓인 제목을 뜻을 읽는 단서로 쓴다
            res = {"id": b["id"], "kind": kind, "missing": False}
            legacy_org = b.get("scope_org") if kind != "numbercard" else None
            SCOPE_ORG.set(legacy_org if isinstance(legacy_org, str) and legacy_org in codes else None)
            raw_scope = _block_orgs(b)
            if any(code not in codes for code in raw_scope):
                out["blocks"].append({"id": b["id"], "kind": kind, "missing": True, "error": "org_spec",
                                      "why": ["선택한 조직의 조회 자료를 확인할 수 없습니다. 조직을 다시 선택해 주세요."]})
                continue
            scope = [c for c in raw_scope if c in codes]
            SCOPE_ORGS.set(scope)
            b["_scope_requested"] = len(raw_scope)
            if len(scope) != len(raw_scope) and (not scope or kind in ("numbercard", "chart")):
                res.update(missing=True, why=["선택한 조직 중 조회 데이터에서 확인할 수 없는 조직이 있습니다. 조직 범위를 다시 확인해 주세요."])
                out["blocks"].append(res)
                continue
            b["_rank"] = bool(re.search(r"상위|순위|Top|TOP|top", str(b.get("title") or (_title_above(b, blocks, ("title", "paragraph")) if kind in ("table", "chart") else ""))))
            UNIT.set(b.get("unit") if b.get("unit") in UNIT_DIV else "억원")
            # 기간 규칙(첫 월)
            by, bm = y, m
            if b.get("period"):
                ms = periods.resolve(Period.model_validate(b["period"]), (y, m))
                by, bm = ms[-1] if b["period"].get("rule") == "recent_n" else ms[0]
            bmeta = {"year": by, "month": bm}
            if (by, bm) not in gap_sets:
                gap_sets[(by, bm)] = gaps(by, bm)
            cause = _accepted_causes(gap_sets[(by, bm)], by, bm)
            confirmed = _confirmed_causes(con, info, b, by, bm)
            geff = gap_sets[(by, bm)]
            if confirmed is not None:
                cause = confirmed                                                                              # 4단계에서 사용자가 확정한 소명 선택이 있으면 자동 집계 대신 그 선택(서버 재검증 후)만 쓴다
                geff = apply_confirmed_to_gset(geff, confirmed)                                                 # 표의 원인 칸뿐 아니라 소명 목록(explist)·문장도 같은 포함/제외를 따르게 한다
            if by != y or bm != m:
                res["period"] = f"{by}.{bm:02d}"
            chart_rows_for_this_block = last_chart_rows                                                           # 바로 앞 블록이 채운 차트 행(이 블록이 그걸 설명하는 문장일 때만 쓴다)
            last_chart_rows = None                                                                                 # 기본은 초기화(바로 다음 kind=="chart" 분기가 다시 채운다)
            if b.get("sql"):                                        # 지표 사전·자연어 질의로 확정한 SQL(FR-RPT-005·006): 기준 월 인자로 다시 실행
                res.update(_sql_block(con, info, bmeta, b["sql"], b.get("scenario")))
            elif kind in ("title", "paragraph", "footnote"):
                txt = retime(str(b.get("text") or ""), orig, bmeta)
                bridged = _fill_bridge_text(txt, chart_rows_for_this_block)
                if bridged is None and "효과" in txt and txt.count("{수치}") >= 3:
                    deferred.append((res, b, txt))
                ytd = _fill_ytd_sentence(con, info, bmeta, txt) if bridged is None else None
                if ytd is not None:
                    txt, res["missing"] = ytd
                elif bridged is not None:
                    txt, res["missing"] = bridged
                else:
                    txt, res["missing"] = _fill_text(con, info, bmeta, txt, metrics, geff, orgs)
                if "{수치}" in txt:                                       # 어떤 경우에도 {수치} 표시가 화면에 새지 않게 한다
                    txt, res["missing"] = txt.replace("{수치}", "[값]"), True
                res["text"] = txt
            elif kind == "table" and b.get("spec"):
                res["rows"], res["missing"] = fill_spec_table(con, info, bmeta, b["spec"], cause, b.get("guess"),
                                                             scope_requested=len(raw_scope), rank=b["_rank"])
                res["spec"] = b["spec"]
            elif kind == "spec_table":
                res["rows"], res["missing"] = fill_spec_table(con, info, bmeta, b.get("spec") or {"rows": [], "cols": []}, cause, b.get("guess"),
                                                             scope_requested=len(raw_scope), rank=b["_rank"])
                res["spec"] = b.get("spec")
            elif kind == "chart":
                cats = [str(c) for c in (b.get("categories") or [])]
                ms = [int(m.group(1)) for m in (re.fullmatch(r"\s*(\d{1,2})월\s*", c) for c in cats) if m and 1 <= int(m.group(1)) <= 12]
                known = [k for k in metrics if k in METRIC_COL]
                cb = {**b, "title": b.get("title") or above}                                                                                                   # 제목이 비면 바로 위 제목을 쓴다
                metric = b.get("metric") or _metric_in(" ".join([str(cb.get("title") or "")] + [str(x) for x in (b.get("series") or [])] + cats), known)      # 지표를 글자에서 못 찾으면 '데이터 없음'(영업이익 같은 기본값으로 메우지 않는다)
                month_axis = len(ms) >= 2 and len(ms) == len(cats) and not b.get("months")                                                                # 축이 월(6월…11월)이면 그 월의 추이
                smart = None if (b.get("metric") or b.get("months")) else _chart_by_meaning(con, info, bmeta, cb, known, int(b.get("limit") or 8))     # 글자 뜻이 분명한 차트(브리지·지표 비교·계획 차이·소명 현황·두 연도 월별 추이)는 뜻대로 채운다
                if smart is not None:
                    res["rows"], res["missing"] = smart["rows"], smart["missing"]
                    for extra in ("datasets", "unit_label", "note"):
                        if smart.get(extra) is not None:
                            res[extra] = smart[extra]
                    res["chart_type"] = b.get("chart_type") or "bar"
                    if res["missing"]:
                        res["why"] = [smart.get("note") or "이 차트가 가리키는 값이 조회 DB 에 없습니다"]
                    last_chart_rows = res["rows"] if not res["missing"] else None
                    if last_chart_rows:
                        chart_rows_by_id[b["id"]] = last_chart_rows
                    out["blocks"].append(res)
                    continue
                res["rows"], res["missing"] = _chart(con, info, bmeta, metric, b.get("limit") or 10, "line" if month_axis else (b.get("chart_type") or "bar"), scope, b.get("months_n"), ms if month_axis else b.get("months"), b.get("diff_basis"))
                res["chart_type"] = b.get("chart_type") or "bar"
                last_chart_rows = res["rows"] if not res["missing"] else None
                if last_chart_rows:
                    chart_rows_by_id[b["id"]] = last_chart_rows
            elif kind == "numbercard":
                res["cards"], res["missing"] = _numbercards(con, info, bmeta, b.get("cards") or [], metrics)
            elif kind == "explist":
                res["rows"], res["missing"] = _explist(geff)
            elif kind == "list" and _is_explanation_list(b, blocks):          # PDF 의 소명 요약 목록(가./나. · 1./2.): 기준 월의 수락 소명을 분류별로 채운다
                res["list"], res["missing"], why = _fill_list(con, info, bmeta, b, geff, orgs)
                if why:
                    res["why"] = [why]
            elif kind == "list":                                              # 소명과 상관없는 일반 목록(채용 계획 등): 원문을 그대로 두고 숫자 자리만 '[값]'으로
                res["list"] = _static_list(b.get("items") or [], bmeta, orig)
            elif kind == "query":
                r = query_exec(b.get("qspec") or {}, bmeta)
                res["text"], res["table"], res["missing"] = r["text"], r.get("table"), "데이터 없음" in r["text"]
            elif kind == "table":
                struct_flags = [f.get("reason") for f in (b.get("needs_review") or []) if f.get("code") in STRUCT_UNCERTAIN_CODES]
                if struct_flags:                           # 2단계 추출이 이미 '머리칸·줄 수가 원본과 다르다'고 표시한 표는, 계산을 강행해 그럴듯한 오답을 보여주지 않는다
                    res["rows"], res["missing"] = [], True
                    res["why"] = ["2단계에서 표 구조(머리칸·줄 수)가 원본과 다르다고 표시된 표라 계산을 보류합니다. 2단계로 돌아가 구조를 확인해 주세요: " + "; ".join(struct_flags)]
                    out["blocks"].append(res)
                    continue
                b["_gset"] = geff                                                                                   # 판정 열이 쓰는 이 월의 Gap 판정 근거
                res["rows"], res["missing"] = _fill_table(con, info, bmeta, b, metrics, orgs, cause, orig)
                res["spec"] = derive_spec(b.get("rows") or [], int(b.get("header_rows") or 0), metrics, orgs, b.get("header_spans"))
                if b.get("_org_note"):
                    res["note"] = b.pop("_org_note")
            elif kind == "breakdown":
                res["rows"], res["missing"] = _breakdown(con, info, bmeta, b.get("metric") or "영업비용", b.get("limit"))
            elif kind == "metric_table":
                res["rows"], res["missing"] = _metric_table(con, info, bmeta, b.get("metrics") or [], b.get("compare") or [])
            if isinstance(res.get("rows"), list) and kind in ("table", "spec_table"):
                res["header_rows"] = sum(1 for r in res["rows"] if r and isinstance(r[0], dict) and r[0].get("hdr"))       # 머리 줄 수(병합 머리는 2줄 이상)
            if UNIT.get() != "억원" and isinstance(res.get("rows"), list) and kind in ("table", "spec_table", "breakdown", "metric_table"):
                for r in res["rows"][:2]:
                    for c in r:
                        if isinstance(c, dict) and isinstance(c.get("text"), str):
                            c["text"] = c["text"].replace("억원", UNIT.get())
                res["unit"] = UNIT.get()
            if res["missing"] and kind in ("table", "spec_table") and "rows" in res:
                res["empty"] = len(res["rows"]) > 1 and all(c.get("missing") for r in res["rows"][int(res.get("header_rows") or 1):] for c in r[1:])
            if res["missing"]:
                res["why"] = _why(kind, res, b, metrics, orgs)
            out["blocks"].append(res)
        for res, b, txt in deferred:                                                                              # 읽는 순서가 어긋나 바로 앞 블록이 그 차트가 아니었던 설명 문장: 바로 위에 놓인 차트의 값으로 다시 채운다
            rows = _chart_rows_above(b, blocks, chart_rows_by_id)
            got = _fill_bridge_text(txt, rows) if rows else None
            if got is not None:
                res["text"], res["missing"] = got
        out["provisional"] = out["state"] == "잠정"
        return exact_json_value(out)
    finally:
        CARD_METRIC.reset(card_metric_token)
        SCOPE_ORGS.reset(scope_orgs_token)
        SCOPE_ORG.reset(scope_org_token)
        UNIT.reset(unit_token)
        con.close()


def _chart_rows_above(b: dict, blocks: list[dict], rows_by_id: dict) -> list[dict] | None:
    """문장 b 바로 위(같은 쪽, 가로로 겹치는)에 놓인 채워진 차트의 행. 위치를 모르면 None."""
    bb = b.get("bbox")
    if not (isinstance(bb, (list, tuple)) and len(bb) == 4):
        return None
    best, best_gap = None, None
    for c in blocks:
        cb = c.get("bbox")
        if c.get("kind") != "chart" or c.get("id") not in rows_by_id or c.get("page") != b.get("page") or not (isinstance(cb, (list, tuple)) and len(cb) == 4):
            continue
        gap = bb[1] - cb[3]
        if min(bb[2], cb[2]) - max(bb[0], cb[0]) > 0 and -6 <= gap <= 120 and (best_gap is None or gap < best_gap):
            best, best_gap = rows_by_id[c["id"]], gap
    return best


def _sql_block(con, info, base: dict, sql: str, scenario: str | None = None) -> dict:
    """확정 SQL을 블록 기준 월에 실행하고 금액 정밀도를 보존한다.

    Args:
        con: 읽기 전용 연결.
        info: backend 월·버전 목록.
        base: 블록 기준 연월.
        sql: 확정 SQL.
        scenario: 구분. 생략하면 ACTUAL.
    Returns:
        표·누락 상태. 소수 및 큰 정수 셀은 정확한 십진 문자열.
    Raises:
        DB·설정 오류를 전달한다. SqlRejected는 누락 이유로 반환한다.
    Side Effects:
        허용된 읽기 전용 SQL을 실행하며 파일을 만들지 않는다.
    """
    from ..chat import sqlguard
    from ..config import get_settings
    cur = next((v for v in info["months"] if v["year"] == base["year"] and v["month"] == base["month"]), None)
    if not cur:
        return {"table": None, "missing": True, "text": "데이터 없음"}
    params = {"version": cur["version"], "version_prev": db.previous_version(con, cur["version"]) or cur["version"],
              "base_year": base["year"], "base_month": base["month"], "scn": scenario or "ACTUAL"}
    s = get_settings()
    try:
        r = sqlguard.execute(con, sql, params, row_limit=s.chat_row_limit, timeout_s=s.chat_sql_timeout_seconds)
    except sqlguard.SqlRejected as e:
        return {"table": None, "missing": True, "text": f"SQL 을 실행할 수 없습니다({e.code})"}
    return {"table": {"columns": list(r.columns), "rows": exact_json_value(r.rows), "truncated": r.truncated},
            "missing": r.row_count == 0, "state": cur["state"]}


def _why(kind, res, b, metrics, orgs) -> list[str]:
    """'왜 못 채웠는가'를 코드가 만든다(5단계 ⓘ 표시용). 값은 만들지 않고 이유 글만 만든다."""
    out: list[str] = []
    mlist = ", ".join(sorted(metrics))
    if b.get("sql"):                                              # 확정 SQL 블록: 결과가 없거나 실행이 막힌 이유
        return [str(res.get("text") or "이 기준 월에 SQL 조회 결과가 없습니다")[:120]]
    if kind in ("paragraph", "footnote"):
        txt = str(b.get("text") or "")
        if not _metric_in(txt, metrics):
            out.append(f"문장에서 지표 이름({mlist})을 찾지 못해 어느 DB 값을 넣을지 정할 수 없는 자리입니다" + (" (Gap 합계 문장만 자동으로 계산합니다)" if kind == "footnote" else ""))
        else:
            out.append("문장의 조직·세부 항목·비교 기준을 데이터와 연결하지 못했거나 해당 값이 없습니다")
    elif kind in ("table", "spec_table", "breakdown", "metric_table"):
        rows = res.get("rows") or []
        hr = int(res.get("header_rows") or 1)
        heads = [" ".join(t for t in (str((rows[i][j] if j < len(rows[i]) else {}).get("text") or "") for i in range(min(hr, len(rows)))) if t) for j in range(max((len(r) for r in rows), default=0))]       # 열 이름 = 머리줄 글자를 위에서 아래로 이은 것(병합으로 가려진 칸은 빈 글자)
        no_row, no_cmp, no_cause = [], set(), False
        for r in rows[hr:]:
            cells = r[1:]
            if cells and all(c.get("missing") and c.get("text") in ("[값]", "데이터 없음") for c in cells) and (r[0].get("text") not in ("", None)):
                lab = str(r[0].get("text"))
                if not _metric_in(lab, metrics) and not match_org(lab, orgs) and all(c.get("text") in ("[값]", "데이터 없음") for c in cells):
                    no_row.append(lab)
                    continue
            for j, c in enumerate(cells, 1):
                if c.get("missing"):
                    if c.get("text") == "—":
                        no_cause = True
                    elif c.get("text") in ("데이터 없음", "[값]") and j < len(heads):
                        no_cmp.add(heads[j])
        if no_row:
            out.append(f"행 이름 ‘{'’, ‘'.join(no_row[:4])}’ 이(가) 지표 사전({mlist})·조직 목록에 없어 어느 값인지 정할 수 없습니다")
        if no_cmp:
            out.append(f"열 ‘{'’, ‘'.join(sorted(no_cmp)[:4])}’ 의 기준(계획·직전 월·전년 동월 등) 값이 조회 DB 에 없습니다")
        if no_cause:
            out.append("‘주요 원인’ 칸은 수락된 소명이 있는 조직만 채워집니다(소명이 없거나 검토 중)")
    elif kind == "chart":
        out.append("선택한 지표·기간·범위에 해당하는 값이 조회 DB 에 없습니다")
    elif kind == "numbercard":
        for c in res.get("cards") or []:
            if c.get("missing"):
                m = _metric_in(str(c.get("label") or ""), [k for k in metrics if k in METRIC_COL])
                out.append(f"카드 ‘{c.get('label')}’ 에서 지표를 찾지 못했습니다" if m is None else f"카드 ‘{c.get('label')}’ 의 값이 조회 DB 에 없습니다")
    elif kind == "explist":
        out.append("이 기준 월의 Gap·소명이 조회 DB 에 없습니다")
    elif kind == "query":
        out.append(str(res.get("text") or "")[:120])
    return out or ["조회 DB 에서 계산할 수 없는 값이 있습니다"]


_DIR_PAIR = {"하회": ("하회", "상회"), "상회": ("하회", "상회"), "미달": ("미달", "초과"), "초과": ("미달", "초과"),
             "증가": ("감소", "증가"), "감소": ("감소", "증가"), "상승": ("하락", "상승"), "하락": ("하락", "상승")}      # (값이 음수일 때 말, 양수일 때 말)
_SLOT = re.compile(r"\{수치\}(?P<unit>\s*(?:억원|억|원))?(?P<dir>\s*(?:하회|상회|미달|초과|증가|감소|상승|하락))?")


def _fill_sentence(con, info, base, txt, metrics):
    """'영업이익은 {수치}으로 계획 {수치}, 전월 {수치}' 처럼 지표 이름과 비교 말(계획·전월·전년·추정)이 순서대로 나오는 문장을 채운다. 채울 수 없는 자리는 [값].

    각 {수치} 자리는 그 자리 '바로 앞'(이전 자리 뒤부터)에 비교 말이 있는지로 역할을 가른다.
    - 비교 말 없음 → 현재값 그대로("올해 {수치}원").
    - 비교 말 있음 → 보통 현재와 그 기준의 차이("계획 {수치}" = 계획 대비 차이, '대비'라는 글자가 없어도 그렇게 읽힌다).
      비교 말이 자리보다 앞에 오는 문장도, 첫 자리라고 무조건 현재값으로 채우지 않는다 — 현재값과 증감액의 역할을 혼동하면 안 된다.
    - 다만 비교 말 바로 뒤에 '숫자+월'이 붙어 날짜를 가리키면("전년 11월 {수치}원") 비교가 아니라 그 시점 자신의 값이다.
    비교 값 뒤에 '하회·상회·미달·초과·증가·감소·상승·하락'이 있으면 부호 대신 그 말이 방향을 말하므로, 실제 차이의 부호에 맞는 말로 바꾸고 값은 절댓값으로 쓴다."""
    metric = _metric_in(txt, metrics)
    if not metric:
        return txt.replace("{수치}", "[값]"), True
    b = _bases(con, info, base["year"], base["month"], METRIC_COL[metric], SCOPE_ORG.get())
    vals, pos = [], 0
    for mo in _SLOT.finditer(txt):
        segment = txt[pos:mo.start()]
        kws = _KEYWORD.findall(segment)                                   # 이 자리 바로 앞 구간에서만 비교 말을 찾는다(전체 문장에서 찾지 않는다)
        basis = _cname(kws[-1]) if kws else None
        if basis is None:
            vals.append(("v", b["현재"]))
        elif re.search(r"\d{1,2}\s*월\s*$", segment):                     # '전년 11월 {수치}원'처럼 날짜를 가리키면 비교가 아니라 그 시점 자신의 값
            vals.append(("v", b.get(basis)))
        elif b["현재"] is not None and b.get(basis) is not None:
            vals.append(("d", b["현재"] - b[basis]))
        else:
            vals.append(("d", None))
        pos = mo.end()
    it = iter(vals)
    miss = [False]

    def put(m):
        kind, v = next(it)
        if v is None:
            miss[0] = True
            return "[값]" + (m.group("unit") or "") + (m.group("dir") or "")
        word = (m.group("dir") or "").strip()
        if kind == "d" and word in _DIR_PAIR and v != 0:
            neg, pos_ = _DIR_PAIR[word]
            return eok(abs(v)) + "억" + (" " if m.group("dir") and m.group("dir")[0] == " " else "") + (neg if v < 0 else pos_)       # 값 뒤의 '원'은 방향 말로 대신한다
        return (eok(v) if kind == "v" else eok(v, diff=True)) + "억" + re.sub(r"억원|억", "", m.group("unit") or "") + (m.group("dir") or "")
    out = _SLOT.sub(put, txt)
    return out, miss[0]


def _gap_count(gset: dict, scope: set[str] | None = None) -> int | None:
    """기준 월 실적과 다음 월 추정의 소명 대상 Gap을 센다.

    Args: gset 조회된 Gap 그룹, scope 조직 필터. Returns: 건수 또는 데이터가 없으면 None.
    Raises: 내부 Gap 카드의 필수 필드 누락. Side Effects: 없음.
    """
    groups = gset.get("groups") or []
    return sum(1 for group in groups for card in group["cards"] if not scope or card["org_code"] in scope) if groups else None


_ORG_COUNT = re.compile(r"\{수치\}(\s*개)?(?=\s*(?:사업부|조직|부문))")
_GAP_TOTAL = re.compile(r"(Gap\s*총\s*)\{수치\}")


def _fill_text(con, info, base, txt, metrics, gset, orgs):
    """제목·문장·각주의 {수치}를 채운다. 조직 수·Gap 건수는 조회 값으로, 지표 문장은 _fill_sentence 로 채우고, 못 채우면 [값]. 반환: (글, 못 채운 자리가 있는가)."""
    if "{수치}" not in txt:
        return txt, False
    # 지표 이름이 포함돼도 '제휴상품 매출'은 전사 매출이 아니다.
    # 항목별 숫자 연결을 지원하지 않는 문장은 전사 합계로 대신 채우지 않는다.
    metric = _metric_in(txt, metrics)
    if metric:
        prefix = txt[:txt.index(metric)].strip()
        qualifier = re.search(r"([A-Za-z가-힣0-9_/]+)\s*$", prefix)
        general = {"전사", "전체", "당월", "이번달", "현재", "누계", "연간", "월간", "올해", "작년", "전년", "총"}
        general.update(o[key] for o in orgs for key in ("name", "code") if o.get(key))
        named_org = match_org(txt, orgs)
        if ((qualifier and qualifier.group(1) not in general
             and not re.fullmatch(r"\d+(?:년|월)", qualifier.group(1)))
                or (named_org and named_org != SCOPE_ORG.get())):
            return txt.replace("{수치}", "[값]"), True
    n_orgs = len(orgs)
    if n_orgs and _ORG_COUNT.search(txt):
        txt = _ORG_COUNT.sub(f"{n_orgs}개", txt, count=1)
    cnt = _gap_count(gset)
    if cnt is not None and _GAP_TOTAL.search(txt):
        txt = _GAP_TOTAL.sub(lambda m: f"{m.group(1)}{cnt}건", txt, count=1).replace("건건", "건")
    g_first = gset["groups"][0] if gset.get("groups") else None
    if g_first and "{수치}" in txt and "OP Gap" in txt:                                                     # '(OP Gap {수치})' : 그 월 계획 대비 Gap 합계(소명 대상 Gap 건수와 같은 묶음)
        txt = re.sub(r"(OP Gap\s*)\{수치\}", lambda m: m.group(1) + eok(g_first.get("op_total_won", g_first["total_won"]), diff=True) + "억", txt, count=1)
    if "{수치}" in txt and "Gap" in txt and "구성" in txt and txt.count("{수치}") == 1:
        g0 = gset["groups"][0] if gset.get("groups") else None
        if g0:
            return txt.replace("{수치}", eok(g0.get("op_total_won", g0["total_won"]), diff=True) + "억"), False       # 매출 차이는 그대로, 비용 차이는 부호를 뒤집은 영업이익 기여 합계
    if "{수치}" in txt:
        return _fill_sentence(con, info, base, txt, metrics)
    return txt, False


def _label_col(rows, hr, metrics, orgs) -> int:
    """표에서 조직·지표 이름이 가장 많이 들어 있는 열(앞 3열 중). 첫 열이 '구분(본부)' 같은 묶음 열이면 그 오른쪽 열이 라벨 열이다. 못 찾으면 0."""
    ncol = max((len(r) for r in rows), default=0)
    best, bj = 0, 0
    for j in range(min(3, ncol)):
        hits = 0
        for r in rows[hr:]:
            t = str(r[j].get("text") or "") if len(r) > j and r[j]["type"] == "text" else ""
            hits += bool(t and (match_org(t, orgs) or _metric_in(t, metrics)))
        if hits > bj:
            best, bj = j, hits
    return best


def _cell_text(row, j) -> str:
    return str(row[j].get("text") or "") if len(row) > j and row[j]["type"] == "text" else ""


_TOTAL = re.compile(r"^(소\s*계|합\s*계|총\s*계|계)(?=$|[\s(:：])")
SUMMABLE = ("current", "cmp", "cmpval", "gap")


def _row_kind(label: str) -> str | None:
    """행 이름이 소계/합계/총계/계 로 시작하면 subtotal/total('계획' 같은 말은 해당 없음)."""
    m = _TOTAL.match(str(label or "").strip())
    return None if not m else ("subtotal" if m.group(1).replace(" ", "") == "소계" else "total")


class _Acc:
    """동일 열의 조직별 원 금액을 모으고 선택 범위의 완전성을 검사한다."""

    def __init__(self, scope_requested: int = 0):
        """현재 블록의 조직 범위를 누적기에 고정한다.

        Args: scope_requested 조회 가능한 코드로 걸러내기 전 선택 수.
        Returns: 없음. Raises: 없음. Side Effects: 누적기 상태 초기화.
        """
        self.grp, self.all, self.bad, self.bad_grp = [], [], False, False
        self.scope = set(SCOPE_ORGS.get() or ())
        self.scope_requested = scope_requested or len(self.scope)
        self.orgs = set()

    def org(self, code: str, raws: list) -> None:
        """조직 행의 원 금액과 코드를 추가한다.

        Args: code 조직 코드, raws 열별 원 금액 또는 결측.
        Returns: 없음. Raises: 없음. Side Effects: 현재 소계·합계 누적 갱신.
        """
        self.grp.append(raws)
        self.all.append(raws)
        self.orgs.add(code)

    def other(self):
        self.bad = self.bad_grp = True

    def _sum(self, cols: list[dict], rows: list, bad: bool) -> list[dict]:
        """완전한 수치 열만 원 단위에서 합산한다.

        Args: cols 열 정의, rows 조직의 열별 원 금액, bad 범위 누락 여부.
        Returns: 합계 또는 결측 셀 목록. Raises: 금액 형식 오류.
        Side Effects: 없음.
        """
        out = []
        for k, c in enumerate(cols):
            if c["t"] in SUMMABLE and rows and not bad and all(len(r) > k and r[k] is not None for r in rows):
                v = sum((Decimal(str(r[k])) for r in rows), Decimal(0))
                out.append({"text": eok(v, diff=c["t"] in ("cmp", "gap")), "won": _won(v), "missing": False, "sum": True})
            else:
                out.append({"text": "데이터 없음", "missing": True})
        return out

    def sub(self, cols: list[dict]) -> list[dict]:
        """원본의 그룹 행이 유지된 표에서만 소계를 반환한다.

        Args: cols 열 정의. Returns: 소계 또는 결측 셀 목록. Raises: 금액 형식 오류.
        Side Effects: 그룹 누적을 다음 소계에 대비해 초기화한다.
        """
        r = self._sum(cols, self.grp, self.bad_grp or bool(self.scope))
        self.grp, self.bad_grp = [], False
        return r

    def total(self, cols: list[dict]) -> list[dict]:
        """선택한 조직이 각각 한 행씩 있을 때 표의 합계를 반환한다.

        Args: cols 열 정의. Returns: 합계 또는 결측 셀 목록. Raises: 금액 형식 오류.
        Side Effects: 없음.
        """
        incomplete = bool(self.scope_requested) and (self.orgs != self.scope or len(self.all) != self.scope_requested)
        return self._sum(cols, self.all, self.bad or incomplete)


def _metric_for(col: dict, row_metric: str | None, row_is_metric: bool) -> str | None:
    """칸의 지표: 열에 지표가 있으면 그 지표(조직 행). 행 자체가 지표 행이면 행 지표(열 지표와 다르면 None: 섞어 채우지 않는다)."""
    cm = col.get("metric")
    if row_is_metric:
        return row_metric if cm in (None, row_metric) else None
    return cm or row_metric


def _calc(con, info, base, cache, col: dict, metric: str | None, org):
    """열 하나의 칸 값. 반환 (글자, 없음 여부, 원 단위 값 또는 None). 지표가 DB 에 없거나 값이 None 이면 '데이터 없음'(다른 지표로 대신 채우지 않는다)."""
    ct = col.get("t")
    if ct not in SUMMABLE or metric not in METRIC_COL:
        return "데이터 없음", True, None
    key = (metric, org or SCOPE_ORG.get())
    if key not in cache:
        cache[key] = _block_bases(con, info, base, METRIC_COL[metric], org)
    bs = cache[key]
    cur = bs["현재"]
    if ct == "current":
        v = cur
    elif ct == "cmpval":
        v = bs.get(col.get("name"))
    elif ct == "cmp":
        v = cur - bs[col["name"]] if cur is not None and bs.get(col.get("name")) is not None else None
    else:
        v = cur - bs["계획"] if cur is not None and bs["계획"] is not None else None
    if v is None:
        return "데이터 없음", True, None
    return eok(v, diff=ct in ("cmp", "gap")), False, v


def _hdr(text, **kw):
    return {"text": text, "hdr": True, **kw}


_PLACEHOLDER_ORG = re.compile(r"^\s*[가-힣A-Za-z]{1,8}\s*\d{1,3}\s*(?:\(.*\))?\s*$")        # '사업부1', '조직 3', '부문2 (F10)' 처럼 이름 + 번호뿐인 행 이름
_PLACEHOLDER_NAME = re.compile(r"^[가-힣A-Za-z]{1,8}\s*\d{1,3}$")


def org_by_name(label: str, orgs: list[dict]) -> str | None:
    """이름으로만 조직을 찾는다(괄호 안 코드는 보지 않는다). PDF 행 이름의 '(F25)' 가 우연히 다른 조직의 코드와 같아도 그 조직으로 읽지 않게 한다."""
    name_part = re.sub(r"\s*\([^)]*\)\s*$", "", str(label or "")).strip()
    for o in orgs:
        key = o.get("name")
        if key and re.search(rf"(?<![0-9A-Za-z가-힣]){re.escape(key)}(?![0-9A-Za-z가-힣])", name_part):
            return o["code"]
    return None


def is_placeholder_org(label: str, orgs: list[dict]) -> bool:
    """'사업부15 (F66)' 같은 자리표시 조직 이름인가(이름+번호 모양이고, 그 이름이 적재된 조직 이름이 아니다). 괄호 안 코드는 판단에 쓰지 않는다."""
    t = str(label or "").strip()
    name_part = re.sub(r"\s*\([^)]*\)\s*$", "", t).strip()
    return bool(t) and bool(_PLACEHOLDER_NAME.match(name_part)) and not org_by_name(name_part, orgs)


def bind_placeholder_orgs(rows: list, hr: int, lc: int, metrics, orgs: list[dict]) -> tuple[dict[int, dict], int]:
    """PDF 표의 '사업부1·사업부2…' 같은 자리표시 조직 행을 적재된 조직(DB)에 순서대로 묶는다.
    조건: DB 조직과 하나도 맞지 않고(코드·이름), 지표·합계 행이 아닌 '이름+번호' 행이 둘 이상이며 조직 행 대부분일 때만. 표 행 순서대로 DB 조직(코드순, 범위로 고른 조직이 있으면 그 조직)을 하나씩 배정한다.
    반환: ({행 번호(rows 기준): 조직}, 조직이 모자라 뺀 행 수). 묶지 않으면 ({}, 0)."""
    cand, labeled = [], 0
    for i in range(hr, len(rows)):
        t = _cell_text(rows[i], lc).strip()
        if not t or "{수치}" in t or _row_kind(t):
            continue
        labeled += 1
        if is_placeholder_org(t, orgs) and not _metric_in(t, metrics):
            cand.append(i)
    if len(cand) < 2 or len(cand) < 0.6 * labeled:
        return {}, 0
    scope = set(SCOPE_ORGS.get() or [])
    pool = [o for o in sorted(orgs, key=lambda o: o["code"]) if not scope or o["code"] in scope]
    return {i: pool[k] for k, i in enumerate(cand[:len(pool)])}, max(0, len(cand) - len(pool))


def _verdict_text(gset, org, has_data=True) -> tuple[str, bool]:
    """판정 칸 문구. 근거 없음(Gap 이 없는 것과는 다르다)과 계획·실적 결측을 구분한다.

    - Gap 카드가 있으면 'Gap' + 소명 상태(수락/검토 중)와 비교 기준을 보인다. 여러 기준이면 모두.
    - Gap 이 없고 그 조직의 월 값이 있으면 'Gap 기준 미만'(gap 뷰에 올라오지 않은 항목).
    - 조직을 못 풀었거나 gap 뷰가 비어 있으면 '데이터 없음'(판정 근거 없음).
    """
    if not org or not has_data:
        return "데이터 없음", True                                        # 계획·실적이 없으면 판정할 수 없다(Gap 이 없는 것과 구분)
    cards = [(g["basis_label"], c) for g in (gset or {}).get("groups", []) if g.get("scenario") == "ACTUAL" for c in g["cards"] if c["org_code"] == org]
    if not cards:
        return ("Gap 기준 미만", False) if gset and gset.get("groups") else ("판정 근거 없음", True)
    parts = list(dict.fromkeys(f"{label} Gap" + (" · 소명 수락" if c["explained"] else " · 소명 검토 중") for label, c in cards))
    return " / ".join(parts), False


def _is_org_row(row, lc, orgs, metrics) -> bool:
    t = _cell_text(row, lc).strip()
    if not t or "{수치}" in t or _row_kind(t) or _metric_in(t, metrics):
        return False
    return bool(org_by_name(t, orgs)) or is_placeholder_org(t, orgs)


def _gap_of(con, info, base, code: str):
    v = _bases(con, info, base["year"], base["month"], METRIC_COL["영업이익"], code)
    return None if v["현재"] is None or v["계획"] is None else v["현재"] - v["계획"]


def _ordered_scope(con, info: dict, base: dict, rank: bool) -> list[str]:
    """원본 표와 저장 스펙에서 같은 선택 조직 순서를 사용한다.

    Args: con 읽기 전용 연결, info 조회 버전, base 연월, rank Gap 순위 여부.
    Returns: 선택 순서 또는 Gap 절대값 순서의 코드 목록. 결측은 뒤에 둔다.
    Raises: 조회 오류. Side Effects: 순위 표에서만 손익 데이터를 읽는다.
    """
    scope = list(SCOPE_ORGS.get() or ())
    if rank:
        gaps = {code: _gap_of(con, info, base, code) for code in scope}
        scope.sort(key=lambda code: (gaps[code] is None, -abs(gaps[code] or 0)))
    return scope


def _apply_explicit_orgs(con, info, base, b, rows, hr, lc, metrics, orgs):
    """화면에서 조직을 명시적으로 고른 표: 조직 행을 '고른 조직 수만큼, 각각 한 번씩'으로 다시 만든다. 해당 없으면 None.

    - 첫 조직 행을 본으로 삼아 같은 모양의 행을 만들고 이름을 고른 조직으로 바꾼다. 나머지 원본 조직 행은 뺀다(소계·합계 행은 남긴다).
    - '상위·순위' 표는 고른 조직 안에서 영업이익 Gap 의 절대값이 큰 순으로 놓는다. 값이 없는 조직도 행에 남긴다('데이터 없음').
    """
    if not SCOPE_ORGS.get():
        return None
    org_rows = [i for i in range(hr, len(rows)) if _is_org_row(rows[i], lc, orgs, metrics)]
    if not org_rows:
        return None
    scope = _ordered_scope(con, info, base, bool(b.get("_rank")))
    by_code = {o["code"]: o for o in orgs}
    chosen = [by_code[c] for c in scope if c in by_code]
    first, drop = org_rows[0], set(org_rows)
    template = rows[first]
    new_rows = []
    for o in chosen:
        r = [dict(c) for c in template]
        r[lc] = {"type": "text", "text": o["name"]}
        new_rows.append(r)
    out = rows[:first] + new_rows + [r for i, r in enumerate(rows) if i > first and i not in drop]
    asked = int(b.get("_scope_requested") or len(scope))
    placeholder = _cell_text(template, lc).strip()
    b["_org_note"] = (f"선택한 {len(chosen)}개 조직으로 표를 채웠습니다" + (f"(원본의 ‘{placeholder}’ 같은 자리표시 이름은 쓰지 않았습니다)" if is_placeholder_org(placeholder, orgs) else "")
                      + (f". 고른 {asked}곳 중 {asked - len(chosen)}곳은 조회 DB에 없는 조직이라 뺐습니다" if asked > len(chosen) else "") + ".")
    return out


def _fill_table(con, info, base, b, metrics, orgs, cause, orig):
    rows = b.get("rows") or []
    hr = int(b.get("header_rows") or 0)
    ncol = max((len(r) for r in rows), default=0)
    lead = 0
    for r in rows:                                   # 숫자 칸이 없는 맨 위 줄들은 머리줄(두 줄짜리 머리 보정)
        if any(c.get("type") == "number" for c in r):
            break
        lead += 1
    hr = max(hr, min(lead, max(1, len(rows) - 1)))
    spans = b.get("header_spans")
    lay = TH.header_layout(rows, hr, spans)
    cols = derive_spec(rows, hr, metrics, orgs, spans)["cols"]
    lc = _label_col(rows, hr, metrics, orgs)
    extra = [x for x in (b.get("extra_cols") or []) if x in ("계획", "직전 월", "전년 동월", "직전 추정")]
    out, any_missing, cache, acc = [], False, {}, _Acc(b.get("_scope_requested", 0))
    picked = _apply_explicit_orgs(con, info, base, b, rows, hr, lc, metrics, orgs)                 # 화면에서 고른 조직이 있으면 그 조직이 표의 행을 정한다(원본 행 수·자리표시 이름·코드가 덮어쓰지 못한다)
    if picked is not None:
        rows = picked
    bound, dropped = ({}, 0) if picked is not None else bind_placeholder_orgs(rows, hr, lc, metrics, orgs)
    if bound:                                           # 범위로 고른 조직이 원본 행 수보다 많으면, 모자란 만큼 같은 모양의 행을 더 만들어 뒤에 끼워 넣는다(원본 행 수로 자르지 않는다)
        scope = set(SCOPE_ORGS.get() or [])
        have = {o["code"] for o in bound.values()}
        more = [o for o in sorted(orgs, key=lambda o: o["code"]) if o["code"] in scope and o["code"] not in have]
        if more:
            at = max(bound) + 1                                            # 마지막으로 묶은 조직 행 바로 다음(그 뒤 소계·합계 행이 이 조직들도 포함해 더하게)
            template = [dict(c) for c in rows[max(bound)]]
            new_rows = [[dict(c) for c in template] for _ in more]
            rows[at:at] = new_rows
            bound = {(i if i < at else i + len(more)): v for i, v in bound.items()}
            bound.update({at + k: org for k, org in enumerate(more)})
    if bound or dropped:
        b["_org_note"] = (f"PDF의 '{_cell_text(rows[min(bound or {hr: 0})], lc).strip()}' 같은 조직 이름이 적재된 데이터에 없어, 적재된 조직 {len(bound)}곳을 표 순서대로 채웠습니다"
                          + (f"(조직이 모자라 {dropped}행은 뺐습니다)" if dropped else "") + ". 다른 조직으로 바꾸려면 3단계 ‘범위’에서 조직을 고르세요.")
    for i in range(hr):                              # 머리: 병합(colspan/rowspan)까지 격자 그대로
        row = []
        for c in lay["cells"][i]:
            d = _hdr(retime(c["text"], orig, base) if not c.get("hide") else "")
            d.update({k: c[k] for k in ("colspan", "rowspan", "hide") if k in c})
            row.append(d)
        for x in extra:
            row.append(_hdr(f"{x} 대비", **({"rowspan": hr} if i == 0 and hr > 1 else {}), **({"hide": True} if i else {})))
        out.append(row)
    for ri, row in enumerate(rows[hr:], hr):
        if ri in bound:                              # 자리표시 조직 행: 적재된 조직의 이름으로 바꿔 그 조직 값을 채운다
            row = [dict(c) for c in row]
            row[lc] = {"type": "text", "text": bound[ri]["name"]}
        elif dropped and is_placeholder_org(_cell_text(row, lc), orgs) and not _metric_in(_cell_text(row, lc), metrics):
            continue                                 # 배정할 조직이 모자라 남은 자리표시 행은 뺀다
        label = _cell_text(row, lc).replace("{수치}", "[값]") if not match_org(_cell_text(row, lc), orgs) else _cell_text(row, lc)
        lead = [_cell_text(row, j).replace("{수치}", "[값]") for j in range(lc)]       # 라벨 열 왼쪽의 묶음 열(본부A 같은 구분)은 글자 그대로
        rk = next((k for k in (_row_kind(t) for t in lead + [label]) if k), None)
        if rk:                                       # 소계·합계: 같은 열의 사업부 행 값을 코드가 더한다
            sums = acc.sub(cols) if rk == "subtotal" else acc.total(cols)
            sums = sums[:ncol - 1 - lc] + [{"text": "데이터 없음", "missing": True}] * max(0, ncol - 1 - lc - len(sums))
            out.append([{"text": t} for t in lead] + [{"text": label}] + sums + [{"text": "데이터 없음", "missing": True} for _ in extra])
            any_missing |= any(c["missing"] for c in sums) or bool(extra)
            continue
        org = match_org(label, orgs)
        if org and SCOPE_ORGS.get() and org not in SCOPE_ORGS.get():                       # 범위로 고른 조직이 아닌 조직 행은 뺀다
            continue
        metric = _metric_in(label, metrics)
        row_is_metric = bool(metric)
        if metric is None and org:
            metric = "영업이익"
        gm = None
        if metric is None and (b.get("guess") or {}).get(label) in METRIC_COL:           # AI 가 추측한 지표(5단계 ⓘ 로 추측임을 표시)
            metric = gm = b["guess"][label]
            row_is_metric = True
        resolved = bool(org or row_is_metric)
        cells, raws = [{"text": t} for t in lead] + [{"text": label, **({"guess": gm} if gm else {})}], []
        for j in range(lc + 1, ncol):
            c = row[j] if j < len(row) else {"type": "number"}
            col = cols[j - lc - 1] if j - lc - 1 < len(cols) else {"t": "unknown"}
            raw = None
            if col["t"] == "verdict":                                      # 판정: 해당 조직·월의 Gap 근거. PDF 에 인쇄된 예시 판정 문구·임계값을 가져오지 않는다
                vb = (cache.get(("영업이익", org)) or _bases(con, info, base["year"], base["month"], METRIC_COL["영업이익"], org)) if (resolved and org) else None
                txt, miss = _verdict_text(b.get("_gset"), org if resolved else None, has_data=bool(vb and vb["현재"] is not None and vb["계획"] is not None))
            elif col["t"] == "cause":                                        # 원인 칸은 조직이 안 풀려도(resolved=False) 원본 PDF의 예시 문구를 그대로 보여주지 않는다
                t = cause.get(org) if (resolved and org) else None
                txt, miss = (t, False) if t else ("—", True)
            elif resolved:
                txt, miss, raw = _calc(con, info, base, cache, col, _metric_for(col, metric, row_is_metric), org)
            elif c["type"] == "text":
                txt = str(c.get("text") or "")
                miss = "{수치}" in txt                                         # 가려 둔 숫자 자리가 화면에 그대로 새지 않게 [값] 으로
                txt = txt.replace("{수치}", "[값]")
            else:
                txt, miss = "[값]", True
            raws.append(raw)
            cells.append({"text": txt, "missing": miss, **({"won": _won(raw)} if raw is not None else {})})
            any_missing |= miss
        for x in extra:                                       # AI 편집으로 더한 '○○ 대비' 열: 같은 행의 현재 값과 비교 값의 차이(코드 계산)
            bs = cache.get((metric, org or SCOPE_ORG.get())) if resolved else None
            if resolved and bs is None and metric in METRIC_COL:
                bs = cache[(metric, org or SCOPE_ORG.get())] = _block_bases(con, info, base, METRIC_COL[metric], org)
            ok = bs is not None and bs["현재"] is not None and bs.get(x) is not None
            cells.append({"text": eok(bs["현재"] - bs[x], diff=True) if ok else "데이터 없음", "won": _won(bs["현재"] - bs[x]) if ok else None, "missing": not ok})
            any_missing |= not ok
        if org:
            acc.org(org, raws)
        else:
            acc.other()
        out.append(cells)
    return out, any_missing


def _breakdown(con, info, base, metric, limit=None):
    """비용 상세(또는 매출 상세): 항목 계층 1단계(cat1)별 당월 실적과 계획 대비. fact 의 값을 합산한다."""
    y, m = base["year"], base["month"]
    ver = _best_version(info, y, m)
    if ver is None or metric not in ("영업비용", "매출"):
        return [[{"text": "항목"}, {"text": "당월"}, {"text": "계획比"}]], True
    q = ("SELECT cat1, SUM(CASE WHEN scenario='ACTUAL' THEN amount_won ELSE 0 END) a, SUM(CASE WHEN scenario='PLAN' THEN amount_won ELSE 0 END) p, "
         "SUM(CASE WHEN scenario='PLAN' THEN 1 ELSE 0 END) pn FROM fact WHERE version=? AND kind=? AND year=? AND month=? AND scenario IN ('ACTUAL','PLAN') GROUP BY cat1 ORDER BY ABS(SUM(CASE WHEN scenario='ACTUAL' THEN amount_won ELSE 0 END)) DESC LIMIT 6")
    rows = con.execute(q, (ver, metric, y, m)).fetchall()
    out = [[{"text": f"{metric} 상세 (억원)"}, {"text": f"{m}월"}, {"text": "계획比"}]]
    if isinstance(limit, int) and 0 < limit < len(rows):                   # "큰 항목 5개"처럼 개수를 정하면 그 수만큼만(이미 큰 순)
        rows = rows[:limit]
    for r in rows:
        out.append([{"text": r["cat1"] or "(분류 없음)"}, {"text": eok(r["a"]), "won": _won(r["a"]), "missing": False},
                    {"text": eok(r["a"] - r["p"], diff=True) if r["pn"] else "데이터 없음", "won": _won(r["a"] - r["p"]) if r["pn"] else None, "missing": not r["pn"]}])
    return out, not rows


# ===================================================================== 5단계: 보고 문장(OpenAI)
@amount_precision()
def build_facts(base: dict, assign: dict, gi: int = 0) -> list[dict]:
    """보고서용 뷰의 숫자와 수락 소명으로 문장 작성 근거를 구성한다.

    Args:
        base: 기준 year·month.
        assign: 이전 개발 화면 호환 인자. 분류는 백엔드가 담당하므로 여기서는 사용하지 않는다.
        gi: 표시할 Gap 비교 그룹 번호.
    Returns:
        확인된 지표·수락 소명의 id·kind·text 목록.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        보고서용 뷰를 읽는다. 분류·원인별 금액 배분·업무 데이터 저장을 하지 않는다.
    """
    info = months()
    y, m = base["year"], base["month"]
    cur = next((v for v in info["months"] if v["year"] == y and v["month"] == m), None)
    if not info["db_ready"] or cur is None:
        return []
    con = _con()
    facts: list[dict] = []
    try:
        names = {"매출": ("매출", "매출"), "영업비용": ("비용", "영업비용"), "영업이익": ("영업이익", "영업이익")}
        for metric in [k for k in ("매출", "영업비용", "영업이익") if k in info["metrics"]]:
            bs = _bases(con, info, y, m, METRIC_COL[metric], None)
            if bs["현재"] is None:
                continue
            kind, label = names[metric]
            parts = []
            for nm in ("계획", "직전 월", "전년 동월"):
                if bs[nm] is not None:
                    parts.append(f"{nm} 대비 {eok(bs['현재'] - bs[nm], diff=True)}억원")
            facts.append({"kind": kind, "text": f"{y}년 {m}월 전사 {label} 실적은 {eok(bs['현재'])}억원" + ("이며, " + ", ".join(parts) + "입니다." if parts else "입니다.")})
        g = gaps(y, m)
        grp = g["groups"][gi] if g["groups"] and 0 <= gi < len(g["groups"]) else None
        if grp:
            explained = sorted([c for c in grp["cards"] if c["explained"]], key=lambda c: -abs(c["diff_won"]))[:2]
            for c in explained:
                facts.append({"kind": "소명", "text": f"{c['org_name']}의 {c['item']} {grp['basis_label']} Gap은 {eok(c['diff_won'], diff=True)}억원이며, 수락된 소명 원문은 \"{c['summary']}\"입니다."})
    finally:
        con.close()
    return [{"id": f"F{i}", **f} for i, f in enumerate(facts, 1)]


def ai_status_ko(result: dict, limit: int) -> dict:
    """생성 결과에서 'AI 문장이 쓰였는지, 안 됐다면 이유'를 사람이 읽는 말로. 키 값은 다루지 않는다."""
    sents = result.get("sentences") or []
    if any(s.get("source") == "ai" for s in sents):
        replaced = [s for s in sents if s.get("source") == "template" and s.get("reason") and "FILL" not in s["reason"]]
        return {"ok": True, "code": "ok", "message": "AI 문장 생성 성공" + (f" (숫자 검증 실패로 기본 문구로 대체된 문장 {len(replaced)}개)" if replaced else "")}
    reason = (sents[0].get("reason") if sents else None) or ""
    err = result.get("error") or ""
    if "NO_API_KEY" in reason:
        return {"ok": False, "code": "NO_API_KEY", "message": "키 없음 — ai/.env 에 OPENAI_API_KEY 를 넣고 서버를 재시작하세요. 기본 문구로 대체했습니다."}
    if "DAILY_LIMIT_EXCEEDED" in reason:
        return {"ok": False, "code": "DAILY_LIMIT", "message": f"오늘 AI 호출 한도({limit}회)에 도달했습니다. 기본 문구로 대체했습니다."}
    if reason.startswith("AI_CALL_FAILED") or err:
        e = err or reason.split(":", 1)[-1]
        if "Connection" in e or "Timeout" in e:
            return {"ok": False, "code": "NETWORK", "message": f"네트워크 연결 실패({e}). 기본 문구로 대체했습니다."}
        if "Authentication" in e or "401" in e or "PermissionDenied" in e:
            return {"ok": False, "code": "AUTH", "message": f"키가 거절되었습니다({e}). 키를 확인하세요. 기본 문구로 대체했습니다."}
        if "RateLimit" in e or "429" in e:
            return {"ok": False, "code": "RATE_LIMIT", "message": f"OpenAI 사용 한도/속도 제한({e}). 기본 문구로 대체했습니다."}
        return {"ok": False, "code": "CALL_FAILED", "message": f"AI 호출 실패({e}). 기본 문구로 대체했습니다."}
    return {"ok": False, "code": "VALIDATION", "message": f"AI 문장이 숫자·금지어 검증을 통과하지 못해 모두 기본 문구로 대체했습니다({reason or '사유 없음'})."}


def generate_sentences(base: dict, assign: dict, gi: int = 0, force: bool = False) -> dict:
    from ..config import get_settings
    from ..services import key_messages
    facts = build_facts(base, assign, gi)
    if not facts:
        return {"facts": [], "sentences": [], "usage": {"input_tokens": 0, "output_tokens": 0, "cached": False},
                "status": {"ok": False, "code": "NO_DATA", "message": "문장을 만들 데이터가 없습니다(기준 월 데이터 없음)."}}
    cur = next(v for v in months()["months"] if v["year"] == base["year"] and v["month"] == base["month"])
    r = key_messages.generate(facts, "final" if cur["kind"] in ("master", "close") else "provisional", force=force)
    return {"facts": facts, "sentences": r["sentences"], "usage": r["usage"], "model": r["model"], "status": ai_status_ko(r, get_settings().ai_daily_call_limit)}


def _metric_table(con, info, base, metrics, compare):
    """지표별 표(AI 편집으로 추가): 행=지표, 열=당월 실적 + 선택한 비교 기준과의 차이. 지표 사전에 없는 이름은 호출 전에 막는다."""
    y, m = base["year"], base["month"]
    comp = [c for c in compare if c in ("계획", "직전 월", "전년 동월", "직전 추정")]
    out = [[{"text": "지표 (억원)"}, {"text": f"{m}월"}] + [{"text": f"{c} 대비"} for c in comp]]
    miss = False
    for mt in metrics:
        if mt not in METRIC_COL:
            continue
        bs = _bases(con, info, y, m, METRIC_COL[mt], None)
        row = [{"text": mt}, {"text": eok(bs["현재"]) if bs["현재"] is not None else "데이터 없음", "won": _won(bs["현재"]), "missing": bs["현재"] is None}]
        for c in comp:
            ok = bs["현재"] is not None and bs.get(c) is not None
            row.append({"text": eok(bs["현재"] - bs[c], diff=True) if ok else "데이터 없음", "won": _won(bs["현재"] - bs[c]) if ok else None, "missing": not ok})
        miss |= any(c.get("missing") for c in row[1:])
        out.append(row)
    return out, miss


# ===================================================================== 조회형 질문(코드가 DB 로 답한다)
def _tbl(headers, rows):
    return {"headers": headers, "rows": rows}


def _bases_sum(con, info, y, m, col, codes) -> dict:
    """고른 조직들의 현재·비교 기준 합계. 한 조직이라도 그 기준 값이 없으면 그 기준은 None(일부만 더하지 않는다)."""
    per = [_bases(con, info, y, m, col, c) for c in codes]
    return {k: (None if any(p[k] is None for p in per) else sum(p[k] for p in per)) for k in ("현재", "계획", "직전 월", "전년 동월", "직전 추정")}


def _block_bases(con, info: dict, base: dict, col: str, org: str | None = None) -> dict:
    """행의 조직 또는 블록이 선택한 조직 전체에서 손익을 읽는다.

    Args: con 읽기 전용 연결, info 조회 버전, base 연월, col 지표 열, org 조직 행의 코드.
    Returns: 현재·비교 기준의 원 금액. 선택한 값이 하나라도 없으면 해당 값은 결측.
    Raises: 조회 오류. Side Effects: 손익 뷰를 조회한다.
    """
    year, month = base["year"], base["month"]
    scope = SCOPE_ORGS.get()
    if scope and org is None:
        return _bases_sum(con, info, year, month, col, scope)
    return _bases(con, info, year, month, col, org or SCOPE_ORG.get())


def q_value(base, metric, org, compare):
    info = months()
    con = _con()
    try:
        y, m = base["year"], base["month"]
        picked = list(QUERY_ORGS.get() or []) if not org else []
        bs = _bases_sum(con, info, y, m, METRIC_COL[metric], picked) if picked else _bases(con, info, y, m, METRIC_COL[metric], org)
        names = {o["code"]: o["name"] for o in info["orgs"]}
        who = (f"지정한 {len(picked)}개 조직({', '.join(names.get(c, c) for c in picked)}) 합계" if picked else None) or next((o["name"] for o in info["orgs"] if o["code"] == org), None) or "전사"
        if bs["현재"] is None:
            vv = _best_version(info, y, m)
            hint = (" 이 달은 아직 마감 전인 잠정 자료라 일부 조직만 들어 있어요." if str(vv or "").startswith("provisional") else
                    (" 이 달은 아직 적재된 자료가 없어요." if vv is None else ""))
            return {"text": f"{y}년 {m}월 {who} {metric}: 데이터 없음(조회 DB에 값이 없습니다).{hint}"}
        text = f"{y}년 {m}월 {who} {metric} 실적은 {eok(bs['현재'])}억원입니다."
        comps = [compare] if compare else ["계획", "직전 월", "전년 동월"]
        parts = []
        for c in comps:
            v = bs.get(c)
            parts.append(f"{c} 대비 {eok(bs['현재'] - v, diff=True)}억원" if v is not None else f"{c} 대비 데이터 없음")
        return {"text": text + " " + ", ".join(parts) + "."}
    finally:
        con.close()


def _qorg_sql(alias: str = "org_code") -> tuple[str, tuple]:
    """채팅 질문이 조직을 지정했으면 그 조직으로만 좁히는 SQL 조각과 인자(없으면 빈 조각)."""
    codes = list(QUERY_ORGS.get() or [])
    return ((f" AND {alias} IN ({','.join('?' * len(codes))})", tuple(codes)) if codes else ("", ()))


def _qorg_cards(cards):
    codes = set(QUERY_ORGS.get() or [])
    return [c for c in cards if not codes or (c[1] if isinstance(c, tuple) else c)["org_code"] in codes]


def _qorg_note() -> str:
    codes = list(QUERY_ORGS.get() or [])
    if not codes:
        return ""
    names = {o["code"]: o["name"] for o in months()["orgs"]}
    return f" (질문에서 지정한 {len(codes)}개 조직: {', '.join(names.get(c, c) for c in codes)})"


def partial_company_note(base: dict) -> str | None:
    """그 달 자료가 일부 조직만 있는 잠정이면(전사 합계가 아니다) 그 사실을 알리는 문장. 전 조직이 있으면 None.
    전사 값을 묻는 질문이 일부 조직 합계를 전사 값처럼 답하지 않게 한다."""
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    if not ver or not str(ver).startswith("provisional"):
        return None
    con = _con()
    try:
        have = _org_cover(con, ver, base["year"], base["month"], "ACTUAL")
    finally:
        con.close()
    total = len(info["orgs"])
    if not have or len(have) >= total:
        return None
    names = {o["code"]: o["name"] for o in info["orgs"]}
    return (f"{base['year']}년 {base['month']}월은 아직 마감 전인 잠정 자료로 {len(have)}개 조직({', '.join(sorted(names.get(c, c) for c in have))})만 있어 전사 값을 낼 수 없습니다. "
            "조직을 지정하거나(공통 조직끼리 비교) 확정된 월로 물어봐 주세요.")


def q_org_rank(base, metric, order, limit):
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        col = METRIC_COL[metric]
        qs, qa = _qorg_sql()
        rows = con.execute(f"SELECT org_code, org_name, SUM({col}) s FROM v_op WHERE version=? AND year=? AND month=? AND scenario='ACTUAL'{qs} GROUP BY org_code, org_name "
                           f"ORDER BY s {'ASC' if order == 'asc' else 'DESC'}, org_code" + (" LIMIT ?" if limit else ""), (ver, base["year"], base["month"]) + qa + ((int(limit),) if limit else ())).fetchall() if ver else []
        if not rows:
            return {"text": f"{base['year']}년 {base['month']}월 조직별 {metric}: 데이터 없음."}
        return {"text": f"{base['year']}년 {base['month']}월 조직별 {metric} 실적 순위(억원, {'낮은' if order == 'asc' else '높은'} 순)입니다.{_qorg_note()}",
                "table": _tbl(["순위", "조직", f"{metric}(억원)"], [[str(i), r["org_name"], eok(r["s"])] for i, r in enumerate(rows, 1)])}
    finally:
        con.close()


def q_org_plan_gap(base, metric, limit):
    """조직별 계획 대비 차이(실적 − 계획)를 차이의 절댓값이 큰 순으로 보여 준다. 값은 모두 코드가 보고서용 뷰에서 계산한다."""
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        col = METRIC_COL[metric]
        qs, qa = _qorg_sql()
        rs = con.execute(f"SELECT org_name, SUM(CASE WHEN scenario='ACTUAL' THEN {col} ELSE 0 END) a, SUM(CASE WHEN scenario='PLAN' THEN {col} ELSE 0 END) p "
                         f"FROM v_op WHERE version=? AND year=? AND month=?{qs} GROUP BY org_code, org_name", (ver, base["year"], base["month"]) + qa).fetchall()
        rs = [r for r in rs if r["p"]]
        if not rs:
            return {"text": f"{base['year']}년 {base['month']}월 조직별 {metric} 계획: 데이터 없음."}
        rs = sorted(rs, key=lambda r: (-abs(r["a"] - r["p"]), r["org_name"]))
        if limit:
            rs = rs[:int(limit)]
        return {"text": f"{base['year']}년 {base['month']}월 조직별 {metric} 계획 대비 차이(실적 − 계획, 억원)가 큰 순입니다.{_qorg_note()}",
                "table": _tbl(["순위", "조직", f"{metric} 계획(억원)", f"{metric} 실적(억원)", "계획 대비 차이(억원)"],
                              [[str(i), r["org_name"], eok(r["p"]), eok(r["a"]), eok(r["a"] - r["p"], diff=True)] for i, r in enumerate(rs, 1)])}
    finally:
        con.close()


def q_gap_orgs(base):
    """백엔드 Gap 대상 조직과 보고 항목을 표시한다.

    Args:
        base: 기준 year·month.
    Returns:
        중복 제거한 조직 수와 항목별 차이·소명 표.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        보고서용 뷰 조회만 수행한다.
    """
    result = gaps(base["year"], base["month"])
    if not result["groups"]:
        return {"text": f"{base['year']}년 {base['month']}월에는 Gap 데이터가 없습니다."}
    cards = _qorg_cards([(group, card) for group in result["groups"] for card in group["cards"]])
    if not cards:
        return {"text": f"{base['year']}년 {base['month']}월 {('지정한 조직' if QUERY_ORGS.get() else '')}의 Gap이 없습니다.{_qorg_note()}"}
    org_count = len({card["org_code"] for _, card in cards})
    return {"text": f"{base['year']}년 {base['month']}월 보고 항목 Gap이 있는 조직은 {org_count}곳, {len(cards)}건입니다(비교 기준별 표시).{_qorg_note()}",
            "table": _tbl(["조직", "항목", "구분", "비교", "Gap(억원)", "소명"],
                          [[c["org_name"], c["item"], group["scenario"], group["basis_label"], eok(c["diff_won"], diff=True), "수락됨" if c["explained"] else "검토 중/없음"]
                           for group, c in sorted(cards, key=lambda pair: -abs(pair[1]["diff_won"]))])}


GAP_KIND_LABEL = {("ITEM_GAP", "PLAN"): "계획 대비 보고 항목 Gap", ("ITEM_GAP", "PREVIOUS"): "직전 추정 대비 보고 항목 Gap"}


def _gap_label(gt, basis):
    return GAP_KIND_LABEL.get((gt, basis)) or f"{gt} · {basis}"


def q_gap_count(base):
    """Gap 전체 건수와 종류별(유형·비교 기준) 건수. 모두 DB 의 gap 표를 코드가 센다."""
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        qs, qa = _qorg_sql()
        rows = con.execute(f"SELECT gap_type, basis, COUNT(*) n FROM gap WHERE version=? AND year=? AND month=?{qs} GROUP BY gap_type, basis ORDER BY n DESC, gap_type, basis", (ver, base["year"], base["month"]) + qa).fetchall() if ver else []
        if not rows:
            return {"text": "Gap 데이터가 없습니다(조회 DB 에 gap 이 적재되지 않았습니다)."}
        total = sum(r["n"] for r in rows)
        parts = ", ".join(f"{_gap_label(r['gap_type'], r['basis'])} {r['n']}건" for r in rows)
        return {"text": f"{base['year']}년 {base['month']}월 소명 대상 Gap은 모두 {total}건입니다({parts}).{_qorg_note()}",
                "table": _tbl(["종류", "건수"], [[_gap_label(r["gap_type"], r["basis"]), str(r["n"])] for r in rows] + [["합계", str(total)]])}
    finally:
        con.close()


def q_org_gap_count(base, limit=None):
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        qs, qa = _qorg_sql()                                                                    # 질문이 조직을 지정했으면 그 조직 안에서만 센다
        rows = con.execute(f"SELECT org_code, org_name, COUNT(*) n FROM gap WHERE version=? AND year=? AND month=?{qs} GROUP BY org_code, org_name ORDER BY n DESC, org_code" + (" LIMIT ?" if limit else ""),
                           (ver, base["year"], base["month"]) + qa + ((int(limit),) if limit else ())).fetchall() if ver else []
        if not rows:
            return {"text": f"{base['year']}년 {base['month']}월 {'지정한 조직의 ' if qa else ''}Gap 데이터가 없습니다.{_qorg_note()}"}
        tot = con.execute(f"SELECT COUNT(*) FROM gap WHERE version=? AND year=? AND month=?{qs}", (ver, base["year"], base["month"]) + qa).fetchone()[0]
        return {"text": f"{base['year']}년 {base['month']}월 조직별 Gap 건수입니다(전체 {tot}건, 건수 많은 순, 같으면 조직 코드 순).{_qorg_note()}",
                "table": _tbl(["순위", "조직", "Gap 건수"], [[str(i), r["org_name"], str(r["n"])] for i, r in enumerate(rows, 1)])}
    finally:
        con.close()


def q_explanation_count(base: dict) -> dict:
    """소명 이력을 검토 항목별 최신 회차로 묶어 상태별 건수를 표시한다.

    Args:
        base: 조회할 year·month.
    Returns:
        검토 항목 단위 소명 건수와 Gap 비교 항목 연결 수.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        보고서용 뷰만 조회한다. 소명 회차·상태를 변경하지 않는다.
    """
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        qs, qa = _qorg_sql()                                                                      # 질문이 조직을 지정했으면 그 조직의 소명만 센다(전 조직으로 새지 않게)
        rows = con.execute("WITH latest AS (SELECT status, ROW_NUMBER() OVER (PARTITION BY gap_key ORDER BY rounds DESC, explanation_id DESC) rn "
                           f"FROM explanation WHERE version=? AND year=? AND month=?{qs}) SELECT COALESCE(status,'상태 없음') st, COUNT(*) n "
                           "FROM latest WHERE rn=1 GROUP BY status ORDER BY n DESC, st", (ver, base["year"], base["month"]) + qa).fetchall() if ver else []
        if not rows:
            return {"text": f"{base['year']}년 {base['month']}월 {'지정한 조직의 ' if qa else ''}소명 데이터가 없습니다.{_qorg_note()}"}
        total = sum(r["n"] for r in rows)
        if qa:
            return {"text": f"{base['year']}년 {base['month']}월 소명은 검토 항목 기준 {total}건입니다(" + ", ".join(f"{r['st']} {r['n']}건" for r in rows) + f").{_qorg_note()}",
                    "table": _tbl(["상태", "건수"], [[r["st"], str(r["n"])] for r in rows] + [["합계", str(total)]])}
        ng = con.execute("SELECT COUNT(*) FROM gap WHERE version=?", (ver,)).fetchone()[0]
        return {"text": f"소명은 검토 항목 기준 모두 {total}건입니다(" + ", ".join(f"{r['st']} {r['n']}건" for r in rows) + f"). Gap 비교 {ng}건 중 소명이 연결된 항목은 {ng - len(_unlinked(con, ver))}건입니다.",
                "table": _tbl(["상태", "건수"], [[r["st"], str(r["n"])] for r in rows] + [["합계", str(total)]])}
    finally:
        con.close()


def _unlinked(con: db.Conn, ver: str) -> list:
    """소명 gap_key가 연결되지 않은 Gap 비교 항목을 조회한다.

    Args:
        con: 읽기 전용 DB 연결.
        ver: 조회 버전.
    Returns:
        소명이 없는 Gap 식별자 행 목록.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        읽기 전용 SQL 한 번을 실행한다.
    """
    return con.execute("SELECT g.gap_id FROM gap g WHERE g.version=? AND NOT EXISTS "
                       "(SELECT 1 FROM explanation e WHERE e.version=g.version AND g.gap_id=e.gap_key || '-' || g.basis)", (ver,)).fetchall()


def q_cost_top(base, limit=None, org=None, metric="영업비용"):
    """비용(또는 매출) 상위 소분류 항목. 조직을 주면 그 조직만."""
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        n = int(limit) if limit else 10
        sql = "SELECT COALESCE(NULLIF(cat2,''), NULLIF(cat1,''), item) nm, SUM(amount_won) s FROM fact WHERE version=? AND kind=? AND year=? AND month=? AND scenario IN ('ACTUAL','ESTIMATE')" + (" AND org_code=?" if org else "") + " GROUP BY nm ORDER BY s DESC LIMIT ?"
        rows = con.execute(sql, (ver, metric, base["year"], base["month"]) + ((org,) if org else ()) + (n,)).fetchall() if ver else []
        if not rows:
            return {"text": f"{base['year']}년 {base['month']}월 {metric} 항목: 데이터 없음."}
        who = next((o["name"] for o in info["orgs"] if o["code"] == org), None) or "전사"
        return {"text": f"{base['year']}년 {base['month']}월 {who} {metric} 상위 {len(rows)}개 항목입니다(억원).",
                "table": _tbl(["순위", "항목", "금액(억원)"], [[str(i), r["nm"], eok(r["s"])] for i, r in enumerate(rows, 1)])}
    finally:
        con.close()


def q_monthly(base, metric, org=None):
    """한 지표의 월별 추이(실적 1~현재월, 이후는 추정). 기준 연도의 DB 값만 쓴다."""
    info = months()
    con = _con()
    try:
        col = METRIC_COL[metric]
        vers = [m["version"] for m in info["months"] if m["year"] == base["year"]]
        ver = _best_version(info, base["year"], base["month"])
        rows = con.execute(f"SELECT month, scenario, SUM({col}) s FROM v_op WHERE version=? AND year=? AND scenario IN ('ACTUAL','ESTIMATE')" + (" AND org_code=?" if org else "") + " GROUP BY month, scenario ORDER BY month", (ver, base["year"]) + ((org,) if org else ())).fetchall() if ver else []
        if not rows:
            return {"text": f"{base['year']}년 {metric} 월별 추이: 데이터 없음."}
        who = next((o["name"] for o in info["orgs"] if o["code"] == org), None) or "전사"
        return {"text": f"{base['year']}년 {who} {metric} 월별 추이입니다(억원, 추정은 표시).",
                "table": _tbl(["월", f"{metric}(억원)", "구분"], [[f"{r['month']}월", eok(r["s"]), "추정" if r["scenario"] == "ESTIMATE" else "실적"] for r in rows])}
    finally:
        con.close()


def q_org_explanation(base, org_code, gap_only=False):
    info = months()
    ver = _best_version(info, base["year"], base["month"])
    con = _con()
    try:
        name = next((o["name"] for o in info["orgs"] if o["code"] == org_code), org_code)
        gap_sql = (" AND (gap_id IN (SELECT gap_id FROM gap WHERE version=? AND org_code=? AND year=? AND month=?)"
                   " OR gap_key IN (SELECT regexp_replace(gap_id, '-[^-]*$', '') FROM gap WHERE version=? AND org_code=? AND year=? AND month=?))") if gap_only else ""
        gap_args = (ver, org_code, base["year"], base["month"]) * 2 if gap_only else ()
        rows = con.execute(f"SELECT item, kind, status, answer FROM explanation WHERE version=? AND org_code=? AND year=? AND month=?{gap_sql} ORDER BY explanation_id", (ver, org_code, base["year"], base["month"]) + gap_args).fetchall() if ver else []
        if not rows:
            return {"text": f"{name}: {base['year']}년 {base['month']}월 {'Gap에 연결된 ' if gap_only else ''}소명이 없습니다."}
        return {"text": f"{name}의 {base['year']}년 {base['month']}월 {'Gap 소명' if gap_only else '소명'} {len(rows)}건입니다(수락된 건만 원문이 있습니다).",
                "table": _tbl(["항목", "상태", "소명 원문"], [[r["item"] or "", r["status"] or "", r["answer"] or "(수락 전이라 원문 없음)"] for r in rows])}
    finally:
        con.close()


_NEGATION = re.compile(r"^\w{0,3}\s*(?:아니|아닌|아님|없)")
_SYNONYMS = ("이연", "이월", "넘어가", "넘어간", "미뤄", "미뤘")          # '이연' 질문이 가리키는 소명 표현(실제 소명은 '6월로 넘어가'처럼 적는다)


def _only_negated(answer: str, tokens: list[str]) -> bool:
    """찾는 말들이 소명에서 부정 표현('이연이 아니라', '이연 아님')으로만 나오면 True. 한 번이라도 긍정으로 쓰이면 False."""
    text = str(answer or "")
    spots = [m.end() for tok in tokens for m in re.finditer(re.escape(tok), text)]
    if not spots:
        return False
    return all(_NEGATION.match(text[end:end + 8]) or _NEGATION.match(text[end:end + 8].lstrip("이가은는도 ")) for end in spots)


def q_item_explanation(base: dict, keyword: str) -> dict:
    """항목 이름·소명 원문에 특정 말이 들어간 수락 소명을 적재된 모든 달·해에서 찾는다(예: ‘제휴상품’, ‘검수 지연’, ‘이연’).

    Args: base 기준 연월(결과 표시에는 쓰지 않고 호출 규약만 맞춘다), keyword 찾을 말(띄어쓰기로 나뉜 말은 모두 들어간 소명).
    Returns: 최근 월 순 소명 목록(원문·조직·연월·계획 대비 Gap). 없으면 데이터 없음 문구.
    Raises: DB 조회 오류는 호출부에 전달한다.
    Side Effects: report 스키마 조회만 한다. 숫자·원문을 만들지 않는다.
    """
    kw = str(keyword or "").strip()
    if len(kw) < 2:
        return {"text": "무엇을 찾을지 두 글자 이상으로 알려 주세요(예: 제휴상품, 검수 지연, 이연)."}
    tokens = [t for t in re.split(r"[\s/·,]+", kw) if len(t) >= 2][:4] or [kw]       # "검수 지연"·"OTT 정산"처럼 떨어진 말도 모두 들어간 소명을 찾는다(AND)
    con = _con()
    try:
        conds, params, groups = [], [], []
        for tok in tokens:
            words = list(_SYNONYMS) if tok.startswith(("이연", "이월")) else [tok]      # '이연된'은 소명에서 '넘어가·이월'로도 적힌다
            groups.append(words)
            conds.append("(" + " OR ".join("e.item ILIKE ? OR e.answer ILIKE ?" for _ in words) + ")")
            for w in words:
                params += [f"%{w}%", f"%{w}%"]
        rows = con.execute(
            "SELECT e.org_name, e.item, e.year, e.month, e.answer, "
            "(SELECT g.diff_won::numeric(20,0)::text FROM report.gap g WHERE g.gap_id=e.gap_id AND g.basis='PLAN' LIMIT 1) gap "
            "FROM report.explanation e WHERE e.scenario='ACTUAL' AND e.verdict='ACCEPTED' AND e.answer IS NOT NULL "
            "AND e.version = 'master-' || e.year || '-' || LPAD(e.month::text, 2, '0') AND " + " AND ".join(conds) + " "
            "ORDER BY e.year DESC, e.month DESC, e.org_name LIMIT 30", tuple(params)).fetchall()
        if not rows:
            return {"text": f"적재된 소명 중 ‘{kw}’가 들어간 수락 소명이 없습니다."}
        rows = [r for r in rows if not any(_only_negated(r["answer"], g) for g in groups)]       # "이연이 아니라 …"처럼 말을 부정하려고 쓴 소명은 뺀다
        if not rows:
            return {"text": f"적재된 소명 중 ‘{kw}’가 들어간 수락 소명이 없습니다."}
        first, last = rows[-1], rows[0]
        return {"text": f"적재된 모든 소명 중 ‘{kw}’가 들어간 수락 소명 {len(rows)}건입니다({first['year']}.{first['month']:02d}~{last['year']}.{last['month']:02d}, 최근 월 순).",
                "table": _tbl(["조직", "항목", "연월", "계획 대비(억원)", "소명 원문"],
                              [[r["org_name"], r["item"], f"{r['year']}.{r['month']:02d}", eok(int(r["gap"]), diff=True) if r["gap"] else "-",
                                (r["answer"] or "")[:120]] for r in rows])}
    finally:
        con.close()


def q_unexplained(base: dict) -> dict:
    """모든 비교 기준에서 아직 소명이 수락되지 않은 Gap 항목을 표시한다.

    Args:
        base: 조회할 year·month.
    Returns:
        현재 실적·다음 월 추정의 미수락 Gap 비교 항목 표.
    Raises:
        DB 조회 오류는 호출부에 전달한다.
    Side Effects:
        보고서용 뷰를 조회한다. 소명 상태를 변경하지 않는다.
    """
    result = gaps(base["year"], base["month"])
    if not result["groups"]:
        return {"text": f"{base['year']}년 {base['month']}월에는 Gap 데이터가 없습니다."}
    cards = _qorg_cards([(group, card) for group in result["groups"] for card in group["cards"]])
    missing = [(group, card) for group, card in cards if not card["explained"]]
    if not missing:
        return {"text": f"소명이 없는 Gap 항목은 없습니다(Gap 비교 {len(cards)}건 모두 소명이 수락됨)."}
    return {"text": f"소명이 없는(수락되지 않은) Gap 비교 항목 {len(missing)}건입니다.",
            "table": _tbl(["조직", "항목", "구분", "비교", "Gap(억원)", "소명 회차 수"],
                          [[card["org_name"], card["item"], group["scenario"], group["basis_label"], eok(card["diff_won"], diff=True), str(card["explanation_count"])]
                           for group, card in missing])}


# ===================================================================== 표 블록 편집(행·열 스펙) · 차트 · 소명 목록 · 조회 블록
COL_KINDS = ("current", "cmp", "cmpval", "gap", "cause", "verdict", "unknown")


def _classify(h: str, has_num: bool, explicit_current: bool) -> dict | None:
    """표 머리의 명시적 비교 표현을 원값 열보다 먼저 판별한다.

    Args: h 열 머리 글자, has_num 숫자 칸 존재 여부, explicit_current 표의 실적 열 존재 여부.
    Returns: 현재 값·비교 원값·비교 차이·소명 등의 열 명세 또는 None.
    Raises: 없음. Side Effects: 없음; 대비율은 금액 차이로 계산하지 않고 unknown으로 남긴다.
    """
    kw = _KEYWORD.search(h)
    if "원인" in h or "소명" in h or "사유" in h:
        return {"t": "cause"}
    if "판정" in h:                                                                 # '판정' 열: 그 조직·월·비교 기준의 Gap 판정 근거(gap 뷰)를 연결한다
        return {"t": "verdict"}
    if kw and ("대비" in h or "比" in h):
        if any(marker in h for marker in ("%", "％", "율", "률")):
            return {"t": "unknown", "label": h}
        return {"t": "cmp", "name": _cname(kw.group(0))}
    if "Gap" in h or "차이" in h or "증감" in h:
        return {"t": "gap"}
    if "실적" in h or (not kw and has_num):
        return {"t": "current"}
    if kw:
        return {"t": "cmpval" if explicit_current else "cmp", "name": _cname(kw.group(0))}
    return None


def derive_spec(rows, hr, metrics, orgs, spans=None, ai_columns=True) -> dict:
    """PDF 에서 읽은 표를 편집 가능한 스펙(행=지표/조직/소계/합계, 열=종류+지표)으로 바꾼다. 알 수 없는 행·열은 unknown 으로 두어 '데이터 없음' 칸이 된다.
    머리가 여러 줄·병합이면 header_grid 로 열마다 경로(예: ['매출','계획'])를 만들고, 종류는 경로의 아랫칸, 지표는 경로의 글자에서 찾는다(키 metric: 없으면 행 지표를 쓰는 기존 동작)."""
    ncol = max((len(r) for r in rows), default=0)
    lead = 0
    for r in rows:
        if any(c.get("type") == "number" for c in r):
            break
        lead += 1
    hr = max(hr, min(lead, max(1, len(rows) - 1)))
    lay = TH.header_layout(rows, hr, spans)
    paths, amb = lay["paths"], lay["amb_cols"]
    lc = _label_col(rows, hr, metrics, orgs)
    explicit_current = any("실적" in " ".join(p) for p in paths)
    cols = []
    pend = []                                                # 규칙이 못 읽은 열(위치, 머리) — 아래에서 AI 에게 의미만 묻는다
    for j in range(lc + 1, ncol):
        path = paths[j] if j < len(paths) else []
        h_all = " ".join(path)
        body = [r for r in rows[hr:] if not _row_kind(str(r[0].get("text") or "") if r and r[0]["type"] == "text" else "")]      # 소계·합계 행은 빈 칸이 많아 판정에서 뺀다
        has_num = bool(body) and sum(1 for r in body if len(r) > j and r[j]["type"] == "number") * 2 >= len(body)        # 절반 이상이 숫자 칸일 때만 숫자 열(글자 열에 null 이 섞여도 숫자 열로 오판하지 않는다)
        if j in amb:                                         # 병합 범위를 모르는 머리 칸: 어느 지표 아래 열인지 추측하지 않는다(값 대신 '데이터 없음')
            cols.append({"t": "unknown", "label": h_all or "열", "ambiguous": True})
            continue
        col = _classify(path[-1] if path else "", has_num, explicit_current)
        if col is None and len(path) > 1:
            col = _classify(h_all, has_num, explicit_current)
        if col is None:
            pend.append((len(cols), h_all))
            cols.append({"t": "unknown", "label": h_all or "열"})
            continue
        mt = _metric_in(h_all, metrics)
        if mt and col["t"] != "cause":
            col["metric"], col["label"] = mt, (path[-1] if path else "")
        if col["t"] == "current" and h_all.strip() and "실적" not in h_all and not mt:
            pend.append((len(cols), h_all))                   # '키워드가 없으니 실적일 것'이라는 추정 열: 머리 글자가 있으면 AI 가 의미를 확인한다
        cols.append(col)
    if pend and ai_columns:
        from . import column_meaning
        got = column_meaning.ask_labels([h for _, h in pend])
        for i, h in pend:
            if h in got:
                c = dict(got[h])
                mt = _metric_in(h, metrics)
                if mt and c["t"] != "cause":
                    c["metric"], c["label"] = mt, h
                c["ai"] = True                                  # AI 가 의미를 정한 열(노란 표시 대상)
                cols[i] = c
    bound, _dropped = bind_placeholder_orgs(rows, hr, lc, metrics, orgs)     # _fill_table()과 같은 조직 식별(자리표시 이름 묶기)을 써서, 저장한 spec으로 다시 채워도 같은 조직으로 풀리게 한다
    out_rows = []
    for ri, r in enumerate(rows[hr:], hr):
        label = _cell_text(r, lc)
        lead = [_cell_text(r, j) for j in range(lc)]
        rk = next((k for k in (_row_kind(t) for t in lead + [label]) if k), None)
        if rk:
            out_rows.append({"t": rk, "label": label or next((t for t in lead if t), ""), **({"texts": lead + [label]} if lc else {})})
            continue
        org = bound[ri]["code"] if ri in bound else match_org(label, orgs)
        mt = _metric_in(label, metrics)
        row = {"t": "org", "code": org} if org else ({"t": "metric", "metric": mt} if mt else {"t": "unknown", "label": label})
        if lc:
            row["lead"] = lead
        out_rows.append(row)
    corner = str(rows[0][0].get("text") or "") if rows and hr and rows[0] and rows[0][0]["type"] == "text" else ""
    spec = {"corner": corner, "rows": out_rows, "cols": cols}
    if lc:                                                       # 라벨 열 왼쪽의 묶음 열(구분 등): 머리 글자와 행별 글자를 그대로 가진다
        spec["lead_heads"] = [" ".join(paths[j]) if j < len(paths) else "" for j in range(lc)]
        spec["corner"] = " ".join(paths[lc]) if lc < len(paths) else ""
    return spec


def _col_label(c, base):
    t = c.get("t")
    if c.get("metric") and c.get("label"):
        return str(c["label"])                               # 지표 묶음 아래의 열 이름은 PDF 에 적힌 글자(계획·실적·차이)
    if t == "current":
        return f"{base['month']}월"
    if t == "cmp":
        return f"{c.get('name')} 대비"
    if t == "cmpval":
        return str(c.get("name"))
    if t == "gap":
        return "Gap"
    if t == "cause":
        return "주요 원인"
    if t == "verdict":
        return "판정"
    return str(c.get("label") or "열")


def _spec_header(spec, cols, base):
    """열에 지표가 있으면 머리를 두 줄(지표 묶음 colspan / 열 이름)로, 없으면 한 줄로."""
    corner = spec.get("corner") or ""
    leads = spec.get("lead_heads") or []
    if not any(c.get("metric") for c in cols):
        return [[_hdr(h) for h in leads] + [_hdr(corner)] + [_hdr(_col_label(c, base)) for c in cols]]
    top, bot, j = [_hdr(h, rowspan=2) for h in leads] + [_hdr(corner, rowspan=2)], [_hdr("", hide=True) for _ in leads] + [_hdr("", hide=True)], 0
    while j < len(cols):
        c = cols[j]
        mt = c.get("metric")
        if not mt:
            top.append(_hdr(_col_label({**c, "metric": None}, base), rowspan=2))
            bot.append(_hdr("", hide=True))
            j += 1
            continue
        k = j
        while k + 1 < len(cols) and cols[k + 1].get("metric") == mt:
            k += 1
        top.append(_hdr(mt, **({"colspan": k - j + 1} if k > j else {})))
        top += [_hdr("", hide=True) for _ in range(j + 1, k + 1)]
        bot += [_hdr(_col_label(cols[x], base)) for x in range(j, k + 1)]
        j = k + 1
    return [top, bot]


def fill_spec_table(con, info: dict, base: dict, spec: dict, cause: dict, guess=None, *, scope_requested: int = 0, rank: bool = False) -> tuple[list, bool]:
    """저장된 표 스펙에 현재 조직 범위와 원 금액을 적용한다.

    Args: con 읽기 전용 연결, info 조직·버전, base 연월, spec 표 스펙, cause 수락 소명,
        guess 제안 지표, scope_requested 필터에 걸러지기 전 조직 수, rank Gap 순위 여부.
    Returns: 헤더·조직 행·합계와 결측 여부.
    Raises: 조회 오류. Side Effects: 보고서용 뷰를 읽는다. 스펙은 변경하지 않는다.
    """
    orgs = info["orgs"]
    cols = [c for c in (spec.get("cols") or []) if c.get("t") in COL_KINDS]
    spec_rows = spec.get("rows") or []
    if SCOPE_ORGS.get():
        first = next((i for i, row in enumerate(spec_rows) if row.get("t") == "org"), None)
        if first is not None:
            chosen = [{**spec_rows[first], "code": code} for code in _ordered_scope(con, info, base, rank)]
            spec_rows = spec_rows[:first] + chosen + [row for row in spec_rows[first + 1:] if row.get("t") != "org"]
    out, miss_any, cache, acc = list(_spec_header(spec, cols, base)), False, {}, _Acc(scope_requested)
    for r in spec_rows:
        t = r.get("t")
        if t in ("subtotal", "total"):
            sums = acc.sub(cols) if t == "subtotal" else acc.total(cols)
            texts = r.get("texts") or [r.get("label") or ("소계" if t == "subtotal" else "합계")]
            out.append([{"text": x} for x in texts] + sums)
            miss_any |= any(c["missing"] for c in sums)
            continue
        org = r.get("code") if t == "org" and any(o["code"] == r.get("code") for o in orgs) else None
        if org and SCOPE_ORGS.get() and org not in SCOPE_ORGS.get():
            continue
        row_is_metric = t == "metric" and r.get("metric") in METRIC_COL
        metric = r.get("metric") if row_is_metric else ("영업이익" if org else None)
        label = (next((o["name"] for o in orgs if o["code"] == org), "") if org else (r.get("metric") if t == "metric" else r.get("label"))) or "—"
        gm = None
        if metric is None and (guess or {}).get(r.get("label")) in METRIC_COL:           # AI 가 추측한 지표
            metric = gm = guess[r.get("label")]
            row_is_metric = True
        resolved = bool(org or row_is_metric)
        cells, raws = [{"text": str(x)} for x in (r.get("lead") or [])] + [{"text": str(label), **({"guess": gm} if gm else {})}], []
        for c in cols:
            raw = None
            if c["t"] == "cause":
                v = cause.get(org) if org else None
                txt, miss = (v, False) if (v and resolved) else ("—", True)
            elif resolved:
                txt, miss, raw = _calc(con, info, base, cache, c, _metric_for(c, metric, row_is_metric), org)
            else:
                txt, miss = "데이터 없음", True
            raws.append(raw)
            cells.append({"text": txt, "missing": miss, **({"won": _won(raw)} if raw is not None else {})})
            miss_any |= miss
        if org:
            acc.org(org, raws)
        else:
            acc.other()
        out.append(cells)
    return out, miss_any


def _chart(con, info, base, metric, limit, ctype="bar", scope=None, months_n=None, months=None, diff_basis=None):
    """보고서용 뷰의 값으로 차트 표시 행을 구성한다.

    Args:
        con: 읽기 전용 연결.
        info: 월·버전 정보.
        base: 기준 연월.
        metric: 허용된 지표.
        limit: 조직 표시 상한.
        ctype: bar·donut·line·waterfall.
        scope: 선택 조직 목록.
        months_n: 최근 월 수.
        months: 명시적으로 선택한 월 목록.
    Returns:
        정확한 won 문자열·반올림 표시를 가진 차트 행과 누락 여부.
    Raises:
        DB 조회·숫자 인자 오류를 전달한다.
    Side Effects:
        뷰 조회만 수행한다. 차트 표시 합계를 만들며 Gap을 판정하지 않는다.
    """
    ver = _best_version(info, base["year"], base["month"])
    if ver is None or metric not in METRIC_COL:
        return [], True
    col = METRIC_COL[metric]
    if ctype == "line":
        n = int(months_n or 12)
        sel = [int(x) for x in (months or []) if isinstance(x, int) and 1 <= x <= 12]
        rs = con.execute(f"SELECT month, SUM({col}) s FROM v_op WHERE version=? AND year=? AND scenario='ACTUAL' AND month<=?" + (" AND org_code IN (%s)" % ",".join("?" * len(scope)) if scope else "") + " GROUP BY month ORDER BY month",
                         (ver, base["year"], 12 if sel else base["month"]) + tuple(scope or ())).fetchall()
        rs = [r for r in rs if r["month"] in sel] if sel else rs[-n:]                # 사용자가 고른 월이 있으면 그 월만, 없으면 최근 N개월
        return [{"name": f"{r['month']}월", "won": _won(r["s"]), "text": eok(r["s"])} for r in rs], not rs
    if ctype == "waterfall":
        scope_sql = f" AND org_code IN ({','.join('?' for _ in scope)})" if scope else ""
        q = f"SELECT org_name, SUM(CASE WHEN scenario='ACTUAL' THEN {col} ELSE 0 END) a, SUM(CASE WHEN scenario='PLAN' THEN {col} ELSE 0 END) p FROM v_op WHERE version=? AND year=? AND month=?{scope_sql} GROUP BY org_code, org_name"
        rs = con.execute(q, (ver, base["year"], base["month"]) + tuple(scope or ())).fetchall()
        if not rs:
            return [], True
        pt, at = sum(r["p"] for r in rs), sum(r["a"] for r in rs)
        d = sorted(((r["a"] - r["p"], r["org_name"]) for r in rs), key=lambda x: -abs(x[0]))
        top, rest = d[: max(1, int(limit) if int(limit) < 8 else 5)], d[max(1, int(limit) if int(limit) < 8 else 5):]
        out = [{"name": "계획", "won": _won(pt), "text": eok(pt), "type": "total"}] + [{"name": n_, "won": _won(w), "text": eok(w, diff=True), "type": "delta"} for w, n_ in top]
        if rest:
            w = sum(x[0] for x in rest)
            out.append({"name": f"기타 {len(rest)}곳", "won": _won(w), "text": eok(w, diff=True), "type": "delta"})
        out.append({"name": "실적", "won": _won(at), "text": eok(at), "type": "total"})
        return out, False
    if diff_basis in ("계획", "직전 월"):                                      # "계획 대비 차이 막대": 조직별 (실적 − 기준) 값을 차이 큰 순으로 그린다
        if diff_basis == "직전 월" and base["month"] < 2:
            return [], True
        pm = base["month"] - 1
        cond = "scenario='PLAN' AND month=?" if diff_basis == "계획" else "scenario='ACTUAL' AND month=?"
        sc = (" AND org_code IN (%s)" % ",".join("?" * len(scope))) if scope else ""
        qd = (f"SELECT a.org_name, a.s - b.s d FROM (SELECT org_code, org_name, SUM({col}) s FROM v_op WHERE version=? AND year=? AND scenario='ACTUAL' AND month=?{sc} GROUP BY org_code, org_name) a "
              f"JOIN (SELECT org_code, SUM({col}) s FROM v_op WHERE version=? AND year=? AND {cond}{sc} GROUP BY org_code) b ON b.org_code=a.org_code ORDER BY ABS(a.s - b.s) DESC LIMIT ?")
        sargs = tuple(scope or ())
        rs = con.execute(qd, (ver, base["year"], base["month"]) + sargs + (ver, base["year"], base["month"] if diff_basis == "계획" else pm) + sargs + (int(limit),)).fetchall()
        return [{"name": r["org_name"], "won": _won(r["d"]), "text": eok(r["d"], diff=True)} for r in rs], not rs
    q = f"SELECT org_name, SUM({col}) s FROM v_op WHERE version=? AND year=? AND month=? AND scenario='ACTUAL'" + (" AND org_code IN (%s)" % ",".join("?" * len(scope)) if scope else "") + " GROUP BY org_code, org_name ORDER BY s DESC LIMIT ?"
    rows = con.execute(q, (ver, base["year"], base["month"]) + tuple(scope or ()) + (int(limit),)).fetchall()
    return [{"name": r["org_name"], "won": _won(r["s"]), "text": eok(r["s"])} for r in rows], not rows


_START_WORDS = ("계획", "기준", "전월", "전년", "시작", "직전")
_END_WORDS = ("실적", "당월", "결과", "마감")
_DIFF_WORDS = re.compile(r"차이|Gap|gap|증감|대비|영향|변동")
_ACCEPT_WORDS = re.compile(r"소명|수락|승인")


def _basis_of(word: str) -> str | None:
    """'계획'·'실적'·'전월' 같은 글자가 가리키는 비교 기준 이름. 모르면 None."""
    if word.strip() in ("현재", "당월"):
        return "현재"
    hit = next((name for key, name in COMPARE_WORDS if key in word), None)
    if hit:                                                                                        # '전년 동월 실적'은 전년 동월의 실적이다: 비교 기준 글자가 '실적'보다 먼저
        return hit
    return "현재" if any(w in word for w in _END_WORDS) else None


def _row(name: str, value, *, diff: bool = False, kind: str | None = None) -> dict:
    item = {"name": name, "won": _won(value), "text": eok(value, diff=diff) if value is not None else "데이터 없음"}
    if kind:
        item["type"] = kind
    return item


def _org_cover(con, version, y: int, m: int, scenario: str) -> set:
    """그 버전·월·시나리오에 값이 있는 조직 코드(전사 합계가 모든 조직을 담았는지 가리는 데 쓴다)."""
    if version is None:
        return set()
    try:
        return {r["org_code"] for r in con.execute("SELECT DISTINCT org_code FROM v_op WHERE version=? AND year=? AND month=? AND scenario=?", (version, y, m, scenario)).fetchall()}
    except Exception:                                                                              # 조회 실패는 전사 비교를 막는 근거로 쓰지 않는다
        return set()


def _ver_tag(version) -> str:
    return " 잠정" if str(version or "").startswith("provisional") else ""


def _org_axis_rows(con, info, base, col, codes, mode, bname):
    """고른 조직마다 한 범주씩(값이 없으면 '데이터 없음'으로 남긴다). mode: 'actual' 실적 · 'diff' 실적−비교 기준."""
    names = {o["code"]: o["name"] for o in info["orgs"]}
    out = []
    for c in codes:
        v = _bases(con, info, base["year"], base["month"], col, c)
        if mode == "diff":
            val = None if v["현재"] is None or v.get(bname) is None else v["현재"] - v[bname]
        else:
            val = v["현재"]
        out.append((val, names.get(c, c)))
    return out


def _chart_by_meaning(con, info, base: dict, b: dict, metrics: list[str], limit: int) -> dict | None:
    """차트에 적힌 글자(제목·축·범례)가 가리키는 뜻대로 DB 값을 채운다. 뜻을 못 알아보면 None(옛 방식으로 채운다).

    뜻: ① 소명 현황(도넛 등) ② 계획→실적 브리지(워터폴) ③ 지표 × 비교 기준 묶음 막대 ④ 조직별 계획 대비 차이.
    값은 전부 DB 에서 코드가 계산하고, 글자에서 지표를 못 찾으면 '데이터 없음'으로 둔다.
    """
    cats = [str(c) for c in (b.get("categories") or []) if str(c).strip()]
    series = [str(c) for c in (b.get("series") or []) if str(c).strip()]
    title = str(b.get("title") or "")
    ctype = b.get("chart_type") or "bar"
    scope_codes = list(SCOPE_ORGS.get() or [])
    # 워터폴의 단계 이름(전년 동월 실적·매출 효과·비용 효과·당월 실적)이 범주로 남은 채 다른 모양(막대 등)으로 바뀐 차트: 단계 이름을 범주로 쓰지 않는다
    steps_like = ctype != "waterfall" and len(cats) >= 3 and bool(_basis_of(cats[0])) and bool(_basis_of(cats[-1]))
    if steps_like:
        cats, series = [], []
    text = " ".join([title] + series + cats)
    y, m = base["year"], base["month"]
    ver = _best_version(info, y, m)
    miss = lambda note: {"rows": [], "missing": True, "note": note}                                  # noqa: E731
    org = SCOPE_ORG.get()

    _mn = [int(mo.group(1)) for mo in (re.fullmatch(r"\s*(\d{1,2})월\s*", c) for c in cats) if mo and 1 <= int(mo.group(1)) <= 12]
    is_monthly = ctype in ("line", "bar", "other") and len(_mn) >= 2 and len(_mn) == len(cats) and len({int(yr.group(1)) for yr in (re.search(r"(20\d{2})", s) for s in series) if yr}) == 2
    compare = None if is_monthly else b.get("compare")                                               # 두 해의 월별 추이는 아래 ⓪ 경로가 자료 A/B(연·마지막 달·실적/계획/추정)를 직접 읽는다
    if isinstance(compare, dict) and isinstance(compare.get("a"), dict) and isinstance(compare.get("b"), dict):
        ka, kb = ((compare[x].get("year"), compare[x].get("month"), compare[x].get("scenario") or "ACTUAL") for x in ("a", "b"))
        if ka == kb and isinstance(ka[0], int) and isinstance(ka[1], int) and 1 <= ka[1] <= 12:                 # 두 자료가 같으면 비교가 아니라 '그 달 하나'를 고른 것: 보고서 공통 월이 아니라 이 블록이 고른 달로 채운다
            base = {"year": ka[0], "month": ka[1]}
            y, m = ka[0], ka[1]
            ver = _best_version(info, y, m)
            compare = None
    if isinstance(compare, dict) and isinstance(compare.get("a"), dict) and isinstance(compare.get("b"), dict):   # ⓪ 사용자가 3단계에서 직접 고른 두 시점(연월·실적/계획/추정) 비교 — 원문 글자 추측보다 우선한다
        target = b.get("metric") or _metric_in(text, metrics) or "영업이익"
        if target not in METRIC_COL:
            return miss("이 차트가 가리키는 지표를 찾을 수 없습니다")

        def _at(p: dict, col: str, o=org):
            yy, mm, sc = p.get("year"), p.get("month"), (p.get("scenario") or "ACTUAL")
            if not (isinstance(yy, int) and isinstance(mm, int) and 1 <= mm <= 12):
                return None
            vy = _best_version(info, yy, mm)
            if not vy:
                return None
            if scope_codes and not o and ctype == "waterfall":                                           # 두 시점 단계 비교에 조직을 여러 곳 골랐으면 두 시점 모두 같은 조직 집합의 합으로 계산한다(한 곳이라도 값이 없으면 합계를 만들지 않는다)
                vals = [_val(con, vy, yy, mm, sc, col, c) for c in scope_codes]
                return None if any(v is None for v in vals) else sum(vals)
            return _val(con, vy, yy, mm, sc, col, o)
        pa, pb = compare["a"], compare["b"]
        def _tag(p):
            yy, mm = p.get("year"), p.get("month")
            return f"{yy}년 {mm}월" + (_ver_tag(_best_version(info, yy, mm)) if isinstance(yy, int) and isinstance(mm, int) and 1 <= mm <= 12 else "")
        if scope_codes and ctype != "waterfall":                                                      # 조직별 두 시점 비교: x축은 고른 조직, 계열은 A·B 두 개(두 월을 한 계열의 두 점으로 잇지 않는다)
            names = {o["code"]: o["name"] for o in info["orgs"]}
            datasets = [{"label": _tag(p), "rows": [_row(names.get(c, c), _at(p, METRIC_COL[target], c)) for c in scope_codes]} for p in (pa, pb)]
            if all(r["won"] is None for d in datasets for r in d["rows"]):
                return miss("선택한 조직의 두 시점 값이 조회 DB 에 없습니다")
            gone = [r["name"] for d in datasets for r in d["rows"] if r["won"] is None]
            return {"rows": datasets[0]["rows"], "datasets": datasets, "missing": False,
                    "note": f"{target} {datasets[0]['label']} vs {datasets[1]['label']} · 고른 {len(scope_codes)}개 조직" + (f" · 값이 없는 조직: {', '.join(dict.fromkeys(gone))}" if gone else "")}
        if not org and not scope_codes and ctype != "waterfall":                                       # 전사 모드: 한쪽이 일부 조직만 있는 잠정 자료이면 전사 합계로 비교하지 않는다
            cov = [_org_cover(con, _best_version(info, p.get("year"), p.get("month")), p.get("year"), p.get("month"), p.get("scenario") or "ACTUAL")
                   for p in (pa, pb) if isinstance(p.get("year"), int) and isinstance(p.get("month"), int)]
            if len(cov) == 2 and cov[0] and cov[1] and cov[0] != cov[1]:
                less = _tag(pa if len(cov[0]) < len(cov[1]) else pb)
                return miss(f"전사 데이터 없음 — {less}은 일부 조직({min(len(cov[0]), len(cov[1]))}곳)만 있어 전사 합계로 비교할 수 없습니다. 조직을 골라 공통 조직끼리 비교해 주세요")
        start, end = _at(pa, METRIC_COL[target]), _at(pb, METRIC_COL[target])
        if start is None or end is None:
            return miss("선택한 두 시점의 값이 조회 DB 에 없습니다")
        a_label, b_label = _tag(pa), _tag(pb)
        mid = [_step_metric(c, metrics) for c in cats[1:-1]] if ctype == "waterfall" and len(cats) >= 3 else []
        if ctype == "waterfall" and mid and all(mid):
            steps = []
            for label, mk in zip(cats[1:-1], mid):
                av, bv = _at(pa, METRIC_COL[mk]), _at(pb, METRIC_COL[mk])
                if av is None or bv is None:
                    return miss(f"‘{label}’ 계산에 필요한 값이 조회 DB 에 없습니다")
                sign = -1 if (mk == "영업비용" and target == "영업이익") else 1
                steps.append((label, sign * (bv - av)))
            out = [_row(a_label, start, kind="total")] + [_row(l, v, diff=True, kind="delta") for l, v in steps] + [_row(b_label, end, kind="total")]
            return {"rows": out, "missing": False, "note": f"{target} {a_label}에서 {b_label}까지 단계별 차이" + (f" · 고른 {len(scope_codes)}개 조직 합계" if scope_codes and not org else "")}
        return {"rows": [_row(a_label, start), _row(b_label, end)], "missing": False}

    if _ACCEPT_WORDS.search(text):                                                                  # ① 소명 현황
        if ver is None:
            return miss("이 월의 소명 데이터가 조회 DB 에 없습니다")
        rows = con.execute("WITH latest AS (SELECT status, ROW_NUMBER() OVER (PARTITION BY gap_key ORDER BY rounds DESC, explanation_id DESC) rn "
                           "FROM explanation WHERE version=?) SELECT COALESCE(status,'상태 없음') st, COUNT(*) n FROM latest WHERE rn=1 GROUP BY status ORDER BY n DESC, st", (ver,)).fetchall()
        if not rows:
            return miss("이 월의 소명 데이터가 조회 DB 에 없습니다")
        counts = {r["st"]: int(r["n"]) for r in rows}
        total = sum(counts.values())
        accepted = counts.get("수락", 0)
        two_way = any("수락" in c and "외" not in c for c in cats) and any("외" in c or "그 밖" in c or "미" in c for c in cats)
        if two_way or not cats:
            pairs = [("수락", accepted), ("수락 외", total - accepted)]
        else:
            pairs = list(counts.items())
        out = [{"name": k, "won": str(v), "text": f"{v}건"} for k, v in pairs]
        return {"rows": out, "missing": False, "unit_label": "건", "note": f"소명 {total}건 중 수락 {accepted}건(검토 항목별 최신 회차 기준)"}

    metric = _metric_in(text, metrics)
    base_names = [_basis_of(x) for x in series]

    month_nums = [int(mo.group(1)) for mo in (re.fullmatch(r"\s*(\d{1,2})월\s*", c) for c in cats) if mo and 1 <= int(mo.group(1)) <= 12]
    years = list(dict.fromkeys(int(yr.group(1)) for yr in (re.search(r"(20\d{2})", s) for s in series) if yr))
    if ctype in ("line", "bar", "other") and len(month_nums) >= 2 and len(month_nums) == len(cats) and len(years) == 2:    # ⓪ 두 연도의 월별 추이 비교(예: 'YoY' 선그래프)
        target = metric or _metric_in(title, metrics) or "영업이익"
        if target not in METRIC_COL:
            return miss("이 추이 차트가 가리키는 지표를 찾을 수 없습니다")
        col = METRIC_COL[target]
        cmp_ = b.get("compare")
        ok_p = lambda p: isinstance(p, dict) and isinstance(p.get("year"), int) and isinstance(p.get("month"), int) and 1 <= p["month"] <= 12     # noqa: E731
        if isinstance(cmp_, dict) and ok_p(cmp_.get("a")) and ok_p(cmp_.get("b")):             # 사용자가 3단계에서 정한 자료 A/B: 각각 그 해의 첫 달부터 고른 달까지, 고른 시나리오
            specs = [(p["year"], p["month"], p.get("scenario") if p.get("scenario") in ("ACTUAL", "PLAN", "ESTIMATE") else "ACTUAL") for p in (cmp_["a"], cmp_["b"])]
        else:                                                                                   # 기본(YoY 추천): 보고서 기준 월이 있는 해와 그 전해, 기준 월까지. 원본 범례의 연도·글자 순서(최근 해 먼저/나중)는 그대로 따른다
            top = max(years)
            specs = [(base["year"] - (top - yy), base["month"], "ACTUAL") for yy in years]
        first = month_nums[0] if month_nums == list(range(month_nums[0], month_nums[-1] + 1)) else 1
        shown = list(range(first, max(sp[1] for sp in specs) + 1))
        sc_ko = {"ACTUAL": "실적", "PLAN": "계획", "ESTIMATE": "추정"}
        points = [(yy, mo, sc, _best_version(info, yy, mo)) for yy, last, sc in specs for mo in shown if mo <= last]
        covers = {}
        if not org and not scope_codes:                                    # 전사 모드: 그려질 달들 중 조직이 가장 많은 달을 기준으로, 일부 조직만 있는 달(잠정)은 전사 값으로 그리지 않는다
            covers = {(yy, mo, sc): (_org_cover(con, vy, yy, mo, sc) if vy else None) for yy, mo, sc, vy in points}
        full = max((c for c in covers.values() if c), key=len, default=None)
        datasets, partial = [], []
        for yy, last, sc in specs:
            vals = []
            for mo in shown:
                vy = _best_version(info, yy, mo) if mo <= last else None
                if vy is None:
                    vals.append(None)
                elif scope_codes and not org:                              # 고른 조직들의 합. 한 조직이라도 그 달 값이 없으면 '데이터 없음'(일부만 더하지 않는다)
                    parts = [_val(con, vy, yy, mo, sc, col, c) for c in scope_codes]
                    vals.append(None if any(x is None for x in parts) else sum(parts))
                elif full is not None and covers.get((yy, mo, sc)) != full:
                    vals.append(None)
                    partial.append(f"{yy}년 {mo}월")
                else:
                    vals.append(_val(con, vy, yy, mo, sc, col, org))
            datasets.append({"label": f"{yy}년 {sc_ko[sc]}", "last": last, "rows": [_row(f"{mo}월", v) for mo, v in zip(shown, vals)]})
        if len({d["label"] for d in datasets}) < len(datasets):                    # 연도·시나리오가 같고 마지막 달만 다른 두 자료는 범례가 겹치지 않게 범위를 붙인다
            for d in datasets:
                d["label"] += f" ({shown[0]}~{d['last']}월)"
        for d in datasets:
            d.pop("last", None)
        if all(r["won"] is None for d in datasets for r in d["rows"]):
            return miss("이 추이의 값이 조회 DB 에 없습니다")
        note = (f"{', '.join(dict.fromkeys(partial))}은 일부 조직만 있는 잠정 자료라 전사 값을 계산하지 않았습니다(조직을 골라 공통 조직끼리 비교할 수 있습니다)" if partial else "")
        return {"rows": datasets[0]["rows"], "datasets": datasets, "missing": False, **({"note": note} if note else {})}

    cat_metrics = [_metric_in(c, metrics) for c in cats]
    if ctype == "waterfall" and len(cats) >= 3 and _basis_of(cats[0]) and _basis_of(cats[-1]):      # ② 브리지
        target = metric or "영업이익"
        if target not in METRIC_COL:
            return None
        col = METRIC_COL[target]
        start_basis, end_basis = _basis_of(cats[0]), _basis_of(cats[-1])
        start = _bases(con, info, y, m, col, org)[start_basis]
        end = _bases(con, info, y, m, col, org)[end_basis]
        if start is None or end is None:
            return miss("계획 또는 실적 값이 조회 DB 에 없습니다")
        steps, used = [], 0
        for label, mk in zip(cats[1:-1], cat_metrics[1:-1]):
            if mk is None or mk == target:
                steps.append((label, None))
                continue
            cur = _bases(con, info, y, m, METRIC_COL[mk], org)
            a, p0 = cur[end_basis], cur[start_basis]
            if a is None or p0 is None:
                return miss(f"‘{label}’ 계산에 필요한 값이 조회 DB 에 없습니다")
            sign = -1 if (mk == "영업비용" and target == "영업이익") else 1                         # 비용이 늘면 이익은 준다
            steps.append((label, sign * (a - p0)))
        unknown = [i for i, (_, v) in enumerate(steps) if v is None]
        known_sum = sum(v for _, v in steps if v is not None)
        if len(unknown) > 1:
            return None
        if unknown:
            steps[unknown[0]] = (steps[unknown[0]][0], (end - start) - known_sum)                   # 남는 한 칸은 나머지(기타)로 채운다
        out = [_row(cats[0], start, kind="total")] + [_row(l, v, diff=True, kind="delta") for l, v in steps] + [_row(cats[-1], end, kind="total")]
        return {"rows": out, "missing": False, "note": f"{target} {cats[0]}에서 {cats[-1]}까지 단계별 차이"}

    named = [k for k in cat_metrics if k]
    if len(cats) >= 2 and len(named) == len(cats) and ctype in ("bar", "line", "other"):           # ③ 지표 × 비교 기준
        wanted = [(s, n) for s, n in zip(series, base_names) if n] or [("실적", "현재")]
        datasets = []
        for label, bname in wanted:
            vals = [(_bases(con, info, y, m, METRIC_COL[k], org)[bname]) for k in named]
            datasets.append({"label": label, "rows": [_row(c, v) for c, v in zip(cats, vals)]})
        if all(r["won"] is None for d in datasets for r in d["rows"]):
            return miss("이 월의 값이 조회 DB 에 없습니다")
        return {"rows": datasets[0]["rows"], "datasets": datasets, "missing": False}

    diff_text = title if steps_like else text                                                       # 단계 이름이 지워진 차트는 제목에 '차이·Gap·증감·대비'가 있을 때만 차이 막대(‘변동 요인’은 워터폴 말이다)
    diff_hit = bool(re.search(r"차이|Gap|gap|증감|대비", diff_text)) if steps_like else bool(_DIFF_WORDS.search(diff_text))
    metric = metric or ("영업이익" if steps_like or scope_codes else None)
    if metric and diff_hit and ctype in ("bar", "other") and ver is not None:       # ④ 조직별 차이(실적−비교 기준)
        col = METRIC_COL[metric]
        bname = next((n for n in base_names if n and n != "현재"), None) or next((n for w, n in COMPARE_WORDS if w in text), None) or "계획"
        if scope_codes:                                                                             # 고른 조직이 범주를 정한다: 값이 없는 조직도 '데이터 없음'으로 남긴다
            vals = _org_axis_rows(con, info, base, col, scope_codes, "diff", bname)
            if all(v is None for v, _ in vals):
                return miss(f"선택한 조직의 {bname} 값이 조회 DB 에 없습니다")
            vals.sort(key=lambda d: (d[0] is None, -(d[0] or 0)))
            return {"rows": [_row(n, w, diff=True) for w, n in vals], "missing": False, "note": f"{bname} 대비 {metric} 차이(고른 {len(scope_codes)}개 조직)"}
        diffs = []
        for o in info["orgs"]:
            v = _bases(con, info, y, m, col, o["code"])
            if v["현재"] is not None and v.get(bname) is not None:
                diffs.append((v["현재"] - v[bname], o["name"]))
        if not diffs:
            return miss(f"조직별 {bname} 값이 조회 DB 에 없습니다")
        diffs.sort(key=lambda d: -abs(d[0]))
        top = sorted(diffs[: max(1, limit)], key=lambda d: -d[0])
        return {"rows": [_row(n, w, diff=True) for w, n in top], "missing": False, "note": f"{bname} 대비 {metric} 차이(조직별)"}
    if metric and ctype in ("bar", "other") and ver is not None and (steps_like or scope_codes):   # ⑤ 조직별 실적 막대(고른 조직 또는 전 조직)
        col = METRIC_COL[metric]
        codes = scope_codes or [o["code"] for o in info["orgs"]]
        vals = _org_axis_rows(con, info, base, col, codes, "actual", None)
        if all(v is None for v, _ in vals):
            return miss(f"조직별 {metric} 값이 조회 DB 에 없습니다")
        vals.sort(key=lambda d: (d[0] is None, -(d[0] or 0)))
        return {"rows": [_row(n, w) for w, n in vals], "missing": False, "note": f"{metric} 실적(조직별, {y}년 {m}월)"}
    return None


_MONTH_LEAD = re.compile(r"^(\d{1,2})월")
_YTD_LABEL = re.compile(r"1\s*~\s*(\d{1,2})월")
_CMP_LABEL = re.compile(r"(전년 동월|전월|지난달|계획|추정)\s*대비")


def _retime_card_label(label: str, base: dict) -> str:
    """카드 이름 맨 앞의 보고 월('11월 영업이익')과 누계 범위('1~11월 누계')를 기준 월로 바꾼다. 비교 표기(전년 동월 등)는 그대로 둔다."""
    m = base["month"]
    if _YTD_LABEL.search(label):
        return _YTD_LABEL.sub(f"1~{m}월", label, count=1)
    return _MONTH_LEAD.sub(f"{m}월", label, count=1)


def _pct(diff, prev) -> str | None:
    """증가율 글자(+10.1). 비교 값이 0 이면 비운다."""
    if prev in (None, 0) or diff is None:
        return None
    return f"{(Decimal(str(diff)) / abs(Decimal(str(prev))) * 100).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP):+}"


def _ytd(con, info, year: int, month: int, col: str, org):
    """그 해 1월~month 누계(실적). 한 달이라도 값이 없거나 일부 조직만 있는 달이 섞이면 None(전사 합계를 일부로 만들지 않는다)."""
    total, covers = Decimal(0), set()
    for mo in range(1, month + 1):
        ver = _best_version(info, year, mo)
        v = _val(con, ver, year, mo, "ACTUAL", col, org) if ver else None
        if v is None:
            return None
        total += Decimal(str(v))
        if not org:
            covers.add(frozenset(_org_cover(con, ver, year, mo, "ACTUAL")))
    return total if len(covers) <= 1 else None


def _card_ytd(con, info: dict, year: int, month: int, col: str) -> Decimal | None:
    """카드가 선택한 모든 조직의 연 누계를 원 금액에서 합산한다.

    Args: con 읽기 전용 연결, info 조회 버전, year 연도, month 마지막 월, col 지표 열.
    Returns: 누계 원 금액. 대상 조직이나 월 중 값이 비면 None.
    Raises: 조회·숫자 오류. Side Effects: 보고서용 뷰를 조회한다.
    """
    scope = SCOPE_ORGS.get()
    if not scope:
        return _ytd(con, info, year, month, col, SCOPE_ORG.get())
    totals = [_ytd(con, info, year, month, col, code) for code in scope]
    return None if any(total is None for total in totals) else sum(totals, Decimal(0))


def _special_card(con, info, base: dict, c: dict, label: str, metric, item: dict):
    """지표 이름이 없는 카드 두 가지를 채운다. 해당하지 않으면 None, 해당하면 item 을 채우고 True.
    ① '1~N월 누계 (전년 대비)': 그 해 누계와 전년 누계 차이. ② '전년 동월 대비 (증가율)' 처럼 비교 표기만 있는 카드: 대표 지표의 차이와 증가율."""
    if metric is not None:
        return None
    hint = CARD_METRIC.get()
    col = METRIC_COL.get(hint) if hint else None
    ytd = _YTD_LABEL.search(label)
    cmpm = _CMP_LABEL.search(label)
    if not (ytd or cmpm):
        return None
    if col is None:
        item["missing"] = True
        return True
    dl = str(c.get("delta_label") or "")
    if ytd:
        cur = _card_ytd(con, info, base["year"], base["month"], col)
        prev = _card_ytd(con, info, base["year"] - 1, base["month"], col)
        if cur is None:
            item["missing"] = True
            return True
        item["value"], item["won"] = eok(cur), _won(cur)
        if prev is not None and "전년" in dl:
            pct = _pct(cur - prev, prev)
            item["delta"] = f"전년 대비 {eok(cur - prev, diff=True)}" + (f" ({pct}%)" if pct else "")
        return True
    key = next(name for word, name in COMPARE_WORDS if word in cmpm.group(1))
    v = _block_bases(con, info, base, col)
    cur, bv = v["현재"], v.get(key)
    if cur is None or bv is None:
        item["missing"] = True
        return True
    diff = cur - bv
    item["value"], item["won"] = eok(diff, diff=True), _won(diff)
    pct = _pct(diff, bv)
    if pct and re.search(r"증가율|증감률|율|%", dl):
        item["delta"] = f"{dl.split('(')[0].strip() or '증가율'} {pct}%"
    return True


def _fill_ytd_sentence(con, info, base: dict, txt: str):
    """'누계 영업이익 {수치}원 → {수치}원 | 전년 대비 {수치}원 ({수치}%)' 꼴의 설명 문장을 기준 월의 전년 누계 → 올해 누계, 차이, 증가율로 채운다.
    그 꼴이 아니면 None. 반환: (문장, 비었는지)."""
    if "누계" not in txt or "→" not in txt or "전년 대비" not in txt or txt.count("{수치}") != 4:
        return None
    hint = CARD_METRIC.get()
    metric = _metric_in(txt, [k for k in METRIC_COL if k in txt]) or hint
    col = METRIC_COL.get(metric) if metric else None
    cur = _ytd(con, info, base["year"], base["month"], col, SCOPE_ORG.get()) if col else None
    prev = _ytd(con, info, base["year"] - 1, base["month"], col, SCOPE_ORG.get()) if col else None
    if cur is None or prev is None:
        return txt.replace("{수치}", "[값]"), True
    pct = _pct(cur - prev, prev)
    out = txt
    for v in (eok(prev) + "억", eok(cur) + "억", eok(cur - prev, diff=True) + "억"):                      # 다른 문장 채움(_fill_bridge_text)과 같이 금액 뒤에 억을 붙인다
        out = out.replace("{수치}", v, 1)
    last = (pct + "%") if pct else "[값]"                                                                   # 가려진 {수치} 는 % 까지 삼킨 자리라, 비율에는 %를 직접 붙인다(원문에 %가 남아 있으면 중복하지 않는다)
    out = out.replace("{수치}%", last, 1) if "{수치}%" in out else out.replace("{수치}", last, 1)
    return out, pct is None


def _numbercards(con, info, base, cards, metrics):
    """지표 카드의 표시값과 내보내기 원 금액을 함께 구성한다.

    Args:
        con: 읽기 전용 연결.
        info: 월·버전 정보.
        base: 기준 연월.
        cards: 지표 이름·비교 표기를 가진 카드.
        metrics: 허용된 지표 목록.
    Returns:
        value·unit·won·delta·missing 카드 목록과 누락 여부.
    Raises:
        DB 조회·숫자 변환 오류를 전달한다.
    Side Effects:
        보고서용 뷰를 읽는다. won은 반올림하지 않은 원 단위 문자열이며 파일은 쓰지 않는다.
    """
    out, miss = [], False
    for c in cards:
        label = _retime_card_label(str(c.get("label") or ""), base)
        metric = _metric_in(label, [k for k in metrics if k in METRIC_COL])
        item = {"label": label, "unit": UNIT.get(), "delta_label": c.get("delta_label"), "value": None, "won": None, "delta": None, "missing": False}
        special = _special_card(con, info, base, c, label, metric, item)
        if special is not None:                                                   # '1~N월 누계'·'전년 동월 대비(증가율)' 카드: 이름에 지표가 없어도 보고서의 대표 지표로 계산한다
            miss = miss or item["missing"]
            out.append(item)
            continue
        if metric is None and re.search(r"Gap|소명", label):                  # '소명 대상 Gap' 같은 건수 카드: 그 월의 Gap 건수(조회 값)
            cnt = _gap_count(gaps(base["year"], base["month"]), set(SCOPE_ORGS.get() or ()))
            item["unit"] = "건"
            if cnt is None:
                item["missing"] = True
                miss = True
            else:
                item["value"] = str(cnt)
            out.append(item)
            continue
        if metric is None:
            item["missing"] = True
            miss = True
            out.append(item)
            continue
        v = _block_bases(con, info, base, METRIC_COL[metric])
        cur = v["현재"]
        if cur is None:
            item["missing"] = True
            miss = True
        else:
            item["value"] = eok(cur)
            item["won"] = _won(cur)
        dl = str(c.get("delta_label") or "")
        key = next((name for word, name in COMPARE_WORDS if word in dl), None) if dl else None
        if key and cur is not None:
            bv = v.get(key)
            item["delta"] = (key + " 대비 " + eok(cur - bv, diff=True)) if bv is not None else (key + " 대비 데이터 없음")
        out.append(item)
    return out, miss


def _explist(gset):
    if not gset.get("groups"):
        return [[{"text": "조직"}, {"text": "Gap(억원)"}, {"text": "소명"}]], True
    g = gset["groups"][0]
    rows = [[{"text": "조직"}, {"text": f"Gap(억원, {g['basis_label']})"}, {"text": "소명 요약"}]]
    scope = set(SCOPE_ORGS.get() or [])                                                       # 이 목록만의 조직 범위(고르지 않으면 그 월의 Gap 전체)
    cards = [c for c in g["cards"] if not scope or c["org_code"] in scope]
    if scope and not cards:
        return rows, True
    for c in sorted(cards, key=lambda c: -abs(c["diff_won"])):
        rows.append([{"text": c["org_name"]}, {"text": eok(c["diff_won"], diff=True), "won": _won(c["diff_won"])}, {"text": c["summary"] or "소명 검토 중", "missing": not c["explained"]}])
    return rows, False


_HANGUL_SEQ = "가나다라마바사아자차카타파하"


def _list_markers(items: list, n: int) -> list[str]:
    """원본 목록의 번호 모양(가. · 1. · I.)을 따라 n 개의 최상위 번호를 만든다. 알 수 없으면 1. 2. 3."""
    first = str((items[0] or {}).get("marker") or "") if items else ""
    if re.fullmatch(r"[가-힣]\.?", first):
        return [f"{_HANGUL_SEQ[i % len(_HANGUL_SEQ)]}." for i in range(n)]
    if re.fullmatch(r"[IVXⅠⅡⅢⅣⅤ]+\.?", first):
        roman = ["I.", "II.", "III.", "IV.", "V.", "VI.", "VII.", "VIII.", "IX.", "X."]
        return [roman[i % len(roman)] for i in range(n)]
    return [f"{i + 1}." for i in range(n)]


def _list_rows(con, info: dict, block: dict, year: int, month: int, geff: dict) -> list[dict]:
    """포함한 최신 수락 소명으로 계획 대비 실적 목록 행을 만든다.

    Args:
        con: 보고서 조회 연결.
        info: 기준 연월별 조회 버전.
        block: 소명 ID, 포함 여부, 분류를 담은 블록.
        year, month: 블록 기준 연월.
        geff: 사용자가 소명을 명시적으로 선택하지 않았을 때 사용하는 해당 기준의 Gap 그룹.
    Returns:
        조직·수락 원문·영업이익 기준 Gap·선택한 분류와 순서를 포함하는 목록 행.
    Raises:
        DB 조회 예외는 호출자에게 전달한다.
    Side Effects:
        읽기 전용 DB 조회. 저장된 과거 회차의 분류와 포함 여부는 새 회차로 이전하지 않는다.
    """
    ver = next((v["version"] for v in info["months"] if v["year"] == year and v["month"] == month), None)
    if not ver:
        return []
    sel = block.get("explanations")
    rows: list[dict] = []
    if isinstance(sel, list):
        for item in sel:
            if not isinstance(item, dict) or item.get("included") is False or not item.get("id"):
                continue
            eid = str(item["id"])
            r = con.execute(
                "SELECT e.org_code, g.org_name, e.answer, g.diff_won, (SELECT MIN(f.kind) FROM fact f WHERE f.version=e.version AND f.item=g.item) AS k FROM explanation e JOIN gap g ON g.version=e.version AND g.gap_id LIKE e.gap_key || '-%' "
                "AND g.gap_type='ITEM_GAP' AND g.basis='PLAN' AND g.scenario='ACTUAL' AND g.year=e.year AND g.month=e.month "
                f"WHERE {_SELECTED_CURRENT_EXPLANATION} AND g.explanation_status='수락' LIMIT 1",
                (ver, eid, f"EX-{eid}", year, month)).fetchone()
            if r and r["answer"]:
                cat = str(item.get("category") or "").strip()[:40] or None
                rank = item.get("rank") if isinstance(item.get("rank"), int) else 99
                try:
                    kind = r["k"]
                except (KeyError, IndexError):
                    kind = None
                rows.append({"org_code": r["org_code"], "org_name": r["org_name"], "answer": r["answer"], "diff_won": op_effect(r["diff_won"], kind), "category": cat, "rank": rank})
        return rows
    for group in geff.get("groups", []):
        if (group["scenario"], group["basis"], group["year"], group["month"]) != ("ACTUAL", "PLAN", year, month):
            continue
        rows += [{"org_code": c["org_code"], "org_name": c["org_name"], "answer": c["summary"], "diff_won": c.get("op_won", c["diff_won"]), "category": None, "rank": 99}
                 for c in group["cards"] if c["summary"]]
    return rows


_EXPL_WORDS = re.compile(r"소명|원인|사유|Gap|이연|일시적|비경상|월정액|정정|과추정|변동 요인")


def _is_explanation_list(b: dict, blocks: list[dict]) -> bool:
    """소명 요약 목록인지: 2단계 자료 조건이 소명을 쓴다고 했거나(data_spec.needs_explanation), 목록 제목·위쪽 제목·분류 이름이 소명 말(원인·Gap·이연…)을 담고 있을 때.
    그렇지 않은 일반 목록('다음 분기 채용 확대')은 소명으로 바꾸지 않는다."""
    if (b.get("data_spec") or {}).get("needs_explanation") is True:
        return True
    heads = [str(b.get("title") or ""), _title_above(b, blocks, ("title", "paragraph"))] + [str(it.get("text") or "") for it in (b.get("items") or []) if it.get("level", 0) == 0]
    return bool(_EXPL_WORDS.search(" ".join(heads)))


def _static_list(items: list, base: dict, orig) -> list[dict]:
    """원본 목록을 번호·계층 그대로 평평하게 펼친다(날짜는 기준 월로 바꾸고 가려진 숫자는 [값])."""
    out: list[dict] = []

    def walk(nodes, level):
        for it in nodes:
            txt = retime(str(it.get("text") or ""), orig, base).replace("{수치}", "[값]")
            out.append({"marker": str(it.get("marker") or "•"), "text": txt, "level": level})
            walk(it.get("children") or [], level + 1)
    walk(items, 0)
    return out


def _fill_list(con, info: dict, base: dict, block: dict, geff: dict, orgs: list) -> tuple[list[dict], bool, str | None]:
    """소명 요약 목록 블록을 기준 월의 계획 대비 수락 소명으로 채운다.

    Args: block 의 items(원본 목록: 번호 모양만 쓴다), explanations(4단계 포함·분류), 조직 범위(SCOPE_ORGS)가 입력이다. 원본의 예시 원인·건수·금액은 쓰지 않는다.
    Returns: ([{marker, text, level}], 비었는지, 비었을 때 이유). 분류가 있으면 분류 이름을 제목으로, 없으면 '분류 전' 한 묶음이다.
    Side Effects: 읽기 전용 DB 조회. 소명을 분류·저장하거나 Gap 을 다시 판정하지 않는다.
    """
    rows = _list_rows(con, info, block, base["year"], base["month"], geff)
    scope = set(SCOPE_ORGS.get() or [])
    if scope:
        rows = [r for r in rows if r["org_code"] in scope]
    if not rows:
        why = "고른 조직에 이 달의 계획 대비 수락 소명이 없습니다" if scope else "이 달의 계획 대비 수락 소명이 없습니다. 4단계에서 포함한 소명이 있는지 확인해 주세요"
        return [], True, why
    groups: dict[tuple, list[dict]] = {}
    for r in rows:
        groups.setdefault((r["rank"], r["category"] or "분류 전"), []).append(r)
    ordered = sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1]))
    heads = _list_markers(block.get("items") or [], len(ordered))
    child = next((str(c.get("marker")) for it in (block.get("items") or []) for c in (it.get("children") or []) if c.get("marker")), "–")
    out: list[dict] = []
    for head, ((_rank, name), members) in zip(heads, ordered):
        total = sum(Decimal(str(r["diff_won"])) for r in members if r["diff_won"] is not None)
        out.append({"marker": head, "text": f"{name} {eok(total, diff=True)} · {len(members)}건", "level": 0})
        for r in sorted(members, key=lambda r: -abs(r["diff_won"] or 0)):
            out.append({"marker": child, "text": f"{r['org_name']}: {str(r['answer']).strip()}", "level": 1})
    return out, False, None


def query_exec(q: dict, base: dict) -> dict:
    """검증을 마친 조회 스펙(type, metric, org=코드, year, month, compare, order, limit)을 실행한다."""
    b = dict(base)
    if isinstance(q.get("year"), int):
        b["year"] = q["year"]
    if isinstance(q.get("month"), int):
        b["month"] = q["month"]
    t = q.get("type")
    metric = q.get("metric") if q.get("metric") in METRIC_COL else "영업이익"
    if t == "value":
        return q_value(b, metric, q.get("org"), q.get("compare"))
    if t == "org_rank":
        return q_org_rank(b, metric, "asc" if q.get("order") == "asc" else "desc", q.get("limit"))
    if t == "org_plan_gap":
        return q_org_plan_gap(b, metric, q.get("limit"))
    if t == "gap_orgs":
        return q_gap_orgs(b)
    if t == "org_explanation" and q.get("org"):
        return q_org_explanation(b, q["org"])
    if t == "unexplained":
        return q_unexplained(b)
    if t == "gap_count":
        return q_gap_count(b)
    if t == "org_gap_count":
        return q_org_gap_count(b, q.get("limit"))
    if t == "explanation_count":
        return q_explanation_count(b)
    if t == "cost_top":
        return q_cost_top(b, q.get("limit"), q.get("org"), metric if metric in ("매출", "영업비용") else "영업비용")
    if t == "monthly":
        return q_monthly(b, metric, q.get("org"))
    return {"text": "데이터 없음"}
