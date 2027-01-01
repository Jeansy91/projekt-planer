import { readJson } from './readJson.js';
import { reauthenticate } from './reauth.js';
import { isValidEmail } from './validate.js';

// What to answer for each outcome of login.changeEmail
const ANSWERS = {
  changed: [200, { success: true }],
  // Nothing has changed yet: the link in the mail does it
  sent: [200, { success: true, confirmationSent: true }],
  taken: [422, { error: 'A user with this email address has already been registered' }],
  no_mail: [503, { error: 'mail_unavailable' }],
  limited: [429, { error: 'rate_limited' }],
};

export const changeEmail = async (c, services, session) => {
  const { newEmail, password } = await readJson(c);
  if (!newEmail || !password) return c.json({ error: 'newEmail and password required' }, 400);
  if (!isValidEmail(newEmail)) return c.json({ error: 'Invalid email' }, 400);

  const refusal = await reauthenticate(c, password, services, session);
  if (refusal) return refusal;

  const { login } = services;
  // Nobody could sign in with it
  if (!await login.acceptsEmail(newEmail)) return c.json({ error: 'Invalid email' }, 400);
  const [status, body] = ANSWERS[await login.changeEmail(session.user.id, session.sessionId, newEmail)];
  return c.json(body, status);
};
