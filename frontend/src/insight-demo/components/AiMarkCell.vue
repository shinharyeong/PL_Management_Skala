<script setup>
import { ref } from 'vue'
import { sheetChipClass } from '../format.js'
import { goInsight } from '../source/use-insight.js'
import AiEvidenceCard from './AiEvidenceCard.vue'
import '../insight.css'

/** 월간 시트 표의 항목 이름 옆에 붙는 AI 칩(사람이 분류한 이연 효과·일시적 효과일 때만). 누르면 근거 카드가 열린다. 칩과 카드 내용은 mark(데이터)를 그대로 표시한다.
 * Props: mark MonthlyMark. Emits: detail(자세히 보기). */
defineProps({ mark: { type: Object, required: true } })
const emit = defineEmits(['detail'])
const anchor = ref(null)
function toggle(event) { anchor.value = anchor.value ? null : event.currentTarget.getBoundingClientRect() }
</script>

<template>
  <span v-if="mark.chip || mark.card" class="ai-mark-cell">
    <button type="button" class="ai-chip" :class="sheetChipClass(mark.chip?.kind)" :aria-expanded="!!anchor" @click.stop.prevent="toggle"><span class="ai-mark">AI</span>{{ mark.chip?.label || '근거 확인' }}</button>
    <AiEvidenceCard v-if="anchor" :card="mark.card" :anchor="anchor" @close="anchor = null" @detail="anchor = null; emit('detail')" @signal="id => { anchor = null; goInsight(id) }" />
  </span>
</template>
