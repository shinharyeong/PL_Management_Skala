"""해마다 같은 문장으로 반복되는 소명은 앞 약속의 대상 월이 지난 뒤에는 새 약속으로 추적한다. 합성 조회 계약만 쓴다."""
import unittest
from decimal import Decimal

from app.insight import tracking
from test_insight_tracking import E, FakeStore, exp

TEXT = "캠페인으로 광고비를 더 썼습니다. 다음 달에는 계획 수준으로 돌아갈 예정입니다."


def build() -> tuple[FakeStore, tracking.Ai]:
    months = {1: (2024, 3, 1), 2: (2024, 4, 1), 3: (2026, 3, 1)}
    values = {(1, "ACTUAL", "2024-03"): Decimal(130 * E), (2, "ACTUAL", "2024-04"): Decimal(120 * E), (3, "ACTUAL", "2026-03"): Decimal(130 * E)}
    plans = {"2024-03": Decimal(100 * E), "2024-04": Decimal(100 * E), "2026-03": Decimal(100 * E)}
    a, b = exp(11, "2024-03", "광고-2024-03-캠페인: " + TEXT), exp(33, "2026-03", "광고-2026-03-캠페인: " + TEXT)
    store = FakeStore(months, values, plans, {1: [a], 2: [a], 3: [b]})

    def extract(items):
        out = {}
        for it in items:
            y, m = map(int, it["month"].split("-"))
            out[it["id"]] = {"claimType": "NORMALIZE", "targetMonth": f"{y:04d}-{m + 1:02d}", "comparedTo": "PLAN", "direction": "계획보다 많음",
                             "quote": "다음 달에는 계획 수준으로 돌아갈 예정입니다.", "reason": "캠페인"}
        return out

    return store, tracking.Ai(extract=extract, embed=lambda t: ("synthetic", [[1.0, 0.0] for _ in t]),
                              compare=lambda pairs: [{"result": "different", "verified": True} for _ in pairs], explain=lambda f, e: {"source": "rule"})


class RepeatStoryTests(unittest.TestCase):
    def test_same_sentence_after_target_month_is_a_new_track(self) -> None:
        store, ai = build()
        cache, tracks = {}, []
        for mid in (1, 2, 3):
            r = tracking.run(mid, cache, tracks, store, ai)
            cache.update(r["facts"])
            tracks = r["tracks"]
        self.assertEqual(sorted(t["trackKey"] for t in tracks), ["claim:11", "claim:33"])

    def test_restatement_inside_the_promise_window_stays_one_track(self) -> None:
        store, ai = build()
        store.masters[3] = (2024, 4, 2)
        store.exps[3] = [exp(33, "2024-04", "광고-2024-04-캠페인: " + TEXT)]
        store.values[(3, "ACTUAL", "2024-04")] = Decimal(120 * E)
        cache, tracks = {}, []
        for mid in (1, 3):
            r = tracking.run(mid, cache, tracks, store, ai)
            cache.update(r["facts"])
            tracks = r["tracks"]
        self.assertEqual([t["trackKey"] for t in tracks], ["claim:11"])


if __name__ == "__main__":
    unittest.main()
