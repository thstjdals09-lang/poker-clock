// 손님 첫 화면: 매장들의 홍보물, 그리고 어느 매장에서 어떤 게임이 열리는지.
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ClockRow } from '../../components/ClockRow'
import { PromoPoster, PromoViewer } from '../../components/Promo'
import { LiveNote } from '../../components/status'
import { Emblem, Star } from '../../components/Brand'
import { Button, EmptyState, ErrorNote, Input, Loading, Select, cx } from '../../components/ui'
import { useClockFeed, useStatuses } from '../../data/hooks'
import { seoulDate } from '../../data/promos'
import { lobbySource } from '../../data/sources'
import type { ClockData, Promo, PublicStore } from '../../data/types'
import { serverNow } from '../../lib/server-time'
import { assetUrl } from '../../lib/supabase'

type StatusFilter = 'all' | 'live' | 'running' | 'break' | 'scheduled'

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'live', label: '진행 중' },
  { id: 'break', label: '브레이크' },
  { id: 'scheduled', label: '예정' },
]

/** 처음에 보여 주는 포스터 수 (휴대폰 3칸 × 2줄, 넓은 화면 6칸 × 1줄) */
const PROMO_FOLD = 6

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

/** 매장 카드 아래의 홍보물 맛보기: 작은 포스터 몇 장과 개수 */
function StorePromos({ store, promos }: { store: PublicStore; promos: Promo[] }) {
  // 전체 목록에는 매장마다 앞의 6개까지만 내려오므로, 개수는 서버가 센 값과 화면에 있는 것 중 큰 쪽을 쓴다
  const count = Math.max(store.promo_count ?? 0, promos.length)
  if (promos.length === 0) return null
  return (
    <Link
      to={`/s/${store.slug}`}
      className="flex items-center gap-2 border-t border-ink-700 px-4 py-2.5 hover:bg-ink-800"
      aria-label={`${store.name} 이벤트·홍보 ${count}개 보기`}
      data-testid="store-promos"
    >
      <span className="flex flex-none -space-x-2">
        {promos.slice(0, 3).map((p) => {
          const src = assetUrl('images', p.image_path)
          return src
            ? <img key={p.id} src={src} alt="" loading="lazy" className="h-10 w-[30px] rounded border border-ink-850 bg-ink-800 object-cover" />
            : <span key={p.id} aria-hidden="true" className="flex h-10 w-[30px] items-center justify-center rounded border border-ink-850 bg-ink-700 text-xs text-gold-300">★</span>
        })}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm text-ink-100">{promos[0]?.title ?? '이벤트·홍보'}</span>
      <span className="flex-none text-xs font-semibold text-gold-300">이벤트 {count}개 ›</span>
    </Link>
  )
}

