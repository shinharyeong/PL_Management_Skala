import { escapeHtml as esc } from './presentation.js';

/**
 * 현재 분석 기준과 같은 월간 조회 원문만 검증해 표시 모델로 반환한다.
 * Args: analysis(서버 분석과 실제 evidence 목록).
 * Returns: 가장 최근 월간 원문의 사본 또는 null. 서버 순위·금액·범위는 그대로 유지한다.
 * Raises: 없음. Side Effects: 없음. 계획·차이·순위를 다시 계산하지 않는다.
 */
export function monthlyPnlReport(analysis) {
  let result = null;
  for (const evidence of analysis?.evidence || []) {
    const data = evidence?.data;
    if (evidence?.id !== analysis.monthlyPnlEvidenceId || evidence?.tool !== 'monthly_pnl' || !data || !data.basis || !analysis.basis
      || String(data.basis.id) !== String(analysis.basis.id) || data.basis.year !== analysis.basis.year
      || data.basis.month !== analysis.basis.month || data.period !== 'MONTH' || data.unit !== 'KRW'
      || data.comparison !== 'ACTUAL_VS_PLAN' || !Array.isArray(data.organizations)) continue;
    const ids = new Set();
    const valid = data.organizations.every(row => {
      const id = row?.organization?.id;
      if (typeof id !== 'string' || !id || ids.has(id) || typeof row.comparisonKey !== 'string'
        || !row.comparisonKey || !['AVAILABLE', 'NONE_IN_THRESHOLD_SCOPE', 'UNAVAILABLE'].includes(row.explanationStatus)
        || !Array.isArray(row.explanations) || !Array.isArray(row.reviewing)
        || (row.rank !== null && (!Number.isInteger(row.rank) || row.rank < 1))) return false;
      ids.add(id);
      return ['planWon', 'actualWon', 'gapWon'].every(key => row[key] === null || exactWon(row[key]) !== '—');
    });
    if (!valid) continue;
    const worst = data.worstUnderperformance;
    const worstRow = worst ? data.organizations.find(row => row.organization.id === worst.organizationId
      && row.gapWon === worst.gapWon && row.rank === worst.rank && typeof row.gapWon === 'string' && row.gapWon.startsWith('-')) : null;
    if (worst && !worstRow) continue;
    result = { ...data, evidenceId: evidence.id, capturedAt: evidence.capturedAt, worstRow };
  }
  return result;
}

/**
 * 원 단위 십진 문자열에 자릿수 구분과 선택 부호만 붙인다.
 * Args: value(원 단위 정밀 문자열 또는 null), signed(양수 부호 표시 여부).
 * Returns: 반올림·단위 환산 없는 문자열 또는 —.
 * Raises: 없음. Side Effects: 없음. Number로 변환하지 않는다.
 */
export function exactWon(value, signed = false) {
  if (typeof value !== 'string' || value.length > 220 || !/^-?\d+(?:\.\d+)?$/.test(value)) return '—';
  const [whole, fraction] = value.split('.');
  const formatted = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? `.${fraction}` : '');
  return signed && !value.startsWith('-') && /[1-9]/.test(value) ? `+${formatted}` : formatted;
}

/**
 * 같은 실행의 월간 결과를 대화에 쓸 짧은 사실 답변으로 바꾼다.
 * Args: report(검증된 월간 결과 또는 null).
 * Returns: 기준월과 확인된 결과, 또는 빈 문자열. 계획 결측을 미달 없음으로 표시하지 않는다.
 * Raises: 없음. Side Effects: 없음. 순위와 차이는 서버 값을 사용한다.
 */
