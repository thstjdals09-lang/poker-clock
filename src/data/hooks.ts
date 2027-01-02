// 화면에서 쓰는 데이터 훅.
import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { deriveClock, publicStatus, type ClockState, type ClockView, type PublicStatus } from '../engine/clock'
import { derivePrize, sanitizeLabels, sanitizePayouts, type PrizeView } from '../engine/prize'
import { deriveRegistration, type RegView } from '../engine/registration'
import { messageOf } from '../lib/api'
import { listenTopic } from '../lib/realtime-hub'
import { subscribeTick, tickNow } from '../lib/server-time'
import { ClockFeed, type FeedSnapshot, type FeedSource } from './clock-feed'
import type { ClockData } from './types'

const EMPTY: FeedSnapshot<never> = { status: 'loading', clocks: [], extra: null, error: null, live: false }
const noSubscribe = () => () => {}

export interface Feed<X> extends FeedSnapshot<X> {
  refresh(): Promise<void>
  /** 조작 결과로 받은 클락을 바로 반영 */
  apply(clock: ClockData): void
}

/** 클락 목록을 서버와 맞춰 둔다. key 가 바뀌면 새로 시작한다. make 가 null 을 주면 쉰다. */
export function useClockFeed<X>(key: string, make: () => FeedSource<X> | null): Feed<X> {
  const [feed, setFeed] = useState<ClockFeed<X> | null>(null)
  const makeRef = useRef(make)
  makeRef.current = make

  useEffect(() => {
    const source = makeRef.current()
    if (!source) {
      setFeed(null)
      return
    }
    const created = new ClockFeed(source)
    created.start()
    setFeed(created)
    return () => created.stop()
  }, [key])

  const snap = useSyncExternalStore(
    feed ? feed.subscribe : noSubscribe,
    feed ? feed.getSnapshot : () => EMPTY as FeedSnapshot<X>,
  )
  const refresh = useCallback(() => (feed ? feed.refresh() : Promise.resolve()), [feed])
  const apply = useCallback((clock: ClockData) => feed?.apply(clock), [feed])
  return useMemo(() => ({ ...snap, refresh, apply }), [snap, refresh, apply])
}

/** 화면에 보이는 값이 바뀔 때만 다시 그리게 하는 열쇠 */
function viewKey(v: ClockView): string {
  return [
    v.status, v.index, Math.ceil(v.remainingMs / 1000), v.isBreak ? 1 : 0, v.waiting ? 1 : 0, v.ended ? 1 : 0,
    v.nextBreak ? Math.ceil(v.nextBreak.inMs / 1000) : -1,
    v.startsInMs === null ? -1 : Math.ceil(v.startsInMs / 1000),
  ].join('|')
}

/** 지금 시점의 클락 모습. 초가 바뀌거나 상태가 바뀔 때만 다시 계산된다. */
export function useClockView(clock: ClockState): ClockView {
  const key = useSyncExternalStore(subscribeTick, () => viewKey(deriveClock(clock, tickNow())))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => deriveClock(clock, tickNow()), [clock, key])
}

/** 레지 마감까지 남은 시간. 토너먼트에 마감 레벨을 정하지 않았거나 스트럭쳐에 그 레벨이 없으면 null */
export function useRegistration(clock: ClockData, view: ClockView): RegView | null {
  return useMemo(
    () => deriveRegistration(clock.timeline, view, { level: clock.reg_close_level ?? null, afterBreak: clock.reg_close_after_break === true }),
    [clock.timeline, clock.reg_close_level, clock.reg_close_after_break, view],
  )
}

/** 각 클락의 지금 상태. 상태가 바뀔 때만 다시 그린다 (시간이 흘러 브레이크에 들어가는 경우 포함). */
export function useStatuses(clocks: ClockData[]): Map<string, PublicStatus> {
  const key = useSyncExternalStore(subscribeTick, () => clocks.map((c) => publicStatus(deriveClock(c, tickNow()))).join(','))
  return useMemo(() => {
    const list = key.split(',') as PublicStatus[]
    return new Map(clocks.map((c, i) => [c.id, list[i]]))
  }, [clocks, key])
}

/** 레지가 마감된 클락의 id 들. 마감되는 순간에만 다시 그린다 (레지 마감 레벨을 정하지 않은 게임은 들어가지 않는다). */
export function useRegClosed(clocks: ClockData[]): Set<string> {
  const key = useSyncExternalStore(subscribeTick, () => clocks.map((c) => {
    if (c.reg_close_level == null) return '0'
    const reg = deriveRegistration(c.timeline, deriveClock(c, tickNow()), { level: c.reg_close_level, afterBreak: c.reg_close_after_break === true })
    return reg?.closed ? '1' : '0'
  }).join(''))
  return useMemo(() => new Set(clocks.filter((_, i) => key[i] === '1').map((c) => c.id)), [clocks, key])
}

