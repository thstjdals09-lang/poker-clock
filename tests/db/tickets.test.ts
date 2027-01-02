// 티켓: 발부·참가·회원에게 보내기(상금 포함)·취소, 매장 격리, 권한, 장부.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
let staff: Actor
let admin: Actor
let tid = ''
let clockId = ''
let bTid = ''
afterAll(closeDb)
beforeAll(async () => {
  a = await makeStore('tk-a')
  b = await makeStore('tk-b')
  staff = as(await makeUser('store_staff', a.storeId))
  admin = as(await makeUser('super_admin', null))
  ;({ tournament_id: tid, clock_id: clockId } = await makeTournament(a, { is_public: true }))
  ;({ tournament_id: bTid } = await makeTournament(b))
})

interface Res { ok: boolean; error?: string; [key: string]: unknown }
interface Member { id: string; name: string; memo: string; balance: number }
interface Entry { id: string; member_id: string | null; name: string | null; balance: number | null; source: string; cost: number; by: string; canceled: boolean }
interface Send { id: string; member_id: string; name: string; count: number; memo: string; by: string; canceled: boolean }
interface Desk { tournament_id: string; name: string; ticket_cost: number; entries: number; stock: number; used: number; prize_given: number; list: Entry[]; prizes: Send[] }
interface Found { stock: number; total: number; held: number; members: Member[] }
interface LedgerRow { id: number; kind: string; store_id: string; member_id: string | null; member_name: string; tournament_name: string; stock_delta: number; member_delta: number; stock_after: number; member_after: number | null; actor: string; actor_role: string; memo: string }
interface StoreSum { id: string; stock: number; members: number; held: number; issued: number; revoked: number; used: number; prize: number; sent: number; week_sent: number; week_cancels: number; odd_prizes: number; ok: boolean }

const desk = (who: Actor = a.user, id = tid) => who.rpc<Desk | null>('ticket_desk', { p_tournament_id: id })
const find = (q = '', who: Actor = a.user) => who.rpc<Found>('ticket_member_search', { p_query: q })
const add = async (name: string, memo = '', who: Actor = a.user) => {
  const r = await who.rpc<Res & { member: Member }>('ticket_member_add', { p_name: name, p_memo: memo })
  expect(r.ok, `${name}: ${r.error}`).toBe(true)
  return r.member
}
const enter = (member: string | null, source: 'member' | 'stock', who: Actor = a.user, again = false, id = tid) =>
  who.rpc<Res & { entry_id: string; entries: number }>('ticket_enter', { p_tournament_id: id, p_member_id: member, p_source: source, p_again: again })
/** 회원에게 티켓 보내기. 게임을 붙이면 그 게임의 상금 */
const send = (member: string, count: number, game: string | null = null, memo = '', who: Actor = a.user) =>
  who.rpc<Res & { send_id: string }>('ticket_send', { p_member_id: member, p_count: count, p_tournament_id: game, p_memo: memo })
const sends = (who: Actor = a.user) => who.rpc<Send[]>('ticket_send_list', {})
const issue = (storeId: string, count: number, memo = '') => admin.rpc<Res>('admin_ticket_issue', { p_store_id: storeId, p_count: count, p_memo: memo })
const ledger = async (args: Record<string, unknown> = {}) =>
  admin.rpc<{ rows: LedgerRow[]; more: boolean }>('admin_ticket_ledger', { p_store_id: a.storeId, ...args })
const summary = async (storeId = a.storeId) =>
  (await admin.rpc<{ stores: StoreSum[] }>('admin_tickets')).stores.find((s) => s.id === storeId)!
const entriesOf = async (id = tid) => (await sql<{ entries: number | null }>(`select entries from public.tournaments where id = $1`, [id]))[0].entries

describe('발부와 회수', () => {
  it('최고 관리자만 발부·회수·장부 읽기를 할 수 있다', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['admin_ticket_issue', { p_store_id: a.storeId, p_count: 10 }],
      ['admin_ticket_revoke', { p_store_id: a.storeId, p_count: 1 }],
      ['admin_tickets', {}],
      ['admin_ticket_ledger', {}],
      ['admin_ticket_members', { p_store_id: a.storeId }],
    ]
    for (const [fn, args] of calls) {
      await expect(guest().rpc(fn, args), `손님 ${fn}`).rejects.toThrow(/permission denied/)
      await expect(a.user.rpc(fn, args), `운영자 ${fn}`).rejects.toThrow(/super admin required/)
      await expect(staff.rpc(fn, args), `직원 ${fn}`).rejects.toThrow(/super admin required/)
    }
    expect((await summary()).stock).toBe(0)
  })

  it('발부하면 매장 재고가 늘고 장부에 남는다', async () => {
    expect(await issue(a.storeId, 0)).toEqual({ ok: false, error: 'invalid_args' })
    expect(await issue(a.storeId, 100001)).toEqual({ ok: false, error: 'invalid_args' })
    await expect(issue('00000000-0000-0000-0000-000000000000', 5)).rejects.toThrow(/store not found/)
    expect(await issue(a.storeId, 30, '  1월 첫 발부  ')).toEqual({ ok: true, stock: 30 })
    const { rows } = await ledger()
    expect(rows[0]).toMatchObject({ kind: 'issue', stock_delta: 30, member_delta: 0, stock_after: 30, member_after: null, actor_role: 'admin', memo: '1월 첫 발부' })
  })

  it('가진 것보다 많이 회수할 수 없다', async () => {
    expect(await admin.rpc('admin_ticket_revoke', { p_store_id: a.storeId, p_count: 31 })).toEqual({ ok: false, error: 'no_stock', need: 31, have: 30 })
    expect(await admin.rpc('admin_ticket_revoke', { p_store_id: a.storeId, p_count: 10, p_memo: '정정' })).toEqual({ ok: true, stock: 20 })
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'revoke', stock_delta: -10, stock_after: 20, memo: '정정' })
    expect(await summary()).toMatchObject({ stock: 20, issued: 30, revoked: 10, used: 0, held: 0, ok: true })
  })
})

