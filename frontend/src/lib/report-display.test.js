import test from 'node:test'
import assert from 'node:assert/strict'
import { axisLabel, chartUnit, reportBodyCell, reportChartModel, reportTableModel, waterfallAxisMin } from './report-display.js'

test('PDF 병합 머리의 좌표와 두 줄 헤더, 본문 정밀 문자열을 유지한다', () => {
  const data = {header_rows:2, rows:[[{text:'항목',hdr:true,rowspan:2},{text:'실적',hdr:true,colspan:2},{hide:true}], [{hide:true},{text:'당월',hdr:true},{text:'누계',hdr:true}], ['매출','123456789012345678901234567890.000001',null]]}
  const model = reportTableModel(data)
  assert.equal(model.headers.length,2)
  assert.deepEqual(model.headers[0].map(cell=>[cell.key,cell.rowspan,cell.colspan]),[[0,2,1],[1,1,2]])
  assert.deepEqual(model.headers[1].map(cell=>cell.key),[1,2])
  assert.equal(model.rows[0].cells[1],'123456789012345678901234567890.000001')
  assert.equal(model.rows[0].cells[2],null)
})

test('SQL 객체 행에서 0과 누락값을 구별하고 헤더 없는 표를 지원한다', () => {
  const model=reportTableModel({table:{columns:[{key:'a',label:'매출'}, {key:'b',label:'비용'}],rows:[{a:0}]}})
  assert.deepEqual(model.rows[0].cells,[0,null])
  assert.deepEqual(reportTableModel({header_rows:0,rows:[[0,null]]}).rows[0].cells,[0,null])
  assert.equal(reportTableModel({rows:[]}).width,0)
})

test('본문 병합과 숨김 셀을 같은 좌표에 전달한다', () => {
  const row={cells:[{text:'합계',colspan:2,rowspan:3},{hide:true}]}
  assert.deepEqual(reportBodyCell(row,0),{colspan:2,rowSpan:3})
  assert.deepEqual(reportBodyCell(row,1),{colspan:1,rowSpan:1,style:{display:'none'}})
})

test('차트는 원문 금액을 보존하며 누락값을 0으로 만들지 않는다', () => {
  const block={chart_type:'waterfall',rows:[{name:'매출',won:'9007199254740993',text:'9,007,199,254,740,993원'},{name:'비용',won:'-10',text:'-10원'},{name:'미정',won:null},{name:'영',won:'0',text:'0원'}]}
  const before=JSON.stringify(block),model=reportChartModel(block)
  assert.equal(model.rows[0].text,'9,007,199,254,740,993원')
  assert.equal(model.rows[0].won,'9007199254740993')
  assert.equal(model.values[2],null)
  assert.equal(model.rows[3].text,'0원')
  assert.equal(JSON.stringify(block),before)
  assert.equal(reportChartModel({chart_type:'donut',rows:[]}).type,'doughnut')
})

test('브리지 차트는 시작·끝 합계를 0부터 그리고 중간 차이만 이어 쌓는다', () => {
  const model=reportChartModel({chart_type:'waterfall',rows:[{name:'계획',won:'100',type:'total'},{name:'매출 차이',won:'10',type:'delta'},{name:'비용 영향',won:'-30',type:'delta'},{name:'실적',won:'80',type:'total'}]})
  assert.deepEqual(model.values,[[0,100],[100,110],[110,80],[0,80]])
})

test('지표별 계획·실적은 여러 계열 막대로, 도넛·브리지는 한 계열로 둔다', () => {
  const datasets=[{label:'계획',rows:[{name:'매출',won:'5',text:'5'}]},{label:'실적',rows:[{name:'매출',won:'6',text:'6'}]}]
  const grouped=reportChartModel({chart_type:'bar',rows:datasets[0].rows,datasets})
  assert.equal(grouped.sets.length,2)
  assert.deepEqual(grouped.sets[1].values,[6])
  assert.equal(reportChartModel({chart_type:'donut',rows:datasets[0].rows,datasets}).sets,null)
})

test('브리지 축은 합계가 크고 증감이 작을 때만 0이 아닌 곳에서 시작한다', () => {
  const rows = [{ won: '193600000000', type: 'total' }, { won: '-5500000000', type: 'delta' }, { won: '-2300000000', type: 'delta' }, { won: '185800000000', type: 'total' }]
  const min = waterfallAxisMin(rows)
  assert.ok(min > 150e9 && min < 185.8e9)                                  // 가장 낮은 수준(185.8B)보다 아래, 0보다 훨씬 위
  assert.equal(waterfallAxisMin([{ won: '100', type: 'total' }, { won: '-80', type: 'delta' }, { won: '20', type: 'total' }]), undefined)   // 증감이 합계만큼 크면 0부터
  assert.equal(waterfallAxisMin([{ won: '-5', type: 'total' }, { won: '3', type: 'delta' }]), undefined)
  assert.equal(waterfallAxisMin([]), undefined)
  const model = reportChartModel({ chart_type: 'waterfall', rows })
  assert.equal(model.axisMin, min)
})

