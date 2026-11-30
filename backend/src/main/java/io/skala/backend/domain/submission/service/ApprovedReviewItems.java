package io.skala.backend.domain.submission.service;

import io.skala.backend.domain.review.entity.ReviewExplanation;
import io.skala.backend.domain.review.entity.ReviewItem;
import io.skala.backend.domain.review.repository.ReviewExplanationRepository;
import io.skala.backend.domain.review.repository.ReviewItemRepository;
import io.skala.backend.domain.review.value.ExplanationVerdict;
import io.skala.backend.domain.review.value.WorkflowState;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/**
 * Gap 검토에서 지금 '승인됨'인 항목: 활성 항목 중 현재 회차 소명이 수락됐거나 소명 없이 항목 승인(APPROVED)된 것.
 * 제출본 승인(REQ-06)은 이 항목만 반영(review_item.reflected_at)으로 기록하고, 승인 확인창은 이 개수를 보여 준다.
 * Gap 기준(차이율·금액 조건)과 상관없이 항목 상태로만 정해진다.
 */
@Component
@RequiredArgsConstructor
public class ApprovedReviewItems {

    private final ReviewItemRepository reviewItemRepository;
    private final ReviewExplanationRepository reviewExplanationRepository;

    /** 제출본의 현재 승인됨 항목. */
    public List<ReviewItem> of(Long submissionId) {
        List<ReviewItem> items = reviewItemRepository.findAllWithReportItemBySubmissionId(submissionId);
        Map<Long, ReviewItem> byId = items.stream().collect(Collectors.toMap(ReviewItem::getId, Function.identity()));
        Set<Long> accepted = new HashSet<>();
        reviewExplanationRepository.findAllBySubmissionId(submissionId).stream()
                .filter(e -> acceptedInCurrentRound(byId.get(e.getReviewItem().getId()), e))
                .forEach(e -> accepted.add(e.getReviewItem().getId()));
        return items.stream()
                .filter(item -> Boolean.TRUE.equals(item.getActive()))
                .filter(item -> item.getWorkflowState() == WorkflowState.APPROVED || accepted.contains(item.getId()))
                .toList();
    }

    /** 이미 승인된 제출본에서 반영으로 기록된 항목 수. */
    public int reflectedCount(Long submissionId) {
        return (int) reviewItemRepository.findAllWithReportItemBySubmissionId(submissionId).stream()
                .filter(item -> item.getReflectedAt() != null)
                .count();
    }

    private static boolean acceptedInCurrentRound(ReviewItem item, ReviewExplanation e) {
        return item != null && Boolean.TRUE.equals(item.getActive())
                && Objects.equals(e.getRound(), item.getCurrentRound())
                && e.getVerdict() == ExplanationVerdict.ACCEPTED;
    }
}
