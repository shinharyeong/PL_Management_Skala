<script setup>
import copy from './copy-text.js'
import {computed,watch,onBeforeUnmount} from 'vue'
import {useAppStore} from './live-store.js'
const store=useAppStore(),toast=computed(()=>store.toast)
const parts=computed(()=>toast.value?.message.split(' · ')||[])
let timer
watch(()=>toast.value?.id,()=>{
 clearTimeout(timer)
 const current=toast.value
 if(current&&current.tone!=='error')timer=setTimeout(()=>store.dismissToast(current.id),7000)
})
onBeforeUnmount(()=>clearTimeout(timer))
</script>
<template>
 <Teleport to="body"><div class="feedback-toast-host" :aria-live="toast?.tone==='error'?'assertive':'polite'" aria-atomic="true"><Transition name="feedback-toast" mode="out-in"><section v-if="toast" :key="toast.id" class="feedback-toast" :class="{'feedback-toast-error':toast.tone==='error'}" :role="toast.tone==='error'?'alert':'status'" aria-label="처리 결과"><div class="feedback-toast-content"><strong>{{toast.tone==='error'?'확인이 필요합니다':'안내'}}</strong><p>{{parts[0]}}</p><details v-if="parts.length>1"><summary><span data-copy-key="feedbackText.text001">{{ copy.feedbackText.text001 }}</span></summary><p>{{parts.slice(1).join(' · ')}}</p></details></div><button type="button" aria-label="안내 닫기" @click="store.dismissToast(toast.id)"><span data-copy-key="feedbackText.text002">{{ copy.feedbackText.text002 }}</span></button></section></Transition></div></Teleport>
</template>
<style>
.feedback-toast-host{position:fixed;z-index:1000;bottom:max(24px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:min(620px,calc(100% - 32px));pointer-events:none}
.feedback-toast{display:flex;align-items:flex-start;gap:20px;padding:16px 18px;border:1px solid #c9dfd2;border-left:5px solid #0e8448;border-radius:14px;background:#eef8f2;color:#0b3d24;box-shadow:0 10px 32px rgba(14,132,72,.16),0 2px 6px rgba(16,24,20,.06);pointer-events:auto;max-height:40dvh;overflow:auto;font:inherit;font-size:14px;line-height:1.6;overflow-wrap:anywhere}
.feedback-toast strong{color:#0e8448}
.feedback-toast-error{background:#fff1f2;border:1px solid #f3c4c8;border-left:5px solid #d12c38;color:#8f1b25;box-shadow:0 10px 32px rgba(209,44,56,.14),0 2px 6px rgba(16,24,20,.06)}
.feedback-toast-error strong{color:#b3202c}
.feedback-toast-content{flex:1;min-width:0}.feedback-toast strong{font-weight:700}.feedback-toast p{margin:5px 0 0}.feedback-toast details{margin-top:8px;font-size:12px}.feedback-toast summary{cursor:pointer;text-decoration:underline}.feedback-toast button{flex-shrink:0;border:1px solid currentColor;color:inherit;background:#ffffffb3;border-radius:999px;min-height:36px;padding:6px 14px;font:inherit;font-weight:600;cursor:pointer;transition:background-color .18s ease}.feedback-toast button:hover{background:#fff}.feedback-toast button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
/* 아래에서 살짝 떠오르며 나타나고, 사라질 땐 더 짧게 가라앉는다. */
.feedback-toast-enter-active{transition:opacity .32s cubic-bezier(.22,1,.36,1),transform .38s cubic-bezier(.22,1,.36,1)}
.feedback-toast-leave-active{transition:opacity .2s ease,transform .2s ease}
.feedback-toast-enter-from{opacity:0;transform:translateY(14px) scale(.98)}
.feedback-toast-leave-to{opacity:0;transform:translateY(8px)}
@media(prefers-reduced-motion:reduce){.feedback-toast-enter-active,.feedback-toast-leave-active{transition:opacity .15s linear}.feedback-toast-enter-from,.feedback-toast-leave-to{transform:none}.feedback-toast button{transition:none}}
@media(max-width:600px){.feedback-toast-host{bottom:max(12px,env(safe-area-inset-bottom))}.feedback-toast{padding:14px;gap:12px}}
</style>
