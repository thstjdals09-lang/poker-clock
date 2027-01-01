// TV·대형 모니터용 화면 보조: 전체 화면, 커서 숨김, 화면 꺼짐 방지.
import { useCallback, useEffect, useState } from 'react'

export function useFullscreen(): { active: boolean; supported: boolean; toggle(): void } {
  const [active, setActive] = useState(() => document.fullscreenElement !== null)
  useEffect(() => {
    const onChange = () => setActive(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  const toggle = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {})
  }, [])
  return { active, supported: typeof document.documentElement.requestFullscreen === 'function', toggle }
}

/** 마우스를 잠시 움직이지 않으면 idle 이 된다. 화면은 이때 커서와 조작 버튼을 숨긴다. */
export function useIdle(delayMs = 3000): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const wake = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), delayMs)
    }
    wake()
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart'] as const
    for (const name of events) window.addEventListener(name, wake, { passive: true })
    return () => {
      clearTimeout(timer)
      for (const name of events) window.removeEventListener(name, wake)
    }
  }, [delayMs])
  return idle
}

/** 화면이 꺼지지 않게 한다 (지원하는 브라우저에서만). 탭이 다시 보이면 다시 요청한다. */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const request = async () => {
      if (document.hidden) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (cancelled) void next.release()
        else lock = next
      } catch {
        // 절전 모드 등으로 거절될 수 있다. 화면 표시에는 영향이 없다.
      }
    }
    void request()
    document.addEventListener('visibilitychange', request)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', request)
      void lock?.release().catch(() => {})
    }
  }, [enabled])
}
