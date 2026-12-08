<script setup>
// 새 랜딩(냉장고 시안): 인트로 → 냉장고 문이 열리며 엑셀 문서가 쏟아지는 3D 히어로 → 소개 장면들.
// '시작하기'를 누르면 문서가 냉장고로 돌아가고 문으로 줌인한 뒤 로그인으로 넘어간다.
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import './fridge-landing.css'

const router = useRouter()
const page = ref(null), intro = ref(null), hero = ref(null), holder = ref(null)
const introOn = ref(false), exit = ref(null)
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = ms => new Promise(done => setTimeout(done, ms))
let scene = null, busy = false, unmounted = false
const cleanups = []

// 기능 살펴보기: 입장(액터)을 고르면 그 입장에서 쓰는 기능 목록이, 기능을 고르면 실제 화면 캡처(시연용 합성 데이터)가 나온다.
const actors = [
  { name: '조직 담당자', features: [
    { shot: 'org-requests', title: '요청함', text: '경영기획팀이 보낸 제출 요청과 소명 요청을 회신 기한과 함께 봅니다.' },
    { shot: 'org-upload', title: '엑셀 제출', text: '받은 양식에 맞춰 작성한 시트를 올리면 형식과 숫자를 먼저 검사합니다.' },
    { shot: 'org-explanation', title: '소명 작성', text: '지난 승인본과 달라진 셀을 확인하고, 항목마다 이유를 적어 보냅니다.' },
    { shot: 'org-history', title: '제출 이력', text: '지금까지 낸 월간 시트와 연간 계획이 어떻게 처리됐는지 찾아봅니다.' },
  ] },
  { name: '경영기획팀', features: [
    { shot: 'home', title: '전사 손익 현황', text: '매출, 비용, 영업이익을 계획·지난 전망과 비교하고 이번 달 마감이 어디까지 왔는지 봅니다.' },
    { shot: 'monthly', title: '월간 관리', text: '조직별 제출 상태를 보고, 기준을 넘는 차이에 소명을 요청합니다. 답이 오면 수락하거나 다시 묻습니다.' },
    { shot: 'annual', title: '연간 계획', text: '조직별 연간 계획을 받아 승인합니다. 여기서 확정한 계획이 월간 비교의 기준이 됩니다.' },
    { shot: 'notifications', title: '알림 모아보기', text: '제출, 소명 도착, 기한 초과 알림을 날짜순으로 보고, 누르면 그 조직의 검토 화면으로 갑니다.' },
    { shot: 'insights', title: '소명 추적 에이전트', text: '“다음 달 반영”, “일회성”처럼 소명에서 한 말이 이후 실적에서 지켜졌는지 달마다 확인합니다.' },
    { shot: 'reports', title: '보고서 자료 생성 에이전트', text: '저장한 틀이나 PDF를 고르면 확정된 숫자와 소명으로 보고서를 채웁니다. 표나 차트는 말로 요청해 넣고, PDF나 XLSX로 받습니다.' },
  ] },
  { name: '경영진', features: [
    { shot: 'pl-agent', title: '손익 관계도', text: '전사 손익을 가운데 두고 조직별 계획 차이와 소명을 이어서 보여 줍니다.' },
    { shot: 'pl-agent-chat', title: 'P&L Agent 대화', text: '“계획에 못 미친 조직은?”처럼 물으면 확정된 숫자와 소명을 근거로 답합니다.' },
  ] },
]
const actorIndex = ref(1), featureIndex = ref(0)
const features = computed(() => actors[actorIndex.value].features)
const feature = computed(() => features.value[featureIndex.value])
function pickActor(i) { actorIndex.value = i; featureIndex.value = 0 }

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
  // 3D가 못 뜰 때 대신 보이는 복셀 격자
  const v = page.value.querySelector('#voxel')
  for (let i = 0; i < 900; i++) {
    const x = i % 30, y = Math.floor(i / 30), h = Math.sin(x / 3) + Math.cos(y / 4)
    const el = document.createElement('i')
    if ((x * 7 + y * 13) % 53 === 0) el.className = 'hot'
    else if (h > .6) el.className = 'up'
    v.appendChild(el)
  }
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
        <span class="pill-eyebrow">경영기획팀 손익 관리 서비스</span>
        <h1>손익 마감, 엑셀 메일 없이</h1>
        <p class="hero-sub">조직은 시트를 올리고 달라진 숫자에 이유를 적습니다.<br>경영기획팀은 그걸 검토해 <em>셀장고</em>에서 전사 손익을 확정합니다.</p>
        <div class="ctas"><a class="btn primary" href="#/login" @click.prevent="start">셀장고 시작하기 <span aria-hidden="true">↗</span></a><a class="btn ghost" href="#/" @click.prevent="explore">서비스 살펴보기</a></div>
      </div>
      <div class="mouse" aria-hidden="true"></div>
      <button type="button" class="replay" id="replay">냉장고 다시 열기</button>
    </section>

    <section class="scene center" data-name="셀장고">
      <p class="muted reveal" style="font-size:20px;margin-bottom:20px">엑셀 셀을 넣어 두는 냉장고</p>
      <div class="wordmark reveal"><b>셀</b>장고</div>
    </section>


    <section class="scene center" data-name="누가 쓰나요">
      <span class="eyebrow reveal">사용자</span>
      <h2 class="lead reveal" style="margin-top:14px;line-height:1.35">조직 담당자, 경영기획팀, 경영진이<br>같은 숫자를 봅니다.</h2>
      <div class="sides reveal">
        <div class="side"><span class="eyebrow">입장 1</span><h3>조직 담당자</h3><p class="muted">요청받은 시트를 올리고, <br>달라진 숫자에 이유를 적습니다.</p></div>
        <div class="link"><div class="node">제출·소명</div></div>
        <div class="side"><span class="eyebrow">입장 2</span><h3>경영기획팀</h3><p class="muted">요청을 보내고 차이가 큰 항목을 <br>검토해 전사 손익을 확정합니다.</p></div>
        <div class="link"><div class="node">확정 손익</div></div>
        <div class="side"><span class="eyebrow">입장 3</span><h3>경영진</h3><p class="muted">확정된 손익을 보고, 궁금한 건 <br>P&amp;L Agent에 바로 묻습니다.</p></div>
      </div>
    </section>

    <section class="scene" data-name="월간 마감 흐름">
      <span class="eyebrow reveal">월간 마감</span>
      <h2 class="lead reveal" style="margin-top:12px">한 달 마감은 이렇게 진행됩니다</h2>
      <div class="timeline reveal">
        <div class="step top" style="left:10%"><span class="eyebrow">단계 01</span><h3>제출 요청</h3><p class="muted">조직마다 양식과 기한을 보냅니다</p></div>
        <div class="step bot" style="left:30%"><span class="eyebrow">단계 02</span><h3>엑셀 제출</h3><p class="muted">올린 시트의 형식과 숫자를 먼저 검사합니다</p></div>
        <div class="step top" style="left:50%"><span class="eyebrow">단계 03</span><h3>Gap 비교</h3><p class="muted">계획이나 지난 전망과 달라진 셀만 봅니다</p></div>
        <div class="step bot" style="left:70%"><span class="eyebrow">단계 04</span><h3>소명·검토</h3><p class="muted">이유를 받아 수락하거나 다시 묻습니다</p></div>
        <div class="step top" style="left:90%"><span class="eyebrow">단계 05</span><h3>전사 손익</h3><p class="muted">모든 조직이 승인되면 전사 손익이 확정됩니다</p></div>
      </div>
    </section>

    <section class="scene" data-name="기능 살펴보기">
      <div class="show">
        <div>
          <span class="eyebrow">기능</span>
          <h2 class="lead" style="font-size:34px;margin-top:10px">역할마다 쓰는 화면</h2>
          <div class="actors" role="tablist" aria-label="입장 선택">
            <button v-for="(a, i) in actors" :key="a.name" type="button" role="tab" :aria-selected="i === actorIndex" :class="{ on: i === actorIndex }" @click="pickActor(i)"><small>입장 {{ i + 1 }}</small>{{ a.name }}</button>
          </div>
          <ol class="feat" id="feat">
            <li v-for="(f, i) in features" :key="f.shot" :class="{ on: i === featureIndex }" @click="featureIndex = i"><small>{{ String(i + 1).padStart(2, '0') }}</small><div><h3>{{ f.title }}</h3><p>{{ f.text }}</p></div></li>
          </ol>
        </div>
        <figure class="shot">
          <div class="shot-top"><i></i><i></i><i></i></div>
          <img id="feat-shot" :src="`/assets/landing/${feature.shot}.png`" :alt="`${actors[actorIndex].name} · ${feature.title} 화면`" width="1440" height="900" loading="lazy">
        </figure>
      </div>
    </section>

  </main>
  <div ref="exit" class="fl-exit" aria-hidden="true"></div>
</div>
</template>
