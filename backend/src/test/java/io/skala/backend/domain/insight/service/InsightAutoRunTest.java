package io.skala.backend.domain.insight.service;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/** 마스터 발행 자동 감지의 시작점을 DB 연결 없이 검증한다. */
class InsightAutoRunTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final InsightRunService service = spy(new InsightRunService(jdbc, new ObjectMapper(), mock(InsightAiClient.class),
            mock(TransactionTemplate.class), true));

    /** 목적: 서버가 꺼져 있던 동안 발행된 마스터를 첫 감지에서 AUTO 실행으로 등록하는지 검증한다.
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 메모리 JDBC 대역만 사용한다. */
    @Test void firstPollQueuesMastersPublishedAfterLastAnalysis() {
        when(jdbc.queryForObject(contains("FROM master_version"), eq(Long.class))).thenReturn(25L);
        when(jdbc.queryForObject(contains("max(master_id) FROM insight_analysis_run"), eq(Long.class))).thenReturn(23L);
        when(jdbc.queryForList(contains("WHERE id > ?"), eq(Long.class), eq(23L))).thenReturn(List.of(24L, 25L));
        doReturn(1L).when(service).enqueue(anyLong(), anyString(), any());

        service.poll();

        verify(service).enqueue(24L, "AUTO", null);
        verify(service).enqueue(25L, "AUTO", null);
    }

    /** 목적: 분석 이력이 없는 새 DB에서는 과거 마스터 전체를 자동 분석하지 않는지 검증한다(과거는 backfill).
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 메모리 JDBC 대역만 사용한다. */
    @Test void freshDatabaseStartsWatchingFromLatestMaster() {
        when(jdbc.queryForObject(contains("FROM master_version"), eq(Long.class))).thenReturn(25L);
        when(jdbc.queryForObject(contains("max(master_id) FROM insight_analysis_run"), eq(Long.class))).thenReturn(null);

        service.poll();

        verify(jdbc).queryForList(contains("WHERE id > ?"), eq(Long.class), eq(25L));
        verify(service, never()).enqueue(anyLong(), anyString(), any());
    }
}
