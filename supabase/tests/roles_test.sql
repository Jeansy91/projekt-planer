-- The roles of docker/db/init.sql: none may do more than it has to
do $$
declare
  r record;
begin
  for r in select * from pg_roles
    where rolname in ('anon', 'authenticated', 'service_role', 'authenticator', 'postgres', 'supabase_auth_admin') loop
    assert not r.rolsuper and not r.rolcreaterole and not r.rolcreatedb and not r.rolreplication,
      r.rolname || ' has more rights than it needs';
    assert r.rolcanlogin = (r.rolname in ('authenticator', 'postgres', 'supabase_auth_admin')), r.rolname || ': login';
    assert r.rolbypassrls = (r.rolname in ('service_role', 'postgres')), r.rolname || ': bypassrls';
  end loop;
  assert (select count(*) from pg_auth_members m join pg_roles x on x.oid = m.member
    where x.rolname in ('anon', 'authenticated', 'service_role', 'supabase_auth_admin')) = 0, 'no memberships';
  assert (select string_agg(x.rolname, ',' order by x.rolname) from pg_auth_members m
    join pg_roles x on x.oid = m.roleid join pg_roles y on y.oid = m.member
    where y.rolname = 'authenticator') = 'anon,authenticated', 'authenticator takes anon and authenticated only';
  assert not pg_has_role('postgres', 'authenticator', 'member'), 'postgres is not authenticator';
  assert not pg_has_role('postgres', 'anon', 'usage'), 'postgres does not inherit';
  assert (select rolpassword is null from pg_authid where rolname = current_user), 'the superuser has no password';
  assert (select rolconfig @> array['statement_timeout=3s'] from pg_roles where rolname = 'anon'), 'timeout of anon';
  assert (select rolconfig @> array['statement_timeout=8s'] from pg_roles where rolname = 'authenticated'), 'timeout of authenticated';
  assert (select rolconfig @> array['statement_timeout=8s', 'lock_timeout=8s'] from pg_roles
    where rolname = 'authenticator'), 'timeouts of authenticator';
  assert not has_schema_privilege('authenticated', 'public', 'create') and not has_schema_privilege('anon', 'public', 'create'),
    'users cannot create objects';
  assert not has_table_privilege('authenticated', 'auth.users', 'select'), 'users cannot read the accounts';
  assert not has_table_privilege('postgres', 'auth.schema_migrations', 'insert')
    or to_regclass('auth.schema_migrations') is null, 'only Auth writes its migrations';
  raise notice 'PASS  roles';
end $$;
