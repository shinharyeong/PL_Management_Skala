import { exactWon, monthlyPnlReport } from './monthly-pnl.js';

/**
 * 실제 인용 근거 하나의 월간 기준과 선택 조직을 확인한다.
 * Args: analysis(분석 원문), identifier(인용된 근거 ID).
 * Returns: 검증된 월간 자료와 원래 조회 조직 queriedOrganizationId(명시 null은 전사) 또는 null.
 * Raises: 없음. Side Effects: 없음. 기존 월간 보고 포인터를 변경하지 않는다.
 */
function citedMonthlyReport(analysis, identifier) {
  if (!Array.isArray(analysis?.evidence)) return null;
  const matches = analysis.evidence.filter(item => item?.id === identifier);
  if (matches.length !== 1) return null;
  const report = monthlyPnlReport({ ...analysis, monthlyPnlEvidenceId: identifier });
  if (!report) return null;
  const selected = report.selectedOrganizationId;
  if (selected != null && (typeof selected !== 'string' || !selected
    || !report.organizations.some(row => row.organization.id === selected))) return null;
  return { ...report, ...(Object.hasOwn(report, 'selectedOrganizationId') ? { queriedOrganizationId: selected } : {}) };
}

/**
 * 서버가 답변에 사용한 금액 fact를 동일 근거의 실제 경로와 원값에 대조한다.
 * Args: report(검증된 월간 자료), fact(서버 답변의 typed fact).
 * Returns: 조직 ID, 전사 표시 COMPANY 또는 연결할 수 없는 null.
 * Raises: 없음. Side Effects: 없음. 문장·조직 이름·금액 크기로 대상을 추정하지 않는다.
 */
function verifiedFactTarget(report, fact) {
  if (fact?.evidenceId !== report.evidenceId || fact.unit !== 'WON'
    || exactWon(fact.value) === '—' || typeof fact.path !== 'string') return null;
  const organizationPath = /^\/organizations\/(\d+)\/(actualWon|planWon|gapWon)$/.exec(fact.path);
  if (organizationPath) {
    const row = report.organizations[Number(organizationPath[1])];
    return row && row[organizationPath[2]] === fact.value ? row.organization.id : null;
  }
  if (fact.path === '/worstUnderperformance/gapWon') {
    return report.worstRow?.gapWon === fact.value ? report.worstRow.organization.id : null;
  }
  const totalPath = /^\/total\/(op|vsPlanAmount)$/.exec(fact.path);
  if (totalPath && report.total?.[totalPath[1]] === fact.value) return 'COMPANY';
  const companyPath = /^\/company\/kpis\/(\d+)\/(actual|vsPlanAmount)$/.exec(fact.path);
  const kpi = companyPath ? report.company?.kpis?.[Number(companyPath[1])] : null;
  return kpi?.key === 'OP' && kpi[companyPath[2]] === fact.value ? 'COMPANY' : null;
}

/**
 * 답변의 실제 조회·인용과 수치 경로로 대화 카드의 조직 또는 전사 범위를 정한다.
 * Args: analysis(분석 원문), evidenceIds(실제 답변 인용 ID; 생략 시 answerEvidenceIds),
 *   observationIds(현재 실행에서 성공한 월간 조회 ID; null이면 복원 모드).
 * Returns: 표시할 월간 자료의 사본 또는 null. queriedOrganizationId는 원 조회 범위, selectedOrganizationId는 표시 대표 조직이다.
 * Raises: 없음. Side Effects: 없음. 금액·순위·원문·보고 포인터를 변경하지 않는다.
 * 인용 ID가 없는 이전 응답만 기존 포인터를 사용하며, 실행 ID 범위가 주어지면 그 안에 있어야 한다.
 * 여러 조직이 인용되거나 대상이 모호하면 최다 미달 조직을 임의로 선택하지 않고 전사로 표시한다.
 */
export function pnlAnswerReport(analysis, { evidenceIds = analysis?.answerEvidenceIds, observationIds = null } = {}) {
  if (!analysis || evidenceIds != null && !Array.isArray(evidenceIds)
    || observationIds !== null && !Array.isArray(observationIds)) return null;
  const cited = Array.isArray(evidenceIds) ? evidenceIds.filter(id => typeof id === 'string' && id) : [];
  const legacy = evidenceIds == null || evidenceIds.length === 0;
  const identifiers = [...new Set(legacy ? [analysis.monthlyPnlEvidenceId].filter(Boolean) : cited)];
  const allowed = observationIds === null ? null : new Set(observationIds);
  const reports = identifiers.filter(id => !allowed || allowed.has(id))
    .map(id => citedMonthlyReport(analysis, id)).filter(Boolean);
  if (!reports.length) return null;
  const facts = Array.isArray(analysis.answerFacts) ? analysis.answerFacts : [];
  const targets = reports.map(report => ({ report, targets: new Set(facts.map(fact => verifiedFactTarget(report, fact)).filter(Boolean)) }));
  const organizationIds = new Set(targets.flatMap(item => [...item.targets].filter(id => id !== 'COMPANY')));
  if (organizationIds.size === 1) {
    const [selectedOrganizationId] = organizationIds;
    const match = targets.find(item => item.targets.has(selectedOrganizationId) && item.report.selectedOrganizationId === selectedOrganizationId)
      || targets.find(item => item.targets.has(selectedOrganizationId));
    return { ...match.report, selectedOrganizationId,
      worstRow: match.report.worstRow?.organization.id === selectedOrganizationId ? match.report.worstRow : null };
  }
  const companyFact = targets.some(item => item.targets.has('COMPANY'));
  if (!organizationIds.size && !companyFact) {
    const selectedReports = reports.filter(report => report.selectedOrganizationId != null);
    const selectedIds = new Set(selectedReports.map(report => report.selectedOrganizationId));
    if (selectedIds.size === 1) return { ...selectedReports[0] };
    if (legacy && reports.length === 1) return { ...reports[0] };
  }
  const whole = reports.find(report => report.selectedOrganizationId == null && report.evidenceId === analysis.monthlyPnlEvidenceId)
    || reports.find(report => report.selectedOrganizationId == null) || reports[0];
  return { ...whole, selectedOrganizationId: null, worstRow: null };
}
