#!/usr/bin/env python3
"""2026-11-30 최초 적재의 17개 SQL 카탈로그를 오프라인으로만 재검증한다.

최신 develop의 1200 버전과 충돌해 계획 snapshot을 1300으로 재번호화했다.
이 역사 검증기는 현재 migration 실행기가 아니다. --apply와 DB preflight는 중지했으며
운영 이력 정정은 docs/development/migration-version-reconciliation.md를 따른다.
"""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
from urllib.parse import parse_qs, urlsplit


ROOT = Path('/private/tmp/pl-agent-verification/scenario-2026')
REPOSITORY = Path('/Users/janghyeonjin/Desktop/Final/feat-common-pnl-decision-agent')
JAVA = Path('/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java')
CACHE = ROOT.parent / 'gradle-cache/caches/modules-2/files-2.1'
PINNED = {
    'V20261127_1500__insight_pipeline.sql': 'b30eccfbe90dea41f2b001a47f5956437587086e8acf1d9273f4f62076cf16e7',
    'V20261127_1600__insight_signal_window.sql': 'b626e09008b90e40f436bacc0254360d3cef9078125d5df03a1cc5d590b962d9',
    'V20261130_1000__insight_claim_tracking.sql': 'acfddc669de034a1fed37fdd0328b7742161d25ffd4a41df244098210b1d04a7',
    'V20261130_1100__insight_run_history.sql': '0751b38025c795a8b9d9e60803a25574d9e8199ed7d7556a8ee0c1394f1d77b7',
    'V20261130_1200__master_plan_snapshot.sql': '0503c6edc6c804e66d13afc15b3cf9a407cc2604cf3e7902cae8053f65f47c54',

    'V1__init_schema.sql': '1dd30e95678a69cd559f44bde61e1e5c56c9d966bb96df57fea3a78896c4eed7',
    'V20261123_1500__seed_gap_threshold_guard.sql': '1991bce5daf5d577a97bcf7487afbf42fef533c78a11592b04df5315aba1416b',
    'V20261124_1400__add_financial_line_names.sql': 'f887f9958d828f01f654d3af9270b51c8602100718b3f3d0dcbfaccd3bd7516c',
    'V20261124_1500__report_views.sql': '2f1e8737c8ca473ae3583b5dfd84138e3de027f0ab4557f4f5d030558d7b46a7',
    'V20261124_1600__explanation_category_rules.sql': '16c55bafbc958e4bd4aa802b390c2034402deffd9002aa4ce7f56e628388fd76',
    'V20261125_1800__shared_ui_copy.sql': '99915ab4630ac60640f7318d6a75ab397d14053d40f0428dbc608bc7cd94be77',
    'V20261126_0900__decision_agent_analysis.sql': 'da628666ba55688d4eb64346d50a081aae2ba8264ceb6fde63fa38b59752ba31',
    'V20261126_1000__decision_agent_research.sql': 'c7372e9f66707d82a93c5459bf3819f349a11b1666be1f9640a99eefeeaf5c4d',
    'V20261126_1100__decision_workflow.sql': '8ab80ba7fe9bb6f6465fe263515290fa6e26644c728b6c1cfaed205ed086a304',
    'V20261124_2300__request_target_dispatch.sql': '15862bafb589691501728be7788a07e984b01a538fb5d8b5178624af6d819e4e',
    'V20261127_1200__monthly_comparison_policy.sql': '703268630477b85944bcf7987e075964e1660270cb18ae308cd5c216a81283d1',
    'V20261127_1300__direct_item_approval.sql': '3af5e45b429ed95e1bc621f3076b12ced7979db818eb4607728e21777a208b89',
}
DEPENDENCIES = (
    ('org.flywaydb', 'flyway-core', '10.20.1'),
    ('org.flywaydb', 'flyway-database-postgresql', '10.20.1'),
    ('org.postgresql', 'postgresql', '42.7.4'),
    ('com.fasterxml.jackson.core', 'jackson-core', '2.18.2'),
    ('com.fasterxml.jackson.core', 'jackson-databind', '2.18.2'),
    ('com.fasterxml.jackson.core', 'jackson-annotations', '2.18.2'),
    ('com.fasterxml.jackson.dataformat', 'jackson-dataformat-toml', '2.18.2'),
    ('com.fasterxml.jackson.datatype', 'jackson-datatype-jsr310', '2.18.2'),
)


def prepare_catalog(repository: Path) -> Path:
    """최초 적재 당시 SQL 바이트를 옛 파일명으로 허용 임시 경로에 보존한다.

    Args: repository: 저장소 경로.
    Returns: 옛 1200 이름을 포함한 정확히 열일곱 SQL의 역사 카탈로그.
    Raises: ValueError/OSError: 내용·경로·파일 목록 불일치.
    Side Effects: 임시 디렉터리와 없는 SQL 사본만 생성하며 기존 파일은 덮어쓰지 않음.
    """
    source = repository / 'backend/src/main/resources/db/migration'
    current_names = {'V20261130_1200__master_plan_snapshot.sql': 'V20261130_1300__master_plan_snapshot.sql'}
    payloads = {name: (source / current_names.get(name, name)).read_bytes() for name in PINNED}
    if any(hashlib.sha256(data).hexdigest() != PINNED[name] for name, data in payloads.items()):
        raise ValueError('SOURCE_HASH_CHANGED')
    destination = ROOT / 'approved-migrations'
    if destination.is_symlink() or destination.resolve().parent != ROOT.resolve():
        raise ValueError('CATALOG_PATH_INVALID')
    if ROOT.is_symlink():
        raise ValueError('ROOT_SYMLINK')
    ROOT.mkdir(mode=0o700, exist_ok=True)
    destination.mkdir(mode=0o700, exist_ok=True)
    if {p.name for p in destination.iterdir()} - set(PINNED):
        raise ValueError('CATALOG_EXTRA_FILES')
    for name, data in payloads.items():
        target = destination / name
        if target.is_symlink():
            raise ValueError('CATALOG_SYMLINK')
        if target.exists():
            if not target.is_file() or target.read_bytes() != data:
                raise ValueError('CATALOG_CONTENT_CHANGED')
        else:
            descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, 'wb') as output:
                output.write(data)
        if target.read_bytes() != data:
            raise ValueError('CATALOG_COPY_MISMATCH')
    return destination


