// 손님: 매장 한 곳의 토너먼트 현황.
import { Link, useParams } from 'react-router'
import { ClockRow } from '../../components/ClockRow'
import { LiveNote } from '../../components/status'
import { Button, EmptyState, ErrorNote, Loading } from '../../components/ui'
import { useClockFeed } from '../../data/hooks'
import { storeSource } from '../../data/sources'
import { StoreLogo } from './Lobby'

export default function StorePage() {
  const { slug = '' } = useParams()
  const feed = useClockFeed(`store:${slug}`, () => storeSource(slug.toLowerCase()))

  if (feed.status === 'loading') return <Loading label="매장 현황을 불러오는 중" />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  const store = feed.extra?.store
  if (!store) {
    return (
      <EmptyState
        title="매장을 찾을 수 없습니다"
        description="주소가 바뀌었거나 공개되지 않은 매장입니다."
        action={<Link to="/"><Button>전체 현황으로</Button></Link>}
      />
    )
  }

  return (
    <div>
      <Link to="/" className="text-sm text-ink-300 hover:text-white">‹ 전체 현황</Link>
      <header className="mt-3 mb-5 flex flex-wrap items-center gap-4">
        <StoreLogo store={store} className="size-16 text-2xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-white sm:text-2xl">{store.name}</h1>
          {store.address && <p className="mt-0.5 text-sm text-ink-300">{store.address}</p>}
          {store.description && <p className="mt-1 text-sm whitespace-pre-line text-ink-200">{store.description}</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          <LiveNote live={feed.live} error={feed.error} />
          {feed.clocks.length > 1 && (
            <Link to={`/multi?ids=${feed.clocks.slice(0, 12).map((c) => c.id).join(',')}`}>
              <Button size="sm">이 매장 게임 한 화면에 보기</Button>
            </Link>
          )}
        </div>
      </header>

      {feed.clocks.length === 0 ? (
        <EmptyState title="지금 진행 중인 게임이 없습니다" description="게임이 시작되면 이곳에 표시됩니다." />
      ) : (
        <ul className="divide-y divide-ink-700 overflow-hidden rounded-xl border border-ink-700 bg-ink-850">
          {feed.clocks.map((c) => (
            <li key={c.id}>
              <Link to={`/c/${c.id}`} className="block hover:bg-ink-800" aria-label={`${c.name} ${c.label} 클락 크게 보기`}>
                <ClockRow clock={c} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
