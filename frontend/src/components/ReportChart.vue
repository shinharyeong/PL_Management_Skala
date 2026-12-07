<script setup>
import { computed } from 'vue'
import PChart from 'primevue/chart'
import PPanel from 'primevue/panel'
import PDataTable from 'primevue/datatable'
import PColumn from 'primevue/column'
import { axisLabel, chartUnit, reportChartModel } from '../lib/report-display.js'
/** 제목에 가려 둔 숫자 자리({수치})가 새지 않게 한다. */
const slotless = text => String(text ?? '').replace(/\{수치\}\s*/g, '').replace(/\s{2,}/g, ' ').trim()

const props = defineProps({ block: { type: Object, required: true } })
const model = computed(() => reportChartModel(props.block))
const unit = computed(() => chartUnit(props.block))
const tableRows = computed(() => model.value.sets ? model.value.labels.map((name, i) => ({ id: i, name, ...Object.fromEntries(model.value.sets.map((set, k) => [`v${k}`, set.rows[i]?.text ?? '데이터 없음'])) })) : model.value.rows)
const palette = ['#70a091', '#0d9488', '#8b5cf6', '#d97706', '#b44a61', '#717e7a']
const data = computed(() => model.value.sets
  ? { labels: model.value.labels, datasets: model.value.sets.map((set, i) => ({ label: set.label, data: set.values, backgroundColor: palette[(i * 2 + 1) % palette.length] })) }
  : { labels: model.value.labels, datasets: [{ label: slotless(props.block.title) || props.block.metric || '금액', data: model.value.values, backgroundColor: model.value.rows.map((row, i) => barColor(row, i)), borderColor: '#7ca070', borderWidth: 2 }] })
/** 막대 색: 브리지는 합계 회색·증가 청록·감소 장미, 일반 막대는 값의 부호(양수 청록·음수 장미), 도넛은 팔레트. Args: row 행, i 순서. Returns: 색. */
function barColor(row, i) {
  if (props.block.chart_type === 'waterfall') return row.type === 'total' ? '#747e71' : Number(row.won) < 0 ? '#b44a61' : '#0d9488'
  if (model.value.type === 'doughnut') return palette[i % palette.length]
  return Number(row.won) < 0 ? '#b44a61' : '#0d9488'
}
const options = computed(() => ({ responsive: true, maintainAspectRatio: false, animation: false,
  plugins: { legend: { display: model.value.type === 'doughnut' || !!model.value.sets }, tooltip: { callbacks: { label: exactTooltip } } },
  ...(model.value.type === 'doughnut' ? {} : { scales: { y: { beginAtZero: model.value.axisMin === undefined, min: model.value.axisMin, ticks: { callback: value => axisLabel(value, unit.value) } } } }),
}))

/** 차트 근사 좌표 대신 서버가 반환한 금액을 표시한다.
 * Args: context Chart.js tooltip 항목.
 * Returns: 원본 표시 문자열. Raises: 없음. Side Effects: 없음.
 */
function exactTooltip(context) {
  const rows = model.value.sets ? model.value.sets[context.datasetIndex]?.rows : model.value.rows
  return String(rows?.[context.dataIndex]?.text ?? '데이터 없음')
}
</script>

<template>
  <div class="report-chart-view">
    <PChart :type="model.type" :data="data" :options="options" class="report-chart-canvas" :canvasProps="{ role: 'img', 'aria-label': slotless(block.title) || block.metric || '보고서 차트' }" />
    <PPanel header="차트 데이터" toggleable collapsed>
      <PDataTable :value="tableRows" data-key="id" size="small"><PColumn field="name" header="항목" /><template v-if="model.sets"><PColumn v-for="(set, k) in model.sets" :key="k" :field="`v${k}`" :header="set.label" /></template><PColumn v-else field="text" header="금액" /><template #empty>조회된 데이터가 없습니다.</template></PDataTable>
    </PPanel>
  </div>
</template>

<style scoped>
.report-chart-view{display:grid;gap:1rem;margin:1rem 0}.report-chart-canvas{height:300px;min-width:0}
</style>
