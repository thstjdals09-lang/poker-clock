// 클락 엔진 (화면 쪽).
// DB 에는 "어느 단계의 몇 ms 지점에서, 서버 시각 언제부터 흐르기 시작했는지"만 있다.
// 현재 레벨과 남은 시간은 여기서 계산한다. 서버의 app.clock_resolve (supabase/migrations/…_engine.sql) 와
// 같은 규칙이어야 하며, tests/db/engine-parity.test.ts 가 두 구현을 무작위 입력으로 비교한다.

export interface LevelSegment {
  k: 'L'
  /** 레벨 번호 (브레이크를 빼고 1부터) */
  n: number
  sb: number
  bb: number
  ante: number
  /** 길이(초) */
  d: number
  note: string
}

export interface BreakSegment {
  k: 'B'
  /** 브레이크 번호 (1부터) */
  n: number
  d: number
  note: string
  /** 이 브레이크에 지정한 영상 */
  vid: string | null
}

export type Segment = LevelSegment | BreakSegment
export type ClockStatus = 'scheduled' | 'running' | 'paused' | 'finished'
export type AfterLast = 'hold' | 'repeat' | 'finish'

/** 계산에 필요한 값. 서버가 주는 클락 JSON 의 일부다. */
export interface ClockState {
  status: ClockStatus
  seg_index: number
  seg_elapsed_ms: number
  /** status 가 running 일 때 위 값이 참이던 서버 시각 */
  anchor_ms: number | null
  /** 즉석 브레이크의 남은 시간. 레벨 시간보다 먼저 흐른다 */
  break_ms: number
  break_total_ms: number
  /** 예약 자동 시작은 start_ms 가 이 시각보다 뒤일 때만 작동한다 */
  armed_ms: number
  start_ms: number | null
  auto_start: boolean
  timeline: Segment[]
  auto_advance: boolean
  after_last: AfterLast
}

export interface Resolved {
  status: ClockStatus
  index: number
  elapsedMs: number
  breakMs: number
}

const segMs = (timeline: Segment[], index: number): number => timeline[index].d * 1000

/** nowMs(서버 시각) 시점의 상태. */
export function resolveClock(c: ClockState, nowMs: number): Resolved {
  const n = c.timeline.length
  let status = c.status
  let index = c.seg_index
  let el = c.seg_elapsed_ms
  let brk = c.break_ms
  let anchor = c.anchor_ms

  if (status === 'scheduled') {
    if (c.auto_start && c.start_ms !== null && n > 0 && c.start_ms > c.armed_ms && nowMs >= c.start_ms) {
      status = 'running'
      anchor = c.start_ms
      index = 0
      el = 0
      brk = 0
    } else {
      return { status: 'scheduled', index: 0, elapsedMs: 0, breakMs: 0 }
    }
  }

  if (status !== 'running' || anchor === null || n === 0) {
    return { status, index, elapsedMs: el, breakMs: brk }
  }

  if (index > n - 1) index = n - 1
  let dt = Math.max(0, Math.floor(nowMs) - anchor)

  if (brk > 0) {
    if (dt < brk) return { status: 'running', index, elapsedMs: el, breakMs: brk - dt }
    dt -= brk
    brk = 0
  }

  el += dt
  for (;;) {
    const dur = segMs(c.timeline, index)
    if (el < dur) break
    if (!c.auto_advance) {
      el = dur
      break
    }
    if (index < n - 1) {
      el -= dur
      index += 1
      continue
    }
    if (c.after_last === 'repeat') el = el % dur
    else if (c.after_last === 'finish') {
      status = 'finished'
      el = dur
    } else el = dur
    break
  }

  return { status, index, elapsedMs: el, breakMs: brk }
}

export interface ClockView {
  /** 계산된 상태 */
  status: ClockStatus
  /** 시간이 흐르고 있는가 */
  ticking: boolean
  index: number
  segment: Segment | null
  /** 브레이크 화면을 보여 줄 때인가 (스트럭쳐의 브레이크 또는 즉석 브레이크) */
  isBreak: boolean
  adhocBreak: boolean
  /** 지금 줄어드는 시간 (브레이크 중이면 브레이크의 남은 시간) */
  remainingMs: number
  durationMs: number
  /** 지금 단계 자체의 남은 시간. 즉석 브레이크 중에는 멈춰 있는 레벨의 남은 시간이다 */
  segRemainingMs: number
  /** 0~1 */
  progress: number
  /** 블라인드를 표시할 레벨. 스트럭쳐의 브레이크 중이면 null */
  level: LevelSegment | null
  /** 브레이크가 끝나면 시작할(또는 이어질) 레벨 */
  resumeLevel: LevelSegment | null
  nextLevel: LevelSegment | null
  nextBreak: { segment: BreakSegment; index: number; inMs: number } | null
  /** 자동 진행이 꺼져 있어 레벨 끝에서 운영자를 기다리는 중 */
  waiting: boolean
  /** 마지막 단계가 끝난 뒤 그대로 유지 중 */
  ended: boolean
  isLastLevel: boolean
  /** 예정 상태에서 시작까지 남은 시간 (시작 시각을 모르면 null) */
  startsInMs: number | null
  totalLevels: number
}

