/** 보고서 만들기 화면(시안 구성)의 순수 계산: 금액 표시, 기준 월 상태, 블록 번호·제목, 값 강조, 순서 바꾸기, 서식·배치.
 * DOM·네트워크를 만지지 않는다. 서버 값(숫자)을 새로 만들지 않고 표시 형식만 바꾼다. */

export const STEP_LABELS = ['시작', '구성 확인', '데이터', '소명 분류', '생성 및 편집']
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'

/** 블록 번호 표시: 1~20은 ①~⑳, 그 이상은 숫자. */
export function circled(n) { return n >= 1 && n <= 20 ? CIRCLED[n - 1] : String(n) }

/** 원 단위 값(문자열·숫자)을 억원 한 자리로 표시한다. sign=true 면 +/−를 붙인다. 값이 없으면 '—'. 표시 전용(원 단위 정밀 값은 서버 문자열을 그대로 쓴다). */
export function eok(won, { sign = false, unit = '억원' } = {}) {
  if (won === null || won === undefined || won === '') return '—'
  const n = Number(won)
  if (!Number.isFinite(n)) return '—'
  let u = UNIT_SIZE[unit] ? unit : '억원'
  let r = roundTo(Math.abs(n) / UNIT_SIZE[u].div, UNIT_SIZE[u].digits)
  if (r === 0 && n !== 0 && u !== '원' && u !== '천원' && u !== '만원') { u = '만원'; r = roundTo(Math.abs(n) / UNIT_SIZE[u].div, 0) }   // 고른 단위로 0이 되는 작은 금액은 만원으로 보여 준다
  const body = r.toLocaleString('en-US', { minimumFractionDigits: UNIT_SIZE[u].digits, maximumFractionDigits: UNIT_SIZE[u].digits })
  const suffix = u === '억원' ? '억' : u
  const mark = r === 0 ? '' : n < 0 ? '−' : sign ? '+' : ''
  return `${mark}${body}${suffix}`
}
const UNIT_SIZE = { 원: { div: 1, digits: 0 }, 천원: { div: 1e3, digits: 0 }, 만원: { div: 1e4, digits: 0 }, 백만원: { div: 1e6, digits: 0 }, 억원: { div: 1e8, digits: 1 }, 조원: { div: 1e12, digits: 2 } }
const roundTo = (value, digits) => { const k = 10 ** digits; return Math.round(value * k) / k }

/** 기준 월 칸의 표시: { cls: 'none'|'def'|'prov'|'', label }. state 는 NONE·CONFIRMED·PROVISIONAL. */
export function monthCell(month) {
  const state = month?.state
  if (state === 'CONFIRMED') return { cls: 'def', label: '확정' }
  if (state === 'PROVISIONAL') return { cls: 'prov', label: '잠정' }
  return { cls: 'none', label: '데이터 없음' }
}

/** 블록의 기간 설명. period 가 없으면 기준 월을 따른다. */
export function periodText(block) {
  const p = block?.period
  if (!p || p.rule === 'base') return '기준 월 따름'
  if (p.rule === 'base_offset') { const o = Number(p.offset) || 0; return o === 0 ? '기준 월 따름' : `기준 월 ${o > 0 ? '+' : '−'}${Math.abs(o)}개월` }
  return String(p.rule || '기준 월 따름')
}

/** 블록이 글자만 있는 종류인가(제목·문장·각주). */
export function isTextual(block) { return ['title', 'paragraph', 'text', 'footnote'].includes(block?.kind) }

/** 문장 속 값(숫자·단위)과 못 채운 자리([값]·데이터 없음)를 나눈다. 강조 표시용.
 * Returns: [{text, kind: 'val'|'miss'|'plain'}] — 이어 붙이면 원문과 같다. */
