package io.skala.backend.domain.insight.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.mockito.invocation.Invocation;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionTemplate;

/** 실행별 이력·재확정 승계의 DB 경계를 DB 연결 없이 검증한다. */
class InsightRunHistoryTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final AtomicLong nextSignal = new AtomicLong(100);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class, invocation -> {
        if (invocation.getMethod().getName().equals("queryForObject")
                && invocation.getArgument(0, String.class).startsWith("INSERT INTO insight_signal")) return nextSignal.incrementAndGet();
        return RETURNS_DEFAULTS.answer(invocation);
    });
    private final InsightRunService service = new InsightRunService(jdbc, mapper, mock(InsightAiClient.class),
            mock(TransactionTemplate.class), false);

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
        assertThat(replacements.get(1).getArgument(0, String.class)).contains("master_id <= ?", "run_id < ?", "superseded_by IS NULL");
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
        when(jdbc.queryForList(startsWith("WITH latest"), eq(4L), eq(12L))).thenReturn(List.of(
                Map.of("status", "PARTIAL", "track_json", track.toString(), "answer", "9월 정산 18억 이연")));
        List<JsonNode> carried = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        assertThat(carried).hasSize(1);
        assertThat(carried.getFirst().path("followups").get(0).path("verified").asBoolean()).isTrue();
        assertThat(carried.getFirst().path("targetMonthChanges").size()).isEqualTo(1);
        assertThat(carried.getFirst().path("evidenceIds").size()).isEqualTo(2);
        assertThat(carried.getFirst().path("claim").path("targetMonth").asText()).isEqualTo("2026-12");
        String query = mockingDetails(jdbc).getInvocations().stream().map(call -> call.getArgument(0, String.class))
                .filter(sql -> sql.startsWith("WITH latest")).findFirst().orElseThrow();
        assertThat(query).contains("DISTINCT ON (s.group_key)", "s.master_id <= ?", "r.id < ?", "s.master_id DESC, r.id DESC");
    }

    /** 목적: 이미 완료된 건은 관련 월 수정 확정에서만 다시 넘기는지 검증한다.
     * Args: 없음. Returns: 없음. Raises: JSON·검사 오류. Side Effects: 메모리 JDBC 대역 호출만. */
    @Test void completedClaimIsRecheckedOnlyInsideItsPeriod() throws Exception {
        when(jdbc.queryForObject(contains("to_char"), eq(String.class), eq(4L))).thenReturn("2026-10", "2027-01");
        when(jdbc.queryForList(startsWith("WITH latest"), eq(4L), eq(12L))).thenReturn(List.of(
                Map.of("status", "REFLECTED", "track_json", result("REFLECTED").path("tracks").get(0).toString(), "answer", "정산 완료")));
        List<JsonNode> revision = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        List<JsonNode> later = ReflectionTestUtils.invokeMethod(service, "openTracks", 4L, 12L);
        assertThat(revision).hasSize(1);
        assertThat(later).isEmpty();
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
