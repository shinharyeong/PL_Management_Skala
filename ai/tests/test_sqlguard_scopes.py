"""다른 분기/별칭의 버전 조건을 빌려 여러 확정본을 합산하지 않는다."""
import pytest
from app.chat.sqlguard import validate, SqlRejected

@pytest.mark.parametrize('sql', [
 "SELECT SUM(amount_won) FROM fact WHERE version=:version OR scenario='ACTUAL'",
 "SELECT * FROM fact WHERE NOT(version=:version)",
 "SELECT * FROM fact WHERE CASE WHEN version=:version THEN true ELSE true END",
 "SELECT * FROM fact WHERE version=:version UNION ALL SELECT * FROM fact",
 "WITH x AS (SELECT * FROM fact) SELECT * FROM x WHERE version=:version",
 "SELECT a.* FROM fact a JOIN fact b ON a.org_code=b.org_code WHERE a.version=:version",
 "SELECT a.* FROM fact a, fact b WHERE a.version=:version",
 "SELECT a.* FROM fact a LEFT JOIN fact b ON a.version=:version AND b.version=:version",
 "SELECT * FROM fact a WHERE EXISTS (SELECT 1 FROM fact b WHERE b.version=:version)",
 "SELECT a.* FROM fact a WHERE a.version=:version OR a.version=:version_prev",
 "SELECT * FROM fact a JOIN v_op b ON a.org_code=b.org_code WHERE version=:version",
])
def test_every_source_and_boolean_path_requires_a_version(sql):
    # OR의 두 버전은 각각 제한돼 있어 허용한다. 그 외는 범위가 열린 경로다.
    if sql.endswith('OR a.version=:version_prev'):
        assert validate(sql)
    else:
        with pytest.raises(SqlRejected, match='버전 조건'):
            validate(sql)

@pytest.mark.parametrize('sql', [
 "SELECT * FROM fact WHERE version=:version AND (scenario='ACTUAL' OR scenario='PLAN')",
 "SELECT * FROM fact WHERE (version=:version AND month=11) OR (version=:version AND month=12)",
 "SELECT * FROM fact WHERE version=:version UNION ALL SELECT * FROM fact WHERE version=:version_prev",
 "SELECT a.* FROM fact a JOIN fact b ON b.version=:version_prev AND a.org_code=b.org_code WHERE a.version=:version",
 "WITH x AS (SELECT * FROM fact WHERE version=:version) SELECT * FROM x",
 "SELECT * FROM (SELECT * FROM fact WHERE version=:version) x",
 "SELECT f.org_code, x.n FROM fact f JOIN (SELECT org_code, count(*) n FROM fact WHERE version=:version GROUP BY org_code) x ON f.org_code=x.org_code WHERE version=:version",
])
def test_scoped_comparisons_ctes_and_union_remain_supported(sql):
    assert validate(sql)==sql
