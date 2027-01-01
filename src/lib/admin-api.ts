// 계정 관리 요청 (Edge Function admin-users): 최고 관리자의 매장·계정 관리와, 매장 운영자의 직원 계정 관리(staff_*).
// 로그인 계정을 만들고 지우는 일은 서비스 권한이 필요해 화면에서 직접 할 수 없다.
import { ApiError, userError } from './api'
import { staff } from './supabase'

export async function adminUsers<T extends Record<string, unknown> = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await staff().functions.invoke('admin-users', { body })
  if (error) {
    // 2xx 가 아닌 응답의 본문에 안내 문구가 들어 있다
    const response = (error as { context?: Response }).context
    if (response && typeof response.json === 'function') {
      let parsed: { message?: string; error?: string } | null = null
      try {
        parsed = await response.json()
      } catch {
        parsed = null
      }
      if (parsed?.message) throw userError(parsed.message)
    }
    throw new ApiError(error.message)
  }
  const result = data as ({ ok?: boolean; message?: string } & T) | null
  if (!result?.ok) throw userError(result?.message ?? '처리하지 못했습니다.')
  return result
}

/** 읽기 쉬운 임시 비밀번호 (헷갈리는 글자 제외) */
export function generatePassword(length = 12): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint32Array(length))
  return Array.from(bytes, (n) => alphabet[n % alphabet.length]).join('')
}
