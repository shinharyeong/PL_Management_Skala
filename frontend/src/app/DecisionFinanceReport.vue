<script setup>
import { computed } from 'vue'
import PButton from 'primevue/button'
import { formatMoney, formatRoundedMoney, chartGeometry } from '../lib/decimal-display.js'

const props = defineProps({ finance: Object, goal: Object, context: Object, sections: { type: Array, default: () => [] }, part: { type: String, default: 'all' } })
const emit = defineEmits(['source'])

/** 금융 조회 원문에서 확인한 현재 전망 지표만 반환한다.
 * Args: 없음. Returns: KPI 표시 행. Raises: 없음. Side Effects: 없음.
 */
function currentMetrics() {
  const metrics = props.finance?.company?.metrics || []
  if (metrics.length) return metrics
  return props.goal ? [{ key: 'OP', label: '영업이익 전망', actualWon: props.goal.baselineProfitWon, planDifferenceWon: null, favorability: 'UNKNOWN' }] : []
}
const metrics = computed(currentMetrics)

/** 조회 상태의 사유를 현재 금액이나 영 건으로 대체하지 않고 설명한다.
 * Args: tool 도구명, fallback 로컬 상태. Returns: 상태 메시지. Raises: 없음. Side Effects: 없음.
 */
function sectionMessage(tool, fallback = 'UNQUERIED') {
  const section = props.sections.find(item => item.tool === tool)
  if (section?.message && !['READY', 'EMPTY'].includes(section.status)) return section.message
  const state = section?.status || fallback
  return { UNQUERIED: '이번 보고서에서는 아직 조회하지 않았습니다.', NOT_RECHECKED: '이전 보고서에서 확인했지만 이번 실행에서 다시 확인하지 못했습니다.',
    FAILED: '조회를 완료하지 못했습니다. 데이터가 없는 것으로 판단하지 않습니다.', INVALID: '반환된 금액 형식을 확인하지 못해 표시를 보류했습니다.',
    PARTIAL: '일부 값이 확인되지 않았습니다. 확인한 값만 표시합니다.', EMPTY: '조회는 완료했으나 해당 범위의 자료가 없습니다.' }[state] || ''
}

/** 본문에 이미 표시하지 않는 미완료 검토 범위만 안내한다.
 * Args: 없음. Returns: 이전 검토의 미확인 항목. Raises: 없음. Side Effects: 없음.
 */
function pendingSections() {
  const sections = props.sections.filter(section => !['company_pnl', 'organization_pnl'].includes(section.tool)
    && ['FAILED', 'NOT_RECHECKED', 'UNQUERIED'].includes(section.status))
  for (const failure of props.finance?.failures || []) {
    if (!failure.invalid || sections.some(section => section.tool === failure.tool)) continue
    sections.push({ tool: failure.tool, label: { report_item_breakdown: '손익 항목 비교', pnl_waterfall: '손익 구성', monthly_pnl: '기준월 실적', financial_trends: '과거 확정 손익' }[failure.tool] || '조회 결과', status: 'FAILED', message: '반환된 자료의 표시 형식을 확인하지 못했습니다. 원문 확인이 필요합니다.' })
  }
  return sections
}
const pending = computed(pendingSections)

/** 본문에만 억원 소수 둘째 자리 반올림 표시를 적용한다.
 * Args: value 원 금액. Returns: 표시 문자열 또는 대시. Raises: 없음. Side Effects: 원값·계산 결과 변경 없음.
 */
function money(value) { return formatRoundedMoney(value, 'HUNDRED_MILLION', 2) }

/** 본문 금액의 마우스 설명에 반올림하지 않은 원값을 보존한다.
 * Args: value 원 금액. Returns: 원 단위 정밀 문자열 또는 자료 없음. Raises: 없음. Side Effects: 없음.
 */
function exactTitle(value) { return value == null ? '자료 없음' : `원금액 ${formatMoney(value, 'KRW')}원 · 반올림 전 ${formatMoney(value, 'HUNDRED_MILLION')}억 원` }

/** 실제 차액에만 양수 부호를 붙인다.
 * Args: value 금액. Returns: 부호 있는 표시. Raises: 없음. Side Effects: 없음.
 */
