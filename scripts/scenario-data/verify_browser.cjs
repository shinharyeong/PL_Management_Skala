/** 같은 로컬 origin의 조회와 저장 없는 보고서 데이터·내보내기 POST만 허용한다.
 * Args: method 요청 메서드, url 요청 URL, base 검증 대상 origin.
 * Returns: 허용 여부. Raises: TypeError 잘못된 URL. Side Effects: 없음.
 */
function allowsReadRequest(method, url, base) {
  const target = new URL(url);
  return target.origin === new URL(base).origin && (
    ['GET', 'HEAD'].includes(method) || (method === 'POST' &&
      ['/api/v1/report/data', '/api/v1/report/export'].includes(target.pathname)));
}

/** 실제 화면의 인사이트·보고서 목록을 읽기 요청만으로 검사한다.
 * Args: 없음. Returns: 없음. Raises: UI/API/검증 실패.
 * Side Effects: 로컬 개발 인증과 승인된 임시 경로 스크린샷 2개. DB 변경·모델 실행 없음.
 */
async function main() {
  process.env.TMPDIR = '/private/tmp/pl-agent-verification/scenario-2026/browser-temp';
  require('node:fs').mkdirSync(process.env.TMPDIR, { recursive: true });
  const { chromium } = require('/private/tmp/pl-agent-verification/browser/node_modules/playwright');
  const assert = require('node:assert/strict');
  const base = 'http://127.0.0.1:5174';
  const response = await fetch(base + '/api/v1/dev/sessions', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ email: 'kim.plan@sk.com' }) });
  assert.equal(response.status, 201);
  const credential = await response.json();
  const browser = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const errors = [], failed = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      if (new URL(response.url()).pathname.startsWith('/api/') && response.status() >= 400)
        failed.push({ path: new URL(response.url()).pathname, status: response.status() });
    });
    page.on('requestfailed', request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/')) failed.push({ path, error: request.failure()?.errorText || 'NETWORK_FAILED' });
    });
    await page.addInitScript(credential => {
      sessionStorage.setItem('management-session-v1', JSON.stringify({ token: credential.token, expiresAt: credential.expiresAt }));
    }, credential);
    await page.route('**/api/**', route => {
      const request = route.request();
      if (!allowsReadRequest(request.method(), request.url(), base))
        return route.abort('blockedbyclient');
      return route.continue();
    });
    await page.goto(base + '/prototype.html#/insights');
    await page.locator('.insight-signal').first().waitFor({ timeout: 30000 });
    const inProgressCount = await page.locator('.insight-signal').count();
    await page.getByRole('button', { name: /^반영 완료\s+\d+$/ }).click();
    await page.locator('.insight-signal').filter({ hasText: '미디어사업부' }).first().click();
    await page.locator('.insight-detail').getByText('반영 확인', { exact: true }).first().waitFor();
    const detail = await page.locator('.insight-detail').innerText();
    assert.ok(detail.includes('남은 계획 차이'));
    const remaining = page.locator('.insight-detail .tracking-summary__remaining > strong');
    assert.match((await remaining.innerText()).trim(), /^0(?:\.0{1,2})?\s*억\s*원$/);
    assert.equal(await remaining.getAttribute('title'), '원금액 0원');
    assert.ok(detail.includes('OTT-2026-09-A'));
    await page.screenshot({ path: '/private/tmp/pl-agent-verification/scenario-2026/insight-live.png', fullPage: true });
    const count = await page.locator('.insight-signal').count();
    await page.goto(base + '/prototype.html#/reports');
    await page.getByText('SCN26-OTT-20261130 · 월간 손익', { exact: false }).first().waitFor({ timeout: 30000 });
    for (const name of ['SCN26-OTT-20261130 · 월간 손익', 'SCN26-OTT-20261130 · 이연 검토 원문',
      'SCN26-OTT-20261130 · 경영진 월간 검토', 'SCN26-OTT-20261130 PDF 추출 손익 검토']) {
      await page.locator('.rs-saved').filter({ hasText: name }).waitFor({ state: 'visible', timeout: 30000 });
    }
    await page.screenshot({ path: '/private/tmp/pl-agent-verification/scenario-2026/report-templates-live.png', fullPage: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(failed, []);
    console.log(JSON.stringify({ status: 'PASSED', inProgressCards: inProgressCount, completedCards: count, ottClosed: true, templatesVisible: true, errors, failed }));
  } finally {
    await browser.close();
  }
}

module.exports = { allowsReadRequest };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
