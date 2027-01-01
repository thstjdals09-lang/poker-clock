-- 진행 숫자(엔트리·탈락·애드온)와 프라이즈(바이인·개런티·입상 비율).
-- 화면은 이 값들로 남은 인원·평균 스택·프라이즈 풀·오버레이를 계산한다 (src/engine/prize.ts).
-- 금액의 단위는 매장이 적는 글자(prize_unit: "P", "포인트", "만원" 등)이고 서버는 숫자만 다룬다.

alter table public.tournaments
  add column busts int not null default 0 check (busts between 0 and 100000),
  add column addons int not null default 0 check (addons between 0 and 100000),
  add column addon_chips bigint check (addon_chips is null or addon_chips between 0 and 100000000000),
  add column buy_in bigint check (buy_in is null or buy_in between 0 and 1000000000000),
  add column addon_price bigint check (addon_price is null or addon_price between 0 and 1000000000000),
  add column guarantee bigint check (guarantee is null or guarantee between 0 and 1000000000000000),
  add column prize_unit text not null default '' check (char_length(prize_unit) <= 8),
  -- 입상 비율(%): [50, 30, 20] 처럼 1등부터
  add column payouts jsonb not null default '[]'
    check (jsonb_typeof(payouts) = 'array' and jsonb_array_length(payouts) <= 50 and pg_column_size(payouts) < 2000),
  add constraint tournaments_busts_le_entries check (busts <= coalesce(entries, 0));

-- 입상 비율은 0 보다 크고 100 이하인 숫자이고 합이 100 을 넘지 않는다
create function app.tournaments_validate() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_sum numeric := 0;
  e jsonb;
