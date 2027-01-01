-- 덧붙은 기능: 반복 게임, 스트럭쳐 공유, 매장 강조색, 매장 등록 신청, 홍보물 신고, 이용 통계, 화면 오류 기록.
-- 손님이 쓰는 함수(신청·신고·조회 수·오류 보고)는 테이블을 직접 열지 않고, 길이·횟수를 함수 안에서 제한한다.

-- ── 1. 반복 게임 ────────────────────────────────────────────────────────
-- 원본 게임에 요일(0=일 … 6=토, 한국 시간)을 적어 두면 앞으로 7일 안의 그 요일마다 같은 설정의 게임이 만들어진다.
alter table public.tournaments
  add column repeat_days smallint[] not null default '{}'
    check (repeat_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[] and cardinality(repeat_days) <= 7),
  add column repeat_source_id uuid,
  -- 운영자가 지운 날짜: 다시 만들지 않는다
  add column repeat_skip date[] not null default '{}',
  add constraint tournaments_repeat_source foreign key (repeat_source_id, store_id)
    references public.tournaments (id, store_id) on delete set null (repeat_source_id),
  -- 만들어진 게임이 다시 반복의 원본이 되지는 않는다
  add constraint tournaments_repeat_child check (repeat_source_id is null or repeat_days = '{}');
create unique index tournaments_repeat_once on public.tournaments (repeat_source_id, event_date) where repeat_source_id is not null;

-- 반복으로 만들어진 게임을 지우면 그 날짜를 원본에 적어 둔다 (쉬는 날에 지운 게임이 되살아나지 않게)
create function app.tournaments_repeat_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.repeat_source_id is not null and old.event_date is not null and old.event_date >= app.today() then
    update public.tournaments t
      set repeat_skip = (select coalesce(array_agg(distinct d order by d), '{}') from unnest(t.repeat_skip || old.event_date) d where d >= app.today())
      where t.id = old.repeat_source_id;
  end if;
  return old;
end $$;
create trigger repeat_deleted after delete on public.tournaments
  for each row execute function app.tournaments_repeat_deleted();

-- 앞으로 p_days 일 동안 빠진 날짜의 게임을 만든다. 만든 개수를 돌려준다. (운영 화면을 열 때 부른다)
create function public.repeat_materialize(p_days int default 7) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_today date := app.today();
  v_days int := least(greatest(coalesce(p_days, 7), 1), 14);
  v_count int := 0;
  v_first date;
  v_start timestamptz;
  v_new jsonb;
  src record;
  d date;
begin
  for src in
    select t.* from public.tournaments t
    where t.store_id = v_store and t.archived_at is null and t.repeat_source_id is null and cardinality(t.repeat_days) > 0
    order by t.created_at
  loop
    -- 원본의 날짜(없으면 시작 시각의 날짜) 다음 날부터 만든다. 날짜가 없는 원본은 오늘부터.
    v_first := coalesce(src.event_date, (src.start_at at time zone 'Asia/Seoul')::date);
    for i in 0 .. v_days - 1 loop
      d := v_today + i;
      continue when not (extract(dow from d)::smallint = any (src.repeat_days));
      continue when v_first is not null and d <= v_first;
      continue when d = any (src.repeat_skip);
      continue when exists (select 1 from public.tournaments x where x.repeat_source_id = src.id and x.event_date = d);
      v_start := case when src.start_at is null then null
                      else (d + (src.start_at at time zone 'Asia/Seoul')::time) at time zone 'Asia/Seoul' end;
      -- 다른 창이 같은 순간에 같은 날짜를 만들었으면(유일 인덱스에 걸린다) 이 날짜만 건너뛴다
      begin
        v_new := public.duplicate_tournament(src.id, src.name, d, v_start);
        update public.tournaments set repeat_source_id = src.id where id = (v_new ->> 'tournament_id')::uuid;
        v_count := v_count + 1;
      exception when unique_violation then
        null;
      end;
    end loop;
  end loop;
  return v_count;
