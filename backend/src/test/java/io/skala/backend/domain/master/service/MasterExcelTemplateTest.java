package io.skala.backend.domain.master.service;

import static org.assertj.core.api.Assertions.assertThat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

class MasterExcelTemplateTest {
    private MasterExcelTemplate.Entry entry(long line, String kind, String scenario, int month, String amount) {
        return new MasterExcelTemplate.Entry(line, "F10", "MNO사업부", kind, "매출 › 기본료", kind,
                "기본료", "2100", "Data정액", "F1150", "F1152", "TASK-1", "집계 기준", "변동비",
                "원본 근거\n단가 1,500원 × 2건", "원본 시트", 7, scenario, month, new BigDecimal(amount));
    }

    @Test
    void monthlyTemplatePivotsAndAggregatesWithoutMixingScenariosOrLosingSourceText() throws Exception {
        try (SXSSFWorkbook wb = new SXSSFWorkbook(200)) {
            MasterExcelTemplate.render(wb, 2026, false, List.of(
                    entry(1, "REVENUE", "PLAN", 11, "1500"),
                    entry(1, "REVENUE", "ACTUAL", 11, "1700.125"),
                    entry(1, "REVENUE", "ESTIMATE", 12, "2000"),
                    entry(2, "REVENUE", "ACTUAL", 11, "300"),
                    entry(3, "COST", "ACTUAL", 11, "-1000")));
            ByteArrayOutputStream bytes = new ByteArrayOutputStream(); wb.write(bytes);
            try (XSSFWorkbook saved = new XSSFWorkbook(new ByteArrayInputStream(bytes.toByteArray()))) {
                var summary = saved.getSheet("답안지_IFRS15後");
                var row = summary.getRow(5);
                assertThat(row.getCell(4 + 11).getNumericCellValue()).isEqualTo(1.5);
                assertThat(row.getCell(4 + 13 + 11).getNumericCellValue()).isEqualTo(2.000125);
                assertThat(row.getCell(4 + 26 + 12).getNumericCellValue()).isEqualTo(2);
                assertThat(row.getCell(4 + 26 + 11).getCellType()).isEqualTo(CellType.BLANK);
                assertThat(row.getCell(4 + 13).getNumericCellValue()).isEqualTo(2.000125);
                assertThat(saved.getSheet("매출_세부_IFRS15後").getRow(5).getCell(6).getStringCellValue())
                        .isEqualTo("원본 근거\n단가 1,500원 × 2건");
                assertThat(saved.getSheet("OpEx_세부_IFRS15後").getLastRowNum()).isEqualTo(5);
                assertThat(summary.getPaneInformation().getHorizontalSplitPosition()).isEqualTo((short) 5);
                assertThat(saved.getSheetName(0)).isEqualTo("답안지_IFRS15後");
            }
        }
    }

    @Test
    void annualTemplateUsesOnlyPlanColumnsAndKeepsLargeAmountsExact() throws Exception {
        try (var wb = new XSSFWorkbook()) {
            MasterExcelTemplate.render(wb, 2027, true, List.of(entry(1, "REVENUE", "PLAN", 1, "1234567890123456.123456")));
            var row = wb.getSheet("답안지_IFRS15後").getRow(5);
            assertThat(row.getLastCellNum()).isEqualTo((short) 17);
            assertThat(row.getCell(5).getStringCellValue()).isEqualTo("1234567890123.456123456");
            assertThat(row.getCell(6).getCellType()).isEqualTo(CellType.BLANK);
            assertThat(wb.getSheet("매출_세부_IFRS15後").getRow(3).getCell(9).getStringCellValue()).isEqualTo("2027년 계획");
        }
    }
}
