package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/** 현재 손익 기준과 별도로 고정한 지식 기준시각까지의 과거 소명·월별 숫자를 읽는다. */
@RequiredArgsConstructor
final class DecisionHistoricalReadStore {
    private final JdbcTemplate jdbc;

    private static final String PERIODS = """
            WITH requested_periods AS (
                SELECT value::date AS period FROM generate_series(CAST(:fromMonth AS date),CAST(:toMonth AS date),interval '1 month') value
            ), available_masters AS (
                SELECT m.id,m.seq,m.request_id,p.year,r.month,m.created_at,make_date(p.year,r.month,1) AS period
                FROM master_version m JOIN submission_request r ON r.id=m.request_id
                JOIN annual_plan p ON p.id=r.annual_plan_id
                WHERE r.type='MONTHLY_ACTUAL' AND make_date(p.year,r.month,1) BETWEEN :fromMonth AND :toMonth
                  AND m.created_at<=:knowledgeAsOf
                  AND (make_date(p.year,r.month,1)<:basisMonth OR m.seq<=(SELECT seq FROM master_version WHERE id=:basisMasterId))
            ), picked_masters AS (
                SELECT DISTINCT ON (period) * FROM available_masters ORDER BY period,seq DESC,id DESC
            )
            """;

    private static final String ANNUAL_PERIODS = """
            , available_annual_masters AS (
                SELECT m.id,m.seq,m.request_id,p.year,m.created_at FROM annual_master m
                JOIN submission_request r ON r.id=m.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
                WHERE r.type='ANNUAL_PLAN' AND p.year BETWEEN extract(year FROM CAST(:fromMonth AS date)) AND extract(year FROM CAST(:toMonth AS date))
                  AND m.created_at<=:knowledgeAsOf
            ), picked_annual_masters AS (
                SELECT DISTINCT ON(year) * FROM available_annual_masters ORDER BY year,created_at DESC,seq DESC,id DESC
            )
            """;

