-- 소명 추적 건에 대한 담당자(경영기획팀) 결정 이력. 자료 기준 판정(insight_signal.status)과 분리해 추가만 한다.
-- track_key 는 재분석해도 같은 건이면 같은 값('claim:<원래 소명 ID>', insight_signal.group_key)이라 신호 행이 새로 생겨도 결정이 이어진다.
-- 행은 수정·삭제하지 않는다. 현재 결정 = track_key 별 id 가 가장 큰 행.
CREATE TABLE insight_track_decision (
    id         BIGSERIAL PRIMARY KEY,
    track_key  VARCHAR(120) NOT NULL,
    action     VARCHAR(10)  NOT NULL CHECK (action IN ('EXCLUDE', 'RESUME')),
    memo       VARCHAR(500),
    decided_by BIGINT       NOT NULL REFERENCES app_user (id),
    decided_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX insight_track_decision_key_idx ON insight_track_decision (track_key, id DESC);
