// 계정 관리: 최고 관리자는 매장·운영자·관리자 계정을, 매장 운영자는 자기 매장의 직원 계정을 다룬다.
// 로그인 계정(Auth)을 만들고 지우려면 서비스 권한이 필요해서 Edge Function 으로 둔다.
// 이 파일은 실행 환경(Deno / 로컬 시험용 Node)과 무관한 순수 로직이다.
import type { SupabaseClient } from '@supabase/supabase-js'
import { LOGIN_ID_PATTERN, PASSWORD_MIN_LENGTH, STORE_SLUG_PATTERN, loginEmail, normalizeLoginId } from '../_shared/login-id.ts'

export interface AdminDeps {
  /** 요청한 사람의 토큰으로 만든 접속 (권한 확인용) */
  caller: SupabaseClient
  /** 서비스 권한 접속 */
  service: SupabaseClient
  emailDomain: string
}

export interface AdminResult {
  status: number
  body: { ok: true; [key: string]: unknown } | { ok: false; error: string; message: string }
}

const fail = (status: number, error: string, message: string): AdminResult => ({ status, body: { ok: false, error, message } })
const done = (extra: Record<string, unknown> = {}): AdminResult => ({ status: 200, body: { ok: true, ...extra } })

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function checkAccount(loginId: string, password: string): AdminResult | null {
  if (!LOGIN_ID_PATTERN.test(loginId)) {
    return fail(400, 'invalid_login_id', '아이디는 영문 소문자·숫자로 시작하는 3~30자여야 합니다 (._- 사용 가능).')
  }
  if (password.length < PASSWORD_MIN_LENGTH || password.length > 72) {
    return fail(400, 'invalid_password', `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상 72자 이하여야 합니다.`)
  }
  return null
}

/** 매장 계정(운영자·직원)만 대상으로 한다 (관리자 계정은 이 기능으로 바꿀 수 없다) */
async function findOperator(deps: AdminDeps, userId: string) {
  const { data } = await deps.service.from('users').select('id, role, store_id, login_id').eq('id', userId).maybeSingle()
  return data && (data.role === 'store_operator' || data.role === 'store_staff') ? data : null
}

/** 그 매장의 직원 계정만 대상으로 한다 (운영자 계정과 다른 매장의 계정은 찾지 못한 것으로 본다) */
async function findStaff(deps: AdminDeps, storeId: string, userId: string) {
  const { data } = await deps.service.from('users').select('id, role, store_id, login_id, suspended_by_admin').eq('id', userId).maybeSingle()
  return data && data.role === 'store_staff' && data.store_id === storeId ? data : null
}

/** 매장당 직원 계정 수. 실제로 막는 것은 DB 의 제한(…1300_staff.sql 의 users_staff_limit)이고 이 값은 미리 알려 주는 용도다. */
export const STAFF_LIMIT = 10

type Me = { active?: boolean; user?: { id: string; role: string }; store?: { id: string } | null } | null

/** 서비스 권한으로 바꾸기 직전에, 요청한 사람이 지금도 이 매장의 운영자인지 DB 에 다시 묻는다 */
async function stillOperator(deps: AdminDeps, storeId: string): Promise<boolean> {
  const { data, error } = await deps.caller.rpc('my_context')
  const me = data as Me
  return !error && me?.active === true && me.user?.role === 'store_operator' && me.store?.id === storeId
}

/** DB 가 거절한 까닭을 나눠서 돌려준다 (권한 없음 / 대상 없음 / 그 밖의 오류) */
function rpcFail(error: { code?: string; message: string }, forbidden: string): AdminResult {
  if (/suspended by admin/.test(error.message)) {
    return fail(403, 'suspended_by_admin', '최고 관리자가 중지한 계정입니다. 다시 켜려면 관리자에게 요청해 주세요.')
  }
  if (error.code === '42501') return fail(403, 'forbidden', forbidden)
  if (error.code === 'P0002') return fail(404, 'not_found', '직원 계정을 찾을 수 없습니다.')
  return fail(400, 'db_error', error.message)
}

