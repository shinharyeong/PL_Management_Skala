package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import io.skala.backend.domain.dashboard.dto.HomeStatusResponse;
import io.skala.backend.domain.dashboard.dto.HomeTodoResponse;
import io.skala.backend.domain.dashboard.service.HomeQueryService;
import io.skala.backend.domain.review.dto.EvidenceResponse;
import io.skala.backend.domain.review.dto.ExplanationResponse;
import io.skala.backend.domain.review.dto.ReviewItemDetailResponse;
import io.skala.backend.domain.review.service.ReviewEvidenceService;
import io.skala.backend.domain.review.service.ReviewItemQueryService;
import io.skala.backend.domain.review.value.ExplanationVerdict;
import io.skala.backend.domain.review.value.GapComparisonType;
import io.skala.backend.domain.financial.value.Scenario;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.security.AuthenticatedUser;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** 심층 업무 도구의 기준·권한 연결·계산 의미를 DB와 모델 없이 검증한다. */
class DecisionBusinessToolsTest {
    private final DecisionAssistantJson json = new DecisionAssistantJson(new ObjectMapper().registerModule(new JavaTimeModule()));
    private final DecisionBusinessReadStore store = mock(DecisionBusinessReadStore.class);
    private final DecisionBaselineLoader baselines = mock(DecisionBaselineLoader.class);
    private final ReviewItemQueryService review = mock(ReviewItemQueryService.class);
    private final ReviewEvidenceService evidence = mock(ReviewEvidenceService.class);
    private final HomeQueryService home = mock(HomeQueryService.class);
    private final DecisionBusinessTools tools = new DecisionBusinessTools(store, baselines, new DecisionScenarioCalculator(), review, evidence, home, json);
    private final OffsetDateTime now = OffsetDateTime.parse("2026-11-26T00:00:00Z");
    private final AuthenticatedUser actor = new AuthenticatedUser(7L, UserRole.PLANNER, null);
    private DecisionAssistantGateway.Run run;

    /** 목적: 단일 조직의 고정 연간 전망을 메모리에서 구성한다. Args: 없음. Returns: 없음.
     * Raises: 없음. Side Effects: 메모리 초기화만. */
    @BeforeEach void prepare() { run = new DecisionAssistantGateway.Run(actor, snapshot("3", 11), null, now.toInstant().plusSeconds(180), "목표 1070억, 매출 200억과 비용 30억 가정을 검토해줘"); }

    /** 목적: 저장 분석 없이 매출·마진·비용 가정을 기존 계산기로 정확히 계산한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리만. */
    @Test void simulatesConditionalEffectsWithoutPromotingAssumptions() {
        ObjectNode input = simulation();
        input.withArray("candidates").add(candidate("c2", "NET_PROFIT", "30", null, "OPERATIONS", ""));
        var data = data(tools.simulate(run, tools.normalize("scenario_simulate", input)));
        assertThat(data.at("/result/conditionalEffectWon").asText()).isEqualTo("8000000000");
        assertThat(data.at("/result/conditionalOutlookWon").asText()).isEqualTo("100000000000");
        assertThat(data.at("/result/conditionalGapWon").asText()).isEqualTo("7000000000");
        assertThat(data.at("/result/reviewedEffectWon").asText()).isEqualTo("0");
        assertThat(data.at("/candidates/0/evidenceStatus").asText()).isEqualTo("ASSUMPTION");
        assertThat(data.path("saved").booleanValue()).isFalse(); assertThat(data.path("needsConfirmation").booleanValue()).isTrue();
        verifyNoInteractions(store, baselines, review, evidence, home);
    }

