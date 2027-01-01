// 클락 알림: 브레이크 시작·브레이크 종료·다음 레벨·마지막 레벨. 그 순간 레지가 마감됐으면 함께 알린다.
// 화면이 보고 있던 직전 모습과 지금 모습을 비교해 "방금 바뀐 것"만 알린다.
// 화면을 처음 열었을 때나, 탭을 한참 뒤에 다시 봤을 때(이미 지난 일)는 알리지 않는다.
import type { ClockView } from '../engine/clock.ts'
import type { RegView } from '../engine/registration.ts'

export type AlertKind = 'level' | 'last_level' | 'break_start' | 'break_end' | 'reg_close'

export interface ClockAlert {
  kind: AlertKind
  /** 크게 보여 줄 글 */
  title: string
  /** 그 아래 작은 글 */
  sub: string
}

/** 비교에 필요한 만큼만 남긴 클락 모습 */
export interface AlertSnapshot {
  running: boolean
  index: number
  isBreak: boolean
  isLastLevel: boolean
  levelN: number | null
  blinds: string
  resumeN: number | null
  /** 레지가 마감됐는가. 레지 마감을 쓰지 않는 게임은 null */
  regClosed: boolean | null
}

/** 직전 모습을 본 지 이 시간이 넘었으면(탭이 가려져 있었던 경우 등) 이미 지난 일로 보고 알리지 않는다 */
export const ALERT_FRESH_MS = 12_000

const chips = (n: number) => n.toLocaleString('en-US')

export function alertSnapshot(v: ClockView, reg: RegView | null = null): AlertSnapshot {
  const shown = v.isBreak ? v.resumeLevel : v.level
  return {
    running: v.status === 'running' && !v.waiting && !v.ended,
    index: v.index,
    isBreak: v.isBreak,
    isLastLevel: v.isLastLevel,
    levelN: v.level?.n ?? null,
    blinds: shown ? `${chips(shown.sb)} / ${chips(shown.bb)}${shown.ante > 0 ? ` (${chips(shown.ante)})` : ''}` : '',
    resumeN: v.resumeLevel?.n ?? null,
    regClosed: reg ? reg.closed : null,
  }
}

/**
 * 직전 모습(prev)에서 지금 모습(next)으로 오면서 알릴 일이 생겼는가.
 * gapMs: 직전 모습을 본 뒤로 흐른 시간.
 */
export function detectAlert(prev: AlertSnapshot | null, next: AlertSnapshot, gapMs: number): ClockAlert | null {
  if (!prev || !next.running) return null
  if (gapMs > ALERT_FRESH_MS) return null
  const found = detectChange(prev, next)
  // 방금 레지가 마감됐으면 같은 띠에서 함께 알린다 (레지는 레벨이나 브레이크가 끝나는 순간에 마감된다)
  if (prev.regClosed !== false || next.regClosed !== true) return found
  if (!found) return { kind: 'reg_close', title: '레지 마감', sub: '' }
  return { ...found, sub: found.sub ? `${found.sub} · 레지 마감` : '레지 마감' }
}

function detectChange(prev: AlertSnapshot, next: AlertSnapshot): ClockAlert | null {

  if (!prev.isBreak && next.isBreak) {
    return { kind: 'break_start', title: 'BREAK', sub: next.resumeN !== null ? `다음은 LEVEL ${next.resumeN} · ${next.blinds}` : '브레이크 시작' }
  }
  if (prev.isBreak && !next.isBreak) {
    const level = next.levelN !== null ? `LEVEL ${next.levelN} · ${next.blinds}` : ''
    return { kind: 'break_end', title: '브레이크 종료', sub: next.isLastLevel && level ? `${level} · 마지막 레벨` : level }
  }
  if (!next.isBreak && next.levelN !== null && (next.index !== prev.index || !prev.running)) {
    // 일시정지에서 다시 흐르기 시작한 것(같은 단계)은 알리지 않는다
    if (next.index === prev.index) return null
    if (next.isLastLevel) return { kind: 'last_level', title: `LEVEL ${next.levelN} · 마지막 레벨`, sub: next.blinds }
    return { kind: 'level', title: `LEVEL ${next.levelN}`, sub: next.blinds }
  }
  return null
}
