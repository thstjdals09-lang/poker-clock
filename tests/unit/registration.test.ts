import { describe, expect, it } from 'vitest'
import { alertSnapshot, detectAlert } from '../../src/data/alerts.ts'
import { deriveClock, type ClockState, type Segment } from '../../src/engine/clock.ts'
import { deriveRegistration, type RegConfig } from '../../src/engine/registration.ts'

const L = (n: number, minutes: number): Segment => ({ k: 'L', n, sb: n * 100, bb: n * 200, ante: 0, d: minutes * 60, note: '' })
const B = (n: number, minutes: number): Segment => ({ k: 'B', n, d: minutes * 60, note: '', vid: null })
// L1 L2 BREAK1 L3 L4 (20·20·10·20·20분)
const timeline: Segment[] = [L(1, 20), L(2, 20), B(1, 10), L(3, 20), L(4, 20)]
const MIN = 60_000
const T0 = 1_800_000_000_000

const clock = (over: Partial<ClockState> = {}): ClockState => ({
  status: 'running', seg_index: 0, seg_elapsed_ms: 0, anchor_ms: T0,
  break_ms: 0, break_total_ms: 0, armed_ms: T0 - 1000, start_ms: null, auto_start: false,
  timeline, auto_advance: true, after_last: 'hold', ...over,
})
const reg = (c: ClockState, ms: number, cfg: RegConfig) => deriveRegistration(c.timeline, deriveClock(c, T0 + ms), cfg)
const L2: RegConfig = { level: 2, afterBreak: false }
const L2B: RegConfig = { level: 2, afterBreak: true }

describe('deriveRegistration', () => {
  it('마감 레벨을 정하지 않았거나 스트럭쳐에 그 레벨이 없으면 표시하지 않는다', () => {
    expect(reg(clock(), 0, { level: null, afterBreak: false })).toBeNull()
    expect(reg(clock(), 0, { level: 9, afterBreak: false })).toBeNull()
    expect(reg(clock(), 0, { level: 0, afterBreak: false })).toBeNull()
    expect(reg(clock({ timeline: [] }), 0, L2)).toBeNull()
  })

  it('남은 시간 = 지금 레벨의 남은 시간 + 마감 레벨까지의 길이', () => {
    expect(reg(clock(), 5 * MIN, L2)).toEqual({ closeIndex: 1, point: 'LEVEL 2 종료', closed: false, remainingMs: 35 * MIN })
    expect(reg(clock(), 25 * MIN, L2)).toMatchObject({ closed: false, remainingMs: 15 * MIN })
    expect(reg(clock(), 40 * MIN - 1000, L2)).toMatchObject({ closed: false, remainingMs: 1000 })
  })

  it('마감 레벨이 끝나는 순간 마감된다', () => {
    expect(reg(clock(), 40 * MIN, L2)).toEqual({ closeIndex: 1, point: 'LEVEL 2 종료', closed: true, remainingMs: 0 })
    expect(reg(clock(), 75 * MIN, L2)).toMatchObject({ closed: true })
  })

  it('“브레이크가 끝날 때까지”를 켜면 바로 뒤 브레이크의 끝이 마감이다', () => {
    expect(reg(clock(), 5 * MIN, L2B)).toEqual({ closeIndex: 2, point: 'BREAK 1 종료', closed: false, remainingMs: 45 * MIN })
    // 브레이크 중에도 남은 시간이 흐른다
    expect(reg(clock(), 44 * MIN, L2B)).toMatchObject({ closed: false, remainingMs: 6 * MIN })
    expect(reg(clock(), 50 * MIN, L2B)).toMatchObject({ closed: true })
  })

  it('바로 뒤가 브레이크가 아니면 그 설정은 영향이 없다', () => {
    expect(reg(clock(), 0, { level: 1, afterBreak: true })).toEqual({ closeIndex: 0, point: 'LEVEL 1 종료', closed: false, remainingMs: 20 * MIN })
  })

  it('시작 전에는 처음부터 마감까지의 길이를 보여 준다', () => {
    expect(reg(clock({ status: 'scheduled', anchor_ms: null }), 0, L2)).toMatchObject({ closed: false, remainingMs: 40 * MIN })
    expect(reg(clock({ status: 'scheduled', anchor_ms: null }), 0, L2B)).toMatchObject({ closed: false, remainingMs: 50 * MIN })
  })

  it('일시정지하면 남은 시간도 멈춘다', () => {
    const paused = clock({ status: 'paused', anchor_ms: null, seg_index: 0, seg_elapsed_ms: 5 * MIN })
    expect(reg(paused, 0, L2)).toMatchObject({ remainingMs: 35 * MIN })
    expect(reg(paused, 90 * MIN, L2)).toMatchObject({ closed: false, remainingMs: 35 * MIN })
  })

  it('즉석 브레이크 중에는 브레이크의 남은 시간만큼 마감이 늦어진다', () => {
    // 1레벨 5분 지점에서 10분짜리 즉석 브레이크를 시작한 직후
    const c = clock({ seg_index: 0, seg_elapsed_ms: 5 * MIN, break_ms: 10 * MIN, break_total_ms: 10 * MIN })
    expect(reg(c, 0, L2)).toMatchObject({ closed: false, remainingMs: 10 * MIN + 15 * MIN + 20 * MIN })
    expect(reg(c, 4 * MIN, L2)).toMatchObject({ remainingMs: 6 * MIN + 15 * MIN + 20 * MIN })
    // 브레이크가 끝난 뒤에는 레벨 시간이 다시 흐른다
    expect(reg(c, 12 * MIN, L2)).toMatchObject({ remainingMs: 13 * MIN + 20 * MIN })
  })

  it('운영자가 레벨을 되돌리면 다시 열린다', () => {
    expect(reg(clock({ seg_index: 3, seg_elapsed_ms: 0 }), 0, L2)).toMatchObject({ closed: true })
    expect(reg(clock({ seg_index: 1, seg_elapsed_ms: 0 }), 0, L2)).toMatchObject({ closed: false, remainingMs: 20 * MIN })
  })

  it('자동 진행을 끈 게임이 마감 레벨 끝에서 기다리는 동안에는 마감으로 본다', () => {
    expect(reg(clock({ auto_advance: false }), 20 * MIN, { level: 1, afterBreak: false })).toMatchObject({ closed: true, remainingMs: 0 })
  })

  it('종료된 게임은 마감이다', () => {
    expect(reg(clock({ status: 'finished', anchor_ms: null, seg_index: 0 }), 0, L2)).toMatchObject({ closed: true })
    // 마지막 레벨이 끝나 그대로 멈춘 게임
    expect(reg(clock(), 500 * MIN, { level: 4, afterBreak: false })).toMatchObject({ closed: true })
  })
})

