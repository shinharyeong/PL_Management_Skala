"""추적 추출의 출력 한도 복구·ID 전량 계약·HTTP 실패 의미를 DB 없이 검증한다."""
import asyncio
from copy import deepcopy
import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

from app.api import insight
from app.insight import service, tracking
from app.services import llm


def items(count: int) -> list[dict]:
    """원본과 관계없는 추출 입력을 메모리에서 만든다.

    Args: count 항목 수. Returns: 고유 ID·본문·월을 가진 합성 목록.
    Raises: 없음. Side Effects: 없음.
    """
    return [{"id": str(index + 1), "text": "합성 정산은 다음 달 반영 예정입니다.", "month": "2025-04"} for index in range(count)]


def reply_for(payload: str) -> llm.JsonReply:
    """요청된 모든 합성 ID에 완료 결과를 만든다.

    Args: payload 모델 요청 JSON. Returns: 완성된 응답 대역.
    Raises: JSONDecodeError: 테스트 입력 오류. Side Effects: 없음.
    """
    return llm.JsonReply({"items": [{"id": row["id"], "claimType": "NONE"} for row in json.loads(payload)]}, 10, 20)


def test_length_error_splits_batch_without_losing_reordering_or_mutating_inputs(monkeypatch):
    """긴 배치만 재시도하고 입력 전체를 원래 ID 순서로 보존한다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 누락·범위 위반.
    Side Effects: 모델·파일·DB를 호출하지 않고 메모리 대역만 사용한다.
    """
    source = items(20)
    before = deepcopy(source)
    calls = []

    def ask(settings, system, payload, *, max_tokens, task):
        """다섯 항목을 넘는 출력에만 길이 실패를 재현한다.

        Args: settings/system/payload/max_tokens 모델 계약. Returns: 완료 응답.
        Raises: ModelOutputLimitError: 다섯 항목 초과. Side Effects: 메모리 호출 기록.
        """
        count = len(json.loads(payload))
        calls.append((count, max_tokens))
        if count > 5:
            raise llm.ModelOutputLimitError(10, max_tokens)
        response = reply_for(payload)
        response.data["items"].reverse()
        return response

    monkeypatch.setattr(llm, "ask_json", ask)
    result = insight._extract_track_items(SimpleNamespace(), source)
    assert list(result) == [row["id"] for row in source]
    assert calls == [(20, 4000), (10, 4000), (5, 4000), (5, 4000), (10, 4000), (5, 4000), (5, 4000)]
    assert source == before


def test_single_item_has_one_bounded_larger_retry_and_then_fails(monkeypatch):
    """한 항목은 추론 포함 출력 상한을 한 번만 늘리고 무한 재시도하지 않는다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 재시도 상한 위반.
    Side Effects: 메모리 호출 기록만 사용한다.
    """
    calls = []

    def ask(settings, system, payload, *, max_tokens, task):
        """모든 요청에 길이 실패를 반환한다.

        Args: settings/system/payload/max_tokens 모델 계약. Returns: 없음.
        Raises: ModelOutputLimitError. Side Effects: 메모리 호출 기록.
        """
        calls.append(max_tokens)
        raise llm.ModelOutputLimitError(10, max_tokens)

    monkeypatch.setattr(llm, "ask_json", ask)
    with pytest.raises(llm.ModelOutputLimitError):
        insight._extract_track_items(SimpleNamespace(), items(1))
    assert calls == [4000, 8000]


def test_single_item_can_complete_on_the_larger_output_limit(monkeypatch):
    """단일 항목의 추론 예산 부족을 확장 한 번으로 복구한다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 복구 불일치.
    Side Effects: 메모리 대역만 사용한다.
    """
    calls = []

    def ask(settings, system, payload, *, max_tokens, task):
        """기본 한도만 실패하고 확장 한도에서 완료한다.

        Args: settings/system/payload/max_tokens 모델 계약. Returns: 완료 응답.
        Raises: ModelOutputLimitError: 기본 한도. Side Effects: 메모리 호출 기록.
        """
        calls.append(max_tokens)
        if max_tokens == 4000:
            raise llm.ModelOutputLimitError(10, 4000)
        return reply_for(payload)

    monkeypatch.setattr(llm, "ask_json", ask)
    assert list(insight._extract_track_items(SimpleNamespace(), items(1))) == ["1"]
    assert calls == [4000, 8000]


