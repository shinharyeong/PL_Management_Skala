package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import static io.skala.backend.domain.decisionagent.dto.DecisionWorkspaceDtos.*;
import static org.assertj.core.api.Assertions.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Baseline;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.io.ByteArrayInputStream;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

/** 현재 근거·과거 보고서 범위·명시적 결측을 메모리에서 분리 검증한다. */
class DecisionWorkspaceCoverageTest {
    private final DecisionWorkspaceReport reports=new DecisionWorkspaceReport();
    private final ObjectMapper mapper=new ObjectMapper();
    private final Instant now=Instant.parse("2026-11-30T00:00:00Z");
    private final Baseline baseline=new Baseline("3","master_ver10.01",2026,10,OffsetDateTime.ofInstant(now,ZoneOffset.UTC),2);

    /** 목적: 숫자 영과 미조회 조직을 서로 다른 상태로 보존한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void zeroIsDataWhileMissingOrganizationIsUnqueried() {
        Report report=compose(List.of(observation("obs-1","company_pnl",mapper.createObjectNode().put("amountWon","0"))),1,null);
        assertThat(section(report,"company_pnl").status()).isEqualTo("READY");
        assertThat(section(report,"organization_pnl").status()).isEqualTo("UNQUERIED");
        assertThat(section(report,"organization_pnl").lastVerifiedRevision()).isNull();
        assertThat(reports.incomplete(report)).isTrue();
        assertThat(report.quality().codes()).contains("MISSING_REPORT_SECTIONS");
    }

    /** 목적: 후속 소명 요청이 이전 목표를 재조회하지 않으면 해당 항목을 남기되 과거 숫자와 근거를 현재 원장으로 복사하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void retainsMissingSectionWithoutReusingOldNumbersOrCitations() {
        Report first=compose(List.of(observation("old-goal","goal_preview",mapper.createObjectNode().put("targetProfitEok","1000"))),1,null);
        var explanation=mapper.createObjectNode(); explanation.putArray("items").addObject().put("refId","explanation-1");
        Report second=compose(List.of(observation("new-explanation","approved_explanations",explanation)),2,first);
        Section goal=section(second,"goal_preview");
        assertThat(goal.status()).isEqualTo("NOT_RECHECKED");
        assertThat(goal.observationIds()).isEmpty();
        assertThat(goal.lastVerifiedRevision()).isEqualTo(1);
        assertThat(second.response().observations()).extracting(Observation::id).containsExactly("new-explanation");
        assertThat(second.response().observations()).noneMatch(value -> value.data().has("targetProfitEok"));
        assertThat(reports.requiredTools(second)).contains("goal_preview","approved_explanations");
        assertThat(second.quality().codes()).contains("REPORT_SCOPE_NOT_RECHECKED");
        Report third=compose(List.of(),3,second);
        assertThat(section(third,"goal_preview").lastVerifiedRevision()).isEqualTo(1);
    }

    /** 목적: 목표 변경을 현재 실행 결과로만 대체하고 다른 마스터 보고서와 섞지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void replacesGoalOnlyWithCurrentEvidenceAndRejectsAnotherBasis() {
        Report first=compose(List.of(observation("old-goal","goal_preview",mapper.createObjectNode().put("targetProfitEok","1000"))),1,null);
        Report second=compose(List.of(observation("new-goal","goal_preview",mapper.createObjectNode().put("targetProfitEok","1100"))),2,first);
        assertThat(section(second,"goal_preview").observationIds()).containsExactly("new-goal");
        assertThat(section(second,"goal_preview").lastVerifiedRevision()).isEqualTo(2);
        assertThat(second.response().observations().getFirst().data().path("targetProfitEok").textValue()).isEqualTo("1100");
        var other=new Baseline("4","다른 기준",2026,10,baseline.createdAt(),2);
        assertThatThrownBy(() -> reports.compose(second.response(),other,"요청",3,now,second)).isInstanceOf(IllegalArgumentException.class);
    }

    /** 목적: 확인된 빈 자료와 페이지가 남은 부분 조회를 구별한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void distinguishesEmptyAndTruncatedResults() {
        var empty=mapper.createObjectNode().put("total",0); empty.putArray("items");
        Report first=compose(List.of(observation("empty","report_item_breakdown",empty)),1,null);
        assertThat(section(first,"report_item_breakdown").status()).isEqualTo("EMPTY");
        var partial=mapper.createObjectNode().put("hasMore",true).put("total",20); partial.putArray("items");
        Report second=compose(List.of(observation("page","report_item_breakdown",partial)),2,first);
        assertThat(section(second,"report_item_breakdown").status()).isEqualTo("PARTIAL");
        assertThat(second.quality().codes()).contains("PARTIAL_REPORT_SECTIONS");
    }

    /** 목적: 실패 또는 다른 기준의 성공 관찰을 이전 항목의 재확인으로 승격하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void failedOrMismatchedObservationDoesNotReverifyOldSection() {
        Report first=compose(List.of(observation("old","company_pnl",mapper.createObjectNode().put("amountWon","100"))),1,null);
        var failed=new Observation("failed","company_pnl","전사 손익","ERROR",basis("3"),mapper.createObjectNode(),List.of());
        Report second=compose(List.of(failed),2,first);
        assertThat(section(second,"company_pnl").status()).isEqualTo("FAILED");
        assertThat(section(second,"company_pnl").lastVerifiedRevision()).isEqualTo(1);
        assertThat(second.quality().codes()).contains("FAILED_REPORT_SECTIONS");
        var wrong=new Observation("wrong","company_pnl","전사 손익","SUCCESS",basis("4"),mapper.createObjectNode().put("amountWon","200"),List.of());
        Report third=compose(List.of(wrong),3,second);
        assertThat(section(third,"company_pnl").status()).isEqualTo("FAILED");
        assertThat(section(third,"company_pnl").observationIds()).isEmpty();
    }

    /** 목적: 저장 양식의 재발행을 후속 검토의 필수 동작으로 만들지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void doesNotRequireArtifactOrTemplateReissue() {
        Report first=compose(List.of(observation("preview","report_preview",mapper.createObjectNode().put("templateId","1")),
                observation("export","report_export",mapper.createObjectNode().put("artifactId","existing"))),1,null);
        assertThat(reports.requiredTools(first)).doesNotContain("report_preview","report_export");
        Report second=compose(List.of(),2,first);
        assertThat(second.sections()).noneMatch(value -> value.tool().equals("report_preview"));
    }

    /** 목적: 전사 금액 또는 비교액이 누락되면 도구 성공을 완성된 숫자 보고서로 승격하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void missingFinancialAmountsRemainPartial() {
        var data=mapper.createObjectNode().put("dataStatus","CONFIRMED");
        data.putArray("kpis").addObject().put("key","OP").put("actual","100").putNull("vsPlanAmount");
        Report report=compose(List.of(observation("missing-plan","company_pnl",data)),1,null);
        assertThat(section(report,"company_pnl").status()).isEqualTo("PARTIAL");
        data.put("dataStatus","INCOMPLETE"); data.remove("kpis");
        Report unknown=compose(List.of(observation("incomplete","company_pnl",data)),2,report);
        assertThat(section(unknown,"company_pnl").status()).isEqualTo("PARTIAL");
    }

    /** 목적: 일부 조직 재조회가 전체 범위 확인으로 표시되지 않으며 같은 실행의 완전한 전체 조회는 유지한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void selectedOrganizationDoesNotReplaceWholeMasterScope() {
        var full=mapper.createObjectNode(); full.putObject("summary").put("scopeOrganizationCount",2);
        var selected=mapper.createObjectNode(); selected.putObject("summary").put("scopeOrganizationCount",1);
        Report initial=compose(List.of(observation("all","organization_pnl",full)),1,null);
        Report narrowed=compose(List.of(observation("one","organization_pnl",selected)),2,initial);
        assertThat(section(narrowed,"organization_pnl").status()).isEqualTo("PARTIAL");
        Report complete=compose(List.of(observation("all-again","organization_pnl",full),observation("one-again","organization_pnl",selected)),3,narrowed);
        assertThat(section(complete,"organization_pnl").status()).isEqualTo("READY");
    }

    /** 목적: 같은 범위의 모든 소명 페이지를 읽은 뒤에는 첫 페이지의 hasMore 경고를 영구 미완료로 남기지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void allPagesClearLimitButDuplicateOrSkippedPagesDoNot() {
        var first=explanationPage(0,6,"9",List.of("1","2"));
        var middle=explanationPage(2,6,"9",List.of("3","4"));
        var last=explanationPage(4,6,"9",List.of("5","6"));
        Report complete=compose(List.of(observation("p1","explanation_overview",first),observation("p2","explanation_overview",middle),observation("p3","explanation_overview",last)),1,null);
        assertThat(section(complete,"explanation_overview").status()).isEqualTo("READY");
        Report skipped=compose(List.of(observation("p1","explanation_overview",first),observation("p3","explanation_overview",last)),2,complete);
        assertThat(section(skipped,"explanation_overview").status()).isEqualTo("PARTIAL");
        Report repeated=compose(List.of(observation("p1","explanation_overview",first),observation("repeat","explanation_overview",first),observation("p3","explanation_overview",last)),3,skipped);
        assertThat(section(repeated,"explanation_overview").status()).isEqualTo("PARTIAL");
        Report lastOnly=compose(List.of(observation("p3","explanation_overview",last)),4,repeated);
        assertThat(section(lastOnly,"explanation_overview").status()).isEqualTo("PARTIAL");
        var different=explanationPage(2,6,"10",List.of("3","4"));
        Report mixed=compose(List.of(observation("p1","explanation_overview",first),observation("different-org","explanation_overview",different),observation("p3","explanation_overview",last)),5,lastOnly);
        assertThat(section(mixed,"explanation_overview").status()).isEqualTo("PARTIAL");
    }

    /** 목적: 승인·역사 소명과 재무 상세의 끝 페이지 표시만 믿지 않고 모든 위치와 ID를 검사한다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void genericPagesRequireEveryRowAndClearEarlierHasMore() {
        for (String tool : List.of("approved_explanations","historical_explanations","explanation_trends","financial_trends","report_item_breakdown")) {
            var first=dataPage(0,4,"scope-a",List.of("1","2"));
            var last=dataPage(2,4,"scope-a",List.of("3","4"));
            Report initial=compose(List.of(observation("first",tool,first)),1,null);
            assertThat(section(initial,tool).status()).as(tool).isEqualTo("PARTIAL");
            Report complete=compose(List.of(observation("first",tool,first),observation("last",tool,last)),2,initial);
            assertThat(section(complete,tool).status()).as(tool).isEqualTo("READY");
            assertThat(section(compose(List.of(observation("last",tool,last)),3,complete),tool).status()).isEqualTo("PARTIAL");
            var duplicate=dataPage(2,4,"scope-a",List.of("1","2"));
            assertThat(section(compose(List.of(observation("first",tool,first),observation("dup",tool,duplicate)),4,complete),tool).status()).isEqualTo("PARTIAL");
            last.put("scopeKey","scope-b");
            assertThat(section(compose(List.of(observation("first",tool,first),observation("other",tool,last)),5,complete),tool).status()).isEqualTo("PARTIAL");
        }
    }

    /** 목적: 원천 월 누락을 모든 상세 페이지 확인만으로 해소하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 실패. Side Effects: 메모리만. */
    @Test
    void missingHistoricalSourceRemainsPartialAfterReadingAllRows() {
        var page=dataPage(0,1,"history",List.of("1")); page.put("complete",false);
        assertThat(section(compose(List.of(observation("history","historical_explanations",page)),1,null),"historical_explanations").status()).isEqualTo("PARTIAL");
    }

