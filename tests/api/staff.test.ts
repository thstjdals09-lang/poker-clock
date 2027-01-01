// 직원 계정: 운영자가 만들고, 직원은 로그인해 진행 조작만 한다 (Edge Function admin-users 의 staff_* 동작).
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, it } from 'vitest'
import { adminCall, adminClient, client, login, makeStore, rpc, type ApiStore } from './helpers.ts'

let admin: SupabaseClient
let a: ApiStore
let b: ApiStore
let aOperatorId = ''
let bOperatorId = ''
let staffId = ''
let clockId = ''
const tag = Math.random().toString(36).slice(2, 8)
const staffLogin = `staff${tag}`
const PASSWORD = 'staff-pass-1234'

beforeAll(async () => {
  admin = await adminClient()
  a = await makeStore(admin, 'stfa')
  b = await makeStore(admin, 'stfb')
  aOperatorId = (await rpc(a.c, 'my_context')).user.id
  bOperatorId = (await rpc(b.c, 'my_context')).user.id
  clockId = (await rpc(a.c, 'create_tournament', { p: { name: 'STAFF GAME' } })).clock_id
})

describe('직원 계정', () => {
  it('운영자가 직원 계정을 만든다. 대상 매장은 요청 본문이 아니라 운영자의 매장이다', async () => {
    // 본문에 다른 매장 id 를 넣어도 쓰이지 않는다
    const made = await adminCall(a.c, { action: 'staff_create', login_id: staffLogin, password: PASSWORD, display_name: ' 김직원 ', store_id: b.storeId })
    expect(made).toMatchObject({ ok: true })
    staffId = made.user_id
    const s = await login(staffLogin, PASSWORD)
    expect(await rpc(s, 'my_context')).toMatchObject({
      active: true, user: { id: staffId, role: 'store_staff', display_name: '김직원' }, store: { id: a.storeId },
    })
    // 운영자는 자기 매장 직원을 목록으로 본다. 다른 매장 운영자에게는 보이지 않는다
    const mine = await a.c.from('users').select('id, login_id').eq('role', 'store_staff')
    expect(mine.data).toEqual([{ id: staffId, login_id: staffLogin }])
    expect((await b.c.from('users').select('id').eq('role', 'store_staff')).data).toEqual([])
  })

  it('직원은 우리 매장 클락의 진행 조작만 한다', async () => {
    const s = await login(staffLogin, PASSWORD)
    expect((await rpc<any[]>(s, 'store_clocks')).map((c) => c.id)).toEqual([clockId])
    const started = await rpc(s, 'clock_command', { p_clock_id: clockId, p_cmd: 'start' })
    expect(started.ok).toBe(true)
    expect(await rpc(s, 'clock_command', { p_clock_id: clockId, p_cmd: 'reset' })).toEqual({ ok: false, error: 'forbidden' })
    await expect(rpc(s, 'create_tournament', { p: { name: '직원이 만든 게임' } })).rejects.toThrow(/store operator required/)
    // 설정 테이블은 REST 로도 보이지 않고 고쳐지지 않는다
    expect((await s.from('tournaments').select('id')).data).toEqual([])
    expect((await s.from('structures').select('id')).data).toEqual([])
    expect((await s.from('stores').select('id')).data).toEqual([])
    expect((await s.from('tournaments').update({ name: 'hacked' }).eq('store_id', a.storeId).select('id')).data ?? []).toEqual([])
    expect((await a.c.from('tournaments').select('name')).data).toEqual([{ name: 'STAFF GAME' }])
    // 운영 기록에는 직원의 이름과 아이디가 남는다
    const log = await a.c.from('clock_events').select('actor_name, kind').eq('clock_id', clockId).order('id', { ascending: false }).limit(1)
    expect(log.data).toEqual([{ actor_name: `김직원 (${staffLogin})`, kind: 'start' }])
    // 운영자가 한 스트럭쳐 변경·초기화는 직원이 되돌리기로 취소할 수 없다
    expect((await rpc(a.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'reset' })).ok).toBe(true)
    expect(await rpc(s, 'clock_command', { p_clock_id: clockId, p_cmd: 'undo' })).toEqual({ ok: false, error: 'forbidden' })
    expect((await rpc(a.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'undo' })).ok).toBe(true)
  })

  it('직원·손님·다른 매장 운영자·최고 관리자는 이 매장의 직원 계정을 다룰 수 없다', async () => {
    const s = await login(staffLogin, PASSWORD)
    const create = { action: 'staff_create', login_id: `evil${tag}`, password: PASSWORD }
    expect(await adminCall(s, create)).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(s, { action: 'staff_reset_password', user_id: staffId, password: 'hacked-pass-123' })).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(s, { action: 'create_account', store_id: a.storeId, login_id: `evil${tag}`, password: PASSWORD })).toMatchObject({ ok: false, error: 'forbidden' })
    // 관리자용 동작은 직원도 운영자도 쓸 수 없다
    for (const who of [s, a.c]) {
      expect(await adminCall(who, { action: 'reset_password', user_id: aOperatorId, password: 'hacked-pass-123' })).toMatchObject({ ok: false, error: 'forbidden' })
      expect(await adminCall(who, { action: 'set_active', user_id: bOperatorId, active: false })).toMatchObject({ ok: false, error: 'forbidden' })
      expect(await adminCall(who, { action: 'delete_account', user_id: bOperatorId })).toMatchObject({ ok: false, error: 'forbidden' })
      expect(await adminCall(who, { action: 'delete_store', store_id: b.storeId, confirm_slug: b.slug })).toMatchObject({ ok: false, error: 'forbidden' })
    }
    expect((await adminCall(client(), create)).ok).toBe(false)
    // 최고 관리자는 운영자가 아니므로 staff_* 를 쓰지 않는다 (관리자용 동작이 따로 있다)
    expect(await adminCall(admin, create)).toMatchObject({ ok: false, error: 'forbidden' })

    for (const action of ['staff_reset_password', 'staff_set_active', 'staff_delete']) {
      expect(await adminCall(b.c, { action, user_id: staffId, password: 'hacked-pass-123', active: false }), action).toMatchObject({ ok: false, error: 'not_found' })
      // 운영자 계정(자기 것이든 남의 것이든)은 직원용 동작의 대상이 아니다
      expect(await adminCall(a.c, { action, user_id: aOperatorId, password: 'hacked-pass-123', active: false }), action).toMatchObject({ ok: false, error: 'not_found' })
      expect(await adminCall(a.c, { action, user_id: bOperatorId, password: 'hacked-pass-123', active: false }), action).toMatchObject({ ok: false, error: 'not_found' })
    }
    expect((await rpc(await login(staffLogin, PASSWORD), 'my_context')).active).toBe(true)
    expect((await rpc(await login(b.loginId, b.password), 'my_context')).active).toBe(true)
    expect((await rpc<any[]>(admin, 'admin_stores')).flatMap((x) => x.accounts).some((x: any) => x.login_id === `evil${tag}`)).toBe(false)
  })

  it('아이디 중복과 잘못된 입력은 거절된다', async () => {
    expect(await adminCall(a.c, { action: 'staff_create', login_id: staffLogin, password: PASSWORD })).toMatchObject({ ok: false, error: 'login_id_taken' })
    expect(await adminCall(b.c, { action: 'staff_create', login_id: staffLogin, password: PASSWORD })).toMatchObject({ ok: false, error: 'login_id_taken' })
    expect(await adminCall(a.c, { action: 'staff_create', login_id: 'x', password: PASSWORD })).toMatchObject({ ok: false, error: 'invalid_login_id' })
    expect(await adminCall(a.c, { action: 'staff_create', login_id: `ok${tag}`, password: 'short' })).toMatchObject({ ok: false, error: 'invalid_password' })
    expect(await adminCall(a.c, { action: 'staff_unknown', user_id: staffId })).toMatchObject({ ok: false, error: 'unknown_action' })
  })

  it('비밀번호 재설정, 중지하면 로그인해 있던 직원도 바로 막힌다', async () => {
    expect(await adminCall(a.c, { action: 'staff_reset_password', user_id: staffId, password: 'brand-new-pass-1' })).toMatchObject({ ok: true })
    await expect(login(staffLogin, PASSWORD)).rejects.toThrow(/Invalid login credentials/)
    const s = await login(staffLogin, 'brand-new-pass-1')
    expect((await rpc(s, 'my_context')).active).toBe(true)

    expect(await adminCall(a.c, { action: 'staff_set_active', user_id: staffId, active: false })).toMatchObject({ ok: true })
    expect((await rpc(s, 'my_context')).active).toBe(false)
    await expect(rpc(s, 'store_clocks')).rejects.toThrow(/store account required/)
    await expect(rpc(s, 'clock_command', { p_clock_id: clockId, p_cmd: 'pause' })).rejects.toThrow(/store account required/)
    await expect(login(staffLogin, 'brand-new-pass-1')).rejects.toThrow(/banned/i)

    expect(await adminCall(a.c, { action: 'staff_set_active', user_id: staffId, active: true })).toMatchObject({ ok: true })
    expect((await rpc<any[]>(await login(staffLogin, 'brand-new-pass-1'), 'store_clocks')).length).toBe(1)
  })

  it('최고 관리자도 직원 계정의 비밀번호를 바꾸고 중지할 수 있다', async () => {
    const accounts = (await rpc<any[]>(admin, 'admin_stores')).find((x) => x.id === a.storeId).accounts
    expect(accounts.map((x: any) => x.role).sort()).toEqual(['store_operator', 'store_staff'])
    expect(await adminCall(admin, { action: 'reset_password', user_id: staffId, password: 'admin-set-pass-1' })).toMatchObject({ ok: true })
    const s = await login(staffLogin, 'admin-set-pass-1')
    expect(await adminCall(admin, { action: 'set_active', user_id: staffId, active: false })).toMatchObject({ ok: true })
    expect((await rpc(s, 'my_context')).active).toBe(false)
    // 관리자가 중지한 직원은 운영자가 다시 켤 수 없다
    expect(await adminCall(a.c, { action: 'staff_set_active', user_id: staffId, active: true })).toMatchObject({ ok: false, error: 'suspended_by_admin' })
    expect((await rpc(s, 'my_context')).active).toBe(false)
    // 지우고 같은 아이디로 다시 만들어 중지를 없앨 수도 없다 (관리자만 지운다)
    expect(await adminCall(a.c, { action: 'staff_delete', user_id: staffId })).toMatchObject({ ok: false, error: 'suspended_by_admin' })
    await expect(login(staffLogin, 'admin-set-pass-1')).rejects.toThrow(/banned/i)
    expect((await a.c.from('users').select('is_active, suspended_by_admin').eq('id', staffId)).data).toEqual([{ is_active: false, suspended_by_admin: true }])
    expect(await adminCall(admin, { action: 'set_active', user_id: staffId, active: true })).toMatchObject({ ok: true })
    expect((await rpc(s, 'my_context')).active).toBe(true)
  })

  it('중지된 운영자는 직원 계정을 다룰 수 없다', async () => {
    expect(await adminCall(admin, { action: 'set_active', user_id: aOperatorId, active: false })).toMatchObject({ ok: true })
    expect(await adminCall(a.c, { action: 'staff_create', login_id: `late${tag}`, password: PASSWORD })).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(a.c, { action: 'staff_reset_password', user_id: staffId, password: 'hacked-pass-123' })).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(a.c, { action: 'staff_set_active', user_id: staffId, active: false })).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(a.c, { action: 'staff_delete', user_id: staffId })).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await adminCall(admin, { action: 'set_active', user_id: aOperatorId, active: true })).toMatchObject({ ok: true })
    // 직원 계정은 그대로다
    expect((await rpc(await login(staffLogin, 'admin-set-pass-1'), 'my_context')).active).toBe(true)
    await expect(login(`late${tag}`, PASSWORD)).rejects.toThrow(/Invalid login credentials/)
  })

  it('삭제하면 로그인할 수 없고 목록에서 사라진다. 운영 기록은 남는다', async () => {
    const s = await login(staffLogin, 'admin-set-pass-1')
    expect(await adminCall(a.c, { action: 'staff_delete', user_id: staffId })).toMatchObject({ ok: true })
    await expect(login(staffLogin, 'admin-set-pass-1')).rejects.toThrow(/Invalid login credentials/)
    await expect(rpc(s, 'store_clocks')).rejects.toThrow()
    expect((await a.c.from('users').select('id').eq('role', 'store_staff')).data).toEqual([])
    const log = await a.c.from('clock_events').select('actor_name').eq('clock_id', clockId).eq('kind', 'start')
    expect(log.data).toEqual([{ actor_name: `김직원 (${staffLogin})` }])
    expect(await adminCall(a.c, { action: 'staff_delete', user_id: staffId })).toMatchObject({ ok: false, error: 'not_found' })
  })

  it('직원은 매장당 10명까지 만들 수 있다. 동시에 만들어도 넘지 않는다', async () => {
    const c = await makeStore(admin, 'stfc')
    for (let i = 0; i < 9; i++) {
      expect(await adminCall(c.c, { action: 'staff_create', login_id: `lim${tag}${i}`, password: PASSWORD }), `직원 ${i + 1}`).toMatchObject({ ok: true })
    }
    // 9명에서 두 건을 동시에: 하나만 만들어진다
    const race = await Promise.all(['ra', 'rb'].map((x) => adminCall(c.c, { action: 'staff_create', login_id: `lim${tag}${x}`, password: PASSWORD })))
    expect(race.filter((r) => r.ok).length).toBe(1)
    expect(race.find((r) => !r.ok)).toMatchObject({ ok: false, error: 'staff_limit' })
    expect((await c.c.from('users').select('id').eq('role', 'store_staff')).data?.length).toBe(10)
    const lost = race[0].ok ? 'rb' : 'ra'
    await expect(login(`lim${tag}${lost}`, PASSWORD)).rejects.toThrow(/Invalid login credentials/)

    expect(await adminCall(c.c, { action: 'staff_create', login_id: `lim${tag}x`, password: PASSWORD })).toMatchObject({ ok: false, error: 'staff_limit' })
    // 반쪽 계정이 남지 않는다
    await expect(login(`lim${tag}x`, PASSWORD)).rejects.toThrow(/Invalid login credentials/)
    // 직원이 남아 있으면 마지막 운영자 계정은 지울 수 없다 (운영자 없이 직원만 남는 매장을 만들지 않는다)
    const operatorId = (await rpc(c.c, 'my_context')).user.id
    expect(await adminCall(admin, { action: 'delete_account', user_id: operatorId })).toMatchObject({ ok: false, error: 'staff_remain' })
    expect((await rpc(c.c, 'my_context')).active).toBe(true)
    // 매장을 지우면 직원 계정도 함께 지워진다
    expect(await adminCall(admin, { action: 'delete_store', store_id: c.storeId, confirm_slug: c.slug })).toMatchObject({ ok: true })
    await expect(login(`lim${tag}0`, PASSWORD)).rejects.toThrow(/Invalid login credentials/)
  })
})