const NOT_OPERATOR = '매장 운영자만 사용할 수 있습니다.'

/** 최고 관리자 계정만 대상으로 한다 */
async function findAdmin(deps: AdminDeps, userId: string) {
  const { data } = await deps.service.from('users').select('id, role, login_id').eq('id', userId).maybeSingle()
  return data && data.role === 'super_admin' ? data : null
}

/** storeId 가 null 이면 최고 관리자 계정, 있으면 그 매장의 운영자 계정 (staff 를 주면 직원 계정) */
async function createAccount(
  deps: AdminDeps, storeId: string | null, loginId: string, password: string, displayName: string, staff = false,
): Promise<AdminResult> {
  const { data: taken } = await deps.service.from('users').select('id').eq('login_id', loginId).maybeSingle()
  if (taken) return fail(409, 'login_id_taken', '이미 사용 중인 아이디입니다.')

  const created = await deps.service.auth.admin.createUser({
    email: loginEmail(loginId, deps.emailDomain),
    password,
    email_confirm: true,
  })
  if (created.error || !created.data.user) {
    return fail(400, 'auth_error', created.error?.message ?? '계정을 만들지 못했습니다.')
  }
  const userId = created.data.user.id
  const { error } = await deps.service.from('users').insert({
    id: userId, login_id: loginId, role: storeId === null ? 'super_admin' : staff ? 'store_staff' : 'store_operator', store_id: storeId,
    display_name: displayName.trim().slice(0, 40),
  })
  if (error) {
    await deps.service.auth.admin.deleteUser(userId)   // 반쪽 계정을 남기지 않는다
    if (/staff limit/.test(error.message)) return fail(400, 'staff_limit', `직원 계정은 ${STAFF_LIMIT}개까지 만들 수 있습니다.`)
    return fail(400, 'db_error', error.message)
  }
  return done({ user_id: userId })
}

