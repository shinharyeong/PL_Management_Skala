<script setup>
import { computed } from 'vue'
import PButton from 'primevue/button'
import PTag from 'primevue/tag'
import PDataTable from 'primevue/datatable'
import PColumn from 'primevue/column'
import DecisionReportToolResults from './DecisionReportToolResults.vue'
import DecisionFinanceReport from './DecisionFinanceReport.vue'
import DecisionReportIssues from './DecisionReportIssues.vue'
import { formatMoney, formatRoundedMoney } from '../lib/decimal-display.js'
import { workDateText } from './decision-workflow-api.js'

const props = defineProps({ result: { type: Object, required: true }, baselineLabel: { type: String, default: '' }, year: Number, api: Function, title: { type: String, default: '연간 손익 목표 검토' }, workspace: Boolean })
const emit = defineEmits(['source'])

/** 보고서에 사용할 확인된 목표 비교를 반환한다.
 * Args: 없음. Returns: 목표 비교 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentGoal() { return ['READY', 'PARTIAL'].includes(props.result.state) ? props.result.goal || null : null }
const goal = computed(currentGoal)
/** 한눈에 비교할 조직 행만 앞에서부터 선택한다.
 * Args: 없음. Returns: 최대 다섯 행. Raises: 없음. Side Effects: 원본 변경 없음.
 */
function organizationRows() { return ['READY', 'PARTIAL'].includes(props.result.state) ? (props.result.organizations || []).slice(0, 5) : [] }
const rows = computed(organizationRows)
/** 검증된 현재 실행의 출처 목록을 반환한다.
 * Args: 없음. Returns: 출처 목록. Raises: 없음. Side Effects: 없음.
 */
function sourceRows() { return ['READY', 'PARTIAL'].includes(props.result.state) ? props.result.sources || [] : [] }
const sources = computed(sourceRows)
/** 현재 기준에 연결된 분석 설명만 보고서에 표시한다.
 * Args: 없음. Returns: 분석 설명 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentBrief() { return ['READY', 'PARTIAL'].includes(props.result.state) ? props.result.brief || null : null }
const brief = computed(currentBrief)
/** 완료한 같은 실행의 보고서·소명 결과만 상단 안내에 사용한다.
 * Args: 없음. Returns: 검증된 도구 결과 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentReportTools() { return ['READY', 'PARTIAL'].includes(props.result.state) ? props.result.toolResults || null : null }
const reportTools = computed(currentReportTools)
/** 현재 실행 상태에서 확인한 금융 원문만 본문에 노출한다.
 * Args: 없음. Returns: 금융 표시 모델 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentFinance() { return ['READY', 'PARTIAL'].includes(props.result.state) ? props.result.finance || null : null }
const finance = computed(currentFinance)
/** 현재 실행에서 검증된 논점만 본문에 배치하고 이전 결과를 숨긴다.
 * Args: 없음. Returns: 최대 세 논점. Raises: 없음. Side Effects: 없음.
 */
function currentIssues() { return ['READY', 'PARTIAL'].includes(props.result.state) && Array.isArray(props.result.issues) ? props.result.issues.slice(0, 3) : [] }
const issues = computed(currentIssues)
/** 모델이 첫 논점에 인용한 과거 연간 집계 행으로만 보고서의 숫자 초점을 선택한다.
 * Args: 없음. Returns: 조회 기간과 단일 인용 행 또는 null. Raises: 없음.
 * Side Effects: 없음; 질문 키워드 추정·기간 합산·현재 전망의 과거 실적 전환을 하지 않는다.
 */
function historicalFocus() {
  const sections = finance.value?.history || []
  if (!props.workspace || !sections.length) return null
  const selected = issues.value[0]?.facts || (brief.value?.findings || []).filter(item => item.kind === 'FACT').slice(0, 1)
  const cited = new Map()
  for (const finding of selected) for (const citation of finding.citations || []) {
    const match = /^\/data\/summary\/annualTotals\/(\d+)\//.exec(citation.path || '')
    if (!match) continue
    for (const section of sections) {
      if (!(section.sourceObservationIds || [section.sourceObservationId]).includes(citation.observationId)) continue
      const row = section.annual[Number(match[1])]
      if (row) cited.set(`${section.scopeKey}:${row.id}`, { section, row })
    }
  }
  const exact = cited.size === 1 ? [...cited.values()][0] : null
  return { periods: [...new Set(sections.map(section => `${section.fromMonth} ~ ${section.toMonth}`))].join(' · '),
    selected: exact?.row.fullPeriodCoverage && exact.section.complete ? exact : null }
}
const historyFocus = computed(historicalFocus)
/** 첫 논점의 실제 근거가 소명 본문이면 배경 전사 지표를 보고서 제목으로 승격하지 않는다.
 * Args: 없음. Returns: 금융 조회 인용 없이 승인 소명 본문을 인용한 경우 true. Raises: 없음.
 * Side Effects: 없음; 질문 키워드나 숫자 크기로 논점을 추정하지 않고 현재 금융 카드는 유지한다.
 */
function explanationOnlyFocus() {
  if (!props.workspace) return false
  const selected = issues.value[0]?.facts || (brief.value?.findings || []).filter(item => item.kind === 'FACT').slice(0, 1)
  const citations = selected.flatMap(finding => finding.citations || [])
  const financialTools = ['company_pnl', 'organization_pnl', 'monthly_pnl', 'profit_drivers', 'report_item_breakdown', 'financial_trends', 'pnl_waterfall', 'goal_preview', 'scenario_simulate', 'scenario_preview', 'submission_comparison']
  if (citations.some(citation => financialTools.includes(citation.observation?.tool))) return false
  return citations.some(citation => ['historical_explanations', 'approved_explanations', 'explanation_overview', 'explanation_detail', 'explanation_trends'].includes(citation.observation?.tool)
    && /\/(?:answer|reviewNote|text)$/.test(citation.path || ''))
}
const explanationFocus = computed(explanationOnlyFocus)
/** 작업공간 본문만 두 자리로 반올림하고 기존 화면의 정밀 표시를 유지한다.
 * Args: value 원 단위 십진 문자열. Returns: 표시 숫자 또는 대시. Raises: 없음. Side Effects: 원값·계산 결과 변경 없음.
 */
function money(value) { return props.workspace ? formatRoundedMoney(value, 'HUNDRED_MILLION', 2) : formatMoney(value, 'HUNDRED_MILLION') }
/** 조직 금액의 표시 반올림 전 원값을 보존한다.
 * Args: value 원 단위 금액. Returns: 원금액 설명 또는 자료 없음. Raises: 없음. Side Effects: 없음.
 */
function exactMoneyTitle(value) { return value == null ? '자료 없음' : `원금액 ${formatMoney(value, 'KRW')}원 · 반올림 전 ${formatMoney(value, 'HUNDRED_MILLION')}억 원` }
/** 긴 정밀 금액도 잘리지 않도록 표시 크기를 선택한다.
 * Args: value 원 단위 금액. Returns: 긴 숫자 여부. Raises: 없음. Side Effects: 없음.
 */
function longMoney(value) { return money(value).length > 14 }
/** 원본 차이의 부호를 보존하며 양수에만 더하기 표시를 붙인다.
 * Args: value 원 단위 차이 문자열. Returns: 부호 있는 억원 숫자. Raises: 없음. Side Effects: 없음.
 */
