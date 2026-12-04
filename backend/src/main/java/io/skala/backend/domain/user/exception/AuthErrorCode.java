package io.skala.backend.domain.user.exception;

import io.skala.backend.global.exception.BusinessException;
import lombok.Getter;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;

/** 로그인 업무 오류 코드(docs/api/openapi.yaml AUTH-02). */
@Getter
@RequiredArgsConstructor
public enum AuthErrorCode {

    /** 없는 계정·비활성 계정·비밀번호 불일치·비밀번호 미설정을 구분하지 않는다(계정 존재 여부 노출 방지). */
    INVALID_CREDENTIALS(HttpStatus.BAD_REQUEST, "이메일 또는 비밀번호가 올바르지 않습니다."),
    LOGIN_LOCKED(HttpStatus.TOO_MANY_REQUESTS, "로그인에 여러 번 실패했습니다. 5분 뒤에 다시 시도해 주세요.");

    private final HttpStatus status;
    private final String message;

    public BusinessException exception() {
        return new BusinessException(status, name(), message);
    }
}
