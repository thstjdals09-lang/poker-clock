// 화면 시험 준비: 로컬 서버를 띄우고, 그 주소로 화면을 빌드해 같은 서버에서 제공한다.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import type { TestProject } from 'vitest/node'
import { repoRoot } from '../../tools/local-stack/db.ts'
import { createSuperAdmin, startStack, type LocalStack } from '../../tools/local-stack/stack.ts'

let stack: LocalStack | undefined
let outDir: string | undefined

export async function setup(project: TestProject) {
  outDir = mkdtempSync(join(tmpdir(), 'poker-clock-e2e-'))
  stack = await startStack({ staticDir: outDir })
  await createSuperAdmin(stack.dbUrl, 'admin', 'admin-pass-1234')
  // 환경 변수가 .env 파일보다 먼저라서, 개발용 .env.local 이 있어도 이 서버 주소로 빌드된다
  process.env.VITE_SUPABASE_URL = stack.url
  process.env.VITE_SUPABASE_ANON_KEY = stack.anonKey
  await build({ root: repoRoot, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  project.provide('stack', { url: stack.url, anonKey: stack.anonKey, serviceKey: stack.serviceKey, dbUrl: stack.dbUrl })
}

export async function teardown() {
  await stack?.stop()
  if (outDir) rmSync(outDir, { recursive: true, force: true })
}