function nextLevelAfter(timeline: Segment[], index: number): LevelSegment | null {
  for (let i = index + 1; i < timeline.length; i++) {
    const s = timeline[i]
    if (s.k === 'L') return s
  }
  return null
}

/** 화면에 필요한 모든 값을 한 번에 계산한다. */
export function deriveClock(c: ClockState, nowMs: number): ClockView {
  const tl = c.timeline
  const r = resolveClock(c, nowMs)
  const totalLevels = tl.reduce((count, s) => count + (s.k === 'L' ? 1 : 0), 0)

  if (tl.length === 0 || r.status === 'scheduled') {
    const first = tl.length > 0 ? tl[0] : null
    const firstLevel = first && first.k === 'L' ? first : nextLevelAfter(tl, -1)
    return {
      status: r.status === 'scheduled' ? 'scheduled' : r.status,
      ticking: false,
      index: 0,
      segment: first,
      isBreak: false,
      adhocBreak: false,
      remainingMs: first ? first.d * 1000 : 0,
      durationMs: first ? first.d * 1000 : 0,
      segRemainingMs: first ? first.d * 1000 : 0,
      progress: 0,
      level: firstLevel,
      resumeLevel: null,
      nextLevel: firstLevel ? nextLevelAfter(tl, tl.indexOf(firstLevel)) : null,
      nextBreak: null,
      waiting: false,
      ended: false,
      isLastLevel: false,
      startsInMs: c.start_ms !== null ? Math.max(0, c.start_ms - nowMs) : null,
      totalLevels,
    }
  }

  const index = Math.min(r.index, tl.length - 1)
  const segment = tl[index]
  const dur = segment.d * 1000
  const adhocBreak = r.breakMs > 0
  const segRemaining = Math.max(0, dur - r.elapsedMs)
  const atEnd = r.elapsedMs >= dur
  const isLastSegment = index === tl.length - 1

  // 다음 브레이크까지: 지금 단계의 남은 시간(+즉석 브레이크) + 사이 단계들의 길이
  let nextBreak: ClockView['nextBreak'] = null
  let acc = segRemaining + r.breakMs
  for (let i = index + 1; i < tl.length; i++) {
    const s = tl[i]
    if (s.k === 'B') {
      nextBreak = { segment: s, index: i, inMs: acc }
      break
    }
    acc += s.d * 1000
  }

  const isBreak = adhocBreak || segment.k === 'B'
  const nextLevel = nextLevelAfter(tl, index)
  const level = segment.k === 'L' ? segment : null
  const remainingMs = adhocBreak ? r.breakMs : segRemaining
  const durationMs = adhocBreak ? Math.max(c.break_total_ms, r.breakMs) : dur
  const waiting = r.status === 'running' && !adhocBreak && atEnd && !c.auto_advance && !isLastSegment
  const ended = r.status === 'running' && !adhocBreak && atEnd && isLastSegment && c.after_last !== 'repeat'

  return {
    status: r.status,
    ticking: r.status === 'running' && !waiting && !ended,
    index,
    segment,
    isBreak,
    adhocBreak,
    remainingMs,
    durationMs,
    segRemainingMs: segRemaining,
    progress: durationMs > 0 ? Math.min(1, Math.max(0, 1 - remainingMs / durationMs)) : 0,
    level,
    resumeLevel: adhocBreak ? level : segment.k === 'B' ? nextLevel : null,
    nextLevel,
    nextBreak,
    waiting,
    ended,
    isLastLevel: segment.k === 'L' && nextLevel === null,
    startsInMs: null,
    totalLevels,
  }
}

export type PublicStatus = 'scheduled' | 'running' | 'break' | 'paused' | 'finished'

/** 손님 목록의 상태 표시 (진행 중 / 브레이크 / 일시정지 / 종료 / 예정) */
export function publicStatus(view: ClockView): PublicStatus {
  if (view.status === 'scheduled') return 'scheduled'
  if (view.status === 'finished') return 'finished'
  if (view.status === 'paused') return 'paused'
  return view.isBreak ? 'break' : 'running'
}

/** 남은 시간 표시. 올림이라 00:00 이 되는 순간이 실제 종료 순간이다. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 블라인드 금액 표시: 1,000 단위 쉼표. 큰 수는 K/M 으로 줄인다(compact). */
export function formatChips(value: number, compact = false): string {
  if (!Number.isFinite(value)) return '0'
  if (compact) {
    if (value >= 1_000_000 && value % 100_000 === 0) return `${value / 1_000_000}M`
    if (value >= 10_000 && value % 1_000 === 0) return `${value / 1_000}K`
  }
  return Math.round(value).toLocaleString('en-US')
}

/** 전체 길이(ms) */
export function timelineTotalMs(timeline: Segment[]): number {
  return timeline.reduce((sum, s) => sum + s.d * 1000, 0)
}
