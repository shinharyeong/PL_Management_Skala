/** 제출본 엑셀 보기에서 바뀐 셀과 소명 사유를 잇는 순수 계산. DOM·네트워크를 쓰지 않는다. */

/** '매출_세부!AB7' 같은 원천 셀 주소를 시트와 셀로 나눈다.
 * Args: source 원천 셀 주소. Returns: { sheet, cell } 또는 형식이 다르면 null.
 */
export function splitSource(source) {
  const text = String(source || '')
  const at = text.lastIndexOf('!')
  if (at <= 0) return null
  const sheet = text.slice(0, at).replace(/^'(.*)'$/, '$1')
  const cell = text.slice(at + 1).replace(/\$/g, '').toUpperCase()
  return /^[A-Z]{1,3}[1-9]\d*$/.test(cell) ? { sheet, cell } : null
}

const key = (name, month, scenario) => `${name}|${month}|${scenario}`

/** 변경 이력(change-history)에서 항목·월·구분별 최신 소명 사유를 찾는 표를 만든다.
 * 같은 항목이 여러 날짜에 있으면 가장 늦은 날짜의 사유를 쓴다.
 * Args: history change-history 응답. Returns: Map(키 → { reason, state, changedAt }).
 */
export function reasonIndex(history) {
  const out = new Map()
  const dates = [...(history?.dates || [])].sort((a, b) => String(a.changedAt).localeCompare(String(b.changedAt)))
  for (const date of dates) {
    for (const item of date.items || []) {
      if (!item?.explanation) continue
      out.set(key(item.name, item.month, item.scenario), { reason: item.explanation, state: date.state, changedAt: date.changedAt })
    }
  }
  return out
}

/** 조직 검토 목록(review-items view=ORG)과 변경 이력을 합쳐 칸별 변경 정보를 만든다.
 * 소명은 답안지 항목 × 월 × 구분 단위로 붙으므로, 서버가 답안지 칸(answerCell)을 주면 그 칸이 주인공(kind: 'answer')이 되어
 * 항목 값 변경과 사유를 갖고, 세부 시트의 원천 칸은 근거(kind: 'source')로 그 칸의 값 변경과 연결된 답안지 칸만 갖는다.
 * 답안지 칸이 없는 이전 제출본은 원천 칸에 사유를 붙인다(kind: 'answer').
 * 항목 상세(details: reviewItemId → /review-items/{id})가 있으면 원천 칸마다 그 칸의 값을 쓰고, 사유는 최신 회신을 먼저 쓴다.
 * acceptedOnly가 true면 최신 소명이 수락된 항목만 담는다(검토 필요·회신 대기 항목은 뺀다).
 * Returns: Map('시트!셀' → { kind, sheet, cell, reviewItemId, name, month, scenario, baseline, current, rate, answerState, reason, reasonState, answerCell, sources, total }).
 */
export function buildChangeMap(review, history, details = new Map(), { acceptedOnly = false } = {}) {
  const reasons = reasonIndex(history)
  const out = new Map()
  for (const group of review?.groups || []) {
    for (const slot of group.months || []) {
      for (const item of slot.items || []) {
        const found = reasons.get(key(item.name, slot.month, slot.scenario))
        const detail = details.get(String(item.reviewItemId))
        // 아카이브는 Gap 검토에서 '승인됨'까지 간 칸만 보여 준다: 최신 소명이 수락(ACCEPTED)된 항목만 남긴다.
        if (acceptedOnly && !isAccepted(detail, item)) continue
        const answer = detail?.explanations?.at(-1)?.answer
        const common = {
          reviewItemId: item.reviewItemId == null ? null : String(item.reviewItemId), name: item.name, month: slot.month, scenario: slot.scenario, answerState: acceptedOnly ? 'ACCEPTED' : item.answerState || null,
          reason: answer || found?.reason || '', reasonState: answer ? 'REPLY' : found?.state || null,
        }
        const itemValues = { baseline: item.baseline ?? item.previous ?? null, current: item.current ?? null, rate: item.rate ?? null }
        const rows = Array.isArray(detail?.rows) && detail.rows.length ? detail.rows
          : [{ sourceCell: item.sourceCell, baseline: item.baseline ?? item.previous, current: item.current, rate: item.rate }]
        const sources = rows.map(row => splitSource(row.sourceCell)).filter(Boolean)
        const answerPlace = splitSource(item.answerCell)
        if (answerPlace) {
          out.set(`${answerPlace.sheet}!${answerPlace.cell}`, { kind: 'answer', ...answerPlace, ...common, ...itemValues,
            answerCell: null, sources: sources.map(s => `${s.sheet}!${s.cell}`), total: null })
        }
        const total = !answerPlace && rows.length > 1 ? itemValues : null
        for (const row of rows) {
          const place = splitSource(row.sourceCell)
          if (!place || out.get(`${place.sheet}!${place.cell}`)?.kind === 'answer') continue
          out.set(`${place.sheet}!${place.cell}`, { kind: answerPlace ? 'source' : 'answer', ...place, ...common,
            baseline: row.baseline ?? row.previous ?? null, current: row.current ?? null, rate: row.rate ?? null,
            answerCell: answerPlace ? `${answerPlace.sheet}!${answerPlace.cell}` : null, sources: [], total })
        }
      }
    }
  }
  return out
}

