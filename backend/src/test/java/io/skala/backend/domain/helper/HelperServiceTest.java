package io.skala.backend.domain.helper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.security.AuthenticatedUser;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;

/** 질문 해석: 권한·입력 범위를 AI 호출 전에 거르고, AI 응답은 허용 값만 남기며, AI 실패는 503으로 알린다. */
class HelperServiceTest {
    private final HelperAiClient ai = mock(HelperAiClient.class);
    private final org.springframework.jdbc.core.JdbcTemplate jdbc = mock(org.springframework.jdbc.core.JdbcTemplate.class);
    private final io.skala.backend.domain.dashboard.service.ArchiveQueryService archive = mock(io.skala.backend.domain.dashboard.service.ArchiveQueryService.class);
    private final HelperService service = new HelperService(ai, Clock.fixed(Instant.parse("2026-12-02T00:00:00Z"), ZoneId.of("UTC")), jdbc, archive);
    private final ObjectMapper mapper = new ObjectMapper();
    private final AuthenticatedUser planner = new AuthenticatedUser(1L, UserRole.PLANNER, null);

    @Test void plannerGetsCleanedInterpretationAndOnlyQuestionAndYearAreSent() throws Exception {
        when(ai.interpret(any())).thenReturn(mapper.readTree("""
                {"intent":"find_explanation","organization":"B2B사업부","year":2024,"month":4,"keywords":["공공 SI","검수","검수"],"page":null}"""));
        var out = service.interpret(planner, " B2B사업부 2024년 4월 검수 소명 어디 있어? ", null, null);
        assertThat(out.intent()).isEqualTo("find_explanation");
        assertThat(out.keywords()).containsExactly("공공 SI", "검수");
        verify(ai).interpret(java.util.Map.of("question", "B2B사업부 2024년 4월 검수 소명 어디 있어?", "thisYear", 2026));
    }

    @Test void invalidValuesAreDropped() throws Exception {
        var out = HelperService.clean(mapper.readTree("{\"intent\":\"hack\",\"year\":1999,\"month\":13,\"keywords\":[\"" + "가".repeat(31) + "\"],\"organization\":5}"), 2026);
        assertThat(out).isEqualTo(new HelperService.Interpretation("unknown", null, null, null, java.util.List.of(), null, new HelperService.Changes(null, null, null, null), java.util.List.of()));
    }

    @Test void rejectsNonPlannerAndBadInputBeforeCallingAi() {
        assertThatThrownBy(() -> service.interpret(new AuthenticatedUser(2L, UserRole.ORG_MANAGER, 2L), "질문", null, null))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getCode()).isEqualTo("FORBIDDEN"));
        assertThatThrownBy(() -> service.interpret(planner, "  ", null, null)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.interpret(planner, "가".repeat(151), null, null)).isInstanceOf(BusinessException.class);
        verifyNoInteractions(ai);
    }

    @Test void aiFailureBecomesServiceUnavailable() {
        when(ai.interpret(any())).thenThrow(new RuntimeException("down"));
        assertThatThrownBy(() -> service.interpret(planner, "질문", null, null))
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.getCode()).isEqualTo("HELPER_AI_UNAVAILABLE"));
    }

    @Test void followUpAndFailedKeywordsAreSentAsConditionsOnlyAndAnswersAreCleaned() throws Exception {
        when(ai.interpret(any())).thenReturn(mapper.readTree("""
                {"intent":"follow_up","changes":{"organization":null,"year":null,"month":5,"keywords":null},"suggestions":["검수","인도","납기"]}"""));
        when(jdbc.queryForList(anyString(), eq(Long.class), eq("B2B사업부"))).thenReturn(java.util.List.of(7L));
        when(archive.explanationItemNames(7L, 2024, 4)).thenReturn(java.util.List.of("공공 SI 검수", "제휴상품"));
        var last = new HelperService.SearchContext(" B2B사업부 ", 2024, 4, java.util.List.of("검수", " "));
        var out = service.interpret(planner, "그럼 5월은?", last, java.util.List.of("납품", "납품", ""));
        assertThat(out.intent()).isEqualTo("follow_up");
        assertThat(out.changes()).isEqualTo(new HelperService.Changes(null, null, 5, null));
        // 대체 검색어는 직전 검색과 같은 범위의 항목 이름에 들어 있는 말만 남는다(HELP-07: 막연한 일반어 차단)
        assertThat(out.suggestions()).containsExactly("검수");
        var body = org.mockito.ArgumentCaptor.forClass(Object.class);
        verify(ai).interpret(body.capture());
        assertThat(body.getValue().toString()).contains("lastSearch", "B2B사업부", "failedKeywords=[납품]", "itemNames=[공공 SI 검수, 제휴상품]").doesNotContain("소명 원문");
    }

    @Test void itemNamesComeFromTheSearchScopeEvenWhenTheOrganizationIsUnknown() throws Exception {
        when(ai.interpret(any())).thenReturn(mapper.readTree("""
                {"intent":"find_explanation","suggestions":["외주용역비","하청"]}"""));
        when(archive.explanationItemNames(null, 2026, 10)).thenReturn(java.util.List.of("기타외주용역비"));
        var last = new HelperService.SearchContext(null, 2026, 10, java.util.List.of("하청"));
        var out = service.interpret(planner, "10월 하청 소명", last, java.util.List.of("하청"));
        assertThat(out.suggestions()).containsExactly("외주용역비");
        verify(archive).explanationItemNames(null, 2026, 10);
    }
}
