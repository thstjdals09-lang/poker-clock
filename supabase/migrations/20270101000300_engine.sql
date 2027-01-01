-- 클락 엔진 (서버 쪽). 화면의 src/engine/clock.ts 와 같은 규칙이어야 한다.
-- 두 구현이 같은 결과를 내는지는 tests/db/engine-parity.test.ts 가 무작위 입력으로 비교한다.

-- ── 시각 ↔ ms ───────────────────────────────────────────────────────────
create function app.ms(p_ts timestamptz) returns bigint
language sql immutable set search_path = '' as $$
  select floor(extract(epoch from p_ts) * 1000)::bigint
$$;

create function app.from_ms(p_ms bigint) returns timestamptz
language sql immutable set search_path = '' as $$
  select timestamptz 'epoch' + p_ms * interval '1 millisecond'
$$;

create function app.now_ms_trunc() returns timestamptz
language sql volatile set search_path = '' as $$
  select date_trunc('milliseconds', clock_timestamp())
$$;

-- ── 타임라인 (스트럭쳐 사본) ────────────────────────────────────────────
-- 형식: [{k:'L', n:레벨번호, sb, bb, ante, d:초, note} | {k:'B', n:브레이크번호, d:초, note, vid:영상id|null}]
-- 화면이 그대로 믿고 계산하므로 저장 전에 항상 이 함수로 모양을 맞춘다.
create function app.timeline_normalize(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  e jsonb;
  v_out jsonb := '[]'::jsonb;
  v_level int := 0;
  v_break int := 0;
  v_kind text;
  v_d bigint;
  v_vid text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'timeline must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p) > 300 then
    raise exception 'too many levels' using errcode = '22023';
  end if;
  for e in select value from jsonb_array_elements(p)
  loop
    if jsonb_typeof(e) <> 'object' then
      raise exception 'invalid level' using errcode = '22023';
    end if;
    v_kind := e ->> 'k';
    if v_kind is null or v_kind not in ('L', 'B') then
      raise exception 'invalid level kind' using errcode = '22023';
    end if;
    if jsonb_typeof(e -> 'd') is distinct from 'number' then
      raise exception 'invalid duration' using errcode = '22023';
    end if;
    v_d := floor((e ->> 'd')::numeric)::bigint;
    if v_d < 10 or v_d > 86400 then
      raise exception 'duration out of range' using errcode = '22023';
    end if;
    if v_kind = 'L' then
      v_level := v_level + 1;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'k', 'L', 'n', v_level,
        'sb', app.json_amount(e -> 'sb'),
        'bb', app.json_amount(e -> 'bb'),
        'ante', app.json_amount(e -> 'ante'),
        'd', v_d,
        'note', left(coalesce(e ->> 'note', ''), 120)));
    else
      v_break := v_break + 1;
      v_vid := e ->> 'vid';
      if v_vid is not null and v_vid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        v_vid := null;
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'k', 'B', 'n', v_break, 'd', v_d,
        'note', left(coalesce(e ->> 'note', ''), 120),
        'vid', v_vid));
    end if;
  end loop;
  return v_out;
end $$;

