package io.skala.backend.domain.dashboard.dto;

import java.util.List;

/**
 * HOME-05 사업부(제출 조직)별 손익. vsPlanAmount는 영업이익 계획 대비 차이.
 * pending: 그 달 요청 대상이지만 손익에 아직 반영되지 않은 조직(승인 전이거나 확정본에 없음)과 최신 제출 상태.
 * status는 NOT_SUBMITTED(제출본 없음) 또는 submission.status(DRAFT·PENDING·REJECTED·APPROVED).
 */
public record HomeDivisionsResponse(String dataStatus, List<Column> columns, Total total, List<Pending> pending) {

    public HomeDivisionsResponse(String dataStatus, List<Column> columns, Total total) {
        this(dataStatus, columns, total, List.of());
    }

    public record Column(OrganizationRef organization, String revenue, String op, String opContributionRate,
                         String opMarginRate, String vsPlanAmount) {
    }

    public record Total(String revenue, String op, String opMarginRate, String vsPlanAmount) {
    }

    public record Pending(OrganizationRef organization, String status) {
    }
}
