<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useAppStore } from '../app/live-store.js'
import { answerLayout, buildChangeMap, changeCounts, columnPixels, detectUnit, explanationCell, explanationClipboard, explanationLabel, explanationRowById, explanationRowFor, explanationRows, matchUnit, mergeLayout, rowLabel, tooltipLines, visibleSize } from '../lib/workbook-changes.js'

/** 아카이브 엑셀 보기: 제출 원본(또는 master 엑셀)을 시트 그대로 보여 주고, 제출본이면 이전 승인본 대비 바뀐 칸을 빨갛게 칠한다.
 * 칸에 마우스를 올리면 항목·이전값→현재값·소명 사유를 보여 준다. 서버 값은 표시만 하고 바꾸지 않는다.
 * Props: submissionId 제출본 ID(있으면 바뀐 칸·소명을 표시), fileUrl 엑셀 주소(없으면 제출 원본 주소),
 *   prepareUrl 받기 전에 POST로 파일을 만들어 두는 주소(master), fileName 파일명, changeHistory 그 버전의 change-history 응답,
 *   formatDate 변경 일자 표시 함수(아카이브 목록과 같은 KST 형식).
 * 조직 제출본(submissionId)이면 엑셀 아래에 그 제출본의 소명 원문 표를 펼쳐 두고, 강조된 칸을 누르면 연결된 원문 행을 강조한다. */
const props = defineProps({
  submissionId: { type: [String, Number], default: null },
  fileUrl: { type: String, default: '' },
  prepareUrl: { type: String, default: '' },
  fileName: { type: String, default: '' },
  changeHistory: { type: Object, default: null },
  formatDate: { type: Function, default: null },
  focusExplanationId: { type: [String, Number], default: null },
})
const emit = defineEmits(['located'])
const store = useAppStore()
const loading = ref(false), error = ref(''), workbook = ref(null), review = ref(null), details = ref(new Map()), active = ref('')
const tip = ref(null), tipEl = ref(null), scroller = ref(null)
// 소명 원문 표: 고른 칸('시트!셀'), 그 칸에 연결된 원문 행 키(특정 못 하면 null), 복사 안내 글.
const picked = ref(''), pickedRow = ref(null), historyTable = ref(null), focusLocation = ref('')
let XLSX = null, generation = 0
onBeforeUnmount(() => generation++)

// 아카이브에는 Gap 검토에서 승인(소명 수락)까지 간 칸만 표시한다.
const changes = computed(() => buildChangeMap(review.value, props.changeHistory, details.value, { acceptedOnly: true }))
const counts = computed(() => changeCounts(changes.value))
const sheetNames = computed(() => {
  const wb = workbook.value
  if (!wb) return []
  const hidden = new Set((wb.Workbook?.Sheets || []).filter(s => s.Hidden).map(s => s.name))
  return wb.SheetNames.filter(name => !hidden.has(name) || counts.value[name])
})

/** 시트별 금액 단위. 양식은 시트마다 다르다(답안지 억원, 세부 천원). 바뀐 칸의 엑셀 숫자와 서버 금액을 견줘 정하고,
 * 견줄 칸이 없으면 시트 제목 줄(1~3행)의 '(천원, …)' 글자, 그것도 없으면 null(단위 표시 안 함). */
