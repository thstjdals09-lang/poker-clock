// 매장 운영 화면의 틀: 메뉴와, 모든 메뉴가 함께 쓰는 "우리 매장 클락" 실시간 목록.
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { NavLink, Outlet } from 'react-router'
import { useAuth, useMyStore } from '../../auth/AuthProvider'
import { RequireRole } from '../../auth/RequireRole'
import { LiveNote } from '../../components/status'
import { Button, cx, useFeedback } from '../../components/ui'
import { CommandError, clockCommand, type ClockCommand } from '../../data/commands'
import { useClockFeed, type Feed } from '../../data/hooks'
import { staffSource, type StaffData } from '../../data/sources'
import type { ClockData } from '../../data/types'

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

const MENU: { to: string; label: string; end?: boolean }[] = [
  { to: '/store', label: '대시보드', end: true },
  { to: '/store/tournaments', label: '토너먼트 관리' },
  { to: '/store/clocks', label: '클락 실행' },
  { to: '/store/structures', label: '스트럭쳐 관리' },
  { to: '/store/settings', label: '매장·계정 설정' },
]

function Shell({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const store = useMyStore()
  const feedback = useFeedback()
  const feed = useClockFeed(`staff:${store.id}`, () => staffSource(store.id))

  const send = useCallback<StoreData['send']>(async (clock, cmd, args = {}) => {
    try {
      const next = await clockCommand(clock, cmd, args)
      feed.apply(next)
      return next
    } catch (err) {
      if (err instanceof CommandError && err.clock) feed.apply(err.clock)   // 거절됐어도 최신 상태는 반영한다
      feedback.error(err)
      return null
    }
  }, [feed, feedback])

  const value = useMemo(() => ({ feed, send }), [feed, send])

  const item = ({ isActive }: { isActive: boolean }) =>
    cx(
      'rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap',
      isActive ? 'bg-gold-400/15 text-gold-300' : 'text-ink-200 hover:bg-ink-800 hover:text-white',
    )

  return (
    <StoreDataContext.Provider value={value}>
      <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
        <aside className="sticky top-0 z-30 border-b border-ink-700 bg-ink-900 lg:h-dvh lg:border-r lg:border-b-0">
          <div className="flex items-center justify-between gap-3 px-4 py-3 lg:block lg:pb-4">
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-white" data-testid="store-name">{store.name}</p>
              <p className="truncate text-xs text-ink-300">{auth.user?.display_name || auth.user?.login_id}</p>
            </div>
            <div className="flex flex-none items-center gap-2 lg:mt-3">
              <a href={`#/s/${store.slug}`} target="_blank" rel="noreferrer" className="rounded-md border border-ink-600 px-2.5 py-1.5 text-xs text-ink-200 hover:bg-ink-800">손님 화면</a>
              <Button size="sm" variant="ghost" onClick={() => void auth.signOut()}>로그아웃</Button>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2 lg:flex-col lg:overflow-visible" aria-label="매장 메뉴">
            {MENU.map((m) => <NavLink key={m.to} to={m.to} end={m.end} className={item}>{m.label}</NavLink>)}
          </nav>
        </aside>
        <main className="min-w-0 px-4 py-5 sm:px-6">
          <div className="mx-auto max-w-6xl">
            {!store.is_listed && (
              <p className="mb-4 rounded-lg border border-ink-600 bg-ink-850 px-4 py-2 text-xs text-ink-300">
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
