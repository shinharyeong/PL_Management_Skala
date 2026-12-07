<script setup>
import './task-card-grid.css'
import {ref,watch,onBeforeUnmount,onMounted,computed} from 'vue'
import {useAppStore} from './live-store.js'
import copy from './copy-text.js'
import NotificationCard from './NotificationCard.vue'
import {notificationDate,notificationTime,mergeNotificationGroups} from './presentation.js'
const emit=defineEmits(['navigate']),store=useAppStore()
const type=ref('ALL'),page=ref(null),loading=ref(false),error=ref('')
const readPage=ref(null),readLoading=ref(false),readError=ref(''),readOpen=ref(false),content=ref(null),dock=ref(null),dockStyle=ref({})
const types={ALL:'전체',SUBMISSION:'제출',REPLY:'소명 도착',OVERDUE:'기한 경과'}
const firstGroup=computed(()=>page.value?.groups?.[0])
const tones={ALL:'gray',SUBMISSION:'green',REPLY:'blue',OVERDUE:'red'}
let generation=0,readGeneration=0,refreshTimer,observer
function alignDock(){
 if(!content.value)return
 const rect=content.value.getBoundingClientRect()
 content.value.style.setProperty('--inbox-height',Math.max(160,window.innerHeight-rect.top-16)+'px')
 if(dock.value)content.value.style.setProperty('--read-dock-space',(dock.value.getBoundingClientRect().height+24)+'px')
 dockStyle.value={left:Math.max(8,rect.left)+'px',width:Math.max(0,Math.min(rect.width,window.innerWidth-Math.max(8,rect.left)-8))+'px'}
}
onMounted(()=>{
 observer=new ResizeObserver(alignDock);observer.observe(content.value);observer.observe(dock.value);alignDock()
 window.addEventListener('resize',alignDock)
 refreshTimer=setInterval(()=>{if(!document.hidden&&!loading.value&&!readLoading.value&&!store.busy){load(false,true);loadRead(false,true)}},30000)
})
onBeforeUnmount(()=>{generation++;readGeneration++;clearInterval(refreshTimer);observer?.disconnect();window.removeEventListener('resize',alignDock)})
function query(read,cursor){
 const params=new URLSearchParams({limit:'100',sort:'LATEST',[read?'readOnly':'unreadOnly']:'true'})
 if(type.value!=='ALL')params.set('type',type.value)
 if(cursor)params.set('cursor',cursor)
 return '/api/v1/notifications?'+params
}
async function load(more=false,quiet=false){
 const g=++generation,cursor=more?page.value?.nextCursor:null
 loading.value=true;error.value=''
 // 탭을 바꿔도 이전 목록을 둔 채 새 목록으로 바꾼다(스켈레톤은 처음 열 때만).
 try{
  const result=await store.api(query(false,cursor))
  if(g!==generation)return
  page.value={...result,groups:more?mergeNotificationGroups(page.value?.groups||[],result.groups):result.groups}
  store.unreadCount=result.summary.unreadCount
 }catch(e){if(g===generation&&!quiet){error.value=e.message;store.notify(e.message,'error')}}finally{if(g===generation)loading.value=false}
}
async function loadRead(more=false,quiet=false){
 const g=++readGeneration,cursor=more?readPage.value?.nextCursor:null
 readLoading.value=true;readError.value=''
 try{
  const result=await store.api(query(true,cursor))
  if(g!==readGeneration)return
  readPage.value={...result,groups:more?mergeNotificationGroups(readPage.value?.groups||[],result.groups):result.groups}
 }catch(e){if(g===readGeneration&&!quiet)readError.value=e.message}finally{if(g===readGeneration)readLoading.value=false}
}
watch(type,()=>{readOpen.value=false;load();loadRead()},{immediate:true})
async function openNotification(item){
 await store.run(async()=>{
  const query=item.link?.query||{}
  store.activeOrg=query.organizationId||item.organization?.id||''
  const request=query.requestId?await store.api('/api/v1/submission-requests/'+query.requestId):null
  store.notificationTarget={...query,organizationId:store.activeOrg,year:request?.request.year,month:request?.request.month}
  const annual=request?.request.type==='ANNUAL_PLAN'||item.link?.path?.includes('annual-plan')
  // 알림의 요청 연월을 그대로 연다. 달이 바뀌어도 지난달 요청으로 이동한다(#130).
  if(request?.request.year&&request?.request.month)store.monthlyPeriod={year:request.request.year,month:request.request.month}
  if(!annual)await store.loadMonthly()
  emit('navigate',annual?'annual':'monthly')
 })
}
async function archiveNotification(item){
 await store.run(async()=>{
  const archived=item.read
  if(archived)await store.unarchiveNotification(item.id)
  else await store.archiveNotification(item.id)
  await Promise.all([load(false,true),loadRead(false,true)])
  store.notify(archived?'보관을 해제했습니다.':'알림을 보관했습니다.')
 })
}
</script>
<template>
 <div ref="content" class="notification-inbox">
 <header class="mg-heading"><div><h1><span data-copy-key="pages.notifications">{{copy.pages.notifications}}</span></h1></div></header>
 <div class="notification-inbox-toolbar">
  <div v-if="firstGroup" class="notification-date-heading"><h2>{{notificationDate(firstGroup.date)}}</h2><span>{{firstGroup.items.length}}건</span></div>
  <div class="mg-tabs" role="group" aria-label="알림 유형"><button v-for="(label,key) in types" :key="key" class="btn" :class="[type===key?'primary':'','mg-type-'+tones[key]]" :aria-pressed="type===key" @click="type=key">{{label}} {{page?.typeCounts[key]??'—'}}</button></div>

 </div>
 <div class="notification-card-list" :class="{'is-refreshing':loading&&page}" :aria-busy="loading" tabindex="0" role="region" aria-label="미보관 알림 목록">
 <p v-if="error" class="notice error" role="alert">{{error}}</p><p v-if="loading" class="sr-only" role="status"><span data-copy-key="notificationText.text004">{{ copy.notificationText.text004 }}</span></p><div v-if="loading && !page" class="task-card-grid task-unread-grid" aria-hidden="true"><div v-for="n in 4" :key="n" class="card skeleton-card notification-skeleton"><span class="skeleton-line" style="width:40%" /><span class="skeleton-line" style="width:85%" /><span class="skeleton-line" style="width:25%" /></div></div>
 <section v-for="(group,index) in page?.groups" :key="group.date" class="mg-notification-group">
  <div v-if="index>0" class="notification-date-heading"><h2>{{notificationDate(group.date)}}</h2><span>{{group.items.length}}건</span><span class="notification-date-line" aria-hidden="true"></span></div>
  <div class="task-card-grid task-unread-grid"><NotificationCard v-for="item in group.items" :key="item.id" :item="item" :busy="store.busy" @open="openNotification" @archive="archiveNotification" /></div>
 </section>
 <p v-if="page&&!page.groups.length&&!loading" class="card mg-empty">미보관 알림이 없습니다.</p>
 <button v-if="page?.nextCursor" class="btn" :disabled="loading" @click="load(true)"><span data-copy-key="notificationText.text007">{{ copy.notificationText.text007 }}</span></button>
 </div>
 <section ref="dock" class="notification-read-dock" :style="dockStyle" aria-label="보관한 알림">
  <button class="notification-read-toggle" type="button" :aria-expanded="readOpen" aria-controls="read-notification-list" @click="readOpen=!readOpen"><span>보관한 알림 <b>{{readPage?.typeCounts[type]??'—'}}</b></span><span class="notification-read-toggle-hint">{{readOpen?'접기':'펼치기'}} <span aria-hidden="true">{{readOpen?'⌄':'⌃'}}</span></span></button>
  <div v-if="readOpen" id="read-notification-list" class="notification-read-list" tabindex="0" aria-label="보관한 알림 목록 · 최신순">
   <p v-if="readError" class="notice error" role="alert">{{readError}} <button class="btn" @click="loadRead()">다시 불러오기</button></p>
   <p v-if="readLoading" class="sr-only" role="status">불러오는 중입니다.</p><div v-if="readLoading && !readPage" class="task-card-grid" aria-hidden="true"><div v-for="n in 2" :key="n" class="card skeleton-card notification-skeleton"><span class="skeleton-line" style="width:40%" /><span class="skeleton-line" style="width:85%" /><span class="skeleton-line" style="width:25%" /></div></div>
   <section v-for="group in readPage?.groups" :key="group.date" class="mg-notification-group">
    <div class="notification-date-heading"><h2>{{notificationDate(group.date)}}</h2><span>{{group.items.length}}건</span><span class="notification-date-line" aria-hidden="true"></span></div>
    <div class="task-card-grid task-read-grid"><NotificationCard v-for="item in group.items" :key="item.id" :item="item" :busy="store.busy" @open="openNotification" @archive="archiveNotification" /></div>
   </section>
   <p v-if="readPage&&!readPage.groups.length&&!readLoading" class="mg-empty">보관한 알림이 없습니다.</p>
   <button v-if="readPage?.nextCursor" class="btn" :disabled="readLoading" @click="loadRead(true)">더 보기</button>
  </div>
 </section>
 </div>
