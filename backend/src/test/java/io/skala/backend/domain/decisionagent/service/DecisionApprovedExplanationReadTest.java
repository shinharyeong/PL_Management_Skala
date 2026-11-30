package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.core.RowMapper;

/** 고정 제출본 소명의 조직 범위·페이지·전체 건수 보존을 DB 연결 없이 검증한다. */
class DecisionApprovedExplanationReadTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final DecisionResearchStore store = new DecisionResearchStore(jdbc, new ObjectMapper(), mock(DecisionBaselineLoader.class), Clock.systemUTC());

    /** 목적: 최근 전사 50건 밖의 조직도 독립된 전체 범위에서 페이지 조회하도록 SQL 경계를 검증한다.
     * Args: 없음. Returns: 없음. Raises: 검사·JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void filtersOrganizationBeforePaginationAndBindsFixedSources() throws Exception {
        store.loadApprovedExplanations(snapshot(), "2", 40, 20);
        String sql = statementSql();
        assertThat(sql).contains("ri.submission_id IN (?, ?)", "s.organization_id=?", "ri.year=?", "re.verdict='ACCEPTED'");
        assertThat(sql.indexOf("s.organization_id=?")).isLessThan(sql.indexOf("LIMIT ? OFFSET ?"));
        assertThat(sql).contains("SELECT count(*) AS total FROM filtered", "LEFT JOIN page ON true").doesNotContain("LIMIT 50");
    }

    /** 목적: 마지막 페이지 이후에도 소명 없음으로 오인하지 않도록 실제 전체 건수를 보존한다.
     * Args: 없음. Returns: 없음. Raises: 검사·JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void preservesTotalWhenRequestedPageIsEmpty() throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getLong("total")).thenReturn(81L);
        mappedRows(row);
        var page = store.loadApprovedExplanations(snapshot(), "2", 100, 20);
        assertThat(page.total()).isEqualTo(81);
        assertThat(page.items()).isEmpty();
    }

    /** 목적: 소명과 금액의 조직·항목·기간 연결에 필요한 실제 식별자를 보존한다.
     * Args: 없음. Returns: 없음. Raises: 검사·JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void keepsOrganizationItemPeriodAndActiveReviewState() throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getLong("total")).thenReturn(81L); when(row.getString("explanation_id")).thenReturn("991");
        when(row.getString("organization_id")).thenReturn("2"); when(row.getString("item_id")).thenReturn("17");
        when(row.getString("item_name")).thenReturn("일반광고비"); when(row.getString("review_id")).thenReturn("812");
        when(row.getString("submission_id")).thenReturn("21"); when(row.getInt("year")).thenReturn(2026);
        when(row.getInt("month")).thenReturn(11); when(row.getString("scenario")).thenReturn("ESTIMATE");
        when(row.getBoolean("active")).thenReturn(false); when(row.getString("answer")).thenReturn("집행 시점을 확인해야 합니다.");
        when(row.getString("review_note")).thenReturn("계약 변경 증빙을 보완해 주세요.");
        when(row.getString("reviewer_name")).thenReturn("기획 검토자"); when(row.getString("reviewer_role")).thenReturn("PLANNER");
        mappedRows(row);
        var page = store.loadApprovedExplanations(snapshot(), "2", 40, 20);
        assertThat(page.total()).isEqualTo(81); assertThat(page.items()).hasSize(1);
        var evidence = page.items().getFirst();
        assertThat(evidence.organizationId()).isEqualTo("2");
        assertThat(evidence.facts()).containsEntry("reportItemId", "17").containsEntry("year", 2026)
                .containsEntry("month", 11).containsEntry("scenario", "ESTIMATE").containsEntry("active", false)
                .containsEntry("submissionId", "21").containsEntry("explanationId", "991")
                .containsEntry("reviewNote", "계약 변경 증빙을 보완해 주세요.")
                .containsEntry("reviewerName", "기획 검토자").containsEntry("reviewerRole", "PLANNER");
        assertThat(evidence.text()).isEqualTo("집행 시점을 확인해야 합니다.");
    }

    /** 목적: 실제 RowMapper를 가상 JDBC 한 행에 적용한다.
     * Args: row 메모리 ResultSet. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: mock 응답만 등록. */
    @SuppressWarnings("unchecked")
    private void mappedRows(ResultSet row) {
        when(jdbc.query(any(PreparedStatementCreator.class), any(RowMapper.class))).thenAnswer(invocation ->
                List.of(((RowMapper<?>) invocation.getArgument(1)).mapRow(row, 0)));
    }

    /** 목적: NamedParameterJdbcTemplate가 생성한 prepared SQL을 연결 없이 추출한다.
     * Args: 없음. Returns: 실제 바인딩 placeholder가 적용된 SQL. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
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
        verify(statement).setObject(1, 20L); verify(statement).setObject(2, 21L);
        return sql.getValue();
    }

    /** 목적: 조직 선택이 다른 조직의 최신 소명 수에 영향받지 않는 고정 범위를 만든다.
     * Args: 없음. Returns: 두 조직·제출본 기준. Raises: 없음. Side Effects: 없음. */
    private Snapshot snapshot() {
        return new Snapshot("3", "10월 확정", 2026, 10, OffsetDateTime.parse("2026-11-26T00:00:00Z"), List.of("20", "21"),
                List.of(new Organization("1", "A", "A사업부", "10", "5", "5"), new Organization("2", "B", "B사업부", "20", "5", "15")), "20");
    }
}
