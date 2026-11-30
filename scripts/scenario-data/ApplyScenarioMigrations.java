import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.TreeSet;
import java.util.logging.LogManager;
import java.util.stream.Collectors;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.flywaydb.core.api.MigrationInfoService;
import org.flywaydb.core.api.MigrationState;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.flywaydb.core.api.logging.Log;
import org.flywaydb.core.api.logging.LogFactory;
import org.flywaydb.core.api.output.MigrateResult;
import org.flywaydb.core.api.output.ValidateResult;

/** 최초 적재 17개 SQL의 역사 검증기. 현재는 --offline-check만 허용하며 모든 DB 접근 모드를 거부한다. */
class ApplyScenarioMigrations {
    private static final String PREFIX = "SCENARIO_MIGRATION ";
    private static final List<String> FILES = List.of(
        "V1__init_schema.sql",
        "V20261123_1500__seed_gap_threshold_guard.sql",
        "V20261124_1400__add_financial_line_names.sql",
        "V20261124_1500__report_views.sql",
        "V20261124_1600__explanation_category_rules.sql",
        "V20261125_1800__shared_ui_copy.sql",
        "V20261126_0900__decision_agent_analysis.sql",
        "V20261126_1000__decision_agent_research.sql",
        "V20261126_1100__decision_workflow.sql",
        "V20261124_2300__request_target_dispatch.sql",
        "V20261127_1200__monthly_comparison_policy.sql",
        "V20261127_1300__direct_item_approval.sql",
        "V20261127_1500__insight_pipeline.sql",
        "V20261127_1600__insight_signal_window.sql",
        "V20261130_1000__insight_claim_tracking.sql",
        "V20261130_1100__insight_run_history.sql",
        "V20261130_1200__master_plan_snapshot.sql");
    private static final List<String> HASHES = List.of(
        "1dd30e95678a69cd559f44bde61e1e5c56c9d966bb96df57fea3a78896c4eed7",
        "1991bce5daf5d577a97bcf7487afbf42fef533c78a11592b04df5315aba1416b",
        "f887f9958d828f01f654d3af9270b51c8602100718b3f3d0dcbfaccd3bd7516c",
        "2f1e8737c8ca473ae3583b5dfd84138e3de027f0ab4557f4f5d030558d7b46a7",
        "16c55bafbc958e4bd4aa802b390c2034402deffd9002aa4ce7f56e628388fd76",
        "99915ab4630ac60640f7318d6a75ab397d14053d40f0428dbc608bc7cd94be77",
        "da628666ba55688d4eb64346d50a081aae2ba8264ceb6fde63fa38b59752ba31",
        "c7372e9f66707d82a93c5459bf3819f349a11b1666be1f9640a99eefeeaf5c4d",
        "8ab80ba7fe9bb6f6465fe263515290fa6e26644c728b6c1cfaed205ed086a304",
        "15862bafb589691501728be7788a07e984b01a538fb5d8b5178624af6d819e4e",
        "703268630477b85944bcf7987e075964e1660270cb18ae308cd5c216a81283d1",
        "3af5e45b429ed95e1bc621f3076b12ced7979db818eb4607728e21777a208b89",
        "b30eccfbe90dea41f2b001a47f5956437587086e8acf1d9273f4f62076cf16e7",
        "b626e09008b90e40f436bacc0254360d3cef9078125d5df03a1cc5d590b962d9",
        "acfddc669de034a1fed37fdd0328b7742161d25ffd4a41df244098210b1d04a7",
        "0751b38025c795a8b9d9e60803a25574d9e8199ed7d7556a8ee0c1394f1d77b7",
        "0503c6edc6c804e66d13afc15b3cf9a407cc2604cf3e7902cae8053f65f47c54");
    private static final List<String> VERSIONS = List.of(
        "1", "20261123.1500", "20261124.1400", "20261124.1500",
        "20261124.1600", "20261125.1800", "20261126.0900",
        "20261126.1000", "20261126.1100", "20261124.2300",
        "20261127.1200", "20261127.1300",
        "20261127.1500",
        "20261127.1600",
        "20261130.1000",
        "20261130.1100",
        "20261130.1200");

    /** 목적: 조건 위반 시 즉시 중단한다. Args: 조건·비밀 없는 코드. Returns: 없음.
     * Raises: IllegalStateException. Side Effects: 없음. */
    private static void require(boolean condition, String code) {
        if (!condition) throw new IllegalStateException(code);
    }

    /** 목적: 필수 프로세스 환경 값을 읽는다. Args: 키. Returns: 비어 있지 않은 값.
     * Raises: IllegalStateException. Side Effects: 없음. */
    private static String env(String key) {
        String value = System.getenv(key);
        require(value != null && !value.isBlank(), "MISSING_ENV");
        return value;
    }

