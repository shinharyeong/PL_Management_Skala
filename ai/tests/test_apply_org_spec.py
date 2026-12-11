"""block.data_spec.org가 scope_org/scope_orgs 선택을 어떻게 검증하는지 검사한다(fill_report의 순수 로직만 떼어서).
위반은 조용히 자르거나 하나만 골라 통과시키지 않고 OrgSpecViolation으로 올려, 어느 박스가 왜 안 되는지 알 수 있게 한다.
"""
import pytest

from app.pdf_structure.data_select import OrgSpecViolation, apply_org_spec


def test_no_data_spec_leaves_block_unchecked():
    block = {"id": "b1", "scope_orgs": ["A", "B"]}
    assert apply_org_spec(block) is block


def test_company_mode_rejects_any_explicit_org_selection():
    block = {"id": "b1", "title": "손익 요약", "data_spec": {"org": {"mode": "company"}}, "scope_orgs": ["A"]}
    with pytest.raises(OrgSpecViolation, match="전사"):
        apply_org_spec(block)


def test_company_mode_with_no_selection_passes():
    block = {"id": "b1", "data_spec": {"org": {"mode": "company"}}}
    assert apply_org_spec(block) is block


def test_single_mode_rejects_more_than_one_org_instead_of_picking_the_first():
    block = {"id": "b1", "title": "사업부 A", "data_spec": {"org": {"mode": "single"}}, "scope_orgs": ["A", "B"]}
    with pytest.raises(OrgSpecViolation, match="1개"):
        apply_org_spec(block)


def test_single_mode_with_exactly_one_org_passes():
    block = {"id": "b1", "data_spec": {"org": {"mode": "single"}}, "scope_orgs": ["A"]}
    assert apply_org_spec(block) is block


def test_select_n_rejects_selection_over_max_count_instead_of_truncating():
    block = {"id": "b1", "title": "조직별 변동", "data_spec": {"org": {"mode": "select_n", "max_count": 2}}, "scope_orgs": ["A", "B", "C"]}
    with pytest.raises(OrgSpecViolation, match="2개"):
        apply_org_spec(block)


def test_select_n_within_max_count_passes():
    block = {"id": "b1", "data_spec": {"org": {"mode": "select_n", "max_count": 2}}, "scope_orgs": ["A", "B"]}
    assert apply_org_spec(block) is block


def test_select_n_can_exceed_original_pdf_row_count_when_max_count_allows_it():
    # default_count(원본 PDF 행 수, 참고 표시용)는 상한이 아니다 — max_count만 상한이다.
    block = {"id": "b1", "data_spec": {"org": {"mode": "select_n", "default_count": 6, "max_count": 17}},
             "scope_orgs": [f"ORG{i}" for i in range(12)]}
    assert apply_org_spec(block) is block


def test_select_n_without_max_count_is_unbounded():
    block = {"id": "b1", "data_spec": {"org": {"mode": "select_n", "max_count": None}}, "scope_orgs": ["A", "B", "C", "D"]}
    assert apply_org_spec(block) is block

@pytest.mark.parametrize('scope', [[], None])
def test_single_org_missing_never_falls_back_to_company(scope):
    block = {'kind':'numbercard','title':'미디어사업부 매출','data_spec':{'org':{'mode':'single','min_count':1}},'scope_orgs':scope}
    with pytest.raises(OrgSpecViolation, match='1개'):
        apply_org_spec(block)


def test_minimum_org_count_is_required_for_multiple_org_blocks():
    with pytest.raises(OrgSpecViolation, match='최소 2개'):
        apply_org_spec({'kind':'chart','scope':['F12'],'data_spec':{'org':{'mode':'select_n','min_count':2}}})


@pytest.mark.parametrize('scope', [[], ['UNKNOWN']])
def test_fill_report_never_queries_company_when_required_org_is_missing_or_unknown(monkeypatch, scope):
    from types import SimpleNamespace
    from app.pdf_structure import data_select as D
    info = {'db_ready': True, 'months': [{'year':2026,'month':11,'version':'master-2026-11','state':'확정'}],
            'metrics':['매출'], 'orgs':[{'code':'F12','name':'미디어사업부'}]}
    monkeypatch.setattr(D, 'months', lambda: info)
    monkeypatch.setattr(D, '_con', lambda: SimpleNamespace(close=lambda: None))
    monkeypatch.setattr(D, 'gaps', lambda *args: {'groups':[]})
    monkeypatch.setattr(D, '_confirmed_causes', lambda *args: None)
    def unexpected_lookup(*args):
        raise AssertionError('미선택 조직을 전사 합계로 조회하면 안 됨')
    monkeypatch.setattr(D, '_bases', unexpected_lookup)
    block = {'id':'card','kind':'numbercard','cards':[{'label':'미디어사업부 매출'}],
             'scope_orgs':scope,'data_spec':{'org':{'mode':'single','min_count':1}}}
    result = D.fill_report({'year':2026,'month':11}, [block])['blocks'][0]
    assert result['missing'] is True and result['error']=='org_spec'
