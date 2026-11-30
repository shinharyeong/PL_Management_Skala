package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.core.RowMapper;

/** 역사 조회의 조직 권한·지식 시각·수정본·금액 기준을 실제 준비 SQL로 검사한다. */
class DecisionHistoricalReadStoreTest {
    private final JdbcTemplate jdbc=mock(JdbcTemplate.class);
    private final DecisionHistoricalReadStore store=new DecisionHistoricalReadStore(jdbc);
    private final OffsetDateTime now=OffsetDateTime.parse("2026-11-30T00:00:00Z");

    /** 목적: 과거 회신을 현재 active/Gap 조건으로 제외하지 않고 승인 원천과 검토 의견에 연결한다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void retainsHistoricalRevisionsNotesAndAllPagesInsideAuthorizedSources() throws Exception {
        store.explanations(snapshot(),now,24,"2025-12",null,null,"MONTHLY",100,50);
        var queries=queries(5);
        assertThat(queries.getFirst()).contains("m.created_at<=?","s.organization_id IN (?)","re.verdict='ACCEPTED'",
                "re.review_note","re.inherited_from_id","latest_submission","LIMIT ? OFFSET ?","LEFT JOIN page ON true")
                .doesNotContain("AND ri.active","gc.exceeded","LIMIT 50");
        assertThat(queries.getFirst()).contains("make_date(p.year,r.month,1)<? OR m.seq");
        assertThat(queries.getFirst()).contains("WITH RECURSIVE lineage", "prior.id=re.inherited_from_id",
                "prior_submission.organization_id=s.organization_id", "prior_item.report_item_id=ri.report_item_id",
                "prior_item.year=ri.year", "prior_item.month=ri.month", "prior_item.scenario=ri.scenario",
                "prior.verdict='ACCEPTED'", "prior_submission.status='APPROVED'", "NOT prior.id=ANY(lineage.visited)",
                "prior_master.created_at<=?", "prior_source.submission_id=lineage.submission_id", "inherited_review_note");
        assertThat(queries.getFirst()).doesNotContain("coalesce(re.review_note", "coalesce(review_note");
    }

    /** 목적: 연간 계획은 별도 확정 원천·연도·지식 시각으로 읽고 월별 seq와 커버리지를 섞지 않는다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void readsAnnualConfirmedPlanWithoutMonthlySequenceOrCoverage() throws Exception {
        store.explanations(snapshot(),now,24,"2025-12",null,null,"ANNUAL_PLAN",0,100);
        var queries=queries(5);
        assertThat(queries.getFirst()).contains("JOIN annual_master_source ms ON ms.master_id=m.id",
                "s.status='APPROVED' AND s.request_id=m.request_id", "ms.organization_id=s.organization_id",
                "ri.scenario='PLAN' AND ri.year=s.source_year", "source_master_type", "source_master_seqs");
        String annual=queries.getFirst().split("available_annual_masters AS",2)[1].split("picked_annual_masters AS",2)[0];
        assertThat(annual).contains("r.type='ANNUAL_PLAN'", "p.year BETWEEN", "m.created_at<=?").doesNotContain("m.seq<=", "basisMasterId");
        assertThat(queries.getLast()).contains("LEFT JOIN picked_annual_masters m ON m.year=years.year").doesNotContain("FROM requested_periods r LEFT JOIN picked_masters");
    }

    /** 목적: 과거 월 손익에 당월 재무 기준이나 임의의 최신 계획을 섞지 않는다.
     * Args: 없음. Returns: 없음. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @Test void usesEachMonthsPinnedPlanAndExposesWholeScopeAnnualTotals() throws Exception {
        store.financial(snapshot(),now,24,"2025-12",null,0,50);
        var queries=queries(4);
        assertThat(queries.getFirst()).contains("l.submission_id=ms.plan_submission_id","v.scenario='ACTUAL'","v.scenario='PLAN'",
                "v.year=m.year AND v.month=m.month","a.line_count=a.cell_count","LIMIT ? OFFSET ?");
        assertThat(queries).anySatisfy(sql -> assertThat(sql).contains("sum(actual_revenue)","FROM filtered GROUP BY year ORDER BY year"));
    }

    /** 목적: 실제 JDBC 준비 SQL을 수집해 바인딩 이전 범위 제약을 확인한다.
     * Args: count 실행한 SQL 수. Returns: 준비된 SQL 목록. Raises: JDBC 대역 오류. Side Effects: 메모리 대역만. */
    @SuppressWarnings("unchecked")
    private List<String> queries(int count) throws Exception {
        ArgumentCaptor<PreparedStatementCreator> creators=ArgumentCaptor.forClass(PreparedStatementCreator.class);
        verify(jdbc,times(count)).query(creators.capture(),any(RowMapper.class));
        Connection connection=mock(Connection.class);PreparedStatement statement=mock(PreparedStatement.class);
        java.sql.DatabaseMetaData metadata=mock(java.sql.DatabaseMetaData.class);
        when(statement.getConnection()).thenReturn(connection);when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn("PostgreSQL");when(metadata.getDriverName()).thenReturn("PostgreSQL JDBC Driver");
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        for(var creator:creators.getAllValues())creator.createPreparedStatement(connection);
        ArgumentCaptor<String> sql=ArgumentCaptor.forClass(String.class);verify(connection,times(count)).prepareStatement(sql.capture());
        return sql.getAllValues();
    }

    /** 목적: 단일 허용 조직의 재무 기준을 만든다. Args: 없음. Returns: 기준. Raises: 없음. Side Effects: 없음. */
    private Snapshot snapshot(){return new Snapshot("31","12월 확정",2026,12,now,List.of("110"),
            List.of(new Organization("1","A","A사업부","10","5","5")),"5");}
}
