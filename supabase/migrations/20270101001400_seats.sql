-- 좌석 배치.
-- 참가자 이름을 넣고 테이블 수·자리 수를 정하면 자리를 무작위로 뽑는다. 탈락 처리, 자리 옮기기,
-- 테이블 인원 균형 맞추기, 테이블 닫기(남은 사람을 다른 테이블로)를 하고, 매장이 켜면 손님에게 좌석표를 보여 준다.
--
--   매장 계정(운영자·직원) : 읽기와 진행(추가·뽑기·옮기기·탈락·균형·테이블 닫기)은 함수로만.
--                             좌석 테이블(seat_settings·seat_players)은 누구에게도 직접 열지 않는다 (읽기도 함수로만).
--   운영자만                : 손님 공개 켜고 끄기, 전체 다시 뽑기, 전체 비우기, 자리에 앉은 사람·탈락자의 이름 지우기
--   손님                    : 매장이 공개를 켠 공개 게임의 좌석표만 (이름·테이블·자리). 탈락자와 대기자의 이름은 내려가지 않는다.
--                             게임이 손님 목록에서 내려가면(끝나고 6시간 뒤 등) 좌석표도 함께 닫힌다.
--
-- 참가자 이름은 매장이 적는 글자다(닉네임 권장). 게임(토너먼트)을 지우면 함께 지워진다.

-- 손님에게 좌석표 공개 (운영자가 켠다). 토너먼트에 두어, 바뀌면 클락 화면이 따라오게 한다 (좌석표 링크).
alter table public.tournaments
  add column seat_public boolean not null default false;

-- 테이블 수·자리 수·닫은 테이블. 토너먼트 표에 두지 않은 까닭:
--   · 운영자는 토너먼트 표를 직접 고칠 수 있어, 거기에 두면 "앉은 사람이 있는 테이블은 없앨 수 없다"는 검사를 건너뛸 수 있다
--   · 토너먼트가 바뀌면 그 게임의 모든 클락 화면이 다시 읽는다. 테이블 하나 닫을 때마다 TV·손님 화면을 깨울 까닭이 없다
create table public.seat_settings (
  tournament_id uuid primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  seat_tables int not null default 0 check (seat_tables between 0 and 50),
  seat_size int not null default 9 check (seat_size between 2 and 10),
  seat_closed int[] not null default '{}' check (cardinality(seat_closed) <= 50 and array_position(seat_closed, null) is null),
  -- 마지막으로 사람을 옮긴 일(균형 맞추기·테이블 닫기): 응답을 놓쳤거나 다른 화면에서도 다시 볼 수 있게 남긴다
  last_moves jsonb,
  updated_at timestamptz not null default now(),
  foreign key (tournament_id, store_id) references public.tournaments (id, store_id) on delete cascade
);
create trigger touch before update on public.seat_settings for each row execute function app.touch_updated_at();
alter table public.seat_settings enable row level security;

create table public.seat_players (
  id uuid primary key default gen_random_uuid(),
  -- 넣은 차례 (한 번에 여러 명을 넣으면 시각이 같아서 따로 둔다)
  no bigint generated always as identity,
  store_id uuid not null references public.stores (id) on delete cascade,
  tournament_id uuid not null,
  name text not null check (char_length(name) between 1 and 30),
  status text not null default 'waiting' check (status in ('waiting', 'seated', 'out')),
  table_no int,
  seat_no int,
  out_at timestamptz,
  -- 탈락하기 직전의 자리: 잘못 누른 탈락을 되돌릴 때 그 자리가 비어 있으면 다시 앉힌다
  last_table int,
  last_seat int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 다른 매장의 게임에 붙을 수 없다
  foreign key (tournament_id, store_id) references public.tournaments (id, store_id) on delete cascade,
  -- 자리에 앉은 사람만 테이블·자리 번호를 가진다 (비어 있는 값이 검사를 통과하지 않게 is not null 을 적는다)
  constraint seat_players_place check (
    (status = 'seated' and table_no is not null and seat_no is not null and table_no between 1 and 50 and seat_no between 1 and 10)
    or (status <> 'seated' and table_no is null and seat_no is null)
  )
);
-- 한 자리에는 한 사람
create unique index seat_players_seat on public.seat_players (tournament_id, table_no, seat_no) where status = 'seated';
create index seat_players_tournament on public.seat_players (tournament_id);
create trigger touch before update on public.seat_players for each row execute function app.touch_updated_at();

