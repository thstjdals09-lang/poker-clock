// 좌석 배치: 자리 뽑기·옮기기·탈락·균형·테이블 닫기, 매장 격리, 손님 공개 범위.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
let staff: Actor
let tid = ''
let bTid = ''
afterAll(closeDb)
beforeAll(async () => {
  a = await makeStore('seat-a')
  b = await makeStore('seat-b')
  staff = as(await makeUser('store_staff', a.storeId))
  ;({ tournament_id: tid } = await makeTournament(a))
  ;({ tournament_id: bTid } = await makeTournament(b))
})

interface Player { id: string; name: string; status: string; table: number | null; seat: number | null }
interface Move { name: string; from_table: number; from_seat: number; to_table: number; to_seat: number }
interface Chart { tables: number; size: number; closed: number[]; public: boolean; public_now: boolean; last_moves: { kind: string; table: number | null; by: string; at_ms: number; moves: Move[] } | null; counts: { waiting: number; seated: number; out: number }; players: Player[] }
const chart = (who: Actor = a.user, id = tid) => who.rpc<Chart>('seat_chart', { p_tournament_id: id })
const names = (n: number, prefix = '선수') => Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`)
const perTable = (c: Chart) => {
  const out = new Map<number, number>()
  for (const p of c.players) if (p.status === 'seated') out.set(p.table!, (out.get(p.table!) ?? 0) + 1)
  return out
}
/** 한 자리에 두 사람이 없고, 모두 열린 테이블의 범위 안 자리에 있다 */
function expectValid(c: Chart) {
  const seen = new Set<string>()
  for (const p of c.players) {
    if (p.status !== 'seated') {
      expect([p.table, p.seat]).toEqual([null, null])
      continue
    }
    expect(p.table).toBeGreaterThanOrEqual(1)
    expect(p.table).toBeLessThanOrEqual(c.tables)
    expect(c.closed).not.toContain(p.table)
    expect(p.seat).toBeGreaterThanOrEqual(1)
    expect(p.seat).toBeLessThanOrEqual(c.size)
    const key = `${p.table}-${p.seat}`
    expect(seen.has(key), `겹친 자리 ${key}`).toBe(false)
    seen.add(key)
  }
}

describe('자리 뽑기', () => {
  it('이름을 넣는다: 공백을 다듬고 빈 줄은 건너뛴다', async () => {
    expect(await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['  김 철수  ', '', '   ', '이영희', 'x'.repeat(50)] })).toEqual({ ok: true, added: 3 })
    const c = await chart()
    expect(c.players.map((p) => p.name)).toEqual(['김 철수', '이영희', 'x'.repeat(30)])
    expect(c.counts).toEqual({ waiting: 3, seated: 0, out: 0 })
    expect(await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['', ' '] })).toEqual({ ok: false, error: 'empty' })
    await a.user.rpc('seat_clear', { p_tournament_id: tid })
  })

  it('테이블을 정하기 전이나 자리가 모자라면 뽑지 않는다', async () => {
    await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: names(20) })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: false, error: 'no_tables' })
    expect(await a.user.rpc('seat_setup', { p_tournament_id: tid, p_tables: 2, p_size: 9 })).toEqual({ ok: true })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: false, error: 'no_room', need: 20, room: 18 })
    expect((await chart()).counts).toEqual({ waiting: 20, seated: 0, out: 0 })
    for (const bad of [{ p_tables: 0, p_size: 9 }, { p_tables: 51, p_size: 9 }, { p_tables: 3, p_size: 1 }, { p_tables: 3, p_size: 11 }]) {
      expect(await a.user.rpc('seat_setup', { p_tournament_id: tid, ...bad })).toEqual({ ok: false, error: 'invalid_args' })
    }
  })

  it('모두 앉히면 테이블 인원이 고르고 겹치는 자리가 없다', async () => {
    await a.user.rpc('seat_setup', { p_tournament_id: tid, p_tables: 3, p_size: 9 })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: true, seated: 20 })
    const c = await chart()
    expectValid(c)
    expect(c.counts).toEqual({ waiting: 0, seated: 20, out: 0 })
    expect([...perTable(c).values()].sort()).toEqual([6, 7, 7])
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: false, error: 'nobody' })
  })

  it('늦게 온 사람은 사람이 적은 테이블의 빈 자리에 앉고, 앉아 있던 사람은 그대로다', async () => {
    const before = new Map((await chart()).players.map((p) => [p.id, `${p.table}-${p.seat}`]))
    await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['늦은 사람'] })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: true, seated: 1 })
    const c = await chart()
    expectValid(c)
    expect([...perTable(c).values()].sort()).toEqual([7, 7, 7])
    for (const p of c.players) if (before.has(p.id)) expect(`${p.table}-${p.seat}`).toBe(before.get(p.id))
  })

  it('전체 다시 뽑기는 탈락자를 빼고 처음부터 섞는다', async () => {
    const first = (await chart()).players[0]
    expect(await a.user.rpc('seat_player', { p_player_id: first.id, p_action: 'out' })).toMatchObject({ ok: true })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid, p_all: true })).toEqual({ ok: true, seated: 20 })
    const c = await chart()
    expectValid(c)
    expect(c.counts).toEqual({ waiting: 0, seated: 20, out: 1 })
    expect(c.players.find((p) => p.id === first.id)).toMatchObject({ status: 'out', table: null, seat: null })
    // 되돌리면 앉아 있던 자리가 비어 있을 때 그 자리로, 아니면 대기로 간다 (다시 뽑은 뒤라 어느 쪽일지는 그때그때 다르다)
    expect(await a.user.rpc('seat_player', { p_player_id: first.id, p_action: 'back' })).toMatchObject({ ok: true })
    const after = await chart()
    expect(after.counts.out).toBe(0)
    expect(after.counts.waiting + after.counts.seated).toBe(21)
    if (after.counts.waiting > 0) expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: true, seated: 1 })
    expectValid(await chart())
    expect((await chart()).counts).toEqual({ waiting: 0, seated: 21, out: 0 })
  })
})

describe('자리 옮기기와 탈락', () => {
  it('빈 자리로 옮긴다. 찬 자리·없는 자리·닫힌 테이블로는 옮길 수 없다', async () => {
    const c = await chart()
    const [p, q] = c.players.filter((x) => x.status === 'seated')
    const taken = new Set(c.players.filter((x) => x.table === q.table).map((x) => x.seat))
    const free = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !taken.has(n))!
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: q.table, p_seat: q.seat })).toEqual({ ok: false, error: 'taken' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: 4, p_seat: 1 })).toEqual({ ok: false, error: 'invalid_args' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: 1, p_seat: 10 })).toEqual({ ok: false, error: 'invalid_args' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'fly' })).toEqual({ ok: false, error: 'invalid_args' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: q.table, p_seat: free })).toEqual({ ok: true, table: q.table, seat: free })
    // 자리를 비워 보내면 그 테이블의 빈 자리 아무 데나
    const moved = await a.user.rpc<{ ok: boolean; table: number; seat: number }>('seat_player', { p_player_id: p.id, p_action: 'move', p_table: q.table })
    expect(moved.ok).toBe(true)
    expectValid(await chart())
    // 자리에서 일으켜 대기로
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'wait' })).toMatchObject({ ok: true })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'wait' })).toEqual({ ok: false, error: 'invalid_state' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'back' })).toEqual({ ok: false, error: 'invalid_state' })
    await a.user.rpc('seat_draw', { p_tournament_id: tid })
  })

  it('잘못 넣은 이름은 지운다', async () => {
    await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['오타'] })
    const p = (await chart()).players.find((x) => x.name === '오타')!
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'remove' })).toMatchObject({ ok: true })
    expect((await chart()).players.some((x) => x.name === '오타')).toBe(false)
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'out' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('사람이 앉아 있는 테이블·자리를 없애는 설정은 받지 않는다', async () => {
    expect(await a.user.rpc('seat_setup', { p_tournament_id: tid, p_tables: 2, p_size: 9 })).toEqual({ ok: false, error: 'in_use' })
    expect(await a.user.rpc('seat_setup', { p_tournament_id: tid, p_tables: 3, p_size: 2 })).toEqual({ ok: false, error: 'in_use' })
    expect(await a.user.rpc('seat_setup', { p_tournament_id: tid, p_tables: 4, p_size: 9 })).toEqual({ ok: true })
  })
})

describe('균형 맞추기와 테이블 닫기', () => {
  it('탈락으로 인원이 기울면 많은 테이블에서 적은 테이블로 옮기고, 누구를 옮겼는지 알려 준다', async () => {
    // 4번 테이블은 비어 있다: 21명이 1~3번에 7명씩
    const res = await a.user.rpc<{ ok: boolean; moves: { name: string; from_table: number; to_table: number; to_seat: number }[] }>('seat_balance', { p_tournament_id: tid })
    expect(res.ok).toBe(true)
    const c = await chart()
    expectValid(c)
    const counts = [...perTable(c).values()].sort()
    expect(counts).toEqual([5, 5, 5, 6])
    expect(res.moves.length).toBe(5)
    expect(res.moves.every((m) => m.to_table === 4 && m.from_table !== 4)).toBe(true)
    // 이미 고르면 옮기지 않는다
    expect(await a.user.rpc('seat_balance', { p_tournament_id: tid })).toEqual({ ok: true, moves: [] })
  })

  it('테이블을 닫으면 앉아 있던 사람이 다른 테이블로 옮겨지고, 그 테이블에는 더 앉히지 않는다', async () => {
    const before = (await chart()).players.filter((p) => p.table === 2).map((p) => p.name).sort()
    const res = await a.user.rpc<{ ok: boolean; moves: { name: string; from_table: number; to_table: number }[] }>('seat_table', { p_tournament_id: tid, p_table: 2, p_open: false })
    expect(res.ok).toBe(true)
    expect(res.moves.map((m) => m.name).sort()).toEqual(before)
    expect(res.moves.every((m) => m.from_table === 2 && m.to_table !== 2)).toBe(true)
    const c = await chart()
    expect(c.closed).toEqual([2])
    expectValid(c)
    expect(c.counts.seated).toBe(21)
    expect([...perTable(c).values()].sort()).toEqual([7, 7, 7])
    const p = c.players[0]
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: 2, p_seat: 1 })).toEqual({ ok: false, error: 'invalid_args' })
    await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: names(6, '추가') })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tid })).toEqual({ ok: true, seated: 6 })
    expectValid(await chart())
    // 남은 자리보다 사람이 많은 테이블은 닫을 수 없다 (27명, 테이블 셋에 자리 27개)
    expect(await a.user.rpc('seat_table', { p_tournament_id: tid, p_table: 1, p_open: false })).toEqual({ ok: false, error: 'no_room', need: 9, room: 0 })
    expect((await chart()).closed).toEqual([2])
    // 다시 열기
    expect(await a.user.rpc('seat_table', { p_tournament_id: tid, p_table: 2, p_open: true })).toEqual({ ok: true, moves: [] })
    expect((await chart()).closed).toEqual([])
    expect(await a.user.rpc('seat_table', { p_tournament_id: tid, p_table: 9, p_open: false })).toEqual({ ok: false, error: 'invalid_args' })
  })

  it('게임당 300명까지', async () => {
    const { tournament_id } = await makeTournament(a)
    expect(await a.user.rpc('seat_add', { p_tournament_id: tournament_id, p_names: names(300) })).toEqual({ ok: true, added: 300 })
    expect(await a.user.rpc('seat_add', { p_tournament_id: tournament_id, p_names: ['하나 더'] })).toEqual({ ok: false, error: 'too_many' })
    await a.user.rpc('seat_setup', { p_tournament_id: tournament_id, p_tables: 34, p_size: 9 })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: tournament_id })).toEqual({ ok: true, seated: 300 })
    const c = await chart(a.user, tournament_id)
    expectValid(c)
    const counts = [...perTable(c).values()]
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
    // 게임을 지우면 참가자도 함께 지워진다
    await a.user.q(`delete from public.tournaments where id = $1`, [tournament_id])
    expect((await sql(`select count(*)::int as n from public.seat_players where tournament_id = $1`, [tournament_id]))[0].n).toBe(0)
  })
})

describe('권한과 공개 범위', () => {
  it('직원도 좌석을 진행한다. 공개 켜기와 전체 비우기는 운영자만', async () => {
    expect((await chart(staff)).counts.seated).toBe(27)
    expect(await staff.rpc('seat_add', { p_tournament_id: tid, p_names: ['직원이 넣음'] })).toEqual({ ok: true, added: 1 })
    const p = (await chart(staff)).players.find((x) => x.name === '직원이 넣음')!
    expect(await staff.rpc('seat_player', { p_player_id: p.id, p_action: 'remove' })).toMatchObject({ ok: true })
    expect((await staff.rpc<{ ok: boolean }>('seat_balance', { p_tournament_id: tid })).ok).toBe(true)
    await expect(staff.rpc('seat_set_public', { p_tournament_id: tid, p_public: true })).rejects.toThrow(/store operator required/)
    await expect(staff.rpc('seat_clear', { p_tournament_id: tid })).rejects.toThrow(/store operator required/)
    expect((await sql(`select count(*)::int as n from public.seat_players where tournament_id = $1`, [tid]))[0].n).toBe(27)
    // 되돌릴 수 없는 일은 직원이 하지 못한다: 전체 다시 뽑기, 앉은 사람·탈락자의 이름 지우기
    const before = (await chart()).players.map((x) => `${x.id}:${x.table}-${x.seat}`)
    expect(await staff.rpc('seat_draw', { p_tournament_id: tid, p_all: true })).toEqual({ ok: false, error: 'forbidden' })
    const seated = (await chart()).players.find((x) => x.status === 'seated')!
    expect(await staff.rpc('seat_player', { p_player_id: seated.id, p_action: 'remove' })).toEqual({ ok: false, error: 'forbidden' })
    expect((await chart()).players.map((x) => `${x.id}:${x.table}-${x.seat}`)).toEqual(before)
    // 직원도 테이블을 직접 읽을 수 없다 (읽기도 함수로만)
    await expect(staff.q(`select * from public.seat_players`)).rejects.toThrow(/permission denied/)
    await expect(staff.q(`select * from public.seat_settings`)).rejects.toThrow(/permission denied/)
  })

  it('다른 매장과 손님은 읽지도 바꾸지도 못한다', async () => {
    const p = (await chart()).players[0]
    expect(await chart(b.user)).toBeNull()
    await expect(b.user.q(`select * from public.seat_players`)).rejects.toThrow(/permission denied/)
    await expect(b.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['침입'] })).rejects.toThrow(/tournament not found/)
    await expect(b.user.rpc('seat_draw', { p_tournament_id: tid, p_all: true })).rejects.toThrow(/tournament not found/)
    await expect(b.user.rpc('seat_setup', { p_tournament_id: tid, p_tables: 1, p_size: 2 })).rejects.toThrow(/tournament not found/)
    await expect(b.user.rpc('seat_balance', { p_tournament_id: tid })).rejects.toThrow(/tournament not found/)
    await expect(b.user.rpc('seat_table', { p_tournament_id: tid, p_table: 1, p_open: false })).rejects.toThrow(/tournament not found/)
    await expect(b.user.rpc('seat_clear', { p_tournament_id: tid })).rejects.toThrow(/tournament not found/)
    await expect(b.user.rpc('seat_set_public', { p_tournament_id: tid, p_public: true })).rejects.toThrow(/tournament not found/)
    for (const action of ['move', 'wait', 'out', 'back', 'remove']) {
      expect(await b.user.rpc('seat_player', { p_player_id: p.id, p_action: action, p_table: 1, p_seat: 1 }), action).toEqual({ ok: false, error: 'not_found' })
    }
    // 테이블 수·닫은 테이블도 함수로만 바꾼다. 운영자가 직접 고쳐 "앉은 사람이 있는 테이블은 없앨 수 없다"를 건너뛸 수 없다
    await expect(a.user.q(`select * from public.seat_settings`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.seat_settings set seat_tables = 1`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.seat_settings set seat_closed = '{1,2,3}'`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`update public.tournaments set seat_tables = 1 where id = $1`, [tid])).rejects.toThrow(/seat_tables/)
    // 테이블은 함수로만 바꾼다: 자기 매장 것도 직접 고칠 수 없다
    await expect(a.user.q(`update public.seat_players set name = 'hacked'`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.seat_players (store_id, tournament_id, name) values ($1, $2, 'x')`, [a.storeId, tid])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`delete from public.seat_players`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`select * from public.seat_players`)).rejects.toThrow(/permission denied/)
    for (const fn of ['seat_chart', 'seat_balance', 'seat_clear']) {
      await expect(guest().rpc(fn, { p_tournament_id: tid })).rejects.toThrow(/permission denied/)
    }
    const admin = as(await makeUser('super_admin', null))
    await expect(admin.q(`select * from public.seat_players`)).rejects.toThrow(/permission denied/)
    await expect(admin.rpc('seat_chart', { p_tournament_id: tid })).rejects.toThrow(/store account required/)
    expect((await chart()).counts.seated).toBe(27)
    expect((await chart(b.user, bTid)).counts).toEqual({ waiting: 0, seated: 0, out: 0 })
  })

  it('손님은 매장이 공개를 켠 공개 게임의 좌석표만 본다. 앉은 사람의 이름·자리만 내려간다', async () => {
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    const c = await chart()
    const outOne = c.players[0]
    await a.user.rpc('seat_player', { p_player_id: outOne.id, p_action: 'out' })
    await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['대기자'] })
    await a.user.rpc('seat_set_public', { p_tournament_id: tid, p_public: true })

    const pub = await guest().rpc<Record<string, any>>('public_seats', { p_tournament_id: tid })
    expect(pub.store).toEqual({ name: 'seat-a 매장', slug: a.slug })
    // 손님에게는 앉은 인원만 간다. 대기·탈락 인원, 닫은 테이블, 마지막 이동 기록은 가지 않는다
    expect(Object.keys(pub).sort()).toEqual(['counts', 'name', 'players', 'size', 'store', 'tables', 'tournament_id'])
    expect(pub.counts).toEqual({ seated: 26 })
    expect(pub.players.length).toBe(26)
    expect(Object.keys(pub.players[0]).sort()).toEqual(['name', 'seat', 'table'])
    const shown = pub.players.map((p: { name: string }) => p.name)
    expect(shown).not.toContain(outOne.name)
    expect(shown).not.toContain('대기자')
    // 클락 화면이 받는 값에 공개 여부가 들어간다 (좌석표 링크용)
    const [{ clock_id }] = await sql<{ clock_id: string }>(`select id as clock_id from public.tournament_clocks where tournament_id = $1`, [tid])
    const detail = async () => (await guest().rpc<Record<string, unknown>[]>('public_clocks', { p_ids: [clock_id] }))[0]
    expect((await detail()).seat_public).toBe(true)
    expect((await chart()).public_now).toBe(true)
    // 목록용 응답에는 넣지 않는다 (게임 정보 창에서만 쓴다)
    const listed = JSON.stringify(await guest().rpc('public_store', { p_slug: a.slug }))
    expect(listed).toContain(clock_id)
    expect(listed).not.toContain('seat_public')

    // 게임을 비공개로 돌리거나, 보관하거나, 매장이 꺼지면 좌석표도 닫힌다
    await a.user.q(`update public.tournaments set is_public = false where id = $1`, [tid])
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    await a.user.q(`update public.tournaments set is_public = true, archived_at = now() where id = $1`, [tid])
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    await a.user.q(`update public.tournaments set archived_at = null where id = $1`, [tid])
    await sql(`update public.stores set is_active = false where id = $1`, [a.storeId])
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    await sql(`update public.stores set is_active = true where id = $1`, [a.storeId])
    expect((await guest().rpc<Record<string, any>>('public_seats', { p_tournament_id: tid })).players.length).toBe(26)

    // 클락 공개 기준과 같다: 목록에서 내린 매장, 클락을 모두 숨긴 게임의 좌석표는 id 를 알아도 열리지 않는다
    await sql(`update public.stores set is_listed = false where id = $1`, [a.storeId])
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    await sql(`update public.stores set is_listed = true where id = $1`, [a.storeId])
    await sql(`update public.tournament_clocks set is_hidden = true where tournament_id = $1`, [tid])
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    await sql(`update public.tournament_clocks set is_hidden = false where tournament_id = $1`, [tid])
    expect((await guest().rpc<Record<string, any>>('public_seats', { p_tournament_id: tid })).players.length).toBe(26)

    // 만료: 게임이 손님 목록에서 내려갈 만큼 지나면 좌석표도 닫힌다 (이름이 끝없이 공개되지 않는다)
    await sql(`update public.tournaments set start_at = now() - interval '7 hours' where id = $1`, [tid])
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
    expect((await detail()).seat_public).toBe(false)
    // 매장 계정은 그대로 읽고, 공개를 켰지만 지금은 손님에게 보이지 않는다는 것을 안다
    expect((await chart()).counts.seated).toBe(26)
    expect(await chart()).toMatchObject({ public: true, public_now: false })
    await sql(`update public.tournaments set start_at = now() - interval '5 hours' where id = $1`, [tid])
    expect((await guest().rpc<Record<string, any>>('public_seats', { p_tournament_id: tid })).players.length).toBe(26)
    await sql(`update public.tournaments set start_at = null where id = $1`, [tid])
    await a.user.rpc('seat_set_public', { p_tournament_id: tid, p_public: false })
    expect(await guest().rpc('public_seats', { p_tournament_id: tid })).toBeNull()
  })

  it('전체 비우기는 참가자를 모두 지우고 닫은 테이블을 다시 연다', async () => {
    const res = await a.user.rpc<{ ok: boolean; moves: Move[] }>('seat_table', { p_tournament_id: tid, p_table: 4, p_open: false })
    expect(res.ok).toBe(true)
    const n = (await chart()).players.length
    expect(n).toBe(27 + 1)
    expect(await a.user.rpc('seat_clear', { p_tournament_id: tid })).toBe(n)
    const c = await chart()
    expect(c.players).toEqual([])
    expect(c.closed).toEqual([])
    expect(c.last_moves).toBeNull()
    expect(c.tables).toBe(4)
  })

  it('바뀌면 운영 화면에 알린다', async () => {
    const since = (await sql<{ now: string }>(`select now()::text as now`))[0].now
    await a.user.rpc('seat_add', { p_tournament_id: tid, p_names: ['신호 시험'] })
    const sent = await sql<{ topic: string; event: string; payload: Record<string, unknown> }>(
      `select topic, event, payload from realtime.messages where inserted_at >= $1::timestamptz and payload ->> 't' = 'seat_players'`, [since])
    expect(sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ topic: `ops:${a.storeId}`, event: 'change', payload: { t: 'seat_players', id: tid } })
  })
})

