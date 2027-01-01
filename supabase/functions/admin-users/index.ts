// Supabase Edge Function 진입점 (Deno). 로직은 handler.ts 에 있다.
import { createClient } from '@supabase/supabase-js'
import { DEFAULT_LOGIN_EMAIL_DOMAIN } from '../_shared/login-id.ts'
import { handleAdminUsers } from './handler.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { ok: false, error: 'method', message: 'POST only' })

  const authorization = req.headers.get('Authorization') ?? ''
  if (!authorization.startsWith('Bearer ')) {
    return json(401, { ok: false, error: 'unauthorized', message: '로그인이 필요합니다.' })
  }

  const url = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json(400, { ok: false, error: 'bad_json', message: '요청 형식이 잘못되었습니다.' })
  }

  try {
    const result = await handleAdminUsers(body, {
      caller, service, emailDomain: Deno.env.get('LOGIN_EMAIL_DOMAIN') ?? DEFAULT_LOGIN_EMAIL_DOMAIN,
    })
    return json(result.status, result.body)
  } catch (err) {
    console.error(err)
    return json(500, { ok: false, error: 'server_error', message: '처리 중 오류가 발생했습니다.' })
  }
})