@pytest.mark.parametrize("data", [
    None, [], {}, {"items": {}}, {"items": [None]}, {"items": [{"id": True, "claimType": "NONE"}, {"id": "2", "claimType": "NONE"}]},
    {"items": [{"id": "1", "claimType": "NONE"}, {"id": "1", "claimType": "NONE"}]},
    {"items": [{"id": "1", "claimType": "NONE"}, {"id": "99", "claimType": "NONE"}]},
    {"items": [{"id": "1", "claimType": "NONE"}, {"id": "2", "claimType": "NONE"}, {"id": "99", "claimType": "NONE"}]},
    {"items": [{"id": "1"}, {"id": "2", "claimType": "NONE"}]},
    {"items": [{"id": "1", "claimType": "UNKNOWN"}, {"id": "2", "claimType": "NONE"}]},
])
def test_duplicate_extra_or_malformed_results_fail_without_retry(monkeypatch, data):
    """입력 ID와 정확히 대응하지 않는 결과를 기본 NONE 주장으로 저장하지 않는다.

    Args: monkeypatch 대역 설정, data 잘못된 응답. Returns: 없음. Raises: AssertionError: 잘못된 결과 채택.
    Side Effects: 메모리 호출 대역만 사용한다.
    """
    call = Mock(return_value=llm.JsonReply(data, 10, 20))
    monkeypatch.setattr(llm, "ask_json", call)
    with pytest.raises(insight.TrackExtractionError):
        insight._extract_track_items(SimpleNamespace(), items(2))
    assert call.call_count == 1


def test_missing_ids_are_asked_again_once_and_merged_in_input_order(monkeypatch):
    """모델이 일부 ID만 빠뜨리면 빠진 항목만 한 번 다시 묻고 전체 결과를 입력 순서로 돌려준다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 재질문 범위·순서 위반.
    Side Effects: 메모리 호출 기록만 사용한다.
    """
    asked = []

    def ask(settings, system, payload, *, max_tokens, task):
        """첫 호출은 마지막 ID를 빠뜨리고 이후에는 요청한 ID를 모두 답한다.

        Args: settings/system/payload/max_tokens 모델 계약. Returns: 응답 대역.
        Raises: 없음. Side Effects: 메모리 호출 기록.
        """
        ids = [row["id"] for row in json.loads(payload)]
        asked.append(ids)
        response = reply_for(payload)
        if len(asked) == 1:
            response.data["items"] = response.data["items"][:-1]
        return response

    monkeypatch.setattr(llm, "ask_json", ask)
    result = insight._extract_track_items(SimpleNamespace(), items(3))
    assert list(result) == ["1", "2", "3"]
    assert asked == [["1", "2", "3"], ["3"]]


def test_ids_missing_again_after_retry_fail_without_default_result(monkeypatch):
    """다시 물어도 빠진 ID는 기본 결과로 채우지 않고 실패하며 재질문은 한 번뿐이다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 무한 재시도·기본값 채택.
    Side Effects: 메모리 호출 대역만 사용한다.
    """
    call = Mock(return_value=llm.JsonReply({"items": [{"id": "1", "claimType": "NONE"}]}, 10, 20))
    monkeypatch.setattr(llm, "ask_json", call)
    with pytest.raises(insight.TrackExtractionError):
        insight._extract_track_items(SimpleNamespace(), items(2))
    assert call.call_count == 2


