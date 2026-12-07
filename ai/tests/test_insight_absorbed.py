"""같은 이야기가 두 건으로 보이지 않는다: 앞선 추적이 후속 회신으로 이미 검증한 소명에서 시작한 건은 뺀다."""
from app.insight.tracking import drop_absorbed


def _t(origin, base, evidence, org=2, item=10):
    return {"orgId": org, "reportItemId": item, "originExplanationId": origin, "claim": {"baseMonth": base}, "evidenceIds": evidence}


def test_later_track_started_from_an_already_followed_reply_is_dropped():
    ott = _t(4904, "2026-05", [4904, 5070, 5244, 5424])
    dup = _t(5244, "2026-07", [5244, 5424])
    assert drop_absorbed([dup, ott]) == [ott]


def test_unrelated_tracks_and_other_items_are_kept():
    a = _t(1, "2026-05", [1, 2])
    other_item = _t(2, "2026-07", [2], item=11)       # 같은 소명 id 라도 다른 항목이면 따로
    later_new = _t(9, "2026-09", [9])                  # 근거에 없는 새 약속
    assert drop_absorbed([a, other_item, later_new]) == [a, other_item, later_new]


def test_an_earlier_track_is_never_dropped_by_a_later_one():
    early = _t(1, "2026-05", [1])
    late = _t(2, "2026-07", [2, 1])                    # 뒤 건의 근거에 앞 건의 시작 소명이 있어도 앞 건은 남는다
    assert drop_absorbed([early, late]) == [early, late]
