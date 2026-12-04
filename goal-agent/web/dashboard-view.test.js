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

test('최초 화면은 전사 월별 영업이익 표와 계획·실적 차트만 표시한다', () => {
  const html = dashboardMarkup({ ...fixture(), timelineOrganizationId: '7' });
  assert.match(html, /data-workspace-mode="company"/);
  assert.match(html, /data-timeline-mode="company"/);
  assert.match(html, /전사 월별 영업이익/);
  assert.match(html, /title="200,000,000원"/);
  assert.match(html, /class="timeline-bar is-plan"/);
  assert.match(html, /class="timeline-bar is-actual"/);
  assert.doesNotMatch(html, /id="timelineOrganization"|timeline-org-table|erp-control-flow|erp-viz-status|erp-viz-explanations|erp-kpis/);
  assert.doesNotMatch(html, /합성사업부|합성 소명 사유|777,777,777,777|수락 소명|월간 보고 준비|전사 손익 추이/);
  assert.match(html, /<details class="timeline-basis"><summary>조회 기준·출처/);
  assert.doesNotMatch(html, /<details[^>]* open/);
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
