const UNIT_POWERS = Object.freeze({ won: 0, manwon: 4, eok: 8 });
const SMALL_POWERS = Object.freeze({ 천: 3, 백: 2, 십: 1 });
const NUMBER_PATTERN = '(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]+)?';
const NUMERIC = new RegExp(`^${NUMBER_PATTERN}$`);
const MICRO_WON = 1000000n;
const MAX_MICRO_WON = 1000000000000n * MICRO_WON;
const INPUT_ERROR = '금액은 6,000 또는 6천만원처럼 입력해 주세요.';

/**
 * 입력 단위의 자릿수를 허용 목록에서 읽는다.
 * Args: unit(won·manwon·eok).
 * Returns: 원 단위로 바꿀 십진 자릿수. Raises: Error 미지원 단위.
 * Side Effects: 없음.
 */
function unitPower(unit) {
  if (typeof unit !== 'string' || !Object.hasOwn(UNIT_POWERS, unit)) throw new Error('원·만원·억원 중 금액 단위를 선택해 주세요.');
  return UNIT_POWERS[unit];
}

/**
 * 쉼표가 올바른 양의 십진 계수를 마이크로 원 정수로 변환한다.
 * Args: value(숫자 문자열), power(명시 단위의 십진 자릿수).
 * Returns: 반올림하지 않은 BigInt 마이크로 원. Raises: Error 숫자 형식·원 소수 정밀도 오류.
 * Side Effects: 없음. 금액에 부동소수점 연산을 적용하지 않는다.
 */
function decimalMicroWon(value, power) {
  if (!NUMERIC.test(value)) throw new Error(INPUT_ERROR);
  const [whole, rawFraction = ''] = value.replaceAll(',', '').split('.');
  const fraction = rawFraction.replace(/0+$/, '');
  if (fraction.length > power + 6) throw new Error('금액은 원 단위로 소수 여섯 자리까지 입력할 수 있습니다.');
  return BigInt(whole + fraction) * 10n ** BigInt(power + 6 - fraction.length);
}

/**
 * 억·만 아래의 숫자 또는 천·백·십 조합을 순서대로 해석한다.
 * Args: group(예: 2천 또는 6천5백), power(억·만 등 상위 단위 자릿수).
 * Returns: 그룹의 정확한 BigInt 마이크로 원. Raises: Error 빈 그룹·순서 역전·중복 단위·알 수 없는 표기.
 * Side Effects: 없음. 계산 결과를 반올림하거나 저장하지 않는다.
 */
function groupMicroWon(group, power) {
  const value = group.trim();
  if (NUMERIC.test(value)) return decimalMicroWon(value, power);
  const token = new RegExp(`(${NUMBER_PATTERN})\\s*([천백십])`, 'y');
  let index = 0, previous = 4, total = 0n, count = 0;
  while (index < value.length) {
    token.lastIndex = index;
    const match = token.exec(value);
    if (!match) {
      if (!count) throw new Error(INPUT_ERROR);
      return total + decimalMicroWon(value.slice(index).trim(), power);
    }
    const small = SMALL_POWERS[match[2]];
    if (small >= previous) throw new Error('금액 단위는 큰 단위부터 한 번씩 입력해 주세요.');
    previous = small; count++;
    total += decimalMicroWon(match[1], power + small);
    index = token.lastIndex;
    while (/\s/.test(value[index] || '') && index < value.length) index++;
  }
  if (!count) throw new Error(INPUT_ERROR);
  return total;
}

/**
 * 큰 단위 억·만과 나머지 원 금액을 중복 없이 해석한다.
 * Args: value(원 접미사를 제거한 한국식 금액 문자열).
 * Returns: 정확한 BigInt 마이크로 원. Raises: Error 중복·역전된 단위 또는 잘못된 숫자 그룹.
 * Side Effects: 없음.
 */
function koreanMicroWon(value) {
  const tokens = value.matchAll(/[억만]/g);
  let index = 0, previous = 9, total = 0n;
  for (const match of tokens) {
    const power = match[0] === '억' ? 8 : 4;
    if (power >= previous) throw new Error('금액 단위는 큰 단위부터 한 번씩 입력해 주세요.');
    total += groupMicroWon(value.slice(index, match.index), power);
    previous = power; index = match.index + 1;
  }
  const remainder = value.slice(index).trim();
  if (remainder) total += groupMicroWon(remainder, 0);
  return total;
}

/**
 * 서버 인건비 계약의 양수·상한을 검사한다.
 * Args: amount(BigInt 마이크로 원).
 * Returns: 같은 금액. Raises: Error 0 이하 또는 일조 원 초과.
 * Side Effects: 없음.
 */
function boundedMoney(amount) {
  if (amount <= 0n || amount > MAX_MICRO_WON) throw new Error('1인당 인건비는 0원보다 크고 1조 원 이하여야 합니다.');
  return amount;
}

