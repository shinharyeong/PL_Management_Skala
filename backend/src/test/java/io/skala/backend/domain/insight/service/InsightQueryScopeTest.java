package io.skala.backend.domain.insight.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.security.AuthenticatedUser;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/** 후적재 연도·검토 항목·분석 이력 페이지의 조회 범위 회귀를 검사한다. */
class InsightQueryScopeTest {
    private final AuthenticatedUser planner = new AuthenticatedUser(1L, UserRole.PLANNER, null);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final InsightQueryService query = new InsightQueryService(jdbc, new ObjectMapper());
    private final InsightRunService runs = new InsightRunService(jdbc, new ObjectMapper(), mock(InsightAiClient.class),
            mock(TransactionTemplate.class), false);

    /** 목적: 과거 마스터 ID 증가가 최신 화면의 업무 연도를 되돌리는 조건을 차단한다.
     * Args: 없음. Returns: 없음. Raises: 검사 실패. Side Effects: JDBC 대역만 사용한다. */
    @Test void currentRunUsesFinancialPeriodBeforeSequenceAndRunId() {
        query.summary(planner, "12m");
        String sql = mockingDetails(jdbc).getInvocations().iterator().next().getArgument(0);
        assertThat(sql).contains("ORDER BY ap.year DESC,aq.month DESC,am.seq DESC,ar.id DESC")
                .doesNotContain("ORDER BY master_id DESC");
    }

    /** 목적: Gap가 없는 CHANGE 소명도 실제 review item ID로 표시하고 같은 항목의 후속 자료만 연결한다.
     * Args: 없음. Returns: 없음. Raises: 검사 실패. Side Effects: JDBC 대역만 사용한다. */
    @Test void checksUseStableReviewItemKeyAndMatchingItem() {
        when(jdbc.queryForList(anyString(), eq(12), eq(12), eq("12m"))).thenReturn(List.of(Map.of(
                "id", 11L, "review_item_id", 101L, "category", "이연 효과", "catch_all", false,
                "org_name", "미디어", "item", "제휴상품", "month", "2025-01", "answer", "전년 정산 완료",
                "has_signal", false, "has_later", false)));
        var result = query.checks(planner, "12m");
        assertThat(result).hasSize(1);
        assertThat(result.getFirst().reviewItemId()).isEqualTo(101L);
        assertThat(result.getFirst().status()).isEqualTo("NO_BASE");
        String sql = mockingDetails(jdbc).getInvocations().iterator().next().getArgument(0);
        assertThat(sql).contains("split_part(e.gap_key", "z.item = e.item").doesNotContain("split_part(e.gap_id");
    }

    /** 목적: 24개월 이상 backfill 결과가 고정20건에서 사라지지 않도록 다음 페이지 인자를 전달한다.
     * Args: 없음. Returns: 없음. Raises: 검사 실패. Side Effects: JDBC 대역만 사용한다. */
    @Test void runHistorySupportsNextPageAndCompatibleDefault() {
        runs.runs(planner);
        runs.runs(planner, 50, 25);
        verify(jdbc).queryForList(contains("LIMIT ? OFFSET ?"), eq(50), eq(0));
        verify(jdbc).queryForList(contains("LIMIT ? OFFSET ?"), eq(25), eq(50));
    }

    /** 목적: 잘못된 페이지·연도·조직권한 요청은 DB 실행 전에 거절한다.
     * Args: 없음. Returns: 없음. Raises: 검사 실패. Side Effects: 없음. */
    @Test void invalidHistoryScopeDoesNotQueryDatabase() {
        assertThatThrownBy(() -> runs.runs(planner, -1, 20)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> runs.runs(planner, 0, 201)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> runs.backfill(planner, 2025, 2024)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> runs.backfill(new AuthenticatedUser(2L, UserRole.ORG_MANAGER, 2L), 2024, 2025))
                .isInstanceOf(BusinessException.class);
        verifyNoInteractions(jdbc);
    }
}
