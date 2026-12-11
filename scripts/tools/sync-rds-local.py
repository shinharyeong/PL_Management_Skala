"""기존 RDS의 일관된 snapshot을 빈 로컬 PostgreSQL에만 복원하고 전수 대사한다.

기본 실행은 읽기 점검이다. --apply만 승인 경로의 dump·manifest 생성과 로컬 복원을
수행한다. RDS와 기존 로컬 데이터 삭제, 컨테이너·볼륨 교체, 파일 저장소 복사는 하지 않는다.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from datetime import datetime, timezone
from typing import BinaryIO
from urllib.parse import urlsplit

from dotenv import dotenv_values
import psycopg
from psycopg import sql
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[2]
WORK = Path('/private/tmp/pl-agent-verification/rds-local-sync')
IMAGE = 'pgvector/pgvector:0.8.2-pg18'
SCHEMAS = ('public', 'report')
_LITERAL = r"\x01L\d+\x02"
_SQL_QUOTED = re.compile(
    r"(?<![\w$])[eE]'(?:[^'\\]|\\.|'')*'|'(?:[^']|'')*'|\"(?:[^\"]|\"\")*\"|"
    r"(?P<tag>\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$).*?(?P=tag)", re.DOTALL)
_VARCHAR_ITEMS = rf"{_LITERAL}::character varying(?:,\s*{_LITERAL}::character varying)*"
_VARCHAR_ARRAY = rf"ARRAY\[(?P<items>{_VARCHAR_ITEMS})\]"
_WRAPPED_TEXT_ARRAY = re.compile(rf"\({_VARCHAR_ARRAY}\)::text\[\]")
_BARE_TEXT_ARRAY = re.compile(rf"{_VARCHAR_ARRAY}::text\[\]")
_WRAPPED_TEXT_LITERAL = re.compile(rf"\((?P<literal>{_LITERAL})::character varying\)::text")
_BARE_TEXT_LITERAL = re.compile(rf"(?P<literal>{_LITERAL})::character varying::text")


def configuration(local_env: Path) -> tuple[dict, dict]:
    """승인된 로컬 설정에서 서로 다른 RDS 터널·로컬 DB 연결값을 읽는다.

    Args: local_env 로컬 POSTGRES_* 설정 파일.
    Returns: source와 local psycopg 연결 인자. 비밀번호는 메모리에만 둔다.
    Raises: KeyError, ValueError, OSError: 설정 누락·예상 대상 불일치·읽기 오류.
    Side Effects: dotenv 읽기만 수행하며 파일·DB·환경 변수를 변경하지 않는다.
    """
    remote = dotenv_values(ROOT / 'backend/.env')
    local = dotenv_values(local_env)
    parsed = urlsplit(remote['DB_URL'].removeprefix('jdbc:'))
    if (parsed.hostname, parsed.port, parsed.path) != ('127.0.0.1', 25432, '/p1_2'):
        raise ValueError('EXPECTED_RDS_TUNNEL_REQUIRED')
    if local.get('POSTGRES_DB') != 'skala_demo' or local.get('POSTGRES_USER') != 'skala':
        raise ValueError('EXPECTED_LOCAL_DATABASE_REQUIRED')
    if not remote.get('DB_PASSWORD') or not local.get('POSTGRES_PASSWORD'):
        raise ValueError('DATABASE_PASSWORD_REQUIRED')
    source = dict(host='127.0.0.1', port=25432, dbname='p1_2', user=remote['DB_USERNAME'],
                  password=remote['DB_PASSWORD'], sslmode='require')
    target = dict(host='127.0.0.1', port=15432, dbname=local['POSTGRES_DB'],
                  user=local['POSTGRES_USER'], password=local['POSTGRES_PASSWORD'], sslmode='disable')
    return source, target


def connection(settings: dict) -> psycopg.Connection:
    """정렬·시간 표현이 고정된 읽기 전용 repeatable-read 연결을 연다.

    Args: settings 검증된 연결 인자.
    Returns: 호출자가 닫아야 하는 읽기 전용 DB 연결.
    Raises: psycopg.Error: 인증·네트워크·DB 오류.
    Side Effects: DB 연결 및 읽기 snapshot을 사용하며 영속 데이터를 변경하지 않는다.
    """
    conn = psycopg.connect(**settings, connect_timeout=10, row_factory=dict_row,
                          options='-c default_transaction_read_only=on -c timezone=UTC '
                          '-c extra_float_digits=3 -c statement_timeout=120000')
    conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
    return conn


def summary(conn: psycopg.Connection) -> dict:
    """비밀값이나 원문 없이 서버 버전·스키마·확장·관계 수를 요약한다.

    Args: conn 읽기 전용 연결.
    Returns: JSON 직렬화 가능한 연결 현황.
    Raises: psycopg.Error: 카탈로그 조회 실패.
    Side Effects: SELECT와 메모리 계산만 수행한다.
    """
    basic = dict(conn.execute("SELECT current_database() AS database, "
                              "current_setting('server_version') AS version, "
                              "current_setting('server_version_num')::int AS version_number").fetchone())
    basic['schemas'] = [r['nspname'] for r in conn.execute("SELECT nspname FROM pg_namespace "
        "WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' ORDER BY nspname")]
    basic['extensions'] = conn.execute('SELECT extname,extversion FROM pg_extension ORDER BY extname').fetchall()
    basic['databaseProperties'] = dict(conn.execute("SELECT pg_encoding_to_char(encoding) AS encoding, "
        "datcollate,datctype,datlocprovider,datlocale FROM pg_database WHERE datname=current_database()").fetchone())
    basic['applicationRelations'] = conn.execute("SELECT count(*) AS n FROM pg_class c "
        "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','report') "
        "AND c.relkind IN ('r','p','v','m','S')").fetchone()['n']
    return basic


def require_empty(conn: psycopg.Connection) -> None:
    """기존 업무 객체가 있는 대상에는 복원을 허용하지 않는다.

    Args: conn 복원 예정 로컬 연결.
    Returns: 없음.
    Raises: ValueError: 기존 관계·비기본 스키마·사용자 함수·타입이 존재함.
    Side Effects: SELECT만 수행하며 삭제·초기화를 실행하지 않는다.
    """
    count = conn.execute("""SELECT count(*) AS n FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
        AND c.relkind IN ('r','p','v','m','S','f')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
            AND d.objid=c.oid AND d.deptype='e')""").fetchone()['n']
    namespaces = summary(conn)['schemas']
    routines = conn.execute("""SELECT count(*) AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass
            AND d.objid=p.oid AND d.deptype='e')""").fetchone()['n']
    types = conn.execute("""SELECT count(*) AS n FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
        WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
        AND t.typtype IN ('e','d','c')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_type'::regclass
            AND d.objid=t.oid AND d.deptype='e')""").fetchone()['n']
    if count or routines or types or namespaces != ['public']:
        raise ValueError('LOCAL_DATABASE_NOT_EMPTY')


def sequence_states(conn: psycopg.Connection) -> dict:
    """모든 업무 sequence의 현재 값과 호출 여부를 읽는다.

    Args: conn 읽기 연결.
    Returns: schema.name별 last_value/is_called. sequence 값은 MVCC snapshot 대상이 아니다.
    Raises: psycopg.Error: 조회 권한·DB 오류.
    Side Effects: SELECT만 수행하며 nextval/setval을 호출하지 않는다.
    """
    result = {}
    rows = conn.execute("SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                        "WHERE n.nspname=ANY(%s) AND c.relkind='S' ORDER BY 1,2", (list(SCHEMAS),)).fetchall()
    for row in rows:
        result[f"{row['nspname']}.{row['relname']}"] = dict(conn.execute(
            sql.SQL('SELECT last_value,is_called FROM {}').format(sql.Identifier(row['nspname'], row['relname']))).fetchone())
    return result


def schema_catalog(conn: psycopg.Connection) -> dict:
    """소유자·ACL·OID를 제외한 업무 스키마 구조를 대조 가능한 값으로 읽는다.

    Args: conn 읽기 연결.
    Returns: 열·제약·인덱스·뷰·sequence 정의·확장 버전 목록.
    Raises: psycopg.Error: 카탈로그 조회 오류.
    Side Effects: SELECT만 수행한다. 역할과 권한은 로컬용으로 유지한다.
    """
    queries = {
        'columns': """SELECT n.nspname,c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) AS type,
            a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid) AS default_expr
            FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
            WHERE n.nspname IN ('public','report') AND c.relkind IN ('r','p','v','m')
              AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1,2,3""",
        'constraints': """SELECT n.nspname,c.relname,k.conname,pg_get_constraintdef(k.oid,true) AS definition
            FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname IN ('public','report') ORDER BY 1,2,3""",
        'indexes': """SELECT n.nspname,c.relname,pg_get_indexdef(c.oid) AS definition
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname IN ('public','report') AND c.relkind IN ('i','I') ORDER BY 1,2""",
        'views': """SELECT n.nspname,c.relname,c.relkind,pg_get_viewdef(c.oid,true) AS definition
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname IN ('public','report') AND c.relkind IN ('v','m') ORDER BY 1,2""",
        'sequences': """SELECT n.nspname,c.relname,format_type(s.seqtypid,NULL) AS type,s.seqstart,s.seqincrement,
            s.seqmax,s.seqmin,s.seqcache,s.seqcycle FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid
            JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','report') ORDER BY 1,2""",
        'routines': """SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args,
            pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname IN ('public','report') AND p.prokind IN ('f','p')
            AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass
                AND d.objid=p.oid AND d.deptype='e') ORDER BY 1,2,3""",
        'triggers': """SELECT n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true) AS definition
            FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname IN ('public','report') AND NOT t.tgisinternal ORDER BY 1,2,3""",
        'enums': """SELECT n.nspname,t.typname,e.enumsortorder,e.enumlabel FROM pg_type t
            JOIN pg_namespace n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid
            WHERE n.nspname IN ('public','report') ORDER BY 1,2,3""",
        'extensions': 'SELECT extname,extversion FROM pg_extension ORDER BY extname',
    }
    return {name: conn.execute(query).fetchall() for name, query in queries.items()}


