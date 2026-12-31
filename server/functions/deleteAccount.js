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

  // A missing avatar or storage service must not keep the account alive
  await services.storage.removeAvatars(user.id).catch((error) => logError('delete-account: removing the avatar failed:', error));

  // Delete the auth user — cascades to profiles, owned projects, memberships, pending invites
  const deleteError = await services.auth.deleteUser(user.id);
  if (deleteError) return c.json({ error: deleteError }, 500);

  return c.json({ success: true });
};
