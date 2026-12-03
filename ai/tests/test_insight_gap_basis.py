"""원문이 '계획 대비'를 말하지 않아도 그 소명이 답한 계획 대비 Gap 을 기준으로 삼고,
완료 판정은 대상 월까지의 누계로만 본다(대상 월 뒤 새 Gap 과 섞지 않는다). 합성 조회 계약만 쓴다."""
import unittest
from decimal import Decimal

from app.insight import tracking
from test_insight_tracking import E, FakeStore, exp


def exp_g(i, month, text, basis="PLAN"):
    r = exp(i, month, text, item=41, org=8)
    r["gapBasis"] = basis
    return r


# OTT 정산: 5월 -20억(이연), 6월 +7억(일부), 8월 +13억(완료) → 5~8 누계 0. 9월 +12억은 다른 건.
TEXT5 = "OTT-05: OTT 결합 정산 20억원이 6월로 넘어가 5월에는 인식하지 않았습니다."
TEXT8 = "OTT-05: 남은 13억원을 8월에 반영해 정산을 마쳤습니다. 5~8월 누적 차이는 0원입니다."


def build():
    months = {5: (2026, 5, 1), 6: (2026, 6, 1), 7: (2026, 7, 1), 8: (2026, 8, 1), 9: (2026, 9, 1)}
    plans = {f"2026-{m:02d}": Decimal(100 * E) for m in range(5, 10)}
    values = {(5, "ACTUAL", "2026-05"): Decimal(80 * E), (6, "ACTUAL", "2026-06"): Decimal(107 * E),
              (7, "ACTUAL", "2026-07"): Decimal(100 * E), (8, "ACTUAL", "2026-08"): Decimal(113 * E),
              (9, "ACTUAL", "2026-09"): Decimal(112 * E)}
    e5, e8 = exp_g(51, "2026-05", TEXT5), exp_g(81, "2026-08", TEXT8)
    exps = {5: [e5], 6: [e5], 7: [e5], 8: [e5, e8], 9: [e5, e8]}

    def extract(items):
        out = {}
        for it in items:
            if it["id"] == "51":
                out[it["id"]] = {"claimType": "DEFERRAL", "targetMonth": "2026-08", "comparedTo": "불명",
                                 "direction": "불명", "quote": it["text"][:20], "reason": "정산 이연"}
            else:
                out[it["id"]] = {"claimType": "NONE"}   # 8월 완료 회신: 같은 건 확인용일 뿐 새 약속이 아니다
        return out

    def compare(pairs):   # 같은 OTT-05 스레드면 same
        return [{"result": "same" if "OTT-05" in p["a"]["text"] and "OTT-05" in p["b"]["text"] else "different",
                 "verified": True, "quoteA": p["a"]["text"], "quoteB": p["b"]["text"]} for p in pairs]

    return FakeStore(months, values, plans, exps), tracking.Ai(
        extract=extract, embed=lambda t: ("synthetic", [[1.0, 0.0] for _ in t]), compare=compare, explain=lambda f, e: {"source": "rule"})


class GapBasisTests(unittest.TestCase):
    def test_silent_text_uses_gap_plan_basis(self) -> None:
        store, ai = build()
        r = tracking.run(5, {}, [], store, ai)
        claim = r["tracks"][0]["claim"]
        self.assertEqual(claim["comparedTo"], "PLAN")
        self.assertEqual(claim["comparisonSource"], "GAP_BASIS")
        self.assertEqual(r["tracks"][0]["status"], "WAITING")   # 대상 월(8월) 아직

    def test_completion_at_target_ignores_later_unrelated_gap(self) -> None:
        store, ai = build()
        cache, tracks = {}, []
        for mid in (5, 6, 7, 8, 9):
            resp = tracking.run(mid, cache, tracks, store, ai)
            cache.update(resp["facts"])
            tracks = resp["tracks"]
        t = tracks[0]
        self.assertEqual(t["claim"]["targetMonth"], "2026-08")
        self.assertEqual(t["status"], "REFLECTED")              # 9월 +12억이 있어도 8월까지 누계 0 이면 완료
        self.assertEqual(t["balance"]["remainingGapWon"], "0")

    def test_previous_basis_stays_needs_review(self) -> None:
        store, ai = build()
        store.exps[5][0]["gapBasis"] = "PREVIOUS"
        r = tracking.run(5, {}, [], store, ai)
        self.assertEqual(r["tracks"][0]["claim"]["comparedTo"], "불명")


if __name__ == "__main__":
    unittest.main()