describe('레지 마감 알림', () => {
  const snap = (c: ClockState, ms: number, cfg: RegConfig) => {
    const v = deriveClock(c, T0 + ms)
    return alertSnapshot(v, deriveRegistration(c.timeline, v, cfg))
  }

  it('레벨이 넘어가며 레지가 마감되면 레벨 알림에 함께 적는다', () => {
    const cfg: RegConfig = { level: 1, afterBreak: false }
    const a = detectAlert(snap(clock(), 20 * MIN - 500, cfg), snap(clock(), 20 * MIN + 500, cfg), 1000)
    expect(a).toEqual({ kind: 'level', title: 'LEVEL 2', sub: '200 / 400 · 레지 마감' })
  })

  it('브레이크 시작과 함께 마감되면 브레이크 알림에, 브레이크 종료와 함께 마감되면 종료 알림에 적는다', () => {
    const start = detectAlert(snap(clock(), 40 * MIN - 500, L2), snap(clock(), 40 * MIN + 500, L2), 1000)
    expect(start).toEqual({ kind: 'break_start', title: 'BREAK', sub: '다음은 LEVEL 3 · 300 / 600 · 레지 마감' })
    const end = detectAlert(snap(clock(), 50 * MIN - 500, L2B), snap(clock(), 50 * MIN + 500, L2B), 1000)
    expect(end).toEqual({ kind: 'break_end', title: '브레이크 종료', sub: 'LEVEL 3 · 300 / 600 · 레지 마감' })
    // 브레이크 끝까지 받는 게임은 브레이크 시작 때는 아직 마감이 아니다
    expect(detectAlert(snap(clock(), 40 * MIN - 500, L2B), snap(clock(), 40 * MIN + 500, L2B), 1000)?.sub).toBe('다음은 LEVEL 3 · 300 / 600')
  })

  it('마감이 아닌 레벨 변경, 이미 마감된 뒤의 변경에는 적지 않는다', () => {
    expect(detectAlert(snap(clock(), 20 * MIN - 500, L2), snap(clock(), 20 * MIN + 500, L2), 1000)?.sub).toBe('200 / 400')
    expect(detectAlert(snap(clock(), 70 * MIN - 500, L2), snap(clock(), 70 * MIN + 500, L2), 1000)?.sub).toBe('400 / 800')
  })

  it('레지 마감을 쓰지 않는 게임은 달라지지 않는다', () => {
    const none: RegConfig = { level: null, afterBreak: false }
    expect(detectAlert(snap(clock(), 20 * MIN - 500, none), snap(clock(), 20 * MIN + 500, none), 1000)).toEqual({ kind: 'level', title: 'LEVEL 2', sub: '200 / 400' })
  })

  it('화면을 처음 열었을 때 이미 마감돼 있어도 알리지 않는다', () => {
    expect(detectAlert(null, snap(clock(), 70 * MIN, L2), 0)).toBeNull()
  })
})
