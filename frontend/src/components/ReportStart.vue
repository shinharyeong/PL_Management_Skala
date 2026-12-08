<script setup>
import { computed, ref } from 'vue'

/** 보고서 만들기 1단계(시작): PDF 올리기·저장한 틀로 시작. 서버 호출은 하지 않고 이벤트로 알린다.
 * Props: templates 저장한 틀 목록, hasMore 다음 쪽 유무, job PDF 분석 작업, busy 처리 중, uploading PDF 올리는 중.
 * Emits: pick(File), refresh, load(id), more, view('active'|'archived'), archive(id), restore(id), remove(id). */
const props = defineProps({
  templates: { type: Array, default: () => [] },
  hasMore: { type: Boolean, default: false },
  job: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  uploading: { type: Boolean, default: false },
  view: { type: String, default: 'active' },
})
const emit = defineEmits(['pick', 'refresh', 'load', 'more', 'view', 'archive', 'restore', 'remove'])
const over = ref(false), query = ref(''), chosen = ref(null), fileInput = ref(null)
const shown = computed(() => props.templates.filter(item => !query.value.trim() || String(item.name).includes(query.value.trim())))
const archivedView = computed(() => props.view === 'archived')
/** 보기를 바꾸면 고른 틀·검색어를 비운다(다른 목록의 틀을 눌러 둔 채 시작되지 않게). */
function setView(view) { if (view === props.view || props.busy) return; chosen.value = null; query.value = ''; emit('view', view) }
const jobLabel = computed(() => ({ RUNNING: '분석 중', SUCCEEDED: '완료', FAILED: '실패' }[props.job?.status] || props.job?.status || ''))
/** 올리는 중이거나 분석 중이면 드롭 영역 대신 진행 표시를 보여 준다. */
const working = computed(() => props.uploading || props.job?.status === 'RUNNING')
const jobClass = computed(() => ({ RUNNING: 'rs-tagrun', SUCCEEDED: 'rs-tagok', FAILED: 'rs-tagbad' }[props.job?.status] || 'rs-tagrun'))

/** 고른 파일을 올린다. 형식·30MB 한도 검사는 요청 단계에서 한다. */
function take(file) { if (file && !props.busy && !working.value) emit('pick', file) }
function onDrop(event) { over.value = false; take(event.dataTransfer?.files?.[0]) }
function onFile(event) { take(event.target.files?.[0]); event.target.value = '' }
</script>

<template>
  <div class="rs-start">
    <section class="rs-card">
      <div><div class="rs-eyebrow">방법 ①</div><h2>PDF에서 틀 만들기</h2><p>숫자를 가린 PDF를 올리면 제목·표·차트·문장을 찾아 블록으로 나눕니다. 최대 30MB입니다.</p></div>
      <div v-if="working" class="rs-drop rs-working" role="status" aria-live="polite">
        <span class="rs-spinner" aria-hidden="true"></span>
        <b>{{ uploading ? 'PDF를 올리고 있어요' : '보고서 구성 요소를 나누는 중이에요.' }}</b>
        <small>분석이 끝나면 구성 확인 단계로 넘어갑니다.</small>
        <div class="rs-progress" aria-hidden="true"><i></i></div>
      </div>
      <div v-else class="rs-drop" :class="{ over }" role="button" tabindex="0" aria-label="분석할 PDF 올리기"
        @click="fileInput?.click()" @keydown.enter.prevent="fileInput?.click()" @keydown.space.prevent="fileInput?.click()"
        @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
        <b>PDF를 여기에 놓거나 눌러서 고르기</b><small>.pdf · 30MB 이하</small>
        <input ref="fileInput" type="file" accept=".pdf,application/pdf" hidden :disabled="busy" @change="onFile" />
      </div>
      <div v-if="job && !working" class="rs-row"><span>분석 상태</span><span :class="jobClass">{{ jobLabel }}</span>
        <button type="button" class="rs-btn ghost" :disabled="busy" @click="emit('refresh')">상태 새로고침</button>
        <small v-if="job.status === 'FAILED'" class="rs-cap" style="flex-basis:100%">분석에 실패했어요. ‘상태 새로고침’으로 한 번 더 확인하고, 그래도 같으면 PDF를 다시 올려 주세요.</small></div>
    </section>

    <section class="rs-card">
      <div><div class="rs-eyebrow">방법 ②</div><h2>내 틀로 시작</h2><p>저장해 둔 틀을 불러와 이어서 만듭니다. 안 쓰는 틀은 보관함으로 치워 둘 수 있어요.</p></div>
      <div class="rs-seg" role="group" aria-label="틀 목록 보기">
        <button type="button" :class="{ on: !archivedView }" :aria-pressed="!archivedView" :disabled="busy" @click="setView('active')">사용 중</button>
        <button type="button" :class="{ on: archivedView }" :aria-pressed="archivedView" :disabled="busy" @click="setView('archived')">보관함</button>
      </div>
      <input v-model="query" class="rs-input" type="search" placeholder="틀 이름 검색" aria-label="틀 이름 검색" />
      <div v-for="item in shown" :key="item.id" class="rs-saved-row">
        <button type="button" class="rs-saved" :class="{ on: chosen === item.id }" @click="chosen = item.id">
          <b>{{ item.name }}</b><div class="m">{{ item.latestVersion }}버전</div>
        </button>
        <span class="rs-saved-acts">
          <button v-if="!archivedView" type="button" class="rs-link" :disabled="busy" :aria-label="`${item.name} 보관`" @click="emit('archive', item.id)">보관</button>
          <template v-else>
            <button type="button" class="rs-link" :disabled="busy" :aria-label="`${item.name} 복원`" @click="emit('restore', item.id)">복원</button>
            <button type="button" class="rs-link danger" :disabled="busy" :aria-label="`${item.name} 삭제`" @click="emit('remove', item.id)">삭제</button>
          </template>
        </span>
      </div>
      <p v-if="!shown.length" class="rs-cap">{{ templates.length ? '검색 결과가 없습니다.' : archivedView ? '보관함이 비어 있어요.' : '저장된 자료 틀이 없습니다.' }}</p>
      <button v-if="hasMore" type="button" class="rs-btn ghost" :disabled="busy" @click="emit('more')">더 보기</button>
      <button type="button" class="rs-btn" :disabled="busy || !chosen" @click="emit('load', chosen)">이 틀로 시작</button>
    </section>
    <!-- 두 시작 카드 아래 전체 너비 영역(예: 손익 참고자료). 카드와 같은 격자 안이라 너비·여백이 맞는다 -->
    <div v-if="$slots.default" class="rs-start-wide"><slot /></div>
  </div>
</template>
