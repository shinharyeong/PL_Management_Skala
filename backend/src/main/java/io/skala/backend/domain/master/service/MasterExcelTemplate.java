package io.skala.backend.domain.master.service;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.springframework.jdbc.core.JdbcTemplate;

/** 첨부 경영계획 양식의 답안지/매출/OpEx 구조를 승인 snapshot으로 채운다. 원본 예시값은 사용하지 않는다. */
final class MasterExcelTemplate {
    private MasterExcelTemplate() {}

    record Entry(long lineId, String orgCode, String orgName, String itemCode, String path,
                 String kind, String category, String accountCode, String accountName,
                 String headquarters, String team, String task, String actualBasis, String costType,
                 String description, String sourceSheet, int sourceRow, String scenario, int month, BigDecimal amount) {}
    private record Key(String organization, String item) {}
    private static final class Values {
        final Entry entry;
        final Map<String, Map<Integer, BigDecimal>> months = new LinkedHashMap<>();
        Values(Entry entry) { this.entry = entry; }
        void add(Entry e) { months.computeIfAbsent(e.scenario(), k -> new LinkedHashMap<>()).merge(e.month(), e.amount(), BigDecimal::add); }
    }

    static void append(Workbook workbook, JdbcTemplate jdbc, long masterId, boolean annual) {
        String source = annual ? "annual_master_source" : "master_source";
        String master = annual ? "annual_master" : "master_version";
        int year = jdbc.queryForObject("SELECT p.year FROM " + master + " m JOIN submission_request r ON r.id=m.request_id JOIN annual_plan p ON p.id=r.annual_plan_id WHERE m.id=?", Integer.class, masterId);
        // Only the immutable master_source snapshot; never the latest upload or live organization selection.
        List<Entry> entries = jdbc.query("""
                WITH RECURSIVE paths AS (
                  SELECT id, name::text AS path FROM report_item WHERE parent_id IS NULL
                  UNION ALL SELECT i.id, p.path || ' › ' || i.name FROM report_item i JOIN paths p ON p.id=i.parent_id
                )
                SELECT l.id, o.code AS org_code, o.name AS org_name, ri.code AS item_code,
                       coalesce(paths.path, ri.name) AS path, ri.kind, l.management_category,
                       ai.source_code, ai.source_name, l.headquarters_code, l.team_code, l.task_code,
                       l.actual_basis, l.cost_type, l.description, l.source_sheet, l.source_row,
                       v.scenario, v.month, v.amount
                  FROM %s ms JOIN %s m ON m.id=ms.master_id
                  JOIN submission_request r ON r.id=m.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
                  JOIN organization o ON o.id=ms.organization_id
                  JOIN financial_line l ON l.submission_id=ms.submission_id
                  JOIN report_item ri ON ri.id=l.report_item_id
                  LEFT JOIN paths ON paths.id=ri.id LEFT JOIN account_item ai ON ai.id=l.account_item_id
                  JOIN financial_value v ON v.line_id=l.id
                 WHERE ms.master_id=? AND v.year=p.year %s AND NOT EXISTS (SELECT 1 FROM review_item approval_item
 WHERE approval_item.submission_id=l.submission_id AND approval_item.report_item_id=l.report_item_id
 AND approval_item.year=v.year AND approval_item.month=v.month AND approval_item.scenario=v.scenario
 AND approval_item.scenario<>'PLAN' AND approval_item.active=true AND approval_item.reflected_at IS NULL)
                 ORDER BY o.code, ri.display_order, ri.code, l.source_sheet, l.source_row, l.id, v.scenario, v.month
                """.formatted(source, master, annual ? "AND v.scenario='PLAN'" : ""),
                (rs, i) -> new Entry(rs.getLong("id"), rs.getString("org_code"), rs.getString("org_name"),
                        rs.getString("item_code"), rs.getString("path"), rs.getString("kind"), rs.getString("management_category"),
                        rs.getString("source_code"), rs.getString("source_name"), rs.getString("headquarters_code"),
                        rs.getString("team_code"), rs.getString("task_code"), rs.getString("actual_basis"), rs.getString("cost_type"),
                        rs.getString("description"), rs.getString("source_sheet"), rs.getInt("source_row"),
                        rs.getString("scenario"), rs.getInt("month"), rs.getBigDecimal("amount")), masterId);
        render(workbook, year, annual, entries);
    }

