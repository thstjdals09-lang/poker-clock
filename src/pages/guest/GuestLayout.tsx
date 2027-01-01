// 손님 화면의 틀. 로그인 없이 보는 화면이며 운영 기능은 하나도 들어 있지 않다.
import { Link, NavLink, Outlet } from 'react-router'
import { cx } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import type { SiteSettings } from '../../data/types'
import { rpc } from '../../lib/api'
import { guest } from '../../lib/supabase'

export function useSiteSettings(): SiteSettings {
  const q = useQuery('site-settings', () => rpc<SiteSettings>(guest(), 'public_config'))
  return q.data ?? {}
}

const link = ({ isActive }: { isActive: boolean }) =>
  cx('rounded-md px-3 py-1.5 text-sm font-medium', isActive ? 'bg-ink-700 text-white' : 'text-ink-300 hover:text-white')

export default function GuestLayout() {
  const settings = useSiteSettings()
  const name = settings.site_name?.trim() || '포커 토너먼트 클락'
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-ink-700 bg-ink-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="flex min-w-0 items-center gap-2 text-base font-bold text-white">
            <span aria-hidden="true" className="flex size-7 flex-none items-center justify-center rounded-md bg-gold-400 text-sm font-black text-ink-950">♠</span>
            <span className="truncate">{name}</span>
          </Link>
          <nav className="flex flex-none items-center gap-1" aria-label="메뉴">
            <NavLink to="/" end className={link}>전체 현황</NavLink>
            <NavLink to="/multi" className={link}>멀티뷰</NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">
        <Outlet />
      </main>
      <footer className="border-t border-ink-800 px-4 py-4 text-center text-xs text-ink-400">
        남은 시간은 서버 시각 기준으로 계산됩니다 ·{' '}
        <Link to="/store/login" className="underline decoration-ink-500 underline-offset-2 hover:text-ink-200">매장 관리자 로그인</Link>
      </footer>
    </div>
  )
}
