import { logError } from '../log.js';
import { reauthenticate } from './reauth.js';

export const deleteAccount = async (c, services) => {
  if (!c.req.header('authorization')) return c.json({ error: 'Missing authorization' }, 401);

  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const password = body?.password;
  if (typeof password !== 'string' || password.length === 0) return c.json({ error: 'password required' }, 400);

  const { user, response } = await reauthenticate(c, password, services);
  if (response) return response;

  // Delete the auth user — cascades to profiles, owned projects, memberships, pending invites
  const deleteError = await services.auth.deleteUser(user.id);
  if (deleteError) return c.json({ error: deleteError }, 500);

  // Only now: a failed deletion must not leave the profile without its picture.
  // A failure here must not turn the deletion into an error
  await services.avatars?.remove(user.id).catch((error) => logError('delete-account: removing the avatar failed:', error));

  return c.json({ success: true });
};
