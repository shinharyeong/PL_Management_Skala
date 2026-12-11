package io.skala.backend.domain.dashboard.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import io.skala.backend.domain.dashboard.dto.HomeDivisionPnlResponse;
import io.skala.backend.domain.dashboard.service.PnlSnapshotLoader.Item;
import io.skala.backend.domain.dashboard.service.PnlSnapshotLoader.Org;
import io.skala.backend.domain.dashboard.service.PnlSnapshotLoader.Period;
import io.skala.backend.domain.dashboard.service.PnlSnapshotLoader.Snapshot;
import io.skala.backend.domain.dashboard.service.PnlSnapshotLoader.Values;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.security.AuthenticatedUser;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

/** 사업부 한 곳의 월간 손익 요약이 홈 손익과 같은 집계 규칙을 쓰는지 DB 없이 검증한다. */
class HomeDivisionPnlTest {
    private final PnlSnapshotLoader loader = mock(PnlSnapshotLoader.class);
    private final HomePnlQueryService service = new HomePnlQueryService(loader, mock(JdbcTemplate.class));
    private final AuthenticatedUser planner = new AuthenticatedUser(1L, UserRole.PLANNER, null);

    private static final Map<Long, Item> ITEMS = Map.of(
            1L, new Item(1L, "매출", null, "REVENUE", 1),
            2L, new Item(2L, "영업비용", null, "COST", 2));

    private Snapshot snapshot() {
        Values actual = new Values(Map.of(
                3L, Map.of(1L, new BigDecimal("1000"), 2L, new BigDecimal("700")),
                5L, Map.of(1L, new BigDecimal("9999"), 2L, new BigDecimal("1"))));
        Values plan = new Values(Map.of(3L, Map.of(1L, new BigDecimal("900"))));
        Values previous = new Values(Map.of(3L, Map.of(1L, new BigDecimal("950"), 2L, new BigDecimal("670"))));
        return new Snapshot("CONFIRMED", Period.MONTH, 2026, 10, List.of(new Org(3L, "F10", "MNO"), new Org(5L, "F13", "B2B")),
                ITEMS, List.of(30L, 50L), actual, plan, previous);
    }

    /** 목적: 고른 사업부의 실적·계획만 합하고, 계획에 없는 비용은 0이 아니라 null로 두는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 메모리 대역만. */
    @Test void returnsOnlySelectedDivisionWithoutFillingMissingPlan() {
        when(loader.load("MONTH", 2026, 10, 20L)).thenReturn(snapshot());
        HomeDivisionPnlResponse result = service.divisionPnl(planner, 2026, 10, 20L, 3L);
        assertThat(result.dataStatus()).isEqualTo("CONFIRMED");
        assertThat(result.included()).isTrue();
        assertThat(result.values()).containsExactly(
                new HomeDivisionPnlResponse.Value("REVENUE", "1000", "900", "950"),
                new HomeDivisionPnlResponse.Value("COST", "700", null, "670"),
                new HomeDivisionPnlResponse.Value("OP", "300", "900", "280"));
    }

    /** 목적: 그 달 출처에 없는 조직은 금액을 만들지 않는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 메모리 대역만. */
    @Test void divisionMissingFromSnapshotHasNoAmounts() {
        when(loader.load("MONTH", 2026, 10, null)).thenReturn(snapshot());
        HomeDivisionPnlResponse result = service.divisionPnl(planner, 2026, 10, null, 99L);
        assertThat(result.included()).isFalse();
        assertThat(result.values()).allMatch(v -> v.actual() == null && v.plan() == null && v.previousEstimate() == null);
    }

    @Test void executivesCanReadSameMonthlySource() {
        when(loader.load("MONTH", 2026, 10, 20L)).thenReturn(snapshot());
        AuthenticatedUser executive = new AuthenticatedUser(7L, UserRole.EXECUTIVE, null);
        assertThat(service.divisionPnl(executive, 2026, 10, 20L, 3L).values().get(2).previousEstimate()).isEqualTo("280");
    }

    @Test void missingPreviousEstimateStaysNull() {
        Snapshot s = snapshot();
        when(loader.load("MONTH", 2026, 10, 20L)).thenReturn(new Snapshot(s.dataStatus(), s.period(), s.year(), s.month(),
                s.orgs(), s.items(), s.sourceSubmissionIds(), s.actual(), s.plan(), Values.empty()));
        assertThat(service.divisionPnl(planner, 2026, 10, 20L, 3L).values()).allMatch(v -> v.previousEstimate() == null);
    }

    /** 목적: 경영기획팀이 아니면 조회할 수 없는지 확인한다.
     * Args: 없음. Returns: 없음. Raises: 검사 오류. Side Effects: 없음. */
    @Test void requiresPlannerRole() {
        AuthenticatedUser manager = new AuthenticatedUser(4L, UserRole.ORG_MANAGER, 3L);
        assertThatThrownBy(() -> service.divisionPnl(manager, 2026, 10, null, 3L)).isInstanceOf(RuntimeException.class);
        verifyNoInteractions(loader);
    }
}