def fingerprint(conn: psycopg.Connection) -> dict:
    """확장 소유 테이블을 제외한 모든 업무 행을 C 정렬·JSON 텍스트 SHA로 전수 대사한다.

    Args: conn repeatable-read 연결.
    Returns: schema catalog, 테이블별 행 수·SHA256, sequence 상태.
    Raises: ValueError: 미지원 스키마. psycopg.Error: 권한·시간 초과·조회 오류.
    Side Effects: SELECT·서버 커서·메모리 해시만 사용하며 원문을 파일이나 콘솔에 출력하지 않는다.
    """
    if set(summary(conn)['schemas']) - set(SCHEMAS):
        raise ValueError('UNSUPPORTED_APPLICATION_SCHEMA')
    tables = conn.execute("""SELECT n.nspname,c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=ANY(%s) AND c.relkind IN ('r','p','m')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
            AND d.objid=c.oid AND d.deptype='e') ORDER BY 1,2""", (list(SCHEMAS),)).fetchall()
    totals = {}
    for table in tables:
        digest, count = hashlib.sha256(), 0
        query = sql.SQL('SELECT to_jsonb(t)::text AS row_text FROM ONLY {} AS t '
                        'ORDER BY (to_jsonb(t)::text) COLLATE "C"').format(sql.Identifier(table['nspname'], table['relname']))
        with conn.cursor(name='sync_rows') as cursor:
            cursor.itersize = 2000
            cursor.execute(query)
            for row in cursor:
                digest.update(row['row_text'].encode('utf-8') + b'\n')
                count += 1
        totals[f"{table['nspname']}.{table['relname']}"] = {'count': count, 'sha256': digest.hexdigest()}
    return {'tables': totals, 'schema': schema_catalog(conn), 'sequences': sequence_states(conn)}


