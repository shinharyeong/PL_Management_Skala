<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import ReportDataTable from './ReportDataTable.vue'
import ReportChart from './ReportChart.vue'
import { reportCell, reportRows } from '../app/report-api.js'
import { applyShownEdit, highlightParts, isTextual, layoutWidth, reorder, styleCss, withStyle } from '../lib/report-studio.js'

/** 보고서 만들기 5단계(생성·편집): 서식 바 · 문서 캔버스(끌어서 순서 바꾸기, 모서리로 크기, 나란히 배치, 더블클릭으로 글자 고치기) · AI 대화.
 * 서버 호출은 하지 않는다. 데이터 채우기·AI 편집·저장·내보내기는 이벤트로 부모(LiveReportPanel)에 맡긴다.
 * Props: definition, results(서버가 채운 값, 없으면 null), base, busy, canUndo, editResult(AI 편집안), saved, dirty.
 * Emits: back, fill, undo, png, print, save, xlsx, reorder(blocks), remove(id), add({kind, metric}), edit(문장), accept, dismiss. */
const props = defineProps({
  definition: { type: Object, required: true },
  results: { type: Object, default: null },
  base: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  canUndo: { type: Boolean, default: false },
  editResult: { type: Object, default: null },
  preview: { type: Array, default: () => [] },
  saved: { type: Object, default: null },
  dirty: { type: Boolean, default: false },
})
const emit = defineEmits(['back', 'fill', 'undo', 'png', 'print', 'save', 'xlsx', 'reorder', 'remove', 'add', 'edit', 'accept', 'dismiss', 'edited', 'textsave'])

const selected = ref(null), editing = ref(null), highlight = ref(true)
const dragId = ref(null), dropMark = ref(null), docEl = ref(null), message = ref('')
const addKind = ref('metric_table'), addMetric = ref('영업이익')
const kinds = [{ label: '손익 표', value: 'metric_table' }, { label: '조직별 차트', value: 'chart' }, { label: '숫자 카드', value: 'numbercard' }, { label: '문장', value: 'paragraph' }]
/** 첫 인사에서 눌러 볼 수 있는 예시 질문 2개(누르면 그대로 AI 에게 보낸다). */
const suggestions = ['이번 달 영업이익은 계획 대비 얼마야?', '영업이익 막대그래프 추가해 줘']
const clock = at => new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
const today = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
const current = computed(() => props.definition.blocks.find(block => block.id === selected.value) || null)
const style = computed(() => current.value?.style || {})
const statusText = computed(() => ({ CONFIRMED: '확정 자료', PROVISIONAL: '잠정 자료', NONE: '조회할 데이터 없음' }[props.results?.dataStatus] || props.results?.dataStatus || ''))

const dataOf = block => props.results?.blocks?.find(item => item.id === block.id) || null
/** 제목에는 가려 둔 숫자 자리({수치})가 화면에 새지 않게 한다(차트·표 제목 등). 본문 제목 블록의 값은 서버가 채운 글을 우선한다. */
const noSlot = text => String(text ?? '').replace(/\{수치\}\s*/g, '').replace(/\s{2,}/g, ' ').trim()
const titleOf = block => (block.kind === 'title' ? (dataOf(block)?.text ?? block.text ?? '') : noSlot(block.title))
const textOf = block => { const data = dataOf(block); return data?.text ?? block.text ?? '' }
const widthCss = block => (layoutWidth(block) >= 100 ? { width: 'calc(100% - 8px)' } : { width: `calc(${layoutWidth(block)}% - 8px)` })
const boxCss = block => ({ ...widthCss(block), ...styleCss(block) })

/** 서식 한 항목을 고른 블록에 반영한다(서식은 블록 정의에 저장되어 틀과 함께 저장된다). */
function setStyle(patch) { if (current.value) current.value.style = withStyle(current.value, patch) }
const toggle = key => setStyle({ [key]: !style.value[key] })

