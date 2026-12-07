import { REASON_BY_NAME } from '../format.js'

/**
 * 화면이 쓰는 데이터는 모두 여기서 고른 source 를 거친다(계약은 types.js 의 InsightSource).
 * 실제 API(backend /api/v1/insight)만 쓴다.
 */
const BASE = '/api/v1/insight'   // backend InsightController (docs/development/insight-pipeline.md 6.1)

/** 앱의 인증 요청(store.api)으로 부른다. 스토어는 부를 때 불러와 단위 테스트에서 앱 스토어를 미리 읽지 않는다. */
async function get(path) {
  const { useAppStore } = await import('../../app/live-store.js')
  return useAppStore().api(`${BASE}${path}`)
}

/** 결정 저장 요청(경영기획팀만). 인증·오류 처리는 앱의 api 를 그대로 쓴다. */
async function post(path, body) {
  const { useAppStore } = await import('../../app/live-store.js')
  return useAppStore().api(`${BASE}${path}`, { method: 'POST', body })
}

// 칩은 보고서 4단계에서 사람이 분류한 4종(월정액 추정 Gap · 이연 효과 · 일시적 효과 · 기타 과추정 등)만 그린다.
const chipsOf = tags => (tags || []).filter(name => REASON_BY_NAME[name]).map(name => ({ type: REASON_BY_NAME[name], label: name }))
const cardOf = signal => ({ id: String(signal.id), signalType: signal.signalType, status: signal.status, title: signal.title, chips: chipsOf(signal.tags), orgSummary: signal.orgSummary || '', customTitle: signal.customTitle || '', impact: signal.impact, decision: signal.decision || null })

/** @type {import('./types.js').InsightSource} */
export const apiSource = {
  summary: (period = '6m') => get(`/summary?period=${encodeURIComponent(period)}`),
  // 월간 행은 reviewItemId 로 붙는다(조직 ID·요청 ID 로 조회). org = {id, name, requestId?}
  monthlyMarks: async org => (await get(`/monthly-marks?organizationId=${encodeURIComponent(org.id)}${org.requestId ? `&requestId=${encodeURIComponent(org.requestId)}` : ''}`))
    .map(mark => ({ ...mark, itemKey: String(mark.reviewItemId) })),
  // 기간 안에 분류된 소명과 확인 상태(SIGNAL · KEPT · WAITING · NO_BASE · SKIPPED). 실제 DB 값 그대로.
  checks: async (period = '6m') => (await get(`/checks?period=${encodeURIComponent(period)}`))
    .map(c => ({ ...c, id: String(c.explanationId), reason: REASON_BY_NAME[c.category] || '' })),
  signals: async (period = '6m') => (await get(`/signals?period=${encodeURIComponent(period)}`)).map(cardOf),
  signal: async id => {
    const d = await get(`/signals/${encodeURIComponent(id)}`)
    return {
      ...cardOf(d.card), relatedOrgs: d.relatedOrgs.map(o => ({ id: String(o.organizationId), name: o.name })), itemPath: d.itemPath || '',
      periodText: `${d.card.monthsCount}개월 (${d.periodFrom}~${d.periodTo})`,
      companyImpact: { label: d.card.impact?.kind === 'DEFERRED' ? '이연된 금액' : '기준 대비 월', amountWon: d.card.impact?.amountWon ?? '0' },
      trend: d.trend || { caption: '', months: [], rows: [] }, aiExplanation: d.aiExplanation || '',
      orgRows: (d.orgRows || []).map(r => ({ ...r, orgId: String(r.organizationId ?? r.orgId) })),
      evidences: d.evidences.map(e => ({ orgName: e.orgName, month: e.month, text: e.quote || '', role: e.role, similarity: e.similarity,
        category: e.category, explanationId: e.explanationId, organizationId: e.organizationId })),
      decisions: d.decisions || [], track: d.track || null, runId: d.runId, explanationSource: d.explanationSource || 'rule',
    }
  },
  /** 추적 제외(메모 선택). 서버가 같은 건의 중복 요청을 한 번만 저장한다. 판정 status 는 바꾸지 않는다. */
  excludeSignal: (id, memo = '') => post(`/signals/${encodeURIComponent(id)}/exclusion`, { memo }),
  /** 추적 건 제목을 고친다(빈 값 = 자동 제목으로 되돌리기). Returns: 저장된 제목 또는 ''. */
  retitleSignal: async (id, title) => (await post(`/signals/${encodeURIComponent(id)}/title`, { title }))?.title || '',
  /** 소명이 들어 있는 승인본의 아카이브 바로가기 정보(제출 ID 등). 찾지 못하면 null. 읽기 전용 검색이며 인용문 앞 몇 단어로 좁힌다. */
  archiveHit: async ({ organizationId, month, explanationId, quote }) => {
    const [year, mm] = String(month || '').split('-').map(Number)
    if (!organizationId || !year || !mm) return null
    const { useAppStore } = await import('../../app/live-store.js')
    const words = String(quote || '').split(/\s+/).filter(Boolean).slice(0, 3).join(' ')
    for (const q of words ? [words, ''] : ['']) {
      const params = new URLSearchParams({ organizationId: String(organizationId), year: String(year), month: String(mm), limit: '50' })
      if (q) params.set('q', q)
      const found = (await useAppStore().api(`/api/v1/archive/explanations?${params}`))?.items?.find(hit => String(hit.explanationId) === String(explanationId))
      if (found) return found
    }
    return null
  },
  /** 담당자가 계속 추적하기로 한다(확인 필요 → 진행 중). 판정 status 는 바꾸지 않는다. */
  trackSignal: id => post(`/signals/${encodeURIComponent(id)}/tracking`),
  /** 계속 추적 중이던 건을 확인 필요로 옮긴다. 결정 이력이 없으면 null. */
  reviewSignal: id => post(`/signals/${encodeURIComponent(id)}/review`),
  /** 담당자가 "확인 완료"로 처리한다(추적 제외와 다름). 제외했던 건도 바로 옮길 수 있다. */
  completeSignal: (id, memo = '') => post(`/signals/${encodeURIComponent(id)}/completion`, { memo }),
  /** 추적 재개(제외·확인 완료한 건을 다시 연다). 해당 기록이 없으면 null. 이전 결정 이력은 남는다. */
  resumeSignal: id => post(`/signals/${encodeURIComponent(id)}/resumption`),
}

export const source = apiSource
