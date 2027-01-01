// 좌석 배치: 참가자 이름을 넣고 자리를 뽑는다. 탈락·자리 옮기기·균형 맞추기·테이블 닫기.
// 운영자와 직원이 함께 쓴다. 바꾸는 일은 모두 서버 함수가 하고, 다른 화면(다른 직원)의 변경은 신호로 따라온다.
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, Textarea, Toggle, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import {
  SEAT_PLAYERS_MAX, SEAT_SIZE_MAX, SEAT_SIZE_MIN, SEAT_TABLES_MAX, freeSeats, imbalance, parseNames, seatLabel, tableViews,
  type SeatChart, type SeatMove, type SeatPlayer,
} from '../../data/seat-chart'
import { loadSeatChart, seatAdd, seatBalance, seatClear, seatDraw, seatPlayer, seatSetPublic, seatSetup, seatTable } from '../../data/seats'
import { staff } from '../../lib/supabase'

/** 옮겨야 할 사람 목록 (균형 맞추기·테이블 닫기 뒤). 진행자가 보고 불러 준다. */
function MovesDialog({ title, moves, onClose }: { title: string; moves: SeatMove[]; onClose(): void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<Button variant="primary" onClick={onClose} data-testid="seat-moves-close">확인</Button>}>
      <p className="mb-3 text-sm text-ink-300">아래 {moves.length}명에게 새 자리를 알려 주세요. 좌석표에는 이미 반영됐습니다.</p>
      <ol className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700" data-testid="seat-moves">
        {moves.map((m, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate font-semibold text-white">{m.name}</span>
            <span className="font-num text-ink-300">{seatLabel(m.from_table, m.from_seat)}</span>
            <span className="text-ink-400" aria-label="에서">→</span>
            <span className="font-num font-bold text-gold-300">{seatLabel(m.to_table, m.to_seat)}</span>
          </li>
        ))}
      </ol>
    </Modal>
  )
}

