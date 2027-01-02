// npm run verify:remote
// 배포한 서버(Supabase 프로젝트)가 제대로 설정됐는지 손님 자격으로 확인한다.
// 주소와 공개용 열쇠는 환경 변수 또는 .env.local 의 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 에서 읽는다.
// 데이터를 만들거나 바꾸지 않는다. "거절되어야 하는 요청이 실제로 거절되는가"를 보는 요청만 보낸다.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Check {
  name: string
  ok: boolean
  detail: string
}

const NOBODY = '00000000-0000-0000-0000-000000000000'
// 1×1 PNG
const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

function subscribe(client: SupabaseClient, topic: string, timeoutMs = 10000): Promise<string> {
  return new Promise((resolve) => {
    const channel = client.channel(topic, { config: { private: true } })
    const done = (status: string) => {
      clearTimeout(timer)
      void client.removeChannel(channel)
      resolve(status)
    }
    const timer = setTimeout(() => done('TIMED_OUT'), timeoutMs)
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') done(status)
    })
  })
}

export async function verifyDeployment(url: string, anonKey: string): Promise<Check[]> {
  const checks: Check[] = []
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail })
  const guest = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })

  try {
    // 1. 공개 함수
    const before = Date.now()
    const now = await guest.rpc('server_now')
    const took = Date.now() - before
    if (now.error || typeof now.data !== 'number') {
      add('서버 시각', false, `server_now 를 부르지 못했습니다: ${now.error?.message ?? '숫자가 아님'}. 마이그레이션이 적용됐는지 확인하세요.`)
      return checks
    }
    const skew = Math.round(now.data - (before + took / 2))
    add('서버 시각', true, `응답 ${took}ms, 이 PC 시계와의 차이 ${skew}ms (화면은 서버 시각을 쓰므로 차이가 있어도 된다)`)

    const lobby = await guest.rpc('public_lobby')
    const shaped = !lobby.error && Array.isArray(lobby.data?.stores) && Array.isArray(lobby.data?.clocks)
    add('전체 목록', shaped, shaped ? `매장 ${lobby.data.stores.length}곳, 클락 ${lobby.data.clocks.length}개` : `public_lobby 실패: ${lobby.error?.message ?? '모양이 다름'}`)
    // 화면이 DB 보다 먼저 올라가면 손님 화면에 홍보물과 매장 안내가 비어 보인다. DB 를 먼저 올렸는지 여기서 막는다.
    if (shaped) {
      const hasPromos = Array.isArray(lobby.data?.promos)
      add('홍보물 목록', hasPromos, hasPromos ? `홍보물 ${lobby.data.promos.length}개` : '전체 목록에 홍보물이 없습니다. supabase db push 로 마이그레이션(…0800_promos)을 먼저 적용하세요.')
    }

    // 덧붙은 기능(일정·신청·신고·조회 수)의 DB 가 올라갔는지. 모르는 종류를 보내므로 아무것도 세지 않는다.
    const extras = await guest.rpc('track_view', { p_kind: 'verify' })
    add('덧붙은 기능', !extras.error, extras.error ? `track_view 실패: ${extras.error.message}. supabase db push 로 마이그레이션(…1100_extras)을 먼저 적용하세요.` : '조회 수·신청·신고 함수가 올라가 있음')

    // 2. 손님은 테이블과 운영 함수에 닿지 못한다
    const open: string[] = []
    const tables = [
      'stores', 'users', 'tournaments', 'tournament_clocks', 'clock_events', 'structures', 'designs', 'videos', 'break_videos', 'promos',
      'store_applications', 'promo_reports', 'usage_daily', 'client_errors', 'rate_hits', 'seat_players', 'seat_settings',
      'ticket_stock', 'ticket_members', 'ticket_entries', 'ticket_sends', 'ticket_ledger',
    ]
    for (const table of tables) {
      const res = await guest.from(table).select('*').limit(1)
      if (!res.error) open.push(table)
    }
    add('테이블 직접 읽기 차단', open.length === 0, open.length ? `손님이 읽을 수 있는 테이블: ${open.join(', ')}` : `${tables.length}개 테이블 모두 거절`)

    const openFns: string[] = []
    const fns = [
      ['clock_command', { p_clock_id: NOBODY, p_cmd: 'finish' }],
      ['store_clocks', {}],
      ['my_context', {}],
      ['admin_stores', {}],
      ['admin_set_promo_blocked', { p_id: NOBODY, p_blocked: true }],
      ['admin_applications', {}],
      ['admin_reports', {}],
      ['admin_usage', {}],
      ['admin_errors', {}],
      ['repeat_materialize', {}],
      ['shared_structures', {}],
      ['staff_set_active', { p_user_id: NOBODY, p_active: true }],
      ['seat_chart', { p_tournament_id: NOBODY }],
      ['seat_add', { p_tournament_id: NOBODY, p_names: ['verify'] }],
      ['ticket_desk', { p_tournament_id: NOBODY }],
      ['ticket_enter', { p_tournament_id: NOBODY, p_member_id: null, p_source: 'stock' }],
      ['ticket_send', { p_member_id: NOBODY, p_count: 1 }],
      ['admin_tickets', {}],
      ['admin_ticket_issue', { p_store_id: NOBODY, p_count: 1 }],
      ['admin_ticket_ledger', {}],
    ] as const
    for (const [fn, args] of fns) {
      const res = await guest.rpc(fn, args)
      if (!res.error) openFns.push(fn)
    }
    add('운영 함수 차단', openFns.length === 0, openFns.length ? `손님이 실행할 수 있는 함수: ${openFns.join(', ')}` : `운영·관리 함수 ${fns.length}개 모두 거절`)

    // 3. 실시간 채널
    const lobbyStatus = await subscribe(guest, 'lobby')
    add('공개 채널 구독', lobbyStatus === 'SUBSCRIBED', lobbyStatus === 'SUBSCRIBED' ? '손님이 전체 목록 채널을 구독함'
      : `구독 결과 ${lobbyStatus}. 화면은 주기적 확인으로 계속 동작하지만 즉시 반영은 되지 않습니다. Realtime 이 켜져 있고 비공개 채널을 손님(anon)이 쓸 수 있는지 확인하세요.`)
    const opsStatus = await subscribe(guest, `ops:${NOBODY}`)
    add('운영 채널 차단', opsStatus !== 'SUBSCRIBED', opsStatus !== 'SUBSCRIBED' ? `손님의 운영 채널 구독은 거절됨 (${opsStatus})` : '손님이 운영 채널을 구독했습니다. realtime.messages 정책을 확인하세요.')

    // 4. 파일 저장소
    const path = `${NOBODY}/verify.png`
    const upload = await guest.storage.from('images').upload(path, new Blob([PIXEL], { type: 'image/png' }))
    if (!upload.error) await guest.storage.from('images').remove([path])
    add('손님 업로드 차단', !!upload.error, upload.error ? '손님의 파일 올리기는 거절됨' : `손님이 파일을 올릴 수 있습니다(${path}). storage 정책을 확인하고 이 파일을 지우세요.`)

    // 5. 계정 발급 함수 (없는 계정의 비밀번호 재설정을 요청해 본다. 허용되더라도 바뀌는 것이 없다)
    const fn = await guest.functions.invoke('admin-users', { body: { action: 'reset_password', user_id: NOBODY, password: 'verify-only-1234' } })
    const status = (fn.error as { context?: { status?: number } } | null)?.context?.status
    if (status === 404) add('계정 발급 함수', false, 'admin-users 함수가 배포되지 않았습니다 (supabase functions deploy admin-users)')
    else if (fn.error && status === undefined) add('계정 발급 함수', false, `함수에 닿지 못했습니다: ${fn.error.message}`)
    else if (!fn.error && fn.data?.ok !== false) add('계정 발급 함수', false, '손님의 요청이 거절되지 않았습니다')
    else add('계정 발급 함수', true, `배포돼 있고 손님의 요청은 거절됨${status ? ` (HTTP ${status})` : ''}`)
  } catch (err) {
    add('접속', false, `서버에 닿지 못했습니다: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await guest.removeAllChannels().catch(() => {})
  }
  return checks
}

function readSetting(name: string): string {
  if (process.env[name]) return process.env[name]!.trim()
  const file = join(import.meta.dirname, '..', '..', '.env.local')
  if (!existsSync(file)) return ''
  const line = readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${name}=`))
  return line ? line.slice(name.length + 1).trim() : ''
}

if (import.meta.main) {
  const url = readSetting('VITE_SUPABASE_URL').replace(/\/+$/, '')
  const anonKey = readSetting('VITE_SUPABASE_ANON_KEY')
  if (!url || !anonKey) {
    console.error('VITE_SUPABASE_URL 과 VITE_SUPABASE_ANON_KEY 를 환경 변수나 .env.local 에 넣어 주세요.')
    process.exit(2)
  }
  console.log(`확인 대상: ${url}`)
  const checks = await verifyDeployment(url, anonKey)
  for (const c of checks) console.log(`  ${c.ok ? '정상' : '문제'}  ${c.name} — ${c.detail}`)
  const bad = checks.filter((c) => !c.ok).length
  console.log(bad ? `\n문제 ${bad}건. docs/DEPLOY.md 의 해당 단계를 확인하세요.` : '\n모두 정상입니다.')
  process.exitCode = bad ? 1 : 0
  setTimeout(() => process.exit(), 2000).unref()
}
