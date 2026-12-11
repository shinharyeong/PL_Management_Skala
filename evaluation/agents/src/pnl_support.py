"""P&L 평가 실행의 호출 집계와 합성 HTTP 응답 확인."""
from dataclasses import dataclass, field


@dataclass
class Audit:
    model_calls: int = 0
    total_tokens: dict = field(default_factory=lambda: {"inputTokens": 0, "outputTokens": 0})


def http_json(response, expected):
    if response.status_code != expected:
        raise AssertionError(f"HTTP {response.request.url.path}: expected {expected}, observed {response.status_code}")
    return response.json()
