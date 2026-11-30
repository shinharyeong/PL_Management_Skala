"""추론 원문 없이 실제 실행·계약 검증 상태를 보고서 품질 진단으로 정리한다."""
from __future__ import annotations

import json
from typing import Any

from langchain_core.messages import ToolMessage

from .assistant_core import FINISH_ERRORS

SAFE_CODES = frozenset(FINISH_ERRORS) | {
    "INVALID_TOOL_ARGUMENTS", "MODEL_TIMEOUT", "MODEL_CONNECT_TIMEOUT", "MODEL_CONNECTION_FAILED",
    "MODEL_RATE_LIMIT", "MODEL_AUTH_FAILED", "MODEL_FAILED", "MODEL_CALL_ID_INVALID", "MODEL_NOT_CONFIGURED",
    "DAILY_CALL_LIMIT", "TOOL_FAILURE", "TOOL_RETURNED_ERROR", "RESPONSE_SIZE_LIMIT", "REPORT_SECTIONS_PENDING",
}
COMPLETION_REASONS = frozenset({
    "COMPLETED", "NEEDS_INPUT", "MODEL_UNAVAILABLE", "MODEL_TIMEOUT", "MODEL_OUTPUT_LIMIT",
    "MODEL_CALL_LIMIT", "TOOL_CALL_LIMIT", "TIME_LIMIT", "TOOL_FAILURE", "VALIDATION_FAILED", "RESPONSE_SIZE_LIMIT",
})


def execution_diagnostics(state: dict[str, Any], response: dict[str, Any]) -> dict[str, Any]:
    """검증 결과의 실제 개수와 고정 오류 코드만 공개 진단으로 만든다.

    Args: state 실행 횟수·메시지·시계, response 최종 크기 검증을 거친 공개 응답.
    Returns: 근거·요구 개수, 실행 종료 이유와 의미 검증 미수행 표시.
    Raises: 없음. 내부 메시지의 JSON 파싱 오류는 진단에서 제외한다.
    Side Effects: 단조 시계를 읽으며 원문 요청·모델 인자·비밀을 기록하거나 재전송하지 않는다.
    """
    codes = []
    for message in state.get("messages", []):
        if not isinstance(message, ToolMessage) or not isinstance(message.content, str):
            continue
        try:
            value = json.loads(message.content)
        except (ValueError, TypeError):
            continue
        if isinstance(value, dict) and isinstance(value.get("code"), str) and value["code"] in SAFE_CODES:
            codes.append(value["code"])
    failure = state.get("failure_code")
    if isinstance(failure, str) and failure in SAFE_CODES:
        codes.append(failure)
    observations = response.get("observations", [])
    failed = sum(item.get("status") == "ERROR" for item in observations)
    if failed:
        codes.append("TOOL_RETURNED_ERROR")
    brief = response.get("brief") or {}
    requirements = brief.get("requirements", [])
    answered = sum(item.get("status") == "ANSWERED" for item in requirements)
    reason = state.get("completion_reason")
    if response.get("status") in {"COMPLETED", "NEEDS_INPUT"} and not state.get("capability_partial_restored"):
        reason = response["status"]
    elif reason not in COMPLETION_REASONS:
        reason = "MODEL_UNAVAILABLE" if response.get("mode") == "UNAVAILABLE" else "VALIDATION_FAILED"
    if state.get("response_size_limit"):
        reason = "RESPONSE_SIZE_LIMIT"
        codes.append("RESPONSE_SIZE_LIMIT")
    elapsed = max(0, round((state["clock"]() - state["started_at"]) * 1000))
    return {
        "modelCalls": state.get("model_count", 0), "toolCalls": len(response.get("toolCalls", [])),
        "elapsedMs": min(elapsed, 180000), "plannedRequirements": len(requirements),
        "answeredRequirements": answered, "unresolvedRequirements": len(requirements) - answered,
        "successfulObservations": len(observations) - failed, "failedObservations": failed,
        "citationCount": len(response.get("citations", [])), "validationCodes": list(dict.fromkeys(codes))[:12],
        "completionReason": reason, "semanticValidation": "NOT_PERFORMED",
    }
