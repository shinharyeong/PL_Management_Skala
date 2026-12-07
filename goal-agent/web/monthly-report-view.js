import { escapeHtml as esc } from './presentation.js';
import { exactWon, monthlyPnlReport, monthlyPnlAnswer } from './monthly-pnl.js';

/**
 * 보고서와 현재 분석의 같은 월간 근거만 표시 대상으로 고른다.
 * Args: report(월간 보고 API 응답).
 * Returns: 검증된 월간 관찰 또는 null.
 * Raises: 없음. Side Effects: 없음. 다른 기준·기간·별도 본문을 혼합하지 않는다.
 */
function matchingReport(report) {
  if (report?.kind !== 'MONTHLY_REPORT' || !report.basis || !report.monthly || !report.analysis?.basis) return null;
  const basis = report.analysis.basis;
  if (String(report.basis.id) !== String(basis.id) || report.basis.year !== basis.year || report.basis.month !== basis.month) return null;
  const monthly = monthlyPnlReport(report.analysis);
  if (!monthly || report.evidenceId !== monthly.evidenceId) return null;
  const source = report.analysis.evidence.find(item => item.id === report.evidenceId);
  const params = source?.source?.params;
  if (source?.source?.path !== '/api/v1/home/divisions' || !params || String(params.masterId) !== String(basis.id)
    || params.year !== basis.year || params.month !== basis.month || params.period !== 'MONTH'
    || JSON.stringify(source.data) !== JSON.stringify(report.monthly)) return null;
  return monthly;
}

/**
 * 확인된 원 단위 값과 미제공 상태를 명확히 구분한다.
 * Args: value(원 단위 십진 문자열 또는 null), signed(차액의 양수 부호 여부).
 * Returns: 원 단위를 포함하는 문자열 또는 미제공.
 * Raises: 없음. Side Effects: 없음. 금액을 반올림하거나 숫자로 변환하지 않는다.
 */
function amountLabel(value, signed = false) {
  const amount = exactWon(value, signed);
  return amount === '—' ? '미제공' : `${amount}원`;
}

/**
 * 전사 월간 KPI를 공통 영점의 막대와 정확한 금액으로 표시한다.
 * Args: monthly(현재 월간 손익).
 * Returns: 매출·비용·영업이익의 차트 HTML.
 * Raises: 없음. Side Effects: 없음. 숫자 변환은 막대 좌표 계산에만 사용한다.
 */
function companyChart(monthly) {
  const labels = { REVENUE: '매출', COST: '영업비용', OP: '영업이익' };
  const kpis = Array.isArray(monthly.company?.kpis) ? monthly.company.kpis : [];
  const rows = Object.entries(labels).map(([key, label]) => ({ key, label, value: kpis.find(item => item.key === key)?.actual ?? null }));
  let minimum = 0, maximum = 0;
  for (const row of rows) {
    const numeric = Number(row.value);
    if (exactWon(row.value) === '—' || !Number.isFinite(numeric)) continue;
    minimum = Math.min(minimum, numeric); maximum = Math.max(maximum, numeric);
  }
  const range = maximum - minimum || 2;
  const zero = maximum === minimum ? 50 : -minimum / range * 100;
  let markup = '';
  for (const row of rows) {
    const exact = amountLabel(row.value);
    const available = exactWon(row.value) !== '—' && Number.isFinite(Number(row.value));
    const numeric = available ? Number(row.value) : null;
    const left = available && maximum !== minimum ? (Math.min(numeric, 0) - minimum) / range * 100 : zero;
    const width = available ? Math.abs(numeric) / range * 100 : 0;
    markup += `<div class="monthly-report-bar-row" data-kpi="${row.key}">
      <span>${row.label}</span><strong title="${esc(exact)}">${esc(exact)}</strong>
      <div class="monthly-report-bar-track" aria-hidden="true"><i style="left:${zero}%"></i>${available
        ? `<b data-sign="${numeric < 0 ? 'negative' : 'positive'}" data-zero="${numeric === 0}" style="left:${left}%;width:${width}%"></b>` : ''}</div>
    </div>`;
  }
  return `<div class="monthly-report-bars" role="group" aria-label="전사 월간 매출·비용·영업이익 실적">${markup}</div>
    <p class="monthly-report-caption">선택한 기준월 실적 · 공통 척도 · 단위: 원</p>`;
}

