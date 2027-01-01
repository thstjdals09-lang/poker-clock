// 즐겨찾는 매장. 로그인이 없으므로 이 브라우저에만 기억한다 (서버로 보내지 않는다).
import { useSyncExternalStore } from 'react'

const KEY = 'oh-fav-stores'
const MAX = 200
const listeners = new Set<() => void>()

function read(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string').slice(0, MAX) : []
  } catch {
    return []   // 저장소를 막아 둔 브라우저이거나 깨진 값
  }
}

let current: readonly string[] = read()

function set(next: string[]) {
  current = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 기억하지 못해도 이번 화면에는 적용한다
  }
  for (const l of listeners) l()
}

export function toggleFavorite(storeId: string) {
  set(current.includes(storeId) ? current.filter((id) => id !== storeId) : [...current, storeId].slice(-MAX))
}

let listening = false
const subscribe = (l: () => void) => {
  if (!listening) {
    listening = true
    // 다른 탭에서 바꾸면 이 탭도 따라간다
    window.addEventListener('storage', (e) => {
      if (e.key !== KEY) return
      current = read()
      for (const x of listeners) x()
    })
  }
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** 즐겨찾는 매장 id 목록 (누른 순서) */
export function useFavorites(): readonly string[] {
  return useSyncExternalStore(subscribe, () => current)
}
