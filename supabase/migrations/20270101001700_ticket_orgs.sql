-- 대회사 티켓.
-- 대회사(예: "와이 대회사")의 이름으로 매장에 발부하는 티켓이다. 그 대회사의 협력 매장끼리는 섞어 쓴다:
-- A 매장에서 받은 와이 티켓을 B 매장의 와이 티켓 게임에 쓸 수 있다.
--
--   티켓을 만드는 사람 : 여전히 최고 관리자뿐이다. 대회사는 로그인 계정이 아니라 관리자가 만드는 이름표다.
--   협력 매장          : 관리자가 대회사마다 고른다. 협력 매장만 그 대회사 티켓을 받고, 쓰고, 그 회원 명단을 본다.
--   재고               : 매장마다, 티켓 종류마다 따로 (매장 자체 티켓 + 대회사별 티켓).
--   회원 명단          : 매장 자체 티켓은 지금처럼 매장마다. 대회사 티켓은 대회사 하나에 명단 하나를 협력 매장이 함께 쓴다
--                        (그래야 A 매장에서 받은 사람을 B 매장이 닉네임으로 찾을 수 있다).
--   게임               : 게임 하나는 한 종류의 티켓만 받는다 (tournaments.ticket_org_id, null = 매장 자체 티켓).
--   보내기·상금        : 받는 회원이 속한 명단의 종류로 나간다 (매장 회원에게는 매장 티켓, 대회사 회원에게는 그 대회사 티켓).
--   없는 길            : 종류끼리 바꾸기, 회원끼리 넘기기, 협력 매장이 아닌 곳에서 쓰기, 매장끼리 재고 넘기기
--
-- org_id 가 null 이면 매장 자체 티켓이다. 지금까지의 동작은 그대로다.

create table public.ticket_orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 30),
  name_key text generated always as (lower(replace(name, ' ', ''))) stored unique,
  -- 끄면 새로 쓰지 못한다 (발부·참가·보내기). 이미 한 일의 취소와 회수는 된다
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger touch before update on public.ticket_orgs for each row execute function app.touch_updated_at();

-- 협력 매장
create table public.ticket_org_stores (
  org_id uuid not null references public.ticket_orgs (id),
  store_id uuid not null references public.stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (org_id, store_id)
);
create index ticket_org_stores_store on public.ticket_org_stores (store_id);

alter table public.ticket_orgs enable row level security;
alter table public.ticket_org_stores enable row level security;
revoke all on public.ticket_orgs, public.ticket_org_stores from anon, authenticated;

-- ── 재고: 매장마다, 종류마다 ────────────────────────────────────────────
alter table public.ticket_stock drop constraint ticket_stock_pkey;
alter table public.ticket_stock add column id bigint generated always as identity primary key;
alter table public.ticket_stock add column org_id uuid references public.ticket_orgs (id);
create unique index ticket_stock_own on public.ticket_stock (store_id) where org_id is null;
create unique index ticket_stock_org on public.ticket_stock (store_id, org_id) where org_id is not null;

-- ── 회원: 매장 소속이거나 대회사 소속 (둘 중 하나) ──────────────────────
alter table public.ticket_members add column org_id uuid references public.ticket_orgs (id);
-- 대회사 회원을 처음 적은 매장 (기록용)
alter table public.ticket_members add column created_store_id uuid references public.stores (id) on delete set null;
alter table public.ticket_members alter column store_id drop not null;
alter table public.ticket_members add constraint ticket_members_scope check (num_nonnulls(store_id, org_id) = 1);
create unique index ticket_members_org_name on public.ticket_members (org_id, name_key) where org_id is not null;

-- 참가·보내기가 가리키는 회원: (회원, 매장) 묶음 대신 회원만 가리키고, 범위는 아래 트리거가 확인한다
do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl from pg_constraint c
    where c.contype = 'f' and c.confrelid = 'public.ticket_members'::regclass
      and c.conrelid in ('public.ticket_entries'::regclass, 'public.ticket_sends'::regclass)
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
alter table public.ticket_entries
  add column org_id uuid references public.ticket_orgs (id),
  add constraint ticket_entries_member_fk foreign key (member_id) references public.ticket_members (id);
alter table public.ticket_sends
  add column org_id uuid references public.ticket_orgs (id),
  add constraint ticket_sends_member_fk foreign key (member_id) references public.ticket_members (id);

-- 참가·보내기의 회원은 같은 종류여야 한다: 매장 티켓이면 같은 매장의 회원, 대회사 티켓이면 그 대회사의 회원
create function app.ticket_scope_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m public.ticket_members;
begin
  if new.member_id is null then
    return new;
  end if;
  select * into m from public.ticket_members x where x.id = new.member_id;
  if m.org_id is distinct from new.org_id or (m.org_id is null and m.store_id is distinct from new.store_id) then
    raise exception 'ticket member out of scope' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger scope before insert or update of member_id, org_id, store_id on public.ticket_entries
  for each row execute function app.ticket_scope_check();
create trigger scope before insert or update of member_id, org_id, store_id on public.ticket_sends
  for each row execute function app.ticket_scope_check();

-- ── 장부에 종류를 적는다 ────────────────────────────────────────────────
alter table public.ticket_ledger add column org_id uuid references public.ticket_orgs (id);
create index ticket_ledger_org on public.ticket_ledger (org_id, id desc) where org_id is not null;

-- 대회사 티켓이 움직인 기록이 있는 매장은 지울 수 없다 (사용 중지는 된다).
-- 매장을 지우면 그 매장의 장부도 지워지는데, 대회사 티켓은 다른 협력 매장·회원에게 이어져 있어 대회사의 검산이 깨진다.
create function app.stores_ticket_org_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.ticket_ledger g where g.store_id = old.id and g.org_id is not null) then
    raise exception '대회사 티켓 기록이 있는 매장은 지울 수 없습니다. 사용 중지로 바꿔 주세요.' using errcode = '23503';
  end if;
  return old;
end $$;
create trigger ticket_org_guard before delete on public.stores
  for each row execute function app.stores_ticket_org_guard();

-- ── 게임이 받는 티켓 종류 ───────────────────────────────────────────────
alter table public.tournaments add column ticket_org_id uuid references public.ticket_orgs (id);

