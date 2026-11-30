-- 조직 회신과 기획팀 검토를 별도 근거로 읽는다. 기존 열과 승인 원문 공개 범위는 유지한다.
CREATE OR REPLACE VIEW report.explanation AS
SELECT s.version, 'EX-' || re.id AS explanation_id, 'RI-' || ri.id AS gap_key,
       CASE WHEN g.basis IS NOT NULL THEN 'RI-' || ri.id || '-' || g.basis END AS gap_id,
       o.code AS org_code, o.name AS org_name,
       CASE i.kind WHEN 'REVENUE' THEN '매출' ELSE '영업비용' END AS kind, p.item, ri.year, ri.month, ri.scenario,
       CASE WHEN g.basis IS NOT NULL THEN 'GAP' ELSE 'CHANGE' END AS link_type,
       CASE WHEN re.verdict = 'ACCEPTED' THEN '수락' ELSE '검토중' END AS status,
       re.verdict, re.round AS rounds,
       CASE WHEN re.verdict = 'ACCEPTED' THEN re.answer END AS answer,
       NULL::text AS src,
       ri.id AS review_item_id, ri.submission_id,
       CASE WHEN re.verdict = 'ACCEPTED' THEN re.review_note END AS review_note,
       CASE WHEN re.verdict = 'ACCEPTED' THEN reviewer.name END AS reviewer_name,
       CASE WHEN re.verdict = 'ACCEPTED' THEN re.reviewed_at END AS reviewed_at
  FROM report.report_source s
  JOIN review_item ri ON ri.submission_id = s.submission_id AND ri.active AND ri.year = s.year
  JOIN review_explanation re ON re.review_item_id = ri.id
  JOIN report_item i ON i.id = ri.report_item_id AND i.kind IN ('REVENUE', 'COST')
  JOIN report.report_item_path p ON p.leaf_id = i.id
  JOIN organization o ON o.id = s.organization_id
  LEFT JOIN app_user reviewer ON reviewer.id = re.reviewed_by
  LEFT JOIN LATERAL (SELECT gc.basis FROM gap_comparison gc
                      WHERE gc.review_item_id = ri.id AND gc.exceeded
                      ORDER BY gc.basis LIMIT 1) g ON true;

COMMENT ON COLUMN report.explanation.review_note IS '수락 소명에 대한 경영기획팀 검토 의견. 조직 회신 answer와 구분하며 개선안 승인으로 해석하지 않는다.';