</template>

<style scoped>
.notification-inbox { height:var(--inbox-height,calc(100dvh - 160px)); min-height:0; box-sizing:border-box; overflow:hidden; }
.notification-inbox > .mg-heading,.notification-inbox-toolbar { flex-shrink:0; }
.notification-card-list { flex:1; min-height:0; overflow-y:auto; overscroll-behavior-y:contain; scrollbar-width:none; display:flex; flex-direction:column; gap:12px; padding-right:6px; }
.notification-card-list::-webkit-scrollbar { display:none; }
.notification-read-list { scrollbar-width:none; }
.notification-read-list::-webkit-scrollbar { display:none; }
.notification-card-list > * { flex-shrink:0; }
.notification-card-list:focus-visible { outline:2px solid #98b3a0; outline-offset:-2px; border-radius:8px; }

.notification-inbox-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px 24px; flex-wrap:wrap; }
.notification-inbox-toolbar .notification-date-heading { flex-shrink:0; margin:0; }
.notification-card-list { transition:opacity .2s ease-out; }
.notification-card-list.is-refreshing { opacity:.6; }
@media (prefers-reduced-motion: reduce) { .notification-card-list { transition:none; } }
.notification-inbox-toolbar .mg-tabs { margin-left:auto; justify-content:flex-end; }
@media(max-width:760px) {
 .notification-inbox-toolbar { gap:10px; }
 .notification-inbox-toolbar .mg-tabs { flex:1 1 100%; }
}
</style>