    private static final String HISTORY = PERIODS + ANNUAL_PERIODS + """
            , historical_sources AS (
                SELECT s.id,s.organization_id,s.seq,s.request_id,'MONTHLY'::text AS source_master_type,m.year AS source_year,
                       string_agg(m.id::text,',' ORDER BY m.id) AS source_master_ids,
                       string_agg(m.seq::text,',' ORDER BY m.id) AS source_master_seqs,bool_or(m.id=latest.id) AS latest_submission
                FROM available_masters m JOIN master_source ms ON ms.master_id=m.id
                JOIN submission s ON s.id=ms.submission_id AND s.status='APPROVED'
                LEFT JOIN picked_masters latest ON latest.period=m.period
                WHERE :sourceType IN ('MONTHLY','ALL_CONFIRMED') AND s.organization_id IN (:organizations)
                  AND ms.organization_id=s.organization_id
                  AND (CAST(:organizationId AS bigint) IS NULL OR s.organization_id=:organizationId)
                GROUP BY s.id,s.organization_id,s.seq,s.request_id,m.year
                UNION ALL
                SELECT s.id,s.organization_id,s.seq,s.request_id,'ANNUAL_PLAN'::text,m.year,
                       string_agg(m.id::text,',' ORDER BY m.id),string_agg(m.seq::text,',' ORDER BY m.id),bool_or(m.id=latest.id)
                FROM available_annual_masters m JOIN annual_master_source ms ON ms.master_id=m.id
                JOIN submission s ON s.id=ms.submission_id AND s.status='APPROVED' AND s.request_id=m.request_id
                LEFT JOIN picked_annual_masters latest ON latest.year=m.year
                WHERE :sourceType IN ('ANNUAL_PLAN','ALL_CONFIRMED') AND s.organization_id IN (:organizations)
                  AND ms.organization_id=s.organization_id
                  AND (CAST(:organizationId AS bigint) IS NULL OR s.organization_id=:organizationId)
                GROUP BY s.id,s.organization_id,s.seq,s.request_id,m.year
            ), filtered AS MATERIALIZED (
                SELECT re.id AS explanation_id,ri.id AS review_item_id,ri.submission_id,s.organization_id,o.name AS organization_name,
                       ri.report_item_id,i.name AS item_name,ri.year,ri.month,ri.scenario,ri.active,
                       re.round,re.inherited_from_id,re.answer,re.review_note,re.reviewed_at,re.answered_at,
                       reviewer.name AS reviewer_name,reviewer.role AS reviewer_role,s.seq AS submission_seq,
                       s.source_master_ids,s.source_master_seqs,s.source_master_type,s.source_year,s.latest_submission,ec.category_id,c.name AS category_name,
                       inherited.id AS inherited_review_id,inherited.review_item_id AS inherited_review_item_id,
                       inherited.submission_id AS inherited_submission_id,inherited.review_note AS inherited_review_note,
                       inherited.reviewed_at AS inherited_reviewed_at,inherited.reviewer_name AS inherited_reviewer_name,
                       inherited.reviewer_role AS inherited_reviewer_role
                FROM historical_sources s JOIN organization o ON o.id=s.organization_id
                JOIN review_item ri ON ri.submission_id=s.id JOIN report_item i ON i.id=ri.report_item_id
                JOIN review_explanation re ON re.review_item_id=ri.id AND re.verdict='ACCEPTED'
                    AND re.answer IS NOT NULL AND btrim(re.answer)<>''
                LEFT JOIN app_user reviewer ON reviewer.id=re.reviewed_by
                LEFT JOIN LATERAL (
                    WITH RECURSIVE lineage AS (
                        SELECT prior.id,prior.review_item_id,prior.inherited_from_id,prior.review_note,prior.reviewed_at,prior.reviewed_by,
                               prior_item.submission_id,ARRAY[re.id,prior.id] AS visited
                        FROM review_explanation prior JOIN review_item prior_item ON prior_item.id=prior.review_item_id
                        JOIN submission prior_submission ON prior_submission.id=prior_item.submission_id
                        WHERE prior.id=re.inherited_from_id AND prior.id<>re.id AND prior.verdict='ACCEPTED'
                          AND prior_submission.status='APPROVED' AND prior_submission.organization_id=s.organization_id
                          AND prior_item.report_item_id=ri.report_item_id AND prior_item.year=ri.year
                          AND prior_item.month=ri.month AND prior_item.scenario=ri.scenario
                          AND coalesce(prior.reviewed_at,prior.answered_at,prior.requested_at,'-infinity'::timestamptz)<=:knowledgeAsOf
                        UNION ALL
                        SELECT prior.id,prior.review_item_id,prior.inherited_from_id,prior.review_note,prior.reviewed_at,prior.reviewed_by,
                               prior_item.submission_id,lineage.visited||prior.id
                        FROM lineage JOIN review_explanation prior ON prior.id=lineage.inherited_from_id
                        JOIN review_item prior_item ON prior_item.id=prior.review_item_id
                        JOIN submission prior_submission ON prior_submission.id=prior_item.submission_id
                        WHERE NOT prior.id=ANY(lineage.visited) AND prior.verdict='ACCEPTED'
                          AND prior_submission.status='APPROVED' AND prior_submission.organization_id=s.organization_id
                          AND prior_item.report_item_id=ri.report_item_id AND prior_item.year=ri.year
                          AND prior_item.month=ri.month AND prior_item.scenario=ri.scenario
                          AND coalesce(prior.reviewed_at,prior.answered_at,prior.requested_at,'-infinity'::timestamptz)<=:knowledgeAsOf
                    )
                    SELECT lineage.*,prior_reviewer.name AS reviewer_name,prior_reviewer.role AS reviewer_role
                    FROM lineage LEFT JOIN app_user prior_reviewer ON prior_reviewer.id=lineage.reviewed_by
                    WHERE lineage.review_note IS NOT NULL AND btrim(lineage.review_note)<>'' AND ((s.source_master_type='MONTHLY' AND EXISTS(
                        SELECT 1 FROM master_source prior_source JOIN master_version prior_master ON prior_master.id=prior_source.master_id
                        JOIN submission_request prior_request ON prior_request.id=prior_master.request_id
                        JOIN annual_plan prior_plan ON prior_plan.id=prior_request.annual_plan_id
                        WHERE prior_source.submission_id=lineage.submission_id AND prior_source.organization_id=s.organization_id
                          AND prior_master.created_at<=:knowledgeAsOf AND make_date(prior_plan.year,prior_request.month,1)<=:basisMonth
                          AND (make_date(prior_plan.year,prior_request.month,1)<:basisMonth
                               OR prior_master.seq<=(SELECT seq FROM master_version WHERE id=:basisMasterId))))
                      OR (s.source_master_type='ANNUAL_PLAN' AND EXISTS(
                        SELECT 1 FROM annual_master_source prior_source JOIN annual_master prior_master ON prior_master.id=prior_source.master_id
                        JOIN submission_request prior_request ON prior_request.id=prior_master.request_id
                        JOIN annual_plan prior_plan ON prior_plan.id=prior_request.annual_plan_id
                        WHERE prior_source.submission_id=lineage.submission_id AND prior_source.organization_id=s.organization_id
                          AND prior_request.type='ANNUAL_PLAN' AND prior_plan.year=ri.year AND prior_master.created_at<=:knowledgeAsOf)))
                    ORDER BY cardinality(lineage.visited) LIMIT 1
                ) inherited ON true
                LEFT JOIN explanation_classification ec ON ec.review_explanation_id=re.id
                LEFT JOIN explanation_category c ON c.id=ec.category_id
                WHERE make_date(ri.year,ri.month,1) BETWEEN :fromMonth AND :toMonth
                  AND (s.source_master_type='MONTHLY' OR (ri.scenario='PLAN' AND ri.year=s.source_year))
                  AND (CAST(:reportItemId AS bigint) IS NULL OR ri.report_item_id=:reportItemId)
                  AND coalesce(re.reviewed_at,re.answered_at,re.requested_at,'-infinity'::timestamptz)<=:knowledgeAsOf
            )
            """;

