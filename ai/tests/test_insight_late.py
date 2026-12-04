"""예정월 이후의 늦은 완료와 유형별 검증값(app/insight/tracking.py). 합성 수치만 쓰고 DB·모델을 호출하지 않는다."""
from decimal import Decimal

from app.insight import tracking

E = 100_000_000
THR = {"percent": 5, "amount": E}


def row(month, diff, plan=100 * E, state="CONFIRMED", cum=None):
    base = {"month": month, "masterId": 1, "masterSeq": 1, "state": state, "plan": Decimal(plan)}
    if state == "CONFIRMED":
        base.update(actual=Decimal(plan + diff), diff=Decimal(diff), cumulative=Decimal(cum if cum is not None else diff),
                    belowThreshold=not tracking._exceeded(Decimal(diff), Decimal(plan), THR))
    return base


CAMPAIGN = {"claimType": "NORMALIZE", "comparedTo": "PLAN", "baseMonth": "2026-03", "targetMonth": "2026-04"}


def test_spring_campaign_resolved_late_only_with_same_followup_in_that_month():
    rows = [row("2026-03", 31 * E), row("2026-04", 31 * E, cum=62 * E), row("2026-05", 0, cum=62 * E)]
    status, _ = tracking.judge_numbers(CAMPAIGN, rows, False, THR)
    assert status == "NOT_NORMALIZED"                                                      # 예정월(4월) 결과는 그대로 미충족
    assert tracking.late_resolution(CAMPAIGN, rows, [], THR, status) is None               # 5월 Gap 이 우연히 0이어도 후속 소명이 없으면 완료 아님
    late = tracking.late_resolution(CAMPAIGN, rows, [{"month": "2026-05"}], THR, status)
    assert late and late["month"] == "2026-05" and late["status"] == "NORMALIZED"
    view = tracking.verification_view(CAMPAIGN, rows, "NORMALIZED", {}, late)
    assert view["kind"] == "TARGET_MONTH_DIFF" and view["month"] == "2026-05" and view["valueWon"] == "0" and view["state"] == "VALUE"   # 3~4월 초과 집행 62억과 5월 정상화를 섞지 않는다


def test_followup_in_another_month_does_not_complete_a_later_month():
    rows = [row("2026-03", 31 * E), row("2026-04", 31 * E, cum=62 * E), row("2026-05", 0, cum=62 * E)]
    assert tracking.late_resolution(CAMPAIGN, rows, [{"month": "2026-04"}], THR, "NOT_NORMALIZED") is None


def test_waiting_target_has_no_fake_zero():
    rows = [row("2026-10", 13 * E), {"month": "2026-11", "state": "UNCONFIRMED", "plan": Decimal(100 * E), "estimate": Decimal(100 * E), "actual": None, "diff": None, "masterId": None, "masterSeq": None}]
    claim = {"claimType": "ONE_OFF", "comparedTo": "PLAN", "baseMonth": "2026-10", "targetMonth": "2026-11"}
    view = tracking.verification_view(claim, rows, "WAITING", {}, None)
    assert view["state"] == "WAITING" and view["valueWon"] is None


def test_deferral_uses_remaining_cumulative_with_its_basis_month():
    claim = {"claimType": "DEFERRAL", "comparedTo": "PLAN", "baseMonth": "2026-05", "targetMonth": "2026-08"}
    rows = [row("2026-05", -20 * E), row("2026-06", 7 * E, cum=-13 * E), row("2026-08", 13 * E, cum=0)]
    balance = tracking.progress_balance(claim, rows, True, True)
    view = tracking.verification_view(claim, rows, "REFLECTED", balance, None)
    assert view["kind"] == "REMAINING_CUMULATIVE" and view["month"] == "2026-08" and view["valueWon"] == "0" and view["state"] == "VALUE"
    unknown = tracking.verification_view(claim, [row("2026-05", -20 * E)], "NEEDS_REVIEW", tracking.progress_balance(claim, [], False), None)
    assert unknown["state"] == "NEED_BASIS" and unknown["valueWon"] is None
