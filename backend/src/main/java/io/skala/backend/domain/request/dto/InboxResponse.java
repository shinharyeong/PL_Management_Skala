package io.skala.backend.domain.request.dto;

import io.skala.backend.domain.user.dto.OrganizationResponse;
import java.time.OffsetDateTime;
import java.util.List;

/** INBOX-01 조직 담당자 요청함. kind: SUBMISSION(제출 요청)·EXPLANATION(소명 요청).
 * receivedAt: 조직이 이 요청을 받은 시각(제출 요청 발송, 재제출은 반려, 소명은 최근 소명 요청 시각) */
public record InboxResponse(OrganizationResponse organization, int openCount, List<Item> items) {

    public record Item(String kind, String title, String requestId, String submissionId, String draftSubmissionId, OffsetDateTime dueAt,
                       String action, Link link, String message, SubmissionGapCriteria gapCriteria,
                       OffsetDateTime receivedAt) {
    }

    public record Link(String path) {
    }
}
