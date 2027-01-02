-- 티켓 (참가권).
-- 최고 관리자가 매장 앞으로 티켓을 발부하고, 매장은 그 티켓으로 게임을 돌린다.
-- 손님은 폰에서 할 일이 없다: 매장이 닉네임(이름)으로 회원을 찾아 "참가"를 누르면 티켓이 쓰이고 엔트리가 1 오른다.
--
--   티켓이 생기는 길   : 최고 관리자의 발부 하나뿐 (매장 재고로 들어간다)
--   티켓이 없어지는 길 : 게임 참가(카운터 참가 = 매장 재고에서, 보유 티켓 참가 = 회원이 가진 것에서), 관리자의 회수
--   회원이 티켓을 얻는 길 : 매장 운영자가 보내 주는 것 하나뿐 (매장 재고에서 회원에게).
--                        상금도 같은 길이다: 게임을 붙여 보내면 그 게임의 상금, 붙이지 않으면 그냥 보낸 것.
--   없는 길            : 회원끼리 넘기기, 다른 매장에서 쓰기, 매장이 재고 없이 주기
--   매장이 함부로 주지 못하게 하는 장치는 둘이다: 매장이 줄 수 있는 것은 관리자가 발부한 재고뿐이고,
--   누가 누구에게 몇 장을 왜 보냈는지가 모두 장부에 남아 관리자가 본다.
--
--   최고 관리자 : 발부·회수, 모든 이동 기록(장부) 읽기. 장부는 관리자만 본다.
--   운영자      : 참가 티켓 수 정하기, 회원에게 티켓 보내기(상금 포함)·그 취소, 회원 이름 고치기, 회원의 티켓을 쓴 참가 취소
--   직원        : 회원 찾기·추가, 참가 등록, 카운터 참가 취소, 비회원 참가에 회원 잇기
--   손님        : 권한 없음 (게임 정보에 "참가 티켓 몇 장"만 보인다)
--
-- 티켓은 발부받은 매장 안에서만 돈다: 재고·회원·참가·보낸 티켓 모두 매장에 묶여 있다.
-- 테이블은 누구에게도 직접 열지 않는다. 읽기와 쓰기 모두 아래 함수로만 한다.

-- 이 게임에 참가할 때 쓰는 티켓 수. 0 이면 티켓을 쓰지 않는 게임.
-- 토너먼트 표에 둔다: 게임을 복제(반복 게임)할 때 함께 따라가고, 바뀌면 손님 화면의 게임 정보도 따라온다.
alter table public.tournaments
  add column ticket_cost int not null default 0 check (ticket_cost between 0 and 100);

-- 매장 재고
create table public.ticket_stock (
  store_id uuid primary key references public.stores (id) on delete cascade,
  balance int not null default 0 check (balance between 0 and 10000000),
  updated_at timestamptz not null default now()
);
create trigger touch before update on public.ticket_stock for each row execute function app.touch_updated_at();

-- 매장의 회원 (닉네임 권장). 손님 계정이 아니다: 로그인하지 않고, 매장 장부의 한 줄이다.
create table public.ticket_members (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity,
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  -- 같은 이름 찾기용: 소문자로, 띄어쓰기 없이 ("포커 왕" 과 "포커왕" 은 같은 사람으로 본다)
  name_key text generated always as (lower(replace(name, ' ', ''))) stored,
  -- 같은 이름을 가려내는 메모 (전화 뒷자리 등). 매장 계정과 관리자만 본다
  memo text not null default '' check (char_length(memo) <= 40),
  balance int not null default 0 check (balance between 0 and 1000000),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, store_id),
  unique (store_id, name_key)
);
create trigger touch before update on public.ticket_members for each row execute function app.touch_updated_at();

-- 게임 참가 한 번 (다시 참가하면 줄이 하나 더 생긴다)
create table public.ticket_entries (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity,
  store_id uuid not null references public.stores (id) on delete cascade,
  tournament_id uuid not null,
  member_id uuid,
  -- member: 회원이 가진 티켓을 썼다 · stock: 매장 재고에서 썼다 (카운터 참가)
  source text not null check (source in ('member', 'stock')),
  cost int not null check (cost between 1 and 100),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  canceled_at timestamptz,
  canceled_by text,
  foreign key (tournament_id, store_id) references public.tournaments (id, store_id) on delete cascade,
  foreign key (member_id, store_id) references public.ticket_members (id, store_id),
  constraint ticket_entries_member check (source = 'stock' or member_id is not null)
);
create index ticket_entries_tournament on public.ticket_entries (tournament_id);
create index ticket_entries_member on public.ticket_entries (member_id) where member_id is not null;

-- 매장이 회원에게 티켓을 보낸 한 번. 게임을 붙였으면 그 게임의 상금이고, 없으면 그냥 보낸 것이다.
create table public.ticket_sends (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity,
  store_id uuid not null references public.stores (id) on delete cascade,
  tournament_id uuid,
  member_id uuid not null,
  count int not null check (count between 1 and 1000),
  -- 왜 보냈는지 (예: 이벤트 당첨). 장부에도 함께 적힌다
  memo text not null default '' check (char_length(memo) <= 40),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  canceled_at timestamptz,
  canceled_by text,
  foreign key (tournament_id, store_id) references public.tournaments (id, store_id) on delete cascade,
  foreign key (member_id, store_id) references public.ticket_members (id, store_id)
);
create index ticket_sends_tournament on public.ticket_sends (tournament_id) where tournament_id is not null;
create index ticket_sends_member on public.ticket_sends (member_id);
create index ticket_sends_store on public.ticket_sends (store_id, no desc);