end $$;

-- ── 2. 스트럭쳐 공유 ────────────────────────────────────────────────────
alter table public.structures add column is_shared boolean not null default false;

-- 한 매장이 공유 목록을 독차지하거나 지나치게 큰 것을 올려 다른 매장의 화면을 느리게 하지 못하게 한다:
-- 매장당 10개까지 공유하고, 300줄(스트럭쳐 편집 화면의 한도)이 넘는 것은 목록에 나오지 않는다.
create function app.structures_share_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_shared and (tg_op = 'INSERT' or not old.is_shared)
     and (select count(*) from public.structures x where x.store_id = new.store_id and x.is_shared and x.id <> new.id) >= 10 then
    raise exception 'share limit' using errcode = 'P0001', detail = 'share_limit';
  end if;
  return new;
end $$;
create trigger share_limit before insert or update of is_shared on public.structures
  for each row execute function app.structures_share_limit();

-- 다른 매장이 공유해 둔 스트럭쳐 목록 (레벨 내용 포함: 가져오기 전에 미리 본다)
create function public.shared_structures() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
begin
  return (
    select coalesce(jsonb_agg(x.j order by x.store_name, x.name), '[]'::jsonb)
    from (
      select r.store_name, r.name,
        jsonb_build_object(
          'id', r.id, 'name', r.name, 'description', r.description, 'store_name', r.store_name,
          'levels', (select count(*) from public.structure_levels l where l.structure_id = r.id and l.is_enabled and l.kind = 'level'),
          'breaks', (select count(*) from public.structure_levels l where l.structure_id = r.id and l.is_enabled and l.kind = 'break'),
          'total_sec', (select coalesce(sum(l.duration_sec), 0) from public.structure_levels l where l.structure_id = r.id and l.is_enabled),
          'rows', (select coalesce(jsonb_agg(jsonb_build_object(
                     'kind', l.kind, 'sb', l.small_blind, 'bb', l.big_blind, 'ante', l.ante, 'sec', l.duration_sec) order by l.position), '[]'::jsonb)
                   from public.structure_levels l where l.structure_id = r.id and l.is_enabled)
        ) as j
      from (
        select st.id, st.name, st.description, st.updated_at, s.name as store_name,
               row_number() over (partition by st.store_id order by st.updated_at desc, st.id) as rn
        from public.structures st
        join public.stores s on s.id = st.store_id
        where st.is_shared and s.is_active and st.store_id <> v_store
      ) r
      where r.rn <= 10
        and (select count(*) from (select 1 from public.structure_levels l where l.structure_id = r.id limit 301) c) <= 300
      order by r.updated_at desc, r.id
      limit 200
    ) x
  );
end $$;

