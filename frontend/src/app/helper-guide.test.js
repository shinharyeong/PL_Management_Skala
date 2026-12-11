import test from 'node:test'
import assert from 'node:assert/strict'
import { applyChanges, asksHow, conditionText, followUpFrom, isLeadingFollowUp, statusKind, archiveQuery, archiveTargetFromQuery, contextFor, hitPath, hitRound, hitTarget, looksLikeExplanationSearch, matchDestination, matchPage, needsInterpretation, parseExplanationQuery, mentionedPeriods, resolveHelperNavigation, DESTINATIONS } from './helper-guide.js'

test('없는 최근 본 셀은 모델이 홈이라고 해도 허위 바로가기를 만들지 않는다', () => {
  const result = resolveHelperNavigation('최근 본 셀은 어디 있어?', { intent: 'navigate', page: '홈' })
  assert.equal(result.kind, 'unavailable')
  assert.equal(result.dest, undefined)
})

test('조직 담당자 절차는 설명만 제공하고 경영기획팀 권한의 현황 화면에만 연결한다', () => {
  for (const [question, id] of [['엑셀 파일을 어떻게 올려?', 'org-upload'], ['보완 소명에 어떻게 회신해?', 'org-explanation']]) {
    const { dest } = resolveHelperNavigation(question)
    assert.equal(dest.id, id)
    assert.equal(dest.how.guideOnly, true)
    assert.match(dest.note, /조직 담당자용/)
    assert.ok(dest.how.also.every(target => !DESTINATIONS.find(d => d.id === target).page.startsWith('org-')))
  }
})

test('승인 절차는 현재 월간/연간 업무를 구분하며 실제 승인 작업을 수행하지 않는다', () => {
  assert.ok(asksHow('제출본을 승인하는 순서 알려줘'))
  const monthly = resolveHelperNavigation('제출본을 승인하는 순서 알려줘').dest
  const annual = resolveHelperNavigation('제출본 승인', {}, { annual: true }).dest
  assert.equal(monthly.page, 'monthly')
  assert.match(monthly.how.steps.join(' '), /검토·소명을 완료/)
  assert.equal(annual.page, 'annual')
  assert.doesNotMatch(annual.how.steps.join(' '), /소명/)
  assert.equal(resolveHelperNavigation('연간 계획 제출본 승인 순서').dest.page, 'annual')
  assert.equal(resolveHelperNavigation('월간 제출본 승인 순서', {}, { annual: true }).dest.page, 'monthly')
})

const orgs = [{ id: '7', name: 'B2B사업부' }, { id: '8', name: 'MNO사업부' }, { id: '9', name: 'AI사업부' }, { id: '10', name: '마케팅부문' }]

test('현재 화면에 맞는 추천 질문을 준다', () => {
  assert.equal(contextFor('reports').asks[0], '손익 참고자료는 어디 있어?')
  assert.equal(contextFor('insights').asks[0], '처리 이력은 어디 있어?')
  assert.equal(contextFor('organizations').asks[0], 'B2B사업부 2024년 4월 공공 SI 검수 소명 어디 있어?')
  assert.equal(contextFor('monthly-request').asks[0], contextFor('monthly').asks[0])
  assert.ok(contextFor('login').asks.length)
})

test('메뉴·화면 안 위치는 규칙으로 찾고 가장 긴 이름을 우선한다', () => {
  assert.equal(matchDestination('손익 참고자료는 어디 있어?').id, 'reports-pnl')
  assert.equal(matchDestination('처리 이력 어디야').id, 'insights-history')
  assert.equal(matchDestination('추적 근거는 어디 있어?').id, 'insights-evidence')
  assert.equal(matchDestination('연간 계획 제출 현황은 어디 있어?').id, 'annual-progress')
  assert.equal(matchDestination('조직별 진행 현황은 어디 있어?').id, 'monthly-progress')
  assert.equal(matchDestination('월별 취합본 어디?').id, 'archive-monthly-master')
  assert.equal(matchDestination('날씨 알려줘'), null)
  assert.equal(matchPage('아카이브는 어디 있어?').page, 'organizations')
  assert.equal(matchPage('소명 추적은 어디서 봐?').page, 'insights')
})

