import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyTimelineMarkup } from './monthly-timeline.js';

/**
 * 서로 다른 월·조직·소명 상태를 가진 합성 월별 응답을 구성한다.
 * Args: 없음.
 * Returns: 3월 기준과 1·3월 자료, 확정본 없는 2월의 합성 응답.
 * Raises: 없음. Side Effects: 없음. 실제 업무 데이터와 네트워크를 사용하지 않는다.
 */
function fixture() {
  const basis = { id: '33', year: 2026, month: 3, name: 'master03' };
  const months = [1, 3].map(month => ({
    month, status: 'AVAILABLE', basis: { id: `3${month}`, year: 2026, month, name: `master0${month}` },
    company: { actualWon: month === 1 ? '-250000000' : '420000000', planWon: '300000000', gapWon: month === 1 ? '-550000000' : '120000000', revenueWon: '1000000000', costWon: month === 1 ? '1250000000' : null },
    monthly: { planSource: { status: 'AVAILABLE', year: 2026, fromMonth: month, toMonth: month, label: '승인 연간 계획의 해당 월 금액' }, explanationScope: { status: 'AVAILABLE', acceptedCount: month === 1 ? 0 : 2 }, organizations: [
      { organization: { id: '2', name: '사업부 B', code: 'B' }, actualWon: month === 1 ? '0' : '9007199254740993123.12', planWon: null, gapWon: null, acceptedCount: month === 1 ? 0 : 2, explanationStatus: 'AVAILABLE' },
      { organization: { id: '1', name: '사업부 A', code: 'A' }, actualWon: '-50000000', planWon: '250000000', gapWon: '-300000000', acceptedCount: 0, explanationStatus: 'AVAILABLE' }
    ] }
  }));
  months.splice(1, 0, { month: 2, status: 'NO_CONFIRMED_MASTER' });
  return { basis, timeline: { basis: { ...basis }, period: 'MONTHLY_SERIES', unit: 'KRW', policy: 'LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS', months } };
}

test('12개월 숫자 표와 보고형 차트 및 월별 원천을 순서대로 구성한다', () => {
  const html = monthlyTimelineMarkup({ ...fixture(), status: 'ready' });
  const firstTable = html.match(/<table class="timeline-table">([\s\S]*?)<\/table>/)[1];
  const header = firstTable.match(/<thead>([\s\S]*?)<\/thead>/)[1];
  assert.equal((header.match(/scope="col"/g) || []).length, 13);
  assert.match(firstTable, /승인 계획/);
  assert.match(firstTable, /실적 − 계획/);
  assert.match(firstTable, /월별 확정본/);
  assert.match(firstTable, /master01/);
  assert.match(firstTable, /승인 연간 계획의 해당 월 금액/);
  assert.match(firstTable, /title="승인 연간 계획의 해당 월 금액">승인 계획/);
  assert.match(firstTable, /2026년 3월/);
  assert.ok(html.indexOf('전사 월별 영업이익') < html.indexOf('전사 계획 대비 차이'));
  assert.ok(html.indexOf('전사 계획 대비 차이') < html.indexOf('전사 손익 추이'));
  assert.ok(html.indexOf('전사 손익 추이') < html.indexOf('조직별 월간 실적과 소명'));
  assert.doesNotMatch(html, /ROE|현금흐름/);
});

