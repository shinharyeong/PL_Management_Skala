<script setup>
import PDialog from 'primevue/dialog'
import { onBeforeUnmount } from 'vue'
import { businessConfirmation as confirmation, settleBusinessConfirmation as settle } from './business-confirm.js'
onBeforeUnmount(() => settle(false))
</script>
<template>
  <PDialog :visible="!!confirmation" modal :header="confirmation?.title" :style="{width:'min(520px, calc(100vw - 32px))'}" :draggable="false" :dismissable-mask="false" :close-on-escape="true" :aria-describedby="confirmation?.message ? 'business-confirm-message' : undefined" @update:visible="value => { if(!value) settle(false) }">
    <div v-if="confirmation" class="business-confirm-content"><p v-if="confirmation.message" id="business-confirm-message">{{confirmation.message}}</p><p v-if="confirmation.impact" class="business-confirm-impact">{{confirmation.impact}}</p><dl v-if="confirmation.details?.length"><template v-for="(detail,index) in confirmation.details" :key="index"><dt>{{detail.label}}</dt><dd>{{detail.value}}</dd></template></dl></div>
    <template #footer><button type="button" class="btn" autofocus @click="settle(false)">취소</button><button type="button" class="btn primary" :class="{'business-confirm-danger':confirmation?.tone==='danger'}" @click="settle(true)">{{confirmation?.confirmLabel}}</button></template>
  </PDialog>
</template>
<style>
.business-confirm-impact{padding:10px 12px;background:#fff3e0;border-left:3px solid #a35500;border-radius:6px;color:#a35500}
.business-confirm-danger{background:#d22030!important;border-color:#d22030!important;color:white!important}
.business-confirm-content {font-size:13px;color:#495a51;line-height:1.7;word-break:keep-all;overflow-wrap:anywhere;} /* 한글도 단어 단위로 줄바꿈(긴 이메일·코드는 넘치지 않게 끊음) */
.p-dialog .p-dialog-title {word-break:keep-all;}
.business-confirm-content p {margin:0 0 14px;white-space:pre-line;}
.business-confirm-content dl {display:grid;grid-template-columns:75px minmax(0,1fr);gap:8px 12px;margin:0;padding:12px;background:#f6f9f7;border-radius:8px;font-size:12px;}
.business-confirm-content dt {color:#7b9085;}
.business-confirm-content dd {margin:0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:170px;overflow:auto;}
</style>
