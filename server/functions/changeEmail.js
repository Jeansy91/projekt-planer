import { logError } from '../log.js';
import { readJson } from './readJson.js';
import { reauthenticate } from './reauth.js';

export const changeEmail = async (c, services) => {
  if (!c.req.header('authorization')) return c.json({ error: 'Missing authorization' }, 401);

  const { newEmail, password } = await readJson(c);
  if (!newEmail || !password) return c.json({ error: 'newEmail and password required' }, 400);

  const { user, response } = await reauthenticate(c, password, services);
  if (response) return response;

  const { auth, db } = services;
  const updateError = await auth.updateUser(user.id, { email: newEmail });
  if (updateError) return c.json({ error: updateError }, 500);

  // Also update email in profiles table
  const updateProfile = () => db.query('update public.profiles set email = $1 where id = $2', [newEmail, user.id]);
  try {
    await updateProfile().catch(updateProfile);
  } catch (error) {
    logError(`Updating the profile email failed: ${user.id}`, error);
    // Undo the change, so both stay in step and the user can try again
    const revertError = await auth.updateUser(user.id, { email: user.email });
    if (revertError) {
      logError(`Restoring the old email failed: ${user.id}`, revertError);
      return c.json({ error: 'Email changed, but the profile could not be updated' }, 500);
    }
    return c.json({ error: 'Internal error' }, 500);
  }

  return c.json({ success: true });
};
