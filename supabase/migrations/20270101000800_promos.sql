-- 손님 화면용 매장 안내 정보(전화·영업 시간·링크)와 홍보물.
--   매장 운영자 : 자기 매장의 안내 정보와 홍보물만 만들고 고친다.
--   손님        : 공개 함수(public_lobby / public_store)가 골라 주는 것만 본다. 숨긴 것·기간 밖·관리자가 내린 것은 내려가지 않는다.
--   최고 관리자 : 전체 읽기, 부적절한 홍보물 내리기(admin_set_promo_blocked).

-- ── 매장 안내 정보 ──────────────────────────────────────────────────────
alter table public.stores
  add column phone text not null default '' check (char_length(phone) <= 40),
  add column hours text not null default '' check (char_length(hours) <= 300),
  add column links jsonb not null default '[]'::jsonb;   -- [{label, url}] 최대 6개

-- 링크 주소는 http(s) 만 받는다 (javascript: 같은 주소가 손님 화면의 링크가 되지 않게)
create function app.url_ok(p text) returns boolean
language sql immutable set search_path = '' as $$
  select p is not null and char_length(p) <= 300 and p ~* '^https?://[^\s"<>]+$'
$$;

create function app.stores_validate() returns trigger
language plpgsql set search_path = '' as $$
declare
  e jsonb;
begin
  if jsonb_typeof(new.links) is distinct from 'array' or jsonb_array_length(new.links) > 6 then
    raise exception 'links must be an array of at most 6 items' using errcode = '23514';
  end if;
  for e in select jsonb_array_elements(new.links) loop
    if jsonb_typeof(e) is distinct from 'object'
       or (select count(*) from jsonb_object_keys(e) k where k not in ('label', 'url')) > 0
       or jsonb_typeof(e -> 'label') is distinct from 'string'
       or jsonb_typeof(e -> 'url') is distinct from 'string'
       or char_length(btrim(e ->> 'label')) not between 1 and 20
       or not app.url_ok(e ->> 'url') then
      raise exception 'invalid link' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;

create trigger validate before insert or update of links on public.stores
  for each row execute function app.stores_validate();

grant update (phone, hours, links) on public.stores to authenticated;

-- 안내 정보가 바뀌어도 화면이 다시 읽게 한다 (기존 함수에 전화·영업 시간·링크를 더했다)
create or replace function app.stores_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.name, old.slug, old.description, old.address, old.logo_path, old.default_design_id, old.is_active, old.is_listed,
      old.phone, old.hours, old.links)
     is distinct from
     (new.name, new.slug, new.description, new.address, new.logo_path, new.default_design_id, new.is_active, new.is_listed,
      new.phone, new.hours, new.links)
     and new.assets_rev = old.assets_rev then
    new.assets_rev := old.assets_rev + 1;
  end if;
  return new;
end $$;

-- ── 홍보물 ──────────────────────────────────────────────────────────────
create table public.promos (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 60),
  body text not null default '' check (char_length(body) <= 1000),
  -- 자기 매장 폴더에 올린 홍보물 이미지만 (다른 매장의 파일이나 바깥 주소를 가리킬 수 없다)
  image_path text check (image_path is null or image_path ~ '^[0-9a-f-]{36}/promo-[0-9a-z-]{1,40}\.(png|jpg|webp|gif)$'),
  link_url text not null default '' check (link_url = '' or app.url_ok(link_url)),
  starts_on date,   -- 이 날부터 보인다 (없으면 바로)
  ends_on date,     -- 이 날까지 보인다 (없으면 계속)
  is_visible boolean not null default true,    -- 매장이 켜고 끈다
  is_blocked boolean not null default false,   -- 서비스 관리자가 내렸다 (매장은 바꿀 수 없다)
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (image_path is null or starts_with(image_path, store_id::text || '/')),
  check (starts_on is null or ends_on is null or ends_on >= starts_on)
);
create index promos_store on public.promos (store_id, sort_order, created_at desc);

create trigger touch before update on public.promos for each row execute function app.touch_updated_at();

