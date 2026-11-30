package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionWorkspaceDtos.*;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Baseline;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Response;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Observation;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Brief;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Finding;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Issue;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Citation;
import com.fasterxml.jackson.databind.JsonNode;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Component;

/** 최종 검증 결과로 화면과 파일에 공통인 보고서를 만든다. 금융값을 재계산하거나 추정하지 않는다. */
@Component
public class DecisionWorkspaceReport {
    private static final Map<String,String> SECTION_LABELS=Map.ofEntries(
            Map.entry("company_pnl","전사 손익"), Map.entry("organization_pnl","조직별 손익"),
            Map.entry("profit_drivers","계획 대비 변동 기여도"), Map.entry("pnl_waterfall","매출·비용 구성"),
            Map.entry("report_item_breakdown","항목별 손익"), Map.entry("monthly_pnl","월별 손익"),
            Map.entry("goal_preview","목표 대비 전망"), Map.entry("approved_explanations","승인 소명"),
            Map.entry("explanation_overview","전사 소명 현황"), Map.entry("explanation_detail","소명 원문·보완 이력"),
            Map.entry("explanation_trends","소명 추세"), Map.entry("workflow_status","조직별 업무 현황"),
            Map.entry("historical_explanations","과거 소명·기획 검토 의견"), Map.entry("financial_trends","월별 손익 추이"),
            Map.entry("scenario_simulate","가정 시뮬레이션"), Map.entry("scenario_preview","저장 후보 시나리오"),
            Map.entry("submission_comparison","제출 버전 비교"), Map.entry("submission_versions","제출 버전 현황"),
            Map.entry("report_preview","선택 보고서 양식"));
    private static final Set<String> INCOMPLETE=Set.of("UNQUERIED","NOT_RECHECKED","FAILED","PARTIAL");

    /** 목적: 이전 범위 없는 최초 보고서를 조립한다. Args: response 검증 응답, basis 고정 기준, request 현재 요청, revision 새 버전, now 시각. Returns: 공통 보고서. Raises: 없음. Side Effects: 메모리 객체 생성만. */
    public Report compose(Response response, Baseline basis, String request, int revision, Instant now) {
        return compose(response,basis,request,revision,now,null);
    }

    /** 목적: 기존 보고서의 항목을 유지하되 이번 실행에서 다시 확인한 자료만 현재 근거로 조립한다. Args: response 검증 응답, basis 고정 기준, request 현재 요청, revision 새 버전, now 시각, previous 같은 기준의 이전 보고서. Returns: 범위별 확인 상태를 가진 공통 보고서. Raises: IllegalArgumentException 이전 보고서 기준 불일치. Side Effects: 메모리 객체 생성만; 과거 원장·숫자·인용을 복사하지 않는다. */
    public Report compose(Response response, Baseline basis, String request, int revision, Instant now, Report previous) {
        if (previous!=null && !previous.basis().equals(basis)) throw new IllegalArgumentException("다른 기준의 보고서를 합칠 수 없습니다.");
        List<Section> sections=sections(response,basis,revision,now,previous);
        int total = response.brief() == null ? 0 : response.brief().requirements().size();
        int answered = response.brief() == null ? 0 : (int) response.brief().requirements().stream().filter(value -> value.status().equals("ANSWERED")).count();
        int partial = response.brief() == null ? 0 : (int) response.brief().requirements().stream().filter(value -> !value.status().equals("ANSWERED") && !value.findingIds().isEmpty()).count();
        int success = (int) response.observations().stream().filter(value -> value.status().equals("SUCCESS")).count();
        List<String> codes = new ArrayList<>();
        if (response.diagnostics() != null) codes.addAll(response.diagnostics().validationCodes());
        if (!response.status().equals("COMPLETED")) codes.add(response.status());
        if (success < response.observations().size()) codes.add("TOOL_FAILURE");
        if (response.brief() == null) codes.add("NO_VERIFIED_BRIEF");
        if (sections.stream().anyMatch(value -> value.status().equals("NOT_RECHECKED"))) codes.add("REPORT_SCOPE_NOT_RECHECKED");
        if (sections.stream().anyMatch(value -> value.status().equals("UNQUERIED"))) codes.add("MISSING_REPORT_SECTIONS");
        if (sections.stream().anyMatch(value -> value.status().equals("PARTIAL"))) codes.add("PARTIAL_REPORT_SECTIONS");
        if (sections.stream().anyMatch(value -> value.status().equals("FAILED"))) codes.add("FAILED_REPORT_SECTIONS");
        codes.add("SEMANTIC_REVIEW_REQUIRED");
        var quality = new Quality(total,answered,partial,total-answered-partial,response.citations().size(),success,
                response.observations().size()-success,codes.stream().distinct().toList());
        return new Report(UUID.randomUUID().toString(),revision,"전사 손익 검토 보고서",request,basis,now,response,quality,sections);
    }

    /** 목적: 기본 손익과 이전 보고서의 읽기 항목을 새 모델 실행의 재조회 요구로 전달한다. Args: previous 이전 보고서 또는 null. Returns: 중복 없는 읽기 도구명; 내보내기·양식 선택·원장 상세는 제외한다. Raises: 없음. Side Effects: 없음; 도구 호출·업무 실행은 하지 않는다. */
    public List<String> requiredTools(Report previous) {
        var tools=new java.util.LinkedHashSet<>(List.of("company_pnl","organization_pnl"));
        if (previous!=null) for (Section section : previous.sections())
            if (SECTION_LABELS.containsKey(section.tool()) && !section.tool().equals("report_preview")) tools.add(section.tool());
        return List.copyOf(tools);
    }

    /** 목적: 모델 응답 완료와 보고서 항목 확인 완료를 구별한다. Args: report 현재 보고서. Returns: 재확인·조회·상세 확인이 남았으면 true. Raises: 없음. Side Effects: 없음. */
    public boolean incomplete(Report report) { return report.sections().stream().anyMatch(value -> INCOMPLETE.contains(value.status())); }

