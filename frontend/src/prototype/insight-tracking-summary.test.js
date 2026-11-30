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
    const filename = new URL('../insight-demo/components/InsightTrackingSummary.vue', import.meta.url)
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
 * Args: track 서버 모양의 합성 추적, status 현재 실행 판정. Returns: HTML Promise.
 * Raises: 렌더링 오류. Side Effects: 메모리 SSR만 사용하며 API·DB를 호출하지 않는다.
 */
async function renderSummary(track, status = 'WAITING') { return renderToString(createSSRApp(await summaryComponent(), { track, status })) }

/** 예정월이 연장됐고 일부 차이가 감소한 합성 응답을 만든다.
 * Args: 없음. Returns: 독립 추적 객체. Raises: 없음. Side Effects: 없음.
 */
function trackData() {
  return {
    claim: { baseMonth: '2026-09', targetMonth: '2026-12', quote: '원문' },
    originClaim: { baseMonth: '2026-09', targetMonth: '2026-10', quote: '최초 원문' },
    statusReason: '새 대상 월의 확정 실적을 기다립니다.',
    targetMonthChanges: [{ explanationId: '101', sourceMonth: '2026-10', previousTargetMonth: '2026-10', targetMonth: '2026-12', quote: '일부 반영 후 나머지는 12월에 확인합니다.' }],
    balance: { originDifferenceWon: '-1800000000', cumulativeDifferenceWon: '-1200000000', offsetGapWon: '600000000', remainingGapWon: '1200000000', progress: 'PARTIAL', scope: 'ITEM_PLAN_VARIANCE_REFERENCE', scopeNote: '조직·항목 전체 계획 차이의 누계이며 단일 원인 가정의 참고 계산입니다.', transactionAmountVerified: false },
  }
}

/** 최신 판정 대기와 이미 확인한 일부 반영을 동시에 표시하며 서로 덮어쓰지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('insight separates current waiting status from partial progress and shows the remaining plan difference', async function waitingWithProgress() {
  const track = trackData(), before = JSON.stringify(track)
  const html = await renderSummary(track)
  assert.match(html, /현재 확인 상태/); assert.match(html, /확인 대기/)
  assert.match(html, /현재까지 확인된 반영: <b>일부만 반영됨<\/b>/)
  assert.match(html, /남은 계획 차이/); assert.match(html, /12\.00억 원/)
  assert.match(html, /확인된 차이 감소분 6\.00억 원/)
  assert.match(html, /원금액 1,200,000,000원/)
  assert.match(html, /거래별 정산 잔액이나 확정 회수액이 아닙니다/)
  assert.ok(html.indexOf('남은 계획 차이') < html.indexOf('예정월 변경 근거'))
  assert.equal(JSON.stringify(track), before)
})

/** 최초·최신 예정월과 실제 변경 근거를 함께 보존하고 회신 원문은 HTML로 실행하지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('insight preserves original and latest target months with safely rendered change evidence', async function targetHistory() {
  const track = trackData()
  track.targetMonthChanges[0].quote = '<script>일부 반영</script>'
  const html = await renderSummary(track, 'PARTIAL')
  assert.match(html, /최초 예정월<\/dt><dd>2026-10/)
  assert.match(html, /현재 예정월<\/dt><dd>2026-12/)
  assert.match(html, /2026-10 → 2026-12/)
  assert.match(html, /2026-10 회신 · 소명 101/)
  assert.match(html, /&lt;script&gt;일부 반영&lt;\/script&gt;/)
  assert.ok(!html.includes('<script>'))
})

/** 서버가 실제 영 잔여를 반환했을 때만 0으로 표시하며 판정도 서버 값을 따른다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('insight shows confirmed reflection and a real zero without inventing a missing zero', async function realZero() {
  const track = trackData()
  track.balance = { ...track.balance, remainingGapWon: '0', offsetGapWon: '1800000000', progress: 'REFLECTED' }
  const html = await renderSummary(track, 'REFLECTED')
  assert.match(html, /반영 확인/)
  assert.match(html, /원금액 0원/)
  assert.match(html, />0\.00억 원<\/strong>/)
  const missing = await renderSummary({ ...track, balance: { ...track.balance, remainingGapWon: null, offsetGapWon: null, progress: 'UNVERIFIED' } })
  assert.match(missing, /확인 자료 부족/); assert.match(missing, /확인 자료 없음/)
  assert.ok(!missing.includes('0.00억 원'))
})

/** 이전 응답과 알 수 없는 계산 범위에는 잔여액·과거 예정월을 만들어 넣지 않는다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('insight handles legacy and unsupported balance scopes without fabricated amounts or target history', async function olderContract() {
  const legacy = await renderSummary({ claim: { baseMonth: '2026-09', targetMonth: '2026-10' }, statusReason: '확인 중' })
  assert.match(legacy, /이전 기록 없음/)
  assert.match(legacy, /잔여 차이를 계산한 결과가 없습니다/)
  assert.ok(!legacy.includes('예정월 변경 근거') && !legacy.includes('0.00억 원'))
  const track = trackData()
  const unsupported = await renderSummary({ ...track, balance: { ...track.balance, scope: 'UNKNOWN_SCOPE' } })
  assert.ok(!unsupported.includes('12.00억 원') && !unsupported.includes('6.00억 원'))
})

/** 표시 반올림과 원금액을 분리하고 큰 십진 문자열의 정밀도를 보존한다.
 * Args: 없음. Returns: Promise<void>. Raises: 검증 실패. Side Effects: 메모리 SSR만 사용.
 */
test('insight keeps exact decimal source values alongside rounded display', async function exactRemaining() {
  const track = trackData()
  track.balance.remainingGapWon = '12345678901234567890.123456'
  const html = await renderSummary(track)
  assert.match(html, /원금액 12,345,678,901,234,567,890\.123456원/)
  assert.match(html, /123,456,789,012\.35억 원/)
})
