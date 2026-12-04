"""분할 이연·목표 월 변경·과거 월 재확정을 합성 조회 계약으로 검증한다. DB·모델 호출은 없다."""
from copy import deepcopy
from decimal import Decimal
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from app.insight import tracking
from test_insight_tracking import E, FakeStore, exp


def scenario_fixture() -> tuple[FakeStore, tracking.Ai]:
    """조직·항목 전체 차이를 하나의 합성 정산 건으로 설명하는 다섯 마스터를 만든다.

    Args: 없음.
    Returns: 버전 고정 FakeStore와 소명 원문에 맞춘 모의 AI 호출 계약.
    Raises: 없음.
    Side Effects: 메모리만 사용한다. 실제 DB·파일·모델을 호출하지 않는다.
    """
    texts = {
        91: "OTT-2026-09-A. 9월 제휴상품 계획 100억원, 실적 82억원입니다. 정산 18억원이 10월로 이연됐습니다.",
        101: "OTT-2026-09-A. 10월 계획 100억원, 실적 106억원이며 같은 정산 6억원을 반영했습니다. 나머지 12억원은 12월에 반영 예정입니다.",
        111: "OTT-2026-09-A. 11월 계획과 실적은 100억원으로 추가 정산 반영이 없습니다. 남은 정산은 12월에 반영 예정입니다.",
        102: "OTT-2026-09-A. 10월 계획 100억원, 수정 실적 112억원으로 같은 정산의 누계 반영이 12억원입니다. 나머지 6억원은 12월에 반영 예정입니다.",
        121: "OTT-2026-09-A. 12월 계획 100억원, 실적 106억원입니다. 남은 정산 6억원을 반영해 정산이 완료됐습니다.",
    }
    records = {i: exp(i, month, texts[i]) for i, month in
               ((91, "2026-09"), (101, "2026-10"), (111, "2026-11"), (102, "2026-10"), (121, "2026-12"))}
    store = FakeStore({1: (2026, 9, 1), 2: (2026, 10, 1), 3: (2026, 11, 1), 4: (2026, 10, 2), 5: (2026, 12, 1)},
        {(1, "ACTUAL", "2026-09"): Decimal(82 * E), (2, "ACTUAL", "2026-10"): Decimal(106 * E),
         (3, "ACTUAL", "2026-11"): Decimal(100 * E), (4, "ACTUAL", "2026-10"): Decimal(112 * E),
         (5, "ACTUAL", "2026-12"): Decimal(106 * E)},
        {f"2026-{m:02d}": Decimal(100 * E) for m in range(9, 13)},
        {1: [records[91]], 2: [records[91], records[101]], 3: [records[91], records[101], records[111]],
         4: [records[91], records[102]], 5: [records[91], records[102], records[111], records[121]]})

    def extract(items: list[dict]) -> dict:
        """합성 원문의 명시 월에 대응하는 공급자 응답을 반환한다.

        Args: items 합성 소명.
        Returns: ID별 주장 응답.
        Raises: 없음.
        Side Effects: 없음.
        """
        result = {}
        for item in items:
            target = "2026-10" if item["id"] == "91" else "2026-12"
            result[item["id"]] = {"claimType": "DEFERRAL", "targetMonth": target,
                "comparedTo": "PLAN", "direction": "계획보다 적음", "quote": item["text"], "reason": "정산 이연"}
        return result

    def embed(texts: list[str]) -> tuple[str, list[list[float]]]:
        """원문 비교 후보 검색에 필요한 고정 모의 벡터를 제공한다.

        Args: texts 합성 원문들.
        Returns: 모의 모델 이름과 벡터.
        Raises: 없음.
        Side Effects: 없음.
        """
        return "synthetic", [[1.0, 0.0] for _ in texts]

    def compare(pairs: list[dict]) -> list[dict]:
        """같은 합성 정산 식별자가 명시된 원문만 동일 건으로 반환한다.

        Args: pairs 원문 비교 쌍.
        Returns: 같은 건 여부와 각 원문의 인용.
        Raises: 없음.
        Side Effects: 없음. 실제 모델 의미 검증의 정확도를 주장하지 않는다.
        """
        return [{"result": "same" if "OTT-2026-09-A" in p["a"]["text"] and "OTT-2026-09-A" in p["b"]["text"] else "different",
                 "verified": True, "quoteA": p["a"]["text"], "quoteB": p["b"]["text"]} for p in pairs]

    def explain(facts: dict, evidences: list[dict]) -> dict:
        """숫자 판정 시험에서 외부 설명 모델을 사용하지 않는다.

        Args: facts 코드 수치, evidences 원문 근거.
        Returns: 코드 기본 설명 사용 표시.
        Raises: 없음.
        Side Effects: 없음.
        """
        return {"source": "rule"}

    return store, tracking.Ai(extract=extract, embed=embed, compare=compare, explain=explain)