-- 공유된 스트럭쳐를 우리 매장으로 복사한다. 미리 보기에 나온 것(켜 둔 줄)만 가져오고 영상 지정은 가져오지 않는다.
-- 새 스트럭쳐의 id 를 돌려준다.
create function public.import_structure(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_new uuid;
begin
  if (select count(*) from (select 1 from public.structure_levels l where l.structure_id = p_id limit 301) c) > 300 then
    raise exception 'structure not found' using errcode = 'P0002';
  end if;
  insert into public.structures (store_id, name, description, auto_advance, allow_manual, after_last)
  select v_store, left(st.name, 44) || ' (' || left(s.name, 12) || ')', st.description, st.auto_advance, st.allow_manual, st.after_last
  from public.structures st join public.stores s on s.id = st.store_id
  where st.id = p_id and st.is_shared and s.is_active and st.store_id <> v_store
  returning id into v_new;
  if v_new is null then
    raise exception 'structure not found' using errcode = 'P0002';
  end if;
  insert into public.structure_levels (structure_id, store_id, position, kind, small_blind, big_blind, ante, duration_sec, note, is_enabled)
  select v_new, v_store, row_number() over (order by l.position) - 1, l.kind, l.small_blind, l.big_blind, l.ante, l.duration_sec, l.note, true
  from public.structure_levels l where l.structure_id = p_id and l.is_enabled;
  return v_new;
end $$;

-- ── 3. 매장 강조색 ──────────────────────────────────────────────────────
-- 정해 둔 색 이름만 받는다 (아무 색이나 받으면 글자가 안 읽히는 조합이 생긴다)
alter table public.stores add column accent text not null default ''
  check (accent in ('', 'orange', 'purple', 'blue', 'green', 'red', 'pink'));
grant update (accent) on public.stores to authenticated;

-- 색만 바꿔도 열려 있는 손님 화면이 다시 읽게 한다 (기존 함수의 비교 목록에 accent 를 더했다)
create or replace function app.stores_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.name, old.slug, old.description, old.address, old.logo_path, old.default_design_id, old.is_active, old.is_listed,
      old.phone, old.hours, old.links, old.accent)
     is distinct from
     (new.name, new.slug, new.description, new.address, new.logo_path, new.default_design_id, new.is_active, new.is_listed,
      new.phone, new.hours, new.links, new.accent)
     and new.assets_rev = old.assets_rev then
    new.assets_rev := old.assets_rev + 1;
  end if;
  return new;
end $$;

create or replace function app.stores_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.assets_rev is distinct from new.assets_rev then
    perform app.signal('store:' || new.id, 'refresh', '{}'::jsonb);
    perform app.signal('ops:' || new.id, 'change', jsonb_build_object('t', 'stores'));
  end if;
  -- 전체 목록에 보이는 값이 바뀌었을 때만 전체 목록 화면에 알린다
  if (old.name, old.slug, old.description, old.address, old.logo_path, old.is_active, old.is_listed, old.accent)
     is distinct from
     (new.name, new.slug, new.description, new.address, new.logo_path, new.is_active, new.is_listed, new.accent) then
    perform app.signal('lobby', 'refresh', '{}'::jsonb);
  end if;
  return null;
end $$;

create or replace function app.store_public_json(s public.stores) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'slug', s.slug, 'name', s.name,
    'description', s.description, 'address', s.address, 'logo_path', s.logo_path,
    'phone', s.phone, 'hours', s.hours, 'links', s.links, 'accent', s.accent,
    'assets_rev', s.assets_rev)
$$;

create or replace function public.my_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user', jsonb_build_object(
      'id', u.id, 'login_id', u.login_id, 'role', u.role, 'display_name', u.display_name),
    'active', u.is_active and (u.role = 'super_admin' or coalesce(s.is_active, false)),
    'store', case when s.id is null then null else jsonb_build_object(
      'id', s.id, 'slug', s.slug, 'name', s.name, 'description', s.description, 'address', s.address,
      'phone', s.phone, 'hours', s.hours, 'links', s.links, 'accent', s.accent,
      'logo_path', s.logo_path, 'is_active', s.is_active, 'is_listed', s.is_listed,
      'default_design_id', s.default_design_id, 'storage_quota_mb', s.storage_quota_mb) end
  )
  from public.users u
  left join public.stores s on s.id = u.store_id
  where u.id = (select auth.uid())
$$;

-- ── 손님이 쓰는 함수의 남용 제한 ────────────────────────────────────────
-- 요청한 쪽(IP)별 하루 횟수와 전체 하루 횟수를 센다. 전체 횟수만 세면 한 사람이 한도를 채워
-- 다른 사람의 신청·신고를 막을 수 있다.
-- IP 는 저장하지 않는다. 날마다 새로 만드는 임의 값과 섞어 해시한 값만 이틀 동안 둔다.
create table public.rate_salt (
  day date primary key,
  salt text not null
);
create table public.rate_hits (
  day date not null,
  bucket text not null,
  key text not null,               -- 요청한 쪽의 해시. 전체 합은 '*'
  src text not null default '',    -- 요청한 쪽을 무엇으로 알아냈는지 (cf · xff)
  hits int not null default 0,
  primary key (day, bucket, key)
);
alter table public.rate_salt enable row level security;   -- 정책 없음: 함수로만 드나든다
alter table public.rate_hits enable row level security;

