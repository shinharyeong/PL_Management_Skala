import test from 'node:test'
import assert from 'node:assert/strict'
import {createPinia,setActivePinia} from 'pinia'
import {usePrototypeStore} from './live-store.js'
import {businessConfirmation,settleBusinessConfirmation} from './business-confirm.js'
function setup(){
 setActivePinia(createPinia())
 const store=usePrototypeStore(),sent=[]
 store.organizations=[{id:'1',name:'미디어사업부'}];store.activeOrg='1'
 store.api=async(path,options)=>{if(options?.method==='POST')sent.push({path,body:options.body});return {}}
 store.loadGap=async()=>{}
 return {store,sent}
}
test('항목 승인 취소는 서버 상태를 바꾸지 않는다',async()=>{
 const {store,sent}=setup()
 const pending=store.reviewAction('1',[{id:'2',name:'일반광고비',stateToken:'t'}],'APPROVE')
 const rejected=assert.rejects(pending,{name:'AbortError'})
 assert.equal(sent.length,0)
 assert.ok(businessConfirmation.value.details.some(d=>d.value==='일반광고비'))
 settleBusinessConfirmation(false);await rejected
 assert.equal(sent.length,0)
})
test('소명 요청은 확인한 뒤 한 번만 전송한다',async()=>{
 const {store,sent}=setup()
 const pending=store.reviewAction('1',[{id:'2',name:'일반광고비',stateToken:'t'}],'REQUEST_EXPLANATION',{dueAt:'2099-01-01T00:00:00Z',message:'발생 원인 확인'})
 assert.equal(sent.length,0)
 settleBusinessConfirmation(true);await pending
 assert.equal(sent.length,1);assert.equal(sent[0].body.action,'REQUEST_EXPLANATION')
})
test('확인 중 검토 항목이 바뀌면 다른 항목에 수락을 보내지 않는다',async()=>{
 const {store,sent}=setup()
 store.activeReviewId='2';store.reviewDetail={stateToken:'t',path:'매출 / 제휴상품',explanations:[{round:2}]}
 const pending=store.decideExplanation('2','ACCEPT','확인')
 const rejected=assert.rejects(pending,/검토 항목이 변경/)
 store.activeReviewId='3';store.reviewDetail={stateToken:'other'}
 settleBusinessConfirmation(true);await rejected
 assert.equal(sent.length,0)
})
