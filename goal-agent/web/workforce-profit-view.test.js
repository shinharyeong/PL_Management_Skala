import test from 'node:test';
import assert from 'node:assert/strict';
import { workforceProfitMarkup, manMonthLabel } from './workforce-profit-view.js';
import { initialWorkforceDraft, workforceMarkup, workforceLinkMarkup } from './workforce-view.js';

/**
 * 확정월 실적과 별도의 인력 가정이 연결된 합성 응답을 만든다.
 * Args: 없음. Returns: 서버 결과 계약의 합성 객체.
 * Raises: 없음. Side Effects: 메모리 객체만 생성한다.
 */
function fixture() {
  const basis = { id: '35', year: 2026, month: 3, label: '합성 3월 확정본' };
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1, available = month <= 3;
    return { month, status: available ? 'AVAILABLE' : 'AFTER_BASIS',
      basis: available ? { ...basis, id: String(32 + month), month } : null,
      actualWon: available ? '1000000000' : null, planWon: available ? '1200000000' : null,
      gapWon: available ? '-200000000' : null,
      planSource: available ? { year: 2026, fromMonth: month, toMonth: month, status: 'AVAILABLE', label: '합성 승인 계획' } : null };
  });
  const costs = [{ id: 'hire', name: '채용 가정', annualManMonths: 2400, deltaManMonths: 1200, endingHeadcount: 200,
    annualCostWon: '12000000000', deltaCostWon: '6000000000', operatingProfitImpactWon: '-6000000000',
    months: months.map(row => ({ month: row.month, manMonths: 200, deltaManMonths: 100,
      headcount: 200, costWon: '1000000000', deltaCostWon: '500000000', operatingProfitImpactWon: '-500000000' })) },
  { id: 'exit', name: '퇴직 가정', annualManMonths: 600, deltaManMonths: -600, endingHeadcount: 50,
    annualCostWon: '3000000000', deltaCostWon: '-3000000000', operatingProfitImpactWon: '3000000000',
    months: months.map(row => ({ month: row.month, manMonths: 50, deltaManMonths: -50,
      headcount: 50, costWon: '250000000', deltaCostWon: '-250000000', operatingProfitImpactWon: '250000000' })) }];
  return { kind: 'WORKFORCE_SIMULATION', inputs: { year: 2026 },
    baseline: { headcount: 100, annualManMonths: 1200, annualCostWon: '6000000000', monthlyCostWon: '500000000' },
    scenarios: costs, assumptions: [], profitComparison: { basis,
      scope: { type: 'ORGANIZATION', organizationId: '12', name: '합성사업부' }, status: 'PARTIAL', months,
      scenarios: costs.map((scenario, index) => ({ id: scenario.id, name: scenario.name,
        months: months.map(row => ({ month: row.month, baselineOperatingProfitWon: row.actualWon,
          baselineGapWon: row.gapWon, adjustedOperatingProfitWon: row.status === 'AVAILABLE' ? index ? '1250000000' : '500000000' : null,
          adjustedGapWon: row.status === 'AVAILABLE' ? index ? '50000000' : '-700000000' : null,
          operatingProfitImpactWon: scenario.months[row.month - 1].operatingProfitImpactWon })) })),
      note: '확정 실적에 인력 비용 증감만 적용한 합성 가정입니다.' } };
}

