package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.skala.backend.domain.dashboard.service.HomeQueryService;
import io.skala.backend.domain.report.service.ReportExplanationService;
import io.skala.backend.domain.review.service.ReviewEvidenceService;
import io.skala.backend.domain.review.service.ReviewItemQueryService;
import io.skala.backend.domain.review.value.GapComparisonType;
import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/** 소명 심층 조회·다기간 비교·업무 현황·저장 없는 가정 계산을 기존 업무 기능에 연결한다. */
@Service
@RequiredArgsConstructor
public class DecisionBusinessTools {
    private static final Set<String> NAMES = Set.of("explanation_detail", "explanation_trends", "historical_explanations", "financial_trends", "workflow_status", "scenario_simulate");
    private static final Set<String> COMPARISONS = Set.of("ACTUAL_VS_PLAN", "ACTUAL_VS_PREVIOUS", "ESTIMATE_VS_PREVIOUS", "ESTIMATE_VS_PLAN");
    private final DecisionBusinessReadStore store;
    private final DecisionBaselineLoader baselines;
    private final DecisionScenarioCalculator calculator;
    private final ReviewItemQueryService reviewItems;
    private final ReviewEvidenceService reviewEvidence;
    private final HomeQueryService home;
    private final DecisionAssistantJson json;

    /** 목적: 이 서비스가 소유하는 도구를 판별한다. Args: tool 도구 이름.
     * Returns: 지원 여부. Raises: 없음. Side Effects: 없음. */
    public boolean supports(String tool) { return NAMES.contains(tool); }

    /** 목적: 새 도구의 인자를 허용 목록·정밀 금액·범위로 검증한다.
     * Args: tool 지원 도구, input 객체. Returns: 기본값을 적용한 정규 인자.
     * Raises: IllegalArgumentException 형식·범위 오류. Side Effects: 입력 사본만 변경. */
    public JsonNode normalize(String tool, JsonNode input) {
        ObjectNode args = input.deepCopy();
        fields(args, switch (tool) {
            case "explanation_detail" -> Set.of("explanationId", "offset", "limit");
            case "explanation_trends" -> Set.of("organizationId", "reportItemId", "comparison", "months", "offset", "limit");
            case "historical_explanations" -> Set.of("organizationId", "reportItemId", "months", "endMonth", "sourceType", "offset", "limit");
            case "financial_trends" -> Set.of("organizationId", "months", "endMonth", "offset", "limit");
            case "workflow_status" -> Set.of("organizationId");
            case "scenario_simulate" -> Set.of("targetProfitEok", "targetYear", "protectedCategories", "candidates");
            default -> throw invalid();
        });
        for (String id : List.of("organizationId", "reportItemId")) if (args.has(id)) identifier(args.get(id));
        if (tool.equals("explanation_detail")) identifier(args.get("explanationId"));
        if (tool.startsWith("explanation_") || tool.equals("historical_explanations") || tool.equals("financial_trends")) {
            integer(args, "offset", 0, 0, 1000000);
            integer(args, "limit", tool.equals("explanation_detail") ? 10 : 50, 1, tool.equals("explanation_detail") ? 20 : tool.equals("financial_trends") ? 200 : 100);
        }
        if (tool.equals("historical_explanations") || tool.equals("financial_trends")) {
            integer(args, "months", 36, 1, 60);
            if (args.has("endMonth") && (!args.get("endMonth").isTextual() || !args.get("endMonth").textValue().matches("[2-9][0-9]{3}-(0[1-9]|1[0-2])"))) throw invalid();
        }
        if (tool.equals("historical_explanations")) {
            if (!args.has("sourceType")) args.put("sourceType","MONTHLY");
            if (!args.get("sourceType").isTextual() || !Set.of("MONTHLY","ANNUAL_PLAN","ALL_CONFIRMED").contains(args.get("sourceType").textValue())) throw invalid();
        }
        if (tool.equals("explanation_trends")) {
            integer(args, "months", 12, 1, 36);
            if (!args.has("comparison")) args.put("comparison", "ACTUAL_VS_PLAN");
            if (!args.get("comparison").isTextual() || !COMPARISONS.contains(args.get("comparison").textValue())) throw invalid();
        }
        if (tool.equals("scenario_simulate")) {
            args.put("targetProfitEok", decimal(args.get("targetProfitEok"), true));
            integer(args, "targetYear", null, 2000, 9999);
            JsonNode protectedValues = args.get("protectedCategories"), candidates = args.get("candidates");
            if (protectedValues == null || !protectedValues.isArray() || protectedValues.size() > 2
                    || candidates == null || !candidates.isArray() || candidates.isEmpty() || candidates.size() > 10) throw invalid();
            Set<String> protectedNames = new HashSet<>(), ids = new HashSet<>();
            for (JsonNode item : protectedValues) if (!item.isTextual() || !Set.of("HEADCOUNT", "RND").contains(item.textValue()) || !protectedNames.add(item.textValue())) throw invalid();
            for (JsonNode item : candidates) {
                fields(item, Set.of("id", "organizationId", "title", "type", "amountEok", "contributionMarginPercent", "implementationCostEok",
                        "embeddedEffectEok", "recognitionMonth", "category", "duplicateGroup", "assumptionNote"));
                text(item.get("id"), 100, false); identifier(item.get("organizationId")); text(item.get("title"), 200, false);
                text(item.get("duplicateGroup"), 100, true); text(item.get("assumptionNote"), 1000, false);
                if (!ids.add(item.get("id").textValue()) || !Set.of("REVENUE", "NET_PROFIT").contains(item.path("type").asText())) throw invalid();
                try { Category.valueOf(item.path("category").asText()); } catch (IllegalArgumentException error) { throw invalid(); }
                ObjectNode candidate = (ObjectNode) item;
                for (String amount : List.of("amountEok", "implementationCostEok", "embeddedEffectEok")) candidate.put(amount, decimal(item.get(amount), amount.equals("amountEok")));
                if (item.get("type").textValue().equals("REVENUE")) {
                    String margin = decimal(item.get("contributionMarginPercent"), false);
                    if (new BigDecimal(margin).scale() > 6 || new BigDecimal(margin).compareTo(new BigDecimal("100")) > 0) throw invalid();
                    candidate.put("contributionMarginPercent", margin);
                } else {
                    if (item.hasNonNull("contributionMarginPercent")) throw invalid();
                    candidate.putNull("contributionMarginPercent");
                }
                integer(candidate, "recognitionMonth", null, 1, 24);
            }
        }
        return json.canonical(args);
    }

