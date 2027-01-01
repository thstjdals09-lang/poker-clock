-- 테이블 정의.
-- 원칙: 매장 소유 데이터는 모두 store_id 를 갖고, 다른 테이블을 참조할 때는 (id, store_id) 복합 외래키를 쓴다.
--       그래야 다른 매장의 스트럭쳐·디자인·영상 id 를 끼워 넣어도 DB 가 거절한다.

create schema if not exists app;

-- ── 매장 ────────────────────────────────────────────────────────────────
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 500),
  address text not null default '' check (char_length(address) <= 200),
  logo_path text,
  is_active boolean not null default true,   -- 관리자가 끄면 로그인·공개 조회가 모두 막힌다
  is_listed boolean not null default true,   -- 매장이 스스로 손님 목록 노출을 정한다
  default_design_id uuid,
  storage_quota_mb int not null default 200 check (storage_quota_mb between 0 and 100000),
  assets_rev int not null default 1,         -- 매장 정보·디자인·영상이 바뀌면 +1 (화면이 다시 읽는 기준)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── 계정 (비밀번호는 auth.users 가 해시로 보관) ─────────────────────────
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  login_id text not null unique check (login_id ~ '^[a-z0-9][a-z0-9_.-]{2,29}$'),
  role text not null check (role in ('super_admin', 'store_operator')),
  store_id uuid references public.stores (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint users_role_store check (
    (role = 'super_admin' and store_id is null) or (role = 'store_operator' and store_id is not null)
  )
);
create index users_store_idx on public.users (store_id);

-- ── 브레이크 영상 ───────────────────────────────────────────────────────
create table public.videos (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  source text not null check (source in ('youtube', 'upload')),
  youtube_id text,
  storage_path text,
  thumbnail_path text,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, store_id),
  constraint videos_source check (
    (source = 'youtube' and youtube_id ~ '^[A-Za-z0-9_-]{11}$' and storage_path is null)
    or (source = 'upload' and youtube_id is null and storage_path is not null)
  ),
  -- 업로드 경로는 자기 매장 폴더 안이어야 한다
  constraint videos_path_own check (storage_path is null or storage_path like store_id::text || '/%'),
  constraint videos_thumb_own check (thumbnail_path is null or thumbnail_path like store_id::text || '/%')
);
create index videos_store_idx on public.videos (store_id);

-- ── 디자인 (매장 라이브러리) ────────────────────────────────────────────
create table public.designs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  config jsonb not null default '{}' check (jsonb_typeof(config) = 'object' and pg_column_size(config) < 16000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, store_id)
);
create index designs_store_idx on public.designs (store_id);

alter table public.stores
  add constraint stores_default_design_fk
  foreign key (default_design_id, id) references public.designs (id, store_id)
  on delete set null (default_design_id);

alter table public.stores
  add constraint stores_logo_own check (logo_path is null or logo_path like id::text || '/%');

-- ── 스트럭쳐 ────────────────────────────────────────────────────────────
create table public.structures (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 500),
  is_default boolean not null default false,
  is_template boolean not null default false,
  auto_advance boolean not null default true,      -- 레벨 시간이 끝나면 자동으로 다음 레벨
  allow_manual boolean not null default true,      -- 운영자의 레벨 이동 버튼 허용
  after_last text not null default 'hold' check (after_last in ('hold', 'repeat', 'finish')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, store_id)
);
create index structures_store_idx on public.structures (store_id);
create unique index structures_one_default on public.structures (store_id) where is_default;

create table public.structure_levels (
  id uuid primary key default gen_random_uuid(),
  structure_id uuid not null,
  store_id uuid not null,
  position int not null check (position >= 0),
  kind text not null default 'level' check (kind in ('level', 'break')),
  small_blind bigint not null default 0 check (small_blind between 0 and 100000000000),
  big_blind bigint not null default 0 check (big_blind between 0 and 100000000000),
  ante bigint not null default 0 check (ante between 0 and 100000000000),
  duration_sec int not null check (duration_sec between 10 and 86400),
  note text not null default '' check (char_length(note) <= 120),
  is_enabled boolean not null default true,
  video_id uuid,                                   -- 이 브레이크에 지정한 영상
  foreign key (structure_id, store_id) references public.structures (id, store_id) on delete cascade,
  foreign key (video_id, store_id) references public.videos (id, store_id) on delete set null (video_id),
  unique (structure_id, position)
);
create index structure_levels_store_idx on public.structure_levels (store_id);

-- ── 토너먼트 ────────────────────────────────────────────────────────────
create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  logo_path text,
  event_date date,
  start_at timestamptz,
  auto_start boolean not null default false,
  entries int check (entries is null or entries between 0 and 100000),
  starting_chips bigint check (starting_chips is null or starting_chips between 0 and 100000000000),
  structure_id uuid,
  design_id uuid,
  design_config jsonb check (design_config is null or (jsonb_typeof(design_config) = 'object' and pg_column_size(design_config) < 16000)),
  break_video jsonb not null default '{"mode":"none"}' check (jsonb_typeof(break_video) = 'object' and pg_column_size(break_video) < 8000),
  is_public boolean not null default true,
  -- 레지(참가 등록) 마감: 이 번호의 레벨이 끝날 때. null 이면 표시하지 않는다.
  reg_close_level int check (reg_close_level is null or reg_close_level between 1 and 200),
  -- 그 레벨 바로 뒤가 브레이크이면 브레이크가 끝날 때까지 받는다
  reg_close_after_break boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, store_id),
  foreign key (structure_id, store_id) references public.structures (id, store_id) on delete set null (structure_id),
  foreign key (design_id, store_id) references public.designs (id, store_id) on delete set null (design_id),
  constraint tournaments_logo_own check (logo_path is null or logo_path like store_id::text || '/%'),
  constraint tournaments_auto_start check (not auto_start or start_at is not null)
);
create index tournaments_store_idx on public.tournaments (store_id, created_at desc);

