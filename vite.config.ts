import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * 링크 미리보기 그림(og:image)은 전체 주소여야 메신저가 가져간다.
 * 배포할 때 VITE_SITE_URL(예: https://계정.github.io/poker-clock/)을 주면 그 주소로, 없으면 상대 주소로 넣는다.
 */
function siteUrl(): Plugin {
  return {
    name: 'site-url',
    transformIndexHtml(html) {
      const raw = (process.env.VITE_SITE_URL ?? '').trim()
      const url = /^https:\/\/[^\s"<>]+$/.test(raw) ? raw.replace(/\/?$/, '/') : './'
      return html.replaceAll('%SITE_URL%', url)
    },
  }
}

// 주소는 해시(#/...) 방식이라 어느 폴더에 올려도 동작한다 (GitHub Pages 의 /poker-clock/ 포함).
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), siteUrl()],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  server: { host: '127.0.0.1' },
})
