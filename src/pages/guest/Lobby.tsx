// 손님 첫 화면: 전체 매장과 지금 진행 중인 토너먼트.
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ClockRow } from '../../components/ClockRow'
import { LiveNote } from '../../components/status'
import { Button, EmptyState, ErrorNote, Input, Loading, Select, cx } from '../../components/ui'
import { useClockFeed, useStatuses } from '../../data/hooks'
import { lobbySource } from '../../data/sources'
import type { ClockData, PublicStore } from '../../data/types'
import { assetUrl } from '../../lib/supabase'
import { MAX_WINDOWS, openTiled, viewUrl } from '../../lib/windows'

type StatusFilter = 'all' | 'live' | 'running' | 'break' | 'scheduled'

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'live', label: '진행 중' },
  { id: 'break', label: '브레이크' },
  { id: 'scheduled', label: '예정' },
]

const MAX_MULTI = MAX_WINDOWS

export function StoreLogo({ store, className }: { store: Pick<PublicStore, 'name' | 'logo_path'>; className?: string }) {
  const url = assetUrl('images', store.logo_path)
  return url ? (
    <img src={url} alt="" className={cx('flex-none rounded-lg bg-ink-800 object-contain', className ?? 'size-10')} />
  ) : (
    <span aria-hidden="true" className={cx('flex flex-none items-center justify-center rounded-lg bg-ink-700 text-base font-bold text-gold-300', className ?? 'size-10')}>
      {store.name.trim().slice(0, 1) || '♠'}
    </span>
  )
}

export default function Lobby() {
  const feed = useClockFeed('lobby', lobbySource)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [storeId, setStoreId] = useState('')
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const statuses = useStatuses(feed.clocks)

  const stores = useMemo(() => feed.extra?.stores ?? [], [feed.extra])
  const notice = feed.extra?.settings.notice?.trim()
  const q = query.trim().toLowerCase()

  const groups = useMemo(() => {
    const matchStatus = (c: ClockData) => {
      const s = statuses.get(c.id)
      if (filter === 'all') return true
      if (filter === 'live') return s === 'running' || s === 'break' || s === 'paused'
      return s === filter
    }
    return stores
      .filter((s) => storeId === '' || s.id === storeId)
      .map((store) => {
        const mine = feed.clocks.filter((c) => c.store_id === store.id)
        const storeHit = q !== '' && store.name.toLowerCase().includes(q)
        // 검색어가 매장 이름에 맞으면 그 매장의 게임을 모두, 아니면 게임 이름이 맞는 것만
        const clocks = mine.filter((c) => matchStatus(c) && (q === '' || storeHit || `${c.name} ${c.label}`.toLowerCase().includes(q)))
        return { store, clocks, storeHit, total: mine.length }
      })
      .filter((g) => (q === '' && filter === 'all' ? true : g.clocks.length > 0 || (g.storeHit && filter === 'all')))
      // 게임이 있는 매장을 위로
      .sort((a, b) => Number(b.clocks.length > 0) - Number(a.clocks.length > 0))
  }, [stores, feed.clocks, statuses, filter, storeId, q])

  const liveCount = feed.clocks.filter((c) => {
    const s = statuses.get(c.id)
    return s === 'running' || s === 'break' || s === 'paused'
  }).length

  const togglePick = (id: string) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_MULTI ? list : [...list, id]))

  if (feed.status === 'loading') return <Loading label="매장 현황을 불러오는 중" />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  return (
    <div>
      {notice && (
        <div className="mb-4 rounded-lg border border-gold-500/40 bg-gold-400/10 px-4 py-2.5 text-sm text-gold-300" role="note">{notice}</div>
      )}

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white sm:text-2xl">토너먼트 현황</h1>
          <p className="mt-1 text-sm text-ink-300">
            매장 {stores.length}곳 · 진행 중 {liveCount}개
          </p>
        </div>
        <LiveNote live={feed.live} error={feed.error} />
      </div>

      <div className="mb-5 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="매장 이름 또는 게임 이름 검색"
          aria-label="매장 이름 또는 게임 이름 검색"
        />
        <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="매장 선택" className="sm:w-48">
          <option value="">모든 매장</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <div className="flex rounded-lg border border-ink-600 bg-ink-900 p-0.5" role="group" aria-label="상태로 걸러 보기">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx('h-9 flex-1 rounded-md px-3 text-sm font-medium whitespace-nowrap', filter === f.id ? 'bg-ink-600 text-white' : 'text-ink-300 hover:text-white')}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={picking ? 'primary' : 'secondary'}
          onClick={() => {
            setPicking((p) => !p)
            setPicked([])
          }}
        >
          {picking ? '선택 취소' : '여러 게임을 창으로 띄우기'}
        </Button>
        {picking && (
          <>
            <span className="text-sm text-ink-300">게임마다 창이 하나씩 열립니다. 고르세요 ({picked.length}/{MAX_MULTI})</span>
            <Button
              size="sm"
              variant="primary"
              disabled={picked.length === 0}
              data-testid="lobby-open-windows"
              onClick={() => {
                // 누른 김에 바로 창을 열고, 열린 창을 관리하는 화면으로 간다. 브라우저가 막은 창은 그 화면에서 안내한다.
                const blocked = openTiled(picked.map((id) => ({ id, url: viewUrl(id) })))
                void navigate(`/multi?ids=${picked.join(',')}`, { state: { blocked } })
              }}
            >
              선택한 {picked.length}개 창으로 열기
            </Button>
          </>
        )}
      </div>

      {stores.length === 0 ? (
        <EmptyState title="등록된 매장이 아직 없습니다" description="매장이 등록되면 이곳에 토너먼트 진행 상황이 표시됩니다." />
      ) : groups.length === 0 ? (
        <EmptyState title="조건에 맞는 게임이 없습니다" description="검색어나 상태 선택을 바꿔 보세요." action={<Button onClick={() => { setQuery(''); setFilter('all'); setStoreId('') }}>조건 지우기</Button>} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map(({ store, clocks, total }) => (
            <section key={store.id} className="overflow-hidden rounded-xl border border-ink-700 bg-ink-850" data-testid="store-card">
              <Link to={`/s/${store.slug}`} className="flex items-center gap-3 border-b border-ink-700 px-4 py-3 hover:bg-ink-800">
                <StoreLogo store={store} />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-bold text-white">{store.name}</h2>
                  {store.address && <p className="truncate text-xs text-ink-300">{store.address}</p>}
                </div>
                <span className="flex-none text-xs text-ink-300">매장 보기 ›</span>
              </Link>
              {clocks.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-ink-400">
                  {total === 0 ? '지금 진행 중인 게임이 없습니다' : '조건에 맞는 게임이 없습니다'}
                </p>
              ) : (
                <ul className="divide-y divide-ink-700">
                  {clocks.map((c) => (
                    <li key={c.id}>
                      {picking ? (
                        <label className="block cursor-pointer hover:bg-ink-800">
                          <ClockRow
                            clock={c}
                            leading={
                              <input
                                type="checkbox"
                                className="size-5 flex-none accent-gold-400"
                                checked={picked.includes(c.id)}
                                onChange={() => togglePick(c.id)}
                                aria-label={`${c.name} ${c.label} 선택`}
                              />
                            }
                          />
                        </label>
                      ) : (
                        <Link to={`/c/${c.id}`} className="block hover:bg-ink-800" aria-label={`${store.name} ${c.name} ${c.label} 클락 크게 보기`}>
                          <ClockRow clock={c} />
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
