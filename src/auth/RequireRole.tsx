// 역할에 맞는 로그인이 있어야 들어갈 수 있는 화면.
// 여기서 막는 것은 화면 이동일 뿐이고, 데이터 접근은 서버가 요청마다 따로 확인한다.
import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { ErrorNote, Loading } from '../components/ui'
import { useAuth, type Role } from './AuthProvider'

export const homeOf = (role: Role): string => (role === 'super_admin' ? '/admin' : '/store')
export const loginOf = (role: Role): string => (role === 'super_admin' ? '/admin/login' : '/store/login')

export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const auth = useAuth()
  const location = useLocation()

  if (auth.status === 'loading') return <div className="min-h-dvh"><Loading label="로그인 상태를 확인하는 중" /></div>
  if (auth.status === 'error') {
    return (
      <div className="mx-auto max-w-md px-4 py-24">
        <ErrorNote message={auth.error ?? '로그인 상태를 확인하지 못했습니다.'} onRetry={() => void auth.reload().catch(() => {})} />
      </div>
    )
  }
  if (auth.status === 'out' || !auth.user) {
    return <Navigate to={loginOf(role)} replace state={{ from: location.pathname + location.search }} />
  }
  if (auth.user.role !== role) return <Navigate to={homeOf(auth.user.role)} replace />
  if (role === 'store_operator' && !auth.store) {
    return <div className="mx-auto max-w-md px-4 py-24"><ErrorNote message="매장 정보가 없는 계정입니다. 관리자에게 문의해 주세요." /></div>
  }
  return <>{children}</>
}