/**
 * 승인 계획의 비교 가능 범위와 출처를 사실 그대로 표시한다.
 * Args: monthly(검증된 월간 자료).
 * Returns: 기간·출처·계획 제출본 확인 상태 HTML.
 * Raises: 없음. Side Effects: 없음. 최신 계획으로 대체하거나 출처를 추정하지 않는다.
 */
function planExplanation(monthly) {
  const plan = monthly.planSource || {};
  const period = Number.isInteger(plan.year) && Number.isInteger(plan.fromMonth) && Number.isInteger(plan.toMonth)
    ? `${plan.year}년 ${plan.fromMonth === plan.toMonth ? `${plan.fromMonth}월` : `${plan.fromMonth}~${plan.toMonth}월`}` : '계획 기간 미확인';
  const availability = plan.status === 'AVAILABLE' ? '조회한 조직의 계획 비교값을 확인했습니다.'
    : plan.status === 'PARTIAL' ? '일부 조직의 계획 비교값만 확인했습니다. 전체 미달 순위는 미확인입니다.'
      : '승인 계획 비교값이 없어 계획 대비 차액과 최대 미달 조직을 확정할 수 없습니다.';
  return `<p class="monthly-report-callout">${esc(availability)}</p><dl class="monthly-report-source">
    <div><dt>비교 기간</dt><dd>${esc(period)}</dd></div>
    <div><dt>계획 출처</dt><dd>${esc(plan.label || '미확인')}</dd></div>
    <div><dt>조회 경로</dt><dd>${esc(plan.path || '미확인')}</dd></div>
    <div><dt>계획 제출본</dt><dd>${esc(plan.submissionId || 'ID 미제공')}</dd></div>
  </dl>`;
}

/**
 * 백엔드가 반환한 조직 순서·순위·금액을 그대로 표로 만든다.
 * Args: monthly(검증된 월간 자료).
 * Returns: 정확한 원 단위 금액을 표시하는 표 HTML.
 * Raises: 없음. Side Effects: 없음. 프런트에서 차액·순위를 계산하지 않는다.
 */
function organizationTable(monthly) {
  let rows = '';
  for (const row of monthly.organizations) {
    rows += `<tr data-report-org="${esc(row.organization.id)}"><td>${row.rank ?? '—'}</td><th scope="row">${esc(row.organization.name || row.organization.id)}</th>
      <td>${esc(amountLabel(row.planWon))}</td><td>${esc(amountLabel(row.actualWon))}</td><td>${esc(amountLabel(row.gapWon, true))}</td></tr>`;
  }
  return `<div class="monthly-report-table-wrap"><table class="monthly-report-table"><caption>조직별 월간 영업이익 · 단위: 원 · 차이: 실적 − 계획</caption>
    <thead><tr><th scope="col">미달 순위</th><th scope="col">조직</th><th scope="col">계획</th><th scope="col">실적</th><th scope="col">차이</th></tr></thead><tbody>${rows || '<tr><td colspan="5">조회한 조직 자료가 없습니다.</td></tr>'}</tbody></table></div>`;
}

/**
 * 같은 월·조직·비교에 연결된 수락 소명만 모은다.
 * Args: monthly(검증된 월간 자료).
 * Returns: 정확한 조직·소명 ID를 가진 항목 배열.
 * Raises: 없음. Side Effects: 없음. 임계값 범위 밖의 소명이나 다른 월 자료를 합치지 않는다.
 */
function acceptedCases(monthly) {
  const cases = [], ids = new Set();
  if (monthly.explanationScope?.status !== 'AVAILABLE') return cases;
  for (const row of monthly.organizations) {
    if (row.explanationStatus !== 'AVAILABLE') continue;
    for (const item of row.explanations) {
      if (!item || item.comparisonKey !== row.comparisonKey || item.comparison !== monthly.comparison
        || item.year !== monthly.basis.year || item.month !== monthly.basis.month
        || item.organization?.id !== row.organization.id || typeof item.explanationId !== 'string'
        || !/^[1-9][0-9]{0,18}$/.test(item.explanationId) || ids.has(item.explanationId)
        || item.status != null && item.status !== 'ACCEPTED'
        || typeof item.answer !== 'string' || !item.answer.trim() || typeof item.item !== 'string' || !item.item.trim()) continue;
      ids.add(item.explanationId); cases.push({ ...item, organization: row.organization });
    }
  }
  return cases;
}

/**
 * 소명 원문의 단락을 그대로 표시하고 첫 단락만 시각적으로 강조한다.
 * Args: answer(같은 기준의 검증된 수락 원문).
 * Returns: 이스케이프한 전체 단락 HTML. 원인·키워드·요약을 새로 만들지 않는다.
 * Raises: 없음. Side Effects: 없음.
 */