class ClaimTrackingScenarioTests(unittest.TestCase):
    """동일 약속의 분할 반영·변경·과거 버전 보존과 미검증 경계를 검사한다."""

    def test_partial_retarget_wait_reconfirm_and_finish_keep_one_track(self) -> None:
        """구월 이연부터 십이월 종료까지 동일 ID와 과거 회신을 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 상태·수치·근거·불변성 오류.
        Side Effects: 합성 계산만 메모리에서 실행한다.
        """
        store, ai = scenario_fixture()
        cache, tracks, snapshots = {}, [], []
        expected = [("WAITING", "1800000000"), ("PARTIAL", "1200000000"), ("WAITING", "1200000000"),
                    ("PARTIAL", "600000000"), ("REFLECTED", "0")]
        for mid, (status, remaining) in enumerate(expected, 1):
            before = deepcopy(tracks)
            response = tracking.run(mid, cache, tracks, store, ai)
            self.assertEqual(tracks, before)
            cache.update(response["facts"])
            tracks = response["tracks"]
            self.assertEqual(len(tracks), 1)
            self.assertEqual(tracks[0]["trackKey"], "claim:91")
            self.assertEqual(tracks[0]["status"], status)
            self.assertEqual(tracks[0]["balance"]["remainingGapWon"], remaining)
            self.assertFalse(tracks[0]["balance"]["transactionAmountVerified"])
            snapshots.append(deepcopy(tracks[0]))
        self.assertEqual(snapshots[1]["originClaim"]["targetMonth"], "2026-10")
        self.assertEqual(snapshots[1]["claim"]["targetMonth"], "2026-12")
        self.assertEqual(snapshots[1]["targetMonthChanges"][0]["explanationId"], 101)
        self.assertEqual(snapshots[2]["balance"]["progress"], "PARTIAL")
        self.assertEqual(snapshots[3]["versions"][1], {"month": "2026-10", "masterId": 4, "seq": 2})
        self.assertEqual(snapshots[1]["versions"][1], {"month": "2026-10", "masterId": 2, "seq": 1})
        november = next(row for row in snapshots[3]["months"] if row["month"] == "2026-11")
        self.assertEqual(november["state"], "UNCONFIRMED")
        self.assertIsNone(november["masterId"])
        self.assertTrue({91, 101, 111, 102, 121} <= set(tracks[0]["evidenceIds"]))
        self.assertEqual(tracks[0]["cumulative"], "0")

    def test_comparison_requires_original_evidence_and_recovers_explicit_plan_level(self) -> None:
        """명시 계획 수준은 읽고 비교 근거 없는 이연이나 위조 인용은 계획으로 추측하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 비교 기준·인용 불일치.
        Side Effects: 원문과 모델 대역 사전만 메모리에서 검사한다.
        """
        explicit = "집중호우 복구비가 일시 발생했고 8월부터 월 계획 수준으로 정상화될 예정입니다."
        recovered = tracking.comparison_evidence({"comparedTo": "불명"}, explicit)
        self.assertEqual(recovered["comparedTo"], "PLAN")
        self.assertEqual(recovered["comparisonQuote"], "계획 수준")
        self.assertIn(recovered["comparisonQuote"], explicit)
        unspecified = "OTT-2024-05-A: 정산 15억원이 6월로 이연됐습니다."
        self.assertEqual(tracking.comparison_evidence({"comparedTo": "PLAN", "comparisonQuote": "계획 대비"}, unspecified)["comparedTo"], "불명")
        ambiguous = "계획 대비와 이전 전망 대비 금액을 각각 확인합니다."
        self.assertEqual(tracking.comparison_evidence({"comparedTo": "PLAN"}, ambiguous)["comparedTo"], "불명")
        selected = tracking.comparison_evidence({"comparedTo": "PREVIOUS", "comparisonQuote": "이전 전망 대비"}, ambiguous)
        self.assertEqual(selected["comparedTo"], "PREVIOUS")
        self.assertEqual(selected["comparisonSource"], "VERIFIED_QUOTE")

    def test_explicit_plan_amount_comparison_preserves_units_and_rejects_ambiguous_basis(self) -> None:
        """계획 금액과 실적 금액 사이의 대비 표현만 인정하고 과거·추정·복합 기준은 임의 선택하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 명시 인용 또는 비교 기준 오류.
        Side Effects: 메모리 원문 검증만 실행한다.
        """
        for phrase in ("계획 100억원 대비 82억원", "계획 1,000만원 대비 820만원", "계획 100.5억 원 대비 82.25억 원"):
            text = "9월 매출은 " + phrase + "입니다. 정산은 10월로 넘어갑니다."
            checked = tracking.comparison_evidence({"comparedTo": "불명"}, text)
            self.assertEqual(checked["comparedTo"], "PLAN")
            self.assertEqual(checked["comparisonQuote"], phrase)
            self.assertIn(checked["comparisonQuote"], text)
        phrase = "계획 100억원 대비 82억원"
        for prefix in ("전년 ", "전년의  ", "추정 ", "이전 ", "지난해 ", "전망 "):
            text = prefix + phrase + "입니다. 정산은 10월 예정입니다."
            for raw in ({}, {"comparedTo": "PLAN", "comparisonQuote": phrase}):
                self.assertEqual(tracking.comparison_evidence(raw, text)["comparedTo"], "불명")
        for text in ("매출 100억원 대비 82억원입니다.", "계획 100개 대비 82개입니다.",
                     "계획 100억원과 추정 82억원을 제시합니다.",
                     "계획 100억원 대비 82억원이며 이전 전망 대비 감소했습니다."):
            self.assertEqual(tracking.comparison_evidence({}, text)["comparedTo"], "불명")

    def test_current_cache_and_carried_unknown_are_revalidated_from_explicit_source(self) -> None:
        """같은 버전의 불명 캐시·승계 주장을 원문으로 재검증하고 캐시 입력과 최초 주장 이력은 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 재검증·상태·원본 불변성 오류.
        Side Effects: 합성 조회·모델 대역만 실행하며 실제 모델이나 DB를 호출하지 않는다.
        """
        store, ai = scenario_fixture()
        text = "OTT-2026-09-A. 9월 매출은 계획 100억원 대비 82억원입니다. 정산 18억원이 10월로 이연됐습니다."
        for rows in store.exps.values():
            for row in rows:
                if row["id"] == 91:
                    row["text"] = text
        first = tracking.run(1, {}, [], store, ai)
        cache = deepcopy(first["facts"])
        cache["91"]["fact"].update(comparedTo="불명", comparisonQuote=None, comparisonSource="UNSPECIFIED")
        before = deepcopy(cache)
        extract = Mock(side_effect=AssertionError("현재 버전 재사용에 추출 모델을 호출하면 안 됩니다."))
        no_extract = tracking.Ai(extract=extract, embed=ai.embed, compare=ai.compare, explain=ai.explain)
        replay = tracking.run(1, cache, [], store, no_extract)
        extract.assert_not_called()
        self.assertEqual(cache, before)
        self.assertEqual(replay["tracks"][0]["status"], "WAITING")
        self.assertEqual(replay["facts"]["91"]["fact"]["comparisonQuote"], "계획 100억원 대비 82억원")
        carried = deepcopy(first["tracks"])
        carried[0]["claim"].update(comparedTo="불명", comparisonQuote=None, comparisonSource="UNSPECIFIED")
        carried[0]["originClaim"] = deepcopy(carried[0]["claim"])
        before_tracks = deepcopy(carried)
        final = tracking.run(5, cache, carried, store, ai)
        self.assertEqual(carried, before_tracks)
        original = next(track for track in final["tracks"] if track["originExplanationId"] == 91)
        self.assertEqual(original["claim"]["comparedTo"], "PLAN")
        self.assertEqual(original["originClaim"]["comparedTo"], "불명")
        self.assertEqual(original["status"], "REFLECTED")
        self.assertEqual(original["balance"]["remainingGapWon"], "0")

    def test_target_month_uncertainty_cannot_be_hidden_by_earlier_same_reply(self) -> None:
        """일부 반영 회신이 있어도 최종 반영 월의 동일 건 근거가 없으면 완료하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 거짓 완료 또는 불확실성 근거 소실.
        Side Effects: 합성 조회·모델 대역만 호출한다.
        """
        store, ai = scenario_fixture()
        original_compare = ai.compare

        def compare(pairs: list[dict]) -> list[dict]:
            """최종 반영 회신만 판단 보류하고 실제 이유를 반환한다. Args: pairs 원문 쌍. Returns: 모의 비교. Raises: 없음. Side Effects: 없음."""
            results = original_compare(pairs)
            for pair, result in zip(pairs, results):
                if pair["b"]["id"] == "121":
                    result.update(result="unsure", verified=True, commonCause="정산 건", reason="대상 계약 식별이 부족합니다.",
                                  missingInfo="최종 반영 명세의 계약 번호", issues=[])
            return results

        ai.compare = compare
        cache, tracks = {}, []
        for mid in range(1, 6):
            response = tracking.run(mid, cache, tracks, store, ai)
            cache.update(response["facts"])
            tracks = response["tracks"]
        origin = next(track for track in tracks if track["trackKey"] == "claim:91")
        self.assertEqual(origin["status"], "OPPOSITE_OBSERVED")
        self.assertEqual(origin["balance"]["remainingGapWon"], "0")
        self.assertEqual(origin["balance"]["progress"], "UNVERIFIED")
        final = next(row for row in origin["followups"] if row["explanationId"] == 121)
        self.assertEqual(final["reason"], "대상 계약 식별이 부족합니다.")
        self.assertEqual(final["missingInfo"], "최종 반영 명세의 계약 번호")
        self.assertEqual(final["commonCause"], "정산 건")
        self.assertTrue(final["quoteA"])

    def test_legacy_comparison_is_revalidated_without_overwriting_origin_history(self) -> None:
        """옛 추적의 계획 판단도 원문으로 재검증하고 최초 추출 이력은 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원문 없는 계획 강제 또는 입력 변경.
        Side Effects: 합성 메모리만 사용한다.
        """
        store, ai = scenario_fixture()
        first = tracking.run(1, {}, [], store, ai)["tracks"][0]
        first["originText"] = "OTT-2026-09-A. 정산 18억원이 10월로 이연됐습니다."
        first["claim"]["comparisonQuote"] = None
        before = deepcopy(first)
        result = tracking.run(2, {}, [first], store, ai)["tracks"][0]
        self.assertEqual(result["claim"]["comparedTo"], "불명")
        self.assertEqual(result["status"], "NEEDS_REVIEW")
        self.assertEqual(result["originClaim"], before["originClaim"])
        self.assertEqual(first, before)

    def test_old_cache_is_reextracted_and_missing_id_never_becomes_none(self) -> None:
        """엄격 ID 계약 이전 캐시는 다시 읽고 누락 결과를 NONE 주장으로 저장하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 캐시 우회 또는 누락 ID 수락.
        Side Effects: 합성 메모리와 모의 추출만 사용한다.
        """
        store, ai = scenario_fixture()
        first = tracking.run(1, {}, [], store, ai)
        cache = deepcopy(first["facts"])
        for entry in cache.values():
            entry["version"] = "track-extract/3"
        ai.extract = Mock(wraps=ai.extract)
        refreshed = tracking.run(1, cache, [], store, ai)
        ai.extract.assert_called_once()
        self.assertTrue(all(entry["version"] == "track-extract/5" for entry in refreshed["facts"].values()))
        ai.extract = Mock(return_value={})
        with self.assertRaisesRegex(ValueError, "소명 ID"):
            tracking.run(1, {}, [], store, ai)

    def test_older_id_future_month_is_never_read_as_confirmed(self) -> None:
        """이전 ID의 미래 월 실적은 월·연도 경계 모두 현재 마스터의 추정과 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미래 확정 실적 조회 또는 누계 혼입.
        Side Effects: 모의 조회만 사용하며 DB·모델·파일을 호출하지 않는다.
        """
        for year, month, future_year, future_month in ((2026, 9, 2026, 10), (2026, 12, 2027, 1)):
            with self.subTest(month=(year, month)):
                current = f"{year:04d}-{month:02d}"
                future = f"{future_year:04d}-{future_month:02d}"
                store = FakeStore({25: (future_year, future_month, 9), 27: (year, month, 1)},
                    {(25, "ACTUAL", future): Decimal(999 * E), (27, "ACTUAL", current): Decimal(82 * E),
                     (27, "ESTIMATE", future): Decimal(106 * E)},
                    {current: Decimal(100 * E), future: Decimal(100 * E)}, {})
                store.confirmed_master = Mock(wraps=store.confirmed_master)
                store.amount = Mock(wraps=store.amount)
                rows = tracking.month_rows(store, store.master(27), 8, 41, [current, future], store.threshold(27))
                store.confirmed_master.assert_called_once_with(year, month, 27)
                self.assertEqual(rows[0]["cumulative"], Decimal(-18 * E))
                self.assertEqual(rows[1]["state"], "UNCONFIRMED")
                self.assertIsNone(rows[1]["masterId"])
                self.assertIsNone(rows[1]["actual"])
                self.assertEqual(rows[1]["estimate"], Decimal(106 * E))
                self.assertFalse(any(call.args[0] == 25 for call in store.amount.call_args_list))
                claim = {"claimType": "DEFERRAL", "comparedTo": "PLAN", "baseMonth": current, "targetMonth": future}
                self.assertEqual(tracking.judge_numbers(claim, rows, False, store.threshold(27))[0], "WAITING")
                self.assertEqual(tracking.progress_balance(claim, rows, False)["remainingGapWon"], "1800000000")

    def test_no_new_reply_preserves_verified_progress(self) -> None:
        """새 회신이 없는 다음 마감에도 이전 동일 건 인용과 부분 반영을 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 이전 근거 소실.
        Side Effects: 합성 메모리 계약만 변경한다.
        """
        store, ai = scenario_fixture()
        first = tracking.run(1, {}, [], store, ai)
        second = tracking.run(2, first["facts"], first["tracks"], store, ai)
        store.exps[3] = store.exps[2]
        third = tracking.run(3, {**first["facts"], **second["facts"]}, second["tracks"], store, ai)["tracks"][0]
        self.assertEqual(third["status"], "WAITING")
        self.assertEqual(third["balance"]["progress"], "PARTIAL")
        self.assertIn(101, third["evidenceIds"])
        self.assertTrue(any(f["explanationId"] == 101 and f["result"] == "same" for f in third["followups"]))

    def test_unsupported_basis_and_missing_amount_stay_unverified(self) -> None:
        """미지원 비교와 누락 금액은 계획 잔액으로 추정하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미확인 수치 생성.
        Side Effects: 합성 상태만 변경한다.
        """
        store, ai = scenario_fixture()
        first = tracking.run(1, {}, [], store, ai)["tracks"][0]
        for basis in ("PREVIOUS", "불명"):
            track = deepcopy(first)
            track["claim"]["comparedTo"] = basis
            track["originText"] = "이전 전망 대비 정산이 다음 달로 이연됐습니다." if basis == "PREVIOUS" else "정산이 다음 달로 이연됐습니다."
            track["claim"]["comparisonQuote"] = None
            result = tracking.run(2, {}, [track], store, ai)["tracks"][0]
            self.assertEqual(result["status"], "NEEDS_REVIEW")
            self.assertIsNone(result["balance"]["remainingGapWon"])
        store.values.pop((2, "ACTUAL", "2026-10"))
        result = tracking.run(2, {}, [first], store, ai)["tracks"][0]
        self.assertEqual(result["status"], "NEEDS_REVIEW")
        self.assertIsNone(result["balance"]["remainingGapWon"])
        self.assertEqual(result["balance"]["progress"], "UNVERIFIED")

    def test_different_case_does_not_change_target_or_close_the_origin(self) -> None:
        """다른 건의 반대 방향 수치는 기존 약속의 대상 월이나 완료를 바꾸지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 잘못된 약속 합치기.
        Side Effects: 합성 회신만 변경한다.
        """
        store, ai = scenario_fixture()
        first = tracking.run(1, {}, [], store, ai)
        store.exps[2][1]["text"] = store.exps[2][1]["text"].replace("OTT-2026-09-A", "OTHER-CASE")
        out = tracking.run(2, {}, first["tracks"], store, ai)
        origin = next(t for t in out["tracks"] if t["trackKey"] == "claim:91")
        self.assertEqual(origin["claim"]["targetMonth"], "2026-10")
        self.assertEqual(origin["status"], "OPPOSITE_OBSERVED")
        self.assertEqual(origin["balance"]["progress"], "UNREFLECTED")

    def test_legacy_track_without_new_fields_can_continue(self) -> None:
        """추가 필드가 없는 이전 추적 JSON도 최초 약속을 복원하고 이어 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 이전 계약 호환 실패.
        Side Effects: 합성 추적 사본만 변경한다.
        """
        store, ai = scenario_fixture()
        first = tracking.run(1, {}, [], store, ai)["tracks"][0]
        for field in ("originClaim", "targetMonthChanges", "balance"):
            first.pop(field)
        second = tracking.run(2, {}, [first], store, ai)["tracks"][0]
        self.assertEqual(second["originClaim"]["targetMonth"], "2026-10")
        self.assertEqual(second["claim"]["targetMonth"], "2026-12")
        self.assertEqual(second["balance"]["remainingGapWon"], "1200000000")

    def test_store_excludes_latest_unaccepted_reply(self) -> None:
        """조회된 최신 회차 중 미수락 회신은 이전 수락 회신으로 대체하지 않고 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미수락 원문 사용.
        Side Effects: 모의 DB 반환값만 사용하며 실제 연결을 열지 않는다.
        """
        accepted = (91, "정산은 다음 달로 이연됩니다.", 1001, 41, 2026, 9, "ACTUAL", 8, "합성 조직", "제휴상품", "매출 › 제휴상품", None, "ACCEPTED", "PLAN")
        pending = (92, "미수락 수정 회신입니다.", 1002, 41, 2026, 9, "ACTUAL", 8, "합성 조직", "제휴상품", "매출 › 제휴상품", None, "PENDING", "PLAN")
        cursor = SimpleNamespace(fetchall=Mock(return_value=[accepted, pending]))
        connection = SimpleNamespace(execute=Mock(return_value=cursor))
        rows = tracking.PgTrackStore(connection).explanations(1)
        self.assertEqual([row["id"] for row in rows], [91])


if __name__ == "__main__":
    unittest.main()
