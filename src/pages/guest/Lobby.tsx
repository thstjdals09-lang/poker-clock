// 손님 첫 화면: 매장들의 홍보물, 그리고 어느 매장에서 어떤 게임이 열리는지.
import { StarIcon } from '../../components/icons'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ClockRow } from '../../components/ClockRow'
import { PromoPoster, PromoViewer } from '../../components/Promo'
import { LiveNote } from '../../components/status'
import { Emblem, SectionTitle, Ticker } from '../../components/Brand'
import { FavoriteButton } from '../../components/Favorite'
import { Button, EmptyState, ErrorNote, Input, Select, cx } from '../../components/ui'
import { prizeOf, useClockFeed, useClockView, useRegClosed, useRegistration, useServerMinute, useStatuses } from '../../data/hooks'
import { seoulDate } from '../../data/promos'
import { lobbySource } from '../../data/sources'
import type { ClockData, Promo, PublicStore } from '../../data/types'
import { formatClock } from '../../engine/clock'
import { rankOverlays, type PrizeView } from '../../engine/prize'
import { regionList, regionOf } from '../../engine/region'
import { useFavorites } from '../../lib/favorites'
import { serverNow } from '../../lib/server-time'
import { assetUrl } from '../../lib/supabase'
import { trackView } from '../../lib/track'
import { accentColor } from '../../lib/accent'
import { listedToday } from '../../engine/schedule'

type StatusFilter = 'all' | 'live' | 'running' | 'break' | 'scheduled'

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'live', label: '진행 중' },
  { id: 'break', label: '브레이크' },
  { id: 'scheduled', label: '예정' },
]

/** 오버레이 순위에서 처음에 보여 주는 수 */
const OVERLAY_FOLD = 6

/** 처음에 보여 주는 포스터 수 (휴대폰 3칸 × 2줄, 넓은 화면 6칸 × 1줄) */
const PROMO_FOLD = 6

export function StoreLogo({ store, className }: { store: Pick<PublicStore, 'name' | 'logo_path'>; className?: string }) {
  const url = assetUrl('images', store.logo_path)
  return url ? (
    <img src={url} alt="" className={cx('oh-wobble-3 flex-none border-2 border-[color:var(--line)] bg-ink-900 object-contain', className ?? 'size-10')} />
  ) : (
    <span aria-hidden="true" className={cx('oh-wobble-3 flex flex-none items-center justify-center border-2 border-[color:var(--line)] bg-grape-500 text-base font-black text-paper', className ?? 'size-10')}>
      {store.name.trim().slice(0, 1) || '*'}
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
            : <span key={p.id} aria-hidden="true" className="flex h-10 w-[30px] items-center justify-center rounded border border-ink-850 bg-ink-700 text-xs text-gold-300"><StarIcon /></span>
        })}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm text-ink-100">{promos[0]?.title ?? '이벤트·홍보'}</span>
      <span className="flex-none text-xs font-semibold text-gold-300">이벤트 {count}개 ›</span>
    </Link>
  )
}

/**
 * 오버레이 순위의 한 장: 몇 위인지, 개런티에서 몇 퍼센트가 모자라는지, 아직 참가할 수 있는지.
 * 금액(모자라는 금액·모인 금액·개런티)은 적지 않는다 (사용자 결정, 2027-01-02: 퍼센트로만, 한눈에 보이게).
 */