function signedMoney(value) { const text = money(value); return text !== '—' && !/^0(?:\.0+)?$/.test(text) && !text.startsWith('-') ? `+${text}` : text }
/** 서버 목표 비교·분석 또는 성공한 보고서 도구에 맞는 핵심 안내를 정한다.
 * Args: 없음. Returns: 숫자 창작이 없는 판단 문구. Raises: 없음. Side Effects: 없음.
 */
function judgment() {
  if (props.result.state === 'LOADING') return '현재 전망과 목표를 확인하고 있습니다.'
  if (props.result.state === 'STALE') return '기준이 바뀌어 다시 비교가 필요합니다.'
  if (goal.value?.forecastMeetsTarget === true) return '현재 전망은 목표 이상입니다.'
  if (goal.value?.forecastMeetsTarget === false) return '목표까지 추가 이익 확보가 필요합니다.'
  if (brief.value) return brief.value.unresolved.length ? '확인된 내용과 남은 질문을 정리했습니다.' : '요청한 내용을 근거와 함께 정리했습니다.'
  if (rows.value.length) return '조직별 계획 차이를 확인했습니다.'
  if (reportTools.value?.artifacts.length) return '보고서 파일을 준비했습니다.'
  if (reportTools.value?.previews.length) return '보고서 미리보기를 확인했습니다.'
  if (reportTools.value?.explanations.length) return '전사 소명 현황을 확인했습니다.'
  if (reportTools.value?.templates.length) return reportTools.value.templates.some(item => item.items.length) ? '보고서 자료 틀을 확인했습니다.' : '사용 가능한 보고서 자료 틀이 없습니다.'
  if (sources.value.length) return '목표 비교 자료를 추가로 확인해야 합니다.'
  if (props.result.state === 'ERROR') return '목표 비교를 완료하지 못했습니다.'
  return '검토할 목표를 기다리고 있습니다.'
}
const headline = computed(judgment)
/** 확인 범위와 실행 상태를 짧게 설명한다.
 * Args: 없음. Returns: 핵심 판단 보조 문장. Raises: 없음. Side Effects: 없음.
 */
function judgmentDetail() {
  if (props.result.state === 'LOADING') return '선택한 확정 기준으로 목표 차이와 조직별 손익을 조회합니다.'
  if (props.result.state === 'STALE') return props.result.message || '변경한 기준과 목표로 다시 비교해 주세요. 이전 결과는 표시하지 않습니다.'
  if (brief.value) return brief.value.summary
  if (goal.value) return '선택한 확정 기준의 연간 전망과 입력 목표를 비교한 결과입니다.'
  if (rows.value.length) return '목표 대비 판단은 목표 금액을 입력한 비교 조회에서 확인할 수 있습니다.'
  if (reportTools.value?.artifacts.length) return '이번 실행에서 확인한 미리보기와 연결된 파일입니다. 아래에서 유효 기한을 확인하고 다운로드할 수 있습니다.'
  if (reportTools.value?.previews.length) return '선택한 자료 틀에 현재 기준의 조회 결과를 채웠습니다. 파일 준비 여부는 별도 다운로드 카드에서 확인할 수 있습니다.'
  if (reportTools.value?.explanations.length) return '전사 합계와 조회한 조직·페이지의 수락 원문을 구분해 표시했습니다. 비교 기준과 소명 대상 기간을 함께 확인하세요.'
  if (reportTools.value?.templates.length) return reportTools.value.templates.some(item => item.items.length) ? '조회한 자료 틀과 버전으로 보고서 미리보기를 요청할 수 있습니다.' : '보고서 화면에서 자료 틀을 등록한 뒤 현재 기준의 미리보기를 요청할 수 있습니다. 이번 실행에서 파일을 만들지 않았습니다.'
  if (sources.value.length) return '현재 확인된 근거는 아래 출처에서 볼 수 있습니다. 목표와의 차이는 비교 조회 후 표시합니다.'
  if (props.result.state === 'ERROR') return props.result.incompleteReason || props.result.message || '기준과 목표를 확인하고 다시 비교해 주세요.'
  return '왼쪽에서 기준과 목표를 정하면, 확인한 숫자와 근거가 이 보고서에 모입니다.'
}
const detail = computed(judgmentDetail)
/** 작업공간은 현재 전사 원금액·논점 제목을 결론으로 선택하고 나머지는 기존 요약을 유지한다.
 * Args: 없음. Returns: 표시 결론·보조 설명. Raises: 없음.
 * Side Effects: 금액 재계산 없음; AI 요약 원문은 분석 부록에 별도로 보존한다.
 */
function executiveSummary() {
  if (props.workspace) {
    if (explanationFocus.value) return { lead: issues.value[0]?.title || brief.value?.summary || headline.value, body: '' }
    if (historyFocus.value) {
      const focus = historyFocus.value.selected
      if (focus && money(focus.row.actualProfitWon) !== '—' && money(focus.row.profitDifferenceWon) !== '—') {
        return { lead: `${focus.row.year}년 ${focus.section.selectedOrganizationId ? '선택 조직 ' : ''}영업이익 실적 ${money(focus.row.actualProfitWon)}억 원 · 계획 대비 ${signedMoney(focus.row.profitDifferenceWon)}억 원`,
          body: `${focus.row.monthCount}개월 · ${focus.row.organizationCount}개 조직의 확정 실적입니다. 현재 재무 기준의 전망은 별도로 표시합니다.` }
      }
      return { lead: '조회한 과거 기간의 확정 손익을 비교했습니다.', body: `조회 기간 ${historyFocus.value.periods}. 기간·조직별 합계와 확인 범위를 아래에 구분했습니다.` }
    }
    const company = finance.value?.company
    const profit = ['READY', 'PARTIAL'].includes(company?.status) ? company.metrics?.find(item => item.key === 'OP') : null
    if (profit?.actualWon != null && profit.planDifferenceWon != null && money(profit.actualWon) !== '—' && money(profit.planDifferenceWon) !== '—') {
      return { lead: `영업이익 전망 ${money(profit.actualWon)}억 원 · 계획 대비 ${signedMoney(profit.planDifferenceWon)}억 원`, body: '' }
    }
    if (issues.value[0]?.title) return { lead: issues.value[0].title, body: '' }
  }
  if (goal.value || !brief.value) return { lead: headline.value, body: detail.value }
  const summary = brief.value.summary.trim()
  const boundary = summary.search(/[.!?。](?:\s|$)/u)
  if (boundary < 0) return { lead: summary, body: '' }
  return { lead: summary.slice(0, boundary + 1), body: summary.slice(boundary + 1).trim() }
}
const executive = computed(executiveSummary)
/** 질문별 미해결 상태만 다음 확인으로 표시한다.
 * Args: 없음. Returns: 실제 미해결 질문 배열. Raises: 없음. Side Effects: 새로운 과제나 승인 지시를 만들지 않는다.
 */
function pendingRequirements() { return brief.value?.unresolved || [] }
const pending = computed(pendingRequirements)
/** 검증된 설명을 사실과 해석·가설 순서로 배치한다.
 * Args: 없음. Returns: 원문을 보존한 표시 순서. Raises: 없음. Side Effects: 원본 순서·내용을 변경하지 않는다.
 */
