-- Moves what referred to GoTrue's tables to those of the login. GoTrue's tables,
-- and the trigger on auth.users, stay as they are: scripts/back-to-gotrue.sql
-- returns to them.

alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles add constraint profiles_id_fkey
  foreign key (id) references login.users on delete cascade;

create or replace function public.handle_new_login_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(nullif(new.name, ''), split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_login_user_created on login.users;
create trigger on_login_user_created after insert on login.users
  for each row execute function public.handle_new_login_user();

-- Told anyone whether an address has an account
drop function if exists public.check_email_exists(text);

create or replace function public.resolve_pending_invites(p_user_id uuid, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null or p_user_id is distinct from v_uid then
    raise exception 'Not authorized';
  end if;

  -- p_email is ignored; use the verified email of the caller
  select lower(u.email) into v_email
  from login.users u
  where u.id = v_uid and u.email_verified;

  if v_email is null then
    return;
  end if;

  insert into public.project_members (project_id, user_id, role)
  select pi.project_id, v_uid, pi.role
  from public.pending_invites pi
  where lower(pi.email) = v_email
    and not exists (select 1 from public.projects p where p.id = pi.project_id and p.owner_id = v_uid)
  on conflict (project_id, user_id) do nothing;

  delete from public.pending_invites where lower(email) = v_email;
end;
$$;

-- As before, with the sessions of the login. Devices registered under a session
-- of GoTrue get reminders again once the app was opened and signed in there
create or replace function public.claim_push_subscriptions(p_now timestamptz default now())
returns table (id uuid, user_id uuid, endpoint text, p256dh text, auth text, language text, local_date date, failures int)
language sql
security definer
set search_path = ''
as $$
  -- A zone the server no longer knows would make the whole claim fail
  with zones as materialized (
    select name from pg_catalog.pg_timezone_names
  ),
  due as (
    select s.id, local.time::date as today
    from public.push_subscriptions s
    left join zones z on z.name = s.time_zone
    cross join lateral (select p_now at time zone coalesce(z.name, 'UTC') as time) local
    where extract(hour from local.time) between 8 and 19
      and s.last_sent_on is distinct from local.time::date
      and (s.claimed_at is null or s.claimed_at < p_now - interval '10 minutes')
      and exists (
        select 1 from login.sessions se
        where se.id = s.session_id and se.user_id = s.user_id and se.expires_at > p_now
      )
    order by s.claimed_at nulls first
    limit 50
    for update of s skip locked
  )
  update public.push_subscriptions s
  set claimed_at = p_now
  from due
  where s.id = due.id
  returning s.id, s.user_id, s.endpoint, s.p256dh, s.auth, s.language, due.today, s.failures;
$$;
