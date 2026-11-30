package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import static org.assertj.core.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Baseline;
import java.io.ByteArrayInputStream;
import java.time.OffsetDateTime;
import java.util.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

/** 논점이 검증된 사실·AI 검토 초안·실제 조직 회신을 정확히 연결하는지 무DB로 검사한다. */
class DecisionAssistantIssueTest {
    private final ObjectMapper mapper=new ObjectMapper();
    private final DecisionAssistantBriefValidator validator=new DecisionAssistantBriefValidator(new DecisionAssistantJson(mapper));
    private final OffsetDateTime now=OffsetDateTime.parse("2026-11-30T00:00:00Z");
    private final String request="조직 소명과 검토 의견을 정리해 줘";

    /** 목적: 기존 설명 계약과 새 논점 계약을 모두 수락하며 기록 의견과 AI 초안을 구분한다.
     * Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test void acceptsLinkedIssueAndLegacyBrief() {
        Brief result=validate(brief());
        assertThat(result.issues()).hasSize(1);
        assertThat(result.issues().getFirst().explanationIds()).containsExactly("991");
        ObjectNode legacy=brief(); legacy.remove("issues");
        assertThat(validate(legacy).issues()).isEmpty();
        assertThat(new Brief("기존 요약",List.of(),List.of()).issues()).isEmpty();
    }

    /** 목적: 없는 사실·잘못된 검토 의견 종류·중복 논점·조회하지 않은 소명을 차단한다.
     * Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test void rejectsInventedAndMisclassifiedIssueReferences() {
        ObjectNode unknown=brief(); issue(unknown).putArray("factFindingIds").add("missing");
        assertThatThrownBy(() -> validate(unknown)).isInstanceOf(IllegalArgumentException.class);
        ObjectNode wrongKind=brief(); issue(wrongKind).put("opinionFindingId","fact");
        assertThatThrownBy(() -> validate(wrongKind)).isInstanceOf(IllegalArgumentException.class);
        ObjectNode duplicate=brief(); duplicate.withArray("issues").add(issue(duplicate).deepCopy().put("id","another"));
        assertThatThrownBy(() -> validate(duplicate)).isInstanceOf(IllegalArgumentException.class);
        ObjectNode otherReply=brief(); issue(otherReply).putArray("explanationIds").add("992");
        assertThatThrownBy(() -> validate(otherReply)).isInstanceOf(IllegalArgumentException.class);
    }

    /** 목적: 소명 ID만 인용한 것을 조직의 회신이나 기획팀 의견을 읽은 것으로 인정하지 않는다.
     * Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test void rejectsMetadataOnlyExplanationLink() {
        ObjectNode value=brief();
        var metadata=new Citation("source","/data/items/0/facts/explanationId","991");
        for (var finding : value.withArray("findings")) ((ObjectNode)finding).putArray("citations").add(mapper.valueToTree(metadata));
        assertThatThrownBy(() -> validator.validate(value,List.of(metadata),Map.of("source",source()),request,
                value.path("summary").asText(),"COMPLETED")).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("실제 회신 또는 검토 의견");
    }

    /** 목적: 현재 소명 상세의 수락 회차와 월간 소명 현황 본문은 같은 규칙으로 연결한다.
     * Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test void supportsAcceptedDetailAndOverviewBodyOnly() {
        ObjectNode detail=mapper.createObjectNode();
        detail.putObject("selectedExplanation").put("id","991").put("verdict","ACCEPTED").put("answer","회신 원문").put("reviewNote","검토 원문");
        var detailSource=observation("detail","explanation_detail",detail);
        var evidence=DecisionIssueEvidence.sources(List.of(detailSource));
        assertThat(DecisionIssueEvidence.matching("991",List.of(new Citation("detail","/data/selectedExplanation/reviewNote","검토 원문")),evidence)).isNotNull();
        ((ObjectNode)detail.path("selectedExplanation")).put("verdict","REVISION_REQUESTED");
        assertThat(DecisionIssueEvidence.sources(List.of(detailSource))).isEmpty();
        ObjectNode overview=mapper.createObjectNode();
        overview.putArray("items").addObject().put("explanationId","991").put("answer","회신 원문").put("item","광고비");
        evidence=DecisionIssueEvidence.sources(List.of(observation("overview","explanation_overview",overview)));
        assertThat(DecisionIssueEvidence.matching("991",List.of(new Citation("overview","/data/items/0/answer","회신 원문")),evidence)).isNotNull();
    }

    /** 목적: 이전 검토 기록은 원 소명 ID와 본문을 인용할 때만 별도 근거로 연결한다.
     * Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 합성 메모리만. */
    @Test void preservesInheritedReviewWithoutInventingCurrentReview() {
        ObjectNode data=mapper.createObjectNode();
        ObjectNode item=data.putArray("items").addObject().put("explanationId","991").put("answer","상속된 회신 원문").putNull("reviewNote");
        ObjectNode inherited=item.putObject("inheritedReview").put("sourceExplanationId","881").put("reviewNote","이전 계약 검토 기록");
        var observation=observation("history","historical_explanations",data);
        var citation=new Citation("history","/data/items/0/inheritedReview/reviewNote","이전 계약 검토 기록");
        var found=DecisionIssueEvidence.matching("991",List.of(citation),DecisionIssueEvidence.sources(List.of(observation)));
        assertThat(found).isNotNull();assertThat(found.reviewNote()).isNull();
        assertThat(found.inheritedReview().path("sourceExplanationId").asText()).isEqualTo("881");
        assertThat(DecisionIssueEvidence.matching("881",List.of(citation),DecisionIssueEvidence.sources(List.of(observation)))).isNull();
        inherited.put("sourceExplanationId","991");
        assertThat(DecisionIssueEvidence.matching("991",List.of(citation),DecisionIssueEvidence.sources(List.of(observation)))).isNull();
        inherited.put("sourceExplanationId","881");item.put("answer","");
        assertThat(DecisionIssueEvidence.sources(List.of(observation))).isEmpty();
    }

