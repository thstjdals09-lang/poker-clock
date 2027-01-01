-- 손님용 공개 함수와 최고 관리자용 함수.

-- ── 손님용: 로그인 없이 실행 ────────────────────────────────────────────
-- 화면 시계를 서버에 맞추는 데 쓴다
create function public.server_now() returns bigint
language sql volatile security definer set search_path = '' as $$
  select app.ms(clock_timestamp())
$$;

create function public.public_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(p.key, p.value), '{}'::jsonb)
  from public.public_settings p
  where p.key in ('site_name', 'notice')
$$;

create function app.store_public_json(s public.stores) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'slug', s.slug, 'name', s.name,
    'description', s.description, 'address', s.address, 'logo_path', s.logo_path,
    'assets_rev', s.assets_rev)
$$;

-- 전체 매장과 지금 보여 줄 토너먼트 목록
create function public.public_lobby() returns jsonb
language sql stable security definer set search_path = '' as $$
  with n as (select app.now_ms_trunc() as now),
  vis as (
    select c, t, s
    from public.tournament_clocks c
    join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
    join public.stores s on s.id = c.store_id
    cross join n
    where app.clock_public_ok(c, t, s) and app.clock_listed_now(c, t, n.now)
  )
  select jsonb_build_object(
    'now_ms', app.ms((select now from n)),
    'settings', public.public_config(),
    'stores', (
      select coalesce(jsonb_agg(app.store_public_json(s) order by s.name), '[]'::jsonb)
      from public.stores s where s.is_active and s.is_listed),
    'clocks', (
      select coalesce(jsonb_agg(app.clock_json(v.c, v.t, v.s, false, false)
               order by (v.t).created_at desc, (v.c).sort_order, (v.c).created_at), '[]'::jsonb)
      from vis v)
  )
$$;

-- 매장 한 곳의 현황
create function public.public_store(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with n as (select app.now_ms_trunc() as now)
  select jsonb_build_object(
    'now_ms', app.ms((select now from n)),
    'store', app.store_public_json(s),
    'clocks', (
      select coalesce(jsonb_agg(app.clock_json(c, t, s, false, false)
               order by t.created_at desc, c.sort_order, c.created_at), '[]'::jsonb)
      from public.tournament_clocks c
      join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
      cross join n
      where c.store_id = s.id and app.clock_public_ok(c, t, s) and app.clock_listed_now(c, t, n.now))
  )
  from public.stores s
  where s.slug = p_slug and s.is_active and s.is_listed
$$;

-- 볼 수 있는 클락인가: 공개된 클락이거나, 링크의 열쇠(display_key)가 맞는 클락. 비활성 매장은 어느 쪽도 안 된다.
create function app.clock_viewable(
  c public.tournament_clocks, t public.tournaments, s public.stores, p_keys jsonb
) returns boolean
language sql immutable set search_path = '' as $$
  select s.is_active and (
    app.clock_public_ok(c, t, s)
    or (p_keys ->> c.id::text) is not distinct from c.display_key
  )
$$;

-- 클락 상세 (디자인·영상 포함). p_keys: {클락id: 열쇠}
create function public.public_clocks(p_ids uuid[], p_keys jsonb default '{}') returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.clock_json(c, t, s, true, false)), '[]'::jsonb)
  from public.tournament_clocks c
  join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
  join public.stores s on s.id = c.store_id
  where c.id = any (p_ids[1:50])
    and app.clock_viewable(c, t, s, coalesce(p_keys, '{}'::jsonb))
$$;

-- 상태만 다시 읽기 (실시간 신호를 받았을 때·주기적 확인)
create function public.public_clock_states(p_ids uuid[], p_keys jsonb default '{}') returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.clock_state_json(c, t, s)), '[]'::jsonb)
  from public.tournament_clocks c
  join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
  join public.stores s on s.id = c.store_id
  where c.id = any (p_ids[1:200])
    and app.clock_viewable(c, t, s, coalesce(p_keys, '{}'::jsonb))
$$;

