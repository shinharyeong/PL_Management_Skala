import { escapeHtml as esc } from './presentation.js';

/**
 * 현재 화면과 선택 범위에 맞는 실행 가능한 업무 질문을 구성한다.
 * Args: view(업무 화면), relation(선택 관계), organizationName(검증된 조직 표시명), hasExplanation(선택 원문 여부), role(로그인 역할).
 * Returns: 고정 ID·제목·실행 질문·결과 종류를 가진 최대 여섯 개의 예시 목록.
 * Raises: 없음.
 * Side Effects: 없음. 질문만 구성하며 데이터 조회·계산·발송·가정 변경을 실행하지 않는다.
 */
export function chatExamples({ view = 'company', relation = '', organizationName = '', hasExplanation = false, role = '' } = {}) {
  const organization = typeof organizationName === 'string' ? organizationName.trim() : '';
  const scope = organization || '전사';
  const workforce = view === 'workforce' || relation === 'workforce';
  const examples = [
    workforce
      ? { id: 'checkup', label: '현재 인력안 점검', question: '현재 인력안의 인건비 증감과 영업이익 영향을 비교해줘. 입력한 조건은 유지하고, 계산에 필요한 값이 없으면 알려줘.', outputs: ['인건비 증감', '손익 영향', '필요한 조건'] }
      : { id: 'checkup', label: organization ? '이 조직 점검' : '이번 달 점검', question: organization
        ? `선택 기준월의 ${organization} 영업이익을 알아서 점검해줘. 계획 차이와 수락 소명, 다음 확인할 내용을 보여줘.`
        : '이번 기준월 손익을 알아서 점검해줘. 전사 영업이익과 가장 많이 미달한 조직, 수락 소명과 다음 확인할 내용을 보여줘.', outputs: ['계획·실적', '수락 소명', '다음 확인'] },
    { id: 'gap', label: '미달 조직 찾기', question: '이번 기준월에 영업이익이 계획보다 가장 많이 미달한 조직은 어디야? 조직별 차이와 관련 수락 소명도 보여줘.', outputs: ['조직 순위', '차이 금액', '관련 소명'] },
    { id: 'trend', label: '월별 흐름', question: `${scope} 영업이익의 월별 계획·실적 화면을 열어줘. 월별 차트와 표, 비교 기준과 출처를 함께 볼 수 있게 해줘.`, outputs: ['월별 차트', '계획·실적 표'] },
    { id: 'explanations', label: hasExplanation ? '이 소명 확인' : '소명 확인', question: hasExplanation
      ? '선택한 수락 소명 원문을 확인하고 핵심 사유와 추가로 확인할 내용을 정리해줘.'
      : `${scope}의 이번 기준월 영업이익 차이와 관련 수락 소명을 보여줘. 같은 비교 건인지 확인하고, 없으면 없다고 알려줘.`, outputs: ['소명 원문', '연결 기준', '확인할 내용'] },
    { id: 'workforce', label: '인력 비교', question: `${scope}의 인력 시뮬레이션에서 7월부터 신규 채용 100명과 200명을 가정해 비교해줘. 인건비와 영업이익 영향을 보여줘.`, outputs: ['채용 가정', '인건비', '영업이익'] }
  ];
  if (role === 'PLANNER') examples.push({ id: 'requests', label: '업무 요청 준비', question: '업무 요청 화면을 열어 이번 기준연도의 제출 요청과 회신 현황을 보여줘. 발송 전에 확인할 대상과 기한을 알려줘.', outputs: ['요청 목록', '회신 현황', '대상·기한'] });
  return examples;
}

/**
 * 업무 예시를 키보드로 선택 가능한 질문 카드로 표시한다.
 * Args: examples(chatExamples의 목록), basisLabel(현재 기준·조직 표시), disabled(실행 불가 여부).
 * Returns: 이스케이프된 질문 카드와 기준 표시를 포함한 HTML 문자열.
 * Raises: 없음.
 * Side Effects: 없음. 이벤트 연결과 질문 실행은 호출 화면이 담당한다.
 */
export function chatExamplesMarkup({ examples = [], basisLabel = '', disabled = false } = {}) {
  return `<header class="chat-examples-heading"><h3>업무 예시</h3>${basisLabel ? `<p>${esc(basisLabel)}</p>` : ''}</header>
    <div class="chat-examples-list">${examples.map(example => `<button type="button" class="chat-example${example.id === 'checkup' ? ' chat-example-primary' : ''}" data-chat-example="${esc(example.id)}"${disabled ? ' disabled' : ''}>
      <span class="chat-example-heading"><strong>${esc(example.label)}</strong><span class="chat-example-arrow" aria-hidden="true">↗</span></span>
      <span class="chat-example-question">${esc(example.question)}</span>
      <span class="chat-example-outputs">${example.outputs.map(output => `<span>${esc(output)}</span>`).join('')}</span>
    </button>`).join('')}</div>`;
}