export function monthlyPnlAnswer(report) {
  if (!report) return '';
  const period = `${report.basis.year}년 ${report.basis.month}월`;
  const worst = report.worstRow;
  const selected = report.organizations.find(row => row.organization.id === report.selectedOrganizationId);
  const actual = exactWon(selected ? selected.actualWon : report.total?.op);
  const actualText = actual === '—' ? '' : `${period} ${selected?.organization.name || '전사'} 영업이익은 ${actual}원입니다. `;
  if (worst) {
    const amount = exactWon(worst.gapWon.slice(1));
    const scope = report.rankingStatus === 'COMPLETE' ? '' : '비교할 수 있는 조직 중 ';
    const comparison = report.selectedOrganizationId
      ? `${period} ${worst.organization.name}의 영업이익은 계획보다 ${amount}원 낮았습니다.`
      : `${period} ${scope}가장 크게 미달한 조직은 ${worst.organization.name}입니다. 영업이익이 계획보다 ${amount}원 낮았습니다.`;
    const note = worst.explanationStatus === 'AVAILABLE' ? `같은 달 계획 대비 수락 소명이 ${worst.acceptedCount}건 있습니다.`
      : worst.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '조회 범위에서 이 조직의 수락 소명은 없습니다.' : '이 기준본의 관련 소명은 확인하지 못했습니다.';
    return `${comparison} ${note}`;
  }
  if (report.rankingStatus === 'COMPLETE') {
    return actualText + (report.selectedOrganizationId ? '선택 조직의 영업이익은 계획에 미달하지 않았습니다.' : '영업이익이 계획에 미달한 조직은 없습니다.');
  }
  if (!report.organizations.some(row => row.actualWon !== null)) return `${period}의 조직별 영업이익 실적을 확인하지 못했습니다.`;
  return (actualText || `${period} 조직별 영업이익 실적을 조회했습니다. `) + (report.planSource?.status === 'UNAVAILABLE'
    ? '승인 계획 비교값이 없어 차액과 미달 순위를 확인할 수 없습니다.'
    : '일부 조직의 비교 금액이 없어 전체 미달 순위를 확인할 수 없습니다.');
}

/**
 * 수락 소명 조회 상태를 실제 공용 API의 임계값 범위와 함께 표시한다.
 * Args: row(서버 조직 비교 행).
 * Returns: 짧은 상태 문구. Raises: 없음. Side Effects: 없음.
 */
function explanationStatus(row) {
  return row.explanationStatus === 'AVAILABLE' ? `수락 소명 ${row.acceptedCount ?? row.explanations.length}건`
    : row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE' ? '조회 범위에 수락 소명 없음' : '소명 조회 불가';
}

/**
 * 선택 조직의 동일 비교 건에 연결된 수락 원문만 표시한다.
 * Args: report(검증된 월간 자료), row(선택 조직 행).
 * Returns: 안전한 상세 HTML. Raises: 없음. Side Effects: 없음.
 */
function detailMarkup(report, row) {
  if (!row) return '<p class="monthly-pnl-empty">표에서 조직을 선택하면 같은 기준월·계획 비교의 상세와 수락 소명을 확인합니다.</p>';
  const explanations = row.explanations.filter(item => item?.comparisonKey === row.comparisonKey
    && item.comparison === report.comparison && item.year === report.basis.year && item.month === report.basis.month
    && String(item.organization?.id) === row.organization.id && typeof item.answer === 'string');
  let content = '';
  for (const item of explanations) content += `<article class="monthly-pnl-explanation"><header><h4>${esc(item.item || '소명 항목')}</h4><span>수락된 소명 · ${esc(item.explanationId || '')}</span></header><p class="monthly-pnl-item-gap">항목 차이 ${esc(exactWon(item.gapAmount, true))}원</p><blockquote>${esc(item.answer)}</blockquote></article>`;
  const empty = row.explanationStatus === 'UNAVAILABLE'
    ? report.explanationScope?.message || '선택한 확정본과 같은 비교의 수락 소명을 조회하지 못했습니다.'
    : row.explanationStatus === 'NONE_IN_THRESHOLD_SCOPE'
      ? '이 조직에는 이번 API 조회 범위(임계값 초과 항목)에 연결된 수락 소명이 없습니다. 전체 소명의 부재를 뜻하지 않습니다.'
      : '반환된 소명의 기준 연결을 확인하지 못했습니다. 조회 근거를 확인해 주세요.';
  return `<section class="monthly-pnl-detail" aria-label="선택 조직의 동일 비교 상세"><div class="monthly-pnl-detail-head"><div><span class="review-eyebrow">동일 비교 상세</span><h3>${esc(row.organization.name || row.organization.id)}</h3><p>${report.basis.year}년 ${report.basis.month}월 · 실적 − 승인 계획</p></div><strong>${esc(explanationStatus(row))}</strong></div><dl class="monthly-pnl-values"><div><dt>계획액</dt><dd>${esc(exactWon(row.planWon))}원</dd></div><div><dt>실적액</dt><dd>${esc(exactWon(row.actualWon))}원</dd></div><div><dt>차이 금액</dt><dd>${esc(exactWon(row.gapWon, true))}원</dd></div></dl>${content || `<p class="monthly-pnl-empty">${esc(empty)}</p>`}${row.reviewingCount ? `<p class="monthly-pnl-note">같은 조회 범위에서 수락 전 항목 ${row.reviewingCount}건이 있습니다. 미회신 여부와는 다릅니다.</p>` : ''}<p class="monthly-pnl-note">소명은 항목별 담당자 설명입니다. 항목 차이를 더해 조직 영업이익 차이의 전체 원인으로 단정하지 않습니다.</p></section>`;
}