def classpath() -> str:
    """이미 설치된 지정 버전 JAR만 선택한다.

    Args: 없음.
    Returns: Java classpath 문자열.
    Raises: ValueError: 누락 또는 중복 캐시.
    Side Effects: 파일 경로 조회만 하며 설치·다운로드하지 않음.
    """
    paths = []
    for group, name, version in DEPENDENCIES:
        matches = list((CACHE / group / name / version).glob(f'*/{name}-{version}.jar'))
        if len(matches) != 1:
            raise ValueError('DEPENDENCY_NOT_UNIQUE')
        paths.append(str(matches[0]))
    return os.pathsep.join(paths)


def credentials(repository: Path) -> dict[str, str]:
    """backend/.env의 DB 세 항목만 리터럴로 읽고 대상 DB를 검증한다.

    Args: repository: 저장소 경로.
    Returns: Java 자식 프로세스에만 전달할 환경 값.
    Raises: ValueError/OSError: 형식 오류·중복·누락·다른 DB.
    Side Effects: 비밀 파일 읽기만 하며 출력·저장·셸 평가·변수 치환하지 않음.
    """
    needed = {'DB_URL', 'DB_USERNAME', 'DB_PASSWORD'}
    values = {}
    for line in (repository / 'backend/.env').read_text().splitlines():
        match = re.match(r'^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*)$', line)
        if not match or match[1] not in needed:
            continue
        if match[1] in values:
            raise ValueError('DUPLICATE_CREDENTIAL_KEY')
        parts = shlex.split(match[2], comments=True, posix=True)
        if len(parts) != 1 or not parts[0]:
            raise ValueError('INVALID_CREDENTIAL_LITERAL')
        values[match[1]] = parts[0]
    if set(values) != needed:
        raise ValueError('MISSING_CREDENTIAL_KEY')
    if not values['DB_URL'].startswith('jdbc:postgresql://'):
        raise ValueError('INVALID_JDBC_URL')
    parsed = urlsplit(values['DB_URL'][5:])
    if parsed.path != '/p1_2' or values['DB_USERNAME'] != 'p1_2' or parsed.username or parsed.password:
        raise ValueError('WRONG_DATABASE_OR_ROLE')
    parameters = {name.lower(): value for name, value in parse_qs(parsed.query).items()}
    if {'user', 'password', 'sslpassword'} & parameters.keys() or parsed.fragment:
        raise ValueError('URL_CONTAINS_CREDENTIALS')
    if parameters.get('sslmode') not in (['require'], ['verify-ca'], ['verify-full']):
        raise ValueError('SSL_REQUIRED')
    return {'AGENT_' + key: value for key, value in values.items()}


def main() -> int:
    """명시한 오프라인 역사 검증만 허용하고 현재 DB 접근·적용을 거부한다.

    Args: CLI --offline-check, 선택적 --repository. 옛 --apply는 즉시 거부한다.
    Returns: 성공 0 또는 실패 종료 코드.
    Raises: 인자 오류는 argparse 종료. 다른 오류는 비밀 없는 코드로 변환.
    Side Effects: --offline-check에서만 승인된 역사 SQL 사본과 Java 검증 프로세스 생성. DB 접속 없음.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--apply', action='store_true', help='폐기된 실행 모드: DB 접속 전에 거부')
    mode.add_argument('--offline-check', action='store_true', help='최초 17개 카탈로그의 역사 검증만 수행; 최신 18개 migration 적용 도구가 아님')
    parser.add_argument('--repository', type=Path, default=REPOSITORY)
    arguments = parser.parse_args()
    if not arguments.offline_check:
        print('SCENARIO_MIGRATION wrapper_failed code=HISTORICAL_RUNNER_RETIRED')
        return 1
    try:
        catalog = prepare_catalog(arguments.repository)
        child_environment = {key: os.environ[key] for key in ('PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL') if key in os.environ}
        child_environment['AGENT_MIGRATION_DIRECTORY'] = str(catalog)
        if not arguments.offline_check:
            child_environment.update(credentials(arguments.repository))
        argument = '--offline-check' if arguments.offline_check else '--apply' if arguments.apply else '--preflight'
        command = [str(JAVA), '-XX:-UsePerfData', '-Djava.io.tmpdir=' + str(ROOT), '--class-path', classpath(), str(arguments.repository / 'scripts/scenario-data/ApplyScenarioMigrations.java'), argument]
        result = subprocess.run(command, env=child_environment, capture_output=True, text=True, timeout=240, check=False)
        for line in result.stdout.splitlines():
            if re.fullmatch(r'SCENARIO_MIGRATION [A-Za-z0-9_= .-]+', line):
                print(line)
        if result.returncode:
            print('SCENARIO_MIGRATION wrapper_failed child_exit=' + str(result.returncode))
        return result.returncode
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) and re.fullmatch(r'[A-Z_]+', str(error)) else type(error).__name__
        print('SCENARIO_MIGRATION wrapper_failed code=' + code)
        return 1


if __name__ == '__main__':
    sys.exit(main())
