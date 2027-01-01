// 매장 운영자·직원·최고 관리자 로그인 상태.
// 손님 화면은 이 파일을 쓰지 않는다 (로그인 정보를 읽는 접속 자체를 만들지 않는다).
//
// 화면에서의 확인은 편의일 뿐이다. 실제 권한은 서버(DB 의 행 수준 보안과 함수 안의 확인)가 요청마다 다시 본다.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { StoreLink } from '../data/types'
import { rpc, userError } from '../lib/api'
import { env } from '../lib/env'
import { LOGIN_ID_PATTERN, loginEmail, normalizeLoginId } from '../lib/login-id'
import { listenTopic } from '../lib/realtime-hub'
import { staff } from '../lib/supabase'

/** store_staff: 운영자가 만든 직원 계정. 매장 화면에 들어오지만 클락 진행만 할 수 있다 */
export type Role = 'super_admin' | 'store_operator' | 'store_staff'

/** 어느 쪽 화면의 계정인지 (직원은 매장 쪽) */
export const sideOf = (role: Role): 'admin' | 'store' => (role === 'super_admin' ? 'admin' : 'store')

export interface Me {
  id: string
  login_id: string
  role: Role
  display_name: string
}

export interface MyStore {
  id: string
  slug: string
  name: string
  description: string
  address: string
  phone: string
  hours: string
  links: StoreLink[]
  /** 손님 화면에서 이 매장을 나타내는 색 이름 ('' = 기본) */
  accent: string
  logo_path: string | null
  is_active: boolean
  is_listed: boolean
  default_design_id: string | null
  storage_quota_mb: number
}

interface Context {
  user: Me
  active: boolean
  store: MyStore | null
}

export interface Auth {
  /** loading: 확인 중 / out: 로그인 안 됨 / in: 로그인됨 / error: 확인 실패(연결 문제) */
  status: 'loading' | 'out' | 'in' | 'error'
  user: Me | null
  store: MyStore | null
  error: string | null
  signIn(loginId: string, password: string, role: Role): Promise<void>
  signOut(): Promise<void>
  /** 내 정보·매장 정보를 다시 읽는다 */
  reload(): Promise<void>
}

const AuthContext = createContext<Auth | null>(null)

export function useAuth(): Auth {
  const value = useContext(AuthContext)
  if (!value) throw new Error('AuthProvider is missing')
  return value
}

/** 매장 운영 화면 전용: 로그인한 매장 정보가 반드시 있다 (RequireRole 안에서만 쓴다) */
export function useMyStore(): MyStore {
  const { store } = useAuth()
  if (!store) throw new Error('store context is missing')
  return store
}

/** 매장 운영자인지 (직원이면 false). 화면에서 메뉴와 버튼을 가리는 데만 쓴다. 실제 권한은 서버가 본다. */
export function useIsOperator(): boolean {
  return useAuth().user?.role === 'store_operator'
}

interface State {
  status: Auth['status']
  user: Me | null
  store: MyStore | null
  error: string | null
}

const OUT: State = { status: 'out', user: null, store: null, error: null }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading', user: null, store: null, error: null })
  const signingIn = useRef(false)

  const load = useCallback(async (): Promise<Context | null> => {
    const client = staff()
    const { data } = await client.auth.getSession()
    if (!data.session) {
      setState(OUT)
      return null
    }
    try {
      const ctx = await rpc<Context | null>(client, 'my_context')
      if (!ctx || !ctx.active) {
        // 계정이나 매장이 사용 중지됐다
        await client.auth.signOut({ scope: 'local' })
        setState({ ...OUT, error: '사용이 중지된 계정입니다. 관리자에게 문의해 주세요.' })
        return null
      }
      setState({ status: 'in', user: ctx.user, store: ctx.store, error: null })
      return ctx
    } catch (err) {
      setState((s) => (s.status === 'in' ? s : { status: 'error', user: null, store: null, error: '로그인 상태를 확인하지 못했습니다. 연결을 확인해 주세요.' }))
      throw err
    }
  }, [])

  useEffect(() => {
    void load().catch(() => {})
    const { data } = staff().auth.onAuthStateChange((event) => {
      // 이 콜백 안에서 바로 서버를 부르면 로그인 처리와 엉킬 수 있어 다음 차례로 미룬다
      if (event === 'SIGNED_OUT') setState((s) => (s.status === 'out' ? s : OUT))
      else if (event === 'SIGNED_IN' && !signingIn.current) setTimeout(() => void load().catch(() => {}), 0)
    })
    // 다른 탭에서 로그아웃했거나 계정이 중지됐는지, 창으로 돌아올 때 확인한다
    const onFocus = () => {
      if (!document.hidden) void load().catch(() => {})
    }
    window.addEventListener('focus', onFocus)
    return () => {
      data.subscription.unsubscribe()
      window.removeEventListener('focus', onFocus)
    }
  }, [load])

  // 매장 정보(이름·로고·기본 디자인)가 바뀌면 다시 읽는다
  const storeId = state.store?.id
  useEffect(() => {
    if (!storeId) return
    return listenTopic(staff(), `ops:${storeId}`, (event, payload) => {
      if (event === 'change' && (payload as { t?: unknown } | null)?.t === 'stores') void load().catch(() => {})
    })
  }, [storeId, load])

  const signIn = useCallback(async (loginIdInput: string, password: string, role: Role) => {
    const loginId = normalizeLoginId(loginIdInput)
    if (!LOGIN_ID_PATTERN.test(loginId) || password.length === 0) {
      throw userError('아이디 또는 비밀번호가 맞지 않습니다.')
    }
    const client = staff()
    signingIn.current = true
    try {
      const { error } = await client.auth.signInWithPassword({ email: loginEmail(loginId, env.loginEmailDomain), password })
      if (error) {
        if (error.status === 400 || /invalid login credentials|invalid_credentials/i.test(error.message)) {
          throw userError('아이디 또는 비밀번호가 맞지 않습니다.')
        }
        if (/banned/i.test(error.message)) throw userError('사용이 중지된 계정입니다. 관리자에게 문의해 주세요.')
        if (error.status === 429) throw userError('로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요.')
        throw error
      }
      const ctx = await load()
      if (!ctx) throw userError('사용이 중지된 계정입니다. 관리자에게 문의해 주세요.')
      if (sideOf(ctx.user.role) !== sideOf(role)) {
        // 매장 로그인 화면에서 관리자 계정으로(또는 그 반대로) 들어온 경우
        await client.auth.signOut({ scope: 'local' })
        setState(OUT)
        throw userError(role === 'super_admin' ? '관리자 계정이 아닙니다.' : '매장 계정이 아닙니다. 관리자 로그인 화면을 이용해 주세요.')
      }
    } finally {
      signingIn.current = false
    }
  }, [load])

  const signOut = useCallback(async () => {
    await staff().auth.signOut({ scope: 'local' }).catch(() => {})
    setState(OUT)
  }, [])

  const reload = useCallback(async () => {
    await load()
  }, [load])

  const value = useMemo<Auth>(() => ({ ...state, signIn, signOut, reload }), [state, signIn, signOut, reload])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
