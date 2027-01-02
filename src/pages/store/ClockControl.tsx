// 클락 조작 화면: 미리보기 · 조작 버튼 · 레벨 목록 · 운영 기록.
import { useIsOperator } from '../../auth/AuthProvider'
import { AlertSoundButton } from '../../components/AlertSoundButton'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ClockFace } from '../../components/ClockFace'
import { useSender } from '../../components/ClockControls'
import { blindsLabel } from '../../components/ClockRow'
import { StatusBadge } from '../../components/status'
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Loading, Modal, cx, useFeedback } from '../../components/ui'
import { useClockView, usePrize, useQuery } from '../../data/hooks'
import type { ClockData } from '../../data/types'
import { formatChips, formatClock, publicStatus, type Segment } from '../../engine/clock'
import { formatPrize, placeLabel } from '../../engine/prize'
import { rpc, unwrap, userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { formatDuration } from '../../data/store-api'
import { useStoreData } from './StoreLayout'

interface EventRow {
  id: number
  kind: string
  actor_name: string
  detail: { at?: { status?: string; i?: number; el?: number; brk?: number }; to?: number; delta_ms?: number; duration_sec?: number; paused?: boolean; kind?: string } | null
  undone_at: string | null
  created_at: string
  restorable: boolean
}

const KIND: Record<string, string> = {
  create: '클락 생성', start: '시작', pause: '일시정지', resume: '재개', next: '다음 레벨', prev: '이전 레벨',
  goto: '레벨 이동', reset_level: '레벨 처음부터', adjust: '시간 조정', break_start: '브레이크 시작', break_end: '브레이크 종료',
  finish: '토너먼트 종료', reopen: '다시 열기', reset: '토너먼트 초기화', set_timeline: '스트럭쳐 변경', undo: '되돌리기',
  restore: '기록으로 복구', auto_start: '예약 자동 시작',
}

const segmentLabel = (s: Segment | undefined): string => (!s ? '' : s.k === 'L' ? `LEVEL ${s.n}` : 'BREAK')

function eventText(e: EventRow, timeline: Segment[]): string {
  const d = e.detail ?? {}
  const parts: string[] = []
  if (typeof d.to === 'number') parts.push(`→ ${segmentLabel(timeline[d.to])}`)
  if (typeof d.delta_ms === 'number') parts.push(`${d.delta_ms > 0 ? '+' : '−'}${formatClock(Math.abs(d.delta_ms))}`)
  if (typeof d.duration_sec === 'number') parts.push(formatDuration(d.duration_sec))
  if (e.kind === 'undo' && d.kind) parts.push(`“${KIND[d.kind] ?? d.kind}” 취소${d.paused ? ' · 그때 위치에서 일시정지' : ''}`)
  const at = d.at
  if (at && typeof at.i === 'number' && at.status && at.status !== 'scheduled' && timeline[at.i]) {
    const seg = timeline[at.i]
    parts.push(`(${segmentLabel(seg)} ${formatClock(Math.max(0, seg.d * 1000 - (at.el ?? 0)))} 남은 시점)`)
  }
  return parts.join(' ')
}

/** 조작 버튼 묶음 */
function ControlPad({ clock }: { clock: ClockData }) {
  const operator = useIsOperator()
  const { send } = useStoreData()
  const feedback = useFeedback()
  const v = useClockView(clock)
  const [run, busy] = useSender(send, clock)
  const [breakOpen, setBreakOpen] = useState(false)
  const [breakMin, setBreakMin] = useState('10')

  const active = v.status === 'running' || v.status === 'paused'
  const manual = clock.allow_manual
  const last = v.index >= clock.timeline.length - 1
  const empty = clock.timeline.length === 0

  // 키보드: 스페이스 = 시작/일시정지/재개, ← → = 이전/다음 레벨 (입력칸에서는 동작하지 않는다)
  const handler = useRef<(e: KeyboardEvent) => void>(() => {})
  handler.current = (e) => {
    const target = e.target as HTMLElement | null
    if (target && (target.closest('input, textarea, select, button, a, [role="dialog"]') || target.isContentEditable)) return
    if (e.ctrlKey || e.metaKey || e.altKey || busy) return
    if (e.code === 'Space') {
      e.preventDefault()
      if (v.status === 'scheduled' && !empty) void run('start')
      else if (v.status === 'running') void run('pause')
      else if (v.status === 'paused') void run('resume')
    } else if (e.key === 'ArrowRight' && active && manual && !last) void run('next')
    else if (e.key === 'ArrowLeft' && active && manual && v.index > 0) void run('prev')
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handler.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const confirmRun = async (options: { title: string; body: string; confirmLabel: string; danger?: boolean }, cmd: Parameters<typeof run>[0]) => {
    if (await feedback.confirm(options)) {
      const done = await run(cmd)
      if (done && cmd === 'undo') feedback.ok('되돌렸습니다.')
    }
  }

  const undo = async () => {
    const done = await run('undo')
    if (done) feedback.ok(done.status === 'paused' ? '되돌렸습니다. 시간이 지난 조작이라 그때 위치에서 일시정지했습니다.' : '되돌렸습니다.')
  }

  const startBreak = async () => {
    const minutes = Number(breakMin)
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) {
      feedback.error(new Error('브레이크 시간은 1~600분으로 입력해 주세요.'))
      return
    }
    setBreakOpen(false)
    await run('break_start', { duration_sec: Math.round(minutes * 60) })
  }

  const big = 'h-14 text-base font-bold'
  return (
    <Card className="p-4">
      <div className="grid grid-cols-1 gap-2">
        {v.status === 'scheduled' && (
          <Button variant="primary" className={big} disabled={busy || empty} onClick={() => void run('start')} data-testid="cmd-start">START · 시작</Button>
        )}
        {v.status === 'running' && <Button className={big} disabled={busy} onClick={() => void run('pause')} data-testid="cmd-pause">PAUSE · 일시정지</Button>}
        {v.status === 'paused' && <Button variant="primary" className={big} disabled={busy} onClick={() => void run('resume')} data-testid="cmd-resume">RESUME · 재개</Button>}
        {v.status === 'finished' && <Button className={big} disabled={busy} onClick={() => void run('reopen')}>다시 열기 (일시정지 상태로)</Button>}
      </div>
      {empty && <p className="mt-2 text-sm text-amber-300">레벨이 없는 스트럭쳐라 시작할 수 없습니다. {operator ? '토너먼트 설정에서 스트럭쳐를 선택해 주세요.' : '운영자에게 스트럭쳐를 정해 달라고 요청해 주세요.'}</p>}

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Button disabled={busy || !active || !manual || v.index <= 0} onClick={() => void run('prev')} data-testid="cmd-prev">‹ 이전 레벨</Button>
        <Button disabled={busy || !active || !manual} onClick={() => void confirmRun({ title: '이 레벨을 처음부터 다시 시작할까요?', body: '남은 시간이 이 레벨의 전체 시간으로 돌아갑니다.', confirmLabel: '처음부터' }, 'reset_level')}>레벨 처음부터</Button>
        <Button disabled={busy || !active || !manual || last} onClick={() => void run('next')} data-testid="cmd-next">다음 레벨 ›</Button>
      </div>
      {!manual && <p className="mt-2 text-xs text-ink-400">이 게임은 수동 레벨 변경이 꺼져 있습니다 ({operator ? '스트럭쳐 설정' : '운영자가 스트럭쳐 설정에서 켤 수 있습니다'}).</p>}

      <div className="mt-3">
        <p className="mb-1.5 text-xs font-medium text-ink-300">남은 시간 조정</p>
        <div className="grid grid-cols-4 gap-2">
          {[[-60_000, '−1분'], [-10_000, '−10초'], [10_000, '+10초'], [60_000, '+1분']].map(([delta, label]) => (
            <Button key={label} disabled={busy || !active} onClick={() => void run('adjust', { delta_ms: delta })}>{label}</Button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        {v.isBreak ? (
          <Button disabled={busy || !active} onClick={() => void run('break_end')} data-testid="cmd-break-end">브레이크 종료</Button>
        ) : (
          <Button disabled={busy || !active} onClick={() => setBreakOpen(true)} data-testid="cmd-break-start">브레이크 시작</Button>
        )}
        <Button disabled={busy} onClick={() => void undo()} data-testid="cmd-undo">방금 조작 되돌리기</Button>
      </div>

      <div className={cx('mt-3 grid gap-2 border-t border-ink-700 pt-3', operator && 'grid-cols-2')}>
        <Button
          variant="danger"
          disabled={busy || v.status === 'finished' || v.status === 'scheduled'}
          onClick={() => void confirmRun({ title: '토너먼트를 종료할까요?', body: '클락이 종료 상태가 됩니다. 설정과 기록은 그대로 남고, “다시 열기”로 이어갈 수 있습니다.', confirmLabel: '종료', danger: true }, 'finish')}
          data-testid="cmd-finish"
        >
          토너먼트 종료
        </Button>
        {/* 초기화는 운영자만 (직원 계정의 요청은 서버가 거절한다) */}
        {operator && <Button
          variant="danger"
          disabled={busy || v.status === 'scheduled'}
          onClick={() => void confirmRun({ title: '토너먼트를 처음으로 되돌릴까요?', body: 'LEVEL 1 의 시작 전 상태로 돌아갑니다. 잘못 눌렀다면 “방금 조작 되돌리기”로 복구할 수 있습니다.', confirmLabel: '처음으로', danger: true }, 'reset')}
          data-testid="cmd-reset"
        >
          토너먼트 초기화
        </Button>}
      </div>
      <p className="mt-3 hidden text-xs text-ink-400 lg:block">단축키: 스페이스 = 시작·일시정지·재개 / ← → = 이전·다음 레벨</p>

      {breakOpen && (
        <Modal
          title="브레이크 시작"
          onClose={() => setBreakOpen(false)}
          footer={<><Button onClick={() => setBreakOpen(false)}>취소</Button><Button variant="primary" onClick={() => void startBreak()}>브레이크 시작</Button></>}
        >
          <p className="text-sm text-ink-200">지금 레벨을 멈추고 브레이크 시간이 먼저 흐릅니다. 끝나면 멈춘 자리에서 레벨이 이어집니다.</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {['5', '10', '15', '20', '30'].map((m) => (
              <Button key={m} variant={breakMin === m ? 'primary' : 'secondary'} onClick={() => setBreakMin(m)}>{m}분</Button>
            ))}
            <label className="flex items-center gap-2 text-sm text-ink-200">
              직접
              <Input type="number" inputMode="numeric" min={1} max={600} value={breakMin} onChange={(e) => setBreakMin(e.target.value)} className="w-20" aria-label="브레이크 시간(분)" />
              분
            </label>
          </div>
        </Modal>
      )}
    </Card>
  )
}

/** 레벨 목록: 지금 위치 표시, 눌러서 이동 */
function LevelList({ clock }: { clock: ClockData }) {
  const { send } = useStoreData()
  const feedback = useFeedback()
  const v = useClockView(clock)
  const [run, busy] = useSender(send, clock)
  const active = v.status === 'running' || v.status === 'paused'
  const currentRef = useRef<HTMLLIElement>(null)
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' })
  }, [v.index])

  const jump = async (index: number, seg: Segment) => {
    const sure = await feedback.confirm({ title: `${segmentLabel(seg)} ${seg.k === 'L' ? blindsLabel(seg) : ''} (으)로 이동할까요?`, body: '그 단계의 처음부터 시작합니다.', confirmLabel: '이동' })
    if (sure) await run('goto', { index })
  }

  return (
    <ol className="max-h-[420px] divide-y divide-ink-700 overflow-y-auto">
      {clock.timeline.map((seg, i) => {
        const current = v.status !== 'scheduled' && v.status !== 'finished' && i === v.index
        return (
          <li key={i} ref={current ? currentRef : undefined} className={cx('flex items-center gap-3 px-4 py-2 text-sm', current && 'bg-gold-400/10')}>
            <span className={cx('w-16 flex-none font-num font-semibold', seg.k === 'B' ? 'text-sky-300' : current ? 'text-gold-300' : 'text-ink-200')}>
              {seg.k === 'L' ? `LV ${seg.n}` : 'BREAK'}
            </span>
            <span className="min-w-0 flex-1 truncate font-num text-ink-100">
              {seg.k === 'L' ? blindsLabel(seg) : seg.note || '휴식'}
              {seg.k === 'L' && seg.note && <span className="ml-2 text-xs text-ink-400">{seg.note}</span>}
            </span>
            <span className="flex-none font-num text-xs text-ink-300">{formatDuration(seg.d)}</span>
            {current ? <Badge tone="gold">지금</Badge> : (
              <button
                type="button"
                disabled={busy || !active || !clock.allow_manual}
                onClick={() => void jump(i, seg)}
                className="flex-none rounded-lg border-2 border-ink-600 px-2 py-1 text-xs text-ink-200 hover:bg-ink-700 disabled:opacity-30"
              >
                이동
              </button>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function EventLog({ clock }: { clock: ClockData }) {
  const operator = useIsOperator()
  const { send } = useStoreData()
  const feedback = useFeedback()
  const [run, busy] = useSender(send, clock)
  const q = useQuery(`events:${clock.id}:${clock.version}`, async () => {
    const rows = unwrap(
      await staff().from('clock_events').select('id, kind, actor_name, detail, undone_at, created_at, after').eq('clock_id', clock.id).order('id', { ascending: false }).limit(80),
    ) as (Omit<EventRow, 'restorable'> & { after: unknown })[]
    return rows.map(({ after, ...e }) => ({ ...e, restorable: after !== null }))
  })

  const restore = async (e: EventRow) => {
    const sure = await feedback.confirm({
      title: '이 시점으로 복구할까요?',
      body: `${new Date(e.created_at).toLocaleTimeString('ko-KR', { hour12: false })} “${KIND[e.kind] ?? e.kind}” 직후의 위치로 돌아가 일시정지 상태가 됩니다. 확인한 뒤 재개를 눌러 주세요.`,
      confirmLabel: '복구',
    })
    if (sure && (await run('restore', { event_id: e.id }))) feedback.ok('복구했습니다. 일시정지 상태입니다.')
  }

  if (q.loading && !q.data) return <Loading />
  if (q.error && !q.data) return <div className="p-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>
  const events = q.data ?? []
  if (events.length === 0) return <p className="px-4 py-8 text-center text-sm text-ink-400">기록이 없습니다</p>

  return (
    <ol className="max-h-[420px] divide-y divide-ink-700 overflow-y-auto" data-testid="event-log">
      {events.map((e) => (
        <li key={e.id} className={cx('flex items-center gap-3 px-4 py-2 text-sm', e.undone_at && 'opacity-50')}>
          <time className="w-[4.5rem] flex-none font-num text-xs text-ink-300" dateTime={e.created_at}>
            {new Date(e.created_at).toLocaleTimeString('ko-KR', { hour12: false })}
          </time>
          <span className="min-w-0 flex-1">
            <span className={cx('font-semibold text-white', e.undone_at && 'line-through')}>{KIND[e.kind] ?? e.kind}</span>
            <span className="ml-2 text-xs text-ink-300">{eventText(e, clock.timeline)}</span>
            {e.actor_name && <span className="ml-2 text-xs text-ink-400">{e.actor_name}</span>}
          </span>
          {operator && e.restorable && !e.undone_at && e.kind !== 'create' && (
            <button type="button" disabled={busy} onClick={() => void restore(e)} className="flex-none rounded-lg border-2 border-ink-600 px-2 py-1 text-xs text-ink-200 hover:bg-ink-700 disabled:opacity-30">
              이 시점으로
            </button>
          )}
        </li>
      ))}
    </ol>
  )
}

/** 인원·프라이즈: 엔트리·탈락·애드온을 누르는 대로 세고, 남은 인원·평균 스택·프라이즈 풀·오버레이를 보여 준다 */
function CountPad({ clock }: { clock: ClockData }) {
  const operator = useIsOperator()
  const { feed } = useStoreData()
  const feedback = useFeedback()
  const prize = usePrize(clock)
  const [busy, setBusy] = useState(false)
  const entries = clock.entries ?? 0
  const hasAddon = clock.addon_chips !== null || clock.addon_price !== null || clock.addons > 0

  const count = async (field: 'entries' | 'busts' | 'addons', delta: number) => {
    if (busy) return
    setBusy(true)
    try {
      const res = await rpc<{ ok: boolean }>(staff(), 'tournament_count', { p_tournament_id: clock.tournament_id, p_field: field, p_delta: delta })
      if (!res.ok) throw userError('더 올리거나 내릴 수 없습니다. 탈락은 엔트리보다 많을 수 없습니다.')
      await feed.refresh()
    } catch (err) {
      feedback.error(err)
    } finally {
      setBusy(false)
    }
  }

  const rows: { field: 'entries' | 'busts' | 'addons'; label: string; value: number; hint: string; canDown: boolean; canUp: boolean }[] = [
    { field: 'entries', label: '엔트리', value: entries, hint: '리엔트리도 한 번씩', canDown: entries > clock.busts, canUp: true },
    { field: 'busts', label: '탈락', value: clock.busts, hint: prize.left !== null ? `남은 인원 ${prize.left}명` : '', canDown: clock.busts > 0, canUp: clock.busts < entries },
  ]
  if (hasAddon) rows.push({ field: 'addons', label: '애드온', value: clock.addons, hint: '', canDown: clock.addons > 0, canUp: true })

  const stats: { id: string; label: string; value: string; hot?: boolean }[] = []
  if (prize.avgStack !== null) stats.push({ id: 'avg', label: '평균 스택', value: formatChips(prize.avgStack) })
  if (prize.totalChips !== null) stats.push({ id: 'chips', label: '전체 칩', value: formatChips(prize.totalChips) })
  if (prize.pool !== null) stats.push({ id: 'pool', label: prize.collected === null ? '개런티' : '프라이즈 풀', value: formatPrize(prize.pool, prize.unit) })
  if (prize.overlay > 0) stats.push({ id: 'overlay', label: '오버레이', value: `${prize.overlayPercent}% · ${formatPrize(prize.overlay, prize.unit)}`, hot: true })

  const step = 'grid size-10 flex-none place-items-center rounded-xl border-2 border-[color:var(--line-soft)] bg-ink-850 font-num text-lg font-bold text-ink-100 hover:bg-ink-700 disabled:opacity-30'
  return (
    <Card className="p-4" data-testid="count-pad">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-white">인원 · 프라이즈</h2>
        {operator && <Link to={`/store/tournaments/${clock.tournament_id}`} className="text-xs text-ink-300 underline underline-offset-2 hover:text-white">바이인·개런티 설정</Link>}
      </div>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.field} className="flex items-center gap-2" data-testid={`count-${r.field}`}>
            <span className="w-14 flex-none text-sm font-semibold text-ink-100">{r.label}</span>
            <button type="button" className={step} disabled={busy || !r.canDown} onClick={() => void count(r.field, -1)} aria-label={`${r.label} 하나 줄이기`}>−</button>
            {/* 값이 바뀌면 숫자가 한 번 톡 튄다 (눌린 것이 반영됐다는 표시) */}
            <span key={r.value} className="oh-pop w-14 flex-none text-center font-num text-2xl font-bold tabular-nums text-white" data-testid={`count-${r.field}-value`}>{r.value}</span>
            <Button variant="primary" className="h-10 flex-none px-4" disabled={busy || !r.canUp} onClick={() => void count(r.field, 1)} aria-label={`${r.label} 하나 늘리기`}>+1</Button>
            {r.hint && <span className="min-w-0 truncate text-xs text-ink-300">{r.hint}</span>}
          </li>
        ))}
      </ul>
      {stats.length > 0 && (
        <dl className="mt-3 grid grid-cols-2 gap-2 border-t-2 border-ink-700 pt-3">
          {stats.map((x) => (
            <div key={x.id} className={cx('rounded-xl border-2 px-3 py-2', x.hot ? 'border-[color:var(--line)] bg-gold-400 text-night' : 'border-ink-700')} data-testid={`stat-${x.id}`}>
              <dt className={cx('text-[11px] font-semibold', x.hot ? 'text-night' : 'text-ink-300')}>{x.label}</dt>
              <dd className={cx('truncate font-num text-lg font-bold tabular-nums', x.hot ? 'text-night' : 'text-white')}>{x.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {prize.awards.length > 0 && (
        <ol className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 border-t-2 border-ink-700 pt-3 text-sm sm:grid-cols-3" data-testid="payout-list">
          {prize.awards.map((a) => (
            <li key={a.place} className="flex items-baseline justify-between gap-2">
              <span className="font-num text-xs font-semibold text-ink-300">{placeLabel(a.place)}</span>
              <span className="min-w-0 text-right font-num font-semibold tabular-nums text-ink-100 [overflow-wrap:anywhere]">{a.text}</span>
            </li>
          ))}
        </ol>
      )}
      {operator && prize.pool === null && <p className="mt-3 text-xs text-ink-400">토너먼트 설정에서 바이인이나 개런티를 넣으면 프라이즈 풀과 오버레이가 계산됩니다.</p>}
    </Card>
  )
}

/** TV·손님 화면 링크 */
function ShareLinks({ clock }: { clock: ClockData }) {
  const operator = useIsOperator()
  const feedback = useFeedback()
  const { feed } = useStoreData()
  const base = `${window.location.origin}${window.location.pathname}#/c/${clock.id}`
  const needKey = !clock.is_public || clock.is_hidden === true
  const tvUrl = `${base}?tv=1${needKey && clock.display_key ? `&k=${clock.display_key}` : ''}`
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      feedback.ok('주소를 복사했습니다.')
    } catch {
      feedback.info(text)
    }
  }
  const rotate = async () => {
    const sure = await feedback.confirm({ title: 'TV 링크를 새로 만들까요?', body: '지금까지 쓰던 비공개 TV 링크는 더 이상 열리지 않습니다. TV 에 새 링크를 다시 띄워야 합니다.', confirmLabel: '새로 만들기', danger: true })
    if (!sure) return
    try {
      await rpc(staff(), 'rotate_display_key', { p_clock_id: clock.id })
      await feed.refresh()
      feedback.ok('새 링크를 만들었습니다.')
    } catch (err) {
      feedback.error(err)
    }
  }
  return (
    <Card className="p-4">
      <h2 className="text-sm font-bold text-white">TV·방송용 화면</h2>
      <p className="mt-1 text-xs text-ink-300">
        TV 나 대형 모니터의 브라우저에서 이 주소를 열고 전체 화면으로 두세요. 조작 버튼이 없는 깨끗한 화면입니다.
        {needKey && ' 비공개(또는 숨김) 게임이라 주소에 전용 열쇠가 들어 있습니다. 이 주소를 아는 사람만 볼 수 있습니다.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a href={tvUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="primary">TV 화면 열기</Button></a>
        <Button size="sm" onClick={() => void copy(tvUrl)}>TV 주소 복사</Button>
        {!needKey && <Button size="sm" onClick={() => void copy(base)}>손님용 주소 복사</Button>}
        {needKey && operator && <Button size="sm" variant="danger" onClick={() => void rotate()}>링크 새로 만들기</Button>}
      </div>
    </Card>
  )
}

export default function ClockControl() {
  const { clockId = '' } = useParams()
  const { feed } = useStoreData()
  const [tab, setTab] = useState<'levels' | 'log'>('levels')
  const clock = feed.clocks.find((c) => c.id === clockId)

  if (feed.status === 'loading') return <Loading />
  if (!clock) {
    return (
      <EmptyState
        title="클락을 찾을 수 없습니다"
        description="삭제되었거나 보관된 토너먼트의 클락입니다."
        action={<Link to="/store/clocks"><Button>클락 실행으로</Button></Link>}
      />
    )
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link to="/store/clocks" className="text-sm text-ink-300 hover:text-white">‹ 클락 실행</Link>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-white">
          {clock.name}
          {clock.label && <span className="ml-2 text-gold-300">{clock.label}</span>}
        </h1>
        <Link to={`/store/seats/${clock.tournament_id}`} data-testid="control-seats"><Button size="sm">좌석 배치</Button></Link>
        <Link to={`/store/tickets/${clock.tournament_id}`} data-testid="control-tickets"><Button size="sm">참가 등록</Button></Link>
        <Header clock={clock} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <div className="aspect-video overflow-hidden rounded-2xl border-2 border-ink-700" data-testid="control-preview">
            <ClockFace clock={clock} alerts />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-400">
            <AlertSoundButton className="rounded-xl border-2 border-ink-600 bg-ink-800 px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-100 hover:bg-ink-700" />
            <span className="min-w-0 flex-1 basis-56">레벨이 바뀌거나 브레이크가 시작·종료되면 화면 위에 알림 띠가 뜹니다. 소리는 기기마다 따로 켭니다 (TV 화면에서도 한 번 눌러 켜 주세요).</span>
          </div>
          <ShareLinks clock={clock} />
        </div>
        <div className="min-w-0 space-y-4">
          <ControlPad clock={clock} />
          <CountPad clock={clock} />
          <Card className="overflow-hidden">
            <div className="flex border-b border-ink-700" role="tablist">
              {([['levels', `레벨 (${clock.structure_name})`], ['log', '운영 기록']] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={cx('flex-1 truncate px-4 py-2.5 text-sm font-semibold', tab === id ? 'border-b-2 border-gold-400 text-white' : 'text-ink-300 hover:text-white')}
                >
                  {label}
                </button>
              ))}
            </div>
            {tab === 'levels' ? <LevelList clock={clock} /> : <EventLog clock={clock} />}
          </Card>
        </div>
      </div>
    </div>
  )
}

function Header({ clock }: { clock: ClockData }) {
  const v = useClockView(clock)
  const operator = useIsOperator()
  return (
    <div className="flex items-center gap-2">
      <StatusBadge status={publicStatus(v)} />
      {!clock.is_public && <Badge>비공개</Badge>}
      {clock.is_hidden && <Badge>손님 화면 숨김</Badge>}
      {operator && <Link to={`/store/tournaments/${clock.tournament_id}`} className="text-sm text-ink-300 underline underline-offset-2 hover:text-white">토너먼트 설정</Link>}
    </div>
  )
}
