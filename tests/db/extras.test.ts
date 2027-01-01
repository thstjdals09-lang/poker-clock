// 덧붙은 기능의 DB 규칙: 반복 게임, 스트럭쳐 공유, 매장 강조색, 매장 등록 신청, 홍보물 신고, 이용 통계, 화면 오류 기록.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
let admin: Actor
let today = ''
afterAll(closeDb)
beforeAll(async () => {
  a = await makeStore('extra-a')
  b = await makeStore('extra-b')
  admin = as(await makeUser('super_admin', null))
  today = (await sql<{ d: string }>(`select app.today()::text as d`))[0].d
})

const plus = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10)
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
const children = (sourceId: string) => sql<{ id: string; d: string; t: string | null; name: string; entries: number | null }>(
  `select id, event_date::text as d, to_char(start_at at time zone 'Asia/Seoul', 'HH24:MI') as t, name, entries
   from public.tournaments where repeat_source_id = $1 order by event_date`, [sourceId])

describe('반복 게임', () => {
  it('요일을 정해 두면 앞으로 7일 안의 그 요일마다 같은 설정의 게임이 한 번씩만 만들어진다', async () => {
    const { tournament_id } = await makeTournament(a, { name: '매일 게임', event_date: today, start_at: `${today}T19:30:00+09:00`, entries: 40, buy_in: 30000, guarantee: 500000 })
    await a.user.q(`update public.tournaments set repeat_days = '{0,1,2,3,4,5,6}' where id = $1`, [tournament_id])
    expect(await a.user.rpc('repeat_materialize')).toBe(6)
    const made = await children(tournament_id)
    expect(made.map((m) => m.d)).toEqual([1, 2, 3, 4, 5, 6].map((n) => plus(today, n)))
    // 시작 시각은 같은 시각(한국 시간), 엔트리는 새 게임이므로 비어 있고, 프라이즈 설정은 따라온다
    expect(new Set(made.map((m) => m.t))).toEqual(new Set(['19:30']))
    expect(new Set(made.map((m) => m.entries))).toEqual(new Set([null]))
    expect((await sql(`select guarantee, repeat_days from public.tournaments where id = $1`, [made[0].id]))[0]).toEqual({ guarantee: 500000, repeat_days: [] })
    // 클락도 함께 만들어졌다
    expect((await sql(`select count(*)::int as n from public.tournament_clocks where tournament_id = $1`, [made[0].id]))[0].n).toBe(1)
    // 다시 불러도 더 만들지 않는다
    expect(await a.user.rpc('repeat_materialize')).toBe(0)
    expect((await children(tournament_id)).length).toBe(6)
  })

  it('고른 요일에만 만들고, 날짜가 없는 원본은 오늘부터 만든다', async () => {
    const target = plus(today, 2)
    const one = await makeTournament(a, { name: '주 1회', event_date: today })
    await a.user.q(`update public.tournaments set repeat_days = $2 where id = $1`, [one.tournament_id, [weekday(target)]])
    const undated = await makeTournament(a, { name: '날짜 없는 원본' })
    await a.user.q(`update public.tournaments set repeat_days = '{0,1,2,3,4,5,6}' where id = $1`, [undated.tournament_id])
    expect(await a.user.rpc('repeat_materialize')).toBe(1 + 7)
    expect((await children(one.tournament_id)).map((m) => m.d)).toEqual([target])
    expect((await children(undated.tournament_id)).map((m) => m.d)[0]).toBe(today)
    expect((await children(undated.tournament_id)).every((m) => m.t === null)).toBe(true)
  })

  it('만들어진 게임을 지우면 그 날짜는 다시 만들지 않는다 (쉬는 날)', async () => {
    const { tournament_id } = await makeTournament(a, { name: '쉬는 날 있음', event_date: today })
    await a.user.q(`update public.tournaments set repeat_days = '{0,1,2,3,4,5,6}' where id = $1`, [tournament_id])
    await a.user.rpc('repeat_materialize')
    const made = await children(tournament_id)
    await a.user.q(`delete from public.tournaments where id = $1`, [made[2].id])
    expect(await a.user.rpc('repeat_materialize')).toBe(0)
    expect((await children(tournament_id)).map((m) => m.d)).not.toContain(made[2].d)
    expect((await sql(`select repeat_skip::text[] as s from public.tournaments where id = $1`, [tournament_id]))[0].s).toEqual([made[2].d])
    // 원본을 지우면 만들어진 게임은 남고 연결만 끊어진다
    await a.user.q(`delete from public.tournaments where id = $1`, [tournament_id])
    expect((await sql(`select repeat_source_id from public.tournaments where id = $1`, [made[0].id]))[0].repeat_source_id).toBeNull()
  })

  it('만들어진 게임은 반복의 원본이 될 수 없고, 요일 값은 0~6 만 받는다', async () => {
    const { tournament_id } = await makeTournament(a, { name: '규칙', event_date: today })
    await a.user.q(`update public.tournaments set repeat_days = '{0,1,2,3,4,5,6}' where id = $1`, [tournament_id])
    await a.user.rpc('repeat_materialize')
    const [child] = await children(tournament_id)
    await expect(a.user.q(`update public.tournaments set repeat_days = '{1}' where id = $1`, [child.id])).rejects.toThrow(/tournaments_repeat_child/)
    await expect(a.user.q(`update public.tournaments set repeat_days = '{7}' where id = $1`, [tournament_id])).rejects.toThrow(/check/)
    // 다른 매장의 게임을 원본으로 가리킬 수 없다
    const other = await makeTournament(b, { name: '남의 게임' })
    await expect(a.user.q(`update public.tournaments set repeat_source_id = $2 where id = $1`, [child.id, other.tournament_id])).rejects.toThrow(/tournaments_repeat_source/)
  })

  it('다른 매장의 반복 게임은 만들지 않고, 손님은 실행할 수 없다', async () => {
    const before = (await sql(`select count(*)::int as n from public.tournaments where store_id = $1`, [a.storeId]))[0].n
    expect(await b.user.rpc('repeat_materialize')).toBe(0)
    expect((await sql(`select count(*)::int as n from public.tournaments where store_id = $1`, [a.storeId]))[0].n).toBe(before)
    await expect(guest().rpc('repeat_materialize')).rejects.toThrow(/permission denied/)
  })
})

