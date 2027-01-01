// 클락 목록을 서버와 맞춰 두는 저장소.
//
//   처음: 목록을 통째로 읽는다.
//   신호(실시간): 바뀐 클락의 "상태"만 다시 읽는다. 이름·디자인 같은 표시 정보가 바뀌었으면 목록을 다시 읽는다.
//   주기적 확인: 신호를 놓쳤을 때를 대비해 작은 확인 값(pulse)만 비교한다. 다를 때만 다시 읽는다.
//   끊김: 마지막으로 받은 상태로 계속 계산해 보여 주고(시간은 화면이 계산한다), 이어지면 바로 다시 맞춘다.
//
// 남은 시간은 여기서 다루지 않는다. 상태(어느 레벨의 몇 ms 지점, 언제부터 흐르는지)만 맞춰 두면
// 화면이 서버 시각으로 계산한다 (src/engine/clock.ts).
import type { SupabaseClient } from '@supabase/supabase-js'
import { messageOf } from '../lib/api'
import { listenTopic } from '../lib/realtime-hub'
import { comparePulse, type Pulse } from './pulse'
import type { ClockData, ClockStateRow } from './types'

export interface FeedSnapshot<X> {
  status: 'loading' | 'ready' | 'error'
  clocks: ClockData[]
  extra: X | null
  /** 마지막 요청이 실패했을 때의 안내. 이미 받은 데이터가 있으면 화면은 계속 보여 준다. */
  error: string | null
  /** 실시간 채널이 이어져 있는가 */
  live: boolean
}

export interface FeedSource<X> {
  client: SupabaseClient
  loadFull(): Promise<{ clocks: ClockData[]; extra: X }>
  loadStates(ids: string[]): Promise<ClockStateRow[]>
  loadPulse(): Promise<unknown>
  pulse(clocks: ClockData[], extra: X): Pulse
  /** 들을 채널. 읽어 온 데이터에 따라 달라질 수 있다 (매장 id 등). */
  topics(clocks: ClockData[], extra: X | null): string[]
  /** 목록 화면인가: 모르는 클락의 신호가 오면 목록을 다시 읽는다 */
  open: boolean
}

const POLL_LIVE_MS = 60_000
const POLL_OFFLINE_MS = 5_000
const STATE_BATCH_MS = 40

const STATE_KEYS = [
  'version', 'status', 'seg_index', 'seg_elapsed_ms', 'anchor_ms', 'break_ms', 'break_total_ms',
  'armed_ms', 'started_ms', 'finished_ms', 'start_ms', 'auto_start',
] as const

function withState(clock: ClockData, row: ClockStateRow | ClockData): ClockData {
  const next = { ...clock } as Record<string, unknown>
  for (const key of STATE_KEYS) next[key] = row[key]
  return next as unknown as ClockData
}

export class ClockFeed<X> {
  private snap: FeedSnapshot<X> = { status: 'loading', clocks: [], extra: null, error: null, live: false }
  private listeners = new Set<() => void>()
  private channels = new Map<string, { off: () => void; joined: boolean; everJoined: boolean }>()
  private stopped = false
  private fullBusy = false
  private fullAgain = false
  private pending = new Set<string>()
  private batchTimer: ReturnType<typeof setTimeout> | undefined
  private pollTimer: ReturnType<typeof setTimeout> | undefined
  private failures = 0
  private checking = false
  private checkAgain = false
  private src: FeedSource<X>

  constructor(src: FeedSource<X>) {
    this.src = src
  }

