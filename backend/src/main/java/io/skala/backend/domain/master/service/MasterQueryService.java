package io.skala.backend.domain.master.service;

import io.skala.backend.domain.master.dto.MasterResponse;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.io.IOException;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** ARCH-04 월별 master 목록, ARCH-05 master 엑셀. 경영기획팀 전용. */
@Service
@RequiredArgsConstructor
public class MasterQueryService {

    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    private final JdbcTemplate jdbc;
    private final Clock clock;

    /** 연도의 월간 요청마다 최신 master. year가 없으면 올해(KST). */
    @Transactional(readOnly = true)
    public MasterResponse.ListResponse list(AuthenticatedUser actor, Integer year) {
        return list(actor, year, null);
    }

    /** 월 지정 시 해당 월의 모든 master를 최신 순으로 반환한다. 미지정 시 기존 월별 최신 목록 유지. */
    @Transactional(readOnly = true)
    public MasterResponse.ListResponse list(AuthenticatedUser actor, Integer year, Integer month) {
        actor.requireAnyRole(UserRole.PLANNER, UserRole.EXECUTIVE);
        int target = year != null ? year : LocalDate.now(clock.withZone(KST)).getYear();
        if (target < 2000 || target > 9999 || (month != null && (month < 1 || month > 12))) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST);
        }
        List<MasterResponse> items = jdbc.query("""
                SELECT r.month, m.id, m.seq, m.created_at
                  FROM submission_request r
                  JOIN annual_plan p ON p.id = r.annual_plan_id
                  LEFT JOIN LATERAL (SELECT mv.id, mv.seq, mv.created_at FROM master_version mv
                                      WHERE mv.request_id = r.id ORDER BY mv.seq DESC %s) m ON true
                 WHERE p.year = ? AND r.type = 'MONTHLY_ACTUAL' %s
                 ORDER BY r.month DESC, m.seq DESC, m.id DESC""".formatted(month == null ? "LIMIT 1" : "", month == null ? "" : "AND r.month = " + month), (rs, i) -> {
            int resultMonth = rs.getInt("month");
            Long id = (Long) rs.getObject("id");
            if (id == null) {
                return new MasterResponse(null, target, resultMonth, null, MasterLabels.monthly(resultMonth, 1), "WAITING", null);
            }
            int seq = rs.getInt("seq");
            return new MasterResponse(String.valueOf(id), target, resultMonth, seq, MasterLabels.monthly(resultMonth, seq), "CONFIRMED",
                    rs.getObject("created_at", OffsetDateTime.class).withOffsetSameInstant(ZoneOffset.UTC));
        }, target);
        return new MasterResponse.ListResponse(items);
    }

    /** 다운로드 파일 이름. 없는 master면 404 */
    @Transactional(readOnly = true)
    public String filename(AuthenticatedUser actor, Long masterId) {
        actor.requireRole(UserRole.PLANNER);
        return jdbc.query("""
                SELECT p.year, r.month, m.seq FROM master_version m
                  JOIN submission_request r ON r.id = m.request_id
                  JOIN annual_plan p ON p.id = r.annual_plan_id
                 WHERE m.id = ?""", (rs, i) -> "%d년 %d월 %s.xlsx".formatted(rs.getInt("year"), rs.getInt("month"),
                        MasterLabels.monthly(rs.getInt("month"), rs.getInt("seq"))), masterId)
                .stream().findFirst().orElseThrow(() -> new BusinessException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    /**
     * master 엑셀: 경영계획 양식을 참고한 답안지·매출·OpEx(천원), 손익 원문(원), 출처(조직별 승인본).
     * 금액은 원 단위 그대로, 값이 없는 칸은 만들지 않는다. 양식의 전년 실적 등 요청 연도가 아닌 참고값은 넣지 않는다.
     */
    @Transactional(readOnly = true)
    public void writeExcel(Long masterId, OutputStream out) throws IOException {
        try (SXSSFWorkbook workbook = new SXSSFWorkbook(200)) {
            Sheet values = workbook.createSheet("손익");
            header(values, "조직 코드", "조직명", "보고 항목 코드", "보고 항목", "시나리오", "연도", "월", "금액");
            int[] row = {1};
            jdbc.query("""
                    SELECT o.code AS org_code, o.name AS org_name, ri.code AS item_code, ri.name AS item_name,
                           v.scenario, v.year, v.month, sum(v.amount) AS amount
                      FROM master_source ms
                      JOIN master_version m ON m.id = ms.master_id
                      JOIN submission_request r ON r.id = m.request_id
                      JOIN annual_plan p ON p.id = r.annual_plan_id
                      JOIN organization o ON o.id = ms.organization_id
                      JOIN financial_line l ON l.submission_id = ms.submission_id
                      JOIN report_item ri ON ri.id = l.report_item_id
                      JOIN financial_value v ON v.line_id = l.id
                     WHERE ms.master_id = ? AND v.year = p.year AND NOT EXISTS (SELECT 1 FROM review_item approval_item
 WHERE approval_item.submission_id=l.submission_id AND approval_item.report_item_id=l.report_item_id
 AND approval_item.year=v.year AND approval_item.month=v.month AND approval_item.scenario=v.scenario
 AND approval_item.scenario<>'PLAN' AND approval_item.active=true AND approval_item.reflected_at IS NULL)
                     GROUP BY o.code, o.name, ri.code, ri.name, ri.display_order, v.scenario, v.year, v.month
                     ORDER BY o.code, ri.display_order, ri.code, v.scenario, v.year, v.month""", rs -> {
                Row r = values.createRow(row[0]++);
                r.createCell(0).setCellValue(rs.getString("org_code"));
                r.createCell(1).setCellValue(rs.getString("org_name"));
                r.createCell(2).setCellValue(rs.getString("item_code"));
                r.createCell(3).setCellValue(rs.getString("item_name"));
                r.createCell(4).setCellValue(rs.getString("scenario"));
                r.createCell(5).setCellValue(rs.getInt("year"));
                r.createCell(6).setCellValue(rs.getInt("month"));
                writeAmount(r, 7, rs.getBigDecimal("amount"));
            }, masterId);

            Sheet sources = workbook.createSheet("출처");
            header(sources, "조직 코드", "조직명", "제출본 ID", "회차", "승인 회차", "파일명", "승인 시각(KST)");
            int[] sourceRow = {1};
            jdbc.query("""
                    SELECT o.code, o.name, s.id, s.seq, s.approved_seq, s.original_filename, s.reviewed_at
                      FROM master_source ms
                      JOIN organization o ON o.id = ms.organization_id
                      JOIN submission s ON s.id = ms.submission_id
                     WHERE ms.master_id = ?
                     ORDER BY o.code""", rs -> {
                Row r = sources.createRow(sourceRow[0]++);
                r.createCell(0).setCellValue(rs.getString("code"));
                r.createCell(1).setCellValue(rs.getString("name"));
                r.createCell(2).setCellValue(rs.getLong("id"));
                r.createCell(3).setCellValue(rs.getInt("seq"));
                r.createCell(4).setCellValue(rs.getInt("approved_seq"));
                r.createCell(5).setCellValue(rs.getString("original_filename"));
                OffsetDateTime reviewedAt = rs.getObject("reviewed_at", OffsetDateTime.class);
                r.createCell(6).setCellValue(reviewedAt == null ? "" : reviewedAt.atZoneSameInstant(KST).toLocalDateTime().toString());
            }, masterId);
            MasterExcelTemplate.append(workbook, jdbc, masterId, false);
            workbook.write(out);
        }
    }

    /**
     * 엑셀 숫자 칸은 double(유효숫자 15자리)이라, 원 단위 정수로 15자리 이하면 숫자로 쓰고
     * 소수가 있거나 더 긴 금액은 값이 바뀌지 않도록 문자열로 쓴다.
     */
    static void writeAmount(Row row, int column, BigDecimal amount) {
        BigDecimal value = amount.stripTrailingZeros();
        if (value.scale() <= 0 && value.precision() - value.scale() <= 15) {
            row.createCell(column).setCellValue(value.doubleValue());
        } else {
            row.createCell(column).setCellValue(value.toPlainString());
        }
    }

    private static void header(Sheet sheet, String... names) {
        Row row = sheet.createRow(0);
        for (int i = 0; i < names.length; i++) {
            row.createCell(i).setCellValue(names[i]);
        }
    }
}
