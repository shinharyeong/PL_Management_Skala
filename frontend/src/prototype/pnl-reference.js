/** 보고서 시작 화면 '손익 참고자료'의 순수 계산: 기간·비교 대상 결정, 월별 확정 값 합산, 차액·차이율, 규칙 문장.
 * 금액은 원 단위 십진 문자열로만 다루고(부동소수점 금지), 차액·차이율 규칙은 백엔드 Amounts와 같다.
 * - 차액 = 기준값 − 비교값
 * - 차이율 = 차액 / |비교값| × 100, 소수 첫째 자리 HALF_UP. 비교값이 0이거나 없으면 null('—')
 * 서버 호출·AI 호출은 하지 않는다. */
import { sum, subtract } from './exact-money.js'

export const METRICS = [['REVENUE', '매출'], ['COST', '영업비용'], ['OP', '영업이익']]
export const GRAINS = [['MONTH', '월간'], ['QUARTER', '분기'], ['YEAR', '연간']]
const PERIOD_COUNT = { MONTH: 12, QUARTER: 4, YEAR: 1 }

/** 기간 단위별 빠른 비교와 직접 선택·버전 비교. code: PLAN · PREVIOUS · LAST_YEAR · CUSTOM · MASTER */
export function comparisonOptions(grain) {
  const quick = {
    MONTH: [['PLAN', '같은 기간 계획'], ['PREVIOUS', '전월 실적'], ['LAST_YEAR', '전년 동월 실적']],
    QUARTER: [['PLAN', '같은 기간 계획'], ['PREVIOUS', '전분기 실적'], ['LAST_YEAR', '전년 동분기 실적']],
    YEAR: [['PLAN', '같은 연도 계획'], ['LAST_YEAR', '전년 실적']],
  }[grain]
  return [...quick, ['CUSTOM', '직접 선택'], ['MASTER', '마스터 버전 비교']].map(([code, label]) => ({ code, label }))
}

/** 마스터 버전 비교는 그 단위의 실적 확정본(master)이 모델에 있을 때만 가능하다. 지금 모델의 실적 master는 월간뿐이다
 * (분기·연간 실적은 월별 확정본을 합산한 값이고, 연간 계획 master는 실적이 아니다). */
export const masterComparable = grain => grain === 'MONTH'

export function periodCount(grain) { return PERIOD_COUNT[grain] }

/** 기간에 속한 월(1~12) 목록 */
export function periodMonths(grain, period) {
  if (grain === 'MONTH') return [period]
  if (grain === 'QUARTER') return [period * 3 - 2, period * 3 - 1, period * 3]
  return Array.from({ length: 12 }, (_, i) => i + 1)
}

export function periodLabel(grain, year, period) {
  return grain === 'YEAR' ? `${year}년` : grain === 'QUARTER' ? `${year}년 ${period}분기` : `${year}년 ${period}월`
}

/** 빠른 비교·직접 선택을 비교 기간과 데이터 종류로 바꾼다. 기준과 비교는 항상 같은 기간 단위다.
 * Args: code 비교 방식, base {grain, year, period}, custom 직접 선택 {year, period, kind}.
 * Returns: {year, period, kind: 'ACTUAL'|'PLAN'} 또는 버전 비교면 null. */
export function resolveTarget(code, base, custom = {}) {
  const { grain, year, period } = base
  if (code === 'PLAN') return { year, period, kind: 'PLAN' }
  if (code === 'LAST_YEAR') return { year: year - 1, period, kind: 'ACTUAL' }
  if (code === 'PREVIOUS') return period > 1 ? { year, period: period - 1, kind: 'ACTUAL' } : { year: year - 1, period: PERIOD_COUNT[grain], kind: 'ACTUAL' }
  if (code === 'CUSTOM') return { year: Number(custom.year), period: grain === 'YEAR' ? 1 : Number(custom.period), kind: custom.kind === 'PLAN' ? 'PLAN' : 'ACTUAL' }
  return null
}

export function sideLabel(grain, year, period, kind, masterLabel) {
  const name = periodLabel(grain, year, period)
  if (masterLabel) return `${name} ${masterLabel} 실적`
  return `${name} 확정 ${kind === 'PLAN' ? '계획' : '실적'}`
}

/** 홈 전사 손익(HOME-03) 응답 → 월 값. 계획 = 실적 − 계획 대비 차액(같은 응답의 원 단위 값으로 정확히 되돌린다). */
export function monthFromCompany(response) {
  const values = {}
  for (const [key] of METRICS) {
    const kpi = (response?.kpis || []).find(item => item.key === key)
    const actual = kpi?.actual ?? null
    values[key] = { actual, plan: actual != null && kpi?.vsPlanAmount != null ? subtract(actual, kpi.vsPlanAmount) : null }
  }
  return { status: response?.dataStatus || 'NONE', values }
}

/** 사업부 손익 응답 → 월 값. 그 달 출처에 조직이 없으면 자료 없음으로 본다. */
export function monthFromDivision(response) {
  const values = {}
  for (const [key] of METRICS) {
    const value = (response?.values || []).find(item => item.key === key)
    values[key] = { actual: value?.actual ?? null, plan: value?.plan ?? null }
  }
  return { status: response?.included ? response.dataStatus || 'NONE' : 'NONE', values }
}

