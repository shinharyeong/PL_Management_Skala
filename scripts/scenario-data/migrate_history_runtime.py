"""승인된 2024·2025 적재 전에 검토한 RDS migration 충돌만 정정하고 필요한 두 SQL을 적용한다."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import apply_migrations
from seed_scenario import ROOT, connect

WORK = Path('/private/tmp/pl-agent-verification/history-2024-2025')
NEW_HASHES = {
    'V20261130_1200__master_excel_objects.sql': '96c99359370ae0ffe9a7f499c0c18b1a318028046dd71aecd0ac1f5e4d67cabf',
    'V20261130_1400__report_explanation_review_context.sql': '01389c4c95626d5218758cb2845c9cd4603a935a1a39b087f172752cd4db8f4b',
}


def catalog() -> Path:
    """기존 SQL 바이트와 추가 두 SQL의 고정 해시를 검사한다.

    Args: 없음. Returns: 검토한 19개 migration 디렉터리.
    Raises: ValueError/OSError: 목록·바이트 불일치. Side Effects: 파일 읽기만.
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


def inspect() -> dict:
    """기존 RDS 이력과 보존 대상의 집계 해시를 읽는다.

    Args: 없음. Returns: 비밀값 없는 감사 기록.
    Raises: DB 오류. Side Effects: 읽기 전용 SELECT만 실행.
    """
    with connect() as db:
        history = db.execute('SELECT * FROM flyway_schema_history ORDER BY installed_rank').fetchall()
        totals = {}
        for table in ('financial_line', 'financial_value', 'review_explanation', 'master_source'):
            rows = db.execute(f'SELECT to_jsonb(t)::text AS value FROM {table} t ORDER BY to_jsonb(t)::text').fetchall()
            totals[table] = {'count': len(rows), 'sha256': hashlib.sha256('\n'.join(r['value'] for r in rows).encode()).hexdigest()}
        columns = db.execute("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' "
                             "AND table_name IN('master_version','annual_master','master_source') "
                             "AND column_name IN('file_object_key','plan_submission_id') ORDER BY 1,2").fetchall()
        views = db.execute("SELECT pg_get_viewdef('report.report_source'::regclass,true) AS source, "
                           "pg_get_viewdef('report.explanation'::regclass,true) AS explanation").fetchone()
    return {'history': history, 'totals': totals, 'columns': columns, 'views': views}


def reconcile(before: dict) -> None:
    """기존 계획 snapshot 번호 충돌을 검증한 한 행에서만 정정한다.

    Args: before 읽기 전용 사전 감사 기록. Returns: 없음.
    Raises: ValueError/DB 오류: 대상·이력·스키마가 검토 상태와 다름.
    Side Effects: 기존 성공 이력의 version/script 두 필드만 변경. 원천·계획·소명은 변경하지 않음.
    """
    history = before['history']
    old = next((row for row in history if row['version'] == '20261130.1200'), None)
    if old is None and len(history) == 17 and any(row['version'] == '20261130.1300'
            and row['script'] == 'V20261130_1300__master_plan_snapshot.sql' and row['checksum'] == 2096787823
            and row['success'] for row in history):
        return
    if old and old['script'] == 'V20261130_1200__master_excel_objects.sql':
        if not any(row['version'] == '20261130.1300' and row['checksum'] == 2096787823 for row in history):
            raise ValueError('UNEXPECTED_EXISTING_PLAN_HISTORY')
        return
    if len(history) != 17 or not old or old['script'] != 'V20261130_1200__master_plan_snapshot.sql' \
            or old['checksum'] != 2096787823 or old['description'] != 'master plan snapshot' \
            or any(not row['success'] or row['type'] != 'SQL' or row['version'] == '20261130.1300' for row in history) \
            or before['columns'] != [{'table_name': 'master_source', 'column_name': 'plan_submission_id'}]:
        raise ValueError('UNREVIEWED_RECONCILIATION_STATE')
    with connect(False) as db:
        db.execute('LOCK TABLE flyway_schema_history IN ACCESS EXCLUSIVE MODE')
        actual = db.execute('SELECT * FROM flyway_schema_history ORDER BY installed_rank').fetchall()
        if actual != history:
            raise ValueError('MIGRATION_HISTORY_CHANGED')
        changed = db.execute("UPDATE flyway_schema_history SET version='20261130.1300', "
                             "script='V20261130_1300__master_plan_snapshot.sql' WHERE installed_rank=%s "
                             "AND version='20261130.1200' AND checksum=2096787823 AND success RETURNING *", (old['installed_rank'],)).fetchall()
        if len(changed) != 1 or {k: v for k, v in changed[0].items() if k not in ('version', 'script')} \
                != {k: v for k, v in old.items() if k not in ('version', 'script')}:
            raise ValueError('RECONCILIATION_SCOPE_MISMATCH')


def main() -> None:
    """명시한 apply에서만 감사 사본과 실제 Flyway 변경을 실행한다.

    Args: CLI --apply, 생략하면 읽기 전용 확인. Returns: 없음.
    Raises: RuntimeError/DB/파일 오류: 조건 불일치 또는 Flyway 실패.
    Side Effects: apply에서 승인된 임시 감사 JSON, DB 이력 식별자·두 migration 적용.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    directory = catalog()
    before = inspect()
    print(json.dumps({'migrations': len(before['history']), 'columns': before['columns'], 'apply': args.apply}, ensure_ascii=False))
    if not args.apply:
        return
    WORK.mkdir(mode=0o700, parents=True, exist_ok=True)
    receipt = WORK / 'migration-before.json'
    if not receipt.exists():
        with receipt.open('x') as stream:
            json.dump(before, stream, ensure_ascii=False, default=str, indent=2)
        receipt.chmod(0o600)
    reconcile(before)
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
    if after['totals'] != before['totals'] or len(after['history']) != 19:
        raise RuntimeError('POST_MIGRATION_DATA_MISMATCH')
    (WORK / 'migration-after.json').write_text(json.dumps(after, ensure_ascii=False, default=str, indent=2))
    print('HISTORY_MIGRATION original_data_preserved=true history=19')


if __name__ == '__main__':
    main()
