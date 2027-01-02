// 손님 화면의 틀. 로그인 없이 보는 화면이며 운영 기능은 하나도 들어 있지 않다.
// "지갑"만 손님 계정(닉네임·비밀번호)으로 들어간다: 매장·관리자 로그인과는 따로이고, 자기 티켓을 보기만 한다.
import { useEffect } from 'react'
import { Link, NavLink, Outlet } from 'react-router'
import { BRAND_NAME, BrandLogo, CatSticker, CheckerStrip, ThemeToggle, Wordmark } from '../../components/Brand'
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
  cx('oh-wobble-2 border-2 px-3.5 py-1 text-sm font-extrabold', isActive ? 'border-[color:var(--line)] bg-gold-400 text-night shadow-[2px_2px_0_0_var(--line)]' : 'border-transparent text-ink-300 hover:text-white')

export default function GuestLayout() {
  const settings = useSiteSettings()
  // 관리자가 정한 서비스 이름. 로고와 같은 이름이면 로고만 보이고, 다르게 정했으면 로고 옆에 함께 적는다
  const name = settings.site_name?.trim() || BRAND_NAME
  const custom = name.toUpperCase() !== BRAND_NAME
  const notice = settings.notice?.trim()
  useEffect(() => {
    document.title = custom ? `${name} · ${BRAND_NAME}` : `${BRAND_NAME} · 홀덤 매장과 오늘의 게임`
  }, [name, custom])
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 bg-ink-950/92 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5">
          <Link to="/" className="flex min-w-0 items-center gap-3" aria-label={`${name} 첫 화면`} data-testid="brand-home">
            <BrandLogo />
            {custom && <span className="hidden min-w-0 truncate border-l-2 border-ink-600 pl-3 text-sm font-bold text-ink-100 md:block">{name}</span>}
          </Link>
          <div className="flex flex-none items-center gap-2">
            <nav className="flex items-center gap-0.5 sm:gap-1" aria-label="메뉴">
              {/* 좁은 화면에서는 로고가 첫 화면으로 가는 버튼을 겸한다 */}
              <NavLink to="/" end className={(s) => cx(link(s), 'hidden sm:block')}>전체 매장</NavLink>
              <NavLink to="/schedule" className={link}>일정</NavLink>
              <NavLink to="/wallet" className={link} data-testid="nav-wallet">지갑</NavLink>
            </nav>
            <ThemeToggle />
          </div>
        </div>
        <CheckerStrip className="opacity-80" />
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">
        {notice && (
          <div className="mb-4 rounded-xl border-2 border-gold-500/40 bg-gold-400/10 px-4 py-2.5 text-sm [overflow-wrap:anywhere] whitespace-pre-line text-gold-300" role="note" data-testid="site-notice">{notice}</div>
        )}
        <Outlet />
      </main>
      <footer className="mt-8">
        <CheckerStrip className="opacity-25" />
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-3 px-4 py-6 text-center text-xs text-ink-400">
          <CatSticker className="w-20" />
          <Wordmark className="h-[9px] text-gold-500" />
          <p>
            게임의 남은 시간은 서버 시각 기준으로 계산됩니다 · 이벤트 내용은 각 매장이 올린 것입니다 ·{' '}
            <Link to="/store/login" className="underline decoration-ink-500 underline-offset-2 hover:text-ink-200">매장 관리자 로그인</Link>
          </p>
          <p className="flex flex-wrap justify-center gap-x-4 gap-y-1">
            <Link to="/apply" className="underline decoration-ink-500 underline-offset-2 hover:text-ink-200">매장 등록 신청</Link>
            <Link to="/terms" className="underline decoration-ink-500 underline-offset-2 hover:text-ink-200">이용 안내</Link>
          </p>
        </div>
      </footer>
    </div>
  )
}
