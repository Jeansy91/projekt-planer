-- Push reminders: isolation, RPC permissions, endpoint validation, claiming and
-- the list of reminded items (rolled back at the end)
\set ON_ERROR_STOP on
begin;

insert into login.users (id, email, email_verified) values
  ('00000000-0000-0000-0000-0000000000b1', 'owner@r.test', true),
  ('00000000-0000-0000-0000-0000000000b2', 'other@r.test', true);

-- One login per user, with the user id as session id
insert into login.sessions (id, user_id, token, expires_at)
select id, id, id::text, '2099-01-01' from login.users where email like '%@r.test';

create function pg_temp.login(p_sub text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'session_id', p_sub)::text, true);
  set local role authenticated;
end $$;

-- true if the statement is rejected or affects no row
create function pg_temp.blocked(q text) returns boolean language plpgsql as $$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  return n = 0;
exception when insufficient_privilege then
  return true;
end $$;

create function pg_temp.save(p_endpoint text, p_zone text default 'UTC', p_lang text default 'de',
  p_p256dh text default repeat('B', 87), p_auth text default repeat('a', 22)) returns void language sql as $$
  select public.save_push_subscription(p_endpoint, p_p256dh, p_auth, p_zone, p_lang)
$$;

create function pg_temp.rejected(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when invalid_parameter_value then
  return true;
end $$;

do $$
declare
  owner_id constant text := '00000000-0000-0000-0000-0000000000b1';
  other_id constant text := '00000000-0000-0000-0000-0000000000b2';
  ep constant text := 'https://fcm.googleapis.com/fcm/send/abc:DEF-1_2';
  bad text;
  good text;
  fn text;
begin
  assert (select length(trigger_secret) = 64 and vapid_keys is null from public.push_config), 'secret generated';

  perform pg_temp.login(owner_id);
  perform pg_temp.save(ep, 'Europe/Berlin');
  assert (select user_id = owner_id::uuid and time_zone = 'Europe/Berlin' from public.push_subscriptions), 'saved for caller';
  assert pg_temp.blocked('select * from public.push_config'), 'config hidden';
  assert pg_temp.blocked('update public.push_config set trigger_secret = ''x'''), 'config not writable';
  assert pg_temp.blocked(format('insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, time_zone, language)
    values (%L, ''https://127.0.0.1/'', ''a'', ''b'', ''UTC'', ''de'')', owner_id)), 'no direct insert';
  assert pg_temp.blocked('update public.push_subscriptions set endpoint = ''https://127.0.0.1/'''), 'no direct update';
  foreach fn in array array[
    'select * from public.claim_push_subscriptions()',
    format('select public.reminder_summary(%L, current_date)', owner_id),
    'select public.reminder_date(''2026-01-01'')',
    'select public.reminder_bar_end(''2026-01-05'', 1)'
  ] loop
    assert pg_temp.blocked(fn), 'authenticated may not run ' || fn;
  end loop;

  foreach bad in array array[
    'https://fcm.googleapis.com.evil.test/x', 'https://evil.test/fcm.googleapis.com',
    'https://fcm.googleapis.com@evil.test', 'https://fcm.googleapis.com@evil.test/x',
    'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:22/', 'https://fcm.googleapis.com:443/x',
    'http://fcm.googleapis.com/x', 'https://evil.test\@fcm.googleapis.com/x', 'https://fcm.googleapis.com\@evil.test/x',
    'https://fcm.googleapis.com/a\b', 'HTTPS://fcm.googleapis.com/x', 'https://FCM.GOOGLEAPIS.COM/x',
    'https://a.fcm.googleapis.com/x', 'https://push.apple.com/x', 'https://evilpush.apple.com/x',
    'https://evil.test?.push.apple.com/x', 'https://evil.test#.push.apple.com/x',
    'https://fcm.googleapis.com/a b', E'https://fcm.googleapis.com/x\n', 'https://fcm.googleapis.com',
    'https://127.0.0.1/x', 'https://fcm.googleapis.com/' || repeat('a', 2048)
  ] loop
    assert pg_temp.rejected(format('select pg_temp.save(%L)', bad)), 'accepted: ' || bad;
  end loop;
  assert pg_temp.rejected('select pg_temp.save(null)'), 'null endpoint';
  assert pg_temp.rejected(format('select pg_temp.save(%L, p_p256dh := %L)', ep, repeat('B', 86))), 'short key';
  assert pg_temp.rejected(format('select pg_temp.save(%L, p_auth := %L)', ep, repeat('=', 22))), 'padding';
  assert pg_temp.rejected(format('select pg_temp.save(%L, p_auth := null)', ep)), 'null auth';
  assert pg_temp.rejected(format('select pg_temp.save(%L, p_lang := ''fr'')', ep)), 'language';
  assert (select count(*) from public.push_subscriptions) = 1, 'nothing else stored';

  foreach good in array array[
    'https://updates.push.services.mozilla.com/wpush/v2/gAAA', 'https://web.push.apple.com/QGx',
    'https://wns2-par02p.notify.windows.com/w/?token=BQY%2f+x%3d'
  ] loop
    perform pg_temp.save(good, 'Not/AZone');
    assert (select time_zone from public.push_subscriptions where endpoint = good) = 'UTC', 'unknown zone becomes UTC';
  end loop;
  reset role;

  -- A token without session_id cannot register
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert pg_temp.blocked(format('select pg_temp.save(%L)', ep)), 'session required';
  reset role;

  update public.push_subscriptions set last_sent_on = '2026-01-01', claimed_at = '2026-01-01Z', failures = 3,
    session_id = gen_random_uuid() where endpoint = ep;
  perform pg_temp.login(owner_id);
  perform pg_temp.save(ep, 'Asia/Tokyo', 'en', repeat('C', 87));
  assert (select time_zone = 'Asia/Tokyo' and language = 'en' and p256dh = repeat('C', 87) and session_id = owner_id::uuid
    and last_sent_on = '2026-01-01' and claimed_at = '2026-01-01Z' and failures = 3
    from public.push_subscriptions where endpoint = ep), 'same user: updated, delivery state kept';
  reset role;

  perform pg_temp.login(other_id);
  assert not exists (select 1 from public.push_subscriptions), 'other user sees nothing';
  assert pg_temp.blocked('delete from public.push_subscriptions'), 'other user deletes nothing';
  perform pg_temp.save(ep);
  assert (select count(*) = 1 and bool_and(user_id = other_id::uuid and session_id = other_id::uuid
    and last_sent_on is null and claimed_at is null and failures = 0)
    from public.push_subscriptions), 'endpoint moves to the caller, delivery state reset';
  assert not pg_temp.blocked('delete from public.push_subscriptions'), 'owner deletes own';
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  assert pg_temp.blocked('select * from public.push_subscriptions'), 'anon sees nothing';
  assert pg_temp.blocked('delete from public.push_subscriptions'), 'anon deletes nothing';
  assert pg_temp.blocked('select * from public.push_config'), 'anon: config hidden';
  assert pg_temp.blocked(format('select pg_temp.save(%L)', ep)), 'anon cannot save';
  assert pg_temp.blocked('select * from public.claim_push_subscriptions()'), 'anon cannot claim';
  assert pg_temp.blocked(format('select public.reminder_summary(%L, current_date)', owner_id)), 'anon cannot read items';
  reset role;
  raise notice 'PASS  push subscriptions isolation and validation';
end $$;

do $$
declare
  owner_id constant text := '00000000-0000-0000-0000-0000000000b1';
  i int;
begin
  delete from public.push_subscriptions;
  for i in 1..20 loop
    insert into public.push_subscriptions (user_id, session_id, endpoint, p256dh, auth, time_zone, language, created_at)
    values (owner_id::uuid, owner_id::uuid, 'https://fcm.googleapis.com/' || i, 'p', 'a', 'UTC', 'de', now() - (30 - i) * interval '1 day');
  end loop;
  perform pg_temp.login(owner_id);
  perform pg_temp.save('https://fcm.googleapis.com/new');
  assert (select count(*) from public.push_subscriptions) = 20, 'at most 20';
  assert not exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/1'), 'oldest removed';
  assert exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/new'), 'new kept';
  reset role;
  raise notice 'PASS  device limit';
end $$;

do $$
declare
  owner_id constant uuid := '00000000-0000-0000-0000-0000000000b1';
  other_id constant uuid := '00000000-0000-0000-0000-0000000000b2';
  got text;
begin
  delete from public.push_subscriptions;
  insert into public.push_subscriptions (user_id, session_id, endpoint, p256dh, auth, time_zone, language)
  select owner_id, owner_id, z, 'p', 'a', z, 'de'
  from unnest(array['UTC', 'Europe/Berlin', 'America/New_York', 'Pacific/Kiritimati']) z;
  set local role service_role;
  -- 07:30 UTC: Berlin 08:30, New York 02:30, Kiritimati 21:30
  select string_agg(endpoint || ' ' || local_date, ',' order by endpoint) into got
  from public.claim_push_subscriptions('2026-03-10 07:30Z');
  assert got = 'Europe/Berlin 2026-03-10', 'first window: ' || coalesce(got, '-');
  assert (select last_sent_on is null and claimed_at = '2026-03-10 07:30Z' from public.push_subscriptions
    where endpoint = 'Europe/Berlin'), 'a claim does not mark as sent';
  assert not exists (select 1 from public.claim_push_subscriptions('2026-03-10 07:40Z')), 'leased';
  select string_agg(endpoint, ',') into got from public.claim_push_subscriptions('2026-03-10 07:45Z');
  assert got = 'Europe/Berlin', 'an unfinished claim is taken again';
  update public.push_subscriptions set last_sent_on = '2026-03-10' where endpoint = 'Europe/Berlin';
  -- 19:30 UTC: Berlin done already, UTC 19:30, New York 15:30, Kiritimati 09:30 the next day
  select string_agg(endpoint || ' ' || local_date, ',' order by endpoint) into got
  from public.claim_push_subscriptions('2026-03-10 19:30Z');
  assert got = 'America/New_York 2026-03-10,Pacific/Kiritimati 2026-03-11,UTC 2026-03-10', 'second window: ' || coalesce(got, '-');
  update public.push_subscriptions set claimed_at = null;
  assert not exists (select 1 from public.claim_push_subscriptions('2026-03-10 20:00Z')
    where endpoint in ('UTC', 'Europe/Berlin')), 'closed at 20:00';

  -- A zone the server does not know counts as UTC
  update public.push_subscriptions set time_zone = 'Gone/Zone', claimed_at = null where endpoint = 'UTC';
  assert exists (select 1 from public.claim_push_subscriptions('2026-03-11 08:00Z') where endpoint = 'UTC'), 'UTC fallback';

  update public.push_subscriptions set claimed_at = null, last_sent_on = null;
  reset role;
  -- Ended, expired or foreign sessions get nothing, the rows stay
  update public.push_subscriptions set session_id = gen_random_uuid() where endpoint = 'UTC';
  update public.push_subscriptions set session_id = other_id where endpoint = 'Europe/Berlin';
  assert not exists (select 1 from public.claim_push_subscriptions('2026-03-11 09:00Z')
    where endpoint in ('UTC', 'Europe/Berlin')), 'no session';
  update public.push_subscriptions set claimed_at = null;
  update login.sessions set expires_at = '2026-03-11 08:00Z' where id = owner_id;
  assert not exists (select 1 from public.claim_push_subscriptions('2026-03-11 09:00Z')), 'expired session';
  update login.sessions set expires_at = '2099-01-01' where id = owner_id;
  delete from login.sessions where id = owner_id;
  assert not exists (select 1 from public.claim_push_subscriptions('2026-03-11 09:00Z')), 'signed out';
  assert (select count(*) from public.push_subscriptions) = 4, 'rows kept';

  insert into login.sessions (id, user_id, token, expires_at) values (owner_id, owner_id, 'again', '2099-01-01');
  delete from public.push_subscriptions;
  insert into public.push_subscriptions (user_id, session_id, endpoint, p256dh, auth, time_zone, language)
  select owner_id, owner_id, 'batch' || n, 'p', 'a', 'UTC', 'de' from generate_series(1, 60) n;
  assert (select count(*) from public.claim_push_subscriptions('2026-03-10 09:00Z')) = 50, 'batch size';
  assert (select count(*) from public.claim_push_subscriptions('2026-03-10 09:00Z')) = 10, 'rest';
  raise notice 'PASS  claim windows, lease and sessions';
end $$;

do $$
declare
  owner_id constant uuid := '00000000-0000-0000-0000-0000000000b1';
  other_id constant uuid := '00000000-0000-0000-0000-0000000000b2';
  own uuid;
  shared uuid;
  foreign_project uuid;
  got text;
  summary jsonb;
begin
  insert into public.projects (title, owner_id) values ('Own', owner_id) returning id into own;
  insert into public.projects (title, owner_id) values ('Shared', other_id) returning id into shared;
  insert into public.projects (title, owner_id) values ('Foreign', other_id) returning id into foreign_project;
  insert into public.project_members (project_id, user_id, role) values (shared, owner_id, 'viewer');

  -- Today is Tuesday 2026-03-10, so 2026-03-11 is the last day that counts
  insert into public.tasks (project_id, title, start_date, duration, due_date, done, todos) values
    (own, 'explicit today', '2026-01-05T00:00:00.000Z', 1, '2026-03-10', false, '[]'),
    (own, 'explicit later', '2026-01-05T00:00:00.000Z', 1, '2026-03-12', false, '[]'),
    (own, 'done flag', '2026-01-05T00:00:00.000Z', 1, '2026-03-10', true, '[]'),
    (own, 'all todos done', '2026-01-05T00:00:00.000Z', 1, '2026-03-10', false, '[{"title":"a","status":"done","dueDate":"2026-03-10"}]'),
    (own, 'todos override done', '2026-01-05T00:00:00.000Z', 1, '2026-03-09', true, '[{"title":"open one","status":"open"}]'),
    -- Monday 2026-03-02 00:00 in UTC+14 and UTC-12; bar ends Sunday 2026-03-08
    (own, 'bar east', '2026-03-01T10:00:00.000Z', 1, null, false, '[]'),
    (own, 'bar west', '2026-03-02T12:00:00.000Z', 1, null, false, '[]'),
    -- No Monday: the UTC date (Thursday 2026-03-05) plus six days
    (own, 'bar no monday', '2026-03-05T12:00:00.000Z', 1, null, false, '[]'),
    (own, 'bar later', '2026-03-09T00:00:00.000Z', 1, null, false, '[]'),
    (own, 'bad start', 'garbage', 1, null, false, '[]'),
    (own, 'bad start 2', '2026-13-45T00:00:00Z', 1, null, false, '[]'),
    (own, 'special start', 'today', 1, null, false, '[]'),
    (own, 'huge duration', '2026-03-02T00:00:00Z', 2147483647, null, false, '[]'),
    (own, 'malformed todos', 'garbage', 1, null, false,
      '[null, 5, "x", [], {}, {"title":5,"dueDate":"2026-03-10"}, {"title":"bad date","dueDate":"2026-13-45"},
        {"title":"bad date 2","dueDate":20260310}, {"title":"word date","dueDate":"today"}, {"title":"no date"},
        {"title":"good todo","status":"in_progress","dueDate":"2026-03-11"}]'),
    (shared, 'shared task', 'garbage', 1, '2026-03-11', false, '[]'),
    (foreign_project, 'foreign task', 'garbage', 1, '2026-03-10', false, '[]');
  insert into public.personal_tasks (user_id, title, due_date, done, todos) values
    (owner_id, 'personal', '2026-02-01', false, '[]'),
    (owner_id, 'personal undated', null, false, '[{"title":"personal todo","status":"open","dueDate":"2026-03-10"}]'),
    (other_id, 'not mine', '2026-03-10', false, '[]');

  set local role service_role;
  summary := public.reminder_summary(owner_id, '2026-03-10');
  assert summary - 'items' = '{"upcoming_count":5,"overdue_count":4,"newly_overdue":true}', 'counts: ' || summary;
  select string_agg(concat_ws('|', i ->> 'project_title', i ->> 'parent_title', i ->> 'title', i ->> 'due_date'), E'\n' order by n)
  into got from jsonb_array_elements(summary -> 'items') with ordinality as x(i, n);
  assert got = concat_ws(E'\n',
    'Own|explicit today|2026-03-10',
    'personal undated|personal todo|2026-03-10',
    'Own|bar no monday|2026-03-11'
  ), E'unexpected first items:\n' || coalesce(got, '-');

  -- All items in display order, seen by removing the ones listed before
  reset role;
  delete from public.tasks where title in ('explicit today', 'bar no monday', 'malformed todos');
  delete from public.personal_tasks where title = 'personal undated';
  summary := public.reminder_summary(owner_id, '2026-03-10');
  select string_agg(concat_ws('|', i ->> 'project_title', i ->> 'title', i ->> 'due_date'), E'\n' order by n)
  into got from jsonb_array_elements(summary -> 'items') with ordinality as x(i, n);
  assert got = concat_ws(E'\n',
    'Shared|shared task|2026-03-11',
    'Own|todos override done|2026-03-09',
    'Own|bar east|2026-03-08'
  ), E'unexpected items:\n' || coalesce(got, '-');
  delete from public.tasks where title in ('shared task', 'todos override done', 'bar east');
  summary := public.reminder_summary(owner_id, '2026-03-10');
  select string_agg(concat_ws('|', i ->> 'project_title', i ->> 'title', i ->> 'due_date'), E'\n' order by n)
  into got from jsonb_array_elements(summary -> 'items') with ordinality as x(i, n);
  assert got = concat_ws(E'\n', 'Own|bar west|2026-03-08', 'personal|2026-02-01'), E'unexpected rest:\n' || coalesce(got, '-');
  assert summary - 'items' = '{"upcoming_count":0,"overdue_count":2,"newly_overdue":false}', 'rest counts: ' || summary;

  update public.personal_tasks set title = repeat('ü', 5000) where title = 'personal';
  assert length(public.reminder_summary(owner_id, '2026-03-10') #>> '{items,1,title}') = 200, 'titles are cut';
  assert public.reminder_summary(gen_random_uuid(), '2026-03-10')
    = '{"items":[],"upcoming_count":0,"overdue_count":0,"newly_overdue":false}', 'empty';
  raise notice 'PASS  reminder items';
end $$;

rollback;
