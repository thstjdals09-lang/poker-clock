// 클락을 창 하나씩으로 띄우는 도구.
//  · 창 자리 계산 (순수 함수)
//  · 창 열기: 이름을 붙여 연다. 같은 클락을 다시 열면 새 창이 생기지 않고 열려 있던 창이 앞으로 온다.
//  · 열린 창 알아내기: 창들이 BroadcastChannel 로 자기 이름과 자리를 알린다.
//    여는 쪽 화면을 새로 고쳐도 열려 있는 창을 다시 찾고, 닫으라는 말도 이 길로 보낸다.

import { WINDOW_NAME as NAME, tileRects, windowName, type Rect } from './window-layout'

export * from './window-layout'

// ── 창 열기 ─────────────────────────────────────────────────────────────

/** 지금 이 창이 있는 모니터에서 쓸 수 있는 영역 (작업 표시줄 제외) */
export function screenArea(): Rect {
  const s = window.screen as Screen & { availLeft?: number; availTop?: number }
  return { x: s.availLeft ?? 0, y: s.availTop ?? 0, w: s.availWidth, h: s.availHeight }
}

/** 클락만 보이는 화면의 주소. 비공개 게임은 열쇠를 함께 넣는다. */
export const viewUrl = (clockId: string, key = ''): string =>
  `${window.location.origin}${window.location.pathname}#/c/${clockId}?tv=1${key ? `&k=${key}` : ''}`

/** 조작 창의 주소 (메뉴 없이 조작 화면만) */
export const controlUrl = (clockId: string): string => `${window.location.origin}${window.location.pathname}#/store/clocks/${clockId}?win=1`

/**
 * 다른 모니터에 창을 놓으려면 브라우저의 "창 관리" 허락이 필요하다 (없으면 지금 모니터 안으로 끌려온다).
 * 모니터가 하나뿐이거나 이 기능이 없는 브라우저에서는 아무 일도 하지 않는다.
 */
export async function allowOtherScreens(): Promise<void> {
  const w = window as Window & { getScreenDetails?: () => Promise<unknown> }
  if (typeof w.getScreenDetails !== 'function' || (window.screen as Screen & { isExtended?: boolean }).isExtended === false) return
  try {
    await w.getScreenDetails()
  } catch {
    // 거절해도 창은 열린다. 지금 모니터 안에 놓일 뿐이다.
  }
}

function place(target: Window, rect: Rect): void {
  try {
    target.moveTo(rect.x, rect.y)
    target.resizeTo(rect.w, rect.h)
  } catch {
    // 전체 화면이거나 브라우저가 막으면 그대로 둔다
  }
}

/**
 * 창 하나를 연다. rect 를 주면 그 자리에 놓고, null 이면 자리는 건드리지 않는다 (이미 열려 있는 창을 앞으로 가져올 때).
 * 브라우저가 팝업을 막으면 false.
 */
export function openWindow(name: string, url: string, rect: Rect | null): boolean {
  let target: Window | null = null
  try {
    // 크기는 안쪽(내용) 기준이라 테두리·제목줄만큼 줄여서 열고, 열린 뒤 바깥 크기로 맞춘다
    const features = rect ? `popup=yes,left=${rect.x},top=${rect.y},width=${Math.max(200, rect.w - 16)},height=${Math.max(150, rect.h - 40)}` : 'popup=yes'
    target = window.open(url, name, features)
  } catch {
    target = null
  }
  if (!target) return false
  if (rect) place(target, rect)
  try {
    target.focus()
  } catch {
    // 앞으로 가져오지 못해도 열리기는 했다
  }
  noteOpened(name, rect)
  return true
}

export interface WindowRequest { id: string; name: string; url: string; rect: Rect | null }

/** 여러 창을 한 번에 연다. 열지 못한(브라우저가 막은) 것의 id 를 돌려준다. */
export function openWindows(requests: WindowRequest[]): string[] {
  return requests.filter((r) => !openWindow(r.name, r.url, r.rect)).map((r) => r.id)
}

/** 열려 있는 창을 rect 자리로 옮긴다 */
export function moveWindow(name: string, rect: Rect): void {
  try {
    const target = window.open('', name)
    if (target) place(target, rect)
  } catch {
    // 옮기지 못하면 그대로 둔다
  }
}

// ── 열린 창 알아내기 ────────────────────────────────────────────────────

