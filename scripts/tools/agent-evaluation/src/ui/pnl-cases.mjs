import {readFileSync} from 'node:fs'
const {case:c}=JSON.parse(readFileSync(0,'utf8')),n=Number(c.id.split('-').at(-1))
const url=new URL('../../../../../goal-agent/web/app-workspace.test.js',import.meta.url)
let source=readFileSync(url,'utf8').replace("import test from 'node:test';","const tests=[];function test(name,fn){tests.push({name,fn})}")
source=source.replace(/from (['"])(\.\/[^'"]+)\1/g,(_,q,s)=>`from ${q}${new URL(s,url).href}${q}`)
source=source.replaceAll('import.meta.url',JSON.stringify(url.href))
source+=`\nconst out={writes:0};
if(${n}===26){const h=harness();h.app.state.actor={id:'1',role:'PLANNER'};h.document.getElementById('intentInput').value='이번 달 영업이익 보여줘';h.document.emit('submit',h.document.getElementById('intentForm'));await nextTurn();out.needs_master_choice=/확정 기준본을 선택/.test(h.document.getElementById('connectionMessage').textContent);out.read_count=h.calls.length;}
if(${n}===33){const h=harness(),data=preparePnlHome(h),waiting=deferred();const response=financialAnswerRun();queueFinancialAnswer(h,response,waiting.promise);const polling=h.app.pollRun();h.app.state.epoch+=1;h.app.state.run=null;h.app.state.analysis={...h.app.state.analysis,basis:{...data.previousBasis,label:'m11.02',month:11}};waiting.resolve(response);await polling;out.stale_answers=agentMessageBodies(h).length;out.source_version=h.app.state.analysis.basis.label;}
console.log(JSON.stringify(out));`
await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