function OverlayCard({ clock, prize, rank }: { clock: ClockData; prize: PrizeView; rank: number }) {
  const v = useClockView(clock)
  const reg = useRegistration(clock, v)
  const scheduled = v.status === 'scheduled'
  // 지금 가도 참가할 수 있는지
  const regText = !reg ? (scheduled ? '시작 전' : '')
    : reg.closed ? '레지 마감'
    : scheduled ? `시작 전 · 레지 ${reg.point.replace(' 종료', '')} 까지`
    : `레지 마감까지 ${formatClock(reg.remainingMs)}`
  const open = !reg?.closed
  return (
    <Link
      to={`/c/${clock.id}`}
      className="oh-card flex min-w-0 items-center gap-3 p-4 transition-transform duration-150 hover:-translate-y-0.5"
      aria-label={`오버레이 ${rank}위 ${clock.store.name} ${clock.name} 오버레이 ${prize.overlayPercent}%${regText ? ` ${regText}` : ''}`}
      data-testid="overlay-card"
      data-rank={rank}
    >
      <span
        className={cx(
          'oh-wobble-3 flex size-10 flex-none items-center justify-center border-2 border-[color:var(--line)] font-num text-lg leading-none font-black tabular-nums',
          rank === 1 ? 'bg-gold-400 text-night' : rank <= 3 ? 'bg-grape-500 text-paper' : 'bg-ink-800 text-ink-100',
        )}
        data-testid="overlay-rank"
      >
        {rank}<span className="ml-px text-[10px] font-bold">위</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold text-ink-300">{clock.store.name}</p>
        <h3 className="truncate text-base font-extrabold text-white">{clock.name}</h3>
        {regText && <p className={cx('mt-0.5 truncate font-num text-xs', open ? 'text-gold-300' : 'text-ink-400')} data-testid="overlay-reg">{regText}</p>}
      </div>
      <div className="flex-none text-right">
        <p className="font-num text-4xl leading-none font-bold tabular-nums text-gold-300" data-testid="overlay-percent">{prize.overlayPercent}%</p>
        <p className="mt-1 text-[11px] font-bold tracking-wide text-ink-300">OVERLAY</p>
      </div>
    </Link>
  )
}

