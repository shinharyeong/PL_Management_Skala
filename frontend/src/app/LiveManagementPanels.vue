<script setup>
import vTableViewport from './table-viewport.js'
import {ref,watch,computed,nextTick,onMounted,onBeforeUnmount} from 'vue'
import {useRoute,useRouter} from 'vue-router'
import {helperTarget,helperTargetFresh,settleHelperTarget} from './helper-target.js'
import {archiveTargetFromQuery} from './helper-guide.js'
import {useAppStore} from './live-store.js'
import {useHelperScreenContext} from './helper-context.js'
import {seoulPeriod,seoulDeadline} from './domain.js'
import {saveFile} from './live-api.js'
import {versionLabel,dateTime as tableDateTime} from './presentation.js'
import copy from './copy-text.js'
import {revealOrganization} from './reveal-organization.js'
import {annualTargetStatus} from './review-status.js'
import {annualDestinationYear,annualDestinationMatches} from './annual-destination.js'
import LiveNotifications from './LiveNotifications.vue'
import SubmissionWorkbookViewer from '../components/SubmissionWorkbookViewer.vue'
import PButton from 'primevue/button'
import PCard from 'primevue/card'
import PCheckbox from 'primevue/checkbox'
import PColumn from 'primevue/column'
import PDataTable from 'primevue/datatable'
import PDialog from 'primevue/dialog'
import PInputNumber from 'primevue/inputnumber'
import PInputText from 'primevue/inputtext'
import PSelect from 'primevue/select'
import PTag from 'primevue/tag'
import PTextarea from 'primevue/textarea'
import './management.css'
import './management-live.css'
import './organization-tables.css'
const props=defineProps({page:String}),emit=defineEmits(['navigate']),store=useAppStore(),route=useRoute(),router=useRouter()
const year=ref(store.notificationTarget?.year||seoulPeriod().year),archiveYear=ref(seoulPeriod().year),month=ref(seoulPeriod().month)
const recipients=ref([]),due=ref(''),message=ref('연간 계획을 작성해 제출해 주세요.'),expanded=ref(''),reply=ref(null),comment=ref(''),formError=ref('')
const annualMasters=ref(null),annualMasterError=ref('')
const masterLoading=ref(false)
const archiveView=ref('organization')
const archiveTitle=computed(()=>archiveView.value==='monthly-master'?'월별 취합본':archiveView.value==='annual-master'?'연간 취합본':selectedOrg.value?.name||'조직을 선택해 주세요')
const org=ref(''),orgSearch=ref(''),archive=ref(null),changeHistory=ref(null),selectedVersion=ref(''),masters=ref([]),openMaster=ref(null),openAnnual=ref(null),archiveLoading=ref(false)
const visibleOrganizations=computed(()=>store.organizations.filter(o=>(o.name+' '+o.code).toLowerCase().includes(orgSearch.value.toLowerCase())))
const selectedOrg=computed(()=>store.organizations.find(o=>o.id===org.value))
const acceptedCount=computed(()=>store.annualRows.filter(t=>t.latestSubmission?.status==='APPROVED').length)
const allRecipients=computed({get:()=>!!store.organizations.length&&recipients.value.length===store.organizations.length,set:value=>recipients.value=value?store.organizations.map(o=>o.id):[]})
const expandedAnnualRows=computed(annualExpansion)
const archiveChanges=computed(flattenArchiveChanges)
// 셀장고 헬퍼 바로가기: focusExplanation 강조할 소명 ID, archiveFocus 'row'(소명 행)·'version'(승인본만), archiveNotice 안내
const focusExplanation=ref(null),archiveFocus=ref(''),archiveNotice=ref(''),orgReady=ref(false)
let targetGeneration=0
const archiveRoot=ref(null),archiveStickyTop=ref(100),archivePanelHeight=ref(640)
let archiveHeaderObserver
function measureArchive(){if(archiveRoot.value)archivePanelHeight.value=Math.max(280,window.innerHeight-Math.max(archiveStickyTop.value,archiveRoot.value.getBoundingClientRect().top)-24)}
watch(archiveRoot,measureArchive,{flush:'post'})
onMounted(()=>window.addEventListener('resize',measureArchive))
onBeforeUnmount(()=>window.removeEventListener('resize',measureArchive))
onMounted(()=>{const header=document.querySelector('.topbar');if(header){archiveHeaderObserver=new ResizeObserver(()=>{archiveStickyTop.value=header.getBoundingClientRect().height+24;measureArchive()});archiveHeaderObserver.observe(header)}})
onBeforeUnmount(()=>archiveHeaderObserver?.disconnect())
const archiveMonths=Array.from({length:12},(_,i)=>({label:(i+1)+'월',value:i+1}))
const archiveMaxYear=seoulPeriod().year+1
// 연도 선택: 기본(전년·올해·내년)에 서버에서 확인한 실제 승인본 연도와 현재 선택 연도를 합친다. 특정 연도를 코드에 고정하지 않는다.
const knownYears=ref([])
const archiveYears=computed(()=>[...new Set([seoulPeriod().year-1,seoulPeriod().year,archiveMaxYear,...knownYears.value,archiveYear.value].filter(validYear))].sort((a,b)=>a-b).map(value=>({label:value+'년',value})))
/** 승인된 소명이 있는 제출 연도를 읽어 연도 선택에 더한다. Raises: 없음(실패하면 기본 연도만 쓴다). Side Effects: 읽기 전용 HTTP 요청. */
async function loadArchiveYears(){try{const result=await store.api('/api/v1/archive/explanations?limit=1');knownYears.value=[...new Set([...knownYears.value,...(result.years||[])])]}catch{/* 기본 연도만 쓴다 */}}
const dateTime=value=>value?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)):'—'
/** 연간 제출 한 건의 전체 이력: 요청 발송과 제출본별 제출·재요청·재제출·승인을 시간순으로 모은다.
 * 승인 이벤트의 label은 월간용 ver 이름이라, 직전 제출본 이름을 그대로 쓴다.
 */
