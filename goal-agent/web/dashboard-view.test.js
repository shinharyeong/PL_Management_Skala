import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardMarkup } from './dashboard-view.js';
import { dashboardCharts } from './dashboard-charts.js';

/**
 * 전사·조직·소명 값을 구분할 수 있는 같은 월의 합성 응답을 만든다.
 * Args: 없음. Returns: 기준본·대시보드·월별 응답.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다. 실제 업무 자료를 사용하지 않는다.
 */
function fixture() {
  const basis = { id: '22', year: 2026, month: 2, label: '합성 확정본' };
  const monthly = {
    status: 'AVAILABLE', kpis: [{ key: 'OP', actual: '200000000', vsPlanAmount: '-100000000' }],
    total: { op: '200000000', vsPlanAmount: '-100000000' },
    planSource: { status: 'AVAILABLE', label: '선택 확정본 승인 계획', year: 2026, fromMonth: 2, toMonth: 2 },
    explanationScope: { status: 'AVAILABLE', acceptedCount: 1, reviewingCount: 0 },
    organizations: [{ organization: { id: '7', name: '합성사업부', code: 'F7' }, rank: 1,
      actualWon: '900000000', planWon: '1100000000', gapWon: '-200000000', acceptedCount: 1,
      reviewingCount: 0, explanationStatus: 'AVAILABLE', explanationCases: [{
        explanationId: '91', status: 'ACCEPTED', item: '용역비', gapWon: '-20000000',
        reason: '합성 소명 사유', year: 2026, month: 2, comparison: 'ACTUAL_VS_PLAN'
      }] }]
  };
  return { basis, status: 'ready', snapshot: { basis: { ...basis }, monthly,
    annual: { status: 'AVAILABLE', profitWon: '777777777777' } }, timelineStatus: 'ready',
    timeline: { basis: { ...basis }, period: 'MONTHLY_SERIES', unit: 'KRW',
      policy: 'LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS', months: [{ month: 1, status: 'NO_CONFIRMED_MASTER' },
        { month: 2, status: 'AVAILABLE', basis: { ...basis }, monthly,
          company: { planWon: '300000000', actualWon: '200000000', gapWon: '-100000000', revenueWon: '1000000000', costWon: '800000000' } }] } };
}

test('최초 화면은 전사 관계도와 실제 조직만 보이고 차트·상세 원문은 선택 뒤에 표시한다', () => {
  const html = dashboardMarkup({ ...fixture(), timelineOrganizationId: '7' });
  assert.match(html, /data-workspace-mode="company"/);
  assert.match(html, /data-pnl-expanded="false"/);
  assert.match(html, /title="200,000,000원"/);
  assert.match(html, /data-pnl-organization="7"/);
  for (const relation of ['company', 'organizations', 'gap', 'explanations', 'workforce', 'workflow']) {
    assert.match(html, new RegExp(`data-pnl-relation="${relation}"`));
  }
  assert.doesNotMatch(html, /data-timeline-mode=|합성 소명 사유|777,777,777,777|timeline-org-table|erp-control-flow|erp-kpis/);
});

test('전사 선택은 회사 월별 차트만 펼치며 조직 및 소명은 닫힌 상태를 유지한다', () => {
  const html = dashboardMarkup({ ...fixture(), expanded: true });
  assert.match(html, /data-timeline-mode="company"/);
  assert.match(html, /data-pnl-detail="company"/);
  assert.match(html, /전사 월별 영업이익/);
  assert.match(html, /class="timeline-bar is-plan"/);
  assert.match(html, /class="timeline-bar is-actual"/);
  assert.match(html, /<details class="timeline-basis"><summary>조회 기준·출처/);
  assert.match(html, /data-pnl-overview/);
  assert.doesNotMatch(html, /<details[^>]* open|합성 소명 사유|timeline-org-table|erp-control-flow/);
});

