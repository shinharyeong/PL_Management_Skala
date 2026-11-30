package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import static io.skala.backend.domain.decisionagent.dto.DecisionResearchDtos.*;

import io.skala.backend.domain.master.service.MasterLabels;
import io.skala.backend.domain.report.service.ReportExplanationService;
import io.skala.backend.domain.review.service.GapRules;
import io.skala.backend.domain.review.value.GapComparisonType;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Agent 심층 조회에 필요한 고정 제출본 범위의 읽기 쿼리. 업무 데이터를 생성하지 않는다. */
@Repository
@RequiredArgsConstructor
public class DecisionBusinessReadStore {
    private final JdbcTemplate jdbc;

    /** 목적: 조직·항목 조건을 전역 LIMIT보다 먼저 적용하여 손익 근거 누락을 방지한다.
     * Args: snapshot 고정 범위, organizationId 선택 조직, reportItemId 선택 항목, limit 표시 상한.
     * Returns: 범위 전체 건수와 정밀 손익 근거. Raises: DB 조회 오류. Side Effects: DB 읽기만. */
    public PnlPage pnlItems(Snapshot snapshot, String organizationId, String reportItemId, int limit) {
        return pnlItems(snapshot, organizationId, reportItemId, 0, limit);
    }

    /** 목적: 고정 원천의 전체 집계와 안정적인 페이지를 함께 반환한다.
     * Args: snapshot 고정 기준, organizationId/reportItemId 선택 조건, offset 시작 위치, limit 페이지 크기.
     * Returns: 빈 마지막 페이지에도 보존되는 전체 건수와 손익 근거. Raises: DB 조회 오류. Side Effects: DB 읽기만. */
    public PnlPage pnlItems(Snapshot snapshot, String organizationId, String reportItemId, int offset, int limit) {
        var params = parameters(snapshot);
        params.put("organizationId", organizationId == null ? null : Long.valueOf(organizationId));
        params.put("reportItemId", reportItemId == null ? null : Long.valueOf(reportItemId));
        params.put("limit", limit); params.put("offset", offset);
        Map<String, String> names = new HashMap<>();
        snapshot.organizations().forEach(org -> names.put(org.id(), org.name()));
        List<PnlRow> rows = new NamedParameterJdbcTemplate(jdbc).query("""
                WITH filtered AS MATERIALIZED (
                SELECT s.organization_id,ri.id AS item_id,ri.name AS item_name,ri.kind,
                  sum(v.amount) FILTER (WHERE (v.scenario='ACTUAL' AND v.month<=:month)
                    OR (v.scenario='ESTIMATE' AND v.month>:month)) AS forecast,
                  CASE WHEN count(v.id) FILTER (WHERE v.scenario='PLAN')=12*count(DISTINCT l.id)
                    THEN sum(v.amount) FILTER (WHERE v.scenario='PLAN') ELSE NULL END AS plan,
                  string_agg(DISTINCT s.id::text, ',') AS source_ids
                FROM submission s JOIN financial_line l ON l.submission_id=s.id
                JOIN report_item ri ON ri.id=l.report_item_id AND ri.kind IN ('REVENUE','COST')
                JOIN financial_value v ON v.line_id=l.id AND v.year=:year
                WHERE s.id IN (:sources)
                  AND (CAST(:organizationId AS bigint) IS NULL OR s.organization_id=:organizationId)
                  AND (CAST(:reportItemId AS bigint) IS NULL OR ri.id=:reportItemId)
                GROUP BY s.organization_id,ri.id
                ), page AS (
                    SELECT * FROM filtered
                    ORDER BY abs(forecast-plan) DESC NULLS LAST,organization_id,item_id LIMIT :limit OFFSET :offset
                )
                SELECT totals.total,page.* FROM (SELECT count(*) AS total FROM filtered) totals
                LEFT JOIN page ON true ORDER BY abs(page.forecast-page.plan) DESC NULLS LAST,page.organization_id,page.item_id
                """, params, (rs, index) -> {
            if (rs.getString("item_id") == null) return new PnlRow(rs.getInt("total"), null);
            String org = rs.getString("organization_id"), kind = rs.getString("kind");
            String label = names.get(org) + " · " + rs.getString("item_name");
            BigDecimal forecast = rs.getBigDecimal("forecast"), plan = rs.getBigDecimal("plan");
            Map<String, Object> facts = new LinkedHashMap<>();
            facts.put("reportItemId", rs.getString("item_id")); facts.put("kind", kind);
            facts.put("forecastWon", money(forecast)); facts.put("planWon", money(plan));
            facts.put("varianceWon", forecast == null || plan == null ? null : money(forecast.subtract(plan)));
            facts.put("profitImpactWon", forecast == null || plan == null ? null
                    : money("REVENUE".equals(kind) ? forecast.subtract(plan) : plan.subtract(forecast)));
            facts.put("sourceSubmissionIds", List.of(rs.getString("source_ids").split(",")));
            facts.put("comparison", "SAME_SUBMISSION_PLAN_VS_ANNUAL_OUTLOOK");
            return new PnlRow(rs.getInt("total"), new Evidence("pnl-" + org + "-" + rs.getString("item_id"),
                    "PNL", org, label, "동일 고정 제출본의 연간 전망과 계획 비교입니다. 개선 가능액이나 인과 원인이 아닙니다.", facts));
        });
        return new PnlPage(rows.isEmpty() ? 0 : rows.getFirst().total(), rows.stream().map(PnlRow::evidence).filter(Objects::nonNull).toList());
    }

