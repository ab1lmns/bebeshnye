begin;

create or replace function public.race_host_room(p_create boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare candidate text; host_user uuid := auth.uid();
begin
  if not exists (select 1 from race_private.hosts where user_id = host_user) then
    if not exists (
      select 1 from auth.users
      where id = host_user and is_anonymous is false
        and email is not null and email_confirmed_at is not null
    ) then
      raise exception 'verified_host_email_required';
    end if;
    if p_create is not true then return null; end if;

    insert into race_private.hosts(user_id) values(host_user) on conflict do nothing;
  end if;

  -- Serialize concurrent attempts to create the first room for this account.
  if p_create is true then
    perform 1 from race_private.hosts where user_id = host_user for update;
  end if;
  select code into candidate from race_private.rooms where host_id = host_user;
  if candidate is not null or p_create is not true then return candidate; end if;

  loop
    candidate := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    insert into public.race_display(code) values(candidate) on conflict do nothing;
    exit when found;
  end loop;
  insert into race_private.rooms(code, host_id) values(candidate, host_user);
  return candidate;
end;
$$;

revoke execute on function public.race_host_room(boolean) from public, anon, authenticated;
grant execute on function public.race_host_room(boolean) to authenticated;

commit;