    /** 목적: 기본·이전·신규 조회 항목의 합집합을 만들고 현재 실행의 범위별 확인 상태를 계산한다. Args: response 현재 검증 원장, basis 기준, revision 현재 버전, now 조립 시각, previous 이전 보고서. Returns: 이전 숫자가 없는 상태 목록. Raises: 없음. Side Effects: 메모리 객체 생성만. */
    private List<Section> sections(Response response,Baseline basis,int revision,Instant now,Report previous) {
        Map<String,Section> prior=new LinkedHashMap<>();
        prior.put("company_pnl",null); prior.put("organization_pnl",null);
        if (previous!=null) for (Section section : previous.sections()) if (!section.tool().equals("report_preview")) prior.put(section.tool(),section);
        for (var call : response.toolCalls()) if (SECTION_LABELS.containsKey(call.tool())) prior.putIfAbsent(call.tool(),null);
        for (Observation observation : response.observations()) if (SECTION_LABELS.containsKey(observation.tool())) prior.putIfAbsent(observation.tool(),null);
        return prior.entrySet().stream().map(entry -> section(entry.getKey(),entry.getValue(),response,basis,revision,now)).toList();
    }

    /** 목적: 도구별 현재 관찰과 이전 확인 시점만으로 공개 상태를 만든다. Args: tool 도구명, previous 이전 항목, response 현재 원장, basis 기준, revision 버전, now 시각. Returns: 새 항목 상태. Raises: 없음. Side Effects: 없음; 원장 밖의 값은 제공하지 않는다. */
    private Section section(String tool,Section previous,Response response,Baseline basis,int revision,Instant now) {
        List<Observation> observations=response.observations().stream().filter(value -> value.tool().equals(tool)).toList();
        List<Observation> successful=observations.stream().filter(value -> value.status().equals("SUCCESS") && sameBasis(value,basis)).toList();
        boolean attempted=!observations.isEmpty() || response.toolCalls().stream().anyMatch(value -> value.tool().equals(tool));
        List<Observation> scope=tool.equals("organization_pnl") ? successful.stream().filter(value -> fullOrganizationScope(value,basis)).toList() : successful;
        String status;
        if (successful.isEmpty()) status=attempted ? "FAILED" : previous!=null && previous.lastVerifiedRevision()!=null ? "NOT_RECHECKED" : "UNQUERIED";
        else if (scope.isEmpty() || successful.size()!=observations.size() || incompletePages(tool,scope)
                || response.toolCalls().stream().anyMatch(value -> value.tool().equals(tool) && !value.status().equals("SUCCESS"))) status="PARTIAL";
        else status=successful.stream().allMatch(value -> empty(tool,value.data())) ? "EMPTY" : "READY";
        Integer lastRevision=successful.isEmpty() ? previous==null ? null : previous.lastVerifiedRevision() : Integer.valueOf(revision);
        Instant lastAt=successful.isEmpty() ? previous==null ? null : previous.lastVerifiedAt() : now;
        return new Section(tool,SECTION_LABELS.getOrDefault(tool,tool),status,successful.stream().map(Observation::id).toList(),lastRevision,lastAt,message(status));
    }

    /** 목적: 현재 고정 기준과 다른 관찰을 보고서의 확인 완료로 표시하지 않는다. Args: observation 관찰, basis 고정 기준. Returns: 기준·기간·저장 분석 범위 일치 여부. Raises: 없음. Side Effects: 없음. */
    private boolean sameBasis(Observation observation,Baseline basis) {
        return observation.basis()!=null && basis.masterId().equals(observation.basis().masterId())
                && basis.year()==observation.basis().year() && basis.month()==observation.basis().baseMonth()
                && observation.basis().analysisId()==null && observation.basis().revision()==null;
    }

    /** 목적: 도구가 명시한 페이지·잘림·완전성 한계를 전체 확인 완료와 구별한다. Args: observation 현재 성공 관찰. Returns: 미조회 상세 또는 절단된 범위가 있으면 true. Raises: 없음. Side Effects: 없음. */
    private boolean limited(Observation observation) {
        JsonNode data=observation.data();
        if (data==null) return false;
        if (Set.of("company_pnl","organization_pnl","pnl_waterfall","profit_drivers").contains(observation.tool())
                && data.hasNonNull("dataStatus") && !data.path("dataStatus").asText().equals("CONFIRMED")) return true;
        if (observation.tool().equals("company_pnl")) {
            for (JsonNode metric : data.path("summary").path("metrics"))
                if (metric.path("missing").asBoolean(false) || !metric.path("actualWon").isTextual() || !metric.path("planDifferenceWon").isTextual()) return true;
            for (JsonNode metric : data.path("kpis"))
                if (!metric.path("actual").isTextual() || !metric.path("vsPlanAmount").isTextual()) return true;
        }
        if (observation.tool().equals("organization_pnl")) {
            if (!data.path("summary").path("missingOrganizationIds").isEmpty()) return true;
            for (JsonNode metric : data.path("summary").path("rankedByOpPlanDifference"))
                if (metric.path("missing").asBoolean(false) || !metric.path("actualWon").isTextual() || !metric.path("planDifferenceWon").isTextual()) return true;
        }
        return data.path("hasMore").asBoolean(false) || data.hasNonNull("nextOffset") || data.path("truncated").asBoolean(false)
                || data.has("complete") && !data.path("complete").asBoolean(true)
                || data.path("summary").path("truncated").asBoolean(false);
    }

    /** 목적: 기본 조직 손익 항목의 전체 범위를 선택 조직 일부의 성공으로 대체하지 않는다. Args: observation 조직 손익 관찰, basis 마스터 조직 수. Returns: 마스터 전체 조직 범위를 조회했으면 true. Raises: 없음. Side Effects: 없음; 조직 금액을 합산하지 않는다. */
    private boolean fullOrganizationScope(Observation observation,Baseline basis) {
        return observation.data()!=null && observation.data().path("summary").path("scopeOrganizationCount").asInt(-1)>=basis.sourceCount();
    }

