import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { inject } from 'vitest'
import { loginEmail } from '../../supabase/functions/_shared/login-id.ts'

export const stack = () => inject('stack')

/** 서로 세션이 섞이지 않는 독립 접속 (브라우저 한 대에 해당) */
export function client(): SupabaseClient {
  const s = stack()
  return createClient(s.url, s.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { heartbeatIntervalMs: 2000 },
  })
}

export async function login(loginId: string, password: string): Promise<SupabaseClient> {
  const c = client()
  const { error } = await c.auth.signInWithPassword({ email: loginEmail(loginId), password })
  if (error) throw new Error(`login failed: ${error.message}`)
  return c
}

export const adminClient = () => login('admin', 'admin-pass-1234')

export async function adminCall(c: SupabaseClient, body: Record<string, unknown>) {
  const { data, error } = await c.functions.invoke('admin-users', { body })
  if (error) {
    // 2xx 가 아니면 supabase-js 는 error 로 준다. 본문을 꺼낸다.
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') return (await ctx.json()) as Record<string, any>
    throw error
  }
  return data as Record<string, any>
}

export interface ApiStore {
  storeId: string
  slug: string
  loginId: string
  password: string
  c: SupabaseClient
}

/** 관리자가 매장과 계정을 발급하고, 그 계정으로 로그인한 접속을 돌려준다 */
export async function makeStore(admin: SupabaseClient, label: string): Promise<ApiStore> {
  const tag = randomUUID().slice(0, 8)
  const slug = `${label}-${tag}`
  const loginId = `${label}${tag}`
  const password = `pw-${tag}-1234`
  const res = await adminCall(admin, { action: 'create_store', name: `${label} 매장`, slug, login_id: loginId, password })
  if (!res.ok) throw new Error(`create_store failed: ${JSON.stringify(res)}`)
  return { storeId: res.store_id, slug, loginId, password, c: await login(loginId, password) }
}

export async function rpc<T = any>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args)
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
  return data as T
}

export function waitFor<T>(check: () => T | undefined | false | null, timeoutMs = 5000, label = 'condition'): Promise<T> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      const v = check()
      if (v) return resolve(v)
      if (Date.now() - started > timeoutMs) return reject(new Error(`timeout waiting for ${label}`))
      setTimeout(tick, 20)
    }
    tick()
  })
}

/** 채널을 구독하고 받은 신호를 모은다 */
export async function listen(c: SupabaseClient, topic: string, event: string) {
  const received: any[] = []
  let status = ''
  const channel = c.channel(topic, { config: { private: true } })
  channel.on('broadcast', { event }, (msg) => received.push(msg.payload))
  channel.subscribe((s) => { status = s })
  await waitFor(() => status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT', 8000, `subscribe ${topic}`)
  return { received, channel, status: () => status }
}
