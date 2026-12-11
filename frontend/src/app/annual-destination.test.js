import test from 'node:test'
import assert from 'node:assert/strict'
import {annualDestinationYear,annualDestinationMatches} from './annual-destination.js'
test('같은 관리 화면을 재사용해도 알림의 다음 해로 조회하고 같은 조직의 이전 요청은 열지 않는다',()=>{
 const target={year:2027,requestId:'39',organizationId:'4'}
 assert.equal(annualDestinationYear('notifications',null,2026),2026)
 assert.equal(annualDestinationYear('annual',target,2026),2027)
 assert.equal(annualDestinationMatches(target,{id:'27',year:2026}),false)
 assert.equal(annualDestinationMatches(target,{id:'39',year:2027}),true)
 assert.equal(annualDestinationMatches({...target,requestId:'40'},{id:'39',year:2027}),false)
})
test('홈 연도 목적지와 잘못된 연도를 구분하고 아카이브 기간은 바꾸지 않는다',()=>{
 assert.equal(annualDestinationYear('annual',{year:'2027'},2026),2027)
 assert.equal(annualDestinationMatches({year:2027},{id:'39',year:2027}),true)
 for(const year of [null,'oops',0,10000])assert.equal(annualDestinationYear('annual',{year},2026),2026)
 assert.equal(annualDestinationYear('organizations',{year:2027},2026),2026)
})
