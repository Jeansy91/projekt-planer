-- What the database needs before the app starts: its roles and what the
-- migrations expect in the schema auth. The app applies database/migrations/.
-- Runs once, on an empty data directory, as the superuser
-- db_admin (see docker-compose.self-hosted.yml). scripts/test-db.sh uses the
-- same file, so it has to work in a cluster that already has the roles.

\set ON_ERROR_STOP on

-- First: the image gave the superuser the password of .env. Without one it
-- cannot log in over the network, only from inside the database container
alter role current_user password null;

\getenv pgpass POSTGRES_PASSWORD

-- The roles. anon, authenticated and service_role are what a request of the app
-- runs as, by the role of its token; nobody can log in as one of them
select 'create role anon nologin' where to_regrole('anon') is null \gexec
select 'create role authenticated nologin' where to_regrole('authenticated') is null \gexec
select 'create role service_role nologin bypassrls' where to_regrole('service_role') is null \gexec
-- The app's login for requests: no rights of its own
select 'create role authenticator login noinherit' where to_regrole('authenticator') is null \gexec
-- Migrations, account functions, reminders and backups. Not a superuser.
-- bypassrls, because the account functions and reminders work across users
select 'create role postgres login bypassrls' where to_regrole('postgres') is null \gexec

-- Not service_role: the app never takes it for a request
grant anon, authenticated to authenticator;
-- For `set role` in psql, for example to check what a role may see
grant anon, authenticated, service_role to postgres with inherit false, set true;

-- The limits apply at login: those of anon and authenticated are set again by
-- the app for each request (server/api/database.js)
alter role anon set statement_timeout = '3s';
alter role authenticated set statement_timeout = '8s';
alter role authenticator set statement_timeout = '8s';
alter role authenticator set lock_timeout = '8s';

select format('alter role %I password %L', role, :'pgpass')
from unnest(array['postgres', 'authenticator']) as role \gexec

select format('alter database %I owner to postgres', current_database()) \gexec

create schema auth;
grant usage on schema auth to anon, authenticated, service_role, postgres;
-- Releases before this one had GoTrue, which kept the accounts here. The
-- migrations of that time refer to these tables, and the accounts are taken over
-- from them once (server/auth/convert.js). Here they stay empty
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb default '{}'::jsonb,
  banned_until timestamptz,
  deleted_at timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  not_after timestamptz
);
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete cascade,
  factor_type text,
  status text,
  secret text,
  last_challenged_at timestamptz,
  updated_at timestamptz default now()
);
grant all on all tables in schema auth to postgres;

-- What the row level security policies read of a request, as GoTrue defined it
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), ''))::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text
$$;

grant usage on schema public to anon, authenticated, service_role, postgres;
-- The migrations rely on these: row level security decides which rows
alter default privileges for role postgres in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to postgres, anon, authenticated, service_role;

-- The first migration adds tables to it; nothing reads it any more
-- Without the warning that nothing can subscribe to it
set client_min_messages = error;
create publication supabase_realtime;
alter publication supabase_realtime owner to postgres;
reset client_min_messages;

-- The last step. The guard of the db service (guard.sh) starts no database
-- without this file: a first start that broke off left it half set up
select format('copy (select 1) to %L', current_setting('data_directory') || '/initialised') \gexec