const CHANNEL = 'pc-clock-windows'
const PING_MS = 1500
const STALE_MS = 4500

type Message =
  | { t: 'ping' }
  | { t: 'here'; name: string; rect: Rect }
  | { t: 'bye'; name: string }
  | { t: 'close'; names: string[] }

const canBroadcast = (): boolean => typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'

/** 창 쪽: 이 창이 클락 창으로 열린 것이면 자기 이름과 자리를 알리고, 닫으라는 말을 들으면 닫는다. 앱이 시작할 때 한 번 부른다. */
export function startWindowPresence(): void {
  if (!canBroadcast() || !NAME.test(window.name)) return
  const name = window.name
  const channel = new BroadcastChannel(CHANNEL)
  const here = () => channel.postMessage({ t: 'here', name, rect: { x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight } } satisfies Message)
  channel.onmessage = (event: MessageEvent<Message>) => {
    const msg = event.data
    if (msg?.t === 'ping') here()
    else if (msg?.t === 'close' && Array.isArray(msg.names) && msg.names.includes(name)) window.close()
  }
  window.addEventListener('pagehide', () => channel.postMessage({ t: 'bye', name } satisfies Message))
  here()
}

// 여는 쪽: 열려 있는 창의 이름 → 자리
const seen = new Map<string, { rect: Rect | null; at: number }>()
const listeners = new Set<() => void>()
let snapshot: ReadonlyMap<string, Rect | null> = new Map()
let channel: BroadcastChannel | null = null
let timer: ReturnType<typeof setInterval> | undefined

function publish(): void {
  snapshot = new Map([...seen].map(([name, entry]) => [name, entry.rect]))
  listeners.forEach((fn) => fn())
}

const sameRect = (a: Rect | null, b: Rect | null): boolean => a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h)

function heard(name: string, rect: Rect | null): void {
  const old = seen.get(name)
  seen.set(name, { rect: rect ?? old?.rect ?? null, at: Date.now() })
  if (!old || (rect !== null && !sameRect(old.rect, rect))) publish()
}

/** 방금 연 창은 스스로 알려 오기 전에도 열린 것으로 본다 */
function noteOpened(name: string, rect: Rect | null): void {
  if (listeners.size > 0) heard(name, rect)
}

function tick(): void {
  channel?.postMessage({ t: 'ping' } satisfies Message)
  const now = Date.now()
  let dropped = false
  for (const [name, entry] of seen) {
    if (now - entry.at > STALE_MS) {
      seen.delete(name)
      dropped = true
    }
  }
  if (dropped) publish()
}

/** 열린 창 목록이 바뀔 때 알려 준다 (useSyncExternalStore 용). 듣는 화면이 있는 동안에만 창들에게 묻는다. */
export function subscribeWindows(fn: () => void): () => void {
  listeners.add(fn)
  if (listeners.size === 1 && canBroadcast()) {
    channel = new BroadcastChannel(CHANNEL)
    channel.onmessage = (event: MessageEvent<Message>) => {
      const msg = event.data
      if (msg?.t === 'here' && NAME.test(msg.name)) heard(msg.name, msg.rect)
      else if (msg?.t === 'bye' && seen.delete(msg.name)) publish()
    }
    timer = setInterval(tick, PING_MS)
    tick()
  }
  return () => {
    listeners.delete(fn)
    if (listeners.size > 0) return
    clearInterval(timer)
    channel?.close()
    channel = null
    seen.clear()
    snapshot = new Map()
  }
}

export const openWindowsSnapshot = (): ReadonlyMap<string, Rect | null> => snapshot

/** 이름으로 고른 창들을 닫는다 */
export function closeWindows(names: string[]): void {
  if (!canBroadcast() || names.length === 0) return
  const message: Message = { t: 'close', names }
  if (channel) {
    channel.postMessage(message)
    return
  }
  const out = new BroadcastChannel(CHANNEL)
  out.postMessage(message)
  out.close()
}

/** 고른 클락들을 지금 모니터에 바둑판으로 나눠 창으로 연다. 열지 못한 것의 id 를 돌려준다. */
export function openTiled(items: { id: string; url: string }[], cols = 0): string[] {
  const tiles = tileRects(items.length, cols, screenArea())
  return openWindows(items.map((item, index) => ({ id: item.id, name: windowName('view', item.id), url: item.url, rect: tiles[index] })))
}
