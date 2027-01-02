// 권한 표 전체 점검: 손님은 테이블을 못 읽고, 허용 목록의 함수만 실행할 수 있어야 한다.
import { afterAll, describe, expect, it } from 'vitest'
import { closeDb, guest, sql } from './helpers.ts'

afterAll(closeDb)

const PUBLIC_FUNCTIONS = [
  'apply_store', 'guest_delete', 'guest_link_code', 'guest_login', 'guest_logout', 'guest_password', 'guest_signup', 'guest_unlink', 'guest_wallet',
  'public_clock_states', 'public_clocks', 'public_config', 'public_lobby', 'public_pulse', 'public_seats', 'public_store',
  'report_error', 'report_promo', 'server_now', 'track_view',
]
const AUTHENTICATED_FUNCTIONS = [
  'add_clock', 'admin_applications', 'admin_clear_applications', 'admin_clear_errors', 'admin_clocks', 'admin_close_reports', 'admin_create_store', 'admin_errors', 'admin_reports',
  'admin_retire_admin', 'admin_set_application', 'admin_set_promo_blocked', 'admin_set_setting', 'admin_set_user_active', 'admin_sort_break_videos', 'admin_stores',
  'admin_ticket_issue', 'admin_ticket_ledger', 'admin_ticket_members', 'admin_ticket_org_partner', 'admin_ticket_org_save', 'admin_ticket_revoke', 'admin_tickets',
  'admin_update_store', 'admin_usage', 'clock_command', 'create_tournament', 'duplicate_structure', 'duplicate_tournament',
  'group_command', 'import_structure', 'my_context', 'my_storage_usage', 'my_usage', 'repeat_materialize', 'rotate_display_key', 'save_structure',
  'seat_add', 'seat_balance', 'seat_chart', 'seat_clear', 'seat_draw', 'seat_player', 'seat_set_public', 'seat_setup', 'seat_table',
  'shared_structures', 'staff_set_active', 'store_clock', 'store_clocks', 'store_pulse',
  'ticket_desk', 'ticket_enter', 'ticket_entry_cancel', 'ticket_entry_link', 'ticket_member_add', 'ticket_member_remove', 'ticket_member_search', 'ticket_member_update',
  'ticket_send', 'ticket_send_cancel', 'ticket_send_list', 'ticket_setup', 'ticket_wallet_link', 'ticket_wallet_unlink', 'tournament_count', 'update_my_profile',
]

describe('테이블 권한', () => {
  it('모든 테이블에 행 수준 보안이 켜져 있다', async () => {
    const rows = await sql<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)
    expect(rows.map((r) => r.relname)).toEqual([])
  })

  it('손님(anon)은 어떤 테이블·컬럼에도 권한이 없다', async () => {
    const rows = await sql<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
         and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
           or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete')
           or has_any_column_privilege('anon', c.oid, 'select, insert, update'))`)
    expect(rows.map((r) => r.relname)).toEqual([])
  })

  it('손님이 테이블을 직접 읽으면 거절된다', async () => {
    for (const table of ['stores', 'users', 'tournaments', 'tournament_clocks', 'clock_events', 'structures', 'designs', 'videos', 'break_videos', 'promos', 'public_settings']) {
      await expect(guest().q(`select * from public.${table} limit 1`), table).rejects.toThrow(/permission denied/)
    }
  })

  it('운영자 계정의 테이블 권한은 정한 범위뿐이다', async () => {
    const rows = await sql<{ relname: string; privs: string }>(
      `select c.relname,
              concat_ws(',',
                case when has_table_privilege('authenticated', c.oid, 'select') then 'select' end,
                case when has_table_privilege('authenticated', c.oid, 'insert') then 'insert' end,
                case when has_table_privilege('authenticated', c.oid, 'update') then 'update' end,
                case when has_table_privilege('authenticated', c.oid, 'delete') then 'delete' end) as privs
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' order by c.relname`)
    expect(Object.fromEntries(rows.map((r) => [r.relname, r.privs]))).toEqual({
      // 신청·신고·통계·오류 기록은 테이블을 열지 않는다 (함수로만 드나든다)
      client_errors: '', promo_reports: '', rate_hits: '', rate_salt: '', store_applications: '', usage_daily: '',
      // 좌석 배치도 테이블을 열지 않는다 (읽기·쓰기 모두 함수로만)
      seat_players: '', seat_settings: '',
      // 티켓도 테이블을 열지 않는다. 장부(ticket_ledger)는 최고 관리자만 함수로 읽는다
      ticket_entries: '', ticket_ledger: '', ticket_members: '', ticket_sends: '', ticket_stock: '', ticket_orgs: '', ticket_org_stores: '',
      // 손님 계정과 로그인 토큰도 열지 않는다 (guest_* 함수로만 드나든다)
      guest_accounts: '', guest_sessions: '', guest_login_fails: '',
      break_videos: 'select,insert,update,delete',
      clock_events: 'select',
      clock_groups: 'select,insert,update,delete',
      designs: 'select,insert,update,delete',
      multi_layouts: 'select,insert,update,delete',
      // 홍보물은 컬럼 단위로만 만들고 고친다 (관리자가 내린 표시 is_blocked 는 건드릴 수 없다)
      promos: 'select,delete',
      public_settings: 'select',
      stores: 'select',
      structure_levels: 'select,insert,update,delete',
      structures: 'select,insert,update,delete',
      tournament_clocks: 'select,delete',
      tournaments: 'select,insert,update,delete',
      users: 'select',
      // 예전 매장별 영상: 닫았다. 브레이크 영상은 최고 관리자만 관리한다 (break_videos, 행 규칙으로 관리자만)
      videos: '',
    })
  })

  it('운영자가 직접 고칠 수 있는 컬럼은 표시 설정뿐이다', async () => {
    const rows = await sql<{ t: string; c: string }>(
      `select c.relname as t, a.attname as c
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
       where n.nspname = 'public' and c.relname in ('stores', 'tournament_clocks', 'users', 'clock_events', 'promos')
         and has_column_privilege('authenticated', c.oid, a.attnum, 'update')
       order by 1, 2`)
    expect(rows.map((r) => `${r.t}.${r.c}`)).toEqual([
      'promos.body', 'promos.ends_on', 'promos.image_path', 'promos.is_visible', 'promos.link_url', 'promos.sort_order',
      'promos.starts_on', 'promos.title',
      'stores.accent', 'stores.address', 'stores.default_design_id', 'stores.description', 'stores.hours', 'stores.is_listed', 'stores.links',
      'stores.logo_path', 'stores.name', 'stores.phone',
      'tournament_clocks.design_id', 'tournament_clocks.group_id', 'tournament_clocks.is_hidden',
      'tournament_clocks.label', 'tournament_clocks.sort_order',
    ])
  })
})

