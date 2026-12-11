"""소명 정리와 같은 원인 판정 검증(app/insight/judge.py)."""
from app.insight import judge

A = "OTT 결합 프로모션 영향으로 제휴상품 매출이 늘었습니다."
B = "OTT 결합상품 신규 가입이 늘었습니다."


def test_normalize_removes_month_percent_and_org_names():
    assert judge.normalize("미디어사업부 10월 로밍 +8.0% 여름 성수기", ("미디어사업부",)) == "로밍 여름 성수기"
    a = judge.normalize("10월 로밍 실적 계획 대비 +8.0%. 여름 성수기 출국자가 늘었습니다.")
    b = judge.normalize("11월 로밍 실적 계획 대비 +9.5%. 여름 성수기 출국자가 늘었습니다.")
    assert a == b                                             # 달·퍼센트만 다른 같은 사유는 같은 글이 된다


def test_same_is_kept_only_when_quotes_cause_and_reason_are_consistent():
    ok = judge.validate_compare({"result": "same", "quoteA": "OTT 결합 프로모션", "quoteB": "OTT 결합상품", "commonCause": "OTT 결합 프로모션", "reason": "둘 다 같은 프로모션"}, A, B)
    assert ok["result"] == "same" and ok["verified"] and ok["issues"] == []


def test_same_becomes_unsure_when_it_contradicts_itself_or_lacks_evidence():
    # 실제로 나온 사례: 결론은 same 인데 이유에는 "같은 원인인지는 판단할 수 없다"
    contradictory = judge.validate_compare({"result": "same", "quoteA": "OTT 결합 프로모션", "quoteB": "OTT 결합상품", "commonCause": "OTT 결합상품 증가",
                                            "reason": "같은 원인인지는 판단할 수 없습니다."}, A, B)
    assert contradictory["result"] == "unsure" and not contradictory["verified"]
    fake_quote = judge.validate_compare({"result": "same", "quoteA": "없는 구절", "quoteB": "OTT 결합상품", "commonCause": "프로모션"}, A, B)
    assert fake_quote["result"] == "unsure" and any("A 인용" in i for i in fake_quote["issues"])
    no_cause = judge.validate_compare({"result": "same", "quoteA": "OTT 결합 프로모션", "quoteB": "OTT 결합상품"}, A, B)
    assert no_cause["result"] == "unsure" and any("공통 원인" in i for i in no_cause["issues"])


def test_different_and_unknown_values():
    assert judge.validate_compare({"result": "different"}, A, B)["result"] == "different"
    weird = judge.validate_compare({"result": "maybe"}, A, B)
    assert weird["result"] == "unsure" and not weird["verified"]
    assert judge.validate_compare(None, A, B)["result"] == "unsure"


def test_model_verdict_is_preserved_separately_from_validation():
    original = {"result": "same", "modelResult": "different", "quoteA": "없는 인용", "quoteB": B, "commonCause": "원인"}
    checked = judge.validate_compare(original, A, B)
    assert checked["modelResult"] == "same" and checked["result"] == "unsure"
    assert original["result"] == "same" and original["modelResult"] == "different"
    unsure = judge.validate_compare({"result": "unsure", "reason": "계약별 반영 근거가 없음"}, A, B)
    assert unsure["modelResult"] == "unsure" and unsure["result"] == "unsure" and unsure["verified"] is True
    invalid = judge.validate_compare({"result": "private free text", "modelResult": "same"}, A, B)
    assert invalid["modelResult"] is None and invalid["result"] == "unsure"
