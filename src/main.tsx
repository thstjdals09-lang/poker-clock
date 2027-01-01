import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// 화면 글꼴: Pretendard (한글·영문). 글자 묶음별로 나뉘어 있어 화면에 나온 글자의 묶음만 내려받는다
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
// 숫자·클락 제목용 글꼴 (라틴 글자만 담아 가볍다)
import '@fontsource/oswald/latin-500.css'
import '@fontsource/oswald/latin-600.css'
import '@fontsource/bebas-neue/latin-400.css'
import '@fontsource/roboto-mono/latin-600.css'
import '@fontsource/orbitron/latin-700.css'
import '@fontsource/playfair-display/latin-700.css'
import './index.css'
import App from './App'
import { startErrorReporting } from './lib/error-report'
import { startTheme } from './lib/theme'
import { startWindowPresence } from './lib/windows'

// 다크·라이트 모드 적용 (고른 적이 없으면 기기 설정)
startTheme()

// 화면에서 난 오류를 관리자가 볼 수 있게 남긴다
startErrorReporting()

// 클락 창으로 열린 창이면, 연 쪽 화면이 알아볼 수 있게 자기 이름과 자리를 알린다
startWindowPresence()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