function reasonParagraphs(answer) {
  return answer.replace(/\r\n?/g, '\n').split(/\n[\t ]*\n/).filter(paragraph => paragraph.trim())
    .map((paragraph, index) => `<p${index === 0 ? ' class="monthly-report-reason-lead"' : ''}>${esc(paragraph).replaceAll('\n', '<br>')}</p>`).join('');
}

/**
 * 보고 항목 차액과 전체 수락 원문을 대응하는 독립 카드로 구성한다.
 * Args: monthly(검증된 월간 자료).
 * Returns: 좌측 항목 도표와 우측 기본 노출 원문·같은 소명의 조회·후속 검토 버튼.
 * Raises: 없음. Side Effects: 없음. 소명 차액을 조직 영업이익 차이나 개선액으로 취급하지 않는다.
 */
function casePanels(monthly) {
  const cases = acceptedCases(monthly);
  const unavailableRows = monthly.organizations.some(row => row.explanationStatus === 'UNAVAILABLE');
  const empty = monthly.explanationScope?.status === 'AVAILABLE'
    ? unavailableRows ? '일부 조직의 소명 조회 상태를 확인하지 못했습니다. 확인 가능한 범위에 표시할 수락 소명이 없습니다.'
      : '조회 범위에 연결된 수락 소명이 없습니다. 전체 소명 이력의 부재를 뜻하지 않습니다.'
    : monthly.explanationScope?.message || '같은 기준의 수락 소명을 확인하지 못했습니다.';
  let rows = '', comments = '';
  for (const item of cases) {
    rows += `<tr><th scope="row">${esc(item.organization.name)}</th><td>${esc(item.item)}</td><td>${esc(amountLabel(item.gapAmount, true))}</td></tr>`;
    comments += `<article class="monthly-report-case"><header><div><span class="monthly-report-case-label">조직 제출 · 수락 소명</span><h4>${esc(item.organization.name)} · ${esc(item.item)}</h4></div><dl><dt>항목 차액</dt><dd>${esc(amountLabel(item.gapAmount, true))}</dd></dl></header>
      <p class="monthly-report-case-basis">${monthly.basis.year}년 ${monthly.basis.month}월 · 계획 대비 · 확정본 ${esc(monthly.basis.id)}</p><blockquote aria-label="수락 소명 원문">${reasonParagraphs(item.answer)}</blockquote>
      <footer><button type="button" class="btn outline small" data-report-case="${esc(item.explanationId)}" data-report-organization="${esc(item.organization.id)}">원문 확인 <span aria-hidden="true">↗</span></button><button type="button" class="btn outline small" data-report-followup="${esc(item.explanationId)}" data-report-organization="${esc(item.organization.id)}">후속 검토</button></footer></article>`;
  }
  const left = cases.length ? `<div class="monthly-report-table-wrap"><table class="monthly-report-table"><caption>보고 항목의 계획 대비 차액 · 단위: 원</caption>
    <thead><tr><th scope="col">조직</th><th scope="col">보고 항목</th><th scope="col">항목 차액</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="monthly-report-empty">${esc(empty)}</p>`;
  const scope = monthly.explanationScope?.status === 'AVAILABLE'
    ? `계획 차이가 임계값을 넘은 보고 항목 중 같은 비교에 연결해 표시한 수락 소명 ${cases.length}건입니다.`
    : '이 기준의 수락 소명 조회 결과는 미확인입니다.';
  const right = `<div class="monthly-report-case-heading"><h4>수락 소명 <span>${monthly.explanationScope?.status === 'AVAILABLE' ? `${cases.length}건` : '조회 미확인'}</span></h4><p class="monthly-report-caption">${esc(scope)}</p></div>${comments || `<p class="monthly-report-empty">${esc(empty)}</p>`}
    ${unavailableRows ? '<p class="monthly-report-caption">일부 조직의 소명 조회는 미확인입니다. 표시 건수는 확인된 원문만 포함합니다.</p>' : ''}
    ${monthly.explanationScope?.planSubmissionVerified === false ? '<p class="monthly-report-caption">소명과 손익의 계획 제출본 일치 여부는 확인되지 않았습니다.</p>' : ''}
    <p class="monthly-report-callout">항목 차액과 조직 전체 영업이익 차이는 별도입니다. 다음 검토에서는 증빙, 반영 기간, 현재 전망에 이미 포함됐는지를 확인합니다.</p>`;
  return { left, right };
}

