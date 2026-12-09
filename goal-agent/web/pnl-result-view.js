import { escapeHtml as esc } from './presentation.js';
import { exactWon } from './monthly-pnl.js';
import { pnlMoneyState } from './pnl-decision.js';
import { exactEok, pnlAnswerSelection, explanationAnswerMarkup, pnlResponseMarkup } from './pnl-answer-view.js';

/**
 * 검증된 손익 또는 소명 보고에서 영수증에 필요한 기준과 대표 행만 고른다.
 * Args: monthlyReport(월간 손익), explanationReport(수락 소명).
 * Returns: 표시할 기준·제목·대표 행·손익 보고 또는 null.
 * Raises: 없음. Side Effects: 없음. 해석 문장에서 조직·금액을 추출하지 않는다.
 */
function resultContext(monthlyReport, explanationReport) {
  const selection = pnlAnswerSelection(monthlyReport);
  if (selection) {
    return { ...selection, basis: monthlyReport.basis, title: selection.row?.organization.name || '전사 영업이익',
      monthly: monthlyReport };
  }
  if (explanationAnswerMarkup(explanationReport)) return { basis: explanationReport.basis, title: '수락 소명', monthly: null };
  return null;
}

/**
 * 확인된 금액을 반올림 없이 억원으로 표시하고 원 금액을 함께 보존한다.
 * Args: value(원 단위 문자열), signed(양수 부호 표시 여부).
 * Returns: 이스케이프된 금액 마크업 또는 미확인 상태.
 * Raises: 없음. Side Effects: 없음. 금액 계산이나 원천 수정 없음.
 */
function amount(value, signed = false) {
  const won = exactWon(value, signed);
  return won === '—' ? '<span class="pnl-result-missing">미확인</span>'
    : `<span title="${esc(won)}원">${esc(exactEok(value, signed))}</span>`;
}

/**
 * 긴 결과를 다시 여는 짧은 채팅 영수증을 만든다.
 * Args: monthlyReport(검증된 월간 손익), explanationReport(검증된 소명), resultId(앱 메모리 결과 식별자).
 * Returns: 기준·대표 조직·차액·보고서 열기 버튼 HTML. 표시 근거나 식별자가 없으면 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 소명 원문과 모델의 긴 해석을 채팅에 복제하지 않는다.
 */
export function pnlResultReceiptMarkup(monthlyReport, explanationReport, resultId) {
  if (typeof resultId !== 'string' || !resultId) return '';
  const context = resultContext(monthlyReport, explanationReport);
  if (!context) return '';
  const { basis, title, monthly, gap, worst } = context, tone = pnlMoneyState(gap);
  const label = { negative: '계획 미달', positive: '계획 상회', zero: '계획 일치', missing: '계획 비교 미확인' }[tone];
  const headline = monthly ? `<div class="pnl-result-receipt-value" data-tone="${tone}"><span>${label}</span><strong>${amount(gap, true)}${exactWon(gap) !== '—' ? '<small>억원</small>' : ''}</strong></div>`
    : '<p class="pnl-result-receipt-note">조회한 소명을 보고서에서 확인하세요.</p>';
  return `<article class="pnl-result-receipt"><header><p>${esc(basis.year)}년 ${esc(basis.month)}월 · ${esc(basis.label || basis.id)}</p><h3>${esc(title)}</h3>${worst ? '<span class="pnl-result-priority">최대 미달 조직</span>' : ''}</header>${headline}<button type="button" data-pnl-result-open="${esc(resultId)}" aria-haspopup="dialog">보고서 열기 <span aria-hidden="true">↗</span></button></article>`;
}

/**
 * 현재 조회에 포함된 조직의 서버 순위·계획·실적·차이를 비교표로 보존한다.
 * Args: report(검증된 월간 보고).
 * Returns: 조회 범위 안의 조직 비교표 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 조직을 추가하거나 금액·순위를 다시 계산하지 않는다.
 */
