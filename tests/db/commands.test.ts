// 클락 조작: 시작·정지·레벨 이동·즉석 브레이크·되돌리기·동시 조작 충돌.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deriveClock, resolveClock, type ClockState } from '../../src/engine/clock.ts'
import { closeDb, cmd, guest, makeStore, makeTournament, rewind, sql, type TestStore } from './helpers.ts'

afterAll(closeDb)

const MIN = 60_000
type Clock = ClockState & Record<string, any>

describe('클락 조작', () => {
  let s: TestStore
  const now = () => s.user.rpc<number>('server_now')
  const fresh = async (extra: Record<string, unknown> = {}) => (await makeTournament(s, extra)).clock_id
  const get = (id: string) => s.user.rpc<Clock>('store_clock', { p_clock_id: id })
  const ok = async (id: string, command: string, args: Record<string, unknown> = {}) => {
    const r = await cmd(s.user, id, command, args)
    expect(r, `${command} ${JSON.stringify(args)}`).toMatchObject({ ok: true })
    return r.clock as Clock
  }
  /** 시간 오차 허용 비교 (시험이 도는 동안 몇 ms 가 흐른다) */
  const near = (actual: number, expected: number, tol = 1500) => expect(Math.abs(actual - expected)).toBeLessThan(tol)

  beforeAll(async () => {
    s = await makeStore('cmd')
  })

  it('새 클락은 예정 상태이고 기본 스트럭쳐 사본을 갖는다', async () => {
    const c = await get(await fresh())
    expect(c.status).toBe('scheduled')
    expect(c.version).toBe(1)
    expect(c.structure_name).toBe('기본 20분')
    expect(c.timeline.length).toBe(24) // 20레벨 + 브레이크 4
    expect(c.timeline[0]).toEqual({ k: 'L', n: 1, sb: 100, bb: 200, ante: 0, d: 1200, note: '' })
    expect(c.timeline[4]).toEqual({ k: 'B', n: 1, d: 600, note: '', vid: null })
  })

  it('시작 → 일시정지 → 재개: 흐른 시간만큼만 줄어든다', async () => {
    const id = await fresh()
    let c = await ok(id, 'start')
    expect(c.status).toBe('running')
    expect(c.version).toBe(2)
    near(c.anchor_ms!, await now())

    await rewind(id, 5 * MIN)
    c = await ok(id, 'pause')
    expect(c.status).toBe('paused')
    expect(c.anchor_ms).toBeNull()
    near(c.seg_elapsed_ms, 5 * MIN)

    // 정지 중에는 시간이 지나도 그대로
    const paused = c.seg_elapsed_ms
    c = await ok(id, 'resume')
    expect(c.seg_elapsed_ms).toBe(paused)
    await rewind(id, 2 * MIN)
    c = await get(id)
    near(deriveClock(c, await now()).remainingMs, 13 * MIN)
  })

  it('레벨이 자동으로 넘어간 뒤의 조작은 넘어간 위치에서 시작한다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 45 * MIN) // L1 20 + L2 20 + L3 5분째
    const c = await ok(id, 'pause')
    expect(c.seg_index).toBe(2)
    near(c.seg_elapsed_ms, 5 * MIN)
  })

  it('레벨 이동: 다음 / 이전 / 지정 / 레벨 처음으로', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 3 * MIN)
    let c = await ok(id, 'next')
    expect([c.seg_index, c.seg_elapsed_ms]).toEqual([1, 0])
    c = await ok(id, 'goto', { index: 7 })
    expect(c.seg_index).toBe(7)
    c = await ok(id, 'prev')
    expect(c.seg_index).toBe(6)
    await rewind(id, 4 * MIN)
    c = await ok(id, 'reset_level')
    expect([c.seg_index, c.seg_elapsed_ms]).toEqual([6, 0])
    expect(c.status).toBe('running')

    expect(await cmd(s.user, id, 'goto', { index: 999 })).toMatchObject({ ok: false, error: 'invalid_args' })
    expect(await cmd(s.user, id, 'goto', { index: 1.5 })).toMatchObject({ ok: false, error: 'invalid_args' })
    expect(await cmd(s.user, id, 'goto', { index: '2' })).toMatchObject({ ok: false, error: 'invalid_args' })
    await ok(id, 'goto', { index: 0 })
    expect(await cmd(s.user, id, 'prev')).toMatchObject({ ok: false, error: 'invalid_state' })
    await ok(id, 'goto', { index: 23 })
    expect(await cmd(s.user, id, 'next')).toMatchObject({ ok: false, error: 'invalid_state' })
  })

  it('남은 시간 조정', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await ok(id, 'pause')
    let c = await ok(id, 'adjust', { delta_ms: -5 * MIN })
    near(c.seg_elapsed_ms, 5 * MIN, 500)
    c = await ok(id, 'adjust', { delta_ms: MIN })
    near(c.seg_elapsed_ms, 4 * MIN, 500)
    // 레벨 전체 길이보다 더 늘릴 수도 있다
    c = await ok(id, 'adjust', { delta_ms: 10 * MIN })
    near(deriveClock(c, await now()).remainingMs, 26 * MIN, 500)
    // 남은 시간보다 많이 줄이면 0 에서 멈춘다
    c = await ok(id, 'adjust', { delta_ms: -60 * MIN })
    expect(c.seg_elapsed_ms).toBe(20 * MIN)
    expect(await cmd(s.user, id, 'adjust', { delta_ms: 0 })).toMatchObject({ ok: false, error: 'invalid_args' })
    expect(await cmd(s.user, id, 'adjust', {})).toMatchObject({ ok: false, error: 'invalid_args' })
  })

  it('즉석 브레이크: 레벨이 멈추고, 끝나면 이어진다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 6 * MIN)
    let c = await ok(id, 'break_start', { duration_sec: 300 })
    expect(c.break_ms).toBe(300_000)
    near(c.seg_elapsed_ms, 6 * MIN)
    let v = deriveClock(c, await now())
    expect(v.isBreak && v.adhocBreak).toBe(true)
    near(v.remainingMs, 5 * MIN)

    // 브레이크 시간이 다 지나면 조작 없이 레벨이 이어진다
    await rewind(id, 7 * MIN)
    c = await get(id)
    v = deriveClock(c, await now())
    expect(v.isBreak).toBe(false)
    near(v.remainingMs, 12 * MIN) // 20 - 6 - (7-5)

    // 일찍 끝내기
    await ok(id, 'break_start', { duration_sec: 600 })
    c = await ok(id, 'break_end')
    expect(c.break_ms).toBe(0)
    expect(deriveClock(c, await now()).isBreak).toBe(false)
    expect(await cmd(s.user, id, 'break_end')).toMatchObject({ ok: false, error: 'invalid_state' })
    expect(await cmd(s.user, id, 'break_start', { duration_sec: 3 })).toMatchObject({ ok: false, error: 'invalid_args' })
  })

  it('스트럭쳐의 브레이크는 끝내면 다음 레벨로 간다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    let c = await ok(id, 'goto', { index: 4 })
    expect(deriveClock(c, await now())).toMatchObject({ isBreak: true, adhocBreak: false })
    c = await ok(id, 'break_end')
    expect([c.seg_index, c.seg_elapsed_ms]).toEqual([5, 0])
  })

  it('종료 → 다시 열기, 초기화', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 2 * MIN)
    let c = await ok(id, 'finish')
    expect(c.status).toBe('finished')
    expect(c.finished_ms).not.toBeNull()
    expect(await cmd(s.user, id, 'pause')).toMatchObject({ ok: false, error: 'invalid_state' })
    expect(await cmd(s.user, id, 'start')).toMatchObject({ ok: false, error: 'invalid_state' })
    c = await ok(id, 'reopen')
    expect(c.status).toBe('paused')
    near(c.seg_elapsed_ms, 2 * MIN)
    c = await ok(id, 'reset')
    expect(c).toMatchObject({ status: 'scheduled', seg_index: 0, seg_elapsed_ms: 0, started_ms: null, finished_ms: null })
  })

  it('잘못된 상태의 조작은 거절하고 아무것도 바꾸지 않는다', async () => {
    const id = await fresh()
    const before = await get(id)
    for (const c of ['pause', 'resume', 'next', 'adjust', 'break_start', 'break_end', 'reopen']) {
      const r = await cmd(s.user, id, c, { delta_ms: 1000, duration_sec: 60 })
      expect(r, c).toMatchObject({ ok: false, error: 'invalid_state' })
    }
    expect(await cmd(s.user, id, 'explode')).toMatchObject({ ok: false, error: 'invalid_args' })
    const after = await get(id)
    expect(after.version).toBe(before.version)
    expect(after.status).toBe('scheduled')
  })

  it('두 화면이 같은 버전에서 동시에 누르면 하나만 적용된다', async () => {
    const id = await fresh()
    const started = await ok(id, 'start')
    const [r1, r2] = await Promise.all([
      cmd(s.user, id, 'next', {}, started.version),
      cmd(s.user, id, 'next', {}, started.version),
    ])
    const wins = [r1, r2].filter((r) => r.ok)
    const losses = [r1, r2].filter((r) => !r.ok)
    expect(wins.length).toBe(1)
    expect(losses[0]).toMatchObject({ ok: false, error: 'conflict' })
    // 진 쪽은 최신 상태를 함께 받는다
    expect(losses[0].clock).toMatchObject({ seg_index: 1, version: started.version + 1 })
    expect((await get(id)).seg_index).toBe(1)
  })

  it('동시에 쏟아지는 조작도 하나씩 차례로 처리되어 버전이 빠짐없이 오른다', async () => {
    const id = await fresh()
    const started = await ok(id, 'start')
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      cmd(s.user, id, 'adjust', { delta_ms: i % 2 ? 1000 : -1000 })))
    expect(results.every((r) => r.ok)).toBe(true)
    const c = await get(id)
    expect(c.version).toBe(started.version + 12)
    const [{ n }] = await sql<{ n: number }>(`select count(*)::int as n from public.clock_events where clock_id = $1 and kind = 'adjust'`, [id])
    expect(n).toBe(12)
  })

  it('수동 레벨 변경을 막아 둔 스트럭쳐는 이동 조작을 거절한다', async () => {
    const sid = await s.user.rpc<string>('save_structure', {
      p_id: null,
      p: { name: '잠금', allow_manual: false, levels: [{ kind: 'level', small_blind: 1, big_blind: 2, duration_sec: 60 }, { kind: 'level', small_blind: 2, big_blind: 4, duration_sec: 60 }] },
    })
    const id = await fresh({ structure_id: sid })
    await ok(id, 'start')
    expect(await cmd(s.user, id, 'next')).toMatchObject({ ok: false, error: 'not_allowed' })
    expect(await cmd(s.user, id, 'goto', { index: 1 })).toMatchObject({ ok: false, error: 'not_allowed' })
    await ok(id, 'pause') // 시작·정지는 된다
  })

  it('자동 진행을 끈 스트럭쳐는 레벨 끝에서 기다린다', async () => {
    const sid = await s.user.rpc<string>('save_structure', {
      p_id: null,
      p: { name: '수동', auto_advance: false, levels: [{ kind: 'level', small_blind: 1, big_blind: 2, duration_sec: 60 }, { kind: 'level', small_blind: 2, big_blind: 4, duration_sec: 60 }] },
    })
    const id = await fresh({ structure_id: sid })
    await ok(id, 'start')
    await rewind(id, 10 * MIN)
    let c = await get(id)
    expect(deriveClock(c, await now())).toMatchObject({ index: 0, waiting: true, remainingMs: 0 })
    c = await ok(id, 'next')
    expect([c.seg_index, c.seg_elapsed_ms]).toEqual([1, 0])
  })

  it('레벨이 없는 스트럭쳐로는 시작할 수 없다', async () => {
    const sid = await s.user.rpc<string>('save_structure', { p_id: null, p: { name: '빈 것', levels: [] } })
    const id = await fresh({ structure_id: sid })
    expect(await cmd(s.user, id, 'start')).toMatchObject({ ok: false, error: 'empty_structure' })
  })

  it('되돌리기: 방금 조작을 없던 일로 한다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 8 * MIN)
    await ok(id, 'next') // 실수로 다음 레벨
    let c = await ok(id, 'undo')
    expect(c.seg_index).toBe(0)
    expect(c.status).toBe('running')
    near(deriveClock(c, await now()).remainingMs, 12 * MIN)

    // 연속으로 되돌리면 그 이전 조작으로 거슬러 올라간다
    await ok(id, 'pause')
    await ok(id, 'finish')
    c = await ok(id, 'undo')
    expect(c.status).toBe('paused')
    c = await ok(id, 'undo')
    expect(c.status).toBe('running')
    c = await ok(id, 'undo')
    expect(c.status).toBe('scheduled') // 시작까지 되돌림
    expect(await cmd(s.user, id, 'undo')).toMatchObject({ ok: false, error: 'nothing_to_undo' })
  })

  it('오래전 조작을 되돌리면 시계가 뛰지 않도록 그때 위치에서 일시정지로 놓는다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 16 * MIN)   // 16분 전에 시작해서
    await sql(`update public.tournament_clocks set started_at = started_at - interval '16 minutes' where id = $1`, [id])
    await ok(id, 'pause')
    // 6분째에 일시정지했고, 그 뒤 10분이 지난 지금 되돌린다
    await sql(`update public.clock_events set created_at = created_at - interval '10 minutes' where clock_id = $1 and kind = 'pause'`, [id])
    const c = await ok(id, 'undo')
    expect(c.status).toBe('paused')
    expect(c.seg_index).toBe(0)
    near(c.seg_elapsed_ms, 6 * MIN)   // 16분째로 뛰지 않고, 되돌린 조작이 일어난 6분째 위치
    expect(c.break_total_ms).toBe(0)

    // 종료를 다음 날 되돌려도 끝까지 자동 진행되지 않는다
    const id2 = await fresh()
    await ok(id2, 'start')
    await rewind(id2, 3 * MIN)
    await sql(`update public.tournament_clocks set started_at = started_at - interval '2 days' where id = $1`, [id2])
    await ok(id2, 'finish')
    await sql(`update public.clock_events set created_at = created_at - interval '1 day' where clock_id = $1 and kind = 'finish'`, [id2])
    await sql(`update public.clock_events set before = jsonb_set(before, '{anchor_ms}', to_jsonb((before->>'anchor_ms')::bigint - 86400000)) where clock_id = $1 and kind = 'finish'`, [id2])
    const c2 = await ok(id2, 'undo')
    expect(c2.status).toBe('paused')
    expect(c2.seg_index).toBe(0)
    near(c2.seg_elapsed_ms, 3 * MIN)
  })

  it('기록의 한 시점으로 복구하면 그 위치에서 일시정지 상태가 된다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await ok(id, 'goto', { index: 3 })
    await rewind(id, 4 * MIN)
    await ok(id, 'pause')
    const [{ id: eventId }] = await s.user.q<{ id: number }>(
      `select id from public.clock_events where clock_id = $1 and kind = 'pause' order by id desc limit 1`, [id])
    await ok(id, 'reset')
    const c = await ok(id, 'restore', { event_id: eventId })
    expect(c.status).toBe('paused')
    expect(c.seg_index).toBe(3)
    near(c.seg_elapsed_ms, 4 * MIN)
    expect(await cmd(s.user, id, 'restore', { event_id: 999999999 })).toMatchObject({ ok: false, error: 'not_found' })
    expect(await cmd(s.user, id, 'restore', { event_id: 1.5 })).toMatchObject({ ok: false, error: 'invalid_args' })
    expect(await cmd(s.user, id, 'restore', { event_id: 1e30 })).toMatchObject({ ok: false, error: 'invalid_args' })
  })

  it('모든 조작이 전후 상태와 함께 기록된다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await ok(id, 'pause')
    await ok(id, 'resume')
    await ok(id, 'goto', { index: 2 })
    await ok(id, 'finish')
    const events = await s.user.q<{ kind: string; before: any; after: any; actor_id: string; detail: any }>(
      `select kind, before, after, actor_id, detail from public.clock_events where clock_id = $1 order by id`, [id])
    expect(events.map((e) => e.kind)).toEqual(['create', 'start', 'pause', 'resume', 'goto', 'finish'])
    expect(events[1].before.status).toBe('scheduled')
    expect(events[1].after.status).toBe('running')
    expect(events[4].detail.to).toBe(2)
    expect(events[5].after.status).toBe('finished')
    expect(events.slice(1).every((e) => e.actor_id === s.userId)).toBe(true)
  })

  it('진행 중에 스트럭쳐를 바꿔도 현재 위치는 유지된다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await ok(id, 'goto', { index: 2 })
    await rewind(id, 3 * MIN)
    const before = await get(id)
    const timeline = before.timeline.map((seg: any) => ({ ...seg, d: seg.d + 300 }))
    let c = await ok(id, 'set_timeline', { timeline, after_last: 'finish' })
    expect(c.seg_index).toBe(2)
    expect(c.timeline[2].d).toBe(1500)
    expect(c.after_last).toBe('finish')
    expect(c.meta_rev).toBe(before.meta_rev + 1)
    near(deriveClock(c, await now()).remainingMs, 22 * MIN)

    // 매장의 다른 스트럭쳐를 통째로 적용
    const [{ id: turbo }] = await s.user.q<{ id: string }>(`select id from public.structures where name = '터보 10분'`)
    c = await ok(id, 'set_timeline', { structure_id: turbo })
    expect(c.structure_name).toBe('터보 10분')
    expect(c.timeline[0].d).toBe(600)
    // 되돌리면 스트럭쳐도 돌아온다
    c = await ok(id, 'undo')
    expect(c.timeline[2].d).toBe(1500)
    expect(await cmd(s.user, id, 'set_timeline', { timeline: [{ k: 'L', d: 1 }] })).toMatchObject({ ok: false, error: 'invalid_args' })
  })

  it('지금 레벨을 짧게 바꿔도 여러 레벨을 건너뛰지 않는다', async () => {
    const id = await fresh()
    await ok(id, 'start')
    await rewind(id, 15 * MIN) // 20분 레벨의 15분째
    const [{ id: turbo }] = await s.user.q<{ id: string }>(`select id from public.structures where name = '터보 10분'`)
    const c = await ok(id, 'set_timeline', { structure_id: turbo })
    // 10분 레벨이 되어 이미 지난 시간(15분)이 더 길다 → 1레벨의 끝에 맞춘다
    expect(c.seg_index).toBe(0)
    expect(c.seg_elapsed_ms).toBe(10 * MIN)
    const v = deriveClock(c, await now())
    expect(v.index).toBe(1) // 다음 레벨의 처음부터 (3레벨 5분째로 뛰지 않는다)
    near(v.remainingMs, 10 * MIN)

    const id2 = await fresh()
    await ok(id2, 'start')
    await rewind(id2, 15 * MIN)
    await ok(id2, 'pause')
    const p = await ok(id2, 'set_timeline', { structure_id: turbo })
    expect([p.seg_index, p.seg_elapsed_ms]).toEqual([0, 10 * MIN])
  })

  it('스트럭쳐 원본을 고쳐도 이미 만든 클락은 바뀌지 않는다', async () => {
    const [{ id: base }] = await s.user.q<{ id: string }>(`select id from public.structures where is_default`)
    const sid = await s.user.rpc<string>('duplicate_structure', { p_id: base, p_name: '고칠 스트럭쳐' })
    const id = await fresh({ structure_id: sid })
    const before = await get(id)
    await s.user.q(`update public.structure_levels set small_blind = 777, duration_sec = 77 where structure_id = $1`, [sid])
    const after = await get(id)
    expect(after.timeline).toEqual(before.timeline)
    const next = await get(await fresh({ structure_id: sid }))
    expect(next.timeline[0]).toMatchObject({ sb: 777, d: 77 })
  })

  it('예약 자동 시작: 시작 시각이 지나면 누구도 누르지 않아도 진행 중으로 계산된다', async () => {
    const t = await now()
    const id = await fresh({ start_at: new Date(t + 60 * MIN).toISOString(), auto_start: true })
    let c = await get(id)
    expect(c.status).toBe('scheduled')
    expect(deriveClock(c, t).startsInMs).toBe(60 * MIN)
    // 90분 뒤의 화면: 30분째 진행 중 (L2 10분째)
    const view = deriveClock(c, t + 90 * MIN)
    expect(view).toMatchObject({ status: 'running', index: 1 })
    expect(view.remainingMs).toBe(10 * MIN)

    // 시작 시각을 과거로 옮겨 자동 시작이 이미 일어난 상황을 만든다 (armed_at 은 그보다 앞)
    await sql(`update public.tournament_clocks set armed_at = now() - interval '3 hours' where id = $1`, [id])
    await sql(`alter table public.tournaments disable trigger changed`)
    await sql(`update public.tournaments set start_at = now() - interval '25 minutes' where id = (select tournament_id from public.tournament_clocks where id = $1)`, [id])
    await sql(`alter table public.tournaments enable trigger changed`)
    c = await get(id)
    expect(resolveClock(c, await now())).toMatchObject({ status: 'running', index: 1 })
    // 그 상태에서 일시정지하면 자동 시작된 위치가 저장된다
    c = await ok(id, 'pause')
    expect(c.status).toBe('paused')
    expect(c.seg_index).toBe(1)
    near(c.seg_elapsed_ms, 5 * MIN)
    near(c.started_ms!, (await now()) - 25 * MIN)

    // 초기화하면 지난 시작 시각으로 다시 자동 시작하지 않는다
    c = await ok(id, 'reset')
    expect(resolveClock(c, await now()).status).toBe('scheduled')
  })

  it('자동 시작으로 진행 중인 게임의 시작 시각·자동 시작을 고쳐도 진행분이 사라지지 않는다', async () => {
    const t = await now()
    const { clock_id: id, tournament_id } = await makeTournament(s, { start_at: new Date(t + 60 * MIN).toISOString(), auto_start: true })
    // 25분 전에 자동 시작된 상황을 만든다 (저장 상태는 여전히 '예정')
    await sql(`update public.tournament_clocks set armed_at = now() - interval '3 hours' where id = $1`, [id])
    await sql(`alter table public.tournaments disable trigger changed`)
    await sql(`update public.tournaments set start_at = now() - interval '25 minutes' where id = $1`, [tournament_id])
    await sql(`alter table public.tournaments enable trigger changed`)
    expect((await get(id)).status).toBe('scheduled')
    expect(resolveClock(await get(id), await now())).toMatchObject({ status: 'running', index: 1 })

    // 운영자가 평소대로 토너먼트를 편집해 자동 시작을 끈다
    await s.user.q(`update public.tournaments set auto_start = false where id = $1`, [tournament_id])
    let c = await get(id)
    expect(c.status).toBe('running')
    const r = resolveClock(c, await now())
    expect(r).toMatchObject({ status: 'running', index: 1 })
    near(r.elapsedMs, 5 * MIN)
    near(c.started_ms!, (await now()) - 25 * MIN)
    const events = await s.user.q<{ kind: string }>(`select kind from public.clock_events where clock_id = $1 order by id`, [id])
    expect(events.map((e) => e.kind)).toEqual(['create', 'auto_start'])

    // 시작 시각을 다시 고쳐도 이미 진행 중이므로 그대로다
    await s.user.q(`update public.tournaments set start_at = now() + interval '2 hours' where id = $1`, [tournament_id])
    c = await get(id)
    expect(resolveClock(c, await now())).toMatchObject({ status: 'running', index: 1 })
  })

  it('자동 시작된 게임의 첫 조작을 되돌려도 예정으로 돌아가지 않는다', async () => {
    const autoStarted = async (minutesAgo: number) => {
      const t = await now()
      const made = await makeTournament(s, { start_at: new Date(t + 60 * MIN).toISOString(), auto_start: true })
      await sql(`update public.tournament_clocks set armed_at = now() - interval '3 days' where id = $1`, [made.clock_id])
      await sql(`alter table public.tournaments disable trigger changed`)
      await sql(`update public.tournaments set start_at = now() - $2 * interval '1 minute' where id = $1`, [made.tournament_id, minutesAgo])
      await sql(`alter table public.tournaments enable trigger changed`)
      return made
    }

    // (1) 자동 시작 → 일시정지 → 자동 시작을 끔 → 바로 되돌리기: 진행분이 그대로다
    const a = await autoStarted(25)
    await ok(a.clock_id, 'pause')
    await s.user.q(`update public.tournaments set auto_start = false where id = $1`, [a.tournament_id])
    const c1 = await ok(a.clock_id, 'undo')
    expect(c1.status).toBe('running')
    const r1 = resolveClock(c1, await now())
    expect(r1).toMatchObject({ status: 'running', index: 1 })
    near(r1.elapsedMs, 5 * MIN)

    // (2) 자동 시작 → 3분째에 종료 → 다음 날 되돌리기: 끝까지 흘러가지 않고 그때 위치에서 일시정지
    const b = await autoStarted(24 * 60 + 3)
    await ok(b.clock_id, 'finish')
    await sql(`update public.clock_events set created_at = created_at - interval '1 day' where clock_id = $1 and kind = 'finish'`, [b.clock_id])
    const c2 = await ok(b.clock_id, 'undo')
    expect(c2.status).toBe('paused')
    expect(c2.seg_index).toBe(0)
    near(c2.seg_elapsed_ms, 3 * MIN)
    near(c2.started_ms!, (await now()) - (24 * 60 + 3) * MIN)

    // (4) 시작 전에 한 조작(스트럭쳐 교체)은 자동 시작 뒤에는 되돌릴 수 없다: 되돌리면 진행 중인 게임이 예정으로 돌아간다
    const [{ id: turbo }] = await s.user.q<{ id: string }>(`select id from public.structures where name = '터보 10분'`)
    const before = async () => {
      const t = await now()
      const made = await makeTournament(s, { start_at: new Date(t + 60 * MIN).toISOString(), auto_start: true })
      await ok(made.clock_id, 'set_timeline', { structure_id: turbo })
      await sql(`update public.clock_events set created_at = now() - interval '1 hour' where clock_id = $1`, [made.clock_id])
      await sql(`update public.tournament_clocks set armed_at = now() - interval '3 days' where id = $1`, [made.clock_id])
      await sql(`alter table public.tournaments disable trigger changed`)
      await sql(`update public.tournaments set start_at = now() - interval '25 minutes' where id = $1`, [made.tournament_id])
      await sql(`alter table public.tournaments enable trigger changed`)
      return made
    }
    const e = await before()
    await s.user.q(`update public.tournaments set auto_start = false where id = $1`, [e.tournament_id])
    expect(await cmd(s.user, e.clock_id, 'undo')).toMatchObject({ ok: false, error: 'nothing_to_undo' })
    const kept = await get(e.clock_id)
    expect(kept.structure_name).toBe('터보 10분')
    expect(resolveClock(kept, await now())).toMatchObject({ status: 'running', index: 2 })   // 10분 레벨의 25분째

    // 자동 시작 → 일시정지 → 되돌리기 → 되돌리기: 두 번째는 시작 전 조작이라 거절
    const f = await before()
    await ok(f.clock_id, 'pause')
    expect((await ok(f.clock_id, 'undo')).status).toBe('running')
    expect(await cmd(s.user, f.clock_id, 'undo')).toMatchObject({ ok: false, error: 'nothing_to_undo' })
    expect(resolveClock(await get(f.clock_id), await now())).toMatchObject({ status: 'running', index: 2 })

    // (3) 일정 수정으로 확정된 자동 시작은 되돌리기 대상이 아니다
    const d = await autoStarted(25)
    await s.user.q(`update public.tournaments set auto_start = false where id = $1`, [d.tournament_id])
    expect((await get(d.clock_id)).status).toBe('running')
    expect(await cmd(s.user, d.clock_id, 'undo')).toMatchObject({ ok: false, error: 'nothing_to_undo' })
    expect(resolveClock(await get(d.clock_id), await now())).toMatchObject({ status: 'running', index: 1 })
  })

  it('마지막 레벨이 끝나 스스로 종료된 게임은 종료 조작으로 그 시각에 확정된다', async () => {
    const sid = await s.user.rpc<string>('save_structure', {
      p_id: null,
      p: { name: '짧은 것', after_last: 'finish', levels: [{ kind: 'level', small_blind: 1, big_blind: 2, duration_sec: 60 }] },
    })
    const id = await fresh({ structure_id: sid })
    await ok(id, 'start')
    await rewind(id, 61 * MIN) // 1분짜리가 한 시간 전에 끝났다
    expect(resolveClock(await get(id), await now()).status).toBe('finished')
    const c = await ok(id, 'finish')
    expect(c.status).toBe('finished')
    near(c.finished_ms!, (await now()) - 60 * MIN)
    expect(await cmd(s.user, id, 'finish')).toMatchObject({ ok: false, error: 'invalid_state' })
  })

  it('라벨·숨김·디자인을 직접 고쳐도 화면이 다시 읽도록 표시 번호가 오른다', async () => {
    const id = await fresh()
    const before = await get(id)
    await s.user.q(`update public.tournament_clocks set label = 'TABLE A' where id = $1`, [id])
    let c = await get(id)
    expect([c.label, c.meta_rev, c.version]).toEqual(['TABLE A', before.meta_rev + 1, before.version])
    await s.user.q(`update public.tournament_clocks set is_hidden = true where id = $1`, [id])
    c = await get(id)
    expect(c.meta_rev).toBe(before.meta_rev + 2)
    // 같은 값으로 고치면 오르지 않는다
    await s.user.q(`update public.tournament_clocks set label = 'TABLE A' where id = $1`, [id])
    expect((await get(id)).meta_rev).toBe(before.meta_rev + 2)
  })

  it('TV 링크의 열쇠를 다시 만들면 예전 링크는 열리지 않는다', async () => {
    const { clock_id: id } = await makeTournament(s, { is_public: false })
    const old = (await get(id)).display_key as string
    const view = (key: string) => guest().rpc<unknown[]>('public_clocks', { p_ids: [id], p_keys: { [id]: key } })
    expect((await view(old)).length).toBe(1)
    const fresh2 = await s.user.rpc<string>('rotate_display_key', { p_clock_id: id })
    expect(fresh2).not.toBe(old)
    expect(await view(old)).toEqual([])
    expect((await view(fresh2)).length).toBe(1)
    await expect(s.user.rpc('rotate_display_key', { p_clock_id: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/clock not found/)
  })

  it('시작 시각을 고치면 그 시점부터 다시 예약된다 (지난 시각이면 자동 시작 안 함)', async () => {
    const t = await now()
    const { clock_id: id, tournament_id } = await makeTournament(s, { start_at: new Date(t - 30 * MIN).toISOString(), auto_start: true })
    expect(resolveClock(await get(id), await now()).status).toBe('scheduled')
    const before = await get(id)
    await s.user.q(`update public.tournaments set start_at = $2 where id = $1`, [tournament_id, new Date(t + 10 * MIN).toISOString()])
    const c = await get(id)
    expect(c.meta_rev).toBe(before.meta_rev + 1)
    expect(c.armed_ms).toBeGreaterThanOrEqual(before.armed_ms)
    expect(resolveClock(c, t + 11 * MIN).status).toBe('running')
  })

  it('토너먼트 정보를 고치면 공개 화면이 다시 읽도록 표시 번호가 오른다', async () => {
    const { clock_id: id, tournament_id } = await makeTournament(s)
    const before = await get(id)
    await s.user.q(`update public.tournaments set name = '새 이름' where id = $1`, [tournament_id])
    const after = await get(id)
    expect(after.name).toBe('새 이름')
    expect(after.meta_rev).toBe(before.meta_rev + 1)
    expect(after.version).toBe(before.version)
    const [state] = await guest().rpc<{ meta_rev: number }[]>('public_clock_states', { p_ids: [id] })
    expect(state.meta_rev).toBe(after.meta_rev)
  })
})