/** 1분마다 바뀌는 값. 날짜가 넘어가거나 시작 시각이 가까워졌을 때 목록을 다시 고르게 하는 데 쓴다 */
export function useServerMinute(): number {
  return useSyncExternalStore(subscribeTick, () => Math.floor(tickNow() / 60000))
}

/** 1초마다 갱신되는 서버 시각 (현재 시각 표시 등) */
export function useServerSecond(): number {
  return useSyncExternalStore(subscribeTick, () => Math.floor(tickNow() / 1000)) * 1000
}

export interface Query<T> {
  data: T | undefined
  error: string | null
  loading: boolean
  reload(): Promise<void>
}

/**
 * 목록 하나를 읽어 온다. key 가 바뀌면 다시 읽는다.
 * listen 을 주면 그 채널에서 해당 신호가 올 때도 다시 읽는다 (운영 화면의 스트럭쳐·디자인 목록 등).
 */
export function useQuery<T>(
  key: string | null,
  load: () => Promise<T>,
  listen?: { client: SupabaseClient; topic: string; tables?: string[] },
): Query<T> {
  const [state, setState] = useState<{ key: string | null; data: T | undefined; error: string | null; loading: boolean }>({
    key, data: undefined, error: null, loading: key !== null,
  })
  const loadRef = useRef(load)
  loadRef.current = load
  const seq = useRef(0)

  const reload = useCallback(async () => {
    if (key === null) return
    const mine = ++seq.current
    try {
      const data = await loadRef.current()
      if (mine === seq.current) setState({ key, data, error: null, loading: false })
    } catch (err) {
      if (mine === seq.current) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: messageOf(err), loading: false }))
    }
  }, [key])

  useEffect(() => {
    if (key === null) {
      seq.current += 1
      setState({ key, data: undefined, error: null, loading: false })
      return
    }
    setState((s) => (s.key === key ? { ...s, loading: s.data === undefined } : { key, data: undefined, error: null, loading: true }))
    void reload()
  }, [key, reload])

  const topic = listen?.topic
  const client = listen?.client
  const tables = listen?.tables?.join(',')
  useEffect(() => {
    if (!client || !topic || key === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const wanted = tables ? tables.split(',') : null
    let joinedBefore = false
    const off = listenTopic(
      client,
      topic,
      (event, payload) => {
        if (event !== 'change') return
        const table = (payload as { t?: unknown } | null)?.t
        if (wanted && (typeof table !== 'string' || !wanted.includes(table))) return
        clearTimeout(timer)
        timer = setTimeout(() => void reload(), 80)   // 연달아 오는 신호는 한 번으로
      },
      (joined) => {
        // 끊겼다가 다시 이어졌으면 그 사이 바뀐 것을 읽는다 (처음 이어질 때는 이미 읽는 중이다)
        if (joined && joinedBefore) void reload()
        if (joined) joinedBefore = true
      },
    )
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [client, topic, tables, key, reload])

  return { data: state.key === key ? state.data : undefined, error: state.error, loading: state.loading, reload }
}

/** 이 클락(게임)의 남은 인원·평균 스택·프라이즈 풀·오버레이 */
export function prizeOf(clock: ClockData): PrizeView {
  return derivePrize({
    entries: clock.entries, busts: clock.busts ?? 0, addons: clock.addons ?? 0,
    starting_chips: clock.starting_chips, addon_chips: clock.addon_chips ?? null,
    buy_in: clock.buy_in ?? null, addon_price: clock.addon_price ?? null, guarantee: clock.guarantee ?? null,
    prize_unit: clock.prize_unit ?? '', payouts: sanitizePayouts(clock.payouts), prize_labels: sanitizeLabels(clock.prize_labels),
  })
}

export function usePrize(clock: ClockData): PrizeView {
  return useMemo(
    () => prizeOf(clock),
    // 숫자 몇 개만 본다 (클락 객체는 상태가 바뀔 때마다 새로 만들어진다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clock.entries, clock.busts, clock.addons, clock.starting_chips, clock.addon_chips, clock.buy_in, clock.addon_price, clock.guarantee, clock.prize_unit, JSON.stringify(clock.payouts ?? []), JSON.stringify(clock.prize_labels ?? [])],
  )
}
