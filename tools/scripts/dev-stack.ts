// npm run stack
// 화면을 직접 눌러 보기 위한 로컬 서버: Postgres + PostgREST + 로그인·실시간·저장소 대역을 띄우고,
// 관리자 계정과 예시 매장을 만든 뒤 .env.local 에 접속 정보를 적는다. 그다음 다른 터미널에서 `npm run dev`.
// 데이터는 임시 폴더에 있어서 이 프로그램을 끝내면 사라진다 (실제 서비스용이 아니다).
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loginEmail } from '../../supabase/functions/_shared/login-id.ts'
import { repoRoot } from '../local-stack/db.ts'
import { createSuperAdmin, startStack } from '../local-stack/stack.ts'

const MARK = '# npm run stack 이 만든 파일 (로컬 시험 서버 접속 정보). 지워도 된다.'
const ADMIN = { id: 'admin', password: 'admin-pass-1234' }
const STORE = { name: '데모 홀덤펍', slug: 'demo-pub', id: 'demo', password: 'demo-pass-1234' }

// STACK_PORT=0 이면 비어 있는 포트를 쓴다
const port = Number(process.env.STACK_PORT ?? 54321) || undefined
const stack = await startStack({ port })
let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  await stack.stop()
  process.exit(0)
}
process.on('SIGINT', () => void stop())
process.on('SIGTERM', () => void stop())

try {
  await createSuperAdmin(stack.dbUrl, ADMIN.id, ADMIN.password)

  const client = () => createClient(stack.url, stack.anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const login = async (id: string, password: string) => {
    const c = client()
    const { error } = await c.auth.signInWithPassword({ email: loginEmail(id), password })
    if (error) throw error
    return c
  }
  const admin = await login(ADMIN.id, ADMIN.password)
  const made = await admin.functions.invoke('admin-users', {
    body: { action: 'create_store', name: STORE.name, slug: STORE.slug, login_id: STORE.id, password: STORE.password, display_name: '데모 운영자' },
  })
  if (made.error || !made.data?.ok) throw new Error(`예시 매장을 만들지 못했습니다: ${made.error?.message ?? JSON.stringify(made.data)}`)

  const store = await login(STORE.id, STORE.password)
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await store.rpc(fn, args)
    if (error) throw error
    return data
  }
  const main = await call('create_tournament', { p: { name: 'MAIN EVENT', description: '로컬 시험용 예시 게임', entries: 48, starting_chips: 30000, clock_label: 'TABLE A' } })
  await call('add_clock', { p_tournament_id: main.tournament_id, p_label: 'TABLE B' })
  await call('create_tournament', { p: { name: 'DAILY TURBO' } })
  await call('clock_command', { p_clock_id: main.clock_id, p_cmd: 'start' })

  // --check: 띄우고 예시 데이터까지 만들어지는지만 확인하고 끝낸다 (파일은 만들지 않는다)
  if (process.argv.includes('--check')) {
    console.log('로컬 서버와 예시 데이터 준비 확인: 정상')
    await stack.stop()
    process.exit(0)
  }

  const envPath = join(repoRoot, '.env.local')
  const body = `${MARK}\nVITE_SUPABASE_URL=${stack.url}\nVITE_SUPABASE_ANON_KEY=${stack.anonKey}\n`
  const mine = !existsSync(envPath) || readFileSync(envPath, 'utf8').startsWith(MARK)
  if (mine) writeFileSync(envPath, body)

  console.log([
    '',
    `로컬 서버가 켜졌습니다: ${stack.url}`,
    mine ? '.env.local 에 접속 정보를 적었습니다.' : `.env.local 이 이미 있어 건드리지 않았습니다. 아래 값을 직접 넣어 주세요.\n${body}`,
    '',
    '다른 터미널에서  npm run dev  를 실행한 뒤 브라우저로 여세요.',
    `  관리자 로그인  #/admin/login   아이디 ${ADMIN.id} / 비밀번호 ${ADMIN.password}`,
    `  매장 로그인    #/store/login   아이디 ${STORE.id} / 비밀번호 ${STORE.password}`,
    '  손님 화면      #/',
    '',
    '끝내려면 Ctrl+C. 데이터는 임시라서 끝내면 사라집니다.',
  ].join('\n'))
} catch (err) {
  console.error(err)
  await stack.stop()
  process.exit(1)
}