describe('회원', () => {
  it('이름을 다듬어 넣고, 같은 이름은 띄어쓰기·대소문자가 달라도 하나다', async () => {
    const m = await add('  Poker   왕 ', ' 뒷자리 1234 ', staff)
    expect(m).toMatchObject({ name: 'Poker 왕', memo: '뒷자리 1234', balance: 0 })
    expect(await a.user.rpc('ticket_member_add', { p_name: 'poker왕' })).toMatchObject({ ok: false, error: 'exists', member: { id: m.id } })
    expect(await a.user.rpc('ticket_member_add', { p_name: ' \u200B ' })).toEqual({ ok: false, error: 'empty' })
    expect((await add('x'.repeat(40))).name).toBe('x'.repeat(20))
  })

  it('이름 일부나 메모로 찾는다. 딱 맞는 이름이 먼저 나온다', async () => {
    await add('왕')
    await add('포커왕자')
    const r = await find('왕', staff)
    expect(r.members.map((m) => m.name)).toEqual(['왕', '포커왕자', 'Poker 왕'])
    expect((await find('1234')).members.map((m) => m.name)).toEqual(['Poker 왕'])
    expect((await find('POKER 왕')).members[0].name).toBe('Poker 왕')
    expect((await find('없는이름')).members).toEqual([])
    expect((await find('')).total).toBe(4)
  })

  it('다른 매장의 회원은 보이지 않고, 같은 이름을 따로 만들 수 있다', async () => {
    expect((await find('', b.user)).members).toEqual([])
    const other = await add('왕', '', b.user)
    const mine = (await find('왕')).members[0]
    expect(other.id).not.toBe(mine.id)
    expect((await find('', b.user)).total).toBe(1)
  })

  it('이름 고치기는 운영자만 하고 장부에 남는다', async () => {
    const m = (await find('포커왕자')).members[0]
    await expect(staff.rpc('ticket_member_update', { p_member_id: m.id, p_name: '포커공주', p_memo: '' })).rejects.toThrow(/store operator required/)
    await expect(b.user.rpc('ticket_member_update', { p_member_id: m.id, p_name: '포커공주', p_memo: '' })).resolves.toEqual({ ok: false, error: 'no_member' })
    expect(await a.user.rpc('ticket_member_update', { p_member_id: m.id, p_name: '왕', p_memo: '' })).toEqual({ ok: false, error: 'exists' })
    expect(await a.user.rpc('ticket_member_update', { p_member_id: m.id, p_name: '포커공주', p_memo: '단골' })).toEqual({ ok: true })
    expect((await find('포커공주')).members[0]).toMatchObject({ id: m.id, memo: '단골' })
    expect((await ledger({ p_kind: 'rename' })).rows[0]).toMatchObject({ member_id: m.id, member_name: '포커공주', memo: '포커왕자 → 포커공주 · 메모: (없음) → 단골', stock_delta: 0, member_delta: 0, actor_role: 'operator' })
    // 메모(같은 이름을 가려내는 값)만 바꿔도 남는다. 바뀐 것이 없으면 적지 않는다
    await a.user.rpc('ticket_member_update', { p_member_id: m.id, p_name: '포커공주', p_memo: '' })
    expect((await ledger({ p_kind: 'rename' })).rows[0].memo).toBe('메모: 단골 → (없음)')
    await a.user.rpc('ticket_member_update', { p_member_id: m.id, p_name: '포커공주', p_memo: '' })
    expect((await ledger({ p_kind: 'rename' })).rows).toHaveLength(2)
  })

  it('기록이 없는 회원만 지울 수 있다', async () => {
    const m = await add('잘못만든회원')
    await expect(staff.rpc('ticket_member_remove', { p_member_id: m.id })).rejects.toThrow(/store operator required/)
    expect(await b.user.rpc('ticket_member_remove', { p_member_id: m.id })).toEqual({ ok: false, error: 'no_member' })
    expect(await a.user.rpc('ticket_member_remove', { p_member_id: m.id })).toEqual({ ok: true })
    // 이름을 고친 기록이 있는 회원은 지울 수 없다
    const renamed = (await find('포커공주')).members[0]
    expect(await a.user.rpc('ticket_member_remove', { p_member_id: renamed.id })).toEqual({ ok: false, error: 'has_history' })
  })
})

