<script setup>
// 소개 화면 두 가지(기존 랜딩 / 새 냉장고 시안)를 버튼 두 개로 바꿔 본다. 고른 버전은 이 브라우저에 기억한다.
import { defineAsyncComponent, ref, watch } from 'vue'

const LandingPage = defineAsyncComponent(() => import('./LandingPage.vue'))
const FridgeLanding = defineAsyncComponent(() => import('./FridgeLanding.vue'))
const KEY = 'landing-version'
const versions = [{ id: 'fridge', label: '새 시안' }, { id: 'classic', label: '기존 랜딩' }]

function saved() {
  try { return localStorage.getItem(KEY) === 'classic' ? 'classic' : 'fridge' } catch { return 'fridge' }
}
const version = ref(saved())
watch(version, value => {
  try { localStorage.setItem(KEY, value) } catch { /* 저장 못 해도 화면 전환은 된다 */ }
  window.scrollTo({ top: 0, behavior: 'instant' })
})
</script>

<template>
  <FridgeLanding v-if="version === 'fridge'" key="fridge" />
  <LandingPage v-else key="classic" />
  <div class="landing-switch" role="group" aria-label="소개 화면 버전">
    <button v-for="item in versions" :key="item.id" type="button" :aria-pressed="version === item.id" @click="version = item.id">{{ item.label }}</button>
  </div>
</template>

<style>
.landing-switch{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:60;display:flex;gap:4px;padding:4px;border:1px solid #dfe6e2;border-radius:999px;background:rgba(255,255,255,.92);box-shadow:0 6px 20px rgba(16,24,20,.1);backdrop-filter:blur(8px)}
.landing-switch button{min-height:32px;padding:0 14px;border:0;border-radius:999px;background:transparent;font:inherit;font-size:13px;font-weight:600;color:#52615a;cursor:pointer}
.landing-switch button[aria-pressed=true]{background:#0e8448;color:#fff}
.landing-switch button:focus-visible{outline:2px solid #0b0d0e;outline-offset:2px}
</style>
