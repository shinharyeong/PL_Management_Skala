import test from 'node:test';
import assert from 'node:assert/strict';
import { pnlAnswerReport } from './pnl-answer-data.js';

/**
 * 전사·선택 조직의 응답 범위를 구분하는 월간 근거를 메모리에 만든다.
 * Args: 없음. Returns: 합성 분석 원문. Raises: 없음. Side Effects: 없음.
 */
function fixture() {
  const basis = { id: '35', year: 2026, month: 10, label: '검증 확정본' };
  const baseRow = { explanationStatus: 'NONE_IN_THRESHOLD_SCOPE', explanations: [], reviewing: [], acceptedCount: 0 };
  const organizations = [
    { ...baseRow, organization: { id: '12', name: '합성 지원부문' }, comparisonKey: '35:2026:10:ACTUAL_VS_PLAN:12', rank: 1,
      planWon: '-75060346000', actualWon: '-76446163000', gapWon: '-1385817000' },
    { ...baseRow, organization: { id: '1', name: '합성 인프라부문' }, comparisonKey: '35:2026:10:ACTUAL_VS_PLAN:1', rank: 8,
      planWon: '-314021680000', actualWon: '-313426492000', gapWon: '595188000' }
  ];
  const data = { basis, period: 'MONTH', unit: 'KRW', comparison: 'ACTUAL_VS_PLAN', selectedOrganizationId: null,
    organizations, worstUnderperformance: { organizationId: '12', rank: 1, gapWon: '-1385817000' },
    total: { op: '155901959000', vsPlanAmount: '1619932000' },
    company: { kpis: [{ key: 'OP', actual: '155901959000', vsPlanAmount: '1619932000' }] } };
  return { basis, monthlyPnlEvidenceId: 'all', answerEvidenceIds: ['all'], answerFacts: [], evidence: [
    { id: 'all', tool: 'monthly_pnl', data },
    { id: 'selected', tool: 'monthly_pnl', data: { ...data, selectedOrganizationId: '1', organizations: [organizations[1]], worstUnderperformance: null } }
  ] };
}

/**
 * 서버 fact 형태의 경로·단위·원문을 준비한다.
 * Args: evidenceId, path, value(실제 근거 참조). Returns: fact 객체.
 * Raises: 없음. Side Effects: 없음.
 */
function fact(evidenceId, path, value) {
  return { evidenceId, path, value, unit: 'WON' };
}

/**
 * 금액 fact가 대표 조직을 고르더라도 실제 전사/조직 조회 범위를 보존하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 근거만 사용한다.
 */
test('대표 조직과 원 조회 범위를 분리하고 scope가 없는 근거를 전사로 추정하지 않는다', function originalQueryScope() {
  const analysis = fixture();
  analysis.answerFacts = [fact('all', '/organizations/0/gapWon', '-1385817000')];
  const before = JSON.stringify(analysis), all = pnlAnswerReport(analysis);
  assert.equal(all.selectedOrganizationId, '12');
  assert.equal(all.queriedOrganizationId, null);
  assert.equal(all.organizations.length, 2);
  assert.equal(JSON.stringify(analysis), before);
  const selected = pnlAnswerReport(analysis, { evidenceIds: ['selected'], observationIds: ['selected'] });
  assert.equal(selected.selectedOrganizationId, '1');
  assert.equal(selected.queriedOrganizationId, '1');
  assert.equal(selected.organizations.length, 1);
  delete analysis.evidence[0].data.selectedOrganizationId;
  assert.equal(pnlAnswerReport(analysis).queriedOrganizationId, undefined);
});