describe('참가 등록', () => {
  let king: Member
  let queen: Member

  beforeAll(async () => {
    king = (await find('Poker 왕')).members[0]
    queen = (await find('포커공주')).members[0]
  })

  it('참가 티켓 수는 운영자만 정한다. 정하기 전에는 참가를 받지 않는다', async () => {
    expect(await enter(null, 'stock')).toEqual({ ok: false, error: 'not_ticket_event' })
    await expect(staff.rpc('ticket_setup', { p_tournament_id: tid, p_cost: 2 })).rejects.toThrow(/store operator required/)
    await expect(b.user.rpc('ticket_setup', { p_tournament_id: tid, p_cost: 2 })).rejects.toThrow(/tournament not found/)
    expect(await a.user.rpc('ticket_setup', { p_tournament_id: tid, p_cost: 101 })).toEqual({ ok: false, error: 'invalid_args' })
    expect(await a.user.rpc('ticket_setup', { p_tournament_id: tid, p_cost: 2 })).toEqual({ ok: true })
    expect((await desk())!.ticket_cost).toBe(2)
    // 손님 화면의 게임 정보에도 내려간다
    const [pub] = await guest().rpc<Record<string, unknown>[]>('public_clocks', { p_ids: [clockId] })
    expect(pub.ticket_cost).toBe(2)
  })

  it('카운터 참가: 매장 재고에서 쓰이고 엔트리가 오른다 (직원도 할 수 있다)', async () => {
    expect(await enter(null, 'stock', staff)).toMatchObject({ ok: true, entries: 1 })
    expect(await enter(king.id, 'stock', staff)).toMatchObject({ ok: true, entries: 2 })
    const d = (await desk(staff))!
    expect(d).toMatchObject({ stock: 16, entries: 2, used: 4, prize_given: 0 })
    expect(d.list.map((e) => [e.name, e.source, e.cost, e.canceled])).toEqual([['Poker 왕', 'stock', 2, false], [null, 'stock', 2, false]])
    expect(await entriesOf()).toBe(2)
    const { rows } = await ledger()
    expect(rows[0]).toMatchObject({ kind: 'entry_stock', member_id: king.id, member_name: 'Poker 왕', tournament_name: '시험 게임', stock_delta: -2, member_delta: 0, stock_after: 16, member_after: 0, actor_role: 'staff' })
    expect(rows[1]).toMatchObject({ kind: 'entry_stock', member_id: null, stock_after: 18, member_after: null })
  })

  it('이미 참가한 회원은 다시 참가로 확인해야 들어간다', async () => {
    expect(await enter(king.id, 'stock')).toEqual({ ok: false, error: 'already_entered' })
    expect(await enter(king.id, 'stock', a.user, true)).toMatchObject({ ok: true, entries: 3 })
    expect((await desk())!.stock).toBe(14)
  })

  it('잘못된 요청과 없는 회원', async () => {
    expect(await enter(null, 'member')).toEqual({ ok: false, error: 'invalid_args' })
    expect(await a.user.rpc('ticket_enter', { p_tournament_id: tid, p_member_id: null, p_source: 'gift' })).toEqual({ ok: false, error: 'invalid_args' })
    expect(await enter('00000000-0000-0000-0000-000000000000', 'stock')).toEqual({ ok: false, error: 'no_member' })
    // 가진 티켓이 없으면 보유 티켓 참가는 안 된다
    expect(await enter(queen.id, 'member')).toEqual({ ok: false, error: 'no_ticket', need: 2, have: 0 })
    expect(await entriesOf()).toBe(3)
  })

  it('상금: 운영자가 게임을 붙여 회원에게 티켓을 보낸다. 매장 재고에서 나간다', async () => {
    await expect(staff.rpc('ticket_send', { p_member_id: king.id, p_count: 1, p_tournament_id: tid }), '직원').rejects.toThrow(/store operator required/)
    await expect(admin.rpc('ticket_send', { p_member_id: king.id, p_count: 1 }), '관리자').rejects.toThrow(/store operator required/)
    // 다른 매장의 운영자: 이 매장의 게임도 회원도 쓸 수 없다
    await expect(send(king.id, 1, tid, '', b.user)).rejects.toThrow(/tournament not found/)
    expect(await send(king.id, 1, null, '', b.user)).toEqual({ ok: false, error: 'no_member' })
    expect(await send(king.id, 0, tid)).toEqual({ ok: false, error: 'invalid_args' })
    expect(await send(king.id, 1001, tid)).toEqual({ ok: false, error: 'invalid_args' })
    expect(await send('00000000-0000-0000-0000-000000000000', 1, tid)).toEqual({ ok: false, error: 'no_member' })
    // 재고(14장)보다 많이는 보낼 수 없다
    expect(await send(king.id, 15, tid)).toEqual({ ok: false, error: 'no_stock', need: 15, have: 14 })
    expect(await send(king.id, 4, tid)).toMatchObject({ ok: true })
    const after = (await desk())!
    expect(after).toMatchObject({ stock: 10, prize_given: 4, used: 6 })
    expect(after.prizes.map((p) => [p.name, p.count, p.canceled])).toEqual([['Poker 왕', 4, false]])
    expect((await find('Poker 왕')).members[0].balance).toBe(4)
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'prize', member_id: king.id, tournament_name: '시험 게임', stock_delta: -4, member_delta: 4, stock_after: 10, member_after: 4, actor_role: 'operator' })
    // 게임의 상금은 "보낸 티켓" 목록(게임 없이 보낸 것)에는 나오지 않는다
    expect(await sends()).toEqual([])
  })

  it('비회원 참가에 회원을 잇는다. 이은 일도 장부에 남는다', async () => {
    const anon = (await desk())!.list.find((e) => e.member_id === null)!
    expect(await staff.rpc('ticket_entry_link', { p_entry_id: anon.id, p_member_id: '00000000-0000-0000-0000-000000000000' })).toEqual({ ok: false, error: 'no_member' })
    await expect(b.user.rpc('ticket_entry_link', { p_entry_id: anon.id, p_member_id: queen.id })).rejects.toThrow(/entry not found/)
    expect(await staff.rpc('ticket_entry_link', { p_entry_id: anon.id, p_member_id: queen.id })).toEqual({ ok: true })
    expect(await staff.rpc('ticket_entry_link', { p_entry_id: anon.id, p_member_id: king.id })).toEqual({ ok: false, error: 'already_linked' })
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'link', member_id: queen.id, stock_delta: 0, member_delta: 0 })
    expect(await send(queen.id, 2, tid)).toMatchObject({ ok: true })
    expect((await find('포커공주')).members[0].balance).toBe(2)
  })

  it('게임 없이도 같은 방법으로 보낸다. 사유와 함께 장부에 남고, 취소하면 재고로 돌아온다', async () => {
    const r = await send(queen.id, 3, null, '  이벤트   당첨 ')
    expect(r).toMatchObject({ ok: true })
    expect((await find('포커공주')).members[0].balance).toBe(5)
    expect((await desk())!).toMatchObject({ stock: 5, prize_given: 6 })
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'send', member_id: queen.id, member_name: '포커공주', tournament_name: '', memo: '이벤트 당첨', stock_delta: -3, member_delta: 3, stock_after: 5, member_after: 5, actor_role: 'operator' })
    // 직원도 목록은 본다. 다른 매장에는 보이지 않는다
    expect((await sends(staff)).map((s) => [s.name, s.count, s.memo, s.canceled])).toEqual([['포커공주', 3, '이벤트 당첨', false]])
    expect(await sends(b.user)).toEqual([])
    expect(await summary()).toMatchObject({ prize: 6, sent: 3, week_sent: 3, ok: true })

    await expect(staff.rpc('ticket_send_cancel', { p_send_id: r.send_id }), '직원').rejects.toThrow(/store operator required/)
    await expect(b.user.rpc('ticket_send_cancel', { p_send_id: r.send_id }), '다른 매장').rejects.toThrow(/send not found/)
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: r.send_id })).toEqual({ ok: true })
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: r.send_id })).toEqual({ ok: false, error: 'already_canceled' })
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'send_cancel', member_id: queen.id, memo: '이벤트 당첨', stock_delta: 3, member_delta: -3, stock_after: 8, member_after: 2 })
    expect((await sends())[0]).toMatchObject({ canceled: true })
    expect(await summary()).toMatchObject({ stock: 8, prize: 6, sent: 0, ok: true })
  })

  it('보유 티켓 참가: 회원이 가진 티켓이 쓰인다', async () => {
    expect(await enter(king.id, 'member', staff, true)).toMatchObject({ ok: true, entries: 4 })
    expect((await find('Poker 왕')).members[0].balance).toBe(2)
    expect((await desk())!.stock).toBe(8)
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'entry_member', member_id: king.id, stock_delta: 0, member_delta: -2, stock_after: 8, member_after: 2, actor_role: 'staff' })
  })

  it('다른 매장에서는 쓸 수 없다', async () => {
    await issue(b.storeId, 10)
    expect(await b.user.rpc('ticket_setup', { p_tournament_id: bTid, p_cost: 1 })).toEqual({ ok: true })
    // A 매장의 회원은 B 매장의 게임에 넣을 수 없다 (보유 티켓으로도, 카운터 참가로도)
    expect(await enter(king.id, 'member', b.user, false, bTid)).toEqual({ ok: false, error: 'no_member' })
    expect(await enter(king.id, 'stock', b.user, false, bTid)).toEqual({ ok: false, error: 'no_member' })
    // B 매장의 재고를 A 매장의 회원에게 보낼 수도 없다
    expect(await send(king.id, 1, bTid, '', b.user)).toEqual({ ok: false, error: 'no_member' })
    // B 매장 계정은 A 매장의 게임을 볼 수도 넣을 수도 없다
    expect(await desk(b.user)).toBeNull()
    await expect(enter(null, 'stock', b.user)).rejects.toThrow(/tournament not found/)
    expect((await find('Poker 왕')).members[0].balance).toBe(2)
    expect(await entriesOf(bTid)).toBeNull()
  })
})

