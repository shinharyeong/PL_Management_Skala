<script setup>
import { ref } from 'vue'
import PButton from 'primevue/button'
import DecisionReportWorkspace from './DecisionReportWorkspace.vue'
import DecisionAdvancedWorkbench from './DecisionAdvancedWorkbench.vue'
const advanced = ref(false)
const workbench = ref(null)
/** 기존 저장 분석·실행 업무 화면을 연다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 화면 모드 변경.
 */
function openAdvanced() { advanced.value = true }
/** 보고서 작업공간으로 돌아간다.
 * Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 화면 모드 변경.
 */
function openWorkspace() { if (workbench.value?.canLeave()) advanced.value = false }
</script>
<template><section v-if="advanced"><PButton label="보고서 작업공간으로" icon="pi pi-arrow-left" text severity="secondary" class="workspace-return" @click="openWorkspace" /><DecisionAdvancedWorkbench ref="workbench" /></section><DecisionReportWorkspace v-else @advanced="openAdvanced" /></template>
<style scoped>.workspace-return{margin-bottom:14px;font-size:12px}</style>
