/**
 * 화면이 쓰는 데이터는 모두 여기서 고른 source 를 거친다(계약은 types.js 의 InsightSource).
 * 실제 API(backend /api/v1/insight)만 쓴다.
 */
const BASE = '/api/v1/insight'   // backend InsightController (docs/development/insight-pipeline.md 6.1)

/** 앱의 인증 요청(store.api)으로 부른다. 스토어는 부를 때 불러와 테스트·mock 모드에서는 읽지 않는다. */
async function get(path) {
  const { usePrototypeStore } = await import('../../prototype/live-store.js')
  return usePrototypeStore().api(`${BASE}${path}`)
}

// 03-2 칩은 사람이 분류한 이연 효과·일시적 효과 두 가지만 그린다(그 밖의 태그는 칩 없음).
const CHIP_TYPES = { '이연 효과': 'DEFERRAL', '일시적 효과': 'TEMPORARY' }
const chipsOf = tags => (tags || []).filter(name => CHIP_TYPES[name]).map(name => ({ type: CHIP_TYPES[name], label: name }))
const cardOf = signal => ({ id: String(signal.id), signalType: signal.signalType, title: signal.title, chips: chipsOf(signal.tags), orgSummary: signal.orgSummary || '', impact: signal.impact })

/** @type {import('./types.js').InsightSource} */
export const apiSource = {
  summary: (period = '6m') => get(`/summary?period=${encodeURIComponent(period)}`),
  // 월간 행은 reviewItemId 로 붙는다(조직 ID·요청 ID 로 조회). org = {id, name, requestId?}
  monthlyMarks: async org => (await get(`/monthly-marks?organizationId=${encodeURIComponent(org.id)}${org.requestId ? `&requestId=${encodeURIComponent(org.requestId)}` : ''}`))
    .map(mark => ({ ...mark, itemKey: String(mark.reviewItemId) })),
  signals: async (period = '6m') => (await get(`/signals?period=${encodeURIComponent(period)}`)).map(cardOf),
  signal: async id => {
    const d = await get(`/signals/${encodeURIComponent(id)}`)
    return {
      ...cardOf(d.card), relatedOrgs: d.relatedOrgs.map(o => ({ id: String(o.organizationId), name: o.name })), itemPath: d.itemPath || '',
      periodText: `${d.card.monthsCount}개월 (${d.periodFrom}~${d.periodTo})`,
      companyImpact: { label: d.card.impact?.kind === 'DEFERRED' ? '이연된 금액' : '기준 대비 월', amountWon: d.card.impact?.amountWon ?? '0' },
      trend: d.trend || { caption: '', months: [], rows: [] }, aiExplanation: d.aiExplanation || '',
      orgRows: (d.orgRows || []).map(r => ({ ...r, orgId: String(r.organizationId ?? r.orgId) })),
      evidences: d.evidences.map(e => ({ orgName: e.orgName, month: e.month, text: e.quote || '' })),
    }
  },
}

export const source = apiSource