  getSnapshot = (): FeedSnapshot<X> => this.snap

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  start(): void {
    void this.reloadFull()
    this.schedulePoll()
    document.addEventListener('visibilitychange', this.onWake)
    window.addEventListener('online', this.onWake)
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.batchTimer)
    clearTimeout(this.pollTimer)
    document.removeEventListener('visibilitychange', this.onWake)
    window.removeEventListener('online', this.onWake)
    for (const entry of this.channels.values()) entry.off()
    this.channels.clear()
    this.listeners.clear()
  }

  /** 지금 바로 목록을 다시 읽는다 (새로 고침 버튼, 저장 직후) */
  refresh = (): Promise<void> => this.reloadFull()

  /** 조작 결과로 받은 최신 클락을 바로 반영한다 (신호를 기다리지 않고 화면이 즉시 바뀐다) */
  apply(clock: ClockData): void {
    const known = this.snap.clocks.find((c) => c.id === clock.id)
    if (!known || clock.version < known.version) return
    this.set({ clocks: this.snap.clocks.map((c) => (c.id === clock.id ? { ...c, ...clock } : c)) })
  }

  private set(patch: Partial<FeedSnapshot<X>>): void {
    if (this.stopped) return
    this.snap = { ...this.snap, ...patch }
    for (const fn of this.listeners) fn()
  }

  private onWake = (): void => {
    if (!document.hidden) void this.check()
  }

  // ── 목록 전체 ──
  private async reloadFull(): Promise<void> {
    if (this.fullBusy) {
      this.fullAgain = true
      return
    }
    this.fullBusy = true
    try {
      do {
        this.fullAgain = false
        const res = await this.src.loadFull()
        if (this.stopped) return
        // 읽는 사이에 더 새 상태를 이미 받았으면 그 상태를 유지한다
        const known = new Map(this.snap.clocks.map((c) => [c.id, c]))
        const clocks = res.clocks.map((c) => {
          const old = known.get(c.id)
          return old && old.version > c.version ? withState(c, old) : c
        })
        this.failures = 0
        this.set({ status: 'ready', clocks, extra: res.extra, error: null })
        this.syncChannels()
      } while (this.fullAgain && !this.stopped)
    } catch (err) {
      this.failures += 1
      this.set({ status: this.snap.status === 'ready' ? 'ready' : 'error', error: messageOf(err) })
    } finally {
      this.fullBusy = false
    }
  }

  // ── 상태만 ──
  private queueStates(ids: string[]): void {
    for (const id of ids) this.pending.add(id)
    if (this.batchTimer !== undefined) return
    this.batchTimer = setTimeout(() => {
      this.batchTimer = undefined
      const batch = [...this.pending]
      this.pending.clear()
      void this.loadStates(batch)
    }, STATE_BATCH_MS)
  }

  private async loadStates(ids: string[]): Promise<void> {
    if (ids.length === 0 || this.stopped) return
    try {
      const rows = await this.src.loadStates(ids)
      if (this.stopped) return
      const byId = new Map(rows.map((r) => [r.id, r]))
      let needFull = false
      let changed = false
      const clocks = this.snap.clocks.map((c) => {
        if (!ids.includes(c.id)) return c
        const row = byId.get(c.id)
        if (!row) {
          needFull = true   // 더 이상 볼 수 없는 클락 (삭제·비공개 전환)
          return c
        }
        // 표시 정보가 바뀌었으면 목록을 다시 읽는다. 번호는 다시 읽은 뒤에야 바꾼다.
        if (row.meta_rev !== c.meta_rev || row.assets_rev !== c.assets_rev) needFull = true
        if (row.version <= c.version) return c
        changed = true
        return withState(c, row)
      })
      if (changed) this.set({ clocks, error: null })
      else if (this.snap.error) this.set({ error: null })
      if (needFull) await this.reloadFull()
    } catch (err) {
      this.failures += 1
      this.set({ error: messageOf(err) })
    }
  }

  // ── 신호 ──
  private onSignal = (event: string, payload: unknown): void => {
    if (this.stopped) return
    if (event === 'refresh') {
      // 목록이나 매장의 표시 정보가 바뀌었다. 목록 화면은 다시 읽고, 클락 화면은 확인 값을 비교한다.
      if (this.src.open) void this.reloadFull()
      else void this.check()
      return
    }
    if (event === 'change') {
      // 운영 화면: 토너먼트·디자인·영상·매장 정보가 바뀌었다. 확인 값을 비교해 필요한 만큼만 다시 읽는다.
      const table = (payload as { t?: unknown } | null)?.t
      if (table === 'tournaments' || table === 'designs' || table === 'videos' || table === 'stores') void this.check()
      return
    }
    if (event !== 'clock' || typeof payload !== 'object' || payload === null) return
    const sig = payload as { id?: unknown; v?: unknown; m?: unknown; op?: unknown }
    if (typeof sig.id !== 'string') return
    const known = this.snap.clocks.find((c) => c.id === sig.id)
    if (sig.op === 'delete') {
      if (known) {
        this.set({ clocks: this.snap.clocks.filter((c) => c.id !== sig.id) })
        this.syncChannels()
      }
      return
    }
    if (!known) {
      if (this.src.open) void this.reloadFull()
      return
    }
    if (Number(sig.m) !== known.meta_rev) void this.reloadFull()
    else if (Number(sig.v) > known.version) this.queueStates([known.id])
  }

  private syncChannels(): void {
    const want = new Set(this.src.topics(this.snap.clocks, this.snap.extra))
    for (const [topic, entry] of this.channels) {
      if (!want.has(topic)) {
        entry.off()
        this.channels.delete(topic)
      }
    }
    for (const topic of want) {
      if (this.channels.has(topic)) continue
      const entry = { off: () => {}, joined: false, everJoined: false }
      this.channels.set(topic, entry)
      entry.off = listenTopic(this.src.client, topic, this.onSignal, (joined) => {
        entry.joined = joined
        // 끊겼다가 다시 이어졌으면 그 사이 놓친 변경을 확인한다
        if (joined && entry.everJoined) void this.check()
        if (joined) entry.everJoined = true
        this.updateLive()
      })
    }
    this.updateLive()
  }

  private updateLive(): void {
    const entries = [...this.channels.values()]
    const live = entries.length > 0 && entries.every((e) => e.joined)
    if (live !== this.snap.live) {
      this.set({ live })
      this.schedulePoll()
    }
  }

  // ── 주기적 확인 ──
  private schedulePoll(): void {
    clearTimeout(this.pollTimer)
    if (this.stopped) return
    const wait =
      this.snap.status !== 'ready' ? Math.min(30_000, 2000 * 2 ** Math.min(this.failures, 4))
      : this.snap.live ? POLL_LIVE_MS
      : POLL_OFFLINE_MS
    this.pollTimer = setTimeout(() => {
      // 보이지 않는 탭은 쉰다. 다시 보이면 onWake 가 바로 확인한다.
      const work = document.hidden && this.snap.status === 'ready' ? Promise.resolve() : this.check()
      void work.finally(() => this.schedulePoll())
    }, wait)
  }

  /** 서버와 같은지 확인하고, 다르면 필요한 만큼만 다시 읽는다 */
  private async check(): Promise<void> {
    if (this.stopped) return
    if (this.checking) {
      this.checkAgain = true   // 확인 중에 온 변경은 끝난 뒤 한 번 더 확인한다
      return
    }
    if (this.snap.status !== 'ready' || this.snap.extra === null) return this.reloadFull()
    this.checking = true
    this.checkAgain = false
    try {
      const remote = await this.src.loadPulse()
      if (this.stopped) return
      const result = comparePulse(this.src.pulse(this.snap.clocks, this.snap.extra), remote)
      this.failures = 0
      if (result === 'full') await this.reloadFull()
      else if (result === 'states') await this.loadStates(this.snap.clocks.map((c) => c.id))
      else if (this.snap.error) this.set({ error: null })
    } catch (err) {
      this.failures += 1
      this.set({ error: messageOf(err) })
    } finally {
      this.checking = false
      if (this.checkAgain && !this.stopped) void this.check()
    }
  }
}