-- 장부: 티켓이 움직인 모든 일. 한 번 적으면 고치거나 지울 수 없다 (취소도 새 줄로 적는다).
-- 게임을 지워도 남도록 게임은 번호와 이름만 적어 둔다.
-- 없어지는 경우는 하나뿐이다: 최고 관리자가 매장을 통째로 지울 때 그 매장의 장부도 함께 지워진다.
create table public.ticket_ledger (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in (
    'issue', 'revoke',
    'entry_stock', 'entry_member', 'cancel_stock', 'cancel_member',
    -- 매장이 회원에게 보낸 것: 게임을 붙였으면 prize, 아니면 send
    'prize', 'prize_cancel', 'send', 'send_cancel', 'link', 'rename'
  )),
  store_id uuid not null references public.stores (id) on delete cascade,
  member_id uuid references public.ticket_members (id),
  member_name text not null default '',
  tournament_id uuid,
  tournament_name text not null default '',
  ref_id uuid,
  stock_delta int not null default 0,
  member_delta int not null default 0,
  stock_after int not null,
  member_after int,
  actor_id uuid,
  actor_role text not null default '',
  actor text not null default '',
  memo text not null default '' check (char_length(memo) <= 200)
);
create index ticket_ledger_store on public.ticket_ledger (store_id, id desc);
create index ticket_ledger_member on public.ticket_ledger (member_id, id desc) where member_id is not null;

create function app.ticket_ledger_frozen() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- 매장을 지울 때 따라 지워지는 것만 통과시킨다: 참조 규칙이 부른 삭제는 트리거 안에서 일어나고, 그때 매장 행은 이미 없다
  if tg_op = 'DELETE' and pg_trigger_depth() > 1
     and not exists (select 1 from public.stores s where s.id = old.store_id) then
    return old;
  end if;
  raise exception 'ticket ledger is append-only' using errcode = '42501';
end $$;
create trigger frozen before update or delete on public.ticket_ledger
  for each row execute function app.ticket_ledger_frozen();
create trigger frozen_all before truncate on public.ticket_ledger
  for each statement execute function app.ticket_ledger_frozen();

-- 취소하지 않은 티켓 참가나 상금이 있는 게임은 지울 수 없다 (보관은 된다).
-- 운영자는 토너먼트를 직접 지울 수 있는데, 그대로 두면 회원이 쓴 티켓이 돌려받을 길 없이 사라지고 준 상금을 취소할 수 없게 된다.
-- 매장을 통째로 지울 때는 통과시킨다 (그때 매장 행은 이미 없다).
create function app.tournaments_ticket_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.stores s where s.id = old.store_id)
     and (exists (select 1 from public.ticket_entries e where e.tournament_id = old.id and e.canceled_at is null)
       or exists (select 1 from public.ticket_sends p where p.tournament_id = old.id and p.canceled_at is null)) then
    raise exception 'tournament has tickets' using errcode = '23503';
  end if;
  return old;
end $$;
create trigger ticket_guard before delete on public.tournaments
  for each row execute function app.tournaments_ticket_guard();

-- 정책도 권한도 주지 않는다: 읽기와 쓰기 모두 아래 함수로만 한다.
alter table public.ticket_stock enable row level security;
alter table public.ticket_members enable row level security;
alter table public.ticket_entries enable row level security;
alter table public.ticket_sends enable row level security;
alter table public.ticket_ledger enable row level security;
revoke all on public.ticket_stock, public.ticket_members, public.ticket_entries, public.ticket_sends, public.ticket_ledger
  from anon, authenticated;

-- ── 안에서 쓰는 도우미 ──────────────────────────────────────────────────
-- 이름·메모 다듬기: 보이지 않는 글자를 지우고, 제어 문자와 공백 묶음은 공백 하나로 (좌석 배치의 이름과 같은 기준)
create function app.ticket_clean(p text, p_max int) returns text
language sql immutable set search_path = '' as $$
  select btrim(left(btrim(regexp_replace(regexp_replace(left(coalesce(p, ''), 200),
           '[\u00AD\u115F\u1160\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]', '', 'g'),
           '[[:cntrl:][:space:]\u00A0]+', ' ', 'g')), p_max))
$$;

create function app.ticket_actor_role() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case u.role when 'super_admin' then 'admin' when 'store_operator' then 'operator' else 'staff' end
    from public.users u where u.id = (select auth.uid())), '')
$$;

-- 이 매장의 게임인지 확인하고 잠근다 (같은 게임의 티켓 작업과 인원 집계를 줄 세운다).
-- for no key update: 티켓 작업끼리와 토너먼트 수정은 줄을 서고, 클락 추가처럼 이 행을 가리키기만 하는 일은 막지 않는다
create function app.ticket_lock(p_tournament_id uuid, p_store uuid) returns public.tournaments
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
begin
  select * into t from public.tournaments x where x.id = p_tournament_id and x.store_id = p_store for no key update;
  if not found then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;
  return t;
end $$;