/**
 * 전사 포인터가 있어도 답변에 인용한 단일 조직의 원값을 선택하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('verified organization facts select the organization inside the full report without mutating the pointer', function organizationFacts() {
  const analysis = fixture();
  analysis.answerFacts = [fact('all', '/organizations/1/actualWon', '-313426492000'), fact('all', '/total/op', '155901959000')];
  const before = JSON.stringify(analysis), report = pnlAnswerReport(analysis);
  assert.equal(report.selectedOrganizationId, '1');
  assert.equal(report.worstRow, null);
  assert.equal(report.organizations[1].gapWon, '595188000');
  assert.equal(report.total.op, '155901959000');
  assert.equal(JSON.stringify(analysis), before);
});

/**
 * 여러 도구 조회 중 현재 실행에서 실제 인용된 조직 근거를 선택하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('current cited selected observation wins over the report pointer and unrelated calls', function selectedObservation() {
  const analysis = fixture();
  analysis.answerFacts = [fact('selected', '/organizations/0/gapWon', '595188000')];
  const report = pnlAnswerReport(analysis, { evidenceIds: ['selected'], observationIds: ['all', 'selected'] });
  assert.equal(report.evidenceId, 'selected');
  assert.equal(report.selectedOrganizationId, '1');
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: ['selected'], observationIds: ['all'] }), null);
});

/**
 * 전사만 인용하거나 여러 조직이 함께 인용된 응답에서 임의의 조직을 강조하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('company-only and multi-organization facts lead with company rather than the worst row', function companyScope() {
  const analysis = fixture();
  analysis.answerFacts = [fact('all', '/company/kpis/0/actual', '155901959000')];
  assert.equal(pnlAnswerReport(analysis).worstRow, null);
  assert.equal(pnlAnswerReport(analysis).selectedOrganizationId, null);
  analysis.answerFacts = [fact('all', '/organizations/0/gapWon', '-1385817000'), fact('all', '/organizations/1/gapWon', '595188000')];
  assert.equal(pnlAnswerReport(analysis).worstRow, null);
  assert.equal(pnlAnswerReport(analysis).selectedOrganizationId, null);
});

/**
 * 검증된 최다 미달 fact를 같은 행에 연결하며 수치·대상 위조는 무시한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('only matching fact paths values units and cited IDs can select a row', function factValidation() {
  const analysis = fixture();
  analysis.answerFacts = [fact('all', '/worstUnderperformance/gapWon', '-1385817000')];
  assert.equal(pnlAnswerReport(analysis).selectedOrganizationId, '12');
  for (const invalid of [fact('selected', '/organizations/0/actualWon', '-313426492000'),
    fact('all', '/organizations/1/actualWon', '999'), fact('all', '/organizations/88/actualWon', '-313426492000'),
    { ...fact('all', '/organizations/1/actualWon', '-313426492000'), unit: 'KRW' }]) {
    analysis.answerFacts = [invalid];
    assert.equal(pnlAnswerReport(analysis).selectedOrganizationId, null);
    assert.equal(pnlAnswerReport(analysis).worstRow, null);
  }
});

/**
 * 과거 기준·현재 실행 밖의 관찰·중복 ID와 없는 조직 선택을 거절한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('stale basis stale observation duplicate evidence and unknown selected organization are rejected', function staleIdentity() {
  const analysis = fixture();
  assert.equal(pnlAnswerReport({ ...analysis, basis: { ...analysis.basis, id: '34' } }), null);
  assert.equal(pnlAnswerReport({ ...analysis, basis: { ...analysis.basis, month: 9 } }), null);
  assert.equal(pnlAnswerReport(analysis, { observationIds: [] }), null);
  const duplicate = structuredClone(analysis); duplicate.evidence.push(structuredClone(duplicate.evidence[0]));
  assert.equal(pnlAnswerReport(duplicate), null);
  analysis.evidence[1].data.selectedOrganizationId = 'missing';
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: ['selected'] }), null);
});

/**
 * fact 없는 명시 조직 조회와 인용 ID가 없던 이전 응답의 호환 범위를 확인한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('selected query needs no prose parsing and legacy pointer fallback remains restricted to the current observation', function legacyResponse() {
  const analysis = fixture();
  analysis.answer = '다른 조직의 영업이익은 9999억 원이라고 적힌 문장';
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: ['selected'] }).selectedOrganizationId, '1');
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: [] }).worstRow.organization.id, '12');
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: [], observationIds: ['all'] }).evidenceId, 'all');
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: [], observationIds: ['selected'] }), null);
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: ['unrelated'] }), null);
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: [9, ''] }), null);
  assert.equal(pnlAnswerReport(analysis, { evidenceIds: 'all' }), null);
});
