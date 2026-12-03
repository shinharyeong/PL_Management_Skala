<script setup>
import { computed } from 'vue'
import { amountState, insightAmount, insightAmountTitle, monthLabel, readableMonths } from '../source/insight-presentation.js'

/** 추적 건의 금액 요약. 서로 다른 네 값(소명에 적힌 금액·소명 기준월 계획 차이·차이 누계·확인된 차이 감소분/남은 차이)을
 * 각각의 이름으로 보여 주고, 값이 없으면(미제공·계산 불가) 0으로 채우지 않는다. 상태 태그·판정 이유는 상세 제목 쪽에서 한 번만 보인다.
 * Props: track 서버 추적(claim·impactWon·balance·targetMonthChanges). Emits: 없음. Side Effects: 없음; 금액을 계산하거나 원문에서 숫자를 읽지 않는다.
 */
const props = defineProps({ track: { type: Object, required: true } })

/** 계약된 조직·항목 계획 차이 계산만 누계·감소분·남은 차이로 쓴다. Args: 없음. Returns: 범위가 확인된 계산 또는 null. Raises: 없음. Side Effects: 없음. */
function currentBalance() { return props.track.balance?.scope === 'ITEM_PLAN_VARIANCE_REFERENCE' ? props.track.balance : null }
const balance = computed(currentBalance)
/** 서버가 보존한 대상 월 변경 이력만 순서대로 고른다. Args: 없음. Returns: 변경 이력. Raises: 없음. Side Effects: 없음. */
function currentChanges() { return Array.isArray(props.track.targetMonthChanges) ? props.track.targetMonthChanges : [] }
const changes = computed(currentChanges)

/** 금액 한 칸을 만든다. 0은 0으로, 값이 없으면 '확인 자료 없음'으로 구분해 보여 준다.
 * Args: key 식별, label 이름, won 원 단위, hint 설명, sign 부호 표시. Returns: 칸 정보. Raises: 없음. Side Effects: 없음.
 */
function figure(key, label, won, hint, sign = false) {
  const state = amountState(won)
  return { key, label, state, text: state === 'missing' ? '확인 자료 없음' : insightAmount(won, { sign }), title: insightAmountTitle(won), hint: state === 'zero' ? `${hint} (0 — 차이 없음)` : hint }
}

const written = computed(() => {
  const text = typeof props.track.claim?.amountText === 'string' ? props.track.claim.amountText.trim() : ''
  return text ? { key: 'written', label: '소명에 적힌 금액', state: 'text', text, title: '소명 문장에 적힌 금액 표기 그대로예요', hint: '소명 문장에 적힌 그대로예요' } : null
})
const baseDiff = computed(() => props.track.claim?.baseMonth
  ? figure('base', `${monthLabel(props.track.claim.baseMonth)} 계획 차이`, props.track.impactWon, '소명 기준월의 확정 실적 − 계획', true) : null)
const balanceFigures = computed(() => {
  const b = balance.value
  if (!b) return []
  return [
    figure('cumulative', '차이 누계', b.cumulativeDifferenceWon, '확정 실적 기준, 대상 월까지의 계획 차이 합', true),
    figure('offset', '확인된 차이 감소분', b.offsetGapWon, '소명 기준월 차이가 확정 실적에서 줄어든 만큼'),
    figure('remaining', '남은 계획 차이', b.remainingGapWon, '아직 남아 있는 계획 차이'),
  ].filter(item => item.state !== 'missing')
})
const balanceUnavailable = computed(() => !!balance.value && balanceFigures.value.length === 0)
const figures = computed(() => [written.value, baseDiff.value, ...balanceFigures.value].filter(Boolean))
</script>

<template>
  <section class="tracking-summary" aria-label="소명 금액과 확인 현황">
    <dl class="tracking-figures">
      <div v-for="item in figures" :key="item.key" :class="{ missing: item.state === 'missing' }">
        <dt>{{ item.label }}</dt>
        <dd :title="item.title">{{ item.text }}</dd>
        <small>{{ item.hint }}</small>
      </div>
    </dl>
    <p v-if="balanceUnavailable" class="tracking-note">차이 누계와 남은 차이는 확인할 자료가 부족해 계산하지 못했어요.</p>
    <p v-if="balanceFigures.length" class="tracking-note">조직·항목의 계획 차이 기준이며, 개별 거래의 정산 잔액과는 구분됩니다.</p>
    <details v-if="changes.length" class="tracking-changes">
      <summary>예정월 변경 근거 {{ changes.length }}건</summary>
      <ol><li v-for="(change, index) in changes" :key="`${change.explanationId}-${index}`">
        <strong>{{ readableMonths(change.previousTargetMonth) }} → {{ readableMonths(change.targetMonth) }}</strong>
        <span>{{ readableMonths(change.sourceMonth) }} 회신 · 소명 {{ change.explanationId }}</span>
        <p>“{{ change.quote }}”</p>
      </li></ol>
    </details>
  </section>
</template>

<style scoped>
.tracking-summary{border-top:2px solid #365740;padding:14px 0 4px;color:var(--text)}
.tracking-figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px 20px;margin:0}
.tracking-figures>div{min-width:0}
.tracking-figures dt{font-size:12px;font-weight:600;color:var(--muted)}
.tracking-figures dd{margin:3px 0 0;font-size:20px;font-weight:750;letter-spacing:-.03em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.tracking-figures small{display:block;margin-top:2px;font-size:11.5px;line-height:1.45;color:var(--muted)}
.tracking-figures .missing dd{font-size:14px;font-weight:600;color:var(--muted)}
.tracking-note{font-size:12px;line-height:1.7;color:var(--muted);margin:8px 0 0;overflow-wrap:anywhere}
.tracking-changes{font-size:13px;margin-top:10px}.tracking-changes summary{cursor:pointer;font-weight:600}
.tracking-changes ol{padding-left:20px;margin-bottom:0}.tracking-changes li{padding:8px 0}
.tracking-changes li>strong,.tracking-changes li>span{display:block}.tracking-changes li>span{font-size:12px;color:var(--muted);margin-top:3px}
.tracking-changes p{line-height:1.7;margin:6px 0 0;white-space:pre-line;overflow-wrap:anywhere}
</style>
