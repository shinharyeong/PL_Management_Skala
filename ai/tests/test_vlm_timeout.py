"""VLM(그림 읽기) 호출만 별도 제한 시간을 쓰는지 확인한다. 실제 AI 호출 없음."""
from app.config import Settings
from app.pdf_structure import ai_extract
from app.services import llm


def _settings(tmp_path, **kw):
    return Settings(openai_api_key="test", key_source="env", output_dir=tmp_path, log_dir=tmp_path, ai_timeout_seconds=30.0, **kw)


def _capture(monkeypatch):
    seen = {}

    def fake(settings, system, user, **kwargs):
        seen["timeout"] = settings.ai_timeout_seconds
        return llm.JsonReply({"blocks": []}, 1, 1)
    monkeypatch.setattr(ai_extract.llm, "ask_json", fake)
    return seen


def test_그림_읽기는_긴_제한_시간을_쓴다(tmp_path, monkeypatch):
    seen = _capture(monkeypatch)
    s = _settings(tmp_path, ai_vlm_timeout_seconds=120.0)
    ai_extract._vision_call(s, b"png", task="pdf_structure_vlm")
    assert seen["timeout"] == 120.0 and s.ai_timeout_seconds == 30.0      # 원래 설정은 바꾸지 않는다


def test_그림_읽기가_아닌_호출은_기본_제한_시간을_유지한다(tmp_path, monkeypatch):
    seen = _capture(monkeypatch)
    ai_extract._vision_call(_settings(tmp_path, ai_vlm_timeout_seconds=120.0), b"png", task="pdf_structure_vision")
    assert seen["timeout"] == 30.0


def test_기본_제한_시간이_더_길면_줄이지_않는다(tmp_path, monkeypatch):
    seen = _capture(monkeypatch)
    s = _settings(tmp_path, ai_vlm_timeout_seconds=60.0)
    s.ai_timeout_seconds = 300.0
    ai_extract._vision_call(s, b"png", task="pdf_structure_review")
    assert seen["timeout"] == 300.0