-- ── 클락 묶음 (그룹 제어) ───────────────────────────────────────────────
create table public.clock_groups (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now(),
  unique (id, store_id)
);
create index clock_groups_store_idx on public.clock_groups (store_id);

-- ── 클락 ────────────────────────────────────────────────────────────────
-- 상태는 "어느 단계의 몇 ms 지점에서(anchor_at 기준) 흐르기 시작했는지"만 저장한다.
-- 현재 레벨과 남은 시간은 화면과 서버가 같은 규칙으로 계산한다 (app.clock_resolve).
create table public.tournament_clocks (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  tournament_id uuid not null,
  label text not null default '' check (char_length(label) <= 40),
  group_id uuid,
  design_id uuid,
  sort_order int not null default 0,
  is_hidden boolean not null default false,        -- 손님 화면에서 숨김
  display_key text not null default replace(gen_random_uuid()::text, '-', ''),  -- 비공개 클락을 TV 에 띄우는 링크용

  -- 스트럭쳐 사본: 원본을 나중에 고쳐도 진행 중인 게임은 바뀌지 않는다
  structure_name text not null default '',
  timeline jsonb not null default '[]' check (jsonb_typeof(timeline) = 'array'),
  auto_advance boolean not null default true,
  allow_manual boolean not null default true,
  after_last text not null default 'hold' check (after_last in ('hold', 'repeat', 'finish')),

  -- 상태 (clock_command 로만 바뀐다)
  status text not null default 'scheduled' check (status in ('scheduled', 'running', 'paused', 'finished')),
  seg_index int not null default 0 check (seg_index >= 0),
  seg_elapsed_ms bigint not null default 0,
  anchor_at timestamptz,
  break_ms bigint not null default 0 check (break_ms >= 0),            -- 즉석 브레이크 남은 시간
  break_total_ms bigint not null default 0 check (break_total_ms >= 0),
  armed_at timestamptz not null default now(),     -- 예약 자동 시작은 start_at 이 이 시각보다 뒤일 때만 작동
  version int not null default 1,                  -- 조작할 때마다 +1 (동시 조작 충돌 감지)
  meta_rev int not null default 1,                 -- 표시 정보(이름·디자인·스트럭쳐)가 바뀌면 +1
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,

  unique (id, store_id),
  foreign key (tournament_id, store_id) references public.tournaments (id, store_id) on delete cascade,
  foreign key (group_id, store_id) references public.clock_groups (id, store_id) on delete set null (group_id),
  foreign key (design_id, store_id) references public.designs (id, store_id) on delete set null (design_id),
  constraint clocks_running_anchor check (status <> 'running' or anchor_at is not null)
);
create index tournament_clocks_store_idx on public.tournament_clocks (store_id, status);
create index tournament_clocks_tournament_idx on public.tournament_clocks (tournament_id);

-- ── 운영 기록 ───────────────────────────────────────────────────────────
create table public.clock_events (
  id bigint generated always as identity primary key,
  store_id uuid not null,
  clock_id uuid not null,
  tournament_id uuid not null,
  actor_id uuid,
  actor_name text not null default '',
  kind text not null,
  detail jsonb not null default '{}',
  before jsonb,
  after jsonb,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (clock_id, store_id) references public.tournament_clocks (id, store_id) on delete cascade
);
create index clock_events_clock_idx on public.clock_events (clock_id, id desc);
create index clock_events_store_idx on public.clock_events (store_id, created_at desc);

-- ── 멀티 화면 배치 ──────────────────────────────────────────────────────
create table public.multi_layouts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  config jsonb not null default '{}' check (jsonb_typeof(config) = 'object' and pg_column_size(config) < 16000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index multi_layouts_store_idx on public.multi_layouts (store_id);

-- ── 서비스 전체 설정 ────────────────────────────────────────────────────
create table public.public_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.public_settings (key, value) values
  ('site_name', '"POKER CLOCK"'),
  ('notice', '""'),
  ('allow_video_upload', 'true');

-- ── updated_at 자동 갱신 ────────────────────────────────────────────────
create function app.touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger touch before update on public.stores for each row execute function app.touch_updated_at();
create trigger touch before update on public.users for each row execute function app.touch_updated_at();
create trigger touch before update on public.videos for each row execute function app.touch_updated_at();
create trigger touch before update on public.designs for each row execute function app.touch_updated_at();
create trigger touch before update on public.structures for each row execute function app.touch_updated_at();
create trigger touch before update on public.tournaments for each row execute function app.touch_updated_at();
create trigger touch before update on public.multi_layouts for each row execute function app.touch_updated_at();
create trigger touch before update on public.public_settings for each row execute function app.touch_updated_at();