function annualHistory(target,detail){
 const items=target.requestedAt?[{at:target.requestedAt,text:'연간 계획 제출 요청 발송'}]:[]
 let last=''
 for(const e of detail?.history||[]){
  const who=e.actor?.name?' · '+e.actor.name:''
  if(e.event==='SUBMITTED'||e.event==='RESUBMITTED'){last=e.label||'';items.push({at:e.at,text:`${last} ${e.event==='SUBMITTED'?'제출':'재제출'}${who}`})}
  else if(e.event==='RESUBMIT_REQUESTED')items.push({at:e.at,text:`${e.label||last} 재요청${who}`})
  else if(e.event==='APPROVED')items.push({at:e.at,text:`${last} 승인${who}`})
 }
 return items.filter(i=>i.at).sort((a,b)=>new Date(a.at)-new Date(b.at))
}
const annualLoading=ref(false)
const annualDataYear=ref(null)
let masterGeneration=0,generation=0,archiveGeneration=0,replyGeneration=0,changeGeneration=0,disposed=false
onBeforeUnmount(()=>{disposed=true;masterGeneration++;generation++;archiveGeneration++;replyGeneration++;changeGeneration++})
/** 선택 화면·유효 연도의 연간 계획 또는 조직 목록을 조회한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 오류는 store에 안내한다.
 * Side Effects: 서버 조회와 화면 목록 초기화. 이전 조회 응답은 세대 번호로 차단한다.
 */
async function load(){
 const destinationYear=annualDestinationYear(props.page,store.notificationTarget,year.value)
 if(destinationYear!==year.value){generation++;replyGeneration++;year.value=destinationYear;return}
 const g=++generation;replyGeneration++
 expanded.value='';reply.value=null;formError.value=''
 if(props.page.startsWith('annual')&&!validYear(year.value))return
 try{
  if(props.page.startsWith('annual')){
   annualLoading.value=true
   try{await store.loadAnnual(year.value);if(g===generation)annualDataYear.value=year.value}finally{if(g===generation)annualLoading.value=false}
   if(g!==generation)return
   recipients.value=store.organizations.map(o=>o.id)
   const target=store.notificationTarget
   if(props.page==='annual'&&target&&!annualDestinationMatches(target,store.annualRequest?.request)){store.notificationTarget=null;store.error='해당 연간 계획 요청을 확인할 수 없습니다.';return}
   if(props.page==='annual'&&target?.organizationId){const row=store.annualRows.find(t=>t.organization.id===target.organizationId);if(row){if(expanded.value===row.organization.id)await openRow(row);await revealOrganization('annual-org-'+row.organization.id,()=>g===generation&&props.page==='annual',expanded.value===row.organization.id?undefined:()=>openRow(row))}store.notificationTarget=null}
   // 홈 To Do에서 연도만 넘긴 경우(#135): 연도는 화면에 반영했으니 비워 다음 진입에 남지 않게 한다
   else if(props.page==='annual'&&target&&!target.organizationId)store.notificationTarget=null
  }
  if(props.page==='organizations'){
   orgReady.value=false
   await store.loadOrganizations();if(g!==generation)return
   loadArchiveYears()
   const target=pendingArchiveTarget()
   // 헬퍼·새로고침으로 목적지가 정해진 경우 그 조직·연월을 먼저 연다. 아니면 기존 기본 조회.
   if(target){org.value=target.org;archiveYear.value=target.year;month.value=target.month;knownYears.value=[...new Set([...knownYears.value,target.year])]}
   else org.value ||=store.organizations[0]?.id||''
   await Promise.all([loadArchive(),loadArchiveMasters()]);if(g!==generation)return
   orgReady.value=true
   if(target)await applyArchiveTarget(target,{loaded:true})
  }
 }catch(e){if(g===generation)store.error=e.message}
}
watch([()=>props.page,year],load,{immediate:true})
watch(formError,message=>{if(message)store.notify(message,'error')})
async function openRow(target){
 // 바로 펼치고, 회신을 불러오는 동안은 같은 자리에 스켈레톤을 보여 준다.
 const g=++replyGeneration
 expanded.value=target.organization.id;reply.value=null;comment.value=''
 if(!target.latestSubmission)return
 const result=await store.api('/api/v1/submissions/'+target.latestSubmission.id)
 if(g!==replyGeneration)return
 reply.value=result;comment.value=result?.reviewComment||''
}
async function toggleRow(target){if(expanded.value===target.organization.id){replyGeneration++;expanded.value='';reply.value=null}else await store.run(()=>openRow(target))}
/** 선택 조직과 한국 시간 기한으로 연간 계획을 요청한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 입력·서버 오류를 화면에 안내한다.
 * Side Effects: 명시된 요청을 서버에 생성하고 성공 시 연간 관리 화면으로 이동한다.
 */