    /** 목적: 실제 관찰에서 허용한 소명과 제출본을 서버에서 다시 연결한다.
     * Args: explanationId 관찰한 소명, sourceIds 관찰이 허용한 원천 제출본.
     * Returns: 현재도 수락된 소명의 실제 검토항목 및 조직, 없으면 null. Raises: DB 조회 오류.
     * Side Effects: DB 읽기만. */
    public ExplanationLink explanation(String explanationId, List<String> sourceIds) {
        if (sourceIds.isEmpty()) return null;
        return new NamedParameterJdbcTemplate(jdbc).query("""
                SELECT ri.id,ri.submission_id,s.request_id,s.organization_id,ri.report_item_id,ri.year,ri.month,ri.scenario
                FROM review_explanation e JOIN review_item ri ON ri.id=e.review_item_id
                JOIN submission s ON s.id=ri.submission_id
                WHERE e.id=:id AND e.verdict='ACCEPTED' AND e.answer IS NOT NULL
                  AND s.status='APPROVED' AND ri.submission_id IN (:sources)
                """, Map.of("id", Long.parseLong(explanationId), "sources", sourceIds.stream().map(Long::parseLong).toList()),
                (rs, index) -> new ExplanationLink(rs.getString("id"), rs.getString("submission_id"), rs.getString("request_id"), rs.getString("organization_id"),
                        rs.getString("report_item_id"), rs.getInt("year"), rs.getInt("month"), rs.getString("scenario")))
                .stream().findFirst().orElse(null);
    }

    /** 목적: 고정 기준 발행 이후의 버전을 섞지 않고 과거 월별 확정본을 선택한다.
     * Args: year 대상 연도, month 대상 월, asOf 고정 발행시각.
     * Returns: 발행시각 이전 최신 월간 확정본 또는 null. Raises: DB 조회 오류. Side Effects: DB 읽기만. */
    public Baseline historicalBaseline(int year, int month, OffsetDateTime asOf) {
        return jdbc.query("""
                SELECT m.id,p.year,r.month,m.seq,m.created_at,count(ms.submission_id) AS source_count
                FROM master_version m JOIN submission_request r ON r.id=m.request_id
                JOIN annual_plan p ON p.id=r.annual_plan_id JOIN master_source ms ON ms.master_id=m.id
                WHERE r.type='MONTHLY_ACTUAL' AND p.year=? AND r.month=? AND m.created_at<=?
                GROUP BY m.id,p.year,r.month ORDER BY m.seq DESC,m.id DESC LIMIT 1
                """, (rs, index) -> new Baseline(rs.getString("id"), MasterLabels.monthly(rs.getInt("month"), rs.getInt("seq")),
                rs.getInt("year"), rs.getInt("month"), rs.getObject("created_at", OffsetDateTime.class), rs.getInt("source_count")), year, month, asOf)
                .stream().findFirst().orElse(null);
    }