/** 제출본 승인 때 '승인됨'으로 반영된 항목인지. 서버가 기록한 reflected(승인 순간 소명 수락·항목 승인)를 먼저 쓰고,
 * 그 값이 없는 옛 응답만 항목 상세의 최신 소명이 수락(ACCEPTED)됐는지로 판단한다. */
export function isAccepted(detail, item = null) {
  if (typeof item?.reflected === 'boolean') return item.reflected
  return detail?.explanations?.at(-1)?.verdict === 'ACCEPTED'
}

/** 시트별 칸 개수: 소명이 붙는 칸(answer)과 근거 칸(source)을 나눠 센다. Returns: { 시트명: { answer, source } }. */
export function changeCounts(changes) {
  const out = {}
  for (const change of changes.values()) {
    out[change.sheet] ||= { answer: 0, source: 0 }
    out[change.sheet][change.kind === 'source' ? 'source' : 'answer']++
  }
  return out
}

const UNIT_DIGITS = { 원: 0, 천원: 3, 백만원: 6, 억원: 8 }

/** 엑셀 제목 글자('▣ 매출 (천원, IFRS후)')에서 금액 단위를 찾는다. 못 찾으면 양식 기본값 '천원'.
 * Args: texts 시트 앞부분 글자 목록. Returns: '원' | '천원' | '백만원' | '억원'.
 */
export function detectUnit(texts = []) {
  for (const text of texts) {
    const match = String(text || '').match(/억원|백만원|천원|(?<![가-힣])원(?![가-힣])/)
    if (match) return match[0]
  }
  return '천원'
}

/** 서버 원 단위 값과 엑셀 칸에 보이는 숫자를 견줘 그 칸의 단위를 찾는다.
 * 양식은 시트마다 단위가 다르다(답안지는 세부 합계 × 0.00001 = 억원, 세부 시트는 천원). 맞는 단위가 없으면 null.
 * Args: won 서버 금액 문자열(원), shown 엑셀 칸의 숫자 값. Returns: '원' | '천원' | '백만원' | '억원' | null.
 */
export function matchUnit(won, shown) {
  const value = Number(won), cell = Number(shown)
  if (!Number.isFinite(value) || !Number.isFinite(cell) || value === 0 || cell === 0) return null
  for (const [unit, digits] of Object.entries(UNIT_DIGITS)) {
    const scaled = value / 10 ** digits
    if (Math.abs(scaled - cell) <= Math.max(Math.abs(cell) * 1e-6, 1e-9)) return unit
  }
  return null
}

/** 원 단위 금액 문자열을 엑셀과 같은 단위(기본 원)로 바꿔 천 단위 구분 기호로 표시한다. 값이 없으면 '—'.
 * 소수점만 옮기므로 정밀 값은 잃지 않는다. 예: wonText('2264692000', '천원') → '2,264,692천원'.
 */
export function wonText(value, unit = '원') {
  if (value === null || value === undefined || value === '') return '—'
  const text = String(value)
  const negative = text.startsWith('-')
  let [whole, fraction = ''] = text.replace(/^[+-]/, '').split('.')
  const shift = UNIT_DIGITS[unit] ?? 0
  if (shift) {
    const padded = whole.padStart(shift + 1, '0')
    fraction = padded.slice(-shift) + fraction
    whole = padded.slice(0, -shift).replace(/^0+(?=\d)/, '')
  }
  fraction = fraction.replace(/0+$/, '')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const zero = whole === '0' && !fraction
  return `${negative && !zero ? '-' : ''}${grouped}${fraction ? '.' + fraction : ''}${UNIT_DIGITS[unit] === undefined ? '원' : unit}`
}

