"""합성 이력의 시간 인과·연도 연결·단위·원본 재현성과 기본 모드 무쓰기를 검사한다."""
from __future__ import annotations

import hashlib
import json
from unittest.mock import MagicMock, patch

import pytest

import history_model as model
import seed_history as seed
import verify_history as verify


def test_ott_deferred_recognition_closes_without_duplicate_profit() -> None:
    """이연 한 건의 음수·부분·잔여 회수가 전체 손익을 부풀리지 않는지 검사한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 원인 금액·사건ID 불일치. Side Effects: 없음.
    """
    for year, expected in ((2024, [-15, 5, 0, 10]), (2025, [-20, 8, 0, 12])):
        causes = [model.events(year, "F1000", "제휴상품", month) for month in (5, 6, 7, 8)]
        assert [sum(item["delta"] for item in group) for group in causes] == expected
        assert len({item["id"] for group in causes for item in group}) == 1
        assert sum(expected) == 0


def test_forecast_does_not_know_future_partial_delay() -> None:
    """5월 추정은 전액6월을 예상하고 6월 실적회신 뒤에만 8월잔여로 바뀌는지 검사한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 미래정보 혼입. Side Effects: 없음.
    """
    assert model.forecast_delta(2024, "F1000", "제휴상품", 6, 4) == 0
    assert model.forecast_delta(2024, "F1000", "제휴상품", 6, 5) == 15
    assert model.forecast_delta(2024, "F1000", "제휴상품", 8, 5) == 0
    assert model.forecast_delta(2024, "F1000", "제휴상품", 8, 6) == 10
    assert model.forecast_delta(2024, "F1000", "제휴상품", 8, 7) == 10


def test_cross_year_case_has_one_identity_and_zero_net_effect() -> None:
    """연도 경계를 넘는 동일 정산의 차이를 보존한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 연결·금액 오류. Side Effects: 없음.
    """
    before = model.events(2024, "F1000", "제휴상품", 12)[0]
    after = model.events(2025, "F1000", "제휴상품", 1)[0]
    assert before["id"] == after["id"] == "OTT-2024-12-CROSS"
    assert before["delta"] + after["delta"] == 0
    assert "2025년 1월" in before["text"]
    assert after["category"] == "deferral_realized"


def test_every_scope_is_positive_complete_and_uses_exact_units() -> None:
    """모든260제출의예상셀범위와소수없는원단위를확인한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 누락·음수·단위 오류. Side Effects: 없음.
    """
    count = 0
    for year in model.YEARS:
        for code, _ in model.ORGS:
            for close in range(13):
                cells = verify.expected_cells(year, code, close)
                assert len(cells) == (96 if close == 0 else 192)
                assert all(value >= 0 and value % 1000 == 0 for value in cells.values())
                count += len(cells)
    assert count == 48_000


def test_recurring_effect_is_only_in_forecasts_after_becoming_known() -> None:
    """AI 전환율 부진이 확인되기 전의 잔여 추정에는 반영되지 않음을 검사한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 인지시점 오류. Side Effects: 없음.
    """
    assert model.forecast_delta(2025, "F25", "솔루션/수주", 12, 5) == 0
    assert model.forecast_delta(2025, "F25", "솔루션/수주", 12, 6) == -4
    answer, category = model.explanation(2025, "F25", "솔루션/수주", 6, "ACTUAL", 6)
    assert "2026년 목표" in answer and category == "recurring_gap"


def test_normalization_does_not_reverse_historical_expense() -> None:
    """5월 정상화가 3·4월의 실제 초과 비용을 상쇄하지 않음을 검사한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 비용상쇄 오류. Side Effects: 없음.
    """
    events = [model.events(2024, "F37", "일반광고비", month)[0] for month in (3, 4, 5)]
    assert [event["delta"] for event in events] == [4, 4, 0]
    assert events[1]["category"] == "temporary_persistent"
    assert "소급 제거하지 않습니다" in model.review_note(2024, "F37", "일반광고비", 5, "ACTUAL", 5)


