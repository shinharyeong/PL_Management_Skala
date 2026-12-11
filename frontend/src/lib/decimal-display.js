/** 서버 십진 문자열을 부호·숫자열·소수 자릿수로 읽는다.
 * Args: value 십진 문자열/null. Returns: 숫자 구성 또는 null. Raises: 없음. Side Effects: 없음.
 * @param {string | null | undefined} value
 * @returns {{negative: boolean, digits: string, scale: number} | null}
 */
function parts(value) {
  if (value === null || value === undefined) return null
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value))
  return match ? { negative: match[1] === '-', digits: match[2] + (match[3] || ''), scale: (match[3] || '').length } : null
}

/** 원 단위 금액을 정밀도 손실 없이 화면의 원·천원·백만원·억원으로 표시한다.
 * Args: value 서버 금액, unit KRW/THOUSAND/MILLION/HUNDRED_MILLION. Returns: 구분자 포함 표시 문자열; 없으면 —.
 * Raises: 없음. Side Effects: 없음; 문자열 소수점 이동만 하며 반올림·Number 변환을 하지 않는다.
 * @param {string | null | undefined} value
 * @param {'KRW' | 'THOUSAND' | 'MILLION' | 'HUNDRED_MILLION'} unit
 * @returns {string}
 */
export function formatMoney(value, unit = 'KRW') {
  const parsed = parts(value)
  if (!parsed) return '—'
  const scale = parsed.scale + ({ KRW: 0, THOUSAND: 3, MILLION: 6, HUNDRED_MILLION: 8 }[unit] || 0)
  const digits = parsed.digits.padStart(scale + 1, '0')
  const integer = (scale ? digits.slice(0, -scale) : digits).replace(/^0+(?=\d)/, '')
  const fraction = scale ? digits.slice(-scale).replace(/0+$/, '') : ''
  const negative = parsed.negative && /[1-9]/.test(digits) ? '-' : ''
  return negative + integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? `.${fraction}` : '')
}

/** 보고서 본문용 금액만 지정 자릿수로 반올림해 표시한다.
 * Args: value 원 단위 정밀 문자열, unit 표시 단위, fractionDigits 소수 자릿수(0~6).
 * Returns: 구분자·고정 소수 자릿수 표시 문자열; 결측·잘못된 설정이면 —.
 * Raises: 없음. Side Effects: 없음; 원값은 변경하지 않으며 절댓값의 중간값은 0에서 멀어지는 방향으로 반올림한다.
 */
export function formatRoundedMoney(value, unit = 'HUNDRED_MILLION', fractionDigits = 2) {
  const parsed = parts(value), unitScale = { KRW: 0, THOUSAND: 3, MILLION: 6, HUNDRED_MILLION: 8 }[unit]
  if (!parsed || unitScale == null || !Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > 6) return '—'
  const shift = parsed.scale + unitScale - fractionDigits, absolute = BigInt(parsed.digits)
  const divisor = shift > 0 ? 10n ** BigInt(shift) : 1n
  const rounded = shift > 0 ? (absolute + divisor / 2n) / divisor : absolute * 10n ** BigInt(-shift)
  const digits = rounded.toString().padStart(fractionDigits + 1, '0')
  const signed = `${parsed.negative && rounded !== 0n ? '-' : ''}${fractionDigits ? `${digits.slice(0, -fractionDigits)}.${digits.slice(-fractionDigits)}` : digits}`
  const formatted = formatMoney(signed, 'KRW'), [integer, fraction = ''] = formatted.split('.')
  return fractionDigits ? `${integer}.${fraction.padEnd(fractionDigits, '0')}` : formatted
}
