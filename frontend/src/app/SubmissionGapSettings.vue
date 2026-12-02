<script setup>
import {computed,ref} from 'vue'
import {convertMinimumUnit} from './calculator-conditions.js'
import {submissionGapCriteria,submissionGapLabel} from './submission-gap-criteria.js'
import './submission-gap-settings.css'

const props=defineProps({modelValue:{type:Object,required:true},locked:Boolean,fixedCriteria:Object,error:String,busy:Boolean})
const emit=defineEmits(['update:modelValue'])
const amountUnit=ref('THOUSAND')
const legacy=computed(()=>props.locked&&!props.fixedCriteria)
const criteria=computed(()=>props.locked?props.fixedCriteria:{percentEnabled:props.modelValue.rateEnabled,percent:props.modelValue.rate,amountEnabled:props.modelValue.amountEnabled,amount:props.modelValue.minimum})
const amountInput=computed(()=>convertMinimumUnit(criteria.value?.amount||'0','KRW',amountUnit.value))
const summary=computed(()=>{
  if(props.locked)return submissionGapLabel(props.fixedCriteria)
  try{return submissionGapLabel(submissionGapCriteria(props.modelValue))}catch{return ''}
})
function update(key,value){if(!props.locked&&!props.busy)emit('update:modelValue',{...props.modelValue,[key]:value})}
</script>

<template>
  <section class="card request-gap" aria-labelledby="request-gap-title">
    <header class="request-gap-heading">
      <h2 id="request-gap-title">소명 작성 기준</h2>
      <span class="request-gap-fixed"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>{{locked?'발송 기준':'발송 후 고정'}}</span>
    </header>
    <div v-if="!legacy" class="request-gap-grid">
      <div class="request-gap-condition" :class="{enabled:criteria.percentEnabled,locked}">
        <button type="button" class="request-gap-toggle" :aria-pressed="criteria.percentEnabled" :disabled="locked||busy" @click="update('rateEnabled',!criteria.percentEnabled)">
          <span class="request-gap-check" aria-hidden="true"><svg v-if="criteria.percentEnabled" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 8 3 3 7-7"/></svg></span>
          <span>차이율</span><span class="request-gap-state">{{criteria.percentEnabled?'사용':'사용 안 함'}}</span>
        </button>
        <div class="request-gap-value" :class="{inactive:!criteria.percentEnabled}">
          <span class="request-gap-prefix">±</span><input :value="criteria.percent" type="text" inputmode="decimal" aria-label="소명 작성 차이율" :disabled="locked||busy||!criteria.percentEnabled" @input="update('rate',$event.target.value)" /><span>% 이상</span>
        </div>
      </div>
      <div class="request-gap-condition" :class="{enabled:criteria.amountEnabled,locked}">
        <button type="button" class="request-gap-toggle" :aria-pressed="criteria.amountEnabled" :disabled="locked||busy" @click="update('amountEnabled',!criteria.amountEnabled)">
          <span class="request-gap-check" aria-hidden="true"><svg v-if="criteria.amountEnabled" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 8 3 3 7-7"/></svg></span>
          <span>차이 금액</span><span class="request-gap-state">{{criteria.amountEnabled?'사용':'사용 안 함'}}</span>
        </button>
        <div class="request-gap-value" :class="{inactive:!criteria.amountEnabled}">
          <input :value="amountInput" type="text" inputmode="decimal" aria-label="소명 작성 차이 금액" :disabled="locked||busy||!criteria.amountEnabled" @input="update('minimum',convertMinimumUnit($event.target.value,amountUnit,'KRW'))" />
          <select v-model="amountUnit" aria-label="소명 작성 금액 단위" :disabled="busy||!criteria.amountEnabled"><option value="THOUSAND">천원</option><option value="HUNDRED_MILLION">억원</option></select><span>이상</span>
        </div>
      </div>
    </div>
    <footer class="request-gap-summary" :class="{invalid:!!error}">
      <svg v-if="!error" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
      <span v-if="error" role="alert">{{error}}</span><span v-else>{{summary}}</span>
    </footer>
  </section>
</template>