function signed(value) { const result = money(value); return result !== '—' && !/^0(?:\.0+)?$/.test(result) && !result.startsWith('-') ? `+${result}` : result }

/** 이익 영향의 부호 또는 서버의 유불리를 색상에 연결한다.
 * Args: value 정밀 차액 또는 서버 판정. Returns: CSS 클래스. Raises: 없음.
 * Side Effects: 없음; 비용 증감을 이익 증감으로 임의 해석하지 않는다.
 */
function tone(value) {
  if (value === 'FAVORABLE') return 'is-positive'
  if (value === 'UNFAVORABLE') return 'is-negative'
  return typeof value === 'string' && /^-\d/.test(value) ? 'is-negative' : ''
}

/** 기존 계산기가 반환한 목표 초과·부족액만 선택한다.
 * Args: 없음. Returns: 목표 비교 금액 또는 null. Raises: 없음. Side Effects: 없음.
 */
function goalDifference() { return props.goal ? props.goal.forecastMeetsTarget ? props.goal.surplusWon : props.goal.gapWon : null }
const difference = computed(goalDifference)

/** 원 금액을 변경하지 않고 손익 구성 막대의 길이만 계산한다.
 * Args: steps 손익 구성 단계. Returns: 백분율 길이 배열. Raises: 없음.
 * Side Effects: 없음; BigInt 정밀 비교 뒤 제한된 차트 좌표만 Number로 표현한다.
 */
function barWidths(steps) {
  const geometry = chartGeometry(steps.map(step => step.amountWon))
  return geometry.positions.map(position => Math.abs(position - geometry.zero))
}

/** 사용자가 선택한 현재 실행의 원문을 열도록 알린다.
 * Args: id 관찰 ID. Returns: 없음. Raises: 없음. Side Effects: source 이벤트 발생.
 */
function openSource(id) { if (id) emit('source', id) }
</script>