    /** 목적: 이미 조회한 수락 소명의 실제 검토항목·회차·원천 셀을 기존 권한 서비스로 읽는다.
     * Args: run 고정 실행, args 소명 ID와 페이지.
     * Returns: 원문·이력·원천 셀 및 사용자 확인용 업무 링크. Raises: ToolFailure 미관찰·원천 변경·잘못된 페이지.
     * Side Effects: DB 읽기만. 요청·회신·판단을 저장하지 않는다. */
    public DecisionAssistantTools.ToolValue detail(DecisionAssistantGateway.Run run, JsonNode args) {
        String id = args.get("explanationId").textValue();
        List<String> sources = detailSources(run, id);
        var link = store.explanation(id, sources);
        if (link == null || run.snapshot.organizations().stream().noneMatch(org -> org.id().equals(link.organizationId())))
            throw new DecisionAssistantTools.ToolFailure("현재 실행에서 읽은 수락 소명의 원천을 확인할 수 없습니다. 소명 현황을 다시 조회해 주세요.");
        var detail = reviewItems.detail(Long.parseLong(link.reviewItemId()), run.actor);
        var evidence = reviewEvidence.evidence(Long.parseLong(link.reviewItemId()), run.actor);
        if (detail.explanations().stream().noneMatch(item -> item.id().equals(id) && "ACCEPTED".equals(String.valueOf(item.verdict()))))
            throw new DecisionAssistantTools.ToolFailure("선택한 소명의 수락 상태가 바뀌었습니다. 다시 조회해 주세요.");
        int offset = args.get("offset").intValue(), limit = args.get("limit").intValue();
        int total = Math.max(detail.explanations().size(), Math.max(detail.rows().size(), evidence.items().size()));
        if (offset > total) throw new DecisionAssistantTools.ToolFailure("소명 상세 페이지 범위를 벗어났습니다.");
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("explanationId", id); data.put("source", link); data.put("path", detail.path()); data.put("summary", detail.summary());
        data.put("previousExplanation", detail.previousExplanation()); data.put("selectedExplanation", detail.explanations().stream().filter(item -> item.id().equals(id)).findFirst().orElseThrow());
        data.put("rounds", detail.explanations().stream().skip(offset).limit(limit).toList());
        data.put("comparisonRows", detail.rows().stream().skip(offset).limit(limit).toList());
        data.put("evidence", evidence.items().stream().skip(offset).limit(limit).toList());
        data.put("roundCount", detail.explanations().size()); data.put("comparisonRowCount", detail.rows().size()); data.put("evidenceCount", evidence.items().size());
        data.put("total", total); data.put("returned", Math.max(0, Math.min(limit, total-offset)));
        data.put("offset", offset); data.put("limit", limit); data.put("nextOffset", offset + limit < total ? offset + limit : null);
        data.put("hasMore", offset + limit < total); data.put("complete", true); data.put("truncated", false);
        data.put("scopeKey", "detail:" + id + ":" + sources);
        data.put("link", Map.of("path", "/planning/gap", "query", Map.of("requestId", link.requestId(), "organizationId", link.organizationId(), "submissionId", link.sourceSubmissionId(), "reviewItemId", link.reviewItemId())));
        return value(data, "실제 관찰한 수락 소명의 고정 제출본과 조회 시점 회차·원천 셀",
                List.of("수락된 회차와 이후 보완·검토 중 회차를 구분합니다. 설명·분류만으로 인과관계나 개선 가능액을 확정하지 않습니다.",
                        "이전 소명과 비교 기준은 기존 업무 API가 제공하는 조회 시점 값입니다. 첨부는 메타데이터만 표시하며 내용은 읽지 않았습니다.",
                        "rounds·comparisonRows·evidence는 각각 같은 offset/limit로 페이지를 나눕니다. nextOffset이 있으면 전체 이력을 읽었다고 표현하지 않습니다."));
    }