async function send(){
 formError.value=''
 if(!validYear(year.value)||!recipients.value.length||!message.value.trim()||!Number.isFinite(seoulDeadline(due.value))||seoulDeadline(due.value)<=Date.now()){formError.value='계획 연도와 요청 대상, 메시지, 현재 시각 이후의 회신 기한을 확인해 주세요.';return}
 if(await store.run(()=>store.createRequest('ANNUAL_PLAN',recipients.value,due.value,message.value,Number(year.value)))){store.notify('연간 계획 요청을 발송했습니다.');emit('navigate','annual')}
}
async function decide(decision){const g=generation;if(await store.run(()=>store.decideSubmission(reply.value,decision,comment.value))){store.notify(decision==='APPROVE'?'연간 계획 제출본을 승인했습니다.':'연간 계획 재제출을 요청했습니다.');if(!disposed&&g===generation){reply.value=null;await load()}}}
/** 유효한 조직·연월의 제출 이력과 마스터 목록을 조회한다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 조회 오류는 store에 안내한다.
 * Side Effects: 이전 표시를 지우고 읽기 전용 HTTP 요청을 실행한다.
 */
async function loadArchive(){
 const g=++archiveGeneration;changeGeneration++;archive.value=null;changeHistory.value=null;selectedVersion.value='';archiveLoading.value=true
 try{
  if(!org.value||!validYear(archiveYear.value))return
  const versions=await store.api(`/api/v1/organizations/${org.value}/versions?year=${archiveYear.value}&month=${month.value}`)
  if(g!==archiveGeneration)return
  // 아카이브는 보관본만 보여 준다: Gap 검토·소명을 거쳐 승인된(APPROVED) 제출본만 남기고, 검토 대기·반려·재제출 요청 버전은 뺀다.
  archive.value={...versions,history:(versions.history||[]).filter(version=>version.status==='APPROVED')}
   // 버전 행은 접힌 채로 보여 주고, 사용자가 행을 눌러야 그 버전 엑셀(변경 칸·소명 사유)을 펼친다.
 }catch(e){if(g===archiveGeneration)store.error=e.message}finally{if(g===archiveGeneration)archiveLoading.value=false}
}
async function loadArchiveMasters(){
 const g=++masterGeneration
 masterLoading.value=false
 annualMasters.value=null;annualMasterError.value='';masters.value=[];openMaster.value=null;openAnnual.value=null
 if(!validYear(archiveYear.value))return
 masterLoading.value=true
 const [monthly,annual]=await Promise.allSettled([store.api('/api/v1/masters?year='+archiveYear.value+'&month='+month.value),store.api('/api/v1/annual-masters?year='+archiveYear.value)])
 if(disposed||g!==masterGeneration||props.page!=='organizations')return
 masterLoading.value=false
 if(monthly.status==='fulfilled')masters.value=monthly.value.items;else store.error=monthly.reason.message
 if(annual.status==='fulfilled')annualMasters.value=annual.value;else annualMasterError.value=annual.reason.message
}
/** 헬퍼 요청(10초 이내) 또는 라우트 쿼리에서 아카이브 목적지를 읽는다. 요청은 여기서 처리했다고 표시해 다시 쓰이지 않게 한다. */
function pendingArchiveTarget(){
 const request=helperTarget.value
 if(request&&request.page==='organizations'&&request.id==='archive-explanation'&&helperTargetFresh(request)){
  const target=archiveTargetFromQuery(request);settleHelperTarget(request);if(target)return target
 }
 return route.query.org&&(route.query.version||route.query.explanation||route.query.month)?archiveTargetFromQuery(route.query):null
}
/** 목적지의 승인본을 열고 소명 행을 강조한다: 사업부 → 제출 연월 → 승인 버전 펼치기 → 소명 행.
 * 조직·버전·소명 ID의 관계는 조회 결과(버전 이력·변경 이력)에서 확인한 것만 쓰고, 행을 특정할 수 없으면 승인본 열기까지만 한다.
 * 이미 열린 버전은 닫지 않는다. Args: target {org, year, month, version, explanation}, loaded 같은 조직·연월을 이미 불러왔는지. Side Effects: 읽기 전용 조회와 화면 상태. */
