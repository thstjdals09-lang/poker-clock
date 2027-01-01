-- 브레이크 영상은 최고 관리자만 관리한다 (사용자 결정, 2027-01-01).
--   관리자가 등록한 영상이 모든 매장의 브레이크에 나온다. 매장은 영상을 등록하거나, 고르거나, 끌 수 없다.
--   예전: 매장마다 영상을 등록하고(videos), 게임마다(tournaments.break_video) · 브레이크마다(structure_levels.video_id) 골랐다.
--   예전 테이블과 컬럼은 남겨 두되 닫는다: 읽는 쪽(app.videos_for, app.clock_json)이 더 이상 보지 않는다.

-- ── 1. 관리자의 영상 목록 ───────────────────────────────────────────────
create table public.break_videos (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  source text not null check (source in ('youtube', 'upload')),
  youtube_id text,
  storage_path text,
  thumbnail_path text,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  is_enabled boolean not null default true,
  sort_order int not null default 0,   -- 작은 것부터 튼다
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint break_videos_source check (
    (source = 'youtube' and youtube_id is not null and youtube_id ~ '^[A-Za-z0-9_-]{11}$' and storage_path is null)
    or (source = 'upload' and youtube_id is null and storage_path is not null and storage_path ~ '^admin/video-[0-9a-z-]{1,40}\.(mp4|webm)$')
  ),
  -- 파일은 관리자 폴더(admin/) 안의 것만 가리킨다
  constraint break_videos_thumb check (thumbnail_path is null or thumbnail_path ~ '^admin/[0-9a-z-]{1,60}\.(png|jpg|webp|gif)$')
);
create trigger touch before update on public.break_videos for each row execute function app.touch_updated_at();

alter table public.break_videos enable row level security;
-- 최고 관리자만 읽고 쓴다. 매장과 손님은 클락 화면의 함수가 내려 주는 목록으로만 본다.
create policy break_videos_admin on public.break_videos for all to authenticated
  using ((select app.is_super_admin()))
  with check ((select app.is_super_admin()));
grant select, insert, update, delete on public.break_videos to authenticated;

-- ── 2. 트는 방법 (서비스 설정 break_video) ──────────────────────────────
--   mode: none(틀지 않음) · sequence(브레이크마다 차례로) · random(브레이크마다 무작위)
insert into public.public_settings (key, value)
values ('break_video', '{"mode":"sequence","loop":true,"autoplay":true,"sound":false}')
on conflict (key) do nothing;
-- 매장의 영상 파일 올리기를 켜고 끄던 설정은 쓸모가 없어졌다
delete from public.public_settings where key = 'allow_video_upload';

-- 클락 화면이 받는 값. 예전에 게임마다 있던 설정과 같은 모양이라 화면의 재생 부분은 그대로 쓴다.
create function app.break_video_setting() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode', case when s.v ->> 'mode' in ('none', 'sequence', 'random') then s.v ->> 'mode' else 'sequence' end,
    'ids', (select coalesce(jsonb_agg(b.id order by b.sort_order, b.created_at, b.id), '[]'::jsonb)
            from (select x.id, x.sort_order, x.created_at from public.break_videos x
                  where x.is_enabled order by x.sort_order, x.created_at, x.id limit 20) b),
    'loop', case when jsonb_typeof(s.v -> 'loop') = 'boolean' then (s.v -> 'loop')::boolean else true end,
    'autoplay', case when jsonb_typeof(s.v -> 'autoplay') = 'boolean' then (s.v -> 'autoplay')::boolean else true end,
    'sound', case when jsonb_typeof(s.v -> 'sound') = 'boolean' then (s.v -> 'sound')::boolean else false end
  )
  from (select coalesce((select p.value from public.public_settings p where p.key = 'break_video'), '{}'::jsonb) as v) s
$$;

-- 클락 화면에 내려 주는 영상 목록: 켜 둔 관리자 영상 (많아도 20개). 매장이 골라 둔 값은 보지 않는다.
create or replace function app.videos_for(c public.tournament_clocks, t public.tournaments) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'title', v.title, 'source', v.source,
      'youtube_id', v.youtube_id, 'path', v.storage_path, 'thumb', v.thumbnail_path
    ) order by v.sort_order, v.created_at, v.id), '[]'::jsonb)
  from (select x.* from public.break_videos x
        where x.is_enabled order by x.sort_order, x.created_at, x.id limit 20) v
$$;

-- 기존 함수에서 break_video 한 줄만 바꿨다 (게임의 설정 → 서비스 설정)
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
      'break_video', app.break_video_setting(),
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

