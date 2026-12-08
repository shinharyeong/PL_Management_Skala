package io.skala.backend.domain.devtools;

import io.skala.backend.domain.user.dto.LoginResponse;
import io.skala.backend.domain.user.entity.AppUser;
import io.skala.backend.domain.user.repository.AppUserRepository;
import io.skala.backend.domain.user.service.LoginAttemptLimiter;
import io.skala.backend.domain.user.service.MeService;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.SessionTokenStore;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Comparator;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 운영자용 계정 선택 로그인(/dev). DB의 활성 사용자를 그대로 보여 주고 이메일 인증 없이 세션을 발급한다.
 * 인증을 건너뛰는 기능이라 기본은 꺼져 있고(app.dev-tools.enabled), 켜도 운영자 아이디·비밀번호
 * (X-Dev-Operator-Id·X-Dev-Operator-Password)가 서버 설정과 같아야 한다. 5번 연속 틀리면 5분 동안 막는다.
 * 로컬(local 프로필)만 require-access-key=false로 운영자 확인 없이 쓴다.
 */
@Service
public class DevToolsService {

    public static final String OPERATOR_ID_HEADER = "X-Dev-Operator-Id";
    public static final String OPERATOR_PASSWORD_HEADER = "X-Dev-Operator-Password";
    static final String LIMIT_KEY = "dev-operator";
    private static final String PLANNER_TEAM = "경영기획팀";
    private static final String EXECUTIVE_TEAM = "경영진";

    private final boolean enabled;
    private final boolean requireAccessKey;
    private final String operatorId;
    private final String operatorPassword;
    private final LoginAttemptLimiter limiter;
    private final AppUserRepository users;
    private final SessionTokenStore sessions;
    private final MeService profiles;

    public DevToolsService(@Value("${app.dev-tools.enabled:false}") boolean enabled,
                           @Value("${app.dev-tools.require-access-key:true}") boolean requireAccessKey,
                           @Value("${app.dev-tools.operator-id:}") String operatorId,
                           @Value("${app.dev-tools.operator-password:}") String operatorPassword,
                           AppUserRepository users, SessionTokenStore sessions, MeService profiles,
                           LoginAttemptLimiter limiter) {
        this.enabled = enabled;
        this.requireAccessKey = requireAccessKey;
        this.operatorId = operatorId == null ? "" : operatorId.trim();
        this.operatorPassword = operatorPassword == null ? "" : operatorPassword;
        this.limiter = limiter;
        this.users = users;
        this.sessions = sessions;
        this.profiles = profiles;
    }

    public record Account(String email, String name, String hint) {}

    /** DB의 활성 사용자 전체. 경영기획팀(조직 없음)을 먼저, 그다음 조직 코드·이메일 순. */
    @Transactional(readOnly = true)
    public List<Account> accounts(String providedId, String providedPassword) {
        requireOperator(providedId, providedPassword);
        return users.findAll().stream()
                .filter(u -> Boolean.TRUE.equals(u.getActive()))
                .sorted(Comparator.comparing((AppUser u) -> u.getOrganization() == null ? "" : u.getOrganization().getCode())
                        .thenComparing(AppUser::getEmail))
                .map(u -> new Account(u.getEmail(), organizationName(u), u.getName() + " · " + organizationCode(u)))
                .toList();
    }

    @Transactional(readOnly = true)
    public LoginResponse login(String email, String providedId, String providedPassword) {
        requireOperator(providedId, providedPassword);
        AppUser user = activeUser(email.trim());
        SessionTokenStore.Issued issued = sessions.issue(user.getId());
        return new LoginResponse(issued.token(), issued.expiresAt(), profiles.me(user.getId()));
    }

    /** 공통 문구 편집: 개발 도구가 켜져 있고 로그인한 사용자가 활성이면 허용한다. */
    @Transactional(readOnly = true)
    public void requireEditor(Long userId) {
        requireEnabled();
        users.findById(userId).filter(u -> Boolean.TRUE.equals(u.getActive()))
                .orElseThrow(() -> new BusinessException(ErrorCode.FORBIDDEN));
    }

    private AppUser activeUser(String email) {
        return users.findByEmailIgnoreCase(email).filter(u -> Boolean.TRUE.equals(u.getActive()))
                .orElseThrow(() -> new BusinessException(ErrorCode.FORBIDDEN));
    }

    private void requireEnabled() {
        if (!enabled) {
            throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        }
    }

    /** 목적: 운영자 아이디·비밀번호를 확인한다. Args: 요청 헤더의 아이디·비밀번호. Returns: 없음.
     * Raises: 꺼짐 404, 잠금 LOGIN_LOCKED(429), 빈 값·불일치 FORBIDDEN(403).
     * Side Effects: 값을 넣고 틀린 경우만 실패 횟수 기록, 성공 시 초기화. */
    private void requireOperator(String providedId, String providedPassword) {
        requireEnabled();
        if (!requireAccessKey) {
            return;
        }
        // 운영자 계정을 설정하지 않았으면 누구도 들어올 수 없다(빈 값으로 열리지 않게).
        if (operatorId.isEmpty() || operatorPassword.isEmpty()) {
            throw new BusinessException(ErrorCode.FORBIDDEN);
        }
        // 아이디·비밀번호를 아직 넣지 않은 요청(/dev 첫 화면의 확인 요청)은 시도가 아니므로 실패로 세지 않는다.
        // 세면 화면을 다섯 번 여는 것만으로 모든 운영자가 5분 동안 막힌다.
        String id = providedId == null ? "" : providedId.trim();
        String password = providedPassword == null ? "" : providedPassword;
        if (id.isEmpty() || password.isEmpty()) {
            throw new BusinessException(ErrorCode.FORBIDDEN);
        }
        if (limiter != null) limiter.checkNotLocked(LIMIT_KEY);
        boolean idOk = same(operatorId, id);
        boolean passwordOk = same(operatorPassword, password);
        if (!(idOk & passwordOk)) {
            if (limiter != null) limiter.recordFailure(LIMIT_KEY);
            throw new BusinessException(ErrorCode.FORBIDDEN);
        }
        if (limiter != null) limiter.reset(LIMIT_KEY);
    }

    private static boolean same(String expected, String provided) {
        return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), provided.getBytes(StandardCharsets.UTF_8));
    }

    private static String organizationName(AppUser user) {
        if (user.getRole() == UserRole.EXECUTIVE) return EXECUTIVE_TEAM;
        return user.getOrganization() == null ? PLANNER_TEAM : user.getOrganization().getName();
    }

    private static String organizationCode(AppUser user) {
        if (user.getRole() == UserRole.EXECUTIVE) return EXECUTIVE_TEAM;
        return user.getOrganization() == null ? PLANNER_TEAM : user.getOrganization().getCode();
    }
}
