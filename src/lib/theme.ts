// 다크·라이트 모드. 고른 모드는 이 브라우저에 기억하고, 고른 적이 없으면 기기 설정을 따른다.
// index.html 의 짧은 스크립트가 화면이 그려지기 전에 같은 규칙으로 먼저 적용한다 (번쩍임 방지).
import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'oh-theme'
/** 브라우저 주소창 색 (각 모드의 화면 바탕색) */
const BAR: Record<Theme, string> = { dark: '#091114', light: '#f6efdf' }
const listeners = new Set<() => void>()

const system = (): Theme => (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark')

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    return null   // 저장소를 막아 둔 브라우저
  }
}

let current: Theme = stored() ?? system()

function apply(next: Theme) {
  current = next
  document.documentElement.dataset.theme = next
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[next])
  for (const l of listeners) l()
}

export const getTheme = (): Theme => current

export function setTheme(next: Theme) {
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // 기억하지 못해도 이번 화면에는 적용한다
  }
  apply(next)
}

/** 앱을 시작할 때 한 번: 지금 모드를 적용하고, 기기 설정이나 다른 창에서 바뀌면 따라간다 */
export function startTheme() {
  apply(current)
  window.matchMedia?.('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (!stored()) apply(system())
  })
  // 같은 브라우저의 다른 창(멀티 클락 조작 창 등)에서 바꾸면 이 창도 바뀐다
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) apply(stored() ?? system())
  })
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme)
}
