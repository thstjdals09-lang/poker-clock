// 실제 화면이 쓰는 경로(supabase-js → REST·로그인·실시간·저장소·함수)로 처음부터 끝까지 확인한다.
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deriveClock, type ClockState } from '../../src/engine/clock.ts'
import { adminCall, adminClient, client, listen, login, makeStore, rpc, waitFor, type ApiStore } from './helpers.ts'

let admin: SupabaseClient
let a: ApiStore
let b: ApiStore
let c: ApiStore
const open: SupabaseClient[] = []

beforeAll(async () => {
  admin = await adminClient()
  a = await makeStore(admin, 'gangnam')
  b = await makeStore(admin, 'hongdae')
  c = await makeStore(admin, 'busan')
  open.push(admin, a.c, b.c, c.c)
})

afterAll(async () => {
  for (const x of open) await x.removeAllChannels()
})

describe('계정 발급과 로그인', () => {
  it('관리자가 매장 3곳을 만들고 각 계정으로 로그인한다', async () => {
    const stores = await rpc<any[]>(admin, 'admin_stores')
    for (const s of [a, b, c]) {
      const row = stores.find((x) => x.id === s.storeId)
      expect(row).toMatchObject({ slug: s.slug, is_active: true, structures: 3 })
      expect(row.accounts.map((x: any) => x.login_id)).toEqual([s.loginId])
      const ctx = await rpc(s.c, 'my_context')
      expect(ctx).toMatchObject({ active: true, user: { login_id: s.loginId, role: 'store_operator' }, store: { id: s.storeId } })
    }
  })

  it('틀린 비밀번호와 없는 아이디는 거절된다', async () => {
    await expect(login(a.loginId, 'wrong-password')).rejects.toThrow(/Invalid login credentials/)
    await expect(login('nobody-here', 'whatever123')).rejects.toThrow(/Invalid login credentials/)
  })

  it('비밀번호는 해시로만 저장된다', async () => {
    const { default: pg } = await import('pg')
    const { stack } = await import('./helpers.ts')
    const db = new pg.Client({ connectionString: stack().dbUrl })
    await db.connect()
    try {
      const { rows } = await db.query(`select encrypted_password from auth.users where email like $1`, [`${a.loginId}@%`])
      expect(rows[0].encrypted_password).toMatch(/^\$2[aby]\$/)
      expect(rows[0].encrypted_password).not.toContain(a.password)
      const cols = await db.query(`select column_name from information_schema.columns where table_schema = 'public' and column_name ilike '%password%'`)
      expect(cols.rows).toEqual([])
    } finally {
      await db.end()
    }
  })

  it('매장 계정과 손님은 계정 발급 기능을 쓸 수 없다', async () => {
    const body = { action: 'create_store', name: 'x', slug: 'evil-store', login_id: 'evil001', password: 'password1234' }
    expect(await adminCall(a.c, body)).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(a.c, { action: 'reset_password', user_id: 'x', password: 'password1234' })).toMatchObject({ ok: false, error: 'forbidden' })
    const guest = client()
    const res = await adminCall(guest, body)
    expect(res.ok).toBe(false)
    expect((await rpc<any[]>(admin, 'admin_stores')).some((s) => s.slug === 'evil-store')).toBe(false)
  })

  it('잘못된 입력과 중복은 매장을 남기지 않고 거절된다', async () => {
    const count = async () => (await rpc<any[]>(admin, 'admin_stores')).length
    const before = await count()
    const base = { action: 'create_store', name: '새 매장', slug: 'new-store-1', login_id: 'newstore1', password: 'password1234' }
    expect(await adminCall(admin, { ...base, login_id: 'A b' })).toMatchObject({ ok: false, error: 'invalid_login_id' })
    expect(await adminCall(admin, { ...base, password: 'short' })).toMatchObject({ ok: false, error: 'invalid_password' })
    expect(await adminCall(admin, { ...base, slug: 'Bad Slug' })).toMatchObject({ ok: false, error: 'invalid_slug' })
    expect(await adminCall(admin, { ...base, slug: a.slug })).toMatchObject({ ok: false, error: 'slug_taken' })
    expect(await adminCall(admin, { ...base, login_id: a.loginId })).toMatchObject({ ok: false, error: 'login_id_taken' })
    expect(await count()).toBe(before)
  })

  it('관리자 계정: 관리자만 목록을 보고 추가·비밀번호 변경·삭제를 한다. 자기 계정은 지울 수 없다', async () => {
    const tag = Math.random().toString(36).slice(2, 8)
    const loginId = `subadmin${tag}`
    // 매장 계정과 손님은 쓸 수 없다
    for (const action of ['list_admins', 'create_admin', 'reset_admin_password', 'delete_admin']) {
      expect(await adminCall(a.c, { action, login_id: `evil${tag}`, password: 'password1234', user_id: 'x' }), action).toMatchObject({ ok: false, error: 'forbidden' })
      expect((await adminCall(client(), { action, login_id: `evil${tag}`, password: 'password1234', user_id: 'x' })).ok, action).toBe(false)
    }
    const me = (await rpc(admin, 'my_context')).user.id
    expect(await adminCall(admin, { action: 'create_admin', login_id: 'A b', password: 'password1234' })).toMatchObject({ ok: false, error: 'invalid_login_id' })
    expect(await adminCall(admin, { action: 'create_admin', login_id: loginId, password: 'short' })).toMatchObject({ ok: false, error: 'invalid_password' })
    expect(await adminCall(admin, { action: 'create_admin', login_id: a.loginId, password: 'password1234' })).toMatchObject({ ok: false, error: 'login_id_taken' })

    const made = await adminCall(admin, { action: 'create_admin', login_id: loginId, password: 'first-pass-1234', display_name: '부관리자' })
    expect(made).toMatchObject({ ok: true })
    const sub = await login(loginId, 'first-pass-1234')
    expect(await rpc(sub, 'my_context')).toMatchObject({ active: true, store: null, user: { role: 'super_admin', login_id: loginId, display_name: '부관리자' } })
    const listed = await adminCall(admin, { action: 'list_admins' })
    expect(listed.me).toBe(me)
    expect(listed.admins.map((x: any) => x.login_id)).toEqual(expect.arrayContaining(['admin', loginId]))
    expect(Object.keys(listed.admins[0]).sort(), '비밀번호·이메일 같은 값은 내려가지 않는다').toEqual(['created_at', 'display_name', 'id', 'is_active', 'login_id'])

    // 매장 운영자용 기능으로는 관리자 계정을, 관리자용 기능으로는 운영자 계정을 건드릴 수 없다
    const operatorId = (await rpc(a.c, 'my_context')).user.id
    expect(await adminCall(admin, { action: 'reset_password', user_id: made.user_id, password: 'password1234' })).toMatchObject({ ok: false, error: 'not_found' })
    expect(await adminCall(admin, { action: 'reset_admin_password', user_id: operatorId, password: 'password1234' })).toMatchObject({ ok: false, error: 'not_found' })
    expect(await adminCall(admin, { action: 'delete_admin', user_id: operatorId })).toMatchObject({ ok: false, error: 'not_found' })
    expect((await rpc(a.c, 'my_context')).active).toBe(true)

    expect(await adminCall(admin, { action: 'reset_admin_password', user_id: made.user_id, password: 'second-pass-1234' })).toMatchObject({ ok: true })
    await expect(login(loginId, 'first-pass-1234')).rejects.toThrow(/Invalid login credentials/)
    await login(loginId, 'second-pass-1234')

    // 자기 계정은 지울 수 없다 (관리자가 한 명도 없게 되지 않는다)
    expect(await adminCall(admin, { action: 'delete_admin', user_id: me })).toMatchObject({ ok: false, error: 'self' })
    expect(await adminCall(sub, { action: 'delete_admin', user_id: made.user_id })).toMatchObject({ ok: false, error: 'self' })
    expect(await adminCall(admin, { action: 'delete_admin', user_id: made.user_id })).toMatchObject({ ok: true })
    await expect(login(loginId, 'second-pass-1234')).rejects.toThrow(/Invalid login credentials/)
    // 지워진 관리자의 남은 접속은 더 이상 관리자가 아니다
    expect(await adminCall(sub, { action: 'list_admins' })).toMatchObject({ ok: false })
    expect((await adminCall(admin, { action: 'list_admins' })).admins.some((x: any) => x.login_id === loginId)).toBe(false)
  })

  it('비밀번호 재설정, 계정 비활성화', async () => {
    const s = await makeStore(admin, 'temp')
    const [{ accounts }] = (await rpc<any[]>(admin, 'admin_stores')).filter((x) => x.id === s.storeId)
    const userId = accounts[0].id

    expect(await adminCall(admin, { action: 'reset_password', user_id: userId, password: 'brand-new-pass-1' })).toMatchObject({ ok: true })
    await expect(login(s.loginId, s.password)).rejects.toThrow(/Invalid login credentials/)
    const again = await login(s.loginId, 'brand-new-pass-1')
    expect((await rpc(again, 'my_context')).active).toBe(true)

    expect(await adminCall(admin, { action: 'set_active', user_id: userId, active: false })).toMatchObject({ ok: true })
    // 이미 로그인해 있던 접속도 즉시 막힌다
    expect((await rpc(again, 'my_context')).active).toBe(false)
    await expect(rpc(again, 'store_clocks')).rejects.toThrow(/store operator required/)
    await expect(login(s.loginId, 'brand-new-pass-1')).rejects.toThrow(/banned/i)

    expect(await adminCall(admin, { action: 'set_active', user_id: userId, active: true })).toMatchObject({ ok: true })
    expect((await rpc(await login(s.loginId, 'brand-new-pass-1'), 'my_context')).active).toBe(true)

    // 관리자 계정은 이 기능으로 건드릴 수 없다
    const me = (await rpc(admin, 'my_context')).user.id
    expect(await adminCall(admin, { action: 'reset_password', user_id: me, password: 'hacked-pass-123' })).toMatchObject({ ok: false, error: 'not_found' })
    expect(await adminCall(admin, { action: 'delete_account', user_id: me })).toMatchObject({ ok: false, error: 'not_found' })
  })

  it('매장 삭제는 확인용 주소가 맞아야 하고, 계정까지 함께 지운다', async () => {
    const s = await makeStore(admin, 'gone')
    expect(await adminCall(admin, { action: 'delete_store', store_id: s.storeId, confirm_slug: 'wrong' })).toMatchObject({ ok: false, error: 'confirm_mismatch' })
    expect(await adminCall(admin, { action: 'delete_store', store_id: s.storeId, confirm_slug: s.slug })).toMatchObject({ ok: true })
    await expect(login(s.loginId, s.password)).rejects.toThrow(/Invalid login credentials/)
    expect((await rpc<any[]>(admin, 'admin_stores')).some((x) => x.id === s.storeId)).toBe(false)
  })
})

