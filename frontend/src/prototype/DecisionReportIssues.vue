<script setup>
import PButton from 'primevue/button'

defineProps({ issues: { type: Array, default: () => [] } })
const emit = defineEmits(['source'])

/** 실제 검토자 역할이 확인된 기록에만 기획팀 명칭을 붙인다.
 * Args: explanation 원문 검토 기록. Returns: 작성 주체 표시. Raises: 없음. Side Effects: 없음.
 */
function reviewLabel(explanation) { return explanation.reviewerRole === 'PLANNER' ? '기획팀 기록 의견' : '기록된 검토 의견' }

/** 같은 실행에서 확인한 논점 근거 원문을 열도록 알린다.
 * Args: id 관찰 ID. Returns: 없음. Raises: 없음. Side Effects: source 이벤트만 발생한다.
 */
function openSource(id) { if (id) emit('source', id) }
</script>

<template>
  <section class="report-issues" aria-label="핵심 논점과 기획 검토">
    <header class="report-issues__heading"><h3>핵심 논점과 기획 검토</h3><p>확인된 사실에 조직 회신과 검토 의견을 연결했습니다.</p></header>
    <article v-for="(issue, index) in issues" :key="issue.id" class="report-issue">
      <header class="report-issue__title"><span>{{ String(index + 1).padStart(2, '0') }}</span><h4>{{ issue.title }}</h4></header>
      <div class="report-issue__facts"><p v-for="fact in issue.facts" :key="fact.id">{{ fact.text }}<small v-if="fact.uncertainty">{{ fact.uncertainty }}</small></p></div>
      <div v-if="issue.explanations.length" class="report-issue__responses">
        <section v-for="explanation in issue.explanations" :key="explanation.id" class="report-issue__response">
          <div class="report-issue__organization">
            <span class="report-issue__label">조직 소명</span><h5>{{ explanation.label }}</h5>
            <p class="report-issue__period">{{ explanation.year }}년 {{ explanation.month }}월 · {{ explanation.comparisonLabel }}</p>
            <p v-if="explanation.provenanceLabel" class="report-issue__period">{{ explanation.provenanceLabel }}</p>
            <p v-if="typeof explanation.isLatestSubmission === 'boolean'" class="report-issue__period">{{ explanation.isLatestSubmission ? '해당 기간의 최신 확정 제출본' : '이전 수정본의 소명 이력' }}<span v-if="explanation.submissionSeq != null"> · 제출 {{ explanation.submissionSeq }}차</span></p>
            <p v-if="explanation.active === false" class="report-issue__period">현재 검토 대상에서 제외된 이력</p>
            <blockquote>{{ explanation.answer }}</blockquote>
            <PButton label="회신 원문" text size="small" @click="openSource(explanation.sourceObservationId)" />
          </div>
          <div class="report-issue__record">
            <span class="report-issue__label">{{ reviewLabel(explanation) }}</span>
            <template v-if="explanation.reviewNote"><p>{{ explanation.reviewNote }}</p><small v-if="explanation.reviewerName">기록 작성자 · {{ explanation.reviewerName }}</small></template>
            <p v-else class="report-issue__missing">이 회신에 연결된 검토 의견은 확인되지 않았습니다.</p>
            <template v-if="explanation.inheritedReview"><span class="report-issue__label">이전 소명 검토 의견</span><p>{{ explanation.inheritedReview.reviewNote }}</p><small>원소명 {{ explanation.inheritedReview.sourceExplanationId }}<template v-if="explanation.inheritedReview.reviewedAt"> · {{ explanation.inheritedReview.reviewedAt }}</template><template v-if="explanation.inheritedReview.reviewerName"> · {{ explanation.inheritedReview.reviewerName }}</template></small></template>
          </div>
        </section>
        <p class="report-issue__scope">조직 회신은 표시된 기간과 비교 기준의 설명입니다. 연간 차이 전체의 원인이나 검증된 개선 효과로 확정하지 않습니다.</p>
      </div>
      <p v-else class="report-issue__missing">이 논점에 연결해 확인한 소명이 없습니다. 전체 소명이 없다는 뜻은 아닙니다.</p>
      <div class="report-issue__opinion">
        <span class="report-issue__label">기획 검토 의견 <small>AI 초안</small></span>
        <template v-if="issue.opinion"><p>{{ issue.opinion.text }}</p><p v-if="issue.opinion.uncertainty" class="report-issue__limit"><strong>검토 조건</strong> {{ issue.opinion.uncertainty }}</p></template>
        <p v-else class="report-issue__missing">근거를 연결한 기획 검토 초안을 아직 작성하지 못했습니다.</p>
      </div>
      <details v-if="issue.sourceObservationIds.length" class="report-issue__sources"><summary>논점 근거 {{ issue.sourceObservationIds.length }}건</summary><PButton v-for="(id, sourceIndex) in issue.sourceObservationIds" :key="id" :label="`근거 ${sourceIndex + 1} 원문`" icon="pi pi-external-link" text size="small" @click="openSource(id)" /></details>
    </article>
  </section>
