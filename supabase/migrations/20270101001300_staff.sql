-- 직원 계정.
-- 매장 운영자가 직원 계정을 만들어 클락 진행만 맡긴다.
--
--   직원이 할 수 있는 것 : 우리 매장 클락 보기, 진행 조작(시작·일시정지·레벨 이동·시간 조정·브레이크·종료·되돌리기),
--                          인원 집계(엔트리·탈락·애드온), 운영 기록 읽기, 클락 묶음·멀티 배치 읽기
--   직원이 할 수 없는 것 : 토너먼트·스트럭쳐·디자인·홍보물·매장 설정·직원 계정을 만들거나 고치는 일,
--                          클락 초기화·스트럭쳐 바꾸기·예전 상태로 되살리기, TV 링크 새로 만들기, 파일 올리기
--
-- 기본 거부 방식: 기존 확인 함수(app.current_store_id, app.require_store)는 운영자 전용 그대로 두고,
-- 직원에게 열어 줄 것만 app.member_store_id / app.require_member 로 바꾼다. 새로 만드는 기능은 따로 열지 않는 한 직원에게 닫혀 있다.

-- ── 역할 ────────────────────────────────────────────────────────────────
alter table public.users drop constraint users_role_check;
alter table public.users add constraint users_role_check
  check (role in ('super_admin', 'store_operator', 'store_staff'));
alter table public.users drop constraint users_role_store;
alter table public.users add constraint users_role_store check (
  (role = 'super_admin' and store_id is null) or (role in ('store_operator', 'store_staff') and store_id is not null)
);

-- 운영자 또는 직원의 매장. 계정이나 매장이 비활성이면 null.
create function app.member_store_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.store_id
  from public.users u
  join public.stores s on s.id = u.store_id
  where u.id = (select auth.uid())
    and u.is_active
    and u.role in ('store_operator', 'store_staff')
    and s.is_active
$$;

create function app.require_member() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.member_store_id();
begin
  if v_store is null then
    raise exception 'store account required' using errcode = '42501';
  end if;
  return v_store;
end $$;

-- 최고 관리자가 중지한 계정인지. 관리자가 중지한 직원 계정은 운영자가 다시 켤 수 없다.
alter table public.users add column suspended_by_admin boolean not null default false;

-- 매장당 직원 계정 수 제한 (10명).
-- 같은 숫자가 supabase/functions/admin-users/handler.ts 의 STAFF_LIMIT 와 src/pages/store/Staff.tsx 의 STAFF_LIMIT 에도 있다.
-- 그 둘은 미리 알려 주는 용도이고, 실제로 막는 것은 이 트리거다.
create function app.users_staff_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'store_staff' then
    -- 같은 매장의 동시 추가를 줄 세운다
    perform 1 from public.stores s where s.id = new.store_id for update;
    if (select count(*) from public.users u where u.store_id = new.store_id and u.role = 'store_staff' and u.id <> new.id) >= 10 then
      raise exception 'staff limit reached' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger users_staff_limit before insert or update of role, store_id on public.users
  for each row execute function app.users_staff_limit();

-- ── 직원에게 여는 읽기 ──────────────────────────────────────────────────
create policy events_member_read on public.clock_events for select to authenticated
  using (store_id = (select app.member_store_id()));
create policy clock_groups_member_read on public.clock_groups for select to authenticated
  using (store_id = (select app.member_store_id()));
create policy multi_layouts_member_read on public.multi_layouts for select to authenticated
  using (store_id = (select app.member_store_id()));

-- 운영 채널(우리 매장 변경 신호) 구독
drop policy pc_ops_topic on realtime.messages;
create policy pc_ops_topic on realtime.messages for select to authenticated
  using (
    (select realtime.topic()) = 'ops:' || (select app.member_store_id())::text
  );

-- ── 직원에게 여는 함수 ──────────────────────────────────────────────────
-- 본문은 그대로 두고 첫 확인만 운영자 전용(require_store)에서 매장 계정(require_member)으로 바꾼다.
-- 이 다섯 함수의 실제 본문은 …0400_commands.sql · …1000_prize.sql 의 원문과 이 한 군데가 다르다.
-- 나중에 원문을 복사해 다시 만들면 운영자 전용으로 돌아가므로 tests/db/staff.test.ts 가 이 점을 확인한다.
--
-- store_clocks · store_clock 은 비공개 게임의 TV 열쇠(display_key)도 내려 준다. 직원이 TV 화면과 멀티 클락 창을
-- 열어야 해서 일부러 둔 것이다. 직원 계정을 중지·삭제해도 그 직원이 알던 비공개 TV 링크는 남으므로,
-- 필요하면 운영자가 조작 화면에서 "링크 새로 만들기"를 한다 (직원 계정 화면의 확인 창에서 안내한다).
do $$
declare
  v_name text;
  v_def text;
