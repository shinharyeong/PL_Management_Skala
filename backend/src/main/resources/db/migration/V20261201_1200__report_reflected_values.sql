-- Keep report and AI amounts aligned with the approved monthly snapshot.
CREATE OR REPLACE VIEW report.fact AS
SELECT s.version, o.code AS org_code, o.name AS org_name,
       CASE i.kind WHEN 'REVENUE' THEN '매출' ELSE '영업비용' END AS kind,
       p.cat1, p.cat2, p.item, fl.description AS detail, fl.team_name AS team, fl.person_in_charge AS manager,
       sub.original_filename || ' / ' || fl.source_sheet || '!' || fv.source_cell AS src,
       fv.year, fv.month, fv.scenario, fv.amount AS amount_won
  FROM report.report_source s
  JOIN organization o ON o.id = s.organization_id
  JOIN submission sub ON sub.id = s.submission_id
  JOIN financial_line fl ON fl.submission_id = s.submission_id
  JOIN financial_value fv ON fv.line_id = fl.id AND fv.year = s.year
                         AND (s.kind = 'annual' OR fv.scenario IN ('ACTUAL', 'ESTIMATE'))
  JOIN report_item i ON i.id = fl.report_item_id AND i.kind IN ('REVENUE', 'COST')
  JOIN report.report_item_path p ON p.leaf_id = i.id
 WHERE s.kind='annual' OR NOT EXISTS (
       SELECT 1 FROM review_item approval_item
        WHERE approval_item.submission_id=fl.submission_id AND approval_item.report_item_id=fl.report_item_id
          AND approval_item.year=fv.year AND approval_item.month=fv.month AND approval_item.scenario=fv.scenario
          AND approval_item.active=true AND approval_item.reflected_at IS NULL)
UNION ALL
SELECT s.version, o.code, o.name,
       CASE i.kind WHEN 'REVENUE' THEN '매출' ELSE '영업비용' END,
       p.cat1, p.cat2, p.item, fl.description, fl.team_name, fl.person_in_charge,
       sub.original_filename || ' / ' || fl.source_sheet || '!' || fv.source_cell,
       fv.year, fv.month, fv.scenario, fv.amount
  FROM report.report_source s
  JOIN organization o ON o.id = s.organization_id
  JOIN submission sub ON sub.id = s.plan_submission_id
  JOIN financial_line fl ON fl.submission_id = s.plan_submission_id
  JOIN financial_value fv ON fv.line_id = fl.id AND fv.year = s.year AND fv.scenario = 'PLAN'
  JOIN report_item i ON i.id = fl.report_item_id AND i.kind IN ('REVENUE', 'COST')
  JOIN report.report_item_path p ON p.leaf_id = i.id;

