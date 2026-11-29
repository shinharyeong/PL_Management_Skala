package io.skala.backend.domain.insight.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.domain.insight.dto.InsightResponses.Card;
import io.skala.backend.domain.insight.dto.InsightResponses.Check;
import io.skala.backend.domain.insight.dto.InsightResponses.Chip;
import io.skala.backend.domain.insight.dto.InsightResponses.Evidence;
import io.skala.backend.domain.insight.dto.InsightResponses.GapNote;
import io.skala.backend.domain.insight.dto.InsightResponses.Impact;
import io.skala.backend.domain.insight.dto.InsightResponses.Mark;
import io.skala.backend.domain.insight.dto.InsightResponses.OrgRef;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalCard;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalDetail;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalLink;
import io.skala.backend.domain.insight.dto.InsightResponses.Summary;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 전사 소명 인사이트 조회(경영기획팀만). 신호·근거·추이는 분석 작업이 저장한 값을 그대로 읽는다 — 이 서비스는 숫자를 계산하지 않는다.
 * 신호가 없으면 빈 목록을 돌려준다. 설계: docs/development/insight-pipeline.md
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class InsightQueryService {

    private static final String CURRENT_MASTER =
            "(SELECT master_id FROM insight_signal WHERE superseded_by IS NULL ORDER BY master_id DESC LIMIT 1)";

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    /** 기간 키: Nm(최근 N개월, 2~12) · year(올해 전체). 기본은 6m. 신호는 기간별로 따로 저장돼 있다. */
    static String window(String period) {
        String key = period == null ? "6m" : period;
        if (key.equals("year") || key.matches("([2-9]|1[0-2])m")) return key;
        throw new BusinessException(ErrorCode.INVALID_REQUEST, "기간은 2m~12m 또는 year 여야 합니다.");
    }

    public Summary summary(AuthenticatedUser user, String period) {
        user.requireRole(UserRole.PLANNER);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT master_id, count(*) AS n, to_char(max(last_month), 'YYYY-MM') AS m FROM insight_signal "
                        + "WHERE superseded_by IS NULL AND window_key = ? AND master_id = " + CURRENT_MASTER + " GROUP BY master_id", window(period));
        if (rows.isEmpty()) {
            return new Summary(0, null, null);
        }
        Map<String, Object> row = rows.get(0);
        return new Summary(((Number) row.get("n")).intValue(), ((Number) row.get("master_id")).longValue(), (String) row.get("m"));
    }

    /**
     * 기간 안에 보고서 4단계에서 분류한 소명과 확인 상태. 기준 월은 실적 소명이 있는 가장 최근 월이고 기간은 소명 월로 고른다.
     * 상태: 신호 근거에 들어간 소명은 SIGNAL, 기타(catch-all) 분류는 SKIPPED, 비교할 실적 Gap 금액이 없으면 NO_BASE, 소명 월 이후 실적·추정 자료가 없으면 WAITING, 나머지는 KEPT.
     */
    public List<Check> checks(AuthenticatedUser user, String period) {
        user.requireRole(UserRole.PLANNER);
        String key = window(period);
        Integer months = key.equals("year") ? null : Integer.valueOf(key.substring(0, key.length() - 1));
        String sql = "WITH a AS (SELECT max(make_date(year, month, 1)) AS asof FROM report.explanation WHERE scenario = 'ACTUAL'), "
                + "w AS (SELECT asof, CASE WHEN ?::int IS NULL THEN date_trunc('year', asof)::date ELSE (asof - make_interval(months => ?::int - 1))::date END AS start FROM a) "
                + "SELECT ec.review_explanation_id AS id, split_part(e.gap_id, '-', 2)::bigint AS review_item_id, k.name AS category, k.catch_all, "
                + "       e.org_name, e.item, to_char(make_date(e.year, e.month, 1), 'YYYY-MM') AS month, e.answer, "
                + "       (SELECT g.diff_won::numeric(20,0)::text FROM report.gap g WHERE g.org_code = e.org_code AND g.item = e.item AND g.year = e.year "
                + "          AND g.month = e.month AND g.scenario = 'ACTUAL' ORDER BY (g.basis = 'PREVIOUS') DESC, g.gap_id DESC LIMIT 1) AS gap_won, "
                + "       EXISTS (SELECT 1 FROM insight_signal_evidence ev JOIN insight_signal s ON s.id = ev.signal_id "
                + "               WHERE ev.explanation_id = ec.review_explanation_id AND s.superseded_by IS NULL AND s.window_key = ?) AS has_signal, "
                + "       (EXISTS (SELECT 1 FROM report.explanation z WHERE z.org_code = e.org_code AND z.scenario = 'ACTUAL' "
                + "                AND make_date(z.year, z.month, 1) > make_date(e.year, e.month, 1)) "
                + "        OR EXISTS (SELECT 1 FROM report.gap g2 WHERE g2.org_code = e.org_code AND g2.item = e.item AND g2.scenario = 'ESTIMATE' "
                + "                AND g2.basis = 'PREVIOUS' AND make_date(g2.year, g2.month, 1) > make_date(e.year, e.month, 1))) AS has_later "
                + "FROM explanation_classification ec "
                + "JOIN explanation_category k ON k.id = ec.category_id "
                + "JOIN report.explanation e ON e.explanation_id = 'EX-' || ec.review_explanation_id "
                + "CROSS JOIN w WHERE make_date(e.year, e.month, 1) BETWEEN w.start AND w.asof "
                + "ORDER BY make_date(e.year, e.month, 1) DESC, e.org_name, e.item";
        Map<Long, Check> unique = new LinkedHashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(sql, months, months, key)) {
            long id = ((Number) row.get("id")).longValue();
            String status = Boolean.TRUE.equals(row.get("catch_all")) ? "SKIPPED"
                    : Boolean.TRUE.equals(row.get("has_signal")) ? "SIGNAL"
                    : row.get("gap_won") == null ? "NO_BASE"
                    : Boolean.TRUE.equals(row.get("has_later")) ? "KEPT" : "WAITING";
            unique.putIfAbsent(id, new Check(id, ((Number) row.get("review_item_id")).longValue(), (String) row.get("category"),
                    (String) row.get("org_name"), (String) row.get("item"), (String) row.get("month"), (String) row.get("answer"),
                    (String) row.get("gap_won"), status));
        }
        return new ArrayList<>(unique.values());
    }

    public List<SignalCard> signals(AuthenticatedUser user, Long masterId, String period) {
        user.requireRole(UserRole.PLANNER);
        String where = (masterId == null ? "master_id = " + CURRENT_MASTER : "master_id = ?") + " AND window_key = ?";
        Object[] args = masterId == null ? new Object[] {window(period)} : new Object[] {masterId, window(period)};
        return jdbc.queryForList("SELECT * FROM insight_signal WHERE superseded_by IS NULL AND " + where
                        + " ORDER BY (status = 'NEEDS_CHECK') DESC, impact_won DESC NULLS LAST, months_count DESC, id", args)
                .stream().map(this::card).toList();
    }

    public SignalDetail signal(AuthenticatedUser user, long id) {
        user.requireRole(UserRole.PLANNER);
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM insight_signal WHERE id = ?", id);
        if (rows.isEmpty()) {
            throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        Map<String, Object> row = rows.get(0);
        List<Evidence> evidences = jdbc.queryForList(
                "SELECT e.organization_id, o.name, e.review_item_id, e.explanation_id, to_char(e.month, 'YYYY-MM') AS m, e.quote "
                        + "FROM insight_signal_evidence e JOIN organization o ON o.id = e.organization_id "
                        + "WHERE e.signal_id = ? ORDER BY e.month, o.name", id).stream()
                .map(r -> new Evidence(((Number) r.get("organization_id")).longValue(), ((Number) r.get("review_item_id")).longValue(),
                        ((Number) r.get("explanation_id")).longValue(), (String) r.get("name"), (String) r.get("m"), (String) r.get("quote")))
                .toList();
        Map<Long, OrgRef> orgs = new LinkedHashMap<>();
        for (Evidence e : evidences) {
            orgs.putIfAbsent(e.organizationId(), new OrgRef(e.organizationId(), e.orgName()));
        }
        return new SignalDetail(card(row), new ArrayList<>(orgs.values()), (String) row.get("item_path"),
                String.valueOf(row.get("first_month")).substring(0, 7), String.valueOf(row.get("last_month")).substring(0, 7),
                json(row.get("trend_json")), (String) row.get("ai_explanation"), json(row.get("org_rows_json")), evidences);
    }

    /** 조직·요청의 월간 시트 행에 붙일 AI 표시. 행은 reviewItemId 로 찾는다(이름 매칭 금지). */
    public List<Mark> marks(AuthenticatedUser user, long organizationId, Long requestId) {
        user.requireRole(UserRole.PLANNER);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT e.review_item_id, s.id AS signal_id, s.signal_type, s.months_count, e.quote, e.question_draft, e.gap_note, "
                        + "(SELECT count(DISTINCT e2.signal_id) FROM insight_signal_evidence e2 JOIN insight_signal s2 ON s2.id = e2.signal_id "
                        + "  WHERE s2.superseded_by IS NULL AND s2.window_key = s.window_key AND s2.master_id = s.master_id AND e2.organization_id = e.organization_id) AS org_signals "
                        + "FROM insight_signal_evidence e JOIN insight_signal s ON s.id = e.signal_id AND s.superseded_by IS NULL "
                        + "JOIN review_item ri ON ri.id = e.review_item_id JOIN submission sub ON sub.id = ri.submission_id "
                        + "WHERE e.organization_id = ? AND s.window_key = 'year' AND s.master_id = " + CURRENT_MASTER + " AND (?::bigint IS NULL OR sub.request_id = ?) "
                        + "ORDER BY e.review_item_id, s.id", organizationId, requestId, requestId);
        Map<Long, List<Map<String, Object>>> byItem = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            byItem.computeIfAbsent(((Number) r.get("review_item_id")).longValue(), k -> new ArrayList<>()).add(r);
        }
        List<Mark> marks = new ArrayList<>();
        byItem.forEach((itemId, list) -> {
            Map<String, Object> first = list.get(0);
            List<String> quotes = list.stream().map(r -> (String) r.get("quote")).filter(q -> q != null && !q.isBlank()).distinct().toList();
            long signalId = ((Number) first.get("signal_id")).longValue();
            String draft = list.stream().map(r -> (String) r.get("question_draft")).filter(q -> q != null && !q.isBlank()).findFirst().orElse("");
            String note = list.stream().map(r -> (String) r.get("gap_note")).filter(q -> q != null && !q.isBlank()).findFirst().orElse(null);
            int orgSignals = ((Number) first.get("org_signals")).intValue();
            marks.add(new Mark(itemId, chip((String) first.get("signal_type"), ((Number) first.get("months_count")).intValue()),
                    new Card("지난 소명과 비교했어요", quotes, "소명 요청을 보내면 이 내용이 질문 초안으로 자동으로 들어가요.", new SignalLink(signalId, (int) list.stream().map(r -> ((Number) r.get("signal_id")).longValue()).distinct().count())),
                    draft, note == null ? null : new GapNote(note, orgSignals, signalId)));
        });
        return marks;
    }

    private static Chip chip(String type, int months) {
        return switch (type) {
            case "REPEAT_REASON" -> new Chip("REPEAT", "사유 " + months + "개월 반복");
            case "PROMISE_CHECK" -> new Chip("PROMISE", "약속 확인 필요");
            case "RECURRING_CHECK" -> new Chip("PROMISE", "월정액 지속 확인");
            case "DEFERRAL_CHECK" -> new Chip("PROMISE", "이연 반영 확인");
            case "TEMPORARY_CHECK" -> new Chip("PROMISE", "일시적 효과 확인");
            default -> new Chip("SHARED", "공통 사유");
        };
    }

    private SignalCard card(Map<String, Object> row) {
        long id = ((Number) row.get("id")).longValue();
        // 사람이 보고서에서 분류한 사유 유형만 태그로 쓴다. 기타(catch-all)와 상위 합계 유형은 뺀다.
        List<String> tags = jdbc.queryForList(
                "SELECT DISTINCT c.name FROM insight_signal_evidence e "
                        + "JOIN explanation_classification ec ON ec.review_explanation_id = e.explanation_id "
                        + "JOIN explanation_category c ON c.id = ec.category_id "
                        + "WHERE e.signal_id = ? AND c.catch_all = false AND NOT EXISTS "
                        + "(SELECT 1 FROM explanation_category ch WHERE ch.table_version = c.table_version AND ch.parent_code = c.code) ORDER BY c.name",
                String.class, id);
        Object impact = row.get("impact_won");
        return new SignalCard(id, (String) row.get("signal_type"), (String) row.get("status"), (String) row.get("title"), tags,
                (String) row.get("org_summary"), impact == null ? null : new Impact((String) row.get("impact_kind"), impact.toString()),
                ((Number) row.get("months_count")).intValue());
    }

    private JsonNode json(Object value) {
        try {
            return value == null ? null : mapper.readTree(value.toString());
        } catch (Exception e) {
            return null;
        }
    }
}