-- 블라인드 금액: 숫자가 아니거나 범위를 벗어나면 0
create function app.json_amount(p jsonb) returns bigint
language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(p) = 'number' and (p #>> '{}')::numeric between 0 and 100000000000
      then floor((p #>> '{}')::numeric)::bigint
    else 0
  end
$$;

create function app.timeline_from_structure(p_structure uuid, p_store uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.timeline_normalize(coalesce(jsonb_agg(jsonb_build_object(
      'k', case l.kind when 'break' then 'B' else 'L' end,
      'sb', l.small_blind, 'bb', l.big_blind, 'ante', l.ante,
      'd', l.duration_sec, 'note', l.note, 'vid', l.video_id
    ) order by l.position), '[]'::jsonb))
  from public.structure_levels l
  where l.structure_id = p_structure and l.store_id = p_store and l.is_enabled
$$;

create function app.seg_ms(p_timeline jsonb, p_index int) returns bigint
language sql immutable set search_path = '' as $$
  select ((p_timeline -> p_index ->> 'd')::bigint) * 1000
$$;

-- ── 현재 상태 계산 ──────────────────────────────────────────────────────
create type app.clock_state as (
  status text,
  seg_index int,
  seg_elapsed_ms bigint,
  break_ms bigint
);

-- p_now 시점의 상태를 돌려준다. 저장된 값은 바꾸지 않는다.
--   · 예약 자동 시작: status 가 scheduled 여도 start_at 이 지났으면 그 시각에 시작한 것으로 본다
--     (단, start_at 이 armed_at 보다 뒤일 때만. 지난 시각으로 만든 게임이나 초기화한 게임은 자동 시작하지 않는다)
--   · 즉석 브레이크(break_ms)는 레벨 시간보다 먼저 흐른다
--   · auto_advance 가 꺼져 있으면 레벨 끝에서 멈춰 운영자의 조작을 기다린다
--   · 마지막 단계가 끝나면 after_last 에 따라 유지 / 반복 / 종료
create function app.clock_resolve(
  c public.tournament_clocks, p_start_at timestamptz, p_auto_start boolean, p_now timestamptz
) returns app.clock_state
language plpgsql immutable set search_path = '' as $$
declare
  n int := jsonb_array_length(c.timeline);
  st text := c.status;
  idx int := c.seg_index;
  el bigint := c.seg_elapsed_ms;
  brk bigint := c.break_ms;
  anchor timestamptz := c.anchor_at;
  dt bigint;
  dur bigint;
begin
  if st = 'scheduled' then
    if p_auto_start and p_start_at is not null and n > 0
       and app.ms(p_start_at) > app.ms(c.armed_at) and app.ms(p_now) >= app.ms(p_start_at) then
      st := 'running'; anchor := p_start_at; idx := 0; el := 0; brk := 0;
    else
      return row('scheduled', 0, 0, 0)::app.clock_state;
    end if;
  end if;

  if st <> 'running' or anchor is null or n = 0 then
    return row(st, idx, el, brk)::app.clock_state;
  end if;

  if idx > n - 1 then idx := n - 1; end if;
  dt := greatest(0, app.ms(p_now) - app.ms(anchor));

  if brk > 0 then
    if dt < brk then
      return row('running', idx, el, brk - dt)::app.clock_state;
    end if;
    dt := dt - brk;
    brk := 0;
  end if;

  el := el + dt;
  loop
    dur := app.seg_ms(c.timeline, idx);
    exit when el < dur;
    if not c.auto_advance then
      el := dur;
      exit;
    end if;
    if idx < n - 1 then
      el := el - dur;
      idx := idx + 1;
      continue;
    end if;
    if c.after_last = 'repeat' then
      el := el % dur;
    elsif c.after_last = 'finish' then
      st := 'finished';
      el := dur;
    else
      el := dur;
    end if;
    exit;
  end loop;

  return row(st, idx, el, brk)::app.clock_state;
end $$;

-- 자동으로 끝나는 시각 (흐르는 중이고 자동 진행일 때만). 손님 목록에서 오래된 게임을 거르는 데 쓴다.
create function app.clock_ends_at(c public.tournament_clocks, p_start_at timestamptz, p_auto_start boolean)
returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  n int := jsonb_array_length(c.timeline);
  v_anchor timestamptz := c.anchor_at;
  v_idx int := c.seg_index;
  v_el bigint := c.seg_elapsed_ms;
  v_brk bigint := c.break_ms;
  v_rest bigint;
begin
  if n = 0 or not c.auto_advance or c.after_last = 'repeat' then
    return null;
  end if;
  if c.status = 'scheduled' then
    if p_auto_start and p_start_at is not null and app.ms(p_start_at) > app.ms(c.armed_at) then
      v_anchor := p_start_at; v_idx := 0; v_el := 0; v_brk := 0;
    else
      return null;
    end if;
  elsif c.status <> 'running' or v_anchor is null then
    return null;
  end if;
  select coalesce(sum((e.value ->> 'd')::bigint), 0) * 1000 into v_rest
  from jsonb_array_elements(c.timeline) with ordinality as e(value, ord)
  where e.ord - 1 >= v_idx;
  return v_anchor + (v_brk + v_rest - v_el) * interval '1 millisecond';
end $$;

-- ── 공개 조건 ───────────────────────────────────────────────────────────
-- 손님 목록에 보여도 되는 클락인가 (권한)
create function app.clock_public_ok(c public.tournament_clocks, t public.tournaments, s public.stores)
returns boolean
language sql immutable set search_path = '' as $$
  select t.is_public and t.archived_at is null and not c.is_hidden and s.is_active and s.is_listed
$$;

-- 손님 목록에 지금 올릴 만한 클락인가 (오래된 게임 거르기). 직접 링크(public_clock)에는 적용하지 않는다.
create function app.clock_listed_now(c public.tournament_clocks, t public.tournaments, p_now timestamptz)
returns boolean
language sql stable set search_path = '' as $$
  select case
    when c.status = 'finished' then c.finished_at > p_now - interval '6 hours'
    when c.status = 'paused' then c.updated_at > p_now - interval '24 hours'
    when c.status = 'running'
      then coalesce(app.clock_ends_at(c, t.start_at, t.auto_start), c.updated_at + interval '24 hours')
           > p_now - interval '6 hours'
    when t.auto_start and t.start_at is not null and app.ms(t.start_at) > app.ms(c.armed_at) and t.start_at <= p_now
      then coalesce(app.clock_ends_at(c, t.start_at, t.auto_start), t.start_at + interval '24 hours')
           > p_now - interval '6 hours'
    else coalesce(
           t.start_at,
           ((t.event_date + 1)::timestamp at time zone 'Asia/Seoul'),
           c.created_at + interval '14 days'
         ) > p_now - interval '6 hours'
  end
$$;

-- ── JSON 만들기 ─────────────────────────────────────────────────────────
-- 상태만 (실시간 신호를 받은 화면이 다시 읽는 작은 묶음)
create function app.clock_state_json(c public.tournament_clocks, t public.tournaments, s public.stores) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id,
    'version', c.version,
    'meta_rev', c.meta_rev,
    'assets_rev', s.assets_rev,
    'status', c.status,
    'seg_index', c.seg_index,
    'seg_elapsed_ms', c.seg_elapsed_ms,
    'anchor_ms', app.ms(c.anchor_at),
    'break_ms', c.break_ms,
    'break_total_ms', c.break_total_ms,
    'armed_ms', app.ms(c.armed_at),
    'started_ms', app.ms(c.started_at),
    'finished_ms', app.ms(c.finished_at),
    'start_ms', app.ms(t.start_at),
    'auto_start', t.auto_start
  )
$$;

-- 기록·되돌리기용 상태 사본
create function app.clock_snapshot(c public.tournament_clocks) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'status', c.status,
    'seg_index', c.seg_index,
    'seg_elapsed_ms', c.seg_elapsed_ms,
    'anchor_ms', app.ms(c.anchor_at),
    'break_ms', c.break_ms,
    'break_total_ms', c.break_total_ms,
    'armed_ms', app.ms(c.armed_at),
    'started_ms', app.ms(c.started_at),
    'finished_ms', app.ms(c.finished_at)
  )
$$;

-- 클락에 적용할 디자인: 클락 지정 → 토너먼트 전용 → 토너먼트 지정 → 매장 기본 → 없음(화면의 기본 템플릿)
create function app.design_for(c public.tournament_clocks, t public.tournaments, s public.stores) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select d.config from public.designs d where d.id = c.design_id and d.store_id = c.store_id),
    t.design_config,
    (select d.config from public.designs d where d.id = t.design_id and d.store_id = c.store_id),
    (select d.config from public.designs d where d.id = s.default_design_id and d.store_id = c.store_id),
    '{}'::jsonb
  )