describe('REST 로 본 매장 격리', () => {
  let bTournament: string
  let bClock: string

  beforeAll(async () => {
    ;({ tournament_id: bTournament, clock_id: bClock } = await rpc(b.c, 'create_tournament', { p: { name: 'B 매장 게임' } }))
  })

  it('A 매장 계정으로 B 매장 데이터를 읽을 수 없다', async () => {
    for (const table of ['tournaments', 'tournament_clocks', 'structures', 'structure_levels', 'clock_events']) {
      const { data, error } = await a.c.from(table).select('*').eq('store_id', b.storeId)
      expect(error, table).toBeNull()
      expect(data, table).toEqual([])
    }
    const { data } = await a.c.from('stores').select('id')
    expect(data).toEqual([{ id: a.storeId }])
  })

  it('A 매장 계정으로 B 매장 데이터를 바꿀 수 없다', async () => {
    const upd = await a.c.from('tournaments').update({ name: 'hacked' }).eq('id', bTournament).select()
    expect(upd.data).toEqual([])
    const del = await a.c.from('tournaments').delete().eq('id', bTournament).select()
    expect(del.data).toEqual([])
    const ins = await a.c.from('tournaments').insert({ store_id: b.storeId, name: 'x' })
    expect(ins.error?.code).toBe('42501')
    expect(await rpc(a.c, 'clock_command', { p_clock_id: bClock, p_cmd: 'start' })).toEqual({ ok: false, error: 'not_found' })
    const { data } = await b.c.from('tournaments').select('name').eq('id', bTournament).single()
    expect(data?.name).toBe('B 매장 게임')
  })

  it('손님은 테이블과 운영 함수에 접근할 수 없다', async () => {
    const guest = client()
    for (const table of ['stores', 'users', 'tournaments', 'tournament_clocks', 'clock_events']) {
      const { data, error } = await guest.from(table).select('*')
      expect(data, table).toBeNull()
      expect(error?.code, table).toBe('42501')
    }
    for (const fn of ['store_clocks', 'my_context', 'admin_stores']) {
      const { error } = await guest.rpc(fn)
      expect(error?.code, fn).toBe('42501')
    }
    const { error } = await guest.rpc('clock_command', { p_clock_id: bClock, p_cmd: 'finish' })
    expect(error?.code).toBe('42501')
  })

  it('위조하거나 만료된 토큰은 거절된다', async () => {
    const { createClient } = await import('@supabase/supabase-js')
    const { stack } = await import('./helpers.ts')
    const forged = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
      Buffer.from(JSON.stringify({ role: 'service_role', sub: 'x', exp: 9999999999 })).toString('base64url') + '.AAAA'
    const bad = createClient(stack().url, stack().anonKey, {
      global: { headers: { Authorization: `Bearer ${forged}` } }, auth: { persistSession: false },
    })
    const { data, error } = await bad.from('stores').select('*')
    expect(data).toBeNull()
    expect(error).not.toBeNull()
  })
})

