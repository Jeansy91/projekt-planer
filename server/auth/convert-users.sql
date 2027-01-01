-- Copies the accounts of GoTrue into the schema login, ids unchanged. Every
-- value has a fallback, so that no single account can make this fail. Runs again
-- after scripts/back-to-gotrue.sql: then GoTrue's tables are the newer ones.

-- Accounts deleted while GoTrue was in use again
delete from login.users u
where not exists (select 1 from auth.users a where a.id = u.id)
  and not exists (select 1 from public.profiles p where p.id = u.id);

-- Addresses are set anew below; none must be in the way
update login.users set email = id::text || '@invalid' where id in (select id from auth.users);
update login.users set email = id::text || '@invalid'
where email in (select lower(email) from auth.users where deleted_at is null and email <> '');

insert into login.users (id, name, email, email_verified, banned_until, created_at, updated_at)
select id,
  coalesce(nullif(raw_user_meta_data->>'display_name', ''), split_part(coalesce(email, ''), '@', 1)),
  -- A soft-deleted account, one without an address, and of two that differ in
  -- upper case only the one used less recently get an address nobody has
  case when usable and rank = 1 then lower(email) else id::text || '@invalid' end,
  email_confirmed_at is not null,
  case when deleted_at is not null then 'infinity'::timestamptz else banned_until end,
  coalesce(created_at, now()),
  coalesce(updated_at, now())
from (
  select a.*, a.deleted_at is null and coalesce(a.email, '') <> '' as usable,
    row_number() over (
      partition by case when a.deleted_at is null and coalesce(a.email, '') <> '' then lower(a.email) else a.id::text end
      order by a.last_sign_in_at desc nulls last, a.created_at, a.id) as rank
  from auth.users a
) as ranked
on conflict (id) do update set
  name = excluded.name, email = excluded.email, email_verified = excluded.email_verified,
  banned_until = excluded.banned_until, updated_at = excluded.updated_at, two_factor_enabled = false;

delete from login.accounts where user_id in (select id from auth.users);
delete from login.two_factors where user_id in (select id from auth.users);
delete from login.sessions;

-- Invited users without a password get one with "forgot password"
insert into login.accounts (user_id, account_id, provider_id, password)
select id, id::text, 'credential', encrypted_password from auth.users
where deleted_at is null and coalesce(encrypted_password, '') <> '';
