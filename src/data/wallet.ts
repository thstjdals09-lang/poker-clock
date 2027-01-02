// 손님 지갑: 서버 호출과 로그인 보관.
// 손님 계정은 매장·관리자 로그인(Supabase Auth)과 완전히 따로다. 서버가 준 토큰은 지갑 함수(guest_*)에만 통하고,
// 요청은 늘 공개 권한(anon)으로 나간다. 토큰은 이 브라우저에만 둔다.
import { useSyncExternalStore } from 'react'
import { rpc, userError } from '../lib/api'
import { guest } from '../lib/supabase'
import { walletError, type Wallet } from './wallet-model'

const KEY = 'oh-wallet'

export interface WalletSession {
  token: string
  nickname: string
}

const listeners = new Set<() => void>()

function read(): WalletSession | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (raw && typeof raw === 'object') {
      const { token, nickname } = raw as Record<string, unknown>
      if (typeof token === 'string' && /^[0-9a-f]{64}$/.test(token) && typeof nickname === 'string') return { token, nickname }
    }
  } catch {
    // 저장소를 막아 둔 브라우저이거나 깨진 값
  }
  return null
}

let current: WalletSession | null = read()

function set(next: WalletSession | null) {
  current = next
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // 기억하지 못해도 이번 화면에서는 쓴다
  }
  for (const l of listeners) l()
}

// 다른 탭에서 로그인·로그아웃하면 이 탭도 따라간다
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return
    current = read()
    for (const l of listeners) l()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 이 브라우저에 로그인해 둔 손님 (없으면 null) */
export const useWalletSession = (): WalletSession | null => useSyncExternalStore(subscribe, () => current, () => null)

interface Result { ok: boolean; error?: string; [key: string]: unknown }

/** 거절이면 안내 문구로 바꿔 던진다. 로그인이 끝났으면 보관한 토큰도 지운다 */
async function call<T extends Result>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await rpc<T>(guest(), fn, args)
  if (!res.ok) {
    if (res.error === 'session') set(null)
    throw userError(walletError(res))
  }
  return res
}

const token = (): string => current?.token ?? ''

export async function walletSignup(nickname: string, password: string): Promise<void> {
  const res = await call<Result & WalletSession>('guest_signup', { p_nickname: nickname, p_password: password })
  set({ token: res.token, nickname: res.nickname })
}

export async function walletLogin(nickname: string, password: string): Promise<void> {
  const res = await call<Result & WalletSession>('guest_login', { p_nickname: nickname, p_password: password })
  set({ token: res.token, nickname: res.nickname })
}

/** 서버의 로그인을 지우고(실패해도) 이 브라우저에서 잊는다 */
export async function walletLogout(): Promise<void> {
  const old = token()
  set(null)
  if (old) await rpc(guest(), 'guest_logout', { p_token: old }).catch(() => {})
}

export const loadWallet = async (): Promise<Wallet> => call<Result & Wallet>('guest_wallet', { p_token: token() })

/** 매장 직원에게 보여 줄 6자리 연결 코드 (10분) */
export const walletLinkCode = () => call<Result & { code: string; until_ms: number }>('guest_link_code', { p_token: token() })

/** 이 회원 줄과의 연결을 끊는다 (티켓은 매장에 그대로 남는다) */
export const walletUnlink = (memberId: string) => call('guest_unlink', { p_token: token(), p_member_id: memberId })

export const walletPassword = (oldPassword: string, newPassword: string) =>
  call('guest_password', { p_token: token(), p_old: oldPassword, p_new: newPassword })

/** 탈퇴. 계정이 지워지고 이 브라우저에서도 잊는다 */
export async function walletDelete(password: string): Promise<void> {
  await call('guest_delete', { p_token: token(), p_password: password })
  set(null)
}
