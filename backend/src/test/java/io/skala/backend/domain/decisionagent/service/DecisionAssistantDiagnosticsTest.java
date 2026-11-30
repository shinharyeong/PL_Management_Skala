package io.skala.backend.domain.decisionagent.service;

import static org.assertj.core.api.Assertions.*;
import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Snapshot;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.security.AuthenticatedUser;
import java.time.*;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 추가 진단 필드가 성공률을 위조하거나 원문 오류·비밀을 내보내지 못하도록 검증한다. */
class DecisionAssistantDiagnosticsTest {
    private final ObjectMapper mapper=new ObjectMapper().registerModule(new JavaTimeModule()).disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final DecisionAssistantResponseValidator validator=new DecisionAssistantResponseValidator(new DecisionAssistantJson(mapper));

    /** 목적: 서버가 만든 안전한 실패 진단도 공개 계약을 만족하는지 검증한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test
    void acceptsConsistentDiagnosticsAndPreservesSafeReason() {
        var run=run(); var response=validator.unavailable(run,"VALIDATION_FAILED");
        assertThat(validator.validate(mapper.valueToTree(response),run).diagnostics().completionReason()).isEqualTo("VALIDATION_FAILED");
    }

    /** 목적: 여섯 회를 넘는 정상 모델 실행과 확장된 도구 원장이 최종 보고서를 폐기하지 않도록 검증한다.
     * Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 합성 원장·보고서 메모리만 구성한다. */
    @Test
    void preservesGroundedBriefAfterExpandedModelAndToolBudgets() {
        for (int count : List.of(9,64)) {
            var run=run(); ObjectNode proposed=completedResponse(run,count);
            Response accepted=validator.validate(proposed,run);
            assertThat(accepted.status()).isEqualTo("COMPLETED");
            assertThat(accepted.brief().findings()).hasSize(1);
            assertThat(accepted.diagnostics().modelCalls()).isEqualTo(9);
            assertThat(accepted.diagnostics().elapsedMs()).isEqualTo(241000);
            assertThat(accepted.observations()).hasSize(count);
            assertThat(accepted.toolCalls()).hasSize(count);
            ((ObjectNode)proposed.get("diagnostics")).put("modelCalls",32).put("elapsedMs",480000);
            assertThat(validator.validate(proposed,run).brief()).isEqualTo(accepted.brief());
            ((ObjectNode)proposed.path("observations").get(0).get("data")).put("value","원장 밖으로 바꾼 회신");
            assertThatThrownBy(() -> validator.validate(proposed,run)).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("실제 조회 기록");
        }
    }

    /** 목적: 원장과 다른 조회·인용·완료 개수를 거부한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test
    void rejectsInventedCoverageOrSourceCounts() {
        for (String field : List.of("toolCalls","plannedRequirements","answeredRequirements","unresolvedRequirements","successfulObservations","failedObservations","citationCount")) {
            var run=run(); ObjectNode response=mapper.valueToTree(validator.unavailable(run));
            ((ObjectNode)response.get("diagnostics")).put(field,1);
            assertThatThrownBy(() -> validator.validate(response,run)).isInstanceOf(IllegalArgumentException.class);
        }
    }

    /** 목적: 실행 상한 초과·비밀 원문 코드·의미 검증 완료 위장을 차단한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리만. */
    @Test
    void rejectsUnboundedAndUnsafeDiagnosticValues() {
        var run=run(); ObjectNode response=mapper.valueToTree(validator.unavailable(run));
        ((ObjectNode)response.get("diagnostics")).put("modelCalls",33);
        assertThatThrownBy(() -> validator.validate(response,run)).isInstanceOf(IllegalArgumentException.class);
        ((ObjectNode)response.get("diagnostics")).put("modelCalls",32).put("elapsedMs",480001);
        assertThatThrownBy(() -> validator.validate(response,run)).isInstanceOf(IllegalArgumentException.class);
        ((ObjectNode)response.get("diagnostics")).put("modelCalls",1).put("elapsedMs",0).put("semanticValidation","VERIFIED");
        assertThatThrownBy(() -> validator.validate(response,run)).isInstanceOf(IllegalArgumentException.class);
        ((ObjectNode)response.get("diagnostics")).put("semanticValidation","NOT_PERFORMED").putArray("validationCodes").add("request body or secret");
        assertThatThrownBy(() -> validator.validate(response,run)).isInstanceOf(IllegalArgumentException.class);
    }

    /** 목적: 원장·인용·요구 항목이 일치하는 정상 응답에서 진단 상한만 독립적으로 확인한다.
     * Args: run 합성 실행, count 성공 관찰 개수. Returns: 직렬화된 검증 대상 응답.
     * Raises: 없음. Side Effects: 전달받은 합성 run의 메모리 원장에 관찰을 추가한다. */
    private ObjectNode completedResponse(DecisionAssistantGateway.Run run,int count) {
        String text="정산 회신을 확인했습니다.";
        Basis basis=new Basis(run.context.masterId(),run.context.year(),run.context.baseMonth(),null,null,run.context.asOf(),"고정 기준");
        for (int index=1;index<=count;index++) run.observations.add(new Observation("obs-"+index,"historical_explanations","과거 소명",
                "SUCCESS",basis,mapper.createObjectNode().put("value",text),List.of()));
        Citation citation=new Citation("obs-1","/data/value",text);
        Finding finding=new Finding("fact","FACT",text,List.of(citation),null);
        Brief brief=new Brief(text,List.of(new Requirement("request",run.message,"회신을 검토할 수 있나요?","ANSWERED",List.of("fact"),null,null)),List.of(finding));
        Diagnostics diagnostics=new Diagnostics(9,count,241000,1,1,0,count,0,1,List.of(),"COMPLETED","NOT_PERFORMED");
        return mapper.valueToTree(new Response("MODEL","COMPLETED",text,run.context,run.calls(),List.copyOf(run.observations),
                List.of(citation),List.of(),List.of(),brief,diagnostics));
    }

    /** 목적: 원장이 비어 있는 합성 실행을 준비한다. Args: 없음. Returns: 메모리 실행. Raises: 없음. Side Effects: 없음. */
    private DecisionAssistantGateway.Run run() {
        var now=OffsetDateTime.parse("2026-11-30T00:00:00Z");
        var snapshot=new Snapshot("3","master",2026,10,now,List.of(),List.of(),"0");
        return new DecisionAssistantGateway.Run(new AuthenticatedUser(1L,UserRole.PLANNER,null),snapshot,null,now.toInstant().plusSeconds(600),"검토해 줘");
    }
}