    /** 목적: 현재 실행의 실제 소명 관찰에서만 상세 조회용 제출본을 허용한다.
     * Args: run 관찰 원장, id 선택 소명. Returns: 허용 제출본 목록.
     * Raises: ToolFailure 먼저 관찰하지 않은 소명. Side Effects: 없음. */
    private List<String> detailSources(DecisionAssistantGateway.Run run, String id) {
        for (var observation : run.observations) {
            if (!"SUCCESS".equals(observation.status()) || observation.data() == null) continue;
            JsonNode items = observation.data().path("items");
            if (observation.tool().equals("explanation_overview")) {
                for (JsonNode item : items) if (id.equals(item.path("explanationId").asText())) return run.snapshot.sourceSubmissionIds();
            } else if (observation.tool().equals("approved_explanations")) {
                for (JsonNode item : items) if (id.equals(item.path("facts").path("explanationId").asText())) return run.snapshot.sourceSubmissionIds();
            } else if ((observation.tool().equals("explanation_trends") || observation.tool().equals("historical_explanations"))) {
                for (JsonNode item : items) if (id.equals(item.path("explanationId").asText()) && item.path("sourceSubmissionId").isTextual())
                    return List.of(item.get("sourceSubmissionId").textValue());
            }
        }
        throw new DecisionAssistantTools.ToolFailure("먼저 소명 현황이나 추세를 조회하고 실제 반환된 explanationId를 선택해 주세요.");
    }