const SCENARIOS = { ACTUAL: '실적', PLAN: '계획', ESTIMATE: '추정' }
const ANSWERS = { WRITTEN: '작성 완료', UNANSWERED: '미작성', INHERITED: '이전 소명 유지', ACCEPTED: '소명 승인', PENDING: '검토 중' }

/** 마우스를 올렸을 때 보여 줄 줄 목록. Args: change 칸 변경 정보, unit 엑셀 금액 단위(칸 숫자와 같게 보여 준다). Returns: [{ label, text }]. */
export function tooltipLines(change, unit = '원') {
  if (!change) return []
  const rate = change.rate === null || change.rate === undefined || change.rate === '' ? '' : ` (${Number(change.rate) > 0 ? '+' : ''}${change.rate}%)`
  const head = { label: '항목', text: `${change.name} · ${change.month}월 ${SCENARIOS[change.scenario] || change.scenario || ''}`.trim() }
  const moved = { label: '변경', text: `${wonText(change.baseline, unit)} → ${wonText(change.current, unit)}${rate}` }
  if (change.kind === 'source') {
    return [head, moved, { label: '소명', text: `이 칸은 ${change.answerCell}의 근거입니다. 사유는 답안지 칸에서 확인하세요.` }]
  }
  return [
    head, moved,
    ...(change.total ? [{ label: '합계', text: `항목 합계 ${wonText(change.total.baseline, unit)} → ${wonText(change.total.current, unit)}` }] : []),
    { label: '사유', text: change.reason || '작성된 소명이 없습니다.' },
    ...(change.answerState ? [{ label: '상태', text: ANSWERS[change.answerState] || change.answerState }] : []),
    ...(change.sources?.length ? [{ label: '근거', text: change.sources.join(', ') }] : []),
  ]
}

/** 엑셀 열 너비(글자 수)를 화면 픽셀로 바꾼다. 너비 정보가 없으면 엑셀 기본(8.43글자). */
export function columnPixels(col) {
  const width = Number(col?.width ?? col?.wch)
  return Math.round((Number.isFinite(width) && width > 0 ? width : 8.43) * 7 + 5)
}

/** 병합 범위를 화면용으로 바꾼다. 숨긴 행·열은 span에서 빼고, 왼쪽 위 칸만 그리며 나머지는 건너뛴다.
 * Args: merges [{ s:{r,c}, e:{r,c} }], shownRows/shownCols 그릴 행·열 번호 배열(0부터).
 * Returns: { spans: Map('r,c' → { rowspan, colspan }), covered: Set('r,c') }.
 */
export function mergeLayout(merges = [], shownRows = [], shownCols = []) {
  const spans = new Map(), covered = new Set()
  for (const m of merges) {
    const rows = shownRows.filter(r => r >= m.s.r && r <= m.e.r), cols = shownCols.filter(c => c >= m.s.c && c <= m.e.c)
    if (!rows.length || !cols.length || (rows.length === 1 && cols.length === 1)) continue
    spans.set(`${rows[0]},${cols[0]}`, { rowspan: rows.length, colspan: cols.length })
    for (const r of rows) for (const c of cols) if (r !== rows[0] || c !== cols[0]) covered.add(`${r},${c}`)
  }
  return { spans, covered }
}

/** 시트 범위를 화면에 그릴 크기로 줄인다. Args: range { s:{r,c}, e:{r,c} }, limits 최대 행·열.
 * Returns: { rows, cols, truncated }. 바뀐 셀이 범위 밖이면 그 셀까지는 넓힌다.
 */
export function visibleSize(range, changes = [], limits = { rows: 400, cols: 80 }) {
  if (!range) return { rows: 0, cols: 0, truncated: false }
  let rows = range.e.r + 1, cols = range.e.c + 1
  const needRow = Math.max(0, ...changes.map(c => c.r + 1)), needCol = Math.max(0, ...changes.map(c => c.c + 1))
  const maxRows = Math.max(limits.rows, needRow), maxCols = Math.max(limits.cols, needCol)
  const truncated = rows > maxRows || cols > maxCols
  return { rows: Math.min(rows, maxRows), cols: Math.min(cols, maxCols), truncated }
}