describe('취소', () => {
  let king: Member
  let queen: Member

  beforeAll(async () => {
    king = (await find('Poker 왕')).members[0]
    queen = (await find('포커공주')).members[0]
  })

  it('직원은 카운터 참가만 취소한다. 회원의 티켓이 돌아가는 취소는 운영자만 한다', async () => {
    const d = (await desk())!
    const fromMember = d.list.find((e) => e.source === 'member')!
    expect(await staff.rpc('ticket_entry_cancel', { p_entry_id: fromMember.id })).toEqual({ ok: false, error: 'forbidden' })
    await expect(b.user.rpc('ticket_entry_cancel', { p_entry_id: fromMember.id })).rejects.toThrow(/entry not found/)
    expect(await a.user.rpc('ticket_entry_cancel', { p_entry_id: fromMember.id })).toEqual({ ok: true, entries: 3 })
    expect(await a.user.rpc('ticket_entry_cancel', { p_entry_id: fromMember.id })).toEqual({ ok: false, error: 'already_canceled' })
    expect((await find('Poker 왕')).members[0].balance).toBe(4)
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'cancel_member', member_id: king.id, stock_delta: 0, member_delta: 2, member_after: 4 })
    expect(await entriesOf()).toBe(3)
  })

  it('상금 취소는 운영자만 하고, 회원이 이미 쓴 티켓은 되돌릴 수 없다', async () => {
    const d = (await desk())!
    const queenPrize = d.prizes.find((p) => p.member_id === queen.id)!
    const kingPrize = d.prizes.find((p) => p.member_id === king.id)!
    await expect(staff.rpc('ticket_send_cancel', { p_send_id: queenPrize.id })).rejects.toThrow(/store operator required/)
    await expect(b.user.rpc('ticket_send_cancel', { p_send_id: queenPrize.id })).rejects.toThrow(/send not found/)
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: queenPrize.id })).toEqual({ ok: true })
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: queenPrize.id })).toEqual({ ok: false, error: 'already_canceled' })
    expect((await find('포커공주')).members[0].balance).toBe(0)
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'prize_cancel', member_id: queen.id, stock_delta: 2, member_delta: -2, member_after: 0 })
    // 왕은 4장을 받아 4장을 갖고 있다. 2장을 쓰면 4장짜리 상금은 취소할 수 없다
    expect(await enter(king.id, 'member', a.user, true)).toMatchObject({ ok: true })
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: kingPrize.id })).toEqual({ ok: false, error: 'member_spent', need: 4, have: 2 })
    expect((await desk())!.prizes.filter((p) => !p.canceled)).toHaveLength(1)
  })

  it('탈락 수보다 적어지는 취소는 받지 않는다. 상금을 받은 회원의 참가도 취소할 수 있다 (상금은 참가에 묶여 있지 않다)', async () => {
    const d = (await desk())!
    const queenEntry = d.list.find((e) => e.member_id === queen.id)!
    await a.user.rpc('tournament_count', { p_tournament_id: tid, p_field: 'busts', p_delta: 4 })
    expect(await staff.rpc('ticket_entry_cancel', { p_entry_id: queenEntry.id })).toEqual({ ok: false, error: 'busts' })
    await a.user.rpc('tournament_count', { p_tournament_id: tid, p_field: 'busts', p_delta: -4 })
    expect(await staff.rpc('ticket_entry_cancel', { p_entry_id: queenEntry.id })).toEqual({ ok: true, entries: 3 })
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'cancel_stock', member_id: queen.id, stock_delta: 2, member_delta: 0 })
    // 상금 4장을 받은 왕의 카운터 참가 하나를 취소했다가 다시 넣는다
    const kingEntry = (await desk())!.list.find((e) => e.member_id === king.id && e.source === 'stock' && !e.canceled)!
    expect(await staff.rpc('ticket_entry_cancel', { p_entry_id: kingEntry.id })).toEqual({ ok: true, entries: 2 })
    expect((await desk())!).toMatchObject({ prize_given: 4, used: 4 })
    expect(await enter(king.id, 'stock', staff, true)).toMatchObject({ ok: true, entries: 3 })
  })
})

