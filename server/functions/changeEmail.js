import { readJson } from './readJson.js';
import { reauthenticate } from './reauth.js';
import { isValidEmail } from './validate.js';

// Taken by another account
const UNIQUE_VIOLATION = '23505';

export const changeEmail = async (c, services, session) => {
  const { newEmail, password } = await readJson(c);
  if (!newEmail || !password) return c.json({ error: 'newEmail and password required' }, 400);
  if (!isValidEmail(newEmail)) return c.json({ error: 'Invalid email' }, 400);

  const refusal = await reauthenticate(c, password, services, session);
  if (refusal) return refusal;

  const { login, db } = services;
  const { id } = session.user;
  // Nobody could sign in with it
  if (!await login.acceptsEmail(newEmail)) return c.json({ error: 'Invalid email' }, 400);
  try {
    // One statement, so that the account and the profile stay in step
    await db.query(
      `with account as (
         update login.users set email = $1, updated_at = now() where id = $2 returning id
       ), links as (
         delete from login.mail_tokens where user_id in (select id from account)
       )
       update public.profiles set email = $1 where id in (select id from account)`,
      [newEmail.toLowerCase(), id]);
  } catch (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return c.json({ error: 'A user with this email address has already been registered' }, 422);
    }
    throw error;
  }
  await login.revoke(id, session.sessionId);

  return c.json({ success: true });
};
