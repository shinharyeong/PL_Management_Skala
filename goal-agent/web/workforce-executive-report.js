import { escapeHtml as esc } from './presentation.js';
import { workforceDecisionMarkup } from './workforce-decision-view.js';
import { workforceProfitMarkup } from './workforce-profit-view.js';

/**
 * 내부 표시 함수의 조작 요소를 보고서용 고정 내용으로 바꾼다.
 * Args: markup(이스케이프가 끝난 내부 보고 화면 HTML).
 * Returns: 운영안·적용 조건·선택 이름을 보존하고 상세를 펼친 HTML.
 * Raises: 없음. Side Effects: 없음. 사용자 HTML을 받거나 수치를 변경하지 않는다.
 */
function readOnlyReportMarkup(markup) {
  return markup.replace(/<button\b([^>]*)>([\s\S]*?)<\/button>/g, (match, attributes, content) => {
    const className = attributes.match(/\bclass="([^"]*)"/)?.[1] || '';
    if (/(?:^|\s)(?:wc-scenario-pick|wf-condition)(?:\s|$)/.test(className)) return `<div class="${className}">${content}</div>`;
    return attributes.includes('data-workforce-select-scenario') ? `<span>${content}</span>` : '';
  }).replace(/<select\b[^>]*>([\s\S]*?)<\/select>/g, (match, options) => {
    const selected = options.match(/<option\b[^>]*\bselected[^>]*>([\s\S]*?)<\/option>/)?.[1]
      ?? options.match(/<option\b[^>]*>([\s\S]*?)<\/option>/)?.[1] ?? '미선택';
    return `<span class="wf-export-selected">${selected}</span>`;
  }).replace(/<details\b([^>]*)>/g, (match, attributes) => /\bopen\b/.test(attributes) ? match : `<details${attributes} open>`)
    .replace(/\s(?:id|tabindex)="[^"]*"/g, '');
}

/**
 * 완료된 계산 한 건을 경영진 검토용 읽기 전용 보고서로 구성한다.
 * Args: result(서버 계산 원문), selectedScenarioId(상세안), referenceScenarioId(비교안), selectedMonth(상세 기간, 0은 연간), createdAt(작성 시각).
 * Returns: 연간 판단과 선택 기간의 대안 차이·비용 원인·배치 상세, 손익 연결과 가정 범위 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 선택 기간으로 연간 판정이나 확정 손익 조회 범위를 바꾸지 않는다.
 */
export function workforceExecutiveReportMarkup({ result, selectedScenarioId, referenceScenarioId = '', selectedMonth = 0, createdAt } = {}) {
  if (result?.kind !== 'WORKFORCE_SIMULATION' || !result.scenarios?.some(item => item.id === selectedScenarioId)) return '';
  const month = Number.isInteger(selectedMonth) && selectedMonth >= 1 && selectedMonth <= 12 ? selectedMonth : 0;
  const period = month ? `${month}월 상세` : '연간 비교';
  const source = result.baselineSource?.source === 'MOCK' ? '목업 인력 기준' : '직접 입력 기준';
  const timestamp = Number.isFinite(Date.parse(createdAt)) ? new Date(createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }) : '작성 시각 미확인';
  const decision = readOnlyReportMarkup(workforceDecisionMarkup({ result, selectedScenarioId, referenceScenarioId, selectedMonth: month, focus: 'overview', busy: true }));
  const profit = result.profitComparison ? readOnlyReportMarkup(workforceProfitMarkup({ result, selectedScenarioId, busy: true })) : '';
  return `<div class="workforce-executive-export"><div class="wf-export-stamp"><span>경영진 검토용 · 미확정 인력 가정 · ${period}</span><span>${esc(timestamp)}</span></div>${decision}${result.profitComparison ? `<section class="wf-export-profit"><h3>선택안의 확정 손익 연결</h3>${profit}</section>` : ''}<section class="wf-export-assumptions"><h3>판단 범위와 확인할 자료</h3><p>${source} · ${esc(result.inputs?.year)}년. 인건비 변화에 따른 비용 효과를 비교합니다.</p><ul><li>검토 우선안은 설정한 연간 필요 M/M와 추가 인건비 한도를 모두 충족하는 안 중 추가비용이 가장 낮은 안입니다. 동률은 함께 표시합니다.</li><li>직무별 필요 역량, 생산성, 매출 증가, 조직별 실행 가능성은 별도 확인이 필요합니다.</li><li>연간 가정의 비용 효과와 기준월까지의 확정 실적 연결을 구분합니다. 실적 없는 월의 영업이익은 추정하지 않습니다.</li></ul><details open><summary>계산 가정</summary><ul>${(result.assumptions || []).map(item => `<li>${esc(item)}</li>`).join('')}</ul></details></section><section class="wf-export-opinion"><h3>작성 의견</h3><p id="workforceReportMemo">미작성</p></section><footer>인력·예산 승인과 ERP 반영을 수행하지 않는 검토 보고서입니다.</footer></div>`;
}
