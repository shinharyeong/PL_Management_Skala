<script setup>
import { computed, ref } from 'vue'
import { eok } from '../lib/report-studio.js'

/** 보고서 만들기 4단계(소명 분류): 승인된 소명을 사유 분류함으로 끌어 놓는다. 서버 호출은 하지 않고 이벤트로 알린다.
 * Props: explanations 서버의 소명 목록·합계, categories 분류 후보(assignable), unit 금액 표시 단위(3단계에서 고른 단위), busy.
 * Emits: classify(item, categoryId 또는 ''), load. */
const props = defineProps({
  explanations: { type: Object, default: null },
  categories: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  unit: { type: String, default: '억원' },
  excluded: { type: Object, default: () => new Set() },   // 이 초안에서만 생성 제외(5단계 전달), 전사 공통 소명 상태는 바꾸지 않는다
})
const emit = defineEmits(['classify', 'load', 'toggleInclude'])
const dragId = ref(null), overBin = ref(null)
const items = computed(() => props.explanations?.items || [])
const loose = computed(() => items.value.filter(item => !item.categoryId))
const inBin = id => items.value.filter(item => item.categoryId === id)
const money = value => eok(value, { sign: true, unit: props.unit })
const tone = value => (Number(value) >= 0 ? 'rs-pos' : 'rs-neg')

function start(event, item) { dragId.value = item.explanationId; event.dataTransfer?.setData('text/plain', String(item.explanationId)); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move' }
function drop(categoryId) {
  const item = items.value.find(row => row.explanationId === dragId.value)
  dragId.value = null; overBin.value = null
  if (item && item.categoryId !== categoryId && !props.busy) emit('classify', item, categoryId)
}
</script>

<template>
  <div class="rs-classify">
    <div class="rs-cbanner">승인된 소명을 분류함에 끌어 놓으세요. 분류 합계가 Gap 합계와 같아지면 보고서에 쓸 수 있습니다. “포함”을 해제하면 이 보고서에서만 제외되며, 전사 공통 소명 상태는 바뀌지 않습니다.</div>
    <div class="rs-row rs-classify-toolbar">
      <span v-if="explanations && !loose.length" class="rs-cap" role="status">{{ items.length ? '모든 소명을 분류했습니다.' : '분류할 승인 소명이 없습니다.' }}</span>
      <span v-else class="rs-cap">기준 월에 쌓인 승인 소명을 불러옵니다.</span>
      <button type="button" class="rs-btn ghost" :disabled="busy" @click="emit('load')">새로고침</button>
    </div>
    <div v-if="!explanations" class="rs-msg info">승인된 소명을 불러오는 중입니다. 나타나지 않으면 “새로고침”을 눌러 주세요.</div>
    <div v-else class="rs-cls" :class="{ 'rs-cls-complete': !loose.length }">
      <section v-if="loose.length || explanations.reviewing?.length" class="rs-panel rs-classify-pending">
        <h2 v-if="loose.length">분류할 소명 <small class="rs-cap">{{ loose.length }}건</small></h2>
        <div v-for="item in loose" :key="item.explanationId" class="rs-gcard" :class="{ dragging: dragId === item.explanationId, excluded: excluded.has(item.explanationId) }" draggable="true"
          @dragstart="start($event, item)" @dragend="dragId = null; overBin = null">
          <div class="r"><b>{{ item.organization?.name }} · {{ item.item }}</b><span :class="tone(item.gapAmount)" :title="`${item.gapAmount}원`">{{ money(item.gapAmount) }}</span></div>
          <div class="s">{{ item.answer }}</div>
          <label class="rs-cap"><input type="checkbox" :checked="!excluded.has(item.explanationId)" :disabled="busy" @change="emit('toggleInclude', item.explanationId)" /> 이 보고서에 포함</label>
        </div>
        <template v-if="explanations.reviewing?.length">
          <h2>검토 중 <small class="rs-cap">{{ explanations.reviewing.length }}건 · 아직 분류할 수 없음</small></h2>
          <div v-for="(item, i) in explanations.reviewing" :key="i" class="rs-gcard nodrag"><div class="r"><b>{{ item.organization?.name }} · {{ item.item }}</b><span class="rs-cap">검토 중</span></div></div>
        </template>
      </section>

      <section class="rs-panel rs-classify-categories">
        <h2>분류함</h2>
        <div class="rs-classify-bins">
          <div v-for="c in categories" :key="c.id" class="rs-bin" :class="{ over: overBin === c.id }" @dragover.prevent="overBin = c.id" @dragleave="overBin = null" @drop.prevent="drop(c.id)">
            <div class="bh"><b>{{ c.name }}</b><span class="rs-cap">{{ inBin(c.id).length }}건</span></div>
            <div v-for="item in inBin(c.id)" :key="item.explanationId" class="rs-chip" :class="{ excluded: excluded.has(item.explanationId) }"><span>{{ item.organization?.name }} · {{ item.item }} <span :class="tone(item.gapAmount)">{{ money(item.gapAmount) }}</span></span>
              <label class="rs-cap"><input type="checkbox" :checked="!excluded.has(item.explanationId)" :disabled="busy" @change="emit('toggleInclude', item.explanationId)" /> 포함</label>
              <button type="button" :disabled="busy" :aria-label="`${item.item} 분류 해제`" @click="emit('classify', item, '')">✕</button></div>
            <div v-if="!inBin(c.id).length" class="ph">여기로 끌어 놓기</div>
          </div>
        </div>
        <div class="rs-sumrow"><span>Gap 합계 <b :title="`${explanations.gapTotal}원`">{{ money(explanations.gapTotal) }}</b></span><span>분류 합계 <b :title="`${explanations.classifiedTotal}원`">{{ money(explanations.classifiedTotal) }}</b></span>
          <span :class="explanations.matchesGapTotal ? 'rs-vok' : 'rs-vbad'">{{ explanations.matchesGapTotal ? '일치' : '아직 일치하지 않음(분류 전·검토 중 소명이 있습니다)' }}</span></div>
      </section>
    </div>
  </div>
</template>