    /** 목적: 고정 월별 원천에서 같은 비교 기준의 수락 소명을 읽고 전체 건수를 명시한다.
     * Args: snapshot 월별 고정 범위, comparison 비교, organizationId 조직, reportItemId 항목, limit 전체 조회 상한.
     * Returns: 소명 원문·분류·식별자와 조회 전체 수. Raises: DB 조회 오류. Side Effects: DB 읽기만. */
    public TrendPage trend(Snapshot snapshot, GapComparisonType comparison, String organizationId, String reportItemId, int limit) {
        return trend(snapshot, comparison, organizationId, reportItemId, 0, limit);
    }

    /** 목적: 월별 Gap 소명을 선절단하지 않고 실제 SQL 페이지로 조회한다.
     * Args: snapshot 고정 월, comparison 비교, organizationId/reportItemId 선택 조건, offset 시작, limit 크기.
     * Returns: 전체 건수와 원문·검토 의견 페이지. Raises: DB 조회 오류. Side Effects: DB 읽기만. */
    public TrendPage trend(Snapshot snapshot, GapComparisonType comparison, String organizationId, String reportItemId, int offset, int limit) {
        int[] period = ReportExplanationService.itemMonthOf(snapshot.year(), snapshot.baseMonth(), comparison);
        if (period == null) return new TrendPage(0, List.of());
        var params = parameters(snapshot);
        params.put("itemYear", period[0]); params.put("itemMonth", period[1]);
        params.put("scenario", GapRules.itemScenarioOf(comparison).name()); params.put("basis", GapRules.basisOf(comparison).name());
        params.put("organizationId", organizationId == null ? null : Long.valueOf(organizationId));
        params.put("reportItemId", reportItemId == null ? null : Long.valueOf(reportItemId)); params.put("limit", limit); params.put("offset", offset);
        var rows = new NamedParameterJdbcTemplate(jdbc).query("""
                WITH filtered AS MATERIALIZED (
                SELECT s.organization_id,o.name AS organization_name,ri.report_item_id,i.name AS item_name,
                  ri.id AS review_item_id,ri.submission_id,ri.year,ri.month,ri.scenario,acc.id AS explanation_id,
                  acc.answer,acc.reviewed_at,acc.review_note,ec.category_id,c.name AS category_name,gc.gap_amount
                FROM review_item ri JOIN submission s ON s.id=ri.submission_id
                JOIN organization o ON o.id=s.organization_id JOIN report_item i ON i.id=ri.report_item_id
                JOIN gap_comparison gc ON gc.review_item_id=ri.id AND gc.basis=:basis AND gc.exceeded
                JOIN LATERAL (SELECT re.id,re.answer,re.reviewed_at,re.review_note FROM review_explanation re
                  WHERE re.review_item_id=ri.id AND re.verdict='ACCEPTED' AND re.answer IS NOT NULL
                  ORDER BY re.round DESC LIMIT 1) acc ON true
                LEFT JOIN explanation_classification ec ON ec.review_explanation_id=acc.id
                LEFT JOIN explanation_category c ON c.id=ec.category_id
                WHERE ri.active AND s.status='APPROVED' AND ri.submission_id IN (:sources)
                  AND s.organization_id IN (:organizations)
                  AND ri.year=:itemYear AND ri.month=:itemMonth AND ri.scenario=:scenario
                  AND (CAST(:organizationId AS bigint) IS NULL OR s.organization_id=:organizationId)
                  AND (CAST(:reportItemId AS bigint) IS NULL OR ri.report_item_id=:reportItemId)
                ), page AS (
                    SELECT * FROM filtered ORDER BY organization_id,report_item_id,review_item_id LIMIT :limit OFFSET :offset
                )
                SELECT totals.total,page.* FROM (SELECT count(*) AS total FROM filtered) totals
                LEFT JOIN page ON true ORDER BY page.organization_id,page.report_item_id,page.review_item_id
                """, params, (rs, index) -> {
            if (rs.getString("explanation_id") == null) return new TrendRow(rs.getInt("total"), null);
            Map<String, Object> row = new LinkedHashMap<>();
            for (String field : List.of("organization_id", "report_item_id", "review_item_id", "submission_id", "explanation_id", "category_id"))
                row.put(switch (field) { case "organization_id" -> "organizationId"; case "report_item_id" -> "reportItemId";
                    case "review_item_id" -> "reviewItemId"; case "submission_id" -> "sourceSubmissionId"; case "explanation_id" -> "explanationId"; default -> "categoryId"; }, rs.getString(field));
            row.put("organizationName", rs.getString("organization_name")); row.put("itemName", rs.getString("item_name"));
            row.put("categoryName", rs.getString("category_name")); row.put("answer", rs.getString("answer"));
            row.put("reviewNote", rs.getString("review_note"));
            row.put("gapAmountWon", money(rs.getBigDecimal("gap_amount"))); row.put("reviewedAt", rs.getString("reviewed_at"));
            row.put("itemYear", rs.getInt("year")); row.put("itemMonth", rs.getInt("month")); row.put("itemScenario", rs.getString("scenario"));
            row.put("masterId", snapshot.masterId()); row.put("masterLabel", snapshot.masterLabel());
            row.put("year", snapshot.year()); row.put("month", snapshot.baseMonth());
            return new TrendRow(rs.getInt("total"), row);
        });
        return new TrendPage(rows.isEmpty() ? 0 : rows.getFirst().total(), rows.stream().map(TrendRow::data).filter(Objects::nonNull).toList());
    }