    /** 목적: 허용 SQL 목록과 사전 검토한 SHA-256을 확인한다. Args: 디렉터리.
     * Returns: 없음. Raises: 파일 오류·목록/내용 불일치. Side Effects: 파일 읽기만. */
    private static void verifyCatalog(Path directory) throws Exception {
        require(!Files.isSymbolicLink(directory), "CATALOG_SYMLINK");
        try (var files = Files.list(directory)) {
            Set<String> actual = files.map(p -> p.getFileName().toString()).collect(Collectors.toSet());
            require(actual.equals(Set.copyOf(FILES)), "CATALOG_LIST_CHANGED");
        }
        for (int i = 0; i < FILES.size(); i++) {
            Path file = directory.resolve(FILES.get(i));
            require(Files.isRegularFile(file) && !Files.isSymbolicLink(file), "CATALOG_FILE_INVALID");
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file)));
            require(hash.equals(HASHES.get(i)), "CATALOG_CONTENT_CHANGED");
        }
    }

    /** 목적: 대상 DB·계정과 기존 성공 이력을 읽기 전용 트랜잭션에서 확인한다.
     * Args: 예상 적용 건수(12 또는 17). Returns: 없음. Raises: SQL/검증 오류.
     * Side Effects: DB SELECT 후 rollback하며 영속 데이터를 변경하지 않음. */
    private static void verifyHistory(int expectedCount) throws Exception {
        Properties properties = new Properties();
        properties.setProperty("user", env("AGENT_DB_USERNAME"));
        properties.setProperty("password", env("AGENT_DB_PASSWORD"));
        properties.setProperty("connectTimeout", "10");
        properties.setProperty("socketTimeout", "70");
        properties.setProperty("ApplicationName", "agent-migration-preflight");
        try (Connection connection = DriverManager.getConnection(env("AGENT_DB_URL"), properties)) {
            connection.setAutoCommit(false);
            connection.setReadOnly(true);
            try (Statement statement = connection.createStatement()) {
                statement.setQueryTimeout(15);
                try (ResultSet rs = statement.executeQuery("SELECT current_database(), current_user")) {
                    require(rs.next() && "p1_2".equals(rs.getString(1)) && "p1_2".equals(rs.getString(2)), "WRONG_DATABASE_OR_ROLE");
                }
                try (ResultSet rs = statement.executeQuery("SELECT version, script, success, type, checksum FROM public.flyway_schema_history ORDER BY installed_rank")) {
                    int count = 0;
                    while (rs.next()) {
                        require(count < expectedCount, "UNEXPECTED_HISTORY_COUNT");
                        require(VERSIONS.get(count).equals(rs.getString(1)) && FILES.get(count).equals(rs.getString(2))
                            && rs.getBoolean(3) && "SQL".equals(rs.getString(4)) && rs.getObject(5) != null, "UNEXPECTED_HISTORY_ROW");
                        count++;
                    }
                    require(count == expectedCount, "UNEXPECTED_HISTORY_COUNT");
                }
                String objectQuery = "SELECT "
                    + "(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('decision_agent_analysis','decision_agent_research','decision_work_item')), "
                    + "(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('guard_decision_agent_baseline','guard_decision_agent_evidence','guard_decision_work_item')), "
                    + "(SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND t.tgname IN ('decision_agent_baseline_immutable','decision_agent_evidence_immutable','decision_work_item_immutable'))";
                try (ResultSet rs = statement.executeQuery(objectQuery)) {
                    int objects = 3;
                    require(rs.next() && rs.getInt(1) == objects && rs.getInt(2) == objects && rs.getInt(3) == objects, "AGENT_OBJECTS_UNEXPECTED");
                }
            }
            connection.rollback();
        }
        System.out.println(PREFIX + "history_success=" + expectedCount);
    }

    /** 목적: 신규 인사이트 객체와 기존 50개 source의 계획 snapshot 백필 전후를 확인한다.
     * Args: after 적용 후 여부. Returns: 없음. Raises: SQL·범위 불일치.
     * Side Effects: 읽기 전용 SELECT 후 rollback, 원천·업무 데이터 변경 없음. */
    private static void verifyScenarioSchema(boolean after) throws Exception {
        Properties properties = new Properties();
        properties.setProperty("user", env("AGENT_DB_USERNAME"));
        properties.setProperty("password", env("AGENT_DB_PASSWORD"));
        properties.setProperty("connectTimeout", "10");
        properties.setProperty("socketTimeout", "70");
        properties.setProperty("ApplicationName", "scenario-schema-preflight");
        try (Connection connection = DriverManager.getConnection(env("AGENT_DB_URL"), properties)) {
            connection.setAutoCommit(false);
            connection.setReadOnly(true);
            try (Statement statement = connection.createStatement()) {
                statement.setQueryTimeout(15);
                try (ResultSet rs = statement.executeQuery("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('insight_explanation_fact','insight_signal','insight_signal_evidence','insight_analysis_run') AND c.relkind='r'")) {
                    require(rs.next() && rs.getInt(1) == (after ? 4 : 0), "INSIGHT_OBJECTS_UNEXPECTED");
                }
                try (ResultSet rs = statement.executeQuery("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='master_source' AND column_name='plan_submission_id'")) {
                    require(rs.next() && rs.getInt(1) == (after ? 1 : 0), "PLAN_SNAPSHOT_COLUMN_UNEXPECTED");
                }
                try (ResultSet rs = statement.executeQuery("SELECT count(*), count(t.confirmed_plan_submission_id) FROM master_source ms JOIN master_version m ON m.id=ms.master_id JOIN request_target t ON t.request_id=m.request_id AND t.organization_id=ms.organization_id")) {
                    require(rs.next() && rs.getLong(1) == 50 && rs.getLong(2) == 50, "PLAN_SOURCE_COUNT_CHANGED");
                }
                if (after) {
                    try (ResultSet rs = statement.executeQuery("SELECT count(*) FROM master_source ms JOIN master_version m ON m.id=ms.master_id JOIN request_target t ON t.request_id=m.request_id AND t.organization_id=ms.organization_id WHERE ms.plan_submission_id IS DISTINCT FROM t.confirmed_plan_submission_id")) {
                        require(rs.next() && rs.getLong(1) == 0, "PLAN_SNAPSHOT_BACKFILL_MISMATCH");
                    }
                    try (ResultSet rs = statement.executeQuery("SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN ('insight_signal_run_window_group_key','insight_signal_legacy_master_window_group_key','insight_signal_track_history_idx')")) {
                        require(rs.next() && rs.getInt(1) == 3, "RUN_HISTORY_INDEX_MISSING");
                    }
                    try (ResultSet rs = statement.executeQuery("SELECT count(*) FROM report.report_source s JOIN master_version m ON m.request_id=s.request_id JOIN master_source ms ON ms.master_id=m.id AND ms.organization_id=s.organization_id WHERE s.kind='master' AND m.id=(SELECT mv.id FROM master_version mv WHERE mv.request_id=m.request_id ORDER BY mv.seq DESC LIMIT 1) AND s.plan_submission_id IS DISTINCT FROM ms.plan_submission_id")) {
                        require(rs.next() && rs.getLong(1) == 0, "REPORT_SNAPSHOT_MISMATCH");
                    }
                }
            }
            connection.rollback();
        }
        System.out.println(PREFIX + (after ? "snapshot_backfill=50" : "snapshot_expected=50") + " insight_tables=" + (after ? 4 : 0));
    }

    /** 목적: 외부 설정·콜백 없이 제한된 Flyway 구성을 만든다. Args: SQL 경로·쓰기 허용.
     * Returns: Flyway 설정. Raises: 설정 오류. Side Effects: DB 연결·파일 쓰기 없음. */
    private static FluentConfiguration configuration(Path directory, boolean apply, boolean offline) {
        String url = offline ? "jdbc:postgresql://127.0.0.1:1/p1_2" : env("AGENT_DB_URL");
        String user = offline ? "p1_2" : env("AGENT_DB_USERNAME");
        String password = offline ? "offline-only" : env("AGENT_DB_PASSWORD");
        return Flyway.configure().dataSource(url, user, password)
            .locations("filesystem:" + directory).defaultSchema("public").schemas("public")
            .table("flyway_schema_history").createSchemas(false).cleanDisabled(true)
            .baselineOnMigrate(false).outOfOrder(true).group(true).mixed(false)
            .executeInTransaction(true).validateOnMigrate(true).validateMigrationNaming(true)
            .failOnMissingLocations(true).placeholderReplacement(false).skipDefaultCallbacks(true)
            .ignoreMigrationPatterns("*:pending").connectRetries(0).lockRetryCount(0)
            .jdbcProperties(Map.of("connectTimeout", "10", "socketTimeout", "70", "ApplicationName", "agent-scoped-flyway"))
            .initSql("SET lock_timeout='5s'; SET statement_timeout='60s'; SET default_transaction_read_only=" + (apply ? "off" : "on"));
    }

    /** 목적: checksum 검증과 전체/대기/성공 목록을 정확히 대조한다. Args: Flyway·적용 후 여부.
     * Returns: 없음. Raises: 검증 실패. Side Effects: DB 메타데이터 조회만. */
    private static void verifyFlyway(Flyway flyway, boolean after) {
        ValidateResult validation = flyway.validateWithResult();
        require(validation.validationSuccessful, "FLYWAY_VALIDATION_FAILED");
        MigrationInfoService info = flyway.info();
        MigrationInfo[] all = info.all();
        require(all.length == 17, "UNEXPECTED_RESOLVED_COUNT");
        Set<String> found = new TreeSet<>();
        for (MigrationInfo migration : all) {
            String script = migration.getScript();
            int position = FILES.indexOf(script);
            require(position >= 0 && migration.getVersion() != null && VERSIONS.get(position).equals(migration.getVersion().toString()), "UNEXPECTED_MIGRATION");
            require(found.add(script), "DUPLICATE_MIGRATION");
            MigrationState expected = position < 12
                ? position == 9 ? MigrationState.OUT_OF_ORDER : MigrationState.SUCCESS
                : after ? MigrationState.SUCCESS : MigrationState.PENDING;
            require(migration.getState() == expected, "UNEXPECTED_MIGRATION_STATE");
        }
        Set<String> pending = Arrays.stream(info.pending()).map(MigrationInfo::getScript).collect(Collectors.toSet());
        require(pending.equals(after ? Set.of() : Set.copyOf(FILES.subList(12, 17))), "PENDING_NOT_APPROVED_FIVE");
        require(info.applied().length == (after ? 17 : 12), "UNEXPECTED_APPLIED_COUNT");
        System.out.println(PREFIX + "validation=OK applied=" + info.applied().length + " pending=" + pending.size());
    }

    /** 목적: 최초 카탈로그를 오프라인 검증하고 폐기된 DB 접근 모드를 조기에 거부한다. Args: --offline-check 한 개.
     * Returns: 없음. Raises: 오류는 비밀 없는 코드로 출력 후 종료. Side Effects: 파일 읽기·메모리만; 현재 DB 접속·DDL·이력 변경 불가. */
    public static void main(String[] args) {
        String phase = "startup";
        boolean migrationReturned = false;
        try {
            LogManager.getLogManager().reset();
            Log silent = (Log) Proxy.newProxyInstance(Log.class.getClassLoader(), new Class<?>[]{Log.class},
                (proxy, method, values) -> method.getName().equals("isDebugEnabled") ? false : null);
            LogFactory.setLogCreator(type -> silent);
            require(args.length <= 1, "INVALID_ARGUMENTS");
            String mode = args.length == 0 ? "--preflight" : args[0];
            require(mode.equals("--offline-check"), "HISTORICAL_RUNNER_RETIRED");
            boolean apply = mode.equals("--apply");
            boolean offline = mode.equals("--offline-check");
            Path directory = Path.of(env("AGENT_MIGRATION_DIRECTORY")).toAbsolutePath();
            phase = "catalog";
            verifyCatalog(directory);
            FluentConfiguration config = configuration(directory, apply, offline);
            require(!config.isReportEnabled() && config.isCleanDisabled() && !config.isBaselineOnMigrate()
                && config.isOutOfOrder() && config.isGroup() && config.isExecuteInTransaction(), "UNSAFE_CONFIGURATION");
            Flyway flyway = config.load();
            if (offline) {
                System.out.println(PREFIX + "offline=OK files=17 Flyway=10.20.1 database_connections=0");
                return;
            }
            phase = "history_preflight";
            verifyHistory(12);
            verifyScenarioSchema(false);
            phase = "flyway_preflight";
            verifyFlyway(flyway, false);
            if (!apply) {
                System.out.println(PREFIX + "preflight=OK writes=0");
                return;
            }
            phase = "migrate";
            verifyCatalog(directory);
            MigrateResult result = flyway.migrate();
            migrationReturned = true;
            require(result.success && result.migrationsExecuted == 5, "MIGRATION_RESULT_UNEXPECTED");
            phase = "postcheck";
            verifyFlyway(flyway, true);
            verifyHistory(17);
            verifyScenarioSchema(true);
            System.out.println(PREFIX + "apply=OK migrations=5 history_success=17");
        } catch (Exception error) {
            String code = error instanceof IllegalStateException && error.getMessage() != null
                && error.getMessage().matches("[A-Z_]+") ? error.getMessage() : "OPERATION_FAILED";
            String sqlState = "none";
            for (Throwable cause = error; cause != null; cause = cause.getCause()) {
                if (cause instanceof SQLException sql && sql.getSQLState() != null && sql.getSQLState().matches("[A-Z0-9]{5}")) {
                    sqlState = sql.getSQLState();
                    break;
                }
            }
            System.out.println(PREFIX + "failed phase=" + phase + " code=" + code + " sqlstate=" + sqlState + " migrate_returned=" + migrationReturned);
            System.exit(1);
        }
    }
}
