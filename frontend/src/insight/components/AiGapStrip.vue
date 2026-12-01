<script setup>
import { goInsight } from '../source/use-insight.js'
import '../insight.css'

/** Gap 상세(셀 단위 비교) 아래쪽 보라색 안내 줄. 문장과 신호 개수는 데이터(note)에서 온다. Props: note {confirmText, signalCount, signalId}. */
defineProps({ note: { type: Object, required: true } })
</script>

<template>
  <div class="ai-strip" role="note">
    <span class="ai-mark">AI</span><strong>지난 소명 확인</strong><span>{{ note.confirmText }}</span>
    <button v-if="note.signalId" type="button" class="ai-link" @click="goInsight(note.signalId)">이 조직이 포함된 전사 신호 {{ note.signalCount }}건 →</button>
  </div>
</template>
