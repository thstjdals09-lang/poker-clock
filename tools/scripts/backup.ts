// 실제 서버의 자료를 이 PC 에 내려받아 둔다 (npm run backup).
//   - public 스키마의 모든 테이블을 표마다 JSON 파일 하나로 저장한다. 구조(테이블·함수)는 supabase/migrations 에 있으므로 자료만 받는다.
//   - 로그인 계정은 아이디(이메일 모양)와 만든 날짜만 받는다. 비밀번호 해시는 받지 않는다 (복구할 때는 관리자가 비밀번호를 다시 발급한다).
//   - 올린 그림·영상 파일은 받지 않는다 (Supabase 저장소에 그대로 있다).
// 필요한 것: SUPABASE_DB_PASSWORD (환경 변수 또는 .env.deploy.local), supabase/.temp/pooler-url (CLI 로 프로젝트를 연결하면 생긴다).
// 저장 위치: backups/날짜_시각/ (git 에 올리지 않는다). 오래된 것은 KEEP 개만 남기고 지운다.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'

const root = join(import.meta.dirname, '..', '..')
const KEEP = 14

function setting(name: string): string {
  if (process.env[name]) return process.env[name]!.trim()
  for (const file of ['.env.deploy.local', '.env.local']) {
    const path = join(root, file)
    if (!existsSync(path)) continue
    const line = readFileSync(path, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${name}=`))
    if (line) return line.slice(name.length + 1).trim()
  }
  return ''
}

export interface BackupResult {
  dir: string
  tables: { name: string; rows: number }[]
}

/** connectionString 의 DB 에서 public 테이블 전부와 계정 목록을 dir 아래에 저장한다 */
export async function backupDatabase(connectionString: string, dir: string, ssl: boolean): Promise<BackupResult> {
  const client = new pg.Client({ connectionString, ssl: ssl ? { rejectUnauthorized: false } : undefined })
  await client.connect()
  try {
    mkdirSync(dir, { recursive: true })
    // 받는 도중에 바뀐 자료가 섞이지 않게 한 시점의 모습으로 읽는다
    await client.query('begin transaction isolation level repeatable read read only')
    const names = (await client.query<{ tablename: string }>(`select tablename from pg_tables where schemaname = 'public' order by tablename`)).rows.map((r) => r.tablename)
    const tables: BackupResult['tables'] = []
    for (const name of names) {
      const rows = (await client.query(`select to_jsonb(t) as row from public.${client.escapeIdentifier(name)} t`)).rows.map((r) => r.row)
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(rows, null, 1))
      tables.push({ name, rows: rows.length })
    }
    const accounts = (await client.query(`select id, email, created_at, banned_until from auth.users order by created_at`)).rows
    writeFileSync(join(dir, '_accounts.json'), JSON.stringify(accounts, null, 1))
    tables.push({ name: '_accounts', rows: accounts.length })
    await client.query('commit')
    writeFileSync(join(dir, '_info.json'), JSON.stringify({ taken_at: new Date().toISOString(), tables }, null, 1))
    return { dir, tables }
  } finally {
    await client.end()
  }
}

/** 오래된 백업을 지운다 (이름이 날짜순이라 이름으로 정렬한다) */
export function pruneBackups(base: string, keep: number): string[] {
  if (!existsSync(base)) return []
  const dirs = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}_\d{4}$/.test(d.name)).map((d) => d.name).sort()
  const old = dirs.slice(0, Math.max(0, dirs.length - keep))
  for (const name of old) rmSync(join(base, name), { recursive: true, force: true })
  return old
}

if (import.meta.main) {
  const password = setting('SUPABASE_DB_PASSWORD')
  const poolerFile = join(root, 'supabase', '.temp', 'pooler-url')
  if (!password || !existsSync(poolerFile)) {
    console.error('SUPABASE_DB_PASSWORD(.env.deploy.local)와 supabase/.temp/pooler-url(프로젝트 연결)이 필요합니다.')
    process.exit(2)
  }
  const url = new URL(readFileSync(poolerFile, 'utf8').trim())
  url.password = password
  const now = new Date(Date.now() + 9 * 3600_000).toISOString()   // 한국 시간으로 이름을 붙인다
  const base = join(root, 'backups')
  const stamp = `${now.slice(0, 10)}_${now.slice(11, 13)}${now.slice(14, 16)}`
  const dir = join(base, stamp)
  // 예약 작업으로 돌 때는 화면이 없으므로 결과를 한 줄씩 backups/backup.log 에도 남긴다
  const log = (line: string) => {
    console.log(line)
    mkdirSync(base, { recursive: true })
    appendFileSync(join(base, 'backup.log'), `${stamp} ${line}\n`)
  }
  try {
    const result = await backupDatabase(url.toString(), dir, true)
    const total = result.tables.reduce((n, t) => n + t.rows, 0)
    const removed = pruneBackups(base, KEEP)
    log(`백업 완료: ${result.dir} (표 ${result.tables.length}개, 행 ${total}개${removed.length > 0 ? `, 오래된 백업 ${removed.length}개 삭제` : ''})`)
  } catch (err) {
    // 비밀번호가 든 연결 주소는 출력하지 않는다
    log(`백업 실패: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