-- 정책도 권한도 주지 않는다: 읽기와 쓰기 모두 아래 함수로만 한다.
-- (직접 읽게 하면 넣은 차례 번호 no 로 서비스 전체의 참가자 수를 짐작할 수 있다)
alter table public.seat_players enable row level security;

-- ── 안에서 쓰는 도우미 ──────────────────────────────────────────────────
-- 함수들이 주고받는 한 게임의 좌석 설정
create type app.seat_ctx as (
  id uuid, name text, seat_tables int, seat_size int, seat_closed int[], seat_public boolean, last_moves jsonb
);

-- 잠그지 않고 읽는다 (설정을 아직 한 번도 하지 않은 게임은 테이블 0개)
create function app.seat_ctx_of(t public.tournaments) returns app.seat_ctx
language sql stable security definer set search_path = '' as $$
  select row(t.id, t.name, coalesce(g.seat_tables, 0), coalesce(g.seat_size, 9), coalesce(g.seat_closed, '{}'), t.seat_public, g.last_moves)::app.seat_ctx
  from (select 1) one left join public.seat_settings g on g.tournament_id = t.id
$$;

-- 이 매장의 게임인지 확인하고 잠근다 (같은 게임의 자리 작업을 줄 세운다)
create function app.seat_lock(p_tournament_id uuid, p_store uuid) returns app.seat_ctx
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
begin
  -- for no key update: 좌석 작업끼리와 토너먼트 수정은 줄을 서고, 클락 추가처럼 이 행을 가리키기만 하는 일은 막지 않는다
  select * into t from public.tournaments x where x.id = p_tournament_id and x.store_id = p_store for no key update;
  if not found then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;
  insert into public.seat_settings (tournament_id, store_id) values (t.id, t.store_id) on conflict (tournament_id) do nothing;
  return app.seat_ctx_of(t);
end $$;

-- 손님에게 좌석표를 보여도 되는가: 매장이 공개를 켰고, 손님 목록에 지금 올라 있는 클락이 하나라도 있는 게임.
-- 게임이 끝나고 6시간이 지나는 등 목록에서 내려가면 좌석표도 닫힌다 (이름이 끝없이 공개되지 않게).
-- 클락 화면의 좌석표 링크(clock_json 의 seat_public)와 손님 좌석표(public_seats)가 같은 기준을 쓴다.
create function app.seat_public_ok(t public.tournaments) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when t.seat_public and t.is_public and t.archived_at is null then exists (
    select 1 from public.tournament_clocks c join public.stores s on s.id = t.store_id
    where c.tournament_id = t.id and app.clock_public_ok(c, t, s) and app.clock_listed_now(c, t, now())
  ) else false end
$$;

-- 누가 했는지 (운영 기록과 같은 모양: 직원은 "표시 이름 (아이디)")
create function app.seat_actor() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when u.role = 'store_staff' and u.display_name <> '' then u.display_name || ' (' || u.login_id || ')'
                else coalesce(nullif(u.display_name, ''), u.login_id) end
    from public.users u where u.id = (select auth.uid())), '')
$$;

