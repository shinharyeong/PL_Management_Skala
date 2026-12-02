import test from 'node:test'
import assert from 'node:assert/strict'
import {createPinia} from 'pinia'
import {useAppStore} from './live-store.js'

test('explicit archiving persists only the chosen notification and refreshes its badge',async()=>{
 const store=useAppStore(createPinia()),calls=[]
 store.api=async(path,options)=>{calls.push({path,options})}
 let refreshed=0;store.refreshBadge=async()=>{refreshed++}
 await store.archiveNotification('42')
 assert.deepEqual(calls,[{path:'/api/v1/notifications/read',options:{method:'POST',body:{ids:['42']}}}])
 assert.equal(refreshed,1)
})
test('failed archive is reported and does not pretend the badge changed',async()=>{
 const store=useAppStore(createPinia())
 store.api=async()=>{throw new Error('연결 실패')}
 store.refreshBadge=async()=>assert.fail('must not refresh after a failed archive')
 await assert.rejects(store.archiveNotification('42'),/연결 실패/)
})
test('a submission decision does not silently archive notifications',async()=>{
 const store=useAppStore(createPinia()),calls=[]
 store.api=async(path)=>{calls.push(path);return {status:'APPROVED'}}
 store.refreshBadge=async()=>{}
 await store.decideSubmission({id:'7',stateToken:'token'},'APPROVE','',[],{confirmed:true})
 assert.deepEqual(calls,['/api/v1/submissions/7/decisions'])
})

test('unarchive persists only the chosen notification and refreshes the badge',async()=>{
 const store=useAppStore(createPinia()),calls=[]
 store.api=async(path,options)=>{calls.push({path,options})}
 let refreshed=0;store.refreshBadge=async()=>{refreshed++}
 await store.unarchiveNotification('42')
 assert.deepEqual(calls,[{path:'/api/v1/notifications/unread',options:{method:'POST',body:{ids:['42']}}}])
 assert.equal(refreshed,1)
})
