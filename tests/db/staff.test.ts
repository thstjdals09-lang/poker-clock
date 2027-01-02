// 직원 계정: 우리 매장 클락의 진행 조작과 집계만 할 수 있고, 설정·계정·다른 매장에는 닿지 못한다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, cmd, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
let staff: Actor
let staffId = ''
let aClock = ''
let aTournament = ''
let bClock = ''
let bTournament = ''
afterAll(closeDb)
beforeAll(async () => {
  a = await makeStore('staff-a')
  b = await makeStore('staff-b')
  staffId = await makeUser('store_staff', a.storeId)
  staff = as(staffId)
  ;({ clock_id: aClock, tournament_id: aTournament } = await makeTournament(a))
  ;({ clock_id: bClock, tournament_id: bTournament } = await makeTournament(b))
})

const canJoin = async (who: Actor, topic: string) => {
  const rows = await who.q<{ n: number }>(
    `select count(*)::int as n from (select set_config('realtime.topic', $1, true)) cfg, realtime.messages m where m.topic = $1`, [topic])
  return rows[0].n > 0
}

describe('직원이 할 수 있는 것', () => {
  it('우리 매장 클락을 보고 진행 조작을 한다. 누가 했는지 기록에 남는다', async () => {
    const list = await staff.rpc<{ id: string }[]>('store_clocks')
    expect(list.map((c) => c.id)).toEqual([aClock])
    expect((await staff.rpc<{ id: string }>('store_clock', { p_clock_id: aClock })).id).toBe(aClock)
    expect(Array.isArray(await staff.rpc('store_pulse'))).toBe(true)

    for (const command of ['start', 'pause', 'resume', 'next', 'prev', 'reset_level']) {
      expect((await cmd(staff, aClock, command)).ok, command).toBe(true)
    }
    expect((await cmd(staff, aClock, 'adjust', { delta_ms: 60000 })).ok).toBe(true)
    expect((await cmd(staff, aClock, 'break_start', { duration_sec: 300 })).ok).toBe(true)
    expect((await cmd(staff, aClock, 'break_end')).ok).toBe(true)
    expect((await cmd(staff, aClock, 'undo')).ok).toBe(true)
    expect((await cmd(staff, aClock, 'finish')).ok).toBe(true)
    expect((await cmd(staff, aClock, 'reopen')).ok).toBe(true)

    const events = await staff.q<{ actor_id: string }>(`select actor_id from public.clock_events where clock_id = $1 and kind <> 'create'`, [aClock])
    expect(events.length).toBeGreaterThan(5)
    expect(new Set(events.map((e) => e.actor_id))).toEqual(new Set([staffId]))
  })

  it('직원이 표시 이름을 바꿔도 운영 기록에는 아이디가 함께 남는다', async () => {
    const [{ login_id }] = await sql<{ login_id: string }>(`select login_id from public.users where id = $1`, [staffId])
    const [{ login_id: owner }] = await sql<{ login_id: string }>(`select login_id from public.users where id = $1`, [a.userId])
    await staff.rpc('update_my_profile', { p_display_name: owner })   // 운영자의 아이디를 이름으로 쓴다
    expect((await cmd(staff, aClock, 'resume')).ok).toBe(true)   // 앞 시험이 '다시 열기'로 끝나 일시정지 상태다
    const [last] = await sql<{ actor_name: string }>(`select actor_name from public.clock_events where clock_id = $1 order by id desc limit 1`, [aClock])
    expect(last.actor_name).toBe(`${owner} (${login_id})`)
    await staff.rpc('update_my_profile', { p_display_name: '' })
    expect((await cmd(staff, aClock, 'pause')).ok).toBe(true)
    const [plain] = await sql<{ actor_name: string }>(`select actor_name from public.clock_events where clock_id = $1 order by id desc limit 1`, [aClock])
    expect(plain.actor_name).toBe(login_id)
  })

  it('엔트리·탈락을 집계한다', async () => {
    const res = await staff.rpc<{ ok: boolean }>('tournament_count', { p_tournament_id: aTournament, p_field: 'entries', p_delta: 1 })
    expect(res.ok).toBe(true)
    expect((await sql<{ entries: number }>(`select entries from public.tournaments where id = $1`, [aTournament]))[0].entries).toBe(1)
  })

  it('묶음 조작과 묶음·배치 읽기, 운영 채널 구독', async () => {
    const [{ id: group }] = await a.user.q<{ id: string }>(`insert into public.clock_groups (store_id, name) values ($1, '1층') returning id`, [a.storeId])
    await a.user.q(`update public.tournament_clocks set group_id = $1 where id = $2`, [group, aClock])
    await a.user.q(`insert into public.multi_layouts (store_id, name, config) values ($1, '기본', '{}')`, [a.storeId])
    expect((await staff.q(`select name from public.clock_groups`)).map((r) => r.name)).toEqual(['1층'])
    expect((await staff.q(`select name from public.multi_layouts`)).map((r) => r.name)).toEqual(['기본'])
    const res = await staff.rpc<{ ok: boolean; results: { ok: boolean }[] }>('group_command', { p_group_id: group, p_cmd: 'pause' })
    expect(res.ok).toBe(true)

    await sql(`insert into realtime.messages (topic, event, payload, private) values ($1, 'x', '{}', true), ($2, 'x', '{}', true)`, [`ops:${a.storeId}`, `ops:${b.storeId}`])
    expect(await canJoin(staff, `ops:${a.storeId}`)).toBe(true)
    expect(await canJoin(staff, `ops:${b.storeId}`)).toBe(false)
  })

  it('내 정보를 읽고 표시 이름을 바꾼다', async () => {
    await staff.rpc('update_my_profile', { p_display_name: '김직원' })
    const ctx = await staff.rpc<{ active: boolean; user: { role: string; display_name: string }; store: { id: string } }>('my_context')
    expect(ctx).toMatchObject({ active: true, user: { role: 'store_staff', display_name: '김직원' }, store: { id: a.storeId } })
  })
})

