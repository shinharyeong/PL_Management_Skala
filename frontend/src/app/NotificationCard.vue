<script setup>
import {computed} from 'vue'
import {notificationWorkflowStatus} from './review-status.js'
import {dateTime} from './presentation.js'
const props=defineProps({item:Object,busy:Boolean})
const emit=defineEmits(['open','archive'])
function open(){if(!props.busy)emit('open',props.item)}
const types={SUBMISSION:'제출',REPLY:'소명 도착',OVERDUE:'기한 경과'}
const status=computed(()=>notificationWorkflowStatus(props.item))
const waiting=computed(()=>['WAITING','ANSWER_WAITING'].includes(props.item.workflowStatus))
const statusLabel=computed(()=>props.item.workflowStatus==='ANSWER_WAITING'?'소명 회신 대기':status.value.label)
const titleParts=computed(()=>String(props.item.title??'').split(/(실적\s*[·ㆍ]\s*추정)/g))
const timestamp=computed(()=>dateTime(props.item.occurredAt,{year:false}).split(' '))
</script>
<template>
  <article class="card mg-notification" role="link" :tabindex="busy?-1:0" :aria-disabled="busy" :aria-label="item.title+' · '+(item.organization?.name||'')+' · '+(item.read?'보관된 알림':'미보관 알림')" @click="open" @keydown.enter.prevent="open" @keydown.space.prevent="open" :class="[{'mg-read':item.read,'mg-unread':!item.read},'notification-kind-'+item.type.toLowerCase()]">
   <div class="mg-notification-body">
    <div class="mg-notification-meta"><span class="notification-type-label">{{types[item.type]||item.type}}<span v-if="item.type!=='OVERDUE'" class="notification-processing-status" :class="{'is-review':item.workflowStatus==='REVIEW_NEEDED'||(!item.workflowStatus&&status.label==='검토 필요'),'is-waiting':waiting}"><svg v-if="waiting" class="notification-wait-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>{{statusLabel}}</span></span><button type="button" class="notification-archive-button" :disabled="busy" :aria-label="item.title+(item.read?' 알림 보관 해제':' 알림 보관')" :title="item.read?'보관 해제':'보관'" @click.stop="emit('archive',item)" @keydown.stop><svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="item.read" d="M4 12v8h16v-8M8 7l4-4 4 4M12 3v12"/><path v-else d="M4 8h16v12H4zM3 4h18v4H3zM9 12h6"/></svg></button></div>
    <h3 :title="item.title"><template v-for="(part,index) in titleParts" :key="index"><span v-if="index%2" class="notification-title-term">{{part}}</span><template v-else>{{part}}</template></template></h3>
    <div class="notification-source"><div class="notification-organization"><strong>{{item.organization?.name}}</strong><span class="notification-org-code">{{item.organization?.code}}</span></div><span v-if="item.actor?.name" class="notification-actor">{{item.actor.name}} 회신</span></div>
   </div>
   <div class="mg-notification-action"><small class="notification-time" :class="item.type==='OVERDUE'?'mg-red':'muted'"><span>{{item.type==='OVERDUE'?'기한':'수신'}}</span><time :datetime="item.occurredAt"><span class="notification-date">{{timestamp[0]}}</span><span v-if="timestamp[1]" class="notification-time-separator" aria-hidden="true">·</span><span v-if="timestamp[1]" class="notification-clock">{{timestamp[1]}}</span></time></small></div>
  </article>
</template>
