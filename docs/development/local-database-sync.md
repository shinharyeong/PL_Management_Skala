# RDS snapshot과 로컬 DB 동기화

운영 RDS의 스키마·업무 데이터를 같은 시점의 로컬 개발 자료로 복원하는 절차다. 방향은 RDS → 로컬이며 운영 DB를 로컬 값으로 덮어쓰지 않는다. [동기화 스크립트](../../scripts/sync-rds-local.py)는 기존 로컬 데이터 삭제, 컨테이너 교체, 운영 파일 저장소 복사를 수행하지 않는다.

## 대상과 보존

| 항목 | 값 |
| --- | --- |
| RDS | 기존 SSL 터널 `127.0.0.1:25432/p1_2`, `backend/.env` 사용 |
| 로컬 | `127.0.0.1:15432/skala_demo`, 저장소 `.env`의 `POSTGRES_*` 사용 |
| DB 버전 | RDS PostgreSQL 18.6, 로컬 도구 이미지 PostgreSQL 18.4; 동일 major 18 |
| 확장 | `vector` 0.8.2, `plpgsql` 1.0 |
| DB 인코딩·locale | RDS와 같은 UTF8, libc `en_US.UTF-8` collation·ctype |
| 도구 이미지 | `pgvector/pgvector:0.8.2-pg18` |
| 작업 경로 | `/private/tmp/pl-agent-verification/rds-local-sync/` |
| 비밀값 | dotenv에서 메모리로 읽고 Docker 환경으로만 전달. 명령 인자·출력·Git에 기록하지 않음 |

기존 PostgreSQL 16의 `skala-local_postgres_data` 볼륨과 DB dump는 별도로 보존한다. 컨테이너는 Compose의 PostgreSQL 18 컨테이너로 교체하지만 16의 데이터 디렉터리를 18에 직접 연결하지 않는다. 새 PostgreSQL 18 볼륨을 15432 포트에 준비한 후 복원하며, 복원 전 로컬 백엔드·자동 작업을 중지해 자료가 다시 생기지 않게 한다. 기존 로컬 dump는 같은 작업 폴더의 `local-pg16-before.dump`로 보존한다.

두 DB의 소유자·접속 계정·ACL은 환경에 맞게 유지한다. 스키마와 업무 데이터의 동일성이 목표이며 RDS 역할·네트워크·권한 설정까지 복제하는 작업이 아니다. minor 버전은 다르므로 같은 서버 바이너리를 복제했다고 표현하지 않는다.

복원 전 인코딩·collation·ctype·locale provider도 일치해야 한다. 기본 `C` locale의 빈 로컬 DB는 한글 정렬 의미가 달라질 수 있어 중단한다. 실행 담당자가 기존 DB 보존과 새 대상의 빈 상태를 확인한 뒤 RDS와 같은 locale로 대상을 준비한다. 스크립트가 기존 DB를 삭제하거나 locale를 임의 변경하지 않는다.

## 실행

저장소 루트에서 실행한다. 예시 가상환경은 앞서 허용된 검증 환경이며 `Data/`는 사용하지 않는다.

```bash
# 연결·버전·스키마·확장 확인. 파일 생성·DB 변경 없음.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/sync-rds-local.py --check

# 사용자가 승인한 동기화. 기존 업무 객체가 하나라도 있는 로컬 DB에는 복원하지 않는다.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/sync-rds-local.py --apply

# 보존한 dump를 재사용할 때. 같은 SHA·같은 locale·빈 로컬 DB가 모두 필요하다.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/sync-rds-local.py --restore-snapshot

# 복원한 로컬과 저장된 snapshot의 모든 업무 행·스키마·sequence 대사. 읽기만 수행.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/sync-rds-local.py --verify

# 현재 RDS까지 다시 대사. 이후 운영 변경이 있으면 불일치가 정상일 수 있다.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/sync-rds-local.py --verify-current
```

별도 로컬 설정은 `--local-env /절대/경로/.env`로 지정한다. 접속 대상은 여전히 위 로컬 주소·DB·사용자로 제한한다. Docker Desktop의 `host.docker.internal`을 통해 기존 호스트 포트에 연결한다.

`--apply`가 만드는 파일은 `rds.dump`, `manifest.json`, `verification.json`이다. 폴더는 0700, 파일은 0600이며 기존 파일을 덮어쓰지 않는다. dump에는 운영 데이터가 있으므로 PR·Git·공유 폴더에 넣지 않는다. 실패한 dump나 manifest도 자동으로 삭제하지 않으며, 원인 확인 뒤 실행 담당자가 재개 경로를 판단한다. 이 명령은 생성·복원 승인을 대신하지 않는다.

## 일관성과 검증

RDS 연결에서 읽기 전용 `REPEATABLE READ` 트랜잭션을 열고 `pg_export_snapshot()`을 전달해 `pg_dump`와 모든 업무 행의 조회 시점을 고정한다. `public`·`report`의 일반 테이블과 materialized view는 `to_jsonb(row)::text`를 C collation으로 정렬한 뒤 UTF-8 바이트와 줄바꿈을 SHA-256으로 누적한다. 행 수뿐 아니라 전체 행의 값을 비교한다. 확장 소유 테이블은 별도로 관리되는 객체이므로 업무 행 해시에서 제외하고 확장 이름·버전을 확인한다.

