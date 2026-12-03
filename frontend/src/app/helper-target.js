import { ref } from 'vue'

/** 셀장고 헬퍼가 화면에 보내는 목적지 요청. 이동한 화면(또는 이미 열린 화면)이 자기 상태를 바꾸는 핸들러로 처리하고 비운다.
 * { page, id, nonce, ...params }. nonce가 매번 달라 같은 목적지를 다시 눌러도 화면이 반응한다. */
export const helperTarget = ref(null)
let seq = 0

/** 목적지를 요청한다. Args: target {page, id, ...}. Returns: 요청 객체. Side Effects: 반응형 상태 갱신. */
export function requestHelperTarget(target) {
  helperTarget.value = { ...target, nonce: ++seq, at: Date.now() }
  return helperTarget.value
}

/** 화면이 요청을 처리했을 때 비운다(같은 요청만). Args: request 처리한 요청. */
export function settleHelperTarget(request) {
  if (helperTarget.value && request && helperTarget.value.nonce === request.nonce) helperTarget.value = null
}

const FRESH_MS = 10000
/** 요청이 아직 유효한지(헬퍼가 보낸 지 10초 이내). 오래된 요청이 나중의 화면 진입에 끼어들지 않게 한다. */
export function helperTargetFresh(request, now = Date.now()) {
  return !!request && now - request.at <= FRESH_MS
}
