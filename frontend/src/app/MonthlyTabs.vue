<script setup>
// 월간 관리에서 검토 중인 조직을 상단 바(메뉴와 내 정보 사이)에 알약 탭으로 보여 준다.
// 탭은 최대 MAX_VISIBLE개만 펼치고, 나머지는 '+N' 버튼 메뉴로 모은다. 지금 보고 있는 조직은 늘 펼친 탭에 둔다.
import { computed, ref } from 'vue'
import PMenu from 'primevue/menu'
import { useAppStore } from './live-store.js'
const props = defineProps({ page: { type: String, required: true } })
const emit = defineEmits(['navigate'])
const store = useAppStore()
const MAX_VISIBLE = 3
const isActive = org => ['workspace', 'cell'].includes(props.page) && store.activeOrg === org
const visible = computed(() => {
  const list = store.workspaces
  if (list.length <= MAX_VISIBLE) return list
  const head = list.slice(0, MAX_VISIBLE)
  const active = list.find(work => isActive(work.org))
  if (active && !head.includes(active)) head[MAX_VISIBLE - 1] = active
  return head
})
const hidden = computed(() => store.workspaces.filter(work => !visible.value.includes(work)))
const hiddenCount = computed(() => hidden.value.reduce((sum, work) => sum + Number(work.count || 0), 0))
const moreMenu = ref(null), moreOpen = ref(false)
const moreItems = computed(() => hidden.value.map(work => ({ label: `${work.name} · 검토 ${work.count}건`, command: () => openWorkspace(work.org) })))
async function openWorkspace(org) {
  store.activeOrg = org
  if (await store.run(() => store.loadGap(org, store.monthlySession(org).applied?.type))) emit('navigate', 'cell')
}
</script>

<template>
  <div v-if="store.workspaces.length" class="monthly-tabs" role="group" aria-label="검토 중인 조직">
    <button v-for="work in visible" :key="work.org" type="button" class="monthly-tab" :class="{ active: isActive(work.org) }" :aria-current="isActive(work.org) ? 'page' : undefined" :title="`${work.name} · 검토 ${work.count}건`" @click="openWorkspace(work.org)"><span class="monthly-tab-name">{{ work.name }}</span><span class="monthly-tab-count">{{ work.count }}</span></button>
    <template v-if="hidden.length">
      <button type="button" class="monthly-tab monthly-tab-more" aria-haspopup="menu" aria-controls="monthly-tabs-more" :aria-expanded="moreOpen" :aria-label="`검토 중인 조직 ${hidden.length}곳 더 보기 (검토 ${hiddenCount}건)`" @click="moreMenu.toggle($event)">+{{ hidden.length }}</button>
      <PMenu id="monthly-tabs-more" ref="moreMenu" class="monthly-tabs-menu" :model="moreItems" popup @show="moreOpen = true" @hide="moreOpen = false" />
    </template>
  </div>
</template>