-- 이번 요청을 받아도 되면 true. 요청한 쪽을 알 수 없으면(헤더 없음) 전체 한도만 본다.
create function app.rate_ok(p_bucket text, p_per_key int, p_global int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.today();
  v_headers json;
  v_ip text;
  v_src text;
  v_salt text;
  v_hits int;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  -- Supabase 는 Cloudflare 뒤에 있다. cf-connecting-ip 는 요청한 쪽이 지어낼 수 없다.
  v_ip := nullif(btrim(v_headers ->> 'cf-connecting-ip'), '');
  v_src := 'cf';
  if v_ip is null then
    v_ip := nullif(btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
    v_src := 'xff';
  end if;

  delete from public.rate_hits h where h.day < v_day - 1;
  delete from public.rate_salt r where r.day < v_day - 1;

  -- 전체 한도가 찼으면 더 적지 않는다 (요청마다 줄이 늘어나지 않게)
  if coalesce((select h.hits from public.rate_hits h where h.day = v_day and h.bucket = p_bucket and h.key = '*'), 0) >= p_global then
    return false;
  end if;
  if v_ip is not null then
    insert into public.rate_salt (day, salt) values (v_day, gen_random_uuid()::text) on conflict (day) do nothing;
    select r.salt into v_salt from public.rate_salt r where r.day = v_day;
    insert into public.rate_hits as h (day, bucket, key, src, hits)
    values (v_day, p_bucket, encode(sha256(convert_to(v_salt || left(v_ip, 60), 'UTF8')), 'hex'), v_src, 1)
    on conflict (day, bucket, key) do update set hits = h.hits + 1
    returning h.hits into v_hits;
    -- 한 사람이 자기 한도를 넘긴 요청은 전체 횟수에 넣지 않는다
    if v_hits > p_per_key then
      return false;
    end if;
  end if;
  insert into public.rate_hits as h (day, bucket, key, hits) values (v_day, p_bucket, '*', 1)
  on conflict (day, bucket, key) do update set hits = h.hits + 1
  returning h.hits into v_hits;
  return v_hits <= p_global;
end $$;
revoke all on function app.rate_ok(text, int, int) from public, anon, authenticated;

-- ── 4. 매장 등록 신청 ───────────────────────────────────────────────────
create table public.store_applications (
  id uuid primary key default gen_random_uuid(),
  store_name text not null check (char_length(btrim(store_name)) between 1 and 60),
  contact text not null check (char_length(btrim(contact)) between 3 and 80),
  region text not null default '' check (char_length(region) <= 100),
  message text not null default '' check (char_length(message) <= 500),
  status text not null default 'new' check (status in ('new', 'done', 'rejected')),
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid
);
alter table public.store_applications enable row level security;   -- 정책 없음: 함수로만 드나든다

create function public.apply_store(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p ->> 'store_name', ''));
  v_contact text := btrim(coalesce(p ->> 'contact', ''));
  v_region text := btrim(coalesce(p ->> 'region', ''));
  v_message text := btrim(coalesce(p ->> 'message', ''));
begin
  if char_length(v_name) not between 1 and 60 or char_length(v_contact) not between 3 and 80
     or char_length(v_region) > 100 or char_length(v_message) > 500 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- 같은 연락처·같은 매장 이름의 신청이 처리 전이면 다시 쌓지 않는다. 있었는지는 알려 주지 않는다
  -- (남의 연락처로 신청 여부를 떠볼 수 없게 똑같이 "접수됨"으로 답한다).
  if exists (select 1 from public.store_applications a
             where a.status = 'new' and lower(a.contact) = lower(v_contact) and lower(a.store_name) = lower(v_name)) then
    return jsonb_build_object('ok', true);
  end if;
  -- 한 사람이 하루 3건, 전체로 하루 100건까지 받는다 (자동으로 쏟아 넣는 것을 막는다)
  if not app.rate_ok('apply', 3, 100) then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  -- 처리가 끝난 신청은 30일, 처리하지 않은 신청은 90일이 지나면 지운다
  delete from public.store_applications a
    where (a.status <> 'new' and a.handled_at < now() - interval '30 days')
       or (a.status = 'new' and a.created_at < now() - interval '90 days');
  insert into public.store_applications (store_name, contact, region, message) values (v_name, v_contact, v_region, v_message);
  return jsonb_build_object('ok', true);
end $$;

create function public.admin_applications() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'store_name', a.store_name, 'contact', a.contact, 'region', a.region, 'message', a.message,
      'status', a.status, 'created_at', a.created_at, 'handled_at', a.handled_at) order by (a.status = 'new') desc, a.created_at desc), '[]'::jsonb)
    from (select * from public.store_applications order by (status = 'new') desc, created_at desc limit 300) a
  );
