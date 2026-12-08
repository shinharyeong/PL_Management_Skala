<script setup>
import { computed } from 'vue'
import PButton from 'primevue/button'
import PTag from 'primevue/tag'
import ReportDataTable from '../components/ReportDataTable.vue'
import { formatMoney } from '../lib/decimal-display.js'
import { exclusionText } from './decision-agent-api.js'
import { useRouter } from 'vue-router'
import { useAppStore } from './live-store.js'
import { workspaceInsights, workflowTarget } from './decision-workspace-insights.js'
const props = defineProps({ response: Object })
const emit = defineEmits(['source'])
const router = useRouter()
/** 소명 검토 대상 조직을 알림과 같은 방식으로 월간 관리 화면에서 연다(요청 연월로 기간을 맞추고 조직 행을 펼침).
 * Args: link 서버 업무 링크. Returns: Promise<void>. Raises: 없음(store.run이 오류 표시). Side Effects: 요청 조회·월간 목록 조회·화면 이동.
 */
async function openWorkflow(link) {
  const target = workflowTarget(link)
  if (!target) return
  const store = useAppStore()   // 누를 때 꺼낸다(보고서 미리보기 테스트는 Pinia 없이 렌더링한다)
  await store.run(async () => {
    const request = await store.api('/api/v1/submission-requests/' + target.requestId)
    store.activeOrg = target.organizationId
    store.notificationTarget = { ...target, year: request?.request.year, month: request?.request.month }
    if (request?.request.year && request?.request.month) store.monthlyPeriod = { year: request.request.year, month: request.request.month }
    await store.loadMonthly()
    await router.push({ name: 'monthly' })
  })
}
/** 현재 기준에서 검증된 심층 자료를 반환한다.
 * Args: 없음. Returns: 관찰 배열. Raises: 없음. Side Effects: 없음.
 */
function currentInsights() { return workspaceInsights(props.response) }
const insights = computed(currentInsights)
/** 서버 계산 금액의 정밀도를 유지하며 억원으로 표시한다.
 * Args: value 원 단위 문자열. Returns: 억원 또는 대시. Raises: 없음. Side Effects: 계산·반올림 없음.
 */
function money(value) { return value == null ? '—' : `${formatMoney(value, 'HUNDRED_MILLION')}억` }
/** 가정별 계산과 제외 사유를 같은 행에 연결한다.
 * Args: data 가정 계산 응답. Returns: 표 계약. Raises: 없음. Side Effects: 합산·검증 재수행 없음.
 */
function scenarioTable(data) {
  const rows = []
  for (const effect of data.result.effects || []) {
    const candidate = data.candidates.find(matchesCandidate)
    /** 효과가 참조한 후보를 찾는다.
     * Args: item 후보. Returns: ID 일치 여부. Raises: 없음. Side Effects: 없음.
     */
    function matchesCandidate(item) { return item.id === effect.candidateId }
    rows.push([candidate?.title || '가정 이름 확인 필요', money(effect.netEffectWon), effect.included ? '조건부 반영' : exclusionText(effect.exclusionReasons)])
  }
  return { table: { columns: ['검토 가정', '추가 이익', '계산 판단'], rows } }
}
/** 여러 기간에 다시 나타난 저장 분류를 원인 확정과 구분해 표시한다.
 * Args: data 반복 소명 응답. Returns: 표 계약. Raises: 없음. Side Effects: 새 분류·인과 추정 없음.
 */
function repetitionTable(data) {
  const rows = []
  for (const item of data.repetitions || []) rows.push([item.organizationName, item.itemName, item.categoryName || '분류명 확인 필요', String(item.periodCount)])
  return { table: { columns: ['조직', '손익 항목', '저장된 소명 분류', '확인된 기간 수'], rows } }
}
/** 조회된 업무 건수를 원본 상태 의미대로 표에 연결한다.
 * Args: data 업무 현황 응답. Returns: 표 계약. Raises: 없음. Side Effects: 지연·미회신 재판단 없음.
 */
function workflowTable(data) {
  const rows = []
  for (const item of data.organizations || []) rows.push([item.organizationName, String(item.requestedCount ?? '—'), String(item.waitingReplyCount ?? '—'), String(item.reviewNeededCount ?? '—'), String(item.acceptedCount ?? '—')])
  return { table: { columns: ['조직', '요청', '회신 대기', '검토 필요', '수락'], rows } }
}
/** 상세 조회의 현재 페이지 증빙만 표에 연결한다.
 * Args: data 소명 상세. Returns: 표 계약. Raises: 없음. Side Effects: 원본 금액 계산 없음.
 */
