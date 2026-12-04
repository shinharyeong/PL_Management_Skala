-- 소명 추적 건의 제목을 담당자(경영기획팀)가 고친 이력. 소명 원문·자료 판정은 바꾸지 않고 화면 제목만 바꾼다.
-- track_key 는 insight_track_decision 과 같다(insight_signal.group_key). 행은 수정·삭제하지 않고 현재 제목 = track_key 별 id 가 가장 큰 행.
-- title 이 NULL 이면 직접 고친 제목을 지우고 자동 제목으로 되돌린 것이다.
CREATE TABLE insight_track_title (
    id        BIGSERIAL PRIMARY KEY,
    track_key VARCHAR(120) NOT NULL,
    title     VARCHAR(200),
    edited_by BIGINT       NOT NULL REFERENCES app_user (id),
    edited_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX insight_track_title_key_idx ON insight_track_title (track_key, id DESC);
