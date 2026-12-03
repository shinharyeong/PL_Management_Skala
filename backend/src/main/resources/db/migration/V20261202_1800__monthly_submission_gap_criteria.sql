-- Null preserves the policy of requests already dispatched: do not silently change their obligations.
ALTER TABLE submission_request ADD COLUMN submission_gap_percent_enabled boolean;
ALTER TABLE submission_request ADD COLUMN submission_gap_percent numeric(30,6);
ALTER TABLE submission_request ADD COLUMN submission_gap_amount_enabled boolean;
ALTER TABLE submission_request ADD COLUMN submission_gap_amount numeric(30,6);
ALTER TABLE submission_request ADD CONSTRAINT submission_gap_criteria_valid CHECK (
 (submission_gap_percent_enabled IS NULL AND submission_gap_percent IS NULL AND submission_gap_amount_enabled IS NULL AND submission_gap_amount IS NULL)
 OR (type = 'MONTHLY_ACTUAL' AND submission_gap_percent_enabled IS NOT NULL AND submission_gap_amount_enabled IS NOT NULL
     AND submission_gap_percent IS NOT NULL AND submission_gap_amount IS NOT NULL
     AND (submission_gap_percent_enabled OR submission_gap_amount_enabled)
     AND submission_gap_percent >= 0 AND submission_gap_amount >= 0));
