/**
 * 십진 문자열을 부동소수점 연산 없이 부호·정수 계수·소수 자릿수로 읽는다.
 * Args: value(정확한 십진 문자열, bigint 또는 안전한 정수).
 * Returns: 부호·BigInt 계수·소수 자릿수 객체. 지원하지 않는 값은 null.
 * Raises: 없음. Side Effects: 없음. 이미 정밀도를 잃을 수 있는 number 소수는 받지 않는다.
 */
function decimalParts(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (!['string', 'number', 'bigint'].includes(typeof value)) return null;
  const raw = String(value);
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) return null;
  const negative = raw.startsWith('-');
  const [whole, fraction = ''] = (negative ? raw.slice(1) : raw).split('.');
  return { negative, coefficient: BigInt(whole + fraction), decimals: fraction.length };
}

/**
 * 화면 숫자를 정수로 반올림하되 작은 비영 금액과 미확인을 구분한다.
 * Args: value(정확한 십진수), options.unit(단위), options.signed(양수 부호), options.scale(10의 거듭제곱으로 나눌 자릿수).
 * Returns: 단위까지 포함한 표시 문자열. 예: 약 3억 원, 1억 원 미만, 1억 원 미만 감소, 미확인은 —.
 * Raises: 없음. Side Effects: 없음. 원값을 변경하지 않으며 반올림은 절댓값 기준 사사오입이다.
 */
export function formatCompactNumber(value, { unit = '', signed = false, scale = 0 } = {}) {
  const parts = decimalParts(value);
  if (!parts || !Number.isSafeInteger(scale) || scale < 0 || scale > 18 || typeof unit !== 'string') return '—';
  const divisor = 10n ** BigInt(parts.decimals + scale);
  const whole = parts.coefficient / divisor;
  const remainder = parts.coefficient % divisor;
  if (parts.coefficient === 0n) return `0${unit}`;
  if (whole === 0n) {
    if (!unit) return parts.negative ? '−1 초과 0 미만' : '0 초과 1 미만';
    const direction = parts.negative ? ' 감소' : signed ? ' 증가' : '';
    return `1${unit} 미만${direction}`;
  }
  const rounded = whole + (remainder * 2n >= divisor ? 1n : 0n);
  const amount = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = parts.negative ? '−' : signed ? '+' : '';
  return `${remainder ? '약 ' : ''}${sign}${amount}${unit}`;
}

/**
 * 단위가 확인된 구조화 근거의 숫자만 화면용 정수 표시로 바꾼다.
 * Args: fact(서버의 value·unit·display를 가진 구조화 사실).
 * Returns: 표시 문자열. 기간·개수·구형 근거는 기존 display를 그대로 반환한다.
 * Raises: 없음. Side Effects: 없음. fact와 원문·원본 JSON은 변경하지 않는다.
 */
export function displayCompactFact(fact) {
  if (!fact || typeof fact !== 'object') return '—';
  const units = { WON: { unit: '억 원', scale: 8 }, EOK: { unit: '억 원' }, PERCENT: { unit: '%' }, PERCENT_POINT: { unit: '%p' } };
  const options = Object.hasOwn(units, fact.unit) ? units[fact.unit] : null;
  if (options) return formatCompactNumber(fact.value, options);
  return typeof fact.display === 'string' && fact.display ? fact.display : '—';
}

/**
 * JSON 원본 문서를 모델 설명 문장과 구분해 표시용 치환에서 제외한다.
 * Args: text(문자열).
 * Returns: JSON 객체·배열·인용 문자열 문서이면 true.
 * Raises: 없음. Side Effects: 없음. JSON 파싱 실패는 일반 문장으로 취급한다.
 */
function isJsonDocument(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && (typeof parsed === 'object' || typeof parsed === 'string');
  } catch {
    return false;
  }
}

/**
 * 문장 안에서 인용 원문과 코드로 표시된 영역을 보수적으로 보존한다.
 * Args: text(모델 표시 문장).
 * Returns: 치환하지 않을 시작·종료 위치 배열. 종료 위치는 범위에 포함하지 않는다.
 * Raises: 없음. Side Effects: 없음. 닫히지 않은 인용은 문장 끝까지 보존한다.
 */
