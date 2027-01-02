-- 손님 지갑.
-- 손님이 자기가 가진 티켓과 그 티켓을 쓸 수 있는 곳을 본다. 계정마다 완전히 나뉜다.
--
--   손님 계정   : 닉네임 + 비밀번호뿐이다 (전화·이메일을 받지 않는다). 매장·관리자 계정(Supabase Auth)과 인증이 완전히 따로다:
--                 손님 계정은 이 파일의 guest_* 함수만 쓸 수 있고, 로그인 토큰은 다른 어떤 기능에도 통하지 않는다.
--   할 수 있는 일 : 자기 지갑 읽기, 연결 코드 만들기, 연결 끊기, 비밀번호 바꾸기, 탈퇴. 티켓을 옮기는 길은 없다.
--   지갑 연결   : 매장의 회원 줄(ticket_members)과 손님 계정을 잇는 일이다. 닉네임이 같다고 저절로 잇지 않는다:
--                 손님 화면에 10분짜리 6자리 코드가 뜨고, 매장 직원이 그 회원 줄에 코드를 넣는다 (한 번 쓰면 없어진다).
--   비밀번호를 잊으면 : 되찾는 길이 없다 (연락처를 받지 않으므로). 새 계정을 만들고 매장에서 다시 연결한다.
--
-- 비밀번호는 bcrypt(pgcrypto) 해시로만 둔다. 로그인 토큰은 서버가 만든 임의 값이고 DB 에는 sha256 해시만 둔다.
--
-- 로그인 잠금은 계정이 아니라 "닉네임 + 요청한 쪽(IP 해시)"마다 건다. 계정 하나를 통째로 잠그면 닉네임만 아는 남이
-- 일부러 틀려서 주인을 계속 못 들어오게 할 수 있기 때문이다. 그래서 남이 아무리 틀려도 주인의 로그인은 막히지 않는다.
-- 여러 곳에서 나눠 넣는 시도는 한 곳당 하루 로그인 횟수와 bcrypt 비용, 쉬운 비밀번호 거절로 늦춘다
-- (지갑은 보기 전용이라 남이 들어와도 티켓을 옮길 길이 없다).

create extension if not exists pgcrypto with schema extensions;