describe('잘못 눌렀을 때와 기록', () => {
  let t2 = ''
  let clock2 = ''
  beforeAll(async () => {
    ;({ tournament_id: t2, clock_id: clock2 } = await makeTournament(a))
    await a.user.rpc('seat_setup', { p_tournament_id: t2, p_tables: 2, p_size: 3 })
    await a.user.rpc('seat_add', { p_tournament_id: t2, p_names: names(5, '회원') })
    await a.user.rpc('seat_draw', { p_tournament_id: t2 })
  })
  const c2 = (who: Actor = a.user) => chart(who, t2)

  it('탈락을 되돌리면 앉아 있던 자리로 돌아간다. 그 자리에 다른 사람이 앉았으면 대기로 간다', async () => {
    const p = (await c2()).players.find((x) => x.status === 'seated')!
    await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'out' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'back' })).toEqual({ ok: true, table: p.table, seat: p.seat })
    expect((await c2()).players.find((x) => x.id === p.id)).toMatchObject({ status: 'seated', table: p.table, seat: p.seat })

    await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'out' })
    const other = (await c2()).players.find((x) => x.status === 'seated' && x.id !== p.id)!
    expect(await a.user.rpc('seat_player', { p_player_id: other.id, p_action: 'move', p_table: p.table, p_seat: p.seat })).toMatchObject({ ok: true })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'back' })).toEqual({ ok: true, table: null, seat: null })
    expect((await c2()).players.find((x) => x.id === p.id)).toMatchObject({ status: 'waiting', table: null, seat: null })
    // 앉아 있던 테이블이 닫혔거나 자리 수를 줄여 그 자리가 없어졌으면 대기로 간다
    const q = (await c2()).players.find((x) => x.status === 'seated' && x.table === 2)!
    await a.user.rpc('seat_player', { p_player_id: q.id, p_action: 'out' })
    const others = (await c2()).players.filter((x) => x.status === 'seated' && x.table === 2)
    for (const o of others) await a.user.rpc('seat_player', { p_player_id: o.id, p_action: 'wait' })
    expect((await a.user.rpc<{ ok: boolean }>('seat_table', { p_tournament_id: t2, p_table: 2, p_open: false })).ok).toBe(true)
    expect(await a.user.rpc('seat_player', { p_player_id: q.id, p_action: 'back' })).toEqual({ ok: true, table: null, seat: null })
    await a.user.rpc('seat_table', { p_tournament_id: t2, p_table: 2, p_open: true })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: t2 })).toMatchObject({ ok: true })
    // 전체 다시 뽑기 뒤에는 옛 자리로 돌아가지 않는다 (다시 뽑기 전의 자리는 뜻이 없다)
    const r = (await c2()).players.find((x) => x.status === 'seated')!
    await a.user.rpc('seat_player', { p_player_id: r.id, p_action: 'out' })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: t2, p_all: true })).toMatchObject({ ok: true })
    expect(await a.user.rpc('seat_player', { p_player_id: r.id, p_action: 'back' })).toEqual({ ok: true, table: null, seat: null })
    expect(await a.user.rpc('seat_draw', { p_tournament_id: t2 })).toEqual({ ok: true, seated: 1 })
    expect((await c2()).counts).toEqual({ waiting: 0, seated: 5, out: 0 })
    // 탈락한 사람은 옮길 수 없다
    await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'out' })
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: 1 })).toEqual({ ok: false, error: 'invalid_state' })
    // 운영자는 탈락자·앉은 사람의 이름도 지울 수 있다
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'remove' })).toMatchObject({ ok: true })
    expectValid(await c2())
  })

  it('꽉 찬 테이블에서 같은 테이블의 "아무 자리"로 옮기면 지금 자리 그대로다', async () => {
    await a.user.rpc('seat_add', { p_tournament_id: t2, p_names: ['회원06', '회원07'] })
    await a.user.rpc('seat_draw', { p_tournament_id: t2 })
    const c = await c2()
    expect(c.counts.seated).toBe(6)
    const p = c.players[0]
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: p.table })).toEqual({ ok: true, table: p.table, seat: p.seat })
    // 다른 꽉 찬 테이블로는 갈 수 없다
    const otherTable = p.table === 1 ? 2 : 1
    expect(await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'move', p_table: otherTable })).toEqual({ ok: false, error: 'taken' })
  })

  it('균형 맞추기·테이블 닫기로 옮긴 사람은 기록으로 남아 다시 볼 수 있다', async () => {
    const seated = (await c2()).players.filter((x) => x.table === 2)
    for (const p of seated) await a.user.rpc('seat_player', { p_player_id: p.id, p_action: 'out' })
    const res = await staff.rpc<{ ok: boolean; moves: Move[] }>('seat_balance', { p_tournament_id: t2 })
    expect(res.moves.length).toBe(1)
    const c = await c2()
    expect(c.last_moves).toMatchObject({ kind: 'balance', table: null, moves: res.moves })
    expect(c.last_moves!.by).not.toBe('')
    expect(c.last_moves!.at_ms).toBeGreaterThan(Date.now() - 60_000)
    // 옮길 사람이 없으면 기록은 그대로다
    expect(await a.user.rpc('seat_balance', { p_tournament_id: t2 })).toEqual({ ok: true, moves: [] })
    expect((await c2()).last_moves).toMatchObject({ kind: 'balance' })
    const closed = await a.user.rpc<{ ok: boolean; moves: Move[] }>('seat_table', { p_tournament_id: t2, p_table: 2, p_open: false })
    expect(closed.moves.length).toBe(1)
    expect((await c2()).last_moves).toMatchObject({ kind: 'close', table: 2, moves: closed.moves })
    // 손님에게는 가지 않는다
    await a.user.rpc('seat_set_public', { p_tournament_id: t2, p_public: true })
    expect(Object.keys(await guest().rpc<Record<string, unknown>>('public_seats', { p_tournament_id: t2 }))).not.toContain('last_moves')
    await a.user.rpc('seat_set_public', { p_tournament_id: t2, p_public: false })
    await a.user.rpc('seat_table', { p_tournament_id: t2, p_table: 2, p_open: true })
  })

  it('보이지 않는 글자만 있는 이름은 넣지 않는다', async () => {
    const res = await a.user.rpc('seat_add', { p_tournament_id: t2, p_names: ['\u200B', '\u200B \uFEFF', '\u3164\u3164', '\u00A0\u2066\u00AD', '가\u200B나', '탭\t이름', '줄\n바꿈'] })
    expect(res).toEqual({ ok: true, added: 3 })
    const added = (await c2()).players.filter((x) => x.status === 'waiting').map((x) => x.name)
    expect(added).toEqual(['가나', '탭 이름', '줄 바꿈'])
    expect(await a.user.rpc('seat_add', { p_tournament_id: t2, p_names: Array.from({ length: 1001 }, () => 'x') })).toEqual({ ok: false, error: 'too_many' })
  })

  it('테이블을 정하거나 닫아도 클락 화면을 깨우지 않는다. 손님 공개를 바꿀 때만 깨운다', async () => {
    const rev = async () => (await sql<{ meta_rev: number }>(`select meta_rev from public.tournament_clocks where id = $1`, [clock2]))[0].meta_rev
    const before = await rev()
    await a.user.rpc('seat_setup', { p_tournament_id: t2, p_tables: 3, p_size: 3 })
    await a.user.rpc('seat_table', { p_tournament_id: t2, p_table: 3, p_open: false })
    await a.user.rpc('seat_table', { p_tournament_id: t2, p_table: 3, p_open: true })
    await a.user.rpc('seat_draw', { p_tournament_id: t2 })
    await a.user.rpc('seat_balance', { p_tournament_id: t2 })
    expect(await rev()).toBe(before)
    await a.user.rpc('seat_set_public', { p_tournament_id: t2, p_public: true })
    const on = await rev()
    expect(on).toBeGreaterThan(before)
    // 같은 값으로 다시 켜면 아무 일도 없다
    await a.user.rpc('seat_set_public', { p_tournament_id: t2, p_public: true })
    expect(await rev()).toBe(on)
    await a.user.rpc('seat_set_public', { p_tournament_id: t2, p_public: false })
  })
})

