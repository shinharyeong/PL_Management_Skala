"""규칙이 못 읽은 표 열 머리의 '의미'만 AI 에게 묻는다(하이브리드의 AI 쪽). 숫자는 건드리지 않는다.

규칙(data_select._classify)이 먼저 읽고, 못 읽은 머리 글자만 한 번에 모아 묻는다. 답은 정해진 라벨 중 하나여야 하며
그 밖이면 버린다(노란 표시·'데이터 없음' 그대로). 같은 글자는 프로세스 안에서 캐시해 다시 묻지 않는다.
키가 없거나 호출이 실패하면 빈 결과 — 지금 동작과 같다.
"""
from __future__ import annotations

import json
import logging

log = logging.getLogger(__name__)

# AI 라벨 → 열 명세. 대비율(%)은 금액 차이가 아니므로 받지 않는다.
LABELS = {
    "current": {"t": "current"},
    "plan_gap": {"t": "cmp", "name": "계획"},
    "prev_month_gap": {"t": "cmp", "name": "직전 월"},
    "prev_year_gap": {"t": "cmp", "name": "전년 동월"},
    "prev_estimate_gap": {"t": "cmp", "name": "직전 추정"},
    "plan_value": {"t": "cmpval", "name": "계획"},
    "prev_month_value": {"t": "cmpval", "name": "직전 월"},
    "prev_year_value": {"t": "cmpval", "name": "전년 동월"},
    "gap": {"t": "gap"},
    "cause": {"t": "cause"},
    "verdict": {"t": "verdict"},
}
_CACHE: dict[str, str] = {}
MAX_HEADERS = 30

SYSTEM = """보고서 표의 열 머리 글자의 의미만 고른다. 숫자·값은 만들지 않는다.
각 머리에 아래 라벨 중 하나(또는 none)를 붙여 JSON {"labels": {"머리": "라벨"}} 로만 답한다.
current: 이번 달 실적값 / plan_gap: 계획 대비 차이(증감) / prev_month_gap: 전월 대비 차이 / prev_year_gap: 전년 동월 대비 차이 /
prev_estimate_gap: 직전 추정 대비 차이 / plan_value: 계획 원값 / prev_month_value: 전월 원값 / prev_year_value: 전년 동월 원값 /
gap: 비교 기준이 안 적힌 차이·편차·증감 / cause: 원인·사유·소명 문장 / verdict: 판정·수락 여부 / none: 위에 없거나 모르겠음.
퍼센트(%)·비율·순위·비고처럼 금액이 아닌 열은 반드시 none. 애매하면 none."""


def ask_labels(headers: list[str], settings=None) -> dict[str, dict]:
    """headers 에 대한 열 명세 {머리: spec}. 모르는 것은 빠진다. 호출은 캐시에 없는 글자가 있을 때만 한 번."""
    heads = [h for h in dict.fromkeys(h.strip() for h in headers if h and h.strip())][:MAX_HEADERS]
    todo = [h for h in heads if h not in _CACHE]
    if todo:
        try:
            from ..config import get_settings
            from ..services import llm
            s = settings or get_settings()
            if not s.openai_api_key:
                return {}                                   # 키 없음: 캐시하지 않고 규칙만(키가 생기면 다시 시도)
            reply = llm.ask_json(s, SYSTEM, json.dumps(todo, ensure_ascii=False), max_tokens=1500, task="column_meaning")
            got = reply.data.get("labels") if isinstance(reply.data, dict) else None
            if isinstance(got, dict):
                for h in todo:
                    v = got.get(h)
                    _CACHE[h] = v if v in LABELS else "none"
        except Exception as e:  # noqa: BLE001 — 실패는 규칙 결과 그대로
            log.warning("열 의미 질의 실패: %s", type(e).__name__)
            return {}
    return {h: dict(LABELS[_CACHE[h]]) for h in heads if _CACHE.get(h) in LABELS}
