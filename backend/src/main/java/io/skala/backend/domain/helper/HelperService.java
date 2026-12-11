package io.skala.backend.domain.helper;

import com.fasterxml.jackson.databind.JsonNode;
import io.skala.backend.domain.dashboard.service.ArchiveQueryService;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** 셀장고 헬퍼: 해석이 애매한 자유 입력에만 AI로 의도·사업부 표현·연도·월·검색어를 뽑는다. 검색·권한·바로가기는 만들지 않는다. */
@Service
@RequiredArgsConstructor
public class HelperService {

    static final List<String> INTENTS = List.of("find_explanation", "follow_up", "procedure", "status_question", "navigate", "unknown");
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    private final HelperAiClient ai;
    private final Clock clock;
    private final JdbcTemplate jdbc;
    private final ArchiveQueryService archive;

    /** 이어 묻기에서 바뀐 값(바뀌지 않은 값은 null). keywords 가 null이 아니면 검색어를 그 값으로 바꾼다. */
    public record Changes(String organization, Integer year, Integer month, List<String> keywords) {
    }

    /** 직전 검색 조건(소명 원문 없음). 이어 묻기 해석에만 쓴다. */
    public record SearchContext(String organization, Integer year, Integer month, List<String> keywords) {
    }

    public record Interpretation(String intent, String organization, Integer year, Integer month, List<String> keywords, String page,
                                 Changes changes, List<String> suggestions) {
    }