test('서버 월별 맨먼스·비용·가정 영업이익을 같은 표에 연결하고 원값을 유지한다', () => {
  const result = fixture(), original = structuredClone(result);
  const html = workforceProfitMarkup({ result });
  assert.match(html, /합성사업부 · 2026년/);
  assert.match(html, /실적 기준 가정 · 3월 확정본/);
  assert.match(html, /data-profit-cell="deltaManMonths:1">\+100 M\/M/);
  assert.match(html, /data-profit-cell="deltaCostWon:1"><span title="\+500,000,000원"/);
  assert.match(html, /data-profit-cell="adjustedOperatingProfitWon:1"><span title="500,000,000원"/);
  assert.match(html, /data-profit-cell="adjustedGapWon:1"><span title="-700,000,000원"/);
  assert.match(html, /data-profit-series="planWon"/);
  assert.match(html, /data-profit-series="actualWon"/);
  assert.match(html, /data-profit-series="adjustedOperatingProfitWon"/);
  assert.match(html, /<details class="workforce-profit-sources"><summary>조회 기준·계산 가정/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.deepEqual(result, original);
});

test('목업 인력 기준은 영업이익 화면 안에서도 실적 기준 가정과 구분해 표시한다', () => {
  const result = { ...fixture(), baselineSource: { source: 'MOCK', label: '합성 인력' } };
  for (const embedded of [false, true]) {
    const html = workforceProfitMarkup({ result, embedded });
    assert.match(html, /실적 기준 가정 · 3월 확정본 · <span class="workforce-mock-badge">목업 인력 기준<\/span>/);
  }
  assert.doesNotMatch(workforceProfitMarkup({ result: fixture(), embedded: true }), /목업 인력 기준/);
});

test('시나리오 선택은 퇴직 음수 M/M와 다른 비용·영업이익 값을 같은 ID로 읽는다', () => {
  const html = workforceProfitMarkup({ result: fixture(), selectedScenarioId: 'exit' });
  assert.match(html, /<option value="exit" selected>퇴직 가정/);
  assert.match(html, /data-profit-cell="deltaManMonths:1">-50 M\/M/);
  assert.match(html, /data-profit-cell="deltaCostWon:1"><span title="-250,000,000원"/);
  assert.match(html, /data-profit-cell="adjustedOperatingProfitWon:1"><span title="1,250,000,000원"/);
  assert.doesNotMatch(html, /data-profit-cell="deltaManMonths:1">\+100/);
});

test('미래월과 결측 실적은 가정 OP를 만들지 않고 인력 비용만 표시한다', () => {
  const result = fixture();
  result.profitComparison.months[1].status = 'UNAVAILABLE';
  result.profitComparison.months[3].actualWon = '999999999';
  result.profitComparison.scenarios[0].months[3].adjustedOperatingProfitWon = '888888888';
  const html = workforceProfitMarkup({ result });
  assert.match(html, /data-profit-cell="adjustedOperatingProfitWon:4"><span class="workforce-profit-missing">—/);
  assert.match(html, /data-profit-cell="deltaManMonths:4">\+100 M\/M/);
  assert.match(html, /data-profit-cell="deltaCostWon:4"><span title="\+500,000,000원"/);
  assert.doesNotMatch(html, /999,999,999|888,888,888/);
  assert.match(html, /기준월 이후/);
  const path = html.match(/data-profit-series="adjustedOperatingProfitWon"><path d="([^"]*)"/)[1];
  assert.equal((path.match(/M/g) || []).length, 2);
});

test('없는 계획·차액을 0으로 보충하지 않고 월별 출처·기준 불일치를 차단한다', () => {
  const result = fixture();
  result.profitComparison.months[0].planWon = null;
  result.profitComparison.months[0].gapWon = null;
  result.profitComparison.scenarios[0].months[0].baselineGapWon = null;
  result.profitComparison.scenarios[0].months[0].adjustedGapWon = '777';
  result.profitComparison.months[1].planSource.fromMonth = 1;
  result.profitComparison.months[2].basis.id = '999';
  const html = workforceProfitMarkup({ result });
  assert.match(html, /data-profit-cell="planWon:1"><span class="workforce-profit-missing">—/);
  assert.match(html, /data-profit-cell="adjustedGapWon:1"><span class="workforce-profit-missing">—/);
  assert.match(html, /data-profit-cell="planWon:2"><span class="workforce-profit-missing">—/);
  assert.match(html, /data-profit-cell="actualWon:3"><span class="workforce-profit-missing">—/);
  assert.doesNotMatch(html, /title="\+777원"/);
  result.inputs.year = 2027;
  assert.doesNotMatch(workforceProfitMarkup({ result }), /<svg|workforce-profit-table/);
});

test('실제 0과 큰 정밀 원값을 보존하며 표시 문자열을 안전하게 이스케이프한다', () => {
  const result = fixture();
  result.profitComparison.scope.name = '<사업부>';
  result.profitComparison.scenarios[0].name = '"채용<script>';
  result.profitComparison.note = '<해석>';
  result.profitComparison.months[0].actualWon = '0';
  result.profitComparison.scenarios[0].months[0].baselineOperatingProfitWon = '0';
  result.profitComparison.scenarios[0].months[0].adjustedOperatingProfitWon = '0';
  result.scenarios[0].months[0].deltaManMonths = 0;
  result.profitComparison.scenarios[0].months[1].adjustedOperatingProfitWon = '9007199254740993123.123456';
  const html = workforceProfitMarkup({ result });
  assert.match(html, /title="0원">0원/);
  assert.match(html, /data-profit-cell="deltaManMonths:1">0 M\/M/);
  assert.match(html, /title="9,007,199,254,740,993,123.123456원"/);
  assert.match(html, /&lt;사업부&gt;|&lt;해석&gt;/);
  assert.doesNotMatch(html, /<사업부>|<script>|NaN|Infinity/);
});

