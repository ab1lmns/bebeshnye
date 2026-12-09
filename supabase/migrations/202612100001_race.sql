begin;
create schema if not exists race_private;
revoke all on schema race_private from public;

create table race_private.hosts (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.race_display (
  code text primary key,
  round_id uuid not null default gen_random_uuid(),
  phase text not null default 'lobby' check (phase in ('lobby', 'countdown', 'racing', 'finished')),
  starts_at timestamptz,
  ends_at timestamptz,
  finished_at timestamptz,
  winner text check (winner in ('blue', 'red', 'tie')),
  blue_name text,
  red_name text,
  blue_progress double precision not null default 0,
  red_progress double precision not null default 0,
  revision bigint not null default 0
);

create table race_private.rooms (
  code text primary key references public.race_display on delete cascade,
  host_id uuid not null unique references race_private.hosts(user_id) on delete cascade,
  advanced_at timestamptz
);

create table race_private.seats (
  code text references race_private.rooms on delete cascade,
  color text check (color in ('blue', 'red')),
  user_id uuid not null references auth.users(id) on delete cascade,
  level double precision not null default 0,
  ready boolean not null default false,
  seen_at timestamptz,
  input_at timestamptz,
  primary key (code, color),
  unique (code, user_id)
);

alter table public.race_display enable row level security;
alter table race_private.hosts enable row level security;
alter table race_private.rooms enable row level security;
alter table race_private.seats enable row level security;
revoke all on public.race_display from anon, authenticated;
grant select on public.race_display to anon, authenticated;
create policy projector_read on public.race_display for select to anon, authenticated using (true);
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.race_display;
  end if;
end $$;

create function race_private.lock_room(p_code text) returns void
language plpgsql set search_path = '' as $$
begin
  perform 1 from race_private.rooms where code = p_code for update;
  if not found then raise exception 'room_not_found'; end if;
end;
$$;

-- Integrate a held sample, followed by a linear fade to zero over 300 ms.
create function race_private.distance(p_level double precision, p_sample timestamptz, p_from timestamptz, p_to timestamptz)
returns double precision language sql immutable set search_path = '' as $$
  select case when p_sample is null or p_to <= p_from then 0 else
    p_level * 0.125 * (
      greatest(0, extract(epoch from least(p_to, p_sample + interval '350 ms') - greatest(p_from, p_sample)))
      + (a - b) * (1 - (a + b) / 0.6)
    ) end
  from (
    select greatest(0, least(0.3, extract(epoch from p_to - p_sample) - 0.35)) a,
           greatest(0, least(0.3, extract(epoch from p_from - p_sample) - 0.35)) b
  ) offsets;
$$;

create function race_private.crossing(p_progress double precision, p_level double precision,
  p_sample timestamptz, p_from timestamptz, p_to timestamptz)
returns timestamptz language plpgsql immutable set search_path = '' as $$
declare lo timestamptz := p_from; hi timestamptz := p_to; mid timestamptz;
begin
  for i in 1..24 loop
    mid := lo + (hi - lo) / 2;
    if p_progress + race_private.distance(p_level, p_sample, p_from, mid) >= 1 then hi := mid;
    else lo := mid; end if;
  end loop;
  return hi;
end;
$$;

-- Every caller holds the room lock. The cursor prevents counting any time twice.
create function race_private.advance(p_code text, p_now timestamptz) returns void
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
begin
  select * into d from public.race_display where code = p_code;
  if d.phase not in ('countdown', 'racing') or p_now < d.starts_at then return; end if;
  select coalesce(advanced_at, d.starts_at) into from_at from race_private.rooms where code = p_code;
  to_at := greatest(from_at, least(p_now, d.ends_at));
  select * into b from race_private.seats where code = p_code and color = 'blue';
  select * into r from race_private.seats where code = p_code and color = 'red';

  if d.blue_progress + race_private.distance(b.level, b.input_at, from_at, to_at) >= 1 then
    b_finish := race_private.crossing(d.blue_progress, b.level, b.input_at, from_at, to_at);
  end if;
  if d.red_progress + race_private.distance(r.level, r.input_at, from_at, to_at) >= 1 then
    r_finish := race_private.crossing(d.red_progress, r.level, r.input_at, from_at, to_at);
  end if;
  stop_at := least(b_finish, r_finish, to_at);
  b_progress := least(1, d.blue_progress + race_private.distance(b.level, b.input_at, from_at, stop_at));
  r_progress := least(1, d.red_progress + race_private.distance(r.level, r.input_at, from_at, stop_at));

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

create function public.race_state(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.race_display%rowtype; my_color text;
begin
  select * into d from public.race_display where code = p_code;
  if not found then raise exception 'room_not_found'; end if;
  if d.phase in ('countdown', 'racing') and d.starts_at <= clock_timestamp() then
    perform race_private.lock_room(p_code);
    perform race_private.advance(p_code, clock_timestamp());
    select * into d from public.race_display where code = p_code;
  end if;
  select color into my_color from race_private.seats where code = p_code and user_id = auth.uid();
  return jsonb_build_object('room', to_jsonb(d), 'seat', my_color, 'server_now', clock_timestamp(),
    'presence', case when exists (select 1 from race_private.rooms where code = p_code and host_id = auth.uid())
      then (select coalesce(jsonb_object_agg(color, jsonb_build_object('ready', ready, 'seen', seen_at)), '{}'::jsonb)
            from race_private.seats where code = p_code)
      end);
end;
$$;

create function public.race_host_room(p_create boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare candidate text; host_user uuid := auth.uid();
begin
  perform 1 from race_private.hosts where user_id = host_user for update;
  if not found then raise exception 'host_required'; end if;
  select code into candidate from race_private.rooms where host_id = host_user;
  if candidate is not null or not p_create then return candidate; end if;
  loop
    candidate := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    insert into public.race_display(code) values(candidate) on conflict do nothing;
    exit when found;
  end loop;
  insert into race_private.rooms(code, host_id) values(candidate, host_user);
  return candidate;
end;
$$;

create function public.race_join(p_code text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare player uuid := auth.uid(); d public.race_display%rowtype; assigned text;
begin
  if player is null then raise exception 'auth_required'; end if;
  p_name := btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
  if char_length(p_name) not between 1 and 24 then raise exception 'invalid_name'; end if;
  perform race_private.lock_room(p_code);
  select color into assigned from race_private.seats where code = p_code and user_id = player;
  if found then return assigned; end if;
  select * into d from public.race_display where code = p_code;
  if d.blue_name is not null and d.red_name is not null then raise exception 'room_full'; end if;
  if d.phase <> 'lobby' then raise exception 'lobby_required'; end if;
  assigned := case when d.blue_name is null then 'blue' else 'red' end;
  insert into race_private.seats(code, color, user_id, seen_at) values(p_code, assigned, player, clock_timestamp());
  update public.race_display set
    blue_name = case when assigned = 'blue' then p_name else blue_name end,
    red_name = case when assigned = 'red' then p_name else red_name end,
    revision = revision + 1 where code = p_code;
  return assigned;
end;
$$;

create function public.race_presence(p_code text, p_round uuid, p_ready boolean default null) returns void
language plpgsql security definer set search_path = '' as $$
declare assigned text;
begin
  perform race_private.lock_room(p_code);
  select color into assigned from race_private.seats where code = p_code and user_id = auth.uid();
  if not found then raise exception 'seat_required'; end if;
  update race_private.seats s set seen_at = clock_timestamp(),
    ready = case when d.phase = 'lobby' then coalesce(p_ready, s.ready) else s.ready end
  from public.race_display d where s.code = p_code and s.color = assigned and d.code = p_code
    and d.round_id = p_round and d.phase in ('lobby', 'countdown');
end;
$$;

create function public.race_submit(p_code text, p_round uuid, p_level double precision) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.race_display%rowtype;
  s race_private.seats%rowtype;
  now_at timestamptz;
begin
  if p_level is null or not (p_level between 0 and 1) then raise exception 'invalid_level'; end if;
  perform race_private.lock_room(p_code);
  select * into s from race_private.seats where code = p_code and user_id = auth.uid();
  if not found then raise exception 'seat_required'; end if;
  select * into d from public.race_display where code = p_code;
  now_at := clock_timestamp();
  if d.round_id <> p_round or d.phase not in ('countdown', 'racing') or now_at < d.starts_at then return; end if;
  if now_at < s.input_at + interval '150 ms' then return; end if;
  perform race_private.advance(p_code, now_at);
  if exists (select 1 from public.race_display where code = p_code and phase = 'racing') then
    update race_private.seats set level = p_level, input_at = now_at, seen_at = now_at
    where code = p_code and color = s.color;
  end if;
end;
$$;

create function public.race_host_action(p_code text, p_round uuid, p_action text) returns void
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
    update public.race_display set phase = 'countdown', starts_at = now_at + interval '3 sec',
      ends_at = now_at + interval '15 sec', revision = revision + 1 where code = p_code;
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

create function public.race_leave(p_code text, p_round uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare assigned text;
begin
  perform race_private.lock_room(p_code);
  if not exists (select 1 from public.race_display where code = p_code and round_id = p_round and phase = 'lobby')
    then raise exception 'action_unavailable'; end if;
  delete from race_private.seats where code = p_code and user_id = auth.uid() returning color into assigned;
  if not found then return; end if;
  update public.race_display set
    blue_name = case when assigned <> 'blue' then blue_name end,
    red_name = case when assigned <> 'red' then red_name end,
    revision = revision + 1 where code = p_code;
end;
$$;

create function race_private.tick() returns void
language plpgsql set search_path = '' as $$
declare active_code text;
begin
  for active_code in
    select r.code from race_private.rooms r join public.race_display d using (code)
    where d.phase in ('countdown', 'racing') and d.starts_at <= clock_timestamp()
    order by r.code for update of r skip locked
  loop
    perform race_private.advance(active_code, clock_timestamp());
  end loop;
end;
$$;

revoke execute on all functions in schema race_private from public;
revoke execute on function public.race_state(text), public.race_host_room(boolean), public.race_join(text, text),
  public.race_presence(text, uuid, boolean), public.race_submit(text, uuid, double precision),
  public.race_host_action(text, uuid, text), public.race_leave(text, uuid) from public, anon, authenticated;
grant execute on function public.race_state(text) to anon, authenticated;
grant execute on function public.race_host_room(boolean), public.race_join(text, text),
  public.race_presence(text, uuid, boolean), public.race_submit(text, uuid, double precision),
  public.race_host_action(text, uuid, text), public.race_leave(text, uuid) to authenticated;
commit;