function organizationComparison(report) {
  if (!report?.organizations?.length) return '';
  const rows = report.queriedOrganizationId == null ? report.organizations
    : report.organizations.filter(row => row.organization.id === report.queriedOrganizationId);
  if (!rows.length) return '';
  const source = report.planSource || {}, basis = report.basis;
  const period = source.year && source.fromMonth && source.toMonth
    ? `${source.year}년 ${source.fromMonth === source.toMonth ? `${source.fromMonth}월` : `${source.fromMonth}~${source.toMonth}월`}` : '기간 미확인';
  const body = rows.map(row => {
    const selected = row.organization.id === report.selectedOrganizationId || !report.selectedOrganizationId && row.organization.id === report.worstRow?.organization.id;
    const count = row.explanationStatus === 'UNAVAILABLE' ? '조회 미확인'
      : row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '조회 범위에 없음'
        : Number.isSafeInteger(row.acceptedCount) ? `${row.acceptedCount}건` : '연결 확인 필요';
    const target = `data-pnl-answer-action="organizations" data-pnl-answer-basis="${esc(basis.id)}" data-pnl-answer-year="${esc(basis.year)}" data-pnl-answer-month="${esc(basis.month)}" data-pnl-answer-organization="${esc(row.organization.id)}"`;
    return `<tr${selected ? ' class="is-selected"' : ''}><td>${Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : '—'}</td><th scope="row"><button type="button" ${target}>${esc(row.organization.name)} <span aria-hidden="true">↗</span></button></th><td>${amount(row.planWon)}</td><td>${amount(row.actualWon)}</td><td data-tone="${pnlMoneyState(row.gapWon)}">${amount(row.gapWon, true)}</td><td>${count}</td></tr>`;
  }).join('');
  return `<section class="pnl-result-comparison" aria-label="조직별 영업이익 비교"><header><div><h3>조직별 영업이익</h3><p>${esc(source.label || '계획 출처 미확인')} · ${esc(period)}</p></div><span>단위: 억원</span></header><div class="pnl-result-table-scroll" tabindex="0" role="region" aria-label="조직별 계획과 실적 표"><table><caption>계획 대비 차이 순서 · ${rows.length}개 조직</caption><thead><tr><th scope="col">순위</th><th scope="col">조직</th><th scope="col">계획</th><th scope="col">실적</th><th scope="col">차이</th><th scope="col">수락 소명</th></tr></thead><tbody>${body}</tbody></table></div>${report.rankingStatus !== 'COMPLETE' ? '<p class="pnl-result-table-note">일부 비교값이 없어 전체 조직의 미달 순위를 확정할 수 없습니다.</p>' : ''}<p class="pnl-result-table-note">차이 = 실적 − 계획 · 수락 소명은 임계값 초과 항목의 조회 범위입니다.</p></section>`;
}

/**
 * 질문의 손익·소명 근거를 넓은 보고서 화면으로 구성한다.
 * Args: monthlyReport(검증된 월간 손익), explanationReport(검증된 소명), interpretation(같은 답변의 해석).
 * Returns: 기존 정확 금액·원문·동작을 보존한 보고서 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 기존 렌더러의 근거 충돌·중복·조회 범위 검사를 재사용한다.
 */
export function pnlResultReportMarkup(monthlyReport, explanationReport, interpretation = '') {
  const context = resultContext(monthlyReport, explanationReport);
  if (!context) return '';
  const comparison = context.monthly ? organizationComparison(context.monthly) : '';
  const content = pnlResponseMarkup(monthlyReport, explanationReport, interpretation, comparison);
  return `<article class="pnl-result-report"><div class="pnl-result-basis"><span>${esc(context.basis.year)}년 ${esc(context.basis.month)}월</span><strong>${esc(context.basis.label || context.basis.id)}</strong></div>${content}</article>`;
}
