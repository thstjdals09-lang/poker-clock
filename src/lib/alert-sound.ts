// 알림 소리. 소리 파일 없이 브라우저의 Web Audio 로 짧은 신호음을 만든다.
// 브라우저는 사용자가 화면을 한 번 누르기 전에는 소리를 내지 못하게 한다. 그래서 "알림 소리" 버튼을 눌러 켠다.
import type { AlertKind } from '../data/alerts.ts'

const KEY = 'pc-alert-sound'
type Listener = () => void
const listeners = new Set<Listener>()
let ctx: AudioContext | null = null

const emit = () => listeners.forEach((fn) => fn())

export function subscribeAlertSound(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 이 기기에서 알림 소리를 켜 두었는가 (기기마다 따로 기억한다) */
export function alertSoundWanted(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** 지금 실제로 소리를 낼 수 있는가 */
export const alertSoundReady = (): boolean => ctx !== null && ctx.state === 'running'

/** 'on' 켜짐 · 'waiting' 켜 두었지만 화면을 한 번 눌러야 소리가 남 · 'off' 꺼짐 */
export const alertSoundState = (): 'on' | 'waiting' | 'off' => (!alertSoundWanted() ? 'off' : alertSoundReady() ? 'on' : 'waiting')

/** 사용자가 누른 순간에 불러야 한다 (브라우저가 그때만 소리를 허용한다) */
export async function unlockAlertSound(): Promise<boolean> {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return false
    ctx ??= new Ctor()
    if (ctx.state !== 'running') await ctx.resume()
  } catch {
    return false
  }
  emit()
  return alertSoundReady()
}

export async function setAlertSound(on: boolean): Promise<void> {
  try {
    if (on) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // 저장하지 못해도 이번 화면에서는 동작한다
  }
  if (on) {
    await unlockAlertSound()
    playAlertSound('level')
  }
  emit()
}

// 켜 둔 기기에서는 화면을 처음 누르는 순간 소리를 쓸 수 있게 해 둔다
if (typeof window !== 'undefined') {
  const wake = () => {
    if (alertSoundWanted() && !alertSoundReady()) void unlockAlertSound()
  }
  window.addEventListener('pointerdown', wake, { passive: true })
  window.addEventListener('keydown', wake, { passive: true })
}

/** [주파수(Hz), 시작(초), 길이(초)] */
const TUNES: Record<AlertKind, [number, number, number][]> = {
  level: [[880, 0, 0.16], [1175, 0.2, 0.3]],
  last_level: [[880, 0, 0.14], [880, 0.2, 0.14], [1319, 0.4, 0.45]],
  break_start: [[784, 0, 0.2], [659, 0.24, 0.2], [523, 0.48, 0.45]],
  break_end: [[523, 0, 0.14], [659, 0.18, 0.14], [784, 0.36, 0.14], [1047, 0.54, 0.5]],
  reg_close: [[1047, 0, 0.16], [784, 0.2, 0.16], [1047, 0.4, 0.4]],
}

let lastPlayed = { kind: '', at: 0 }

function sound(kind: AlertKind): void {
  if (!ctx || ctx.state !== 'running') return
  try {
    const now = ctx.currentTime + 0.02
    for (const [freq, at, length] of TUNES[kind]) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, now + at)
      gain.gain.exponentialRampToValueAtTime(0.5, now + at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length)
      osc.connect(gain).connect(ctx.destination)
      osc.start(now + at)
      osc.stop(now + at + length + 0.05)
    }
  } catch {
    return
  }
  // 화면 시험과 다른 화면 요소가 알 수 있게 알린다
  window.dispatchEvent(new CustomEvent('pc:alert-sound', { detail: kind }))
}

/** 알림 소리를 낸다. 꺼져 있거나 아직 낼 수 없으면 조용히 넘어간다 (알림 띠는 그대로 보인다). */
export function playAlertSound(kind: AlertKind): void {
  if (!alertSoundWanted() || !ctx || ctx.state !== 'running') return
  // 클락 여럿이 함께 넘어가면(그룹 조작) 같은 소리가 겹친다: 한 번만 낸다
  const nowMs = performance.now()
  if (lastPlayed.kind === kind && nowMs - lastPlayed.at < 1500) return
  lastPlayed = { kind, at: nowMs }
  // 클락마다 창을 따로 띄워 둔 경우에도 같은 PC 에서는 한 번만 낸다:
  // 브라우저의 잠금(Web Locks)을 먼저 잡은 창만 소리를 내고 1.5초 동안 쥐고 있는다. 잠금은 같은 브라우저의 모든 창·탭이 함께 쓴다.
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks) {
    sound(kind)
    return
  }
  void locks
    .request(`pc-alert-${kind}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return
      sound(kind)
      await new Promise((resolve) => setTimeout(resolve, 1500))
    })
    .catch(() => sound(kind))
}
