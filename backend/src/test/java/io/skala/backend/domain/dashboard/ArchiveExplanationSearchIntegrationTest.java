package io.skala.backend.domain.dashboard;

import static org.assertj.core.api.Assertions.*;

import io.skala.backend.domain.dashboard.service.ArchiveQueryService;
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

/** 실제 PostgreSQL에서 승인본 소명 검색과 변경 이력의 소명 ID 일치를 검증한다. */
@EnabledIfEnvironmentVariable(named = "TEST_DB_URL", matches = ".+")
class ArchiveExplanationSearchIntegrationTest extends PostgresIntegrationTest {
    @Autowired DataSource dataSource;
    @Autowired ArchiveQueryService archive;

    final AuthenticatedUser planner = new AuthenticatedUser(1L, UserRole.PLANNER, null);
    long b2b24, b2b25, mno24, pending24, resubmitted24;

    /** 고정 데이터: B2B사업부 2024·2025년 4월 승인본(각 '공공 SI 검수' 소명), 2024년 4월 재소명 1건, MNO 승인본, 같은 4월의 미승인 제출본. */
    /** 목적: 다른 통합 테스트와 같은 DB를 쓰므로 이 테스트가 넣은 행(고정 ID 포함)을 남기지 않는다. Side Effects: 관련 표 비우기·ID 순번 초기화. */
    @AfterEach void cleanUp() throws Exception {
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement()) {
            st.execute("TRUNCATE review_explanation, review_item, submission, submission_request, annual_plan, report_item, organization, app_user RESTART IDENTITY CASCADE");
        }
    }

    @BeforeEach void fixture() throws Exception {
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement()) {
            st.execute("TRUNCATE review_explanation, review_item, submission, submission_request, annual_plan, report_item, organization, app_user RESTART IDENTITY CASCADE");
            st.execute("SET session_replication_role = replica");
            row(st, "organization", Map.of("id", "7", "code", "'B2B'", "name", "'B2B사업부'"));
            row(st, "organization", Map.of("id", "8", "code", "'MNO'", "name", "'MNO사업부'"));
            long item = row(st, "report_item", Map.of("code", "'S1'", "name", "'공공 SI 검수'", "display_order", "1", "kind", "'REVENUE'"));
            long other = row(st, "report_item", Map.of("code", "'S2'", "name", "'음성기본료'", "display_order", "2", "kind", "'REVENUE'"));
            long p24 = row(st, "annual_plan", Map.of("year", "2024", "status", "'CONFIRMED'"));
            long p25 = row(st, "annual_plan", Map.of("year", "2025", "status", "'CONFIRMED'"));
            long r24 = row(st, "submission_request", Map.of("annual_plan_id", "" + p24, "type", "'MONTHLY_ACTUAL'", "month", "4", "status", "'CLOSED'", "period_key", "'2024-04'"));
            long r25 = row(st, "submission_request", Map.of("annual_plan_id", "" + p25, "type", "'MONTHLY_ACTUAL'", "month", "4", "status", "'CLOSED'", "period_key", "'2025-04'"));
            b2b24 = submission(st, 7, r24, "APPROVED", 1);
            resubmitted24 = submission(st, 7, r24, "APPROVED", 2);
            pending24 = submission(st, 7, r24, "PENDING", 3);
            b2b25 = submission(st, 7, r25, "APPROVED", 1);
            mno24 = submission(st, 8, r24, "APPROVED", 1);
            explanation(st, b2b24, item, 4, "ACTUAL", 1, "공공 SI 검수가 다음 달로 지연되어 매출이 계획보다 적습니다.");
            explanation(st, resubmitted24, item, 4, "ACTUAL", 1, "공공 SI 검수가 다음 달로 지연되어 매출이 계획보다 적습니다.");
            explanation(st, resubmitted24, item, 4, "ACTUAL", 2, "재확인 결과 검수 일정이 5월로 확정되었습니다.");
            explanation(st, pending24, item, 4, "ACTUAL", 1, "공공 SI 검수 검토 대기 중인 소명입니다.");
            explanation(st, b2b25, item, 4, "ACTUAL", 1, "공공 SI 검수 일정 변경으로 2025년 4월 매출이 줄었습니다.");
            explanation(st, mno24, other, 4, "ACTUAL", 1, "음성기본료 요금제 변경 영향입니다.");
        }
    }

    @Test void findsApprovedExplanationsAcrossYearsAndReportsEachYear() {
        var all = archive.searchExplanations(planner, 7L, null, 4, "공공 SI 검수", 20);
        assertThat(all.years()).containsExactly(2025, 2024);                     // 연도가 여러 후보면 화면이 고르게 한다
        assertThat(all.items()).extracting(h -> h.year() + ":" + h.round() + ":" + h.approvedLabel())
                .containsExactly("2025:1:ver4.01", "2024:1:ver4.01", "2024:1:ver4.02", "2024:2:ver4.02");
        assertThat(all.items()).allSatisfy(h -> {
            assertThat(h.organizationName()).isEqualTo("B2B사업부");
            assertThat(h.submissionMonth()).isEqualTo(4);
            assertThat(h.targetMonth()).isEqualTo(4);
            assertThat(h.scenario()).isEqualTo("ACTUAL");
        });
        assertThat(all.items()).noneMatch(h -> h.explanation().contains("검토 대기"));  // 미승인 제출본은 제외
        assertThat(all.items()).noneMatch(h -> h.organizationName().startsWith("MNO"));
        var y24 = archive.searchExplanations(planner, 7L, 2024, 4, "공공 SI", 20);
        assertThat(y24.items()).hasSize(3);
        assertThat(y24.items()).extracting(h -> h.versionLabel()).containsExactly("2024-04-01", "2024-04-02", "2024-04-02");
    }

    @Test void hitIdsMatchTheChangeHistoryOfTheSameApprovedVersion() {
        var hits = archive.searchExplanations(planner, 7L, 2024, 4, "재확인", 20).items();
        assertThat(hits).hasSize(1);
        var hit = hits.get(0);
        assertThat(hit.submissionId()).isEqualTo(String.valueOf(resubmitted24));
        var history = archive.changeHistory(planner, resubmitted24);
        var ids = history.dates().stream().flatMap(d -> d.items().stream()).map(i -> i.explanationId()).toList();
        assertThat(ids).contains(hit.explanationId());
        var item = history.dates().stream().flatMap(d -> d.items().stream()).filter(i -> i.explanationId() == hit.explanationId()).findFirst().orElseThrow();
        assertThat(item.round()).isEqualTo(2);
        assertThat(item.explanation()).contains("재확인");
    }

    @Test void emptyKeywordSearchStillListsItemNamesOfTheSameScope() {
        // 키워드로 0건이어도 같은 사업부·연도·월에서 소명이 있는 항목 이름을 돌려준다(헬퍼의 대체 검색어 후보).
        var none = archive.searchExplanations(planner, 7L, 2024, 4, "없는항목", 20);
        assertThat(none.items()).isEmpty();
        assertThat(none.itemNames()).containsExactly("공공 SI 검수");               // MNO의 '음성기본료'는 다른 사업부라 빠진다
        assertThat(archive.searchExplanations(planner, null, 2024, 4, "없는항목", 20).itemNames()).containsExactly("공공 SI 검수", "음성기본료");
        assertThat(archive.searchExplanations(planner, 7L, 2023, null, "공공", 20).itemNames()).isEmpty();
    }

    @Test void emptyAndInvalidSearches() {
        assertThat(archive.searchExplanations(planner, 7L, 2024, 4, "없는항목", 20).items()).isEmpty();
        assertThat(archive.searchExplanations(planner, 7L, 2023, null, "공공", 20).years()).isEmpty();
        assertThat(archive.searchExplanations(planner, null, null, null, "100%_", 20).items()).isEmpty();      // LIKE 와일드카드는 글자로만 비교
        assertThat(archive.searchExplanations(planner, null, 2024, null, "음성기본료", 20).items()).hasSize(1);
        assertThat(archive.searchExplanations(planner, 7L, null, null, null, 2).truncated()).isTrue();
        assertThatThrownBy(() -> archive.searchExplanations(planner, 7L, null, 13, null, 20)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> archive.searchExplanations(planner, 7L, null, null, "가".repeat(31), 20)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> archive.searchExplanations(planner, 7L, null, null, null, 51)).isInstanceOf(BusinessException.class);
    }

    @Test void onlyPlannersCanSearch() {
        var org = new AuthenticatedUser(9L, UserRole.ORG_MANAGER, 7L);
        assertThatThrownBy(() -> archive.searchExplanations(org, 7L, null, null, "공공", 20))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getCode()).isEqualTo("FORBIDDEN"));
    }

    private long submission(Statement st, long org, long request, String status, int seq) throws Exception {
        Map<String, String> v = new java.util.HashMap<>(Map.of("organization_id", "" + org, "request_id", "" + request, "status", "'" + status + "'", "seq", "" + seq));
        if (status.equals("APPROVED")) v.put("approved_seq", "" + seq);
        return row(st, "submission", v);
    }

    private void explanation(Statement st, long submission, long reportItem, int month, String scenario, int round, String answer) throws Exception {
        long ri = new java.util.concurrent.atomic.AtomicLong(0).get();
        ri = existingItem(st, submission, reportItem, month, scenario);
        row(st, "review_explanation", Map.of("review_item_id", "" + ri, "round", "" + round, "answer", "'" + answer + "'", "answered_at", "now()", "verdict", "'PENDING'"));
    }

    private long existingItem(Statement st, long submission, long reportItem, int month, String scenario) throws Exception {
        try (var rs = st.executeQuery("SELECT id FROM review_item WHERE submission_id = " + submission + " AND report_item_id = " + reportItem + " AND month = " + month + " AND scenario = '" + scenario + "'")) {
            if (rs.next()) return rs.getLong(1);
        }
        return row(st, "review_item", Map.of("submission_id", "" + submission, "report_item_id", "" + reportItem, "year", "2024", "month", "" + month, "scenario", "'" + scenario + "'"));
    }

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