/** 마지막 이동 기록의 제목: 무엇을, 누가, 언제 */
function lastTitle(last: NonNullable<SeatChart['last_moves']>): string {
  const what = last.kind === 'close' ? `TABLE ${last.table} 닫기` : '균형 맞추기'
  const when = new Date(last.at_ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  return `${what} · ${when}${last.by ? ` · ${last.by}` : ''}`
}

/** 한 사람의 자리 정하기·옮기기 */
function MoveDialog({ chart, player, onClose, onDone }: { chart: SeatChart; player: SeatPlayer; onClose(): void; onDone(): void }) {
  const views = useMemo(() => tableViews(chart, chart.players), [chart])
  const open = views.filter((v) => !v.closed && (v.count < chart.size || v.no === player.table))
  const [table, setTable] = useState<number>(() => open.find((v) => v.no !== player.table)?.no ?? open[0]?.no ?? 0)
  const [seat, setSeat] = useState(0)   // 0 = 빈 자리 아무 데나
  const [run, busy] = useAction()
  const free = (views[table - 1]?.seats ?? []).flatMap((p, i) => (p === null ? [i + 1] : []))

  const save = () => run(async () => {
    await seatPlayer(player.id, 'move', table, seat || undefined)
    onDone()
  })

  return (
    <Modal
      title={`${player.name} 자리 ${player.status === 'seated' ? '옮기기' : '정하기'}`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={table === 0 || free.length === 0} onClick={() => void save()} data-testid="seat-move-save">{player.status === 'seated' ? '옮기기' : '앉히기'}</Button></>}
    >
      {open.length === 0 ? (
        <p className="text-sm text-ink-300">빈 자리가 있는 테이블이 없습니다. 테이블 수나 자리 수를 늘려 주세요.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Field label="테이블">
            <Select value={table} onChange={(e) => { setTable(Number(e.target.value)); setSeat(0) }} data-testid="seat-move-table">
              {open.map((v) => <option key={v.no} value={v.no}>TABLE {v.no} ({v.count}/{chart.size})</option>)}
            </Select>
          </Field>
          <Field label="자리">
            <Select value={seat} onChange={(e) => setSeat(Number(e.target.value))} data-testid="seat-move-seat">
              <option value={0}>빈 자리 아무 데나</option>
              {free.map((n) => <option key={n} value={n}>{n}번</option>)}
            </Select>
          </Field>
        </div>
      )}
      {player.status === 'seated' && <p className="mt-3 text-xs text-ink-400">지금 자리: {seatLabel(player.table!, player.seat!)}</p>}
    </Modal>
  )
}

function Setup({ chart, onDone }: { chart: SeatChart; onDone(): void }) {
  const [tables, setTables] = useState(String(chart.tables || ''))
  const [size, setSize] = useState(chart.size)
  const [run, busy] = useAction()
  // 다른 화면에서 바꾸면 따라간다
  useEffect(() => {
    setTables(String(chart.tables || ''))
    setSize(chart.size)
  }, [chart.tables, chart.size])
  const n = Number(tables)
  const valid = Number.isInteger(n) && n >= 1 && n <= SEAT_TABLES_MAX
  const dirty = n !== chart.tables || size !== chart.size

  const save = () => run(async () => {
    await seatSetup(chart.tournament_id, n, size)
    onDone()
  })

  return (
    <Card className="p-4" data-testid="seat-setup">
      <h2 className="mb-3 text-sm font-bold text-white">테이블</h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (valid && dirty) void save() }}>
        <Field label="테이블 수" className="w-28">
          <Input type="number" inputMode="numeric" min={1} max={SEAT_TABLES_MAX} value={tables} onChange={(e) => setTables(e.target.value)} name="seat_tables" data-testid="seat-tables-input" />
        </Field>
        <Field label="테이블당 자리" className="w-32">
          <Select value={size} onChange={(e) => setSize(Number(e.target.value))} name="seat_size" data-testid="seat-size-select">
            {Array.from({ length: SEAT_SIZE_MAX - SEAT_SIZE_MIN + 1 }, (_, i) => i + SEAT_SIZE_MIN).map((v) => <option key={v} value={v}>{v}명</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="primary" busy={busy} disabled={!valid || !dirty} className="mb-5" data-testid="seat-setup-save">적용</Button>
        {valid && <p className="mb-6 text-xs text-ink-300">모두 <b className="font-num text-ink-100">{n * size}</b>자리</p>}
      </form>
    </Card>
  )
}

function AddPlayers({ chart, onDone }: { chart: SeatChart; onDone(): void }) {
  const [text, setText] = useState('')
  const [run, busy] = useAction()
  const names = useMemo(() => parseNames(text), [text])
  const total = chart.players.length
  const over = total + names.length > SEAT_PLAYERS_MAX

  const add = () => run(async () => {
    await seatAdd(chart.tournament_id, names)
    setText('')
    onDone()
  })

  return (
    <Card className="p-4">
      <h2 className="mb-3 text-sm font-bold text-white">참가자 추가</h2>
      <Textarea
        value={text} onChange={(e) => setText(e.target.value)} rows={4} name="seat_names" data-testid="seat-names"
        placeholder={'한 줄에 한 명씩 적거나 명단을 붙여 넣으세요\n예) 홍길동\n     포커왕'}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-400">{over ? `한 게임에 ${SEAT_PLAYERS_MAX}명까지 넣을 수 있습니다 (지금 ${total}명).` : '닉네임을 권합니다. 좌석표를 공개하면 이 이름이 손님에게 보입니다.'}</p>
        <Button variant="primary" busy={busy} disabled={names.length === 0 || over} onClick={() => void add()} data-testid="seat-add">{names.length > 0 ? `${names.length}명 추가` : '추가'}</Button>
      </div>
    </Card>
  )
}

export default function Seats() {
  const { tournamentId = '' } = useParams()
  const store = useMyStore()
  const operator = useIsOperator()
  const feedback = useFeedback()
  const q = useQuery(`seats:${tournamentId}`, () => loadSeatChart(tournamentId), { client: staff(), topic: `ops:${store.id}`, tables: ['seat_players'] })
  const [run, busy] = useAction()
  const [moving, setMoving] = useState<SeatPlayer | null>(null)
  const [moves, setMoves] = useState<{ title: string; list: SeatMove[] } | null>(null)
  const [showOut, setShowOut] = useState(false)
  const chart = q.data
  const views = useMemo(() => (chart ? tableViews(chart, chart.players) : []), [chart])

  if (q.loading && chart === undefined) return <Loading />
  if (q.error && chart === undefined) return <ErrorNote message={q.error} onRetry={() => void q.reload()} />
  if (!chart) {
    return <EmptyState title="게임을 찾을 수 없습니다" description="삭제되었거나 다른 매장의 게임입니다." action={<Link to="/store/clocks"><Button>클락 실행으로</Button></Link>} />
  }

  const reload = () => void q.reload()
  const waiting = chart.players.filter((p) => p.status === 'waiting')
  const out = chart.players.filter((p) => p.status === 'out')
  const gap = imbalance(views)
  const room = freeSeats(views, chart.size)
  const publicUrl = `${window.location.origin}${window.location.pathname}#/seats/${chart.tournament_id}`

  const act = (work: () => Promise<void>) => run(async () => {
    try {
      await work()
    } finally {
      await q.reload()
    }
  })

  const draw = () => act(async () => {
    await seatDraw(chart.tournament_id, false)
  })

  const redraw = async () => {
    const sure = await feedback.confirm({
      title: '모든 자리를 다시 뽑을까요?',
      body: `탈락하지 않은 ${chart.counts.seated + chart.counts.waiting}명 모두의 자리가 바뀝니다. 게임을 시작하기 전에만 쓰세요.`,
      confirmLabel: '전체 다시 뽑기',
      danger: true,
    })
    if (sure) await act(async () => { await seatDraw(chart.tournament_id, true) })
  }

  const balance = () => act(async () => {
    const list = await seatBalance(chart.tournament_id)
    if (list.length > 0) setMoves({ title: '균형을 맞췄습니다', list })
    else feedback.info('이미 테이블 인원이 고릅니다.')
  })

  const closeTable = async (no: number, count: number) => {
    const sure = await feedback.confirm({
      title: `TABLE ${no} 을 닫을까요?`,
      body: count > 0 ? `앉아 있는 ${count}명을 다른 테이블의 빈 자리로 옮깁니다. 누가 어디로 가는지 바로 알려 드립니다.` : '이 테이블에는 더 앉히지 않습니다. 다시 열 수 있습니다.',
      confirmLabel: '테이블 닫기',
    })
    if (!sure) return
    await act(async () => {
      const list = await seatTable(chart.tournament_id, no, false)
      if (list.length > 0) setMoves({ title: `TABLE ${no} 을 닫았습니다`, list })
    })
  }

  const clear = async () => {
    const sure = await feedback.confirm({
      title: '참가자를 모두 지울까요?',
      body: `${chart.players.length}명의 이름과 자리가 모두 지워집니다. 테이블 설정은 남습니다. 되돌릴 수 없습니다.`,
      confirmLabel: '모두 지우기',
      danger: true,
    })
    if (sure) await act(async () => { await seatClear(chart.tournament_id) })
  }

  const setPublic = (on: boolean) => act(async () => {
    await seatSetPublic(chart.tournament_id, on)
  })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl)
      feedback.ok('주소를 복사했습니다.')
    } catch {
      feedback.info(publicUrl)
    }
  }

  const small = 'rounded-lg border-2 border-ink-600 px-2 py-0.5 text-xs font-semibold text-ink-200 hover:bg-ink-700 disabled:opacity-30'

  return (
    <div className="space-y-4">
      <PageHeader
        title="좌석 배치"
        description={<><span className="font-semibold text-ink-100">{chart.name}</span> · 대기 <b className="font-num" data-testid="seat-count-waiting">{chart.counts.waiting}</b> · 착석 <b className="font-num" data-testid="seat-count-seated">{chart.counts.seated}</b> · 탈락 <b className="font-num" data-testid="seat-count-out">{chart.counts.out}</b></>}
        actions={<Link to="/store/clocks"><Button>‹ 클락 실행</Button></Link>}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Setup chart={chart} onDone={reload} />
        <AddPlayers chart={chart} onDone={reload} />
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" busy={busy} disabled={waiting.length === 0 || chart.tables === 0} onClick={() => void draw()} data-testid="seat-draw">
            {waiting.length > 0 ? `기다리는 ${waiting.length}명 자리 뽑기` : '자리 뽑기'}
          </Button>
          <Button disabled={busy || gap < 2} onClick={() => void balance()} data-testid="seat-balance">균형 맞추기</Button>
          {operator && <Button disabled={busy || chart.counts.seated === 0} onClick={() => void redraw()} data-testid="seat-redraw">전체 다시 뽑기</Button>}
          {chart.last_moves && chart.last_moves.moves.length > 0 && (
            <Button variant="ghost" disabled={busy} onClick={() => setMoves({ title: lastTitle(chart.last_moves!), list: chart.last_moves!.moves })} data-testid="seat-last-moves">마지막 이동 다시 보기</Button>
          )}
          <span className="flex-1" />
          {operator && <Button variant="danger" disabled={busy || chart.players.length === 0} onClick={() => void clear()} data-testid="seat-clear">모두 지우기</Button>}
        </div>
        <p className="mt-2 text-xs text-ink-400" data-testid="seat-hint">
          {chart.tables === 0 ? '먼저 테이블 수를 정해 주세요.'
            : waiting.length > room ? `자리가 모자랍니다: 기다리는 ${waiting.length}명, 빈 자리 ${room}자리. 테이블 수나 자리 수를 늘려 주세요.`
              : gap >= 2 ? `테이블 인원 차이가 ${gap}명입니다. “균형 맞추기”를 누르면 많은 테이블에서 적은 테이블로 옮깁니다.`
                : `빈 자리 ${room}자리 · 사람이 적은 테이블부터 무작위 자리에 앉힙니다.`}
        </p>
        {operator && (
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-ink-700 pt-3">
            <div data-testid="seat-public"><Toggle checked={chart.public} disabled={busy} onChange={(v) => void setPublic(v)} label="손님에게 좌석표 공개" hint="켜면 손님 화면에서 앉은 사람의 이름과 자리를 볼 수 있습니다. 게임이 손님 목록에 올라 있는 동안만 보이고, 끝나고 6시간쯤 지나면 저절로 닫힙니다." /></div>
            {chart.public && !chart.public_now && (
              <p className="basis-full text-sm text-amber-300" data-testid="seat-public-off-now">지금은 손님에게 보이지 않습니다. 게임이 손님 목록에 없기 때문입니다 (비공개·숨긴 클락·끝난 지 오래된 게임·목록에서 내린 매장).</p>
            )}
            {chart.public && chart.public_now && (
              <span className="flex flex-wrap gap-2">
                <a href={publicUrl} target="_blank" rel="noreferrer"><Button size="sm">손님용 좌석표 열기</Button></a>
                <Button size="sm" onClick={() => void copy()}>주소 복사</Button>
              </span>
            )}
          </div>
        )}
      </Card>

      {chart.players.length === 0 && (
        <EmptyState title="참가자가 없습니다" description="위에서 이름을 넣고 테이블 수를 정한 뒤 “자리 뽑기”를 누르면 무작위로 자리가 정해집니다." />
      )}

      {waiting.length > 0 && (
        <Card className="p-4" data-testid="seat-waiting">
          <h2 className="mb-2 text-sm font-bold text-white">기다리는 사람 <span className="ml-1 font-num text-ink-300">{waiting.length}</span></h2>
          <ul className="flex flex-wrap gap-2">
            {waiting.map((p) => (
              <li key={p.id} className="flex items-center gap-1.5 rounded-xl border-2 border-ink-700 py-1 pr-1.5 pl-3 text-sm text-white" data-testid="seat-waiting-player">
                <span className="max-w-40 truncate">{p.name}</span>
                <button type="button" className={small} disabled={busy || chart.tables === 0} onClick={() => setMoving(p)}>자리 정하기</button>
                <button type="button" className={small} disabled={busy} onClick={() => void act(async () => { await seatPlayer(p.id, 'remove') })} aria-label={`${p.name} 지우기`}>지우기</button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {chart.tables > 0 && (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {views.map((v) => (
            <li key={v.no} className={cx('oh-card overflow-hidden', v.closed && 'opacity-60')} data-testid="seat-table" data-table={v.no}>
              <div className="flex items-center justify-between gap-2 border-b border-ink-700 px-3 py-2">
                <h3 className="text-sm font-extrabold text-white">TABLE {v.no} <span className="ml-1 font-num text-xs font-semibold text-ink-300" data-testid="seat-table-count">{v.count}/{chart.size}</span></h3>
                {v.closed
                  ? <span className="flex items-center gap-2"><Badge tone="red">닫음</Badge><button type="button" className={small} disabled={busy} onClick={() => void act(async () => { await seatTable(chart.tournament_id, v.no, true) })} data-testid="seat-table-open">다시 열기</button></span>
                  : <button type="button" className={small} disabled={busy} onClick={() => void closeTable(v.no, v.count)} data-testid="seat-table-close">테이블 닫기</button>}
              </div>
              {!v.closed && (
                <ol className="divide-y divide-ink-700/70">
                  {v.seats.map((p, i) => (
                    <li key={i} className="flex items-center gap-2 px-3 py-1.5 text-sm" data-testid="seat-row" data-seat={i + 1}>
                      <span className="w-5 flex-none text-right font-num text-xs text-ink-400">{i + 1}</span>
                      {p ? (
                        <>
                          <span className="min-w-0 flex-1 truncate font-semibold text-white">{p.name}</span>
                          <button type="button" className={small} disabled={busy} onClick={() => setMoving(p)} aria-label={`${p.name} 자리 옮기기`}>옮기기</button>
                          <button type="button" className={cx(small, 'border-red-400/50 text-red-300')} disabled={busy} onClick={() => void act(async () => { await seatPlayer(p.id, 'out') })} aria-label={`${p.name} 탈락`} data-testid="seat-out">탈락</button>
                        </>
                      ) : <span className="flex-1 text-xs text-ink-400">빈 자리</span>}
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}

      {out.length > 0 && (
        <Card className="p-4" data-testid="seat-out-list">
          <button type="button" className="flex w-full items-center justify-between text-left text-sm font-bold text-white" onClick={() => setShowOut((s) => !s)} aria-expanded={showOut}>
            <span>탈락 <span className="ml-1 font-num text-ink-300">{out.length}</span></span>
            <span className="text-xs font-normal text-ink-300">{showOut ? '접기' : '펼치기'}</span>
          </button>
          {showOut && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {out.map((p) => (
                <li key={p.id} className="flex items-center gap-1.5 rounded-xl border-2 border-ink-700 py-1 pr-1.5 pl-3 text-sm text-ink-200">
                  <span className="max-w-40 truncate">{p.name}</span>
                  <button type="button" className={small} disabled={busy} onClick={() => void act(async () => { await seatPlayer(p.id, 'back') })} title="앉아 있던 자리가 비어 있으면 그 자리로, 아니면 대기로 돌아갑니다" data-testid="seat-back">되돌리기</button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {moving && <MoveDialog chart={chart} player={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); reload() }} />}
      {moves && <MovesDialog title={moves.title} moves={moves.list} onClose={() => setMoves(null)} />}
    </div>
  )
}
