// 클락 조작 버튼. 지금 상태에서 쓸 수 있는 버튼만 켜진다.
import { useCallback, useState } from 'react'
import { useClockView } from '../data/hooks'
import { CommandError, clockCommand, type ClockCommand } from '../data/commands'
import type { ClockData } from '../data/types'
import { Button, useFeedback } from './ui'

export type Send = (clock: ClockData, cmd: ClockCommand, args?: Record<string, unknown>) => Promise<ClockData | null>

/** 조작을 서버에 보내고 결과를 목록에 바로 반영한다. 실패하면 안내를 띄우고 null 을 돌려준다. */
export function useClockSend(feed: { apply(clock: ClockData): void }): Send {
  const feedback = useFeedback()
  return useCallback<Send>(async (clock, cmd, args = {}) => {
    try {
      const next = await clockCommand(clock, cmd, args)
      feed.apply(next)
      return next
    } catch (err) {
      if (err instanceof CommandError && err.clock) feed.apply(err.clock)   // 거절됐어도 최신 상태는 반영한다
      feedback.error(err)
      return null
    }
  }, [feed, feedback])
}

/** 한 번에 하나의 조작만 보내도록 잠그는 도우미 */
export function useSender(send: Send, clock: ClockData): [(cmd: ClockCommand, args?: Record<string, unknown>) => Promise<ClockData | null>, boolean] {
  const [busy, setBusy] = useState(false)
  const run = async (cmd: ClockCommand, args: Record<string, unknown> = {}) => {
    if (busy) return null
    setBusy(true)
    try {
      return await send(clock, cmd, args)
    } finally {
      setBusy(false)
    }
  }
  return [run, busy]
}

/** 목록·대시보드용 간단 조작: 시작 / 일시정지 / 재개 / 다음 레벨 */
export function QuickControls({ clock, send }: { clock: ClockData; send: Send }) {
  const v = useClockView(clock)
  const [run, busy] = useSender(send, clock)
  const empty = clock.timeline.length === 0

  if (v.status === 'finished') return null
  return (
    <div className="flex flex-none flex-wrap items-center justify-end gap-1.5">
      {v.status === 'scheduled' && (
        <Button size="sm" variant="primary" disabled={busy || empty} onClick={() => void run('start')} data-testid="quick-start">시작</Button>
      )}
      {v.status === 'running' && <Button size="sm" disabled={busy} onClick={() => void run('pause')}>일시정지</Button>}
      {v.status === 'paused' && <Button size="sm" variant="primary" disabled={busy} onClick={() => void run('resume')}>재개</Button>}
      {(v.status === 'running' || v.status === 'paused') && clock.allow_manual && (
        <Button size="sm" disabled={busy || (v.index >= clock.timeline.length - 1 && !v.adhocBreak)} onClick={() => void run(v.adhocBreak ? 'break_end' : 'next')}>
          {v.adhocBreak ? '브레이크 종료' : '다음 레벨'}
        </Button>
      )}
    </div>
  )
}
