package io.skala.backend.domain.review.service;
import io.skala.backend.domain.request.dto.SubmissionGapCriteria;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
class SubmissionGapCriteriaTest {
 @Test void usesInclusiveAbsoluteThresholdsAndRequiresBothEnabledConditions(){
  var both=new SubmissionGapCriteria(true,"5",true,"50");
  assertThat(both.requiresAnswer(new BigDecimal("1000"),new BigDecimal("1050"))).isTrue();
  assertThat(both.requiresAnswer(new BigDecimal("1000"),new BigDecimal("950"))).isTrue();
  assertThat(both.requiresAnswer(new BigDecimal("1000"),new BigDecimal("1049"))).isFalse();
  assertThat(both.requiresAnswer(new BigDecimal("2000"),new BigDecimal("2050"))).isFalse();
  assertThat(both.requiresAnswer(null,new BigDecimal("1000"))).isFalse();
  assertThat(new SubmissionGapCriteria(false,"5",true,"50").requiresAnswer(new BigDecimal("2000"),new BigDecimal("2050"))).isTrue();
  assertThat(new SubmissionGapCriteria(true,"5",false,"50").requiresAnswer(new BigDecimal("100"),new BigDecimal("105"))).isTrue();
 }
}
