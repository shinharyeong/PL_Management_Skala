import { onBeforeUnmount, shallowRef, toValue, watchEffect } from 'vue'

/** 현재 열린 화면이 실제로 표시하는 조회 조건. 브라우저 메모리에만 유지한다. */
export const helperScreenContext = shallowRef(null)
let currentOwner = null

/** 화면의 선택 조건을 헬퍼에 공유하고 화면 종료 시 해제한다.
 * Args: page 라우트 이름 또는 이름을 반환하는 getter, getSnapshot 현재 화면 조건 getter.
 * Returns: 없음. Raises: getSnapshot에서 발생한 오류는 Vue 오류 처리기로 전달한다.
 * Side Effects: 반응형 조건을 관찰하고 helperScreenContext만 갱신한다. HTTP·저장 동작은 없다.
 */
export function useHelperScreenContext(page, getSnapshot) {
  const owner = Symbol('helper-screen')
  currentOwner = owner

  /** 이 화면이 현재 소유자일 때 표시 조건을 복사해 게시한다. 확정하지 않은 조건은 채우지 않는다.
   * Args: 없음. Returns: 없음. Raises: getSnapshot 오류.
   * Side Effects: 현재 공유 조건을 메모리에서 변경한다.
   */
  function publish() {
    const snapshot = getSnapshot()
    if (currentOwner !== owner) return
    helperScreenContext.value = snapshot ? Object.freeze({ ...snapshot, page: toValue(page) }) : null
  }

  const stop = watchEffect(publish, { flush: 'sync' })

  /** 종료된 화면의 관찰과 공유 조건을 해제한다. 다음 화면의 조건은 지우지 않는다.
   * Args: 없음. Returns: 없음. Raises: 없음.
   * Side Effects: 관찰을 중단하고 이 화면이 소유한 공유 조건만 비운다.
   */
  function release() {
    stop()
    if (currentOwner !== owner) return
    currentOwner = null
    helperScreenContext.value = null
  }

  onBeforeUnmount(release)
}
