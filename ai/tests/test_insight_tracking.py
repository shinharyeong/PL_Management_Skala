"""소명 주장 추적(tracking.run) 검증. 실제 DB·AI 없이 격리된 가짜 조회 계약과 고정 AI 응답으로 상태 규칙을 확인한다."""
from decimal import Decimal

from app.insight import tracking

E = 100000000  # 1억


class FakeStore:
    """masters: {id: (year, month, seq)}. values[(master_id, 'ACTUAL'|'ESTIMATE', ym)] = Decimal | None(줄은 있는데 값 없음) | 'NOLINE'. plans[ym] = Decimal"""

    def __init__(self, masters, values, plans, explanations):
        self.masters, self.values, self.plans, self.exps = masters, values, plans, explanations

    def master(self, mid):
        y, m, seq = self.masters[mid]
        return {"id": mid, "seq": seq, "requestId": mid, "year": y, "month": m}

    def explanations(self, mid):
        return self.exps.get(mid, [])

    def confirmed_master(self, y, m, as_of):
        hits = [(seq, mid) for mid, (yy, mm, seq) in self.masters.items() if (yy, mm) == (y, m) and mid <= as_of]
        return {"id": max(hits)[1], "seq": max(hits)[0]} if hits else None

    def amount(self, mid, org, item, y, m, scen):
        v = self.values.get((mid, scen, f"{y:04d}-{m:02d}"), "NOLINE")
        if v == "NOLINE":
            return {"value": None, "reason": "항목 자료 없음"}
        return {"value": v}

    def plan(self, mid, org, item, y, m):
        return {"value": self.plans.get(f"{y:04d}-{m:02d}")}

    def threshold(self, mid):
        return {"percent": Decimal(5), "amount": Decimal(E), "percentEnabled": True, "amountEnabled": True}


def exp(i, month, text, item=41, org=8):
    return {"id": i, "text": text, "reviewItemId": 1000 + i, "reportItemId": item, "month": month, "scenario": "ACTUAL",
            "orgId": org, "orgName": "AI사업부", "item": "신사업", "itemPath": "매출 › 신사업", "category": None}


CLAIM = "9월 신사업 실적 계획 대비 -10%. 검수가 다음 달로 밀려 매출 인식이 늦어졌습니다."


def ai(same=True):
    def extract(items):
        out = {}
        for it in items:
            if "다음 달로 밀려" in it["text"]:
                y, m = map(int, it["month"].split("-"))
                out[it["id"]] = {"claimType": "DEFERRAL", "targetMonth": f"{y + (m == 12):04d}-{m % 12 + 1:02d}", "quote": "다음 달로 밀려",
                                 "reason": "검수 지연", "direction": "계획보다 적음", "comparedTo": "PLAN"}
            else:
                out[it["id"]] = {"claimType": "NONE"}
        return out
    calls = {"extract": 0, "compare": 0}

    def counted_extract(items):
        calls["extract"] += 1
        return extract(items)

    def compare(pairs):
        calls["compare"] += 1
        return [{"result": "same" if same else "different", "verified": True, "quoteB": "반영"} for _ in pairs]
    return tracking.Ai(extract=counted_extract, embed=lambda texts: ("m", [[1.0, 0.0]] * len(texts)), compare=compare,
                       explain=lambda f, e: {"explanation": "설명", "questionDraft": "질문", "source": "ai"}), calls


PLANS = {"2026-09": Decimal(100 * E), "2026-10": Decimal(100 * E), "2026-11": Decimal(100 * E)}


def test_대상_월_미확정이면_확인_대기():
    st = FakeStore({1: (2026, 9, 1)}, {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (1, "ESTIMATE", "2026-10"): Decimal(108 * E)}, PLANS,
                   {1: [exp(11, "2026-09", CLAIM)]})
    a, _ = ai()
    out = tracking.run(1, {}, [], st, a)
    t = out["tracks"][0]
    assert t["trackKey"] == "claim:11" and t["status"] == "WAITING"
    assert t["months"][1]["state"] == "UNCONFIRMED" and t["months"][1]["estimate"] == str(108 * E)   # 추정은 참고로만
    assert t["verification"]["state"] == "WAITING"
    assert t["verification"]["valueWon"] is None
    assert t["verification"]["month"] == "2026-10"
    # 이전 확정월의 참고 잔여는 balance에서 보존하며 대상월 검증값으로 표시하지 않는다.
    assert t["balance"]["remainingGapWon"] == str(10 * E)