export default function Lobby() {
  const feed = useClockFeed('lobby', lobbySource)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [storeId, setStoreId] = useState('')
  const [allPromos, setAllPromos] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const statuses = useStatuses(feed.clocks)

  const stores = useMemo(() => feed.extra?.stores ?? [], [feed.extra])
  const storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores])
  const notice = feed.extra?.settings.notice?.trim()
  const q = query.trim().toLowerCase()

  // 화면을 열어 둔 사이 기간이 끝난 것은 뺀다 (서버는 읽는 순간의 날짜로 골라 준다)
  const today = seoulDate(serverNow())
  const livePromos = useMemo(
    () => (feed.extra?.promos ?? []).filter((p) => storeById.has(p.store_id) && (!p.ends_on || p.ends_on >= today)),
    [feed.extra, storeById, today],
  )
  const promos = useMemo(() => livePromos.filter((p) => {
    if (storeId !== '' && p.store_id !== storeId) return false
    if (q === '') return true
    return p.title.toLowerCase().includes(q) || (storeById.get(p.store_id)?.name.toLowerCase().includes(q) ?? false)
  }), [livePromos, storeById, storeId, q])

  const promosOf = useMemo(() => {
    const map = new Map<string, Promo[]>()
    for (const p of livePromos) map.set(p.store_id, [...(map.get(p.store_id) ?? []), p])
    return map
  }, [livePromos])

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

  if (feed.status === 'loading') return <Loading label="매장 현황을 불러오는 중" />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  const shownPromos = allPromos ? promos : promos.slice(0, PROMO_FOLD)
  const viewingPromo = viewing ? livePromos.find((p) => p.id === viewing) : undefined

  return (
    <div>
      {notice && (
        <div className="mb-4 rounded-xl border-2 border-gold-500/40 bg-gold-400/10 px-4 py-2.5 text-sm text-gold-300" role="note">{notice}</div>
      )}

      {/* 첫 화면의 얼굴: 둥근 로고와 한 줄 요약 */}
      <div className="mb-6 flex flex-col items-center gap-3 sm:flex-row sm:gap-7">
        <Emblem className="w-52 flex-none sm:w-60 lg:w-72" />
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">홀덤 매장 · 오늘의 게임</h1>
          <p className="mt-1.5 text-sm text-ink-300" data-testid="lobby-summary">
            매장 {stores.length}곳 · 진행 중인 게임 {liveCount}개 · 이벤트 {livePromos.length}개
          </p>
          <LiveNote live={feed.live} error={feed.error} className="mt-3" />
        </div>
      </div>

      <div className="mb-6 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="매장 · 게임 · 이벤트 검색"
          aria-label="매장 이름, 게임 이름, 이벤트 제목 검색"
        />
        <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="매장 선택" className="sm:w-48">
          <option value="">모든 매장</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <div className="flex rounded-xl border-2 border-ink-600 bg-ink-900 p-0.5" role="group" aria-label="게임 상태로 걸러 보기">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx('h-8 flex-1 rounded-lg px-3 text-sm font-bold whitespace-nowrap', filter === f.id ? 'bg-gold-400 text-night' : 'text-ink-300 hover:text-white')}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {promos.length > 0 && (
        <section className="mb-8" aria-labelledby="lobby-promos" data-testid="promo-section">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="lobby-promos" className="flex items-center gap-2 text-base font-extrabold tracking-tight text-white sm:text-lg">
              <Star />이벤트 · 홍보 <span className="ml-1 font-num text-sm font-normal text-ink-300">{promos.length}</span>
            </h2>
            {promos.length > PROMO_FOLD && (
              <button type="button" className="text-sm font-semibold text-gold-300 hover:underline" aria-expanded={allPromos} onClick={() => setAllPromos((v) => !v)} data-testid="promo-more">
                {allPromos ? '접기' : '전체 보기 ›'}
              </button>
            )}
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-3">
            {shownPromos.map((p) => (
              <li key={p.id}>
                <PromoPoster promo={p} storeName={storeById.get(p.store_id)?.name} onOpen={() => setViewing(p.id)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="lobby-stores">
        <h2 id="lobby-stores" className="mb-3 flex items-center gap-2 text-base font-extrabold tracking-tight text-white sm:text-lg">
          <Star />매장별 게임 <span className="ml-1 font-num text-sm font-normal text-ink-300">{groups.length}</span>
        </h2>
        {stores.length === 0 ? (
          <EmptyState title="등록된 매장이 아직 없습니다" description="매장이 등록되면 이곳에 매장 정보와 게임, 이벤트가 표시됩니다." />
        ) : groups.length === 0 ? (
          <EmptyState title="조건에 맞는 매장이나 게임이 없습니다" description="검색어나 상태 선택을 바꿔 보세요." action={<Button onClick={() => { setQuery(''); setFilter('all'); setStoreId('') }}>조건 지우기</Button>} />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {groups.map(({ store, clocks, total }) => (
              <section key={store.id} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border-2 border-ink-700 bg-ink-850" data-testid="store-card">
                <Link to={`/s/${store.slug}`} className="flex items-center gap-3 border-b border-ink-700 px-4 py-3 hover:bg-ink-800" aria-label={`${store.name} 매장 정보 보기`}>
                  <StoreLogo store={store} className="size-12" />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-bold text-white">{store.name}</h3>
                    {store.address && <p className="truncate text-xs text-ink-300">{store.address}</p>}
                    {store.hours && <p className="truncate text-xs text-ink-400">{store.hours.split('\n')[0]}</p>}
                  </div>
                  <span className="flex-none text-xs text-ink-300">매장 정보 ›</span>
                </Link>
                {clocks.length === 0 ? (
                  <p className="flex-1 px-4 py-6 text-center text-sm text-ink-400">
                    {total === 0 ? '지금 열린 게임이 없습니다' : '조건에 맞는 게임이 없습니다'}
                  </p>
                ) : (
                  <ul className="flex-1 divide-y divide-ink-700">
                    {clocks.map((c) => (
                      <li key={c.id}>
                        <Link to={`/c/${c.id}`} className="block hover:bg-ink-800" aria-label={`${store.name} ${c.name} ${c.label} 진행 상황 보기`}>
                          <ClockRow clock={c} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <StorePromos store={store} promos={promosOf.get(store.id) ?? []} />
              </section>
            ))}
          </div>
        )}
      </section>

      {viewingPromo && (
        <PromoViewer promo={viewingPromo} store={storeById.get(viewingPromo.store_id)} onClose={() => setViewing(null)} />
      )}
    </div>
  )
}
