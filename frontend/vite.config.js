import { copyEditorPlugin } from './scripts/copy-editor-plugin.js'
import { displayTypePlugin } from './scripts/display-type-plugin.js'
import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
  plugins: [vue(), copyEditorPlugin()],
  css: { postcss: { plugins: [displayTypePlugin()] } },
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // 별도 검증 서버는 API_PROXY_TARGET으로 지정한다. 브라우저 요청은 같은 출처를 유지한다.
    proxy: {
      '/api': env.API_PROXY_TARGET || 'http://localhost:8080',
      // P&L Agent(goal-agent)를 같은 출처 /pl-agent/로 연다(클러스터의 Ingress 경로와 같다).
      '/pl-agent/': { target: env.GOAL_AGENT_TARGET || 'http://127.0.0.1:18700', rewrite: path => path.replace(/^\/pl-agent/, '') },
    },
  },
  }
})