/** 시트의 기간 열 모양을 찾아 계획 / 실적·추정 열 묶음으로 나눈다. 못 찾으면 null.
 * - 답안지(kind 'answer'): 'YYYY년' 머리글이 3칸 이상인 행과 바로 아래 구분 행(계획·실적·추정)으로 열마다 나눈다.
 *   그 앞 열(A~)은 항목 계층 글자다.
 * - 세부 시트(kind 'detail'): "'26년 계획", '2026년 실적' 같은 묶음 머리글이 2개 이상인 행에서,
 *   머리글 열부터 다음 머리글 앞까지를 한 묶음으로 본다. 그 앞 열(조직명·분류·산출근거 등)은 그대로 둔다.
 * Args: get (r, c) → 셀, range 시트 범위. Returns: { kind, headerRow, firstCol, plan:[열], actual:[열] }.
 */
export function answerLayout(get, range) {
  const last = Math.min(range.e.r, 15)
  const text = (r, c) => String(get(r, c)?.v ?? '').trim()
  for (let r = range.s.r; r <= last; r++) {
    const years = []
    for (let c = range.s.c; c <= range.e.c; c++) if (/^\d{4}년$/.test(text(r, c))) years.push(c)
    if (years.length < 3) continue
    const plan = [], actual = []
    for (let c = years[0]; c <= range.e.c; c++) {
      const scenario = text(r + 1, c)
      if (scenario === '계획') plan.push(c)
      else if (scenario === '실적' || scenario === '추정') actual.push(c)
    }
    return { kind: 'answer', headerRow: r, firstCol: years[0], plan, actual }
  }
  for (let r = range.s.r; r <= last; r++) {
    const heads = []
    for (let c = range.s.c; c <= range.e.c; c++) {
      const match = text(r, c).match(/^'?\d{2,4}년\s*(계획|실적|추정)$/)
      if (match) heads.push({ c, plan: match[1] === '계획' })
    }
    if (heads.length < 2) continue
    const plan = [], actual = []
    heads.forEach((head, i) => {
      const end = i + 1 < heads.length ? heads[i + 1].c - 1 : range.e.c
      for (let c = head.c; c <= end; c++) (head.plan ? plan : actual).push(c)
    })
    return { kind: 'detail', headerRow: r, firstCol: heads[0].c, plan, actual }
  }
  return null
}

/** 답안지 한 행의 항목명: 숫자 칸 앞 열에서 처음 나오는 글자와 그 들여쓰기 깊이(열 번호). 없으면 null. */
export function rowLabel(get, r, firstCol) {
  for (let c = 0; c < firstCol; c++) {
    const cell = get(r, c)
    const text = cell?.t === 's' ? String(cell.v).trim() : ''
    if (text) return { text, depth: c }
  }
  return null
}

/** 소명 원문 표의 행: 변경 이력(change-history)에서 소명이 있는 항목을 서버가 준 순서 그대로 펼친다.
 * 같은 항목의 1회차 소명과 재소명은 각각 한 행이다. 원문은 바꾸지 않는다.
 * 행 키는 날짜 묶음 순번·상태·변경 일자와 묶음 안 번호(no)로 만든다.
 * explanationId는 review_explanation.id(소명 검색과 같은 값, 없으면 null)로 정확한 행 이동에 쓴다.
 * Args: history change-history 응답. Returns: [{ key, changedAt, state, no, name, month, scenario, explanation, explanationId, round }].
 */
export function explanationRows(history) {
  const out = []
  ;(history?.dates || []).forEach((date, index) => {
    for (const item of date?.items || []) {
      if (typeof item?.explanation !== 'string' || !item.explanation.trim()) continue
      out.push({ key: `${index}|${date.state}|${date.changedAt}|${item.no}`, changedAt: date.changedAt, state: date.state,
        no: item.no, name: item.name, month: item.month, scenario: item.scenario, explanation: item.explanation,
        explanationId: item.explanationId == null ? null : String(item.explanationId), round: item.round ?? null })
    }
  })
  return out
}

/** 변경 항목 표시: '제휴상품 · 11월 실적'. */
export function explanationLabel(row) {
  return `${row.name} · ${row.month}월 ${SCENARIOS[row.scenario] || row.scenario || ''}`.trim()
}

const seoulDay = value => {
  const date = new Date(value)
  return value && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date) : null
}