create table public.guest_accounts (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity,
  nickname text not null check (char_length(nickname) between 2 and 20),
  -- 같은 닉네임 찾기용: 소문자로, 띄어쓰기 없이
  nickname_key text generated always as (lower(replace(nickname, ' ', ''))) stored unique,
  pass_hash text not null,
  -- 지갑 연결 코드 (6자리, 10분, 한 번 쓰면 없어진다)
  link_code text check (link_code ~ '^[0-9]{6}$'),
  link_code_until timestamptz,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index guest_accounts_code on public.guest_accounts (link_code) where link_code is not null;

create table public.guest_sessions (
  token_hash text primary key,
  guest_id uuid not null references public.guest_accounts (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index guest_sessions_guest on public.guest_sessions (guest_id, created_at desc);

-- 로그인에 잇달아 틀린 횟수: 닉네임 + 요청한 쪽마다 한 줄. 없는 닉네임도 똑같이 센다 (닉네임이 있는지 알아내지 못하게).
create table public.guest_login_fails (
  nickname_key text not null,
  src text not null,
  fails int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (nickname_key, src)
);
create index guest_login_fails_updated on public.guest_login_fails (updated_at);

alter table public.guest_accounts enable row level security;
alter table public.guest_sessions enable row level security;
alter table public.guest_login_fails enable row level security;
revoke all on public.guest_accounts, public.guest_sessions, public.guest_login_fails from anon, authenticated;

-- 회원 줄에 이어진 손님 계정. 손님이 탈퇴하면 연결만 끊긴다 (티켓과 기록은 매장 장부에 그대로 남는다).
-- 같은 명단(한 매장, 한 대회사) 안에서 한 계정은 회원 한 줄에만 이어진다.
alter table public.ticket_members add column guest_id uuid references public.guest_accounts (id) on delete set null;
create unique index ticket_members_guest_store on public.ticket_members (store_id, guest_id) where guest_id is not null and store_id is not null;
create unique index ticket_members_guest_org on public.ticket_members (org_id, guest_id) where guest_id is not null and org_id is not null;

-- 장부에 지갑 연결·해제를 적는다 (티켓은 움직이지 않는다: 누가 그 회원의 티켓을 볼 수 있게 됐는지 남긴다)
alter table public.ticket_ledger drop constraint ticket_ledger_kind_check;
alter table public.ticket_ledger add constraint ticket_ledger_kind_check check (kind in (
  'issue', 'revoke',
  'entry_stock', 'entry_member', 'cancel_stock', 'cancel_member',
  'prize', 'prize_cancel', 'send', 'send_cancel', 'link', 'rename',
  'wallet_link', 'wallet_unlink'
));

-- ── 안에서 쓰는 도우미 ──────────────────────────────────────────────────
create function app.guest_token_hash(p_token text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;

-- 토큰의 주인. 모양이 다르거나, 없거나, 기한이 지났으면 null
create function app.guest_of(p_token text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_guest uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select s.guest_id into v_guest from public.guest_sessions s
  where s.token_hash = app.guest_token_hash(p_token) and s.expires_at > now();
  return v_guest;
end $$;

-- 새 로그인 토큰 (60일). 계정마다 다섯 개까지 두고 오래된 것과 기한이 지난 것은 지운다.
create function app.guest_session_new(p_guest uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into public.guest_sessions (token_hash, guest_id, expires_at)
  values (app.guest_token_hash(v_token), p_guest, now() + interval '60 days');
  delete from public.guest_sessions s
  where s.guest_id = p_guest
    and (s.expires_at <= now()
      or s.token_hash in (select x.token_hash from public.guest_sessions x where x.guest_id = p_guest
                          order by x.created_at desc, x.token_hash offset 5));
  return v_token;
end $$;

-- 비밀번호 규칙: 6~64자. bcrypt 는 72바이트까지만 보므로 그보다 길면 받지 않는다 (한글은 글자당 3바이트)
create function app.guest_password_ok(p text) returns boolean
language sql immutable set search_path = '' as $$
  select p is not null and char_length(p) between 6 and 64 and octet_length(p) <= 72
$$;

-- 너무 쉬운 비밀번호: 닉네임과 같은 값, 한 글자만 되풀이한 값, 차례로 늘어놓은 숫자, 흔히 쓰는 값
create function app.guest_password_weak(p_nickname text, p text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(replace(p, ' ', '')) = lower(replace(p_nickname, ' ', ''))
      or p ~ '^(.)\1+$'
      or position(p in '01234567890123456789') > 0
      or position(p in '98765432109876543210') > 0
      or lower(p) = any (array[
        'password', 'password1', 'passw0rd', 'qwerty', 'qwerty123', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'asdf1234', 'zxcvbn', 'zxcvbnm',
        '1q2w3e', '1q2w3e4r', '1q2w3e4r5t', 'q1w2e3r4', 'abc123', 'abcd1234', 'a123456', 'a12345678', 'iloveyou', 'letmein',
        '123123', '112233', '121212', '123321', '123qwe', 'qwe123', '000000a', 'aaaaaa1',
        'holdem', 'holdem123', 'poker123', 'allin123', '비밀번호', '비밀번호1'
      ])
$$;

-- 요청한 쪽의 주소. Supabase 는 Cloudflare 뒤에 있고 cf-connecting-ip 는 요청한 쪽이 지어낼 수 없다.
-- IPv6 는 앞 64비트(/64)로 묶는다: 회선 하나가 /64 를 통째로 받으므로, 주소 하나하나를 따로 세면
-- 한 대가 요청마다 주소를 바꿔 한도와 잠금을 모두 비켜 갈 수 있다. 주소를 알 수 없으면 ip 가 null 이다.
-- (/56·/48 을 통째로 받는 회선은 /64 를 여러 개 돌려 쓸 수 있다. IPv4 여러 대로 나눠 넣는 것과 같은 부류로 보고
--  전체 한도에 맡긴다. 필요해지면 /48 단위로 한 단계 더 센다.)
create function app.request_origin(out ip text, out via text)
language plpgsql stable set search_path = '' as $$
declare
  v_headers json;
  v_inet inet;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  ip := nullif(btrim(v_headers ->> 'cf-connecting-ip'), '');
  via := 'cf';
  if ip is null then
    ip := nullif(btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
    via := 'xff';
  end if;
  if ip is null then
    via := null;
    return;
  end if;
  begin
    v_inet := ip::inet;
    if family(v_inet) = 6 and not (v_inet << '::ffff:0:0/96'::inet) then
      ip := host(network(set_masklen(v_inet, 64)));
    else
      ip := host(v_inet);
    end if;
  exception when others then
    ip := left(ip, 60);   -- 주소 모양이 아니면 적힌 그대로 (지금까지와 같다)
  end;
end $$;

-- 요청한 쪽을 가리는 값 (주소를 그날의 소금과 함께 해시한 것). 주소를 알 수 없으면 'none'.
-- 소금이 날마다 바뀌므로 자정을 넘기면 같은 곳도 다른 값이 된다: 자정 직전에 걸린 로그인 잠금(길어야 30분)은
-- 자정에 풀린다. 하루 한도도 그때 함께 새로 시작하므로 그대로 둔다 (주소를 날을 넘겨 이어 붙일 수 없게 하는 쪽이 더 중요하다).
create function app.request_src() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.today();
  v_ip text := (app.request_origin()).ip;
  v_salt text;
begin
  if v_ip is null then
    return 'none';
  end if;
  insert into public.rate_salt (day, salt) values (v_day, gen_random_uuid()::text) on conflict (day) do nothing;
  select r.salt into v_salt from public.rate_salt r where r.day = v_day;
  return encode(sha256(convert_to(v_salt || left(v_ip, 60), 'UTF8')), 'hex');
end $$;

-- 하루 횟수 제한 (extras 의 것을 같은 뜻으로 다시 적는다: 요청한 쪽을 가리는 값을 위의 함수와 함께 쓴다 → IPv6 는 /64 로 센다)
create or replace function app.rate_ok(p_bucket text, p_per_key int, p_global int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.today();
  v_via text := (app.request_origin()).via;
  v_hits int;
begin
  delete from public.rate_hits h where h.day < v_day - 1;
  delete from public.rate_salt r where r.day < v_day - 1;

  -- 전체 한도가 찼으면 더 적지 않는다 (요청마다 줄이 늘어나지 않게)
  if coalesce((select h.hits from public.rate_hits h where h.day = v_day and h.bucket = p_bucket and h.key = '*'), 0) >= p_global then
    return false;
  end if;
  if v_via is not null then
    insert into public.rate_hits as h (day, bucket, key, src, hits)
    values (v_day, p_bucket, app.request_src(), v_via, 1)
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

-- 한도가 남았는지 읽기만 한다 (세지 않는다). 오래 걸리는 일(bcrypt) 앞에서는 이것으로 먼저 보고,
-- 그 일이 끝난 뒤에 rate_ok 로 센다: rate_ok 가 잡는 전체 횟수 줄의 잠금을 그동안 쥐고 있지 않게.
create function app.rate_peek(p_bucket text, p_per_key int, p_global int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.today();
  v_key text := app.request_src();
begin
  return coalesce((select h.hits from public.rate_hits h where h.day = v_day and h.bucket = p_bucket and h.key = '*'), 0) < p_global
     and (v_key = 'none'
       or coalesce((select h.hits from public.rate_hits h where h.day = v_day and h.bucket = p_bucket and h.key = v_key), 0) < p_per_key);
end $$;

create function app.guest_password_match(a public.guest_accounts, p_password text) returns boolean
language sql stable set search_path = '' as $$
  select p_password is not null and octet_length(p_password) <= 72 and extensions.crypt(p_password, a.pass_hash) = a.pass_hash
$$;

-- 로그인한 손님이 비밀번호를 다시 넣는 자리(비밀번호 바꾸기·지갑 없애기)의 확인.
-- 로그인 잠금과는 따로 센다: 그 계정의 토큰을 가진 쪽만 올 수 있으므로 계정마다 하루 20번까지 틀릴 수 있다.
-- 돌려주는 값: 'ok' · 'bad' · 'locked'
create function app.guest_confirm_password(a public.guest_accounts, p_password text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select h.hits from public.rate_hits h
               where h.day = app.today() and h.bucket = 'guest_pw_miss' and h.key = a.id::text), 0) >= 20 then
    return 'locked';
  end if;
  if app.guest_password_match(a, p_password) then
    delete from public.rate_hits h where h.bucket = 'guest_pw_miss' and h.key = a.id::text;
    return 'ok';
  end if;
  perform app.hit_ok('guest_pw_miss', a.id::text, 20);
  return 'bad';
end $$;

-- 하루 횟수 세기 (요청한 쪽의 IP 가 아니라 정해 준 이름으로). 한도 안이면 true
create function app.hit_ok(p_bucket text, p_key text, p_limit int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_hits int;
begin
  insert into public.rate_hits as h (day, bucket, key, hits) values (app.today(), p_bucket, p_key, 1)
  on conflict (day, bucket, key) do update set hits = h.hits + 1
  returning h.hits into v_hits;
  return v_hits <= p_limit;
end $$;

-- 장부에 적는 지갑 이름: 닉네임과 지갑 번호 (닉네임은 계정을 없앤 뒤 남이 다시 쓸 수 있으므로 번호를 함께 적는다)
create function app.guest_tag(a public.guest_accounts) returns text
language sql immutable set search_path = '' as $$
  select '지갑: ' || coalesce(a.nickname, '') || ' #' || coalesce(a.no::text, '?')
$$;

-- 손님 쪽에서 연결이 끊긴 것(스스로 끊음·지갑을 없앰)도 장부에 남긴다: 관리자가 보는 연결 기록이 중간에 끊기지 않게.
-- 적을 매장은 그 회원 줄을 마지막으로 이어 준 매장이다. 연결은 부르는 쪽이 이미 끊어 두었다.
create function app.guest_unlinked(m public.ticket_members, a public.guest_accounts, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid;
begin
  select g.store_id into v_store from public.ticket_ledger g
  where g.member_id = m.id and g.kind = 'wallet_link' order by g.id desc limit 1;
  v_store := coalesce(v_store, m.store_id, m.created_store_id);
  if v_store is null then
    return;
  end if;
  insert into public.ticket_ledger (kind, store_id, org_id, member_id, member_name, stock_after, member_after, actor, memo)
  values ('wallet_unlink', v_store, m.org_id, m.id, m.name, app.ticket_stock_of(v_store, m.org_id), m.balance, '손님',
          left(app.guest_tag(a) || ' (' || p_note || ')', 200));
  perform app.ticket_signal(v_store, null, m.org_id);
end $$;

-- ── 손님: 가입·로그인 ───────────────────────────────────────────────────
create function public.guest_signup(p_nickname text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := app.ticket_clean(p_nickname, 20);
  v_hash text;
  v_id uuid;
begin
  if char_length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'error', 'nickname');
  end if;
  if not app.guest_password_ok(p_password) then
    return jsonb_build_object('ok', false, 'error', 'password');
  end if;
  if app.guest_password_weak(v_name, p_password) then
    return jsonb_build_object('ok', false, 'error', 'weak');
  end if;
  -- 한 곳에서 하루 100번 (매장 와이파이 하나를 손님 여럿이 함께 쓴다), 전체 하루 5000번까지.
  -- 먼저 읽기만 해서 거르고, 해시를 만든 뒤에 센다.
  if not app.rate_peek('guest_signup', 100, 5000) then
    return jsonb_build_object('ok', false, 'error', 'rate');
  end if;
  v_hash := extensions.crypt(p_password, extensions.gen_salt('bf', 10));
  if not app.rate_ok('guest_signup', 100, 5000) then
    return jsonb_build_object('ok', false, 'error', 'rate');
  end if;
  begin
    insert into public.guest_accounts (nickname, pass_hash, last_login_at)
    values (v_name, v_hash, now())
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'taken');
  end;
  return jsonb_build_object('ok', true, 'token', app.guest_session_new(v_id), 'nickname', v_name);
end $$;

-- 로그인. 잇달아 틀리면 그 닉네임에 대해 그 요청한 쪽만 잠시 받지 않는다 (5번부터 1분, 10번부터 5분, 20번부터 30분.
-- 한 시간 동안 틀리지 않으면 횟수는 처음으로 돌아간다). 없는 닉네임도 똑같이 답한다.
create function public.guest_login(p_nickname text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text := lower(replace(app.ticket_clean(p_nickname, 20), ' ', ''));
  v_src text;
  a public.guest_accounts;
  f public.guest_login_fails;
  v_ok boolean;
  v_fail int;
begin
  -- 한 곳에서 하루 300번, 전체 하루 300000번까지. 먼저 읽기만 해서 거르고, 비밀번호 셈이 끝난 뒤에 센다.
  if not app.rate_peek('guest_login', 300, 300000) then
    return jsonb_build_object('ok', false, 'error', 'rate');
  end if;
  v_src := app.request_src();
  delete from public.guest_login_fails x where x.updated_at < now() - interval '1 day';
  -- 같은 곳에서 같은 닉네임으로 한꺼번에 넣는 시도를 한 줄로 세운다 (횟수를 건너뛰지 못하게)
  perform pg_advisory_xact_lock(hashtextextended('oh:guest-login:' || v_key || ':' || v_src, 0));
  select * into f from public.guest_login_fails x where x.nickname_key = v_key and x.src = v_src;
  if f.locked_until is not null and f.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'wait', ceil(extract(epoch from f.locked_until - now()))::int);
  end if;
  select * into a from public.guest_accounts x where x.nickname_key = v_key;
  if a.id is null or p_password is null or octet_length(p_password) > 72 then
    -- 없는 닉네임도, 받을 수 없는 비밀번호도 있는 닉네임과 같은 시간이 걸리게 한다 (bcrypt 를 한 번 돌린다)
    perform extensions.crypt(coalesce(left(p_password, 24), ''), extensions.gen_salt('bf', 10));
    v_ok := false;
  else
    v_ok := app.guest_password_match(a, p_password);
  end if;
  if not app.rate_ok('guest_login', 300, 300000) then
    return jsonb_build_object('ok', false, 'error', 'rate');
  end if;
  if v_ok then
    delete from public.guest_login_fails x where x.nickname_key = v_key and x.src = v_src;
    update public.guest_accounts x set last_login_at = now() where x.id = a.id;
    return jsonb_build_object('ok', true, 'token', app.guest_session_new(a.id), 'nickname', a.nickname);
  end if;
  v_fail := case when f.nickname_key is null or f.updated_at < now() - interval '1 hour' then 1 else f.fails + 1 end;
  insert into public.guest_login_fails as x (nickname_key, src, fails, locked_until, updated_at)
  values (v_key, v_src, v_fail,
          case when v_fail >= 20 then now() + interval '30 minutes'
               when v_fail >= 10 then now() + interval '5 minutes'
               when v_fail >= 5 then now() + interval '1 minute' end, now())
  on conflict (nickname_key, src) do update
  set fails = excluded.fails, locked_until = excluded.locked_until, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', false, 'error', 'bad_login');
end $$;

create function public.guest_logout(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    delete from public.guest_sessions s where s.token_hash = app.guest_token_hash(p_token);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 비밀번호 바꾸기. 다른 기기의 로그인은 모두 끊는다.
create function public.guest_password(p_token text, p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guest uuid := app.guest_of(p_token);
  a public.guest_accounts;
  v_result text;
begin
  if v_guest is null then
    return jsonb_build_object('ok', false, 'error', 'session');
  end if;
  if not app.guest_password_ok(p_new) then
    return jsonb_build_object('ok', false, 'error', 'password');
  end if;
  select * into a from public.guest_accounts x where x.id = v_guest for update;
  if app.guest_password_weak(a.nickname, p_new) then
    return jsonb_build_object('ok', false, 'error', 'weak');
  end if;
  v_result := app.guest_confirm_password(a, p_old);
  if v_result <> 'ok' then
    return jsonb_build_object('ok', false, 'error', case when v_result = 'locked' then 'pw_locked' else 'bad_password' end);
  end if;
  update public.guest_accounts x set pass_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)) where x.id = v_guest;
  delete from public.guest_sessions s where s.guest_id = v_guest and s.token_hash <> app.guest_token_hash(p_token);
  return jsonb_build_object('ok', true);
end $$;

-- 탈퇴. 계정과 로그인이 지워지고 지갑 연결이 끊긴다. 티켓은 매장의 회원 줄에 그대로 남는다 (다시 연결하면 보인다).
create function public.guest_delete(p_token text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guest uuid := app.guest_of(p_token);
  a public.guest_accounts;
  m public.ticket_members;
  v_result text;
begin
  if v_guest is null then
    return jsonb_build_object('ok', false, 'error', 'session');
  end if;
  select * into a from public.guest_accounts x where x.id = v_guest for update;
  v_result := app.guest_confirm_password(a, p_password);
  if v_result <> 'ok' then
    return jsonb_build_object('ok', false, 'error', case when v_result = 'locked' then 'pw_locked' else 'bad_password' end);
  end if;
  for m in select * from public.ticket_members x where x.guest_id = v_guest order by x.id for update loop
    update public.ticket_members x set guest_id = null where x.id = m.id;
    perform app.guest_unlinked(m, a, '손님이 지갑을 없앰');
  end loop;
  delete from public.rate_hits h where h.bucket = 'guest_pw_miss' and h.key = v_guest::text;
  delete from public.guest_accounts x where x.id = v_guest;
  return jsonb_build_object('ok', true);
end $$;

-- ── 손님: 지갑 ──────────────────────────────────────────────────────────
-- 연결 코드 만들기 (6자리, 10분). 다시 만들면 앞의 코드는 못 쓴다.
create function public.guest_link_code(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guest uuid := app.guest_of(p_token);
  v_code text;
  v_until timestamptz := now() + interval '10 minutes';
begin
  if v_guest is null then
    return jsonb_build_object('ok', false, 'error', 'session');
  end if;
  for i in 1..30 loop
    v_code := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
    begin
      update public.guest_accounts x set link_code = v_code, link_code_until = v_until where x.id = v_guest;
      return jsonb_build_object('ok', true, 'code', v_code, 'until_ms', app.ms(v_until));
    exception when unique_violation then
      -- 다른 손님이 쓰는 코드: 다시 뽑는다. 기한이 지나 남아 있던 것이면 그 줄만 비운다
      update public.guest_accounts x set link_code = null, link_code_until = null
      where x.link_code = v_code and x.link_code_until <= now() and x.id <> v_guest;
    end;
  end loop;
  return jsonb_build_object('ok', false, 'error', 'busy');
end $$;

-- 지갑: 이어진 회원 줄마다 가진 티켓, 그 티켓을 쓸 수 있는 매장, 그 티켓을 받는 오늘의 게임, 그리고 최근 내역.
-- 매장과 게임은 손님 목록과 같은 공개 기준으로만 보여 준다 (사용 중지·비공개 매장과 숨긴 게임은 나오지 않는다).
create function public.guest_wallet(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_guest uuid := app.guest_of(p_token);
  a public.guest_accounts;
begin
  if v_guest is null then
    return jsonb_build_object('ok', false, 'error', 'session');
  end if;
  select * into a from public.guest_accounts x where x.id = v_guest;
  return jsonb_build_object(
    'ok', true,
    'nickname', a.nickname,
    'no', a.no,
    'code', case when a.link_code_until > now() then a.link_code end,
    'code_until_ms', case when a.link_code_until > now() then app.ms(a.link_code_until) end,
    'holdings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'member_id', m.id, 'member_no', m.no, 'member_name', m.name, 'balance', m.balance,
        'kind', case when m.org_id is null then 'store' else 'org' end,
        'label', coalesce(o.name, hs.name),
        -- 지금 쓸 수 있는 종류인가 (매장이 사용 중지됐거나 대회사가 꺼졌으면 false)
        'active', case when m.org_id is null then coalesce(hs.is_active, false) else coalesce(o.is_active, false) end,
        'stores', coalesce((
          select jsonb_agg(jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name) order by s.name, s.id)
          from public.stores s
          where s.is_active and s.is_listed
            and case when m.org_id is null then s.id = m.store_id else app.ticket_org_ok(s.id, m.org_id) end), '[]'::jsonb),
        'games', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'tournament_id', g.tournament_id, 'clock_id', g.clock_id, 'name', g.name, 'store_name', g.store_name,
                   'cost', g.cost, 'status', g.status, 'start_ms', g.start_ms) order by g.start_ms nulls last, g.name)
          from (
            -- 게임마다 클락 하나를 고른 다음, 먼저 시작하는 것부터 30개. 상태는 저장된 값이 아니라 지금 시각으로 셈한 값
            select x.* from (
              select distinct on (t.id) t.id as tournament_id, c.id as clock_id, t.name, s.name as store_name,
                     t.ticket_cost as cost, r.status, app.ms(t.start_at) as start_ms
              from public.tournaments t
              join public.tournament_clocks c on c.tournament_id = t.id
              join public.stores s on s.id = t.store_id
              cross join lateral (select (app.clock_resolve(c, t.start_at, t.auto_start, now())).status as status) r
              where t.ticket_cost > 0 and t.ticket_org_id is not distinct from m.org_id
                and case when m.org_id is null then t.store_id = m.store_id else app.ticket_org_ok(t.store_id, m.org_id) end
                -- 끝난 클락은 고르기 전에 뺀다 (클락이 여럿인 게임에서 먼저 만든 클락만 끝났을 때 게임이 통째로 빠지지 않게)
                and r.status <> 'finished'
                and app.clock_public_ok(c, t, s) and app.clock_listed_now(c, t, now())
              order by t.id, c.created_at, c.id
            ) x
            order by x.start_ms nulls last, x.name, x.tournament_id
            limit 30
          ) g), '[]'::jsonb)
      ) order by m.balance desc, coalesce(o.name, hs.name), m.no)
      from public.ticket_members m
      left join public.ticket_orgs o on o.id = m.org_id
      left join public.stores hs on hs.id = m.store_id
      where m.guest_id = v_guest), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.id, 'at_ms', app.ms(h.at), 'kind', h.kind, 'delta', h.member_delta, 'after', h.member_after,
               'store_name', h.store_name, 'label', h.label, 'tournament_name', h.tournament_name) order by h.id desc)
      from (
        select g.id, g.at, g.kind, g.member_delta, g.member_after, s.name as store_name,
               coalesce(o.name, s.name) as label, g.tournament_name
        from public.ticket_ledger g
        join public.ticket_members m on m.id = g.member_id
        join public.stores s on s.id = g.store_id
        left join public.ticket_orgs o on o.id = g.org_id
        where m.guest_id = v_guest and g.member_delta <> 0
        order by g.id desc
        limit 30
      ) h), '[]'::jsonb)
  );
end $$;

-- 지갑 연결 끊기 (손님이 스스로). 티켓은 매장의 회원 줄에 그대로 남는다. 자기 지갑에 이어진 줄만 끊을 수 있다.
create function public.guest_unlink(p_token text, p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guest uuid := app.guest_of(p_token);
  m public.ticket_members;
begin
  if v_guest is null then
    return jsonb_build_object('ok', false, 'error', 'session');
  end if;
  select * into m from public.ticket_members x where x.id = p_member_id and x.guest_id = v_guest for update;
  if found then
    update public.ticket_members x set guest_id = null where x.id = m.id;
    perform app.guest_unlinked(m, (select a from public.guest_accounts a where a.id = v_guest), '손님이 끊음');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ── 매장: 회원 줄에 손님 지갑 잇기 ──────────────────────────────────────
-- 회원 정보에 이어진 지갑의 닉네임을 더한다 (직원이 제대로 이어졌는지 본다)
create or replace function app.ticket_member_json(m public.ticket_members) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', m.id, 'no', m.no, 'name', m.name, 'memo', m.memo, 'balance', m.balance,
                            'wallet', (select a.nickname from public.guest_accounts a where a.id = m.guest_id))
$$;

-- 손님이 보여 준 연결 코드로 이 회원 줄에 지갑을 잇는다 (운영자·직원).
--   p_confirm = false : 코드의 주인(닉네임)만 알려 준다. 아무것도 바꾸지 않는다 → 화면이 "○○ 님의 지갑에 이을까요?" 하고 묻는다
--   p_confirm = true  : 잇는다. 코드는 없어지고 장부에 남는다
-- 틀린 코드는 직원 계정마다 하루 30번까지만 받는다 (코드를 마구 넣어 남의 지갑을 찾아내지 못하게.
-- 매장 전체가 아니라 계정마다 세므로 한 사람이 잘못 넣어도 다른 직원은 이어서 일할 수 있다).
create function public.ticket_wallet_link(p_member_id uuid, p_code text, p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_member();
  v_code text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
  v_who text := coalesce((select auth.uid())::text, v_store::text);
  m public.ticket_members;
  a public.guest_accounts;
begin
  m := app.ticket_member_lock(p_member_id, v_store);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  if m.guest_id is not null then
    return jsonb_build_object('ok', false, 'error', 'wallet_linked');
  end if;
  if coalesce((select h.hits from public.rate_hits h
               where h.day = app.today() and h.bucket = 'wallet_code_miss' and h.key = v_who), 0) >= 30 then
    return jsonb_build_object('ok', false, 'error', 'code_locked');
  end if;
  if char_length(v_code) = 6 then
    select * into a from public.guest_accounts x where x.link_code = v_code and x.link_code_until > now() for update;
  end if;
  if a.id is null then
    perform app.hit_ok('wallet_code_miss', v_who, 30);
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  -- 같은 명단에서 이 지갑이 이미 다른 회원 줄에 이어져 있으면 안 된다
  if exists (
    select 1 from public.ticket_members x
    where x.guest_id = a.id and case when m.org_id is null then x.store_id = m.store_id else x.org_id = m.org_id end
  ) then
    return jsonb_build_object('ok', false, 'error', 'wallet_dup', 'nickname', a.nickname);
  end if;
  if not coalesce(p_confirm, false) then
    return jsonb_build_object('ok', true, 'confirm', true, 'nickname', a.nickname);
  end if;
  update public.ticket_members x set guest_id = a.id where x.id = m.id;
  update public.guest_accounts x set link_code = null, link_code_until = null where x.id = a.id;
  perform app.ticket_log('wallet_link', v_store, m.org_id, m.id, null, '', null, 0, 0, app.guest_tag(a));
  perform app.ticket_signal(v_store, null, m.org_id);
  return jsonb_build_object('ok', true, 'nickname', a.nickname);
end $$;

-- 지갑 연결 끊기 (운영자만). 잘못 이었을 때 쓴다. 장부에 남는다.
create function public.ticket_wallet_unlink(p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  m public.ticket_members;
  a public.guest_accounts;
begin
  m := app.ticket_member_lock(p_member_id, v_store);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_member');
  end if;
  if m.guest_id is null then
    return jsonb_build_object('ok', true);
  end if;
  select * into a from public.guest_accounts x where x.id = m.guest_id;
  update public.ticket_members x set guest_id = null where x.id = m.id;
  perform app.ticket_log('wallet_unlink', v_store, m.org_id, m.id, null, '', null, 0, 0, app.guest_tag(a));
  perform app.ticket_signal(v_store, null, m.org_id);
  return jsonb_build_object('ok', true);
end $$;

-- ── 함수 실행 권한 (새 함수를 목록에 더해 다시 적용. app 스키마의 새 함수는 허용 목록에 없으므로 닫힌다) ──
create or replace function app.apply_function_grants() returns void
language plpgsql set search_path = '' as $$
declare
  f record;
  -- 손님도 실행할 수 있는 함수
  v_public text[] := array[
    'server_now', 'public_config', 'public_lobby', 'public_store', 'public_clocks', 'public_clock_states', 'public_pulse',
    'apply_store', 'report_promo', 'track_view', 'report_error', 'public_seats',
    'guest_signup', 'guest_login', 'guest_logout', 'guest_wallet', 'guest_link_code', 'guest_unlink', 'guest_password', 'guest_delete'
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
    'admin_ticket_org_save', 'admin_ticket_org_partner',
    'ticket_wallet_link', 'ticket_wallet_unlink'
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
