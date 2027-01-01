// 화면(TypeScript)과 서버(SQL)의 클락 계산이 같은지 무작위 상태로 비교한다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolveClock, type ClockState, type Segment } from '../../src/engine/clock.ts'
import { closeDb, makeStore, makeTournament, sql, type TestStore } from './helpers.ts'

afterAll(closeDb)

// 같은 씨앗이면 같은 수열 (실패했을 때 다시 재현하기 위해)
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('엔진 일치', () => {
  let store: TestStore
  let tournamentId: string
  const T0 = 1_900_000_000_000

  beforeAll(async () => {
    store = await makeStore('parity')
    tournamentId = (await makeTournament(store)).tournament_id
  })

  it('무작위 상태 400개 × 시각 4개에서 결과가 같다', async () => {
    const rand = rng(20270101)
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
    const pick = <T,>(xs: T[]): T => xs[int(0, xs.length - 1)]
    let compared = 0

    for (let i = 0; i < 400; i++) {
      const n = int(0, 12)
      const timeline: Segment[] = []
      let level = 0
      let brk = 0
      for (let k = 0; k < n; k++) {
        const d = pick([10, 30, 60, 300, 600, 1200])
        if (rand() < 0.25) timeline.push({ k: 'B', n: ++brk, d, note: '', vid: null })
        else timeline.push({ k: 'L', n: ++level, sb: 100, bb: 200, ante: 0, d, note: '' })
      }
      const status = pick(['scheduled', 'running', 'running', 'running', 'paused', 'finished'] as const)
      const segIndex = n === 0 ? 0 : int(0, n + (rand() < 0.1 ? 1 : -1) < 0 ? 0 : n - (rand() < 0.9 ? 1 : 0))
      const dur = n > 0 ? timeline[Math.min(segIndex, n - 1)].d * 1000 : 0
      const segElapsed = rand() < 0.1 ? -int(0, 120_000) : int(0, dur)
      const breakMs = rand() < 0.2 ? int(1, 600_000) : 0
      const anchorMs = status === 'running' ? T0 + int(-3_600_000, 60_000) : null
      const armedMs = T0 + int(-7_200_000, 0)
      const startMs = rand() < 0.6 ? T0 + int(-7_200_000, 3_600_000) : null
      const autoStart = startMs !== null && rand() < 0.7
      const autoAdvance = rand() < 0.8
      const afterLast = pick(['hold', 'repeat', 'finish'] as const)

      await sql(`update public.tournaments set start_at = app.from_ms($2), auto_start = $3 where id = $1`,
        [tournamentId, startMs, autoStart])
      const [{ id }] = await sql<{ id: string }>(
        `insert into public.tournament_clocks
           (store_id, tournament_id, timeline, auto_advance, after_last, status, seg_index, seg_elapsed_ms,
            anchor_at, break_ms, break_total_ms, armed_at)
         values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, app.from_ms($9), $10, $10, app.from_ms($11))
         returning id`,
        [store.storeId, tournamentId, JSON.stringify(timeline), autoAdvance, afterLast, status, segIndex, segElapsed,
          anchorMs, breakMs, armedMs])

      for (let k = 0; k < 4; k++) {
        const now = T0 + int(-3_600_000, 10_800_000)
        const [row] = await sql<{ status: string; seg_index: number; seg_elapsed_ms: number; break_ms: number; j: ClockState }>(
          `select (app.clock_resolve(c, t.start_at, t.auto_start, app.from_ms($2))).*,
                  app.clock_json(c, t, s, false, false) as j
           from public.tournament_clocks c
           join public.tournaments t on t.id = c.tournament_id
           join public.stores s on s.id = c.store_id
           where c.id = $1`, [id, now])
        const mine = resolveClock(row.j, now)
        expect(mine, `case ${i} now ${now} ${JSON.stringify({ ...row.j, timeline: timeline.map((s) => s.d) })}`).toEqual({
          status: row.status, index: row.seg_index, elapsedMs: row.seg_elapsed_ms, breakMs: row.break_ms,
        })
        compared++
      }
      await sql(`delete from public.tournament_clocks where id = $1`, [id])
    }
    expect(compared).toBe(1600)
  })

  it('서버가 돌려주는 타임라인은 정해진 모양이다', async () => {
    const [{ tl }] = await sql<{ tl: Segment[] }>(
      `select app.timeline_normalize($1::jsonb) as tl`,
      [JSON.stringify([
        { k: 'L', sb: 100, bb: 200, ante: 0, d: 600, note: 'a', extra: 'x', n: 99 },
        { k: 'B', d: 300, vid: 'not-a-uuid' },
        { k: 'L', sb: -5, bb: 'x', d: 60.9 },
      ])])
    expect(tl).toEqual([
      { k: 'L', n: 1, sb: 100, bb: 200, ante: 0, d: 600, note: 'a' },
      { k: 'B', n: 1, d: 300, note: '', vid: null },
      { k: 'L', n: 2, sb: 0, bb: 0, ante: 0, d: 60, note: '' },
    ])
  })

  it('잘못된 타임라인은 거절한다', async () => {
    for (const bad of ['{}', '[{"k":"X","d":60}]', '[{"k":"L","d":5}]', '[{"k":"L","d":"60"}]', '[{"k":"L"}]', '[1]']) {
      await expect(sql(`select app.timeline_normalize($1::jsonb)`, [bad]), bad).rejects.toThrow()
    }
  })
})
