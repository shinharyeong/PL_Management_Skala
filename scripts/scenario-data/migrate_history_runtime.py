"""검토된 RDS 19개 이력을 최신 develop의 21개 카탈로그에 맞추는 제한된 실행기."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
import zlib

import apply_migrations
from seed_scenario import ROOT, connect

WORK = Path('/private/tmp/pl-agent-verification/history-2024-2025')
OLD_REVIEW = 'V20261130_1400__report_explanation_review_context.sql'
NEW_REVIEW = 'V20261130_1600__report_explanation_review_context.sql'
ANSWER_CELLS = 'V20261130_1400__report_answer_cell.sql'
REFLECTED = 'V20261130_1500__review_item_reflected.sql'
NEW_HASHES = {
    'V20261130_1200__master_excel_objects.sql': '96c99359370ae0ffe9a7f499c0c18b1a318028046dd71aecd0ac1f5e4d67cabf',
    ANSWER_CELLS: '630aa71c0b7aa80e35988f0338d76261c43b3141eeec26293b6b78896413ef14',
    REFLECTED: '9b4f6932ca3bf904746947351dc89a43b5f1451eaf9c066f09c249600f3bb194',
    NEW_REVIEW: '01389c4c95626d5218758cb2845c9cd4603a935a1a39b087f172752cd4db8f4b',
}
MASTER_COLUMNS = [
    {'table_name': 'annual_master', 'column_name': 'file_object_key'},
    {'table_name': 'master_source', 'column_name': 'plan_submission_id'},
    {'table_name': 'master_version', 'column_name': 'file_object_key'},
]


def catalog() -> Path:
    """기존 SQL과 최신 develop의 두 SQL 및 재번호화한 뷰의 고정 해시를 검사한다.

    Args: 없음.
    Returns: 검토한 21개 migration 디렉터리.
    Raises: ValueError/OSError: 목록·바이트 불일치.
    Side Effects: 파일 읽기만 수행한다.
    """
    directory = ROOT / 'backend/src/main/resources/db/migration'
    expected = {('V20261130_1300__master_plan_snapshot.sql' if name == 'V20261130_1200__master_plan_snapshot.sql' else name): digest
                for name, digest in apply_migrations.PINNED.items()}
    expected.update(NEW_HASHES)
    if {p.name for p in directory.glob('*.sql')} != set(expected):
        raise ValueError('MIGRATION_CATALOG_CHANGED')
    for name, digest in expected.items():
        if hashlib.sha256((directory / name).read_bytes()).hexdigest() != digest:
            raise ValueError('MIGRATION_BYTES_CHANGED')
    return directory


def migration_contract(directory: Path) -> dict[str, dict]:
    """검토된 UTF-8 SQL에서 이름·버전·Flyway와 같은 줄 구분자 제외 CRC32를 계산한다.

    Args: directory: catalog 검증을 통과한 SQL 디렉터리.
    Returns: script별 version/description/checksum 계약.
    Raises: OSError/UnicodeError/ValueError: 파일 읽기·명명 오류.
    Side Effects: 파일 읽기만 수행하며 실제 Flyway validate는 Java 실행기에서 별도로 한다.
    """
    result = {}
    for path in directory.glob('*.sql'):
        version, description = path.stem[1:].split('__', 1)
        crc = zlib.crc32(''.join(path.read_text(encoding='utf-8-sig').splitlines()).encode('utf-8'))
        result[path.name] = {'version': version.replace('_', '.'), 'description': description.replace('_', ' '),
                             'checksum': crc if crc < 2**31 else crc - 2**32}
    return result


def row_fingerprint(rows: list[dict]) -> dict:
    """정렬된 PostgreSQL JSON 문자열의 건수와 SHA를 만들어 감사 기록에 원문을 남기지 않는다.

    Args: rows: value 키의 문자열을 가진 정렬 결과.
    Returns: count/sha256 사전.
    Raises: KeyError/TypeError: 잘못된 행 형식.
    Side Effects: 없음.
    """
    return {'count': len(rows), 'sha256': hashlib.sha256('\n'.join(r['value'] for r in rows).encode()).hexdigest()}


def inspect() -> dict:
    """하나의 읽기 snapshot에서 이력·보존 원본·허용될 reflected_at 변경만 구분해 읽는다.

    Args: 없음.
    Returns: 비밀값·업무 원문 없는 감사 기록과 새 열의 기대 대사 해시.
    Raises: DB 오류.
    Side Effects: 기존 RDS에 읽기 전용 SELECT만 실행한다.
    """
    with connect() as db:
        db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        history = db.execute('SELECT * FROM flyway_schema_history ORDER BY installed_rank').fetchall()
        totals = {}
        for table in ('submission', 'financial_line', 'financial_value', 'review_explanation',
                      'master_version', 'master_source', 'annual_master', 'annual_master_source'):
            totals[table] = row_fingerprint(db.execute(
                f'SELECT to_jsonb(t)::text AS value FROM {table} t ORDER BY to_jsonb(t)::text').fetchall())
        totals['review_item_without_reflected_at'] = row_fingerprint(db.execute(
            "SELECT (to_jsonb(t)-'reflected_at')::text AS value FROM review_item t ORDER BY (to_jsonb(t)-'reflected_at')::text").fetchall())
        columns = db.execute("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' "
                             "AND table_name IN('master_version','annual_master','master_source') "
                             "AND column_name IN('file_object_key','plan_submission_id') ORDER BY 1,2").fetchall()
        review_columns = db.execute("SELECT column_name,data_type FROM information_schema.columns WHERE table_schema='public' "
                                   "AND table_name='review_item' AND column_name='reflected_at'").fetchall()
        view_columns = [r['column_name'] for r in db.execute("SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema='report' AND table_name='explanation' ORDER BY ordinal_position").fetchall()]
        views = db.execute("SELECT pg_get_viewdef('report.report_source'::regclass,true) AS source, "
                           "pg_get_viewdef('report.explanation'::regclass,true) AS explanation").fetchone()
        answer_exists = db.execute("SELECT to_regclass('public.report_answer_cell') IS NOT NULL AS present").fetchone()['present']
        answer_cells = row_fingerprint(db.execute('SELECT to_jsonb(t)::text AS value FROM report_answer_cell t '
                                                  'ORDER BY to_jsonb(t)::text').fetchall()) if answer_exists else None
        actual_reflections = row_fingerprint(db.execute("SELECT jsonb_build_object('id',id,'reflectedAt',reflected_at)::text AS value "
                                                        "FROM review_item ORDER BY id").fetchall()) if review_columns else None
        expected_reflections = row_fingerprint(db.execute("""
            SELECT jsonb_build_object('id',ri.id,'reflectedAt',CASE WHEN s.status='APPROVED' AND ri.active
                AND (ri.workflow_state='APPROVED' OR EXISTS (SELECT 1 FROM review_explanation e
                     WHERE e.review_item_id=ri.id AND e.round=ri.current_round AND e.verdict='ACCEPTED'))
                THEN s.reviewed_at END)::text AS value
            FROM review_item ri JOIN submission s ON s.id=ri.submission_id ORDER BY ri.id
            """).fetchall())
    return {'history': history, 'totals': totals, 'columns': columns, 'views': views,
            'reviewColumns': review_columns, 'viewColumns': view_columns, 'answerCells': answer_cells,
            'actualReflections': actual_reflections, 'expectedReflections': expected_reflections}


def migration_plan(before: dict, directory: Path) -> dict:
    """이미 검토뷰까지 적용한 19개 이력과 재개 가능한 19~21개 상태만 허용한다.

    Args: before: inspect 결과, directory: catalog로 검증한 21개 SQL.
    Returns: rename 여부와 정확한 pending script 목록.
    Raises: ValueError: 이름·버전·checksum·성공 상태·스키마·pending 순서 불일치.
    Side Effects: 파일 읽기 외 변경 없음. 최초 17개나 임의 DB를 이 도구로 업그레이드하지 않는다.
    """
    expected = migration_contract(directory)
    seen, versions, ranks = set(), set(), set()
    old = False
    for row in before['history']:
        script = row['script']
        renamed = script == OLD_REVIEW
        name = NEW_REVIEW if renamed else script
        contract = expected.get(name)
        version = '20261130.1400' if renamed else contract['version'] if contract else None
        if not contract or row['version'] != version or row['description'] != contract['description'] \
                or row['checksum'] != contract['checksum'] or row['type'] != 'SQL' or row['success'] is not True \
                or name in seen or row['version'] in versions or row['installed_rank'] in ranks:
            raise ValueError('UNREVIEWED_MIGRATION_HISTORY')
        seen.add(name)
        versions.add(row['version'])
        ranks.add(row['installed_rank'])
        old = old or renamed
    required = set(expected) - {ANSWER_CELLS, REFLECTED}
    if not required.issubset(seen) or (REFLECTED in seen and ANSWER_CELLS not in seen) \
            or (old and seen != required):
        raise ValueError('UNREVIEWED_MIGRATION_ORDER')
    if before['columns'] != MASTER_COLUMNS or not {'review_item_id', 'submission_id', 'review_note',
            'reviewer_name', 'reviewed_at'}.issubset(before['viewColumns']):
        raise ValueError('UNREVIEWED_MASTER_OR_VIEW_SCHEMA')
    if (before['answerCells'] is not None) != (ANSWER_CELLS in seen) \
            or before['reviewColumns'] != ([{'column_name': 'reflected_at', 'data_type': 'timestamp with time zone'}]
                                          if REFLECTED in seen else []):
        raise ValueError('UNREVIEWED_ARCHIVE_SCHEMA')
    return {'rename': old, 'pending': sorted(set(expected) - seen)}


def reconcile(before: dict, directory: Path) -> None:
    """검토된 옛 1400 뷰의 식별자만 1600으로 옮기고 checksum 등 나머지 이력을 보존한다.

    Args: before: 사전 감사 기록, directory: 검토한 SQL 디렉터리.
    Returns: 없음.
    Raises: ValueError/DB 오류: 잠금 후 이력·대상 또는 변경 범위 불일치.
    Side Effects: 승인 실행에서 Flyway 단일 행의 version/script만 변경한다. 업무 행 변경 없음.
    """
    if not migration_plan(before, directory)['rename']:
        return
    old = next(row for row in before['history'] if row['script'] == OLD_REVIEW)
    with connect(False) as db:
        db.execute('LOCK TABLE flyway_schema_history IN ACCESS EXCLUSIVE MODE')
        actual = db.execute('SELECT * FROM flyway_schema_history ORDER BY installed_rank').fetchall()
        if actual != before['history']:
            raise ValueError('MIGRATION_HISTORY_CHANGED')
        changed = db.execute("UPDATE flyway_schema_history SET version='20261130.1600', script=%s "
                             "WHERE installed_rank=%s AND version='20261130.1400' AND script=%s "
                             "AND checksum=850574338 AND success RETURNING *",
                             (NEW_REVIEW, old['installed_rank'], OLD_REVIEW)).fetchall()
        if len(changed) != 1 or {k: v for k, v in changed[0].items() if k not in ('version', 'script')} \
                != {k: v for k, v in old.items() if k not in ('version', 'script')}:
            raise ValueError('RECONCILIATION_SCOPE_MISMATCH')


def verify_result(before: dict, after: dict, directory: Path) -> None:
    """21개 성공 이력·기존 값 보존·정확한 승인 항목 시각 backfill을 대조한다.

    Args: before/after: 적용 전후 inspect 기록, directory: 고정 카탈로그.
    Returns: 없음.
    Raises: ValueError: 보존 또는 허용 변경 불일치.
    Side Effects: 카탈로그 읽기 외 없음.
    """
    if migration_plan(after, directory) != {'rename': False, 'pending': []} or len(after['history']) != 21:
        raise ValueError('POST_MIGRATION_HISTORY_MISMATCH')
    if after['totals'] != before['totals'] or after['views'] != before['views'] or after['columns'] != before['columns']:
        raise ValueError('POST_MIGRATION_DATA_MISMATCH')
    expected_reflections = before['actualReflections'] if before['actualReflections'] is not None else before['expectedReflections']
    if after['actualReflections'] != expected_reflections:
        raise ValueError('REFLECTED_BACKFILL_MISMATCH')
    if after['answerCells'] != (before['answerCells'] if before['answerCells'] is not None else row_fingerprint([])):
        raise ValueError('ANSWER_CELL_PRESERVATION_MISMATCH')
    history = {row['installed_rank']: row for row in after['history']}
    for previous in before['history']:
        expected = dict(previous)
        if expected['script'] == OLD_REVIEW:
            expected.update(version='20261130.1600', script=NEW_REVIEW)
        if history.get(previous['installed_rank']) != expected:
            raise ValueError('ORIGINAL_MIGRATION_HISTORY_CHANGED')


def main() -> None:
    """명시 apply에만 감사 기록·단일 이력 정정·검토한 두 migration을 실행한다.

    Args: CLI --apply. 생략하면 읽기 전용 점검.
    Returns: 없음.
    Raises: RuntimeError/DB/파일 오류: 검증 또는 Flyway 실패.
    Side Effects: apply에서 승인된 임시 감사 JSON, DB 이력·report_answer_cell·reflected_at 변경.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    directory = catalog()
    before = inspect()
    plan = migration_plan(before, directory)
    print(json.dumps({'migrations': len(before['history']), **plan, 'apply': args.apply}, ensure_ascii=False))
    if not args.apply:
        return
    WORK.mkdir(mode=0o700, parents=True, exist_ok=True)
    receipt = WORK / 'migration-integration-before.json'
    if not receipt.exists():
        with receipt.open('x') as stream:
            json.dump(before, stream, ensure_ascii=False, default=str, indent=2)
        receipt.chmod(0o600)
    reconcile(before, directory)
    env = {k: os.environ[k] for k in ('PATH', 'HOME', 'LANG', 'LC_ALL') if k in os.environ}
    env.update(apply_migrations.credentials(ROOT))
    parts = urlsplit(env['AGENT_DB_URL'].removeprefix('jdbc:'))
    options = dict(parse_qsl(parts.query))
    options['options'] = '-c default_transaction_read_only=off'
    env['AGENT_DB_URL'] = 'jdbc:' + urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(options), ''))
    env['AGENT_MIGRATION_DIRECTORY'] = str(directory)
    result = subprocess.run([str(apply_migrations.JAVA), '-XX:-UsePerfData', '-Djava.io.tmpdir=' + str(WORK),
                             '--class-path', apply_migrations.classpath(), str(Path(__file__).with_name('MigrateHistoryRuntime.java'))],
                            env=env, capture_output=True, text=True, timeout=180)
    for line in result.stdout.splitlines():
        if line.startswith('HISTORY_MIGRATION '):
            print(line)
    if result.returncode:
        raise RuntimeError('FLYWAY_FAILED_SEE_SANITIZED_RESULT')
    after = inspect()
    verify_result(before, after, directory)
    receipt = WORK / 'migration-integration-after.json'
    receipt.write_text(json.dumps(after, ensure_ascii=False, default=str, indent=2))
    receipt.chmod(0o600)
    print('HISTORY_MIGRATION original_data_preserved=true reflected_backfill_verified=true history=21')


if __name__ == '__main__':
    main()