-- 매장당 30개까지
create function app.promos_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.promos p where p.store_id = new.store_id) >= 30 then
    raise exception 'promo limit reached' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger cap before insert on public.promos
  for each row execute function app.promos_limit();

-- 홍보물이 바뀌면 그 매장의 손님 화면과 전체 목록이 다시 읽게 한다
create function app.promos_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid;
begin
  if tg_op = 'DELETE' then v_store := old.store_id; else v_store := new.store_id; end if;
  update public.stores s set assets_rev = s.assets_rev + 1 where s.id = v_store;   -- store:{id} 에 refresh 가 나간다
  perform app.signal('lobby', 'refresh', '{}'::jsonb);
  perform app.signal('ops:' || v_store, 'change', jsonb_build_object('t', 'promos'));
  return null;
end $$;

create trigger changed after insert or update or delete on public.promos
  for each row execute function app.promos_changed();

alter table public.promos enable row level security;

create policy promos_own on public.promos for all to authenticated
  using (store_id = (select app.current_store_id()))
  with check (store_id = (select app.current_store_id()));
create policy promos_admin_read on public.promos for select to authenticated
  using ((select app.is_super_admin()));

-- is_blocked 는 줄 수도 바꿀 수도 없다. store_id 는 만들 때만.
grant select, delete on public.promos to authenticated;
grant insert (store_id, title, body, image_path, link_url, starts_on, ends_on, is_visible, sort_order) on public.promos to authenticated;
grant update (title, body, image_path, link_url, starts_on, ends_on, is_visible, sort_order) on public.promos to authenticated;

-- ── 손님에게 내려가는 값 ────────────────────────────────────────────────
-- 기간은 날짜 단위이고 한국 시간 기준이다
create function app.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Seoul')::date
$$;

create function app.promo_live(p public.promos, p_today date) returns boolean
language sql immutable set search_path = '' as $$
  select p.is_visible and not p.is_blocked
     and (p.starts_on is null or p.starts_on <= p_today)
     and (p.ends_on is null or p.ends_on >= p_today)
$$;

create function app.promo_json(p public.promos) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'store_id', p.store_id, 'title', p.title, 'body', p.body,
    'image_path', p.image_path, 'link_url', p.link_url, 'starts_on', p.starts_on, 'ends_on', p.ends_on)
$$;

create or replace function app.store_public_json(s public.stores) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'slug', s.slug, 'name', s.name,
    'description', s.description, 'address', s.address, 'logo_path', s.logo_path,
    'phone', s.phone, 'hours', s.hours, 'links', s.links,
    'assets_rev', s.assets_rev)
$$;

-- 전체 매장, 지금 보여 줄 토너먼트, 지금 보여 줄 홍보물.
-- 홍보물은 매장마다 앞의 6개까지만 싣고(한 매장이 많이 올려 전체 목록을 독차지하지 못하게),
-- 매장들의 첫 번째 것 → 두 번째 것 … 순서로 섞어 60개까지 내려 준다. 매장의 전부는 매장 화면(public_store)에 있다.
create or replace function public.public_lobby() returns jsonb
language sql stable security definer set search_path = '' as $$
  with n as (select app.now_ms_trunc() as now, app.today() as today),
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
      select coalesce(jsonb_agg(
        app.store_public_json(s) || jsonb_build_object('promo_count', (
          select count(*) from public.promos p where p.store_id = s.id and app.promo_live(p, (select today from n))))
        order by s.name), '[]'::jsonb)
      from public.stores s where s.is_active and s.is_listed),
    'promos', (
      select coalesce(jsonb_agg(app.promo_json(p) order by r.rn, r.created_at desc, r.id), '[]'::jsonb)
      from (
        select x.id, x.rn, x.created_at
        from (
          select q.id, q.created_at,
                 row_number() over (partition by q.store_id order by q.sort_order, q.created_at desc, q.id) as rn
          from public.promos q
          join public.stores s on s.id = q.store_id
          where s.is_active and s.is_listed and app.promo_live(q, (select today from n))
        ) x
        where x.rn <= 6
        order by x.rn, x.created_at desc, x.id
        limit 60
      ) r
      join public.promos p on p.id = r.id),
    'clocks', (
      select coalesce(jsonb_agg(app.clock_json(v.c, v.t, v.s, false, false)
               order by (v.t).created_at desc, (v.c).sort_order, (v.c).created_at), '[]'::jsonb)
      from vis v)
  )
