"""OpenAI 공식 SDK 클라이언트 생성. 테스트는 이 함수를 모의로 바꾼다(실제 네트워크 호출 금지)."""
from __future__ import annotations

from ..config import Settings
from llm_runtime import CallPolicy, invoke


def policy(settings: Settings):
    return CallPolicy(timeout_seconds=settings.ai_timeout_seconds, daily_limit=settings.ai_daily_call_limit)



def make_client(settings: Settings):
    from openai import OpenAI

    # 공통 정책으로 SDK 자동 재시도를 끈다. 키 값은 어디에도 기록하지 않는다.
    return OpenAI(api_key=settings.openai_api_key, **policy(settings).sdk_options())


def embed(settings: Settings, *, model: str, texts: list[str]):
    return invoke(lambda: make_client(settings),
                  lambda client: client.embeddings.create(model=model, input=texts),
                  policy=policy(settings), namespace=settings.log_dir or settings.output_dir,
                  task="embedding", model=model,
                  usage=lambda result: {"input_tokens": getattr(getattr(result, "usage", None), "prompt_tokens", 0), "output_tokens": 0})