function orderedFindings() {
  const findings = brief.value?.findings || []
  return props.workspace ? [...findings.filter(item => item.kind === 'FACT'), ...findings.filter(item => item.kind !== 'FACT')] : findings
}
const findings = computed(orderedFindings)
/** 확인된 조회 범위를 금액·전체 조직의 완료율과 구분해 표시한다.
 * Args: 없음. Returns: 실제 조회·질문 수 지표. Raises: 없음. Side Effects: 미조회 값을 영으로 채우지 않는다.
 */
function scopeIndicators() {
  const indicators = []
  if (brief.value) indicators.push({ label: '답변한 요청', value: `${brief.value.answeredCount} / ${brief.value.requirements.length}`, unit: '개', note: pending.value.length ? `추가 확인 ${pending.value.length}개` : '요청한 항목에 근거 연결' })
  if (props.result.explanationCount != null && ['READY', 'PARTIAL'].includes(props.result.state)) indicators.push({ label: '읽은 수락 소명', value: String(props.result.explanationCount), unit: '건', note: '이번 조회 건수 · 전사 합계와 구분' })
  if (sources.value.length) indicators.push({ label: '조회 출처', value: String(sources.value.length), unit: '개', note: '원문과 연결된 조회 결과' })
  return indicators
}
const scope = computed(scopeIndicators)
/** 현재 보고서의 완료 범위를 과장하지 않고 상태로 표시한다.
 * Args: 없음. Returns: 상태 태그 문구. Raises: 없음. Side Effects: 없음.
 */
function reportStatus() { return props.result.state === 'PARTIAL' ? '추가 확인 필요' : props.result.state === 'READY' ? '검토 결과' : '검토 진행' }
/** 실제 읽은 소명 원문의 고유 건수를 전사 집계와 구분해 안내한다.
 * Args: 없음. Returns: 승인 소명 조회 또는 보고서 소명 원문 범위 설명.
 * Raises: 없음. Side Effects: 없음; 전사 수락 건수를 더하거나 다른 비교 결과를 합산하지 않는다.
 */
function explanationEvidenceCaption() {
  if (!['READY', 'PARTIAL'].includes(props.result.state)) return '승인 소명은 추가 확인이 필요합니다.'
  const overviews = reportTools.value?.explanations || []
  if (!overviews.length) return props.result.explanationCount == null ? '승인 소명은 추가 확인이 필요합니다.' : `승인 소명 ${props.result.explanationCount}건 조회 · 개선 효과의 검증이나 추진 승인을 뜻하지 않습니다.`
  const ids = new Set(overviews.flatMap(overview => overview.items.map(item => item.explanationId)))
  const separate = props.result.explanationCount == null ? '' : ` 별도 승인 소명 조회 ${props.result.explanationCount}건과 중복될 수 있습니다.`
  return `보고서 소명 현황 조회 · 조회한 페이지의 수락 원문 ${ids.size}건 확인. 비교 기준·조직별 범위는 아래 현황에서 확인하세요.${separate} 원문은 개선 효과의 검증이나 추진 승인을 뜻하지 않습니다.`
}
/** 목표 이상 여부에 맞는 차이 금액을 서버 결과에서 선택한다.
 * Args: 없음. Returns: 원 단위 차이 또는 null. Raises: 없음. Side Effects: 계산 없음.
 */
function differenceAmount() { return goal.value ? goal.value.forecastMeetsTarget ? goal.value.surplusWon : goal.value.gapWon : null }
const difference = computed(differenceAmount)
/** 목표 차이의 정확한 의미를 지표 제목으로 표시한다.
 * Args: 없음. Returns: 지표 제목. Raises: 없음. Side Effects: 없음.
 */
function differenceLabel() { return goal.value?.forecastMeetsTarget === true ? '목표 초과 전망' : '목표까지 부족액' }
const differenceTitle = computed(differenceLabel)
/** 서버가 제공한 손익 영향을 색상으로만 보조한다.
 * Args: row 조직 결과. Returns: 색상 클래스. Raises: 없음. Side Effects: 유불리 재판단 없음.
 */
function directionClass(row) { return row.favorability === 'FAVORABLE' ? 'is-favorable' : row.favorability === 'UNFAVORABLE' ? 'is-unfavorable' : 'is-neutral' }
/** 조직 영업이익의 서버 비교 방향을 한국어로 표시한다.
 * Args: row 조직 결과. Returns: 계획 대비 방향. Raises: 없음. Side Effects: 수치 재판단 없음.
 */
function planDirection(row) { if (row.missing) return '자료 없음'; if (row.comparisonOnly) return '차이만 조회'; return { INCREASE: '계획 초과', DECREASE: '계획 미달', UNCHANGED: '계획 일치', MISSING: '비교 불가' }[row.direction] || '비교 확인 필요' }
/** 조직 전체 손익과 차이 상위 조회의 제공 범위를 구분한다.
 * Args: 없음. Returns: 표의 비교 기준·정렬·누락 값 안내. Raises: 없음. Side Effects: 없음.
 */
function organizationCaption() {
  return props.result.organizationSource === 'profit_drivers' && rows.value.length
    ? '영업이익 전망 − 계획 · 조회된 조직 안에서 차이 절댓값 큰 순 · 연간 전망 미조회'
    : '영업이익 전망 − 확정 연간 계획 · 차이 절댓값 큰 순'
}
/** 미조회와 실제 빈 조직 결과를 구별해 표시한다.
 * Args: 없음. Returns: 조직 표의 빈 상태 안내. Raises: 없음. Side Effects: 없음.
 */
function organizationEmptyText() {
  const section = props.result.sections?.find(item => item.tool === 'organization_pnl')
  if (section?.message && ['FAILED', 'NOT_RECHECKED', 'UNQUERIED'].includes(section.status)) return section.message
  if (props.result.organizationStatus === 'FAILED') return '조직 손익 조회를 완료하지 못했습니다. 데이터가 없는 것으로 판단하지 않습니다.'
  if (props.result.organizationCount === 0 || props.result.organizationSource === 'profit_drivers') return '조회된 조직별 비교 자료가 없습니다.'
  if (['READY', 'PARTIAL'].includes(props.result.state)) return '조직별 계획 차이는 추가 조회가 필요합니다.'
  if (props.result.state === 'ERROR') return '이번 실행에서 확인된 조직별 자료가 없습니다.'
  return '조직별 조회 결과가 이 자리에 정리됩니다.'
}
/** 사용자가 선택한 실제 관찰의 출처를 부모에 전달한다.
 * Args: id 관찰 ID. Returns: 없음. Raises: 없음. Side Effects: source 이벤트만 발생.
 */
function openSource(id) { if (id) emit('source', id) }
/** 사실과 해석·가설을 다른 의미의 표시 태그로 구분한다.
 * Args: kind 서버 설명 유형. Returns: PrimeVue 색상. Raises: 없음. Side Effects: 없음.
 */
function findingSeverity(kind) { return kind === 'FACT' ? 'secondary' : kind === 'INTERPRETATION' ? 'info' : 'warn' }
</script>