def compare(expected: dict, actual: dict) -> None:
    """두 전체 fingerprint를 비교하고 불일치 영역만 오류에 남긴다.

    Args: expected source snapshot fingerprint, actual 로컬 fingerprint.
    Returns: 없음.
    Raises: ValueError: 테이블·스키마·sequence 중 불일치.
    Side Effects: 없음. 원문이나 연결 비밀값을 오류에 포함하지 않는다.
    """
    differences = [key for key in ('tables', 'sequences') if expected[key] != actual[key]]
    if canonical_catalog(expected['schema']) != canonical_catalog(actual['schema']):
        differences.append('schema')
    if differences:
        raise ValueError('DATABASE_MISMATCH:' + ','.join(differences))


def canonical_definition(definition: str) -> str:
    """PG18 minor 간 deparser의 동일 문자열 배열 캐스트 표현만 통일한다.

    Args: definition pg_get_*def가 반환한 SQL 정의.
    Returns: varchar 문자열 리터럴 배열→text[]와 원소별 varchar→text의 같은 표현을 통일한 SQL.
    Raises: 없음.
    Side Effects: 없음. 리터럴 값·연산자·조건·비문자형 캐스트·일반 공백은 변경하지 않는다.
    """
    if '\x01' in definition or '\x02' in definition:
        return definition
    tokens = []
    pieces, offset = [], 0
    for match in _SQL_QUOTED.finditer(definition):
        raw = match.group(0)
        kind = 'L' if raw.startswith("'") or raw[:2].lower() == "e'" else 'Q'
        token = '\x01' + kind + str(len(tokens)) + '\x02'
        tokens.append((token, raw))
        pieces.extend((definition[offset:match.start()], token))
        offset = match.end()
    pieces.append(definition[offset:])
    definition = ''.join(pieces)
    for pattern in (_WRAPPED_TEXT_ARRAY, _BARE_TEXT_ARRAY):
        for match in reversed(list(pattern.finditer(definition))):
            replacement = 'ARRAY[' + match.group('items').replace('::character varying', '::text') + ']'
            definition = definition[:match.start()] + replacement + definition[match.end():]
    for pattern in (_WRAPPED_TEXT_LITERAL, _BARE_TEXT_LITERAL):
        for match in reversed(list(pattern.finditer(definition))):
            definition = definition[:match.start()] + match.group('literal') + '::text' + definition[match.end():]
    for token, raw in tokens:
        definition = definition.replace(token, raw)
    return definition


