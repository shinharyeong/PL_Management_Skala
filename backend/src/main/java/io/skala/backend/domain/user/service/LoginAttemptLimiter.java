package io.skala.backend.domain.user.service;

import io.skala.backend.domain.user.exception.AuthErrorCode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * 계정(이메일)별 로그인 실패 제한(메모리, DB 테이블 없음). 5번 연속 실패하면 5분 동안 로그인을 막는다.
 * 성공하면 기록을 지운다. 서버가 재시작되면 기록도 사라진다(backend replicas 1 기준).
 */
@Component
public class LoginAttemptLimiter {

    static final int MAX_FAILURES = 5;
    static final Duration LOCK = Duration.ofMinutes(5);

    private final Map<String, Entry> entries = new ConcurrentHashMap<>();
    private final Clock clock;

    public LoginAttemptLimiter(Clock clock) {
        this.clock = clock;
    }

    /** 목적: 잠긴 계정의 로그인 시도를 비밀번호 확인 전에 막는다. Args: key 정규화한 이메일. Returns: 없음. Raises: LOGIN_LOCKED(429). Side Effects: 잠금이 끝난 기록을 지운다. */
    public void checkNotLocked(String key) {
        Entry entry = entries.get(key);
        if (entry == null || entry.lockedUntil() == null) return;
        if (clock.instant().isBefore(entry.lockedUntil())) throw AuthErrorCode.LOGIN_LOCKED.exception();
        entries.remove(key, entry);
    }

    /** 목적: 실패를 한 번 기록하고 한도에 닿으면 잠근다. Args: key 정규화한 이메일. Returns: 없음. Raises: 없음. Side Effects: 메모리 기록 변경. */
    public void recordFailure(String key) {
        Instant now = clock.instant();
        entries.compute(key, (ignored, previous) -> {
            int failures = (previous == null || previous.lockedUntil() != null ? 0 : previous.failures()) + 1;
            return failures >= MAX_FAILURES ? new Entry(failures, now.plus(LOCK)) : new Entry(failures, null);
        });
    }

    /** 목적: 로그인에 성공하면 실패 기록을 지운다. Args: key 정규화한 이메일. Returns: 없음. Raises: 없음. Side Effects: 메모리 기록 삭제. */
    public void reset(String key) {
        entries.remove(key);
    }

    private record Entry(int failures, Instant lockedUntil) {
    }
}
