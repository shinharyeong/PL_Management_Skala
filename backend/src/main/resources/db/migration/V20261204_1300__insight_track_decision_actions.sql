-- 담당자의 '계속 추적'(TRACK)·'확인 필요로 이동'(REVIEW) 결정을 같은 결정 이력(group_key 기반)에 추가한다.
-- 자료 기준 판정(insight_signal.status)은 바꾸지 않고, 행은 수정·삭제하지 않는다. 현재 결정 = track_key 별 id 가 가장 큰 행.
ALTER TABLE insight_track_decision DROP CONSTRAINT insight_track_decision_action_check;
ALTER TABLE insight_track_decision ADD CONSTRAINT insight_track_decision_action_check
    CHECK (action IN ('EXCLUDE', 'RESUME', 'TRACK', 'REVIEW'));