<template>
  <section v-for="section in part !== 'details' ? finance?.history || [] : []" :key="section.scopeKey" class="finance-section" aria-label="과거 확정 손익 비교">
    <div class="finance-heading"><div><h3>과거 확정 손익 비교</h3><p>{{ section.fromMonth }} ~ {{ section.toMonth }} · {{ section.selectedOrganizationId ? `선택 조직 ${section.selectedOrganizationId}` : '기준본에 포함된 전체 조직' }} · 단위: 억 원</p></div><PButton label="과거 손익 원문" text size="small" @click="openSource(section.sourceObservationId)" /></div>
    <p class="finance-note">각 월의 확정 실적과 당시 고정 계획을 비교한 서버 합계입니다. 현재 연간 전망과 별도로 표시합니다.</p>
    <div v-if="section.annual.length" class="finance-table-wrap"><table><thead><tr><th>연도 · 확인 범위</th><th>실적 매출</th><th>실적 비용</th><th>실적 이익</th><th>계획 이익</th><th>계획 차이</th></tr></thead><tbody><tr v-for="row in section.annual" :key="row.id"><th>{{ row.year }}년<span>{{ row.monthCount }}개월 · {{ row.organizationCount }}개 조직 · {{ row.fullPeriodCoverage ? '연간 전체 범위' : '일부 기간·조직 또는 금액 미확인' }}</span></th><td :title="exactTitle(row.actualRevenueWon)">{{ money(row.actualRevenueWon) }}</td><td :title="exactTitle(row.actualCostWon)">{{ money(row.actualCostWon) }}</td><td :title="exactTitle(row.actualProfitWon)"><strong>{{ money(row.actualProfitWon) }}</strong></td><td :title="exactTitle(row.planProfitWon)">{{ money(row.planProfitWon) }}</td><td :class="tone(row.profitDifferenceWon)" :title="exactTitle(row.profitDifferenceWon)">{{ signed(row.profitDifferenceWon) }}</td></tr></tbody></table></div>
    <p v-else class="finance-empty">해당 기간의 확정 손익 합계가 없습니다.</p>
    <details v-if="section.monthly.length" class="finance-detail"><summary>월별 확정 실적 {{ section.monthly.length }}개월 보기</summary><div class="finance-table-wrap"><table><thead><tr><th>기간 · 확인 범위</th><th>매출</th><th>비용</th><th>이익</th><th>계획 차이</th></tr></thead><tbody><tr v-for="row in section.monthly" :key="row.id"><th>{{ row.year }}년 {{ row.month }}월<span>{{ row.organizationCount }}개 조직 · {{ row.fullPeriodCoverage ? '범위 충족' : '일부 자료 미확인' }}</span></th><td :title="exactTitle(row.actualRevenueWon)">{{ money(row.actualRevenueWon) }}</td><td :title="exactTitle(row.actualCostWon)">{{ money(row.actualCostWon) }}</td><td :title="exactTitle(row.actualProfitWon)">{{ money(row.actualProfitWon) }}</td><td :class="tone(row.profitDifferenceWon)" :title="exactTitle(row.profitDifferenceWon)">{{ signed(row.profitDifferenceWon) }}</td></tr></tbody></table></div></details>
    <p class="finance-note">합계는 조회 범위 전체의 집계입니다. 현재 원문 페이지: {{ section.offset + (section.returned ? 1 : 0) }}번째부터 {{ section.returned }}개 / 전체 조직·월 {{ section.total }}개<span v-if="section.hasMore"> · 다음 원문 페이지 있음</span>. 집계 확인과 개별 원문 검토 범위는 다릅니다.</p>
    <p v-if="!section.complete" class="finance-empty">요청한 기간의 확정본·조직 또는 금액에 누락이 있습니다. 표시된 부분 합계를 전체 연간 실적으로 해석하지 않습니다.</p>
  </section>
  <section v-if="part !== 'details' && (metrics.length || !finance?.history?.length)" class="finance-overview" aria-label="확인된 연간 손익">
    <div class="finance-heading"><div><h3>숫자로 보는 현재 전망</h3><p>{{ context?.baseMonth ? `1~${context.baseMonth}월 실적${context.baseMonth < 12 ? ` + ${context.baseMonth + 1}~12월 추정` : ''}` : '선택한 확정본의 연간 전망' }} · 단위: 억 원 · 소수 둘째 자리 반올림</p></div><PButton v-if="finance?.company?.sourceObservationId" label="손익 원문" text size="small" @click="openSource(finance.company.sourceObservationId)" /></div>
    <div v-if="metrics.length" class="finance-metrics" :class="{ 'has-one': metrics.length === 1 }">
      <div v-for="metric in metrics" :key="metric.key" :class="{ 'is-profit': metric.key === 'OP' }"><span>{{ metric.label }}</span><strong :title="exactTitle(metric.actualWon)">{{ money(metric.actualWon) }}</strong><p v-if="metric.planDifferenceWon != null" :class="tone(metric.favorability)">계획 대비 <b :title="exactTitle(metric.planDifferenceWon)">{{ signed(metric.planDifferenceWon) }}</b></p><p v-else>계획 비교 {{ finance?.company?.metrics?.length ? '자료 없음' : '미조회' }}</p></div>
    </div>
    <p v-else class="finance-empty"><i class="pi pi-info-circle" aria-hidden="true" />전사 손익: {{ sectionMessage('company_pnl', finance?.company?.status) }}</p>
    <p v-if="finance?.company?.metrics?.length" class="finance-basis">비교 기준: 확정 연간 계획 · 현재 전망은 선택한 마스터, 계획은 조회 시점 기준입니다.</p>
    <p v-if="metrics.length && !['READY', 'UNQUERIED'].includes(finance?.company?.status)" class="finance-note">{{ sectionMessage('company_pnl', finance?.company?.status) }}</p>
    <div v-if="goal" class="finance-goal"><div><span>경영 목표</span><strong :title="exactTitle(goal.targetProfitWon)">{{ money(goal.targetProfitWon) }}<small>억 원</small></strong></div><div :class="goal.forecastMeetsTarget ? 'is-positive' : 'is-negative'"><span>{{ goal.forecastMeetsTarget ? '목표 초과 전망' : '목표까지 부족액' }}</span><strong :title="exactTitle(difference)">{{ money(difference) }}<small>억 원</small></strong></div><p>전망 기준 비교이며 실적 달성을 뜻하지 않습니다.</p></div>
    <details v-if="finance?.company?.rows?.length" class="finance-detail"><summary>전사 손익 항목 {{ finance.company.rows.length }}개 보기</summary><div class="finance-table-wrap"><table><thead><tr><th>보고 항목</th><th>연간 전망</th><th>계획 대비 차이</th></tr></thead><tbody><tr v-for="row in finance.company.rows" :key="row.id"><th>{{ row.name }}</th><td :title="exactTitle(row.actualWon)">{{ money(row.actualWon) }}</td><td :title="exactTitle(row.planDifferenceWon)">{{ signed(row.planDifferenceWon) }}</td></tr></tbody></table></div><p class="finance-note">상위 합계와 하위 항목을 함께 표시하므로 행 전체를 합산하지 않습니다.</p></details>
  </section>

  <section v-if="part !== 'summary' && finance?.months?.length" class="finance-section" aria-label="기준월 실적 비교">
    <div v-for="section in finance.months" :key="section.sourceObservationId" class="finance-item-group">
      <div class="finance-heading"><div><h3>{{ section.year }}년 {{ section.month }}월 실적</h3><p>연간 전망과 별도인 한 달의 실적 · 확정 계획 대비 · 단위: 억 원</p></div><PButton label="월간 원문" text size="small" @click="openSource(section.sourceObservationId)" /></div>
      <div class="finance-table-wrap"><table><thead><tr><th>전체 마스터 조직 합계</th><th>당월 실적</th><th>계획 대비 차이</th></tr></thead><tbody><tr v-for="metric in section.metrics" :key="metric.key"><th>{{ { OP: '영업이익', REVENUE: '매출', COST: '영업비용' }[metric.key] }}</th><td :title="exactTitle(metric.actualWon)">{{ money(metric.actualWon) }}</td><td :class="tone(metric.favorability)" :title="exactTitle(metric.planDifferenceWon)">{{ signed(metric.planDifferenceWon) }}</td></tr></tbody></table></div>
      <p class="finance-note">위 합계는 전체 마스터 조직 기준입니다. 아래 {{ section.selectedOrganizationId ? '선택 조직' : '조직별' }} 표의 범위와 구분합니다.</p>
      <div v-if="section.organizations.length" class="finance-table-wrap"><table><thead><tr><th>조직</th><th>당월 영업이익</th><th>계획 대비 차이</th></tr></thead><tbody><tr v-for="row in section.organizations" :key="row.id"><th>{{ row.name }}</th><td :title="exactTitle(row.actualWon)">{{ money(row.actualWon) }}</td><td :title="exactTitle(row.planDifferenceWon)">{{ signed(row.planDifferenceWon) }}</td></tr></tbody></table></div>
      <p v-else class="finance-empty">조회된 월간 조직별 비교 자료가 없습니다.</p>
    </div>
  </section>

  <section v-if="part !== 'summary' && finance?.items?.length" class="finance-section" aria-label="조직별 손익 항목 비교">
    <div class="finance-heading"><div><h3>차이를 만든 매출·비용 항목</h3><p>동일 제출본 계획 대비 · 이익 영향 절댓값 큰 순 · 단위: 억 원</p></div></div>
    <p class="finance-note">위 전사 손익의 확정 연간 계획과 비교 기준이 다릅니다. 항목별 차이를 전사 계획 차이와 직접 합산하지 않습니다.</p>
    <div v-for="section in finance.items" :key="section.sourceObservationId" class="finance-item-group">
      <div class="finance-table-wrap"><table><thead><tr><th>조직 · 항목</th><th>계획</th><th>전망</th><th>이익 영향</th></tr></thead><tbody><tr v-for="row in section.rows.slice(0, 6)" :key="row.id"><th><span>{{ row.kind === 'COST' ? '비용' : '매출' }}</span>{{ row.label }}</th><td :title="exactTitle(row.planWon)">{{ money(row.planWon) }}</td><td :title="exactTitle(row.forecastWon)">{{ money(row.forecastWon) }}</td><td :class="tone(row.profitImpactWon)"><strong :title="exactTitle(row.profitImpactWon)">{{ signed(row.profitImpactWon) }}</strong></td></tr></tbody></table></div>
      <p v-if="!section.rows.length" class="finance-empty">{{ section.invalidCount ? '항목 형식을 확인하지 못해 표시를 보류했습니다.' : '해당 범위의 손익 항목이 없습니다.' }}</p>
      <details v-if="section.rows.length > 6" class="finance-detail"><summary>나머지 {{ section.rows.length - 6 }}개 항목 보기</summary><div class="finance-table-wrap"><table><thead><tr><th>조직 · 항목</th><th>계획</th><th>전망</th><th>이익 영향</th></tr></thead><tbody><tr v-for="row in section.rows.slice(6)" :key="row.id"><th>{{ row.label }}</th><td :title="exactTitle(row.planWon)">{{ money(row.planWon) }}</td><td :title="exactTitle(row.forecastWon)">{{ money(row.forecastWon) }}</td><td :class="tone(row.profitImpactWon)" :title="exactTitle(row.profitImpactWon)">{{ signed(row.profitImpactWon) }}</td></tr></tbody></table></div></details>
      <div class="finance-source-line"><span>조회 {{ section.rows.length }}개<span v-if="section.total != null"> / 해당 범위 {{ section.total }}개</span><span v-if="section.hasMore"> · 미조회 항목 있음</span><span v-if="section.invalidCount"> · 형식 확인 필요 {{ section.invalidCount }}개</span></span><PButton label="항목 근거" text size="small" @click="openSource(section.sourceObservationId)" /></div>
    </div>
    <p class="finance-note">이익 영향은 계획과 전망의 차이입니다. 앞으로 확보할 수 있는 개선 가능액이 아닙니다. 누락 값은 ‘—’로 표시합니다.</p>
  </section>

  <section v-if="part !== 'summary' && finance?.waterfalls?.length" class="finance-section" aria-label="연간 손익 구성">
    <div class="finance-heading"><div><h3>매출에서 영업이익까지</h3><p>연간 전망의 구성 · 계획 대비 증감 그래프가 아닙니다 · 단위: 억 원</p></div></div>
    <div v-for="section in finance.waterfalls" :key="section.sourceObservationId">
      <div v-for="(step, index) in section.steps" :key="step.id" class="finance-flow-row" :class="{ 'is-deduction': step.kind === 'DEDUCTION' }"><div><span>{{ step.name }}</span><small>{{ step.kind === 'DEDUCTION' ? '차감 비용' : '합계' }}</small></div><div class="finance-flow-track" aria-hidden="true"><span :style="{ width: `${barWidths(section.steps)[index]}%` }" /></div><strong :title="exactTitle(step.amountWon)">{{ money(step.amountWon) }}</strong></div>
      <div class="finance-source-line"><span v-if="!section.steps.length">조회된 구성 항목이 없습니다.</span><PButton label="손익 구성 원문" text size="small" @click="openSource(section.sourceObservationId)" /></div>
    </div>
  </section>

  <section v-if="part !== 'summary' && finance?.explanations?.length" class="finance-section" aria-label="관련 조직 회신">
    <div class="finance-heading"><div><h3>숫자와 함께 확인할 조직 회신</h3><p>이번에 읽은 원문 {{ finance.explanations.length }}건 · 전체 소명 건수가 아닙니다</p></div></div>
    <p class="finance-note">회신은 표시된 월·비교 기준에 대한 담당자의 설명입니다. 연간 차이 전체의 원인이나 검증된 개선 효과로 해석하지 않습니다.</p>
    <div v-for="item in finance.explanations.slice(0, 3)" :key="item.id" class="finance-explanation"><div><strong>{{ item.label }}</strong><span>{{ item.year }}년 {{ item.month }}월 · {{ item.comparisonLabel }}</span><span v-if="item.provenanceLabel">{{ item.provenanceLabel }}</span><span v-if="item.active === false">현재 검토 대상에서 제외된 이력</span><span v-if="typeof item.isLatestSubmission === 'boolean'">{{ item.isLatestSubmission ? '해당 기간의 최신 확정 제출본' : '이전 수정본의 소명 이력' }}</span></div><blockquote>{{ item.answer }}</blockquote><p v-if="item.reviewNote" class="finance-note"><strong>{{ item.reviewerRole === 'PLANNER' ? '기획팀 기록 의견' : '기록된 검토 의견' }}</strong> · {{ item.reviewNote }}</p><p v-if="item.inheritedReview" class="finance-note"><strong>이전 소명 검토 의견 · 원소명 {{ item.inheritedReview.sourceExplanationId }}</strong> · {{ item.inheritedReview.reviewNote }}<br>{{ item.inheritedReview.reviewedAt }}</p><PButton label="소명 원문 확인" text size="small" @click="openSource(item.sourceObservationId)" /></div>
    <details v-if="finance.explanations.length > 3" class="finance-detail"><summary>나머지 회신 {{ finance.explanations.length - 3 }}건 보기</summary><div v-for="item in finance.explanations.slice(3)" :key="item.id" class="finance-explanation"><div><strong>{{ item.label }}</strong><span>{{ item.year }}년 {{ item.month }}월 · {{ item.comparisonLabel }}</span><span v-if="item.provenanceLabel">{{ item.provenanceLabel }}</span><span v-if="item.active === false">현재 검토 대상에서 제외된 이력</span><span v-if="typeof item.isLatestSubmission === 'boolean'">{{ item.isLatestSubmission ? '해당 기간의 최신 확정 제출본' : '이전 수정본의 소명 이력' }}</span></div><blockquote>{{ item.answer }}</blockquote><p v-if="item.reviewNote" class="finance-note"><strong>{{ item.reviewerRole === 'PLANNER' ? '기획팀 기록 의견' : '기록된 검토 의견' }}</strong> · {{ item.reviewNote }}</p><p v-if="item.inheritedReview" class="finance-note"><strong>이전 소명 검토 의견 · 원소명 {{ item.inheritedReview.sourceExplanationId }}</strong> · {{ item.inheritedReview.reviewNote }}<br>{{ item.inheritedReview.reviewedAt }}</p><PButton label="소명 원문 확인" text size="small" @click="openSource(item.sourceObservationId)" /></div></details>
  </section>

  <aside v-if="part !== 'summary' && pending.length" class="finance-pending" aria-label="아직 확인되지 않은 검토 범위"><strong>이어 확인할 보고서 항목</strong><ul><li v-for="section in pending" :key="section.tool"><b>{{ section.label }}</b><span>{{ section.message || sectionMessage(section.tool, section.status) }}</span></li></ul></aside>
