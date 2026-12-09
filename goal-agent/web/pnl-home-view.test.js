import test from 'node:test';
import assert from 'node:assert/strict';
import { pnlHomeMarkup } from './pnl-home-view.js';

/**
 * 월·조직·계획·수락 상태를 독립적으로 바꿀 수 있는 합성 응답을 만든다.
 * Args: 없음. Returns: 동일 월의 전사·조직·월별 자료를 가진 렌더러 인자.
 * Raises: 없음. Side Effects: 메모리에 합성 객체만 만들며 실제 자료·파일을 사용하지 않는다.
 */
function fixture() {
  const basis = { id: '33', year: 2026, month: 3, label: '3월 확정본' };
  const monthly = {
    status: 'AVAILABLE', total: { op: '0', vsPlanAmount: '-550000000' }, rankingStatus: 'COMPLETE',
    planSource: { status: 'AVAILABLE', label: '승인 연간 계획의 월별 금액', year: 2026, fromMonth: 3, toMonth: 3 },
    explanationScope: { status: 'AVAILABLE', acceptedCount: 3, reviewingCount: 1 },
    organizations: [
      { organization: { id: '9', name: '조직 B' }, rank: 2, actualWon: '9007199254740993123.12', planWon: '9007199254740993124.12', gapWon: '-1', acceptedCount: 0, explanationStatus: 'NONE_IN_THRESHOLD_SCOPE', explanationCases: [] },
      { organization: { id: '7', name: '조직 A' }, rank: 1, actualWon: '900000000', planWon: '1100000000', gapWon: '-200000000', acceptedCount: 3, explanationStatus: 'AVAILABLE', explanationCases: [
        { explanationId: '91', status: 'ACCEPTED', item: '용역비', gapWon: '-20000000', reason: '추가 용역 투입으로 비용 증가', year: 2026, month: 3, comparison: 'ACTUAL_VS_PLAN' }
      ] },
      { organization: { id: '8', name: '조직 C' }, rank: 3, actualWon: null, planWon: null, gapWon: null, acceptedCount: null, explanationStatus: 'UNAVAILABLE', explanationCases: [] }
    ]
  };
  return { basis, status: 'ready', snapshot: { basis: { ...basis }, monthly, annual: { status: 'AVAILABLE', profitWon: '88888888888' } }, timelineStatus: 'ready',
    timeline: { basis: { ...basis }, period: 'MONTHLY_SERIES', unit: 'KRW', policy: 'LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS', months: [
      { month: 1, status: 'NO_CONFIRMED_MASTER' }, { month: 2, status: 'NO_CONFIRMED_MASTER' },
      { month: 3, status: 'AVAILABLE', basis: { ...basis }, monthly, company: { actualWon: '0', planWon: '550000000', gapWon: '-550000000' } }
    ] } };
}

