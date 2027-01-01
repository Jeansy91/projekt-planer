-- Daily Web Push reminders (ADR-0008)

-- ---------------------------------------------------------------------------
-- Server configuration: a single row, readable by the service role only
-- ---------------------------------------------------------------------------
create table public.push_config (
  id boolean primary key default true check (id),
  trigger_secret text not null,
  -- Private JWK, written by the Edge Functions on first use
  vapid_keys jsonb
);

-- 256 bit without extensions: a hash over the random bits of three UUIDs
insert into public.push_config (trigger_secret)
values (encode(sha256(convert_to(
  gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'));

alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;
grant select, update on public.push_config to service_role;

-- ---------------------------------------------------------------------------
-- One row per browser that receives reminders
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  time_zone text not null,
  language text not null check (language in ('de', 'en')),
  -- The login that registered the device; no reminders once it has ended
  session_id uuid not null,
  -- Local date of the last delivered or deliberately skipped reminder
  last_sent_on date,
  -- Lease of the run that is working on the device
  claimed_at timestamptz,
  -- Consecutive permanent delivery failures
  failures int not null default 0,
  created_at timestamptz not null default now()
);

create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant select, update, delete on public.push_subscriptions to service_role;

create policy "Users view own push subscriptions"
  on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());

create policy "Users delete own push subscriptions"
  on public.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Registration. The server later POSTs to the endpoint, so only the known push
-- services are accepted (SSRF).
-- ---------------------------------------------------------------------------
create function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_time_zone text, p_language text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := (auth.jwt() ->> 'session_id')::uuid;
  v_time_zone text;
begin
  if v_user_id is null or v_session_id is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  -- Printable ASCII without backslash: URL parsers disagree about everything else
  if p_endpoint is null
     or length(p_endpoint) > 2048
     or p_endpoint !~ '^[!-~]+$'
     or strpos(p_endpoint, chr(92)) > 0
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))/'
  then
    raise exception 'Invalid push endpoint' using errcode = '22023';
  end if;
  if coalesce(p_p256dh !~ '^[A-Za-z0-9_-]{87}$', true) or coalesce(p_auth !~ '^[A-Za-z0-9_-]{22}$', true) then
    raise exception 'Invalid push keys' using errcode = '22023';
  end if;
  if coalesce(p_language not in ('de', 'en'), true) then
    raise exception 'Invalid language' using errcode = '22023';
  end if;

  -- An unknown zone would make every later claim fail
  select name into v_time_zone from pg_catalog.pg_timezone_names where name = p_time_zone;

  insert into public.push_subscriptions as s (user_id, session_id, endpoint, p256dh, auth, time_zone, language)
  values (v_user_id, v_session_id, p_endpoint, p_p256dh, p_auth, coalesce(v_time_zone, 'UTC'), p_language)
  on conflict (endpoint) do update set
    user_id = excluded.user_id,
    session_id = excluded.session_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    time_zone = excluded.time_zone,
    language = excluded.language,
    last_sent_on = case when s.user_id = excluded.user_id then s.last_sent_on end,
    claimed_at = case when s.user_id = excluded.user_id then s.claimed_at end,
    failures = case when s.user_id = excluded.user_id then s.failures else 0 end,
    created_at = case when s.user_id = excluded.user_id then s.created_at else excluded.created_at end;

  -- At most 20 devices per user
  delete from public.push_subscriptions
  where id in (
    select id from public.push_subscriptions
    where user_id = v_user_id and endpoint <> p_endpoint
    order by created_at desc, id
    offset 19
  );
end;
$$;

revoke all on function public.save_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Devices that are due now: once per local day, between 8:00 and 19:59, while
-- the login that registered them still exists. A claim is a lease of 10 minutes:
-- what a run does not finish is claimed again later. At most 50 per call.
-- ---------------------------------------------------------------------------
create function public.claim_push_subscriptions(p_now timestamptz default now())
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

