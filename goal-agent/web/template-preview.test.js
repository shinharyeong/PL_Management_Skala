import test from 'node:test';
import assert from 'node:assert/strict';
import { templateCell, templateTable, templatePreviewMarkup } from './template-preview.js';

/**
 * 현재 분석과 실제 계약 형식의 보고서 응답을 준비한다.
 * Args: 없음. Returns: 분석과 저장 틀 미리보기 대역.
 * Raises: 없음. Side Effects: 없음.
 */
function fixture() {
  const basis = { id: '29', year: 2026, month: 11, label: 'master_ver11.01' };
  return { analysis: { basis, revision: 4 }, preview: { revision: 4, basis, template: { id: '3', name: '월간 검토', version: 1, definition: { blocks: [{ id: 'table', kind: 'metric_table' }, { id: 'cards', kind: 'numbercard' }, { id: 'text', kind: 'paragraph' }] } }, data: { dataStatus: 'CONFIRMED', blocks: [
    { id: 'table', rows: [[{ text: '항목', hdr: true }, { text: '금액', hdr: true }], [{ text: '실제 영' }, { text: '0', missing: false }], [{ text: '미확인' }, { text: '0', missing: true }]] },
    { id: 'cards', cards: [{ label: '영업이익', value: '12.3', won: '1230000000', unit: '억원', delta_label: '계획', delta: '+0.1', missing: false }] },
    { id: 'text', text: '<img src=x onerror="bad()"> 저장된 작성자 문구' },
  ] }, warnings: ['월간 자료'], source: { path: '/api/v1/report/data' } } };
}

/**
 * 보고서 결측과 실제 0, 서버 표시 금액과 원문을 구분하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function missingAndMoneyPreserved() {
  const { analysis, preview } = fixture();
  const html = templatePreviewMarkup(preview, analysis);
  assert.equal(templateCell({ text: '0', missing: true }), '데이터 없음');
  assert.equal(templateCell({ text: '0', missing: false }), '0');
  assert.equal(templateCell('9007199254740993.125'), '9007199254740993.125');
  assert.ok(html.includes('12.3')); assert.ok(html.includes('억원')); assert.ok(!html.includes('1230000000 원'));
  assert.ok(html.includes('데이터 없음')); assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img')); assert.ok(html.includes('연간 목표 시나리오와 기간·범위가 다릅니다'));
}
test('보고서 틀의 결측·실제 0·서버 단위·원문 escaping을 보존한다', missingAndMoneyPreserved);

/**
 * 열 key가 있는 서버 표를 정확한 순서로 연결하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function tableColumnsFollowContract() {
  const result = templateTable({ table: { columns: [{ key: 'org', label: '조직' }, { key: 'amount', label: '원 금액' }], rows: [{ amount: '9007199254740993.12', org: 'A사업부' }] } });
  assert.deepEqual(result, { headers: 1, rows: [['조직', '원 금액'], ['A사업부', '9007199254740993.12']] });
  assert.equal(templateTable({ header_rows: 0, rows: [['본문']] }).headers, 0);
}
test('보고서 서버 표의 열 순서와 명시적 헤더 수를 보존한다', tableColumnsFollowContract);

/**
 * 다른 분석 기준과 출처 미확정 문서를 거부하는지 확인한다.
 * Args: 없음. Returns: 없음. Raises: assertion 오류. Side Effects: 없음.
 */
function mismatchedPreviewRejected() {
  const { analysis, preview } = fixture();
  /**
   * 다른 기준으로 바뀐 미리보기를 검증한다.
   * Args: 없음. Returns: 없음. Raises: 기준 불일치. Side Effects: 없음.
   */
  function changed() { templatePreviewMarkup(preview, analysis); }
  preview.revision = 3; assert.throws(changed, /기준/);
  preview.revision = 4; preview.data.dataStatus = 'PROVISIONAL'; assert.throws(changed, /기준/);
}
test('틀 미리보기의 다른 revision과 잠정 자료를 확정 문서로 표시하지 않는다', mismatchedPreviewRejected);
