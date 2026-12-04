package io.skala.backend.domain.insight.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import io.skala.backend.global.security.AuthenticatedUser;
import io.skala.backend.domain.user.value.UserRole;
import org.junit.jupiter.api.Test;
import org.mockito.invocation.Invocation;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.TransactionStatus;

/** 실행별 이력·재확정 승계의 DB 경계를 DB 연결 없이 검증한다. */
class InsightRunHistoryTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final AtomicLong nextSignal = new AtomicLong(100);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class, invocation -> {
        if (invocation.getMethod().getName().equals("queryForObject")
                && invocation.getArgument(0, String.class).startsWith("INSERT INTO insight_signal")) return nextSignal.incrementAndGet();
        return RETURNS_DEFAULTS.answer(invocation);
    });
    private final TransactionTemplate tx = mock(TransactionTemplate.class, invocation -> {
        if (invocation.getMethod().getName().equals("execute"))
            return ((TransactionCallback<?>) invocation.getArgument(0)).doInTransaction(mock(TransactionStatus.class));
        return RETURNS_DEFAULTS.answer(invocation);
    });
    private final InsightRunService service = new InsightRunService(jdbc, mapper, mock(InsightAiClient.class), tx, false);

    /** 목적: 과거 분석 재요청이 완료·진행 중 기준을 중복 실행하지 않도록 검사한다.
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 메모리 JDBC·예약 대역만 사용한다. */
    @Test void backfillQueuesOnlyUnprocessedMasters() {
        var tested = spy(service);
        when(jdbc.queryForList(contains("latest ORDER BY year,month"), eq(Long.class), eq(2024), eq(2025)))
                .thenReturn(List.of(40L, 41L));
        when(jdbc.queryForObject(contains("status IN('DONE','QUEUED','RUNNING')"), eq(Integer.class), eq(40L))).thenReturn(1);
        when(jdbc.queryForObject(contains("status IN('DONE','QUEUED','RUNNING')"), eq(Integer.class), eq(41L))).thenReturn(0);
        doReturn(100L).when(tested).enqueue(41L, "BACKFILL", 1L);
        var result = tested.backfill(new AuthenticatedUser(1L, UserRole.PLANNER, null), 2024, 2025);
        assertThat(result.get("selectedMasters")).isEqualTo(2);
        assertThat(result.get("queuedRuns")).isEqualTo(List.of(100L));
        assertThat(result.get("skippedMasters")).isEqualTo(1);
        verify(tested, never()).enqueue(eq(40L), anyString(), any());
        verify(jdbc).execute("SELECT pg_advisory_xact_lock(hashtext('insight-backfill'))");
    }

    /** 목적: 동일 master 재실행이 이전 결과·근거를 삭제하지 않고 다음 signal을 연결하는지 검증한다.
     * Args: 없음. Returns: 없음. Raises: JSON·검사 오류. Side Effects: 메모리 JDBC 대역 호출만. */
    @Test void rerunsAppendResultsAndConnectEarlierSignals() throws Exception {
        JsonNode result = result("PARTIAL");
        ReflectionTestUtils.invokeMethod(service, "save", 11L, 4L, result);
        ReflectionTestUtils.invokeMethod(service, "save", 12L, 4L, result("REFLECTED"));

        List<Invocation> calls = List.copyOf(mockingDetails(jdbc).getInvocations());
        assertThat(calls).noneMatch(call -> call.getArgument(0, String.class).contains("DELETE"));
        List<Invocation> inserts = calls.stream().filter(call -> call.getArgument(0, String.class).startsWith("INSERT INTO insight_signal (")).toList();
        assertThat(inserts).hasSize(2);
        assertThat(inserts.get(0).getArguments()).contains(11L);
        assertThat(inserts.get(1).getArguments()).contains(12L);
        List<Invocation> replacements = calls.stream().filter(call -> call.getArgument(0, String.class).contains("SET superseded_by")).toList();
        assertThat(replacements).hasSize(2);
        assertThat(replacements.get(0).getArgument(1, Long.class)).isEqualTo(101L);
        assertThat(replacements.get(1).getArgument(1, Long.class)).isEqualTo(102L);
        assertThat(replacements.get(1).getArgument(0, String.class)).contains("old.run_id<?", "old.superseded_by IS NULL",
                "(op.year,oq.month)<(bp.year,bq.month)", "om.seq<=bm.seq").doesNotContain("master_id <= ?");
    }

    /** 목적: 재실행 결과가 0건이어도 이전 판정 행을 지우지 않는지 검증한다.
     * Args: 없음. Returns: 없음. Raises: JSON·검사 오류. Side Effects: 메모리 JDBC 대역 호출만. */
    @Test void emptyRerunPreservesEarlierEvidence() throws Exception {
        ReflectionTestUtils.invokeMethod(service, "save", 12L, 4L, mapper.readTree("{\"facts\":{},\"tracks\":[]}"));
        assertThat(mockingDetails(jdbc).getInvocations()).noneMatch(call -> call.getArgument(0, String.class).contains("DELETE"));
        assertThat(mockingDetails(jdbc).getInvocations()).anyMatch(call -> call.getArgument(0, String.class).contains("status = 'DONE'"));
    }

    /** 목적: 11월 이후 10월 재확정에서도 마지막 주장과 기존 same 근거·기한 변경 정보를 그대로 전달하는지 검증한다.
     * Args: 없음. Returns: 없음. Raises: JSON·검사 오류. Side Effects: 메모리 JDBC 대역 호출만. */
    @Test void revisedMonthCarriesLatestClaimAndItsAccumulatedEvidence() throws Exception {
        when(jdbc.queryForObject(contains("to_char"), eq(String.class), eq(4L))).thenReturn("2026-10");
        JsonNode track = result("PARTIAL").path("tracks").get(0);
        when(jdbc.queryForList(startsWith("WITH basis"), eq(12L), eq(4L), eq(12L), eq(4L))).thenReturn(List.of(
                Map.of("status", "PARTIAL", "track_json", track.toString(), "answer", "9월 정산 18억 이연")));
        List<JsonNode> carried = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        assertThat(carried).hasSize(1);
        assertThat(carried.getFirst().path("followups").get(0).path("verified").asBoolean()).isTrue();
        assertThat(carried.getFirst().path("targetMonthChanges").size()).isEqualTo(1);
        assertThat(carried.getFirst().path("evidenceIds").size()).isEqualTo(2);
        assertThat(carried.getFirst().path("claim").path("targetMonth").asText()).isEqualTo("2026-12");
        String query = mockingDetails(jdbc).getInvocations().stream().map(call -> call.getArgument(0, String.class))
                .filter(sql -> sql.startsWith("WITH basis")).findFirst().orElseThrow();
        assertThat(query).contains("DISTINCT ON (s.group_key)", "r.id < ?", "s.master_id <> ?", "s.first_month<=b.period",
                "make_date(sp.year,sq.month,1)<b.period", "sm.seq<=b.seq", "r.finished_at<=b.knowledge_at",
                "ORDER BY s.group_key, r.finished_at DESC,r.id DESC,sp.year DESC,sq.month DESC,sm.seq DESC").doesNotContain("s.master_id <=");
    }

    /** 목적: 이전 월의 재분석 근거를 오래된 동월 결과로 되돌리지 않도록 계산 완료시각 우선 계약을 검사한다.
     * Args: 없음. Returns: 없음. Raises: JSON·단언 오류. Side Effects: 메모리 JDBC 대역만 사용한다. */
    @Test void freshEarlierMonthEvidenceWinsOverStaleCurrentMonthSnapshot() throws Exception {
        when(jdbc.queryForObject(contains("to_char"),eq(String.class),eq(40L))).thenReturn("2024-09");
        JsonNode fresh=mapper.readTree("""
                {"trackKey":"claim:3221","originExplanationId":3221,"firstMonth":"2024-05","lastMonth":"2024-08",
                 "claim":{"baseMonth":"2024-05","targetMonth":"2024-08"},"evidenceIds":[3221,3293],
                 "followups":[{"explanationId":3293,"month":"2024-08","result":"same","verified":true,
                 "reason":"재분석에서 원문 연결을 확인했습니다."}]}
                """);
        when(jdbc.queryForList(startsWith("WITH basis"),eq(26L),eq(40L),eq(26L),eq(40L))).thenReturn(List.of(
                Map.of("status","NEEDS_REVIEW","track_json",fresh.toString(),"answer","원 소명")));
        List<JsonNode> carried=ReflectionTestUtils.invokeMethod(service,"openTracks",40L,26L);
        assertThat(carried.getFirst().path("followups").get(0).path("result").asText()).isEqualTo("same");
        assertThat(carried.getFirst().path("followups").get(0).path("reason").asText()).contains("재분석");
        String query=mockingDetails(jdbc).getInvocations().stream().map(call->call.getArgument(0,String.class))
                .filter(sql->sql.startsWith("WITH basis")).findFirst().orElseThrow();
        assertThat(query).contains("ORDER BY s.group_key, r.finished_at DESC,r.id DESC,")
                .contains("r.finished_at<=b.knowledge_at","make_date(sp.year,sq.month,1)<b.period","sm.seq<=b.seq")
                .doesNotContain("ORDER BY s.group_key, sp.year DESC");
    }

    /** 목적: 이미 완료된 건은 기간 안 재확정과 마지막 확인 월 뒤 12개월까지만 이어 넘기고, 그 뒤에는 빼는지 검증한다.
     * Args: 없음. Returns: 없음. Raises: JSON·검사 오류. Side Effects: 메모리 JDBC 대역 호출만. */
    @Test void completedClaimIsRecheckedOnlyInsideItsPeriod() throws Exception {
        when(jdbc.queryForObject(contains("to_char"), eq(String.class), eq(4L))).thenReturn("2026-10", "2027-12", "2028-01");
        when(jdbc.queryForList(startsWith("WITH basis"), eq(12L), eq(4L), eq(12L), eq(4L))).thenReturn(List.of(
                Map.of("status", "REFLECTED", "track_json", result("REFLECTED").path("tracks").get(0).toString(), "answer", "정산 완료")));
        List<JsonNode> revision = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        List<JsonNode> withinYear = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        List<JsonNode> afterYear = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        assertThat(revision).hasSize(1);
        assertThat(withinYear).hasSize(1);   // lastMonth 2026-12 >= 2027-12 - 12개월: 처리 이력에 남긴다
        assertThat(afterYear).isEmpty();     // lastMonth 2026-12 < 2028-01 - 12개월: 자연히 빠진다
    }

    /** 목적: 누적 근거와 기한 수정이 포함된 분석 결과를 메모리에 만든다.
     * Args: status 판정 상태. Returns: 시험용 결과 JSON. Raises: JSON 오류. Side Effects: 없음. */
    private JsonNode result(String status) throws Exception {
        return mapper.readTree("""
                {"facts":{},"tracks":[{"trackKey":"claim:1","status":"%s","statusReason":"잔여 정산 확인",
                "orgId":2,"orgName":"미디어","item":"제휴상품","itemPath":"매출/제휴상품","originExplanationId":1,
                "originText":"9월 정산 18억 이연","claim":{"baseMonth":"2026-09","targetMonth":"2026-12","quote":"18억 이연"},
                "firstMonth":"2026-09","lastMonth":"2026-12","impactWon":"-1800000000",
                "months":[{"month":"2026-09","diff":"-1800000000"}],"evidenceIds":[1,2],
                "followups":[{"explanationId":2,"result":"same","verified":true,"quote":"잔여 12억 12월 예정"}],
                "targetMonthChanges":[{"from":"2026-10","to":"2026-12","explanationId":2}]}]}
                """.formatted(status));
    }
}
