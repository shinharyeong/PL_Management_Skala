package io.skala.backend.domain.report.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.skala.backend.domain.report.dto.ExportRequest;
import io.skala.backend.domain.report.dto.TemplateResponse;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Service;

/**
 * RPT-16 XLSX 내보내기(FR-RPT-009). 결과는 저장하지 않는다.
 * 서버가 검증한 조회 결과 또는 저장된 틀과 기준 월로 report-ai가 조회한 결과를 원 단위 값 그대로 넣는다.
 * 원 금액은 15자리 이하 정수만 숫자로 기록하고 소수·큰 정수는 정밀 원문 문자열을 보존한다.
 * won이 없으면 기존 화면 글자를 사용하며 PNG·PDF는 화면(브라우저)에서 만든다.
 */
@Service
@RequiredArgsConstructor
public class ReportExportService {

    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final int MAX_CELL_TEXT = 32_767;          // Excel 셀 글자 상한
    private static final Pattern SCALED_WON_UNIT = Pattern.compile(
            "(?<![가-힣A-Za-z0-9])(?:조\\s*원|억\\s*원|천만\\s*원|백만\\s*원|만\\s*원|천\\s*원)(?![가-힣A-Za-z0-9])");
    private static final Pattern BLOCK_PERIOD = Pattern.compile("[0-9]{4}\\.(?:0[1-9]|1[0-2])");

    private final ReportTemplateService templates;
    private final ReportMetricService metrics;
    private final ReportAiClient reportAi;
    private final Clock clock;

    public record Export(String filename, byte[] content) {
    }

    /** 목적: 기존 보고서 조회를 채워 XLSX를 반환한다. Args: user 기획자, request 저장 틀·기간.
     * Returns: 메모리 XLSX. Raises: 권한/자료/외부 조회 오류.
     * Side Effects: DB 읽기·기존 AI 데이터 API 호출만, 파일·업무 저장 없음. */
    public Export export(AuthenticatedUser user, ExportRequest request) {
        TemplateResponse template = templates.get(user, parseId(request.templateId()), request.version());
        List<JsonNode> blocks = selectedBlocks(template,request);
        int year = request.period().year();
        int month = request.period().month();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("base", Map.of("year", year, "month", month));
        body.put("blocks", metrics.resolveMetrics(blocks));
        JsonNode filled = reportAi.post("/v1/data", body, user.id());
        return render(template,request,blocks,filled);
    }

    /** 목적: 서버가 검증한 성공 관찰을 다시 조회하지 않고 같은 XLSX 렌더러에 전달한다.
     * Args: user 기획자, request 실제 조회된 저장 틀 버전·블록·기간, filled 서버의 성공 데이터 관찰.
     * Returns: 미리보기와 같은 채운 값의 메모리 XLSX.
     * Raises: 권한/틀/입력 불일치 또는 렌더링 오류.
     * Side Effects: 저장 틀 DB 읽기와 메모리 렌더링만. 공개 HTTP 입력으로 filled를 받지 않는다. */
    public Export exportFilled(AuthenticatedUser user, ExportRequest request, JsonNode filled) {
        TemplateResponse template = templates.get(user,parseId(request.templateId()),request.version());
        List<JsonNode> blocks = selectedBlocks(template,request);
        if (filled == null || !filled.path("blocks").isArray() || filled.path("blocks").size()!=blocks.size())
            throw new BusinessException(ErrorCode.INVALID_REQUEST,"채운 보고서 블록이 자료 틀과 다릅니다.");
        for (int i=0;i<blocks.size();i++) {
            if (!blocks.get(i).path("id").equals(filled.path("blocks").get(i).path("id")))
                throw new BusinessException(ErrorCode.INVALID_REQUEST,"채운 보고서의 블록 순서가 다릅니다.");
        }
        return render(template,request,blocks,filled);
    }

