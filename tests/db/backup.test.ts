import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, inject, it } from 'vitest'
import { backupDatabase, pruneBackups } from '../../tools/scripts/backup.ts'
import { closeDb, sql } from './helpers.ts'

const work = mkdtempSync(join(tmpdir(), 'oh-backup-'))

afterAll(async () => {
  rmSync(work, { recursive: true, force: true })
  await closeDb()
})

describe('자료 백업', () => {
  it('public 테이블 전부를 표마다 파일 하나로 받고, 비밀번호 해시는 받지 않는다', async () => {
    const dir = join(work, 'one')
    const result = await backupDatabase(inject('dbUrl'), dir, false)

    const tables = (await sql<{ tablename: string }>(`select tablename from pg_tables where schemaname = 'public' order by tablename`)).map((r) => r.tablename)
    expect(tables.length).toBeGreaterThan(10)
    for (const name of tables) {
      expect(existsSync(join(dir, `${name}.json`)), name).toBe(true)
      const rows = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as unknown[]
      // 다른 시험이 같은 DB 에 쓰는 중일 수 있어 개수는 파일과 결과 보고끼리만 맞춰 본다
      expect(rows.length, name).toBe(result.tables.find((t) => t.name === name)!.rows)
    }

    const accounts = readFileSync(join(dir, '_accounts.json'), 'utf8')
    expect(accounts).not.toMatch(/encrypted_password|\$2[aby]\$/)
    // 어떤 파일에도 비밀번호 해시가 없다
    for (const file of readdirSync(dir)) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(/encrypted_password/)
    }
    const info = JSON.parse(readFileSync(join(dir, '_info.json'), 'utf8')) as { tables: unknown[] }
    expect(info.tables.length).toBe(tables.length + 1)
  })

  it('오래된 백업은 정한 개수만 남기고 지우고, 다른 폴더는 건드리지 않는다', () => {
    const base = join(work, 'many')
    const names = ['2026-12-28_0400', '2026-12-29_0400', '2026-12-30_0400', '2026-12-31_0400', '2027-01-01_0400']
    for (const name of [...names, 'keep-me']) mkdirSync(join(base, name), { recursive: true })

    expect(pruneBackups(base, 3)).toEqual(names.slice(0, 2))
    expect(readdirSync(base).sort()).toEqual([...names.slice(2), 'keep-me'].sort())
    expect(pruneBackups(base, 3)).toEqual([])
    expect(pruneBackups(join(work, 'none'), 3)).toEqual([])
  })
})
