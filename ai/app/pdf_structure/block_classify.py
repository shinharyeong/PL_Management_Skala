"""2단계: 이미 읽은 블록의 글자(제목·범례·표 머리글·행 이름)만 보고 자료 조건(BlockSpec)을 제안한다.

새 좌표·숫자 읽기를 하지 않는다 — ai_extract/vlm 이 이미 만든 blocks 를 입력으로만 받는다.
모르거나 검증에 실패하면 항상 가장 안전한 기본값(기준 월 하나, 조직 선택 없음)으로 남긴다.
"""
from __future__ import annotations

import json
import logging
import re

from pydantic import ValidationError

from . import block_spec as BS
from . import data_select as DS
from ..config import Settings
from ..services import llm

log = logging.getLogger(__name__)


def _org_bearing_row_count(b: dict) -> int | None:
    """표의 행 이름이 실제로 조직을 가리킨다는 근거(추출 단계가 이미 조직 목록과 대조해 둔 scope_unknown 표시)가 있으면
    그 표의 행 수(참고용 default_count)를, 없으면 None을 돌려준다. AI가 'company'(조직 선택 없음)로 잘못 판단해도
    이 근거가 있으면 안전하게 select_n으로 바로잡기 위한 것이다 — 판단을 AI 한 번에만 맡기지 않는다."""
    if b.get("kind") != "table" or not any(f.get("code") == "scope_unknown" for f in (b.get("needs_review") or [])):
        return None
    t = b.get("table") or {}
    hr = int(t.get("header_rows") or 0)
    return max(0, len(t.get("rows") or []) - hr)


_YEAR_RE = re.compile(r"20\d{2}")
_BASIS_TO_COMPARE = {"전년 동월": "yoy", "계획": "plan", "직전 월": "mom", "직전 추정": "previous_estimate"}


def _chart_period_override(b: dict) -> dict | None:
    """AI가 'single'로 놓쳐도, 범례·범주의 일반적인 모양만으로 기간 조정을 열어준다(특정 PDF 좌표·문구가 아니라 패턴으로 판단).

    - 범례(series)에 서로 다른 연도가 2개 있으면(두 계열을 겹쳐 그리는 추이): 월 범주가 2개 이상이면 'trend',
      아니면 'compare'+yoy.
    - 워터폴처럼 범주(categories)의 시작이 비교 기준 말(전년 동월·계획·전월·추정)이고 끝이 '실적'류 말이면: 'compare'로
      그 비교 기준을 쓴다(데이터4의 'YoY 워터폴'처럼 연도 숫자가 전혀 안 적혀 있어도 인식한다)."""
    if b.get("kind") != "chart":
        return None
    cats = [str(c) for c in (b.get("categories") or [])]
    years = {m.group() for s in (b.get("series") or []) for m in _YEAR_RE.finditer(str(s))}
    if len(years) == 2:
        months = sum(1 for c in cats if re.fullmatch(r"\s*\d{1,2}월\s*", c))
        if cats and months == len(cats) and months >= 2:
            return {"mode": "trend", "compare_basis": None, "trend_months": months, "allow_user_shift": True}
        return {"mode": "compare", "compare_basis": "yoy", "trend_months": None, "allow_user_shift": True}
    if len(cats) >= 3:
        start, end = DS._basis_of(cats[0]), DS._basis_of(cats[-1])
        basis = _BASIS_TO_COMPARE.get(start or "")
        if basis and end == "현재":
            return {"mode": "compare", "compare_basis": basis, "trend_months": None, "allow_user_shift": True}
    return None


SYSTEM = """너는 경영보고서 PDF에서 이미 읽어낸 블록(표·차트·숫자 카드)의 제목·범례·행 이름만 보고,
이 블록을 채우려면 기간을 몇 개 골라야 하는지와 조직을 몇 개 골라야 하는지를 판단하는 도우미다.
실제 금액은 보지 못하며 계산하지 않는다. 블록 글자에 실제로 적힌 근거로만 판단하고, 확실하지 않으면 항상 안전한 기본값을 쓴다.

기간(period):
- "single": 기준 월 하나만 보여준다(대부분의 경우). 기본값.
- "compare": 기준 월과 비교 시점 하나를 함께 보여준다(예: 워터폴, "계획 대비"/"전월 대비"/"전년 동월 대비" 문구).
  compare_basis 중 하나를 고른다: plan(계획 대비) · mom(전월 대비) · yoy(전년 동월 대비) · qoq(전분기 대비) · previous_estimate(직전 추정 대비)
  워터폴처럼 범주(categories)의 시작·끝이 "전년 동월"·"실적" 같은 구체적 시점 이름이면, 그 시점을 사용자가 바꿀 수 있게 allow_user_shift 를 true 로 한다.
- "trend": 여러 달의 추이를 보여준다(예: 월별 선그래프, "1~11월" 같은 범위). trend_months 에 달 수를 쓴다.
  범례(series)에 "2026년 실적"·"2025년 실적"처럼 서로 다른 연도·시나리오가 2개 있으면(두 계열을 겹쳐 그리는 추이), 이것도 "trend"다 —
  월만 보는 게 아니라 "두 자료를 같은 달끼리 겹쳐 비교"하는 뜻이므로 allow_user_shift 를 true 로 해서 사용자가 비교 자료를 바꿀 수 있게 한다.
allow_user_shift 는 블록 자신의 제목·범례에 기준 월과 다른 날짜가 실제로 적혀 있을 때(위의 두 계열 추이 포함), 또는 compare 모드에서
비교 시점을 사용자가 바꿀 근거(예: 올해·작년처럼 구체적 연도가 실제로 적혀 있음)가 있을 때 true.

조직(org):
- "company": 조직 구분이 없는 전사 지표(숫자 카드 대부분). 기본값.
- "single": 특정 조직 하나만 가리킨다(제목에 조직 이름이 박혀 있을 때만).
- "fixed_set": 비교용으로 정해진 조직만 보여주는 게 뜻에 맞다(드묾).
- "select_n": 조직별 비교 표·차트. 원본에 보이는 행 수와 관계없이 사용자가 더 많은 조직을 고를 수 있다.
  min_count·max_count 는 비워두면(null) 적재된 조직 수까지 자유. default_count 는 원본에 보이던 행 수.

needs_explanation 은 이 블록이 Gap 소명 사유를 참조하는 칸(예: "주요 원인")을 포함하면 true.

JSON 하나만 반환한다: {"blocks":[{"id":"블록id","period":{"mode":"single|compare|trend","compare_basis":"plan|mom|yoy|qoq|previous_estimate 또는 null","trend_months":숫자 또는 null,"allow_user_shift":true|false},"org":{"mode":"company|single|fixed_set|select_n","min_count":숫자,"max_count":숫자 또는 null,"default_count":숫자},"needs_explanation":true|false}]}
모든 입력 id에 대해 정확히 하나씩 답한다. 글에 없는 내용을 지어내지 않는다."""