begin
  foreach v_name in array array['group_command', 'tournament_count', 'store_clocks', 'store_clock', 'store_pulse']
  loop
    select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = v_name;
    if (length(v_def) - length(replace(v_def, 'app.require_store()', ''))) / length('app.require_store()') <> 1 then
      raise exception 'unexpected body: public.%', v_name;
    end if;
    execute replace(v_def, 'app.require_store()', 'app.require_member()');
  end loop;
end $$;

-- 반복 게임 만들기(repeat_materialize)도 직원에게 연다.
-- 운영자가 정해 둔 반복 규칙대로만 만드는 일이고, 운영 화면을 열 때 앞으로 7일치가 만들어진다.
-- 운영자 전용으로 두면 운영자가 일주일 넘게 들어오지 않았을 때 직원에게 오늘 게임이 없고, 직원은 만들 수도 없다.
-- 게임 복제 본문을 매장 id 를 받는 내부 함수(app.duplicate_tournament)로 옮기고,
-- 공개 함수 duplicate_tournament 는 지금처럼 운영자만 부를 수 있게 둔다.
do $$
declare
  v_def text;
  v_head text := 'FUNCTION public.duplicate_tournament(p_id uuid,';
  v_req text := 'v_store uuid := app.require_store();';
  v_call text := 'public.duplicate_tournament(src.id, src.name, d, v_start)';
  n int;
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'duplicate_tournament';
  if (length(v_def) - length(replace(v_def, v_head, ''))) / length(v_head) <> 1
     or (length(v_def) - length(replace(v_def, v_req, ''))) / length(v_req) <> 1 then
    raise exception 'unexpected body: public.duplicate_tournament';
  end if;
  execute replace(replace(v_def, v_head, 'FUNCTION app.duplicate_tournament(p_store uuid, p_id uuid,'), v_req, 'v_store uuid := p_store;');

  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'repeat_materialize';
  if (length(v_def) - length(replace(v_def, v_req, ''))) / length(v_req) <> 1
     or (length(v_def) - length(replace(v_def, v_call, ''))) / length(v_call) <> 1 then
    raise exception 'unexpected body: public.repeat_materialize';
  end if;
  execute replace(replace(v_def, v_req, 'v_store uuid := app.require_member();'), v_call, 'app.duplicate_tournament(v_store, src.id, src.name, d, v_start)');
end $$;