end $$;

create function public.admin_set_application(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  if p_status = 'delete' then
    delete from public.store_applications where id = p_id;
  elsif p_status in ('new', 'done', 'rejected') then
    update public.store_applications
      set status = p_status, handled_at = case when p_status = 'new' then null else now() end,
          handled_by = case when p_status = 'new' then null else (select auth.uid()) end
      where id = p_id;
  else
    raise exception 'unknown status' using errcode = '22023';
  end if;
  if not found then
    raise exception 'application not found' using errcode = 'P0002';
  end if;
end $$;

-- 신청을 한꺼번에 지운다: 'closed' 는 처리가 끝난 것(완료·거절), 'new' 는 처리 전인 것 전부 (장난 신청이 쏟아졌을 때)
create function public.admin_clear_applications(p_scope text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  perform app.require_super_admin();
  if p_scope = 'closed' then
    delete from public.store_applications where status <> 'new';
  elsif p_scope = 'new' then
    delete from public.store_applications where status = 'new';
  else
    raise exception 'unknown scope' using errcode = '22023';
  end if;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ── 5. 홍보물 신고 ──────────────────────────────────────────────────────
create table public.promo_reports (
  id uuid primary key default gen_random_uuid(),
  promo_id uuid not null references public.promos (id) on delete cascade,
  reason text not null check (reason in ('spam', 'illegal', 'adult', 'wrong', 'other')),
  detail text not null default '' check (char_length(detail) <= 300),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index promo_reports_open on public.promo_reports (promo_id) where handled_at is null;
alter table public.promo_reports enable row level security;

create function public.report_promo(p_promo_id uuid, p_reason text, p_detail text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_detail text := left(btrim(coalesce(p_detail, '')), 300);
begin
  if p_reason is null or p_reason not in ('spam', 'illegal', 'adult', 'wrong', 'other') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- 손님에게 보이는 홍보물만 신고할 수 있다
  if not exists (
    select 1 from public.promos p join public.stores s on s.id = p.store_id
    where p.id = p_promo_id and s.is_active and s.is_listed and app.promo_live(p, app.today())
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  -- 같은 홍보물에 처리 전 신고가 10건 쌓였으면 더 쌓지 않는다 (이미 관리자가 볼 목록에 있다)
  if (select count(*) from public.promo_reports r where r.promo_id = p_promo_id and r.handled_at is null) >= 10 then
    return jsonb_build_object('ok', true);
  end if;
  -- 한 사람이 하루 10건, 전체로 하루 300건까지. 넘으면 접수되지 않았다고 알려 준다
  if not app.rate_ok('report', 10, 300) then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  -- 처리한 신고는 30일이 지나면 지운다
  delete from public.promo_reports r where r.handled_at < now() - interval '30 days';
  insert into public.promo_reports (promo_id, reason, detail) values (p_promo_id, p_reason, v_detail);
  return jsonb_build_object('ok', true);
end $$;

-- 처리 전 신고를 홍보물별로 묶어서
create function public.admin_reports() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  return (
    select coalesce(jsonb_agg(x.j order by x.latest desc), '[]'::jsonb)
    from (
      select max(r.created_at) as latest,
        jsonb_build_object(
          'promo_id', p.id, 'title', p.title, 'body', p.body, 'image_path', p.image_path, 'link_url', p.link_url,
          'is_blocked', p.is_blocked, 'store_id', s.id, 'store_name', s.name, 'store_slug', s.slug,
          'count', count(*), 'latest', max(r.created_at),
          'reasons', jsonb_agg(jsonb_build_object('reason', r.reason, 'detail', r.detail, 'created_at', r.created_at) order by r.created_at desc)
        ) as j
      from public.promo_reports r
      join public.promos p on p.id = r.promo_id
      join public.stores s on s.id = p.store_id
      where r.handled_at is null
      group by p.id, s.id
    ) x
  );
end $$;

-- 그 홍보물의 신고를 처리 완료로 (홍보물을 내릴지는 admin_set_promo_blocked 로 따로 정한다)
create function public.admin_close_reports(p_promo_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  update public.promo_reports set handled_at = now() where promo_id = p_promo_id and handled_at is null;
end $$;

-- ── 6. 이용 통계 (누가 봤는지는 남기지 않고 횟수만 센다) ────────────────
create table public.usage_daily (
  day date not null,
  kind text not null check (kind in ('lobby', 'schedule', 'store', 'clock')),
  store_id uuid references public.stores (id) on delete cascade,
  views int not null default 0,
  unique nulls not distinct (day, kind, store_id)
);
alter table public.usage_daily enable row level security;

create function public.track_view(p_kind text, p_store_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind in ('lobby', 'schedule') then
    p_store_id := null;
  elsif p_kind in ('store', 'clock') then
    if p_store_id is null or not exists (select 1 from public.stores s where s.id = p_store_id and s.is_active) then
      return;
    end if;
  else
    return;
  end if;
  insert into public.usage_daily (day, kind, store_id, views) values (app.today(), p_kind, p_store_id, 1)
  on conflict (day, kind, store_id) do update set views = public.usage_daily.views + 1;
end $$;

create function public.admin_usage(p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := least(greatest(coalesce(p_days, 14), 1), 90);
  v_from date := app.today() - (v_days - 1);
begin
  perform app.require_super_admin();
  return jsonb_build_object(
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day,
        'lobby', coalesce((select sum(u.views) from public.usage_daily u where u.day = d.day and u.kind = 'lobby'), 0),
        'schedule', coalesce((select sum(u.views) from public.usage_daily u where u.day = d.day and u.kind = 'schedule'), 0),
        'store', coalesce((select sum(u.views) from public.usage_daily u where u.day = d.day and u.kind = 'store'), 0),
        'clock', coalesce((select sum(u.views) from public.usage_daily u where u.day = d.day and u.kind = 'clock'), 0)
      ) order by d.day desc), '[]'::jsonb)
      from (select generate_series(v_from, app.today(), interval '1 day')::date as day) d),
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object('store_id', x.id, 'name', x.name, 'store', x.store_views, 'clock', x.clock_views)
                                order by x.store_views + x.clock_views desc, x.name), '[]'::jsonb)
      from (
        select s.id, s.name,
          coalesce(sum(u.views) filter (where u.kind = 'store'), 0) as store_views,
          coalesce(sum(u.views) filter (where u.kind = 'clock'), 0) as clock_views
        from public.stores s
        left join public.usage_daily u on u.store_id = s.id and u.day >= v_from
        group by s.id
      ) x)
  );
end $$;

-- 우리 매장의 최근 7일 조회 수
create function public.my_usage() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_from date := app.today() - 6;
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'day', d.day,
      'store', coalesce((select sum(u.views) from public.usage_daily u where u.day = d.day and u.kind = 'store' and u.store_id = v_store), 0),
      'clock', coalesce((select sum(u.views) from public.usage_daily u where u.day = d.day and u.kind = 'clock' and u.store_id = v_store), 0)
    ) order by d.day), '[]'::jsonb)
    from (select generate_series(v_from, app.today(), interval '1 day')::date as day) d
  );