    /** 목적: AI의 exclude_none 직렬화로 빠진 직접 증익 후보의 공헌율을 null로 복구한다.
     * Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 계산만. */
    @Test void acceptsAiSerializedNetProfitWithoutNullMarginField() {
        ObjectNode input = simulation();
        ObjectNode candidate = candidate("net", "NET_PROFIT", "30", null, "OPERATIONS", "");
        candidate.remove("contributionMarginPercent");
        input.withArray("candidates").removeAll().add(candidate);
        JsonNode normalized = tools.normalize("scenario_simulate", input);
        assertThat(normalized.at("/candidates/0/contributionMarginPercent").isNull()).isTrue();
        assertThat(data(tools.simulate(run, normalized)).at("/result/conditionalEffectWon").asText()).isEqualTo("3000000000");
        candidate.put("contributionMarginPercent", "25");
        assertThatThrownBy(() -> tools.normalize("scenario_simulate", input)).isInstanceOf(IllegalArgumentException.class);
    }

    /** 목적: 보호 비용·중복·기반영 금액·실적 기간을 실제 계산기 제약에 연결한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리만. */
    @Test void preservesProtectedAndDuplicateExclusionsAndEmbeddedCosts() {
        ObjectNode input = simulation(); input.withArray("protectedCategories").add("HEADCOUNT");
        var candidates = input.withArray("candidates"); candidates.removeAll();
        candidates.add(candidate("a", "NET_PROFIT", "30", null, "HEADCOUNT", ""));
        candidates.add(candidate("b", "NET_PROFIT", "10", null, "OPERATIONS", "same"));
        candidates.add(candidate("c", "NET_PROFIT", "10", null, "OPERATIONS", "same"));
        ObjectNode valid = candidate("d", "REVENUE", "200", "25", "REVENUE", "");
        valid.put("implementationCostEok", "10").put("embeddedEffectEok", "5"); candidates.add(valid);
        ObjectNode actual = candidate("e", "NET_PROFIT", "10", null, "OPERATIONS", ""); actual.put("recognitionMonth", 11); candidates.add(actual);
        var result = data(tools.simulate(run, tools.normalize("scenario_simulate", input))).path("result");
        assertThat(result.path("conditionalEffectWon").asText()).isEqualTo("3500000000");
        assertThat(result.at("/effects/0/exclusionReasons").toString()).contains("PROTECTED_CATEGORY");
        assertThat(result.at("/effects/1/exclusionReasons").toString()).contains("DUPLICATE_EFFECT");
        assertThat(result.at("/effects/4/exclusionReasons").toString()).contains("ALREADY_ACTUAL_PERIOD");
    }

    /** 목적: 모델이 검토 완료·다른 기준·잘못된 숫자를 주입하지 못하게 한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리만. */
    @Test void rejectsScopeAndNumericInjection() {
        for (String field : List.of("masterId", "userId", "sql")) {
            ObjectNode input = simulation(); input.put(field, "1");
            assertThatThrownBy(() -> tools.normalize("scenario_simulate", input)).isInstanceOf(IllegalArgumentException.class);
        }
        for (String field : List.of("evidenceStatus", "approved", "reviewed")) {
            ObjectNode input = simulation(); ((ObjectNode) input.at("/candidates/0")).put(field, "REVIEWED");
            assertThatThrownBy(() -> tools.normalize("scenario_simulate", input)).isInstanceOf(IllegalArgumentException.class);
        }
        for (String value : List.of("1e3", "-1", "01", "0", "1.000000001")) {
            ObjectNode input = simulation(); input.put("targetProfitEok", value);
            assertThatThrownBy(() -> tools.normalize("scenario_simulate", input)).isInstanceOf(IllegalArgumentException.class);
        }
        ObjectNode wrongYear = simulation(); wrongYear.put("targetYear", 2027);
        assertThatThrownBy(() -> tools.simulate(run, tools.normalize("scenario_simulate", wrongYear))).isInstanceOf(DecisionAssistantTools.ToolFailure.class);
        ObjectNode wrongOrg = simulation(); ((ObjectNode) wrongOrg.at("/candidates/0")).put("organizationId", "99");
        assertThatThrownBy(() -> tools.simulate(run, tools.normalize("scenario_simulate", wrongOrg))).isInstanceOf(RuntimeException.class);
        ObjectNode empty = simulation(); empty.withArray("candidates").removeAll();
        assertThatThrownBy(() -> tools.normalize("scenario_simulate", empty)).isInstanceOf(IllegalArgumentException.class);
    }

