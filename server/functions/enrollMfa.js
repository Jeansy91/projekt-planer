import { renderSVG } from 'uqr';
import { readJson } from './readJson.js';
import { reauthenticate } from './reauth.js';
import { isUuid } from './validate.js';

export const enrollMfa = async (c, services, session) => {
  const { login } = services;
  const { user, sessionId } = session;
  const { action, factorId, code, password } = await readJson(c);

  if (factorId !== undefined && factorId !== null && !isUuid(factorId)) return c.json({ error: 'Invalid factorId' }, 400);

  if (action === 'enroll') {
    // A session alone must not bind an authenticator, that would lock the owner out
    const refusal = await reauthenticate(c, password, services, session);
    if (refusal) return refusal;
    const enrolled = await login.factors.enroll(user.id, user.email);
    if (!enrolled) return c.json({ error: '2FA is already set up' }, 409);
    // The only time the secret leaves the server
    return c.json({
      factorId: enrolled.factorId,
      qr: `data:image/svg+xml;base64,${Buffer.from(renderSVG(enrolled.uri)).toString('base64')}`,
      secret: enrolled.secret,
    });
  }

  if (action === 'verify') {
    if (!factorId || typeof code !== 'string') return c.json({ error: 'factorId and code required' }, 400);
    if (!await login.limits.take('resetCode', user.id)) return c.json({ error: 'rate_limited' }, 429);
    const result = await login.factors.activate(user.id, sessionId, factorId, code);
    if (result === 'not_found') return c.json({ error: 'Factor not found' }, 404);
    if (result !== 'ok') return c.json({ error: 'invalid_code' }, 422);
    return c.json({ success: true });
  }

  if (action === 'unenroll') {
    if (!factorId) return c.json({ error: 'factorId required' }, 400);
    const refusal = await reauthenticate(c, password, services, session);
    if (refusal) return refusal;
    if (!await login.factors.remove(user.id, factorId)) return c.json({ error: 'Factor not found' }, 404);
    return c.json({ success: true });
  }

  if (action === 'list') return c.json({ factors: await login.factors.list(user.id) });

  return c.json({ error: 'Unknown action' }, 400);
};
