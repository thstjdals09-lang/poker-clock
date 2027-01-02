// 대회사 티켓: 협력 매장끼리 섞어 쓰기, 종류별 재고·명단, 협력이 아닌 매장의 차단, 검산.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore   // 와이 협력 매장
let b: TestStore   // 와이 협력 매장
let c: TestStore   // 협력 매장이 아니다
let staffB: Actor
let admin: Actor
let org = ''       // 와이 대회사
let other = ''     // 다른 대회사 (a 만 협력)
let aGame = ''     // a 의 와이 티켓 게임
let bGame = ''     // b 의 와이 티켓 게임
let aOwn = ''      // a 의 매장 티켓 게임
afterAll(closeDb)

interface Res { ok: boolean; error?: string; [key: string]: unknown }
interface Member { id: string; no: number; name: string; memo: string; balance: number }
interface Kind { org_id: string; name: string; stock: number }
interface Found { org_id: string | null; org_name: string | null; kinds: Kind[]; stock: number; total: number; held: number | null; members: Member[] }
interface Desk { ticket_cost: number; org_id: string | null; org_name: string | null; org_ok: boolean; kinds: Kind[]; stock: number; entries: number; list: { id: string; member_id: string | null; name: string | null; memo: string; balance: number | null; source: string; canceled: boolean }[]; prizes: { id: string; org_id: string | null; org_name: string | null; count: number }[] }
interface OrgStore { id: string; partner: boolean; stock: number; issued: number; revoked: number; given: number; used_stock: number; used_member: number; ok: boolean }
interface OrgSum { id: string; name: string; is_active: boolean; members: number; held: number; stock: number; issued: number; revoked: number; given: number; used_stock: number; used_member: number; ok: boolean; stores: OrgStore[] }
interface StoreSum { id: string; stock: number; held: number; issued: number; used: number; ok: boolean }
interface LedgerRow { kind: string; store_id: string; org_id: string | null; org_name: string | null; member_name: string; stock_delta: number; member_delta: number; stock_after: number; member_after: number | null; memo: string }

const saveOrg = (name: string, id: string | null = null, active = true) => admin.rpc<Res & { id: string }>('admin_ticket_org_save', { p_id: id, p_name: name, p_is_active: active })
const partner = (orgId: string, storeId: string, on: boolean) => admin.rpc<Res>('admin_ticket_org_partner', { p_org_id: orgId, p_store_id: storeId, p_on: on })
const issue = (storeId: string, count: number, orgId: string | null = org) => admin.rpc<Res>('admin_ticket_issue', { p_store_id: storeId, p_count: count, p_org_id: orgId })
const revoke = (storeId: string, count: number, orgId: string | null = org) => admin.rpc<Res>('admin_ticket_revoke', { p_store_id: storeId, p_count: count, p_org_id: orgId })
const find = (who: Actor, q = '', orgId: string | null = org) => who.rpc<Found>('ticket_member_search', { p_query: q, p_org_id: orgId })
const add = async (who: Actor, name: string, orgId: string | null = org, memo = '') => {
  const r = await who.rpc<Res & { member: Member }>('ticket_member_add', { p_name: name, p_memo: memo, p_org_id: orgId })
  expect(r.ok, `${name}: ${r.error}`).toBe(true)
  return r.member
}
const setup = (who: Actor, game: string, cost: number, orgId: string | null, setOrg = true) =>
  who.rpc<Res>('ticket_setup', { p_tournament_id: game, p_cost: cost, p_org_id: orgId, p_set_org: setOrg })
const enter = (who: Actor, game: string, member: string | null, source: 'member' | 'stock', again = false) =>
  who.rpc<Res & { entry_id: string }>('ticket_enter', { p_tournament_id: game, p_member_id: member, p_source: source, p_again: again })
const send = (who: Actor, member: string, count: number, game: string | null = null) =>
  who.rpc<Res & { send_id: string }>('ticket_send', { p_member_id: member, p_count: count, p_tournament_id: game })
