import { exactWon } from './monthly-pnl.js';

/**
 * 확인된 손익 문자열의 부호를 영·결측과 구분한다.
 * Args: value(서버 원 단위 십진 문자열 또는 null).
 * Returns: positive/negative/zero/missing 중 하나.
 * Raises: 없음. Side Effects: 없음. 금액을 계산하거나 반올림하지 않는다.
 */
export function pnlMoneyState(value) {
  if (exactWon(value) === '—') return 'missing';
  return !/[1-9]/.test(value) ? 'zero' : value.startsWith('-') ? 'negative' : 'positive';
}

/**
 * 확인된 계획 차이·실제 손익·소명 연결에서 다음 검토 항목을 정한다.
 * Args: actualWon/gapWon(서버 금액), planAvailable(같은 기간 계획 여부),
 *   organization(조직 범위 여부), explanationStatus(조회 상태), matchedExplanations(같은 비교 원문 수),
 *   planSubmissionVerified(소명과 손익 계획 제출본 연결 확인 여부).
 * Returns: 독립된 계획/손익 상태, 판단 제목, 확인 항목, 화면 탐색 action.
 * Raises: 없음. Side Effects: 없음. 원인·개선 가능액·업무 승인·인과관계를 추론하지 않는다.
 */
export function pnlDecision({ actualWon, gapWon, planAvailable = true, organization = false,
  explanationStatus = 'UNAVAILABLE', matchedExplanations = 0, planSubmissionVerified = null } = {}) {
  const plan = planAvailable ? pnlMoneyState(gapWon) : 'missing', profit = pnlMoneyState(actualWon);
  const linked = explanationStatus === 'AVAILABLE' && Number.isSafeInteger(matchedExplanations) && matchedExplanations > 0;
  let title = '계획 달성 상태 확인', check = '다음 기준월에도 계획 달성 상태를 이어서 확인하세요.';
  let action = 'organizations', actionLabel = organization ? '손익 구조 확인' : '조직별 비교';
  if (plan === 'missing') {
    title = '계획 비교값 확인 필요'; check = '승인 계획의 기준월과 비교값을 확인하세요.';
  } else if (profit === 'missing') {
    title = '실적 연결 확인 필요'; check = '선택 확정본의 영업이익 실적을 확인하세요.';
  } else if (plan === 'negative') {
    title = profit === 'negative' ? '계획 미달 · 영업손실' : '계획 미달 원인 확인';
    check = linked ? '같은 비교의 수락 소명과 차이 항목을 검토하세요.' : '계획 차이에 대한 담당자 설명 필요 여부를 검토하세요.';
    if (organization) {
      action = linked ? 'explanations' : 'workflow';
      actionLabel = linked ? '관련 소명 확인' : '소명 요청 검토';
    }
  } else if (profit === 'negative') {
    title = plan === 'positive' ? '계획 상회 · 영업손실' : '계획 일치 · 영업손실';
    check = '손실을 해석할 매출 귀속·공통비 배부 기준을 확인하세요.';
  } else if (profit === 'zero') {
    title = '영업이익 0 · 비교 확인'; check = '계획 대비 상태와 다음 기준월의 실적을 함께 확인하세요.';
  } else if (plan === 'positive') {
    title = '계획 상회 · 영업이익'; check = '계획을 상회한 항목과 일회성 여부를 확인하세요.';
  }
  const checks = [check];
  if (organization && planSubmissionVerified === false) checks.push('소명과 손익의 계획 제출본 연결은 미확인입니다.');
  else if (organization && explanationStatus === 'UNAVAILABLE') checks.push('같은 비교의 소명 조회 상태를 확인하세요.');
  else if (organization && explanationStatus === 'AVAILABLE' && !linked) checks.push('수락 소명의 같은 비교 원문 연결을 확인하세요.');
  return { plan, profit, title, checks, action, actionLabel, linkedExplanation: linked };
}