    /** 목적: 동일 범위의 소명 페이지를 모두 읽었을 때만 페이지 한도를 해소하며 다른 범위·중복·누락을 합치지 않는다. Args: tool 도구, observations 현재 기준 성공 관찰. Returns: 아직 확인하지 못한 범위가 있으면 true. Raises: 없음. Side Effects: 메모리에서 ID와 페이지 구간만 비교; 금액·원장을 합산하지 않는다. */
    private boolean incompletePages(String tool,List<Observation> observations) {
        if (Set.of("approved_explanations","explanation_trends","historical_explanations","financial_trends",
                "report_item_breakdown","explanation_detail").contains(tool)) return incompleteDataPages(tool,observations);
        if (!tool.equals("explanation_overview")) return observations.stream().anyMatch(this::limited);
        Map<String,List<Observation>> groups=new LinkedHashMap<>();
        for (Observation observation : observations) {
            JsonNode data=observation.data();
            if (data==null) continue;
            String key=List.of("masterId","sourceVersion","year","month","comparison","itemYear","itemMonth","itemScenario",
                    "scope","selectedOrganizationId","acceptedCount","reviewingCount","summary","gapTotalWon","classifiedTotalWon","categoryTotals")
                    .stream().map(field -> field+"="+data.path(field)).collect(java.util.stream.Collectors.joining("|"));
            groups.computeIfAbsent(key,ignored -> new ArrayList<>()).add(observation);
        }
        for (List<Observation> pages : groups.values()) {
            if (pages.stream().anyMatch(value -> value.data().path("truncated").asBoolean(false)
                    || value.data().has("complete") && !value.data().path("complete").asBoolean(true))) return true;
            boolean paginated=pages.getFirst().data().has("acceptedCount") && pages.getFirst().data().has("reviewingCount");
            if ((paginated || pages.stream().anyMatch(this::limited)) && !allExplanationPages(pages)) return true;
        }
        return false;
    }

    /** 목적: 원천 조회 완결성과 상세 페이지 확인을 분리해 모든 조회 도구에 동일한 누락 검사를 적용한다. Args: tool 도구, observations 현재 실행의 성공 관찰. Returns: 동일 범위의 원천·페이지가 빠졌으면 true. Raises: 없음. Side Effects: 메모리 검증만; 집계값·금액·원문을 새로 만들지 않는다. */
    private boolean incompleteDataPages(String tool,List<Observation> observations) {
        Map<String,List<JsonNode>> groups=new LinkedHashMap<>();
        for (Observation observation : observations) {
            JsonNode data=observation.data();
            if (data==null) return true;
            if (data.path("truncated").asBoolean(false) || data.has("complete") && !data.path("complete").asBoolean(true)
                    || data.path("sourceLimitMayApply").asBoolean(false)) return true;
            String key=data.hasNonNull("scopeKey") ? data.path("scopeKey").asText() :
                    List.of("masterId","year","baseMonth","month","comparison","organizationId","selectedOrganizationId",
                            "reportItemId","scope","totalScope","knowledgeAsOf","periods","selectedExplanation","source")
                    .stream().map(field -> field+"="+data.path(field)).collect(java.util.stream.Collectors.joining("|"));
            groups.computeIfAbsent(key,ignored -> new ArrayList<>()).add(data);
        }
        for (List<JsonNode> pages : groups.values()) {
            JsonNode first=pages.getFirst();
            if (tool.equals("explanation_detail")) {
                if (!allDataPages(pages,"rounds","roundCount") || !allDataPages(pages,"comparisonRows","comparisonRowCount")
                        || !allDataPages(pages,"evidence","evidenceCount")) return true;
            } else {
                String count=first.has("total") ? "total" : first.has("availableCount") ? "availableCount" : "loadedCount";
                if (first.has(count)) {
                    if (!allDataPages(pages,"items",count)) return true;
                } else if (pages.stream().anyMatch(page -> page.hasNonNull("nextOffset") || page.path("hasMore").asBoolean(false)
                        || page.path("offset").asInt(0)>0)) return true;
            }
        }
        return false;
    }

    /** 목적: 같은 원천 목록의 위치와 식별자를 대조하여 중간 누락·다른 전체 건수·중복 행을 전체 확인으로 처리하지 않는다. Args: pages 동일 범위 관찰, array 목록 필드, count 전체 건수 필드. Returns: 0부터 전체 건수까지 일관된 실제 행이 있으면 true. Raises: 없음. Side Effects: 메모리 인덱스만 생성한다. */
    private boolean allDataPages(List<JsonNode> pages,String array,String count) {
        int total=pages.getFirst().path(count).asInt(-1);
        if (total<0) return false;
        Map<Integer,String> positions=new HashMap<>();
        Set<String> identities=new HashSet<>();
        for (JsonNode page : pages) {
            int offset=page.path("offset").asInt(total==0 ? 0 : -1);
            if (offset<0 || page.path(count).asInt(-1)!=total || !page.path(array).isArray()) return false;
            int index=0;
            for (JsonNode row : page.path(array)) {
                long position=(long)offset+index++;
                if (position>=total) return false;
                String identity=rowIdentity(row);
                String previous=positions.putIfAbsent((int)position,identity);
                if (previous!=null && !previous.equals(identity) || previous==null && !identities.add(identity)) return false;
            }
        }
        if (positions.size()!=total) return false;
        for (int index=0;index<total;index++) if (!positions.containsKey(index)) return false;
        return true;
    }

    /** 목적: 원래 행의 식별자로 서로 다른 페이지의 동일 소명·재무행을 검증한다. Args: row 관찰 원문 행. Returns: 안정 식별자 또는 식별자가 없는 원문 JSON. Raises: 없음. Side Effects: 없음. */
    private String rowIdentity(JsonNode row) {
        for (String field : List.of("rowId","explanationId","id","refId"))
            if (row.hasNonNull(field)) return field+":"+row.path(field).asText();
        if (row.path("facts").hasNonNull("explanationId")) return "explanationId:"+row.path("facts").path("explanationId").asText();
        return row.toString();
    }

    /** 목적: 안정적인 동일 집계의 페이지 구간과 소명 식별자를 대조하여 마지막 페이지만 읽은 경우를 전체 조회로 판단하지 않는다. Args: pages 같은 비교·조직·원천·집계의 소명 관찰. Returns: 첫 위치부터 모든 승인·검토 항목을 중복 없이 읽었으면 true. Raises: 없음. Side Effects: 메모리 집합만 생성한다. */
    private boolean allExplanationPages(List<Observation> pages) {
        JsonNode first=pages.getFirst().data();
        int accepted=first.path("acceptedCount").asInt(-1),reviewing=first.path("reviewingCount").asInt(-1);
        if (accepted<0 || reviewing<0) return false;
        var acceptedIds=new java.util.HashSet<String>(); var reviewingRows=new java.util.HashSet<String>();
        List<int[]> intervals=new ArrayList<>();
        for (Observation page : pages) {
            JsonNode data=page.data();
            int offset=data.path("offset").asInt(-1);
            if (offset<0 || !data.path("items").isArray() || !data.path("reviewing").isArray()) return false;
            for (JsonNode item : data.path("items")) {
                String id=item.path("explanationId").asText("");
                if (id.isBlank()) return false;
                acceptedIds.add(id);
            }
            for (JsonNode item : data.path("reviewing")) reviewingRows.add(item.toString());
            intervals.add(new int[]{offset,offset+Math.max(data.path("items").size(),data.path("reviewing").size())});
        }
        intervals.sort(java.util.Comparator.comparingInt(value -> value[0]));
        int covered=0;
        for (int[] interval : intervals) { if (interval[0]>covered) return false; covered=Math.max(covered,interval[1]); }
        return covered>=Math.max(accepted,reviewing) && acceptedIds.size()==accepted && reviewingRows.size()==reviewing;
    }