describe('손님 화면과 실시간', () => {
  it('손님은 모든 매장의 공개 토너먼트를 보고, 조작은 신호로 즉시 전달된다', async () => {
    const guest = client()
    open.push(guest)
    const { clock_id } = await rpc(a.c, 'create_tournament', { p: { name: 'MAIN EVENT' } })
    const { clock_id: other } = await rpc(c.c, 'create_tournament', { p: { name: 'BUSAN DAILY' } })

    const lobby = await rpc(guest, 'public_lobby')
    const names = lobby.clocks.map((x: any) => `${x.store.slug}:${x.name}`)
    expect(names).toContain(`${a.slug}:MAIN EVENT`)
    expect(names).toContain(`${c.slug}:BUSAN DAILY`)
    expect(lobby.stores.map((s: any) => s.slug)).toEqual(expect.arrayContaining([a.slug, b.slug, c.slug]))

    const lobbySignals = await listen(guest, 'lobby', 'clock')
    const clockSignals = await listen(guest, `clock:${clock_id}`, 'clock')
    expect(lobbySignals.status()).toBe('SUBSCRIBED')
    expect(clockSignals.status()).toBe('SUBSCRIBED')

    const t0 = Date.now()
    const started = await rpc(a.c, 'clock_command', { p_clock_id: clock_id, p_cmd: 'start' })
    expect(started.ok).toBe(true)
    const signal = await waitFor(() => clockSignals.received.find((m) => m.v === started.clock.version), 5000, 'clock signal')
    const latency = Date.now() - t0
    expect(signal).toEqual({ id: clock_id, v: started.clock.version, m: started.clock.meta_rev, op: 'update' })
    expect(latency).toBeLessThan(2000)
    await waitFor(() => lobbySignals.received.some((m) => m.id === clock_id), 5000, 'lobby signal')

    // 신호를 받은 화면은 DB 에서 상태를 다시 읽는다
    const [state] = await rpc<any[]>(guest, 'public_clock_states', { p_ids: [clock_id] })
    expect(state).toMatchObject({ status: 'running', version: started.clock.version })

    // 다른 매장의 조작은 이 클락 채널로 오지 않는다
    const before = clockSignals.received.length
    await rpc(c.c, 'clock_command', { p_clock_id: other, p_cmd: 'start' })
    await waitFor(() => lobbySignals.received.some((m) => m.id === other), 5000, 'other store signal')
    expect(clockSignals.received.length).toBe(before)
  })

  it('새로고침(새 접속)해도 같은 시각이 계산된다', async () => {
    const { clock_id } = await rpc(a.c, 'create_tournament', { p: { name: 'REFRESH' } })
    await rpc(a.c, 'clock_command', { p_clock_id: clock_id, p_cmd: 'start' })
    const view = async () => {
      const fresh = client()
      const [clock] = await rpc<ClockState[]>(fresh, 'public_clocks', { p_ids: [clock_id] })
      const now = await rpc<number>(fresh, 'server_now')
      return { end: now + deriveClock(clock, now).remainingMs, clock }
    }
    const first = await view()
    await new Promise((r) => setTimeout(r, 700))
    const second = await view()
    // 레벨이 끝나는 절대 시각은 언제, 어느 화면에서 계산해도 같다
    expect(second.end).toBe(first.end)
    expect(second.clock).toEqual(first.clock)
  })

  it('손님은 운영 채널을 구독할 수 없고, 채널에 보낼 수도 없다', async () => {
    const guest = client()
    const victim = client()
    open.push(guest, victim)
    const ops = await listen(guest, `ops:${a.storeId}`, 'clock')
    expect(ops.status()).toBe('CHANNEL_ERROR')

    const seen = await listen(victim, 'lobby', 'clock')
    const attacker = await listen(guest, 'lobby', 'clock')
    expect(attacker.status()).toBe('SUBSCRIBED')
    await attacker.channel.send({ type: 'broadcast', event: 'clock', payload: { id: 'fake', v: 999, m: 1, op: 'update' } })
    await new Promise((r) => setTimeout(r, 400))
    expect(seen.received.some((m) => m.id === 'fake')).toBe(false)
  })

  it('운영 채널은 자기 매장 계정만 구독한다', async () => {
    const own = await listen(a.c, `ops:${a.storeId}`, 'clock')
    expect(own.status()).toBe('SUBSCRIBED')
    const others = await listen(b.c, `ops:${a.storeId}`, 'clock')
    expect(others.status()).toBe('CHANNEL_ERROR')

    const { clock_id } = await rpc(a.c, 'create_tournament', { p: { name: '비공개', is_public: false } })
    await waitFor(() => own.received.some((m) => m.id === clock_id), 5000, 'ops signal')
  })
})

