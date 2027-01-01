// 손님: 매장 한 곳. 매장 안내 정보, 지금 열린 게임, 이벤트·홍보물.
import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { ClockRow } from '../../components/ClockRow'
import { PromoPoster, PromoViewer, linkButton } from '../../components/Promo'
import { LiveNote } from '../../components/status'
import { Star } from '../../components/Brand'
import { Button, EmptyState, ErrorNote, Loading } from '../../components/ui'
import { useClockFeed } from '../../data/hooks'
import { cleanLinks, mapLinks, seoulDate, telHref } from '../../data/promos'
import { storeSource } from '../../data/sources'
import type { PublicStore } from '../../data/types'
import { serverNow } from '../../lib/server-time'
import { StoreLogo } from './Lobby'

function InfoRow({ label, children, testid }: { label: string; children: ReactNode; testid?: string }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr] gap-x-3 px-4 py-3" data-testid={testid}>
      <dt className="text-sm text-ink-300">{label}</dt>
      <dd className="min-w-0 text-sm text-ink-100">{children}</dd>
    </div>
  )
}

/** 매장 안내: 주소(지도 열기) · 전화 · 영업 시간 · 바깥 링크 */
function StoreInfo({ store }: { store: PublicStore }) {
  const maps = mapLinks(store.address)
  const tel = telHref(store.phone)
  const links = cleanLinks(store.links)
  const empty = !maps && store.phone.trim() === '' && store.hours.trim() === '' && links.length === 0
  return (
    <section aria-labelledby="store-info" data-testid="store-info">
      <h2 id="store-info" className="mb-3 flex items-center gap-2 text-base font-extrabold tracking-tight text-white sm:text-lg"><Star />매장 정보</h2>
      {empty ? (
        <p className="rounded-xl border border-dashed border-ink-600 px-4 py-6 text-center text-sm text-ink-400">매장에서 아직 안내 정보를 등록하지 않았습니다.</p>
      ) : (
        <dl className="divide-y divide-ink-700 overflow-hidden rounded-2xl border-2 border-ink-700 bg-ink-850">
          {maps && (
            <InfoRow label="주소" testid="store-address">
              <p className="break-words">{store.address}</p>
              <p className="mt-2 flex flex-wrap gap-2">
                <a href={maps.naver} target="_blank" rel="noopener noreferrer" className="rounded-lg border-2 border-ink-600 px-2.5 py-1 text-xs text-ink-100 hover:bg-ink-700">네이버 지도</a>
                <a href={maps.kakao} target="_blank" rel="noopener noreferrer" className="rounded-lg border-2 border-ink-600 px-2.5 py-1 text-xs text-ink-100 hover:bg-ink-700">카카오맵</a>
              </p>
            </InfoRow>
          )}
          {store.phone.trim() !== '' && (
            <InfoRow label="전화" testid="store-phone">
              {tel ? <a href={tel} className="font-num text-base text-gold-300 underline-offset-2 hover:underline">{store.phone}</a> : <span className="break-words">{store.phone}</span>}
            </InfoRow>
          )}
          {store.hours.trim() !== '' && (
            <InfoRow label="영업 시간" testid="store-hours"><p className="break-words whitespace-pre-line">{store.hours}</p></InfoRow>
          )}
          {links.length > 0 && (
            <InfoRow label="바로 가기" testid="store-links">
              <ul className="flex flex-wrap gap-2">
                {links.map((l) => (
                  <li key={`${l.label} ${l.url}`} className="max-w-full">
                    <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" className={`${linkButton()} h-9 max-w-full px-3`} data-testid="store-link">
                      <span className="truncate">{l.label}</span><span aria-hidden="true">↗</span>
                    </a>
                  </li>
                ))}
              </ul>
            </InfoRow>
          )}
        </dl>
      )}
    </section>
  )
}

export default function StorePage() {
  const { slug = '' } = useParams()
  const feed = useClockFeed(`store:${slug}`, () => storeSource(slug.toLowerCase()))
  const [viewing, setViewing] = useState<string | null>(null)

  if (feed.status === 'loading') return <Loading label="매장 정보를 불러오는 중" />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  const store = feed.extra?.store
  if (!store) {
    return (
      <EmptyState
        title="매장을 찾을 수 없습니다"
        description="주소가 바뀌었거나 공개되지 않은 매장입니다."
        action={<Link to="/"><Button>전체 매장으로</Button></Link>}
      />
    )
  }

  // 화면을 열어 둔 사이 기간이 끝난 것은 뺀다
  const today = seoulDate(serverNow())
  const promos = (feed.extra?.promos ?? []).filter((p) => !p.ends_on || p.ends_on >= today)
  const viewingPromo = viewing ? promos.find((p) => p.id === viewing) : undefined

  return (
    <div>
      <Link to="/" className="text-sm text-ink-300 hover:text-white">‹ 전체 매장</Link>
      <header className="mt-3 mb-6 flex flex-wrap items-start gap-4">
        <StoreLogo store={store} className="size-16 text-2xl sm:size-20" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold break-words text-white sm:text-2xl">{store.name}</h1>
          {store.description && <p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-line text-ink-200" data-testid="store-description">{store.description}</p>}
        </div>
        <LiveNote live={feed.live} error={feed.error} />
      </header>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <StoreInfo store={store} />

        <div className="min-w-0 space-y-8">
          <section aria-labelledby="store-games" data-testid="store-games">
            <h2 id="store-games" className="mb-3 flex items-center gap-2 text-base font-extrabold tracking-tight text-white sm:text-lg"><Star />
              오늘의 게임 <span className="ml-1 font-num text-sm font-normal text-ink-300">{feed.clocks.length}</span>
            </h2>
            {feed.clocks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-ink-600 px-4 py-8 text-center text-sm text-ink-400">지금 열린 게임이 없습니다. 게임이 시작되면 이곳에 표시됩니다.</p>
            ) : (
              <ul className="divide-y divide-ink-700 overflow-hidden rounded-2xl border-2 border-ink-700 bg-ink-850">
                {feed.clocks.map((c) => (
                  <li key={c.id}>
                    <Link to={`/c/${c.id}`} className="block hover:bg-ink-800" aria-label={`${c.name} ${c.label} 진행 상황 보기`}>
                      <ClockRow clock={c} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="store-promos" data-testid="promo-section">
            <h2 id="store-promos" className="mb-3 flex items-center gap-2 text-base font-extrabold tracking-tight text-white sm:text-lg"><Star />
              이벤트 · 홍보 <span className="ml-1 font-num text-sm font-normal text-ink-300">{promos.length}</span>
            </h2>
            {promos.length === 0 ? (
              <p className="rounded-xl border border-dashed border-ink-600 px-4 py-8 text-center text-sm text-ink-400">등록된 이벤트·홍보물이 없습니다.</p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {promos.map((p) => (
                  <li key={p.id}><PromoPoster promo={p} onOpen={() => setViewing(p.id)} /></li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {viewingPromo && <PromoViewer promo={viewingPromo} onClose={() => setViewing(null)} />}
    </div>
  )
}
