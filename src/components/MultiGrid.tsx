// 여러 클락을 한 화면에. 개수에 맞춰 칸을 나누고, 각 클락은 칸 크기에 맞춰 스스로 커지고 작아진다.
import type { CSSProperties, ReactNode } from 'react'
import type { ClockData } from '../data/types'
import { ClockFace } from './ClockFace'
import { cx } from './ui'

/** 개수에 맞는 열 수 (가로 화면 기준) */
export function autoColumns(count: number): number {
  if (count <= 1) return 1
  if (count <= 4) return 2
  if (count <= 9) return 3
  return 4
}

export interface MultiGridProps {
  clocks: ClockData[]
  /** 0 이면 개수에 맞춰 자동 */
  columns: number
  /** 크게(2칸×2칸) 보여 줄 클락 */
  big?: string[]
  /** 칸 위에 겹쳐 놓을 조작 버튼 (마우스를 움직일 때만 보인다) */
  overlay?: (clock: ClockData, index: number) => ReactNode
  showOverlay?: boolean
  /** 칸 아래에 따로 두는 줄 (운영자용 조작 버튼). 클락을 가리지 않는다. */
  bar?: (clock: ClockData, index: number) => ReactNode
}

export function MultiGrid({ clocks, columns, big = [], overlay, showOverlay = true, bar }: MultiGridProps) {
  const visibility = showOverlay ? 'opacity-0 group-hover:opacity-100 focus-within:opacity-100' : 'pointer-events-none opacity-0'
  const cols = columns > 0 ? columns : autoColumns(clocks.length)
  const single = clocks.length === 1
  return (
    <div
      className="multi-grid grid h-full w-full gap-1.5 overflow-y-auto bg-black p-1.5"
      style={{ '--cols': cols, gridAutoRows: bar ? 'minmax(min(62vw, 230px), 1fr)' : 'minmax(min(56vw, 190px), 1fr)' } as CSSProperties}
      data-testid="multi-grid"
    >
      <style>{`
        .multi-grid { grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); }
        @media (max-width: 640px) and (orientation: portrait) {
          .multi-grid { grid-template-columns: repeat(min(var(--cols), 1), minmax(0, 1fr)); }
          .multi-grid > .multi-big { grid-column: auto !important; grid-row: auto !important; }
        }
      `}</style>
      {clocks.map((clock, index) => {
        const isBig = !single && cols > 1 && big.includes(clock.id)
        return (
          <div
            key={clock.id}
            className={cx('group relative flex min-h-0 flex-col overflow-hidden rounded-md', isBig && 'multi-big')}
            style={isBig ? { gridColumn: 'span 2', gridRow: 'span 2' } : undefined}
            data-testid="multi-tile"
          >
            <div className="relative min-h-0 flex-1">
              <ClockFace clock={clock} compact={!single && !isBig} alerts />
              {overlay && (
                <div className={cx('absolute right-1.5 top-1.5 flex gap-1 transition-opacity', visibility)}>
                  {overlay(clock, index)}
                </div>
              )}
            </div>
            {bar && showOverlay && (
              <div className="flex flex-none flex-wrap items-center justify-between gap-1.5 border-t border-ink-700 bg-ink-900 px-1.5 py-1">{bar(clock, index)}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** 칸 위의 작은 버튼 */
export function TileButton({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-8 flex-none items-center justify-center rounded-md bg-black/70 text-sm text-white hover:bg-black"
    >
      {children}
    </button>
  )
}
