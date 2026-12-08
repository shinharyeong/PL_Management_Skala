<script setup>
import { computed, ref } from 'vue'
import { blockLabel, blockSummary, compareOf, defaultCompare, effectiveCompare, detectOriginalMonth, isTextual, monthCell, needsCompare, nextCompare, nextScope, orgMode, orgSpecIssue, periodLabel, scopeNeeded, scopeOf, SCENARIO_KO, specOf } from '../lib/report-studio.js'
import { KIND_LABELS } from '../lib/structure-review.js'

/** 보고서 만들기 3단계(데이터): 공통 기준 월과 블록별 기간·조직·단위. 서버 호출은 하지 않고 이벤트로 알린다.
 * 블록마다 2단계에서 확인한 자료 조건(block.data_spec)만큼만 선택지를 보여준다 — 필요 없는 블록엔 기간·조직 조정 자체를 주지 않는다.
 * Props: definition 자료 틀, base {year, month}, periods 서버가 준 월별 상태, metrics 등록된 지표, orgs 적재된 조직 목록, busy.
 * Emits: year(숫자), month(숫자), period(block, rule), offset(block, 개월), scope(block, 코드 배열), edited, addMetric(id). 단위는 block.unit 을 직접 바꾼다. */
const props = defineProps({
  definition: { type: Object, required: true },
  base: { type: Object, required: true },
  periods: { type: Object, default: null },
  metrics: { type: Array, default: () => [] },
  orgs: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['year', 'month', 'period', 'fixed', 'offset', 'scope', 'compare', 'edited', 'addMetric'])
/** 기준 월을 따르는 값 블록(표·차트·숫자 카드·목록)은 모두 자기만의 연·월을 정할 수 있다(두 시점·추이는 자료 A/B로 따로 정한다). */
const periodAdjustable = block => ['chart', 'table', 'numbercard', 'list', 'explist'].includes(block.kind) && !needsCompare(block)
function toggleOrg(block, code) { emit('scope', block, nextScope(block, code)) }
function setCompare(block, side, patch) { emit('compare', block, nextCompare(block, side, patch, props.base)) }
const YEARS = Array.from({ length: 5 }, (_, i) => props.base.year - 2 + i)
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const open = ref(null)
const orgQuery = ref({})
const filteredOrgs = block => {
  const q = (orgQuery.value[block.id] || '').trim().toLowerCase()
  return q ? props.orgs.filter(o => o.name.toLowerCase().includes(q) || o.code.toLowerCase().includes(q)) : props.orgs
}
function selectAll(block) {
  const spec = specOf(block).org || {}
  const codes = filteredOrgs(block).map(o => o.code)
  emit('scope', block, Number.isInteger(spec.max_count) ? codes.slice(0, spec.max_count) : codes)
}
function clearScope(block) { emit('scope', block, []) }
const UNITS = ['원', '천원', '만원', '백만원', '억원', '조원']
const allUnit = ref('')
const STATE_LABEL = { def: '확정 자료', prov: '잠정 자료', none: '데이터 없음' }
const picked = computed(() => cells.value.find(c => c.month === props.base.month))
function applyAll(unit) { if (!unit) return; for (const block of dataBlocks.value) block.unit = unit; emit('edited') }
const years = computed(() => [props.base.year - 1, props.base.year, props.base.year + 1])
const cells = computed(() => Array.from({ length: 12 }, (_, i) => {
  const month = i + 1
  return { month, ...monthCell((props.periods?.months || []).find(item => item.month === month)) }
}))
const dataBlocks = computed(() => props.definition.blocks.filter(block => !isTextual(block)))
const compareText = block => (block.spec?.compare || []).join(', ')
/** 블록 한 줄 이름(내부 번호 대신 제목·카드 이름·바로 위 제목). */
const nameOf = block => blockLabel(block, props.definition.blocks, KIND_LABELS[block.kind] || ({ spec_table: '손익 표', explist: '소명 목록' }[block.kind]) || '기타')
/** 이 블록이 채울 내용 요약(읽은 구조 + 추가한 비교 기준). */
const fillsOf = block => [blockSummary(block), compareText(block) && `비교: ${compareText(block)}`].filter(Boolean).join(' · ')
/** PDF 원본의 기준 월과, 그 월의 적재 상태. 원본 월과 선택 월이 다르면 알려 주고 원본 월로 맞출 수 있게 한다. */
const original = computed(() => {
  const found = detectOriginalMonth(props.definition.blocks)
  if (!found) return null
  const cell = found.year === props.base.year ? cells.value.find(c => c.month === found.month) : null
  return { ...found, same: found.year === props.base.year && found.month === props.base.month, usable: !!cell && cell.cls !== 'none', state: cell ? cell.label : '다른 해' }
})
const pickMonth = month => {
  const cell = cells.value.find(item => item.month === month)
  if (cell && cell.cls !== 'none' && !props.busy) emit('month', cell.month)
}
const note = computed(() => {
  const state = props.periods?.months?.find(item => item.month === props.base.month)?.state
  return state === 'PROVISIONAL' ? '잠정 자료는 승인된 조직만 포함할 수 있습니다.' : state === 'CONFIRMED' ? '확정 마스터를 기준으로 조회합니다.' : '선택한 월의 데이터가 없습니다.'
})
const gotoOriginal = () => { if (!original.value) return; if (original.value.year !== props.base.year) emit('year', original.value.year); else emit('month', original.value.month) }
</script>

<template>
  <div class="rs-dsel rs-data-select">
    <section class="rs-panel rs-period-panel" aria-labelledby="rs-period-title">
      <div class="rs-period-row">
        <h2 id="rs-period-title">공통 기준 월</h2>
        <label class="rs-period-field" for="rs-base-year"><span>연도</span>
          <select id="rs-base-year" class="rs-input" :value="base.year" :disabled="busy" @change="Number($event.target.value) !== base.year && emit('year', Number($event.target.value))">
            <option v-for="y in years" :key="y" :value="y">{{ y }}년</option>
          </select>
        </label>
        <label class="rs-period-field" for="rs-base-month"><span>월</span>
          <select id="rs-base-month" class="rs-input" :value="base.month ?? ''" :disabled="busy" aria-describedby="rs-period-note" @change="pickMonth(Number($event.target.value))">
            <option v-if="!base.month" value="" disabled>선택 가능한 월 없음</option>
            <option v-for="c in cells" :key="c.month" :value="c.month" :disabled="c.cls === 'none'">{{ c.month }}월 · {{ c.label }}</option>
          </select>
        </label>
        <span class="rs-period-state rs-tag" :class="picked?.cls === 'def' ? 'ok' : picked?.cls === 'prov' ? 'prov' : 'none'">{{ STATE_LABEL[picked?.cls] || '데이터 없음' }}</span>
      </div>
      <p id="rs-period-note" class="rs-cap">이 월의 값으로 모든 블록과 본문 속 날짜를 채웁니다. {{ note }}</p>
      <div v-if="original" class="rs-hint rs-orig" :class="{ differs: !original.same }">
        <template v-if="original.same">PDF 원본도 <b>{{ original.year }}년 {{ original.month }}월</b> 기준입니다.</template>
        <template v-else>
          PDF 원본은 <b>{{ original.year }}년 {{ original.month }}월</b> 기준이고(적재 상태: {{ original.state }}), 지금은 {{ base.year }}년 {{ base.month }}월 값으로 채웁니다.
          <button v-if="original.usable" type="button" class="rs-btn ghost" style="height:30px;margin-top:6px" :disabled="busy" @click="gotoOriginal">원본 월({{ original.month }}월)로 맞추기</button>
        </template>
      </div>
    </section>

    <section class="rs-panel rs-block-periods">
      <div class="rs-row" style="justify-content:space-between"><h2>블록별 기간 · 단위</h2>
        <label class="rs-row rs-cap" for="rs-all-unit">모든 블록 금액 단위
          <select id="rs-all-unit" v-model="allUnit" class="rs-input" style="width:auto;height:34px" :disabled="busy" @change="applyAll(allUnit)"><option value="">선택</option><option v-for="u in UNITS" :key="u" :value="u">{{ u }}</option></select></label></div>
      <div class="rs-cap">각 블록이 어떤 기간의 값을 어떤 단위로 채우는지 보여 줍니다. 행을 누르면 기간(기준 월에서 이동)과 단위를 바꿀 수 있고, 그대로 두면 공통 기준 월을 따릅니다.</div>
      <div class="rs-tbl">
        <div class="rs-tr th"><span>블록</span><span>채울 내용</span><span>읽을 기간</span><span>단위</span></div>
        <template v-for="block in dataBlocks" :key="block.id">
          <button type="button" class="rs-tr" :class="{ sel: open === block.id, issue: !!orgSpecIssue(block) }" :disabled="busy" :aria-expanded="open === block.id" @click="open = open === block.id ? null : block.id">
            <span class="rs-bname">{{ nameOf(block) }}</span>
            <span class="rs-bfill">{{ fillsOf(block) }}<template v-if="scopeNeeded(block)"> · <b>사업부 선택 · 현재 {{ scopeOf(block).length || '전체' }}{{ scopeOf(block).length ? '개' : '' }}</b></template></span>
            <span :class="{ shifted: block.period?.rule === 'base_offset' && Number(block.period.offset) }">{{ periodLabel(block) }}</span><span>{{ block.unit || '억원' }}</span>
          </button>
          <div v-if="orgSpecIssue(block)" class="rs-hint rs-vbad">{{ orgSpecIssue(block) }}</div>
          <div v-if="open === block.id" class="rs-pctl">
            <template v-if="needsCompare(block)">
              <span>자료 A · B 비교(기본값: {{ periodLabel(block) }})</span>
              <div class="rs-row" v-for="side in ['a', 'b']" :key="side">
                <b style="width:56px">자료 {{ side.toUpperCase() }}</b>
                <select :disabled="busy" :value="effectiveCompare(block, base)[side].year" @change="setCompare(block, side, { year: Number($event.target.value) })">
                  <option v-for="y in YEARS" :key="y" :value="y">{{ y }}년</option>
                </select>
                <select :disabled="busy" :value="effectiveCompare(block, base)[side].month" @change="setCompare(block, side, { month: Number($event.target.value) })">
                  <option v-for="mo in MONTHS" :key="mo" :value="mo">{{ mo }}월</option>
                </select>
                <select :disabled="busy" :value="effectiveCompare(block, base)[side].scenario" @change="setCompare(block, side, { scenario: $event.target.value })">
                  <option v-for="(label, code) in SCENARIO_KO" :key="code" :value="code">{{ label }}</option>
                </select>
              </div>
              <div class="rs-cap">YoY·MoM은 원본에서 읽은 기본 추천입니다. 두 자료의 연·월·실적/계획/추정을 자유롭게 바꿀 수 있습니다(예: 2026년 11월 실적 vs 2026년 4월 실적).</div>
            </template>
            <template v-else-if="periodAdjustable(block)">
              <span>이 블록의 기간(다른 블록과 따로)</span>
              <button type="button" :class="{ on: (block.period?.rule || 'base') === 'base' }" :disabled="busy" @click="emit('period', block, 'base')">기준 월 따라가기</button>
              <button type="button" :class="{ on: block.period?.rule === 'fixed' }" :disabled="busy" @click="emit('fixed', block, block.period?.year ?? base.year, block.period?.month ?? base.month)">이 블록만 연·월 지정</button>
              <template v-if="block.period?.rule === 'fixed'">
                <select :id="`rs-fy-${block.id}`" aria-label="이 블록의 연도" :disabled="busy" :value="block.period.year" @change="emit('fixed', block, Number($event.target.value), block.period.month)">
                  <option v-for="y in YEARS" :key="y" :value="y">{{ y }}년</option>
                </select>
                <select :id="`rs-fm-${block.id}`" aria-label="이 블록의 월" :disabled="busy" :value="block.period.month" @change="emit('fixed', block, block.period.year, Number($event.target.value))">
                  <option v-for="mo in MONTHS" :key="mo" :value="mo">{{ mo }}월</option>
                </select>
              </template>
              <button v-if="specOf(block).period?.allow_user_shift" type="button" :class="{ on: block.period?.rule === 'base_offset' }" :disabled="busy" @click="emit('period', block, 'base_offset')">기준 월에서 이동</button>
              <template v-if="block.period?.rule === 'base_offset'">
                <label :for="`rs-off-${block.id}`">이동(개월)</label>
                <input :id="`rs-off-${block.id}`" type="number" min="-24" max="24" step="1" :value="block.period.offset" :disabled="busy" @change="emit('offset', block, $event.target.value === '' ? 0 : Number($event.target.value))" />
              </template>
            </template>
            <div v-else class="rs-cap">{{ periodLabel(block) }} — 블록 자신의 글에 다른 날짜가 없어 조정할 수 없습니다.</div>
            <template v-if="scopeNeeded(block) && orgs.length">
              <span>조직 범위{{ orgMode(block) === 'single' ? '(1개만)' : '' }}</span>
              <div class="rs-row">
                <input type="search" class="rs-input" style="width:160px" placeholder="조직 검색" :value="orgQuery[block.id] || ''" :disabled="busy" @input="orgQuery = { ...orgQuery, [block.id]: $event.target.value }" />
                <button v-if="orgMode(block) !== 'single'" type="button" class="rs-btn ghost" style="height:30px" :disabled="busy" @click="selectAll(block)">전체 선택</button>
                <button type="button" class="rs-btn ghost" style="height:30px" :disabled="busy || !scopeOf(block).length" @click="clearScope(block)">선택 해제</button>
              </div>
              <div class="rs-scope">
                <label v-for="org in filteredOrgs(block)" :key="org.code" class="rs-chip"><input :type="orgMode(block) === 'single' ? 'radio' : 'checkbox'" :checked="scopeOf(block).includes(org.code)" :disabled="busy" @change="toggleOrg(block, org.code)" />{{ org.name }}</label>
                <div v-if="!filteredOrgs(block).length" class="rs-cap">검색과 일치하는 조직이 없습니다.</div>
              </div>
              <div class="rs-cap">{{ scopeOf(block).length ? `${scopeOf(block).length}개 선택(원본보다 많이 골라도 결과 행이 그만큼 늘어납니다)` : `전체(적재된 조직 전부${specOf(block).org?.default_count ? `, 원본은 ${specOf(block).org.default_count}개` : ''})` }}</div>
            </template>
            <label :for="`rs-unit-${block.id}`">금액 단위</label>
            <select :id="`rs-unit-${block.id}`" :value="block.unit || '억원'" @change="block.unit = $event.target.value; emit('edited')"><option v-for="u in UNITS" :key="u" :value="u">{{ u }}</option></select>
          </div>
        </template>
        <div v-if="!dataBlocks.length" class="rs-tr" style="grid-template-columns:1fr"><span class="rs-cap">숫자를 채울 블록이 없습니다. 이전 단계에서 표·차트·숫자 카드를 확인해 주세요.</span></div>
      </div>
      <div v-if="metrics.length" class="rs-row"><span class="rs-cap">등록된 지표 추가</span>
        <button v-for="metric in metrics" :key="metric.id" type="button" class="rs-btn ghost" :disabled="busy" @click="emit('addMetric', metric.id)">+ {{ metric.name }}</button></div>
    </section>
  </div>
</template>
