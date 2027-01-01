// 로컬 시험용 Supabase 대역 서버.
// supabase-js 가 부르는 주소(/rest/v1, /auth/v1, /realtime/v1, /storage/v1, /functions/v1)를 같은 규격으로 받는다.
//   · REST 는 실제 PostgREST 로 넘긴다
//   · 로그인·실시간·저장소는 이 파일이 흉내 낸다 (권한 판단은 실제 DB 의 정책에 맡긴다)
// 실제 Supabase 와의 차이는 docs/TESTING.md 에 적는다. 운영에는 쓰지 않는다.
import bcrypt from 'bcryptjs'
import { SignJWT, jwtVerify } from 'jose'
import { randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import pg from 'pg'
import { WebSocketServer, type WebSocket } from 'ws'
import { createClient } from '@supabase/supabase-js'
import { handleAdminUsers } from '../../supabase/functions/admin-users/handler.ts'
import { DEFAULT_LOGIN_EMAIL_DOMAIN } from '../../supabase/functions/_shared/login-id.ts'

pg.types.setTypeParser(20, (v) => Number(v))

export interface GatewayOptions {
  port: number
  dbUrl: string
  restUrl: string
  jwtSecret: string
  filesDir: string
  /** 빌드한 화면(dist)을 함께 제공할 때 */
  staticDir?: string
  accessTokenSeconds?: number
}

export interface Gateway {
  url: string
  anonKey: string
  serviceKey: string
  /** 시험용 계측값 */
  stats: { realtimeConnections: number; rejectedJoins: number; droppedClientBroadcasts: number; delivered: number }
  /** 실시간 연결을 모두 끊는다 (네트워크 단절 시험) */
  dropRealtime(): void
  /** true 면 새 실시간 연결을 거절한다 */
  setRealtimeBlocked(blocked: boolean): void
  stop(): Promise<void>
}

type Claims = { sub?: string; role: string; email?: string }

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Content-Type, Accept-Ranges',
  'Access-Control-Max-Age': '3600',
}

