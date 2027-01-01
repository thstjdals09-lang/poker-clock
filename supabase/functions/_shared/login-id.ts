// 매장 계정은 아이디로 로그인하지만 Supabase Auth 는 이메일을 기준으로 한다.
// 그래서 아이디를 내부용 이메일 주소로 바꿔 저장한다. 이 주소로는 메일을 보내지 않으며,
// 누군가 비밀번호 재설정 메일을 요청해도 받을 수 없도록 실제로 존재할 수 없는 도메인(.invalid)을 쓴다.
// 화면(src/lib/login-id.ts 가 다시 내보낸다)과 Edge Function 이 함께 쓴다.

export const DEFAULT_LOGIN_EMAIL_DOMAIN = 'poker-clock.invalid'

export const LOGIN_ID_PATTERN = /^[a-z0-9][a-z0-9_.-]{2,29}$/
export const STORE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/
export const PASSWORD_MIN_LENGTH = 8

export function normalizeLoginId(input: string): string {
  return input.trim().toLowerCase()
}

export function loginEmail(loginId: string, domain: string = DEFAULT_LOGIN_EMAIL_DOMAIN): string {
  return `${normalizeLoginId(loginId)}@${domain}`
}
