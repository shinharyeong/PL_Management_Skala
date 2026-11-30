"""시나리오 재실행이 새 업무 제출을 반려하지 않는지 실제 DB·파일·API 없이 검증한다."""
from copy import deepcopy
import json
import unittest
from unittest.mock import MagicMock, Mock, patch

import seed_scenario as subject


def replacement_fixture() -> tuple[dict, dict]:
    """58건 사전 영수증과 대체 가능한 기존 57번 조회 결과를 메모리로 구성한다.

    Args: 없음. Returns: 원본 영수증·현재 DB 행. Raises: 없음. Side Effects: 없음.
    """
    receipt = {'maxId': 58, 'count': 58, 'rows': [
        {'id': sid, 'status': 'PENDING' if sid in (57, 58) else 'APPROVED',
         'source_sha256': 'a' * 64, 'source_object_key': f'original/{sid}.xlsx'}
        for sid in range(1, 59)]}
    current = {**receipt['rows'][56], 'request_id': 14, 'organization_id': 1,
               'year': 2026, 'month': 11, 'type': 'MONTHLY_ACTUAL'}
    return receipt, current


class PendingReplacementTests(unittest.TestCase):
    """반려 전 전체 허용 범위·원천·현재 상태 검사를 메모리 대역으로 확인한다."""

    def invoke_guard(self, receipt: dict, rows: list[dict]) -> list[str]:
        """원본 파일과 조회 연결을 대역으로 바꾼 뒤 실제 사전 검증을 실행한다.

        Args: receipt 원본 영수증, rows 현재 조회 행.
        Returns: 검증된 ID 목록. Raises: 검증 오류를 전달한다. Side Effects: 대역만 호출한다.
        """
        work = MagicMock()
        work.__truediv__.return_value.read_text.return_value = json.dumps(receipt)
        db = MagicMock()
        db.__enter__.return_value = db
        db.execute.return_value.fetchall.return_value = rows
        with patch.object(subject, 'WORK', work), patch.object(subject, 'connect', return_value=db) as connect:
            result = subject.validate_pending_replacements([{'id': '57', 'status': 'PENDING'}], '14', 1, 11)
        connect.assert_called_once_with()
        self.assertEqual(db.execute.call_count, 1)
        self.assertTrue(db.execute.call_args.args[0].lstrip().startswith('SELECT'))
        return result

    def test_no_pending_does_not_read_receipt_or_database(self) -> None:
        """기존 대체 대상이 없으면 영수증·DB를 추가로 읽지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 불필요한 접근. Side Effects: 대역만 호출한다.
        """
        work = MagicMock()
        with patch.object(subject, 'WORK', work), patch.object(subject, 'connect') as connect:
            self.assertEqual(subject.validate_pending_replacements([], '14', 1, 11), [])
        work.__truediv__.assert_not_called()
        connect.assert_not_called()

    def test_original_pending_source_is_allowed(self) -> None:
        """원래 대기 상태·원천 해시·11월 범위가 일치하는 57번만 허용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 허용 대상 이탈. Side Effects: 대역만 호출한다.
        """
        receipt, row = replacement_fixture()
        self.assertEqual(self.invoke_guard(receipt, [row]), ['57'])

    def test_new_pending_mixed_with_original_stops_before_reads(self) -> None:
        """허용된 57번과 새 업무 제출이 섞이면 어떤 반려도 하기 전에 중단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 새 제출 허용. Side Effects: 대역만 호출한다.
        """
        work = MagicMock()
        with patch.object(subject, 'WORK', work), patch.object(subject, 'connect') as connect:
            with self.assertRaisesRegex(RuntimeError, 'UNAUTHORIZED_PENDING_REPLACEMENT'):
                subject.validate_pending_replacements([
                    {'id': '57', 'status': 'PENDING'}, {'id': '120', 'status': 'PENDING'}], '14', 1, 11)
        work.__truediv__.assert_not_called()
        connect.assert_not_called()

    def test_changed_source_or_scope_is_rejected(self) -> None:
        """원천·상태·연월·조직·요청 중 하나라도 바뀌면 반려 대상에서 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 변경된 원본 허용. Side Effects: 대역만 호출한다.
        """
        receipt, row = replacement_fixture()
        changes = {'status': 'APPROVED', 'source_sha256': 'b' * 64, 'source_object_key': 'changed.xlsx',
                   'year': 2027, 'month': 10, 'organization_id': 2, 'request_id': 15, 'type': 'ANNUAL_PLAN'}
        for key, value in changes.items():
            with self.subTest(field=key), self.assertRaisesRegex(RuntimeError, 'ORIGINAL_PENDING_SOURCE_CHANGED'):
                self.invoke_guard(receipt, [{**row, key: value}])

    def test_missing_or_nonpending_original_receipt_stops(self) -> None:
        """사전 영수증이 없거나 당시 대기가 아니었던 행은 대체하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 사전 증거 없는 반려 허용. Side Effects: 대역만 호출한다.
        """
        receipt, row = replacement_fixture()
        changed = deepcopy(receipt)
        changed['rows'][56]['status'] = 'APPROVED'
        with self.assertRaisesRegex(RuntimeError, 'ORIGINAL_PENDING_RECEIPT_REQUIRED'):
            self.invoke_guard(changed, [row])
        work = MagicMock()
        work.__truediv__.return_value.read_text.side_effect = FileNotFoundError()
        with patch.object(subject, 'WORK', work), patch.object(subject, 'connect') as connect:
            with self.assertRaisesRegex(RuntimeError, 'ORIGINAL_PENDING_RECEIPT_REQUIRED'):
                subject.validate_pending_replacements([{'id': '57', 'status': 'PENDING'}], '14', 1, 11)
        connect.assert_not_called()

    def test_complete_submission_does_not_reject_new_pending(self) -> None:
        """적재 본 흐름에서도 새 대기 제출은 POST·파일 생성 전에 중단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 새 제출 반려·쓰기. Side Effects: 대역만 호출한다.
        """
        api = Mock(return_value={'items': [{'id': '120', 'status': 'PENDING'}]})
        db = MagicMock()
        db.__enter__.return_value = db
        db.execute.return_value.fetchone.return_value = None
        work = MagicMock()
        with patch.object(subject, 'call', api), patch.object(subject, 'connect', return_value=db), \
                patch.object(subject.model, 'workbook_bytes', return_value=b'fixture'), patch.object(subject, 'WORK', work):
            with self.assertRaisesRegex(RuntimeError, 'UNAUTHORIZED_PENDING_REPLACEMENT'):
                subject.complete_submission('planner', 'organization', {'id': '14'}, 'D100', 1, 11, False)
        self.assertEqual(api.call_count, 1)
        self.assertEqual(api.call_args.args[0], 'GET')
        work.__truediv__.assert_not_called()


if __name__ == '__main__':
    unittest.main()