-- 이 매장이 지금 이 대회사 티켓을 쓸 수 있는가 (협력 매장이고 대회사가 켜져 있다)
create function app.ticket_org_ok(p_store uuid, p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.ticket_org_stores x join public.ticket_orgs o on o.id = x.org_id
    where x.org_id = p_org and x.store_id = p_store and o.is_active)
$$;

-- 운영자는 토너먼트 표를 직접 고칠 수 있으므로, 종류는 여기서 지킨다.
--   바꿀 때 : 협력 매장이 아닌 대회사로는 바꿀 수 없고, 취소하지 않은 참가가 있으면 종류를 바꿀 수 없다
--   만들 때 : 쓸 수 없는 대회사가 적혀 오면(협력이 끊긴 게임을 복제한 경우) 티켓을 쓰지 않는 게임으로 만든다
create function app.tournaments_ticket_org_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.ticket_org_id is not null and not app.ticket_org_ok(new.store_id, new.ticket_org_id) then
      new.ticket_org_id := null;
      new.ticket_cost := 0;
    end if;
    return new;
  end if;
  if new.ticket_org_id is distinct from old.ticket_org_id then
    if new.ticket_org_id is not null and not app.ticket_org_ok(new.store_id, new.ticket_org_id) then
      raise exception 'not a partner store of this ticket organizer' using errcode = '42501';
    end if;
    if exists (select 1 from public.ticket_entries e where e.tournament_id = new.id and e.canceled_at is null) then
      raise exception 'tournament has ticket entries' using errcode = '23503';
    end if;
  end if;
  return new;
end $$;
create trigger ticket_org_check before insert or update of ticket_org_id on public.tournaments
  for each row execute function app.tournaments_ticket_org_check();

-- ── 안에서 쓰는 도우미 ──────────────────────────────────────────────────
-- 재고 줄을 잠근다 (없으면 0장으로 만든다). 잠그는 차례는 언제나 게임 → 회원 → 재고.
drop function app.ticket_stock_lock(uuid);
create function app.ticket_stock_lock(p_store uuid, p_org uuid) returns public.ticket_stock
language plpgsql security definer set search_path = '' as $$
declare
  s public.ticket_stock;
begin
  if p_org is null then
    insert into public.ticket_stock (store_id) values (p_store) on conflict (store_id) where org_id is null do nothing;
  else
    insert into public.ticket_stock (store_id, org_id) values (p_store, p_org) on conflict (store_id, org_id) where org_id is not null do nothing;
  end if;
  select * into s from public.ticket_stock x where x.store_id = p_store and x.org_id is not distinct from p_org for update;
  return s;
end $$;

create function app.ticket_stock_of(p_store uuid, p_org uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.balance from public.ticket_stock s where s.store_id = p_store and s.org_id is not distinct from p_org), 0)
$$;

-- 재고를 바꾼다 (줄은 ticket_stock_lock 으로 먼저 잠가 둔다)
create function app.ticket_stock_add(p_store uuid, p_org uuid, p_delta int) returns void
language sql security definer set search_path = '' as $$
  update public.ticket_stock x set balance = x.balance + p_delta
  where x.store_id = p_store and x.org_id is not distinct from p_org
$$;

-- 회원을 잠가 읽는다. 이 매장이 다룰 수 없는 회원이면 빈 값(id 가 null)을 준다:
--   매장 회원은 같은 매장만, 대회사 회원은 그 대회사를 지금 쓸 수 있는 협력 매장만.
create function app.ticket_member_lock(p_member uuid, p_store uuid) returns public.ticket_members
language plpgsql security definer set search_path = '' as $$
declare
  m public.ticket_members;
  v_none public.ticket_members;
begin
  select * into m from public.ticket_members x where x.id = p_member for update;
  if not found then
    return v_none;
  end if;
  if m.org_id is null then
    if m.store_id is distinct from p_store then
      return v_none;
    end if;
  elsif not app.ticket_org_ok(p_store, m.org_id) then
    return v_none;
  end if;
  return m;
end $$;

-- 장부에 한 줄 적는다. 잔량을 바꾼 뒤에 부른다 (바뀐 뒤의 잔량을 함께 적는다).
drop function app.ticket_log(text, uuid, uuid, uuid, text, uuid, int, int, text);
create function app.ticket_log(
  p_kind text, p_store uuid, p_org uuid, p_member uuid, p_tournament uuid, p_tournament_name text, p_ref uuid,
  p_stock_delta int, p_member_delta int, p_memo text
) returns void
language sql security definer set search_path = '' as $$
  insert into public.ticket_ledger (
    kind, store_id, org_id, member_id, member_name, tournament_id, tournament_name, ref_id,
    stock_delta, member_delta, stock_after, member_after, actor_id, actor_role, actor, memo
  )
  select p_kind, p_store, p_org, p_member,
         coalesce((select m.name from public.ticket_members m where m.id = p_member), ''),
         p_tournament, coalesce(p_tournament_name, ''), p_ref,
         p_stock_delta, p_member_delta,
         app.ticket_stock_of(p_store, p_org),
         (select m.balance from public.ticket_members m where m.id = p_member),
         (select auth.uid()), app.ticket_actor_role(), app.seat_actor(), left(coalesce(p_memo, ''), 200)
$$;

-- 운영 화면에 알린다 (티켓 화면이 다시 읽는다). 대회사 티켓이면 다른 협력 매장의 화면도 다시 읽게 한다 (회원의 보유 수가 함께 보이므로).
drop function app.ticket_signal(uuid, uuid);
create function app.ticket_signal(p_store uuid, p_tournament_id uuid, p_org uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_other uuid;
begin
  perform app.signal('ops:' || p_store, 'change', jsonb_build_object('t', 'tickets', 'id', p_tournament_id));
  if p_org is not null then
    for v_other in select x.store_id from public.ticket_org_stores x where x.org_id = p_org and x.store_id <> p_store loop
      perform app.signal('ops:' || v_other, 'change', jsonb_build_object('t', 'tickets', 'id', null));
    end loop;
  end if;
end $$;

-- 이 매장이 지금 쓸 수 있는 대회사 티켓과 그 재고 (이름순)
create function app.ticket_kinds(p_store uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('org_id', o.id, 'name', o.name, 'stock', app.ticket_stock_of(p_store, o.id)) order by o.name, o.id), '[]'::jsonb)
  from public.ticket_org_stores x join public.ticket_orgs o on o.id = x.org_id
  where x.store_id = p_store and o.is_active