<template>
  <article class="preview-report" :class="{ 'is-workspace': workspace }" aria-label="손익 목표 검토 보고서" :aria-busy="result.state === 'LOADING'">
    <header class="preview-report__header">
      <div>
        <p class="preview-report__eyebrow">P&amp;L INTELLIGENCE / EXECUTIVE NOTE</p>
        <h2 class="preview-report__title">{{ title }}</h2>
        <p class="preview-report__basis">{{ result.context?.masterLabel || baselineLabel || '확정 기준 선택 전' }}<span v-if="result.context?.baseMonth"> · {{ result.context?.baseMonth }}월 기준</span></p>
        <p v-if="historyFocus" class="preview-report__basis">과거 조회 기간 {{ historyFocus.periods }} · 재무 기준 {{ result.context?.year }}년 {{ result.context?.baseMonth }}월 유지</p>
      </div>
      <div class="preview-report__status"><PTag :value="workspace ? reportStatus() : '미저장 검토'" :severity="workspace && result.state === 'PARTIAL' ? 'warn' : 'secondary'" /><span>{{ result.context?.year || year }} {{ historyFocus || explanationFocus ? 'FIXED BASIS' : 'ANNUAL OUTLOOK' }}</span></div>
    </header>

    <section v-if="!workspace" class="preview-report__judgment" :class="{ 'has-surplus': goal?.forecastMeetsTarget === true }">
      <p class="preview-report__section-label">이번 검토의 핵심</p>
      <h3>{{ headline }}</h3>
      <p :class="{ 'preview-report__brief-summary': brief }">{{ detail }}</p>
      <p v-if="result.state === 'PARTIAL'" class="preview-report__partial"><i class="pi pi-info-circle" aria-hidden="true" />{{ result.executionSummary || (result.status === 'NEEDS_INPUT' ? '추가 확인 필요 · 아래 질문에 필요한 자료를 확인해 주세요.' : '답변 일부 미완료 · 조회에 성공한 자료로 정리했습니다.') }}</p>
      <p v-if="result.state === 'PARTIAL' && result.incompleteReason && result.incompleteReason !== brief?.summary" class="preview-report__partial">{{ result.incompleteReason }}</p>
    </section>

    <section v-else class="executive-overview" aria-label="핵심 결론">
      <div class="executive-conclusion">
        <p class="executive-label"><span>01</span> 핵심 결론</p>
        <h3 :class="{ 'is-long': executive.lead.length > 70 }">{{ executive.lead }}</h3>
        <p v-if="executive.body" class="executive-context">{{ executive.body }}</p>
        <p v-if="result.state === 'PARTIAL' && result.incompleteReason && result.incompleteReason !== brief?.summary" class="executive-limit"><i class="pi pi-info-circle" aria-hidden="true" />{{ result.incompleteReason }}</p>
        <div v-if="scope.length && !result.finance?.company?.metrics?.length" class="executive-scope" aria-label="이번 보고서의 확인 범위">
          <div v-for="indicator in scope" :key="indicator.label"><span>{{ indicator.label }}</span><p><strong>{{ indicator.value }}</strong><span>{{ indicator.unit }}</span></p><small>{{ indicator.note }}</small></div>
        </div>
      </div>
    </section>

    <DecisionFinanceReport v-if="workspace" part="summary" :finance="finance" :goal="goal" :context="result.context" :sections="result.sections || []" @source="openSource" />
    <DecisionReportIssues v-if="workspace && issues.length" :issues="issues" @source="openSource" />
    <p v-else-if="workspace && brief" class="report-editorial-pending">논점별 편집 미완료 · 확인한 분석과 조회 자료는 아래 부록에서 볼 수 있습니다.</p>

    <section v-if="!workspace" class="preview-report__metrics" aria-label="전망과 목표 비교">
      <div><span>현재 연간 전망</span><div v-if="result.state === 'LOADING'" class="preview-report__skeleton metric-skeleton" aria-hidden="true" /><strong v-else :class="{ 'long-number': longMoney(goal?.baselineProfitWon) }">{{ money(goal?.baselineProfitWon) }}<small v-if="goal">억 원</small></strong><p>확정 기준의 전망</p></div>
      <div><span>경영 목표</span><div v-if="result.state === 'LOADING'" class="preview-report__skeleton metric-skeleton" aria-hidden="true" /><strong v-else :class="{ 'long-number': longMoney(goal?.targetProfitWon) }">{{ money(goal?.targetProfitWon) }}<small v-if="goal">억 원</small></strong><p>입력한 영업이익 목표</p></div>
      <div :class="goal ? goal.forecastMeetsTarget ? 'is-favorable' : 'is-unfavorable' : ''"><span>{{ differenceTitle }}</span><div v-if="result.state === 'LOADING'" class="preview-report__skeleton metric-skeleton" aria-hidden="true" /><strong v-else :class="{ 'long-number': longMoney(difference) }">{{ money(difference) }}<small v-if="goal">억 원</small></strong><p>{{ goal ? goal.forecastMeetsTarget ? '현재 전망 기준' : '현재 전망 대비 추가 필요' : '목표 비교 조회 후 확인' }}</p></div>
    </section>

    <component :is="workspace ? 'details' : 'div'" class="report-appendix report-analysis-appendix">
    <summary v-if="workspace"><span><i class="pi pi-chart-bar" aria-hidden="true" /> 분석 자료 · 전체 표와 조직 회신</span><span>세부 비교와 전체 분석 보기</span></summary>
    <section v-if="workspace && brief?.summary" class="preview-report__section preview-report__aggregate-summary" aria-label="AI 종합 설명">
      <div class="preview-report__section-heading"><h3>AI 종합 설명</h3></div>
      <p>{{ brief.summary }}</p>
    </section>
    <section class="preview-report__section">
      <div class="preview-report__section-heading"><h3><span v-if="!workspace">01</span> 조직별 계획 차이</h3><span class="preview-report__unit">단위: 억 원</span></div>
      <p class="preview-report__caption">{{ organizationCaption() }}</p>
      <template v-if="result.state === 'LOADING'"><div v-for="line in 3" :key="line" class="preview-report__skeleton row-skeleton" aria-hidden="true" /></template>
      <PDataTable v-else-if="rows.length" :value="rows" data-key="id" class="preview-report__table" size="small" :pt="{ table: { 'aria-label': '조직별 영업이익 계획 차이' } }">
        <PColumn field="name" header="조직"><template #body="{ data }"><strong class="organization-name">{{ data.name || data.code || '조직명 확인 필요' }}</strong></template></PColumn>
        <PColumn header="연간 전망" body-class="report-amount" header-class="report-amount"><template #body="{ data }"><span :title="exactMoneyTitle(data.actualWon)">{{ money(data.actualWon) }}</span></template></PColumn>
        <PColumn header="계획 대비 차이" body-class="report-amount" header-class="report-amount"><template #body="{ data }"><strong :title="exactMoneyTitle(data.planDifferenceWon)" :class="directionClass(data)">{{ signedMoney(data.planDifferenceWon) }}</strong></template></PColumn>
        <PColumn header="비교 판단" body-class="report-direction"><template #body="{ data }"><span :class="directionClass(data)">{{ planDirection(data) }}</span></template></PColumn>
      </PDataTable>
      <div v-else class="preview-report__empty-line"><i class="pi pi-chart-bar" aria-hidden="true" /><p>{{ organizationEmptyText() }}</p></div>
      <p v-if="rows.length" class="preview-report__table-note"><template v-if="result.organizationCount != null">기준 {{ result.organizationCount }}개 조직 중 </template>{{ rows.length }}개 표시<span v-if="result.organizationCount != null && result.organizationCount > rows.length"> · 전체 내용은 아래 조회 근거에서 확인</span>. 목표와의 차이와 계획 대비 차이는 별개입니다.</p>
      <p v-if="rows.length && result.organizationSource === 'profit_drivers'" class="preview-report__table-note">차이 상위 조회에서 반환한 조직만 표시합니다. 연간 전망과 전체 조직 수는 조회되지 않았습니다.</p>
    </section>

    <DecisionFinanceReport v-if="workspace" part="details" :finance="finance" :context="result.context" :sections="result.sections || []" @source="openSource" />

    <section v-if="brief" class="preview-report__section preview-report__analysis" aria-label="근거를 연결한 분석">
      <div class="preview-report__section-heading"><h3><span v-if="!workspace">02</span>{{ workspace ? '확인된 내용과 판단' : '근거를 연결한 분석' }}</h3><span class="preview-report__source-count">{{ brief.findings.length }}개 분석 항목</span></div>
      <p v-if="!workspace" class="preview-report__caption">사실·해석·검토 가설을 구분했습니다. 해석과 가설은 근거를 바탕으로 한 검토 의견입니다.</p>
      <ol v-if="brief.findings.length" class="preview-report__findings">
        <li v-for="(finding, index) in findings" :key="finding.id" :class="{ 'is-judgment': finding.kind !== 'FACT' }">
          <div class="finding-heading"><PTag :value="finding.kindLabel" :severity="findingSeverity(finding.kind)" /><span v-if="workspace" class="finding-number">{{ String(index + 1).padStart(2, '0') }}</span></div>
          <p>{{ finding.text }}</p>
          <p v-if="finding.uncertainty" class="preview-report__uncertainty"><strong>판단의 한계</strong> {{ finding.uncertainty }}</p>
          <details class="preview-report__finding-sources"><summary>연결된 근거 {{ finding.citations.length }}건</summary>
            <PButton v-for="(citation, index) in finding.citations" :key="`${finding.id}-${index}`" text size="small" @click="openSource(citation.observationId)"><span>{{ citation.label }} · {{ citation.field }}<strong>{{ citation.displayQuote }}</strong></span><i class="pi pi-external-link" aria-hidden="true" /></PButton>
          </details>
        </li>
      </ol>
      <p v-else class="preview-report__caption">현재 자료로 근거를 연결한 결론을 만들지 못했습니다. 아래의 추가 확인 질문을 검토해 주세요.</p>
    </section>

    <slot name="insights" />
    </component>

    <component :is="workspace ? 'details' : 'div'" class="report-appendix">
    <summary v-if="workspace"><span><i class="pi pi-folder-open" aria-hidden="true" /> 조회 근거와 상세 자료</span><span>{{ sources.length }}개 출처 · 원문 보기</span></summary>
    <section class="preview-report__section preview-report__evidence">
      <div class="preview-report__section-heading"><h3><span v-if="!workspace">{{ brief ? '03' : '02' }}</span> 판단을 뒷받침하는 자료</h3><span class="preview-report__source-count">{{ sources.length ? `${sources.length}개 조회 출처` : '조회 전' }}</span></div>
      <p v-if="!workspace || result.explanationCount != null || reportTools?.explanations?.length" class="preview-report__caption">{{ explanationEvidenceCaption() }}</p>
      <div v-if="sources.length" class="preview-report__sources"><PButton v-for="source in sources" :key="source.id" :label="source.label" icon="pi pi-external-link" text size="small" @click="openSource(source.id)" /></div>
      <p v-else class="preview-report__source-placeholder">확인한 출처와 원문으로 연결됩니다.</p><details v-if="result.warnings?.length" class="preview-report__conditions"><summary>검토 조건 {{ result.warnings.length }}건</summary><ul><li v-for="warning in result.warnings" :key="warning">{{ warning }}</li></ul></details>
    </section>

    <DecisionReportToolResults v-if="['READY', 'PARTIAL'].includes(result.state)" :result="result.toolResults" :api="api" :scope-key="(result.context?.masterId || '') + ':' + (result.executionId || '')" @source="openSource" />
    </component>

    <component :is="workspace ? 'details' : 'div'" class="report-appendix">
    <summary v-if="workspace"><span><i class="pi pi-list-check" aria-hidden="true" /> 검토 진행과 남은 확인</span><span v-if="brief">{{ brief.answeredCount }} / {{ brief.requirements.length }}개 답변<span v-if="pending.length"> · {{ pending.length }}개 미완료</span></span></summary>
    <section class="preview-report__next">
      <div class="preview-report__section-heading"><h3><span v-if="!workspace">{{ brief ? '04' : '03' }}</span> 요청 항목과 다음 확인</h3><span v-if="brief" class="preview-report__source-count">{{ brief.answeredCount }} / {{ brief.requirements.length }}개 답변</span></div>
      <ol v-if="brief" class="preview-report__requirements">
        <li v-for="requirement in brief.requirements" :key="requirement.id">
          <div><strong>{{ requirement.question }}</strong><PTag :value="requirement.statusLabel" :severity="requirement.status === 'ANSWERED' ? 'secondary' : 'warn'" /></div>
          <template v-if="requirement.status !== 'ANSWERED'"><p>{{ requirement.missingInformation }}</p><p class="preview-report__question"><i class="pi pi-question-circle" aria-hidden="true" />{{ requirement.followUpQuestion }}</p></template>
        </li>
      </ol>
      <p v-else class="preview-report__caption">{{ ['READY', 'PARTIAL'].includes(result.state) ? '이번 결과에는 질문별 분석 설명이 없습니다. 위 조회 원문을 확인하거나 필요한 내용을 질문해 주세요.' : '조회 후 답변된 항목과 추가로 확인할 질문을 함께 정리합니다.' }}</p>
    </section>
    </component>

    <footer class="preview-report__footer"><p>{{ result.context?.masterLabel || baselineLabel || '기준 미선택' }}<span v-if="result.capturedAt"> · 조회 {{ workDateText(result.capturedAt) }}</span></p><p><template v-if="goal">목표 비교에는 개선 효과·보호 제약을 적용하지 않았습니다. </template>조회와 검토 의견이며 실적 달성이나 추진 승인 기록이 아닙니다.</p><span>P&amp;L AGENT</span></footer>
  </article>
