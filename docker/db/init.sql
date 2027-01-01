-- What the database needs before Auth and the app start: their roles and the
-- schema of Auth. Auth creates its tables itself, the app applies
-- supabase/migrations/. Runs once, on an empty data directory, as the superuser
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
-- Auth owns its schema
select 'create role supabase_auth_admin login noinherit' where to_regrole('supabase_auth_admin') is null \gexec
-- Migrations, account functions, reminders and backups. Not a superuser.
-- bypassrls, because the tables of Auth have row level security without policies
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
alter role supabase_auth_admin set search_path = 'auth';
alter role supabase_auth_admin set idle_in_transaction_session_timeout = 60000;
alter role supabase_auth_admin set log_statement = 'none';

select format('alter role %I password %L', role, :'pgpass')
from unnest(array['postgres', 'authenticator', 'supabase_auth_admin']) as role \gexec

select format('alter database %I owner to postgres', current_database()) \gexec

create schema auth;
grant usage on schema auth to anon, authenticated, service_role, postgres;
grant usage, create on schema auth to supabase_auth_admin;
-- Auth keeps its applied migrations here and creates the table only if it is
-- missing. Created first, so that nobody else can change it
create table auth.schema_migrations (version varchar(14) not null);
create unique index schema_migrations_version_idx on auth.schema_migrations (version);
alter table auth.schema_migrations owner to supabase_auth_admin;
grant select on auth.schema_migrations to postgres;
-- The migrations reference auth.users and create a trigger on it
alter default privileges for role supabase_auth_admin in schema auth grant all on tables to postgres;
alter default privileges for role supabase_auth_admin in schema auth grant all on sequences to postgres;
alter default privileges for role supabase_auth_admin in schema auth grant all on functions to postgres;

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
