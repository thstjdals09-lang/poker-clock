-- 실시간 신호와 파일 저장소 규칙.
-- 실시간 채널에는 "무엇이 바뀌었다"는 신호(id 와 버전 번호)만 보낸다.
-- 화면은 신호를 받으면 DB 에서 다시 읽으므로, 채널 내용이 위조돼도 잘못된 클락이 표시되지 않는다.

-- ── 신호 보내기 ─────────────────────────────────────────────────────────
-- 실시간 전송이 실패해도 본 작업(클락 조작 등)은 그대로 끝나야 한다.
create function app.signal(p_topic text, p_event text, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(p_payload, p_event, p_topic, true);
exception when others then
  null;
end $$;

-- 클락이 생기거나 바뀌거나 지워질 때
--   clock:{id}       그 클락을 보고 있는 화면 (상세·TV·멀티뷰)
--   ops:{store_id}   그 매장의 운영 화면
--   store:{store_id} / lobby   공개 목록 화면. 공개된 토너먼트의 클락일 때만 보낸다 (비공개 클락의 id 가 새지 않게)
create function app.clocks_signal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.tournament_clocks;
  v_payload jsonb;
  v_listable boolean;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  v_payload := jsonb_build_object('id', r.id, 'v', r.version, 'm', r.meta_rev, 'op', lower(tg_op));

  perform app.signal('clock:' || r.id, 'clock', v_payload);
  perform app.signal('ops:' || r.store_id, 'clock', v_payload);

  -- 토너먼트가 공개이고 매장이 목록에 나오는가. 토너먼트째 지워지는 중이면 행이 없어 null 이다
  -- (그 경우 목록 화면에는 tournaments 의 삭제 트리거가 알린다).
  select t.is_public and t.archived_at is null and s.is_active and s.is_listed into v_listable
  from public.tournaments t join public.stores s on s.id = t.store_id
  where t.id = r.tournament_id;

  if coalesce(v_listable, false) and (
       tg_op = 'DELETE'
       or not r.is_hidden
       or (tg_op = 'UPDATE' and old.is_hidden is distinct from new.is_hidden)   -- 숨김 전환도 목록이 알아야 한다
     ) then
    perform app.signal('store:' || r.store_id, 'clock', v_payload);
    perform app.signal('lobby', 'clock', v_payload);
  end if;
  return null;
end $$;

create trigger signal after insert or update or delete on public.tournament_clocks
  for each row execute function app.clocks_signal();

-- 운영자가 표시 설정(라벨·디자인·숨김·순서·묶음)을 직접 고치면 화면이 다시 읽도록 번호를 올린다.
-- clock_apply 는 이 컬럼들을 건드리지 않으므로 겹치지 않는다.
create function app.clocks_meta_bump() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.label, old.design_id, old.is_hidden, old.sort_order, old.group_id)
     is distinct from (new.label, new.design_id, new.is_hidden, new.sort_order, new.group_id)
     and new.meta_rev = old.meta_rev then
    new.meta_rev := old.meta_rev + 1;
  end if;
  return new;
end $$;

create trigger meta_bump before update on public.tournament_clocks
  for each row execute function app.clocks_meta_bump();

-- ── 토너먼트 정보가 바뀌면 그 토너먼트의 클락 번호를 올린다 ─────────────
create function app.tournaments_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz;
  v_schedule_changed boolean :=
    old.start_at is distinct from new.start_at or old.auto_start is distinct from new.auto_start;
  v_started uuid[];