function pick(block) { selected.value = block.id }
/* 블록 편집: 연필 버튼(또는 글 블록 더블클릭)으로 편집기를 열고 '저장'을 눌러야 반영한다. 취소하면 저장 전 내용으로 돌아간다.
 * 글 블록은 지금 보이는 글을 고치고(숫자·날짜는 계속 DB 값으로 이어진다), 표·차트·카드 등은 제목을 고친다. DB 계산 금액은 고칠 수 없다. */
/* AI 대화 패널: 기본을 넓게 두고, 왼쪽 가장자리를 끌어 너비를 바꾸거나 확대·복원할 수 있다(너비는 브라우저에 기억). */
const chatW = ref(420), chatBig = ref(false), inputBox = ref(null), chatPanel = ref(null), exportMenu = ref(null)
try { const saved = Number(localStorage.getItem('rs-chat-w')); if (saved >= 320 && saved <= 760) chatW.value = saved } catch { /* 저장소를 못 쓰면 기본 너비 */ }
const chatStyle = computed(() => ({ '--rs-chat-w': `${chatBig.value ? Math.max(chatW.value, 640) : chatW.value}px` }))
function setChatWidth(width) { chatW.value = Math.max(320, Math.min(760, Math.round(width))); chatBig.value = false }
function rememberChatWidth() { try { localStorage.setItem('rs-chat-w', String(chatW.value)) } catch { /* 저장소를 못 쓰면 현재 화면에만 반영 */ } }
function chatResizeStart(event) {
  const startX = event.clientX, start = chatPanel.value?.getBoundingClientRect().width || chatW.value, target = event.currentTarget
  target.setPointerCapture?.(event.pointerId)
  const move = e => setChatWidth(start + startX - e.clientX)
  const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up); rememberChatWidth() }
  target.addEventListener('pointermove', move); target.addEventListener('pointerup', up); target.addEventListener('pointercancel', up)
}
function chatResizeKey(event) {
  const width = chatPanel.value?.getBoundingClientRect().width || chatW.value
  const next = { ArrowLeft: width + 24, ArrowRight: width - 24, Home: 320, End: 760 }[event.key]
  if (next === undefined) return
  event.preventDefault(); setChatWidth(next); rememberChatWidth()
}
function exportReport(format) { exportMenu.value?.removeAttribute('open'); emit(format) }
/** 여러 줄 입력: 입력 줄 수에 맞춰 높이를 늘린다(최대 약 5줄). Enter 로 보내고 Shift+Enter 로 줄을 바꾼다. */
function growInput() { const el = inputBox.value; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 130)}px` }

const draft = ref(''), shownBefore = ref('')
const fieldOf = block => (isTextual(block) ? 'text' : 'title')
const fieldLabel = block => (isTextual(block) ? '문장' : '제목')
const shownText = block => (fieldOf(block) === 'text' ? textOf(block) : String(block.title ?? ''))
async function startEdit(block) {
  if (props.busy) return
  editing.value = block.id; selected.value = block.id
  draft.value = shownBefore.value = shownText(block)
  await nextTick(); docEl.value?.querySelector('.rs-ed')?.focus()
}
function cancelEdit() { editing.value = null }
function saveEdit(block) {
  const next = draft.value
  if (next === shownBefore.value) { editing.value = null; return }
  if (fieldOf(block) === 'text') {
    const out = applyShownEdit(block.text, shownBefore.value, next)
    emit('textsave', { id: block.id, field: 'text', text: out.text, rendered: next, linked: out.linked })
  } else emit('textsave', { id: block.id, field: 'title', text: next, rendered: next, linked: true })
  editing.value = null
}

/* 끌어서 순서 바꾸기: 앞/뒤 표시는 마우스 위치(나란히 배치된 블록은 가로, 아니면 세로)로 정한다. */
function dragStart(event, block) { dragId.value = block.id; event.dataTransfer?.setData('text/plain', block.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move' }
function dragOver(event, block) {
  if (!dragId.value || dragId.value === block.id) return
  const rect = event.currentTarget.getBoundingClientRect()
  const side = layoutWidth(block) < 100
  const after = side ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.top + rect.height / 2
  dropMark.value = { id: block.id, after }
}
function drop() {
  const mark = dropMark.value, id = dragId.value
  dragId.value = null; dropMark.value = null
  if (id && mark) emit('reorder', reorder(props.definition.blocks, id, mark.id, mark.after))
}
const markClass = block => (dropMark.value?.id === block.id ? (dropMark.value.after ? 'drop-below' : 'drop-above') : '')

/* 모서리를 끌어 너비(%)를 바꾼다. 5% 단위로 맞추어 나란히 놓기 쉽게 한다. */
function resizeStart(event, block) {
  const doc = docEl.value; if (!doc) return
  const rect = doc.getBoundingClientRect(), full = Math.max(1, rect.width - 56), startX = event.clientX, startW = layoutWidth(block)
  const target = event.currentTarget
  target.setPointerCapture?.(event.pointerId)
  const move = e => { block.layout = { ...(block.layout || {}), w: Math.max(15, Math.min(100, Math.round((startW + ((e.clientX - startX) / full) * 100) / 5) * 5)) } }
  const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up) }
  target.addEventListener('pointermove', move); target.addEventListener('pointerup', up); target.addEventListener('pointercancel', up)
}

/* 대화 기록: 내가 보낸 말과 AI 답(글·표·차트 미리보기·적용 버튼)을 순서대로 쌓는다. */
const thread = ref([]), threadBox = ref(null), waiting = ref(false)
const lastPending = computed(() => { const last = [...thread.value].reverse().find(entry => entry.role === 'ai'); return last?.pending ? last : null })
watch(() => props.editResult, value => {
  if (!value) return
  waiting.value = false
  thread.value.push({ at: Date.now(), role: 'ai', status: value.status, message: value.message, table: value.table || null, preview: props.preview.map(p => ({ block: p.block, result: p.result })), pending: value.status === 'EDIT' && !!value.proposals?.length, proposals: value.proposals || [] })
})
watch(() => [thread.value.length, waiting.value], async () => { await nextTick(); threadBox.value?.scrollTo({ top: threadBox.value.scrollHeight, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) })
function applyPending() { const entry = lastPending.value; if (entry) { entry.pending = false; entry.applied = true } emit('accept') }
function cancelPending() { const entry = lastPending.value; if (entry) { entry.pending = false; entry.cancelled = true } emit('dismiss') }
/* 블록이 새로 생기면(AI 편집안 적용) 그 블록을 고르고 화면에 보이게 한다. */
watch(() => props.definition.blocks.map(block => block.id), async (now, before) => {
  const added = now.find(id => !before.includes(id))
  if (!added || now.length <= before.length) return
  selected.value = added
  await nextTick()
  docEl.value?.querySelector(`[data-bid="${added}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
})
/* 요청을 보낸 뒤 답 없이 작업이 끝나면(오류) 말풍선으로 알려, 사용자가 무슨 일인지 모르고 기다리지 않게 한다. */
watch(() => props.busy, busy => {
  if (!busy && waiting.value) {
    waiting.value = false
    thread.value.push({ at: Date.now(), role: 'ai', status: 'ERROR', message: '답을 받지 못했어요. 잠시 뒤 다시 시도해 주세요. 계속 안 되면 화면 위쪽 안내 문구를 확인해 주세요.', table: null, preview: [], pending: false, proposals: [] })
  }
})
function send(text) {
  const value = String(text ?? message.value).trim()
  if (!value || props.busy) return
  thread.value.push({ at: Date.now(), role: 'me', text: value }); message.value = ''; waiting.value = true
  emit('edit', value)
}
</script>

