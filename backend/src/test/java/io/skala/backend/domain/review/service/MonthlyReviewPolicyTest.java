package io.skala.backend.domain.review.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import io.skala.backend.domain.financial.value.Scenario;
import io.skala.backend.domain.request.entity.SubmissionRequest;
import io.skala.backend.domain.request.value.RequestType;
import io.skala.backend.domain.master.entity.AnnualPlan;
import io.skala.backend.domain.review.service.ChangeDetector.Key;
import io.skala.backend.domain.review.service.ChangeDetector.Aggregate;
import io.skala.backend.domain.review.value.GapBasis;
import io.skala.backend.domain.review.value.GapComparisonType;
import io.skala.backend.domain.submission.entity.Submission;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MonthlyReviewPolicyTest {
    private SubmissionRequest request(int month) {
        SubmissionRequest request=mock(SubmissionRequest.class);
        AnnualPlan plan=mock(AnnualPlan.class);
        when(plan.getYear()).thenReturn(2026);
        when(request.getAnnualPlan()).thenReturn(plan);
        when(request.getType()).thenReturn(RequestType.MONTHLY_ACTUAL);
        when(request.getMonth()).thenReturn(month);
        return request;
    }
    @Test void 삼월은_삼월실적과_사월부터십이월추정만_검토한다() {
        var request=request(3);
        for(int month=1;month<=12;month++) {
            assertThat(MonthlyReviewPolicy.inScope(request,new Key(1L,2026,month,Scenario.ACTUAL))).isEqualTo(month==3);
            assertThat(MonthlyReviewPolicy.inScope(request,new Key(1L,2026,month,Scenario.ESTIMATE))).isEqualTo(month>3);
            assertThat(MonthlyReviewPolicy.inScope(request,new Key(1L,2026,month,Scenario.PLAN))).isFalse();
        }
        assertThat(MonthlyReviewPolicy.inScope(request,new Key(1L,2025,3,Scenario.ACTUAL))).isFalse();
    }
    @Test void 십이월은_실적만_일월은_이월부터_추정을_검토한다() {
        assertThat(MonthlyReviewPolicy.inScope(request(12),new Key(1L,2026,12,Scenario.ACTUAL))).isTrue();
        assertThat(MonthlyReviewPolicy.inScope(request(12),new Key(1L,2026,12,Scenario.ESTIMATE))).isFalse();
        assertThat(MonthlyReviewPolicy.inScope(request(1),new Key(1L,2026,2,Scenario.ESTIMATE))).isTrue();
    }
    private static Submission submission(long id, long requestId) {
        Submission submission=mock(Submission.class);
        when(submission.getId()).thenReturn(id);
        when(submission.getRequestId()).thenReturn(requestId);
        return submission;
    }
    private static Aggregate amount(String value) { return new Aggregate(null,new BigDecimal(value),List.of()); }
    @Test void 추정도_계획과_비교하되_변경감지와_대표기준은_이전추정이다() {
        Key estimate=new Key(1L,2026,12,Scenario.ESTIMATE);
        var context=new MonthlyReviewPolicy.Context(request(11),submission(20L,9L),submission(10L,1L),false,
                Map.of(estimate,amount("110")),
                Map.of(estimate,amount("110")),
                Map.of(new Key(1L,2026,12,Scenario.PLAN),amount("100")));
        assertThat(context.comparisons(estimate)).extracting(MonthlyReviewPolicy.Comparison::type)
                .containsExactly(GapComparisonType.ESTIMATE_VS_PLAN,GapComparisonType.ESTIMATE_VS_PREVIOUS);
        assertThat(context.primary(estimate)).isEqualByComparingTo("110");
        assertThat(context.detections()).singleElement().satisfies(d -> assertThat(d.changed()).isFalse());
        assertThat(MonthlyReviewPolicy.response(context,estimate,new BigDecimal("110")))
                .extracting(c -> c.label()).containsExactly("계획 대비 추정","이전 추정 대비 추정");
    }
    @Test void 재제출이면_추정도_직전제출본과만_비교한다() {
        Key estimate=new Key(1L,2026,12,Scenario.ESTIMATE);
        var context=new MonthlyReviewPolicy.Context(request(11),submission(20L,5L),submission(10L,1L),true,
                Map.of(estimate,amount("120")),Map.of(estimate,amount("110")),
                Map.of(new Key(1L,2026,12,Scenario.PLAN),amount("100")));
        assertThat(context.comparisons(estimate)).extracting(MonthlyReviewPolicy.Comparison::basis)
                .containsExactly(GapBasis.PREVIOUS);
    }
}