def canonical_catalog(catalog: dict) -> dict:
    """원본 카탈로그를 보존하면서 정의문 비교 사본만 정규화한다.

    Args: catalog 스키마 영역별 행 목록.
    Returns: definition/default_expr의 알려진 동일 캐스트만 통일한 새 사전.
    Raises: 없음.
    Side Effects: 없음. 감사 manifest나 실제 DB 객체를 수정하지 않는다.
    """
    return {name: [{key: canonical_definition(value) if key in ('definition', 'default_expr')
                   and isinstance(value, str) else value for key, value in row.items()} for row in rows]
            for name, rows in catalog.items()}


def file_sha256(path: Path) -> str:
    """기존 dump 바이트를 제한된 메모리로 읽어 변조·불완전 복원을 막는다.

    Args: path 확인할 기존 dump 경로.
    Returns: SHA256 hex 문자열.
    Raises: OSError: 파일 읽기 오류.
    Side Effects: 파일 읽기만 수행하며 새 파일을 만들지 않는다.
    """
    digest = hashlib.sha256()
    with path.open('rb') as archive:
        while block := archive.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def docker_tool(settings: dict, command: list[str], *, input_file: BinaryIO | None = None,
                output_file: BinaryIO | None = None) -> None:
    """PostgreSQL 18 도구를 일회성 컨테이너에서 실행하고 비밀번호는 환경으로만 전달한다.

    Args: settings 검증된 연결값, command pg_dump/pg_restore 인자, input_file/output_file 승인된 스트림.
    Returns: 없음.
    Raises: RuntimeError: 도구 실패. subprocess.TimeoutExpired: 10분 초과.
    Side Effects: 일회성 컨테이너 및 네트워크 연결. pg_dump는 읽기, pg_restore만 로컬 DB를 쓴다.
    """
    if command[0] not in ('pg_dump', 'pg_restore'):
        raise ValueError('UNSUPPORTED_POSTGRES_TOOL')
    if command[0] == 'pg_restore' and settings['port'] != 15432:
        raise ValueError('RESTORE_REQUIRES_LOCAL_TARGET')
    environment = dict(os.environ)
    pg = dict(PGHOST='host.docker.internal', PGPORT=str(settings['port']), PGDATABASE=settings['dbname'],
              PGUSER=settings['user'], PGPASSWORD=settings['password'], PGSSLMODE=settings['sslmode'],
              PGOPTIONS='-c default_transaction_read_only=' + ('on' if command[0] == 'pg_dump' else 'off'))
    environment.update(pg)
    args = ['docker', 'run', '--rm', '-i']
    for name in pg:
        args.extend(['--env', name])
    result = subprocess.run(args + [IMAGE] + command, env=environment, stdin=input_file,
                            stdout=output_file if output_file else subprocess.DEVNULL,
                            stderr=subprocess.PIPE, timeout=600, check=False)
    if result.returncode:
        raise RuntimeError(command[0].upper() + '_FAILED:' + str(result.returncode))


def write_json(path: Path, value: dict) -> None:
    """승인된 작업 폴더에 기존 파일을 덮어쓰지 않는 0600 감사 JSON을 쓴다.

    Args: path WORK 바로 아래 경로, value 원문·비밀값 없는 감사 자료.
    Returns: 없음.
    Raises: ValueError: 경로 불일치. FileExistsError/OSError: 중복·저장 오류.
    Side Effects: 명시한 파일 하나를 생성하고 flush/fsync한다.
    """
    if path.parent != WORK:
        raise ValueError('UNEXPECTED_OUTPUT_PATH')
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, 'w') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, default=str)
        stream.flush()
        os.fsync(stream.fileno())