-- 매장 재고 줄을 잠근다 (없으면 0장으로 만든다). 잠그는 차례는 언제나 게임 → 회원 → 재고.
create function app.ticket_stock_lock(p_store uuid) returns public.ticket_stock
language plpgsql security definer set search_path = '' as $$
declare
  s public.ticket_stock;
begin
  insert into public.ticket_stock (store_id) values (p_store) on conflict (store_id) do nothing;
  select * into s from public.ticket_stock x where x.store_id = p_store for update;
  return s;
end $$;

-- 장부에 한 줄 적는다. 잔량을 바꾼 뒤에 부른다 (바뀐 뒤의 잔량을 함께 적는다).
create function app.ticket_log(
  p_kind text, p_store uuid, p_member uuid, p_tournament uuid, p_tournament_name text, p_ref uuid,
  p_stock_delta int, p_member_delta int, p_memo text
) returns void
language sql security definer set search_path = '' as $$
  insert into public.ticket_ledger (
    kind, store_id, member_id, member_name, tournament_id, tournament_name, ref_id,
    stock_delta, member_delta, stock_after, member_after, actor_id, actor_role, actor, memo
  )
  select p_kind, p_store, p_member,
         coalesce((select m.name from public.ticket_members m where m.id = p_member), ''),
         p_tournament, coalesce(p_tournament_name, ''), p_ref,
         p_stock_delta, p_member_delta,
         coalesce((select s.balance from public.ticket_stock s where s.store_id = p_store), 0),
         (select m.balance from public.ticket_members m where m.id = p_member),
         (select auth.uid()), app.ticket_actor_role(), app.seat_actor(), left(coalesce(p_memo, ''), 200)
$$;

-- 운영 화면에 알린다 (티켓 화면이 다시 읽는다)
create function app.ticket_signal(p_store uuid, p_tournament_id uuid) returns void
language sql security definer set search_path = '' as $$
  select app.signal('ops:' || p_store, 'change', jsonb_build_object('t', 'tickets', 'id', p_tournament_id))
$$;

-- 이 게임의 상금으로 보낸 티켓 (취소한 것 제외)
create function app.ticket_prize_given(p_tournament uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(p.count), 0)::int from public.ticket_sends p
  where p.tournament_id = p_tournament and p.canceled_at is null
$$;

create function app.ticket_member_json(m public.ticket_members) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'name', m.name, 'memo', m.memo, 'balance', m.balance)
$$;

-- ── 매장: 읽기 ──────────────────────────────────────────────────────────
-- 한 게임의 참가 등록 화면. 내 매장의 게임이 아니면 null
create function public.ticket_desk(p_tournament_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t public.tournaments;
begin
  select * into t from public.tournaments x where x.id = p_tournament_id and x.store_id = v_store;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'tournament_id', t.id,
    'name', t.name,
    'ticket_cost', t.ticket_cost,
    'entries', coalesce(t.entries, 0),
    'archived', t.archived_at is not null,
    'stock', coalesce((select s.balance from public.ticket_stock s where s.store_id = v_store), 0),
    'used', (select coalesce(sum(e.cost), 0)::int from public.ticket_entries e where e.tournament_id = t.id and e.canceled_at is null),
    'prize_given', app.ticket_prize_given(t.id),
    'list', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'member_id', e.member_id, 'name', m.name, 'memo', coalesce(m.memo, ''), 'balance', m.balance,
        'source', e.source, 'cost', e.cost, 'at_ms', app.ms(e.created_at), 'by', e.created_by,
        'canceled', e.canceled_at is not null, 'canceled_by', coalesce(e.canceled_by, '')
      ) order by e.no desc)
      from public.ticket_entries e left join public.ticket_members m on m.id = e.member_id
      where e.tournament_id = t.id), '[]'::jsonb),
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'member_id', p.member_id, 'name', m.name, 'count', p.count, 'memo', p.memo,
        'at_ms', app.ms(p.created_at), 'by', p.created_by,
        'canceled', p.canceled_at is not null, 'canceled_by', coalesce(p.canceled_by, '')
      ) order by p.no desc)
      from public.ticket_sends p join public.ticket_members m on m.id = p.member_id
      where p.tournament_id = t.id), '[]'::jsonb)
  );
end $$;

-- 회원 찾기: 이름(띄어쓰기·대소문자 무시)이나 메모에 들어 있는 글자로. 빈 글자면 최근에 쓴 회원부터.
-- 재고와 회원 수도 함께 준다 (매장의 티켓 화면용).
create function public.ticket_member_search(p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_q text := app.ticket_clean(p_query, 20);
  v_key text := lower(replace(v_q, ' ', ''));
begin
  return jsonb_build_object(
    'stock', coalesce((select s.balance from public.ticket_stock s where s.store_id = v_store), 0),
    'total', (select count(*) from public.ticket_members m where m.store_id = v_store),
    'held', (select coalesce(sum(m.balance), 0)::int from public.ticket_members m where m.store_id = v_store),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'memo', x.memo, 'balance', x.balance)
                       order by x.ord, x.updated_at desc, x.no desc)
      from (
        select m.id, m.name, m.memo, m.balance, m.updated_at, m.no,
               case when m.name_key = v_key then 0 when left(m.name_key, char_length(v_key)) = v_key then 1 else 2 end as ord
        from public.ticket_members m
        where m.store_id = v_store
          and (v_key = '' or position(v_key in m.name_key) > 0 or (v_q <> '' and position(lower(v_q) in lower(m.memo)) > 0))
        order by ord, m.updated_at desc, m.no desc
        limit 30
      ) x), '[]'::jsonb)
  );
