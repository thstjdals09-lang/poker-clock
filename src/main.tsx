import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// 숫자·제목용 글꼴 (라틴 글자만 담아 가볍다). 한글은 기기의 기본 글꼴을 쓴다.
import '@fontsource/oswald/latin-500.css'
import '@fontsource/oswald/latin-600.css'
import '@fontsource/bebas-neue/latin-400.css'
import '@fontsource/roboto-mono/latin-600.css'
import '@fontsource/orbitron/latin-700.css'
import '@fontsource/playfair-display/latin-700.css'
import './index.css'
import App from './App'
import { startWindowPresence } from './lib/windows'

// 클락 창으로 열린 창이면, 연 쪽 화면이 알아볼 수 있게 자기 이름과 자리를 알린다
startWindowPresence()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