describe('멀티 클락', () => {
  let s: TestStore
  beforeAll(async () => {
    s = await makeStore('multi')
  })

  it('같은 게임에 클락을 여러 개 두고 따로 조작한다', async () => {
    const { tournament_id, clock_id: a } = await makeTournament(s, { name: 'MAIN EVENT', clock_label: 'TABLE A' })
    const b = await s.user.rpc<string>('add_clock', { p_tournament_id: tournament_id, p_label: 'TABLE B' })
    const c = await s.user.rpc<string>('add_clock', { p_tournament_id: tournament_id, p_label: 'TABLE C' })
    await cmd(s.user, a, 'start')
    await cmd(s.user, b, 'start')
    await cmd(s.user, b, 'goto', { index: 5 })
    const list = (await s.user.rpc<any[]>('store_clocks')).filter((x) => x.tournament_id === tournament_id)
    expect(list.map((x) => [x.label, x.status, x.seg_index])).toEqual([
      ['TABLE A', 'running', 0], ['TABLE B', 'running', 5], ['TABLE C', 'scheduled', 0],
    ])
    expect(c).not.toBe(b)
  })

  it('서로 다른 게임 3개를 동시에 운영한다', async () => {
    const ids = []
    for (const [name, structure] of [['MAIN EVENT', '기본 20분'], ['TURBO EVENT', '터보 10분'], ['DEEP STACK', '딥스택 30분']]) {
      const [{ id: sid }] = await s.user.q<{ id: string }>(`select id from public.structures where name = $1`, [structure])
      const { clock_id } = await makeTournament(s, { name, structure_id: sid })
      await cmd(s.user, clock_id, 'start')
      ids.push(clock_id)
    }
    await rewind(ids[0], 25 * 60_000)
    await rewind(ids[1], 25 * 60_000)
    await rewind(ids[2], 25 * 60_000)
    const now = await s.user.rpc<number>('server_now')
    const clocks = await guest().rpc<Clock[]>('public_clocks', { p_ids: ids })
    const byName = Object.fromEntries(clocks.map((c) => [c.name, deriveClock(c, now)]))
    expect(byName['MAIN EVENT'].level).toMatchObject({ n: 2 })   // 20분 레벨: 2레벨 5분째
    expect(byName['TURBO EVENT'].level).toMatchObject({ n: 3 })  // 10분 레벨: 3레벨 5분째
    expect(byName['DEEP STACK'].level).toMatchObject({ n: 1 })   // 30분 레벨: 1레벨 25분째
  })

  it('묶음 조작은 묶인 클락 전부에 한 번에 적용된다', async () => {
    const { tournament_id, clock_id: a } = await makeTournament(s, { name: 'GROUP', clock_label: 'A' })
    const b = await s.user.rpc<string>('add_clock', { p_tournament_id: tournament_id, p_label: 'B' })
    const solo = await s.user.rpc<string>('add_clock', { p_tournament_id: tournament_id, p_label: 'SOLO' })
    const [{ id: group }] = await s.user.q<{ id: string }>(
      `insert into public.clock_groups (store_id, name) values ($1, 'AB') returning id`, [s.storeId])
    await s.user.q(`update public.tournament_clocks set group_id = $1 where id = any($2)`, [group, [a, b]])

    let r = await s.user.rpc<{ ok: boolean; results: { id: string; ok: boolean }[] }>('group_command', { p_group_id: group, p_cmd: 'start' })
    expect(r.ok).toBe(true)
    expect(r.results.map((x) => x.ok)).toEqual([true, true])
    r = await s.user.rpc('group_command', { p_group_id: group, p_cmd: 'next' })
    r = await s.user.rpc('group_command', { p_group_id: group, p_cmd: 'pause' })
    const rows = await sql<{ id: string; status: string; seg_index: number }>(
      `select id, status, seg_index from public.tournament_clocks where id = any($1)`, [[a, b, solo]])
    const of = (id: string) => rows.find((x) => x.id === id)!
    expect([of(a).status, of(a).seg_index]).toEqual(['paused', 1])
    expect([of(b).status, of(b).seg_index]).toEqual(['paused', 1])
    expect(of(solo).status).toBe('scheduled')
    // 같은 시각에 멈췄으므로 남은 시간도 같다
    const [x, y] = await sql<{ seg_elapsed_ms: number }>(`select seg_elapsed_ms from public.tournament_clocks where id = any($1)`, [[a, b]])
    expect(Math.abs(x.seg_elapsed_ms - y.seg_elapsed_ms)).toBeLessThan(50)
    expect(await s.user.rpc('group_command', { p_group_id: group, p_cmd: 'reset' })).toMatchObject({ ok: false, error: 'invalid_args' })
  })

  it('토너먼트 복제: 설정과 클락 구성은 같고 상태는 처음부터', async () => {
    const { tournament_id, clock_id } = await makeTournament(s, { name: 'DAILY', clock_label: 'A', entries: 40, starting_chips: 30000 })
    await s.user.rpc('add_clock', { p_tournament_id: tournament_id, p_label: 'B' })
    await cmd(s.user, clock_id, 'start')
    const copy = await s.user.rpc<{ tournament_id: string }>('duplicate_tournament', {
      p_id: tournament_id, p_name: 'DAILY 내일', p_event_date: '2027-02-01', p_start_at: null,
    })
    const [t] = await s.user.q(`select name, entries, starting_chips, event_date::text from public.tournaments where id = $1`, [copy.tournament_id])
    // 엔트리는 게임마다 새로 센다 (진행 숫자는 복제하지 않는다)
    expect(t).toEqual({ name: 'DAILY 내일', entries: null, starting_chips: 30000, event_date: '2027-02-01' })
    const clocks = await s.user.q(`select label, status, version from public.tournament_clocks where tournament_id = $1 order by sort_order`, [copy.tournament_id])
    expect(clocks).toEqual([{ label: 'A', status: 'scheduled', version: 1 }, { label: 'B', status: 'scheduled', version: 1 }])
    // 원본은 그대로 진행 중
    expect((await sql(`select status from public.tournament_clocks where id = $1`, [clock_id]))[0].status).toBe('running')
  })

  it('레지 마감 설정: 만들 때 넣고, 고치면 화면이 다시 읽고, 손님 화면에도 전달되고, 복제하면 따라간다', async () => {
    const { tournament_id, clock_id } = await makeTournament(s, { name: 'REG', reg_close_level: 8, reg_close_after_break: true })
    expect(await s.user.rpc<Clock>('store_clock', { p_clock_id: clock_id })).toMatchObject({ reg_close_level: 8, reg_close_after_break: true })
    const [pub] = await guest().rpc<Clock[]>('public_clocks', { p_ids: [clock_id] })
    expect(pub).toMatchObject({ reg_close_level: 8, reg_close_after_break: true })

    const before = await s.user.rpc<Clock>('store_clock', { p_clock_id: clock_id })
    await s.user.q(`update public.tournaments set reg_close_level = 6, reg_close_after_break = false where id = $1`, [tournament_id])
    const after = await s.user.rpc<Clock>('store_clock', { p_clock_id: clock_id })
    expect(after).toMatchObject({ reg_close_level: 6, reg_close_after_break: false, meta_rev: before.meta_rev + 1, version: before.version })

    const copy = await s.user.rpc<{ tournament_id: string }>('duplicate_tournament', { p_id: tournament_id, p_name: 'REG 내일', p_event_date: null, p_start_at: null })
    expect(await s.user.q(`select reg_close_level, reg_close_after_break from public.tournaments where id = $1`, [copy.tournament_id]))
      .toEqual([{ reg_close_level: 6, reg_close_after_break: false }])

    // 정하지 않은 게임은 비어 있고, 범위를 벗어난 값은 받지 않는다
    const plain = await makeTournament(s, { name: 'NO REG' })
    expect(await s.user.rpc<Clock>('store_clock', { p_clock_id: plain.clock_id })).toMatchObject({ reg_close_level: null, reg_close_after_break: false })
    await expect(s.user.q(`update public.tournaments set reg_close_level = 0 where id = $1`, [tournament_id])).rejects.toThrow()
    await expect(s.user.q(`update public.tournaments set reg_close_level = 201 where id = $1`, [tournament_id])).rejects.toThrow()
  })
})

