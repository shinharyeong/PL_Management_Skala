import {formatMoney} from '../lib/decimal-display.js'
import {calculatorConditionsSnapshot} from './calculator-conditions.js'
export function submissionGapCriteria(draft) {
  const c=calculatorConditionsSnapshot(draft)
  return {percentEnabled:c.rateEnabled,percent:c.rate,amountEnabled:c.amountEnabled,amount:c.minimum}
}
export function submissionGapLabel(criteria) {
  if(!criteria)return '금액이 변경된 항목의 소명을 작성해 주세요. (기존 요청 기준)'
  const parts=[]
  if(criteria.percentEnabled)parts.push(`차이율 ±${criteria.percent}% 이상`)
  if(criteria.amountEnabled)parts.push(`차이 금액 ${formatMoney(criteria.amount)}원 이상`)
  return parts.join(' · ')+(parts.length===2?' (모두 충족)':'')
}
