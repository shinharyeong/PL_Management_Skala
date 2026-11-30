-- 같은 마스터 재분석도 실행별 판정과 근거를 보존한다. 기존 결과 행은 수정·삭제하지 않는다.
ALTER TABLE insight_signal DROP CONSTRAINT IF EXISTS insight_signal_master_window_type_group_key;

-- 실행 기반 신호는 한 실행 안에서만 같은 주장 중복을 막는다.
CREATE UNIQUE INDEX insight_signal_run_window_group_key
    ON insight_signal (run_id, window_key, signal_type, group_key)
    WHERE run_id IS NOT NULL;

-- 실행 ID가 없던 기존 신호의 중복 방지 규칙은 유지한다.
CREATE UNIQUE INDEX insight_signal_legacy_master_window_group_key
    ON insight_signal (master_id, window_key, signal_type, group_key)
    WHERE run_id IS NULL;

CREATE INDEX insight_signal_track_history_idx
    ON insight_signal (group_key, master_id DESC, run_id DESC)
    WHERE window_key = 'track';
