<script setup>
// 월간 관리에서 검토 중인 조직을 상단 바(메뉴와 내 정보 사이)에 반투명 탭으로 보여 준다.
import { useAppStore } from './live-store.js'
const props = defineProps({ page: { type: String, required: true } })
const emit = defineEmits(['navigate'])
const store = useAppStore()
const isActive = org => ['workspace', 'cell'].includes(props.page) && store.activeOrg === org
async function openWorkspace(org) {
  store.activeOrg = org
  if (await store.run(() => store.loadGap(org, store.monthlySession(org).applied?.type))) emit('navigate', 'cell')
}
</script>

<template>
  <div v-if="store.workspaces.length" class="monthly-tabs" role="group" aria-label="검토 중인 조직">
    <button v-for="work in store.workspaces" :key="work.org" type="button" class="monthly-tab" :class="{ active: isActive(work.org) }" :aria-current="isActive(work.org) ? 'page' : undefined" :title="`${work.name} · 검토 ${work.count}건`" @click="openWorkspace(work.org)"><span class="monthly-tab-name">{{ work.name }}</span><span class="monthly-tab-count">{{ work.count }}</span></button>
  </div>
</template>
