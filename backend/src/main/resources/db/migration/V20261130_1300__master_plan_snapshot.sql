-- 월간 요청의 계획 기준이 바뀌어도 이미 확정된 master의 비교 계획은 바뀌지 않는다.
ALTER TABLE master_source ADD COLUMN plan_submission_id BIGINT REFERENCES submission (id);

-- 기존 기준을 먼저 백필한다. 이 migration 적용 전에 request_target의 계획 FK를 변경하지 않는다.
UPDATE master_source ms
   SET plan_submission_id = t.confirmed_plan_submission_id
  FROM master_version m, request_target t
 WHERE m.id = ms.master_id AND t.request_id = m.request_id AND t.organization_id = ms.organization_id;

COMMENT ON COLUMN master_source.plan_submission_id IS '확정 당시 계획 제출본. NULL은 당시 계획 없음이며 현재 요청의 계획으로 대체하지 않는다.';

-- 공개 뷰의 열 이름·순서는 유지하고 확정 출처의 계획 선택만 snapshot으로 교체한다.
CREATE OR REPLACE VIEW report.report_source AS
WITH monthly AS (
    SELECT r.id AS request_id, p.year, r.month
      FROM submission_request r JOIN annual_plan p ON p.id = r.annual_plan_id
     WHERE r.type = 'MONTHLY_ACTUAL'
), latest_master AS (
    SELECT DISTINCT ON (m.request_id) m.id AS master_id, m.request_id, m.created_at
      FROM master_version m ORDER BY m.request_id, m.seq DESC
), latest_annual AS (
    SELECT DISTINCT ON (p.year) a.id AS master_id, a.request_id, p.year, a.created_at
      FROM annual_master a
      JOIN submission_request r ON r.id = a.request_id
      JOIN annual_plan p ON p.id = r.annual_plan_id
     ORDER BY p.year, a.created_at DESC, a.seq DESC
), picked AS (
    SELECT 'master'::text AS kind, mo.year, mo.month, mo.request_id, ms.organization_id, ms.submission_id,
           lm.created_at AS loaded_at, ms.plan_submission_id
      FROM latest_master lm
      JOIN monthly mo ON mo.request_id = lm.request_id
      JOIN master_source ms ON ms.master_id = lm.master_id
    UNION ALL
    SELECT 'provisional'::text, mo.year, mo.month, mo.request_id, t.organization_id, la.id, la.reviewed_at,
           t.confirmed_plan_submission_id
      FROM monthly mo
      JOIN request_target t ON t.request_id = mo.request_id AND t.selected AND NOT t.excluded
      JOIN LATERAL (SELECT s.id, s.reviewed_at FROM submission s
                     WHERE s.request_id = t.request_id AND s.organization_id = t.organization_id
                       AND s.status = 'APPROVED'
                     ORDER BY s.approved_seq DESC NULLS LAST, s.id DESC LIMIT 1) la ON true
     WHERE NOT EXISTS (SELECT 1 FROM master_version m WHERE m.request_id = mo.request_id)
    UNION ALL
    SELECT 'annual'::text, la.year, NULL::integer, la.request_id, ams.organization_id, ams.submission_id,
           la.created_at, NULL::bigint
      FROM latest_annual la
      JOIN annual_master_source ams ON ams.master_id = la.master_id
)
SELECT CASE WHEN pk.kind = 'annual' THEN 'annual-' || pk.year
            ELSE pk.kind || '-' || pk.year || '-' || lpad(pk.month::text, 2, '0') END AS version,
       pk.kind, pk.year, pk.month, pk.request_id, pk.organization_id, pk.submission_id, pk.loaded_at,
       pk.plan_submission_id
  FROM picked pk;
