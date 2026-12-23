-- personal_tasks is visible and writable for its owner only (rolled back at the end)
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@p.test', now()),
  ('00000000-0000-0000-0000-0000000000a2', 'other@p.test', now());

create function pg_temp.login(p_sub text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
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

do $$
declare
  owner_id constant text := '00000000-0000-0000-0000-0000000000a1';
  other_id constant text := '00000000-0000-0000-0000-0000000000a2';
  attempt constant text := 'insert into public.personal_tasks (user_id, title) values (''00000000-0000-0000-0000-0000000000a1'', ''x'')';
begin
  perform pg_temp.login(owner_id);
  insert into public.personal_tasks (title) values ('mine');
  assert (select user_id from public.personal_tasks) = owner_id::uuid, 'user_id defaults to the caller';
  assert not pg_temp.blocked('update public.personal_tasks set done = true'), 'owner updates own task';
  assert pg_temp.blocked(format('update public.personal_tasks set user_id = %L', other_id)), 'owner cannot hand a task to someone else';
  reset role;

  perform pg_temp.login(other_id);
  assert not exists (select 1 from public.personal_tasks), 'other user sees nothing';
  assert pg_temp.blocked(attempt), 'other user cannot insert for the owner';
  assert pg_temp.blocked('update public.personal_tasks set title = ''stolen'''), 'other user updates nothing';
  assert pg_temp.blocked('delete from public.personal_tasks'), 'other user deletes nothing';
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  assert not exists (select 1 from public.personal_tasks), 'anon sees nothing';
  assert pg_temp.blocked(attempt), 'anon cannot insert';
  assert pg_temp.blocked('update public.personal_tasks set title = ''anon'''), 'anon updates nothing';
  assert pg_temp.blocked('delete from public.personal_tasks'), 'anon deletes nothing';
  reset role;

  assert (select title from public.personal_tasks) = 'mine', 'task is unchanged';
  raise notice 'PASS  personal_tasks isolation';
end $$;

rollback;
