"""급여 메타데이터 정규화의 범위·재실행·금액 변경 차단을 DB 없이 검증한다."""
from contextlib import ExitStack
from copy import deepcopy
import unittest
from unittest.mock import MagicMock, Mock, patch

import normalize_metadata as subject


def fixture() -> tuple[list[dict], dict]:
    """정확한 신규 61행과 변경 금지 지문을 메모리에서 구성한다.

    Args: 없음. Returns: 제출 목록과 스냅샷. Raises: 없음. Side Effects: 없음.
    """
    expected = [{"id": sid} for sid in range(59, 120)]
    snapshot = {"sources": [{"id": sid, "source_sha256": "frozen"} for sid in range(59, 120)],
                "targetLines": [{"id": sid + 1000, "submission_id": sid, "cost_type": subject.OLD_TYPE,
                                 "source_sheet": "OpEx_세부"} for sid in range(59, 120)],
                "financialValues": {"count": 100, "sha256": "amounts"},
                "otherLines": {"count": 500, "sha256": "originals"},
                "allSubmissions": {"count": 119, "sha256": "sources"}}
    return expected, snapshot


class NormalizeMetadataTests(unittest.TestCase):
    """DB·파일 쓰기를 모두 대역으로 격리하고 실제 실행 경계만 검사한다."""

    def test_expected_after_changes_only_cost_type(self) -> None:
        """예상 완료 사본은 급여 분류만 바꾸고 원본·금액은 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 범위 이탈. Side Effects: 없음.
        """
        _, before = fixture()
        untouched = deepcopy(before)
        after = subject.normalized(before)
        self.assertEqual(before, untouched)
        for line in after["targetLines"]:
            self.assertEqual(line["cost_type"], subject.NEW_TYPE)
            line["cost_type"] = subject.OLD_TYPE
        self.assertEqual(after, before)

    def test_mixed_before_is_not_a_valid_audit(self) -> None:
        """일부만 변경된 상태를 새 사전 감사로 승인하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 혼합 상태 허용. Side Effects: 없음.
        """
        _, before = fixture()
        before["targetLines"][0]["cost_type"] = subject.NEW_TYPE
        with self.assertRaisesRegex(ValueError, "NORMALIZATION_INVALID_BEFORE"):
            subject.normalized(before)

    def execute_fake(self, snapshots: list[dict], previous: dict | None) -> tuple[dict, MagicMock, Mock]:
        """실제 apply 흐름을 모의 DB·감사 파일로 실행한다.

        Args: snapshots 조회 결과 순서, previous 기존 감사 또는 없음.
        Returns: 실행 결과·DB 대역·감사 저장 대역.
        Raises: apply 검증 오류를 전달한다. Side Effects: 메모리 대역만 호출한다.
        """
        expected, before = fixture()
        connection = MagicMock()
        connection.__enter__.return_value = connection
        connection.execute.return_value.fetchall.return_value = [{"id": line["id"]} for line in before["targetLines"]]
        before_path, after_path = Mock(), Mock()
        before_path.exists.return_value = previous is not None
        before_path.read_text.return_value = subject.encoded(previous).decode()
        after_path.exists.return_value = False
        with ExitStack() as stack:
            stack.enter_context(patch.object(subject, "read_receipts", return_value=({}, {})))
            stack.enter_context(patch.object(subject, "expected_submissions", return_value=expected))
            stack.enter_context(patch.object(subject, "connect", return_value=connection))
            stack.enter_context(patch.object(subject, "snapshot", side_effect=snapshots))
            stack.enter_context(patch.object(subject, "BEFORE_PATH", before_path))
            stack.enter_context(patch.object(subject, "AFTER_PATH", after_path))
            writer = stack.enter_context(patch.object(subject, "write_once"))
            result = subject.apply()
        return result, connection, writer

    def test_first_apply_updates_exact_ids_after_before_audit(self) -> None:
        """최초 실행은 61개 명시 ID만 수정하고 전후 감사를 남긴다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 대상·감사 불일치. Side Effects: 대역만 호출.
        """
        _, before = fixture()
        result, db, writer = self.execute_fake([before, subject.normalized(before)], None)
        self.assertEqual(result["changedRows"], 61)
        self.assertEqual(writer.call_count, 2)
        update = db.execute.call_args_list[1]
        self.assertIn("UPDATE financial_line SET cost_type", update.args[0])
        self.assertEqual(update.args[1][1], [line["id"] for line in before["targetLines"]])
        self.assertTrue(all(sid > 58 for sid in update.args[1][2]))

    def test_matching_after_without_receipt_recovers_as_noop(self) -> None:
        """commit 후 완료 감사 저장이 끊겼어도 일치하는 DB만 noop로 복구한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 재수정 발생. Side Effects: 대역만 호출.
        """
        expected, before = fixture()
        previous = {"rule": subject.RULE, "label": subject.model.LABEL, "expectedSubmissions": expected, "snapshot": before}
        result, db, writer = self.execute_fake([subject.normalized(before)], previous)
        self.assertEqual(result["changedRows"], 0)
        self.assertEqual(db.execute.call_count, 1)
        self.assertEqual(writer.call_count, 1)

    def test_amount_change_aborts_before_success(self) -> None:
        """분류 변경 뒤 금액 지문이 다르면 성공 감사 없이 트랜잭션 오류로 종료한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 금액 변경 허용. Side Effects: 대역만 호출.
        """
        _, before = fixture()
        changed = subject.normalized(before)
        changed["financialValues"]["sha256"] = "unexpected-amount-change"
        with self.assertRaisesRegex(ValueError, "NORMALIZATION_CHANGED_PROTECTED_DATA"):
            self.execute_fake([before, changed], None)


if __name__ == "__main__":
    unittest.main()
