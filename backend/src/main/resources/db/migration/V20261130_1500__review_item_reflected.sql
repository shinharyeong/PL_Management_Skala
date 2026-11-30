-- 제출본 승인 때 Gap 검토에서 '승인됨'(소명 수락 또는 소명 없이 항목 승인)이던 항목만 반영 결과로 남긴다.
-- 검토 필요·회신 대기·보완 요청 항목은 NULL로 두어 아카이브(제출본 엑셀 보기)에 표시하지 않는다.
ALTER TABLE review_item ADD COLUMN reflected_at TIMESTAMPTZ;
COMMENT ON COLUMN review_item.reflected_at IS '제출본 승인 시 승인됨 상태로 반영된 시각(승인됨이 아니면 NULL)';

-- 이미 승인된 제출본: 그때 승인됨이던 항목(현재 회차 소명 수락 또는 항목 승인)을 승인 시각으로 채운다.
UPDATE review_item ri
SET reflected_at = s.reviewed_at
FROM submission s
WHERE s.id = ri.submission_id
  AND s.status = 'APPROVED'
  AND ri.active
  AND (ri.workflow_state = 'APPROVED'
       OR EXISTS (SELECT 1 FROM review_explanation e
                  WHERE e.review_item_id = ri.id AND e.round = ri.current_round AND e.verdict = 'ACCEPTED'));