export function highlightParts(text) {
  const s = String(text ?? '')
  const re = /(\[값\]|데이터 없음)|([+\-−△▲▼]?\d[\d,]*(?:\.\d+)?\s?(?:억원|백만원|억|%p|%|건|원|p)?)/g
  const out = []
  let last = 0
  for (const m of s.matchAll(re)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), kind: 'plain' })
    out.push({ text: m[0], kind: m[1] ? 'miss' : 'val' })
    last = m.index + m[0].length
  }
  if (last < s.length) out.push({ text: s.slice(last), kind: 'plain' })
  return out
}

/** id 블록을 target 블록 앞(after=false)·뒤(after=true)로 옮긴 새 배열. 대상이 없거나 같으면 그대로. */
export function reorder(blocks, id, targetId, after = false) {
  const list = Array.isArray(blocks) ? blocks.slice() : []
  const from = list.findIndex(b => b.id === id)
  if (from < 0 || id === targetId || !list.some(b => b.id === targetId)) return list
  const [item] = list.splice(from, 1)
  const to = list.findIndex(b => b.id === targetId)
  list.splice(after ? to + 1 : to, 0, item)
  return list
}

/** 블록 너비(%)를 15~100으로 맞춘다. 없으면 100. */
export function layoutWidth(block) {
  const w = Number(block?.layout?.w)
  return Number.isFinite(w) ? Math.max(15, Math.min(100, Math.round(w))) : 100
}

/** 서식 객체를 CSS 로. 알려진 값만 쓰고 범위를 벗어난 값은 버린다. */
export function styleCss(block) {
  const s = block?.style || {}
  const css = {}
  if (s.family === 'serif') css.fontFamily = "'Noto Serif KR', 'Noto Sans KR', serif"
  if (Number.isFinite(s.size) && s.size >= 8 && s.size <= 40) css.fontSize = `${s.size}pt`
  if (typeof s.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.color)) css.color = s.color
  if (s.bold) css.fontWeight = '700'
  if (s.italic) css.fontStyle = 'italic'
  const deco = [s.underline ? 'underline' : '', s.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  if (deco) css.textDecoration = deco
  if (['uppercase', 'lowercase', 'capitalize'].includes(s.case)) css.textTransform = s.case
  if (['left', 'center', 'right', 'justify'].includes(s.align)) css.textAlign = s.align
  if (Number.isFinite(Number(s.lh)) && Number(s.lh) >= 1 && Number(s.lh) <= 3) css.lineHeight = String(Number(s.lh))
  if (Number.isFinite(Number(s.ls)) && Number(s.ls) >= -2 && Number(s.ls) <= 5) css.letterSpacing = `${Number(s.ls)}px`
  return css
}

/** 서식 한 항목을 바꾼 새 style 객체. 값이 비면 그 항목을 지운다. */
export function withStyle(block, patch) {
  const next = { ...(block?.style || {}), ...patch }
  for (const k of Object.keys(next)) if (next[k] === '' || next[k] === null || next[k] === undefined || next[k] === false) delete next[k]
  return next
}

const ORIG_PATTERNS = [
  /'(\d{2})\.(\d{1,2})월/,                                  // '26.11월
  /(20\d{2})\s*년\s*(\d{1,2})\s*월/,                          // 2026년 11월
  /(?<![\d.])(20\d{2})[.\-/](\d{1,2})(?![\d.\-/]|월)/,         // 2026.11 · 2026-11
]

/** PDF(자료 틀)의 제목·문장에서 처음 보이는 기준 월 표기를 {year, month}로 읽는다('26.11월 · 2026년 11월 · 2026.11). 없으면 null. 표시 전용(서버가 같은 규칙으로 날짜 표기를 바꾼다). */
export function detectOriginalMonth(blocks) {
  for (const block of blocks || []) {
    const text = String(block?.text ?? block?.title ?? '')
    for (const rx of ORIG_PATTERNS) {
      const m = rx.exec(text)
      if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) { const y = Number(m[1]); return { year: y < 100 ? 2000 + y : y, month: Number(m[2]) } }
    }
  }
  return null
}

