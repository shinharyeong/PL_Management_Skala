package io.skala.backend.domain.devtools;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.skala.backend.domain.user.service.LoginAttemptLimiter;
import io.skala.backend.global.exception.BusinessException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class DevToolsDisabledTest {

    private static DevToolsService service(boolean enabled, String id, String password, LoginAttemptLimiter limiter) {
        return new DevToolsService(enabled, true, id, password, null, null, null, limiter);
    }

    @Test
    void disabled_before_any_account_or_session_access() {
        DevToolsService service = service(false, "ops", "pw", null);
        assertThatThrownBy(() -> service.accounts("ops", "pw")).isInstanceOf(BusinessException.class).hasMessage("요청한 자료를 찾을 수 없습니다.");
        assertThatThrownBy(() -> service.login("dev@sk.com", "ops", "pw")).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.requireEditor(1L)).isInstanceOf(BusinessException.class);
    }

    @Test
    void enabled_without_configured_operator_rejects_everyone() {
        for (DevToolsService service : new DevToolsService[] {service(true, "", "", null), service(true, "ops", "", null), service(true, "", "pw", null)}) {
            assertThatThrownBy(() -> service.accounts(null, null)).isInstanceOf(BusinessException.class).hasMessage("현재 권한으로 접근할 수 없습니다.");
            assertThatThrownBy(() -> service.accounts("", "")).isInstanceOf(BusinessException.class);
            assertThatThrownBy(() -> service.login("dev@sk.com", "ops", "pw")).isInstanceOf(BusinessException.class);
        }
    }

    @Test
    void rejects_missing_or_wrong_id_or_password_before_touching_users() {
        DevToolsService service = service(true, "ops", "team-pass", null);
        assertThatThrownBy(() -> service.accounts(null, null)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.accounts("ops", "wrong")).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.accounts("other", "team-pass")).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.login("dev@sk.com", "ops", "wrong")).isInstanceOf(BusinessException.class);
    }

    @Test
    void locks_after_five_wrong_attempts_even_for_the_right_password() {
        LoginAttemptLimiter limiter = new LoginAttemptLimiter(Clock.fixed(Instant.parse("2026-12-08T00:00:00Z"), ZoneOffset.UTC));
        DevToolsService service = service(true, "ops", "team-pass", limiter);
        for (int i = 0; i < 5; i++) {
            assertThatThrownBy(() -> service.accounts("ops", "wrong")).hasMessage("현재 권한으로 접근할 수 없습니다.");
        }
        assertThatThrownBy(() -> service.accounts("ops", "team-pass")).isInstanceOf(BusinessException.class)
                .extracting("code").isEqualTo("LOGIN_LOCKED");
    }

    @Test
    void local_profile_skips_operator_check() {
        DevToolsService service = new DevToolsService(true, false, "", "", null, null, null, null);
        // 운영자 확인을 건너뛰고 계정 조회까지 간다(이 단위 테스트에는 저장소가 없어 NPE로 확인)
        assertThatThrownBy(() -> service.accounts(null, null)).isInstanceOf(NullPointerException.class);
    }
}
