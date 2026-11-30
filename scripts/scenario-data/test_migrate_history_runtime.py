"""DB·파일 생성 없이 고정 migration 정합과 허용 변경 범위를 검증한다."""
from __future__ import annotations

from copy import deepcopy
import unittest

import migrate_history_runtime as migration
import verify_history


def snapshot() -> dict:
    """검토된 19개 이력의 형태만 합성하며 업무 데이터는 포함하지 않는다.

    Args: 없음. Returns: 최초 정합 전 상태 사전.
    Raises: 카탈로그 검증 실패. Side Effects: 소스 SQL 읽기만 수행한다.
    """
    contract = migration.migration_contract(migration.catalog())
    history = []
    for name in sorted(set(contract) - {migration.ANSWER_CELLS, migration.REFLECTED}):
        row = {**contract[name], 'script': name, 'installed_rank': len(history) + 1,
               'type': 'SQL', 'success': True, 'installed_on': 'preserved', 'installed_by': 'test', 'execution_time': 1}
        if name == migration.NEW_REVIEW:
            row.update(script=migration.OLD_REVIEW, version='20261130.1400')
        history.append(row)
    return {'history': history, 'columns': deepcopy(migration.MASTER_COLUMNS),
            'viewColumns': ['review_item_id', 'submission_id', 'review_note', 'reviewer_name', 'reviewed_at'],
            'reviewColumns': [], 'answerCells': None, 'actualReflections': None,
            'expectedReflections': {'count': 3, 'sha256': 'approved-current-round-times'},
            'totals': {'financial_value': {'count': 3, 'sha256': 'original-values'},
                       'review_item_without_reflected_at': {'count': 3, 'sha256': 'original-review-values'}},
            'views': {'source': 'original source', 'explanation': 'original view'}}


def completed(before: dict) -> dict:
    """두 검토 SQL이 정상 적용된 결과 형태를 합성한다.

    Args: before: snapshot 결과. Returns: 독립된 사후 사전.
    Raises: 카탈로그 읽기 오류. Side Effects: 소스 읽기만, 입력 변경 없음.
    """
    after = deepcopy(before)
    for row in after['history']:
        if row['script'] == migration.OLD_REVIEW:
            row.update(script=migration.NEW_REVIEW, version='20261130.1600')
    contract = migration.migration_contract(migration.catalog())
    for name in (migration.ANSWER_CELLS, migration.REFLECTED):
        after['history'].append({**contract[name], 'script': name, 'installed_rank': len(after['history']) + 1,
                                 'type': 'SQL', 'success': True, 'installed_on': 'new', 'installed_by': 'test', 'execution_time': 1})
    after.update(reviewColumns=[{'column_name': 'reflected_at', 'data_type': 'timestamp with time zone'}],
                 answerCells=migration.row_fingerprint([]), actualReflections=deepcopy(before['expectedReflections']))
    return after