    /** 목적: 고정 기준에 포함된 조직의 해당 월 최신 제출 및 실제 소명 요청 상태를 조회한다.
     * Args: snapshot 고정 조직·기간, organizationId 선택 조직.
     * Returns: 요청·회신·검토·기한 상태. Raises: DB 조회 오류. Side Effects: DB 읽기만. */
    public List<Map<String, Object>> workflow(Snapshot snapshot, String organizationId) {
        var params = parameters(snapshot);
        params.put("organizations", snapshot.organizations().stream().map(org -> Long.valueOf(org.id())).toList());
        params.put("organizationId", organizationId == null ? null : Long.valueOf(organizationId));
        return new NamedParameterJdbcTemplate(jdbc).query("""
                SELECT t.organization_id,o.name AS organization_name,r.id AS request_id,r.due_at,
                  ls.id AS submission_id,ls.status,
                  count(e.id) FILTER (WHERE e.requested_at IS NOT NULL) AS requested,
                  count(e.id) FILTER (WHERE e.requested_at IS NOT NULL AND e.answer IS NULL) AS waiting,
                  count(e.id) FILTER (WHERE e.answer IS NOT NULL AND e.verdict='PENDING') AS review_needed,
                  count(e.id) FILTER (WHERE e.verdict='ACCEPTED') AS accepted,
                  min(e.due_at) FILTER (WHERE e.requested_at IS NOT NULL AND e.answer IS NULL) AS response_due_at
                FROM submission_request r JOIN annual_plan p ON p.id=r.annual_plan_id
                JOIN request_target t ON t.request_id=r.id AND t.selected AND NOT t.excluded
                JOIN organization o ON o.id=t.organization_id
                LEFT JOIN LATERAL (SELECT s.id,s.status FROM submission s WHERE s.request_id=r.id
                  AND s.organization_id=t.organization_id AND s.status<>'DRAFT' ORDER BY s.seq DESC LIMIT 1) ls ON true
                LEFT JOIN review_item ri ON ri.submission_id=ls.id AND ri.active
                LEFT JOIN review_explanation e ON e.review_item_id=ri.id AND e.round=ri.current_round
                WHERE r.type='MONTHLY_ACTUAL' AND p.year=:year AND r.month=:month
                  AND t.organization_id IN (:organizations)
                  AND (CAST(:organizationId AS bigint) IS NULL OR t.organization_id=:organizationId)
                GROUP BY t.organization_id,o.name,r.id,ls.id,ls.status ORDER BY o.name,t.organization_id
                """, params, (rs, index) -> {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("organizationId", rs.getString("organization_id")); row.put("organizationName", rs.getString("organization_name"));
            row.put("requestId", rs.getString("request_id")); row.put("submissionId", rs.getString("submission_id"));
            row.put("submissionStatus", rs.getString("status") == null ? "NOT_SUBMITTED" : rs.getString("status"));
            row.put("dueAt", rs.getString("due_at")); row.put("responseDueAt", rs.getString("response_due_at"));
            row.put("requestedCount", rs.getInt("requested")); row.put("waitingReplyCount", rs.getInt("waiting"));
            row.put("reviewNeededCount", rs.getInt("review_needed")); row.put("acceptedCount", rs.getInt("accepted"));
            row.put("link", Map.of("path", "/planning/gap", "query", Map.of("requestId", rs.getString("request_id"), "organizationId", rs.getString("organization_id"))));
            return row;
        });
    }