describe('스트럭쳐 공유', () => {
  const firstStructure = async (s: TestStore) => (await sql<{ id: string; name: string }>(`select id, name from public.structures where store_id = $1 order by name limit 1`, [s.storeId]))[0]

  it('공유해 둔 스트럭쳐만 다른 매장에 보이고, 자기 것은 목록에 나오지 않는다', async () => {
    const mine = await firstStructure(a)
    expect((await b.user.rpc<any[]>('shared_structures')).filter((x) => x.id === mine.id)).toEqual([])
    await a.user.q(`update public.structures set is_shared = true where id = $1`, [mine.id])
    const seen = (await b.user.rpc<any[]>('shared_structures')).find((x) => x.id === mine.id)
    expect(seen).toMatchObject({ name: mine.name, store_name: 'extra-a 매장' })
    expect(seen.levels).toBeGreaterThan(0)
    expect(seen.rows.length).toBe(seen.levels + seen.breaks)
    expect(seen.total_sec).toBe(seen.rows.reduce((n: number, r: any) => n + r.sec, 0))
    expect((await a.user.rpc<any[]>('shared_structures')).filter((x) => x.id === mine.id)).toEqual([])
    await expect(guest().rpc('shared_structures')).rejects.toThrow(/permission denied/)
  })

  it('가져오면 우리 매장에 같은 레벨의 새 스트럭쳐가 생긴다 (영상 지정은 빼고). 공유하지 않은 것은 가져올 수 없다', async () => {
    const shared = (await sql<{ id: string; name: string }>(`select id, name from public.structures where store_id = $1 and is_shared`, [a.storeId]))[0]
    const newId = await b.user.rpc<string>('import_structure', { p_id: shared.id })
    const copy = (await sql(`select store_id, name, is_shared, is_default from public.structures where id = $1`, [newId]))[0]
    expect(copy).toEqual({ store_id: b.storeId, name: `${shared.name} (extra-a 매장)`, is_shared: false, is_default: false })
    const levels = (id: string) => sql(`select position, kind, small_blind, big_blind, ante, duration_sec, is_enabled, video_id from public.structure_levels where structure_id = $1 order by position`, [id])
    expect(await levels(newId)).toEqual((await levels(shared.id)).map((l) => ({ ...l, video_id: null })))
    expect((await sql(`select distinct store_id from public.structure_levels where structure_id = $1`, [newId])).map((r) => r.store_id)).toEqual([b.storeId])

    const hidden = (await sql<{ id: string }>(`select id from public.structures where store_id = $1 and not is_shared limit 1`, [a.storeId]))[0]
    await expect(b.user.rpc('import_structure', { p_id: hidden.id })).rejects.toThrow(/structure not found/)
    await expect(a.user.rpc('import_structure', { p_id: shared.id }), '자기 것은 복제 기능을 쓴다').rejects.toThrow(/structure not found/)
    await expect(guest().rpc('import_structure', { p_id: shared.id })).rejects.toThrow(/permission denied/)
  })

  it('꺼 둔 줄은 미리 보기에도 가져온 것에도 없다 (본 것과 가져온 것이 같다)', async () => {
    const shared = (await sql<{ id: string }>(`select id from public.structures where store_id = $1 and is_shared`, [a.storeId]))[0]
    const before = (await b.user.rpc<any[]>('shared_structures')).find((x) => x.id === shared.id)
    await sql(`update public.structure_levels set is_enabled = false where structure_id = $1 and position = 2`, [shared.id])
    const seen = (await b.user.rpc<any[]>('shared_structures')).find((x) => x.id === shared.id)
    expect(seen.rows.length).toBe(before.rows.length - 1)
    const newId = await b.user.rpc<string>('import_structure', { p_id: shared.id })
    const copied = await sql(`select position, kind, small_blind, big_blind, ante, duration_sec, is_enabled from public.structure_levels where structure_id = $1 order by position`, [newId])
    expect(copied.map((l) => ({ kind: l.kind, sb: l.small_blind, bb: l.big_blind, ante: l.ante, sec: l.duration_sec }))).toEqual(seen.rows)
    expect(copied.map((l) => l.position), '줄 번호는 0 부터 빈틈없이').toEqual(copied.map((_, i) => i))
    expect(copied.every((l) => l.is_enabled)).toBe(true)
    await sql(`update public.structure_levels set is_enabled = true where structure_id = $1`, [shared.id])
  })

  it('한 매장은 10개까지만 공유할 수 있고, 300줄이 넘는 것은 목록에 나오지 않고 가져올 수도 없다', async () => {
    const c = await makeStore('extra-share')
    await sql(`insert into public.structures (store_id, name) select $1, '공유 ' || n from generate_series(1, 12) n`, [c.storeId])
    const ids = (await sql<{ id: string }>(`select id from public.structures where store_id = $1 and name like '공유 %' order by name`, [c.storeId])).map((r) => r.id)
    for (const id of ids.slice(0, 10)) await c.user.q(`update public.structures set is_shared = true where id = $1`, [id])
    await expect(c.user.q(`update public.structures set is_shared = true where id = $1`, [ids[10]])).rejects.toThrow(/share limit/)
    await expect(c.user.q(`insert into public.structures (store_id, name, is_shared) values ($1, '처음부터 공유', true)`, [c.storeId])).rejects.toThrow(/share limit/)
    // 하나를 끄면 다른 것을 켤 수 있고, 이미 공유 중인 것의 이름은 그대로 고칠 수 있다
    await c.user.q(`update public.structures set is_shared = false where id = $1`, [ids[0]])
    await c.user.q(`update public.structures set is_shared = true where id = $1`, [ids[10]])
    await c.user.q(`update public.structures set name = '공유 이름 바꿈' where id = $1`, [ids[1]])
    expect((await b.user.rpc<any[]>('shared_structures')).filter((x) => x.store_name === 'extra-share 매장').length).toBe(10)

    // 화면의 한도(300줄)를 넘겨 직접 넣은 것
    const big = ids[1]
    await sql(`insert into public.structure_levels (structure_id, store_id, position, kind, small_blind, big_blind, duration_sec)
               select $1, $2, n, 'level', n * 100, n * 200, 600 from generate_series(1, 301) n`, [big, c.storeId])
    const seen = await b.user.rpc<any[]>('shared_structures')
    expect(seen.find((x) => x.id === big)).toBeUndefined()
    expect(seen.filter((x) => x.store_name === 'extra-share 매장').length).toBe(9)
    await expect(b.user.rpc('import_structure', { p_id: big })).rejects.toThrow(/structure not found/)
  })
})

