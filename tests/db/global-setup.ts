import type { TestProject } from 'vitest/node'
import { startDb, type LocalDb } from '../../tools/local-stack/db.ts'

let db: LocalDb | undefined

export async function setup(project: TestProject) {
  db = await startDb()
  project.provide('dbUrl', db.url)
}

export async function teardown() {
  await db?.stop()
}

declare module 'vitest' {
  export interface ProvidedContext {
    dbUrl: string
  }
}
