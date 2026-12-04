/**
 * 독립 Agent API에 같은 출처의 쿠키로 요청하고 오류를 안전한 메시지로 바꾼다.
 * Args: path(허용된 /api 경로), options(method/body/headers/signal/timeoutMs/responseType).
 * Returns: JSON 응답 또는 null. responseType=blob은 blob과 headers를 반환한다.
 * Raises: HTTP·연결·시간 초과 오류. 오류 객체의 status와 code로 종류를 구분한다.
 * Side Effects: 같은 출처의 API 요청. 토큰을 브라우저 저장소에 쓰지 않는다.
 */
/**
 * 앱이 열린 경로를 API 앞에 붙인다. 같은 도메인 하위 경로(/pl-agent/)에 배포해도 본 서비스 /api와 겹치지 않는다.
 * Args: pathname 현재 경로(기본 location.pathname). Returns: '/pl-agent' 또는 루트면 ''. Raises: 없음. Side Effects: 없음.
 */
export function basePath(pathname = globalThis.location?.pathname || '/') {
  const directory = pathname.endsWith('/') ? pathname : pathname.slice(0, pathname.lastIndexOf('/') + 1);
  return directory.replace(/\/+$/, '');
}

export async function request(path, options = {}) {
  if (typeof path !== 'string' || !path.startsWith('/api/') || path.startsWith('//')) {
    throw new Error('허용되지 않은 API 경로입니다.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(abortRequest, options.timeoutMs ?? 60000);
  /**
   * 요청의 제한 시간이 지나면 연결을 중단한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 현재 요청 AbortController를 중단한다.
   */
  function abortRequest() { controller.abort(); }
  /**
   * 호출자가 취소한 요청을 네트워크에 전달한다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 현재 요청 AbortController를 중단한다.
   */
  function abortFromCaller() { controller.abort(options.signal?.reason); }
  if (options.signal?.aborted) abortFromCaller();
  options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  try {
    const headers = { Accept: 'application/json', ...options.headers };
    const init = { method: options.method ?? 'GET', credentials: 'same-origin', cache: 'no-store', headers, signal: controller.signal };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    const response = await fetch(basePath() + path, init);
    if (response.ok && options.responseType === 'blob') return { blob: await response.blob(), headers: response.headers };
    const raw = await response.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch {
      if (response.ok) throw new Error('서버 응답 형식을 확인할 수 없습니다. 연결 주소를 확인해 주세요.');
    }
    if (!response.ok) {
      const detail = data?.detail;
      const message = typeof detail === 'string' ? detail : detail?.message;
      const error = new Error(message || (response.status === 401 ? '업무 계정을 다시 연결해 주세요.' : response.status === 403 ? '경영기획팀·경영진 계정으로만 사용할 수 있습니다.' : `요청을 완료하지 못했습니다. (HTTP ${response.status})`));
      error.status = response.status;
      error.code = typeof detail?.code === 'string' ? detail.code : 'API_ERROR';
      throw error;
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError' && !options.signal?.aborted) {
      throw new Error('서버 응답을 기다리는 시간이 지났습니다. 다시 시도해 주세요.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abortFromCaller);
  }
}