async function staffAction(action: string, body: Record<string, unknown>, deps: AdminDeps, storeId: string): Promise<AdminResult> {
  if (action === 'staff_create') {
    const loginId = normalizeLoginId(str(body.login_id))
    const password = str(body.password)
    const invalid = checkAccount(loginId, password)
    if (invalid) return invalid
    const { count } = await deps.service.from('users').select('id', { count: 'exact', head: true }).eq('store_id', storeId).eq('role', 'store_staff')
    // 미리 알려 주기 위한 확인이다. 동시에 만들 때의 최종 차단은 DB 의 제한(users_staff_limit)이 한다
    if ((count ?? 0) >= STAFF_LIMIT) return fail(400, 'staff_limit', `직원 계정은 ${STAFF_LIMIT}개까지 만들 수 있습니다.`)
    if (!(await stillOperator(deps, storeId))) return fail(403, 'forbidden', NOT_OPERATOR)
    return createAccount(deps, storeId, loginId, password, str(body.display_name), true)
  }

  const target = await findStaff(deps, storeId, str(body.user_id))
  if (!target) return fail(404, 'not_found', '직원 계정을 찾을 수 없습니다.')

  if (action === 'staff_reset_password') {
    const password = str(body.password)
    if (password.length < PASSWORD_MIN_LENGTH || password.length > 72) {
      return fail(400, 'invalid_password', `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상 72자 이하여야 합니다.`)
    }
    if (!(await stillOperator(deps, storeId))) return fail(403, 'forbidden', NOT_OPERATOR)
    const { error } = await deps.service.auth.admin.updateUserById(target.id, { password })
    if (error) return fail(400, 'auth_error', error.message)
    return done()
  }

  if (action === 'staff_set_active') {
    const active = body.active === true
    // 운영자의 권한으로 DB 에서 바꾼다: 요청한 사람이 그 사이 꺼졌거나 대상이 다른 매장이면 여기서 막힌다.
    // 최고 관리자가 중지한 계정을 다시 켜려는 요청도 DB 가 거절한다.
    const { error } = await deps.caller.rpc('staff_set_active', { p_user_id: target.id, p_active: active })
    if (error) return rpcFail(error, '바꿀 수 없습니다.')
    // 로그인 자체도 막는다. 끌 때는 실패해도 DB 쪽 차단(is_active)이 이미 적용돼 있다.
    const ban = await deps.service.auth.admin.updateUserById(target.id, { ban_duration: active ? 'none' : '876000h' })
    if (ban.error && active) {
      // 켰는데 로그인 차단이 풀리지 않았으면, "사용 중인데 로그인은 안 되는" 상태로 두지 않고 되돌린다.
      // 운영자의 권한으로 끄는 것이라 "관리자가 중지" 표시는 생기지 않는다.
      await deps.caller.rpc('staff_set_active', { p_user_id: target.id, p_active: false })
      return fail(400, 'auth_error', '계정을 다시 켜지 못했습니다. 잠시 뒤 다시 해 주세요.')
    }
    return done()
  }

  if (action === 'staff_delete') {
    // 최고 관리자가 중지한 계정은 관리자만 지운다. 운영자가 지우고 같은 아이디로 다시 만들어 중지를 없애지 못하게 한다.
    if (target.suspended_by_admin) {
      return fail(403, 'suspended_by_admin', '최고 관리자가 중지한 계정입니다. 지우려면 관리자에게 요청해 주세요.')
    }
    // 먼저 운영자의 권한으로 꺼서, 요청한 사람이 지금도 이 매장의 운영자인지 DB 가 다시 확인하게 한다
    const off = await deps.caller.rpc('staff_set_active', { p_user_id: target.id, p_active: false })
    if (off.error) return rpcFail(off.error, '지울 수 없습니다.')
    const { error } = await deps.service.auth.admin.deleteUser(target.id)
    if (error) return fail(400, 'auth_error', error.message)
    return done()
  }

  return fail(400, 'unknown_action', '알 수 없는 요청입니다.')
}

