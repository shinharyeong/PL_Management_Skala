import test from 'node:test'
import assert from 'node:assert/strict'
import {submissionReviewStatus,annualTargetStatus,annualProgressRows,organizationWorkflowStatus,notificationWorkflowStatus} from './review-status.js'
test('submission review result distinguishes pending, approved, rejected and superseded replies',()=>{
 assert.deepEqual(submissionReviewStatus({status:'PENDING'}),{label:'검토 필요',tone:'amber',done:false})
 assert.equal(submissionReviewStatus({status:'APPROVED'}).done,true)
 assert.equal(submissionReviewStatus({status:'REJECTED'}).label,'제출 대기')
 assert.equal(submissionReviewStatus({status:'REJECTED',displayStatus:'SUPERSEDED'}).label,'제출 대기')
 assert.equal(submissionReviewStatus(null).done,false)
})
test('annual status distinguishes unsent from dispatched requests without a submission',()=>{
 assert.equal(annualTargetStatus({selected:false,displayStatus:'WAITING'}).label,'요청 필요')
 assert.equal(annualTargetStatus({selected:true,displayStatus:'WAITING'}).label,'제출 대기')
 assert.equal(annualTargetStatus({selected:true,displayStatus:'OVERDUE'}).label,'제출 대기')
})
test('annual submission review, approval and resubmission statuses remain distinct',()=>{
 for(const status of ['PENDING','APPROVED','REJECTED']){
  const submission={status}
  assert.deepEqual(annualTargetStatus({selected:true,latestSubmission:submission}),submissionReviewStatus(submission))
 }
})
test('annual progress shows request-needed organizations before dispatch and omits unsent dates',()=>{
 const organizations=[{id:'13',name:'사업부13'}]
 const rows=annualProgressRows(organizations,undefined)
 assert.equal(rows.length,1)
 assert.equal(annualTargetStatus(rows[0]).label,'요청 필요')
 const unsent=annualProgressRows(organizations,[{organization:organizations[0],selected:false,requestedAt:'old',dueAt:'old'}])[0]
 assert.equal(unsent.requestedAt,null)
 assert.equal(unsent.dueAt,null)
 assert.deepEqual(annualProgressRows(organizations,[]),[])
})

test('sheet submission wait and explanation answer wait remain distinct across management and notifications',()=>{
 const states={WAITING:'제출 대기',ANSWER_WAITING:'소명 대기',REVIEW_NEEDED:'검토 필요',APPROVED:'승인 완료',REQUEST_NEEDED:'요청 필요'}
 for(const [workflowStatus,label] of Object.entries(states)){
  assert.equal(organizationWorkflowStatus({workflowStatus}).label,label)
  assert.equal(notificationWorkflowStatus({workflowStatus,type:'SUBMISSION'}).label,label)
 }
 assert.equal(organizationWorkflowStatus({selected:true,latestSubmission:{status:'PENDING'}}).label,'검토 필요')
 assert.equal(organizationWorkflowStatus({selected:true,latestSubmission:{status:'PENDING'},explanationStatus:'소명 진행중'}).label,'소명 대기')
})
