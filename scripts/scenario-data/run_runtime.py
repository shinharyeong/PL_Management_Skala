"""승인된 합성 적재 실행용 서버. 백엔드만 업무 쓰기 허용, AI 조회 전용·자동 작업 중지."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import time
from urllib.parse import parse_qsl, quote, unquote, urlencode, urlsplit, urlunsplit

from dotenv import dotenv_values
from psycopg.conninfo import make_conninfo

ROOT = Path(__file__).resolve().parents[2]
WORK = Path("/private/tmp/pl-agent-verification/scenario-2026")
PYTHON = Path("/private/tmp/pl-agent-verification/venv/bin/python")
JAVA = Path("/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java")


def database_values(local_db: bool = False) -> dict[str, str]:
    """기존 RDS 터널 또는 명시한 로컬 DB의 접속 설정을 선택한다.

    Args: local_db: True이면 ROOT/.env의 POSTGRES_DB/USER/PASSWORD와 고정 로컬 포트를 사용한다.
    Returns: 접속 대상에 맞는 DB_URL/DB_USERNAME/DB_PASSWORD를 포함한 백엔드 설정 사본.
    Raises: ValueError: RDS 설정이 기존 루프백 터널이 아님. KeyError: 필수 로컬 설정 누락·빈 값.
    Side Effects: 기존 dotenv만 읽는다. 비밀 출력·파일 생성·DB 접속은 없다.
    """
    values = {key: value for key, value in dotenv_values(ROOT / "backend/.env").items() if value is not None}
    if local_db:
        local = dotenv_values(ROOT / ".env")
        for key in ("POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"):
            if not local.get(key):
                raise KeyError(key)
        values.update(DB_URL="jdbc:postgresql://127.0.0.1:15432/" + quote(local["POSTGRES_DB"], safe="")
                      + "?sslmode=disable", DB_USERNAME=local["POSTGRES_USER"], DB_PASSWORD=local["POSTGRES_PASSWORD"])
        return values
    parts = urlsplit(values["DB_URL"].removeprefix("jdbc:"))
    if parts.hostname != "127.0.0.1" or parts.port != 25432:
        raise ValueError("EXISTING_LOCAL_RDS_TUNNEL_REQUIRED")
    query = dict(parse_qsl(parts.query))
    query["sslmode"] = "require"
    values["DB_URL"] = "jdbc:" + urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    return values


def environments(readonly: bool = False, local_db: bool = False) -> tuple[dict[str, str], dict[str, str]]:
    """비밀값은 메모리에서만 읽어 백엔드 쓰기·AI 조회 환경을 분리한다.

    Args: readonly: 별도 포트의 DB 읽기 전용 검증 서버 여부. local_db: ROOT/.env로 로컬 DB를 선택한다.
    Returns: backend와 AI 자식 프로세스 환경.
    Raises: ValueError: 기존 로컬 RDS 터널이 아닌 설정. KeyError: 접속 필수 설정 누락.
    Side Effects: 기존 dotenv만 읽는다. DB·네트워크·파일 생성은 없다.
    """
    backend_values = database_values(local_db)
    ai_values = {k: v for k, v in dotenv_values(ROOT / "ai/.env").items() if v is not None}
    parts = urlsplit(backend_values["DB_URL"].removeprefix("jdbc:"))
    query = dict(parse_qsl(parts.query))
    query["options"] = "-c default_transaction_read_only=" + ("on" if readonly else "off")
    backend_values["DB_URL"] = "jdbc:" + urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    common = {k: v for k, v in os.environ.items() if not k.startswith("SPRING_MAIL_") and
              k not in ("SPRING_PROFILES_ACTIVE", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS")}
    token = secrets.token_urlsafe(40)
    common.update(PYTHONDONTWRITEBYTECODE="1", REPORT_AI_TOKEN=token)
    backend = {**common, **backend_values, "REPORT_AI_TOKEN": token,
        "SPRING_DATASOURCE_URL": backend_values["DB_URL"], "SPRING_DATASOURCE_USERNAME": backend_values["DB_USERNAME"],
        "SPRING_DATASOURCE_PASSWORD": backend_values["DB_PASSWORD"],
        "REPORT_AI_URL": "http://127.0.0.1:18000", "REPORT_AI_REQUIRE_TOKEN": "true", "REPORT_AI_TIMEOUT_SECONDS": "300",
        "SERVER_PORT": "18080", "SERVER_ADDRESS": "127.0.0.1", "SPRING_FLYWAY_ENABLED": "false",
        "SPRING_SQL_INIT_MODE": "never", "SPRING_JPA_HIBERNATE_DDL_AUTO": "validate",
        "SPRING_DATASOURCE_HIKARI_READ_ONLY": str(readonly).lower(), "SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE": "4",
        "SPRING_DATASOURCE_HIKARI_MINIMUM_IDLE": "1", "APP_AUTH_DEV_LOG_CODE": "true",
        "APP_PARSER_SWEEPER_ENABLED": "false", "NOTIFICATION_OVERDUE_SCAN_CRON": "-",
        "APP_INSIGHT_AUTO_RUN_ENABLED": "false", "APP_DEV_TOOLS_ENABLED": "true",
        "APP_DEV_TOOLS_REQUIRE_ACCESS_KEY": "false", "APP_STORAGE_LOCAL_ROOT": str(WORK / "storage"),
        "PARSER_PYTHON": str(PYTHON), "PARSER_SOURCE_DIRECTORY": str(ROOT / "parser/src")}
    backend = {k: v for k, v in backend.items() if not k.startswith("SPRING_MAIL_") and k != "SPRING_PROFILES_ACTIVE"}
    ai = {**common, **ai_values, "REPORT_AI_TOKEN": token, "AI_ENV_FILE": "/dev/null",
        "AI_BACKEND_URL": "http://127.0.0.1:18080", "AI_REQUIRE_INTERNAL_TOKEN": "true", "AI_DB_SCHEMA": "report",
        "AI_DATABASE_URL": make_conninfo(host=parts.hostname, port=parts.port, dbname=unquote(parts.path.lstrip("/")),
            user=backend_values["DB_USERNAME"], password=backend_values["DB_PASSWORD"], sslmode=query["sslmode"],
            options="-c default_transaction_read_only=on")}
    if readonly:
        backend.update(SERVER_PORT='18082', REPORT_AI_URL='http://127.0.0.1:18083')
        ai.update(AI_BACKEND_URL='http://127.0.0.1:18082',
                  AI_CACHE_DIR=str(WORK / 'readonly-cache'), OUTPUT_DIR=str(WORK / 'readonly-output'))
    return backend, ai


def main() -> None:
    """승인된 실행자가 지정한 서버만 교체하고 합성 적재용 런타임 수명을 관리한다.

    Args: CLI --check는 환경 확인만, --stop-pid는 대체할 기존 PID 목록, --read-only는 별도 포트·DB 조회 전용 검증.
    --local-db는 ROOT/.env의 로컬 DB를 선택한다. 생략하면 기존 RDS 터널을 사용한다.
    Returns: 없음.
    Raises: ValueError/KeyError: 접속 설정 오류. RuntimeError: 포트 사용 중. OSError: 승인 경로·실행 파일 접근 실패.
    Side Effects: 실제 실행 시 지정 PID 종료, 승인 경로 jar·로그·storage 폴더 생성과 서버 시작.
    DB 스키마 변경·자동 인사이트·자동 마감 알림은 비활성화한다. 업무 API 쓰기는 호출자가 수행한다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--stop-pid", type=int, action="append", default=[])
    parser.add_argument("--read-only", action='store_true')
    parser.add_argument("--local-db", action="store_true")
    args = parser.parse_args()
    backend, ai = environments(args.read_only, args.local_db)
    backend_port, ai_port = (18082, 18083) if args.read_only else (18080, 18000)
    if args.check:
        database = urlsplit(backend["DB_URL"].removeprefix("jdbc:"))
        print({"backendReadOnly": args.read_only, "aiReadOnly": True, "automaticJobs": False,
               "databaseKind": "local" if args.local_db else "rds", "databaseHost": database.hostname,
               "databasePort": database.port, "databaseName": unquote(database.path.lstrip("/")),
               "parser": str(PYTHON), "storage": str(WORK / "storage"), "ports": [backend_port, ai_port]})
        return
    for pid in args.stop_pid:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    for _ in range(50):
        occupied = []
        for port in (backend_port, ai_port):
            with socket.socket() as sock:
                sock.settimeout(.1)
                if sock.connect_ex(("127.0.0.1", port)) == 0:
                    occupied.append(port)
        if not occupied:
            break
        time.sleep(.2)
    if occupied:
        raise RuntimeError("RUNTIME_PORTS_STILL_OCCUPIED")
    WORK.mkdir(mode=0o700, parents=True, exist_ok=True)
    (WORK / "storage").mkdir(mode=0o700, exist_ok=True)
    runtime = WORK / ('backend-readonly-runtime.jar' if args.read_only else 'backend-runtime.jar')
    shutil.copy2(ROOT / "backend/build/libs/backend-0.0.1-SNAPSHOT.jar", runtime)
    children, handles = [], []
    try:
        for name in (('backend-readonly.log', 'ai-readonly.log') if args.read_only else ("backend.log", "ai.log")):
            descriptor = os.open(WORK / name, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            os.chmod(WORK / name, 0o600)
            handles.append(os.fdopen(descriptor, "ab", buffering=0))
        children.append(subprocess.Popen([str(PYTHON), "-B", "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(ai_port)],
            cwd=ROOT / "ai", env=ai, stdout=handles[1], stderr=subprocess.STDOUT))
        children.append(subprocess.Popen([str(JAVA), "-Djava.io.tmpdir=" + str(WORK), "-jar", str(runtime)],
            cwd=ROOT / "backend", env=backend, stdout=handles[0], stderr=subprocess.STDOUT))
        print({"ai": children[0].pid, "backend": children[1].pid, "storage": str(WORK / "storage")}, flush=True)
        while all(child.poll() is None for child in children):
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for handle in handles:
            handle.close()


if __name__ == "__main__":
    main()