export async function handleAdminUsers(input: unknown, deps: AdminDeps): Promise<AdminResult> {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>

  // 요청한 사람이 누구인지 DB 에서 확인한다 (토큰에 적힌 값은 믿지 않는다)
  const ctx = await deps.caller.rpc('my_context')
  const me = ctx.data as Me
  const action = str(body.action)

  // ── 매장 운영자: 자기 매장의 직원 계정 ──
  // 대상 매장은 요청 본문이 아니라 요청한 사람의 매장으로 정한다. 본문에 다른 매장 id 를 넣어도 쓰이지 않는다.
  if (action.startsWith('staff_')) {
    if (ctx.error || !me?.active || me.user?.role !== 'store_operator' || !me.store?.id) {
      return fail(403, 'forbidden', NOT_OPERATOR)
    }
    return staffAction(action, body, deps, me.store.id)
  }

  if (ctx.error || !me?.active || me.user?.role !== 'super_admin') {
    return fail(403, 'forbidden', '최고 관리자만 사용할 수 있습니다.')
  }

  if (action === 'create_store') {
    const name = str(body.name).trim()
    const slug = str(body.slug).trim().toLowerCase()
    const loginId = normalizeLoginId(str(body.login_id))
    const password = str(body.password)
    if (name.length < 1 || name.length > 60) return fail(400, 'invalid_name', '매장 이름은 1~60자여야 합니다.')
    if (!STORE_SLUG_PATTERN.test(slug)) {
      return fail(400, 'invalid_slug', '매장 주소는 영문 소문자·숫자·하이픈 3~32자여야 합니다.')
    }
    const invalid = checkAccount(loginId, password)
    if (invalid) return invalid
    const { data: taken } = await deps.service.from('users').select('id').eq('login_id', loginId).maybeSingle()
    if (taken) return fail(409, 'login_id_taken', '이미 사용 중인 아이디입니다.')

    const store = await deps.caller.rpc('admin_create_store', { p_name: name, p_slug: slug })
    if (store.error) {
      if (store.error.code === '23505') return fail(409, 'slug_taken', '이미 사용 중인 매장 주소입니다.')
      return fail(400, 'db_error', store.error.message)
    }
    const storeId = store.data as string
    const account = await createAccount(deps, storeId, loginId, password, str(body.display_name))
    if (!account.body.ok) {
      await deps.service.from('stores').delete().eq('id', storeId)   // 계정 없는 매장을 남기지 않는다
      return account
    }
    return done({ store_id: storeId, user_id: account.body.user_id })
  }

  if (action === 'create_account') {
    const storeId = str(body.store_id)
    const loginId = normalizeLoginId(str(body.login_id))
    const password = str(body.password)
    const invalid = checkAccount(loginId, password)
    if (invalid) return invalid
    const { data: store } = await deps.service.from('stores').select('id').eq('id', storeId).maybeSingle()
    if (!store) return fail(404, 'not_found', '매장을 찾을 수 없습니다.')
    return createAccount(deps, storeId, loginId, password, str(body.display_name))
  }

  if (action === 'reset_password') {
    const password = str(body.password)
    if (password.length < PASSWORD_MIN_LENGTH || password.length > 72) {
      return fail(400, 'invalid_password', `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상 72자 이하여야 합니다.`)
    }
    const target = await findOperator(deps, str(body.user_id))
    if (!target) return fail(404, 'not_found', '계정을 찾을 수 없습니다.')
    const { error } = await deps.service.auth.admin.updateUserById(target.id, { password })
    if (error) return fail(400, 'auth_error', error.message)
    return done()
  }

  if (action === 'set_active') {
    const active = body.active === true
    const target = await findOperator(deps, str(body.user_id))
    if (!target) return fail(404, 'not_found', '계정을 찾을 수 없습니다.')
    if (active) {
      // 켤 때는 로그인 차단을 먼저 풀고, 성공한 뒤에 DB 를 켠다.
      // (DB 를 먼저 켰다가 되돌리면 "관리자가 중지" 표시가 새로 생겨, 운영자가 중지했던 직원을 운영자가 다시 켤 수 없게 된다)
      // 차단만 풀린 사이에도 DB 쪽 차단(is_active)은 그대로다.
      const unban = await deps.service.auth.admin.updateUserById(target.id, { ban_duration: 'none' })
      if (unban.error) return fail(400, 'auth_error', '계정을 다시 켜지 못했습니다. 잠시 뒤 다시 해 주세요.')
      const { error } = await deps.caller.rpc('admin_set_user_active', { p_user_id: target.id, p_active: true })
      if (error) {
        await deps.service.auth.admin.updateUserById(target.id, { ban_duration: '876000h' })
        return fail(400, 'db_error', error.message)
      }
      return done()
    }
    const { error } = await deps.caller.rpc('admin_set_user_active', { p_user_id: target.id, p_active: false })
    if (error) return fail(400, 'db_error', error.message)
    // 로그인 자체도 막는다. 실패해도 DB 쪽 차단(is_active)이 이미 적용돼 있다.
    await deps.service.auth.admin.updateUserById(target.id, { ban_duration: '876000h' })
    return done()
  }

  if (action === 'delete_account') {
    const target = await findOperator(deps, str(body.user_id))
    if (!target) return fail(404, 'not_found', '계정을 찾을 수 없습니다.')
    if (target.role === 'store_operator') {
      // 운영자 없이 직원만 남는 매장을 만들지 않는다 (직원은 설정을 고칠 수 없어 아무도 매장을 관리하지 못하게 된다)
      const { data: rest } = await deps.service.from('users').select('id, role').eq('store_id', target.store_id).neq('id', target.id)
      const others = rest ?? []
      if (!others.some((u) => u.role === 'store_operator') && others.some((u) => u.role === 'store_staff')) {
        return fail(400, 'staff_remain', '이 매장의 마지막 운영자 계정입니다. 직원 계정이 남아 있어 지울 수 없습니다. 다른 운영자 계정을 먼저 만들거나 직원 계정을 지워 주세요.')
      }
    }
    const { error } = await deps.service.auth.admin.deleteUser(target.id)
    if (error) return fail(400, 'auth_error', error.message)
    return done()
  }

  if (action === 'delete_store') {
    // 매장의 모든 데이터가 지워진다. 화면에서 매장 주소를 다시 입력하게 해서 실수를 막는다.
    const storeId = str(body.store_id)
    const { data: store } = await deps.service.from('stores').select('id, slug').eq('id', storeId).maybeSingle()
    if (!store) return fail(404, 'not_found', '매장을 찾을 수 없습니다.')
    if (str(body.confirm_slug) !== store.slug) return fail(400, 'confirm_mismatch', '확인용 매장 주소가 일치하지 않습니다.')
    const { data: accounts } = await deps.service.from('users').select('id').eq('store_id', storeId)
    for (const account of accounts ?? []) {
      const { error } = await deps.service.auth.admin.deleteUser(account.id)
      if (error) return fail(400, 'auth_error', error.message)
    }
    const { error } = await deps.service.from('stores').delete().eq('id', storeId)
    if (error) return fail(400, 'db_error', error.message)
    return done()
  }

  // ── 최고 관리자 계정 ──
  if (action === 'list_admins') {
    const { data, error } = await deps.service.from('users')
      .select('id, login_id, display_name, is_active, created_at').eq('role', 'super_admin').order('created_at')
    if (error) return fail(400, 'db_error', error.message)
    return done({ admins: data ?? [], me: me.user.id })
  }

  if (action === 'create_admin') {
    const loginId = normalizeLoginId(str(body.login_id))
    const password = str(body.password)
    const invalid = checkAccount(loginId, password)
    if (invalid) return invalid
    return createAccount(deps, null, loginId, password, str(body.display_name))
  }

  if (action === 'reset_admin_password') {
    const password = str(body.password)
    if (password.length < PASSWORD_MIN_LENGTH || password.length > 72) {
      return fail(400, 'invalid_password', `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상 72자 이하여야 합니다.`)
    }
    const target = await findAdmin(deps, str(body.user_id))
    if (!target) return fail(404, 'not_found', '계정을 찾을 수 없습니다.')
    const { error } = await deps.service.auth.admin.updateUserById(target.id, { password })
    if (error) return fail(400, 'auth_error', error.message)
    return done()
  }

  if (action === 'delete_admin') {
    const target = await findAdmin(deps, str(body.user_id))
    if (!target) return fail(404, 'not_found', '계정을 찾을 수 없습니다.')
    // 자기 계정은 지울 수 없다: 요청한 관리자는 항상 남으므로 관리자가 한 명도 없게 되는 일이 없다
    if (target.id === me.user.id) return fail(400, 'self', '지금 로그인한 계정은 지울 수 없습니다.')
    // 먼저 DB 에서 대상을 비활성으로 돌린다. 두 관리자가 같은 순간에 서로를 지우면 늦은 쪽은 여기서 막힌다
    const retired = await deps.caller.rpc('admin_retire_admin', { p_user_id: target.id })
    if (retired.error) return fail(403, 'forbidden', '지울 수 없습니다. 내 계정이 방금 지워졌거나 비활성이 되었습니다.')
    const { error } = await deps.service.auth.admin.deleteUser(target.id)
    if (error) return fail(400, 'auth_error', error.message)
    return done()
  }

  return fail(400, 'unknown_action', '알 수 없는 요청입니다.')
}
