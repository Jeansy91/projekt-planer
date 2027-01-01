import { readJson } from './readJson.js';
import { reauthenticate } from './reauth.js';

export const changePassword = async (c, services, session) => {
  const { oldPassword, newPassword, verifyOnly } = await readJson(c);
  if (!oldPassword) return c.json({ error: 'oldPassword required' }, 400);
  if (!verifyOnly && typeof newPassword !== 'string') return c.json({ error: 'newPassword required' }, 400);

  const refusal = await reauthenticate(c, oldPassword, services, session);
  if (refusal) return refusal;

  // Verify-only mode — just confirm the password is correct
  if (verifyOnly) return c.json({ success: true });

  // Every other session ends
  await services.login.setPassword(session.user.id, newPassword, session.sessionId);

  return c.json({ success: true });
};
