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


def test_absorbing_a_chain_keeps_the_newest_followups_of_the_absorbed_track():
    """A 가 B 를 같은 건으로 연결했고 B 가 새로운 C 를 참조하면, B 를 따로 판정하지 않는 대신 C 가 A 의 후속 근거로 합쳐진다."""
    from app.insight.tracking import absorb_chains
    def same(i, month):
        return {"explanationId": i, "result": "same", "verified": True, "month": month}
    a = {"orgId": 2, "reportItemId": 10, "originExplanationId": 1, "claim": {"baseMonth": "2026-05"}, "evidenceIds": [1], "followups": []}
    b = {"orgId": 2, "reportItemId": 10, "originExplanationId": 2, "claim": {"baseMonth": "2026-07"}, "evidenceIds": [2], "followups": [same(3, "2026-08")]}
    other = {"orgId": 2, "reportItemId": 11, "originExplanationId": 9, "claim": {"baseMonth": "2026-09"}, "evidenceIds": [9], "followups": []}
    fresh = {"a": [same(2, "2026-07")], "b": [same(4, "2026-09")], "other": []}
    got = absorb_chains({"a": a, "b": b, "other": other}, fresh)
    assert got == {"b"}                                                         # 다른 항목의 추적은 건드리지 않는다
    assert [f["explanationId"] for f in fresh["a"]] == [2, 3, 4]                # B 의 이전 후속(3)과 이번 후속(4)이 A 의 후속으로 합쳐짐
    assert a["evidenceIds"] == [1, 2]


def test_unlinked_later_track_is_not_absorbed():
    from app.insight.tracking import absorb_chains
    a = {"orgId": 2, "reportItemId": 10, "originExplanationId": 1, "claim": {"baseMonth": "2026-05"}, "evidenceIds": [1], "followups": []}
    b = {"orgId": 2, "reportItemId": 10, "originExplanationId": 2, "claim": {"baseMonth": "2026-07"}, "evidenceIds": [2], "followups": []}
    assert absorb_chains({"a": a, "b": b}, {"a": [{"explanationId": 2, "result": "different", "verified": True}], "b": []}) == set()
