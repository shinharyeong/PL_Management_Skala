import { computed, ref, watch } from 'vue'
import { source } from './insight-source.js'

/** 기존 화면(사이드바·월간 시트·Gap 상세)이 AI 인사이트 데이터를 받아 가는 곳. 모든 값은 source(mock 또는 실제 API)에서 온다. */

/** 관련 화면에서 인증된 사용자가 볼 때만 인사이트 배지 요약을 읽는다.
 * Args: getScope 활성 사용자 식별자 또는 null을 반환하는 getter, loadSummary 실제 읽기 함수.
 * Returns: 현재 사용자의 요약 ref. Raises: 요청 오류는 빈 배지로 처리한다.
 * Side Effects: 활성 범위가 처음 생길 때만 조회하며 화면 이탈·사용자 변경 후 늦은 응답은 버린다.
 */
export function useInsightSummary(getScope = inactiveSummaryScope, loadSummary = source.summary) {
  const summary = ref(null)
  let ticket = 0, loadedScope = null
  /** 현재 활성 사용자에게만 요약을 반영하고 늦게 도착한 이전 조회를 버린다.
   * Args: scope 활성 사용자 또는 null. Returns: Promise<void>. Raises: 요청 오류는 내부 처리.
   * Side Effects: 최초 활성 조회와 해당 사용자 ref 갱신만 수행한다.
   */
  async function loadActiveSummary(scope) {
    const mine = ++ticket
    if (!scope || (scope === loadedScope && summary.value)) return
    summary.value = null
    try {
      const value = await loadSummary()
      if (mine === ticket && getScope() === scope) { summary.value = value; loadedScope = scope }
    } catch { /* 보조 배지 오류가 업무 화면을 막지 않는다. 다시 진입하면 재시도한다. */ }
  }
  watch(getScope, loadActiveSummary, { immediate: true })
  return summary
}

/** 활성 화면이 명시되지 않은 호출에서는 자동 조회하지 않는다.
 * Args: 없음. Returns: null. Raises: 없음. Side Effects: 없음.
 */
function inactiveSummaryScope() { return null }

/** 월간 시트에서 열려는 신호 ID. 기존 라우터가 /insights/:id 를 모르므로 값만 넘기고 /insights 로 이동한다. */
export const pendingSignalId = ref(null)
export function goInsight(signalId) {
  pendingSignalId.value = signalId || null
  location.hash = '#/insights'
}

/** 목적: 조직 또는 제출 요청이 바뀌면 해당 월의 AI 표시를 다시 읽는다.
 * Args: getOrg 조직 ID·이름·requestId 조회 함수. Returns: 행 표시와 질문 초안 조회 함수.
 * Raises: 조회 실패는 빈 표시로 처리한다. Side Effects: 읽기 HTTP 요청과 반응형 상태 갱신. */
export function useMonthlyMarks(getOrg) {
  const marks = ref([]), loading=ref(false), error=ref('')
  let ticket = 0
  async function reload(){
    const org=getOrg(),mine=++ticket
    marks.value=[];error.value='';loading.value=false
    if(!org||(!org.id&&!org.name&&typeof org!=='string'))return
    loading.value=true
    try{const value=await source.monthlyMarks(org);if(mine===ticket)marks.value=value}
    catch(cause){if(mine===ticket)error.value=cause.message||'AI 조회 실패'}
    finally{if(mine===ticket)loading.value=false}
  }
  watch(()=>{const o=getOrg();return o?[o.id??o.name??o,o.requestId??null]:[null,null]},reload,{immediate:true})
  const byKey = computed(() => new Map(marks.value.map(mark => [String(mark.itemKey ?? mark.reviewItemId), mark])))
  // 실제 행 이름은 "제휴상품 · 11월 실적"처럼 뒤에 구분이 붙는다. 먼저 ID·전체 이름, 그다음 " · " 앞 이름으로 찾는다.
  const markOf = row => (row ? byKey.value.get(String(row.id)) || byKey.value.get(row.name) || byKey.value.get(String(row.name ?? '').split(' · ')[0]) || null : null)
  /** 소명 요청 질문 초안: 고른 항목마다 데이터가 준 초안을 이어 붙인다. 초안이 없으면 빈 문자열. */
  const draftFor = items => (items || []).map(item => markOf(item)?.questionDraft).filter(Boolean).join('\n\n')
  return { markOf, draftFor, loading, error, reload }
}
