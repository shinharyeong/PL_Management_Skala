import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.flywaydb.core.Flyway;

/** 검토뷰 이력 1400→1600 정정 뒤 최신 develop의 두 migration만 실제 Flyway로 적용한다. */
class MigrateHistoryRuntime {
    /** 목적: 예상하지 않은 migration이 있으면 적용 전에 중단한다.
     * Args: args 없음, 환경의 DB 설정과 검토한 migration 경로.
     * Returns: 없음. Raises: 검증·DB 오류는 비밀 없는 코드로 종료한다.
     * Side Effects: report_answer_cell 생성·reflected_at 승인 시각 backfill과 Flyway 이력만 변경한다. */
    public static void main(String[] args) {
        try {
            if (args.length != 0) throw new IllegalArgumentException("UNEXPECTED_ARGUMENT");
            Flyway flyway = Flyway.configure()
                    .dataSource(System.getenv("AGENT_DB_URL"), System.getenv("AGENT_DB_USERNAME"), System.getenv("AGENT_DB_PASSWORD"))
                    .locations("filesystem:" + System.getenv("AGENT_MIGRATION_DIRECTORY"))
                    .outOfOrder(true).target("20261130.1600").cleanDisabled(true)
                    .baselineOnMigrate(false).validateOnMigrate(true).load();
            var validation = flyway.validateWithResult();
            boolean onlyExpectedPending = validation.invalidMigrations != null && !validation.invalidMigrations.isEmpty() && validation.invalidMigrations.stream().allMatch(m ->
                    Set.of("20261130.1400", "20261130.1500").contains(m.version)
                    && m.errorDetails.errorCode.toString().equals("RESOLVED_VERSIONED_MIGRATION_NOT_APPLIED"));
            if (!validation.validationSuccessful && !onlyExpectedPending) {
                validation.invalidMigrations.forEach(m -> System.out.println("HISTORY_MIGRATION invalid=" + m.version + " code=" + m.errorDetails.errorCode));
                throw new IllegalStateException("MIGRATION_VALIDATION_FAILED");
            }
            Set<String> pending = Arrays.stream(flyway.info().pending()).map(m -> m.getScript()).collect(Collectors.toSet());
            Set<String> expected = Set.of("V20261130_1400__report_answer_cell.sql", "V20261130_1500__review_item_reflected.sql");
            if (!expected.containsAll(pending)) {
                System.out.println("HISTORY_MIGRATION pending=" + pending);
                throw new IllegalStateException("UNEXPECTED_PENDING_MIGRATION");
            }
            var result = flyway.migrate();
            if (result.migrationsExecuted != pending.size() || !flyway.validateWithResult().validationSuccessful)
                throw new IllegalStateException("MIGRATION_RESULT_MISMATCH");
            System.out.println("HISTORY_MIGRATION applied=" + result.migrationsExecuted + " validated=true");
        } catch (Exception error) {
            String code = error.getMessage();
            System.out.println("HISTORY_MIGRATION failed=" + (code != null && code.matches("[A-Z_]+") ? code : error.getClass().getSimpleName()));
            System.exit(1);
        }
    }
}