$$;

-- 매장 한 곳: 안내 정보 + 게임 + 홍보물(매장이 정한 순서)
create or replace function public.public_store(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with n as (select app.now_ms_trunc() as now, app.today() as today)
  select jsonb_build_object(
    'now_ms', app.ms((select now from n)),
    'store', app.store_public_json(s),
    'promos', (
      select coalesce(jsonb_agg(app.promo_json(p) order by p.sort_order, p.created_at desc, p.id), '[]'::jsonb)
      from public.promos p
      where p.store_id = s.id and app.promo_live(p, (select today from n))),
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

-- 운영 화면의 매장 정보에도 안내 정보를 싣는다
create or replace function public.my_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user', jsonb_build_object(
      'id', u.id, 'login_id', u.login_id, 'role', u.role, 'display_name', u.display_name),
    'active', u.is_active and (u.role = 'super_admin' or coalesce(s.is_active, false)),
    'store', case when s.id is null then null else jsonb_build_object(
      'id', s.id, 'slug', s.slug, 'name', s.name, 'description', s.description, 'address', s.address,
      'phone', s.phone, 'hours', s.hours, 'links', s.links,
      'logo_path', s.logo_path, 'is_active', s.is_active, 'is_listed', s.is_listed,
      'default_design_id', s.default_design_id, 'storage_quota_mb', s.storage_quota_mb) end
  )
  from public.users u
  left join public.stores s on s.id = u.store_id
  where u.id = (select auth.uid())
$$;

-- ── 최고 관리자: 홍보물 내리기·되살리기 ─────────────────────────────────
create function public.admin_set_promo_blocked(p_id uuid, p_blocked boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  update public.promos set is_blocked = coalesce(p_blocked, false) where id = p_id;
  if not found then
    raise exception 'promo not found' using errcode = 'P0002';
  end if;
end $$;

-- ── 함수 실행 권한 (새 함수를 목록에 더해 다시 적용) ────────────────────
create or replace function app.apply_function_grants() returns void
language plpgsql set search_path = '' as $$
declare
  f record;
  -- 손님도 실행할 수 있는 함수
  v_public text[] := array[
    'server_now', 'public_config', 'public_lobby', 'public_store', 'public_clocks', 'public_clock_states', 'public_pulse'
  ];
  -- 로그인한 계정만 (함수 안에서 매장·관리자 여부를 다시 확인한다)
  v_authenticated text[] := array[
    'my_context', 'update_my_profile', 'my_storage_usage',
    'clock_command', 'group_command', 'create_tournament', 'add_clock', 'duplicate_tournament',
    'store_clocks', 'store_clock', 'store_pulse', 'rotate_display_key', 'save_structure', 'duplicate_structure',
    'admin_create_store', 'admin_update_store', 'admin_stores', 'admin_clocks',
    'admin_set_setting', 'admin_set_user_active', 'admin_set_promo_blocked'
  ];
  -- app 스키마 중 정책·제약·호출자 권한 함수가 부르는 것
  v_app text[] := array['current_store_id', 'is_super_admin', 'require_store', 'require_super_admin', 'can_upload', 'url_ok'];
begin
  for f in
    select p.oid::regprocedure as sig, n.nspname, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and p.prokind = 'f'
      -- 확장 기능이 만든 함수는 건드리지 않는다
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then
      if f.proname = any (v_public) then
        execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
      elsif f.proname = any (v_authenticated) then
        execute format('grant execute on function %s to authenticated, service_role', f.sig);
      else
        raise exception 'function public.% is not in the grant list', f.proname;
      end if;
    elsif f.proname = any (v_app) then
      execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
    end if;
  end loop;
end $$;

select app.apply_function_grants();
