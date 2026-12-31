-- What Auth (GoTrue) creates, as far as the migrations and tests use it. The
-- roles, the schema auth and the grants come from docker/db/init.sql, which
-- scripts/test-db.sh runs first, as in the self-hosted stack
set role supabase_auth_admin;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb default '{}'::jsonb,
  last_sign_in_at timestamptz,
  created_at timestamptz default now()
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
  status text
);

create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt()->>'sub', '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select nullif(auth.jwt()->>'role', '')::text
$$;

reset role;

-- Earlier releases created this schema, with or without the storage service
create schema storage authorization postgres;
grant usage on schema storage to anon, authenticated, service_role;
