// 목록의 한 줄: 게임 이름 · 상태 · 레벨 · 블라인드 · 남은 시간 · 다음 레벨 · 다음 브레이크.
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useClockView, useRegistration } from '../data/hooks'
import type { ClockData } from '../data/types'
import { formatChips, formatClock, publicStatus, type LevelSegment } from '../engine/clock'
import { StatusBadge } from './status'
import { cx } from './ui'

export const blindsLabel = (l: LevelSegment): string =>
  `${formatChips(l.sb, true)} / ${formatChips(l.bb, true)}${l.ante > 0 ? ` (${formatChips(l.ante, true)})` : ''}`

export function startLabel(ms: number): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
  return new Date().toDateString() === d.toDateString() ? `오늘 ${time}` : `${d.getMonth() + 1}/${d.getDate()} ${time}`
}

export interface ClockRowProps {
  clock: ClockData
  /** 매장 이름도 보여 줄지 (전체 목록에서는 매장 카드 안이라 생략) */
  showStore?: boolean
  /** 줄 오른쪽 끝에 놓을 것 (선택 상자·운영 버튼) */
  trailing?: ReactNode
  leading?: ReactNode
  /** 주면 이름·시간 부분이 이 주소로 가는 링크가 된다 (오른쪽의 조작 버튼은 링크 밖에 둔다) */
  to?: string
}

export function ClockRow({ clock, showStore = false, trailing, leading, to }: ClockRowProps) {
  const v = useClockView(clock)
  const status = publicStatus(v)
  const level = v.isBreak ? v.resumeLevel : v.level
  const reg = useRegistration(clock, v)
  // 손님이 지금 가도 참가할 수 있는지 알 수 있게 목록에서도 보여 준다
  const regText = !reg ? '' : reg.closed ? '레지 마감' : `레지 마감까지 ${formatClock(reg.remainingMs)}`

  let main: string
  let time: string
  let sub: string
  if (status === 'scheduled') {
    main = level ? `LEVEL ${level.n} · ${blindsLabel(level)}` : '스트럭쳐 없음'
    time = v.startsInMs !== null && v.startsInMs > 0 && clock.auto_start ? formatClock(v.startsInMs) : '—'
    sub = clock.start_ms !== null ? `${startLabel(clock.start_ms)} 시작${clock.auto_start ? ' (자동)' : ''}` : '시작 시간 미정'
    if (reg) sub += ` · 레지 ${reg.point.replace(' 종료', '')} 까지`
  } else if (status === 'finished') {
    main = '게임 종료'
    time = '—'
    sub = clock.finished_ms ? `${startLabel(clock.finished_ms)} 종료` : ''
  } else if (v.isBreak) {
    main = 'BREAK'
    time = formatClock(v.remainingMs)
    sub = [v.resumeLevel ? `다음 LEVEL ${v.resumeLevel.n} · ${blindsLabel(v.resumeLevel)}` : '', regText].filter(Boolean).join(' · ')
  } else {
    main = level ? `LEVEL ${level.n} · ${blindsLabel(level)}` : ''
    time = formatClock(v.remainingMs)
    const parts: string[] = []
    if (v.nextLevel) parts.push(`다음 ${blindsLabel(v.nextLevel)}`)
    if (v.nextBreak) parts.push(`브레이크까지 ${formatClock(v.nextBreak.inMs)}`)
    if (regText) parts.unshift(regText)
    sub = v.waiting ? ['다음 레벨 대기 중', regText].filter(Boolean).join(' · ') : v.ended ? '마지막 레벨 종료' : parts.join(' · ')
  }

  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* 게임 이름이 길어도 테이블 이름(TABLE A)은 잘리지 않게 따로 둔다 */}
          <span className="min-w-0 truncate text-sm font-semibold text-white">{clock.name}</span>
          {clock.label && <span className="flex-none text-sm font-semibold text-gold-300">{clock.label}</span>}
          <StatusBadge status={status} />
        </div>
        {showStore && <div className="mt-0.5 truncate text-xs text-ink-300">{clock.store.name}</div>}
        <div className="mt-1 truncate font-num text-sm text-ink-100">{main}</div>
        {sub && <div className="mt-0.5 truncate text-xs text-ink-300">{sub}</div>}
      </div>
      <div
        className={cx(
          'flex-none text-right font-num text-2xl font-semibold tabular-nums sm:text-3xl',
          status === 'running' && 'text-white',
          status === 'break' && 'text-sky-300',
          status === 'paused' && 'text-amber-300',
          (status === 'scheduled' || status === 'finished') && 'text-ink-300',
        )}
        data-testid="row-time"
      >
        {time}
      </div>
    </>
  )

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="clock-row" data-status={status}>
      {leading}
      {to ? (
        <Link to={to} className="flex min-w-0 flex-1 basis-56 items-center gap-3 rounded-md hover:opacity-85" aria-label={`${clock.name} ${clock.label} 조작 화면 열기`}>
          {body}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
      )}
      {trailing}
    </div>
  )
}