end $$;

-- ── 매장: 회원 ──────────────────────────────────────────────────────────
-- 회원 추가. 같은 이름이 있으면 그 회원을 알려 준다 (동명이인은 이름을 다르게 적는다: "포커왕2")
create function public.ticket_member_add(p_name text, p_memo text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_name text := app.ticket_clean(p_name, 20);
  v_memo text := app.ticket_clean(p_memo, 40);
  m public.ticket_members;
begin
  if v_name = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  -- 같은 매장의 회원 추가를 줄 세운다 (한도와 같은 이름 확인)
  perform 1 from public.stores s where s.id = v_store for no key update;
  select * into m from public.ticket_members x where x.store_id = v_store and x.name_key = lower(replace(v_name, ' ', ''));
  if found then
    return jsonb_build_object('ok', false, 'error', 'exists', 'member', app.ticket_member_json(m));
  end if;
  if (select count(*) from public.ticket_members x where x.store_id = v_store) >= 5000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  insert into public.ticket_members (store_id, name, memo, created_by)
  values (v_store, v_name, v_memo, app.seat_actor())
  returning * into m;
  perform app.ticket_signal(v_store, null);
  return jsonb_build_object('ok', true, 'member', app.ticket_member_json(m));
end $$;

-- 이름·메모 고치기 (운영자만). 바꾸면 장부에 남는다: 이름이나 메모(같은 이름을 가려내는 값)를 바꿔 다른 사람에게 넘기는 일을 관리자가 볼 수 있게.
create function public.ticket_member_update(p_member_id uuid, p_name text, p_memo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_name text := app.ticket_clean(p_name, 20);
  v_memo text := app.ticket_clean(p_memo, 40);
  m public.ticket_members;
begin
  if v_name = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  perform 1 from public.stores s where s.id = v_store for no key update;
  select * into m from public.ticket_members x where x.id = p_member_id and x.store_id = v_store for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  if exists (
    select 1 from public.ticket_members x
    where x.store_id = v_store and x.id <> m.id and x.name_key = lower(replace(v_name, ' ', ''))
  ) then
    return jsonb_build_object('ok', false, 'error', 'exists');
  end if;
  update public.ticket_members x set name = v_name, memo = v_memo
  where x.id = m.id and (x.name <> v_name or x.memo <> v_memo);
  if m.name <> v_name or m.memo <> v_memo then
    perform app.ticket_log('rename', v_store, m.id, null, '', null, 0, 0, concat_ws(' · ',
      case when m.name <> v_name then m.name || ' → ' || v_name end,
      case when m.memo <> v_memo then '메모: ' || case when m.memo = '' then '(없음)' else m.memo end
                                      || ' → ' || case when v_memo = '' then '(없음)' else v_memo end end));
  end if;
  perform app.ticket_signal(v_store, null);
  return jsonb_build_object('ok', true);
end $$;

-- 잘못 만든 회원 지우기 (운영자만). 참가·받은 티켓·장부 기록이 하나라도 있으면 지울 수 없다.
create function public.ticket_member_remove(p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  m public.ticket_members;
begin
  select * into m from public.ticket_members x where x.id = p_member_id and x.store_id = v_store for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  if m.balance <> 0
     or exists (select 1 from public.ticket_ledger l where l.member_id = m.id)
     or exists (select 1 from public.ticket_entries e where e.member_id = m.id)
     or exists (select 1 from public.ticket_sends p where p.member_id = m.id) then
    return jsonb_build_object('ok', false, 'error', 'has_history');
  end if;
  delete from public.ticket_members x where x.id = m.id;
  perform app.ticket_signal(v_store, null);
  return jsonb_build_object('ok', true);
end $$;

-- ── 매장: 게임 ──────────────────────────────────────────────────────────
-- 이 게임에 참가할 때 쓰는 티켓 수 (운영자만). 0 이면 티켓을 쓰지 않는다.
-- 이미 등록한 참가는 그때의 티켓 수를 그대로 가진다 (취소하면 그만큼 돌아간다).
create function public.ticket_setup(p_tournament_id uuid, p_cost int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  t public.tournaments := app.ticket_lock(p_tournament_id, v_store);
begin
  if p_cost is null or p_cost not between 0 and 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if t.archived_at is not null then
    return jsonb_build_object('ok', false, 'error', 'archived');
  end if;
  update public.tournaments x set ticket_cost = p_cost where x.id = t.id and x.ticket_cost <> p_cost;
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true);
end $$;

-- 참가 등록. 엔트리가 1 오른다.
--   p_source = 'member' : 그 회원이 가진 티켓을 쓴다
--   p_source = 'stock'  : 매장 재고에서 쓴다 (카운터 참가). 회원을 고르지 않으면 비회원 참가.
-- 이미 참가한 회원을 또 넣으려면 p_again 을 켠다 (두 사람이 동시에 같은 손님을 넣는 실수를 막는다).
create function public.ticket_enter(p_tournament_id uuid, p_member_id uuid, p_source text, p_again boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t public.tournaments := app.ticket_lock(p_tournament_id, v_store);
  m public.ticket_members;
  s public.ticket_stock;
  v_cost int := t.ticket_cost;
  v_entries int := coalesce(t.entries, 0) + 1;
  v_id uuid;
begin
  if p_source is null or p_source not in ('member', 'stock') or (p_source = 'member' and p_member_id is null) then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if t.archived_at is not null then
    return jsonb_build_object('ok', false, 'error', 'archived');
  end if;
  if v_cost < 1 then
    return jsonb_build_object('ok', false, 'error', 'not_ticket_event');
  end if;
  if v_entries > 100000 or (select count(*) from public.ticket_entries e where e.tournament_id = t.id) >= 3000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  if p_member_id is not null then
    select * into m from public.ticket_members x where x.id = p_member_id and x.store_id = v_store for update;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'no_member');
    end if;
    if not coalesce(p_again, false) and exists (
      select 1 from public.ticket_entries e where e.tournament_id = t.id and e.member_id = m.id and e.canceled_at is null
    ) then
      return jsonb_build_object('ok', false, 'error', 'already_entered');
    end if;
  end if;

  if p_source = 'member' then
    if m.balance < v_cost then
      return jsonb_build_object('ok', false, 'error', 'no_ticket', 'need', v_cost, 'have', m.balance);
    end if;
    update public.ticket_members x set balance = x.balance - v_cost where x.id = m.id;
  else
    s := app.ticket_stock_lock(v_store);
    if s.balance < v_cost then
      return jsonb_build_object('ok', false, 'error', 'no_stock', 'need', v_cost, 'have', s.balance);
    end if;
    update public.ticket_stock x set balance = x.balance - v_cost where x.store_id = v_store;
  end if;

  insert into public.ticket_entries (store_id, tournament_id, member_id, source, cost, created_by)
  values (v_store, t.id, m.id, p_source, v_cost, app.seat_actor())
  returning id into v_id;
  perform app.ticket_log(
    case when p_source = 'member' then 'entry_member' else 'entry_stock' end, v_store, m.id, t.id, t.name, v_id,
    case when p_source = 'stock' then -v_cost else 0 end, case when p_source = 'member' then -v_cost else 0 end, '');
  update public.tournaments x set entries = v_entries where x.id = t.id;
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true, 'entry_id', v_id, 'entries', v_entries);
end $$;

-- 비회원으로 넣은 카운터 참가에 회원을 잇는다 (누가 참가했는지 남기려고). 티켓은 움직이지 않지만 장부에 남긴다.
-- 보관한 게임에는 할 수 없다.
create function public.ticket_entry_link(p_entry_id uuid, p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  e public.ticket_entries;
  t public.tournaments;
  m public.ticket_members;
begin
  select * into e from public.ticket_entries x where x.id = p_entry_id and x.store_id = v_store;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
  t := app.ticket_lock(e.tournament_id, v_store);
  select * into e from public.ticket_entries x where x.id = p_entry_id for update;
  -- 보관한(지난) 게임의 참가 기록은 바꾸지 않는다
  if t.archived_at is not null then
    return jsonb_build_object('ok', false, 'error', 'archived');
  end if;
  if e.canceled_at is not null then
    return jsonb_build_object('ok', false, 'error', 'entry_canceled');
  end if;
  if e.member_id is not null then
    return jsonb_build_object('ok', false, 'error', 'already_linked');
  end if;
  select * into m from public.ticket_members x where x.id = p_member_id and x.store_id = v_store for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  update public.ticket_entries x set member_id = m.id where x.id = e.id;
  perform app.ticket_log('link', v_store, m.id, t.id, t.name, e.id, 0, 0, '');
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true);
end $$;

-- 참가 취소. 쓴 티켓이 온 곳(회원·재고)으로 돌아가고 엔트리가 1 내려간다.
-- 회원의 티켓을 쓴 참가를 취소하면 회원에게 티켓이 돌아가므로 운영자만 할 수 있다.
create function public.ticket_entry_cancel(p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  e public.ticket_entries;
  t public.tournaments;
  v_entries int;
  v_have int;
begin
  select * into e from public.ticket_entries x where x.id = p_entry_id and x.store_id = v_store;
  if not found then
    raise exception 'entry not found' using errcode = 'P0002';
  end if;
  t := app.ticket_lock(e.tournament_id, v_store);
  select * into e from public.ticket_entries x where x.id = p_entry_id for update;
  if e.canceled_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_canceled');
  end if;
  if e.source = 'member' and app.current_store_id() is null then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  v_entries := greatest(coalesce(t.entries, 0) - 1, 0);
  if v_entries < t.busts then
    return jsonb_build_object('ok', false, 'error', 'busts');
  end if;

  if e.source = 'member' then
    select x.balance into v_have from public.ticket_members x where x.id = e.member_id for update;
    if v_have + e.cost > 1000000 then
      return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    update public.ticket_members x set balance = x.balance + e.cost where x.id = e.member_id;
  else
    v_have := (app.ticket_stock_lock(v_store)).balance;
    if v_have + e.cost > 10000000 then
      return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    update public.ticket_stock x set balance = x.balance + e.cost where x.store_id = v_store;
  end if;
  update public.ticket_entries x set canceled_at = now(), canceled_by = app.seat_actor() where x.id = e.id;
  perform app.ticket_log(
    case when e.source = 'member' then 'cancel_member' else 'cancel_stock' end, v_store, e.member_id, t.id, t.name, e.id,
    case when e.source = 'stock' then e.cost else 0 end, case when e.source = 'member' then e.cost else 0 end, '');
  update public.tournaments x set entries = v_entries where x.id = t.id and x.entries is distinct from v_entries;
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true, 'entries', v_entries);
end $$;

-- ── 매장: 회원에게 티켓 보내기 (상금 포함) ──────────────────────────────
-- 운영자만. 매장 재고에서 회원에게 넘어간다. 상금도 이 함수 하나로 준다: 게임을 붙여 보내면 그 게임의 상금으로 적힌다.
-- 매장이 줄 수 있는 것은 관리자가 발부한 재고뿐이고, 보낸 일은 모두 장부에 남아 관리자가 본다.
--   p_tournament_id : 상금이면 그 게임 (보관한 게임에는 붙일 수 없다). 없으면 그냥 보낸 것.
--   p_memo          : 왜 보냈는지 (선택)
create function public.ticket_send(p_member_id uuid, p_count int, p_tournament_id uuid default null, p_memo text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_memo text := app.ticket_clean(p_memo, 40);
  t public.tournaments;
  m public.ticket_members;
  s public.ticket_stock;
  v_id uuid;
begin
  -- 잠그는 차례: 게임 → 회원 → 재고
  if p_tournament_id is not null then
    t := app.ticket_lock(p_tournament_id, v_store);
  end if;
  if p_count is null or p_count not between 1 and 1000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if t.archived_at is not null then
    return jsonb_build_object('ok', false, 'error', 'archived');
  end if;
  select * into m from public.ticket_members x where x.id = p_member_id and x.store_id = v_store for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  s := app.ticket_stock_lock(v_store);
  if s.balance < p_count then
    return jsonb_build_object('ok', false, 'error', 'no_stock', 'need', p_count, 'have', s.balance);
  end if;
  if m.balance + p_count > 1000000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  update public.ticket_stock x set balance = x.balance - p_count where x.store_id = v_store;
  update public.ticket_members x set balance = x.balance + p_count where x.id = m.id;
  insert into public.ticket_sends (store_id, tournament_id, member_id, count, memo, created_by)
  values (v_store, t.id, m.id, p_count, v_memo, app.seat_actor())
  returning id into v_id;
  perform app.ticket_log(case when t.id is null then 'send' else 'prize' end, v_store, m.id, t.id, coalesce(t.name, ''), v_id,
                         -p_count, p_count, v_memo);
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true, 'send_id', v_id);
end $$;

-- 보낸 티켓 취소 (운영자만). 회원이 그 티켓을 이미 썼으면 취소할 수 없다.
create function public.ticket_send_cancel(p_send_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  p public.ticket_sends;
  t public.tournaments;
  m public.ticket_members;
begin
  select * into p from public.ticket_sends x where x.id = p_send_id and x.store_id = v_store;
  if not found then
    raise exception 'send not found' using errcode = 'P0002';
  end if;
  if p.tournament_id is not null then
    t := app.ticket_lock(p.tournament_id, v_store);
  end if;
  select * into p from public.ticket_sends x where x.id = p_send_id for update;
  if p.canceled_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_canceled');
  end if;
  select * into m from public.ticket_members x where x.id = p.member_id for update;
  if m.balance < p.count then
    return jsonb_build_object('ok', false, 'error', 'member_spent', 'need', p.count, 'have', m.balance);
  end if;
  if (app.ticket_stock_lock(v_store)).balance + p.count > 10000000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  update public.ticket_members x set balance = x.balance - p.count where x.id = m.id;
  update public.ticket_stock x set balance = x.balance + p.count where x.store_id = v_store;
  update public.ticket_sends x set canceled_at = now(), canceled_by = app.seat_actor() where x.id = p.id;
  perform app.ticket_log(case when p.tournament_id is null then 'send_cancel' else 'prize_cancel' end, v_store, m.id,
                         p.tournament_id, coalesce(t.name, ''), p.id, p.count, -p.count, p.memo);
  perform app.ticket_signal(v_store, p.tournament_id);
  return jsonb_build_object('ok', true);
end $$;

-- 게임 없이 보낸 티켓 (100개까지). 매장의 티켓 화면용. 상금은 그 게임의 참가 등록 화면에 보인다.
-- 취소하지 않은 것을 먼저 준다: 취소할 수 있는 것이 오래됐다고 목록 밖으로 밀리지 않게.
create function public.ticket_send_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'member_id', x.member_id, 'name', x.name, 'count', x.count, 'memo', x.memo,
      'at_ms', app.ms(x.created_at), 'by', x.created_by,
      'canceled', x.canceled_at is not null, 'canceled_by', coalesce(x.canceled_by, '')
    ) order by (x.canceled_at is not null), x.no desc)
    from (
      select p.id, p.no, p.member_id, m.name, p.count, p.memo, p.created_at, p.created_by, p.canceled_at, p.canceled_by
      from public.ticket_sends p join public.ticket_members m on m.id = p.member_id
      where p.store_id = v_store and p.tournament_id is null
      order by (p.canceled_at is not null), p.no desc
      limit 100
    ) x), '[]'::jsonb);
