package io.skala.backend.domain.user.service;

import io.skala.backend.domain.user.dto.LoginResponse;
import io.skala.backend.domain.user.entity.AppUser;
import io.skala.backend.domain.user.exception.AuthErrorCode;
import io.skala.backend.domain.user.repository.AppUserRepository;
import io.skala.backend.global.security.SessionTokenStore;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Optional;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 이메일(아이디)·비밀번호 로그인(AUTH-02·03). */
@Service
public class AuthService {

    private final AppUserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final LoginAttemptLimiter limiter;
    private final SessionTokenStore sessionTokenStore;
    private final MeService meService;
    /** BCrypt는 72바이트까지만 비교한다. 더 긴 입력은 비교하지 않고 실패로 본다. */
    static final int MAX_PASSWORD_BYTES = 72;
    /** 없는 계정에도 같은 해시 비교를 해 응답 시간으로 계정 존재를 알 수 없게 한다. */
    private final String dummyHash;

    public AuthService(AppUserRepository userRepository, PasswordEncoder passwordEncoder, LoginAttemptLimiter limiter,
                       SessionTokenStore sessionTokenStore, MeService meService) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.limiter = limiter;
        this.sessionTokenStore = sessionTokenStore;
        this.meService = meService;
        this.dummyHash = passwordEncoder.encode("not-a-real-password");
    }

    /** AUTH-02: 활성 계정의 비밀번호가 맞으면 세션 토큰을 발급한다.
     * Args: email 아이디(대소문자·앞뒤 공백 무시), password 원문. Returns: 토큰과 사용자 정보.
     * Raises: LOGIN_LOCKED(429), INVALID_CREDENTIALS(400). Side Effects: 실패 횟수 기록·메모리 세션 발급. */
    @Transactional(readOnly = true)
    public LoginResponse login(String email, String password) {
        String key = normalize(email);
        limiter.checkNotLocked(key);
        Optional<AppUser> user = userRepository.findByEmailIgnoreCase(key)
                .filter(candidate -> Boolean.TRUE.equals(candidate.getActive()));
        String hash = user.map(AppUser::getPasswordHash).orElse(null);
        boolean comparable = password != null && password.getBytes(StandardCharsets.UTF_8).length <= MAX_PASSWORD_BYTES;
        boolean matched = comparable && passwordEncoder.matches(password, hash == null ? dummyHash : hash) && hash != null;
        if (!matched) {
            limiter.recordFailure(key);
            throw AuthErrorCode.INVALID_CREDENTIALS.exception();
        }
        limiter.reset(key);
        SessionTokenStore.Issued issued = sessionTokenStore.issue(user.get().getId());
        return new LoginResponse(issued.token(), issued.expiresAt(), meService.me(user.get().getId()));
    }

    /** AUTH-03: 세션 토큰을 무효로 한다. */
    public void logout(String token) {
        if (token != null) {
            sessionTokenStore.revoke(token);
        }
    }

    static String normalize(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }
}