describe('매장 강조색', () => {
  it('정해 둔 색 이름만 저장되고 손님 화면과 운영 화면에 내려간다', async () => {
    await a.user.q(`update public.stores set accent = 'purple' where id = $1`, [a.storeId])
    expect((await guest().rpc<any>('public_store', { p_slug: a.slug })).store.accent).toBe('purple')
    expect((await a.user.rpc<any>('my_context')).store.accent).toBe('purple')
    await expect(a.user.q(`update public.stores set accent = '#ff0000' where id = $1`, [a.storeId])).rejects.toThrow(/check/)
    // 다른 매장의 색은 바꿀 수 없다 (자기 매장 행만 고칠 수 있다)
    await b.user.q(`update public.stores set accent = 'red' where id = $1`, [a.storeId])
    expect((await sql(`select accent from public.stores where id = $1`, [a.storeId]))[0].accent).toBe('purple')
  })

  it('색만 바꿔도 열려 있는 화면이 다시 읽도록 매장의 변경 번호가 오른다', async () => {
    const rev = async () => (await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [a.storeId]))[0].assets_rev
    const before = await rev()
    await a.user.q(`update public.stores set accent = 'blue' where id = $1`, [a.storeId])
    expect(await rev()).toBe(before + 1)
    await a.user.q(`update public.stores set accent = 'blue' where id = $1`, [a.storeId])
    expect(await rev(), '같은 값이면 그대로').toBe(before + 1)
  })
})

