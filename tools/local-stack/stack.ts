// 로컬 시험 환경 전체: Postgres + PostgREST + 대역 서버(로그인·실시간·저장소·함수).
import bcrypt from 'bcryptjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { DEFAULT_LOGIN_EMAIL_DOMAIN, loginEmail } from '../../supabase/functions/_shared/login-id.ts'
import { freePort, startDb, type LocalDb } from './db.ts'
import { startGateway, type Gateway } from './gateway.ts'
import { startPostgrest } from './postgrest.ts'

const JWT_SECRET = 'local-only-secret-for-poker-clock-tests-0123456789'

export interface LocalStack {
  /** supabase-js 에 넘길 주소 */
  url: string
  anonKey: string
  serviceKey: string
  dbUrl: string
  gateway: Gateway
  stop(): Promise<void>
}

export async function startStack(opts: { port?: number; staticDir?: string; accessTokenSeconds?: number } = {}): Promise<LocalStack> {
  const filesDir = mkdtempSync(join(tmpdir(), 'poker-clock-files-'))
  let db: LocalDb | undefined
  let rest: Awaited<ReturnType<typeof startPostgrest>> | undefined
  let gateway: Gateway | undefined
  const stop = async () => {
    await gateway?.stop().catch(() => {})
    await rest?.stop().catch(() => {})
    await db?.stop().catch(() => {})
    rmSync(filesDir, { recursive: true, force: true })
  }
  try {
    db = await startDb()
    rest = await startPostgrest({ dbUrl: db.authenticatorUrl, port: await freePort(), jwtSecret: JWT_SECRET })
    gateway = await startGateway({
      port: opts.port ?? (await freePort()),
      dbUrl: db.url,
      restUrl: `http://127.0.0.1:${rest.port}`,
      jwtSecret: JWT_SECRET,
      filesDir,
      staticDir: opts.staticDir,
      accessTokenSeconds: opts.accessTokenSeconds,
    })
    return { url: gateway.url, anonKey: gateway.anonKey, serviceKey: gateway.serviceKey, dbUrl: db.url, gateway, stop }
  } catch (err) {
    await stop()
    throw err
  }
}

/** 최고 관리자 계정을 DB 에 직접 만든다 (실제 서비스에서는 배포 때 한 번 하는 작업) */
export async function createSuperAdmin(dbUrl: string, loginId: string, password: string): Promise<string> {
  const client = new pg.Client({ connectionString: dbUrl })
  await client.connect()
  try {
    const { rows } = await client.query(
      `insert into auth.users (email, encrypted_password) values ($1, $2) returning id`,
      [loginEmail(loginId, DEFAULT_LOGIN_EMAIL_DOMAIN), await bcrypt.hash(password, 8)])
    await client.query(
      `insert into public.users (id, login_id, role, display_name) values ($1, $2, 'super_admin', '관리자')`,
      [rows[0].id, loginId])
    return rows[0].id as string
  } finally {
    await client.end()
  }
}
