/**
 * Asks for the password again before a sensitive change, with a limit of its
 * own. A session exists only after 2FA, where it is on. Returns the response
 * that refuses, or null.
 */
export const reauthenticate = async (c, password, { login }, { user }) => {
  if (typeof password !== 'string' || !password) return c.json({ error: 'password required' }, 400);
  if (!await login.limits.take('password', user.id)) return c.json({ error: 'rate_limited' }, 429);
  if (!await login.passwordMatches(user.id, password)) return c.json({ error: 'invalid_password' }, 403);
  return null;
};
