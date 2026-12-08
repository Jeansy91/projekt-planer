-- Security tests for DB-1 .. DB-7 (run as superuser; roles are switched per test)
\set ON_ERROR_STOP on
create schema t;
grant usage on schema t to public;

-- fixed identities
create function t.uid(n text) returns uuid language sql immutable as $$
  select case n
    when 'A' then '00000000-0000-0000-0000-00000000000a'::uuid  -- owner
    when 'B' then '00000000-0000-0000-0000-00000000000b'::uuid  -- editor
    when 'C' then '00000000-0000-0000-0000-00000000000c'::uuid  -- admin
    when 'D' then '00000000-0000-0000-0000-00000000000d'::uuid  -- viewer
    when 'E' then '00000000-0000-0000-0000-00000000000e'::uuid  -- attacker (no membership)
    when 'F' then '00000000-0000-0000-0000-00000000000f'::uuid  -- second admin
    when 'H' then '00000000-0000-0000-0000-000000000011'::uuid  -- invitee, confirmed, email v@x.test
    when 'U' then '00000000-0000-0000-0000-000000000012'::uuid  -- invitee, unconfirmed, email u@x.test
  end
$$;
create function t.email(n text) returns text language sql immutable as $$
  select case n when 'H' then 'v@x.test' when 'U' then 'u@x.test' else lower(n) || '@x.test' end
$$;
create function t.pid() returns uuid language sql immutable as $$
  select '00000000-0000-0000-0000-0000000000aa'::uuid
$$;

