-- 시연 데이터 시각 보정. seed.py는 API로 데이터를 만들어 모든 요청·제출·승인 시각이 실행 순간(몇 분 안)에 몰린다.
-- 지난 요청은 그럴듯한 과거 일정으로 옮긴다. 진행 중인 요청(2026년 11월 월간, 2027 연간)은 시연 상태라 건드리지 않는다.
--   연간 Y: 전년 12/01 09:30 요청, 12/11 18:00 기한 · 월간 Y-M: 다음 달 3일 09:30 요청, 10일 18:00 기한
--   제출: 요청 뒤 1~4일(조직마다 다른 시각), 재제출은 2일 간격 · 검토: 제출 다음 날 +3시간
-- 각 시각은 '검토 전이면 제출과 같이, 검토 뒤면 검토와 같이' 옮겨 순서가 뒤집히지 않는다. 다시 돌려도 결과가 같다.
BEGIN;

CREATE TEMP TABLE req_map ON COMMIT DROP AS
SELECT r.id, r.requested_at AS old_req, x.new_req, x.new_due
  FROM submission_request r
  JOIN annual_plan p ON p.id = r.annual_plan_id
  CROSS JOIN LATERAL (
    SELECT CASE WHEN r.type = 'ANNUAL_PLAN'
                THEN make_timestamptz(p.year - 1, 12, 1, 9, 30, 0, 'Asia/Seoul')
                ELSE make_timestamptz(p.year, r.month, 1, 9, 30, 0, 'Asia/Seoul') + interval '1 month 2 days' END AS new_req,
           CASE WHEN r.type = 'ANNUAL_PLAN'
                THEN make_timestamptz(p.year - 1, 12, 11, 18, 0, 0, 'Asia/Seoul')
                ELSE make_timestamptz(p.year, r.month, 1, 18, 0, 0, 'Asia/Seoul') + interval '1 month 9 days' END AS new_due
  ) x
 WHERE NOT (r.type = 'MONTHLY_ACTUAL' AND p.year = 2026 AND r.month = 11)
   AND NOT (r.type = 'ANNUAL_PLAN' AND p.year >= 2027);

CREATE TEMP TABLE sub_map ON COMMIT DROP AS
SELECT s.id, s.request_id, s.submitted_at AS old_sub, s.reviewed_at AS old_rev, x.new_sub,
       CASE WHEN s.reviewed_at IS NULL THEN NULL ELSE x.new_sub + interval '1 day 3 hours' END AS new_rev
  FROM submission s
  JOIN req_map m ON m.id = s.request_id
  CROSS JOIN LATERAL (
    SELECT m.new_req + make_interval(days => 1 + (s.organization_id % 4)::int + 2 * (s.seq - 1),
                                     hours => (s.organization_id * 5 % 8)::int,
                                     mins => (s.organization_id * 13 % 60)::int) AS new_sub
  ) x
 WHERE s.submitted_at IS NOT NULL;

-- 검토 시각 전이면 제출 이동량, 그 뒤면 검토 이동량으로 옮긴다.
CREATE FUNCTION pg_temp.shift(ts timestamptz, old_sub timestamptz, old_rev timestamptz, new_sub timestamptz, new_rev timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN ts IS NULL THEN NULL
              WHEN old_rev IS NULL OR ts < old_rev THEN ts + (new_sub - old_sub)
              ELSE ts + (new_rev - old_rev) END $$;

UPDATE submission_request r SET requested_at = m.new_req, due_at = m.new_due FROM req_map m WHERE r.id = m.id;
UPDATE request_target t SET dispatch_requested_at = CASE WHEN t.dispatch_requested_at IS NULL THEN NULL ELSE m.new_req END,
                            dispatch_due_at = CASE WHEN t.dispatch_due_at IS NULL THEN NULL ELSE m.new_due END
  FROM req_map m WHERE t.request_id = m.id;

UPDATE submission s SET uploaded_at = pg_temp.shift(s.uploaded_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                        submitted_at = x.new_sub, reviewed_at = x.new_rev
  FROM sub_map x WHERE s.id = x.id;
UPDATE parsing_job j SET created_at = pg_temp.shift(j.created_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                         started_at = pg_temp.shift(j.started_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                         finished_at = pg_temp.shift(j.finished_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM sub_map x WHERE j.submission_id = x.id;
UPDATE submission_validation v SET validated_at = pg_temp.shift(v.validated_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM sub_map x WHERE v.submission_id = x.id;
UPDATE review_item i SET created_at = pg_temp.shift(i.created_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                         updated_at = pg_temp.shift(i.updated_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                         reflected_at = pg_temp.shift(i.reflected_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM sub_map x WHERE i.submission_id = x.id;
UPDATE review_explanation e SET requested_at = pg_temp.shift(e.requested_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                                answered_at = pg_temp.shift(e.answered_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                                reviewed_at = pg_temp.shift(e.reviewed_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                                due_at = pg_temp.shift(e.due_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM review_item i JOIN sub_map x ON x.id = i.submission_id WHERE e.review_item_id = i.id;
UPDATE review_workflow_event w SET acted_at = pg_temp.shift(w.acted_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                                   due_at = pg_temp.shift(w.due_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM review_item i JOIN sub_map x ON x.id = i.submission_id WHERE w.review_item_id = i.id;
UPDATE review_attachment a SET uploaded_at = pg_temp.shift(a.uploaded_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM review_explanation e JOIN review_item i ON i.id = e.review_item_id JOIN sub_map x ON x.id = i.submission_id
 WHERE a.explanation_id = e.id;

-- 알림: 제출에 달린 것은 제출·검토 기준, 요청에만 달린 것은 요청 이동량만큼
UPDATE notification n SET occurred_at = pg_temp.shift(n.occurred_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                          created_at = pg_temp.shift(n.created_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev),
                          read_at = pg_temp.shift(n.read_at, x.old_sub, x.old_rev, x.new_sub, x.new_rev)
  FROM sub_map x WHERE n.submission_id = x.id;
UPDATE notification n SET occurred_at = n.occurred_at + (m.new_req - m.old_req),
                          created_at = n.created_at + (m.new_req - m.old_req),
                          read_at = n.read_at + (m.new_req - m.old_req)
  FROM req_map m WHERE n.request_id = m.id AND n.submission_id IS NULL;

-- 연간 계획 확정: 그 해 연간 제출본 마지막 승인 2시간 뒤
UPDATE annual_plan p SET confirmed_at = c.at + interval '2 hours', created_at = LEAST(p.created_at, c.req - interval '1 day')
  FROM (SELECT r.annual_plan_id, max(s.reviewed_at) AS at, min(r.requested_at) AS req
          FROM submission_request r JOIN req_map m ON m.id = r.id JOIN submission s ON s.request_id = r.id
         WHERE r.type = 'ANNUAL_PLAN' GROUP BY r.annual_plan_id) c
 WHERE p.id = c.annual_plan_id AND p.confirmed_at IS NOT NULL;

COMMIT;