-- 변경 확인용 작은 값. 화면이 가진 목록과 서버의 목록이 같은지 몇십 바이트로 비교한다.
-- 실시간 신호를 놓쳤을 때를 대비한 주기적 확인이 목록 전체를 내려받지 않게 하려는 것이다 (무료 전송량 절약).
-- [클락 수, id 앞 8자리의 합, version 합, meta_rev 합, 매장 수, assets_rev 합]
--   p_ids 를 주면 그 클락들(열쇠 포함), p_slug 를 주면 그 매장의 목록, 둘 다 없으면 전체 목록.
create function public.public_pulse(p_slug text default null, p_ids uuid[] default null, p_keys jsonb default '{}')
returns jsonb
language sql stable security definer set search_path = '' as $$
  with n as (select app.now_ms_trunc() as now),
  cl as (
    select c.id, c.version, c.meta_rev, s.assets_rev
    from public.tournament_clocks c
    join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
    join public.stores s on s.id = c.store_id
    where p_ids is not null
      and c.id = any (p_ids[1:50]) and app.clock_viewable(c, t, s, coalesce(p_keys, '{}'::jsonb))
    union all
    -- 두 경우를 나눠 두면 id 로 고를 때 기본 키 색인을 쓴다 (한 조건에 섞으면 전체를 훑는다)
    select c.id, c.version, c.meta_rev, s.assets_rev
    from public.tournament_clocks c
    join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
    join public.stores s on s.id = c.store_id
    cross join n
    where p_ids is null
      and app.clock_public_ok(c, t, s) and app.clock_listed_now(c, t, n.now) and (p_slug is null or s.slug = p_slug)
  ),
  st as (
    select s.assets_rev from public.stores s
    where p_ids is null and s.is_active and s.is_listed and (p_slug is null or s.slug = p_slug)
  )
  select jsonb_build_array(
    (select count(*) from cl),
    (select coalesce(sum(app.pulse_id(cl.id)), 0) from cl),
    (select coalesce(sum(cl.version), 0) from cl),
    (select coalesce(sum(cl.meta_rev), 0) from cl),
    (select count(*) from st),
    case when p_ids is null then (select coalesce(sum(st.assets_rev), 0) from st)
         else (select coalesce(sum(cl.assets_rev), 0) from cl) end
  )
$$;