function evidenceTable(data) {
  const rows = []
  for (const item of data.evidence || []) rows.push([item.sourceSheet || '—', item.sourceCell || '—', item.account || '—', item.description || '—', money(item.amount)])
  return { table: { columns: ['시트', '셀', '계정', '내역', '금액'], rows } }
}
/** 보고서의 동일 실행 원문을 연다.
 * Args: id 관찰 ID. Returns: 없음. Raises: 없음. Side Effects: source 이벤트만 발생한다.
 */
function openSource(id) { emit('source', id) }
</script>
<template>
  <section v-for="insight in insights" :key="insight.id" class="workspace-insight" :aria-label="insight.label">
    <header><h3>{{ insight.label }}</h3><PButton label="조회 근거" icon="pi pi-external-link" text size="small" @click="openSource(insight.id)" /></header>
    <template v-if="insight.tool === 'scenario_simulate'"><PTag value="검증 전 가정 · 조건부 계산" severity="warn" /><p>입력한 가정이 실현될 경우의 계산입니다. 확인된 개선 효과와 구분하며 추진 승인을 의미하지 않습니다.</p><div class="insight-metrics"><div><span>기준 전망</span><strong>{{ money(insight.data.result.baselineProfitWon) }}</strong></div><div><span>가정 반영 전망</span><strong>{{ money(insight.data.result.conditionalOutlookWon) }}</strong></div><div class="insight-metrics__gap"><span>조건부 잔여 Gap</span><strong>{{ money(insight.data.result.conditionalGapWon) }}</strong></div></div><ReportDataTable :data="scenarioTable(insight.data)" /><details v-if="insight.data.result.warnings?.length"><summary>계산 조건 확인</summary><ul><li v-for="warning in insight.data.result.warnings" :key="warning">{{ warning }}</li></ul></details></template>
    <template v-else-if="insight.tool === 'explanation_detail'">
      <div class="insight-meta" aria-label="조회한 소명 범위">
        <span>소명 이력 <strong>{{ insight.data.roundCount }}건</strong></span>
        <span>비교 항목 <strong>{{ insight.data.comparisonRowCount }}건</strong></span>
        <span>원본 증빙 <strong>{{ insight.data.evidenceCount }}건</strong></span>
      </div>
      <details class="insight-dossier">
        <summary>조직 회신 원문과 증빙 보기</summary>
        <div class="insight-quote"><span>조직 회신 원문</span><p class="insight-answer">{{ insight.data.selectedExplanation.answer || '회신 원문이 없습니다.' }}</p></div>
        <p v-if="insight.data.selectedExplanation.reviewNote" class="insight-review-note"><strong>검토 의견</strong>{{ insight.data.selectedExplanation.reviewNote }}</p>
        <div v-if="insight.data.evidence?.length" class="insight-table"><ReportDataTable :data="evidenceTable(insight.data)" /></div>
      </details>
      <p v-if="insight.data.nextOffset != null" class="insight-missing"><i class="pi pi-info-circle" aria-hidden="true" />증빙 일부를 표시했습니다. 남은 증빙도 확인해 달라고 요청할 수 있습니다.</p>
      <button v-if="workflowTarget(insight.data.link)" type="button" class="insight-work-link" @click="openWorkflow(insight.data.link)">소명 검토 화면 열기 <i class="pi pi-arrow-up-right" aria-hidden="true" /></button>
    </template>
    <template v-else-if="insight.tool === 'explanation_trends'"><p>같은 조직·손익 항목·저장된 소명 분류가 여러 기간에 나타난 경우입니다. 같은 원인이나 향후 개선 효과로 확정하지 않습니다.</p><ReportDataTable v-if="insight.data.repetitions.length" :data="repetitionTable(insight.data)" /><p v-else>현재 페이지에서 여러 기간에 반복된 저장 분류가 확인되지 않았습니다.</p><p v-if="insight.data.complete === false" class="insight-missing">일부 기간이나 항목의 자료가 충분하지 않습니다. 조회 범위 밖까지 반복 여부를 일반화할 수 없습니다.</p><details><summary>기간별 조회 범위</summary><ul><li v-for="period in insight.data.periods" :key="`${period.year}-${period.month}`">{{ period.year }}년 {{ period.month }}월 · {{ period.masterLabel || '확정본 확인 필요' }} · {{ period.status }}</li></ul></details></template>
    <template v-else-if="insight.tool === 'historical_explanations'"><p>{{ insight.data.fromMonth }} ~ {{ insight.data.toMonth }}의 승인 소명 이력입니다. 이전 수정본과 현재 검토 대상에서 제외된 이력을 포함하며, 같은 사건의 회신 건수를 독립 사건 수로 해석하지 않습니다.</p><p v-if="insight.data.sourceType === 'ANNUAL_PLAN' || insight.data.sourceType === 'ALL_CONFIRMED'">연간계획 확정본의 회신은 해당 연도 계획의 근거입니다. 현재 기준의 실적·추정 소명 및 이익 개선 실적과 구분합니다.</p><p v-if="!insight.data.complete" class="insight-missing">요청한 기간의 확정본이나 조직 원천이 일부 없습니다. 확인한 범위의 원문만 표시합니다.</p><details v-if="insight.data.annualPeriods?.length"><summary>연간계획 확정본 확인 범위</summary><ul><li v-for="period in insight.data.annualPeriods" :key="period.year">{{ period.year }}년 · <template v-if="period.masterId">확정 {{ period.seq }}차 · 원천 ID {{ period.masterId }} · </template>{{ period.complete ? '요청 조직 원천 확인' : '확정본 또는 조직 원천 일부 미확인' }}</li></ul></details></template>
    <template v-else-if="insight.tool === 'workflow_status'"><p>{{ insight.data.year }}년 {{ insight.data.month }}월의 현재 업무 상태입니다. 고정한 손익 전망과 달리 회신·검토 진행에 따라 바뀔 수 있습니다.</p><ReportDataTable v-if="insight.data.organizations.length" :data="workflowTable(insight.data)" /><p v-else>조회한 범위에 해당하는 업무 항목이 없습니다.</p><div class="insight-work-links"><template v-for="item in insight.data.organizations" :key="item.organizationId"><button v-if="workflowTarget(item.link)" type="button" class="insight-work-link" @click="openWorkflow(item.link)">{{ item.organizationName }} 업무 확인 <i class="pi pi-arrow-up-right" aria-hidden="true" /></button></template></div><p>요청 전달·소명 수락·승인은 업무 화면에서 내용을 확인한 뒤 직접 실행합니다.</p></template>
    <template v-if="['historical_explanations', 'explanation_trends'].includes(insight.tool)">
      <p v-if="Number.isSafeInteger(insight.data.total)" class="insight-page-scope">현재 원문 페이지 {{ insight.data.returned }}건 / 해당 범위 전체 {{ insight.data.total }}건<span v-if="insight.data.hasMore"> · 다음 페이지 있음</span>. 기간 자료의 존재와 원문 전체 검토는 구분합니다.</p>
      <details v-if="insight.explanationRows.length" class="insight-dossier"><summary>조직 회신과 기록된 검토 의견 {{ insight.explanationRows.length }}건 보기</summary>
        <section v-for="row in insight.explanationRows" :key="row.id" class="insight-history-row">
          <h4>{{ row.label }}</h4><p class="insight-history-meta">{{ row.year }}년 {{ row.month }}월 · {{ row.comparisonLabel }}<template v-if="typeof row.isLatestSubmission === 'boolean'"> · {{ row.isLatestSubmission ? '해당 기간 최신 확정 제출본' : '이전 수정본의 소명 이력' }}</template><template v-if="row.active === false"> · 현재 검토 대상에서 제외된 이력</template></p>
          <p v-if="row.provenanceLabel" class="insight-history-meta">{{ row.provenanceLabel }}</p>
          <div class="insight-quote"><span>조직 회신 원문</span><p class="insight-answer">{{ row.answer }}</p></div>
          <p v-if="row.reviewNote" class="insight-review-note"><strong>{{ row.reviewerRole === 'PLANNER' ? '기획팀 기록 의견' : '기록된 검토 의견' }}</strong>{{ row.reviewNote }}</p><p v-else class="insight-review-note">연결된 검토 의견이 확인되지 않았습니다.</p>
          <p v-if="row.inheritedReview" class="insight-review-note"><strong>이전 소명 검토 의견 · 원소명 {{ row.inheritedReview.sourceExplanationId }}</strong>{{ row.inheritedReview.reviewNote }}<br><small>{{ row.inheritedReview.reviewedAt }}<template v-if="row.inheritedReview.reviewerName"> · {{ row.inheritedReview.reviewerName }}</template></small></p>
        </section>
      </details>
    </template>
  </section>