    /** 목적: 요청 블록을 순서대로 선택하고 기준 월이 달라진 경우 저장한 소명 선택을 제거한다.
     * Args: template 저장 틀, request 블록과 기준 월 선택.
     * Returns: 실제 조회 블록 목록. Raises: 미존재 404. Side Effects: 없음. 저장한 틀과 구버전 소명 선택은 변경하지 않는다. */
    private List<JsonNode> selectedBlocks(TemplateResponse template, ExportRequest request) {
        JsonNode selection = template.definition().path("explanationSelection");
        boolean differentPeriod = selection.path("year").isIntegralNumber() && selection.path("month").isIntegralNumber()
                && (selection.path("year").asInt() != request.period().year()
                    || selection.path("month").asInt() != request.period().month());
        List<JsonNode> blocks = new ArrayList<>();
        for (JsonNode block : template.definition().path("blocks")) {
            if (request.blockId() != null && !request.blockId().equals(block.path("id").asText())) {
                continue;
            }
            if (differentPeriod && block instanceof ObjectNode object && object.has("explanations")) {
                ObjectNode current = object.deepCopy();
                current.remove("explanations");
                block = current;
            }
            blocks.add(block);
        }
        if (blocks.isEmpty()) {
            throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "내보낼 블록이 없습니다.");
        }
        return blocks;
    }

    /** 목적: 기존 보고서 값·서식 규칙으로 workbook을 메모리에 만든다.
     * Args: template 저장 틀, request 기간, blocks 선택 블록, filled 검증된 채운 값.
     * Returns: 파일명·XLSX 바이트. Raises: UncheckedIOException 생성 오류.
     * Side Effects: 메모리만 사용하고 파일 저장·업무 변경 없음. */
    private Export render(TemplateResponse template, ExportRequest request, List<JsonNode> blocks, JsonNode filled) {
        int year = request.period().year();
        int month = request.period().month();
        Map<String, JsonNode> byId = new LinkedHashMap<>();
        filled.path("blocks").forEach(b -> byId.put(b.path("id").asText(), b));
        String status = filled.path("dataStatus").asText("NONE");
        try (XSSFWorkbook wb = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Styles st = new Styles(wb);
            Sheet sheet = wb.createSheet("보고서");
            int r = 0;
            r = text(sheet, r, template.name() + " · " + year + "년 " + month + "월" + ("PROVISIONAL".equals(status) ? " (잠정)" : ""), st.title);
            r = text(sheet, r, "금액은 원 단위 값입니다(화면 표시는 억원 등으로 반올림). 계산할 수 없는 칸은 '데이터 없음'.", st.note) + 1;
            for (JsonNode block : blocks) {
                r = block(sheet, r, block, byId.get(block.path("id").asText()), st) + 1;
            }
            sheet.setColumnWidth(0, 30 * 256);
            for (int c = 1; c < 12; c++) {
                sheet.setColumnWidth(c, 16 * 256);
            }
            Sheet info = wb.createSheet("정보");
            int i = 0;
            for (String[] kv : new String[][] {{"자료 틀", template.name()}, {"틀 버전", String.valueOf(template.version())},
                    {"기준 월", year + "-" + String.format("%02d", month)}, {"데이터 상태", status},
                    {"만든 시각(KST)", clock.instant().atZone(KST).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))}}) {
                Row row = info.createRow(i++);
                row.createCell(0).setCellValue(kv[0]);
                row.createCell(1).setCellValue(kv[1]);
            }
            writeSourceMetadata(info, i, filled);
            info.setColumnWidth(0, 18 * 256);
            info.setColumnWidth(1, 40 * 256);
            wb.write(out);
            String name = template.name().replaceAll("[\\\\/:*?\"<>|]", "_");
            return new Export(name + "_" + year + "-" + String.format("%02d", month) + ".xlsx", out.toByteArray());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** 목적: 채운 값의 조회 근거를 실제 응답 필드에서 정보 시트로 옮긴다.
     * Args: sheet 정보 시트, firstRow 쓰기 시작 행, filled 보고서 채움 응답.
     * Returns: 없음. Raises: POI 기록 오류.
     * Side Effects: 메모리 시트만 변경하며 조회 출처로 마스터 ID나 시각을 추정하지 않는다. */
    private void writeSourceMetadata(Sheet sheet, int firstRow, JsonNode filled) {
        JsonNode source = filled.path("source");
        String masterId = filled.path("masterId").asText("");
        String version = filled.path("sourceVersion").asText("");
        if (version.isBlank()) version = source.path("version").asText("");
        if (masterId.isBlank() && version.isBlank()) return;

        int year = source.path("year").asInt(0);
        int month = source.path("month").asInt(0);
        String sourcePeriod = year > 0 && year <= 9999 && month >= 1 && month <= 12
                ? String.format("%04d-%02d", year, month) : "";
        for (String[] entry : new String[][] {{"기준 마스터", masterId}, {"보고서 조회 버전", version},
                {"보고서 조회 기준 월", sourcePeriod}, {"데이터 조회 시각", filled.path("capturedAt").asText("")},
                {"비교 기준", "계획·전월 비교값과 소명은 조회 시점 기준"}}) {
            if (entry[1].isBlank()) continue;
            Row row = sheet.createRow(firstRow++);
            styled(row.createCell(0), entry[0], null);
            styled(row.createCell(1), entry[1], null);
        }
    }

    /** 목적: 블록의 값과 원 단위 금액 머리글, 기준 월과 다른 조회 월을 메모리 XLSX에 기록한다.
     * Args: sheet 시트, r 시작 행, block 원본 틀, filled 조회 결과, st 서식.
     * Returns: 다음 행. Raises: POI 기록 오류.
     * Side Effects: workbook만 변경하며 원본 틀·조회 결과·소명 문장은 바꾸지 않는다. */
    private int block(Sheet sheet, int r, JsonNode block, JsonNode filled, Styles st) {
        String label = firstText(block, "title", "label", "text");
        boolean rawWon = containsWon(filled);
        if (rawWon && label != null) label = wonHeader(label);
        r = text(sheet, r, label != null && !label.isBlank() ? label : block.path("kind").asText() + " " + block.path("id").asText(), st.header);
        if (filled == null) {
            return text(sheet, r, "데이터 없음", st.missing);
        }
        String lookupMonth = filled.path("period").asText("");
        if (BLOCK_PERIOD.matcher(lookupMonth).matches()) {
            r = text(sheet, r, "조회 월 · " + lookupMonth, st.note);
        }
        if (filled.has("text") && !filled.has("rows") && !filled.has("table") && !filled.has("cards")) {
            String t = filled.path("text").asText("");
            return t.equals(label) ? r : text(sheet, r, t, null);
        }
        if (filled.path("table").isObject()) {                  // 확정 SQL 결과: 열 이름 + 값
            JsonNode table = filled.get("table");
            Row head = sheet.createRow(r++);
            int c = 0;
            for (JsonNode col : table.path("columns")) {
                styled(head.createCell(c++), col.asText(), st.bold);
            }
            for (JsonNode row : table.path("rows")) {
                Row x = sheet.createRow(r++);
                c = 0;
                for (JsonNode v : row) {
                    value(x.createCell(c++), v, st);
                }
            }
            return r;
        }
        if (filled.path("rows").isArray()) {                    // 표·지표 표·비용 상세·소명 목록·차트 값
            int headerRows = filled.path("header_rows").asInt(-1);
            if (headerRows < 0) headerRows = List.of("metric_table", "breakdown", "explist")
                    .contains(block.path("kind").asText()) ? 1 : 0;
            int firstRow = r;
            int rowIndex = 0;
            for (JsonNode row : filled.get("rows")) {
                Row x = sheet.createRow(r++);
                if (row.isArray()) {
                    int c = 0;
                    for (JsonNode cell : row) {
                        cell(x.createCell(c++), cell, st, rawWon && (rowIndex < headerRows || cell.path("hdr").asBoolean(false)));
                    }
                } else {                                         // 차트 점 {name, won, text}
                    x.createCell(0).setCellValue(row.path("name").asText(""));
                    cell(x.createCell(1), row, st, false);
                }
                rowIndex++;
            }
            mergeHeaderCells(sheet, firstRow, filled.get("rows"), headerRows);
            return r;
        }
        if (filled.path("cards").isArray()) {                   // 숫자 카드
            for (JsonNode card : filled.get("cards")) {
                Row x = sheet.createRow(r++);
                String cardLabel = card.path("label").asText("");
                x.createCell(0).setCellValue(containsWon(card) ? wonHeader(cardLabel) : cardLabel);
                cell(x.createCell(1), card, st, false);
            }
            return r;
        }
        return text(sheet, r, "데이터 없음", st.missing);
    }

    /** 목적: 값이 채워진 표에 명시된 머리 칸 병합 범위를 Excel 좌표로 변환한다.
     * Args: sheet 보고서 시트, firstRow 표 시작 행, rows 채워진 셀 격자, headerRows 명시 머리 행 수.
     * Returns: 없음. Raises: POI 기록 오류.
     * Side Effects: 메모리 시트에 머리 병합만 추가하며 본문이 포함되거나 겹치는 범위는 건너뛴다. */
    private void mergeHeaderCells(Sheet sheet, int firstRow, JsonNode rows, int headerRows) {
        int headerEnd = Math.min(headerRows, rows.size());
        List<CellRangeAddress> merged = new ArrayList<>();
        for (int row = 0; row < headerEnd; row++) {
            JsonNode cells = rows.get(row);
            if (!cells.isArray()) continue;
            for (int col = 0; col < cells.size(); col++) {
                JsonNode cell = cells.get(col);
                if (cell.path("hide").asBoolean(false)) continue;
                int height = headerSpan(cell, "rowspan");
                int width = headerSpan(cell, "colspan");
                if (height < 1 || width < 1 || (height == 1 && width == 1)
                        || height > headerEnd - row || width > cells.size() - col) continue;

                CellRangeAddress range = new CellRangeAddress(firstRow + row, firstRow + row + height - 1, col, col + width - 1);
                if (merged.stream().anyMatch(range::intersects) || !canMergeHeader(rows, range, firstRow)) continue;
                sheet.addMergedRegion(range);
                merged.add(range);
            }
        }
    }

    /** 목적: 머리 셀의 한 축 병합 크기를 읽는다.
     * Args: cell 머리 셀, key rowspan 또는 colspan.
     * Returns: 없으면 1, 정수 크기 또는 유효하지 않으면 0. Raises: 없음. Side Effects: 없음. */
    private int headerSpan(JsonNode cell, String key) {
        JsonNode span = cell.path(key);
        if (span.isMissingNode() || span.isNull()) return 1;
        return span.isIntegralNumber() && span.canConvertToInt() ? span.asInt() : 0;
    }

    /** 목적: 명시한 병합이 다른 셀의 값을 덮지 않는지 확인한다.
     * Args: rows 채워진 셀 격자, range Excel 병합 좌표, firstRow 표 시작 행.
     * Returns: 시작 칸 밖이 실제 빈 칸 또는 숨긴 머리 칸이면 true. Raises: 없음. Side Effects: 없음. */
    private boolean canMergeHeader(JsonNode rows, CellRangeAddress range, int firstRow) {
        for (int row = range.getFirstRow(); row <= range.getLastRow(); row++) {
            JsonNode cells = rows.get(row - firstRow);
            if (!cells.isArray() || cells.size() <= range.getLastColumn()) return false;
            for (int col = range.getFirstColumn(); col <= range.getLastColumn(); col++) {
                if (row == range.getFirstRow() && col == range.getFirstColumn()) continue;
                JsonNode cell = cells.get(col);
                if (cell.isNull() || (cell.isTextual() && cell.asText().isBlank())) continue;
                if (!cell.isObject() || cell.hasNonNull("won") || cell.path("missing").asBoolean(false)) return false;
                if (!cell.path("hide").asBoolean(false) && !cell.path("text").asText("").isBlank()) return false;
            }
        }
        return true;
    }

    /** 목적: 원 금액의 정밀도를 보존하고 결측·머리 칸의 기존 표시를 유지한다.
     * Args: target Excel 셀, cell 채운 보고서 셀, st 서식, monetaryHeader 원 금액을 쓰는 표의 머리 칸 여부.
     * Returns: 없음. Raises: POI 셀 기록 오류.
     * Side Effects: 메모리 workbook만 변경하며 소수·큰 정수는 원문 문자열로 기록한다. */
    private void cell(Cell target, JsonNode cell, Styles st, boolean monetaryHeader) {
        if (cell.hasNonNull("won")) {
            try {
                writeNumber(target,cell.get("won").asText(),st);
                return;
            } catch (NumberFormatException ignored) {
                // 글자로 넣는다
            }
        }
        String text = cell.path("text").asText(cell.isTextual() ? cell.asText() : "");
        if (monetaryHeader) text = wonHeader(text);
        if (cell.path("missing").asBoolean(false) && text.isBlank()) {
            text = "데이터 없음";
        }
        styled(target, text, cell.path("hdr").asBoolean(false) ? st.bold : null);
    }

    /** 목적: 실제 원 금액을 내보낼 노드가 있는지 확인해 단위 변환 범위를 제한한다.
     * Args: node 조회 블록 또는 셀. Returns: 유효한 won 값 존재 여부.
     * Raises: 없음. Side Effects: 읽기만 수행하고 SQL 숫자의 단위를 추측하지 않는다. */
    private boolean containsWon(JsonNode node) {
        if (node == null) return false;
        if (node.hasNonNull("won")) {
            try {
                new BigDecimal(node.get("won").asText());
                return true;
            } catch (NumberFormatException ignored) {
                // 원 금액으로 기록할 수 없는 값의 단위는 바꾸지 않는다.
            }
        }
        if (node.isContainerNode()) for (JsonNode child : node) if (containsWon(child)) return true;
        return false;
    }

    /** 목적: XLSX 금액 머리글의 축약 통화 단위를 실제 셀의 원 단위와 맞춘다.
     * Args: label 머리글 또는 금액 블록/카드 이름. Returns: 단위 토큰만 원으로 바꾼 글자.
     * Raises: 없음. Side Effects: 없음; 본문·비율·100억원 같은 서술 수치는 대상이 아니다. */
    private String wonHeader(String label) {
        return SCALED_WON_UNIT.matcher(label).replaceAll("원");
    }

    /** 목적: SQL 표의 실제 숫자는 정밀하게 기록하고 기존 문자열은 그대로 유지한다.
     * Args: target Excel 셀, v 원문 JSON 값, st 서식.
     * Returns: 없음. Raises: 숫자 변환 또는 POI 기록 오류.
     * Side Effects: 메모리 셀만 변경하며 숫자처럼 보이는 SQL 문자열을 숫자로 바꾸지 않는다. */
    private void value(Cell target, JsonNode v, Styles st) {
        if (v.isNumber()) {
            writeNumber(target,v.asText(),st);
        } else if (!v.isNull()) {
            target.setCellValue(trim(v.asText()));
        }
    }

    /** 목적: Excel 숫자 정밀도·정수 서식 때문에 원문 수치가 변하지 않게 기록한다.
     * Args: target Excel 셀, source 원문 숫자 문자열, st 정수 원 단위 서식.
     * Returns: 없음. Raises: NumberFormatException 숫자 형식 오류 또는 POI 기록 오류.
     * Side Effects: 15자리 이하 정수만 숫자 셀로, 소수·큰 정수는 원문 문자열 셀로 메모리에 기록한다. */
    private void writeNumber(Cell target, String source, Styles st) {
        BigDecimal number=new BigDecimal(source);
        long integerDigits=(long) number.precision()-number.scale();
        if (number.scale()<=0 && integerDigits<=15) {
            target.setCellValue(number.doubleValue());
            target.setCellStyle(st.won);
        } else {
            target.setCellValue(trim(source));
        }
    }

    private static int text(Sheet sheet, int r, String text, CellStyle style) {
        styled(sheet.createRow(r).createCell(0), text, style);
        return r + 1;
    }

    private static void styled(Cell cell, String text, CellStyle style) {
        cell.setCellValue(trim(text));
        if (style != null) {
            cell.setCellStyle(style);
        }
    }

    private static String trim(String s) {
        return s == null ? "" : s.length() > MAX_CELL_TEXT ? s.substring(0, MAX_CELL_TEXT) : s;
    }

    private static String firstText(JsonNode node, String... keys) {
        for (String k : keys) {
            if (node.hasNonNull(k) && node.get(k).isTextual() && !node.get(k).asText().isBlank()) {
                return node.get(k).asText();
            }
        }
        return null;
    }

    private static long parseId(String id) {
        try {
            return Long.parseLong(id);
        } catch (NumberFormatException e) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "templateId 형식이 올바르지 않습니다.");
        }
    }

    private static final class Styles {
        final CellStyle title;
        final CellStyle header;
        final CellStyle bold;
        final CellStyle note;
        final CellStyle missing;
        final CellStyle won;

        Styles(XSSFWorkbook wb) {
            title = font(wb, true, (short) 14);
            header = font(wb, true, (short) 11);
            bold = font(wb, true, (short) 10);
            note = font(wb, false, (short) 9);
            missing = font(wb, false, (short) 10);
            won = wb.createCellStyle();
            won.setDataFormat(wb.createDataFormat().getFormat("#,##0;-#,##0"));
        }

        private static CellStyle font(XSSFWorkbook wb, boolean boldFont, short size) {
            CellStyle style = wb.createCellStyle();
            Font f = wb.createFont();
            f.setBold(boldFont);
            f.setFontHeightInPoints(size);
            style.setFont(f);
            return style;
        }
    }
}
