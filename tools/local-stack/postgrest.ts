// PostgREST(Supabase 가 REST API 로 쓰는 것과 같은 프로그램)를 내려받아 실행한다.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { repoRoot } from './db.ts'

// v18 의 Windows 실행 파일은 함께 배포되지 않는 DLL(libbotan)을 요구해서 v16 을 쓴다.
const VERSION = 'v16.8'
const cacheDir = join(repoRoot, '.cache', 'postgrest', VERSION)

function asset(): { file: string; exe: string } {
  if (process.platform === 'win32') return { file: `postgrest-${VERSION}-windows-x86-64.zip`, exe: 'postgrest.exe' }
  if (process.platform === 'linux') {
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86-64'
    return { file: `postgrest-${VERSION}-linux-static-${arch}.tar.xz`, exe: 'postgrest' }
  }
  if (process.platform === 'darwin') return { file: `postgrest-${VERSION}-macos-aarch64.tar.xz`, exe: 'postgrest' }
  throw new Error(`unsupported platform: ${process.platform}`)
}

export async function ensurePostgrest(): Promise<string> {
  const { file, exe } = asset()
  const exePath = join(cacheDir, exe)
  if (existsSync(exePath)) return exePath

  mkdirSync(cacheDir, { recursive: true })
  const archive = join(cacheDir, file)
  const res = await fetch(`https://github.com/PostgREST/postgrest/releases/download/${VERSION}/${file}`)
  if (!res.ok || !res.body) throw new Error(`PostgREST 내려받기 실패: ${res.status}`)
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(archive))

  // Windows 의 기본 tar(bsdtar)는 zip 도 푼다. Git Bash 의 tar 는 못 풀어서 경로를 고정한다.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  const out = spawnSync(tar, ['-xf', archive, '-C', cacheDir], { encoding: 'utf8' })
  if (out.status !== 0 || !existsSync(exePath)) {
    throw new Error(`PostgREST 압축 풀기 실패: ${out.stderr || out.error?.message}`)
  }
  rmSync(archive, { force: true })
  return exePath
}

export interface PostgrestProcess {
  port: number
  stop(): Promise<void>
}

export async function startPostgrest(opts: { dbUrl: string; port: number; jwtSecret: string }): Promise<PostgrestProcess> {
  const exe = await ensurePostgrest()
  // Windows 실행 파일은 libpq.dll 이 필요하다. 내장 Postgres 에 들어 있는 것을 쓴다.
  const pgBin = join(repoRoot, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin')
  const path = process.platform === 'win32' ? `${pgBin};${process.env.PATH ?? ''}` : process.env.PATH
  const child: ChildProcess = spawn(exe, [], {
    env: {
      ...process.env,
      PATH: path,
      PGRST_DB_URI: opts.dbUrl,
      PGRST_DB_SCHEMAS: 'public',
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_JWT_SECRET: opts.jwtSecret,
      PGRST_SERVER_HOST: '127.0.0.1',
      PGRST_SERVER_PORT: String(opts.port),
      PGRST_DB_POOL: '6',
      PGRST_DB_CHANNEL_ENABLED: 'false',
      PGRST_LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout?.on('data', (d) => { log = (log + d).slice(-4000) })
  child.stderr?.on('data', (d) => { log = (log + d).slice(-4000) })

  const deadline = Date.now() + 30_000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`PostgREST 가 종료되었습니다:\n${log}`)
    try {
      const res = await fetch(`http://127.0.0.1:${opts.port}/`, { signal: AbortSignal.timeout(1000) })
      if (res.status < 500) break
    } catch {
      // 아직 뜨는 중
    }
    if (Date.now() > deadline) {
      child.kill()
      throw new Error(`PostgREST 시작 시간 초과:\n${log}`)
    }
    await new Promise((r) => setTimeout(r, 150))
  }

  return {
    port: opts.port,
    stop: () => new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve()
      child.once('exit', () => resolve())
      child.kill()
    }),
  }
}