export async function startGateway(opts: GatewayOptions): Promise<Gateway> {
  const secret = new TextEncoder().encode(opts.jwtSecret)
  const pool = new pg.Pool({ connectionString: opts.dbUrl, max: 6 })
  const listener = new pg.Client({ connectionString: opts.dbUrl })
  const accessSeconds = opts.accessTokenSeconds ?? 3600
  const refreshTokens = new Map<string, string>()
  const stats = { realtimeConnections: 0, rejectedJoins: 0, droppedClientBroadcasts: 0, delivered: 0 }
  let realtimeBlocked = false
  mkdirSync(opts.filesDir, { recursive: true })

  const sign = (claims: Record<string, unknown>, seconds: number) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setIssuedAt().setExpirationTime(`${seconds}s`).sign(secret)
  const anonKey = await sign({ role: 'anon', iss: 'local' }, 10 * 365 * 86400)
  const serviceKey = await sign({ role: 'service_role', iss: 'local' }, 10 * 365 * 86400)

  async function claimsOf(token: string | undefined): Promise<Claims | null> {
    if (!token) return null
    try {
      const { payload } = await jwtVerify(token, secret)
      return typeof payload.role === 'string' ? (payload as unknown as Claims) : null
    } catch {
      return null
    }
  }
  const bearer = (req: IncomingMessage) => {
    const h = req.headers.authorization
    return h?.startsWith('Bearer ') ? h.slice(7) : undefined
  }

  /** 그 계정의 권한(역할 + 토큰 내용)으로 트랜잭션을 실행한다. PostgREST·Realtime·Storage 가 하는 방식 그대로. */
  async function asClaims<T>(claims: Claims, fn: (c: pg.PoolClient) => Promise<T>, rollback = false): Promise<T> {
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(`set local role ${claims.role === 'service_role' ? 'service_role' : claims.role === 'authenticated' ? 'authenticated' : 'anon'}`)
      await client.query('select set_config($1, $2, true)', ['request.jwt.claims', JSON.stringify(claims)])
      const out = await fn(client)
      await client.query(rollback ? 'rollback' : 'commit')
      return out
    } catch (err) {
      await client.query('rollback').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }

  // ── 공통 ──────────────────────────────────────────────────────────────
  const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
    const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
    res.writeHead(status, { ...CORS, 'Content-Type': 'application/json', ...headers })
    res.end(text)
  }
  const readBody = (req: IncomingMessage, limit = 80 * 1024 * 1024) => new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        reject(new Error('payload too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
  const readJson = async (req: IncomingMessage): Promise<Record<string, any>> => {
    const buf = await readBody(req, 2 * 1024 * 1024)
    if (buf.length === 0) return {}
    try {
      const v = JSON.parse(buf.toString('utf8'))
      return v && typeof v === 'object' ? v : {}
    } catch {
      return {}
    }
  }

  // ── 로그인 (GoTrue 대역) ──────────────────────────────────────────────
  const userJson = (u: Record<string, any>) => ({
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, phone: '',
    email_confirmed_at: u.created_at, confirmed_at: u.created_at, last_sign_in_at: u.last_sign_in_at,
    app_metadata: { provider: 'email', providers: ['email'], ...u.raw_app_meta_data },
    user_metadata: u.raw_user_meta_data ?? {}, identities: [], created_at: u.created_at, updated_at: u.updated_at,
    is_anonymous: false,
  })
  async function session(u: Record<string, any>) {
    const access_token = await sign({ sub: u.id, role: 'authenticated', aud: 'authenticated', email: u.email, session_id: randomUUID() }, accessSeconds)
    const refresh_token = randomBytes(24).toString('hex')
    refreshTokens.set(refresh_token, u.id)
    return {
      access_token, token_type: 'bearer', expires_in: accessSeconds,
      expires_at: Math.floor(Date.now() / 1000) + accessSeconds, refresh_token, user: userJson(u),
    }
  }
  const authError = (res: ServerResponse, status: number, code: string, msg: string) =>
    send(res, status, { code: status, error_code: code, msg })
  const isBanned = (u: Record<string, any>) => u.banned_until && new Date(u.banned_until).getTime() > Date.now()

  async function handleAuth(req: IncomingMessage, res: ServerResponse, path: string, url: URL) {
    if (path === '/token' && req.method === 'POST') {
      const body = await readJson(req)
      const grant = url.searchParams.get('grant_type')
      if (grant === 'password') {
        const { rows } = await pool.query('select * from auth.users where email = $1', [String(body.email ?? '').toLowerCase()])
        const u = rows[0]
        if (!u || !u.encrypted_password || !(await bcrypt.compare(String(body.password ?? ''), u.encrypted_password))) {
          return authError(res, 400, 'invalid_credentials', 'Invalid login credentials')
        }
        if (isBanned(u)) return authError(res, 400, 'user_banned', 'User is banned')
        await pool.query('update auth.users set last_sign_in_at = now() where id = $1', [u.id])
        return send(res, 200, await session(u))
      }
      if (grant === 'refresh_token') {
        const userId = refreshTokens.get(String(body.refresh_token ?? ''))
        if (!userId) return authError(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
        refreshTokens.delete(String(body.refresh_token))
        const { rows } = await pool.query('select * from auth.users where id = $1', [userId])
        if (!rows[0] || isBanned(rows[0])) return authError(res, 400, 'user_banned', 'User is banned')
        return send(res, 200, await session(rows[0]))
      }
      return authError(res, 400, 'unsupported_grant_type', 'unsupported grant type')
    }

    const claims = await claimsOf(bearer(req))

    if (path === '/user') {
      if (!claims?.sub) return authError(res, 401, 'bad_jwt', 'invalid JWT')
      const { rows } = await pool.query('select * from auth.users where id = $1', [claims.sub])
      if (!rows[0]) return authError(res, 403, 'user_not_found', 'User from sub claim in JWT does not exist')
      if (req.method === 'GET') return send(res, 200, userJson(rows[0]))
      if (req.method === 'PUT') {
        const body = await readJson(req)
        if (typeof body.password === 'string') {
          if (body.password.length < 6) return authError(res, 422, 'weak_password', 'Password should be at least 6 characters.')
          await pool.query('update auth.users set encrypted_password = $2, updated_at = now() where id = $1',
            [claims.sub, await bcrypt.hash(body.password, 8)])
        }
        const again = await pool.query('select * from auth.users where id = $1', [claims.sub])
        return send(res, 200, userJson(again.rows[0]))
      }
    }

    if (path === '/logout' && req.method === 'POST') {
      if (claims?.sub) {
        for (const [token, id] of refreshTokens) if (id === claims.sub) refreshTokens.delete(token)
      }
      res.writeHead(204, CORS)
      return res.end()
    }

    if (path.startsWith('/admin/users')) {
      if (claims?.role !== 'service_role') return authError(res, 403, 'not_admin', 'User not allowed')
      const id = path.split('/')[3]
      if (!id && req.method === 'POST') {
        const body = await readJson(req)
        const email = String(body.email ?? '').toLowerCase()
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return authError(res, 422, 'validation_failed', 'Unable to validate email address: invalid format')
        const exists = await pool.query('select 1 from auth.users where email = $1', [email])
        if (exists.rowCount) return authError(res, 422, 'email_exists', 'A user with this email address has already been registered')
        const { rows } = await pool.query(
          'insert into auth.users (email, encrypted_password) values ($1, $2) returning *',
          [email, body.password ? await bcrypt.hash(String(body.password), 8) : null])
        return send(res, 200, userJson(rows[0]))
      }
      if (id && req.method === 'GET') {
        const { rows } = await pool.query('select * from auth.users where id = $1', [id])
        return rows[0] ? send(res, 200, userJson(rows[0])) : authError(res, 404, 'user_not_found', 'User not found')
      }
      if (id && req.method === 'PUT') {
        const body = await readJson(req)
        if (typeof body.password === 'string') {
          await pool.query('update auth.users set encrypted_password = $2, updated_at = now() where id = $1', [id, await bcrypt.hash(body.password, 8)])
        }
        if (typeof body.ban_duration === 'string') {
          await pool.query('update auth.users set banned_until = $2 where id = $1',
            [id, body.ban_duration === 'none' ? null : new Date(Date.now() + 100 * 365 * 86400_000).toISOString()])
          if (body.ban_duration !== 'none') for (const [token, uid] of refreshTokens) if (uid === id) refreshTokens.delete(token)
        }
        const { rows } = await pool.query('select * from auth.users where id = $1', [id])
        return rows[0] ? send(res, 200, userJson(rows[0])) : authError(res, 404, 'user_not_found', 'User not found')
      }
      if (id && req.method === 'DELETE') {
        await pool.query('delete from auth.users where id = $1', [id])
        for (const [token, uid] of refreshTokens) if (uid === id) refreshTokens.delete(token)
        return send(res, 200, {})
      }
    }
    return authError(res, 404, 'not_found', 'not found')
  }

  // ── REST (PostgREST 로 전달) ──────────────────────────────────────────
  async function proxyRest(req: IncomingMessage, res: ServerResponse, rest: string) {
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || ['host', 'connection', 'content-length', 'apikey'].includes(k)) continue
      headers.set(k, Array.isArray(v) ? v.join(', ') : v)
    }
    if (!headers.has('authorization') && typeof req.headers.apikey === 'string') {
      headers.set('authorization', `Bearer ${req.headers.apikey}`)
    }
    const hasBody = !['GET', 'HEAD'].includes(req.method ?? 'GET')
    const upstream = await fetch(opts.restUrl + rest, {
      method: req.method, headers, body: hasBody ? await readBody(req, 4 * 1024 * 1024) : undefined,
    })
    const out: Record<string, string> = { ...CORS }
    upstream.headers.forEach((v, k) => {
      if (!['transfer-encoding', 'connection', 'content-encoding', 'content-length'].includes(k)) out[k] = v
    })
    res.writeHead(upstream.status, out)
    res.end(Buffer.from(await upstream.arrayBuffer()))
  }

  // ── 저장소 (Storage 대역) ─────────────────────────────────────────────
  const storageError = (res: ServerResponse, status: number, error: string, message: string) =>
    send(res, status, { statusCode: String(status), error, message })

  function filePath(bucket: string, name: string): string | null {
    const full = normalize(join(opts.filesDir, bucket, name))
    return full.startsWith(normalize(opts.filesDir) + sep) ? full : null
  }

  async function handleStorage(req: IncomingMessage, res: ServerResponse, path: string) {
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
    if (parts[0] !== 'object') return storageError(res, 404, 'not_found', 'not found')

    // 공개 읽기
    if (parts[1] === 'public' && (req.method === 'GET' || req.method === 'HEAD')) {
      const [bucket, ...rest] = parts.slice(2)
      const name = rest.join('/')
      const { rows } = await pool.query(
        `select o.metadata from storage.objects o join storage.buckets b on b.id = o.bucket_id
         where o.bucket_id = $1 and o.name = $2 and b.public`, [bucket, name])
      const full = filePath(bucket, name)
      if (!rows[0] || !full || !existsSync(full)) return storageError(res, 404, 'not_found', 'Object not found')
      const size = statSync(full).size
      const type = rows[0].metadata?.mimetype ?? MIME[extname(name).toLowerCase()] ?? 'application/octet-stream'
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
        if (start > end || start >= size) {
          res.writeHead(416, { ...CORS, 'Content-Range': `bytes */${size}` })
          return res.end()
        }
        res.writeHead(206, { ...CORS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) })
        if (req.method === 'HEAD') return res.end()
        return createReadStream(full, { start, end }).pipe(res)
      }
      res.writeHead(200, { ...CORS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(size), 'Cache-Control': 'max-age=3600' })
      if (req.method === 'HEAD') return res.end()
      return createReadStream(full).pipe(res)
    }

    const claims = (await claimsOf(bearer(req))) ?? { role: 'anon' }

    // 목록
    if (parts[1] === 'list' && req.method === 'POST') {
      const bucket = parts[2]
      const body = await readJson(req)
      const prefix = String(body.prefix ?? '')
      const rows = await asClaims(claims, async (c) => (await c.query(
        `select name, id, metadata, created_at, updated_at from storage.objects
         where bucket_id = $1 and name like $2 order by name limit $3 offset $4`,
        [bucket, `${prefix.replace(/[%_]/g, '\\$&')}%`, Math.min(Number(body.limit ?? 100), 1000), Number(body.offset ?? 0)])).rows)
      const base = prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix
      return send(res, 200, rows.map((r) => ({ ...r, name: r.name.startsWith(base) ? r.name.slice(base.length) : r.name })))
    }

    // 여러 개 삭제: DELETE /object/{bucket}  {prefixes:[...]}
    if (req.method === 'DELETE' && parts.length === 2) {
      const bucket = parts[1]
      const body = await readJson(req)
      const names: string[] = Array.isArray(body.prefixes) ? body.prefixes.map(String) : []
      const rows = await asClaims(claims, async (c) => (await c.query(
        'delete from storage.objects where bucket_id = $1 and name = any($2) returning name, id, bucket_id', [bucket, names])).rows)
      for (const r of rows) {
        const full = filePath(bucket, r.name)
        if (full) rmSync(full, { force: true })
      }
      return send(res, 200, rows)
    }

    // 업로드: POST(새로) / PUT(덮어쓰기)  /object/{bucket}/{path}
    if ((req.method === 'POST' || req.method === 'PUT') && parts.length >= 3) {
      const [bucket, ...rest] = parts.slice(1)
      const name = rest.join('/')
      const full = filePath(bucket, name)
      if (!full || !name || name.includes('..')) return storageError(res, 400, 'InvalidKey', 'Invalid key')
      const { rows: buckets } = await pool.query('select * from storage.buckets where id = $1', [bucket])
      if (!buckets[0]) return storageError(res, 404, 'Bucket not found', 'Bucket not found')

      const raw = await readBody(req)
      let data: Buffer = raw
      let type = String(req.headers['content-type'] ?? 'application/octet-stream')
      if (type.startsWith('multipart/form-data')) {
        const form = await new Request('http://local/', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(raw) }).formData()
        const file = [...form.values()].find((v): v is File => typeof v !== 'string')
        if (!file) return storageError(res, 400, 'InvalidRequest', 'file is required')
        data = Buffer.from(await file.arrayBuffer())
        type = file.type || 'application/octet-stream'
      }
      const limit = buckets[0].file_size_limit as number | null
      if (limit && data.length > limit) return storageError(res, 413, 'Payload too large', 'The object exceeded the maximum allowed size')
      const allowed = buckets[0].allowed_mime_types as string[] | null
      if (allowed && !allowed.includes(type.split(';')[0].trim())) {
        return storageError(res, 415, 'invalid_mime_type', `mime type ${type} is not supported`)
      }

      const upsert = req.method === 'PUT' || req.headers['x-upsert'] === 'true'
      const metadata = JSON.stringify({ size: data.length, mimetype: type.split(';')[0].trim() })
      let id: string
      try {
        id = await asClaims(claims, async (c) => {
          const existing = await c.query('select id from storage.objects where bucket_id = $1 and name = $2', [bucket, name])
          if (existing.rows[0]) {
            if (!upsert) throw Object.assign(new Error('The resource already exists'), { code: '23505' })
            const updated = await c.query('update storage.objects set metadata = $3::jsonb, updated_at = now() where bucket_id = $1 and name = $2 returning id', [bucket, name, metadata])
            if (!updated.rows[0]) throw Object.assign(new Error('new row violates row-level security policy'), { code: '42501' })
            return updated.rows[0].id as string
          }
          const inserted = await c.query(
            'insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, $3, $4::jsonb) returning id',
            [bucket, name, claims.sub ?? null, metadata])
          return inserted.rows[0].id as string
        })
      } catch (err) {
        const e = err as { code?: string; message: string }
        if (e.code === '23505') return storageError(res, 409, 'Duplicate', 'The resource already exists')
        if (e.code === '42501') return storageError(res, 403, 'Unauthorized', 'new row violates row-level security policy')
        return storageError(res, 400, 'Error', e.message)
      }
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, data)
      return send(res, 200, { Key: `${bucket}/${name}`, Id: id })
    }

    return storageError(res, 404, 'not_found', 'not found')
  }

  // ── Edge Function ─────────────────────────────────────────────────────
  async function handleFunction(req: IncomingMessage, res: ServerResponse, name: string) {
    if (name !== 'admin-users') return send(res, 404, { ok: false, error: 'not_found', message: 'function not found' })
    const token = bearer(req)
    if (!token) return send(res, 401, { ok: false, error: 'unauthorized', message: '로그인이 필요합니다.' })
    const base = `http://127.0.0.1:${opts.port}`
    const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    const caller = createClient(base, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: noSession })
    const service = createClient(base, serviceKey, { auth: noSession })
    const result = await handleAdminUsers(await readJson(req), { caller, service, emailDomain: DEFAULT_LOGIN_EMAIL_DOMAIN })
    return send(res, result.status, result.body)
  }

  // ── 화면 파일 ─────────────────────────────────────────────────────────
  function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (!opts.staticDir) return send(res, 404, { message: 'not found' })
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '')
    let full = normalize(join(opts.staticDir, rel))
    if (!full.startsWith(normalize(opts.staticDir)) || !existsSync(full) || statSync(full).isDirectory()) {
      full = join(opts.staticDir, 'index.html')
    }
    if (!existsSync(full)) return send(res, 404, { message: 'not found' })
    res.writeHead(200, {
      'Content-Type': MIME[extname(full).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': full.endsWith('index.html') ? 'no-cache' : 'max-age=31536000, immutable',
    })
    if (req.method === 'HEAD') return res.end()
    createReadStream(full).pipe(res)
  }

  // ── HTTP ──────────────────────────────────────────────────────────────
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://local')
      const p = url.pathname
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS)
        return res.end()
      }
      if (p.startsWith('/rest/v1')) return proxyRest(req, res, p.slice('/rest/v1'.length) + url.search)
      if (p.startsWith('/auth/v1')) return handleAuth(req, res, p.slice('/auth/v1'.length), url)
      if (p.startsWith('/storage/v1')) return handleStorage(req, res, p.slice('/storage/v1'.length))
      if (p.startsWith('/functions/v1/')) return handleFunction(req, res, p.slice('/functions/v1/'.length))
      return serveStatic(req, res, p)
    })().catch((err) => {
      if (!res.headersSent) send(res, 500, { message: String((err as Error).message ?? err) })
      else res.end()
    })
  })

  // ── 실시간 (Realtime 대역: Phoenix 채널 규격 2.0.0) ───────────────────
  type Sub = { ws: WebSocket; joinRef: string | null; private: boolean; canWrite: boolean }
  const topics = new Map<string, Set<Sub>>()
  const wss = new WebSocketServer({ noServer: true })

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://local')
    if (!url.pathname.startsWith('/realtime/v1/websocket') || realtimeBlocked) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  })

  /** 실제 Realtime 과 같은 방식: 그 주제의 메시지를 한 줄 넣어 보고, 그 계정으로 읽히는지(구독)·넣어지는지(보내기) 확인한 뒤 되돌린다 */
  async function channelAccess(claims: Claims, topic: string): Promise<{ read: boolean; write: boolean }> {
    const client = await pool.connect()
    try {
      await client.query('begin')
      const { rows } = await client.query(
        `insert into realtime.messages (topic, extension, private) values ($1, 'broadcast', true) returning id`, [topic])
      await client.query(`set local role ${claims.role === 'authenticated' ? 'authenticated' : 'anon'}`)
      await client.query('select set_config($1, $2, true), set_config($3, $4, true)',
        ['request.jwt.claims', JSON.stringify(claims), 'realtime.topic', topic])
      const read = (await client.query('select 1 from realtime.messages where id = $1', [rows[0].id])).rowCount === 1
      let write = false
      await client.query('savepoint w')
      try {
        await client.query(`insert into realtime.messages (topic, extension, private) values ($1, 'broadcast', true)`, [topic])
        write = true
      } catch {
        await client.query('rollback to savepoint w')
      }
      return { read, write }
    } finally {
      await client.query('rollback').catch(() => {})
      client.release()
    }
  }

  wss.on('connection', (ws: WebSocket) => {
    stats.realtimeConnections++
    const mine = new Map<string, Sub>()
    const reply = (joinRef: string | null, ref: string | null, topic: string, status: 'ok' | 'error', response: unknown) =>
      ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status, response }]))

    ws.on('message', (raw, isBinary) => {
      void (async () => {
        if (isBinary) {
          // 화면이 채널로 보내는 메시지(2.0.0 의 이진 형식). 이 서비스의 화면은 보내지 않는다. 보내도 권한이 없어 버려진다.
          stats.droppedClientBroadcasts++
          return
        }
        const [joinRef, ref, topic, event, payload] = JSON.parse(raw.toString()) as [string | null, string | null, string, string, any]
        if (topic === 'phoenix' && event === 'heartbeat') return reply(null, ref, 'phoenix', 'ok', {})

        const name = topic.replace(/^realtime:/, '')
        if (event === 'phx_join') {
          const isPrivate = payload?.config?.private === true
          let canWrite = !isPrivate
          if (isPrivate) {
            const claims = (await claimsOf(payload?.access_token)) ?? { role: 'anon' }
            const access = await channelAccess(claims, name)
            if (!access.read) {
              stats.rejectedJoins++
              return reply(joinRef, ref, topic, 'error', { reason: `Unauthorized: You do not have permissions to read from this Channel topic: ${name}` })
            }
            canWrite = access.write
          }
          const sub: Sub = { ws, joinRef, private: isPrivate, canWrite }
          mine.set(topic, sub)
          if (!topics.has(name)) topics.set(name, new Set())
          topics.get(name)!.add(sub)
          return reply(joinRef, ref, topic, 'ok', { postgres_changes: [] })
        }
        if (event === 'phx_leave') {
          const sub = mine.get(topic)
          if (sub) {
            topics.get(name)?.delete(sub)
            mine.delete(topic)
          }
          reply(joinRef, ref, topic, 'ok', {})
          return ws.send(JSON.stringify([joinRef, ref, topic, 'phx_close', {}]))
        }
        if (event === 'access_token') return
        if (event === 'broadcast') {
          const sub = mine.get(topic)
          if (!sub || !sub.canWrite) {
            stats.droppedClientBroadcasts++
            return
          }
          for (const other of topics.get(name) ?? []) {
            if (other !== sub && other.private === sub.private && other.ws.readyState === 1) {
              other.ws.send(JSON.stringify([null, null, topic, 'broadcast', payload]))
            }
          }
          if (ref) reply(joinRef, ref, topic, 'ok', {})
          return
        }
        if (ref) reply(joinRef, ref, topic, 'ok', {})
      })().catch(() => {})
    })

    ws.on('close', () => {
      for (const [topic, sub] of mine) topics.get(topic.replace(/^realtime:/, ''))?.delete(sub)
    })
  })

  // DB 가 보낸 신호(realtime.send)를 구독자에게 전달
  await listener.connect()
  await listener.query('listen realtime_broadcast')
  listener.on('notification', (n) => {
    if (!n.payload) return
    const m = JSON.parse(n.payload) as { topic: string; event: string; payload: unknown; private: boolean }
    for (const sub of topics.get(m.topic) ?? []) {
      if (sub.private === m.private && sub.ws.readyState === 1) {
        sub.ws.send(JSON.stringify([null, null, `realtime:${m.topic}`, 'broadcast', { type: 'broadcast', event: m.event, payload: m.payload }]))
        stats.delivered++
      }
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, '127.0.0.1', () => resolve())
  })

  return {
    url: `http://127.0.0.1:${opts.port}`,
    anonKey,
    serviceKey,
    stats,
    dropRealtime() {
      for (const ws of wss.clients) ws.terminate()
    },
    setRealtimeBlocked(blocked: boolean) {
      realtimeBlocked = blocked
    },
    async stop() {
      for (const ws of wss.clients) ws.terminate()
      wss.close()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
      await listener.end().catch(() => {})
      await pool.end().catch(() => {})
    },
  }
}
