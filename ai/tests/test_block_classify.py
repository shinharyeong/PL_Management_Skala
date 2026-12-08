"""2단계 블록 자료 조건(BlockSpec) 제안을 검사한다. 실제 모델 대신 고정 응답을 쓴다."""
import pytest

from app.config import Settings
from app.pdf_structure import block_classify, block_spec as BS
from app.services import llm


def _settings(key="test-key") -> Settings:
    return Settings(openai_api_key=key)  # type: ignore[call-arg]


def _blocks():
    return [
        {"id": "b1", "kind": "title", "text": "제목"},
        {"id": "b2", "kind": "table", "title": "조직별 영업이익 계획 대비 상위 변동",
         "table": {"header_rows": 1, "rows": [
             [{"type": "text", "text": "조직"}, {"type": "text", "text": "계획"}, {"type": "text", "text": "실적"}, {"type": "text", "text": "Gap"}, {"type": "text", "text": "주요 원인"}],
             [{"type": "text", "text": "사업부1"}, {"type": "number"}, {"type": "number"}, {"type": "number"}, {"type": "text", "text": "..."}],
         ]}},
        {"id": "b3", "kind": "chart", "chart_type": "line", "title": "월별 영업이익 전년 동월 비교",
         "categories": [f"{m}월" for m in range(1, 12)], "series": ["2026년 실적", "2025년 실적"]},
        {"id": "b4", "kind": "numbercard", "cards": [{"label": "매출"}, {"label": "영업비용"}, {"label": "영업이익"}]},
    ]


def test_proposes_spec_per_block_and_leaves_text_blocks_alone(monkeypatch):
    def fake(settings, system, user, **kw):
        return llm.JsonReply({"blocks": [
            {"id": "b2", "period": {"mode": "single"}, "org": {"mode": "select_n", "min_count": 0, "max_count": None, "default_count": 6}, "needs_explanation": True},
            {"id": "b3", "period": {"mode": "trend", "trend_months": 11}, "org": {"mode": "company"}, "needs_explanation": False},
            {"id": "b4", "period": {"mode": "single"}, "org": {"mode": "company"}, "needs_explanation": False},
        ]}, 10, 20)
    monkeypatch.setattr(llm, "ask_json", fake)
    blocks = _blocks()
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info["used"] is True and info["proposed"] == 3 and info["fallback"] == 0
    assert "data_spec" not in blocks[0]                               # 제목(글자) 블록은 분류 대상이 아니다
    assert blocks[1]["data_spec"]["org"] == {"mode": "select_n", "min_count": 0, "max_count": None, "default_count": 6}
    assert blocks[1]["data_spec"]["needs_explanation"] is True
    assert blocks[2]["data_spec"]["period"] == {"mode": "trend", "compare_basis": None, "trend_months": 11, "allow_user_shift": False}


def test_invalid_model_output_for_one_block_falls_back_to_safe_default(monkeypatch):
    def fake(settings, system, user, **kw):
        return llm.JsonReply({"blocks": [
            {"id": "b2", "period": {"mode": "compare"}, "org": {"mode": "company"}},   # compare 인데 compare_basis 없음 → 검증 실패
            {"id": "b3", "period": {"mode": "single"}, "org": {"mode": "company"}},
        ]}, 5, 5)
    monkeypatch.setattr(llm, "ask_json", fake)
    blocks = _blocks()
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info["fallback"] == 2                                 # b2(검증 실패) + b4(응답에 없음)
    assert blocks[1]["data_spec"] == BS.default_spec()                 # 안전한 기본값(기준 월 하나·조직 선택 없음)으로 남음
    assert blocks[2]["data_spec"]["period"]["mode"] == "trend"         # 모델이 'single'로 답했어도 범례에 두 연도가 있어 trend로 바로잡힘
    assert blocks[2]["data_spec"]["period"]["allow_user_shift"] is True