describe('동시에 눌러도 자리가 겹치지 않는다', () => {
  let t3 = ''
  beforeAll(async () => {
    ;({ tournament_id: t3 } = await makeTournament(a))
    await a.user.rpc('seat_setup', { p_tournament_id: t3, p_tables: 3, p_size: 6 })
    await a.user.rpc('seat_add', { p_tournament_id: t3, p_names: names(12, '동시') })
  })
  const c3 = () => chart(a.user, t3)
  const total = (c: Chart) => c.counts.waiting + c.counts.seated + c.counts.out

  it('자리 뽑기를 두 화면에서 함께 눌러도 한 사람이 두 번 앉지 않는다', async () => {
    const results = await Promise.all([a.user, staff, a.user].map((who) => who.rpc<{ ok: boolean; seated?: number; error?: string }>('seat_draw', { p_tournament_id: t3 })))
    expect(results.filter((r) => r.ok).map((r) => r.seated)).toEqual([12])
    expect(results.filter((r) => !r.ok).map((r) => r.error)).toEqual(['nobody', 'nobody'])
    const c = await c3()
    expectValid(c)
    expect(c.counts).toEqual({ waiting: 0, seated: 12, out: 0 })
    expect([...perTable(c).values()].sort()).toEqual([4, 4, 4])
  })

  it('두 사람을 같은 자리로 함께 옮기면 한 명만 앉는다', async () => {
    const c = await c3()
    const one = c.players.filter((x) => x.table === 1)
    const taken = new Set(c.players.filter((x) => x.table === 3).map((x) => x.seat))
    const free = [1, 2, 3, 4, 5, 6].find((n) => !taken.has(n))!
    const results = await Promise.all([
      a.user.rpc<{ ok: boolean; error?: string }>('seat_player', { p_player_id: one[0].id, p_action: 'move', p_table: 3, p_seat: free }),
      staff.rpc<{ ok: boolean; error?: string }>('seat_player', { p_player_id: one[1].id, p_action: 'move', p_table: 3, p_seat: free }),
    ])
    expect(results.filter((r) => r.ok).length).toBe(1)
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, error: 'taken' })
    const after = await c3()
    expectValid(after)
    expect(total(after)).toBe(12)
  })

  it('균형 맞추기·테이블 닫기·탈락이 함께 돌아도 좌석표가 어긋나지 않는다', async () => {
    const c = await c3()
    const victims = c.players.filter((x) => x.table === 2).slice(0, 2)
    const results = await Promise.allSettled([
      a.user.rpc('seat_balance', { p_tournament_id: t3 }),
      staff.rpc('seat_table', { p_tournament_id: t3, p_table: 1, p_open: false }),
      a.user.rpc('seat_player', { p_player_id: victims[0].id, p_action: 'out' }),
      staff.rpc('seat_player', { p_player_id: victims[1].id, p_action: 'out' }),
      staff.rpc('seat_balance', { p_tournament_id: t3 }),
    ])
    expect(results.filter((r) => r.status === 'rejected')).toEqual([])
    const after = await c3()
    expectValid(after)
    expect(total(after)).toBe(12)
    expect(after.counts.out).toBe(2)
    expect(after.closed).toEqual([1])
    expect(after.players.some((x) => x.table === 1)).toBe(false)
  })
})