async function applyArchiveTarget(target,{loaded=false}={}){
 const g=++targetGeneration
 archiveView.value='organization';focusExplanation.value=null;archiveFocus.value='';archiveNotice.value=''
 if(!store.organizations.some(o=>o.id===target.org)){archiveNotice.value='해당 사업부를 찾지 못했어요.';return}
 const moved=!loaded&&(org.value!==target.org||archiveYear.value!==target.year||month.value!==target.month||!archive.value)
 org.value=target.org;archiveYear.value=target.year;month.value=target.month
 if(!knownYears.value.includes(target.year))knownYears.value=[...knownYears.value,target.year]
 if(moved)await Promise.all([loadArchive(),loadArchiveMasters()])
 if(disposed||g!==targetGeneration)return
 const history=archive.value?.history||[]
 const version=target.version?history.find(item=>item.submissionId===target.version):null
 if(!version){archiveNotice.value=!history.length?'이 달의 승인본이 없어요.':target.version?'해당 승인본을 찾지 못해 이 달의 승인본 목록을 보여 드려요.':'';return}
 await ensureChanges(version)
 if(disposed||g!==targetGeneration)return
 const ids=(changeHistory.value?.dates||[]).flatMap(date=>date.items.map(item=>String(item.explanationId)))
 if(target.explanation&&ids.filter(id=>id===target.explanation).length===1){focusExplanation.value=target.explanation;archiveFocus.value='row'}
 else{archiveFocus.value='version';if(target.explanation)archiveNotice.value='소명 행을 특정하지 못해 승인본만 열었어요.'}
}
// 이 화면이 이미 열려 있을 때 헬퍼가 같은 목적지를 다시 요청해도(또는 다른 소명을 고를 때) 반응한다.
watch(helperTarget,()=>{if(props.page==='organizations'&&orgReady.value){const target=pendingArchiveTarget();if(target)applyArchiveTarget(target)}})
/** 수동 탐색을 시작하면 라우트 쿼리의 헬퍼 목적지를 지워, 새로고침이 사용자의 현재 선택을 되돌리지 않게 한다. */
function clearArchiveTarget(){focusExplanation.value=null;archiveFocus.value='';archiveNotice.value='';if(route.query.org||route.query.version||route.query.explanation)router.replace({name:'organizations'})}
async function selectMonth(value){clearArchiveTarget();month.value=value;await Promise.all([archiveView.value==='organization'?loadArchive():Promise.resolve(),loadArchiveMasters()])}
async function selectOrganization(id){clearArchiveTarget();archiveView.value='organization';org.value=id;await loadArchive()}
/** 버전 행을 누르면 그 아래에 제출 엑셀을 펼치고, 펼친 행을 다시 누르면 접는다(한 번에 한 버전만 펼친다). */
/** 버전 행을 열린 상태로 맞춘다. 이미 열려 있으면 닫거나 다시 불러오지 않는다(헬퍼 바로가기용). */
async function ensureChanges(version){
 if(selectedVersion.value===version.submissionId&&changeHistory.value)return
 const g=++changeGeneration;selectedVersion.value=version.submissionId;changeHistory.value=null
 await store.run(async()=>{const result=await store.api('/api/v1/submissions/'+version.submissionId+'/change-history');if(g===changeGeneration)changeHistory.value=result})
}
async function showChanges(version){clearArchiveTarget()
 if(selectedVersion.value===version.submissionId){changeGeneration++;selectedVersion.value='';changeHistory.value=null;return}
 const g=++changeGeneration;selectedVersion.value=version.submissionId;changeHistory.value=null
 await store.run(async()=>{const result=await store.api('/api/v1/submissions/'+version.submissionId+'/change-history');if(g===changeGeneration)changeHistory.value=result})
}
/** 월별 취합본(master) 행을 누르면 그 아래에 엑셀을 펼치고, 다시 누르면 접는다. 생성 대기 행은 펼치지 않는다. */
function toggleMaster(master){if(!master.id)return;openMaster.value=openMaster.value===master.id?null:master.id}
/** 연간 취합본 행을 누르면 그 아래에 엑셀을 펼치고, 다시 누르면 접는다. */
function toggleAnnual(master){openAnnual.value=openAnnual.value===master.id?null:master.id}
/** 화면에는 'master' 대신 '취합본'을 쓴다. 서버 이름(master_ver10.01, master_plan2026.01)에서 앞 글자만 떼어 버전으로 보여 준다. */
function bundleLabel(label){return String(label||'').replace(/^master_/i,'')}
function bundleFile(label){return '취합본_'+bundleLabel(label)+'.xlsx'}
async function downloadAnnualMaster(master){await downloadStoredMaster(master,'annual-masters')}
async function downloadMaster(master){await downloadStoredMaster(master,'masters')}
async function downloadStoredMaster(master,route){await store.run(async()=>{const url=`/api/v1/${route}/${master.id}/file`;await store.api(url,{method:'POST'});saveFile(await store.api(url,{blob:true}),bundleFile(master.label))})}

/** 연도 입력이 서버에서 허용하는 정수 범위인지 확인한다.
 * Args: value 연도 또는 비어 있는 입력.
 * Returns: 2000~9999 정수 여부. Raises: 없음. Side Effects: 없음.
 */
function managerOf(id){const o=store.organizations.find(item=>item.id===id);return o?.managers?.length?o.managers.map(m=>m.name+' · '+m.email).join(', '):'—'}
/** 변경 이력 항목 코드(["REVENUE",["매출","기본료","음성기본료"]])를 '매출 › 기본료 › 음성기본료'로 보여 준다.
 * Args: item 변경 항목. Returns: 계정 경로 문자열(코드를 해석할 수 없으면 항목명). Raises: 없음.
 */
function validYear(value){return Number.isInteger(value)&&value>=2000&&value<=9999}

/** PrimeVue 연도 모델을 반영한 뒤 유효한 기간의 이력을 조회한다.
 * Args: value InputNumber가 전달한 연도 또는 null.
 * Returns: Promise<void>. Raises: 없음; 조회 오류는 기존 화면 상태로 처리한다.
 * Side Effects: 기준 연도·이력 표시 갱신과 읽기 전용 HTTP 조회.
 */
async function changeArchiveYear(value){if(!validYear(value)||value>archiveMaxYear)return;clearArchiveTarget();archiveYear.value=value;await Promise.all([loadArchive(),loadArchiveMasters()])}

/** 펼친 조직 행을 PrimeVue 표에서 강조한다.
 * Args: target 조직별 제출 상태.
 * Returns: 선택 행 클래스. Raises: 없음. Side Effects: 없음.
 */
function annualRowClass(target){return expanded.value===target.organization.id?'mg-selected-row':''}

/** 변경 이력을 조회 중인 제출 버전을 표시한다.
 * Args: version 서버 제출 버전.
 * Returns: 선택 행 클래스. Raises: 없음. Side Effects: 없음.
 */