/**
 * 한 장의 도표와 해석을 넓은 화면에서는 좌우, 좁은 화면에서는 위아래에 배치한다.
 * Args: number(보고 순서), title(고정 제목), left(안전하게 생성된 도표), right(안전하게 생성된 해석).
 * Returns: 한 장의 미리보기 HTML.
 * Raises: 없음. Side Effects: 없음. PPT 파일이나 출력물을 생성하지 않는다.
 */
function page(number, title, left, right) {
  return `<section class="monthly-report-page" data-report-page="${number}" aria-label="상세 보고 ${number}장 ${title}">
    <header><span>${String(number).padStart(2, '0')} / 03</span><h3>${title}</h3></header>
    <div class="monthly-report-columns"><div class="monthly-report-visual">${left}</div><div class="monthly-report-commentary">${right}</div></div></section>`;
}

/**
 * 마감일 속보 초안과 근거를 공유하는 세 장의 월간 상세 보고를 표시한다.
 * Args: report(현재 분석·월간 관찰을 포함한 보고 API 응답).
 * Returns: 구조화 보고 미리보기 HTML. 기준·원문 불일치 시 빈 문자열.
 * Raises: 없음. Side Effects: 없음. 메일 발송·파일 생성·업무 등록을 수행하지 않는다.
 */
export function monthlyReportMarkup(report) {
  const monthly = matchingReport(report);
  if (!monthly) return '';
  const basis = monthly.basis;
  const op = monthly.company?.kpis?.find(item => item.key === 'OP');
  const opText = exactWon(op?.actual) === '—' ? '전사 월간 영업이익 실적은 미확인입니다.' : `전사 월간 영업이익은 ${amountLabel(op.actual)}입니다.`;
  const first = `<p class="monthly-report-lead">${esc(opText)}</p><p>이 보고서는 ${basis.year}년 ${basis.month}월 실적입니다. 연간 전망과 구분합니다.</p>
    ${planExplanation(monthly)}${typeof report.interpretation === 'string' && report.interpretation.trim()
      ? `<details class="monthly-report-interpretation"><summary>조회 근거를 바탕으로 작성한 Agent 요약</summary><p>${esc(report.interpretation)}</p></details>` : ''}`;
  const second = `<p class="monthly-report-lead">${esc(monthlyPnlAnswer(monthly))}</p><p>표의 순서와 미달 순위는 백엔드 조회 결과를 그대로 사용합니다. 미제공 값은 0원이 아닙니다.</p>${planExplanation(monthly)}`;
  const cases = casePanels(monthly);
  const limitations = Array.isArray(report.limitations) ? report.limitations.filter(item => typeof item === 'string') : [];
  return `<article class="monthly-report" aria-label="월간 속보와 상세 보고 미리보기">
    <header class="monthly-report-heading"><span>월간 실적 보고</span><h2>${basis.year}년 ${basis.month}월 손익·Gap 검토</h2>
      <p>${esc(basis.label || basis.id)} · 확정본 ${esc(basis.id)} · 작성 시각 ${esc(report.generatedAt || '미확인')}</p>
      <p>메일 속보 초안과 상세 보고 3장 미리보기입니다.</p></header>
    <section class="monthly-report-flash" aria-labelledby="monthlyFlashTitle"><div><h3 id="monthlyFlashTitle">마감일 메일 속보 초안</h3><button type="button" class="btn outline small" data-copy-monthly-flash>속보 초안 복사</button></div>
      <label for="monthlyFlashText">확정 수치와 현재 확인 범위</label><textarea id="monthlyFlashText" readonly>${esc(typeof report.flashText === 'string' ? report.flashText : '속보 초안 미제공')}</textarea>
      <p>검토 후 사용할 초안이며 아직 발송되지 않았습니다.</p></section>
    ${page(1, '전사 월간 손익', companyChart(monthly), first)}
    ${page(2, '조직별 계획·실적 비교', organizationTable(monthly), second)}
    ${page(3, 'Gap 소명과 후속 검토', cases.left, cases.right)}
    <footer class="monthly-report-limitations"><h3>보고 기준과 확인 범위</h3><p>수치 근거 ${esc(report.evidenceId)} · ${esc(monthly.capturedAt || '조회 시각 미확인')}</p>
      <ul>${limitations.map(item => `<li>${esc(item)}</li>`).join('')}</ul></footer>
  </article>`;
}