$$;

create function app.ticket_org_name(p_org uuid) returns text
language sql stable security definer set search_path = '' as $$
  select o.name from public.ticket_orgs o where o.id = p_org
$$;

-- 회원 번호(no)를 함께 준다: 대회사 명단은 여러 매장이 함께 쓰므로, 이름이 비슷한 회원을 번호로 가려낸다
create or replace function app.ticket_member_json(m public.ticket_members) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'no', m.no, 'name', m.name, 'memo', m.memo, 'balance', m.balance)
$$;

-- ── 매장: 읽기 ──────────────────────────────────────────────────────────
-- 한 게임의 참가 등록 화면. 내 매장의 게임이 아니면 null
create or replace function public.ticket_desk(p_tournament_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t public.tournaments;
  v_ok boolean;
begin
  select * into t from public.tournaments x where x.id = p_tournament_id and x.store_id = v_store;
  if not found then
    return null;
  end if;
  v_ok := t.ticket_org_id is null or app.ticket_org_ok(v_store, t.ticket_org_id);
  return jsonb_build_object(
    'tournament_id', t.id,
    'name', t.name,
    'ticket_cost', t.ticket_cost,
    -- 이 게임이 받는 티켓 종류 (null = 매장 자체 티켓). org_ok 가 false 면 지금은 쓸 수 없는 대회사다 (협력이 끊겼거나 꺼짐)
    'org_id', t.ticket_org_id,
    'org_name', app.ticket_org_name(t.ticket_org_id),
    'org_ok', v_ok,
    'kinds', app.ticket_kinds(v_store),
    'entries', coalesce(t.entries, 0),
    'archived', t.archived_at is not null,
    'stock', app.ticket_stock_of(v_store, t.ticket_org_id),
    'used', (select coalesce(sum(e.cost), 0)::int from public.ticket_entries e where e.tournament_id = t.id and e.canceled_at is null),
    'prize_given', app.ticket_prize_given(t.id),
    'list', coalesce((
      select jsonb_agg(jsonb_build_object(
        -- 협력이 끊긴 대회사의 명단은 더 보여 주지 않는다: 참가 기록(이름)은 남기고, 그 회원의 메모와 지금 가진 수는 뺀다
        'id', e.id, 'member_id', e.member_id, 'name', m.name,
        'memo', case when v_ok then coalesce(m.memo, '') else '' end, 'balance', case when v_ok then m.balance end,
        'source', e.source, 'cost', e.cost, 'at_ms', app.ms(e.created_at), 'by', e.created_by,
        'canceled', e.canceled_at is not null, 'canceled_by', coalesce(e.canceled_by, '')
      ) order by e.no desc)
      from public.ticket_entries e left join public.ticket_members m on m.id = e.member_id
      where e.tournament_id = t.id), '[]'::jsonb),
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'member_id', p.member_id, 'name', m.name, 'count', p.count, 'memo', p.memo,
        'org_id', p.org_id, 'org_name', app.ticket_org_name(p.org_id),
        'at_ms', app.ms(p.created_at), 'by', p.created_by,
        'canceled', p.canceled_at is not null, 'canceled_by', coalesce(p.canceled_by, '')
      ) order by p.no desc)
      from public.ticket_sends p join public.ticket_members m on m.id = p.member_id
      where p.tournament_id = t.id), '[]'::jsonb)
  );
end $$;

-- 회원 찾기: 이름(띄어쓰기·대소문자 무시)이나 메모에 들어 있는 글자로. 빈 글자면 최근에 쓴 회원부터.
--   p_org_id 가 없으면 이 매장의 회원, 있으면 그 대회사의 회원 (협력 매장만).
-- 재고와 회원 수도 함께 준다. 대회사 명단에서는 다른 매장 몫이 섞인 보유 합계(held)는 주지 않는다.
drop function public.ticket_member_search(text);
create function public.ticket_member_search(p_query text default '', p_org_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_q text := app.ticket_clean(p_query, 20);
  v_key text := lower(replace(v_q, ' ', ''));
begin
  if p_org_id is not null and not app.ticket_org_ok(v_store, p_org_id) then
    -- 매장 티켓 화면(loadTicketRoster)이 이 문구를 보고 매장 티켓으로 돌아간다: 문구를 바꾸면 화면도 함께 바꾼다
    raise exception 'not a partner store of this ticket organizer' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'org_id', p_org_id,
    'org_name', app.ticket_org_name(p_org_id),
    'kinds', app.ticket_kinds(v_store),
    'stock', app.ticket_stock_of(v_store, p_org_id),
    'total', (select count(*) from public.ticket_members m
              where case when p_org_id is null then m.store_id = v_store else m.org_id = p_org_id end),
    'held', case when p_org_id is null
                 then (select coalesce(sum(m.balance), 0)::int from public.ticket_members m where m.store_id = v_store) end,
    'members', coalesce((
      select jsonb_agg(app.ticket_member_json(x.m) order by x.ord, x.updated_at desc, x.no desc)
      from (
        select m as m, m.updated_at, m.no,
               case when m.name_key = v_key then 0 when left(m.name_key, char_length(v_key)) = v_key then 1 else 2 end as ord
        from public.ticket_members m
        where case when p_org_id is null then m.store_id = v_store else m.org_id = p_org_id end
          and (v_key = '' or position(v_key in m.name_key) > 0 or (v_q <> '' and position(lower(v_q) in lower(m.memo)) > 0))
        order by ord, m.updated_at desc, m.no desc
        limit 30
      ) x), '[]'::jsonb)
  );
end $$;