    /** 목적: 실제 반환된 빈 목록을 미조회와 구분하되 금액 영은 정상값으로 보존한다. Args: tool 도구명, data 성공 원문. Returns: 확인 가능한 원문이 비어 있으면 true. Raises: 없음. Side Effects: 없음. */
    private boolean empty(String tool,JsonNode data) {
        if (data==null || data.isNull() || data.isContainerNode() && data.isEmpty()) return true;
        if (tool.equals("organization_pnl") && data.path("summary").path("scopeOrganizationCount").isIntegralNumber())
            return data.path("summary").path("scopeOrganizationCount").intValue()==0;
        if (tool.equals("explanation_overview")) return data.path("acceptedCount").asInt(-1)==0 && data.path("reviewingCount").asInt(-1)==0;
        if (Set.of("approved_explanations","historical_explanations","financial_trends","explanation_trends","profit_drivers","report_item_breakdown","submission_versions").contains(tool) && data.path("items").isArray())
            return data.path("items").isEmpty() && data.path("total").asInt(0)==0;
        return false;
    }

    /** 목적: 조회 상태의 사용자 설명을 일관되게 제공한다. Args: status 항목 상태. Returns: 금액을 포함하지 않는 상태 설명. Raises: 없음. Side Effects: 없음. */
    private String message(String status) {
        return switch (status) {
            case "READY" -> "이번 실행에서 확인한 자료입니다.";
            case "EMPTY" -> "이 기준으로 조회했지만 해당 자료가 없습니다.";
            case "PARTIAL" -> "일부 자료만 확인했습니다. 조회 범위와 남은 자료를 확인해 주세요.";
            case "FAILED" -> "조회에 실패했거나 기준이 일치하지 않아 현재 값으로 표시하지 않습니다.";
            case "NOT_RECHECKED" -> "이전 보고서에서 확인했지만 이번 실행에서는 재확인하지 않았습니다. 이전 수치를 현재 값으로 사용하지 않습니다.";
            default -> "아직 조회하지 않은 보고서 항목입니다.";
        };
    }

    /** 목적: 화면의 최종 판단·질문별 상태·정확한 근거를 하나의 XLSX로 내보낸다. Args: report 현재 보고서. Returns: XLSX 바이트. Raises: IllegalStateException 메모리 렌더 오류, IllegalArgumentException 원장 과대. Side Effects: 메모리만 사용; DB·디스크 쓰기 없음. */
    public byte[] export(Report report) {
        try (var book = new XSSFWorkbook(); var bytes = new ByteArrayOutputStream()) {
            Sheet summary = sheet(book,"검토 보고서",new int[]{24,82,40,58});
            row(summary,report.title(),"작성 버전",String.valueOf(report.revision()));
            row(summary,"기준",report.basis().label(),String.valueOf(report.basis().year()),"기준월 "+report.basis().month());
            row(summary,"마스터 ID",report.basis().masterId(),"기준 생성일",report.basis().createdAt().toString());
            row(summary,"검토 시점",report.createdAt().toString(),"실행 상태",report.response().status());
            row(summary,"사용자 요청",report.request());
            row(summary,"결론",report.response().answer());
            Set<String> issueFindings=issueSummary(summary,report.response().brief(),report.response().observations());
            row(summary,"구분","판단","확인 한계","근거 위치");
            if (report.response().brief() != null) for (var finding : report.response().brief().findings()) {
                if (issueFindings.contains(finding.id())) continue;
                row(summary,finding.kind(),finding.text(),finding.uncertainty(),finding.id());
                for (var citation : finding.citations()) row(summary,"인용 원문",citation.quote(),citation.observationId(),citation.path());
            }
            for (String limitation : report.response().limitations()) row(summary,"확인할 조건",limitation);
            row(summary,"검토 필요","원문 일치·산식 검증과 의미·인과 판단의 타당성은 구분됩니다. 조건부 효과는 실현 실적이 아닙니다.");
            Sheet questions = sheet(book,"요청별 검토",new int[]{22,65,25,65,65});
            row(questions,"상태","검토 질문","연결된 판단","부족한 정보","후속 확인");
            if (report.response().brief() != null) for (var value : report.response().brief().requirements())
                row(questions,value.status(),value.question(),String.join(", ",value.findingIds()),value.missingInformation(),value.followUpQuestion());
            Sheet evidence = sheet(book,"조회 원장",new int[]{18,26,72,80});
            row(evidence,"관찰 ID","조회 도구","원본 경로","원본 값 (숫자 문자열 보존)");
            for (var observation : report.response().observations()) {
                row(evidence,observation.id(),observation.tool(),"상태 / 비교 기준",observation.status()+" / "+observation.basis().comparisonBasis());
                row(evidence,observation.id(),observation.tool(),"기준 / 조회시각",observation.basis().masterId()+" / "+observation.basis().capturedAt());
                flatten(evidence,observation.id(),observation.tool(),"/data",observation.data());
                for (String warning : observation.warnings()) row(evidence,observation.id(),observation.tool(),"주의",warning);
            }
            Sheet quality = sheet(book,"품질 진단",new int[]{35,90});
            row(quality,"요청 항목",String.valueOf(report.quality().requirements()));
            row(quality,"근거 연결 완료",String.valueOf(report.quality().answered()));
            row(quality,"부분 근거 / 미해결",report.quality().partial()+" / "+report.quality().unanswered());
            row(quality,"성공 / 실패 조회",report.quality().successfulTools()+" / "+report.quality().failedTools());
            row(quality,"인용 수",String.valueOf(report.quality().citations()));
            row(quality,"진단 코드",String.join(", ",report.quality().codes()));
            if (report.response().diagnostics()!=null) {
                row(quality,"종료 사유",report.response().diagnostics().completionReason());
                row(quality,"모델 호출 수",String.valueOf(report.response().diagnostics().modelCalls()));
                row(quality,"실행 시간(ms)",String.valueOf(report.response().diagnostics().elapsedMs()));
            }
            Sheet coverage=sheet(book,"보고서 확인 범위",new int[]{26,20,60,25,35,90});
            row(coverage,"항목","현재 확인 상태","이번 실행 근거","마지막 확인 버전","마지막 확인 시각","설명");
            for (Section section : report.sections()) row(coverage,section.label(),section.status(),String.join(", ",section.observationIds()),
                    section.lastVerifiedRevision()==null ? "" : section.lastVerifiedRevision().toString(),
                    section.lastVerifiedAt()==null ? "" : section.lastVerifiedAt().toString(),section.message());
            financeSummary(book,report);
            historicalFinanceSummary(book,report);
            book.write(bytes);
            return bytes.toByteArray();
        } catch (IOException exception) { throw new IllegalStateException("보고서를 내보내지 못했습니다.",exception); }
    }

