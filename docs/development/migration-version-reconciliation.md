# 계획 snapshot migration 번호 정정 절차

PR #138 작성 당시에는 실행하지 않은 운영 조치 계획이었다. **2026-11-30 사용자가 승인한 Agent 개선과 2024·2025 시나리오 적재 과정에서 아래 특정 RDS의 번호 정정을 실행했다.** `migrate_history_runtime.py`가 검토한 17개 성공 이력·원본 SQL 해시·스키마를 검사한 뒤 계획 이력의 version/script만 1300으로 정정했다. 실제 Flyway로 master Excel 1200과 검토 의견 공개 뷰 1400을 적용해 현재 성공 이력은 19개다. 기존 `financial_line`, `financial_value`, `review_explanation`, `master_source`의 건수·행 집계 SHA가 전후 일치했다. 감사 기록은 승인된 `/private/tmp/pl-agent-verification/history-2024-2025/migration-before.json`과 `migration-after.json`에 보존한다.

아래는 당시 검토한 18개 카탈로그 기준의 상세 절차다. 다른 DB에 그대로 실행하지 않으며 현재 카탈로그에는 1400도 포함된다. 재실행 시 현재 이력·예상 pending을 다시 확인한다. 이력 번호 정정과 검토 의견 뷰 확장은 원본 재무값·소명 답변을 변경하지 않는다.

## 충돌과 저장소의 정리

최신 develop의 PR #136은 `V20261130_1200__master_excel_objects.sql`로 월간·연간 master에 `file_object_key`를 추가했다. 먼저 시나리오를 적재한 RDS에서는 같은 1200 버전에 `master_plan_snapshot.sql`이 적용돼 있었다. 두 SQL은 다른 작업이므로 checksum을 하나로 맞추는 일반 `flyway repair`로 해결할 수 없다.

공유된 develop의 **1200 master Excel migration은 그대로 유지**한다. 이 PR의 계획 snapshot은 **`V20261130_1300__master_plan_snapshot.sql`**로 재번호화했다. SQL 바이트는 변경하지 않았다.

| 구분 | 값 |
|---|---|
| 계획 snapshot SQL SHA-256 | `0503c6edc6c804e66d13afc15b3cf9a407cc2604cf3e7902cae8053f65f47c54` |
| 기존 RDS Flyway 버전 | `20261130.1200` |
| 기존 description / script | `master plan snapshot` / `V20261130_1200__master_plan_snapshot.sql` |
| 기존 Flyway checksum | `2096787823` |
| 정정할 version / script | `20261130.1300` / `V20261130_1300__master_plan_snapshot.sql` |
| 정정하지 않을 값 | checksum, description, installed_rank, installed_on, installed_by, execution_time, type, success |

**아래 이력 정정은 1200에 계획 snapshot이 적용된 특정 RDS에만 해당**한다. 버전·script·checksum이 하나라도 다르면 중단한다. 환경별 적용 방식은 다음과 같다.

| 환경 | 적용 방식 |
|---|---|
| 새 빈 DB | 최신 18개 고유 migration을 정상 버전 순서로 적용 |
| develop의 1200 master Excel을 이미 적용한 DB | 이력 수정 없음. 1100 insight 이력 migration이 1200보다 낮으므로 유지보수 실행에 한해 `outOfOrder=true` 사용. 실제 pending이 1100·1300 두 건인지 검증한 뒤 둘 다 실행·validate |
| 1200에 계획 snapshot을 적용한 시나리오 RDS | 아래 한 행 식별자 정정 후, 누락된 master Excel 1200 한 건을 `outOfOrder=true`로 실행·validate |

기존 DB에 신버전 애플리케이션을 먼저 기동해 자동 Flyway가 처리하게 두지 않는다. 낮은 미적용 버전은 기본 `outOfOrder=false`에서 ignored로 판정되거나 validation 실패를 일으킬 수 있다. 대상별 유지보수 migration과 validate를 끝낸 후 애플리케이션을 교체한다.

## 사전 확인과 배포 조건

1. 승인·확정 발행 및 모든 자동 migration 실행자를 중지한다. 구버전 backend는 `plan_submission_id`를 기록하지 않으므로 migration과 신버전 교체 사이에 master를 발행하면 안 된다.
2. 승인된 보관 위치에 Flyway history 전체, 계획 snapshot 행과 뷰 정의의 감사 사본을 남긴다. 비밀번호·접속 토큰을 기록하지 않는다.
3. 다음 조회로 1200 행의 **실제 installed_rank**를 기록한다. 17이라고 추정해 UPDATE 조건을 만들지 않는다.

```sql
SELECT current_database(), current_user;
SELECT installed_rank, version, description, type, script, checksum,
       installed_by, installed_on, execution_time, success
FROM public.flyway_schema_history ORDER BY installed_rank;

SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND ((table_name = 'master_source' AND column_name = 'plan_submission_id')
       OR (table_name IN ('master_version', 'annual_master')
           AND column_name = 'file_object_key'));

SELECT pg_get_viewdef('report.report_source'::regclass, true);
SELECT count(*) AS source_count,
       count(plan_submission_id) AS frozen_plan_count
FROM public.master_source;
```

확인된 예외 RDS의 상태는 성공 SQL 이력 17건, 계획 snapshot 1200 한 건, 1300 없음, `master_source.plan_submission_id` 존재, 두 master의 `file_object_key` 부재다. 원본 SQL의 SHA-256과 현재 저장소의 18개 **고유 버전**도 확인한다. 다르면 아래 절차를 수정해서 강행하지 말고 다시 검토한다.

## 승인 후 이력의 식별자만 정정

