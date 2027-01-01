import { describe, expect, it } from 'vitest'
import {
  deriveClock, formatChips, formatClock, publicStatus, resolveClock,
  type ClockState, type Segment,
} from '../../src/engine/clock.ts'

const L = (n: number, sb: number, bb: number, minutes: number, ante = 0): Segment => ({ k: 'L', n, sb, bb, ante, d: minutes * 60, note: '' })
const B = (n: number, minutes: number): Segment => ({ k: 'B', n, d: minutes * 60, note: '', vid: null })

// L1 L2 BREAK L3 (20분·20분·10분·20분)
const timeline: Segment[] = [L(1, 100, 200, 20), L(2, 200, 400, 20), B(1, 10), L(3, 300, 600, 20, 600)]
const MIN = 60_000
const T0 = 1_800_000_000_000

const base = (over: Partial<ClockState> = {}): ClockState => ({
  status: 'running', seg_index: 0, seg_elapsed_ms: 0, anchor_ms: T0,
  break_ms: 0, break_total_ms: 0, armed_ms: T0 - 1000, start_ms: null, auto_start: false,
  timeline, auto_advance: true, after_last: 'hold', ...over,
})

describe('resolveClock', () => {
  it('흐르는 동안 경과 시간이 쌓인다', () => {
    expect(resolveClock(base(), T0 + 5 * MIN)).toEqual({ status: 'running', index: 0, elapsedMs: 5 * MIN, breakMs: 0 })
  })

  it('레벨이 끝나면 쓰기 없이 다음 단계로 넘어간다', () => {
    expect(resolveClock(base(), T0 + 20 * MIN)).toMatchObject({ index: 1, elapsedMs: 0 })
    expect(resolveClock(base(), T0 + 45 * MIN)).toMatchObject({ index: 2, elapsedMs: 5 * MIN })
    expect(resolveClock(base(), T0 + 51 * MIN)).toMatchObject({ index: 3, elapsedMs: 1 * MIN })
  })

  it('일시정지 중에는 시간이 지나도 그대로다', () => {
    const c = base({ status: 'paused', anchor_ms: null, seg_index: 1, seg_elapsed_ms: 3 * MIN })
    expect(resolveClock(c, T0 + 999 * MIN)).toEqual({ status: 'paused', index: 1, elapsedMs: 3 * MIN, breakMs: 0 })
  })

  it('자동 진행이 꺼져 있으면 레벨 끝에서 멈춘다', () => {
    const c = base({ auto_advance: false })
    expect(resolveClock(c, T0 + 90 * MIN)).toMatchObject({ status: 'running', index: 0, elapsedMs: 20 * MIN })
  })

  it('마지막 단계 이후: 유지 / 반복 / 종료', () => {
    const late = T0 + 75 * MIN // 전체 70분 + 5분
    expect(resolveClock(base({ after_last: 'hold' }), late)).toMatchObject({ status: 'running', index: 3, elapsedMs: 20 * MIN })
    expect(resolveClock(base({ after_last: 'repeat' }), late)).toMatchObject({ status: 'running', index: 3, elapsedMs: 5 * MIN })
    expect(resolveClock(base({ after_last: 'finish' }), late)).toMatchObject({ status: 'finished', index: 3 })
  })

  it('즉석 브레이크가 먼저 흐르고, 끝나면 레벨이 이어진다', () => {
    const c = base({ seg_elapsed_ms: 4 * MIN, break_ms: 5 * MIN, break_total_ms: 5 * MIN })
    expect(resolveClock(c, T0 + 2 * MIN)).toEqual({ status: 'running', index: 0, elapsedMs: 4 * MIN, breakMs: 3 * MIN })
    expect(resolveClock(c, T0 + 7 * MIN)).toEqual({ status: 'running', index: 0, elapsedMs: 6 * MIN, breakMs: 0 })
  })

  it('예약 자동 시작: 시작 시각이 지나면 그 시각에 시작한 것으로 계산한다', () => {
    const c = base({ status: 'scheduled', anchor_ms: null, auto_start: true, start_ms: T0 + 10 * MIN, armed_ms: T0 })
    expect(resolveClock(c, T0 + 9 * MIN).status).toBe('scheduled')
    expect(resolveClock(c, T0 + 13 * MIN)).toEqual({ status: 'running', index: 0, elapsedMs: 3 * MIN, breakMs: 0 })
  })

  it('지난 시각으로 잡은 예약은 자동 시작하지 않는다', () => {
    const c = base({ status: 'scheduled', anchor_ms: null, auto_start: true, start_ms: T0 - 10 * MIN, armed_ms: T0 })
    expect(resolveClock(c, T0 + 60 * MIN).status).toBe('scheduled')
  })

  it('자동 시작을 끄면 시작 시각이 지나도 예정 상태다', () => {
    const c = base({ status: 'scheduled', anchor_ms: null, auto_start: false, start_ms: T0 + MIN, armed_ms: T0 })
    expect(resolveClock(c, T0 + 60 * MIN).status).toBe('scheduled')
  })

  it('화면 시계가 기준 시각보다 뒤처져 있어도 음수가 되지 않는다', () => {
    expect(resolveClock(base({ seg_elapsed_ms: 1000 }), T0 - 5000)).toMatchObject({ index: 0, elapsedMs: 1000 })
  })

  it('남은 시간을 늘린 레벨(경과 시간이 음수)도 계산한다', () => {
    expect(resolveClock(base({ seg_elapsed_ms: -2 * MIN }), T0 + MIN)).toMatchObject({ index: 0, elapsedMs: -1 * MIN })
  })
})

