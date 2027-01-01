// npm run test:load [-- --viewers 200 --stores 5 --seconds 20]
// 동시 접속 시험. 손님 화면 여러 개가 실시간 채널에 붙어 있는 동안 여러 매장이 클락을 조작한다.
//   1) 모든 화면이 신호를 빠짐없이 받는가  2) 신호 뒤에 다시 읽은 상태가 조작 결과와 같은가
//   3) 모든 매장의 클락이 한꺼번에 바뀌어 화면 전부가 동시에 다시 읽어도 버티는가
// 로컬 시험 서버(Postgres + PostgREST + 실시간 대역)에서 돈다. DB 함수와 화면 쪽 방식의 부하는 실제와 같지만,
// Supabase 실시간 서버 자체의 한도(무료 요금제 동시 접속 200)는 실제 프로젝트에서만 확인할 수 있다.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { loginEmail } from '../../supabase/functions/_shared/login-id.ts'
import { createSuperAdmin, startStack } from '../local-stack/stack.ts'

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`)
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}
const VIEWERS = arg('viewers', 200)
const STORES = arg('stores', 5)
const SECONDS = arg('seconds', 20)
const GAMES = 3
/** 신호가 이 시간 안에 모든 화면에 닿아야 한다 */
const LIMIT_MS = 3000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] : 0)
const summary = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b)
  return { n: s.length, p50: pct(s, 50), p95: pct(s, 95), max: s.at(-1) ?? 0 }
}
const line = (label: string, v: { n: number; p50: number; p95: number; max: number }) =>
  `  ${label.padEnd(26)} ${String(v.n).padStart(6)}건   중간 ${String(Math.round(v.p50)).padStart(5)}ms   95% ${String(Math.round(v.p95)).padStart(5)}ms   최대 ${String(Math.round(v.max)).padStart(5)}ms`

const stack = await startStack()
const clients: SupabaseClient[] = []
const problems: string[] = []
let failed = false

try {
  const client = () => {
    const c = createClient(stack.url, stack.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      realtime: { heartbeatIntervalMs: 15000 },
    })
    clients.push(c)
    return c
  }
  const login = async (id: string, password: string) => {
    const c = client()
    const { error } = await c.auth.signInWithPassword({ email: loginEmail(id), password })
    if (error) throw error
    return c
  }
  const call = async <T = any>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const { data, error } = await c.rpc(fn, args)
    if (error) throw new Error(`${fn}: ${error.message}`)
    return data as T
  }

  // ── 준비: 매장 STORES 곳 × 게임 GAMES 개, 모두 진행 중 ──
  await createSuperAdmin(stack.dbUrl, 'admin', 'admin-pass-1234')
  const admin = await login('admin', 'admin-pass-1234')
  interface Clock { id: string; store: SupabaseClient; version: number; running: boolean }
  const clocks: Clock[] = []
  for (let s = 0; s < STORES; s++) {
    const made = await admin.functions.invoke('admin-users', {
      body: { action: 'create_store', name: `부하 시험 ${s + 1}호점`, slug: `load-${s + 1}`, login_id: `load${s + 1}`, password: `load-pass-${s + 1}000` },
    })
    if (made.error || !made.data?.ok) throw new Error(`매장을 만들지 못했습니다: ${made.error?.message ?? JSON.stringify(made.data)}`)
    const store = await login(`load${s + 1}`, `load-pass-${s + 1}000`)
    for (let g = 0; g < GAMES; g++) {
      const t = await call(store, 'create_tournament', { p: { name: `GAME ${g + 1}` } })
      const res = await call(store, 'clock_command', { p_clock_id: t.clock_id, p_cmd: 'start' })
      if (!res.ok) throw new Error(`시작 실패: ${JSON.stringify(res)}`)
      clocks.push({ id: t.clock_id, store, version: res.clock.version, running: true })
    }
  }

  // ── 손님 화면 VIEWERS 개: 전체 목록 채널 + 클락 하나의 채널을 듣고, 신호가 오면 상태를 다시 읽는다 ──
  /** `${clockId}:${version}` → 화면마다 그 버전을 확인한 시각 */
  const seen = new Map<string, number[]>()
  const fetchMs: number[] = []
  const joinMs: number[] = []
  let lobbySignals = 0
  let fetchErrors = 0
  const watchers = new Map<string, number>()

  const openViewer = async (i: number) => {
    const c = client()
    const clock = clocks[i % clocks.length]
    watchers.set(clock.id, (watchers.get(clock.id) ?? 0) + 1)
    const t0 = Date.now()
    const join = (topic: string, onSignal: (payload: any) => void) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`구독 시간 초과: ${topic}`)), 20000)
        c.channel(topic, { config: { private: true } })
          .on('broadcast', { event: '*' }, (msg: { payload?: any }) => onSignal(msg.payload))
          .subscribe((status) => {
            if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve() }
            else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(timer); reject(new Error(`구독 실패(${status}): ${topic}`)) }
          })
      })
    await join('lobby', () => { lobbySignals++ })
    await join(`clock:${clock.id}`, (payload) => {
      const started = Date.now()
      void call<any[]>(c, 'public_clock_states', { p_ids: [clock.id] }).then(
        (rows) => {
          const now = Date.now()
          fetchMs.push(now - started)
          const v = rows?.[0]?.version
          // 신호가 알린 버전 이상을 읽었으면 그 신호는 화면에 반영된 것이다
          if (typeof payload?.v === 'number' && typeof v === 'number' && v >= payload.v) {
            const key = `${clock.id}:${payload.v}`
            const list = seen.get(key) ?? []
            list.push(now)
            seen.set(key, list)
          }
        },
        () => { fetchErrors++ },
      )
    })
    joinMs.push(Date.now() - t0)
  }

  const joinStarted = Date.now()
  for (let i = 0; i < VIEWERS; i += 25) {
    await Promise.all(Array.from({ length: Math.min(25, VIEWERS - i) }, (_, k) => openViewer(i + k)))
  }
  const joinTotal = Date.now() - joinStarted

  // ── 첫 화면: 모두가 동시에 전체 목록을 읽는다 ──
  const lobbyMs: number[] = []
  const guests = clients.slice(-VIEWERS)
  await Promise.all(guests.map(async (c) => {
    const t0 = Date.now()
    const lobby = await call(c, 'public_lobby')
    lobbyMs.push(Date.now() - t0)
    if (lobby.clocks.length !== clocks.length) problems.push(`전체 목록의 클락 수가 다릅니다: ${lobby.clocks.length} / ${clocks.length}`)
  }))

  // ── 조작: 매장들이 번갈아 일시정지·재개 ──
  /** `${clockId}:${version}` → 조작을 보낸 시각 */
  const sent = new Map<string, number>()
  const commandMs: number[] = []
  const command = async (clock: Clock) => {
    const t0 = Date.now()
    const res = await call(clock.store, 'clock_command', { p_clock_id: clock.id, p_cmd: clock.running ? 'pause' : 'resume', p_expected_version: clock.version })
    commandMs.push(Date.now() - t0)
    if (!res.ok) { problems.push(`조작 거절: ${JSON.stringify(res).slice(0, 120)}`); return }
    clock.version = res.clock.version
    clock.running = !clock.running
    sent.set(`${clock.id}:${clock.version}`, t0)
  }
  const until = Date.now() + SECONDS * 1000
  let turn = 0
  while (Date.now() < until) {
    await command(clocks[turn++ % clocks.length])
    await sleep(350)
  }
  // 한꺼번에: 모든 매장의 모든 클락이 같은 순간에 바뀐다 (화면 전부가 동시에 다시 읽는다)
  const burstAt = sent.size
  await Promise.all(clocks.map(command))
  await sleep(LIMIT_MS + 500)

  // ── 판정 ──
  const delivery: number[] = []
  const burst: number[] = []
  let missing = 0
  let index = 0
  for (const [key, t0] of sent) {
    const clockId = key.slice(0, key.lastIndexOf(':'))
    const want = watchers.get(clockId) ?? 0
    const got = seen.get(key) ?? []
    missing += Math.max(0, want - got.length)
    for (const at of got) (index >= burstAt ? burst : delivery).push(at - t0)
    index++
  }
  // 마지막 확인: 화면마다 지금 읽는 상태가 조작 결과와 같은가
  let stale = 0
  await Promise.all(guests.map(async (c, i) => {
    const clock = clocks[i % clocks.length]
    const rows = await call<any[]>(c, 'public_clock_states', { p_ids: [clock.id] })
    if (rows?.[0]?.version !== clock.version || rows?.[0]?.status !== (clock.running ? 'running' : 'paused')) stale++
  }))

  const d = summary(delivery)
  const b = summary(burst)
  const expectedLobby = sent.size * VIEWERS
  if (missing > 0) problems.push(`신호를 받지 못한 화면이 있습니다: ${missing}건`)
  if (stale > 0) problems.push(`마지막 상태가 다른 화면: ${stale}개`)
  if (fetchErrors > 0) problems.push(`상태 다시 읽기 실패: ${fetchErrors}건`)
  if (lobbySignals !== expectedLobby) problems.push(`전체 목록 채널 신호 수가 다릅니다: ${lobbySignals} / ${expectedLobby}`)
  if (d.max > LIMIT_MS || b.max > LIMIT_MS) problems.push(`화면 반영이 ${LIMIT_MS}ms 를 넘었습니다 (평소 최대 ${d.max}ms, 한꺼번에 최대 ${b.max}ms)`)

  console.log([
    '',
    `동시 접속 시험: 손님 화면 ${VIEWERS}개 · 매장 ${STORES}곳 · 클락 ${clocks.length}개 · 조작 ${sent.size}회 (${SECONDS}초 + 한꺼번에 ${clocks.length}회)`,
    `  채널 접속 ${VIEWERS}개 × 2채널: 전체 ${joinTotal}ms (화면당 중간 ${Math.round(summary(joinMs).p50)}ms)`,
    line('전체 목록 동시 읽기', summary(lobbyMs)),
    line('조작 응답', summary(commandMs)),
    line('조작 → 화면 반영', d),
    line('한꺼번에 조작 → 화면 반영', b),
    line('상태 다시 읽기', summary(fetchMs)),
    `  전체 목록 채널 신호 ${lobbySignals} / ${expectedLobby}건 · 받지 못한 신호 ${missing}건 · 마지막 상태가 다른 화면 ${stale}개`,
    `  이 프로그램의 메모리 ${Math.round(process.memoryUsage().rss / 1024 / 1024)}MB`,
    '',
    problems.length ? `실패:\n${[...new Set(problems)].map((p) => `  - ${p}`).join('\n')}` : '통과: 모든 화면이 모든 조작을 제시간에 반영했습니다.',
  ].join('\n'))
  failed = problems.length > 0
} catch (err) {
  console.error(err)
  failed = true
} finally {
  await Promise.all(clients.map((c) => c.removeAllChannels().catch(() => {})))
  await stack.stop()
}
// 남은 연결이 있어도 끝나도록 하되, 정리 작업이 먼저 끝나게 스스로 끝나기를 잠깐 기다린다
process.exitCode = failed ? 1 : 0
setTimeout(() => process.exit(), 3000).unref()