</template>

<style scoped>
/* 공통 업무 화면의 밀도 규칙이 보고서의 제목 위계와 근거 링크 간격을 덮지 않도록 범위를 한정한다. */
.preview-report{--report-ink:#26322b;--report-muted:#6f8579;--report-line:#e0e7e3;--report-blue:#55675d;--report-green:#385957;--report-red:#d22030;position:relative;color:var(--report-ink);background:#fff;border:1px solid #d9e1dd;border-top:5px solid #28352e;border-radius:8px;padding:24px 32px 18px;box-shadow:0 10px 30px #29362f07;min-width:0;overflow:hidden}.preview-report__header{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;padding-bottom:17px;border-bottom:1px solid var(--report-line)}.preview-report__eyebrow{color:var(--report-blue);font-size:9px;font-weight:750;letter-spacing:.16em;margin:0 0 7px!important}.preview-report__title{font-size:25px!important;line-height:1.35!important;font-weight:750;letter-spacing:-.055em;margin:0 0 7px!important}.preview-report__basis{font-size:10px;color:var(--report-muted);line-height:1.7;overflow-wrap:anywhere}.preview-report__status{display:flex;flex-direction:column;align-items:flex-end;gap:12px;white-space:nowrap}.preview-report__status>span:last-child{font-size:8px;color:var(--report-muted);letter-spacing:.09em}.preview-report__status :deep(.p-tag){font-size:9px;color:#5e7267;background:#f1f5f3;border-radius:4px;padding:4px 7px;font-weight:550}.preview-report__judgment{padding:17px 0 16px}.preview-report__section-label{font-size:10px;font-weight:650;color:var(--report-blue);margin:0 0 7px!important}article.preview-report .preview-report__judgment h3{font-size:20px;line-height:1.5;letter-spacing:-.045em;margin:0 0 7px;font-weight:750}.preview-report__judgment>p:not(.preview-report__section-label){font-size:11px;color:var(--report-muted);line-height:1.8}.preview-report__judgment.has-surplus h3{color:var(--report-green)}.preview-report__judgment .preview-report__partial{font-size:10px!important;color:#a35500!important;margin-top:9px!important;display:flex;align-items:center;gap:7px}.preview-report__metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:16px 0;border-top:1px solid var(--report-line);border-bottom:1px solid var(--report-line);margin-bottom:18px}.preview-report__metrics>div{padding:0 20px;border-left:1px solid var(--report-line);min-width:0}.preview-report__metrics>div:first-child{padding-left:0;border-left:0}.preview-report__metrics>div:last-child{padding-right:0}.preview-report__metrics>div>span{font-size:10px;color:var(--report-muted);font-weight:650}.preview-report__metrics strong{display:block;font-size:clamp(22px,2.1vw,32px);font-weight:750;letter-spacing:-.05em;line-height:1.5;margin:7px 0 5px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.preview-report__metrics strong.long-number{font-size:20px;line-height:1.6;letter-spacing:-.035em}.preview-report__metrics strong>small{display:block;font-size:9px;line-height:1.4;margin:2px 0 0;letter-spacing:0;white-space:nowrap;color:var(--report-muted);font-weight:500}.preview-report__metrics p{font-size:9px;color:var(--report-muted);line-height:1.6}.is-favorable{color:var(--report-green)}.is-unfavorable{color:var(--report-red)}.is-neutral{color:var(--report-muted)}.preview-report__section{padding:0 0 16px;margin-bottom:16px;border-bottom:1px solid var(--report-line)}.preview-report__section-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}article.preview-report .preview-report__section-heading h3{font-size:14px;letter-spacing:-.025em;line-height:1.5;font-weight:700;margin:0}.preview-report__section-heading h3>span{display:inline-block;color:var(--report-blue);font-size:10px;letter-spacing:.05em;margin-right:10px}.preview-report__unit,.preview-report__source-count{color:var(--report-muted);font-size:9px;white-space:nowrap}.preview-report__caption{font-size:10px;color:var(--report-muted);line-height:1.7;margin:7px 0 10px!important}.preview-report__table{max-width:100%;margin-top:6px}.preview-report__table :deep(.p-datatable-table-container){overflow-x:auto}.preview-report__table :deep(.p-datatable-table){min-width:420px!important;font-variant-numeric:tabular-nums}.preview-report__table :deep(th){background:#f1f5f3!important;color:#697e73!important;font-size:10px!important;padding:10px 12px!important;font-weight:650;border:0!important}.preview-report__table :deep(td){font-size:11px!important;padding:11px 12px!important;line-height:1.6!important;border:0!important;border-bottom:1px solid var(--report-line)!important;vertical-align:middle!important;overflow-wrap:anywhere}.preview-report__table :deep(tbody tr:last-child td){border-bottom:0!important}.preview-report__table :deep(.report-amount){text-align:right}.preview-report__table :deep(th.report-amount .p-datatable-column-header-content){justify-content:flex-end}.preview-report__table :deep(.report-direction){font-size:10px!important;white-space:nowrap}.organization-name{font-weight:600;line-height:1.6;display:block}.preview-report__table-note{font-size:9px;color:var(--report-muted);line-height:1.7;margin:11px 0 0!important}.preview-report__empty-line{display:flex;align-items:center;gap:12px;padding:22px 0;color:#879990;font-size:11px;border-top:1px solid #eef2f0;border-bottom:1px solid #eef2f0}.preview-report__empty-line>i{font-size:20px;color:#a5b4ac}.preview-report__sources{display:flex;align-items:center;flex-wrap:wrap;gap:3px 15px}article.preview-report .preview-report__sources :deep(.p-button){min-height:24px;font-size:10px;padding:3px 0;color:var(--report-blue);font-weight:500;box-shadow:none}.preview-report__sources :deep(.p-button-icon){font-size:9px}.preview-report__conditions{font-size:9px;color:var(--report-muted);line-height:1.8;margin-top:10px}.preview-report__conditions summary{cursor:pointer}.preview-report__conditions ul{margin:8px 0 0;padding-left:16px}.preview-report__source-placeholder{font-size:10px;color:#95a69d;padding:3px 0}.preview-report__next{padding-bottom:16px}.preview-report__next-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:11px}.preview-report__next-grid>div{min-width:0}.preview-report__next-grid strong{font-size:11px;font-weight:650}.preview-report__next-grid p{font-size:10px;line-height:1.8;color:var(--report-muted);margin-top:7px!important;word-break:keep-all;overflow-wrap:anywhere}.preview-report__footer{position:relative;border-top:2px solid #303d36;padding-top:10px;padding-right:70px;color:var(--report-muted)}.preview-report__footer p{font-size:8px;line-height:1.8;overflow-wrap:anywhere}.preview-report__footer>span{position:absolute;right:0;bottom:2px;font-size:8px;font-weight:700;letter-spacing:.05em}.preview-report__skeleton{background:linear-gradient(90deg,#eff3f0,#f7faf8,#eff3f0);background-size:200% 100%;animation:report-pulse 1.6s ease-in-out infinite;border-radius:3px}.metric-skeleton{height:34px;width:80%;margin:10px 0}.row-skeleton{height:26px;margin:12px 0}.row-skeleton:nth-child(odd){width:86%}@keyframes report-pulse{to{background-position:-200% 0}}@media(prefers-reduced-motion:reduce){.preview-report__skeleton{animation:none}}@media(max-width:1200px){.preview-report{padding:22px 24px 18px}.preview-report__metrics>div{padding:0 14px}.preview-report__metrics strong{font-size:25px}.preview-report__next-grid{gap:14px}}@media(max-width:600px){.preview-report{padding:20px 17px 17px;border-radius:6px}.preview-report__header{gap:12px}.preview-report__title{font-size:21px!important}.preview-report__eyebrow{font-size:8px;letter-spacing:.1em}.preview-report__status>span:last-child{display:none}article.preview-report .preview-report__judgment h3{font-size:18px}.preview-report__metrics{gap:0;padding:15px 0}.preview-report__metrics>div{padding:0 10px}.preview-report__metrics strong{font-size:21px}.preview-report__metrics strong.long-number{font-size:15px}.preview-report__metrics>div>span{font-size:9px}.preview-report__metrics p{font-size:8px}.preview-report__metrics strong>small{display:block;margin-left:0;font-size:8px}.preview-report__next-grid{gap:12px}.preview-report__next-grid p{font-size:9px}.preview-report__footer{padding-right:0}.preview-report__footer>span{position:static;display:block;margin-top:8px}article.preview-report .preview-report__section-heading h3{font-size:13px}}
.preview-report__judgment>p.preview-report__brief-summary{font-size:12px;color:var(--report-ink);white-space:pre-line;overflow-wrap:anywhere}.preview-report__findings,.preview-report__requirements{list-style:none;margin:0;padding:0}.preview-report__findings>li{padding:12px 0;border-bottom:1px solid #eef2f0}.preview-report__findings>li:last-child,.preview-report__requirements>li:last-child{border-bottom:0}.preview-report__findings :deep(.p-tag),.preview-report__requirements :deep(.p-tag){font-size:9px;padding:2px 6px;white-space:nowrap;flex-shrink:0}.preview-report__findings>li>p{font-size:12px;line-height:1.8;margin:8px 0 0;white-space:pre-line;overflow-wrap:anywhere}.preview-report__findings>li>p.preview-report__uncertainty{color:var(--report-muted);font-size:10px}.preview-report__uncertainty strong{font-weight:600}.preview-report__finding-sources{margin-top:8px;font-size:9px;color:var(--report-blue)}.preview-report__finding-sources summary{cursor:pointer;line-height:1.6}article.preview-report .preview-report__finding-sources :deep(.p-button){min-height:24px;display:flex;width:100%;justify-content:space-between;gap:12px;text-align:left;color:var(--report-muted);font-size:9px;padding:8px 0;border-radius:0;border-bottom:1px solid #eef2f0;box-shadow:none;align-items:flex-start}.preview-report__finding-sources strong{display:block;color:var(--report-ink);font-size:10px;font-weight:500;line-height:1.8;margin-top:3px;white-space:pre-wrap;overflow-wrap:anywhere}.preview-report__finding-sources .pi{font-size:9px;padding-top:4px;flex-shrink:0}.preview-report__requirements{margin-top:9px}.preview-report__requirements>li{padding:10px 0;border-bottom:1px solid #eef2f0}.preview-report__requirements>li>div{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.preview-report__requirements strong{font-size:11px;line-height:1.7;font-weight:600;overflow-wrap:anywhere}.preview-report__requirements p{font-size:10px;line-height:1.8;color:var(--report-muted);margin:6px 0 0;overflow-wrap:anywhere}.preview-report__requirements p.preview-report__question{display:flex;align-items:flex-start;gap:7px;color:var(--report-blue)}.preview-report__question .pi{font-size:10px;margin-top:4px;flex-shrink:0}
/* 보고서 작업공간은 결론·다음 확인·판단 카드를 서로 다른 읽기 단계로 구분한다. */
.preview-report.is-workspace{--report-ink:#243a2b;--report-muted:#647066;--report-line:#dde5e2;padding:30px 36px;border-radius:14px;border-top:4px solid #365740}
.preview-report.is-workspace .preview-report__header{padding-bottom:22px;align-items:center}
.preview-report.is-workspace .preview-report__eyebrow{font-size:10px;margin-bottom:8px!important}
.preview-report.is-workspace .preview-report__title{font-size:22px!important;letter-spacing:-.035em}
.preview-report.is-workspace .preview-report__basis{font-size:13px;margin:0}
.preview-report.is-workspace .preview-report__status :deep(.p-tag){font-size:12px;padding:6px 10px}
.preview-report.is-workspace .preview-report__status :deep(.p-tag-warn){color:#a35500;background:#fff3e0}
.preview-report.is-workspace .preview-report__status>span:last-child{font-size:10px}
.executive-overview{display:grid;gap:28px;padding:30px 0;border-bottom:1px solid var(--report-line);margin-bottom:28px}
.executive-overview.has-next{grid-template-columns:minmax(0,1.7fr) minmax(280px,1fr)}
.executive-label{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:700;letter-spacing:.01em;color:#42624a;margin:0 0 14px!important}
.executive-label>span:first-child{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:5px;background:#e7f0ec;font-size:11px;font-variant-numeric:tabular-nums}
article.preview-report.is-workspace .executive-conclusion>h3{font-size:clamp(24px,2.1vw,30px);line-height:1.48;font-weight:750;letter-spacing:-.045em;word-break:keep-all;overflow-wrap:anywhere;margin:0;color:#203828;max-width:1000px}
article.preview-report.is-workspace .executive-conclusion>h3.is-long{font-size:24px;line-height:1.55}
.executive-context{font-size:16px;line-height:1.8;color:#59665b;word-break:keep-all;overflow-wrap:anywhere;margin:16px 0 0}
.preview-report__aggregate-summary>p{font-size:15px;line-height:1.8;color:#59665b;white-space:pre-line;overflow-wrap:anywhere;margin:12px 0 0}
.executive-limit{font-size:14px;line-height:1.7;padding:12px 14px;border-left:3px solid #f5cf99;background:#fff3e0;color:#a35500;margin:16px 0 0;display:flex;align-items:flex-start;gap:8px}
.executive-limit>i{margin-top:4px;flex-shrink:0}
.executive-scope{display:flex;flex-wrap:wrap;gap:20px 28px;margin-top:24px;padding-top:20px;border-top:1px solid #e7ece9}
.executive-scope>div{min-width:125px;flex:1}
.executive-scope>div>span{font-size:12px;font-weight:600;color:#61716f}
.executive-scope p{display:flex;align-items:baseline;gap:5px;margin:5px 0 3px}
.executive-scope strong{font-size:26px;line-height:1.3;font-weight:700;letter-spacing:-.04em;font-variant-numeric:tabular-nums;color:#284631}
.executive-scope p>span{font-size:13px;color:#64786d}
.executive-scope small{display:block;font-size:12px;line-height:1.6;color:#6c7875;word-break:keep-all}
.executive-next{min-width:0;align-self:start;background:#fff3e0;border:1px solid #f5cf99;border-radius:12px;padding:22px}
.executive-next .executive-label{color:#a35500;flex-wrap:wrap}
.executive-next .executive-label>span:first-child{background:#f5cf99}
.executive-next :deep(.p-tag){font-size:11px;padding:3px 7px;margin-left:auto}
.executive-next__question{font-size:18px;line-height:1.65;font-weight:650;letter-spacing:-.025em;color:#a35500;word-break:keep-all;overflow-wrap:anywhere;margin:0}
.executive-next__reason{border-top:1px solid #f5cf99;margin-top:18px;padding-top:14px}
.executive-next__reason>span{font-size:12px;font-weight:700;color:#a35500}
.executive-next__reason>p{font-size:15px;line-height:1.75;color:#766147;word-break:keep-all;overflow-wrap:anywhere;margin:6px 0 0}
.executive-next details{font-size:14px;line-height:1.75;color:#a35500;margin-top:18px;padding-top:14px;border-top:1px solid #f5cf99}
.executive-next summary{cursor:pointer;font-weight:600}
.executive-next details>div{margin-top:14px}
.executive-next details strong{display:block;font-size:15px;font-weight:600}
.executive-next details p{margin:6px 0 0;font-size:14px}
article.preview-report.is-workspace .preview-report__section-heading h3{font-size:20px;letter-spacing:-.035em;line-height:1.5}
.preview-report.is-workspace .preview-report__source-count,.preview-report.is-workspace .preview-report__unit{font-size:12px}
.preview-report.is-workspace .preview-report__caption{font-size:14px;line-height:1.75;margin:10px 0 16px!important}
.preview-report.is-workspace .preview-report__analysis{padding-bottom:0;border-bottom:0;margin:26px 0}
.preview-report.is-workspace .preview-report__findings{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:18px}
.preview-report.is-workspace .preview-report__findings>li{padding:22px;border:1px solid #d8e4df;border-top:3px solid #6d9083;border-radius:10px;background:#fff;min-width:0}
.finding-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}
.finding-number{font-size:12px;color:#7d928c;font-weight:650;font-variant-numeric:tabular-nums}
.preview-report.is-workspace .preview-report__findings :deep(.p-tag){font-size:12px;padding:4px 8px;border-radius:5px}
.preview-report.is-workspace .preview-report__findings>li>p{font-size:17px;line-height:1.8;letter-spacing:-.02em;color:#2b4030;margin:14px 0 0;word-break:keep-all;overflow-wrap:anywhere}
.preview-report.is-workspace .preview-report__findings>li.is-judgment{grid-column:1/-1;background:#f1f5f3;border-top-color:#91aba0}
.preview-report.is-workspace .preview-report__findings>li>p.preview-report__uncertainty{padding:12px 14px;background:#fff;border-left:3px solid #98b2a5;border-radius:0 5px 5px 0;font-size:15px;line-height:1.7;color:#4f675b}
.preview-report.is-workspace .preview-report__uncertainty strong{font-weight:700;margin-right:6px;color:#3c6055}
.preview-report.is-workspace .preview-report__finding-sources{font-size:13px;margin-top:18px;color:#486c60}
.preview-report.is-workspace .preview-report__finding-sources summary{width:fit-content;border-bottom:1px dashed #9eb6a9;padding-bottom:2px}
article.preview-report.is-workspace .preview-report__finding-sources :deep(.p-button){font-size:13px;line-height:1.65;padding:12px 0;min-height:40px}
.preview-report.is-workspace .preview-report__finding-sources strong{font-size:14px}
.preview-report.is-workspace .preview-report__metrics{background:#f4f7f5;border:1px solid #dce7e1;border-radius:10px;padding:24px;margin-top:26px;margin-bottom:28px}
.preview-report.is-workspace .preview-report__metrics>div>span{font-size:14px}
.preview-report.is-workspace .preview-report__metrics p,.preview-report.is-workspace .preview-report__metrics strong>small{font-size:12px}
.preview-report.is-workspace .preview-report__metrics strong{font-size:36px;line-height:1.35}
.preview-report.is-workspace .preview-report__metrics strong.long-number{font-size:24px}
.preview-report.is-workspace .preview-report__section{padding-bottom:22px;margin-bottom:24px}
.preview-report.is-workspace .preview-report__table :deep(th){font-size:13px!important;padding:13px 14px!important;color:#4e605b!important;background:#edf4f1!important}
.preview-report.is-workspace .preview-report__table :deep(td){font-size:15px!important;padding:15px 14px!important}
.preview-report.is-workspace .preview-report__table :deep(.report-direction){font-size:13px!important}
.preview-report.is-workspace .preview-report__table-note{font-size:12px;line-height:1.7}
.preview-report.is-workspace .report-appendix{border:1px solid #dde6e1;border-radius:8px;margin:12px 0;overflow:hidden}
.preview-report.is-workspace .report-appendix>summary{display:flex;justify-content:space-between;gap:16px;padding:17px 18px;list-style:none;cursor:pointer;font-size:14px;font-weight:600;color:#415d54;background:#f8faf8;align-items:center}
.preview-report.is-workspace .report-appendix>summary::-webkit-details-marker{display:none}
.preview-report.is-workspace .report-appendix>summary>span:first-child{display:flex;align-items:center;gap:9px}
.preview-report.is-workspace .report-appendix>summary>span:last-child{font-size:12px;font-weight:500;color:#64786f;margin-left:auto}
.preview-report.is-workspace .report-appendix>summary:after{content:'+';font-size:20px;font-weight:400;color:#81978d}
.preview-report.is-workspace .report-appendix[open]>summary:after{content:'−'}
.preview-report.is-workspace .report-appendix>.preview-report__section,.preview-report.is-workspace .report-appendix>.preview-report__next{padding:20px;margin:0;border:0}
.preview-report.is-workspace .report-appendix :deep(.agent-report-results){padding:0 20px 20px}
.preview-report.is-workspace .report-analysis-appendix :deep(.finance-section),.preview-report.is-workspace .report-analysis-appendix :deep(.finance-pending){margin-left:20px;margin-right:20px}
.report-editorial-pending{font-size:14px;line-height:1.8;color:#6f8073;border-left:3px solid #aec3b7;padding:12px 16px;margin:24px 0;background:#f7faf8}
article.preview-report.is-workspace .preview-report__sources :deep(.p-button){font-size:14px;min-height:40px;padding:6px 0}
.preview-report.is-workspace .preview-report__conditions{font-size:14px}
.preview-report.is-workspace .preview-report__requirements strong{font-size:15px}
.preview-report.is-workspace .preview-report__requirements p{font-size:15px;line-height:1.8}
.preview-report.is-workspace .preview-report__requirements :deep(.p-tag){font-size:12px}
.preview-report.is-workspace .preview-report__footer{margin-top:26px;padding-top:14px}
.preview-report.is-workspace .preview-report__footer p{font-size:11px;line-height:1.8}
.preview-report.is-workspace .preview-report__footer>span{font-size:10px}
@media(max-width:1000px){.executive-overview.has-next{grid-template-columns:1fr}.executive-next{max-width:none}.executive-overview{gap:20px}.executive-scope{margin-top:20px}.preview-report.is-workspace .preview-report__findings{gap:14px}}
@media(max-width:600px){.preview-report.is-workspace{padding:22px 18px!important}.preview-report.is-workspace .preview-report__header{align-items:flex-start;gap:12px}.preview-report.is-workspace .preview-report__title{font-size:20px!important}.preview-report.is-workspace .preview-report__basis{font-size:12px}.preview-report.is-workspace .preview-report__eyebrow{font-size:9px}.preview-report.is-workspace .preview-report__status :deep(.p-tag){font-size:11px;padding:5px 7px}.executive-overview{padding:23px 0;margin-bottom:22px}.executive-conclusion>h3,.executive-conclusion>h3.is-long{font-size:23px!important;line-height:1.55!important}.executive-context{font-size:15px}.executive-scope{gap:16px}.executive-scope>div{min-width:110px}.executive-scope strong{font-size:24px}.executive-next{padding:18px}.executive-next__question{font-size:17px}.preview-report.is-workspace .preview-report__findings{grid-template-columns:1fr}.preview-report.is-workspace .preview-report__findings>li{padding:18px}.preview-report.is-workspace .preview-report__findings>li>p{font-size:16px}.preview-report.is-workspace .preview-report__findings>li>p.preview-report__uncertainty{font-size:15px}.preview-report.is-workspace .preview-report__metrics{padding:18px 12px}.preview-report.is-workspace .preview-report__metrics strong{font-size:25px!important}.preview-report.is-workspace .preview-report__metrics strong.long-number{font-size:19px!important}.preview-report.is-workspace .preview-report__metrics>div{padding:0 9px}.preview-report.is-workspace .preview-report__metrics>div>span{font-size:12px}.preview-report.is-workspace .report-appendix>summary{padding:15px 13px;gap:8px}.preview-report.is-workspace .report-appendix>summary>span:last-child{font-size:11px}.preview-report.is-workspace .report-appendix>.preview-report__section,.preview-report.is-workspace .report-appendix>.preview-report__next{padding:16px}.preview-report.is-workspace .preview-report__footer{padding-right:0}}
</style>
