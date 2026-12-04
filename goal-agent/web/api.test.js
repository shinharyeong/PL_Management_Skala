import test from 'node:test';
import assert from 'node:assert/strict';
import { basePath, request } from './api.js';

/**
 * 같은 출처 쿠키 요청과 JSON 직렬화를 확인한다.
 * Args: t(Node 테스트 컨텍스트). Returns: Promise<void>.
 * Raises: assertion 오류. Side Effects: 테스트 범위의 fetch 모의 호출.
 */
async function sameOriginCookie(t) {
  const calls = [];
  /**
   * 네트워크 요청을 캡처하고 JSON을 반환한다.
   * Args: url, options(fetch 입력). Returns: Promise<Response>.
   * Raises: 없음. Side Effects: 호출 목록 메모리 추가.
   */
  async function fetchResult(url, options) { calls.push({ url, options }); return new Response(JSON.stringify({ id: 'a1' }), { headers: { 'Content-Type': 'application/json' } }); }
  t.mock.method(globalThis, 'fetch', fetchResult);
  assert.deepEqual(await request('/api/analyses', { method: 'POST', body: { targetProfitEok: '1070' } }), { id: 'a1' });
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.equal(JSON.parse(calls[0].options.body).targetProfitEok, '1070');
}
test('동일 출처 쿠키를 사용하고 브라우저 토큰 헤더를 만들지 않는다', sameOriginCookie);

/**
 * 외부 URL로의 API 호출을 네트워크 전에 거부한다.
 * Args: t(Node 테스트 컨텍스트). Returns: Promise<void>.
 * Raises: assertion 오류. Side Effects: 테스트 모의 fetch 설치.
 */
async function rejectExternalPaths(t) {
  /**
   * 도달하면 실패해야 하는 외부 호출이다.
   * Args: 없음. Returns: 없음. Raises: Error. Side Effects: 없음.
   */
  function neverFetch() { throw new Error('must not fetch'); }
  t.mock.method(globalThis, 'fetch', neverFetch);
  await assert.rejects(request('https://example.invalid/api/secrets'), /허용되지/);
  await assert.rejects(request('//example.invalid/api/data'), /허용되지/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
}
test('외부 주소와 프로토콜 상대 경로를 허용하지 않는다', rejectExternalPaths);

/**
 * 서버의 권한 오류를 의미 있는 메시지와 상태로 유지한다.
 * Args: t(Node 테스트 컨텍스트). Returns: Promise<void>.
 * Raises: assertion 오류. Side Effects: 모의 HTTP 응답.
 */
async function preserveApiError(t) {
  /**
   * 역할 검증 실패 응답을 만든다.
   * Args: 없음. Returns: Promise<Response>. Raises: 없음. Side Effects: 없음.
   */
  async function forbidden() { return new Response(JSON.stringify({ detail: { code: 'PLANNER_REQUIRED', message: '경영기획팀 권한이 필요합니다.' } }), { status: 403 }); }
  t.mock.method(globalThis, 'fetch', forbidden);
  await assert.rejects(request('/api/analyses'), { status: 403, code: 'PLANNER_REQUIRED', message: '경영기획팀 권한이 필요합니다.' });
}
test('권한 오류를 빈 목록이나 가상 숫자로 바꾸지 않는다', preserveApiError);

/**
 * 파일 응답의 버전 헤더와 인증 오류를 JSON 요청과 동일하게 유지한다.
 * Args: t(Node 테스트 컨텍스트). Returns: Promise<void>.
 * Raises: assertion 오류. Side Effects: 메모리 HTTP 대역만 사용한다.
 */
async function binaryRevisionAndError(t) {
  let fail = false;
  /**
   * 인증된 파일 또는 세션 만료 응답을 제공한다.
   * Args: 없음. Returns: Promise<Response>. Raises: 없음. Side Effects: 없음.
   */
  async function fetchBinary() {
    if (fail) return new Response(JSON.stringify({ detail: { code: 'SESSION_EXPIRED', message: '다시 로그인해 주세요.' } }), { status: 401 });
    return new Response(new Uint8Array([80, 75, 3, 4]), { headers: { 'X-Analysis-Revision': '4' } });
  }
  t.mock.method(globalThis, 'fetch', fetchBinary);
  const result = await request('/api/analyses/a/template-export', { method: 'POST', body: { expectedRevision: 4 }, responseType: 'blob' });
  assert.equal(result.headers.get('X-Analysis-Revision'), '4'); assert.equal(result.blob.size, 4);
  fail = true;
  await assert.rejects(request('/api/analyses/a/template-export', { responseType: 'blob' }), { status: 401, code: 'SESSION_EXPIRED' });
}
test('파일 다운로드에서도 분석 버전과 세션 만료 오류를 보존한다', binaryRevisionAndError);

/** 하위 경로(/pl-agent/) 배포에서 API가 본 서비스 /api와 겹치지 않도록 앱 경로를 앞에 붙인다. */
test('basePath keeps API under the page directory', () => {
  assert.equal(basePath('/'), '');
  assert.equal(basePath('/pl-agent/'), '/pl-agent');
  assert.equal(basePath('/pl-agent/index.html'), '/pl-agent');
  assert.equal(basePath('/a/b/'), '/a/b');
});
