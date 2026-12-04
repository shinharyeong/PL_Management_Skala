<script setup>
// 새 랜딩(냉장고 시안): 인트로 → 냉장고 문이 열리며 엑셀 문서가 쏟아지는 3D 히어로 → 소개 장면들.
// '시작하기'를 누르면 문서가 냉장고로 돌아가고 문으로 줌인한 뒤 로그인으로 넘어간다.
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import './fridge-landing.css'

const router = useRouter()
const page = ref(null), intro = ref(null), hero = ref(null), holder = ref(null)
const introOn = ref(false), exit = ref(null)
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = ms => new Promise(done => setTimeout(done, ms))
let scene = null, busy = false, unmounted = false
const cleanups = []

/** 시작하기: 3D가 있으면 문서를 냉장고에 넣고 문으로 줌인한 뒤, 없으면 바로 로그인으로 간다. */
function start() {
  if (busy) return
  busy = true
  if (!reduce && scene) scene.packUp(); else router.push({ name: 'login' })
}
/** 줌인 진행도(0~1)에 맞춰 문이 화면을 채워 갈수록 로그인 바탕색이 점점 짙게 덮인다. 줌인과 같은 시계라 끊기지 않는다. */
function fadeOut(z) {
  const k = Math.min(1, Math.max(0, (z - .3) / .7))
  exit.value?.style.setProperty('--cover', String(k * k * (3 - 2 * k)))
}
/** 줌인이 끝나 화면이 로그인 바탕색으로 다 덮이면 로그인 화면으로 넘긴다. 로그인 내용은 같은 바탕 위에서 살짝 다가오며 나타난다. */
function toLogin() {
  if (unmounted) return
  const root = document.documentElement
  root.classList.add('fl-arrive')
  setTimeout(() => root.classList.remove('fl-arrive'), 900)
  router.push({ name: 'login' })
}
/** 서비스 살펴보기: 다음 장면으로 내려간다. */
function explore() {
  hero.value?.nextElementSibling?.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth' })
}

function playIntro(heroReady) {
  let open
  const gate = new Promise(done => open = done)
  if (reduce || !intro.value) { intro.value?.remove(); open(); return gate }
  introOn.value = true
  Promise.race([Promise.all([wait(1700), heroReady]), wait(4200)]).then(() => {
    if (unmounted) return
    const word = intro.value.querySelector('.intro-word'), logo = page.value.querySelector('.nav .logo')
    const a = word.getBoundingClientRect(), b = logo.getBoundingClientRect()
    const sc = b.height * .62 / a.height // 로고 속 글자 크기에 맞춘다
    word.style.transform = `translate(${b.left + b.width / 2 - a.left - a.width * sc / 2}px, ${b.top + b.height / 2 - a.top - a.height * sc / 2}px) scale(${sc})`
    intro.value.classList.add('fly'); open()
    setTimeout(() => { introOn.value = false }, 650)
    setTimeout(() => intro.value?.remove(), 1000)
  })
  return gate
}

function buildDecor() {
  // 3D가 못 뜰 때 대신 보이는 복셀 격자, 맨 아래 점 장식
  const v = page.value.querySelector('#voxel')
  for (let i = 0; i < 900; i++) {
    const x = i % 30, y = Math.floor(i / 30), h = Math.sin(x / 3) + Math.cos(y / 4)
    const el = document.createElement('i')
    if ((x * 7 + y * 13) % 53 === 0) el.className = 'hot'
    else if (h > .6) el.className = 'up'
    v.appendChild(el)
  }
  const dots = page.value.querySelector('#dots')
  for (let i = 0; i < 160; i++) { const d = document.createElement('i'); if (i % 23 === 5) d.className = 'g'; dots.appendChild(d) }
}

function watchScenes() {
  // 화면에 들어온 장면: 글자를 밝히고 내비 문구를 타자기처럼 바꾼다
  const tick = page.value.querySelector('#tick')
  let typing
  const type = text => {
    clearInterval(typing)
    if (reduce) { tick.textContent = text; return }
    let n = 0; tick.textContent = ''
    typing = setInterval(() => { tick.textContent = text.slice(0, ++n); if (n >= text.length) clearInterval(typing) }, 55)
  }
  const io = new IntersectionObserver(entries => entries.forEach(e => {
    e.target.querySelectorAll('.reveal').forEach(r => r.classList.toggle('on', e.isIntersecting))
    if (e.isIntersecting && tick.textContent !== e.target.dataset.name) type(e.target.dataset.name)
  }), { threshold: .45 })
  page.value.querySelectorAll('.scene').forEach(s => io.observe(s))
  cleanups.push(() => { io.disconnect(); clearInterval(typing) })
  // 기능 목록: 누른 항목만 밝게 펼친다
  const items = [...page.value.querySelectorAll('#feat li')]
  items.forEach(li => li.addEventListener('click', () => items.forEach(x => x.classList.toggle('on', x === li))))
}

