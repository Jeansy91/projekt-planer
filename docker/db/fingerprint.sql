-- One line for everything that scripts/move-database.sh moves. The script runs
-- it in the old and in the new database, as a superuser, and compares the output.
-- Only counts and hashes of the rows, never their content.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
\o /dev/null
-- The same text for the same value in both databases, and every name with its schema
select set_config('search_path', '', false), set_config('timezone', 'UTC', false),
  set_config('datestyle', 'ISO, YMD', false), set_config('intervalstyle', 'postgres', false),
  set_config('extra_float_digits', '1', false), set_config('bytea_output', 'hex', false);
\o

-- Rows: the count and a hash over all of them
select pg_catalog.format(
  'select %L || count(*) || '' '' || coalesce(md5(string_agg(md5(t::text), '''' order by md5(t::text) collate "C")), ''-'') from %s as t',
  'rows ' || c.oid::regclass::text || ' ', c.oid::regclass)
from pg_catalog.pg_class c
where c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace) and c.relkind in ('r', 'p', 'm')
order by c.oid::regclass::text collate "C"
\gexec

select pg_catalog.format('select %L || last_value || '' '' || is_called from %s',
  'sequence ' || c.oid::regclass::text || ' ', c.oid::regclass)
from pg_catalog.pg_class c
where c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace) and c.relkind = 'S'
order by c.oid::regclass::text collate "C"
\gexec

with namespaces as (
  select oid from pg_catalog.pg_namespace where nspname in ('public', 'auth')
),
relations as (
  select c.* from pg_catalog.pg_class c where c.relnamespace in (select oid from namespaces)
),
functions as (
  select p.* from pg_catalog.pg_proc p where p.pronamespace in (select oid from namespaces)
),
-- The grants of roles that only the former image had are not moved
grants as (
  select 'relation ' || r.oid::regclass::text as object, a.grantee, a.privilege_type, a.is_grantable
  from relations r, lateral pg_catalog.aclexplode(coalesce(r.relacl,
    pg_catalog.acldefault(case r.relkind when 'S' then 's' else 'r' end::"char", r.relowner))) a
  where r.relkind in ('r', 'p', 'v', 'm', 'S')
  union all
  select 'column ' || r.oid::regclass::text || '.' || t.attname, a.grantee, a.privilege_type, a.is_grantable
  from relations r join pg_catalog.pg_attribute t on t.attrelid = r.oid, lateral pg_catalog.aclexplode(t.attacl) a
  union all
  select 'function ' || f.oid::regprocedure::text, a.grantee, a.privilege_type, a.is_grantable
  from functions f, lateral pg_catalog.aclexplode(coalesce(f.proacl, pg_catalog.acldefault('f', f.proowner))) a
  union all
  select 'default ' || pg_catalog.pg_get_userbyid(d.defaclrole) || ' ' || d.defaclnamespace::regnamespace::text
    || ' ' || d.defaclobjtype::text, a.grantee, a.privilege_type, a.is_grantable
  from pg_catalog.pg_default_acl d, lateral pg_catalog.aclexplode(d.defaclacl) a
  where d.defaclnamespace in (select oid from namespaces)
    and pg_catalog.pg_get_userbyid(d.defaclrole) in ('postgres', 'supabase_auth_admin')
),
lines (line) as (
  select 'relation ' || r.oid::regclass::text || ' ' || r.relkind::text || ' ' || pg_catalog.pg_get_userbyid(r.relowner)
    || ' rls=' || r.relrowsecurity || ' forced=' || r.relforcerowsecurity
    || case when r.relkind in ('v', 'm') then ' ' || pg_catalog.pg_get_viewdef(r.oid) else '' end
  from relations r where r.relkind in ('r', 'p', 'v', 'm', 'S')
  union all
  select 'column ' || r.oid::regclass::text || '.' || a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod)
    || ' notnull=' || a.attnotnull || ' identity=' || a.attidentity::text || ' generated=' || a.attgenerated::text
    || ' default=' || coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), '-')
  from relations r
  join pg_catalog.pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  where r.relkind in ('r', 'p', 'v', 'm')
  union all
  -- Not-null constraints are in the columns; Postgres 17 does not list them here
  select 'constraint ' || c.conrelid::regclass::text || ' ' || c.conname || ' ' || pg_catalog.pg_get_constraintdef(c.oid)
    || ' validated=' || c.convalidated
  from pg_catalog.pg_constraint c
  where c.connamespace in (select oid from namespaces) and c.contype <> 'n'
  union all
  select 'index ' || pg_catalog.pg_get_indexdef(i.indexrelid) || ' valid=' || i.indisvalid
  from pg_catalog.pg_index i where i.indrelid in (select oid from relations)
  union all
  select 'trigger ' || pg_catalog.pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text
  from pg_catalog.pg_trigger t where t.tgrelid in (select oid from relations) and not t.tgisinternal
  union all
  select 'policy ' || p.schemaname || '.' || p.tablename || ' ' || p.policyname || ' ' || p.permissive || ' '
    || p.roles::text || ' ' || p.cmd || ' using=' || coalesce(p.qual, '-') || ' check=' || coalesce(p.with_check, '-')
  from pg_catalog.pg_policies p where p.schemaname in ('public', 'auth')
  union all
  select 'function ' || f.oid::regprocedure::text || ' ' || pg_catalog.pg_get_userbyid(f.proowner) || ' '
    || pg_catalog.pg_get_functiondef(f.oid)
  from functions f where f.prokind in ('f', 'p')
  union all
  select 'enum ' || t.oid::regtype::text || ' ' || pg_catalog.string_agg(e.enumlabel, ',' order by e.enumsortorder)
  from pg_catalog.pg_type t join pg_catalog.pg_enum e on e.enumtypid = t.oid
  where t.typnamespace in (select oid from namespaces)
  group by t.oid
  union all
  select 'grant ' || g.object || ' ' || case g.grantee when 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(g.grantee) end
    || ' ' || g.privilege_type || ' ' || g.is_grantable
  from grants g
  where g.grantee = 0 or pg_catalog.pg_get_userbyid(g.grantee) not in ('dashboard_user', 'supabase_admin')
)
select x.line from (select pg_catalog.regexp_replace(line, '\s+', ' ', 'g') as line from lines) x order by x.line collate "C";
