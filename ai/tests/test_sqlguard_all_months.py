"""여러 달·해에 걸친 조회: 각 행을 자기 달의 확정본에서만 읽는 형태만 version = :version 대신 허용한다."""
import pytest

from app.chat import sqlguard

OK = ("SELECT e.org_name, e.answer FROM explanation e WHERE e.version = 'master-' || e.year || '-' || LPAD(e.month::text, 2, '0') AND e.scenario = 'ACTUAL' "
      "AND e.answer ILIKE '%이연%' ORDER BY e.year DESC LIMIT 30")


def test_own_master_form_is_allowed_without_the_version_parameter():
    assert sqlguard.validate(OK) == OK
    cast = OK.replace("LPAD(e.month::text, 2, '0')", "LPAD(CAST(e.month AS text), 2, '0')")
    assert sqlguard.validate(cast) == cast
    plain = "SELECT SUM(op_won) FROM v_op WHERE version = 'master-' || year || '-' || LPAD(month::text, 2, '0') AND scenario = 'ACTUAL'"
    assert sqlguard.validate(plain)


def test_other_version_literals_and_unmatched_tables_are_still_rejected():
    for sql in (
        "SELECT * FROM explanation WHERE version = 'master-2025-10'",                                           # 특정 버전 글자 비교
        "SELECT * FROM explanation e WHERE e.version = 'master-' || 2026 || '-10'",                              # 형태가 다르다
        "SELECT * FROM explanation WHERE answer ILIKE '%이연%'",                                                  # 버전 조건 없음
        "SELECT a.org_name FROM explanation a JOIN gap g ON g.org_code = a.org_code WHERE a.version = 'master-' || a.year || '-' || LPAD(a.month::text, 2, '0')",   # 두 테이블 중 하나는 조건이 없다
    ):
        with pytest.raises(sqlguard.SqlRejected):
            sqlguard.validate(sql)
    two = ("SELECT a.org_name FROM explanation a JOIN gap g ON g.org_code = a.org_code AND g.version = 'master-' || g.year || '-' || LPAD(g.month::text, 2, '0') "
           "WHERE a.version = 'master-' || a.year || '-' || LPAD(a.month::text, 2, '0')")
    assert sqlguard.validate(two)                                                                             # 두 테이블 모두 자기 달 확정본이면 허용


def test_existing_version_parameter_form_is_unchanged():
    assert sqlguard.validate("SELECT org_name FROM v_op WHERE version = :version AND scenario = 'ACTUAL'")
    with pytest.raises(sqlguard.SqlRejected):
        sqlguard.validate("SELECT org_name FROM v_op WHERE version = :version AND version = 'master-2025-01'")
