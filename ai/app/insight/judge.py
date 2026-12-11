"""소명 정리와 '같은 원인' 판정 검증. 네트워크·DB 호출 없음(순수 함수).

LLM 이 낸 same/different/unsure 결과를 그대로 믿지 않고, 원문 인용·공통 원인·자기모순을 검사해 확신이 없으면 unsure 로 낮춘다.
"""
from __future__ import annotations

import re

_MONTH = re.compile(r"\d{1,2}\s?월")
_PERCENT = re.compile(r"[+\-−△▲▼]?\d+(?:\.\d+)?\s?%")
_FILLER = re.compile(r"계획 대비|실적 확정|실적|추정을?|조정했습니다\.?")
_UNSURE_PHRASES = ("판단할 수 없", "알 수 없", "확인할 수 없", "불분명", "명확하지 않", "단정할 수 없")
VERDICTS = ("same", "different", "unsure")


def normalize(text: str, org_names: tuple[str, ...] = ()) -> str:
    """월·퍼센트·조직 이름을 지워 같은 사유가 같은 글이 되게 한다(반복 사유 찾기 전처리)."""
    value = str(text or "")
    for name in sorted(org_names, key=len, reverse=True):
        if name:
            value = value.replace(name, "")
    value = _PERCENT.sub("", value)
    value = _MONTH.sub("", value)
    value = _FILLER.sub("", value)
    return re.sub(r"\s+", " ", value).strip(" .,")


def validate_compare(result: dict, text_a: str, text_b: str) -> dict:
    """compare 결과를 검증한다. same 은 (1) 두 인용이 각 원문에 실제로 있고 (2) 공통 원인이 적혀 있으며
    (3) 근거 문장에 '판단할 수 없다' 같은 자기모순이 없어야 유지된다. 하나라도 어긋나면 unsure 로 낮추고 issues 에 이유를 남긴다."""
    out = dict(result or {})
    issues: list[str] = []
    verdict = out.get("result")
    # 원문·전체 응답을 로깅하지 않고 모델 판단과 코드 검증 결과를 구분한다.
    # 공급자가 임의로 보낸 modelResult는 신뢰하지 않는다.
    out["modelResult"] = verdict if verdict in VERDICTS else None
    if verdict not in VERDICTS:
        verdict = "unsure"
        issues.append("결과 값이 same·different·unsure 가 아님")
    quote_a, quote_b = str(out.get("quoteA") or ""), str(out.get("quoteB") or "")
    if verdict == "same":
        if not quote_a or quote_a not in str(text_a or ""):
            issues.append("A 인용이 원문에 없음")
        if not quote_b or quote_b not in str(text_b or ""):
            issues.append("B 인용이 원문에 없음")
        common = str(out.get("commonCause") or "").strip()
        if not common:
            issues.append("공통 원인이 지정되지 않음")
        if any(phrase in f"{common} {out.get('reason') or ''}" for phrase in _UNSURE_PHRASES):
            issues.append("근거 문장이 판단할 수 없다고 말함")
        if issues:
            verdict = "unsure"
    out["result"] = verdict
    out["issues"] = issues
    out["verified"] = not issues
    return out
