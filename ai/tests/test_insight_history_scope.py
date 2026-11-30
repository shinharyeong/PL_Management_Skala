"""후적재 과거 자료의 업무 시점과 실행 지식 시점을 분리하는 조회 계약을 검사한다."""
from datetime import datetime, timezone
from unittest.mock import Mock

import pytest
from pydantic import ValidationError

from app.api.insight import TrackRequest
from app.insight.tracking import PgTrackStore


def test_late_historical_master_uses_business_month_and_frozen_knowledge_cutoff():
    """과거마스터의큰ID를허용하면서동일월수정본·지식마감조건을유지한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 조회계약위반. Side Effects: DB대역만사용.
    """
    connection = Mock(spec=["execute"])
    connection.execute.return_value.fetchone.return_value = (60, 2)
    knowledge = datetime(2026, 11, 30, 12, 0, tzinfo=timezone.utc)
    store = PgTrackStore(connection, knowledge)
    result = store.confirmed_master(2024, 12, 31)
    assert result == {"id": 60, "seq": 2}
    sql, parameters = connection.execute.call_args.args
    assert parameters == (31, 2024, 12, knowledge)
    assert "mv.id <=" not in sql
    assert "(p.year,r.month)<(b.year,b.month)" in sql
    assert "mv.seq<=b.seq" in sql
    assert "mv.created_at<=%s::timestamptz" in sql


def test_missing_allowed_month_is_explicitly_none():
    """미래월·허용되지않은수정본은대체숫자없이없음으로반환한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 잘못된fallback. Side Effects: DB대역만사용.
    """
    connection = Mock(spec=["execute"])
    connection.execute.return_value.fetchone.return_value = None
    assert PgTrackStore(connection).confirmed_master(2027, 1, 31) is None


def test_backend_knowledge_time_requires_timezone_and_remains_fixed():
    """내부요청의실행시각은시간대가필수이며자료조회마다이동하지않는다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 시점누락. Side Effects: 메모리만.
    """
    request = TrackRequest(masterId=31, knowledgeAt="2026-11-30T12:00:00.123456Z")
    store = PgTrackStore(Mock(), request.knowledgeAt)
    assert store.knowledge_at == request.knowledgeAt
    with pytest.raises(ValidationError):
        TrackRequest(masterId=31, knowledgeAt="2026-11-30T12:00:00")


def test_legacy_internal_request_still_gets_single_utc_cutoff():
    """기존호출은호환하되스토어생성시각을한번고정한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 시간대누락. Side Effects: 메모리만.
    """
    request = TrackRequest(masterId=31)
    store = PgTrackStore(Mock(), request.knowledgeAt)
    assert store.knowledge_at.tzinfo is timezone.utc
