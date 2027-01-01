// 서버 접속 두 가지.
//   guest(): 손님 화면용. 로그인 정보를 읽지도 저장하지도 않는다. 항상 공개 권한(anon)으로만 요청한다.
//   staff(): 매장 운영자·최고 관리자 화면용. 로그인 정보를 따로 보관한다.
// 둘을 나눠 두면 운영자가 로그인한 브라우저에서 손님 화면을 열어도 운영 권한이 실리지 않는다.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { env } from './env'

function make(auth: { persistSession: boolean; autoRefreshToken: boolean; storageKey: string }): SupabaseClient {
  return createClient(env.supabaseUrl || 'http://localhost', env.supabaseAnonKey || 'not-configured', {
    auth: { ...auth, detectSessionInUrl: false },
    realtime: { heartbeatIntervalMs: 15000 },
  })
}

let guestClient: SupabaseClient | undefined
let staffClient: SupabaseClient | undefined

export function guest(): SupabaseClient {
  guestClient ??= make({ persistSession: false, autoRefreshToken: false, storageKey: 'pc-guest' })
  return guestClient
}

export function staff(): SupabaseClient {
  staffClient ??= make({ persistSession: true, autoRefreshToken: true, storageKey: 'pc-staff' })
  return staffClient
}

/** 공개 저장소에 있는 파일의 주소 (로고·배경·영상) */
export function assetUrl(bucket: 'images' | 'videos', path: string | null | undefined): string | null {
  if (!path || !env.configured) return null
  const safe = path.split('/').map(encodeURIComponent).join('/')
  return `${env.supabaseUrl}/storage/v1/object/public/${bucket}/${safe}`
}

/**
 * 비밀번호가 맞는지만 확인한다 (비밀번호를 바꾸기 전 본인 확인).
 * 로그인 정보를 남기지 않는 일회용 접속을 써서, 지금 로그인 상태는 건드리지 않는다.
 */
export async function passwordMatches(email: string, password: string): Promise<boolean> {
  const probe = make({ persistSession: false, autoRefreshToken: false, storageKey: 'pc-verify' })
  const { data, error } = await probe.auth.signInWithPassword({ email, password })
  if (error) {
    if (error.status === 400 || /invalid login credentials|invalid_credentials/i.test(error.message)) return false
    throw error
  }
  return data.session !== null
}