def test_workbook_bytes_are_repeatable_and_generator_state_restored() -> None:
    """서로다른연도생성후에도원본해시와공통생성기전역상태를보존한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 재현성·전역복원 오류. Side Effects: 메모리에서 XLSX만 생성.
    """
    first = model.workbook_bytes(2024, "F1000", 5)
    model.workbook_bytes(2025, "F25", 12)
    second = model.workbook_bytes(2024, "F1000", 5)
    assert hashlib.sha256(first).digest() == hashlib.sha256(second).digest()


@pytest.mark.parametrize("year,code,month,close", [(2026, "F1000", 1, 1), (2024, "UNKNOWN", 1, 1), (2024, "F1000", 0, 1), (2024, "F1000", 1, 13)])
def test_invalid_generation_scope_is_rejected(year: int, code: str, month: int, close: int) -> None:
    """허용연도·조직·월외의생성을거부한다.

    Args: 잘못된범위. Returns: 없음. Raises: AssertionError: 검증누락. Side Effects: 없음.
    """
    with pytest.raises(ValueError):
        model.validate_scope(year, code, month, close)


def test_default_command_never_invokes_writer() -> None:
    """기본 CLI가읽기점검만하고준비·업로드·파일쓰기함수를호출하지않는지검사한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 쓰기호출발생. Side Effects: mock 및 stdout만.
    """
    with patch("sys.argv", ["seed_history.py"]), patch.object(seed, "preflight", return_value={"writes": 0}), \
            patch.object(seed, "run_phase") as writer, patch.object(seed, "checkpoint") as file_writer:
        seed.main()
        writer.assert_not_called()
        file_writer.assert_not_called()


def test_conflicting_pending_submission_blocks_prepare_before_snapshot_or_write() -> None:
    """다른미완료제출이있으면원본스냅샷파일작성전부터중단한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: guard누락. Side Effects: mock만.
    """
    with patch.object(seed, "preflight", return_value={"conflicts": [{"id": 1}]}), \
            patch.object(seed, "checkpoint") as write, patch.object(seed.api, "connect") as db:
        with pytest.raises(RuntimeError, match="UNRELATED_PENDING"):
            seed.prepare()
        write.assert_not_called()
        db.assert_not_called()


def test_upload_name_matches_business_contract_not_receipt_name() -> None:
    """실제 업로드 규칙과 로컬 영수증 이름을 혼동한 회귀를 방지한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 파일명 불일치. Side Effects: 없음.
    """
    assert seed.source_filename(2024, "D100", 0) == "D100_2024-PLAN.xlsx"
    assert seed.source_filename(2025, "F1000", 12) == "F1000_2025-12.xlsx"


def test_zero_gap_followup_uses_request_then_org_reply() -> None:
    """차이가 없는 OTT 대기 월의 후속 답변을 공식 요청·회신 순서로 만든다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 요청 누락·역할·순서 오류. Side Effects: mock 호출만.
    """
    connection = MagicMock()
    db = connection.__enter__.return_value
    db.execute.return_value.fetchall.return_value = [{"id": 9, "name": "제휴상품", "answer": None, "verdict": None, "requested_at": None}]
    with patch.object(seed.api, "connect", return_value=connection), patch.object(seed.api, "call", side_effect=[{"stateToken": "before"}, {}, {"stateToken": "after"}, {}]) as call:
        seed.ensure_followup_replies("planner", "org", 100, 2024, "F1000", 7)
    assert [(c.args[0], c.args[1], c.args[2]) for c in call.call_args_list] == [
        ("GET", "/review-items/9", "planner"), ("POST", "/review-items/actions", "planner"),
        ("GET", "/review-items/9", "org"), ("PUT", "/review-items/9/answer", "org")]
    assert call.call_args_list[1].args[3]["action"] == "REQUEST_EXPLANATION"
    assert "OTT-2024-05-A" in call.call_args_list[-1].args[3]["answer"]
    assert "미반영 10억원" in call.call_args_list[-1].args[3]["answer"]