describe('스트럭쳐 저장', () => {
  let s: TestStore
  beforeAll(async () => {
    s = await makeStore('struct')
  })

  const levels = [
    { kind: 'level', small_blind: 100, big_blind: 200, ante: 0, duration_sec: 900 },
    { kind: 'level', small_blind: 200, big_blind: 400, ante: 400, duration_sec: 900, note: '앤티 시작' },
    { kind: 'break', duration_sec: 600, small_blind: 999 },
    { kind: 'level', small_blind: 300, big_blind: 600, ante: 600, duration_sec: 900, is_enabled: false },
    { kind: 'level', small_blind: 400, big_blind: 800, ante: 800, duration_sec: 900 },
  ]

  it('새 매장에는 기본 스트럭쳐 3종이 있다', async () => {
    const rows = await s.user.q(`select name, is_default from public.structures order by created_at, name`)
    expect(rows.map((r) => r.name).sort()).toEqual(['기본 20분', '딥스택 30분', '터보 10분'])
    expect(rows.filter((r) => r.is_default).map((r) => r.name)).toEqual(['기본 20분'])
  })

  it('저장 → 불러오기 → 고쳐서 다시 저장', async () => {
    const id = await s.user.rpc<string>('save_structure', { p_id: null, p: { name: '주말 메인', description: '설명', after_last: 'repeat', levels } })
    let rows = await s.user.q(`select position, kind, small_blind, big_blind, ante, duration_sec, note, is_enabled from public.structure_levels where structure_id = $1 order by position`, [id])
    expect(rows.length).toBe(5)
    expect(rows[1]).toMatchObject({ position: 1, kind: 'level', small_blind: 200, ante: 400, note: '앤티 시작' })
    expect(rows[2]).toMatchObject({ kind: 'break', small_blind: 0, duration_sec: 600 }) // 브레이크에는 블라인드가 없다
    expect(rows[3].is_enabled).toBe(false)

    const same = await s.user.rpc<string>('save_structure', { p_id: id, p: { name: '주말 메인 v2', levels: levels.slice(0, 2) } })
    expect(same).toBe(id)
    rows = await s.user.q(`select position from public.structure_levels where structure_id = $1`, [id])
    expect(rows.length).toBe(2)
    expect((await s.user.q(`select name from public.structures where id = $1`, [id]))[0].name).toBe('주말 메인 v2')
  })

  it('꺼 둔 레벨은 클락에 들어가지 않고 번호가 다시 매겨진다', async () => {
    const id = await s.user.rpc<string>('save_structure', { p_id: null, p: { name: '끈 레벨', levels } })
    const { clock_id } = await makeTournament(s, { structure_id: id })
    const c = await s.user.rpc<Clock>('store_clock', { p_clock_id: clock_id })
    expect(c.timeline.map((x: any) => `${x.k}${x.n}:${x.k === 'L' ? x.sb : ''}`)).toEqual(['L1:100', 'L2:200', 'B1:', 'L3:400'])
  })

  it('기본 스트럭쳐는 매장에 하나뿐이다', async () => {
    const id = await s.user.rpc<string>('save_structure', { p_id: null, p: { name: '새 기본', is_default: true, levels } })
    const rows = await s.user.q<{ id: string }>(`select id from public.structures where is_default`)
    expect(rows.map((r) => r.id)).toEqual([id])
    // 스트럭쳐를 고르지 않은 새 토너먼트는 기본 스트럭쳐를 쓴다
    const { clock_id } = await makeTournament(s)
    expect((await s.user.rpc<Clock>('store_clock', { p_clock_id: clock_id })).structure_name).toBe('새 기본')
  })

  it('복사본은 독립적이다', async () => {
    const id = await s.user.rpc<string>('save_structure', { p_id: null, p: { name: '원본', levels } })
    const copy = await s.user.rpc<string>('duplicate_structure', { p_id: id, p_name: '원본 (복사)' })
    await s.user.rpc('save_structure', { p_id: copy, p: { name: '원본 (복사)', levels: levels.slice(0, 1) } })
    const [{ n }] = await s.user.q<{ n: number }>(`select count(*)::int as n from public.structure_levels where structure_id = $1`, [id])
    expect(n).toBe(5)
  })

  it('잘못된 값은 저장되지 않는다', async () => {
    const bad = (lv: Record<string, unknown>[]) => s.user.rpc('save_structure', { p_id: null, p: { name: 'bad', levels: lv } })
    await expect(bad([{ kind: 'level', duration_sec: 5 }])).rejects.toThrow()
    await expect(bad([{ kind: 'level', small_blind: -1, duration_sec: 60 }])).rejects.toThrow()
    await expect(bad([{ kind: 'level' }])).rejects.toThrow()
    await expect(s.user.rpc('save_structure', { p_id: null, p: { name: '', levels: [] } })).rejects.toThrow()
    expect((await s.user.q(`select 1 from public.structures where name = 'bad'`)).length).toBe(0)
  })
})