    /** 목적: 고정 기준월부터 과거 월별 확정본의 소명 및 같은 항목·분류 반복을 비교한다.
     * Args: run 고정 실행, args 범위·월 수·페이지. Returns: 월별 출처·결측·반복 관찰과 소명 원문.
     * Raises: DB 조회·불완전 master 오류. Side Effects: DB 읽기만. */
    public DecisionAssistantTools.ToolValue trends(DecisionAssistantGateway.Run run, JsonNode args) {
        String org = args.path("organizationId").textValue(), reportItem = args.path("reportItemId").textValue();
        GapComparisonType comparison = GapComparisonType.valueOf(args.get("comparison").textValue());
        int offset=args.get("offset").intValue(),limit=args.get("limit").intValue(),total=0;
        List<Map<String, Object>> periods = new ArrayList<>(), items = new ArrayList<>();
        Set<String> allowed = new HashSet<>(); run.snapshot.organizations().forEach(item -> allowed.add(item.id()));
        boolean complete = true;
        var knowledgeAsOf=java.time.OffsetDateTime.ofInstant(run.knowledgeAsOf,java.time.ZoneOffset.UTC);
        for (int index = 0; index < args.get("months").intValue(); index++) {
            YearMonth month = YearMonth.of(run.snapshot.year(), run.snapshot.baseMonth()).minusMonths(index);
            Snapshot snapshot = run.snapshot;
            if (index > 0) {
                var baseline = store.historicalBaseline(month.getYear(), month.getMonthValue(), knowledgeAsOf);
                if (baseline == null) {
                    periods.add(Map.of("year", month.getYear(), "month", month.getMonthValue(), "status", "MISSING_BASELINE")); complete = false; continue;
                }
                snapshot = baselines.load(Long.parseLong(baseline.masterId()));
            }
            var organizations = snapshot.organizations().stream().filter(item -> allowed.contains(item.id()) && (org == null || org.equals(item.id()))).toList();
            snapshot = new Snapshot(snapshot.masterId(), snapshot.masterLabel(), snapshot.year(), snapshot.baseMonth(), snapshot.asOf(), snapshot.sourceSubmissionIds(), organizations, snapshot.baselineProfitWon());
            if (organizations.isEmpty()) {
                periods.add(Map.of("year", month.getYear(), "month", month.getMonthValue(), "masterId", snapshot.masterId(), "status", "MISSING_ORGANIZATION")); complete = false; continue;
            }
            Set<String> present = new HashSet<>(); organizations.forEach(item -> present.add(item.id()));
            List<String> missingOrganizations = allowed.stream().filter(id -> (org == null || org.equals(id)) && !present.contains(id)).sorted().toList();
            if (!missingOrganizations.isEmpty()) complete = false;
            var counted = store.trend(snapshot, comparison, org, reportItem, 0, 0);
            int localOffset=Math.max(0,offset-total),requested=Math.min(limit-items.size(),Math.max(0,counted.total()-localOffset));
            int returned=0;
            if (requested>0) {
                var page=store.trend(snapshot,comparison,org,reportItem,localOffset,requested);
                if (page.total()!=counted.total() || page.items().size()!=requested) complete=false;
                items.addAll(page.items());returned=page.items().size();
            }
            boolean applicable = ReportExplanationService.itemMonthOf(snapshot.year(), snapshot.baseMonth(), comparison) != null;
            periods.add(Map.of("year", month.getYear(), "month", month.getMonthValue(), "masterId", snapshot.masterId(), "masterLabel", snapshot.masterLabel(),
                    "status", applicable ? "AVAILABLE" : "NO_APPLICABLE_PERIOD", "total", counted.total(), "returnedInPage", returned, "missingOrganizationIds", missingOrganizations));
            total+=counted.total();
        }
        if (offset>total) throw new DecisionAssistantTools.ToolFailure("소명 추세 상세 범위를 벗어났습니다.");
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("comparison", comparison.name()); data.put("periods", periods); data.put("complete", complete);
        data.put("scope", "FIXED_MASTER_ORGANIZATIONS"); data.put("selectedOrganizationId", org); data.put("reportItemId", reportItem);
        data.put("knowledgeAsOf",knowledgeAsOf);data.put("scopeKey","trends:"+run.snapshot.masterId()+":"+knowledgeAsOf+":"+comparison+":"+args.get("months")+":"+org+":"+reportItem);
        data.put("items",items);data.put("total",total);data.put("returned",items.size());data.put("loadedCount",total);
        data.put("offset",offset);data.put("limit",limit);data.put("hasMore",offset+items.size()<total);
        data.put("nextOffset",offset+items.size()<total?offset+items.size():null);data.put("truncated",false);
        var repetitions=repetitions(items);data.put("repetitions",repetitions);data.put("repetitionCount",repetitions.size());data.put("repetitionScope","CURRENT_PAGE");
        return value(data,"고정 조직·기준월 이하 월별 확정본의 Gap 소명, 실행 시작시각까지 발행된 과거 원천",
                List.of("현재 숫자 기준은 고정하며 과거 근거의 지식 기준은 knowledgeAsOf입니다. 늦게 발행된 과거 수정본은 원천 masterId로 구분합니다.",
                        "total은 전체 범위 건수이며 items는 실제 SQL 페이지입니다. hasMore이면 nextOffset으로 이어 읽습니다.",
                        "반복은 현재 페이지에서 같은 조직·항목·분류가 여러 월에 보인다는 뜻입니다. 동일 사건·인과관계로 확정하지 않습니다.",
                        "Gap 임계치 밖 소명과 비활성 과거 회신까지 검토하려면 historical_explanations를 사용합니다."));
    }

