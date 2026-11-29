-- 전사 소명 인사이트: 소명 주장 추적 실행 기록. 기존 insight_* 표를 재사용하고 추가만 한다(이미 적용된 파일은 고치지 않음).
-- 실행 1건 = 마스터 하나의 분석. 화면은 가장 최근 마감(master)의 완료된 실행 결과만 읽는다(0건 완료도 최신 결과로 본다).
CREATE TABLE insight_analysis_run (
    id                BIGSERIAL PRIMARY KEY,
    master_id         BIGINT       NOT NULL REFERENCES master_version (id),
    trigger_kind      VARCHAR(10)  NOT NULL,          -- AUTO(마스터 발행 감지) | MANUAL
    status            VARCHAR(10)  NOT NULL,          -- QUEUED | RUNNING | DONE | FAILED
    input_sha256      CHAR(64),                       -- AI 서버가 계산한 입력 해시(소명 id·원문 해시·이어 확인한 추적 건)
    explanation_count INT,
    candidate_count   INT,
    track_count       INT,
    error             VARCHAR(1000),                  -- 소명 원문·키는 담지 않는다
    requested_by      BIGINT REFERENCES app_user (id),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    started_at        TIMESTAMPTZ,
    finished_at       TIMESTAMPTZ
);
CREATE INDEX insight_analysis_run_master_idx ON insight_analysis_run (master_id, id DESC);
CREATE INDEX insight_analysis_run_status_idx ON insight_analysis_run (status);

-- 추적 결과는 insight_signal(window_key='track', signal_type='CLAIM_TRACK', group_key=추적 ID)에 둔다.
ALTER TABLE insight_signal ADD COLUMN IF NOT EXISTS run_id BIGINT REFERENCES insight_analysis_run (id);
ALTER TABLE insight_signal ADD COLUMN IF NOT EXISTS track_json JSONB;   -- 주장·월별 수치·누계·사용한 확정 버전·후속 회신 후보
CREATE INDEX IF NOT EXISTS insight_signal_run_idx ON insight_signal (run_id);
ALTER TABLE insight_signal_evidence ADD COLUMN IF NOT EXISTS role VARCHAR(10);      -- ORIGIN(원래 소명) | FOLLOWUP(후속 회신)
ALTER TABLE insight_signal_evidence ADD COLUMN IF NOT EXISTS similarity REAL;       -- 후보 검색 코사인(참고값, 판정 아님)