def apply(source: dict, target: dict) -> None:
    """하나의 RDS snapshot을 dump·전수 해시로 보존하고 빈 로컬 DB에 원자적으로 복원한다.

    Args: source RDS, target 검증된 로컬 연결 인자.
    Returns: 없음. 완료 요약은 콘솔에 출력한다.
    Raises: ValueError/DB/도구/파일 오류: 대상·동시쓰기·복원·전수 대사 실패.
    Side Effects: WORK dump/manifest/verification 생성과 로컬 스키마·데이터 복원. RDS는 읽기만 수행한다.
    """
    with connection(source) as remote, connection(target) as local:
        remote_info, local_info = summary(remote), summary(local)
        if remote_info['version_number'] // 10000 != 18 or local_info['version_number'] // 10000 != 18:
            raise ValueError('POSTGRESQL_18_REQUIRED')
        if remote_info['databaseProperties'] != local_info['databaseProperties']:
            raise ValueError('LOCAL_DATABASE_LOCALE_MISMATCH')
        require_empty(local)
        for name in ('rds.dump', 'manifest.json', 'verification.json'):
            if (WORK / name).exists():
                raise FileExistsError('SYNC_OUTPUT_ALREADY_EXISTS:' + name)
        WORK.mkdir(parents=True, mode=0o700, exist_ok=True)
        os.chmod(WORK, 0o700)
        snapshot = remote.execute('SELECT pg_export_snapshot() AS snapshot').fetchone()['snapshot']
        sequence_before = sequence_states(remote)
        descriptor = os.open(WORK / 'rds.dump', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, 'wb') as output:
            docker_tool(source, ['pg_dump', '--format=custom', '--no-owner', '--no-acl', '--snapshot=' + snapshot], output_file=output)
            output.flush()
            os.fsync(output.fileno())
        expected = fingerprint(remote)
        if sequence_before != expected['sequences']:
            raise ValueError('SOURCE_SEQUENCES_CHANGED_DURING_SNAPSHOT')
        manifest = {'createdAt': datetime.now(timezone.utc).isoformat(), 'source': remote_info,
                    'snapshot': snapshot, 'dumpSha256': file_sha256(WORK / 'rds.dump'), 'fingerprint': expected}
        write_json(WORK / 'manifest.json', manifest)
    with connection(target) as local:
        require_empty(local)
    with (WORK / 'rds.dump').open('rb') as archive:
        docker_tool(target, ['pg_restore', '--no-owner', '--no-acl', '--single-transaction',
                             '--exit-on-error', '--dbname=' + target['dbname']], input_file=archive)
    with connection(target) as local:
        actual = fingerprint(local)
    compare(expected, actual)
    verified = {'verifiedAt': datetime.now(timezone.utc).isoformat(), 'tables': len(actual['tables']),
                'rows': sum(row['count'] for row in actual['tables'].values()),
                'sequences': len(actual['sequences']), 'schemaMatches': True, 'rowHashesMatch': True}
    write_json(WORK / 'verification.json', verified)
    print(json.dumps(verified, ensure_ascii=False), flush=True)


