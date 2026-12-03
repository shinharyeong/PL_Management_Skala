"""셀장고 헬퍼 질문 해석 내부 API: 실제 OpenAI 호출 없이 검증 로직과 실패 경로를 확인한다."""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import llm

client = TestClient(app)
BODY = {"question": "B2B사업부 2024년 4월 공공 SI 검수 소명 어디 있어?", "thisYear": 2026}


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    from app.config import get_settings
    get_settings.cache_clear() if hasattr(get_settings, "cache_clear") else None


def test_interpret_keeps_only_allowed_values(monkeypatch):
    seen = {}
    def fake(settings, system, user, **kw):
        seen["user"] = user
        return llm.JsonReply({"intent": "find_explanation", "organization": " B2B사업부 ", "year": 2024, "month": 4,
                              "keywords": ["공공 SI", "검수", "검수", "", 3, "가" * 40, "a", "b", "c", "d"], "page": None}, 5, 5)
    monkeypatch.setattr(llm, "ask_json", fake)
    out = client.post("/v1/helper/interpret", json=BODY).json()
    assert out == {"intent": "find_explanation", "organization": "B2B사업부", "year": 2024, "month": 4,
                   "keywords": ["공공 SI", "검수", "a", "b", "c"], "page": None, "suggestions": [],
                   "changes": {"organization": None, "year": None, "month": None, "keywords": None}}
    assert "B2B사업부 2024년 4월" in seen["user"] and "소명 원문" not in seen["user"]   # 질문 한 줄과 기준 연도만 보낸다


def test_interpret_drops_out_of_range_and_unknown_intent(monkeypatch):
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: llm.JsonReply({"intent": "hack", "year": 1999, "month": 13, "keywords": "x", "organization": 5}, 1, 1))
    out = client.post("/v1/helper/interpret", json=BODY).json()
    assert out == {"intent": "unknown", "organization": None, "year": None, "month": None, "keywords": [], "page": None, "suggestions": [],
                   "changes": {"organization": None, "year": None, "month": None, "keywords": None}}


def test_interpret_failures_are_explicit(monkeypatch):
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: llm.JsonReply(["x"], 1, 1))
    assert client.post("/v1/helper/interpret", json=BODY).status_code == 502
    def boom(*a, **k): raise RuntimeError("down")
    monkeypatch.setattr(llm, "ask_json", boom)
    assert client.post("/v1/helper/interpret", json=BODY).status_code == 503
    assert client.post("/v1/helper/interpret", json={"question": "", "thisYear": 2026}).status_code == 422
    monkeypatch.setenv("OPENAI_API_KEY", "")
    from app.config import get_settings
    get_settings.cache_clear() if hasattr(get_settings, "cache_clear") else None
    assert client.post("/v1/helper/interpret", json=BODY).status_code == 503


def test_follow_up_sends_only_conditions_and_keeps_only_changed_values(monkeypatch):
    seen = {}
    def fake(settings, system, user, **kw):
        seen["user"] = user
        return llm.JsonReply({"intent": "follow_up", "changes": {"organization": None, "year": None, "month": 5, "keywords": None}}, 1, 1)
    monkeypatch.setattr(llm, "ask_json", fake)
    body = {**BODY, "question": "그럼 5월은?", "lastSearch": {"organization": "B2B사업부", "year": 2024, "month": 4, "keywords": ["검수"]}}
    out = client.post("/v1/helper/interpret", json=body).json()
    assert out["intent"] == "follow_up" and out["changes"] == {"organization": None, "year": None, "month": 5, "keywords": None}
    assert '"lastSearch"' in seen["user"] and "소명 원문" not in seen["user"]


def test_suggestions_are_capped_at_two_and_need_failed_keywords_context(monkeypatch):
    seen = {}
    def fake(settings, system, user, **kw):
        seen["user"] = user
        return llm.JsonReply({"intent": "find_explanation", "suggestions": ["검수", "인도", "납기", "검수"]}, 1, 1)
    monkeypatch.setattr(llm, "ask_json", fake)
    out = client.post("/v1/helper/interpret", json={**BODY, "question": "납품 밀린 건", "failedKeywords": ["납품", "밀린"], "itemNames": ["솔루션/수주"]}).json()
    assert out["suggestions"] == ["검수", "인도"] and '"failedKeywords"' in seen["user"] and "솔루션/수주" in seen["user"]
    assert client.post("/v1/helper/interpret", json={**BODY, "lastSearch": {"year": 1999}}).status_code == 422


def test_new_intents_are_allowed(monkeypatch):
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: llm.JsonReply({"intent": "status_question", "page": "소명 추적"}, 1, 1))
    assert client.post("/v1/helper/interpret", json=BODY).json()["intent"] == "status_question"
