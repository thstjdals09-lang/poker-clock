// 매장 격리: A 매장 계정으로 B 매장 데이터를 읽거나 바꾸려는 모든 경로가 막혀야 한다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, cmd, guest, makeStore, makeTournament, makeUser, sql, type TestStore } from './helpers.ts'

afterAll(closeDb)

describe('매장 격리', () => {
  let a: TestStore
  let b: TestStore
  let admin: string
  // B 매장의 자산
  let bTournament: string
  let bClock: string
  let bStructure: string
  let bDesign: string
  let bVideo: string
  let bGroup: string
  let bLayout: string
  let aTournament: string
  let aClock: string

  beforeAll(async () => {
    a = await makeStore('iso-a')
    b = await makeStore('iso-b')
    admin = await makeUser('super_admin', null)
    ;({ tournament_id: bTournament, clock_id: bClock } = await makeTournament(b, { name: 'B 비밀 게임' }))
    ;({ tournament_id: aTournament, clock_id: aClock } = await makeTournament(a, { name: 'A 게임' }))
    ;[{ id: bStructure }] = await b.user.q<{ id: string }>(`select id from public.structures where is_default`)
    ;[{ id: bDesign }] = await b.user.q<{ id: string }>(
      `insert into public.designs (store_id, name, config) values ($1, 'B 디자인', '{"bgColor":"#123456"}') returning id`, [b.storeId])
    ;[{ id: bVideo }] = await b.user.q<{ id: string }>(
      `insert into public.videos (store_id, title, source, youtube_id) values ($1, 'B 영상', 'youtube', 'dQw4w9WgXcQ') returning id`, [b.storeId])
    ;[{ id: bGroup }] = await b.user.q<{ id: string }>(
      `insert into public.clock_groups (store_id, name) values ($1, 'B 묶음') returning id`, [b.storeId])
    ;[{ id: bLayout }] = await b.user.q<{ id: string }>(
      `insert into public.multi_layouts (store_id, name) values ($1, 'B 배치') returning id`, [b.storeId])
    await b.user.q(`update public.tournament_clocks set group_id = $1 where id = $2`, [bGroup, bClock])
  })

  const TABLES = ['videos', 'designs', 'structures', 'structure_levels', 'tournaments', 'clock_groups',
    'tournament_clocks', 'clock_events', 'multi_layouts'] as const

  it('자기 매장 데이터는 보인다 (시험 자체가 유효한지 확인)', async () => {
    for (const table of TABLES) {
      const rows = await b.user.q(`select 1 from public.${table} where store_id = $1 limit 1`, [b.storeId])
      expect(rows.length, table).toBe(1)
    }
  })

  it('다른 매장의 행은 한 줄도 보이지 않는다', async () => {
    for (const table of TABLES) {
      const rows = await a.user.q(`select 1 from public.${table} where store_id = $1`, [b.storeId])
      expect(rows.length, table).toBe(0)
    }
    expect((await a.user.q(`select 1 from public.stores where id = $1`, [b.storeId])).length).toBe(0)
    expect((await a.user.q(`select 1 from public.users where store_id = $1`, [b.storeId])).length).toBe(0)
    expect((await a.user.q(`select id from public.stores`)).map((r) => r.id)).toEqual([a.storeId])
  })

  it('다른 매장 id 로 행을 만들 수 없다', async () => {
    const attempts: [string, string, unknown[]][] = [
      ['videos', `insert into public.videos (store_id, title, source, youtube_id) values ($1, 'x', 'youtube', 'dQw4w9WgXcQ')`, [b.storeId]],
      ['designs', `insert into public.designs (store_id, name) values ($1, 'x')`, [b.storeId]],
      ['structures', `insert into public.structures (store_id, name) values ($1, 'x')`, [b.storeId]],
      ['structure_levels', `insert into public.structure_levels (structure_id, store_id, position, duration_sec) values ($2, $1, 900, 60)`, [b.storeId, bStructure]],
      ['tournaments', `insert into public.tournaments (store_id, name) values ($1, 'x')`, [b.storeId]],
      ['clock_groups', `insert into public.clock_groups (store_id, name) values ($1, 'x')`, [b.storeId]],
      ['multi_layouts', `insert into public.multi_layouts (store_id, name) values ($1, 'x')`, [b.storeId]],
    ]
    for (const [table, text, params] of attempts) {
      await expect(a.user.q(text, params), table).rejects.toThrow(/row-level security/)
    }
  })

  it('다른 매장의 행은 고치거나 지울 수 없다 (영향받는 행 0)', async () => {
    const before = await sql(`select
       (select name from public.tournaments where id = $1) as t,
       (select name from public.structures where id = $2) as s,
       (select name from public.designs where id = $3) as d,
       (select title from public.videos where id = $4) as v,
       (select label from public.tournament_clocks where id = $5) as c`,
      [bTournament, bStructure, bDesign, bVideo, bClock])

    await a.user.q(`update public.tournaments set name = 'hacked', is_public = false where id = $1`, [bTournament])
    await a.user.q(`update public.structures set name = 'hacked' where id = $1`, [bStructure])
    await a.user.q(`update public.structure_levels set small_blind = 1 where structure_id = $1`, [bStructure])
    await a.user.q(`update public.designs set name = 'hacked' where id = $1`, [bDesign])
    await a.user.q(`update public.videos set title = 'hacked' where id = $1`, [bVideo])
    await a.user.q(`update public.tournament_clocks set label = 'hacked', is_hidden = true where id = $1`, [bClock])
    await a.user.q(`update public.clock_groups set name = 'hacked' where id = $1`, [bGroup])
    await a.user.q(`update public.multi_layouts set name = 'hacked' where id = $1`, [bLayout])
    for (const table of ['tournaments', 'structures', 'designs', 'videos', 'tournament_clocks', 'clock_groups', 'multi_layouts', 'structure_levels']) {
      await a.user.q(`delete from public.${table} where store_id = $1`, [b.storeId])
    }

    const after = await sql(`select
       (select name from public.tournaments where id = $1) as t,
       (select name from public.structures where id = $2) as s,
       (select name from public.designs where id = $3) as d,
       (select title from public.videos where id = $4) as v,
       (select label from public.tournament_clocks where id = $5) as c`,
      [bTournament, bStructure, bDesign, bVideo, bClock])
    expect(after).toEqual(before)
    const [{ n }] = await sql<{ n: number }>(`select count(*)::int as n from public.structure_levels where structure_id = $1 and small_blind = 1`, [bStructure])
    expect(n).toBe(0)
  })

  it('자기 행의 매장을 다른 매장으로 옮길 수 없다', async () => {
    await expect(a.user.q(`update public.tournaments set store_id = $1 where id = $2`, [b.storeId, aTournament]))
      .rejects.toThrow(/row-level security|foreign key/)
  })

  it('다른 매장의 스트럭쳐·디자인·영상·묶음을 자기 데이터에 끼워 넣을 수 없다', async () => {
    await expect(a.user.q(`update public.tournaments set structure_id = $1 where id = $2`, [bStructure, aTournament])).rejects.toThrow(/foreign key/)
    await expect(a.user.q(`update public.tournaments set design_id = $1 where id = $2`, [bDesign, aTournament])).rejects.toThrow(/foreign key/)
    await expect(a.user.q(`update public.tournament_clocks set design_id = $1 where id = $2`, [bDesign, aClock])).rejects.toThrow(/foreign key/)
    await expect(a.user.q(`update public.tournament_clocks set group_id = $1 where id = $2`, [bGroup, aClock])).rejects.toThrow(/foreign key/)
    await expect(a.user.q(`update public.stores set default_design_id = $1 where id = $2`, [bDesign, a.storeId])).rejects.toThrow(/foreign key/)
    await expect(a.user.q(
      `insert into public.structure_levels (structure_id, store_id, position, kind, duration_sec, video_id)
       select id, store_id, 990, 'break', 60, $1 from public.structures where is_default`, [bVideo])).rejects.toThrow(/foreign key/)
    await expect(a.user.rpc('create_tournament', { p: { name: 'x', structure_id: bStructure } })).rejects.toThrow(/structure not found|foreign key/)
    await expect(a.user.rpc('create_tournament', { p: { name: 'x', design_id: bDesign } })).rejects.toThrow(/foreign key/)
  })

  it('영상 id 를 설정에 적어 넣어도 다른 매장 영상은 따라오지 않는다', async () => {
    await a.user.q(`update public.tournaments set break_video = $1::jsonb where id = $2`,
      [JSON.stringify({ mode: 'single', ids: [bVideo] }), aTournament])
    const clock = await a.user.rpc<{ videos: unknown[] }>('store_clock', { p_clock_id: aClock })
    expect(clock.videos).toEqual([])
    const [pub] = await guest().rpc<{ videos: unknown[] }[]>('public_clocks', { p_ids: [aClock] })
    expect(pub.videos).toEqual([])
  })

  it('다른 매장의 클락은 함수로도 조작·조회할 수 없다', async () => {
    const [before] = await sql(`select status, version from public.tournament_clocks where id = $1`, [bClock])
    for (const c of ['start', 'pause', 'finish', 'reset', 'undo']) {
      expect(await cmd(a.user, bClock, c), c).toEqual({ ok: false, error: 'not_found' })
    }
    expect(await cmd(a.user, aClock, 'set_timeline', { structure_id: bStructure })).toMatchObject({ ok: false, error: 'not_found' })
    expect(await a.user.rpc('group_command', { p_group_id: bGroup, p_cmd: 'start' })).toEqual({ ok: false, error: 'not_found' })
    expect(await a.user.rpc('store_clock', { p_clock_id: bClock })).toBeNull()
    await expect(a.user.rpc('add_clock', { p_tournament_id: bTournament })).rejects.toThrow(/tournament not found/)
    await expect(a.user.rpc('add_clock', { p_tournament_id: aTournament, p_structure_id: bStructure })).rejects.toThrow(/structure not found/)
    await expect(a.user.rpc('duplicate_tournament', { p_id: bTournament, p_name: 'copy' })).rejects.toThrow(/tournament not found/)
    await expect(a.user.rpc('duplicate_structure', { p_id: bStructure, p_name: 'copy' })).rejects.toThrow(/structure not found/)
    await expect(a.user.rpc('save_structure', { p_id: bStructure, p: { name: 'hacked', levels: [] } })).rejects.toThrow(/structure not found/)
    const list = await a.user.rpc<{ store_id: string }[]>('store_clocks')
    expect(list.length).toBeGreaterThan(0)
    expect(new Set(list.map((c) => c.store_id))).toEqual(new Set([a.storeId]))
    const [after] = await sql(`select status, version from public.tournament_clocks where id = $1`, [bClock])
    expect(after).toEqual(before)
  })

  it('클락의 상태·기록은 함수를 거치지 않고 바꿀 수 없다', async () => {
    await expect(a.user.q(`update public.tournament_clocks set status = 'running', anchor_at = now() where id = $1`, [aClock])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.tournament_clocks set timeline = '[]' where id = $1`, [aClock])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.tournament_clocks set version = 99 where id = $1`, [aClock])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.tournament_clocks set display_key = 'x' where id = $1`, [aClock])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.tournament_clocks (store_id, tournament_id) values ($1, $2)`, [a.storeId, aTournament])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.clock_events (store_id, clock_id, tournament_id, kind) values ($1, $2, $3, 'x')`, [a.storeId, aClock, aTournament])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`delete from public.clock_events where clock_id = $1`, [aClock])).rejects.toThrow(/permission denied/)
  })

  it('매장 계정은 자기 매장의 관리 항목(활성·주소·용량)을 바꿀 수 없다', async () => {
    await expect(a.user.q(`update public.stores set is_active = false where id = $1`, [a.storeId])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.stores set slug = 'stolen' where id = $1`, [a.storeId])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.stores set storage_quota_mb = 99999 where id = $1`, [a.storeId])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.stores (name, slug) values ('x', 'new-store-x')`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`delete from public.stores where id = $1`, [a.storeId])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.users set role = 'super_admin', store_id = null where id = $1`, [a.userId])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.users (id, login_id, role) values (gen_random_uuid(), 'evil01', 'super_admin')`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.public_settings set value = '"x"'`)).rejects.toThrow(/permission denied/)
    // 이름·소개·목록 노출은 스스로 바꿀 수 있다
    await a.user.q(`update public.stores set name = 'A 새 이름', is_listed = true where id = $1`, [a.storeId])
    await a.user.q(`update public.stores set name = 'B 를 바꾸려는 시도' where id = $1`, [b.storeId])
    const [row] = await sql(`select (select name from public.stores where id = $1) as a, (select name from public.stores where id = $2) as b`, [a.storeId, b.storeId])
    expect(row).toEqual({ a: 'A 새 이름', b: 'iso-b 매장' })
  })

  it('매장 계정은 관리자용 함수를 쓸 수 없다', async () => {
    await expect(a.user.rpc('admin_stores')).rejects.toThrow(/super admin required/)
    await expect(a.user.rpc('admin_clocks')).rejects.toThrow(/super admin required/)
    await expect(a.user.rpc('admin_create_store', { p_name: 'x', p_slug: 'evil-store' })).rejects.toThrow(/super admin required/)
    await expect(a.user.rpc('admin_update_store', { p_id: b.storeId, p: { is_active: false } })).rejects.toThrow(/super admin required/)
    await expect(a.user.rpc('admin_set_setting', { p_key: 'notice', p_value: '"x"' })).rejects.toThrow(/super admin required/)
    await expect(a.user.rpc('admin_set_user_active', { p_user_id: b.userId, p_active: false })).rejects.toThrow(/super admin required/)
  })

  it('최고 관리자는 전체를 읽지만 매장 데이터를 직접 고치지는 못한다', async () => {
    const su = as(admin)
    const stores = await su.rpc<{ id: string; accounts: unknown[]; tournaments: number }[]>('admin_stores')
    const ids = stores.map((s) => s.id)
    expect(ids).toContain(a.storeId)
    expect(ids).toContain(b.storeId)
    expect(stores.find((s) => s.id === b.storeId)).toMatchObject({ tournaments: 1 })
    expect((await su.q(`select 1 from public.tournaments where id = $1`, [bTournament])).length).toBe(1)
    await su.q(`update public.tournaments set name = 'admin edit' where id = $1`, [bTournament])
    expect((await sql(`select name from public.tournaments where id = $1`, [bTournament]))[0].name).toBe('B 비밀 게임')
    await expect(su.rpc('store_clocks')).rejects.toThrow(/store operator required/)
    await expect(su.rpc('clock_command', { p_clock_id: bClock, p_cmd: 'start' })).rejects.toThrow(/store operator required/)
  })

  it('로그인하지 않았거나 계정 정보가 없는 토큰은 아무것도 못 한다', async () => {
    const ghost = as('00000000-0000-4000-8000-000000000000')
    expect((await ghost.q(`select 1 from public.tournaments`)).length).toBe(0)
    expect((await ghost.q(`select 1 from public.stores`)).length).toBe(0)
    expect(await ghost.rpc('my_context')).toBeNull()
    await expect(ghost.rpc('store_clocks')).rejects.toThrow(/store operator required/)
    await expect(ghost.rpc('create_tournament', { p: { name: 'x' } })).rejects.toThrow(/store operator required/)
  })

  it('계정이나 매장을 비활성화하면 토큰이 남아 있어도 즉시 막힌다', async () => {
    const c = await makeStore('iso-c')
    const { clock_id } = await makeTournament(c)
    expect((await c.user.q(`select 1 from public.tournaments`)).length).toBe(1)

    await sql(`update public.users set is_active = false where id = $1`, [c.userId])
    expect((await c.user.q(`select 1 from public.tournaments`)).length).toBe(0)
    await expect(cmd(c.user, clock_id, 'start')).rejects.toThrow(/store operator required/)
    expect(await c.user.rpc('my_context')).toMatchObject({ active: false })

    await sql(`update public.users set is_active = true where id = $1`, [c.userId])
    expect((await c.user.q(`select 1 from public.tournaments`)).length).toBe(1)

    await sql(`update public.stores set is_active = false where id = $1`, [c.storeId])
    expect((await c.user.q(`select 1 from public.tournaments`)).length).toBe(0)
    await expect(c.user.rpc('store_clocks')).rejects.toThrow(/store operator required/)
    expect(await c.user.rpc('my_context')).toMatchObject({ active: false })
  })
})

describe('손님에게 보이는 범위', () => {
  let s: TestStore
  let pubClock: string
  let privClock: string
  let privKey: string
  let hiddenClock: string

  beforeAll(async () => {
    s = await makeStore('pub')
    ;({ clock_id: pubClock } = await makeTournament(s, { name: '공개 게임' }))
    ;({ clock_id: privClock } = await makeTournament(s, { name: '비공개 게임', is_public: false }))
    ;({ clock_id: hiddenClock } = await makeTournament(s, { name: '숨긴 클락 게임' }))
    await s.user.q(`update public.tournament_clocks set is_hidden = true where id = $1`, [hiddenClock])
    ;[{ display_key: privKey }] = await sql<{ display_key: string }>(`select display_key from public.tournament_clocks where id = $1`, [privClock])
  })

  const lobbyIds = async () =>
    (await guest().rpc<{ clocks: { id: string }[] }>('public_lobby')).clocks.map((c) => c.id)

  it('목록에는 공개 게임만 나온다', async () => {
    const ids = await lobbyIds()
    expect(ids).toContain(pubClock)
    expect(ids).not.toContain(privClock)
    expect(ids).not.toContain(hiddenClock)
    const store = await guest().rpc<{ clocks: { id: string }[] }>('public_store', { p_slug: s.slug })
    expect(store.clocks.map((c) => c.id)).toEqual([pubClock])
  })

  it('공개 함수 결과에는 운영자 전용 값이 없다', async () => {
    const text = JSON.stringify([
      await guest().rpc('public_lobby'),
      await guest().rpc('public_store', { p_slug: s.slug }),
      await guest().rpc('public_clocks', { p_ids: [pubClock, privClock, hiddenClock] }),
      await guest().rpc('public_clock_states', { p_ids: [pubClock, privClock, hiddenClock] }),
    ])
    for (const key of ['display_key', 'is_hidden', 'group_id', 'design_id', 'updated_by', 'storage_quota', 'login_id', privKey]) {
      expect(text, key).not.toContain(key)
    }
    expect(text).not.toContain('비공개 게임')
    expect(text).not.toContain('숨긴 클락 게임')
  })

  it('비공개 클락은 링크의 열쇠가 맞아야만 보인다', async () => {
    const get = (keys: Record<string, string>) =>
      guest().rpc<{ id: string }[]>('public_clocks', { p_ids: [privClock], p_keys: keys })
    expect(await get({})).toEqual([])
    expect(await get({ [privClock]: 'wrong' })).toEqual([])
    expect(await get({ [pubClock]: privKey })).toEqual([])
    expect((await get({ [privClock]: privKey })).map((c) => c.id)).toEqual([privClock])
    const states = await guest().rpc<{ id: string }[]>('public_clock_states', { p_ids: [privClock, pubClock] })
    expect(states.map((c) => c.id)).toEqual([pubClock])
  })

  it('목록 노출을 끄거나 매장이 비활성화되면 공개 목록에서 사라진다', async () => {
    await s.user.q(`update public.stores set is_listed = false where id = $1`, [s.storeId])
    expect(await lobbyIds()).not.toContain(pubClock)
    expect(await guest().rpc('public_store', { p_slug: s.slug })).toBeNull()
    await s.user.q(`update public.stores set is_listed = true where id = $1`, [s.storeId])
    expect(await lobbyIds()).toContain(pubClock)

    await sql(`update public.stores set is_active = false where id = $1`, [s.storeId])
    expect(await lobbyIds()).not.toContain(pubClock)
    expect(await guest().rpc('public_clocks', { p_ids: [pubClock] })).toEqual([])
    // 비활성 매장은 열쇠가 있어도 볼 수 없다
    expect(await guest().rpc('public_clocks', { p_ids: [privClock], p_keys: { [privClock]: privKey } })).toEqual([])
    await sql(`update public.stores set is_active = true where id = $1`, [s.storeId])
  })

  it('끝난 지 오래된 게임과 보관한 게임은 목록에서 빠진다', async () => {
    const { clock_id, tournament_id } = await makeTournament(s, { name: '어제 끝난 게임' })
    await cmd(s.user, clock_id, 'start')
    await cmd(s.user, clock_id, 'finish')
    expect(await lobbyIds()).toContain(clock_id)
    await sql(`update public.tournament_clocks set finished_at = now() - interval '7 hours' where id = $1`, [clock_id])
    expect(await lobbyIds()).not.toContain(clock_id)
    // 직접 링크로는 계속 볼 수 있다
    expect((await guest().rpc<unknown[]>('public_clocks', { p_ids: [clock_id] })).length).toBe(1)

    expect(await lobbyIds()).toContain(pubClock)
    await s.user.q(`update public.tournaments set archived_at = now() where id = (select tournament_id from public.tournament_clocks where id = $1)`, [pubClock])
    expect(await lobbyIds()).not.toContain(pubClock)
    await s.user.q(`update public.tournaments set archived_at = null where id = $1 or true`, [tournament_id])
  })
})