const sheetUnits = computed(() => {
  const wb = workbook.value, out = {}
  if (!wb) return out
  for (const change of changes.value.values()) {
    if (out[change.sheet]) continue
    const unit = matchUnit(change.current, wb.Sheets[change.sheet]?.[change.cell]?.v)
    if (unit) out[change.sheet] = unit
  }
  for (const name of wb.SheetNames) {
    if (out[name]) continue
    const ws = wb.Sheets[name], texts = []
    for (const key of Object.keys(ws || {})) {
      if (key[0] === '!' || ws[key]?.t !== 's' || Number(key.replace(/^[A-Z]+/, '')) > 3) continue
      if (/단위|\(.*원/.test(ws[key].v)) texts.push(ws[key].v)
    }
    if (texts.length) out[name] = detectUnit(texts)
  }
  return out
})
const unit = computed(() => sheetUnits.value[active.value] || null)

/** 시트의 기간 열 모양(답안지·세부 시트의 계획 / 실적·추정 열). 기간 머리글이 없는 시트(코드표 등)는 null. */
const layout = computed(() => {
  const ws = workbook.value?.Sheets?.[active.value]
  if (!ws || !ws['!ref'] || !XLSX) return null
  const found = answerLayout((r, c) => ws[XLSX.utils.encode_cell({ r, c })], XLSX.utils.decode_range(ws['!ref']))
  return found && (found.plan.length || found.actual.length) ? found : null
})
// 엑셀과 같은 순서(계획 → 실적·추정)로 둔다.
const PARTS = [{ key: 'plan', label: '계획' }, { key: 'actual', label: '실적·추정' }]
const part = ref('actual')
/** 답안지 묶음별 바뀐 칸 수. */
const partCounts = computed(() => {
  const out = { actual: 0, plan: 0 }
  if (!layout.value || !XLSX) return out
  const plan = new Set(layout.value.plan)
  for (const c of changes.value.values()) if (c.sheet === active.value) out[plan.has(XLSX.utils.decode_cell(c.cell).c) ? 'plan' : 'actual']++
  return out
})
// 시트를 바꾸면 바뀐 칸이 많은 묶음을 먼저 연다.
watch([active, layout], () => {
  const found = layout.value
  if (!found) return
  // 한쪽 묶음만 있는 파일(연간 취합본은 계획만)은 그 묶음을 연다.
  if (!found.actual.length) part.value = 'plan'
  else if (!found.plan.length) part.value = 'actual'
  else part.value = partCounts.value.plan > partCounts.value.actual ? 'plan' : 'actual'
})
const bothParts = computed(() => !!layout.value?.plan.length && !!layout.value?.actual.length)

/** 고른 시트를 엑셀 모양대로 격자로: 숨긴 행·열은 빼고(바뀐 칸이 있으면 남김), 열 너비·행 높이·병합을 따른다.
 * Returns: { cols:[{ letter, width }], rows:[{ no, height, cells:[{ addr, text, numeric, rowspan, colspan, change }] }], truncated } */
const grid = computed(() => {
  const ws = workbook.value?.Sheets?.[active.value]
  if (!ws || !ws['!ref'] || !XLSX) return { cols: [], rows: [], truncated: false }
  const range = XLSX.utils.decode_range(ws['!ref'])
  const sheetChanges = [...changes.value.values()].filter(c => c.sheet === active.value).map(c => ({ ...c, ...XLSX.utils.decode_cell(c.cell) }))
  const size = visibleSize(range, sheetChanges)
  const colInfo = ws['!cols'] || [], rowInfo = ws['!rows'] || []
  const changedCols = new Set(sheetChanges.map(c => c.c)), changedRows = new Set(sheetChanges.map(c => c.r))
  // 답안지는 기간 머리글(예: J5)부터, 고른 묶음(계획 또는 실적·추정) 열만 그린다. 앞쪽 계층 열(A~)은 항목명 한 열로 합친다.
  const answer = layout.value, partCols = answer ? new Set(answer[part.value]) : null
  // 세부 시트는 앞쪽 설명 열(조직명·분류·산출근거 등)을 그대로 두고 금액 열만 묶음으로 거른다.
  const keepLabels = answer?.kind === 'detail'
  const openCols = Array.from({ length: size.cols }, (_, c) => c)
    .filter(c => (!colInfo[c]?.hidden || changedCols.has(c)) && (!partCols || partCols.has(c) || (keepLabels && c < answer.firstCol)))
  const openRows = Array.from({ length: size.rows }, (_, r) => r)
    .filter(r => (!rowInfo[r]?.hidden || changedRows.has(r)) && (!answer || r >= answer.headerRow))
  // 빈 여백 줄이기: 글자·숫자가 하나도 없는 행·열은 그리지 않는다(병합 칸은 왼쪽 위에 글자가 있으므로 남는다).
  const filled = (r, c) => changedRows.has(r) && changedCols.has(c) || cellText(ws[XLSX.utils.encode_cell({ r, c })]) !== ''
  const shownCols = openCols.filter(c => openRows.some(r => filled(r, c)))
  const shownRows = openRows.filter(r => shownCols.some(c => filled(r, c)))
  const { spans, covered } = mergeLayout(ws['!merges'], shownRows, shownCols)
  // 열 너비 정보가 없는 파일(직접 만든 xlsx 등)은 내용 길이에 맞춘다(묶음 머리글 행은 옆으로 이어지므로 빼고 셈한다).
  const fit = c => Math.min(220, Math.max(56, ...shownRows.filter(r => answer?.kind !== 'detail' || r !== answer.headerRow)
    .map(r => textPixels(cellText(ws[XLSX.utils.encode_cell({ r, c })])) + 6)))
  const cols = shownCols.map(c => ({ index: c, letter: XLSX.utils.encode_col(c),
    width: colInfo[c]?.width || colInfo[c]?.wch || colInfo[c]?.wpx ? columnPixels(colInfo[c]) : fit(c) }))
  // 오른쪽 칸이 차 있어 옆으로 이어 보일 수 없는 글자(산출근거 등)가 잘리지 않게, 그 열을 글 길이만큼(최대 TEXT_MAX) 넓힌다.
  // 상한을 넘는 글은 아래 칸 그리기에서 줄바꿈한다. 빈 오른쪽 칸으로 이어지는 제목 줄은 넓히지 않는다.
  cols.forEach((col, i) => {
    const next = cols[i + 1]
    const needed = Math.max(0, ...shownRows.map(r => {
      const key = `${r},${col.index}`, cell = ws[col.letter + (r + 1)], text = cellText(cell)
      if (!text || cell?.t === 'n' || text.includes('\n') || spans.has(key) || covered.has(key)) return 0
      if (next && !cellText(ws[next.letter + (r + 1)]) && !changes.value.has(`${active.value}!${next.letter}${r + 1}`)) return 0
      return textPixels(text)
    }))
    if (needed > col.width) col.width = Math.min(TEXT_MAX, needed)
  })
  // 항목명 열 고정: 첫 숫자 열 앞의 글자 열들을 왼쪽에 붙여 둔다(너무 넓으면 고정하지 않는다).
  const firstNumber = answer?.kind === 'answer' ? 0 : cols.findIndex(col => shownRows.some(r => ws[col.letter + (r + 1)]?.t === 'n'))
  let pin = firstNumber > 0 ? firstNumber : 0, left = 36
  if (cols.slice(0, pin).reduce((sum, col) => sum + col.width, 0) > 360) pin = 0
  cols.slice(0, pin).forEach(col => { col.left = left; left += col.width })
  const rows = shownRows.map(r => {
    const cells = []
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i]
      if (covered.has(`${r},${col.index}`)) continue
      const addr = col.letter + (r + 1), cell = ws[addr], span = spans.get(`${r},${col.index}`)
      const text = cellText(cell), change = changes.value.get(`${active.value}!${addr}`) || null
      let colspan = span?.colspan || 1
      // 엑셀처럼 글자 칸은 오른쪽 빈칸으로 이어서 보여 준다(글자 폭만큼만).
      if (!span && !change && text && cell?.t !== 'n' && !text.includes('\n')) {
        let room = col.width
        const stop = i < pin ? pin : cols.length
        while (room < textPixels(text) && i + colspan < stop) {
          const next = cols[i + colspan], key = `${r},${next.index}`, nextAddr = next.letter + (r + 1)
          if (covered.has(key) || spans.has(key) || cellText(ws[nextAddr]) || changes.value.has(`${active.value}!${nextAddr}`)) break
          room += next.width; colspan++
        }
      }
      const room = cols.slice(i, i + colspan).reduce((sum, item) => sum + item.width, 0)
      cells.push({ addr, text, numeric: cell?.t === 'n', rowspan: span?.rowspan || 1, colspan, merged: !!span, change,
        wrap: !span && cell?.t !== 'n' && !text.includes('\n') && textPixels(text) > room,
        left: col.left, edge: i < pin && i + colspan >= pin })
      i += colspan - 1
    }
    if (answer?.kind === 'answer') {
      const label = rowLabel((row, c) => ws[XLSX.utils.encode_cell({ r: row, c })], r, answer.firstCol)
      cells.unshift({ addr: `label-${r}`, text: r === answer.headerRow ? '항목' : r <= answer.headerRow + 3 ? '' : label?.text || '', depth: label?.depth || 0,
        label: true, rowspan: 1, colspan: 1, left: 36, edge: true, change: null })
    }
    const height = rowInfo[r]?.hpx
    return { no: r + 1, height: height > 0 ? Math.min(Math.round(height), 24) : 20, changed: changedRows.has(r), cells }
  })
  // 기간 머리글(…'11월')까지는 위에 고정해, 아래로 내려도 어느 달 칸인지 보이게 한다.
  const monthRow = rows.slice(0, 12).findLastIndex(row => row.cells.some(cell => /^\d{1,2}월$/.test(cell.text)))
  let top = 0
  rows.forEach((row, index) => { if (index <= monthRow) { row.top = top; top += row.height } })
  const labelWidth = answer?.kind === 'answer' ? Math.min(220, Math.max(120, ...rows.map(row => row.cells[0].text ? textPixels(row.cells[0].text) + row.cells[0].depth * 10 : 0))) : 0
  return { cols, rows, labelWidth, truncated: size.truncated, width: cols.reduce((sum, col) => sum + col.width, 36 + labelWidth) }
})

