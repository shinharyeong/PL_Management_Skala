-- 자료 틀 보관함: 지우지 않고 목록에서 치워 두는 표시(복원 가능). 완전히 지우는 것(active=false)은 보관된 틀에서만 한다.
ALTER TABLE report_template ADD COLUMN archived_at timestamptz;
CREATE INDEX report_template_archived_idx ON report_template (archived_at) WHERE active;
