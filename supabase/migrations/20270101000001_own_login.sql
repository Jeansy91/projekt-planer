-- Tables of the login of the app server (server/auth/), which replaces GoTrue.
-- Only postgres, as which the server keeps them, reaches the schema: the roles
-- of a request have no right to it. The accounts of GoTrue are taken over by the
-- server at its start (server/auth/convert.js), which also moves the references
-- of the other tables.

create schema login;

create table login.users (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  email text not null unique,
  email_verified boolean not null default false,
  image text,
  two_factor_enabled boolean not null default false,
  -- Taken over from GoTrue: no new session until then
  banned_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table login.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references login.users on delete cascade,
  account_id text not null,
  provider_id text not null,
  password text,
  -- Columns the library asks for; only logins with a password exist
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index accounts_user_id_idx on login.accounts (user_id);

create table login.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references login.users on delete cascade,
  token text not null unique,
  expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sessions_user_id_idx on login.sessions (user_id);

-- Sign-ins that wait for the 2FA code
create table login.verifications (
  id uuid primary key default gen_random_uuid(),
  identifier text not null unique,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table login.two_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references login.users on delete cascade,
  -- Encrypted with AUTH_SECRET
  secret text not null,
  backup_codes text not null,
  verified boolean not null default false,
  failed_verification_count int not null default 0,
  locked_until timestamptz
);

-- The links of reset and confirmation mails, as hashes
create table login.mail_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('confirm', 'reset')),
  user_id uuid not null references login.users on delete cascade,
  expires_at timestamptz not null
);
create index mail_tokens_user_id_idx on login.mail_tokens (user_id);

-- 2FA codes that have been accepted, so that they are not accepted twice
create table login.used_codes (
  user_id uuid not null references login.users on delete cascade,
  code text not null,
  used_at timestamptz not null default now(),
  primary key (user_id, code)
);

-- Counters of the rate limits
create table login.limits (
  key text primary key,
  count int not null,
  reset_at timestamptz not null
);