describe('매장 등록 신청', () => {
  const apply = (p: Record<string, unknown>, ip?: string) => guest(ip ? { 'cf-connecting-ip': ip } : undefined).rpc<{ ok: boolean; error?: string }>('apply_store', { p })
  const reset = () => sql(`delete from public.store_applications; delete from public.rate_hits`)

  it('손님이 신청하면 관리자만 볼 수 있는 목록에 쌓인다. 빈 값·너무 긴 값은 받지 않는다', async () => {
    await reset()
    expect(await apply({ store_name: ' 새 매장 ', contact: '010-0000-0000', region: '서울 강남', message: '등록 부탁드립니다' })).toEqual({ ok: true })
    expect(await apply({ store_name: '', contact: '010-1111-1111' })).toEqual({ ok: false, error: 'invalid' })
    expect(await apply({ store_name: '이름', contact: 'a' })).toEqual({ ok: false, error: 'invalid' })
    expect(await apply({ store_name: '이름', contact: '010-2222-2222', message: 'x'.repeat(501) })).toEqual({ ok: false, error: 'invalid' })
    const list = await admin.rpc<any[]>('admin_applications')
    expect(list.map((x) => [x.store_name, x.contact, x.region, x.message, x.status])).toEqual([['새 매장', '010-0000-0000', '서울 강남', '등록 부탁드립니다', 'new']])
    // 테이블은 누구에게도 열려 있지 않다
    await expect(guest().q(`select * from public.store_applications`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`select * from public.store_applications`)).rejects.toThrow(/permission denied/)
    await expect(a.user.rpc('admin_applications')).rejects.toThrow(/super admin required/)
    await expect(guest().rpc('admin_applications')).rejects.toThrow(/permission denied/)
  })

  it('같은 연락처·같은 이름으로 다시 보내면 쌓지 않되, 이미 있었는지는 알려 주지 않는다', async () => {
    // 남의 연락처를 넣어 신청 여부를 떠볼 수 없다: 답이 처음 신청과 똑같다
    expect(await apply({ store_name: '새 매장', contact: '010-0000-0000' })).toEqual({ ok: true })
    expect((await admin.rpc<any[]>('admin_applications')).length).toBe(1)
    // 같은 연락처라도 다른 매장 이름이면 받는다 (남이 내 연락처로 먼저 넣어 두어도 내 신청이 막히지 않는다)
    expect(await apply({ store_name: '다른 이름', contact: '010-0000-0000' })).toEqual({ ok: true })
    expect((await admin.rpc<any[]>('admin_applications')).length).toBe(2)
  })

  it('관리자가 처리 상태를 바꾸고 지울 수 있다', async () => {
    await reset()
    await apply({ store_name: '새 매장', contact: '010-0000-0000' })
    const [{ id }] = await admin.rpc<any[]>('admin_applications')
    await admin.rpc('admin_set_application', { p_id: id, p_status: 'done' })
    expect((await admin.rpc<any[]>('admin_applications'))[0]).toMatchObject({ status: 'done' })
    expect((await admin.rpc<any[]>('admin_applications'))[0].handled_at).not.toBeNull()
    expect(await apply({ store_name: '새 매장 2호점', contact: '010-0000-0000' })).toEqual({ ok: true })
    await expect(admin.rpc('admin_set_application', { p_id: id, p_status: 'weird' })).rejects.toThrow(/unknown status/)
    await expect(a.user.rpc('admin_set_application', { p_id: id, p_status: 'rejected' })).rejects.toThrow(/super admin required/)
    await admin.rpc('admin_set_application', { p_id: id, p_status: 'delete' })
    expect((await admin.rpc<any[]>('admin_applications')).map((x) => x.store_name)).toEqual(['새 매장 2호점'])
  })

  it('한 사람은 하루 3건까지. 한 사람이 한도를 넘겨도 다른 사람의 신청은 막히지 않는다', async () => {
    await reset()
    for (let i = 0; i < 3; i++) expect(await apply({ store_name: `도배 ${i}`, contact: `bot-${i}` }, '203.0.113.7')).toEqual({ ok: true })
    for (let i = 3; i < 30; i++) expect(await apply({ store_name: `도배 ${i}`, contact: `bot-${i}` }, '203.0.113.7')).toEqual({ ok: false, error: 'busy' })
    expect(await apply({ store_name: '진짜 매장', contact: '010-3333-3333' }, '198.51.100.20')).toEqual({ ok: true })
    expect((await admin.rpc<any[]>('admin_applications')).length).toBe(4)
    // 넘긴 요청은 전체 횟수에 들어가지 않는다
    expect((await sql(`select hits from public.rate_hits where bucket = 'apply' and key = '*'`))[0].hits).toBe(4)
    // IP 는 어디에도 적히지 않는다 (날마다 바뀌는 값과 섞은 해시만 남는다)
    const keys = await sql<{ key: string; src: string }>(`select key, src from public.rate_hits where bucket = 'apply' and key <> '*'`)
    expect(keys.length).toBe(2)
    expect(keys.every((k) => /^[0-9a-f]{64}$/.test(k.key) && k.src === 'cf')).toBe(true)
    await expect(guest().q(`select * from public.rate_hits`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`select * from public.rate_salt`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`select app.rate_ok('apply', 100, 100)`)).rejects.toThrow(/permission denied/)
  })

  it('전체로 하루 100건까지 받고, 날이 바뀌면 다시 받는다. 이틀 지난 기록은 지워진다', async () => {
    await reset()
    await sql(`insert into public.rate_hits (day, bucket, key, hits) values (app.today(), 'apply', '*', 100)`)
    expect(await apply({ store_name: '백한 번째', contact: '010-4444-4444' }, '198.51.100.21')).toEqual({ ok: false, error: 'busy' })
    expect((await sql(`select count(*)::int as n from public.rate_hits where bucket = 'apply'`))[0].n, '한도가 찬 뒤에는 줄이 늘지 않는다').toBe(1)
    await sql(`update public.rate_hits set day = day - 2`)
    expect(await apply({ store_name: '백한 번째', contact: '010-4444-4444' }, '198.51.100.21')).toEqual({ ok: true })
    expect((await sql(`select count(*)::int as n from public.rate_hits where day < app.today()`))[0].n).toBe(0)
    // 헤더가 없으면(요청한 쪽을 알 수 없으면) 전체 한도만 본다
    for (let i = 0; i < 5; i++) expect(await apply({ store_name: `헤더 없음 ${i}`, contact: `none-${i}` })).toEqual({ ok: true })
  })

  it('처리가 끝난 신청은 30일, 처리하지 않은 신청은 90일이 지나면 다음 신청 때 지워진다', async () => {
    await reset()
    await sql(`insert into public.store_applications (store_name, contact, status, created_at, handled_at) values
      ('끝난 지 오래', 'old-done', 'done', now() - interval '60 days', now() - interval '31 days'),
      ('끝난 지 얼마 안 됨', 'new-done', 'rejected', now() - interval '60 days', now() - interval '3 days'),
      ('오래 묵은 새 신청', 'old-new', 'new', now() - interval '91 days', null),
      ('아직 새 신청', 'new-new', 'new', now() - interval '80 days', null)`)
    expect(await apply({ store_name: '오늘 신청', contact: '010-5555-5555' })).toEqual({ ok: true })
    expect((await admin.rpc<any[]>('admin_applications')).map((x) => x.contact).sort()).toEqual(['010-5555-5555', 'new-done', 'new-new'])
  })

  it('관리자는 끝난 신청이나 처리 전 신청을 한꺼번에 지울 수 있다', async () => {
    await reset()
    await sql(`insert into public.store_applications (store_name, contact, status, handled_at) values
      ('a', 'c-1', 'done', now()), ('b', 'c-2', 'rejected', now()), ('c', 'c-3', 'new', null), ('d', 'c-4', 'new', null)`)
    await expect(a.user.rpc('admin_clear_applications', { p_scope: 'closed' })).rejects.toThrow(/super admin required/)
    await expect(guest().rpc('admin_clear_applications', { p_scope: 'closed' })).rejects.toThrow(/permission denied/)
    await expect(admin.rpc('admin_clear_applications', { p_scope: 'all' })).rejects.toThrow(/unknown scope/)
    expect(await admin.rpc('admin_clear_applications', { p_scope: 'closed' })).toBe(2)
    expect((await admin.rpc<any[]>('admin_applications')).map((x) => x.contact).sort()).toEqual(['c-3', 'c-4'])
    expect(await admin.rpc('admin_clear_applications', { p_scope: 'new' })).toBe(2)
    expect(await admin.rpc('admin_applications')).toEqual([])
  })
})

