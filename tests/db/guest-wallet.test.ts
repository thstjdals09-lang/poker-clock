// 손님 지갑: 가입·로그인, 계정마다 나뉜 지갑, 연결 코드로 회원 줄에 잇기, 쓸 수 있는 곳, 매장 계정과의 분리.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
let c: TestStore   // 협력 매장이 아니다
let staffA: Actor
let admin: Actor
let org = ''
const tag = Date.now().toString(36)
const nick = (name: string) => `${name}${tag}`
afterAll(closeDb)

interface Res { ok: boolean; error?: string; [key: string]: unknown }
interface Session extends Res { token: string; nickname: string }
interface Member { id: string; no: number; name: string; balance: number; wallet: string | null }
interface Holding {
  member_id: string; member_no: number; member_name: string; balance: number; kind: 'store' | 'org'; label: string; active: boolean
  stores: { id: string; slug: string; name: string }[]
  games: { tournament_id: string; clock_id: string; name: string; store_name: string; cost: number; status: string }[]
}
interface Wallet extends Res {
  nickname: string; no: number; code: string | null; code_until_ms: number | null; holdings: Holding[]
  history: { kind: string; delta: number; after: number; store_name: string; label: string; tournament_name: string }[]
}

const anon = guest()
const signup = (name: string, password = 'pass1234') => anon.rpc<Session>('guest_signup', { p_nickname: name, p_password: password })
const login = (name: string, password = 'pass1234') => anon.rpc<Session & { wait?: number }>('guest_login', { p_nickname: name, p_password: password })
const wallet = (token: string) => anon.rpc<Wallet>('guest_wallet', { p_token: token })
const code = async (token: string) => {
  const r = await anon.rpc<Res & { code: string; until_ms: number }>('guest_link_code', { p_token: token })
  expect(r.ok, r.error).toBe(true)
  return r.code
}
const link = (who: Actor, member: string, value: string, confirm = true) =>
  who.rpc<Res & { nickname?: string; confirm?: boolean }>('ticket_wallet_link', { p_member_id: member, p_code: value, p_confirm: confirm })
const add = async (who: Actor, name: string, orgId: string | null = null) => {
  const r = await who.rpc<Res & { member: Member }>('ticket_member_add', { p_name: name, p_org_id: orgId })
  expect(r.ok, `${name}: ${r.error}`).toBe(true)
  return r.member
}
const found = async (who: Actor, q: string, orgId: string | null = null) =>
  (await who.rpc<{ members: Member[] }>('ticket_member_search', { p_query: q, p_org_id: orgId })).members

beforeAll(async () => {
  a = await makeStore('gw-a')
  b = await makeStore('gw-b')
  c = await makeStore('gw-c')
  staffA = as(await makeUser('store_staff', a.storeId))
  admin = as(await makeUser('super_admin', null))
  org = (await admin.rpc<Res & { id: string }>('admin_ticket_org_save', { p_id: null, p_name: `지갑 대회사 ${tag}` })).id
  for (const s of [a, b]) await admin.rpc('admin_ticket_org_partner', { p_org_id: org, p_store_id: s.storeId, p_on: true })
  await admin.rpc('admin_ticket_issue', { p_store_id: a.storeId, p_count: 30 })
  await admin.rpc('admin_ticket_issue', { p_store_id: a.storeId, p_count: 30, p_org_id: org })
})