열·기본값·제약·인덱스·뷰·sequence 정의·업무 함수·트리거·enum·확장 버전도 대조한다. 타임존은 UTC, float 출력은 `extra_float_digits=3`으로 맞춘다. 덤프에 들어가는 전체 데이터는 동일한 snapshot이며, 별도 애플리케이션 스키마가 추가되면 확인 범위 밖의 데이터를 누락하지 않도록 중단한다.

sequence의 `last_value`·`is_called`는 MVCC snapshot 대상이 아니므로 dump 전후가 같아야 한다. 값이 달라지면 동시 쓰기가 있었다고 보고 복원 전에 중단한다. 로컬 복원은 `--single-transaction --exit-on-error --no-owner --no-acl`로 실행한다. 복원 후 모든 업무 행 해시·구조·sequence가 일치해야 `verification.json`을 남긴다.

PG18.6과 18.4의 deparser는 동일한 문자열 배열의 `varchar[] → text[]`를 배열 전체 캐스트 또는 원소별 캐스트로 다르게 출력할 수 있다. 이때 문자열 리터럴의 해당 캐스트만 정규화해 비교하며 원 manifest에는 실제 SQL을 보존한다. 리터럴 값·WHERE 연산자·조건·비문자형 캐스트·문자열 내부 SQL은 바꾸지 않는다. 다른 구조 차이는 계속 불일치로 처리한다.

`--restore-snapshot`은 기존 dump SHA를 먼저 검사하고 기존 manifest를 덮어쓰지 않는다. 이전 manifest에 locale 정보가 없으면 현재 RDS의 DB명·서버 버전이 같은지 확인한 뒤 현재 RDS locale와 대조하고 이 사실을 새 검증 기록에 남긴다. 기존 `verification.json`이 있으면 새 파일명에 시각 suffix를 붙인다. 비어 있지 않은 대상은 재복원하지 않으며 대상을 정리하는 기능도 없다.

복원 보호와 위 SQL 표현 경계는 실제 DB 없이 검증할 수 있다.

```bash
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B -m unittest discover -s scripts -p test_sync_rds_local.py
```

`--verify`는 완료 당시 snapshot과 비교한다. `--verify-current`는 현재 RDS를 새 snapshot으로 읽어 비교하므로 운영에서 새 실행·업로드·승인이 생기면 당시 복원이 정상이어도 달라질 수 있다. 스냅샷 동기화는 지속적인 양방향 복제가 아니다.

## 파일 저장소

DB의 `object_key`는 파일 자체가 아니다. 로컬 원본 다운로드까지 확인하려면 운영 `/data/storage` 또는 검증된 기존 로컬 저장소를 로컬의 영속 `/data/storage`에 복사하고 파일 SHA도 대조한다. 기존 파일을 무조건 지우거나 `Data/`에서 임의 복구하지 않는다.

2026-11-30 사전 조사에서는 RDS의 서로 다른 파일 참조 1,568개 중 1,565개가 현재 검증 저장소에 있었다. 남은 3개는 기존 제출 1번(DRAFT)의 원본 XLSB·파싱 JSON·검증 JSON이며 운영 저장소에도 없었다. 동일화 과정의 새 누락과 원래 존재하던 누락을 구분해서 결과에 남긴다. 파일 데이터는 이 스크립트의 DB 행 해시 검증에 포함되지 않는다.

함수별 계약은 [함수 명세서](function-reference.md)의 RDS·로컬 동기화 항목을 참고한다.

## 2026-11-30 동기화 결과

최신 develop의 마이그레이션 충돌을 정리한 RDS의 21개 적용 이력을 포함해 복원했다. 복원 당시 스냅샷 및 복원 후 현재 RDS와의 읽기 대사 모두 44개 테이블·135,065개 행·31개 시퀀스가 일치했다. 열·제약·인덱스·뷰·업무 함수와 UTF8·`en_US.UTF-8` locale도 확인했다. SQL 정의는 위에서 설명한 동일 배열 캐스트 표현만 정규화했다.

기존 PostgreSQL 16의 `skala-local_postgres_data` 볼륨과 `local-pg16-before.dump`는 보존했다. PostgreSQL 18은 `skala-local_postgres18_data` 볼륨을 사용한다. 원본·증빙·파싱 결과 1,611개를 `skala-local_backend_data`의 `/storage`에 복사하고 기존 검증 저장소와 SHA256을 전수 대조했다. 운영에도 없는 기존 초안의 파일 3개는 임의 생성하지 않았다.

`run_runtime.py --local-db --read-only`로 18082/18083 서버를 실행하고 `http://127.0.0.1:5174/prototype.html#/decision-agent`를 해당 로컬 DB에 연결했다. 기본 develop 작업 폴더는 최신 develop으로 fast-forward pull했으며 이번 미병합 기능은 별도 PR 브랜치에서 유지한다.