/** 누른 칸(답안지 칸)에 연결된 소명 원문 행의 키. 하나로 특정될 때만 돌려주고, 아니면 null(강조하지 않는다).
 * 이력에는 reviewItemId가 없으므로 같은 항목명·월·구분 후보 중에서 원문이 칸의 최신 소명과 똑같은 행만 남긴다.
 * 항목 상세(detail)가 있으면 그 최신 소명의 회차(1회차 ↔ EXPLAINED, 재소명 ↔ 답한 날짜(KST)의 RE_EXPLAINED 묶음)도 맞아야 한다.
 * Args: rows explanationRows 결과, change 칸 변경 정보(kind 'answer'), detail 그 항목 상세(없으면 null).
 */
export function explanationRowFor(rows, change, detail = null) {
  if (!change || change.kind === 'source') return null
  const latest = [...(detail?.explanations || [])].reverse().find(e => typeof e?.answer === 'string' && e.answer.trim())
  const text = latest ? latest.answer : change.reason
  if (!text) return null
  const hits = rows.filter(row => row.name === change.name && row.month === change.month && row.scenario === change.scenario
    && row.explanation === text
    && (!latest || (latest.round === 1 ? row.state === 'EXPLAINED'
      : row.state === 'RE_EXPLAINED' && seoulDay(row.changedAt) !== null && seoulDay(row.changedAt) === seoulDay(latest.answeredAt))))
  return hits.length === 1 ? hits[0].key : null
}

/** 원문 표를 엑셀에 붙여넣을 글자로: 탭으로 3열, 줄로 행을 나눈다. 원문의 탭·줄바꿈은 빈칸 하나로 바꿔 다음 열·행으로 밀리지 않게 하고,
 * 큰따옴표가 있으면 칸 전체를 따옴표로 감싼다(엑셀 붙여넣기 규칙).
 * Args: rows [[칸 글자]] (첫 줄은 제목행). Returns: { text, html }.
 */
export function explanationClipboard(rows) {
  const flat = value => String(value ?? '').replace(/[\t\r\n]+/g, ' ')
  const tsvCell = value => { const v = flat(value); return v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v }
  const esc = value => flat(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // 엑셀이 날짜·수식으로 바꾸지 않도록 모든 칸을 글자 형식(@)으로 둔다.
  const td = (value, tag) => `<${tag} style="mso-number-format:'\\@'">${esc(value)}</${tag}>`
  return {
    text: rows.map(row => row.map(tsvCell).join('\t')).join('\r\n'),
    html: `<table>${rows.map((row, i) => `<tr>${row.map(v => td(v, i ? 'td' : 'th')).join('')}</tr>`).join('')}</table>`,
  }
}

/** 소명 ID로 원문 표의 행 키를 찾는다. 같은 ID가 하나일 때만 돌려준다(특정할 수 없으면 null).
 * Args: rows explanationRows 결과, explanationId 소명 ID. Returns: 행 키 또는 null. */
export function explanationRowById(rows, explanationId) {
  if (explanationId == null || explanationId === '') return null
  const hits = rows.filter(row => row.explanationId === String(explanationId))
  return hits.length === 1 ? hits[0].key : null
}

/** 소명 ID가 시트의 어느 칸에 연결되는지. 항목 상세(details)의 소명 ID와 칸 변경 정보(reviewItemId)가 실제로 이어질 때만 돌려준다.
 * Args: changes buildChangeMap 결과, details reviewItemId → 항목 상세, explanationId 소명 ID. Returns: {sheet, cell} 또는 null. */
export function explanationCell(changes, details, explanationId) {
  if (explanationId == null || explanationId === '') return null
  for (const change of changes.values()) {
    if (change.kind !== 'answer' || change.reviewItemId == null) continue
    const detail = details.get(String(change.reviewItemId))
    if ((detail?.explanations || []).some(e => e?.id != null && String(e.id) === String(explanationId))) return { sheet: change.sheet, cell: change.cell }
  }
  return null
}
