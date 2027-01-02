// 토너먼트 관리: 목록 · 복제 · 보관 · 삭제.
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { StatusBadge } from '../../components/status'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery, useStatuses } from '../../data/hooks'
import { combineDateTime, loadTournaments, splitDateTime, type TournamentRow } from '../../data/store-api'
import type { PublicStatus } from '../../engine/clock'
import { rpc, unwrap, userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'

type Tab = 'open' | 'archived'

function when(t: TournamentRow): string {
  if (t.start_at) {
    const d = new Date(t.start_at)
    return `${d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' })} ${d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}${t.auto_start ? ' · 자동 시작' : ''}`
  }
  if (t.event_date) return new Date(`${t.event_date}T00:00:00`).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' })
  return '날짜 미정'
}

/** 토너먼트 복제: 이름과 날짜만 바꿔 새 게임을 만든다 */
export function DuplicateDialog({ source, onClose }: { source: TournamentRow; onClose(): void }) {
  const navigate = useNavigate()
  const feedback = useFeedback()
  const [name, setName] = useState(`${source.name} (복사)`)
  const [date, setDate] = useState('')
  const [time, setTime] = useState(splitDateTime(source.start_at).time)
  const [run, busy] = useAction()

  const submit = () => run(async () => {
    if (name.trim() === '') throw userError('게임 이름을 입력해 주세요.')
    const res = await rpc<{ tournament_id: string }>(staff(), 'duplicate_tournament', {
      p_id: source.id, p_name: name.trim(), p_event_date: date || null, p_start_at: combineDateTime(date, time),
    })
    feedback.ok('복제했습니다. 스트럭쳐·디자인·클락 구성을 그대로 가져왔습니다.')
    navigate(`/store/tournaments/${res.tournament_id}`)
  })

  return (
    <Modal
      title="토너먼트 복제"
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} onClick={() => void submit()}>복제</Button></>}
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-300">설정·스트럭쳐·클락 구성을 그대로 가져오고, 진행 상태는 시작 전으로 만듭니다.</p>
        <Field label="새 게임 이름"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="날짜"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="시작 시간" hint={date === '' ? '날짜를 정하면 쓸 수 있습니다' : undefined}><Input type="time" value={time} disabled={date === ''} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  )
}

export default function Tournaments() {
  const store = useMyStore()
  const { feed } = useStoreData()
  const feedback = useFeedback()
  const q = useQuery('tournaments', loadTournaments, { client: staff(), topic: `ops:${store.id}`, tables: ['tournaments'] })
  const statuses = useStatuses(feed.clocks)
  const [tab, setTab] = useState<Tab>('open')
  const [copying, setCopying] = useState<TournamentRow | null>(null)
  const [run, busy] = useAction()

  const rows = useMemo(() => (q.data ?? []).filter((t) => (tab === 'archived') === (t.archived_at !== null)), [q.data, tab])
  const archivedCount = (q.data ?? []).filter((t) => t.archived_at !== null).length

  const statusOf = (t: TournamentRow): PublicStatus => {
    const list = feed.clocks.filter((c) => c.tournament_id === t.id).map((c) => statuses.get(c.id))
    if (list.some((s) => s === 'running' || s === 'break')) return list.includes('break') && !list.includes('running') ? 'break' : 'running'
    if (list.includes('paused')) return 'paused'
    if (list.length > 0 && list.every((s) => s === 'finished')) return 'finished'
    return 'scheduled'
  }

  const archive = (t: TournamentRow, on: boolean) => run(async () => {
    if (on) {
      const sure = await feedback.confirm({
        title: `“${t.name}” 을(를) 보관할까요?`,
        body: '손님 화면과 클락 실행 목록에서 사라집니다. 설정과 기록은 그대로 남고, 보관함에서 다시 꺼낼 수 있습니다.',
        confirmLabel: '보관',
      })
      if (!sure) return
    }
    unwrap(await staff().from('tournaments').update({ archived_at: on ? new Date().toISOString() : null }).eq('id', t.id).select('id'))
    feedback.ok(on ? '보관했습니다.' : '보관함에서 꺼냈습니다.')
    await Promise.all([q.reload(), feed.refresh()])
  })

  const remove = (t: TournamentRow) => run(async () => {
    const sure = await feedback.confirm({
      title: `“${t.name}” 을(를) 삭제할까요?`,
      body: '이 게임의 클락과 운영 기록이 모두 지워지며 되돌릴 수 없습니다. 기록을 남기려면 삭제 대신 보관해 주세요. 티켓 참가나 상금 기록이 있는 게임은 지울 수 없습니다.',
      confirmLabel: '삭제',
      danger: true,
    })
    if (!sure) return
    unwrap(await staff().from('tournaments').delete().eq('id', t.id).select('id'))
    feedback.ok('삭제했습니다.')
    await Promise.all([q.reload(), feed.refresh()])
  })

  return (
    <div>
      <PageHeader
        title="토너먼트 관리"
        description="게임을 만들고 설정합니다. 종료한 게임도 설정과 기록이 남습니다."
        actions={<Link to="/store/tournaments/new"><Button variant="primary">새 토너먼트</Button></Link>}
      />

      <div className="mb-4 flex gap-1 rounded-xl border-2 border-ink-600 bg-ink-900 p-0.5 sm:w-fit" role="tablist">
        {([['open', '운영 목록'], ['archived', `보관함 (${archivedCount})`]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={cx('h-9 flex-1 rounded-md px-4 text-sm font-medium whitespace-nowrap', tab === id ? 'bg-ink-600 text-white' : 'text-ink-300 hover:text-white')}>
            {label}
          </button>
        ))}
      </div>

      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : rows.length === 0 ? (
        tab === 'open' ? (
          <EmptyState
            title="토너먼트가 없습니다"
            description="게임 이름만 정하면 기본 스트럭쳐로 바로 시작할 수 있습니다."
            action={<Link to="/store/tournaments/new"><Button variant="primary">새 토너먼트 만들기</Button></Link>}
          />
        ) : <EmptyState title="보관한 토너먼트가 없습니다" />
      ) : (
        <ul className="space-y-2">
          {rows.map((t) => {
            const clocks = feed.clocks.filter((c) => c.tournament_id === t.id)
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-3 oh-card px-4 py-3" data-testid="tournament-row">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/store/tournaments/${t.id}`} className="truncate text-base font-bold text-white hover:text-gold-300">{t.name}</Link>
                    {tab === 'open' && <StatusBadge status={statusOf(t)} />}
                    {!t.is_public && <Badge>비공개</Badge>}
                    {t.repeat_days?.length > 0 && <Badge tone="violet">매주 {t.repeat_days.map((d) => '일월화수목금토'[d]).join('·')}</Badge>}
                    {t.repeat_source_id && <Badge tone="violet">반복</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-300">
                    {when(t)}
                    {clocks.length > 1 && ` · 클락 ${clocks.length}개`}
                    {clocks[0] && ` · ${clocks[0].structure_name}`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {tab === 'open' && clocks[0] && <Link to={`/store/clocks/${clocks[0].id}`}><Button size="sm" variant="primary">클락 실행</Button></Link>}
                  <Link to={`/store/tournaments/${t.id}`}><Button size="sm">설정</Button></Link>
                  <Button size="sm" onClick={() => setCopying(t)}>복제</Button>
                  <Button size="sm" disabled={busy} onClick={() => void archive(t, tab === 'open')}>{tab === 'open' ? '보관' : '꺼내기'}</Button>
                  {tab === 'archived' && <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(t)}>삭제</Button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {copying && <DuplicateDialog source={copying} onClose={() => setCopying(null)} />}
    </div>
  )
}
