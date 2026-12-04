import { escapeHtml as esc, readable } from './presentation.js';

/**
 * 서버 보고서 셀을 정밀도와 결측 구분을 유지한 평문으로 바꾼다.
 * Args: cell(원시값 또는 text/value/missing 셀).
 * Returns: 원문 표시값. 결측은 데이터 없음.
 * Raises: 없음. Side Effects: 없음. 금액·비율을 계산하지 않는다.
 */
export function templateCell(cell) {
  if (cell === null || cell === undefined) return '데이터 없음';
  if (typeof cell === 'object') return cell.missing ? '데이터 없음' : String(cell.text ?? cell.value ?? '');
  return String(cell);
}

/**
 * 업무 보고서의 표 구조를 헤더와 행으로 읽는다.
 * Args: block(서버 블록). Returns: 헤더 수와 원본 셀 배열.
 * Raises: 없음. Side Effects: 없음. 숫자 문자열을 원형대로 유지한다.
 */
export function templateTable(block) {
  if (block.table && typeof block.table === 'object') {
    const columns = block.table.columns || block.table.headers || [];
    const headers = [];
    for (const column of columns) headers.push(typeof column === 'object' ? column.label || column.key : column);
    const rows = [headers];
    for (const row of block.table.rows || []) {
      if (Array.isArray(row)) rows.push(row);
      else {
        const cells = [];
        for (const column of columns) cells.push(row?.[typeof column === 'object' ? column.key : column] ?? null);
        rows.push(cells);
      }
    }
    return { headers: headers.length ? 1 : 0, rows };
  }
  if (Array.isArray(block.rows?.headers)) return { headers: 1, rows: [block.rows.headers, ...(block.rows.rows || [])] };
  if (Array.isArray(block.rows) && block.rows.every(Array.isArray)) {
    let headers = Number.isInteger(block.header_rows) ? Math.max(0, Math.min(block.header_rows, block.rows.length)) : 0;
    if (block.header_rows === undefined) {
      for (const row of block.rows) { if (row.some(hasHeaderCell)) headers++; else break; }
      if (!headers && block.rows.length) headers = 1;
    }
    return { headers, rows: block.rows };
  }
  return { headers: 0, rows: [] };
}

/**
 * 서버 셀에 명시된 헤더 여부만 확인한다.
 * Args: cell(보고서 셀). Returns: 헤더 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function hasHeaderCell(cell) { return Boolean(cell?.hdr); }

/**
 * 서버가 지정한 표의 병합·결측·표시 문자열을 HTML에 안전하게 반영한다.
 * Args: block(표 블록). Returns: 표 HTML 또는 빈 문자열.
 * Raises: 없음. Side Effects: 없음.
 */
function tableMarkup(block) {
  const table = templateTable(block);
  if (!table.rows.length || !table.rows.some(hasCells)) return '';
  let html = '';
  for (let index = 0; index < table.rows.length; index++) {
    const tag = index < table.headers ? 'th' : 'td';
    let cells = '';
    for (const cell of table.rows[index]) {
      if (cell?.hide) continue;
      const col = Number.isInteger(cell?.colspan) ? Math.max(1, Math.min(100, cell.colspan)) : 1;
      const row = Number.isInteger(cell?.rowspan) ? Math.max(1, Math.min(100, cell.rowspan)) : 1;
      cells += `<${tag} colspan="${col}" rowspan="${row}">${esc(templateCell(cell))}</${tag}>`;
    }
    html += `<tr>${cells}</tr>`;
  }
  return `<div class="template-table-wrap"><table class="report-table template-table">${html}</table></div>`;
}

/**
 * 표 행에 표시할 셀이 있는지 확인한다.
 * Args: row(셀 배열). Returns: 셀 존재 여부.
 * Raises: 없음. Side Effects: 없음.
 */
function hasCells(row) { return Array.isArray(row) && row.length > 0; }

/**
 * 틀 블록의 수치·문장·항목을 업무 응답 그대로 표시한다.
 * Args: block(채운 블록), kind(저장 틀의 블록 종류).
 * Returns: 안전한 문서 섹션 HTML.
 * Raises: 없음. Side Effects: 없음. 저장 문구를 AI 판단으로 승격하지 않는다.
 */
