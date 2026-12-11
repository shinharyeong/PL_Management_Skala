"""중간 회신의 원문·권한 범위와 비교 인용을 DB·모델 없이 검증한다."""
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import Mock

from app.insight import tracking, service
from test_insight_tracking_scenario import scenario_fixture


def test_verified_middle_reply_is_read_and_sent_without_accepting_forged_scope() -> None:
    """이전 same 회신을 원문으로 재확인하고 다른 조직·조작 인용은 비교 문맥에서 제외한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 범위·인용 검증 실패.
    Side Effects: 합성 조회와 모의 모델만 호출한다.
    """
    store, ai = scenario_fixture()
    first = tracking.run(1, {}, [], store, ai)
    second = tracking.run(2, first["facts"], first["tracks"], store, ai)
    source = deepcopy(store.exps[2][1])
    store.exps[3] = [row for row in store.exps[3] if row["id"] != 101]
    store.followup_explanations = Mock(return_value=[source])
    ai.compare = Mock(wraps=ai.compare)
    tracking.run(3, {}, second["tracks"], store, ai)
    store.followup_explanations.assert_called_once_with(3, [101])
    pair = next(pair for call in ai.compare.call_args_list for pair in call.args[0] if pair["b"]["id"] == "111")
    assert pair["continuityEvidence"] == [{"id": "101", "month": "2026-10", "text": source["text"]}]
    for wrong_scope, forged_quote in ((True, False), (False, True)):
        source["orgId"] = 999 if wrong_scope else 8
        tracks = deepcopy(second["tracks"])
        if forged_quote:
            tracks[0]["followups"][0]["quote"] = "원문에 없는 반영 확인"
        ai.compare.reset_mock()
        tracking.run(3, {}, tracks, store, ai)
        assert all(not pair["continuityEvidence"] for call in ai.compare.call_args_list for pair in call.args[0])


def test_middle_citations_must_use_existing_id_and_literal_quote() -> None:
    """중간 근거 ID·인용이 없거나 조작되면 A/B 인용이 유효해도 same을 채택하지 않는다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 모조 근거 수락.
    Side Effects: 순수 함수만 호출한다.
    """
    evidence = [{"id": "101", "month": "2026-10", "text": "일부 반영했고 남은 부분은 다음 정산 예정입니다."}]
    result = {"result": "same", "verified": True, "issues": [],
              "continuityCitations": [{"id": "101", "quote": "남은 부분은 다음 정산 예정"}]}
    assert service.validate_continuity(result, evidence)["result"] == "same"
    for citations in ([], [{"id": "missing", "quote": "남은 부분"}], [{"id": "101", "quote": "모두 반영 완료"}]):
        invalid = service.validate_continuity({**result, "continuityCitations": citations}, evidence)
        assert invalid["result"] == "unsure" and invalid["verified"] is False
    assert result["result"] == "same"


def test_diagnostic_records_change_after_continuity_validation(monkeypatch):
    """중간 인용 검증 후 유보로 바뀌어도 모델의 최초 판단을 보존한다."""
    from app.services import llm
    a = 'A정산 검수 지연으로 매출이 이연됐습니다.'
    b = 'A정산 검수 지연분을 반영했습니다.'
    monkeypatch.setattr(llm, 'ask_json', lambda *args, **kwargs: llm.JsonReply({
        'result': 'same', 'quoteA': a, 'quoteB': b, 'commonCause': 'A정산 검수 지연',
        'reason': '같은 정산의 검수 지연분이다.', 'continuityCitations': [],
    }, 1, 1))
    out = service.compare([{'a': {'id': 'a', 'text': a}, 'b': {'id': 'b', 'text': b},
                           'continuityEvidence': [{'id': 'middle', 'text': '일부 반영하고 잔액이 남았습니다.'}]}])['results'][0]
    assert out['modelResult'] == 'same' and out['result'] == 'unsure'
    assert out['validationChanged'] is True and out['verified'] is False
    assert out['issues']


def test_middle_source_query_preserves_business_and_knowledge_scope() -> None:
    """과거 중간 회신을 읽을 때 수락·승인·실적·업무월·수정본·지식시각 조건을 유지한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: SQL 범위 누락.
    Side Effects: DB 연결 대신 메모리 조회 대역만 사용한다.
    """
    connection = SimpleNamespace(execute=Mock(return_value=SimpleNamespace(fetchall=lambda: [(101, "실제 회신", 1001, 41, 2026, 10, 8)])))
    result = tracking.PgTrackStore(connection).followup_explanations(3, [101])
    sql, params = connection.execute.call_args.args
    assert result[0]["month"] == "2026-10" and result[0]["scenario"] == "ACTUAL"
    for condition in ("re.verdict='ACCEPTED'", "s.status='APPROVED'", "ri.scenario='ACTUAL'", "(ri.year,ri.month)<=(b.year,b.month)",
                      "ms.organization_id=s.organization_id", "m.created_at<=%s", "m.seq<=b.seq", "re.id=ANY(%s)"):
        assert condition in sql
    assert params[:2] == (3, [101])