begin
  for e in select value from jsonb_array_elements(new.payouts) loop
    if jsonb_typeof(e) <> 'number' or (e #>> '{}')::numeric <= 0 or (e #>> '{}')::numeric > 100 then
      raise exception 'payouts must be percentages' using errcode = '22023';
    end if;
    v_sum := v_sum + (e #>> '{}')::numeric;
  end loop;
  if v_sum > 100.0001 then
    raise exception 'payouts exceed 100' using errcode = '22023';
  end if;
  new.prize_unit := btrim(new.prize_unit);
  return new;
end $$;

create trigger validate before insert or update of payouts, prize_unit on public.tournaments
  for each row execute function app.tournaments_validate();

-- ── 진행 숫자 올리고 내리기 ─────────────────────────────────────────────
-- 조작 화면의 +1 / −1 버튼. 두 사람이 동시에 눌러도 어긋나지 않게 서버에서 더한다.
-- p_field: entries(엔트리) · busts(탈락) · addons(애드온)
create function public.tournament_count(p_tournament_id uuid, p_field text, p_delta int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  t public.tournaments;
  v_entries int;
  v_busts int;
  v_addons int;
begin
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000 then
    raise exception 'bad delta' using errcode = '22023';
  end if;
  select * into t from public.tournaments x where x.id = p_tournament_id and x.store_id = v_store for update;
  if not found then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;
  v_entries := coalesce(t.entries, 0);
  v_busts := t.busts;
  v_addons := t.addons;
  if p_field = 'entries' then
    v_entries := v_entries + p_delta;
  elsif p_field = 'busts' then
    v_busts := v_busts + p_delta;
  elsif p_field = 'addons' then
    v_addons := v_addons + p_delta;
  else
    raise exception 'unknown field' using errcode = '22023';
  end if;
  -- 범위를 벗어나면 바꾸지 않는다 (0 아래로, 남은 인원이 0 아래로)
  if v_entries < 0 or v_entries > 100000 or v_busts < 0 or v_busts > v_entries or v_addons < 0 or v_addons > 100000 then
    return jsonb_build_object('ok', false, 'error', 'out_of_range',
      'entries', t.entries, 'busts', t.busts, 'addons', t.addons);
  end if;
  update public.tournaments x set entries = v_entries, busts = v_busts, addons = v_addons
  where x.id = t.id;
  return jsonb_build_object('ok', true, 'entries', v_entries, 'busts', v_busts, 'addons', v_addons);
end $$;

-- ── 클락 정보에 진행 숫자와 프라이즈 넣기 ───────────────────────────────
create or replace function app.clock_json(
  c public.tournament_clocks, t public.tournaments, s public.stores, p_detail boolean, p_private boolean
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select
    app.clock_state_json(c, t, s)
    || jsonb_build_object(
      'store_id', c.store_id,
      'tournament_id', c.tournament_id,
      'name', t.name,
      'label', c.label,
      'description', t.description,
      'logo_path', t.logo_path,
      'event_date', t.event_date,
      'entries', t.entries,
      'starting_chips', t.starting_chips,
      'reg_close_level', t.reg_close_level,
      'reg_close_after_break', t.reg_close_after_break,
      'is_public', t.is_public,
      'sort_order', c.sort_order,
      'created_ms', app.ms(c.created_at),
      'store', jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'logo_path', s.logo_path),
      'structure_name', c.structure_name,
      'timeline', c.timeline,
      'auto_advance', c.auto_advance,
      'allow_manual', c.allow_manual,
      'after_last', c.after_last
    )
    || jsonb_build_object(
      'busts', t.busts,
      'addons', t.addons,
      'addon_chips', t.addon_chips,
      'buy_in', t.buy_in,
      'addon_price', t.addon_price,
      'guarantee', t.guarantee,
      'prize_unit', t.prize_unit,
      'payouts', t.payouts
    )
    || case when p_detail then jsonb_build_object(
      'design', app.design_for(c, t, s),
      'break_video', t.break_video,
      'videos', app.videos_for(c, t)
    ) else '{}'::jsonb end
    || case when p_private then jsonb_build_object(
      'display_key', c.display_key,
      'is_hidden', c.is_hidden,
      'group_id', c.group_id,
      'design_id', c.design_id,
      'archived', t.archived_at is not null,
      'updated_ms', app.ms(c.updated_at)
    ) else '{}'::jsonb end
$$;

-- ── 만들기·복제에 프라이즈 설정 포함 ────────────────────────────────────
create or replace function public.create_tournament(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_id uuid;
  v_clock uuid;
  v_structure uuid := nullif(p ->> 'structure_id', '')::uuid;
begin
  if v_structure is null then
    select x.id into v_structure from public.structures x where x.store_id = v_store and x.is_default;
  end if;
  insert into public.tournaments (
    store_id, name, description, logo_path, event_date, start_at, auto_start, entries, starting_chips,
    structure_id, design_id, design_config, break_video, is_public, reg_close_level, reg_close_after_break,
    addon_chips, buy_in, addon_price, guarantee, prize_unit, payouts
  ) values (
    v_store,
    p ->> 'name',
    coalesce(p ->> 'description', ''),
    nullif(p ->> 'logo_path', ''),
    nullif(p ->> 'event_date', '')::date,
    nullif(p ->> 'start_at', '')::timestamptz,
    coalesce((p ->> 'auto_start')::boolean, false),
    nullif(p ->> 'entries', '')::int,
    nullif(p ->> 'starting_chips', '')::bigint,
    v_structure,
    nullif(p ->> 'design_id', '')::uuid,
    case when jsonb_typeof(p -> 'design_config') = 'object' then p -> 'design_config' end,
    case when jsonb_typeof(p -> 'break_video') = 'object' then p -> 'break_video' else '{"mode":"none"}'::jsonb end,
    coalesce((p ->> 'is_public')::boolean, true),
    nullif(p ->> 'reg_close_level', '')::int,
    coalesce((p ->> 'reg_close_after_break')::boolean, false),
    nullif(p ->> 'addon_chips', '')::bigint,
    nullif(p ->> 'buy_in', '')::bigint,
    nullif(p ->> 'addon_price', '')::bigint,
    nullif(p ->> 'guarantee', '')::bigint,
    coalesce(p ->> 'prize_unit', ''),
    case when jsonb_typeof(p -> 'payouts') = 'array' then p -> 'payouts' else '[]'::jsonb end
  ) returning id into v_id;

  v_clock := app.clock_insert(v_store, v_id, coalesce(p ->> 'clock_label', ''), v_structure);
  return jsonb_build_object('tournament_id', v_id, 'clock_id', v_clock);
end $$;

-- 복제: 프라이즈 설정은 가져오고, 진행 숫자(엔트리·탈락·애드온)는 새 게임이므로 처음으로
create or replace function public.duplicate_tournament(
  p_id uuid, p_name text, p_event_date date default null, p_start_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_new uuid;
  v_first uuid;
  v_actor uuid := (select auth.uid());
begin
  insert into public.tournaments (
    store_id, name, description, logo_path, event_date, start_at, auto_start, entries, starting_chips,
    structure_id, design_id, design_config, break_video, is_public, reg_close_level, reg_close_after_break,
    addon_chips, buy_in, addon_price, guarantee, prize_unit, payouts
  )
  select v_store, p_name, t.description, t.logo_path, p_event_date, p_start_at,
         (t.auto_start and p_start_at is not null), null, t.starting_chips,
         t.structure_id, t.design_id, t.design_config, t.break_video, t.is_public, t.reg_close_level, t.reg_close_after_break,
         t.addon_chips, t.buy_in, t.addon_price, t.guarantee, t.prize_unit, t.payouts
  from public.tournaments t where t.id = p_id and t.store_id = v_store
  returning id into v_new;
  if v_new is null then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;

  insert into public.tournament_clocks (
    store_id, tournament_id, label, design_id, sort_order, is_hidden,
    structure_name, timeline, auto_advance, allow_manual, after_last, updated_by
  )
  select v_store, v_new, x.label, x.design_id, x.sort_order, x.is_hidden,
         x.structure_name, x.timeline, x.auto_advance, x.allow_manual, x.after_last, v_actor
  from public.tournament_clocks x
  where x.tournament_id = p_id and x.store_id = v_store
  order by x.sort_order, x.created_at;

  if not exists (select 1 from public.tournament_clocks x where x.tournament_id = v_new) then
    perform app.clock_insert(v_store, v_new, '', (select t.structure_id from public.tournaments t where t.id = v_new));
  end if;

  insert into public.clock_events (store_id, clock_id, tournament_id, actor_id, kind, detail)
  select v_store, x.id, v_new, v_actor, 'create', jsonb_build_object('copied_from', p_id)
  from public.tournament_clocks x where x.tournament_id = v_new
    and not exists (select 1 from public.clock_events e where e.clock_id = x.id);

  select x.id into v_first from public.tournament_clocks x
  where x.tournament_id = v_new order by x.sort_order, x.created_at limit 1;
  return jsonb_build_object('tournament_id', v_new, 'clock_id', v_first);
end $$;

-- ── 함수 실행 권한 목록에 새 함수 추가 ──────────────────────────────────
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
    'clock_command', 'group_command', 'tournament_count', 'create_tournament', 'add_clock', 'duplicate_tournament',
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
