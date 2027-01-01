// 매장 대시보드: 지금 진행 중인 게임과 곧 시작할 게임을 한눈에, 바로 조작.
import { Link } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { ClockRow } from '../../components/ClockRow'
import { QuickControls } from '../../components/ClockControls'
import { Button, Card, EmptyState, ErrorNote, Loading, PageHeader } from '../../components/ui'
import { useStatuses } from '../../data/hooks'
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

export default function Dashboard() {
  const store = useMyStore()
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
            <Link to="/store/tournaments/new"><Button variant="primary">새 토너먼트</Button></Link>
          </>
        }
      />

      {feed.clocks.length === 0 ? (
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
    </div>
  )
}
