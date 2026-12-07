/** PDF 구성 확인 화면의 순수 계산: 박스 위치, 노란 표시 이유, 종류 변경, 표·목록 표시용 변환.
 * 데이터 조회·AI 호출 없이 PDF 분석 결과(definition.blocks, definition.extraction.pages)만 쓴다. DOM·네트워크를 만지지 않는다. */

/** 블록마다 안정적인 표시 번호(display_number)를 매긴다. 이미 가진 번호는 절대 바꾸지 않고, 없거나 겹친 블록에만 새 번호를 준다.
 * 2~5단계가 전부 이 번호를 쓴다(이동·종류 변경은 번호를 유지하고, 새로 추가된 블록만 새 번호를 받는다).
 * 예전에 저장된 틀(번호 없음)도 불러오는 순서대로 안전하게 매길 수 있다. definition 을 제자리에서 바꾸고 그대로 반환한다. */
export function numberBlocks(definition) {
  const blocks = definition?.blocks || []
  const used = new Set(blocks.map(b => b.display_number).filter(n => Number.isInteger(n) && n > 0))
  let next = Number(definition?.next_display_number) || 1
  for (const n of used) next = Math.max(next, n + 1)
  const seen = new Set()
  for (const b of blocks) {
    if (!Number.isInteger(b.display_number) || b.display_number < 1 || seen.has(b.display_number)) b.display_number = next++
    seen.add(b.display_number)
  }
  definition.next_display_number = next
  return definition
}

/** 노란 표시(needs_review) 코드의 이름. 업무 담당자가 읽는 말로 쓴다. 설명은 REASON_HELP. */
export const REASON_LABELS = {
  "kind_ambiguous": "제목인지 문장인지 확인",
  "table_alignment": "표 칸 위치 확인",
  "footnote_link": "각주가 붙는 곳 확인",
  "ai_rule_mismatch": "읽은 결과가 서로 달라요",
  "vlm_uncertain": "글씨가 작거나 흐려요",
  "text_mismatch": "글자가 다르게 읽혔을 수 있어요",
  "metric_unknown": "채울 수 없는 항목 이름",
  "scope_unknown": "목록에 없는 조직 이름",
  "date_semantics": "어느 달인지 확인",
  "vlm_missed": "빠진 글자를 찾아 넣었어요",
  "table_shape": "표의 줄·칸 수 확인",
  "box_unresolved": "표시 위치가 어긋날 수 있어요",
  "header_ambiguous": "표 머리 병합 확인",
  "split_invalid": "나뉜 영역 확인",
  "review_unresolved": "영역 묶음 확인",
  "tidy_uncertain": "영역 묶음 확인"
}

export const REASON_HELP = {
  "kind_ambiguous": "제목인지 일반 문장인지 자동으로 정하지 못했어요. 원본을 보고 오른쪽에서 맞는 종류를 골라 주세요.",
  "table_alignment": "표의 칸이 어느 열에 속하는지 분명하지 않아요. 원본과 비교해 보세요. 데이터를 채울 때 열이 어긋날 수 있어요.",
  "footnote_link": "‘※’ 같은 설명이 어느 표나 문장에 붙는지 정하지 못했어요. 값 채우기에는 영향이 없고, 원본과 같게 두고 싶을 때만 확인하세요.",
  "ai_rule_mismatch": "읽는 방법에 따라 결과가 조금 달랐어요. 원본과 맞는 쪽으로 종류나 내용을 확인해 주세요.",
  "vlm_uncertain": "글씨가 작거나 겹쳐 있어 확실하게 읽지 못했어요. 원본과 같은지 확인해 주세요.",
  "text_mismatch": "원본 PDF에 있는 글자와 다르게 읽힌 부분이 있을 수 있어요. 아래에 적힌 글자를 원본에서 찾아 확인해 주세요.",
  "metric_unknown": "이 항목 이름은 시스템의 지표(매출·영업비용·영업이익 등)와 맞지 않아 자동으로 값을 채울 수 없어요. 해당 칸은 ‘데이터 없음’으로 남습니다.",
  "scope_unknown": "이 이름의 조직이 적재된 조직 목록에 없어요. 값을 채울 때는 적재된 조직을 표 순서대로 채우고, 다른 조직을 보려면 데이터 단계에서 범위를 고를 수 있어요.",
  "date_semantics": "‘전월’·‘26.11월’ 같은 날짜 표현이 어느 달을 뜻하는지 정하지 못했어요. 다음 단계에서 기준 월을 확인해 주세요.",
  "header_ambiguous": "표 머리가 여러 줄로 병합되어 있어 열 이름을 정하지 못했어요. 이 열은 값을 추측해 채우지 않고 ‘데이터 없음’으로 남습니다.",
  "box_unresolved": "표시된 영역이 실제 글자 위치와 조금 어긋날 수 있어요. 내용에는 문제가 없고, 원본과 비교할 때만 참고하세요.",
  "tidy_uncertain": "비슷한 내용을 하나로 묶을지 나눌지 애매해서 그대로 두었어요. 원본과 맞는지 확인해 주세요.",
  "split_invalid": "한 줄을 두 영역으로 나누려던 시도가 맞지 않아 그대로 두었어요. 이 줄이 두 영역이어야 하는지 확인해 주세요.",
  "review_unresolved": "자동으로 한 번 더 점검했지만 영역 묶음이 맞는지 확신하지 못했어요. 아래 내용을 보고 원본과 같은지 확인해 주세요.",
  "vlm_missed": "읽기에서 빠졌던 글자를 찾아 넣은 영역이에요. 실제로 필요한 내용인지 확인하고, 필요 없으면 ‘빼기’를 눌러 주세요.",
  "table_shape": "읽은 표와 원본 글자로 만든 표의 줄·칸 수가 달라요. 줄이나 칸이 빠지지 않았는지 확인해 주세요."
}