test('음수와 반올림 요약 및 큰 정밀 원 금액을 함께 보존한다', () => {
  const html = monthlyTimelineMarkup({ ...fixture(), status: 'ready', selectedOrganizationId: '2' });
  assert.match(html, /title="9,007,199,254,740,993,123\.12원"/);
  assert.match(html, /약 90,071,992,547억/);
  assert.match(html, /title="-50,000,000원"/);
  assert.match(html, /data-value="9007199254740993123\.12"/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test('0 실적과 0 소명, 금액 결측과 미확인 소명을 구분한다', () => {
  const data = fixture();
  data.timeline.months[2].monthly.explanationScope.status = 'UNAVAILABLE';
  const html = monthlyTimelineMarkup({ ...data, status: 'ready', selectedOrganizationId: '2' });
  const table = html.match(/<table class="timeline-table">([\s\S]*?)<\/table>/)[1];
  assert.match(table, /title="0원">0원/);
  assert.match(table, /<td>0건<\/td>/);
  assert.match(table, /<td>미확인<\/td>/);
  assert.match(table, /timeline-missing">미제공/);
  assert.match(html, /계획 차액이 제공되지 않아 차이 차트를 표시할 수 없습니다/);
});

test('미확정 월과 기준월 이후를 구분하고 선그래프의 결측 사이를 잇지 않는다', () => {
  const data = fixture();
  data.timeline.months.push({ ...data.timeline.months[0], month: 4, basis: { id: 'future', year: 2026, month: 4 }, company: { actualWon: '987654321' } });
  const html = monthlyTimelineMarkup({ ...data, status: 'ready' });
  const revenuePath = html.match(/data-series="revenueWon"><path d="([^"]*)"/)[1];
  assert.equal((revenuePath.match(/M/g) || []).length, 2);
  assert.equal((revenuePath.match(/L/g) || []).length, 0);
  assert.match(html, /확정본 없음/);
  assert.match(html, /기준월 이후/);
  assert.doesNotMatch(html, /987654321|data-timeline-master="future"/);
});

test('선택 조직의 금액만 상단 비교에 사용하고 서버 차액을 다시 계산하지 않는다', () => {
  const data = fixture();
  data.timeline.months[0].monthly.organizations[1].gapWon = '-123456789';
  const html = monthlyTimelineMarkup({ ...data, status: 'ready', selectedOrganizationId: '1' });
  const firstTable = html.match(/<table class="timeline-table">([\s\S]*?)<\/table>/)[1];
  assert.match(html, /사업부 A 월별 영업이익/);
  assert.match(firstTable, /title="-123,456,789원"/);
  assert.doesNotMatch(firstTable, /title="-550,000,000원"/);
  assert.match(html, /<option value="1" selected>/);
  assert.match(html, /전사 손익 추이/);
});

test('조직 표는 서버 등장 순서를 유지하며 월·확정본·조직 ID를 함께 전달한다', () => {
  const html = monthlyTimelineMarkup({ ...fixture(), status: 'ready' });
  const table = html.match(/<table class="timeline-table timeline-org-table">([\s\S]*?)<\/table>/)[1];
  assert.ok(table.indexOf('사업부 B') < table.indexOf('사업부 A'));
  assert.match(table, /data-timeline-master="31" data-timeline-month="1" data-timeline-organization="2"/);
  assert.match(table, /data-timeline-master="33" data-timeline-month="3" data-timeline-organization="1"/);
  assert.doesNotMatch(table, /data-timeline-month="2"/);
  assert.match(table, /수락 소명 0건/);
});

test('응답 기준·기간·정책이 다르면 이전 숫자를 표시하지 않는다', () => {
  for (const mutation of [{ basis: { id: 'other', year: 2026, month: 3 } }, { period: 'YEAR' }, { unit: 'EOK' }, { policy: 'OTHER' }]) {
    const data = fixture();
    Object.assign(data.timeline, mutation);
    const html = monthlyTimelineMarkup({ ...data, status: 'ready' });
    assert.match(html, /data-timeline-status="error"/);
    assert.doesNotMatch(html, /timeline-table|data-value=/);
  }
});

test('인증 전·로딩·오류 화면은 데이터를 표시하지 않고 각각의 상태를 알린다', () => {
  for (const status of ['signed-out', 'no-basis', 'loading', 'error']) {
    const html = monthlyTimelineMarkup({ ...fixture(), status, message: '<연결 상태>' });
    assert.match(html, new RegExp(`data-timeline-status="${status}"`));
    assert.match(html, /&lt;연결 상태&gt;/);
    assert.doesNotMatch(html, /timeline-table|master01/);
  }
});

test('기준본 선택 안내는 오류가 아니며 실패한 조회에만 재시도 버튼을 제공한다', () => {
  const noBasis = monthlyTimelineMarkup({ status: 'no-basis' });
  assert.match(noBasis, /확정 기준본을 선택하세요/);
  assert.match(noBasis, /role="status"/);
  assert.doesNotMatch(noBasis, /불러오지 못했습니다|data-timeline-retry/);
  const error = monthlyTimelineMarkup({ status: 'error' });
  assert.match(error, /role="alert"/);
  assert.match(error, /data-timeline-retry>다시 불러오기/);
});

test('선택 조직이 없는 월은 표와 차트에서 해당 조직으로 이동할 수 없다', () => {
  const data = fixture();
  data.timeline.months[2].monthly.organizations = data.timeline.months[2].monthly.organizations.filter(row => row.organization.id !== '2');
  const html = monthlyTimelineMarkup({ ...data, status: 'ready', selectedOrganizationId: '2' });
  assert.match(html, /data-timeline-master="31" data-timeline-month="1" data-timeline-organization="2"/);
  assert.doesNotMatch(html, /data-timeline-master="33" data-timeline-month="3" data-timeline-organization="2"/);
  assert.match(html, /이 월에는 선택 조직의 자료가 없습니다/);
  assert.match(html, /조직 자료 없음/);
  assert.match(html, /이전 월 최신 확정본 · 기준월 선택 확정본/);
  assert.doesNotMatch(html, /월별 최신 확정본 기준/);
});

test('개별 월의 확정본·계획 기간·기준월 ID가 어긋나면 해당 월만 제외한다', () => {
  const mutations = [
    entry => { entry.basis.year = 2025; },
    entry => { entry.basis.month = 2; },
    entry => { entry.basis.id = 'wrong-anchor'; },
    entry => { entry.monthly.planSource.year = 2025; },
    entry => { entry.monthly.planSource.fromMonth = 1; },
    entry => { entry.monthly.planSource.toMonth = 12; },
    entry => { entry.monthly.planSource = null; }
  ];
  for (const mutate of mutations) {
    const data = fixture();
    mutate(data.timeline.months[2]);
    const html = monthlyTimelineMarkup({ ...data, status: 'ready' });
    assert.match(html, /data-timeline-status="ready"/);
    assert.match(html, /data-timeline-master="31"/);
    assert.doesNotMatch(html, /data-timeline-master="33"|data-value="420000000"|data-value="9007199254740993123\.12"/);
    assert.match(html, /조회 미확인/);
  }
});

test('같은 월이 중복되면 어느 응답도 임의로 선택하지 않는다', () => {
  const data = fixture();
  data.timeline.months.push(structuredClone(data.timeline.months[0]));
  const html = monthlyTimelineMarkup({ ...data, status: 'ready' });
  assert.doesNotMatch(html, /data-timeline-master="31"|data-value="-250000000"/);
  assert.match(html, /data-timeline-master="33"/);
  assert.match(html, /조회 미확인/);
});

test('일부 조직 계획의 전사 계획과 차액에 범위를 표와 차트 모두 표시한다', () => {
  const data = fixture();
  data.timeline.months[0].monthly.planSource.status = 'PARTIAL';
  const html = monthlyTimelineMarkup({ ...data, status: 'ready' });
  assert.match(html, /title="300,000,000원 · 일부 조직 계획 기준"/);
  assert.match(html, /title="-550,000,000원 · 일부 조직 계획 기준"/);
  assert.match(html, />일부 조직 계획<\/span>/);
  assert.match(html, /data-plan-partial="true"><title>1월 계획 300,000,000원 · 일부 조직 계획 기준/);
  assert.match(html, /data-plan-partial="true"><title>1월 차이 -550,000,000원 · 일부 조직 계획 기준/);
  assert.match(html, /전사 전체 계획으로 해석하지 않습니다/);
  assert.doesNotMatch(html, /title="-250,000,000원 · 일부 조직 계획 기준"/);
  const organizationHtml = monthlyTimelineMarkup({ ...data, status: 'ready', selectedOrganizationId: '1' });
  assert.doesNotMatch(organizationHtml, /data-plan-partial="true"/);
  assert.match(organizationHtml, /title="-300,000,000원"/);
});

test('업무 원문과 식별자를 HTML과 속성에서 이스케이프한다', () => {
  const data = fixture();
  data.timeline.months[0].basis.name = '<script>source</script>';
  data.timeline.months[0].monthly.organizations[0].organization = { id: '" onmouseover="bad', name: '<img src=x>' };
  const html = monthlyTimelineMarkup({ ...data, status: 'ready' });
  assert.match(html, /&lt;script&gt;source&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /data-timeline-organization="&quot; onmouseover=&quot;bad"/);
  assert.doesNotMatch(html, /<script>|<img src=x>|" onmouseover="bad/);
});

test('작업 잠금과 선택 월 표시를 적용하면서 연간 앵커 범위는 유지한다', () => {
  const data = fixture();
  const html = monthlyTimelineMarkup({ ...data, status: 'ready', busy: true, activeMasterId: '31' });
  assert.match(html, /id="timelineOrganization" disabled/);
  assert.match(html, /data-timeline-master="31" data-timeline-month="1" aria-current="date" disabled/);
  assert.match(html, /data-timeline-master="33" data-timeline-month="3" disabled/);
  assert.match(html, /1월부터 3월까지/);
  assert.match(html, /월을 선택하면 아래 조직·소명과 오른쪽 대화가 해당 확정본으로 전환됩니다/);
  assert.ok([...html.matchAll(/<button[^>]*>/g)].every(([button]) => button.includes(' disabled')));
});

test('전사 모드에서는 조직 필터와 소명·추이·차이 상세를 생성하지 않는다', () => {
  const html = monthlyTimelineMarkup({ ...fixture(), status: 'ready', mode: 'company', selectedOrganizationId: '2' });
  assert.match(html, /data-timeline-mode="company"/);
  assert.match(html, /전사 월별 영업이익/);
  assert.match(html, /title="-250,000,000원"/);
  assert.match(html, /class="timeline-bar is-plan"/);
  assert.doesNotMatch(html, /id="timelineOrganization"|사업부 B|수락 소명|timeline-org-table|전사 손익 추이|전사 계획 대비 차이/);
  assert.equal((html.match(/<section class="timeline-section"(?:\s|>)/g) || []).length, 1);
  assert.match(html, /<details class="timeline-basis"><summary>조회 기준·출처/);
});

test('조직 모드는 행렬을 먼저 표시하고 선택 조직의 비교만 이어 표시한다', () => {
  const all = monthlyTimelineMarkup({ ...fixture(), status: 'ready', mode: 'organizations' });
  assert.match(all, /timeline-org-table/);
  assert.doesNotMatch(all, /전사 월별 영업이익|전사 손익 추이|timeline-bar is-plan/);
  const selected = monthlyTimelineMarkup({ ...fixture(), status: 'ready', mode: 'organizations', selectedOrganizationId: '1' });
  assert.ok(selected.indexOf('timeline-org-table') < selected.indexOf('사업부 A 월별 영업이익'));
  assert.match(selected, /data-timeline-organization="1"/);
  assert.match(selected, /사업부 A 월별 영업이익/);
  assert.doesNotMatch(selected, /전사 손익 추이|전사 월별 영업이익/);
});