    /** 목적: 동일 범위의 안정 ID 페이지를 합성한다. Args: offset 위치, total 전체, scope 범위키, ids 실제 행 ID. Returns: 합성 페이지. Raises: 없음. Side Effects: 메모리만. */
    private com.fasterxml.jackson.databind.node.ObjectNode dataPage(int offset,int total,String scope,List<String> ids) {
        var page=mapper.createObjectNode().put("offset",offset).put("limit",2).put("total",total).put("scopeKey",scope).put("complete",true)
                .put("hasMore",offset+ids.size()<total).put("truncated",false);
        if (offset+ids.size()<total) page.put("nextOffset",offset+ids.size()); else page.putNull("nextOffset");
        var rows=page.putArray("items"); for (String id : ids) rows.addObject().put("explanationId",id);
        return page;
    }

    /** 목적: 요약 파일에서 정확한 금액과 서로 다른 계획 기준을 보존하고 제공되지 않은 계획을 역산하지 않는다. Args: 없음. Returns: 없음. Raises: XLSX 읽기 오류 또는 단언 실패. Side Effects: 메모리 파일만 생성한다. */
    @Test
    void exportSummarizesNumbersWithoutDerivingPlanOrChangingCostSigns() throws Exception {
        var company=mapper.createObjectNode();
        company.putArray("kpis").addObject().put("key","OP").put("actual","12345678901234567890.123456").put("vsPlanAmount","-0.000001");
        var items=mapper.createObjectNode();
        var facts=items.putArray("items").addObject().put("label","검증 조직 · 급여").putObject("facts");
        facts.put("kind","COST").put("forecastWon","100.001").put("planWon","99.001").put("varianceWon","1").put("profitImpactWon","-1");
        var waterfall=mapper.createObjectNode();
        waterfall.putArray("steps").addObject().put("kind","DEDUCTION").put("name","급여").put("amount","100.001");
        Report report=compose(List.of(observation("company","company_pnl",company),observation("item","report_item_breakdown",items),observation("flow","pnl_waterfall",waterfall)),1,null);
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report)))) {
            var sheet=book.getSheet("손익 요약");
            assertThat(sheet.getRow(5).getCell(2).getStringCellValue()).isEqualTo("12345678901234567890.123456");
            assertThat(sheet.getRow(5).getCell(2).getCellType()).isEqualTo(CellType.STRING);
            assertThat(sheet.getRow(5).getCell(3).getStringCellValue()).isEmpty();
            assertThat(sheet.getRow(5).getCell(4).getStringCellValue()).isEqualTo("-0.000001");
            assertThat(sheet.getRow(8).getCell(3).getStringCellValue()).isEqualTo("99.001");
            assertThat(sheet.getRow(8).getCell(5).getStringCellValue()).isEqualTo("-1");
            assertThat(sheet.getRow(11).getCell(2).getStringCellValue()).isEqualTo("100.001");
            assertThat(sheet.getRow(11).getCell(4).getStringCellValue()).isEmpty();
            assertThat(book.getNumberOfSheets()).isEqualTo(6);
        }
    }

    /** 목적: 같은 비교 기준의 페이지 원문 대역을 만든다. Args: offset 시작 위치, total 전체 수, organization 선택 조직, ids 승인 소명 ID. Returns: 페이지 원문. Raises: 없음. Side Effects: 메모리만. */
    private JsonNode explanationPage(int offset,int total,String organization,List<String> ids) {
        var data=mapper.createObjectNode().put("comparison","ACTUAL_VS_PLAN").put("sourceVersion","same-source")
                .put("selectedOrganizationId",organization).put("acceptedCount",total).put("reviewingCount",0)
                .put("offset",offset).put("limit",2).put("hasMore",offset+ids.size()<total);
        var items=data.putArray("items"); for (String id : ids) items.addObject().put("explanationId",id);
        data.putArray("reviewing"); return data;
    }

    /** 목적: 지정 관찰만 있는 검증 응답 대역으로 보고서를 만든다. Args: observations 원장, revision 버전, previous 이전 보고서. Returns: 공통 보고서. Raises: 기준 불일치. Side Effects: 메모리만. */
    private Report compose(List<Observation> observations,int revision,Report previous) {
        var context=new Context("3","master_ver10.01",2026,10,null,null,baseline.createdAt());
        var calls=observations.stream().map(value -> new ToolCall("call-"+value.id(),value.tool(),value.label(),value.status(),value.id())).toList();
        var response=new Response("MODEL","COMPLETED","확인했습니다.",context,calls,observations,List.of(),List.of(),List.of(),null);
        return reports.compose(response,baseline,"검토",revision,now.plusSeconds(revision),previous);
    }

    /** 목적: 같은 기준의 성공 관찰을 구성한다. Args: id 관찰 ID, tool 도구, data 검증 대역. Returns: 관찰. Raises: 없음. Side Effects: 메모리만. */
    private Observation observation(String id,String tool,JsonNode data) { return new Observation(id,tool,tool,"SUCCESS",basis("3"),data,List.of()); }
    /** 목적: 비교 기준을 구성한다. Args: master 마스터 ID. Returns: 관찰 기준. Raises: 없음. Side Effects: 없음. */
    private Basis basis(String master) { return new Basis(master,2026,10,null,null,baseline.createdAt(),"확정 기준"); }
    /** 목적: 한 보고서 항목을 찾는다. Args: report 보고서, tool 도구. Returns: 항목. Raises: NoSuchElementException 항목 없음. Side Effects: 없음. */
    private Section section(Report report,String tool) { return report.sections().stream().filter(value -> value.tool().equals(tool)).findFirst().orElseThrow(); }
}
