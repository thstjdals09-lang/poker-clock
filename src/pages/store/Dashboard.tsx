// 매장 대시보드: 지금 진행 중인 게임과 곧 시작할 게임을 한눈에, 바로 조작.
import { Link } from 'react-router'
import { useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { ClockRow } from '../../components/ClockRow'
import { QuickControls } from '../../components/ClockControls'
import { Button, Card, EmptyState, ErrorNote, Loading, PageHeader } from '../../components/ui'
import { useQuery, useStatuses } from '../../data/hooks'
import { rpc } from '../../lib/api'
import { staff } from '../../lib/supabase'
import type { ClockData } from '../../data/types'
import { useStoreData } from './StoreLayout'

function Section({ title, clocks, empty }: { title: string; clocks: ClockData[]; empty: string }) {
  const { send } = useStoreData()
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-ink-700 px-4 py-3 text-sm font-bold text-white">
        {title} <span className="ml-1 font-num text-ink-300">{clocks.length}</span>
      </h2>
      {clocks.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-ink-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-ink-700">
          {clocks.map((c) => (
            <li key={c.id}>
              <ClockRow clock={c} to={`/store/clocks/${c.id}`} trailing={<QuickControls clock={c} send={send} />} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** 최근 7일 동안 손님이 우리 매장 화면과 게임 화면을 연 횟수 */
function UsageCard() {
  const q = useQuery('my-usage', () => rpc<{ day: string; store: number; clock: number }[]>(staff(), 'my_usage'))
  const days = q.data ?? []
  if (days.length === 0) return null
  const max = Math.max(1, ...days.map((d) => d.store + d.clock))
  const total = days.reduce((n, d) => n + d.store + d.clock, 0)
  return (
    <Card className="mt-4 p-4" data-testid="usage-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold text-white">최근 7일 손님 조회</h2>
        <p className="font-num text-sm text-ink-200"><b className="text-lg text-white" data-testid="usage-total">{total}</b> 회</p>
      </div>
      <ol className="mt-3 grid grid-cols-7 items-end gap-2" aria-label="날짜별 조회 수">
        {days.map((d) => {
          const n = d.store + d.clock
          return (
            <li key={d.day} className="flex flex-col items-center gap-1" title={`${d.day} · 매장 화면 ${d.store}회 · 게임 화면 ${d.clock}회`}>
              <span className="font-num text-xs font-semibold text-ink-100">{n}</span>
              <span className="flex h-14 w-full items-end rounded-sm bg-ink-800" aria-hidden="true">
                <span className="w-full rounded-sm bg-gold-400" style={{ height: `${Math.round((n / max) * 100)}%` }} />
              </span>
              <span className="font-num text-[11px] text-ink-300">{Number(d.day.slice(5, 7))}/{Number(d.day.slice(8))}</span>
            </li>
          )
        })}
      </ol>
      <p className="mt-2 text-xs text-ink-400">손님이 우리 매장 화면과 게임 화면을 연 횟수입니다. 누가 열었는지는 남기지 않습니다.</p>
    </Card>
  )
}

export default function Dashboard() {
  const store = useMyStore()
  const operator = useIsOperator()
  const { feed } = useStoreData()
  const statuses = useStatuses(feed.clocks)

  if (feed.status === 'loading') return <Loading />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  const live = feed.clocks.filter((c) => ['running', 'break', 'paused'].includes(statuses.get(c.id) ?? ''))
  const scheduled = feed.clocks
    .filter((c) => statuses.get(c.id) === 'scheduled')
    .sort((a, b) => (a.start_ms ?? Infinity) - (b.start_ms ?? Infinity))
  const finished = feed.clocks.filter((c) => statuses.get(c.id) === 'finished').length

  return (
    <div>
      <PageHeader
        title="대시보드"
        description={`${store.name} · 진행 중 ${live.length}개 · 예정 ${scheduled.length}개 · 종료 ${finished}개`}
        actions={
          <>
            <Link to="/store/clocks"><Button>클락 실행</Button></Link>
            {operator && <Link to="/store/tournaments/new"><Button variant="primary">새 토너먼트</Button></Link>}
          </>
        }
      />

      {feed.clocks.length === 0 && !operator ? (
        <EmptyState title="진행할 게임이 없습니다" description="운영자가 토너먼트를 만들면 이곳에 나타납니다." />
      ) : feed.clocks.length === 0 ? (
        <EmptyState
          title="첫 토너먼트를 만들어 보세요"
          description="게임 이름만 정하면 기본 스트럭쳐(레벨 20분)로 바로 시작할 수 있습니다. 스트럭쳐와 시작 시간은 나중에 바꿔도 됩니다."
          action={<Link to="/store/tournaments/new"><Button variant="primary" size="lg">새 토너먼트 만들기</Button></Link>}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="진행 중" clocks={live} empty="진행 중인 게임이 없습니다" />
          <Section title="시작 전" clocks={scheduled} empty="시작을 기다리는 게임이 없습니다" />
        </div>
      )}
      {operator && <UsageCard />}
    </div>
  )
}
