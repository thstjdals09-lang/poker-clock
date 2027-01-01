-- 함수 실행 권한.
-- Postgres 는 새 함수를 누구나 실행할 수 있게 만들고, Supabase 는 거기에 anon/authenticated 권한까지 더한다.
-- 그래서 전부 걷어 낸 뒤 허용 목록만 다시 준다. 함수를 추가하는 마이그레이션은 끝에서 app.apply_function_grants() 를 다시 부른다.
-- tests/db/privileges.test.ts 가 이 목록과 실제 권한이 같은지 확인한다.
-- 목록에 없는 public 함수가 있으면 일부러 실패한다 (권한을 정하지 않은 함수가 열린 채 배포되지 않게).
-- 그래서 이 서비스 전용의 새 Supabase 프로젝트에만 적용한다.

create function app.apply_function_grants() returns void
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
    'admin_set_setting', 'admin_set_user_active'
  ];
  -- app 스키마 중 정책·호출자 권한 함수가 부르는 것
  v_app text[] := array['current_store_id', 'is_super_admin', 'require_store', 'require_super_admin', 'can_upload'];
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
