package io.skala.backend.domain.request.dto;

import io.skala.backend.domain.review.service.GapRules;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;

/** Immutable criteria announced with a monthly request. Amount is expressed in KRW. */
public record SubmissionGapCriteria(
        @NotNull Boolean percentEnabled,
        @NotNull @Pattern(regexp = "^[0-9]{1,24}(\\.[0-9]{1,6})?$") String percent,
        @NotNull Boolean amountEnabled,
        @NotNull @Pattern(regexp = "^[0-9]{1,24}$") String amount) {
    @com.fasterxml.jackson.annotation.JsonIgnore
    @AssertTrue(message = "차이율 또는 차이 금액 기준을 하나 이상 켜 주세요.")
    public boolean isConditionEnabled() {
        return Boolean.TRUE.equals(percentEnabled) || Boolean.TRUE.equals(amountEnabled);
    }
    public boolean requiresAnswer(BigDecimal baseline, BigDecimal current) {
        return GapRules.exceeded(Boolean.TRUE.equals(percentEnabled), new BigDecimal(percent),
                Boolean.TRUE.equals(amountEnabled), new BigDecimal(amount), baseline, current);
    }
}
