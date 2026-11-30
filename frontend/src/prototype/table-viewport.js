import './viewport-screen.css'
// Keep long progress tables inside the remaining viewport without scrolling the page.
const observers=new WeakMap()
export default {
 mounted(element,binding){
  const resize=()=>{element.style.maxHeight=Math.max(80,window.innerHeight-element.getBoundingClientRect().top-(binding.value||64))+'px'}
  const observer=new ResizeObserver(resize)
  observer.observe(element.parentElement)
  const header=document.querySelector('.topbar');if(header)observer.observe(header)
  window.addEventListener('resize',resize)
  observers.set(element,()=>{observer.disconnect();window.removeEventListener('resize',resize)})
  resize()
 },
 unmounted(element){observers.get(element)?.();observers.delete(element)},
}
