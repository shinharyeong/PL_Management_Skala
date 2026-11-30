package io.skala.backend.domain.master.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import jakarta.persistence.EntityManager;
import java.sql.ResultSet;
import java.time.Clock;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

/** 확정 발행 시 계획 출처와 구성 해시를 보존하는지 DB 없이 검증한다. */
class MasterPlanSnapshotTest {
    /** 목적: 동일 실적에 계획만 변경되어도 구성 해시가 달라지는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 없음. */
    @Test void planRevisionChangesMasterFingerprint() {
        assertThat(DefaultMasterPublisher.contentSha256(List.of(new DefaultMasterPublisher.Source(2, 30L, "source", 20L))))
                .isNotEqualTo(DefaultMasterPublisher.contentSha256(List.of(new DefaultMasterPublisher.Source(2, 30L, "source", 21L))));
    }

    /** 목적: 월간 master 발행이 요청의 현재 계획 ID를 새 source에 복사하는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역·검사 오류. Side Effects: 메모리 대역 호출만. */
    @Test @SuppressWarnings("unchecked") void monthlyPublicationFreezesPlanSource() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        MasterArtifactService artifacts = mock(MasterArtifactService.class);
        DefaultMasterPublisher publisher = new DefaultMasterPublisher(mock(EntityManager.class), jdbc, Clock.systemUTC(), artifacts);
        ResultSet approved = mock(ResultSet.class);
        when(approved.getLong("request_id")).thenReturn(7L);
        when(approved.getString("status")).thenReturn("APPROVED");
        when(approved.getObject("reviewed_by")).thenReturn(1L);
        when(approved.getString("type")).thenReturn("MONTHLY_ACTUAL");
        when(approved.getObject("month")).thenReturn(10);
        when(approved.getInt("year")).thenReturn(2026);
        ResultSet source = mock(ResultSet.class);
        when(source.getLong("organization_id")).thenReturn(2L);
        when(source.getObject("submission_id")).thenReturn(30L);
        when(source.getString("source_sha256")).thenReturn("source");
        when(source.getObject("confirmed_plan_submission_id")).thenReturn(22L);
        when(jdbc.query(anyString(), any(RowMapper.class), anyLong())).thenAnswer(call -> {
            String sql = call.getArgument(0);
            RowMapper<?> mapper = call.getArgument(1);
            if (sql.contains("SELECT s.request_id")) return List.of(mapper.mapRow(approved, 0));
            if (sql.contains("SELECT t.organization_id")) return List.of(mapper.mapRow(source, 0));
            return List.of();
        });
        when(jdbc.queryForObject(startsWith("INSERT INTO master_version"), eq(Long.class), any(Object[].class))).thenReturn(100L);
        assertThat(publisher.publishIfComplete(30L)).isPresent();
        var write = mockingDetails(jdbc).getInvocations().stream()
                .filter(call -> call.getMethod().getName().equals("batchUpdate")).findFirst().orElseThrow();
        assertThat(write.getArgument(0, String.class)).contains("master_source", "plan_submission_id");
        List<Object[]> rows = write.getArgument(1);
        assertThat(rows).hasSize(1);
        assertThat(rows.getFirst()).containsExactly(100L, 2L, 30L, 22L);
        var ordered = inOrder(jdbc, artifacts);
        ordered.verify(jdbc).batchUpdate(contains("plan_submission_id"), anyList());
        ordered.verify(artifacts).generate(100L, false);
    }
}
