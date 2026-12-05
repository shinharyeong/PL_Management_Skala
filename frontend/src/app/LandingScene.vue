<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import LandingPreview from './LandingPreview.vue'
const props = defineProps({ scrollProgress: { type: Number, default: 0 } })

const host = ref(null), ready = ref(false), failed = ref(false), moving = ref(false)
let scene, gone = false, motionPreference
function pointerMove(event) {
  if (event.pointerType === 'touch' || !scene) return
  const bounds = host.value.getBoundingClientRect()
  scene.setPointer((event.clientX - bounds.left) / bounds.width * 2 - 1, -((event.clientY - bounds.top) / bounds.height * 2 - 1))
}
function setMotion(value) { moving.value = value; scene?.setEnabled(value); if (value) scene?.setScroll(props.scrollProgress) }
function preferenceChanged(event) { setMotion(!event.matches) }
watch(() => props.scrollProgress, value => scene?.setScroll(value))

onMounted(async () => {
  motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  moving.value = !motionPreference.matches
  motionPreference.addEventListener('change', preferenceChanged)
  try {
    // 3D 코드는 소개 화면에서만 불러오고, 텍스처 생성 전 로컬 한글 폰트를 준비한다.
    const [{ createLandingScene }] = await Promise.all([
      import('./landing-scene.js'), document.fonts.load('500 32px "Spoqa Han Sans Neo"').catch(() => {}),
    ])
    if (gone) return
    scene = createLandingScene(host.value, {
      reducedMotion: !moving.value,
      onContextLost() { ready.value = false; failed.value = true },
    })
    scene.setScroll(props.scrollProgress)
    ready.value = true
  } catch { failed.value = true }
})
onUnmounted(() => { gone = true; scene?.dispose(); motionPreference?.removeEventListener('change', preferenceChanged) })
</script>

<template>
  <div class="landing-scene" :class="{ 'is-ready': ready, 'is-fallback': failed }">
    <div ref="host" class="landing-scene-canvas" role="img" aria-label="엑셀의 손익 셀, 승인 표시와 소명 회신이 연결되는 3D 일러스트" @pointermove="pointerMove" @pointerleave="scene?.resetPointer()"></div>
    <div v-if="!ready" class="landing-scene-fallback"><LandingPreview mode="overview" /></div>
    <div class="landing-scene-caption"><button v-if="ready" type="button" :aria-pressed="moving" @click="setMotion(!moving)"><svg v-if="moving" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4v8m5-8v8" /></svg><svg v-else viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 6 5-6 5Z" /></svg>{{ moving ? '움직임 멈추기' : '움직임 켜기' }}</button></div>
  </div>
</template>

<style scoped>
.landing-scene{position:relative;min-width:0;width:100%;height:570px}
.landing-scene-canvas{position:absolute;inset:0;opacity:0;transition:opacity .7s;touch-action:pan-y}
.is-ready .landing-scene-canvas{opacity:1}
.landing-scene-canvas :deep(canvas){display:block;width:100%;height:100%}
.landing-scene-fallback{position:absolute;inset:45px 35px 55px;display:flex;align-items:center;transform:rotate(-3deg)}
.landing-scene-fallback>*{width:100%}
.landing-scene-caption{position:absolute;bottom:9px;left:40px;right:28px;display:flex;align-items:center;justify-content:flex-end;gap:12px;font-size:10px;color:#7c9a89}
.landing-scene-caption button{display:inline-flex;align-items:center;gap:5px;padding:7px 0;background:none;border:0;color:#749482;font:inherit;font-size:10px;cursor:pointer}
.landing-scene-caption button:hover{color:#0e8448}
.landing-scene-caption svg{height:12px;width:12px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
@media(min-width:1600px){.landing-scene{height:630px}}
@media(max-width:1100px){.landing-scene{height:500px}.landing-scene-caption{left:28px;right:20px}}
@media(max-width:800px){.landing-scene{height:490px}.landing-scene-caption{left:40px;right:35px}}
@media(max-width:520px){.landing-scene{height:365px}.landing-scene-caption{bottom:0;left:20px;right:18px;font-size:8px}.landing-scene-caption button{font-size:9px}.landing-scene-fallback{inset:22px 18px 30px}}
@media(prefers-reduced-motion:reduce){.landing-scene-canvas{transition:none}}
</style>