<template>
  <div class="rs-studio">
    <div class="rs-bar">
      <div class="rs-brand"><b>{{ definition.name }}</b><span>{{ base.year }}년 {{ base.month }}월<template v-if="statusText"> · {{ statusText }}</template></span></div>
      <div class="rs-bar-acts">
        <button type="button" class="back-link" :disabled="busy" @click="emit('back')">소명 분류</button>
        <button v-if="canUndo" type="button" class="rs-btn ghost" :disabled="busy" @click="emit('undo')">되돌리기</button>
        <button type="button" class="rs-btn" :disabled="busy || !dirty" @click="emit('save')">{{ saved ? '새 버전 저장' : '틀 저장' }}</button>
        <details ref="exportMenu" class="rs-export" @keydown.esc="exportMenu.removeAttribute('open')">
          <summary>내보내기 <span aria-hidden="true">⌄</span></summary>
          <div class="rs-export-options">
            <button type="button" :disabled="busy || !results" @click="exportReport('png')">전체 PNG</button>
            <button type="button" :disabled="busy || !results" @click="exportReport('print')">인쇄 · PDF</button>
            <button type="button" :disabled="busy || !saved || dirty" @click="exportReport('xlsx')">XLSX</button>
          </div>
        </details>
      </div>
    </div>

    <div class="rs-fbar" role="toolbar" aria-label="서식">
      <span class="rs-cap rs-selection" :title="current ? current.title || current.kind : ''">{{ current ? `선택: ${current.title || current.kind}` : '블록을 눌러 서식을 바꾸세요' }}</span>
      <div class="rs-format-tools">
      <div class="rs-format-group" role="group" aria-label="글꼴과 크기">
      <select aria-label="글꼴" :disabled="!current || busy" :value="style.family || 'gothic'" @change="setStyle({ family: $event.target.value === 'serif' ? 'serif' : '' })"><option value="gothic">고딕</option><option value="serif">명조</option></select>
      <input type="number" class="rs-font-size" aria-label="글자 크기(pt)" min="8" max="40" step="1" :disabled="!current || busy" :value="style.size || ''" placeholder="크기" @change="setStyle({ size: $event.target.value === '' ? '' : Math.max(8, Math.min(40, Math.round(Number($event.target.value)))) })" />
      <input type="color" aria-label="글자 색" :disabled="!current || busy" :value="style.color || '#131b17'" @input="setStyle({ color: $event.target.value })" />
      </div>
      <div class="rs-format-group" role="group" aria-label="글자 꾸미기">
      <button type="button" class="tb" :class="{ on: style.bold }" :disabled="!current || busy" aria-label="굵게" @click="toggle('bold')">B</button>
      <button type="button" class="tb" :class="{ on: style.italic }" :disabled="!current || busy" aria-label="기울임" style="font-style:italic" @click="toggle('italic')">I</button>
      <button type="button" class="tb" :class="{ on: style.underline }" :disabled="!current || busy" aria-label="밑줄" style="text-decoration:underline" @click="toggle('underline')">U</button>
      <button type="button" class="tb" :class="{ on: style.strike }" :disabled="!current || busy" aria-label="취소선" style="text-decoration:line-through" @click="toggle('strike')">S</button>
      </div>
      <div class="rs-format-group" role="group" aria-label="문단 정렬">
      <button v-for="a in [['left', '≡'], ['center', '☰'], ['right', '≣']]" :key="a[0]" type="button" class="tb" :class="{ on: style.align === a[0] }" :disabled="!current || busy" :aria-label="`${{ left: '왼쪽', center: '가운데', right: '오른쪽' }[a[0]]} 정렬`" @click="setStyle({ align: style.align === a[0] ? '' : a[0] })">{{ a[1] }}</button>
      </div>
      <button type="button" class="rs-clear-format" :disabled="!current || busy" @click="current.style = undefined; delete current.style">서식 지우기</button>
      </div>
    </div>

    <div class="rs-rep" :style="chatStyle">
      <div>
        <div class="rs-hl-legend"><span><span class="sw rs-value-swatch" aria-hidden="true"></span>데이터에서 가져온 값</span><span><span class="sw rs-missing-swatch" aria-hidden="true"></span>아직 채우지 못한 값</span>
          <label><input v-model="highlight" type="checkbox" /> 값 표시</label>
          <details class="rs-edit-help"><summary>편집 도움말</summary><p>블록을 끌어 순서를 바꾸고, 모서리를 끌어 크기를 조절하세요. 글자 블록은 더블클릭해서 직접 고칠 수 있어요.</p></details></div>
        <div ref="docEl" class="rs-doc report-preview" :class="{ 'hl-off': !highlight }">
          <div v-if="!definition.blocks.length" class="rs-empty5" style="width:100%">블록이 없습니다. 아래에서 항목을 추가하세요.</div>
          <article v-for="block in definition.blocks" :key="block.id" :data-bid="block.id" class="rs-rb" :class="[{ sel: selected === block.id, dragging: dragId === block.id, side: layoutWidth(block) < 100 }, markClass(block)]" :style="boxCss(block)"
            @click.stop="pick(block)" @dblclick.stop="startEdit(block)" @dragover.prevent="dragOver($event, block)" @drop.prevent="drop" @dragend="dragId = null; dropMark = null">
            <span class="hd" draggable="true" title="끌어서 순서 바꾸기" aria-hidden="true" @dragstart="dragStart($event, block)">⋮⋮</span>
            <span class="bt"><button type="button" class="rs-pencil" :disabled="busy" :aria-label="`${fieldLabel(block)} 편집`" :title="`${fieldLabel(block)} 편집`" @click.stop="startEdit(block)">✎ 편집</button><button type="button" :disabled="busy" :aria-label="`${block.id} 빼기`" title="빼기" @click.stop="emit('remove', block.id)">✕</button></span>
            <span class="rz" role="separator" title="끌어서 너비 조절" @pointerdown.stop.prevent="resizeStart($event, block)"></span>

            <div v-if="editing === block.id" class="rs-editor" @click.stop @dblclick.stop>
              <label class="rs-editor-l" :for="`ed-${block.id}`">{{ fieldLabel(block) }} 편집</label>
              <textarea :id="`ed-${block.id}`" v-model="draft" class="rs-ed" rows="3" @keydown.esc="cancelEdit" @keydown.meta.enter="saveEdit(block)" @keydown.ctrl.enter="saveEdit(block)"></textarea>
              <div class="rs-editor-a"><button type="button" class="rs-btn" style="height:32px" :disabled="busy" @click="saveEdit(block)">저장</button><button type="button" class="rs-btn ghost" style="height:32px" @click="cancelEdit">취소</button>
                <small v-if="fieldOf(block) === 'text'">숫자·날짜는 계속 최신 데이터로 채워져요. 숫자를 직접 고치면 그 자리는 고정돼요.</small></div>
            </div>
            <template v-else>
              <h3 v-if="block.kind === 'title'"><template v-for="(part, i) in highlightParts(titleOf(block))" :key="i"><span v-if="part.kind !== 'plain' && results" :class="part.kind === 'val' ? 'rs-dv' : 'rs-mv'">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></h3>
              <p v-else-if="isTextual(block)"><template v-for="(part, i) in highlightParts(textOf(block))" :key="i"><span v-if="part.kind !== 'plain' && results" :class="part.kind === 'val' ? 'rs-dv' : 'rs-mv'">{{ part.text }}</span><template v-else>{{ part.text }}</template></template><span v-if="!textOf(block)" class="rs-cap">(빈 문장 — 더블클릭해서 입력)</span></p>
              <template v-else>
                <h3 v-if="titleOf(block)">{{ titleOf(block) }}</h3>
                <template v-if="dataOf(block)">
                  <div v-if="dataOf(block).missing" class="rs-mv" style="display:inline-block;margin-bottom:4px">일부 데이터가 없습니다. {{ (dataOf(block).why || dataOf(block).reasons || []).join(' · ') }}</div>
                  <div v-if="dataOf(block).note" class="rs-cap" style="margin:2px 0 6px">{{ dataOf(block).note }}</div>
                  <ReportDataTable v-if="reportRows(dataOf(block)).length" :data="dataOf(block)" />
                  <div v-if="dataOf(block).cards" class="rs-ncards"><div v-for="(card, i) in dataOf(block).cards" :key="i" class="rs-ncard"><div class="rs-cap">{{ card.label }}</div><div class="nv" :class="{ miss: card.value == null }">{{ card.value ?? '데이터 없음' }}<small v-if="card.value != null"> {{ card.unit }}</small></div><small class="rs-cap">{{ card.delta }}</small></div></div>
                  <ReportChart v-if="block.kind === 'chart' && Array.isArray(dataOf(block).rows)" :block="{ ...block, ...dataOf(block) }" />
                  <div v-if="block.kind === 'image'" class="rs-empty5">이미지 · 원본 영역을 그대로 두고 자료를 채우지 않아요.</div>
                  <div v-else-if="block.kind === 'other'" class="rs-empty5">기타 · 종류를 정하기 전에는 자료를 채우지 않아요.</div>
                  <ul v-if="dataOf(block).items"><li v-for="(item, i) in dataOf(block).items" :key="i">{{ reportCell(item) }}</li></ul>
                  <ul v-if="dataOf(block).list?.length" class="rs-llist"><li v-for="(item, i) in dataOf(block).list" :key="i" :class="`lv${item.level}`"><b>{{ item.marker }}</b> {{ item.text }}</li></ul>
                </template>
                <div v-else class="rs-empty5">{{ block.kind === 'chart' ? '차트' : block.kind === 'numbercard' ? '숫자 카드' : '표' }} · 자료를 채우는 중이에요. 잠시만 기다려 주세요.</div>
              </template>
            </template>
          </article>
        </div>
        <div class="rs-addmenu"><label for="rs-add-kind">항목 추가</label>
          <select id="rs-add-kind" v-model="addKind" :disabled="busy"><option v-for="k in kinds" :key="k.value" :value="k.value">{{ k.label }}</option></select>
          <select v-if="addKind !== 'paragraph'" v-model="addMetric" aria-label="지표" :disabled="busy"><option>매출</option><option>영업비용</option><option>영업이익</option></select>
          <button type="button" class="rs-btn ghost" style="height:32px" :disabled="busy" @click="emit('add', { kind: addKind, metric: addMetric })">+ 추가</button></div>
      </div>

      <aside id="rs-ai-conversation" ref="chatPanel" class="rs-panel rs-ai rs-chat" aria-label="AI 편집 대화">
        <span class="rs-chat-grip" role="separator" tabindex="0" aria-orientation="vertical" aria-label="대화 창 너비 조절" aria-controls="rs-ai-conversation" aria-valuemin="320" aria-valuemax="760" :aria-valuenow="chatBig ? Math.max(chatW, 640) : chatW" title="끌거나 방향키로 너비 조절" @pointerdown.prevent="chatResizeStart" @keydown="chatResizeKey"></span>
        <header class="rs-chat-head"><span class="rs-avatar" aria-hidden="true">AI</span><b>AI 어시스턴트</b><span class="rs-chat-mode">AI 편집</span><button type="button" class="rs-chat-big" :aria-pressed="chatBig" :title="chatBig ? '원래 크기로' : '크게 보기'" :aria-label="chatBig ? '대화 창 원래 크기로' : '대화 창 크게 보기'" @click="chatBig = !chatBig">{{ chatBig ? '⤡' : '⤢' }}</button></header>
        <div ref="threadBox" class="rs-aimsgs" aria-live="polite">
          <div class="rs-datesep">{{ today }}</div>
          <div class="rs-row bot">
            <span class="rs-avatar sm" aria-hidden="true">AI</span>
            <div class="rs-col"><span class="rs-who">AI 어시스턴트</span>
              <div class="rs-aibox">안녕하세요! 보고서에 차트·표를 넣거나 바꾸고, 쌓인 데이터를 물어볼 수 있어요.
                <div v-if="!thread.length" class="rs-suggest"><button v-for="h in suggestions" :key="h" type="button" :disabled="busy || waiting" @click="send(h)">{{ h }}</button></div></div></div>
          </div>
          <template v-for="(entry, i) in thread" :key="i">
            <div v-if="entry.role === 'me'" class="rs-row me">
              <div class="rs-col"><div class="rs-aibox me">{{ entry.text }}</div><span class="rs-time">{{ clock(entry.at) }}</span></div>
            </div>
            <div v-else class="rs-row bot">
              <span class="rs-avatar sm" aria-hidden="true">AI</span>
              <div class="rs-col"><span class="rs-who">AI 어시스턴트</span>
                <div class="rs-aibox">
                  <div>{{ entry.message }}</div>
                  <div v-if="entry.table?.rows?.length" class="rs-scroll" style="margin-top:8px"><table class="rs-mini">
                    <thead><tr><th v-for="(h, hi) in entry.table.headers" :key="hi">{{ h?.text ?? h }}</th></tr></thead>
                    <tbody><tr v-for="(row, ri) in entry.table.rows" :key="ri"><td v-for="(cell, ci) in row" :key="ci">{{ cell?.text ?? cell }}</td></tr></tbody></table></div>
                  <div v-for="p in entry.preview" :key="p.block.id" style="margin-top:8px">
                    <ReportChart v-if="p.block.kind === 'chart' && Array.isArray(p.result?.rows)" :block="{ ...p.block, ...p.result }" />
                    <ReportDataTable v-else-if="p.result && reportRows(p.result).length" :data="p.result" />
                  </div>
                  <ul v-if="entry.proposals?.length" style="margin:6px 0 0;padding-left:18px"><li v-for="(p, pi) in entry.proposals" :key="pi">{{ p.description }}</li></ul>
                  <div v-if="entry.applied" class="rs-cap" style="margin-top:6px">적용했어요. “되돌리기”로 취소할 수 있어요.</div>
                  <div v-else-if="entry.cancelled" class="rs-cap" style="margin-top:6px">적용하지 않았어요.</div>
                  <div v-if="entry.pending && entry === lastPending" class="rs-acts" style="margin-top:8px">
                    <button type="button" class="rs-btn" style="height:32px" :disabled="busy" @click="applyPending">보고서에 적용</button>
                    <button type="button" class="rs-btn ghost" style="height:32px" :disabled="busy" @click="cancelPending">취소</button>
                  </div>
                </div>
                <span class="rs-time">{{ clock(entry.at) }}</span></div>
            </div>
          </template>
          <div v-if="waiting" class="rs-row bot" role="status" aria-label="AI가 답을 만드는 중">
            <span class="rs-avatar sm" aria-hidden="true">AI</span>
            <div class="rs-col"><div class="rs-aibox rs-typing"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div></div>
          </div>
        </div>
        <form class="rs-aiin" @submit.prevent="send(); $nextTick(growInput)"><textarea ref="inputBox" v-model="message" rows="1" maxlength="1000" placeholder="질문을 입력하세요. (Shift+Enter로 줄 바꿈)" aria-label="AI 편집 요청" :disabled="busy" autocomplete="off" @input="growInput" @keydown.enter.exact.prevent="send(); $nextTick(growInput)"></textarea><button type="submit" aria-label="보내기" :disabled="busy || !message.trim()"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3.4 20.4 21 12 3.4 3.6l.1 6.5L15 12 3.5 13.9z" fill="currentColor"/></svg></button></form>
      </aside>
    </div>
  </div>
</template>