    /** 목적: 현재 손익에 수치를 합산하지 않고 과거 수락 소명·기획팀 검토 의견을 별도 원천으로 읽는다.
     * Args: run 고정 실행, args 기간·조직·항목·페이지. Returns: 원문·전체 건수·분포·원천 누락. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    public DecisionAssistantTools.ToolValue history(DecisionAssistantGateway.Run run,JsonNode args) {
        historyEnd(run,args);
        var known=java.time.OffsetDateTime.ofInstant(run.knowledgeAsOf,java.time.ZoneOffset.UTC);
        var page=store.historicalExplanations(run.snapshot,known,args.get("months").intValue(),args.path("endMonth").textValue(),args.path("organizationId").textValue(),
                args.path("reportItemId").textValue(),args.get("sourceType").textValue(),args.get("offset").intValue(),args.get("limit").intValue());
        return historyValue(run,args,page,"historical_explanations",List.of(
                "과거 확정 원천의 수락 회신 전체입니다. 비활성 검토 항목과 이전 제출 수정본도 보존하며 isLatestSubmission·active·reviewRound로 구분합니다.",
                "동일 사건의 계승 회신은 inheritedFromId로 연결합니다. 회신 건수는 독립 사건 수가 아니며 과거 금액을 현재 전망에 더하지 않습니다.",
                "summary는 전체 대상 집계이고 items만 원문 페이지입니다. 아직 읽지 않은 원문을 검토 완료라고 표현하지 않습니다.",
                "sourceType은 MONTHLY·ANNUAL_PLAN·ALL_CONFIRMED를 구분합니다. 연간 계획 소명은 sourceMasterType=ANNUAL_PLAN과 PLAN 구분을 보존하며 월별 실적·현재 전망에 더하지 않습니다.",
                "periods는 월별 확정 원천, annualPeriods는 연간 계획 원천의 범위입니다. 미수락·미승인·확정 원천 없는 회신은 확정 근거에 포함하지 않습니다."));
    }

    /** 목적: 고정 조직의 과거 월별 확정 실적과 해당 확정본의 고정 계획을 비교한다.
     * Args: run 고정 실행, args 기간·조직·페이지. Returns: 월별 정밀 손익·출처·누락. Raises: DB 조회 오류. Side Effects: SELECT만 실행한다. */
    public DecisionAssistantTools.ToolValue financialTrends(DecisionAssistantGateway.Run run,JsonNode args) {
        historyEnd(run,args);
        var known=java.time.OffsetDateTime.ofInstant(run.knowledgeAsOf,java.time.ZoneOffset.UTC);
        var page=store.financialHistory(run.snapshot,known,args.get("months").intValue(),args.path("endMonth").textValue(),args.path("organizationId").textValue(),
                args.get("offset").intValue(),args.get("limit").intValue());
        return historyValue(run,args,page,"financial_trends",List.of(
                "각 월 확정본의 ACTUAL과 master_source에 고정한 연간 PLAN을 비교합니다. 현재 연간 전망과 과거 월 손익을 중복 합산하지 않습니다.",
                "없는 확정본·조직·계획·금액은 0으로 대체하지 않습니다. periods와 summary.missingAmountCount를 함께 확인합니다."));
    }

