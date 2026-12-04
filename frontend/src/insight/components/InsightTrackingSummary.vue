<script setup>
import { computed } from 'vue'
import { insightAmount, insightAmountTitle, insightRelatedRows, insightVerification, readableMonths } from '../source/insight-presentation.js'

/** 추적 건의 '관련 표'와 '남은 계획 차이'. 판정에 실제로 쓴 월만 보이고, 값이 없으면 0으로 채우지 않는다.
 * Props: track 서버 추적(claim·months·followups·verification·targetMonthChanges). Emits: 없음.
 * Side Effects: 없음; 금액을 계산하거나 원문에서 숫자를 읽지 않는다.
 */
const props = defineProps({ track: { type: Object, required: true } })
const rows = computed(() => insightRelatedRows(props.track))
const check = computed(() => insightVerification(props.track))
const changes = computed(() => (Array.isArray(props.track.targetMonthChanges) ? props.track.targetMonthChanges : []))
const cell = (won, sign = false) => insightAmount(won, { sign })
</script>

<template>
  <div class="tracking-summary">
    <section v-if="rows.length" class="tracking-related" aria-label="관련 표">
      <h3 class="insight-sub">관련 표 <small class="muted">판정에 쓴 월만 · 확정 실적 기준</small></h3>
      <div class="table-scroll"><table class="insight-trend related">
        <thead><tr><th>월</th><th class="number">계획</th><th class="number">확정 실적</th><th class="number">차이</th><th>구분</th></tr></thead>
        <tbody><tr v-for="r in rows" :key="r.month" :class="{ pending: r.state !== 'CONFIRMED' }">
          <td>{{ r.label }}</td>
          <td class="number" :title="insightAmountTitle(r.plan)">{{ cell(r.plan) }}</td>
          <td class="number" :title="insightAmountTitle(r.actual)">{{ r.state === 'CONFIRMED' ? cell(r.actual) : r.state === 'MISSING' ? '자료 없음' : '확정 대기' }}</td>
          <td class="number" :title="insightAmountTitle(r.diff)">{{ r.state === 'CONFIRMED' ? cell(r.diff, true) : '—' }}</td>
          <td><span class="insight-mperiod">{{ r.kind }}</span></td>
        </tr></tbody></table></div>
    </section>

    <section v-if="check" class="tracking-remaining" aria-label="남은 계획 차이">
      <h3 class="insight-sub">남은 계획 차이</h3>
      <div class="tracking-figure" :class="check.state">
        <b>{{ check.label }}</b>
        <strong v-if="check.state === 'value' || check.state === 'zero'" :title="insightAmountTitle(check.won)">{{ cell(check.won, true) }}</strong>
        <strong v-else>{{ check.state === 'waiting' ? '확정 대기' : '비교 근거 필요' }}</strong>
        <small>{{ check.basis }}</small>
      </div>
    </section>

    <details v-if="changes.length" class="tracking-changes">
      <summary>예정월 변경 근거 {{ changes.length }}건</summary>
      <ol><li v-for="(change, index) in changes" :key="`${change.explanationId}-${index}`">
        <strong>{{ readableMonths(change.previousTargetMonth) }} → {{ readableMonths(change.targetMonth) }}</strong>
        <span>{{ readableMonths(change.sourceMonth) }} 회신 · 소명 {{ change.explanationId }}</span>
        <p>“{{ change.quote }}”</p>
      </li></ol>
    </details>
  </div>
</template>

<style scoped>
.tracking-summary{color:var(--text)}
.tracking-figure{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding:10px 0}
.tracking-figure b{font-size:12.5px;font-weight:600;color:var(--muted)}
.tracking-figure strong{font-size:22px;font-weight:750;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.tracking-figure.waiting strong,.tracking-figure.need strong{font-size:15px;font-weight:650;color:var(--muted)}
.tracking-figure small{font-size:12px;color:var(--muted)}
.tracking-changes{font-size:13px;margin-top:10px}.tracking-changes summary{cursor:pointer;font-weight:600}
.tracking-changes ol{padding-left:20px;margin-bottom:0}.tracking-changes li{padding:8px 0}
.tracking-changes li>strong,.tracking-changes li>span{display:block}.tracking-changes li>span{font-size:12px;color:var(--muted);margin-top:3px}
.tracking-changes p{line-height:1.7;margin:6px 0 0;white-space:pre-line;overflow-wrap:anywhere}
</style>