    /** 목적: 질문을 해석한다. 질문 한 줄, 기준 연도, (있으면) 직전 검색 조건·결과 없던 검색어만 모델에 보낸다(소명 원문·사용자 정보 없음).
     * Args: user 경영기획팀 사용자, question 1~150자, last 직전 검색 조건(선택), failedKeywords 결과 없던 검색어(선택).
     * Returns: 검증한 해석. Raises: 권한·입력 오류, AI 사용 불가(503). Side Effects: AI 호출 1회, 저장 없음. */
    public Interpretation interpret(AuthenticatedUser user, String question, SearchContext last, List<String> failedKeywords) {
        user.requireRole(UserRole.PLANNER);
        String text = question == null ? "" : question.strip();
        if (text.isEmpty() || text.length() > 150) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "질문은 1~150자로 입력해 주세요.");
        }
        int thisYear = LocalDate.now(clock.withZone(KST)).getYear();
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("question", text);
        body.put("thisYear", thisYear);
        SearchContext context = cleanContext(last, thisYear);
        if (context != null) body.put("lastSearch", context);
        List<String> failed = words(failedKeywords, 5);
        List<String> itemNames = null;
        if (!failed.isEmpty()) {
            body.put("failedKeywords", failed);
            // 대체 검색어 후보: 직전 검색과 같은 사업부·연도·월에서 승인본 소명이 있는 항목 이름만 보낸다(소명 원문은 보내지 않는다).
            itemNames = explanationItemNames(context);
            body.put("itemNames", itemNames);
        }
        JsonNode reply;
        try {
            reply = ai.interpret(body);
        } catch (RuntimeException e) {
            throw new BusinessException(HttpStatus.SERVICE_UNAVAILABLE, "HELPER_AI_UNAVAILABLE", "질문 해석을 지금 사용할 수 없습니다.");
        }
        Interpretation out = clean(reply, thisYear);
        return itemNames == null ? out : new Interpretation(out.intent(), out.organization(), out.year(), out.month(), out.keywords(),
                out.page(), out.changes(), grounded(out.suggestions(), itemNames));
    }

    /** 직전 검색 범위의 항목 이름. 사업부 이름이 정확히 한 조직과 맞으면 그 조직으로 좁히고, 아니면 사업부 조건 없이 찾는다. */
    private List<String> explanationItemNames(SearchContext context) {
        if (context == null) return archive.explanationItemNames(null, null, null);
        List<Long> orgs = context.organization() == null ? List.of()
                : jdbc.queryForList("SELECT id FROM organization WHERE name = ?", Long.class, context.organization());
        return archive.explanationItemNames(orgs.size() == 1 ? orgs.get(0) : null, context.year(), context.month());
    }

    /** 대체 검색어는 근거 목록(항목 이름)에 들어 있는 말만 남긴다. 목록에 없는 일반어를 내면 다시 0건이 되기 때문이다. */
    static List<String> grounded(List<String> suggestions, List<String> itemNames) {
        List<String> names = itemNames.stream().map(name -> name.replace(" ", "")).toList();
        return suggestions.stream().filter(word -> {
            String compact = word.replace(" ", "");
            return names.stream().anyMatch(name -> name.contains(compact) || compact.contains(name));
        }).toList();
    }

    /** AI 응답을 다시 검증해 허용 값만 남긴다(서버가 신뢰 경계). */
    static Interpretation clean(JsonNode node, int thisYear) {
        if (node == null || !node.isObject()) {
            throw new BusinessException(HttpStatus.SERVICE_UNAVAILABLE, "HELPER_AI_UNAVAILABLE", "질문 해석을 지금 사용할 수 없습니다.");
        }
        String intent = INTENTS.contains(node.path("intent").asText("")) ? node.path("intent").asText() : "unknown";
        String org = text(node.path("organization"), 40);
        Integer year = node.path("year").isInt() && node.path("year").asInt() >= 2000 && node.path("year").asInt() <= thisYear + 1 ? node.path("year").asInt() : null;
        Integer month = node.path("month").isInt() && node.path("month").asInt() >= 1 && node.path("month").asInt() <= 12 ? node.path("month").asInt() : null;
        List<String> keywords = new ArrayList<>();
        for (JsonNode k : node.path("keywords")) {
            String word = text(k, 30);
            if (word != null && !keywords.contains(word) && keywords.size() < 5) keywords.add(word);
        }
        JsonNode raw = node.path("changes");
        Integer cYear = raw.path("year").isInt() && raw.path("year").asInt() >= 2000 && raw.path("year").asInt() <= thisYear + 1 ? raw.path("year").asInt() : null;
        Integer cMonth = raw.path("month").isInt() && raw.path("month").asInt() >= 1 && raw.path("month").asInt() <= 12 ? raw.path("month").asInt() : null;
        List<String> cKeywords = raw.path("keywords").isArray() ? wordsOf(raw.path("keywords"), 5) : null;
        Changes changes = new Changes(text(raw.path("organization"), 40), cYear, cMonth, cKeywords);
        return new Interpretation(intent, org, year, month, keywords, text(node.path("page"), 40), changes, wordsOf(node.path("suggestions"), 2));
    }

    private static List<String> wordsOf(JsonNode array, int limit) {
        List<String> out = new ArrayList<>();
        for (JsonNode k : array) {
            String word = text(k, 30);
            if (word != null && !out.contains(word) && out.size() < limit) out.add(word);
        }
        return out;
    }

    private static List<String> words(List<String> values, int limit) {
        List<String> out = new ArrayList<>();
        for (String value : values == null ? List.<String>of() : values) {
            String word = value == null ? "" : value.strip();
            if (!word.isEmpty() && word.length() <= 30 && !out.contains(word) && out.size() < limit) out.add(word);
        }
        return out;
    }

    private static SearchContext cleanContext(SearchContext last, int thisYear) {
        if (last == null) return null;
        String org = last.organization() == null || last.organization().isBlank() || last.organization().strip().length() > 40 ? null : last.organization().strip();
        Integer year = last.year() != null && last.year() >= 2000 && last.year() <= thisYear + 1 ? last.year() : null;
        Integer month = last.month() != null && last.month() >= 1 && last.month() <= 12 ? last.month() : null;
        return new SearchContext(org, year, month, words(last.keywords(), 5));
    }

    private static String text(JsonNode node, int max) {
        if (!node.isTextual() || node.asText().isBlank()) return null;
        String v = node.asText().strip();
        return v.length() > max ? null : v;
    }
}