-- ── 매장: 회원 ──────────────────────────────────────────────────────────
-- 같은 명단의 회원 추가·이름 바꾸기를 줄 세운다 (한도와 같은 이름 확인): 매장 명단은 매장 줄, 대회사 명단은 대회사 줄을 잠근다
create function app.ticket_roster_lock(p_store uuid, p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_org is null then
    perform 1 from public.stores s where s.id = p_store for no key update;
  else
    perform 1 from public.ticket_orgs o where o.id = p_org for no key update;
  end if;
end $$;

-- 회원 추가. 같은 이름이 있으면 그 회원을 알려 준다 (동명이인은 이름을 다르게 적는다: "포커왕2")
drop function public.ticket_member_add(text, text);
create function public.ticket_member_add(p_name text, p_memo text default '', p_org_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_name text := app.ticket_clean(p_name, 20);
  v_memo text := app.ticket_clean(p_memo, 40);
  v_key text := lower(replace(v_name, ' ', ''));
  m public.ticket_members;
begin
  if p_org_id is not null and not app.ticket_org_ok(v_store, p_org_id) then
    return jsonb_build_object('ok', false, 'error', 'org_off');
  end if;
  if v_name = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  perform app.ticket_roster_lock(v_store, p_org_id);
  select * into m from public.ticket_members x
  where x.name_key = v_key and case when p_org_id is null then x.store_id = v_store else x.org_id = p_org_id end;
  if found then
    return jsonb_build_object('ok', false, 'error', 'exists', 'member', app.ticket_member_json(m));
  end if;
  if (select count(*) from public.ticket_members x
      where case when p_org_id is null then x.store_id = v_store else x.org_id = p_org_id end)
     >= (case when p_org_id is null then 5000 else 50000 end) then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  insert into public.ticket_members (store_id, org_id, created_store_id, name, memo, created_by)
  values (case when p_org_id is null then v_store end, p_org_id, v_store, v_name, v_memo, app.seat_actor())
  returning * into m;
  perform app.ticket_signal(v_store, null, p_org_id);
  return jsonb_build_object('ok', true, 'member', app.ticket_member_json(m));
end $$;

-- 이름·메모 고치기 (운영자만). 바꾸면 장부에 남는다: 이름이나 메모(같은 이름을 가려내는 값)를 바꿔 다른 사람에게 넘기는 일을 관리자가 볼 수 있게.
-- 대회사 회원은 협력 매장의 운영자가 고칠 수 있고, 어느 매장이 고쳤는지 장부에 남는다.
create or replace function public.ticket_member_update(p_member_id uuid, p_name text, p_memo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_name text := app.ticket_clean(p_name, 20);
  v_memo text := app.ticket_clean(p_memo, 40);
  v_org uuid;
  m public.ticket_members;
begin
  if v_name = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  select x.org_id into v_org from public.ticket_members x where x.id = p_member_id;
  perform app.ticket_roster_lock(v_store, v_org);
  m := app.ticket_member_lock(p_member_id, v_store);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  if exists (
    select 1 from public.ticket_members x
    where x.id <> m.id and x.name_key = lower(replace(v_name, ' ', ''))
      and case when m.org_id is null then x.store_id = v_store else x.org_id = m.org_id end
  ) then
    return jsonb_build_object('ok', false, 'error', 'exists');
  end if;
  update public.ticket_members x set name = v_name, memo = v_memo
  where x.id = m.id and (x.name <> v_name or x.memo <> v_memo);
  if m.name <> v_name or m.memo <> v_memo then
    perform app.ticket_log('rename', v_store, m.org_id, m.id, null, '', null, 0, 0, concat_ws(' · ',
      case when m.name <> v_name then m.name || ' → ' || v_name end,
      case when m.memo <> v_memo then '메모: ' || case when m.memo = '' then '(없음)' else m.memo end
                                      || ' → ' || case when v_memo = '' then '(없음)' else v_memo end end));
  end if;
  perform app.ticket_signal(v_store, null, m.org_id);
  return jsonb_build_object('ok', true);
end $$;

-- 잘못 만든 회원 지우기 (운영자만). 참가·받은 티켓·장부 기록이 하나라도 있으면 지울 수 없다.
create or replace function public.ticket_member_remove(p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  m public.ticket_members;
begin
  m := app.ticket_member_lock(p_member_id, v_store);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  if m.balance <> 0
     or exists (select 1 from public.ticket_ledger l where l.member_id = m.id)
     or exists (select 1 from public.ticket_entries e where e.member_id = m.id)
     or exists (select 1 from public.ticket_sends p where p.member_id = m.id) then
    return jsonb_build_object('ok', false, 'error', 'has_history');
  end if;
  delete from public.ticket_members x where x.id = m.id;
  perform app.ticket_signal(v_store, null, m.org_id);
  return jsonb_build_object('ok', true);
end $$;

-- ── 매장: 게임 ──────────────────────────────────────────────────────────
-- 이 게임에 참가할 때 쓰는 티켓 수와 종류 (운영자만). 0 이면 티켓을 쓰지 않는다.
--   p_set_org 가 true 일 때만 종류를 바꾼다: p_org_id 가 null 이면 매장 자체 티켓, 있으면 그 대회사 티켓.
--   취소하지 않은 참가가 있으면 종류를 바꿀 수 없다 (쓴 티켓과 돌려줄 티켓의 종류가 달라지지 않게).
-- 이미 등록한 참가는 그때의 티켓 수를 그대로 가진다 (취소하면 그만큼 돌아간다).
drop function public.ticket_setup(uuid, int);
create function public.ticket_setup(p_tournament_id uuid, p_cost int, p_org_id uuid default null, p_set_org boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  t public.tournaments := app.ticket_lock(p_tournament_id, v_store);
  v_org uuid := case when coalesce(p_set_org, false) then p_org_id else t.ticket_org_id end;
begin
  if p_cost is null or p_cost not between 0 and 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if t.archived_at is not null then
    return jsonb_build_object('ok', false, 'error', 'archived');
  end if;
  if v_org is distinct from t.ticket_org_id
     and exists (select 1 from public.ticket_entries e where e.tournament_id = t.id and e.canceled_at is null) then
    return jsonb_build_object('ok', false, 'error', 'has_entries');
  end if;
  -- 쓸 수 없는 대회사 티켓으로는 켜거나 바꿀 수 없다 (끄는 것은 된다)
  if v_org is not null and p_cost > 0 and not app.ticket_org_ok(v_store, v_org) then
    return jsonb_build_object('ok', false, 'error', 'org_off');
  end if;
  update public.tournaments x set ticket_cost = p_cost, ticket_org_id = v_org
  where x.id = t.id and (x.ticket_cost <> p_cost or x.ticket_org_id is distinct from v_org);
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true);
end $$;

-- 참가 등록. 엔트리가 1 오른다. 게임이 받는 종류의 티켓만 쓴다.
--   p_source = 'member' : 그 회원이 가진 티켓을 쓴다
--   p_source = 'stock'  : 매장 재고에서 쓴다 (카운터 참가). 회원을 고르지 않으면 비회원 참가.
-- 이미 참가한 회원을 또 넣으려면 p_again 을 켠다 (두 사람이 동시에 같은 손님을 넣는 실수를 막는다).
create or replace function public.ticket_enter(p_tournament_id uuid, p_member_id uuid, p_source text, p_again boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  t public.tournaments := app.ticket_lock(p_tournament_id, v_store);
  v_org uuid := t.ticket_org_id;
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
  if v_org is not null and not app.ticket_org_ok(v_store, v_org) then
    return jsonb_build_object('ok', false, 'error', 'org_off');
  end if;
  if v_entries > 100000 or (select count(*) from public.ticket_entries e where e.tournament_id = t.id) >= 3000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  if p_member_id is not null then
    m := app.ticket_member_lock(p_member_id, v_store);
    -- 다른 종류의 회원은 이 게임에 넣을 수 없다
    if m.id is null or m.org_id is distinct from v_org then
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
    s := app.ticket_stock_lock(v_store, v_org);
    if s.balance < v_cost then
      return jsonb_build_object('ok', false, 'error', 'no_stock', 'need', v_cost, 'have', s.balance);
    end if;
    perform app.ticket_stock_add(v_store, v_org, -v_cost);
  end if;

  insert into public.ticket_entries (store_id, tournament_id, member_id, org_id, source, cost, created_by)
  values (v_store, t.id, m.id, v_org, p_source, v_cost, app.seat_actor())
  returning id into v_id;
  perform app.ticket_log(
    case when p_source = 'member' then 'entry_member' else 'entry_stock' end, v_store, v_org, m.id, t.id, t.name, v_id,
    case when p_source = 'stock' then -v_cost else 0 end, case when p_source = 'member' then -v_cost else 0 end, '');
  update public.tournaments x set entries = v_entries where x.id = t.id;
  perform app.ticket_signal(v_store, t.id, v_org);
  return jsonb_build_object('ok', true, 'entry_id', v_id, 'entries', v_entries);
end $$;

-- 비회원으로 넣은 카운터 참가에 회원을 잇는다 (누가 참가했는지 남기려고). 티켓은 움직이지 않지만 장부에 남긴다.
-- 보관한 게임에는 할 수 없다. 그 참가와 같은 종류의 회원만 이을 수 있다.
create or replace function public.ticket_entry_link(p_entry_id uuid, p_member_id uuid) returns jsonb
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
  m := app.ticket_member_lock(p_member_id, v_store);
  if m.id is null or m.org_id is distinct from e.org_id then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  update public.ticket_entries x set member_id = m.id where x.id = e.id;
  perform app.ticket_log('link', v_store, e.org_id, m.id, t.id, t.name, e.id, 0, 0, '');
  perform app.ticket_signal(v_store, t.id);
  return jsonb_build_object('ok', true);
end $$;

-- 참가 취소. 쓴 티켓이 온 곳(회원·재고)으로 돌아가고 엔트리가 1 내려간다. 그 참가가 쓴 종류 그대로 돌아간다.
-- 회원의 티켓을 쓴 참가를 취소하면 회원에게 티켓이 돌아가므로 운영자만 할 수 있다.
-- 대회사와의 협력이 끊긴 뒤에도 취소는 된다 (이미 한 일을 되돌리는 것이므로).
create or replace function public.ticket_entry_cancel(p_entry_id uuid) returns jsonb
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
    v_have := (app.ticket_stock_lock(v_store, e.org_id)).balance;
    if v_have + e.cost > 10000000 then
      return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    perform app.ticket_stock_add(v_store, e.org_id, e.cost);
  end if;
  update public.ticket_entries x set canceled_at = now(), canceled_by = app.seat_actor() where x.id = e.id;
  perform app.ticket_log(
    case when e.source = 'member' then 'cancel_member' else 'cancel_stock' end, v_store, e.org_id, e.member_id, t.id, t.name, e.id,
    case when e.source = 'stock' then e.cost else 0 end, case when e.source = 'member' then e.cost else 0 end, '');
  update public.tournaments x set entries = v_entries where x.id = t.id and x.entries is distinct from v_entries;
  perform app.ticket_signal(v_store, t.id, e.org_id);
  return jsonb_build_object('ok', true, 'entries', v_entries);
end $$;

-- ── 매장: 회원에게 티켓 보내기 (상금 포함) ──────────────────────────────
-- 운영자만. 매장 재고에서 회원에게 넘어간다. 상금도 이 함수 하나로 준다: 게임을 붙여 보내면 그 게임의 상금으로 적힌다.
-- 나가는 티켓의 종류는 받는 회원이 정한다: 매장 회원이면 매장 자체 티켓, 대회사 회원이면 이 매장이 가진 그 대회사 티켓.
-- 매장이 줄 수 있는 것은 관리자가 발부한 재고뿐이고, 보낸 일은 모두 장부에 남아 관리자가 본다.
--   p_tournament_id : 상금이면 그 게임 (보관한 게임에는 붙일 수 없다). 없으면 그냥 보낸 것.
--   p_memo          : 왜 보냈는지 (선택)
create or replace function public.ticket_send(p_member_id uuid, p_count int, p_tournament_id uuid default null, p_memo text default '') returns jsonb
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
  m := app.ticket_member_lock(p_member_id, v_store);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  s := app.ticket_stock_lock(v_store, m.org_id);
  if s.balance < p_count then
    return jsonb_build_object('ok', false, 'error', 'no_stock', 'need', p_count, 'have', s.balance);
  end if;
  if m.balance + p_count > 1000000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  perform app.ticket_stock_add(v_store, m.org_id, -p_count);
  update public.ticket_members x set balance = x.balance + p_count where x.id = m.id;
  insert into public.ticket_sends (store_id, tournament_id, member_id, org_id, count, memo, created_by)
  values (v_store, t.id, m.id, m.org_id, p_count, v_memo, app.seat_actor())
  returning id into v_id;
  perform app.ticket_log(case when t.id is null then 'send' else 'prize' end, v_store, m.org_id, m.id, t.id, coalesce(t.name, ''), v_id,
                         -p_count, p_count, v_memo);
  perform app.ticket_signal(v_store, t.id, m.org_id);
  return jsonb_build_object('ok', true, 'send_id', v_id);
end $$;

-- 보낸 티켓 취소 (운영자만, 보낸 매장만). 회원이 그 티켓을 이미 썼으면 취소할 수 없다.
create or replace function public.ticket_send_cancel(p_send_id uuid) returns jsonb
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
  if (app.ticket_stock_lock(v_store, p.org_id)).balance + p.count > 10000000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  update public.ticket_members x set balance = x.balance - p.count where x.id = m.id;
  perform app.ticket_stock_add(v_store, p.org_id, p.count);
  update public.ticket_sends x set canceled_at = now(), canceled_by = app.seat_actor() where x.id = p.id;
  perform app.ticket_log(case when p.tournament_id is null then 'send_cancel' else 'prize_cancel' end, v_store, p.org_id, m.id,
                         p.tournament_id, coalesce(t.name, ''), p.id, p.count, -p.count, p.memo);
  perform app.ticket_signal(v_store, p.tournament_id, p.org_id);
  return jsonb_build_object('ok', true);
end $$;

-- 게임 없이 보낸 티켓 (100개까지, 이 매장이 보낸 것). 매장의 티켓 화면용. 상금은 그 게임의 참가 등록 화면에 보인다.
-- 취소하지 않은 것을 먼저 준다: 취소할 수 있는 것이 오래됐다고 목록 밖으로 밀리지 않게.
create or replace function public.ticket_send_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'member_id', x.member_id, 'name', x.name, 'count', x.count, 'memo', x.memo,
      'org_id', x.org_id, 'org_name', app.ticket_org_name(x.org_id),
      'at_ms', app.ms(x.created_at), 'by', x.created_by,
      'canceled', x.canceled_at is not null, 'canceled_by', coalesce(x.canceled_by, '')
    ) order by (x.canceled_at is not null), x.no desc)
    from (
      select p.id, p.no, p.member_id, p.org_id, m.name, p.count, p.memo, p.created_at, p.created_by, p.canceled_at, p.canceled_by
      from public.ticket_sends p join public.ticket_members m on m.id = p.member_id
      where p.store_id = v_store and p.tournament_id is null
      order by (p.canceled_at is not null), p.no desc
      limit 100
    ) x), '[]'::jsonb);
end $$;

-- ── 최고 관리자: 대회사 ─────────────────────────────────────────────────
-- 대회사 만들기·이름 바꾸기·켜고 끄기. 지우는 기능은 없다 (기록이 이어져 있다): 쓰지 않으면 끈다.
-- 대회사의 이름·사용 여부나 협력 매장이 바뀌면, 그 대회사 티켓을 받는 게임을 보고 있는 화면이 다시 읽게 한다
-- (게임 정보의 티켓 칸에 이름이 나타나거나 사라진다). 클락은 다른 곳과 같은 차례(id 순)로 잠근다.
create function app.ticket_org_touch(p_org uuid, p_store uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.tournament_clocks c join public.tournaments t on t.id = c.tournament_id
  where t.ticket_org_id = p_org and t.archived_at is null and (p_store is null or t.store_id = p_store)
  order by c.id for update of c;
  update public.tournament_clocks c set meta_rev = c.meta_rev + 1
  from public.tournaments t
  where t.id = c.tournament_id and t.ticket_org_id = p_org and t.archived_at is null
    and (p_store is null or t.store_id = p_store);
end $$;

create function public.admin_ticket_org_save(p_id uuid, p_name text, p_is_active boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := app.ticket_clean(p_name, 30);
  v_id uuid;
  v_store uuid;
begin
  perform app.require_super_admin();
  if v_name = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  if exists (select 1 from public.ticket_orgs o where o.name_key = lower(replace(v_name, ' ', '')) and o.id is distinct from p_id) then
    return jsonb_build_object('ok', false, 'error', 'org_exists');
  end if;
  if p_id is null then
    if (select count(*) from public.ticket_orgs) >= 200 then
      return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    insert into public.ticket_orgs (name, is_active) values (v_name, coalesce(p_is_active, true)) returning id into v_id;
  else
    update public.ticket_orgs o set name = v_name, is_active = coalesce(p_is_active, o.is_active) where o.id = p_id returning o.id into v_id;
    if v_id is null then
      raise exception 'ticket organizer not found' using errcode = 'P0002';
    end if;
    for v_store in select x.store_id from public.ticket_org_stores x where x.org_id = v_id loop
      perform app.ticket_signal(v_store, null);
    end loop;
    perform app.ticket_org_touch(v_id);
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- 협력 매장 넣기·빼기. 빼도 그 매장에 남은 재고와 기록은 그대로다 (남은 재고는 회수할 수 있다).
create function public.admin_ticket_org_partner(p_org_id uuid, p_store_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_super_admin();
  if p_on is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if not exists (select 1 from public.ticket_orgs o where o.id = p_org_id)
     or not exists (select 1 from public.stores s where s.id = p_store_id) then
    raise exception 'ticket organizer or store not found' using errcode = 'P0002';
  end if;
  if p_on then
    insert into public.ticket_org_stores (org_id, store_id) values (p_org_id, p_store_id) on conflict do nothing;
  else
    delete from public.ticket_org_stores x where x.org_id = p_org_id and x.store_id = p_store_id;
  end if;
  perform app.ticket_org_touch(p_org_id, p_store_id);
  perform app.ticket_signal(p_store_id, null);
  return jsonb_build_object('ok', true);
end $$;

-- ── 최고 관리자: 발부·회수 ──────────────────────────────────────────────
-- 매장 앞으로 발부 (티켓이 생기는 하나뿐인 길). p_org_id 가 있으면 그 대회사 티켓이고, 협력 매장에만 발부할 수 있다.
drop function public.admin_ticket_issue(uuid, int, text);
create function public.admin_ticket_issue(p_store_id uuid, p_count int, p_memo text default '', p_org_id uuid default null) returns jsonb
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
  if p_org_id is not null and not app.ticket_org_ok(p_store_id, p_org_id) then
    return jsonb_build_object('ok', false, 'error', 'org_off');
  end if;
  s := app.ticket_stock_lock(p_store_id, p_org_id);
  if s.balance + p_count > 10000000 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  perform app.ticket_stock_add(p_store_id, p_org_id, p_count);
  perform app.ticket_log('issue', p_store_id, p_org_id, null, null, '', null, p_count, 0, app.ticket_clean(p_memo, 200));
  perform app.ticket_signal(p_store_id, null);
  return jsonb_build_object('ok', true, 'stock', s.balance + p_count);
end $$;

-- 매장 재고에서 회수. 협력이 끊긴 매장에 남은 대회사 티켓도 회수할 수 있다.
drop function public.admin_ticket_revoke(uuid, int, text);
create function public.admin_ticket_revoke(p_store_id uuid, p_count int, p_memo text default '', p_org_id uuid default null) returns jsonb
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
  if p_org_id is not null and not exists (select 1 from public.ticket_orgs o where o.id = p_org_id) then
    raise exception 'ticket organizer not found' using errcode = 'P0002';
  end if;
  s := app.ticket_stock_lock(p_store_id, p_org_id);
  if s.balance < p_count then
    return jsonb_build_object('ok', false, 'error', 'no_stock', 'need', p_count, 'have', s.balance);
  end if;
  perform app.ticket_stock_add(p_store_id, p_org_id, -p_count);
  perform app.ticket_log('revoke', p_store_id, p_org_id, null, null, '', null, -p_count, 0, app.ticket_clean(p_memo, 200));
  perform app.ticket_signal(p_store_id, null);
  return jsonb_build_object('ok', true, 'stock', s.balance - p_count);
end $$;

-- 대회사 티켓의 장부 합계 (p_store 가 null 이면 모든 매장).
--   given       : 매장이 회원에게 보낸 것 (상금 포함, 취소분 제외)
--   used_stock  : 카운터 참가로 매장 재고에서 쓰인 것 (취소분 제외)
--   used_member : 회원이 가진 티켓으로 그 매장의 게임에 참가한 것 (취소분 제외). 다른 매장이 보낸 티켓일 수 있다
create function app.ticket_org_sums(p_org uuid, p_store uuid)
returns table (issued int, revoked int, given int, used_stock int, used_member int, n bigint)
language sql stable security definer set search_path = '' as $$
  select
    coalesce(sum(g.stock_delta) filter (where g.kind = 'issue'), 0)::int,
    coalesce(-sum(g.stock_delta) filter (where g.kind = 'revoke'), 0)::int,
    coalesce(sum(g.member_delta) filter (where g.kind in ('prize', 'prize_cancel', 'send', 'send_cancel')), 0)::int,
    coalesce(-sum(g.stock_delta) filter (where g.kind in ('entry_stock', 'cancel_stock')), 0)::int,
    coalesce(-sum(g.member_delta) filter (where g.kind in ('entry_member', 'cancel_member')), 0)::int,
    count(*)
  from public.ticket_ledger g
  where g.org_id = p_org and (p_store is null or g.store_id = p_store)
$$;

-- 매장별 현황(매장 자체 티켓)과 대회사별 현황.
--   stores : prize 는 상금으로, sent 는 게임 없이 회원에게 보낸 티켓. odd_prizes 는 그 게임에 (취소하지 않은) 참가가 없는 회원에게 간 상금 건수.
--            ok 는 "발부 − 회수 = 재고 + 회원 보유 + 참가에 쓰임" 이 맞는지 (맞지 않으면 화면이 알린다)
--   orgs   : 대회사 티켓은 회원 명단을 협력 매장이 함께 쓰므로 검산을 둘로 나눈다.
--              매장마다   : 발부 − 회수 = 재고 + 회원에게 보낸 것 + 카운터 참가에 쓰인 것   (어느 매장이 틀렸는지 알 수 있다)
--              대회사 전체 : 회원에게 보낸 것의 합 = 회원 보유의 합 + 보유 티켓 참가에 쓰인 것
--            stores 는 협력 매장과, 협력이 끊겼어도 기록이 남은 매장. given 과 used_member 를 견주면
--            어느 매장이 내보낸 티켓이 어느 매장에서 쓰였는지(정산할 몫)를 볼 수 있다.
create or replace function public.admin_tickets() returns jsonb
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
              where p.store_id = s.id and p.org_id is null and p.tournament_id is not null and p.canceled_at is null
                and not exists (select 1 from public.ticket_entries e
                                where e.tournament_id = p.tournament_id and e.member_id = p.member_id and e.canceled_at is null)) as odd_prizes,
             coalesce(l.issued, 0) as issued, coalesce(l.revoked, 0) as revoked, coalesce(l.used, 0) as used,
             coalesce(l.prize, 0) as prize, coalesce(l.sent, 0) as sent,
             coalesce(l.week_entries, 0) as week_entries, coalesce(l.week_prize, 0) as week_prize, coalesce(l.week_sent, 0) as week_sent,
             coalesce(l.week_cancels, 0) as week_cancels
      from public.stores s
      left join public.ticket_stock k on k.store_id = s.id and k.org_id is null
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
        from public.ticket_ledger g where g.store_id = s.id and g.org_id is null
      ) l on true
    ) x), '[]'::jsonb),
  'orgs', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', y.id, 'name', y.name, 'is_active', y.is_active,
      'members', y.members, 'held', y.held, 'stock', y.stock,
      'issued', y.issued, 'revoked', y.revoked, 'given', y.given,
      'used_stock', y.used_stock, 'used_member', y.used_member,
      'ok', y.issued - y.revoked = y.stock + y.given + y.used_stock and y.given = y.held + y.used_member,
      'stores', y.stores
    ) order by y.name, y.id)
    from (
      select o.id, o.name, o.is_active,
             (select count(*) from public.ticket_members m where m.org_id = o.id) as members,
             (select coalesce(sum(m.balance), 0)::int from public.ticket_members m where m.org_id = o.id) as held,
             (select coalesce(sum(k.balance), 0)::int from public.ticket_stock k where k.org_id = o.id) as stock,
             coalesce(a.issued, 0) as issued, coalesce(a.revoked, 0) as revoked, coalesce(a.given, 0) as given,
             coalesce(a.used_stock, 0) as used_stock, coalesce(a.used_member, 0) as used_member,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                 'id', s.id, 'name', s.name, 'is_active', s.is_active,
                 'partner', exists (select 1 from public.ticket_org_stores x where x.org_id = o.id and x.store_id = s.id),
                 'stock', app.ticket_stock_of(s.id, o.id),
                 'issued', coalesce(l.issued, 0), 'revoked', coalesce(l.revoked, 0),
                 'given', coalesce(l.given, 0), 'used_stock', coalesce(l.used_stock, 0), 'used_member', coalesce(l.used_member, 0),
                 'ok', coalesce(l.issued, 0) - coalesce(l.revoked, 0) = app.ticket_stock_of(s.id, o.id) + coalesce(l.given, 0) + coalesce(l.used_stock, 0)
               ) order by s.name, s.id)
               from public.stores s
               left join lateral app.ticket_org_sums(o.id, s.id) l on true
               where exists (select 1 from public.ticket_org_stores x where x.org_id = o.id and x.store_id = s.id)
                  or coalesce(l.n, 0) > 0
             ), '[]'::jsonb) as stores
      from public.ticket_orgs o
      left join lateral app.ticket_org_sums(o.id, null) a on true
    ) y), '[]'::jsonb));