    /** 목적: 과거 확정 원천의 수락 회신을 수정본·검토 의견·원문 ID와 함께 끝까지 페이지 조회한다.
     * Args: snapshot 재무 기준과 허용 조직, knowledgeAsOf 실행 시작시각, months 과거 월 수, endMonth 선택 종료 월, sourceType 월별·연간·전체 확정 원천 선택, organizationId/reportItemId 선택 범위, offset/limit 페이지.
     * Returns: 전체·조직·월별 건수, 원문 페이지와 기간별 원천 범위. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    DecisionBusinessReadStore.HistoryPage explanations(Snapshot snapshot, OffsetDateTime knowledgeAsOf, int months, String endMonth,
            String organizationId, String reportItemId, String sourceType, int offset, int limit) {
        var params=parameters(snapshot,knowledgeAsOf,months,endMonth,organizationId);
        params.put("reportItemId",reportItemId==null?null:Long.valueOf(reportItemId));params.put("sourceType",sourceType);
        params.put("offset",offset); params.put("limit",limit);
        var template=new NamedParameterJdbcTemplate(jdbc);
        List<HistoryRow> rows=template.query(HISTORY+"""
                , page AS (SELECT * FROM filtered ORDER BY year DESC,month DESC,organization_id,report_item_id,explanation_id LIMIT :limit OFFSET :offset)
                SELECT totals.*,page.* FROM (
                    SELECT count(*) AS total,count(*) FILTER(WHERE review_note IS NOT NULL AND btrim(review_note)<>'') AS reviewed_notes,
                           count(*) FILTER(WHERE inherited_review_id IS NOT NULL) AS inherited_reviewed_notes,
                           count(*) FILTER(WHERE source_master_type='MONTHLY') AS monthly_count,
                           count(*) FILTER(WHERE source_master_type='ANNUAL_PLAN') AS annual_count,
                           count(*) FILTER(WHERE NOT active) AS inactive_rows,count(*) FILTER(WHERE NOT latest_submission) AS revision_rows
                    FROM filtered
                ) totals LEFT JOIN page ON true ORDER BY page.year DESC,page.month DESC,page.organization_id,page.report_item_id,page.explanation_id
                """,params,(rs,index)->new HistoryRow(rs.getInt("total"),Map.of("withReviewNoteCount",rs.getInt("reviewed_notes"),
                    "withInheritedReviewNoteCount",rs.getInt("inherited_reviewed_notes"),
                    "monthlyExplanationCount",rs.getInt("monthly_count"),"annualPlanExplanationCount",rs.getInt("annual_count"),
                    "inactiveReviewItemCount",rs.getInt("inactive_rows"),"supersededSubmissionCount",rs.getInt("revision_rows")),
                    rs.getString("explanation_id")==null?null:explanationRow(rs)));
        Map<String,Object> summary=new LinkedHashMap<>(rows.isEmpty()?Map.of():rows.getFirst().summary());
        summary.put("organizations",template.query(HISTORY+"SELECT organization_id,organization_name,source_master_type,count(*) AS total FROM filtered GROUP BY 1,2,3 ORDER BY 1,3",params,
                (rs,index)->Map.of("organizationId",rs.getString("organization_id"),"organizationName",rs.getString("organization_name"),"sourceMasterType",rs.getString("source_master_type"),"count",rs.getInt("total"))));
        summary.put("months",template.query(HISTORY+"SELECT year,month,count(*) AS total FROM filtered WHERE source_master_type='MONTHLY' GROUP BY 1,2 ORDER BY 1,2",params,
                (rs,index)->Map.of("year",rs.getInt("year"),"month",rs.getInt("month"),"count",rs.getInt("total"))));
        summary.put("annualPlans",template.query(HISTORY+"SELECT year,count(*) AS total FROM filtered WHERE source_master_type='ANNUAL_PLAN' GROUP BY year ORDER BY year",params,
                (rs,index)->Map.of("year",rs.getInt("year"),"count",rs.getInt("total"))));
        var periods=sourceType.equals("ANNUAL_PLAN")?List.<Map<String,Object>>of():periods(params);
        var annualPeriods=sourceType.equals("MONTHLY")?List.<Map<String,Object>>of():annualPeriods(params);
        summary.put("annualPeriods",annualPeriods);
        boolean complete=periods.stream().allMatch(p->Boolean.TRUE.equals(p.get("complete")))
                && annualPeriods.stream().allMatch(p->Boolean.TRUE.equals(p.get("complete")));
        return new DecisionBusinessReadStore.HistoryPage(rows.isEmpty()?0:rows.getFirst().total(),
                rows.stream().map(HistoryRow::item).filter(Objects::nonNull).toList(),summary,periods,complete);
    }

    /** 목적: 월별 확정 원천과 당시 고정 계획으로 조직별 매출·비용·이익을 비교한다.
     * Args: snapshot 재무 기준, knowledgeAsOf 실행시각, months 과거 월 수, endMonth 선택 종료 월, organizationId 선택 조직, offset/limit 페이지.
     * Returns: 원천 ID와 결측을 보존한 월별 손익 페이지. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    DecisionBusinessReadStore.HistoryPage financial(Snapshot snapshot, OffsetDateTime knowledgeAsOf, int months, String endMonth,
            String organizationId,int offset,int limit) {
        var params=parameters(snapshot,knowledgeAsOf,months,endMonth,organizationId); params.put("offset",offset); params.put("limit",limit);
        String filtered=PERIODS+"""
                , filtered AS MATERIALIZED (
                    SELECT m.id AS master_id,m.year,m.month,ms.organization_id,o.name AS organization_name,ms.submission_id,ms.plan_submission_id,
                           a.revenue AS actual_revenue,a.cost AS actual_cost,p.revenue AS plan_revenue,p.cost AS plan_cost,
                           a.line_count=a.cell_count AND p.line_count=p.cell_count AND a.revenue IS NOT NULL AND a.cost IS NOT NULL
                             AND p.revenue IS NOT NULL AND p.cost IS NOT NULL AS amounts_complete
                    FROM picked_masters m JOIN master_source ms ON ms.master_id=m.id
                    JOIN organization o ON o.id=ms.organization_id JOIN submission s ON s.id=ms.submission_id AND s.status='APPROVED'
                    LEFT JOIN LATERAL (
                        SELECT sum(v.amount) FILTER(WHERE i.kind='REVENUE') AS revenue,sum(v.amount) FILTER(WHERE i.kind='COST') AS cost,
                               count(DISTINCT l.id) AS line_count,count(v.id) AS cell_count
                        FROM financial_line l JOIN report_item i ON i.id=l.report_item_id AND i.kind IN('REVENUE','COST')
                        LEFT JOIN financial_value v ON v.line_id=l.id AND v.year=m.year AND v.month=m.month AND v.scenario='ACTUAL'
                        WHERE l.submission_id=ms.submission_id
                    ) a ON true
                    LEFT JOIN LATERAL (
                        SELECT sum(v.amount) FILTER(WHERE i.kind='REVENUE') AS revenue,sum(v.amount) FILTER(WHERE i.kind='COST') AS cost,
                               count(DISTINCT l.id) AS line_count,count(v.id) AS cell_count
                        FROM financial_line l JOIN report_item i ON i.id=l.report_item_id AND i.kind IN('REVENUE','COST')
                        LEFT JOIN financial_value v ON v.line_id=l.id AND v.year=m.year AND v.month=m.month AND v.scenario='PLAN'
                        WHERE l.submission_id=ms.plan_submission_id
                    ) p ON true
                    WHERE ms.organization_id IN (:organizations)
                      AND (CAST(:organizationId AS bigint) IS NULL OR ms.organization_id=:organizationId)
                )
                """;
        String sql=filtered+"""
                , page AS (SELECT * FROM filtered ORDER BY year,month,organization_id LIMIT :limit OFFSET :offset)
                SELECT totals.*,page.* FROM (SELECT count(*) AS total,count(*) FILTER(WHERE NOT coalesce(amounts_complete,false)) AS missing_count FROM filtered) totals
                LEFT JOIN page ON true ORDER BY page.year,page.month,page.organization_id
                """;
        var rows=new NamedParameterJdbcTemplate(jdbc).query(sql,params,(rs,index)->new HistoryRow(rs.getInt("total"),
                Map.of("missingAmountCount",rs.getInt("missing_count")),rs.getString("master_id")==null?null:financialRow(rs)));
        Map<String,Object> summary=new LinkedHashMap<>(rows.isEmpty()?Map.of():rows.getFirst().summary());var periods=periods(params);
        summary.put("monthlyTotals",financialTotals(filtered,params,false));summary.put("annualTotals",financialTotals(filtered,params,true));
        boolean complete=periods.stream().allMatch(p->Boolean.TRUE.equals(p.get("complete"))) && ((Number)summary.getOrDefault("missingAmountCount",0)).intValue()==0;
        return new DecisionBusinessReadStore.HistoryPage(rows.isEmpty()?0:rows.getFirst().total(),rows.stream().map(HistoryRow::item).filter(Objects::nonNull).toList(),summary,periods,complete);
    }

    /** 목적: 전체 조회 범위의 월·연도 합계를 서버에서 계산하여 모델의 원문 금액 합산을 피한다.
     * Args: filtered 권한·기간이 바인딩된 공통 SQL, params 인자, annual 연도별 여부. Returns: 합계와 실제 월·조직 범위. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    private List<Map<String,Object>> financialTotals(String filtered,Map<String,Object> params,boolean annual) {
        String group=annual?"year":"year,month";
        String sql=filtered+" SELECT "+group+",count(*) AS row_count,count(DISTINCT month) AS month_count,count(DISTINCT organization_id) AS organization_count,"
                +"count(*) FILTER(WHERE NOT coalesce(amounts_complete,false)) AS missing_count,"
                +"sum(actual_revenue) AS actual_revenue,sum(actual_cost) AS actual_cost,sum(plan_revenue) AS plan_revenue,sum(plan_cost) AS plan_cost"
                +" FROM filtered GROUP BY "+group+" ORDER BY "+group;
        return new NamedParameterJdbcTemplate(jdbc).query(sql,params,(rs,index)->{
            Map<String,Object> row=new LinkedHashMap<>();row.put("year",rs.getInt("year"));if(!annual)row.put("month",rs.getInt("month"));
            row.put("monthCount",rs.getInt("month_count"));row.put("organizationCount",rs.getInt("organization_count"));
            row.put("rowCount",rs.getInt("row_count"));row.put("missingAmountCount",rs.getInt("missing_count"));
            int expected=params.get("organizationId")==null?((List<?>)params.get("organizations")).size():1;
            row.put("fullPeriodCoverage",rs.getInt("missing_count")==0 && rs.getInt("row_count")==expected*(annual?12:1));
            BigDecimal revenue=rs.getBigDecimal("actual_revenue"),cost=rs.getBigDecimal("actual_cost"),planRevenue=rs.getBigDecimal("plan_revenue"),planCost=rs.getBigDecimal("plan_cost");
            BigDecimal actual=revenue==null||cost==null?null:revenue.subtract(cost),plan=planRevenue==null||planCost==null?null:planRevenue.subtract(planCost);
            row.put("actualRevenueWon",money(revenue));row.put("actualCostWon",money(cost));row.put("actualProfitWon",money(actual));
            row.put("planRevenueWon",money(planRevenue));row.put("planCostWon",money(planCost));row.put("planProfitWon",money(plan));
            row.put("profitDifferenceWon",money(actual==null||plan==null?null:actual.subtract(plan)));return row;
        });
    }

    /** 목적: 소명이 없다는 것과 확정본·조직 원천이 없다는 것을 구분한다.
     * Args: params 고정 기간·조직·지식 기준. Returns: 요청한 모든 월의 존재·조직 충족 상태. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    private List<Map<String,Object>> periods(Map<String,Object> params) {
        return new NamedParameterJdbcTemplate(jdbc).query(PERIODS+"""
                SELECT extract(year FROM r.period)::int AS year,extract(month FROM r.period)::int AS month,m.id AS master_id,
                       (SELECT count(*) FROM master_source ms JOIN submission s ON s.id=ms.submission_id AND s.status='APPROVED'
                         WHERE ms.master_id=m.id AND ms.organization_id IN (:organizations)
                           AND (CAST(:organizationId AS bigint) IS NULL OR ms.organization_id=:organizationId)) AS organization_count
                FROM requested_periods r LEFT JOIN picked_masters m ON m.period=r.period ORDER BY r.period
                """,params,(rs,index)->{
            Map<String,Object> row=new LinkedHashMap<>(); int expected=params.get("organizationId")==null?((List<?>)params.get("organizations")).size():1;
            row.put("year",rs.getInt("year"));row.put("month",rs.getInt("month"));row.put("masterId",rs.getString("master_id"));
            row.put("organizationCount",rs.getInt("organization_count"));row.put("expectedOrganizationCount",expected);
            row.put("complete",rs.getString("master_id")!=null && rs.getInt("organization_count")==expected);
            row.put("status",rs.getString("master_id")==null?"MISSING_BASELINE":rs.getInt("organization_count")!=expected?"MISSING_ORGANIZATION":"AVAILABLE");return row;
        });
    }

    /** 목적: 연간 계획 확정 원천의 연도·조직 충족 여부를 월별 실적 커버리지와 별도로 제공한다.
     * Args: params 기간·조직·지식 기준. Returns: 요청 연도의 최신 확정 ID·seq·조직 범위. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    private List<Map<String,Object>> annualPeriods(Map<String,Object> params) {
        return new NamedParameterJdbcTemplate(jdbc).query(PERIODS+ANNUAL_PERIODS+"""
                SELECT years.year,m.id AS master_id,m.seq,
                       (SELECT count(*) FROM annual_master_source ms JOIN submission s ON s.id=ms.submission_id
                         AND s.status='APPROVED' AND s.organization_id=ms.organization_id AND s.request_id=m.request_id
                         WHERE ms.master_id=m.id AND ms.organization_id IN (:organizations)
                           AND (CAST(:organizationId AS bigint) IS NULL OR ms.organization_id=:organizationId)) AS organization_count
                FROM (SELECT DISTINCT extract(year FROM period)::int AS year FROM requested_periods) years
                LEFT JOIN picked_annual_masters m ON m.year=years.year ORDER BY years.year
                """,params,(rs,index)->{
            Map<String,Object> row=new LinkedHashMap<>();int expected=params.get("organizationId")==null?((List<?>)params.get("organizations")).size():1;
            row.put("year",rs.getInt("year"));row.put("masterId",rs.getString("master_id"));row.put("seq",rs.getObject("seq"));
            row.put("organizationCount",rs.getInt("organization_count"));row.put("expectedOrganizationCount",expected);
            row.put("complete",rs.getString("master_id")!=null && rs.getInt("organization_count")==expected);
            row.put("status",rs.getString("master_id")==null?"MISSING_BASELINE":rs.getInt("organization_count")!=expected?"MISSING_ORGANIZATION":"AVAILABLE");return row;
        });
    }

    /** 목적: 원문과 검토 의견을 출처·수정본 상태로 분리해 공개한다.
     * Args: rs 단일 원문 행. Returns: 안정 ID를 가진 공개 행. Raises: SQLException. Side Effects: 없음. */
    private Map<String,Object> explanationRow(ResultSet rs) throws SQLException {
        Map<String,Object> row=new LinkedHashMap<>();
        for(String[] pair:new String[][]{{"explanationId","explanation_id"},{"reviewItemId","review_item_id"},{"sourceSubmissionId","submission_id"},
                {"organizationId","organization_id"},{"organizationName","organization_name"},{"reportItemId","report_item_id"},{"itemName","item_name"},
                {"answer","answer"},{"reviewNote","review_note"},{"reviewerName","reviewer_name"},{"reviewerRole","reviewer_role"},
                {"reviewedAt","reviewed_at"},{"answeredAt","answered_at"},{"inheritedFromId","inherited_from_id"},{"scenario","scenario"},
                {"categoryId","category_id"},{"categoryName","category_name"}})row.put(pair[0],rs.getString(pair[1]));
        row.put("itemYear",rs.getInt("year"));row.put("itemMonth",rs.getInt("month"));row.put("reviewRound",rs.getInt("round"));
        row.put("submissionSeq",rs.getInt("submission_seq"));row.put("active",rs.getBoolean("active"));
        row.put("isLatestSubmission",rs.getBoolean("latest_submission"));row.put("verdict","ACCEPTED");
        row.put("sourceMasterIds",List.of(rs.getString("source_master_ids").split(",")));
        row.put("sourceMasterSeqs",Arrays.stream(rs.getString("source_master_seqs").split(",")).map(Integer::valueOf).toList());
        row.put("sourceMasterType",rs.getString("source_master_type"));row.put("sourceYear",rs.getInt("source_year"));
        Map<String,Object> inherited=null;
        if(rs.getString("inherited_review_id")!=null){
            inherited=new LinkedHashMap<>();
            for(String[] pair:new String[][]{{"sourceExplanationId","inherited_review_id"},{"sourceReviewItemId","inherited_review_item_id"},
                    {"sourceSubmissionId","inherited_submission_id"},{"reviewNote","inherited_review_note"},
                    {"reviewedAt","inherited_reviewed_at"},{"reviewerName","inherited_reviewer_name"},{"reviewerRole","inherited_reviewer_role"}})
                inherited.put(pair[0],rs.getString(pair[1]));
            inherited.put("itemYear",rs.getInt("year"));inherited.put("itemMonth",rs.getInt("month"));inherited.put("scenario",rs.getString("scenario"));
        }
        row.put("inheritedReview",inherited);
        row.put("label",rs.getString("organization_name")+" · "+rs.getString("item_name")+" · "+rs.getInt("year")+"-"+rs.getInt("month"));return row;
    }

