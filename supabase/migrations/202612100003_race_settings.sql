begin;

alter table public.race_display
  add column race_seconds integer not null default 12 check (race_seconds between 5 and 60),
  add column countdown_seconds integer not null default 3 check (countdown_seconds between 3 and 10);

-- Every caller holds the room lock. The cursor prevents counting any time twice.
create or replace function race_private.advance(p_code text, p_now timestamptz) returns void
language plpgsql set search_path = '' as $$
declare
  d public.race_display%rowtype;
  b race_private.seats%rowtype;
  r race_private.seats%rowtype;
  from_at timestamptz;
  to_at timestamptz;
  b_finish timestamptz;
  r_finish timestamptz;
  stop_at timestamptz;
  b_progress double precision;
  r_progress double precision;
  result text;
  pace double precision;
begin
  select * into d from public.race_display where code = p_code;
  if d.phase not in ('countdown', 'racing') or p_now < d.starts_at then return; end if;
  select coalesce(advanced_at, d.starts_at) into from_at from race_private.rooms where code = p_code;
  to_at := greatest(from_at, least(p_now, d.ends_at));
  -- Keep the full-volume finish at the same fraction of the selected time limit.
  pace := 12.0 / d.race_seconds;
  select * into b from race_private.seats where code = p_code and color = 'blue';
  select * into r from race_private.seats where code = p_code and color = 'red';

  if d.blue_progress + race_private.distance(b.level * pace, b.input_at, from_at, to_at) >= 1 then
    b_finish := race_private.crossing(d.blue_progress, b.level * pace, b.input_at, from_at, to_at);
  end if;
  if d.red_progress + race_private.distance(r.level * pace, r.input_at, from_at, to_at) >= 1 then
    r_finish := race_private.crossing(d.red_progress, r.level * pace, r.input_at, from_at, to_at);
  end if;
  stop_at := least(b_finish, r_finish, to_at);
  b_progress := least(1, d.blue_progress + race_private.distance(b.level * pace, b.input_at, from_at, stop_at));
  r_progress := least(1, d.red_progress + race_private.distance(r.level * pace, r.input_at, from_at, stop_at));

  if b_finish is not null or r_finish is not null then
    if b_finish = r_finish then result := 'tie';
    elsif r_finish is null or b_finish < r_finish then result := 'blue';
    else result := 'red'; end if;
  elsif p_now >= d.ends_at then
    result := case when abs(b_progress - r_progress) < 1e-9 then 'tie'
                   when b_progress > r_progress then 'blue' else 'red' end;
  end if;

  update race_private.rooms set advanced_at = stop_at where code = p_code and advanced_at is distinct from stop_at;
  update public.race_display
  set blue_progress = b_progress, red_progress = r_progress,
      phase = case when result is null then 'racing' else 'finished' end,
      winner = result, finished_at = case when result is not null then stop_at end,
      revision = revision + 1
  where code = p_code and (d.phase <> 'racing' or result is not null
    or d.blue_progress <> b_progress or d.red_progress <> r_progress);
end;
$$;

create or replace function public.race_host_action(p_code text, p_round uuid, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.race_display%rowtype; now_at timestamptz; released text;
begin
  perform race_private.lock_room(p_code);
  if not exists (select 1 from race_private.rooms where code = p_code and host_id = auth.uid()) then
    raise exception 'host_required';
  end if;
  select * into d from public.race_display where code = p_code;
  if d.round_id <> p_round then raise exception 'round_changed'; end if;
  now_at := clock_timestamp();
  if p_action = 'start' then
    if d.phase <> 'lobby' or (select count(*) from race_private.seats
      where code = p_code and ready and seen_at >= now_at - interval '5 sec') <> 2
      then raise exception 'players_not_ready'; end if;
    update public.race_display set phase = 'countdown', starts_at = now_at + make_interval(secs => d.countdown_seconds),
      ends_at = now_at + make_interval(secs => d.countdown_seconds + d.race_seconds), revision = revision + 1 where code = p_code;
  elsif p_action in ('repeat', 'new_pair') then
    if (p_action = 'repeat' and d.phase <> 'finished') or d.phase in ('countdown', 'racing')
      then raise exception 'action_unavailable'; end if;
    if p_action = 'new_pair' then delete from race_private.seats where code = p_code; end if;
    update race_private.seats set level = 0, input_at = null, ready = false, seen_at = null where code = p_code;
    update race_private.rooms set advanced_at = null where code = p_code;
    update public.race_display set round_id = gen_random_uuid(), phase = 'lobby',
      starts_at = null, ends_at = null, finished_at = null, winner = null,
      blue_name = case when p_action = 'repeat' then blue_name end,
      red_name = case when p_action = 'repeat' then red_name end,
      blue_progress = 0, red_progress = 0, revision = revision + 1 where code = p_code;
  elsif p_action in ('release_blue', 'release_red') then
    if d.phase <> 'lobby' then raise exception 'action_unavailable'; end if;
    released := substr(p_action, 9);
    delete from race_private.seats where code = p_code and color = released;
    update public.race_display set
      blue_name = case when released <> 'blue' then blue_name end,
      red_name = case when released <> 'red' then red_name end,
      revision = revision + 1 where code = p_code;
  else raise exception 'invalid_action';
  end if;
end;
$$;

create function public.race_configure(p_code text, p_round uuid, p_race_seconds integer, p_countdown_seconds integer)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.race_display%rowtype;
begin
  perform race_private.lock_room(p_code);
  if not exists (select 1 from race_private.rooms where code = p_code and host_id = auth.uid()) then
    raise exception 'host_required';
  end if;
  select * into d from public.race_display where code = p_code;
  if d.round_id <> p_round then raise exception 'round_changed'; end if;
  if d.phase <> 'lobby' then raise exception 'lobby_settings_only'; end if;
  if p_race_seconds is null or p_race_seconds not between 5 and 60
    or p_countdown_seconds is null or p_countdown_seconds not between 3 and 10 then
    raise exception 'invalid_race_settings';
  end if;
  update public.race_display
  set race_seconds = p_race_seconds, countdown_seconds = p_countdown_seconds, revision = revision + 1
  where code = p_code and (race_seconds, countdown_seconds) is distinct from (p_race_seconds, p_countdown_seconds);
end;
$$;

revoke execute on function public.race_configure(text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.race_configure(text, uuid, integer, integer) to authenticated;

commit;
