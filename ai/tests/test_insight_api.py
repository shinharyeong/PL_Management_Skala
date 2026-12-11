"""전사 소명 인사이트 내부 API(/v1/insight/*): 실제 OpenAI 호출 없이 검증 로직을 확인한다."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.insight import service
from app.main import app
from app.services import llm, openai_client

client = TestClient(app)
A = {"id": "1", "text": "OTT 결합 프로모션 영향으로 제휴상품 매출이 늘었습니다.", "month": "2026-10"}
B = {"id": "2", "text": "OTT 결합상품 신규 가입이 늘었습니다.", "month": "2026-11"}


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    from app.config import get_settings
    get_settings.cache_clear() if hasattr(get_settings, "cache_clear") else None


def _reply(data):
    return llm.JsonReply(data, 10, 5)


def test_embed_returns_vectors_and_requires_a_key(monkeypatch):
    class _Emb:
        def create(self, model, input):
            return SimpleNamespace(data=[SimpleNamespace(embedding=[0.1, 0.2]) for _ in input])
    monkeypatch.setattr(openai_client, "make_client", lambda s: SimpleNamespace(embeddings=_Emb()))
    r = client.post("/v1/insight/embed", json={"texts": ["가", "나"]}).json()
    assert r["model"] == "text-embedding-3-small" and r["vectors"] == [[0.1, 0.2], [0.1, 0.2]]
    assert client.post("/v1/insight/embed", json={"texts": []}).status_code == 422


def test_extract_drops_quotes_not_in_the_text_and_unknown_values(monkeypatch):
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"facts": [
        {"id": "1", "metric": "제휴상품", "direction": "증가", "promise": {"type": "NEXT_MONTH", "targetMonth": "2026-11"}, "quote": "OTT 결합 프로모션"},
        {"id": "2", "metric": None, "direction": "엉뚱", "promise": {"type": "MAGIC", "targetMonth": "11월"}, "quote": "없는 구절"},
        {"id": "999", "quote": "x"}]}))
    facts = client.post("/v1/insight/extract", json={"explanations": [A, B]}).json()["facts"]
    assert [f["id"] for f in facts] == ["1", "2"]                       # 입력에 없는 id 는 버림
    assert facts[0]["promise"] == {"type": "NEXT_MONTH", "targetMonth": "2026-11"} and facts[0]["quote"] == "OTT 결합 프로모션"
    assert facts[1]["direction"] == "불명" and facts[1]["promise"] == {"type": "NONE", "targetMonth": None} and facts[1]["quote"] is None


def test_compare_downgrades_unverified_same_to_unsure(monkeypatch):
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"result": "same", "commonCause": "OTT 결합상품 증가", "quoteA": "OTT 결합 프로모션", "quoteB": "OTT 결합상품",
                                                                 "reason": "같은 원인인지는 판단할 수 없습니다."}))
    r = client.post("/v1/insight/compare", json={"pairs": [{"a": A, "b": B}]}).json()["results"][0]
    assert r["result"] == "unsure" and r["verified"] is False and r["aId"] == "1" and r["bId"] == "2"
    assert r["modelResult"] == "same" and r["validationChanged"] is True
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"result": "same", "commonCause": "OTT 결합 프로모션", "quoteA": "OTT 결합 프로모션", "quoteB": "OTT 결합상품", "reason": "둘 다 같은 프로모션"}))
    ok = client.post("/v1/insight/compare", json={"pairs": [{"a": A, "b": B}]}).json()["results"][0]
    assert ok["result"] == "same" and ok["verified"] is True
    assert ok["modelResult"] == "same" and ok["validationChanged"] is False


def test_model_uncertainty_is_not_reported_as_a_validation_downgrade(monkeypatch):
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"result": "unsure", "reason": "매출 반영 여부가 원문에 없음", "missingInfo": "회계 반영 근거"}))
    out = client.post("/v1/insight/compare", json={"pairs": [{"a": A, "b": B}]}).json()["results"][0]
    assert out["modelResult"] == out["result"] == "unsure"
    assert out["verified"] is True and out["validationChanged"] is False


def test_explain_uses_ai_text_only_when_it_cites_known_evidence_without_speculation(monkeypatch):
    body = {"facts": {"monthsCount": 4}, "evidences": [{"id": "e1", "org": "미디어사업부", "month": "2026-10", "quote": "OTT 결합 프로모션"}]}
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"explanation": "미디어사업부가 4개월째 OTT 결합 프로모션이라고 적었습니다.", "questionDraft": "이번 달 상황을 알려 주세요.", "citedIds": ["e1"]}))
    ok = client.post("/v1/insight/explain", json=body).json()
    assert ok["source"] == "ai" and ok["citedIds"] == ["e1"]
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"explanation": "상시 운영으로 바뀌었을 가능성이 큽니다.", "questionDraft": "", "citedIds": ["e1"]}))
    spec = client.post("/v1/insight/explain", json=body).json()
    assert spec["source"] == "rule" and "가능성" not in spec["explanation"]       # 추측 표현은 코드가 만든 문장으로 대체
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: _reply({"explanation": "문장", "questionDraft": "", "citedIds": ["없는id"]}))
    assert client.post("/v1/insight/explain", json=body).json()["source"] == "rule"


def test_unavailable_without_key_returns_503(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "")
    from app.config import get_settings
    get_settings.cache_clear() if hasattr(get_settings, "cache_clear") else None
    assert client.post("/v1/insight/compare", json={"pairs": [{"a": A, "b": B}]}).status_code == 503
