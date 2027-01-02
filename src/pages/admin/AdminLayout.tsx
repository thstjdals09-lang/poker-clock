// 최고 관리자 화면의 틀.
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '../../auth/AuthProvider'
import { RequireRole } from '../../auth/RequireRole'
import { CatMark, CheckerStrip, ThemeToggle, Wordmark } from '../../components/Brand'
import { Button, cx } from '../../components/ui'

const link = ({ isActive }: { isActive: boolean }) =>
  cx('oh-wobble-2 border-2 px-3.5 py-1 text-sm font-extrabold whitespace-nowrap', isActive ? 'border-[color:var(--line)] bg-gold-400 text-night shadow-[2px_2px_0_0_var(--line)]' : 'border-transparent text-ink-300 hover:text-white')

function Shell() {
  const auth = useAuth()
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 bg-ink-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
          <span className="flex items-center gap-2.5 text-base font-extrabold text-white">
            <CatMark className="h-9 flex-none text-gold-400" />
            <span className="flex flex-col gap-1">
              <Wordmark part="compact" className="hidden h-[8px] self-start text-gold-400 sm:block" />
              서비스 관리
            </span>
          </span>
          <nav className="flex flex-1 items-center gap-1 overflow-x-auto" aria-label="관리자 메뉴">
            <NavLink to="/admin" end className={link}>매장 관리</NavLink>
            <NavLink to="/admin/live" className={link}>전체 토너먼트</NavLink>
            <NavLink to="/admin/tickets" className={link}>티켓</NavLink>
            <NavLink to="/admin/videos" className={link}>브레이크 영상</NavLink>
            <NavLink to="/admin/inbox" className={link}>접수함</NavLink>
            <NavLink to="/admin/usage" className={link}>이용 통계</NavLink>
            <NavLink to="/admin/settings" className={link}>서비스 설정</NavLink>
          </nav>
          <span className="text-xs text-ink-300">{auth.user?.display_name || auth.user?.login_id}</span>
          <ThemeToggle className="size-8" />
          <Button size="sm" variant="ghost" onClick={() => void auth.signOut()}>로그아웃</Button>
        </div>
        <CheckerStrip className="opacity-80" />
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