    /** 목적: 첫 시트에서 핵심 논점의 사실·조직 회신·기록 의견·AI 검토 초안을 이어 보여준다.
     * Args: sheet 첫 보고 시트, brief 검증 설명, observations 현재 원장.
     * Returns: 이미 논점에 표시한 설명 ID. Raises: 셀 길이·행 상한 초과.
     * Side Effects: 메모리 시트만 수정하며 실제 기획팀 의견과 AI 초안을 합쳐 쓰지 않는다. */
    private Set<String> issueSummary(Sheet sheet,Brief brief,List<Observation> observations) {
        if (brief==null || brief.issues()==null || brief.issues().isEmpty()) return Set.of();
        Map<String,Finding> findings=new HashMap<>(); brief.findings().forEach(finding -> findings.put(finding.id(),finding));
        List<DecisionIssueEvidence.Source> explanations=DecisionIssueEvidence.sources(observations);
        Set<String> used=new HashSet<>();
        for (Issue issue : brief.issues()) {
            row(sheet,"핵심 논점",issue.title(),"논점 ID",issue.id());
            List<Citation> refs=new ArrayList<>();
            for (String id : issue.factFindingIds()) {
                Finding finding=findings.get(id); if (finding==null) continue;
                used.add(id); refs.addAll(finding.citations());
                row(sheet,"확인된 사실",finding.text(),finding.uncertainty(),finding.id());
                for (Citation citation : finding.citations()) row(sheet,"사실 근거",citation.quote(),citation.observationId(),citation.path());
            }
            Finding opinion=issue.opinionFindingId()==null ? null : findings.get(issue.opinionFindingId());
            if (opinion!=null) refs.addAll(opinion.citations());
            for (String id : issue.explanationIds()) {
                var source=DecisionIssueEvidence.matching(id,refs,explanations);
                if (source==null) continue;
                row(sheet,"조직 소명",source.label(),source.period(),source.id());
                row(sheet,"조직 회신 원문",source.answer(),source.observationId());
                if (source.reviewNote()!=null && !source.reviewNote().isBlank())
                    row(sheet,"PLANNER".equals(source.reviewerRole()) ? "기획팀 기록 의견" : "기록된 검토 의견",
                            source.reviewNote(),source.reviewerName(),source.observationId());
                else row(sheet,"현재 소명의 검토 의견","현재 소명 회차에 별도 검토 의견이 없습니다. 이전 소명 의견과 구분합니다.");
                if(source.inheritedReview()!=null) {
                    JsonNode inherited=source.inheritedReview();
                    row(sheet,"이전 소명 검토 의견",inherited.path("reviewNote").asText(),inherited.path("reviewerName").asText(),
                            inherited.path("reviewedAt").asText(),"원 소명 "+inherited.path("sourceExplanationId").asText());
                }
            }
            if (issue.explanationIds().isEmpty()) row(sheet,"조직 소명","이번 논점에 연결해 확인한 소명이 없습니다. 전체 소명이 없다는 뜻은 아닙니다.");
            if (opinion!=null) {
                used.add(opinion.id()); row(sheet,"기획 검토 의견 · AI 초안",opinion.text(),opinion.uncertainty(),opinion.id());
                for (Citation citation : opinion.citations()) row(sheet,"검토 초안 근거",citation.quote(),citation.observationId(),citation.path());
            } else row(sheet,"기획 검토 의견 · AI 초안","근거에 따른 검토 의견을 아직 작성하지 못했습니다.");
            row(sheet,"연결 범위","소명은 해당 조직·기간의 회신이며 연간 이익 차이의 확정 원인이나 승인된 개선 효과가 아닙니다.");
        }
        return Set.copyOf(used);
    }

