"""RDS·로컬 복원 경계와 PG18 SQL 표현 차이를 파일·DB 변경 없이 검증한다."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import ModuleType
import unittest
from unittest.mock import MagicMock, patch


def load_sync() -> ModuleType:
    """하이픈이 있는 실행 스크립트를 main 실행 없이 메모리로 읽는다.

    Args: 없음. Returns: 가져온 동기화 모듈.
    Raises: ImportError: 스크립트·의존성 로딩 실패.
    Side Effects: 소스 읽기와 메모리 모듈 생성만 수행한다.
    """
    spec = importlib.util.spec_from_file_location('sync_rds_local', Path(__file__).resolve().parents[1] / 'tools' / 'sync-rds-local.py')
    if spec is None or spec.loader is None:
        raise ImportError('SYNC_MODULE_NOT_FOUND')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


DEPS = all(importlib.util.find_spec(name) for name in ("dotenv", "psycopg"))
SYNC = load_sync() if DEPS else None


@unittest.skipUnless(DEPS, "python-dotenv·psycopg가 필요함")
class LocalSyncTests(unittest.TestCase):
    """비밀값·실제 연결·임시 파일 없이 변경 경계와 의미 보존을 검사한다."""

    def test_equivalent_varchar_array_casts(self) -> None:
        """발견한 PG18 minor의 문자열 배열 캐스트 차이만 같다고 판단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 동일 표현 대조 실패.
        Side Effects: 없음.
        """
        pairs = [
            ("CHECK (state::text = ANY (ARRAY['A'::character varying, 'B'::character varying]::text[]))",
             "CHECK (state::text = ANY (ARRAY['A'::character varying::text, 'B'::character varying::text]))"),
            ("WHERE ((state)::text <> ALL ((ARRAY['A'::character varying, 'B'::character varying])::text[]))",
             "WHERE ((state)::text <> ALL (ARRAY[('A'::character varying)::text, ('B'::character varying)::text]))"),
            ("ARRAY['::character varying'::character varying, 'O''Brien'::character varying]::text[]",
             "ARRAY['::character varying'::character varying::text, 'O''Brien'::character varying::text]"),
        ]
        for source, target in pairs:
            with self.subTest(source=source):
                self.assertEqual(SYNC.canonical_definition(source), SYNC.canonical_definition(target))

    def test_changed_literals_and_predicates_remain_different(self) -> None:
        """리터럴 값·비교 연산자·추가 조건이 다른 스키마를 같은 것으로 넘기지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 실제 차이가 사라짐.
        Side Effects: 없음.
        """
        source = "CHECK (state::text = ANY (ARRAY['A'::character varying, 'B'::character varying]::text[]))"
        for changed in (source.replace("'B'", "'C'"), source.replace(' = ANY ', ' <> ALL '),
                        source + ' AND organization_id=2'):
            with self.subTest(changed=changed):
                self.assertNotEqual(SYNC.canonical_definition(source), SYNC.canonical_definition(changed))

    def test_quoted_payloads_and_nontext_casts_are_untouched(self) -> None:
        """SQL 본문 문자열·식별자·달러 인용과 숫자 배열을 정규화 대상으로 오인하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원문 변경.
        Side Effects: 없음.
        """
        for source in ("SELECT 'ARRAY[''A''::character varying]::text[]'",
                       "SELECT $$ARRAY['A'::character varying]::text[]$$",
                       'SELECT "ARRAY[\'A\'::character varying]::text[]"',
                       "ARRAY[1::integer]::text[]"):
            with self.subTest(source=source):
                self.assertEqual(SYNC.canonical_definition(source), source)

    def test_remote_restore_is_rejected_before_docker(self) -> None:
        """RDS 연결에 pg_restore를 실행하려는 호출을 자식 프로세스 생성 전에 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 복원 경계 누락.
        Side Effects: 메모리 mock만 사용한다.
        """
        with patch.object(SYNC.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'RESTORE_REQUIRES_LOCAL_TARGET'):
                SYNC.docker_tool({'port': 25432}, ['pg_restore'])
            run.assert_not_called()

    def test_same_count_different_row_hash_is_rejected(self) -> None:
        """행 수만 같고 실제 값이 달라진 DB를 대사 성공으로 처리하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 값 불일치 누락.
        Side Effects: 없음.
        """
        expected = {'tables': {'t': {'count': 1, 'sha256': 'before'}}, 'schema': {}, 'sequences': {}}
        actual = {'tables': {'t': {'count': 1, 'sha256': 'after'}}, 'schema': {}, 'sequences': {}}
        with self.assertRaisesRegex(ValueError, 'DATABASE_MISMATCH:tables'):
            SYNC.compare(expected, actual)

    def test_existing_local_objects_are_rejected(self) -> None:
        """기존 업무 객체가 있으면 삭제·복원 대신 중단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 빈 DB 보호 누락.
        Side Effects: 메모리 mock만 사용한다.
        """
        conn = MagicMock()
        conn.execute.return_value.fetchone.return_value = {'n': 1}
        with patch.object(SYNC, 'summary', return_value={'schemas': ['public']}):
            with self.assertRaisesRegex(ValueError, 'LOCAL_DATABASE_NOT_EMPTY'):
                SYNC.require_empty(conn)

    def test_changed_dump_is_rejected_before_connecting(self) -> None:
        """재복원 시 manifest와 SHA가 다른 dump는 DB 연결 전에 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 변조 확인 누락.
        Side Effects: 파일·DB 대신 메모리 mock만 사용한다.
        """
        with patch.object(Path, 'read_text', return_value=json.dumps({'dumpSha256': 'expected'})), \
                patch.object(SYNC, 'file_sha256', return_value='changed'), \
                patch.object(SYNC, 'connection') as connect:
            with self.assertRaisesRegex(ValueError, 'DUMP_SHA256_MISMATCH'):
                SYNC.restore_snapshot({}, {})
            connect.assert_not_called()

    def test_locale_mismatch_is_rejected_before_dump(self) -> None:
        """서버 major가 같아도 기본 locale가 다르면 dump·복원을 시작하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: locale 불일치 누락.
        Side Effects: 파일·DB·컨테이너 대신 메모리 mock만 사용한다.
        """
        summaries = [{'version_number': 180006, 'databaseProperties': {'datcollate': 'en_US.UTF-8'}},
                     {'version_number': 180004, 'databaseProperties': {'datcollate': 'C'}}]
        with patch.object(SYNC, 'connection'), patch.object(SYNC, 'summary', side_effect=summaries), \
                patch.object(SYNC, 'docker_tool') as run, patch.object(Path, 'mkdir') as mkdir:
            with self.assertRaisesRegex(ValueError, 'LOCAL_DATABASE_LOCALE_MISMATCH'):
                SYNC.apply({}, {})
            run.assert_not_called()
            mkdir.assert_not_called()


if __name__ == '__main__':
    unittest.main()