async function load() {
  const g = ++generation
  loading.value = true; error.value = ''; workbook.value = null; review.value = null; details.value = new Map(); tip.value = null
  clearPick()
  try {
    XLSX ||= await import('xlsx')
    if (props.prepareUrl) await store.api(props.prepareUrl, { method: 'POST' })
    const [blob, items] = await Promise.all([
      store.api(props.fileUrl || `/api/v1/submissions/${props.submissionId}/file`, { blob: true }),
      props.submissionId ? store.api(`/api/v1/review-items?view=ORG&submissionId=${props.submissionId}`).catch(() => null) : null,
    ])
    // cellStyles: 열 너비·숨김·행 높이를 읽는다(무료판 SheetJS는 칸 색·글꼴은 읽지 않는다).
    const wb = XLSX.read(await blob.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false, cellStyles: true })
    if (g !== generation) return
    details.value = await loadDetails(items, g)
    if (g !== generation) return
    workbook.value = wb; review.value = items
    // 소명이 붙는 칸(답안지)이 가장 많은 시트를 먼저 연다. 없으면 근거 칸이 있는 시트, 그다음 첫 시트.
    const ranked = [...sheetNames.value].sort((a, b) => (counts.value[b]?.answer || 0) - (counts.value[a]?.answer || 0) || (counts.value[b]?.source || 0) - (counts.value[a]?.source || 0))
    const first = ranked.find(name => counts.value[name]) || sheetNames.value[0] || ''
    active.value = first
  } catch (cause) {
    if (g === generation) error.value = cause?.message ? `엑셀을 열지 못했습니다. ${cause.message}` : '엑셀을 열지 못했습니다.'
  } finally {
    if (g === generation) loading.value = false
  }
}
watch(() => [props.submissionId, props.fileUrl], load, { immediate: true })