test('홈의 조직과 계획 차이 연결은 같은 서버 금액과 조직 선택 동작을 표시한다', () => {
  const data = fixture();
  for (const relation of ['organizations', 'gap']) {
    const html = dashboardMarkup({ ...data, expanded: true, relation });
    assert.match(html, /data-workspace-mode="company"/);
    assert.doesNotMatch(html, /data-timeline-mode=/);
    assert.match(html, /data-pnl-organization="7"/);
    assert.match(html, /합성사업부/);
    if (relation === 'organizations') {
      assert.match(html, /900,000,000/);
      assert.match(html, /1,100,000,000/);
    }
    assert.match(html, /-200,000,000/);
    assert.doesNotMatch(html, /777,777,777,777/);
    if (relation === 'gap') assert.match(html, /합성 소명 사유/);
    else assert.doesNotMatch(html, /합성 소명 사유/);
  }
});

test('홈의 소명 연결은 선택 조직과 기준월의 수락 항목만 표시한다', () => {
  const data = fixture();
  data.snapshot.monthly.organizations.push({ organization: { id: '8', name: '다른사업부' }, rank: 2,
    actualWon: '400000000', planWon: '450000000', gapWon: '-50000000', acceptedCount: 1,
    explanationStatus: 'AVAILABLE', explanationCases: [{ explanationId: '92', status: 'ACCEPTED',
      item: '다른항목', reason: '선택하지 않은 조직의 소명', year: 2026, month: 2, comparison: 'ACTUAL_VS_PLAN' }] });
  const cases = data.snapshot.monthly.organizations[0].explanationCases;
  cases.push({ ...cases[0], explanationId: '93', month: 1, reason: '이전 월 소명' });
  cases.push({ ...cases[0], explanationId: '94', comparison: 'FORECAST_VS_PLAN', reason: '다른 비교 소명' });
  cases.push({ ...cases[0], explanationId: '95', status: 'REVIEWING', reason: '수락 전 소명' });
  const html = dashboardMarkup({ ...data, expanded: true, relation: 'explanations', relationOrganizationId: '7' });
  assert.match(html, /data-workspace-mode="company"/);
  assert.match(html, /합성 소명 사유/);
  assert.match(html, /data-dashboard-topic="explanation-case"/);
  assert.match(html, /data-dashboard-organization="7"/);
  assert.match(html, /data-dashboard-case="91"/);
  assert.doesNotMatch(html, /선택하지 않은 조직의 소명|이전 월 소명|다른 비교 소명|수락 전 소명/);
});

test('홈은 다른 확정본의 상세 연결을 차단하고 인력은 계산 전 가정으로만 연다', () => {
  const data = fixture();
  data.snapshot.basis.id = 'stale';
  for (const relation of ['organizations', 'gap', 'explanations']) {
    const html = dashboardMarkup({ ...data, expanded: true, relation, relationOrganizationId: '7' });
    assert.doesNotMatch(html, /합성사업부|합성 소명 사유|data-pnl-organization="7"|data-dashboard-case="91"/);
  }
  const workforce = dashboardMarkup({ ...fixture(), expanded: true, relation: 'workforce', relationOrganizationId: '7' });
  assert.match(workforce, /data-pnl-open="workforce"/);
  assert.match(workforce, /가정/);
  assert.doesNotMatch(workforce, /data-workforce-waterfall|data-workforce-decision-scenario/);
});

test('조직 비교는 조직 행렬·비교 차트·선택월 수치 표만 표시한다', () => {
  const html = dashboardMarkup({ ...fixture(), displayMode: 'organizations' });
  assert.match(html, /data-workspace-mode="organizations"/);
  assert.match(html, /timeline-org-table/);
  assert.match(html, /erp-viz-organizations/);
  assert.match(html, /aria-label="조직 손익 표"/);
  assert.match(html, /data-timeline-organization="7"/);
  assert.match(html, /data-workspace-view="company">전사 영업이익/);
  assert.doesNotMatch(html, /erp-viz-status|erp-viz-explanations|erp-control-queue|erp-control-flow|erp-kpis|전사 손익 추이|합성 소명 사유/);
});

test('소명 확인은 상태 차트와 같은 기준의 소명 사례를 표시한다', () => {
  const html = dashboardMarkup({ ...fixture(), displayMode: 'explanations' });
  assert.match(html, /data-workspace-mode="explanations"/);
  assert.match(html, /erp-viz-status/);
  assert.match(html, /erp-viz-explanations/);
  assert.match(html, /erp-control-queue/);
  assert.match(html, /합성 소명 사유/);
  assert.match(html, /data-dashboard-case="91"/);
  assert.match(html, /data-workspace-view="company">전사 영업이익/);
  assert.doesNotMatch(html, /monthly-timeline|erp-viz-organizations|erp-org-panel|erp-control-flow|erp-kpis/);
});