begin
  -- 묶음 조작(group_command)과 같은 순서(id)로 잠가 교착을 피한다.
  -- 한 문장이 여러 토너먼트를 고치면(디자인 삭제의 set null 등) 토너먼트별로 나눠 잠그므로, 여러 토너먼트에 걸친 묶음 조작과
  -- 드물게 순서가 엇갈릴 수 있다. 그때는 Postgres 가 한쪽을 실패(40P01)시키고 데이터는 안전하다.
  perform 1 from public.tournament_clocks c where c.tournament_id = new.id order by c.id for update;
  -- clock_apply 와 같이 잠금을 얻은 뒤의 시각을 쓴다
  v_now := app.now_ms_trunc();

  if v_schedule_changed then
    -- 예약 자동 시작으로 이미 진행 중인 클락은 저장 상태가 아직 '예정'이다.
    -- 시작 시각을 고치기 전에 진행 중 상태로 확정해 두어야 진행분이 사라지지 않는다.
    insert into public.clock_events (store_id, clock_id, tournament_id, kind, detail, before, after, created_at)
    select c.store_id, c.id, c.tournament_id, 'auto_start', '{}'::jsonb, app.clock_snapshot(c),
           app.clock_snapshot(c) || jsonb_build_object(
             'status', 'running', 'anchor_ms', app.ms(old.start_at), 'started_ms', app.ms(old.start_at)),
           v_now
    from public.tournament_clocks c
    where c.tournament_id = new.id and c.status = 'scheduled'
      and old.auto_start and old.start_at is not null
      and app.ms(old.start_at) > app.ms(c.armed_at) and app.ms(old.start_at) <= app.ms(v_now)
      and jsonb_array_length(c.timeline) > 0;

    with started as (
      update public.tournament_clocks c set
        status = 'running', seg_index = 0, seg_elapsed_ms = 0, break_ms = 0, break_total_ms = 0,
        anchor_at = old.start_at, started_at = old.start_at,
        version = c.version + 1, meta_rev = c.meta_rev + 1, updated_at = v_now
      where c.tournament_id = new.id and c.status = 'scheduled'
        and old.auto_start and old.start_at is not null
        and app.ms(old.start_at) > app.ms(c.armed_at) and app.ms(old.start_at) <= app.ms(v_now)
        and jsonb_array_length(c.timeline) > 0
      returning c.id
    )
    select coalesce(array_agg(id), '{}') into v_started from started;

    -- 아직 시작하지 않은 클락은 지금부터 다시 예약된 것으로 본다
    update public.tournament_clocks c set meta_rev = c.meta_rev + 1, armed_at = v_now
    where c.tournament_id = new.id and c.status = 'scheduled';

    update public.tournament_clocks c set meta_rev = c.meta_rev + 1
    where c.tournament_id = new.id and c.status <> 'scheduled' and c.id <> all (v_started);
  else
    update public.tournament_clocks c set meta_rev = c.meta_rev + 1 where c.tournament_id = new.id;
  end if;

  if old.is_public is distinct from new.is_public or old.archived_at is distinct from new.archived_at then
    perform app.signal('store:' || new.store_id, 'refresh', '{}'::jsonb);
    perform app.signal('lobby', 'refresh', '{}'::jsonb);
  end if;
  perform app.signal('ops:' || new.store_id, 'change', jsonb_build_object('t', 'tournaments'));
  return null;
end $$;

create trigger changed after update on public.tournaments
  for each row execute function app.tournaments_changed();

-- 토너먼트를 지우면 클락도 함께 지워진다. 공개 목록 화면에 한 번 알린다.
create function app.tournaments_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.is_public and old.archived_at is null then
    perform app.signal('store:' || old.store_id, 'refresh', '{}'::jsonb);
    perform app.signal('lobby', 'refresh', '{}'::jsonb);
  end if;
  return null;
end $$;

create trigger deleted after delete on public.tournaments
  for each row execute function app.tournaments_deleted();

-- ── 매장 정보·디자인·영상이 바뀌면 매장의 assets_rev 를 올린다 ──────────
-- 클락 행을 하나하나 고치지 않는다 (클락 조작과 잠금이 얽히지 않고, 클락 수와 무관하게 쓰기 한 번).
-- 화면은 상태를 읽을 때 함께 오는 assets_rev 가 달라졌으면 표시 정보를 다시 읽는다.
-- 이 변경은 clock:{id} 채널로 나가지 않는다. 그래서 클락을 띄운 화면(상세·TV·멀티뷰)은 그 클락의 매장 채널
-- store:{store_id} 도 함께 구독하고, refresh 신호를 받으면 변경 확인 값(public_pulse)을 다시 비교한다 (src/data/clock-feed.ts).
create function app.stores_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.name, old.slug, old.description, old.address, old.logo_path, old.default_design_id, old.is_active, old.is_listed)
     is distinct from
     (new.name, new.slug, new.description, new.address, new.logo_path, new.default_design_id, new.is_active, new.is_listed)
     and new.assets_rev = old.assets_rev then
    new.assets_rev := old.assets_rev + 1;
  end if;
  return new;
end $$;

create trigger assets_bump before update on public.stores
  for each row execute function app.stores_before_update();

create function app.stores_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.assets_rev is distinct from new.assets_rev then
    perform app.signal('store:' || new.id, 'refresh', '{}'::jsonb);
    perform app.signal('ops:' || new.id, 'change', jsonb_build_object('t', 'stores'));
  end if;
  -- 전체 목록에 보이는 값이 바뀌었을 때만 전체 목록 화면에 알린다
  if (old.name, old.slug, old.description, old.address, old.logo_path, old.is_active, old.is_listed)
     is distinct from
     (new.name, new.slug, new.description, new.address, new.logo_path, new.is_active, new.is_listed) then
    perform app.signal('lobby', 'refresh', '{}'::jsonb);
  end if;
  return null;
end $$;

create trigger changed after update on public.stores
  for each row execute function app.stores_after_update();