/**
 * 추가 인건비 한도의 영 값과 전체 조직 예산 상한을 확인한다.
 * Args: amount(BigInt 마이크로 원). Returns: 같은 정수.
 * Raises: Error 음수 또는 10의 18승 원 초과. Side Effects: 없음.
 */
function boundedBudget(amount) {
  if (amount < 0n || amount > 1000000000000000000n * MICRO_WON) throw new Error('추가 인건비 한도는 0원 이상, 10의 18승 원 이하로 입력해 주세요.');
  return amount;
}

/**
 * 공통 금액 문법을 반올림 없이 읽고 개별 비용과 예산 검증에서 재사용한다.
 * Args: value(숫자·한국 단위 문자열), unit(선택 단위). Returns: BigInt 마이크로 원.
 * Raises: Error 단위·입력 문법·정밀도 오류. Side Effects: 없음.
 */
function moneyMicros(value, unit) {
  const power = unitPower(unit);
  if (typeof value !== 'string' || value.length > 160 || !value.trim()) throw new Error(INPUT_ERROR);
  const raw = value.trim(), explicitWon = raw.endsWith('원');
  const amount = explicitWon ? raw.slice(0, -1).trim() : raw;
  return /[억만천백십]/.test(amount) ? koreanMicroWon(amount) : decimalMicroWon(amount, explicitWon ? 0 : power);
}

/**
 * 고정 자릿수 정수를 불필요한 소수 영이 없는 십진 문자열로 표시한다.
 * Args: amount(양수 BigInt), places(소수 자릿수).
 * Returns: 지수 표기·쉼표 없는 정확한 십진 문자열. Raises: 없음.
 * Side Effects: 없음. 반올림하지 않는다.
 */
function decimalText(amount, places) {
  const digits = amount.toString().padStart(places + 1, '0');
  const whole = digits.slice(0, -places) || '0';
  const fraction = digits.slice(-places).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/**
 * 선택 단위의 숫자 또는 명시한 한국식 금액을 원 문자열로 정규화한다.
 * Args: value(예: 6,000·6천만원·0.6억), unit(단위가 없는 숫자의 won·manwon·eok).
 * Returns: 서버 계약의 양수 원 십진 문자열. 명시한 원·한국 단위가 선택 단위보다 우선한다.
 * Raises: Error 빈 입력·비문자열·잘못된 표기·중복 단위·범위·원 소수 여섯 자리 초과.
 * Side Effects: 없음. 원본·파일·네트워크를 변경하지 않고 반올림하지 않는다.
 */
export function parseWorkforceMoney(value, unit = 'won') {
  return decimalText(boundedMoney(moneyMicros(value, unit)), 6);
}

/**
 * 영 예산을 미입력과 구분하며 추가 인건비 한도를 정확한 원 문자열로 변환한다.
 * Args: value(예산 입력), unit(단위 없는 숫자의 선택 단위).
 * Returns: 0 이상인 원 문자열. Raises: Error 문법·정밀도·범위 오류. Side Effects: 없음.
 */
export function parseWorkforceBudget(value, unit = 'won') {
  return decimalText(boundedBudget(moneyMicros(value, unit)), 6);
}

/**
 * 원 단위 예산을 공통 표시 단위로 환산하며 큰 금액과 영 값을 보존한다.
 * Args: won(원 단위 숫자 문자열), unit(선택 단위).
 * Returns: 정확한 표시 단위 문자열. Raises: Error 문법·단위·범위 오류. Side Effects: 없음.
 */
export function formatWorkforceBudget(won, unit = 'won') {
  const power = unitPower(unit);
  if (typeof won !== 'string' || won.length > 160) throw new Error(INPUT_ERROR);
  return decimalText(boundedBudget(decimalMicroWon(won.trim(), 0)), power + 6);
}

/**
 * 원 문자열을 선택한 화면 단위의 정확한 숫자 문자열로 바꾼다.
 * Args: won(원 단위 숫자 문자열), unit(won·manwon·eok).
 * Returns: 선택 단위의 반올림 없는 십진 문자열. Raises: Error 형식·범위·단위 오류.
 * Side Effects: 없음. 단위 변경 시 금액을 보존한다.
 */
export function formatWorkforceMoney(won, unit = 'won') {
  const power = unitPower(unit);
  if (typeof won !== 'string' || won.length > 160) throw new Error(INPUT_ERROR);
  return decimalText(boundedMoney(decimalMicroWon(won.trim(), 0)), power + 6);
}

/**
 * 작성 중인 금액을 확인할 수 있도록 정확한 원값을 짧게 표시한다.
 * Args: value(입력 문자열), unit(단위가 없는 입력에 적용할 단위).
 * Returns: 쉼표와 원 단위를 붙인 문자열. 비어 있거나 해석할 수 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 입력이나 오류 상태를 변경하지 않는다.
 */
export function workforceMoneyHint(value, unit = 'won') {
  try {
    const [whole, fraction] = parseWorkforceMoney(value, unit).split('.');
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction ? `.${fraction}` : ''}원`;
  } catch { return ''; }
}