</template>

<style scoped>
.report-issues{color:#243a2b;margin:30px 0 34px}.report-issues__heading{padding-bottom:18px;border-bottom:2px solid #324d35}.report-issues__heading h3{font-size:21px!important;font-weight:750;line-height:1.45;letter-spacing:-.03em;margin:0}.report-issues__heading p{font-size:14px;line-height:1.7;color:#687567;margin:7px 0 0}.report-issue{padding:26px 0;border-bottom:1px solid #dfe5dd}.report-issue__title{display:flex;align-items:baseline;gap:16px}.report-issue__title>span{font-size:16px;font-weight:700;color:#668060;font-variant-numeric:tabular-nums}.report-issue__title h4{font-size:23px!important;line-height:1.5;letter-spacing:-.04em;font-weight:750;margin:0}.report-issue__facts{margin:14px 0 20px;padding-left:37px}.report-issue__facts p{font-size:17px;line-height:1.85;margin:8px 0;color:#314a35;word-break:keep-all;overflow-wrap:anywhere}.report-issue__facts small{display:block;font-size:14px;color:#6b7868;line-height:1.7;margin-top:5px}.report-issue__response{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:26px;padding:19px 0;border-top:1px solid #e5e9e1}.report-issue__label{display:block;font-size:13px;font-weight:700;color:#61765a;line-height:1.6;margin-bottom:8px}.report-issue__label>small{display:inline-block;margin-left:8px;padding:1px 6px;font-size:11px;font-weight:550;color:#536448;border:1px solid #c2cfb9;border-radius:3px}.report-issue__organization h5{font-size:16px!important;font-weight:700;line-height:1.6;margin:0;color:#334b35}.report-issue__period{font-size:12px;line-height:1.7;color:#6d7b69;margin:5px 0}.report-issue__organization blockquote{font-size:15px;line-height:1.85;margin:12px 0 4px;padding:0 0 0 13px;border-left:2px solid #c7d0bf;white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere;color:#43583f}.report-issue__record{border-left:1px solid #e2e7dc;padding-left:26px}.report-issue__record>p{font-size:15px;line-height:1.85;white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere;margin:0}.report-issue__record>small{display:block;font-size:12px;line-height:1.7;color:#73816e;margin-top:9px}.report-issue__scope{font-size:12px;line-height:1.75;color:#73816e;margin:1px 0 18px}.report-issue__opinion{border-left:3px solid #78906a;background:#f5f7f2;padding:17px 20px;margin-top:18px}.report-issue__opinion>p{font-size:17px;line-height:1.85;word-break:keep-all;overflow-wrap:anywhere;margin:0;color:#2d472f}.report-issue__opinion>p.report-issue__limit{font-size:14px;color:#68795f;margin-top:12px}.report-issue__limit>strong{font-size:12px;margin-right:6px}.report-issue__missing{font-size:14px!important;line-height:1.8!important;color:#7b806f!important;margin:13px 0}.report-issue__sources{font-size:13px;color:#61785a;margin-top:14px}.report-issue__sources>summary{cursor:pointer;min-height:30px;line-height:1.8}.report-issue :deep(.p-button){min-height:32px;font-size:12px!important;color:#5d7653;padding:4px 8px 4px 0}
@media(max-width:700px){.report-issues{margin:24px 0}.report-issues__heading h3{font-size:20px!important}.report-issue{padding:22px 0}.report-issue__title{gap:10px}.report-issue__title h4{font-size:20px!important}.report-issue__facts{padding-left:0}.report-issue__facts p{font-size:16px}.report-issue__response{grid-template-columns:1fr;gap:16px}.report-issue__record{border-left:0;border-top:1px dashed #dce3d4;padding:15px 0 0}.report-issue__opinion{padding:15px}.report-issue__opinion>p{font-size:16px}}
@media print{.report-issue{break-inside:avoid}.report-issue :deep(button),.report-issue__sources{display:none}}
</style>