/** 불러오는 동안: 제목과 매장 칸이 들어올 자리를 미리 보여 준다 */
function LobbySkeleton() {
  return (
    <div role="status" aria-label="매장 현황을 불러오는 중" data-testid="lobby-skeleton">
      <div className="mb-6 flex flex-col items-center gap-4 sm:flex-row sm:gap-8">
        <div className="oh-skel h-36 w-56 flex-none sm:h-40 sm:w-64" />
        <div className="w-full flex-1 space-y-3">
          <div className="oh-skel mx-auto h-9 w-4/5 sm:mx-0" />
          <div className="oh-skel mx-auto h-4 w-3/5 sm:mx-0" />
        </div>
      </div>
      <div className="oh-skel mb-6 h-10 w-full" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="oh-card space-y-3 p-4">
            <div className="flex items-center gap-3">
              <div className="oh-skel size-12 flex-none" />
              <div className="flex-1 space-y-2"><div className="oh-skel h-4 w-2/5" /><div className="oh-skel h-3 w-3/5" /></div>
            </div>
            <div className="oh-skel h-12 w-full" />
            <div className="oh-skel h-12 w-full" />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Lobby() {
  const feed = useClockFeed('lobby', lobbySource)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [storeId, setStoreId] = useState('')
  const [allPromos, setAllPromos] = useState(false)
  const [allOverlays, setAllOverlays] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const statuses = useStatuses(feed.clocks)
  const regClosed = useRegClosed(feed.clocks)
  useEffect(() => trackView('lobby'), [])

  const stores = useMemo(() => feed.extra?.stores ?? [], [feed.extra])
  const storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores])
  const q = query.trim().toLowerCase()
  const favorites = useFavorites()
  // 매장 고르기 상자의 값: '' 전체 · 'r:서울' 지역 · 그 밖에는 매장 id
  const regions = useMemo(() => regionList(stores.map((s) => s.address)), [stores])
  const inScope = useMemo(() => {
    if (storeId === '') return () => true
    if (storeId.startsWith('r:')) {
      const sido = storeId.slice(2)
      const ids = new Set(stores.filter((s) => regionOf(s.address)?.sido === sido).map((s) => s.id))
      return (id: string) => ids.has(id)
    }
    return (id: string) => id === storeId
  }, [storeId, stores])

  // 화면을 열어 둔 사이 기간이 끝난 것은 뺀다 (서버는 읽는 순간의 날짜로 골라 준다)
  // 1분마다 다시 그린다: 자정을 넘기거나 시작 시각이 가까워진 게임이 목록과 순위에 같은 순간 기준으로 들고 난다
  const minute = useServerMinute()
  const nowMs = serverNow()
  const today = seoulDate(nowMs)
  const livePromos = useMemo(
    () => (feed.extra?.promos ?? []).filter((p) => storeById.has(p.store_id) && (!p.ends_on || p.ends_on >= today)),
    [feed.extra, storeById, today],
  )
  const promos = useMemo(() => livePromos.filter((p) => {
    if (!inScope(p.store_id)) return false
    if (q === '') return true
    return p.title.toLowerCase().includes(q) || (storeById.get(p.store_id)?.name.toLowerCase().includes(q) ?? false)
  }), [livePromos, storeById, inScope, q])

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
      .filter((s) => inScope(s.id))
      .map((store) => {
        // 내일 이후의 게임은 일정표에만 (매주 반복하는 게임이 7일치씩 쌓여 목록을 덮지 않게)
        const all = feed.clocks.filter((c) => c.store_id === store.id)
        const mine = all.filter((c) => listedToday({ start_ms: c.start_ms, event_date: c.event_date, status: statuses.get(c.id) ?? 'scheduled' }, nowMs))
        const storeHit = q !== '' && store.name.toLowerCase().includes(q)
        // 검색어가 매장 이름에 맞으면 그 매장의 게임을 모두, 아니면 게임 이름이 맞는 것만
        const clocks = mine.filter((c) => matchStatus(c) && (q === '' || storeHit || `${c.name} ${c.label}`.toLowerCase().includes(q)))
        return { store, clocks, storeHit, total: mine.length, later: new Set(all.filter((c) => !mine.includes(c)).map((c) => c.tournament_id)).size }
      })
      .filter((g) => (q === '' && filter === 'all' ? true : g.clocks.length > 0 || (g.storeHit && filter === 'all')))
      // 즐겨찾는 매장을 맨 위로, 그다음 게임이 있는 매장
      .sort((a, b) => Number(favorites.includes(b.store.id)) - Number(favorites.includes(a.store.id)) || Number(b.clocks.length > 0) - Number(a.clocks.length > 0))
  }, [stores, feed.clocks, statuses, filter, inScope, q, favorites, today, minute])   // eslint-disable-line react-hooks/exhaustive-deps

  // 오버레이 순위: 오늘의 게임 중 아직 끝나지 않은 것만, 게임마다 한 번(테이블이 여러 개여도). 개런티에서 모자라는 퍼센트가 큰 순서.
  // 레지가 마감된 게임은 뺀다 (사용자 결정, 2027-01-02): 더 들어갈 수 없는 게임이 순위 자리를 차지하지 않게. 매장별 목록에는 그대로 남는다.
  // 내일 이후의 게임은 넣지 않는다 (매주 반복하는 게임이 며칠 치씩 "100%"로 순위를 채우지 않게. 매장별 목록과 같은 기준)
  const overlays = useMemo(() => {
    const seen = new Set<string>()
    const list: { clock: ClockData; prize: PrizeView }[] = []
    // 테이블이 여러 개인 게임은 한 테이블이라도 레지가 마감됐으면 마감으로 본다 (아직 시작하지 않은 예비 테이블 때문에 남지 않게)
    const closed = new Set(feed.clocks.filter((c) => regClosed.has(c.id)).map((c) => c.tournament_id))
    for (const c of feed.clocks) {
      if (seen.has(c.tournament_id) || statuses.get(c.id) === 'finished') continue
      if (!inScope(c.store_id) || closed.has(c.tournament_id)) continue
      if (!listedToday({ start_ms: c.start_ms, event_date: c.event_date, status: statuses.get(c.id) ?? 'scheduled' }, nowMs)) continue
      const prize = prizeOf(c)
      if (prize.overlay <= 0 || !prize.pool) continue
      seen.add(c.tournament_id)
      list.push({ clock: c, prize })
    }
    // 퍼센트가 똑같으면(엔트리가 없는 게임들의 100% 등): 이미 시작한 게임 먼저, 그다음 시작 시각이 이른 순, 이름순.
    // 받아 온 차례에 따라 카드 자리가 바뀌거나, 시작 전 게임들이 진행 중인 게임을 "전체 보기" 아래로 밀지 않게 한다
    const started = (c: ClockData) => ((statuses.get(c.id) ?? 'scheduled') === 'scheduled' ? 1 : 0)
    return rankOverlays(list, (a, b) =>
      started(a.clock) - started(b.clock)
      || (a.clock.start_ms ?? Infinity) - (b.clock.start_ms ?? Infinity)
      || a.clock.name.localeCompare(b.clock.name, 'ko'))
  }, [feed.clocks, statuses, regClosed, inScope, today, minute])   // eslint-disable-line react-hooks/exhaustive-deps

  const liveCount = feed.clocks.filter((c) => {
    const s = statuses.get(c.id)
    return s === 'running' || s === 'break' || s === 'paused'
  }).length

  if (feed.status === 'loading') return <LobbySkeleton />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  const shownPromos = allPromos ? promos : promos.slice(0, PROMO_FOLD)
  const viewingPromo = viewing ? livePromos.find((p) => p.id === viewing) : undefined

  return (
    <div>
      {/* 첫 화면의 얼굴: 둥근 로고, 큰 제목, 흘러가는 띠 */}
      <div className="mb-5 flex flex-col items-center gap-4 sm:flex-row sm:gap-8">
        <Emblem className="w-56 flex-none sm:w-64 lg:w-80" />
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <h1 className="text-[28px] leading-tight font-black tracking-tight text-white sm:text-4xl lg:text-[44px]">
            홀덤 매장 · <span className="oh-mark">오늘의 게임</span>
          </h1>
          <p className="mt-2.5 text-sm font-medium text-ink-300 sm:text-base" data-testid="lobby-summary">
            매장 {stores.length}곳 · 진행 중인 게임 {liveCount}개 · 이벤트 {livePromos.length}개
          </p>
          <LiveNote live={feed.live} error={feed.error} className="mt-3" />
        </div>
      </div>
      <Ticker className="-mx-4 mb-6 sm:mx-0" />

      <div className="mb-6 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="매장 · 게임 · 이벤트 검색"
          aria-label="매장 이름, 게임 이름, 이벤트 제목 검색"
        />
        <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="지역 또는 매장 선택" className="sm:w-48" data-testid="scope-select">
          <option value="">모든 매장</option>
          {regions.length > 0 && (
            <optgroup label="지역">
              {regions.map((r) => <option key={r.sido} value={`r:${r.sido}`}>{r.sido} ({r.count})</option>)}
            </optgroup>
          )}
          <optgroup label="매장">
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </optgroup>
        </Select>
        <div className="flex rounded-xl border-2 border-[color:var(--line-soft)] bg-ink-900 p-0.5" role="group" aria-label="게임 상태로 걸러 보기">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx('h-8 flex-1 rounded-lg px-3 text-sm font-extrabold whitespace-nowrap', filter === f.id ? 'bg-ink-100 text-ink-950' : 'text-ink-300 hover:text-white')}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {overlays.length > 0 && query.trim() === '' && (
        <section className="mb-8" aria-labelledby="lobby-overlays" data-testid="overlay-section">
          <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionTitle id="lobby-overlays" count={overlays.length}>오버레이 순위</SectionTitle>
            <p className="min-w-0 flex-1 basis-56 text-xs text-ink-300">지금 참가할 수 있는 오늘의 게임 가운데 개런티를 아직 다 채우지 못한 게임입니다. 숫자는 개런티에서 모자라는 비율이고, 모자라는 만큼 매장이 채웁니다. 레지가 마감되면 순위에서 빠집니다.</p>
          </div>
          <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(allOverlays ? overlays : overlays.slice(0, OVERLAY_FOLD)).map((o) => (
              <li key={o.clock.tournament_id} className="min-w-0"><OverlayCard clock={o.clock} prize={o.prize} rank={o.rank} /></li>
            ))}
          </ol>
          {overlays.length > OVERLAY_FOLD && (
            <div className="mt-3 text-center">
              <button type="button" className="text-sm font-semibold text-gold-300 hover:underline" aria-expanded={allOverlays} onClick={() => setAllOverlays((x) => !x)} data-testid="overlay-more">
                {allOverlays ? '접기' : `${overlays.length}개 전체 보기 ›`}
              </button>
            </div>
          )}
        </section>
      )}

      {promos.length > 0 && (
        <section className="mb-8" aria-labelledby="lobby-promos" data-testid="promo-section">
          <div className="mb-4 flex items-center justify-between gap-3">
            <SectionTitle id="lobby-promos" count={promos.length}>이벤트 · 홍보</SectionTitle>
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
        <SectionTitle id="lobby-stores" count={groups.length} className="mb-4">매장별 게임</SectionTitle>
        {stores.length === 0 ? (
          <EmptyState title="등록된 매장이 아직 없습니다" description="매장이 등록되면 이곳에 매장 정보와 게임, 이벤트가 표시됩니다." />
        ) : groups.length === 0 ? (
          <EmptyState title="조건에 맞는 매장이나 게임이 없습니다" description="검색어나 상태 선택을 바꿔 보세요." action={<Button onClick={() => { setQuery(''); setFilter('all'); setStoreId('') }}>조건 지우기</Button>} />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {groups.map(({ store, clocks, total, later }) => (
              <section key={store.id} className="flex min-w-0 flex-col overflow-hidden oh-card" data-testid="store-card">
                <div className="h-2 flex-none border-b-2 border-[color:var(--line)]" style={{ background: accentColor(store.accent) }} data-testid="store-accent" data-accent={store.accent ?? ''} aria-hidden="true" />
                <div className="flex items-center gap-2 border-b-2 border-[color:var(--line)] pr-3" data-favorite={favorites.includes(store.id) ? '1' : '0'}>
                  <Link to={`/s/${store.slug}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 hover:opacity-85" aria-label={`${store.name} 매장 정보 보기`}>
                    <StoreLogo store={store} className="size-12" />
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-base font-bold text-white">{store.name}</h3>
                      {store.address && <p className="truncate text-xs text-ink-300">{store.address}</p>}
                      {store.hours && <p className="truncate text-xs text-ink-400">{store.hours.split('\n')[0]}</p>}
                    </div>
                    <span className="oh-wobble-2 hidden flex-none border-2 border-[color:var(--line-soft)] px-2.5 py-0.5 text-xs font-bold text-ink-200 sm:block">매장 정보 ›</span>
                  </Link>
                  <FavoriteButton storeId={store.id} storeName={store.name} />
                </div>
                {clocks.length === 0 ? (
                  <p className="flex-1 px-4 py-6 text-center text-sm text-ink-400">
                    {total === 0 ? (later > 0 ? '오늘 열리는 게임이 없습니다' : '지금 열린 게임이 없습니다') : '조건에 맞는 게임이 없습니다'}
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
                {later > 0 && (
                  <Link to={`/schedule?store=${store.id}`} className="block border-t border-ink-700 px-4 py-2 text-xs font-semibold text-gold-300 hover:bg-ink-800" data-testid="store-later">
                    이후 일정의 게임 {later}개 · 일정표에서 보기 ›
                  </Link>
                )}
                <StorePromos store={store} promos={promosOf.get(store.id) ?? []} />
              </section>
            ))}
          </div>
        )}
      </section>

      {viewingPromo && (
        <PromoViewer promo={viewingPromo} store={storeById.get(viewingPromo.store_id)} onClose={() => setViewing(null)} reportable />
      )}
    </div>
  )
}