test('축 눈금은 원 단위 값을 블록 단위(기본 억)로 보여 준다', () => {
  assert.equal(axisLabel('160000000000', chartUnit({})), '1,600억')
  assert.equal(axisLabel(-1500000000, chartUnit({ unit: '억원' })), '-15억')
  assert.equal(axisLabel(2500000, chartUnit({ unit: '백만원' })), '2.5백만원')
  assert.equal(axisLabel('x', chartUnit({})), '')
})

/** 실제 PrimeVue 렌더링에서 상위 rowspan 속성이 본문 병합을 덮지 않는지 검증한다.
 * Args: 없음. Returns: Promise<void>. Raises: 컴파일·렌더링·검증 실패.
 * Side Effects: 소스 파일을 읽어 메모리에서만 SFC와 HTML을 생성한다.
 */
test('실제 PrimeVue DataTable은 머리와 본문의 세로·가로 병합 및 정밀 금액을 렌더링한다', async () => {
  const { readFile } = await import('node:fs/promises')
  const { parse, compileScript } = await import('@vue/compiler-sfc')
  const { createSSRApp } = await import('vue')
  const { renderToString } = await import('@vue/server-renderer')
  const { default: PrimeVue } = await import('primevue/config')
  const filename = new URL('../components/ReportDataTable.vue', import.meta.url)
  const { descriptor } = parse(await readFile(filename, 'utf8'), { filename: filename.pathname })
  let code = compileScript(descriptor, { id: 'report-merge-regression', inlineTemplate: true }).content
  code = code.replace(/from (['"])([^'"]+)\1/g, (_, quote, specifier) => `from ${quote}${specifier.startsWith('.') ? new URL(specifier, filename).href : import.meta.resolve(specifier)}${quote}`)
  const component = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default
  const data = { header_rows: 2, rows: [
    [{ text: '손익 항목', hdr: true, rowspan: 2 }, { text: '금액', hdr: true, colspan: 2 }, { hide: true }],
    [{ hide: true }, { text: '계획', hdr: true }, { text: '실적', hdr: true }],
    [{ text: '국내', rowspan: 2 }, '9007199254740993.000001', '0'],
    [{ hide: true }, { text: '자료 없음', colspan: 2 }, { hide: true }],
  ] }
  const html = await renderToString(createSSRApp(component, { data }).use(PrimeVue))
  const header = html.match(/<thead[\s\S]*?<\/thead>/)[0]
  const body = html.match(/<tbody[\s\S]*?<\/tbody>/)[0]
  assert.match(header, /<th[^>]*rowspan="2"/)
  assert.match(header, /<th[^>]*colspan="2"/)
  assert.match(body, /<td[^>]*rowspan="2"/)
  assert.match(body, /<td[^>]*colspan="2"/)
  assert.equal((body.match(/display:none/g) || []).length, 2)
  assert.ok(body.includes('9007199254740993.000001'))
  assert.match(body, />0<!--/)
  assert.equal((header.match(/<th\b/g) || []).length, 4)
})

/** 반복 부모의 key=0이 조건부 헤더 그룹과 충돌하지 않는지 PrimeVue 수집기로 확인한다.
 * Args: 없음. Returns: Promise<void>. Raises: 소스 읽기·열 수 검증 실패.
 * Side Effects: 컴포넌트 소스 읽기와 메모리 VNode 구성만 수행한다.
 */
test('반복 부모 key=0에서 헤더 그룹이 본문 열을 중복 등록하지 않는다', async () => {
  const { readFile } = await import('node:fs/promises')
  const { HelperSet } = await import('@primevue/core/utils')
  const source = await readFile(new URL('../components/ReportDataTable.vue', import.meta.url), 'utf8')
  const groupKey = source.match(/<PColumnGroup\b[^>]*\bkey="([^"]+)"/)?.[1]
  assert.ok(groupKey, '조건부 그룹은 반복 부모와 구별되는 명시적 키가 필요합니다.')
  const parent = { vnode: { key: 0 }, parent: null }
  const registered = [], body = []
  for (let column = 0; column < 3; column++) {
    const vnode = { type: { name: 'Column' }, key: column }
    body.push(vnode); registered.push({ vnode, parent })
  }
  const helpers = new HelperSet({ type: 'Column', init: registered })
  /** 실제 헤더 키로 등록된 본문 열 목록을 읽는다.
   * Args: key 그룹 키. Returns: 수집된 본문 VNode. Raises: 없음. Side Effects: 없음.
   */
  function columns(key) {
    /** 헤더 그룹과 본문 열을 실제 슬롯 형태로 반환한다.
     * Args: 없음. Returns: VNode 목록. Raises: 없음. Side Effects: 없음.
     */
    function slotChildren() { return [{ type: { name: 'ColumnGroup' }, key }, ...body] }
    return helpers.get(null, { default: slotChildren })
  }
  assert.equal(columns(0).length, 6, '이전 암시적 key=0 조건에서 중복을 재현합니다.')
  assert.equal(columns(groupKey).length, 3)
})