    /** 목적: 정확한 원 금액과 미완전 셀을 보존하여 월별 손익 행을 만든다.
     * Args: rs 조직·월 집계. Returns: 금액 문자열과 원천 ID. Raises: SQLException. Side Effects: 없음. */
    private Map<String,Object> financialRow(ResultSet rs) throws SQLException {
        Map<String,Object> row=new LinkedHashMap<>();
        row.put("rowId",String.format("%04d-%02d:%s",rs.getInt("year"),rs.getInt("month"),rs.getString("organization_id")));
        for(String[] pair:new String[][]{{"masterId","master_id"},{"organizationId","organization_id"},{"organizationName","organization_name"},
                {"sourceSubmissionId","submission_id"},{"planSubmissionId","plan_submission_id"}})row.put(pair[0],rs.getString(pair[1]));
        row.put("year",rs.getInt("year"));row.put("month",rs.getInt("month"));row.put("amountsComplete",rs.getBoolean("amounts_complete"));
        BigDecimal revenue=rs.getBigDecimal("actual_revenue"),cost=rs.getBigDecimal("actual_cost"),planRevenue=rs.getBigDecimal("plan_revenue"),planCost=rs.getBigDecimal("plan_cost");
        BigDecimal actual=revenue==null||cost==null?null:revenue.subtract(cost),plan=planRevenue==null||planCost==null?null:planRevenue.subtract(planCost);
        row.put("actualRevenueWon",money(revenue));row.put("actualCostWon",money(cost));row.put("actualProfitWon",money(actual));
        row.put("planRevenueWon",money(planRevenue));row.put("planCostWon",money(planCost));row.put("planProfitWon",money(plan));
        row.put("profitDifferenceWon",money(actual==null||plan==null?null:actual.subtract(plan)));return row;
    }

