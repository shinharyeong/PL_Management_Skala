package io.skala.backend.domain.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.support.PostgresIntegrationTest;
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

@AutoConfigureMockMvc
@EnabledIfEnvironmentVariable(named = "TEST_DB_URL", matches = ".+")
class AuthFlowIntegrationTest extends PostgresIntegrationTest {

    static final String PASSWORD = "Skala-test-2026!";

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    ObjectMapper objectMapper;
    @Autowired
    PasswordEncoder passwordEncoder;

    @Test
    void orgManagerLogsInSeesOwnMenusAndLogsOut() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        Long orgId = jdbc.queryForObject("INSERT INTO organization(code, name) VALUES (?, '테스트부문') RETURNING id", Long.class, "A" + suffix);
        String email = "org-" + suffix + "@sk.com";
        jdbc.update("INSERT INTO app_user(email, name, role, organization_id, password_hash) VALUES (?, '담당자', 'ORG_MANAGER', ?, ?)",
                email, orgId, passwordEncoder.encode(PASSWORD));

        mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", "wrong-password"))))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));

        String body = mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email.toUpperCase(), "password", PASSWORD))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.me.role").value("ORG_MANAGER"))
                .andExpect(jsonPath("$.me.organization.code").value("A" + suffix))
                .andExpect(jsonPath("$.me.homePath").value("/requests"))
                .andReturn().getResponse().getContentAsString();
        String token = objectMapper.readTree(body).get("token").asText();

        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.menus[0].key").value("INBOX"));
        mvc.perform(get("/api/v1/me/badges").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.openRequests").value(0))
                .andExpect(jsonPath("$.unreadNotifications").doesNotExist());

        mvc.perform(delete("/api/v1/auth/session").header("Authorization", "Bearer " + token)
                        .header("Idempotency-Key", UUID.randomUUID().toString()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
    }

    @Test
    void plannerGetsPlannerMenusAndBadges() throws Exception {
        String email = "plan-" + UUID.randomUUID().toString().substring(0, 8) + "@sktelecom.com";
        jdbc.update("INSERT INTO app_user(email, name, role, password_hash) VALUES (?, '기획', 'PLANNER', ?)", email, passwordEncoder.encode(PASSWORD));
        JsonNode login = objectMapper.readTree(mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", PASSWORD))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        assertThat(login.at("/me/organization").isNull()).isTrue();
        assertThat(login.at("/me/homePath").asText()).isEqualTo("/planning");
        mvc.perform(get("/api/v1/me/badges").header("Authorization", "Bearer " + login.get("token").asText()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unreadNotifications").value(0))
                .andExpect(jsonPath("$.openRequests").doesNotExist());
    }

    /** 목적: 없는 계정·비밀번호 미설정·비활성 계정을 같은 오류로 거부해 계정 존재 여부를 알려 주지 않는지 확인한다. */
    @Test
    void unknownPasswordlessOrInactiveAccountGetsSameError() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String passwordless = "nopw-" + suffix + "@sk.com";
        String inactive = "off-" + suffix + "@sk.com";
        jdbc.update("INSERT INTO app_user(email, name, role) VALUES (?, '비번없음', 'PLANNER')", passwordless);
        jdbc.update("INSERT INTO app_user(email, name, role, active, password_hash) VALUES (?, '비활성', 'PLANNER', false, ?)",
                inactive, passwordEncoder.encode(PASSWORD));
        for (String email : new String[] {"nobody-" + suffix + "@sk.com", passwordless, inactive}) {
            mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", email, "password", PASSWORD))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
        }
        mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", passwordless, "code", "123456"))))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/auth/codes").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", passwordless))))
                .andExpect(status().isUnauthorized());
    }

    /** 목적: 5번 틀리면 맞는 비밀번호도 잠금 동안 거부하는지 확인한다. */
    @Test
    void fiveFailuresLockTheAccount() throws Exception {
        String email = "lock-" + UUID.randomUUID().toString().substring(0, 8) + "@sk.com";
        jdbc.update("INSERT INTO app_user(email, name, role, password_hash) VALUES (?, '잠금', 'PLANNER', ?)", email, passwordEncoder.encode(PASSWORD));
        for (int i = 0; i < 5; i++) {
            mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", email, "password", "wrong-" + i))))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/v1/auth/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", PASSWORD))))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("LOGIN_LOCKED"));
    }

    @Test
    void protectedApiNeedsToken() throws Exception {
        mvc.perform(get("/api/v1/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"))
                .andExpect(jsonPath("$.requestId").exists());
        mvc.perform(post("/api/v1/submissions/1/validation").header("Authorization", "Bearer not-a-token")
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/actuator/health")).andExpect(status().isOk());
        mvc.perform(get("/actuator/health/readiness")).andExpect(status().isOk());
        mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
    }

    private String json(Object value) throws Exception {
        return objectMapper.writeValueAsString(value);
    }
}
