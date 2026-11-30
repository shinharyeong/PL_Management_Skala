package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;

/** 핵심 논점이 실제로 인용한 소명 원문과 기록된 검토 의견을 연결한다. 인과관계는 판정하지 않는다. */
final class DecisionIssueEvidence {
    record Source(String id, String observationId, String label, String answer, String reviewNote,
                  String reviewerName, String reviewerRole, String period, JsonNode inheritedReview, Set<String> bodyPaths) { }

    /** 목적: 유틸리티 생성을 막는다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
    private DecisionIssueEvidence() { }

    /** 목적: 성공한 소명 조회에서만 원문과 검토 기록의 위치를 읽는다.
     * Args: observations 현재 실행 원장. Returns: 실제 소명별 원문과 본문 경로.
     * Raises: 없음. Side Effects: 없음; 원장이나 검토 상태를 변경하지 않는다. */
    static List<Source> sources(Collection<Observation> observations) {
        List<Source> result = new ArrayList<>();
        for (Observation observation : observations) {
            if (!"SUCCESS".equals(observation.status()) || observation.data()==null) continue;
            JsonNode data=observation.data();
            if (observation.tool().equals("approved_explanations")) {
                JsonNode items=data.path("items");
                for (int index=0;index<items.size();index++) {
                    JsonNode item=items.get(index), facts=item.path("facts"); String path="/data/items/"+index;
                    if (!"APPROVED_EXPLANATION".equals(item.path("kind").asText())) continue;
                    add(result,observation.id(),facts.path("explanationId"),item.path("label"),item.path("text"),
                            facts.path("reviewNote"),facts.path("reviewerName"),facts.path("reviewerRole"),
                            facts.path("year").asText()+"년 "+facts.path("month").asText()+"월 · "+facts.path("scenario").asText(),
                            path+"/text",path+"/facts/reviewNote",null);
                }
            } else if (Set.of("explanation_overview","historical_explanations","explanation_trends").contains(observation.tool())) {
                JsonNode items=data.path("items");
                for (int index=0;index<items.size();index++) {
                    JsonNode item=items.get(index); String path="/data/items/"+index;
                    add(result,observation.id(),item.path("explanationId"),item.hasNonNull("label") ? item.path("label") : item.hasNonNull("itemName") ? item.path("itemName") : item.path("item"),item.path("answer"),
                            item.path("reviewNote"),item.path("reviewerName"),item.path("reviewerRole"),
                            period(item,data),
                            path+"/answer",path+"/reviewNote",observation.tool().equals("historical_explanations")?item.path("inheritedReview"):null);
                }
            } else if (observation.tool().equals("explanation_detail")) {
                JsonNode item=data.path("selectedExplanation");
                if (!"ACCEPTED".equals(item.path("verdict").asText())) continue;
                add(result,observation.id(),item.path("id"),data.path("source").path("organizationId"),item.path("answer"),
                        item.path("reviewNote"),item.path("reviewerName"),item.path("reviewerRole"),
                        "소명 상세의 대상 기간과 비교 기준 확인", "/data/selectedExplanation/answer","/data/selectedExplanation/reviewNote",null);
            }
        }
        return List.copyOf(result);
    }

    /** 목적: 월별 소명과 연간 확정 계획의 대상 월·출처를 내보내기에서도 구분한다.
     * Args: item 실제 원문 행, data 관찰 범위. Returns: 대상 기간 및 연간 확정 ID·seq 라벨. Raises: 없음. Side Effects: 없음. */
    private static String period(JsonNode item,JsonNode data) {
        String period=(item.has("itemYear")?item.path("itemYear"):data.path("itemYear")).asText()+"년 "
                +(item.has("itemMonth")?item.path("itemMonth"):data.path("itemMonth")).asText()+"월 · "
                +(item.has("scenario")?item.path("scenario"):data.path("comparison")).asText();
        if("ANNUAL_PLAN".equals(item.path("sourceMasterType").asText()) && "PLAN".equals(item.path("scenario").asText()))
            period+=" · "+item.path("sourceYear").asText()+"년 연간계획 확정본 · 원천 ID "+item.path("sourceMasterIds")+" · 확정 차수 "+item.path("sourceMasterSeqs");
        return period;
    }

    /** 목적: 실제 소명 식별자·회신과 비어 있지 않은 본문 경로만 등록한다.
     * Args: target 결과, observationId 원장 ID, id/label/answer/note/name/role 원문, period 원천 기간, answerPath/notePath 본문 위치, inherited 출처가 분리된 이전 검토 기록.
     * Returns: 없음. Raises: 없음. Side Effects: 지역 결과 목록만 추가한다. */
    private static void add(List<Source> target,String observationId,JsonNode id,JsonNode label,JsonNode answer,
                            JsonNode note,JsonNode name,JsonNode role,String period,String answerPath,String notePath,JsonNode inherited) {
        if (!id.isTextual() || id.textValue().isBlank() || !answer.isTextual() || answer.textValue().isBlank()) return;
        Set<String> paths=new LinkedHashSet<>(); paths.add(answerPath);
        if (note.isTextual() && !note.textValue().isBlank()) paths.add(notePath);
        boolean hasInherited=inherited!=null && inherited.isObject() && inherited.path("sourceExplanationId").isTextual()
                && !inherited.path("sourceExplanationId").textValue().isBlank() && !inherited.path("sourceExplanationId").textValue().equals(id.textValue())
                && inherited.path("reviewNote").isTextual() && !inherited.path("reviewNote").textValue().isBlank();
        if(hasInherited) paths.add(notePath.substring(0,notePath.lastIndexOf('/'))+"/inheritedReview/reviewNote");
        target.add(new Source(id.textValue(),observationId,label.asText("승인 소명"),answer.textValue(),
                note.isTextual()?note.textValue():null,name.isTextual()?name.textValue():null,role.isTextual()?role.textValue():null,
                period,hasInherited?inherited.deepCopy():null,Set.copyOf(paths)));
    }

    /** 목적: 같은 소명의 회신 또는 검토 의견을 실제로 인용한 논점에만 원문을 연결한다.
     * Args: id 요청 소명 ID, citations 논점 연결 설명의 인용, sources 현재 소명 원문.
     * Returns: 본문 인용으로 확인한 원문 또는 null. Raises: 없음. Side Effects: 없음. */
    static Source matching(String id,List<Citation> citations,List<Source> sources) {
        return sources.stream().filter(source -> source.id().equals(id) && citations.stream().anyMatch(citation ->
                citation.observationId().equals(source.observationId()) && source.bodyPaths().contains(citation.path())))
                .findFirst().orElse(null);
    }
}