$$;

-- 이 클락의 브레이크에서 쓸 수 있는 영상 목록 (같은 매장의 켜진 영상만)
create function app.videos_for(c public.tournament_clocks, t public.tournaments) returns jsonb
language sql stable security definer set search_path = '' as $$
  with ids as (
    select x.id
    from jsonb_array_elements_text(
           case when jsonb_typeof(t.break_video -> 'ids') = 'array' then t.break_video -> 'ids' else '[]'::jsonb end
         ) as x(id)
    union
    select e.value ->> 'vid'
    from jsonb_array_elements(c.timeline) as e(value)
    where e.value ->> 'vid' is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'title', v.title, 'source', v.source,
      'youtube_id', v.youtube_id, 'path', v.storage_path, 'thumb', v.thumbnail_path
    ) order by v.created_at), '[]'::jsonb)
  from public.videos v
  where v.store_id = c.store_id and v.is_enabled and v.id::text in (select id from ids)
$$;

-- p_detail: 디자인·영상 포함 (상세 화면)   p_private: 운영자만 보는 값 포함
create function app.clock_json(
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

-- 변경 확인용 값(public_pulse·store_pulse)에 쓰는 id 의 숫자 표현: 앞 8자리(16진수). 화면은 parseInt(id.slice(0, 8), 16) 로 같은 값을 얻는다.
create function app.pulse_id(p_id uuid) returns bigint
language sql immutable set search_path = '' as $$
  select ('x' || substr(p_id::text, 1, 8))::bit(32)::bigint
$$;