test('기본 홈은 실제 조직과 업무 관계만 보여 주고 차트·상세는 선택까지 만들지 않는다', () => {
  const html = pnlHomeMarkup(fixture());
  for (const relation of ['company', 'organizations', 'gap', 'explanations', 'workforce', 'workflow']) assert.match(html, new RegExp(`data-pnl-relation="${relation}"`));
  for (const label of ['조직별 구성', '계획과 비교', '수락 소명', '인력 가정', '소명 · 재제출 요청']) assert.ok(html.includes(label));
  assert.match(html, /data-pnl-expanded="false"/);
  assert.doesNotMatch(html, /pnl-home-heading|P&L WORKSPACE|pnl-scene-caption|pnl-home-basis|<h2>전사 손익<\/h2>/);
  assert.match(html, /class="pnl-map-basis"[^>]*><time datetime="2026-03">2026년 3월<\/time><span title="3월 확정본">3월 확정본<\/span>/);
  assert.match(html, /title="0원"/);
  assert.match(html, /pnl-core-gap" data-tone="negative">계획 대비 <span[^>]*data-pnl-amount="-550000000"/);
  assert.match(html, /pnl-node-status" data-tone="negative" title="가장 큰 계획 미달 · 조직 A · -200,000,000원"/);
  assert.match(html, /data-pnl-organization="7"/);
  assert.doesNotMatch(html, /data-timeline-mode=|data-pnl-detail=|추가 용역 투입|88,888,888,888|timeline-org-table|pnl-home-table|pnlWorkflowSlot/);
});

/**
 * 기존 화면의 왼쪽 조직 허브와 개별 조직선이 PR 배치를 유지하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('기존 관계도는 조직 허브와 개별 조직을 PR 배치의 좌표로 연결한다', function classicOrganizationMap() {
  const data = fixture();
  const html = pnlHomeMarkup({ ...data, relation: 'organizations', organizationId: '9' });
  assert.match(html, /class="pnl-relation-map pnl-pr-scene"/);
  assert.match(html, /viewBox="0 0 1000 640"/);
  assert.match(html, /data-pnl-edge="organizations" d="M550 314L230 301"/);
  assert.match(html, /data-pnl-edge="gap" d="M550 314L740 128"/);
  assert.match(html, /data-pnl-edge="explanations" d="M550 314L850 365"/);
  assert.match(html, /data-pnl-edge="workforce" d="M550 314L650 538"/);
  assert.match(html, /data-pnl-edge="workflow" d="M550 314L460 64"/);
  assert.equal((html.match(/data-pnl-edge="organization"/g) || []).length, data.snapshot.monthly.organizations.length);
  assert.match(html, /pnl-organization-edge is-selected" data-pnl-edge="organization" d="M230 301L171\.86 493\.25"/);
  assert.match(html, /data-pnl-organization="9"[^>]*style="--node-x:17\.19%;--node-y:77\.07%"/);
  assert.match(html, /class="pnl-relation-branch is-organizations"><span class="pnl-edge-label">조직별 구성<\/span>/);
  assert.match(html, /<\/div><\/div>\s*<div class="pnl-organization-nodes"/);
  assert.doesNotMatch(html, /pnl-organization-bank|pnl-landing-hero/);
});

/**
 * 새 홈에서 지도와 월별 보고서에 진입하고 검증된 원본을 볼 수 있는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('새 시작 화면은 정확한 전사 금액과 관계도·월별 손익 진입을 연결한다', function landingNavigation() {
  const data = fixture();
  data.snapshot.monthly.total.op = '9007199254740993123.12';
  const html = pnlHomeMarkup({ ...data, landing: true });
  assert.match(html, /data-pnl-landing="true"/);
  assert.match(html, /class="pnl-landing-hero" aria-labelledby="pnlLandingTitle" data-pnl-scene="spatial"/);
  assert.match(html, /id="pnlLandingTitle" tabindex="-1"/);
  assert.match(html, /class="pnl-landing-kicker"[^>]*><span>P&amp;L Agent<\/span><time datetime="2026-03">2026년 3월/);
  assert.match(html, /href="#pnlOntology">손익 지도 보기/);
  assert.match(html, /class="pnl-landing-secondary" data-pnl-relation="company">월별 손익/);
  assert.match(html, /id="pnlOntology" aria-labelledby="pnlOntologyTitle" tabindex="-1"[\s\S]*?class="pnl-relation-map"/);
  assert.match(html, /class="pnl-organization-bank"/);
  assert.match(html, /data-pnl-edge="organizations" d="M490 300H248"/);
  assert.doesNotMatch(html, /pnl-pr-scene|data-pnl-edge="organization"/);
  assert.match(html, /pnl-landing-artwork" aria-hidden="true"/);
  assert.match(html, /title="9,007,199,254,740,993,123\.12원" data-pnl-amount="9007199254740993123\.12">90,071,992,547\.4099312312<small class="pnl-landing-unit">억원/);
  assert.match(html, /pnl-landing-gap" data-tone="negative"[\s\S]*?title="-550,000,000원" data-pnl-amount="-550000000">-5\.5</);
  assert.doesNotMatch(html, /data-pnl-detail=|data-timeline-mode=|추가 용역 투입|88,888,888,888/);
  assert.doesNotMatch(pnlHomeMarkup(data), /pnl-landing-hero|id="pnlOntology"/);
  assert.doesNotMatch(pnlHomeMarkup({ ...data, landing: true, expanded: true }), /pnl-landing-hero|id="pnlOntology"/);
});

/**
 * 계획 기간과 기준본이 맞는지 확인하고 소실된 금액·연결 상태를 표시하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('새 시작 화면은 계획 범위와 결측을 구분하고 계정 연결을 제공한다', function landingAvailability() {
  const data = fixture();
  data.snapshot.monthly.planSource.status = 'PARTIAL';
  let html = pnlHomeMarkup({ ...data, landing: true, busy: true });
  assert.match(html, /pnl-landing-gap-scope">일부 조직 계획 기준/);
  assert.match(html, /class="pnl-landing-secondary" data-pnl-relation="company" disabled/);
  assert.match(html, /pnl-landing-value"[\s\S]*?title="0원" data-pnl-amount="0">0<small/);

  data.snapshot.monthly.planSource.toMonth = 12;
  html = pnlHomeMarkup({ ...data, landing: true });
  assert.doesNotMatch(html, /pnl-landing-gap/);

  data.snapshot.basis.id = '34';
  html = pnlHomeMarkup({ ...data, landing: true });
  assert.match(html, /data-landing-status="missing"/);
  assert.doesNotMatch(html, /data-pnl-amount=|pnl-landing-secondary|조직 A/);

  html = pnlHomeMarkup({ ...data, landing: true, status: 'signed-out' });
  const hero = html.slice(0, html.indexOf('id="pnlOntology"'));
  assert.match(hero, /data-landing-status="signed-out"/);
  assert.match(hero, /pnl-landing-primary" data-dashboard-connect>계정 연결/);
  assert.doesNotMatch(hero, /<time|data-pnl-amount=|pnl-landing-secondary/);
  assert.equal((html.match(/data-dashboard-connect/g) || []).length, 1);
});

/**
 * 관계도에 실제 계획 차이·수락 상태와 선택 문맥을 표시하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('관계도 조직은 계획 상태와 소명 범위를 따로 표시하고 미확인을 영으로 만들지 않는다', function graphBusinessStatus() {
  const data = fixture();
  let html = pnlHomeMarkup({ ...data, organizationId: '7', relation: 'gap' });
  assert.match(html, /data-pnl-selected-organization="7"/);
  assert.match(html, /data-pnl-organization="7" data-pnl-plan-state="negative" aria-pressed="true" aria-label="조직 A · 계획 미달 · 수락 3건"/);
  assert.match(html, /조직 B · 계획 미달 · 범위 내 소명 없음/);
  assert.match(html, /조직 C · 계획 미확인 · 소명 미확인/);
  data.snapshot.monthly.planSource.fromMonth = 1;
  data.snapshot.monthly.explanationScope.status = 'UNAVAILABLE';
  html = pnlHomeMarkup(data);
  assert.match(html, /조직 A · 계획 미확인 · 소명 미확인/);
  assert.doesNotMatch(html, /aria-label="조직 A · 계획 미달|pnl-core-gap|pnl-node-status/);
  data.snapshot.monthly.planSource.fromMonth = 3;
  data.snapshot.monthly.rankingStatus = 'PARTIAL';
  html = pnlHomeMarkup(data);
  assert.match(html, /pnl-core-gap" data-tone="negative"/);
  assert.doesNotMatch(html, /pnl-node-status/);
});

/**
 * 검토 버튼과 소명 범위가 현재 조직·월에 고정되고 자동 전송을 만들지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('조직 판단은 같은 비교 소명 또는 요청 검토로 연결하고 전체 원인을 확정하지 않는다', function scopedDecision() {
  const data = fixture();
  let html = pnlHomeMarkup({ ...data, expanded: true, relation: 'gap', organizationId: '7' });
  assert.match(html, /data-pnl-answer-action="explanations" data-pnl-answer-basis="33" data-pnl-answer-year="2026" data-pnl-answer-month="3" data-pnl-answer-organization="7"/);
  assert.match(html, /계획 제출본 연결 미확인/);
  assert.match(html, /전체 원인·설명 비율은 확인되지 않았습니다/);
  assert.doesNotMatch(html, /data-workflow-execute|100% 설명/);
  data.snapshot.monthly.organizations[1].explanationCases[0].month = 2;
  html = pnlHomeMarkup({ ...data, expanded: true, relation: 'gap', organizationId: '7' });
  assert.match(html, /data-pnl-answer-action="workflow"/);
  assert.match(html, /소명 요청 검토/);
});

test('전사 노드 선택 후에만 같은 기준의 월별 계획·실적 차트와 복귀 동작을 표시한다', () => {
  const html = pnlHomeMarkup({ ...fixture(), expanded: true });
  assert.match(html, /data-pnl-expanded="true"/);
  assert.match(html, /data-pnl-detail="company"/);
  assert.match(html, /data-timeline-mode="company"/);
  assert.match(html, /전사 월별 영업이익/);
  assert.match(html, /class="timeline-bar is-plan"/);
  assert.match(html, /class="timeline-bar is-actual"/);
  const summary = html.match(/class="timeline-month-summary"([\s\S]*?)<\/dl>/)[1];
  assert.match(summary, /3월 전사 영업이익 비교/);
  assert.match(summary, /title="0원">0<small/);
  assert.match(summary, /title="-550,000,000원">-5\.5<small/);
  assert.ok(html.indexOf('timeline-month-summary') < html.indexOf('timeline-chart-scroll'));
  assert.ok(html.indexOf('timeline-chart-scroll') < html.indexOf('timeline-table-scroll'));
  assert.match(html, /조회 기준·출처/);
  assert.match(html, /data-pnl-overview/);
  assert.doesNotMatch(html, /추가 용역 투입|88,888,888,888|timeline-org-table/);
});

test('공간 장식은 접근성 탐색에서 제외하고 실제 관계 버튼과 선택 상태를 유지한다', () => {
  for (const relation of ['company', 'organizations', 'gap', 'explanations', 'workforce', 'workflow']) {
    const html = pnlHomeMarkup({ ...fixture(), expanded: true, relation });
    const scene = html.match(/<section class="pnl-relation-map pnl-pr-scene"([\s\S]*?)<\/section>/)[1];
    assert.ok(scene.includes(`data-pnl-active="${relation}"`));
    assert.match(scene, /class="pnl-relation-lines"[^>]*aria-hidden="true"/);
    const buttons = scene.match(/<button[^>]*data-pnl-relation="[^"]+"[^>]*>/g);
    assert.equal(buttons.length, 6);
    assert.equal(buttons.filter(button => button.includes('aria-pressed="true"')).length, 1);
    assert.ok(buttons.find(button => button.includes(`data-pnl-relation="${relation}"`)).includes('aria-pressed="true"'));
    assert.match(scene, /title="0원" data-pnl-amount="0"/);
    assert.match(scene, /class="is-assumption" data-pnl-edge="workforce"/);
    assert.doesNotMatch(scene, /<canvas|<iframe|tabindex=/);
  }
});

test('조직 표는 서버 순서를 유지하고 0·결측·소수 원 금액을 구분한다', () => {
  const data = fixture();
  data.snapshot.monthly.organizations[1].actualWon = '0';
  const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'organizations', organizationId: '7' });
  const table = html.match(/<table class="pnl-home-table">([\s\S]*?)<\/table>/)[1];
  assert.ok(table.indexOf('조직 B') < table.indexOf('조직 A'));
  assert.match(table, /title="9,007,199,254,740,993,123\.12원"/);
  assert.match(table, /title="0원" aria-label="0원" data-pnl-amount="0">0\.00/);
  assert.match(table, /data-pnl-organization="7" aria-pressed="true"/);
  assert.match(table, /<td>0건<\/td>/);
  assert.match(table, /<td>미확인<\/td>/);
  assert.match(table, /pnl-home-missing">—/);
  assert.match(html, /승인 연간 계획의 월별 금액 · 2026년 3월/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test('가장 큰 미달은 서버 rank 1과 제공된 차액을 사용한다', () => {
  const data = fixture();
  data.snapshot.monthly.organizations[0].gapWon = '-999999999';
  const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'gap' });
  const panel = html.match(/data-pnl-detail="gap"([\s\S]*?)<\/section>/)[1];
  assert.match(panel, /가장 큰 계획 미달/);
  assert.match(panel, /조직 A/);
  assert.match(panel, /title="-200,000,000원"/);
  assert.doesNotMatch(panel, /조직 B|-999,999,999/);
  data.snapshot.monthly.rankingStatus = 'PARTIAL';
  assert.match(pnlHomeMarkup({ ...data, expanded: true, relation: 'gap' }), /비교 가능한 조직 중 가장 큰 미달/);
  data.snapshot.monthly.organizations[1].rank = null;
  assert.doesNotMatch(pnlHomeMarkup({ ...data, expanded: true, relation: 'gap' }), /가장 큰 계획 미달|가장 큰 미달/);
});

test('차이와 조직 상세는 같은 조직의 수락 사유를 비교 표 앞에 펼친다', () => {
  const data = fixture();
  const source = data.snapshot.monthly.organizations[1].explanationCases[0];
  data.snapshot.monthly.organizations[0].explanationStatus = 'AVAILABLE';
  data.snapshot.monthly.organizations[0].explanationCases = [{ ...source, explanationId: '92', reason: '다른 조직 사유' }];
  data.snapshot.monthly.organizations[1].explanationCases.push(
    { ...source, explanationId: '93', reason: '다른 월 사유', month: 2 },
    { ...source, explanationId: '94', reason: '검토 중 사유', status: 'REVIEWING' }
  );
  for (const relation of ['gap', 'organizations']) {
    const html = pnlHomeMarkup({ ...data, expanded: true, relation, organizationId: '7' });
    const linked = html.match(/data-pnl-linked-explanations="7"([\s\S]*?)<\/section>/)[1];
    assert.ok(html.indexOf('data-pnl-linked-explanations="7"') < html.indexOf('class="pnl-home-table"'));
    assert.match(linked, /추가 용역 투입으로 비용 증가/);
    assert.match(linked, /data-dashboard-organization="7" data-dashboard-case="91"/);
    assert.doesNotMatch(linked, /다른 조직 사유|다른 월 사유|검토 중 사유/);
  }
  const worst = pnlHomeMarkup({ ...data, expanded: true, relation: 'gap' });
  const table = worst.match(/<table class="pnl-home-table">([\s\S]*?)<\/table>/)[1];
  assert.match(table, /조직 A/);
  assert.doesNotMatch(table, /조직 B|조직 C/);
  assert.match(worst, /data-pnl-linked-explanations="7"/);
});

/**
 * 서버가 제공한 전체 수락 원문이 건수·길이 제한 없이 같은 비교의 CTA로 이어지는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리의 합성 응답만 사용한다.
 */
test('수락 사유는 네 번째 이후도 줄바꿈과 긴 원문 전체를 기본 펼침으로 표시한다', function fullAcceptedReasons() {
  const data = fixture(), row = data.snapshot.monthly.organizations[1], source = row.explanationCases[0];
  const reason = `${'장기 계약의 정산 배경을 확인했습니다. '.repeat(20)}\n다음 달 반영 시점은 별도 확인이 필요합니다.`;
  row.explanationCases = Array.from({ length: 5 }, (_, index) => ({ ...source,
    explanationId: String(91 + index), item: `검증 항목 ${index + 1}`, reason: `${reason}\n원문 끝 ${index + 1}`, reasonTruncated: false }));
  row.acceptedCount = 5; row.returnedAcceptedCount = 5; row.caseCoverage = 'COMPLETE';
  for (const relation of ['organizations', 'gap', 'explanations']) {
    const html = pnlHomeMarkup({ ...data, expanded: true, relation, organizationId: '7' });
    assert.equal((html.match(/class="pnl-home-case"/g) || []).length, 5);
    for (let index = 1; index <= 5; index++) assert.ok(html.includes(`${reason}\n원문 끝 ${index}`));
    assert.match(html, /조직 A · 2026년 3월/);
    assert.match(html, /<dt>비교 분류<\/dt><dd>계획 대비 항목<\/dd>/);
    assert.match(html, /<dt>항목 차액<\/dt>/);
    assert.match(html, /data-pnl-amount="-20000000"/);
    assert.match(html, /data-dashboard-case="95" data-dashboard-basis="33" data-dashboard-year="2026" data-dashboard-month="3" data-dashboard-comparison="ACTUAL_VS_PLAN"/);
    assert.match(html, />상세 /);
    assert.doesNotMatch(html, /미리보기 일부|일부 소명 연결은 추가|이전 조회의 일부 원문|<details/);
  }
});

/**
 * 소명 원문 반환 범위가 불완전할 때 원천 건수와 표시 건수를 섞지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 응답만 수정한다.
 */
test('부분 연결은 원천 수락 수와 표시 원문 수를 구분하고 이전 축약 응답을 명시한다', function acceptedCoverage() {
  const data = fixture(), row = data.snapshot.monthly.organizations[1];
  row.returnedAcceptedCount = 1; row.caseCoverage = 'PARTIAL'; row.explanationCases[0].reasonTruncated = true;
  const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'organizations', organizationId: '7' });
  const linked = html.slice(html.indexOf('data-pnl-linked-explanations="7"'));
  assert.match(linked, /근거 <strong>3건<\/strong>/);
  assert.match(linked, /표시 원문 <strong>1건<\/strong>/);
  assert.match(linked, /확인된 수락 원문을 모두 표시했습니다/);
  assert.match(linked, /일부 소명 연결은 추가 확인/);
  assert.match(linked, /이전 조회의 일부 원문 · 상세에서 전체 확인/);
  assert.doesNotMatch(linked, /수락 소명 없음|100%|더 보기/);
});

