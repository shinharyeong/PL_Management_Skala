package io.skala.backend.domain.insight;

import static org.assertj.core.api.Assertions.*;

import io.skala.backend.domain.insight.service.InsightDecisionService;
import io.skala.backend.domain.insight.service.InsightQueryService;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.security.AuthenticatedUser;
import io.skala.backend.support.PostgresIntegrationTest;
import java.sql.Connection;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** 실제 PostgreSQL에서 추적 제외·재개 결정이 자료 판정과 분리되어 저장되고, 재분석 후에도 유지되며, 건수·질문 초안에서 빠지는지 검증한다. */
@EnabledIfEnvironmentVariable(named = "TEST_DB_URL", matches = ".+")
class InsightTrackDecisionIntegrationTest extends PostgresIntegrationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired InsightQueryService query;
    @Autowired InsightDecisionService decisions;

    long planner, other, signalA, signalB;
    AuthenticatedUser plannerUser, orgUser;

    /** 고정 데이터 한 벌: 올해 12월 마스터의 완료 실행 1건에 추적 건 2개(A 미반영, B 확인 대기), 각각 근거 소명 1건. */
    /** 목적: 다른 통합 테스트와 같은 DB를 쓰므로 이 테스트가 넣은 행(고정 ID 포함)을 남기지 않는다. Side Effects: 관련 표 비우기·ID 순번 초기화. */
    @AfterEach void cleanUp() throws Exception {
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement()) {
            st.execute("TRUNCATE insight_track_decision, insight_signal_evidence, insight_signal, insight_analysis_run, master_version, submission_request, annual_plan, review_explanation, review_item, submission, organization, app_user RESTART IDENTITY CASCADE");
        }
    }

    @BeforeEach void fixture() throws Exception {
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement()) {
            st.execute("TRUNCATE insight_track_decision, insight_signal_evidence, insight_signal, insight_analysis_run, master_version, submission_request, "
                    + "annual_plan, review_explanation, review_item, submission, organization, app_user RESTART IDENTITY CASCADE");
            st.execute("SET session_replication_role = replica");   // 이 연결에서만 FK 검사를 끈다(최소 데이터로 조회 SQL을 검증)
            planner = row(st, "app_user", Map.of("email", "'plan@test'", "name", "'기획담당'", "role", "'PLANNER'"));
            other = row(st, "app_user", Map.of("email", "'plan2@test'", "name", "'기획담당2'", "role", "'PLANNER'"));
            row(st, "organization", Map.of("id", "7", "code", "'ORG7'", "name", "'AI사업부'"));
            long plan = row(st, "annual_plan", Map.of("year", "2026", "status", "'CONFIRMED'"));
            long req = row(st, "submission_request", Map.of("annual_plan_id", "" + plan, "type", "'MONTHLY_ACTUAL'", "month", "12", "status", "'CLOSED'"));
            long master = row(st, "master_version", Map.of("request_id", "" + req, "seq", "1"));
            long run = row(st, "insight_analysis_run", Map.of("master_id", "" + master, "trigger_kind", "'MANUAL'", "status", "'DONE'", "finished_at", "now()"));
            long subm = row(st, "submission", Map.of("organization_id", "7", "request_id", "" + req, "status", "'DRAFT'"));
            signalA = signal(st, master, run, "claim:101", "NOT_REFLECTED");
            signalB = signal(st, master, run, "claim:102", "WAITING");
            for (long[] e : new long[][] {{101, signalA}, {102, signalB}}) {
                long item = row(st, "review_item", Map.of("id", "" + (e[0] + 1000), "submission_id", "" + subm, "year", "2026", "month", "10", "scenario", "'ACTUAL'", "report_item_id", "" + e[0]));
                row(st, "review_explanation", Map.of("id", "" + e[0], "review_item_id", "" + item, "round", "1", "answer", "'다음 달 반영'", "verdict", "'PENDING'"));
                st.execute("INSERT INTO insight_signal_evidence (signal_id, explanation_id, review_item_id, organization_id, month, quote, question_draft, role) VALUES ("
                        + e[1] + "," + e[0] + "," + item + ",7,'2026-10-01','다음 달 반영','질문 초안 " + e[0] + "','ORIGIN')");
            }
        }
        plannerUser = new AuthenticatedUser(planner, UserRole.PLANNER, null);
        orgUser = new AuthenticatedUser(99L, UserRole.ORG_MANAGER, 7L);
    }

    @Test void excludeKeepsStatusAndHidesFromCountAndMarks() {
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(2);
        assertThat(query.marks(plannerUser, 7, null)).hasSize(2);
        var d = decisions.exclude(plannerUser, signalA, "  사업부 확인 완료  ");
        assertThat(d.action()).isEqualTo("EXCLUDE");
        assertThat(d.memo()).isEqualTo("사업부 확인 완료");
        assertThat(d.decidedBy()).isEqualTo("기획담당");
        var a = query.signals(plannerUser, null, "6m").stream().filter(s -> s.id() == signalA).findFirst().orElseThrow();
        assertThat(a.status()).isEqualTo("NOT_REFLECTED");                 // 자료 판정은 그대로
        assertThat(a.decision().action()).isEqualTo("EXCLUDE");
        assertThat(jdbc.queryForObject("SELECT status FROM insight_signal WHERE id = ?", String.class, signalA)).isEqualTo("NOT_REFLECTED");
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(1);
        assertThat(query.marks(plannerUser, 7, null)).extracting(m -> m.reviewItemId()).containsExactly(1102L);
        var detail = query.signal(plannerUser, signalA);
        assertThat(detail.card().decision().memo()).isEqualTo("사업부 확인 완료");
        assertThat(detail.decisions()).hasSize(1);
    }

    @Test void blankMemoIsAllowedAndDuplicateRequestsStoreOneDecision() {
        var first = decisions.exclude(plannerUser, signalB, "");
        var again = decisions.exclude(new AuthenticatedUser(other, UserRole.PLANNER, null), signalB, "다른 메모");
        assertThat(first.memo()).isNull();
        assertThat(again.memo()).isNull();
        assertThat(again.decidedBy()).isEqualTo("기획담당");                  // 첫 결정이 그대로(중복 저장 없음)
        assertThat(jdbc.queryForObject("SELECT count(*) FROM insight_track_decision", Integer.class)).isEqualTo(1);
        decisions.resume(plannerUser, signalB);
        decisions.resume(plannerUser, signalB);                              // 재시도해도 한 번만
        assertThat(jdbc.queryForObject("SELECT count(*) FROM insight_track_decision", Integer.class)).isEqualTo(2);
    }

    @Test void resumeRestoresCountsAndKeepsHistory() {
        decisions.exclude(plannerUser, signalA, "메모 1");
        decisions.resume(plannerUser, signalA);
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(2);
        assertThat(query.marks(plannerUser, 7, null)).hasSize(2);
        decisions.exclude(new AuthenticatedUser(other, UserRole.PLANNER, null), signalA, "메모 2");
        var detail = query.signal(plannerUser, signalA);
        assertThat(detail.decisions()).extracting(d -> d.action() + ":" + d.memo()).containsExactly("EXCLUDE:메모 2", "RESUME:null", "EXCLUDE:메모 1");
        assertThat(detail.decisions().get(0).decidedBy()).isEqualTo("기획담당2");
    }

    @Test void completeIsSeparateFromExcludeAndCanBeReopened() {
        decisions.exclude(plannerUser, signalA, "메모");
        var done = decisions.complete(plannerUser, signalA, "확인했습니다");                // 제외했던 건도 바로 확인 완료로 옮긴다
        assertThat(done.action()).isEqualTo("COMPLETE");
        assertThat(decisions.complete(plannerUser, signalA, null).action()).isEqualTo("COMPLETE");   // 재시도해도 새 행 없음
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(1);               // 후속 확인 대상에서 빠진다
        org.junit.jupiter.api.Assertions.assertThrows(io.skala.backend.global.exception.BusinessException.class, () -> decisions.track(plannerUser, signalA));
        decisions.resume(plannerUser, signalA);                                                // 다시 열기
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(2);
        assertThat(query.signal(plannerUser, signalA).decisions()).extracting(d -> d.action()).containsExactly("RESUME", "COMPLETE", "EXCLUDE");
    }

    @Test void exclusionSurvivesReanalysisWithNewSignalRows() {
        decisions.exclude(plannerUser, signalA, "유지");
        // 같은 추적 건을 재분석하면 새 실행·새 신호 행이 생긴다(group_key 동일, 신호 ID 다름).
        long run2 = jdbc.queryForObject("INSERT INTO insight_analysis_run (master_id, trigger_kind, status, finished_at) VALUES ((SELECT master_id FROM insight_signal WHERE id = ?), 'MANUAL', 'DONE', now()) RETURNING id", Long.class, signalA);
        long master = jdbc.queryForObject("SELECT master_id FROM insight_signal WHERE id = ?", Long.class, signalA);
        jdbc.update("INSERT INTO insight_signal (master_id, window_key, signal_type, group_key, status, title, first_month, last_month, months_count, run_id) "
                + "VALUES (?, 'track', 'CLAIM_TRACK', 'claim:101', 'PARTIAL', '재분석', '2026-10-01', '2026-12-01', 3, ?)", master, run2);
        var list = query.signals(plannerUser, null, "6m");
        var again = list.stream().filter(s -> s.title().equals("재분석")).findFirst().orElseThrow();
        assertThat(again.status()).isEqualTo("PARTIAL");
        assertThat(again.decision().action()).isEqualTo("EXCLUDE");           // 새 신호 행에도 제외가 이어진다
        // 오래된 신호 행 ID로 재개해도 같은 건에 적용된다.
        decisions.resume(plannerUser, signalA);
        assertThat(query.signals(plannerUser, null, "6m").stream().filter(s -> s.title().equals("재분석")).findFirst().orElseThrow().decision().action()).isEqualTo("RESUME");
    }

    @Test void onlyPlannersCanWriteAndInvalidTargetsAreRejected() {
        assertThatThrownBy(() -> decisions.exclude(orgUser, signalA, null)).isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getCode()).isEqualTo("FORBIDDEN"));
        assertThatThrownBy(() -> decisions.resume(orgUser, signalA)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> decisions.exclude(plannerUser, 99999, null)).isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getCode()).isEqualTo("RESOURCE_NOT_FOUND"));
        assertThatThrownBy(() -> decisions.exclude(plannerUser, signalA, "가".repeat(501))).isInstanceOf(BusinessException.class);
        jdbc.update("UPDATE insight_signal SET status = 'REFLECTED' WHERE id = ?", signalB);
        assertThatThrownBy(() -> decisions.exclude(plannerUser, signalB, null)).isInstanceOf(BusinessException.class);   // 반영 완료는 제외 대상이 아니다
        assertThat(jdbc.queryForObject("SELECT count(*) FROM insight_track_decision", Integer.class)).isZero();
    }

    /** 약속한 기간(기준 월~대상 월)으로 거른다: 5월→6월 약속은 최근 6개월(7~12월)에 안 보이고, 12월→다음 해 1월 약속은 보인다. */
    @Test void periodFiltersByPromisedMonthsNotTrackingSpan() {
        jdbc.update("UPDATE insight_signal SET track_json = '{\"claim\":{\"baseMonth\":\"2026-05\",\"targetMonth\":\"2026-06\"}}'::jsonb WHERE id = ?", signalA);
        jdbc.update("UPDATE insight_signal SET track_json = '{\"claim\":{\"baseMonth\":\"2026-12\",\"targetMonth\":\"2027-01\"}}'::jsonb WHERE id = ?", signalB);
        assertThat(query.signals(plannerUser, null, "6m")).extracting(s -> s.id()).containsExactly(signalB);
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(1);
        assertThat(query.signals(plannerUser, null, "12m")).hasSize(2);
        assertThat(query.signals(plannerUser, null, "3m")).extracting(s -> s.id()).containsExactly(signalB);
    }

    @Test void periodAndEvidenceQueriesStillWork() {
        assertThat(query.signals(plannerUser, null, "2m")).hasSize(2);        // 건의 기간(10~12월)이 최근 2개월(11~12월)과 겹쳐 보인다
        assertThat(query.checks(plannerUser, "6m")).isNotNull();             // 제외 조건이 붙은 확인 상태 질의도 실행된다
        assertThat(query.signals(plannerUser, null, "6m")).hasSize(2);
        var detail = query.signal(plannerUser, signalB);
        assertThat(detail.evidences()).hasSize(1);
        assertThat(detail.decisions()).isEmpty();
        assertThat(detail.card().decision()).isNull();
    }

    @Test void trackAndReviewMoveBetweenDecisionsWithoutChangingStatus() {
        var tracked = decisions.track(plannerUser, signalB);
        assertThat(tracked.action()).isEqualTo("TRACK");
        assertThat(decisions.track(plannerUser, signalB).decidedAt()).isEqualTo(tracked.decidedAt());   // 중복 클릭은 새 행을 만들지 않는다
        assertThat(jdbc.queryForObject("SELECT count(*) FROM insight_track_decision", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT status FROM insight_signal WHERE id = ?", String.class, signalB)).isEqualTo("WAITING");   // 자료 판정은 그대로
        assertThat(query.summary(plannerUser, "6m").signalCount()).isEqualTo(2);                          // 계속 추적도 추적 중 건수에 남는다
        assertThat(decisions.review(plannerUser, signalB).action()).isEqualTo("REVIEW");
        assertThat(decisions.review(plannerUser, signalB).action()).isEqualTo("REVIEW");                  // 이미 확인 필요면 그대로
        assertThat(jdbc.queryForObject("SELECT count(*) FROM insight_track_decision", Integer.class)).isEqualTo(2);
        assertThat(decisions.review(plannerUser, signalA)).isNull();                                      // 결정이 없던 건은 옮길 것이 없다
    }

    @Test void excludedTrackMustBeResumedBeforeTracking() {
        decisions.exclude(plannerUser, signalA, "제외");
        assertThatThrownBy(() -> decisions.track(plannerUser, signalA)).isInstanceOf(BusinessException.class).hasMessageContaining("재개");
        assertThatThrownBy(() -> decisions.review(plannerUser, signalA)).isInstanceOf(BusinessException.class);
        decisions.resume(plannerUser, signalA);
        assertThat(decisions.track(plannerUser, signalA).action()).isEqualTo("TRACK");
    }

    @Test void staleSignalIdCannotChangeATrackThatWasVerifiedCompleteInANewerRun() {
        long master = jdbc.queryForObject("SELECT master_id FROM insight_signal WHERE id = ?", Long.class, signalA);
        long run2 = jdbc.queryForObject("INSERT INTO insight_analysis_run (master_id, trigger_kind, status, finished_at) VALUES (?, 'MANUAL', 'DONE', now()) RETURNING id", Long.class, master);
        jdbc.update("INSERT INTO insight_signal (master_id, window_key, signal_type, group_key, status, title, first_month, last_month, months_count, run_id) "
                + "VALUES (?, 'track', 'CLAIM_TRACK', 'claim:101', 'NORMALIZED', '완료', '2026-10-01', '2026-12-01', 3, ?)", master, run2);
        assertThatThrownBy(() -> decisions.track(plannerUser, signalA)).isInstanceOf(BusinessException.class);   // 오래된 신호 ID(미반영)로 요청해도 최신 검증 결과가 우선
        assertThatThrownBy(() -> decisions.exclude(plannerUser, signalA, "x")).isInstanceOf(BusinessException.class);
    }

    @Test void onlyPlannerCanTrack() {
        assertThatThrownBy(() -> decisions.track(orgUser, signalA)).isInstanceOf(RuntimeException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM insight_track_decision", Integer.class)).isZero();
    }

    private long signal(Statement st, long master, long run, String key, String status) throws Exception {
        return row(st, "insight_signal", Map.of("master_id", "" + master, "window_key", "'track'", "signal_type", "'CLAIM_TRACK'", "group_key", "'" + key + "'",
                "status", "'" + status + "'", "title", "'" + key + "'", "first_month", "'2026-10-01'", "last_month", "'2026-12-01'", "months_count", "3", "run_id", "" + run));
    }

    /** 목적: 지정 열 값으로 한 행을 넣고 id를 돌려준다. 나머지 NOT NULL 열은 형식별 기본값으로 채운다. Raises: SQL 오류. Side Effects: 행 추가. */
    private long row(Statement st, String table, Map<String, String> values) throws Exception {
        List<String> cols = new ArrayList<>(), vals = new ArrayList<>();
        values.forEach((k, v) -> { cols.add(k); vals.add(v); });
        try (var rs = st.executeQuery("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '" + table
                + "' AND is_nullable = 'NO' AND column_default IS NULL AND is_identity = 'NO' AND is_generated = 'NEVER'")) {
            while (rs.next()) {
                String name = rs.getString(1);
                if (values.containsKey(name)) continue;
                cols.add(name);
                vals.add(switch (rs.getString(2)) {
                    case "bigint", "integer", "smallint" -> "1";
                    case "numeric" -> "0";
                    case "boolean" -> "false";
                    case "date" -> "'2026-01-01'";
                    case "timestamp with time zone", "timestamp without time zone" -> "now()";
                    case "jsonb", "json" -> "'{}'";
                    default -> "'x'";
                });
            }
        }
        try (var rs = st.executeQuery("INSERT INTO " + table + " (" + String.join(",", cols) + ") VALUES (" + String.join(",", vals) + ") RETURNING id")) {
            rs.next();
            return rs.getLong(1);
        }
    }
}
