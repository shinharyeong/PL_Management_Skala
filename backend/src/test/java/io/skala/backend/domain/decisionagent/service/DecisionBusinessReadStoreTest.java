package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import io.skala.backend.domain.review.value.GapComparisonType;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.core.RowMapper;

/** 새 SQL의 실제 prepared statement를 검사해 필터 이후 LIMIT와 고정 원천 바인딩을 검증한다. */
class DecisionBusinessReadStoreTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final DecisionBusinessReadStore store = new DecisionBusinessReadStore(jdbc);

    /** 목적: 실제 SQL에 조직·항목 범위를 먼저 적용하여 전역 100개 제한으로 인한 누락을 막는다.
     * Args: 없음. Returns: 없음. Raises: 검사·prepared statement 오류. Side Effects: DB 연결 없이 메모리 대역만. */
    @Test void appliesOrganizationAndReportItemBeforeGlobalLimit() throws Exception {
        var page = store.pnlItems(snapshot(), "1", "9", 20);
        String sql = statementSql();
        assertThat(sql).contains("s.id IN (?)", "s.organization_id=?", "ri.id=?", "SELECT count(*) AS total FROM filtered", "LIMIT ? OFFSET ?");
        assertThat(sql.indexOf("s.organization_id=?")).isLessThan(sql.indexOf("GROUP BY"));
        assertThat(sql.indexOf("ri.id=?")).isLessThan(sql.indexOf("GROUP BY"));
        assertThat(sql).doesNotContain("LIMIT 100"); assertThat(page.total()).isZero();
    }

    /** 목적: 과거 소명도 허용 조직·원천·수락 상태·비교 기준에 묶어 조회한다.
     * Args: 없음. Returns: 없음. Raises: 검사·prepared statement 오류. Side Effects: DB 연결 없이 메모리 대역만. */
    @Test void scopesTrendToFixedSourcesOrganizationsAndComparison() throws Exception {
        store.trend(snapshot(), GapComparisonType.ACTUAL_VS_PLAN, null, null, 200);
        assertThat(statementSql()).contains("ri.submission_id IN (?)", "s.organization_id IN (?)", "re.verdict='ACCEPTED'",
                "s.status='APPROVED'", "gc.basis=?", "ri.year=?", "ri.month=?", "ri.scenario=?");
    }

    /** 목적: 요청이 실제 존재하고 현재 회차가 미회신인 항목만 기다림 건수로 센다.
     * Args: 없음. Returns: 없음. Raises: 검사·prepared statement 오류. Side Effects: DB 연결 없이 메모리 대역만. */
    @Test void countsOnlyRequestedUnansweredCurrentRounds() throws Exception {
        store.workflow(snapshot(), null);
        assertThat(statementSql()).contains("e.requested_at IS NOT NULL AND e.answer IS NULL", "e.round=ri.current_round",
                "t.organization_id IN (?)", "s.status<>'DRAFT'", "r.month=?", "p.year=?");
    }

    /** 목적: 12월 추정 소명에 대해 존재하지 않는 다음 해 자료를 대신 조회하지 않는다.
     * Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 없음. */
    @Test void doesNotInventDecemberEstimatePeriod() {
        Snapshot original = snapshot();
        Snapshot december = new Snapshot(original.masterId(), original.masterLabel(), 2026, 12, original.asOf(), original.sourceSubmissionIds(), original.organizations(), original.baselineProfitWon());
        assertThat(store.trend(december, GapComparisonType.ESTIMATE_VS_PLAN, null, null, 200).items()).isEmpty();
        verifyNoInteractions(jdbc);
    }

    /** 목적: 마지막 항목 다음 페이지에서도 전체 건수를 잃지 않는다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @SuppressWarnings("unchecked")
    @Test void preservesFinancialTotalForEmptyFinalPage() throws Exception {
        ResultSet result=mock(ResultSet.class);when(result.getInt("total")).thenReturn(80);
        when(jdbc.query(any(PreparedStatementCreator.class),any(RowMapper.class))).thenAnswer(call ->
                List.of(((RowMapper<?>)call.getArgument(1)).mapRow(result,0)));
        var page=store.pnlItems(snapshot(),null,null,80,50);
        assertThat(page.total()).isEqualTo(80);assertThat(page.items()).isEmpty();
        assertThat(statementSql()).contains("LIMIT ? OFFSET ?","LEFT JOIN page ON true");
    }

    /** 목적: 실제 관찰된 비활성 소명도 승인·원천 권한을 유지하면서 상세 원문으로 연결한다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void permitsHistoricalInactiveExplanationWithoutRelaxingSourceOrApproval() throws Exception {
        store.explanation("1323",List.of("39"));
        assertThat(statementSql()).contains("e.id=?","e.verdict='ACCEPTED'","s.status='APPROVED'","ri.submission_id IN (?)")
                .doesNotContain("AND ri.active");
    }

    /** 목적: NamedParameterJdbcTemplate가 만든 실제 prepared SQL을 연결 없이 추출한다.
     * Args: 없음. Returns: placeholder가 적용된 SQL. Raises: Mockito·JDBC 대역 오류. Side Effects: 메모리 대역 메서드만 실행. */
    @SuppressWarnings("unchecked")
    private String statementSql() throws Exception {
        ArgumentCaptor<PreparedStatementCreator> creator = ArgumentCaptor.forClass(PreparedStatementCreator.class);
        verify(jdbc).query(creator.capture(), any(RowMapper.class));
        Connection connection = mock(Connection.class); PreparedStatement statement = mock(PreparedStatement.class);
        java.sql.DatabaseMetaData metadata = mock(java.sql.DatabaseMetaData.class);
        when(statement.getConnection()).thenReturn(connection); when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn("PostgreSQL"); when(metadata.getDriverName()).thenReturn("PostgreSQL JDBC Driver");
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        creator.getValue().createPreparedStatement(connection);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class); verify(connection).prepareStatement(sql.capture());
        return sql.getValue();
    }

    /** 목적: SQL 바인딩 검사용 고정 기준을 메모리로 만든다.
     * Args: 없음. Returns: 단일 조직·제출본 기준. Raises: 없음. Side Effects: 없음. */
    private Snapshot snapshot() { return new Snapshot("3", "11월 확정", 2026, 11, OffsetDateTime.parse("2026-11-26T00:00:00Z"), List.of("20"), List.of(new Organization("1", "A", "A사업부", "10", "5", "5")), "5"); }
}