def test_existing_followup_reply_is_never_overwritten() -> None:
    """재실행 시 이미 입력된 후속 소명을 수정하지 않는다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 기존 답변 변경. Side Effects: mock 호출만.
    """
    connection = MagicMock()
    connection.__enter__.return_value.execute.return_value.fetchall.return_value = [
        {"id": 9, "name": "제휴상품", "answer": "기존 답변", "verdict": "ACCEPTED", "requested_at": None}]
    with patch.object(seed.api, "connect", return_value=connection), patch.object(seed.api, "call") as call:
        seed.ensure_followup_replies("planner", "org", 100, 2024, "F1000", 7)
        call.assert_not_called()


def test_existing_year_and_early_close_texts_keep_original_bytes() -> None:
    """이미 작성한 연도·마감 범위의 회신과 검토 메모를 변경 전 전체 해시와 대조한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 기존 원문 변경. Side Effects: 메모리 문자열만 생성.
    """
    texts = []
    for year in model.YEARS:
        for code, _ in model.ORGS:
            for close in range(13 if year == 2024 else 5):
                for item in model.ITEMS:
                    for month in range(1, 13):
                        scenarios = ["PLAN"] + (["ACTUAL" if month <= close else "ESTIMATE"] if close else [])
                        for scenario in scenarios:
                            texts.append([year, code, item, month, scenario, close,
                                model.explanation(year, code, item, month, scenario, close),
                                model.review_note(year, code, item, month, scenario, close)])
    assert len(texts) == 32_640
    digest = hashlib.sha256(json.dumps(texts, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    assert digest == "cabff8d0742c3aebe7a8da8a3ab6a16904cdc78bf564958ab07de1164194e851"


def test_comparison_context_is_limited_to_new_actual_event_replies() -> None:
    """새 마감의 실제 사건 회신만 PLAN 기준을 명시하고 재제출 비교와 구분한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 범위 확장·비교 기준 혼동. Side Effects: 메모리만.
    """
    for month, expected in ((5, -20), (6, 8), (7, 0), (8, 12)):
        answer, category = model.explanation(2025, "F1000", "제휴상품", month, "ACTUAL", month)
        note = model.review_note(2025, "F1000", "제휴상품", month, "ACTUAL", month)
        for text in (answer, note):
            assert f"2025년 {month}월 확정 연간계획 대비 당월 실적(PLAN)" in text
            assert f"당월 차이는 {expected:+d}억원" in text
            assert "PREVIOUS 비교는 이 회신의 비교 기준이 아닙니다" in text
            assert "원금·반영액·잔여 예정액은 각각의 시점으로 구분" in text
            assert len(text) < 1000
        assert category == ("deferral_realized" if month == 8 else "deferral_pending")
        actual = model.amount(2025, "F1000", "제휴상품", month, "ACTUAL", month)
        plan = model.amount(2025, "F1000", "제휴상품", month, "PLAN", month)
        assert (actual - plan) * 1000 == expected * model.WON
    for scenario, item in (("PLAN", "제휴상품"), ("ESTIMATE", "제휴상품"), ("ACTUAL", "급여")):
        answer, _ = model.explanation(2025, "F1000", item, 6, scenario, 5)
        note = model.review_note(2025, "F1000", item, 6, scenario, 5)
        assert "비교 기준은" not in answer
        assert "비교 기준은" not in note


def test_comparison_context_does_not_change_any_workbook_hash() -> None:
    """소명 비교 가정 보강 전 260개 XLSX의 해시 목록과 전수 일치하는지 확인한다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 재무 원천 파일 변경. Side Effects: 메모리 XLSX만 생성.
    """
    workbooks = [[year, code, close, hashlib.sha256(model.workbook_bytes(year, code, close)).hexdigest()]
                 for year in model.YEARS for code, _ in model.ORGS for close in range(13)]
    assert len(workbooks) == 260
    digest = hashlib.sha256(json.dumps(workbooks, separators=(",", ":")).encode()).hexdigest()
    assert digest == "46bde80c6129b1bc638bcaa4415dbd50a80da444d864d6df39ebb6a9f7a8e314"
