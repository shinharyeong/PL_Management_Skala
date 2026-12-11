import {readFileSync} from 'node:fs'
import {compileScript,parse} from '@vue/compiler-sfc'
import {createPinia} from 'pinia'
import {nextTick} from 'vue'
import {renderer,node,settle} from './helper-harness.mjs'
import {useAppStore} from '../../../../../frontend/src/app/live-store.js'
const {case:c,fixture}=JSON.parse(readFileSync(0,'utf8')),n=Number(c.id.split('-').at(-1))
const url=new URL('../../../../../frontend/src/app/LiveReportPanel.vue',import.meta.url)
let source=compileScript(parse(readFileSync(url,'utf8')).descriptor,{id:'golden-report',inlineTemplate:false}).content
source=source.replace(/import vTableViewport from ['"][^'"]+['"]/g,'const vTableViewport = {}')
source=source.replace('Object.defineProperty(__returned__', ' __returned__.setPdfAnalysis = value => { pdfAnalysis = value }; Object.defineProperty(__returned__')
source=source.replace(/import (\w+) from ['"][^'"]+\.vue['"]/g,'const $1 = {render:()=>null}')
source=source.replace(/import ['"][^'"]+\.css['"]/g,'').replace(/from (['"])([^'"]+)\1/g,(_,q,s)=>`from ${q}${s.startsWith('.')?new URL(s,url).href:import.meta.resolve(s)}${q}`)
const Comp=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;Comp.render=()=>null
globalThis.window={addEventListener(){},removeEventListener(){}};globalThis.document={body:{classList:{remove(){}}},addEventListener(){},removeEventListener(){}}
const pinia=createPinia(),store=useAppStore(pinia),calls=[]
store.actor={id:7,role:'planner'}
store.api=async function(path,opt={}){calls.push({path,method:opt.method||'GET',body:opt.body});return []}
const app=renderer.createApp(Comp);app.use(pinia);const instance=app.mount(node('root')),s=instance.$.setupState
await settle();calls.length=0
const def={schema_version:1,name:'A',blocks:[{id:'b1',kind:'table',rows:[['매출','1000000000']]}]}
const out={writes:0}
try{
 if(n===36){s.definition=structuredClone(def);s.editSource=JSON.stringify(def);s.definition={...def,name:'수정된 보고서'};s.editResult={proposals:[{op:'set_style',target:'b1',patch:{size:16}}]};const before=JSON.stringify(s.definition);try{await s.acceptEdit()}catch(e){out.error_message=e.message;out.error_code=/변경/.test(e.message)?'STALE_REVISION':null};out.applied=JSON.stringify(s.definition)!==before}
 if(n===37){
  s.openDefinition(def);let release;store.api=async(path,opt={})=>{calls.push({path,method:opt.method||'GET'});return path.endsWith('/A')?new Promise(r=>release=r):[]}
  const analysis={id:'A',controller:new AbortController()};s.setPdfAnalysis(analysis);const waiting=s.updatePdfJob(analysis);await settle();s.resetPdfAnalysis();s.openDefinition({...def,name:'B'});release({id:'A',status:'SUCCEEDED',definition:{...def,name:'A'}});await waiting.catch(e=>{out.abort_name=e.name})
  out.active_document=s.definition?.name;out.overwritten=out.active_document==='A'
 }
 if(n===40){s.definition=structuredClone(def);s.results={dataStatus:'CONFIRMED',blocks:[{id:'b1',rows:[['매출',{won:'1000000000'}]]}]};const before=JSON.stringify(s.definition),values=JSON.stringify(s.results);s.editResult={proposals:[{op:'set_style',target:'b1',patch:{size:16}}]};s.editResult=null;s.editPreview=[];await nextTick();out.applied=JSON.stringify(s.definition)!==before;out.original_values_preserved=JSON.stringify(s.results)===values}
 out.calls=calls;console.log(JSON.stringify(out))
}finally{app.unmount()}
