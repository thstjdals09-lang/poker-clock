-- 등수별 상금을 매장이 직접 적는 칸 (prize_labels).
-- ["300만", "150만", "티켓 10장"] 처럼 1등부터 적은 글자 그대로 클락과 손님 화면에 나온다.
-- 비어 있으면 지금처럼 입상 비율(payouts)로 계산한 금액을 보여 준다. 서버는 글자를 그대로 보관할 뿐 계산하지 않는다.

alter table public.tournaments
  add column prize_labels jsonb not null default '[]'
    check (jsonb_typeof(prize_labels) = 'array' and jsonb_array_length(prize_labels) <= 50 and pg_column_size(prize_labels) < 8000);

-- 자리마다 1~12자의 글자여야 한다 (앞뒤 빈칸은 떼고, 줄바꿈 같은 제어 문자는 받지 않는다).
-- 길이는 클락의 상금 줄에서 잘리지 않고 읽히는 만큼이다 (화면의 PRIZE_LABEL_MAX 와 같은 값).
create function app.tournaments_prize_labels() returns trigger
language plpgsql set search_path = '' as $$
declare
  e jsonb;
  v_text text;
  v_out jsonb := '[]'::jsonb;
begin
  -- 목록이 아니거나 너무 길면 하나씩 보기 전에 거절한다
  if jsonb_typeof(new.prize_labels) <> 'array' or jsonb_array_length(new.prize_labels) > 50 then
    raise exception 'prize labels must be a list of up to 50' using errcode = '22023';
  end if;
  for e in select x.value from jsonb_array_elements(new.prize_labels) with ordinality as x(value, n) order by x.n loop
    if jsonb_typeof(e) <> 'string' then
      raise exception 'prize labels must be text' using errcode = '22023';
    end if;
    -- 화면(trimLabel)이 떼는 빈칸과 같다: 보통 빈칸·탭·줄바꿈, 전각 빈칸, 폭 없는 빈칸 등
    v_text := btrim(e #>> '{}', U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\200B\2028\2029\202F\205F\3000\FEFF');
    if v_text = '' or char_length(v_text) > 12 or v_text ~ '[[:cntrl:]]' then
      raise exception 'prize labels must be 1 to 12 characters' using errcode = '22023';
    end if;
    v_out := v_out || to_jsonb(v_text);
  end loop;
  new.prize_labels := v_out;
  return new;
end $$;

create trigger validate_prize_labels before insert or update of prize_labels on public.tournaments
  for each row execute function app.tournaments_prize_labels();

-- ── 클락 화면이 받는 값에 더한다 ──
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
      ''prize_labels'', t.prize_labels');
end $$;

-- ── 게임을 만들 때 함께 받는다 ──
do $$
declare
  v_def text;
  v_cols text := 'addon_chips, buy_in, addon_price, guarantee, prize_unit, payouts';
  v_vals text := 'case when jsonb_typeof(p -> ''payouts'') = ''array'' then p -> ''payouts'' else ''[]''::jsonb end';
begin
  select pg_get_functiondef(p.oid) into strict v_def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'create_tournament';
  if (length(v_def) - length(replace(v_def, v_vals, ''))) / length(v_vals) <> 1 then
    raise exception 'unexpected body: public.create_tournament (values)';
  end if;
  v_def := replace(v_def, v_vals, v_vals || ',
    case when jsonb_typeof(p -> ''prize_labels'') = ''array'' then p -> ''prize_labels'' else ''[]''::jsonb end');
  if (length(v_def) - length(replace(v_def, v_cols, ''))) / length(v_cols) <> 1 then
    raise exception 'unexpected body: public.create_tournament (columns)';
  end if;
  execute replace(v_def, v_cols, v_cols || ', prize_labels');
end $$;

-- ── 게임을 복제할 때(반복 게임 포함) 따라가게 한다 ──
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
  v_def := replace(v_def, v_vals, v_vals || ', t.prize_labels');
  if (length(v_def) - length(replace(v_def, v_cols, ''))) / length(v_cols) <> 1 then
    raise exception 'unexpected body: app.duplicate_tournament (columns)';
  end if;
  execute replace(v_def, v_cols, v_cols || ', prize_labels');
end $$;

-- 새 app 함수(트리거)의 실행 권한을 닫는다
select app.apply_function_grants();