end $$;

-- ── 최고 관리자 ─────────────────────────────────────────────────────────
-- 매장 앞으로 발부 (티켓이 생기는 하나뿐인 길)
create function public.admin_ticket_issue(p_store_id uuid, p_count int, p_memo text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.ticket_stock;
begin
  perform app.require_super_admin();
  if p_count is null or p_count not between 1 and 100000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if not exists (select 1 from public.stores x where x.id = p_store_id) then
    raise exception 'store not found' using errcode = 'P0002';
  end if;
  s := app.ticket_stock_lock(p_store_id);
  if s.balance + p_count > 10000000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  update public.ticket_stock x set balance = x.balance + p_count where x.store_id = p_store_id;
  perform app.ticket_log('issue', p_store_id, null, null, '', null, p_count, 0, app.ticket_clean(p_memo, 200));
  perform app.ticket_signal(p_store_id, null);
  return jsonb_build_object('ok', true, 'stock', s.balance + p_count);
end $$;

-- 매장 재고에서 회수
create function public.admin_ticket_revoke(p_store_id uuid, p_count int, p_memo text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.ticket_stock;
begin
  perform app.require_super_admin();
  if p_count is null or p_count not between 1 and 100000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if not exists (select 1 from public.stores x where x.id = p_store_id) then
    raise exception 'store not found' using errcode = 'P0002';
  end if;
  s := app.ticket_stock_lock(p_store_id);
  if s.balance < p_count then
    return jsonb_build_object('ok', false, 'error', 'no_stock', 'need', p_count, 'have', s.balance);
  end if;
  update public.ticket_stock x set balance = x.balance - p_count where x.store_id = p_store_id;
  perform app.ticket_log('revoke', p_store_id, null, null, '', null, -p_count, 0, app.ticket_clean(p_memo, 200));
  perform app.ticket_signal(p_store_id, null);
  return jsonb_build_object('ok', true, 'stock', s.balance - p_count);
end $$;

-- 매장별 현황. prize 는 상금으로, sent 는 게임 없이 회원에게 보낸 티켓.
-- odd_prizes 는 그 게임에 (취소하지 않은) 참가가 없는 회원에게 간 상금 건수: 막지는 않고 관리자에게 보여 주기만 한다.
-- ok 는 "발부 − 회수 = 재고 + 회원 보유 + 참가에 쓰임" 이 맞는지 (맞지 않으면 화면이 알린다)
create function public.admin_tickets() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  return jsonb_build_object('stores', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'name', x.name, 'slug', x.slug, 'is_active', x.is_active,
      'stock', x.stock, 'members', x.members, 'held', x.held,
      'issued', x.issued, 'revoked', x.revoked, 'used', x.used, 'prize', x.prize, 'sent', x.sent,
      'week_entries', x.week_entries, 'week_prize', x.week_prize, 'week_sent', x.week_sent, 'week_cancels', x.week_cancels,
      'odd_prizes', x.odd_prizes,
      'ok', x.issued - x.revoked = x.stock + x.held + x.used
    ) order by x.name, x.id)
    from (
      select s.id, s.name, s.slug, s.is_active,
             coalesce(k.balance, 0) as stock,
             (select count(*) from public.ticket_members m where m.store_id = s.id) as members,
             (select coalesce(sum(m.balance), 0)::int from public.ticket_members m where m.store_id = s.id) as held,
             (select count(*)::int from public.ticket_sends p
              where p.store_id = s.id and p.tournament_id is not null and p.canceled_at is null
                and not exists (select 1 from public.ticket_entries e
                                where e.tournament_id = p.tournament_id and e.member_id = p.member_id and e.canceled_at is null)) as odd_prizes,
             coalesce(l.issued, 0) as issued, coalesce(l.revoked, 0) as revoked, coalesce(l.used, 0) as used,
             coalesce(l.prize, 0) as prize, coalesce(l.sent, 0) as sent,
             coalesce(l.week_entries, 0) as week_entries, coalesce(l.week_prize, 0) as week_prize, coalesce(l.week_sent, 0) as week_sent,
             coalesce(l.week_cancels, 0) as week_cancels
      from public.stores s
      left join public.ticket_stock k on k.store_id = s.id
      left join lateral (
        select
          (sum(g.stock_delta) filter (where g.kind = 'issue'))::int as issued,
          (-sum(g.stock_delta) filter (where g.kind = 'revoke'))::int as revoked,
          (-sum(g.stock_delta + g.member_delta) filter (where g.kind in ('entry_stock', 'entry_member', 'cancel_stock', 'cancel_member')))::int as used,
          (sum(g.member_delta) filter (where g.kind in ('prize', 'prize_cancel')))::int as prize,
          (sum(g.member_delta) filter (where g.kind in ('send', 'send_cancel')))::int as sent,
          (count(*) filter (where g.kind in ('entry_stock', 'entry_member') and g.at > now() - interval '7 days'))::int as week_entries,
          (sum(g.member_delta) filter (where g.kind = 'prize' and g.at > now() - interval '7 days'))::int as week_prize,
          (sum(g.member_delta) filter (where g.kind = 'send' and g.at > now() - interval '7 days'))::int as week_sent,
          (count(*) filter (where g.kind in ('cancel_stock', 'cancel_member', 'prize_cancel', 'send_cancel') and g.at > now() - interval '7 days'))::int as week_cancels
        from public.ticket_ledger g where g.store_id = s.id
      ) l on true
    ) x), '[]'::jsonb));
