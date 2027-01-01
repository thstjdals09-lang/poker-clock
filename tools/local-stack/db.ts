// 로컬 시험용 Postgres. 실제 Postgres 17 을 임시 폴더에 띄우고 Supabase 대역 정의와 마이그레이션을 적용한다.
import EmbeddedPostgres from 'embedded-postgres'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const here = dirname(fileURLToPath(import.meta.url))
export const repoRoot = join(here, '..', '..')
export const migrationsDir = join(repoRoot, 'supabase', 'migrations')

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address()
      const port = typeof address === 'object' && address ? address.port : 0
      srv.close(() => resolve(port))
    })
  })
}

export interface LocalDb {
  url: string
  authenticatorUrl: string
  port: number
  stop(): Promise<void>
}

export async function applySql(url: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  const applied: string[] = []
  try {
    const files = [join(here, 'shim.sql'), ...readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort().map((f) => join(migrationsDir, f))]
    for (const file of files) {
      try {
        await client.query(readFileSync(file, 'utf8'))
        applied.push(file)
      } catch (err) {
        const e = err as { message: string; position?: string; where?: string }
        throw new Error(`${file}\n  ${e.message}${e.position ? ` (position ${e.position})` : ''}${e.where ? `\n  ${e.where}` : ''}`, { cause: err })
      }
    }
  } finally {
    await client.end()
  }
  return applied
}

export async function startDb(opts: { port?: number } = {}): Promise<LocalDb> {
  const dir = mkdtempSync(join(tmpdir(), 'poker-clock-pg-'))
  const port = opts.port ?? (await freePort())
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    // 이 PC 는 메모리가 빠듯하다. 시험용이라 작게 잡는다.
    postgresFlags: ['-c', 'shared_buffers=32MB', '-c', 'max_connections=40', '-c', 'fsync=off', '-c', 'synchronous_commit=off'],
    onLog: () => {},
    onError: () => {},
  })
  await server.initialise()
  await server.start()
  const url = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    await server.stop()
    rmSync(dir, { recursive: true, force: true })
  }
  try {
    await applySql(url)
  } catch (err) {
    await stop()
    throw err
  }
  return { url, authenticatorUrl: `postgres://authenticator:authenticator@127.0.0.1:${port}/postgres`, port, stop }
}
