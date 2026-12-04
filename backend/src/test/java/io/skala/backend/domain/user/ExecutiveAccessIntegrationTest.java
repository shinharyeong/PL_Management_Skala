package io.skala.backend.domain.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.support.PostgresIntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * 경영진(EXECUTIVE): P&L Agent가 쓰는 조회 API만 열리고, 기획 전용·쓰기 API는 계속 403인지 검증한다.
 * 조직 담당자 권한이 넓어지지 않았는지도 함께 본다. 설계: docs/development/executive-pl-agent.md 3.3
 */
@AutoConfigureMockMvc
@EnabledIfEnvironmentVariable(named = "TEST_DB_URL", matches = ".+")
class ExecutiveAccessIntegrationTest extends PostgresIntegrationTest {

    static final String PASSWORD = "Executive-test-2026!";

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper objectMapper;
    @Autowired
    PasswordEncoder passwordEncoder;

    /** P&L Agent 허용 조회 경로(문서 3.3). 데이터가 없으면 404·422일 수 있으나 권한 거부(403)는 아니어야 한다. */
    static final List<String> READABLE = List.of(
            "/api/v1/home/status",
            "/api/v1/home/pnl?period=YEAR&year=2026",
            "/api/v1/home/divisions?period=YEAR&year=2026",
            "/api/v1/home/op-drivers?period=YEAR&year=2026",
            "/api/v1/home/waterfall?period=YEAR&year=2026",
            "/api/v1/masters?year=2026",
            "/api/v1/organizations",
            "/api/v1/report/explanations?year=2026&month=1&comparison=ACTUAL_VS_PLAN",
            "/api/v1/report/templates",
            "/api/v1/report/periods?year=2026",
            "/api/v1/insight/summary",
            "/api/v1/insight/signals",
            "/api/v1/insight/runs");

    /** 경영진에게 열지 않는 기획 전용 조회. */
    static final List<String> PLANNER_ONLY = List.of(
            "/api/v1/home/todos?tab=ALL",
            "/api/v1/insight/checks",
            "/api/v1/report/metrics",
            "/api/v1/gap-thresholds/current",
            "/api/v1/annual-masters?year=2026");

    @Test
    void executiveLogsInWithoutMenusAndReadsOnlyAllowedApis() throws Exception {
        String token = login(user("EXECUTIVE", null));
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("EXECUTIVE"))
                .andExpect(jsonPath("$.homePath").value("/pl-agent/"))
                .andExpect(jsonPath("$.menus").isEmpty());
        mvc.perform(get("/api/v1/me/badges").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadNotifications").doesNotExist())
                .andExpect(jsonPath("$.openRequests").doesNotExist());

        for (String path : READABLE) assertThat(statusOf(get(path), token)).as(path).isNotIn(401, 403);
        for (String path : PLANNER_ONLY) assertThat(statusOf(get(path), token)).as(path).isEqualTo(403);
        // 쓰기: 인사이트 실행·백필, 지표 등록 — 본문 검증보다 권한 검사가 먼저다
        assertThat(statusOf(post("/api/v1/insight/runs?masterId=1"), token)).as("insight run").isEqualTo(403);
        assertThat(statusOf(post("/api/v1/insight/backfill?fromYear=2026&toYear=2026"), token)).as("insight backfill").isEqualTo(403);
    }

    @Test
    void orgManagerStillCannotReadPlannerWideApis() throws Exception {
        Long orgId = jdbc.queryForObject("INSERT INTO organization(code, name) VALUES (?, '경영진 테스트부문') RETURNING id",
                Long.class, "X" + UUID.randomUUID().toString().substring(0, 8));
        String token = login(user("ORG_MANAGER", orgId));
        for (String path : READABLE) {
            if (path.startsWith("/api/v1/home/status")) continue;   // 조직 담당자 홈 상태는 별도 규칙이 없다(기획 전용이면 403)
            assertThat(statusOf(get(path), token)).as(path).isEqualTo(403);
        }
    }

    @Test
    void executiveRoleRequiresNoOrganization() {
        Long orgId = jdbc.queryForObject("INSERT INTO organization(code, name) VALUES (?, '경영진 제약') RETURNING id",
                Long.class, "Y" + UUID.randomUUID().toString().substring(0, 8));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO app_user(email, name, role, organization_id) VALUES (?, '경영진', 'EXECUTIVE', ?)",
                "exec-org-" + UUID.randomUUID() + "@sk.com", orgId)).hasMessageContaining("app_user_check");
    }

    private String user(String role, Long organizationId) {
        String email = role.toLowerCase() + "-" + UUID.randomUUID().toString().substring(0, 8) + "@sk.com";
        jdbc.update("INSERT INTO app_user(email, name, role, organization_id, password_hash) VALUES (?, '테스트', ?, ?, ?)",
                email, role, organizationId, passwordEncoder.encode(PASSWORD));
        return email;
    }

    private String login(String email) throws Exception {
        String body = mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("email", email, "password", PASSWORD))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(body).get("token").asText();
    }

    private int statusOf(MockHttpServletRequestBuilder request, String token) throws Exception {
        return mvc.perform(request.header("Authorization", "Bearer " + token)
                .header("Idempotency-Key", UUID.randomUUID().toString())).andReturn().getResponse().getStatus();
    }
}