/** 월별 값을 합산한다. 확정(CONFIRMED)이고 세 지표 값이 모두 있는 달만 쓴다. 한 달이라도 빠지면 합산하지 않는다(0으로 채우지 않음).
 * Args: months [{month, data: {status, values}}], kind 'ACTUAL'|'PLAN'.
 * Returns: {values} 또는 {missing: [월], none: 모두 비었는지}. */
export function aggregate(months, kind) {
  const field = kind === 'PLAN' ? 'plan' : 'actual'
  const missing = months.filter(({ data }) => data?.status !== 'CONFIRMED' || METRICS.some(([key]) => data.values?.[key]?.[field] == null)).map(m => m.month)
  if (missing.length) return { missing, none: missing.length === months.length }
  const values = {}
  for (const [key] of METRICS) values[key] = sum(months.map(({ data }) => data.values[key][field]))
  return { values }
}

/** (기준 − 비교) / |비교| × 100, 소수 첫째 자리 HALF_UP. 비교값이 없거나 0이면 null */
export function changeRate(current, base) {
  const diff = subtract(current, base)
  const d = parse(diff), b = parse(base)
  if (!d || !b || b.n === 0n) return null
  const scale = Math.max(d.s, b.s)
  const num = d.n * 10n ** BigInt(scale - d.s) * 1000n
  const den = (b.n < 0n ? -b.n : b.n) * 10n ** BigInt(scale - b.s)
  const negative = num < 0n
  const abs = negative ? -num : num
  let q = abs / den
  if ((abs % den) * 2n >= den) q += 1n
  const whole = q / 10n, tenth = q % 10n
  return (negative && q !== 0n ? '-' : '') + whole + '.' + tenth
}

function parse(value) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? ''))
  return m ? { n: BigInt(m[2] + (m[3] || '')) * (m[1] ? -1n : 1n), s: (m[3] || '').length } : null
}

export function signOf(value) {
  const p = parse(value)
  return !p ? 0 : p.n > 0n ? 1 : p.n < 0n ? -1 : 0
}

/** 표 행: 기준값·비교값·차액·차이율 */
export function compareRows(base, target) {
  return METRICS.map(([key, name]) => {
    const current = base?.[key] ?? null, compared = target?.[key] ?? null
    return { key, name, current, compared, diff: subtract(current, compared), rate: changeRate(current, compared) }
  })
}

/** 표의 숫자만으로 만드는 '주요 변동' 문장. 원인·소명은 추론하지 않는다.
 * Args: rows compareRows 결과, money 금액 표시 함수(억원), targetLabel 비교 열 이름. Returns: 문장 배열. */
export function describeChanges(rows, money, targetLabel) {
  const by = Object.fromEntries(rows.map(row => [row.key, row]))
  if (METRICS.some(([key]) => by[key]?.diff == null)) return []
  const move = row => {
    const s = signOf(row.diff)
    if (s === 0) return `${row.name}은 변동이 없습니다`
    const amount = money(String(row.diff).replace(/^-/, ''))
    // 차이율 부호는 차이율 값 자체를 따른다(반올림해 0.0이면 부호 없음: 표와 같은 표기)
    return `${row.name}은 ${amount}억원 ${s > 0 ? '늘었습니다' : '줄었습니다'}${row.rate == null ? '' : `(${signOf(row.rate) > 0 ? '+' : ''}${row.rate}%)`}`
  }
  const lines = [`${targetLabel}과 비교하면 ${move(by.OP)}.`, `${move(by.REVENUE)}. ${move(by.COST)}.`]
  const revenue = signOf(by.REVENUE.diff), cost = signOf(by.COST.diff), op = signOf(by.OP.diff)
  const opText = op > 0 ? '영업이익이 늘었습니다' : '영업이익이 줄었습니다'
  if (op !== 0) {
    if (revenue > 0 && cost > 0) lines.push(op > 0 ? '매출 증가액이 영업비용 증가액보다 커서 영업이익이 늘었습니다.' : '영업비용 증가액이 매출 증가액보다 커서 영업이익이 줄었습니다.')
    else if (revenue < 0 && cost < 0) lines.push(op > 0 ? '영업비용 감소액이 매출 감소액보다 커서 영업이익이 늘었습니다.' : '매출 감소액이 영업비용 감소액보다 커서 영업이익이 줄었습니다.')
    else if (revenue > 0 && cost < 0) lines.push('매출은 늘고 영업비용은 줄어 영업이익이 늘었습니다.')
    else if (revenue < 0 && cost > 0) lines.push('매출은 줄고 영업비용은 늘어 영업이익이 줄었습니다.')
    else if (revenue === 0 && cost !== 0) lines.push(`매출 변동 없이 영업비용이 ${cost > 0 ? '늘어' : '줄어'} ${opText}.`)
    else if (cost === 0 && revenue !== 0) lines.push(`영업비용 변동 없이 매출이 ${revenue > 0 ? '늘어' : '줄어'} ${opText}.`)
  }
  return lines
}