/** 기준 월에서 개월 수만큼 옮긴 {year, month}. */
export function shiftMonth(base, offset) {
  const total = base.year * 12 + (base.month - 1) + (Number(offset) || 0)
  return { year: Math.floor(total / 12), month: (total % 12) + 1 }
}

/** 블록이 실제로 읽을 연·월(기준 월을 따르면 기준 월, 이동·고정이면 그 월). 4단계의 소명 선택은 기준 월 소명이라 다른 달을 읽는 블록에는 쓰지 않는다. */
export function blockYearMonth(block, base) {
  const p = block?.period
  if (p?.rule === 'fixed' && Number.isInteger(p.year) && Number.isInteger(p.month)) return { year: p.year, month: p.month }
  if (p?.rule === 'base_offset') return shiftMonth(base, p.offset)
  return { year: Number(base.year), month: Number(base.month) }
}

/** 블록이 실제로 읽을 기간: 기준 월을 따르면 그 월('2026년 10월'), 이동하면 옮긴 월('2026년 8월 · 기준 월 −2개월'). 다른 규칙은 periodText 그대로. */
export function periodWhen(block, base) {
  const p = block?.period
  const at = m => `${m.year}년 ${m.month}월`
  if (!p || p.rule === 'base') return at(base)
  if (p.rule === 'base_offset') { const o = Number(p.offset) || 0; return o === 0 ? at(base) : `${at(shiftMonth(base, o))} · ${periodText(block)}` }
  return periodText(block)
}

export const COMPARE_LABEL = { plan: '계획 대비', mom: '전월 대비', yoy: '전년 동월 대비', qoq: '전분기 대비', previous_estimate: '직전 추정 대비' }

/** 2단계 분류(block.data_spec)가 없는(예전에 저장된) 블록도 안전하게 같은 모양으로 다루는 기본 자료 조건.
 * block.spec 은 표 계산용(rows/cols)의 기존 필드라 이름이 다르다 — 절대 섞어 쓰지 않는다. */
export function specOf(block) { return block?.data_spec || { period: { mode: 'single' }, org: { mode: 'company' } } }

/** 이 블록이 실제로 읽을 기간을 한 줄로: single/compare 는 '기준 월(·비교 기준)', trend 는 '최근 N개월 추이'. */
export function periodLabel(block) {
  const p = specOf(block).period || {}
  if (p.mode === 'trend') return `최근 ${p.trend_months || ''}개월 추이`
  if (p.mode === 'compare' && p.compare_basis) return `기준 월 · ${COMPARE_LABEL[p.compare_basis] || p.compare_basis}`
  if (block?.period?.rule === 'fixed' && block.period.year) return `${block.period.year}년 ${block.period.month}월 · 이 블록만`
  return '기준 월'
}