def _table_text(b: dict) -> dict:
    t = b.get("table") or {}
    rows = t.get("rows") or []
    hr = int(t.get("header_rows") or 0)
    head = [c.get("text") for r in rows[:hr] for c in r if isinstance(c, dict) and c.get("type") == "text" and c.get("text")]
    labels = [r[0].get("text") for r in rows[hr:] if r and isinstance(r[0], dict) and r[0].get("type") == "text" and r[0].get("text")]
    return {"kind": "table", "title": b.get("title") or "", "columns": head[:20], "row_labels": labels[:30], "row_count": max(0, len(rows) - hr)}


def _chart_text(b: dict) -> dict:
    return {"kind": "chart", "title": b.get("title") or "", "chart_type": b.get("chart_type"), "categories": (b.get("categories") or [])[:40], "series": (b.get("series") or [])[:10]}


def _card_text(b: dict) -> dict:
    return {"kind": "numbercard", "cards": [c.get("label") for c in (b.get("cards") or [])][:20]}


_BUILDERS = {"table": _table_text, "chart": _chart_text, "numbercard": _card_text}


def classify_blocks(settings: Settings, blocks: list[dict]) -> dict:
    """비텍스트 블록마다 block["data_spec"] 을 채운다(모델 제안 또는 안전한 기본값). 표 계산용 block["spec"](rows/cols) 와는 다른 필드다.

    Args: settings 모델 설정. blocks 이미 추출된 블록 목록(제자리에서 spec 필드가 더해진다).
    Returns: {"used": 모델을 불렀는지, "proposed": 제안 반영 개수, "fallback": 기본값으로 남은 개수, "input_tokens", "output_tokens"}.
    Raises: 없음 — 모델·파싱 실패는 전부 기본값으로 처리한다.
    Side Effects: 모델 호출 최대 1회(블록이 있을 때만). blocks 를 제자리에서 바꾼다.
    """
    targets = [b for b in blocks if b.get("kind") in _BUILDERS]
    info = {"used": False, "proposed": 0, "fallback": len(targets), "input_tokens": 0, "output_tokens": 0}
    for b in targets:
        b["data_spec"] = BS.default_spec()

    def _finish():
        n = 0
        for b in targets:
            rows_n = _org_bearing_row_count(b)
            if rows_n is not None and b["data_spec"]["org"]["mode"] == "company":
                b["data_spec"]["org"] = {"mode": "select_n", "min_count": 0, "max_count": None, "default_count": rows_n}
                n += 1
        if n:
            info["org_safety_net"] = n            # AI가(또는 모델을 못 불러) '전사'로 남겼지만 조직 이름 증거가 있어 바로잡은 표 수
        m = 0
        for b in targets:
            period_override = _chart_period_override(b)
            if period_override is not None and b["data_spec"]["period"]["mode"] == "single":
                b["data_spec"]["period"] = period_override
                m += 1
        if m:
            info["period_safety_net"] = m         # AI가 'single'로 놓쳤지만 범례에 두 연도가 있어 바로잡은 차트 수
        return info

    if not targets or not settings.openai_api_key:
        return _finish()
    payload = [{"id": b["id"], **_BUILDERS[b["kind"]](b)} for b in targets]
    try:
        reply = llm.ask_json(settings, SYSTEM, json.dumps(payload, ensure_ascii=False), max_tokens=4000, task="block_classify")
    except Exception as e:  # noqa: BLE001 — 분류 실패는 기본값(기준 월 하나·조직 없음)으로 안전하게 넘어간다
        log.warning("블록 자료 조건 제안 실패: %s", type(e).__name__)
        return _finish()
    info["input_tokens"], info["output_tokens"] = reply.input_tokens, reply.output_tokens
    rows = reply.data.get("blocks") if isinstance(reply.data, dict) else None
    if not isinstance(rows, list):
        return _finish()
    info["used"] = True
    by_id = {str(r.get("id")): r for r in rows if isinstance(r, dict)}
    fallback = 0
    for b in targets:
        row = by_id.get(b["id"])
        if not row:
            fallback += 1
            continue
        try:
            spec = BS.BlockSpec.model_validate({k: v for k, v in row.items() if k != "id"})
        except ValidationError:
            fallback += 1
            continue
        b["data_spec"] = spec.model_dump()
        info["proposed"] += 1
    info["fallback"] = fallback
    return _finish()