    /** 목적: 고정 제출본·연도·월 바인딩을 공통 구성한다. Args: snapshot 고정 원천.
     * Returns: 변경 가능한 쿼리 인자. Raises: 잘못된 ID 변환 오류. Side Effects: 없음. */
    private Map<String, Object> parameters(Snapshot snapshot) {
        Map<String, Object> result = new HashMap<>();
        result.put("sources", snapshot.sourceSubmissionIds().stream().map(Long::parseLong).toList());
        result.put("year", snapshot.year()); result.put("month", snapshot.baseMonth());
        result.put("organizations", snapshot.organizations().stream().map(org -> Long.valueOf(org.id())).toList()); return result;
    }

    /** 목적: 결측을 보존하고 금액을 지수 없는 문자열로 바꾼다. Args: value 원 금액.
     * Returns: 정확한 문자열 또는 null. Raises: 없음. Side Effects: 없음. */
    private static String money(BigDecimal value) { return value == null ? null : DecisionScenarioCalculator.decimal(value); }

    /** 목적: 고정 조직의 역사 소명 전체 집계와 페이지를 조회한다.
     * Args: snapshot 재무 기준, knowledgeAsOf 지식 기준, months 기간, endMonth 선택 종료 월, organizationId/reportItemId 선택 범위, sourceType 확정 원천 종류, offset/limit 페이지.
     * Returns: 역사 원문·검토 의견·원천 상태. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    public HistoryPage historicalExplanations(Snapshot snapshot, OffsetDateTime knowledgeAsOf, int months, String endMonth, String organizationId,
            String reportItemId, String sourceType, int offset, int limit) {
        return new DecisionHistoricalReadStore(jdbc).explanations(snapshot, knowledgeAsOf, months, endMonth, organizationId, reportItemId, sourceType, offset, limit);
    }

    /** 목적: 과거 월별 확정 실적과 고정 계획의 조직 손익을 페이지로 반환한다.
     * Args: snapshot 재무 기준, knowledgeAsOf 지식 기준, months 기간, endMonth 선택 종료 월, organizationId 선택 범위, offset/limit 페이지.
     * Returns: 월별 정밀 금액·출처·결측. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    public HistoryPage financialHistory(Snapshot snapshot, OffsetDateTime knowledgeAsOf, int months, String endMonth, String organizationId, int offset, int limit) {
        return new DecisionHistoricalReadStore(jdbc).financial(snapshot, knowledgeAsOf, months, endMonth, organizationId, offset, limit);
    }

    public record PnlPage(int total, List<Evidence> items) { }
    public record ExplanationLink(String reviewItemId, String sourceSubmissionId, String requestId, String organizationId, String reportItemId, int year, int month, String scenario) { }
    public record TrendPage(int total, List<Map<String, Object>> items) { }
    public record HistoryPage(int total, List<Map<String,Object>> items, Map<String,Object> summary,
                              List<Map<String,Object>> periods, boolean complete) { }
    private record PnlRow(int total, Evidence evidence) { }
    private record TrendRow(int total, Map<String, Object> data) { }
}