</template>
<style scoped>
.workspace-insight{padding:24px 0 28px;margin:0;border-top:1px solid #dae4e1;color:#263b2b;min-width:0}
.workspace-insight>header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px}
.workspace-insight h3{font-size:20px!important;font-weight:750;line-height:1.4;margin:0;letter-spacing:-.035em}
.workspace-insight header>button{font-size:13px;white-space:nowrap;flex-shrink:0}
.workspace-insight>p{font-size:15px;line-height:1.8;color:#5c6b6a;margin:12px 0 20px;max-width:74ch;word-break:keep-all;overflow-wrap:anywhere}
.workspace-insight :deep(.p-tag){font-size:12px;margin:0;padding:5px 9px}
.insight-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:#dce6e2;border:1px solid #dce6e2;border-radius:10px;overflow:hidden;margin:0 0 22px}
.insight-metrics>div{padding:20px 22px;background:#f2f8f5;min-width:0}
.insight-metrics span{display:block;font-size:13px;line-height:1.5;color:#627770;font-weight:600}
.insight-metrics strong{display:block;font-size:clamp(23px,2.6vw,34px);font-weight:750;letter-spacing:-.045em;line-height:1.45;overflow-wrap:anywhere;margin-top:8px;font-variant-numeric:tabular-nums}
.insight-metrics .insight-metrics__gap{background:#fff3e0}.insight-metrics__gap strong{color:#a35500}
.insight-table{min-width:0;overflow-x:auto}
.workspace-insight :deep(th){font-size:13px!important;line-height:1.6!important;padding:12px 14px!important;font-weight:650!important;color:#5a6968!important}
.workspace-insight :deep(td){font-size:14px!important;line-height:1.65!important;padding:13px 14px!important;color:#35433b!important}
.workspace-insight details{font-size:14px;line-height:1.8;color:#5b6f6c;margin:16px 0 0;border:1px solid #dce8e2;border-radius:8px;background:#fafcfb;overflow:hidden}
.workspace-insight details>summary{cursor:pointer;padding:13px 16px;font-weight:600;color:#395753;min-height:48px}
.workspace-insight details[open]>summary{border-bottom:1px solid #dce8e2;margin-bottom:16px}
.workspace-insight details>ul{margin:0;padding:0 28px 18px 34px;display:grid;gap:8px}
.insight-dossier>.insight-table{padding:0 16px 16px}
.insight-quote{margin:0 16px 16px;padding:15px 18px;background:#e9f4ee;border-left:3px solid #6a9787;border-radius:0 6px 6px 0}
.insight-quote>span{display:block;font-size:12px;font-weight:700;color:#4f7269;margin-bottom:7px}
.insight-answer{font-size:16px!important;line-height:1.85;white-space:pre-wrap;color:#263b2b;margin:0;word-break:keep-all;overflow-wrap:anywhere}
.insight-review-note{font-size:15px;line-height:1.8;margin:0 16px 18px;color:#506863;white-space:pre-wrap;overflow-wrap:anywhere}
.insight-review-note strong{display:block;font-size:12px;color:#647d73;margin-bottom:4px}
.insight-history-row{padding:0 0 16px;margin:0 0 16px;border-bottom:1px solid #dce8e2}.insight-history-row:last-child{border-bottom:0;margin-bottom:0}.insight-history-row h4{font-size:15px;line-height:1.7;margin:0 16px 5px}.insight-history-meta{font-size:12px;line-height:1.7;color:#627770;margin:0 16px 12px}.insight-page-scope{font-size:13px!important}
.insight-meta{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 16px}
.insight-meta>span{display:flex;align-items:center;gap:10px;font-size:13px;color:#6a8078;padding:10px 13px;background:#f0f6f3;border-radius:6px}
.insight-meta strong{font-size:17px;font-weight:700;color:#2d4a44;font-variant-numeric:tabular-nums}
.insight-work-links{display:flex;flex-wrap:wrap;gap:10px 20px;margin:18px 0 0}
.insight-work-link{border:0;background:none;cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;gap:10px;font-size:14px;font-weight:600;color:#0e8448;line-height:1.6;text-decoration:none;padding:10px 0;min-height:44px}
.insight-work-link:hover{color:#0b6f3c;text-decoration:none}.insight-work-link i{font-size:11px}
.workspace-insight p.insight-missing{display:flex;align-items:flex-start;gap:9px;font-size:14px!important;line-height:1.8;color:#a35500!important;padding:14px 16px;background:#fff3e0;border:1px solid #f5cf99;border-radius:7px;margin:16px 0!important;word-break:keep-all;overflow-wrap:anywhere;max-width:none}
.insight-missing>i{margin-top:5px;flex-shrink:0}
@media(max-width:600px){.workspace-insight{padding:21px 0 24px}.workspace-insight h3{font-size:18px!important}.workspace-insight header>button{font-size:12px}.insight-metrics{grid-template-columns:1fr}.insight-metrics>div{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:15px 16px}.insight-metrics strong{font-size:25px;margin:0;max-width:65%;text-align:right}.workspace-insight>p{font-size:14px;line-height:1.8}.insight-meta{gap:7px}.insight-meta>span{padding:8px 10px;font-size:12px}.insight-meta strong{font-size:15px}.workspace-insight :deep(th){font-size:12px!important;padding:10px!important}.workspace-insight :deep(td){font-size:13px!important;padding:11px 10px!important}.insight-dossier>.insight-table{padding:0 10px 12px}.insight-quote{margin:0 12px 14px;padding:13px 14px}.insight-answer{font-size:15px!important}.workspace-insight p.insight-missing{font-size:13px!important}}
@media print{.workspace-insight{break-inside:avoid}.insight-dossier>summary{font-size:13px}.insight-dossier:not([open])>:not(summary){display:block!important}}
</style>
