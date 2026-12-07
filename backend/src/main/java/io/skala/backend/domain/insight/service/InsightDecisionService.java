package io.skala.backend.domain.insight.service;

import io.skala.backend.domain.insight.dto.InsightResponses.Decision;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 경영기획팀의 추적 제외·재개 결정을 저장한다. 자료 기준 판정(insight_signal.status)과 소명 원문은 바꾸지 않고, 결정은 추적 식별자
 * (insight_signal.group_key = 'claim:<원래 소명 ID>', 재분석해도 같은 건이면 같은 값)에 이력으로 추가만 한다.
 */
@Service
@RequiredArgsConstructor
@Transactional
public class InsightDecisionService {

    static final int MEMO_MAX = 500;
    private static final List<String> FINAL = List.of("REFLECTED", "NORMALIZED");

    private final JdbcTemplate jdbc;

    /** 목적: 추적 건을 후속 확인 대상에서 제외한다. 이미 제외 상태면 새 행을 만들지 않고 현재 결정을 돌려준다(중복 클릭·재시도 안전).
     * Args: user 경영기획팀 사용자, signalId 추적 신호 ID(어느 실행의 행이든 같은 건이면 같다), memo 선택 메모.
     * Returns: 현재 결정. Raises: 권한·대상·메모 길이·이미 반영 완료 오류. Side Effects: 결정 이력 1행 추가 가능; 자료 판정 변경 없음. */
    public Decision exclude(AuthenticatedUser user, long signalId, String memo) {
        user.requireRole(UserRole.PLANNER);
        String note = memo == null || memo.isBlank() ? null : memo.strip();
        if (note != null && note.length() > MEMO_MAX) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "메모는 " + MEMO_MAX + "자까지 입력할 수 있습니다.");
        }
        Map<String, Object> signal = trackSignal(signalId);
        String key = (String) signal.get("group_key");
        lock(key);
        Map<String, Object> latest = latest(key);
        if (latest != null && "EXCLUDE".equals(latest.get("action"))) {
            return toDecision(latest);
        }
        if (FINAL.contains(latestStatus(key, (String) signal.get("status")))) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "이미 반영이 확인된 건은 추적 제외할 수 없습니다.");
        }
        return insert(key, "EXCLUDE", note, user.id());
    }

    /** 목적: 담당자가 이 건을 "확인 완료"로 처리한다(추적 제외와 다르다: 제외는 더 안 본다는 뜻, 완료는 확인하고 끝냈다는 뜻).
     * 확인 필요·진행 중·추적 제외 어느 상태에서든 옮길 수 있고, 이미 완료 상태면 새 행을 만들지 않는다.
     * Args: user 경영기획팀 사용자, signalId 추적 신호 ID, memo 선택 메모. Returns: 현재 결정.
     * Raises: 권한·대상·메모 길이 오류, 시스템이 이미 반영·정상화를 검증한 건. Side Effects: 결정 이력 1행 추가 가능; 자료 판정 변경 없음. */
    public Decision complete(AuthenticatedUser user, long signalId, String memo) {
        user.requireRole(UserRole.PLANNER);
        String note = memo == null || memo.isBlank() ? null : memo.strip();
        if (note != null && note.length() > MEMO_MAX) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "메모는 " + MEMO_MAX + "자까지 입력할 수 있습니다.");
        }
        Map<String, Object> signal = trackSignal(signalId);
        String key = (String) signal.get("group_key");
        lock(key);
        if (FINAL.contains(latestStatus(key, (String) signal.get("status")))) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "이미 반영이 확인된 건은 따로 확인 완료로 옮길 필요가 없습니다.");
        }
        Map<String, Object> latest = latest(key);
        if (latest != null && "COMPLETE".equals(latest.get("action"))) return toDecision(latest);
        return insert(key, "COMPLETE", note, user.id());
    }

    /** 목적: 제외했던 추적 건을 다시 후속 확인 대상으로 되돌린다. 제외 상태가 아니면 새 행을 만들지 않는다.
     * Args: user 경영기획팀 사용자, signalId 추적 신호 ID. Returns: 현재 결정(제외된 적이 없으면 null).
     * Raises: 권한·대상 오류. Side Effects: 결정 이력 1행 추가 가능; 이전 결정은 남긴다. */
    public Decision resume(AuthenticatedUser user, long signalId) {
        user.requireRole(UserRole.PLANNER);
        String key = (String) trackSignal(signalId).get("group_key");
        lock(key);
        Map<String, Object> latest = latest(key);
        if (latest == null) return null;
        if (!"EXCLUDE".equals(latest.get("action")) && !"COMPLETE".equals(latest.get("action"))) return toDecision(latest);   // 제외·확인 완료 둘 다 다시 열 수 있다
        return insert(key, "RESUME", null, user.id());
    }


    static final int TITLE_MAX = 200;

    /** 목적: 추적 건의 화면 제목을 담당자가 고친다. 비우면 자동 제목으로 되돌린다.
     * Args: user 경영기획팀 사용자, signalId 추적 신호 ID, title 새 제목(빈 값=되돌리기). Returns: 저장된 제목(되돌리면 null).
     * Raises: 권한·대상·길이 오류. Side Effects: 제목 이력 1행 추가(같은 제목이면 추가하지 않음); 소명 원문·판정 변경 없음. */
    public String retitle(AuthenticatedUser user, long signalId, String title) {
        user.requireRole(UserRole.PLANNER);
        String next = title == null || title.isBlank() ? null : title.strip();
        if (next != null && next.length() > TITLE_MAX) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "제목은 " + TITLE_MAX + "자까지 입력할 수 있습니다.");
        }
        String key = (String) trackSignal(signalId).get("group_key");
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtext(?))", "insight_track_title:" + key);
        List<Map<String, Object>> last = jdbc.queryForList("SELECT title FROM insight_track_title WHERE track_key = ? ORDER BY id DESC LIMIT 1", key);
        String current = last.isEmpty() ? null : (String) last.get(0).get("title");
        if (!java.util.Objects.equals(current, next)) {
            jdbc.update("INSERT INTO insight_track_title (track_key, title, edited_by) VALUES (?, ?, ?)", key, next, user.id());
        }
        return next;
    }

    /** 목적: 담당자가 이 건을 계속 추적하기로 한다(확인 필요 → 진행 중). 이미 계속 추적 중이면 새 행을 만들지 않는다.
     * Args: user 경영기획팀 사용자, signalId 추적 신호 ID(오래된 실행의 ID여도 같은 건의 최신 검증 결과를 본다).
     * Returns: 현재 결정. Raises: 권한·대상 오류, 이미 반영·정상화가 검증된 건, 추적 제외 중인 건(먼저 재개). Side Effects: 결정 이력 1행 추가 가능; 자료 판정 변경 없음. */
    public Decision track(AuthenticatedUser user, long signalId) {
        user.requireRole(UserRole.PLANNER);
        Map<String, Object> signal = trackSignal(signalId);
        String key = (String) signal.get("group_key");
        lock(key);
        if (FINAL.contains(latestStatus(key, (String) signal.get("status")))) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "이미 반영이 확인된 건은 계속 추적할 수 없습니다.");
        }
        Map<String, Object> latest = latest(key);
        if (latest != null && ("EXCLUDE".equals(latest.get("action")) || "COMPLETE".equals(latest.get("action")))) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "추적 제외하거나 확인 완료한 건은 먼저 추적을 재개(다시 열기)해 주세요.");
        }
        if (latest != null && "TRACK".equals(latest.get("action"))) return toDecision(latest);
        return insert(key, "TRACK", null, user.id());
    }

    /** 목적: 계속 추적 중이던 건을 다시 확인 필요로 옮긴다. 계속 추적 중이 아니면 새 행을 만들지 않는다.
     * Args: user 경영기획팀 사용자, signalId 추적 신호 ID. Returns: 현재 결정(결정 이력이 없으면 null).
     * Raises: 권한·대상 오류, 추적 제외 중인 건. Side Effects: 결정 이력 1행 추가 가능; 이전 결정은 남긴다. */
    public Decision review(AuthenticatedUser user, long signalId) {
        user.requireRole(UserRole.PLANNER);
        String key = (String) trackSignal(signalId).get("group_key");
        lock(key);
        Map<String, Object> latest = latest(key);
        if (latest == null) return null;
        if (!"TRACK".equals(latest.get("action"))) {
            if ("EXCLUDE".equals(latest.get("action")) || "COMPLETE".equals(latest.get("action"))) throw new BusinessException(ErrorCode.INVALID_REQUEST, "추적 제외하거나 확인 완료한 건은 먼저 추적을 재개(다시 열기)해 주세요.");
            return toDecision(latest);
        }
        return insert(key, "REVIEW", null, user.id());
    }

    /** 같은 추적 건(group_key)의 가장 최근 실행이 검증한 판정. 오래된 신호 ID로 요청해도 이미 완료된 건을 바꾸지 못하게 한다. */
    private String latestStatus(String key, String fallback) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT status FROM insight_signal WHERE group_key = ? AND window_key = 'track' AND signal_type = 'CLAIM_TRACK' ORDER BY id DESC LIMIT 1", key);
        return rows.isEmpty() ? fallback : (String) rows.get(0).get("status");
    }

    private Map<String, Object> trackSignal(long signalId) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT group_key, status FROM insight_signal WHERE id = ? AND window_key = 'track' AND signal_type = 'CLAIM_TRACK'", signalId);
        if (rows.isEmpty()) throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        return rows.get(0);
    }

    /** 같은 추적 건의 동시 요청을 줄 세워 최신 결정 확인과 추가 사이에 다른 요청이 끼지 않게 한다. */
    private void lock(String key) {
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtext(?))", "insight_track_decision:" + key);
    }

    private Map<String, Object> latest(String key) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT d.action, d.memo, u.name, d.decided_at FROM insight_track_decision d JOIN app_user u ON u.id = d.decided_by "
                + "WHERE d.track_key = ? ORDER BY d.id DESC LIMIT 1", key);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Decision insert(String key, String action, String memo, long userId) {
        jdbc.update("INSERT INTO insight_track_decision (track_key, action, memo, decided_by) VALUES (?, ?, ?, ?)", key, action, memo, userId);
        return toDecision(latest(key));
    }

    private static Decision toDecision(Map<String, Object> row) {
        return new Decision((String) row.get("action"), (String) row.get("memo"), (String) row.get("name"), String.valueOf(row.get("decided_at")));
    }
}
