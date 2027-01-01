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
--   store:{store_id} / lobby   공개 목록 화면. 공개된 클락일 때만 보낸다 (비공개 클락의 id 가 새지 않게)
create function app.clocks_signal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.tournament_clocks;
  v_payload jsonb;
  v_public boolean := false;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  v_payload := jsonb_build_object('id', r.id, 'v', r.version, 'm', r.meta_rev, 'op', lower(tg_op));

  perform app.signal('clock:' || r.id, 'clock', v_payload);
  perform app.signal('ops:' || r.store_id, 'clock', v_payload);

  if tg_op = 'DELETE' then
    v_public := true;   -- 목록에서 지워야 하므로 알린다 (이미 없는 클락이라 id 가 알려져도 무방)
  else
    select app.clock_public_ok(r, t, s) into v_public
    from public.tournaments t join public.stores s on s.id = t.store_id
    where t.id = r.tournament_id;
    if tg_op = 'UPDATE' and old.is_hidden is distinct from new.is_hidden then
      v_public := true; -- 숨김 전환도 목록이 알아야 한다
    end if;
  end if;

  if coalesce(v_public, false) then
    perform app.signal('store:' || r.store_id, 'clock', v_payload);
    perform app.signal('lobby', 'clock', v_payload);
  end if;
  return null;
end $$;

create trigger signal after insert or update or delete on public.tournament_clocks
  for each row execute function app.clocks_signal();

-- ── 표시 정보가 바뀌면 관련 클락의 meta_rev 를 올린다 ───────────────────
-- 토너먼트: 이름·공개 여부·시작 시각 등
create function app.tournaments_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.tournament_clocks c set
    meta_rev = c.meta_rev + 1,
    -- 시작 시각·자동 시작을 고치면 그 시점부터 다시 예약된 것으로 본다
    armed_at = case
      when c.status = 'scheduled'
           and (old.start_at is distinct from new.start_at or old.auto_start is distinct from new.auto_start)
        then app.now_ms_trunc()
      else c.armed_at end
  where c.tournament_id = new.id;

  if old.is_public is distinct from new.is_public or old.archived_at is distinct from new.archived_at then
    perform app.signal('store:' || new.store_id, 'refresh', '{}'::jsonb);
    perform app.signal('lobby', 'refresh', '{}'::jsonb);
  end if;
  perform app.signal('ops:' || new.store_id, 'change', jsonb_build_object('t', 'tournaments'));
  return null;
end $$;

create trigger changed after update on public.tournaments
  for each row execute function app.tournaments_changed();

-- 디자인·영상·매장 정보: 그 매장의 끝나지 않은 클락 전부
create function app.store_assets_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid;
begin
  if tg_table_name = 'stores' then
    v_store := coalesce(new.id, old.id);
  elsif tg_op = 'DELETE' then
    v_store := old.store_id;
  else
    v_store := new.store_id;
  end if;

  update public.tournament_clocks c set meta_rev = c.meta_rev + 1
  where c.store_id = v_store and c.status <> 'finished';

  if tg_table_name = 'stores' then
    perform app.signal('store:' || v_store, 'refresh', '{}'::jsonb);
    perform app.signal('lobby', 'refresh', '{}'::jsonb);
  end if;
  perform app.signal('ops:' || v_store, 'change', jsonb_build_object('t', tg_table_name));
  return null;
end $$;

create trigger changed after update or delete on public.designs
  for each row execute function app.store_assets_changed();
create trigger changed after update or delete on public.videos
  for each row execute function app.store_assets_changed();
create trigger changed after update on public.stores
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

create policy pc_assets_update on storage.objects for update to authenticated
  using (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = (select app.current_store_id())::text)
  with check (bucket_id in ('images', 'videos') and (storage.foldername(name))[1] = (select app.current_store_id())::text);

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
