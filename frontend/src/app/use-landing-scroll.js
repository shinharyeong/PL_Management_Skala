import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { landingPageProgress, landingSectionProgress, landingStepOffset, landingStoryState } from './landing-scroll-state.js'

/** Scroll only reads position: native wheel, touch and keyboard scrolling stay intact. */
export function useLandingScroll({ root, activeStep, activeSection, count }) {
  const scrollStory = ref(false), hasScrolled = ref(false), heroProgress = ref(0), storyProgress = ref(0)
  let host, pageElement, header, track, stage, hero, sections = [], effects = [], preference, desktop
  let frame = 0, resizeObserver, navigation, alive = true

  function viewport() {
    if (host === window) return { top: 0, height: window.innerHeight }
    return { top: host.getBoundingClientRect().top + host.clientTop, height: host.clientHeight }
  }

  function update() {
    frame = 0
    if (!alive || !root.value) return
    const view = viewport(), page = root.value.getBoundingClientRect()
    const reduced = preference.matches, headerHeight = header.offsetHeight
    const stickyTop = view.top + headerHeight + 12
    root.value.style.setProperty('--lp-sticky-top', `${headerHeight + 12}px`)
    root.value.style.setProperty('--lp-page-progress', landingPageProgress(page.top, page.height, view.top, view.height))
    hasScrolled.value = page.top < view.top - 24

    const heroRect = hero.getBoundingClientRect()
    heroProgress.value = reduced ? 0 : Math.max(0, Math.min(1, (view.top + headerHeight - heroRect.top) / heroRect.height))
    root.value.style.setProperty('--lp-hero-progress', heroProgress.value)

    // Do not pin a stage that would hide content below a short viewport.
    const canPin = desktop.matches && !reduced && stage.offsetHeight <= view.height - headerHeight - 32
    if (scrollStory.value !== canPin) {
      scrollStory.value = canPin
      nextTick(schedule)
    }
    const travel = canPin ? (count - 1) * Math.min(380, view.height * .45) : 0
    track.style.setProperty('--lp-story-height', `${stage.offsetHeight + travel}px`)
    const rect = track.getBoundingClientRect()
    const state = landingStoryState(rect.top, stage.offsetHeight + travel, stage.offsetHeight, stickyTop, count)
    storyProgress.value = state.progress
    if (navigation && (Math.abs(rect.top - navigation.top) < 3 || performance.now() - navigation.started > 1600)) navigation = null
    // Leaving/re-entering either end must not overwrite a manually selected tab.
    if (canPin && !navigation && rect.top <= stickyTop && rect.bottom >= stickyTop + stage.offsetHeight - 1) activeStep.value = state.index

    let current = 'intro'
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= stickyTop + view.height * .25) current = section.id
    }
    activeSection.value = current
    for (const element of effects) {
      const bounds = element.getBoundingClientRect()
      element.style.setProperty('--lp-section-progress', reduced ? 1 : landingSectionProgress(bounds.top, bounds.height, view.top, view.height))
    }
  }

  function schedule() { if (alive && !frame) frame = requestAnimationFrame(update) }
  function interrupt() { navigation = null; schedule() }
  function interruptKey(event) {
    if (!event.defaultPrevented && ['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' '].includes(event.key)) interrupt()
  }

  function selectStep(index) {
    activeStep.value = index
    if (!scrollStory.value || !track) return
    const view = viewport(), stickyTop = view.top + header.offsetHeight + 12
    const rect = track.getBoundingClientRect()
    const offset = landingStepOffset(index, rect.height - stage.offsetHeight, count)
    navigation = { top: stickyTop - offset, started: performance.now() }
    host.scrollBy({ top: rect.top - stickyTop + offset, behavior: preference.matches ? 'instant' : 'smooth' })
    schedule()
  }

  function stepProgress(index) {
    return scrollStory.value && !navigation ? Math.max(0, Math.min(1, storyProgress.value * count - index)) : activeStep.value === index ? 1 : 0
  }

  onMounted(() => {
    pageElement = root.value
    header = root.value.querySelector('.lp-header')
    track = root.value.querySelector('.lp-workflow-track')
    stage = root.value.querySelector('.lp-workflow-stage')
    hero = root.value.querySelector('.lp-hero')
    sections = [...root.value.querySelectorAll('[data-nav-section]')]
    effects = [...root.value.querySelectorAll('[data-scroll-section]')]
    host = window
    for (let parent = root.value.parentElement; parent; parent = parent.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) { host = parent; break }
    }
    preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    desktop = window.matchMedia('(min-width: 1100px) and (min-height: 800px)')
    // Capture also observes an app-level scroll container without a separate wheel handler.
    window.addEventListener('scroll', schedule, { passive: true, capture: true })
    window.addEventListener('resize', schedule, { passive: true })
    root.value.addEventListener('wheel', interrupt, { passive: true })
    root.value.addEventListener('touchstart', interrupt, { passive: true })
    root.value.addEventListener('keydown', interruptKey)
    preference.addEventListener('change', interrupt)
    desktop.addEventListener('change', interrupt)
    resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(stage)
    resizeObserver.observe(root.value)
    schedule()
  })
  onUnmounted(() => {
    alive = false
    cancelAnimationFrame(frame)
    resizeObserver?.disconnect()
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    pageElement?.removeEventListener('wheel', interrupt)
    pageElement?.removeEventListener('touchstart', interrupt)
    pageElement?.removeEventListener('keydown', interruptKey)
    preference?.removeEventListener('change', interrupt)
    desktop?.removeEventListener('change', interrupt)
  })
  return { scrollStory, hasScrolled, heroProgress, selectStep, stepProgress }
}