const desk = (who: Actor, game: string) => who.rpc<Desk | null>('ticket_desk', { p_tournament_id: game })
const sums = async () => admin.rpc<{ stores: StoreSum[]; orgs: OrgSum[] }>('admin_tickets')
const orgSum = async (id = org) => (await sums()).orgs.find((o) => o.id === id)!
const storeOf = (o: OrgSum, s: TestStore) => o.stores.find((x) => x.id === s.storeId)!
const balance = async (id: string) => (await sql<{ balance: number }>(`select balance from public.ticket_members where id = $1`, [id]))[0].balance

beforeAll(async () => {
  a = await makeStore('org-a')
  b = await makeStore('org-b')
  c = await makeStore('org-c')
  staffB = as(await makeUser('store_staff', b.storeId))
  admin = as(await makeUser('super_admin', null))
  ;({ tournament_id: aGame } = await makeTournament(a, { name: '와이 게임 A' }))
  ;({ tournament_id: bGame } = await makeTournament(b, { name: '와이 게임 B' }))
  ;({ tournament_id: aOwn } = await makeTournament(a, { name: '매장 게임 A' }))
})

describe('대회사와 협력 매장', () => {
  it('최고 관리자만 대회사를 만들고 협력 매장을 정한다', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['admin_ticket_org_save', { p_id: null, p_name: '몰래 대회사' }],
      ['admin_ticket_org_partner', { p_org_id: '00000000-0000-0000-0000-000000000000', p_store_id: a.storeId, p_on: true }],
    ]
    for (const [fn, args] of calls) {
      await expect(guest().rpc(fn, args), `손님 ${fn}`).rejects.toThrow(/permission denied/)
      await expect(a.user.rpc(fn, args), `운영자 ${fn}`).rejects.toThrow(/super admin required/)
      await expect(staffB.rpc(fn, args), `직원 ${fn}`).rejects.toThrow(/super admin required/)
    }
    // 표는 누구에게도 열려 있지 않다
    await expect(a.user.q(`select * from public.ticket_orgs`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.ticket_org_stores (org_id, store_id) values (gen_random_uuid(), $1)`, [a.storeId])).rejects.toThrow(/permission denied/)
  })

  it('대회사를 만들고 이름을 고친다 (같은 이름은 둘 수 없다)', async () => {
    const name = `와이 대회사 ${Date.now()}`
    const made = await saveOrg(`  ${name}  `)
    expect(made.ok).toBe(true)
    org = made.id
    expect(await saveOrg('')).toEqual({ ok: false, error: 'empty' })
    expect(await saveOrg(name.replace(/ /g, '').toUpperCase()), '띄어쓰기·대소문자만 다른 이름').toEqual({ ok: false, error: 'org_exists' })
    expect((await saveOrg(`${name}!`, org)).ok).toBe(true)
    expect((await orgSum()).name).toBe(`${name}!`)
    other = (await saveOrg(`다른 대회사 ${Date.now()}`)).id
    await expect(saveOrg('없는 대회사', '00000000-0000-0000-0000-000000000000')).rejects.toThrow(/not found/)
  })

  it('협력 매장에만 대회사 티켓을 발부할 수 있다', async () => {
    expect(await issue(a.storeId, 10), '아직 협력 매장이 아니다').toEqual({ ok: false, error: 'org_off' })
    expect((await partner(org, a.storeId, true)).ok).toBe(true)
    expect((await partner(org, a.storeId, true)).ok, '두 번 넣어도 된다').toBe(true)
    expect((await partner(org, b.storeId, true)).ok).toBe(true)
    expect((await partner(other, a.storeId, true)).ok).toBe(true)
    await expect(partner(org, '00000000-0000-0000-0000-000000000000', true)).rejects.toThrow(/not found/)

    expect(await issue(a.storeId, 20)).toEqual({ ok: true, stock: 20 })
    expect(await issue(c.storeId, 5), '협력 매장이 아니다').toEqual({ ok: false, error: 'org_off' })
    // 매장 자체 티켓과 대회사 티켓은 재고가 따로다
    expect(await issue(a.storeId, 7, null)).toEqual({ ok: true, stock: 7 })
    expect(await issue(a.storeId, 3, other)).toEqual({ ok: true, stock: 3 })
    const found = await find(a.user)
    expect(found.stock).toBe(20)
    expect(found.kinds.map((k) => [k.org_id, k.stock]).sort()).toEqual([[org, 20], [other, 3]].sort())
    expect((await find(a.user, '', null)).stock).toBe(7)
    expect((await find(b.user)).stock, 'b 는 아직 받은 것이 없다').toBe(0)
    expect((await find(b.user)).kinds.map((k) => k.org_id), 'b 는 와이만 협력').toEqual([org])
    expect((await find(c.user, '', null)).kinds, 'c 는 협력하는 대회사가 없다').toEqual([])
  })
})

describe('협력 매장끼리 섞어 쓰기', () => {
  let hero: Member
  it('대회사 회원 명단은 협력 매장이 함께 쓴다', async () => {
    hero = await add(a.user, '와이 히어로', org, '뒷자리 1234')
    expect(hero.no).toBeGreaterThan(0)
    // b 매장이 같은 이름을 넣으면 그 회원을 알려 준다 (새로 만들지 않는다)
    const again = await b.user.rpc<Res & { member: Member }>('ticket_member_add', { p_name: '와이히어로', p_org_id: org })
    expect(again).toMatchObject({ ok: false, error: 'exists', member: { id: hero.id } })
    // b 매장이 닉네임으로 찾는다 (직원도)
    expect((await find(staffB, '히어로')).members.map((m) => m.id)).toEqual([hero.id])
    // 매장 자체 명단에는 없다
    expect((await find(a.user, '히어로', null)).members).toEqual([])
    expect((await find(b.user, '히어로', null)).members).toEqual([])
    // 같은 이름을 매장 자체 명단에 따로 만들 수 있다 (서로 다른 명단)
    const own = await add(a.user, '와이 히어로', null)
    expect(own.id).not.toBe(hero.id)
    // 대회사 명단에서는 다른 매장 몫이 섞인 보유 합계를 주지 않는다
    expect((await find(a.user)).held).toBeNull()
    expect((await find(a.user, '', null)).held).toBe(0)
  })

  it('협력 매장이 아니면 그 명단을 보지도, 쓰지도 못한다', async () => {
    await expect(find(c.user), '명단 보기').rejects.toThrow(/not a partner store/)
    expect(await c.user.rpc<Res>('ticket_member_add', { p_name: '끼어들기', p_org_id: org })).toEqual({ ok: false, error: 'org_off' })
    expect(await send(c.user, hero.id, 1), '회원에게 보내기').toEqual({ ok: false, error: 'no_member' })
    expect(await c.user.rpc<Res>('ticket_member_update', { p_member_id: hero.id, p_name: '바꿔치기', p_memo: '' })).toEqual({ ok: false, error: 'no_member' })
    expect(await c.user.rpc<Res>('ticket_member_remove', { p_member_id: hero.id })).toEqual({ ok: false, error: 'no_member' })
    const { tournament_id: cGame } = await makeTournament(c)
    expect(await setup(c.user, cGame, 1, org), '와이 티켓 게임으로 켜기').toEqual({ ok: false, error: 'org_off' })
    // 표를 직접 고쳐도 막힌다
    await expect(c.user.q(`update public.tournaments set ticket_org_id = $2, ticket_cost = 1 where id = $1`, [cGame, org])).rejects.toThrow(/not a partner store/)
    expect(await setup(c.user, cGame, 1, null)).toEqual({ ok: true })
    expect(await enter(c.user, cGame, hero.id, 'member'), '매장 티켓 게임에 대회사 회원을 넣을 수 없다').toEqual({ ok: false, error: 'no_member' })
    expect(await balance(hero.id)).toBe(0)
  })

  it('A 매장이 보낸 와이 티켓을 B 매장의 와이 게임에 쓴다', async () => {
    expect(await setup(a.user, aGame, 2, org)).toEqual({ ok: true })
    expect(await setup(b.user, bGame, 2, org)).toEqual({ ok: true })
    expect(await desk(a.user, aGame)).toMatchObject({ ticket_cost: 2, org_id: org, org_ok: true, stock: 20 })
    expect(await desk(b.user, bGame)).toMatchObject({ ticket_cost: 2, org_id: org, org_ok: true, stock: 0 })

    // a 가 자기 와이 재고에서 회원에게 5장 (매장 티켓 재고는 그대로)
    expect((await send(a.user, hero.id, 5)).ok).toBe(true)
    expect(await balance(hero.id)).toBe(5)
    expect((await find(a.user)).stock).toBe(15)
    expect((await find(a.user, '', null)).stock).toBe(7)
    // b 는 와이 재고가 없어 보낼 수 없다
    expect(await send(b.user, hero.id, 1)).toMatchObject({ ok: false, error: 'no_stock', have: 0 })
    // b 의 직원이 그 회원의 티켓으로 b 의 게임에 참가시킨다
    const entered = await enter(staffB, bGame, hero.id, 'member')
    expect(entered.ok).toBe(true)
    expect(await balance(hero.id)).toBe(3)
    expect((await desk(b.user, bGame))!.list[0]).toMatchObject({ member_id: hero.id, name: '와이 히어로', source: 'member', canceled: false })
    // b 의 카운터 참가는 b 의 와이 재고가 없어 안 된다
    expect(await enter(b.user, bGame, hero.id, 'stock', true)).toMatchObject({ ok: false, error: 'no_stock' })
    // a 의 매장 티켓 게임에는 와이 회원을 넣을 수 없다 (종류가 다르다)
    expect(await setup(a.user, aOwn, 1, null)).toEqual({ ok: true })
    expect(await enter(a.user, aOwn, hero.id, 'member')).toEqual({ ok: false, error: 'no_member' })
    // b 의 운영자가 참가를 취소하면 회원에게 돌아간다
    expect((await b.user.rpc<Res>('ticket_entry_cancel', { p_entry_id: entered.entry_id })).ok).toBe(true)
    expect(await balance(hero.id)).toBe(5)
    expect((await enter(staffB, bGame, hero.id, 'member', true)).ok).toBe(true)
    expect(await balance(hero.id)).toBe(3)
  })

  it('보낸 매장만 그 보내기를 취소할 수 있고, 회원이 쓴 만큼은 돌아오지 않는다', async () => {
    const list = await a.user.rpc<{ id: string; org_id: string | null; org_name: string | null; count: number }[]>('ticket_send_list', {})
    const row = list.find((s) => s.org_id === org)!
    expect(row).toMatchObject({ count: 5 })
    expect(row.org_name).toContain('와이 대회사')
    expect(await b.user.rpc<Res[]>('ticket_send_list', {}), 'b 가 보낸 것은 없다').toEqual([])
    await expect(b.user.rpc('ticket_send_cancel', { p_send_id: row.id }), '다른 매장이 보낸 것').rejects.toThrow(/send not found/)
    expect(await a.user.rpc<Res>('ticket_send_cancel', { p_send_id: row.id })).toMatchObject({ ok: false, error: 'member_spent', need: 5, have: 3 })
    expect(await balance(hero.id)).toBe(3)
  })

  it('상금은 받는 회원의 종류로 나간다', async () => {
    // a 의 와이 게임에 카운터로 참가시키고 그 게임의 상금으로 와이 티켓 4장
    expect((await enter(a.user, aGame, hero.id, 'stock')).ok).toBe(true)
    expect((await find(a.user)).stock).toBe(13)
    expect((await send(a.user, hero.id, 4, aGame)).ok).toBe(true)
    expect(await balance(hero.id)).toBe(7)
    expect((await find(a.user)).stock).toBe(9)
    expect((await find(a.user, '', null)).stock, '매장 티켓 재고는 그대로').toBe(7)
    expect((await desk(a.user, aGame))!.prizes[0]).toMatchObject({ org_id: org, count: 4 })
  })

  it('참가가 남아 있으면 게임의 티켓 종류를 바꿀 수 없다', async () => {
    expect(await setup(a.user, aGame, 2, null)).toEqual({ ok: false, error: 'has_entries' })
    await expect(a.user.q(`update public.tournaments set ticket_org_id = null where id = $1`, [aGame])).rejects.toThrow(/ticket entries/)
    // 티켓 수만 바꾸는 것은 된다 (종류는 그대로)
    expect(await setup(a.user, aGame, 3, null, false)).toEqual({ ok: true })
    expect(await desk(a.user, aGame)).toMatchObject({ ticket_cost: 3, org_id: org })
    expect(await setup(a.user, aGame, 2, null, false)).toEqual({ ok: true })
  })

  it('장부에 종류가 남고, 매장마다·대회사 전체로 검산이 맞는다', async () => {
    const { rows } = await admin.rpc<{ rows: LedgerRow[] }>('admin_ticket_ledger', { p_org_id: org, p_limit: 200 })
    expect(rows.every((r) => r.org_id === org && (r.org_name ?? '').includes('와이 대회사'))).toBe(true)
    expect(rows.map((r) => r.kind).reverse()).toEqual(['issue', 'send', 'entry_member', 'cancel_member', 'entry_member', 'entry_stock', 'prize'])
    // b 에서 쓰인 줄은 b 매장의 줄이고, 재고는 b 의 와이 재고(0)로 적힌다
    const spent = rows.filter((r) => r.kind === 'entry_member')[0]
    expect(spent).toMatchObject({ store_id: b.storeId, member_delta: -2, stock_delta: 0, stock_after: 0, member_after: 3 })
    // 매장 자체 티켓의 장부에는 섞이지 않는다
    const own = await admin.rpc<{ rows: LedgerRow[] }>('admin_ticket_ledger', { p_store_id: a.storeId, p_limit: 200 })
    expect(own.rows.filter((r) => r.org_id === null).map((r) => r.kind)).toEqual(['issue'])

    const o = await orgSum()
    expect(o).toMatchObject({ members: 1, held: 7, stock: 9, issued: 20, revoked: 0, given: 9, used_stock: 2, used_member: 2, ok: true })
    // a 가 내보낸 9장 가운데 2장이 b 에서 쓰였다 (정산할 몫)
    expect(storeOf(o, a)).toMatchObject({ partner: true, stock: 9, issued: 20, given: 9, used_stock: 2, used_member: 0, ok: true })
    expect(storeOf(o, b)).toMatchObject({ partner: true, stock: 0, issued: 0, given: 0, used_stock: 0, used_member: 2, ok: true })
    expect(o.stores.some((s) => s.id === c.storeId), '협력 매장이 아닌 곳은 없다').toBe(false)
    // 매장 자체 티켓의 검산도 그대로 맞는다
    const all = await sums()
    expect(all.stores.find((s) => s.id === a.storeId)).toMatchObject({ stock: 7, issued: 7, held: 0, used: 0, ok: true })
    expect(all.stores.find((s) => s.id === b.storeId)).toMatchObject({ stock: 0, issued: 0, ok: true })
    // 관리자가 대회사 명단을 본다
    const members = await admin.rpc<{ id: string; balance: number; won: number; sent: number; used: number }[]>('admin_ticket_members', { p_store_id: null, p_org_id: org })
    expect(members).toMatchObject([{ id: hero.id, balance: 7, won: 4, sent: 5, used: 2 }])
  })

  it('장부와 맞지 않게 손대면 검산이 알린다', async () => {
    await sql(`update public.ticket_stock set balance = balance + 1 where store_id = $1 and org_id = $2`, [a.storeId, org])
    let o = await orgSum()
    expect(o.ok).toBe(false)
    expect(storeOf(o, a).ok, '어느 매장이 틀렸는지').toBe(false)
    expect(storeOf(o, b).ok).toBe(true)
    await sql(`update public.ticket_stock set balance = balance - 1 where store_id = $1 and org_id = $2`, [a.storeId, org])
    await sql(`update public.ticket_members set balance = balance + 1 where org_id = $1`, [org])
    o = await orgSum()
    expect(o.ok, '회원 보유가 틀리면 대회사 전체 검산이 알린다').toBe(false)
    expect(storeOf(o, a).ok).toBe(true)
    await sql(`update public.ticket_members set balance = balance - 1 where org_id = $1`, [org])
    expect((await orgSum()).ok).toBe(true)
  })

  it('참가·보내기는 같은 종류의 회원만 가리킬 수 있다 (표에서도 막는다)', async () => {
    const own = (await find(a.user, '히어로', null)).members[0]
    // 매장 회원을 대회사 티켓 참가에, 대회사 회원을 매장 티켓 보내기에 끼워 넣을 수 없다
    await expect(sql(`insert into public.ticket_entries (store_id, tournament_id, member_id, org_id, source, cost) values ($1, $2, $3, $4, 'member', 1)`,
      [a.storeId, aGame, own.id, org])).rejects.toThrow(/out of scope/)
    await expect(sql(`insert into public.ticket_sends (store_id, member_id, org_id, count) values ($1, $2, null, 1)`,
      [a.storeId, (await find(a.user, '히어로')).members[0].id])).rejects.toThrow(/out of scope/)
    // 다른 매장의 회원도 안 된다
    await expect(sql(`insert into public.ticket_sends (store_id, member_id, org_id, count) values ($1, $2, null, 1)`, [b.storeId, own.id])).rejects.toThrow(/out of scope/)
  })
})

describe('협력 해제와 대회사 끄기', () => {
  let hero = ''
  let bEntry = ''
  beforeAll(async () => {
    hero = (await find(a.user, '히어로')).members[0].id
    expect((await issue(b.storeId, 4)).ok).toBe(true)
    const e = await enter(b.user, bGame, null, 'stock')
    expect(e.ok).toBe(true)
    bEntry = e.entry_id
  })

  it('협력을 끊으면 새로 쓰지 못하고, 이미 한 일의 취소와 회수는 된다', async () => {
    await sql(`update public.ticket_members set memo = '단골' where id = $1`, [hero])
    const seen = (await desk(b.user, bGame))!.list.filter((e) => e.member_id === hero)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0]).toMatchObject({ name: '와이 히어로', memo: '단골', balance: 7 })
    expect((await partner(org, b.storeId, false)).ok).toBe(true)
    // 협력이 끊긴 매장에는 그 명단의 메모와 보유 수를 더 주지 않는다 (참가 기록의 이름은 남는다)
    for (const e of (await desk(b.user, bGame))!.list.filter((x) => x.member_id === hero)) expect(e).toMatchObject({ name: '와이 히어로', memo: '', balance: null })
    await expect(find(b.user)).rejects.toThrow(/not a partner store/)
    expect((await find(b.user, '', null)).kinds).toEqual([])
    expect(await enter(b.user, bGame, hero, 'member', true)).toEqual({ ok: false, error: 'org_off' })
    expect(await enter(b.user, bGame, null, 'stock')).toEqual({ ok: false, error: 'org_off' })
    expect(await send(b.user, hero, 1)).toEqual({ ok: false, error: 'no_member' })
    expect(await issue(b.storeId, 1)).toEqual({ ok: false, error: 'org_off' })
    expect(await desk(b.user, bGame)).toMatchObject({ org_id: org, org_ok: false, stock: 2 })
    // 이미 받은 참가는 취소할 수 있다 (재고로 돌아간다)
    expect((await b.user.rpc<Res>('ticket_entry_cancel', { p_entry_id: bEntry })).ok).toBe(true)
    expect((await desk(b.user, bGame))!.stock).toBe(4)
    // 게임에서 티켓을 끄는 것은 된다. 다시 와이 티켓으로 켜는 것은 안 된다
    const { tournament_id: fresh } = await makeTournament(b)
    expect(await setup(b.user, fresh, 1, org)).toEqual({ ok: false, error: 'org_off' })
    // 관리자가 남은 재고를 회수한다
    expect(await revoke(b.storeId, 5)).toMatchObject({ ok: false, error: 'no_stock', have: 4 })
    expect(await revoke(b.storeId, 4)).toEqual({ ok: true, stock: 0 })
    const o = await orgSum()
    expect(o.ok).toBe(true)
    expect(storeOf(o, b), '협력이 끊겨도 기록이 있는 매장은 현황에 남는다').toMatchObject({ partner: false, stock: 0, issued: 4, revoked: 4, used_member: 2, ok: true })
    // a 는 계속 쓴다
    expect((await find(a.user, '히어로')).members).toHaveLength(1)
  })

  it('협력이 끊긴 대회사 티켓 게임을 복제하면 티켓을 쓰지 않는 게임이 된다', async () => {
    const copy = await b.user.rpc<{ tournament_id: string }>('duplicate_tournament', { p_id: bGame, p_name: '복제 B' })
    expect(await desk(b.user, copy.tournament_id)).toMatchObject({ ticket_cost: 0, org_id: null })
    // 협력 중인 매장의 복제는 종류가 따라간다
    const kept = await a.user.rpc<{ tournament_id: string }>('duplicate_tournament', { p_id: aGame, p_name: '복제 A' })
    expect(await desk(a.user, kept.tournament_id)).toMatchObject({ ticket_cost: 2, org_id: org, org_ok: true })
  })

  it('대회사를 끄면 모든 협력 매장이 새로 쓰지 못한다', async () => {
    const name = (await orgSum()).name
    expect((await saveOrg(name, org, false)).ok).toBe(true)
    await expect(find(a.user)).rejects.toThrow(/not a partner store/)
    expect(await send(a.user, hero, 1)).toEqual({ ok: false, error: 'no_member' })
    expect(await enter(a.user, aGame, null, 'stock')).toEqual({ ok: false, error: 'org_off' })
    expect(await issue(a.storeId, 1)).toEqual({ ok: false, error: 'org_off' })
    expect((await find(a.user, '', null)).kinds.map((k) => k.org_id), '다른 대회사는 그대로').toEqual([other])
    expect((await saveOrg(name, org, true)).ok).toBe(true)
    expect((await find(a.user)).members).toHaveLength(1)
  })

  it('대회사 티켓 기록이 있는 매장은 지울 수 없다', async () => {
    await expect(sql(`delete from public.stores where id = $1`, [b.storeId])).rejects.toThrow(/대회사 티켓 기록/)
    // 기록이 없는 매장은 지워진다
    await sql(`delete from public.stores where id = $1`, [c.storeId])
    expect(await sql(`select 1 from public.stores where id = $1`, [c.storeId])).toEqual([])
    expect((await orgSum()).ok).toBe(true)
  })

  it('손님에게는 게임이 받는 티켓의 이름만 보인다', async () => {
    const { tournament_id: pub, clock_id: clock } = await makeTournament(a, { name: '공개 와이 게임', is_public: true })
    expect(await setup(a.user, pub, 2, org)).toEqual({ ok: true })
    const lobby = await guest().rpc<{ clocks: { id: string; ticket_cost: number; ticket_org: string | null; ticket_org_id: string | null }[] }>('public_lobby', {})
    const row = lobby.clocks.find((x) => x.id === clock)!
    expect(row.ticket_cost).toBe(2)
    expect(row.ticket_org).toContain('와이 대회사')
    expect(row.ticket_org_id).toBe(org)
    await expect(guest().rpc('ticket_member_search', { p_org_id: org })).rejects.toThrow(/permission denied/)
    // 쓸 수 없게 된 대회사의 이름은 손님에게 주지 않는다 (화면은 티켓 칸을 숨긴다)
    const name = (await orgSum()).name
    const rev = async () => (await sql<{ meta_rev: number }>(`select meta_rev from public.tournament_clocks where id = $1`, [clock]))[0].meta_rev
    const before = await rev()
    expect((await saveOrg(name, org, false)).ok).toBe(true)
    const off = (await guest().rpc<typeof lobby>('public_lobby', {})).clocks.find((x) => x.id === clock)!
    expect(off).toMatchObject({ ticket_cost: 2, ticket_org: null, ticket_org_id: org })
    // 보고 있던 화면이 다시 읽도록 그 게임의 클락에 알린다 (끌 때도, 협력 매장을 넣고 뺄 때도)
    expect(await rev()).toBeGreaterThan(before)
    expect((await saveOrg(name, org, true)).ok).toBe(true)
    const mid = await rev()
    expect((await partner(org, a.storeId, false)).ok).toBe(true)
    expect(await rev()).toBeGreaterThan(mid)
    expect((await guest().rpc<typeof lobby>('public_lobby', {})).clocks.find((x) => x.id === clock)!.ticket_org).toBeNull()
    expect((await partner(org, a.storeId, true)).ok).toBe(true)
    expect((await guest().rpc<typeof lobby>('public_lobby', {})).clocks.find((x) => x.id === clock)!.ticket_org).toContain('와이 대회사')
  })
})

describe('두 매장이 한꺼번에 눌러도 수량이 맞는다', () => {
  let x: TestStore
  let y: TestStore
  let both = ''
  let xGame = ''
  let yGame = ''
  beforeAll(async () => {
    x = await makeStore('org-x')
    y = await makeStore('org-y')
    both = (await saveOrg(`동시 대회사 ${Date.now().toString(36)}`)).id
    for (const s of [x, y]) expect((await partner(both, s.storeId, true)).ok).toBe(true)
    expect((await issue(x.storeId, 10, both)).ok).toBe(true)
    ;({ tournament_id: xGame } = await makeTournament(x, { name: '동시 게임 X' }))
    ;({ tournament_id: yGame } = await makeTournament(y, { name: '동시 게임 Y' }))
    expect(await setup(x.user, xGame, 2, both)).toEqual({ ok: true })
    expect(await setup(y.user, yGame, 2, both)).toEqual({ ok: true })
  })

  it('마지막 티켓으로 두 협력 매장이 동시에 참가시키면 한 곳만 된다', async () => {
    const m = await add(x.user, '동시 손님', both)
    expect((await send(x.user, m.id, 2)).ok).toBe(true)
    const results = await Promise.all([enter(x.user, xGame, m.id, 'member'), enter(y.user, yGame, m.id, 'member')])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.find((r) => !r.ok)).toMatchObject({ error: 'no_ticket', need: 2, have: 0 })
    expect(await balance(m.id)).toBe(0)
    const o = await orgSum(both)
    expect(o).toMatchObject({ held: 0, stock: 8, given: 2, used_member: 2, ok: true })
  })

  it('보내기 취소와 그 티켓을 쓰는 참가가 동시에 와도 하나만 된다', async () => {
    for (let round = 0; round < 3; round++) {
      const m = await add(x.user, `동시 취소 ${round}`, both)
      const sent = await send(x.user, m.id, 2)
      expect(sent.ok).toBe(true)
      const before = (await orgSum(both)).stock
      const [canceled, entered] = await Promise.all([
        x.user.rpc<Res>('ticket_send_cancel', { p_send_id: sent.send_id }),
        enter(y.user, yGame, m.id, 'member'),
      ])
      expect([canceled.ok, entered.ok].filter(Boolean), `${JSON.stringify(canceled)} ${JSON.stringify(entered)}`).toHaveLength(1)
      if (canceled.ok) expect(entered).toMatchObject({ error: 'no_ticket' })
      else expect(canceled).toMatchObject({ error: 'member_spent' })
      expect(await balance(m.id)).toBe(0)
      const o = await orgSum(both)
      expect(o.ok).toBe(true)
      expect(o.stock).toBe(before + (canceled.ok ? 2 : 0))
      expect(storeOf(o, x).ok && storeOf(o, y).ok).toBe(true)
    }
  })
})