    /** 목적: 역사 도구가 같은 페이지·범위·지식 기준 계약을 사용하도록 응답을 조립한다.
     * Args: run 실행, args 조회 범위, page 실제 결과, tool 도구, warnings 해석 한계. Returns: 공통 페이지 도구 응답. Raises: ToolFailure 범위 밖 offset. Side Effects: 메모리만. */
    private DecisionAssistantTools.ToolValue historyValue(DecisionAssistantGateway.Run run,JsonNode args,DecisionBusinessReadStore.HistoryPage page,
            String tool,List<String> warnings) {
        int offset=args.get("offset").intValue();if(offset>page.total())throw new DecisionAssistantTools.ToolFailure("역사 조회 페이지 범위를 벗어났습니다.");
        Map<String,Object> data=new LinkedHashMap<>();
        YearMonth end=historyEnd(run,args);
        data.put("fromMonth",end.minusMonths(args.get("months").intValue()-1).toString());data.put("toMonth",end.toString());
        data.put("basisMasterId",run.snapshot.masterId());data.put("knowledgeAsOf",run.knowledgeAsOf);data.put("scope","FIXED_MASTER_ORGANIZATIONS_HISTORY");
        data.put("selectedOrganizationId",args.path("organizationId").textValue());data.put("reportItemId",args.path("reportItemId").textValue());
        data.put("scopeKey",tool+":"+run.snapshot.masterId()+":"+run.knowledgeAsOf+":"+end+":"+args.path("months")+":"+args.path("organizationId")+":"+args.path("reportItemId")+":"+args.path("sourceType"));
        Map<String,Object> summary=new LinkedHashMap<>(page.summary());
        if(tool.equals("historical_explanations")) {
            data.put("sourceType",args.get("sourceType").textValue());
            data.put("annualPeriods",summary.getOrDefault("annualPeriods",List.of()));summary.remove("annualPeriods");
        }
        data.put("summary",summary);data.put("periods",page.periods());data.put("items",page.items());data.put("total",page.total());
        data.put("returned",page.items().size());data.put("offset",offset);data.put("limit",args.get("limit").intValue());
        data.put("hasMore",offset+page.items().size()<page.total());data.put("nextOffset",offset+page.items().size()<page.total()?offset+page.items().size():null);
        data.put("complete",page.complete());data.put("truncated",false);data.put("unit","KRW");
        return value(data,"재무 기준은 basisMasterId, 과거 조회의 지식 기준은 knowledgeAsOf로 별도 고정",warnings);
    }

    /** 목적: 사용자가 요청한 과거 기간을 현재 재무 기준 이후로 확장하지 못하게 한다.
     * Args: run 재무 기준, args 선택 종료 월. Returns: 유효 종료 월. Raises: ToolFailure 미래 업무 기간. Side Effects: 없음. */
    private YearMonth historyEnd(DecisionAssistantGateway.Run run,JsonNode args) {
        YearMonth basis=YearMonth.of(run.snapshot.year(),run.snapshot.baseMonth());
        YearMonth end=args.has("endMonth")?YearMonth.parse(args.get("endMonth").textValue()):basis;
        if(end.isAfter(basis))throw new DecisionAssistantTools.ToolFailure("과거 조회의 종료 월은 현재 재무 기준월 이후일 수 없습니다.");
        return end;
    }