    /** 목적: 원장의 핵심 손익값을 비교 기준별로 분리한 읽기 쉬운 표로 내보낸다. Args: book 메모리 파일, report 현재 보고서. Returns: 없음. Raises: 셀 길이·행 수 초과. Side Effects: 메모리 시트 생성만; 금액 합산·역산·반올림은 하지 않는다. */
    private void financeSummary(Workbook book,Report report) {
        Sheet sheet=sheet(book,"손익 요약",new int[]{27,34,26,26,26,26,20,55,65});
        row(sheet,"손익 핵심 수치","금액 단위: 원 · 원본 문자열 보존",report.basis().label());
        row(sheet,"기준 구분","HOME의 확정 연간 계획 비교와 동일 제출본의 PLAN 비교는 서로 다른 기준입니다. 합산하거나 서로 대체하지 않습니다.");
        row(sheet,"조회 범위","현재 실행에서 확인한 값만 포함합니다. 비어 있는 값은 제공되지 않은 값이며 영으로 보지 않습니다.");
        for (Observation observation : report.response().observations()) {
            if (!observation.status().equals("SUCCESS") || !sameBasis(observation,report.basis()) || observation.data()==null) continue;
            JsonNode data=observation.data(); String tool=observation.tool();
            if (!Set.of("company_pnl","organization_pnl","report_item_breakdown","pnl_waterfall").contains(tool)) continue;
            row(sheet,SECTION_LABELS.get(tool),"연간 전망: 누적 실적 + 잔여 기간 추정",observation.id(),observation.basis().comparisonBasis());
            row(sheet,"범위 / 유형","항목","전망 / 구성 금액(원)","계획 금액(원)","전망−계획(원)","이익 영향(원)","관찰 ID","원문 경로","비교 기준");
            if (tool.equals("company_pnl")) {
                boolean original=data.path("kpis").isArray();
                JsonNode metrics=original ? data.path("kpis") : data.path("summary").path("metrics");
                for (int index=0;index<metrics.size();index++) {
                    JsonNode item=metrics.get(index);
                    financeRow(sheet,observation,"기준 내 전체 조직",metricLabel(item.path("key").asText()),
                            amount(item.path(original ? "actual" : "actualWon")),"",amount(item.path(original ? "vsPlanAmount" : "planDifferenceWon")),"",
                            (original ? "/data/kpis/" : "/data/summary/metrics/")+index);
                }
            } else if (tool.equals("organization_pnl")) {
                JsonNode organizations=data.path("summary").path("rankedByOpPlanDifference");
                for (int index=0;index<organizations.size();index++) {
                    JsonNode item=organizations.get(index);
                    financeRow(sheet,observation,item.path("organization").path("name").asText(),"영업이익",
                            amount(item.path("actualWon")),"",amount(item.path("planDifferenceWon")),"","/data/summary/rankedByOpPlanDifference/"+index);
                }
            } else if (tool.equals("report_item_breakdown")) {
                JsonNode items=data.path("items");
                for (int index=0;index<items.size();index++) {
                    JsonNode item=items.get(index),facts=item.path("facts");
                    financeRow(sheet,observation,metricLabel(facts.path("kind").asText()),item.path("label").asText(),
                            amount(facts.path("forecastWon")),amount(facts.path("planWon")),amount(facts.path("varianceWon")),amount(facts.path("profitImpactWon")),"/data/items/"+index+"/facts");
                }
            } else {
                JsonNode steps=data.path("steps");
                for (int index=0;index<steps.size();index++) {
                    JsonNode item=steps.get(index);
                    financeRow(sheet,observation,item.path("kind").asText(),item.path("name").asText(),amount(item.path("amount")),"","","","/data/steps/"+index);
                }
                row(sheet,"구성표 해석","TOTAL은 총액, DEDUCTION은 비용 구성입니다. 계획 대비 차이 또는 새 개선 효과가 아닙니다. 총액·하위 항목을 중복 합산하지 않습니다.");
            }
        }
    }

    /** 목적: 과거 확정 실적·고정 계획의 서버 집계를 현재 전망과 다른 시트에 내보낸다.
     * Args: book 메모리 파일, report 현재 검증 보고서. Returns: 없음.
     * Raises: IllegalArgumentException 원천 계약 또는 동일 범위 집계 불일치, 셀·행 상한 초과.
     * Side Effects: 메모리 시트만 생성하며 페이지 금액·현재 전망을 합산하지 않는다. */
    private void historicalFinanceSummary(Workbook book,Report report) {
        Map<String,List<Observation>> groups=new LinkedHashMap<>();
        for (Observation observation : report.response().observations()) {
            if (!observation.tool().equals("financial_trends") || !observation.status().equals("SUCCESS") || !sameBasis(observation,report.basis())) continue;
            JsonNode data=observation.data(); validateHistoryData(data,report.basis());
            List<Observation> pages=groups.computeIfAbsent(data.path("scopeKey").textValue(),ignored -> new ArrayList<>());
            if (!pages.isEmpty() && !sameHistorySummary(pages.getFirst().data(),data))
                throw new IllegalArgumentException("같은 과거 조회 범위의 집계가 일치하지 않아 파일을 만들지 않았습니다. 다시 조회해 주세요.");
            pages.add(observation);
        }
        if (groups.isEmpty()) return;
        Sheet sheet=sheet(book,"과거 확정 손익",new int[]{15,18,27,25,25,25,25,25,25,25,12,12,16,16,24,24,20,54});
        row(sheet,"과거 확정 손익","금액 단위: 원 · 서버 집계의 원본 문자열 보존");
        row(sheet,"현재 재무 기준",report.basis().label(),report.basis().year()+"-"+String.format("%02d",report.basis().month()));
        row(sheet,"해석 범위","과거 월별 확정 ACTUAL과 당시 master_source에 고정된 PLAN입니다. 현재 연간 전망과 더하거나 페이지별 합계를 중복 합산하지 않습니다.");
        row(sheet,"미확인 값","빈 금액은 미확인 값이며 0이 아닙니다. 집계 범위와 개별 원문 조회 범위는 별개입니다.");
        for (List<Observation> pages : groups.values()) {
            Observation source=pages.getFirst(); JsonNode data=source.data();
            String scope=data.path("selectedOrganizationId").isNull() ? "기준본에 포함된 전체 조직" : "선택 조직 ID "+data.path("selectedOrganizationId").asText();
            row(sheet,"조회 기간",data.path("fromMonth").textValue(),data.path("toMonth").textValue(),scope);
            row(sheet,"지식 기준 시각",data.path("knowledgeAsOf").textValue(),"원천 완전성",data.path("complete").asBoolean() ? "범위 충족" : "일부 기간·조직 또는 금액 미확인");
            row(sheet,"조회 범위 ID",data.path("scopeKey").textValue());
            row(sheet,"집계 구분","기간","조직 범위","실적 매출(원)","실적 비용(원)","실적 영업이익(원)","계획 매출(원)","계획 비용(원)","계획 영업이익(원)",
                    "이익 계획 차이(원)","확인 월 수","조직 수","원천 행 수","금액 누락 행 수","집계 범위","전체 원천 상태","관찰 ID","원문 경로");
            historyTotalRows(sheet,source,scope,"annualTotals",true);
            historyTotalRows(sheet,source,scope,"monthlyTotals",false);
            if (data.path("summary").path("annualTotals").isEmpty() && data.path("summary").path("monthlyTotals").isEmpty())
                row(sheet,"집계 없음","조회한 범위의 확정 손익 집계가 없습니다. 영 금액을 의미하지 않습니다.",source.id(),"/data/summary");
            row(sheet,"원문 페이지","전체 범위의 집계는 위 표에 한 번만 표시했습니다. 아래는 개별 원문 조회 내역이며 합계가 아닙니다.");
            row(sheet,"관찰 ID","시작 위치(offset)","반환 행 수","전체 대상 행 수","다음 페이지","원문 목록 경로");
            for (Observation page : pages) row(sheet,page.id(),page.data().path("offset").asText(),page.data().path("returned").asText(),page.data().path("total").asText(),
                    page.data().path("hasMore").asBoolean() ? "있음" : "없음","/data/items");
        }
    }