describe('가입과 로그인', () => {
  it('닉네임과 비밀번호만으로 가입한다', async () => {
    expect(await signup('가')).toEqual({ ok: false, error: 'nickname' })
    expect(await signup(nick('짧은비번'), '12345')).toEqual({ ok: false, error: 'password' })
    expect(await signup(nick('긴비번'), '가'.repeat(25)), 'bcrypt 가 보는 72바이트를 넘는다').toEqual({ ok: false, error: 'password' })
    const made = await signup(`  ${nick('포커 왕')}  `)
    expect(made).toMatchObject({ ok: true, nickname: nick('포커 왕') })
    expect(made.token).toMatch(/^[0-9a-f]{64}$/)
    // 띄어쓰기·대소문자만 다른 닉네임은 같은 닉네임이다
    expect(await signup(nick('포커왕'))).toEqual({ ok: false, error: 'taken' })
    const w = await wallet(made.token)
    expect(w).toMatchObject({ ok: true, nickname: nick('포커 왕'), code: null, holdings: [], history: [] })
  })

  it('비밀번호는 해시로만, 토큰도 해시로만 둔다', async () => {
    const made = await signup(nick('해시'), 'secret-pass')
    const [row] = await sql<{ pass_hash: string }>(`select pass_hash from public.guest_accounts where nickname = $1`, [nick('해시')])
    expect(row.pass_hash).toMatch(/^\$2[aby]\$10\$/)
    expect(row.pass_hash).not.toContain('secret-pass')
    const tokens = await sql<{ token_hash: string }>(`select s.token_hash from public.guest_sessions s join public.guest_accounts a on a.id = s.guest_id where a.nickname = $1`, [nick('해시')])
    expect(tokens).toHaveLength(1)
    expect(tokens[0].token_hash).not.toBe(made.token)
    // 표는 누구에게도 열려 있지 않다
    await expect(anon.q(`select * from public.guest_accounts`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`select * from public.guest_accounts`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`select * from public.guest_sessions`)).rejects.toThrow(/permission denied/)
  })

  it('너무 쉬운 비밀번호는 받지 않는다', async () => {
    const name = nick('쉬운비번')
    for (const weak of [name, name.toUpperCase(), '111111', 'aaaaaaaa', '123456', '12345678', '987654', 'password', 'Qwerty123', '1q2w3e4r']) {
      expect(await signup(name, weak), weak).toEqual({ ok: false, error: 'weak' })
    }
    const made = await signup(name, 'good-pass7')
    expect(made.ok).toBe(true)
    expect(await anon.rpc<Res>('guest_password', { p_token: made.token, p_old: 'good-pass7', p_new: name })).toEqual({ ok: false, error: 'weak' })
    expect(await anon.rpc<Res>('guest_password', { p_token: made.token, p_old: 'good-pass7', p_new: '000000' })).toEqual({ ok: false, error: 'weak' })
  })

  it('로그인: 잇달아 틀리면 그 닉네임에 대해 틀린 쪽만 잠시 받지 않는다', async () => {
    const attacker = guest({ 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200) + 1}` })
    const owner = guest({ 'cf-connecting-ip': `192.0.2.${Math.floor(Math.random() * 200) + 1}` })
    const tryLogin = (who: Actor, name: string, password: string) => who.rpc<Session & { wait?: number }>('guest_login', { p_nickname: name, p_password: password })
    const mine = await signup(nick('잠금'), 'right-pass')
    for (let i = 0; i < 4; i++) expect(await tryLogin(attacker, nick('잠금'), 'wrong')).toEqual({ ok: false, error: 'bad_login' })
    // 네 번 틀린 뒤에도 맞으면 들어가고, 횟수가 지워진다
    expect((await tryLogin(attacker, nick('잠금'), 'right-pass')).ok).toBe(true)
    for (let i = 0; i < 5; i++) expect(await tryLogin(attacker, nick('잠금'), 'wrong')).toEqual({ ok: false, error: 'bad_login' })
    // 다섯 번 틀린 쪽은 맞는 비밀번호도 1분 동안 받지 않는다
    const locked = await tryLogin(attacker, nick('잠금'), 'right-pass')
    expect(locked).toMatchObject({ ok: false, error: 'locked' })
    expect(locked.wait).toBeGreaterThan(0)
    expect(locked.wait).toBeLessThanOrEqual(60)
    // 남이 틀려서 주인이 막히지는 않는다: 다른 곳에서는 바로 들어가고, 비밀번호 바꾸기도 된다
    expect((await tryLogin(owner, `  ${nick('잠금').toUpperCase()} `, 'right-pass')).ok, '닉네임은 대소문자·띄어쓰기를 가리지 않는다').toBe(true)
    expect((await wallet(mine.token)).ok).toBe(true)
    expect(await anon.rpc<Res>('guest_password', { p_token: mine.token, p_old: 'right-pass', p_new: 'right-pass2' })).toEqual({ ok: true })
    expect(await anon.rpc<Res>('guest_password', { p_token: mine.token, p_old: 'right-pass2', p_new: 'right-pass' })).toEqual({ ok: true })

    // 없는 닉네임도 똑같이 답한다 (닉네임이 있는지 알아낼 수 없다)
    for (let i = 0; i < 5; i++) expect(await tryLogin(attacker, nick('없는사람'), 'whatever')).toEqual({ ok: false, error: 'bad_login' })
    const ghost = await tryLogin(attacker, nick('없는사람'), 'whatever')
    expect(ghost).toMatchObject({ ok: false, error: 'locked' })
    expect(ghost.wait).toBeLessThanOrEqual(60)

    // 계속 틀리면 기다리는 시간이 길어진다 (10번부터 5분, 20번부터 30분)
    const key = nick('잠금').toLowerCase()
    const fails = (n: number) => sql(`update public.guest_login_fails set fails = $2, locked_until = null where nickname_key = $1 and src <> 'none'`, [key, n])
    await fails(9)
    expect(await tryLogin(attacker, nick('잠금'), 'wrong')).toEqual({ ok: false, error: 'bad_login' })
    const five = await tryLogin(attacker, nick('잠금'), 'right-pass')
    expect(five.error).toBe('locked')
    expect(five.wait).toBeGreaterThan(60)
    expect(five.wait).toBeLessThanOrEqual(300)
    await fails(19)
    expect(await tryLogin(attacker, nick('잠금'), 'wrong')).toEqual({ ok: false, error: 'bad_login' })
    expect((await tryLogin(attacker, nick('잠금'), 'right-pass')).wait).toBeGreaterThan(300)
    // 한 시간 동안 틀리지 않으면 횟수는 처음부터 다시 센다
    await sql(`update public.guest_login_fails set fails = 4, locked_until = null, updated_at = now() - interval '61 minutes' where nickname_key = $1`, [key])
    expect(await tryLogin(attacker, nick('잠금'), 'wrong')).toEqual({ ok: false, error: 'bad_login' })
    expect(await sql(`select fails, locked_until from public.guest_login_fails where nickname_key = $1`, [key])).toEqual([{ fails: 1, locked_until: null }])
    // 잠금이 풀리면 그쪽에서도 다시 들어간다 (맞으면 줄이 지워진다)
    expect((await tryLogin(attacker, nick('잠금'), 'right-pass')).ok).toBe(true)
    expect(await sql(`select 1 from public.guest_login_fails where nickname_key = $1`, [key])).toEqual([])
    // 표는 누구에게도 열려 있지 않다
    await expect(anon.q(`select * from public.guest_login_fails`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`select * from public.guest_login_fails`)).rejects.toThrow(/permission denied/)
  })

  it('IPv6 는 회선(/64)마다 센다: 주소를 바꿔 가며 잠금과 한도를 비켜 갈 수 없다', async () => {
    const net = `2001:db8:${Math.floor(Math.random() * 60000).toString(16)}`
    const from = (ip: string) => guest({ 'cf-connecting-ip': ip })
    const tryLogin = (ip: string, password: string) => from(ip).rpc<Session & { wait?: number }>('guest_login', { p_nickname: nick('육'), p_password: password })
    await signup(nick('육'), 'right-pass')
    // 같은 /64 안에서 주소를 바꿔 가며 다섯 번 틀린다
    for (const ip of [`${net}:7::1`, `${net}:7::2`, `${net}:7:aaaa:bbbb:cccc:dddd`, `${net}:7:ffff:ffff:ffff:ffff`, `${net}:7:0:0:1:0`]) {
      expect(await tryLogin(ip, 'wrong'), ip).toEqual({ ok: false, error: 'bad_login' })
    }
    // 또 다른 주소로 와도 같은 곳으로 보고 받지 않는다
    expect(await tryLogin(`${net}:7::99`, 'right-pass')).toMatchObject({ ok: false, error: 'locked' })
    // 다른 회선(/64)은 따로다
    expect((await tryLogin(`${net}:8::1`, 'right-pass')).ok).toBe(true)
    // 하루 횟수도 한 줄로 센다
    const rows = await sql<{ hits: number }>(
      `select hits from public.rate_hits where bucket = 'guest_login' and day = app.today()
         and key = encode(sha256(convert_to((select salt from public.rate_salt where day = app.today()) || $1, 'UTF8')), 'hex')`, [`${net}:7::`])
    expect(rows).toEqual([{ hits: 5 }])
    // IPv4 는 주소 하나하나 따로 센다
    const v4 = `198.51.100.${Math.floor(Math.random() * 100) + 1}`
    for (let i = 0; i < 5; i++) expect((await from(v4).rpc<Res>('guest_login', { p_nickname: nick('육'), p_password: 'wrong' })).error).toBe('bad_login')
    expect((await from(v4).rpc<Res>('guest_login', { p_nickname: nick('육'), p_password: 'right-pass' })).error).toBe('locked')
    expect((await from(v4.replace(/\d+$/, '200')).rpc<Res>('guest_login', { p_nickname: nick('육'), p_password: 'right-pass' })).ok).toBe(true)
  })

  it('받을 수 없는 비밀번호(너무 길거나 없음)로 로그인해도 같은 답을 주고 똑같이 센다', async () => {
    const from = guest({ 'cf-connecting-ip': `192.0.2.${Math.floor(Math.random() * 200) + 1}` })
    await signup(nick('긴로그인'), 'right-pass')
    for (const name of [nick('긴로그인'), nick('없는긴로그인')]) {
      expect(await from.rpc<Res>('guest_login', { p_nickname: name, p_password: 'x'.repeat(100) })).toEqual({ ok: false, error: 'bad_login' })
      expect(await from.rpc<Res>('guest_login', { p_nickname: name, p_password: null })).toEqual({ ok: false, error: 'bad_login' })
      expect(await sql(`select fails from public.guest_login_fails where nickname_key = $1`, [name.toLowerCase()])).toEqual([{ fails: 2 }])
    }
  })

  it('로그인한 채로 비밀번호를 다시 넣는 자리는 계정마다 하루 20번까지 틀릴 수 있다', async () => {
    const s = await signup(nick('확인'), 'right-pass')
    const change = (old: string) => anon.rpc<Res>('guest_password', { p_token: s.token, p_old: old, p_new: 'other-pass1' })
    for (let i = 0; i < 19; i++) expect(await change('wrong')).toEqual({ ok: false, error: 'bad_password' })
    expect(await anon.rpc<Res>('guest_delete', { p_token: s.token, p_password: 'wrong' }), '지갑 없애기도 같은 횟수로 센다').toEqual({ ok: false, error: 'bad_password' })
    expect(await change('right-pass'), '스무 번 틀린 뒤에는 맞아도 오늘은 받지 않는다').toEqual({ ok: false, error: 'pw_locked' })
    expect(await anon.rpc<Res>('guest_delete', { p_token: s.token, p_password: 'right-pass' })).toEqual({ ok: false, error: 'pw_locked' })
    // 로그인과 지갑 보기는 그대로 된다
    expect((await login(nick('확인'), 'right-pass')).ok).toBe(true)
    expect((await wallet(s.token)).ok).toBe(true)
    // 스무 번이 차기 전에 맞으면 횟수가 지워진다
    const t = await signup(nick('확인2'), 'right-pass')
    for (let i = 0; i < 3; i++) expect(await anon.rpc<Res>('guest_password', { p_token: t.token, p_old: 'wrong', p_new: 'other-pass1' })).toEqual({ ok: false, error: 'bad_password' })
    expect(await anon.rpc<Res>('guest_password', { p_token: t.token, p_old: 'right-pass', p_new: 'other-pass1' })).toEqual({ ok: true })
    expect(await sql(`select 1 from public.rate_hits h join public.guest_accounts g on g.id::text = h.key where h.bucket = 'guest_pw_miss' and g.nickname = $1`, [nick('확인2')])).toEqual([])
  })

  it('한 곳에서 하루에 만들 수 있는 계정은 100개까지다 (매장 와이파이를 함께 쓰는 손님들이 막히지 않게)', async () => {
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
    const from = guest({ 'cf-connecting-ip': ip })
    const make = (name: string) => from.rpc<Res>('guest_signup', { p_nickname: nick(name), p_password: 'pass1234' })
    // 여섯 명이 잇달아 만들어도 된다
    for (let i = 0; i < 6; i++) expect((await make(`몰려${i}`)).ok).toBe(true)
    // 99번까지 센 것으로 해 두고 100번째와 101번째를 본다
    const moved = await sql(
      `update public.rate_hits set hits = 99 where bucket = 'guest_signup' and day = app.today()
         and key = encode(sha256(convert_to((select salt from public.rate_salt where day = app.today()) || $1, 'UTF8')), 'hex') returning hits`, [ip])
    expect(moved).toHaveLength(1)
    expect((await make('몰려99')).ok).toBe(true)
    expect(await make('몰려100')).toEqual({ ok: false, error: 'rate' })
    // 다른 곳에서는 그대로 만들 수 있다
    expect((await signup(nick('몰려다른곳'))).ok).toBe(true)
  })

  it('로그인은 기기 다섯 대까지 남는다 (여섯 번째로 들어오면 가장 오래된 것이 끊긴다)', async () => {
    const first = await signup(nick('기기'))
    const more: Session[] = []
    for (let i = 0; i < 5; i++) more.push(await login(nick('기기')))
    expect(await wallet(first.token), '가장 오래된 로그인').toEqual({ ok: false, error: 'session' })
    for (const s of more) expect((await wallet(s.token)).ok).toBe(true)
    expect(await sql(`select count(*)::int as n from public.guest_sessions s join public.guest_accounts g on g.id = s.guest_id where g.nickname = $1`, [nick('기기')])).toEqual([{ n: 5 }])
  })

  it('토큰이 없거나 틀리면 아무것도 볼 수 없고, 로그아웃하면 토큰이 죽는다', async () => {
    const s = await signup(nick('토큰'))
    for (const bad of ['', 'abc', 'f'.repeat(64), `${s.token}0`, null]) {
      expect(await anon.rpc<Res>('guest_wallet', { p_token: bad })).toEqual({ ok: false, error: 'session' })
      expect(await anon.rpc<Res>('guest_link_code', { p_token: bad })).toEqual({ ok: false, error: 'session' })
      expect(await anon.rpc<Res>('guest_unlink', { p_token: bad, p_member_id: a.storeId })).toEqual({ ok: false, error: 'session' })
      expect(await anon.rpc<Res>('guest_password', { p_token: bad, p_old: 'pass1234', p_new: 'newpass12' })).toEqual({ ok: false, error: 'session' })
      expect(await anon.rpc<Res>('guest_delete', { p_token: bad, p_password: 'pass1234' })).toEqual({ ok: false, error: 'session' })
    }
    // 기한이 지난 토큰
    await sql(`update public.guest_sessions set expires_at = now() - interval '1 second' where token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [s.token])
    expect(await wallet(s.token)).toEqual({ ok: false, error: 'session' })
    const again = await login(nick('토큰'))
    expect((await wallet(again.token)).ok).toBe(true)
    expect(await anon.rpc<Res>('guest_logout', { p_token: again.token })).toEqual({ ok: true })
    expect(await wallet(again.token)).toEqual({ ok: false, error: 'session' })
  })

  it('비밀번호를 바꾸면 다른 기기의 로그인이 끊긴다', async () => {
    const first = await signup(nick('비번'), 'old-pass1')
    const second = await login(nick('비번'), 'old-pass1')
    expect(await anon.rpc<Res>('guest_password', { p_token: second.token, p_old: 'nope', p_new: 'new-pass1' })).toEqual({ ok: false, error: 'bad_password' })
    expect(await anon.rpc<Res>('guest_password', { p_token: second.token, p_old: 'old-pass1', p_new: '123' })).toEqual({ ok: false, error: 'password' })
    expect(await anon.rpc<Res>('guest_password', { p_token: second.token, p_old: 'old-pass1', p_new: 'new-pass1' })).toEqual({ ok: true })
    expect(await wallet(first.token), '다른 기기').toEqual({ ok: false, error: 'session' })
    expect((await wallet(second.token)).ok, '바꾼 기기').toBe(true)
    expect(await login(nick('비번'), 'old-pass1')).toEqual({ ok: false, error: 'bad_login' })
    expect((await login(nick('비번'), 'new-pass1')).ok).toBe(true)
  })

  it('손님 토큰은 매장·관리자 기능에 통하지 않는다 (인증이 따로다)', async () => {
    const s = await signup(nick('분리'))
    // 손님 함수는 로그인 없는 요청으로 부른다. 매장 함수는 여전히 손님에게 닫혀 있다
    for (const [fn, args] of [
      ['ticket_member_search', {}], ['ticket_wallet_link', { p_member_id: a.storeId, p_code: '000000' }], ['ticket_wallet_unlink', { p_member_id: a.storeId }],
      ['admin_tickets', {}], ['store_clocks', {}],
    ] as [string, Record<string, unknown>][]) {
      await expect(anon.rpc(fn, args), fn).rejects.toThrow(/permission denied/)
    }
    // 토큰을 JWT 자리에 넣어도 쓸모가 없다: 손님 계정은 auth.users 에 없다
    expect(await sql(`select 1 from auth.users u join public.guest_accounts g on g.id = u.id`)).toEqual([])
    expect(s.token).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('지갑 연결', () => {
  let me: Session
  let you: Session
  let meNo = 0        // 내 지갑 번호 (장부에 닉네임과 함께 남는다)
  let own: Member     // a 매장의 회원
  let shared: Member  // 대회사 회원
  beforeAll(async () => {
    me = await signup(nick('나'))
    you = await signup(nick('너'))
    meNo = (await wallet(me.token)).no
    expect(meNo).toBeGreaterThan(0)
    own = await add(a.user, nick('매장 손님'))
    shared = await add(a.user, nick('대회 손님'), org)
    expect((await a.user.rpc<Res>('ticket_send', { p_member_id: own.id, p_count: 3 })).ok).toBe(true)
    expect((await a.user.rpc<Res>('ticket_send', { p_member_id: shared.id, p_count: 5 })).ok).toBe(true)
  })

  it('닉네임이 같아도 저절로 이어지지 않는다', async () => {
    await add(a.user, nick('나'))
    expect((await wallet(me.token)).holdings).toEqual([])
  })

  it('연결 코드는 6자리이고 10분 동안만, 손님마다 하나만 살아 있다', async () => {
    const first = await code(me.token)
    expect(first).toMatch(/^[0-9]{6}$/)
    const w = await wallet(me.token)
    expect(w.code).toBe(first)
    expect(w.code_until_ms! - Date.now()).toBeGreaterThan(9 * 60_000)
    expect(w.code_until_ms! - Date.now()).toBeLessThanOrEqual(10 * 60_000 + 5000)
    const second = await code(me.token)
    // 다시 만들면 앞의 코드는 못 쓴다
    if (second !== first) expect(await link(staffA, own.id, first)).toEqual({ ok: false, error: 'bad_code' })
    // 기한이 지난 코드
    await sql(`update public.guest_accounts set link_code_until = now() - interval '1 second' where nickname = $1`, [nick('나')])
    expect(await link(staffA, own.id, second)).toEqual({ ok: false, error: 'bad_code' })
    expect((await wallet(me.token)).code).toBeNull()
  })

  it('직원이 코드를 넣으면 먼저 누구의 지갑인지 알려 주고, 확인해야 이어진다', async () => {
    const value = await code(me.token)
    expect(await link(staffA, own.id, ` ${value.slice(0, 3)} ${value.slice(3)} `, false)).toEqual({ ok: true, confirm: true, nickname: nick('나') })
    expect((await wallet(me.token)).holdings, '확인 전에는 바뀌지 않는다').toEqual([])
    expect(await link(staffA, own.id, value)).toEqual({ ok: true, nickname: nick('나') })
    // 코드는 한 번 쓰면 없어진다
    expect((await wallet(me.token)).code).toBeNull()
    expect(await link(staffA, shared.id, value)).toEqual({ ok: false, error: 'bad_code' })
    // 회원 줄에 이어진 지갑이 보인다
    expect((await found(a.user, nick('매장 손님')))[0]).toMatchObject({ id: own.id, wallet: nick('나') })
    // 장부에 남는다 (티켓은 움직이지 않는다)
    const { rows } = await admin.rpc<{ rows: { kind: string; member_name: string; stock_delta: number; member_delta: number; memo: string; actor_role: string }[] }>(
      'admin_ticket_ledger', { p_member_id: own.id, p_kind: 'wallet_link' })
    expect(rows).toMatchObject([{ kind: 'wallet_link', member_name: nick('매장 손님'), stock_delta: 0, member_delta: 0, memo: `지갑: ${nick('나')} #${meNo}`, actor_role: 'staff' }])
  })

  it('이미 이어진 회원 줄, 같은 명단에 이미 이어진 지갑, 남의 매장 회원에는 이을 수 없다', async () => {
    const mine = await code(me.token)
    const other = await add(a.user, nick('다른 손님'))
    expect(await link(staffA, other.id, mine), '같은 매장 명단에 이 지갑이 이미 있다').toMatchObject({ ok: false, error: 'wallet_dup' })
    const yours = await code(you.token)
    expect(await link(staffA, own.id, yours), '이미 다른 지갑이 이어진 회원').toEqual({ ok: false, error: 'wallet_linked' })
    expect(await link(b.user, own.id, yours), '다른 매장의 회원').toEqual({ ok: false, error: 'no_member' })
    expect(await link(c.user, shared.id, yours), '협력 매장이 아닌 곳은 대회사 회원을 다룰 수 없다').toEqual({ ok: false, error: 'no_member' })
    // 대회사 명단은 다른 명단이므로 같은 지갑을 이을 수 있다 (b 매장이 이어도 된다)
    expect(await link(b.user, shared.id, mine)).toEqual({ ok: true, nickname: nick('나') })
  })

  it('틀린 코드는 직원 계정마다 하루 30번까지만 받는다', async () => {
    const target = await add(c.user, nick('막기'))
    for (let i = 0; i < 30; i++) expect(await link(c.user, target.id, '000000')).toEqual({ ok: false, error: 'bad_code' })
    const real = await code(you.token)
    expect(await link(c.user, target.id, real), '맞는 코드도 오늘은 받지 않는다').toEqual({ ok: false, error: 'code_locked' })
    expect((await found(c.user, nick('막기')))[0].wallet).toBeNull()
    // 같은 매장의 다른 직원은 이어서 일할 수 있다 (한 사람이 잘못 넣었다고 매장 전체가 멈추지 않는다)
    const staffC = as(await makeUser('store_staff', c.storeId))
    expect(await link(staffC, target.id, real, false)).toEqual({ ok: true, confirm: true, nickname: nick('너') })
    // 다른 매장도 영향이 없다
    expect(await link(b.user, (await add(b.user, nick('비 손님'))).id, real)).toEqual({ ok: true, nickname: nick('너') })
  })

  it('같은 코드를 두 곳에서 한꺼번에 넣어도 한 줄에만 이어진다', async () => {
    const twin = await signup(nick('쌍둥이'))
    const [m1, m2] = [await add(a.user, nick('동시 하나')), await add(a.user, nick('동시 둘'))]
    const value = await code(twin.token)
    const results = await Promise.all([link(a.user, m1.id, value), link(staffA, m2.id, value)])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(['bad_code', 'wallet_dup']).toContain(results.find((r) => !r.ok)!.error)
    expect((await wallet(twin.token)).holdings).toHaveLength(1)
    expect(await sql(`select count(*)::int as n from public.ticket_ledger where kind = 'wallet_link' and member_id = any($1::uuid[])`, [[m1.id, m2.id]])).toEqual([{ n: 1 }])
    // 다른 손님이 쓰던 코드가 기한이 지난 채 남아 있어도 새 코드를 만드는 데 걸리지 않는다
    await sql(`update public.guest_accounts set link_code = '424242', link_code_until = now() - interval '1 minute' where nickname = $1`, [nick('쌍둥이')])
    for (let i = 0; i < 3; i++) expect(await code(you.token)).toMatch(/^[0-9]{6}$/)
    expect((await wallet(twin.token)).code, '기한이 지난 코드는 보이지 않는다').toBeNull()
  })

  it('지갑에는 내 티켓과 쓸 수 있는 매장, 그 티켓을 받는 게임이 나온다', async () => {
    const own1 = await makeTournament(a, { name: '매장 티켓 게임', is_public: true })
    const org1 = await makeTournament(b, { name: '대회 티켓 게임 B', is_public: true })
    const hidden = await makeTournament(a, { name: '비공개 대회 게임', is_public: false })
    const wrong = await makeTournament(c, { name: '남의 매장 게임', is_public: true })
    expect((await a.user.rpc<Res>('ticket_setup', { p_tournament_id: own1.tournament_id, p_cost: 1 })).ok).toBe(true)
    expect((await b.user.rpc<Res>('ticket_setup', { p_tournament_id: org1.tournament_id, p_cost: 2, p_org_id: org, p_set_org: true })).ok).toBe(true)
    expect((await a.user.rpc<Res>('ticket_setup', { p_tournament_id: hidden.tournament_id, p_cost: 2, p_org_id: org, p_set_org: true })).ok).toBe(true)
    expect((await c.user.rpc<Res>('ticket_setup', { p_tournament_id: wrong.tournament_id, p_cost: 1 })).ok).toBe(true)

    const w = await wallet(me.token)
    expect(w.holdings.map((h) => [h.kind, h.label, h.balance, h.member_name])).toEqual([
      ['org', `지갑 대회사 ${tag}`, 5, nick('대회 손님')],
      ['store', 'gw-a 매장', 3, nick('매장 손님')],
    ])
    const [orgHold, storeHold] = w.holdings
    expect(orgHold).toMatchObject({ member_id: shared.id, member_no: shared.no, active: true })
    // 대회사 티켓은 협력 매장 모두에서, 매장 티켓은 그 매장에서만
    expect(orgHold.stores.map((s) => s.id).sort()).toEqual([a.storeId, b.storeId].sort())
    expect(storeHold.stores.map((s) => s.id)).toEqual([a.storeId])
    // 공개된 게임만, 종류가 맞는 것만
    expect(orgHold.games.map((g) => g.name)).toEqual(['대회 티켓 게임 B'])
    expect(orgHold.games[0]).toMatchObject({ tournament_id: org1.tournament_id, clock_id: org1.clock_id, store_name: 'gw-b 매장', cost: 2, status: 'scheduled' })
    expect(storeHold.games.map((g) => g.name)).toEqual(['매장 티켓 게임'])

    // 예약 시각이 지나 저절로 시작한 게임은 "진행 중"으로 나온다 (저장된 값은 아직 scheduled 다)
    // (예약 시각을 바꾸면 클락이 다시 맞춰지므로, 맞춰진 시각을 그 뒤에 과거로 옮긴다)
    await sql(`update public.tournaments set start_at = now() - interval '2 minutes', auto_start = true where id = $1`, [own1.tournament_id])
    await sql(`update public.tournament_clocks set armed_at = now() - interval '10 minutes' where id = $1`, [own1.clock_id])
    expect(await sql(`select status from public.tournament_clocks where id = $1`, [own1.clock_id])).toEqual([{ status: 'scheduled' }])
    expect((await wallet(me.token)).holdings[1].games).toMatchObject([{ name: '매장 티켓 게임', status: 'running' }])
    // 손님 화면에서 숨긴 클락, 보관한 게임은 지갑에도 나오지 않는다
    await sql(`update public.tournament_clocks set is_hidden = true where id = $1`, [org1.clock_id])
    expect((await wallet(me.token)).holdings[0].games).toEqual([])
    await sql(`update public.tournament_clocks set is_hidden = false where id = $1`, [org1.clock_id])
    expect((await wallet(me.token)).holdings[0].games).toHaveLength(1)
    await sql(`update public.tournaments set archived_at = now() where id = $1`, [own1.tournament_id])
    expect((await wallet(me.token)).holdings[1].games).toEqual([])
    // 클락이 둘인 게임에서 먼저 만든 클락만 저절로 끝났으면(저장된 값은 아직 running) 남은 클락으로 게임이 나온다
    const second = await b.user.rpc<string>('add_clock', { p_tournament_id: org1.tournament_id })
    await sql(
      `update public.tournament_clocks set status = 'running', seg_index = 0, seg_elapsed_ms = 0, break_ms = 0, auto_advance = true, after_last = 'finish',
              timeline = jsonb_build_array(jsonb_set(timeline -> 0, '{d}', '60')), anchor_at = now() - interval '5 minutes', started_at = now() - interval '5 minutes'
       where id = $1`, [org1.clock_id])
    expect(await sql(`select status, (app.clock_resolve(c, null, false, now())).status as now_status from public.tournament_clocks c where id = $1`, [org1.clock_id]))
      .toEqual([{ status: 'running', now_status: 'finished' }])
    expect((await wallet(me.token)).holdings[0].games).toMatchObject([{ tournament_id: org1.tournament_id, clock_id: second, status: 'scheduled' }])

    // 쓰면 보유 수와 내역이 따라온다 (어느 매장에서 쓰였는지 보인다)
    expect((await b.user.rpc<Res>('ticket_enter', { p_tournament_id: org1.tournament_id, p_member_id: shared.id, p_source: 'member' })).ok).toBe(true)
    const after = await wallet(me.token)
    expect(after.holdings[1]).toMatchObject({ kind: 'org', balance: 3 })
    expect(after.history.slice(0, 3).map((h) => [h.kind, h.delta, h.after, h.store_name, h.label, h.tournament_name])).toEqual([
      ['entry_member', -2, 3, 'gw-b 매장', `지갑 대회사 ${tag}`, '대회 티켓 게임 B'],
      ['send', 5, 5, 'gw-a 매장', `지갑 대회사 ${tag}`, ''],
      ['send', 3, 3, 'gw-a 매장', 'gw-a 매장', ''],
    ])
  })

  it('계정마다 완전히 나뉜다: 남의 지갑은 보이지 않고 끊을 수도 없다', async () => {
    const w = await wallet(you.token)
    expect(w.nickname).toBe(nick('너'))
    expect(w.holdings.map((h) => h.member_name)).toEqual([nick('비 손님')])
    expect(w.history).toEqual([])
    // 남의 회원 줄을 끊으려 해도 아무 일도 없다
    expect(await anon.rpc<Res>('guest_unlink', { p_token: you.token, p_member_id: own.id })).toEqual({ ok: true })
    expect((await wallet(me.token)).holdings).toHaveLength(2)
    expect(await sql(`select 1 from public.ticket_ledger where member_id = $1 and kind = 'wallet_unlink'`, [own.id]), '아무 일도 없었으니 기록도 없다').toEqual([])
  })

  it('사용 중지된 매장과 꺼진 대회사는 쓸 수 있는 곳에서 빠진다', async () => {
    await sql(`update public.stores set is_listed = false where id = $1`, [b.storeId])
    let w = await wallet(me.token)
    expect(w.holdings.find((h) => h.kind === 'org')!.stores.map((s) => s.id), '목록에서 숨긴 매장').toEqual([a.storeId])
    expect(w.holdings.find((h) => h.kind === 'org')!.games).toEqual([])
    await sql(`update public.stores set is_listed = true where id = $1`, [b.storeId])
    await admin.rpc('admin_ticket_org_save', { p_id: org, p_name: `지갑 대회사 ${tag}`, p_is_active: false })
    w = await wallet(me.token)
    expect(w.holdings.find((h) => h.kind === 'org')).toMatchObject({ active: false, balance: 3, stores: [], games: [] })
    await admin.rpc('admin_ticket_org_save', { p_id: org, p_name: `지갑 대회사 ${tag}`, p_is_active: true })
    expect((await wallet(me.token)).holdings.find((h) => h.kind === 'org')!.stores).toHaveLength(2)
  })

  it('연결 끊기: 손님 스스로, 또는 운영자가 (직원은 못 한다)', async () => {
    await expect(staffA.rpc('ticket_wallet_unlink', { p_member_id: own.id })).rejects.toThrow(/store operator required/)
    expect(await b.user.rpc<Res>('ticket_wallet_unlink', { p_member_id: own.id }), '다른 매장').toEqual({ ok: false, error: 'no_member' })
    expect(await a.user.rpc<Res>('ticket_wallet_unlink', { p_member_id: own.id })).toEqual({ ok: true })
    expect((await wallet(me.token)).holdings.map((h) => h.kind)).toEqual(['org'])
    expect((await found(a.user, nick('매장 손님')))[0]).toMatchObject({ wallet: null, balance: 3 })
    const { rows } = await admin.rpc<{ rows: { kind: string; memo: string; actor_role: string }[] }>('admin_ticket_ledger', { p_member_id: own.id, p_kind: 'wallet_unlink' })
    expect(rows).toMatchObject([{ kind: 'wallet_unlink', memo: `지갑: ${nick('나')} #${meNo}`, actor_role: 'operator' }])
    // 손님이 스스로 끊는다
    expect(await anon.rpc<Res>('guest_unlink', { p_token: me.token, p_member_id: shared.id })).toEqual({ ok: true })
    expect((await wallet(me.token)).holdings).toEqual([])
    expect((await found(a.user, nick('대회 손님'), org))[0]).toMatchObject({ wallet: null, balance: 3 })
    // 손님이 끊은 것도 관리자 기록에 남는다 (이어 준 매장 앞으로: 이 회원은 b 매장이 이었다)
    const mine = await admin.rpc<{ rows: { kind: string; store_id: string; org_id: string; memo: string; actor: string; actor_role: string; member_after: number }[] }>(
      'admin_ticket_ledger', { p_member_id: shared.id, p_kind: 'wallet_unlink' })
    expect(mine.rows).toMatchObject([{ store_id: b.storeId, org_id: org, memo: `지갑: ${nick('나')} #${meNo} (손님이 끊음)`, actor: '손님', actor_role: '', member_after: 3 }])
  })

  it('탈퇴하면 계정과 로그인이 지워지고, 티켓은 매장의 회원 줄에 남는다', async () => {
    const value = await code(me.token)
    expect((await link(staffA, own.id, value)).ok).toBe(true)
    expect(await anon.rpc<Res>('guest_delete', { p_token: me.token, p_password: 'wrong-one' })).toEqual({ ok: false, error: 'bad_password' })
    expect(await anon.rpc<Res>('guest_delete', { p_token: me.token, p_password: 'pass1234' })).toEqual({ ok: true })
    expect(await wallet(me.token)).toEqual({ ok: false, error: 'session' })
    expect(await login(nick('나'))).toEqual({ ok: false, error: 'bad_login' })
    expect((await found(a.user, nick('매장 손님')))[0]).toMatchObject({ wallet: null, balance: 3 })
    const gone = await admin.rpc<{ rows: { memo: string; actor: string }[] }>('admin_ticket_ledger', { p_member_id: own.id, p_kind: 'wallet_unlink' })
    expect(gone.rows[0]).toMatchObject({ memo: `지갑: ${nick('나')} #${meNo} (손님이 지갑을 없앰)`, actor: '손님' })
    expect(await sql(`select 1 from public.guest_sessions s join public.guest_accounts g on g.id = s.guest_id where g.nickname = $1`, [nick('나')])).toEqual([])
    // 같은 닉네임으로 다시 가입할 수 있고, 지갑은 비어 있다 (다시 연결해야 보인다)
    const back = await signup(nick('나'))
    const fresh = await wallet(back.token)
    expect(fresh.holdings).toEqual([])
    expect(fresh.no, '닉네임이 같아도 다른 지갑이다: 번호가 다르다').not.toBe(meNo)
  })
})
