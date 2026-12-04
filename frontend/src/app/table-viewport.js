import './viewport-screen.css'
// Keep long progress tables inside the remaining viewport without scrolling the page.
const observers=new WeakMap()

// .fill 표는 화면을 꽉 채우므로, 표 바깥에서 굴린 휠도 표 목록을 스크롤한다.
function canScrollY(el,deltaY){
 const s=getComputedStyle(el)
 if(!/auto|scroll/.test(s.overflowY)||el.scrollHeight<=el.clientHeight)return false
 return deltaY<0?el.scrollTop>0:el.scrollTop+el.clientHeight<el.scrollHeight-1
}
function forwardWheel(element,event){
 if(event.ctrlKey||!event.deltaY||element.contains(event.target)||!element.isConnected)return
 if(event.target.closest?.('[role="dialog"],.p-dialog,.p-drawer,.p-popover'))return
 for(let el=event.target;el&&el!==document.body;el=el.parentElement)if(canScrollY(el,event.deltaY))return
 const root=document.scrollingElement
 if(root&&root.scrollHeight>root.clientHeight)return
 element.scrollTop+=event.deltaMode===1?event.deltaY*16:event.deltaY
}

export default {
 mounted(element,binding){
  const resize=()=>{
   const height=Math.max(80,window.innerHeight-element.getBoundingClientRect().top-(binding.value??64))
   element.style.maxHeight=height+'px'
   if(!binding.modifiers.fill)return
   element.style.height=height+'px'
   // 아래쪽 여백이 예상보다 커서 화면 전체가 넘치면, 넘친 만큼 표를 줄여 바깥 스크롤을 없앤다.
   const root=document.scrollingElement,excess=root?root.scrollHeight-root.clientHeight:0
   if(excess>0){const fit=Math.max(80,height-excess)+'px';element.style.maxHeight=fit;element.style.height=fit}
  }
  const observer=new ResizeObserver(resize)
  observer.observe(element.parentElement)
  const header=document.querySelector('.topbar');if(header)observer.observe(header)
  window.addEventListener('resize',resize)
  const wheel=binding.modifiers.fill?(event)=>forwardWheel(element,event):null
  if(wheel)document.addEventListener('wheel',wheel,{passive:true})
  observers.set(element,()=>{observer.disconnect();window.removeEventListener('resize',resize);if(wheel)document.removeEventListener('wheel',wheel)})
  resize()
 },
 unmounted(element){observers.get(element)?.();observers.delete(element)},
}
