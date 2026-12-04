<script setup>
// 월간 관리에서 검토 중인 조직을 상단 바(메뉴와 내 정보 사이)에 알약 탭으로 보여 준다.
// 많으면 가로로 스크롤된다: 가려진 쪽 가장자리를 흐리게 해 더 있음을 알리고, 세로 휠도 가로로 넘긴다. 보고 있는 조직은 보이게 스크롤한다.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppStore } from './live-store.js'
const props = defineProps({ page: { type: String, required: true } })
const emit = defineEmits(['navigate'])
const store = useAppStore()
const scroller = ref(null), fadeStart = ref(false), fadeEnd = ref(false)
const isActive = org => ['workspace', 'cell'].includes(props.page) && store.activeOrg === org
function updateFade() {
  const el = scroller.value
  if (!el) return
  fadeStart.value = el.scrollLeft > 1
  fadeEnd.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}
function onWheel(event) {
  const el = scroller.value
  if (!el || el.scrollWidth <= el.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
  event.preventDefault()
  el.scrollLeft += event.deltaY
}
function showActive() {
  nextTick(() => { scroller.value?.querySelector('.monthly-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); updateFade() })
}
let observer
onMounted(() => { observer = new ResizeObserver(updateFade); if (scroller.value) observer.observe(scroller.value); showActive() })
onBeforeUnmount(() => observer?.disconnect())
watch(() => [store.workspaces.length, store.activeOrg, props.page], showActive)
async function openWorkspace(org) {
  store.activeOrg = org
  if (await store.run(() => store.loadGap(org, store.monthlySession(org).applied?.type))) emit('navigate', 'cell')
}
</script>

<template>
  <div v-if="store.workspaces.length" ref="scroller" class="monthly-tabs" :class="{ 'fade-start': fadeStart, 'fade-end': fadeEnd }" role="group" aria-label="검토 중인 조직" @scroll.passive="updateFade" @wheel="onWheel">
    <button v-for="work in store.workspaces" :key="work.org" type="button" class="monthly-tab" :class="{ active: isActive(work.org) }" :aria-current="isActive(work.org) ? 'page' : undefined" :title="`${work.name} · 검토 ${work.count}건`" @click="openWorkspace(work.org)" @focus="$event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })"><span class="monthly-tab-name">{{ work.name }}</span><span class="monthly-tab-count">{{ work.count }}</span></button>
  </div>
</template>