onMounted(async () => {
  buildDecor()
  watchScenes()
  let ready
  const heroReady = new Promise(done => ready = done)
  const gate = playIntro(heroReady)
  // 3D 히어로가 못 뜨면(모델 로드 실패) 4초 뒤 CSS 격자와 문구를 되살린다
  const fallback = setTimeout(() => { if (!holder.value?.querySelector('canvas')) hero.value?.classList.remove('has-3d') }, 4000)
  cleanups.push(() => clearTimeout(fallback))
  try {
    await document.fonts.ready
    const { mountFridgeHero } = await import('./fridge-landing-scene.js')
    if (unmounted) return
    const mounted = await mountFridgeHero({ hero: hero.value, holder: holder.value, gate, onReady: ready, onDive: fadeOut, onPacked: toLogin })
    if (unmounted) { mounted.dispose(); return }
    scene = mounted
  } catch (error) {
    console.warn('3D 히어로를 그리지 못해 CSS 격자로 대신합니다.', error)
    ready()
    hero.value?.classList.remove('has-3d')
  }
})
onUnmounted(() => {
  unmounted = true
  scene?.dispose()
  cleanups.forEach(off => off())
})
</script>

<template>
<div ref="page" class="fl-page" :class="{ 'intro-on': introOn }">
  <div class="intro" ref="intro" aria-hidden="true"><div class="intro-word"><b data-ch="셀" style="--i:0">셀</b><b data-ch="장" style="--i:1">장</b><b data-ch="고" style="--i:2">고</b></div></div>

  <nav class="nav" aria-label="주 메뉴">
    <img class="logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="78" height="30">
    <div class="ticker" aria-live="polite"><i>→</i><span id="tick">서비스 소개</span><span class="caret" aria-hidden="true"></span></div>
    <a class="btn primary" href="#/login" @click.prevent="start">시작하기</a>
  </nav>

  <main>
    <section ref="hero" class="scene hero has-3d" data-name="서비스 소개">
      <div class="voxel3d" ref="holder" aria-hidden="true"></div>
      <div class="voxel" aria-hidden="true"><div class="voxel-grid" id="voxel"></div></div>
      <div class="hero-copy">
        <span class="pill-eyebrow">경영기획 손익 관리 · 경영팀을 부탁해</span>
        <h1>숫자와 이유를, 한곳에.<br><em>셀장고</em>와 함께 이번 달 마감을</h1>
        <div class="ctas"><a class="btn primary" href="#/login" @click.prevent="start">셀장고 시작하기 <span aria-hidden="true">↗</span></a><a class="btn ghost" href="#/" @click.prevent="explore">서비스 살펴보기</a></div>
      </div>
      <div class="mouse" aria-hidden="true"></div>
      <button type="button" class="replay" id="replay">냉장고 다시 열기</button>
    </section>

    <section class="scene center" data-name="셀장고">
      <p class="muted reveal" style="font-size:20px;margin-bottom:20px">엑셀 제출부터 Gap 비교, 소명 검토와 전사 손익까지</p>
      <div class="wordmark reveal"><b>셀</b>장고</div>
    </section>

    <section class="scene center" data-name="쌓인 소명">
      <p class="muted reveal" style="font-size:18px">2024년부터 지금까지, 10개 조직</p>
      <h2 class="lead reveal" style="margin-top:14px">차이마다 남긴 이유</h2>
      <div class="big-num reveal">6,173건</div>
      <p class="reveal" style="color:var(--ink-3);font-size:15px">계획과 실적이 어긋난 셀마다 담당자가 쓴 소명입니다. (수치는 시연 데이터 기준 예시)</p>
    </section>

    <section class="scene center" data-name="함께 쓰는 업무">
      <span class="eyebrow reveal">문제 정의</span>
      <h2 class="lead reveal" style="margin-top:14px;line-height:1.35">보내는 사람도,<br>확인하는 사람도 편하게.</h2>
      <div class="sides reveal">
        <div class="side"><span class="eyebrow">입장 1</span><h3>조직 담당자</h3><p class="muted">요청을 확인하고, 시트를 올리고,<br>차이에 이유를 답합니다.</p></div>
        <div class="link"><div class="node">셀장고</div></div>
        <div class="side"><span class="eyebrow">입장 2</span><h3>경영기획팀</h3><p class="muted">요청을 보내고, Gap을 검토하고,<br>전사 손익을 확정합니다.</p></div>
      </div>
    </section>

    <section class="scene" data-name="월간 마감 흐름">
      <span class="eyebrow reveal">월간 마감</span>
      <h2 class="lead reveal" style="margin-top:12px">매달의 손익 관리, 흐름은 더 단순하게.</h2>
      <div class="timeline reveal">
        <div class="step top" style="left:10%"><span class="eyebrow">단계 01</span><h3>제출 요청</h3><p class="muted">조직마다 기한과 양식을 한 번에</p></div>
        <div class="step bot" style="left:30%"><span class="eyebrow">단계 02</span><h3>엑셀 제출</h3><p class="muted">올리면 바로 셀 단위로 읽어 둡니다</p></div>
        <div class="step top" style="left:50%"><span class="eyebrow">단계 03</span><h3>Gap 비교</h3><p class="muted">계획·직전 추정과 다른 셀만 골라</p></div>
        <div class="step bot" style="left:70%"><span class="eyebrow">단계 04</span><h3>소명·검토</h3><p class="muted">이유를 받고 승인하거나 되묻습니다</p></div>
        <div class="step top" style="left:90%"><span class="eyebrow">단계 05</span><h3>전사 손익</h3><p class="muted">확정본이 홈 숫자로 바로 반영</p></div>
      </div>
    </section>

    <section class="scene" data-name="기능 살펴보기">
      <div class="show">
        <div>
          <span class="eyebrow">솔루션</span>
          <h2 class="lead" style="font-size:34px;margin-top:10px">기능과 이용 흐름</h2>
          <ol class="feat" id="feat">
            <li class="on"><small>01</small><div><h3>전사 손익 현황</h3><p>매출·영업비용·영업이익을 계획 대비로 한눈에 보고, 사업부별 손익과 원인 Top 3까지 이어서 봅니다.</p></div></li>
            <li><small>02</small><div><h3>월간 관리</h3><p>조직별 제출 상태와 Gap 셀을 탭으로 열어 소명을 검토합니다.</p></div></li>
            <li><small>03</small><div><h3>연간 계획</h3><p>다음 해 계획을 받고 확정본을 관리합니다.</p></div></li>
            <li><small>04</small><div><h3>AI 보고서</h3><p>쌓인 이유를 근거로 손익 보고 자료를 정리합니다.</p></div></li>
          </ol>
        </div>
        <div class="app" aria-label="전사 손익 현황 화면 예시">
          <div class="app-top"><i></i><i></i><i></i></div>
          <div class="app-grid">
            <div class="tile hero-tile"><small>매출</small><b>8,883.34</b><span class="chip"><span class="down">-55.50</span> 계획 대비</span></div>
            <div class="tile"><small>영업비용</small><b>7,026.26</b><span class="chip"><span class="up">+23.54</span> 계획 대비</span></div>
            <div class="tile"><small>영업이익</small><b>1,857.07</b><span class="chip"><span class="down">-79.05</span> 계획 대비</span></div>
            <div class="rows">
              <div class="row head"><span>손익 항목</span><span>11월 실적</span><span>계획 대비</span><span>차이율</span></div>
              <div class="row"><span>매출</span><span>8,883.34</span><span class="down">-55.50</span><span class="down">-0.6%</span></div>
              <div class="row"><span>기본료</span><span>6,938.08</span><span class="down">-13.55</span><span class="down">-0.2%</span></div>
              <div class="row"><span>영업비용</span><span>7,026.26</span><span class="up">+23.54</span><span class="up">0.3%</span></div>
              <div class="row" style="border:0"><span>영업이익</span><span>1,857.07</span><span class="down">-79.05</span><span class="down">-4.1%</span></div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="scene" data-name="만든 사람들">
      <span class="eyebrow">팀</span>
      <h2 class="lead" style="margin-top:10px">경영팀을 부탁해</h2>
      <div class="team">
        <div class="member"><div class="photo">A</div><div><h3>이름<em>PM</em></h3><p class="muted">요구사항·일정 관리</p></div></div>
        <div class="member"><div class="photo">B</div><div><h3>이름<em>Frontend</em></h3><p class="muted">화면 설계와 구현</p></div></div>
        <div class="member"><div class="photo">C</div><div><h3>이름<em>Backend</em></h3><p class="muted">API와 데이터 구조</p></div></div>
        <div class="member"><div class="photo">D</div><div><h3>이름<em>AI</em></h3><p class="muted">에이전트와 보고서</p></div></div>
        <div class="member"><div class="photo">E</div><div><h3>이름<em>Infra</em></h3><p class="muted">배포와 운영</p></div></div>
      </div>
    </section>
    <div class="dots" id="dots" aria-hidden="true"></div>
  </main>
  <div ref="exit" class="fl-exit" aria-hidden="true"></div>
</div>
</template>
