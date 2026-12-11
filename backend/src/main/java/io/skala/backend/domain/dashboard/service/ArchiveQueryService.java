package io.skala.backend.domain.dashboard.service;

import io.skala.backend.domain.dashboard.dto.ChangeHistoryResponse;
import io.skala.backend.domain.dashboard.dto.ExplanationSearchResponse;
import io.skala.backend.domain.dashboard.dto.OrganizationVersionsResponse;
import io.skala.backend.domain.dashboard.dto.OrganizationVersionsResponse.FileRef;
import io.skala.backend.domain.dashboard.dto.OrganizationVersionsResponse.History;
import io.skala.backend.domain.dashboard.dto.OrganizationVersionsResponse.MonthFinal;
import io.skala.backend.domain.dashboard.dto.OrganizationVersionsResponse.OrganizationRef;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** ARCH-02 조직별 월별 버전·이력, ARCH-03 변경 이력. 경영기획팀 전용, 조회만 한다. */
@Service
@RequiredArgsConstructor
public class ArchiveQueryService {

    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    private final JdbcTemplate jdbc;
    private final Clock clock;

    @Transactional(readOnly = true)
    public OrganizationVersionsResponse versions(AuthenticatedUser actor, Long organizationId, Integer year, Integer month) {
        actor.requireRole(UserRole.PLANNER);
        if (month != null && (month < 1 || month > 12)) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "month는 1~12입니다.");
        }
        OrganizationRef organization = jdbc.query("SELECT id, code, name FROM organization WHERE id = ?",
                        (rs, i) -> new OrganizationRef(String.valueOf(rs.getLong("id")), rs.getString("code"), rs.getString("name")),
                        organizationId).stream().findFirst()
                .orElseThrow(() -> new BusinessException(ErrorCode.RESOURCE_NOT_FOUND));
        int y = year != null ? year : LocalDate.now(clock.withZone(KST)).getYear();

        List<MonthFinal> months = jdbc.query("""
                SELECT r.month,
                       (SELECT max(s.approved_seq) FROM submission s
                         WHERE s.request_id = r.id AND s.organization_id = ? AND s.status = 'APPROVED') AS approved_seq
                  FROM submission_request r JOIN annual_plan p ON p.id = r.annual_plan_id
                 WHERE p.year = ? AND r.type = 'MONTHLY_ACTUAL'
                 ORDER BY r.month""", (rs, i) -> {
            int m = rs.getInt("month");
            Integer approvedSeq = (Integer) rs.getObject("approved_seq");
            return new MonthFinal(m, approvedSeq == null ? null : "ver%d.%02d".formatted(m, approvedSeq));
        }, organizationId, y);

        List<History> history = month == null ? List.of() : jdbc.query("""
                SELECT s.id, s.approved_seq, s.status, s.original_filename,
                       greatest(s.submitted_at, coalesce(s.reviewed_at, s.submitted_at)) AS last_modified_at
                  FROM submission s
                  JOIN submission_request r ON r.id = s.request_id
                  JOIN annual_plan p ON p.id = r.annual_plan_id
                 WHERE s.organization_id = ? AND p.year = ? AND r.type = 'MONTHLY_ACTUAL' AND r.month = ?
                   AND s.status = 'APPROVED'
                 ORDER BY s.approved_seq DESC""", (rs, i) -> new History(String.valueOf(rs.getLong("id")),
                "%d-%02d-%02d".formatted(y, month, rs.getInt("approved_seq")), rs.getString("status"),
                rs.getObject("last_modified_at", OffsetDateTime.class).withOffsetSameInstant(ZoneOffset.UTC),
                new FileRef(rs.getString("original_filename"), "/api/v1/submissions/" + rs.getLong("id") + "/file")),
                organizationId, y, month);
        return new OrganizationVersionsResponse(organization, months, history);
    }

    @Transactional(readOnly = true)
    public ChangeHistoryResponse changeHistory(AuthenticatedUser actor, Long submissionId) {
        actor.requireRole(UserRole.PLANNER);
        if (jdbc.queryForObject("SELECT count(*) FROM submission WHERE id = ?", Long.class, submissionId) == 0) {
            throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        List<Row> rows = jdbc.query("""
                SELECT e.id AS explanation_id, e.round, e.answer, e.answered_at, s.submitted_at, rpt.code, rpt.name, ri.month, ri.scenario
                  FROM review_explanation e
                  JOIN review_item ri ON ri.id = e.review_item_id
                  JOIN report_item rpt ON rpt.id = ri.report_item_id
                  JOIN submission s ON s.id = ri.submission_id
                 WHERE ri.submission_id = ? AND e.answer IS NOT NULL
                 ORDER BY e.round > 1, e.answered_at, rpt.display_order, rpt.code, ri.month, ri.scenario""",
                (rs, i) -> new Row(rs.getLong("explanation_id"), rs.getInt("round"), rs.getString("answer"),
                        rs.getObject("answered_at", OffsetDateTime.class), rs.getObject("submitted_at", OffsetDateTime.class),
                        rs.getString("code"), rs.getString("name"), rs.getInt("month"), rs.getString("scenario")),
                submissionId);

        // 1회차는 제출 한 묶음, 재소명은 답한 날짜(KST)별 묶음
        Map<String, List<Row>> groups = new LinkedHashMap<>();
        for (Row row : rows) {
            String key = row.round() == 1 ? "EXPLAINED"
                    : "RE_EXPLAINED:" + row.answeredAt().atZoneSameInstant(KST).toLocalDate();
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(row);
        }
        List<ChangeHistoryResponse.DateGroup> dates = groups.entrySet().stream().map(entry -> {
            List<Row> group = entry.getValue();
            boolean first = entry.getKey().equals("EXPLAINED");
            OffsetDateTime changedAt = first && group.getFirst().submittedAt() != null ? group.getFirst().submittedAt()
                    : group.stream().map(Row::answeredAt).filter(java.util.Objects::nonNull).max(OffsetDateTime::compareTo).orElse(null);
            List<ChangeHistoryResponse.Item> items = new ArrayList<>();
            for (Row row : group) {
                items.add(new ChangeHistoryResponse.Item(items.size() + 1, row.code(), row.name(), row.month(), row.scenario(),
                        row.answer(), row.explanationId(), row.round()));
            }
            return new ChangeHistoryResponse.DateGroup(changedAt == null ? null : changedAt.withOffsetSameInstant(ZoneOffset.UTC),
                    first ? "EXPLAINED" : "RE_EXPLAINED", items);
        }).toList();
        return new ChangeHistoryResponse(dates);
    }

    /** 목적: 승인된 월간 제출본의 소명 원문을 사업부·연도·월·키워드로 읽기 전용 검색한다(셀장고 헬퍼의 소명 위치 찾기).
     * Args: actor 경영기획팀 사용자, organizationId·year·month 선택 범위(month는 제출 월 또는 소명 대상 월), q 공백으로 나눈 키워드(모두 항목명이나 소명에 포함), limit 1~50.
     * Returns: 근거 소명 목록(승인 버전·소명 ID 포함), 걸린 제출 연도 목록, 키워드를 뺀 같은 범위의 항목 이름 목록. Raises: 권한·범위 오류.
     * Side Effects: 읽기만 하며 승인(APPROVED) 제출본의 답변이 있는 소명만 반환한다. */
    @Transactional(readOnly = true)
    public ExplanationSearchResponse searchExplanations(AuthenticatedUser actor, Long organizationId, Integer year, Integer month, String q, int limit) {
        actor.requireRole(UserRole.PLANNER);
        if (limit < 1 || limit > 50 || (month != null && (month < 1 || month > 12)) || (year != null && (year < 2000 || year > 2100))) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "검색 범위를 확인해 주세요.");
        }
        List<String> tokens = q == null ? List.of() : java.util.Arrays.stream(q.strip().split("\\s+")).filter(t -> !t.isEmpty()).distinct().limit(5).toList();
        if (tokens.stream().anyMatch(t -> t.length() > 30)) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "검색어는 30자 이하로 입력해 주세요.");
        }
        ExplanationScope scope = explanationScope(organizationId, year, month);
        StringBuilder where = new StringBuilder(scope.where());
        List<Object> args = new ArrayList<>(scope.args());
        for (String token : tokens) {
            String like = "%" + token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            where.append(" AND (rpt.name ILIKE ? OR e.answer ILIKE ?)");
            args.add(like); args.add(like);
        }
        String from = EXPLANATION_FROM;
        List<Object> listArgs = new ArrayList<>(args);
        listArgs.add(limit + 1);
        List<ExplanationSearchResponse.Hit> hits = jdbc.query("""
                SELECT e.id AS explanation_id, e.round, e.answer, e.answered_at, s.id AS submission_id, s.seq, s.approved_seq,
                       o.id AS organization_id, o.name AS organization_name, p.year, r.month AS submission_month,
                       rpt.code, rpt.name AS item_name, ri.month AS target_month, ri.scenario
                """ + from + where + """

                 ORDER BY p.year DESC, r.month DESC, o.name, rpt.display_order, rpt.code, ri.month, e.round, e.id
                 LIMIT ?""", (rs, i) -> {
            int sm = rs.getInt("submission_month"), py = rs.getInt("year");
            String answer = rs.getString("answer");
            OffsetDateTime answeredAt = rs.getObject("answered_at", OffsetDateTime.class);
            return new ExplanationSearchResponse.Hit(rs.getLong("explanation_id"), String.valueOf(rs.getLong("submission_id")),
                    String.valueOf(rs.getLong("organization_id")), rs.getString("organization_name"), py, sm,
                    "%d-%02d-%02d".formatted(py, sm, rs.getInt("seq")), "ver%d.%02d".formatted(sm, rs.getInt("approved_seq")),
                    rs.getString("code"), rs.getString("item_name"), rs.getInt("target_month"), rs.getString("scenario"), rs.getInt("round"),
                    answeredAt == null ? null : answeredAt.withOffsetSameInstant(ZoneOffset.UTC),
                    answer.length() > 240 ? answer.substring(0, 240) + "…" : answer);
        }, listArgs.toArray());
        boolean truncated = hits.size() > limit;
        List<Integer> years = jdbc.queryForList("SELECT DISTINCT p.year" + from + where + " ORDER BY p.year DESC", Integer.class, args.toArray());
        return new ExplanationSearchResponse(truncated ? hits.subList(0, limit) : hits, years, truncated,
                explanationItemNames(organizationId, year, month));
    }

    /** 승인된 월간 제출본의 답변 있는 소명(헬퍼 검색 대상)을 읽는 FROM 절. */
    private static final String EXPLANATION_FROM = """
              FROM review_explanation e
              JOIN review_item ri ON ri.id = e.review_item_id
              JOIN report_item rpt ON rpt.id = ri.report_item_id
              JOIN submission s ON s.id = ri.submission_id
              JOIN submission_request r ON r.id = s.request_id
              JOIN annual_plan p ON p.id = r.annual_plan_id
              JOIN organization o ON o.id = s.organization_id
            """;

    private record ExplanationScope(String where, List<Object> args) {
    }

    /** 키워드를 빼고 사업부·연도·월(제출 월 또는 소명 대상 월)로만 좁힌 검색 범위. null 조건은 걸지 않는다. */
    private static ExplanationScope explanationScope(Long organizationId, Integer year, Integer month) {
        StringBuilder where = new StringBuilder(" WHERE s.status = 'APPROVED' AND r.type = 'MONTHLY_ACTUAL' AND e.answer IS NOT NULL AND btrim(e.answer) <> ''");
        List<Object> args = new ArrayList<>();
        if (organizationId != null) { where.append(" AND s.organization_id = ?"); args.add(organizationId); }
        if (year != null) { where.append(" AND p.year = ?"); args.add(year); }
        if (month != null) { where.append(" AND (r.month = ? OR ri.month = ?)"); args.add(month); args.add(month); }
        return new ExplanationScope(where.toString(), args);
    }

    /** 목적: 같은 사업부·연도·월 범위에서 승인본 소명이 있는 항목 이름(최대 80개, 표시 순서)을 돌려준다.
     * 키워드 검색이 0건일 때 대체 검색어를 이 안에서만 고르게 하는 근거 목록이다(헬퍼 검색 응답과 질문 해석이 함께 쓴다).
     * Args: organizationId·year·month 범위(null이면 조건 없음). Returns: 항목 이름 목록. Raises: 없음.
     * Side Effects: 읽기만 한다. 권한 확인은 호출부가 한다. */
    public List<String> explanationItemNames(Long organizationId, Integer year, Integer month) {
        ExplanationScope scope = explanationScope(organizationId, year, month);
        return jdbc.queryForList("SELECT rpt.name" + EXPLANATION_FROM + scope.where()
                + " GROUP BY rpt.name ORDER BY min(rpt.display_order), rpt.name LIMIT 80", String.class, scope.args().toArray());
    }

    private record Row(long explanationId, int round, String answer, OffsetDateTime answeredAt, OffsetDateTime submittedAt, String code,
                       String name, int month, String scenario) {
    }
}
