// 표 위에 겹쳐 뜨는 세로 스크롤바. 자리(여백)를 차지하지 않고, 마우스를 올렸을 때만 서서히 보인다.
// 브라우저 기본 세로 스크롤바는 CSS(.overlay-scroll)에서 숨기고, 이 막대가 대신 위치·끌기를 맡는다.
const states = new WeakMap()

function mount(el) {
  const host = el.parentElement
  // 인라인 position을 쓰면 확대 보기처럼 fixed로 띄우는 카드가 깨진다. 특이도 0 규칙(:where)으로만 기준점을 잡는다.
  host.classList.add('overlay-scroll-host')
  const bar = document.createElement('div')
  bar.className = 'overlay-scrollbar'
  bar.setAttribute('aria-hidden', 'true')
  host.appendChild(bar)

  const place = () => {
    const { scrollHeight: total, clientHeight: view, scrollTop } = el
    if (total <= view + 1) { bar.style.display = 'none'; return }
    const box = el.getBoundingClientRect(), base = host.getBoundingClientRect()
    const height = Math.max(32, view * view / total)
    const top = (scrollTop / (total - view)) * (view - height)
    Object.assign(bar.style, { display: '', height: height + 'px', top: (box.top - base.top + top) + 'px', right: (base.right - box.right + 2) + 'px' })
  }
  let hover = false, drag = null
  const show = () => bar.classList.toggle('visible', hover || !!drag)
  const enter = () => { hover = true; place(); show() }
  const leave = () => { hover = false; show() }
  const down = (event) => {
    event.preventDefault()
    drag = { y: event.clientY, top: el.scrollTop }
    bar.setPointerCapture(event.pointerId); show()
  }
  const move = (event) => {
    if (!drag) return
    const ratio = (el.scrollHeight - el.clientHeight) / (el.clientHeight - bar.offsetHeight || 1)
    el.scrollTop = drag.top + (event.clientY - drag.y) * ratio
  }
  const up = () => { drag = null; show() }

  el.addEventListener('scroll', place, { passive: true })
  for (const node of [el, bar]) { node.addEventListener('pointerenter', enter); node.addEventListener('pointerleave', leave) }
  bar.addEventListener('pointerdown', down)
  bar.addEventListener('pointermove', move)
  bar.addEventListener('pointerup', up)
  bar.addEventListener('pointercancel', up)
  const observer = new ResizeObserver(place)
  observer.observe(el)
  if (el.firstElementChild) observer.observe(el.firstElementChild)
  place()
  states.set(el, { bar, place, cleanup: () => { observer.disconnect(); el.removeEventListener('scroll', place); bar.remove(); host.classList.remove('overlay-scroll-host') } })
}

export default {
  mounted(el) { el.classList.add('overlay-scroll'); mount(el) },
  updated(el) { states.get(el)?.place() },
  unmounted(el) { states.get(el)?.cleanup(); states.delete(el) },
}