def test_non_length_model_errors_are_not_retried(monkeypatch):
    """잘못된 완료 JSON과 네트워크 오류는 길이 복구 조건으로 취급하지 않는다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 불필요한 재시도.
    Side Effects: 메모리 호출 대역만 사용한다.
    """
    for failure in [json.JSONDecodeError("invalid", "", 0), RuntimeError("synthetic connection failure")]:
        call = Mock(side_effect=failure)
        monkeypatch.setattr(llm, "ask_json", call)
        with pytest.raises(type(failure)):
            insight._extract_track_items(SimpleNamespace(), items(20))
        assert call.call_count == 1


def test_second_split_failure_does_not_return_the_first_half_as_complete(monkeypatch):
    """앞 절반이 성공했어도 뒤 절반의 실패를 전체 결과로 전파한다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 부분 결과 채택.
    Side Effects: 메모리 대역만 사용하며 가공 캐시를 저장하지 않는다.
    """
    calls = []

    def ask(settings, system, payload, *, max_tokens, task):
        """첫 단일 원문만 성공하는 분할 실패를 만든다.

        Args: settings/system/payload/max_tokens 모델 계약. Returns: 첫 단일 원문 결과.
        Raises: ModelOutputLimitError: 배치 또는 뒤 항목. Side Effects: 메모리 호출 기록.
        """
        batch = json.loads(payload)
        calls.append((len(batch), max_tokens))
        if len(batch) > 1 or batch[0]["id"] == "2":
            raise llm.ModelOutputLimitError(10, max_tokens)
        return reply_for(payload)

    monkeypatch.setattr(llm, "ask_json", ask)
    with pytest.raises(llm.ModelOutputLimitError):
        insight._extract_track_items(SimpleNamespace(), items(2))
    assert calls == [(2, 4000), (1, 4000), (1, 4000), (1, 8000)]


def test_ai_adapter_uses_full_batch_contract(monkeypatch):
    """실제 tracking.Ai 어댑터도 누락 응답을 통과시키지 않는다.

    Args: monkeypatch 대역 설정. Returns: 없음. Raises: AssertionError: 어댑터 우회.
    Side Effects: 설정·모델을 대역으로 치환하며 DB·키 파일을 읽지 않는다.
    """
    monkeypatch.setattr(insight, "get_settings", Mock(return_value=SimpleNamespace(openai_api_key="synthetic")))
    monkeypatch.setattr(llm, "ask_json", Mock(return_value=llm.JsonReply({"items": []}, 0, 0)))
    with pytest.raises(insight.TrackExtractionError):
        insight._ai().extract(items(1))


@pytest.mark.parametrize("failure,status,code", [
    (tracking.MasterNotFoundError("private master identifier"), 404, "요청한 확정 마스터"),
    (llm.ModelOutputLimitError(10, 8000), 502, "INSIGHT_OUTPUT_LIMIT"),
    (insight.TrackExtractionError("private explanation identifier"), 502, "INSIGHT_MODEL_RESULT_INVALID"),
    (json.JSONDecodeError("private model text", "private raw response", 0), 502, "INSIGHT_MODEL_RESULT_INVALID"),
    (ValueError("private comparison/explanation response"), 502, "INSIGHT_MODEL_RESULT_INVALID"),
    (service.Unavailable("사용 불가"), 503, "사용 불가"),
])
def test_track_http_errors_distinguish_source_absence_from_model_failure(monkeypatch, failure, status, code):
    """추출·비교·설명 오류를 원천 부재로 포장하거나 원문·ID를 HTTP에 노출하지 않는다.

    Args: monkeypatch 대역 설정, failure 내부 오류, status 기대 HTTP, code 안전 안내.
    Returns: 없음. Raises: AssertionError: 오류 분류·정보 노출 위반.
    Side Effects: _track 전체를 메모리 대역으로 바꾸며 DB·모델·파일 접근 없음.
    """
    monkeypatch.setattr(insight, "_track", Mock(side_effect=failure))
    with pytest.raises(HTTPException) as result:
        asyncio.run(insight.track(insight.TrackRequest(masterId=1)))
    assert result.value.status_code == status
    assert code in result.value.detail
    assert "private" not in result.value.detail
