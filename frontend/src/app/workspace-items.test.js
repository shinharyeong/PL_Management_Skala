import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia } from 'pinia'
import { useAppStore } from './live-store.js'
import { syncWorkspace } from './workspace-items.js'

test('org tab counts items to request or with an arrived reply; waiting items stay in the cart',()=>{
  const store=useAppStore(createPinia())
  const selected=Array.from({length:8},(_,i)=>({id:String(i+1),status:'검토 완료',conditions:{rate:5}}))
  store.carts.F10=syncWorkspace(selected,selected,{})
  assert.equal(store.workspaces[0].count,8)
  const fresh=selected.map(item=>({...item,status:'소명 진행중',stateToken:'fresh'}))
  fresh[0].status='검토 필요'
  store.carts.F10=syncWorkspace(store.carts.F10,fresh,{})
  assert.equal(store.workspaces[0].count,1)
  assert.equal(store.carts.F10.length,8)
  assert.equal(store.carts.F10[1].conditions.rate,5)
  fresh[0].status='재검토 필요'
  store.carts.F10=syncWorkspace(store.carts.F10,fresh,{})
  assert.equal(store.workspaces[0].count,1)
  fresh[0].status='소명 승인 완료'
  store.carts.F10=syncWorkspace(store.carts.F10,fresh,{})
  assert.deepEqual(store.workspaces,[])
  assert.equal(store.carts.F10.length,7)
})

test('server requests can restore a lost tab while merely selected calculator rows cannot create one',()=>{
  const restored=syncWorkspace([],[{id:'1',status:'소명 진행중'},{id:'2',status:'재검토 필요'},{id:'3',status:'검토 완료'},{id:'4',status:'소명 승인 완료'}],{rate:10})
  assert.deepEqual(restored.map(item=>item.id),['1','2'])
  assert.ok(restored.every(item=>item.restored))
})

test('sending an explanation retains the workspace and never sends already waiting or completed items again',async()=>{
  const store=useAppStore(createPinia()),calls=[]
  store.carts.F10=[{id:'1',status:'검토 완료'},{id:'2',status:'소명 진행중'},{id:'3',status:'소명 승인 완료'}]
  store.reviewAction=async(org,rows,action)=>{
    calls.push({ids:rows.map(item=>item.id),action})
    store.carts[org]=store.carts[org].map(item=>item.id==='1'?{...item,status:'소명 진행중'}:item)
  }
  store.loadMonthly=async()=>{}
  store.refreshBadge=async()=>{}
  await store.sendExplanation('F10','차이 사유를 확인해 주세요.','2026-12-01T18:00')
  assert.deepEqual(calls,[{ids:['1'],action:'REQUEST_EXPLANATION'}])
  assert.deepEqual(store.workspaces,[])
  assert.deepEqual(store.carts.F10.map(item=>item.id),['1','2','3'])
  await assert.rejects(store.sendExplanation('F10','중복 요청','2026-12-01T18:00'),/새로 소명을 요청할 항목/)
  assert.equal(calls.length,1)
})
