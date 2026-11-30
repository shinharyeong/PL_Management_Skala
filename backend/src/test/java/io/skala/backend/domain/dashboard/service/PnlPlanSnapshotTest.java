package io.skala.backend.domain.dashboard.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.sql.ResultSet;
import java.time.Clock;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.test.util.ReflectionTestUtils;

/** 확정 계획의 출처가 현재 요청 변경과 분리되는지 DB 없이 검증한다. */
class PnlPlanSnapshotTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final PnlSnapshotLoader loader = new PnlSnapshotLoader(jdbc, Clock.systemUTC());

    /** 목적: 확정 source에 고정된 계획 ID를 읽고 현재 request_target을 읽지 않는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역·검사 오류. Side Effects: 메모리 대역 호출만. */
    @Test void confirmedSourceUsesFrozenPlan() throws Exception {
        sourceRow(22L);
        Object source = ReflectionTestUtils.invokeMethod(loader, "sources", 7L, 4L);
        Map<Long, Long> plans = ReflectionTestUtils.invokeMethod(source, "plansByOrg");
        assertThat(plans).containsExactlyEntriesOf(Map.of(2L, 22L));
        assertThat(mockingDetails(jdbc).getInvocations()).noneMatch(call -> call.getArgument(0, String.class).contains("request_target"));
    }

    /** 목적: 당시 계획이 없던 확정본에 현재 계획이 섞이지 않는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역·검사 오류. Side Effects: 메모리 대역 호출만. */
    @Test void missingFrozenPlanDoesNotFallBackToCurrentRequest() throws Exception {
        sourceRow(null);
        Object source = ReflectionTestUtils.invokeMethod(loader, "sources", 7L, 4L);
        Map<Long, Long> plans = ReflectionTestUtils.invokeMethod(source, "plansByOrg");
        assertThat(plans).isEmpty();
        assertThat(mockingDetails(jdbc).getInvocations()).noneMatch(call -> call.getArgument(0, String.class).contains("request_target"));
    }

    /** 목적: 하나의 확정 출처를 JDBC 콜백에 전달한다.
     * Args: planId 당시 계획 ID 또는 없음. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: mock 응답 등록. */
    private void sourceRow(Long planId) throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getLong(1)).thenReturn(2L);
        when(row.getLong(2)).thenReturn(30L);
        when(row.getObject(3)).thenReturn(planId);
        doAnswer(call -> { call.getArgument(1, RowCallbackHandler.class).processRow(row); return null; })
                .when(jdbc).query(contains("FROM master_source"), any(RowCallbackHandler.class), eq(4L));
    }
}