describe('홍보물 신고', () => {
  const promo = async (s: TestStore, extra = '') => (await sql<{ id: string }>(`insert into public.promos (store_id, title${extra ? ', is_visible' : ''}) values ($1, '신고 시험'${extra ? ', false' : ''}) returning id`, [s.storeId]))[0].id
  const report = (id: string, reason: string, detail = '', ip?: string) =>
    guest(ip ? { 'x-forwarded-for': `${ip}, 10.0.0.1` } : undefined).rpc<{ ok: boolean; error?: string }>('report_promo', { p_promo_id: id, p_reason: reason, p_detail: detail })

  it('손님이 보이는 홍보물을 신고하면 관리자 목록에 홍보물별로 묶여 나온다', async () => {
    await sql(`delete from public.promo_reports; delete from public.rate_hits`)
    const id = await promo(a)
    expect(await report(id, 'spam', '도배입니다')).toEqual({ ok: true })
    expect(await report(id, 'illegal')).toEqual({ ok: true })
    expect(await report(id, 'nonsense')).toEqual({ ok: false, error: 'invalid' })
    expect(await report(await promo(a, 'hidden'), 'spam'), '손님에게 보이지 않는 홍보물').toEqual({ ok: false, error: 'not_found' })
    const list = await admin.rpc<any[]>('admin_reports')
    expect(list.length).toBe(1)
    expect(list[0]).toMatchObject({ promo_id: id, title: '신고 시험', store_name: 'extra-a 매장', count: 2, is_blocked: false })
    expect(list[0].reasons.map((r: any) => [r.reason, r.detail]).sort()).toEqual([['illegal', ''], ['spam', '도배입니다']])
    await expect(a.user.rpc('admin_reports')).rejects.toThrow(/super admin required/)
    await expect(guest().q(`select * from public.promo_reports`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`select * from public.promo_reports`)).rejects.toThrow(/permission denied/)
  })

  it('같은 홍보물의 처리 전 신고는 10건까지만 쌓이고, 관리자가 처리하면 목록에서 빠진다', async () => {
    const id = (await admin.rpc<any[]>('admin_reports'))[0].promo_id
    for (let i = 0; i < 12; i++) expect(await report(id, 'other', `신고 ${i}`)).toEqual({ ok: true })
    expect((await admin.rpc<any[]>('admin_reports'))[0].count).toBe(10)
    await admin.rpc('admin_set_promo_blocked', { p_id: id, p_blocked: true })
    expect((await admin.rpc<any[]>('admin_reports'))[0].is_blocked).toBe(true)
    await expect(a.user.rpc('admin_close_reports', { p_promo_id: id })).rejects.toThrow(/super admin required/)
    await admin.rpc('admin_close_reports', { p_promo_id: id })
    expect(await admin.rpc('admin_reports')).toEqual([])
    // 내린 홍보물은 더 신고할 수 없다
    expect(await report(id, 'spam')).toEqual({ ok: false, error: 'not_found' })
  })

  it('한 사람은 하루 10건까지. 넘으면 접수되지 않았다고 알려 주고, 다른 사람의 신고는 계속 받는다', async () => {
    await sql(`delete from public.promo_reports; delete from public.rate_hits`)
    const ids: string[] = []
    for (let i = 0; i < 12; i++) ids.push(await promo(a))
    for (const id of ids.slice(0, 10)) expect(await report(id, 'spam', '', '203.0.113.9')).toEqual({ ok: true })
    expect(await report(ids[10], 'spam', '', '203.0.113.9')).toEqual({ ok: false, error: 'busy' })
    expect(await report(ids[10], 'spam', '', '198.51.100.30')).toEqual({ ok: true })
    expect((await admin.rpc<any[]>('admin_reports')).length).toBe(11)
    expect((await sql<{ src: string }>(`select distinct src from public.rate_hits where bucket = 'report' and key <> '*'`)).map((r) => r.src)).toEqual(['xff'])
    // 처리한 지 30일이 지난 신고는 다음 신고 때 지워진다
    await sql(`update public.promo_reports set handled_at = now() - interval '31 days' where promo_id = $1`, [ids[0]])
    expect(await report(ids[11], 'spam', '', '198.51.100.30')).toEqual({ ok: true })
    expect((await sql(`select count(*)::int as n from public.promo_reports where promo_id = $1`, [ids[0]]))[0].n).toBe(0)
  })
})

