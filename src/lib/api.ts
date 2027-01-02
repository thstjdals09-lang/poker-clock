// 서버 호출 공통: 오류를 한 가지 모양(ApiError)으로 만들고 사용자에게 보여 줄 말로 바꾼다.
import type { SupabaseClient } from '@supabase/supabase-js'

export class ApiError extends Error {
  code: string
  constructor(message: string, code = '') {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

interface PgError {
  message: string
  code?: string
}

export function toApiError(error: PgError): ApiError {
  return new ApiError(error.message, error.code ?? '')
}

/** DB 함수 호출 */
export async function rpc<T>(client: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client.rpc(fn, args)
  if (error) throw toApiError(error)
  return data as T
}

/** 표 조회·수정 결과 풀기: const rows = unwrap(await client.from('x').select()) */
export function unwrap<T>(result: { data: T | null; error: PgError | null }): T {
  if (result.error) throw toApiError(result.error)
  return result.data as T
}

const isNetworkError = (message: string) =>
  /failed to fetch|networkerror|load failed|network request failed|fetch failed|timeout/i.test(message)

/** 사용자에게 보여 줄 한국어 안내 */
export function messageOf(err: unknown): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const code = err instanceof ApiError ? err.code : ''

  if (isNetworkError(message)) return '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.'
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt expired|invalid jwt/i.test(message)) {
    return '로그인이 만료되었습니다. 다시 로그인해 주세요.'
  }
  if (/account or store is inactive|store required/i.test(message)) return '사용이 중지된 계정입니다. 관리자에게 문의해 주세요.'
  // 열어 둔 화면에서 계정이 중지됐거나(직원·운영자), 직원 계정으로 운영자 기능을 부른 경우
  if (/store account required|store operator required/i.test(message)) return '계정이 중지되었거나 이 계정으로는 할 수 없는 작업입니다. 새로 고친 뒤 다시 로그인해 주세요.'
  if (code === '42501' || /permission denied|row-level security|super admin required|login required/i.test(message)) {
    return '이 작업을 할 권한이 없습니다.'
  }
  if (/tournament has tickets/i.test(message)) return '티켓 참가나 상금 기록이 있는 게임은 지울 수 없습니다. 보관함에 두어 주세요.'
  if (code === '23505') return '이미 같은 이름(값)이 있습니다.'
  if (code === '23503') return '다른 곳에서 쓰고 있어 처리할 수 없습니다.'
  if (code === '23514' || code === '23502') return '입력한 값이 허용 범위를 벗어났습니다.'
  if (code === 'P0002') return '대상을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.'
  if (code === '22023' || code === '22P02' || code === '22003' || code === '22007' || code === '22008') {
    return '입력한 값이 올바르지 않습니다.'
  }
  if (code === '40P01' || code === '40001') return '다른 작업과 겹쳤습니다. 다시 시도해 주세요.'
  if (/payload too large|exceeded the maximum|too large/i.test(message)) return '파일이 너무 큽니다.'
  if (err instanceof ApiError && err.code === 'message') return message   // 이미 안내 문구인 경우
  return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
}

/** 안내 문구를 그대로 담은 오류 (화면에서 직접 만든 검증 오류 등) */
export const userError = (message: string) => new ApiError(message, 'message')
