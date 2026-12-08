-- 담당자의 '확인 완료'(COMPLETE) 결정을 같은 결정 이력에 추가한다. 추적 제외(EXCLUDE)와 달리 "문제없이 끝난 건"이라는 뜻이다.
-- 자료 기준 판정(insight_signal.status)은 바꾸지 않고, 행은 수정·삭제하지 않는다. 현재 결정 = track_key 별 id 가 가장 큰 행.
ALTER TABLE insight_track_decision DROP CONSTRAINT insight_track_decision_action_check;
ALTER TABLE insight_track_decision ADD CONSTRAINT insight_track_decision_action_check
    CHECK (action IN ('EXCLUDE', 'RESUME', 'TRACK', 'REVIEW', 'COMPLETE'));