describe('장부와 현황', () => {
  it('발부 − 회수 = 재고 + 회원 보유 + 참가에 쓰임', async () => {
    const s = await summary()
    const d = (await desk())!
    const held = (await find('')).held
    expect(s.stock).toBe(d.stock)
    expect(s.held).toBe(held)
    expect(s.used).toBe(d.used)
    expect(s.issued - s.revoked).toBe(s.stock + s.held + s.used)
    expect(s.ok).toBe(true)
    expect(s).toMatchObject({ stock: 12, held: 2, used: 6, prize: 4, sent: 0 })
    expect((await summary(b.storeId))).toMatchObject({ stock: 10, issued: 10, used: 0, held: 0, ok: true })
    // 장부의 마지막 잔량이 실제 잔량과 같다
    const { rows } = await ledger({ p_limit: 200 })
    expect(rows[0].stock_after).toBe(d.stock)
    expect(rows.reduce((sum, r) => sum + r.stock_delta, 0)).toBe(d.stock)
    expect(rows.reduce((sum, r) => sum + r.member_delta, 0)).toBe(held)
  })

  it('매장·회원·종류로 거르고 이어서 읽는다', async () => {
    const all = (await ledger({ p_limit: 200 })).rows
    expect(all.every((r) => r.store_id === a.storeId)).toBe(true)
    expect(all.map((r) => r.id)).toEqual([...all.map((r) => r.id)].sort((x, y) => y - x))
    const first = await ledger({ p_limit: 3 })
    expect(first.more).toBe(true)
    expect(first.rows.map((r) => r.id)).toEqual(all.slice(0, 3).map((r) => r.id))
    const next = await ledger({ p_limit: 3, p_before: first.rows[2].id })
    expect(next.rows.map((r) => r.id)).toEqual(all.slice(3, 6).map((r) => r.id))
    expect((await ledger({ p_limit: 200, p_before: all[all.length - 1].id + 1 })).more).toBe(false)
    const king = (await find('Poker 왕')).members[0]
    const mine = (await ledger({ p_member_id: king.id, p_limit: 200 })).rows
    expect(mine.length).toBeGreaterThan(3)
    expect(mine.every((r) => r.member_id === king.id)).toBe(true)
    expect((await ledger({ p_kind: 'prize' })).rows.every((r) => r.kind === 'prize')).toBe(true)
    // 매장을 정하지 않으면 모든 매장
    const everything = (await admin.rpc<{ rows: LedgerRow[] }>('admin_ticket_ledger', { p_limit: 200 })).rows
    expect(everything.some((r) => r.store_id === b.storeId)).toBe(true)
  })

  it('관리자는 매장의 회원과 보유·받은·쓴 티켓을 본다', async () => {
    const rows = await admin.rpc<{ id: string; name: string; balance: number; won: number; sent: number; used: number }[]>('admin_ticket_members', { p_store_id: a.storeId })
    const king = rows.find((r) => r.name === 'Poker 왕')!
    expect(king).toMatchObject({ balance: 2, won: 4, sent: 0, used: 2 })
    expect(rows[0].name).toBe('Poker 왕')
    expect((await admin.rpc<unknown[]>('admin_ticket_members', { p_store_id: a.storeId, p_query: '공주' }))).toHaveLength(1)
  })

  it('장부는 고치거나 지울 수 없다 (DB 소유자도)', async () => {
    await expect(sql(`update public.ticket_ledger set memo = 'x' where store_id = $1`, [a.storeId])).rejects.toThrow(/append-only/)
    await expect(sql(`delete from public.ticket_ledger where store_id = $1`, [a.storeId])).rejects.toThrow(/append-only/)
    await expect(sql(`truncate public.ticket_ledger`)).rejects.toThrow(/append-only/)
  })

  it('티켓 테이블은 누구도 직접 읽거나 쓸 수 없다', async () => {
    for (const table of ['ticket_stock', 'ticket_members', 'ticket_entries', 'ticket_sends', 'ticket_ledger']) {
      for (const [who, actor] of [['손님', guest()], ['운영자', a.user], ['직원', staff], ['관리자', admin]] as const) {
        await expect(actor.q(`select * from public.${table} limit 1`), `${who} ${table}`).rejects.toThrow(/permission denied/)
      }
    }
    await expect(a.user.q(`update public.ticket_stock set balance = 999 where store_id = $1`, [a.storeId])).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.ticket_members (store_id, name, balance) values ($1, '몰래', 50)`, [a.storeId])).rejects.toThrow(/permission denied/)
  })

  it('직원에게 연 티켓 함수는 정해 둔 것뿐이고, 나머지는 운영자 확인을 쓴다', async () => {
    const rows = await sql<{ proname: string; guard: string }>(
      `select p.proname,
              case when position('app.require_member()' in pg_get_functiondef(p.oid)) > 0 then 'member'
                   when position('app.require_store()' in pg_get_functiondef(p.oid)) > 0 then 'operator'
                   when position('app.require_super_admin()' in pg_get_functiondef(p.oid)) > 0 then 'admin'
                   else 'none' end as guard
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f' and (p.proname like 'ticket\_%' or p.proname like 'admin\_ticket%')
       order by 1`)
    expect(Object.fromEntries(rows.map((r) => [r.proname, r.guard]))).toEqual({
      admin_ticket_issue: 'admin', admin_ticket_ledger: 'admin', admin_ticket_members: 'admin',
      admin_ticket_revoke: 'admin', admin_tickets: 'admin', admin_ticket_org_partner: 'admin', admin_ticket_org_save: 'admin',
      ticket_desk: 'member', ticket_enter: 'member', ticket_entry_cancel: 'member', ticket_entry_link: 'member',
      ticket_member_add: 'member', ticket_member_search: 'member', ticket_send_list: 'member',
      ticket_member_remove: 'operator', ticket_member_update: 'operator', ticket_send: 'operator', ticket_send_cancel: 'operator', ticket_setup: 'operator',
      // 지갑 잇기는 직원도, 끊기는 운영자만
      ticket_wallet_link: 'member', ticket_wallet_unlink: 'operator',
    })
  })

  it('손님은 티켓 함수를 하나도 부를 수 없다', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['ticket_desk', { p_tournament_id: tid }], ['ticket_member_search', {}], ['ticket_member_add', { p_name: '손님' }],
      ['ticket_enter', { p_tournament_id: tid, p_member_id: null, p_source: 'stock' }], ['ticket_setup', { p_tournament_id: tid, p_cost: 0 }],
      ['ticket_send', { p_member_id: '00000000-0000-0000-0000-000000000000', p_count: 1 }], ['ticket_send_list', {}],
      ['ticket_send_cancel', { p_send_id: '00000000-0000-0000-0000-000000000000' }],
    ]
    for (const [fn, args] of calls) await expect(guest().rpc(fn, args), fn).rejects.toThrow(/permission denied/)
    // 최고 관리자는 매장 계정이 아니다: 매장의 참가 등록을 대신하지 않는다
    await expect(admin.rpc('ticket_enter', { p_tournament_id: tid, p_member_id: null, p_source: 'stock' })).rejects.toThrow(/store account required/)
  })
})

describe('게임과 함께', () => {
  it('보관한 게임에는 참가·회원 잇기·상금·티켓 수 변경을 받지 않는다. 게임 없이 보내기는 된다', async () => {
    const { tournament_id } = await makeTournament(a)
    await a.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 1 })
    const anon = await enter(null, 'stock', a.user, false, tournament_id)
    const m = (await find('Poker 왕')).members[0]
    await a.user.q(`update public.tournaments set archived_at = now() where id = $1`, [tournament_id])
    expect(await enter(null, 'stock', a.user, false, tournament_id)).toEqual({ ok: false, error: 'archived' })
    expect(await a.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 3 })).toEqual({ ok: false, error: 'archived' })
    expect(await a.user.rpc('ticket_entry_link', { p_entry_id: anon.entry_id, p_member_id: m.id })).toEqual({ ok: false, error: 'archived' })
    expect(await send(m.id, 1, tournament_id)).toEqual({ ok: false, error: 'archived' })
    const direct = await send(m.id, 1)
    expect(direct).toMatchObject({ ok: true })
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: direct.send_id })).toEqual({ ok: true })
    // 잘못 넣은 참가의 취소는 보관한 뒤에도 된다
    expect(await a.user.rpc('ticket_entry_cancel', { p_entry_id: anon.entry_id })).toMatchObject({ ok: true })
    expect((await summary()).ok).toBe(true)
  })

  it('운영자가 토너먼트 표를 직접 고쳐도 참가 티켓 수는 0~100 을 벗어나지 못한다', async () => {
    await expect(a.user.q(`update public.tournaments set ticket_cost = 101 where id = $1`, [tid])).rejects.toThrow()
    await expect(a.user.q(`update public.tournaments set ticket_cost = -1 where id = $1`, [tid])).rejects.toThrow()
    expect((await desk())!.ticket_cost).toBe(2)
  })

  it('게임을 복제하면 참가 티켓 수가 따라간다', async () => {
    const copy = await a.user.rpc<{ tournament_id: string }>('duplicate_tournament', { p_id: tid, p_name: '복제한 게임', p_event_date: null, p_start_at: null })
    expect((await desk(a.user, copy.tournament_id))!).toMatchObject({ ticket_cost: 2, entries: 0, used: 0, list: [] })
  })

  it('티켓 참가나 상금이 남아 있는 게임은 지울 수 없다. 취소한 뒤에 지우면 장부는 남는다', async () => {
    const { tournament_id } = await makeTournament(a, { name: '지울 게임' })
    const left = async () => Number((await sql<{ n: number }>(`select count(*) as n from public.tournaments where id = $1`, [tournament_id]))[0].n)
    await a.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 1 })
    const m = (await find('Poker 왕')).members[0]
    // 회원의 티켓으로 참가: 그대로 지우면 회원의 티켓이 돌려받을 길 없이 사라진다
    const e = await enter(m.id, 'member', a.user, false, tournament_id)
    expect(e).toMatchObject({ ok: true })
    await expect(a.user.q(`delete from public.tournaments where id = $1`, [tournament_id])).rejects.toThrow(/tournament has tickets/)
    expect(await a.user.rpc('ticket_entry_cancel', { p_entry_id: e.entry_id })).toMatchObject({ ok: true })
    // 상금이 남아 있어도 지울 수 없다 (지우면 그 상금을 취소할 수 없게 된다)
    const prize = await send(m.id, 1, tournament_id)
    await expect(a.user.q(`delete from public.tournaments where id = $1`, [tournament_id])).rejects.toThrow(/tournament has tickets/)
    expect(await left()).toBe(1)
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: prize.send_id })).toEqual({ ok: true })
    await a.user.q(`delete from public.tournaments where id = $1`, [tournament_id])
    expect(await left()).toBe(0)
    expect((await ledger()).rows[0]).toMatchObject({ kind: 'prize_cancel', tournament_name: '지울 게임', stock_delta: 1, member_delta: -1 })
    expect((await find('Poker 왕')).members[0].balance).toBe(m.balance)
    expect((await summary()).ok).toBe(true)
  })

  it('참가하지 않은 회원에게도 게임을 붙여 보낼 수 있다. 막지 않고 관리자 요약에 "참가 없는 상금"으로 드러난다', async () => {
    const { tournament_id } = await makeTournament(a, { name: '참가 없는 게임' })
    const m = (await find('Poker 왕')).members[0]
    expect((await summary()).odd_prizes).toBe(0)
    // 티켓을 쓰지 않는 게임이어도, 사유가 길어도(40자로 자른다) 보낸다
    const r = await send(m.id, 1, tournament_id, '가'.repeat(60))
    expect(r).toMatchObject({ ok: true })
    expect((await summary()).odd_prizes).toBe(1)
    const d = (await desk(a.user, tournament_id))!
    expect(d).toMatchObject({ ticket_cost: 0, prize_given: 1, used: 0 })
    expect(d.prizes[0].memo).toBe('가'.repeat(40))
    await expect(a.user.q(`delete from public.tournaments where id = $1`, [tournament_id])).rejects.toThrow(/tournament has tickets/)
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: r.send_id })).toEqual({ ok: true })
    expect((await summary()).odd_prizes).toBe(0)
  })

  it('보낸 티켓 목록은 취소하지 않은 것이 먼저다 (취소할 수 있는 것이 밀려나지 않게)', async () => {
    const m = (await find('Poker 왕')).members[0]
    const older = await send(m.id, 1, null, '먼저 보냄')
    const newer = await send(m.id, 1, null, '나중에 보냄')
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: newer.send_id })).toEqual({ ok: true })
    const list = await sends()
    expect(list[0]).toMatchObject({ id: older.send_id, canceled: false })
    expect(list.slice(1).every((s) => s.canceled)).toBe(true)
    expect(list[1].id).toBe(newer.send_id)
    expect(await a.user.rpc('ticket_send_cancel', { p_send_id: older.send_id })).toEqual({ ok: true })
    expect((await find('Poker 왕')).members[0].balance).toBe(m.balance)
    expect((await summary()).ok).toBe(true)
  })

  it('보낸 티켓의 취소와 그 티켓으로 하는 참가가 겹치면 하나만 된다', async () => {
    const c = await makeStore('tk-e')
    const { tournament_id } = await makeTournament(c)
    await issue(c.storeId, 2)
    await c.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 2 })
    const m = await add('겹침회원', '', c.user)
    const sent = await send(m.id, 2, null, '', c.user)
    const [cancel, entry] = await Promise.all([
      c.user.rpc<Res>('ticket_send_cancel', { p_send_id: sent.send_id }),
      enter(m.id, 'member', c.user, false, tournament_id),
    ])
    expect([cancel.ok, entry.ok].filter(Boolean)).toHaveLength(1)
    expect(cancel.ok ? entry.error : cancel.error).toBe(cancel.ok ? 'no_ticket' : 'member_spent')
    expect((await find('겹침회원', c.user)).members[0].balance).toBe(0)
    expect(await summary(c.storeId)).toMatchObject({ held: 0, ok: true })
  })

  it('동시에 눌러도 재고보다 많이 들어가지 않는다', async () => {
    const c = await makeStore('tk-c')
    const { tournament_id } = await makeTournament(c)
    await issue(c.storeId, 10)
    await c.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 1 })
    const results = await Promise.all(Array.from({ length: 16 }, () => enter(null, 'stock', c.user, false, tournament_id)))
    expect(results.filter((r) => r.ok)).toHaveLength(10)
    expect(results.filter((r) => !r.ok).every((r) => r.error === 'no_stock')).toBe(true)
    expect(await entriesOf(tournament_id)).toBe(10)
    expect(await summary(c.storeId)).toMatchObject({ stock: 0, used: 10, ok: true })
  })

  it('동시에 보내고 참가시켜도 재고보다 많이 나가지 않고 장부가 맞는다', async () => {
    const c = await makeStore('tk-d')
    const { tournament_id } = await makeTournament(c)
    await issue(c.storeId, 8)
    await c.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 1 })
    const m = await add('동시회원', '', c.user)
    const results = await Promise.all(Array.from({ length: 18 }, (_, i) =>
      i % 3 === 0 ? send(m.id, 1, null, '', c.user)
        : i % 3 === 1 ? send(m.id, 1, tournament_id, '', c.user)
          : enter(m.id, 'stock', c.user, true, tournament_id)))
    expect(results.filter((r) => r.ok)).toHaveLength(8)
    expect(results.filter((r) => !r.ok).every((r) => r.error === 'no_stock')).toBe(true)
    const s = await summary(c.storeId)
    expect(s).toMatchObject({ stock: 0, ok: true })
    expect(s.held).toBe(s.prize + s.sent)
    expect(s.held + s.used).toBe(8)
    expect((await find('동시회원', c.user)).members[0].balance).toBe(s.held)
  })

  it('매장을 지우면 그 매장의 티켓 기록도 함께 지워진다', async () => {
    const c = await makeStore('tk-del')
    const { tournament_id } = await makeTournament(c)
    await issue(c.storeId, 5)
    await c.user.rpc('ticket_setup', { p_tournament_id: tournament_id, p_cost: 1 })
    const m = await add('지워질회원', '', c.user)
    const e = await enter(m.id, 'stock', c.user, false, tournament_id)
    expect(e).toMatchObject({ ok: true })
    expect(await send(m.id, 1, tournament_id, '', c.user)).toMatchObject({ ok: true })
    expect(await send(m.id, 1, null, '오픈 기념', c.user)).toMatchObject({ ok: true })
    await sql(`delete from public.users where store_id = $1`, [c.storeId])
    await sql(`delete from public.stores where id = $1`, [c.storeId])
    const left = await sql<{ n: number }>(
      `select (select count(*) from public.ticket_ledger where store_id = $1) + (select count(*) from public.ticket_members where store_id = $1)
            + (select count(*) from public.ticket_stock where store_id = $1) + (select count(*) from public.ticket_sends where store_id = $1) as n`, [c.storeId])
    expect(Number(left[0].n)).toBe(0)
    // 다른 매장의 장부는 그대로다
    expect((await ledger()).rows.length).toBeGreaterThan(0)
  })
})
