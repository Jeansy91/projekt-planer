import { checkAal } from './aal.js';

/**
 * Verify the session, then AAL2, then the password, before a sensitive change.
 * Returns { user }, or { response } with the error to send.
 */
export const reauthenticate = async (c, password, { auth }) => {
  const token = c.req.header('authorization').replace('Bearer ', '');
  // Verify the calling user's session
  const user = await auth.getUser(token);
  if (!user?.email) return { response: c.json({ error: 'Unauthorized' }, 401) };
  // Enforce AAL2 if user has MFA enrolled
  const refusal = await checkAal(c, token, user.id, auth);
  if (refusal) return { response: refusal };
  // Verify password by attempting sign-in
  if (!await auth.verifyPassword(user.email, password)) {
    return { response: c.json({ error: 'invalid_password' }, 403) };
  }
  return { user: { id: user.id, email: user.email } };
};