revoke all on function public.claim_push_subscriptions(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_push_subscriptions(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- What to remind of. Same meaning as src/utils/todoUtils.js in the client.
-- Todos and start dates are not validated by the database, so bad values are
-- skipped instead of raising.
-- ---------------------------------------------------------------------------
create function public.reminder_date(p_value text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value ~ '^\d{4}-\d{2}-\d{2}$' then
    return p_value::date;
  end if;
  return null;
exception when data_exception then
  return null;
end;
$$;

-- Last day of a task's bar. start_date is Monday 00:00 in the writer's zone
-- (UTC-12..+14), so it is rounded to that Monday as toLocalMonday does (ADR-0005).
create function public.reminder_bar_end(p_start_date text, p_duration int)
returns date
language plpgsql
immutable
set search_path = ''
set timezone = 'UTC'
as $$
declare
  c_week constant numeric := 7 * 24 * 60 * 60;
  c_first_monday constant numeric := 4 * 24 * 60 * 60;
  v_time numeric;
  v_monday numeric;
begin
  -- The pattern keeps out 'today', 'infinity' and other special input
  if p_start_date is null or p_start_date !~ '^\d{4}-\d{2}-\d{2}' then
    return null;
  end if;
  v_time := extract(epoch from p_start_date::timestamptz);
  v_monday := round((v_time - c_first_monday) / c_week) * c_week + c_first_monday;
  if abs(v_time - v_monday) <= 14 * 60 * 60 then
    v_time := v_monday;
  end if;
  return to_timestamp(v_time)::date + (coalesce(p_duration, 0) * 7 - 1);
exception when data_exception then
  return null;
end;
$$;

-- The result has a fixed size, however many tasks a user has
create function public.reminder_summary(p_user_id uuid, p_today date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with accessible as (
    select p.id, p.title
    from public.projects p
    where p.owner_id = p_user_id
       or exists (select 1 from public.project_members m where m.project_id = p.id and m.user_id = p_user_id)
  ),
  all_tasks as (
    select t.title, a.title as project_title, t.todos, t.done,
           coalesce(t.due_date, public.reminder_bar_end(t.start_date, t.duration)) as due_date
    from public.tasks t
    join accessible a on a.id = t.project_id
    union all
    select pt.title, null, pt.todos, pt.done, pt.due_date
    from public.personal_tasks pt
    where pt.user_id = p_user_id
  ),
  items as (
    select t.title, null::text as parent_title, t.project_title, t.due_date
    from all_tasks t
    where case
      when jsonb_array_length(t.todos) > 0 then exists (
        select 1 from jsonb_array_elements(t.todos) e where e ->> 'status' is distinct from 'done'
      )
      else not coalesce(t.done, false)
    end
    union all
    select e ->> 'title', t.title, t.project_title, public.reminder_date(e ->> 'dueDate')
    from all_tasks t
    cross join lateral jsonb_array_elements(t.todos) e
    where jsonb_typeof(e -> 'title') = 'string'
      and e ->> 'status' is distinct from 'done'
  )
  ,
  relevant as (
    select
      left(i.title, 200) as title,
      left(i.parent_title, 200) as parent_title,
      left(i.project_title, 200) as project_title,
      i.due_date,
      -- Today, then tomorrow, then the most recently overdue
      row_number() over (order by
        case i.due_date when p_today then 0 when p_today + 1 then 1 else 2 end,
        i.due_date desc, i.title, i.parent_title, i.project_title) as position
    from items i
    where i.due_date <= p_today + 1
  )
  select jsonb_build_object(
    'items', coalesce(
      jsonb_agg(to_jsonb(r) - 'position' order by r.position) filter (where r.position <= 3), '[]'::jsonb),
    'upcoming_count', count(*) filter (where r.due_date >= p_today),
    'overdue_count', count(*) filter (where r.due_date < p_today),
    'newly_overdue', coalesce(bool_or(r.due_date = p_today - 1), false)
  )
  from relevant r;
$$;

revoke all on function public.reminder_date(text) from public, anon, authenticated;
revoke all on function public.reminder_bar_end(text, int) from public, anon, authenticated;
revoke all on function public.reminder_summary(uuid, date) from public, anon, authenticated;
grant execute on function public.reminder_summary(uuid, date) to service_role;