    /** 목적: 과거 표가 현재 재무 기준·실제 조회 기간·정확한 페이지 계약에 연결됐는지 확인한다.
     * Args: data 과거 손익 원문, basis 보고서 고정 기준. Returns: 없음.
     * Raises: IllegalArgumentException 범위·페이지·집계 계약 불일치. Side Effects: 메모리 검증만 수행한다. */
    private void validateHistoryData(JsonNode data,Baseline basis) {
        if (data==null || !data.isObject() || !data.path("scopeKey").isTextual() || data.path("scopeKey").textValue().isBlank()
                || !data.path("basisMasterId").isTextual() || !data.path("basisMasterId").asText().equals(basis.masterId()) || !data.path("scope").asText().equals("FIXED_MASTER_ORGANIZATIONS_HISTORY")
                || !data.path("unit").asText().equals("KRW") || !data.path("complete").isBoolean() || !data.path("periods").isArray()
                || !data.has("selectedOrganizationId") || !(data.path("selectedOrganizationId").isNull()
                    || data.path("selectedOrganizationId").isTextual() && data.path("selectedOrganizationId").textValue().matches("[1-9][0-9]*"))
                || !data.path("items").isArray() || !nonnegativeCount(data.path("offset")) || !nonnegativeCount(data.path("returned"))
                || !nonnegativeCount(data.path("total")) || !nonnegativeCount(data.path("limit")) || !data.path("hasMore").isBoolean())
            throw invalidHistory();
        YearMonth from=historyMonth(data.path("fromMonth")),to=historyMonth(data.path("toMonth"));
        if (from.isAfter(to) || to.isAfter(YearMonth.of(basis.year(),basis.month()))) throw invalidHistory();
        try { OffsetDateTime.parse(data.path("knowledgeAsOf").asText()); }
        catch (java.time.format.DateTimeParseException exception) { throw invalidHistory(); }
        long end=(long)data.path("offset").intValue()+data.path("returned").intValue();
        boolean more=end<data.path("total").intValue();
        if (data.path("returned").intValue()!=data.path("items").size() || data.path("returned").intValue()>data.path("limit").intValue()
                || end>data.path("total").intValue() || more!=data.path("hasMore").asBoolean()
                || (more ? !nonnegativeCount(data.path("nextOffset")) || data.path("nextOffset").longValue()!=end : !data.path("nextOffset").isNull()))
            throw invalidHistory();
        int expectedOrganizations=data.path("selectedOrganizationId").isNull() ? basis.sourceCount() : 1;
        validateHistoryTotals(data.path("summary").path("annualTotals"),true,from,to,expectedOrganizations);
        validateHistoryTotals(data.path("summary").path("monthlyTotals"),false,from,to,expectedOrganizations);
    }

    /** 목적: 연·월 집계의 기간·누락·정밀 금액을 검증해 부분 합계를 전체 연간 실적으로 표시하지 않는다.
     * Args: totals 서버 집계 배열, annual 연간 여부, from/to 조회 기간, expectedOrganizations 요청 조직 수. Returns: 없음.
     * Raises: IllegalArgumentException 중복·범위·금액·완전성 오류. Side Effects: 검증만 하며 금액을 재계산하지 않는다. */
    private void validateHistoryTotals(JsonNode totals,boolean annual,YearMonth from,YearMonth to,int expectedOrganizations) {
        if (!totals.isArray()) throw invalidHistory();
        Set<String> seen=new HashSet<>();
        for (JsonNode value : totals) {
            if (!nonnegativeCount(value.path("year")) || value.path("year").intValue()<from.getYear() || value.path("year").intValue()>to.getYear()
                    || !value.path("fullPeriodCoverage").isBoolean()) throw invalidHistory();
            for (String key : List.of("monthCount","organizationCount","rowCount","missingAmountCount")) if (!nonnegativeCount(value.path(key))) throw invalidHistory();
            int year=value.path("year").intValue();
            if (!annual && (!nonnegativeCount(value.path("month")) || value.path("month").intValue()<1 || value.path("month").intValue()>12)) throw invalidHistory();
            YearMonth month=YearMonth.of(year,annual ? 1 : value.path("month").intValue());
            if (!annual && (month.isBefore(from) || month.isAfter(to))) throw invalidHistory();
            String key=annual ? String.valueOf(year) : month.toString(); if (!seen.add(key)) throw invalidHistory();
            boolean missing=false;
            for (String field : List.of("actualRevenueWon","actualCostWon","actualProfitWon","planRevenueWon","planCostWon","planProfitWon","profitDifferenceWon")) {
                JsonNode amountNode=value.path(field);
                if (amountNode.isMissingNode() || !amountNode.isNull() && amount(amountNode).isEmpty()) throw invalidHistory();
                missing|=amountNode.isNull();
            }
            if (value.path("monthCount").intValue()>(annual ? 12 : 1) || value.path("fullPeriodCoverage").asBoolean()
                    && (missing || value.path("missingAmountCount").intValue()!=0 || value.path("monthCount").intValue()!=(annual ? 12 : 1)
                    || value.path("organizationCount").intValue()!=expectedOrganizations
                    || value.path("rowCount").longValue()!=(long)expectedOrganizations*(annual ? 12 : 1)
                    || annual && (month.isBefore(from) || YearMonth.of(year,12).isAfter(to)))) throw invalidHistory();
        }
    }

    /** 목적: 동일 scopeKey의 다른 페이지가 같은 전체 집계와 조회 조건을 보존하는지 검사한다.
     * Args: first 첫 페이지, next 다음 관찰. Returns: 페이지 위치를 제외한 범위·집계 일치 여부.
     * Raises: 없음. Side Effects: JSON 메모리 비교만 수행한다. */
    private boolean sameHistorySummary(JsonNode first,JsonNode next) {
        return List.of("fromMonth","toMonth","basisMasterId","scope","selectedOrganizationId","reportItemId","knowledgeAsOf","unit","summary","periods","complete","total")
                .stream().allMatch(field -> first.path(field).equals(next.path(field)));
    }