/** 잘리는 글자 열을 넓힐 때의 최대 폭(px). 이보다 긴 글은 칸 안에서 줄바꿈한다. */
const TEXT_MAX = 480
/** 글자 폭 어림값(px, 화면 글꼴 약 14.7px 기준): 한글 등 넓은 글자 13.5, 대문자·숫자 9.5, 나머지 8, 칸 여백·테두리 14.
 *  모자라게 어림하면 칸이 잘리므로 실제보다 조금 넉넉하게 잡는다. */
function textPixels(text) {
  let width = 14
  for (const ch of text) width += ch.charCodeAt(0) > 0x2e7f ? 13.5 : /[A-Z0-9]/.test(ch) ? 9.5 : 8
  return Math.ceil(width)
}
/** 엑셀에 보이는 글자(표시 형식이 적용된 cell.w: 천 단위 쉼표·△ 음수·'-' 0)를 그대로 쓴다. 형식 글자가 없을 때만 직접 쉼표를 넣는다. */
function cellText(cell) {
  if (!cell) return ''
  // 표시 형식이 'General'(형식 없음)인 숫자는 칸이 좁아 잘리지 않게 쉼표·소수 둘째 자리로 보여 준다.
  if (cell.t === 'n' && Number.isFinite(cell.v) && (!cell.z || cell.z === 'General')) return cell.v.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
  // '#,##0.###' 같은 형식은 정수에 끝 점이 남는다(예: '246,188,362.'). 보기 좋게 끝 점만 뺀다.
  if (cell.w !== undefined && cell.w !== null) return String(cell.w).trim().replace(cell.t === 'n' ? /\.(?=\)?$)/ : /$^/, '')
  if (cell.t === 'n' && Number.isFinite(cell.v)) return cell.v.toLocaleString('ko-KR', { maximumFractionDigits: 6 })
  return String(cell.v ?? '')
}
/** 바뀐 항목의 상세(원천 칸별 값·최신 회신)를 8개씩 나눠 불러온다. 실패한 항목은 대표 칸만 쓴다. */
async function loadDetails(items, g) {
  const ids = [...new Set((items?.groups || []).flatMap(group => (group.months || []).flatMap(slot => (slot.items || []).map(item => String(item.reviewItemId)))))]
  const out = new Map()
  for (let i = 0; i < ids.length && g === generation; i += 8) {
    const batch = await Promise.all(ids.slice(i, i + 8).map(id => store.api(`/api/v1/review-items/${id}`).then(d => [id, d]).catch(() => null)))
    for (const pair of batch) if (pair) out.set(pair[0], pair[1])
  }
  return out
}
/** 시트·묶음을 바꾸면 첫 바뀐 칸이 보이게 가로·세로로 옮긴다(앞쪽 설명 열이 많은 세부 시트에서 빨간 칸이 화면 밖에 있지 않게). */
watch(() => [active.value, part.value, workbook.value], async () => {
  await nextTick()
  const box = scroller.value, td = box?.querySelector('td.wb-changed, td.wb-source')
  if (!box) return
  if (!td) { box.scrollLeft = 0; box.scrollTop = 0; return }
  box.scrollLeft = Math.max(0, td.offsetLeft - box.clientWidth / 2)
  box.scrollTop = Math.max(0, td.offsetTop - box.clientHeight / 2)
})
/** 소명 원문 표는 이 제출본의 변경 이력 전체(시트·묶음과 무관)를 서버 순서대로 보여 준다. 조직 제출본에만 쓴다. */
const explanations = computed(() => props.submissionId ? explanationRows(props.changeHistory) : [])
const showDate = value => (value ? (props.formatDate ? props.formatDate(value) : String(value)) : '—')
function clearPick() { picked.value = ''; pickedRow.value = null; focusLocation.value = '' }
// 같은 뷰어에서 이력이 바뀌면(다시 불러옴) 이전 선택을 지운다.
watch(() => props.changeHistory, clearPick)

/** 셀장고 헬퍼가 지정한 소명 ID의 원문 행을 강조하고 보이게 옮긴다. 행을 특정하지 못하면 강조하지 않는다.
 * 시트·칸 위치는 소명 ID와 칸이 실제로 이어질 때만 알려 준다. Emits: located(true|false). */
async function focusExplanation() {
  if (props.focusExplanationId == null || props.focusExplanationId === '' || !props.changeHistory || !props.submissionId) return
  const key = explanationRowById(explanations.value, props.focusExplanationId)
  pickedRow.value = key
  focusLocation.value = ''
  emit('located', !!key)
  if (!key) return
  await nextTick()
  const row = [...(historyTable.value?.querySelectorAll('tr[data-row]') || [])].find(tr => tr.dataset.row === key)
  row?.scrollIntoView({ block: 'center', inline: 'nearest' })
  if (workbook.value) markFocusCell()
}
/** 소명 ID와 칸이 실제로 연결될 때만 시트·칸 위치를 보여 주고 그 시트를 연다. */
function markFocusCell() {
  const place = explanationCell(changes.value, details.value, props.focusExplanationId)
  if (!place || !sheetNames.value.includes(place.sheet)) return
  focusLocation.value = `${place.sheet} · ${place.cell}`
  active.value = place.sheet
  picked.value = `${place.sheet}!${place.cell}`
}
watch(() => [props.focusExplanationId, props.changeHistory], focusExplanation, { flush: 'post' })
watch(workbook, value => { if (value && pickedRow.value && props.focusExplanationId != null) markFocusCell() })

