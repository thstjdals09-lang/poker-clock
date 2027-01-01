-- 권한 규칙.
--   손님(anon)      : 테이블 권한 없음. 공개용 함수만 실행한다 (…_api.sql 마지막의 허용 목록).
--   운영자          : 자기 매장(store_id)의 행만 읽고 쓴다.
--   최고 관리자     : 전체 읽기. 매장·계정 변경은 관리자용 함수로만 한다.
-- 계정이나 매장이 비활성화되면 로그인 토큰이 남아 있어도 아래 함수가 null/false 를 돌려주어 즉시 막힌다.

-- ── 현재 로그인 계정 확인 ───────────────────────────────────────────────
create function app.current_store_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.store_id
  from public.users u
  join public.stores s on s.id = u.store_id
  where u.id = (select auth.uid())
    and u.is_active
    and u.role = 'store_operator'
    and s.is_active
$$;

create function app.is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.users u
    where u.id = (select auth.uid()) and u.is_active and u.role = 'super_admin'
  )
$$;

-- 매장 운영자가 아니면 예외. 운영자용 함수의 첫 줄에서 부른다.
create function app.require_store() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.current_store_id();
begin
  if v_store is null then
    raise exception 'store operator required' using errcode = '42501';
  end if;
  return v_store;
end $$;

create function app.require_super_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_super_admin() then
    raise exception 'super admin required' using errcode = '42501';
  end if;
end $$;

grant usage on schema app to authenticated, anon, service_role;

-- ── 행 수준 보안 ────────────────────────────────────────────────────────
alter table public.stores            enable row level security;
alter table public.users             enable row level security;
alter table public.videos            enable row level security;
alter table public.designs           enable row level security;
alter table public.structures        enable row level security;
alter table public.structure_levels  enable row level security;
alter table public.tournaments       enable row level security;
alter table public.clock_groups      enable row level security;
alter table public.tournament_clocks enable row level security;
alter table public.clock_events      enable row level security;
alter table public.multi_layouts     enable row level security;
alter table public.public_settings   enable row level security;

-- 매장: 자기 매장만 보고, 일부 컬럼만 고친다 (컬럼 제한은 아래 grant 에서)
create policy stores_select on public.stores for select to authenticated
  using (id = (select app.current_store_id()) or (select app.is_super_admin()));
create policy stores_update_own on public.stores for update to authenticated
  using (id = (select app.current_store_id()))
  with check (id = (select app.current_store_id()));

-- 계정: 자기 매장 계정 목록 조회만. 변경은 관리자용 함수·Edge Function 으로만.
create policy users_select on public.users for select to authenticated
  using (
    id = (select auth.uid())
    or store_id = (select app.current_store_id())
    or (select app.is_super_admin())
  );

-- 매장 소유 테이블 공통: 자기 매장 행만 전부 가능, 관리자는 읽기만
do $$
declare
  t text;
begin
  foreach t in array array['videos', 'designs', 'structures', 'structure_levels', 'tournaments', 'clock_groups', 'multi_layouts']
  loop
    execute format(
      'create policy %1$s_own on public.%1$I for all to authenticated
         using (store_id = (select app.current_store_id()))
         with check (store_id = (select app.current_store_id()))', t);
    execute format(
      'create policy %1$s_admin_read on public.%1$I for select to authenticated
         using ((select app.is_super_admin()))', t);
  end loop;
end $$;

-- 클락: 읽기·표시 설정 수정·삭제만 직접. 만들기와 상태 변경은 함수로만 (insert 권한 없음, 상태 컬럼 update 권한 없음)
create policy clocks_select on public.tournament_clocks for select to authenticated
  using (store_id = (select app.current_store_id()) or (select app.is_super_admin()));
create policy clocks_update_own on public.tournament_clocks for update to authenticated
  using (store_id = (select app.current_store_id()))
  with check (store_id = (select app.current_store_id()));
create policy clocks_delete_own on public.tournament_clocks for delete to authenticated
  using (store_id = (select app.current_store_id()));

-- 운영 기록: 읽기만
create policy events_select on public.clock_events for select to authenticated
  using (store_id = (select app.current_store_id()) or (select app.is_super_admin()));

-- 서비스 설정: 로그인한 계정은 읽기만 (손님은 public_config 함수로). 변경은 admin_set_setting.
create policy settings_select on public.public_settings for select to authenticated using (true);

-- ── 테이블 권한 ─────────────────────────────────────────────────────────
-- Supabase 는 새 테이블에 anon/authenticated 권한을 자동으로 주므로 전부 걷어 내고 필요한 것만 다시 준다.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.stores to authenticated;
grant update (name, description, address, logo_path, is_listed, default_design_id) on public.stores to authenticated;

grant select on public.users to authenticated;

grant select, insert, update, delete on
  public.videos, public.designs, public.structures, public.structure_levels,
  public.tournaments, public.clock_groups, public.multi_layouts
  to authenticated;

grant select, delete on public.tournament_clocks to authenticated;
grant update (label, group_id, design_id, sort_order, is_hidden) on public.tournament_clocks to authenticated;

grant select on public.clock_events to authenticated;
grant select on public.public_settings to authenticated;

-- 이후 마이그레이션에서 만드는 테이블도 닫힌 상태로 시작한다
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