describe('직원이 할 수 없는 것', () => {
  it('클락 초기화·스트럭쳐 바꾸기·예전 상태로 되살리기', async () => {
    const before = (await sql<{ version: number }>(`select version from public.tournament_clocks where id = $1`, [aClock]))[0].version
    const [{ id: structure }] = await sql<{ id: string }>(`select id from public.structures where store_id = $1 limit 1`, [a.storeId])
    const [{ id: event }] = await sql<{ id: number }>(`select id from public.clock_events where clock_id = $1 order by id limit 1`, [aClock])
    expect(await cmd(staff, aClock, 'reset')).toEqual({ ok: false, error: 'forbidden' })
    expect(await cmd(staff, aClock, 'set_timeline', { structure_id: structure })).toEqual({ ok: false, error: 'forbidden' })
    expect(await cmd(staff, aClock, 'restore', { event_id: event })).toEqual({ ok: false, error: 'forbidden' })
    expect(await cmd(staff, aClock, 'anything-else')).toEqual({ ok: false, error: 'forbidden' })
    expect((await sql<{ version: number }>(`select version from public.tournament_clocks where id = $1`, [aClock]))[0].version).toBe(before)
    // 운영자는 그대로 할 수 있다
    expect((await cmd(a.user, aClock, 'reset')).ok).toBe(true)
  })

  it('설정용 함수는 모두 거절된다', async () => {
    const denied = /store operator required/
    await expect(staff.rpc('create_tournament', { p: { name: '직원이 만든 게임' } })).rejects.toThrow(denied)
    await expect(staff.rpc('add_clock', { p_tournament_id: aTournament })).rejects.toThrow(denied)
    await expect(staff.rpc('duplicate_tournament', { p_id: aTournament, p_name: '직원이 복사' })).rejects.toThrow(denied)
    await expect(staff.rpc('rotate_display_key', { p_clock_id: aClock })).rejects.toThrow(denied)
    for (const fn of ['save_structure', 'duplicate_structure', 'import_structure']) {
      await expect(staff.rpc(fn, {}), fn).rejects.toThrow()
    }
    await expect(staff.rpc('my_storage_usage')).rejects.toThrow(denied)
    await expect(staff.rpc('my_usage')).rejects.toThrow(denied)
    await expect(staff.rpc('shared_structures')).rejects.toThrow(denied)
    await expect(staff.rpc('staff_set_active', { p_user_id: staffId, p_active: true })).rejects.toThrow(denied)
    await expect(staff.rpc('admin_stores')).rejects.toThrow(/super admin required/)
  })

  it('운영자가 한 초기화·스트럭쳐 변경·되살리기는 직원이 되돌리기(undo)로 취소할 수 없다', async () => {
    const t = await makeTournament(a)
    const version = async () => (await sql<{ version: number }>(`select version from public.tournament_clocks where id = $1`, [t.clock_id]))[0].version
    const status = async () => (await sql<{ status: string }>(`select status from public.tournament_clocks where id = $1`, [t.clock_id]))[0].status
    const [{ id: structure }] = await sql<{ id: string }>(`select id from public.structures where store_id = $1 limit 1`, [a.storeId])

    // 되돌릴 것이 없을 때는 평소대로
    expect(await cmd(staff, t.clock_id, 'undo')).toMatchObject({ ok: false, error: 'nothing_to_undo' })

    // 직원이 시작 → 운영자가 스트럭쳐를 바꿈 → 직원의 undo 는 거절되고 아무것도 바뀌지 않는다
    expect((await cmd(staff, t.clock_id, 'start')).ok).toBe(true)
    expect((await cmd(a.user, t.clock_id, 'set_timeline', { structure_id: structure })).ok).toBe(true)
    let v = await version()
    expect(await cmd(staff, t.clock_id, 'undo')).toEqual({ ok: false, error: 'forbidden' })
    expect(await version()).toBe(v)

    // 운영자의 초기화도 마찬가지
    expect((await cmd(a.user, t.clock_id, 'reset')).ok).toBe(true)
    v = await version()
    expect(await cmd(staff, t.clock_id, 'undo')).toEqual({ ok: false, error: 'forbidden' })
    expect(await version()).toBe(v)
    expect(await status()).toBe('scheduled')

    // 운영자의 되살리기(restore)도 마찬가지
    const [{ id: event }] = await sql<{ id: number }>(`select id from public.clock_events where clock_id = $1 and kind = 'start' order by id desc limit 1`, [t.clock_id])
    expect((await cmd(a.user, t.clock_id, 'restore', { event_id: event })).ok).toBe(true)
    v = await version()
    expect(await cmd(staff, t.clock_id, 'undo')).toEqual({ ok: false, error: 'forbidden' })
    expect(await version()).toBe(v)

    // 운영자는 그대로 되돌릴 수 있고, 그 뒤에 쌓인 진행 조작은 직원도 되돌린다
    expect((await cmd(a.user, t.clock_id, 'undo')).ok).toBe(true)
    expect((await cmd(staff, t.clock_id, 'start')).ok).toBe(true)
    expect((await cmd(staff, t.clock_id, 'pause')).ok).toBe(true)
    expect((await cmd(staff, t.clock_id, 'undo')).ok).toBe(true)
    expect(await status()).toBe('running')
    // 잘못 누른 시작을 되돌려 시작 전으로 가는 것은 허용한다 (주석에 적어 둔 결정)
    expect((await cmd(staff, t.clock_id, 'undo')).ok).toBe(true)
    expect(await status()).toBe('scheduled')
    // 그 아래에는 운영자의 초기화 기록이 있으므로 더 내려가지 못한다
    expect(await cmd(staff, t.clock_id, 'undo')).toEqual({ ok: false, error: 'forbidden' })
  })

  it('묶음 조작으로도 초기화·되돌리기·스트럭쳐 변경은 할 수 없다', async () => {
    const [{ id: group }] = await sql<{ id: string }>(`select id from public.clock_groups where store_id = $1 limit 1`, [a.storeId])
    for (const command of ['reset', 'undo', 'set_timeline', 'restore']) {
      expect(await staff.rpc('group_command', { p_group_id: group, p_cmd: command }), command).toMatchObject({ ok: false, error: 'invalid_args' })
    }
  })

  it('직원에게 연 함수는 매장 계정 확인(require_member)을 쓰고, 그 밖의 매장 함수는 운영자 확인 그대로다', async () => {
    const rows = await sql<{ proname: string; member: boolean; operator: boolean }>(
      `select p.proname, position('app.require_member()' in pg_get_functiondef(p.oid)) > 0 as member,
              position('app.require_store()' in pg_get_functiondef(p.oid)) > 0 as operator
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f' and position('app.require_member()' in pg_get_functiondef(p.oid)) > 0
       order by 1`)
    // 좌석 배치(…1400_seats.sql)의 함수는 tests/db/seats.test.ts 가, 티켓(…1500_tickets.sql)의 함수는 tests/db/tickets.test.ts 가 따로 본다
    expect(rows.filter((r) => !r.proname.startsWith('seat_') && !r.proname.startsWith('ticket_'))).toEqual(
      ['clock_command', 'group_command', 'repeat_materialize', 'store_clock', 'store_clocks', 'store_pulse', 'tournament_count']
        .map((proname) => ({ proname, member: true, operator: false })))
  })

  it('테이블을 직접 고칠 수 없고, 설정 테이블은 한 줄도 보이지 않는다', async () => {
    for (const table of ['tournaments', 'structures', 'structure_levels', 'designs', 'promos', 'stores', 'tournament_clocks']) {
      expect(await staff.q(`select * from public.${table}`), table).toEqual([])
    }
    // 계정 목록은 자기 줄만
    expect((await staff.q<{ id: string }>(`select id from public.users`)).map((r) => r.id)).toEqual([staffId])

    await staff.q(`update public.tournaments set name = 'hacked' where id = $1`, [aTournament])
    await staff.q(`delete from public.tournaments where id = $1`, [aTournament])
    await staff.q(`update public.tournament_clocks set label = 'hacked' where id = $1`, [aClock])
    await staff.q(`delete from public.tournament_clocks where id = $1`, [aClock])
    await staff.q(`update public.stores set name = 'hacked' where id = $1`, [a.storeId])
    await staff.q(`delete from public.clock_groups`)
    await staff.q(`delete from public.multi_layouts`)
    await expect(staff.q(`insert into public.clock_groups (store_id, name) values ($1, '직원 묶음')`, [a.storeId])).rejects.toThrow(/row-level security/)
    await expect(staff.q(`insert into public.multi_layouts (store_id, name, config) values ($1, '직원 배치', '{}')`, [a.storeId])).rejects.toThrow(/row-level security/)
    await expect(staff.q(`insert into public.tournaments (store_id, name) values ($1, '직원 게임')`, [a.storeId])).rejects.toThrow(/row-level security/)
    await expect(staff.q(`update public.users set role = 'store_operator' where id = $1`, [staffId])).rejects.toThrow(/permission denied/)
    await expect(staff.q(`delete from public.clock_events`)).rejects.toThrow(/permission denied/)
    await expect(staff.q(`insert into public.promos (store_id, title) values ($1, '직원 홍보물')`, [a.storeId])).rejects.toThrow(/row-level security|permission denied/)
    await expect(staff.q(`insert into public.break_videos (title, youtube_id) values ('직원 영상', 'dQw4w9WgXcQ')`)).rejects.toThrow(/row-level security|permission denied/)

    expect((await sql(`select name from public.tournaments where id = $1`, [aTournament]))[0].name).toBe('시험 게임')
    expect((await sql(`select label from public.tournament_clocks where id = $1`, [aClock]))[0].label).not.toBe('hacked')
    expect((await sql(`select name from public.stores where id = $1`, [a.storeId]))[0].name).not.toBe('hacked')
    expect((await sql(`select count(*)::int as n from public.clock_groups where store_id = $1`, [a.storeId]))[0].n).toBe(1)
    expect((await sql(`select count(*)::int as n from public.multi_layouts where store_id = $1`, [a.storeId]))[0].n).toBe(1)
  })

  it('파일을 올리거나 고치거나 지울 수 없다', async () => {
    const [{ ok }] = await staff.q<{ ok: boolean }>(`select app.can_upload('images', $1) as ok`, [`${a.storeId}/logo-x.png`])
    expect(ok).toBe(false)
    const name = `${a.storeId}/logo-staff-test.png`
    await sql(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [name])
    await expect(staff.q(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [`${a.storeId}/logo-by-staff.png`])).rejects.toThrow(/row-level security|permission denied/)
    await staff.q(`update storage.objects set name = $2 where name = $1`, [name, `${a.storeId}/logo-moved.png`]).catch(() => {})
    await staff.q(`delete from storage.objects where name = $1`, [name]).catch(() => {})
    expect((await sql(`select count(*)::int as n from storage.objects where name = $1`, [name]))[0].n).toBe(1)
    await sql(`delete from storage.objects where name = $1`, [name])
  })

  it('다른 매장의 클락·묶음·배치·기록에는 닿지 못한다', async () => {
    // 다른 매장에도 실제로 묶음·배치·운영 기록이 있는 상태에서 확인한다
    await b.user.q(`insert into public.clock_groups (store_id, name) values ($1, 'B 묶음')`, [b.storeId])
    await b.user.q(`insert into public.multi_layouts (store_id, name, config) values ($1, 'B 배치', '{}')`, [b.storeId])
    expect((await cmd(b.user, bClock, 'start')).ok).toBe(true)
    expect((await sql(`select count(*)::int as n from public.clock_events where clock_id = $1`, [bClock]))[0].n).toBeGreaterThan(0)

    expect(await cmd(staff, bClock, 'start')).toMatchObject({ ok: false, error: 'not_found' })
    expect(await cmd(staff, bClock, 'undo')).toMatchObject({ ok: false, error: 'not_found' })
    expect(await staff.rpc('store_clock', { p_clock_id: bClock })).toBeNull()
    await expect(staff.rpc('tournament_count', { p_tournament_id: bTournament, p_field: 'entries', p_delta: 1 })).rejects.toThrow()
    expect(await staff.q(`select * from public.clock_events where clock_id = $1`, [bClock])).toEqual([])
    expect((await staff.q<{ name: string }>(`select name from public.clock_groups`)).map((r) => r.name)).not.toContain('B 묶음')
    expect((await staff.q<{ name: string }>(`select name from public.multi_layouts`)).map((r) => r.name)).not.toContain('B 배치')
    const [{ id: bGroup }] = await sql<{ id: string }>(`select id from public.clock_groups where store_id = $1`, [b.storeId])
    expect(await staff.rpc('group_command', { p_group_id: bGroup, p_cmd: 'pause' })).toMatchObject({ ok: false })
  })

  it('반복 게임은 운영자가 정해 둔 규칙대로 직원 화면에서도 만들어진다. 게임 복제는 여전히 운영자만', async () => {
    const c = await makeStore('staff-repeat')
    const worker = as(await makeUser('store_staff', c.storeId))
    const t = await makeTournament(c)
    await sql(`update public.tournaments set repeat_days = '{0,1,2,3,4,5,6}', event_date = app.today() where id = $1`, [t.tournament_id])
    expect(await worker.rpc('repeat_materialize')).toBe(6)
    expect(await worker.rpc('repeat_materialize')).toBe(0)
    expect((await sql(`select count(*)::int as n from public.tournaments where store_id = $1 and repeat_source_id = $2`, [c.storeId, t.tournament_id]))[0].n).toBe(6)
    await expect(worker.rpc('duplicate_tournament', { p_id: t.tournament_id, p_name: '직원이 복사' })).rejects.toThrow(/store operator required/)
    // 다른 매장의 직원이 불러도 이 매장에는 아무 일도 없다
    expect(await staff.rpc('repeat_materialize')).toBe(0)
    expect((await sql(`select count(*)::int as n from public.tournaments where store_id = $1`, [c.storeId]))[0].n).toBe(7)
  })
})

