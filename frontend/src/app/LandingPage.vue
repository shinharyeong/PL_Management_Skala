<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import LandingIcon from './LandingIcon.vue'
import LandingPreview from './LandingPreview.vue'
import LandingScene from './LandingScene.vue'
import { useLandingScroll } from './use-landing-scroll.js'

const activeStep = ref(0)
const activeSection = ref('intro')
const root = ref(null)
const steps = [
  { name: '엑셀 제출', icon: 'sheet', mode: 'upload', title: ['쓰던 엑셀 그대로.', '원본의 근거까지 함께.'] },
  { name: 'Gap 비교', icon: 'compare', mode: 'gap', title: ['많은 숫자 사이에서,', '확인할 차이만.'] },
  { name: '소명 검토', icon: 'message', mode: 'explanation', title: ['묻고 답한 이유가,', '숫자 곁에 남도록.'] },
  { name: '손익 확정', icon: 'layers', mode: 'master', title: ['승인한 제출본으로,', '함께 보는 전사 손익.'] },
]
const step = computed(() => steps[activeStep.value])
const { scrollStory, hasScrolled, heroProgress, selectStep, stepProgress } = useLandingScroll({ root, activeStep, activeSection, count: steps.length })
const agents = [
  { icon: 'chart', label: '전사 인사이트', title: '반복된 이유에서\n놓친 신호를 찾고', kind: 'insight' },
  { icon: 'sheet', label: '보고서 자료 생성 에이전트', title: '쌓인 숫자와 근거를\n보고 자료로 정리하고', kind: 'report' },
  { icon: 'sparkle', label: '목표 의사결정 에이전트', title: '경영 질문에 필요한\n판단 근거를 모아요', kind: 'decision' },
]

/** 해시 라우트를 바꾸지 않고 소개 화면의 해당 구역으로 이동한다. */
function scrollToSection(id) {
  const section = root.value?.querySelector(`#${id}`)
  if (!section) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  section.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'start' })
  activeSection.value = id
  section.focus({ preventScroll: true })
}

/** 단계 선택의 초점도 따라 이동해 키보드로 화면 예시를 탐색한다. */
async function moveStep(event) {
  const keys = { ArrowRight: 1, ArrowLeft: -1, Home: -activeStep.value, End: steps.length - 1 - activeStep.value }
  if (!(event.key in keys)) return
  event.preventDefault()
  selectStep((activeStep.value + keys[event.key] + steps.length) % steps.length)
  await nextTick()
  root.value?.querySelector(`#landing-step-${activeStep.value}`)?.focus()
}

let revealObserver
onMounted(() => {
  if (!('IntersectionObserver' in window)) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!reduced) {
    revealObserver = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        entry.target.classList.add('lp-revealed')
        revealObserver.unobserve(entry.target)
      }
    }, { threshold: .12 })
    root.value.querySelectorAll('[data-reveal]').forEach(element => {
      element.classList.add('lp-reveal-ready')
      revealObserver.observe(element)
    })
  }
})
onUnmounted(() => { revealObserver?.disconnect() })
</script>