test('소명 찾기 질문을 사업부·연도·월·검색어로 나눈다', () => {
  const q = parseExplanationQuery('B2B사업부 2024년 4월 공공 SI 검수 소명 어디 있어?', orgs)
  assert.deepEqual(q.orgs.map(o => o.id), ['7'])
  assert.equal(q.year, 2024)
  assert.equal(q.month, 4)
  assert.deepEqual(q.keywords, ['공공', 'SI', '검수'])
  const short = parseExplanationQuery('ai 10월 신사업 소명 찾아줘', orgs)
  assert.deepEqual(short.orgs.map(o => o.id), ['9'])
  assert.equal(short.year, null)
  assert.deepEqual(short.keywords, ['신사업'])
  assert.deepEqual(parseExplanationQuery('mno사업부 8월 음성기본료가 어디 있어', orgs).keywords, ['음성기본료'])
  assert.deepEqual(parseExplanationQuery('금액 소명이 어디 있나', orgs).orgs, [])    // 'ai'가 다른 단어 안에 있는 경우는 사업부가 아니다
  assert.equal(parseExplanationQuery('maintain 소명', orgs).orgs.length, 0)
})

test('소명 질문·자유 입력 판정', () => {
  assert.equal(looksLikeExplanationSearch('B2B사업부 4월 소명', orgs), true)
  assert.equal(looksLikeExplanationSearch('4월 검수 소명 어디', orgs), true)
  assert.equal(looksLikeExplanationSearch('처리 이력 어디 있어', orgs), false)
  assert.equal(needsInterpretation('도와줘요 뭐가 뭔지 모르겠어요', orgs), true)
  assert.equal(needsInterpretation('처리 이력 어디', orgs), false)
  assert.equal(needsInterpretation('B2B 4월', orgs), false)
  assert.equal(needsInterpretation('응', orgs), false)
})

const hit = { explanationId: 3273, submissionId: 41, organizationId: 7, year: 2024, submissionMonth: 4, approvedLabel: 'ver4.01', targetMonth: 5, scenario: 'ESTIMATE', round: 2, answeredAt: '2024-05-03T01:00:00Z' }
test('검색 결과 표시와 라우트 쿼리 복원', () => {
  assert.equal(hitPath(hit), '아카이브 › 2024년 4월 › ver4.01')
  assert.equal(hitTarget(hit), '5월 추정')                       // 제출 월(4월)과 소명 대상 월은 따로 보인다
  assert.match(hitRound(hit), /^재소명 1회차 · /)
  assert.match(hitRound({ ...hit, round: 1, answeredAt: null }), /^최초 소명$/)
  const query = archiveQuery(hit)
  assert.deepEqual(query, { org: '7', year: '2024', month: '4', version: '41', explanation: '3273' })
  assert.deepEqual(archiveTargetFromQuery(query), { org: '7', year: 2024, month: 4, version: '41', explanation: '3273' })
  assert.equal(archiveTargetFromQuery({ org: '7', year: '1999', month: '4' }), null)
  assert.equal(archiveTargetFromQuery({ org: 'x', year: '2024', month: '4' }), null)
  assert.deepEqual(archiveTargetFromQuery({ org: '7', year: '2024', month: '4', version: 'abc' }), { org: '7', year: 2024, month: 4, version: '', explanation: '' })
})

const memory = { orgs: [{ id: '7', name: 'B2B사업부' }], year: 2024, month: 4, keywords: ['공공', 'SI', '검수'] }

test('절차를 묻는 말은 등록된 절차 설명으로 이어진다', () => {
  const dest = matchDestination('이 건 제외하려면?')
  assert.equal(dest.id, 'insights-exclude')
  assert.equal(asksHow('이 건 제외하려면?'), true)
  assert.equal(asksHow('추적 제외 버튼 어디 있어?'), false)
  const text = dest.how.steps.join(' ')
  assert.match(text, /우측 상단/)
  assert.match(text, /메모.*선택|선택.*메모|메모 없이도/)
  assert.match(text, /처리 이력 › 추적 제외/)
  assert.deepEqual(dest.how.also, ['insights-history'])
  assert.equal(matchDestination('소명 찾는 법 알려줘').id, 'archive-search')
})