/** 블록 정리(코드)가 적용한 규칙 이름. */
export const TIDY_LABELS = {
  "tidy:chart": "막대·이름·눈금을 한 차트로 묶음",
  "tidy:cards": "나란한 카드를 카드별로 나눔",
  "tidy:table_header": "표 머리 줄을 표에 포함",
  "tidy:headings": "나란한 제목을 제목별로 나눔",
  "tidy:hierarchy": "소제목과 그 아래 항목을 한 목록으로 묶음",
  "tidy:footnote": "쪽 아래 각주를 따로 뗌",
  "tidy:labels": "표·차트 옆 작은 이름을 함께 묶음"
}

export const KIND_LABELS = { title: '제목', paragraph: '문장', text: '문장', footnote: '각주', table: '표', list: '목록', chart: '차트', numbercard: '숫자 카드', metric_table: '손익 표' }
export const TEXT_KINDS = ['title', 'paragraph', 'footnote']
const TEXT_LIKE = ['title', 'paragraph', 'text', 'footnote']

/** 블록 종류의 화면 이름. 모르는 종류는 코드 그대로. */
export function kindLabel(kind) { return KIND_LABELS[kind] || String(kind || '') }

/** 쪽 번호 → 쪽 크기(pt). AI 가 definition.extraction.pages 로 보내며, 없으면(예전 작업) 빈 객체.
 * Args: definition 분석 결과 틀. Returns: { [no]: {width, height} }. */
export function pageSizes(definition) {
  const out = {}
  for (const page of definition?.extraction?.pages || []) {
    const no = Number(page?.no), width = Number(page?.width), height = Number(page?.height)
    if (Number.isInteger(no) && no > 0 && width > 0 && height > 0) out[no] = { width, height }
  }
  return out
}

/** 블록 박스를 쪽 그림 위에 올릴 CSS 위치(퍼센트). bbox 는 쪽 크기(pt) 기준 [x0, y0, x1, y1].
 * Returns: { left, top, width, height } 또는 위치를 알 수 없으면 null(박스를 그리지 않는다). */
