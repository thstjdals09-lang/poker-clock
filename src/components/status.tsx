// 상태 표시와 연결 상태 안내.
import { useEffect, useState } from 'react'
import type { PublicStatus } from '../engine/clock'
import { Badge, cx } from './ui'

const STATUS: Record<PublicStatus, { label: string; tone: 'green' | 'blue' | 'amber' | 'gray' | 'violet' }> = {
  running: { label: '진행 중', tone: 'green' },
  break: { label: '브레이크', tone: 'blue' },
  paused: { label: '일시정지', tone: 'amber' },
  finished: { label: '종료', tone: 'gray' },
  scheduled: { label: '예정', tone: 'violet' },
}

export const statusLabel = (status: PublicStatus): string => STATUS[status].label

export function StatusBadge({ status }: { status: PublicStatus }) {
  const s = STATUS[status]
  return <Badge tone={s.tone}>{s.label}</Badge>
}

/** 실시간 연결이 끊겼거나 마지막 요청이 실패했을 때만 보이는 작은 안내 */
export function LiveNote({ live, error, className }: { live: boolean; error: string | null; className?: string }) {
  // 처음 연결하는 동안이나 잠깐 끊긴 것은 알리지 않는다. 3초 넘게 이어질 때만 보여 준다.
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (live) return
    const timer = setTimeout(() => setLate(true), 3000)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [live])
  if (!error && (live || !late)) return null
  return (
    <div
      role="status"
      className={cx('inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs text-amber-200', className)}
    >
      <span className="size-2 rounded-full bg-amber-400" />
      {error ? '연결이 불안정합니다. 마지막 상태로 계속 표시합니다.' : '실시간 연결을 다시 잇는 중입니다.'}
    </div>
  )
}