/** 강조된 칸을 누르거나 Enter·Space로 고르면, 연결된 소명 원문 행만 강조하고 보이게 옮긴다.
 * 근거 칸은 그 답안지 칸의 소명으로 잇는다. 하나로 특정되지 않으면 강조하지 않고 전체 표를 그대로 둔다. */
async function pick(event) {
  if (!props.submissionId) return
  const td = event.target.closest?.('td[data-addr]')
  const own = td ? changes.value.get(`${active.value}!${td.dataset.addr}`) : null
  if (!own) return
  if (event.type === 'keydown') event.preventDefault()
  const change = own.kind === 'source' ? changes.value.get(own.answerCell) : own
  picked.value = `${active.value}!${td.dataset.addr}`
  pickedRow.value = explanationRowFor(explanations.value, change, change ? details.value.get(String(change.reviewItemId)) || null : null)
  if (!pickedRow.value) return
  await nextTick()
  const row = [...(historyTable.value?.querySelectorAll('tr[data-row]') || [])].find(tr => tr.dataset.row === pickedRow.value)
  row?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** 원문 표를 제목행과 함께 복사한다(엑셀에 3열로 붙는다). 클립보드를 못 쓰면 표를 선택해 두고 직접 복사하게 안내한다. */
async function copyExplanations() {
  const { text, html } = explanationClipboard([['변경 일자', '변경 항목', '소명 사유'],
    ...explanations.value.map(row => [showDate(row.changedAt), explanationLabel(row), row.explanation])])
  let copied = false
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })])
    } else await navigator.clipboard.writeText(text)
    copied = true
  } catch {
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    field.style.cssText = 'position:fixed;left:-9999px;top:0'
    document.body.append(field)
    field.select()
    try { copied = document.execCommand('copy') } catch { copied = false }
    field.remove()
  }
  if (!copied && historyTable.value) {
    const range = document.createRange()
    range.selectNodeContents(historyTable.value)
    const selection = window.getSelection()
    selection?.removeAllRanges(); selection?.addRange(range)
  }
  // 결과 안내는 화면 공통 토스트로 띄운다(표 위에 글이 끼어들어 자리가 밀리지 않게).
  store.notify(copied ? '소명 원문 표를 복사했어요. 엑셀에 붙여넣으면 3열로 들어갑니다.' : '복사하지 못했어요. 표를 선택해 두었으니 Ctrl+C(⌘C)로 복사해 주세요.', copied ? 'info' : 'error')
}

/** 바뀐 칸 위에서만 말풍선을 띄운다(이벤트 위임). */
function hover(event) {
  const td = event.target.closest?.('td[data-addr]')
  const change = td ? changes.value.get(`${active.value}!${td.dataset.addr}`) : null
  if (!change) { tip.value = null; return }
  const cx = event.clientX, cy = event.clientY
  // 화면 왼쪽 위에 숨겨 그려 원래 폭으로 잰 뒤 자리를 잡는다(오른쪽 끝에서 그리면 폭이 줄어 높이를 잘못 잰다).
  tip.value = { x: 0, y: 0, placed: false, addr: td.dataset.addr, lines: tooltipLines(change, sheetUnits.value[change.sheet] || '원') }
  nextTick(() => placeTip(cx, cy))
}

/** 그려진 말풍선 크기를 재서 화면 밖으로 나가면 커서 위쪽(왼쪽)으로 옮긴다. 사유가 길어 높이가 커져도 잘리지 않는다. */
function placeTip(cx, cy) {
  const el = tipEl.value
  if (!el || !tip.value) return
  const { width: w, height: h } = el.getBoundingClientRect(), gap = 14, edge = 8
  const maxX = window.innerWidth - edge - w, maxY = window.innerHeight - edge - h
  const x = cx + gap <= maxX ? cx + gap : cx - gap - w
  const y = cy + gap <= maxY ? cy + gap : cy - gap - h
  tip.value.x = Math.max(edge, Math.min(x, maxX))
  tip.value.y = Math.max(edge, Math.min(y, maxY))
  tip.value.placed = true
}
</script>

