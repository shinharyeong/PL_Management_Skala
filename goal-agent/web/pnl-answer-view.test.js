import test from 'node:test';
import assert from 'node:assert/strict';
import { exactEok, pnlAnswerMarkup, explanationAnswerMarkup, pnlResponseMarkup } from './pnl-answer-view.js';

/**
 * 실제 응답 구조를 따른 선택 조직 손익 근거를 메모리에 준비한다.
 * Args: 없음. Returns: 원 단위 문자열을 가진 월간 보고 사본.
 * Raises: 없음. Side Effects: 없음. 파일·캐시를 생성하지 않는다.
 */
function fixture() {
  const basis = { id: '35', year: 2026, month: 10, label: 'master_ver10.01' };
  const row = { organization: { id: 'network', name: '네트워크인프라부문' }, rank: 7,
    planWon: '-314021680000', actualWon: '-313426492000', gapWon: '595188000',
    comparisonKey: '35:network:2026-10:ACTUAL_VS_PLAN', explanationStatus: 'NONE_IN_THRESHOLD_SCOPE',
    explanations: [], reviewing: [], acceptedCount: 0 };
  return { basis, period: 'MONTH', unit: 'KRW', comparison: 'ACTUAL_VS_PLAN', organizations: [row],
    selectedOrganizationId: 'network', worstRow: null, rankingStatus: 'COMPLETE',
    total: { op: '155901959000', vsPlanAmount: '1619932000' },
    planSource: { label: '승인 연간 계획의 기준월 PLAN', year: 2026, fromMonth: 10, toMonth: 10,
      system: '경영팀을 부탁해', path: '/api/v1/home/divisions', amountDerivation: 'ACTUAL_MINUS_BACKEND_DIFFERENCE' },
    explanationScope: { planSubmissionVerified: false } };
}

/**
 * 손익 수치 없이 소명 도구만 조회한 두 조직의 수락 원문을 준비한다.
 * Args: 없음. Returns: 기준·수락 원문·항목 차액이 명시된 합성 소명 응답.
 * Raises: 없음. Side Effects: 메모리 객체만 만들며 파일이나 외부 조회는 사용하지 않는다.
 */