function blockMarkup(block, kind) {
  let html = '';
  if (block.period) html += `<p class="report-caption">적용 기간 ${esc(block.period)}</p>`;
  if (block.missing) {
    const reason = Array.isArray(block.why || block.reasons) ? (block.why || block.reasons).map(templateCell).join(' · ') : templateCell(block.why || block.reasons || '');
    html += `<p class="template-warning">확인되지 않은 값이 있습니다. ${esc(reason)}</p>`;
  }
  if (block.text) html += kind === 'title' ? `<h3>${esc(block.text)}</h3>` : `<p class="report-text">${esc(block.text)}</p>`;
  const table = tableMarkup(block); html += table;
  if (!table && Array.isArray(block.rows) && block.rows.length) {
    let rows = '';
    for (const row of block.rows) rows += `<tr><th>${esc(row.name ?? row.label ?? '항목')}</th><td>${esc(row.missing ? '데이터 없음' : row.text ?? (row.won == null ? '데이터 없음' : `${row.won} 원`))}</td></tr>`;
    html += `<p class="report-caption">${kind === 'chart' ? '차트의 원본 수치' : '조회 항목'}</p><table class="report-table">${rows}</table>`;
  }
  if (Array.isArray(block.cards)) {
    let cards = '';
    for (const card of block.cards) {
      const formatted = card.text ?? card.value;
      cards += `<div><span>${esc(card.label)}</span><strong>${esc(card.missing ? '데이터 없음' : formatted ?? (card.won == null ? '데이터 없음' : `${card.won} 원`))}</strong>${card.unit && formatted != null ? `<small>${esc(card.unit)}</small>` : ''}${card.delta != null ? `<small>${esc(card.delta_label || '')} ${esc(templateCell(card.delta))}</small>` : ''}</div>`;
    }
    html += `<div class="template-cards">${cards}</div>`;
  }
  if (Array.isArray(block.items) && block.items.length) {
    let items = '';
    for (const item of block.items) items += `<li>${esc(templateCell(item))}</li>`;
    html += `<ul class="template-items">${items}</ul>`;
  }
  return `<section class="template-block">${html || '<p class="server-note">이 블록에 표시할 자료가 없습니다.</p>'}</section>`;
}

/**
 * 현재 분석 기준으로 채워진 저장 틀을 브라우저 문서로 렌더링한다.
 * Args: preview(검증된 template/basis/data/revision/warnings 응답), analysis(현재 분석).
 * Returns: 이스케이프된 보고서 HTML.
 * Raises: Error: 기준·버전·확정 출처·블록 연결이 일치하지 않을 때.
 * Side Effects: 없음. 서버 HTML 또는 SQL을 실행하지 않는다.
 */
export function templatePreviewMarkup(preview, analysis) {
  if (preview?.revision !== analysis.revision || String(preview.basis?.id) !== String(analysis.basis.id) || preview.basis?.year !== analysis.basis.year || preview.basis?.month !== analysis.basis.month || preview.data?.dataStatus !== 'CONFIRMED') throw new Error('보고서 틀의 기준과 현재 분석이 다릅니다. 같은 기준으로 다시 조회해 주세요.');
  const definitions = preview.template?.definition?.blocks;
  if (!Array.isArray(definitions) || !Array.isArray(preview.data.blocks)) throw new Error('보고서 블록 형식을 확인하지 못했습니다.');
  const kinds = new Map();
  for (const block of definitions) kinds.set(block.id, block.kind);
  let html = '';
  for (const block of preview.data.blocks) {
    if (!kinds.has(block.id)) throw new Error('저장 틀과 보고서 블록이 연결되지 않았습니다.');
    html += blockMarkup(block, block.kind || kinds.get(block.id));
  }
  let warnings = '';
  for (const warning of preview.warnings || []) warnings += `<li>${esc(readable(warning))}</li>`;
  return `<div class="eyebrow">STORED REPORT / MONTHLY DATA</div><h2>${esc(preview.template.name || '저장된 보고서')}</h2><p class="report-caption">${esc(preview.basis.year)}년 ${esc(preview.basis.month)}월 · ${esc(preview.basis.label)} · 자료 틀 v${esc(preview.template.version)} · 분석 버전 ${preview.revision}</p><p class="source-callout">확정 월의 자료를 저장된 틀에 채웠습니다. 연간 목표 시나리오와 기간·범위가 다릅니다.</p>${html || '<p class="empty-state">표시할 보고서 블록이 없습니다.</p>'}<h3>자료 범위와 확인할 조건</h3><ul>${warnings}</ul><p class="report-caption">조회 출처 ${esc(preview.source?.path || '')} · 내려받기는 같은 기준과 틀 버전으로 다시 조회합니다.</p>`;
}