test('이어 묻기는 말한 조건만 바꾸고 나머지는 그대로 둔다', () => {
  const month = followUpFrom('그럼 5월은?', orgs, memory)
  assert.equal(month.month, 5)
  assert.equal(month.year, 2024)
  assert.deepEqual(month.keywords, ['공공', 'SI', '검수'])
  assert.deepEqual(month.orgs.map(o => o.id), ['7'])
  assert.deepEqual(month.changed, ['month'])
  const org = followUpFrom('MNO사업부는?', orgs, memory)
  assert.deepEqual(org.orgs.map(o => o.id), ['8'])
  assert.equal(org.month, 4)
  assert.deepEqual(followUpFrom('2025년은?', orgs, memory).changed, ['year'])
  assert.equal(followUpFrom('그럼 5월은?', orgs, null), null)                  // 직전 검색이 없으면 조건을 추정하지 않는다
  assert.equal(followUpFrom('5월 납품 소명', orgs, memory), null)               // 새 검색어가 나오면 이어 묻기가 아니라 새 검색이다
  assert.equal(followUpFrom('고마워요', orgs, memory), null)
  assert.equal(isLeadingFollowUp('그럼 5월은?'), true)
  assert.equal(isLeadingFollowUp('5월 검수'), false)
  assert.equal(conditionText(memory), 'B2B사업부 · 2024년 · 4월 · 공공 SI 검수')
  assert.equal(conditionText({ orgs: [], keywords: ['납품'] }), '전체 사업부 · 납품')
})

test('AI가 돌려준 바뀐 값도 확정된 것만 반영하고 사업부는 추정하지 않는다', () => {
  const ok = applyChanges(memory, { organization: 'MNO', year: null, month: 5, keywords: null }, orgs)
  assert.deepEqual(ok.conditions.orgs.map(o => o.id), ['8'])
  assert.equal(ok.conditions.month, 5)
  assert.equal(ok.conditions.year, 2024)
  assert.deepEqual(ok.changed, ['org', 'month'])
  const unknown = applyChanges(memory, { organization: '없는사업부', month: 6 }, orgs)
  assert.equal(unknown.unresolvedOrg, true)
  assert.deepEqual(unknown.conditions.orgs.map(o => o.id), ['7'])               // 알 수 없는 사업부로 바꾸지 않는다
  assert.deepEqual(applyChanges(memory, { keywords: ['인도'] }, orgs).conditions.keywords, ['인도'])
  assert.deepEqual(applyChanges(memory, {}, orgs).changed, [])
})

test('수치·반영 여부 질문은 화면 안내로만 보낸다', () => {
  assert.equal(statusKind('이 건 반영됐어?'), 'reflection')
  assert.equal(statusKind('정상화됐는지 알려줘'), 'reflection')
  assert.equal(statusKind('4월 매출 얼마야?'), 'numbers')
  assert.equal(statusKind('영업이익 어때'), 'numbers')
  assert.equal(statusKind('처리 이력 어디 있어'), null)
  assert.equal(statusKind('아카이브는 어디 있어?'), null)
})

test('기간 표현은 모두 읽고 "말고·대신·빼고"가 붙은 기간은 제외로 표시한다', () => {
  assert.deepEqual(mentionedPeriods('2026년 10월 말고 11월 영업이익').map(p => [p.year, p.month, p.excluded]), [[2026, 10, true], [2026, 11, false]])
  assert.deepEqual(mentionedPeriods('10월 대신 9월').map(p => [p.month, p.excluded]), [[10, true], [9, false]])
  const one = parseExplanationQuery('10월 말고 11월 전사 영업이익', [])
  assert.equal(one.month, 11); assert.deepEqual(one.periods, []); assert.ok(!one.keywords.includes('말고'))
  const two = parseExplanationQuery('2025년 12월과 2026년 1월 각각 영업이익', [])
  assert.deepEqual(two.periods.map(p => p.label), ['2025년 12월', '2026년 1월'])
  assert.deepEqual(parseExplanationQuery('1월부터 3월까지 매출', []).periods.map(p => p.month), [1, 3])
  assert.equal(parseExplanationQuery('110월 매출', []).month, null)
})