describe('직원 계정 관리', () => {
  it('운영자는 자기 매장 직원만 켜고 끈다. 꺼진 직원은 바로 막힌다', async () => {
    const other = await makeUser('store_staff', b.storeId)
    await expect(a.user.rpc('staff_set_active', { p_user_id: other, p_active: false })).rejects.toThrow(/staff not found/)
    // 운영자 계정(자기 자신 포함)은 이 함수로 바꿀 수 없다
    await expect(a.user.rpc('staff_set_active', { p_user_id: a.userId, p_active: false })).rejects.toThrow(/staff not found/)
    await expect(guest().rpc('staff_set_active', { p_user_id: staffId, p_active: false })).rejects.toThrow(/permission denied/)

    await a.user.rpc('staff_set_active', { p_user_id: staffId, p_active: false })
    await expect(staff.rpc('store_clocks')).rejects.toThrow(/store account required/)
    await expect(cmd(staff, aClock, 'start')).rejects.toThrow(/store account required/)
    expect(await staff.q(`select * from public.clock_events`)).toEqual([])
    expect(await canJoin(staff, `ops:${a.storeId}`)).toBe(false)
    expect((await staff.rpc<{ active: boolean }>('my_context')).active).toBe(false)
    await a.user.rpc('staff_set_active', { p_user_id: staffId, p_active: true })
    expect((await staff.rpc<unknown[]>('store_clocks')).length).toBeGreaterThan(0)
    // 값을 비워 보내면 끄는 것으로 본다 (실수로 켜지지 않게)
    await a.user.rpc('staff_set_active', { p_user_id: staffId, p_active: null })
    expect((await sql(`select is_active from public.users where id = $1`, [staffId]))[0].is_active).toBe(false)
    await a.user.rpc('staff_set_active', { p_user_id: staffId, p_active: true })
  })

  it('매장이 꺼지면 직원도 막힌다', async () => {
    await sql(`update public.stores set is_active = false where id = $1`, [a.storeId])
    await expect(staff.rpc('store_clocks')).rejects.toThrow(/store account required/)
    await sql(`update public.stores set is_active = true where id = $1`, [a.storeId])
  })

  it('운영자는 자기 매장의 직원 목록을 본다. 다른 매장 직원은 보이지 않는다', async () => {
    const rows = await a.user.q<{ id: string; role: string }>(`select id, role from public.users where role = 'store_staff'`)
    expect(rows).toEqual([{ id: staffId, role: 'store_staff' }])
  })

  it('직원은 매장당 10명까지. 직원에게는 매장이 있어야 한다', async () => {
    const c = await makeStore('staff-c')
    for (let i = 0; i < 10; i++) await makeUser('store_staff', c.storeId)
    await expect(makeUser('store_staff', c.storeId)).rejects.toThrow(/staff limit reached/)
    await expect(makeUser('store_staff', null)).rejects.toThrow(/users_role_store/)
    // 운영자 계정은 이 제한과 무관하다
    const extra = await makeUser('store_operator', c.storeId)
    // 역할이나 매장을 바꿔서 제한을 넘길 수도 없다
    await expect(sql(`update public.users set role = 'store_staff' where id = $1`, [extra])).rejects.toThrow(/staff limit reached/)
    const elsewhere = await makeUser('store_staff', b.storeId)
    await expect(sql(`update public.users set store_id = $2 where id = $1`, [elsewhere, c.storeId])).rejects.toThrow(/staff limit reached/)
    // 이미 있는 직원의 다른 값을 고치는 것은 막지 않는다
    await sql(`update public.users set display_name = '이름 바꿈' where store_id = $1 and role = 'store_staff'`, [c.storeId])
  })

  it('동시에 추가해도 10명을 넘지 않는다', async () => {
    const c = await makeStore('staff-race')
    for (let i = 0; i < 9; i++) await makeUser('store_staff', c.storeId)
    const results = await Promise.allSettled([makeUser('store_staff', c.storeId), makeUser('store_staff', c.storeId), makeUser('store_staff', c.storeId)])
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1)
    expect((await sql(`select count(*)::int as n from public.users where store_id = $1 and role = 'store_staff'`, [c.storeId]))[0].n).toBe(10)
  })

  it('최고 관리자는 직원 계정을 켜고 끌 수 있고, 매장 목록에서 역할을 본다', async () => {
    const admin = as(await makeUser('super_admin', null))
    await admin.rpc('admin_set_user_active', { p_user_id: staffId, p_active: false })
    expect((await sql(`select is_active, suspended_by_admin from public.users where id = $1`, [staffId]))[0]).toEqual({ is_active: false, suspended_by_admin: true })
    // 관리자가 중지한 직원은 운영자가 다시 켤 수 없다 (끄는 요청은 받는다)
    await expect(a.user.rpc('staff_set_active', { p_user_id: staffId, p_active: true })).rejects.toThrow(/suspended by admin/)
    await a.user.rpc('staff_set_active', { p_user_id: staffId, p_active: false })
    expect((await sql(`select is_active from public.users where id = $1`, [staffId]))[0].is_active).toBe(false)
    await admin.rpc('admin_set_user_active', { p_user_id: staffId, p_active: true })
    expect((await sql(`select is_active, suspended_by_admin from public.users where id = $1`, [staffId]))[0]).toEqual({ is_active: true, suspended_by_admin: false })
    // 직원·운영자는 관리자용 함수를 부를 수 없다
    await expect(staff.rpc('admin_set_user_active', { p_user_id: staffId, p_active: true })).rejects.toThrow(/super admin required/)
    await expect(a.user.rpc('admin_set_user_active', { p_user_id: staffId, p_active: false })).rejects.toThrow(/super admin required/)
    const stores = await admin.rpc<{ id: string; accounts: { id: string; role: string }[] }[]>('admin_stores')
    const mine = stores.find((s) => s.id === a.storeId)!
    expect(mine.accounts.map((x) => x.role).sort()).toEqual(['store_operator', 'store_staff'])
  })
})