create function t.login(n text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', t.uid(n), 'email', t.email(n), 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
create function t.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
end $$;
create function t.su() returns void language plpgsql as $$
begin
  reset role;
end $$;
-- true if statement raises
create function t.fails(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  return true;
end $$;
create function t.cnt(q text) returns bigint language plpgsql as $$
declare r bigint;
begin execute 'select count(*) from (' || q || ') s' into r; return r; end $$;
create function t.check(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ASSERT: %', msg; end if;
end $$;

-- base data
create function t.setup() returns void language plpgsql as $$
declare n text;
begin
  foreach n in array array['A','B','C','D','E','F','H','U'] loop
    insert into auth.users (id, email, email_confirmed_at)
    values (t.uid(n), t.email(n), case when n = 'U' then null else now() end);
  end loop;
  -- invite emails of the future invitees
  update auth.users set email = 'v@x.test' where id = t.uid('H');
  update public.profiles set email = 'v@x.test' where id = t.uid('H');
  update auth.users set email = 'u@x.test' where id = t.uid('U');
  update public.profiles set email = 'u@x.test' where id = t.uid('U');
  insert into public.projects (id, title, owner_id) values (t.pid(), 'P', t.uid('A'));
  insert into public.project_members values
    (t.pid(), t.uid('B'), 'editor'),
    (t.pid(), t.uid('C'), 'admin'),
    (t.pid(), t.uid('D'), 'viewer'),
    (t.pid(), t.uid('F'), 'admin');
  insert into public.pending_invites (project_id, email, role, invited_by)
  values (t.pid(), 'V@x.test', 'editor', t.uid('A')),
         (t.pid(), 'u@x.test', 'editor', t.uid('A'));
end $$;

-- ---------------------------------------------------------------- tests
create function t.test_db1_resolve_foreign_invites() returns void language plpgsql as $$
begin
  perform t.login('E');
  -- attacker passes victim's id / email, or own id with victim email
  perform t.check(t.fails(format('select public.resolve_pending_invites(%L, %L)', t.uid('H'), 'v@x.test')),
    'foreign p_user_id must raise');
  perform t.check(not t.fails(format('select public.resolve_pending_invites(%L, %L)', t.uid('E'), 'v@x.test')),
    'own id with foreign email must be a harmless no-op');
  perform t.su();
  perform t.check(not exists (select 1 from public.project_members where user_id = t.uid('E')),
    'attacker must not become a member');
  perform t.check((select count(*) from public.pending_invites) = 2, 'invites must stay untouched');
  -- anon cannot call it at all
  perform t.anon();
  perform t.check(t.fails(format('select public.resolve_pending_invites(%L, %L)', t.uid('E'), 'v@x.test')),
    'anon must not call resolve');
end $$;

create function t.test_db1_resolve_positive() returns void language plpgsql as $$
begin
  perform t.login('H');
  -- p_email is ignored; the verified email is used (case-insensitive match)
  perform public.resolve_pending_invites(t.uid('H'), 'ignored@x.test');
  perform t.su();
  perform t.check(exists (select 1 from public.project_members
    where project_id = t.pid() and user_id = t.uid('H') and role = 'editor'), 'invitee must join');
  perform t.check(not exists (select 1 from public.pending_invites where lower(email) = 'v@x.test'),
    'resolved invite must be deleted');
  -- unconfirmed email must not resolve
  perform t.login('U');
  perform public.resolve_pending_invites(t.uid('U'), 'u@x.test');
  perform t.su();
  perform t.check(not exists (select 1 from public.project_members where user_id = t.uid('U')),
    'unconfirmed email must not resolve');
end $$;

create function t.test_db2_invites_not_public() returns void language plpgsql as $$
begin
  perform t.anon();
  perform t.check(t.cnt('select * from public.pending_invites') = 0, 'anon must not read invites');
  perform t.login('E');
  perform t.check(t.cnt('select * from public.pending_invites') = 0, 'outsider must not read invites');
  perform t.login('H');
  perform t.check(t.cnt('select * from public.pending_invites') = 1, 'invitee sees exactly own invite');
end $$;

create function t.test_db3_invite_insert_restricted() returns void language plpgsql as $$
declare q text := format('insert into public.pending_invites (project_id,email,role,invited_by) values (%L,%L,%L,%L)',
                         t.pid(), 'x@evil.test', 'admin', t.uid('E'));
begin
  perform t.login('E');
  perform t.check(t.fails(q), 'outsider must not insert invites (invited_by = self)');
  perform t.login('B');
  perform t.check(t.fails(replace(q, t.uid('E')::text, t.uid('B')::text)), 'editor must not insert invites');
  perform t.login('C');
  perform t.check(not t.fails(replace(q, t.uid('E')::text, t.uid('C')::text)), 'admin may insert invites');
  perform t.login('A');
  perform t.check(not t.fails(replace(replace(q, t.uid('E')::text, t.uid('A')::text), 'x@evil', 'y@ok')),
    'owner may insert invites');
  -- positive: owner reads and deletes
  perform t.check(t.cnt('select * from public.pending_invites where project_id = ' || quote_literal(t.pid())) >= 2,
    'owner reads invites');
  delete from public.pending_invites where project_id = t.pid();
  perform t.su();
  perform t.check((select count(*) from public.pending_invites) = 0, 'owner deletes invites');
end $$;

create function t.test_db4_owner_takeover_blocked() returns void language plpgsql as $$
begin
  perform t.login('B');
  perform t.check(t.fails(format('update public.projects set owner_id = %L where id = %L', t.uid('B'), t.pid())),
    'editor must not change owner_id');
  -- positive: editor changes title
  update public.projects set title = 'Neu' where id = t.pid();
  perform t.su();
  perform t.check((select owner_id from public.projects where id = t.pid()) = t.uid('A'), 'owner unchanged');
  perform t.check((select title from public.projects where id = t.pid()) = 'Neu', 'editor can change title');
  -- owner cannot change it directly either
  perform t.login('A');
  perform t.check(t.fails(format('update public.projects set owner_id = %L where id = %L', t.uid('B'), t.pid())),
    'direct owner_id change by client is blocked');
  -- transfer_ownership still works
  perform public.transfer_ownership(t.pid(), t.uid('B'));
  perform t.su();
  perform t.check((select owner_id from public.projects where id = t.pid()) = t.uid('B'), 'ownership transferred');
  perform t.check(exists (select 1 from public.project_members
    where project_id = t.pid() and user_id = t.uid('A') and role = 'admin'), 'old owner is admin');
end $$;

create function t.test_db5_member_insert_restricted() returns void language plpgsql as $$
declare q text := format('insert into public.project_members (project_id,user_id,role) values (%L,%L,%L)',
                         t.pid(), t.uid('E'), 'admin');
begin
  perform t.login('B');
  perform t.check(t.fails(q), 'editor must not insert members');
  perform t.login('E');
  perform t.check(t.fails(q), 'outsider must not insert members');
  perform t.login('C');
  perform t.check(not t.fails(q), 'admin may insert members');
  perform t.su();
  delete from public.project_members where user_id = t.uid('E');
  perform t.login('A');
  perform t.check(not t.fails(q), 'owner may insert members');
end $$;

create function t.test_db6_invite_member() returns void language plpgsql as $$
begin
  -- admin must not demote another admin via invite_member
  perform t.login('C');
  perform t.check(t.fails(format('select public.invite_member(%L, %L, %L)', t.pid(), t.email('F'), 'viewer')),
    'admin must not change another admin');
  perform t.check(t.fails(format('select public.invite_member(%L, %L, %L)', t.pid(), t.email('E'), 'owner')),
    'invalid role rejected');
  perform t.check(not t.fails(format('select public.invite_member(%L, %L, %L)', t.pid(), t.email('D'), 'editor')),
    'admin may change non-admin');
  perform t.su();
  perform t.check((select role from public.project_members where user_id = t.uid('F')) = 'admin', 'F still admin');
  -- owner can
  perform t.login('A');
  perform public.invite_member(t.pid(), t.email('F'), 'viewer');
  -- owner: pending invite for unregistered user
  perform t.check((public.invite_member(t.pid(), 'new@x.test', 'viewer')->>'pending')::boolean, 'pending invite created');
  -- outsider cannot
  perform t.login('E');
  perform t.check(t.fails(format('select public.invite_member(%L, %L, %L)', t.pid(), t.email('D'), 'viewer')),
    'outsider must not invite');
  perform t.su();
  perform t.check((select role from public.project_members where user_id = t.uid('F')) = 'viewer', 'owner changed F');
end $$;

create function t.test_db7_profiles() returns void language plpgsql as $$
begin
  perform t.anon();
  perform t.check(t.cnt('select * from public.profiles') = 0, 'anon must not read profiles');
  perform t.login('E');
  perform t.check(t.cnt('select * from public.profiles') = 1, 'outsider sees only own profile');
  -- co-members and owner visible for members (incl. via join as client does)
  perform t.login('B');
  perform t.check(t.cnt('select * from public.profiles where id in (select user_id from public.project_members)') >= 1, 'join works');
  perform t.check(t.cnt(format('select * from public.profiles where id in (%L,%L,%L,%L)',
    t.uid('A'), t.uid('B'), t.uid('C'), t.uid('D'))) = 4, 'member sees owner and co-members');
  perform t.check(t.cnt(format('select * from public.profiles where id = %L', t.uid('E'))) = 0, 'member does not see outsider');
  -- owner sees members
  perform t.login('A');
  perform t.check(t.cnt(format('select * from public.profiles where id in (%L,%L)', t.uid('B'), t.uid('D'))) = 2, 'owner sees members');
  -- own display_name ok, email change blocked
  perform t.login('B');
  update public.profiles set display_name = 'Bob' where id = t.uid('B');
  perform t.check(t.fails(format('update public.profiles set email = %L where id = %L', 'hijack@x.test', t.uid('B'))),
    'client must not change profile email');
  perform t.su();
  perform t.check((select display_name from public.profiles where id = t.uid('B')) = 'Bob', 'display_name updated');
  perform t.check((select email from public.profiles where id = t.uid('B')) = 'b@x.test', 'email unchanged');
  -- service_role may change email (edge function change-email)
  set local role service_role;
  update public.profiles set email = 'b2@x.test' where id = t.uid('B');
  perform t.su();
  perform t.check((select email from public.profiles where id = t.uid('B')) = 'b2@x.test', 'service_role may change email');
end $$;

-- ---------------------------------------------------------------- runner
do $$
declare
  r record; failed int := 0; total int := 0;
begin
  perform t.setup();
  for r in select proname from pg_proc where pronamespace = 't'::regnamespace and proname like 'test\_%' order by proname loop
    total := total + 1;
    begin
      execute format('select t.%I()', r.proname);
      reset role;
      raise exception using errcode = 'P0777', message = 'rollback';
    exception
      when sqlstate 'P0777' then
        raise notice 'PASS  %', r.proname;
      when others then
        failed := failed + 1;
        raise notice 'FAIL  %  -- %', r.proname, sqlerrm;
    end;
    reset role;
  end loop;
  raise notice '% tests, % failed', total, failed;
  if failed > 0 then raise exception '% test(s) failed', failed; end if;
end $$;
