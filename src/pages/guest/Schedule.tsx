// 손님 일정표: 오늘부터 7일 동안 어느 매장에서 어떤 게임이 열리는지. 시작 시각이 정해진 게임은 캘린더에 넣을 수 있다.
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { SectionTitle } from '../../components/Brand'
import { PrizeTags } from '../../components/ClockRow'
import { CalendarIcon } from '../../components/icons'
import { LiveNote, StatusBadge } from '../../components/status'
import { EmptyState, ErrorNote, Loading, Select, cx } from '../../components/ui'
import { prizeOf, useClockFeed, useServerSecond, useStatuses } from '../../data/hooks'
import { lobbySource } from '../../data/sources'
import type { ClockData, PublicStore } from '../../data/types'
import { trackView } from '../../lib/track'
import { timelineTotalMs } from '../../engine/clock'
import { WEEKDAYS, dayLabel, groupByDay, icsFor, kstDate, kstTime, kstWeekday, type ScheduleGame } from '../../engine/schedule'

interface Game extends ScheduleGame {
  clock: ClockData
  /** 이 게임의 테이블 수 */
  tables: number
}

/** 캘린더 파일을 내려받는다 (휴대폰에서는 캘린더 앱이 열린다) */
function downloadIcs(game: Game, store: PublicStore | undefined) {
  const c = game.clock
  const text = icsFor({
    uid: c.tournament_id,
    title: `${c.name} · ${c.store.name}`,
    startMs: game.start_ms!,
    durationMin: Math.round(timelineTotalMs(c.timeline) / 60_000) || undefined,
    location: [c.store.name, store?.address].filter(Boolean).join(' · '),
    description: c.description || undefined,
    url: `${window.location.origin}${window.location.pathname}#/c/${c.id}`,
  })
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${c.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'game'}.ics`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function GameItem({ game, store, now }: { game: Game; store: PublicStore | undefined; now: number }) {
  const c = game.clock
  const prize = useMemo(() => prizeOf(c), [c])
  const live = game.status !== 'scheduled'
  const upcoming = game.start_ms !== null && game.start_ms > now
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="schedule-game">
      <div className="w-16 flex-none">
        {live ? (
          <StatusBadge status={game.status} />
        ) : (
          <span className={cx('font-num text-xl font-bold tabular-nums', game.start_ms !== null ? 'text-white' : 'text-ink-400')} data-testid="schedule-time">
            {game.start_ms !== null ? kstTime(game.start_ms) : '미정'}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1 basis-52">
        <Link to={`/c/${c.id}`} className="block truncate text-sm font-bold text-white hover:underline">
          {c.name}
          {game.tables > 1 && <span className="ml-2 text-xs font-semibold text-ink-300">테이블 {game.tables}개</span>}
        </Link>
        <Link to={`/s/${c.store.slug}`} className="block truncate text-xs text-ink-300 hover:text-white">
          {c.store.name}{store?.address ? ` · ${store.address}` : ''}
        </Link>
        <PrizeTags prize={prize} className="mt-1.5" />
      </div>
      <div className="flex flex-none items-center gap-2">
        {upcoming && (
          <button
            type="button"
            className="oh-wobble-2 border-2 border-[color:var(--line-soft)] px-2.5 py-1 text-xs font-bold text-ink-100 hover:bg-ink-800"
            onClick={() => downloadIcs(game, store)}
            data-testid="schedule-ics"
            aria-label={`${c.name} 캘린더에 추가`}
          >
            <CalendarIcon /> 캘린더에 추가
          </button>
        )}
        <Link to={`/c/${c.id}`} className="text-xs font-semibold text-gold-300 hover:underline">보기 ›</Link>
      </div>
    </li>
  )
}

export default function Schedule() {
  const feed = useClockFeed('lobby', lobbySource)
  const now = useServerSecond()
  const today = kstDate(now)
  const statuses = useStatuses(feed.clocks)
  useEffect(() => trackView('schedule'), [])
  const stores = feed.extra?.stores ?? []
  const storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores])
  const [params] = useSearchParams()
  const [wanted, setStoreId] = useState(params.get('store') ?? '')
  // 주소로 받은 매장이 목록에 없으면(없어졌거나 잘못된 값) 모든 매장을 보여 준다
  const storeId = wanted !== '' && stores.length > 0 && !storeById.has(wanted) ? '' : wanted
  const [picked, setPicked] = useState<string | null>(null)

  // 게임마다 한 줄 (테이블이 여러 개면 첫 테이블을 대표로)
  const games = useMemo(() => {
    const byGame = new Map<string, Game>()
    for (const c of feed.clocks) {
      if (storeId !== '' && c.store_id !== storeId) continue
      const status = statuses.get(c.id) ?? 'scheduled'
      const known = byGame.get(c.tournament_id)
      if (known) {
        known.tables += 1
        // 테이블 가운데 하나라도 진행 중이면 진행 중인 게임이다
        if (known.status === 'scheduled' && status !== 'scheduled') Object.assign(known, { status, clock: c })
        continue
      }
      byGame.set(c.tournament_id, {
        tournament_id: c.tournament_id, clock: c, tables: 1, status,
        start_ms: c.start_ms, started_ms: c.started_ms, finished_ms: c.finished_ms, event_date: c.event_date,
      })
    }
    return [...byGame.values()]
  }, [feed.clocks, statuses, storeId])

  // 날짜가 바뀔 때만 다시 묶는다
  const grouped = useMemo(() => groupByDay(games, now), [games, today])   // eslint-disable-line react-hooks/exhaustive-deps

  if (feed.status === 'loading') return <Loading label="일정을 불러오는 중" />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  const day = grouped.week.find((d) => d.date === picked) ?? grouped.week[0]
  const total = grouped.week.reduce((n, d) => n + d.games.length, 0)

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-black tracking-tight text-white sm:text-4xl">이번 주 <span className="oh-mark">게임 일정</span></h1>
          <p className="mt-2 text-sm text-ink-300" data-testid="schedule-summary">오늘부터 7일 동안 게임 {total}개</p>
          <LiveNote live={feed.live} error={feed.error} className="mt-2" />
        </div>
        <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="매장 선택" className="sm:w-48">
          <option value="">모든 매장</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </div>

      <div className="-mx-4 mb-5 overflow-x-auto px-4" role="tablist" aria-label="날짜">
        <div className="flex min-w-max gap-2 pb-1">
          {grouped.week.map((d) => {
            const active = d.date === day.date
            const weekday = kstWeekday(d.date!)
            return (
              <button
                key={d.date}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPicked(d.date)}
                data-testid="schedule-day"
                data-date={d.date}
                className={cx(
                  'oh-wobble-2 flex w-[4.6rem] flex-none flex-col items-center border-2 px-2 py-2',
                  active ? 'border-[color:var(--line)] bg-gold-400 text-night shadow-[3px_3px_0_0_var(--line)]' : 'border-[color:var(--line-soft)] bg-ink-850 text-ink-100 hover:bg-ink-800',
                )}
              >
                <span className={cx('text-xs font-bold', !active && weekday === 0 && 'text-red-300', !active && weekday === 6 && 'text-sky-300')}>
                  {d.date === today ? '오늘' : WEEKDAYS[weekday]}
                </span>
                <span className="font-num text-xl leading-tight font-bold tabular-nums">{Number(d.date!.slice(8))}</span>
                <span className={cx('text-[11px] font-semibold', active ? 'text-night' : d.games.length > 0 ? 'text-gold-300' : 'text-ink-400')}>
                  {d.games.length > 0 ? `${d.games.length}게임` : '없음'}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <section aria-labelledby="schedule-day-title" className="mb-8">
        <SectionTitle id="schedule-day-title" count={day.games.length} className="mb-4">{dayLabel(day.date!)}</SectionTitle>
        {day.games.length === 0 ? (
          <EmptyState title="이 날은 등록된 게임이 없습니다" description="다른 날짜를 눌러 보세요. 매장이 게임을 올리면 이곳에 나옵니다." />
        ) : (
          <ul className="divide-y divide-ink-700 overflow-hidden oh-card" data-testid="schedule-list">
            {day.games.map((g) => <GameItem key={g.tournament_id} game={g} store={storeById.get(g.clock.store_id)} now={now} />)}
          </ul>
        )}
      </section>

      {grouped.later.length > 0 && (
        <section aria-labelledby="schedule-later" className="mb-8" data-testid="schedule-later">
          <SectionTitle id="schedule-later" count={grouped.later.reduce((n, d) => n + d.games.length, 0)} className="mb-4">이후 일정</SectionTitle>
          <div className="space-y-4">
            {grouped.later.map((d) => (
              <div key={d.date}>
                <h3 className="mb-2 text-sm font-bold text-ink-100">{dayLabel(d.date!)}</h3>
                <ul className="divide-y divide-ink-700 overflow-hidden oh-card">
                  {d.games.map((g) => <GameItem key={g.tournament_id} game={g} store={storeById.get(g.clock.store_id)} now={now} />)}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {grouped.undated.length > 0 && (
        <section aria-labelledby="schedule-undated" data-testid="schedule-undated">
          <SectionTitle id="schedule-undated" count={grouped.undated.length} className="mb-4">날짜 미정</SectionTitle>
          <ul className="divide-y divide-ink-700 overflow-hidden oh-card">
            {grouped.undated.map((g) => <GameItem key={g.tournament_id} game={g} store={storeById.get(g.clock.store_id)} now={now} />)}
          </ul>
        </section>
      )}
    </div>
  )
}