end $$;

-- ── 7. 화면 오류 기록 (같은 오류는 한 줄에 횟수로) ──────────────────────
create table public.client_errors (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  message text not null,
  stack text not null default '',
  path text not null default '',
  agent text not null default '',
  count int not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
alter table public.client_errors enable row level security;

create function public.report_error(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_message text := left(btrim(coalesce(p ->> 'message', '')), 300);
  v_stack text := left(coalesce(p ->> 'stack', ''), 2000);
  v_path text := left(coalesce(p ->> 'path', ''), 200);
  v_agent text := left(coalesce(p ->> 'agent', ''), 120);
  v_print text;
begin
  if v_message = '' then
    return;
  end if;
  v_print := md5(v_message || '|' || split_part(v_stack, E'\n', 2));
  update public.client_errors
    set count = count + 1, last_seen = now(), path = v_path, agent = v_agent
    where fingerprint = v_print;
  if found then
    return;
  end if;
  -- 새 종류의 오류는 한 사람이 하루 20가지, 전체로 하루 300가지까지만 적는다.
  -- 30일이 지난 것은 지우고, 다 합쳐 1000가지가 넘으면 더 적지 않는다 (DB 를 채우지 못하게).
  if not app.rate_ok('error', 20, 300) then
    return;
  end if;
  delete from public.client_errors e where e.last_seen < now() - interval '30 days';
  if (select count(*) from public.client_errors) >= 1000 then
    return;
  end if;
  insert into public.client_errors (fingerprint, message, stack, path, agent)
  values (v_print, v_message, v_stack, v_path, v_agent)
  on conflict (fingerprint) do update set count = public.client_errors.count + 1, last_seen = now();
end $$;

create function public.admin_errors() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'message', e.message, 'stack', e.stack, 'path', e.path, 'agent', e.agent,
      'count', e.count, 'first_seen', e.first_seen, 'last_seen', e.last_seen) order by e.last_seen desc), '[]'::jsonb)
    from (select * from public.client_errors order by last_seen desc limit 200) e
  );
end $$;

-- p_id 가 없으면 전부 지운다
create function public.admin_clear_errors(p_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  delete from public.client_errors where p_id is null or id = p_id;
end $$;

-- ── 8. 최고 관리자 계정 지우기의 앞 단계 ────────────────────────────────
-- 계정 발급 함수(Edge Function)가 로그인 계정을 지우기 전에 부른다. 대상을 먼저 비활성으로 돌린다.
-- 두 관리자가 같은 순간에 서로를 지워도 한쪽만 통과한다: 잠금을 잡은 뒤 요청한 사람이 아직 활성인지 다시 본다.
create function public.admin_retire_admin(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('oh:admin-accounts'));
  perform app.require_super_admin();
  if p_user_id = (select auth.uid()) then
    raise exception 'cannot retire yourself' using errcode = '22023';
  end if;
  update public.users set is_active = false where id = p_user_id and role = 'super_admin';
  if not found then
    raise exception 'admin not found' using errcode = 'P0002';
  end if;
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
    'repeat_materialize', 'shared_structures', 'import_structure', 'my_usage',
    'admin_create_store', 'admin_update_store', 'admin_stores', 'admin_clocks',
    'admin_set_setting', 'admin_set_user_active', 'admin_set_promo_blocked',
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
