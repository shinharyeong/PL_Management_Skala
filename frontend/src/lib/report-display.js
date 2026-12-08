import { reportCell, reportRows } from '../app/report-api.js'

/** 서버 표를 PrimeVue 헤더 그룹과 본문 행으로 나눈다.
 * Args: data PDF 셀 또는 SQL 표를 담은 결과 객체.
 * Returns: headers, rows, width. 원본 십진 문자열과 병합 좌표를 유지한다.
 * Raises: 없음. Side Effects: 없음.
 */
export function reportTableModel(data) {
  const matrix = reportRows(data)
  if (!matrix.length) return { headers: [], rows: [], width: 0 }
  const explicit = data?.header_rows
  let headerCount = Number.isInteger(explicit) ? Math.max(0, explicit) : 1
  if (explicit == null && !data?.table && !data?.rows?.headers) {
    const firstBody = matrix.findIndex(row => !row.some(cell => cell?.hdr))
    if (firstBody > 0) headerCount = firstBody
    if (firstBody < 0) headerCount = matrix.length
  }
  const width = Math.max(0, ...matrix.map(row => row.length))
  return {
    width,
    headers: matrix.slice(0, headerCount).map(row => row.flatMap((cell, index) => cell?.hide ? [] : [{
      key: index, text: reportCell(cell), colspan: cell?.colspan || 1, rowspan: cell?.rowspan || 1,
    }])),
    rows: matrix.slice(headerCount).map((cells, id) => ({ id, cells })),
  }
}

/** 병합 본문 셀의 HTML 속성을 계산한다.
 * Args: row 원본 cells를 가진 표시 행, column 열 좌표.
 * Returns: colspan/rowSpan/style 속성. Raises: 없음. Side Effects: 없음.
 * PrimeVue BodyRow의 rowspan=null 전달이 병합값을 덮지 않도록 DOM 속성명 rowSpan을 사용한다.
 */
export function reportBodyCell(row, column) {
  const cell = row?.cells?.[column]
  return { colspan: cell?.colspan || 1, rowSpan: cell?.rowspan || 1, ...(cell?.hide ? { style: { display: 'none' } } : {}) }
}

/** 차트의 기하 좌표와 원문 표시값을 분리한다.
 * Args: block chart_type과 name/won/text 행을 가진 결과 블록.
 * Returns: type, labels, values, rows. values만 근삿값이며 업무 계산에 쓰지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
export function reportChartModel(block) {
  const toRow = (row, id) => ({ id, name: String(row.name ?? ''), text: row.text ?? (row.won == null ? '데이터 없음' : String(row.won)), won: row.won, type: row.type })
  const num = row => row.won == null || row.won === '' || !Number.isFinite(Number(row.won)) ? null : Number(row.won)
  const rows = (block?.rows || []).map(toRow)
  const raw = rows.map(num)
  const hasTypes = rows.some(row => row.type === 'total' || row.type === 'delta')
  let total = 0
  const values = block?.chart_type === 'waterfall' ? raw.map((value, i) => {
    if (value == null) return null
    if (hasTypes && rows[i].type === 'total') { total = value; return [0, value] }          // 시작·끝 합계 막대는 0부터, 중간 차이만 이어 쌓는다
    const start = total; total += value
    return [start, total]
  }) : raw
  const sets = Array.isArray(block?.datasets) && block.datasets.length > 1 && block?.chart_type !== 'waterfall' && block?.chart_type !== 'donut'
    ? block.datasets.map(set => { const r = (set.rows || []).map(toRow); return { label: String(set.label ?? ''), rows: r, values: r.map(num) } })
    : null                                                                                     // 지표별 계획·실적처럼 묶음 막대로 그릴 때만 여러 계열을 쓴다
  return { rows, labels: rows.map(row => row.name), values, sets, axisMin: block?.chart_type === 'waterfall' && hasTypes ? waterfallAxisMin(rows) : undefined, type: block?.chart_type === 'donut' ? 'doughnut' : block?.chart_type === 'line' ? 'line' : 'bar' }
}

const UNIT_DIVISOR = { 원: 1, 천원: 1e3, 만원: 1e4, 백만원: 1e6, 억원: 1e8 }

/** 차트 축에 쓸 금액 단위. 블록이 단위를 알려 주면 그것을, 아니면 억원. 표시만 바꾸며 값은 그대로다.
 * Args: block 차트 블록. Returns: {name, div}. Raises: 없음. Side Effects: 없음. */
export function chartUnit(block) {
  const name = UNIT_DIVISOR[block?.unit] ? block.unit : '억원'
  return { name, div: UNIT_DIVISOR[name] }
}

/** 축 눈금 글자: 원 단위 값을 단위로 나눠 '1,600억'처럼 보여 준다(표시만, 반올림은 눈금 한 자리). Args: value 눈금 값, unit chartUnit 결과. Returns: 문구. */
export function axisLabel(value, unit) {
  const n = Number(value) / unit.div
  if (!Number.isFinite(n)) return ''
  return `${n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}${unit.name === '억원' ? '억' : unit.name}`
}

/** 브리지(워터폴) 차트의 세로축 시작값. 합계가 크고 증감이 작으면 0부터 그리면 증감이 보이지 않아, 모든 단계 수준(시작·끝 합계와 중간 누적)의 최솟값보다 조금 아래에서 시작한다.
 * 수준이 0 이하이거나 증감이 합계에 비해 크면 undefined(0부터). Args: rows 차트 행(won·type). Returns: 숫자 또는 undefined. Raises: 없음. Side Effects: 없음. */
export function waterfallAxisMin(rows) {
  const levels = []
  let level = 0
  for (const row of rows || []) {
    const value = row?.won == null || row.won === '' || !Number.isFinite(Number(row.won)) ? null : Number(row.won)
    if (value == null) continue
    if (row.type === 'total') { level = value; levels.push(level) } else { levels.push(level); level += value; levels.push(level) }
  }
  if (levels.length < 2 || levels.some(v => v <= 0)) return undefined
  const lo = Math.min(...levels), hi = Math.max(...levels), range = hi - lo
  if (!(range > 0) || range > lo * 0.5) return undefined
  const step = 10 ** Math.floor(Math.log10(range))
  const min = Math.floor((lo - range * 0.6) / step) * step
  return min > 0 ? min : undefined
}
