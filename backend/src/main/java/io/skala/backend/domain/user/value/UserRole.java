package io.skala.backend.domain.user.value;

/** 로그인 사용자의 역할 (app_user.role) */
public enum UserRole {

    /** 경영기획팀 */
    PLANNER,
    /** 조직 담당자 */
    ORG_MANAGER,
    /** 경영진. 손익·조직 비교·소명 조회 전용(P&L Agent). 승인·발송·수정 권한 없음 */
    EXECUTIVE
}
