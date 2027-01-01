import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { inject } from 'vitest'

// bigint(int8) 를 숫자로 받는다. 이 서비스의 값은 모두 2^53 보다 작다.
pg.types.setTypeParser(20, (v) => Number(v))

let pool: pg.Pool | undefined

export function db(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: inject('dbUrl'), max: 4 })
  return pool
}

export async function closeDb() {
  await pool?.end()
  pool = undefined
}

/** 관리자(postgres) 권한으로 실행 */
export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await db().query<T>(text, params)).rows
}

export interface Actor {
  /** 이 계정의 권한으로 쿼리 하나를 실행한다 (PostgREST 가 하는 것과 같은 방식) */
  q<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]): Promise<T[]>
  /** 함수 호출 결과(jsonb 등) 한 개 */
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
}

function actor(role: 'anon' | 'authenticated', userId: string | null, headers?: Record<string, string>): Actor {
  const q: Actor['q'] = async (text, params = []) => {
    const client = await db().connect()
    try {
      await client.query('begin')
      await client.query(`set local role ${role}`)
      await client.query('select set_config($1, $2, true)', [
        'request.jwt.claims',
        JSON.stringify(userId ? { sub: userId, role } : { role }),
      ])
      if (headers) await client.query('select set_config($1, $2, true)', ['request.headers', JSON.stringify(headers)])
      const res = await client.query(text, params)
      await client.query('commit')
      return res.rows
    } catch (err) {
      await client.query('rollback').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }
  return {
    q,
    async rpc(fn, args = {}) {
      const keys = Object.keys(args)
      const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ')
      const rows = await q(`select public.${fn}(${list}) as r`, keys.map((k) => {
        const v = args[k]
        return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v
      }))
      return rows[0]?.r as never
    },
  }
}

/** headers 를 주면 PostgREST 가 넘겨 주는 요청 헤더처럼 넣는다 (요청한 쪽별 횟수 제한 시험용) */
export const guest = (headers?: Record<string, string>): Actor => actor('anon', null, headers)
export const as = (userId: string): Actor => actor('authenticated', userId)

export interface TestStore {
  storeId: string
  userId: string
  slug: string
  user: Actor
}

/** 매장 + 운영자 계정 하나. 기본 스트럭쳐 3종도 함께 만들어진다. */
export async function makeStore(label = 'store'): Promise<TestStore> {
  const slug = `${label}-${randomUUID().slice(0, 8)}`.toLowerCase()
  const [{ id: storeId }] = await sql<{ id: string }>(
    `insert into public.stores (name, slug) values ($1, $2) returning id`, [`${label} 매장`, slug])
  await sql(`select app.seed_store_defaults($1)`, [storeId])
  const userId = await makeUser('store_operator', storeId)
  return { storeId, userId, slug, user: as(userId) }
}

export async function makeUser(role: 'store_operator' | 'store_staff' | 'super_admin', storeId: string | null): Promise<string> {
  const id = randomUUID()
  const login = `u${id.replace(/-/g, '').slice(0, 12)}`
  await sql(`insert into auth.users (id, email) values ($1, $2)`, [id, `${login}@test.local`])
  await sql(`insert into public.users (id, login_id, role, store_id) values ($1, $2, $3, $4)`, [id, login, role, storeId])
  return id
}

export interface CommandResult {
  ok: boolean
  error?: string
  clock?: Record<string, any>
}

export const cmd = (a: Actor, clockId: string, command: string, args: Record<string, unknown> = {}, expected: number | null = null) =>
  a.rpc<CommandResult>('clock_command', { p_clock_id: clockId, p_cmd: command, p_expected_version: expected, p_args: args })

/** 토너먼트 + 클락 하나 (매장의 기본 스트럭쳐 사용) */
export async function makeTournament(s: TestStore, extra: Record<string, unknown> = {}) {
  return s.user.rpc<{ tournament_id: string; clock_id: string }>('create_tournament', { p: { name: '시험 게임', ...extra } })
}

/** 시험에서 시간을 보내는 대신 기준 시각을 과거로 옮긴다 */
export async function rewind(clockId: string, ms: number) {
  await sql(
    `update public.tournament_clocks set anchor_at = anchor_at - $2 * interval '1 millisecond' where id = $1`,
    [clockId, ms])
}