아래 블록은 한 트랜잭션으로 이력 한 행의 version·script만 바꾼다. schema나 원본 금액을 변경하지 않으며, 나머지 이력 필드가 동일한지도 검사한다. **문서 작성 시 실행하지 않았다.** `COMMIT` 전에 사전 감사 결과와 반환된 행을 확인한다.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.flyway_schema_history IN ACCESS EXCLUSIVE MODE;

DO $reconcile$
DECLARE
    before_row public.flyway_schema_history%ROWTYPE;
    after_row public.flyway_schema_history%ROWTYPE;
    changed integer;
BEGIN
    IF current_database() <> 'p1_2' OR current_user <> 'p1_2' THEN
        RAISE EXCEPTION 'Unexpected database or role';
    END IF;
    IF (SELECT count(*) FROM public.flyway_schema_history) <> 17
       OR EXISTS (SELECT 1 FROM public.flyway_schema_history
                  WHERE success IS DISTINCT FROM true OR type <> 'SQL') THEN
        RAISE EXCEPTION 'History is not the reviewed 17 successful SQL migrations';
    END IF;
    SELECT * INTO STRICT before_row FROM public.flyway_schema_history
      WHERE version = '20261130.1200';
    IF before_row.script <> 'V20261130_1200__master_plan_snapshot.sql'
       OR before_row.description <> 'master plan snapshot'
       OR before_row.checksum IS DISTINCT FROM 2096787823
       OR before_row.type <> 'SQL' OR before_row.success IS DISTINCT FROM true
       OR EXISTS (SELECT 1 FROM public.flyway_schema_history
                  WHERE version = '20261130.1300') THEN
        RAISE EXCEPTION 'Plan snapshot history does not match the reviewed migration';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'master_source'
          AND column_name = 'plan_submission_id' AND data_type = 'bigint')
       OR EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name IN ('master_version', 'annual_master')
          AND column_name = 'file_object_key') THEN
        RAISE EXCEPTION 'Schema does not match the reviewed reconciliation state';
    END IF;

    UPDATE public.flyway_schema_history
       SET version = '20261130.1300',
           script = 'V20261130_1300__master_plan_snapshot.sql'
     WHERE installed_rank = before_row.installed_rank
       AND version = before_row.version AND script = before_row.script
       AND checksum = before_row.checksum AND success;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one renamed history row';
    END IF;
    SELECT * INTO STRICT after_row FROM public.flyway_schema_history
      WHERE installed_rank = before_row.installed_rank;
    IF (to_jsonb(before_row) - 'version' - 'script')
       IS DISTINCT FROM (to_jsonb(after_row) - 'version' - 'script') THEN
        RAISE EXCEPTION 'Unexpected history field change';
    END IF;
END
$reconcile$;

SELECT installed_rank, version, description, script, checksum, success
FROM public.flyway_schema_history WHERE version = '20261130.1300';
-- 반환 행과 감사 사본을 확인하고 승인된 작업자가 COMMIT 또는 ROLLBACK을 선택한다.
-- COMMIT;
```

## 누락된 master Excel 1200을 실제 적용

이력 정정이 commit된 뒤, 저장소의 최신 **18개 SQL**만 포함한 카탈로그와 기존 보안 접속 설정으로 Flyway를 실행한다. 설정은 `outOfOrder=true`, `target=20261130.1300`, `cleanDisabled=true`, `baselineOnMigrate=false`, `validateOnMigrate=true`를 이 유지보수 실행에만 적용한다. 일반 애플리케이션의 상시 설정으로 out-of-order를 켜지 않는다.

먼저 `info`와 `validate`로 기존 17개 성공 이력의 checksum이 일치하고, 미적용 대상이 **`V20261130_1200__master_excel_objects.sql` 한 개뿐인지** 확인한다. 다른 pending·missing·failed·checksum 오류가 있으면 migrate를 실행하지 않는다. 그 후 `migrate`에서 실제 실행 수가 1인지, `validate`가 성공하는지 확인한다. 기존 1300 계획 snapshot을 다시 실행하지 않는다.

사후 기대 상태는 성공 이력 18건, 1200 master Excel의 실제 out-of-order 실행 기록, 1300 계획 snapshot의 원 checksum·설치 순번 보존, 두 master의 nullable `file_object_key` 추가, 기존 `master_source.plan_submission_id`와 재무값·소명 불변이다. 금액·출처 대사와 승인·발행 테스트를 완료한 뒤 신버전 AI·backend·frontend를 같은 계약 버전으로 배포한다. 신규 master 발행은 원천 계획 고정 후 master XLSX를 생성한다. 기존 master XLSX는 PR #136의 파일 생성 API로 필요할 때 생성하며 이력 정정 과정에서 일괄 생성하지 않는다.

중간 오류가 나면 자동으로 checksum을 repair하거나 계획 SQL을 재실행하지 않는다. 정정 트랜잭션이 commit되었는지와 master Excel 적용 여부를 확인하고 기록된 사전·사후 상태를 기준으로 복구한다. `installed_rank`를 삭제·재삽입하거나 SQL을 적용하지 않은 채 성공 행을 추가하지 않는다.

## 최초 적재 실행기의 현재 범위

`scripts/scenario-data/apply_migrations.py`와 `ApplyScenarioMigrations.java`는 최초 적재 당시 17개 SQL의 **역사 카탈로그 오프라인 검사 전용**으로 전환했다. Python과 Java 진입점 모두 `--offline-check` 외에는 DB 연결 전에 거부한다. 옛 카탈로그의 계획 1200 파일명은 현재 1300 SQL의 동일 바이트에 매핑한다. 이 도구를 최신 18개 migration 적용이나 운영 이력 정정에 사용하지 않는다.

관련 문서: [시나리오 적재 기록](scenario-dataset.md), [함수 명세](function-reference.md).