def test_model_call_failure_keeps_every_block_at_safe_default(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("model down")
    monkeypatch.setattr(llm, "ask_json", boom)
    blocks = _blocks()
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info["used"] is False and info["proposed"] == 0 and info["fallback"] == 3
    assert blocks[1]["data_spec"] == BS.default_spec() and blocks[3]["data_spec"] == BS.default_spec()
    assert blocks[2]["data_spec"]["period"]["mode"] == "trend"       # b3는 모델을 못 불러도 범례의 두 연도 증거로 바로잡힘
    assert info["period_safety_net"] == 1


def test_no_api_key_skips_the_model_call_entirely(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("키가 없으면 모델을 부르면 안 된다")
    monkeypatch.setattr(llm, "ask_json", boom)
    blocks = _blocks()
    info = block_classify.classify_blocks(_settings(key=""), blocks)
    assert info["used"] is False
    assert blocks[1]["data_spec"] == BS.default_spec() and blocks[3]["data_spec"] == BS.default_spec()
    assert blocks[2]["data_spec"]["period"]["mode"] == "trend"


def test_no_data_blocks_skips_the_model_call():
    blocks = [{"id": "b1", "kind": "title", "text": "제목"}, {"id": "b2", "kind": "paragraph", "text": "문장"}]
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info == {"used": False, "proposed": 0, "fallback": 0, "input_tokens": 0, "output_tokens": 0}


def _org_table(scope_unknown=True):
    flags = [{"code": "scope_unknown", "reason": "조직 목록에 없는 이름: 사업부1 (F10)"}] if scope_unknown else []
    return {"id": "t1", "kind": "table", "title": "조직별 영업이익 계획 대비 상위 변동", "needs_review": flags,
            "table": {"header_rows": 1, "rows": [
                [{"type": "text", "text": "조직"}, {"type": "text", "text": "Gap"}],
                [{"type": "text", "text": "사업부1 (F10)"}, {"type": "number"}],
                [{"type": "text", "text": "사업부2 (F12)"}, {"type": "number"}],
            ]}}


def test_model_failure_still_corrects_company_to_select_n_when_org_evidence_exists(monkeypatch):
    """모델을 아예 못 불러 기본값(company)으로 남아도, 추출 단계가 이미 '조직 이름인데 목록에 없다'고 표시해 둔 표는
    전사로 확정하지 않고 select_n으로 바로잡는다(AI 판단 하나에만 맡기지 않는다)."""
    def boom(*a, **k):
        raise RuntimeError("model down")
    monkeypatch.setattr(llm, "ask_json", boom)
    blocks = [_org_table()]
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info["org_safety_net"] == 1
    assert blocks[0]["data_spec"]["org"] == {"mode": "select_n", "min_count": 0, "max_count": None, "default_count": 2}


def test_model_proposing_company_for_an_org_bearing_table_is_overridden(monkeypatch):
    def fake(settings, system, user, **kw):
        return llm.JsonReply({"blocks": [{"id": "t1", "period": {"mode": "single"}, "org": {"mode": "company"}}]}, 1, 1)
    monkeypatch.setattr(llm, "ask_json", fake)
    blocks = [_org_table()]
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info["proposed"] == 1 and info["org_safety_net"] == 1
    assert blocks[0]["data_spec"]["org"]["mode"] == "select_n"


def test_waterfall_with_no_year_digits_still_gets_compare_basis_from_start_end_category_words(monkeypatch):
    """데이터4의 'YoY 워터폴'처럼 범례에 연도 숫자가 전혀 없어도(categories만 '전년 동월'→'실적'), compare·yoy로 바로잡는다."""
    def boom(*a, **k):
        raise RuntimeError("model down")
    monkeypatch.setattr(llm, "ask_json", boom)
    blocks = [{"id": "w1", "kind": "chart", "chart_type": "waterfall", "title": "11월 영업이익 YoY 워터폴",
               "categories": ["전년 동월", "매출", "영업비용", "실적"], "series": []}]
    info = block_classify.classify_blocks(_settings(), blocks)
    assert info["period_safety_net"] == 1
    assert blocks[0]["data_spec"]["period"] == {"mode": "compare", "compare_basis": "yoy", "trend_months": None, "allow_user_shift": True}


def test_chart_without_two_year_or_basis_evidence_is_left_as_single():
    from app.pdf_structure import block_classify as BC
    assert BC._chart_period_override({"kind": "chart", "categories": ["사업부A", "사업부B"], "series": []}) is None


def test_company_is_left_alone_when_there_is_no_org_evidence(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("model down")
    monkeypatch.setattr(llm, "ask_json", boom)
    blocks = [_org_table(scope_unknown=False)]
    info = block_classify.classify_blocks(_settings(), blocks)
    assert "org_safety_net" not in info
    assert blocks[0]["data_spec"]["org"]["mode"] == "company"