<template>
  <div ref="root" class="lp-page" :class="{ 'lp-scroll-story': scrollStory, 'lp-has-scrolled': hasScrolled }">
    <a class="lp-skip" href="#/" @click.prevent="scrollToSection('landing-main')">본문 바로가기</a>
    <header class="lp-header">
      <div class="lp-header-inner">
        <RouterLink to="/" class="lp-brand" aria-label="셀장고 소개 홈" @click="scrollToSection('intro')"><img class="lp-brand-logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="124" height="48"><span>경영팀을 부탁해</span></RouterLink>
        <nav aria-label="소개 페이지 메뉴" class="lp-nav">
          <button type="button" :class="{ 'is-active': activeSection === 'workflow' }" @click="scrollToSection('workflow')">서비스 소개</button>
          <button type="button" :class="{ 'is-active': activeSection === 'together' }" @click="scrollToSection('together')">함께 쓰는 업무</button>
          <button type="button" :class="{ 'is-active': activeSection === 'intelligence' }" @click="scrollToSection('intelligence')">AI 에이전트</button>
        </nav>
        <RouterLink class="lp-login" to="/login">로그인 </RouterLink>
      </div>
    </header>

    <main id="landing-main" class="lp-main" tabindex="-1">
      <section id="intro" class="lp-hero" data-nav-section tabindex="-1" aria-labelledby="landing-title">
        <div class="lp-hero-inner">
          <div class="lp-hero-copy">
            <h1 id="landing-title">숫자와 이유를,<br><em>한곳에.</em></h1>
            <div class="lp-hero-actions"><RouterLink to="/login" class="lp-button lp-button-primary">셀장고 시작하기 </RouterLink><button type="button" class="lp-text-link" @click="scrollToSection('workflow')">서비스 살펴보기 </button></div>
          </div>
          <div class="lp-hero-visual lp-hero-three"><LandingScene :scroll-progress="heroProgress" /></div>
        </div>
      </section>

      <section id="workflow" class="lp-workflow lp-container" data-nav-section tabindex="-1" aria-labelledby="workflow-title">
        <div class="lp-workflow-track"><div class="lp-workflow-stage">
        <div class="lp-section-heading" data-reveal><h2 id="workflow-title">매달의 손익 관리,<br>흐름은 더 단순하게.</h2></div>
        <div class="lp-workflow-tabs" role="tablist" aria-label="손익 관리 업무 흐름" @keydown="moveStep">
          <button v-for="(item,index) in steps" :id="`landing-step-${index}`" :key="item.mode" type="button" role="tab" :aria-selected="activeStep === index" :tabindex="activeStep === index ? 0 : -1" aria-controls="landing-workflow-panel" :class="{ 'is-active': activeStep === index }" :style="{ '--lp-step-progress': stepProgress(index) }" @click="selectStep(index)"><span class="lp-step-number">0{{ index + 1 }}</span><LandingIcon :name="item.icon" /><span>{{ item.name }}</span></button>
        </div>
        <div id="landing-workflow-panel" class="lp-workflow-panel" role="tabpanel" :aria-labelledby="`landing-step-${activeStep}`" tabindex="0">
          <div class="lp-workflow-copy"><Transition name="lp-copy" mode="out-in"><h3 :key="step.mode">{{ step.title[0] }}<br>{{ step.title[1] }}</h3></Transition><div class="lp-step-indicator" aria-hidden="true"><span v-for="(_,index) in steps" :key="index" :class="{ 'is-active': activeStep === index }"></span></div></div>
          <div class="lp-workflow-demo"><Transition name="lp-demo" mode="out-in"><LandingPreview :key="step.mode" :mode="step.mode" /></Transition><span class="lp-example-label">화면 예시</span></div>
        </div>
        </div></div>
      </section>

      <section id="together" class="lp-together" data-nav-section data-scroll-section tabindex="-1" aria-labelledby="together-title">
        <div class="lp-container">
          <div class="lp-section-heading" data-reveal><h2 id="together-title">보내는 사람도,<br>확인하는 사람도 편하게.</h2></div>
          <div class="lp-role-grid">
            <article class="lp-role-card lp-role-planner" data-reveal><div class="lp-role-caption"><span>경영기획팀</span><LandingIcon name="chart" /></div><h3>확인하고, 검토하고.<br>전사 손익을 한눈에.</h3><div class="lp-role-visual"><div class="lp-role-table-header"><span>조직</span><span>진행 상태</span><span>버전</span></div><div v-for="(org,index) in ['사업부 A','사업부 B','사업부 C']" :key="org" class="lp-role-table-row"><strong><span class="lp-org-symbol">{{ ['A','B','C'][index] }}</span>{{ org }}</strong><span class="lp-role-status" :class="`lp-role-status-${index}`">{{ ['검토 필요','소명 대기','승인 완료'][index] }}</span><span>ver11.0{{ index + 1 }}</span></div></div></article>
            <article class="lp-role-card lp-role-org" data-reveal><div class="lp-role-caption"><span>조직 담당자</span><LandingIcon name="sheet" /></div><h3>요청을 확인하고,<br>제출과 회신을 한곳에서.</h3><div class="lp-request-example"><div><span class="lp-request-chip">월간 실적·추정</span><span class="lp-request-time">11.12 09:30</span></div><strong>11월 월간 시트 제출 요청</strong><p>11월 실적과 이후 월의 추정을 제출해 주세요.</p><div class="lp-request-footer"><span><i></i> 제출 필요</span></div></div></article>
          </div>
        </div>
      </section>

      <section id="intelligence" class="lp-intelligence" data-nav-section data-scroll-section tabindex="-1" aria-labelledby="intelligence-title">
        <div class="lp-container">
          <div class="lp-ai-heading" data-reveal><span class="lp-section-label"><LandingIcon name="sparkle" /> 셀장고 AI</span><h2 id="intelligence-title">쌓인 이유가,<br><span>다음 판단의 근거로.</span></h2></div>
          <div class="lp-agent-grid"><article v-for="agent in agents" :key="agent.kind" class="lp-agent-card" data-reveal><div class="lp-agent-icon"><LandingIcon :name="agent.icon" /></div><span class="lp-agent-label">{{ agent.label }}</span><h3>{{ agent.title }}</h3><div v-if="agent.kind === 'insight'" class="lp-ai-visual lp-ai-visual-insight" aria-hidden="true"><div><i></i><span>같은 사유 반복</span><b>확인 필요</b></div><div class="lp-signal-bars"><span v-for="(height,index) in [25,42,35,60,57,75]" :key="index" :style="{ height: `${height}%` }"></span></div></div><div v-else-if="agent.kind === 'report'" class="lp-ai-visual lp-ai-visual-report" aria-hidden="true"><div><strong>월간 손익 보고</strong><span></span><i></i><i></i><i></i><span></span></div><span class="lp-report-done"><LandingIcon name="check" /> 자료 구성</span></div><div v-else class="lp-ai-visual lp-ai-visual-decision" aria-hidden="true"><span>계획 대비 차이와 근거를 정리해 줘</span><div><LandingIcon name="sparkle" /><span>손익 조회 <i></i> 소명 확인 <i></i> 근거 정리</span></div></div></article></div>
        </div>
      </section>

      <section class="lp-final-section lp-container" data-scroll-section aria-labelledby="landing-start-title">
        <div class="lp-final-card" data-reveal><div><h2 id="landing-start-title">숫자 뒤의 이유까지.<br>이제 함께 관리하세요.</h2><RouterLink to="/login" class="lp-button lp-button-light">셀장고 시작하기 </RouterLink></div><div class="lp-final-art" aria-hidden="true"><div class="lp-final-grid"><span v-for="n in 9" :key="n" :class="{ 'is-filled': [2,5,6,8].includes(n) }"><LandingIcon v-if="n === 5" name="check" /></span></div></div></div>
      </section>
    </main>

    <footer class="lp-footer lp-container"><div class="lp-footer-brand"><RouterLink to="/" class="lp-brand" @click="scrollToSection('intro')"><img class="lp-brand-logo" src="/assets/sheetfridge-logo-transparent.svg" alt="셀장고" width="104" height="40"></RouterLink><span>경영팀을 부탁해</span></div><div><button type="button" @click="scrollToSection('workflow')">서비스 소개</button><RouterLink to="/login">로그인 </RouterLink></div></footer>
  </div>
</template>

<style scoped src="./landing-page.css"></style>