    static void render(Workbook wb, int year, boolean annual, List<Entry> entries) {
        Styles styles = new Styles(wb);
        List<String> scenarios = annual ? List.of("PLAN") : List.of("PLAN", "ACTUAL", "ESTIMATE");
        Map<Key, Values> summary = new LinkedHashMap<>();
        Map<Long, Values> revenue = new LinkedHashMap<>(), costs = new LinkedHashMap<>();
        for (Entry e : entries) {
            summary.computeIfAbsent(new Key("ALL", e.itemCode()), k -> new Values(e)).add(e);
            if (e.kind().equals("REVENUE")) revenue.computeIfAbsent(e.lineId(), k -> new Values(e)).add(e);
            if (e.kind().equals("COST")) costs.computeIfAbsent(e.lineId(), k -> new Values(e)).add(e);
        }
        sheet(wb, styles, "답안지_IFRS15後", year, scenarios, summary.values(), 0);
        sheet(wb, styles, "매출_세부_IFRS15後", year, scenarios, revenue.values(), 1);
        sheet(wb, styles, "OpEx_세부_IFRS15後", year, scenarios, costs.values(), 2);
        wb.setSheetOrder("답안지_IFRS15後", 0);
        wb.setSheetOrder("매출_세부_IFRS15後", 1);
        wb.setSheetOrder("OpEx_세부_IFRS15後", 2);
        wb.setActiveSheet(0);
    }