describe('이용 통계', () => {
  const track = (kind: string, storeId: string | null = null) => guest().rpc('track_view', { p_kind: kind, p_store_id: storeId })

  it('화면을 본 횟수만 날짜별로 센다. 모르는 종류·없는 매장은 세지 않는다', async () => {
    await sql(`delete from public.usage_daily`)
    for (let i = 0; i < 3; i++) await track('lobby')
    await track('lobby', a.storeId)   // 첫 화면은 매장과 상관없이 한 줄
    await track('schedule')
    await track('store', a.storeId)
    await track('store', a.storeId)
    await track('clock', a.storeId)
    await track('store', b.storeId)
    await track('store')                                          // 매장이 없으면 세지 않는다
    await track('store', '00000000-0000-0000-0000-000000000000')   // 없는 매장
    await track('hack', a.storeId)
    expect(await sql(`select kind, store_id, views from public.usage_daily order by kind, views`)).toEqual([
      { kind: 'clock', store_id: a.storeId, views: 1 },
      { kind: 'lobby', store_id: null, views: 4 },
      { kind: 'schedule', store_id: null, views: 1 },
      { kind: 'store', store_id: b.storeId, views: 1 },
      { kind: 'store', store_id: a.storeId, views: 2 },
    ])
    await expect(guest().q(`select * from public.usage_daily`)).rejects.toThrow(/permission denied/)
  })

  it('관리자는 날짜별·매장별 합계를, 매장은 자기 매장의 7일치만 본다', async () => {
    const usage = await admin.rpc<any>('admin_usage')
    expect(usage.days.length).toBe(14)
    expect(usage.days[0]).toEqual({ day: today, lobby: 4, schedule: 1, store: 3, clock: 1 })
    expect(usage.days[1]).toMatchObject({ lobby: 0, store: 0 })
    expect(usage.stores.find((s: any) => s.store_id === a.storeId)).toMatchObject({ store: 2, clock: 1 })
    expect(usage.stores[0].store_id, '많이 본 매장이 먼저').toBe(a.storeId)
    const mine = await a.user.rpc<any[]>('my_usage')
    expect(mine.length).toBe(7)
    expect(mine[6]).toEqual({ day: today, store: 2, clock: 1 })
    expect((await b.user.rpc<any[]>('my_usage'))[6]).toEqual({ day: today, store: 1, clock: 0 })
    await expect(a.user.rpc('admin_usage')).rejects.toThrow(/super admin required/)
    await expect(guest().rpc('my_usage')).rejects.toThrow(/permission denied/)
    await expect(guest().rpc('admin_usage')).rejects.toThrow(/permission denied/)
  })
})