/**
 * 소명 연결이 조회 불가로 바뀐 뒤 남은 원문을 노출하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('원문 연결 조회 불가는 원문 잔상과 수락 없음 상태를 노출하지 않는다', function unavailableAcceptedCoverage() {
  for (const level of ['organization', 'scope']) {
    const data = fixture();
    if (level === 'organization') data.snapshot.monthly.organizations[1].caseCoverage = 'UNAVAILABLE';
    else data.snapshot.monthly.explanationScope.caseCoverage = 'UNAVAILABLE';
    for (const relation of ['organizations', 'gap', 'explanations']) {
      const html = pnlHomeMarkup({ ...data, expanded: true, relation, organizationId: '7' });
      assert.match(html, /소명 조회 불가/);
      assert.doesNotMatch(html, /추가 용역 투입으로 비용 증가|data-dashboard-case="91"|수락 소명 없음/);
    }
  }
  const data = fixture();
  data.snapshot.monthly.organizations[1].acceptedCount = null;
  data.snapshot.monthly.organizations[1].explanationCases = [];
  const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'organizations', organizationId: '7' });
  assert.match(html, /수락 원문 연결 미확인/);
  assert.doesNotMatch(html, /수락 소명 없음|수락 건수는 확인/);
});

test('연결 소명의 없음과 조회 미확인은 비교 상세에서도 구분한다', () => {
  const data = fixture();
  const none = pnlHomeMarkup({ ...data, expanded: true, relation: 'gap', organizationId: '9' });
  assert.match(none, /이 비교 건에 연결된 수락 소명이 없습니다/);
  const unavailable = pnlHomeMarkup({ ...data, expanded: true, relation: 'organizations', organizationId: '8' });
  assert.match(unavailable, /이 조직의 수락 소명을 조회하지 못했습니다/);
  assert.doesNotMatch(unavailable, /이 비교 건에 연결된 수락 소명이 없습니다|추가 용역 투입/);
});

test('관계 전환 후에도 명시적으로 선택한 조직의 차이와 수락 소명만 표시한다', () => {
  const data = fixture();
  const gap = pnlHomeMarkup({ ...data, expanded: true, relation: 'gap', organizationId: '9' });
  assert.match(gap, /<h4>조직 B<\/h4>/);
  assert.match(gap, /title="-1원"/);
  assert.doesNotMatch(gap, /가장 큰 계획 미달/);
  const source = data.snapshot.monthly.organizations[1].explanationCases[0];
  data.snapshot.monthly.organizations[1].explanationCases.push(
    { ...source, explanationId: '92', month: 2, reason: '다른 월' },
    { ...source, explanationId: '93', year: 2025, reason: '다른 연도' },
    { ...source, explanationId: '94', comparison: 'FORECAST_VS_PLAN', reason: '다른 비교' },
    { ...source, explanationId: '95', status: 'REVIEWING', reason: '검토중 원문' }
  );
  const explanations = pnlHomeMarkup({ ...data, expanded: true, relation: 'explanations', organizationId: '7' });
  assert.match(explanations, /data-dashboard-topic="explanation-case" data-dashboard-organization="7" data-dashboard-case="91"/);
  assert.match(explanations, /추가 용역 투입으로 비용 증가/);
  assert.match(explanations, /수락 3건/);
  assert.doesNotMatch(explanations, /다른 월|다른 연도|다른 비교|검토중 원문|data-dashboard-case="9[2-5]"/);
  const noCases = pnlHomeMarkup({ ...data, expanded: true, relation: 'explanations', organizationId: '9' });
  assert.match(noCases, /조회 범위에 수락된 소명이 없습니다/);
  assert.doesNotMatch(noCases, /추가 용역 투입/);
});

/**
 * 선택한 조직의 결측 차이를 전사 숫자로 표시하지 않는지 검증한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('조직 차이가 미제공이면 전사 차이를 선택 조직의 금액으로 표시하지 않는다', function organizationGapMissing() {
  const html = pnlHomeMarkup({ ...fixture(), expanded: true, relation: 'gap', organizationId: '8' });
  const focus = html.match(/class="pnl-gap-focus"([\s\S]*?)class="pnl-linked-explanations"/)[1];
  assert.match(focus, /data-tone="missing"/);
  assert.match(focus, /<h4>조직 C<\/h4>/);
  assert.match(focus, /차이 미제공/);
  assert.doesNotMatch(focus, /-550000000|data-pnl-amount=/);
});

test('부분 조회와 조회 실패는 수락 소명 없음과 구분한다', () => {
  const data = fixture();
  assert.match(pnlHomeMarkup({ ...data, expanded: true, relation: 'explanations' }), /일부 조직의 수락 소명을 확인하지 못했습니다/);
  const unavailable = pnlHomeMarkup({ ...data, expanded: true, relation: 'explanations', organizationId: '8' });
  assert.match(unavailable, /근거 <strong>미확인/);
  assert.match(unavailable, /수락 소명을 조회하지 못했습니다/);
  assert.doesNotMatch(unavailable, /수락된 소명이 없습니다/);
  data.snapshot.monthly.explanationScope.status = 'UNAVAILABLE';
  const failed = pnlHomeMarkup({ ...data, expanded: true, relation: 'explanations', organizationId: '7' });
  assert.match(failed, /수락 소명을 조회하지 못했습니다/);
  assert.doesNotMatch(failed, /추가 용역 투입/);
});

test('확정본 ID·연도·월이 바뀌면 이전 조직과 수락 원문을 연결하지 않는다', () => {
  for (const mutation of [{ id: '34' }, { year: 2025 }, { month: 2 }]) {
    const data = fixture();
    Object.assign(data.snapshot.basis, mutation);
    for (const relation of ['organizations', 'gap', 'explanations']) {
      const html = pnlHomeMarkup({ ...data, expanded: true, relation, organizationId: '7' });
      assert.match(html, /선택한 조직이 현재 기준에 없습니다/);
      assert.match(html, /pnl-map-basis[^>]*><time datetime="2026-03">2026년 3월<\/time>/);
      assert.doesNotMatch(html, /조직 A|추가 용역 투입|data-pnl-organization="7"|data-dashboard-case="91"|pnl-core-gap/);
    }
  }
});

test('다른 기간 승인 계획은 금액·차이·최악 조직으로 재사용하지 않는다', () => {
  for (const mutation of [{ year: 2025 }, { fromMonth: 1 }, { toMonth: 12 }, { status: 'UNAVAILABLE' }]) {
    const data = fixture();
    Object.assign(data.snapshot.monthly.planSource, mutation);
    const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'organizations' });
    const table = html.match(/<table class="pnl-home-table">([\s\S]*?)<\/table>/)[1];
    assert.match(table, /title="900,000,000원"/);
    assert.doesNotMatch(table, /title="1,100,000,000원"|title="-200,000,000원"/);
    assert.doesNotMatch(pnlHomeMarkup({ ...data, expanded: true, relation: 'gap' }), /가장 큰 계획 미달/);
  }
});

test('조직 ID 중복과 존재하지 않는 선택은 다른 조직으로 바꾸지 않는다', () => {
  const data = fixture();
  data.snapshot.monthly.organizations[1].organization.id = '9';
  const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'organizations', organizationId: '7' });
  assert.match(html, /조직 미확인/);
  assert.match(html, /선택한 조직이 현재 기준에 없습니다/);
  assert.doesNotMatch(html, /data-pnl-organization=|조직 A|조직 B|0개 조직/);
});

test('인력 가정은 점선 연결과 기존 진입만 제공하고 계산값을 만들지 않는다', () => {
  const html = pnlHomeMarkup({ ...fixture(), expanded: true, relation: 'workforce', organizationId: '7' });
  assert.match(html, /class="is-assumption"/);
  assert.match(html, /목업 · 직접 입력/);
  assert.match(html, /data-pnl-ask="workforce"/);
  assert.match(html, /data-pnl-open="workforce"/);
  assert.match(html, /조직 A 영업이익/);
  assert.doesNotMatch(html, /추천 채용|최적|data-workforce-waterfall|원인으로 확인/);
  assert.match(html, /data-pnl-detail="workforce"/);
  assert.doesNotMatch(html, /pnl-home-chart|data-timeline-mode=/);
});

test('잠금 상태에서 관계·선택·질문·소명·기존 상세 버튼을 누를 수 없다', () => {
  for (const relation of ['company', 'organizations', 'gap', 'explanations', 'workforce', 'workflow']) {
    const html = pnlHomeMarkup({ ...fixture(), expanded: true, relation, busy: true });
    const buttons = html.match(/<button[^>]*(?:data-pnl-|data-dashboard-topic)[^>]*>/g);
    assert.ok(buttons.length > 5);
    assert.ok(buttons.every(button => button.includes(' disabled')), relation);
  }
});

test('기준·조직·소명·오류 문자열을 HTML로 실행하지 않는다', () => {
  const data = fixture();
  data.basis.label = '<img src=x onerror="alert(1)">';
  data.snapshot.monthly.organizations[1].organization.name = '<script>조직</script>';
  data.snapshot.monthly.organizations[1].explanationCases[0].reason = '<img src=x onerror="alert(2)">';
  data.snapshot.monthly.organizations[1].explanationCases[0].item = '<svg onload="alert(3)">';
  const html = pnlHomeMarkup({ ...data, expanded: true, relation: 'explanations' });
  assert.match(html, /title="&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;"/);
  assert.match(html, /&lt;script&gt;조직&lt;\/script&gt;/);
  assert.match(html, /&lt;svg onload=&quot;alert\(3\)&quot;&gt;/);
  assert.doesNotMatch(html, /<script>|<img|<svg onload/);
  const error = pnlHomeMarkup({ ...data, expanded: true, status: 'error', message: '<실패>', timelineStatus: 'error' });
  assert.match(error, /&lt;실패&gt;/);
  assert.doesNotMatch(error, /<실패>|추가 용역 투입/);
  assert.doesNotThrow(() => pnlHomeMarkup());
  const malformed = pnlHomeMarkup({ basis: { id: undefined, year: undefined, month: '<img>' }, relation: 'gap' });
  assert.doesNotMatch(malformed, /<img>/);
});

test('권한·로딩·오류 상태는 남아 있는 스냅샷을 관계 수치로 노출하지 않는다', () => {
  for (const status of ['signed-out', 'loading', 'error', 'no-basis']) {
    const html = pnlHomeMarkup({ ...fixture(), expanded: true, status, timelineStatus: status, relation: 'organizations' });
    assert.doesNotMatch(html, /data-pnl-amount=|조직 A|조직 B|추가 용역 투입/);
    assert.match(html, /role="status"/);
    const map = html.match(/<section class="pnl-relation-map pnl-pr-scene"([\s\S]*?)<\/section>/)[1];
    assert.ok(map.match(/<button[^>]*>/g).every(button => button.includes(' disabled')));
  }
});


test('업무 요청은 선택 조직 범위를 유지하고 유효한 상세에서만 요청 슬롯을 만든다', () => {
  const html = pnlHomeMarkup({ ...fixture(), expanded: true, relation: 'workflow', organizationId: '7' });
  assert.match(html, /data-pnl-detail="workflow"/);
  assert.match(html, /3월 · 조직 A/);
  assert.match(html, /<div id="pnlWorkflowSlot"><\/div>/);
  assert.match(html, /data-pnl-overview/);
  assert.doesNotMatch(html, /data-timeline-mode=|요청 완료|발송 완료/);
  const stale = pnlHomeMarkup({ ...fixture(), expanded: true, relation: 'workflow', organizationId: '999' });
  assert.match(stale, /선택한 조직이 현재 기준에 없습니다/);
  assert.doesNotMatch(stale, /pnlWorkflowSlot/);
  const closed = pnlHomeMarkup({ ...fixture(), relation: 'workflow', organizationId: '7' });
  assert.doesNotMatch(closed, /data-pnl-detail=|pnlWorkflowSlot/);
});

test('조직과 소명 상세에서 같은 선택 범위의 업무 요청으로 이어진다', () => {
  for (const relation of ['organizations', 'explanations']) {
    const html = pnlHomeMarkup({ ...fixture(), expanded: true, relation, organizationId: '7' });
    const detail = html.slice(html.indexOf('id="pnlRelationDetail"'));
    assert.match(detail, /data-pnl-relation="workflow">업무 요청/);
  }
});

test('조직 관계도는 서버의 모든 유효한 조직을 순서대로 표시한다', () => {
  const data = fixture();
  data.snapshot.monthly.organizations = Array.from({ length: 20 }, (_, index) => ({
    ...data.snapshot.monthly.organizations[0], organization: { id: String(index + 1), name: `조직 ${index + 1}` }
  }));
  const html = pnlHomeMarkup(data);
  const buttons = [...html.matchAll(/data-pnl-organization="(\d+)"/g)].map(match => match[1]);
  assert.deepEqual(buttons, Array.from({ length: 20 }, (_, index) => String(index + 1)));
  assert.match(html, /class="pnl-organization-nodes" role="group"/);
  assert.doesNotMatch(html, /NaN|Infinity|data-pnl-detail=/);
});


test('경영진은 요청 실행 진입 없이 근거를 조회하고 기획팀 요청 동작은 유지한다', () => {
  for (const relation of ['company', 'organizations', 'gap', 'explanations', 'workflow']) {
    const html = pnlHomeMarkup({ ...fixture(), role: 'EXECUTIVE', expanded: true, relation, organizationId: '8' });
    assert.doesNotMatch(html, /data-pnl-relation="workflow"|data-pnl-edge="workflow"|data-pnl-answer-action="workflow"|id="pnlWorkflowSlot"/);
  }
  assert.match(pnlHomeMarkup({ ...fixture(), role: 'PLANNER' }), /data-pnl-relation="workflow"/);
});
