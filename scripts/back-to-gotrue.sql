-- The way back to the release before the app had its own login, which GoTrue
-- served. Stop the app first, then run this once against the database, and start
-- the stack of that release (docs/deployment.md, "Going back"):
--
--   docker compose -f docker-compose.self-hosted.yml stop app
--   docker compose -f docker-compose.self-hosted.yml exec -T db \
--     psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/back-to-gotrue.sql
--
-- GoTrue's tables were never changed, apart from accounts deleted in the app. So
-- what happened to accounts since the update is not there: new accounts cannot
-- sign in, and changed passwords, addresses and 2FA are as before. The next
-- update takes the accounts of GoTrue over again.

\set ON_ERROR_STOP on

begin;

-- NOT VALID: accounts created since the update have a profile but none here
alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles add constraint profiles_id_fkey
  foreign key (id) references auth.users on delete cascade not valid;

create or replace function public.check_email_exists(p_email text)
returns boolean
language plpgsql
security definer
as $$
begin
  return exists (select 1 from auth.users where email = p_email);
end;
$$;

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
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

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
        select 1 from auth.sessions se
        where se.id = s.session_id and se.user_id = s.user_id
          and (se.not_after is null or se.not_after > p_now)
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

delete from public._migrations where name = 'own-login-conversion';

commit;