describe('화면 오류 기록', () => {
  const report = (p: Record<string, unknown>, ip?: string) => guest(ip ? { 'cf-connecting-ip': ip } : undefined).rpc('report_error', { p })

  it('같은 오류는 한 줄에 횟수로 쌓이고, 길이는 잘라서 적는다', async () => {
    await sql(`delete from public.client_errors; delete from public.rate_hits`)
    await report({ message: 'TypeError: x is undefined', stack: 'TypeError: x is undefined\n    at Lobby (index.js:1:2)', path: '#/', agent: 'Chrome' })
    await report({ message: 'TypeError: x is undefined', stack: 'TypeError: x is undefined\n    at Lobby (index.js:1:2)', path: '#/schedule', agent: 'Chrome' })
    await report({ message: '' })
    await report({ message: 'y'.repeat(1000), stack: 'z'.repeat(5000), path: 'p'.repeat(500), agent: 'q'.repeat(500) })
    const list = await admin.rpc<any[]>('admin_errors')
    expect(list.length).toBe(2)
    const first = list.find((e) => e.message.startsWith('TypeError'))
    expect(first).toMatchObject({ count: 2, path: '#/schedule' })
    const long = list.find((e) => e.message.startsWith('yyy'))
    expect([long.message.length, long.stack.length, long.path.length, long.agent.length]).toEqual([300, 2000, 200, 120])
    await expect(guest().q(`select * from public.client_errors`)).rejects.toThrow(/permission denied/)
    await expect(a.user.rpc('admin_errors')).rejects.toThrow(/super admin required/)
  })

  it('새 종류의 오류는 한 사람이 하루 20가지까지만 적고, 관리자가 지울 수 있다', async () => {
    await sql(`delete from public.client_errors; delete from public.rate_hits`)
    for (let i = 0; i < 22; i++) await report({ message: `오류 ${i}` }, '203.0.113.11')
    expect((await admin.rpc<any[]>('admin_errors')).length).toBe(20)
    // 다른 사람의 새 오류는 계속 적힌다
    await report({ message: '다른 사람의 오류' }, '198.51.100.40')
    expect((await admin.rpc<any[]>('admin_errors')).length).toBe(21)
    // 이미 적힌 오류는 한도와 상관없이 계속 센다
    await report({ message: '오류 0' }, '203.0.113.11')
    const list = await admin.rpc<any[]>('admin_errors')
    expect(list.find((e) => e.message === '오류 0').count).toBe(2)
    await expect(a.user.rpc('admin_clear_errors')).rejects.toThrow(/super admin required/)
    await admin.rpc('admin_clear_errors', { p_id: list[0].id })
    expect((await admin.rpc<any[]>('admin_errors')).length).toBe(20)
    await admin.rpc('admin_clear_errors')
    expect(await admin.rpc('admin_errors')).toEqual([])
  })

  it('다 합쳐 1000가지가 넘으면 새 종류는 더 적지 않는다 (DB 를 채우지 못하게)', async () => {
    await sql(`delete from public.client_errors; delete from public.rate_hits`)
    await sql(`insert into public.client_errors (fingerprint, message) select 'fp-' || n, '채움 ' || n from generate_series(1, 1000) n`)
    await report({ message: '천한 번째' })
    expect((await sql(`select count(*)::int as n from public.client_errors`))[0].n).toBe(1000)
    // 30일이 지난 것이 빠지면 다시 적힌다
    await sql(`update public.client_errors set last_seen = now() - interval '31 days' where fingerprint = 'fp-1'`)
    await report({ message: '천한 번째' })
    expect((await sql(`select count(*)::int as n from public.client_errors where message = '천한 번째'`))[0].n).toBe(1)
    await sql(`delete from public.client_errors`)
  })
})