function versionRowClass(version){return selectedVersion.value===version.submissionId?'mg-blue-row':''}

/** 현재 펼친 조직 ID를 PrimeVue 확장 행 모델로 변환한다.
 * Args: 없음. Returns: 조직 ID별 true 사전. Raises: 없음. Side Effects: 없음.
 */
function annualExpansion(){return expanded.value?{[expanded.value]:true}:{}}

/** 날짜별 변경 이력을 표시용 평면 행으로 구성한다.
 * Args: 없음. Returns: changedAt을 보존한 항목 목록.
 * Raises: 없음. Side Effects: 없음. 원본 항목·소명 값은 수정하지 않는다.
 */
function flattenArchiveChanges(){return (changeHistory.value?.dates||[]).flatMap(date=>date.items.map(item=>({...item,changedAt:date.changedAt})))}
/** 연간 업무·아카이브의 실제 선택 조건을 공유한다. 조직 승인본과 전사 확정본 ID는 구분한다.
 * Args: 없음. Returns: 화면별 기준 연월·조직·확정본 또는 null.
 * Raises: 없음. Side Effects: 없음.
 */
function helperContext() {
  if (props.page.startsWith('annual')) {
    const organization = store.organizations.find(item => String(item.id) === String(expanded.value))
    return {
      actorId: store.actor?.id, year: year.value, month: null, period: 'YEAR',
      requestId: store.annualRequest?.request?.id || null, requestType: 'ANNUAL_PLAN',
      organizationId: organization?.id || null, organizationName: organization?.name || null,
      loading: annualLoading.value || annualDataYear.value !== year.value,
    }
  }
  if (props.page !== 'organizations') return null
  const organizationView = archiveView.value === 'organization'
  const monthlyMaster = archiveView.value === 'monthly-master' ? masters.value.find(item => item.id && String(item.id) === String(openMaster.value)) : null
  const annualMaster = archiveView.value === 'annual-master' ? annualMasters.value?.items?.find(item => String(item.id) === String(openAnnual.value)) : null
  const submission = organizationView ? archive.value?.history?.find(item => String(item.submissionId) === String(selectedVersion.value)) : null
  return {
    actorId: store.actor?.id, year: archiveYear.value,
    month: archiveView.value === 'annual-master' ? null : month.value,
    period: archiveView.value === 'annual-master' ? 'YEAR' : 'MONTH',
    organizationId: organizationView ? selectedOrg.value?.id || null : null,
    organizationName: organizationView ? selectedOrg.value?.name || null : null,
    masterId: monthlyMaster?.id || null,
    versionLabel: monthlyMaster?.label || annualMaster?.label || submission?.label || null,
    submissionId: submission?.submissionId || null,
    annualMasterId: annualMaster?.id || null,
    loading: organizationView ? archiveLoading.value : masterLoading.value,
  }
}
useHelperScreenContext(() => props.page, helperContext)
let helperNavigation = 0

/** 헬퍼에서 고른 연간 기간을 조회하고 조직이 지정된 경우에만 행을 펼친다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 조회 오류는 화면 알림으로 표시한다.
 * Side Effects: 필요 시 화면 연도를 변경해 기존 조회를 실행하고 조직 상세를 연다. 업무 변경은 없다.
 */
async function openHelperOrganization() {
  const target = helperTarget.value
  if (props.page !== 'annual' || target?.page !== 'annual' || !['helper-organization', 'helper-period'].includes(target.id) || !helperTargetFresh(target)) return
  const targetYear = Number(target.year)
  if (!validYear(targetYear)) { settleHelperTarget(target); return }
  if (year.value !== targetYear) { year.value = targetYear; return }
  if (annualLoading.value || annualDataYear.value !== targetYear) return
  const navigation = ++helperNavigation
  settleHelperTarget(target)
  if (target.id === 'helper-period') return
  const row = store.annualRows.find(item => String(item.organization.id) === String(target.organizationId))
  if (!row) {
    store.notify('현재 연간 요청에서 해당 조직을 찾지 못했습니다.', 'info')
    return
  }
  const actorId = store.actor?.id
  /** 선택한 연도와 사용자가 이동 도중 유지되는지 확인한다.
   * Args: 없음. Returns: 목적지 유효 여부. Raises: 없음. Side Effects: 없음.
   */
  function isCurrent() { return navigation === helperNavigation && !disposed && props.page === 'annual' && year.value === targetYear && store.actor?.id === actorId }
  /** 이미 열린 행은 유지하고 닫힌 조직 행만 조회한다.
   * Args: 없음. Returns: Promise<void>. Raises: HTTP 조회 오류. Side Effects: 기존 조직 상세 조회·행 상태 갱신.
   */
  async function expand() { if (isCurrent() && expanded.value !== row.organization.id) await openRow(row) }
  try { await revealOrganization('annual-org-' + row.organization.id, isCurrent, expand) }
  catch (error) { if (isCurrent()) store.notify(error.message || '조직 상세를 불러오지 못했습니다.', 'error') }
}
watch([helperTarget, () => props.page, annualLoading, annualDataYear], openHelperOrganization, { immediate: true, flush: 'post' })
</script>

