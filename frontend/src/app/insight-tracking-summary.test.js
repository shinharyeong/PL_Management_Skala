import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'

let component
/** 실제 추적 요약 SFC를 파일 생성 없이 메모리 모듈로 읽는다.
 * Args: 없음. Returns: Vue 컴포넌트 Promise. Raises: 읽기·컴파일 오류. Side Effects: 소스 읽기와 메모리 캐시만 사용.
 */
async function summaryComponent() {
  if (!component) {
    const filename = new URL('../insight/components/InsightTrackingSummary.vue', import.meta.url)
    const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
    let code = compileScript(descriptor, { id: 'insight-tracking-summary-test', inlineTemplate: true }).content
    for (const [match, quote, specifier] of [...code.matchAll(/from (['"])([^'"]+)\1/g)]) {
      const resolved = specifier.startsWith('.') ? new URL(specifier, filename).href : import.meta.resolve(specifier)
      code = code.replace(match, `from ${quote}${resolved}${quote}`)
    }
    component = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default
  }
  return component
}

/** 서버 추적 계약의 합성 값을 화면으로 렌더링한다.
 * Args: track 서버 모양의 합성 추적. Returns: HTML Promise.
 * Raises: 렌더링 오류. Side Effects: 메모리 SSR만 사용하며 API·DB를 호출하지 않는다.
 */
async function renderSummary(track) { return renderToString(createSSRApp(await summaryComponent(), { track })) }

/** 4월 정상화 약속이 미충족이었다가 5월 후속 소명·확정 0원으로 늦게 완료된 합성 응답. 3~4월 초과 집행 62억과 5월 정상화는 다른 값이다.
 * Args: 없음. Returns: 독립 추적 객체. Raises: 없음. Side Effects: 없음.
 */
function campaign() {
  return {
    claim: { claimType: 'NORMALIZE', baseMonth: '2026-03', targetMonth: '2026-04', quote: '4월에는 계획 수준으로' },
    confirmedMonth: '2026-05',
    firstTargetResult: { month: '2026-04', status: 'NOT_NORMALIZED', reason: '4월에도 Gap 기준을 넘는 차이가 남아 있어요.' },
    verification: { kind: 'TARGET_MONTH_DIFF', label: '정상화 검증(확인 월 차이)', state: 'VALUE', month: '2026-05', valueWon: '0', usedMonths: ['2026-03', '2026-04', '2026-05'] },
    followups: [{ explanationId: 4912, result: 'same', verified: true, month: '2026-05' }],
    months: [
      { month: '2026-02', state: 'CONFIRMED', plan: '100', actual: '100', diff: '0' },
      { month: '2026-03', state: 'CONFIRMED', plan: '25819761000', actual: '28919761000', diff: '3100000000' },
      { month: '2026-04', state: 'CONFIRMED', plan: '20655809000', actual: '23755809000', diff: '3100000000' },
      { month: '2026-05', state: 'CONFIRMED', plan: '20000000000', actual: '20000000000', diff: '0' },
      { month: '2026-06', state: 'UNCONFIRMED', plan: '20000000000', estimate: '1', actual: null, diff: null },
    ],
    targetMonthChanges: [{ explanationId: '101', sourceMonth: '2026-04', previousTargetMonth: '2026-04', targetMonth: '2026-05', quote: '<script>5월로 연장</script>' }],
  }
}

test('관련 표는 판정에 쓴 월만 보이고 소명 기준월·예정월·후속 확인 월을 구분한다', async () => {
  const track = campaign(), before = JSON.stringify(track)
  const html = await renderSummary(track)
  assert.match(html, /관련 표/)
  assert.match(html, /26년 3월/); assert.match(html, /26년 4월/); assert.match(html, /26년 5월/)
  assert.ok(!html.includes('26년 2월') && !html.includes('26년 6월'))                // 판정에 쓰지 않은 달은 관련 표에 없다
  assert.match(html, /소명 기준월/); assert.match(html, /예정월/); assert.match(html, /후속 확인/)
  assert.match(html, /<th class="number">확정 실적<\/th>/)
  assert.equal(JSON.stringify(track), before)
})

test('남은 계획 차이는 유형에 맞는 검증값과 확정 기준월을 보이고 실제 0만 0으로 보인다', async () => {
  const html = await renderSummary(campaign())
  assert.match(html, /남은 계획 차이/); assert.match(html, /확인 월 계획 차이/)
  assert.match(html, /<strong title="원금액 0원">0\.00억<\/strong>/)             // 5월 확정 0원이 실제 계산값
  assert.match(html, /26년 5월 확정 실적 기준/)
  assert.ok(!html.includes('62'))                                                 // 3~4월 초과 집행 합계를 현재 월 차이로 섞지 않는다
})

test('확정 전·근거 부족은 가짜 0 대신 확정 대기·비교 근거 필요로 보인다', async () => {
  const waiting = campaign()
  waiting.verification = { kind: 'TARGET_MONTH_DIFF', label: '정상화 검증(확인 월 차이)', state: 'WAITING', month: '2026-11', valueWon: null, usedMonths: ['2026-10', '2026-11'] }
  waiting.claim = { ...waiting.claim, baseMonth: '2026-10', targetMonth: '2026-11' }
  waiting.confirmedMonth = null; waiting.followups = []
  waiting.months = [{ month: '2026-10', state: 'CONFIRMED', plan: '12300000000', actual: '13600000000', diff: '1300000000' }, { month: '2026-11', state: 'UNCONFIRMED', plan: '12300000000', estimate: '12300000000', actual: null, diff: null }]
  const html = await renderSummary(waiting)
  assert.match(html, /확정 대기/); assert.match(html, /26년 11월 실적 미확정/); assert.ok(!html.includes('0.00억'))
  assert.match(html, /<td class="number"[^>]*>확정 대기<\/td>/)                       // 추정치는 확정 실적 칸에 넣지 않는다
  const need = await renderSummary({ ...campaign(), verification: { kind: 'REMAINING_CUMULATIVE', label: '남은 누계 차이', state: 'NEED_BASIS', month: null, valueWon: null, usedMonths: [] } })
  const remaining = need.slice(need.indexOf('남은 계획 차이'))
  assert.match(need, /산정 불가/); assert.ok(!remaining.includes('0.00억'))
})

test('이전 실행 결과는 이연 건만 기존 잔여 차이를 쓰고 정상화 건은 근거 필요로 둔다', async () => {
  const legacy = { claim: { claimType: 'DEFERRAL', baseMonth: '2026-05', targetMonth: '2026-08' },
    balance: { scope: 'ITEM_PLAN_VARIANCE_REFERENCE', remainingGapWon: '1200000000' },
    months: [{ month: '2026-05', state: 'CONFIRMED', plan: '1', actual: '1', diff: '1' }, { month: '2026-08', state: 'CONFIRMED', plan: '1', actual: '1', diff: '0' }] }
  assert.match(await renderSummary(legacy), /누적 계획 차이[\s\S]*12\.00억[\s\S]*26년 8월까지 확정 실적 기준/)
  const settle = await renderSummary({ ...legacy, claim: { ...legacy.claim, claimType: 'NORMALIZE' } })
  assert.match(settle, /산정 불가/); assert.ok(!settle.includes('12.00억'))
})

test('예정월 변경 근거는 읽기 쉬운 월로 보이고 회신 원문은 HTML로 실행하지 않는다', async () => {
  const html = await renderSummary(campaign())
  assert.match(html, /예정월 변경 1건/); assert.match(html, /26년 4월 → 26년 5월/)
  assert.match(html, /&lt;script&gt;5월로 연장&lt;\/script&gt;/); assert.ok(!html.includes('<script>'))
})

test('산정 불가는 비교 기준 미확인과 누락 자료를 구분하고 원인을 추측하지 않는다', async () => {
  const base = campaign()
  const need = { kind: 'REMAINING_CUMULATIVE', state: 'NEED_BASIS', valueWon: null, usedMonths: [] }
  const unknown = await renderSummary({ ...base, claim: { ...base.claim, claimType: 'DEFERRAL', comparedTo: '불명' }, verification: need })
  assert.match(unknown, /산정 불가[\s\S]*소명의 비교 기준 미확인/)
  assert.doesNotMatch(unknown, /기준월 비교 자료 부족/)
  for (const [missing, expected] of [['계획', '계획 자료 없음'], ['실적', '확정 실적 자료 없음']]) {
    const html = await renderSummary({ ...base, claim: { ...base.claim, claimType: 'DEFERRAL', comparedTo: 'PLAN' }, verification: need,
      months: [{ month: base.claim.baseMonth, state: 'MISSING', missing }] })
    assert.match(html, new RegExp(`산정 불가[\\s\\S]*${expected}`))
    assert.ok(!html.includes('0.00억'))
  }
  const zeroBase = await renderSummary({ ...base, claim: { ...base.claim, claimType: 'DEFERRAL', comparedTo: 'PLAN' }, verification: need,
    months: [{ month: base.claim.baseMonth, state: 'CONFIRMED', plan: '100', actual: '100', diff: '0' }] })
  assert.match(zeroBase, /기준월 계획 차이 0원으로 이연 검증 불가/)
  const targetMissing = await renderSummary({ ...base, claim: { ...base.claim, comparedTo: 'PREVIOUS' },
    verification: { ...need, kind: 'TARGET_MONTH_DIFF', month: base.claim.targetMonth },
    months: [{ month: base.claim.targetMonth, state: 'MISSING', missing: '실적' }] })
  assert.match(targetMissing, /산정 불가[\s\S]*26년 4월 확정 실적 자료 없음/)
  assert.doesNotMatch(targetMissing, /직전 추정 기준 소명으로 계획 대비 검증 불가/)
})

test('제공된 검증 금액은 소명 판정과 별개이며 미확정 예정월로 확정 기준월을 바꾸지 않는다', async () => {
  const track = { ...campaign(), claim: { claimType: 'DEFERRAL', baseMonth: '2026-05', targetMonth: '2026-08', comparedTo: '불명' },
    months: [{ month: '2026-08', state: 'UNCONFIRMED', diff: null }],
    verification: { kind: 'REMAINING_CUMULATIVE', state: 'VALUE', month: '2026-06', valueWon: '0' } }
  const html = await renderSummary(track)
  assert.match(html, /누적 계획 차이/)
  assert.match(html, /<strong title="원금액 0원">0\.00억<\/strong>/)
  assert.match(html, /26년 6월까지 확정 실적 기준/)
  assert.doesNotMatch(html, /산정 불가|26년 8월까지 확정 실적 기준/)
  const invalid = await renderSummary({ ...track, verification: { ...track.verification, valueWon: null } })
  assert.match(invalid, /산정 불가[\s\S]*검증 금액 미제공/)
  assert.ok(!invalid.includes('0.00억'))
})