end $$;

-- 장부 읽기 (새 것부터). 매장·회원·종류로 거르고, p_before 보다 앞선 줄부터 이어서 읽는다.
create function public.admin_ticket_ledger(
  p_store_id uuid default null, p_member_id uuid default null, p_kind text default null,
  p_before bigint default null, p_limit int default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_rows jsonb;
  v_more boolean;
begin
  perform app.require_super_admin();
  -- 한 줄 더 읽어 뒤에 더 있는지 안다
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'at_ms', app.ms(x.at), 'kind', x.kind,
           'store_id', x.store_id, 'store_name', x.store_name,
           'member_id', x.member_id, 'member_name', x.member_name,
           'tournament_name', x.tournament_name,
           'stock_delta', x.stock_delta, 'member_delta', x.member_delta,
           'stock_after', x.stock_after, 'member_after', x.member_after,
           'actor', x.actor, 'actor_role', x.actor_role, 'memo', x.memo
         ) order by x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb),
         count(*) > v_limit
  into v_rows, v_more
  from (
    select g.*, s.name as store_name, row_number() over (order by g.id desc) as rn
    from public.ticket_ledger g join public.stores s on s.id = g.store_id
    where (p_store_id is null or g.store_id = p_store_id)
      and (p_member_id is null or g.member_id = p_member_id)
      and (p_kind is null or p_kind = '' or g.kind = p_kind)
      and (p_before is null or g.id < p_before)
    order by g.id desc
    limit v_limit + 1
  ) x;
  return jsonb_build_object('rows', v_rows, 'more', v_more);
