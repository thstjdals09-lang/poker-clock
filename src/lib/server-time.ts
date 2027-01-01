// 서버 시각.
// 남은 시간은 "서버 기준 지금"으로 계산한다. 기기 시계가 틀려도, 새로 고쳐도, 절전에서 깨어나도 같은 값이 나온다.
//   1) 서버에 지금 시각을 몇 번 물어 왕복이 가장 빨랐던 응답으로 기준점을 잡는다.
//   2) 그 뒤로는 기준점 + 흐른 시간(performance.now, 기기 시계를 바꿔도 영향 없음)으로 계산한다.
//   3) 절전·시계 변경으로 흐른 시간이 어긋나면 바로 다시 맞춘다.
// setInterval 은 "화면을 다시 그릴 때"를 알리는 데만 쓴다. 횟수를 세어 시간을 만들지 않는다.
import { guest } from './supabase'

interface Base {
  /** 기준점의 서버 시각(ms) */
  server: number
  /** 기준점의 performance.now() */
  perf: number
  /** 기준점의 Date.now() (어긋남 감지용) */
  wall: number
}

let base: Base | null = null
let syncing: Promise<boolean> | null = null
let lastSyncWall = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
let failures = 0

const SAMPLE_COUNT = 5
const RESYNC_EVERY_MS = 10 * 60_000
const JUMP_TOLERANCE_MS = 1500

/** 서버 기준 지금(ms). 아직 맞추기 전이면 기기 시계를 쓴다. */
export function serverNow(): number {
  if (!base) return Date.now()
  return base.server + (performance.now() - base.perf)
}

export const isTimeSynced = (): boolean => base !== null

async function sample(): Promise<{ server: number; perf: number; rtt: number }> {
  const t0 = performance.now()
  const { data, error } = await guest().rpc('server_now')
  const t1 = performance.now()
  if (error || typeof data !== 'number') throw new Error(error?.message ?? 'server_now failed')
  const rtt = t1 - t0
  // 응답이 오는 데 걸린 시간의 절반만큼 서버 시각이 더 흘렀다고 본다
  return { server: data + rtt / 2, perf: t1, rtt }
}

/** 서버 시각에 맞춘다. 성공하면 true. 동시에 여러 번 불러도 한 번만 실행된다. */
export function syncTime(): Promise<boolean> {
  syncing ??= (async () => {
    try {
      let best: { server: number; perf: number; rtt: number } | null = null
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        try {
          const s = await sample()
          if (!best || s.rtt < best.rtt) best = s
          if (best.rtt < 60 && i >= 1) break   // 충분히 빠른 응답을 얻었으면 더 묻지 않는다
        } catch (err) {
          if (i === SAMPLE_COUNT - 1 && !best) throw err
        }
      }
      if (!best) return false
      base = { server: best.server, perf: best.perf, wall: Date.now() - (performance.now() - best.perf) }
      lastSyncWall = Date.now()
      failures = 0
      emit()
      return true
    } catch {
      failures += 1
      clearTimeout(retryTimer)
      retryTimer = setTimeout(() => void syncTime(), Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)))
      return false
    } finally {
      syncing = null
    }
  })()
  return syncing
}

/** 절전·시계 변경 감지. 어긋났으면 우선 보정하고 서버에 다시 맞춘다. */
function checkJump(): void {
  if (!base) return
  const wallDelta = Date.now() - base.wall
  const perfDelta = performance.now() - base.perf
  const gap = wallDelta - perfDelta
  if (Math.abs(gap) > JUMP_TOLERANCE_MS) {
    // 절전 중에는 performance.now 가 멈추는 기기가 있다. 다시 맞출 때까지 기기 시계가 흐른 만큼으로 메운다.
    if (gap > 0) base = { ...base, perf: base.perf - gap }
    else base = { ...base, wall: base.wall + gap }
    void syncTime()
  } else if (Date.now() - lastSyncWall > RESYNC_EVERY_MS && !document.hidden) {
    lastSyncWall = Date.now()
    void syncTime()
  }
}

// ── 다시 그리기 신호 ────────────────────────────────────────────────────
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let current = Date.now()

function emit(): void {
  checkJump()
  current = serverNow()
  for (const fn of listeners) fn()
}

function onWake(): void {
  if (!document.hidden) {
    emit()
    if (!base) void syncTime()
  }
}

/** 0.1초마다(그리고 탭이 다시 보일 때) 불린다. 화면은 이때 tickNow() 로 다시 계산한다. */
export function subscribeTick(fn: () => void): () => void {
  listeners.add(fn)
  if (listeners.size === 1) {
    current = serverNow()
    timer = setInterval(emit, 100)
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    window.addEventListener('pageshow', onWake)
    window.addEventListener('online', onWake)
    if (!base) void syncTime()
  }
  return () => {
    listeners.delete(fn)
    if (listeners.size === 0) {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('pageshow', onWake)
      window.removeEventListener('online', onWake)
    }
  }
}

/** 마지막 신호 때의 서버 시각. 같은 신호 안에서는 모든 화면 조각이 같은 값을 본다. */
export const tickNow = (): number => current