describe('최고 관리자 계정 지우기의 앞 단계', () => {
  it('대상을 비활성으로 돌린다. 자기 자신·매장 운영자·없는 계정은 안 되고, 관리자만 부를 수 있다', async () => {
    const meId = await makeUser('super_admin', null)
    const otherId = await makeUser('super_admin', null)
    const me = as(meId)
    await expect(me.rpc('admin_retire_admin', { p_user_id: meId })).rejects.toThrow(/cannot retire yourself/)
    await expect(me.rpc('admin_retire_admin', { p_user_id: a.userId }), '매장 운영자는 이 함수의 대상이 아니다').rejects.toThrow(/admin not found/)
    await expect(a.user.rpc('admin_retire_admin', { p_user_id: otherId })).rejects.toThrow(/super admin required/)
    await expect(guest().rpc('admin_retire_admin', { p_user_id: otherId })).rejects.toThrow(/permission denied/)
    await me.rpc('admin_retire_admin', { p_user_id: otherId })
    expect((await sql(`select is_active from public.users where id = $1`, [otherId]))[0].is_active).toBe(false)
    // 비활성이 된 쪽은 더 이상 아무도 지울 수 없다: 두 관리자가 동시에 서로를 지워도 한 명은 남는다
    await expect(as(otherId).rpc('admin_retire_admin', { p_user_id: meId })).rejects.toThrow(/super admin required/)
    expect((await sql(`select is_active from public.users where id = $1`, [meId]))[0].is_active).toBe(true)
  })

  it('두 관리자가 같은 순간에 서로를 지우면 한쪽만 통과한다', async () => {
    for (let round = 0; round < 5; round++) {
      const x = await makeUser('super_admin', null)
      const y = await makeUser('super_admin', null)
      const results = await Promise.allSettled([
        as(x).rpc('admin_retire_admin', { p_user_id: y }),
        as(y).rpc('admin_retire_admin', { p_user_id: x }),
      ])
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1)
      const left = await sql(`select id from public.users where id = any($1::uuid[]) and is_active`, [[x, y]])
      expect(left.length).toBe(1)
    }
  })
})

describe('반복 게임을 동시에 만들 때', () => {
  it('두 창이 같은 순간에 불러도 실패하지 않고 날짜마다 한 번만 만들어진다', async () => {
    const c = await makeStore('extra-race')
    const { tournament_id } = await makeTournament(c)
    await c.user.q(`update public.tournaments set repeat_days = '{0,1,2,3,4,5,6}', event_date = $2 where id = $1`, [tournament_id, today])
    const results = await Promise.all([c.user.rpc<number>('repeat_materialize'), c.user.rpc<number>('repeat_materialize'), c.user.rpc<number>('repeat_materialize')])
    expect(results.reduce((n, x) => n + x, 0)).toBe(6)
    expect((await children(tournament_id)).length).toBe(6)
  })
})