-- ── 새 매장 기본 스트럭쳐 ───────────────────────────────────────────────
create function app.seed_structure(
  p_store uuid, p_name text, p_desc text, p_level_min int, p_break_every int, p_break_min int, p_default boolean
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_pos int := 0;
  v_count int := 0;
  r record;
begin
  insert into public.structures (store_id, name, description, is_default, is_template)
  values (p_store, p_name, p_desc, p_default, true)
  returning id into v_id;

  for r in
    select * from (values
      (1, 100, 200, 0), (2, 200, 300, 0), (3, 200, 400, 0), (4, 300, 600, 0),
      (5, 400, 800, 800), (6, 500, 1000, 1000), (7, 600, 1200, 1200), (8, 800, 1600, 1600),
      (9, 1000, 2000, 2000), (10, 1500, 3000, 3000), (11, 2000, 4000, 4000), (12, 3000, 6000, 6000),
      (13, 4000, 8000, 8000), (14, 5000, 10000, 10000), (15, 6000, 12000, 12000), (16, 8000, 16000, 16000),
      (17, 10000, 20000, 20000), (18, 15000, 30000, 30000), (19, 20000, 40000, 40000), (20, 30000, 60000, 60000)
    ) as b(no, sb, bb, ante) order by no
  loop
    insert into public.structure_levels (structure_id, store_id, position, kind, small_blind, big_blind, ante, duration_sec)
    values (v_id, p_store, v_pos, 'level', r.sb, r.bb, r.ante, p_level_min * 60);
    v_pos := v_pos + 1;
    v_count := v_count + 1;
    if p_break_every > 0 and v_count % p_break_every = 0 and r.no < 20 then
      insert into public.structure_levels (structure_id, store_id, position, kind, duration_sec)
      values (v_id, p_store, v_pos, 'break', p_break_min * 60);
      v_pos := v_pos + 1;
    end if;
  end loop;
  return v_id;
end $$;

create function app.seed_store_defaults(p_store uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.structures where store_id = p_store) then
    return;
  end if;
  perform app.seed_structure(p_store, '기본 20분', '레벨 20분, 4레벨마다 10분 브레이크', 20, 4, 10, true);
  perform app.seed_structure(p_store, '터보 10분', '레벨 10분, 6레벨마다 5분 브레이크', 10, 6, 5, false);
  perform app.seed_structure(p_store, '딥스택 30분', '레벨 30분, 4레벨마다 15분 브레이크', 30, 4, 15, false);
end $$;

-- ── 최고 관리자용 ───────────────────────────────────────────────────────
-- 매장 행 만들기. 로그인 계정은 Edge Function(admin-users)이 이어서 만든다.
create function public.admin_create_store(p_name text, p_slug text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.require_super_admin();
  insert into public.stores (name, slug) values (btrim(p_name), lower(btrim(p_slug))) returning id into v_id;
  perform app.seed_store_defaults(v_id);
  return v_id;
end $$;

-- p: {name, slug, description, address, is_active, is_listed, storage_quota_mb} 중 준 것만 바꾼다
create function public.admin_update_store(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  update public.stores s set
    name = coalesce(btrim(p ->> 'name'), s.name),
    slug = coalesce(lower(btrim(p ->> 'slug')), s.slug),
    description = coalesce(p ->> 'description', s.description),
    address = coalesce(p ->> 'address', s.address),
    is_active = coalesce((p ->> 'is_active')::boolean, s.is_active),
    is_listed = coalesce((p ->> 'is_listed')::boolean, s.is_listed),
    storage_quota_mb = coalesce((p ->> 'storage_quota_mb')::int, s.storage_quota_mb)
  where s.id = p_id;
  if not found then
    raise exception 'store not found' using errcode = 'P0002';
  end if;
end $$;

-- 매장 목록 + 이용 현황
create function public.admin_stores() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := app.now_ms_trunc();
  v_out jsonb;
begin
  perform app.require_super_admin();
  select coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb) into v_out
  from (
    select s.created_at, jsonb_build_object(
      'id', s.id, 'slug', s.slug, 'name', s.name, 'description', s.description, 'address', s.address,
      'logo_path', s.logo_path, 'is_active', s.is_active, 'is_listed', s.is_listed,
      'storage_quota_mb', s.storage_quota_mb, 'created_ms', app.ms(s.created_at),
      'accounts', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', u.id, 'login_id', u.login_id, 'display_name', u.display_name,
          'is_active', u.is_active, 'created_ms', app.ms(u.created_at)) order by u.created_at), '[]'::jsonb)
        from public.users u where u.store_id = s.id),
      'tournaments', (select count(*) from public.tournaments t where t.store_id = s.id),
      'structures', (select count(*) from public.structures x where x.store_id = s.id),
      'designs', (select count(*) from public.designs d where d.store_id = s.id),
      'videos', (select count(*) from public.videos v where v.store_id = s.id),
      'upload_bytes', (select coalesce(sum(v.size_bytes), 0) from public.videos v where v.store_id = s.id),
      'clocks_total', (select count(*) from public.tournament_clocks c where c.store_id = s.id),
      'clocks_live', (
        select count(*) from public.tournament_clocks c
        join public.tournaments t on t.id = c.tournament_id
        where c.store_id = s.id
          and (app.clock_resolve(c, t.start_at, t.auto_start, v_now)).status in ('running', 'paused')
          and app.clock_listed_now(c, t, v_now)),
      'events_30d', (
        select count(*) from public.clock_events e
        where e.store_id = s.id and e.created_at > v_now - interval '30 days'),
      'last_activity_ms', (select app.ms(max(e.created_at)) from public.clock_events e where e.store_id = s.id)
    ) as j
    from public.stores s
  ) x;
  return v_out;
end $$;

-- 관리자가 보는 전체 토너먼트 현황
create function public.admin_clocks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := app.now_ms_trunc();
  v_out jsonb;
begin
  perform app.require_super_admin();
  select coalesce(jsonb_agg(app.clock_json(c, t, s, false, true) order by s.name, t.created_at desc, c.sort_order), '[]'::jsonb)
    into v_out
  from public.tournament_clocks c
  join public.tournaments t on t.id = c.tournament_id
  join public.stores s on s.id = c.store_id
  where t.archived_at is null and app.clock_listed_now(c, t, v_now);
  return v_out;
end $$;

create function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  if p_key not in ('site_name', 'notice', 'allow_video_upload') then
    raise exception 'unknown setting' using errcode = '22023';
  end if;
  insert into public.public_settings (key, value, updated_by)
  values (p_key, p_value, (select auth.uid()))
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;
end $$;

-- 계정 활성/비활성 (로그인 자체를 막는 것은 Edge Function 이 Auth 쪽에도 반영한다)
create function public.admin_set_user_active(p_user_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  if p_user_id = (select auth.uid()) then
    raise exception 'cannot change own account' using errcode = '22023';
  end if;
  update public.users set is_active = p_active where id = p_user_id and role = 'store_operator';
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
end $$;