end $$;

-- 한 매장의 회원과 보유 티켓 (많이 가진 회원부터). 회원을 눌러 그 회원의 장부를 본다.
create function public.admin_ticket_members(p_store_id uuid, p_query text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := app.ticket_clean(p_query, 20);
  v_key text := lower(replace(v_q, ' ', ''));
begin
  perform app.require_super_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'name', x.name, 'memo', x.memo, 'balance', x.balance, 'created_ms', app.ms(x.created_at),
      'won', x.won, 'sent', x.sent, 'used', x.used
    ) order by x.balance desc, x.won + x.sent desc, x.no)
    from (
      select m.*,
        (select coalesce(sum(g.member_delta), 0)::int from public.ticket_ledger g
         where g.member_id = m.id and g.kind in ('prize', 'prize_cancel')) as won,
        (select coalesce(sum(g.member_delta), 0)::int from public.ticket_ledger g
         where g.member_id = m.id and g.kind in ('send', 'send_cancel')) as sent,
        (select coalesce(-sum(g.member_delta), 0)::int from public.ticket_ledger g
         where g.member_id = m.id and g.kind in ('entry_member', 'cancel_member')) as used
      from public.ticket_members m
      where m.store_id = p_store_id and (v_key = '' or position(v_key in m.name_key) > 0)
      order by m.balance desc, m.no
      limit 200
    ) x), '[]'::jsonb);