describe('함수 실행 권한', () => {
  const executable = (role: string, schema: string) => sql<{ proname: string }>(
    `select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = $2 and p.prokind = 'f' and has_function_privilege($1, p.oid, 'execute') order by 1`, [role, schema])

  it('손님은 공개용 함수만 실행할 수 있다', async () => {
    expect((await executable('anon', 'public')).map((r) => r.proname)).toEqual(PUBLIC_FUNCTIONS)
  })

  it('로그인한 계정은 허용 목록의 함수만 실행할 수 있다', async () => {
    expect((await executable('authenticated', 'public')).map((r) => r.proname))
      .toEqual([...PUBLIC_FUNCTIONS, ...AUTHENTICATED_FUNCTIONS].sort())
  })

  it('내부(app) 함수는 정책에 필요한 것만 열려 있다', async () => {
    // url_ok 는 홍보물 링크 제약이 부른다 (제약은 행을 쓰는 계정의 권한으로 함수를 실행한다)
    const expected = ['can_upload', 'current_store_id', 'is_super_admin', 'member_store_id', 'require_store', 'require_super_admin', 'url_ok']
    expect((await executable('anon', 'app')).map((r) => r.proname)).toEqual(expected)
    expect((await executable('authenticated', 'app')).map((r) => r.proname)).toEqual(expected)
  })

  it('소유자 권한으로 도는 함수는 모두 search_path 를 고정했다', async () => {
    const rows = await sql<{ proname: string }>(
      `select n.nspname || '.' || p.proname as proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'app') and p.prosecdef
         and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) as cfg where cfg like 'search_path=%')`)
    expect(rows.map((r) => r.proname)).toEqual([])
  })

  it('손님이 운영자용 함수를 부르면 거절된다', async () => {
    await expect(guest().q(`select public.store_clocks()`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`select public.clock_command(gen_random_uuid(), 'start')`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`select public.admin_stores()`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`select app.clock_apply(gen_random_uuid(), gen_random_uuid(), 'start', null, '{}')`)).rejects.toThrow(/permission denied/)
  })

  it('손님도 서버 시각과 공개 목록은 읽을 수 있다', async () => {
    const now = await guest().rpc<number>('server_now')
    expect(Math.abs(now - Date.now())).toBeLessThan(5000)
    const lobby = await guest().rpc<{ stores: unknown[]; clocks: unknown[]; settings: Record<string, unknown> }>('public_lobby')
    expect(Array.isArray(lobby.stores)).toBe(true)
    expect(lobby.settings).toHaveProperty('site_name')
    expect(lobby.settings).not.toHaveProperty('allow_video_upload')
  })
})
