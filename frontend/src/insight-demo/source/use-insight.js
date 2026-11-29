import { computed, ref, watch } from 'vue'
import { source } from './insight-source.js'

/** 기존 화면(사이드바·월간 시트·Gap 상세)이 AI 인사이트 데이터를 받아 가는 곳. 모든 값은 source(mock 또는 실제 API)에서 온다. */

const summary = ref(null)
let summaryRequested = false
/** 사이드바 배지용 요약({signalCount}). 한 번만 가져온다. 실패하면 배지를 그리지 않는다. */
export function useInsightSummary() {
  if (!summaryRequested) {
    summaryRequested = true
    source.summary().then(value => { summary.value = value }).catch(() => { summaryRequested = false })
  }
  return summary
}

/** 월간 시트에서 열려는 신호 ID. 기존 라우터가 /insights/:id 를 모르므로 값만 넘기고 /insights 로 이동한다. */
export const pendingSignalId = ref(null)
export function goInsight(signalId) {
  pendingSignalId.value = signalId || null
  location.hash = '#/insights'
}

/** 현재 조직의 AI 표시를 받는다. markOf(row) 는 행의 id 또는 이름이 itemKey 와 같은 표시를 돌려준다(없으면 null). */
export function useMonthlyMarks(getOrg) {
  const marks = ref([])
  let ticket = 0
  watch(() => { const o = getOrg(); return o && (o.id ?? o.name ?? o) }, async () => {
    const org = getOrg()
    const mine = ++ticket
    marks.value = []
    if (!org || (!org.id && !org.name && typeof org !== 'string')) return
    try { const value = await source.monthlyMarks(org); if (mine === ticket) marks.value = value } catch { /* AI 표시는 보조 정보라 실패해도 표를 막지 않는다 */ }
  }, { immediate: true })
  const byKey = computed(() => new Map(marks.value.map(mark => [String(mark.itemKey ?? mark.reviewItemId), mark])))
  // 실제 행 이름은 "제휴상품 · 11월 실적"처럼 뒤에 구분이 붙는다. 먼저 ID·전체 이름, 그다음 " · " 앞 이름으로 찾는다.
  const markOf = row => (row ? byKey.value.get(String(row.id)) || byKey.value.get(row.name) || byKey.value.get(String(row.name ?? '').split(' · ')[0]) || null : null)
  /** 소명 요청 질문 초안: 고른 항목마다 데이터가 준 초안을 이어 붙인다. 초안이 없으면 빈 문자열. */
  const draftFor = items => (items || []).map(item => markOf(item)?.questionDraft).filter(Boolean).join('\n\n')
  return { markOf, draftFor }
}
