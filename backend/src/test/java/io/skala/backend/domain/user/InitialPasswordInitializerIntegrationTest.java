package io.skala.backend.domain.user;

import static org.assertj.core.api.Assertions.assertThat;

import io.skala.backend.domain.user.service.InitialPasswordInitializer;
import io.skala.backend.support.PostgresIntegrationTest;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

/** 초기 비밀번호: 비밀번호 없는 활성 계정에만 넣고, 기존 비밀번호·비활성 계정은 건드리지 않는다. */
@EnabledIfEnvironmentVariable(named = "TEST_DB_URL", matches = ".+")
class InitialPasswordInitializerIntegrationTest extends PostgresIntegrationTest {

    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    PasswordEncoder encoder;

    @Test
    void fillsOnlyMissingPasswordsOfActiveAccounts() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String missing = "init-" + suffix + "@sk.com", kept = "kept-" + suffix + "@sk.com", inactive = "idle-" + suffix + "@sk.com";
        String keptHash = encoder.encode("Existing-pass-1");
        jdbc.update("INSERT INTO app_user(email, name, role) VALUES (?, '초기', 'PLANNER')", missing);
        jdbc.update("INSERT INTO app_user(email, name, role, password_hash) VALUES (?, '유지', 'PLANNER', ?)", kept, keptHash);
        jdbc.update("INSERT INTO app_user(email, name, role, active) VALUES (?, '비활성', 'PLANNER', false)", inactive);

        assertThat(new InitialPasswordInitializer(jdbc, encoder, "short").assignMissing()).isZero();
        assertThat(new InitialPasswordInitializer(jdbc, encoder, "").assignMissing()).isZero();
        assertThat(new InitialPasswordInitializer(jdbc, encoder, "Initial-pass-2026").assignMissing()).isPositive();

        assertThat(encoder.matches("Initial-pass-2026", hash(missing))).isTrue();
        assertThat(hash(kept)).isEqualTo(keptHash);
        assertThat(hash(inactive)).isNull();
        assertThat(new InitialPasswordInitializer(jdbc, encoder, "Another-pass-2026").assignMissing()).isZero();
    }

    private String hash(String email) {
        return jdbc.queryForObject("SELECT password_hash FROM app_user WHERE email = ?", String.class, email);
    }
}
