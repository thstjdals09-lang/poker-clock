// 최고 관리자 화면의 틀.
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '../../auth/AuthProvider'
import { RequireRole } from '../../auth/RequireRole'
import { Button, cx } from '../../components/ui'

const link = ({ isActive }: { isActive: boolean }) =>
  cx('rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap', isActive ? 'bg-ink-700 text-white' : 'text-ink-300 hover:text-white')

function Shell() {
  const auth = useAuth()
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-ink-700 bg-ink-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
          <span className="flex items-center gap-2 text-base font-bold text-white">
            <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-md bg-gold-400 text-sm font-black text-ink-950">♠</span>
            서비스 관리
          </span>
          <nav className="flex flex-1 items-center gap-1 overflow-x-auto" aria-label="관리자 메뉴">
            <NavLink to="/admin" end className={link}>매장 관리</NavLink>
            <NavLink to="/admin/live" className={link}>전체 토너먼트</NavLink>
            <NavLink to="/admin/settings" className={link}>서비스 설정</NavLink>
          </nav>
          <span className="text-xs text-ink-300">{auth.user?.display_name || auth.user?.login_id}</span>
          <Button size="sm" variant="ghost" onClick={() => void auth.signOut()}>로그아웃</Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}

export default function AdminLayout() {
  return (
    <RequireRole role="super_admin">
      <Shell />
    </RequireRole>
  )
}
