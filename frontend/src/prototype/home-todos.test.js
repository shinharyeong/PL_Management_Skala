import test from 'node:test'
import assert from 'node:assert/strict'
import {homeTodoItems,homeTodoDestination,annualWorkYears,annualFocusYear,annualTodoItems} from './home-todos.js'
test('todos hide zero counts and prioritize annual work while keeping correct destinations',()=>{
 const rows=homeTodoItems([{key:'REQUEST_NEEDED',count:0},{key:'REVIEW_NEEDED',count:2}], [{key:'REQUEST_NEEDED',count:1},{key:'NOT_SUBMITTED',count:0}])
 assert.deepEqual(rows.map(r=>[r.scope,r.key]),[['ANNUAL','REVIEW_NEEDED'],['MONTHLY','REQUEST_NEEDED']])
 assert.deepEqual(rows.map(homeTodoDestination),['annual','monthly-request'])
 assert.equal(homeTodoDestination({scope:'ANNUAL',key:'REQUEST_NEEDED'}),'annual-request')
 assert.deepEqual(homeTodoItems(undefined,[]),[])
})

test('올해 확정 + 다음 해 수집 중이면 다음 해 연간 업무를 보여 준다(#135)', () => {
  const requests=[{year:2026},{year:2027},{year:2025}]
  assert.deepEqual(annualWorkYears(requests,2026),[2026,2027])
  assert.deepEqual(annualWorkYears([],2026),[2026])
  const byYear=[{year:2026,items:[{key:'REQUEST_NEEDED',count:0},{key:'REVIEW_NEEDED',count:0}]},
    {year:2027,items:[{key:'REQUEST_NEEDED',count:1,label:'연간 계획 제출 요청'},{key:'NOT_SUBMITTED',count:5,label:'연간 계획 미제출'},{key:'REVIEW_NEEDED',count:3,label:'연간 계획 검토 필요 조직'}]}]
  assert.equal(annualFocusYear(byYear,2026),2027)
  const rows=annualTodoItems(byYear,2026)
  assert.deepEqual(rows.map(row=>[row.year,row.key,row.label]),[[2027,'NOT_SUBMITTED','2027년 연간 계획 미제출'],[2027,'REVIEW_NEEDED','2027년 연간 계획 검토 필요 조직']])
})

test('두 연도 모두 진행 중이면 이른 연도를 진행 카드에, 할 일은 둘 다 보여 준다', () => {
  const byYear=[{year:2026,items:[{key:'REVIEW_NEEDED',count:1,label:'검토'}]},{year:2027,items:[{key:'NOT_SUBMITTED',count:2,label:'미제출'}]}]
  assert.equal(annualFocusYear(byYear,2026),2026)
  assert.deepEqual(annualTodoItems(byYear,2026).map(row=>row.label),['검토','2027년 미제출'])
  assert.equal(annualFocusYear([{year:2026,items:[]}],2026),2026)
})