<template>
 <div class="management-panels management-panel live-management" :data-page="page">
  <header v-if="page!=='notifications'" class="mg-heading"><div><h1><span :data-copy-key="'pages.'+page">{{copy.pages[page]}}</span></h1></div></header>
  <LiveNotifications v-if="page==='notifications'" @navigate="emit('navigate',$event)" />

  <template v-else-if="page==='annual'">


   <section class="card mg-annual-progress mg-annual-organizations organization-progress"><div class="mg-section-heading table-card-heading"><h2>{{ year }}년 연간 계획</h2><div class="mg-actions annual-heading-actions"><button class="btn primary" @click="emit('navigate','annual-request')"><span data-copy-key="managementText.text010">{{ copy.managementText.text010 }}</span></button></div></div><div v-overlay-scroll class="mg-table-scroll" tabindex="0" role="region" v-table-viewport.fill="32" aria-label="연간 계획 조직별 진행 현황"><table class="mg-table"><thead><tr><th><span data-copy-key="managementText.text028">{{ copy.managementText.text028 }}</span></th><th><span data-copy-key="managementText.text029">{{ copy.managementText.text029 }}</span></th><th><span data-copy-key="managementText.text031">{{ copy.managementText.text031 }}</span></th><th>수신일(최신 기준)</th><th>수신 담당자</th><th>상태</th><th>버전</th></tr></thead><tbody>
     <template v-if="annualLoading && !store.annualRows.length"><tr v-for="n in 6" :key="'sk'+n" class="skeleton-row" aria-hidden="true"><td v-for="c in 7" :key="c"><span class="skeleton-line" :style="{width: c===1 ? '70%' : c===5 ? '80%' : '55%'}" /></td></tr></template><template v-for="target in store.annualRows" :key="target.organization.id">
      <tr :id="'annual-org-'+target.organization.id" class="organization-reveal-row organization-progress-row" :class="{'mg-selected-row':expanded===target.organization.id}" @click="toggleRow(target)"><td><button class="mg-row-link" :aria-expanded="expanded===target.organization.id" @click.stop="toggleRow(target)">{{target.organization.name}}</button></td><td>{{target.organization.code}}</td><td>{{tableDateTime(target.dueAt,{year:false})}}</td><td>{{tableDateTime(target.latestSubmission?.submittedAt,{year:false})}}</td><td>{{managerOf(target.organization.id)}}</td><td><span class="badge organization-status" :data-status="annualTargetStatus(target).label">{{annualTargetStatus(target).label}}</span></td><td class="organization-version">{{target.latestSubmission ? versionLabel(target.latestSubmission.label)||'—' : '—'}}</td></tr>
      <tr v-if="expanded===target.organization.id" class="mg-expanded"><td colspan="7"><article v-if="reply" class="mg-reply mg-reply-split"><div class="mg-reply-read"><h3>{{reply.submittedBy?.name||'—'}} · {{reply.organization.name}}</h3><small class="muted">{{tableDateTime(reply.submittedAt)}} <span data-copy-key="managementText.text033">{{ copy.managementText.text033 }}</span></small><p>{{reply.replyMessage||'회신 메시지 없음'}}</p><button class="btn mg-file-btn" @click="store.run(()=>store.downloadSubmission(reply.id,reply.file.name))">{{reply.file.name}} ↓</button><div class="mg-history-note"><strong><span data-copy-key="managementText.text034">{{ copy.managementText.text034 }}</span></strong><ol class="mg-history-list"><li v-for="(item,i) in annualHistory(target,reply)" :key="i"><time>{{tableDateTime(item.at)}}</time><span>{{item.text}}</span></li></ol></div></div><div class="mg-reply-decide"><label class="mg-field"><span data-copy-key="managementText.text036">{{ copy.managementText.text036 }}</span><textarea v-model="comment" rows="3" :placeholder="'코멘트를 남겨주세요.'" :readonly="reply.status!=='PENDING'"></textarea></label><div class="mg-actions"><button class="btn" :disabled="store.busy||!comment.trim()||reply.status!=='PENDING'" @click="decide('REJECT')"><span data-copy-key="managementText.text037">{{ copy.managementText.text037 }}</span></button><button class="btn primary" :disabled="store.busy||reply.status!=='PENDING'" @click="decide('APPROVE')">{{reply.status==='APPROVED'?'승인 완료':'제출본 승인'}}</button></div></div></article><div v-else-if="target.latestSubmission" class="mg-reply skeleton-card" aria-busy="true" aria-label="회신 불러오는 중"><span class="skeleton-line" style="width:26%" /><span class="skeleton-line" style="width:16%" /><span class="skeleton-line" style="width:48%" /><span class="skeleton-line" style="width:22%;height:30px" /><span class="skeleton-line" style="width:100%;height:64px" /></div><p v-else class="mg-empty">{{target.selected?'아직 회신한 내용이 없습니다.':'아직 연간 계획 요청을 보내지 않았습니다.'}}</p></td></tr>
     </template><tr v-if="!store.annualRows.length"><td colspan="7" class="mg-empty"><span data-copy-key="managementText.text038">{{ copy.managementText.text038 }}</span></td></tr>
    </tbody></table></div>
   </section>
  </template>

  <template v-else-if="page==='annual-request'">

   <form class="card mg-request-form" @submit.prevent="send"><div class="mg-section-heading"><h2><button type="button" class="back-link" title="연간 관리로 돌아가기" @click="emit('navigate','annual')"><span data-copy-key="managementText.text010">{{ copy.managementText.text010 }}</span><span class="back-link-hint">, 연간 관리로 돌아가기</span></button></h2><span class="mg-request-year">{{ year }}년 계획</span></div>
    <div v-overlay-scroll class="mg-table-scroll"><table class="mg-table"><thead><tr><th><input v-model="allRecipients" type="checkbox" aria-label="모든 조직 선택"></th><th><span data-copy-key="managementText.text028">{{ copy.managementText.text028 }}</span></th><th><span data-copy-key="managementText.text029">{{ copy.managementText.text029 }}</span></th><th><span data-copy-key="managementText.text041">{{ copy.managementText.text041 }}</span></th></tr></thead><tbody><tr v-for="organization in store.organizations" :key="organization.id"><td><input v-model="recipients" type="checkbox" :value="organization.id" :aria-label="organization.name+' 선택'"></td><td>{{organization.name}}</td><td>{{organization.code}}</td><td>{{organization.author}}</td></tr></tbody></table></div>
    <label class="mg-field"><span data-copy-key="managementText.text031">{{ copy.managementText.text031 }}</span><input v-model="due" type="datetime-local" required></label><label class="mg-field"><span data-copy-key="managementText.text042">{{ copy.managementText.text042 }}</span><textarea v-model="message" rows="4" required></textarea></label><p v-if="formError" class="error" role="alert">{{formError}}</p><div class="mg-actions"><button class="btn primary mg-request-submit" type="submit" :disabled="store.busy||!recipients.length">{{recipients.length}}<span data-copy-key="managementText.text043">{{ copy.managementText.text043 }}</span></button><button class="btn" type="button" @click="emit('navigate','annual')"><span data-copy-key="managementText.text005">{{ copy.managementText.text005 }}</span></button></div>
   </form>
  </template>

  <template v-else-if="page==='organizations'">
   <div ref="archiveRoot" class="mg-archive" :data-view="archiveView" :style="{'--archive-sticky-top':archiveStickyTop+'px','--archive-panel-height':archivePanelHeight+'px'}"><aside class="card mg-org-picker"><h2><span data-copy-key="managementText.text046">{{ copy.managementText.text046 }}</span></h2><input v-model="orgSearch" type="search" placeholder="조직명·코드 검색" aria-label="조직 검색"><div class="mg-org-options"><button v-for="organization in visibleOrganizations" :key="organization.id" :class="{selected:archiveView==='organization'&&org===organization.id}" :aria-pressed="archiveView==='organization'&&org===organization.id" @click="selectOrganization(organization.id)">{{organization.name}}<small>{{organization.code}}</small></button><p v-if="!visibleOrganizations.length" class="muted"><span data-copy-key="managementText.text047">{{ copy.managementText.text047 }}</span></p></div><nav class="mg-master-nav" aria-label="취합본 아카이브"><button type="button" :class="{selected:archiveView==='monthly-master'}" :aria-pressed="archiveView==='monthly-master'" @click="archiveView='monthly-master'">월별 취합본</button><button type="button" :class="{selected:archiveView==='annual-master'}" :aria-pressed="archiveView==='annual-master'" @click="archiveView='annual-master'">연간 취합본</button></nav></aside>
    <div class="mg-archive-main"><div class="mg-section-heading mg-archive-heading"><div class="mg-archive-title"><h2>{{archiveTitle}}</h2><span v-if="archiveView==='organization'" class="mg-archive-manager"><span data-copy-key="managementText.text049">{{ copy.managementText.text049 }}</span> {{selectedOrg?.author||'—'}}</span></div><div class="mg-archive-selectors"><PSelect class="mg-month-toggle mg-year-toggle" aria-label="조회 연도 선택" :model-value="archiveYear" :options="archiveYears" option-label="label" option-value="value" @update:model-value="changeArchiveYear" /><PSelect v-if="archiveView!=='annual-master'" class="mg-month-toggle" aria-label="조회 월 선택" :model-value="month" :options="archiveMonths" option-label="label" option-value="value" @update:model-value="selectMonth" /></div></div>
     <div class="mg-archive-content" tabindex="0" role="region" aria-label="아카이브 이력">
     <template v-if="archiveView==='organization'">
     <p v-if="archiveLoading" class="sr-only" role="status"><span data-copy-key="managementText.text052">{{ copy.managementText.text052 }}</span></p><p v-if="archiveNotice" class="muted" role="status">{{archiveNotice}}</p><h2>{{month}}<span data-copy-key="managementText.text053">{{ copy.managementText.text053 }}</span></h2>
     <div v-overlay-scroll class="mg-table-scroll"><table class="mg-table"><thead><tr><th><span data-copy-key="managementText.text054">{{ copy.managementText.text054 }}</span></th><th><span data-copy-key="managementText.text055">{{ copy.managementText.text055 }}</span></th><th><span data-copy-key="managementText.text019">{{ copy.managementText.text019 }}</span></th></tr></thead><tbody><template v-for="version in archive?.history" :key="version.submissionId"><tr class="mg-version-row" :class="{'mg-blue-row':selectedVersion===version.submissionId}" @click="showChanges(version)"><td><button class="mg-row-link" :data-helper-target="selectedVersion===version.submissionId&&archiveFocus==='version'?'archive-explanation':undefined" :aria-expanded="selectedVersion===version.submissionId" @click.stop="showChanges(version)">{{versionLabel(version.label)}}</button></td><td>{{dateTime(version.lastModifiedAt)}}</td><td><button class="mg-icon-button" :disabled="store.busy" :aria-label="(version.file?.name||version.label)+' 다운로드'" @click.stop="store.run(()=>store.downloadSubmission(version.submissionId,version.file?.name))">↓</button></td></tr><tr v-if="selectedVersion===version.submissionId" class="mg-version-detail"><td colspan="3"><SubmissionWorkbookViewer :key="version.submissionId" :submission-id="version.submissionId" :file-name="version.file?.name||''" :change-history="changeHistory" :format-date="dateTime" :focus-explanation-id="selectedVersion===version.submissionId?focusExplanation:null" /></td></tr></template><tr v-if="archive&&!archive.history.length"><td colspan="3" class="mg-empty"><span data-copy-key="managementText.text057">{{ copy.managementText.text057 }}</span></td></tr></tbody></table></div>
     </template>
     <!-- 월별 취합본: 조직별 버전 이력과 같은 표(버전명·최종 수정 일시·파일·상태)로 보이고, 행을 눌러야 엑셀이 펼쳐진다. -->
     <template v-if="archiveView==='monthly-master'">
     <p v-if="masterLoading" class="sr-only" role="status">취합본을 불러오는 중입니다.</p><h2>{{month}}<span data-copy-key="managementText.text053">{{ copy.managementText.text053 }}</span></h2>
     <div v-overlay-scroll class="mg-table-scroll"><table class="mg-table"><thead><tr><th><span data-copy-key="managementText.text054">{{ copy.managementText.text054 }}</span></th><th><span data-copy-key="managementText.text055">{{ copy.managementText.text055 }}</span></th><th><span data-copy-key="managementText.text019">{{ copy.managementText.text019 }}</span></th><th><span data-copy-key="managementText.text056">{{ copy.managementText.text056 }}</span></th></tr></thead><tbody><template v-for="master in masters" :key="master.id||'waiting-'+master.month"><tr :class="{'mg-version-row':master.id,'mg-blue-row':openMaster===master.id}" @click="toggleMaster(master)"><td><button class="mg-row-link" :disabled="!master.id" :aria-expanded="openMaster===master.id" @click.stop="toggleMaster(master)">{{bundleLabel(master.label)}}</button></td><td>{{master.createdAt?dateTime(master.createdAt):'—'}}</td><td><button class="mg-icon-button" :disabled="store.busy||!master.id" :aria-label="bundleLabel(master.label)+' 다운로드'" @click.stop="downloadMaster(master)">↓</button></td><td><span class="badge" :class="master.state==='CONFIRMED'?'mg-status-blue':'mg-status-gray'">{{master.state==='CONFIRMED'?'확정':'생성 대기'}}</span></td></tr><tr v-if="master.id&&openMaster===master.id" class="mg-version-detail"><td colspan="4"><SubmissionWorkbookViewer :key="'master-'+master.id" :file-url="'/api/v1/masters/'+master.id+'/file'" :prepare-url="'/api/v1/masters/'+master.id+'/file'" :file-name="bundleFile(master.label)" /></td></tr></template><tr v-if="!masterLoading&&!masters.length"><td colspan="4" class="mg-empty">{{archiveYear}}년 {{month}}월 취합본이 없습니다.</td></tr></tbody></table></div>
     </template>
     <!-- 연간 취합본: 조직별·월별과 같은 표(버전명·최종 수정 일시·파일·상태)로 보이고, 행을 눌러야 엑셀이 펼쳐진다. -->
     <template v-if="archiveView==='annual-master'">
     <p v-if="masterLoading" class="sr-only" role="status">연간 취합본을 불러오는 중입니다.</p><h2>{{archiveYear}}년 버전 이력</h2>
     <p v-if="annualMasterError" class="error" role="alert">연간 취합본을 조회하지 못했습니다. {{annualMasterError}}</p>
     <div v-else v-overlay-scroll class="mg-table-scroll"><table class="mg-table"><thead><tr><th><span data-copy-key="managementText.text054">{{ copy.managementText.text054 }}</span></th><th><span data-copy-key="managementText.text055">{{ copy.managementText.text055 }}</span></th><th><span data-copy-key="managementText.text019">{{ copy.managementText.text019 }}</span></th><th><span data-copy-key="managementText.text056">{{ copy.managementText.text056 }}</span></th></tr></thead><tbody><template v-for="master in annualMasters?.items||[]" :key="master.id"><tr class="mg-version-row" :class="{'mg-blue-row':openAnnual===master.id}" @click="toggleAnnual(master)"><td><button class="mg-row-link" :aria-expanded="openAnnual===master.id" @click.stop="toggleAnnual(master)">{{bundleLabel(master.label)}}</button></td><td>{{dateTime(master.createdAt)}}</td><td><button class="mg-icon-button" :disabled="store.busy" :aria-label="bundleLabel(master.label)+' 다운로드'" @click.stop="downloadAnnualMaster(master)">↓</button></td><td><span class="badge mg-status-blue">확정</span></td></tr><tr v-if="openAnnual===master.id" class="mg-version-detail"><td colspan="4"><SubmissionWorkbookViewer :key="'annual-'+master.id" :file-url="'/api/v1/annual-masters/'+master.id+'/file'" :prepare-url="'/api/v1/annual-masters/'+master.id+'/file'" :file-name="bundleFile(master.label)" /></td></tr></template><tr v-if="annualMasters&&!annualMasters.items.length"><td colspan="4" class="mg-empty">{{annualMasters.state==='NO_REQUEST'?'선택한 연도의 연간 계획 요청이 없습니다.':'요청 대상 조직의 제출본을 모두 승인하면 연간 취합본이 자동으로 만들어집니다.'}}</td></tr></tbody></table></div>
     </template>

     </div>
    </div>
   </div>
  </template>


 </div>
</template>
