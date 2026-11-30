package io.skala.backend.domain.decisionagent.dto;

import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Baseline;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.Response;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.List;

/** 하나의 보고서를 이어 작성하는 사용자별 임시 작업공간 계약. 업무 저장과 구분한다. */
public final class DecisionWorkspaceDtos {
    /** 목적: 이름 공간 생성을 막는다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음. */
    private DecisionWorkspaceDtos() { }
    public record BasisOptions(Baseline proposed, List<Baseline> options) { }
    public record CreateSession(@NotBlank @Pattern(regexp="[1-9][0-9]{0,18}") String masterId) { }
    public record StartRun(@NotBlank @Size(max=2000) String message, @Min(0) int expectedRevision,
                           @NotBlank @Pattern(regexp="[a-zA-Z0-9-]{16,100}") String requestId) { }
    public record ExportReport(@Min(1) int expectedRevision) { }
    public record Quality(int requirements, int answered, int partial, int unanswered, int citations,
                           int successfulTools, int failedTools, List<String> codes) { }
    public record Section(String tool, String label, String status, List<String> observationIds,
                           Integer lastVerifiedRevision, Instant lastVerifiedAt, String message) { }
    public record Report(String id, int revision, String title, String request, Baseline basis,
                          Instant createdAt, Response response, Quality quality, List<Section> sections) { }
    public record Session(String id, Baseline basis, int revision, Instant expiresAt, String status,
                           String activeRunId, String lastRunId, Report report) { }
    public record Run(String id, String sessionId, String status, String phase, Instant startedAt,
                       Instant finishedAt, Report report, String errorCode, String errorMessage) { }
}