def test_다음_마감에서_같은_건을_이어_확인하고_후속_회신을_연결한다():
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)},
                   {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(110 * E)}, PLANS,
                   {1: [exp(11, "2026-09", CLAIM)], 2: [exp(21, "2026-10", "10월 신사업 실적 +10%. 9월 검수분이 반영됐습니다.")]})
    a, _ = ai()
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    second = tracking.run(2, {}, [first], st, a)["tracks"]
    assert len(second) == 1 and second[0]["trackKey"] == "claim:11"          # 같은 추적 ID 유지
    assert second[0]["followups"][0]["explanationId"] == 21 and 21 in second[0]["evidenceIds"]
    assert second[0]["status"] == "REFLECTED" and second[0]["cumulative"] == "0"


def test_반대_방향만_보이고_후속_회신이_같은_건이_아니면_확인_필요():
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)},
                   {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(110 * E)}, PLANS,
                   {1: [exp(11, "2026-09", CLAIM)], 2: [exp(21, "2026-10", "10월 신사업 실적 +10%. 신규 계약이 늘었습니다.")]})
    a, _ = ai(same=False)
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    assert tracking.run(2, {}, [first], st, a)["tracks"][0]["status"] == "OPPOSITE_OBSERVED"


def test_Gap_기준_미만이어도_실제_차이를_보여_주고_반영_안됨으로_판정():
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)},
                   {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(99 * E)}, PLANS, {1: [exp(11, "2026-09", CLAIM)]})
    a, _ = ai()
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    t = tracking.run(2, {}, [first], st, a)["tracks"][0]
    oct_ = t["months"][1]
    assert oct_["diff"] == str(-1 * E) and oct_["belowThreshold"] is True     # Gap 행이 없어도 0 으로 보지 않는다
    assert t["status"] == "NOT_REFLECTED"


def test_확정_값_누락은_확인_필요():
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)}, {(1, "ACTUAL", "2026-09"): Decimal(90 * E)}, PLANS, {1: [exp(11, "2026-09", CLAIM)]})
    a, _ = ai()
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    t = tracking.run(2, {}, [first], st, a)["tracks"][0]
    assert t["status"] == "NEEDS_REVIEW" and t["months"][1]["state"] == "MISSING"


def test_v02_재확정이면_최신_버전_숫자로_다시_계산():
    vals = {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(100 * E), (3, "ACTUAL", "2026-10"): Decimal(110 * E)}
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1), 3: (2026, 10, 2)}, vals, PLANS, {1: [exp(11, "2026-09", CLAIM)]})
    a, _ = ai(same=False)
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    v1 = tracking.run(2, {}, [first], st, a)["tracks"][0]
    v2 = tracking.run(3, {}, [first], st, a)["tracks"][0]
    assert v1["versions"][-1] == {"month": "2026-10", "masterId": 2, "seq": 1} and v1["status"] == "NOT_REFLECTED"
    assert v2["versions"][-1] == {"month": "2026-10", "masterId": 3, "seq": 2} and v2["status"] == "OPPOSITE_OBSERVED"


def test_같은_입력_재실행은_같은_결과이고_캐시가_있으면_추출을_다시_부르지_않는다():
    st = FakeStore({1: (2026, 9, 1)}, {(1, "ACTUAL", "2026-09"): Decimal(90 * E)}, PLANS, {1: [exp(11, "2026-09", CLAIM)]})
    a, calls = ai()
    one = tracking.run(1, {}, [], st, a)
    cache = {k: v for k, v in one["facts"].items()}
    two = tracking.run(1, cache, [], st, a)
    assert calls["extract"] == 1 and two["facts"] == {}
    assert [t["trackKey"] for t in one["tracks"]] == [t["trackKey"] for t in two["tracks"]] and one["inputSha256"] == two["inputSha256"]


def test_주장이_없으면_0건으로_끝난다():
    st = FakeStore({1: (2026, 9, 1)}, {}, PLANS, {1: [exp(11, "2026-09", "9월 신사업 실적 계획 대비 +1%. 계획 범위 안입니다.")]})
    a, calls = ai()
    out = tracking.run(1, {}, [], st, a)
    assert out["tracks"] == [] and out["candidates"] == 0 and calls["extract"] == 0


def test_인용이_원문에_없으면_주장을_확정하지_않는다():
    fact = tracking.validate_claim({"claimType": "DEFERRAL", "targetMonth": "2026-10", "quote": "10월로 이월"}, {"text": "정산이 지연됐습니다.", "month": "2026-09"})
    assert fact["claimType"] == "NONE" and "인용이 원문에 없음" in fact["issues"]
    fact = tracking.validate_claim({"claimType": "DEFERRAL", "targetMonth": "2026-08", "quote": "지연"}, {"text": "정산이 지연됐습니다.", "month": "2026-09"})
    assert fact["targetMonth"] is None and fact["issues"]