-- 마지막으로 사람을 옮긴 일을 남긴다
create function app.seat_remember(p_tournament_id uuid, p_kind text, p_table int, p_moves jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.seat_settings g
  set last_moves = jsonb_build_object('kind', p_kind, 'table', p_table, 'by', app.seat_actor(), 'at_ms', app.ms(now()), 'moves', p_moves)
  where g.tournament_id = p_tournament_id
$$;

-- 열려 있는 테이블 가운데 사람이 가장 적고 빈 자리가 있는 테이블. 없으면 null
create function app.seat_pick_table(t app.seat_ctx) returns int
language sql volatile security definer set search_path = '' as $$
  select g.n
  from generate_series(1, t.seat_tables) g(n)
  left join lateral (
    select count(*) as c from public.seat_players p
    where p.tournament_id = t.id and p.status = 'seated' and p.table_no = g.n
  ) x on true
  where g.n <> all (t.seat_closed) and x.c < t.seat_size
  order by x.c, random()
  limit 1
$$;

-- 그 테이블의 빈 자리 하나 (무작위). 없으면 null
create function app.seat_pick_seat(t app.seat_ctx, p_table int) returns int
language sql volatile security definer set search_path = '' as $$
  select g.n
  from generate_series(1, t.seat_size) g(n)
  where not exists (
    select 1 from public.seat_players p
    where p.tournament_id = t.id and p.status = 'seated' and p.table_no = p_table and p.seat_no = g.n
  )
  order by random()
  limit 1
$$;

-- 운영 화면에 알린다 (좌석 화면이 다시 읽는다)
create function app.seat_signal(p_store uuid, p_tournament_id uuid) returns void
language sql security definer set search_path = '' as $$
  select app.signal('ops:' || p_store, 'change', jsonb_build_object('t', 'seat_players', 'id', p_tournament_id))
$$;

-- ── 읽기 ────────────────────────────────────────────────────────────────
-- 손님용(p_public)에는 꼭 필요한 것만 담는다: 앉은 사람의 이름·자리와 앉은 인원.
-- 대기·탈락 인원, 닫은 테이블, 내부 번호, 마지막 이동 기록은 매장 계정에게만 간다.
create function app.seat_chart_json(t app.seat_ctx, p_public boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('tournament_id', t.id, 'name', t.name, 'tables', t.seat_tables, 'size', t.seat_size)
  || case when p_public then jsonb_build_object(
      'counts', jsonb_build_object('seated', (select count(*) from public.seat_players p where p.tournament_id = t.id and p.status = 'seated')))
    else jsonb_build_object(
      'closed', to_jsonb(t.seat_closed), 'public', t.seat_public, 'last_moves', t.last_moves,
      'counts', (
        select jsonb_build_object(
          'waiting', count(*) filter (where p.status = 'waiting'),
          'seated', count(*) filter (where p.status = 'seated'),
          'out', count(*) filter (where p.status = 'out'))
        from public.seat_players p where p.tournament_id = t.id))
    end
  || jsonb_build_object(
    'players', (
      select coalesce(jsonb_agg(
        case when p_public
          then jsonb_build_object('name', p.name, 'table', p.table_no, 'seat', p.seat_no)
          else jsonb_build_object('id', p.id, 'name', p.name, 'status', p.status, 'table', p.table_no, 'seat', p.seat_no)
        end
        order by p.table_no nulls last, p.seat_no, p.no), '[]'::jsonb)
      from public.seat_players p
      where p.tournament_id = t.id and (not p_public or p.status = 'seated'))
  )
$$;

create function public.seat_chart(p_tournament_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  -- public_now: 공개를 켰더라도 지금 손님에게 실제로 보이는지 (게임이 손님 목록에서 내려갔으면 보이지 않는다)
  select app.seat_chart_json(app.seat_ctx_of(t), false) || jsonb_build_object('public_now', app.seat_public_ok(t))
  from public.tournaments t
  where t.id = p_tournament_id and t.store_id = (select app.require_member())
$$;

-- 손님용: app.seat_public_ok 를 만족하는 게임만. 자리에 앉은 사람의 이름·테이블·자리만 내려간다.
create function public.public_seats(p_tournament_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.seat_chart_json(app.seat_ctx_of(t), true) || jsonb_build_object('store', jsonb_build_object('name', s.name, 'slug', s.slug))
  from public.tournaments t
  join public.stores s on s.id = t.store_id
  where t.id = p_tournament_id and app.seat_public_ok(t)
$$;

-- ── 진행 (운영자·직원) ──────────────────────────────────────────────────
-- 참가자 추가. 이름은 앞뒤 공백을 빼고 30자까지. 빈 줄은 건너뛴다. 게임당 300명까지.
create function public.seat_add(p_tournament_id uuid, p_names text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
  v_names text[];
  v_have int;
begin
  -- 큰 배열은 다듬기 전에 거절한다
  if cardinality(coalesce(p_names, '{}')) > 1000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  -- 보이지 않는 글자(폭 없는 공백·방향 표시·한글 채움 문자)를 지우고, 제어 문자와 공백 묶음은 공백 하나로 바꾼다.
  -- 아주 긴 글자는 다듬기 전에 200자로 자른다.
  -- 그러지 않으면 빈 이름처럼 보이는 이름이 손님 좌석표에 나올 수 있다.
  select coalesce(array_agg(x.n order by x.ord), '{}') into v_names
  from (
    select left(btrim(regexp_replace(regexp_replace(left(n, 200),
             '[\u00AD\u115F\u1160\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]', '', 'g'),
             '[[:cntrl:][:space:]\u00A0]+', ' ', 'g')), 30) as n, ord
    from unnest(coalesce(p_names, '{}')) with ordinality as u(n, ord)
  ) x
  where x.n <> '';
  if cardinality(v_names) = 0 then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  select count(*) into v_have from public.seat_players p where p.tournament_id = t.id;
  if v_have + cardinality(v_names) > 300 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  insert into public.seat_players (store_id, tournament_id, name)
  select v_store, t.id, n from unnest(v_names) with ordinality as u(n, ord) order by ord;
  perform app.seat_signal(v_store, t.id);
  return jsonb_build_object('ok', true, 'added', cardinality(v_names));
end $$;

-- 테이블 수와 테이블당 자리 수. 사람이 앉아 있는 테이블·자리를 없애는 값은 받지 않는다.
create function public.seat_setup(p_tournament_id uuid, p_tables int, p_size int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
begin
  if p_tables is null or p_tables not between 1 and 50 or p_size is null or p_size not between 2 and 10 then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if exists (
    select 1 from public.seat_players p
    where p.tournament_id = t.id and p.status = 'seated' and (p.table_no > p_tables or p.seat_no > p_size)
  ) then
    return jsonb_build_object('ok', false, 'error', 'in_use');
  end if;
  update public.seat_settings x
  set seat_tables = p_tables, seat_size = p_size,
      seat_closed = coalesce((select array_agg(c order by c) from unnest(x.seat_closed) c where c <= p_tables), '{}')
  where x.tournament_id = t.id;
  perform app.seat_signal(v_store, t.id);
  return jsonb_build_object('ok', true);
end $$;

-- 자리 뽑기. p_all = false: 기다리는 사람만 빈 자리에 / true: 탈락하지 않은 모두를 처음부터 다시
-- 사람이 적은 테이블부터 채워 테이블 인원이 고르게 된다. 자리가 모자라면 아무것도 바꾸지 않는다.
-- 전체 다시 뽑기는 되돌릴 수 없어 운영자만 한다 (클락의 초기화를 운영자만 하는 것과 같다).
create function public.seat_draw(p_tournament_id uuid, p_all boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
  v_open int;
  v_need int;
  v_taken int := 0;
  r record;
  v_table int;
  v_seat int;
  v_n int := 0;
begin
  if coalesce(p_all, false) and app.current_store_id() is null then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if t.seat_tables < 1 then
    return jsonb_build_object('ok', false, 'error', 'no_tables');
  end if;
  select count(*) into v_open from generate_series(1, t.seat_tables) g(n) where g.n <> all (t.seat_closed);
  if coalesce(p_all, false) then
    select count(*) into v_need from public.seat_players p where p.tournament_id = t.id and p.status <> 'out';
  else
    select count(*) into v_need from public.seat_players p where p.tournament_id = t.id and p.status = 'waiting';
    select count(*) into v_taken from public.seat_players p where p.tournament_id = t.id and p.status = 'seated';
  end if;
  if v_need = 0 then
    return jsonb_build_object('ok', false, 'error', 'nobody');
  end if;
  if v_need + v_taken > v_open * t.seat_size then
    return jsonb_build_object('ok', false, 'error', 'no_room', 'need', v_need + v_taken, 'room', v_open * t.seat_size);
  end if;
  if coalesce(p_all, false) then
    update public.seat_players p set status = 'waiting', table_no = null, seat_no = null
    where p.tournament_id = t.id and p.status = 'seated';
    -- 다시 뽑기 전의 자리는 이제 뜻이 없다: 탈락자가 돌아갈 자리와 마지막 이동 기록을 지운다
    update public.seat_players p set last_table = null, last_seat = null
    where p.tournament_id = t.id and p.status = 'out' and p.last_table is not null;
    update public.seat_settings g set last_moves = null where g.tournament_id = t.id and g.last_moves is not null;
  end if;
  for r in
    select p.id from public.seat_players p where p.tournament_id = t.id and p.status = 'waiting' order by random()
  loop
    v_table := app.seat_pick_table(t);
    v_seat := app.seat_pick_seat(t, v_table);
    update public.seat_players p set status = 'seated', table_no = v_table, seat_no = v_seat where p.id = r.id;
    v_n := v_n + 1;
  end loop;
  perform app.seat_signal(v_store, t.id);
  return jsonb_build_object('ok', true, 'seated', v_n);
end $$;

-- 한 사람의 상태를 바꾼다.
--   p_action: 'move'(p_table·p_seat 자리로. 자리를 비우면 그 테이블의 빈 자리 아무 데나) · 'wait'(자리에서 일으켜 대기로)
--             'out'(탈락) · 'back'(탈락 취소: 앉아 있던 자리가 비어 있으면 그 자리로, 아니면 대기로)
--             'remove'(잘못 넣은 이름 지우기: 직원은 기다리는 사람만, 앉은 사람·탈락자는 운영자만)
create function public.seat_player(p_player_id uuid, p_action text, p_table int default null, p_seat int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_tournament uuid;
  t app.seat_ctx;
  p public.seat_players;
  v_table int := p_table;
  v_seat int := p_seat;
begin
  select x.tournament_id into v_tournament from public.seat_players x where x.id = p_player_id and x.store_id = v_store;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  t := app.seat_lock(v_tournament, v_store);
  select * into p from public.seat_players x where x.id = p_player_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if p_action = 'move' then
    if p.status = 'out' then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    if p_table is null or p_table not between 1 and t.seat_tables or p_table = any (t.seat_closed)
       or (v_seat is not null and v_seat not between 1 and t.seat_size) then
      return jsonb_build_object('ok', false, 'error', 'invalid_args');
    end if;
    if v_seat is null and p.status = 'seated' and p.table_no = p_table then
      -- 같은 테이블에서 "아무 데나"는 지금 자리 그대로다 (꽉 찬 테이블에서 자기 자리 때문에 거절되지 않게)
      return jsonb_build_object('ok', true, 'table', p.table_no, 'seat', p.seat_no);
    end if;
    if v_seat is null then
      v_seat := app.seat_pick_seat(t, p_table);
      if v_seat is null then
        return jsonb_build_object('ok', false, 'error', 'taken');
      end if;
    elsif exists (
      select 1 from public.seat_players x
      where x.tournament_id = t.id and x.status = 'seated' and x.table_no = p_table and x.seat_no = v_seat and x.id <> p.id
    ) then
      return jsonb_build_object('ok', false, 'error', 'taken');
    end if;
    update public.seat_players x set status = 'seated', table_no = p_table, seat_no = v_seat where x.id = p.id;
  elsif p_action = 'wait' then
    if p.status <> 'seated' then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    update public.seat_players x set status = 'waiting', table_no = null, seat_no = null where x.id = p.id;
  elsif p_action = 'out' then
    if p.status = 'out' then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    update public.seat_players x
    set status = 'out', table_no = null, seat_no = null, out_at = now(), last_table = p.table_no, last_seat = p.seat_no
    where x.id = p.id;
  elsif p_action = 'back' then
    if p.status <> 'out' then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    -- 앉아 있던 자리가 아직 있고 비어 있으면 그 자리로 돌려보낸다
    if p.last_table between 1 and t.seat_tables and p.last_table <> all (t.seat_closed) and p.last_seat between 1 and t.seat_size
       and not exists (
         select 1 from public.seat_players x
         where x.tournament_id = t.id and x.status = 'seated' and x.table_no = p.last_table and x.seat_no = p.last_seat
       ) then
      v_table := p.last_table;
      v_seat := p.last_seat;
      update public.seat_players x
      set status = 'seated', table_no = v_table, seat_no = v_seat, out_at = null, last_table = null, last_seat = null
      where x.id = p.id;
    else
      v_table := null;
      v_seat := null;
      update public.seat_players x set status = 'waiting', out_at = null, last_table = null, last_seat = null where x.id = p.id;
    end if;
  elsif p_action = 'remove' then
    if p.status <> 'waiting' and app.current_store_id() is null then
      return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    delete from public.seat_players x where x.id = p.id;
  else
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  perform app.seat_signal(v_store, t.id);
  return jsonb_build_object('ok', true,
    'table', case when p_action in ('move', 'back') then v_table end, 'seat', case when p_action in ('move', 'back') then v_seat end);
end $$;

-- 균형 맞추기: 가장 많은 테이블과 가장 적은 테이블의 차이가 1 이하가 될 때까지 한 명씩 옮긴다.
-- 누구를 어디로 옮겼는지 돌려준다 (진행자가 불러 줄 수 있게).
create function public.seat_balance(p_tournament_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
  v_moves jsonb := '[]'::jsonb;
  v_max int;
  v_max_n int;
  v_min int;
  v_min_n int;
  p public.seat_players;
  v_seat int;
  i int := 0;
begin
  loop
    i := i + 1;
    exit when i > 500;
    select g.n, x.c into v_max, v_max_n
    from generate_series(1, t.seat_tables) g(n)
    cross join lateral (select count(*)::int as c from public.seat_players q where q.tournament_id = t.id and q.status = 'seated' and q.table_no = g.n) x
    where g.n <> all (t.seat_closed)
    order by x.c desc, random() limit 1;
    select g.n, x.c into v_min, v_min_n
    from generate_series(1, t.seat_tables) g(n)
    cross join lateral (select count(*)::int as c from public.seat_players q where q.tournament_id = t.id and q.status = 'seated' and q.table_no = g.n) x
    where g.n <> all (t.seat_closed)
    order by x.c, random() limit 1;
    exit when v_max is null or v_min is null or v_max_n - v_min_n <= 1;
    select * into p from public.seat_players q
    where q.tournament_id = t.id and q.status = 'seated' and q.table_no = v_max order by random() limit 1;
    v_seat := app.seat_pick_seat(t, v_min);
    exit when v_seat is null;
    update public.seat_players q set table_no = v_min, seat_no = v_seat where q.id = p.id;
    v_moves := v_moves || jsonb_build_object(
      'name', p.name, 'from_table', p.table_no, 'from_seat', p.seat_no, 'to_table', v_min, 'to_seat', v_seat);
  end loop;
  if jsonb_array_length(v_moves) > 0 then
    perform app.seat_remember(t.id, 'balance', null, v_moves);
    perform app.seat_signal(v_store, t.id);
  end if;
  return jsonb_build_object('ok', true, 'moves', v_moves);
end $$;

-- 테이블 닫기·다시 열기. 닫을 때 앉아 있던 사람은 사람이 적은 다른 테이블의 빈 자리로 옮긴다.
-- 다른 테이블에 자리가 모자라면 아무것도 바꾸지 않는다.
create function public.seat_table(p_tournament_id uuid, p_table int, p_open boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
  v_moves jsonb := '[]'::jsonb;
  v_here int;
  v_room int;
  p public.seat_players;
  v_table int;
  v_seat int;
begin
  if p_table is null or p_table not between 1 and t.seat_tables then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if coalesce(p_open, false) then
    if p_table = any (t.seat_closed) then
      update public.seat_settings x set seat_closed = array_remove(x.seat_closed, p_table) where x.tournament_id = t.id;
      perform app.seat_signal(v_store, t.id);
    end if;
    return jsonb_build_object('ok', true, 'moves', v_moves);
  end if;
  if p_table = any (t.seat_closed) then
    return jsonb_build_object('ok', true, 'moves', v_moves);
  end if;
  select count(*) into v_here from public.seat_players q where q.tournament_id = t.id and q.status = 'seated' and q.table_no = p_table;
  select coalesce(sum(t.seat_size - x.c), 0) into v_room
  from generate_series(1, t.seat_tables) g(n)
  cross join lateral (select count(*)::int as c from public.seat_players q where q.tournament_id = t.id and q.status = 'seated' and q.table_no = g.n) x
  where g.n <> all (t.seat_closed) and g.n <> p_table;
  if v_here > v_room then
    return jsonb_build_object('ok', false, 'error', 'no_room', 'need', v_here, 'room', v_room);
  end if;
  update public.seat_settings x set seat_closed = array_append(x.seat_closed, p_table) where x.tournament_id = t.id;
  t.seat_closed := array_append(t.seat_closed, p_table);
  for p in
    select * from public.seat_players q where q.tournament_id = t.id and q.status = 'seated' and q.table_no = p_table order by q.seat_no
  loop
    v_table := app.seat_pick_table(t);
    v_seat := app.seat_pick_seat(t, v_table);
    update public.seat_players q set table_no = v_table, seat_no = v_seat where q.id = p.id;
    v_moves := v_moves || jsonb_build_object(
      'name', p.name, 'from_table', p.table_no, 'from_seat', p.seat_no, 'to_table', v_table, 'to_seat', v_seat);
  end loop;
  if jsonb_array_length(v_moves) > 0 then
    perform app.seat_remember(t.id, 'close', p_table, v_moves);
  end if;
  perform app.seat_signal(v_store, t.id);
  return jsonb_build_object('ok', true, 'moves', v_moves);
end $$;

-- ── 운영자만 ────────────────────────────────────────────────────────────
-- 손님에게 좌석표 공개
create function public.seat_set_public(p_tournament_id uuid, p_public boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
begin
  -- 값이 달라질 때만 고친다 (토너먼트가 바뀌면 그 게임의 클락 화면들이 다시 읽는다. 좌석표 링크가 따라 나타나고 사라진다)
  update public.tournaments x set seat_public = coalesce(p_public, false)
  where x.id = t.id and x.seat_public is distinct from coalesce(p_public, false);
  perform app.seat_signal(v_store, t.id);
end $$;

-- 전체 비우기 (참가자를 모두 지운다. 테이블 설정은 남는다)
create function public.seat_clear(p_tournament_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  t app.seat_ctx := app.seat_lock(p_tournament_id, v_store);
  v_n int;
begin
  delete from public.seat_players p where p.tournament_id = t.id;
  get diagnostics v_n = row_count;
  update public.seat_settings x set seat_closed = '{}', last_moves = null where x.tournament_id = t.id;
  perform app.seat_signal(v_store, t.id);
  return v_n;
end $$;

-- ── 클락 화면이 받는 값에 "좌석표 공개"를 더한다 (손님 클락 화면의 좌석표 링크용) ──
do $$
declare
  v_def text;
  -- 상세(p_detail)에만 넣는다: 이 값은 게임 정보 창에서만 쓰고, 목록에서는 클락마다 계산할 까닭이 없다
  v_old text := '''videos'', app.videos_for(c, t)';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname = 'clock_json';
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'unexpected body: app.clock_json';
  end if;
  execute replace(v_def, v_old, v_old || ',
      ''seat_public'', app.seat_public_ok(t)');
end $$;

-- ── 함수 실행 권한 (새 함수를 목록에 더해 다시 적용. app 스키마의 새 함수는 허용 목록에 없으므로 닫힌다) ──
create or replace function app.apply_function_grants() returns void
language plpgsql set search_path = '' as $$
declare
  f record;
  -- 손님도 실행할 수 있는 함수
  v_public text[] := array[
    'server_now', 'public_config', 'public_lobby', 'public_store', 'public_clocks', 'public_clock_states', 'public_pulse',
    'apply_store', 'report_promo', 'track_view', 'report_error', 'public_seats'
  ];
  -- 로그인한 계정만 (함수 안에서 매장·관리자 여부를 다시 확인한다)
  v_authenticated text[] := array[
    'my_context', 'update_my_profile', 'my_storage_usage',
    'clock_command', 'group_command', 'tournament_count', 'create_tournament', 'add_clock', 'duplicate_tournament',
    'store_clocks', 'store_clock', 'store_pulse', 'rotate_display_key', 'save_structure', 'duplicate_structure',
    'repeat_materialize', 'shared_structures', 'import_structure', 'my_usage', 'staff_set_active',
    'seat_chart', 'seat_add', 'seat_setup', 'seat_draw', 'seat_player', 'seat_balance', 'seat_table', 'seat_set_public', 'seat_clear',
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