    /** 목적: 아직 관찰하지 않은 소명을 ID만으로 상세 조회하지 못하게 한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리만. */
    @Test void requiresActualPriorExplanationObservation() {
        assertThatThrownBy(() -> tools.detail(run, normalize("explanation_detail", Map.of("explanationId", "8"))))
                .isInstanceOf(DecisionAssistantTools.ToolFailure.class).hasMessageContaining("먼저 소명");
        verifyNoInteractions(store, review, evidence);
        observation("explanation_overview", "ERROR", Map.of("items", List.of(Map.of("explanationId", "8"))));
        assertThatThrownBy(() -> tools.detail(run, normalize("explanation_detail", Map.of("explanationId", "8"))))
                .isInstanceOf(DecisionAssistantTools.ToolFailure.class);
        verifyNoInteractions(store, review, evidence);
    }

    /** 목적: 실제 관찰 ID를 서버 원천에 다시 연결하고 기존 상세·근거 서비스를 페이지로 공개한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리 대역 읽기만. */
    @Test void derivesReviewItemFromObservedExplanationAndStripsMutationTokens() {
        observation("explanation_overview", "SUCCESS", Map.of("items", List.of(Map.of("explanationId", "8"))));
        when(store.explanation("8", List.of("20"))).thenReturn(new DecisionBusinessReadStore.ExplanationLink("70", "20", "10", "1", "9", 2026, 11, "ACTUAL"));
        var explanation = new ExplanationResponse("8", 1, "근거 요청", null, now, now, "계약 변경으로 외주 단가가 감소했습니다.", null, now,
                ExplanationVerdict.ACCEPTED, "수락", null, null, List.of());
        when(review.detail(70L, actor)).thenReturn(new ReviewItemDetailResponse("70", "A사업부 / 외주비", Scenario.ACTUAL, 11, null, List.of(), null, List.of(explanation), "secret-write-token"));
        when(evidence.evidence(70L, actor)).thenReturn(new EvidenceResponse(List.of(new EvidenceResponse.Item("손익", "C12", null, "외주 계약", "123.456"))));
        var data = data(tools.detail(run, normalize("explanation_detail", Map.of("explanationId", "8"))));
        assertThat(data.at("/source/reviewItemId").asText()).isEqualTo("70"); assertThat(data.at("/selectedExplanation/answer").asText()).contains("외주 단가");
        assertThat(data.at("/evidence/0/amount").asText()).isEqualTo("123.456"); assertThat(data.toString()).doesNotContain("secret-write-token", "stateToken");
        verify(review).detail(70L, actor); verify(evidence).evidence(70L, actor);
    }

    /** 목적: 다른 조직의 소명 원천이나 변경된 수락 상태를 상세 조회에 사용하지 못하게 한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리 대역 읽기만. */
    @Test void rejectsExplanationOutsideFixedOrganization() {
        observation("approved_explanations", "SUCCESS", Map.of("items", List.of(Map.of("facts", Map.of("explanationId", "8")))));
        when(store.explanation("8", List.of("20"))).thenReturn(new DecisionBusinessReadStore.ExplanationLink("70", "20", "10", "99", "9", 2026, 11, "ACTUAL"));
        assertThatThrownBy(() -> tools.detail(run, normalize("explanation_detail", Map.of("explanationId", "8"))))
                .isInstanceOf(DecisionAssistantTools.ToolFailure.class);
        verifyNoInteractions(review, evidence);
    }

