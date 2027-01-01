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
