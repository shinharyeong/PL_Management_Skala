package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import static org.assertj.core.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Baseline;
import io.skala.backend.domain.decisionagent.dto.DecisionWorkspaceDtos.Report;
import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

/** 과거 손익 XLSX를 합성 원장과 메모리 파일만으로 대조한다. 실제 DB·파일·모델을 사용하지 않는다. */
class DecisionWorkspaceHistoryExportTest {
    private final ObjectMapper mapper=new ObjectMapper();
    private final DecisionWorkspaceReport reports=new DecisionWorkspaceReport();
    private final OffsetDateTime known=OffsetDateTime.parse("2026-11-30T00:00:00Z");
    private final Baseline baseline=new Baseline("31","master_ver12.01",2026,12,known,10);

    /** 목적: 현재 전망과 과거 실적을 다른 시트에 두고 원 금액·기간·출처를 그대로 내보낸다.
     * Args: 없음. Returns: 없음. Raises: XLSX 또는 단언 실패. Side Effects: 메모리 파일만 생성한다. */
    @Test
    void historicalFiguresHaveTheirOwnSheetAndPreserveExactStringsAndSourcePaths() throws Exception {
        ObjectNode data=historyPage(0,120,null); String before=data.toString();
        ObjectNode current=mapper.createObjectNode();current.putArray("kpis").addObject().put("key","OP").put("actual","111600000000").put("vsPlanAmount","-2400000000");
        Report report=report(List.of(observation("current","company_pnl",current),observation("history","financial_trends",data)));
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report)))) {
            assertThat(book.getNumberOfSheets()).isEqualTo(7);
            Sheet sheet=book.getSheet("과거 확정 손익");
            Row annual=rows(sheet,"연간").getFirst();
            assertThat(annual.getCell(1).getStringCellValue()).isEqualTo("2024년");
            assertThat(annual.getCell(2).getStringCellValue()).isEqualTo("기준본에 포함된 전체 조직");
            assertThat(annual.getCell(3).getStringCellValue()).isEqualTo("9007199254740993.000001");
            assertThat(annual.getCell(5).getStringCellValue()).isEqualTo("46904000000");
            assertThat(annual.getCell(8).getStringCellValue()).isEqualTo("49104000000");
            assertThat(annual.getCell(9).getStringCellValue()).isEqualTo("-2200000000");
            assertThat(annual.getCell(10).getStringCellValue()).isEqualTo("12");
            assertThat(annual.getCell(11).getStringCellValue()).isEqualTo("10");
            assertThat(annual.getCell(14).getStringCellValue()).isEqualTo("범위 충족");
            assertThat(annual.getCell(16).getStringCellValue()).isEqualTo("history");
            assertThat(annual.getCell(17).getStringCellValue()).isEqualTo("/data/summary/annualTotals/0");
            for (var cell : annual) assertThat(cell.getCellType()).isEqualTo(CellType.STRING);
            assertThat(rows(sheet,"월간")).hasSize(12);
            assertThat(rows(sheet,"월간").getLast().getCell(17).getStringCellValue()).isEqualTo("/data/summary/monthlyTotals/11");
            assertThat(book.getSheet("손익 요약").getRow(5).getCell(2).getStringCellValue()).isEqualTo("111600000000");
            assertThat(data.toString()).isEqualTo(before);
        }
    }

    /** 목적: 같은 집계의 원문 페이지가 여러 개여도 합계 표는 한 번만 기록한다.
     * Args: 없음. Returns: 없음. Raises: XLSX 또는 단언 실패. Side Effects: 메모리만 사용한다. */
    @Test
    void repeatedScopePagesDoNotDuplicateTotalsAndKeepBothPageSources() throws Exception {
        Report report=report(List.of(observation("first","financial_trends",historyPage(0,50,null)),observation("second","financial_trends",historyPage(50,70,null))));
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report)))) {
            Sheet sheet=book.getSheet("과거 확정 손익");
            assertThat(rows(sheet,"연간")).hasSize(1); assertThat(rows(sheet,"월간")).hasSize(12);
            assertThat(rows(sheet,"first").getFirst().getCell(2).getStringCellValue()).isEqualTo("50");
            assertThat(rows(sheet,"first").getFirst().getCell(4).getStringCellValue()).isEqualTo("있음");
            assertThat(rows(sheet,"second").getFirst().getCell(1).getStringCellValue()).isEqualTo("50");
            assertThat(rows(sheet,"second").getFirst().getCell(4).getStringCellValue()).isEqualTo("없음");
        }
    }

    /** 목적: 전사와 선택 조직 집계를 같은 연도라는 이유로 합치지 않는다.
     * Args: 없음. Returns: 없음. Raises: XLSX 또는 단언 실패. Side Effects: 메모리만 사용한다. */
    @Test
    void differentOrganizationScopesRemainSeparate() throws Exception {
        Report report=report(List.of(observation("whole","financial_trends",historyPage(0,120,null)),observation("selected","financial_trends",historyPage(0,12,"2"))));
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report)))) {
            var annual=rows(book.getSheet("과거 확정 손익"),"연간");
            assertThat(annual).hasSize(2);
            assertThat(annual.getLast().getCell(2).getStringCellValue()).isEqualTo("선택 조직 ID 2");
            assertThat(annual.getLast().getCell(11).getStringCellValue()).isEqualTo("1");
        }
    }

    /** 목적: 같은 scopeKey의 서로 다른 합계·시점·상태를 임의 선택하지 않고 파일 전체를 거절한다.
     * Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 결과 파일을 반환하거나 저장하지 않는다. */
    @Test
    void inconsistentSameScopeTotalsOrMetadataFailClosed() {
        List<Consumer<ObjectNode>> changes=List.of(
                data -> ((ObjectNode)data.path("summary").path("annualTotals").get(0)).put("actualProfitWon","999"),
                data -> data.put("knowledgeAsOf","2026-11-30T00:00:01Z"),
                data -> data.put("complete",false));
        for (Consumer<ObjectNode> change : changes) {
            ObjectNode second=historyPage(50,70,null); change.accept(second);
            Report report=report(List.of(observation("first","financial_trends",historyPage(0,50,null)),observation("changed","financial_trends",second)));
            assertThatThrownBy(() -> reports.export(report)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("같은 과거 조회 범위의 집계가 일치하지 않아");
        }
    }

    /** 목적: 없는 금액은 빈 문자열로 내보내고 부분 범위·원천 누락을 따로 명시한다.
     * Args: 없음. Returns: 없음. Raises: XLSX 또는 단언 실패. Side Effects: 메모리만 사용한다. */
    @Test
    void missingAmountsAreBlankWithExplicitPartialScopeRatherThanZero() throws Exception {
        ObjectNode data=historyPage(0,50,null);data.put("complete",false);
        ObjectNode annual=(ObjectNode)data.path("summary").path("annualTotals").get(0);
        annual.put("fullPeriodCoverage",false).put("missingAmountCount",1).putNull("actualProfitWon");
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report(List.of(observation("partial","financial_trends",data))))))) {
            Row row=rows(book.getSheet("과거 확정 손익"),"연간").getFirst();
            assertThat(row.getCell(5).getStringCellValue()).isEmpty();
            assertThat(row.getCell(13).getStringCellValue()).isEqualTo("1");
            assertThat(row.getCell(14).getStringCellValue()).contains("미확인");
            assertThat(row.getCell(15).getStringCellValue()).contains("미확인");
        }
    }

    /** 목적: 미래 기간·잘못된 금액·거짓 완전성과 다른 기준의 관찰을 과거 실적 표로 내보내지 않는다.
     * Args: 없음. Returns: 없음. Raises: XLSX 또는 단언 실패. Side Effects: 메모리만 사용한다. */
    @Test
    void invalidHistoryContractsFailAndStaleOrFailedObservationsRemainOutOfSummary() throws Exception {
        List<Consumer<ObjectNode>> changes=List.of(
                data -> data.put("toMonth","2027-01"), data -> data.put("basisMasterId","30"), data -> data.put("unit","USD"),
                data -> ((ObjectNode)data.path("summary").path("annualTotals").get(0)).put("actualProfitWon",1),
                data -> ((ObjectNode)data.path("summary").path("annualTotals").get(0)).putNull("actualProfitWon"),
                data -> ((ObjectNode)data.path("summary").path("annualTotals").get(0)).put("monthCount",11),
                data -> ((ObjectNode)data.path("summary").path("annualTotals").get(0)).put("organizationCount",1),
                data -> data.put("returned",1));
        for (Consumer<ObjectNode> change : changes) {
            ObjectNode data=historyPage(0,120,null); change.accept(data);
            assertThatThrownBy(() -> reports.export(report(List.of(observation("bad","financial_trends",data))))).isInstanceOf(IllegalArgumentException.class);
        }
        var wrong=new Observation("wrong","financial_trends","과거 손익","SUCCESS",new Basis("30",2026,12,null,null,known,"다른 기준"),historyPage(0,120,null),List.of());
        var failed=new Observation("failed","financial_trends","과거 손익","ERROR",basis(),null,List.of());
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report(List.of(wrong,failed)))))) {
            assertThat(book.getSheet("과거 확정 손익")).isNull();assertThat(book.getNumberOfSheets()).isEqualTo(6);
        }
    }

    /** 목적: 실제 도구와 같은 페이지·서버 집계의 메모리 대역을 만든다.
     * Args: offset 시작 위치, returned 원문 수, organization 선택 조직 또는 null. Returns: 과거 손익 원문.
     * Raises: 없음. Side Effects: 메모리 JSON만 생성한다. */
    private ObjectNode historyPage(int offset,int returned,String organization) {
        int organizations=organization==null ? 10 : 1,total=organizations*12;
        ObjectNode data=mapper.createObjectNode().put("scopeKey","financial-history:"+organization).put("basisMasterId","31")
                .put("scope","FIXED_MASTER_ORGANIZATIONS_HISTORY").put("unit","KRW").put("knowledgeAsOf",known.toString())
                .put("fromMonth","2024-01").put("toMonth","2024-12").put("complete",true)
                .put("offset",offset).put("returned",returned).put("total",total).put("limit",Math.max(1,returned)).put("hasMore",offset+returned<total);
        if (organization==null) data.putNull("selectedOrganizationId"); else data.put("selectedOrganizationId",organization);
        if (offset+returned<total) data.put("nextOffset",offset+returned); else data.putNull("nextOffset");
        data.putNull("reportItemId");var rows=data.putArray("items");
        for (int index=0;index<returned;index++) rows.addObject().put("rowId","row-"+(offset+index));
        var periods=data.putArray("periods"); for (int month=1;month<=12;month++) periods.addObject().put("year",2024).put("month",month).put("complete",true);
        ObjectNode summary=data.putObject("summary");summary.put("missingAmountCount",0);
        summary.putArray("annualTotals").add(totalRow(organizations,12));
        var months=summary.putArray("monthlyTotals"); for (int month=1;month<=12;month++) months.add(totalRow(organizations,1).put("month",month));
        return data;
    }

    /** 목적: 계산 없이 보존해야 할 정밀 금액과 집계 범위를 만든다.
     * Args: organizations 조직 수, months 월 수. Returns: 합성 집계 행. Raises: 없음. Side Effects: 메모리만. */
    private ObjectNode totalRow(int organizations,int months) {
        return mapper.createObjectNode().put("year",2024).put("monthCount",months).put("organizationCount",organizations).put("rowCount",organizations*months)
                .put("missingAmountCount",0).put("fullPeriodCoverage",true).put("actualRevenueWon","9007199254740993.000001")
                .put("actualCostWon","9007152350740993.000001").put("actualProfitWon","46904000000")
                .put("planRevenueWon","741176000000").put("planCostWon","692072000000").put("planProfitWon","49104000000").put("profitDifferenceWon","-2200000000");
    }

    /** 목적: 같은 기준의 검증 응답 대역을 공통 보고서로 만든다.
     * Args: observations 성공·실패 원장. Returns: 보고서. Raises: 계약 오류. Side Effects: 메모리만. */
    private Report report(List<Observation> observations) {
        var calls=observations.stream().map(value -> new ToolCall("call-"+value.id(),value.tool(),value.label(),value.status(),value.id())).toList();
        var response=new Response("MODEL","COMPLETED","과거 실적을 확인했습니다.",new Context("31",baseline.label(),2026,12,null,null,known),calls,observations,List.of(),List.of(),List.of(),null);
        return reports.compose(response,baseline,"과거 기간 비교",1,Instant.parse("2026-11-30T00:01:00Z"));
    }

    /** 목적: 실제 도구 형태의 성공 관찰 대역을 만든다.
     * Args: id 관찰 ID, tool 도구, data 원문. Returns: 관찰. Raises: 없음. Side Effects: 메모리만. */
    private Observation observation(String id,String tool,JsonNode data) { return new Observation(id,tool,tool,"SUCCESS",basis(),data,List.of()); }

    /** 목적: 고정 재무 기준을 만든다. Args: 없음. Returns: 기준 DTO. Raises: 없음. Side Effects: 메모리만. */
    private Basis basis() { return new Basis("31",2026,12,null,null,known,"확정 계획 비교"); }

    /** 목적: 표의 명시적인 집계 구분으로 행을 찾는다.
     * Args: sheet 메모리 시트, label 첫 열 구분. Returns: 해당 행 목록. Raises: 없음. Side Effects: 메모리 읽기만. */
    private List<Row> rows(Sheet sheet,String label) {
        List<Row> result=new ArrayList<>();
        for (Row row : sheet) if (row.getCell(0)!=null && row.getCell(0).getStringCellValue().equals(label)) result.add(row);
        return result;
    }
}
