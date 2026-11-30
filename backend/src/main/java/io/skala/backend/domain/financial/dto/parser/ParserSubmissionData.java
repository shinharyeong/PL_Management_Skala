package io.skala.backend.domain.financial.dto.parser;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;

/**
 * 파서 브리지 응답의 {@code submissionData}(adapterVersion financial-submission/1.0).
 * 기준 문서: parser/docs/development/output-contract.md "서비스 제출 검증 어댑터".
 * 금액은 십진 문자열 그대로 받고, 빈 값은 null로 둔다(0으로 바꾸지 않음).
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ParserSubmissionData(
        String adapterVersion,
        String sourceSha256,
        Owner owner,
        List<ReportItem> reportItems,
        List<Line> lines,
        List<Diagnostic> diagnostics,
        List<ControlValue> controlValues
) {

    public ParserSubmissionData {
        reportItems = reportItems == null ? List.of() : List.copyOf(reportItems);
        lines = lines == null ? List.of() : List.copyOf(lines);
        diagnostics = diagnostics == null ? List.of() : List.copyOf(diagnostics);
        controlValues = controlValues == null ? List.of() : List.copyOf(controlValues);
    }

    /** 답안지 칸 위치가 없는 파서 결과(테스트·이전 계약)용. */
    public ParserSubmissionData(String adapterVersion, String sourceSha256, Owner owner, List<ReportItem> reportItems,
                                List<Line> lines, List<Diagnostic> diagnostics) {
        this(adapterVersion, sourceSha256, owner, reportItems, lines, diagnostics, List.of());
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Owner(String code, String name, String status) {
    }

    /** SUMIFS로 확인한 보고 말단. key는 ["REVENUE",["매출","제품매출"]] 형태의 JSON 문자열. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ReportItem(String key, String kind, String name, List<String> path, String status) {

        public ReportItem {
            path = path == null ? List.of() : List.copyOf(path);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Line(
            String key,
            String domain,
            Source source,
            Account account,
            String detailId,
            String detailRevision,
            String reportItemKey,
            String reportMappingStatus,
            String managementCategory,
            String actualBasis,
            String costType,
            String teamCode,
            String taskCode,
            String description,
            String personInCharge,
            String teamName,
            String taskName,
            String headquartersName,
            List<Value> values
    ) {

        public Line {
            values = values == null ? List.of() : List.copyOf(values);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Source(String sheet, Integer row) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Account(String code, String name) {
    }

    /** valueStatus: AVAILABLE / MISSING / UNRESOLVED. AVAILABLE일 때만 amount가 있다. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Value(
            Integer year,
            Integer month,
            String scenario,
            String amount,
            String valueStatus,
            String inputPresence,
            String sourceCell,
            String sourceRecordId
    ) {
    }

    /**
     * 답안지(보고 시트)의 항목·기간별 칸 위치. 소명은 이 칸 단위(답안지 항목 × 월 × 구분)로 붙는다.
     * 금액은 검토에 쓰지 않으므로 받지 않고, 위치만 저장해 제출본 엑셀 보기에서 칸을 표시한다.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ControlValue(String reportItemKey, Integer year, Integer month, String scenario,
                               String sourceSheet, String sourceCell) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Diagnostic(String code, String severity, String stage, String message, CellRef source,
                             String lineKey) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CellRef(String sheet, String cell) {
    }
}
