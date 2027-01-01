// 배포 설정. 값은 빌드할 때 .env(.local) 또는 배포 서비스의 환경 변수에서 온다.
import { DEFAULT_LOGIN_EMAIL_DOMAIN } from './login-id'

const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()

export const env = {
  supabaseUrl: url,
  /** 공개해도 되는 열쇠(anon). 서비스 열쇠는 화면 코드에 절대 넣지 않는다. */
  supabaseAnonKey: anonKey,
  loginEmailDomain: String(import.meta.env.VITE_LOGIN_EMAIL_DOMAIN ?? '').trim() || DEFAULT_LOGIN_EMAIL_DOMAIN,
  /** 서버 주소가 설정돼 있는가. 아니면 안내 화면만 보여 준다. */
  configured: url !== '' && anonKey !== '',
}
