// 화면별 데이터 출처. 어떤 함수를 부르고 어떤 채널을 듣는지만 다르고, 맞추는 방식은 ClockFeed 가 같다.
import { rpc } from '../lib/api'
import { guest, staff } from '../lib/supabase'
import type { FeedSource } from './clock-feed'
import { pulseOf } from './pulse'
import type { ClockData, ClockStateRow, LobbyData, Promo, PublicStore } from './types'

/** 손님: 전체 매장과 지금 보여 줄 토너먼트 */
export function lobbySource(): FeedSource<LobbyData> {
  const client = guest()
  return {
    client,
    open: true,
    async loadFull() {
      const res = await rpc<{ settings: LobbyData['settings']; stores: PublicStore[]; promos?: Promo[]; clocks: ClockData[] }>(client, 'public_lobby')
      return { clocks: res.clocks, extra: { settings: res.settings ?? {}, stores: res.stores, promos: res.promos ?? [] } }
    },
    loadStates: (ids) => rpc<ClockStateRow[]>(client, 'public_clock_states', { p_ids: ids }),
    loadPulse: () => rpc(client, 'public_pulse'),
    pulse: (clocks, extra) => pulseOf(clocks, extra.stores),
    topics: () => ['lobby'],
  }
}

export interface StorePageData {
  /** null: 없는 매장이거나 공개되지 않은 매장 */
  store: PublicStore | null
  /** 매장이 정한 순서대로 */
  promos: Promo[]
}

/** 손님: 매장 한 곳 */
export function storeSource(slug: string): FeedSource<StorePageData> {
  const client = guest()
  return {
    client,
    open: true,
    async loadFull() {
      const res = await rpc<{ store: PublicStore; promos?: Promo[]; clocks: ClockData[] } | null>(client, 'public_store', { p_slug: slug })
      return res ? { clocks: res.clocks, extra: { store: res.store, promos: res.promos ?? [] } } : { clocks: [], extra: { store: null, promos: [] } }
    },
    loadStates: (ids) => rpc<ClockStateRow[]>(client, 'public_clock_states', { p_ids: ids }),
    loadPulse: () => rpc(client, 'public_pulse', { p_slug: slug }),
    pulse: (clocks, extra) => pulseOf(clocks, extra.store ? [extra.store] : []),
    topics: (_clocks, extra) => (extra?.store ? [`store:${extra.store.id}`] : []),
  }
}

export interface ClockSetData {
  /** 요청한 id 중 볼 수 없는 것 (삭제·비공개) */
  missing: string[]
}

/** 손님·TV: id 로 고른 클락들 (클락 한 개 화면·매장 TV 창). keys 는 비공개 클락용 링크 열쇠. */
export function clocksSource(ids: string[], keys: Record<string, string> = {}): FeedSource<ClockSetData> {
  const client = guest()
  const wanted = [...new Set(ids)].slice(0, 50)   // 같은 id 가 두 번 오면 서버의 확인 값과 개수가 어긋난다
  return {
    client,
    open: false,
    async loadFull() {
      if (wanted.length === 0) return { clocks: [], extra: { missing: [] } }
      const found = await rpc<ClockData[]>(client, 'public_clocks', { p_ids: wanted, p_keys: keys })
      const byId = new Map(found.map((c) => [c.id, c]))
      // 요청한 순서대로 보여 준다
      const clocks = wanted.map((id) => byId.get(id)).filter((c): c is ClockData => c !== undefined)
      return { clocks, extra: { missing: wanted.filter((id) => !byId.has(id)) } }
    },
    loadStates: (some) => rpc<ClockStateRow[]>(client, 'public_clock_states', { p_ids: some, p_keys: keys }),
    loadPulse: () => rpc(client, 'public_pulse', { p_ids: wanted, p_keys: keys }),
    pulse: (clocks) => pulseOf(clocks, null),
    // 디자인·영상·매장 정보 변경은 매장 채널의 refresh 로 온다
    topics: (clocks) => [
      ...wanted.map((id) => `clock:${id}`),
      ...new Set(clocks.map((c) => `store:${c.store_id}`)),
    ],
  }
}

export interface StaffData {
  assets_rev: number
}

/** 운영자: 자기 매장의 모든 클락 (비공개·숨김 포함) */
export function staffSource(storeId: string, includeArchived = false): FeedSource<StaffData> {
  const client = staff()
  return {
    client,
    open: true,
    async loadFull() {
      const clocks = await rpc<ClockData[]>(client, 'store_clocks', { p_include_archived: includeArchived })
      // 클락이 하나도 없을 때의 값은 확인 값(store_pulse)에서 얻는다
      const assets = clocks.length > 0 ? clocks[0].assets_rev : Number((await rpc<number[]>(client, 'store_pulse', { p_include_archived: includeArchived }))[5])
      return { clocks, extra: { assets_rev: assets } }
    },
    // 운영 화면은 표시 정보까지 함께 읽는다 (수가 적고, 비공개 클락은 공개 함수로 읽을 수 없다)
    async loadStates(ids) {
      const all = await rpc<ClockData[]>(client, 'store_clocks', { p_include_archived: includeArchived })
      return all.filter((c) => ids.includes(c.id))
    },
    loadPulse: () => rpc(client, 'store_pulse', { p_include_archived: includeArchived }),
    pulse: (clocks, extra) => pulseOf(clocks, [{ assets_rev: clocks.length > 0 ? clocks[0].assets_rev : extra.assets_rev }]),
    topics: () => [`ops:${storeId}`],
  }
}