end $$;

-- 장부 읽기 (새 것부터). 매장·회원·종류·대회사로 거르고, p_before 보다 앞선 줄부터 이어서 읽는다.
drop function public.admin_ticket_ledger(uuid, uuid, text, bigint, int);
create function public.admin_ticket_ledger(
  p_store_id uuid default null, p_member_id uuid default null, p_kind text default null,
  p_before bigint default null, p_limit int default 50, p_org_id uuid default null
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
           'org_id', x.org_id, 'org_name', x.org_name,
           'member_id', x.member_id, 'member_name', x.member_name,
           'tournament_name', x.tournament_name,
           'stock_delta', x.stock_delta, 'member_delta', x.member_delta,
           'stock_after', x.stock_after, 'member_after', x.member_after,
           'actor', x.actor, 'actor_role', x.actor_role, 'memo', x.memo
         ) order by x.id desc) filter (where x.rn <= v_limit), '[]'::jsonb),
         count(*) > v_limit
  into v_rows, v_more
  from (
    select g.*, s.name as store_name, o.name as org_name, row_number() over (order by g.id desc) as rn
    from public.ticket_ledger g join public.stores s on s.id = g.store_id
    left join public.ticket_orgs o on o.id = g.org_id
    where (p_store_id is null or g.store_id = p_store_id)
      and (p_member_id is null or g.member_id = p_member_id)
      and (p_kind is null or p_kind = '' or g.kind = p_kind)
      and (p_org_id is null or g.org_id = p_org_id)
      and (p_before is null or g.id < p_before)
    order by g.id desc
    limit v_limit + 1
  ) x;
  return jsonb_build_object('rows', v_rows, 'more', v_more);