test('전체 관제 요청에는 기존 관제와 보고 동선을 유지한다', () => {
  const html = dashboardMarkup({ ...fixture(), displayMode: 'control', busy: true });
  assert.match(html, /data-timeline-mode="all"/);
  assert.match(html, /erp-control-flow/);
  assert.match(html, /erp-viz-organizations/);
  assert.match(html, /erp-viz-status/);
  assert.match(html, /erp-control-queue/);
  assert.match(html, /erp-kpis/);
  assert.match(html, /data-dashboard-topic="monthly-report" disabled/);
  assert.match(html, /data-workspace-view="company" disabled/);
  assert.doesNotMatch(html, /<details class="erp-control-all"/);
});

/** 목적: 관제에서 네 번째 이후 수락 사유도 기본 노출하며 부분 범위를 숨기지 않는다. Args: 없음. Returns: 없음. Raises: AssertionError. Side Effects: 메모리 표시만 수행. */
test('관제 소명 목록은 전체 수락 원문을 펼치고 누락된 연결을 별도 표시한다', () => {
  const data = fixture(), row = data.snapshot.monthly.organizations[0];
  row.explanationCases = Array.from({ length: 5 }, (_, index) => ({ ...row.explanationCases[0], explanationId: String(91 + index), reason: `전체 원문 ${index + 1}\n${'긴 내용 '.repeat(80)}끝 문장` }));
  row.acceptedCount = 6; Object.assign(data.snapshot.monthly.explanationScope, { acceptedCount: 6, caseCoverage: 'PARTIAL' });
  const html = dashboardMarkup({ ...data, displayMode: 'control' });
  const reasons = [...html.matchAll(/<blockquote class="erp-control-quote">([\s\S]*?)<\/blockquote>/g)].map(match => match[1]);
  assert.equal(reasons.length, 5); assert.match(reasons[4], /전체 원문 5/);
  assert.ok(reasons.every(reason => reason.endsWith('끝 문장')));
  assert.doesNotMatch(html, /<details class="erp-control-more"|<details class="erp-control-all"/);
  assert.match(html, /일부 항목의 원문 연결을 확인하지 못했습니다/);
});

test('미지원 화면과 선택 기준 불일치에서 다른 영역의 자료를 노출하지 않는다', () => {
  const data = fixture();
  const invalidMode = dashboardMarkup({ ...data, displayMode: 'goal' });
  assert.match(invalidMode, /data-workspace-mode="company"/);
  assert.doesNotMatch(invalidMode, /erp-control-flow|합성 소명 사유/);
  data.snapshot.basis.id = 'other';
  const mismatch = dashboardMarkup({ ...data, displayMode: 'explanations' });
  assert.doesNotMatch(mismatch, /합성 소명 사유|data-dashboard-case="91"/);
  assert.match(mismatch, /소명 원문을 조회하지 못했습니다/);
});

test('차트 렌더러도 선택한 업무 영역 밖 차트를 만들지 않는다', () => {
  const { basis, snapshot: { monthly } } = fixture();
  assert.equal(dashboardCharts({ basis, monthly, mode: 'company' }), '');
  const organizations = dashboardCharts({ basis, monthly, mode: 'organizations' });
  assert.match(organizations, /erp-viz-organizations/);
  assert.doesNotMatch(organizations, /erp-viz-status|erp-viz-explanations/);
  const explanations = dashboardCharts({ basis, monthly, mode: 'explanations' });
  assert.match(explanations, /erp-viz-status/);
  assert.doesNotMatch(explanations, /erp-viz-organizations/);
});


test('업무 요청의 선택 조직과 슬롯을 독립 Agent 홈에 전달한다', () => {
  const html = dashboardMarkup({ ...fixture(), expanded: true, relation: 'workflow', relationOrganizationId: '7' });
  assert.match(html, /data-workspace-mode="company"/);
  assert.match(html, /data-pnl-detail="workflow"/);
  assert.match(html, /2월 · 합성사업부/);
  assert.match(html, /id="pnlWorkflowSlot"/);
  assert.doesNotMatch(html, /data-timeline-mode=|요청 완료/);
});