class MigrationIntegrationTests(unittest.TestCase):
    """검토된 시작·재개 상태와 거부해야 할 이력·원본 변경을 확인한다."""

    def test_exact_catalog_and_known_review_checksum(self) -> None:
        """목적: 적용된 검토뷰 바이트·Flyway checksum을 고정한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 SQL 읽기만.
        """
        contract = migration.migration_contract(migration.catalog())
        self.assertEqual(21, len(contract))
        self.assertEqual(850574338, contract[migration.NEW_REVIEW]['checksum'])
        self.assertEqual(2096787823, contract['V20261130_1300__master_plan_snapshot.sql']['checksum'])

    def test_old_19_requires_only_review_rename_and_two_pending(self) -> None:
        """목적: 기존 19개 상태에서 정확한 정합 범위를 확인한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        self.assertEqual({'rename': True, 'pending': [migration.ANSWER_CELLS, migration.REFLECTED]},
                         migration.migration_plan(before, migration.catalog()))

    def test_renamed_and_partial_migration_can_resume(self) -> None:
        """목적: 번호 정정 뒤 또는 첫 SQL 뒤 중단한 상태만 재개한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        after = completed(snapshot())
        after['history'] = after['history'][:-1]
        after.update(reviewColumns=[], actualReflections=None)
        self.assertEqual({'rename': False, 'pending': [migration.REFLECTED]},
                         migration.migration_plan(after, migration.catalog()))
        after['history'] = after['history'][:-1]
        after['answerCells'] = None
        self.assertEqual({'rename': False, 'pending': [migration.ANSWER_CELLS, migration.REFLECTED]},
                         migration.migration_plan(after, migration.catalog()))

    def test_completed_state_is_noop_and_preserves_original_history(self) -> None:
        """목적: 정상 결과와 재실행 무변경을 검증한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        after = completed(before)
        migration.verify_result(before, after, migration.catalog())
        migration.verify_result(after, deepcopy(after), migration.catalog())
        self.assertEqual(migration.OLD_REVIEW, next(r for r in before['history'] if r['checksum'] == 850574338)['script'])

    def test_unknown_checksum_failed_duplicate_and_unreviewed_version_rejected(self) -> None:
        """목적: 검토하지 않은 이력에 대한 자동 repair를 차단한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        for key, value in (('checksum', 0), ('success', False), ('version', '20261130.9999'), ('type', 'BASELINE')):
            with self.subTest(field=key):
                before = snapshot()
                before['history'][0][key] = value
                with self.assertRaisesRegex(ValueError, 'UNREVIEWED_MIGRATION_HISTORY'):
                    migration.migration_plan(before, migration.catalog())
        before = snapshot()
        before['history'].append(deepcopy(before['history'][0]))
        with self.assertRaisesRegex(ValueError, 'UNREVIEWED_MIGRATION_HISTORY'):
            migration.migration_plan(before, migration.catalog())

    def test_missing_base_or_reflection_without_answer_table_rejected(self) -> None:
        """목적: 누락된 기반 SQL과 검토하지 않은 실행 순서를 거부한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        for name in ('V1__init_schema.sql', migration.ANSWER_CELLS):
            with self.subTest(script=name):
                before = completed(snapshot())
                before['history'] = [r for r in before['history'] if r['script'] != name]
                with self.assertRaisesRegex(ValueError, 'UNREVIEWED_MIGRATION_ORDER'):
                    migration.migration_plan(before, migration.catalog())

    def test_history_schema_disagreement_rejected(self) -> None:
        """목적: 이력만 있고 실제 열·뷰가 없거나 미적용 열이 미리 있는 상태를 거부한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        for key, value in (('columns', []), ('viewColumns', []), ('answerCells', migration.row_fingerprint([])),
                           ('reviewColumns', [{'column_name': 'reflected_at', 'data_type': 'timestamp with time zone'}])):
            with self.subTest(field=key):
                before = snapshot()
                before[key] = value
                with self.assertRaises(ValueError):
                    migration.migration_plan(before, migration.catalog())

    def test_existing_business_values_and_view_changes_rejected(self) -> None:
        """목적: 허용된 reflected_at 외 원본 값·뷰 변경을 검출한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        for key in ('totals', 'views'):
            with self.subTest(field=key):
                after = completed(before)
                after[key] = {}
                with self.assertRaisesRegex(ValueError, 'POST_MIGRATION_DATA_MISMATCH'):
                    migration.verify_result(before, after, migration.catalog())

    def test_wrong_backfill_or_extra_answer_cells_rejected(self) -> None:
        """목적: 승인 상태와 다른 시각 채움 및 새 테이블의 예상 밖 데이터를 거부한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        for key, code in (('actualReflections', 'REFLECTED_BACKFILL_MISMATCH'),
                          ('answerCells', 'ANSWER_CELL_PRESERVATION_MISMATCH')):
            with self.subTest(field=key):
                after = completed(before)
                after[key] = {'count': 1, 'sha256': 'unexpected'}
                with self.assertRaisesRegex(ValueError, code):
                    migration.verify_result(before, after, migration.catalog())

    def test_original_history_install_metadata_must_be_unchanged(self) -> None:
        """목적: 이력 식별자 외 설치 순번·시각 등의 변경을 거부한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        after = completed(before)
        after['history'][0]['installed_on'] = 'rewritten'
        with self.assertRaisesRegex(ValueError, 'ORIGINAL_MIGRATION_HISTORY_CHANGED'):
            migration.verify_result(before, after, migration.catalog())

    def test_legacy_hash_projection_requires_complete_audit_chain(self) -> None:
        """목적: 새 열이 없던 감사·정확 backfill·현재 값 일치에만 옛 행 해시 투영을 허용한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        after = completed(before)
        verify_history.validate_reflection_projection({'count': 1, 'hashes': ['legacy']}, before, after,
                                                       deepcopy(after), migration.catalog())

    def test_projection_rejects_snapshot_that_already_protected_new_column(self) -> None:
        """목적: 새 열 포함 snapshot의 검사 범위를 사후에 줄이지 못하게 한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        after = completed(before)
        with self.assertRaisesRegex(ValueError, 'ORIGINAL_SNAPSHOT_INCLUDED_REFLECTED_AT'):
            verify_history.validate_reflection_projection({'columns': ['id', 'reflected_at']}, before, after,
                                                           deepcopy(after), migration.catalog())

    def test_projection_rejects_unreviewed_checksum_or_current_value_change(self) -> None:
        """목적: 1500 checksum·원래 열·새 열의 사후 변경을 projection으로 숨기지 못하게 한다.

        Args: 없음. Returns: 없음. Raises: assertion 실패. Side Effects: 소스 읽기만.
        """
        before = snapshot()
        after = completed(before)
        for field in ('checksum', 'original', 'reflected'):
            with self.subTest(field=field):
                current = deepcopy(after)
                if field == 'checksum':
                    next(r for r in current['history'] if r['script'] == migration.REFLECTED)['checksum'] = 0
                elif field == 'original':
                    current['totals']['review_item_without_reflected_at']['sha256'] = 'changed'
                else:
                    current['actualReflections']['sha256'] = 'changed'
                with self.assertRaises(ValueError):
                    verify_history.validate_reflection_projection({}, before, after, current, migration.catalog())


if __name__ == '__main__':
    unittest.main()
