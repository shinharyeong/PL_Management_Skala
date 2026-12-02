import {test} from 'node:test'
import assert from 'node:assert/strict'
import {submissionGapCriteria,submissionGapLabel} from './submission-gap-criteria.js'
test('request criteria keep exact won and communicate AND without hidden defaults',()=>{
 const criteria=submissionGapCriteria({rateEnabled:true,rate:'5',amountEnabled:true,minimum:'10000000'})
 assert.deepEqual(criteria,{percentEnabled:true,percent:'5',amountEnabled:true,amount:'10000000'})
 assert.match(submissionGapLabel(criteria),/모두 충족/)
 assert.match(submissionGapLabel(criteria),/10,000,000원/)
 assert.throws(()=>submissionGapCriteria({rateEnabled:false,amountEnabled:false}))
 assert.match(submissionGapLabel(null),/기존 요청/)
})
