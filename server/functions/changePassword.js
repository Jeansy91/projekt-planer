import { readJson } from './readJson.js';
import { reauthenticate } from './reauth.js';

export const changePassword = async (c, services) => {
  if (!c.req.header('authorization')) return c.json({ error: 'Missing authorization' }, 401);

  const { oldPassword, newPassword, verifyOnly } = await readJson(c);
  if (!oldPassword) return c.json({ error: 'oldPassword required' }, 400);
  if (!verifyOnly && !newPassword) return c.json({ error: 'newPassword required' }, 400);

  const { user, response } = await reauthenticate(c, oldPassword, services);
  if (response) return response;

  // Verify-only mode — just confirm the password is correct
  if (verifyOnly) return c.json({ success: true });

  const updateError = await services.auth.updateUser(user.id, { password: newPassword });
  if (updateError) return c.json({ error: updateError }, 500);

  return c.json({ success: true });
};
