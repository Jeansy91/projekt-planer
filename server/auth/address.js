// A new address for an account, as the account function and admin.js set it.
// One statement, so that the account and the profile stay in step; open mail
// links of the old address end with it. Sessions are ended by the caller.
export const CHANGE_ADDRESS_SQL = `
  with account as (
    update login.users set email = $1, updated_at = now() where id = $2 returning id
  ), links as (
    delete from login.mail_tokens where user_id in (select id from account)
  )
  update public.profiles set email = $1 where id in (select id from account)`;

// The same for the link of a new address ($1 its hash). The link is used up by
// the statement that changes the address: if another account has it by now,
// neither happens.
export const CHANGE_BY_LINK_SQL = `
  with link as (
    delete from login.mail_tokens where token_hash = $1 and kind = 'change' and expires_at > now()
    returning user_id, email
  ), account as (
    update login.users u set email = link.email, email_verified = true, updated_at = now() from link
    where u.id = link.user_id returning u.id, u.email
  ), links as (
    delete from login.mail_tokens where user_id in (select user_id from link) and token_hash <> $1
  ), profile as (
    update public.profiles p set email = account.email from account where p.id = account.id
  )
  select id from account`;
