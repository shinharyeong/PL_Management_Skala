"""AI·경영진 서버의 동기/비동기 모델 호출 정책. 프롬프트와 SDK는 소유하지 않는다."""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from .usage import CallLog, DailyLimitExceeded


@dataclass(frozen=True)
class CallPolicy:
    timeout_seconds: float = 30
    daily_limit: int = 30

    def __post_init__(self):
        if self.timeout_seconds <= 0 or self.daily_limit < 0:
            raise ValueError("호출 제한 시간은 양수, 일일 한도는 0 이상이어야 합니다.")

    def sdk_options(self):
        # SDK 재시도는 호출 횟수를 숨기므로 공통 경로에서는 끈다.
        # 필요한 재시도는 invoke 한 번씩 명시적으로 수행한다.
        return {"timeout": self.timeout_seconds, "max_retries": 0}


def error_code(error):
    """원문·URL·키가 포함될 수 있는 오류 메시지는 기록하지 않는다."""
    name = type(error).__name__
    status = getattr(error, "status_code", None)
    if isinstance(error, DailyLimitExceeded): return "DAILY_LIMIT"
    if isinstance(error, asyncio.CancelledError): return "CANCELLED"
    if isinstance(error, TimeoutError) or "Timeout" in name: return "TIMEOUT"
    if status in (401, 403): return "AUTH"
    if status == 429: return "RATE_LIMIT"
    if "Connection" in name: return "CONNECTION"
    if isinstance(error, (ValueError, TypeError, KeyError)): return "INVALID_RESPONSE"
    return "PROVIDER_ERROR"


def _finish(log, task, model, started, result=None, error=None, usage=None):
    tokens = usage(result) if error is None and usage else {}
    log.append_event({"task": task, "model": model, "stage": "transport",
        "outcome": "error" if error else "success", "error": error_code(error) if error else None,
        "input_tokens": int(tokens.get("input_tokens", 0) or 0),
        "output_tokens": int(tokens.get("output_tokens", 0) or 0),
        "duration_ms": round((time.monotonic() - started) * 1000)})


def _close_failed():
    # 정리 오류가 이미 받은 답변 또는 원래 전송 오류를 덮어쓰지 않도록 한다.
    logging.getLogger("ai.usage").warning("llm_client_close_failed")


def invoke(factory, operation, *, policy, namespace, task, model, usage=None):
    """SDK 요청 한 번마다 원자적으로 한도를 예약한다. 재시도·캐시 정책은 호출부가 결정한다."""
    log, started = CallLog(namespace), time.monotonic()
    log.reserve(policy.daily_limit)
    client = None
    try:
        client = factory()
        result = operation(client)
        _finish(log, task, model, started, result=result, usage=usage)
        return result
    except Exception as error:
        _finish(log, task, model, started, error=error)
        raise
    finally:
        if client is not None and callable(getattr(client, "close", None)):
            try: client.close()
            except Exception: _close_failed()


async def ainvoke(factory, operation, *, policy, namespace, task, model, usage=None):
    """invoke와 동일한 정책으로 비동기 요청·취소·클라이언트 종료를 처리한다."""
    log, started = CallLog(namespace), time.monotonic()
    log.reserve(policy.daily_limit)
    client = None
    try:
        client = factory()
        result = await operation(client)
        _finish(log, task, model, started, result=result, usage=usage)
        return result
    except (Exception, asyncio.CancelledError) as error:
        _finish(log, task, model, started, error=error)
        raise
    finally:
        if client is not None:
            close = getattr(client, "close", None)
            if callable(close):
                try: await close()
                except Exception: _close_failed()
