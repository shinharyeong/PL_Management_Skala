package io.skala.backend.domain.insight.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.domain.insight.dto.InsightResponses.Card;
import io.skala.backend.domain.insight.dto.InsightResponses.Check;
import io.skala.backend.domain.insight.dto.InsightResponses.Chip;
import io.skala.backend.domain.insight.dto.InsightResponses.Decision;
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

    /** 목적: 늦게 적재한 과거 연도가 화면 기준을 되돌리지 않도록 업무 연월·수정 순번으로 최신 완료 실행을 선택한다.
     * Args: 없음. Returns: 읽기 전용 SQL 식. Raises: 없음. Side Effects: 없음. */
    static final String CURRENT_RUN =
            "(SELECT ar.id FROM insight_analysis_run ar JOIN master_version am ON am.id=ar.master_id "
                    + "JOIN submission_request aq ON aq.id=am.request_id JOIN annual_plan ap ON ap.id=aq.annual_plan_id "
                    + "WHERE ar.status='DONE' ORDER BY ap.year DESC,aq.month DESC,am.seq DESC,ar.id DESC LIMIT 1)";
    /** 확인이 끝난 상태(신호 개수에서 뺀다) */
    static final String FINAL_STATUSES = "('REFLECTED','NORMALIZED')";
    /** 담당자가 추적 제외하거나 확인 완료한 건(가장 최근 결정이 EXCLUDE·COMPLETE)은 후속 확인 대상·건수·질문 초안에서 뺀다. 신호 별칭 s 가 있는 질의에 붙인다. */
    static final String NOT_EXCLUDED = " AND coalesce((SELECT d.action FROM insight_track_decision d WHERE d.track_key = s.group_key ORDER BY d.id DESC LIMIT 1), 'RESUME') NOT IN ('EXCLUDE', 'COMPLETE') ";
    /** 신호 s 의 가장 최근 담당자 결정을 dec_* 열로 붙인다. */
    static final String LATEST_DECISION = " LEFT JOIN LATERAL (SELECT d.action AS dec_action, d.memo AS dec_memo, u.name AS dec_by, d.decided_at AS dec_at "
            + "FROM insight_track_decision d JOIN app_user u ON u.id = d.decided_by WHERE s.window_key = 'track' AND d.track_key = s.group_key ORDER BY d.id DESC LIMIT 1) dec ON true "
            + " LEFT JOIN LATERAL (SELECT t.title AS custom_title FROM insight_track_title t WHERE s.window_key = 'track' AND t.track_key = s.group_key ORDER BY t.id DESC LIMIT 1) ctt ON true ";
    /** 기간 필터: 추적 건이 약속한 기간(소명한 기준 월 ~ 약속한 대상 월)이 [이번 달 - (N-1)개월, 이번 달]과 겹치면 보인다. 이번 달 = 오늘 기준(한국 시간).
     * 확인 구간(first_month~last_month)은 약속 월부터 지금까지 늘 이어지므로 기간 필터에 쓰지 않는다(오래된 약속이 모든 기간에 뜨는 문제).
     * 저장된 약속(track_json.claim)이 없는 옛 신호만 first_month~last_month 로 대신한다. 필터는 AI 를 다시 부르지 않는다. */
    private static final String PERIOD = " AND to_date(coalesce(s.track_json->'claim'->>'baseMonth', to_char(s.first_month, 'YYYY-MM')), 'YYYY-MM') <= w.asof "
            + "AND to_date(coalesce(s.track_json->'claim'->>'targetMonth', to_char(s.last_month, 'YYYY-MM')), 'YYYY-MM') >= w.start ";
    /** 기간(최근 N개월)의 기준 = 오늘이 속한 달(한국 시간). 마스터 월은 어느 분석 결과를 볼지 고르는 데만 쓰고 기간 기준으로 쓰지 않는다. */
    private static final String TODAY_MONTH = "date_trunc('month', (now() AT TIME ZONE 'Asia/Seoul'))::date";
    private static final String WINDOW_CTE = "WITH w AS (SELECT " + TODAY_MONTH + " AS asof, make_date(p.year, q.month, 1) AS master_month, CASE WHEN ?::int IS NULL THEN date_trunc('year', " + TODAY_MONTH + ")::date "
            + "ELSE (" + TODAY_MONTH + " - make_interval(months => ?::int - 1))::date END AS start FROM insight_analysis_run r "
            + "JOIN master_version mv ON mv.id = r.master_id JOIN submission_request q ON q.id = mv.request_id JOIN annual_plan p ON p.id = q.annual_plan_id "
            + "WHERE r.id = " + CURRENT_RUN + ") ";

    private static Integer monthsOf(String key) {
        return key.equals("year") ? null : Integer.valueOf(key.substring(0, key.length() - 1));
    }

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    /** 기간 키: Nm(최근 N개월, 1~12. 화면의 '최근 1년'은 12m) · year(올해 전체). 기본은 6m. */
    static String window(String period) {
        String key = period == null ? "6m" : period;
        if (key.equals("year") || key.matches("([1-9]|1[0-2])m")) return key;
        throw new BusinessException(ErrorCode.INVALID_REQUEST, "기간은 1m~12m 또는 year 여야 합니다.");
    }

    public Summary summary(AuthenticatedUser user, String period) {
        user.requireAnyRole(UserRole.PLANNER, UserRole.EXECUTIVE);
        Integer n = monthsOf(window(period));
        List<Map<String, Object>> rows = jdbc.queryForList(WINDOW_CTE + "SELECT r.master_id, to_char(w.master_month, 'YYYY-MM') AS m, "
                + "(SELECT count(*) FROM insight_signal s WHERE s.run_id = r.id AND s.window_key = 'track' AND s.status NOT IN " + FINAL_STATUSES + PERIOD + NOT_EXCLUDED + ") AS n "
                + "FROM insight_analysis_run r CROSS JOIN w WHERE r.id = " + CURRENT_RUN, n, n);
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
                + "SELECT ec.review_explanation_id AS id, split_part(e.gap_key, '-', 2)::bigint AS review_item_id, k.name AS category, k.catch_all, "
                + "       e.org_name, e.item, to_char(make_date(e.year, e.month, 1), 'YYYY-MM') AS month, e.answer, "
                + "       (SELECT g.diff_won::numeric(20,0)::text FROM report.gap g WHERE g.org_code = e.org_code AND g.item = e.item AND g.year = e.year "
                + "          AND g.month = e.month AND g.scenario = 'ACTUAL' ORDER BY (g.basis = 'PREVIOUS') DESC, g.gap_id DESC LIMIT 1) AS gap_won, "
                + "       EXISTS (SELECT 1 FROM insight_signal_evidence ev JOIN insight_signal s ON s.id = ev.signal_id "
                + "               WHERE ev.explanation_id = ec.review_explanation_id AND s.window_key = 'track' AND s.run_id = " + CURRENT_RUN
                + "                 AND s.status NOT IN " + FINAL_STATUSES + NOT_EXCLUDED + " AND ?::text IS NOT NULL) AS has_signal, "
                + "       (EXISTS (SELECT 1 FROM report.explanation z WHERE z.org_code = e.org_code AND z.item = e.item AND z.scenario = 'ACTUAL' "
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

    /** 가장 최근 완료 실행의 추적 건. 확인이 필요한 상태를 먼저, 그다음 영향액이 큰 순서. masterId 를 주면 그 마스터의 최근 완료 실행. */
    public List<SignalCard> signals(AuthenticatedUser user, Long masterId, String period) {
        user.requireAnyRole(UserRole.PLANNER, UserRole.EXECUTIVE);
        Integer n = monthsOf(window(period));
        String run = masterId == null ? CURRENT_RUN : "(SELECT id FROM insight_analysis_run WHERE status = 'DONE' AND master_id = " + masterId.longValue() + " ORDER BY id DESC LIMIT 1)";
        return jdbc.queryForList(WINDOW_CTE.replace(CURRENT_RUN, run) + "SELECT s.*, ctt.custom_title, dec.dec_action, dec.dec_memo, dec.dec_by, dec.dec_at FROM insight_signal s CROSS JOIN w " + LATEST_DECISION + "WHERE s.window_key = 'track' AND s.run_id = " + run + PERIOD
                        + "ORDER BY (s.status IN " + FINAL_STATUSES + "), (s.status = 'WAITING'), abs(s.impact_won) DESC NULLS LAST, s.id", n, n)
                .stream().map(this::card).toList();
    }

    public SignalDetail signal(AuthenticatedUser user, long id) {
        user.requireAnyRole(UserRole.PLANNER, UserRole.EXECUTIVE);
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT s.*, ctt.custom_title, dec.dec_action, dec.dec_memo, dec.dec_by, dec.dec_at FROM insight_signal s " + LATEST_DECISION + "WHERE s.id = ?", id);
        if (rows.isEmpty()) {
            throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        Map<String, Object> row = rows.get(0);
        List<Evidence> evidences = jdbc.queryForList(
                "SELECT e.organization_id, o.name, e.review_item_id, e.explanation_id, to_char(e.month, 'YYYY-MM') AS m, coalesce(e.quote, left(re.answer, 300)) AS quote, "
                        + "e.role, e.similarity, c.name AS category FROM insight_signal_evidence e JOIN organization o ON o.id = e.organization_id "
                        + "JOIN review_explanation re ON re.id = e.explanation_id "
                        + "LEFT JOIN explanation_classification ec ON ec.review_explanation_id = e.explanation_id LEFT JOIN explanation_category c ON c.id = ec.category_id "
                        + "WHERE e.signal_id = ? ORDER BY (e.role = 'ORIGIN') DESC, e.month, o.name", id).stream()
                .map(r -> new Evidence(((Number) r.get("organization_id")).longValue(), ((Number) r.get("review_item_id")).longValue(),
                        ((Number) r.get("explanation_id")).longValue(), (String) r.get("name"), (String) r.get("m"), (String) r.get("quote"),
                        (String) r.get("role"), r.get("similarity") == null ? null : ((Number) r.get("similarity")).doubleValue(), (String) r.get("category")))
                .toList();
        Map<Long, OrgRef> orgs = new LinkedHashMap<>();
        for (Evidence e : evidences) {
            orgs.putIfAbsent(e.organizationId(), new OrgRef(e.organizationId(), e.orgName()));
        }
        return new SignalDetail(card(row), new ArrayList<>(orgs.values()), (String) row.get("item_path"),
                String.valueOf(row.get("first_month")).substring(0, 7), String.valueOf(row.get("last_month")).substring(0, 7),
                json(row.get("trend_json")), (String) row.get("ai_explanation"), json(row.get("org_rows_json")), evidences,
                json(row.get("track_json")), row.get("run_id") == null ? null : ((Number) row.get("run_id")).longValue(), (String) row.get("explanation_model"),
                decisions((String) row.get("group_key"), (String) row.get("window_key")));
    }

    /** 조직·요청의 월간 시트 행에 붙일 AI 표시. 행은 reviewItemId 로 찾는다(이름 매칭 금지). */
    public List<Mark> marks(AuthenticatedUser user, long organizationId, Long requestId) {
        user.requireRole(UserRole.PLANNER);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT e.review_item_id, s.id AS signal_id, s.signal_type, s.months_count, e.quote, e.question_draft, e.gap_note, "
                        + "(SELECT c.name FROM explanation_classification ec JOIN explanation_category c ON c.id = ec.category_id WHERE ec.review_explanation_id = e.explanation_id) AS category, "
                        + "(SELECT count(DISTINCT e2.signal_id) FROM insight_signal_evidence e2 JOIN insight_signal s2 ON s2.id = e2.signal_id "
                        + "  WHERE s2.run_id = s.run_id AND s2.window_key = 'track' AND e2.organization_id = e.organization_id) AS org_signals "
                        + "FROM insight_signal_evidence e JOIN insight_signal s ON s.id = e.signal_id AND s.superseded_by IS NULL "
                        + "JOIN review_item ri ON ri.id = e.review_item_id JOIN submission sub ON sub.id = ri.submission_id "
                        + "WHERE e.organization_id = ? AND s.window_key = 'track' AND s.run_id = " + CURRENT_RUN + NOT_EXCLUDED + " AND (?::bigint IS NULL OR sub.request_id = ?) "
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
            marks.add(new Mark(itemId, chip((String) first.get("category")),
                    new Card("지난 소명과 비교했어요", quotes, "소명 요청을 보내면 이 내용이 질문 초안으로 자동으로 들어가요.", new SignalLink(signalId, (int) list.stream().map(r -> ((Number) r.get("signal_id")).longValue()).distinct().count())),
                    draft, note == null ? null : new GapNote(note, orgSignals, signalId)));
        });
        return marks;
    }

    /** 월간 행의 AI 칩: 사람이 실제로 분류한 이연 효과·일시적 효과만. 그 밖(미분류 포함)은 칩 없이 카드·Gap 안내만 쓴다. */
    private static Chip chip(String category) {
        if ("이연 효과".equals(category)) return new Chip("DEFERRAL", "이연 효과");
        if ("일시적 효과".equals(category)) return new Chip("TEMPORARY", "일시적 효과");
        return null;
    }

    private SignalCard card(Map<String, Object> row) {
        long id = ((Number) row.get("id")).longValue();
        // 근거 소명에 사람이 붙인 분류(4종, 사람이 고른 '기타' 포함)만 강조한다. 미분류는 '기타'로 만들지 않는다. 상위 합계 유형은 뺀다.
        List<String> tags = jdbc.queryForList(
                "SELECT DISTINCT c.name FROM insight_signal_evidence e "
                        + "JOIN explanation_classification ec ON ec.review_explanation_id = e.explanation_id "
                        + "JOIN explanation_category c ON c.id = ec.category_id "
                        + "WHERE e.signal_id = ? AND NOT EXISTS "
                        + "(SELECT 1 FROM explanation_category ch WHERE ch.table_version = c.table_version AND ch.parent_code = c.code) ORDER BY c.name",
                String.class, id);
        Object impact = row.get("impact_won");
        return new SignalCard(id, (String) row.get("signal_type"), (String) row.get("status"), (String) row.get("title"), tags,
                (String) row.get("org_summary"), impact == null ? null : new Impact((String) row.get("impact_kind"), impact.toString()),
                ((Number) row.get("months_count")).intValue(), row.get("dec_action") == null ? null
                : new Decision((String) row.get("dec_action"), (String) row.get("dec_memo"), (String) row.get("dec_by"), String.valueOf(row.get("dec_at"))),
                (String) row.get("custom_title"));
    }

    /** 목적: 한 추적 건의 담당자 결정 이력을 최신순으로 읽는다. 재개 후에도 이전 결정이 남아 있다.
     * Args: trackKey 추적 식별자, windowKey 신호 구분. Returns: 결정 목록(추적 신호가 아니면 빈 목록). Raises: JDBC 오류. Side Effects: 읽기만. */
    private List<Decision> decisions(String trackKey, String windowKey) {
        if (!"track".equals(windowKey)) return List.of();
        return jdbc.queryForList("SELECT d.action, d.memo, u.name, d.decided_at FROM insight_track_decision d JOIN app_user u ON u.id = d.decided_by "
                + "WHERE d.track_key = ? ORDER BY d.id DESC", trackKey).stream()
                .map(r -> new Decision((String) r.get("action"), (String) r.get("memo"), (String) r.get("name"), String.valueOf(r.get("decided_at")))).toList();
    }

    private JsonNode json(Object value) {
        try {
            return value == null ? null : mapper.readTree(value.toString());
        } catch (Exception e) {
            return null;
        }
    }
}
