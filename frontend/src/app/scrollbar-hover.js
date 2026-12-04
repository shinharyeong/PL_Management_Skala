// 스크롤 영역에 마우스가 들어오면 스크롤바를 서서히 보이고, 나가면 서서히 숨긴다.
// 색은 display-preview.css의 --sb-thumb가 받는다. 요소의 transition을 덮어쓰지 않도록 Web Animations로 움직인다.
const SHOW = 'rgba(75, 92, 83, 0.4)'
const HIDE = 'rgba(75, 92, 83, 0)'
const shown = new Set()

function canScroll(el) {
  if (el === document.scrollingElement) return el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth
  const style = getComputedStyle(el)
  return (/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight)
    || (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth)
}

function fade(el, show) {
  const from = getComputedStyle(el).getPropertyValue('--sb-thumb').trim() || HIDE
  el._sbFade?.cancel()
  const anim = el.animate({ '--sb-thumb': [from, show ? SHOW : HIDE] }, { duration: show ? 160 : 360, easing: 'ease-out', fill: 'forwards' })
  el._sbFade = anim
  if (!show) anim.onfinish = () => { if (el._sbFade === anim) { anim.cancel(); el._sbFade = null } }
}

function update(target) {
  const next = new Set()
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) if (canScroll(el)) next.add(el)
  for (const el of shown) if (!next.has(el)) fade(el, false)
  for (const el of next) if (!shown.has(el)) fade(el, true)
  shown.clear()
  next.forEach((el) => shown.add(el))
}

if (typeof document !== 'undefined' && typeof Element !== 'undefined' && 'animate' in Element.prototype) {
  document.addEventListener('pointerover', (event) => update(event.target), { passive: true })
  document.addEventListener('pointerout', (event) => { if (!event.relatedTarget) update(null) }, { passive: true })
}
