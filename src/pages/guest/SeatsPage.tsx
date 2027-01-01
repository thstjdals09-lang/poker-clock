// 손님용 좌석표: 매장이 공개를 켠 게임만 보인다. 앉은 사람의 이름과 자리만 내려오고, 대기·탈락 명단은 오지 않는다.
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Button, Card, EmptyState, ErrorNote, Input, Loading, cx } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { matchesName, seatLabel, tableViews } from '../../data/seat-chart'
import { loadPublicSeats } from '../../data/seats'

/** 좌석은 게임 중에 바뀐다(자리 이동·테이블 합치기). 화면이 보이는 동안만 다시 읽는다. */
const REFRESH_MS = 15_000

export default function SeatsPage() {
  const { tournamentId = '' } = useParams()
  const q = useQuery(`public-seats:${tournamentId}`, () => loadPublicSeats(tournamentId))
  const [query, setQuery] = useState('')
  const { reload } = q

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    const timer = window.setInterval(tick, REFRESH_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [reload])

  const chart = q.data
  // 사람이 앉아 있는 테이블만 보인다 (비어 있거나 닫은 테이블은 손님에게 쓸모가 없다)
  const views = useMemo(() => (chart ? tableViews({ ...chart, closed: [] }, chart.players).filter((v) => v.count > 0) : []), [chart])
  const found = useMemo(() => (chart ? chart.players.filter((p) => matchesName(p.name, query)) : []), [chart, query])

  if (q.loading && chart === undefined) return <Loading />
  if (q.error && chart === undefined) return <ErrorNote message={q.error} onRetry={() => void reload()} />
  if (!chart) {
    return (
      <EmptyState
        title="좌석표가 공개되지 않았습니다"
        description="매장이 좌석표를 공개하지 않았거나 끝난 게임입니다. 매장에 확인해 주세요."
        action={<Link to="/"><Button variant="primary">첫 화면으로</Button></Link>}
      />
    )
  }

  const searching = query.trim() !== ''
  return (
    <div className="mx-auto max-w-4xl" data-testid="guest-seats">
      <Link to={`/s/${chart.store.slug}`} className="text-sm font-semibold text-ink-300 hover:text-white">‹ {chart.store.name}</Link>
      <h1 className="mt-1 text-[26px] leading-tight font-black tracking-tight text-white [overflow-wrap:anywhere] sm:text-4xl">{chart.name} <span className="oh-mark">좌석표</span></h1>
      <p className="mt-1 text-sm text-ink-300">
        앉은 인원 <span className="font-num font-semibold text-white">{chart.counts.seated}</span>명 · 테이블 <span className="font-num font-semibold text-white">{views.length}</span>개
      </p>
      {q.error && (
        // 새로 읽지 못하면 옛 자리를 자기 자리로 믿지 않게 알린다
        <p className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border-2 border-amber-400/60 px-3 py-2 text-sm text-amber-200" role="status" data-testid="guest-seat-stale">
          <span className="min-w-0 flex-1">새로 읽지 못했습니다. 아래 좌석표가 최신이 아닐 수 있습니다.</span>
          <Button size="sm" onClick={() => void reload()}>다시 읽기</Button>
        </p>
      )}

      <Card className="mt-4 p-4">
        <label className="block text-sm font-semibold text-white" htmlFor="seat-search">내 자리 찾기</label>
        <Input id="seat-search" className="mt-1.5" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="이름 또는 닉네임" maxLength={30} autoComplete="off" spellCheck={false} data-testid="guest-seat-search" />
        {searching && (
          <div className="mt-3" aria-live="polite" data-testid="guest-seat-found">
            {found.length === 0 ? (
              <p className="text-sm text-ink-300">이 이름으로 앉은 사람이 없습니다. 아직 자리를 뽑지 않았을 수 있으니 매장에 확인해 주세요.</p>
            ) : (
              <ul className="space-y-1.5">
                {found.slice(0, 10).map((p) => (
                  <li key={`${p.table}-${p.seat}`} className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl border-2 border-[color:var(--line)] bg-gold-400 px-3 py-2 text-night">
                    <span className="min-w-0 font-bold [overflow-wrap:anywhere]">{p.name}</span>
                    <span className="font-num text-lg font-black">{seatLabel(p.table, p.seat)}</span>
                  </li>
                ))}
                {found.length > 10 && <li className="text-xs text-ink-400">{found.length - 10}명 더 있습니다. 이름을 더 적어 주세요.</li>}
              </ul>
            )}
          </div>
        )}
      </Card>

      {chart.counts.seated === 0 ? (
        <p className="mt-6 rounded-xl border-2 border-dashed border-ink-600 px-4 py-8 text-center text-sm text-ink-300">아직 자리를 뽑지 않았습니다. 잠시 뒤 다시 확인해 주세요.</p>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {views.map((v) => (
            <Card key={v.no} className="overflow-hidden" data-testid="guest-seat-table" data-table={v.no}>
              <div className="flex items-center justify-between border-b-2 border-ink-700 px-3 py-2">
                <h2 className="font-num text-sm font-black text-white">TABLE {v.no}</h2>
                <span className="font-num text-xs text-ink-300">{v.count}명</span>
              </div>
              <ol className="divide-y divide-ink-700">
                {v.seats.map((p, i) => {
                  const hit = p !== null && searching && matchesName(p.name, query)
                  return (
                    <li key={i} className={cx('flex items-center gap-3 px-3 py-1.5 text-sm', hit && 'bg-gold-400/15')} data-testid="guest-seat-row">
                      <span className="w-6 flex-none text-right font-num text-xs text-ink-400">{i + 1}</span>
                      <span className={cx('min-w-0 flex-1 truncate', p ? (hit ? 'font-bold text-gold-300' : 'text-ink-100') : 'text-ink-400')}>{p ? p.name : '빈 자리'}</span>
                    </li>
                  )
                })}
              </ol>
            </Card>
          ))}
        </div>
      )}

      <p className="mt-5 text-xs leading-relaxed text-ink-400">이름은 매장이 적은 그대로 보입니다. 자리는 게임 중에 바뀔 수 있고, 이 화면은 15초마다 새로 읽습니다. 실제 자리는 매장의 안내를 따라 주세요.</p>
    </div>
  )
}