function explanationFixture() {
  return { kind: 'EXPLANATION_ANSWER', basis: { id: '35', year: 2026, month: 10 }, status: 'AVAILABLE', planSubmissionVerified: false,
    cards: [{ explanationId: '701', item: '외주비', answer: '계약 검수 시점이 변경됐습니다.\n\n확인한 반영월은 10월입니다.', gapAmount: '100000000',
      organization: { id: '3', name: '개발 조직' }, year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN', evidenceId: 'ev-explanations' },
    { explanationId: '702', item: '자문비', answer: '계획에 없던 자문 계약이 체결됐습니다.', gapAmount: '-50000000',
      organization: { id: '4', name: '지원 조직' }, year: 2026, month: 10, comparison: 'ACTUAL_VS_PLAN', evidenceId: 'ev-explanations' }] };
}

/**
 * 선택 월간 조직과 별도 소명 조회가 같은 수락 원문을 포함하는 비교를 만든다.
 * Args: 없음. Returns: 월간 보고와 소명 보고의 메모리 쌍.
 * Raises: 없음. Side Effects: 합성 응답만 준비하며 원천이나 파일은 변경하지 않는다.
 */
function overlappingResponseFixture() {
  const monthly = fixture(), explanations = explanationFixture(), row = monthly.organizations[0];
  monthly.selectedOrganizationId = explanations.cards[0].organization.id;
  row.organization = { ...explanations.cards[0].organization }; row.explanationStatus = 'AVAILABLE';
  row.explanations = [{ ...explanations.cards[0], comparisonKey: row.comparisonKey, status: 'ACCEPTED' }];
  row.acceptedCount = 1; monthly.explanationScope.status = 'AVAILABLE';
  return { monthly, explanations };
}

/**
 * 전사 월간 조회가 대표 조직과 다른 조직의 원문을 함께 가진 실제 형태를 만든다.
 * Args: 없음. Returns: 조회 범위를 보존한 월간/별도 소명 보고 쌍.
 * Raises: 없음. Side Effects: 메모리의 합성 객체만 생성한다.
 */
function companyMonthlyResponseFixture() {
  const { monthly, explanations } = overlappingResponseFixture(), first = monthly.organizations[0];
  const card = explanations.cards[1], comparisonKey = '35:4:2026-10:ACTUAL_VS_PLAN';
  monthly.evidenceId = 'ev-monthly-all'; monthly.queriedOrganizationId = null;
  monthly.organizations.push({ ...structuredClone(first), organization: { ...card.organization }, comparisonKey,
    explanations: [{ ...card, comparisonKey, status: 'ACCEPTED' }] });
  return { monthly, explanations };
}

/**
 * 전사 월간 도구 하나가 조회한 원문을 대표 조직 선택 뒤에도 모두 표시하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행한다.
 */
test('전사 월간만 인용해도 대표 조직과 다른 조직의 모든 수락 원문을 표시한다', function monthlyAllOrganizations() {
  const { monthly } = companyMonthlyResponseFixture(), template = monthly.organizations[1];
  const first = monthly.organizations[0], organization = { id: '12', name: '최대 미달 조직' }, comparisonKey = '35:12:2026-10:ACTUAL_VS_PLAN';
  Object.assign(first, { organization, comparisonKey, rank: 1, actualWon: '-76446163000', planWon: '-75060346000', gapWon: '-1385817000' });
  first.explanations[0] = { ...first.explanations[0], organization, comparisonKey };
  monthly.selectedOrganizationId = '12'; monthly.worstRow = first;
  for (let index = 0; index < 5; index++) {
    const organization = { id: String(index + 5), name: `추가 조직 ${index}` }, comparisonKey = `35:${organization.id}:2026-10:ACTUAL_VS_PLAN`;
    monthly.organizations.push({ ...structuredClone(template), organization, comparisonKey,
      explanations: [{ ...structuredClone(template.explanations[0]), explanationId: String(index + 703),
        organization, comparisonKey, answer: `다른 조직의 수락 원문 ${index}` }] });
  }
  const before = JSON.stringify(monthly), html = pnlResponseMarkup(monthly, null, '대표 조직 판단과 전사 소명 확인');
  assert.equal((html.match(/<article class="pnl-answer-explanation">/g) || []).length, 7);
  assert.match(html, /계약 검수 시점이 변경됐습니다/);
  assert.match(html, /계획에 없던 자문 계약이 체결됐습니다/);
  assert.match(html, /data-pnl-answer-organization="9" data-pnl-answer-explanation="707"/);
  assert.match(html, /title="-76,446,163,000원"/);
  assert.match(html, /항목 차액과 조직 전체 영업이익 차이는 별도/);
  assert.equal((html.match(/대표 조직 판단과 전사 소명 확인/g) || []).length, 1);
  assert.equal((html.match(/<summary>해석<\/summary>/g) || []).length, 1);
  assert.equal(JSON.stringify(monthly), before);
});

/**
 * 전사 조회를 확인하지 못한 결과에서 다른 조직으로 표시 범위를 넓히지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 범위만 변경한다.
 */
test('조직 한정 조회와 scope 없는 구형 결과는 다른 조직 원문을 펼치지 않는다', function monthlyRestrictedScope() {
  for (const scope of ['3', undefined]) {
    const { monthly } = companyMonthlyResponseFixture(); monthly.queriedOrganizationId = scope;
    const html = pnlResponseMarkup(monthly, null);
    assert.match(html, /계약 검수 시점이 변경됐습니다/);
    assert.doesNotMatch(html, /계획에 없던 자문 계약이 체결됐습니다|data-pnl-answer-explanation="702"/);
  }
  const { monthly } = companyMonthlyResponseFixture(); delete monthly.evidenceId;
  assert.doesNotMatch(pnlResponseMarkup(monthly, null), /계획에 없던 자문 계약이 체결됐습니다/);
});

/**
 * 다른 조직의 월간 원문도 별도 소명 조회와 정확한 중복·충돌 검사를 공유하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 원문만 변경한다.
 */
test('추가 조직 원문도 별도 소명과 한 번만 표시하고 충돌하면 양쪽에서 제외한다', function monthlySupplementIdentity() {
  const { monthly, explanations } = companyMonthlyResponseFixture();
  explanations.message = '일부 소명 원문 추가 확인';
  const combined = pnlResponseMarkup(monthly, explanations, '통합 해석');
  assert.equal((combined.match(/계약 검수 시점이 변경됐습니다/g) || []).length, 1);
  assert.equal((combined.match(/계획에 없던 자문 계약이 체결됐습니다/g) || []).length, 1);
  assert.equal((combined.match(/통합 해석/g) || []).length, 1);
  assert.match(combined, /일부 소명 원문 추가 확인/);
  for (const change of [{ answer: '다른 근거의 충돌 원문' }, { gapAmount: '-50000000.0' }, { organization: { id: '8', name: '잘못된 조직' } }]) {
    const changed = structuredClone(explanations); Object.assign(changed.cards[1], change);
    const html = pnlResponseMarkup(monthly, changed);
    assert.match(html, /같은 소명 ID의 원문·조직·기간·항목·금액이 일치하지 않아/);
    assert.doesNotMatch(html, /계획에 없던 자문 계약이 체결됐습니다|다른 근거의 충돌 원문|data-pnl-answer-explanation="702"/);
    assert.match(html, /계약 검수 시점이 변경됐습니다/);
    assert.match(html, /일부 소명 원문 추가 확인/);
  }
});

/**
 * 전사 조회의 다른 조직이라도 현재 기준과 수락 상태가 일치하는 원문만 표시하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 카드만 변경한다.
 */
test('추가 조직의 다른 기간 비교 및 수락 전 원문은 전사 조회에서도 제외한다', function monthlySupplementValidation() {
  for (const change of [{ year: 2025 }, { month: 9 }, { comparison: 'ESTIMATE_VS_PLAN' }, { status: 'REVIEWING' },
    { verdict: 'REJECTED' }, { organization: { id: '8', name: '다른 조직' } }]) {
    const { monthly } = companyMonthlyResponseFixture(); Object.assign(monthly.organizations[1].explanations[0], change);
    const html = pnlResponseMarkup(monthly, null);
    assert.match(html, /계약 검수 시점이 변경됐습니다/);
    assert.doesNotMatch(html, /계획에 없던 자문 계약이 체결됐습니다|data-pnl-answer-explanation="702"/);
    assert.match(html, /일부 조직의 수락 소명 연결을 확인하지 못했습니다/);
  }
});

/**
 * 전사 조회의 중복 소명을 대표/다른 조직 양쪽에서 제외하고 조회 미확인을 없음과 구분한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 원문만 사용한다.
 */
test('월간 중복 ID와 전사 소명 범위 미확인은 원문 대신 연결 안내를 남긴다', function monthlyAmbiguousScope() {
  const { monthly, explanations } = companyMonthlyResponseFixture();
  monthly.organizations[1].explanations[0].explanationId = '701';
  for (const extra of [null, explanations]) {
    const html = pnlResponseMarkup(monthly, extra);
    assert.doesNotMatch(html, /계약 검수 시점이 변경됐습니다|data-pnl-answer-explanation="701"/);
    assert.match(html, /소명 연결.*확인|소명 ID.*일치하지 않아/);
    assert.doesNotMatch(html, /조회 범위에 수락 소명 없음/);
  }
  for (const status of [undefined, 'UNAVAILABLE']) {
    const { monthly: unavailable } = companyMonthlyResponseFixture(); unavailable.explanationScope.status = status;
    const html = pnlResponseMarkup(unavailable, null);
    assert.doesNotMatch(html, /계획에 없던 자문 계약이 체결됐습니다|data-pnl-answer-explanation="702"/);
    assert.match(html, /전사 수락 소명의 조회 범위를 확인하지 못해/);
    assert.doesNotMatch(html, /조회 범위에 수락 소명 없음/);
  }
  const { monthly: missingId } = companyMonthlyResponseFixture(); delete missingId.organizations[1].explanations[0].explanationId;
  assert.match(pnlResponseMarkup(missingId, null), /일부 조직의 수락 소명 연결을 확인하지 못했습니다/);
});

/**
 * 전사 수치와 여러 조직 소명을 함께 인용한 답변에서 모든 원문과 한 번의 해석을 확인한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행한다.
 */
test('전사 손익과 두 조직의 별도 소명을 함께 표시하고 해석은 한 번만 남긴다', function combinedCompanyResponse() {
  const monthly = fixture(), explanations = explanationFixture(); monthly.selectedOrganizationId = null;
  const before = JSON.stringify({ monthly, explanations });
  const html = pnlResponseMarkup(monthly, explanations, '전사 조회와 수락 원문을 확인했습니다.');
  assert.match(html, /<h3>전사 영업이익<\/h3>/);
  assert.match(html, /title="155,901,959,000원"/);
  assert.match(html, /계약 검수 시점이 변경됐습니다/);
  assert.match(html, /계획에 없던 자문 계약이 체결됐습니다/);
  assert.match(html, /data-pnl-answer-organization="3" data-pnl-answer-explanation="701"/);
  assert.match(html, /data-pnl-answer-organization="4" data-pnl-answer-explanation="702"/);
  assert.equal((html.match(/<summary>해석<\/summary>/g) || []).length, 1);
  assert.equal((html.match(/전사 조회와 수락 원문을 확인했습니다/g) || []).length, 1);
  assert.equal(JSON.stringify({ monthly, explanations }), before);
});

/**
 * 월간 카드에 이미 보이는 같은 원문만 제외하고 다른 조직 원문과 부분 조회 안내를 보존한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 응답만 변경한다.
 */
test('동일 소명은 월간 카드에 한 번 표시하고 추가 원문과 부분 조회 안내를 유지한다', function combinedPartialOverlap() {
  const { monthly, explanations } = overlappingResponseFixture();
  explanations.message = '일부 소명의 <원문 연결>을 확인하지 못했습니다.';
  const before = JSON.stringify({ monthly, explanations }), html = pnlResponseMarkup(monthly, explanations, '통합 해석');
  assert.equal((html.match(/계약 검수 시점이 변경됐습니다/g) || []).length, 1);
  assert.equal((html.match(/계획에 없던 자문 계약이 체결됐습니다/g) || []).length, 1);
  assert.match(html, /<h3>수락 소명 · 1건<\/h3>/);
  assert.match(html, /일부 소명의 &lt;원문 연결&gt;을 확인하지 못했습니다/);
  assert.equal((html.match(/<summary>해석<\/summary>/g) || []).length, 1);
  assert.equal(JSON.stringify({ monthly, explanations }), before);
});

/**
 * 모든 원문이 이미 표시됐을 때 빈 추가 카드 없이 부분 조회 상태만 유지하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 응답만 변경한다.
 */
test('추가 원문이 없으면 중복 소명 헤더를 만들지 않고 제한 안내만 남긴다', function combinedExistingOnly() {
  const { monthly, explanations } = overlappingResponseFixture(); explanations.cards = [explanations.cards[0]];
  assert.equal(pnlResponseMarkup(monthly, explanations, '해석 한 번'), pnlAnswerMarkup(monthly, '해석 한 번'));
  explanations.message = '다른 항목의 원문은 미확인입니다.';
  const html = pnlResponseMarkup(monthly, explanations);
  assert.equal((html.match(/계약 검수 시점이 변경됐습니다/g) || []).length, 1);
  assert.match(html, /role="status">다른 항목의 원문은 미확인입니다/);
  assert.doesNotMatch(html, /pnl-explanation-answer|<h3>수락 소명|소명 연결 확인 필요|수락 소명 · 0건/);
});

/**
 * 다른 확정본 또는 연월의 소명이 현재 월간 답변에 섞이지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 응답만 변경한다.
 */
test('다른 확정본과 기준월의 별도 소명은 원문 대신 연결 제한을 표시한다', function combinedStaleBasis() {
  for (const change of [{ id: '34' }, { year: 2025 }, { month: 9 }, { id: null }]) {
    const monthly = fixture(), explanations = explanationFixture(); Object.assign(explanations.basis, change);
    const html = pnlResponseMarkup(monthly, explanations, '현재 손익 해석');
    assert.match(html, /네트워크인프라부문/);
    assert.match(html, /확정본 또는 기준월이 달라 원문을 연결하지 않았습니다/);
    assert.doesNotMatch(html, /계약 검수 시점이 변경됐습니다|계획에 없던 자문 계약이 체결됐습니다|data-pnl-answer-case=/);
    assert.equal((html.match(/현재 손익 해석/g) || []).length, 1);
  }
});

/**
 * 같은 ID라도 조직·항목·원문·원 금액이 다르면 양쪽 해당 원문을 연결 확정하지 않는다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 응답만 변경한다.
 */
test('같은 ID의 조직 항목 원문 금액이 충돌하면 해당 원문은 제외하고 다른 소명은 보존한다', function combinedConflictingId() {
  for (const change of [{ answer: '서로 다른 원문입니다.' }, { gapAmount: '100000000.0' }, { gapAmount: null },
    { item: '다른 항목' }, { organization: { id: '8', name: '다른 조직' } }]) {
    const { monthly, explanations } = overlappingResponseFixture(); Object.assign(explanations.cards[0], change);
    const before = JSON.stringify({ monthly, explanations }), html = pnlResponseMarkup(monthly, explanations);
    assert.match(html, /같은 소명 ID의 원문·조직·기간·항목·금액이 일치하지 않아/);
    assert.doesNotMatch(html, /계약 검수 시점이 변경됐습니다|서로 다른 원문입니다|data-pnl-answer-explanation="701"/);
    assert.match(html, /계획에 없던 자문 계약이 체결됐습니다/);
    assert.match(html, /data-pnl-answer-explanation="702"/);
    assert.equal(JSON.stringify({ monthly, explanations }), before);
  }
});

/**
 * 단일 자료와 조회 실패 상태를 조합 함수에서도 기존과 동일하게 표시하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('소명만 손익만 있는 응답과 소명 조회 실패도 공통 조합에서 보존한다', function combinedSingleSource() {
  const monthly = fixture(), explanations = explanationFixture();
  assert.equal(pnlResponseMarkup(null, explanations, '소명 해석'), explanationAnswerMarkup(explanations, '소명 해석'));
  assert.equal(pnlResponseMarkup(monthly, null, '손익 해석'), pnlAnswerMarkup(monthly, '손익 해석'));
  assert.equal(pnlResponseMarkup(null, null, '표시 자료 없음'), '');
  explanations.status = 'UNAVAILABLE'; explanations.cards = []; explanations.message = '추가 소명 조회 실패';
  const html = pnlResponseMarkup(monthly, explanations, '조회 상태 해석');
  assert.match(html, /추가 소명 조회 실패/);
  assert.match(html, /소명 조회 미확인/);
  assert.doesNotMatch(html, /계약 검수 시점이 변경됐습니다|data-pnl-answer-case=/);
  assert.equal((html.match(/조회 상태 해석/g) || []).length, 1);
});

/**
 * 소명 단독 답변은 손익 수치를 만들지 않고 조직별 원문과 동일 기준 동작을 제공하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 렌더링만 수행한다.
 */
test('소명 도구만 있는 답변도 조직별 전체 원문과 항목 차액을 구조화하고 해석은 접어 둔다', function standaloneExplanationAnswer() {
  const report = explanationFixture(), before = JSON.stringify(report);
  const html = explanationAnswerMarkup(report, '모델이 작성한 확인 사항입니다.');
  assert.match(html, /<h3>수락 소명 · 2건<\/h3>/);
  assert.match(html, /aria-label="개발 조직 수락 소명"/);
  assert.match(html, /aria-label="지원 조직 수락 소명"/);
  assert.match(html, /계약 검수 시점이 변경됐습니다\.<\/p><p>확인한 반영월은 10월입니다\./);
  assert.match(html, /<dt>항목 차이<\/dt>/);
  assert.match(html, /title="\+100,000,000원"/);
  assert.match(html, /title="-50,000,000원"/);
  assert.match(html, /data-pnl-answer-organization="3" data-pnl-answer-explanation="701"/);
  assert.match(html, /data-pnl-answer-organization="4" data-pnl-answer-explanation="702"/);
  assert.match(html, /<details class="pnl-answer-details"><summary>해석<\/summary>/);
  assert.doesNotMatch(html, /<details[^>]*open|class="pnl-answer-table"|class="pnl-answer-chart"|class="pnl-answer-headline"|전사 참고/);
  assert.match(html, /계획 제출본 일치 여부는 확인되지 않았습니다/);
  assert.equal(JSON.stringify(report), before);
});

/**
 * 일부 근거 제외 안내가 정상 카드가 있을 때도 기본 노출되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 응답과 메모리만 사용한다.
 */
test('일부 소명만 유효하면 정상 원문과 함께 부분 조회 안내를 노출한다', function partialExplanationNotice() {
  const report = explanationFixture(); report.message = '일부 소명의 <기준 불일치>로 확인한 원문만 표시합니다.';
  const html = explanationAnswerMarkup(report);
  assert.match(html, /<p class="pnl-answer-explanation-state" role="status">일부 소명의 &lt;기준 불일치&gt;로 확인한 원문만 표시합니다\.<\/p>/);
  assert.match(html, /계약 검수 시점이 변경됐습니다/);
  assert.match(html, /계획에 없던 자문 계약이 체결됐습니다/);
  assert.ok(html.indexOf('role="status"') < html.indexOf('class="pnl-answer-explanations"'));
  assert.equal((html.match(/확인한 원문만 표시합니다/g) || []).length, 1);
  assert.doesNotMatch(html, /<기준 불일치>/);
});

/**
 * 항목 금액이 없더라도 검증된 소명 원문과 같은 기준 조회는 유지하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 응답만 변경한다.
 */
test('소명 금액 결측은 미확인으로 표시하고 수락 원문과 조회 동작을 유지한다', function explanationWithoutGap() {
  const report = explanationFixture(); report.cards = [{ ...report.cards[0], gapAmount: null }];
  const html = explanationAnswerMarkup(report);
  assert.match(html, /<h3>수락 소명 · 1건<\/h3>/);
  assert.match(html, /계약 검수 시점이 변경됐습니다/);
  assert.match(html, /<dt>항목 차이<\/dt><dd><span class="pnl-answer-missing">미확인<\/span><\/dd>/);
  assert.match(html, /data-pnl-answer-explanation="701"/);
  assert.doesNotMatch(html, /title="0원"|>0<\/span>|소명 연결 확인 필요/);
});

/**
 * 단독 소명에서 다른 기간·비교·수락 상태·불명확한 ID의 원문을 제외하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 합성 응답만 변경한다.
 */
test('단독 소명 카드는 다른 비교·수락 전·근거 결측·중복 식별자를 표시하지 않는다', function standaloneExplanationScope() {
  const changes = [{ month: 9 }, { year: 2025 }, { comparison: 'ACTUAL_VS_FORECAST' }, { status: 'REVIEWING' },
    { evidenceId: '' }, { explanationId: 'bad' }, { organization: { id: '', name: '잘못된 조직' } }];
  for (const change of changes) {
    const report = explanationFixture(); report.cards = [{ ...report.cards[0], ...change }];
    const html = explanationAnswerMarkup(report);
    assert.match(html, /소명 연결 확인 필요/);
    assert.doesNotMatch(html, /계약 검수 시점이 변경됐습니다|data-pnl-answer-case=/);
  }
  const report = explanationFixture(); report.cards.push({ ...report.cards[0], organization: report.cards[1].organization });
  const html = explanationAnswerMarkup(report);
  assert.doesNotMatch(html, /계약 검수 시점이 변경됐습니다|data-pnl-answer-explanation="701"/);
  assert.match(html, /data-pnl-answer-explanation="702"/);
});

/**
 * 단독 소명의 조회 실패와 범위 내 빈 결과를 구분하고 외부 문구를 안전하게 표시한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 객체만 변경한다.
 */
test('단독 소명의 조회 실패·빈 결과·미지원 응답은 별도 상태로 표시된다', function standaloneExplanationStatuses() {
  const report = explanationFixture(); report.status = 'UNAVAILABLE'; report.message = '<조회 실패>';
  let html = explanationAnswerMarkup(report, '<script>해석</script>');
  assert.match(html, /소명 조회 미확인/);
  assert.match(html, /&lt;조회 실패&gt;/);
  assert.match(html, /&lt;script&gt;해석&lt;\/script&gt;/);
  assert.doesNotMatch(html, /0건|계약 검수 시점이 변경됐습니다|data-pnl-answer-case=|<script>/);
  report.status = 'NONE_IN_THRESHOLD_SCOPE'; report.cards = [];
  html = explanationAnswerMarkup(report);
  assert.match(html, /조회 범위에 수락 소명 없음/);
  assert.match(html, /전체 소명 이력의 부재를 뜻하지 않습니다/);
  report.kind = 'MONTHLY_REPORT'; assert.equal(explanationAnswerMarkup(report), '');
  assert.equal(explanationAnswerMarkup(null), '');
});

/**
 * 계획보다 양호한 손실 조직이 흑자로 오해되지 않도록 핵심 금액·상태·범위를 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 검증만 수행한다.
 */
test('loss-making organization with a positive gap has distinct improvement and loss states', function lossWithImprovement() {
  const report = fixture(), before = JSON.stringify(report);
  const html = pnlAnswerMarkup(report, '모델의 상세 해석 문장입니다.');
  assert.match(html, /class="pnl-answer-card"/);
  assert.match(html, /2026년 10월 · 기준월/);
  assert.match(html, /네트워크인프라부문/);
  assert.match(html, /계획 상회/);
  assert.match(html, />영업손실</);
  assert.match(html, /title="\+595,188,000원">\+5\.95188/);
  assert.match(html, /-3,134\.26492/);
  assert.match(html, /-3,140\.2168/);
  assert.match(html, /<table class="pnl-answer-table">/);
  assert.match(html, /--zero:100\.0000%/);
  assert.match(html, /동일 축 · 0 기준/);
  assert.match(html, /전사 참고/);
  assert.match(html, /1,559\.01959/);
  assert.match(html, /\+16\.19932/);
  assert.match(html, /전사 합계 · 위 조직 수치와 구분/);
  assert.match(html, /계획본 연결 미확인/);
  assert.match(html, /<details class="pnl-answer-details"><summary>해석<\/summary>/);
  assert.ok(!html.includes('<details open'));
  assert.ok(!html.includes('흑자'));
  assert.equal(JSON.stringify(report), before);
});

/**
 * 판단 버튼이 해당 답변의 조직·기준본·연월에 고정되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 사용한다.
 */
test('judgment navigation carries the answer basis and does not submit workflow actions', function scopedJudgment() {
  const report = fixture();
  let html = pnlAnswerMarkup(report);
  assert.match(html, /계획 상회 · 영업손실/);
  assert.match(html, /data-pnl-answer-action="organizations" data-pnl-answer-basis="35" data-pnl-answer-year="2026" data-pnl-answer-month="10" data-pnl-answer-organization="network"/);
  report.organizations[0].gapWon = '-100';
  html = pnlAnswerMarkup(report);
  assert.match(html, /data-pnl-answer-action="workflow"/);
  assert.match(html, /소명 요청 검토/);
  assert.doesNotMatch(html, /data-workflow-execute|data-workflow-preview|REQUEST_EXPLANATION/);
});

/**
 * 억원 표시가 부동소수점 반올림 없이 매우 큰 값·소수 원·음수 0을 처리하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 없음.
 */
test('eok display shifts decimal digits without losing any financial precision', function exactDecimalDisplay() {
  assert.equal(exactEok('9007199254740993.000001'), '90,071,992.54740993000001');
  assert.equal(exactEok('-0.000001'), '-0.00000000000001');
  assert.equal(exactEok('100000000.0100', true), '+1.0000000001');
  assert.equal(exactEok('000000001', true), '+0.00000001');
  assert.equal(exactEok('-0.0000', true), '0');
  assert.equal(exactEok(null), '—');
  assert.equal(exactEok(12), '—');
  assert.equal(exactEok('1e9'), '—');
});

/**
 * 미확인 비교는 0이나 계획 일치로 바꾸지 않고 실제 0과 구분하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('missing plan and gap remain unknown while actual zero is explicit', function missingAndZero() {
  const report = fixture(), row = report.organizations[0];
  row.planWon = null; row.gapWon = null; row.actualWon = '0';
  let html = pnlAnswerMarkup(report);
  assert.match(html, /계획 비교 미확인/);
  assert.match(html, /영업이익 0/);
  assert.ok(!html.includes('pnl-answer-chart'));
  assert.ok(!html.includes('계획 일치'));
  assert.ok(!html.includes('NaN'));
  row.planWon = '0'; row.gapWon = '-0.000';
  html = pnlAnswerMarkup(report);
  assert.match(html, /계획 일치/);
  assert.match(html, /--zero:50\.0000%/);
  assert.ok(!html.includes('영업손실'));
});

/**
 * 조회된 조직·순위를 임의 선택이나 모델 본문의 다른 숫자로 대체하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('explicit missing selection never falls back to another organization or parses prose', function noSelectionFallback() {
  const report = fixture();
  report.worstRow = { ...report.organizations[0], organization: { id: 'other', name: '다른 조직' }, gapWon: '-123000000' };
  const selectedHtml = pnlAnswerMarkup(report, '다른 조직 99999억원');
  assert.match(selectedHtml, /<h3>네트워크인프라부문<\/h3>/);
  assert.ok(!selectedHtml.slice(0, selectedHtml.indexOf('<summary>해석')).includes('99999'));
  report.selectedOrganizationId = 'missing';
  assert.equal(pnlAnswerMarkup(report), '');
  report.selectedOrganizationId = null;
  assert.match(pnlAnswerMarkup(report), /<h3>다른 조직<\/h3>/);
  assert.match(pnlAnswerMarkup(report), /최대 미달 조직/);
  report.rankingStatus = 'PARTIAL';
  assert.ok(!pnlAnswerMarkup(report).includes('>최대 미달 조직<'));
});

/**
 * 전사 선택에서는 조직을 더하거나 차액을 이용해 계획을 역산하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('company-only response uses backend total and does not invent a plan', function companyNoPlanInference() {
  const report = fixture(); report.selectedOrganizationId = null;
  const html = pnlAnswerMarkup(report);
  assert.match(html, /<h3>전사 영업이익<\/h3>/);
  assert.match(html, /<td><span class="pnl-answer-missing">미확인<\/span><\/td>/);
  assert.ok(!html.includes('네트워크인프라부문'));
  assert.ok(!html.includes('pnl-answer-company'));
  assert.ok(!html.includes('pnl-answer-chart'));
  report.total = null;
  assert.equal(pnlAnswerMarkup(report), '');
  assert.equal(pnlAnswerMarkup(null, '임의 1억원'), '');
});

/**
 * 수락 소명을 같은 기준·조직·비교에 제한하고 항목 금액을 별도 표기하는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('only matched accepted explanations appear and item gaps stay separate', function explanationIdentity() {
  const report = fixture(), row = report.organizations[0];
  row.explanationStatus = 'AVAILABLE';
  const item = { comparisonKey: row.comparisonKey, comparison: report.comparison, year: 2026, month: 10,
    organization: row.organization, answer: '같은 비교의 담당자 설명', item: '외주비', gapAmount: '100000000' };
  row.explanations = [item, { ...item, month: 9, answer: '전월 설명' },
    { ...item, comparisonKey: 'different', answer: '다른 비교 설명' },
    { ...item, organization: { id: 'other' }, answer: '다른 조직 설명' }];
  let html = pnlAnswerMarkup(report);
  assert.match(html, /수락 소명 <span>1건<\/span>/);
  assert.match(html, /같은 비교의 담당자 설명/);
  assert.match(html, /<dt>항목 차이<\/dt><dd><span class="pnl-answer-number" title="\+100,000,000원">\+1<\/span><small>억원<\/small>/);
  assert.match(html, /조직 영업이익 차이 전체의 원인을 뜻하지 않습니다/);
  assert.ok(!html.includes('전월 설명'));
  assert.ok(!html.includes('다른 비교 설명'));
  assert.ok(!html.includes('다른 조직 설명'));
  row.gapWon = '-1';
  assert.match(pnlAnswerMarkup(report), /data-pnl-answer-action="explanations"/);
  row.explanations = [{ ...item, status: 'REVIEWING', answer: '수락 전 비공개 원문' }];
  html = pnlAnswerMarkup(report);
  assert.doesNotMatch(html, /수락 전 비공개 원문/);
  assert.match(html, /data-pnl-answer-action="workflow"/);
  row.explanations = [];
  html = pnlAnswerMarkup(report);
  assert.match(html, /소명 연결 확인 필요/);
  row.explanationStatus = 'UNAVAILABLE';
  assert.match(pnlAnswerMarkup(report), /소명 조회 미확인/);
});

/**
 * 수락 소명의 전체 단락과 동일 기준 원문·후속 검토 동작이 기본 노출되는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패.
 * Side Effects: 합성 원문과 메모리 렌더링만 사용하며 조회·전송·파일 생성은 없다.
 */
test('수락 소명은 접히지 않은 카드에서 전체 원문과 같은 기준 조회·후속 검토를 제공한다', function visibleAcceptedReason() {
  const report = fixture(), row = report.organizations[0]; row.explanationStatus = 'AVAILABLE';
  row.explanations = [{ explanationId: '701', comparisonKey: row.comparisonKey, comparison: report.comparison,
    year: 2026, month: 10, organization: row.organization, status: 'ACCEPTED', item: '외주비', gapAmount: '-120000000.000001',
    answer: '계약의 검수 일정이 이월됐습니다.\r\n실제 반영월을 확인합니다.\r\n\r\n이 금액에는 <다른 계약>이 포함되지 않았습니다.\n\n추가 증빙은 미제출입니다.' }];
  const before = JSON.stringify(report), html = pnlAnswerMarkup(report);
  const card = html.match(/<section class="pnl-answer-explanations"[^]*?<\/section>/)?.[0];
  assert.ok(card);
  assert.doesNotMatch(card, /<details|<summary|\shidden(?:\s|=|>)|line-clamp/);
  assert.match(card, /<p class="pnl-answer-reason-lead">계약의 검수 일정이 이월됐습니다\.<br>실제 반영월을 확인합니다\.<\/p>/);
  assert.match(card, /<p>이 금액에는 &lt;다른 계약&gt;이 포함되지 않았습니다\.<\/p><p>추가 증빙은 미제출입니다\.<\/p>/);
  assert.match(card, /네트워크인프라부문 · 2026년 10월 · 계획 대비/);
  assert.match(card, /title="-120,000,000\.000001원"/);
  assert.match(card, /data-pnl-answer-case="read" data-pnl-answer-basis="35" data-pnl-answer-year="2026" data-pnl-answer-month="10" data-pnl-answer-organization="network" data-pnl-answer-explanation="701"/);
  assert.match(card, /data-pnl-answer-case="followup"/);
  assert.match(card, /소명과 손익의 계획 제출본 일치 여부는 확인되지 않았습니다/);
  assert.match(card, /원인 설명의 전체 포함 범위는 미확인/);
  assert.ok(html.indexOf('pnl-answer-explanations') < html.indexOf('pnl-answer-decision'));
  assert.equal(JSON.stringify(report), before);
});

/**
 * 소명 ID가 없거나 조회가 실패하면 부정확한 원문 동작을 만들지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리 객체만 변경한다.
 */
test('원문 식별자 결측과 소명 조회 실패는 다른 소명 링크나 전체 부재로 대체하지 않는다', function acceptedReasonMissingIdentity() {
  const report = fixture(), row = report.organizations[0]; row.explanationStatus = 'AVAILABLE';
  const item = { comparisonKey: row.comparisonKey, comparison: report.comparison, year: 2026, month: 10,
    organization: row.organization, answer: '조회된 수락 내용', item: '외주비', gapAmount: null };
  for (const explanationId of [undefined, '', '0', '701" onclick="bad', 'unknown']) {
    row.explanations = [{ ...item, explanationId }];
    const html = pnlAnswerMarkup(report);
    assert.match(html, /조회된 수락 내용/);
    assert.match(html, /원문 식별자 미확인/);
    assert.doesNotMatch(html, /data-pnl-answer-case=/);
  }
  report.explanationScope.status = 'UNAVAILABLE';
  let html = pnlAnswerMarkup(report);
  assert.doesNotMatch(html, /조회된 수락 내용|data-pnl-answer-case=/);
  assert.match(html, /소명 조회 미확인/);
  report.explanationScope.status = 'AVAILABLE';
  row.explanationStatus = 'NONE_IN_THRESHOLD_SCOPE';
  html = pnlAnswerMarkup(report);
  assert.match(html, /전체 소명 이력의 부재를 뜻하지 않습니다/);
});

/**
 * 외부 조직명·출처·모델 해석을 HTML로 실행하지 않는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('all upstream text is escaped including attributes and interpretation', function escaping() {
  const report = fixture();
  report.organizations[0].organization.name = '<img src=x onerror=alert(1)>';
  report.basis.label = '<script>basis</script>';
  report.planSource.path = '" onclick="bad';
  const html = pnlAnswerMarkup(report, '<script>answer</script>');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;answer&lt;\/script&gt;/);
  assert.match(html, /&quot; onclick=&quot;bad/);
});

/**
 * 계획·실적의 부호가 다른 경우에도 같은 0 기준으로 양쪽 막대를 그리는지 검사한다.
 * Args: 없음. Returns: 없음. Raises: 검증 실패. Side Effects: 메모리만 변경한다.
 */
test('mixed signed comparison shares a centered zero axis without faking values', function mixedSignedBars() {
  const report = fixture(), row = report.organizations[0];
  row.planWon = '-100'; row.actualWon = '100'; row.gapWon = '200';
  const html = pnlAnswerMarkup(report);
  assert.match(html, /--zero:50\.0000%/);
  assert.match(html, /left:0\.0000%;width:50\.0000%/);
  assert.match(html, /left:50\.0000%;width:50\.0000%/);
  assert.match(html, />손실</);
  assert.match(html, />이익</);
});
