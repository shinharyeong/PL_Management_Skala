"""실제 외부 모델 없이 Provider가 공통 한도·사용량·연결 종료를 사용하는지 검증한다."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from llm_runtime.usage import CallLog
from goal_agent.config import Config
from goal_agent.provider import Provider, ModelUnavailable


class ProviderRuntimeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self): CallLog.clear()

    async def test_provider_counts_tokens_closes_and_blocks_next_call(self):
        clients = []
        class Client:
            def __init__(self, **options):
                self.options = options
                self.closed = False
                self.responses = self
                clients.append(self)
            async def create(self, **arguments):
                self.arguments = arguments
                output = SimpleNamespace(model_dump=lambda **kw: {
                    "type":"function_call", "call_id":"1", "name":"finish", "arguments":"{}"})
                return SimpleNamespace(status="completed", output=[output],
                    usage=SimpleNamespace(input_tokens=11, output_tokens=7))
            async def close(self): self.closed = True
        with patch("goal_agent.provider.AsyncOpenAI", Client):
            provider = Provider(Config(api_key="fake", daily_call_limit=1, model_timeout_seconds=42))
            reply = await provider.generate([], [])
            self.assertEqual(reply["usage"]["inputTokens"], 11)
            with self.assertRaisesRegex(ModelUnavailable, "호출 한도"):
                await provider.generate([], [])
        self.assertEqual(len(clients), 1)
        self.assertTrue(clients[0].closed)
        self.assertEqual(clients[0].options["timeout"], 42)
        self.assertEqual(clients[0].options["max_retries"], 0)
        self.assertFalse(clients[0].arguments["store"])
        self.assertEqual(CallLog("goal-agent").calls_today(), 1)
        event = CallLog("goal-agent").load()["calls"][0]
        self.assertEqual((event["task"], event["output_tokens"]), ("executive_tools", 7))
