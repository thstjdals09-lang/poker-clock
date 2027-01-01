import type { TestProject } from 'vitest/node'
import { createSuperAdmin, startStack, type LocalStack } from '../../tools/local-stack/stack.ts'

let stack: LocalStack | undefined

export async function setup(project: TestProject) {
  stack = await startStack()
  await createSuperAdmin(stack.dbUrl, 'admin', 'admin-pass-1234')
  project.provide('stack', { url: stack.url, anonKey: stack.anonKey, serviceKey: stack.serviceKey, dbUrl: stack.dbUrl })
}

export async function teardown() {
  await stack?.stop()
}

declare module 'vitest' {
  export interface ProvidedContext {
    stack: { url: string; anonKey: string; serviceKey: string; dbUrl: string }
  }
}