create function app.store_assets_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid;
begin
  if tg_op = 'DELETE' then v_store := old.store_id; else v_store := new.store_id; end if;
  update public.stores s set assets_rev = s.assets_rev + 1 where s.id = v_store;
  perform app.signal('ops:' || v_store, 'change', jsonb_build_object('t', tg_table_name));
  return null;
end $$;

create trigger changed after update or delete on public.designs
  for each row execute function app.store_assets_changed();
create trigger changed after update or delete on public.videos
  for each row execute function app.store_assets_changed();

-- 목록만 다시 읽으면 되는 테이블: 운영 화면에 알림만
create function app.ops_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid;
begin
  if tg_op = 'DELETE' then v_store := old.store_id; else v_store := new.store_id; end if;
  perform app.signal('ops:' || v_store, 'change', jsonb_build_object('t', tg_table_name));
  return null;
end $$;

create trigger ops_changed after insert or update or delete on public.structures
  for each row execute function app.ops_changed();
create trigger ops_changed after insert or delete on public.tournaments
  for each row execute function app.ops_changed();
create trigger ops_changed after insert on public.designs
  for each row execute function app.ops_changed();
create trigger ops_changed after insert on public.videos
  for each row execute function app.ops_changed();
create trigger ops_changed after insert or update or delete on public.clock_groups
  for each row execute function app.ops_changed();
create trigger ops_changed after insert or update or delete on public.multi_layouts
  for each row execute function app.ops_changed();

-- ── 실시간 채널 구독 권한 ───────────────────────────────────────────────
-- 모든 채널은 private 로 쓴다. 구독(select)만 허용하고 보내기(insert) 정책은 두지 않으므로
-- 화면(손님·운영자)은 채널에 아무것도 보낼 수 없다.
create policy pc_public_topics on realtime.messages for select to anon, authenticated
  using (
    (select realtime.topic()) = 'lobby'
    or (select realtime.topic()) like 'store:%'
    or (select realtime.topic()) like 'clock:%'
  );

create policy pc_ops_topic on realtime.messages for select to authenticated
  using (
    (select realtime.topic()) = 'ops:' || (select app.current_store_id())::text
  );

-- ── 파일 저장소 ─────────────────────────────────────────────────────────
-- images: 로고·배경·썸네일 (5MB)   videos: 브레이크 영상 (50MB, 무료 요금제의 파일당 상한)
-- 둘 다 공개 읽기. 경로의 첫 폴더가 매장 id 여야 쓰고 지울 수 있다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('images', 'images', true, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  ('videos', 'videos', true, 52428800, array['video/mp4', 'video/webm'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 매장이 올린 파일의 총 용량 (MB 한도 비교용)
create function app.store_storage_bytes(p_store uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0)
  from storage.objects o
  where o.bucket_id in ('images', 'videos') and (storage.foldername(o.name))[1] = p_store::text
$$;

-- 지금 올려도 되는가: 자기 매장 폴더이고, 한도를 넘지 않았고, 영상은 업로드가 허용돼 있을 때
-- 파일 크기는 올린 뒤에야 알 수 있어서 '이미 쓴 양'만 비교한다. 마지막 파일 하나만큼은 한도를 넘을 수 있다.
create function app.can_upload(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.id is not null
     and app.store_storage_bytes(s.id) < s.storage_quota_mb::bigint * 1048576
     and (p_bucket <> 'videos' or coalesce(
           (select (p.value #>> '{}')::boolean from public.public_settings p where p.key = 'allow_video_upload'), true))
  from (select app.current_store_id() as id) me
  left join public.stores s on s.id = me.id and (storage.foldername(p_name))[1] = s.id::text
$$;

create policy pc_assets_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('images', 'videos') and (select app.can_upload(bucket_id, name)));

create policy pc_assets_select on storage.objects for select to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = (select app.current_store_id())::text);

-- 덮어쓰기·이름 바꾸기도 올리기와 같은 조건을 본다 (작은 파일을 큰 파일로 바꿔 한도를 넘기지 못하게).
-- 한도를 넘긴 매장은 파일을 지워 공간을 비운 뒤에야 바꿀 수 있다.
create policy pc_assets_update on storage.objects for update to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = (select app.current_store_id())::text)
  with check (bucket_id in ('images', 'videos') and (select app.can_upload(bucket_id, name)));

create policy pc_assets_delete on storage.objects for delete to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = (select app.current_store_id())::text);

-- 저장 공간 사용량 (운영자 화면의 설정·영상 메뉴)
create function public.my_storage_usage() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'used_bytes', app.store_storage_bytes(s.id),
    'quota_bytes', s.storage_quota_mb::bigint * 1048576,
    'allow_video_upload', coalesce(
      (select (p.value #>> '{}')::boolean from public.public_settings p where p.key = 'allow_video_upload'), true))
  from public.stores s
  where s.id = (select app.require_store())
$$;
