# 공유 develop과 시나리오 migration 번호 정정

PR #138 작성 당시에는 실행하지 않은 운영 조치 계획이었다. **2026-11-30 사용자가 승인한 Agent 개선과 2024·2025 시나리오 적재 과정에서 특정 RDS의 첫 번째 번호 정정을 실행했다.** 당시 `migrate_history_runtime.py`는 17개 성공 이력·원본 SQL 해시·스키마를 검사한 뒤 계획 이력의 version/script만 1300으로 정정했다. 실제 Flyway로 master Excel 1200과 검토 의견 공개 뷰 1400을 적용해 성공 이력 19개가 됐다. 기존 `financial_line`, `financial_value`, `review_explanation`, `master_source`의 건수·행 집계 SHA가 전후 일치했다. 당시 감사 기록은 승인된 `/private/tmp/pl-agent-verification/history-2024-2025/migration-before.json`과 `migration-after.json`에 보존한다.

이후 PR #139가 공유 develop에 답안지 칸 1400과 승인 항목 시각 1500을 추가했다. 최신 카탈로그는 **21개**이며 우리 검토 의견 뷰를 **1600**으로 재번호화한다. SQL 본문은 변경하지 않는다. 현재 실행기는 아래 19→21개 통합 절차만 담당한다. 뒤의 17→18개 상세 절차는 첫 번째 정정의 역사 기록이며 현재 DB에 다시 실행하지 않는다.

## 최신 develop 통합: 검토 의견 뷰 1400 → 1600

| 구분 | 고정 값 |
| --- | --- |
| 기존 검토뷰 script / version | `V20261130_1400__report_explanation_review_context.sql` / `20261130.1400` |
| 새 검토뷰 script / version | `V20261130_1600__report_explanation_review_context.sql` / `20261130.1600` |
| 검토뷰 SHA-256 / Flyway checksum | `01389c4c95626d5218758cb2845c9cd4603a935a1a39b087f172752cd4db8f4b` / `850574338` |
| 공유 1400 답안지 칸 SQL SHA-256 | `630aa71c0b7aa80e35988f0338d76261c43b3141eeec26293b6b78896413ef14` |
| 공유 1500 승인 항목 시각 SQL SHA-256 | `9b4f6932ca3bf904746947351dc89a43b5f1451eaf9c066f09c249600f3bb194` |

`scripts/scenario-data/migrate_history_runtime.py`는 카탈로그 21개 파일의 SHA를 먼저 확인한다. DB에 적용된 각 script·version·description·checksum·성공 상태를 고정 SQL과 대조하고, master 파일 열·계획 snapshot·검토뷰 열 및 두 신규 스키마의 실제 존재 상태를 확인한다. 검토뷰가 옛 1400인 19개 상태, 식별자 정정 뒤 19개 상태, 답안지 칸까지 적용한 20개 상태, 모두 적용된 21개 상태만 허용한다. 새 빈 DB나 옛 17개 DB는 일반 Flyway 또는 별도로 검토한 절차를 사용한다.

1. 업무 쓰기와 자동 migration 실행자를 멈추고 승인된 경로에 사전 감사 기록을 남긴다.
2. `python -B scripts/scenario-data/migrate_history_runtime.py`로 읽기 점검한다. 최초 통합이면 `rename=true`, pending은 공유 1400·1500 두 건이어야 한다.
3. 승인된 실행자가 같은 명령에 `--apply`를 추가한다. 이력 테이블 잠금 뒤 전체 이력을 다시 대조하고 **검토뷰 한 행의 version/script만** 바꾼다. description·checksum·설치 순번·시각 등 다른 필드는 보존한다.
4. Java 실행기가 `target=20261130.1600`, `outOfOrder=true`, `cleanDisabled=true`로 실제 Flyway validate·migrate를 실행한다. pending은 공유 1400·1500의 부분집합만 허용하며 검토뷰를 다시 적용하지 않는다.
5. 성공 이력 21개와 기존 이력 불변을 검사한다. 원본 9개 영역은 행 건수·SHA로 대조한다. `review_item`은 새 `reflected_at`만 제외한 모든 기존 열을 비교하고, 새 열은 migration과 같은 승인 상태·현재 회차·제출 승인 시각에서 구한 기대 해시와 별도로 대조한다. 새 `report_answer_cell`은 빈 상태여야 하며 재실행 시 기존 내용은 보존돼야 한다.

감사 파일은 `migration-integration-before.json`과 `migration-integration-after.json`이며 첫 번째 정정 기록을 덮어쓰지 않는다. 도중 실패하면 실제 적용 이력과 스키마를 다시 읽고 검토된 재개 상태인지 확인한다. 일괄 `repair`, checksum 덮어쓰기, 성공 행 삭제·재삽입은 하지 않는다. 개발 저장소가 바뀌거나 카탈로그 밖 migration이 보이면 중단한다.

1500은 금액·조직 회신을 수정하지 않지만, 기존 검토 항목에 **승인 당시 반영 여부를 나타내는 시각**을 추가한다. 전체 JSON 행 해시는 새 열 때문에 달라지므로 이 변경을 원본 손상 또는 값 불변으로 뭉뚱그려 판단하지 않는다. `reflected_at`은 아카이브 엑셀의 승인 항목 표시 기준이며, 확정 원천의 과거 수락 소명·승계 이력을 조회하는 Agent Tool에 전역 필터로 적용하지 않는다.

`verify_history.py`의 옛 manifest 검사는 이행 전 새 열 부재·이행 후 정확 backfill·현재 checksum 및 값 일치가 모두 증명된 경우에만 새 열 하나를 제외한다. 옛 원본 해시 검사는 다시 수행하며 감사 파일 부재나 다른 값 변경을 무시하지 않는다. 새 snapshot은 열 목록까지 기록하므로 이미 `reflected_at`을 보호하던 snapshot에서 해당 열을 사후에 제외할 수 없다. 이 정합·재개·거부·원본 보존 경로는 DB를 만들지 않는 13개 회귀 테스트로 검증한다.

## 첫 번째 정정의 역사 기록: 계획 snapshot 1200 → 1300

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