end $$;

-- ── 클락 화면이 받는 값에 참가 티켓 수를 더한다 (손님 게임 정보에 "참가 티켓 n장") ──
do $$
declare
  v_def text;
  v_old text := '''payouts'', t.payouts';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname = 'clock_json';
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'unexpected body: app.clock_json';
  end if;
  execute replace(v_def, v_old, v_old || ',
      ''ticket_cost'', t.ticket_cost');
end $$;

-- ── 게임을 복제할 때(반복 게임 포함) 참가 티켓 수도 따라가게 한다 ──
do $$
declare
  v_def text;
  v_cols text := 'addon_chips, buy_in, addon_price, guarantee, prize_unit, payouts';
  v_vals text := 't.addon_chips, t.buy_in, t.addon_price, t.guarantee, t.prize_unit, t.payouts';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname = 'duplicate_tournament';
  if (length(v_def) - length(replace(v_def, v_vals, ''))) / length(v_vals) <> 1 then
    raise exception 'unexpected body: app.duplicate_tournament (values)';
  end if;
  v_def := replace(v_def, v_vals, v_vals || ', t.ticket_cost');
  if (length(v_def) - length(replace(v_def, v_cols, ''))) / length(v_cols) <> 1 then
    raise exception 'unexpected body: app.duplicate_tournament (columns)';
  end if;
  execute replace(v_def, v_cols, v_cols || ', ticket_cost');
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
    'ticket_desk', 'ticket_member_search', 'ticket_member_add', 'ticket_member_update', 'ticket_member_remove', 'ticket_setup',
    'ticket_enter', 'ticket_entry_link', 'ticket_entry_cancel', 'ticket_send', 'ticket_send_cancel', 'ticket_send_list',
    'admin_create_store', 'admin_update_store', 'admin_stores', 'admin_clocks',
    'admin_set_setting', 'admin_set_user_active', 'admin_set_promo_blocked', 'admin_sort_break_videos',
    'admin_applications', 'admin_set_application', 'admin_clear_applications', 'admin_reports', 'admin_close_reports',
    'admin_usage', 'admin_errors', 'admin_clear_errors', 'admin_retire_admin',
    'admin_tickets', 'admin_ticket_issue', 'admin_ticket_revoke', 'admin_ticket_ledger', 'admin_ticket_members'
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