/** 블록의 조직 범위 모양(company·single·fixed_set·select_n). */
export function orgMode(block) { return specOf(block).org?.mode || 'company' }
/** 조직 선택 자체가 필요한 블록인지(전사 지표는 필요 없다). */
const ORG_LIKE = /^[가-힣A-Za-z]{1,8}\s*\d{1,3}(?:\s*\(.*\))?$|사업부|부문|조직|본부/
export function scopeNeeded(block) {
  if (orgMode(block) !== 'company') return true
  if (block?.kind === 'chart' && (['compare', 'trend'].includes(specOf(block).period?.mode) || stepsLikeChart(block))) return true     // 두 시점 비교·월별 추이·고른 달의 조직별 막대는 조직을 골라 공통 조직끼리 비교할 수 있어야 한다
  // 분석이 조직 제약을 정하지 못한 차트라도 범주가 조직 이름(사업부N·○○사업부)이면 사용자가 조직을 고를 수 있어야 한다.
  const cats = block?.kind === 'chart' && Array.isArray(block.categories) ? block.categories.map(c => String(c ?? '').trim()).filter(Boolean) : []
  if (cats.length >= 2 && cats.filter(c => ORG_LIKE.test(c)).length >= Math.ceil(cats.length * 0.6)) return true
  // 사업부별 원인·Gap 을 늘어놓는 목록(소명 목록)도 그 블록만의 조직 범위를 고를 수 있어야 한다. 고르지 않으면 지금처럼 그 월의 Gap 전체를 쓴다.
  if (['list', 'explist'].includes(block?.kind)) {
    const text = [block.title, ...JSON.stringify(block.items ?? '').split('"text":').slice(1)].join(' ')
    return /사업부\s*\d|사업부|부문|조직|\bF\d{2,}\b|\(F\d+/.test(text)
  }
  return false
}

/** 지금 고른 조직 코드와 기존 단일 조직 카드의 저장값을 같은 형식으로 읽는다.
 * Args: block 보고서 블록. Returns: 선택한 조직 코드 배열. Raises: 없음. Side Effects: 없음. */
export function scopeOf(block) {
  if (block.kind === 'chart') return block.scope || []
  if (Array.isArray(block.scope_orgs)) return block.scope_orgs
  return block.kind === 'numbercard' && block.scope_org ? [block.scope_org] : []
}

/** 조직 코드 하나를 고르거나 뺐을 때의 다음 선택 목록. single 은 새로 고르면 이전 선택을 대체하고, max_count 가 있으면 상한을 넘겨 고를 수 없다. */
export function nextScope(block, code) {
  const spec = specOf(block).org || {}
  const now = scopeOf(block)
  if (now.includes(code)) return now.filter(c => c !== code)
  if (spec.mode === 'single') return [code]
  if (Number.isInteger(spec.max_count) && now.length >= spec.max_count) return now
  return [...now, code]
}

/** 지금 선택이 이 블록의 자료 조건(data_spec.org)을 어기는지, 어기면 왜·어떻게 고치는지 한 줄로 알려 준다(서버 apply_org_spec 과 같은 규칙).
 * 예전 저장 틀에 남아 있던 선택이 나중에 좁아진 조건과 안 맞을 때처럼, 체크박스 조작만으로는 안 생기지만 생길 수 있는 상태를 알려 준다. */
export function orgSpecIssue(block) {
  const spec = specOf(block).org
  if (!spec) return null
  const now = scopeOf(block)
  const name = block.title || block.id || '이 블록'
  if (spec.mode === 'company' && now.length && !(['list', 'explist', 'chart'].includes(block.kind) || scopeNeeded(block))) return `'${name}'은 전사 범위입니다. 조직 선택을 모두 해제해 주세요.`
  if (spec.mode === 'single' && now.length !== 1) return now.length ? `'${name}'은 조직을 1개만 선택할 수 있습니다. ${now.length}개 중 1개만 남겨 주세요.` : `'${name}'은 조직을 1개 선택해 주세요.`
  if (Number.isInteger(spec.min_count) && now.length < spec.min_count) return `'${name}'은 조직을 최소 ${spec.min_count}개 선택해 주세요.`
  if (Number.isInteger(spec.max_count) && now.length > spec.max_count) return `'${name}'은 최대 ${spec.max_count}개까지 선택할 수 있습니다. ${now.length - spec.max_count}개를 빼 주세요.`
  return null
}

const CHART_KO = { bar: '막대', line: '선', donut: '도넛', waterfall: '브리지', other: '그래프' }

export const SCENARIO_KO = { ACTUAL: '실적', PLAN: '계획', ESTIMATE: '추정' }

/** 이 블록이 두 시점을 직접 비교하는 조건을 요구하는지(compare·trend 모드의 차트). */
export function needsCompare(block) {
  return block.kind === 'chart' && (['compare', 'trend'].includes(specOf(block).period?.mode) || stepsLikeChart(block))
}
/** 워터폴의 단계 이름(전년 동월 실적·매출 효과·비용 효과·당월 실적)이 범주로 남은 채 다른 모양으로 바뀐 차트인가. 이런 차트는 단계가 아니라 '고른 달의 조직별'로 그려지므로 블록 자신의 달을 고를 수 있어야 한다. */
export function stepsLikeChart(block) {
  const cats = block?.kind === 'chart' && Array.isArray(block.categories) ? block.categories.map(c => String(c ?? '').trim()).filter(Boolean) : []
  return block?.chart_type !== 'waterfall' && cats.length >= 3 && /실적|계획|전월|전년/.test(cats[0]) && /실적|계획|전월|전년/.test(cats[cats.length - 1])
}

/** 지금 고른 자료 A/B(없으면 null — 아직 원본 글자로 자동 추정 중이라는 뜻). */
export function compareOf(block) {
  const c = block.compare
  return c && c.a && c.b ? c : null
}

/** 비교 기준(원본에서 읽은 YoY·MoM·계획 대비 등)에서 만든 자료 A/B 추천값. A=비교 대상(이전 시점), B=보고서 기준 월. 월별 추이는 기준이 없으면 YoY.
 * 사용자가 아직 고르지 않았을 때 화면이 보여 주는 값이며, 서버가 원문으로 추정하는 기본 비교와 같은 뜻이다(두 칸이 같은 달로 보이지 않게 한다). */
export function defaultCompare(block, base) {
  const p = specOf(block).period || {}
  const basis = p.compare_basis || (p.mode === 'trend' ? 'yoy' : null)
  const y = Number(base?.year), m = Number(base?.month)
  const cur = { year: y, month: m, scenario: 'ACTUAL' }
  const back = n => { const t = y * 12 + (m - 1) - n; return { year: Math.floor(t / 12), month: (t % 12) + 1, scenario: 'ACTUAL' } }
  if (basis === 'yoy') return { a: back(12), b: cur }
  if (basis === 'mom') return { a: back(1), b: cur }
  if (basis === 'qoq') return { a: back(3), b: cur }
  if (basis === 'plan') return { a: { ...cur, scenario: 'PLAN' }, b: cur }
  if (basis === 'previous_estimate') return { a: { ...cur, scenario: 'ESTIMATE' }, b: cur }
  return { a: { ...cur }, b: { ...cur } }
}

/** 화면에 보일 자료 A/B: 사용자가 고른 값이 있으면 그것, 없으면 추천값. */
export function effectiveCompare(block, base) {
  return compareOf(block) || defaultCompare(block, base)
}

/** 자료 A 또는 B의 연·월·시나리오 중 일부를 바꾼 다음 값(고르지 않은 쪽은 지금 화면에 보이는 추천값을 그대로 쓴다). */
export function nextCompare(block, side, patch, base) {
  const now = effectiveCompare(block, base)
  return { ...now, [side]: { ...now[side], ...patch } }
}

/** 블록 바로 위(같은 쪽, 가로로 겹치는)에 놓인 제목 글자. 두 단 배치에서는 읽는 순서상 앞 블록이 아니라 위치가 가까운 제목이 그 블록의 제목이다. 위치를 모르면 읽는 순서상 바로 앞 제목. */
export function titleAbove(block, blocks) {
  const list = blocks || []
  const box = block?.bbox
  if (Array.isArray(box) && box.length === 4) {
    let best = null
    for (const o of list) {
      const ob = o?.bbox
      if (o === block || o?.kind !== 'title' || o.page !== block.page || !o.text || !Array.isArray(ob) || ob.length !== 4) continue
      const overlap = Math.min(box[2], ob[2]) - Math.max(box[0], ob[0])
      if (ob[3] <= box[1] + 4 && overlap > 0.3 * Math.min(box[2] - box[0], ob[2] - ob[0]) && (!best || ob[3] > best.bbox[3])) best = o
    }
    if (best) return String(best.text).replace(/\s+/g, ' ').trim()
  }
  const above = list[list.findIndex(b => b.id === block.id) - 1]
  return above?.kind === 'title' && above.text ? String(above.text).replace(/\s+/g, ' ').trim() : ''
}

const clean = text => String(text ?? '').replace(/\{수치\}?/g, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').replace(/\s+\)/g, ')').trim()

/** 3단계에서 블록을 알아보게 하는 이름. 내부 번호(b9) 대신 블록 자신의 제목·카드 이름, 없으면 위치가 가까운 위쪽 제목, 그것도 없으면 머리글을 쓴다.
 * Args: block 대상, blocks 틀의 전체 블록, kindName 종류 이름. Returns: 문구. */
export function blockLabel(block, blocks, kindName) {
  let name = clean(block.title)
  if (!name && block.kind === 'numbercard') name = (block.cards || []).map(c => c.label).filter(Boolean).join(' · ')
  if (!name) name = titleAbove(block, blocks)
  if (!name && block.kind === 'table') name = (block.table?.rows?.[0] || []).map(c => c.text).filter(Boolean).slice(0, 3).join(' / ')
  if (!name && block.kind === 'list') name = String(block.items?.[0]?.text || '').slice(0, 30)
  name = clean(name)                                                      // 목록·표 첫 글자 등에서 온 이름에도 가려 둔 숫자 자리({수치})가 새지 않게
  const prefix = Number.isInteger(block.display_number) ? `#${block.display_number} ` : ''
  return prefix + (name ? `${kindName} · ${name}` : kindName)
}

/** 블록이 무엇을 채우는지 한 줄(읽은 구조 요약). 표시 전용. */
export function blockSummary(block) {
  if (block.kind === 'numbercard') return (block.cards || []).map(c => clean(`${c.label}${c.delta_label ? ` (${c.delta_label})` : ''}`)).join(' · ') || '숫자 카드'
  if (block.kind === 'table') {
    const rows = block.table?.rows || [], hr = Number(block.table?.header_rows) || 1
    const head = (rows[0] || []).map(c => c.text).filter(Boolean).join(' · ')
    return `${Math.max(0, rows.length - hr)}줄 × ${block.table?.columns || 0}칸${head ? ` · 열: ${head}` : ''}`
  }
  if (block.kind === 'chart') return `${CHART_KO[block.chart_type] || '그래프'} · ${(block.categories || []).length}개 항목${(block.series || []).length ? ` · ${(block.series || []).join('/')}` : ''}`
  if (block.kind === 'list') return `목록 ${(block.items || []).length}개`
  return ''
}

/** 사용자가 고친 '보이는 글'을 저장용 틀(숫자 자리 {수치} 포함)에 반영한다.
 * 보이는 글에서 바뀐 부분(앞뒤 공통부분을 뺀 구간)이 틀 안에 정확히 한 번 있는 글이면 틀의 같은 자리를 고쳐서 숫자·날짜 연결을 유지한다.
 * 숫자 값 자체를 건드렸거나 자리를 하나로 정할 수 없으면 고친 글을 그대로 저장한다(연결 없음, linked=false).
 * Args: template 저장된 틀(block.text), shown 고치기 전에 보이던 글, next 고친 글. Returns: {text, linked}. Raises: 없음. Side Effects: 없음. */
export function applyShownEdit(template, shown, next) {
  const tpl = String(template ?? ''), a = String(shown ?? ''), b = String(next ?? '')
  if (a === b) return { text: tpl, linked: true }
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let q = 0
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  for (let k = 0; k <= 10; k++) {                        // 바뀐 구간 앞뒤로 글자를 조금씩 늘려, 틀에서 한 번만 나오는 조각을 찾는다
    const from = Math.max(0, p - k), toA = Math.min(a.length, a.length - q + k), toB = Math.min(b.length, b.length - q + k)
    const oldPiece = a.slice(from, toA)
    if (!oldPiece || /\d/.test(a.slice(p, a.length - q)) || a.slice(p, a.length - q).includes('[값]')) break      // 숫자·못 채운 자리를 건드린 고침은 연결할 수 없다
    const parts = tpl.split(oldPiece)
    if (parts.length === 2) return { text: parts[0] + b.slice(Math.max(0, p - k), toB) + parts[1], linked: true }
    if (parts.length > 2 || oldPiece.length > 40) continue
  }
  return { text: b, linked: false }
}
