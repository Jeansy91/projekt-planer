import { checkAal } from './aal.js';
import { readJson } from './readJson.js';
import { isUuid } from './validate.js';

const authError = async (c, response, fallback) => {
  const data = await response.json();
  return c.json({ error: data.error_description || data.msg || fallback }, response.status);
};

export const enrollMfa = async (c, { auth }) => {
  const authorization = c.req.header('authorization');
  if (!authorization) return c.json({ error: 'Missing authorization' }, 401);

  const userJwt = authorization.replace('Bearer ', '');
  const { action, factorId, code } = await readJson(c);

  const user = await auth.getUser(userJwt);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  if (factorId !== undefined && factorId !== null && !isUuid(factorId)) return c.json({ error: 'Invalid factorId' }, 400);

  // The factor API of Auth, in the name of the user
  const asUser = (path, body) => auth.request(path, { method: 'POST', token: userJwt, body });

  if (action === 'enroll') {
    // Existing verified factor requires an AAL2 session (first-time setup stays possible)
    const refusal = await checkAal(c, userJwt, user.id, auth);
    if (refusal) return refusal;

    // Clean up stale unverified factors via admin API (bypasses AAL restrictions)
    const listed = await auth.listFactors(user.id);
    if (listed.ok) {
      const factors = await listed.json();
      if (Array.isArray(factors)) {
        for (const f of factors.filter((f) => f.factor_type === 'totp' && f.status !== 'verified')) {
          await auth.deleteFactor(user.id, f.id);
        }
      }
    }

    const enrolled = await asUser('/factors', { factor_type: 'totp', friendly_name: 'Projekt-Planer' });
    if (!enrolled.ok) return authError(c, enrolled, 'Enrollment failed');
    const { id, totp } = await enrolled.json();
    const raw = totp?.qr_code || totp?.uri || '';
    return c.json({
      factorId: id,
      // Convert raw SVG to data URI
      qr: raw.startsWith('data:') || raw.startsWith('http') ? raw : `data:image/svg+xml;base64,${btoa(raw)}`,
      secret: totp?.secret,
    });
  }

  if (action === 'verify') {
    if (!factorId || !code) return c.json({ error: 'factorId and code required' }, 400);
    const challenged = await asUser(`/factors/${factorId}/challenge`);
    if (!challenged.ok) return authError(c, challenged, 'Challenge failed');
    const { id } = await challenged.json();
    const verified = await asUser(`/factors/${factorId}/verify`, { challenge_id: id, code });
    if (!verified.ok) return authError(c, verified, 'Verification failed');
    return c.json({ success: true });
  }

  if (action === 'unenroll') {
    if (!factorId) return c.json({ error: 'factorId required' }, 400);
    const refusal = await checkAal(c, userJwt, user.id, auth);
    if (refusal) return refusal;

    const own = await auth.listFactors(user.id);
    if (!own.ok) return c.json({ error: 'Factor lookup failed' }, 503);
    const ownFactors = await own.json();
    if (!Array.isArray(ownFactors) || !ownFactors.some((f) => f.id === factorId)) {
      return c.json({ error: 'Factor not found' }, 404);
    }
    const deleted = await auth.deleteFactor(user.id, factorId);
    if (!deleted.ok) return authError(c, deleted, 'Unenroll failed');
    return c.json({ success: true });
  }

  if (action === 'list') {
    // Fail closed: a failed lookup must not look like "no factors"
    const factors = await auth.listFactors(user.id)
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!Array.isArray(factors)) return c.json({ error: 'MFA check failed' }, 503);
    return c.json({ factors: factors.filter((f) => f.factor_type === 'totp') });
  }

  return c.json({ error: 'Unknown action' }, 400);
};