test('일부 조직 계획은 접힌 출처 밖에서도 계획과 가정 차이 옆에 표시한다', () => {
  const result = fixture();
  result.profitComparison.months[0].planSource.status = 'PARTIAL';
  const html = workforceProfitMarkup({ result });
  assert.match(html, /일부 계획 포함/);
  assert.match(html, /data-profit-cell="planWon:1"><span title="1,200,000,000원 · 일부 계획 기준"[^<]*>[^<]*<\/span><small class="workforce-profit-partial">일부 계획/);
  assert.match(html, /data-profit-cell="adjustedGapWon:1"><span title="-700,000,000원 · 일부 계획 기준"/);
  assert.match(html, /1월 계획 1,200,000,000원 · 일부 계획 기준/);
});

test('기본 전사 연결과 실제 조직 목록만 표시하고 미확인 선택을 바꾸지 않는다', () => {
  const draft = initialWorkforceDraft();
  const profitContext = { basis: { id: '35', year: 2026, month: 3, label: '확정본' }, organizations: [{ id: '12', name: '조직 A' }], status: 'ready' };
  assert.equal(draft.profitTarget, 'company');
  assert.match(workforceLinkMarkup({ draft, profitContext }), /value="company" selected>전사/);
  draft.profitTarget = '12';
  assert.match(workforceLinkMarkup({ draft, profitContext }), /value="12" selected>조직 A/);
  draft.profitTarget = '13';
  const missing = workforceLinkMarkup({ draft, profitContext });
  assert.match(missing, /value="13" selected disabled>선택 조직 확인 필요/);
  assert.doesNotMatch(missing, /value="company" selected/);
  draft.year = 2027;
  assert.match(workforceLinkMarkup({ draft, profitContext }), /손익 기준 연도 2026년에 맞춰/);
  delete draft.profitTarget;
  assert.match(workforceLinkMarkup({ draft, profitContext }), /value="none" selected>인건비만 비교/);
});

test('연간 맨먼스와 손익 결과를 먼저 표시하고 통합 화면 동작을 구분한다', () => {
  const result = fixture(), html = workforceMarkup({ result });
  assert.ok(html.indexOf('월별 영업이익 연결') < html.indexOf('시나리오 비교'));
  for (const label of ['1,200 M/M', '2,400 M/M', '+1,200 M/M', '-600 M/M']) assert.ok(html.includes(`>${label}<`));
  assert.match(html, /data-workforce-show-profit="true">영업이익에서 보기/);
  const embedded = workforceProfitMarkup({ result, embedded: true, busy: true });
  assert.match(embedded, /data-workspace-view="workforce" disabled>인력 가정 수정/);
  assert.match(embedded, /data-workforce-clear-profit disabled>가정 비교 닫기/);
  assert.doesNotMatch(embedded, /data-workforce-show-profit/);
  assert.match(embedded, /data-workforce-profit-scenario[^>]* disabled/);
  assert.equal(manMonthLabel(null), '—');
  assert.equal(manMonthLabel(-300, true), '-300 M/M');
});

test('7월 채용의 연간 600 M/M와 월별 0·100 M/M가 서버 대응대로 표시된다', () => {
  const result = fixture(), scenario = result.scenarios[0];
  scenario.annualManMonths = 1800; scenario.deltaManMonths = 600;
  scenario.annualCostWon = '9000000000'; scenario.deltaCostWon = '3000000000'; scenario.operatingProfitImpactWon = '-3000000000';
  for (const month of scenario.months) if (month.month < 7) {
    Object.assign(month, { headcount: 100, manMonths: 100, deltaManMonths: 0, costWon: '500000000', deltaCostWon: '0', operatingProfitImpactWon: '0' });
  }
  for (const month of result.profitComparison.scenarios[0].months) if (month.month < 7) {
    Object.assign(month, { adjustedOperatingProfitWon: month.baselineOperatingProfitWon, adjustedGapWon: month.baselineGapWon, operatingProfitImpactWon: '0' });
  }
  const html = workforceMarkup({ result });
  assert.ok(html.includes('>1,800 M/M<'));
  assert.ok(html.includes('>+600 M/M<'));
  assert.match(html, /data-profit-cell="deltaManMonths:6">0 M\/M/);
  assert.match(html, /data-profit-cell="deltaManMonths:7">\+100 M\/M/);
  assert.match(html, /data-profit-cell="adjustedOperatingProfitWon:7"><span class="workforce-profit-missing">—/);
});
