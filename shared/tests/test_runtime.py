import asyncio
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from llm_runtime import CallPolicy, invoke, ainvoke, error_code
from llm_runtime.usage import CallLog, DailyLimitExceeded


@pytest.fixture(autouse=True)
def reset_usage():
    CallLog.clear()


class Client:
    closed = False
    def close(self): self.closed = True


def call(client, work=lambda c: 1, limit=30):
    return invoke(lambda: client, work, policy=CallPolicy(daily_limit=limit),
                  namespace="test", task="test", model="fake")


def test_real_attempt_and_validation_count_once():
    client = Client()
    assert call(client) == 1
    CallLog("test").append_event({"outcome": "success"})
    assert client.closed
    assert CallLog("test").calls_today() == 1
    with pytest.raises(DailyLimitExceeded): call(Client(), limit=1)
    assert CallLog("test").calls_today() == 1


def test_failure_closes_client_and_logs_only_safe_metadata():
    client = Client()
    def fail(c): raise TimeoutError("secret API key and private prompt")
    with pytest.raises(TimeoutError): call(client, fail)
    assert client.closed
    events = CallLog("test").load()["calls"]
    assert len(events) == 1 and events[0]["error"] == "TIMEOUT"
    assert "secret" not in str(events)


def test_concurrent_reservations_cannot_exceed_limit():
    def attempt(_):
        try: return call(Client(), limit=3)
        except DailyLimitExceeded: return 0
    with ThreadPoolExecutor(max_workers=10) as pool:
        assert sum(pool.map(attempt, range(20))) == 3
    assert CallLog("test").calls_today() == 3


def test_usage_and_namespace_isolation():
    result = invoke(Client, lambda c: {"input_tokens": 11, "output_tokens": 7},
                    policy=CallPolicy(), namespace="other", task="vision", model="fake", usage=lambda r:r)
    assert result["input_tokens"] == 11
    assert CallLog("test").calls_today() == 0
    event = CallLog("other").load()["calls"][0]
    assert (event["task"], event["input_tokens"], event["output_tokens"]) == ("vision", 11, 7)


def test_async_cancellation_closes_client_and_counts_attempt():
    class AsyncClient:
        closed = False
        async def close(self): self.closed = True
    client = AsyncClient()
    async def work(c): raise asyncio.CancelledError()
    async def run():
        with pytest.raises(asyncio.CancelledError):
            await ainvoke(lambda:client, work, policy=CallPolicy(), namespace="test", task="tools", model="fake")
    asyncio.run(run())
    assert client.closed and CallLog("test").calls_today() == 1
    assert CallLog("test").load()["calls"][0]["error"] == "CANCELLED"


def test_error_contract_and_sdk_retry_policy():
    assert error_code(SimpleNamespace(status_code=429)) == "RATE_LIMIT"
    assert CallPolicy().sdk_options() == {"timeout":30, "max_retries":0}
    with pytest.raises(ValueError): CallPolicy(timeout_seconds=0)


def test_cleanup_failure_does_not_hide_primary_result_or_exception():
    class BrokenClose(Client):
        def close(self): raise RuntimeError("private provider details")
    assert call(BrokenClose()) == 1
    def fail(c): raise TimeoutError("original")
    with pytest.raises(TimeoutError, match="original"):
        call(BrokenClose(), fail)