    /** 목적: 과거 확정본 부재를 숨기지 않고 같은 조직·항목·분류의 월별 반복만 표시한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리 대역 읽기만. */
    @Test void reportsMissingPeriodsAndRepeatedCategoriesWithExactSources() {
        when(store.historicalBaseline(2026, 10, now)).thenReturn(new Baseline("2", "master10", 2026, 10, now.minusMonths(1), 1));
        when(baselines.load(2L)).thenReturn(snapshot("2", 10));
        when(store.trend(any(), eq(GapComparisonType.ACTUAL_VS_PLAN), isNull(), isNull(), eq(200))).thenAnswer(invocation -> {
            Snapshot snapshot = invocation.getArgument(0);
            return new DecisionBusinessReadStore.TrendPage(1, List.of(trendRow(snapshot)));
        });
        var data = data(tools.trends(run, normalize("explanation_trends", Map.of())));
        assertThat(data.path("complete").booleanValue()).isFalse(); assertThat(data.at("/periods/2/status").asText()).isEqualTo("MISSING_BASELINE");
        assertThat(data.at("/repetitions/0/periodCount").intValue()).isEqualTo(2);
        assertThat(data.at("/items/0/masterId").asText()).isEqualTo("3"); assertThat(data.at("/items/1/masterId").asText()).isEqualTo("2");
        verify(store).historicalBaseline(2026, 10, now); verify(baselines, never()).load(3L);
    }

    /** 목적: 읽기 원천 상한을 전체 분석 완료로 오인하지 않게 하고 실제 페이지 원문을 보존한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리 대역 읽기만. */
    @Test void exposesTruncationAndOnlyAdmitsActuallyReturnedTrendIds() {
        when(store.trend(any(), any(), any(), any(), eq(200))).thenReturn(new DecisionBusinessReadStore.TrendPage(201, List.of(trendRow(run.snapshot))));
        var data = data(tools.trends(run, normalize("explanation_trends", Map.of("months", 2))));
        assertThat(data.path("complete").booleanValue()).isFalse(); assertThat(data.at("/periods/0/status").asText()).isEqualTo("TRUNCATED");
        observation("explanation_trends", "SUCCESS", Map.of("items", List.of(trendRow(snapshot("2", 10)))));
        assertThatThrownBy(() -> tools.detail(run, normalize("explanation_detail", Map.of("explanationId", "810"))))
                .isInstanceOf(DecisionAssistantTools.ToolFailure.class);
        verify(store).explanation("810", List.of("20"));
    }

    /** 목적: 전사 API 집계와 고정 조직 상세의 범위 및 실제 미회신 상태를 분리한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 메모리 대역 읽기만. */
    @Test void distinguishesLiveWorkflowFromPinnedFinancialState() throws Exception {
        when(home.status(actor, 2026, 11)).thenReturn(new HomeStatusResponse("CONFIRMED", null, List.of(), now, 2L, List.of(new HomeStatusResponse.Step("EXPLAINED", "소명 완료", 1L, 2L, null))));
        when(home.todos(actor, "MONTHLY", 2026, 11)).thenReturn(new HomeTodoResponse(List.of(new HomeTodoResponse.Item("REVIEW_NEEDED", "검토 필요", 2L, null))));
        when(store.workflow(run.snapshot, "1")).thenReturn(List.of(Map.of("organizationId", "1", "waitingReplyCount", 2)));
        var data = data(tools.workflow(run, normalize("workflow_status", Map.of("organizationId", "1"))));
        assertThat(data.path("scope").asText()).isEqualTo("LIVE_MONTHLY_WORKFLOW");
        assertThat(data.at("/organizations/0/waitingReplyCount").intValue()).isEqualTo(2);
        assertThat(data.path("executed").booleanValue()).isFalse(); assertThat(data.path("needsConfirmation").booleanValue()).isTrue();
        assertThat(data.at("/status/dDay").isInt()).isTrue(); assertThat(data.at("/status/steps/0/done").isInt()).isTrue();
        assertThat(data.at("/todos/0/count").isInt()).isTrue();
        assertThat(new ObjectMapper().readTree(data.toString())).isEqualTo(data);
    }