    /** 목적: 역사 조회의 업무 기간과 지식 기준시각을 현재 재무 기준과 독립적으로 고정한다.
     * Args: snapshot 재무 기준, knowledgeAsOf 실행시각, months 기간, endMonth 선택 종료 월, organizationId 선택 조직. Returns: 바인딩 값. Raises: 잘못된 식별자. Side Effects: 없음. */
    private Map<String,Object> parameters(Snapshot snapshot,OffsetDateTime knowledgeAsOf,int months,String endMonth,String organizationId) {
        YearMonth end=endMonth==null?YearMonth.of(snapshot.year(),snapshot.baseMonth()):YearMonth.parse(endMonth);Map<String,Object> params=new HashMap<>();
        params.put("basisMonth",YearMonth.of(snapshot.year(),snapshot.baseMonth()).atDay(1));
        params.put("fromMonth",end.minusMonths(months-1).atDay(1));params.put("toMonth",end.atDay(1));params.put("knowledgeAsOf",knowledgeAsOf);
        params.put("basisMasterId",Long.valueOf(snapshot.masterId()));params.put("organizations",snapshot.organizations().stream().map(o->Long.valueOf(o.id())).toList());
        params.put("organizationId",organizationId==null?null:Long.valueOf(organizationId));return params;
    }

    /** 목적: 결측을 0으로 바꾸지 않고 원 금액을 직렬화한다. Args: value 금액. Returns: 문자열 또는 null. Raises: 없음. Side Effects: 없음. */
    private static String money(BigDecimal value) {return value==null?null:DecisionScenarioCalculator.decimal(value);}
    private record HistoryRow(int total,Map<String,Object> summary,Map<String,Object> item) {}
}
