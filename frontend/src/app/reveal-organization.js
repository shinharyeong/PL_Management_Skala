import {nextTick} from 'vue'

const UNFOLD_MS = 375    // 펼친 내용이 열리는 시간(행을 머리글 아래로 다시 맞추는 스크롤도 같은 시간에 함께 움직인다)

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
const EASE_CSS = 'cubic-bezier(.65,0,.35,1)'   // ease와 거의 같은 곡선(펼침과 스크롤이 같이 움직이게)

// 행을 맨 위에 맞추려면 창과 표 스크롤 상자가 각각 어디로 가야 하는지 브라우저 계산(scrollIntoView)으로 구한 뒤 제자리로 돌린다.
function scrollTargets(row) {
  const boxes = []
  for (let el = row.parentElement; el; el = el.parentElement) if (el.scrollHeight > el.clientHeight) boxes.push(el)
  const page = document.scrollingElement || document.documentElement
  if (!boxes.includes(page)) boxes.push(page)
  const from = boxes.map(el => el.scrollTop)
  row.scrollIntoView({block:'start', inline:'nearest', behavior:'instant'})
  const to = boxes.map(el => el.scrollTop)
  boxes.forEach((el, i) => { el.scrollTop = from[i] })
  return boxes.map((el, i) => ({el, from: from[i], to: to[i]})).filter(m => m.from !== m.to)
}

// 펼침과 같은 시간 동안 가속·감속하며 스크롤한다.
function glide(moves, duration) {
  if (!moves.length) return Promise.resolve()
  return new Promise(resolve => {
    const start = performance.now()
    const step = now => {
      const t = Math.min(1, (now - start) / duration)
      moves.forEach(m => { m.el.scrollTop = m.from + (m.to - m.from) * ease(t) })
      if (t < 1) window.requestAnimationFrame(step); else resolve()
    }
    window.requestAnimationFrame(step)
  })
}

// 펼친 칸의 내용 높이를 0에서 실제 높이까지 키운다. 아래 행들도 같이 천천히 밀려 내려간다.
// 칸(td)의 안쪽 여백과 내용의 여백도 0에서 함께 키워야 처음에 여백만큼 툭 튀어나오지 않는다.
function unfold(detail) {
  const cell = detail?.querySelector(':scope > td')
  const body = cell?.firstElementChild
  if (!body) return Promise.resolve()
  const grow = el => {
    const s = getComputedStyle(el)
    return [{paddingTop:'0px', paddingBottom:'0px'}, {paddingTop:s.paddingTop, paddingBottom:s.paddingBottom}]
  }
  const [cellFrom, cellTo] = grow(cell)
  const [bodyFrom, bodyTo] = grow(body)
  const height = getComputedStyle(body).height
  body.style.overflow = 'hidden'
  const options = {duration:UNFOLD_MS, easing:EASE_CSS}
  const animations = [
    cell.animate([cellFrom, cellTo], options),
    body.animate([{...bodyFrom, height:'0px', opacity:0}, {...bodyTo, height, opacity:1}], options),
  ]
  return Promise.all(animations.map(a => a.finished.catch(() => {}))).finally(() => { body.style.overflow = '' })
}

// 알림으로 들어온 조직 행으로 바로 이동한 뒤 open()으로 행을 펼치고, 펼친 내용이 위에서 아래로 열리게 한다.
// open이 없으면(이미 펼친 경우) 이동만 한다. 움직임 줄이기 설정이면 바로 이동하고 애니메이션을 하지 않는다.
export async function revealOrganization(rowId, isCurrent = () => true, open) {
  await nextTick()
  await new Promise(resolve => window.requestAnimationFrame(resolve))
  if (!isCurrent()) return
  const row = document.getElementById(rowId)
  if (!row) return
  const still = reducedMotion()
  const snap = () => row.scrollIntoView({block:'start', inline:'nearest', behavior:'instant'})
  // 표 머리글(thead)이 스크롤 상자 위에 고정돼 있으면 그 높이만큼 띄워 조직 행이 머리글에 가리지 않게 한다.
  const head = row.closest('table')?.querySelector('thead')
  if (head && getComputedStyle(head).position === 'sticky') row.style.scrollMarginTop = `${head.offsetHeight + 8}px`
  snap()
  if (open) {
    // 회신을 불러오는 동안 펼친 칸을 숨겨 둔다(organization-tables.css). 행의 class는 Vue가 펼침 때 다시 쓰므로 data 속성을 쓴다.
    if (!still) row.dataset.opening = ''
    try { await open(); await nextTick() } finally { delete row.dataset.opening }
    if (!isCurrent()) return
    if (still) snap()
    else {
      // 접힌 상태에서는 아래 내용이 모자라 행이 맨 위까지 못 올라갈 수 있다.
      // 다 펼친 상태 기준으로 목표 위치를 먼저 구하고, 내용이 열리는 동안 같은 속도로 함께 맞춘다.
      const moves = scrollTargets(row)
      await Promise.all([unfold(row.nextElementSibling), glide(moves, UNFOLD_MS)])
    }
  }
  row.querySelector('button[aria-expanded]')?.focus({preventScroll:true})
}
