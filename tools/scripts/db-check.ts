// 마이그레이션이 빈 DB 에 처음부터 끝까지 적용되는지 확인한다.  사용: node tools/scripts/db-check.ts
import { startDb } from '../local-stack/db.ts'

const t0 = Date.now()
try {
  const db = await startDb()
  console.log(`migrations applied OK (${Date.now() - t0} ms)`)
  await db.stop()
} catch (e) {
  console.error('FAILED:', (e as Error).message)
  process.exitCode = 1
}
