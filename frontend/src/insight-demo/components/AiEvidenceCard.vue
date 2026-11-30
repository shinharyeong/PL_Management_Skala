<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import '../insight.css'

/** AI 칩을 눌렀을 때 열리는 근거 카드. 문장·링크 개수는 모두 데이터(card)에서 온다.
 * 표 안의 가로 스크롤에 잘리지 않도록 body 로 옮겨(Teleport) 화면 좌표에 띄운다.
 * Props: card SheetAiCard, anchor 칩의 화면 위치(DOMRect). Emits: close, detail(자세히 보기), signal(신호 ID). */
const props = defineProps({ card: { type: Object, required: true }, anchor: { type: Object, required: true } })
const emit = defineEmits(['close', 'detail', 'signal'])
const root = ref(null)
const width = 420
const left = Math.max(12, Math.min(props.anchor.left, window.innerWidth - width - 12))
const place = { left: `${left}px`, top: `${Math.min(props.anchor.bottom + 8, window.innerHeight - 260)}px`, width: `${width}px` }
const onDown = event => { if (root.value && !root.value.contains(event.target) && !event.target.closest?.('.ai-chip')) emit('close') }
const onKey = event => { if (event.key === 'Escape') emit('close') }
onMounted(() => { document.addEventListener('pointerdown', onDown); document.addEventListener('keydown', onKey); root.value?.focus() })
onBeforeUnmount(() => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) })
</script>

<template>
  <Teleport to="body">
    <section ref="root" class="ai-card" :style="place" role="dialog" aria-label="지난 소명과 비교했어요" tabindex="-1">
      <header><span class="ai-mark">AI</span><strong>{{ card.title }}</strong><button type="button" class="ai-x" aria-label="닫기" @click="emit('close')">✕</button></header>
      <ul><li v-for="(line, i) in card.evidences" :key="i">{{ line }}</li></ul>
      <p class="ai-guide">{{ card.guide }}</p>
      <footer>
        <button type="button" class="ai-link" @click="emit('detail')">자세히 보기 (Gap 상세) →</button>
        <button v-if="card.signal" type="button" class="ai-link" @click="emit('signal', card.signal.id)">전사 신호 {{ card.signal.count }} →</button>
      </footer>
    </section>
  </Teleport>
</template>
