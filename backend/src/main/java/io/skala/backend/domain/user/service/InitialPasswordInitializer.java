package io.skala.backend.domain.user.service;

import java.nio.charset.StandardCharsets;
import java.util.List;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * 서버 시작 시 비밀번호가 없는 활성 계정에 공통 초기 비밀번호를 넣는다(APP_AUTH_INITIAL_PASSWORD).
 * 값이 없으면 아무것도 하지 않는다. 이미 비밀번호가 있는 계정은 바꾸지 않는다. 원문은 로그에 남기지 않는다.
 */
@Slf4j
@Component
public class InitialPasswordInitializer implements ApplicationRunner {

    static final int MIN_LENGTH = 8;

    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwordEncoder;
    private final String initialPassword;

    public InitialPasswordInitializer(JdbcTemplate jdbc, PasswordEncoder passwordEncoder,
                                      @Value("${app.auth.initial-password:}") String initialPassword) {
        this.jdbc = jdbc;
        this.passwordEncoder = passwordEncoder;
        this.initialPassword = initialPassword;
    }

    @Override
    public void run(ApplicationArguments args) {
        assignMissing();
    }

    /** 목적: 비밀번호 없는 활성 계정에 초기 비밀번호 해시를 넣는다. Args: 없음. Returns: 바꾼 계정 수.
     * Raises: SQL 오류. Side Effects: app_user.password_hash 갱신(계정마다 다른 salt). */
    public int assignMissing() {
        if (initialPassword == null || initialPassword.isBlank()) {
            log.info("APP_AUTH_INITIAL_PASSWORD가 없어 초기 비밀번호를 넣지 않습니다. 비밀번호 없는 계정은 로그인할 수 없습니다.");
            return 0;
        }
        if (initialPassword.length() < MIN_LENGTH) {
            log.warn("APP_AUTH_INITIAL_PASSWORD가 {}자보다 짧아 초기 비밀번호를 넣지 않습니다.", MIN_LENGTH);
            return 0;
        }
        if (initialPassword.getBytes(StandardCharsets.UTF_8).length > AuthService.MAX_PASSWORD_BYTES) {
            log.warn("APP_AUTH_INITIAL_PASSWORD가 {}바이트보다 길어 초기 비밀번호를 넣지 않습니다.", AuthService.MAX_PASSWORD_BYTES);
            return 0;
        }
        List<Long> ids = jdbc.queryForList("SELECT id FROM app_user WHERE active AND password_hash IS NULL ORDER BY id", Long.class);
        for (Long id : ids) {
            jdbc.update("UPDATE app_user SET password_hash = ?, updated_at = now() WHERE id = ? AND password_hash IS NULL",
                    passwordEncoder.encode(initialPassword), id);
        }
        if (!ids.isEmpty()) log.info("비밀번호가 없던 활성 계정 {}개에 초기 비밀번호를 넣었습니다.", ids.size());
        return ids.size();
    }
}
