import { logError } from '../log.js';
import { reauthenticate } from './reauth.js';

// The account and, where an earlier release had it, that of GoTrue: both hold
// the address. Cascades to profiles, owned projects, memberships, pending invites
export const deleteUser = (db, id) => db.query(
  'with former as (delete from auth.users where id = $1) delete from login.users where id = $1', [id]);

export const deleteAccount = async (c, services, session) => {
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const refusal = await reauthenticate(c, body?.password, services, session);
  if (refusal) return refusal;

  const { id } = session.user;
  await deleteUser(services.db, id);
  // The sessions are gone with the account, this also closes the live updates
  await services.login.revoke(id);

  // Only now: a failed deletion must not leave the profile without its picture.
  // A failure here must not turn the deletion into an error
  await services.avatars?.remove(id).catch((error) => logError('delete-account: removing the avatar failed:', error));

  return c.json({ success: true });
};