def ai_typed(claim_type, target=None, same=True):
    """한 종류 주장만 돌려주는 고정 AI. target 이 None 이면 대상 월 없이 돌려준다."""
    def extract(items):
        return {it["id"]: {"claimType": claim_type, "targetMonth": target, "quote": "계획 대비", "reason": "사유",
                           "direction": "계획보다 적음", "comparedTo": "PLAN"} for it in items}
    a, calls = ai(same)
    return tracking.Ai(extract=extract, embed=a.embed, compare=a.compare, explain=a.explain), calls


ONE_OFF_TEXT = "9월 신사업 실적 계획 대비 -10%. 일회성 정산 차감 요인입니다."


def test_일회성_주장은_대상_월이_없어도_다음_달로_확인한다():
    fact = tracking.validate_claim({"claimType": "ONE_OFF", "quote": "일회성"}, {"text": ONE_OFF_TEXT, "month": "2026-12"})
    assert fact["targetMonth"] == "2027-01" and fact["targetSource"] == "NEXT_MONTH_DEFAULT" and fact["issues"] == []
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)},
                   {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(99 * E)}, PLANS, {1: [exp(11, "2026-09", ONE_OFF_TEXT)]})
    a, _ = ai_typed("ONE_OFF")
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    assert first["claim"]["targetMonth"] == "2026-10" and first["status"] == "WAITING"
    assert tracking.run(2, {}, [first], st, a)["tracks"][0]["status"] == "NORMALIZED"   # 다음 달 차이가 Gap 기준 안


def test_일회성인데_다음_달에도_차이가_남으면_정상화_안됨():
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)},
                   {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(90 * E)}, PLANS, {1: [exp(11, "2026-09", ONE_OFF_TEXT)]})
    a, _ = ai_typed("ONE_OFF")
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    assert tracking.run(2, {}, [first], st, a)["tracks"][0]["status"] == "NOT_NORMALIZED"


def test_예전_캐시의_일회성_주장도_다시_부르지_않고_추적한다():
    st = FakeStore({1: (2026, 9, 1)}, {(1, "ACTUAL", "2026-09"): Decimal(90 * E)}, PLANS, {1: [exp(11, "2026-09", ONE_OFF_TEXT)]})
    old = {"claimType": "ONE_OFF", "direction": "계획보다 적음", "comparedTo": "PLAN", "comparisonQuote": "계획 대비", "comparisonSource": "EXPLICIT_TEXT",
           "baseMonth": "2026-09", "targetMonth": None, "amountText": None, "reason": "정산", "quote": "일회성", "issues": [], "version": tracking.EXTRACT_VERSION}
    cache = {"11": {"sha": tracking.text_sha(ONE_OFF_TEXT), "version": tracking.EXTRACT_VERSION, "fact": old, "embedding": [1.0, 0.0]}}
    a, calls = ai_typed("NONE")
    out = tracking.run(1, cache, [], st, a)
    assert calls["extract"] == 0 and out["tracks"][0]["claim"]["targetMonth"] == "2026-10"


OFFSET_TEXT = "9월 신사업 실적 계획 대비 -10%. 10월에 만회해 상쇄될 예정입니다."


def test_상쇄_주장은_대상_월의_반대_방향과_후속_회신으로_반영을_확인한다():
    st = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1)},
                   {(1, "ACTUAL", "2026-09"): Decimal(90 * E), (2, "ACTUAL", "2026-10"): Decimal(110 * E)}, PLANS,
                   {1: [exp(11, "2026-09", OFFSET_TEXT)], 2: [exp(21, "2026-10", "10월 신사업 실적 계획 대비 +10%. 9월분이 만회됐습니다.")]})
    a, _ = ai_typed("OFFSET", "2026-10")
    first = tracking.run(1, {}, [], st, a)["tracks"][0]
    assert first["status"] == "WAITING"
    assert tracking.run(2, {}, [first], st, a)["tracks"][0]["status"] == "REFLECTED"


def test_상쇄_주장인데_대상_월을_모르면_추적하지_않는다():
    fact = tracking.validate_claim({"claimType": "OFFSET", "quote": "만회"}, {"text": OFFSET_TEXT, "month": "2026-09"})
    assert fact["targetMonth"] is None and "대상 월을 정할 수 없음" in fact["issues"]