-- 설정 저장: 알 수 있는 값만, 정해진 모양으로 적는다
create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_value jsonb := p_value;
begin
  perform app.require_super_admin();
  if p_key not in ('site_name', 'notice', 'break_video') then
    raise exception 'unknown setting' using errcode = '22023';
  end if;
  if p_key = 'break_video' then
    if jsonb_typeof(p_value) is distinct from 'object'
       or coalesce(p_value ->> 'mode', '') not in ('none', 'sequence', 'random')
       or jsonb_typeof(p_value -> 'loop') is distinct from 'boolean'
       or jsonb_typeof(p_value -> 'autoplay') is distinct from 'boolean'
       or jsonb_typeof(p_value -> 'sound') is distinct from 'boolean' then
      raise exception 'invalid break video setting' using errcode = '22023';
    end if;
    v_value := jsonb_build_object('mode', p_value ->> 'mode', 'loop', p_value -> 'loop', 'autoplay', p_value -> 'autoplay', 'sound', p_value -> 'sound');
  end if;
  insert into public.public_settings (key, value, updated_by)
  values (p_key, v_value, (select auth.uid()))
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;
end $$;

-- ── 3. 바뀌면 열려 있는 클락 화면이 다시 읽게 ───────────────────────────
-- 모든 매장의 변경 번호를 올린다 (매장마다 다시 읽기 신호가 나간다). 영상을 고치는 일은 드물다.
create function app.break_videos_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.stores s set assets_rev = s.assets_rev + 1;
  return null;
end $$;
-- 영상 목록: 실제로 바뀐 줄이 있을 때만 알린다.
-- 문장 단위 트리거는 바뀐 줄이 없어도 실행되므로, 권한에 막혀 0줄이 된 매장 계정의 요청이 모든 매장을 새로 고치게 두지 않는다.
create function app.break_videos_rows_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from changed) then
    return null;
  end if;
  update public.stores s set assets_rev = s.assets_rev + 1;
  return null;
end $$;
create trigger changed_insert after insert on public.break_videos
  referencing new table as changed for each statement execute function app.break_videos_rows_changed();
create trigger changed_update after update on public.break_videos
  referencing new table as changed for each statement execute function app.break_videos_rows_changed();
create trigger changed_delete after delete on public.break_videos
  referencing old table as changed for each statement execute function app.break_videos_rows_changed();

-- 차례 바꾸기: 받은 순서대로 1부터 번호를 매긴다. 한 문장이라 중간에 끊겨 차례가 섞이지 않고, 신호도 한 번만 나간다.
create function public.admin_sort_break_videos(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  -- 같은 id 가 두 번 들어오면 어느 번호를 쓸지 정할 수 없다
  if p_ids is null or cardinality(p_ids) > 500
     or cardinality(p_ids) <> (select count(distinct x) from unnest(p_ids) x) then
    raise exception 'bad list' using errcode = '22023';
  end if;
  update public.break_videos v set sort_order = o.n::int
  from unnest(p_ids) with ordinality as o(id, n)
  where v.id = o.id and v.sort_order is distinct from o.n::int;
end $$;
create trigger break_video_changed after insert or update on public.public_settings
  for each row when (new.key = 'break_video') execute function app.break_videos_changed();

-- ── 4. 매장 쪽 닫기 ─────────────────────────────────────────────────────
-- 예전 매장별 영상 테이블: 매장도 관리자도 더 이상 읽거나 쓰지 않는다 (행은 지우지 않고 둔다)
drop policy videos_own on public.videos;
drop policy videos_admin_read on public.videos;
revoke all on public.videos from authenticated;

-- 매장은 이미지만 올린다 (영상 파일은 관리자만)
create or replace function app.can_upload(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.id is not null
     and p_bucket = 'images'
     and app.store_storage_bytes(s.id) < s.storage_quota_mb::bigint * 1048576
  from (select app.current_store_id() as id) me
  left join public.stores s on s.id = me.id and (storage.foldername(p_name))[1] = s.id::text
$$;

create or replace function public.my_storage_usage() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'used_bytes', app.store_storage_bytes(s.id),
    'quota_bytes', s.storage_quota_mb::bigint * 1048576)
  from public.stores s
  where s.id = (select app.require_store())
$$;

-- ── 5. 관리자의 파일 (admin/ 폴더) ──────────────────────────────────────
create policy pc_admin_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = 'admin' and (select app.is_super_admin()));
create policy pc_admin_assets_select on storage.objects for select to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = 'admin' and (select app.is_super_admin()));
create policy pc_admin_assets_update on storage.objects for update to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = 'admin' and (select app.is_super_admin()))
  with check (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = 'admin' and (select app.is_super_admin()));
create policy pc_admin_assets_delete on storage.objects for delete to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = 'admin' and (select app.is_super_admin()));

-- ── 함수 실행 권한 (새 함수를 목록에 더해 다시 적용. app 스키마의 새 함수는 허용 목록에 없으므로 닫힌다) ──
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
    'repeat_materialize', 'shared_structures', 'import_structure', 'my_usage',
    'admin_create_store', 'admin_update_store', 'admin_stores', 'admin_clocks',
    'admin_set_setting', 'admin_set_user_active', 'admin_set_promo_blocked', 'admin_sort_break_videos',
    'admin_applications', 'admin_set_application', 'admin_clear_applications', 'admin_reports', 'admin_close_reports',
    'admin_usage', 'admin_errors', 'admin_clear_errors', 'admin_retire_admin'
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