describe('파일 업로드', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

  it('자기 매장 폴더에 올린 로고는 누구나 볼 수 있다', async () => {
    const path = `${a.storeId}/logo.png`
    const up = await a.c.storage.from('images').upload(path, new Blob([png], { type: 'image/png' }), { upsert: true })
    expect(up.error).toBeNull()
    const url = client().storage.from('images').getPublicUrl(path).data.publicUrl
    const res = await fetch(url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true)
    const { error } = await a.c.from('stores').update({ logo_path: path }).eq('id', a.storeId)
    expect(error).toBeNull()
  })

  it('다른 매장 폴더·허용되지 않은 형식·손님 업로드는 거절된다', async () => {
    const blob = new Blob([png], { type: 'image/png' })
    expect((await a.c.storage.from('images').upload(`${b.storeId}/x.png`, blob)).error).not.toBeNull()
    expect((await client().storage.from('images').upload(`${a.storeId}/guest.png`, blob)).error).not.toBeNull()
    expect((await a.c.storage.from('images').upload(`${a.storeId}/x.html`, new Blob(['<script>'], { type: 'text/html' }))).error).not.toBeNull()
    // 다른 매장의 파일은 지워지지 않는다
    await b.c.storage.from('images').upload(`${b.storeId}/keep.png`, blob, { upsert: true })
    await a.c.storage.from('images').remove([`${b.storeId}/keep.png`])
    expect((await fetch(client().storage.from('images').getPublicUrl(`${b.storeId}/keep.png`).data.publicUrl)).status).toBe(200)
  })
})