export function boxStyle(block, sizes) {
  const size = sizes?.[Number(block?.page)]
  const b = block?.bbox
  if (!size || !Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return null
  const [x0, y0, x1, y1] = b
  if (x1 <= x0 || y1 <= y0) return null
  const pct = (v, total) => Math.max(0, Math.min(100, (v / total) * 100))
  const left = pct(x0, size.width), top = pct(y0, size.height)
  return { left: `${left.toFixed(3)}%`, top: `${top.toFixed(3)}%`, width: `${(pct(x1, size.width) - left).toFixed(3)}%`, height: `${(pct(y1, size.height) - top).toFixed(3)}%` }
}

/** 노란 표시를 화면용으로: [{code, label, reason, help}]. 모르는 코드는 코드 이름 그대로. */
export function reviewReasons(block) {
  return (Array.isArray(block?.needs_review) ? block.needs_review : []).map(flag => ({
    code: String(flag?.code || ''), label: REASON_LABELS[flag?.code] || String(flag?.code || '확인 필요'), reason: String(flag?.reason || ''), help: REASON_HELP[flag?.code] || '',
  }))
}

/** 코드 정리 적용 내역: ['나란한 카드를 카드별로 쪼갬', ...] */
export function tidyNotes(block) {
  return (Array.isArray(block?.tidy) ? block.tidy : []).map(key => TIDY_LABELS[key] || String(key))
}

/** 이 블록을 바꿀 수 있는 종류. 글자 종류끼리는 자유롭게, 표·목록·차트·숫자 카드는 글자 종류로만(없는 표 내용을 만들 수 없다). */
export function kindChoices(block) {
  const keep = [block?.kind].filter(Boolean)
  return [...new Set([...keep, ...TEXT_KINDS])].map(value => ({ value, label: kindLabel(value) }))
}

/** 표·목록·차트·숫자 카드를 한 덩어리 글자로(종류를 문장으로 바꿀 때 쓴다). */
export function blockPlainText(block) {
  if (TEXT_LIKE.includes(block?.kind)) return String(block.text || '')
  if (block?.kind === 'table') return (block.table?.rows || []).map(row => row.map(cellText).filter(Boolean).join(' ')).filter(Boolean).join(' ')
  if (block?.kind === 'list') return listRows(block.items).map(row => row.text).join(' ')
  if (block?.kind === 'chart') return [block.title, ...(block.categories || []), ...(block.series || [])].filter(Boolean).join(' ')
  if (block?.kind === 'numbercard') return (block.cards || []).map(card => card.label).filter(Boolean).join(' ')
  return String(block?.title || '')
}

/** 종류를 바꾼다(제자리 수정). 허용되지 않는 변경이면 false. 글자 종류로 바꿀 때 본문이 비어 있으면 내용에서 만든다. */
export function changeKind(block, kind) {
  if (!block || block.kind === kind) return false
  if (!TEXT_KINDS.includes(kind)) return false
  if (!TEXT_LIKE.includes(block.kind)) block.text = blockPlainText(block)
  else block.text = String(block.text || '')
  if (kind === 'title' && !block.level) block.level = 2
  if (kind === 'footnote' && !block.marker) block.marker = '※'
  block.kind = kind
  return true
}

function cellText(cell) { return cell?.type === 'text' ? String(cell.text || '') : '' }
const shown = text => text.replace(/\{수치\}/g, '▒')                       // AI 가 숫자를 가린 자리({수치})는 표에서 ▒ 로 보여 준다

/** 표를 화면용으로: { head: [[{text, colspan, rowspan}]], body: [[text]], numberCells }. 병합 머리(header_cells)를 그대로 쓰고, 없으면 첫 header_rows 줄. 숫자 칸은 '▒'. */
export function tableView(block) {
  const table = block?.table || {}
  const rows = Array.isArray(table.rows) ? table.rows : []
  const hr = Math.max(0, Math.min(Number(table.header_rows) || 0, rows.length))
  const head = Array.isArray(table.header_cells) && table.header_cells.length
    ? table.header_cells.map(line => line.filter(cell => !cell.hide).map(cell => ({ text: shown(String(cell.text || '')), colspan: cell.colspan || 1, rowspan: cell.rowspan || 1 })))
    : rows.slice(0, hr).map(row => row.map(cell => ({ text: shown(cellText(cell)), colspan: 1, rowspan: 1 })))
  const body = rows.slice(hr).map(row => row.map(cell => (cell?.type === 'number' ? '▒' : shown(cellText(cell)))))
  return { head, body, numberCells: Number(table.number_cells) || 0 }
}

/** 계층 목록을 줄로 펼친다: [{depth, marker, text}] */
export function listRows(items, depth = 0) {
  const out = []
  for (const item of Array.isArray(items) ? items : []) {
    out.push({ depth, marker: String(item?.marker || ''), text: String(item?.text || '') })
    out.push(...listRows(item?.children, depth + 1))
  }
  return out
}

/** 확인 필요 표시가 있는 블록 수 */
export function reviewCount(blocks) {
  return (Array.isArray(blocks) ? blocks : []).filter(block => block?.needs_review?.length).length
}
