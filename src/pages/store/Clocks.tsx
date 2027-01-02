// 클락 실행: 우리 매장의 모든 클락을 토너먼트별로 모아 보고 바로 조작한다.
import { useMemo } from 'react'
import { Link } from 'react-router'
import { useIsOperator } from '../../auth/AuthProvider'
import { ClockRow } from '../../components/ClockRow'
import { QuickControls } from '../../components/ClockControls'
import { Badge, Button, Card, EmptyState, ErrorNote, Loading, PageHeader } from '../../components/ui'
import type { ClockData } from '../../data/types'
import { ClockGroups } from './ClockGroups'
import { useStoreData } from './StoreLayout'

export default function Clocks() {
  const { feed, send } = useStoreData()
  const operator = useIsOperator()

  const groups = useMemo(() => {
    const map = new Map<string, ClockData[]>()
    for (const c of feed.clocks) {
      const list = map.get(c.tournament_id) ?? []
      list.push(c)
      map.set(c.tournament_id, list)
    }
    return [...map.values()]
  }, [feed.clocks])

  if (feed.status === 'loading') return <Loading />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  return (
    <div>
      <PageHeader
        title="클락 실행"
        description="게임을 누르면 조작 화면이 열립니다. 자주 쓰는 조작은 목록에서 바로 할 수 있습니다."
        actions={<><Link to="/store/multi"><Button>멀티 클락</Button></Link>{operator && <Link to="/store/tournaments/new"><Button variant="primary">새 토너먼트</Button></Link>}</>}
      />
      {groups.length === 0 ? (
        <EmptyState
          title="실행할 클락이 없습니다"
          description={operator ? '토너먼트를 만들면 클락이 함께 만들어집니다.' : '운영자가 토너먼트를 만들면 이곳에 나타납니다.'}
          action={operator ? <Link to="/store/tournaments/new"><Button variant="primary">새 토너먼트 만들기</Button></Link> : undefined}
        />
      ) : (
        <div className="space-y-4">
          <ClockGroups />
          {groups.map((clocks) => {
            const first = clocks[0]
            return (
              <Card key={first.tournament_id} className="overflow-hidden" >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <h2 className="truncate text-sm font-bold text-white">{first.name}</h2>
                    {!first.is_public && <Badge>비공개</Badge>}
                    <span className="text-xs text-ink-400">{first.structure_name}</span>
                  </div>
                  <div className="flex flex-none items-center gap-3">
                    <Link to={`/store/seats/${first.tournament_id}`} className="text-xs text-ink-300 underline underline-offset-2 hover:text-white" data-testid="seat-link">좌석 배치</Link>
                    <Link to={`/store/tickets/${first.tournament_id}`} className="text-xs text-ink-300 underline underline-offset-2 hover:text-white" data-testid="ticket-link">참가 등록{(first.ticket_cost ?? 0) > 0 && ` (티켓 ${first.ticket_cost}장)`}</Link>
                    {operator && <Link to={`/store/tournaments/${first.tournament_id}`} className="text-xs text-ink-300 underline underline-offset-2 hover:text-white">토너먼트 설정</Link>}
                  </div>
                </div>
                <ul className="divide-y divide-ink-700">
                  {clocks.map((c) => (
                    <li key={c.id} data-testid="store-clock">
                      <ClockRow clock={c} to={`/store/clocks/${c.id}`} trailing={<QuickControls clock={c} send={send} />} />
                    </li>
                  ))}
                </ul>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