describe('deriveClock', () => {
  it('레벨 진행 중 표시 값', () => {
    const v = deriveClock(base(), T0 + 5 * MIN)
    expect(v.level).toMatchObject({ n: 1, sb: 100, bb: 200 })
    expect(v.remainingMs).toBe(15 * MIN)
    expect(v.isBreak).toBe(false)
    expect(v.nextLevel).toMatchObject({ n: 2 })
    expect(v.nextBreak).toMatchObject({ index: 2, inMs: 35 * MIN })
    expect(v.totalLevels).toBe(3)
    expect(publicStatus(v)).toBe('running')
  })

  it('스트럭쳐의 브레이크 중', () => {
    const v = deriveClock(base(), T0 + 43 * MIN)
    expect(v.isBreak).toBe(true)
    expect(v.adhocBreak).toBe(false)
    expect(v.level).toBeNull()
    expect(v.resumeLevel).toMatchObject({ n: 3 })
    expect(v.remainingMs).toBe(7 * MIN)
    expect(v.nextBreak).toBeNull()
    expect(publicStatus(v)).toBe('break')
  })

  it('즉석 브레이크 중에는 멈춘 레벨을 기억한다', () => {
    const v = deriveClock(base({ seg_elapsed_ms: 4 * MIN, break_ms: 5 * MIN, break_total_ms: 5 * MIN }), T0 + MIN)
    expect(v.isBreak).toBe(true)
    expect(v.adhocBreak).toBe(true)
    expect(v.remainingMs).toBe(4 * MIN)
    expect(v.resumeLevel).toMatchObject({ n: 1 })
    expect(v.nextBreak).toMatchObject({ inMs: 4 * MIN + 16 * MIN + 20 * MIN })
  })

  it('마지막 레벨과 종료 후 유지', () => {
    const v = deriveClock(base(), T0 + 55 * MIN)
    expect(v.isLastLevel).toBe(true)
    expect(v.nextLevel).toBeNull()
    const end = deriveClock(base(), T0 + 200 * MIN)
    expect(end.ended).toBe(true)
    expect(end.ticking).toBe(false)
    expect(end.remainingMs).toBe(0)
  })

  it('수동 진행 대기', () => {
    const v = deriveClock(base({ auto_advance: false }), T0 + 30 * MIN)
    expect(v.waiting).toBe(true)
    expect(v.ticking).toBe(false)
    expect(v.remainingMs).toBe(0)
  })

  it('예정 상태는 첫 레벨과 시작까지 남은 시간을 보여 준다', () => {
    const v = deriveClock(base({ status: 'scheduled', anchor_ms: null, start_ms: T0 + 30 * MIN }), T0)
    expect(v.status).toBe('scheduled')
    expect(v.level).toMatchObject({ n: 1 })
    expect(v.startsInMs).toBe(30 * MIN)
    expect(publicStatus(v)).toBe('scheduled')
  })

  it('레벨이 없는 클락도 오류 없이 표시한다', () => {
    const v = deriveClock(base({ timeline: [], status: 'scheduled', anchor_ms: null }), T0)
    expect(v.segment).toBeNull()
    expect(v.totalLevels).toBe(0)
  })
})

describe('표시 형식', () => {
  it('남은 시간은 올림으로 표시한다', () => {
    expect(formatClock(20 * MIN)).toBe('20:00')
    expect(formatClock(20 * MIN - 1)).toBe('20:00')
    expect(formatClock(20 * MIN - 1000)).toBe('19:59')
    expect(formatClock(1)).toBe('00:01')
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(-500)).toBe('00:00')
    expect(formatClock(90 * MIN)).toBe('1:30:00')
  })

  it('칩 금액', () => {
    expect(formatChips(1000)).toBe('1,000')
    expect(formatChips(25000, true)).toBe('25K')
    expect(formatChips(1500000, true)).toBe('1.5M')
    expect(formatChips(2500, true)).toBe('2,500')
  })
})
