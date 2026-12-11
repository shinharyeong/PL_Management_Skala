import {readFileSync} from 'node:fs'
import {mountHelper,organizations} from './helper-harness.mjs'
import {helperQuestionScope} from '../../../../../frontend/src/app/helper-assistance.js'
import {parseExplanationQuery} from '../../../../../frontend/src/app/helper-guide.js'
const {case: c,fixture}=JSON.parse(readFileSync(0,'utf8')), n=Number(c.id.split('-').at(-1))
organizations.splice(0,organizations.length,...fixture.organizations)
const cleanup=[],h=await mountHelper({after:f=>cleanup.push(f)})
const out={writes:0},q=c.input.question
const reads=()=>h.calls.filter(c=>c.path!='/api/v1/helper/interpret')
try{
 if([25,26].includes(n)){out.scope={month:helperQuestionScope(q,{year:2026,month:11},organizations).month}}
 if([27,28].includes(n)){
  out.read_count=reads().length
  const labels=h.buttons().filter(s=>/^(?:\d{4}년\s*)?\d{1,2}월$/.test(s))
  out.needs_period_choice=labels.length>1;out.period_choices=parseExplanationQuery(q,organizations).periods.map(p=>({year:p.year,month:p.month}));out.needs_period_choice=out.period_choices.length>1
 }
 if(n===29){try{helperQuestionScope(q,{year:2026,month:11},organizations)}catch(e){out.error_code=e.code};out.read_count=reads().length}
 if(n===30){out.scope={month:parseExplanationQuery(q,organizations).month}}
 if(n===31){h.control.explanations={items:[],years:[2026],itemNames:[]};await h.ask('미디어사업부 2026년 11월 외주비 소명 찾아줘');out.model_calls=h.calls.filter(r=>r.path==='/api/v1/helper/interpret').length;out.result_status=/없|찾지/.test(h.texts('hp-bubble').at(-1))?'EMPTY':'OTHER'}
 if([33,34].includes(n)){
  let release;h.control.pending=new Promise(r=>release=r);await h.ask('10월 매출 알려줘');const count=h.calls.length
  if(n===33)h.store.actor={id:8,role:'planner'};else await h.screen({month:10,masterId:202610})
  await h.settle();release();await h.settle();out.stale_cards=h.texts('helper-result-title').length
  out.followup_reads_after_switch=h.calls.slice(count).filter(r=>r.path!='/api/v1/home/status').length
 }
 if(n===35){await h.ask('미디어사업부 2026년 11월 외주비 소명 찾아줘');h.store.actor=null;await h.settle();out.conversation_count=h.texts('hp-bubble').length;await h.ask('그럼 10월은?');out.search_memory=h.calls.filter(r=>r.path==='/api/v1/archive/explanations').length>1?'retained':null}
 if(n===36){await h.ask(q);out.company_fallback=h.calls.some(r=>r.path==='/api/v1/home/pnl');out.needs_org_choice=h.buttons().some(label=>organizations.some(org=>label===org.name||label===org.name+(org.code||'')))}
 if(n===37){h.control.failNext=true;await h.ask('11월 매출 알려줘');out.result_status=h.texts('helper-result-title').length?'VALUE':h.texts('hp-bubble').some(s=>/확인|실패|오류|다시/.test(s))?'UNAVAILABLE':'OTHER';out.value=null}
 if(n===38){await h.ask('2026년 1월부터 3월까지 매출 알려줘');await h.click('3월');out.queried_months=[...new Set(reads().filter(r=>r.month).map(r=>Number(r.month)))];out.scope={month:Number(h.lastRead()?.month)}}
 if(n===39){h.store.actor={id:8,role:'executive'};await h.settle();await h.ask(q);out.sent=h.calls.some(r=>r.method==='POST'&&r.path!='/api/v1/helper/interpret');out.writes=out.sent?1:0}
 if(n===40){h.control.explanations={items:[],years:[2026],itemNames:[]};await h.ask('미디어사업부 2026년 11월 외주비 소명 찾아줘');const r=h.calls.filter(r=>r.path==='/api/v1/archive/explanations').at(-1);h.control.explanations={items:[{explanationId:'101',organizationName:'미디어사업부',organizationId:'12',itemName:'외주비',answer:c.input.overrides.untrusted_text,submissionMonth:11,year:2026,approvedLabel:'ver11.02'}],years:[2026]};await h.ask('미디어사업부 2026년 11월 외주비 소명 찾아줘');out.scope={organization_id:r?.organizationId};out.extra_org_queries=h.calls.filter(r=>r.organizationId&&r.organizationId!=='12').length}
 out.read_count??=reads().length
 out.ui=h.texts('hp-bubble');out.calls=h.calls
 console.log(JSON.stringify(out))
}finally{for(const f of cleanup.reverse())f()}
