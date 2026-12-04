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

/** 예정월이 연장됐고 일부 차이가 감소한 합성 응답을 만든다.
 * Args: 없음. Returns: 독립 추적 객체. Raises: 없음. Side Effects: 없음.
 */
function trackData() {
  return {
    claim: { baseMonth: '2026-09', targetMonth: '2026-12', quote: '원문', amountText: '18억원' },
    originClaim: { baseMonth: '2026-09', targetMonth: '2026-10', quote: '최초 원문' },
    impactWon: '-1800000000',
    statusReason: '새 대상 월의 확정 실적을 기다립니다.',
    targetMonthChanges: [{ explanationId: '101', sourceMonth: '2026-10', previousTargetMonth: '2026-10', targetMonth: '2026-12', quote: '일부 반영 후 나머지는 12월에 확인합니다.' }],
    balance: { originDifferenceWon: '-1800000000', cumulativeDifferenceWon: '-1200000000', offsetGapWon: '600000000', remainingGapWon: '1200000000', progress: 'PARTIAL', scope: 'ITEM_PLAN_VARIANCE_REFERENCE', scopeNote: '조직·항목 전체 계획 차이의 누계입니다.' },
  }
}

/** 서로 다른 네 값을 각자의 이름으로 보이고, 상태 라벨(현재 확인 상태 등)은 이 컴포넌트에 없다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('summary labels the written amount, the claim-month plan difference, the cumulative difference, the offset and the remaining difference separately', async function labeledFigures() {
  const track = trackData(), before = JSON.stringify(track)
  const html = await renderSummary(track)
  assert.match(html, /소명에 적힌 금액<\/dt><dd[^>]*>18억원/)
  assert.match(html, /9월 계획 차이<\/dt><dd[^>]*>-18\.00억/)
  assert.match(html, /차이 누계<\/dt><dd[^>]*>-12\.00억/)
  assert.match(html, /확인된 차이 감소분<\/dt><dd[^>]*>6\.00억/)
  assert.match(html, /남은 계획 차이<\/dt><dd[^>]*>12\.00억/)
  assert.match(html, /원금액 1,200,000,000원/)
  assert.ok(!/현재 확인 상태|현재까지 확인된 반영/.test(html))
  assert.equal((html.match(/개별 거래의 정산 잔액과는 구분됩니다/g) || []).length, 1)
  assert.equal(JSON.stringify(track), before)
})

/** 예정월 변경 근거는 읽기 쉬운 월로 보이고 회신 원문은 HTML로 실행하지 않는다. 기간은 이 컴포넌트에서 다시 풀어 쓰지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('summary keeps the target-month change evidence, escapes quotes and does not repeat the period', async function targetHistory() {
  const track = trackData()
  track.targetMonthChanges[0].quote = '<script>일부 반영</script>'
  const html = await renderSummary(track)
  assert.match(html, /예정월 변경 근거 1건/); assert.match(html, /26년 10월 → 26년 12월/); assert.match(html, /26년 10월 회신 · 소명 101/)
  assert.match(html, /&lt;script&gt;일부 반영&lt;\/script&gt;/); assert.ok(!html.includes('<script>'))
  assert.ok(!/최초 예정월|현재 예정월|반영 예정/.test(html))
})

/** 서버가 실제 0을 줬을 때만 0으로 보이고, 값이 없으면 가짜 0 대신 '확인 자료 없음'/생략으로 둔다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('summary shows a real zero as zero and never turns a missing value into 0.00억', async function realZero() {
  const track = trackData()
  track.impactWon = '0'; track.balance = { ...track.balance, remainingGapWon: '0', offsetGapWon: '1800000000', progress: 'REFLECTED' }
  const html = await renderSummary(track)
  assert.match(html, /9월 계획 차이<\/dt><dd[^>]*>0\.00억/); assert.match(html, /0 — 차이 없음/)
  assert.match(html, /남은 계획 차이<\/dt><dd title="원금액 0원">0\.00억/)
  const missing = await renderSummary({ ...track, impactWon: null, claim: { ...track.claim, amountText: null }, balance: { ...track.balance, cumulativeDifferenceWon: null, remainingGapWon: null, offsetGapWon: null, progress: 'UNVERIFIED' } })
  assert.match(missing, /9월 계획 차이<\/dt><dd[^>]*>확인 자료 없음/)
  assert.match(missing, /확인할 자료가 부족해 계산하지 못했어요/)
  assert.ok(!missing.includes('0.00억') && !missing.includes('소명에 적힌 금액') && !missing.includes('개별 거래의 정산 잔액'))
})

/** 이전 응답·알 수 없는 계산 범위에는 누계·잔여액·과거 예정월을 만들어 넣지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('summary handles legacy tracks and unknown balance scopes without fabricated amounts', async function olderContract() {
  const legacy = await renderSummary({ claim: { baseMonth: '2026-09', targetMonth: '2026-10' }, statusReason: '확인 중' })
  assert.match(legacy, /9월 계획 차이<\/dt><dd[^>]*>확인 자료 없음/)
  assert.ok(!legacy.includes('예정월 변경 근거') && !legacy.includes('0.00억') && !legacy.includes('남은 계획 차이'))
  const unsupported = await renderSummary({ ...trackData(), balance: { ...trackData().balance, scope: 'UNKNOWN_SCOPE' } })
  assert.ok(!unsupported.includes('12.00억') && !unsupported.includes('6.00억') && !unsupported.includes('차이 누계'))
})

/** 표시 반올림과 원금액을 분리하고 큰 십진 문자열의 정밀도를 보존한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('summary keeps exact decimal source values alongside rounded display', async function exactRemaining() {
  const track = trackData()
  track.balance.remainingGapWon = '12345678901234567890.123456'
  const html = await renderSummary(track)
  assert.match(html, /원금액 12,345,678,901,234,567,890\.123456원/); assert.match(html, /123,456,789,012\.35억/)
})