end $$;

-- 한 매장의 회원과 보유 티켓 (많이 가진 회원부터). p_org_id 가 있으면 그 대회사의 회원 명단. 회원을 눌러 그 회원의 장부를 본다.
drop function public.admin_ticket_members(uuid, text);
create function public.admin_ticket_members(p_store_id uuid, p_query text default '', p_org_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := app.ticket_clean(p_query, 20);
  v_key text := lower(replace(v_q, ' ', ''));
begin
  perform app.require_super_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'no', x.no, 'name', x.name, 'memo', x.memo, 'balance', x.balance, 'created_ms', app.ms(x.created_at),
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
      where case when p_org_id is null then m.store_id = p_store_id else m.org_id = p_org_id end
        and (v_key = '' or position(v_key in m.name_key) > 0)
      order by m.balance desc, m.no
      limit 200
    ) x), '[]'::jsonb);
end $$;

-- ── 클락 화면이 받는 값에 티켓 종류의 이름을 더한다 (손님 게임 정보에 "와이 대회사 티켓 n장") ──
-- 지금 쓸 수 없는 대회사(협력이 끊겼거나 꺼짐)의 이름은 주지 않는다: ticket_org_id 는 있는데 ticket_org 가 null 이면 화면이 티켓 칸을 숨긴다
do $$
declare
  v_def text;
  v_old text := '''ticket_cost'', t.ticket_cost';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname = 'clock_json';
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'unexpected body: app.clock_json';
  end if;
  execute replace(v_def, v_old, v_old || ',
      ''ticket_org_id'', t.ticket_org_id,
      ''ticket_org'', case when app.ticket_org_ok(t.store_id, t.ticket_org_id)
                           then (select o.name from public.ticket_orgs o where o.id = t.ticket_org_id) end');
end $$;

-- ── 게임을 복제할 때(반복 게임 포함) 티켓 종류도 따라가게 한다 (쓸 수 없게 된 대회사면 위의 트리거가 티켓을 끈다) ──
do $$
declare
  v_def text;
  v_cols text := 'addon_chips, buy_in, addon_price, guarantee, prize_unit, payouts, ticket_cost';
  v_vals text := 't.addon_chips, t.buy_in, t.addon_price, t.guarantee, t.prize_unit, t.payouts, t.ticket_cost';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app' and p.proname = 'duplicate_tournament';
  if (length(v_def) - length(replace(v_def, v_vals, ''))) / length(v_vals) <> 1 then
    raise exception 'unexpected body: app.duplicate_tournament (values)';
  end if;
  v_def := replace(v_def, v_vals, v_vals || ', t.ticket_org_id');
  if (length(v_def) - length(replace(v_def, v_cols, ''))) / length(v_cols) <> 1 then
    raise exception 'unexpected body: app.duplicate_tournament (columns)';
  end if;
  execute replace(v_def, v_cols, v_cols || ', ticket_org_id');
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
    'admin_tickets', 'admin_ticket_issue', 'admin_ticket_revoke', 'admin_ticket_ledger', 'admin_ticket_members',
    'admin_ticket_org_save', 'admin_ticket_org_partner'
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