create or replace function public.duplicate_tournament(
  p_id uuid, p_name text, p_event_date date default null, p_start_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return app.duplicate_tournament(app.require_store(), p_id, p_name, p_event_date, p_start_at);
end $$;

-- 클락 조작: 직원은 진행 조작만. 초기화·스트럭쳐 바꾸기·예전 상태로 되살리기는 운영자만.
-- 되돌리기(undo)는 직원도 하지만, 되돌릴 대상이 진행 조작일 때만이다. 그러지 않으면 운영자가 한 스트럭쳐 변경이나
-- 초기화를 직원이 undo 로 취소할 수 있다. 손으로 한 시작을 되돌려 시작 전으로 가는 것은 허용한다(잘못 누른 시작을 바로잡는 일).
create or replace function public.clock_command(
  p_clock_id uuid, p_cmd text, p_expected_version int default null, p_args jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_staff_cmds constant text[] := array[
    'start', 'pause', 'resume', 'goto', 'next', 'prev', 'reset_level', 'adjust', 'break_start', 'break_end', 'finish', 'reopen'
  ];
  v_kind text;
begin
  if app.current_store_id() is null then
    if p_cmd = 'undo' then
      -- 클락을 먼저 잠근다: 아래에서 본 "되돌릴 대상"이 clock_apply 가 되돌리는 것과 같도록 (같은 트랜잭션이라 잠금이 이어진다)
      perform 1 from public.tournament_clocks c where c.id = p_clock_id and c.store_id = v_store for update;
      -- clock_apply 의 undo 가 고르는 것과 같은 기록
      select e.kind into v_kind from public.clock_events e
      where e.clock_id = p_clock_id and e.store_id = v_store and e.undone_at is null and e.before is not null
        and e.kind not in ('undo', 'auto_start')
      order by e.id desc limit 1;
      if found and v_kind <> all (v_staff_cmds) then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
      end if;
    elsif p_cmd is null or p_cmd <> all (v_staff_cmds) then
      return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
  end if;
  return app.clock_apply(p_clock_id, v_store, p_cmd, p_expected_version, p_args);
end $$;

-- 운영 기록의 이름: 직원은 표시 이름을 스스로 바꿀 수 있으므로 아이디를 함께 남긴다 (누가 했는지 섞이지 않게)
do $$
declare
  v_def text;
  v_old text := 'select coalesce(nullif(u.display_name, ''''), u.login_id) into v_actor_name from public.users u where u.id = v_actor;';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname = 'clock_apply';
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'unexpected body: app.clock_apply';
  end if;
  execute replace(v_def, v_old,
    'select case when u.role = ''store_staff'' and u.display_name <> '''' then u.display_name || '' ('' || u.login_id || '')''
                 else coalesce(nullif(u.display_name, ''''), u.login_id) end
     into v_actor_name from public.users u where u.id = v_actor;');
end $$;

-- ── 운영자: 직원 계정 켜고 끄기 (만들기·비밀번호·삭제는 Edge Function admin-users) ──
create function public.staff_set_active(p_user_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
begin
  -- 확인과 변경을 한 문장으로 한다: 최고 관리자가 중지한 계정은 관리자만 다시 켠다.
  -- (먼저 확인하고 따로 바꾸면, 그 사이에 관리자가 중지한 것을 덮어써 켤 수 있다)
  update public.users set is_active = coalesce(p_active, false)
  where id = p_user_id and store_id = v_store and role = 'store_staff'
    and not (coalesce(p_active, false) and suspended_by_admin);
  if not found then
    if exists (select 1 from public.users u where u.id = p_user_id and u.store_id = v_store and u.role = 'store_staff') then
      raise exception 'suspended by admin' using errcode = '42501';
    end if;
    raise exception 'staff not found' using errcode = 'P0002';
  end if;
end $$;

-- ── 최고 관리자: 직원 계정도 켜고 끌 수 있다 ────────────────────────────
create or replace function public.admin_set_user_active(p_user_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  if p_user_id = (select auth.uid()) then
    raise exception 'cannot change own account' using errcode = '22023';
  end if;
  -- 관리자가 중지한 계정이라는 표시를 남긴다 (운영자가 직원 계정을 다시 켜지 못하게). 다시 켜면 지운다.
  update public.users set is_active = coalesce(p_active, false), suspended_by_admin = not coalesce(p_active, false)
  where id = p_user_id and role in ('store_operator', 'store_staff');
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
end $$;

-- 관리자의 매장 목록: 계정마다 역할을 함께 준다
do $$
declare
  v_def text;
  v_old text := '''id'', u.id, ''login_id'', u.login_id,';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'admin_stores';
  if position(v_old in v_def) = 0 then
    raise exception 'unexpected body: public.admin_stores';
  end if;
  execute replace(v_def, v_old, '''id'', u.id, ''role'', u.role, ''login_id'', u.login_id,');
end $$;

-- ── 함수 실행 권한 (새 함수를 목록에 더해 다시 적용) ────────────────────
create or replace function app.apply_function_grants() returns void
language plpgsql set search_path = '' as $$
declare
  f record;
  -- 손님도 실행할 수 있는 함수
  v_public text[] := array[
    'server_now', 'public_config', 'public_lobby', 'public_store', 'public_clocks', 'public_clock_states', 'public_pulse',
    'apply_store', 'report_promo', 'track_view', 'report_error'
  ];
  -- 로그인한 계정만 (함수 안에서 매장·관리자 여부를 다시 확인한다)
  v_authenticated text[] := array[
    'my_context', 'update_my_profile', 'my_storage_usage',
    'clock_command', 'group_command', 'tournament_count', 'create_tournament', 'add_clock', 'duplicate_tournament',
    'store_clocks', 'store_clock', 'store_pulse', 'rotate_display_key', 'save_structure', 'duplicate_structure',
    'repeat_materialize', 'shared_structures', 'import_structure', 'my_usage', 'staff_set_active',
    'admin_create_store', 'admin_update_store', 'admin_stores', 'admin_clocks',
    'admin_set_setting', 'admin_set_user_active', 'admin_set_promo_blocked', 'admin_sort_break_videos',
    'admin_applications', 'admin_set_application', 'admin_clear_applications', 'admin_reports', 'admin_close_reports',
    'admin_usage', 'admin_errors', 'admin_clear_errors', 'admin_retire_admin'
  ];
  -- app 스키마 중 정책·제약·호출자 권한 함수가 부르는 것
  v_app text[] := array['current_store_id', 'member_store_id', 'is_super_admin', 'require_store', 'require_super_admin', 'can_upload', 'url_ok'];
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
