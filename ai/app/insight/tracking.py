"""전사 소명 인사이트: 소명 주장(이연·정상화) 추적. 상태를 저장하지 않는다(저장·권한은 backend).

한 번 실행 = 마스터 하나(master_id). 입력은 backend 가 준 캐시(소명별 추출·임베딩)와 이전 마감의 추적 건이다.
1) 이 마스터 구성의 최신 수락 소명을 읽고(읽기 전용 조회 계약 TrackStore) 주장 후보만 AI 로 추출한다(인용·월·금액은 코드가 검증).
2) 이전 추적 건과 새 주장마다 같은 조직·항목의 소명을 임베딩 코사인으로 Top-K 후보로 좁히고, 원문을 읽는 compare 로 같은 건인지 확인한다.
3) 수치는 코드가 버전 고정 조회(master_source → financial_value)로 읽어 월별 차이·누계·상태를 계산한다. LLM 이 SQL 을 만들지 않는다.
4) 설명은 검증된 인용·수치로만 쓰고, 검증에 실패하면 코드 문장으로 대신한다.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Protocol

EXTRACT_VERSION = "track-extract/5"
CLAIM_TYPES = ("DEFERRAL", "NORMALIZE", "OFFSET", "ONE_OFF", "NONE")
TRACKED = ("DEFERRAL", "NORMALIZE", "OFFSET", "ONE_OFF")   # 이연·정상화·상쇄·일회성 주장 추적
SETTLES = ("NORMALIZE", "ONE_OFF")           # 대상 월에 Gap 기준 안으로 돌아와야 하는 주장(나머지는 반대 방향 반영·누계 상쇄)
TOP_K = 3
FINAL = ("REFLECTED", "NORMALIZED")         # 더 확인하지 않는 상태
_MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
_PLAN_COMPARISON = re.compile(r"계획\s*(?:대비|보다|수준|범위|과\s*(?:비교|실적))|계획\s*\d[^\n。]{0,40}?실적")
_PREVIOUS_COMPARISON = re.compile(r"(?:이전|전월|지난)\s*(?:전망|추정|제출본)(?:\s*대비|\s*비교)?")
_PLAN_AMOUNT_COMPARISON = re.compile(
    r"계획\s*[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:억\s*원|천만\s*원|백만\s*원|만\s*원|천\s*원|원|억|만)"
    r"\s*대비\s*[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:억\s*원|천만\s*원|백만\s*원|만\s*원|천\s*원|원|억|만)")
_NON_CURRENT_PLAN_PREFIX = re.compile(r"(?:전년|전월|이전|지난해|작년|추정|전망)(?:의)?\s*$")
# 추적할 주장이 있을 수 있는 소명만 AI 에 보낸다(비용). "정산 자료를 반영해" 같은 일반 문장의 '반영'은 제외한다.
_CANDIDATE = re.compile(r"다음\s*달|다음\s*분기|\d{1,2}\s*월\s*(로|에|까지|부터)|이연|이월|정상화|만회|상쇄|일시|일회성|늦어|밀려|앞당|지연|(다음\s*달|\d{1,2}\s*월).{0,8}반영")


class MasterNotFoundError(ValueError):
    """요청한 확정 마스터 부재를 모델 출력·추출 계약 오류와 구분한다."""


# ---------------------------------------------------------------- 조회 계약(읽기 전용)
class TrackStore(Protocol):
    def master(self, master_id: int) -> dict | None: ...
    def explanations(self, master_id: int) -> list[dict]: ...
    def confirmed_master(self, year: int, month: int, as_of_master_id: int) -> dict | None: ...
    def amount(self, master_id: int, org_id: int, report_item_id: int, year: int, month: int, scenario: str) -> dict: ...
    def plan(self, master_id: int, org_id: int, report_item_id: int, year: int, month: int) -> dict: ...
    def threshold(self, master_id: int) -> dict: ...
    def followup_explanations(self, master_id: int, explanation_ids: list[int]) -> list[dict]: ...


def _ym(year: int, month: int) -> str:
    return f"{year:04d}-{month:02d}"


def _split(ym: str) -> tuple[int, int]:
    y, m = ym.split("-")
    return int(y), int(m)


def _months(start: str, end: str) -> list[str]:
    y, m = _split(start)
    out = []
    while _ym(y, m) <= end:
        out.append(_ym(y, m))
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def text_sha(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def cosine(a: list[float] | None, b: list[float] | None) -> float | None:
    if not a or not b or len(a) != len(b):
        return None
    dot = sum(x * y for x, y in zip(a, b))
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
    return round(dot / (na * nb), 4) if na and nb else None


# ---------------------------------------------------------------- 1) 주장 추출
EXTRACT_SYSTEM = (
    "소명 문장에서 나중에 숫자로 확인할 수 있는 '주장'만 뽑는다. 문장에 적힌 내용만 쓰고 추측하지 않는다. JSON 하나로 답한다: "
    '{"items":[{"id":"입력 id","claimType":"DEFERRAL|NORMALIZE|OFFSET|ONE_OFF|NONE","direction":"계획보다 적음|계획보다 많음|불명",'
    '"comparedTo":"PLAN|PREVIOUS|불명","comparisonQuote":"비교 기준을 명시한 원문 구절 또는 null","targetMonth":"YYYY-MM 또는 null","amountText":"문장에 적힌 금액 표현 그대로 또는 null",'
    '"reason":"핵심 사유 12자 이내(문장 표현)","quote":"주장을 보여 주는 구절(문장에서 글자 그대로)"}]}. '
    "claimType: DEFERRAL=매출·비용이 다른 달로 넘어감(늦어짐·밀림·이연·이월, 그 달에 반영 예정), NORMALIZE=일시적이라 이후 정상화·해소됨, "
    "OFFSET=다른 달·분기에 만회·상쇄·조정, ONE_OFF=일회성이라는 주장만 있음, NONE=시점에 대한 주장이 없음. "
    "baseMonth 는 그 소명이 설명하는 달이다. targetMonth 는 반영·정상화될 달로, 문장에 월이 적혀 있거나 '한 달 늦어져'·'다음 달'처럼 baseMonth 로 계산할 수 있을 때만 채운다. "
    "후속 회신의 '일부 반영, 나머지는 다른 월 예정'도 DEFERRAL이며 targetMonth는 남은 부분의 새 예정 월이다. "
    "comparedTo는 '계획 대비·계획보다·계획 수준으로 정상화'처럼 원문에 계획 비교가 명시되면 PLAN, 이전 전망·제출본 비교면 PREVIOUS이다. "
    "comparisonQuote는 그 비교 기준을 드러내는 구절을 글자 그대로 인용한다. 단순 이연·증가·감소나 금액만으로 PLAN을 추측하지 말고 불명으로 둔다. "
    "대상(무슨 항목인지)이 모호하거나 주장이 없으면 claimType 은 NONE 이다."
)


def _amount_ok(amount_text: str | None, text: str) -> str | None:
    if not amount_text or amount_text not in text or not re.search(r"\d", amount_text):
        return None
    return amount_text


def _comparison_matches(kind: str, text: str) -> list[re.Match[str]]:
    """명시 비교 구절을 찾되 금액 사이에 낀 과거·추정 계획의 표현을 현재 계획으로 넓히지 않는다.

    Args: kind PLAN 또는 PREVIOUS, text 승인 원문 또는 검증할 인용.
    Returns: 원문 위치를 보존한 명시 비교 구절 목록.
    Raises: 없음.
    Side Effects: 없음. 금액 계산이나 원문의 비교 기준 보정은 하지 않는다.
    """
    if kind == "PREVIOUS":
        return list(_PREVIOUS_COMPARISON.finditer(text))
    return [match for pattern in (_PLAN_COMPARISON, _PLAN_AMOUNT_COMPARISON) for match in pattern.finditer(text)
            if not _NON_CURRENT_PLAN_PREFIX.search(text[:match.start()])]


def comparison_evidence(raw: dict, text: str) -> dict:
    """비교 기준을 원문 인용으로 검증하고 명시된 기준 문구의 누락만 보완한다.

    Args: raw 모델 또는 이전 추출의 comparedTo/comparisonQuote, text 승인 소명 원문.
    Returns: comparedTo·comparisonQuote·comparisonSource. 서로 다른 기준이 함께 있으면 유효 인용 없이는 불명이다.
    Raises: 없음. Side Effects: 없음. 금액·Gap 행·합성 사건 이름만으로 계획 비교를 추정하지 않는다.
    """
    mentions = {kind: _comparison_matches(kind, text) for kind in ("PLAN", "PREVIOUS")}
    kind, quote = raw.get("comparedTo"), raw.get("comparisonQuote")
    if kind in mentions and isinstance(quote, str) and quote and quote in text \
            and any(match.group(0) in quote for match in mentions[kind]) \
            and not _comparison_matches("PREVIOUS" if kind == "PLAN" else "PLAN", quote):
        source = "EXPLICIT_TEXT" if raw.get("comparisonSource") == "EXPLICIT_TEXT" and any(match.group(0) == quote for match in mentions[kind]) else "VERIFIED_QUOTE"
        return {"comparedTo": kind, "comparisonQuote": quote, "comparisonSource": source}
    present = [kind for kind, matches in mentions.items() if matches]
    if len(present) == 1:
        kind = present[0]
        return {"comparedTo": kind, "comparisonQuote": mentions[kind][0].group(0), "comparisonSource": "EXPLICIT_TEXT"}
    if not present and raw.get("gapBasis") == "PLAN":                                         # 원문이 비교 기준을 말하지 않아도, 이 소명이 답한 Gap 이 계획 대비(PLAN)면 그 기준을 쓴다(추측이 아니라 검토가 실제로 건 기준)
        return {"comparedTo": "PLAN", "comparisonQuote": None, "comparisonSource": "GAP_BASIS"}
    return {"comparedTo": "불명", "comparisonQuote": None, "comparisonSource": "UNSPECIFIED"}


def _next_month(ym: str) -> str | None:
    if not _MONTH.match(ym or ""):
        return None
    y, m = map(int, ym.split("-"))
    return f"{y + (m == 12):04d}-{m % 12 + 1:02d}"


def default_target(fact: dict) -> dict:
    """일회성 주장에 대상 월이 없으면 바로 다음 달을 확인 대상으로 둔다(일회성이면 다음 달엔 차이가 사라져야 한다).

    Args: fact 검증한 주장. Returns: targetMonth·targetSource를 보완한 새 사전(입력은 바꾸지 않는다).
    Raises: 없음. Side Effects: 없음.
    """
    if fact.get("claimType") != "ONE_OFF" or fact.get("targetMonth"):
        return fact
    target = _next_month(fact.get("baseMonth") or "")
    return {**fact, "targetMonth": target, "targetSource": "NEXT_MONTH_DEFAULT"} if target else fact


def validate_claim(raw: dict, item: dict) -> dict:
    """AI 추출의 주장·월·비교 기준을 원문으로 검증한다.

    Args: raw 모델 주장 사전, item 원 소명 text와 month.
    Returns: 검증한 주장과 원문 비교 인용·문제 목록. 없는 비교 근거는 불명으로 남긴다.
    Raises: 없음. Side Effects: 없음. 원문이나 업무 데이터를 변경하지 않는다.
    """
    text = str(item.get("text") or "")
    base = str(item.get("month") or "")
    issues = []
    ctype = raw.get("claimType") if raw.get("claimType") in CLAIM_TYPES else "NONE"
    quote = str(raw.get("quote") or "")
    if ctype != "NONE" and (not quote or quote not in text):
        issues.append("인용이 원문에 없음")
        ctype = "NONE"
    target = raw.get("targetMonth") if isinstance(raw.get("targetMonth"), str) and _MONTH.match(raw["targetMonth"]) else None
    if target and base and target <= base:
        issues.append("대상 월이 기준 월보다 늦지 않음")
        target = None
    if ctype in TRACKED and ctype != "ONE_OFF" and not target:
        issues.append("대상 월을 정할 수 없음")
    gap_basis = item.get("gapBasis") if item.get("gapBasis") in ("PLAN", "PREVIOUS") else None
    return default_target({"claimType": ctype, "direction": raw.get("direction") if raw.get("direction") in ("계획보다 적음", "계획보다 많음") else "불명",
            "gapBasis": gap_basis,
            **comparison_evidence({**raw, "gapBasis": gap_basis}, text),
            "baseMonth": base or None, "targetMonth": target if ctype != "NONE" else None,
            "amountText": _amount_ok(raw.get("amountText"), text), "reason": str(raw.get("reason") or "")[:30],
            "quote": quote if ctype != "NONE" else None, "issues": issues, "version": EXTRACT_VERSION})


# ---------------------------------------------------------------- 3) 수치(코드)
def _exceeded(diff: Decimal, plan: Decimal | None, thr: dict) -> bool:
    """앱의 Gap 기준(gap_threshold: 비율·금액, 켜진 조건 모두)을 넘는지. 판정용이 아니라 '기준 미만' 표시용."""
    pct_on, amt_on = thr.get("percentEnabled", True), thr.get("amountEnabled", True)
    pct_ok = True
    if pct_on:
        pct_ok = diff != 0 if not plan else abs(diff) * 100 >= abs(plan) * Decimal(str(thr.get("percent", 5)))
    amt_ok = (abs(diff) >= Decimal(str(thr.get("amount", 100000000)))) if amt_on else True
    return pct_ok and amt_ok


def month_rows(store: TrackStore, run_master: dict, org_id: int, item_id: int, months: list[str], thr: dict) -> list[dict]:
    """분석 기준월 이내의 고정 실적만 읽고 이후 월은 같은 마스터의 추정으로 남긴다.

    Args: store 읽기 계약, run_master 기준 마스터·연월, org_id 조직, item_id 항목, months 조회 월, thr Gap 기준.
    Returns: CONFIRMED·MISSING·UNCONFIRMED 월별 값. 누계에는 기준월 이내 확정 실적 차이만 포함한다.
    Raises: KeyError/ValueError: 기준 마스터 연월 또는 월 문자열이 잘못된 경우.
    Side Effects: 읽기 조회만 수행한다. ID가 작아도 분석 기준월 이후 마스터의 실적은 조회하지 않는다.
    """
    rows, cum = [], Decimal(0)
    cutoff = _ym(run_master["year"], run_master["month"])
    for ym in months:
        y, m = _split(ym)
        # 생성 ID는 마감 월 순서가 아니므로 미래 월의 기존 확정본을 현재 분석에 섞지 않는다.
        cm = store.confirmed_master(y, m, run_master["id"]) if ym <= cutoff else None
        row = {"month": ym, "masterId": cm["id"] if cm else None, "masterSeq": cm["seq"] if cm else None}
        if not cm:
            est = store.amount(run_master["id"], org_id, item_id, y, m, "ESTIMATE")
            plan = store.plan(run_master["id"], org_id, item_id, y, m)
            row.update(state="UNCONFIRMED", actual=None, estimate=est.get("value"), plan=plan.get("value"),
                       diff=None if est.get("value") is None or plan.get("value") is None else est["value"] - plan["value"])
        else:
            act = store.amount(cm["id"], org_id, item_id, y, m, "ACTUAL")
            plan = store.plan(cm["id"], org_id, item_id, y, m)
            if act.get("value") is None or plan.get("value") is None:
                row.update(state="MISSING", actual=act.get("value"), plan=plan.get("value"), diff=None,
                           missing="실적" if act.get("value") is None else "계획")
            else:
                diff = act["value"] - plan["value"]
                cum += diff
                row.update(state="CONFIRMED", actual=act["value"], plan=plan["value"], diff=diff, cumulative=cum,
                           belowThreshold=not _exceeded(diff, plan["value"], thr))
        rows.append(row)
    return rows


def judge_numbers(claim: dict, rows: list[dict], follow_same: bool, thr: dict) -> tuple[str, str]:
    """계획 비교 약속과 현재 확정 누계로 상태를 정하고 다른 비교 기준은 미검증으로 남긴다.

    Args: claim 원문으로 확인한 약속, rows 월별 고정 수치, follow_same 대상 반영 월의 검증된 동일 건 회신 존재, thr Gap 기준.
    Returns: 추적 상태와 근거 설명. 거래별 정산 완료를 보증하지 않는다.
    Raises: KeyError: 필수 약속·수치 필드가 없는 내부 계약 오류.
    Side Effects: 없음. 원문과 확정 금액을 변경하지 않는다.
    """
    if claim.get("comparedTo") != "PLAN":
        return "NEEDS_REVIEW", "이 추적은 확정 계획 비교만 지원합니다. 소명의 비교 기준을 확인해야 해요."
    by = {r["month"]: r for r in rows}
    base, target = by.get(claim["baseMonth"]), by.get(claim["targetMonth"])
    if any(r["state"] == "MISSING" for r in rows):
        miss = next(r for r in rows if r["state"] == "MISSING")
        return "NEEDS_REVIEW", f"{miss['month']} 확정 {miss['missing']} 자료가 없어 확인이 필요해요."
    if target is None or target["state"] == "UNCONFIRMED":
        return "WAITING", f"대상 월({claim['targetMonth']})이 아직 확정되지 않아 확인 대기예요."
    base_diff = base["diff"] if base and base["state"] == "CONFIRMED" else None
    t_diff = target["diff"]
    if claim["claimType"] in SETTLES:
        if target["belowThreshold"]:
            return "NORMALIZED", f"{claim['targetMonth']} 차이가 Gap 기준 안으로 돌아왔어요."
        return "NOT_NORMALIZED", f"{claim['targetMonth']}에도 Gap 기준을 넘는 차이가 남아 있어요."
    # DEFERRAL·OFFSET: 기준 월 차이와 반대 방향이 대상 월에 나와야 한다
    if base_diff is None or base_diff == 0:
        return "NEEDS_REVIEW", "기준 월의 확정 차이를 알 수 없어 반영 여부를 판단할 수 없어요."
    if t_diff != 0 and (t_diff > 0) != (base_diff > 0):
        if not follow_same:
            return "OPPOSITE_OBSERVED", "반대 방향 차이가 관찰됐지만 대상 반영 월의 회신이 같은 건인지 확인이 필요해요. 이전 달의 일부 반영만으로 완료를 판단하지 않아요."
        reached = [r for r in rows if r["state"] == "CONFIRMED" and r["month"] <= claim["targetMonth"]]   # 대상 월까지만: 그 뒤 달의 새 Gap 은 이 약속과 무관하므로 누계에 섞지 않는다
        cum = reached[-1].get("cumulative") if reached else None
        if cum is not None and not _exceeded(cum, target["plan"], thr):
            return "REFLECTED", "후속 소명이 같은 건을 말하고, 대상 월까지 누계 차이가 Gap 기준 안으로 상쇄됐어요."
        return "PARTIAL", "후속 소명이 같은 건을 말하지만 대상 월까지 누계 차이가 아직 남아 있어요."
    return "NOT_REFLECTED", f"{claim['targetMonth']}에 반대 방향 반영이 보이지 않아요."


def progress_balance(claim: dict, rows: list[dict], follow_same: bool, completion_same: bool | None = None) -> dict:
    """항목 전체 계획 차이로 계산한 감소분·잔여 차이를 정산 잔액과 구분해 제공한다.

    Args: claim 최초 기준 월·비교 기준, rows 현재 시점까지의 월별 관찰, follow_same 동일 건 회신 근거 존재, completion_same 대상 반영 월의 동일 건 근거(None이면 follow_same).
    Returns: 원 단위 문자열의 차이·감소분·잔여 차이와 범위. 누락·비지원 비교는 금액을 null로 둔다.
    Raises: KeyError: 내부 월별 관찰의 필수 상태 누락.
    Side Effects: 없음. 원문 금액이나 거래별 정산액을 추정하지 않는다.
    """
    result = {"originDifferenceWon": None, "cumulativeDifferenceWon": None, "offsetGapWon": None,
              "remainingGapWon": None, "progress": "UNVERIFIED", "scope": "ITEM_PLAN_VARIANCE_REFERENCE",
              "scopeNote": "조직·항목 전체 계획 차이의 누계이며, 단일 원인 가정의 참고 계산입니다. 정산 거래별 잔액이 아닙니다.",
              "transactionAmountVerified": False}
    base = next((r for r in rows if r["month"] == claim["baseMonth"]), None)
    confirmed = [r for r in rows if r["state"] == "CONFIRMED"]
    if claim.get("comparedTo") != "PLAN" or not base or base["state"] != "CONFIRMED" or not confirmed \
            or any(r["state"] == "MISSING" for r in rows):
        return result
    target_month = claim.get("targetMonth")
    reached = [r for r in confirmed if not target_month or r["month"] <= target_month]
    original, cumulative = base["diff"], (reached[-1]["cumulative"] if reached else confirmed[-1]["cumulative"])
    if original == 0:
        return result
    remaining = max(Decimal(0), cumulative if original > 0 else -cumulative)
    offset = max(Decimal(0), min(abs(original), abs(original) - remaining))
    progress = "UNREFLECTED"
    if follow_same and offset > 0:
        if remaining:
            progress = "PARTIAL"
        else:
            progress = "REFLECTED" if (follow_same if completion_same is None else completion_same) else "UNVERIFIED"
    result.update(originDifferenceWon=_jsonable(original), cumulativeDifferenceWon=_jsonable(cumulative),
                  offsetGapWon=_jsonable(offset), remainingGapWon=_jsonable(remaining), progress=progress)
    return result


def late_resolution(claim: dict, rows: list[dict], same: list[dict], thr: dict, status: str) -> dict | None:
    """예정월에는 미충족이었지만 이후 달에 같은 건으로 완료된 것을 코드로 확인한다(예정월 결과는 바꾸지 않는다).

    Args: claim 현재 약속, rows 월별 고정 수치, same 동일 건으로 검증된 후속 회신(월 포함), thr Gap 기준, status 예정월 기준 판정.
    Returns: {month, status, reason} 또는 None. 같은 건으로 검증된 그 달의 후속 소명과 그 달 확정 실적이 함께 있을 때만 인정한다.
    Raises: KeyError: 월별 관찰의 필수 필드 누락. Side Effects: 없음. 계정 차이가 우연히 0이 된 것만으로는 완료시키지 않는다.
    """
    if status not in ("NOT_NORMALIZED", "NOT_REFLECTED", "PARTIAL") or claim.get("comparedTo") != "PLAN":
        return None
    target = claim.get("targetMonth")
    if not target:
        return None
    followed = {f.get("month") for f in same if f.get("month")}
    settles = claim["claimType"] in SETTLES
    for r in rows:
        if r["month"] <= target or r["state"] != "CONFIRMED" or r["month"] not in followed:
            continue
        if settles and r.get("belowThreshold"):
            return {"month": r["month"], "status": "NORMALIZED", "reason": f"{target}에는 Gap 기준을 넘었지만, {r['month']}에 같은 건의 후속 소명과 확정 실적으로 정상화를 확인했어요."}
        if not settles and r.get("cumulative") is not None and not _exceeded(r["cumulative"], r.get("plan"), thr):
            return {"month": r["month"], "status": "REFLECTED", "reason": f"{target}에는 일부만 반영됐지만, {r['month']}에 같은 건의 후속 소명과 확정 실적으로 누계 차이가 상쇄됐어요."}
    return None


def verification_view(claim: dict, rows: list[dict], status: str, balance: dict, late: dict | None) -> dict:
    """유형에 맞는 검증값과 그 값의 기준월. 이연 건은 남은 누계 차이, 정상화·일회성 건은 대상 월(또는 확인 월)의 차이다.

    Args: claim 약속, rows 월별 수치, status 최종 판정, balance progress_balance 결과, late 늦은 완료 정보.
    Returns: {kind, label, state(VALUE|WAITING|NEED_BASIS), month, valueWon, usedMonths}. 값이 없으면 0으로 채우지 않고 state 로 구분한다.
    Raises: KeyError: 약속 필수 필드 누락. Side Effects: 없음; 잔여 차이를 다른 유형의 '현재 월 차이'로 쓰지 않는다.
    """
    by = {r["month"]: r for r in rows}
    base, target = claim["baseMonth"], claim.get("targetMonth")
    settles = claim["claimType"] in SETTLES
    check_month = late["month"] if late else target
    used = [m for m in dict.fromkeys([base, target, check_month]) if m]
    if settles:
        row = by.get(check_month)
        out = {"kind": "TARGET_MONTH_DIFF", "label": "정상화 검증(확인 월 차이)", "month": check_month, "usedMonths": used}
        if not row or row["state"] == "UNCONFIRMED":
            return {**out, "state": "WAITING", "valueWon": None}
        if row["state"] != "CONFIRMED" or row.get("diff") is None:
            return {**out, "state": "NEED_BASIS", "valueWon": None}
        return {**out, "state": "VALUE", "valueWon": _jsonable(row["diff"])}
    out = {"kind": "REMAINING_CUMULATIVE", "label": "남은 누계 차이", "usedMonths": used}
    reached = [r for r in rows if r["state"] == "CONFIRMED" and (not check_month or r["month"] <= check_month)]
    month = reached[-1]["month"] if reached else None
    target_row = by.get(target) if target else None
    check_row = by.get(check_month)
    if check_month and (not check_row or check_row["state"] != "CONFIRMED"):
        waiting = check_row["state"] == "UNCONFIRMED" if check_row else status == "WAITING"
        state = "WAITING" if waiting else "NEED_BASIS"
        return {**out, "state": state, "month": check_month, "valueWon": None}
    if balance.get("remainingGapWon") is not None:
        return {**out, "state": "VALUE", "month": month, "valueWon": balance["remainingGapWon"]}
    if target_row and target_row["state"] == "UNCONFIRMED":
        return {**out, "state": "WAITING", "month": month, "valueWon": None}
    return {**out, "state": "NEED_BASIS", "month": month, "valueWon": None}


def update_target(track: dict, followups: list[dict], claims: dict[int, dict]) -> None:
    """동일 건으로 검증된 후속 회신의 새 예정 월만 기존 약속에 반영한다.

    Args: track 수정할 현재 실행의 추적 사본, followups 이번 조회의 비교 결과, claims 현재 원문 검증을 통과한 주장.
    Returns: 없음. originClaim·claim·targetMonthChanges를 추적 사본에 유지한다.
    Raises: KeyError: 내부 추적 계약에 claim이 없는 경우.
    Side Effects: 메모리의 track만 수정한다. 최초 약속·이전 변경 이력을 덮어쓰지 않는다.
    """
    track.setdefault("originClaim", deepcopy(track["claim"]))
    changes = track.setdefault("targetMonthChanges", [])
    seen = {c.get("explanationId") for c in changes}
    for followup in sorted(followups, key=lambda f: (f.get("month") or "", f["explanationId"])):
        fact = claims.get(followup["explanationId"])
        if followup.get("result") != "same" or not followup.get("verified") or not fact \
                or fact.get("claimType") != track["claim"]["claimType"] or fact.get("issues") \
                or fact.get("comparedTo") == "PREVIOUS" \
                or not fact.get("targetMonth") or followup["explanationId"] in seen:
            continue
        if fact["baseMonth"] <= track["originClaim"]["baseMonth"]:
            continue
        if changes and fact["baseMonth"] < max(c["sourceMonth"] for c in changes):
            continue
        previous = track["claim"]["targetMonth"]
        if fact["targetMonth"] != previous:
            changes.append({"explanationId": followup["explanationId"], "sourceMonth": fact["baseMonth"],
                            "previousTargetMonth": previous, "targetMonth": fact["targetMonth"], "quote": fact["quote"]})
            track["claim"]["targetMonth"] = fact["targetMonth"]


# ---------------------------------------------------------------- 실행
@dataclass
class Ai:
    """AI 호출 묶음(테스트에서 바꿔 끼운다). extract(items)->{id: raw}, embed(texts)->(model, vectors), compare(pairs)->results, explain(facts, evidences)->dict"""
    extract: object
    embed: object
    compare: object
    explain: object


def _candidates(explanations: list[dict]) -> list[dict]:
    """실적을 설명하는 시점 표현이 있는 회신만 추출 후보로 선택한다.

    Args: explanations 고정 마스터에 연결된 회신.
    Returns: ACTUAL에 해당하는 시점 표현이 있는 회신.
    Raises: 없음.
    Side Effects: 없음.
    """
    return [e for e in explanations if e.get("scenario") == "ACTUAL" and e.get("text") and _CANDIDATE.search(e["text"])]


def run(master_id: int, cache: dict, open_tracks: list[dict], store: TrackStore, ai: Ai) -> dict:
    """고정 마스터의 현재 주장과 기존 추적을 연결해 수치·약속 변경·근거 이력을 반환한다.

    Args: master_id 실행 기준, cache 원문 해시별 추출·임베딩, open_tracks 이전 추적, store 읽기 계약, ai 모델 호출 계약.
    Returns: 소명 가공 캐시와 추적 결과. 저장은 백엔드가 담당하며 추가 필드는 이전 JSON과 호환된다.
    Raises: MasterNotFoundError: 마스터 부재. ValueError: 추출 ID 계약 불일치. DB·필수 모델 호출 오류는 호출자에게 전달한다.
    Side Effects: 읽기 조회와 모델 호출만 한다. 입력 추적·캐시·업무 DB는 변경하지 않는다.
    """
    master = store.master(master_id)
    if not master:
        raise MasterNotFoundError(f"master 없음: {master_id}")
    thr = store.threshold(master_id)
    exps = store.explanations(master_id)
    by_id = {e["id"]: e for e in exps}
    cand = _candidates(exps)
    facts_out: dict[str, dict] = {}

    # 1) 추출(캐시 재사용: 원문 해시·가공 버전이 같으면 다시 부르지 않는다)
    def reusable(e):
        c = cache.get(str(e["id"])) or {}
        return c.get("sha") == text_sha(e["text"]) and c.get("version") == EXTRACT_VERSION and c.get("fact") is not None
    need = [e for e in cand if not reusable(e)]
    claims: dict[int, dict] = {}
    for e in cand:
        c = cache.get(str(e["id"]))
        if c and e not in need:
            # 같은 버전 캐시라도 명시 비교 근거는 현재 원문으로 다시 검증하며 이전 캐시 객체는 변경하지 않는다.
            raw_cached = {**deepcopy(c["fact"]), "gapBasis": e.get("gapBasis")}
            fact = default_target({**raw_cached, **comparison_evidence(raw_cached, e["text"])})
            claims[e["id"]] = fact
            if fact != c["fact"]:
                facts_out[str(e["id"])] = {"sha": text_sha(e["text"]), "version": EXTRACT_VERSION, "fact": fact}
    for i in range(0, len(need), 20):
        batch = need[i:i + 20]
        raw = ai.extract([{"id": str(e["id"]), "text": e["text"], "month": e["month"]} for e in batch])
        if not isinstance(raw, dict) or set(raw) != {str(e["id"]) for e in batch} or not all(isinstance(value, dict) for value in raw.values()):
            raise ValueError("추출 결과의 소명 ID가 입력과 일치하지 않습니다.")
        for e in batch:
            fact = validate_claim(raw[str(e["id"])], e)
            claims[e["id"]] = fact
            facts_out[str(e["id"])] = {"sha": text_sha(e["text"]), "version": EXTRACT_VERSION, "fact": fact}

    # 2) 임베딩(후보와 이전 추적 건 원문). 캐시에 같은 해시·모델이 있으면 재사용
    emb: dict[int, list[float]] = {}
    want = list({e["id"]: e for e in cand}.values())
    todo = []
    for e in want:
        c = cache.get(str(e["id"])) or {}
        if c.get("embedding") and c.get("sha") == text_sha(e["text"]):
            emb[e["id"]] = c["embedding"]
        else:
            todo.append(e)
    for t in open_tracks:
        if t.get("originEmbedding"):
            emb.setdefault(t["originExplanationId"], t["originEmbedding"])
    model = None
    if todo:
        model, vecs = ai.embed([e["text"] for e in todo])
        for e, v in zip(todo, vecs):
            emb[e["id"]] = v
            facts_out.setdefault(str(e["id"]), {"sha": text_sha(e["text"]), "version": EXTRACT_VERSION, "fact": claims.get(e["id"])})
            facts_out[str(e["id"])].update(embedding=v, model=model)

    # 새 주장 → 추적 건(같은 조직·항목·같은 원문은 한 건으로 묶는다. 시작은 가장 이른 기준 월)
    tracks: dict[str, dict] = {}
    for t in open_tracks:
        carried = {**deepcopy(t), "evidenceIds": list(t.get("evidenceIds") or [t["originExplanationId"]]), "carried": True}
        # 이전 가공 버전의 근거 없는 PLAN 또는 놓친 명시 기준을 원 소명으로 재검증한다.
        carried["claim"].update(comparison_evidence(carried["claim"], carried.get("originText") or ""))
        tracks[t["trackKey"]] = carried
    used_as_followup: set[int] = set()
    new_groups: dict[tuple, list[dict]] = {}
    for eid, fact in claims.items():
        if fact.get("claimType") in TRACKED and fact.get("targetMonth"):
            e = by_id[eid]
            new_groups.setdefault((e["orgId"], e["reportItemId"], text_sha(e["text"].split(". ", 1)[-1])), []).append(e)

    # 이전 건의 후속 회신 찾기: 같은 조직·항목 → 코사인 Top-K → compare 로 같은 건 확인
    def followups(track: dict) -> list[dict]:
        """같은 조직·항목의 이후 실적 회신을 검색하고 원문 비교 결과를 유지한다.

        Args: track 기존 약속·누적 근거를 가진 현재 추적 사본.
        Returns: 원문 인용·월·검증 상태를 가진 후속 후보 목록.
        Raises: 필수 비교 모델 호출 오류를 전달한다.
        Side Effects: 모델 비교 호출만 수행하며 입력 자료는 수정하지 않는다.
        """
        pool = [e for e in exps if e["orgId"] == track["orgId"] and e["reportItemId"] == track["reportItemId"]
                and e.get("scenario") == "ACTUAL" and e["month"] > track["claim"]["baseMonth"]
                and e["id"] != track["originExplanationId"] and e["id"] not in track["evidenceIds"]]
        origin_vec = emb.get(track["originExplanationId"])
        scored = sorted(({"e": e, "sim": cosine(origin_vec, emb.get(e["id"]))} for e in pool),
                        key=lambda x: (x["sim"] is None, -(x["sim"] or 0)))[:TOP_K]
        if not scored:
            return []
        prior = [f for f in track.get("followups", []) if f.get("result") == "same" and f.get("verified")]
        prior_rows = {e["id"]: e for e in exps}
        missing_ids = sorted({f["explanationId"] for f in prior if f["explanationId"] not in prior_rows})
        loader = getattr(store, "followup_explanations", None)
        if missing_ids and callable(loader):
            prior_rows.update({e["id"]: e for e in loader(master_id, missing_ids)})
        continuity = []
        for previous in prior:
            source = prior_rows.get(previous["explanationId"])
            quote = previous.get("quote")
            if source and source.get("orgId") == track["orgId"] and source.get("reportItemId") == track["reportItemId"] \
                    and source.get("scenario") == "ACTUAL" and isinstance(quote, str) and quote and quote in source.get("text", "") \
                    and source.get("month") == previous.get("month") and source["month"] > track["claim"]["baseMonth"]:
                continuity.append({"id": str(source["id"]), "month": source["month"], "text": quote})
        res = ai.compare([{"a": {"id": str(track["originExplanationId"]), "text": track["originText"]},
                           "b": {"id": str(s["e"]["id"]), "text": s["e"]["text"]},
                           "continuityEvidence": sorted([e for e in continuity if e["month"] < s["e"]["month"]], key=lambda e: (e["month"], e["id"]))}
                          for s in scored])
        out = []
        for s, r in zip(scored, res):
            out.append({"explanationId": s["e"]["id"], "similarity": s["sim"], "result": r.get("result"), "verified": r.get("verified"),
                        "modelResult": r.get("modelResult"), "validationChanged": r.get("validationChanged"),
                        "quote": r.get("quoteB") or None, "quoteA": r.get("quoteA") or None,
                        "commonCause": r.get("commonCause") or "", "reason": r.get("reason") or "",
                        "missingInfo": r.get("missingInfo") or "", "issues": r.get("issues") or [],
                        "continuityCitations": r.get("continuityCitations") or [],
                        "month": s["e"]["month"], "orgName": s["e"]["orgName"], "reviewItemId": s["e"]["reviewItemId"]})
        return out

    for key, group in new_groups.items():
        group.sort(key=lambda e: e["month"])
        origin = group[0]
        tk = f"claim:{origin['id']}"
        if tk in tracks:
            continue
        # 이미 추적 중인 건의 후속 회신이면 새 건으로 만들지 않는다(같은 조직·항목·같은 사유 원문)
        # 같은 문장이라도 앞 약속의 대상 월이 지난 뒤(예: 해마다 반복되는 봄 캠페인)에 다시 나온 소명은 새 약속이다.
        dup = next((t for t in tracks.values() if t["orgId"] == origin["orgId"] and t["reportItemId"] == origin["reportItemId"]
                    and text_sha(t["originText"].split(". ", 1)[-1]) == key[2]
                    and origin["month"] <= t["claim"]["targetMonth"]), None)
        if dup:
            dup["evidenceIds"] += [e["id"] for e in group if e["id"] not in dup["evidenceIds"]]
            continue
        tracks[tk] = {"trackKey": tk, "originExplanationId": origin["id"], "originText": origin["text"], "originMasterId": master_id,
                      "orgId": origin["orgId"], "orgName": origin["orgName"], "reportItemId": origin["reportItemId"], "item": origin["item"],
                      "itemPath": origin["itemPath"], "originReviewItemId": origin["reviewItemId"], "claim": claims[origin["id"]],
                      "evidenceIds": [e["id"] for e in group], "carried": False}

    # 이어 확인할 건의 후보(같은 조직·항목) 임베딩을 한 번에 만든다(캐시에 있으면 재사용). 코사인은 후보 순서에만 쓴다.
    pool_ids = {e["id"] for t in tracks.values() if t["carried"] for e in exps
                if e["orgId"] == t["orgId"] and e["reportItemId"] == t["reportItemId"]} | {t["originExplanationId"] for t in tracks.values() if t["carried"]}
    missing = []
    for i in pool_ids:
        if i in emb:
            continue
        c = cache.get(str(i)) or {}
        e = by_id.get(i)
        text = e["text"] if e else next((t["originText"] for t in tracks.values() if t["originExplanationId"] == i), None)
        if c.get("embedding") and text and c.get("sha") == text_sha(text):
            emb[i] = c["embedding"]
        elif text:
            missing.append((i, text))
    if missing:
        model, vecs = ai.embed([x[1] for x in missing])
        for (i, text), v in zip(missing, vecs):
            emb[i] = v
            facts_out.setdefault(str(i), {"sha": text_sha(text), "version": EXTRACT_VERSION, "fact": claims.get(i)})
            facts_out[str(i)].update(embedding=v, model=model)

    fresh_by_key = {tk: (followups(t) if t["carried"] else []) for tk, t in tracks.items()}
    absorbed = absorb_chains(tracks, fresh_by_key)                  # 앞선 추적이 후속으로 검증한 소명에서 시작한 추적은 그 추적에 합친다(후속 근거·바뀐 약속까지 함께)
    results = []
    for tk, t in tracks.items():
        if tk in absorbed or (not t["carried"] and t["originExplanationId"] in used_as_followup):
            continue
        fresh = fresh_by_key[tk]
        update_target(t, fresh, claims)
        claim = t["claim"]
        fol_by_id = {f["explanationId"]: f for f in t.get("followups", [])}
        fol_by_id.update({f["explanationId"]: f for f in fresh})
        fol = list(fol_by_id.values())
        same = [f for f in fol if f["result"] == "same" and f["verified"]]
        used_as_followup.update(f["explanationId"] for f in same)
        end = max(claim["targetMonth"], _ym(master["year"], master["month"]))
        months = _months(claim["baseMonth"], end)
        rows = month_rows(store, master, t["orgId"], t["reportItemId"], months, thr)
        target_same = any(f.get("month") == claim["targetMonth"] for f in same)
        status, why = judge_numbers(claim, rows, target_same, thr)
        balance = progress_balance(claim, rows, bool(same), target_same)
        first_status, first_why = status, why
        late = late_resolution(claim, rows, same, thr, status)
        if late:                                                   # 예정월 결과(first*)는 그대로 두고, 실제 확인 월과 함께 늦은 완료로 표시한다
            status, why = late["status"], late["reason"]
        current_row = next((r for r in rows if r["month"] == _ym(master["year"], master["month"])), None)
        origin_row = next((r for r in rows if r["month"] == claim["baseMonth"]), None)
        current_offset = current_row and origin_row and current_row["state"] == origin_row["state"] == "CONFIRMED" \
            and current_row["diff"] != 0 and (current_row["diff"] > 0) != (origin_row["diff"] > 0)
        if status == "WAITING" and current_offset and balance["progress"] == "PARTIAL" and any(
                f["result"] == "same" and f["verified"] and f["month"] == _ym(master["year"], master["month"]) for f in fresh):
            status = "PARTIAL"
            why = f"같은 건의 후속 회신과 누계 차이 감소를 확인했지만, 새 대상 월({claim['targetMonth']})은 아직 확정되지 않았어요."
        confirmed = [r for r in rows if r["state"] == "CONFIRMED"]
        base_row = next((r for r in rows if r["month"] == claim["baseMonth"]), None)
        impact = base_row["diff"] if base_row and base_row["state"] == "CONFIRMED" else None   # 전사 영향은 확정 실적 차이만(추정은 표에서 참고로만)
        ev_ids = t["evidenceIds"] + [f["explanationId"] for f in same if f["explanationId"] not in t["evidenceIds"]]
        evid = [{"id": str(i), "org": t["orgName"], "month": (by_id.get(i) or {}).get("month") or claim["baseMonth"],
                 "quote": (by_id.get(i) or {}).get("text") or (t["originText"] if i == t["originExplanationId"] else None)} for i in ev_ids]
        verification = verification_view(claim, rows, status, balance, late)
        facts = {"주장": claim["claimType"], "기준월": claim["baseMonth"], "대상월": claim["targetMonth"], "상태": status, "판정": why,
                 "계산범위": balance["scopeNote"], "남은계획차이": balance["remainingGapWon"],
                 "월별": [{"월": r["month"], "상태": r["state"], "차이": str(r["diff"]) if r.get("diff") is not None else None,
                          "누계": str(r["cumulative"]) if r.get("cumulative") is not None else None} for r in rows]}
        try:
            ex = ai.explain(facts, [e for e in evid if e.get("quote")])
        except Exception:  # noqa: BLE001 - 설명 실패는 코드 문장으로 대신한다
            ex = None
        code_text = f"{t['orgName']} {t['item']} {claim['baseMonth']} 소명: “{claim.get('quote') or ''}”. {why}"
        explanation = ex["explanation"] if ex and ex.get("source") == "ai" else code_text
        draft = (ex or {}).get("questionDraft") or f"“{claim.get('quote') or ''}”라고 적어 주셨어요. {claim['targetMonth']} 반영 상황을 알려 주세요."
        results.append({
            "trackKey": tk, "status": status, "statusReason": why, "orgId": t["orgId"], "orgName": t["orgName"],
            "reportItemId": t["reportItemId"], "item": t["item"], "itemPath": t["itemPath"],
            "originExplanationId": t["originExplanationId"], "originReviewItemId": t.get("originReviewItemId"),
            "originMasterId": t.get("originMasterId"), "originText": t["originText"], "claim": claim,
            "originClaim": t["originClaim"], "targetMonthChanges": t["targetMonthChanges"], "balance": balance,
            "evidenceIds": ev_ids, "followups": fol, "months": [_jsonable(r) for r in rows],
            "cumulative": _jsonable(confirmed[-1]["cumulative"]) if confirmed else None,
            "impactWon": _jsonable(impact), "firstMonth": months[0], "lastMonth": months[-1],
            "versions": [{"month": r["month"], "masterId": r["masterId"], "seq": r["masterSeq"]} for r in rows if r["masterId"]],
            "verification": verification,
            "firstTargetResult": {"month": claim["targetMonth"], "status": first_status, "reason": first_why} if status != "WAITING" else None,
            "confirmedMonth": late["month"] if late else (claim["targetMonth"] if status in ("REFLECTED", "NORMALIZED") else None),
            "explanation": explanation, "explanationSource": "ai" if ex and ex.get("source") == "ai" else "rule", "questionDraft": draft,
        })
    results = drop_absorbed(results)
    return {"masterId": master_id, "month": _ym(master["year"], master["month"]), "candidates": len(cand), "explanations": len(exps),
            "facts": facts_out, "embeddingModel": model, "tracks": results,
            "inputSha256": hashlib.sha256(json.dumps({"m": master_id, "e": sorted((e["id"], text_sha(e["text"])) for e in exps),
                                                      "o": sorted(t["trackKey"] for t in open_tracks)}).encode()).hexdigest()}


def absorb_chains(tracks: dict, fresh_by_key: dict) -> set:
    """같은 이야기를 두 건으로 보이지 않게 하되, 뒤 건이 가진 최신 후속 근거를 잃지 않는다.

    더 이른 추적 o 가 뒤 추적 r 의 시작 소명을 같은 건(검증됨)으로 이미 연결했다면 r 은 o 의 이어진 이야기다. r 이 가진 후속 회신(이전 실행에서 이어받은 것과 이번에 찾은 것)과 근거 ID 를
    o 에 합쳐서(o 의 후속 목록 fresh_by_key[o] 에 추가) 나중에 o 의 약속 변경·상태 판정에 쓰이게 한다. 예: A 가 B 를 참조하고 B 가 새로운 C 를 참조하면 C 도 A 의 근거가 된다.
    Args: tracks 추적 키 → 추적(orgId·reportItemId·claim.baseMonth·originExplanationId·evidenceIds·followups), fresh_by_key 이번 실행에서 찾은 후속(키별 리스트, 제자리에서 늘어난다).
    Returns: o 에 합쳐져 따로 판정하지 않을 추적 키 집합. Side Effects: fresh_by_key 와 합친 대상 추적의 evidenceIds 를 바꾼다.
    """
    def same_ids(tr: dict, fresh: list) -> set:
        return {f["explanationId"] for f in list(tr.get("followups") or []) + list(fresh) if f.get("result") == "same" and f.get("verified")}

    order = sorted(tracks, key=lambda k: (tracks[k]["claim"]["baseMonth"], k))
    absorbed: set = set()
    for tk in order:
        r = tracks[tk]
        for ok in order:
            o = tracks[ok]
            if ok == tk or ok in absorbed or (o["orgId"], o["reportItemId"]) != (r["orgId"], r["reportItemId"]) or not o["claim"]["baseMonth"] < r["claim"]["baseMonth"]:
                continue
            if r["originExplanationId"] not in set(o.get("evidenceIds") or []) | same_ids(o, fresh_by_key[ok]):
                continue
            have = {f["explanationId"] for f in list(o.get("followups") or []) + fresh_by_key[ok]}
            for f in list(r.get("followups") or []) + fresh_by_key[tk]:
                if f["explanationId"] not in have:
                    have.add(f["explanationId"])
                    fresh_by_key[ok].append(f)
            o["evidenceIds"] = list(dict.fromkeys(list(o.get("evidenceIds") or [o["originExplanationId"]]) + list(r.get("evidenceIds") or [r["originExplanationId"]])))
            absorbed.add(tk)
            break
    return absorbed


def drop_absorbed(results: list[dict]) -> list[dict]:
    """같은 이야기를 두 건으로 보이지 않게 한다: 이미 더 이른 추적이 '같은 건 후속 회신'으로 검증해 근거에 넣은 소명에서 시작한 추적은 뺀다.

    Args: results 이번 실행의 추적 결과. Returns: 흡수된 건을 뺀 목록(순서 유지).
    Raises: 없음. Side Effects: 없음; 근거는 이미 앞선 건의 evidenceIds 에 들어 있어 잃는 정보가 없다.
    예: 5월 '20억 6월 이연' 건이 7월 '남은 13억 8월 일정' 회신을 후속으로 확인했다면, 7월 회신으로 따로 시작된 건은 중복이다.
    """
    def key(r):
        return r["orgId"], r["reportItemId"]
    out = []
    for r in results:
        absorbed = any(o is not r and key(o) == key(r) and o["claim"]["baseMonth"] < r["claim"]["baseMonth"]
                       and r["originExplanationId"] in (o.get("evidenceIds") or []) for o in results)
        if not absorbed:
            out.append(r)
    return out


def _jsonable(v):
    if isinstance(v, Decimal):
        return str(v.quantize(Decimal(1))) if v == v.to_integral_value() else str(v)
    if isinstance(v, dict):
        return {k: _jsonable(x) for k, x in v.items()}
    return v


# ---------------------------------------------------------------- PostgreSQL 조회 계약(읽기 전용, 버전 고정)
class PgTrackStore:
    """master_source 에 묶인 제출본에서 금액을 읽는다(report.fact 의 'master-YYYY-MM' 은 최신본만 가리키므로 쓰지 않는다)."""

    def __init__(self, con: Any, knowledge_at: datetime | None = None) -> None:
        """읽기 연결과 이번 실행에서 알 수 있는 자료의 마감 시각을 고정한다.

        Args: con 읽기 전용 연결, knowledge_at 백엔드 실행 시작 UTC시각 또는 None.
        Returns: 없음. Raises: 없음. Side Effects: 메모리만 저장하며 DB 쓰기 없음.
        """
        # chat.db.Conn의 자리표시 변환을 거치지 않고 psycopg(%s)로 바로 부른다.
        self.con = getattr(con, "raw", con)
        self.knowledge_at = knowledge_at if knowledge_at is not None else datetime.now(timezone.utc)

    def _one(self, sql, params):
        return self.con.execute(sql, params).fetchone()

    def master(self, master_id):
        r = self._one("""SELECT mv.id, mv.seq, mv.request_id, p.year, r.month FROM public.master_version mv
                           JOIN public.submission_request r ON r.id = mv.request_id JOIN public.annual_plan p ON p.id = r.annual_plan_id
                          WHERE mv.id = %s""", (master_id,))
        return {"id": r[0], "seq": r[1], "requestId": r[2], "year": r[3], "month": r[4]} if r else None

    def explanations(self, master_id):
        """고정 제출본의 실적 소명 중 최신 회차가 수락된 원문만 반환한다.

        Args: master_id 고정 마스터 ID.
        Returns: 조직·항목·회차가 연결된 최신 수락 실적 소명 목록.
        Raises: DB 조회 오류를 전달한다.
        Side Effects: SELECT만 실행한다. 최신 회차가 미수락이면 과거 수락 회차로 대체하지 않는다.
        """
        rows = self.con.execute("""
            SELECT DISTINCT ON (ri.id) re.id, re.answer, ri.id, ri.report_item_id, ri.year, ri.month, ri.scenario, s.organization_id, o.name,
                   coalesce(p.item, it.name), concat_ws(' › ', p.cat1, nullif(p.cat2, ''), p.item), k.name, re.verdict,
                   (SELECT g.basis FROM report.explanation xe JOIN report.gap g ON g.gap_id = xe.gap_id
                      WHERE xe.review_item_id = ri.id AND g.basis = 'PLAN' LIMIT 1) AS gap_basis
              FROM public.master_source ms
              JOIN public.submission s ON s.id = ms.submission_id
              JOIN public.organization o ON o.id = s.organization_id
              JOIN public.review_item ri ON ri.submission_id = s.id AND ri.active AND ri.scenario = 'ACTUAL'
              JOIN public.report_item it ON it.id = ri.report_item_id
              LEFT JOIN report.report_item_path p ON p.leaf_id = ri.report_item_id
              JOIN public.review_explanation re ON re.review_item_id = ri.id
              LEFT JOIN public.explanation_classification ec ON ec.review_explanation_id = re.id
              LEFT JOIN public.explanation_category k ON k.id = ec.category_id
             WHERE ms.master_id = %s
             ORDER BY ri.id, re.round DESC""", (master_id,)).fetchall()
        return [{"id": r[0], "text": r[1] or "", "reviewItemId": r[2], "reportItemId": r[3], "month": _ym(r[4], r[5]), "scenario": r[6],
                 "orgId": r[7], "orgName": r[8], "item": r[9], "itemPath": r[10], "category": r[11], "gapBasis": r[13]}
                for r in rows if r[1] and r[12] == "ACCEPTED"] if rows else []

    def followup_explanations(self, master_id: int, explanation_ids: list[int]) -> list[dict]:
        """이미 같은 건으로 검증한 중간 회신의 실제 승인 원문을 재확인한다.

        Args: master_id 실행 기준, explanation_ids 이전 same 근거의 소명 ID.
        Returns: 승인·수락·업무기간·지식 기준을 충족한 실적 원문과 조직·항목·월.
        Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. 모델이 생성한 원문이나 미래 확정본을 사용하지 않는다.
        """
        if not explanation_ids:
            return []
        rows = self.con.execute("""WITH basis AS (
                SELECT p.year,r.month,m.seq FROM public.master_version m
                JOIN public.submission_request r ON r.id=m.request_id JOIN public.annual_plan p ON p.id=r.annual_plan_id WHERE m.id=%s
            ) SELECT re.id,re.answer,ri.id,ri.report_item_id,ri.year,ri.month,s.organization_id
            FROM public.review_explanation re JOIN public.review_item ri ON ri.id=re.review_item_id
            JOIN public.submission s ON s.id=ri.submission_id CROSS JOIN basis b
            WHERE re.id=ANY(%s) AND re.verdict='ACCEPTED' AND re.answer IS NOT NULL
              AND s.status='APPROVED' AND ri.scenario='ACTUAL' AND (ri.year,ri.month)<=(b.year,b.month)
              AND coalesce(re.reviewed_at,re.answered_at,re.requested_at,'-infinity'::timestamptz)<=%s
              AND EXISTS(SELECT 1 FROM public.master_source ms JOIN public.master_version m ON m.id=ms.master_id
                  JOIN public.submission_request r ON r.id=m.request_id JOIN public.annual_plan p ON p.id=r.annual_plan_id
                  WHERE ms.submission_id=s.id AND ms.organization_id=s.organization_id AND m.created_at<=%s
                    AND ((p.year,r.month)<(b.year,b.month) OR ((p.year,r.month)=(b.year,b.month) AND m.seq<=b.seq)))
            ORDER BY ri.year,ri.month,re.id""", (master_id, explanation_ids, self.knowledge_at, self.knowledge_at)).fetchall()
        return [{"id": r[0], "text": r[1], "reviewItemId": r[2], "reportItemId": r[3], "month": _ym(r[4], r[5]),
                 "orgId": r[6], "scenario": "ACTUAL"} for r in rows]

    def confirmed_master(self, year: int, month: int, as_of_master_id: int) -> dict | None:
        """후적재된 과거 연도도 읽되 미래 월·선택한 월의 이후 수정본은 배제한다.

        Args: year/month 대상 월, as_of_master_id 재무 기준본.
        Returns: 고정 지식 시각까지 존재한 최신 허용 마스터 또는 None.
        Raises: DB 조회 오류. Side Effects: SELECT만. 숫자 ID의 생성 순서를 업무 시간으로 해석하지 않는다.
        """
        r = self._one("""WITH basis AS (
                            SELECT bp.year,bq.month,bm.seq FROM public.master_version bm
                            JOIN public.submission_request bq ON bq.id=bm.request_id
                            JOIN public.annual_plan bp ON bp.id=bq.annual_plan_id WHERE bm.id=%s
                        ) SELECT mv.id,mv.seq FROM public.master_version mv
                          JOIN public.submission_request r ON r.id=mv.request_id
                          JOIN public.annual_plan p ON p.id=r.annual_plan_id CROSS JOIN basis b
                         WHERE r.type='MONTHLY_ACTUAL' AND p.year=%s AND r.month=%s
                           AND mv.created_at<=%s::timestamptz
                           AND ((p.year,r.month)<(b.year,b.month)
                                OR ((p.year,r.month)=(b.year,b.month) AND mv.seq<=b.seq))
                         ORDER BY mv.seq DESC,mv.id DESC LIMIT 1""", (as_of_master_id, year, month, self.knowledge_at))
        return {"id": r[0], "seq": r[1]} if r else None

    def amount(self, master_id, org_id, report_item_id, year, month, scenario):
        r = self._one("""SELECT count(DISTINCT fl.id), count(fv.id), sum(fv.amount) FROM public.master_source ms
                           JOIN public.financial_line fl ON fl.submission_id = ms.submission_id AND fl.report_item_id = %s
                           LEFT JOIN public.financial_value fv ON fv.line_id = fl.id AND fv.year = %s AND fv.month = %s AND fv.scenario = %s
                          WHERE ms.master_id = %s AND ms.organization_id = %s""", (report_item_id, year, month, scenario, master_id, org_id))
        if not r or not r[0]:
            return {"value": None, "reason": "항목 자료 없음"}
        if not r[1]:
            return {"value": None, "reason": "그 달 값 없음"}
        return {"value": Decimal(r[2])}

    def plan(self, master_id, org_id, report_item_id, year, month):
        """마스터 발행 때 고정한 조직 계획 제출본으로 월별 계획을 읽는다.

        Args: master_id 고정 마스터, org_id 조직, report_item_id 항목, year·month 계획 연월.
        Returns: 확정 계획 금액 또는 계획 원천·값이 없으면 None인 value.
        Raises: DB 조회 오류를 전달한다. plan_submission_id 마이그레이션이 필요하다.
        Side Effects: SELECT만 수행하며 현재 요청의 계획 포인터로 과거 기준을 대체하지 않는다.
        """
        r = self._one("""SELECT count(fv.id), sum(fv.amount) FROM public.master_source ms
                           JOIN public.financial_line fl ON fl.submission_id = ms.plan_submission_id AND fl.report_item_id = %s
                           LEFT JOIN public.financial_value fv ON fv.line_id = fl.id AND fv.year = %s AND fv.month = %s AND fv.scenario = 'PLAN'
                          WHERE ms.master_id = %s AND ms.organization_id = %s""", (report_item_id, year, month, master_id, org_id))
        return {"value": Decimal(r[1])} if r and r[0] else {"value": None}

    def threshold(self, master_id):
        r = self._one("""SELECT g.percent, g.amount, g.percent_enabled, g.amount_enabled FROM public.gap_threshold g
                          WHERE g.comparison = 'ACTUAL_VS_PLAN' AND g.applied_at <= (SELECT created_at FROM public.master_version WHERE id = %s)
                          ORDER BY g.id DESC LIMIT 1""", (master_id,)) or self._one(
            "SELECT percent, amount, percent_enabled, amount_enabled FROM public.gap_threshold WHERE comparison = 'ACTUAL_VS_PLAN' ORDER BY id DESC LIMIT 1", ())
        if not r:
            return {"percent": 5, "amount": 100000000, "percentEnabled": True, "amountEnabled": True}
        return {"percent": Decimal(r[0]), "amount": Decimal(r[1]), "percentEnabled": r[2], "amountEnabled": r[3]}