    /** 목적: 허용되지 않은 기간·식별자·페이지·필드를 거부한다. Args: 없음. Returns: 없음.
     * Raises: AssertionError. Side Effects: 없음. */
    @Test void rejectsInvalidDeepQueryRanges() {
        for (Map<String, Object> args : List.<Map<String, Object>>of(Map.of("months", 7), Map.of("months", 1), Map.of("offset", -1), Map.of("limit", 21), Map.of("year", 2024), Map.of("comparison", "ANY")))
            assertThatThrownBy(() -> normalize("explanation_trends", args)).isInstanceOf(IllegalArgumentException.class);
        for (String id : List.of("0", "-1", "../2", "9223372036854775808"))
            assertThatThrownBy(() -> normalize("explanation_detail", Map.of("explanationId", id))).isInstanceOf(IllegalArgumentException.class);
    }

    /** 목적: 합성 기준을 생성한다. Args: id 기준, month 기준월. Returns: 고정 기준. Raises: 없음. Side Effects: 없음. */
    private Snapshot snapshot(String id, int month) { return new Snapshot(id, "master" + month, 2026, month, now, List.of("20"), List.of(new Organization("1", "A", "A사업부", "100000000000", "8000000000", "92000000000")), "92000000000"); }
    /** 목적: 도구 인자를 정규화한다. Args: name 도구, args 인자. Returns: 정규 JSON. Raises: 검증 오류. Side Effects: 없음. */
    private JsonNode normalize(String name, Map<String, Object> args) { return tools.normalize(name, json.tree(args)); }
    /** 목적: 도구 결과를 검증용 JSON으로 변환한다. Args: value 도구 결과. Returns: JSON. Raises: 변환 오류. Side Effects: 없음. */
    private JsonNode data(DecisionAssistantTools.ToolValue value) { return json.tree(value.data()); }
    /** 목적: 계산 요청의 기본 가정을 구성한다. Args: 없음. Returns: 요청 JSON. Raises: 없음. Side Effects: 없음. */
    private ObjectNode simulation() {
        ObjectNode result = (ObjectNode) json.tree(Map.of("targetProfitEok", "1070", "targetYear", 2026, "protectedCategories", List.of()));
        result.putArray("candidates").add(candidate("c1", "REVENUE", "200", "25", "REVENUE", "")); return result;
    }
    /** 목적: 모든 계산 가정이 명시된 후보를 구성한다. Args: id 식별자, type 효과 유형, amount 억원, margin 공헌율, category 비용 성격, duplicate 중복 묶음.
     * Returns: 후보 JSON. Raises: 없음. Side Effects: 없음. */
    private ObjectNode candidate(String id, String type, String amount, String margin, String category, String duplicate) {
        ObjectNode result = (ObjectNode) json.tree(Map.of("id", id, "organizationId", "1", "title", "검증 전 가정", "type", type, "amountEok", amount,
                "implementationCostEok", "0", "embeddedEffectEok", "0", "recognitionMonth", 12, "category", category, "duplicateGroup", duplicate));
        result.put("contributionMarginPercent", margin); result.put("assumptionNote", "사용자 입력을 바탕으로 한 미검증 가정"); return result;
    }
    /** 목적: 실제 실행 형식의 관찰을 원장에 추가한다. Args: tool 도구, status 상태, data 자료. Returns: 없음. Raises: 없음. Side Effects: 메모리 원장만 갱신. */
    private void observation(String tool, String status, Object data) { run.observations.add(new Observation("obs-" + (run.observations.size() + 1), tool, tool, status, new Basis("3", 2026, 11, null, null, now, "고정 기준"), json.tree(data), List.of())); }
    /** 목적: 같은 분류를 가진 월별 소명 관찰을 구성한다. Args: snapshot 기준. Returns: 원문·출처를 가진 자료. Raises: 없음. Side Effects: 없음. */
    private Map<String, Object> trendRow(Snapshot snapshot) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("organizationId", "1"); result.put("organizationName", "A사업부"); result.put("reportItemId", "9"); result.put("itemName", "외주비");
        result.put("categoryId", "5"); result.put("categoryName", "단가 변동"); result.put("year", 2026); result.put("month", snapshot.baseMonth());
        result.put("masterId", snapshot.masterId()); result.put("explanationId", "8" + snapshot.baseMonth()); result.put("sourceSubmissionId", "20"); result.put("answer", "외주 계약 단가 변경"); return result;
    }
}
