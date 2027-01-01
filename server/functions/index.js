import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { LoginError } from '../auth/errors.js';
import { requireOwnOrigin } from '../auth/request.js';
import { logError } from '../log.js';
import { SANDBOX_CSP, SECURITY_HEADERS } from '../responses.js';
import { changeEmail } from './changeEmail.js';
import { changePassword } from './changePassword.js';
import { deleteAccount } from './deleteAccount.js';
import { enrollMfa } from './enrollMfa.js';
import { inviteUser } from './inviteUser.js';
import { pushPublicKey } from './pushPublicKey.js';

const FUNCTIONS = {
  'change-email': changeEmail,
  'change-password': changePassword,
  'delete-account': deleteAccount,
  'enroll-mfa': enrollMfa,
  'invite-user': inviteUser,
  'push-public-key': pushPublicKey,
};

const HEADERS = {
  ...SECURITY_HEADERS,
  'content-security-policy': SANDBOX_CSP,
  'cache-control': 'no-store',
};

const MAX_BODY_BYTES = 100 * 1024;

/** The account functions the app calls below /functions/v1/. */
export const createFunctions = (services) => {
  const app = new Hono().basePath('/functions/v1');

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(HEADERS)) c.res.headers.set(name, value);
  });
  app.use('*', requireOwnOrigin(services.origins));

  const limit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'Request too large' }, 413) });
  for (const [name, handler] of Object.entries(FUNCTIONS)) {
    // Every function acts for the session of the cookie, which each one needs
    app.post(`/${name}`, limit, async (c) => {
      const session = await services.login.sessionOf(c.req.header('cookie'));
      if (!session) return c.json({ error: 'Unauthorized' }, 401);
      return handler(c, services, session);
    });
    app.all(`/${name}`, (c) => c.json({ error: 'Method not allowed' }, 405));
  }

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  // The message stays in the log: a database error can reveal details
  app.onError((error, c) => {
    if (error instanceof LoginError) return c.json({ error: error.code, message: error.message }, error.status);
    logError(`${c.req.path.split('/').pop()} error:`, error);
    return c.json({ error: 'Internal error' }, 500);
  });

  return app;
};