def restore_snapshot(source: dict, target: dict) -> None:
    """저장한 dump의 SHA를 검증한 뒤 locale가 같은 빈 로컬 DB에만 다시 복원한다.

    Args: source 현재 RDS 읽기 연결값, target 빈 로컬 DB 연결값.
    Returns: 없음. 새 검증 감사 파일명·결과를 콘솔에 출력한다.
    Raises: ValueError/파일/DB/도구 오류: dump 변조·버전·locale·기존 객체·전수 대사 실패.
    Side Effects: 로컬 원자적 복원 및 새 verification JSON 생성. 기존 dump·manifest·RDS는 변경하지 않는다.
    """
    manifest = json.loads((WORK / 'manifest.json').read_text())
    digest = file_sha256(WORK / 'rds.dump')
    if digest != manifest['dumpSha256']:
        raise ValueError('DUMP_SHA256_MISMATCH')
    with connection(source) as remote, connection(target) as local:
        source_info, local_info = summary(remote), summary(local)
        if any(source_info[key] != manifest['source'][key] for key in ('database', 'version_number')):
            raise ValueError('SOURCE_SERVER_CHANGED_SINCE_DUMP')
        if local_info['version_number'] // 10000 != 18:
            raise ValueError('POSTGRESQL_18_REQUIRED')
        properties = manifest['source'].get('databaseProperties', source_info['databaseProperties'])
        if properties != source_info['databaseProperties'] or properties != local_info['databaseProperties']:
            raise ValueError('LOCAL_DATABASE_LOCALE_MISMATCH')
        require_empty(local)
    with (WORK / 'rds.dump').open('rb') as archive:
        docker_tool(target, ['pg_restore', '--no-owner', '--no-acl', '--single-transaction',
                             '--exit-on-error', '--dbname=' + target['dbname']], input_file=archive)
    with connection(target) as local:
        actual = fingerprint(local)
    compare(manifest['fingerprint'], actual)
    timestamp = datetime.now(timezone.utc)
    name = 'verification.json' if not (WORK / 'verification.json').exists() \
        else 'verification-' + timestamp.strftime('%Y%m%dT%H%M%S%fZ') + '.json'
    verified = {'verifiedAt': timestamp.isoformat(), 'restoredFrom': 'existingSnapshot', 'dumpSha256': digest,
                'tables': len(actual['tables']), 'rows': sum(x['count'] for x in actual['tables'].values()),
                'sequences': len(actual['sequences']), 'schemaMatches': True, 'rowHashesMatch': True,
                'databaseProperties': properties,
                'localeCheckedAgainst': 'manifest' if 'databaseProperties' in manifest['source'] else 'currentSource',
                'schemaComparison': 'exactExceptEquivalentVarcharLiteralArrayTextCasts'}
    write_json(WORK / name, verified)
    print(json.dumps({'auditFile': name, **verified}, ensure_ascii=False), flush=True)


def verify(source: dict, target: dict, current: bool = False) -> None:
    """로컬 전체 값을 저장한 snapshot 또는 현재 RDS와 읽기 전용으로 비교한다.

    Args: source/target 연결값, current True이면 manifest 대신 현재 RDS를 사용한다.
    Returns: 없음. 성공한 건수만 콘솔에 출력한다.
    Raises: ValueError/DB/파일 오류: snapshot 누락·동시 sequence 변경·대사 불일치.
    Side Effects: DB와 기존 manifest 읽기만 수행하며 새 파일·DB 변경은 없다.
    """
    if current:
        with connection(source) as remote:
            properties = summary(remote)['databaseProperties']
            before = sequence_states(remote)
            expected = fingerprint(remote)
            if before != expected['sequences']:
                raise ValueError('SOURCE_SEQUENCES_CHANGED_DURING_VERIFICATION')
    else:
        manifest = json.loads((WORK / 'manifest.json').read_text())
        expected = manifest['fingerprint']
        properties = manifest['source'].get('databaseProperties')
    with connection(target) as local:
        if properties is not None and properties != summary(local)['databaseProperties']:
            raise ValueError('LOCAL_DATABASE_LOCALE_MISMATCH')
        actual = fingerprint(local)
    compare(expected, actual)
    print(json.dumps({'verifiedAgainst': 'currentRds' if current else 'exportedSnapshot',
                      'tables': len(actual['tables']), 'rows': sum(x['count'] for x in actual['tables'].values()),
                      'sequences': len(actual['sequences']), 'allMatched': True}), flush=True)


def main() -> None:
    """기본 읽기 점검·명시 복원·읽기 전수 검증을 분리해서 실행한다.

    Args: CLI --check(기본), --apply, --restore-snapshot, --verify, --verify-current, --local-env.
    Returns: 없음.
    Raises: 설정·DB·파일·검증 오류를 호출자에게 전달한다.
    Side Effects: --apply에서만 승인된 로컬 복원과 감사 파일을 생성하며 나머지는 읽기만 수행한다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--check', action='store_true')
    modes.add_argument('--apply', action='store_true')
    modes.add_argument('--restore-snapshot', action='store_true')
    modes.add_argument('--verify', action='store_true')
    modes.add_argument('--verify-current', action='store_true')
    parser.add_argument('--local-env', type=Path, default=ROOT / '.env')
    args = parser.parse_args()
    source, target = configuration(args.local_env)
    if args.apply:
        apply(source, target)
    elif args.restore_snapshot:
        restore_snapshot(source, target)
    elif args.verify or args.verify_current:
        verify(source, target, args.verify_current)
    else:
        with connection(source) as remote, connection(target) as local:
            print(json.dumps({'source': summary(remote), 'local': summary(local)}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