    /** 목적: 실제 검토 기록과 AI 기획 초안을 첫 XLSX 시트에 논점별로 구분해 보존한다.
     * Args: 없음. Returns: 없음. Raises: 단언·XLSX 오류. Side Effects: 메모리 통합문서만. */
    @Test void exportsIssueChainWithDistinctOpinionAttribution() throws Exception {
        Brief brief=validate(brief());
        Context context=new Context("3","확정본",2026,10,null,null,now);
        Response response=new Response("MODEL","COMPLETED",brief.summary(),context,List.of(),List.of(source()),citations(),List.of(),List.of(),brief);
        var reports=new DecisionWorkspaceReport();
        var report=reports.compose(response,new Baseline("3","확정본",2026,10,now,1),request,1,now.toInstant());
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report)))) {
            List<String> cells=new ArrayList<>();
            book.getSheetAt(0).forEach(row -> row.forEach(cell -> cells.add(cell.getStringCellValue())));
            assertThat(cells).contains("핵심 논점","조직 회신 원문","기획팀 기록 의견","기획 검토 의견 · AI 초안",
                    "집행 일정이 조정되었습니다.","계약 증빙을 확인해 주세요.","반영 기간과 계약 근거를 먼저 검토할 필요가 있습니다.");
            assertThat(Collections.frequency(cells,"집행 일정의 변화가 확인됩니다.")).isEqualTo(1);
        }
    }

    /** 목적: 검증 입력의 첫 논점 객체를 반환한다. Args: value 보고 내용. Returns: 수정 가능한 논점. Raises: 잘못된 fixture 형식. Side Effects: 없음. */
    private ObjectNode issue(ObjectNode value) { return (ObjectNode)value.path("issues").get(0); }

    /** 목적: 동일한 원장·인용으로 설명 계약을 검증한다. Args: value 모델 보고 내용. Returns: 검증된 보고 내용. Raises: 계약 오류. Side Effects: 없음. */
    private Brief validate(ObjectNode value) { return validator.validate(value,citations(),Map.of("source",source()),request,value.path("summary").asText(),"COMPLETED"); }

    /** 목적: 실제 회신과 검토 의견을 가리키는 인용을 만든다. Args: 없음. Returns: 두 본문 인용. Raises: 없음. Side Effects: 없음. */
    private List<Citation> citations() { return List.of(new Citation("source","/data/items/0/text","집행 일정이 조정되었습니다."),new Citation("source","/data/items/0/facts/reviewNote","계약 증빙을 확인해 주세요.")); }

    /** 목적: 사실과 해석이 소명 본문에 연결된 합성 보고 계약을 만든다. Args: 없음. Returns: JSON 보고 내용. Raises: 없음. Side Effects: 메모리만. */
    private ObjectNode brief() {
        Finding fact=new Finding("fact","FACT","집행 일정의 변화가 확인됩니다.",List.of(citations().getFirst()),null);
        Finding opinion=new Finding("opinion","INTERPRETATION","반영 기간과 계약 근거를 먼저 검토할 필요가 있습니다.",List.of(citations().getLast()),"담당자의 설명이며 실제 이익 효과는 확인되지 않았습니다.");
        return mapper.valueToTree(new Brief("집행 시점과 증빙을 함께 검토할 필요가 있습니다.",
                List.of(new Requirement("request",request,"조직 회신과 검토 의견은 무엇인가요?","ANSWERED",List.of("fact","opinion"),null,null)),
                List.of(fact,opinion),List.of(new Issue("issue","집행 일정과 증빙의 확인",List.of("fact"),"opinion",List.of("991")))));
    }

    /** 목적: 다른 소명을 잘못 연결하는지 확인할 합성 원장을 만든다. Args: 없음. Returns: 승인 소명 관찰. Raises: 없음. Side Effects: 메모리만. */
    private Observation source() {
        ObjectNode data=mapper.createObjectNode(); var items=data.putArray("items");
        var first=items.addObject().put("kind","APPROVED_EXPLANATION").put("label","가상사업부 · 광고비").put("text","집행 일정이 조정되었습니다.");
        first.putObject("facts").put("explanationId","991").put("year",2026).put("month",10).put("scenario","ACTUAL")
                .put("reviewNote","계약 증빙을 확인해 주세요.").put("reviewerName","기획 검토자").put("reviewerRole","PLANNER");
        items.addObject().put("kind","APPROVED_EXPLANATION").put("text","다른 조직의 회신입니다.").putObject("facts").put("explanationId","992");
        return observation("source","approved_explanations",data);
    }

    /** 목적: 현재 고정 기준의 성공 원장 객체를 만든다. Args: id 원장 ID, tool 도구, data 값. Returns: 합성 관찰. Raises: 없음. Side Effects: 메모리만. */
    private Observation observation(String id,String tool,ObjectNode data) { return new Observation(id,tool,"승인 소명","SUCCESS",new Basis("3",2026,10,null,null,now,"고정 기준"),data,List.of()); }
}
