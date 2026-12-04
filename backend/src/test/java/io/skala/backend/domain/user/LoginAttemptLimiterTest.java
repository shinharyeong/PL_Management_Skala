package io.skala.backend.domain.user;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.skala.backend.domain.user.service.LoginAttemptLimiter;
import io.skala.backend.global.exception.BusinessException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

/** 로그인 실패 제한: 5번 실패 시 5분 잠금, 성공 시 초기화, 잠금이 끝나면 다시 시도 가능. */
class LoginAttemptLimiterTest {

    private static final class MutableClock extends Clock {
        Instant now = Instant.parse("2026-12-04T00:00:00Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    private final MutableClock clock = new MutableClock();
    private final LoginAttemptLimiter limiter = new LoginAttemptLimiter(clock);

    @Test
    void locksAfterFiveFailuresUntilFiveMinutesPass() {
        for (int i = 0; i < 4; i++) limiter.recordFailure("a@sk.com");
        assertThatCode(() -> limiter.checkNotLocked("a@sk.com")).doesNotThrowAnyException();
        limiter.recordFailure("a@sk.com");
        assertThatThrownBy(() -> limiter.checkNotLocked("a@sk.com")).isInstanceOf(BusinessException.class)
                .extracting("code").isEqualTo("LOGIN_LOCKED");
        assertThatCode(() -> limiter.checkNotLocked("b@sk.com")).doesNotThrowAnyException();
        clock.now = clock.now.plus(Duration.ofMinutes(5));
        assertThatCode(() -> limiter.checkNotLocked("a@sk.com")).doesNotThrowAnyException();
        limiter.recordFailure("a@sk.com");   // 잠금이 끝나면 처음부터 다시 센다
        assertThatCode(() -> limiter.checkNotLocked("a@sk.com")).doesNotThrowAnyException();
    }

    @Test
    void successResetsFailures() {
        for (int i = 0; i < 4; i++) limiter.recordFailure("a@sk.com");
        limiter.reset("a@sk.com");
        for (int i = 0; i < 4; i++) limiter.recordFailure("a@sk.com");
        assertThatCode(() -> limiter.checkNotLocked("a@sk.com")).doesNotThrowAnyException();
    }
}