    private static void sheet(Workbook wb, Styles styles, String name, int year, List<String> scenarios,
                              Iterable<Values> values, int type) {
        String[] labels = switch (type) {
            case 1 -> new String[]{"조직 코드", "조직명", "보고 항목 경로", "관리분류", "계정 코드", "계정명", "거래내역 및 산출근거", "원본 시트", "원본 행"};
            case 2 -> new String[]{"조직 코드", "조직명", "보고 항목 경로", "본부 코드", "팀 코드", "실행과제 코드", "예산 코드", "예산명칭", "실적집계기준", "비용구분", "거래내역 및 산출근거", "원본 시트", "원본 행"};
            default -> new String[]{"조직 코드", "조직명", "보고 항목 코드", "보고 항목 경로"};
        };
        Sheet s = wb.createSheet(name);
        int last = labels.length + scenarios.size() * 13 - 1;
        Row title = s.createRow(0); title.setHeightInPoints(30);
        text(title, 0, "▣ " + year + "년 " + name.replace("_IFRS15後", "") + " (단위: 천원, IFRS후)", styles.title);
        s.addMergedRegion(new CellRangeAddress(0, 0, 0, Math.min(last, 10)));
        Row note = s.createRow(1); note.setHeightInPoints(28);
        text(note, 0, "승인 master 기준 · 합계는 값이 있는 월만 합산 · 빈칸은 데이터 없음 · 원 단위 원문은 손익 시트 참조", styles.note);
        s.addMergedRegion(new CellRangeAddress(1, 1, 0, Math.min(last, 16)));
        Row groups = s.createRow(3), months = s.createRow(4);
        groups.setHeightInPoints(26); months.setHeightInPoints(25);
        for (int c = 0; c < labels.length; c++) {
            text(groups, c, "", styles.header);
            text(months, c, labels[c], styles.header);
            s.setColumnWidth(c, (labels[c].contains("산출근거") ? 48 : labels[c].contains("경로") ? 42 : c == 1 ? 23 : 18) * 256);
        }
        for (int b = 0; b < scenarios.size(); b++) {
            String label = switch (scenarios.get(b)) { case "PLAN" -> "계획"; case "ACTUAL" -> "실적"; default -> "추정"; };
            int start = labels.length + b * 13;
            for (int c = start; c < start + 13; c++) {
                text(groups, c, c == start ? year + "년 " + label : "", styles.group);
                text(months, c, c == start ? "합계" : (c - start) + "월", c == start ? styles.totalHeader : styles.header);
                s.setColumnWidth(c, 16 * 256);
            }
            s.addMergedRegion(new CellRangeAddress(3, 3, start, start + 12));
        }
        int index = 5;
        for (Values v : values) {
            Entry e = v.entry;
            Row row = s.createRow(index++);
            int textLines = e.description() == null ? 1 : e.description().lines().mapToInt(line -> Math.max(1, (line.length() + 31) / 32)).sum();
            row.setHeightInPoints(type == 0 ? 36 : Math.min(409, Math.max(60, textLines * 14)));
            String[] metadata = switch (type) {
                case 1 -> new String[]{e.orgCode(), e.orgName(), e.path(), e.category(), e.accountCode(), e.accountName(), e.description(), e.sourceSheet(), "" + e.sourceRow()};
                case 2 -> new String[]{e.orgCode(), e.orgName(), e.path(), e.headquarters(), e.team(), e.task(), e.accountCode(), e.accountName(), e.actualBasis(), e.costType(), e.description(), e.sourceSheet(), "" + e.sourceRow()};
                default -> new String[]{"ALL", "전사", e.itemCode(), e.path()};
            };
            for (int c = 0; c < metadata.length; c++) text(row, c, metadata[c], styles.body);
            for (int b = 0; b < scenarios.size(); b++) {
                Map<Integer, BigDecimal> data = v.months.getOrDefault(scenarios.get(b), Map.of());
                int start = labels.length + b * 13;
                for (int m = 0; m <= 12; m++) {
                    Cell cell = row.createCell(start + m); cell.setCellStyle(m == 0 ? styles.total : styles.amount);
                    BigDecimal won = m == 0 ? data.isEmpty() ? null : data.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add) : data.get(m);
                    if (won != null) {
                        BigDecimal thousand = won.movePointLeft(3).stripTrailingZeros();
                        if (thousand.precision() <= 15) cell.setCellValue(thousand.doubleValue());
                        else cell.setCellValue(thousand.toPlainString()); // Excel's 15 digit limit: retain exact amount.
                    }
                }
            }
        }
        s.setColumnHidden(0, true); // 조직명 중심으로 표시; 식별 코드는 원문 그대로 보존.
        if (type == 0) s.setColumnHidden(2, true);
        s.createFreezePane(type == 0 ? 4 : 3, 5);
        s.setAutoFilter(new CellRangeAddress(4, Math.max(4, index - 1), 0, last));
        s.setDisplayGridlines(false);
        s.setFitToPage(true);
        s.getPrintSetup().setLandscape(true); s.getPrintSetup().setPaperSize(PrintSetup.A3_PAPERSIZE);
        s.getPrintSetup().setFitWidth((short) 1); s.getPrintSetup().setFitHeight((short) 0);
        s.setRepeatingRows(new CellRangeAddress(0, 4, -1, -1));
    }

    private static void text(Row row, int c, String value, CellStyle style) {
        Cell cell = row.createCell(c); cell.setCellValue(value == null ? "" : value); cell.setCellStyle(style);
    }

    private static final class Styles {
        final CellStyle title, note, header, group, totalHeader, body, amount, total;
        Styles(Workbook wb) {
            title = style(wb, true, 15, IndexedColors.WHITE, IndexedColors.DARK_BLUE);
            note = style(wb, false, 10, IndexedColors.GREY_50_PERCENT, IndexedColors.WHITE);
            header = style(wb, true, 10, IndexedColors.BLACK, IndexedColors.LIGHT_CORNFLOWER_BLUE);
            header.setAlignment(HorizontalAlignment.CENTER);
            group = wb.createCellStyle(); group.cloneStyleFrom(header); group.setAlignment(HorizontalAlignment.LEFT);
            totalHeader = style(wb, true, 10, IndexedColors.BLACK, IndexedColors.LIGHT_YELLOW);
            totalHeader.setAlignment(HorizontalAlignment.CENTER);
            body = style(wb, false, 10, IndexedColors.BLACK, IndexedColors.WHITE);
            amount = style(wb, false, 10, IndexedColors.BLACK, IndexedColors.WHITE);
            amount.setAlignment(HorizontalAlignment.RIGHT);
            amount.setDataFormat(wb.createDataFormat().getFormat("#,##0.#########;[Red](#,##0.#########);\"-\""));
            total = wb.createCellStyle(); total.cloneStyleFrom(amount);
            total.setFillForegroundColor(IndexedColors.LIGHT_YELLOW.getIndex());
        }
        private CellStyle style(Workbook wb, boolean bold, int size, IndexedColors color, IndexedColors background) {
            Font font = wb.createFont(); font.setFontName("맑은 고딕"); font.setBold(bold); font.setFontHeightInPoints((short) size); font.setColor(color.getIndex());
            CellStyle s = wb.createCellStyle(); s.setFont(font); s.setFillForegroundColor(background.getIndex());
            s.setFillPattern(FillPatternType.SOLID_FOREGROUND); s.setVerticalAlignment(VerticalAlignment.CENTER); s.setWrapText(true);
            s.setBorderBottom(BorderStyle.THIN); s.setBottomBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
            return s;
        }
    }
}
