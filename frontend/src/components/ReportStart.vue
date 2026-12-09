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

/** 고른 파일을 올린다. 백그라운드 분석 중에도 새 파일을 선택할 수 있다.
 * Args: file 선택한 PDF 파일. Returns: 없음. Raises: 없음.
 * Side Effects: 상위 화면에 PDF 선택 이벤트를 전달한다. 형식·크기는 요청 단계에서 검사한다.
 */
function take(file) { if (file && !props.busy && !props.uploading) emit('pick', file) }
function onDrop(event) { over.value = false; take(event.dataTransfer?.files?.[0]) }
function onFile(event) { take(event.target.files?.[0]); event.target.value = '' }
</script>

<template>
  <div class="rs-start">
    <section class="rs-card">
      <div><h2>PDF 분석</h2><p>분석 시 숫자 가림 처리</p></div>
      <div v-if="working" class="rs-drop rs-working" role="status" aria-live="polite">
        <span class="rs-spinner" aria-hidden="true"></span>
        <b>{{ uploading ? 'PDF 업로드 중' : 'PDF 분석 중' }}</b>
        <div class="rs-progress" aria-hidden="true"><i></i></div>
      </div>
      <div v-else class="rs-drop" :class="{ over }" role="button" tabindex="0" aria-label="PDF 업로드"
        @click="fileInput?.click()" @keydown.enter.prevent="fileInput?.click()" @keydown.space.prevent="fileInput?.click()"
        @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
        <b>PDF 업로드</b><small>PDF 파일(30MB 이하)</small>
      </div>
      <input ref="fileInput" type="file" accept=".pdf,application/pdf" hidden :disabled="busy || uploading" @change="onFile" />
      <div v-if="working && !uploading" class="rs-row">
        <button type="button" class="rs-btn ghost" :disabled="busy" @click="fileInput?.click()">다른 PDF 올리기</button>
        <button type="button" class="rs-btn ghost" :disabled="busy" @click="emit('refresh')">상태 새로고침</button>
      </div>
      <div v-if="job && !working" class="rs-row"><span>분석 상태</span><span :class="jobClass">{{ jobLabel }}</span>
        <button type="button" class="rs-btn ghost" :disabled="busy" @click="emit('refresh')">상태 새로고침</button>
        <small v-if="job.status === 'FAILED'" class="rs-cap" style="flex-basis:100%">PDF 분석 실패. 상태 새로고침 후에도 실패하면 PDF 재업로드 필요</small></div>
    </section>

    <section class="rs-card">
      <div><h2>저장한 틀</h2></div>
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
      <p v-if="!shown.length" class="rs-cap">{{ templates.length ? '검색 결과 없음' : archivedView ? '보관된 틀 없음' : '저장한 틀 없음' }}</p>
      <button v-if="hasMore" type="button" class="rs-btn ghost" :disabled="busy" @click="emit('more')">더 보기</button>
      <button type="button" class="rs-btn" :disabled="busy || !chosen" @click="emit('load', chosen)">틀 적용</button>
    </section>
    <!-- 두 시작 카드 아래 전체 너비 영역(예: 손익 참고자료). 카드와 같은 격자 안이라 너비·여백이 맞는다 -->
    <div v-if="$slots.default" class="rs-start-wide"><slot /></div>
  </div>
</template>
