import {homeMoney} from './home-money.js'

// Approximate numbers are used only for chart coordinates. Financial display strings stay intact.
export function layoutHomeWaterfall(steps, { plotHeight = 94 } = {}) {
  let previous=0
  const segments=steps.map(step=>{
    const parsed=Number(step.amount), value=Number.isFinite(parsed)?parsed:0, cost=step.kind==='DEDUCTION'
    const start=cost?previous:0, end=cost?previous-Math.abs(value):value
    previous=end
    return {...step,start,end,cost}
  })
  const maximum=Math.max(0,...segments.flatMap(s=>[s.start,s.end]))
  const minimum=Math.min(0,...segments.flatMap(s=>[s.start,s.end]))
  const range=maximum-minimum||1
  const y=value=>24+(maximum-value)/range*plotHeight
  return {zero:y(0),labelTop:34+plotHeight,chartHeight:66+plotHeight,bars:segments.map(s=>({...s,top:y(Math.max(s.start,s.end)),height:Math.max(1,Math.abs(y(s.start)-y(s.end))),end:y(s.end)}))}
}

// API names and child amounts are preserved for pointer and keyboard readers.
export function waterfallStepDescription(step) {
  return [step.name,step.kind==='DEDUCTION'?'차감':'합계',homeMoney(step.amount)+'억원',
    ...(step.breakdown||[]).map(part=>part.name+' '+homeMoney(part.amount)+'억원')].join(' · ')
}

// 좁은 칸용 세로 폭포: 항목을 위에서 아래로 쌓고, 각 막대의 가로 위치를 % 로 돌려준다.
export function layoutHomeFlowRows(steps) {
  let previous=0
  const rows=steps.map(step=>{
    const parsed=Number(step.amount), value=Number.isFinite(parsed)?parsed:0, cost=step.kind==='DEDUCTION'
    const start=cost?previous:0, end=cost?previous-Math.abs(value):value
    previous=end
    return {...step,start,end,cost}
  })
  const points=rows.flatMap(r=>[r.start,r.end])
  const maximum=Math.max(0,...points), minimum=Math.min(0,...points), range=maximum-minimum||1
  const x=value=>(value-minimum)/range*100
  return rows.map(r=>{const a=x(Math.min(r.start,r.end)),z=x(Math.max(r.start,r.end));return {...r,left:a,width:Math.max(.6,z-a)}})
}
