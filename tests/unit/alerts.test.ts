import { describe, expect, it } from 'vitest'
import { ALERT_FRESH_MS, alertSnapshot, detectAlert, type AlertSnapshot } from '../../src/data/alerts.ts'
import { deriveClock, type ClockState, type Segment } from '../../src/engine/clock.ts'

const L = (n: number, sb: number, bb: number, ante = 0): Segment => ({ k: 'L', n, sb, bb, ante, d: 600, note: '' })
const B = (n: number): Segment => ({ k: 'B', n, d: 300, note: '', vid: null })
// L1 L2 BREAK L3(마지막)
const timeline: Segment[] = [L(1, 100, 200), L(2, 200, 400, 400), B(1), L(3, 500, 1000, 1000)]
const T0 = 1_800_000_000_000
const MIN = 60_000

const clock = (over: Partial<ClockState> = {}): ClockState => ({
  status: 'running', seg_index: 0, seg_elapsed_ms: 0, anchor_ms: T0,
  break_ms: 0, break_total_ms: 0, armed_ms: T0 - 1000, start_ms: null, auto_start: false,
  timeline, auto_advance: true, after_last: 'hold', ...over,
})
const at = (c: ClockState, ms: number): AlertSnapshot => alertSnapshot(deriveClock(c, T0 + ms))

describe('detectAlert', () => {
  it('화면을 처음 열었을 때는 알리지 않는다', () => {
    expect(detectAlert(null, at(clock(), 1000), 0)).toBeNull()
  })

  it('같은 레벨이 흐르는 동안에는 알리지 않는다', () => {
    expect(detectAlert(at(clock(), 1000), at(clock(), 2000), 1000)).toBeNull()
  })

  it('다음 레벨로 넘어가면 레벨과 블라인드를 알린다', () => {
    const a = detectAlert(at(clock(), 10 * MIN - 500), at(clock(), 10 * MIN + 500), 1000)
    expect(a).toEqual({ kind: 'level', title: 'LEVEL 2', sub: '200 / 400 (400)' })
  })

  it('브레이크가 시작되면 다음 레벨을 함께 알린다', () => {
    const a = detectAlert(at(clock(), 20 * MIN - 500), at(clock(), 20 * MIN + 500), 1000)
    expect(a).toEqual({ kind: 'break_start', title: 'BREAK', sub: '다음은 LEVEL 3 · 500 / 1,000 (1,000)' })
  })

  it('브레이크가 끝나면 알리고, 이어지는 레벨이 마지막이면 그것도 알린다', () => {
    const a = detectAlert(at(clock(), 25 * MIN - 500), at(clock(), 25 * MIN + 500), 1000)
    expect(a).toEqual({ kind: 'break_end', title: '브레이크 종료', sub: 'LEVEL 3 · 500 / 1,000 (1,000) · 마지막 레벨' })
  })

  it('브레이크 없이 마지막 레벨에 들어가면 마지막 레벨을 알린다', () => {
    const short = clock({ timeline: [L(1, 100, 200), L(2, 200, 400)] })
    const a = detectAlert(at(short, 10 * MIN - 500), at(short, 10 * MIN + 500), 1000)
    expect(a).toEqual({ kind: 'last_level', title: 'LEVEL 2 · 마지막 레벨', sub: '200 / 400' })
  })

  it('운영자가 즉석 브레이크를 시작·종료해도 알린다', () => {
    const before = at(clock(), 3 * MIN)
    const onBreak = clock({ seg_elapsed_ms: 3 * MIN, anchor_ms: T0 + 3 * MIN, break_ms: 5 * MIN, break_total_ms: 5 * MIN })
    const during = at(onBreak, 3 * MIN + 800)
    expect(detectAlert(before, during, 800)).toMatchObject({ kind: 'break_start', title: 'BREAK' })
    // 브레이크를 끝내면 하던 레벨의 중간으로 돌아온다
    const resumed = clock({ seg_elapsed_ms: 3 * MIN, anchor_ms: T0 + 4 * MIN })
    expect(detectAlert(during, at(resumed, 4 * MIN + 500), 1000)).toEqual({ kind: 'break_end', title: '브레이크 종료', sub: 'LEVEL 1 · 100 / 200' })
  })

  it('한참 뒤에 알아챈 변화(탭을 다시 열었을 때)는 알리지 않는다', () => {
    expect(detectAlert(at(clock(), 9 * MIN), at(clock(), 11 * MIN), ALERT_FRESH_MS + 1)).toBeNull()
    expect(detectAlert(at(clock(), 9 * MIN), at(clock(), 11 * MIN), ALERT_FRESH_MS)).not.toBeNull()
  })

  it('일시정지·종료 상태에서는 알리지 않고, 같은 레벨에서 재개한 것도 알리지 않는다', () => {
    const paused = clock({ status: 'paused', anchor_ms: null, seg_index: 1, seg_elapsed_ms: 2000 })
    expect(detectAlert(at(clock(), 1000), at(paused, 5000), 1000)).toBeNull()
    const resumed = clock({ seg_index: 1, seg_elapsed_ms: 2000, anchor_ms: T0 + 6000 })
    expect(detectAlert(at(paused, 5000), at(resumed, 6500), 1000)).toBeNull()
    const finished = clock({ status: 'finished', anchor_ms: null, seg_index: 3, seg_elapsed_ms: 0 })
    expect(detectAlert(at(clock(), 1000), at(finished, 2000), 1000)).toBeNull()
  })

  it('운영자가 이전 레벨로 되돌려도 그 레벨을 알린다', () => {
    const back = clock({ seg_index: 0, seg_elapsed_ms: 0, anchor_ms: T0 + 11 * MIN })
    expect(detectAlert(at(clock(), 10 * MIN + 30_000), at(back, 11 * MIN + 500), 1000)).toMatchObject({ kind: 'level', title: 'LEVEL 1' })
  })
})