    /** 목적: 같은 조직·항목·분류가 둘 이상의 월에 관찰된 경우만 반복으로 묶는다.
     * Args: items 제한 내 실제 소명. Returns: 월·소명 참조를 가진 반복 목록.
     * Raises: 없음. Side Effects: 없음. */
    private List<Map<String, Object>> repetitions(List<Map<String, Object>> items) {
        Map<String, List<Map<String, Object>>> groups = new LinkedHashMap<>();
        for (var item : items) {
            if (item.get("categoryId") == null) continue;
            String key = item.get("organizationId") + ":" + item.get("reportItemId") + ":" + item.get("categoryId");
            groups.computeIfAbsent(key, ignored -> new ArrayList<>()).add(item);
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (var group : groups.values()) {
            var periods = group.stream().map(item -> item.get("year") + "-" + item.get("month")).distinct().toList();
            if (periods.size() < 2) continue;
            Map<String, Object> item = group.getFirst(), entry = new LinkedHashMap<>();
            for (String key : List.of("organizationId", "organizationName", "reportItemId", "itemName", "categoryId", "categoryName")) entry.put(key, item.get(key));
            entry.put("periodCount", periods.size()); entry.put("periods", periods); entry.put("explanationIds", group.stream().map(row -> row.get("explanationId")).distinct().toList()); result.add(entry);
        }
        return List.copyOf(result);
    }

    /** 목적: 기존 마감 API와 조직별 실제 요청 상태를 연결해 업무 확인 경로를 제공한다.
     * Args: run 고정 기간·권한, args 선택 조직. Returns: 전사 현황·할 일·조직별 미회신/검토 건수.
     * Raises: 기존 업무 조회 오류. Side Effects: DB 읽기만; 링크 이동 후에도 별도 사용자 명령이 필요하다. */
    public DecisionAssistantTools.ToolValue workflow(DecisionAssistantGateway.Run run, JsonNode args) {
        var status = home.status(run.actor, run.snapshot.year(), run.snapshot.baseMonth());
        var todos = home.todos(run.actor, "MONTHLY", run.snapshot.year(), run.snapshot.baseMonth());
        var organizations = store.workflow(run.snapshot, args.path("organizationId").textValue());
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("year", run.snapshot.year()); data.put("month", run.snapshot.baseMonth()); data.put("scope", "LIVE_MONTHLY_WORKFLOW");
        data.put("selectedOrganizationId", args.path("organizationId").textValue()); data.put("status", status); data.put("todos", todos.items()); data.put("organizations", organizations);
        data.put("needsConfirmation", true); data.put("executed", false);
        return value(data, "고정 기준월의 조회 시점 최신 제출·요청·회신·검토 상태",
                List.of("status·todos는 해당 월 전사 전체 범위입니다. organizations만 고정 마스터 조직과 선택 조직으로 제한합니다.",
                        "waitingReplyCount는 실제 요청시각이 있고 아직 답변이 없는 현재 회차만 셉니다. 수락 소명이 없다는 이유만으로 미회신으로 판단하지 않습니다.",
                        "조회 시점 업무 상태는 고정 마스터 발행 시점과 다를 수 있습니다. 제출·소명 요청·승인·과제 발행은 링크된 업무 화면에서 사용자가 확인 후 실행합니다."));
    }

    /** 목적: 미저장 대화 가정을 기존 정밀 계산기로 계산하고 검토 효과와 분리한다.
     * Args: run 고정 범위, args 정규화한 목표·제약·가정 후보. Returns: 입력 가정과 조건부 전망·제외 사유.
     * Raises: ToolFailure 연도 불일치, 기존 계산기의 의미 검증 오류. Side Effects: 없음; 업무 저장·검토·승인 없음. */
    public DecisionAssistantTools.ToolValue simulate(DecisionAssistantGateway.Run run, JsonNode args) {
        if (args.get("targetYear").intValue() != run.snapshot.year()) throw new DecisionAssistantTools.ToolFailure("목표 연도와 고정 기준 연도가 다릅니다. 기준을 변경하거나 목표 연도를 확인해 주세요.");
        List<Category> protections = new ArrayList<>(); args.get("protectedCategories").forEach(item -> protections.add(Category.valueOf(item.textValue())));
        List<Candidate> candidates = new ArrayList<>();
        for (JsonNode item : args.get("candidates")) candidates.add(new Candidate(item.get("id").textValue(), item.get("organizationId").textValue(),
                item.get("title").textValue(), EffectType.valueOf(item.get("type").textValue()), won(item.get("amountEok")), item.get("contributionMarginPercent").textValue(),
                won(item.get("implementationCostEok")), won(item.get("embeddedEffectEok")), item.get("recognitionMonth").intValue(), Category.valueOf(item.get("category").textValue()),
                item.get("duplicateGroup").textValue(), EvidenceStatus.ASSUMPTION, item.get("assumptionNote").textValue(), ""));
        var result = calculator.calculate(run.snapshot, won(args.get("targetProfitEok")), protections, candidates);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("year", run.snapshot.year()); data.put("unit", "KRW"); data.put("assumptionStatus", "UNVERIFIED"); data.put("saved", false);
        data.put("needsConfirmation", true); data.put("inputBasis", "UNCONFIRMED_ASSUMPTIONS"); data.put("assumptionsConfirmed", false);
        data.put("input", args); data.put("candidates", candidates); data.put("result", result);
        return value(data,
                "고정 연간 전망에 입력한 미검증 가정을 적용한 저장 없는 조건부 계산",
                List.of("모든 후보는 ASSUMPTION입니다. 계산이 맞아도 매출 확보·실행 가능성·효과 실현이나 검토 완료를 의미하지 않습니다.",
                        "input의 공헌이익률·추가 비용·기반영 효과·반영 월·분류·중복 묶음을 먼저 확인해야 합니다. 없는 근거를 검증 완료로 승격하지 않습니다.",
                        "보호 비용·기간·중복·양의 순효과 검사는 기존 시나리오 계산기로 수행합니다. 제외된 후보는 조건부 전망에도 더하지 않습니다."));
    }

    /** 목적: 정밀 억원 문자열을 계산기의 원 문자열로 변환한다. Args: value 검증한 억원 문자열.
     * Returns: 원 문자열. Raises: 숫자 형식 오류. Side Effects: 없음. */
    private String won(JsonNode value) { return DecisionScenarioCalculator.decimal(new BigDecimal(value.textValue()).movePointRight(8)); }

    /** 목적: 결과를 공통 도구 계약에 맞춘다. Args: data 공개 자료, basis 비교 기준, warnings 한계.
     * Returns: 안전한 도구 값. Raises: 직렬화 오류. Side Effects: 없음. */
    private DecisionAssistantTools.ToolValue value(Object data, String basis, List<String> warnings) { return new DecisionAssistantTools.ToolValue(wireIntegers(json.safe(data)), basis, warnings); }

    /** 목적: 작은 long 건수가 JSON HTTP 왕복 후 IntNode로 바뀌어 원장 일치 검증에 실패하지 않도록 정규화한다.
     * Args: node 이미 정제한 JSON. Returns: 정수 범위에 맞는 타입을 가진 사본.
     * Raises: 없음. Side Effects: 메모리 사본만 생성. 금융 금액 문자열은 변경하지 않는다. */
    private JsonNode wireIntegers(JsonNode node) {
        if (node.isObject()) {
            ObjectNode result = (ObjectNode) node.deepCopy();
            node.fields().forEachRemaining(field -> result.set(field.getKey(), wireIntegers(field.getValue()))); return result;
        }
        if (node.isArray()) {
            var result = ((com.fasterxml.jackson.databind.node.ArrayNode) node).arrayNode();
            node.forEach(item -> result.add(wireIntegers(item))); return result;
        }
        if (node.isIntegralNumber() && node.canConvertToInt()) return com.fasterxml.jackson.databind.node.IntNode.valueOf(node.intValue());
        return node.deepCopy();
    }

    /** 목적: 허용되지 않은 중첩 필드를 차단한다. Args: value 객체, allowed 허용 키.
     * Returns: 없음. Raises: IllegalArgumentException 형식·키 오류. Side Effects: 없음. */
    private void fields(JsonNode value, Set<String> allowed) {
        if (value == null || !value.isObject()) throw invalid();
        value.fieldNames().forEachRemaining(field -> { if (!allowed.contains(field)) throw invalid(); });
    }

    /** 목적: 양수 long 식별자를 검증한다. Args: value 값. Returns: 없음.
     * Raises: IllegalArgumentException 잘못된 식별자. Side Effects: 없음. */
    private void identifier(JsonNode value) {
        text(value, 19, false);
        if (!value.textValue().matches("[1-9][0-9]{0,18}")) throw invalid();
        try { Long.parseLong(value.textValue()); } catch (NumberFormatException error) { throw invalid(); }
    }

    /** 목적: 문자열의 누락·유형·길이를 검증한다. Args: value 값, max 최대길이, empty 빈값허용.
     * Returns: 없음. Raises: IllegalArgumentException 형식 오류. Side Effects: 없음. */
    private void text(JsonNode value, int max, boolean empty) {
        if (value == null || !value.isTextual() || value.textValue().length() > max || (!empty && value.textValue().isBlank())) throw invalid();
    }

    /** 목적: 정수 입력을 검증하고 선택 필드에만 기본값을 적용한다. Args: args 객체, key 필드, fallback 선택 기본값, min 최소, max 최대.
     * Returns: 없음. Raises: IllegalArgumentException 형식·범위 오류. Side Effects: args 사본의 기본값 설정. */
    private void integer(ObjectNode args, String key, Integer fallback, int min, int max) {
        if (!args.has(key) && fallback != null) args.put(key, fallback);
        var value = args.get(key);
        if (value == null || !value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < min || value.intValue() > max) throw invalid();
    }

    /** 목적: 부동소수점 입력 없이 정밀 십진 문자열만 정규화한다. Args: value 문자열, positive 양수필수.
     * Returns: 지수 없는 값. Raises: IllegalArgumentException 범위 오류. Side Effects: 없음. */
    private String decimal(JsonNode value, boolean positive) {
        if (value == null || !value.isTextual() || !value.textValue().matches("(?:0|[1-9][0-9]{0,15})(?:\\.[0-9]{1,8})?")) throw invalid();
        BigDecimal number = new BigDecimal(value.textValue()); if (positive && number.signum() <= 0) throw invalid();
        return DecisionScenarioCalculator.decimal(number);
    }

    /** 목적: 인자 오류를 비밀 정보 없는 고정 문장으로 반환한다. Args: 없음. Returns: 입력 예외.
     * Raises: 없음. Side Effects: 없음. */
    private IllegalArgumentException invalid() { return new IllegalArgumentException("심층 조회·가정 계산 도구의 허용 인자와 범위를 확인해 주세요."); }
}
