"""PDF 의 소명 요약 목록(가./나. · 1./2.)을 기준 월의 수락 소명으로 채운다: 분류별 묶음, 원본 번호 모양, 조직 범위, 원본 예시 미사용."""
from decimal import Decimal

from app.pdf_structure import data_select as D

INFO = {"months": [{"year": 2026, "month": 8, "version": "master-2026-08"}]}
BASE = {"year": 2026, "month": 8}
DB = {  # 소명 ID → (조직 코드, 조직 이름, 원문, 계획 대비 Gap(원))
    "5001": ("F12", "미디어사업부", "OTT 결합 정산 13억원이 8월로 넘어와 반영했습니다.", Decimal("1300000000")),
    "5002": ("F36", "네트워크인프라부문", "긴급 복구비 16억원이 일시적으로 늘었습니다.", Decimal("1600000000")),
    "5003": ("F37", "마케팅부문", "신규 캠페인 광고비가 일회성으로 집행됐습니다.", Decimal("-300000000")),
}


class Con:
    def execute(self, sql, args=()):
        eid = next((a for a in args if isinstance(a, str) and a in DB), None) or next((a[3:] for a in args if isinstance(a, str) and a.startswith("EX-") and a[3:] in DB), None)

        class R:
            def fetchone(self_):
                if eid is None:
                    return None
                code, name, answer, diff = DB[eid]
                return {"org_code": code, "org_name": name, "answer": answer, "diff_won": diff}
        return R()


def _block(sel, items=None):
    return {"id": "b13", "kind": "list", "items": items or [{"marker": "가.", "text": "시기 이동 {수치}", "children": [{"marker": "–", "text": "사업부9: 예시 {수치}"}]}], "explanations": sel}


def test_list_is_filled_by_classification_in_the_original_marker_style():
    sel = [{"id": 5001, "included": True, "category": "이연 효과", "rank": 3}, {"id": 5002, "included": True, "category": "일시적 효과", "rank": 4},
           {"id": 5003, "included": True, "category": "일시적 효과", "rank": 4}]
    out, missing, why = D._fill_list(Con(), INFO, BASE, _block(sel), {"groups": []}, [])
    assert missing is False and why is None
    assert [(x["marker"], x["level"]) for x in out] == [("가.", 0), ("–", 1), ("나.", 0), ("–", 1), ("–", 1)]              # 원본의 가./나. 와 하위 기호를 따른다
    assert out[0]["text"].startswith("이연 효과") and "1건" in out[0]["text"] and out[2]["text"].startswith("일시적 효과") and "2건" in out[2]["text"]
    assert out[1]["text"] == "미디어사업부: OTT 결합 정산 13억원이 8월로 넘어와 반영했습니다."
    assert [x["text"].split(":")[0] for x in out[3:]] == ["네트워크인프라부문", "마케팅부문"]                                  # Gap 크기 큰 순
    assert not any("사업부9" in x["text"] or "예시" in x["text"] for x in out)                                            # 원본의 예시 원인은 쓰지 않는다


def test_excluded_explanations_and_unknown_ids_are_not_used_and_org_scope_narrows():
    sel = [{"id": 5001, "included": False}, {"id": 5002, "included": True, "category": "일시적 효과", "rank": 4}, {"id": 9999, "included": True}]
    out, missing, _ = D._fill_list(Con(), INFO, BASE, _block(sel, [{"marker": "1.", "text": "분류 {수치}", "children": []}]), {"groups": []}, [])
    assert [x["marker"] for x in out] == ["1.", "–"] and "네트워크인프라부문" in out[1]["text"]
    tok = D.SCOPE_ORGS.set(["F37"])
    try:
        out2, missing2, why2 = D._fill_list(Con(), INFO, BASE, _block(sel), {"groups": []}, [])
    finally:
        D.SCOPE_ORGS.reset(tok)
    assert out2 == [] and missing2 is True and "고른 조직" in why2                                                          # 고른 조직에 소명이 없으면 비우고 이유를 말한다


def test_without_a_confirmed_selection_it_falls_back_to_all_accepted_plan_explanations():
    gset = {"groups": [{"scenario": "ACTUAL", "basis": "PLAN", "year": 2026, "month": 8, "cards": [
        {"org_code": "F12", "org_name": "미디어사업부", "summary": "정산 이연 반영", "diff_won": Decimal("1300000000")},
        {"org_code": "F99", "org_name": "고객사업부", "summary": None, "diff_won": Decimal("1")}]}]}
    out, missing, _ = D._fill_list(Con(), INFO, BASE, {"id": "b13", "kind": "list", "items": []}, gset, [])
    assert missing is False and out[0]["text"].startswith("분류 전") and out[1]["text"] == "미디어사업부: 정산 이연 반영"


def test_company_default_list_may_be_narrowed_to_chosen_orgs_without_a_violation():
    blk = {"id": "b13", "kind": "list", "scope_orgs": ["F12"], "data_spec": {"org": {"mode": "company"}}}
    assert D.apply_org_spec(blk) is blk
    import pytest
    with pytest.raises(D.OrgSpecViolation):                                               # 숫자 카드처럼 조직을 고를 일이 없는 전사 블록은 여전히 거부한다
        D.apply_org_spec({"id": "b3", "kind": "numbercard", "scope_org": "F12", "data_spec": {"org": {"mode": "company"}}})