/**
 * 서버가 정한 최다 미달 조직과 전체 조직 순위를 한 보고서로 표시한다.
 * Args: report(검증된 월간 자료), selectedId(사용자가 선택한 조직 ID).
 * Returns: 안전한 월간 비교 HTML. Raises: 없음. Side Effects: 없음.
 */
export function monthlyPnlMarkup(report, selectedId = '') {
  if (!report) return '';
  const source = report.planSource || {};
  const selected = report.organizations.find(row => row.organization.id === selectedId);
  const period = source.year && source.fromMonth && source.toMonth
    ? `${source.year}년 ${source.fromMonth === source.toMonth ? `${source.fromMonth}월` : `${source.fromMonth}~${source.toMonth}월`}` : '계획 기간 미확인';
  const coverage = report.rankingStatus === 'COMPLETE' ? '' : source.status === 'UNAVAILABLE'
    ? '승인 계획 비교값이 없어 계획액과 차이를 표시할 수 없습니다.' : '일부 금액이 없어 최다 미달 조직을 확정할 수 없습니다.';
  const rows = report.organizations.map(row => `<tr${row.organization.id === selectedId ? ' class="is-selected"' : ''}><td>${row.rank ?? '—'}</td><th scope="row"><button type="button" data-monthly-org="${esc(row.organization.id)}" aria-pressed="${row.organization.id === selectedId}">${esc(row.organization.name || row.organization.id)}</button></th><td>${esc(exactWon(row.planWon))}</td><td>${esc(exactWon(row.actualWon))}</td><td class="${row.gapWon?.startsWith('-') ? 'is-negative' : ''}">${esc(exactWon(row.gapWon, true))}</td><td>${esc(explanationStatus(row))}</td></tr>`).join('');
  const provenance = source.amountDerivation === 'ACTUAL_MINUS_BACKEND_DIFFERENCE' && source.status !== 'UNAVAILABLE'
    ? '계획액은 기존 API의 실적액과 계획 대비 차액으로 서버에서 복원했습니다.' : '';
  return `
    <div class="monthly-pnl-basis">
      <strong>${report.basis.year}년 ${report.basis.month}월 · ${esc(report.basis.label)}</strong>
      <span>비교 계획: ${esc(source.label || '출처 미확인')} · ${esc(period)}</span>
      <span>${esc(source.system || '')}${source.path ? ` · ${esc(source.path)}` : ''}</span>
      ${coverage || provenance ? `<span>${esc(coverage || provenance)}</span>` : ''}
    </div>
    <div class="monthly-pnl-table-wrap">
      <table class="monthly-pnl-table">
        <caption>${report.selectedOrganizationId ? '선택 조직 영업이익 · 순위는 전체 조직 기준' : '조직별 월간 영업이익'} · 원</caption>
        <thead><tr><th>순위</th><th>조직</th><th>계획</th><th>실적</th><th>차이 · 실적 − 계획</th><th>수락 소명</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6">비교할 조직 자료가 없습니다.</td></tr>'}</tbody>
      </table>
    </div>
    ${detailMarkup(report, selected)}
    ${report.explanationScope?.planSubmissionVerified === false ? '<p class="monthly-pnl-note">소명은 같은 조직·월·계획 대비 유형으로 연결했습니다. 소명 API에서 계획 제출본 ID를 확인할 수 없습니다.</p>' : ''}
  `;
}
