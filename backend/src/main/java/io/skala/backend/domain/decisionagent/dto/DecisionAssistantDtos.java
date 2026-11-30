package io.skala.backend.domain.decisionagent.dto;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.OffsetDateTime;
import java.util.List;

/** 저장 없는 대화와 단기 조회 capability의 공개·내부 계약. */
public final class DecisionAssistantDtos {
    /** 목적: 계약 이름 공간 생성을 막는다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
    private DecisionAssistantDtos() { }
    public record History(@NotBlank @Pattern(regexp="user|assistant") String role,
                           @NotBlank @Size(max=2000) String content) { }
    public record Request(@NotBlank @Pattern(regexp="[1-9][0-9]{0,18}") String masterId,
                           @Pattern(regexp="[1-9][0-9]{0,18}") String analysisId,
                           @Min(1) Integer expectedRevision,
                           @NotBlank @Size(max=2000) String message,
                           @NotNull @Size(max=8) List<@NotNull @Valid History> history) { }
    public record Context(String masterId, String masterLabel, int year, int baseMonth,
                           String analysisId, Integer revision, OffsetDateTime asOf) { }
    public record WorkspaceContext(String reportTitle, String previousSummary, List<String> openQuestions, String intent,
                                    String originalRequest, JsonNode previousInputs, List<String> reportScope, List<String> requiredTools) {
        /** 목적: 이전 보고서 범위 계약을 호환한다. Args: reportTitle 제목, previousSummary 이전 요약, openQuestions 미해결, intent 편집 의도, originalRequest 원요청, previousInputs 미확인 가정, reportScope 검토 범위. Returns: 필수 도구가 없는 이전 형식 문맥. Raises: 없음. Side Effects: 없음. */
        public WorkspaceContext(String reportTitle,String previousSummary,List<String> openQuestions,String intent,
                                String originalRequest,JsonNode previousInputs,List<String> reportScope) {
            this(reportTitle,previousSummary,openQuestions,intent,originalRequest,previousInputs,reportScope,List.of());
        }
        /** 목적: 기존 작업공간 문맥 생성자를 호환한다. Args: reportTitle 제목, previousSummary 이전 요약, openQuestions 미해결, intent 편집 의도. Returns: 이전 입력 없는 문맥. Raises: 없음. Side Effects: 없음. */
        public WorkspaceContext(String reportTitle,String previousSummary,List<String> openQuestions,String intent) {
            this(reportTitle,previousSummary,openQuestions,intent,null,null,List.of(),List.of());
        }
    }
    public record ComposeRequest(String message, List<History> history, Context context, String toolAccessToken, WorkspaceContext workspace) {
        /** 목적: 기존 대화 요청을 호환한다. Args: message 질문, history 문맥, context 기준, toolAccessToken 단기 권한. Returns: 작업공간 없는 요청. Raises: 없음. Side Effects: 없음. */
        public ComposeRequest(String message, List<History> history, Context context, String toolAccessToken) {
            this(message, history, context, toolAccessToken, null);
        }
    }
    public record ToolRequest(@NotBlank @Size(max=100) String tool, @NotNull JsonNode arguments) { }
    public record Basis(String masterId, int year, int baseMonth, String analysisId, Integer revision,
                         OffsetDateTime capturedAt, String comparisonBasis) { }
    public record Observation(String id, String tool, String label, String status, Basis basis,
                              JsonNode data, List<String> warnings) { }
    public record ToolCall(String id, String tool, String label, String status, String observationId) { }
    public record Citation(String observationId, String path, String quote) { }
    public record Finding(String id, String kind, String text, List<Citation> citations, String uncertainty) { }
    public record Requirement(String id, String requestQuote, String question, String status,
                              List<String> findingIds, String missingInformation, String followUpQuestion) { }
    public record Issue(String id, String title, List<String> factFindingIds, String opinionFindingId,
                        List<String> explanationIds) { }
    public record Brief(String summary, List<Requirement> requirements, List<Finding> findings, List<Issue> issues) {
        /** 목적: 기존 설명 계약을 핵심 논점 없는 보고서로 호환한다. Args: summary 요약, requirements 요구, findings 근거 설명. Returns: 기존 설명과 빈 논점 목록. Raises: 없음. Side Effects: 없음. */
        public Brief(String summary, List<Requirement> requirements, List<Finding> findings) {
            this(summary, requirements, findings, List.of());
        }
    }
    public record Diagnostics(int modelCalls, int toolCalls, int elapsedMs, int plannedRequirements,
                              int answeredRequirements, int unresolvedRequirements, int successfulObservations,
                              int failedObservations, int citationCount, List<String> validationCodes,
                              String completionReason, String semanticValidation) { }
    public record Response(String mode, String status, String answer, Context context,
                            List<ToolCall> toolCalls, List<Observation> observations,
                            List<Citation> citations, List<String> nextActions, List<String> limitations, Brief brief, Diagnostics diagnostics) {
        /** 목적: 기존 검증 보고서 응답을 호환한다. Args: 기존 응답 필드와 brief. Returns: 진단 없는 응답. Raises: 없음. Side Effects: 없음. */
        public Response(String mode, String status, String answer, Context context, List<ToolCall> toolCalls,
                        List<Observation> observations, List<Citation> citations, List<String> nextActions, List<String> limitations, Brief brief) {
            this(mode, status, answer, context, toolCalls, observations, citations, nextActions, limitations, brief, null);
        }
        /** 목적: 기존 호출부의 근거 목록 응답을 호환한다. Args: 기존 응답 필드. Returns: brief 없는 응답. Raises: 없음. Side Effects: 없음. */
        public Response(String mode, String status, String answer, Context context, List<ToolCall> toolCalls,
                        List<Observation> observations, List<Citation> citations, List<String> nextActions, List<String> limitations) {
            this(mode, status, answer, context, toolCalls, observations, citations, nextActions, limitations, null, null);
        }
    }
}