function protectedTextRanges(text) {
  const pairs = { '"': '"', "'": "'", '“': '”', '‘': '’', '「': '」', '『': '』', '`': '`' };
  const ranges = [];
  let offset = 0;
  while (offset < text.length) {
    const opening = text.startsWith('```', offset) ? '```' : text[offset];
    const closing = opening === '```' ? '```' : pairs[opening];
    if (!closing || (opening === "'" && /[\p{L}\p{N}]/u.test(text[offset - 1] || '') && /[\p{L}\p{N}]/u.test(text[offset + 1] || ''))) {
      offset += 1;
      continue;
    }
    let end = offset + opening.length;
    while (end < text.length) {
      if (text[end] === '\\') {
        end += 2;
        continue;
      }
      if (text.startsWith(closing, end)) {
        end += closing.length;
        break;
      }
      end += 1;
    }
    ranges.push([offset, Math.min(end, text.length)]);
    offset = end;
  }
  return ranges;
}

/**
 * 금액 문자열이 더 긴 숫자·부호·단위·식별자의 일부로 붙어 있는지 확인한다.
 * Args: text(전체 문장), start(일치 시작), end(일치 끝), display(근거의 정확한 표시값).
 * Returns: 원래 근거 문자열을 독립적으로 치환할 수 있으면 true.
 * Raises: 없음. Side Effects: 없음. 숫자를 파싱하거나 새 의미를 추론하지 않는다.
 */
function hasFactBoundaries(text, start, end, display) {
  const before = text[start - 1] || '';
  const after = text[end] || '';
  if (/[\d０-９.,+\-−﹣－A-Za-z_]/u.test(before)) return false;
  if (/[\d０-９A-Za-z_]/u.test(after)) return false;
  if (/\d$/u.test(display) && /[\p{L}\p{N}.,%％+\-−﹣－]/u.test(after)) return false;
  return true;
}

/**
 * 겹치는 표시 문자열은 긴 원문부터 검사하도록 길이를 비교한다.
 * Args: left(첫 근거 표시 문자열), right(둘째 근거 표시 문자열).
 * Returns: 긴 문자열 우선 정렬을 위한 정수.
 * Raises: 없음. Side Effects: 없음.
 */
function longerDisplayFirst(left, right) {
  return right.length - left.length;
}

/**
 * 검증된 모델 문장에 인용된 실제 fact.display만 한 번에 정수 요약 표시로 바꾼다.
 * Args: text(서버가 근거를 검증한 모델 문장), facts(해당 답변의 구조화 사실 배열).
 * Returns: 실제 표시값이 완전히 일치하는 부분만 요약한 문장. 인용문·코드·JSON·미확인 값은 유지한다.
 * Raises: 없음. Side Effects: 없음. 원문·API 값·facts를 변경하지 않는다. 소명 원문·출처 JSON에는 호출하지 않는다.
 */
export function displayFactText(text, facts) {
  if (typeof text !== 'string' || !text || !Array.isArray(facts) || !facts.length || isJsonDocument(text)) return text;
  const replacements = new Map();
  const ambiguous = new Set();
  for (const fact of facts) {
    if (!fact || !['WON', 'EOK', 'PERCENT', 'PERCENT_POINT'].includes(fact.unit) || typeof fact.display !== 'string' || !/\d/u.test(fact.display)) continue;
    const compact = displayCompactFact(fact);
    if (compact === '—') continue;
    if (replacements.has(fact.display) && replacements.get(fact.display) !== compact) ambiguous.add(fact.display);
    replacements.set(fact.display, compact);
  }
  for (const display of ambiguous) replacements.delete(display);
  if (!replacements.size) return text;
  const displays = [...replacements.keys()].sort(longerDisplayFirst);
  const patterns = [];
  for (const display of displays) patterns.push(display.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const expression = new RegExp(patterns.join('|'), 'gu');
  const protectedRanges = protectedTextRanges(text);
  let rangeIndex = 0;
  let copiedThrough = 0;
  let result = '';
  let match;
  while ((match = expression.exec(text)) !== null) {
    const end = match.index + match[0].length;
    while (rangeIndex < protectedRanges.length && protectedRanges[rangeIndex][1] <= match.index) rangeIndex += 1;
    const protectedRange = protectedRanges[rangeIndex];
    const overlapsProtected = protectedRange && protectedRange[0] < end;
    const replacement = !overlapsProtected && hasFactBoundaries(text, match.index, end, match[0]) ? replacements.get(match[0]) : match[0];
    result += text.slice(copiedThrough, match.index) + replacement;
    copiedThrough = end;
  }
  return result + text.slice(copiedThrough);
}
