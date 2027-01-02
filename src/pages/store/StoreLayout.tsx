// 매장 운영 화면의 틀: 메뉴와, 모든 메뉴가 함께 쓰는 "우리 매장 클락" 실시간 목록.
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { NavLink, Outlet, useSearchParams } from 'react-router'
import { useAuth, useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { RequireRole } from '../../auth/RequireRole'
import { LiveNote } from '../../components/status'
import { useClockSend } from '../../components/ClockControls'
import { BrandLogo, CatMark, CheckerStrip, ThemeToggle } from '../../components/Brand'
import { Button, cx } from '../../components/ui'
import type { ClockCommand } from '../../data/commands'
import { useClockFeed, type Feed } from '../../data/hooks'
import { staffSource, type StaffData } from '../../data/sources'
import type { ClockData } from '../../data/types'
import { rpc } from '../../lib/api'
import { staff } from '../../lib/supabase'

interface StoreData {
  feed: Feed<StaffData>
  /** 클락 조작. 성공하면 바뀐 클락을 돌려주고 화면에 바로 반영한다. 실패하면 안내를 띄우고 null. */
  send(clock: ClockData, cmd: ClockCommand, args?: Record<string, unknown>): Promise<ClockData | null>
}

const StoreDataContext = createContext<StoreData | null>(null)

export function useStoreData(): StoreData {
  const value = useContext(StoreDataContext)
  if (!value) throw new Error('StoreLayout is missing')
  return value
}

/** staff: 직원 계정에도 보이는 메뉴 (나머지는 운영자만) */
const MENU: { to: string; label: string; end?: boolean; staff?: boolean; staffLabel?: string }[] = [
  { to: '/store', label: '대시보드', end: true, staff: true },
  { to: '/store/tournaments', label: '토너먼트 관리' },
  { to: '/store/clocks', label: '클락 실행', staff: true },
  { to: '/store/multi', label: '멀티 클락', staff: true },
  { to: '/store/tickets', label: '티켓·참가 등록', staff: true },
  { to: '/store/structures', label: '스트럭쳐 관리' },
  { to: '/store/designs', label: '디자인 관리' },
  { to: '/store/promos', label: '홍보물 관리' },
  { to: '/store/poster', label: 'QR 포스터' },
  { to: '/store/staff', label: '직원 계정' },
  { to: '/store/settings', label: '매장·계정 설정', staff: true, staffLabel: '내 계정' },
]

function Shell({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const store = useMyStore()
  const operator = useIsOperator()
  const feed = useClockFeed(`staff:${store.id}`, () => staffSource(store.id))

  const send = useClockSend(feed)

  // 매주 반복하는 게임: 앞으로 7일 안의 빠진 날짜를 채운다 (운영 화면을 열 때 한 번)
  const refresh = feed.refresh
  useEffect(() => {
    let alive = true
    rpc<number>(staff(), 'repeat_materialize').then((made) => {
      if (alive && made > 0) void refresh()
    }, () => {})
    return () => {
      alive = false
    }
  }, [store.id, refresh])

  const value = useMemo(() => ({ feed, send }), [feed, send])
  // 조작 창(멀티 클락에서 따로 연 좁은 창)에는 메뉴 없이 내용만 보여 준다
  const [params] = useSearchParams()
  const windowed = params.get('win') === '1'

  const item = ({ isActive }: { isActive: boolean }) =>
    cx(
      'oh-wobble-2 border-2 px-3 py-1.5 text-sm font-bold whitespace-nowrap',
      isActive ? 'border-[color:var(--line)] bg-gold-400 text-night shadow-[2px_2px_0_0_var(--line)]' : 'border-transparent text-ink-200 hover:bg-ink-800 hover:text-white',
    )

  return (
    <StoreDataContext.Provider value={value}>
      <div className={cx('min-h-dvh', !windowed && 'lg:grid lg:grid-cols-[232px_1fr]')}>
        {!windowed && <aside className="sticky top-0 z-30 border-b-2 border-ink-700 bg-ink-900 lg:h-dvh lg:overflow-y-auto lg:border-r-2 lg:border-b-0">
          {/* 넓은 화면: 옆줄 맨 위에 로고 */}
          <div className="hidden lg:block">
            <BrandLogo variant="stack" className="px-4 pt-4 pb-3" />
            <CheckerStrip className="opacity-70" />
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3 lg:block lg:pb-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <CatMark className="h-8 flex-none text-gold-400 lg:hidden" />
              <div className="min-w-0">
                <p className="truncate text-base font-extrabold text-white" data-testid="store-name">{store.name}</p>
                <p className="truncate text-xs text-ink-300" data-testid="store-user">{auth.user?.display_name || auth.user?.login_id}{!operator && ' · 직원'}</p>
              </div>
            </div>
            <div className="flex flex-none items-center gap-2 lg:mt-3">
              <a href={`#/s/${store.slug}`} target="_blank" rel="noreferrer" className="oh-press oh-wobble-2 bg-ink-850 px-2.5 py-1 text-xs font-bold text-ink-100 [--press:var(--drop)]">손님 화면</a>
              <ThemeToggle className="size-8" />
              <Button size="sm" variant="ghost" onClick={() => void auth.signOut()}>로그아웃</Button>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2 lg:flex-col lg:overflow-visible" aria-label="매장 메뉴">
            {MENU.filter((m) => operator || m.staff).map((m) => <NavLink key={m.to} to={m.to} end={m.end} className={item}>{(!operator && m.staffLabel) || m.label}</NavLink>)}
          </nav>
        </aside>}
        <main className="min-w-0 px-4 py-5 sm:px-6">
          <div className="mx-auto max-w-6xl">
            {operator && !store.is_listed && (
              <p className="mb-4 rounded-xl border-2 border-ink-600 bg-ink-850 px-4 py-2 text-xs text-ink-300">
                이 매장은 손님 화면의 전체 목록에 표시되지 않도록 설정돼 있습니다. (매장·계정 설정에서 바꿀 수 있습니다)
              </p>
            )}
            <LiveNote live={feed.live || feed.status !== 'ready'} error={feed.status === 'ready' ? feed.error : null} className="mb-4" />
            {children}
          </div>
        </main>
      </div>
    </StoreDataContext.Provider>
  )
}

export default function StoreLayout() {
  return (
    <RequireRole role="store_operator">
      <Shell>
        <Outlet />
      </Shell>
    </RequireRole>
  )
}