</template>

<style scoped>
.finance-overview,.finance-section{padding:24px 0;border-bottom:1px solid #dde5e2;color:#243a2b;min-width:0}.finance-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px}.finance-heading h3{font-size:20px;line-height:1.5;margin:0;font-weight:750;letter-spacing:-.025em}.finance-heading p,.finance-basis{font-size:14px;line-height:1.7;color:#637066;margin:7px 0 0}.finance-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;margin:24px 0 16px}.finance-metrics>div{padding:0 24px;border-left:1px solid #dde5e2;min-width:0}.finance-metrics>div:first-child{border:0;padding-left:0}.finance-metrics>div>span{display:block;font-size:14px;font-weight:650;color:#526456}.finance-metrics>div>strong{display:block;font-size:clamp(24px,2.3vw,34px);line-height:1.4;letter-spacing:-.045em;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;margin:7px 0}.finance-metrics>.is-profit>strong{color:#175b44}.finance-metrics p{font-size:15px;line-height:1.6;color:#647366;margin:0}.finance-metrics p b{font-variant-numeric:tabular-nums}.finance-metrics.has-one{grid-template-columns:1fr}.is-negative{color:#d22030!important}.is-positive{color:#167056!important}.finance-goal{display:flex;align-items:center;gap:24px;padding:18px 20px;background:#f0f6f3;border-radius:6px;margin-top:18px;flex-wrap:wrap}.finance-goal>div>span{font-size:14px;display:block}.finance-goal strong{font-size:22px;line-height:1.5;display:block;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.finance-goal small{font-size:13px;font-weight:500;margin-left:5px}.finance-goal>p{font-size:13px;color:#637066;margin:0 0 0 auto}.finance-note{font-size:14px;line-height:1.75;color:#657168;margin:10px 0 16px}.finance-empty{font-size:15px;line-height:1.75;display:flex;align-items:flex-start;gap:8px;padding:13px 16px;margin:12px 0;background:#f4f7f6;color:#59695c;border-left:3px solid #aebfba}.finance-empty>i{margin-top:5px;flex-shrink:0}.finance-table-wrap{overflow-x:auto;max-width:100%}table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.65;font-variant-numeric:tabular-nums}thead{background:#edf4f1;color:#506763}th,td{padding:13px 14px;border-bottom:1px solid #dfe7e3;text-align:right;vertical-align:top;overflow-wrap:anywhere;min-width:85px}th:first-child{text-align:left;width:45%;min-width:190px}tbody th{font-weight:550}tbody th>span{display:block;font-size:12px;color:#6e7c70;margin-bottom:3px}td strong{font-size:15px}.finance-detail{margin-top:16px;border:1px solid #dfe7e3;border-radius:5px;font-size:14px}.finance-detail>summary{cursor:pointer;min-height:44px;padding:12px 15px;font-weight:600;color:#4b6662;line-height:1.7}.finance-detail>.finance-note{padding:0 15px}.finance-source-line{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;color:#657168;font-size:13px;margin-top:10px}.finance-source-line :deep(.p-button),.finance-heading :deep(.p-button),.finance-explanation :deep(.p-button){font-size:13px!important;min-height:36px;flex-shrink:0}.finance-item-group+.finance-item-group{margin-top:24px}.finance-flow-row{display:grid;grid-template-columns:minmax(130px,1fr) minmax(80px,2fr) minmax(100px,1fr);gap:18px;align-items:center;padding:12px 0;border-bottom:1px solid #e6edea;font-size:15px;line-height:1.6}.finance-flow-row>div:first-child>span{font-weight:600}.finance-flow-row small{display:block;font-size:12px;color:#6d807b}.finance-flow-row>strong{text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;font-size:16px}.finance-flow-track{height:12px;background:#e9f1ec;border-radius:2px;overflow:hidden}.finance-flow-track>span{display:block;height:100%;background:#446e51;min-width:0}.is-deduction .finance-flow-track>span{background:#9fb4ab}.finance-explanation{padding:18px 0;border-bottom:1px solid #dfe8e3}.finance-explanation>div{display:flex;flex-direction:column;gap:5px}.finance-explanation strong{font-size:16px;line-height:1.6}.finance-explanation>div>span{font-size:13px;line-height:1.65;color:#68796a}.finance-explanation blockquote{font-size:16px;line-height:1.85;margin:12px 0 6px;padding-left:16px;border-left:3px solid #aec5bb;white-space:pre-wrap;overflow-wrap:anywhere;word-break:keep-all;color:#344c37}.finance-detail>.finance-explanation{margin:0 16px}.finance-pending{margin:24px 0;padding:18px 20px;border-left:3px solid #f5cf99;background:#fff3e0;font-size:15px;line-height:1.8;color:#a35500}.finance-pending>strong{font-size:16px}.finance-pending ul{padding-left:20px;margin:10px 0 0}.finance-pending li+li{margin-top:10px}.finance-pending li>span{display:block;font-size:14px}.finance-basis{margin-bottom:4px}
@media(max-width:700px){.finance-heading{gap:8px}.finance-heading h3{font-size:19px}.finance-heading p,.finance-note,.finance-basis{font-size:14px}.finance-metrics{grid-template-columns:1fr;margin:18px 0;gap:16px}.finance-metrics>div{border:0;border-top:1px solid #dce8e2;padding:14px 0 0;display:grid;grid-template-columns:1fr 1.2fr;gap:4px 10px;align-items:baseline}.finance-metrics>div:first-child{border:0;padding:0}.finance-metrics>div>strong{font-size:28px;text-align:right;margin:0}.finance-metrics p{grid-column:1/-1;text-align:right;font-size:14px}.finance-goal{padding:16px;gap:18px}.finance-goal>p{margin:0;flex-basis:100%}.finance-flow-row{grid-template-columns:minmax(110px,1fr) minmax(110px,1fr);gap:8px}.finance-flow-track{grid-row:2;grid-column:1/-1;height:7px}.finance-flow-row>strong{font-size:15px}.finance-source-line{gap:4px}th,td{padding:11px 10px;font-size:14px}.finance-explanation blockquote{font-size:16px}.finance-overview,.finance-section{padding:22px 0}}
@media print{.finance-detail{break-inside:auto}.finance-detail>summary{display:none}.finance-detail>div{display:block}.finance-overview,.finance-section{break-inside:auto}.finance-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.finance-heading :deep(button),.finance-source-line :deep(button),.finance-explanation :deep(button){display:none}}
</style>