    /** 목적: 검증한 연·월 집계의 모든 금액·확인 범위·원문 경로를 원형 그대로 기록한다.
     * Args: sheet 대상 시트, source 대표 관찰, scope 조직 범위, field 집계 배열 이름, annual 연간 여부.
     * Returns: 없음. Raises: 셀·행 수 초과. Side Effects: 메모리 행만 만들며 금액 계산이나 수식 실행은 없다. */
    private void historyTotalRows(Sheet sheet,Observation source,String scope,String field,boolean annual) {
        JsonNode data=source.data(),totals=data.path("summary").path(field);
        for (int index=0;index<totals.size();index++) {
            JsonNode value=totals.get(index);
            row(sheet,annual ? "연간" : "월간",value.path("year").asText()+"년"+(annual ? "" : " "+value.path("month").asText()+"월"),scope,
                    amount(value.path("actualRevenueWon")),amount(value.path("actualCostWon")),amount(value.path("actualProfitWon")),
                    amount(value.path("planRevenueWon")),amount(value.path("planCostWon")),amount(value.path("planProfitWon")),amount(value.path("profitDifferenceWon")),
                    value.path("monthCount").asText(),value.path("organizationCount").asText(),value.path("rowCount").asText(),value.path("missingAmountCount").asText(),
                    value.path("fullPeriodCoverage").asBoolean() ? "범위 충족" : "일부 기간·조직 또는 금액 미확인",
                    data.path("complete").asBoolean() ? "범위 충족" : "일부 기간·조직 또는 금액 미확인",source.id(),"/data/summary/"+field+"/"+index);
        }
    }

    /** 목적: 과거 API 연월 형식을 일관되게 검사한다. Args: node 연월 원문. Returns: 검증 연월.
     * Raises: IllegalArgumentException 연월 오류. Side Effects: 없음. */
    private YearMonth historyMonth(JsonNode node) {
        if (!node.isTextual() || !node.textValue().matches("[0-9]{4}-(0[1-9]|1[0-2])")) throw invalidHistory();
        return YearMonth.parse(node.textValue());
    }

    /** 목적: 페이지·집계 건수의 비음수 정수만 허용한다. Args: node 원문 건수. Returns: 유효 여부.
     * Raises: 없음. Side Effects: 없음. */
    private boolean nonnegativeCount(JsonNode node) { return node.isIntegralNumber() && node.canConvertToInt() && node.intValue()>=0; }

    /** 목적: 원문 없이 내보내기 계약 실패를 설명한다. Args: 없음. Returns: 고정 오류.
     * Raises: 없음. Side Effects: 없음. */
    private IllegalArgumentException invalidHistory() { return new IllegalArgumentException("과거 손익의 기간·범위·금액 계약을 확인하지 못해 파일을 만들지 않았습니다."); }

    /** 목적: 정확한 원문 금융값과 출처를 같은 행에 둔다. Args: sheet 대상, observation 원문, scope 범위, label 항목, actual 전망·구성액, plan 계획액, variance 차이, impact 이익 영향, path 원문 경로. Returns: 없음. Raises: 셀 길이·행 수 초과. Side Effects: 메모리 행 생성만. */
    private void financeRow(Sheet sheet,Observation observation,String scope,String label,String actual,String plan,String variance,String impact,String path) {
        row(sheet,scope,label,actual,plan,variance,impact,observation.id(),path,observation.basis().comparisonBasis());
    }

    /** 목적: 숫자 문자열만 원형 그대로 내보내고 누락을 빈 칸으로 남긴다. Args: value 원문 금액. Returns: 검증된 십진 문자열 또는 빈 문자열. Raises: 없음. Side Effects: 없음; 금융 계산·문자열 정규화 없음. */
    private String amount(JsonNode value) {
        return value.isTextual() && value.textValue().matches("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?") ? value.textValue() : "";
    }

    /** 목적: 이미 지정된 지표 유형에 한국어 표시명을 붙인다. Args: key 원문 지표 코드. Returns: 표시명 또는 원 코드. Raises: 없음. Side Effects: 없음. */
    private String metricLabel(String key) { return switch (key) { case "REVENUE" -> "매출"; case "COST" -> "영업비용"; case "OP" -> "영업이익"; default -> key; }; }

    /** 목적: 인쇄와 읽기에 맞춘 표를 초기화한다. Args: book 메모리 통합문서, name 시트명, widths 열 너비. Returns: 초기 시트. Raises: POI 형식 오류. Side Effects: 메모리 통합문서 수정만. */
    private Sheet sheet(Workbook book, String name, int[] widths) {
        Sheet sheet = book.createSheet(name);
        for (int i=0;i<widths.length;i++) sheet.setColumnWidth(i,widths[i]*256);
        sheet.createFreezePane(0,1); sheet.setFitToPage(true);
        sheet.getPrintSetup().setLandscape(true); sheet.getPrintSetup().setPaperSize(PrintSetup.A4_PAPERSIZE);
        sheet.getPrintSetup().setFitWidth((short)1); sheet.getPrintSetup().setFitHeight((short)0);
        return sheet;
    }

    /** 목적: 원본 값을 수식·부동소수점으로 바꾸지 않고 기록한다. Args: sheet 시트, values 정확한 문자열들. Returns: 없음. Raises: IllegalArgumentException 원장 크기 초과. Side Effects: 메모리 행 생성만. */
    private void row(Sheet sheet, String... values) {
        if (sheet.getPhysicalNumberOfRows()>=30000) throw new IllegalArgumentException("보고서 근거가 너무 많습니다. 검토 범위를 좁혀 주세요.");
        Row row = sheet.createRow(sheet.getPhysicalNumberOfRows());
        for (int i=0;i<values.length;i++) {
            String value = values[i] == null ? "" : values[i];
            if (value.length()>32767) throw new IllegalArgumentException("단일 근거가 파일 셀 한도를 초과했습니다. 근거 범위를 좁혀 주세요.");
            row.createCell(i,CellType.STRING).setCellValue(value);
        }
    }

    /** 목적: 각 값의 원장 JSON 경로를 보존해 근거를 펼친다. Args: sheet 시트, id 관찰 ID, tool 도구, path 경로, node 원문. Returns: 없음. Raises: 원장 크기 오류. Side Effects: 메모리 행 생성만. */
    private void flatten(Sheet sheet, String id, String tool, String path, JsonNode node) {
        if (node == null || node.isNull()) { row(sheet,id,tool,path,"null"); return; }
        if (node.isContainerNode() && node.isEmpty()) { row(sheet,id,tool,path,node.toString()); return; }
        if (node.isObject()) {
            node.fields().forEachRemaining(entry -> flatten(sheet,id,tool,path+"/"+entry.getKey().replace("~","~0").replace("/","~1"),entry.getValue()));
        } else if (node.isArray()) {
            for (int i=0;i<node.size();i++) flatten(sheet,id,tool,path+"/"+i,node.get(i));
        } else row(sheet,id,tool,path,node.asText());
    }
}