<template>
  <section class="card wb-viewer" aria-label="제출본 엑셀 보기">
    <div class="wb-head">
      <h3>{{ fileName || '제출 원본' }}</h3>
      <span v-if="submissionId" class="muted wb-legend"><span><i class="wb-key wb-key-answer"></i>소명 칸</span><span><i class="wb-key wb-key-source"></i>근거 칸</span><span class="wb-help"><button type="button" class="wb-help-btn" aria-label="보는 법" aria-describedby="wb-help-text"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.2v3.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="4.9" r=".9" fill="currentColor"/></svg></button><span id="wb-help-text" role="tooltip" class="wb-help-tip">칸에 마우스를 올리면 사유가 보이고, 누르면 아래 소명 원문이 강조됩니다</span></span></span>
    </div>
    <template v-if="loading"><p class="sr-only" role="status">엑셀을 여는 중입니다…</p>
      <!-- 실제 엑셀 표와 같은 틀(시트 탭·행 번호·격자·고정 머리행)에 값 자리만 반짝이는 막대로 채운다. -->
      <div class="wb-skeleton" aria-hidden="true">
        <div class="wb-tabs"><button v-for="w in [64, 52, 76]" :key="w" type="button" tabindex="-1" disabled :class="{ on: w === 64 }"><span class="skeleton-line" :style="{ width: w + 'px', height: '10px' }" /></button></div>
        <div class="wb-scroll wb-skeleton-scroll">
          <table class="wb-grid wb-skeleton-grid">
            <colgroup><col style="width:36px"><col style="width:220px"><col v-for="n in 7" :key="n" style="width:110px"></colgroup>
            <tbody>
              <tr v-for="r in 16" :key="r" :class="{ 'wb-frozen': r <= 2 }" :style="{ height: '24px', '--top': r <= 2 ? (r - 1) * 24 + 'px' : undefined }">
                <th>{{ r }}</th>
                <td class="wb-label"><span v-if="r !== 3" class="skeleton-line" :style="{ width: r <= 2 ? '40%' : (55 - (r * 7) % 30) + '%', marginLeft: r > 3 && r % 4 ? '14px' : 0 }" /></td>
                <td v-for="c in 7" :key="c" class="wb-num"><span v-if="r !== 3" class="skeleton-line" :style="{ width: r <= 2 ? '50%' : (45 + (r * c * 11) % 35) + '%' }" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div></template>
    <p v-else-if="error" class="error" role="alert">{{ error }}</p>
    <template v-else-if="workbook">
      <div class="wb-tabs" role="tablist" aria-label="시트">
        <button v-for="name in sheetNames" :key="name" type="button" role="tab" :aria-selected="active === name" :class="{ on: active === name }" @click="active = name; tip = null">
          {{ name }}<b v-if="counts[name]?.answer" title="소명이 붙은 칸">{{ counts[name].answer }}</b><em v-if="counts[name]?.source" title="근거로 바뀐 세부 칸">{{ counts[name].source }}</em>
        </button>
      </div>
      <!-- 표 바로 위 줄: 왼쪽 계획·실적 구분, 오른쪽 이 시트의 금액 단위 -->
      <div v-if="bothParts || unit" class="wb-bar">
        <div v-if="bothParts" class="wb-parts" role="group" aria-label="계획·실적 구분">
          <button v-for="p in PARTS" :key="p.key" type="button" :aria-pressed="part === p.key" :class="{ on: part === p.key }" @click="part = p.key; tip = null">
            {{ p.label }}<b v-if="partCounts[p.key]">{{ partCounts[p.key] }}</b>
          </button>
        </div>
        <span v-if="unit" class="muted wb-unit">단위 {{ unit }}</span>
      </div>
      <div ref="scroller" v-overlay-scroll class="wb-scroll" tabindex="0" @mousemove="hover" @mouseleave="tip = null" @click="pick" @keydown.enter="pick" @keydown.space="pick">
        <table class="wb-grid" :style="{ width: grid.width + 'px' }">
          <colgroup><col style="width:36px"><col v-if="grid.labelWidth" :style="{ width: grid.labelWidth + 'px' }"><col v-for="col in grid.cols" :key="col.letter" :style="{ width: col.width + 'px' }"></colgroup>
          <tbody>
            <tr v-for="row in grid.rows" :key="row.no" :class="{ 'wb-row-changed': row.changed, 'wb-frozen': row.top !== undefined }" :style="{ height: row.height + 'px', '--top': row.top !== undefined ? row.top + 'px' : undefined }">
              <th>{{ row.no }}</th>
              <td v-for="cell in row.cells" :key="cell.addr" :rowspan="cell.rowspan > 1 ? cell.rowspan : undefined" :colspan="cell.colspan > 1 ? cell.colspan : undefined" :title="!cell.change && cell.text.length > 12 ? cell.text : undefined" :data-addr="cell.change ? cell.addr : undefined" :tabindex="cell.change && submissionId ? 0 : undefined" :style="cell.left !== undefined ? { '--left': cell.left + 'px', paddingLeft: cell.label ? 6 + cell.depth * 10 + 'px' : undefined } : undefined" :class="{ 'wb-label': cell.label, 'wb-pin': cell.left !== undefined, 'wb-pin-edge': cell.edge, 'wb-num': cell.numeric, 'wb-merged': cell.merged, 'wb-wide': cell.merged && cell.colspan > 3, 'wb-multiline': cell.text.includes('\n'), 'wb-wrap': cell.wrap, 'wb-changed': cell.change && cell.change.kind !== 'source', 'wb-source': cell.change?.kind === 'source', 'wb-unanswered': cell.change && cell.change.kind !== 'source' && cell.change.answerState === 'UNANSWERED', 'wb-picked': cell.change && picked === `${active}!${cell.addr}` }" :aria-label="cell.change ? `${cell.addr} 바뀐 칸, ${cell.change.name}` : undefined">{{ cell.text }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="grid.truncated" class="muted caption">시트가 커서 앞부분만 보여 줍니다. 바뀐 칸이 있는 위치까지는 모두 보입니다.</p>
    </template>
    <section v-if="submissionId" class="wb-history" aria-labelledby="wb-history-title">
      <div class="wb-history-head">
        <div><h4 id="wb-history-title">소명 원문</h4><span v-if="changeHistory" class="muted">이 제출본 {{ explanations.length }}건</span><span v-if="focusLocation" class="muted wb-focus-place"> · 소명 위치 {{ focusLocation }}</span></div>
        <button type="button" class="wb-copy" :disabled="!explanations.length" @click="copyExplanations">원문 표 복사</button>
      </div>
      <p v-if="!changeHistory" class="muted" role="status">소명 원문을 불러오는 중입니다…</p>
      <p v-else-if="!explanations.length" class="muted">이 제출본에 작성된 소명이 없습니다.</p>
      <div v-else v-overlay-scroll class="wb-history-scroll">
        <table ref="historyTable" class="wb-history-table">
          <thead><tr><th scope="col">변경 일자</th><th scope="col">변경 항목</th><th scope="col">소명 사유</th></tr></thead>
          <tbody>
            <tr v-for="row in explanations" :key="row.key" :data-row="row.key" :data-helper-target="focusExplanationId != null && pickedRow === row.key && row.explanationId === String(focusExplanationId) ? 'archive-explanation' : undefined" :class="{ on: pickedRow === row.key }" :aria-current="pickedRow === row.key ? 'true' : undefined">
              <td class="wb-history-date">{{ showDate(row.changedAt) }}</td>
              <th scope="row">{{ explanationLabel(row) }}</th>
              <td class="wb-history-text">{{ row.explanation }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <div v-if="tip" ref="tipEl" class="wb-tip" role="tooltip" :style="{ left: tip.x + 'px', top: tip.y + 'px', visibility: tip.placed ? 'visible' : 'hidden' }">
      <strong>{{ active }}!{{ tip.addr }}</strong>
      <div v-for="line in tip.lines" :key="line.label"><span>{{ line.label }}</span>{{ line.text }}</div>
    </div>
  </section>
</template>

<style scoped>
.wb-viewer { display:flex; flex-direction:column; gap:10px; min-width:0; }
.wb-head { display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; }
.wb-head h3 { margin:0; font-size:15px; }
.wb-legend { display:flex; gap:12px; flex-wrap:wrap; font-size:12px; }
.wb-help { position:relative; display:inline-flex; align-items:center; }
.wb-help-btn { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; margin:-5px 0; padding:0; border:0; border-radius:999px; background:transparent; color:inherit; cursor:help; }
.wb-help-btn:hover { background:#eef2f0; color:#18211d; }
.wb-help-btn:focus-visible { outline:2px solid #0e8448; outline-offset:1px; }
.wb-help-tip { position:absolute; z-index:20; left:50%; top:calc(100% + 8px); width:max-content; max-width:280px; padding:8px 10px; border-radius:8px; background:#18211d; color:#fff; font-size:12px; line-height:1.5; box-shadow:0 8px 24px #0003; opacity:0; visibility:hidden; transform:translate(-50%, -4px); transition:opacity .16s ease-out, transform .16s ease-out, visibility 0s linear .16s; pointer-events:none; }
.wb-help:hover .wb-help-tip, .wb-help-btn:focus-visible + .wb-help-tip { opacity:1; visibility:visible; transform:translate(-50%, 0); transition-delay:0s; }
@media (prefers-reduced-motion: reduce) { .wb-help-tip { transition:none; transform:translate(-50%, 0); } }
.wb-tabs { display:flex; gap:4px; overflow-x:auto; border-bottom:1px solid var(--line); }
.wb-tabs button { border:1px solid var(--line); border-bottom:0; background:var(--canvas); border-radius:6px 6px 0 0; padding:5px 10px; font-size:12px; white-space:nowrap; display:flex; gap:6px; align-items:center; }
.wb-tabs button.on { background:#fff; font-weight:600; box-shadow:inset 0 2px 0 var(--accent); }
.wb-tabs b { background:#d22030; color:#fff; border-radius:9px; padding:0 6px; font-size:11px; }
.wb-tabs em { font-style:normal; background:#ffeeee; color:#d22030; border-radius:9px; padding:0 6px; font-size:11px; }
.wb-key { display:inline-block; width:10px; height:10px; border-radius:2px; margin-right:4px; vertical-align:-1px; }
.wb-key-answer { background:#d22030; outline:1px solid #d22030; }
.wb-key-source { background:#f7b4b9; outline:1px solid #d22030; }
.wb-scroll { overflow:auto; max-height:65vh; border:1px solid var(--line); border-radius:6px; background:#fff; }
/* 엑셀처럼 가로·세로 이동 막대를 늘 보이게 한다(맥은 기본적으로 숨김). 표를 누른 뒤 방향키로도 움직인다. */
.wb-grid { border-collapse:separate; border-spacing:0; table-layout:fixed; font-size:12px; line-height:1.3; font-variant-numeric:tabular-nums; }
.wb-grid th { position:sticky; left:0; z-index:1; background:#f5f8f6; color:#95a69d; font-weight:400; font-size:10px; text-align:right; padding:0 6px 0 0; border-right:1px solid #e2e9e5; }
.wb-grid td { border-right:1px solid #eff3f0; border-bottom:1px solid #eff3f0; background:#fff; padding:0 5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.wb-grid tr.wb-frozen td, .wb-grid tr.wb-frozen th { position:sticky; top:var(--top); z-index:2; background:#f9fafa; color:#344054; font-weight:600; }
.wb-grid tr.wb-frozen th { z-index:3; }
.wb-grid td.wb-label { color:#344054; }
.wb-bar { display:flex; align-items:flex-end; gap:12px; }
.wb-unit { margin-left:auto; font-size:12px; white-space:nowrap; }
.wb-parts { display:inline-flex; align-self:flex-start; border:1px solid var(--line); border-radius:8px; overflow:hidden; }
.wb-parts button { border:0; background:#fff; padding:5px 14px; font-size:12px; display:flex; gap:6px; align-items:center; }
.wb-parts button + button { border-left:1px solid var(--line); }
.wb-parts button.on { background:#1d6ae5; color:#fff; font-weight:600; }
.wb-parts b { background:#d22030; color:#fff; border-radius:9px; padding:0 6px; font-size:11px; }
.wb-grid td.wb-pin { position:sticky; left:var(--left); z-index:1; }
.wb-grid tr.wb-frozen td.wb-pin { z-index:3; }
.wb-grid td.wb-pin-edge { box-shadow:inset -1px 0 0 #ced7d2, 4px 0 6px -4px #1d6ae51f; }
.wb-grid td.wb-num { text-align:right; }
.wb-grid td.wb-merged { text-align:center; vertical-align:middle; white-space:normal; }
/* 여러 달에 걸친 묶음 머리글('2026년 실적')은 가운데 두면 화면 밖에 있을 수 있어 왼쪽에 붙인다. */
.wb-grid td.wb-merged.wb-wide { text-align:left; }
/* 엑셀에서 Alt+Enter로 줄을 나눈 글자(산출근거 등)는 엑셀처럼 여러 줄로 보여 준다. */
.wb-grid td.wb-multiline { white-space:pre-line; vertical-align:top; padding-top:2px; padding-bottom:2px; }
/* 넓혀도 다 안 들어가는 긴 글은 칸 안에서 줄을 나눠 끝까지 보여 준다. */
.wb-grid td.wb-wrap { white-space:normal; overflow-wrap:anywhere; text-overflow:clip; vertical-align:top; padding-top:2px; padding-bottom:2px; }
/* 바뀐 줄은 옅게 칠하고 행 번호에 표시해, 넓은 시트에서도 어느 줄인지 먼저 보이게 한다. */
.wb-grid tr.wb-row-changed td { background:#ffeeee; }
.wb-grid tr.wb-row-changed th { background:#d22030; color:#fff; font-weight:700; }
.wb-grid td.wb-changed { background:#d22030 !important; color:#fff; font-weight:700; box-shadow:inset 0 0 0 2px #d22030; cursor:help; }
.wb-grid td.wb-source { background:#f7b4b9 !important; color:#d22030; font-weight:600; box-shadow:inset 0 0 0 1px #d22030; cursor:help; }
.wb-grid td.wb-unanswered { background:#f5cf99 !important; color:#fff; box-shadow:inset 0 0 0 2px #a35500; }
.wb-grid td[tabindex] { cursor:pointer; }
.wb-grid td[tabindex]:focus-visible { outline:2px solid #1d6ae5; outline-offset:-2px; }
.wb-grid td.wb-picked { box-shadow:inset 0 0 0 3px #1d6ae5 !important; }
.wb-history { display:flex; flex-direction:column; gap:6px; }
.wb-history-head { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; }
.wb-history-head > div { display:flex; align-items:baseline; gap:8px; }
.wb-history-head h4 { margin:0; font-size:14px; }
.wb-history-head span { font-size:12px; }
.wb-copy { border:1px solid var(--line); background:#fff; border-radius:6px; padding:4px 10px; font-size:12px; }
.wb-history-scroll { overflow:auto; max-height:320px; border:1px solid var(--line); border-radius:6px; }
.wb-history-table { width:100%; min-width:520px; border-collapse:collapse; font-size:12px; text-align:left; }
.wb-history-table th, .wb-history-table td { padding:6px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
.wb-history-table thead th { position:sticky; top:0; z-index:1; background:#f5f8f6; color:#46574e; font-weight:600; }
.wb-history-table thead th:first-child { width:150px; }
.wb-history-table thead th:nth-child(2) { width:200px; }
.wb-history-table tbody th { font-weight:600; color:#344054; }
.wb-history-date { white-space:nowrap; color:#46574e; font-variant-numeric:tabular-nums; }
.wb-history-text { white-space:pre-wrap; overflow-wrap:anywhere; }
.wb-history-table tr.on { background:#eef4ff; }
.wb-history-table tr.on th { box-shadow:inset 3px 0 #1d6ae5; }
.wb-tip { position:fixed; z-index:50; max-width:320px; background:#1d6ae5; color:#fff; border-radius:8px; padding:10px 12px; font-size:12px; line-height:1.6; box-shadow:0 8px 24px #0004; pointer-events:none; white-space:pre-wrap; }
.wb-tip strong { display:block; margin-bottom:4px; }
.wb-tip span { display:inline-block; min-width:34px; color:#95a69d; margin-right:6px; }
</style>
