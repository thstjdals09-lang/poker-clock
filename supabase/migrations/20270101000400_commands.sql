-- 운영자용 함수: 클락 조작, 토너먼트·클락 만들기, 스트럭쳐 저장.
-- 모든 함수는 첫 줄에서 app.require_store() 로 매장을 확인하고, 이후 모든 조회·변경에 그 매장 id 를 조건으로 건다.

-- ── 클락 조작 (내부) ────────────────────────────────────────────────────
-- 결과: {ok:true, clock} 또는 {ok:false, error, clock?}
--   error: not_found | conflict(다른 화면이 먼저 바꿈) | invalid_state | not_allowed | invalid_args | empty_structure | nothing_to_undo
create function app.clock_apply(
  p_clock uuid, p_store uuid, p_cmd text, p_expected int, p_args jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.tournament_clocks;
  t public.tournaments;
  s public.stores;
  r app.clock_state;
  ev public.clock_events;
  v_now timestamptz;
  v_before jsonb;
  v_detail jsonb := '{}'::jsonb;
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_meta boolean := false;
  v_actor uuid := (select auth.uid());
  v_actor_name text;
  n int;
  v_idx int;
  v_num numeric;
  v_dur bigint;
  v_tl jsonb;
  v_snap jsonb;
  v_ends timestamptz;
  v_was_finished boolean;
  v_probe public.tournament_clocks;
begin
  select * into c from public.tournament_clocks where id = p_clock and store_id = p_store for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into t from public.tournaments where id = c.tournament_id and store_id = p_store;
  select * into s from public.stores where id = p_store;

  if p_expected is not null and p_expected <> c.version then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'clock', app.clock_json(c, t, s, true, true));
  end if;

  -- 잠금을 얻은 뒤의 시각을 쓴다. 줄 서 있던 조작끼리도 시간이 거꾸로 가지 않는다.
  v_now := app.now_ms_trunc();
  v_before := app.clock_snapshot(c);
  n := jsonb_array_length(c.timeline);
  v_was_finished := c.status = 'finished';
  v_ends := app.clock_ends_at(c, t.start_at, t.auto_start);

  -- 지금 시점의 상태로 맞춘 뒤 조작을 적용한다
  r := app.clock_resolve(c, t.start_at, t.auto_start, v_now);
  if c.status = 'scheduled' and r.status <> 'scheduled' then
    -- 예약 자동 시작이 이미 일어난 경우. 기록의 '조작 전 상태'도 시작된 모습으로 남긴다.
    -- 예정 상태로 남기면, 이 조작을 되돌릴 때 그 뒤의 일정 수정이나 지난 시간에 따라 진행분이 사라지거나 시계가 뛴다.
    c.started_at := t.start_at;
    v_before := v_before || jsonb_build_object(
      'status', 'running', 'anchor_ms', app.ms(t.start_at), 'started_ms', app.ms(t.start_at));
  end if;
  if c.status <> 'finished' and r.status = 'finished' then
    -- 마지막 레벨이 끝나 스스로 종료된 경우: 실제로 끝난 시각을 남긴다
    c.finished_at := least(coalesce(v_ends, v_now), v_now);
  end if;
  c.status := r.status;
  c.seg_index := r.seg_index;
  c.seg_elapsed_ms := r.seg_elapsed_ms;
  c.break_ms := r.break_ms;
  if c.break_ms = 0 then c.break_total_ms := 0; end if;
  c.anchor_at := case when c.status = 'running' then v_now else null end;

  v_detail := jsonb_build_object('at', jsonb_build_object(
    'status', c.status, 'i', c.seg_index, 'el', c.seg_elapsed_ms, 'brk', c.break_ms));

  case p_cmd
    when 'start' then
      if c.status = 'scheduled' then
        if n = 0 then
          return jsonb_build_object('ok', false, 'error', 'empty_structure', 'clock', app.clock_json(c, t, s, true, true));
        end if;
        c.status := 'running'; c.seg_index := 0; c.seg_elapsed_ms := 0;
        c.break_ms := 0; c.break_total_ms := 0;
        c.anchor_at := v_now; c.started_at := v_now; c.finished_at := null;
      elsif c.status = 'paused' then
        c.status := 'running'; c.anchor_at := v_now;
      else
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;

    when 'pause' then
      if c.status <> 'running' then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      c.status := 'paused'; c.anchor_at := null;

    when 'resume' then
      if c.status <> 'paused' then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      c.status := 'running'; c.anchor_at := v_now;

    when 'goto', 'next', 'prev', 'reset_level' then
      if c.status not in ('running', 'paused') then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      if not c.allow_manual then
        return jsonb_build_object('ok', false, 'error', 'not_allowed', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      if p_cmd = 'goto' then
        if jsonb_typeof(v_args -> 'index') is distinct from 'number' then
          return jsonb_build_object('ok', false, 'error', 'invalid_args');
        end if;
        v_num := (v_args ->> 'index')::numeric;
        if v_num <> floor(v_num) or v_num < 0 or v_num > n - 1 then
          return jsonb_build_object('ok', false, 'error', 'invalid_args');
        end if;
        v_idx := v_num::int;
      elsif p_cmd = 'next' then
        v_idx := c.seg_index + 1;
      elsif p_cmd = 'prev' then
        v_idx := c.seg_index - 1;
      else
        v_idx := c.seg_index;
      end if;
      if v_idx < 0 or v_idx > n - 1 then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      c.seg_index := v_idx; c.seg_elapsed_ms := 0;
      c.break_ms := 0; c.break_total_ms := 0;
      v_detail := v_detail || jsonb_build_object('to', v_idx);

    when 'adjust' then
      -- delta_ms > 0 이면 남은 시간이 늘어난다
      if c.status not in ('running', 'paused') then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      if jsonb_typeof(v_args -> 'delta_ms') is distinct from 'number' then
        return jsonb_build_object('ok', false, 'error', 'invalid_args');
      end if;
      v_num := floor((v_args ->> 'delta_ms')::numeric);
      if v_num = 0 or abs(v_num) > 86400000 then
        return jsonb_build_object('ok', false, 'error', 'invalid_args');
      end if;
      if c.break_ms > 0 then
        c.break_ms := least(86400000, greatest(1000, c.break_ms + v_num::bigint));
        c.break_total_ms := greatest(c.break_total_ms, c.break_ms);
      else
        v_dur := app.seg_ms(c.timeline, c.seg_index);
        -- 남은 시간은 0 ~ 24시간 사이로 제한
        c.seg_elapsed_ms := least(v_dur, greatest(v_dur - 86400000, c.seg_elapsed_ms - v_num::bigint));
      end if;
      v_detail := v_detail || jsonb_build_object('delta_ms', v_num);

    when 'break_start' then
      -- 즉석 브레이크: 지금 레벨을 멈추고 휴식 시간이 먼저 흐른다. 끝나면 레벨이 이어진다.
      if c.status not in ('running', 'paused') then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      if jsonb_typeof(v_args -> 'duration_sec') is distinct from 'number' then
        return jsonb_build_object('ok', false, 'error', 'invalid_args');
      end if;
      v_num := floor((v_args ->> 'duration_sec')::numeric);
      if v_num < 10 or v_num > 86400 then
        return jsonb_build_object('ok', false, 'error', 'invalid_args');
      end if;
      c.break_ms := v_num::bigint * 1000; c.break_total_ms := c.break_ms;
      c.status := 'running'; c.anchor_at := v_now;
      v_detail := v_detail || jsonb_build_object('duration_sec', v_num);

    when 'break_end' then
      if c.status not in ('running', 'paused') then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      if c.break_ms > 0 then
        c.break_ms := 0; c.break_total_ms := 0;
      elsif c.timeline -> c.seg_index ->> 'k' = 'B' then
        if c.seg_index < n - 1 then
          c.seg_index := c.seg_index + 1; c.seg_elapsed_ms := 0;
        else
          c.seg_elapsed_ms := app.seg_ms(c.timeline, c.seg_index);
        end if;
      else
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;

    when 'finish' then
      if v_was_finished then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      -- 마지막 레벨이 끝나 스스로 종료된 클락이면 그 시각을 유지한 채 상태만 저장한다
      if c.status <> 'finished' then
        c.finished_at := v_now;
      end if;
      c.status := 'finished'; c.anchor_at := null;

    when 'reopen' then
      if c.status <> 'finished' then
        return jsonb_build_object('ok', false, 'error', 'invalid_state', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      c.status := 'paused'; c.anchor_at := null; c.finished_at := null;

    when 'reset' then
      c.status := 'scheduled'; c.seg_index := 0; c.seg_elapsed_ms := 0;
      c.break_ms := 0; c.break_total_ms := 0;
      c.anchor_at := null; c.started_at := null; c.finished_at := null;
      c.armed_at := v_now;                           -- 지난 예약 시각으로 다시 자동 시작하지 않게

    when 'set_timeline' then
      -- 진행 중에도 스트럭쳐를 바꿀 수 있다. 현재 위치(단계 번호·경과 시간)는 유지한다.
      if v_args ? 'structure_id' then
        if not exists (
          select 1 from public.structures x
          where x.id::text = v_args ->> 'structure_id' and x.store_id = p_store
        ) then
          return jsonb_build_object('ok', false, 'error', 'not_found');
        end if;
        select app.timeline_from_structure(x.id, p_store), x.name, x.auto_advance, x.allow_manual, x.after_last
          into v_tl, c.structure_name, c.auto_advance, c.allow_manual, c.after_last
        from public.structures x
        where x.id::text = v_args ->> 'structure_id' and x.store_id = p_store;
      else
        begin
          v_tl := app.timeline_normalize(v_args -> 'timeline');
        exception when others then
          return jsonb_build_object('ok', false, 'error', 'invalid_args');
        end;
        if jsonb_typeof(v_args -> 'auto_advance') = 'boolean' then c.auto_advance := (v_args ->> 'auto_advance')::boolean; end if;
        if jsonb_typeof(v_args -> 'allow_manual') = 'boolean' then c.allow_manual := (v_args ->> 'allow_manual')::boolean; end if;
        if v_args ->> 'after_last' in ('hold', 'repeat', 'finish') then c.after_last := v_args ->> 'after_last'; end if;
      end if;
      if jsonb_array_length(v_tl) = 0 and c.status in ('running', 'paused') then
        return jsonb_build_object('ok', false, 'error', 'empty_structure', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      v_before := v_before || jsonb_build_object(
        'timeline', c.timeline, 'structure_name', (select x.structure_name from public.tournament_clocks x where x.id = c.id),
        'auto_advance', (select x.auto_advance from public.tournament_clocks x where x.id = c.id),
        'allow_manual', (select x.allow_manual from public.tournament_clocks x where x.id = c.id),
        'after_last', (select x.after_last from public.tournament_clocks x where x.id = c.id));
      c.timeline := v_tl;
      n := jsonb_array_length(v_tl);
      if n = 0 then
        c.seg_index := 0; c.seg_elapsed_ms := 0;
      elsif c.seg_index > n - 1 then
        c.seg_index := n - 1; c.seg_elapsed_ms := app.seg_ms(c.timeline, c.seg_index);
      else
        -- 지금 단계가 짧아져 이미 지난 시간이 더 길면 그 단계의 끝에 맞춘다 (여러 단계를 건너뛰지 않게)
        c.seg_elapsed_ms := least(c.seg_elapsed_ms, app.seg_ms(c.timeline, c.seg_index));
      end if;
      v_meta := true;

    when 'undo' then
      -- 가장 최근 조작을 없던 일로 한다 (조작 직전 상태 그대로 복원)
      select * into ev from public.clock_events e
      where e.clock_id = c.id and e.undone_at is null and e.before is not null
        and e.kind not in ('undo', 'auto_start')   -- 자동 시작 확정은 운영자의 조작이 아니므로 되돌리기 대상이 아니다
      order by e.id desc limit 1;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'nothing_to_undo', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      -- 게임이 시작되기 전에 한 조작은 되돌리지 않는다. 그 조작의 '이전 상태'는 예정이라서,
      -- 되돌리면 (자동 시작으로) 진행 중인 게임이 예정으로 돌아가 진행분이 사라진다.
      -- 손으로 시작한 경우는 시작 조작의 시각이 started_at 과 같아 그대로 되돌릴 수 있다.
      if c.started_at is not null and ev.created_at < c.started_at then
        return jsonb_build_object('ok', false, 'error', 'nothing_to_undo', 'clock', app.clock_json(c, t, s, true, true));
      end if;
      v_snap := ev.before;
      if v_snap ? 'timeline' then
        c.timeline := v_snap -> 'timeline';
        c.structure_name := coalesce(v_snap ->> 'structure_name', c.structure_name);
        c.auto_advance := coalesce((v_snap ->> 'auto_advance')::boolean, c.auto_advance);
        c.allow_manual := coalesce((v_snap ->> 'allow_manual')::boolean, c.allow_manual);
        c.after_last := coalesce(v_snap ->> 'after_last', c.after_last);
        v_meta := true;
      end if;
      c.status := v_snap ->> 'status';
      c.seg_index := (v_snap ->> 'seg_index')::int;
      c.seg_elapsed_ms := (v_snap ->> 'seg_elapsed_ms')::bigint;
      c.break_ms := (v_snap ->> 'break_ms')::bigint;
      c.break_total_ms := (v_snap ->> 'break_total_ms')::bigint;
      c.anchor_at := app.from_ms((v_snap ->> 'anchor_ms')::bigint);
      c.armed_at := coalesce(app.from_ms((v_snap ->> 'armed_ms')::bigint), c.armed_at);
      c.started_at := app.from_ms((v_snap ->> 'started_ms')::bigint);
      c.finished_at := app.from_ms((v_snap ->> 'finished_ms')::bigint);
      -- 방금(2분 이내) 한 조작이면 없던 일로 한다: 그동안에도 시간이 흐른 것으로 본다.
      -- 오래된 조작이면 그때 위치에서 일시정지로 놓는다. 그대로 되살리면 시계가 한꺼번에 앞으로 뛴다.
      if c.status = 'running' and ev.created_at < v_now - interval '2 minutes' then
        v_probe := c;
        r := app.clock_resolve(v_probe, t.start_at, t.auto_start, ev.created_at);
        c.status := case when r.status = 'finished' then 'finished' else 'paused' end;
        if r.status = 'finished' then
          c.finished_at := least(coalesce(app.clock_ends_at(v_probe, t.start_at, t.auto_start), ev.created_at), ev.created_at);
        end if;
        c.seg_index := r.seg_index; c.seg_elapsed_ms := r.seg_elapsed_ms; c.break_ms := r.break_ms;
        if c.break_ms = 0 then c.break_total_ms := 0; end if;
        c.anchor_at := null;
        v_detail := v_detail || jsonb_build_object('paused', true);
      end if;
      update public.clock_events set undone_at = v_now where id = ev.id;
      v_detail := v_detail || jsonb_build_object('event_id', ev.id, 'kind', ev.kind);

    when 'restore' then
      -- 기록의 한 시점으로 되돌린다. 안전하게 일시정지 상태로 놓는다.
      if jsonb_typeof(v_args -> 'event_id') is distinct from 'number' then
        return jsonb_build_object('ok', false, 'error', 'invalid_args');
      end if;
      v_num := (v_args ->> 'event_id')::numeric;
      if v_num <> floor(v_num) or v_num < 1 or v_num > 9000000000000000 then
        return jsonb_build_object('ok', false, 'error', 'invalid_args');
      end if;
      select * into ev from public.clock_events e
      where e.id = v_num::bigint and e.clock_id = c.id and e.store_id = p_store and e.after is not null;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'not_found');
      end if;
      v_snap := ev.after;
      if v_snap ->> 'status' = 'scheduled' or n = 0 then
        c.status := 'scheduled'; c.seg_index := 0; c.seg_elapsed_ms := 0;
        c.break_ms := 0; c.break_total_ms := 0; c.started_at := null; c.armed_at := v_now;
      else
        c.status := 'paused';
        c.seg_index := least((v_snap ->> 'seg_index')::int, n - 1);
        c.seg_elapsed_ms := least((v_snap ->> 'seg_elapsed_ms')::bigint, app.seg_ms(c.timeline, c.seg_index));
        c.break_ms := (v_snap ->> 'break_ms')::bigint;
        c.break_total_ms := (v_snap ->> 'break_total_ms')::bigint;
        c.started_at := coalesce(c.started_at, app.from_ms((v_snap ->> 'started_ms')::bigint), v_now);
      end if;
      c.anchor_at := null; c.finished_at := null;
      v_detail := v_detail || jsonb_build_object('event_id', ev.id);

    else
      return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end case;

  c.version := c.version + 1;
  if v_meta then c.meta_rev := c.meta_rev + 1; end if;
  c.updated_at := v_now;
  c.updated_by := v_actor;

  update public.tournament_clocks x set
    status = c.status, seg_index = c.seg_index, seg_elapsed_ms = c.seg_elapsed_ms,
    anchor_at = c.anchor_at, break_ms = c.break_ms, break_total_ms = c.break_total_ms,
    armed_at = c.armed_at, version = c.version, meta_rev = c.meta_rev,
    started_at = c.started_at, finished_at = c.finished_at,
    timeline = c.timeline, structure_name = c.structure_name,
    auto_advance = c.auto_advance, allow_manual = c.allow_manual, after_last = c.after_last,
    updated_at = c.updated_at, updated_by = c.updated_by
  where x.id = c.id;

  select coalesce(nullif(u.display_name, ''), u.login_id) into v_actor_name from public.users u where u.id = v_actor;

  insert into public.clock_events (store_id, clock_id, tournament_id, actor_id, actor_name, kind, detail, before, after, created_at)
  values (p_store, c.id, c.tournament_id, v_actor, coalesce(v_actor_name, ''), p_cmd, v_detail, v_before, app.clock_snapshot(c), v_now);

  return jsonb_build_object('ok', true, 'clock', app.clock_json(c, t, s, true, true));
end $$;

-- ── 클락 조작 (공개 진입점) ─────────────────────────────────────────────
create function public.clock_command(
  p_clock_id uuid, p_cmd text, p_expected_version int default null, p_args jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
begin
  return app.clock_apply(p_clock_id, v_store, p_cmd, p_expected_version, p_args);
end $$;

-- 묶음의 모든 클락에 같은 조작을 한 번에. 하나의 트랜잭션으로 처리한다.
create function public.group_command(p_group_id uuid, p_cmd text, p_args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_id uuid;
  v_res jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  if p_cmd not in ('start', 'pause', 'resume', 'next', 'prev', 'reset_level', 'adjust', 'break_start', 'break_end', 'finish') then
    return jsonb_build_object('ok', false, 'error', 'invalid_args');
  end if;
  if not exists (select 1 from public.clock_groups g where g.id = p_group_id and g.store_id = v_store) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  -- id 순으로 잠가 교착을 피한다
  for v_id in
    select x.id from public.tournament_clocks x
    where x.group_id = p_group_id and x.store_id = v_store
    order by x.id
  loop
    v_res := app.clock_apply(v_id, v_store, p_cmd, null, p_args);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', v_id, 'ok', v_res -> 'ok', 'error', v_res -> 'error', 'clock', v_res -> 'clock'));
  end loop;
  return jsonb_build_object('ok', true, 'results', v_out);
end $$;

-- ── 클락 만들기 (내부) ──────────────────────────────────────────────────
create function app.clock_insert(p_store uuid, p_tournament uuid, p_label text, p_structure uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_name text := '';
  v_tl jsonb := '[]'::jsonb;
  v_auto boolean := true;
  v_manual boolean := true;
  v_after text := 'hold';
  v_order int;
begin
  if p_structure is not null then
    select x.name, x.auto_advance, x.allow_manual, x.after_last, app.timeline_from_structure(x.id, p_store)
      into v_name, v_auto, v_manual, v_after, v_tl
    from public.structures x where x.id = p_structure and x.store_id = p_store;
    if not found then
      raise exception 'structure not found' using errcode = 'P0002';
    end if;
  end if;
  select coalesce(max(x.sort_order), 0) + 1 into v_order
  from public.tournament_clocks x where x.tournament_id = p_tournament and x.store_id = p_store;

  insert into public.tournament_clocks (
    store_id, tournament_id, label, sort_order, structure_name, timeline, auto_advance, allow_manual, after_last, updated_by
  ) values (
    p_store, p_tournament, left(coalesce(p_label, ''), 40), v_order, v_name, v_tl, v_auto, v_manual, v_after, (select auth.uid())
  ) returning id into v_id;

  insert into public.clock_events (store_id, clock_id, tournament_id, actor_id, kind, detail)
  values (p_store, v_id, p_tournament, (select auth.uid()), 'create', jsonb_build_object('structure', v_name));
  return v_id;
end $$;

-- ── 토너먼트 만들기: 토너먼트 + 첫 클락 ─────────────────────────────────
-- p: {name, description, logo_path, event_date, start_at, auto_start, entries, starting_chips,
--     structure_id, design_id, design_config, break_video, is_public, reg_close_level, reg_close_after_break, clock_label}
create function public.create_tournament(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_id uuid;
  v_clock uuid;
  v_structure uuid := nullif(p ->> 'structure_id', '')::uuid;
begin
  if v_structure is null then
    select x.id into v_structure from public.structures x where x.store_id = v_store and x.is_default;
  end if;
  insert into public.tournaments (
    store_id, name, description, logo_path, event_date, start_at, auto_start, entries, starting_chips,
    structure_id, design_id, design_config, break_video, is_public, reg_close_level, reg_close_after_break
  ) values (
    v_store,
    p ->> 'name',
    coalesce(p ->> 'description', ''),
    nullif(p ->> 'logo_path', ''),
    nullif(p ->> 'event_date', '')::date,
    nullif(p ->> 'start_at', '')::timestamptz,
    coalesce((p ->> 'auto_start')::boolean, false),
    nullif(p ->> 'entries', '')::int,
    nullif(p ->> 'starting_chips', '')::bigint,
    v_structure,
    nullif(p ->> 'design_id', '')::uuid,
    case when jsonb_typeof(p -> 'design_config') = 'object' then p -> 'design_config' end,
    case when jsonb_typeof(p -> 'break_video') = 'object' then p -> 'break_video' else '{"mode":"none"}'::jsonb end,
    coalesce((p ->> 'is_public')::boolean, true),
    nullif(p ->> 'reg_close_level', '')::int,
    coalesce((p ->> 'reg_close_after_break')::boolean, false)
  ) returning id into v_id;

  v_clock := app.clock_insert(v_store, v_id, coalesce(p ->> 'clock_label', ''), v_structure);
  return jsonb_build_object('tournament_id', v_id, 'clock_id', v_clock);
end $$;

-- 같은 토너먼트에 클락 추가 (MAIN EVENT TABLE A / B / C). 스트럭쳐를 따로 주지 않으면 토너먼트의 것을 쓴다.
create function public.add_clock(p_tournament_id uuid, p_label text default '', p_structure_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_structure uuid;
  v_count int;
begin
  select coalesce(p_structure_id, t.structure_id) into v_structure
  from public.tournaments t where t.id = p_tournament_id and t.store_id = v_store;
  if not found then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;
  select count(*) into v_count from public.tournament_clocks x
  where x.tournament_id = p_tournament_id and x.store_id = v_store;
  if v_count >= 24 then
    raise exception 'too many clocks' using errcode = '22023';
  end if;
  return app.clock_insert(v_store, p_tournament_id, p_label, v_structure);
end $$;

-- 토너먼트 복제: 설정과 클락 구성(이름·스트럭쳐 사본)을 그대로 가져오고 상태는 처음으로
create function public.duplicate_tournament(
  p_id uuid, p_name text, p_event_date date default null, p_start_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_new uuid;
  v_first uuid;
  v_actor uuid := (select auth.uid());
begin
  insert into public.tournaments (
    store_id, name, description, logo_path, event_date, start_at, auto_start, entries, starting_chips,
    structure_id, design_id, design_config, break_video, is_public, reg_close_level, reg_close_after_break
  )
  select v_store, p_name, t.description, t.logo_path, p_event_date, p_start_at,
         (t.auto_start and p_start_at is not null), t.entries, t.starting_chips,
         t.structure_id, t.design_id, t.design_config, t.break_video, t.is_public, t.reg_close_level, t.reg_close_after_break
  from public.tournaments t where t.id = p_id and t.store_id = v_store
  returning id into v_new;
  if v_new is null then
    raise exception 'tournament not found' using errcode = 'P0002';
  end if;

  insert into public.tournament_clocks (
    store_id, tournament_id, label, design_id, sort_order, is_hidden,
    structure_name, timeline, auto_advance, allow_manual, after_last, updated_by
  )
  select v_store, v_new, x.label, x.design_id, x.sort_order, x.is_hidden,
         x.structure_name, x.timeline, x.auto_advance, x.allow_manual, x.after_last, v_actor
  from public.tournament_clocks x
  where x.tournament_id = p_id and x.store_id = v_store
  order by x.sort_order, x.created_at;

  if not exists (select 1 from public.tournament_clocks x where x.tournament_id = v_new) then
    perform app.clock_insert(v_store, v_new, '', (select t.structure_id from public.tournaments t where t.id = v_new));
  end if;

  insert into public.clock_events (store_id, clock_id, tournament_id, actor_id, kind, detail)
  select v_store, x.id, v_new, v_actor, 'create', jsonb_build_object('copied_from', p_id)
  from public.tournament_clocks x where x.tournament_id = v_new
    and not exists (select 1 from public.clock_events e where e.clock_id = x.id);

  select x.id into v_first from public.tournament_clocks x
  where x.tournament_id = v_new order by x.sort_order, x.created_at limit 1;
  return jsonb_build_object('tournament_id', v_new, 'clock_id', v_first);
end $$;

-- ── 운영자 화면용 클락 목록 ─────────────────────────────────────────────
create function public.store_clocks(p_include_archived boolean default false) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.clock_json(c, t, s, true, true) order by t.created_at desc, c.sort_order, c.created_at), '[]'::jsonb)
  from public.tournament_clocks c
  join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
  join public.stores s on s.id = c.store_id
  where c.store_id = (select app.require_store())
    and (p_include_archived or t.archived_at is null)
$$;

create function public.store_clock(p_clock_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.clock_json(c, t, s, true, true)
  from public.tournament_clocks c
  join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
  join public.stores s on s.id = c.store_id
  where c.id = p_clock_id and c.store_id = (select app.require_store())
$$;

-- 운영 화면의 변경 확인용 작은 값 (public_pulse 와 같은 형식)
create function public.store_pulse(p_include_archived boolean default false) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select app.require_store() as id),
  cl as (
    select c.id, c.version, c.meta_rev
    from public.tournament_clocks c
    join public.tournaments t on t.id = c.tournament_id and t.store_id = c.store_id
    where c.store_id = (select id from me) and (p_include_archived or t.archived_at is null)
  )
  select jsonb_build_array(
    (select count(*) from cl),
    (select coalesce(sum(app.pulse_id(cl.id)), 0) from cl),
    (select coalesce(sum(cl.version), 0) from cl),
    (select coalesce(sum(cl.meta_rev), 0) from cl),
    1,
    (select s.assets_rev from public.stores s where s.id = (select id from me))
  )
$$;

-- TV 용 링크의 열쇠를 새로 만든다. 예전 링크는 더 이상 열리지 않는다.
create function public.rotate_display_key(p_clock_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_key text := replace(gen_random_uuid()::text, '-', '');
begin
  update public.tournament_clocks set display_key = v_key, meta_rev = meta_rev + 1
  where id = p_clock_id and store_id = v_store;
  if not found then
    raise exception 'clock not found' using errcode = 'P0002';
  end if;
  return v_key;
end $$;

-- ── 스트럭쳐 저장 ───────────────────────────────────────────────────────
-- 레벨 목록을 통째로 바꾼다. 호출자 권한으로 실행되므로 행 수준 보안이 그대로 적용된다.
-- p: {name, description, is_default, is_template, auto_advance, allow_manual, after_last,
--     levels:[{kind, small_blind, big_blind, ante, duration_sec, note, is_enabled, video_id}]}
create function public.save_structure(p_id uuid, p jsonb) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_id uuid := p_id;
begin
  if jsonb_typeof(p -> 'levels') is distinct from 'array' then
    raise exception 'levels must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p -> 'levels') > 300 then
    raise exception 'too many levels' using errcode = '22023';
  end if;

  if coalesce((p ->> 'is_default')::boolean, false) then
    update public.structures set is_default = false
    where store_id = v_store and is_default and id is distinct from v_id;
  end if;

  if v_id is null then
    insert into public.structures (store_id, name, description, is_default, is_template, auto_advance, allow_manual, after_last)
    values (
      v_store, p ->> 'name', coalesce(p ->> 'description', ''),
      coalesce((p ->> 'is_default')::boolean, false),
      coalesce((p ->> 'is_template')::boolean, false),
      coalesce((p ->> 'auto_advance')::boolean, true),
      coalesce((p ->> 'allow_manual')::boolean, true),
      coalesce(p ->> 'after_last', 'hold')
    ) returning id into v_id;
  else
    update public.structures set
      name = p ->> 'name',
      description = coalesce(p ->> 'description', ''),
      is_default = coalesce((p ->> 'is_default')::boolean, false),
      is_template = coalesce((p ->> 'is_template')::boolean, false),
      auto_advance = coalesce((p ->> 'auto_advance')::boolean, true),
      allow_manual = coalesce((p ->> 'allow_manual')::boolean, true),
      after_last = coalesce(p ->> 'after_last', 'hold')
    where id = v_id and store_id = v_store;
    if not found then
      raise exception 'structure not found' using errcode = 'P0002';
    end if;
    delete from public.structure_levels where structure_id = v_id and store_id = v_store;
  end if;

  insert into public.structure_levels (
    structure_id, store_id, position, kind, small_blind, big_blind, ante, duration_sec, note, is_enabled, video_id
  )
  select v_id, v_store, (e.ord - 1)::int,
         case when e.value ->> 'kind' = 'break' then 'break' else 'level' end,
         case when e.value ->> 'kind' = 'break' then 0 else coalesce((e.value ->> 'small_blind')::bigint, 0) end,
         case when e.value ->> 'kind' = 'break' then 0 else coalesce((e.value ->> 'big_blind')::bigint, 0) end,
         case when e.value ->> 'kind' = 'break' then 0 else coalesce((e.value ->> 'ante')::bigint, 0) end,
         (e.value ->> 'duration_sec')::int,
         coalesce(e.value ->> 'note', ''),
         coalesce((e.value ->> 'is_enabled')::boolean, true),
         case when e.value ->> 'kind' = 'break' then nullif(e.value ->> 'video_id', '')::uuid end
  from jsonb_array_elements(p -> 'levels') with ordinality as e(value, ord);

  return v_id;
end $$;

create function public.duplicate_structure(p_id uuid, p_name text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_store uuid := app.require_store();
  v_id uuid;
begin
  insert into public.structures (store_id, name, description, is_default, is_template, auto_advance, allow_manual, after_last)
  select v_store, p_name, x.description, false, x.is_template, x.auto_advance, x.allow_manual, x.after_last
  from public.structures x where x.id = p_id and x.store_id = v_store
  returning id into v_id;
  if v_id is null then
    raise exception 'structure not found' using errcode = 'P0002';
  end if;
  insert into public.structure_levels (
    structure_id, store_id, position, kind, small_blind, big_blind, ante, duration_sec, note, is_enabled, video_id
  )
  select v_id, v_store, l.position, l.kind, l.small_blind, l.big_blind, l.ante, l.duration_sec, l.note, l.is_enabled, l.video_id
  from public.structure_levels l where l.structure_id = p_id and l.store_id = v_store;
  return v_id;
end $$;

-- ── 내 정보 ─────────────────────────────────────────────────────────────
-- 로그인 직후 화면이 부른다. 비활성 계정·매장이면 active 가 false.
create function public.my_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user', jsonb_build_object(
      'id', u.id, 'login_id', u.login_id, 'role', u.role, 'display_name', u.display_name),
    'active', u.is_active and (u.role = 'super_admin' or coalesce(s.is_active, false)),
    'store', case when s.id is null then null else jsonb_build_object(
      'id', s.id, 'slug', s.slug, 'name', s.name, 'description', s.description, 'address', s.address,
      'logo_path', s.logo_path, 'is_active', s.is_active, 'is_listed', s.is_listed,
      'default_design_id', s.default_design_id, 'storage_quota_mb', s.storage_quota_mb) end
  )
  from public.users u
  left join public.stores s on s.id = u.store_id
  where u.id = (select auth.uid())
$$;

create function public.update_my_profile(p_display_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  update public.users set display_name = left(btrim(coalesce(p_display_name, '')), 40)
  where id = (select auth.uid()) and is_active;
end $$;
